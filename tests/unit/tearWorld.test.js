// @ts-nocheck
import { describe, it, expect, beforeAll } from 'vitest';
import RAPIER from '@dimforge/rapier3d-simd-compat';
import { addCloth, pushSoft, sane, STEP } from '../../src/lib/softbody/softWorld.js';
import { clothOf, gridFor, sheet, pinned } from '../../src/lib/softbody/clothCore.js';
import { tearOf, bladeRip, tearSheet } from '../../src/lib/softbody/tearCore.js';
import { rimOf, softenRim, tornPlan, writeTorn } from '../../src/lib/softbody/tearDraw.js';
import { normalsOf } from '../../src/lib/softbody/softDraw.js';
import { prepareTear, tornSheet, webOf, admit, givesAt, carryOn, gonePieces, received, keepCut, TEAR_BUDGET } from '../../src/lib/softbody/tearWorld.js';

beforeAll(() => RAPIER.init());
const M = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 3, 0, 1];

/** a cloth that decides its own tears, as the stepping peer does */
function rig(raw, tear, w = 2, h = 1.4, cap = 1024) {
	const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
	world.timestep = STEP;
	const cloth = clothOf(raw);
	const { nu, nv } = gridFor(w, h, 2, cap);
	const s = sheet(w, h, nu, nv);
	const prep = prepareTear({ particles: s.positions, triangles: s.index, pins: pinned(s.positions, cloth.pin, []), pinMode: cloth.pin, scale: [1, 1, 1], cloth, tear: tearOf({ on: true, ...tear }) });
	const o = { world, prep, rips: [], sheet: tornSheet(prep, []), first: null, slow: 0 };
	o.soft = addCloth(RAPIER, world, { particles: o.sheet.particles.map((v, i) => v + (i % 3 === 1 ? 3 : 0)), triangles: o.sheet.triangles, pins: o.sheet.pins, cloth, radius: 0.015 });
	o.web = webOf(prep, o.sheet);
	o.apply = (more) => {
		const got = admit(prep, o.rips, more, TEAR_BUDGET.high);
		if (!got.sheet) return false;
		o.soft = carryOn(RAPIER, world, o.soft, o.sheet, got.sheet, { matrix: M, cloth, radius: 0.015 });
		o.sheet = got.sheet;
		keepCut(prep, got.sheet);
		o.rips.push(...got.rips);
		o.web = webOf(prep, o.sheet);
		return true;
	};
	o.run = (steps, wind) => {
		for (let i = 0; i < steps; i++) {
			const t0 = performance.now();
			pushSoft(o.soft, wind && ((x, y, z, out) => ((out[0] = wind[0]), (out[1] = wind[1]), (out[2] = wind[2]), out)));
			world.step();
			const more = givesAt(prep, o.sheet, o.web, o.soft.body.particlePositions(), o.rips);
			if (more.length && i % 4 === 0 && o.apply(more)) o.first ??= i;
			o.slow = Math.max(o.slow, performance.now() - t0);
		}
		return o.soft.body.particlePositions();
	};
	return o;
}

