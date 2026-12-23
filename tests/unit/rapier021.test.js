// @ts-nocheck: fx-rapier: what rapier 0.20+ changed that a player would feel, against the real rapier.
import { beforeAll, describe, expect, test } from 'vitest';
import * as RAPIER from '../../src/lib/sim/rapierRuntime.js';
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
		expect(walk(RAPIER.sweepStep)).toBeGreaterThan(0.99);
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
			const { moved } = RAPIER.sweepStep(c, capsule, { x: 0.05, y: -0.01, z: 0 });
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
	const hook = RAPIER.FRESH_CONTACTS;
	test('without the hook it slides outward (the premise)', () => {
		expect(ride(0).r).toBeGreaterThan(1.5);
	});
	test('with the hook freshContacts sets it stays, and triggers still fire', () => {
		const { r, entered } = ride(hook);
		expect(r).toBeLessThan(1.1);
		expect(entered).toBeGreaterThan(0);
		expect(entered).toBe(ride(0).entered);
	});
	test('physics.js sets it from the spin of every moving body', () => {
		expect(src).toMatch(/const spin = body\.angvel\(\);\s*RAPIER\.freshContacts\(entry, spin\);/);
	});
});

const { stepWorld } = RAPIER;
const plain = (world) => world.step();
const appStep = (world, bodies) => stepWorld(world, bodies.map((body) => (body.entry ??= { body })), undefined, () => {});

/** 20 shots against a thin loose wall, both bodies with continuous collision: how many went through */
function shots(step, speed, wallSpeed = 0) {
	let through = 0;
	for (let k = 0; k < 20; k++) {
		const world = RAPIER.simWorld(0);
		const wall = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setLinvel(-wallSpeed, 0, 0));
		world.createCollider(RAPIER.ColliderDesc.cuboid(0.02, 2, 2).setMass(1000), wall);
		const ball = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setTranslation(-3 - k * 0.017, 0, 0).setLinvel(speed, 0, 0));
		world.createCollider(RAPIER.ColliderDesc.ball(0.1).setMass(1), ball);
		for (const body of [wall, ball]) body.enableCcd(true);
		for (let i = 0; i < 40; i++) step(world, [wall, ball]);
		if (ball.translation().x > wall.translation().x) through++;
		world.free();
	}
	return through;
}

describe('continuous collision on both bodies', () => {
	test('rapier lets them through each other (the premise)', () => {
		expect(shots(plain, 20)).toBeGreaterThan(5);
	});
	test('stepWorld does not: a thrown ball, the fastest one, and two that meet', () => {
		expect(shots(appStep, 20)).toBe(0);
		expect(shots(appStep, 60)).toBe(0);
		for (const [a, b] of [[20, 5], [10, 10], [20, 20], [40, 40]]) expect(shots(appStep, a, b)).toBe(0);
	});
});

/** mini golf's hump: how many of 17 putts with continuous collision on get over it (rapier 0.19: 7) */
function overTheHump(step) {
	let over = 0;
	const lean = Math.asin(0.16425);
	const { cuboid } = RAPIER.ColliderDesc;
	for (let v = 3; v <= 7; v += 0.25) {
		const world = RAPIER.simWorld(-9.81);
		const put = (desc, y, z, a = 0) => world.createCollider(desc.setTranslation(0, y, z).setRotation({ x: Math.sin(a / 2), y: 0, z: 0, w: Math.cos(a / 2) }).setFriction(0.6).setRestitution(0.05));
		put(cuboid(1.5, 0.05, 6), 0.05, -0.5);
		put(cuboid(1.5, 0.05, 0.76), 0.175, 0.25, lean);
		put(cuboid(1.5, 0.05, 0.76), 0.175, -1.25, -lean);
		const ball = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setTranslation(0, 0.19, 4.4).setLinearDamping(0.3).setAngularDamping(0.8));
		world.createCollider(RAPIER.ColliderDesc.ball(0.06).setMass(0.05).setFriction(0.5).setRestitution(0.35), ball);
		ball.enableCcd(true);
		for (let i = 0; i < 20; i++) step(world, [ball]);
		ball.setLinvel({ x: 0, y: 0, z: -v }, true);
		let far = 9;
		for (let i = 0; i < 420; i++) {
			step(world, [ball]);
			far = Math.min(far, ball.translation().z);
		}
		if (far < -2) over++;
		world.free();
	}
	return over;
}

