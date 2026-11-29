// 108 K2 gait spike: the pure rules (groups, step choice, body fit) and the runtime on a real
// three tree through the constraint runtime (the existing ikchain / ik2 does the legs).
import { describe, it, expect, beforeEach } from 'vitest';
import { createRequire } from 'node:module';
import * as THREE from 'three';
import { objectsGroup } from '../../src/stores/sceneStore.js';
import { runParkHooks } from '../../src/lib/parkHooks.js';
import { normalizeGait, groupsFor, chooseSteps, bodyFit, landingPoint } from '../../src/lib/rig/gaitCore.js';
import { tickConstraints, resetConstraintRuntimeForTest, gaitDebug, lastResults } from '../../src/lib/rig/constraintRuntime.js';

const require = createRequire(import.meta.url);
const { buildBug } = require('../e2e/gaitFixtures.cjs');

const legsAt = (/** @type {number[][]} */ homes) => homes.map((h, i) => ({ foot: 'f' + i, home: /** @type {[number, number, number]} */ (h) }));

describe('gaitCore', () => {
	it('groups: tripod for six, diagonal pairs for four, alternating for eight; never a neighbour', () => {
		for (const n of [4, 6, 8]) {
			const per = n / 2;
			const homes = [];
			for (const sx of [-1, 1]) for (let r = 0; r < per; r++) homes.push([sx * 0.4, 0, 1 - r * 0.5]);
			const g = groupsFor(legsAt(homes));
			for (let i = 0; i < n; i++)
				for (let j = 0; j < n; j++) {
					if (i === j) continue;
					const sameSide = Math.sign(homes[i][0]) === Math.sign(homes[j][0]);
					const ri = i % per, rj = j % per;
					const neighbour = (sameSide && Math.abs(ri - rj) === 1) || (!sameSide && ri === rj);
					if (neighbour) expect(g[i]).not.toBe(g[j]);
				}
			expect(g.filter((x) => x === 0).length).toBe(n / 2);
		}
		// six: L1 R2 L3 together
		const six = groupsFor(legsAt([[-1, 0, 1], [-1, 0, 0], [-1, 0, -1], [1, 0, 1], [1, 0, 0], [1, 0, -1]]));
		expect([six[0], six[4], six[2]]).toEqual([six[0], six[0], six[0]]);
	});

	it('normalize: needs two legs, clamps numbers, keeps the mode set', () => {
		expect(normalizeGait({ legs: [{ foot: 'a', home: [0, 0, 0] }] })).toBeNull();
		const g = normalizeGait({ legs: legsAt([[-1, 0, 0], [1, 0, 0]]), stride: -4, stepTime: 99, mode: 'nope' });
		expect(g?.stride).toBe(0.02);
		expect(g?.stepTime).toBe(5);
		expect(g?.mode).toBe('distance');
	});

	it('chooseSteps: one group at a time, the worst leg leads, a far leg always goes', () => {
		const g = /** @type {any} */ (normalizeGait({ legs: legsAt([[-1, 0, 1], [-1, 0, 0], [1, 0, 1], [1, 0, 0]]), stride: 0.2 }));
		const groups = [0, 1, 1, 0];
		expect(chooseSteps([{ err: 0.1, swinging: false }, { err: 0.1, swinging: false }, { err: 0.1, swinging: false }, { err: 0.1, swinging: false }], groups, g)).toEqual([]);
		// leg 1 is worst: its group (1) goes with leg 2 (a quarter stride off)
		expect(chooseSteps([{ err: 0.1, swinging: false }, { err: 0.3, swinging: false }, { err: 0.06, swinging: false }, { err: 0.25, swinging: false }], groups, g)).toEqual([1, 2]);
		// group 1 is up: group 0 waits, even past a stride...
		expect(chooseSteps([{ err: 0.25, swinging: false }, { err: 0, swinging: true }, { err: 0, swinging: false }, { err: 0.25, swinging: false }], groups, g)).toEqual([]);
		// ...but not past 1.6 strides
		expect(chooseSteps([{ err: 0.4, swinging: false }, { err: 0, swinging: true }, { err: 0, swinging: false }, { err: 0.1, swinging: false }], groups, g)).toEqual([0]);
	});

	it('bodyFit: a slope pitches the hull (times follow), a step lifts it', () => {
		const legs = legsAt([[-1, 0, 1], [-1, 0, -1], [1, 0, 1], [1, 0, -1]]);
		const up = bodyFit([[-1, 0.5, 1], [-1, -0.5, -1], [1, 0.5, 1], [1, -0.5, -1]], legs, 1);
		expect(up.lift).toBeCloseTo(0);
		expect(up.pitch).toBeCloseTo(-Math.atan(0.5)); // nose up = negative about +x
		expect(bodyFit([[-1, 0.2, 1], [-1, 0.2, -1], [1, 0.2, 1], [1, 0.2, -1]], legs, 1).lift).toBeCloseTo(0.2);
		expect(bodyFit([[-1, 0.5, 1], [-1, -0.5, -1], [1, 0.5, 1], [1, -0.5, -1]], legs, 0.5).pitch).toBeCloseTo(-Math.atan(0.5) * 0.5);
	});

	it('landingPoint: ahead of home along its velocity, capped; at rest = home', () => {
		const g = /** @type {any} */ (normalizeGait({ legs: legsAt([[-1, 0, 0], [1, 0, 0]]), stride: 0.2, stepTime: 0.1 }));
		expect(landingPoint([1, 0, 0], [0, 0, 0], g)).toEqual([1, 0, 0]);
		const p = landingPoint([0, 0, 0], [0, 0, 0.5], g);
		expect(p[2]).toBeCloseTo(0.05 + 0.09);
		expect(landingPoint([0, 0, 0], [0, 0, 100], g)[2]).toBeCloseTo(0.16);
	});
});

