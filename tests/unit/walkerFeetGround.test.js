// @ts-nocheck — the app's own walker (walkFrame / resolveWalk) on a real rapier world
// walker-feet-above-ground — THE WALKER'S FEET STAND ON THE GROUND. Rapier's character controller rests the capsule a
// 2 cm skin over a flat floor and (r + skin) / ny - r over a slope (7 cm at 30 degrees), and on a stair edge above the
// tread under its centre. The eye, the feet on the wire and the third-person body read eye - eyeHeight, so the
// character floated that far. The walker now hands back the feet less that gap (charController restGapTarget /
// easeRestGap): standing, the presented feet are within 1 cm of the ground straight under the player, on a flat floor,
// a 30 degree slope and stairs; walking, within 2 cm on the flat and the slope. The capsule itself does not move.
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import * as RAPIER from '../../src/lib/sim/rapierRuntime.js';

let rt = null;
vi.mock('$lib/physics', () => ({ physicsRuntime: () => rt, playerWorldRuntime: () => rt }));

import { resolveWalk, walkFrame, resetWalker, restGapTarget, easeRestGap, REST_GAP_MAX, charControllerDebug } from '../../src/lib/charController.js';
import { setScenePhysics } from '../../src/lib/scenePhysics.js';
import { setLiveGroundHoles } from '../../src/lib/sim/groundHoles.js';

beforeAll(async () => {
	await RAPIER.init();
});
afterEach(() => {
	rt = null;
});

describe('walker-feet-above-ground: the rest gap (pure)', () => {
	it('grounded with the ground under the capsule within REST_GAP_MAX = that gap; else 0', () => {
		expect(restGapTarget(0.02, 0, true)).toBeCloseTo(0.02, 6);
		expect(restGapTarget(1.07, 1, true)).toBeCloseTo(0.07, 6);
		expect(restGapTarget(0.02, 0, false)).toBe(0); // in the air
		expect(restGapTarget(0.02, null, true)).toBe(0); // over nothing
		expect(restGapTarget(-0.01, 0, true)).toBe(0); // at or under the ground: no gap
		expect(restGapTarget(REST_GAP_MAX + 0.01, 0, true)).toBe(0); // air, not a rest
	});
	it('the gap eases toward its target and lands on it within 1 mm', () => {
		let g = 0;
		for (let i = 0; i < 3; i++) g = easeRestGap(g, 0.1, 1 / 60);
		expect(g).toBeGreaterThan(0.03);
		expect(g).toBeLessThan(0.1);
		for (let i = 0; i < 30; i++) g = easeRestGap(g, 0.1, 1 / 60);
		expect(g).toBe(0.1);
		expect(easeRestGap(0.05, 0.05, 0)).toBe(0.05);
	});
});

const TAN30 = Math.tan(Math.PI / 6);
const STEP_H = 0.18;
const TREAD = 0.5;
/** the ground straight under (x, z) per scene */
const GROUND = {
	flat: () => 0,
	slope: (z) => Math.max(0, -z * TAN30),
	stairs: (z) => (z >= 0 ? 0 : Math.min(4, Math.ceil(-z / TREAD - 1e-9)) * STEP_H)
};

async function world(kind) {
	const w = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
	if (kind === 'flat') w.createCollider(RAPIER.ColliderDesc.cuboid(50, 0.1, 50).setTranslation(0, -0.1, 0));
	if (kind === 'slope') {
		// a 30 degree plane through the origin rising toward -z (y = -z tan 30) and a flat floor for z > 0
		const a = Math.PI / 6;
		const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), a);
		const L = 6;
		w.createCollider(
			RAPIER.ColliderDesc.cuboid(3, 0.1, L)
				.setTranslation(0, -0.1 * Math.cos(a) + L * Math.sin(a), -0.1 * Math.sin(a) - L * Math.cos(a))
				.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
		);
		w.createCollider(RAPIER.ColliderDesc.cuboid(3, 0.1, 5).setTranslation(0, -0.1, 5));
	}
	if (kind === 'stairs') {
		w.createCollider(RAPIER.ColliderDesc.cuboid(3, 0.1, 5).setTranslation(0, -0.1, 5));
		for (let i = 1; i <= 4; i++) {
			const h = i * STEP_H;
			const depth = i === 4 ? 3 : TREAD;
			w.createCollider(RAPIER.ColliderDesc.cuboid(3, h / 2, depth / 2).setTranslation(0, h / 2, -TREAD * (i - 1) - depth / 2));
		}
	}
	setLiveGroundHoles([]);
	w.step();
	rt = { world: w, RAPIER, steps: 1 };
	resetWalker();
	setScenePhysics({ ground: { enabled: false, height: 0 } });
	resolveWalk({ x: 0, y: 0, z: 50 }, 1.7, 1 / 60, { dx: 0, dz: 0 });
	await new Promise((r) => setTimeout(r, 0));
	await vi.dynamicImportSettled();
	resetWalker();
	return w;
}

