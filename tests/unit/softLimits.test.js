// Cloth and ropes from somebody else's message or file: sizes and counts no scene has must end, small.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { gridFor } from '../../src/lib/softbody/clothCore.js';
import { ropeLoads } from '../../src/lib/softbody/softLoad.js';

describe('cloth and rope limits', () => {
	it('a sheet of any size gets a grid within the cap, at once', () => {
		for (const [w, h] of [[1e200, 1], [Infinity, 1], [NaN, NaN], [1, 1e308], [0, 0], [1e-9, 1e9]]) {
			const { nu, nv } = gridFor(w, h, 3, 1024);
			expect(nu * nv).toBeLessThanOrEqual(1024);
			expect(Math.min(nu, nv)).toBeGreaterThanOrEqual(2);
		}
	});
	it('at most 128 ropes of a scene carry something', () => {
		const g = new THREE.Group();
		const a = new THREE.Mesh();
		const b = new THREE.Mesh();
		g.add(a, b);
		for (let i = 0; i < 300; i++) {
			const r = new THREE.Mesh();
			r.userData.rope = { load: true, length: 2, a: { uuid: a.uuid, at: [0, 0, 0] }, b: { uuid: b.uuid, at: [0, 0, 0] } };
			g.add(r);
		}
		expect(ropeLoads(g).length).toBe(128);
	});
});
