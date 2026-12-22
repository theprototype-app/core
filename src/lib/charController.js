import { writable, get } from 'svelte/store';
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { globalScene, globalCamera, isLocked } from '../stores/sceneStore';
import { sceneGravity, scenePhysicsGround, scenePhysicsState_ } from './scenePhysics';
import { dungeonData, slideMove } from './dungeonPlay';
import { kitPlayRules } from './kit/runtime.js'; // 34 R2: kit.rules' jump height
import { playerInteractionGroups } from './collisionGroups'; // 36 X5: a leaf
import { onGroundSlab, GROUND_THICK } from './sim/groundHoles.js'; // a leaf: the live ground's holes
import { kartStep, kartConfig } from './kartDrive.js'; // a leaf: the drive mode's arcade step

// 21-E6 — THE CHARACTER CONTROLLER, as data a graph can own.
//
// A LEAF on purpose: svelte stores + THREE + two store-only modules and the pure
// dungeonPlay raster, nothing else. Both PointerLockControls (a component) and
// flowRuntime import it STATICALLY, and flowRuntime sits inside history's import
// subtree — so anything this module reached statically would close the TDZ cycle that
// crashes the SSR prerender. physics and possess are therefore reached the way
// flowRuntime reaches them: a PRIMED DYNAMIC IMPORT (the moduleSDK precedent), and
// primed LAZILY here so a scene with no controller node never even loads rapier.
//
// THE PARITY CONTRACT, which is the whole point of the phase: `charControl` is NULL
// when no `charcontroller` node exists in any graph, and PointerLockControls then
// runs the code it has always run, untouched. Nothing in this file executes.
//
// GROUND RESOLUTION IS TIERED, and the tiering is the honest part of the design —
// full collision NEEDS a running simulation, because the world (and every collider in
// it) exists only while one runs:
//
//   1. 'rapier'  — a sim is RUNNING: a KinematicCharacterController with a capsule,
//                  resolving the XZ+Y step in ONE call so walls, slopes and steps all
//                  work and you can stand on a box. The capsule is NEVER a scene
//                  collider: it is created straight onto the world here, so it holds
//                  no colliderOwner entry, is invisible to physics.js's own body list,
//                  and can never enter GLTF sync (the scene-root / local rule).
//                  physics.js's sensor + impact paths look every handle up in
//                  colliderOwner and already skip an unknown one.
//   2. 'dungeon' — no world, but a dungeon module published its raster: the EXISTING
//                  walk (dungeonPlay.slideMove), so the dungeon contract is unchanged.
//   3. 'plane'   — no world, no raster: the scene's ground plane height as a flat
//                  floor (y = 0 when the ground is switched off). A light scene still
//                  walks and still lands; it just cannot walk into things.
//
// UNITS, which are deliberately not uniform. `speed` IS PointerLockControls' own
// `moveSpeed`: per-FRAME translate units, the number the scroll wheel has always
// adjusted, and the parity contract pins it there (0.1). 92-correct row 4: it is
// the distance of one 60 Hz frame, APPLIED PER SECOND in both modes (x 60 x real dt,
// realStep.js): 0.1 = 6 m/s at any frame rate, so an old scene keeps its feel at 60 Hz
// and a 120 Hz screen or a throttled tab covers the same ground. `jumpHeight`, `eyeHeight` and gravity are metres and seconds,
// because they describe the WORLD rather than the input.
//
// `eyeHeight` is the eye's height above the ground in WORLD metres (1.7 = a person).
// Note that `playSettings.eyeHeight` means something else — a LOCAL offset for a
// camera that lives in a group at y = 0.9, so its 0.8 default is that same 1.7 world
// eye. The walker converts through the rig's parent, so both stay correct.

/** the fly speed PointerLockControls has always shipped with */
export const DEFAULT_FLY_SPEED = 0.1;
/** the capsule's radius; also the dungeon raster's walk radius */
const CAPSULE_RADIUS = 0.3;
/** 78-int: the longest stretch of time one character-controller sweep covers; a longer frame is cut into parts */
const KCC_MAX_DT = 1 / 30;

/**
 * @typedef {{mode: 'fly'|'walk', speed: number, jumpHeight: number, eyeHeight: number,
 *   gravity: boolean, sourceNodeId: string, drive?: {topSpeed: number, accel: number, turnRate: number} | null, view?: import('./playViewSettings.js').PlayView | null}} CharControl
 */

/** The declared controller, or NULL for "no controller node exists" — which is the
 * built-in behaviour, byte-identical.
 * @type {import('svelte/store').Writable<CharControl | null>} */
export const charControl = writable(null);

/** The live movement speed OVERRIDE. NULL = PointerLockControls keeps its own local
 * `moveSpeed`, exactly as before. A number is written by the `movespeed` node's `set`
 * input and, while a controller is active, by the scroll wheel — so scroll STILL
 * adjusts speed, just through a store the graph can read and write.
 * @type {import('svelte/store').Writable<number | null>} */
export const playMoveSpeed = writable(null);

/** The walker's own state, published for the suite (and anything that wants to draw
 * it): vertical velocity, whether we stand on something, the resolved floor and WHICH
 * tier answered.
 * @type {import('svelte/store').Writable<{vy: number, grounded: boolean, ground: number, source: 'rapier'|'dungeon'|'plane'|'wait'|'held'|'none'}>} */
export const walkerState = writable({ vy: 0, grounded: false, ground: 0, source: 'none' });

let vy = 0;
let grounded = false;
/** 78-int u1: the ground plane's height on the walker's last frame (null = no frame yet) @type {number|null} */
let lastFloor = null;
/** is the jump key physically down? A browser REPEATS keydown while a key is held, so
 * the edge has to be tracked here rather than trusted from the event. */
let jumpHeld = false;
/** an unconsumed jump edge, spent only when we are actually on the ground */
let jumpRequested = false;
/** 35-sky-obby: a carry the NEXT walk step adds — a moving platform under the feet (the
 * kinematic character controller does not inherit a platform's motion, so a player standing
 * still on a slider was left behind). One frame's worth; consumed by resolveWalk. Additive: with
 * no caller nothing changes. */
let carryX = 0;
let carryZ = 0;

/** 78-int: WAIT FOR THE WORLD. Play starts the simulation a few frames AFTER the walker's first step (sim-on-play
 * resolves through dynamic imports), and a new world's colliders are not in its scene queries until it has stepped.
 * At 8 fps one frame of gravity in that gap dropped the walker 10 cm, from its spawn INTO the 0.4 m platform it
 * stood over; the character controller never resolves what it starts inside, so it fell on through to -14 cm in the
 * ground slab. Play entry sets 'unknown'; sim-on-play answers 'coming' (a world is being built: hold until it has
 * stepped) or 'none' (walk now). Both holds are capped, so a refused start can never freeze a player. */
/** @type {'none'|'unknown'|'coming'} */
let worldPlan = 'none';
let worldPlanAt = 0;
// sim-on-play ALWAYS answers (none / coming, its catch says none), and a start that is refused or fails answers
// none when it settles, so the caps are only a net for a promise that never settles. Not shorter: on a slow device
// its imports took 0.5-1.4 s, and an early release fell straight into the platform. mac-walls-load-hold: under load
// the world itself took 5-20 s to build (a busy dev box; the Deck: over 10 s), and a 3 s cap let the player walk
// out of the level through walls that did not exist yet.
const WORLD_UNKNOWN_MS = 30000;
const WORLD_COMING_MS = 30000;
/**
 * mac-play-stop-walls: THE WORLD STOPPED UNDER THE PLAYER. A level's walls exist only while a simulation runs on
 * this peer, so when the APP stops it during Play (too slow, a step that threw), the walker, the built-in flier and
 * the VR walker would walk through every wall. Instead they are HELD: no step at all (look still works, and a VR
 * view does not snap), and physics' Resume toast says why. Resume (the world restarting) or leaving Play frees
 * them. A stop the person chose is never a hold. LOCAL: each peer holds only its own player.
 * @type {import('svelte/store').Writable<{reason: string, at: number} | null>}
 */
