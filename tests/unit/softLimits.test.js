// Cloth and ropes from somebody else's message or file: sizes and counts no scene has must end, small.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { gridFor, weld, clothOf, sheet } from '../../src/lib/softbody/clothCore.js';
import { ropeLoads, ropePull } from '../../src/lib/softbody/softLoad.js';
import { addCloth, makeBrake } from '../../src/lib/softbody/softWorld.js';
import { objectParameterRefusal } from '../../src/lib/wireValidate.js';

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
	it('a face named again and again is one face, whichever way round', () => {
		const index = Uint32Array.from({ length: 3 * 5000 }, (_, i) => (Math.floor(i / 3) % 2 ? [0, 2, 1] : [0, 1, 2])[i % 3]);
		expect(weld(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), index).triangles.length / 3).toBe(1);
		const { positions, index: quads } = sheet(1, 1, 5, 5);
		expect(weld(positions, quads).triangles.length).toBe(quads.length);
	});
	it('folds touch on a sheet of a real size only', () => {
		/** @param {number} size */
		const self = (size) => {
			let on = null;
			/** @type {any} */
			const desc = new Proxy({}, { get: (_, k) => (/** @type {any} */ v) => (k === 'setSelfContacts' && (on = v), desc) });
			const R = /** @type {any} */ ({ SoftBodyDesc: { trimesh: () => desc }, SoftBodyMaterial: class {} });
			const s = sheet(size, size, 31, 31);
			addCloth(R, { createSoftBody: () => ({}) }, { particles: s.positions, triangles: s.index, pins: [], cloth: /** @type {any} */ (clothOf({ self: true })), radius: 0.01 });
			return on;
		};
		expect(self(1.8)).toBe(true);
		expect(self(0.5)).toBe(false);
		expect(self(0)).toBe(false);
	});
	it('the brake: a hiccup passes, steps that stay too dear do not, and each failed try waits longer', () => {
		const b = makeBrake();
		expect(b.spent(300, 1, 0)).toBe(false);
		for (let i = 0; i < 100; i++) expect(b.spent(25, 1, i)).toBe(false); // a curtain in a heap
		expect(b.spent(300, 1, 1000)).toBe(false);
		expect(b.spent(300, 1, 1300)).toBe(true);
		expect(b.again(20000)).toBe(false);
		expect(b.again(21400)).toBe(true);
		expect(b.spent(900, 1, 22000)).toBe(true);
		expect(b.again(50000)).toBe(false);
		expect(b.again(62100)).toBe(true);
	});
	it('a rope is read through its normalizer, and only on a mesh', () => {
		const g = new THREE.Group();
		const post = new THREE.Mesh();
		const o = new THREE.Group();
		o.userData.rope = { load: true, length: 1e-9, a: { uuid: post.uuid, at: [0, 0, 0] }, b: { at: [0, 0, 0] } };
		g.add(post, o);
		expect(ropeLoads(g)).toEqual([]);
		const r = new THREE.Mesh();
		r.userData.rope = o.userData.rope;
		g.add(r);
		expect(ropeLoads(g)[0].length).toBe(0.05);
		expect(ropePull(g, r)?.length).toBe(0.05);
	});
	it('a block of settings from a peer stays small', () => {
		const send = (/** @type {any} */ cloth) => !objectParameterRefusal({ type: 'objectparams', parameter: 'cloth', uuid: 'a', cloth });
		expect(send(clothOf({ points: Array.from({ length: 64 }, () => [-0.123456789012345, 1.123456789012345, 0.123456789012345]) }))).toBe(true);
		expect(send({ points: Array.from({ length: 64 }, () => Array(64).fill('x'.repeat(128))) })).toBe(false);
	});
});
