// 65 walk (from the 108 K2 gait spike): the pure rules (groups, step choice, body fit) and the runtime on a real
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

// ---------------------------------------------------------------------------------------------
// 65: the record, the reach check, the ground index, the landing checks, the governor, a dynamic body

import { normalizeConstraint, CONSTRAINT_KINDS } from '../../src/lib/rig/constraintCore.js';
import { reachLift } from '../../src/lib/rig/gaitCore.js';
import { rebuildGround, probeGround, beginGroundFrame, groundStats, resetGroundForTest } from '../../src/lib/rig/walkGround.js';
import { chooseLanding } from '../../src/lib/rig/walkLanding.js';
import { gaitStats, GOVERNOR, setConstraintOverride } from '../../src/lib/rig/constraintRuntime.js';

describe('walk record', () => {
	it('is a constraint kind; normalize keeps the legs and clamps the feel; the body has no bone or target', () => {
		expect(CONSTRAINT_KINDS).toContain('walk');
		const c = /** @type {any} */ (normalizeConstraint({ id: 'w', kind: 'walk', bone: 'x', target: { uuid: 'u' }, legs: [{ foot: 'a', home: [1, 0, 2] }, { foot: 'a', home: [0, 0, 0] }, { foot: 'b', home: ['x', 0, 0] }], stride: 99, stepTime: 0, mode: 'odd', follow: 2 }));
		expect(c.bone).toBe('');
		expect(c.target).toBeNull();
		expect(c.legs).toEqual([{ foot: 'a', home: [1, 0, 2] }]);
		expect(c.stride).toBe(10);
		expect(c.stepTime).toBe(0.03);
		expect(c.follow).toBe(1);
		expect(c.mode).toBe('distance');
	});
	it('an older reader (a kind it does not know) keeps the entry verbatim', () => {
		// what 1.84 / 1.88 do with it: normalizeConstraint's unknown-kind branch, shown here with a made-up kind
		const raw = { id: 'z', kind: 'zzz', legs: [{ foot: 'a', home: [0, 0, 0] }], stride: 0.3 };
		expect(normalizeConstraint(raw)).toEqual(raw);
	});
});

describe('reachLift', () => {
	const hips = [[-0.2, 0.3, 0], [0.2, 0.3, 0]];
	it('within reach: the wanted lift stands', () => {
		expect(reachLift(0.01, [[-0.4, 0, 0], [0.4, 0, 0]], hips, [0.5, 0.5])).toBeCloseTo(0.01);
	});
	it('a foot on a high step: the hull rises toward it', () => {
		// R = 0.485, flat 0.2: s = 0.442; foot at y 0.9: dy 0.6 -> lift >= 0.158
		const l = reachLift(0.45, [[-0.4, 0.9, 0], [0.4, 0, 0]], hips, [0.5, 0.5]);
		expect(l).toBeGreaterThan(0.15);
	});
	it('a foot out sideways beyond any lift is left out', () => {
		expect(reachLift(0.02, [[-2, 0, 0], [0.4, 0, 0]], hips, [0.5, 0.5])).toBeCloseTo(0.02);
	});
});

describe('walkGround', () => {
	beforeEach(() => resetGroundForTest());
	it('the grid: a probe tests the meshes under it, not every mesh in the scene', () => {
		const g = new THREE.Group();
		const mat = new THREE.MeshBasicMaterial();
		for (let i = 0; i < 400; i++) {
			const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), mat);
			m.position.set((i % 20) * 3, 0.25, Math.floor(i / 20) * 3);
			g.add(m);
		}
		rebuildGround(g, new Set());
		beginGroundFrame();
		const hit = probeGround(new THREE.Vector3(3, 2, 3), 4);
		expect(hit.tier).toBe('mesh');
		expect(hit.y).toBeCloseTo(0.5);
		expect(groundStats.tested).toBe(1);
		const miss = probeGround(new THREE.Vector3(1.5, 2, 1.5), 4);
		expect(miss.tier).toBe('plane');
		expect(groundStats.tested).toBe(1);
	});
	it('a mesh that moves is re-boxed', () => {
		const g = new THREE.Group();
		const m = new THREE.Mesh(new THREE.BoxGeometry(1, 0.2, 1), new THREE.MeshBasicMaterial());
		g.add(m);
		rebuildGround(g, new Set());
		m.position.set(10, 0, 0);
		g.updateMatrixWorld(true);
		beginGroundFrame();
		expect(probeGround(new THREE.Vector3(10, 2, 0), 4).tier).toBe('mesh');
		expect(probeGround(new THREE.Vector3(0, 2, 0), 4).tier).toBe('plane');
	});
	it('a walker is never ground', () => {
		const g = new THREE.Group();
		const bug = buildBug(THREE, { legs: 4 });
		g.add(bug);
		rebuildGround(g, new Set([bug]));
		beginGroundFrame();
		expect(probeGround(new THREE.Vector3(0, 2, 0), 4).tier).toBe('plane');
	});
});

