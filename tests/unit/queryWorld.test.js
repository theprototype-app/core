// @ts-nocheck — fixture tests against the real rapier API
// mac-play-walls-guest — THE PLAYER'S QUERY WORLD (src/lib/sim/queryWorld.js): a peer that does not step the
// simulation builds the level's colliders from its own scene, so its player's walker has walls.
//   · a fixed wall built from the scene stops a character-controller sweep (and a rotated one stops it where it
//     is drawn), while nothing at all stood there before (the guest's old 'plane' tier)
//   · a body another peer simulates is a KINEMATIC COPY: it follows the object's replicated pose
//   · the ground slab and a rebuilt (moved) wall are seen by the next query, a removed object is gone
//   · nothing in it is dynamic or falls: stepping it moves nothing that is not moved by the scene
import { describe, it, expect, beforeAll, vi } from 'vitest';
import * as THREE from 'three';
import * as RAPIER from '../../src/lib/sim/rapierRuntime.js';
import {
	createQueryWorld,
	syncRows,
	followMoving,
	setGround,
	setExtra,
	pruneExtra,
	stepQueryWorld,
	freeQueryWorld,
	queryWorldStats
} from '../../src/lib/sim/queryWorld.js';
import { colliderSpecOf } from '../../src/lib/colliderSpec.js';

/** a GUEST: no stepping world here (physicsRuntime null), the player's world is the query world */
let playerRt = null;
vi.mock('$lib/physics', () => ({ physicsRuntime: () => null, playerWorldRuntime: () => playerRt }));
import { walkFrame, resetWalker } from '../../src/lib/charController.js';
import { setScenePhysics } from '../../src/lib/scenePhysics.js';

beforeAll(async () => {
	await RAPIER.init();
});

const box = (w, h, d, at, rotY = 0) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial());
	m.position.set(at[0], at[1], at[2]);
	m.rotation.y = rotY;
	m.updateMatrixWorld(true);
	return m;
};
const row = (object, moving = false, key = 'k') => ({
	uuid: object.uuid,
	object,
	key,
	spec: colliderSpecOf(object),
	groups: 0xffffffff,
	moving
});

/** how far a walker's capsule (feet at y 0) gets walking `dist` m along -z from (x, z0) */
function sweep(qw, x, z0, dist) {
	const capsule = qw.world.createCollider(
		RAPIER.ColliderDesc.capsule(0.55, 0.3).setSolverGroups(0)
	);
	const kcc = qw.world.createCharacterController(0.02);
	capsule.setTranslation({ x, y: 0.9, z: z0 }); // feet 5 cm over the ground's top
	kcc.computeColliderMovement(
		capsule,
		{ x: 0, y: 0, z: -dist },
		RAPIER.QueryFilterFlags.EXCLUDE_SENSORS
	);
	const m = kcc.computedMovement();
	qw.world.removeCollider(capsule, false);
	qw.world.removeCharacterController(kcc);
	return z0 + m.z;
}