describe('tearing in the solver', { timeout: 60000 }, () => {
	it('hangs whole in still air and in a breeze', () => {
		const o = rig({ fabric: 'cotton', pin: 'left' }, {});
		o.run(180);
		o.run(240, [9, 0, 1.5]);
		expect(o.rips).toEqual([]);
	});
	it('a gale tears silk, and it stays in one world with the caps kept', () => {
		const o = rig({ fabric: 'silk', pin: 'left' }, { strength: 0.2 });
		const p = o.run(420, [25, 0, 5]);
		expect(o.rips.length).toBeGreaterThan(3);
		expect(o.sheet.pieces).toBeLessThanOrEqual(TEAR_BUDGET.high.pieces);
		expect(o.sheet.particles.length / 3).toBeLessThanOrEqual(o.prep.most);
		expect(p.every(Number.isFinite)).toBe(true);
	});
	it('a blade drawn across cuts it in two, whatever the pace of the device', () => {
		const left = [];
		for (const every of [1, 2, 3, 5, 7]) // steps between two looks
			for (const pace of [0.4, 0.72, 1.6, 3, 5]) {
				const o = rig({ fabric: 'cotton', pin: 'top' }, { strength: 1 }, 2, 2, every === 5 ? 400 : 1024);
				o.run(30);
				let had = null;
				let last = null;
				let was = null;
				const edge = (x) => [[x, 2.6, -0.75], [x, 2.6, 0.75]];
				for (let i = 0, x = -1.5; x < 1.6; i++, x += pace * STEP) {
					o.world.step();
					if (i % every) continue;
					const now = edge(x);
					const pos = o.soft.body.particlePositions();
					if (had) {
						const got = bladeRip(o.sheet.particles, o.sheet.triangles, pos, [...had, ...now], last, o.prep.cell * 3, was);
						last = got.last;
						if (got.rip) o.apply([got.rip]);
					}
					had = now;
					was = o.soft.body.particlePositions();
				}
				if (o.sheet.pieces < 2) left.push([every, pace, o.rips.length, o.rips.at(-1)]);
			}
		expect(left).toEqual([]);
	});
	it('a heavy ball goes through cotton', () => {
		const o = rig({ fabric: 'cotton', pin: 'corners' }, {});
		o.run(60);
		expect(o.rips).toEqual([]);
		const b = o.world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setTranslation(0, 3, 0.6).setLinvel(0, 1, -12).setCcdEnabled(true));
		o.world.createCollider(RAPIER.ColliderDesc.ball(0.15).setMass(20), b);
		o.run(90);
		expect(o.rips.length).toBeGreaterThan(0);
		expect(b.translation().z).toBeLessThan(-1);
	});
	it('gives along a weak seam first', () => {
		const strong = rig({ fabric: 'cotton', pin: 'left' }, {});
		const weak = rig({ fabric: 'cotton', pin: 'left' }, { seam: 'down', strength: 0.4 });
		strong.run(240, [15, 0, 3]);
		weak.run(240, [15, 0, 3]);
		expect(weak.rips.length).toBeGreaterThan(strong.rips.length);
		for (const [ax, , , bx] of weak.rips.slice(0, 2)) expect(Math.abs(ax) + Math.abs(bx)).toBeLessThan(0.1);
	});
	it('a cut carries on from where it hung: nothing jumps, and the piece falls', () => {
		const o = rig({ fabric: 'cotton', pin: 'top' }, { strength: 1 });
		const before = o.run(120);
		const was = o.sheet;
		o.apply([[-1, -0.2, 0, 1, -0.2, 0]]);
		expect(o.sheet.pieces).toBe(2);
		const after = o.soft.body.particlePositions();
		for (let c = 0; c < was.triangles.length; c += 7) for (let q = 0; q < 3; q++) expect(after[o.sheet.triangles[c] * 3 + q]).toBeCloseTo(before[was.triangles[c] * 3 + q], 5);
		const p = o.run(60);
		const ys = [...p].filter((_, i) => i % 3 === 1);
		expect(Math.min(...ys)).toBeLessThan(0);
		expect(Math.max(...ys)).toBeCloseTo(3.7, 1);
		// what fell far is left out, what hangs is not
		const gone = gonePieces(o.sheet, p, [0, 3, 0], 3);
		expect(gone.length).toBeGreaterThan(100);
		expect(gone.some((i) => o.sheet.pins.includes(i))).toBe(false);
	});
	it('shredded as hard as it can be, a step stays cheap', () => {
		const o = rig({ fabric: 'silk', pin: 'left' }, { strength: 0, seam: 'strips' }, 2, 1.4);
		o.run(240, [25, 5, 9]);
		const t0 = performance.now();
		o.run(60, [25, 5, 9]);
		const each = (performance.now() - t0) / 60;
		console.log('shredded:', o.rips.length, 'rips', o.sheet.pieces, 'pieces', o.sheet.particles.length / 3, 'particles', each.toFixed(2), 'ms a step, worst', o.slow.toFixed(1));
		expect(each).toBeLessThan(25);
		expect(sane(o.soft.body.particlePositions(), 200)).toBe(true);
	});
	it('a list from somebody else keeps to the caps as well', () => {
		const o = rig({ fabric: 'cotton', pin: 'top' }, {});
		const hostile = Array.from({ length: 160 }, (_, i) => (i & 1 ? [-1, 0.7 - i / 120, 0, 1, 0.7 - i / 120, 0] : [-1 + i / 80, 0.7, 0, -1 + i / 80, -0.7, 0]));
		const s = received(o.prep, hostile);
		expect(s.particles.length / 3).toBeLessThanOrEqual(o.prep.most);
		expect(s.pieces).toBeLessThanOrEqual(24);
	});
	it('cut on and on is the same as cut in one go', () => {
		const o = rig({ fabric: 'silk', pin: 'left' }, { strength: 0.2 });
		o.run(240, [25, 0, 5]);
		const fresh = received(rig({ fabric: 'silk', pin: 'left' }, { strength: 0.2 }).prep, o.rips);
		expect([...o.sheet.triangles]).toEqual([...fresh.triangles]);
	});
	it('worn cloth hangs with holes in it and does not fall apart', () => {
		const o = rig({ fabric: 'cotton', pin: 'top' }, { worn: 0.8 }, 0.8, 2);
		const p = o.run(180);
		expect(o.rips.length).toBeLessThan(6);
		expect(o.sheet.torn.length).toBeGreaterThan(20);
		expect(sane(p, 4)).toBe(true);
	});
});

