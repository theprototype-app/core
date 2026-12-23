// mac-sun-creep: a walker that STARTS inside a floor stands on it at once (charController.startLift), in a real rapier
// world with charController's capsule and controller settings. The case is the Tavern spawn: feet at 0.30 m on a
// curb whose collider top is 0.35 m, which rapier's controller climbed out of at 1e-4 m a frame (the Play creep).
import { describe, test, expect, beforeAll } from 'vitest';
import * as RAPIER from '../../src/lib/sim/rapierRuntime.js';
import { startLift, START_LIFT } from '../../src/lib/charController.js';

beforeAll(async () => {
	await RAPIER.init();
});

const EYE = 1.7;
const R = 0.3;
const HALF = EYE / 2 - R;
const OFFSET = 0.02;

/** a world with one box (top at `top`, `size` tall) under x = 0, z = 0, and the walker's capsule + controller
 * @param {number} top @param {number} [size] */
function rig(top, size = 0.35) {
	const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
	world.createCollider(RAPIER.ColliderDesc.cuboid(1, size / 2, 1).setTranslation(0, top - size / 2, 0));
	const capsule = world.createCollider(RAPIER.ColliderDesc.capsule(HALF, R).setSolverGroups(0));
	const controller = world.createCharacterController(OFFSET);
	controller.enableAutostep(0.3, 0.2, true);
	controller.enableSnapToGround(0.3);
	controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
	controller.setMinSlopeSlideAngle((40 * Math.PI) / 180);
	world.step(); // the scene query sees colliders after a step (charController waits for one too)
	return { world, capsule, controller };
}

/** tickWalker's rapier tier standing still for `frames` frames from `feet`; returns the feet at the end
 * @param {{capsule: any, controller: any}} r @param {number} feet @param {number} frames */
function stand({ capsule, controller }, feet, frames) {
	let vy = 0;
	const dt = 1 / 60;
	for (let i = 0; i < frames; i++) {
		vy -= 9.81 * dt;
		capsule.setTranslation({ x: 0, y: feet + EYE / 2, z: 0 });
		controller.computeColliderMovement(capsule, { x: 0, y: vy * dt, z: 0 });
		feet += controller.computedMovement().y;
		if (controller.computedGrounded() && vy < 0) vy = 0;
	}
	return feet;
}

describe('a walker starting inside a floor', () => {
	test('the controller alone climbs out at its normal nudge, 0.1 mm a frame (the Tavern Play creep)', () => {
		const r = rig(0.35);
		const after1s = stand(r, 0.3, 60);
		expect(after1s - 0.3).toBeGreaterThan(0.003);
		expect(after1s - 0.3).toBeLessThan(0.01);
		expect(after1s).toBeLessThan(0.35);
	});

	test('startLift stands it on the top (offset short of contact) in one go, and then it stays put', () => {
		const r = rig(0.35);
		const up = startLift(r.world, r.capsule, { x: 0, y: 0.3 + EYE / 2, z: 0 }, OFFSET);
		expect(0.3 + up).toBeGreaterThan(0.35);
		expect(0.3 + up).toBeLessThan(0.35 + OFFSET + 0.005);
		const feet = 0.3 + up;
		expect(Math.abs(stand(r, feet, 60) - feet)).toBeLessThan(0.005);
	});

	test('a clear start lifts nothing; a wall taller than START_LIFT lifts nothing (the controller keeps it)', () => {
		const r = rig(0.35);
		expect(startLift(r.world, r.capsule, { x: 0, y: 0.4 + EYE / 2, z: 0 }, OFFSET)).toBe(0);
		const wall = rig(1.5, 1.5);
		expect(START_LIFT).toBeLessThan(1.5 - 0.3);
		expect(startLift(wall.world, wall.capsule, { x: 0, y: 0.3 + EYE / 2, z: 0 }, OFFSET)).toBe(0);
	});
});
