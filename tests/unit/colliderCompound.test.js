// @ts-nocheck — a fixture test: spec/pieces are asserted non-null by the checks themselves
// A group's per-part (compound) collider and a trigger inside a group. The spec half is pure three; the
// physics half builds the same descs physics.js builds (colliderDescsFor) into a real rapier world, so
// "the gap between two stalls is open" is proven by a ball falling through it, with the one box as the
// counterfactual that catches it.
import { describe, test, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-simd-compat';
import { colliderSpecOf, inferredColliderKind, COMPOUND_MAX_PARTS, HINT_KINDS } from '../../src/lib/colliderSpec.js';
import { colliderDescsFor } from '../../src/lib/colliderDescs.js';

beforeAll(async () => {
	await RAPIER.init();
});

const material = new THREE.MeshBasicMaterial();
/** @param {number[]} at @param {number[]} size */
function box(at, size = [1, 1, 1]) {
	const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
	mesh.position.fromArray(at);
	mesh.scale.fromArray(size);
	return mesh;
}
/** a group as the app makes one now: stamped @param {any[]} members @param {boolean} stamped */
function groupOf(members, stamped = true) {
	const group = new THREE.Group();
	if (stamped) group.userData.colliderHint = 'compound';
	members.forEach((m) => group.add(m));
	group.updateMatrixWorld(true);
	return group;
}
/** a fixed body for `object` the way physics.createBodyFor builds scenery @returns {{spec: any, colliders: any[]}} */
function scenery(world, object, kind) {
	object.updateMatrixWorld(true);
	const spec = colliderSpecOf(object, kind);
	const at = spec.pieces ? object.position : spec.center;
	const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(at.x, at.y, at.z));
	const descs = colliderDescsFor(RAPIER, spec, {
		origin: object.position.clone().sub(at),
		center: spec.center.clone().sub(at),
		relQuat: spec.quat.clone()
	});
	return { spec, colliders: descs.map((desc) => world.createCollider(desc, body)) };
}
function ball(world, at, r = 0.2) {
	const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(at[0], at[1], at[2]).setCanSleep(false));
	world.createCollider(RAPIER.ColliderDesc.ball(r), body);
	return body;
}
function run(world, seconds) {
	for (let i = 0; i < seconds * 60; i++) world.step();
}