describe('the edge of a tear, drawn', () => {
	const at = (p, i) => [p[i * 3], p[i * 3 + 1]];
	it('is no saw, and a hem keeps its corners', () => {
		const s = sheet(2, 2, 25, 25);
		const torn = tearSheet(s.positions, s.index, [[-1.1, 0.01, 0, 1.1, 0.05, 0]]);
		const rim = rimOf(torn);
		const cut = new Set(Array.from(torn.torn).flatMap((c) => [torn.triangles[c], torn.triangles[c % 3 === 2 ? c - 2 : c + 1]]));
		// how far the rim turns up and down from one particle to the next
		const rough = (p) => {
			let sum = 0;
			for (const r of rim) if (cut.has(r.at) && r.by.length === 2) sum += Math.abs(at(p, r.by[0])[1] + at(p, r.by[1])[1] - 2 * at(p, r.at)[1]);
			return sum;
		};
		const soft = softenRim(rim, torn.particles, Float32Array.from(torn.particles), []);
		expect(rough(torn.particles)).toBeGreaterThan(1);
		expect(rough(soft)).toBeLessThan(rough(torn.particles) * 0.35);
		for (let i = 0; i < soft.length / 3; i++) if (at(torn.particles, i).every((v) => Math.abs(v) > 0.999)) expect(at(soft, i)).toEqual(at(torn.particles, i));
	});
	it('threads face the way their sheet does', () => {
		// many threads: a few clumps are no sample
		const s = sheet(5, 5, 41, 41);
		const torn = tearSheet(s.positions, s.index, [-2, -1, 0.01, 1, 2].map((y) => [-3, y, 0, 3, y, 0]));
		const plan = tornPlan(torn, () => [0, 0], { fray: 1, threads: 4000, smooth: false });
		const [pos, nrm] = [new Float32Array(plan.verts * 3), new Float32Array(plan.verts * 3)];
		writeTorn(plan, torn.particles, normalsOf(torn.particles, torn.triangles, new Float32Array(torn.particles.length)), pos, nrm);
		const facing = (t) => {
			const [a, b, c] = [0, 1, 2].map((k) => plan.index[t * 3 + k] * 3);
			return (pos[b] - pos[a]) * (pos[c + 1] - pos[a + 1]) - (pos[b + 1] - pos[a + 1]) * (pos[c] - pos[a]);
		};
		let [same, all] = [0, 0];
		for (let t = 0; t < plan.index.length / 3; t++) if (plan.index[t * 3] >= plan.count) (all++, (same += facing(t) > 0 === facing(0) > 0 ? 1 : 0));
		expect(all).toBeGreaterThan(2000);
		expect(same / all).toBeGreaterThan(0.8); // the ones that hang lean over
	});
});

describe('damage in a scene file', () => {
	it('a fan of faces round one corner does not come apart into thousands of particles', () => {
		const n = 130;
		const particles = new Float32Array((n + 1) * 3);
		for (let i = 0; i < n; i++) particles.set([Math.cos((i / n) * 6.283), Math.sin((i / n) * 6.283), 0], (i + 1) * 3);
		const faces = [];
		for (let i = 0; i < n; i++) for (let k = i + 1; k < n; k++) faces.push(0, i + 1, k + 1);
		const triangles = Uint32Array.from(faces.slice(0, 8192 * 3));
		const cuts = Array.from({ length: 48 }, (_, i) => [-1, -0.5 + i / 48, 0, 1, -0.45 + i / 48, 0]);
		const prep = prepareTear({ particles, triangles, pins: [1], pinMode: 'top', scale: [1, 1, 1], cloth: clothOf({}), tear: tearOf({ on: true, cuts }) });
		expect(prep.base.particles.length / 3).toBeLessThanOrEqual((n + 1) * 1.5 + 8);
	});
});