describe('gait runtime on the constraint runtime', () => {
	/** @type {THREE.Group} */
	let group;
	beforeEach(() => {
		resetConstraintRuntimeForTest();
		group = new THREE.Group();
		objectsGroup.set(group);
	});

	const run = (/** @type {THREE.Object3D} */ bug, /** @type {number} */ frames, /** @type {(f: number) => void} */ move, t0 = 0) => {
		for (let f = 0; f < frames; f++) {
			move(f);
			tickConstraints({ now: t0 + f * (1000 / 60) });
		}
		return t0 + frames * (1000 / 60);
	};
	const footWorld = (/** @type {THREE.Object3D} */ bug, /** @type {string} */ tag) => {
		const f = /** @type {THREE.Object3D} */ (bug.getObjectByName('Bug Foot ' + tag));
		f.updateWorldMatrix(true, false);
		return new THREE.Vector3().setFromMatrixPosition(f.matrixWorld);
	};

	for (const kind of ['ikchain', 'ik2']) {
		it(`${kind}: walking forward, the feet stay on the ground, step in tripods, and the IK reaches them`, () => {
			const bug = buildBug(THREE, { legs: 6, kind });
			group.add(bug);
			let maxBoth = 0;
			const t = run(bug, 240, (f) => {
				bug.position.z = f * 0.006; // 0.36 m/s
				const d = gaitDebug()[0];
				if (d) {
					const up = d.feet.map((x, i) => (x.swinging ? i : -1)).filter((i) => i >= 0);
					// tripod: L1 L3 R2 (0, 2, 4) vs L2 R1 R3 (1, 3, 5)
					const a = up.some((i) => [0, 2, 4].includes(i)), b = up.some((i) => [1, 3, 5].includes(i));
					if (a && b) maxBoth++;
				}
			});
			const d = gaitDebug()[0];
			expect(d.steps).toBeGreaterThan(12);
			expect(maxBoth).toBe(0);
			// stop and settle: planted feet are on y = 0 and the IK tips sit on them
			run(bug, 120, () => {}, t);
			const settled = gaitDebug()[0];
			for (const [i, f] of settled.feet.entries()) {
				expect(f.swinging).toBe(false);
				expect(Math.abs(f.planted[1])).toBeLessThan(1e-6);
				const tag = /** @type {string} */ (f.foot.split(' ').pop());
				expect(footWorld(bug, tag).distanceTo(new THREE.Vector3(...f.planted))).toBeLessThan(0.01);
				expect(lastResults.get(bug.getObjectByName('Bug Hull')?.uuid + '|g' + (i < 3 ? 0 : 1) + (i % 3))?.ok).toBe(true);
			}
		});
	}

	it('a step lifts the hull; a save parks the hull on its authored pose', () => {
		const bug = buildBug(THREE, { legs: 6 });
		const step = new THREE.Mesh(new THREE.BoxGeometry(4, 0.1, 4), new THREE.MeshBasicMaterial());
		step.position.set(0, 0.05, 2.3); // a 10 cm step, 2.3 m ahead's near edge at z 0.3
		group.add(step, bug);
		run(bug, 360, (f) => (bug.position.z = Math.min(2.4, f * 0.008)));
		const hull = /** @type {THREE.Object3D} */ (bug.getObjectByName('Bug Hull'));
		expect(hull.position.y).toBeGreaterThan(0.08);
		const restore = runParkHooks();
		expect(hull.position.y).toBe(0);
		restore();
		expect(hull.position.y).toBeGreaterThan(0.08);
	});

	it('a moving platform carries a planted foot', () => {
		const bug = buildBug(THREE, { legs: 6 });
		const plate = new THREE.Mesh(new THREE.BoxGeometry(3, 0.1, 3), new THREE.MeshBasicMaterial());
		plate.position.set(0, -0.05, 0);
		group.add(plate, bug);
		run(bug, 30, () => {});
		const before = gaitDebug()[0].feet[0].planted[0];
		// platform and bug slide together 2 cm: the planted foot follows without a step
		run(bug, 1, () => {
			plate.position.x += 0.02;
			bug.position.x += 0.02;
		}, 1000);
		const after = gaitDebug()[0];
		expect(after.feet[0].planted[0] - before).toBeCloseTo(0.02, 4);
		expect(after.feet.every((f) => !f.swinging)).toBe(true);
	});
});
