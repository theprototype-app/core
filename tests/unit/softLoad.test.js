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
			const [l] = ropeLoads(group);
			expect(l.length).toBeGreaterThanOrEqual(0.05);
			expect(l.length).toBeLessThanOrEqual(200);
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

import { driveSoft, settleSoftNodes, ropePull } from '../../src/lib/softbody/softLoad.js';
import anim from '../../src/lib/nodes/families/animation.js';
import sceneFam from '../../src/lib/nodes/families/scene.js';

describe('what nodes say', () => {
	const def = (fam, type) => (Array.isArray(fam) ? fam : fam.nodes ?? fam.defs).find((d) => d.type === type);
	it('holds for as long as a node says it, clamped', () => {
		driveSoft('a', { length: 1e9 });
		driveSoft('a', { go: true, wind: NaN });
		expect(driven.size).toBe(0);
		settleSoftNodes();
		expect(driven.get('a')).toEqual({ length: 200, go: true });
		settleSoftNodes();
		expect(driven.size).toBe(0);
	});
	it('Hold Cloth and Rope Length drive only a cloth and a rope', () => {
		const { rope, crate } = scene();
		const rt = { softNow: () => ({ driveSoft }) };
		def(anim, 'ropelength').tick({}, { object: rope, data: { length: 1 } }, rt);
		def(anim, 'ropelength').tick({}, { object: crate, data: { length: 1 } }, rt);
		def(anim, 'holdcloth').tick({}, { object: crate, data: { held: false, wind: 1 } }, rt);
		settleSoftNodes();
		expect([...driven]).toEqual([[rope.uuid, { length: 1 }]]);
		settleSoftNodes();
	});
	it('Read Rope: from the poses everyone has', () => {
		const { group, rope, crate } = scene();
		crate.position.set(0, 1, 0);
		group.updateMatrixWorld(true);
		expect(ropePull(group, rope)).toMatchObject({ span: 1.5, pull: 0.5, length: 3 });
		const read = def(sceneFam, 'readrope').eval({}, { input: () => rope.uuid }, { softNow: () => ({ ropePull }), sceneObjects: group });
		expect(read).toEqual({ __default: 0.5, __handles: { span: 1.5, length: 3 } });
		expect(ropePull(group, crate)).toBeNull();
	});
});

describe('the joints that hold a load', () => {
	it('makes one per rope and world, follows a winch, lets go with the rope', async () => {
		const { syncRopeLoads } = await import('../../src/lib/softbody/softLoad.js');
		const { objectsGroup, sceneRevision } = await import('../../src/stores/sceneStore');
		const group = new THREE.Group();
		const [a, b, rope] = [new THREE.Mesh(), new THREE.Mesh(), new THREE.Mesh()];
		group.add(a, b, rope);
		rope.userData.rope = { load: true, length: 2, a: { uuid: a.uuid, at: [0, 0, 0] }, b: { uuid: b.uuid, at: [0, 1, 0] } };
		objectsGroup.set(group);
		const body = { translation: () => ({ x: 0, y: 0, z: 0 }), rotation: () => ({ x: 0, y: 0, z: 0, w: 1 }) };
		/** @type {any[]} */
		const log = [];
		const world = () => ({ createRigidBody: () => body, createImpulseJoint: (/** @type {any} */ d) => (log.push('+' + d), d) });
		const R = { RigidBodyDesc: { fixed: () => null }, JointData: { rope: (/** @type {number} */ l) => l } };
		const step = (/** @type {any} */ w, n = 0) => syncRopeLoads(w, R, n, () => body, (j) => log.push('-' + j));
		const one = world();
		step(one);
		step(one);
		expect(log).toEqual(['+2']);
		driveSoft(rope.uuid, { length: 1 });
		settleSoftNodes();
		step(one, 1);
		step(one, 4);
		expect(log).toEqual(['+2', '-2', '+1']);
		step(world());
		expect(log.length).toBe(4);
		settleSoftNodes();
		group.remove(rope);
		sceneRevision.update((n) => n + 1);
		step(one);
		expect(log.length).toBe(4);
	});
});

it('the cloth clock is the flow tick\'s, and stands while no time is given', async () => {
	const { clock } = await import('../../src/lib/softbody/softLoad.js');
	settleSoftNodes(12.5);
	expect(clock.now).toBe(12.5);
	settleSoftNodes();
	expect(clock.now).toBe(12.5);
});
