// @ts-nocheck
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { NAPE, drawNape, layNape, napePicture } from '../../src/lib/hair/hairNape.js';

const cell = (x, y, z, top = 1, tall = 2) => [Math.round((0.5 + Math.atan2(x, -z) / (2 * Math.PI * NAPE.round)) * NAPE.wide - 0.5), Math.round((((top - y) / tall - NAPE.from) / (1 - NAPE.from)) * NAPE.high - 0.5)];

const most = (p) => p.reduce((a, b) => Math.max(a, b), 0);

/** what lies in that row, some cells to both sides */
const near = (p, u, v) => p.slice(v * NAPE.wide + u - 6, v * NAPE.wide + u + 7).reduce((a, b) => a + b, 0);

describe('the picture of a clipped nape', () => {
	it('has a few finer, longer strokes where the hair is, more than it covers, and nothing anywhere else', () => {
		// straight behind, half way down, 0.1 long, a third of a cell wide
		const across = (2 * Math.PI * NAPE.round) / NAPE.wide;
		const p = layNape({ count: 1, at: [0, -0.2, -1], way: [0, -0.1, 0], wide: across / 3 }, 1, 2);
		const sum = p.reduce((a, b) => a + b, 0) / 255;
		const long = (0.1 / 2 / (1 - NAPE.from)) * NAPE.high;
		expect(sum).toBeGreaterThan((long / 3) * 1.6); // further down more than at the top: this is about a third of the way
		expect(sum).toBeLessThan((long / 3) * 2.2);
		expect(most(p)).toBeLessThan(128); // no single dark line
		const [u, v] = cell(0, -0.25, -1);
		expect(near(p, u, v)).toBeGreaterThan(40);
		expect(p[v * NAPE.wide + u + 9]).toBe(0);
		expect(p[(v - 20) * NAPE.wide + u]).toBe(0);
	});
	it('no stroke is a dot, however short the hair is', () => {
		const p = layNape({ count: 1, at: [0, -0.6, -0.8], way: [0, -0.004, 0], wide: 0.004 }, 1, 2);
		let [first, last] = [NAPE.high, 0];
		p.forEach((v, i) => v > 4 && ((first = Math.min(first, Math.floor(i / NAPE.wide))), (last = Math.max(last, Math.floor(i / NAPE.wide)))));
		expect(last - first).toBeGreaterThan(8);
	});
	it('the lowest hairs are laid finer: more of them, each fainter than in the middle', () => {
		const lay = (/** @type {number} */ y) => layNape({ count: 1, at: [0, y, -0.8], way: [0, -0.04, 0], wide: 0.004 }, 1, 2);
		const [middle, low] = [lay(-0.15), lay(-0.75)];
		const on = (/** @type {Uint8Array} */ p) => p.reduce((n, v) => n + (v > 1 ? 1 : 0), 0);
		expect(on(low)).toBeGreaterThan(on(middle));
		const top = (/** @type {Uint8Array} */ p) => p.reduce((n, v) => Math.max(n, v), 0);
		expect(top(low)).toBeLessThan(top(middle) * 0.9);
	});
	it('never covers more than all of a place, and leaves out what is no number or lies across the face', () => {
		const n = 400;
		const at = new Float32Array(n * 3);
		const way = new Float32Array(n * 3);
		for (let i = 0; i < n; i++) (at.set([0, -0.2, -1], i * 3), way.set([0, -0.1, 0], i * 3));
		const p = layNape({ count: n, at, way, wide: 0.004 }, 1, 2);
		expect(most(p)).toBe(255);
		expect(most(layNape({ count: 2, at: [NaN, 0, 0, 0.01, 0, 1], way: [0, 0, 0, -0.02, 0, 0], wide: 0.1 }, 1, 2))).toBe(0);
	});
	it('stays one texture when a head gets one and loses it, and turns with the head', () => {
		const t = napePicture();
		const u = { hrSide: { value: new THREE.Vector3(0, 0, -1) }, hrDown: { value: new THREE.Vector3(0, -1, 0) }, hrMid: { value: new THREE.Vector3(5, 0, 0) }, hrSpan: { value: new THREE.Vector2(1, 2) } };
		// this head faces down x side = -x..., so its back is at the other end
		const front = new THREE.Vector3().crossVectors(u.hrDown.value, u.hrSide.value);
		const back = new THREE.Vector3(5, -0.2, 0).sub(front);
		drawNape(t, { count: 1, at: back.toArray(), way: [0, -0.1, 0], wide: 0.01 }, u);
		expect([t.image.width, t.image.height, t.generateMipmaps]).toEqual([NAPE.wide, NAPE.high, true]);
		const [a, b] = cell(0, -0.25, -1);
		expect(near(t.image.data, a, b)).toBeGreaterThan(40);
		drawNape(t, null, u);
		expect([t.image.width, t.generateMipmaps]).toEqual([1, false]);
	});
});
