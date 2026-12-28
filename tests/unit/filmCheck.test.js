// the film safety net's verdict (src/lib/render/filmCheck.js)
import { describe, it, expect } from 'vitest';
import { flatPicture, emptyRead, firstPicture, CANNOT_FILM } from '../../src/lib/render/filmCheck.js';

/** @param {number} n pixels @param {number[]} rgba */
const filled = (n, rgba) => {
	const px = new Uint8ClampedArray(n * 4);
	for (let i = 0; i < n; i++) px.set(rgba, i * 4);
	return px;
};
/** a picture with something in it */
const scene = (n = 400) => {
	const px = filled(n, [20, 30, 40, 255]);
	for (let i = 100; i < 180; i++) px.set([220, 180, 90, 255], i * 4);
	return px;
};

describe('film safety net', () => {
	it('the words are the ruled ones', () => {
		expect(CANNOT_FILM).toBe('This browser cannot film the Cinematic view. Switch to the normal view and record again.');
	});

	it('knows one colour from a picture', () => {
		expect(flatPicture(filled(400, [0, 0, 0, 0]))).toBe(true);
		expect(flatPicture(filled(400, [9, 9, 9, 255]))).toBe(true);
		expect(flatPicture(scene())).toBe(false);
		const dot = filled(400, [0, 0, 0, 255]);
		dot.set([0, 0, 40, 255], 4 * 7);
		expect(flatPicture(dot)).toBe(false);
	});

	it('an empty fast reading of a real view is caught, transparent or black', () => {
		expect(emptyRead(filled(400, [0, 0, 0, 0]), scene())).toBe(true);
		expect(emptyRead(filled(400, [0, 0, 0, 255]), scene())).toBe(true);
		expect(emptyRead(filled(400, [255, 255, 255, 255]), scene())).toBe(true);
	});

	it('a truly black scene does not trip it', () => {
		expect(emptyRead(filled(400, [0, 0, 0, 255]), filled(400, [0, 0, 0, 255]))).toBe(false);
		// read transparent, packed opaque black: the film is seen over black, so it is the same film
		expect(emptyRead(filled(400, [0, 0, 0, 0]), filled(400, [0, 0, 0, 255]))).toBe(false);
		// but a film that keeps transparency would lose the black
		expect(emptyRead(filled(400, [0, 0, 0, 0]), filled(400, [0, 0, 0, 255]), true)).toBe(true);
	});

	it('a scene of one other colour does not trip it, nor a stray pixel or two', () => {
		expect(emptyRead(filled(400, [40, 90, 200, 255]), filled(400, [41, 90, 199, 255]))).toBe(false);
		const stray = filled(400, [0, 0, 0, 255]);
		stray.set([255, 255, 255, 255], 0);
		stray.set([255, 255, 255, 255], 40);
		expect(emptyRead(filled(400, [0, 0, 0, 255]), stray)).toBe(false);
	});

	it('a fast reading with a picture in it is never called empty', () => {
		expect(emptyRead(scene(), filled(400, [0, 0, 0, 255]))).toBe(false);
		expect(emptyRead(scene(), scene())).toBe(false);
	});

	it('odd input says nothing', () => {
		expect(emptyRead(new Uint8ClampedArray(0), new Uint8ClampedArray(0))).toBe(false);
		expect(emptyRead(filled(4, [0, 0, 0, 0]), scene())).toBe(false);
		expect(firstPicture(null)).toBe(null);
		expect(firstPicture({ width: 0, height: 0 })).toBe(null);
	});
});
