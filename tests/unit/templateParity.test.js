// template-parity (TEMP-08 = TEST-20): the parts of tests/e2e/tools/template-parity.cjs that need no browser:
// its PNG codec, the pixel compare, the noise floor, the per-shot limit, the budget helper and the page clock's
// two guards against a wait that a held clock would never end.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

const parity = createRequire(import.meta.url)('../e2e/tools/template-parity.cjs');

/** @param {number} w @param {number} h @param {(x: number, y: number) => number[]} px */
function image(w, h, px) {
	const data = Buffer.alloc(w * h * 4, 255);
	for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(px(x, y), (y * w + x) * 4);
	return data;
}
const flat = (/** @type {number} */ w, /** @type {number} */ h, /** @type {number[]} */ rgb) =>
	parity.encodePng(
		w,
		h,
		image(w, h, () => rgb)
	);
/** a flat 100x100 frame with its first `n` pixels (row by row) moved by `by` */
const moved = (/** @type {number} */ n, /** @type {number} */ by = 100) =>
	parity.encodePng(
		100,
		100,
		image(100, 100, (x, y) => (y * 100 + x < n ? [50 + by, 50, 50] : [50, 50, 50]))
	);

/** an RGB (colour type 2) PNG whose rows use filter `f`, the way a browser writes them
 * @param {number} w @param {number} h @param {any} rgb @param {number} f */
function filteredRgbPng(w, h, rgb, f) {
	const stride = w * 3;
	const raw = Buffer.alloc((stride + 1) * h);
	for (let y = 0; y < h; y++) {
		raw[y * (stride + 1)] = f;
		for (let x = 0; x < stride; x++) {
			const at = (/** @type {number} */ xx, /** @type {number} */ yy) =>
				xx < 0 || yy < 0 ? 0 : rgb[yy * stride + xx];
			const a = at(x - 3, y);
			const b = at(x, y - 1);
			const c = at(x - 3, y - 1);
			const p = a + b - c;
			const paeth =
				Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c)
					? a
					: Math.abs(p - b) <= Math.abs(p - c)
						? b
						: c;
			const pred = [0, a, b, (a + b) >> 1, paeth][f];
			raw[y * (stride + 1) + 1 + x] = (rgb[y * stride + x] - pred) & 0xff;
		}
	}
	const chunk = (/** @type {string} */ type, /** @type {Buffer} */ data) => {
		const len = Buffer.alloc(4);
		len.writeUInt32BE(data.length);
		const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
		const crc = Buffer.alloc(4);
		crc.writeUInt32BE(zlib.crc32(body));
		return Buffer.concat([len, body, crc]);
	};
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr.set([8, 2, 0, 0, 0], 8);
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', zlib.deflateSync(raw)),
		chunk('IEND', Buffer.alloc(0))
	]);
}

describe('template parity: PNG codec', () => {
	it('round-trips RGBA through its own encoder', () => {
		const data = image(7, 5, (x, y) => [x * 30, y * 50, (x * y * 9) % 256, 255]);
		const back = parity.decodePng(parity.encodePng(7, 5, data));
		expect([back.w, back.h]).toEqual([7, 5]);
		expect(Buffer.compare(back.data, data)).toBe(0);
	});

	it('decodes RGB rows of every filter type (None, Sub, Up, Average, Paeth)', () => {
		const w = 6;
		const h = 4;
		const rgb = Buffer.from(
			Array.from({ length: w * h * 3 }, (_, i) => (i * 37 + (i % 5) * 61) % 256)
		);
		for (const f of [0, 1, 2, 3, 4]) {
			const out = parity.decodePng(filteredRgbPng(w, h, rgb, f));
			const got = [];
			for (let i = 0; i < w * h; i++)
				got.push(out.data[i * 4], out.data[i * 4 + 1], out.data[i * 4 + 2]);
			expect(got, 'filter ' + f).toEqual([...rgb]);
			expect(out.data[3]).toBe(255);
		}
	});

	it('refuses what is not a PNG', () => {
		expect(() => parity.decodePng(Buffer.from('GIF89a..........'))).toThrow(/not a PNG/);
	});
});

