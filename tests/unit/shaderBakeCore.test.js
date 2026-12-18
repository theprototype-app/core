// bake-slot-shader: the pure half of "Bake to texture" (size, format, rows, seam padding, refusals, shader edits).
import { describe, it, expect } from 'vitest';
import {
	BAKE_SIZE,
	bakeSizeFor,
	bakeRefusal,
	uvBakeVertex,
	albedoBakeFragment,
	ALBEDO_ANCHOR,
	gpuRowsToImage,
	padIslands,
	bakedImage
} from '../../src/lib/shaderBakeCore.js';

/** an RGBA buffer of `size`, every pixel empty except those `paint` returns a colour for
 * @param {number} size @param {(x: number, y: number) => number[] | null} paint */
function gpu(size, paint) {
	const px = new Uint8Array(size * size * 4);
	for (let y = 0; y < size; y++)
		for (let x = 0; x < size; x++) {
			const c = paint(x, y);
			if (c) px.set([...c, 255], (y * size + x) * 4);
		}
	return px;
}

describe('bake size', () => {
	it('defaults to the texture ceiling and stays a power of two in 64..1024', () => {
		expect(bakeSizeFor(undefined)).toBe(BAKE_SIZE);
		expect(BAKE_SIZE).toBe(1024);
		expect(bakeSizeFor(700)).toBe(512);
		expect(bakeSizeFor(4096)).toBe(1024);
		expect(bakeSizeFor(10)).toBe(64);
		expect(bakeSizeFor(-5)).toBe(1024);
	});
	it('never passes what the GPU can draw into', () => {
		expect(bakeSizeFor(1024, 256)).toBe(256);
		expect(bakeSizeFor(undefined, 0)).toBe(1024);
	});
});

describe('bake output', () => {
	it('is size x size RGBA, top row first, fully opaque', () => {
		const size = 64;
		const out = bakedImage(gpu(size, () => [10, 20, 30]), size);
		expect(out.size).toBe(size);
		expect(out.data).toBeInstanceOf(Uint8ClampedArray);
		expect(out.data.length).toBe(size * size * 4);
		expect(out.covered).toBe(1);
		for (let i = 3; i < out.data.length; i += 4) expect(out.data[i]).toBe(255);
	});
	it('flips rows for a flipping texture (v = 1 on top) and keeps them for a glTF map', () => {
		const size = 64;
		// the GPU's row 0 is v = 0 (bottom): red there, blue on its top row
		const px = gpu(size, (/** @type {number} */ x, /** @type {number} */ y) => (y === 0 ? [255, 0, 0] : y === size - 1 ? [0, 0, 255] : [0, 255, 0]));
		const flipped = gpuRowsToImage(px, size, true);
		expect([...flipped.slice(0, 3)]).toEqual([0, 0, 255]);
		const kept = gpuRowsToImage(px, size, false);
		expect([...kept.slice(0, 3)]).toEqual([255, 0, 0]);
	});
	it('pads islands past their edge and fills the rest with the mean colour', () => {
		const size = 64;
		// one island: the left half, red
		const px = gpu(size, (/** @type {number} */ x) => (x < 32 ? [200, 0, 0] : null));
		const out = bakedImage(px, size, { flipY: false, pad: 4 });
		expect(out.covered).toBe(0.5);
		const at = (/** @type {number} */ x, /** @type {number} */ y) => [...out.data.slice((y * size + x) * 4, (y * size + x) * 4 + 4)];
		expect(at(35, 10)).toEqual([200, 0, 0, 255]); // inside the pad
		expect(at(60, 10)).toEqual([200, 0, 0, 255]); // past it: the mean of the bake
	});
	it('pads with neighbour means between two colours', () => {
		const size = 64;
		const px = gpu(size, (/** @type {number} */ x) => (x < 10 ? [100, 100, 100] : x > 12 ? [200, 200, 200] : null));
		const data = gpuRowsToImage(px, size, false);
		padIslands(data, size, 1);
		const mid = (10 * size + 11) * 4;
		expect(data[mid]).toBeGreaterThan(100);
		expect(data[mid]).toBeLessThan(200);
	});
	it('reports nothing drawn as covered 0', () => {
		expect(bakedImage(new Uint8Array(64 * 64 * 4), 64).covered).toBe(0);
	});
	it('refuses a buffer of the wrong size', () => {
		expect(() => bakedImage(new Uint8Array(10), 64)).toThrow();
	});
});

describe('refusals', () => {
	const ok = { desktop: true, shadersOn: true, driven: true, codeReady: true, hasUv: true, tiled: false, hasMap: false, mapImage: true };
	it('lets a desktop bake a driven, unwrapped, untiled slot', () => {
		expect(bakeRefusal(ok)).toBeNull();
	});
	it('says why not, one reason at a time', () => {
		expect(bakeRefusal({ ...ok, desktop: false })).toMatch(/desktop only/);
		expect(bakeRefusal({ ...ok, shadersOn: false })).toMatch(/switched off on this device/);
		expect(bakeRefusal({ ...ok, driven: false })).toMatch(/No shader/);
		expect(bakeRefusal({ ...ok, codeReady: false })).toMatch(/not drawn on this device yet/);
		expect(bakeRefusal({ ...ok, hasUv: false })).toMatch(/no UVs/);
		expect(bakeRefusal({ ...ok, tiled: true })).toMatch(/tiling/);
		expect(bakeRefusal({ ...ok, hasMap: true, mapImage: false })).toMatch(/compressed/);
	});
	it('has no em dash in what it says', () => {
		for (const k of ['desktop', 'shadersOn', 'driven', 'codeReady', 'hasUv']) expect(bakeRefusal({ ...ok, [k]: false })).not.toMatch(/\u2014/);
	});
});

describe('shader edits', () => {
	it('puts the vertex at its UV place as the last statement of main', () => {
		const src = 'void main() {\n\tgl_Position = projectionMatrix * mvPosition;\n}\n';
		const out = uvBakeVertex(src);
		expect(out).toMatch(/mvPosition;\n\tgl_Position = vec4\( uv \* 2\.0 - 1\.0, 0\.0, 1\.0 \);\n}\n$/);
		expect(uvBakeVertex('float f() { return 1.0; }')).toBeNull();
	});
	it('writes the surface colour before the alpha test, sRGB encoded', () => {
		const src = 'void main() {\n#include <map_fragment>\n' + ALBEDO_ANCHOR + '\n#include <lights_fragment_end>\n}';
		const out = /** @type {string} */ (albedoBakeFragment(src));
		expect(out.indexOf('sRGBTransferOETF( vec4( diffuseColor.rgb, 1.0 ) )')).toBeLessThan(out.indexOf(ALBEDO_ANCHOR));
		expect(out.indexOf('#include <map_fragment>')).toBeLessThan(out.indexOf('gl_FragColor'));
		expect(albedoBakeFragment('void main() { gl_FragColor = vec4(1.0); }')).toBeNull();
	});
});
