import { describe, it, expect } from 'vitest';
import { MeshStandardMaterial, MeshPhysicalMaterial, DoubleSide, ShaderChunk, ShaderLib } from 'three';
import { litMaterial, dropLit, throughOf } from '../../src/lib/softbody/softLit.js';

describe('light through cloth', () => {
	const make = () => new MeshStandardMaterial({ color: '#8d3b4a', side: DoubleSide });
	it('wears a copy that follows the material, which stays untouched', () => {
		/** @type {any} */
		const it_ = { cfg: { weight: 0.2 } };
		const m = make();
		const copy = litMaterial(it_, m);
		expect(copy).not.toBe(m);
		expect(Object.hasOwn(m, 'onBeforeCompile')).toBe(false);
		m.color.set('#00ff00');
		m.roughness = 0.3;
		expect(litMaterial(it_, m)).toBe(copy);
		expect(copy.color.getHexString()).toBe('00ff00');
		expect(copy.roughness).toBe(0.3);
		expect(Object.hasOwn(copy, 'onBeforeCompile')).toBe(true);
		const v = copy.version;
		m.needsUpdate = true;
		litMaterial(it_, m);
		expect(copy.version).toBeGreaterThan(v);
		dropLit(it_);
		expect(it_.lit).toBe(null);
	});
	it('leaves glass, see-through and other shaders alone', () => {
		for (const m of [new MeshPhysicalMaterial({ side: DoubleSide }), Object.assign(make(), { transparent: true }), Object.assign(make(), { onBeforeCompile() {} })]) expect(litMaterial({ cfg: { weight: 0.2 } }, m)).toBe(m);
	});
	it("three still has what it hooks into, and thin lets more through than thick", () => {
		expect(ShaderLib.standard.fragmentShader).toContain('#include <lights_physical_pars_fragment>');
		expect(ShaderChunk.lights_physical_pars_fragment).toMatch(/#define RE_Direct\s+RE_Direct_Physical/);
		expect(ShaderChunk.lights_physical_pars_fragment).toContain('diffuseContribution');
		expect(throughOf(0.08)).toBeGreaterThan(throughOf(0.45));
		expect(throughOf(5)).toBeLessThan(0.01);
	});
});