describe('template parity: compare', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-parity-unit-'));
	const put = (/** @type {string} */ rel, /** @type {Buffer} */ buf) => {
		fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
		fs.writeFileSync(path.join(dir, rel), buf);
		return path.join(dir, rel);
	};

	it('counts the pixels a channel moved past the tolerance, with their box and a diff image', () => {
		const a = put('c/a.png', moved(0));
		const b = put('c/b.png', moved(30));
		const small = put('c/small.png', moved(30, 10));
		const d = parity.comparePng(a, b, 16, path.join(dir, 'c/diff.png'));
		expect(d.changed).toBe(30);
		expect(d.fraction).toBeCloseTo(0.003, 6);
		expect(d.box).toEqual([0, 0, 29, 0]);
		const diff = parity.decodePng(fs.readFileSync(path.join(dir, 'c/diff.png')));
		expect([...diff.data.subarray(0, 4)]).toEqual([255, 0, 0, 255]);
		expect(diff.data[30 * 4]).toBeGreaterThan(199); // unchanged = a pale copy of the frame
		// a move under the tolerance is not a change, and no diff image is written for an unchanged pair
		expect(parity.comparePng(a, small, 16, path.join(dir, 'c/none.png')).changed).toBe(0);
		expect(fs.existsSync(path.join(dir, 'c/none.png'))).toBe(false);
	});

	it('a different frame size is a whole-frame change', () => {
		const d = parity.comparePng(
			put('s/a.png', flat(10, 10, [1, 2, 3])),
			put('s/b.png', flat(12, 10, [1, 2, 3])),
			16,
			null
		);
		expect(d.fraction).toBe(1);
		expect(d.size).toBe('10x10 vs 12x10');
	});

	it('limit = max(1.5 x base-vs-base, the configured max); head is judged against the closer base run', () => {
		const max = parity.CONFIG.default.max;
		expect(parity.limits('templates-nowhere-edit.png').max).toBe(max);
		const n = Math.round(max * 10000); // pixels at exactly the default limit in a 100x100 frame
		// still: both base runs equal, head moved by more than the default limit -> CHANGED
		put('b/run1/templates-still-edit.png', moved(0));
		put('b/run2/templates-still-edit.png', moved(0));
		put('h/templates-still-edit.png', moved(n + 5));
		// noisy: base runs differ by 400 px (4 %), head equals run2 -> same; limit rises to 6 %
		put('b/run1/games-noisy-play.png', moved(0));
		put('b/run2/games-noisy-play.png', moved(400));
		put('h/games-noisy-play.png', moved(400));
		// within: head moved less than the default limit -> same
		put('b/run1/templates-within-edit.png', moved(0));
		put('b/run2/templates-within-edit.png', moved(0));
		put('h/templates-within-edit.png', moved(Math.max(n - 1, 0)));
		// gone: in the baseline, not shot on the head -> fails
		put('b/run1/templates-gone-edit.png', moved(0));
		put('b/run2/templates-gone-edit.png', moved(0));
		// fresh: only on the head -> listed, not a failure
		put('h/templates-fresh-edit.png', moved(0));
		const floors = parity.floor(path.join(dir, 'b'));
		expect(floors['games-noisy-play.png'].fraction).toBeCloseTo(0.04, 6);
		expect(floors['templates-still-edit.png'].fraction).toBe(0);
		const r = parity.compare(path.join(dir, 'b'), path.join(dir, 'h'), path.join(dir, 'out'));
		const row = (/** @type {string} */ name) =>
			r.rows.find((/** @type {any} */ x) => x.name === name);
		expect(row('templates-still-edit.png').fail).toBe(true);
		expect(row('games-noisy-play.png')).toMatchObject({ fail: false, against: 'run2', changed: 0 });
		expect(row('games-noisy-play.png').limit).toBeCloseTo(0.06, 6);
		expect(row('templates-within-edit.png').fail).toBe(false);
		expect(row('templates-gone-edit.png')).toMatchObject({ missing: true, fail: true });
		expect(r.extra).toEqual(['templates-fresh-edit.png']);
		expect(r.failed).toBe(2);
		// the report: a table row per shot, a page with base | head | diff for the changed one, its diff image
		const md = fs.readFileSync(path.join(dir, 'out/report.md'), 'utf8');
		expect(md).toMatch(/\*\*2 of 4 shots changed\*\*/);
		expect(md).toMatch(/\| \*\*templates-still-edit\.png\*\* \|.*CHANGED/);
		expect(md).toMatch(/templates-gone-edit\.png.*NOT SHOT/);
		expect(fs.existsSync(path.join(dir, 'out/templates-still-edit-diff.png'))).toBe(true);
		expect(fs.existsSync(path.join(dir, 'out/templates-within-edit-diff.png'))).toBe(false);
		expect(fs.readFileSync(path.join(dir, 'out/index.html'), 'utf8')).toContain(
			'templates-still-edit-diff.png'
		);
	});

	it('the scene list comes from the index: one row per scene with its group and modules', () => {
		const index = {
			version: 2,
			templates: [{ slug: 'a', scene: 'templates/a/scene.tpscene' }],
			games: [
				{ slug: 'g', scene: 'games/g/scene.tpscene', modules: [{ id: 'm', version: '1.0.0' }] }
			]
		};
		const list = parity.repoScenes({
			read: (/** @type {string} */ rel) =>
				rel === 'index.json' ? Buffer.from(JSON.stringify(index)) : null
		});
		expect(list.map((/** @type {any} */ s) => s.name)).toEqual(['templates-a', 'games-g']);
		expect(list[1].modules).toEqual(['m']);
		expect(parity.pick(list, { only: 'g' }).length).toBe(1);
		expect(parity.pick(list, { part: '2/2' }).map((/** @type {any} */ s) => s.name)).toEqual([
			'games-g'
		]);
	});
});

