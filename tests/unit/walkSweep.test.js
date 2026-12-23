// @ts-nocheck — fixture tests against the real rapier API and the walk's own functions
// mac-walk-sweep — A SLOW FRAME MUST NOT WALK THROUGH A WALL OR OVER A PICKUP.
//
// Since 92-correct row 4 the walk is per SECOND with a 1 s frame cap, so a phone under load moves the player
// 1.5 m (walking, 0.1 = 6 m/s) or 3 m (running, 0.2 = 12 m/s) in ONE 250 ms frame. Each test here takes one such
// frame (and the 60 Hz frame for parity) against a 0.3 m wall or across a 0.5 m pickup:
//   · the rapier tier (the walker's capsule, and the built-in flier's collideRigStep) SWEEPS its shape already —
//     these are guards, green on v1.88.0 as well
//   · the dungeon raster (slideMove) tested the END of the move only: a run frame stepped through a wall cell
//   · a touch pickup was asked about the player's position at a frame only: a frame step longer than the pickup's
//     capture window landed either side of it
// and walker-step-off's landing (point 3): stepping off a 0.4 m platform onto the app's 1000 m ground slab, the
// step-down snap ended 14 cm inside the slab at every frame rate (rapier's capsule cast misreads a slab that size),
// and the walk on a raised floor sank into it the same way (4.2)
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import * as THREE from 'three';
import * as RAPIER from '../../src/lib/sim/rapierRuntime.js';

/** the world the mocked physics module answers with (null = no simulation) */
let rt = null;
// mac-play-walls-guest: the walker asks for the world ITS PLAYER collides with (playerWorldRuntime): the fixture world
vi.mock('$lib/physics', () => ({ physicsRuntime: () => rt, playerWorldRuntime: () => rt }));

import { resolveWalk, walkFrame, collideRigStep, resetWalker, setCharControl } from '../../src/lib/charController.js';
import { slideMove } from '../../src/lib/dungeonPlay.js';
import { noteWalk, walkReader, clearWalkPath, pathBodyDistance, pathPoints, sweptShapeHit } from '../../src/lib/walkPath.js';
import { setScenePhysics } from '../../src/lib/scenePhysics.js';
import { createSim } from './sim/logicSim.js';

const FRAME = 0.25;
const SPEEDS = { walk: 0.1, run: 0.2 };

beforeAll(async () => {
	await RAPIER.init();
});

/** a world: the ground slab (top at 0) and a 0.3 m wall across -z, its near face at z = -2.85 */
function arena() {
	const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
	world.createCollider(RAPIER.ColliderDesc.cuboid(50, 0.5, 50).setTranslation(0, -0.5, 0));
	world.createCollider(RAPIER.ColliderDesc.cuboid(5, 1, 0.15).setTranslation(0, 1, -3));
	world.step();
	return { world, RAPIER, steps: 1 };
}

/** let the walker's primed dynamic import of the (mocked) physics module land */
async function primePhysics() {
	resolveWalk({ x: 0, y: 0, z: 50 }, 1.7, 1 / 60, { dx: 0, dz: 0 });
	await new Promise((r) => setTimeout(r, 0));
	await vi.dynamicImportSettled();
}

/** the play camera as PointerLockControls drives it: in a group at y = 0.9 */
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

