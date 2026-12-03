// 110 trace-button (row 3): the pure tracer, RGBA pixels -> closed rings (outer outlines and holes). The cases come
// from the spike mac-ai-trace (441842c8f); the ring cap and fillHoles are this lane's.
import { describe, it, expect } from 'vitest';
import { traceRegion, maskRings, ringArea, simplifyRing, selectRegion, openMask } from '../../src/lib/vector/traceCore.js';

/** a w x h white picture with painted shapes @param {number} w @param {number} h @param {(x: number, y: number) => number[] | null} paint */
function picture(w, h, paint) {
	const rgba = new Uint8ClampedArray(w * h * 4).fill(255);
	for (let y = 0; y < h; y++)
		for (let x = 0; x < w; x++) {
			const c = paint(x + 0.5, y + 0.5);
			if (c) rgba.set([c[0], c[1], c[2], 255], (y * w + x) * 4);
		}
	return rgba;
}

describe('traceCore: the app follows the edge', () => {
	it('one pixel is one clockwise ring of four corners; two diagonal pixels stay two rings', () => {
		const one = maskRings(Uint8Array.from([0, 0, 0, 0, 1, 0, 0, 0, 0]), 3, 3);
		expect(one).toHaveLength(1);
		expect(one[0]).toHaveLength(4);
		expect(ringArea(one[0])).toBe(1);
		const two = maskRings(Uint8Array.from([1, 0, 0, 1]), 2, 2);
		expect(two).toHaveLength(2);
		expect(two.map(ringArea)).toEqual([1, 1]);
	});
	it('a square with a square hole: one outer ring, one hole, the exact corners', () => {
		const rgba = picture(64, 64, (x, y) => (x > 8 && x < 56 && y > 8 && y < 56 && !(x > 24 && x < 40 && y > 24 && y < 40) ? [0, 0, 0] : null));
		const t = traceRegion(rgba, 64, 64, { at: [12, 12], minArea: 4 });
		if ('error' in t) throw new Error(t.error);
		expect([t.outer, t.holes]).toEqual([1, 1]);
		expect(t.rings[0]).toHaveLength(4);
		expect(Math.abs(ringArea(t.rings[0]))).toBe(48 * 48);
		expect(ringArea(t.rings[1])).toBe(-16 * 16);
		expect(t.area).toBe(48 * 48 - 16 * 16);
		const filled = traceRegion(rgba, 64, 64, { at: [12, 12], fillHoles: true, minArea: 4 });
		expect('error' in filled ? -1 : filled.rings.length).toBe(1);
	});
	it('a disc of radius 100: the ring is within a pixel of the circle and far fewer points than its staircase', () => {
		const rgba = picture(256, 256, (x, y) => (Math.hypot(x - 128, y - 128) < 100 ? [200, 30, 30] : null));
		const t = traceRegion(rgba, 256, 256, { at: [128, 128], simplify: 1 });
		if ('error' in t) throw new Error(t.error);
		expect(t.rings).toHaveLength(1);
		expect(t.nodes).toBeLessThan(80);
		expect(t.nodes).toBeGreaterThan(12);
		for (const p of t.rings[0]) expect(Math.abs(Math.hypot(p[0] - 128, p[1] - 128) - 100)).toBeLessThan(1.6);
		expect(Math.abs(ringArea(t.rings[0]) - Math.PI * 1e4) / (Math.PI * 1e4)).toBeLessThan(0.02);
	});
	it('figure = everything unlike the backdrop: a shaded thing is one outline; colour stops at the shading', () => {
		const rgba = picture(128, 128, (x, y) => (x > 30 && x < 100 && y > 20 && y < 110 ? [40 + (x - 30) * 2.5, 60, 60] : null));
		const fig = traceRegion(rgba, 128, 128, { at: [35, 60], select: 'figure', minArea: 4 });
		if ('error' in fig) throw new Error(fig.error);
		expect(Math.abs(ringArea(fig.rings[0]))).toBe(70 * 90);
		const col = selectRegion(rgba, 128, 128, { at: [35, 60], select: 'colour', tolerance: 0.3 });
		expect('error' in col ? 0 : col.count).toBeLessThan(70 * 90 * 0.7);
	});
	it('says why when there is nothing to follow', () => {
		const rgba = picture(32, 32, (x, y) => (x > 10 && x < 20 && y > 10 && y < 20 ? [0, 0, 0] : null));
		expect(/** @type {any} */ (traceRegion(rgba, 32, 32, { at: [2, 2] })).error).toMatch(/backdrop/);
		expect(/** @type {any} */ (traceRegion(rgba, 32, 32, { at: [99, 2] })).error).toMatch(/inside the picture/);
	});
	it('simplifyRing drops the points of a straight side whatever the start', () => {
		const ring = [];
		for (let x = 0; x < 20; x++) ring.push([x, 0]);
		for (let y = 0; y < 10; y++) ring.push([20, y]);
		for (let x = 20; x > 0; x--) ring.push([x, 10]);
		for (let y = 10; y > 0; y--) ring.push([0, y]);
		for (const shift of [0, 7, 33]) expect(simplifyRing([...ring.slice(shift), ...ring.slice(0, shift)], 0.5)).toHaveLength(4);
	});
	it('minWidth drops a thin line that touches the thing (a door swing on a wall), and only that', () => {
		// a 20 px wall with a 2 px line running off it
		const rgba = picture(96, 64, (x, y) => ((x > 10 && x < 30 && y > 8 && y < 56) || (x >= 30 && x < 80 && y > 30 && y < 32) ? [0, 0, 0] : null));
		const all = traceRegion(rgba, 96, 64, { at: [20, 20], minArea: 4 });
		const walls = traceRegion(rgba, 96, 64, { at: [20, 20], minArea: 4, minWidth: 6 });
		if ('error' in all || 'error' in walls) throw new Error('trace');
		expect(all.area).toBe(20 * 48 + 50 * 2);
		expect(walls.area).toBe(20 * 48);
		expect(walls.rings[0]).toHaveLength(4);
		const m = Uint8Array.from([1, 1, 1, 1]);
		expect(openMask(m, 2, 2, 1)).toBe(m); // under 2 pixels there is nothing to open
	});
	it('maxRings keeps the largest outlines first and says how many it left out; contiguous false takes every patch', () => {
		// 10 dots of growing size in a row, all the same colour
		const rgba = picture(300, 40, (x, y) => {
			const i = Math.floor(x / 30);
			const r = 3 + i;
			return Math.abs(x - (i * 30 + 15)) < r && Math.abs(y - 20) < r ? [0, 0, 0] : null;
		});
		const one = traceRegion(rgba, 300, 40, { at: [15, 20], minArea: 4 });
		const all = traceRegion(rgba, 300, 40, { at: [15, 20], minArea: 4, contiguous: false });
		const four = traceRegion(rgba, 300, 40, { at: [15, 20], minArea: 4, contiguous: false, maxRings: 4 });
		if ('error' in one || 'error' in all || 'error' in four) throw new Error('trace');
		expect([one.outer, one.dropped]).toEqual([1, 0]);
		expect([all.outer, all.dropped]).toEqual([10, 0]);
		expect([four.outer, four.holes, four.dropped]).toEqual([4, 0, 6]);
		// the four kept are the four biggest: the last four dots (sides 2 * (12..9) pixels)
		expect(four.rings.map((r) => Math.abs(ringArea(r)))).toEqual([24 * 24, 22 * 22, 20 * 20, 18 * 18]);
	});
	it('a ring cap never takes an outline away for a hole: outers first', () => {
		const rgba = picture(64, 64, (x, y) => (x > 4 && x < 60 && y > 4 && y < 60 && !(x > 10 && x < 20 && y > 10 && y < 20) && !(x > 30 && x < 50 && y > 30 && y < 50) ? [0, 0, 0] : null));
		const t = traceRegion(rgba, 64, 64, { at: [6, 6], minArea: 4, maxRings: 2 });
		if ('error' in t) throw new Error(t.error);
		expect([t.outer, t.holes, t.dropped]).toEqual([1, 1, 1]);
		expect(ringArea(t.rings[1])).toBe(-20 * 20); // the bigger hole stays
	});
	it('a picture with a transparent backdrop reads it as white', () => {
		const rgba = new Uint8ClampedArray(32 * 32 * 4); // all transparent black
		for (let y = 8; y < 24; y++) for (let x = 8; x < 24; x++) rgba.set([20, 20, 200, 255], (y * 32 + x) * 4);
		const t = traceRegion(rgba, 32, 32, { at: [16, 16], minArea: 4 });
		if ('error' in t) throw new Error(t.error);
		expect(t.background).toEqual([255, 255, 255]);
		expect(Math.abs(ringArea(t.rings[0]))).toBe(16 * 16);
	});
});
