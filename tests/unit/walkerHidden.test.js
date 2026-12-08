// 197-walker-hidden: a hidden or removed object is not there for the player (sim/playerSolid.js). The repro is the
// gem arena: a collected gem (hidden) kept its collider in the stepping world and stopped the default walker like a
// wall. Here in a real rapier world with charController's capsule and controller settings: the walker walks at a
// gem-sized box; hidden, removed or under a hidden parent it walks through, shown again it is stopped again.
import { describe, test, expect, beforeAll } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { shownInScene, playerSolidFilter, hiddenKey } from '../../src/lib/sim/playerSolid.js';
import { startLift } from '../../src/lib/charController.js';

beforeAll(async () => {
	await RAPIER.init();
});

const EYE = 1.7;
const R = 0.3;
const HALF = EYE / 2 - R;

/** a floor, a 0.6 m gem box at z = -2 owned by `gem` (a top-level object of a group in a scene), the walker's capsule */
function arena() {
	const scene = new THREE.Scene();
	const group = new THREE.Group();
	scene.add(group);
	const gem = new THREE.Mesh();
	const parent = new THREE.Group();
	group.add(gem, parent);
	const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
	world.createCollider(RAPIER.ColliderDesc.cuboid(10, 0.5, 10).setTranslation(0, -0.5, 0)); // nobody owns the floor
	const box = world.createCollider(RAPIER.ColliderDesc.cuboid(0.3, 0.3, 0.3).setTranslation(0, 0.3, -2));
	/** @type {Map<number, {object: any}>} */
	const owners = new Map([[box.handle, { object: gem }]]);
	const capsule = world.createCollider(RAPIER.ColliderDesc.capsule(HALF, R).setSolverGroups(0));
	const controller = world.createCharacterController(0.02);
	controller.enableAutostep(0.3, 0.2, true);
	controller.enableSnapToGround(0.3);
	world.step();
	return { scene, group, gem, parent, world, box, capsule, controller, solid: playerSolidFilter((h) => owners.get(h)) };
}

/** walk north (-z) from z = 0 for 4 m in 60 steps; returns the z reached
 * @param {ReturnType<typeof arena>} a @param {((c: any) => boolean) | undefined} solid */
function walk(a, solid) {
	let z = 0;
	let feet = 0.02;
	for (let i = 0; i < 60; i++) {
		a.capsule.setTranslation({ x: 0, y: feet + EYE / 2, z });
		a.controller.computeColliderMovement(a.capsule, { x: 0, y: -0.01, z: -4 / 60 }, undefined, undefined, solid);
		const m = a.controller.computedMovement();
		z += m.z;
		feet += m.y;
	}
	return z;
}

describe('shownInScene', () => {
	test('in a scene and shown: there; hidden, under a hidden parent, removed or never added: not', () => {
		const a = arena();
		expect(shownInScene(a.gem)).toBe(true);
		a.gem.visible = false;
		expect(shownInScene(a.gem)).toBe(false);
		a.gem.visible = true;
		a.parent.add(a.gem);
		expect(shownInScene(a.gem)).toBe(true);
		a.parent.visible = false; // a layer or a group switched off
		expect(shownInScene(a.gem)).toBe(false);
		a.parent.visible = true;
		a.gem.removeFromParent();
		expect(shownInScene(a.gem)).toBe(false);
		expect(shownInScene(new THREE.Mesh())).toBe(false);
		expect(shownInScene(null)).toBe(false);
	});
	test('hiddenKey names the hidden top-level objects and changes on a hide and on a show', () => {
		const a = arena();
		expect(hiddenKey(a.group.children)).toBe('');
		a.gem.visible = false;
		expect(hiddenKey(a.group.children)).toBe(a.gem.uuid + ',');
		a.gem.visible = true;
		expect(hiddenKey(a.group.children)).toBe('');
	});
});

describe('the walker and a hidden object', () => {
	test('premise: with no filter the hidden gem stops the walker at its near face (the 1.96 bug)', () => {
		const a = arena();
		a.gem.visible = false;
		const z = walk(a, undefined);
		expect(z).toBeGreaterThan(-1.45);
		expect(z).toBeLessThan(-1.3);
	});
	test('a shown gem stops the walker; hidden it is walked through; shown again it stops the walker again', () => {
		const a = arena();
		expect(walk(a, a.solid)).toBeGreaterThan(-1.45);
		a.gem.visible = false;
		expect(walk(a, a.solid)).toBeLessThan(-3.9);
		a.gem.visible = true;
		expect(walk(a, a.solid)).toBeGreaterThan(-1.45);
	});
	test('a removed object, and one under a hidden parent, are walked through', () => {
		const a = arena();
		a.gem.removeFromParent();
		expect(walk(a, a.solid)).toBeLessThan(-3.9);
		a.parent.add(a.gem);
		expect(walk(a, a.solid)).toBeGreaterThan(-1.45);
		a.parent.visible = false;
		expect(walk(a, a.solid)).toBeLessThan(-3.9);
	});
	test('the floor (owned by nobody) holds the walker whatever is hidden', () => {
		const a = arena();
		a.gem.visible = false;
		let feet = 0.5;
		for (let i = 0; i < 120; i++) {
			a.capsule.setTranslation({ x: 0, y: feet + EYE / 2, z: 0 });
			a.controller.computeColliderMovement(a.capsule, { x: 0, y: -0.02, z: 0 }, undefined, undefined, a.solid);
			feet += a.controller.computedMovement().y;
		}
		expect(feet).toBeGreaterThan(0);
		expect(feet).toBeLessThan(0.05);
	});
	test('the ground ray and the start lift do not see a hidden object: no standing on it, no lift out of it', () => {
		const a = arena();
		const ray = () => a.world.castRayAndGetNormal(new RAPIER.Ray({ x: 0, y: 1, z: -2 }, { x: 0, y: -1, z: 0 }), 3, true, undefined, undefined, a.capsule, undefined, a.solid);
		expect(ray()?.timeOfImpact).toBeCloseTo(0.4, 3); // the gem's top
		// feet 0.3 m deep in the gem's top: lifted while it is shown
		const centre = { x: 0, y: 0.3 + EYE / 2, z: -2 };
		a.capsule.setTranslation(centre);
		expect(startLift(a.world, a.capsule, centre, 0.02, undefined, undefined, a.solid)).toBeGreaterThan(0.2);
		a.gem.visible = false;
		expect(ray()?.timeOfImpact).toBeCloseTo(1, 3); // the floor
		expect(startLift(a.world, a.capsule, centre, 0.02, undefined, undefined, a.solid)).toBe(0);
	});
});
