// @ts-nocheck — fixture tests against the real rapier API and the walk's own functions
// mac-ground-slab-fix — THE WALKER'S FEET NEVER END INSIDE THE GROUND SLAB.
//
// Rapier's capsule queries misread the app's 1000 m ground slab (GROUND_HALF 500; mac-ground-slab-spike: a clean
// walk sank to -7.6 cm, a start 5 cm inside never climbed out). On int-3 mac-walk-sweep's ray stand-back and
// mac-sun-creep's start lift had cut that to -2 mm (walk-sweep's slop) at every frame rate; the rapier tier now
// stands feet inside the slab on its analytic top, except over a water hole (groundHoles.js's live holes).
import { describe, it, expect, beforeAll, vi } from 'vitest';
import * as THREE from 'three';
import * as RAPIER from '../../src/lib/sim/rapierRuntime.js';

/** the world the mocked physics module answers with */
let rt = null;
vi.mock('$lib/physics', () => ({ physicsRuntime: () => rt, playerWorldRuntime: () => rt }));

import { resolveWalk, walkFrame, resetWalker } from '../../src/lib/charController.js';
import { setScenePhysics } from '../../src/lib/scenePhysics.js';
import { groundSlabs, setLiveGroundHoles, liveGroundHoles, onGroundSlab, GROUND_THICK } from '../../src/lib/sim/groundHoles.js';

beforeAll(async () => {
	await RAPIER.init();
});

/** the app's ground at `top` (groundSlabs' cut, as physics.js builds it), its holes published as physics.js does */
async function ground(top, holes = []) {
	const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
	for (const s of groundSlabs(top, holes))
		world.createCollider(RAPIER.ColliderDesc.cuboid(s.hx, GROUND_THICK / 2, s.hz).setTranslation(s.cx, s.top - GROUND_THICK / 2, s.cz));
	setLiveGroundHoles(holes);
	world.step();
	rt = { world, RAPIER, steps: 1 };
	resetWalker();
	setScenePhysics({ ground: { enabled: true, height: top } });
	resolveWalk({ x: 0, y: 0, z: 50 }, 1.7, 1 / 60, { dx: 0, dz: 0 }); // prime the walker's import of the (mocked) physics
	await new Promise((r) => setTimeout(r, 0));
	await vi.dynamicImportSettled();
	resetWalker();
}
function rigAt(x, eyeY, z) {
	const group = new THREE.Group();
	group.position.y = 0.9;
	const rig = new THREE.PerspectiveCamera();
	group.add(rig);
	rig.position.set(x, eyeY - 0.9, z);
	group.updateMatrixWorld(true);
	return rig;
}
const feetOf = (rig) => {
	rig.updateMatrixWorld(true);
	return rig.getWorldPosition(new THREE.Vector3()).y - 1.7;
};
const xOf = (rig) => rig.getWorldPosition(new THREE.Vector3()).x;
const ctrl = { mode: 'walk', speed: 0.025, jumpHeight: 1, eyeHeight: 1.7, gravity: true, sourceNodeId: 'n' };
const still = { forward: 0, backward: 0, left: 0, right: 0 };
const DIRS = [
	{ forward: 0, backward: 0, left: 0, right: 1 },
	{ forward: 1, backward: 0, left: 0, right: 1 },
	{ forward: 0, backward: 1, left: 1, right: 0 },
	{ forward: 1, backward: 0, left: 0, right: 0 }
];

describe('onGroundSlab: the live holes, one source', () => {
	it('is the solid square minus the holes physics.js last cut', () => {
		setLiveGroundHoles([{ minX: 10, maxX: 12, minZ: -1, maxZ: 1, floorY: -1.5 }]);
		expect(liveGroundHoles()).toHaveLength(1);
		expect(onGroundSlab(0, 0)).toBe(true);
		expect(onGroundSlab(11, 0)).toBe(false);
		expect(onGroundSlab(499, -499)).toBe(true);
		expect(onGroundSlab(501, 0)).toBe(false);
		setLiveGroundHoles(null);
		expect(onGroundSlab(11, 0)).toBe(true);
	});
});