describe('walkLanding', () => {
	beforeEach(() => resetGroundForTest());
	const leg = (/** @type {number[]} */ home) => ({ homeW: new THREE.Vector3(...home), hip: null, reach: 0 });
	it('a planned spot on the edge of a step is pulled back to firm ground', () => {
		const g = new THREE.Group();
		const step = new THREE.Mesh(new THREE.BoxGeometry(2, 0.1, 2), new THREE.MeshBasicMaterial());
		step.position.set(0, 0.05, 1.5); // near edge at z 0.5
		g.add(step);
		rebuildGround(g, new Set());
		beginGroundFrame();
		const pick = chooseLanding(new THREE.Vector3(0, 1, 0.51), 3, leg([0, 0, 0.2]), g, { stride: 0.2, stepHeight: 0.06 }, {});
		expect(pick.why).not.toBe('planned');
		expect(Math.abs(pick.point.z - 0.5)).toBeGreaterThan(0.04);
	});
	it('a steady slope is not an edge', () => {
		const g = new THREE.Group();
		const ramp = new THREE.Mesh(new THREE.BoxGeometry(4, 0.1, 4), new THREE.MeshBasicMaterial());
		ramp.rotation.x = -0.4; // about 23 degrees
		g.add(ramp);
		rebuildGround(g, new Set());
		beginGroundFrame();
		const pick = chooseLanding(new THREE.Vector3(0, 3, 0.3), 6, leg([0, 0, 0.1]), g, { stride: 0.2, stepHeight: 0.06 }, {});
		expect(pick.why).toBe('planned');
	});
	it('a wall is not a foothold', () => {
		const g = new THREE.Group();
		const wedge = new THREE.Mesh(new THREE.BoxGeometry(4, 0.1, 4), new THREE.MeshBasicMaterial());
		wedge.rotation.x = -1.2; // about 69 degrees
		wedge.position.set(0, 0, 1);
		g.add(wedge);
		rebuildGround(g, new Set());
		beginGroundFrame();
		const pick = chooseLanding(new THREE.Vector3(0, 3, 0.9), 6, leg([0, 0, -1]), g, { stride: 0.2, stepHeight: 0.06 }, {});
		expect(pick.why).not.toBe('planned');
	});
});