export const worldHold = writable(null);
isLocked.subscribe((v) => {
	if (v === true) {
		worldPlan = 'unknown';
		worldPlanAt = Date.now();
	} else if (get(worldHold)) {
		worldHold.set(null); // leaving Play frees a held player
	}
});

/** Hold the player for a world the app stopped by itself. Only while Play runs. @param {string} reason
 * @returns {boolean} whether a hold began */
export function holdWalker(reason) {
	if (get(isLocked) !== true) return false;
	worldHold.set({ reason: String(reason || 'stopped'), at: Date.now() });
	vy = 0;
	carryX = 0;
	carryZ = 0;
	return true;
}
/** Free a held player. `worldComing` = a new world is starting (Resume): wait for its first step before walking
 * into it, as at Play entry (WORLD_COMING_MS cap). @param {boolean=} worldComing */
export function releaseWalker(worldComing) {
	if (!get(worldHold)) return;
	worldHold.set(null);
	if (worldComing) {
		worldPlan = 'coming';
		worldPlanAt = Date.now();
	}
}
/** sim-on-play's verdict at Play entry (playMode.maybeSimOnPlay). @param {'coming'|'none'} plan */
export function expectWorld(plan) {
	worldPlan = plan === 'coming' ? 'coming' : 'none';
	worldPlanAt = Date.now();
}
/** is the walker holding still for a world that is about to exist? @param {any} rt */
function waitingForWorld(rt) {
	if (worldPlan === 'none') return false;
	if (rt && (rt.steps ?? 1) > 0) {
		worldPlan = 'none';
		return false;
	}
	const waited = Date.now() - worldPlanAt;
	if (waited < (worldPlan === 'coming' ? WORLD_COMING_MS : WORLD_UNKNOWN_MS)) return true;
	worldPlan = 'none';
	return false;
}
/** @param {number} dx @param {number} dz world metres this frame */
export function addWalkCarry(dx, dz) {
	if (Number.isFinite(dx) && Number.isFinite(dz) && Math.abs(dx) < 1 && Math.abs(dz) < 1) {
		carryX += dx;
		carryZ += dz;
	}
}

// ---- the speed override -----------------------------------------------------

/** @param {number | null} value */
export function setPlayMoveSpeed(value) {
	if (value === null) {
		if (get(playMoveSpeed) !== null) playMoveSpeed.set(null);
		return;
	}
	const next = Math.max(0.001, Math.min(100, Number(value) || 0));
	if (get(playMoveSpeed) !== next) playMoveSpeed.set(next);
}

/** The effective movement speed: the live override, else the controller's own param,
 * else the caller's built-in default. ONE precedence, shared by the runtime readout
 * and PointerLockControls, so the number on the card is the number that moves you.
 * @param {number} builtin @returns {number} */
export function effectiveSpeed(builtin) {
	const override = get(playMoveSpeed);
	if (override !== null) return override;
	return get(charControl)?.speed ?? builtin;
}

// ---- 78 F10: the local player's body ------------------------------------------

/** a standing person's eye above the feet when no controller says otherwise (playInteract's) */
export const PLAYER_EYE_HEIGHT = 1.7;
/** the player's body radius — the walker's capsule, and what a sensor feels */
export const PLAYER_RADIUS = CAPSULE_RADIUS;
const _eyeOut = new THREE.Vector3();

/**
 * THIS peer's player as a body: the eye (the play camera, world space), the height of its feet
 * (the controller's eye height under it, else a standing person's) and its radius. What a
 * sensor, a Proximity "to: player" and a touch pickup all measure against. Null with no camera.
 * @returns {{eye: {x: number, y: number, z: number}, feetY: number, radius: number} | null}
 */
export function localPlayerBody() {
	/** @type {any} */
	const camera = get(globalCamera);
	if (!camera?.getWorldPosition) return null;
	camera.getWorldPosition(_eyeOut);
	const h = Number(get(charControl)?.eyeHeight);
	const eyeHeight = Number.isFinite(h) && h > 0 ? h : PLAYER_EYE_HEIGHT;
	return { eye: { x: _eyeOut.x, y: _eyeOut.y, z: _eyeOut.z }, feetY: _eyeOut.y - eyeHeight, radius: PLAYER_RADIUS };
}

// ---- the declaration --------------------------------------------------------

/**
 * Install (or clear) the declared controller. Writes ONLY on a real change — the
 * hudRuntime on-change rule: this store is read every frame by a threlte task and
 * subscribed by a component, so a per-tick write would be 60 notifications a second
 * for a value that did not move.
 *
 * Editing the node's `speed` CLEARS the live override, because the author has just
 * said what they want; without that, one scroll would pin the speed for ever and the
 * param would look broken.
 * @param {CharControl | null} next
 */
export function setCharControl(next) {
	const current = get(charControl);
	if (!next) {
		if (current) {
			charControl.set(null);
			setPlayMoveSpeed(null);
			resetWalker();
		}
		return;
	}
	if (
		current &&
		current.mode === next.mode &&
		current.speed === next.speed &&
		current.jumpHeight === next.jumpHeight &&
		current.eyeHeight === next.eyeHeight &&
		current.gravity === next.gravity &&
		current.sourceNodeId === next.sourceNodeId &&
		// drive mode (the kart): a walker that steers; absent on both = on foot, as before
		JSON.stringify(current.drive ?? null) === JSON.stringify(next.drive ?? null) &&
		// 92-input GC4: the play camera (third / side / top); absent on both = first person, as before
		JSON.stringify(/** @type {any} */ (current).view ?? null) === JSON.stringify(/** @type {any} */ (next).view ?? null)
	)
		return;
	// a changed authored speed wins over whatever the wheel left behind
	if (!current || current.speed !== next.speed) setPlayMoveSpeed(null);
	// switching mode restarts the walker rather than inheriting a fall
	if (current && current.mode !== next.mode) resetWalker();
	charControl.set(next);
}

// ---- jump -------------------------------------------------------------------

/**
 * The jump key went down or up. Edge-triggered HERE rather than at the call site,
 * because keydown REPEATS while a key is held: a held Space produces exactly ONE
 * request, and landing with the key still down produces none (no bunny-hopping).
 * The release is deliberately NOT gated on anything — the push-to-talk lesson: a mode
 * switch or a modifier mid-hold must never strand the flag down.
 * @param {boolean} down
 */
export function setJumpRequested(down = true) {
	if (!down) {
		jumpHeld = false;
		return;
	}
	if (jumpHeld) return;
	jumpHeld = true;
	jumpRequested = true;
}

// ---- input -> a horizontal step ---------------------------------------------

const _worldPos = new THREE.Vector3();
const _target = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

/**
 * The wanted horizontal step, camera-relative but FLATTENED: walking is on the XZ
 * plane, so looking up must not slow you down and looking down must not sink you.
 * Derived from the rig's YAW only — projecting the forward vector and normalising it
 * divides by ~0 when you look straight down.
 * @param {any} rig the camera object PointerLockControls drives
 * @param {{forward: number, backward: number, left: number, right: number}} moveState
 * @param {number} speed per-frame units (see the UNITS note at the top)
 * @param {number} dt seconds
 * @returns {{dx: number, dz: number}}
 */
export function walkStep(rig, moveState, speed, dt) {
	const drive = (moveState?.forward ? 1 : 0) - (moveState?.backward ? 1 : 0);
	const strafe = (moveState?.right ? 1 : 0) - (moveState?.left ? 1 : 0);
	if ((!drive && !strafe) || !rig) return { dx: 0, dz: 0 };
	// frame-rate independent, and identical to the fly path at 60fps
	const step = speed * Math.max(0, Math.min(dt, 0.1)) * 60;
	rig.getWorldQuaternion(_quat);
	_euler.setFromQuaternion(_quat);
	const yaw = _euler.y;
	// forward = -Z of the yaw, right = +X of it (three's translateZ/translateX signs)
	let dx = -Math.sin(yaw) * drive + Math.cos(yaw) * strafe;
	let dz = -Math.cos(yaw) * drive - Math.sin(yaw) * strafe;
	// a diagonal must not be faster than a straight line
	const len = Math.hypot(dx, dz);
	if (len > 1e-6) {
		dx = (dx / len) * step;
		dz = (dz / len) * step;
	}
	return { dx, dz };
}

