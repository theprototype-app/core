// @ts-nocheck — fixture tests against the real rapier API and the guards' pure rules
// mac-play-stop-walls — A WORLD THAT STOPS ITSELF DURING PLAY MUST NOT OPEN EVERY WALL.
//
// A level's walls are static colliders, and they exist only while a simulation RUNS on THIS peer (the walker's
// capsule, the built-in flier's collideRigStep). Measured on the Mac (gem-arena-nodes, a 7 s main-thread stall
// mid-walk): the stall pushed A's frame-time EMA from 137 to 339 ms, the 78 F25 handoff moved the world to the
// faster peer B 3.8 s later, and A walked on with no world, through the gate and the north wall. So:
//   · a stall is not a slow step: the slow-step watchdog counts a step's own compute, and a step after a gap of
//     more than 500 ms (page hidden, tab stalled) resets its count; the frame meter skips a lone gap frame, and a
//     catch-up after a gap stays clamped to one feed
//   · a world the app stops by itself while Play runs (too slow, a step error) HOLDS the walker, the built-in flier
//     and the VR walker in place (look still works) until Resume or the world restarting frees them
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import * as THREE from 'three';
import * as RAPIER from '../../src/lib/sim/rapierRuntime.js';
import { get } from 'svelte/store';

/** the world the mocked physics module answers with (null = no simulation) */
let rt = null;
// mac-play-walls-guest: the walker asks for the world ITS PLAYER collides with (playerWorldRuntime): the fixture world
vi.mock('$lib/physics', () => ({ physicsRuntime: () => rt, playerWorldRuntime: () => rt }));

import { createSlowStepWatch, createStreakWatch, PHYSICS_SLOW_MS, PHYSICS_SLOW_STEPS, PHYSICS_GAP_MS } from '../../src/lib/overloadGuard.js';
import { nextFrameEma, catchUpFeed, FRAME_GAP_MS, BASE_FEED, paceLimits } from '../../src/lib/simPace.js';
import { resolveWalk, walkFrame, collideRigStep, resetWalker, worldHold, holdWalker, releaseWalker, walkerState, expectWorld } from '../../src/lib/charController.js';
import { isLocked, isVRMode, editorMode } from '../../src/stores/sceneStore';
import { setScenePhysics } from '../../src/lib/scenePhysics.js';

beforeAll(async () => {
	await RAPIER.init();
});

describe('the slow-step watchdog: a stall is not a slow step', () => {
	const SLOW = PHYSICS_SLOW_MS + 10;
	const watch = () => createSlowStepWatch({ overMs: PHYSICS_SLOW_MS, count: PHYSICS_SLOW_STEPS, gapMs: PHYSICS_GAP_MS });

	it('the rule it keeps: 30 slow steps in a row stop it, once', () => {
		const w = watch();
		const fired = [];
		for (let i = 0; i < PHYSICS_SLOW_STEPS + 5; i++) fired.push(w.note(SLOW, 16));
		expect(fired.indexOf(true)).toBe(PHYSICS_SLOW_STEPS - 1);
		expect(fired.filter(Boolean).length).toBe(1);
	});

	it('a step after a gap longer than 500 ms resets the count and is not counted itself, however slow', () => {
		const w = watch();
		for (let i = 0; i < PHYSICS_SLOW_STEPS - 1; i++) expect(w.note(SLOW, 16)).toBe(false);
		expect(w.note(400, 7000)).toBe(false); // the catch-up step after a 7 s stall
		expect(w.streak()).toBe(0);
		for (let i = 0; i < PHYSICS_SLOW_STEPS - 1; i++) expect(w.note(SLOW, 16)).toBe(false);
	});

	it('real slow steps after the gap still stop it (30 more in a row)', () => {
		const w = watch();
		w.note(SLOW, 7000);
		const fired = [];
		for (let i = 0; i < PHYSICS_SLOW_STEPS; i++) fired.push(w.note(SLOW, 16));
		expect(fired.indexOf(true)).toBe(PHYSICS_SLOW_STEPS - 1);
	});

	it('a scene whose steps are the slow part (long frames, short idle between them) is still caught', () => {
		const w = watch();
		let fired = false;
		for (let i = 0; i < PHYSICS_SLOW_STEPS; i++) fired = w.note(600, 30) || fired; // 600 ms of stepping a frame
		expect(fired).toBe(true);
	});

	it('the gap line is 500 ms; a fast step still breaks a streak as before', () => {
		expect(PHYSICS_GAP_MS).toBe(500);
		const w = watch();
		for (let i = 0; i < 10; i++) w.note(SLOW, 16);
		expect(w.note(SLOW, 499)).toBe(false);
		expect(w.streak()).toBe(11);
		w.note(2, 16);
		expect(w.streak()).toBe(0);
		// createStreakWatch itself is unchanged
		const s = createStreakWatch({ overMs: 10, count: 2 });
		expect([s.note(11), s.note(11), s.note(11)]).toEqual([false, true, false]);
	});
});

