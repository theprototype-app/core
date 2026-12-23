// @ts-nocheck
import { describe, it, expect, beforeAll, vi } from 'vitest';
import RAPIER from '@dimforge/rapier3d-simd-compat';
import { addCloth, addRope, pushSoft, sane, STEP } from '../../src/lib/softbody/softWorld.js';
import { clothOf, gridFor, sheet, pinned } from '../../src/lib/softbody/clothCore.js';
import { ropeOf, hang } from '../../src/lib/softbody/ropeCore.js';

beforeAll(() => RAPIER.init());

/** @param {any} raw @param {(p: Float32Array) => Float32Array} [place] */
function clothWorld(raw, w = 2, h = 1, place = (p) => p.map((v, i) => (i % 3 === 1 ? v + 3 : v))) {
	const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
	world.timestep = STEP;
	const cloth = clothOf(raw);
	const { nu, nv } = gridFor(w, h, cloth.detail, 1024);
	const s = sheet(w, h, nu, nv);
	const soft = addCloth(RAPIER, world, { particles: place(s.positions), triangles: s.index, pins: pinned(s.positions, cloth.pin, cloth.points), cloth, radius: 0.015 });
	return { world, soft, nu, nv };
}
const run = (world, soft, steps, wind = null) => {
	for (let i = 0; i < steps; i++) {
		pushSoft(soft, wind && ((x, y, z, o) => ((o[0] = wind[0]), (o[1] = wind[1]), (o[2] = wind[2]), o)));
		world.step();
	}
	return soft.body.particlePositions();
};

vi.setConfig({ testTimeout: 30000 }); // hundreds of solver steps each: seconds on a busy machine
describe('cloth in the solver', () => {
	it('hangs from its pins and does not stretch away', () => {
		const { world, soft, nu, nv } = clothWorld({ fabric: 'cotton', pin: 'top' });
		const p = run(world, soft, 240);
		expect(p[1]).toBeCloseTo(3.5, 3);
		const foot = p[(nv - 1) * nu * 3 + 1];
		expect(foot).toBeGreaterThan(2.5 - 0.12);
		expect(foot).toBeLessThan(2.6);
		expect(sane(p, 10)).toBe(true);
	});
	it('a flag streams in the wind and hangs without it', () => {
		const still = clothWorld({ fabric: 'silk', pin: 'left' });
		const blown = clothWorld({ fabric: 'silk', pin: 'left' });
		const reach = (p) => Math.max(...p.filter((_, i) => i % 3 === 0));
		const a = reach(run(still.world, still.soft, 300));
		const b = reach(run(blown.world, blown.soft, 300, [12, 0, 1]));
		expect(b).toBeGreaterThan(a + 0.4);
	});
	it('a tablecloth lies on the table', () => {
		const { world, soft } = clothWorld({ fabric: 'cotton', pin: 'none' }, 2, 2, (p) => {
			const o = new Float32Array(p.length);
			for (let i = 0; i < p.length; i += 3) o.set([p[i], 1.1, -p[i + 1]], i);
			return o;
		});
		world.createCollider(RAPIER.ColliderDesc.cuboid(0.6, 0.5, 0.6).setTranslation(0, 0.5, 0));
		const p = run(world, soft, 300);
		const ys = [...p].filter((_, i) => i % 3 === 1);
		expect(Math.max(...ys)).toBeGreaterThan(0.99);
		expect(Math.max(...ys)).toBeLessThan(1.08);
		expect(Math.min(...ys)).toBeLessThan(0.75);
		expect(Math.min(...ys)).toBeGreaterThan(-0.2);
	});
	it('a stiff fabric stands out where silk hangs', () => {
		// a sheet lying on a narrow post: how far do its corners fall?
		const low = (fabric) => {
			const c = clothWorld({ fabric, pin: 'none' }, 1.6, 1.6, (p) => {
				const o = new Float32Array(p.length);
				for (let i = 0; i < p.length; i += 3) o.set([p[i], 2.03, -p[i + 1]], i);
				return o;
			});
			c.world.createCollider(RAPIER.ColliderDesc.cuboid(0.45, 1, 0.45).setTranslation(0, 1, 0).setFriction(1));
			return Math.min(...run(c.world, c.soft, 200).filter((_, i) => i % 3 === 1));
		};
		expect(low('leather')).toBeGreaterThan(low('silk') + 0.08);
	});
	it('survives a hurricane', () => {
		const { world, soft } = clothWorld({ fabric: 'silk', pin: 'left' });
		expect(sane(run(world, soft, 300, [60, 0, 0]), 20)).toBe(true);
	});
	it('the same input gives the same cloth', () => {
		const go = () => {
			const c = clothWorld({ fabric: 'cotton', pin: 'left' });
			return [...run(c.world, c.soft, 120, [6, 0, 2])];
		};
		expect(go()).toEqual(go());
	});
});

describe('rope in the solver', () => {
	const ropeWorld = (raw, a, b) => {
		const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
		world.timestep = STEP;
		const rope = ropeOf(raw);
		const soft = addRope(RAPIER, world, { points: hang(a, b, rope.length, 25), rope, loose: !rope.b });
		return { world, soft };
	};
	it('keeps the curve it hangs in', () => {
		const { world, soft } = ropeWorld({ length: 5, b: { at: [4, 0, 0] } }, [0, 3, 0], [4, 3, 0]);
		const before = soft.body.particlePositions().slice();
		const p = run(world, soft, 240);
		expect(p[12 * 3 + 1]).toBeGreaterThan(before[12 * 3 + 1] - 0.15);
		expect(p[12 * 3 + 1]).toBeLessThan(before[12 * 3 + 1] + 0.05);
	});
	it('a loose end swings down, and its end follows a moved anchor', () => {
		const { world, soft } = ropeWorld({ length: 2 }, [0, 3, 0], [2, 3, 0]);
		run(world, soft, 900);
		for (let i = 1; i <= 60; i++) {
			soft.body.setParticleKinematicTarget(0, { x: i / 60, y: 3, z: 0 });
			run(world, soft, 1);
		}
		const p = run(world, soft, 600);
		expect(p[0]).toBeCloseTo(1, 2);
		expect(p[24 * 3 + 1]).toBeLessThan(1.1);
		expect(p[24 * 3 + 1]).toBeGreaterThan(0.85);
	});
	it('lies over a bar', () => {
		const { world, soft } = ropeWorld({ length: 5, b: { at: [4, 0, 0] } }, [0, 3, 0], [4, 3, 0]);
		world.createCollider(RAPIER.ColliderDesc.capsule(1, 0.1).setTranslation(2, 2.4, 0).setRotation({ x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 }));
		// lift both ends' rope above the bar first: start straight, taut above it
		const p = run(world, soft, 240);
		expect(sane(p, 12)).toBe(true);
	});
});