describe('per-part collider: spec', () => {
	test('a stamped group is compound, an old group stays one box', () => {
		expect(HINT_KINDS.has('compound')).toBe(true);
		const fresh = groupOf([box([-5, 0, 0]), box([5, 0, 0])]);
		const old = groupOf([box([-5, 0, 0]), box([5, 0, 0])], false);
		expect(inferredColliderKind(fresh)).toBe('compound');
		expect(inferredColliderKind(old)).toBe(null);
		expect(colliderSpecOf(fresh).kind).toBe('compound');
		expect(colliderSpecOf(fresh).pieces.length).toBe(2);
		const oldSpec = colliderSpecOf(old);
		expect(oldSpec.kind).toBe('box');
		expect(oldSpec.pieces).toBe(null);
		expect(oldSpec.halfExtents.x).toBeCloseTo(5.5, 5);
		// the explicit pick wins over the stamp: one box on purpose
		fresh.userData.physics = { collider: 'box' };
		expect(colliderSpecOf(fresh).kind).toBe('box');
	});

	test('each part keeps its own kind: a ball, a hull, an exact wall; dynamic turns exact into hull', () => {
		const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.5), material);
		sphere.userData.geometryParams = { gtype: 'Sphere' };
		const wedge = box([3, 0, 0]);
		wedge.userData.colliderHint = 'hull';
		const wall = box([6, 0, 0]);
		wall.userData.colliderHint = 'trimesh';
		const group = groupOf([sphere, wedge, wall]);
		const spec = colliderSpecOf(group);
		expect(spec.pieces[0].prim.kind).toBe('sphere');
		expect(spec.pieces[1].prim).toBe(undefined);
		expect(spec.pieces[1].indices).toBe(undefined);
		expect(spec.pieces[2].indices.length).toBe(36);
		const dynamic = colliderSpecOf(group, undefined, { dynamic: true });
		expect(dynamic.pieces[2].indices).toBe(undefined);
		expect(dynamic.fallback).toBe(false);
	});

	test('a turned, scaled part in a turned, moved group lands where the part is', () => {
		const part = box([2, 1, 0], [4, 0.2, 1]);
		part.rotation.set(0, 0, 0.5);
		const group = groupOf([part, box([-3, 0, 0])]);
		group.position.set(10, 2, -4);
		group.rotation.set(0, 1.1, 0);
		const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
		const { colliders } = scenery(world, group);
		const want = new THREE.Vector3();
		const wantQuat = new THREE.Quaternion();
		part.matrixWorld.decompose(want, wantQuat, new THREE.Vector3());
		const got = colliders[0].translation();
		expect(got.x).toBeCloseTo(want.x, 4);
		expect(got.y).toBeCloseTo(want.y, 4);
		expect(got.z).toBeCloseTo(want.z, 4);
		const he = colliders[0].halfExtents();
		expect([he.x, he.y, he.z].map((v) => +v.toFixed(4))).toEqual([2, 0.1, 0.5]);
		const r = colliders[0].rotation();
		expect(Math.abs(r.x * wantQuat.x + r.y * wantQuat.y + r.z * wantQuat.z + r.w * wantQuat.w)).toBeCloseTo(1, 4);
	});

	test('hidden parts, stickers and triggers are left out; too many parts is one box, said', () => {
		const hidden = box([0, 5, 0]);
		hidden.visible = false;
		const sticker = box([0, 6, 0]);
		sticker.userData.decal = true;
		const trigger = box([0, 7, 0]);
		trigger.userData.physics = { sensor: true };
		const group = groupOf([box([0, 0, 0]), hidden, sticker, trigger]);
		expect(colliderSpecOf(group).pieces.length).toBe(1);
		// the exact mesh of a group leaves a trigger out too (36 triangles = the one solid box)
		expect(colliderSpecOf(group, 'trimesh').pieces[0].indices.length).toBe(36);
		const many = groupOf(Array.from({ length: COMPOUND_MAX_PARTS + 1 }, (_, i) => box([i * 2, 0, 0])));
		const spec = colliderSpecOf(many);
		expect(spec.kind).toBe('box');
		expect(spec.fallback).toBe(true);
		expect(spec.asked).toBe('compound');
	});

	test('a trigger inside a moved, turned group is measured where it is in the world', () => {
		const trigger = box([2, 0, 0], [1, 2, 3]);
		trigger.userData.physics = { sensor: true };
		const group = groupOf([box([0, 0, 0]), trigger]);
		group.position.set(10, 0, 0);
		group.rotation.set(0, Math.PI / 2, 0);
		group.updateMatrixWorld(true);
		const spec = colliderSpecOf(trigger, undefined, { nested: true });
		// +x in the group is -z in the world after the quarter turn
		expect(spec.center.x).toBeCloseTo(10, 4);
		expect(spec.center.z).toBeCloseTo(-2, 4);
		expect([spec.halfExtents.x, spec.halfExtents.y, spec.halfExtents.z]).toEqual([0.5, 1, 1.5]);
		// the counterfactual: the top-level measure reads its local place as the world's
		const wrong = colliderSpecOf(trigger);
		const off = wrong.center.distanceTo(spec.center) + Math.abs(wrong.halfExtents.x - 0.5) + Math.abs(wrong.halfExtents.z - 1.5);
		expect(off).toBeGreaterThan(0.5);
	});
});

describe('per-part collider: in a world', () => {
	test('a ball falls through the gap between two parts; one box catches it', () => {
		const make = (kind) => {
			const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
			scenery(world, groupOf([box([-5, 0, 0]), box([5, 0, 0])]), kind);
			const body = ball(world, [0, 3, 0]);
			const onPart = ball(world, [5, 3, 0]);
			run(world, 2);
			return { gap: body.translation().y, onPart: onPart.translation().y };
		};
		const compound = make(undefined);
		expect(compound.gap).toBeLessThan(-5);
		expect(compound.onPart).toBeCloseTo(0.7, 1);
		const boxed = make('box');
		expect(boxed.gap).toBeCloseTo(0.7, 1);
	});

	test('100 parts: the spec builds fast and the world steps about as fast as 100 separate bodies', () => {
		const parts = () => Array.from({ length: 100 }, (_, i) => box([(i % 10) * 2, 0, Math.floor(i / 10) * 2]));
		const group = groupOf(parts());
		const t0 = performance.now();
		for (let i = 0; i < 20; i++) colliderSpecOf(group);
		const specMs = (performance.now() - t0) / 20;
		const time = (compound) => {
			const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
			if (compound) scenery(world, group);
			else parts().forEach((p) => scenery(world, p, 'box'));
			const balls = Array.from({ length: 50 }, (_, i) => ball(world, [(i % 10) * 2, 2 + i * 0.01, Math.floor(i / 10) * 2]));
			const start = performance.now();
			run(world, 5);
			return { ms: (performance.now() - start) / 300, rest: balls.filter((b) => Math.abs(b.translation().y - 0.7) < 0.05).length };
		};
		time(true); // warm up
		const compound = time(true);
		const separate = time(false);
		console.log('100-part group: spec ' + specMs.toFixed(2) + ' ms, step ' + compound.ms.toFixed(3) + ' ms (100 separate bodies ' + separate.ms.toFixed(3) + ' ms)');
		expect(compound.rest).toBe(50);
		expect(specMs).toBeLessThan(20);
		expect(compound.ms).toBeLessThan(Math.max(separate.ms * 3, 1));
	});
});
