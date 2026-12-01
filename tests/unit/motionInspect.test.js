// Roadmap 96 R4 (lane mac-96-rig-eyes): inspect_runtime {motion} — finding the feet, plants, steps and slide, and the
// sampler on a fake clock. screenshotRig's bones / weights half is tests/unit/screenshotRig.test.js.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { analyzeFoot, findFeet, watchMotion, sideOf, SLIDE_LIMIT } from '../../src/lib/ai/motionInspect.js';
import { sideOf as shotSideOf } from '../../src/lib/agent/screenshotRig.js';

/** a walk sampled at 60 Hz: the foot lifts for half of each 1 s cycle, planted for the other half */
function walk({ seconds = 2, speed = 1, slidePlanted = 0 } = {}) {
	const t = [];
	const p = [];
	let x = 0;
	for (let i = 0; i <= seconds * 60; i++) {
		const s = i / 60;
		const phase = s % 1;
		const up = phase >= 0.5;
		// swing covers 2x the body's speed on average (the foot catches up), planted moves `slidePlanted` m/s
		// the swing eases in and out (sin^2, mean 0.5): no ground speed at lift-off or touchdown, as clips are keyed
		x += (up ? 4 * speed * Math.sin(((phase - 0.5) / 0.5) * Math.PI) ** 2 : slidePlanted) / 60;
		t.push(s);
		p.push([x, up ? 0.12 * Math.sin(((phase - 0.5) / 0.5) * Math.PI) : 0, 0]);
	}
	return { t, p };
}

describe('96 R4 motion: one foot', () => {
	it('a pinned foot plants once per cycle and does not slide', () => {
		const { t, p } = walk();
		const a = analyzeFoot(t, p);
		expect(a.plants.length).toBeGreaterThanOrEqual(2);
		expect(a.steps).toBe(a.plants.length - 1);
		expect(a.worstSlide).toBeLessThan(SLIDE_LIMIT);
		expect(a.sliding).toBe(false);
		expect(a.lift).toBeGreaterThan(0.1);
	});

	it('a skating foot is called sliding with the metres it moved while planted', () => {
		const { t, p } = walk({ slidePlanted: 0.4 });
		const a = analyzeFoot(t, p);
		expect(a.sliding).toBe(true);
		// ~0.5 s planted at 0.4 m/s = ~0.2 m (the plant edges are within the lift tolerance, so a little more)
		expect(a.worstSlide).toBeGreaterThan(0.15);
		expect(a.worstSlide).toBeLessThan(0.35);
	});

	it('a foot that never lifts is one plant, and its slide is all its travel', () => {
		const t = [0, 0.5, 1];
		const p = [
			[0, 0, 0],
			[0.3, 0, 0],
			[0.6, 0, 0]
		];
		const a = analyzeFoot(t, p);
		expect(a.steps).toBe(0);
		expect(a.plants).toHaveLength(1);
		expect(a.slide).toBeCloseTo(0.6, 3);
	});

	it('a loop wrapping back is a jump, not a slide', () => {
		const t = [0, 1, 2, 3, 4].map((i) => i / 60);
		const p = [
			[0, 0, 0],
			[0.05, 0, 0],
			[0.1, 0, 0],
			[-0.4, 0, 0],
			[-0.35, 0, 0]
		];
		const a = analyzeFoot(t, p);
		expect(a.jumps).toBe(1);
		expect(a.slide).toBeCloseTo(0.15, 3);
	});

		it('the floor is local: a walk up a ramp still finds its plants', () => {
		const { t, p } = walk({ seconds: 3 });
		const ramp = p.map((q) => [q[0], q[1] + q[0] * 0.2, q[2]]);
		const a = analyzeFoot(t, ramp);
		expect(a.steps).toBeGreaterThanOrEqual(2);
	});
});

