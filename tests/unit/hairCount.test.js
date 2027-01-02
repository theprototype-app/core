// @ts-nocheck: plain fixtures
// How much hair is in the way: the grid round a head that every light reads.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { DataUtils } from 'three';
import { countGrid, fitCount, placeHairs, addHair, sumCount, packCount, sumLight, strongLights, sunnyAt, countAt, keptCount, keepCount, goOver } from '../../src/lib/hair/hairCount.js';

/** a slab of hair, x from 0 to 1, `much` hairs deep, in a grid with nothing else */
function slab(much, head = () => false, share = 1) {
	const g = countGrid(24);
	fitCount(g, [-0.5, -1, -1], [1.5, 1, 1], head);
	const wide = g.cell;
	const N = 60;
	for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) for (let k = 0; k < N; k++) addHair(g, (i + 0.5) / N, ((j + 0.5) / N) * 2 - 1, ((k + 0.5) / N) * 2 - 1, (much * 4) / 0.8 / N ** 3);
	sumCount(g, wide, share);
	packCount(g);
	return g;
}

describe('hairs in the way', () => {
	it('grows with the depth under the coat, toward the light only', () => {
		const g = slab(6);
		const at = [0.15, 0.5, 0.85].map((x) => countAt(g, [x, 0, 0], [1, 0, 0]));
		expect(at[0]).toBeGreaterThan(at[1]);
		expect(at[1]).toBeGreaterThan(at[2]);
		expect(at[1]).toBeGreaterThan(2);
		expect(at[1]).toBeLessThan(4);
		// the other way round from the other side
		expect(countAt(g, [0.15, 0, 0], [-1, 0, 0])).toBeLessThan(at[0] / 3);
		// and along the slab it is a long way: that must not leak into the way out
		expect(countAt(g, [0.85, 0, 0], [0, 1, 0])).toBeGreaterThan(at[2] * 3);
	});
	it('is nothing outside, on the side of the light', () => {
		expect(countAt(slab(6), [1.4, 0, 0], [1, 0, 0])).toBeLessThan(0.01);
	});
	it('toward a light of its own it is right at a slant too, from either side', () => {
		const g = slab(6);
		for (const to of [[0.8, 0.6, 0], [-0.8, 0, 0.6], [0.8, -0.36, 0.48]]) {
			sumLight(g, g.cell, 1, to, 0);
			packCount(g);
			// half the slab, and the way through it is longer by its slant
			const got = countAt(g, [0.5, 0, 0], to, 0);
			expect(got).toBeGreaterThan((3 / 0.8) * 0.85);
			expect(got).toBeLessThan((3 / 0.8) * 1.15);
		}
		const h = slab(1, (x) => x > 0.4 && x < 0.6);
		sumLight(h, h.cell, 1, [0.8, 0.6, 0], 1);
		packCount(h);
		expect(countAt(h, [0.1, 0, 0], [0, 0, 0], 1)).toBeGreaterThan(20);
		expect(countAt(h, [0.9, 0, 0], [0, 0, 0], 1)).toBeLessThan(1);
	});
	it('finds the two lights that matter most where the head is', () => {
		const scene = new THREE.Scene();
		const put = (l, x, y, z) => (l.position.set(x, y, z), scene.add(l), l);
		put(new THREE.DirectionalLight('#ffffff', 2), 0, 5, 0);
		put(new THREE.PointLight('#ffffff', 100), 13, 0, 0); // 3 m away: 11
		put(new THREE.PointLight('#ffffff', 100), 60, 0, 0); // 50 m away: nothing
		scene.updateMatrixWorld(true);
		const out = strongLights(scene, { x: 10, y: 0, z: 0 }, 0, [[0, 0, 0], [0, 0, 0]]);
		expect(out).toEqual([[1, 0, 0], [0, 1, 0]]);
		expect(strongLights(new THREE.Scene(), { x: 0, y: 0, z: 0 }, 0, [[1, 1, 1], [1, 1, 1]])).toEqual([[0, 0, 0], [0, 0, 0]]);
	});
	it('knows whether there is a sun, and passes from one to the other without a jump', () => {
		const scene = new THREE.Scene(), at = { x: 0, y: 0, z: 0 }, none = [[0, 0, 0], [0, 0, 0]];
		const sun = new THREE.DirectionalLight('#ffffff', 1.3);
		const much = (time) => (scene.updateMatrixWorld(true), strongLights(scene, at, time, none), sunnyAt(scene, at));
		sun.position.set(0, 5, 0);
		expect(much(0)).toBe(0);
		scene.add(sun);
		expect(much(2000)).toBe(2);
		sun.color.set('#a9c0ff'), (sun.intensity = 0.45); // the night scene's moon
		expect(much(2001)).toBe(2);
		let last = much(2002);
		for (let i = 0.45; i >= 0; i -= 0.01) {
			sun.intensity = i;
			const now = much(2003);
			expect(last - now).toBeLessThan(0.08);
			last = now;
		}
		expect(last).toBeLessThan(0.05);
		sun.visible = false;
		expect(much(9000)).toBe(0);
	});
	it('a head lets nothing through', () => {
		const g = slab(1, (x) => x > 0.4 && x < 0.6);
		expect(countAt(g, [0.1, 0, 0], [1, 0, 0])).toBeGreaterThan(8);
	});
	it('counts less where locks leave gaps', () => {
		expect(countAt(slab(6, undefined, 0.6), [0.3, 0, 0], [1, 0, 0])).toBeLessThan(countAt(slab(6), [0.3, 0, 0], [1, 0, 0]));
	});
	it('keeps its box while the hair fits, and takes a new one when it does not', () => {
		const g = countGrid(8);
		expect(fitCount(g, [0, 0, 0], [1, 1, 1], () => false)).toBe(true);
		expect(fitCount(g, [0.02, 0, 0], [1.02, 1, 1], () => false)).toBe(false);
		expect(fitCount(g, [0, 0, 0], [2, 1, 1], () => false)).toBe(true);
	});
	it('places the same hairs whether a list has three numbers a hair or four', () => {
		const some = 40;
		const list = (k, v) => Float32Array.from({ length: some * k }, (_, i) => v(Math.floor(i / k), i % k));
		const wave = (i, k) => (k < 3 ? Math.sin(i * 7.1 + k) * 0.1 : 99);
		const to = Float32Array.from({ length: 48 }, (_, i) => ((i % 16) % 5 === 0 ? 1 : 0));
		const h = { some, n: some, points: Float32Array.from({ length: 3 * 12 * 3 }, (_, i) => Math.sin(i)), to, back: to, aBlend: list(3, (i, k) => [0.3, 0.2, 1][k]), aRand: list(4, (i, k) => ((i * 0.37 + k * 0.21) % 1)), normal: list(3, wave), pull: 0.5, puff: 0.1, wet: 0 };
		// the fourth: how much shorter a hair is, and how much it follows its lock
		const run = (k, less = 0, follow = 1, short = 1) => {
			const out = new Float32Array(some * 36);
			placeHairs(out, { ...h, short, aRoot: list(k, (i, c) => (c < 3 ? wave(i, c) : less)), aLock: list(k, (i, c) => (c < 3 ? wave(i, c) : follow)), aGuide: list(k, (i, c) => (c < 3 ? (i + c) % 3 : 99)) }, [0, 0, 0], [0, 0, 0]);
			return out;
		};
		expect(run(4)).toEqual(run(3));
		expect(run(3).every(Number.isFinite)).toBe(true);
		// a hair half as long ends in its middle and stays there: the rest is not counted as hair
		const half = run(4, 1, 1, 0.5);
		const whole = run(4);
		for (let s = 0; s < some; s++) {
			const at = (out, k) => [...out.slice((s * 12 + k) * 3, (s * 12 + k) * 3 + 3)];
			expect(at(half, 11)).toEqual(at(half, 6));
			expect(at(half, 5)).toEqual(at(whole, 5));
			expect(at(half, 11)).not.toEqual(at(whole, 11));
		}
		expect(run(4, 0, 0.2)).not.toEqual(whole);
	});
	it('a place that is no number adds nothing', () => {
		const g = countGrid(8);
		fitCount(g, [0, 0, 0], [1, 1, 1], () => false);
		addHair(g, NaN, 0.5, 0.5, 1);
		expect(g.hair.every((v) => v === 0)).toBe(true);
	});
	it('packs a count as three does, bit for bit, however small, and no more than it may be', () => {
		const g = countGrid(16);
		const all = [0, 1e-9, 5e-7, 6.0e-5, 6.103515625e-5, 6.2e-5, 0.001, 0.0999, 1 / 3, 1, 7.77, 39.99, 40, 59.999, 60, 61, 4000];
		for (let i = 0; i < g.ways.length; i++) g.ways[i] = all[i % all.length] * (i < 500 ? 1 : 1 + (i % 97) / 100);
		for (const l of g.lights) l.forEach((_, i) => (l[i] = all[(i * 5) % all.length]));
		packCount(g);
		const three = (/** @type {number} */ v) => DataUtils.toHalfFloat(Math.min(v, 60));
		const half = 16 ** 3 * 4;
		let wrong = 0;
		for (let o = 0; o < 16 ** 3; o++) {
			for (let i = 0; i < 6; i++) if (g.data[(i & 1 ? half : 0) + o * 4 + (i >> 1)] !== three(g.ways[o * 6 + i])) wrong++;
			for (const w of [0, 1]) if (g.data[w * half + o * 4 + 3] !== three(g.lights[w][o])) wrong++;
		}
		expect(wrong).toBe(0);
	});
	it('goes over from one count to the next evenly, and not at all when nothing moved', () => {
		const g = slab(4);
		const k = keptCount(24);
		keepCount(k, g);
		expect(goOver(k, g, 1)).toBe(true);
		const [a, b] = [12, 12].map((c) => c * 24 + c * 576);
		const at = (/** @type {number} */ i) => k.hair[i + a];
		const [before, packed] = [at(12), g.data[(12 + b) * 4]];
		keepCount(k, g);
		expect(goOver(k, g, 0.25)).toBe(false);
		for (let o = 0; o < g.hair.length; o++) g.hair[o] *= 3;
		sumCount(g, g.cell, 1);
		keepCount(k, g);
		const seen = [];
		for (let i = 0; i < 4; i++) {
			expect(goOver(k, g, 0.25)).toBe(true);
			seen.push([at(12), g.data[(12 + b) * 4]]);
		}
		seen.forEach(([v], i) => expect(v / before).toBeCloseTo(1 + 0.5 * (i + 1), 3));
		expect(seen[0][1]).toBeGreaterThan(packed);
		expect(seen[1][1]).toBeGreaterThan(seen[0][1]);
		expect(goOver(k, g, 0.25)).toBe(false);
	});
	it('a new box starts from what stood in the last one', () => {
		const g = slab(4);
		const k = keptCount(24);
		keepCount(k, g);
		goOver(k, g, 1);
		const all = () => k.hair.reduce((a, b) => a + b, 0);
		const before = all();
		const mid = (/** @type {number} */ x) => Math.floor((x - k.min[0]) / k.cell[0]) + 12 * 24 + 12 * 576;
		const each = k.hair[mid(0.5)] / k.cell.reduce((a, b) => a * b, 1);
		fitCount(g, [-0.9, -1.3, -1.3], [1.9, 1.3, 1.3], () => false);
		g.hair.fill(0);
		keepCount(k, g);
		expect(k.min).toEqual(g.min);
		expect(all() / before).toBeCloseTo(1, 1);
		expect(k.hair[mid(0.5)] / k.cell.reduce((a, b) => a * b, 1) / each).toBeCloseTo(1, 1);
		expect(g.data.every((v, i) => i % 4 === 3 || Number.isFinite(v))).toBe(true);
	});
});