// ---- tier 1: the rapier capsule ---------------------------------------------

/** @type {any} */ let physicsRef = null;
let physicsPrimed = false;
/** @type {any} */ let capsule = null;
/** @type {any} */ let controller = null;
/** @type {any} */ let capsuleWorld = null;
/** the controller's query filter: sensors are pass-through (RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
 * set when the capsule is built — the flag lives on the lazily loaded RAPIER module)
 * @type {number | undefined} */
let sensorsExcluded = undefined;
/** 197-walker-hidden: which colliders are there for the player (physics' `solid` of the world the capsule is in: a
 * hidden or deleted object's collider is not; sim/playerSolid.js). Undefined = every collider (the query world holds
 * no hidden object at all). Set with the capsule, every frame. @type {((collider: any) => boolean) | undefined} */
let solid = undefined;
let capsuleKey = '';

/** The live world + rapier module, or null when no simulation is running. Primed
 * LAZILY so the parity path never pulls physics in at all. @returns {any} */
function physicsRuntime() {
	if (!physicsPrimed) {
		physicsPrimed = true;
		import('./physics')
			.then((m) => (physicsRef = m))
			.catch(() => {});
	}
	try {
		// mac-play-walls-guest: the world THIS player collides with — the stepping world, or on a peer that does not
		// step (a guest while the host simulates) its own query world of the level's colliders
		return (physicsRef?.playerWorldRuntime ?? physicsRef?.physicsRuntime)?.() ?? null;
	} catch {
		return null;
	}
}

/** Drop the capsule + controller. Every call is guarded: the world they belong to may
 * already have been freed by stopSimulation. */
function dropCapsule() {
	try {
		if (capsuleWorld && capsule) capsuleWorld.removeCollider(capsule, false);
	} catch {}
	try {
		if (capsuleWorld && controller) capsuleWorld.removeCharacterController(controller);
	} catch {}
	capsule = null;
	controller = null;
	capsuleWorld = null;
	capsuleKey = '';
}

/**
 * The capsule for this eye height in THIS world, built on demand. A new simulation is
 * a NEW world object, so world IDENTITY is what invalidates it — not a flag somebody
 * has to remember to clear.
 * @param {any} rt @param {number} eyeHeight @returns {any}
 */
function ensureCapsule(rt, eyeHeight) {
	if (!rt) {
		if (capsule) dropCapsule();
		return null;
	}
	const world = rt.world;
	const RAPIER = rt.RAPIER;
	if (!world || !RAPIER) return null;
	if (capsuleWorld && world !== capsuleWorld) dropCapsule();
	solid = typeof rt.solid === 'function' ? rt.solid : undefined; // 197-walker-hidden
	// total capsule height = 2*half + 2*radius, so it spans feet -> eye
	const half = Math.max(0.05, eyeHeight / 2 - CAPSULE_RADIUS);
	const key = CAPSULE_RADIUS + '|' + half.toFixed(3);
	if (capsule && key !== capsuleKey) dropCapsule();
	if (!capsule) {
		try {
			// a QUERY shape for the controller, never an obstacle: a collider with no body is
			// FIXED, and teleported with the camera every frame it depenetrated whatever it
			// was moved into (30b-integrate: desktop Play + a sim flung a crate 8 m before the
			// first knock) and stood as an invisible pillar where the player last was. Solver
			// groups 0 = no contact forces with anything; computeColliderMovement still sweeps it.
			// 36 X5: the capsule is IN the Player group, so a ghost wall (one whose
			// "collides with" leaves Player out) is passed through by the sweep below
			capsule = world.createCollider(
				RAPIER.ColliderDesc.capsule(half, CAPSULE_RADIUS)
					.setSolverGroups(0)
					.setCollisionGroups(playerInteractionGroups())
			);
			controller = world.createCharacterController(0.02);
			controller.enableAutostep?.(0.3, 0.2, true);
			controller.enableSnapToGround?.(SNAP_TO_GROUND);
			controller.setMaxSlopeClimbAngle?.((50 * Math.PI) / 180);
			controller.setMinSlopeSlideAngle?.((40 * Math.PI) / 180);
			capsuleWorld = world;
			capsuleKey = key;
			sensorsExcluded = RAPIER.QueryFilterFlags?.EXCLUDE_SENSORS;
		} catch (error) {
			console.log('character capsule failed', error);
			dropCapsule();
			return null;
		}
	}
	return { world, half };
}

/** rapier's step-down snap (m): a walker going down a slope or a stair stays on it */
const SNAP_TO_GROUND = 0.3;
/** how far below a surface a snapped move may end before it counts as gone through it (the controller rests 2 cm above one) */
const SNAP_SLOP = 0.002;
/** the gap the character controller keeps to a surface (createCharacterController(0.02)) */
const SKIN = 0.02;
/**
 * mac-walk-sweep: the height of the surface straight under (x, z), searched from just above `feet` down `drop` m, or
 * null. Rapier's capsule shape cast misreads the 1000 m ground slab (GROUND_HALF 500): measured with the app's own
 * slab, a 0.3 m downward capsule cast from 2.4 cm above it lands on its top 42 of 51 times. A RAY is exact against a
 * cuboid of any size, so it is the judge of where a move may end.
 * @param {any} world @param {any} RAPIER @param {number} x @param {number} feet @param {number} z @param {number} drop
 * @returns {number | null}
 */
function surfaceUnder(world, RAPIER, x, feet, z, drop) {
	under.collider = null;
	under.ny = 1;
	under.inside = false;
	try {
		const up = 0.05;
		// mac-walker-upkick-2: the SAME ray, with the hit's normal and collider for the up-kick cap (castRay's cost + a normal)
		const hit = world.castRayAndGetNormal(new RAPIER.Ray({ x, y: feet + up, z }, { x: 0, y: -1, z: 0 }), up + drop + SKIN, true, sensorsExcluded, playerInteractionGroups(), capsule, undefined, solid);
		if (!hit) return null;
		under.collider = hit.collider;
		under.ny = Number(hit.normal?.y ?? 1);
		under.inside = hit.timeOfImpact <= 1e-6; // the ray started inside it: its top is higher than the ray can see
		return feet + up - hit.timeOfImpact;
	} catch {
		return null;
	}
}
/**
 * mac-walker-upkick-2: did the controller's last move touch something ABOVE the feet (`feet` + CAP_TOUCH)? That is an
 * AUTOSTEP: during one the capsule's centre is still over the low floor (its round bottom rests on the step's edge,
 * up to a radius ahead), so the ray under the end reads the low floor and the cap alone would undo the step (measured:
 * the walker stopped at a 0.25 m step's face at 60, 30 and 8 fps). A kick touches only the floor under it (measured on
 * the slab and 50-1000 m box floors: every contact at or below the feet). Reads the move's own contacts: no query.
 * @param {any} controller @param {number} feet
 */
function touchedAbove(controller, feet) {
	const n = controller.numComputedCollisions?.() ?? 0;
	for (let i = 0; i < n; i++) if ((controller.computedCollision(i)?.witness1?.y ?? -Infinity) > feet + CAP_TOUCH) return true;
	return false;
}
/** how far above the feet a contact must be to count as an obstacle the move climbed (a step's edge: measured 23 cm) */
const CAP_TOUCH = 0.005;
/** what surfaceUnder's last hit was: the collider, its normal's y, whether the ray started inside it */
const under = { collider: /** @type {any} */ (null), ny: 1, inside: false };

