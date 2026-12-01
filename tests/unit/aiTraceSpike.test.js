// SPIKE mac-ai-trace: the pure halves. referenceCore = the picture's pixel frame on the reference plane;
// traceCore = RGBA pixels -> closed rings (outer outlines and holes).
import { describe, it, expect } from 'vitest';
import { pictureSize, pixelToPlane, planeToPixel, metresPerPixel, latheProfile, calibratedWidth, gridStep } from '../../src/lib/ai/referenceCore.js';
import { traceRegion, maskRings, ringArea, simplifyRing, selectRegion, openMask, snapToEdge } from '../../src/lib/vector/traceCore.js';

const row = (o = {}) => ({ px: [800, 600], width: 8, position: [0, 0, 0], quaternion: [0, 0, 0, 1], ...o });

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

describe('referenceCore: the picture frame', () => {
	it('the picture keeps the window aspect, longest side as asked', () => {
		expect(pictureSize(row())).toEqual([1024, 768]);
		expect(pictureSize(row(), 512)).toEqual([512, 384]);
		expect(pictureSize(row({ crop: [0.25, 0, 0.25, 0] }))).toEqual([683, 1024]); // a 400 x 600 window
		expect(pictureSize(row({ px: [100, 50] }))).toEqual([200, 100]); // never more than twice the file
	});
	it('pixels map onto the plane and back; y turns over', () => {
		const u = row();
		const size = pictureSize(u);
		expect(pixelToPlane(u, size, [0, 0])).toEqual([-4, 3]);
		expect(pixelToPlane(u, size, [1024, 768])).toEqual([4, -3]);
		expect(pixelToPlane(u, size, [512, 384])).toEqual([0, 0]);
		const p = planeToPixel(u, size, pixelToPlane(u, size, [123, 456]));
		expect(p[0]).toBeCloseTo(123, 9);
		expect(p[1]).toBeCloseTo(456, 9);
		expect(metresPerPixel(u, size)).toBeCloseTo(8 / 1024, 12);
	});
	it('a cropped row: width is the visible width', () => {
		const u = row({ crop: [0.25, 0, 0.25, 0], width: 4 });
		const size = pictureSize(u);
		expect(pixelToPlane(u, size, [0, 0])[0]).toBeCloseTo(-2, 9);
		expect(pixelToPlane(u, size, [0, 0])[1]).toBeCloseTo(3, 9);
	});
	it('a lathe profile: radius from the axis, height from the lowest point, bottom to top', () => {
		const u = row();
		const size = pictureSize(u);
		const r = latheProfile(u, size, 512, [[512, 100], [562, 100], [612, 400], [612, 700], [512, 700]]);
		if ('error' in r) throw new Error(r.error);
		const k = 8 / 1024;
		expect(r.profile[0]).toEqual([0, 0]);
		expect(r.profile[1][0]).toBeCloseTo(100 * k, 5);
		expect(r.profile[4]).toEqual([0, Math.round(600 * k * 1e6) / 1e6]);
		expect(r.height).toBeCloseTo(600 * k, 5);
		expect(r.base[0]).toBeCloseTo(0, 9);
		expect(r.base[1]).toBeCloseTo(3 - 700 * k, 9);
		expect('error' in latheProfile(u, size, NaN, [[1, 2], [3, 4]])).toBe(true);
	});
	it('calibrate: 512 pixels that are 6 m make the 1024-pixel picture 12 m wide', () => {
		const u = row();
		expect(calibratedWidth(u, pictureSize(u), [100, 300], [612, 300], 6)).toBeCloseTo(12, 9);
		expect(calibratedWidth(u, pictureSize(u), [100, 300], [100, 300], 6)).toBe(null);
	});
	it('grid steps', () => {
		expect(gridStep(1024)).toBe(100);
		expect(gridStep(512)).toBe(50);
		expect(gridStep(2048)).toBe(200);
	});
});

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
		const filled = traceRegion(rgba, 64, 64, { at: [12, 12], holes: false, minArea: 4 });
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
	it('snapToEdge moves points placed 4 px off a disc onto its edge, along the normal; no edge near = no move', () => {
		const rgba = picture(256, 256, (x, y) => (Math.hypot(x - 128, y - 128) < 80 ? [20, 20, 20] : null));
		const off = Array.from({ length: 24 }, (_, i) => [128 + 84 * Math.cos((i / 24) * Math.PI * 2), 128 + 84 * Math.sin((i / 24) * Math.PI * 2)]);
		const s = snapToEdge(rgba, 256, 256, off, { radius: 8 });
		expect(s.moved).toBe(24);
		for (const p of s.points) expect(Math.abs(Math.hypot(p[0] - 128, p[1] - 128) - 80)).toBeLessThan(1.3);
		const far = Array.from({ length: 12 }, (_, i) => [128 + 110 * Math.cos((i / 12) * Math.PI * 2), 128 + 110 * Math.sin((i / 12) * Math.PI * 2)]);
		expect(snapToEdge(rgba, 256, 256, far, { radius: 8 }).moved).toBe(0);
		// an open run keeps its two ends
		const open = snapToEdge(rgba, 256, 256, off.slice(0, 6), { radius: 8, closed: false });
		expect(open.points[0]).toEqual(off[0]);
		expect(open.points[5]).toEqual(off[5]);
		expect(open.moved).toBe(4);
	});
});