describe('template parity: a picture of nothing is refused', () => {
	const frame = (/** @type {number} */ n, /** @type {number} */ wobble = 0) =>
		parity.encodePng(
			100,
			100,
			image(100, 100, (x, y) => (y * 100 + x < n ? [200, 40, 40] : [22 + (wobble ? x % wobble : 0), 53, 42]))
		);
	it('one flat colour, a faint gradient and a few stray pixels are refused by name', () => {
		expect(parity.refusedFlat('examples-harbour-play', frame(0))).toMatch(/^examples-harbour-play REFUSED: 100\.0 %/);
		expect(parity.refusedFlat('a', frame(0, 15))).toMatch(/REFUSED/);
		expect(parity.refusedFlat('a', frame(40))).toMatch(/REFUSED/);
	});
	it('a small object on an empty background passes', () => {
		expect(parity.flatShare(frame(120))).toBeCloseTo(0.988, 5);
		expect(parity.refusedFlat('a', frame(120))).toBe(null);
	});
});

describe('template parity: budgets', () => {
	it('capped() gives the value in time, TIMED_OUT past the budget, and passes a rejection on', async () => {
		expect(await parity.capped(Promise.resolve(7), 200)).toBe(7);
		expect(await parity.capped(new Promise(() => {}), 20)).toBe(parity.TIMED_OUT);
		await expect(parity.capped(Promise.reject(new Error('x')), 200)).rejects.toThrow('x');
	});
});

describe('template parity: a held clock cannot hang a wait', () => {
	const real = { now: performance.now, random: Math.random };
	/** the page the clock source runs in: frames come only from frame() */
	function page() {
		/** @type {Map<number, (t: number) => void>} */
		const raf = new Map();
		let id = 0;
		let yields = 0;
		const win = {
			Date,
			requestAnimationFrame: (/** @type {(t: number) => void} */ cb) => (raf.set(++id, cb), id),
			cancelAnimationFrame: (/** @type {number} */ n) => void raf.delete(n)
		};
		vi.stubGlobal('window', win);
		vi.stubGlobal('scheduler', { yield: () => (yields++, new Promise((r) => setImmediate(r))) });
		parity.CLOCK_SOURCE({ hold: true, seed: 20 });
		const frame = () => {
			const run = [...raf.values()];
			raf.clear();
			for (const cb of run) cb(0);
		};
		return { clock: /** @type {any} */ (win).__parityClock, frame, yields: () => yields };
	}
	afterEach(() => {
		performance.now = real.now;
		Math.random = real.random;
		vi.unstubAllGlobals();
	});

	it('stands still under ordinary reads, and a script that spins on it inside one frame is let through', () => {
		const { clock } = page();
		const t0 = performance.now();
		for (let i = 0; i < 1000; i++) performance.now();
		expect(performance.now()).toBe(t0);
		expect(clock.state().pushed).toBe(0);
		// `while (performance.now() < end);` with no yield at all: it ends, and the push is on the record
		const end = performance.now() + 16;
		let reads = 0;
		while (performance.now() < end && reads < 1e6) reads++;
		expect(performance.now()).toBeGreaterThanOrEqual(end);
		expect(reads).toBeLessThan(1e6);
		expect(clock.state().pushed).toBeGreaterThan(15);
	});

	it('scheduler.yield is a timer task while no step runs (a wall-time wait polls), the real one inside a step', async () => {
		const { clock, frame, yields } = page();
		const timers = vi.spyOn(globalThis, 'setTimeout');
		await /** @type {any} */ (globalThis).scheduler.yield();
		expect(yields()).toBe(0);
		expect(timers).toHaveBeenCalled();
		timers.mockRestore();
		// a wait that began before the step ends ON the stepped frames
		let waited = false;
		(async () => {
			const end = performance.now() + 40;
			do await /** @type {any} */ (globalThis).scheduler.yield();
			while (performance.now() < end);
			waited = true;
		})();
		const pump = setInterval(frame, 1);
		await clock.step(3, 1000 / 60);
		await new Promise((r) => setTimeout(r, 20));
		clearInterval(pump);
		expect(waited).toBe(true);
		expect(yields()).toBeGreaterThan(0);
		expect(clock.state().pushed).toBe(0);
		expect(clock.state().frames).toBe(3);
	});
});