/**
 * mac-walker-upkick-2 — A MOVE ASKED LEVEL OR DOWN DOES NOT RISE OVER A FLOOR THAT DID NOT RISE. Rapier's character
 * controller kicks the capsule UP now and then on a large cuboid floor (the 1000 m ground slab, and a user Box floor
 * from ~50 m: measured 3-12 cm in one move, at every frame rate, standing on a plain flat floor; trimesh floors do
 * not). Such a move ends at most where the walker rests on the ground under its END: max(the feet before, that
 * ground + the capsule's gap to it). Walking up a ramp or an autostep onto a step stays legal: the ground under the
 * end is higher (or the ray starts inside the step). How far under the feet walk-sweep's ray looks for that ground
 * once a move rose: the controller's own step-down reach.
 */
const CAP_REACH = SNAP_TO_GROUND;
/** a rise smaller than this is not a kick (the controller's 1e-4 m nudges, float noise) */
const CAP_EPS = 1e-4;
/** how far over its rest a move may end before the cap acts: the controller's own mm-scale settling (thousands of
 * moves a minute on any floor, trimesh included) is left alone; a kick is 3-12 cm */
const CAP_SLACK = 0.005;
/** a slope steeper than the controller climbs is not ground to rest on (its normal's y floor) */
const CAP_MIN_NY = Math.cos((50 * Math.PI) / 180);
/** debug view: moves capped, the most taken off one (m), and each exemption that left a rise alone */
const upkick = { capped: 0, largest: 0, noGround: 0, stepUp: 0, moving: 0, water: 0, pushed: 0 };
/** @type {((x: number, y: number, z: number) => boolean) | null} is a point in water? (physics.js answers: the walker
 * stays a leaf) */
let inWaterAt = null;
/** physics.js: how the walker asks whether its feet are in water @param {((x: number, y: number, z: number) => boolean) | null} fn */
export function setWalkerWaterTest(fn) {
	inWaterAt = typeof fn === 'function' ? fn : null;
}

/**
 * The up-kick cap's rule (pure; exported for the unit test). A move asked level or down (`wantY <= 0`: no jump, no
 * upward ask) whose result rose ends at most where the capsule rests on the ground under its end: `ground` + the
 * capsule's gap to a surface of normal y `ny` ((r + skin) / ny - r: SKIN on a flat floor, more on a slope, where
 * the round bottom touches up-hill of the point under its centre). NO cap: when the ray found nothing (`ground`
 * null), started inside something or the move touched an edge above the feet (a step up: touchedAbove), hit a body
 * that moves (dynamic or kinematic: a platform, an
 * elevator carries the walker up), or the walker is in water or being pushed (`exempt`).
 * @param {number} feet the feet before the move @param {number} rise the move's result (m, + = up) @param {number} wantY
 * @param {number | null} ground @param {number} ny @param {string | null | (() => string | null)} exempt why the cap
 *   stays off, or null; a function is asked only when the cap would act (its lookups cost nothing on an ordinary move)
 * @returns {{rise: number, why: 'capped'|'noGround'|'stepUp'|'moving'|'water'|'pushed'|null, onGround?: boolean}}
 */
export function capRise(feet, rise, wantY, ground, ny, exempt) {
	if (!(wantY <= 0) || !(rise > CAP_EPS)) return { rise, why: null };
	if (ground === null) return { rise, why: 'noGround' };
	const onFloor = ground + (CAPSULE_RADIUS + SKIN) / Math.max(CAP_MIN_NY, Math.min(1, ny)) - CAPSULE_RADIUS;
	const rest = Math.max(feet, onFloor);
	if (feet + rise <= rest + CAP_SLACK) return { rise, why: null };
	const why = typeof exempt === 'function' ? exempt() : exempt;
	if (why) return { rise, why: /** @type {any} */ (why) };
	// on the ground when the rest under the end is where it stops (not a walker in the air above it, held at its feet)
	return { rise: rest - feet, why: 'capped', onGround: rest <= onFloor + CAP_SLACK };
}

/** mac-sun-creep: the most a walker that STARTS inside something is lifted out of it at once (the autostep height:
 * anything taller is a wall, left to the controller) */
export const START_LIFT = 0.3;
/** a grounded step that got less than this share of the way it was asked is tried again on the level (sweepStep) */
const STALL_SHARE = 0.8;
/** how far the capsule must be from where it was left for a frame to count as a START (a spawn, a respawn, a new capsule) */
const START_JUMP = 0.25;
const _noTurn = { x: 0, y: 0, z: 0, w: 1 };
/** debug view (charControllerDebug): starts checked, starts lifted, the last lift (m) */
const startLifts = { checks: 0, lifted: 0, last: 0 };
const _down = { x: 0, y: -1, z: 0 };

// walker-feet-above-ground — THE FEET THE PLAYER SEES STAND ON THE GROUND. Rapier's character controller rests the
// capsule a skin (SKIN, 2 cm) over a flat floor, and on a slope its round bottom touches up-hill of the point under
// its centre, so the capsule's lowest point floats (r + skin) / ny - r over the ground there: 7 cm on 30 degrees, 12 cm
// on 40; down a stair it rests on the edge above the tread the centre is over. The camera, the feet on the wire and
// the third-person body all read eye - eyeHeight, so the walker's character stood that far over the ground. The
// physics keeps its capsule exactly where it was; only what the walker HANDS BACK (the eye, `feet`) stands lower by
// the gap between the capsule and the ground straight under its centre, eased so a stair edge does not jolt the
// view. The next frame adds the same gap back to the feet it is given, so the capsule never moves for it.
/** the largest capsule-to-ground gap the walker presents as standing on the ground (m): a 50 degree slope's 0.2 m and
 * a stair's edge; more than this is air */
export const REST_GAP_MAX = 0.25;
/** how fast the presented gap follows the measured one (1/s): ~50 ms, a stair edge eases, standing still is exact */
const REST_GAP_RATE = 20;
/** the presented gap now (m, >= 0): eye and feet handed back stand this far under the capsule's bottom */
let restGap = 0;
/** where the walker last handed the feet back (world), to tell its own next frame from a teleport @type {number[] | null} */
let restGapAt = null;

/**
 * walker-feet-above-ground: the gap the walker should present (pure; exported for the unit test). Grounded and the
 * ground straight under the capsule's centre found within REST_GAP_MAX under its bottom = that gap; else 0 (in the
 * air, over nothing, a capsule already at or under the ground).
 * @param {number} feet the capsule's bottom (m) @param {number | null} ground the surface under its centre @param {boolean} onGround
 * @returns {number}
 */
export function restGapTarget(feet, ground, onGround) {
	if (!onGround || ground === null || !Number.isFinite(ground)) return 0;
	const gap = feet - ground;
	return gap > 0 && gap <= REST_GAP_MAX ? gap : 0;
}

/**
 * walker-feet-above-ground: one frame of the presented gap following its target (pure). Eases at REST_GAP_RATE;
 * within 1 mm it lands on the target.
 * @param {number} gap @param {number} target @param {number} dt seconds @returns {number}
 */
export function easeRestGap(gap, target, dt) {
	const next = gap + (target - gap) * (1 - Math.exp(-REST_GAP_RATE * Math.max(0, dt)));
	return Math.abs(next - target) < 1e-3 ? target : next;
}

/**
 * mac-sun-creep — A WALKER THAT STARTS INSIDE A FLOOR STANDS ON IT AT ONCE. rapier's character controller does climb
 * out of a collider it starts inside, but only by its normal nudge (1e-4 m) per sweep: the Tavern spawn has the feet at
 * 0.30 m on a curb whose collider top is 0.35 m, so the walker (and the Play camera) rose 0.1 mm a frame for 11 s.
 * Here a capsule that overlaps something solid is cast DOWN from START_LIFT above itself; when that start is clear,
 * the lift is where the cast lands (`offset` short of contact, as the controller keeps it). Exported for the unit test.
 * @param {any} world @param {any} collider the walker's capsule (excluded from its own query)
 * @param {{x: number, y: number, z: number}} centre where the capsule's centre starts
 * @param {number} offset the controller's skin @param {number} [flags] @param {number} [groups]
 * @param {(collider: any) => boolean} [solid] 197-walker-hidden: which colliders are there for the player
 * @returns {number} how far to lift the feet (0 = nothing to climb out of, or a wall)
 */
