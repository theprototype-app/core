// @ts-nocheck
// Particles and scattered plants in the scene wind: the closed-form gust, the shaders' copies of its numbers, and
// what an old emitter or an old scatter set keeps.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { carriedSeconds, pickedUp, gustPhases, gustFactor, GUST_RATES } from '../../src/lib/wind/windCore.js';
import { PARTICLE_DEFAULTS, PARTICLE_PRESETS, particlePreset } from '../../src/lib/particlePresets.js';
import { normalizeScatter } from '../../src/lib/terrainScatterCore.js';
import { isPlantSource } from '../../src/lib/wind/windPresets.js';
import { scatterSetOf } from '../../src/lib/ai/worldToolsCore.js';

const wind = { direction: 30, strength: 8, gust: 0.8 };

describe('the gust over a particle life', () => {
	it('is the integral of gustFactor from its birth', () => {
		for (const [now, age] of [[50000.3, 2.5], [12.7, 6], [86399, 1]]) {
			let sum = 0;
			const n = 4000;
			for (let i = 0; i < n; i++) sum += gustFactor(wind, 3, -7, now - age + ((i + 0.5) / n) * age) * (age / n);
			expect(carriedSeconds(gustPhases(wind, 3, -7, now), wind.gust, age)).toBeCloseTo(sum, 5);
		}
	});
	it('a live particle moves on smoothly frame to frame, and a trail point stays where it was', () => {
		const at = (t, age, now = age) => carriedSeconds(gustPhases(wind, 0, 0, t), wind.gust, age, now);
		for (let i = 0; i < 200; i++) expect(at(100 + (i + 1) / 60, (i + 1) / 60) - at(100 + i / 60, i / 60)).toBeLessThan(1.6 / 60 + 1e-6);
		expect(at(103, 2, 3)).toBeCloseTo(at(102, 2), 6);
	});
	it('the shaders and the Cinematic view carry the same two rates', () => {
		const nums = (f, re) => readFileSync(f, 'utf8').match(re).slice(1).map(Number);
		const a = nums('src/lib/particleShader.js', /GUST_W = vec2\(([\d.]+), ([\d.]+)\)/);
		const b = nums('src/lib/wind/scatterWind.js', /swGust\.x - ([\d.]+) \* swLag.*swGust\.y - ([\d.]+) \* swLag/);
		const c = nums('src/lib/cinematic/fxCover.js', /GUST_RATES = \[([\d.]+), ([\d.]+)\]/);
		for (const pair of [a, b, c]) pair.forEach((v, i) => expect(v).toBeCloseTo(GUST_RATES[i], 5));
	});
});

describe('who is carried', () => {
	it('an emitter with no windFollow is not; new weather, smoke and confetti are', () => {
		expect(PARTICLE_DEFAULTS.windFollow).toBe(0);
		for (const k of ['rain', 'snow', 'smoke', 'dust', 'confetti', 'wisps', 'fire']) expect(particlePreset(k).windFollow).toBeGreaterThan(0);
		// the Particles node's defaults ARE this preset, and an absent key reads as them
		expect(PARTICLE_PRESETS.find((p) => p.key === 'sparkles').config.windFollow).toBeUndefined();
	});
	it('a scatter set keeps its wind in range, and a set without one stays byte-identical', () => {
		const set = (o) => normalizeScatter({ sets: [{ source: { kind: 'primitive', type: 'Cone' }, gen: { count: 5 }, ...o }] }, () => null);
		expect('wind' in set({}).sets[0]).toBe(false);
		expect(set({}).sets[0]).toEqual(set({ wind: 0 }).sets[0]);
		expect(set({ wind: 99 }).sets[0].wind).toBe(1);
		expect(set({ wind: 'x' }).sets[0].wind).toBeUndefined();
	});
	it('knows a plant by its name', () => {
		const lib = (name) => ({ kind: 'library', hash: 'a'.repeat(64), name });
		for (const n of ['Tall Grass.glb', 'pine_tree', 'Fern']) expect(isPlantSource(lib(n))).toBe(true);
		for (const n of ['Rock 3', 'Barrel']) expect(isPlantSource(lib(n))).toBe(false);
		expect(isPlantSource({ kind: 'primitive', type: 'Cone' })).toBe(false);
	});
	it('scatter takes wind 0-1 from the AI and refuses the rest', () => {
		const src = [{ kind: 'primitive', type: 'Cone' }];
		expect(scatterSetOf({ count: 5, wind: 0.5 }, src).set.wind).toBe(0.5);
		expect(scatterSetOf({ count: 5, wind: 2 }, src).error).toMatch(/^wind/);
	});
});

describe('smoke picks the wind up', () => {
	it('leaves with none of it, then has nearly all, and never runs backwards', () => {
		expect(pickedUp(0.01)).toBeLessThan(0.02);
		expect(pickedUp(5)).toBeCloseTo(0.9, 5);
		let last = 0;
		for (let age = 0.05; age < 6; age += 0.05) {
			expect(age * pickedUp(age)).toBeGreaterThan(last);
			last = age * pickedUp(age);
		}
	});
});
