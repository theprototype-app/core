// The scene's rain as data: clamps, the closed form everyone computes, and its trip through environment.js.
import { describe, it, expect, vi } from 'vitest';
import { get } from 'svelte/store';
import * as THREE from 'three';
// environment.js reaches one rune module (geometries.svelte.js), and this runner compiles no runes
vi.hoisted(() => void (/** @type {any} */ (globalThis).$state = (/** @type {any} */ v) => v));
import { rainOf, wetOf } from '../../src/lib/weather/rainCore.js';
import { wetAt, rainPatched, rainIdle, approach } from '../../src/lib/weather/rainMath.js';
import { setSceneRain } from '../../src/lib/weather/wetActions.js';
import { wet, driedOut } from '../../src/lib/weather/wetGate.js';
import { rainPresetOf, RAIN_PRESETS } from '../../src/lib/weather/rainPresets.js';
import { environment, environmentSnapshot, environmentRestore, applyRemoteEnvironment, commitEnvironment } from '../../src/lib/environment.js';
import { driven, zones, rainShown, runPlayRain, noteWet, noteWetZone } from '../../src/lib/weather/wetSources.js';
import { isLocked } from '../../src/stores/sceneStore.js';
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
	it('a stamp far in the future reads as settled, and a timed change keeps the other time', () => {
		expect(wetAt(/** @type {any} */ (rainOf({ level: 0, from: [1, 1], at: 1e15 })), 5000)).toEqual([0, 0]);
		const r = rainPatched(null, { level: 1, dry: 60 }, 0, 10);
		expect([r.soak, r.dry]).toEqual([10, 60]);
		expect(rainPatched(r, { level: 0 }, 10000, 5)).toMatchObject({ soak: 10, dry: 5 });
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

	it('the light on a wetting surface grows with the water, and never outshines the soaked one', () => {
		installWetShader();
		const code = /** @type {any} */ (THREE.ShaderChunk).lights_physical_fragment;
		// the coat's own lines, run as JavaScript (F0 as one number)
		const lines = code.slice(code.indexOf('float wetCoat'), code.indexOf('clearcoatNormal = wetTop'));
		const js = lines.replace(/\/\/.*$/gm, '').replace(/float (wet\w+) =/g, 'const $1 =').replace(/vec3\(([\d.]+)\)/g, '$1');
		const run = new Function('material', 'wetFilm', 'wetPool', 'wetUp', 'mix', 'max', 'smoothstep', js + '; return material;');
		const { lerp, smoothstep } = THREE.MathUtils;
		const step = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ x) => smoothstep(x, a, b);
		const coat = (/** @type {number} */ film, pool = 0, own = 0, rough = 0.045) => run({ clearcoat: own, clearcoatF0: 0.04, clearcoatRoughness: rough }, film, pool, 0.2, lerp, Math.max, step);
		// a sun's spot at its brightest: the coat's strength times GGX's peak
		const spot = (/** @type {any} */ m) => (m.clearcoat * m.clearcoatF0) / m.clearcoatRoughness ** 4;
		let last = 0;
		for (let i = 0; i <= 100; i++) {
			const now = spot(coat(i / 100));
			expect(now).toBeGreaterThanOrEqual(last);
			expect(now - last).toBeLessThan(spot(coat(1)) * 0.02);
			last = now;
		}
		// soaked, and under standing water, as it always was
		expect(coat(1).clearcoatRoughness).toBeCloseTo(lerp(0.045, 0.26, 0.65), 6);
		expect(coat(1).clearcoatF0).toBeCloseTo(lerp(0.04, 0.02, 0.65), 6);
		expect(coat(1, 1).clearcoatRoughness).toBeCloseTo(0.045, 6);
		// a varnish of its own keeps its shine until water covers it
		expect(coat(0, 0, 1, 0.1).clearcoatRoughness).toBeCloseTo(0.1, 6);
		expect(coat(0.01, 0, 1, 0.1).clearcoatRoughness).toBeLessThan(0.102);
	});
});

describe('an object of its own, and the nodes', () => {
	it('userData.wet is clamped, and the default is not stored', () => {
		expect(wetOf({ amount: 0, rain: true })).toBe(null);
		expect(wetOf({ amount: 7, rain: 'x' })).toEqual({ amount: 1, rain: true });
		expect(wetOf({ amount: 'soaked', rain: false })).toEqual({ amount: 0, rain: false });
		expect(wetOf('wet')).toBe(null);
	});
	it('Set Rain is a play layer: refused outside Play, gone when Play ends', () => {
		setSceneRain(null);
		isLocked.set(/** @type {any} */ (false));
		expect(runPlayRain(1, 5)).toBe(false);
		expect(rainShown()).toBe(null);
		isLocked.set(/** @type {any} */ (true));
		expect(runPlayRain(1, 5, 1000)).toBe(true);
		expect(rainShown().level).toBe(1);
		expect(wetAt(rainShown(), 6000)[0]).toBe(1);
		runPlayRain('lots', NaN, 1000);
		expect(rainShown().level).toBeGreaterThanOrEqual(0);
		isLocked.set(/** @type {any} */ (false));
		expect(rainShown()).toBe(null);
	});
	it('zones and driven amounts are clamped, and there is a limit to zones', () => {
		noteWet({ uuid: 'a' }, 9, true);
		expect(driven.get('a')?.amount).toBe(1);
		for (let i = 0; i < 100; i++) noteWetZone('z' + i, {}, 1e9, 9, false);
		expect(zones.size).toBe(64);
		expect(zones.get('z0')).toMatchObject({ radius: 200, strength: -1 });
		noteWetZone('z0', {}, 3, undefined, true);
		expect(zones.get('z0')?.strength).toBe(1);
		zones.clear();
		driven.clear();
	});
});

describe('wetGate: the boot half', () => {
	it('a call made before the chunk is here still lands, in order, and a scene that dried out then saves as a dry one', async () => {
		zones.clear();
		expect(driedOut()).toBeFalsy(); // nothing loaded: a stopped rain is kept, never guessed dry
		wet('noteWetZone', 'early', {}, 2, 1, false);
		wet('noteWetZone', 'early', {}, 5, 1, true);
		await vi.waitFor(() => expect(zones.get('early')).toMatchObject({ radius: 5, strength: 1 }));
		setSceneRain({ level: 1 }, 0);
		expect(driedOut()).toBe(false);
		expect(/** @type {any} */ (environmentSnapshot()).rain.level).toBe(1);
		setSceneRain({ level: 0 }, 0);
		expect(driedOut()).toBe(true);
		expect(environmentSnapshot()).toBe(null);
		zones.clear();
	});
});
