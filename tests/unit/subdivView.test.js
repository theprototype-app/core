// fw-mesh-features stage 1: the derived surface (subdivView) and the property shape (subdivProp)
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { buildSurfaceGeometry, clampLevel, QUAD_BUDGET } from '$lib/subdivView.js';
import { normalizeSubdiv } from '$lib/subdivProp.js';

const cube = () => new THREE.BoxGeometry(2, 2, 2);

describe('subdivision surface', () => {
	it('a cube at level 2: 96 quads in corner layout, inside the cage, outward normals', () => {
		const { geometry, quads } = buildSurfaceGeometry(cube(), 2, 'linear', false);
		expect(quads).toBe(96);
		expect(geometry.attributes.position.count).toBe(96 * 4);
		expect(geometry.index.count).toBe(96 * 6);
		const p = geometry.attributes.position;
		const n = geometry.attributes.normal;
		let maxR = 0;
		for (let i = 0; i < p.count; i++) {
			const v = new THREE.Vector3().fromBufferAttribute(p, i);
			maxR = Math.max(maxR, Math.abs(v.x), Math.abs(v.y), Math.abs(v.z));
			expect(new THREE.Vector3().fromBufferAttribute(n, i).dot(v)).toBeGreaterThan(0);
		}
		expect(maxR).toBeLessThan(1);
		expect(maxR).toBeGreaterThan(0.5);
		expect(geometry.attributes.uv).toBeTruthy();
	});
	it('triangle winding agrees with the normals (front faces outward)', () => {
		const { geometry } = buildSurfaceGeometry(cube(), 1, 'linear', false);
		const p = geometry.attributes.position;
		const idx = geometry.index.array;
		const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
		for (let t = 0; t < idx.length; t += 3) {
			a.fromBufferAttribute(p, idx[t]);
			b.fromBufferAttribute(p, idx[t + 1]);
			c.fromBufferAttribute(p, idx[t + 2]);
			const fn = b.clone().sub(a).cross(c.clone().sub(a));
			expect(fn.dot(a.clone().add(b).add(c))).toBeGreaterThan(0);
		}
	});
	it('material slots become groups', () => {
		const { geometry } = buildSurfaceGeometry(cube(), 1, 'linear', true);
		expect(geometry.groups.length).toBe(6);
		expect(geometry.groups.reduce((s, g) => s + g.count, 0)).toBe(geometry.index.count);
	});
	it('clamp: the stored level is kept, the shown level drops with words', () => {
		expect(clampLevel(24, 3, QUAD_BUDGET.desktop)).toMatchObject({ shown: 3, why: '' });
		const c = clampLevel(40_000, 3, QUAD_BUDGET.light);
		expect(c.shown).toBe(1);
		expect(c.why).toMatch(/shown at level 1 on this device/);
	});
	it('property shape', () => {
		expect(normalizeSubdiv({ levels: 2 })).toEqual({ levels: 2, uv: 'linear' });
		expect(normalizeSubdiv({ levels: 0 })).toBeNull();
		expect(normalizeSubdiv({ levels: 9 })).toBeNull();
		expect(normalizeSubdiv(null)).toBeNull();
	});
});

describe('subdivision in file exports', () => {
	it('an export view swaps a subdivided mesh for its surface and drops the property; the live tree is untouched', async () => {
		const { exportView } = await import('$lib/exportView.js');
		const root = new THREE.Group();
		const cage = new THREE.Mesh(cube(), new THREE.MeshStandardMaterial());
		cage.userData = { subdiv: { levels: 1, uv: 'linear' }, keep: 1 };
		root.add(cage);
		const surface = buildSurfaceGeometry(cage.geometry, 1, 'linear', false).geometry;
		const { subdiv: _d, ...userData } = cage.userData;
		const view = exportView(root, { patch: new Map([[cage, { geometry: surface, userData }]]) });
		const vc = view.children[0];
		expect(vc.geometry).toBe(surface);
		expect(vc.userData).toEqual({ keep: 1 });
		expect(vc.uuid).toBe(cage.uuid);
		expect(cage.geometry).not.toBe(surface);
		expect(cage.userData.subdiv).toEqual({ levels: 1, uv: 'linear' });
		// a clone of the view (the origin bake's path) carries the surface
		expect(vc.clone().geometry).toBe(surface);
	});
});
