// mac-biped-steps: two-legged walkers on steps, slopes and moving platforms. The pure rules (gaitCore's TWO LEGS), the
// landing check's sole and its gap fallback, Make it walk on the KayKit Knight (static/avatars, CC0), and the Knight
// itself walking the lab's scenes through the real gait + constraint runtime, measured the way walk-65-lab's biped row
// measures it (the IK reaches, the legs do not fold, one foot is always down, a planted foot does not slide).
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { objectsGroup } from '../../src/stores/sceneStore.js';
import { chooseSteps, slopeStride, stanceLift, swingClear, heelRise, normalizeGait } from '../../src/lib/rig/gaitCore.js';
import { findLegs, planWalk } from '../../src/lib/rig/walkPreset.js';
import { tickConstraints, resetConstraintRuntimeForTest, gaitDebug, lastResults } from '../../src/lib/rig/constraintRuntime.js';
import { rebuildGround, resetGroundForTest } from '../../src/lib/rig/walkGround.js';
import { chooseLanding } from '../../src/lib/rig/walkLanding.js';
import { applyConstraint } from '../../src/lib/rig/constraintCore.js';

const legsAt = (/** @type {number[][]} */ homes) => homes.map((h, i) => ({ foot: 'f' + i, home: /** @type {[number, number, number]} */ (h) }));

describe('two legs: the pure rules', () => {
	const g = /** @type {any} */ (normalizeGait({ legs: legsAt([[-0.2, 0, 0], [0.2, 0, 0]]), stride: 0.1 }));
	it('strict: a far leg waits while the other foot is up (one foot always down); two far legs: only the worse goes', () => {
		const groups = [0, 1];
		// not strict (4, 6, 8 legs): past 1.6 strides a leg goes whatever the other group does
		expect(chooseSteps([{ err: 0.2, swinging: false }, { err: 0, swinging: true }], groups, g)).toEqual([0]);
		expect(chooseSteps([{ err: 0.2, swinging: false }, { err: 0, swinging: true }], groups, g, null, false, true)).toEqual([]);
		expect(chooseSteps([{ err: 0.2, swinging: false }, { err: 0.3, swinging: false }], groups, g, null, false, true)).toEqual([1]);
		// the usual step: the worse foot goes
		expect(chooseSteps([{ err: 0.12, swinging: false }, { err: 0.05, swinging: false }], groups, g, null, false, true)).toEqual([0]);
	});
	it('slopeStride: flat 1, 20 degrees about 0.76, never under 0.6', () => {
		expect(slopeStride(1)).toBe(1);
		expect(slopeStride(Math.cos((20 * Math.PI) / 180))).toBeCloseTo(0.759, 2);
		expect(slopeStride(0.5)).toBe(0.6);
	});
	it('stanceLift: the planted foot carries the hull (both when both are down), less the crouch', () => {
		const legs = legsAt([[-0.2, 0.1, 0], [0.2, 0.1, 0]]);
		expect(stanceLift([[-0.2, 0.4, 0], [0.2, 0.1, 0]], [false, true], legs, 0.02)).toBeCloseTo(0.28);
		expect(stanceLift([[-0.2, 0.4, 0], [0.2, 0.1, 0]], [false, false], legs, 0.02)).toBeCloseTo(0.13);
	});
	it('swingClear: the foot rises before an edge ahead (a ramp), clears a top under it, and needs nothing over flat ground', () => {
		const f = { toe: 0.1, heel: 0.05, sole: 0.1, ramp: 1, margin: 0 };
		// a step 0.2 high from u 0.6 on; the straight line from 0.1 (take-off) to 0.3 (landing on top)
		const profile = [[0, 0], [0.2, 0], [0.4, 0], [0.6, 0.2], [0.8, 0.2], [1, 0.2]];
		const line = (/** @type {number} */ u) => 0.1 + 0.2 * u;
		expect(swingClear(profile, 0.7, line(0.7), f)).toBeCloseTo(0.3 - line(0.7)); // over the top: the sole on it
		expect(swingClear(profile, 0.4, line(0.4), f)).toBeCloseTo(0.3 - 0.1 - line(0.4)); // the toe 0.1 short of the edge
		expect(swingClear(profile, 0.1, line(0.1), f)).toBe(0); // far from the edge: the line is enough
		expect(swingClear([[0, 0], [1, 0]], 0.5, 0.1, f)).toBe(0);
	});
	it('heelRise: the stance foot lifts its heel just enough for the hull to reach the wanted lift, at most `max`', () => {
		// a straight leg 0.4 long under the hip: the hull cannot rise at all on the flat foot
		const foot = [0, 0, 0], hip = [0, 0.388, 0];
		expect(heelRise(0, foot, hip, 0.4, 0.1)).toBe(0);
		expect(heelRise(0.05, foot, hip, 0.4, 0.1)).toBeCloseTo(0.05, 3);
		expect(heelRise(0.3, foot, hip, 0.4, 0.1)).toBe(0.1);
		expect(heelRise(0.05, foot, null, 0.4, 0.1)).toBe(0);
	});
});