describe('the rapier tier: a walk on the 1000 m slab never ends inside it', () => {
	for (const top of [0, 0.3])
		for (const fps of [60, 30, 15, 8, 4])
			it(`ground top ${top} m, ${fps} fps: 8 walks x 8 s (4 directions, 1.5 and 3.6 m/s), feet >= top`, async () => {
				let lo = Infinity;
				let walked = 0;
				for (let k = 0; k < 8; k++) {
					await ground(top);
					const rig = rigAt(k * 37.3 - 140, top + 1.7, k * 21.7 - 80);
					const x0 = xOf(rig);
					const speed = k > 3 ? 0.06 : 0.025;
					for (let f = 0; f < 8 * fps; f++) {
						walkFrame(rig, ctrl, DIRS[k % 4], speed, 1 / fps);
						lo = Math.min(lo, feetOf(rig) - top);
					}
					if (k === 0) walked = xOf(rig) - x0;
				}
				expect(lo).toBeGreaterThanOrEqual(-1e-6); // int-3 without the clamp: -0.0016 .. -0.0020 m
				expect(walked).toBeGreaterThan(1.5 * 8 * 0.98); // the walk's distance is untouched
			});
});

describe('a walker that starts inside the slab climbs out', () => {
	for (const fps of [30, 8]) {
		it(`a fresh start 5 cm inside the raised floor, ${fps} fps`, async () => {
			await ground(0.3);
			const rig = rigAt(0, 0.25 + 1.7, 0);
			walkFrame(rig, ctrl, still, 0.025, 1 / fps);
			expect(feetOf(rig)).toBeGreaterThanOrEqual(0.3 - 1e-6);
			let lo = Infinity;
			for (let f = 0; f < 2 * fps; f++) {
				walkFrame(rig, ctrl, DIRS[0], 0.025, 1 / fps);
				lo = Math.min(lo, feetOf(rig));
			}
			expect(lo).toBeGreaterThanOrEqual(0.3 - 1e-6);
		});
		it(`a respawn 5 cm inside after walking, ${fps} fps`, async () => {
			await ground(0.3);
			const rig = rigAt(0, 0.3 + 1.7, 0);
			for (let f = 0; f < fps; f++) walkFrame(rig, ctrl, DIRS[0], 0.025, 1 / fps);
			rig.position.set(30, 0.25 + 1.7 - 0.9, 0);
			let lo = Infinity;
			for (let f = 0; f < 2 * fps; f++) {
				walkFrame(rig, ctrl, DIRS[0], 0.025, 1 / fps);
				lo = Math.min(lo, feetOf(rig));
			}
			expect(lo).toBeGreaterThanOrEqual(0.3 - 1e-6);
		});
	}
});

describe('a water hole is still a hole', () => {
	for (const fps of [30, 8])
		it(`walking into a hole cut in the ground (no floor), ${fps} fps, the walker falls in`, async () => {
			await ground(0, [{ minX: 10, maxX: 12, minZ: -1, maxZ: 1, floorY: null }]);
			const rig = rigAt(9, 1.7, 0);
			for (let f = 0; f < 3 * fps && xOf(rig) < 11.2; f++) walkFrame(rig, ctrl, DIRS[0], 0.025, 1 / fps);
			for (let f = 0; f < fps; f++) walkFrame(rig, ctrl, still, 0.025, 1 / fps);
			expect(feetOf(rig)).toBeLessThan(-2);
		});
	it('in a pool with a floor (1.5 m deep), walking into its wall, the walker stays in it (8 fps)', async () => {
		await ground(0, [{ minX: 10, maxX: 12, minZ: -1, maxZ: 1, floorY: -1.5 }]);
		const rig = rigAt(11, 0.5 + 1.7, 0);
		for (let f = 0; f < 16; f++) walkFrame(rig, ctrl, still, 0.025, 1 / 8);
		expect(feetOf(rig)).toBeLessThan(-1.4);
		for (let f = 0; f < 24; f++) walkFrame(rig, ctrl, DIRS[0], 0.06, 1 / 8);
		expect(feetOf(rig)).toBeLessThan(-1.4);
		expect(feetOf(rig)).toBeGreaterThan(-1.6);
	});
});
