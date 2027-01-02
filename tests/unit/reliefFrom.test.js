// @ts-nocheck
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { heightFromNormals, heightFromColor, uvMetres, repeatsFor } from '../../src/lib/relief/reliefFrom.js';

const N = 64;
/** a smooth repeating height, in pixels, and the normal map a GL exporter would write for it */
function bump() {
	const h = (x, y) => 3 * Math.cos((2 * Math.PI * x) / N) + 1.5 * Math.sin((4 * Math.PI * y) / N);
	const px = new Uint8ClampedArray(N * N * 4), truth = [];
	for (let y = 0; y < N; y++)
		for (let x = 0; x < N; x++) {
			const dx = (h(x + 1, y) - h(x - 1, y)) / 2, down = (h(x, y + 1) - h(x, y - 1)) / 2;
			const l = Math.hypot(dx, down, 1);
			px.set([(-dx / l + 1) * 127.5, (down / l + 1) * 127.5, (1 / l + 1) * 127.5, 255], (y * N + x) * 4);
			truth.push(h(x, y));
		}
	return { px, truth };
}
const corr = (a, b) => {
	const ma = a.reduce((s, x) => s + x, 0) / a.length, mb = b.reduce((s, x) => s + x, 0) / b.length;
	let n = 0, da = 0, db = 0;
	a.forEach((x, i) => ((n += (x - ma) * (b[i] - mb)), (da += (x - ma) ** 2), (db += (b[i] - mb) ** 2)));
	return n / Math.sqrt(da * db);
};
const grey = (rgba) => Array.from({ length: rgba.length / 4 }, (_, i) => rgba[i * 4]);

describe('a height picture from another map', () => {
	it('adds the slopes of a normal map up again, the right way round and in true size', () => {
		const { px, truth } = bump();
		const { height, range } = heightFromNormals(px, N);
		expect(corr(grey(height), truth)).toBeGreaterThan(0.995);
		const real = (Math.max(...truth) - Math.min(...truth)) / N;
		expect(range / real).toBeGreaterThan(0.85);
		expect(range / real).toBeLessThan(1.1);
	});
	it('a flat map gives a flat, high surface', () => {
		const flat = new Uint8ClampedArray(N * N * 4).map((_, i) => [128, 128, 255, 255][i % 4]);
		const { height, range } = heightFromNormals(flat, N);
		expect(range).toBeLessThan(1e-6);
		expect(Math.min(...height)).toBe(255);
	});
	it('reads light as high, and takes broad shade out', () => {
		const px = new Uint8ClampedArray(N * N * 4), stones = [];
		for (let i = 0; i < N * N; i++) {
			const x = i % N, stone = (x >> 3) & 1;
			stones.push(stone);
			px.fill(60 + 60 * stone + 80 * (0.5 + 0.5 * Math.cos((2 * Math.PI * x) / N)), i * 4, i * 4 + 3);
			px[i * 4 + 3] = 255;
		}
		expect(corr(grey(heightFromColor(px, N).height), stones)).toBeGreaterThan(corr(grey(px), stones) + 0.1);
	});
});

describe('the size of a picture on a mesh', () => {
	const attrs = (g) => ({ position: g.attributes.position, uv: g.attributes.uv, index: g.index });
	it('measures metres per repeat through the object\'s scale', () => {
		const m = new THREE.Matrix4().makeScale(4, 2.5, 1).multiply(new THREE.Matrix4().makeRotationZ(0));
		const [u, v] = uvMetres(attrs(new THREE.PlaneGeometry(1, 1, 3, 3)), m.elements);
		expect(u).toBeCloseTo(4, 5);
		expect(v).toBeCloseTo(2.5, 5);
		const [cu, cv] = uvMetres(attrs(new THREE.CylinderGeometry(1, 1, 3, 64, 1, true)), new THREE.Matrix4().elements);
		expect(cu).toBeCloseTo(2 * Math.PI, 1);
		expect(cv).toBeCloseTo(3, 5);
	});
	it('says so when the UVs have no size', () => {
		const g = new THREE.PlaneGeometry(1, 1);
		g.attributes.uv.array.fill(0);
		expect(uvMetres(attrs(g), new THREE.Matrix4().elements)).toBe(null);
	});
	it('repeats whole times on anything bigger than one repeat', () => {
		expect([repeatsFor(6.28, 1), repeatsFor(0.5, 1), repeatsFor(1e9, 1), repeatsFor(0, 1)]).toEqual([6, 0.5, 1000, 0.02]);
	});
});

it('tells a wall whose sides are mapped at another size', async () => {
	const { BoxGeometry } = await import('three');
	const { uvMetres } = await import('../../src/lib/relief/reliefFrom.js');
	const one = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
	const range = (/** @type {number[]} */ ...size) => {
		const g = new BoxGeometry(...size), r = [];
		uvMetres({ position: g.attributes.position, uv: g.attributes.uv, index: g.index }, one, r);
		return r;
	};
	expect(range(1, 1, 1)).toEqual([1, 1]);
	const [lo, hi] = range(4, 3, 0.5);
	expect(lo).toBeCloseTo(0.5);
	expect(hi).toBeCloseTo(4);
});