describe('the hips sway', () => {
	it('along the body\'s side, in the hull\'s parent frame (a rig whose bones are turned): never up or down', () => {
		const body = new THREE.Group();
		const rig = new THREE.Group();
		rig.rotation.set(-Math.PI / 2, 0, 0.7); // a turned, Z-up rig root, as exporters write them
		rig.scale.setScalar(2);
		const hull = new THREE.Group();
		hull.name = 'hips';
		body.add(rig);
		rig.add(hull);
		body.rotation.y = 0.4;
		body.updateMatrixWorld(true);
		const at = hull.getWorldPosition(new THREE.Vector3());
		const r = applyConstraint(body, /** @type {any} */ ({ kind: 'walk', hull: 'hips', weight: 1, legs: [] }), () => null, { walk: { lift: 0, pitch: 0, roll: 0, sway: 0.05 } });
		expect(r.ok).toBe(true);
		body.updateMatrixWorld(true);
		const moved = hull.getWorldPosition(new THREE.Vector3()).sub(at);
		const side = new THREE.Vector3(1, 0, 0).applyQuaternion(body.quaternion);
		// 0.05 in the parent's units = 0.1 m in the world (the rig is scaled 2x); straight along the body's +x
		expect(moved.y).toBeCloseTo(0, 6);
		expect(moved.clone().normalize().dot(side)).toBeCloseTo(1, 5);
	});
});

describe('the landing check for a rigged foot', () => {
	beforeEach(() => resetGroundForTest());
	/** a hip 0.52 up, a 0.38 leg whose ankle stands 0.15 above the ground (a rigged foot) */
	const leg = (/** @type {number[]} */ home) => {
		const hip = new THREE.Object3D();
		hip.position.set(home[0], home[1] + 0.52, home[2]);
		hip.updateMatrixWorld(true);
		return { homeW: new THREE.Vector3(...home), hip, reach: 0.38 };
	};
	it('reaches to the ankle, not to the ground under it (a flat floor is in reach)', () => {
		const g = new THREE.Group();
		const floor = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 4), new THREE.MeshBasicMaterial());
		floor.position.y = -0.1;
		g.add(floor);
		rebuildGround(g, new Set());
		const from = new THREE.Vector3(0, 1, 0.1);
		const s = { stride: 0.11, stepHeight: 0.05 };
		// without the sole the hip (0.52) is deeper above the ground than the leg is long: every spot "out of reach"
		expect(chooseLanding(from, 3, leg([0, 0, 0]), g, s, {}).why).toMatch(/out of reach/);
		expect(chooseLanding(from, 3, leg([0, 0, 0]), g, s, {}, { sole: 0.15 }).why).toBe('planned');
	});
	it('a biped steps over a gap (further tries ahead), and takes an edge before a hole', () => {
		const g = new THREE.Group();
		const a = new THREE.Mesh(new THREE.BoxGeometry(2, 0.3, 1), new THREE.MeshBasicMaterial());
		a.position.set(0, 0.15, -0.5); // a top 0.3 up to z 0
		const b = new THREE.Mesh(new THREE.BoxGeometry(2, 0.3, 1), new THREE.MeshBasicMaterial());
		b.position.set(0, 0.15, 0.75); // a 25 cm gap, then the same top from z 0.25
		const floor = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 4), new THREE.MeshBasicMaterial());
		floor.position.y = -0.1;
		g.add(a, b, floor);
		rebuildGround(g, new Set());
		const home = [0, 0.3, -0.01]; // on the lip of the first top
		const from = new THREE.Vector3(0, 2, 0.14); // the planned spot is in the gap
		const s = { stride: 0.11, stepHeight: 0.05 };
		const plain = chooseLanding(from, 4, leg(home), g, s, {}, { sole: 0.15 });
		expect(plain.point.y).toBeCloseTo(0); // 4, 6, 8 legs: into the gap ("none better")
		const biped = chooseLanding(from, 4, leg(home), g, s, {}, { sole: 0.15, ahead: [1.5, 1.75, 2, 2.5, 3], edgeOk: true, toe: 0.05 });
		expect(biped.point.y).toBeCloseTo(0.3);
		expect(biped.point.z).toBeGreaterThan(0.25);
	});
});

