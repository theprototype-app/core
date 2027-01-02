// @ts-nocheck: plain fixtures
// What packing the hair map costs while somebody paints: a phone took 25 to 50 ms for it three times a second. The colours stay what they were.
import { describe, it, expect, vi, beforeEach } from 'vitest';
const packed = [];
vi.mock('fflate', async (real) => {
	const z = await real();
	class Deflate extends z.Deflate {
		constructor(o, f) {
			super(o, f);
			this.level = o.level;
		}
		push(bytes, last) {
			packed.push({ bytes: bytes.length, level: this.level });
			super.push(bytes, last);
		}
	}
	return { ...z, Deflate, deflateSync: (bytes, o) => (packed.push({ bytes: bytes.length, level: o?.level ?? 6 }), z.deflateSync(bytes, o)) };
});
import { deflateSync, inflateSync } from 'fflate';
import { PLACES, STEPS, LAYERS, colourRegion, emptyMap, packAhead, readMap, startStroke, writeMap } from '../../src/lib/hair/hairMap.js';

const cells = [];
for (let j = 0; j < PLACES; j++) for (let i = 0; i < PLACES; i++) if (Math.hypot((i + 0.5) / PLACES - 0.5, (j + 0.5) / PLACES - 0.5) < 0.5 + 1.5 / PLACES) cells.push(j * PLACES + i);
const ONE = cells.length * STEPS * 4, LAYER = PLACES * PLACES * STEPS;
/** as 2.10 wrote it: all layers in one go, as small as it gets */
function asBefore(m) {
	const used = LAYERS.map((_, l) => l).filter((l) => m.rgba.subarray(l * LAYER * 4, (l + 1) * LAYER * 4).some((x, i) => i % 4 === 3 && x)), plain = used.length === 1 && !used[0];
	for (const [bits, much] of [[8, 4], [7, 4], [6, 4], [5, 4], [4, 3], [3, 2], [2, 1]]) {
		const [most, all] = [2 ** bits - 1, 2 ** much - 1], out = [PLACES, STEPS, Math.round(m.at * 255), bits * 16 + much, ...(plain ? [] : [used.reduce((s, l) => s + 2 ** l, 0), m.wide])];
		for (const l of used) {
			const own = new Uint8Array(ONE);
			for (let s = 0, o = 0; s < STEPS; s++) for (const i of cells) {
				const p = (l * LAYER + s * PLACES * PLACES + i) * 4, a = Math.round((m.rgba[p + 3] / 255) * all);
				if (a) for (let k = 0; k < 4; k++) own[o + (k * ONE) / 4] = k < 3 ? Math.round((m.rgba[p + k] / 255) * most) : a;
				o++;
			}
			for (const x of own) out.push(x);
		}
		const text = (plain ? 'h1.' : 'h2.') + Buffer.from(deflateSync(Uint8Array.from(out), { level: 9 })).toString('base64');
		if (text.length <= (bits > 7 ? 12000 : 30000)) return text;
	}
}
const depthOf = (text) => inflateSync(new Uint8Array(Buffer.from(text.slice(3), 'base64')))[3];
function rich() {
	const m = emptyMap();
	colourRegion(m, 'tips', { colour: '#e6397c' });
	colourRegion(m, 'all', { colour: '#f0dcae', layer: 'lights', strength: 0.18 });
	colourRegion(m, 'inside', { colour: '#2f6fe0', layer: 'inner', strength: 0.6 });
	return m;
}
/** the nth stroke of somebody who tries everything */
const scribble = (m, n) => startStroke(m, { colour: '#' + ((n * 2654435 + 0x19b5b0) % 0xffffff).toString(16).padStart(6, '0'), size: 0.25, where: n % 2 ? 'here' : 'whole', layer: LAYERS[n % 3] }).dab([Math.sin(n * 2), Math.cos(n), Math.cos(n * 3)], (n % 5) / 5);

beforeEach(() => void (packed.length = 0));

describe('packing the colours', () => {
	it('while one layer is painted, only that one is packed again, and quickly', () => {
		const m = rich(), s = startStroke(m, { colour: '#19b5b0', size: 0.3, where: 'whole' });
		writeMap(m);
		packed.length = 0;
		s.dab([0.5, 0.3, 0.8], 0.5);
		writeMap(m);
		expect(packed.reduce((sum, p) => sum + p.bytes, 0)).toBe(ONE);
		expect(packed.every((p) => p.level < 8)).toBe(true);
		packed.length = 0;
		writeMap(m);
		expect(packed).toEqual([]);
	});
	it('the layers nobody paints are packed one at a time, ahead of the first string', () => {
		const m = rich(), s = startStroke(m, { colour: '#19b5b0', size: 0.3, where: 'whole' }), each = [];
		for (let i = 0; i < 4; i++) {
			s.dab([0.5, 0.3 - i * 0.1, 0.8], 0.5);
			packed.length = 0;
			packAhead(m, s.on);
			each.push(packed.reduce((sum, p) => sum + p.bytes, 0));
		}
		expect(each).toEqual([ONE, ONE, 0, 0]);
		packed.length = 0;
		writeMap(m);
		expect(packed.reduce((sum, p) => sum + p.bytes, 0)).toBe(ONE);
	});
	it('what was packed before never shows in what is written: another map, a stroke taken back', () => {
		const m = rich(), text = writeMap(m), s = startStroke(m, { colour: '#19b5b0', size: 0.3 });
		s.dab([0, 1, 0], 0.5);
		const drawn = writeMap(m), same = rich();
		startStroke(same, { colour: '#19b5b0', size: 0.3 }).dab([0, 1, 0], 0.5);
		expect(drawn).not.toBe(text);
		expect(writeMap(same)).toBe(drawn);
		s.cancel();
		expect(writeMap(m)).toBe(text);
	});
	it('the colours are the same as before to the last bit, from one stroke to a head full of them', () => {
		const m = rich(), depths = new Set();
		for (let n = 0; n < 60; n++) {
			scribble(m, n);
			if (n % 2 && n < 50 && n > 12) continue; // (near where the full colour stops fitting, each one)
			const now = writeMap(m), was = asBefore(m);
			expect(depthOf(now), `after ${n + 1} strokes`).toBe(depthOf(was));
			expect(Buffer.compare(Buffer.from(readMap(now).rgba), Buffer.from(readMap(was).rgba))).toBe(0);
			expect(now.length).toBeLessThan(was.length * 1.25 + 60);
			depths.add(depthOf(now));
		}
		expect(depths.size).toBeGreaterThan(1);
	}, 60000);
	it('any reader of the format unpacks it: one plain stream', () => {
		const m = rich(), bytes = inflateSync(new Uint8Array(Buffer.from(writeMap(m).slice(3), 'base64')));
		expect(bytes.length).toBe(6 + 3 * ONE);
		expect([...bytes.subarray(0, 2)]).toEqual([PLACES, STEPS]);
	});
});
