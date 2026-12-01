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