// ---------------------------------------------------------------------------------------------------------------------
// the Knight

/** @returns {Promise<THREE.Object3D>} */
async function knight() {
	const buf = fs.readFileSync('static/avatars/knight.glb');
	const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
	// GLTFLoader reads `self` for the Knight's texture (node has none: the image fails to decode, the skeleton does not
	// need it)
	const g = /** @type {any} */ (globalThis);
	const had = 'self' in g;
	if (!had) g.self = g;
	let gltf;
	try {
		gltf = /** @type {any} */ (await new Promise((res, rej) => new GLTFLoader().parse(ab, '', res, rej)));
	} finally {
		if (!had) delete g.self;
	}
	const k = new THREE.Group();
	k.name = 'Knight';
	k.add(gltf.scene);
	return k;
}

/** @param {THREE.Object3D} g @param {number} w @param {number} h @param {number} d @param {number[]} pos @param {number[]} [rot] */
function box(g, w, h, d, pos, rot) {
	const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial());
	m.position.set(pos[0], pos[1], pos[2]);
	if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
	g.add(m);
	return m;
}

/**
 * The lab's scenes (walk-65-lab's biped part builds the same ground). Each returns the loop and an optional per-frame
 * tick (a moving platform) and frame (the platform the path rides).
 * `ground(x, z)` = the top under a point (a scene of boxes on a grid), for the toe check.
 * @type {Record<string, (g: THREE.Object3D) => {loop: number[][] | null, tick?: (s: number) => void, frame?: THREE.Object3D, ground?: (x: number, z: number) => number}>}
 */
