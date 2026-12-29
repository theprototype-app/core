import { describe, it, expect } from 'vitest';
import { createLoadProgress, loadInput, megabytes, failedLine, worthShowing, holdsStart, START_ANYWAY_MS, NEAR_RADIUS } from '../../src/lib/play/loadProgress.js';
import { readFileSync } from 'node:fs';
import { LOAD_SHELL } from '../../src/lib/play/loadShell.js';

const MB = 1048576;

describe('loading screen numbers', () => {
	it('says megabytes the plain way', () => {
		expect(megabytes(12 * MB, 43 * MB)).toBe('12 of 43 MB');
		expect(megabytes(12.9 * MB, 43.2 * MB)).toBe('12 of 43 MB');
		expect(megabytes(0.44 * MB, 1.25 * MB)).toBe('0.4 of 1.2 MB');
		expect(megabytes(12 * MB)).toBe('12 MB');
		expect(megabytes(0.5 * MB)).toBe('0.5 MB');
		// more bytes than the announced size never reads "44 of 43"
		expect(megabytes(44 * MB, 43 * MB)).toBe('43 of 43 MB');
	});

	it('walks download, objects, picture, done: three pieces, each with its own real number', () => {
		const p = createLoadProgress(0);
		expect(p.update({ step: 'boot' }, 0)).toMatchObject({ line: 'Loading', parts: ['moving', 0, 0] });
		const d = p.update({ step: 'download', bytes: 12 * MB, bytesTotal: 43 * MB }, 100);
		expect(d.line).toBe('Downloading 12 of 43 MB');
		expect(d.parts[0]).toBeCloseTo(12 / 43, 5);
		expect(d.parts.slice(1)).toEqual([0, 0]);
		const o = p.update({ step: 'objects', done: 34, total: 120 }, 200);
		expect(o.line).toBe('Loading objects 34 of 120');
		expect(o.parts[0]).toBe(1);
		expect(o.parts[1]).toBeCloseTo(34 / 120, 5);
		// the picture piece stays EMPTY until its turn
		expect(o.parts[2]).toBe(0);
		expect(p.update({ step: 'picture' }, 300)).toMatchObject({ line: 'Getting the picture ready', parts: [1, 1, 'moving'] });
		expect(p.update({ step: 'done' }, 400)).toMatchObject({ line: '', parts: [1, 1, 1], startAnyway: false });
	});

	it('nothing to download (cached, a guest): the download piece is full at once, the picture piece empty', () => {
		const p = createLoadProgress(0);
		expect(p.update({ step: 'objects', done: 34, total: 120 }, 5).parts).toEqual([1, 34 / 120, 0]);
	});

	it('size unknown: megabytes so far and a moving piece, no invented share', () => {
		const p = createLoadProgress(0);
		const v = p.update({ step: 'download', bytes: 12 * MB, bytesTotal: 0 }, 10);
		expect(v.line).toBe('Downloading 12 MB');
		expect(v.parts).toEqual(['moving', 0, 0]);
		// a size smaller than what already came is a wrong header: treated as unknown
		const w = p.update({ step: 'download', bytes: 20 * MB, bytesTotal: 5 * MB }, 20);
		expect(w.line).toBe('Downloading 20 MB');
		expect(w.parts[0]).toBe('moving');
	});

	it('no piece runs backwards and counts never fall', () => {
		const p = createLoadProgress(0);
		const last = [0, 0, 0];
		let lastDone = 0;
		const feed = [
			{ step: 'download', bytes: 30 * MB, bytesTotal: 40 * MB },
			{ step: 'download', bytes: 10 * MB, bytesTotal: 40 * MB }, // a retry starting over
			{ step: 'download', bytes: 31 * MB, bytesTotal: 0 }, // the size is lost: the piece keeps its number
			{ step: 'objects', done: 0, total: 10 },
			{ step: 'objects', done: 8, total: 10 },
			{ step: 'objects', done: 8, total: 200 }, // the total grew: a guest learns of more
			{ step: 'objects', done: 5, total: 200 }, // a count that fell
			{ step: 'download', bytes: 1, bytesTotal: 2 }, // a late file: no way back to Downloading
			{ step: 'picture' },
			{ step: 'objects', done: 9, total: 200 },
			{ step: 'done' }
		];
		for (const input of feed) {
			const v = p.update(/** @type {any} */ (input), 1);
			v.parts.forEach((part, i) => {
				// once a piece showed a number it never goes back to "moving" or to less
				if (last[i] > 0) expect(part).not.toBe('moving');
				const n = part === 'moving' ? 0 : part;
				expect(n).toBeGreaterThanOrEqual(last[i]);
				last[i] = n;
			});
			expect(v.done).toBeGreaterThanOrEqual(lastDone);
			lastDone = v.done;
		}
		expect(last).toEqual([1, 1, 1]);
	});

	it('a step never goes back', () => {
		const p = createLoadProgress(0);
		p.update({ step: 'objects', done: 3, total: 9 }, 1);
		expect(p.update({ step: 'download', bytes: 5, bytesTotal: 10 }, 2).line).toBe('Loading objects 3 of 9');
	});

	it('0 objects', () => {
		const p = createLoadProgress(0);
		const v = p.update({ step: 'objects', done: 0, total: 0 }, 1);
		expect(v.line).toBe('Loading objects 0 of 0');
		expect(v.parts).toEqual([1, 0, 0]);
		expect(p.update({ step: 'done' }, 2).parts).toEqual([1, 1, 1]);
	});

	it('offers Start anyway after 20 s, not before, and not at the end', () => {
		const p = createLoadProgress(1000);
		expect(p.update({ step: 'objects', done: 1, total: 9 }, 1000 + START_ANYWAY_MS - 1).startAnyway).toBe(false);
		expect(p.update({ step: 'objects', done: 1, total: 9 }, 1000 + START_ANYWAY_MS).startAnyway).toBe(true);
		expect(p.update({ step: 'done' }, 1000 + START_ANYWAY_MS + 5).startAnyway).toBe(false);
	});

	it('names what did not load at the end', () => {
		const p = createLoadProgress(0);
		const v = p.update({ step: 'done', failed: ['Lamp', 'Boat 2', 'Palm 7'] }, 5);
		expect(v.line).toBe('3 objects did not load');
		expect(v.failed).toEqual(['Lamp', 'Boat 2', 'Palm 7']);
		expect(failedLine(['Lamp'])).toBe('1 object did not load');
	});

	it('a load under 0.3 s shows no screen', () => {
		expect(worthShowing(120)).toBe(false);
		expect(worthShowing(299)).toBe(false);
		expect(worthShowing(300)).toBe(true);
	});

	it('the ground and near pieces hold the start, far ones do not', () => {
		const start = [0, 1, 0];
		expect(holdsStart([-500, -1, -500, 500, 0, 500], start)).toBe(true); // the ground underfoot
		expect(holdsStart([10, 0, 10, 12, 3, 12], start)).toBe(true); // a near house
		expect(holdsStart([NEAR_RADIUS + 5, 0, 0, NEAR_RADIUS + 9, 3, 2], start)).toBe(false); // a far tower
		expect(holdsStart(null, start)).toBe(true); // unknown size could be the ground
		expect(holdsStart([12, 3, 12, 10, 0, 10], start)).toBe(true); // min and max swapped
	});

	it('turns what the app knows into the line: download, objects, picture, done', () => {
		const job = (/** @type {string} */ phase, done = 0, total = 0) => ({ phase, done, total, bytes: 5, bytesTotal: 9 });
		expect(loadInput({ job: job('fetching') })).toEqual({ step: 'download', bytes: 5, bytesTotal: 9 });
		// no number yet: the line stays where it was (a step never goes back in the model)
		expect(loadInput({ job: job('preparing') })).toEqual({ step: 'boot' });
		expect(loadInput({ job: job('objects', 34, 120) })).toEqual({ step: 'objects', done: 34, total: 120 });
		// all objects are built, 23 still stand as placeholder boxes: they are not counted as there
		expect(loadInput({ job: job('models', 120, 120), missing: 23 })).toEqual({ step: 'objects', done: 97, total: 120 });
		// a guest: counts from what the host sends
		expect(loadInput({ guestTotal: 120, guestLeft: 86 })).toEqual({ step: 'objects', done: 34, total: 120 });
		// near pieces stand, far ones still load: the picture, then the end with the failed names
		expect(loadInput({ job: job('models', 120, 120), missing: 5, settled: true, seen: true })).toEqual({ step: 'picture' });
		expect(loadInput({ settled: true, seen: true, pictureReady: true, failed: ['Lamp'] })).toEqual({ step: 'done', failed: ['Lamp'] });
		// nothing seen yet: no end is claimed
		expect(loadInput({ settled: true, seen: false, pictureReady: true })).toEqual({ step: 'boot' });
	});
});

