// @ts-nocheck
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { normalizeRelief } from '../../src/lib/materialParamRules.js';
import { guessMapSlot } from '../../src/lib/materialMapSet.js';
import { applyRelief, carryMapSlots } from '../../src/lib/materialMapTextures.js';
import { materialSignature } from '../../src/lib/kitInstancingCore.js';

describe('deep relief on a material', () => {
	it('keeps two switches and nothing else a message carries', () => {
		expect(normalizeRelief({ shadow: false, cut: true, depth: 1e9, __proto__: { x: 1 } })).toEqual({ shadow: false, cut: true });
		expect(normalizeRelief({})).toEqual({ shadow: true, cut: false });
		for (const bad of [null, undefined, 5, 'on', [], true]) expect(normalizeRelief(bad)).toBe(null);
	});
	it('turns on and off, and leaves no field behind', () => {
		const m = new THREE.MeshStandardMaterial();
		applyRelief(m, { cut: true });
		expect(m.userData).toEqual({ relief: { shadow: true, cut: true } });
		applyRelief(m, null);
		expect(m.userData).toEqual({});
		expect(() => applyRelief(null, {})).not.toThrow();
	});
	it('goes with the height map to another material type', () => {
		const from = new THREE.MeshStandardMaterial({ bumpMap: new THREE.Texture(), bumpScale: 0.05 });
		applyRelief(from, {});
		const to = new THREE.MeshPhysicalMaterial();
		carryMapSlots(from, to);
		expect([to.bumpMap === from.bumpMap, to.bumpScale, to.userData.relief]).toEqual([true, 0.05, { shadow: true, cut: false }]);
	});
	it('takes a kit piece out of its batch when its depth or relief changes', () => {
		const m = new THREE.MeshStandardMaterial({ bumpMap: new THREE.Texture() });
		const a = materialSignature(m);
		m.bumpScale = 0.05;
		const b = materialSignature(m);
		applyRelief(m, {});
		expect(new Set([a, b, materialSignature(m)]).size).toBe(3);
	});
	it('a relief record from a file is read, never carried along whole', () => {
		const m = new THREE.MeshStandardMaterial({ bumpMap: new THREE.Texture() });
		m.userData.relief = { cut: true, junk: 'x'.repeat(1e5) };
		expect(materialSignature(m).length).toBeLessThan(2000);
	});
	it('knows a height picture by its file name', () => {
		for (const n of ['wall_height.png', 'Rock_Displacement.jpg', 'brick_disp_1k.jpg', 'bump.webp']) expect(guessMapSlot(n), n).toBe('bumpMap');
		expect(guessMapSlot('height_marker_color.png')).toBe('map');
	});
});