const ctrl = { mode: 'walk', speed: 0.04, jumpHeight: 1.1, eyeHeight: 1.7, gravity: true, sourceNodeId: 'n' };
const still = { forward: 0, backward: 0, left: 0, right: 0 };
const fwd = { forward: 1, backward: 0, left: 0, right: 0 };
const _p = new THREE.Vector3();

/** start at z, settle, walk forward (-z) `walkS` seconds sampling, then stand 1 s: the presented feet vs the ground */
async function run(kind, z0, walkS, fps = 60) {
	await world(kind);
	const g = new THREE.Group();
	g.position.y = 0.9;
	const rig = new THREE.PerspectiveCamera();
	g.add(rig);
	rig.position.set(0, GROUND[kind](z0) + 0.05 + 1.7 - 0.9, z0);
	g.updateMatrixWorld(true);
	const feetErr = () => {
		rig.getWorldPosition(_p);
		return _p.y - 1.7 - GROUND[kind](_p.z);
	};
	for (let i = 0; i < fps; i++) walkFrame(rig, ctrl, still, 0.04, 1 / fps);
	const settled = feetErr();
	const walking = [];
	for (let t = 0; t < walkS; t += 1 / fps) {
		walkFrame(rig, ctrl, fwd, 0.04, 1 / fps);
		g.updateMatrixWorld(true);
		walking.push(feetErr());
	}
	for (let i = 0; i < fps; i++) walkFrame(rig, ctrl, still, 0.04, 1 / fps);
	rig.getWorldPosition(_p);
	return { settled, walking, stood: feetErr(), z: _p.z, gap: charControllerDebug().restGap };
}

describe('walker-feet-above-ground: the feet the walker hands back stand on the ground', () => {
	it('flat floor: standing within 1 cm (was the 2 cm skin), walking within 2 cm', async () => {
		const r = await run('flat', 0, 1);
		expect(Math.abs(r.settled)).toBeLessThan(0.01);
		expect(Math.abs(r.stood)).toBeLessThan(0.01);
		expect(Math.max(...r.walking.map(Math.abs))).toBeLessThan(0.02);
		expect(r.gap).toBeGreaterThan(0.01); // the capsule still rests its skin over the floor
	});
	it('30 degree slope: standing within 1 cm (was ~7 cm), walking up it within 2 cm', async () => {
		const r = await run('slope', -1, 1.2);
		expect(r.z).toBeLessThan(-1.3); // premise: it walked up the slope
		expect(Math.abs(r.settled)).toBeLessThan(0.01);
		expect(Math.abs(r.stood)).toBeLessThan(0.01);
		expect(Math.max(...r.walking.slice(10).map(Math.abs))).toBeLessThan(0.02);
		expect(r.gap).toBeGreaterThan(0.05); // the capsule rests ~7 cm over the slope under its centre
	});
	it('stairs (0.18 m steps): standing on a tread within 1 cm after climbing', async () => {
		const r = await run('stairs', 0.4, 2.2);
		expect(r.z).toBeLessThan(-0.6); // premise: it climbed at least one step
		expect(Math.abs(r.settled)).toBeLessThan(0.01);
		expect(Math.abs(r.stood)).toBeLessThan(0.01);
	});
});