describe('the frame meter (78 F25 handoff votes): a stall is not a slow frame', () => {
	it('one frame delta over 500 ms after normal frames is skipped (the EMA keeps its value)', () => {
		expect(FRAME_GAP_MS).toBe(500);
		let ema = 0;
		let prev = 0;
		const feed = (dt) => {
			ema = nextFrameEma(ema, dt, prev);
			prev = dt;
		};
		for (let i = 0; i < 40; i++) feed(130);
		const before = ema;
		feed(7000);
		expect(ema).toBe(before);
		feed(130);
		expect(Math.abs(ema - before)).toBeLessThan(1);
	});

	it('a device that is steadily slow (every frame long) is still measured', () => {
		let ema = 0;
		let prev = 0;
		for (let i = 0; i < 40; i++) {
			ema = nextFrameEma(ema, 130, prev);
			prev = 130;
		}
		for (let i = 0; i < 40; i++) {
			ema = nextFrameEma(ema, 900, prev);
			prev = 900;
		}
		expect(ema).toBeGreaterThan(800);
	});

	it('the first frame ever is taken as it is, and a delta stays capped at 2 s', () => {
		expect(nextFrameEma(0, 140, 0)).toBe(140);
		expect(nextFrameEma(0, 600, 0)).toBe(600);
		expect(nextFrameEma(1000, 9000, 9000)).toBe(1000 * 0.9 + 2000 * 0.1);
	});
});

describe('the catch-up after a gap is clamped to one feed', () => {
	it('a 7 s gap feeds at most one feed (0.25 s) of sim time, at any measured substep cost', () => {
		for (const cost of [0, 0.2, 1, 5]) {
			const { feed } = paceLimits(cost, 1 / 60);
			expect(catchUpFeed(7, feed)).toBe(feed);
			expect(feed).toBeLessThanOrEqual(BASE_FEED);
		}
		expect(catchUpFeed(1 / 60, 0.25)).toBeCloseTo(1 / 60, 9);
		expect(catchUpFeed(-1, 0.25)).toBe(0);
	});
});

/** a world: the ground slab (top at 0) and a 0.3 m wall across -z, its near face at z = -2.85 */
function arena() {
	const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
	world.createCollider(RAPIER.ColliderDesc.cuboid(50, 0.5, 50).setTranslation(0, -0.5, 0));
	world.createCollider(RAPIER.ColliderDesc.cuboid(5, 1, 0.15).setTranslation(0, 1, -3));
	world.step();
	return { world, RAPIER, steps: 1 };
}
async function primePhysics() {
	resolveWalk({ x: 0, y: 0, z: 50 }, 1.7, 1 / 60, { dx: 0, dz: 0 });
	await new Promise((r) => setTimeout(r, 0));
	await vi.dynamicImportSettled();
}
function rigAt(x, eyeY, z) {
	const group = new THREE.Group();
	group.position.y = 0.9;
	const rig = new THREE.PerspectiveCamera();
	group.add(rig);
	rig.position.set(x, eyeY - 0.9, z);
	group.updateMatrixWorld(true);
	return rig;
}
const worldOf = (rig) => {
	rig.updateMatrixWorld(true);
	return rig.getWorldPosition(new THREE.Vector3());
};
const WALK = { mode: 'walk', speed: 0.1, jumpHeight: 1, eyeHeight: 1.7, gravity: true, sourceNodeId: 'n' };
const FORWARD = { forward: 1, backward: 0, left: 0, right: 0 };