describe('a small ball that rolls fast', () => {
	test('gets over the hump as it did; rapier alone brakes its spin (the premise)', () => {
		expect(overTheHump(plain)).toBeLessThan(4);
		expect(overTheHump(appStep)).toBeGreaterThanOrEqual(6);
	});
	test('a platform keeps its own speed in a step that goes in parts', () => {
		const run = (spin) => {
			const world = RAPIER.simWorld(-9.81);
			const deck = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
			world.createCollider(RAPIER.ColliderDesc.cuboid(2, 0.1, 2), deck);
			const box = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setTranslation(0, 0.35, 0));
			world.createCollider(RAPIER.ColliderDesc.cuboid(0.25, 0.25, 0.25).setMass(1).setFriction(0.9), box);
			const top = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setGravityScale(0).setTranslation(50, 5, 0).setAngvel({ x: spin, y: 0, z: 0 }));
			world.createCollider(RAPIER.ColliderDesc.ball(0.1), top);
			for (let i = 1; i <= 120; i++) {
				deck.setNextKinematicTranslation({ x: i / 60, y: 0, z: 0 });
				appStep(world, [deck, box, top]);
			}
			const out = { deck: deck.translation().x, box: box.translation().x, v: box.linvel().x, spin: top.angvel().x, dt: world.timestep };
			world.free();
			return out;
		};
		const slow = run(0);
		const fast = run(150);
		expect(fast.deck).toBeCloseTo(2, 4);
		expect(fast.box).toBeCloseTo(slow.box, 1);
		expect(fast.v).toBeCloseTo(1, 2);
		expect(fast.spin).toBeCloseTo(150, 0);
		expect(fast.dt).toBeCloseTo(1 / 60, 6);
	});
	test('physics.js steps the world through stepWorld and nothing else', () => {
		const src = readFileSync(new URL('../../src/lib/physics.js', import.meta.url), 'utf8');
		expect(src).toMatch(/RAPIER\.stepWorld\(world, bodies, eventQueue,/);
		expect(src).not.toMatch(/^\s*world\.step\(/m);
	});
});

describe('a ball that rolls into a wall', () => {
	/** how many of 42 hits roll back more than half a metre */
	function comeBack(make) {
		let far = 0;
		for (let v = 2; v <= 7; v += 0.25)
			for (const r of [0.2, 0.5]) {
				const world = make();
				world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.5, 500).setTranslation(0, -0.5, 0));
				world.createCollider(RAPIER.ColliderDesc.cuboid(20, 1.5, 0.1).setTranslation(0, 1.5, 0));
				const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setTranslation(0, r + 0.02, -2).setAngularDamping(0.05));
				world.createCollider(RAPIER.ColliderDesc.ball(r).setMass(1), body);
				for (let i = 0; i < 20; i++) world.step();
				body.setLinvel({ x: 0, y: 0, z: v }, true);
				let near = -9;
				for (let i = 0; i < 480; i++) {
					world.step();
					near = Math.max(near, body.translation().z);
				}
				if (near - body.translation().z > 0.5) far++;
				world.free();
			}
		return far;
	}

	test('stops at it in the app\'s world', () => {
		expect(comeBack(() => RAPIER.simWorld(-9.81))).toBe(0);
	});

	test('premise: with rapier\'s own contact reach it creeps back', () => {
		expect(comeBack(() => new RAPIER.World({ x: 0, y: -9.81, z: 0 }))).toBeGreaterThan(5);
	});
});

describe('a putter swung by hand at a ball that lies still', () => {
	/** swings of 100 that do not send the ball up the lane; `step` steps the world */
	function missed(step) {
		let miss = 0;
		for (let n = 0; n < 100; n++) {
			const world = RAPIER.simWorld(-9.81);
			const queue = new RAPIER.EventQueue(true);
			world.createCollider(RAPIER.ColliderDesc.cuboid(50, 0.5, 50).setTranslation(0, -0.5, 0));
			const ball = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 0.06, 0));
			world.createCollider(RAPIER.ColliderDesc.ball(0.06).setMass(0.05).setFriction(0.5).setRestitution(0.35), ball);
			const putter = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 0.5, 0.4));
			world.createCollider(RAPIER.ColliderDesc.cuboid(0.0225, 0.475, 0.0225), putter);
			const entries = [ball, putter].map((body) => ({ body, colliders: [body.collider(0)] }));
			// every third step the hand stands still: a headset's poses come at their own pace
			for (let i = 0, z = 0.4; i < 20 + (n % 7) + 60; i++) {
				if (i >= 20 + (n % 7) && z > -0.4 && i % 3) z -= (1.5 + n * 0.027) / 60; // to 4.2 m/s: faster, a thin stick can pass a ball between two steps
				putter.setNextKinematicTranslation({ x: 0, y: 0.5, z });
				step(world, entries, queue);
			}
			if (ball.translation().z > -0.2) miss++;
			world.free();
		}
		return miss;
	}

	test('sends it up the lane every time', () => {
		expect(missed((world, entries, queue) => RAPIER.stepWorld(world, entries, queue, () => {}))).toBe(0);
	});

	test('premise: bare rapier misses a ball that is asleep', () => {
		expect(missed((world, _entries, queue) => world.step(queue))).toBeGreaterThan(5);
	});
});