describe('the rapier tier sweeps: one 250 ms frame stops at a 0.3 m wall (guard)', () => {
	beforeEach(async () => {
		rt = arena();
		resetWalker();
		setScenePhysics({ ground: { enabled: true, height: 0 } });
		await primePhysics();
	});
	for (const [name, speed] of Object.entries(SPEEDS)) {
		it(`the walker (Character Controller walk) at ${name} speed`, () => {
			const ctrl = { mode: 'walk', speed, jumpHeight: 1, eyeHeight: 1.7, gravity: true, sourceNodeId: 'n' };
			const rig = rigAt(0, 1.7, -1.6); // 0.95 m from the wall's face: the frame asks for 1.5 / 3 m
			walkFrame(rig, ctrl, { forward: 1, backward: 0, left: 0, right: 0 }, speed, 1 / 60); // stand on the floor first
			const z0 = worldOf(rig).z;
			walkFrame(rig, ctrl, { forward: 1, backward: 0, left: 0, right: 0 }, speed, FRAME);
			const p = worldOf(rig);
			expect(z0 - p.z).toBeGreaterThan(0.5); // it moved…
			expect(p.z).toBeGreaterThan(-2.85 + 0.25); // …and the capsule (r 0.3) stopped at the face
		});
		it(`the built-in flier (the eye-height pin + collideRigStep) at ${name} speed`, () => {
			const rig = rigAt(0, 1.7, -1.6);
			const before = worldOf(rig).clone();
			rig.translateZ(-speed * 60 * FRAME); // the fly step PointerLockControls takes for the frame
			expect(collideRigStep(rig, before)).toBe(true);
			const p = worldOf(rig);
			expect(p.z).toBeGreaterThan(-2.85 + 0.25);
			expect(p.z).toBeLessThan(-2.2);
		});
	}
	it('a normal 60 Hz frame is ONE character-controller move per KCC part, as before', () => {
		const ctrl = { mode: 'walk', speed: 0.1, jumpHeight: 1, eyeHeight: 1.7, gravity: true, sourceNodeId: 'n' };
		const rig = rigAt(0, 1.7, 2);
		expect(walkFrame(rig, ctrl, { forward: 1, backward: 0, left: 0, right: 0 }, 0.1, 1 / 60)).toBe(1);
		expect(walkFrame(rig, ctrl, { forward: 1, backward: 0, left: 0, right: 0 }, 0.1, FRAME)).toBe(3);
	});
});

describe('walker-step-off: the landing off a 0.4 m platform stays on the ground plane (no -14 cm plunge)', () => {
	// the app's own ground: GROUND_HALF 500, GROUND_THICK 0.2 (groundHoles.js). Rapier's capsule cast misreads a slab that
	// size, and the step-down snap took the walker the whole 0.3 m from the platform's corner into it.
	const ctrl = { mode: 'walk', speed: 0.06, jumpHeight: 1.1, eyeHeight: 1.7, gravity: true, sourceNodeId: 'n' };
	const still = { forward: 0, backward: 0, left: 0, right: 0 };
	const fwd = { forward: 1, backward: 0, left: 0, right: 0 };
	for (const [name, dt] of [['60 Hz', 1 / 60], ['40 Hz', 1 / 40], ['15 fps', 1 / 15], ['250 ms', 0.25]]) {
		it(`at ${name}, from 12 start points along the platform`, async () => {
			let lowest = 1;
			for (let k = 0; k < 12; k++) {
				const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
				world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.1, 500).setTranslation(0, -0.1, 0));
				world.createCollider(RAPIER.ColliderDesc.cuboid(1.5, 0.2, 1.5).setTranslation(0, 0.2, -2.5));
				world.step();
				rt = { world, RAPIER, steps: 1 };
				resetWalker();
				setScenePhysics({ ground: { enabled: true, height: 0 } });
				await primePhysics();
				resetWalker();
				const rig = rigAt(0, 0.45 + 1.7, -2.2 - k * 0.013);
				for (let i = 0; i < 30; i++) walkFrame(rig, ctrl, still, 0.06, dt);
				let left = false;
				for (let t = 0; t < 4; t += dt) {
					walkFrame(rig, ctrl, fwd, 0.06, dt);
					const feet = worldOf(rig).y - 1.7;
					if (feet < 0.35) left = true;
					if (left) lowest = Math.min(lowest, feet);
				}
			}
			expect(lowest).toBeGreaterThan(-0.02);
		});
	}
});

describe('walker-step-off 4.2: a walk on the raised 0.3 m floor stays on it (no walking sink into the slab)', () => {
	const ctrl = { mode: 'walk', speed: 0.05, jumpHeight: 1, eyeHeight: 1.7, gravity: true, sourceNodeId: 'n' };
	for (const [name, dt] of [['60 Hz', 1 / 60], ['30 Hz', 1 / 30], ['15 fps', 1 / 15], ['250 ms', 0.25]]) {
		it(`at ${name}, 6 walks`, async () => {
			let lo = 1;
			for (let k = 0; k < 6; k++) {
				const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
				world.createCollider(RAPIER.ColliderDesc.cuboid(500, 0.1, 500).setTranslation(0, 0.3 - 0.1, 0));
				world.step();
				rt = { world, RAPIER, steps: 1 };
				resetWalker();
				setScenePhysics({ ground: { enabled: true, height: 0.3 } });
				await primePhysics();
				resetWalker();
				const rig = rigAt(k * 0.37, 0.32 + 1.7, 1 + k * 0.11);
				for (let i = 0; i < 20; i++) walkFrame(rig, ctrl, { forward: 0, backward: 0, left: 0, right: 0 }, 0.05, dt);
				for (let t = 0; t < 3; t += dt) {
					walkFrame(rig, ctrl, { forward: 1, backward: 0, left: 0, right: 0 }, 0.05, dt);
					lo = Math.min(lo, worldOf(rig).y - 1.7);
				}
			}
			expect(lo).toBeGreaterThan(0.3 - 0.02);
		});
	}
});

