// 110 reference-trace: the PURE half. referenceCore = the reference picture's pixel frame on its plane (the pixels a
// trace is given in), calibrate and level.
import { describe, it, expect } from 'vitest';
import { pictureSize, pixelToPlane, planeToPixel, metresPerPixel, calibratedWidth, gridStep, levelQuaternion } from '../../src/lib/ai/referenceCore.js';

const row = (o = {}) => ({ px: [800, 600], width: 8, position: [0, 0, 0], quaternion: [0, 0, 0, 1], ...o });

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

describe('referenceCore: level ("this line is horizontal")', () => {
	/** v turned by q @param {number[]} q @param {number[]} v */
	const turn = (q, v) => {
		const [x, y, z, w] = q;
		const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
		return [v[0] + w * t[0] + (y * t[2] - z * t[1]), v[1] + w * t[1] + (z * t[0] - x * t[2]), v[2] + w * t[2] + (x * t[1] - y * t[0])];
	};
	/** the world direction of the picture line a-b on the row @param {any} u @param {number[]} a @param {number[]} b */
	const lineIn = (u, a, b) => {
		const size = pictureSize(u);
		const pa = pixelToPlane(u, size, a);
		const pb = pixelToPlane(u, size, b);
		const l = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
		return turn(u.quaternion, [(pb[0] - pa[0]) / l, (pb[1] - pa[1]) / l, 0]);
	};
	const FLAT = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]; // lying face up
	const A = [100, 300];
	const B = [900, 280]; // rises 20 px over 800: 1.43 degrees

	it('a standing picture: the line comes to the world horizontal by the small turn it needs, about the normal', () => {
		const u = row();
		const r = /** @type {any} */ (levelQuaternion(u, pictureSize(u), A, B));
		expect(r.degrees).toBeCloseTo(-1.43, 2); // the line rises to the right, so the picture turns clockwise
		const d = lineIn({ ...u, quaternion: r.quaternion }, A, B);
		expect(Math.abs(d[1])).toBeLessThan(1e-5);
		expect(Math.abs(d[2])).toBeLessThan(1e-5);
		// the normal did not move: it turned in its own plane
		expect(turn(r.quaternion, [0, 0, 1]).map((c) => Math.round(c * 1e5) / 1e5)).toEqual([0, 0, 1]);
	});

	it('a line has no direction: b to a is the same turn; a level line is left alone', () => {
		const u = row();
		const size = pictureSize(u);
		expect(levelQuaternion(u, size, B, A)).toEqual(levelQuaternion(u, size, A, B));
		expect(levelQuaternion(u, size, [100, 300], [900, 300])).toEqual({ quaternion: [0, 0, 0, 1], degrees: 0 });
		expect(levelQuaternion(u, size, A, A)).toBe(null);
	});

	it('vertical: the line stands upright; never more than 90 degrees either way', () => {
		const u = row();
		const size = pictureSize(u);
		const r = /** @type {any} */ (levelQuaternion(u, size, [500, 100], [520, 700], true));
		const d = lineIn({ ...u, quaternion: r.quaternion }, [500, 100], [520, 700]);
		expect(Math.abs(d[0])).toBeLessThan(1e-5);
		expect(Math.abs(r.degrees)).toBeLessThan(5);
		for (const b of [[900, 10], [900, 590], [110, 10], [110, 590]]) expect(Math.abs(/** @type {any} */ (levelQuaternion(u, size, [500, 300], b)).degrees)).toBeLessThanOrEqual(90);
	});

	it('a plan lying flat: a wall comes to the world X axis (vertical: to Z), and the plan stays flat', () => {
		const u = row({ quaternion: FLAT });
		const size = pictureSize(u);
		const r = /** @type {any} */ (levelQuaternion(u, size, A, B));
		const d = lineIn({ ...u, quaternion: r.quaternion }, A, B);
		expect(Math.abs(d[2])).toBeLessThan(1e-5);
		expect(Math.abs(d[1])).toBeLessThan(1e-5);
		expect(Math.abs(r.degrees)).toBeCloseTo(1.43, 2);
		expect(turn(r.quaternion, [0, 0, 1])[1]).toBeCloseTo(1, 5);
		const v = /** @type {any} */ (levelQuaternion(u, size, [500, 100], [520, 700], true));
		expect(Math.abs(lineIn({ ...u, quaternion: v.quaternion }, [500, 100], [520, 700])[0])).toBeLessThan(1e-5);
	});

	it('a turned standing picture is levelled in its own plane (crop and flips are the picture the pixels are in)', () => {
		const s = Math.sin(Math.PI / 6);
		const u = row({ quaternion: [0, s, 0, Math.cos(Math.PI / 6)], crop: [0.1, 0, 0.1, 0] }); // 60 degrees about Y
		const size = pictureSize(u);
		const r = /** @type {any} */ (levelQuaternion(u, size, [50, 300], [600, 250]));
		expect(Math.abs(lineIn({ ...u, quaternion: r.quaternion }, [50, 300], [600, 250])[1])).toBeLessThan(1e-5);
	});
});