describe('a world the app stopped by itself during Play holds the player', () => {
	beforeEach(async () => {
		releaseWalker();
		isLocked.set(false);
		rt = arena();
		resetWalker();
		setScenePhysics({ ground: { enabled: true, height: 0 } });
		await primePhysics();
		isLocked.set(true);
		// Play entry waits for sim-on-play's verdict; the world here exists and has stepped
		resolveWalk({ x: 0, y: 0, z: 50 }, 1.7, 1 / 60, { dx: 0, dz: 0 });
	});

	it('only while Play runs: in the editor a stop holds nothing', () => {
		isLocked.set(false);
		expect(holdWalker('too slow')).toBe(false);
		expect(get(worldHold)).toBe(null);
	});

	it('the walker (Character Controller walk) stays where it stood, a frame of any length', () => {
		const rig = rigAt(0, 1.7, -1.6);
		walkFrame(rig, WALK, FORWARD, 0.1, 1 / 60); // standing on the floor
		expect(holdWalker('too slow')).toBe(true);
		rt = null; // the world is gone
		const p0 = worldOf(rig).clone();
		for (const dt of [1 / 60, 0.25, 1]) walkFrame(rig, WALK, FORWARD, 0.1, dt);
		const p = worldOf(rig);
		expect(p.distanceTo(p0)).toBeLessThan(1e-6);
		expect(get(walkerState).source).toBe('held');
	});

	it('the built-in flier: the frame\'s fly step is taken back (no world to sweep it)', () => {
		holdWalker('too slow');
		rt = null;
		const rig = rigAt(0, 1.7, -1.6);
		const before = worldOf(rig).clone();
		rig.translateZ(-6); // through the wall at -3 and beyond
		expect(collideRigStep(rig, before)).toBe(true);
		expect(worldOf(rig).distanceTo(before)).toBeLessThan(1e-6);
	});

	it('the VR walker (resolveWalk, the reference space): no step at all, so the view does not snap', () => {
		holdWalker('error');
		rt = null;
		for (const fly of [false, true]) {
			const r = resolveWalk({ x: 0, y: 0, z: -1.6 }, 1.7, 0.1, { dx: 0, dz: -3, ...(fly ? { dy: 0.5 } : {}) }, { gravity: !fly });
			expect([r.dx, r.dy, r.dz]).toEqual([0, 0, 0]);
			expect(r.feet).toBe(0);
		}
	});

	it('the world restarting (Resume) frees it, and its walls stop the walk again', () => {
		const rig = rigAt(0, 1.7, -1.6);
		walkFrame(rig, WALK, FORWARD, 0.1, 1 / 60);
		holdWalker('too slow');
		rt = null;
		walkFrame(rig, WALK, FORWARD, 0.1, 0.25);
		// Resume: a new world, not stepped yet — the walker waits for its first step rather than walking an empty query
		rt = { ...arena(), steps: 0 };
		releaseWalker(true);
		expect(get(worldHold)).toBe(null);
		const z0 = worldOf(rig).z;
		walkFrame(rig, WALK, FORWARD, 0.1, 0.25);
		expect(worldOf(rig).z).toBe(z0);
		rt.steps = 1;
		for (let i = 0; i < 6; i++) walkFrame(rig, WALK, FORWARD, 0.1, 0.25);
		const z = worldOf(rig).z;
		expect(z0 - z).toBeGreaterThan(0.5); // it walks…
		expect(z).toBeGreaterThan(-2.85 + 0.25); // …and the wall stops it
	});

	it('the flier after Resume: no free frame into a world that has not stepped yet', () => {
		holdWalker('too slow');
		rt = { ...arena(), steps: 0 };
		releaseWalker(true);
		const rig = rigAt(0, 1.7, -2.4);
		const before = worldOf(rig).clone();
		rig.translateZ(-3);
		collideRigStep(rig, before);
		expect(worldOf(rig).distanceTo(before)).toBeLessThan(1e-6);
		rt.steps = 1;
		const again = worldOf(rig).clone();
		rig.translateZ(-3);
		expect(collideRigStep(rig, again)).toBe(true);
		expect(worldOf(rig).z).toBeGreaterThan(-2.85 + 0.25);
	});

	it('a headset player in Interact is held too; Edit, or leaving VR, frees', () => {
		isLocked.set(null);
		isVRMode.set(true);
		editorMode.set('edit');
		expect(holdWalker('too slow')).toBe(false);
		editorMode.set('interact');
		expect(holdWalker('too slow')).toBe(true);
		editorMode.set('edit');
		expect(get(worldHold)).toBe(null);
		editorMode.set('interact');
		expect(holdWalker('too slow')).toBe(true);
		isVRMode.set(false);
		expect(get(worldHold)).toBe(null);
		expect(holdWalker('too slow')).toBe(false);
		editorMode.set('edit');
	});

	it('leaving Play frees it', () => {
		holdWalker('too slow');
		isLocked.set(false);
		expect(get(worldHold)).toBe(null);
	});
});

