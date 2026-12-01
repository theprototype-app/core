// 110 reference-trace: the PURE half. referenceCore = the reference picture's pixel frame on its plane (the pixels a
// trace is given in), calibrate and level.
import { describe, it, expect } from 'vitest';
import { pictureSize, pixelToPlane, planeToPixel, metresPerPixel, calibratedWidth, gridStep } from '../../src/lib/ai/referenceCore.js';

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