describe('the end and the spoken line', () => {
	it('names the first three that failed, then counts the rest', async () => {
		const { failedRows } = await import('../../src/lib/play/loadProgress.js');
		expect(failedRows(['Lamp', 'Boat'])).toEqual(['Lamp', 'Boat']);
		expect(failedRows(['Lamp', '', 'Palm', 'a', 'b'])).toEqual(['Lamp', 'Object', 'Palm', 'and 2 more']);
	});
	it('the screen reader hears the step, not every number', async () => {
		const { spokenLine, createLoadProgress } = await import('../../src/lib/play/loadProgress.js');
		const p = createLoadProgress(0);
		expect(spokenLine(p.update({ step: 'boot' }, 0))).toBe('Loading');
		expect(spokenLine(p.update({ step: 'download', bytes: 5, bytesTotal: 10 }, 1))).toBe('Downloading');
		expect(spokenLine(p.update({ step: 'objects', done: 1, total: 9 }, 2))).toBe('Loading objects');
		expect(spokenLine(p.update({ step: 'objects', done: 2, total: 9 }, 3))).toBe('Loading objects');
		expect(spokenLine(p.update({ step: 'picture' }, 4))).toBe('Getting the picture ready');
		expect(spokenLine(p.update({ step: 'done', failed: ['a', 'b'] }, 5))).toBe('2 objects did not load');
	});
});