// mac-walls-load-hold: PLAY ENTRY UNDER LOAD. gem-arena-nodes on a loaded box (the Deck, and here with A's rapier
// served 15 s late): Play's world took 17-20 s to exist, and the built-in grounded flier walked through the gate and
// the north wall to z -9.9 before it did (no Play-entry wait at all; the walker's was capped at 3 s). Both now wait
// for a world that is coming, for as long as it takes to build (the start settling without one answers 'none').
describe('Play entry: the player waits for a world that is still being built', () => {
	beforeEach(async () => {
		releaseWalker();
		isLocked.set(false);
		rt = arena();
		resetWalker();
		setScenePhysics({ ground: { enabled: true, height: 0 } });
		await primePhysics();
		rt = null; // sim-on-play has not built it yet
		vi.useFakeTimers({ toFake: ['Date'] });
		isLocked.set(true); // Play entry: 'unknown' until sim-on-play answers
	});
	afterEach(() => {
		vi.useRealTimers();
		isLocked.set(false);
	});
	const flyAt = (rig, dz, grounded) => {
		const before = worldOf(rig).clone();
		rig.translateZ(dz);
		collideRigStep(rig, before, { grounded });
		return worldOf(rig);
	};

	it('the flier in a walk level: no step before sim-on-play answers, nor while the world is built (10 s and more)', () => {
		const rig = rigAt(0, 1.7, -1.6);
		const p0 = worldOf(rig).clone();
		expect(flyAt(rig, -6, true).distanceTo(p0)).toBeLessThan(1e-6); // 'unknown', a walk level
		expectWorld('coming');
		for (let i = 0; i < 12; i++) {
			vi.advanceTimersByTime(1000);
			expect(flyAt(rig, -6, true).distanceTo(p0)).toBeLessThan(1e-6);
		}
		rt = arena(); // it exists and has stepped: the flier moves, and the wall stops it
		const p = flyAt(rig, -6, true);
		expect(p.z).toBeLessThan(p0.z - 0.5);
		expect(p.z).toBeGreaterThan(-2.85 + 0.25);
	});

	it('the walker (Character Controller) waits the same, past the old 3 s cap', () => {
		const rig = rigAt(0, 1.7, -1.6);
		expectWorld('coming');
		const z0 = worldOf(rig).z;
		for (let i = 0; i < 8; i++) {
			vi.advanceTimersByTime(1000);
			walkFrame(rig, WALK, FORWARD, 0.1, 0.25);
		}
		expect(worldOf(rig).z).toBe(z0);
		expect(get(walkerState).source).toBe('wait');
		rt = arena();
		for (let i = 0; i < 6; i++) walkFrame(rig, WALK, FORWARD, 0.1, 0.25);
		expect(worldOf(rig).z).toBeLessThan(z0 - 0.5);
		expect(worldOf(rig).z).toBeGreaterThan(-2.85 + 0.25);
	});

	it('a fly scene with no world coming flies at once (the 21-E6 parity: no world, no change)', () => {
		const rig = rigAt(0, 1.7, -1.6);
		expect(flyAt(rig, -6, false).z).toBeCloseTo(-7.6, 5); // 'unknown', not a walk level
		expectWorld('none');
		expect(flyAt(rig, -6, true).z).toBeCloseTo(-13.6, 5); // a walk level whose start was refused: no world, no wait
	});

	it('never frozen: a start that never settles lets go after the net (30 s)', () => {
		const rig = rigAt(0, 1.7, -1.6);
		expectWorld('coming');
		vi.advanceTimersByTime(29000);
		expect(flyAt(rig, -6, true).z).toBeCloseTo(-1.6, 5);
		vi.advanceTimersByTime(1500);
		expect(flyAt(rig, -6, true).z).toBeCloseTo(-7.6, 5);
	});
});
