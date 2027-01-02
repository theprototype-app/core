import { describe, it, expect } from 'vitest';
import { imagePlaneSize, yawToward, looksLikePanorama, DROP_PLANE_MAX_M } from '../../src/lib/explorerImagePlane.js';

describe('imagePlaneSize', () => {
	it('is 1 px = 1 cm with the true aspect', () => {
		expect(imagePlaneSize(400, 300)).toEqual({ w: 4, h: 3, capped: false });
	});
	it('caps the larger side and keeps the aspect', () => {
		const s = imagePlaneSize(4000, 2000);
		expect(s.w).toBe(DROP_PLANE_MAX_M);
		expect(s.h).toBe(2.5);
		expect(s.capped).toBe(true);
	});
	it('honours a custom cap', () => {
		expect(imagePlaneSize(1000, 1000, 2).w).toBe(2);
	});
	it('floors a tiny image at 5 cm', () => {
		expect(imagePlaneSize(1, 1)).toEqual({ w: 0.05, h: 0.05, capped: false });
	});
});

describe('yawToward', () => {
	it('faces +Z when the viewer is in front', () => {
		expect(yawToward([0, 0, 0], { x: 0, z: 5 })).toBeCloseTo(0);
	});
	it('turns toward a viewer on +X', () => {
		expect(yawToward([0, 0, 0], { x: 5, z: 0 })).toBeCloseTo(Math.PI / 2);
	});
});

describe('looksLikePanorama', () => {
	it('takes a 2:1 png or webp', () => {
		expect(looksLikePanorama(4096, 2048, 'sky.png')).toBe(true);
		expect(looksLikePanorama(2048, 1024, 'sky.WEBP')).toBe(true);
	});
	it('leaves jpg (the UltraHDR path), other shapes and tiny images', () => {
		expect(looksLikePanorama(4096, 2048, 'sky.jpg')).toBe(false);
		expect(looksLikePanorama(1000, 1000, 'a.png')).toBe(false);
		expect(looksLikePanorama(64, 32, 'a.png')).toBe(false);
	});
});