describe('the player query world', () => {
	it('a wall built from the scene stops the walker; before it there was nothing', () => {
		const qw = createQueryWorld(RAPIER);
		stepQueryWorld(qw, 1 / 60);
		expect(sweep(qw, 0, 0, 6)).toBeCloseTo(-6, 3); // an empty world: the guest walked straight through
		const wall = box(2, 1.5, 0.3, [0, 0.75, -3]);
		syncRows(qw, [row(wall)]);
		stepQueryWorld(qw, 1 / 60);
		const end = sweep(qw, 0, 0, 6);
		expect(end).toBeGreaterThan(-2.85 + 0.25); // stopped at the near face (z -2.85) less the capsule radius
		expect(end).toBeLessThan(-2.4);
		expect(queryWorldStats(qw)).toMatchObject({ fixed: 1, moving: 0 });
		freeQueryWorld(qw);
	});

	it('a rotated wall stops the walker where it is drawn', () => {
		const qw = createQueryWorld(RAPIER);
		// a 4 m long wall turned 90 degrees: it now runs along z at x = 0, so a walk along -z at x = 2 is clear
		const wall = box(4, 1.5, 0.3, [0, 0.75, -3], Math.PI / 2);
		syncRows(qw, [row(wall)]);
		stepQueryWorld(qw, 1 / 60);
		expect(sweep(qw, 2, 0, 6)).toBeCloseTo(-6, 3);
		expect(sweep(qw, 0, 0, 6)).toBeGreaterThan(-1.2); // its end is at z -1
		freeQueryWorld(qw);
	});

	it('a body another peer simulates follows its replicated pose (a kinematic copy)', () => {
		const qw = createQueryWorld(RAPIER);
		const crate = box(1, 1, 1, [5, 0.5, -3]);
		syncRows(qw, [row(crate, true)]);
		stepQueryWorld(qw, 1 / 60);
		expect(sweep(qw, 0, 0, 6)).toBeCloseTo(-6, 3); // not in the way yet
		// the peer's move stream puts it in the lane
		crate.position.set(0, 0.5, -3);
		crate.updateMatrixWorld(true);
		expect(followMoving(qw)).toBe(1);
		stepQueryWorld(qw, 1 / 60);
		const end = sweep(qw, 0, 0, 6);
		expect(end).toBeGreaterThan(-2.5 + 0.25); // its near face is at z -2.5
		expect(end).toBeLessThan(-2.1);
		expect(followMoving(qw)).toBe(0); // unchanged pose: nothing written
		// ...and turned: the collider turns with it, about the crate's own centre
		crate.rotation.y = 0.4;
		crate.updateMatrixWorld(true);
		expect(followMoving(qw)).toBe(1);
		stepQueryWorld(qw, 1 / 60);
		const c = qw.world.colliders.getAll()[0];
		const at = c.translation();
		const r = c.rotation();
		expect([at.x, at.y, at.z].map((v) => +v.toFixed(4))).toEqual([0, 0.5, -3]);
		expect(new THREE.Quaternion(r.x, r.y, r.z, r.w).angleTo(crate.quaternion)).toBeLessThan(1e-4);
		// stepping never moves it by itself (no gravity, no dynamic body)
		for (let i = 0; i < 30; i++) stepQueryWorld(qw, 1 / 60);
		expect(qw.world.colliders.getAll()[0].translation().y).toBeCloseTo(0.5, 6);
		expect(queryWorldStats(qw)).toMatchObject({ fixed: 0, moving: 1 });
		freeQueryWorld(qw);
	});

	it('a moved wall is rebuilt (its key changed), a removed one is gone, the ground holds', () => {
		const qw = createQueryWorld(RAPIER);
		setGround(qw, '0', [{ cx: 0, cz: 0, hx: 500, hz: 500, top: 0 }], 0.2);
		const wall = box(2, 1.5, 0.3, [0, 0.75, -3]);
		syncRows(qw, [row(wall, false, 'a')]);
		stepQueryWorld(qw, 1 / 60);
		expect(sweep(qw, 0, 0, 6)).toBeGreaterThan(-2.9);
		wall.position.x = 4;
		wall.updateMatrixWorld(true);
		syncRows(qw, [row(wall, false, 'b')]);
		stepQueryWorld(qw, 1 / 60);
		expect(sweep(qw, 0, 0, 6)).toBeCloseTo(-6, 3);
		expect(sweep(qw, 4, 0, 6)).toBeGreaterThan(-2.9);
		syncRows(qw, []);
		stepQueryWorld(qw, 1 / 60);
		expect(sweep(qw, 4, 0, 6)).toBeCloseTo(-6, 3);
		expect(queryWorldStats(qw)).toMatchObject({ fixed: 0, moving: 0, colliders: 1 });
		// the ground: a ray down from 1 m lands on its top
		const hit = qw.world.castRay(
			new RAPIER.Ray({ x: 3, y: 1, z: 3 }, { x: 0, y: -1, z: 0 }),
			5,
			true
		);
		expect(hit && 1 - hit.timeOfImpact).toBeCloseTo(0, 4);
		freeQueryWorld(qw);
	});

	it('extra fixed sets (the scatter) are added, kept on the same key and pruned', () => {
		const qw = createQueryWorld(RAPIER);
		const key = {};
		setExtra(
			qw,
			'terrain',
			key,
			[RAPIER.ColliderDesc.cuboid(1, 1, 0.15).setTranslation(0, 1, -3)],
			0xffffffff
		);
		stepQueryWorld(qw, 1 / 60);
		expect(sweep(qw, 0, 0, 6)).toBeGreaterThan(-2.9);
		const body = qw.extra.get('terrain').body;
		setExtra(qw, 'terrain', key, [RAPIER.ColliderDesc.cuboid(1, 1, 0.15)], 0xffffffff);
		expect(qw.extra.get('terrain').body).toBe(body);
		pruneExtra(qw, new Set());
		stepQueryWorld(qw, 1 / 60);
		expect(qw.extra.size).toBe(0);
		expect(sweep(qw, 0, 0, 6)).toBeCloseTo(-6, 3);
		freeQueryWorld(qw);
	});
});

describe('the walker on a peer that does not step', () => {
	it('sweeps the query world: a guest walking at a wall is stopped by it (it used to walk the plane through it)', async () => {
		const qw = createQueryWorld(RAPIER);
		setGround(qw, '0', [{ cx: 0, cz: 0, hx: 500, hz: 500, top: 0 }], 0.2);
		syncRows(qw, [row(box(10, 2, 0.3, [0, 1, -3]))]);
		stepQueryWorld(qw, 1 / 60);
		resetWalker();
		setScenePhysics({ ground: { enabled: true, height: 0 } });
		const ctrl = {
			mode: 'walk',
			speed: 0.1,
			jumpHeight: 1,
			eyeHeight: 1.7,
			gravity: true,
			sourceNodeId: 'n'
		};
		const group = new THREE.Group();
		const rig = new THREE.PerspectiveCamera();
		group.add(rig);
		rig.position.set(0, 1.7, 0);
		group.updateMatrixWorld(true);
		const z = () => (rig.updateMatrixWorld(true), rig.getWorldPosition(new THREE.Vector3()).z);
		// the walker primes its physics import on the first call
		walkFrame(rig, ctrl, { forward: 0, backward: 0, left: 0, right: 0 }, 0.1, 1 / 60);
		await new Promise((r) => setTimeout(r, 0));
		await vi.dynamicImportSettled();
		// with no world at all (the old guest): 2 s of W walks 12 m, straight through the wall
		playerRt = null;
		for (let i = 0; i < 120; i++)
			walkFrame(rig, ctrl, { forward: 1, backward: 0, left: 0, right: 0 }, 0.1, 1 / 60);
		expect(z()).toBeLessThan(-6);
		// with the query world: stopped at the wall's near face (z -2.85, less the capsule's radius)
		rig.position.set(0, 1.7, 0);
		resetWalker();
		playerRt = { world: qw.world, RAPIER, steps: qw.steps, query: true };
		for (let i = 0; i < 120; i++)
			walkFrame(rig, ctrl, { forward: 1, backward: 0, left: 0, right: 0 }, 0.1, 1 / 60);
		expect(z()).toBeGreaterThan(-2.85 + 0.25);
		expect(z()).toBeLessThan(-2.4);
		freeQueryWorld(qw);
	});
});