const SCENES = {
	// four 7 cm steps and a 28 cm landing with a 25 cm gap before it (the 65-walk steps film's ground)
	steps: (g) => {
		for (let i = 0; i < 4; i++) box(g, 2.4, 0.07 * (i + 1), 0.5, [0, 0.035 * (i + 1), -0.5 + i * 0.5]);
		box(g, 2.4, 0.28, 1.6, [0, 0.14, 2.3]);
		const ground = (/** @type {number} */ x, /** @type {number} */ z) => (Math.abs(x) > 1.2 ? 0 : z >= -0.75 && z <= 1.25 ? 0.07 * Math.min(4, Math.floor((z + 0.75) / 0.5) + 1) : z >= 1.5 && z <= 3.1 ? 0.28 : 0);
		return { loop: [[-0.5, -2.2], [-0.5, 2.4], [0.5, 2.4], [0.5, -2.2]], ground };
	},
	// up a 20 degree ramp onto a plateau, back down the other side
	slope: (g) => {
		const ang = (20 * Math.PI) / 180, len = 3;
		box(g, 2.4, 0.1, len, [0, (Math.sin(ang) * len) / 2 - 0.05, 0], [-ang, 0, 0]);
		box(g, 2.4, Math.sin(ang) * len, 1.6, [0, (Math.sin(ang) * len) / 2, (Math.cos(ang) * len) / 2 + 0.8]);
		return { loop: [[-0.5, -2.4], [-0.5, 2.0], [0.5, 2.0], [0.5, -2.4]] };
	},
	// three 18 cm stairs onto a landing, down the other side: 62 % of the Knight's knee height (29 cm). It takes up to 22
	// cm (76 %) within the row's bars; at 26 cm the toe clips a nose and the shortest leg is 38 %
	stairs: (g) => {
		const h = 0.18;
		for (let i = 0; i < 3; i++) box(g, 2.4, h * (i + 1), 0.5, [0, (h * (i + 1)) / 2, -0.5 + i * 0.5]);
		box(g, 2.4, h * 4, 1.6, [0, h * 2, 1.55]);
		const ground = (/** @type {number} */ x, /** @type {number} */ z) => (Math.abs(x) > 1.2 ? 0 : z >= 0.75 && z <= 2.35 ? 4 * h : z >= -0.75 && z < 0.75 ? h * Math.min(3, Math.floor((z + 0.75) / 0.5) + 1) : 0);
		return { loop: [[-0.5, -2.2], [-0.5, 1.9], [0.5, 1.9], [0.5, -2.2]], ground };
	},
	// a platform that slides, bobs and turns; the Knight circles on it
	platform: (g) => {
		const p = box(g, 2.2, 0.12, 2.2, [0, 0.06, 0]);
		const frame = new THREE.Object3D();
		p.add(frame);
		frame.position.y = -0.06;
		return {
			loop: null,
			frame,
			tick: (s) => {
				p.position.x = 1.4 * Math.sin((s * 2 * Math.PI) / 8);
				p.position.y = 0.06 + 0.12 * Math.sin((s * 2 * Math.PI) / 5);
				p.rotation.y = 0.5 * Math.sin((s * 2 * Math.PI) / 11);
			}
		};
	}
};

