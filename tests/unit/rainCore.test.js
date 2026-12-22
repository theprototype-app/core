// The scene's rain as data: clamps, the closed form everyone computes, and its trip through environment.js.
import { describe, it, expect, vi } from 'vitest';
import { get } from 'svelte/store';
import * as THREE from 'three';
// environment.js reaches one rune module (geometries.svelte.js), and this runner compiles no runes
vi.hoisted(() => void (/** @type {any} */ (globalThis).$state = (/** @type {any} */ v) => v));
import { rainOf, wetAt, rainPatched, rainIdle, approach } from '../../src/lib/weather/rainCore.js';
import { rainPresetOf, RAIN_PRESETS } from '../../src/lib/weather/rainPresets.js';
import { environment, setSceneRain, environmentSnapshot, environmentRestore, applyRemoteEnvironment, commitEnvironment } from '../../src/lib/environment.js';
import { installWetShader } from '../../src/lib/weather/wetShader.js';

describe('rainCore', () => {
	it('clamps what arrives and refuses what is not a record', () => {
		expect(rainOf(null)).toBe(null);
		expect(rainOf([1])).toBe(null);
		expect(rainOf('wet')).toBe(null);
		const r = rainOf({ level: 9, puddles: -1, soak: NaN, dry: 1e9, from: ['x', 7], at: -5, extra: 'no' });
		expect(r).toEqual({ level: 1, puddles: 0, soak: 8, dry: 3600, fall: true, shelter: true, from: [1, 1], at: 0 });
	});
	it('gets there exactly, and in the time it says', () => {
		expect(approach(0, 1, 8, 8)).toBe(1);
		expect(approach(0, 1, 4, 8)).toBeGreaterThan(0.5);
		expect(approach(1, 0, 0, 8)).toBe(1);
		expect(approach(1, 0, 5, 0)).toBe(0);
	});
	it('two people with the same record and clock agree; puddles outlast the film', () => {
		const wet = rainPatched(null, { level: 1, puddles: 1 }, 1000, 0);
		expect(wetAt(wet, 1000)).toEqual([1, 1]);
		const drying = rainPatched(wet, { level: 0, dry: 10 }, 5000);
		expect(wetAt(drying, 15000)[0]).toBe(0);
		expect(wetAt(drying, 15000)[1]).toBeGreaterThan(0.2);
		expect(rainIdle(drying, 15000)).toBe(false);
		expect(rainIdle(drying, 35000)).toBe(true);
		expect(wetAt(JSON.parse(JSON.stringify(drying)), 9000)).toEqual(wetAt(drying, 9000));
	});
	it('a change starts from how wet things are, not from the last target', () => {
		const wet = rainPatched(null, { level: 1 }, 0, 0);
		const drying = rainPatched(wet, { level: 0, dry: 10 }, 0);
		const again = rainPatched(drying, { level: 1 }, 5000);
		expect(again.from[0]).toBeCloseTo(wetAt(drying, 5000)[0]);
	});
	it('presets are recognised again', () => {
		for (const p of RAIN_PRESETS) expect(rainPresetOf(rainPatched(null, p.rain, 0, 0))).toBe(p.value);
		expect(rainPresetOf(null)).toBe('dry');
	});
});

describe('environment.rain', () => {
	it('is saved, restored, received clamped, and absent from a dry scene', () => {
		environmentRestore(null);
		expect(environmentSnapshot()).toBe(null);
		setSceneRain({ level: 0.7, puddles: 0.4 }, 0);
		const saved = /** @type {any} */ (environmentSnapshot());
		expect(saved.rain.level).toBe(0.7);
		environmentRestore(null);
		expect(get(environment).rain).toBe(undefined);
		environmentRestore(saved);
		expect(get(environment).rain.puddles).toBe(0.4);
		applyRemoteEnvironment({ preset: 'studio', rain: { level: 50 }, changedAt: Date.now() + 5000 });
		expect(get(environment).rain.level).toBe(1);
		commitEnvironment({ preset: 'studio' });
		expect(get(environment).rain.level).toBe(1); // not named = left alone
		commitEnvironment({ preset: 'studio', rain: null });
		expect(environmentSnapshot()).toBe(null);
	});
});

describe('wetShader', () => {
	it('three still has every name the block uses, and an unmarked material is untouched', () => {
		const C = /** @type {any} */ (THREE.ShaderChunk);
		const before = C.lights_physical_fragment;
		for (const name of ['material.diffuseContribution', 'material.clearcoatF0', 'material.sheenColor', 'material.clearcoatRoughness']) expect(before).toContain(name);
		expect(C.normal_fragment_begin).toContain('vec3 nonPerturbedNormal');
		expect(C.clearcoat_normal_fragment_begin).toContain('vec3 clearcoatNormal');
		installWetShader();
		installWetShader();
		const added = C.lights_physical_fragment.slice(before.length).trim();
		expect(added.startsWith('#ifdef TP_WET')).toBe(true);
		expect(added.endsWith('#endif')).toBe(true);
		expect(added.match(/float wetOpen/g)).toHaveLength(1);
	});
});