export function startLift(world, collider, centre, offset, flags, groups, solid) {
	const shape = collider.shape;
	if (!world.intersectionWithShape(centre, _noTurn, shape, flags, groups, collider, undefined, solid)) return 0;
	// a hair over START_LIFT: a start exactly that deep has its top touching, which rapier 0.21 calls an overlap
	const reach = START_LIFT + 1e-3;
	const from = { x: centre.x, y: centre.y + reach, z: centre.z };
	if (world.intersectionWithShape(from, _noTurn, shape, flags, groups, collider, undefined, solid)) return 0;
	const hit = world.castShape(from, _noTurn, _down, shape, offset, reach, false, flags, groups, collider, undefined, solid);
	return hit ? Math.min(START_LIFT, Math.max(0, reach - hit.time_of_impact)) : 0;
}

/**
 * One step of the walker's sweep: rapier's controller, asked again on the level when it stalls. Since rapier 0.20 a
 * step over flat ground sometimes stops where it touches the ground under it (up to 1 step in 4 on the app's 1000 m
 * slab, so the walk was a third slower). The level step has no ground to stop at; it is taken only when it gets
 * further, so a real wall still holds. Exported for the unit tests.
 * @param {any} controller @param {any} capsule @param {{x: number, y: number, z: number}} want
 * @param {number} [flags] @param {number} [groups] @param {(collider: any) => boolean} [solid]
 * @returns {{moved: {x: number, y: number, z: number}, grounded: boolean}}
 */
export function sweepStep(controller, capsule, want, flags, groups, solid) {
	const take = (/** @type {{x: number, y: number, z: number}} */ d) => {
		controller.computeColliderMovement(capsule, d, flags, groups, solid);
		const m = controller.computedMovement();
		return { moved: { x: m.x, y: m.y, z: m.z }, grounded: !!controller.computedGrounded() };
	};
	const first = take(want);
	const asked = Math.hypot(want.x, want.z);
	const went = Math.hypot(first.moved.x, first.moved.z);
	if (!(want.y < 0) || !first.grounded || went >= asked * STALL_SHARE) return first;
	const level = take({ x: want.x, y: 0, z: want.z });
	if (Math.hypot(level.moved.x, level.moved.z) > went + 1e-4) return { moved: level.moved, grounded: true };
	return take(want); // the controller's own answers (collisions, grounded) are the first move's again
}

// ---- tiers 2 and 3: the floor without a world -------------------------------

/** The scene's flat floor: the ground plane's height, or 0 when it is switched off. A
 * walker that can fall for ever is not a feature. @returns {number} */
function floorHeight() {
	const ground = get(scenePhysicsGround);
	return ground?.enabled ? Number(ground.height ?? 0) || 0 : 0;
}

// ---- the walker -------------------------------------------------------------

/**
 * One frame of the walker: gravity, jump, and whichever ground tier can answer. OWNS
 * Y. The caller owns the horizontal INTENT (`desired`), because that part belongs to
 * the input; here it is only resolved against the world.
 * @param {any} rig the camera object PointerLockControls drives
 * @param {CharControl} settings
 * @param {number} dt seconds
 * @param {{dx: number, dz: number}} desired the wanted horizontal step, world units
 * @returns {{grounded: boolean, vy: number, source: string}}
 */
export function tickWalker(rig, settings, dt, desired) {
	if (!rig) return { grounded, vy, source: 'none' };
	const eyeHeight = Math.max(0.1, Number(settings?.eyeHeight ?? 1.7) || 1.7);
	rig.getWorldPosition(_worldPos);
	const moved = resolveWalk(
		{ x: _worldPos.x, y: _worldPos.y - eyeHeight, z: _worldPos.z },
		eyeHeight,
		dt,
		desired,
		// 34 R2: a kit.rules jump height (session-wide) overrides the controller node's
		{ gravity: settings?.gravity !== false, jumpHeight: kitPlayRules().jump ?? settings?.jumpHeight }
	);
	// write back through the rig's PARENT: the camera lives in a group at y = 0.9, so a
	// world target has to be converted rather than assigned
	_target.set(_worldPos.x + moved.dx, moved.feet + eyeHeight, _worldPos.z + moved.dz);
	if (rig.parent) rig.parent.worldToLocal(_target);
	rig.position.copy(_target);
	return { grounded: moved.grounded, vy: moved.vy, source: moved.source };
}

/** The kart's speed along its facing, m/s (drive mode). Local, like the walker's fall speed. */
let kartSpeed = 0;
/** @returns {number} the kart's speed now, m/s (0 on foot) */
export function kartSpeedNow() {
	return kartSpeed;
}
/** A respawn or a teleport stops the kart. */
export function stopKart() {
	kartSpeed = 0;
}

/**
 * One FRAME of drive mode (the kart): the walker's own frame, with the horizontal intent coming from a speed the
 * gas builds and a facing the steering turns. Ground following, gravity, walls and falls stay the walker's
 * (tickWalker), cut into <= 0.1 s parts like walkFrame. A wall that eats most of a part's move halves the speed.
 * @param {any} rig @param {CharControl} ctrl
 * @param {{gas: number, steer: number}} input each -1..1
 * @param {number} realDt seconds
 * @returns {number} the speed after the frame, m/s
 */
export function driveFrame(rig, ctrl, input, realDt) {
	if (!rig) return kartSpeed;
	const cfg = kartConfig(ctrl?.drive);
	// a respawn or a teleport since the last frame (the rig is not where the kart left it): start from a stop
	rig.getWorldPosition(_kartFrom);
	if (kartSpeed && _kartFrom.distanceTo(_kartTo) > 3) kartSpeed = 0;
	const parts = Math.max(1, Math.ceil(realDt / 0.1 - 1e-6));
	for (let i = 0; i < parts; i++) {
		const dt = realDt / parts;
		const k = kartStep(kartSpeed, input, cfg, dt);
		kartSpeed = k.speed;
		if (k.turn) {
			_euler.setFromQuaternion(rig.quaternion);
			_euler.y -= k.turn;
			rig.quaternion.setFromEuler(_euler);
		}
		rig.getWorldQuaternion(_quat);
		_euler.setFromQuaternion(_quat);
		const yaw = _euler.y;
		rig.getWorldPosition(_kartFrom);
		tickWalker(rig, ctrl, dt, { dx: -Math.sin(yaw) * k.dist, dz: -Math.cos(yaw) * k.dist });
		rig.getWorldPosition(_kartTo);
		const went = Math.hypot(_kartTo.x - _kartFrom.x, _kartTo.z - _kartFrom.z);
		if (Math.abs(k.dist) > 1e-3 && went < Math.abs(k.dist) * 0.5) kartSpeed *= 0.5;
	}
	return kartSpeed;
}
const _kartFrom = new THREE.Vector3();
const _kartTo = new THREE.Vector3();

/**
 * One FRAME of the desktop walk (PointerLockControls' walk mode): 92-correct row 4's rule — a long frame (a
 * throttled tab, a busy phone) is cut into <= 0.1 s parts, each the step the walker always took, so the distance
 * is per second at any frame rate, and each part's move is swept by the tier that answers it (the rapier capsule
 * in KCC_MAX_DT sweeps, the dungeon raster in slideMove's sub-steps). A 60 Hz frame is one part, as before.
 * @param {any} rig @param {CharControl} ctrl
 * @param {{forward: number, backward: number, left: number, right: number}} input
 * @param {number} speed per-frame units @param {number} realDt seconds (already capped, realStep.js)
 * @returns {number} the parts the frame was cut into
 */