// 110-reference-trace-b: rows 4 (lathe from a side view) and 5 (snap to the edge)
import { latheProfile, snapToEdge, snapRadius } from '../../src/lib/ai/referenceCore.js';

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

describe('referenceCore: lathe from a side view (row 4)', () => {
	it('radius from the axis, height from the lowest point, bottom to top', () => {
		const u = row();
		const size = pictureSize(u);
		const r = latheProfile(u, size, 512, [[512, 100], [562, 100], [612, 400], [612, 700], [512, 700]]);
		if ('error' in r) throw new Error(r.error);
		const k = 8 / 1024;
		expect(r.profile[0]).toEqual([0, 0]);
		expect(r.profile[1][0]).toBeCloseTo(100 * k, 5);
		expect(r.profile[4]).toEqual([0, Math.round(600 * k * 1e6) / 1e6]);
		expect(r.height).toBeCloseTo(600 * k, 5);
		expect(r.radius).toBeCloseTo(100 * k, 5);
		expect(r.base[0]).toBeCloseTo(0, 9);
		expect(r.base[1]).toBeCloseTo(3 - 700 * k, 9);
	});
	it('the left side works the same as the right', () => {
		const u = row();
		const size = pictureSize(u);
		const r = latheProfile(u, size, 512, [[512, 700], [412, 700], [412, 100], [512, 100]]);
		if ('error' in r) throw new Error(r.error);
		expect(r.profile[1][0]).toBeCloseTo(100 * (8 / 1024), 5);
	});
	it('says why: no axis, both sides, no height, too few points', () => {
		const u = row();
		const size = pictureSize(u);
		expect('error' in latheProfile(u, size, NaN, [[1, 2], [3, 4]])).toBe(true);
		const both = latheProfile(u, size, 512, [[400, 700], [600, 100]]);
		expect('error' in both && both.error).toMatch(/BOTH sides/);
		expect('error' in latheProfile(u, size, 512, [[520, 100], [600, 100]])).toBe(true);
		expect('error' in latheProfile(u, size, 512, [[520, 100]])).toBe(true);
	});
});

describe('referenceCore: snap to the edge (row 5)', () => {
	it('points placed 4 px off a disc land on its edge, along the normal; no edge near = no move', () => {
		const rgba = picture(256, 256, (x, y) => (Math.hypot(x - 128, y - 128) < 80 ? [20, 20, 20] : null));
		const off = Array.from({ length: 24 }, (_, i) => [128 + 84 * Math.cos((i / 24) * Math.PI * 2), 128 + 84 * Math.sin((i / 24) * Math.PI * 2)]);
		const s = snapToEdge(rgba, 256, 256, off, { radius: 8 });
		expect(s.moved).toBe(24);
		for (const p of s.points) expect(Math.abs(Math.hypot(p[0] - 128, p[1] - 128) - 80)).toBeLessThan(1.3);
		const far = Array.from({ length: 12 }, (_, i) => [128 + 110 * Math.cos((i / 12) * Math.PI * 2), 128 + 110 * Math.sin((i / 12) * Math.PI * 2)]);
		expect(snapToEdge(rgba, 256, 256, far, { radius: 8 }).moved).toBe(0);
	});
	it('an open run keeps its two ends (a lathe profile ends on the axis)', () => {
		const rgba = picture(256, 256, (x, y) => (Math.hypot(x - 128, y - 128) < 80 ? [20, 20, 20] : null));
		const off = Array.from({ length: 6 }, (_, i) => [128 + 84 * Math.cos((i / 24) * Math.PI * 2), 128 + 84 * Math.sin((i / 24) * Math.PI * 2)]);
		const open = snapToEdge(rgba, 256, 256, off, { radius: 8, closed: false });
		expect(open.points[0]).toEqual(off[0]);
		expect(open.points[5]).toEqual(off[5]);
		expect(open.moved).toBe(4);
	});
	it('no bias on a hard straight edge: 3 px off either side lands within half a pixel', () => {
		const rgba = picture(200, 200, (x) => (x < 100 ? [0, 0, 0] : null));
		for (const off of [-3, 3]) {
			const pts = [[100 + off, 40], [100 + off, 100], [100 + off, 160]];
			const s = snapToEdge(rgba, 200, 200, pts, { radius: 8, closed: false });
			expect(Math.abs(s.points[1][0] - 100)).toBeLessThan(0.5);
		}
	});
	it('a low-contrast picture moves nothing', () => {
		const rgba = picture(200, 200, (x) => (x < 100 ? [250, 250, 250] : null));
		const s = snapToEdge(rgba, 200, 200, [[97, 40], [97, 100], [97, 160]], { radius: 8, closed: false });
		expect(s.moved).toBe(0);
	});
	it('snapRadius: true = 10, a number is clamped, anything else = none', () => {
		expect(snapRadius(true)).toBe(10);
		expect(snapRadius(4)).toBe(4);
		expect(snapRadius(500)).toBe(64);
		expect(snapRadius(false)).toBe(0);
		expect(snapRadius(undefined)).toBe(0);
		expect(snapRadius('x')).toBe(0);
	});
});
