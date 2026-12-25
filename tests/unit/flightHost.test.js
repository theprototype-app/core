// @ts-nocheck
// The glide against a REAL rapier world: nothing is flown through, a glance slides, a crash stops.
import { describe, it, expect, beforeAll } from 'vitest';
import RAPIER from '@dimforge/rapier3d-simd-compat';
import { rapierProbe, glideFrame, lookAround, BIRD_RADIUS } from '../../src/lib/flight/flightHost.js';
import { flightConfig, newFlight, flightDirection } from '../../src/lib/flight/flightCore.js';

const ALL = 0xffffffff;
const plain = flightConfig({ help: false });
beforeAll(() => RAPIER.init());

/** a world of boxes: [x, y, z, half x, half y, half z, yaw] */
function worldOf(...boxes) {
	const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
	for (const [x, y, z, hx, hy, hz, yaw = 0] of boxes)
		world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z).setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }));
	world.step();
	return { world, probe: rapierProbe({ world, RAPIER }, ALL) };
}
function fly(f, at, input, w, seconds, { hz = 60, cfg = plain, ...more } = {}) {
	const events = [];
	for (let i = 0; i < seconds * hz; i++) {
		const step = glideFrame(f, at, input, { probe: w.probe, ...(typeof more.world === 'function' ? more.world(at) : {}) }, cfg, 1 / hz);
		events.push(...step.events);
		if (step.crashed) break;
	}
	return events;
}

describe('glide host', () => {
	it('no world yet is open sky', () => {
		expect(rapierProbe(null, ALL)).toBe(null);
		const at = [0, 50, 0];
		glideFrame(newFlight(plain), at, {}, {}, plain, 1 / 60);
		expect(at[2]).toBeLessThan(0);
	});
	it('head on into a thin wall: a crash in front of it, at top speed and 10 pictures a second too', () => {
		const w = worldOf([0, 50, -40, 60, 60, 0.05]);
		for (const [speed, hz] of [[26, 60], [60, 60], [60, 10]]) {
			const at = [0, 50, 0];
			expect(fly(newFlight(plain, { speed }), at, {}, w, 4, { hz })).toContain('crash');
			expect(at[2]).toBeGreaterThan(-40 + 0.05 + BIRD_RADIUS - 0.01);
		}
	});
	it('along a turned wall it slides on and stays on its side', () => {
		// a long wall crossing the way at a shallow 0.2 rad
		const w = worldOf([-6, 50, -60, 0.5, 60, 90, -0.2]);
		const n = [Math.cos(0.2), 0, Math.sin(0.2)];
		const side = (p) => (p[0] + 6) * n[0] + (p[2] + 60) * n[2];
		const at = [0, 50, 0];
		const f = newFlight(plain, { yaw: 0.05 });
		expect(side(at)).toBeGreaterThan(10); // it starts in front of the wall
		const events = fly(f, at, {}, w, 4);
		expect(events).toContain('glance');
		expect(events).not.toContain('crash');
		expect(side(at)).toBeGreaterThan(0.5 + BIRD_RADIUS - 0.01);
		expect(at[2]).toBeLessThan(-30);
	});
	it('a barrel roll into a wall beside the bird does not go through it', () => {
		const w = worldOf([5, 50, -50, 0.2, 60, 200]);
		const at = [0, 50, 0];
		const f = newFlight(plain);
		glideFrame(f, at, { trick: 'roll', dir: 1 }, { probe: w.probe }, plain, 1 / 60);
		fly(f, at, {}, w, 1.5);
		expect(at[0]).toBeLessThan(5 - 0.2 - BIRD_RADIUS + 0.01);
		expect(at[2]).toBeLessThan(-25);
	});
	it('a wedge between two walls never lets it out the back', () => {
		const w = worldOf([-12, 50, -40, 0.3, 60, 40, -0.3], [12, 50, -40, 0.3, 60, 40, 0.3]);
		for (const yaw of [-0.25, 0, 0.25]) {
			const at = [0, 50, 0];
			fly(newFlight(plain, { yaw, speed: 50 }), at, { steer: yaw * 2 }, w, 3, { hz: 30 });
			expect(at[2]).toBeGreaterThan(-79); // the walls meet there; 3 s of flight would be 150 m
			expect(at.every(Number.isFinite)).toBe(true);
		}
	});
	it('steering help: a hands-off bird clears a hill that it hits without help, and leaves an arch alone', () => {
		const hill = worldOf([0, 20, -200, 100, 24, 60], [0, -1, 0, 900, 1, 900]);
		const run = (cfg) => {
			const at = [0, 50, 0];
			return { events: fly(newFlight(cfg), at, {}, hill, 9, { cfg }), at };
		};
		expect(run(flightConfig({ help: false })).events).toContain('crash');
		const helped = run(flightConfig({}));
		expect(helped.events).not.toContain('crash');
		expect(helped.at[2]).toBeLessThan(-200);
		const arch = worldOf([0, 70, -20, 40, 10, 4]);
		expect(lookAround(newFlight(plain), [0, 50, 0], arch.probe).ahead).toBeUndefined();
	});
	it('help leans off a wall on the side it is on', () => {
		const w = worldOf([-8, 50, -100, 0.5, 60, 200]);
		const around = lookAround(newFlight(plain), [0, 50, 0], w.probe);
		expect(around.left).toBeLessThan(0);
		expect(around.right).toBeUndefined();
	});
	it('water: a flat touch skims on top of it, a steep dive is a crash', () => {
		const water = { world: (at) => ({ water: at[1] }) };
		const at = [0, 1.2, 0];
		const f = newFlight(plain);
		const events = fly(f, at, {}, { probe: null }, 2, water);
		expect(events).toContain('splash');
		expect(events).not.toContain('crash');
		expect(at[1]).toBeGreaterThanOrEqual(BIRD_RADIUS - 1e-6);
		const down = [0, 30, 0];
		expect(fly(newFlight(plain), down, { dive: true }, { probe: null }, 4, water)).toContain('crash');
	});
	it('warm wind that pushes it into a ceiling holds it there, no crash', () => {
		const w = worldOf([0, 60, -100, 300, 1, 300]);
		const at = [0, 55, 0];
		const f = newFlight(plain);
		const events = fly(f, at, {}, w, 3, { world: () => ({ air: [0, 8, 0] }) });
		expect(events).not.toContain('crash');
		expect(at[1]).toBeLessThan(59 - BIRD_RADIUS + 0.01);
		expect(flightDirection(f)[2]).toBeLessThan(-0.9);
	});
});