export function walkFrame(rig, ctrl, input, speed, realDt) {
	const parts = Math.max(1, Math.ceil(realDt / 0.1 - 1e-6));
	for (let i = 0; i < parts; i++) tickWalker(rig, ctrl, realDt / parts, walkStep(rig, input, speed, realDt / parts));
	return parts;
}

/**
 * 30b P3: THE WALKER'S RESOLUTION, without a rig — so the VR walker (which moves the
 * XR reference space, not a camera parent) resolves against exactly the same tiers.
 * `feetPos` is the feet in WORLD space; the capsule spans feet -> feet + `height`.
 * Returns the resolved world step and the new feet height. Owns the module's vertical
 * state (vy / grounded / the jump edge): desktop play and a VR session never walk at once.
 *
 * 30b (asked by the dungeon lane): the dungeon RASTER now also clamps the rapier tier.
 * A Kit dungeon's walls are module InstancedMeshes, never rapier colliders, so with a
 * simulation running the capsule found nothing to stop it and walked through every wall.
 * @param {{x: number, y: number, z: number}} feetPos
 * @param {number} height eye/capsule height in metres
 * @param {number} dt seconds
 * @param {{dx: number, dz: number, dy?: number}} desired the wanted step, world units
 *   (`dy` only without gravity — a flier's vertical intent)
 * @param {{gravity?: boolean, jumpHeight?: number}} [opts]
 * @returns {{dx: number, dy: number, dz: number, feet: number, grounded: boolean, vy: number, source: 'rapier'|'dungeon'|'plane'|'wait'|'held'}}
 */
