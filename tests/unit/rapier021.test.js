// @ts-nocheck — fx-rapier: what rapier 0.20+ changed that a player would feel, against the real rapier.
import { beforeAll, describe, expect, test } from 'vitest';
import RAPIER from '@dimforge/rapier3d-simd-compat';
import { sweepStep } from '../../src/lib/charController.js';
import { readFileSync } from 'node:fs';

beforeAll(() => RAPIER.init());

/** walk two seconds over the 1000 m slab; the share of the way asked that was walked */
function walk(step) {
	let want = 0;
	let got = 0;
	for (const fps of [15, 30, 60])
		for (let d = 0; d < 6; d++) {
			const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
			world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.1, 500).setTranslation(0, -0.1, 0));
			const c = world.createCharacterController(0.02);
			c.enableAutostep(0.3, 0.2, true);
			c.enableSnapToGround(0.3);
			const capsule = world.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.3).setTranslation(0, 0.87, 0));
			world.step();
			const p = { x: 0, y: 0.87, z: 0 };
			const len = 3.6 / fps;
			let vy = 0;
			for (let i = 0; i < fps * 2; i++) {
				vy -= 9.81 / fps;
				capsule.setTranslation(p);
				const s = step(c, capsule, { x: Math.cos(d + 0.3) * len, y: vy / fps, z: Math.sin(d + 0.3) * len });
				p.x += s.moved.x;
				p.y += s.moved.y;
				p.z += s.moved.z;
				if (s.grounded) vy = 0;
				want += len;
			}
			got += Math.hypot(p.x, p.z);
			world.free();
		}
	return got / want;
}

describe('the walk over flat ground', () => {
	test('the controller alone stalls (the premise: when this goes red, sweepStep can go)', () => {
		const bare = (c, capsule, d) => {
			c.computeColliderMovement(capsule, d);
			return { moved: c.computedMovement(), grounded: c.computedGrounded() };
		};
		expect(walk(bare)).toBeLessThan(0.9);
	});
	test('sweepStep keeps the pace', () => {
		expect(walk(sweepStep)).toBeGreaterThan(0.99);
	});
	test('a wall still holds', () => {
		const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
		world.createCollider(RAPIER.ColliderDesc.cuboid(50, 0.1, 50).setTranslation(0, -0.1, 0));
		world.createCollider(RAPIER.ColliderDesc.cuboid(0.1, 2, 5).setTranslation(1, 2, 0));
		const c = world.createCharacterController(0.02);
		c.enableAutostep(0.3, 0.2, true);
		const capsule = world.createCollider(RAPIER.ColliderDesc.capsule(0.55, 0.3).setTranslation(0, 0.87, 0));
		world.step();
		const p = { x: 0, y: 0.87, z: 0 };
		for (let i = 0; i < 120; i++) {
			capsule.setTranslation(p);
			const { moved } = sweepStep(c, capsule, { x: 0.05, y: -0.01, z: 0 });
			for (const k of ['x', 'y', 'z']) p[k] += moved[k];
		}
		expect(p.x).toBeLessThan(0.6 + 1e-3);
		world.free();
	});
});

/** how far from the middle a box ends that rode a turning platform for 10 s, 1 m out; `hook` as physics.js sets it */
function ride(hook) {
	const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
	const table = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
	world.createCollider(RAPIER.ColliderDesc.cuboid(3, 0.2, 3).setFriction(0.9), table);
	const box = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setTranslation(1, 0.7, 0));
	const collider = world.createCollider(RAPIER.ColliderDesc.cuboid(0.5, 0.5, 0.5).setMass(1).setFriction(0.9), box);
	const sensor = world.createCollider(RAPIER.ColliderDesc.cuboid(1, 1, 1).setSensor(true).setTranslation(0, 1, 1).setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS));
	const events = new RAPIER.EventQueue(true);
	let entered = 0;
	if (hook) collider.setActiveHooks(hook);
	for (let i = 1; i <= 600; i++) {
		const a = (i / 60) * 0.6;
		table.setNextKinematicRotation({ x: 0, y: Math.sin(a / 2), z: 0, w: Math.cos(a / 2) });
		world.step(events);
		events.drainCollisionEvents((h1, h2, on) => {
			if (on && [h1, h2].includes(sensor.handle) && [h1, h2].includes(collider.handle)) entered++;
		});
	}
	const t = box.translation();
	world.free();
	return { r: Math.hypot(t.x, t.z), entered };
}

describe('a body on a turning platform', () => {
	const src = readFileSync(new URL('../../src/lib/physics.js', import.meta.url), 'utf8');
	const hook = Number(/const FRESH_CONTACTS = (\d+);/.exec(src)?.[1]);
	test('without the hook it slides outward (the premise)', () => {
		expect(ride(0).r).toBeGreaterThan(1.5);
	});
	test('with the hook physics.js sets it stays, and triggers still fire', () => {
		const { r, entered } = ride(hook);
		expect(r).toBeLessThan(1.1);
		expect(entered).toBeGreaterThan(0);
		expect(entered).toBe(ride(0).entered);
	});
	test('physics.js sets it from the spin of every moving body', () => {
		expect(src).toMatch(/const spin = body\.angvel\(\);\s*freshContacts\(entry, spin\);/);
	});
});
