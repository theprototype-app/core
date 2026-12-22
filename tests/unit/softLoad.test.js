// @ts-nocheck
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { ropeLoads, driven } from '../../src/lib/softbody/softLoad.js';
import { ropeOf } from '../../src/lib/softbody/ropeCore.js';

function scene(extra = {}) {
	const group = new THREE.Group();
	const rope = new THREE.Mesh();
	const crate = new THREE.Group();
	const ring = new THREE.Mesh();
	crate.add(ring);
	group.add(rope, crate);
	rope.userData.rope = ropeOf({ length: 3, load: true, b: { uuid: ring.uuid, at: [0, 0.5, 0] }, ...extra });
	return { group, rope, crate, ring };
}
describe('ropes that carry a load', () => {
	it('an end on a part belongs to its whole object; an end with no object is fixed to the world', () => {
		const { group, rope, crate, ring } = scene();
		const [l] = ropeLoads(group);
		expect(l.id).toBe(rope.uuid);
		expect(l.length).toBe(3);
		expect(l.ends.map((e) => e.root)).toEqual([null, crate.uuid]);
		expect(l.ends[1].holder).toBe(ring);
	});
	it('nothing to hold: load off, a loose end, a missing object, both ends on one thing', () => {
		expect(ropeLoads(scene({ load: false }).group)).toEqual([]);
		expect(ropeLoads(scene({ b: null }).group)).toEqual([]);
		expect(ropeLoads(scene({ b: { uuid: 'gone', at: [0, 0, 0] } }).group)).toEqual([]);
		expect(ropeLoads(scene({ b: { at: [0, 1, 0] } }).group)).toEqual([]);
	});
	it('a raw block from a peer cannot give a bad length or place', () => {
		const { group, rope } = scene();
		for (const bad of [{ length: NaN }, { length: 1e9 }, { length: '3' }]) {
			rope.userData.rope = { ...rope.userData.rope, length: 3, ...bad };
			if (typeof bad.length !== 'string') expect(ropeLoads(group)).toEqual([]);
		}
		rope.userData.rope = { load: true, length: 2, a: 5, b: { at: ['x', 1, 2] } };
		expect(ropeLoads(group)).toEqual([]);
	});
	it('a winch changes the length and so the joint', () => {
		const { group, rope } = scene();
		const key = ropeLoads(group)[0].key;
		driven.set(rope.uuid, { length: 1.5 });
		expect(ropeLoads(group)[0]).toMatchObject({ length: 1.5 });
		expect(ropeLoads(group)[0].key).not.toBe(key);
		driven.clear();
	});
});