describe('96 R4 motion: finding the feet', () => {
	/** a tiny rig with the given bone names under a root */
	const rig = (/** @type {string[]} */ names) => {
		const root = new THREE.Group();
		root.name = 'Hero';
		let parent = /** @type {any} */ (root);
		for (const n of names) {
			const b = new THREE.Bone();
			b.name = n;
			parent.add(b);
			parent = b;
		}
		return root;
	};

	it('Mixamo, Blender and the catalog avatars name their sides', () => {
		for (const [name, side] of /** @type {[string, number][]} */ ([
			['mixamorig:LeftFoot', 0],
			['mixamorig:RightToeBase', 1],
			['foot.L', 0],
			['Foot_R', 1],
			['leftFoot', 0],
			['footl', 0],
			['toesr', 1],
			['RightBall', 1],
			['Spine', 2],
			['Hips', 2]
		])) {
			expect(sideOf(name), name).toBe(side);
			expect(shotSideOf(name), name).toBe(side);
		}
	});

	it('one foot per side, bones first, end bones passed over', () => {
		const r = findFeet(rig(['Hips', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftFoot_end', 'RightFoot', 'RightToeBase']), undefined);
		expect('feet' in r).toBe(true);
		const names = /** @type {any} */ (r).feet.map((/** @type {any} */ f) => f.node.name);
		expect(names).toEqual(['LeftFoot', 'RightFoot']);
	});

	it('no foot names: toes, else an error that lists the bones', () => {
		const toes = /** @type {any} */ (findFeet(rig(['Hips', 'toe.L', 'toe.R']), undefined));
		expect(toes.feet.map((/** @type {any} */ f) => f.node.name)).toEqual(['toe.L', 'toe.R']);
		const none = /** @type {any} */ (findFeet(rig(['Hips', 'Spine']), undefined));
		expect(none.error).toMatch(/no foot found/);
		expect(none.error).toMatch(/Hips, Spine/);
	});

	it('named feet are found by exact name, case, or a suffix; an unknown one is refused', () => {
		const r = /** @type {any} */ (findFeet(rig(['mixamorig:LeftFoot', 'mixamorig:RightFoot']), ['LeftFoot', 'mixamorig:rightfoot']));
		expect(r.feet.map((/** @type {any} */ f) => f.node.name)).toEqual(['mixamorig:LeftFoot', 'mixamorig:RightFoot']);
		expect(/** @type {any} */ (findFeet(rig(['A']), ['Paw'])).error).toMatch(/no bone or part "Paw"/);
	});
});

describe('96 R4 motion: the sampler', () => {
	it('watches the feet on a fake clock and says steps and slide per foot', async () => {
		const root = new THREE.Group();
		root.name = 'Walker';
		const left = new THREE.Bone();
		left.name = 'LeftFoot';
		const right = new THREE.Bone();
		right.name = 'RightFoot';
		root.add(left, right);
		const L = walk({ seconds: 2 });
		const R = walk({ seconds: 2, slidePlanted: 0.4 });
		let i = 0;
		const frame = async () => {
			if (i >= L.t.length) return null;
			left.position.fromArray(L.p[i]);
			right.position.fromArray(R.p[i]);
			return L.t[i++] * 1000;
		};
		const m = /** @type {any} */ (await watchMotion(root, { seconds: 1.5 }, { frame }));
		expect(m.error).toBeUndefined();
		expect(m.feet.map((/** @type {any} */ f) => [f.foot, f.side])).toEqual([
			['LeftFoot', 'left'],
			['RightFoot', 'right']
		]);
		expect(m.feet[0].sliding).toBe(false);
		expect(m.feet[1].sliding).toBe(true);
		expect(m.say).toMatch(/Sliding: right foot/);
		expect(m.seconds).toBeGreaterThanOrEqual(1.5);
	});

	it('a still character says nothing moved; a tab that draws nothing is an error', async () => {
		const root = new THREE.Group();
		const foot = new THREE.Bone();
		foot.name = 'LeftFoot';
		root.add(foot);
		let ms = 0;
		const still = /** @type {any} */ (await watchMotion(root, { seconds: 0.5 }, { frame: async () => (ms += 16) }));
		expect(still.say).toMatch(/Nothing moved/);
		const dark = /** @type {any} */ (await watchMotion(root, {}, { frame: async () => null }));
		expect(dark.error).toMatch(/not drawing frames/);
	});
});