describe('the dungeon raster: a long frame does not step through a wall cell', () => {
	// a 24 x 3 raster, 1 m cells: floor, one wall column at x 5..6, floor (wide enough that a 12 m step lands on floor)
	const grid = [];
	for (let z = 0; z < 3; z++) for (let x = 0; x < 24; x++) grid.push(x === 5 ? 1 : 0);
	const raster = { grid, width: 24, height: 3, minX: 0, minY: 0, floorValue: 0 };
	const frames = { 'walk 250 ms': 1.5, 'run 250 ms': 3, 'walk 1 s (the cap)': 6, 'run 1 s (the cap)': 12 };
	for (const [name, step] of Object.entries(frames)) {
		it(`${name} (${step} m) from every start before the wall`, () => {
			for (let x = 0.5; x <= 4.7; x += 0.05) {
				const r = slideMove(raster, x, 1.5, step, 0, 0.3);
				expect(r.x).toBeLessThanOrEqual(5 - 0.3 + 1e-9);
			}
		});
	}
	it('a 60 Hz step is unchanged, and a long free run still covers its whole distance', () => {
		expect(slideMove(raster, 1, 1.5, 0.1, 0.05, 0.3)).toEqual({ x: 1.1, z: 1.55 });
		const open = { grid: new Array(72).fill(0), width: 24, height: 3, minX: 0, minY: 0, floorValue: 0 };
		const r = slideMove(open, 0.5, 1.5, 6, 0.4, 0.3);
		expect(r.x).toBeCloseTo(6.5, 9);
		expect(r.z).toBeCloseTo(1.9, 9);
	});
	it('a diagonal long frame still slides along the wall', () => {
		const r = slideMove(raster, 4, 0.5, 3, 1.5, 0.3);
		expect(r.x).toBeLessThanOrEqual(4.7 + 1e-9);
		expect(r.z).toBeCloseTo(2, 9);
	});
});

describe('walkPath: the walk notes its moves, every touch reader reads its own', () => {
	beforeEach(() => clearWalkPath());
	it('two readers each see every move since their own last look, and nothing older than 1.5 s', () => {
		const a = walkReader();
		const b = walkReader();
		noteWalk([0, 1.7, 0], [0, 1.7, -1.5], 1000);
		expect(a(1000)).toEqual([[[0, 1.7, 0], [0, 1.7, -1.5]]]);
		noteWalk([0, 1.7, -1.5], [0, 1.7, -3], 1250);
		expect(a(1250)).toEqual([[[0, 1.7, -1.5], [0, 1.7, -3]]]);
		expect(b(1250)).toHaveLength(2);
		noteWalk([0, 1.7, -3], [0, 1.7, -4.5], 1300);
		expect(b(3000)).toEqual([]); // stale
		noteWalk([0, 1.7, 0], [0, 1.7, 0], 3000); // standing still is no move
		expect(a(3000)).toEqual([]);
	});
	it('the body swept along a move: the nearest point of the move, the feet..eye segment there', () => {
		const p = { x: 0.2, y: 0.3, z: -2 };
		expect(pathBodyDistance(p, [0, 1.7, 0], [0, 1.7, -4], 1.6)).toBeCloseTo(0.2, 9);
		expect(pathBodyDistance({ x: 0, y: 0.3, z: 1 }, [0, 1.7, 0], [0, 1.7, -4], 1.6)).toBeCloseTo(1, 9);
		// a pickup above the head: measured from the eye
		expect(pathBodyDistance({ x: 0, y: 2.7, z: -2 }, [0, 1.7, 0], [0, 1.7, -4], 1.6)).toBeCloseTo(1, 9);
	});
	it('points along a move, at most `spacing` apart, both ends included', () => {
		const pts = pathPoints([[[0, 1, 0], [0, 1, -1]]], 0.25);
		expect(pts).toHaveLength(5);
		expect(pts[2]).toEqual([0, 1, -0.5]);
	});
});