/** walk the Knight through a scene for `secs` at 0.5 m/s (60 Hz), and the numbers the lab's checks read */
async function walkKnight(/** @type {string} */ scene, secs = 23) {
	resetConstraintRuntimeForTest();
	const group = new THREE.Group();
	objectsGroup.set(group);
	box(group, 16, 0.2, 16, [0, -0.1, 0]);
	const sc = SCENES[scene](group);
	const k = await knight();
	group.add(k);
	const plan = /** @type {any} */ (planWalk(k, []));
	expect(plan.error).toBeUndefined();
	k.userData.constraints = plan.next;
	const curve = sc.loop ? new THREE.CatmullRomCurve3(sc.loop.map((p) => new THREE.Vector3(p[0], 0, p[1])), true, 'centripetal') : null;
	const len = curve?.getLength() ?? 1;
	const at = (/** @type {number} */ s) => {
		if (!curve) {
			const r = 0.45, a = (s * 0.2) / r;
			return { x: r * Math.cos(a), z: r * Math.sin(a), yaw: Math.atan2(-Math.sin(a), Math.cos(a)) };
		}
		const u = (((s * 0.5) / len) % 1 + 1) % 1;
		const p = curve.getPointAt(u), d = curve.getTangentAt(u);
		return { x: p.x, z: p.z, yaw: Math.atan2(d.x, d.z) };
	};
	const v = new THREE.Vector3(), w = new THREE.Vector3(), q = new THREE.Quaternion();
	/** @type {number[]} */
	const legFrac = [];
	/** @type {number[]} */
	const misses = [];
	/** @type {number[]} */
	const stances = [];
	let frames = 0, bothUp = 0, folded = 0, climbed = -Infinity, steps0 = -1, steps = 0, toeIn = 0;
	const t = new THREE.Vector3();
	/** @type {({p: number[], s: number[], travel: number} | null)[]} */
	const open = [null, null];
	for (let f = 0; f < secs * 60; f++) {
		const s = f / 60;
		sc.tick?.(s);
		const p = at(s);
		if (sc.frame) {
			sc.frame.updateWorldMatrix(true, false);
			k.position.set(p.x, 0, p.z).applyMatrix4(sc.frame.matrixWorld);
			k.quaternion.copy(sc.frame.getWorldQuaternion(q)).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, p.yaw, 0)));
		} else {
			k.position.set(p.x, 0, p.z);
			k.rotation.set(0, p.yaw, 0);
		}
		tickConstraints({ now: 1000 + s * 1000 });
		if (s < 1.5) continue;
		const d = gaitDebug()[0];
		if (steps0 < 0) steps0 = d.steps;
		steps = d.steps - steps0;
		frames++;
		if (d.feet.every((x) => x.swinging)) bothUp++;
		for (const [key, r] of lastResults) if (key.startsWith(k.uuid) && r.miss !== undefined) misses.push(r.miss);
		d.feet.forEach((ft, i) => {
			const bone = /** @type {THREE.Object3D} */ (k.getObjectByName(ft.foot));
			const hip = /** @type {THREE.Object3D} */ (k.getObjectByName(ft.hip));
			bone.getWorldPosition(v);
			hip.getWorldPosition(w);
			const fr = v.distanceTo(w) / ft.reach;
			legFrac.push(fr);
			if (fr < 0.5) folded++;
			// the toe joint (it rests 2.6 cm above the sole) and the ankle (14.5 cm) never inside a step: the swing clears
			// the edges it passes, the landing keeps the toe off the next riser
			if (sc.ground) {
				const toe = /** @type {THREE.Object3D} */ (k.getObjectByName('toes' + ft.foot.slice(-1))).getWorldPosition(t);
				toeIn = Math.max(toeIn, sc.ground(toe.x, toe.z) - toe.y, sc.ground(v.x, v.z) - (v.y - 0.12));
			}
			if (ft.swinging) {
				if (open[i]) stances.push(/** @type {any} */ (open[i]).travel);
				open[i] = null;
				return;
			}
			climbed = Math.max(climbed, ft.planted[1] - Math.max(0, plan.next[0].legs[i].home[1]));
			const o = open[i];
			if (o && Math.hypot(ft.planted[0] - o.p[0], ft.planted[2] - o.p[2]) < 1e-6) o.travel = Math.max(o.travel, Math.hypot(v.x - o.s[0], v.z - o.s[1]));
			else {
				if (o) stances.push(o.travel);
				open[i] = { p: ft.planted, s: [v.x, v.z], travel: 0 };
			}
		});
	}
	const qt = (/** @type {number[]} */ a, /** @type {number} */ pc) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * pc))];
	return { plan, frames, steps, bothUp: bothUp / frames, missP95: qt(misses, 0.95), missMax: qt(misses, 1), legMin: qt(legFrac, 0), folded: folded / legFrac.length, stanceP95: qt(stances, 0.95), climbed, toeIn };
}

describe('the Knight (a rigged biped) walks', () => {
	it('Make it walk: two legs on the ANKLES with two-bone IK (the toes ride), the hips ride', async () => {
		const k = await knight();
		const got = /** @type {any} */ (findLegs(k));
		expect(got.error).toBeUndefined();
		expect(got.legs.map((/** @type {any} */ l) => l.foot).sort()).toEqual(['footl', 'footr']);
		expect(got.legs.every((/** @type {any} */ l) => l.kind === 'ik2')).toBe(true);
		expect(got.hull).toBe('hips');
	});

	// the lab row's own bars: IK miss p95 < 1 cm (max < 3 cm), legs never under half (< 1 % of samples, shortest > 45 %),
	// never both feet up, a planted foot's bone travels < 2 cm over its stance
	for (const [scene, climb] of /** @type {[string, number][]} */ ([['steps', 0.27], ['slope', 0.95], ['stairs', 0.71], ['platform', 0]])) {
		it(`${scene}: one foot always down, the IK reaches, the legs do not fold, the feet do not slide`, async () => {
			const r = await walkKnight(scene);
			expect(r.steps).toBeGreaterThan(30);
			expect(r.bothUp).toBe(0);
			expect(r.missP95).toBeLessThan(0.01);
			expect(r.missMax).toBeLessThan(0.03);
			expect(r.folded).toBeLessThan(0.01);
			expect(r.legMin).toBeGreaterThan(0.45);
			expect(r.stanceP95).toBeLessThan(0.02);
			if (climb) expect(r.climbed).toBeGreaterThan(climb);
			expect(r.toeIn).toBeLessThan(0.01);
		}, 60000);
	}
});