describe('after the last byte', () => {
	it('the download line keeps its size while the file is unpacked', () => {
		const p = createLoadProgress(0);
		p.update({ step: 'download', bytes: 30 * 1048576, bytesTotal: 43 * 1048576 }, 1);
		const v = p.update({ step: 'boot' }, 2);
		expect(v.line).toBe('Downloading 30 of 43 MB');
		expect(v.parts[0]).toBeCloseTo(30 / 43);
	});
});

describe('the screen in the page itself', () => {
	const at = (/** @type {string} */ f) => readFileSync(new URL('../../src/' + f, import.meta.url), 'utf8');
	it('holds every piece the drawing script asks for', () => {
		expect(LOAD_SHELL).toContain('<div id="tp-load">');
		for (const piece of ['<h1>', 'class="bar"', 'class="line"', 'class="sr" role="status" aria-live="polite"', '<ul hidden>', '<button type="button" hidden>', 'class="pic"', 'class="end"'])
			expect(LOAD_SHELL, piece).toContain(piece);
		// each selector of loadScreen.js finds its element
		const asked = [...at('lib/play/loadScreen.js').matchAll(/\bq\('([^']+)'\)/g)].map((m) => m[1]);
		expect(asked.length).toBeGreaterThan(4);
		for (const sel of asked) expect(LOAD_SHELL, sel).toContain(sel.startsWith('.') ? `class="${sel.slice(1)}"` : `<${sel}`);
	});
	it('says Loading before any script runs, shown and spoken', () => {
		expect(LOAD_SHELL.match(/>Loading</g)?.length).toBe(2);
	});
	it('is written by the page build only: the browser keeps what stands there', () => {
		// one space, never '': with an empty value the hydration steps over one node and the page is drawn anew (the screen is lost)
		expect(at('routes/play/+page.svelte')).toContain("const loadShell = import.meta.env.SSR ? LOAD_SHELL : ' ';");
		// a closing marker of the hydration inside the markup would cut it short
		expect(LOAD_SHELL).not.toContain('<!--');
	});
});