describe('a player sensor (a finish line) walked through in one 250 ms frame', () => {
	// the capsule tickPlayerSensors builds for a 1.7 m body (r 0.3), a 0.2 m thick sensor slab across the path at z -2
	const capsule = () => new RAPIER.Capsule(1.7 / 2 - 0.3, 0.3);
	const rot = { x: 0, y: 0, z: 0, w: 1 };
	const line = () => ({ shape: new RAPIER.Cuboid(2, 1, 0.1), pos: { x: 0, y: 1, z: -2 }, rot });
	for (const [name, speed] of Object.entries(SPEEDS)) {
		it(`at ${name} speed: the frame's move crosses it although neither end is in it`, () => {
			const step = speed * 60 * FRAME;
			const from = [0, 1.7, -2 + 0.45]; // just short of it (r 0.3 + 0.1 half-thickness)
			const to = [0, 1.7, from[2] - step];
			const cap = capsule();
			expect(cap.intersectsShape({ x: to[0], y: 0.85, z: to[2] }, rot, line().shape, line().pos, rot)).toBe(false);
			expect(sweptShapeHit(cap, rot, 0.85, [[from, to]], line())).toBe(true);
		});
	}
	it('a move beside it, or one that stops short, does not', () => {
		const cap = capsule();
		expect(sweptShapeHit(cap, rot, 0.85, [[[3, 1.7, 0], [3, 1.7, -4]]], line())).toBe(false);
		expect(sweptShapeHit(cap, rot, 0.85, [[[0, 1.7, 0], [0, 1.7, -1.5]]], line())).toBe(false);
	});
});

describe('kit.pickups touch: one 250 ms frame across a 0.5 m pickup takes it', () => {
	const P = (sim, id) => sim.peer(id).kit.impls.pickups;
	for (const [name, speed] of Object.entries(SPEEDS)) {
		it(`at ${name} speed, on every frame phase (the gem anywhere along the frame)`, () => {
			const step = speed * 60 * FRAME;
			let taken = 0;
			let phases = 0;
			for (let off = 0; off < step; off += step / 20) {
				phases++;
				const sim = createSim({ peers: ['a'] });
				P(sim, 'a').extra.register({ id: 'gem', radius: 0.25 });
				const gemZ = -3 - off;
				const at = (id) => (id === 'gem' ? [0, 0.3, gemZ] : null);
				// the frames: eye positions the walk ended at, and the move it took to get there
				let z = 0;
				let hit = false;
				for (let f = 0; f < 6 && !hit; f++) {
					const from = [0, 1.7, z];
					z -= step;
					hit = P(sim, 'a').extra.touchCheck([0, 1.7, z], at, undefined, [[from, [0, 1.7, z]]]).includes('gem');
				}
				if (hit) taken++;
			}
			expect(taken).toBe(phases);
		});
	}
	it('a teleport (no walk move) across the pickup does not take it; landing on it still does', () => {
		const sim = createSim({ peers: ['a'] });
		P(sim, 'a').extra.register({ id: 'gem', radius: 0.25 });
		const at = (id) => (id === 'gem' ? [0, 0.3, -3] : null);
		expect(P(sim, 'a').extra.touchCheck([0, 1.7, 0], at, undefined, [])).toEqual([]);
		expect(P(sim, 'a').extra.touchCheck([0, 1.7, -6], at, undefined, [])).toEqual([]);
		expect(P(sim, 'a').extra.touchCheck([0, 1.7, -3.1], at, undefined, [])).toEqual(['gem']);
	});
	it('the move is asked by its own player only, once until the answer lands (as before)', () => {
		const sim = createSim({ peers: ['a', 'b'] });
		for (const id of ['a', 'b']) P(sim, id).extra.register({ id: 'gem', radius: 0.25 });
		const at = (id) => (id === 'gem' ? [0, 0.3, -3] : null);
		const move = [[[0, 1.7, -1.5], [0, 1.7, -4.5]]];
		expect(P(sim, 'b').extra.touchCheck([0, 1.7, -4.5], at, undefined, move)).toEqual(['gem']);
		expect(P(sim, 'b').extra.touchCheck([0, 1.7, -4.5], at, undefined, move)).toEqual([]);
		sim.settle();
		expect(P(sim, 'a').extra.takenBy('gem')).toBe('b');
	});
});
