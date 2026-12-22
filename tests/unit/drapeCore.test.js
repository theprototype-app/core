// @ts-nocheck (plain meshes stand in for objects)
// Cloth that settles (drapeCore.js): it lands on what is below, hangs from its pins, keeps its size.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { drapeCloth, clothPairs, pinnedPoints, weldPoints } from '../../src/lib/drapeCore.js';
import { worldMeshOf } from '../../src/lib/meshBakeCore.js';

const I = new THREE.Matrix4().elements;
const cloth = (y = 1.2, seg = 24, size = 2) => worldMeshOf(new THREE.PlaneGeometry(size, size, seg, seg).rotateX(-Math.PI / 2).translate(0, y, 0), I);
const box = worldMeshOf(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), I);
const ys = (p) => Array.from({ length: p.length / 3 }, (_, i) => p[i * 3 + 1]);

describe('drapeCloth', () => {
	it('a cloth over a box lies on its top, hangs down its sides and never goes inside', () => {
		const r = drapeCloth({ target: cloth(), near: box, ground: 0 });
		expect(r.error).toBeUndefined();
		const p = r.position;
		let top = 0;
		for (let i = 0; i < p.length / 3; i++) {
			const [x, y, z] = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
			expect(Math.abs(x) < 0.499 && Math.abs(z) < 0.499 && y < 0.999 && y > 0.001).toBe(false);
			if (Math.abs(x) < 0.4 && Math.abs(z) < 0.4) {
				expect(y).toBeGreaterThan(0.99);
				expect(y).toBeLessThan(1.1);
				top++;
			}
		}
		expect(top).toBeGreaterThan(50);
		expect(Math.min(...ys(p))).toBeLessThan(0.5);
		expect(Math.min(...ys(p))).toBeGreaterThan(0);
		expect(r.touching).toBeGreaterThan(50);
		expect(r.settled).toBe(true);
	});
	it('the table does not poke through between the cloth\'s points, coarse or fine', () => {
		for (const seg of [16, 20, 26, 33, 40]) {
			const target = cloth(1.1, seg, 1.8);
			const p = drapeCloth({ target, near: box, ground: 0, weight: 0.6 }).position;
			let deep = 0, through = 0;
			const ix = target.index;
			for (let t = 0; t < ix.length; t += 3)
				for (const w of [[0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5], [0.25, 0.75, 0], [0.75, 0.25, 0], [0, 0.25, 0.75], [0, 0.75, 0.25], [0.34, 0.33, 0.33]]) {
					const q = [0, 1, 2].map((k) => w[0] * p[ix[t] * 3 + k] + w[1] * p[ix[t + 1] * 3 + k] + w[2] * p[ix[t + 2] * 3 + k]);
					const inside = Math.min(0.5 - Math.abs(q[0]), 0.5 - Math.abs(q[2]), 1 - q[1], q[1]);
					if (inside > 0.001) through++;
					deep = Math.max(deep, inside);
				}
			expect({ seg, through, deep: deep.toFixed(4) }).toMatchObject({ seg, through: 0 });
		}
	}, 30000);
	it('pinned corners stay, the middle sags, and the edges keep their length', () => {
		const target = cloth(2);
		const r = drapeCloth({ target, pins: 'corners', ground: null });
		expect(r.pinned).toBe(4);
		const before = ys(target.position), after = ys(r.position);
		expect(after[0]).toBeCloseTo(before[0], 6);
		expect(Math.min(...after)).toBeLessThan(1.9);
		const { points, of } = weldPoints(target.position);
		const { edges } = clothPairs(Array.from(target.index, (i) => of[i]));
		const len = (q, a, b) => Math.hypot(q[a * 3] - q[b * 3], q[a * 3 + 1] - q[b * 3 + 1], q[a * 3 + 2] - q[b * 3 + 2]);
		let stretch = 0;
		for (let i = 0; i < edges.length; i += 2) stretch += len(r.position, edges[i], edges[i + 1]) / len(points, edges[i], edges[i + 1]);
		expect(stretch / (edges.length / 2)).toBeLessThan(1.1);
	});
	it('a stiff cloth keeps its overhang higher than a soft one', () => {
		const low = (stiffness) => {
			const y = ys(drapeCloth({ target: cloth(1.05, 16), near: box, ground: null, stiffness }).position);
			return y.reduce((s, v) => s + v, 0) / y.length;
		};
		expect(low(1)).toBeGreaterThan(low(0) + 0.02);
	});
	it('says why it cannot', () => {
		expect(drapeCloth({ target: cloth(1, 2) }).error).toMatch(/too few/);
		expect(pinnedPoints(weldPoints(cloth().position).points, [[9, 9, 9]]).error).toMatch(/from the cloth/);
		expect(pinnedPoints(weldPoints(cloth().position).points, 'top').error).toMatch(/flat/);
		expect(pinnedPoints(weldPoints(cloth().position).points, 'sides').error).toMatch(/pins/);
	});
});
