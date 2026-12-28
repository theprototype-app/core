import { describe, it, expect } from 'vitest';
import { paddedRow, unpadRows, gpuOf, createFilmReader, filmReaderFor } from '../../src/lib/render/gpuFilm.js';

describe('gpuFilm: rows of a texture copy', () => {
	it('pads a row to 256 bytes', () => {
		expect(paddedRow(1)).toBe(256);
		expect(paddedRow(64)).toBe(256);
		expect(paddedRow(65)).toBe(512);
		expect(paddedRow(480)).toBe(2048);
		expect(paddedRow(1920)).toBe(7680);
	});

	it('takes the padding out, top row first', () => {
		const w = 3;
		const h = 2;
		const row = paddedRow(w);
		const mapped = new Uint8Array(row * h).fill(99);
		for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mapped.set([10 * y + x, 1, 2, 255], y * row + x * 4);
		const out = unpadRows(mapped, w, h);
		expect(out.length).toBe(w * h * 4);
		expect(Array.from(out.subarray(0, 4))).toEqual([0, 1, 2, 255]);
		expect(Array.from(out.subarray(8, 12))).toEqual([2, 1, 2, 255]);
		expect(Array.from(out.subarray(12, 16))).toEqual([10, 1, 2, 255]);
		expect(out.includes(99)).toBe(false);
	});

	it('a width whose rows need no padding is copied whole', () => {
		const mapped = new Uint8Array(64 * 4 * 2).map((_, i) => (i % 4 === 3 ? 255 : i % 251));
		expect(Array.from(unpadRows(mapped, 64, 2))).toEqual(Array.from(mapped));
	});

	it('an opaque film gets alpha 255 and keeps its colours', () => {
		const mapped = new Uint8Array(256);
		mapped.set([40, 20, 10, 128, 0, 0, 0, 0], 0);
		const out = unpadRows(mapped, 2, 1);
		expect(Array.from(out)).toEqual([40, 20, 10, 255, 0, 0, 0, 255]);
	});

	it('a transparent film gets the alpha taken out of the colours', () => {
		const mapped = new Uint8Array(256);
		mapped.set([64, 32, 0, 128, 0, 0, 0, 0, 9, 8, 7, 255, 200, 200, 200, 100], 0);
		const out = unpadRows(mapped, 4, 1, true);
		expect(Array.from(out.subarray(0, 4))).toEqual([128, 64, 0, 128]);
		expect(Array.from(out.subarray(4, 8))).toEqual([0, 0, 0, 0]);
		expect(Array.from(out.subarray(8, 12))).toEqual([9, 8, 7, 255]);
		expect(Array.from(out.subarray(12, 16))).toEqual([255, 255, 255, 100]); // never over 255
	});

	it('no gpu = no reader', () => {
		expect(gpuOf(null)).toBe(null);
		expect(gpuOf({ backend: {} })).toBe(null);
		expect(createFilmReader({ getContext: () => null })).toBe(null);
		expect(gpuOf({ backend: { device: { createCommandEncoder() {} }, context: { getCurrentTexture() {} } } })).not.toBe(null);
	});
});

describe('the reader of the renderer that draws now', () => {
	it('is made once per renderer; another renderer lets the old one go', () => {
		const gpu = () => ({ backend: { device: { createCommandEncoder() {} }, context: { getCurrentTexture() {} } } });
		const a = gpu();
		const b = gpu();
		/** @type {any} */
		const holder = {};
		const ra = filmReaderFor(holder, a);
		expect(ra).not.toBe(null);
		expect(filmReaderFor(holder, a)).toBe(ra);
		const rb = filmReaderFor(holder, b);
		expect(rb).not.toBe(ra);
		expect(ra?.read({ sx: 0, sy: 0, sw: 1, sh: 1 }, 1, 1)).toBe(null); // let go: reads nothing more
		expect(filmReaderFor(holder, null)).toBe(null); // the normal view: no reader
		expect(filmReaderFor(holder, a)).not.toBe(ra);
	});
});

