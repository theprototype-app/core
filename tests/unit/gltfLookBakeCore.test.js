import { describe, it, expect } from 'vitest';
import {
	lookBakeNeeds,
	lookBakeSize,
	decodeEmissive,
	exportMaterialFields,
	lookBakeSummary,
	linearToSrgb,
	LOOK_BAKE_NO_UV
} from '../../src/lib/gltfLookBakeCore.js';
import { bakeSizeFor } from '../../src/lib/shaderBakeCore.js';

/** one RGBA pixel in the light pass's e / (1 + e) code @param {number} e @param {number} [a] */
const enc = (e, a = 255) => {
	const x = Math.round((e / (1 + e)) * 255);
	return [x, x, x, a];
};

describe('gltf look bake: what needs a bake', () => {
	it('a plain material exports as it is', () => {
		expect(lookBakeNeeds({})).toBe(null);
		expect(lookBakeNeeds({ shader: false, light: false })).toBe(null);
	});
	it('a shader, baked light, or both', () => {
		expect(lookBakeNeeds({ shader: true })).toEqual({ shader: true, light: false });
		expect(lookBakeNeeds({ light: true })).toEqual({ shader: false, light: true });
		expect(lookBakeNeeds({ shader: true, light: true })).toEqual({ shader: true, light: true });
	});
});

describe('gltf look bake: size', () => {
	it('1024 by default, 2048 when asked, nothing else', () => {
		expect(lookBakeSize(undefined)).toBe(1024);
		expect(lookBakeSize(2048)).toBe(2048);
		expect(lookBakeSize('2048')).toBe(2048);
		expect(lookBakeSize(4096)).toBe(1024);
	});
	it('the export ceiling lets 2048 through; the Inspector bake stays at 1024', () => {
		expect(bakeSizeFor(2048, 16384, 2048)).toBe(2048);
		expect(bakeSizeFor(2048, 16384)).toBe(1024);
		// never past the GPU
		expect(bakeSizeFor(2048, 1024, 2048)).toBe(1024);
	});
});

describe('gltf look bake: emissive decode', () => {
	it('scales to the brightest pixel and says the scale', () => {
		const px = new Uint8Array([...enc(2), ...enc(1), ...enc(0)]);
		const { strength } = decodeEmissive(px);
		expect(strength).toBeGreaterThan(1.9);
		expect(strength).toBeLessThan(2.1);
		expect(px[0]).toBe(255); // the brightest is white
		// half the light: sRGB of 0.5
		expect(Math.abs(px[4] - Math.round(linearToSrgb(0.5) * 255))).toBeLessThanOrEqual(3);
		expect(px[8]).toBe(0);
	});
	it('no light at all: strength 0 (the copy gets no emissive map)', () => {
		const px = new Uint8Array([...enc(0), ...enc(0)]);
		expect(decodeEmissive(px).strength).toBe(0);
	});
	it('pixels no triangle covered are left alone', () => {
		const px = new Uint8Array([...enc(1), 200, 200, 200, 0]);
		decodeEmissive(px);
		expect([...px.slice(4)]).toEqual([200, 200, 200, 0]);
	});
});

describe('gltf look bake: material mapping', () => {
	const map = { id: 'albedo' }, em = { id: 'emissive' }, ao = { id: 'ao' };
	it('a shader only: the colour bake becomes the map, the light map is dropped', () => {
		expect(exportMaterialFields({ albedo: map })).toEqual({ lightMap: null, map });
	});
	it('baked light past 1: white factor and the strength extension', () => {
		const f = exportMaterialFields({ emissive: { map: em, strength: 3 }, ao, aoIntensity: 0.8, bakedAo: true });
		expect(f.emissiveMap).toBe(em);
		expect(f.emissive).toEqual([1, 1, 1]);
		expect(f.emissiveIntensity).toBe(3);
		expect(f.aoMap).toBe(ao);
		expect(f.aoMapIntensity).toBe(0.8);
		expect(f.lightMap).toBe(null);
	});
	it('dim baked light: the factor carries it (no extension)', () => {
		const f = exportMaterialFields({ emissive: { map: em, strength: 0.25 } });
		expect(f.emissive).toEqual([0.25, 0.25, 0.25]);
		expect(f.emissiveIntensity).toBe(1);
	});
	it('a material with its own AO keeps it (no aoMap field)', () => {
		const f = exportMaterialFields({ emissive: { map: em, strength: 1 }, bakedAo: false });
		expect('aoMap' in f).toBe(false);
	});
	it('the bake AO that could not be drawn never leaves as the atlas', () => {
		const f = exportMaterialFields({ emissive: { map: em, strength: 1 }, bakedAo: true });
		expect(f.aoMap).toBe(null);
	});
});

describe('gltf look bake: summary', () => {
	it('nothing to say', () => {
		expect(lookBakeSummary({ baked: 0, skipped: [] })).toBe(null);
	});
	it('names every object left plain, three then a count', () => {
		const line = lookBakeSummary({
			baked: 2,
			skipped: [
				{ name: 'Rock', why: LOOK_BAKE_NO_UV },
				{ name: 'B', why: 'x' },
				{ name: 'C', why: 'x' },
				{ name: 'D', why: 'x' }
			]
		});
		expect(line).toContain('Baked the look of 2 objects into textures.');
		expect(line).toContain('"Rock" (no UVs to bake into; unwrap it first)');
		expect(line).toContain('and 1 more');
		expect(line).not.toMatch(/\u2014/);
	});
});