export function resolveWalk(feetPos, height, dt, desired, opts = {}) {
	const step = Math.max(0, Math.min(dt, 0.1)); // a tab that was backgrounded
	const eyeHeight = Math.max(0.1, Number(height) || 1.7);
	const useGravity = opts.gravity !== false;
	const g = Math.abs(Number(get(sceneGravity)) || 9.81);
	// walker-feet-above-ground: the feet handed in are the PRESENTED feet (last frame's capsule bottom less its rest gap);
	// a teleport (a spawn, a respawn, Play here) starts from the feet it was given, with no gap
	if (restGapAt && Math.hypot(restGapAt[0] - feetPos.x, restGapAt[1] - feetPos.y, restGapAt[2] - feetPos.z) > START_JUMP) restGap = 0;
	const gapIn = restGap;
	_worldPos.set(feetPos.x, feetPos.y + gapIn + eyeHeight, feetPos.z);
	let feet = feetPos.y + gapIn;

	// mac-play-stop-walls: a world the app stopped holds the player — no step, nothing integrated
	if (get(worldHold)) {
		vy = 0;
		carryX = 0;
		carryZ = 0;
		const previous = get(walkerState);
		if (previous.source !== 'held' || Math.abs(previous.ground - feet) > 1e-4)
			walkerState.set({ vy: 0, grounded: previous.grounded, ground: feet, source: 'held' });
		return { dx: 0, dy: 0, dz: 0, feet: feet - gapIn, grounded: previous.grounded, vy: 0, source: 'held' };
	}

	if (waitingForWorld(physicsRuntime())) {
		// hold still: no gravity, no walk, nothing integrated (the world it would fall or walk into is not built yet)
		vy = 0;
		carryX = 0;
		carryZ = 0;
		const held = { vy: 0, grounded: false, ground: feet, source: /** @type {'wait'} */ ('wait') };
		const previous = get(walkerState);
		if (previous.source !== 'wait' || Math.abs(previous.ground - feet) > 1e-4) walkerState.set(held);
		return { dx: 0, dy: 0, dz: 0, feet: feet - gapIn, grounded: false, vy: 0, source: 'wait' };
	}

	// gravity + the jump edge. The jump is spent only while we are ON something, so a
	// press in mid-air is DROPPED rather than queued — a queued one fires on landing,
	// which reads as an unrequested second jump.
	if (useGravity) {
		if (jumpRequested && grounded) {
			jumpRequested = false;
			vy = Math.sqrt(2 * g * Math.max(0, Number(opts.jumpHeight ?? 0) || 0));
		}
		vy -= g * step;
	} else {
		vy = 0;
		jumpRequested = false;
	}

	/** @type {'rapier'|'dungeon'|'plane'} */
	let source = 'plane';
	let gapTarget = 0; // walker-feet-above-ground: the plane and dungeon tiers stand the feet ON their floor
	/** the capsule's gap to the ground measured this frame (m), null = none measured @type {number | null} */
	let gapNow = null;
	let dx = (desired?.dx ?? 0) + carryX;
	let dz = (desired?.dz ?? 0) + carryZ;
	const carried = carryX !== 0 || carryZ !== 0; // mac-walker-upkick-2: a platform carries (pushes) the walker this frame
	carryX = 0;
	carryZ = 0;
	let dy = useGravity ? vy * step : Number(desired?.dy ?? 0) || 0;

	// 78-int u1: THE GROUND CARRIES ITS STANDER. A ground-height change while a simulation runs rebuilds the
	// ground slab under a capsule that stood on the OLD top, and the character controller cannot climb out of a
	// slab it starts inside (measured: raised 0 -> 0.3 m, the walker stayed at 0.05 m). A walker standing on the
	// ground plane when its height changes moves with it; one in the air or on something else is untouched.
	const floorNow = floorHeight();
	let lift = 0;
	// 78-int v30: ...and a walker that STARTS under the enabled ground plane's top starts ON it. A controller that
	// appears after the floor was raised (the eye-height pin had no walker to carry) put its capsule inside the slab
	// and stayed there (avatar-feet 2.x: 0.3 m floor, feet at 0.04 m); the pin it replaces always stood on the floor
	const planeOn = !!get(scenePhysicsGround)?.enabled;
	if (lastFloor === null && planeOn && feet < floorNow - 1e-4) {
		lift = floorNow - feet;
		feet = floorNow;
	} else if (lastFloor !== null && floorNow !== lastFloor && grounded && Math.abs(feet - lastFloor) < 0.05) {
		lift = floorNow - feet;
		feet = floorNow;
	}
	lastFloor = floorNow;

	// 78-int: a world that has not stepped yet has an EMPTY scene query (its colliders reach the broad phase on the first
	// step), so sweeping it finds nothing and the walker falls through every floor: until it steps (a start that is slow,
	// or paused), walk on the plane tier as with no world at all
	const rtNow = physicsRuntime();
	const built = rtNow && (rtNow.steps ?? 1) > 0 ? ensureCapsule(rtNow, eyeHeight) : rtNow ? null : ensureCapsule(null, eyeHeight);
	if (built && capsule && controller) {
		try {
			// 78-int: THE MOVE IS SUBSTEPPED at <= KCC_MAX_DT. At 8 fps one frame is 0.1 s, so gravity alone asked
			// the capsule to fall ~10 cm (and a walk 0.3 m) in ONE sweep; the controller ended such a sweep inside the
			// platform or the ground slab, and it never resolves what it starts inside (measured at 8 fps: the walker
			// at -28.6 cm under a 0.4 m platform). Same total motion, same gravity: the frame is cut into equal parts,
			// each its own sweep from where the last one ended (vy integrated per part, zeroed on landing).
			const raster = dungeonData(get(globalScene));
			const parts = Math.max(1, Math.ceil(step / KCC_MAX_DT - 1e-6));
			const sub = step / parts;
			let vyPart = useGravity ? vy + g * step : 0; // the velocity before this frame's integration (a jump included)
			let x = _worldPos.x;
			let z = _worldPos.z;
			let fell = 0;
			// mac-sun-creep: a START (the capsule is not where it was left) inside a floor stands on it now
			const was = capsule.translation();
			if (Math.hypot(was.x - x, was.y - (feet + eyeHeight / 2), was.z - z) > START_JUMP) {
				const up = startLift(built.world, capsule, { x, y: feet + eyeHeight / 2, z }, controller.offset(), sensorsExcluded, playerInteractionGroups(), solid);
				feet += up;
				lift += up;
				startLifts.checks++;
				if (up > 0) {
					startLifts.lifted++;
					startLifts.last = up;
				}
			}
			for (let i = 0; i < parts; i++) {
				let pdy;
				if (useGravity) {
					vyPart -= g * sub;
					pdy = vyPart * sub;
				} else pdy = dy / parts;
				// the capsule's CENTRE sits half a body above the feet
				capsule.setTranslation({ x, y: feet + eyeHeight / 2, z });
				// 33-scenes: SENSORS are pass-through — a trigger volume, grass, flowers, a rug, a trim
				// a level marks so. Without the flag the sweep treated every one as a wall (measured: the
				// open front door of the Tavern held the walker at its threshold, a sensor trim there)
				const want = { x: dx / parts, y: pdy, z: dz / parts };
				let step = sweepStep(controller, capsule, want, sensorsExcluded, playerInteractionGroups(), solid);
				let moved = step.moved;
				let capGround = false; // mac-walker-upkick-2: a capped kick that ends resting on the ground under it
				// mac-walk-sweep: A MOVE MUST NOT END WITH THE FEET UNDER THE SURFACE BELOW THEM. Rapier's capsule cast
				// misreads the app's 1000 m ground slab (surfaceUnder), and the controller never resolves what it starts
				// inside: (1) stepping off a platform's edge, the capsule hangs on the corner a few cm over the plane and the
				// step-down SNAP took it the whole 0.3 m down into the 0.2 m slab (walker-step-off 2.2 / 5.2: -14 cm, at
				// every frame rate); a snapped move (down further than asked) that ends under the surface is taken again
				// without the snap. (2) the plain move sank the same way walking on the plane (4.2: 6-8 cm; 14 cm headless):
				// what is left under the surface is stood back on it, at the controller's own skin.
				// mac-walker-upkick-2: a move asked level or down that ROSE looks further down (CAP_REACH) for the ground
				// under its end, for the cap below: the same ray, longer (a rise used to look 7 cm, from 5 cm over the feet)
				const reach = (/** @type {{y: number}} */ m) => Math.max(0, -m.y, want.y <= 0 && m.y > CAP_EPS ? CAP_REACH : 0);
				let below = surfaceUnder(built.world, rtNow.RAPIER, x + moved.x, feet, z + moved.z, reach(moved));
				if (moved.y < want.y - 1e-4 && below !== null && feet + moved.y < below - SNAP_SLOP) {
					controller.disableSnapToGround?.();
					try {
						step = sweepStep(controller, capsule, want, sensorsExcluded, playerInteractionGroups(), solid);
						moved = step.moved;
					} finally {
						controller.enableSnapToGround?.(SNAP_TO_GROUND);
					}
					below = surfaceUnder(built.world, rtNow.RAPIER, x + moved.x, feet, z + moved.z, reach(moved));
				}
				const stoodBack = below !== null && feet + moved.y < below - SNAP_SLOP;
				if (below !== null && stoodBack) moved = { x: moved.x, y: below + SKIN - feet, z: moved.z };
				else if (want.y <= 0 && moved.y > CAP_EPS) {
					// mac-walker-upkick-2: THE UP-KICK CAP (capRise). The exemptions are read only for a rise the cap
					// would take off (rare): no cost on an ordinary move
					const f0 = feet;
					const cap = capRise(feet, moved.y, want.y, below, under.ny, () => {
						if (under.inside || touchedAbove(controller, f0)) return 'stepUp';
						const body = under.collider?.parent?.();
						if (body && !body.isFixed()) return 'moving';
						if (carried) return 'pushed';
						return inWaterAt?.(x + moved.x, f0 + 0.05, z + moved.z) ? 'water' : null;
					});
					if (cap.why) upkick[cap.why]++;
					if (cap.why === 'capped') {
						upkick.largest = Math.max(upkick.largest, moved.y - cap.rise);
						moved = { x: moved.x, y: cap.rise, z: moved.z };
						// the controller's verdict was about the kicked move (in the air over the floor): this one stands on it
						capGround = !!cap.onGround;
					}
				}
				let mx = moved.x;
				let mz = moved.z;
				// 30b: a dungeon raster clamps the capsule's step too (see resolveWalk)
				if (raster && (mx || mz)) {
					const slid = slideMove(raster, x, z, mx, mz, CAPSULE_RADIUS);
					mx = slid.x - x;
					mz = slid.z - z;
				}
				x += mx;
				z += mz;
				feet += moved.y;
				fell += moved.y;
				// mac-ground-slab-fix: THE FEET NEVER END INSIDE THE GROUND SLAB. Rapier's capsule queries misread the
				// 1000 m slab, so a sweep can still end a few mm into it (measured on int-3: -2 mm at every frame rate,
				// walk-sweep's slop). The slab's top is known analytically: feet inside it (over no water hole, not deeper
				// than its thickness: under it is a pool's own floor) stand on its top, as the plane tier does.
				const clamped = planeOn && feet < floorNow && feet > floorNow - GROUND_THICK && onGroundSlab(x, z);
				if (clamped) {
					fell += floorNow - feet;
					feet = floorNow;
				}
				grounded = clamped || stoodBack || capGround || step.grounded;
				if (grounded && vyPart < 0) vyPart = 0;
			}
			if (useGravity) vy = vyPart;
			dx = x - _worldPos.x;
			dz = z - _worldPos.z;
			dy = fell;
			source = 'rapier';
			// walker-feet-above-ground: how far the capsule's bottom rests over the ground straight under its centre
			const groundUnder = grounded ? surfaceUnder(built.world, rtNow.RAPIER, x, feet, z, REST_GAP_MAX) : null;
			// 197-int (owner ruling): only a scene that says `play.feet: 'ground'` (every new scene); a scene saved
			// before keeps the eye height it had (no gap presented)
			const onGround = get(scenePhysicsState_)?.play?.feet === 'ground';
			gapTarget = onGround ? restGapTarget(feet, groundUnder, grounded) : 0;
			gapNow = !onGround ? 0 : groundUnder === null ? null : feet - groundUnder;
			// leave the collider where we actually ENDED UP, so the next frame's query
			// starts from the truth rather than from where we asked to be
			capsule.setTranslation({ x, y: feet + eyeHeight / 2, z });
		} catch (error) {
			console.log('character controller step failed', error);
			dropCapsule();
			source = 'plane';
			dy = useGravity ? vy * step : Number(desired?.dy ?? 0) || 0;
		}
	}

	if (source !== 'rapier') {
		const raster = dungeonData(get(globalScene));
		if (raster) {
			// tier 2: the EXISTING dungeon walk, unchanged
			const slid = slideMove(raster, _worldPos.x, _worldPos.z, dx, dz, CAPSULE_RADIUS);
			dx = slid.x - _worldPos.x;
			dz = slid.z - _worldPos.z;
			source = 'dungeon';
		}
		// tiers 2 and 3 share the flat floor — the dungeon raster carries no heights; a Play here round also stands on
		// the mesh floor under the player (play-here-view-surface: none outside a round)
		const meshFloor = raster ? null : playFloorAt(_worldPos.x + dx, _worldPos.z + dz, feet);
		const floor = raster ? 0 : meshFloor != null ? Math.max(floorHeight(), meshFloor) : floorHeight();
		feet += dy;
		if (!useGravity) {
			// a flier (30b: `desired.dy` given) keeps its height above the floor; the walker
			// with gravity off never passes dy, so it still stands ON the floor, unchanged
			if (desired?.dy == null) {
				feet = floor;
				grounded = true;
			} else {
				feet = Math.max(floor, feet);
				grounded = feet <= floor + 1e-4;
			}
		} else if (feet <= floor + 1e-4) {
			feet = floor;
			if (vy < 0) vy = 0;
			grounded = true;
		} else {
			grounded = false;
		}
	}

	const state = { vy, grounded, ground: feet, source };
	const previous = get(walkerState);
	if (
		previous.grounded !== state.grounded ||
		previous.source !== state.source ||
		Math.abs(previous.vy - state.vy) > 1e-4 ||
		Math.abs(previous.ground - state.ground) > 1e-4
	)
		walkerState.set(state);
	// walker-feet-above-ground: hand back the feet ON the ground (the capsule's bottom less the eased rest gap)
	// ...eased, and never more than the gap measured this frame: the feet shown are never under the ground
	if (source !== 'rapier' && grounded) gapNow = 0;
	restGap = easeRestGap(gapIn, gapTarget, step);
	if (gapNow !== null) restGap = Math.min(restGap, Math.max(0, gapNow));
	const shown = feet - restGap;
	restGapAt = [_worldPos.x + dx, shown, _worldPos.z + dz];
	return { dx, dy: dy + lift + gapIn - restGap, dz, feet: shown, grounded, vy, source };
}