describe('walk runtime: off, pace, the governor, a dynamic body', () => {
	/** @type {THREE.Group} */
	let group;
	beforeEach(() => {
		resetConstraintRuntimeForTest();
		group = new THREE.Group();
		objectsGroup.set(group);
	});
	const frames = (/** @type {number} */ n, /** @type {(f: number) => void} */ fn, t0 = 0, opts = {}) => {
		for (let f = 0; f < n; f++) {
			fn(f);
			tickConstraints({ now: t0 + f * (1000 / 60), ...opts });
		}
		return t0 + n * (1000 / 60);
	};
	it('muted: no foot points, the legs and the hull rest on their authored pose', () => {
		const bug = buildBug(THREE, { legs: 6, kind: 'ik2' });
		bug.userData.constraints[0].mute = true;
		group.add(bug);
		const foot = /** @type {THREE.Object3D} */ (bug.getObjectByName('Bug Foot L1'));
		const rest = foot.position.clone();
		const tibia = /** @type {THREE.Object3D} */ (bug.getObjectByName('Bug Tibia L1'));
		const q = tibia.quaternion.clone();
		frames(60, (f) => (bug.position.z = f * 0.006));
		expect(tibia.quaternion.angleTo(q)).toBeLessThan(1e-6);
		expect(foot.position.distanceTo(rest)).toBeLessThan(1e-9);
		expect(gaitDebug()[0].steps).toBe(0);
	});
	it('a flow override: weight 0 stops it, pace 2 steps faster', () => {
		const a = buildBug(THREE, { legs: 6, kind: 'ik2', name: 'A' });
		const b = buildBug(THREE, { legs: 6, kind: 'ik2', name: 'B' });
		b.position.x = 5;
		group.add(a, b);
		frames(240, (f) => {
			a.position.z = f * 0.004;
			b.position.z = f * 0.004;
			setConstraintOverride(b.uuid, 'walk', { walk: { pace: 2, mode: 'clock' }, at: f * (1000 / 60) });
		});
		const d = gaitDebug();
		const sa = d.find((x) => x.name === 'A')?.steps ?? 0, sb = d.find((x) => x.name === 'B')?.steps ?? 0;
		expect(sb).toBeGreaterThan(sa);
	});
	it('the governor drops the farthest walkers when the pass is over budget, and says how many walk', () => {
		const keep = { ...GOVERNOR };
		GOVERNOR.minMs = 0.0001; // everything is over budget
		GOVERNOR.share = 0;
		GOVERNOR.overFrames = 2;
		try {
			for (let i = 0; i < 8; i++) {
				const b = buildBug(THREE, { legs: 6, kind: 'ik2', name: 'W' + i });
				b.position.x = i * 2;
				group.add(b);
			}
			frames(120, (f) => group.children.forEach((b) => (b.position.z = f * 0.005)));
			expect(gaitStats.maxActive).toBe(GOVERNOR.floor);
			expect(gaitStats.active).toBe(GOVERNOR.floor);
			expect(gaitStats.dropped).toBe(6);
			const resting = gaitDebug().filter((x) => !x.active);
			expect(resting.length).toBe(6);
		} finally {
			Object.assign(GOVERNOR, keep);
		}
	});
	it('a dynamic body in a running sim: physics keeps the body, the legs still walk', () => {
		const bug = buildBug(THREE, { legs: 6, kind: 'ik2', ikOn: 'root' });
		bug.userData.physics = { mode: 'dynamic' };
		group.add(bug);
		frames(200, (f) => (bug.position.z = f * 0.006), 0, { physicsRunning: true });
		expect(gaitDebug()[0].steps).toBeGreaterThan(8);
		expect(lastResults.get(bug.uuid + '|g00')?.ok).toBe(true);
	});
});

describe('clock mode at rest', () => {
	beforeEach(() => {
		resetConstraintRuntimeForTest();
		objectsGroup.set(new THREE.Group());
	});
	for (const hz of [60, 47]) {
		it(`standing still, every planted foot ends on its home (${hz} Hz frames): the same feet on every tab`, async () => {
			const group = /** @type {any} */ (await new Promise((r) => objectsGroup.subscribe(r)()));
			const bug = buildBug(THREE, { legs: 6, kind: 'ik2', mode: 'clock' });
			group.add(bug);
			let t = 0;
			const ms = 1000 / hz;
			// walk 3 s (the clock phase is the real session clock: step the frames in real time)
			const until = performance.now() + 3200;
			let f = 0;
			// 107b-int-3: and at least 3.2 s of FRAMES too: under load a late setTimeout let the 2 s of movement (counted in
			// frames) fill the whole real-time window, so the feet never had the second to settle (red at load 29, green alone)
			while (performance.now() < until || f * ms < 3200) {
				if (f * ms < 2000) bug.position.z = f * ms * 0.0003;
				tickConstraints({ now: t });
				t += ms;
				f++;
				await new Promise((r) => setTimeout(r, ms));
			}
			const d = gaitDebug()[0];
			for (const foot of d.feet) {
				expect(foot.swinging).toBe(false);
				expect(Math.hypot(foot.planted[0] - foot.home[0], foot.planted[2] - foot.home[2])).toBeLessThan(0.001);
			}
		}, 20000);
	}
});