// play-here-view-surface: THE FLOOR A PLAY HERE ROUND WALKS ON WHILE NO WORLD RUNS. A walk that starts on the surface
// at the view's centre (a slab, a roof, a hill) knew no floor but y 0 until a world ran, so the built-in walk's pin took
// it straight down (under the slab, inside the hill) and a walk Character Controller fell to the plane. For the round,
// playHere hands in a probe (the top of the first mesh under a point); the pin stands the eye on it and the walker's
// plane tier lands on it. A step up of at most FLOOR_STEP is climbed, anything higher is walked through as before. With
// a world the world holds the player (the pin's sweep, the walker's capsule) and the probe is not read for the pin.
// A VR Play here round hands in its own probe (vr/modes.js payPendingPlayHere, play-here-vr-surface).
// No probe (ordinary Play, ordinary VR Interact, a fly scene) = every line below is inert.
/** @type {((x: number, z: number, fromY: number) => number | null) | null} */
let playFloorProbe = null;
const FLOOR_STEP = 0.4;
let pinFloor = 0;
/** @type {number[] | null} */
let pinFloorAt_ = null;

/** the round's floor probe (null ends it) and the feet the round starts on @param {((x: number, z: number, fromY: number) => number | null) | null} probe @param {number} [startFeet] */
export function setPlayFloorProbe(probe, startFeet = 0) {
	playFloorProbe = probe;
	pinFloor = probe ? Math.max(0, Number(startFeet) || 0) : 0;
	pinFloorAt_ = null;
}

/** the top of the first mesh under (x, z) from a step above `feet`; null = none, or no round @param {number} x @param {number} z @param {number} feet @returns {number | null} */
export function playFloorAt(x, z, feet) {
	if (!playFloorProbe) return null;
	const y = playFloorProbe(x, z, feet + FLOOR_STEP);
	return y != null && Number.isFinite(y) ? y : null;
}

/** how far above y 0 the built-in walk's pin stands the player at (x, z): 0 with no round or on the plane; re-probed
 * only when the player has moved. Also WITH a world: the built-in walk's collision body is only FLY_BODY (1 m) under
 * the eye, so a pin at y 0 sank the eye to ~1 m over a slab once the entry hold let go (play-here 1c slab, simulation
 * already running: 3.70 -> 3.02) @param {number} x @param {number} z @returns {number} */
export function pinFloorAt(x, z) {
	if (!playFloorProbe) return 0;
	if (pinFloorAt_ && Math.abs(pinFloorAt_[0] - x) + Math.abs(pinFloorAt_[1] - z) < 1e-3) return pinFloor;
	pinFloorAt_ = [x, z];
	pinFloor = Math.max(0, playFloorAt(x, z, pinFloor) ?? 0);
	return pinFloor;
}

/** the head-sized capsule the built-in flier collides with: eye .. eye - FLY_BODY */
const FLY_BODY = 1.0;

/**
 * 30b P3: DESKTOP PLAY'S BUILT-IN FLIER COLLIDES. With no Character Controller node,
 * PointerLockControls moves the camera rig freely (WASD/QE/the pad) and the only wall it
 * ever respected was a dungeon raster, so a player flew through every wall of every game.
 * After the built-in step, the rig's world displacement since `before` is resolved through
 * the walker's rapier capsule (a 1 m body hanging below the eye — a wall stops you, a floor
 * holds you up, a low rim can still be flown over). Only while a simulation RUNS, because
 * only then does a world with colliders exist; otherwise nothing happens and the step is
 * byte-for-byte the old one (the 21-E6 parity contract: an empty scene flies as before).
 * @param {any} rig the camera object PointerLockControls drives
 * @param {{x: number, y: number, z: number}} before the rig's WORLD position before the step
 * @param {{grounded?: boolean}} [opts] `grounded`: the scene is a walk level (sim-on-play starts its world)
 * @returns {boolean} whether a collision pass ran
 */
export function collideRigStep(rig, before, opts = {}) {
	if (!rig) return false;
	const rt = physicsRuntime();
	// mac-play-stop-walls: held (the app stopped the world) or just resumed into a world that has not stepped: the
	// frame's fly step is taken back, so no wall is passable while there is nothing to sweep it against.
	// mac-walls-load-hold: and at PLAY ENTRY, as the walker does: while sim-on-play builds the world ('coming'), and in a
	// walk level (grounded) until it says whether one is coming. A fly scene with no world coming flies at once.
	const waiting = (worldPlan === 'coming' || (opts.grounded === true && worldPlan === 'unknown')) && waitingForWorld(rt);
	if (get(worldHold) || waiting) {
		_target.set(before.x, before.y, before.z);
		if (rig.parent) rig.parent.worldToLocal(_target);
		rig.position.copy(_target);
		return true;
	}
	if (!rt) return false;
	if (!ensureCapsule(rt, FLY_BODY) || !capsule || !controller) return false;
	rig.getWorldPosition(_worldPos);
	const d = { x: _worldPos.x - before.x, y: _worldPos.y - before.y, z: _worldPos.z - before.z };
	if (Math.abs(d.x) + Math.abs(d.y) + Math.abs(d.z) < 1e-7) return false;
	try {
		capsule.setTranslation({ x: before.x, y: before.y - FLY_BODY / 2, z: before.z });
		controller.computeColliderMovement(capsule, d, sensorsExcluded, playerInteractionGroups(), solid);
		const moved = controller.computedMovement();
		_target.set(before.x + moved.x, before.y + moved.y, before.z + moved.z);
		capsule.setTranslation({ x: _target.x, y: _target.y - FLY_BODY / 2, z: _target.z });
		if (rig.parent) rig.parent.worldToLocal(_target);
		rig.position.copy(_target);
		return true;
	} catch (error) {
		console.log('fly collision failed', error);
		dropCapsule();
		return false;
	}
}

/** Forget the walker's motion (a mode change, the controller removed, a test starting
 * over). Drops the capsule too, so the next run rebuilds it against whatever world
 * exists then. */
export function resetWalker() {
	kartSpeed = 0;
	vy = 0;
	grounded = false;
	jumpRequested = false;
	jumpHeld = false;
	lastFloor = null;
	restGap = 0;
	restGapAt = null;
	dropCapsule();
	walkerState.set({ vy: 0, grounded: false, ground: 0, source: 'none' });
}

/** test/debug view */
export function charControllerDebug() {
	return {
		control: get(charControl),
		moveSpeed: get(playMoveSpeed),
		walker: get(walkerState),
		capsule: !!capsule,
		jumpHeld,
		jumpRequested,
		startLifts: { ...startLifts },
		upkick: { ...upkick },
		restGap
	};
}

/** test hook: back to the pristine no-controller state */
export function resetCharController() {
	charControl.set(null);
	playMoveSpeed.set(null);
	resetWalker();
}
