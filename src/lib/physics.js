import * as THREE from 'three';
// 26-G: the streak watch is a pure leaf (stores + sceneBudget) — no edge into history.
import { createSlowStepWatch, PHYSICS_SLOW_MS, PHYSICS_SLOW_STEPS, PHYSICS_GAP_MS } from './overloadGuard';
import { registerMetricSource } from './sceneBudget';
import { writable, get } from 'svelte/store';
import { flowGraphs, allNodes, allEdges, SCENE_GRAPH, runtimeGraph } from '../stores/flowStore';
import { objectsGroup, lockedObjects, selectedObject, selectedObjects, pokeScene, editorMode, isLocked, playing as playingNow, sceneRevision } from '../stores/sceneStore';
import { resolveTargets } from './selectorPick.js'; // 102b-flows: a selector may name a set
import { peers, showToast, openSceneSection, peerPlayModes } from '../stores/appStore';
import { recordTransformSet, recordEntry, undoStack, redoStack } from './history';
import { noteRunStart, noteRunMoved, noteStartMove, runStartOf, parkAtRunStart } from './simStart.js'; // a leaf
import { registerRunStartPark } from './parkHooks.js'; // a leaf
import {
	notifyExternalMove,
	setPostTick,
	isAnimatedTarget,
	suspendAnimation,
	resumeAnimation,
	fireObjectImpact,
	hasImpactNodes,
	fireObjectEnter,
	fireObjectExit,
	fireObjectRest,
	noteObjectPose
} from './flowRuntime';
import { colliderSpecOf } from './colliderSpec';
import { nodeBodyOf, coreBodyTypes } from './nodes/index.js'; // NODE-01 part D: the physics nodes' `body`
import { charControl, holdWalker, releaseWalker, setWalkerWaterTest } from './charController'; // 78 F11: a leaf (stores + THREE)
import { colliderDescsFor } from './colliderDescs';
import { groupOf, interactionGroups, isGroupId, playerInteractionGroups, groupsInteract } from './collisionGroups';
import { walkReader, sweptShapeHit } from './walkPath.js'; // mac-walk-sweep: the walk's moves, for the swept player sensors (a leaf)
import {
	sceneGravity,
	scenePhysicsGround,
	scenePhysicsBounds,
	scenePhysicsDefaults,
	sceneKnock,
	scenePlay
} from './scenePhysics';
import { hudDocs, isGameHud } from './hudDocs'; // 33 E4: is this scene a game (a leaf)
import { velocityFromSamples, clampThrow, MAX_LINVEL, MAX_ANGVEL } from './throwVelocity';
// 29-F: the lower-id-keeps-the-world rule, as a leaf that imports nothing — the whole
// decision is a pure function of four facts, so its truth table is a vitest unit.
import { simulateVerdict } from './simAuthority';
import { peerFacts } from './inviteStore'; // 55: an agent page never simulates
import { pickSuccessor, takeOverVerdict, olderResumesPaused } from './simSuccessor'; // mac-play-sim-successor (a leaf)
// phone-host-handoff: the stepper went away without leaving (hidden / frozen tab): away handoff, silence, epoch (a leaf)
import { pickAwayTarget, awayVotes, readDev, stepperSilent, startEpoch, readEpoch, epochVerdict, resumeHoldMs, deviceOf, BEAT_STEP_MS } from './simAway';
import { rolesInfo } from './cloudHooks'; // mac-play-sim-successor: a viewer never takes the run over (store-only)
// 78 F25: the pace caps + the handoff vote rules (a leaf: pure functions + the frame meter)
import { filmMs } from './filmClock.js';
import { paceLimits, catchUpFeed, handoffCandidate, handoffDue, handoffBlocked, currentFrameMs, startFrameMeter, VOTE_EVERY_MS, VOTE_STALE_MS } from './simPace';
import { isViewer } from './objectPermissions'; // 78 F25: a viewer never takes the world
// fix-batch-1 #14: the impact rule (closing speed along the contact normal, the legacy
// downward channel beside it) as a leaf of pure functions
import { hearContact, soundsOn } from './worldSound/door.js';
import { levelWithGround } from './sim/levelWithGround.js';
import { closingSpeed, IMPACT_MIN_DOWN_VY, IMPACT_MIN_SPEED } from './impactSpeed';
// B7: spawned objects are swept when the run ends. transientObjects is a LEAF (the two
// stores only), so this edge closes nothing — unlike objectActions, which the
// out-of-bounds delete has to reach dynamically.
import { removeTransientObjects, transientUuids } from './transientObjects';
import { burstObjectParticles } from './particleActions';
import { hasImpactEmitter, applyBurst } from './particleRuntime';
import { sessionNow } from './sessionClock';
import { nameOf } from './lockControl';
import { sceneJoints, onJointRemoved } from './joints';
import { BODY_TUNING_KEYS, bodyTuningOf } from './physicsTuning'; // 102b
// 36-sim I1: buoyancy + drag + flow in water volumes (W1). Both leaves import nothing
// from the app, so these edges close no cycle.
import { bodySamples, applyBuoyancy, buoyancyOut, normalizeFloats } from './sim/buoyancy.js';
import { beginWaterFrame, ensureWaterRoot, queryWater, currentWaterVolumes } from './sim/waterQuery.js';
// 36-fb-water F12: the ground gets holes where water goes below it (a leaf, imports nothing)
import { waterHoles, groundSlabs, holesKey, GROUND_THICK, setLiveGroundHoles } from './sim/groundHoles.js';
// mac-play-walls-guest: the player's query world on a peer that does not step (a leaf: THREE + colliderDescs, both
// already here — static, so it costs no chunk; the build's file ceiling is exact)
import * as queryLib from './sim/queryWorld.js';
import { sceneLoad, loading, loadSettled } from './sceneLoader';
import { softNow } from './softbody/softProps.js'; // E6: ropes that carry a load
import { playerSolidFilter, hiddenKey } from './sim/playerSolid.js'; // 197-walker-hidden: a leaf
import { singleFlight } from './sim/singleFlight.js'; // mac-walls-load-hold: one rapier warmup at a time

// Physics preview (P-A rework): the INITIATOR runs rapier and broadcasts plain
// `move` messages (~10/s per awake body) — peers just watch standard moves.
// The step is a flowRuntime POST-TICK hook (not its own rAF), so the per-frame
// order is deterministic: flow poses objects -> physics feeds kinematic targets
// -> world.step() -> dynamic results write back. Three body classes:
//   dynamic   — mass param (flow node, or userData.physics mode 'dynamic')
//   kinematic — flow-ANIMATED objects: the flow pose drives the body each step
//               (setNextKinematicTranslation/Rotation), so rapier derives the
//               platform velocity and a spinning slab flings resting boxes.
//               ZERO extra peer traffic: peers run flowRuntime deterministically,
//               so the kinematic object's pose already matches frame-for-frame.
//   fixed     — everything else (scenery).
// Objects BOTH dynamic and animated: dynamic wins — the effect is suspended for
// the run (the established "someone else owns the transform" contract) and the
// settled pose becomes the new animation base at stop.
// Drag-during-sim: a held dynamic body flips kinematic and follows the gizmo;
// release restores dynamic with a velocity estimate = throw. A PEER's drag needs
// no new message: incoming `move`s on a dynamic body become a kinematic hold
// (physicsExternalMove), released after 250ms of silence.
// Stopping leaves one transformSet undo entry = "restore layout".

// mac-walker-upkick-2: the walker's up-kick cap stays off in water; this frame's water list answers (a leaf hook)
setWalkerWaterTest((x, y, z) => !!queryWater(x, y, z));

export const simulating = writable(false);
export const simPaused = writable(false);
/** 36-fb-water S9: a PEER's run is paused (the pause flag on its `simulate` message) — the local
 * simulation visuals (fluid tanks, pour drops) hold still with it, as the bodies already do */
export const remoteSimPaused = writable(false);
/** @type {import('svelte/store').Writable<string | null>} peer currently simulating */
export const remoteSimulating = writable(null);

/** @type {any} */ let RAPIER = null;
/** @type {any} */ let world = null;
/** @typedef {{object: any, body: any, offset: THREE.Vector3, initialQuat: THREE.Quaternion,
 *   mode: 'dynamic'|'kinematic', hull: boolean, hold: 'user'|'external'|'edit'|null, holdUntil: number,
 *   holdPeer?: string | null,
 *   samples: {t: number, pos: THREE.Vector3, quat: THREE.Quaternion}[],
 *   lastWritten: {pos: THREE.Vector3, quat: THREE.Quaternion},
 *   told?: {pos: THREE.Vector3, quat: THREE.Quaternion},
 *   lastSent?: {pos: THREE.Vector3, quat: THREE.Quaternion},
 *   colliders: any[], shapeKey: string, fresh?: boolean, ahead?: boolean,
 *   oob?: boolean, restSince?: number | null,
 *   preV?: {x: number, y: number, z: number}, ccd?: boolean,
 *   buoy?: {points: Float32Array, weights: Float32Array, volume: number, cellH: number}}} BodyEntry */
/** @type {BodyEntry[]} */
let bodies = [];
/** @type {{uuid: string, before: any}[]} */ let beforeStates = [];
/** @type {Map<string, any>} joint def id -> live rapier impulse joint (P-B) */
let liveJoints = new Map();
/** @type {Map<string, string>} 102b: joint def id -> the def (JSON) its live joint was built from */
const liveJointDefs = new Map();
/** @type {Map<string, any>} uuid -> FIXED body (scenery a joint may pin to) */
let fixedBodies = new Map();
/** @type {string[]} dynamic+animated uuids whose effects we suspended for the run */
let suspendedForRun = [];
/** dynamic objects this run had to leave still because somebody was editing them (freeHeldBodies) @type {Set<string>} */
let heldOut = new Set();
/** the peer this run was taken over from: what it has selected moved in its world, so it moves on in ours @type {string | null} */
let runFrom = null;
let lastStep = 0;
let lastBroadcast = 0;
let accumulator = 0; // fixed-timestep leftover (see step)
// 78 F25: what this run's pace looks like (physicsPace) and what a substep costs here
let substepEma = 0;
/** @type {{simTime: number, startedAt: number, maxSub: number, feed: number, substeps: number, dropped: number}} */
let pace = { simTime: 0, startedAt: 0, maxSub: 8, feed: 0.25, substeps: 0, dropped: 0 };
/** @type {Map<string, {peerId: string, frameMs: number, at: number, dev?: string, takesPaused?: boolean}>} the spectators' frame times (initiator) */
const simVotes = new Map();
let handoffState = { candidate: /** @type {string | null} */ (null), since: 0, lastHandoff: 0 };
let handoffCount = 0;
let handoffEnabled = true; // TEST/DEBUG knob (setSimHandoffEnabled)
/** 78-int u1: when a body was last seen held at a vote round (0 = never this run) */
let lastHeldAt = 0;
/** @type {{from: string, at: number, velocities: Record<string, number[]>, before: Record<string, any>, paused?: boolean} | null} */
let pendingHandoff = null;
/** @type {ReturnType<typeof setInterval> | null} */
let paceTimer = null;
// mac-play-sim-successor: a run whose stepping peer LEFT is taken over by one remaining player (see armSuccession)
/** @type {Map<string, {t: number, pos: THREE.Vector3, quat: THREE.Quaternion}[]>} the stepper's last two poses per body */
const runPoses = new Map();
/** when the stepper we watch last moved a body here, and when its link was last seen open (Date.now ms) */
let runMoveAt = 0;
let stepperSeenAt = 0;
/** @type {{from: string, name: string, seenAt: number, tries: number, skip: string[], timer: any, away?: boolean, paused?: boolean} | null} */
let succession = null;
/** the run is on its way from one peer to another: nobody steps it, and it has not stopped */
export const runMoving = () => !!((pendingHandoff && Date.now() - pendingHandoff.at <= VOTE_STALE_MS) || succession);
/** paused-handoff-edges (3): the peers whose votes promised to start a run handed over paused, paused @type {Set<string>} */
const pausedTakers = new Set();
/** paused-handoff-edges (3): how often an older build's successor started a paused run running here (debug) */
let resumedByOlder = 0;
/** when this peer last took a run over (the successor's hold against an automatic handoff away) */
let takenOverAt = 0;
let takeOverCount = 0;
/** @type {Record<string, any> | null} the last succession decision on this peer (debug) */
let lastSuccession = null;
/** a run this peer kept stepping alone while it was offline (see yieldOrphanedRun) */
/** @type {{at: number} | null} */
let orphanedRun = null;
let orphanYields = 0;
// phone-host-handoff (simAway.js): ordered claims on the world, the stepper's beat, the away handoff
/** the highest epoch this peer has seen, the epoch of the run WE step, and of the stepper we watch */
let seenEpoch = 0;
let myEpoch = 0;
/** @type {number | null} */
let stepperEpoch = null;
/** the watched stepper's last beat (Date.now ms) and how many it sent (0 = an older build: never judged silent) */
let stepperBeatAt = 0;
let stepperBeats = 0;
let lastRoundAt = 0;
/** performance.now() until which a page back from away holds its steps (0 = not holding) */
let resumeHoldUntil = 0;
let awayListening = false;
/** @type {{handoffs: number, silent: number, epochYields: number, resumeHolds: number, last: Record<string, any> | null}} */
const awayStats = { handoffs: 0, silent: 0, epochYields: 0, resumeHolds: 0, last: null };
/** when our own signalling was last seen down (a pace round samples it while a run is on) */
let signallingDownAt = 0;
const ORPHAN_RECHECK_MS = 5000;
/** our link layer finalizes a dropped peer well after our network is back: its window HOLDS while our signalling is
 * down (peerDrop.SIGNALING_HOLD_MS, 60 s from the drop) and then gives a redial grace. A signalling loss within this
 * long before that finalize is the same outage: we were the one away */
const ORPHAN_SIGNAL_MS = 90000;
/** a link of ours that HEALS after being down this long while our own signalling was down too: the far side's window
 * (ICE grace + ~15.5 s, no hold, its signalling was up) has finalized us by then and the room has a successor. Our own
 * window does not run out meanwhile (peerDrop.signalingHold holds it while our signalling is down), so this peer never
 * finalizes anybody and the heal is the only moment it learns. Under the far side's ~17 s on purpose: a yield the room
 * did not need costs a re-election (ORPHAN_RECHECK_MS), a missed one costs a 29-F race the returning peer may win. */
const ORPHAN_DOWN_MS = 10000;
const SUCCESSION_SETTLE_MS = 250;
const SUCCESSION_WAIT_MS = 4000;
const SUCCESSOR_HOLD_MS = 30000;
const SUCCESSION_NOTICE_GAP_MS = 3000;
const SUCCESSION_REANNOUNCE_MS = [3000, 8000, 16000, 30000];
// #717's Play notice surface (`showToast(..., { play: '<lucide icon>' })`): toasts are hidden in Play. Typed loosely
// so this stands on a base without #717, where the option is ignored and the line stays an editor toast + history.
const PLAY_NOTICE_USERS = /** @type {any} */ ({ play: 'users' });
const PLAY_NOTICE_PAUSE = /** @type {any} */ ({ play: 'pause' });
// PFX-C: collision events. Rapier only reports contacts when an EventQueue is
// passed to world.step AND a collider in the pair carries ActiveEvents flags —
// neither existed before this phase. Impacts are INITIATOR-detected (only the
// stepping peer has a world) and replicate through the existing shared-stamp
// paths: applyNodeTrigger for On Impact nodes, particleburst for emitters.
/** @type {any} */ let eventQueue = null;
/** @type {Map<number, {uuid: string, entry: BodyEntry | null, sensor: boolean, object?: any}>} collider handle -> owner */
let colliderOwner = new Map();
let groundHandle = -1;
/** B4: the live ground collider, so a config change can swap it mid-sim */
/** @type {any} */ let groundCollider = null;
/** 78-int: steps this world has taken. Its scene queries (the broad-phase BVH the character controller sweeps
 * against) are built by a step, so a world at 0 has colliders the walker cannot hit yet. */
let worldSteps = 0;
/** 36-fb-water F12: the ground is SEVERAL slabs once water cuts holes in it (groundHoles.js);
 * every slab's handle, so the impact/ground tests stay one Set lookup. groundCollider/
 * groundHandle keep naming the first slab (debug views + the "is there a ground" reads). */
/** @type {any[]} */ let groundColliders = [];
/** @type {Set<number>} */ let groundHandles = new Set();
/** the holes the current ground was built with (rebuild only when they change) */
let groundHolesKey = '';
/** B4: a store subscription fires on subscribe; the world was just built with
 * that same value, so the first emission is skipped rather than re-applied */
let groundSubPrimed = false;
let defaultsSubPrimed = false;
/** B4: out-of-bounds bodies handled this run, coalesced into ONE toast */
let oobCount = 0;
/** @type {any} */ let oobTimer = null;
/** @type {string} */ let oobAction = 'respawn';
/** @type {Map<string, number>} uuid -> last DOWNWARD impact stamp (step-now ms) */
let lastImpactAt = new Map();
/** fix-batch-1 #14: uuid -> last any-direction impact stamp. Its OWN cooldown: a sideways
 * bump must not swallow the landing a downward-only node (an old scene) is waiting for.
 * @type {Map<string, number>} */
let lastAnyImpactAt = new Map();
/** contacts collected inside the substep loop (36 X6: + the other body; fix-batch-1 #14: the
 * two channels — `down` = downward speed, `speed` = closing speed along the contact normal,
 * null where that channel did not count the contact)
 * @type {{uuid: string, down: number | null, speed: number | null, other: string, under?: string, contact?: {point: number[], normal: number[]} | null}[]} */
let pendingImpacts = [];
/** CL-A: colliders attached to FIXED scenery bodies (rebuild bookkeeping —
 * BodyEntry only exists for dynamic/kinematic). @type {Map<string, any[]>} */
let fixedColliders = new Map();
/** @type {Map<string, string>} uuid -> shapeKey for fixed bodies (live rebuild) */
let fixedShapeKeys = new Map();
/** 48 B1: terrain uuid -> the ONE fixed body carrying its scatter's colliders, and the
 * `terrainScatter` block it was built from (an applied block is a fresh object every write,
 * so identity is the whole change test) @type {Map<string, {body: any, block: any, pending: boolean, count: number}>} */
let scatterBodies = new Map();
/** primed at sim start (dynamic: terrainSurface pulls three-heavy render code) @type {any} */
let scatterRuntime = null;
/** @type {any} */
let scatterBuild = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let scatterRetry = null;
/** CL-A A3: sensor enter/exit edges collected inside the substep loop
 * @type {{uuid: string, otherUuid: string, entered: boolean}[]} */
let pendingEnterExit = [];
/** per-frame dedupe of repeated sensor events @type {Set<string>} */
let sensorEventSeen = new Set();
/** @type {(() => void)[]} C2: live node-param subscriptions active during a sim */
let liveUnsubs = [];
let liveSnapshot = '';

/** NODE-01 part D: the nodes that write a body's params (`body` on the definition), palette order */
const PHYSICS_TYPES = coreBodyTypes();

// CL-A A4: physics material presets — picking one in the Inspector writes BOTH
// friction and restitution via setPhysics (sliders stay editable; the select
// shows Custom when the values match no preset).
export const PHYSICS_MATERIALS = {
	ice: { friction: 0.02, restitution: 0.05 },
	rubber: { friction: 0.9, restitution: 0.85 },
	wood: { friction: 0.55, restitution: 0.25 },
	metal: { friction: 0.3, restitution: 0.1 }
};
// B2: MAX_LINVEL / MAX_ANGVEL and the estimator itself live in throwVelocity.js
// now — the same numbers have to bound a peer's throw on the receive side, and
// two copies of a clamp is how they drift apart
const EXTERNAL_HOLD_MS = 250; // peer-move silence before a held body drops
const IMPACT_COOLDOWN_MS = 300; // per-body: a roll/settle can't machine-gun impacts

/** mac-walls-load-hold: rapier's init() is not re-entrant (sim/singleFlight.js says what broke): every caller shares
 * the one warmup in flight. */
const warmupOnce = singleFlight(async () => {
	const module = await import('./sim/rapierRuntime.js');
	await module.init();
	RAPIER = module;
});
/** Pre-load the wasm module (also lets tests warm the vite dep cache) */
export async function warmup() {
	if (RAPIER) return;
	return warmupOnce();
}

/** 37-fx: the loaded rapier module, for a module that runs a world of its OWN (the Blocks
 * demo: a local, visual-only world beside the shared simulation). Loads it if needed. */
export async function rapierModule() {
	await warmup();
	return RAPIER;
}

/** @param {any} object */
function transformOf(object) {
	return {
		pos: object.position.toArray(),
		rot: [object.rotation.x, object.rotation.y, object.rotation.z],
		scale: object.scale.toArray()
	};
}

/** a run begins (or moved here): where everything stands is what a save made during it writes
 * @param {{object: any, pose?: any}[]} rows @param {boolean} same the run that was on already */
function noteRun(rows, same) {
	(same ? noteRunMoved : noteRunStart)(rows.filter((r) => r.object), [...get(undoStack), ...get(redoStack)]);
}
registerRunStartPark(() =>
	get(simulating) || get(remoteSimulating)
		? parkAtRunStart((uuid) => get(objectsGroup)?.getObjectByProperty('uuid', uuid), get(undoStack), get(redoStack))
		: null
);

/**
 * mcp-fix: why a start found nothing to run. Only `objectsGroup`'s direct children get bodies, while set_physics and
 * list_scene work on any object, so an object inside a group can read as dynamic and never simulate.
 * @returns {{nested: {uuid: string, name: string, group: string}[], lockedOut: string[]}}
 */
export function simulationGaps() {
	const group = /** @type {any} */ (get(objectsGroup));
	const nested = /** @type {{uuid: string, name: string, group: string}[]} */ ([]);
	group?.traverse?.((/** @type {any} */ o) => {
		if (o === group || o.parent === group || o.userData?.physics?.mode !== 'dynamic') return;
		nested.push({ uuid: o.uuid, name: o.name || o.type, group: o.parent?.name || 'a group' });
	});
	const locked = editedElsewhere();
	const lockedOut = (group?.children ?? [])
		.filter((/** @type {any} */ o) => o.userData?.physics?.mode === 'dynamic' && locked.has(o.uuid))
		.map((/** @type {any} */ o) => o.name || o.type);
	return { nested, lockedOut };
}

/** 102b: push the resolved tuning onto a live dynamic body. @param {any} body @param {any} p @param {any} defaults */
function applyBodyTuning(body, p, defaults) {
	const t = bodyTuningOf(p, defaults);
	body.setLinearDamping(t.linear);
	body.setAngularDamping(t.angular);
	// wake it: a scale change on a resting body must show (sleep is off for dynamics, but be explicit)
	if (body.gravityScale?.() !== t.gravityScale) body.setGravityScale(t.gravityScale, true);
}

/**
 * Per-object physics params. Source of truth = object.userData.physics
 * {mode:'auto'|'static'|'dynamic', mass, restitution, friction, collider}
 * (replicates free via object sync / GLTF extras / sessions), seeded first;
 * flow nodes (mass/bounciness/friction -> objectselector) OVERRIDE it, so
 * existing graphs behave byte-identically. @param {any} group
 */
function collectParams(group) {
	/** @type {Record<string, any>} */
	const map = {};
	group?.children.forEach((/** @type {any} */ object) => {
		const p = object.userData?.physics;
		// 36 X5: a W1 water volume takes part even with no physics block — as a
		// pass-through trigger in the Water group (below), never a solid box
		const water = object.userData?.water;
		if (!p && !(water && typeof water === 'object')) return;
		map[object.uuid] = { group: groupOf(p, water) };
		if (Array.isArray(p?.collidesWith)) map[object.uuid].collidesWith = p.collidesWith;
		if (!p) return;
		if (p.mode === 'dynamic') map[object.uuid].mass = p.mass ?? 1;
		if (p.mode === 'static') map[object.uuid].forceStatic = true;
		if (p.restitution != null) map[object.uuid].restitution = p.restitution;
		if (p.friction != null) map[object.uuid].friction = p.friction;
		if (p.collider) map[object.uuid].collider = p.collider;
		if (p.sensor) map[object.uuid].sensor = true; // CL-A A3: trigger volume
		if (p.freeze) map[object.uuid].freeze = p.freeze; // CL-A A5: axis locks
		if (typeof p.ccd === 'boolean') map[object.uuid].ccd = p.ccd; // 49 P1: absent = the scene's
		// 102b: per-body gravity scale + damping; absent = gravity 1 and the scene's damping
		for (const key of BODY_TUNING_KEYS) if (Number.isFinite(p[key])) map[object.uuid][key] = p[key];
	});
	// a trigger INSIDE a group takes part as its own pass-through shape (only a trigger: a body in a
	// group would need its pose written back through the group's own)
	group?.children.forEach((/** @type {any} */ top) => {
		if (!top.children?.length) return;
		top.traverse((/** @type {any} */ object) => {
			const p = object.userData?.physics;
			if (object === top || !p?.sensor) return;
			map[object.uuid] = { group: groupOf(p, null), sensor: true, forceStatic: true, nested: true };
			if (Array.isArray(p.collidesWith)) map[object.uuid].collidesWith = p.collidesWith;
			if (p.collider) map[object.uuid].collider = p.collider;
		});
	});
	// H1: physics nodes live in ANY graph (scene or per-object documents)
	// 36 U11: a muted physics node does nothing (runtimeGraph drops it and its wires)
	const { nodes, edges } = runtimeGraph(allNodes(), allEdges());
	// 33 G1: indexed once per call — the nested finds below were O(edges x nodes), and this
	// runs on EVERY flowGraphs change mid-sim (onGraphChange); measured as the second app
	// frame of the Stars Room on a phone profile
	/** @type {Map<string, any>} */
	const byId = new Map();
	for (const n of nodes) if (!byId.has(n.id)) byId.set(n.id, n);
	/** @type {Set<string>} edge sources that reach an Object Selector */
	const toSelector = new Set();
	for (const e of edges) if (byId.get(e.target)?.type === 'objectselector') toSelector.add(e.source);
	const bodyLocals = { edges, byId };
	/** apply one physics node's params onto an object's entry @param {any} source @param {string} uuid */
	const applyPhysicsNode = (source, uuid) => {
		map[uuid] ??= {};
		map[uuid].flow = true; // provenance for the Inspector physics list (C1)
		// flow wiring wins over userData (incl. re-dynamicizing a 'static' object)
		// NODE-01 part D: what each node writes lives on its definition (`body`, families/physics.js)
		nodeBodyOf(source.type)?.(source, map[uuid], bodyLocals);
	};
	edges.forEach((edge) => {
		const source = byId.get(edge.source);
		if (!source || !PHYSICS_TYPES.includes(source.type)) return;
		const target = byId.get(edge.target);
		if (target?.type !== 'objectselector') return;
		// 102b-flows: every member of a tag / group / name set (a plain selector: its one object)
		for (const uuid of (resolveTargets(target.data, get(objectsGroup)) ?? [])) applyPhysicsNode(source, uuid);
	});
	// H1: a physics node inside an OBJECT graph with no explicit selector wiring
	// applies to the graph's owner object (matches the runtime's implicit rule)
	nodes.forEach((source) => {
		if (!PHYSICS_TYPES.includes(source.type)) return;
		const graph = source.__graph;
		if (!graph || graph === SCENE_GRAPH) return;
		if (!toSelector.has(source.id)) applyPhysicsNode(source, graph);
	});
	// 36 X5: the Water/trigger group IS pass-through — whatever put an object in it
	// (a W1 volume, the Inspector, a collider node), it is a sensor
	for (const uuid of Object.keys(map)) if (map[uuid].group === 'water') map[uuid].sensor = true;
	return map;
}

/** LOCAL axis letter -> WORLD angvel vector for setAngvel (bodies report/step in
 * world space; box bodies start with identity rotation, so the object's world
 * quaternion is the right frame either way). @param {any} object @param {{axis: string, speed: number}} angvel */
function angvelWorld(object, angvel) {
	const v = new THREE.Vector3(
		angvel.axis === 'x' ? 1 : 0,
		angvel.axis === 'y' ? 1 : 0,
		angvel.axis === 'z' ? 1 : 0
	);
	v.applyQuaternion(object.quaternion).multiplyScalar(angvel.speed ?? 0);
	return { x: v.x, y: v.y, z: v.z };
}

const jointAnchorWorld = new THREE.Vector3();
const jointAxisWorld = new THREE.Vector3();

/**
 * Build ONE live rapier joint from its replicated def (P-B; extracted by 37-fx so a joint can
 * also arrive mid-run). Anchors are OBJECT-local at attach time -> world -> BODY-local. EVERY
 * body (box and hull alike, C3) starts with IDENTITY rotation (initialQuat compensates), so
 * body-local = world - translation and ONE world-space axis is valid in both bodies' local
 * frames — which rapier's revolute() requires. NOTE mid-run the bodies have moved and turned,
 * so a joint added then is built from the objects' CURRENT poses the same way, and holds them
 * where they are.
 * @param {any} def
 */
function buildLiveJoint(def) {
	if (!world || liveJoints.has(def.id)) return;
	const entryA = bodies.find((e) => e.object.uuid === def.a);
	const entryB = bodies.find((e) => e.object.uuid === def.b);
	// jointed scenery is possible: fall back to any body we created — bodies[]
	// only holds dynamic+kinematic, so look the object up for a fixed body too
	const bodyA = entryA?.body ?? fixedBodies.get(def.a);
	const bodyB = entryB?.body ?? fixedBodies.get(def.b);
	if (!bodyA || !bodyB) return;
	const objA = get(objectsGroup)?.getObjectByProperty('uuid', def.a);
	const objB = get(objectsGroup)?.getObjectByProperty('uuid', def.b);
	if (!objA || !objB) return;
	/** body-local point for one side @param {any} obj @param {number[]} anchorLocal @param {any} body */
	const bodyLocal = (obj, anchorLocal, body) => {
		obj.updateWorldMatrix(true, false);
		obj.localToWorld(jointAnchorWorld.fromArray(anchorLocal));
		const t = body.translation();
		const r = body.rotation();
		// identity at sim start; mid-run (37-fx) the body may have turned — undo its rotation
		tempJointQuat.set(r.x, r.y, r.z, r.w).invert();
		jointAnchorWorld.set(jointAnchorWorld.x - t.x, jointAnchorWorld.y - t.y, jointAnchorWorld.z - t.z).applyQuaternion(tempJointQuat);
		return { x: jointAnchorWorld.x, y: jointAnchorWorld.y, z: jointAnchorWorld.z };
	};
	// A flow node (a Spin) has turned one side since the joint was made, so its stored local anchor no longer
	// meets the other side's: the weld would drag the pair together. The still side's anchor is where they join.
	const movedA = isAnimatedTarget(def.a);
	const movedB = isAnimatedTarget(def.b);
	/** @param {any} obj @param {number[]} anchor @param {any} toObj @returns {number[]} `anchor` of obj in toObj's local space */
	const anchorOn = (obj, anchor, toObj) => {
		obj.updateWorldMatrix(true, false);
		toObj.updateWorldMatrix(true, false);
		return toObj.worldToLocal(obj.localToWorld(new THREE.Vector3().fromArray(anchor))).toArray();
	};
	const a1 = bodyLocal(objA, movedA && !movedB ? anchorOn(objB, def.anchorB, objA) : def.anchorA, bodyA);
	const a2 = bodyLocal(objB, movedB ? anchorOn(objA, def.anchorA, objB) : def.anchorB, bodyB);
	let data;
	/** a's local axis, in body A's frame (identity at sim start, so the second turn is a no-op then) */
	const axisInBodyA = () => {
		objA.getWorldQuaternion(tempJointQuat);
		jointAxisWorld.fromArray(def.axisA ?? [0, 1, 0]).applyQuaternion(tempJointQuat);
		const r = bodyA.rotation();
		jointAxisWorld.applyQuaternion(tempJointQuat.set(r.x, r.y, r.z, r.w).invert()).normalize();
		return { x: jointAxisWorld.x, y: jointAxisWorld.y, z: jointAxisWorld.z };
	};
	let joint;
	try {
		if (def.kind === 'revolute') {
			data = RAPIER.JointData.revolute(a1, a2, axisInBodyA());
		} else if (def.kind === 'spherical') {
			data = RAPIER.JointData.spherical(a1, a2); // 102b ball
		} else if (def.kind === 'prismatic') {
			data = RAPIER.JointData.prismatic(a1, a2, axisInBodyA()); // 102b slider
		} else if (def.kind === 'spring') {
			data = RAPIER.JointData.spring(def.rest ?? 1, def.stiffness ?? 50, def.damping ?? 2, a1, a2); // 102b
		} else if (def.kind === 'rope') {
			data = RAPIER.JointData.rope(def.length ?? 1, a1, a2); // 102b
		} else if (def.kind === 'fixed' || def.kind === 'weld' || !def.kind) {
			data = RAPIER.JointData.fixed(a1, { w: 1, x: 0, y: 0, z: 0 }, a2, { w: 1, x: 0, y: 0, z: 0 });
		} else {
			// 102b: a kind a NEWER build made — holding it as a weld would be a wrong joint, not a missing one
			return;
		}
		joint = world.createImpulseJoint(data, bodyA, bodyB, true);
	} catch (err) {
		// one joint the engine cannot build must not stop the run: it is left out, the rest still start
		console.warn('[physics] joint ' + def.id + ' left out:', err);
		return;
	}
	liveJointDefs.set(def.id, JSON.stringify(def));
	// 37-fx: limits, no self-collision, an ANGLE motor (a steering knuckle); 102b: slider limits (metres)
	if ((def.kind === 'revolute' || def.kind === 'prismatic') && Array.isArray(def.limits)) joint.setLimits?.(def.limits[0], def.limits[1]);
	if (def.contacts === false) joint.setContactsEnabled?.(false);
	if (def.kind === 'revolute' && def.motor) {
		if (Number.isFinite(def.motor.pos))
			joint.configureMotorPosition(def.motor.pos, def.motor.stiffness ?? 400, def.motor.damping ?? 40);
		else joint.configureMotorVelocity(def.motor.vel ?? 0, def.motor.maxForce ?? 100);
	}
	liveJoints.set(def.id, joint);
}
const tempJointQuat = new THREE.Quaternion();

/** 37-fx: the simulator follows the joint list mid-run — a new def is built, a removed one is
 * dropped (it used to hold until the next run, so Detach did nothing to a running world).
 * @param {any[]} list */
function syncLiveJoints(list) {
	if (!world) return;
	const ids = new Set(list.map((d) => d.id));
	for (const [id, joint] of liveJoints)
		if (!ids.has(id)) {
			dropLiveJoint(joint);
			liveJoints.delete(id);
			liveJointDefs.delete(id);
		}
	// 102b: an EDITED def (same id, new object — updateJoint / its undo / a peer's jointcreate) is
	// rebuilt from the current poses, which is how a mid-run edit takes effect with no restart
	for (const def of list) {
		const built = liveJointDefs.get(def.id);
		if (built && built !== JSON.stringify(def) && liveJoints.has(def.id)) {
			dropLiveJoint(liveJoints.get(def.id));
			liveJoints.delete(def.id);
			liveJointDefs.delete(def.id);
		}
	}
	list.forEach((def) => buildLiveJoint(def));
}

/** @param {any} joint */
function dropLiveJoint(joint) {
	try {
		// removing a BODY takes its joints with it — the handle may already be gone
		if (world && joint?.isValid?.() !== false) world.removeImpulseJoint(joint, true);
	} catch {
		/* already removed with its body */
	}
}

/** @type {any} primed for joint-break sparks (effectsBurst reaches moduleSDK: keep it dynamic) */
let effectsRef = null;
const breakPoint = new THREE.Vector3();

/**
 * 37-fx R12: a joint that leaves DURING a run is a break — sparks fly from its anchor and any
 * "On impact" emitter on either end fires. Runs on EVERY peer (each one applies the jointdelete
 * itself), visual-only and local, so it needs no message of its own; an edit-time detach is
 * quiet, and `sparks: false` on the joint keeps it so.
 * @param {any} def
 */
function jointBroke(def) {
	const live = liveJoints.get(def.id);
	if (live) {
		dropLiveJoint(live);
		liveJoints.delete(def.id);
		liveJointDefs.delete(def.id);
	}
	if (!get(simulating) && !get(remoteSimulating)) return;
	if (def.sparks === false) return;
	const group = get(objectsGroup);
	const a = group?.getObjectByProperty('uuid', def.a);
	const b = group?.getObjectByProperty('uuid', def.b);
	const end = a ?? b;
	if (!end) return;
	end.updateWorldMatrix(true, false);
	end.localToWorld(breakPoint.fromArray(a ? def.anchorA : def.anchorB));
	const fire = (/** @type {any} */ m) => m?.burst?.(breakPoint.toArray(), { kind: 'sparks' });
	if (effectsRef) fire(effectsRef);
	else import('./effectsBurst').then((m) => fire((effectsRef = m)));
	const t = (sessionNow() % 86400000) / 1000; // the flow tick's clock, as burstObjectParticles
	for (const object of [a, b])
		if (object && (object.userData?.particles?.mode === 'impact' || hasImpactEmitter(object.uuid)))
			applyBurst(object.uuid, t);
}
// a microtask, so a module cycle can never reach joints.js before it has finished evaluating
queueMicrotask(() => onJointRemoved(jointBroke));

/**
 * Apply a motor param to the live revolute joints touching the object (C2).
 *
 * B6: `side` narrows it. Until now ONE motor node drove EVERY revolute joint on
 * an object with the same velocity, so differential steering — the thing a
 * driving game is made of — could not be expressed at all. The side is read off
 * the joint's own OBJECT-local anchor, which is how the car module already
 * distinguishes its wheels.
 * @param {string} uuid @param {{vel: number, maxForce: number, side?: string}} motor
 */
function applyMotorParam(uuid, motor) {
	const side = motor.side ?? 'all';
	get(sceneJoints).forEach((def) => {
		if (def.kind !== 'revolute' || (def.a !== uuid && def.b !== uuid)) return;
		if (side !== 'all') {
			// the anchor on the side that is NOT this object is the wheel's offset
			const anchor = def.a === uuid ? def.anchorA : def.anchorB;
			const axis = side[1] === 'x' ? 0 : 2;
			const wanted = side[0] === '-' ? -1 : 1;
			const value = anchor?.[axis] ?? 0;
			if (Math.sign(value) !== wanted || value === 0) return;
		}
		const joint = liveJoints.get(def.id);
		joint?.configureMotorVelocity?.(motor.vel ?? 0, motor.maxForce ?? 100);
	});
}

/** The graph's LIVE-appliable params (angvel/motor + everything that forces a
 * collider rebuild — CL-A A2 widened this beyond angvel/motor). */
function liveParamsJson() {
	const group = get(objectsGroup);
	if (!group) return '';
	const params = collectParams(group);
	/** @type {Record<string, any>} */
	const out = {};
	Object.keys(params).forEach((uuid) => {
		const p = params[uuid];
		if (p.angvel || p.motor || p.collider || p.sensor || p.freeze || p.restitution != null || p.friction != null || p.mass != null || (p.group && p.group !== 'default') || p.collidesWith)
			out[uuid] = {
				angvel: p.angvel,
				motor: p.motor,
				shape: shapeKeyOf(p, group.getObjectByProperty('uuid', uuid))
			};
	});
	return JSON.stringify(out);
}

/** Re-apply live params to the running world (C2 angvel/motor; CL-A A2:
 * collider/sensor/freeze/material changes REBUILD the affected colliders
 * in place — no sim restart). */
function applyLiveParams() {
	const group = get(objectsGroup);
	if (!world || !group) return;
	const live = collectParams(group);
	bodies.forEach((entry) => {
		const p = live[entry.object.uuid];
		if (entry.mode === 'dynamic' && !entry.hold && p?.angvel)
			entry.body.setAngvel(angvelWorld(entry.object, p.angvel), true);
		// shape/material/sensor/freeze drift vs what the colliders were built
		// with -> rebuild this body's collider set live
		if (entry.shapeKey && entry.shapeKey !== shapeKeyOf(p ?? {}, entry.object))
			rebuildColliders(entry, p ?? {});
	});
	fixedShapeKeys.forEach((key, uuid) => {
		const next = shapeKeyOf(live[uuid] ?? {}, group.getObjectByProperty('uuid', uuid));
		if (key !== next) rebuildFixedColliders(uuid, live[uuid] ?? {});
	});
	Object.keys(live).forEach((uuid) => {
		if (live[uuid].motor) applyMotorParam(uuid, live[uuid].motor);
	});
}

/**
 * CL-A A2: live collider rebuild for a tracked (dynamic/kinematic) body —
 * removes the old collider set and rebuilds from the CURRENT object state,
 * keeping the body pose/velocity (and any joints) untouched.
 * @param {BodyEntry} entry @param {any} p collectParams entry
 */
function rebuildColliders(entry, p) {
	if (!world) return;
	entry.colliders.forEach((c) => {
		colliderOwner.delete(c.handle);
		world.removeCollider(c, true);
	});
	entry.colliders = [];
	const made = createCollidersFor(entry.object, entry.body, p ?? {}, entry.mode === 'dynamic', entry);
	// nothing of it is left: it stays where it broke
	entry.body.setEnabled(!!made);
	if (!made) entry.shapeKey = shapeKeyOf(p ?? {}, entry.object);
	if (entry.mode === 'dynamic') applyFreeze(entry.body, p?.freeze); // set OR clear
	// the write-back bookkeeping changed shape: refresh the deviation baseline
	entry.lastWritten.pos.copy(entry.object.position);
	entry.lastWritten.quat.copy(entry.object.quaternion);
}

/** CL-A A2: live collider rebuild for FIXED scenery (sensor toggles on a
 * static trigger volume are the common case). @param {string} uuid @param {any} p */
function rebuildFixedColliders(uuid, p) {
	if (!world) return;
	const body = fixedBodies.get(uuid);
	const object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
	if (!body || !object) return;
	(fixedColliders.get(uuid) ?? []).forEach((c) => {
		colliderOwner.delete(c.handle);
		world.removeCollider(c, true);
	});
	const built = createCollidersFor(object, body, p ?? {}, false, null);
	fixedColliders.set(uuid, built?.colliders ?? []);
	fixedShapeKeys.set(uuid, shapeKeyOf(p, object));
}

/**
 * CL-A A2: an Inspector setPhysics / remote objectparams 'physics' write
 * changed an object's collider-relevant params — rebuild live if a sim runs.
 * (userData.physics has no flowGraphs subscription, so callers poke this
 * directly; no-op unless simulating with a live body.) @param {string} uuid
 */
export function physicsShapeChanged(uuid) {
	if (!world || !get(simulating)) return false;
	const group = get(objectsGroup);
	if (!group) return false;
	const p = collectParams(group)[uuid] ?? {};
	const entry = bodies.find((e) => e.object.uuid === uuid);
	if (entry) {
		// 49 P1: a CCD pick needs no collider rebuild — the body just takes it
		if (entry.mode === 'dynamic' && entry.ccd !== p.ccd) {
			entry.ccd = p.ccd;
			entry.body.enableCcd(p.ccd ?? !!get(scenePhysicsDefaults).ccd);
		}
		// 102b: gravity scale + damping need no rebuild either — the live body takes them
		if (entry.mode === 'dynamic') applyBodyTuning(entry.body, p, get(scenePhysicsDefaults));
		if (entry.shapeKey === shapeKeyOf(p, entry.object)) return false;
		rebuildColliders(entry, p);
		return true;
	}
	if (fixedBodies.has(uuid)) {
		const object = group.getObjectByProperty('uuid', uuid);
		if (fixedShapeKeys.get(uuid) === shapeKeyOf(p, object)) return false;
		rebuildFixedColliders(uuid, p);
		return true;
	}
	return false;
}

/**
 * C1 discoverability: every object that would get physics params at sim start,
 * as display rows for the Inspector scene-mode "Physics" section. Pure read —
 * recomputed by the UI from objectsGroup/flowNodes/flowEdges changes.
 * @returns {{uuid: string, name: string, mode: 'dynamic'|'static'|'props', mass: number|null, flow: boolean}[]}
 */
export function listPhysicsObjects() {
	const group = get(objectsGroup);
	if (!group) return [];
	const params = collectParams(group);
	return group.children
		.filter((/** @type {any} */ o) => params[o.uuid])
		.map((/** @type {any} */ o) => {
			const p = params[o.uuid];
			return {
				uuid: o.uuid,
				name: o.name || o.type,
				mode: /** @type {'dynamic'|'static'|'props'} */ (
					p.forceStatic ? 'static' : p.mass != null ? 'dynamic' : 'props'
				),
				mass: p.mass ?? null,
				flow: !!p.flow
			};
		});
}

/**
 * Set/merge physics body params on ONE object's userData.physics — the shared
 * write path for the Inspector, quick actions and the AI set_physics tool.
 * Rides the existing 'props' history kind (undo/redo replays + re-broadcasts
 * free) and replicates via objectparams. Returns the new params, or null
 * when the object doesn't exist.
 * @param {string} uuid
 * @param {{mode?: 'auto'|'static'|'dynamic', mass?: number, restitution?: number,
 *   friction?: number, collider?: string, sensor?: boolean|null,
 *   freeze?: any, material?: string, group?: string|null,
 *   collidesWith?: string[]|null, colliderVerts?: number[],
 *   colliderPieces?: number[][], ccd?: boolean|null, gravityScale?: number|null,
 *   linearDamping?: number|null, angularDamping?: number|null}} patch — 36 X5: collision group + filter; 36 X3: a
 *   decomposed custom collider — 21-C4: sensor/freeze/material were
 *   missing from this type while the Inspector had been writing all three since
 *   CL-A (its collider row, its Sensor checkbox and its material presets), so any
 *   NEW caller passing them failed the type check for a param the function has
 *   always merged.
 * @returns {any|null}
 */
export function setPhysicsFor(uuid, patch) {
	const group = get(objectsGroup);
	const object = group?.getObjectByProperty('uuid', uuid);
	if (!object) return null;
	const before = object.userData.physics ? { ...object.userData.physics } : null;
	const next = { mode: 'auto', ...(object.userData.physics ?? {}), ...patch };
	// 49 P1: "Scene default" is the ABSENCE of the key, so a scene that never picked saves as before
	if (next.ccd == null) delete next.ccd;
	// 102b: the same rule for gravity scale and damping — null = back to the scene's value
	for (const key of BODY_TUNING_KEYS) if (next[key] == null) delete next[key];
	object.userData.physics = next;
	recordEntry({ kind: 'props', uuid, before: { physics: before }, after: { physics: next } });
	/** @type {any} */
	const peer = get(peers);
	peer?.send({ type: 'objectparams', parameter: 'physics', uuid, physics: next });
	pokeScene(); // collider viz re-syncs from the poke
	physicsShapeChanged(uuid); // CL-A A2: live mid-sim collider rebuild
	return next;
}

/**
 * C1 quick action: make the current selection dynamic (userData.physics mode
 * 'dynamic', mass 1 unless already set) — replicates via the existing
 * objectparams message and records a props undo entry per object.
 * @returns {number} objects updated
 */
export function enablePhysicsOnSelection() {
	const group = get(objectsGroup);
	const multi = get(selectedObjects);
	const primary = /** @type {any} */ (get(selectedObject));
	const uuids = multi?.length ? multi : primary?.uuid ? [primary.uuid] : [];
	let count = 0;
	uuids.forEach((/** @type {string} */ uuid) => {
		const object = group?.getObjectByProperty('uuid', uuid);
		if (!object) return;
		const next = setPhysicsFor(uuid, {
			mode: 'dynamic',
			mass: object.userData.physics?.mass ?? 1
		});
		if (next) count++;
	});
	if (count === 0) {
		showToast('Select an object first. Then Enable physics makes it fall and collide');
		return 0;
	}
	pokeScene();
	selectedObject.update((v) => v);
	showToast(count === 1 ? 'Physics enabled: dynamic, mass 1' : 'Physics enabled on ' + count + ' objects: dynamic, mass 1');
	return count;
}

/**
 * Start or stop the simulation. 78 F11: `{play: true}` = started BY Play (sim-on-play, a walk
 * level): a level made only of static colliders then runs as one — the player's world — instead of
 * being refused as "nothing to simulate". Any other argument (a menu passes its event) is ignored.
 * @param {any} [opts]
 */
export async function toggleSimulation(opts) {
	if (get(simulating)) {
		stopSimulation();
		return;
	}
	const busy = get(remoteSimulating);
	if (busy) {
		showToast(nameOf(busy) + ' is already simulating. One run at a time');
		return;
	}
	// 55 (41's physics research): AN AI AGENT'S PAGE NEVER STEPS THE WORLD. It renders at ~2 fps, and
	// the stepping peer feeds at most 0.25 s of sim time a frame — the whole session ran 4-6x slow.
	// Its control_simulation runs on the host (agent/hostRelay.js); a scene's sim-on-load or play waits
	// for a person to start it.
	if (!peerFacts.mayBeAuthority()) return;
	await startSimulation({ play: !!(opts && typeof opts === 'object' && opts.play === true) });
}

/** 78 F11: does any top-level object get a DYNAMIC body when a run starts? (what decides
 * whether Play may start an all-static level by itself — it never sets a crate falling that
 * the author did not ask to run) */
export function sceneHasDynamicBodies() {
	const group = get(objectsGroup);
	if (!group) return false;
	const params = collectParams(group);
	const locked = editedElsewhere();
	return Object.keys(params).some((u) => params[u].mass != null && !params[u].forceStatic && !locked.has(u));
}

/**
 * What a run leaves still: the objects somebody else is EDITING. A selection stays locked when its holder presses Play,
 * and a player edits nothing: a football its maker had made last stood still for the match once another page stepped it.
 * @returns {Set<string>}
 */
function editedElsewhere() {
	const modes = /** @type {Record<string, string>} */ (get(peerPlayModes) ?? {});
	const rows = /** @type {any[]} */ (get(lockedObjects)).filter(([holder]) => modes[holder] !== 'playing' && (!runFrom || holder !== runFrom));
	return new Set(rows.map((row) => row[1]));
}

/** An object left still at the start gets its body once nobody edits it any more: the run goes on with it. */
function freeHeldBodies() {
	if (!world || !heldOut.size) return;
	const edited = editedElsewhere();
	for (const uuid of [...heldOut]) {
		if (edited.has(uuid)) continue;
		heldOut.delete(uuid);
		const fixed = fixedBodies.get(uuid);
		if (fixed) {
			(fixedColliders.get(uuid) ?? []).forEach((c) => colliderOwner.delete(c.handle));
			world.removeRigidBody(fixed);
			fixedBodies.delete(uuid);
			fixedColliders.delete(uuid);
			fixedShapeKeys.delete(uuid);
		} else physicsRemoveBody(uuid);
		if (physicsAddBody(uuid)) noteRun([{ object: get(objectsGroup)?.getObjectByProperty('uuid', uuid) }], true);
		// its joints went with the old body
		for (const def of get(sceneJoints)) {
			if (def.a !== uuid && def.b !== uuid) continue;
			liveJoints.delete(def.id);
			liveJointDefs.delete(def.id);
			buildLiveJoint(def);
		}
	}
}

/** CL-A A5: apply (or clear) per-axis locks on a dynamic body.
 * @param {any} body @param {{rx?:boolean,ry?:boolean,rz?:boolean,px?:boolean,py?:boolean,pz?:boolean}|undefined} f */
function applyFreeze(body, f) {
	body.setEnabledRotations(!f?.rx, !f?.ry, !f?.rz, true);
	body.setEnabledTranslations(!f?.px, !f?.py, !f?.pz, true);
}

/** CL-A A2: change-detection key over everything that forces a collider
 * rebuild (shape kind, custom verts, sensor, freeze, materials, mass).
 * @param {any} p collectParams entry @param {any} object */
function shapeKeyOf(p, object) {
	const verts = object?.userData?.physics?.colliderVerts;
	const vertsKey = Array.isArray(verts)
		? verts.length + ':' + verts.reduce((/** @type {number} */ a, /** @type {number} */ b) => a + b, 0).toFixed(2)
		: null;
	// B4: the scene default is part of what a collider was BUILT with, so a change
	// to it has to read as drift here or applyLiveParams never rebuilds
	const sceneMaterial = get(scenePhysicsDefaults).material;
	return JSON.stringify({
		c: p?.collider ?? null,
		v: vertsKey,
		sm: [sceneMaterial.friction, sceneMaterial.restitution],
		s: !!p?.sensor,
		f: p?.freeze ?? null,
		r: p?.restitution ?? null,
		fr: p?.friction ?? null,
		m: p?.mass ?? null,
		cs: p?.colliderScale ?? null, // CL-C: node shape scale
		g: p?.group ?? null, // 36 X5: collision group + filter
		cw: p?.collidesWith ?? null,
		src: p?.colliderSource ?? null, // CL-C: 'object' shape source uuid
		b: softNow()?.standing.get(object?.uuid)?.rev // E7: what of it still stands
	});
}

/** CL-C: node params may hull ANOTHER object ('object' source) and scale the
 * shape — resolve those extras into the shared spec. 36 X2: `dynamic` turns an
 * exact (trimesh) pick into its hull. @param {any} object @param {any} p @param {boolean} dynamic */
function specOf(object, p, dynamic) {
	const left = softNow()?.standing.get(object?.uuid);
	if (left) return left.spec(object); // broken in this run: the pieces that stand, or nothing
	const sourceObject = p?.colliderSource
		? get(objectsGroup)?.getObjectByProperty('uuid', p.colliderSource)
		: null;
	const nested = !!object?.parent && object.parent !== get(objectsGroup);
	return colliderSpecOf(object, p?.collider, { sourceObject, scale: p?.colliderScale, dynamic, nested });
}

/** 36 X2: the toast for a spec that could not be built as asked. @param {any} spec @param {any} p @param {any} object */
function fallbackMessage(spec, p, object) {
	const name = '"' + (object.name || object.type) + '"';
	if (spec.reason === 'dynamic')
		return 'Exact mesh collider is for static bodies. ' + name + ' is dynamic, so it uses a convex hull';
	if (spec.asked === 'compound') return 'Per-part collider unavailable for ' + name + ' (' + spec.reason + '), using one box';
	const what = p?.collider === 'custom' ? 'Custom collider' : spec.reason ? 'Exact mesh collider' : 'Convex hull';
	return what + ' unavailable for ' + name + (spec.reason ? ' (' + spec.reason + ')' : '') + ', using a box';
}

/**
 * CL-A A1/A2: build + attach the collider set for one body from the shared
 * colliderSpec, placed RELATIVE to the body's CURRENT pose — identity at sim
 * start (byte-identical to the old inline construction), and on a live
 * mid-sim rebuild the body pose is untouched so joints and velocities
 * survive. Hull/custom pieces get the object rotation baked into the verts
 * (identity-start convention, C3); primitives carry it on the desc.
 * Updates entry offset/initialQuat bookkeeping + colliderOwner.
 * @param {any} object @param {any} body @param {any} p params entry
 * @param {boolean} dynamic @param {BodyEntry | null} entry
 * @param {any=} knownSpec spec already computed by the caller
 * @returns {{colliders: any[], spec: any} | null}
 */
function createCollidersFor(object, body, p, dynamic, entry, knownSpec) {
	const spec = knownSpec ?? specOf(object, p, dynamic);
	if (!spec) return null;
	if (spec.fallback) showToast(fallbackMessage(spec, p, object));
	const t = body.translation();
	const r = body.rotation();
	const bodyQuat = new THREE.Quaternion(r.x, r.y, r.z, r.w);
	const invBody = bodyQuat.clone().invert();
	const bodyPos = new THREE.Vector3(t.x, t.y, t.z);
	/** world point -> body-local @param {any} world */
	const localOf = (world) => world.clone().sub(bodyPos).applyQuaternion(invBody);
	const relQuat = invBody.clone().multiply(spec.quat); // object rotation in the body frame
	/** 36-sim I1: the same shapes in the body frame, for the buoyancy samples
	 * @type {{kind: string, he: {x: number, y: number, z: number}, t: number[], q: number[]}[]} */
	const buoyParts = [];
	// hull/custom/trimesh pieces are scale-baked around the OBJECT ORIGIN (the
	// relative rotation is baked per-vert, the origin offset rides the desc);
	// primitives sit at the AABB centre (36 X2: lifted into colliderDescs.js)
	const origin = localOf(object.position);
	const center = localOf(spec.center);
	/** @type {Map<any, number>} */
	const massShares = new Map();
	const descs = colliderDescsFor(RAPIER, spec, {
		origin,
		center,
		relQuat,
		onHull: dynamic ? (/** @type {Float32Array} */ baked) => buoyParts.push(hullPart(baked, origin)) : undefined,
		// a per-part collider shares the body's mass by each part's size, so a lamp on a car weighs little
		onPiece:
			dynamic && spec.kind === 'compound'
				? (/** @type {any} */ desc, /** @type {any} */ piece) => massShares.set(desc, pieceVolume(piece.verts))
				: undefined
	});
	let shareTotal = 0;
	massShares.forEach((v) => (shareTotal += v));
	if (dynamic && !buoyParts.length)
		buoyParts.push({
			kind: spec.pieces ? 'box' : spec.kind,
			he: spec.halfExtents,
			t: [center.x, center.y, center.z],
			q: [relQuat.x, relQuat.y, relQuat.z, relQuat.w]
		});
	/** @type {any[]} */
	const colliders = [];
	// B4: the SCENE default material fills in wherever the object says nothing —
	// "make this whole scene rubber" as ONE control. The per-object value still
	// wins, so every existing scene is byte-identical (its default is null/null).
	const sceneMaterial = get(scenePhysicsDefaults).material;
	descs.forEach((desc) => {
		const restitution = p?.restitution ?? sceneMaterial.restitution;
		const friction = p?.friction ?? sceneMaterial.friction;
		if (restitution != null) desc.setRestitution(restitution);
		if (friction != null) desc.setFriction(friction);
		if (dynamic)
			desc.setMass(
				shareTotal > 0 ? ((p.mass ?? 1) * (massShares.get(desc) ?? 0)) / shareTotal : (p.mass ?? 1) / descs.length
			);
		// PFX-C: dynamics report contact starts; CL-A: sensors need events too
		if (dynamic || p?.sensor) desc.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
		if (p?.sensor) desc.setSensor(true);
		// 36 X5: every collider carries its groups — the default (in Default,
		// colliding with everything) behaves exactly as no groups at all, and it
		// has to be explicit or a default body (rapier: member of EVERY group)
		// would slip through any filter that names one group
		desc.setCollisionGroups(interactionGroups(p?.group ?? 'default', p?.collidesWith));
		/** @type {any} */
		let collider;
		try {
			collider = world.createCollider(desc, body);
		} catch {
			// a hull with no volume: the thing stands on its other parts
			return;
		}
		colliders.push(collider);
		colliderOwner.set(collider.handle, { uuid: object.uuid, entry, sensor: !!p?.sensor, object });
	});
	// write-back bookkeeping, generalized to any body pose: at sim start (body
	// world-aligned) these equal the classic values (objPos-center / objQuat)
	if (entry) {
		// primitives at start: objPos - center; hulls at start: 0 (body sits at
		// the object origin); mid-sim rebuilds: whatever keeps the pose fixed
		entry.offset = localOf(object.position);
		entry.initialQuat = invBody.clone().multiply(object.quaternion);
		entry.colliders = colliders;
		entry.fresh = false; // new colliders carry no hook yet
		entry.hull = !!spec.pieces;
		entry.shapeKey = shapeKeyOf(p, object);
		// 36-sim I1: rebuilt with the colliders, so a mid-sim shape swap floats right
		entry.buoy = dynamic && buoyParts.length ? bodySamples(buoyParts) : undefined;
	}
	return { colliders, spec };
}

/** the volume of a piece's bounding box, floored so a flat part still weighs something @param {Float32Array} verts */
function pieceVolume(verts) {
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < verts.length; i += 3)
		for (let a = 0; a < 3; a++) {
			if (verts[i + a] < min[a]) min[a] = verts[i + a];
			if (verts[i + a] > max[a]) max[a] = verts[i + a];
		}
	return Math.max(max[0] - min[0], 0.02) * Math.max(max[1] - min[1], 0.02) * Math.max(max[2] - min[2], 0.02);
}

/**
 * 36-sim I1: a baked hull piece as a buoyancy part — its AABB in the body frame (the
 * sampler scales the AABB volume down to a hull's typical fill).
 * @param {Float32Array} baked body-frame-rotated verts @param {THREE.Vector3} origin
 */
function hullPart(baked, origin) {
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (let i = 0; i < baked.length; i += 3)
		for (let a = 0; a < 3; a++) {
			if (baked[i + a] < min[a]) min[a] = baked[i + a];
			if (baked[i + a] > max[a]) max[a] = baked[i + a];
		}
	return {
		kind: 'hull',
		he: { x: (max[0] - min[0]) / 2, y: (max[1] - min[1]) / 2, z: (max[2] - min[2]) / 2 },
		t: [origin.x + (min[0] + max[0]) / 2, origin.y + (min[1] + max[1]) / 2, origin.z + (min[2] + max[2]) / 2],
		q: [0, 0, 0, 1]
	};
}

/**
 * B7: ONE body constructor, called from BOTH sim start and `physicsAddBody`.
 *
 * There was no mid-sim creation path at all before this: `startSimulation` walked
 * `group.children` exactly once, so an object created during a run was inert. Rather
 * than a second, drifting copy of the construction, the block moved here VERBATIM —
 * which matters because it encodes four conventions that are not obvious from outside:
 * every body starts WORLD-ALIGNED with `initialQuat` compensating (revolute joints
 * require one axis valid in both bodies' local frames, C3), hull/custom bodies sit at
 * the OBJECT ORIGIN while primitives sit at the AABB centre, sleep is OFF for dynamics
 * (a kinematic platform moving under a sleeping body never wakes it), and a
 * flow-ANIMATED non-dynamic object becomes a kinematic platform.
 *
 * Returns null for anything with no collider spec (lights, empties). `entry` is null for
 * a FIXED body: BodyEntry only exists for dynamic/kinematic, which is the same split the
 * `fixedBodies`/`fixedColliders` maps encode.
 * @param {any} object @param {any} p collectParams entry
 * @param {{dynamic: boolean, kinematic: boolean, spec?: any}} opts
 * @returns {{entry: BodyEntry|null, body: any, colliders: any[], spec: any} | null}
 */
function createBodyFor(object, p, opts) {
	// CL-A A1: the shape measurement + hull/custom vert extraction live in
	// colliderSpec.js (ONE source of truth, shared with the collider viz).
	// Colliders stay ORIENTED: primitives fit the LOCAL AABB (rotation stripped
	// for the measure) and carry the rotation on the desc; hull/custom pieces
	// bake it into the verts — so every body starts WORLD-ALIGNED.
	// 36-sim + 36 X5 (union, 36-int-122): a WATER VOLUME (W1: userData.water) is never a solid
	// lid — collectParams puts it in the Water group, which is always a SENSOR, so bodies fall
	// in (buoyancy comes from the water itself) and On Enter / On Exit still fire on it.
	const { dynamic, kinematic } = opts;
	if (isSoft(object)) return null; // a curtain is no board: cloth and ropes move in a world of their own
	const spec = opts.spec ?? specOf(object, p, dynamic);
	if (!spec) return null; // lights/empties
	// hull/custom bodies sit at the OBJECT ORIGIN (verts are origin-relative);
	// primitives at the AABB center (center-offset bookkeeping)
	const at = spec.pieces ? object.position : spec.center;
	// sleep OFF for dynamics: a kinematic platform moving UNDER a sleeping
	// body never wakes it (existing contact, unchanged normal) — the resting
	// box would ignore the spinning slab; broadcasts gate on movement instead
	const bodyDesc = (dynamic
		? RAPIER.RigidBodyDesc.dynamic().setCanSleep(false)
		: kinematic
			? RAPIER.RigidBodyDesc.kinematicPositionBased()
			: RAPIER.RigidBodyDesc.fixed()
	).setTranslation(at.x, at.y, at.z);
	// B4: scene damping defaults — the knob that turns a jittery tower stable
	// and stops crates sliding forever. Dynamics only: a kinematic body's motion
	// is prescribed and a fixed one has none.
	// 102b: an object's own damping / gravity scale wins over the scene's (absent = as before).
	if (dynamic) {
		const tuning = bodyTuningOf(p, get(scenePhysicsDefaults));
		bodyDesc.setLinearDamping(tuning.linear);
		bodyDesc.setAngularDamping(tuning.angular);
		if (tuning.gravityScale !== 1) bodyDesc.setGravityScale(tuning.gravityScale);
	}
	const body = world.createRigidBody(bodyDesc);
	// B4: no CCD by default, and a 20 m/s throw moves 0.33 m per step — thin
	// walls tunnel, which is precisely the throw gesture's failure mode.
	// 49 P1: a body's own pick (userData.physics.ccd) wins over the scene's.
	const ccd = dynamic && typeof p?.ccd === 'boolean' ? p.ccd : undefined;
	if (dynamic && (ccd ?? get(scenePhysicsDefaults).ccd)) body.enableCcd(true);
	/** @type {BodyEntry} */
	const entry = {
		object,
		body,
		offset: new THREE.Vector3(),
		initialQuat: object.quaternion.clone(),
		mode: /** @type {'dynamic'|'kinematic'} */ (dynamic ? 'dynamic' : 'kinematic'),
		hull: false,
		hold: /** @type {'user'|'external'|null} */ (null),
		holdUntil: 0,
		samples: /** @type {any[]} */ ([]),
		colliders: /** @type {any[]} */ ([]),
		fresh: false,
		shapeKey: '',
		ccd,
		// the pose WE last wrote — a deviation means someone else (a peer's
		// move applier, undo, an AI edit) wrote the object mid-sim
		lastWritten: { pos: object.position.clone(), quat: object.quaternion.clone() }
	};
	const tracked = dynamic || kinematic;
	const built = createCollidersFor(object, body, p ?? {}, dynamic, tracked ? entry : null, spec);
	if (dynamic && p?.freeze) applyFreeze(body, p.freeze); // CL-A A5
	return { entry: tracked ? entry : null, body, colliders: built?.colliders ?? [], spec };
}

/**
 * B7: the bookkeeping half of createBodyFor — which array/map a fresh body belongs in,
 * plus the two things only a DYNAMIC body owes: a `beforeStates` row (the sim-start pose
 * that Reset, `stopSimulation`'s undo entry and out-of-bounds RESPAWN all read) and a
 * suspended animation effect when it is also flow-animated (dynamic wins for the run).
 * @param {any} object @param {any} p @param {{entry: BodyEntry|null, body: any, colliders: any[]}} made
 */
function trackBody(object, p, made) {
	const { entry, body, colliders } = made;
	if (entry?.mode === 'dynamic') {
		// dynamic wins over an animation: suspend the effect for the run. First, for that puts the object where it was
		// built: what Stop gives back is that place, not a moment of the animation
		if (isAnimatedTarget(object.uuid)) {
			suspendAnimation(object.uuid);
			suspendedForRun.push(object.uuid);
		}
		beforeStates.push({ uuid: object.uuid, before: transformOf(object) });
		bodies.push(entry);
	} else if (entry) {
		bodies.push(entry);
	} else {
		fixedBodies.set(object.uuid, body); // a joint may pin something to it (P-B)
		fixedColliders.set(object.uuid, colliders);
		fixedShapeKeys.set(object.uuid, shapeKeyOf(p, object));
	}
	return entry;
}

/**
 * B7: a body for an object that appeared AFTER the run started (the spawner; anything
 * else that creates mid-sim). Everything it needs beyond `createBodyFor` is bookkeeping
 * the sim-start loop also does, which is why they share `trackBody`.
 *
 * Deliberately does NOT touch the ground: `groundHandle` is compared BY VALUE in
 * `queueContact` and rapier reuses small integer handles, so the only safe things to do
 * with it are build it once per run and set it to -1 when disabled (see `buildGround`).
 * A fresh collider here can never alias it because the ground's handle is never freed
 * for the life of the world.
 * @param {string} uuid @returns {boolean} did a body appear?
 */
export function physicsAddBody(uuid) {
	if (!world || !get(simulating)) return false;
	const group = get(objectsGroup);
	const object = group?.getObjectByProperty('uuid', uuid);
	if (!object) return false;
	// idempotent: a second call for the same object would leave two bodies fighting
	// over one transform, and the write-back would alternate between them
	if (bodies.some((e) => e.object.uuid === uuid) || fixedBodies.has(uuid)) return false;
	const p = collectParams(group)[uuid] ?? {};
	const locked = editedElsewhere();
	// the same eligibility test startSimulation runs, minus the "nothing has physics,
	// simulate the selection" fallback — that is a start-up affordance, not a rule
	const dynamic = p.mass != null && !p.forceStatic && !locked.has(uuid);
	if (p.mass != null && !p.forceStatic && !dynamic) heldOut.add(uuid);
	const kinematic = !dynamic && isAnimatedTarget(uuid);
	const made = createBodyFor(object, p, { dynamic, kinematic });
	if (!made) return false;
	trackBody(object, p, made);
	// applyLiveParams' angvel pass ran before this body existed
	if (dynamic && p.angvel && made.entry)
		made.entry.body.setAngvel(angvelWorld(object, p.angvel), true);
	// `liveSnapshot` is deliberately NOT refreshed here. It is a whole-scene digest, so
	// refreshing it per spawn is O(objects) per copy — and being stale costs nothing: the
	// new body's shapeKey was just computed from those same params, so the one extra
	// applyLiveParams the next graph edit triggers finds no drift and rebuilds nothing.
	return true;
}

/** 107: what the last start did on its own — the selection fallback body (mass 1) — and which flow-animated
 * objects physics moves instead of their flow motion (Spin, Orbit …) for this run @type {string|null} */
let startFallback = null;
export function simStartReport() {
	return { fallback: startFallback, overridden: [...suspendedForRun] };
}

/** starts of other peers followed here: one that arrives while our own start still loads the engine replaces ours */
let startsHeard = 0;

/** 78 F25: `handoff` = this peer takes over a run a slower initiator handed it (the bodies'
 * velocities and the run's original start poses ride along).
 * @param {{play?: boolean, handoff?: {from: string, velocities: Record<string, number[]>, before: Record<string, any>, paused?: boolean}}} [opts] */
async function startSimulation(opts = {}) {
	const scene = sceneRuns;
	const heard = startsHeard;
	startFallback = null;
	const group = get(objectsGroup);
	/** @type {any} */
	const peer = get(peers);
	if (!group) return;
	await warmup();
	// 48 B1: the scatter collider builders (dynamic: terrainSurface pulls three-heavy render code)
	if (!scatterBuild) [scatterRuntime, scatterBuild] = await Promise.all([import('./terrainSurface'), import('./scatterColliders')]);
	if (scene !== sceneRuns) return; // another scene was opened meanwhile: this run belonged to the one that is gone
	if (get(simulating)) return; // a second press while the engine loaded: one world
	// Two people press Play at once: the other start arrived while the engine loaded here, so that run is the one we follow.
	// Starting ours late took the run away again seconds later, also after it had been stopped.
	if (!opts.handoff && heard !== startsHeard) return;

	// Spawned copies live for ONE run. A host that reloaded gets the old run's back from its guests, and a new run would
	// deal its own beside them. A run that only moves to this peer (`handoff`) keeps them, and so does another peer's.
	if (!opts.handoff && !get(remoteSimulating)) removeTransientObjects();

	const params = collectParams(group);
	runFrom = opts.handoff?.from || null;
	const locked = editedElsewhere();
	let dynamicUuids = Object.keys(params).filter(
		(u) => params[u].mass != null && !params[u].forceStatic && !locked.has(u)
	);
	heldOut = new Set(Object.keys(params).filter((u) => params[u].mass != null && !params[u].forceStatic && locked.has(u)));
	// 78 F11: A LEVEL IS STATIC COLLIDERS AND A PLAYER. Started by Play, while playing, or with a
	// Character Controller in the scene, a run with no dynamic body is the player's world (walls,
	// floors, sensors) — not "nothing to simulate", and never the selection fallback below (which
	// would turn the platform you last placed into a falling crate the moment you press Play).
	const levelRun = opts.play === true || get(isLocked) === true || get(charControl) !== null || !!opts.handoff || softNow()?.hasSoft();
	if (dynamicUuids.length === 0 && !levelRun) {
		const selected = get(selectedObject);
		// 33 P2: never a FUNCTIONAL pack item (a door, a chest): its colliders are the frame
		// slabs + the followed moving parts, and as the fallback body it fell over and took
		// every click as a carry. `selectedObject` is sticky, so the door just placed (and
		// deselected) was exactly what this picked.
		// mcp-fix: only a top-level object gets a body, so a selection inside a group would start an empty world
		if (selected && !selected.userData?.behavior && selected.parent === group && !locked.has(selected.uuid)) {
			params[selected.uuid] = { ...(params[selected.uuid] ?? {}), mass: 1 };
			delete params[selected.uuid].forceStatic;
			dynamicUuids = [selected.uuid];
			startFallback = selected.uuid; // 107: control_simulation says so (the toast is all a person gets)
			showToast(
				'No objects have physics yet. Simulating the selected object with mass 1. Make it permanent in Inspector ▸ Physics.'
			);
		} else {
			showToast(
				'Nothing to simulate: enable physics on an object first (select it → Inspector ▸ Physics, or wire a Mass node)'
			);
			return;
		}
	}

	// CL-A A6: scene gravity is a replicated singleton (scenePhysics.js); the
	// live subscription below applies mid-sim changes on the stepping peer
	world = RAPIER.simWorld(get(sceneGravity));
	worldSteps = 0;
	groundCollider = null;
	groundHandle = -1;
	groundColliders = []; // the old world's colliders died with it
	groundHandles = new Set();
	buildGround(get(scenePhysicsGround));
	eventQueue = new RAPIER.EventQueue(true);
	colliderOwner = new Map();
	lastImpactAt = new Map();
	lastAnyImpactAt = new Map();
	pendingImpacts = [];
	// 36 X2: static/kinematic scenery may pick the EXACT mesh (ColliderDesc.trimesh,
	// colliderSpec kind 'trimesh'); terrain from a heightfield is still deferred.
	bodies = [];
	stepTimes = []; // 26-E: a new run's cost is not the last run's
	beforeStates = [];
	suspendedForRun = [];
	fixedBodies = new Map();
	fixedColliders = new Map();
	fixedShapeKeys = new Map();

	group.children.forEach((/** @type {any} */ object) => {
		const p = params[object.uuid];
		const dynamic = !!p && p.mass != null && dynamicUuids.includes(object.uuid);
		// flow-animated objects (not dynamic) become KINEMATIC platforms: the
		// flow pose feeds the body each step so rapier derives their velocity
		const kinematic = !dynamic && isAnimatedTarget(object.uuid);
		// B7: the construction itself lives in createBodyFor, shared with
		// physicsAddBody — see the conventions listed there
		const made = createBodyFor(object, p, { dynamic, kinematic });
		if (!made) return; // lights/empties
		trackBody(object, p, made);
	});
	// a trigger inside a group: its own fixed pass-through body where it stands at the start
	for (const [uuid, p] of Object.entries(params)) {
		if (!p?.nested) continue;
		const object = group.getObjectByProperty('uuid', uuid);
		if (!object || object.parent === group) continue;
		const made = createBodyFor(object, p, { dynamic: false, kinematic: false });
		if (made) trackBody(object, p, made);
	}

	// 48 B1: every scatter set with a collider becomes static colliders, one per instance
	scatterBodies = new Map();
	syncScatterColliders();

	// P-B: build rapier impulse joints from the replicated defs. Anchors are
	// OBJECT-local at attach time -> world -> BODY-local. EVERY body (box and
	// hull alike, C3) starts with IDENTITY rotation (initialQuat compensates),
	// so body-local = world - translation and ONE world-space axis is valid in
	// both bodies' local frames — which rapier's revolute() requires.
	liveJoints = new Map();
	liveJointDefs.clear(); // 102b
	get(sceneJoints).forEach((def) => buildLiveJoint(def));

	// C2: initial angular velocities + graph-driven motors (needs liveJoints).
	// Node params win over a joint def's own motor — applied last.
	applyLiveParams();

	// C2: LIVE re-apply — editing an Angular Velocity / Motor node mid-sim
	// (local slider drag or a peer's replicated nodechange) re-applies on the
	// stepping peer. Change-detected on the physics params only, so node drags
	// (position updates also fire flowNodes) never touch the world.
	groundSubPrimed = false;
	defaultsSubPrimed = false;
	liveSnapshot = liveParamsJson();
	const onGraphChange = () => {
		if (!world) return;
		const snap = liveParamsJson();
		if (snap === liveSnapshot) return;
		liveSnapshot = snap;
		applyLiveParams();
	};
	liveUnsubs = [
		flowGraphs.subscribe(onGraphChange), // H1: sees every graph
		sceneJoints.subscribe(syncLiveJoints), // 37-fx: joints added / detached mid-run
		lockedObjects.subscribe(freeHeldBodies),
		peerPlayModes.subscribe(freeHeldBodies),
		sceneRevision.subscribe(() => syncScatterColliders()), // 48 B1: a set edited / undone mid-run
		// A6: gravity applies live (world.gravity is a plain setter; dynamics
		// never sleep, so they notice immediately)
		sceneGravity.subscribe((g) => {
			if (world) world.gravity = { x: 0, y: g, z: 0 };
		}),
		// B4: the ground swaps mid-sim (joints, velocities and resting contacts all
		// survive — a resting body can drop up to 0.1 m for one frame, which is the
		// documented cost of not restarting the run)
		scenePhysicsGround.subscribe((cfg) => {
			// a store subscription fires immediately, and world create just built the
			// ground with this very config — skip that one, then track every change
			if (!groundSubPrimed) {
				groundSubPrimed = true;
				return;
			}
			if (world) buildGround(cfg);
		}),
		// B4: damping/CCD/material apply to the live bodies. timeScale needs no
		// hook at all — step() reads it per frame.
		scenePhysicsDefaults.subscribe((defaults) => {
			if (!world) return;
			if (!defaultsSubPrimed) {
				defaultsSubPrimed = true;
				return; // the bodies were just built with these values
			}
			// 102b: a body with its own damping keeps it; the rest follow the scene
			const own = collectParams(get(objectsGroup));
			bodies.forEach((entry) => {
				if (entry.mode !== 'dynamic') return;
				applyBodyTuning(entry.body, own[entry.object.uuid], defaults);
				entry.body.enableCcd(entry.ccd ?? !!defaults.ccd); // 49 P1: an own pick stays
			});
			// a material change is collider state, so it rides the shapeKey drift
			// path that already exists for the per-object values
			applyLiveParams();
		})
	];

	// 78 F25: A HANDED-OVER RUN CONTINUES, it does not restart. Every body carries on with the
	// velocity it had on the old initiator, and the run keeps ITS start poses, so Stop's undo
	// entry and Reset still go back to where the run began rather than to the handoff moment.
	if (opts.handoff) {
		const { velocities, before } = opts.handoff;
		bodies.forEach((entry) => {
			const v = velocities?.[entry.object.uuid];
			if (entry.mode !== 'dynamic' || !Array.isArray(v) || v.length !== 6 || !v.every(Number.isFinite)) return;
			entry.body.setLinvel({ x: v[0], y: v[1], z: v[2] }, true);
			entry.body.setAngvel({ x: v[3], y: v[4], z: v[5] }, true);
		});
		beforeStates.forEach((row) => {
			const start = before?.[row.uuid] ?? runStartOf(row.uuid);
			if (start) row.before = { ...row.before, ...start };
		});
	}
	noteRun(beforeStates.map((row) => ({ object: group?.getObjectByProperty('uuid', row.uuid), pose: row.before })), !!opts.handoff);

	simulating.set(true);
	// host-away-followups: a run handed over paused (its host went away while it was paused) stays paused here
	simPaused.set(opts.handoff?.paused === true);
	releaseWalker(true); // mac-play-stop-walls: the world is back — a held player walks again once it has stepped
	// phone-host-handoff: a run that moves house (handoff, succession) is one epoch above the highest seen and keeps
	// the world from the page it left; a person's own Play keeps the epoch, so a race of two presses is the lower-id rule
	myEpoch = seenEpoch = startEpoch(seenEpoch, !!opts.handoff);
	resumeHoldUntil = 0;
	if (peer) peer.send({ type: 'simulate', running: true, epoch: myEpoch, ...(opts.handoff ? { handoff: true } : {}), ...(get(simPaused) ? { paused: true } : {}) });
	lastStep = filmMs();
	lastStepEnd = 0;
	accumulator = 0;
	resetPace();
	setPostTick(step); // steps at the end of every flowRuntime tick
	ensurePaceTimer();
	// 78 F25: a spectator that held on to the old initiator under the lower-id verdict (its stop
	// had not landed when our start did) adopts us from this second start
	if (opts.handoff && peer)
		setTimeout(() => {
			if (get(simulating) && peer) peer.send({ type: 'simulate', running: true, paused: get(simPaused), epoch: myEpoch, handoff: true });
		}, 1000);
}

/**
 * B4: the scene ground, as an OWNED unit — build, swap and remove all go through
 * here, at world create and from the live subscription.
 *
 * groundHandle is compared BY VALUE in queueContact and rapier reuses small
 * integer handles, so leaving a stale one behind when the ground is disabled can
 * ALIAS a real collider and silently swallow that body's impacts. The disabled
 * path sets it to -1 explicitly, which no live handle can equal.
 *
 * The collider is a 0.2 m thick slab translated so its TOP FACE lands exactly on
 * cfg.height (rapier cuboids measure half-extents from their centre). It stays
 * out of colliderOwner, so both event paths keep skipping it as they always did.
 * @param {any} cfg scenePhysicsGround
 */
function buildGround(cfg) {
	if (!world || !RAPIER) return false;
	for (const c of groundColliders) world.removeCollider(c, true);
	groundColliders = [];
	groundHandles = new Set();
	groundCollider = null;
	groundHandle = -1;
	groundHolesKey = '';
	if (!cfg?.enabled) return false;
	// 36-fb-water F12: a pool sunk into the ground must not have the ground as its LID
	const height = cfg.height ?? 0;
	ensureWaterRoot(get(objectsGroup));
	beginWaterFrame();
	const holes = waterHoles(currentWaterVolumes(), height);
	groundHolesKey = holesKey(holes);
	setLiveGroundHoles(holes);
	for (const slab of groundSlabs(height, holes)) {
		const desc = RAPIER.ColliderDesc.cuboid(slab.hx, GROUND_THICK / 2, slab.hz).setTranslation(slab.cx, slab.top - GROUND_THICK / 2, slab.cz);
		if (cfg.friction != null) desc.setFriction(cfg.friction);
		if (cfg.restitution != null) desc.setRestitution(cfg.restitution);
		const c = world.createCollider(desc);
		groundColliders.push(c);
		groundHandles.add(c.handle);
	}
	groundCollider = groundColliders[0] ?? null;
	groundHandle = groundCollider ? groundCollider.handle : -1;
	return true;
}

/** 36-fb-water F12: water moved, appeared or went (once per step, cheap) — re-cut the ground */
function syncGroundHoles() {
	if (!world || !groundCollider) return;
	const cfg = get(scenePhysicsGround);
	const key = holesKey(waterHoles(currentWaterVolumes(), cfg.height ?? 0));
	if (key !== groundHolesKey) buildGround(cfg);
}

/**
 * 48 B1: the scatter's colliders follow the replicated `terrainScatter` blocks. ONE fixed body
 * per scattered terrain (at the world origin: the descs carry world poses), rebuilt only when
 * the terrain's block object changed — every write (brush, Inspector, undo, a peer) installs a
 * new one, so an unrelated scene poke costs one Map lookup per terrain. A set whose Library
 * model is still loading has no shape yet (`pending`), so it is retried until the model lands.
 * STATIC by design (the brief): a moving or dynamic terrain does not carry its scatter along.
 */
function syncScatterColliders() {
	if (!world || !RAPIER || !scatterRuntime || !scatterBuild) return;
	const group = get(objectsGroup);
	/** @type {Set<string>} */
	const live = new Set();
	let pending = false;
	group?.traverse((/** @type {any} */ o) => {
		const block = o.userData?.terrainScatter;
		if (!block) return;
		live.add(o.uuid);
		const had = scatterBodies.get(o.uuid);
		if (had && had.block === block && !had.pending) return;
		if (had) dropScatterBody(o.uuid);
		const { sets, pending: waiting } = scatterRuntime.scatterPhysicsSets(o);
		pending ||= waiting;
		o.updateWorldMatrix(true, false);
		const descs = sets.length ? scatterBuild.terrainScatterDescs(RAPIER, sets, o.matrixWorld) : [];
		if (!descs.length && !waiting) {
			if (had) scatterBodies.delete(o.uuid);
			return;
		}
		const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
		const sceneMaterial = get(scenePhysicsDefaults).material;
		const groups = interactionGroups('default');
		for (const desc of descs) {
			if (sceneMaterial.friction != null) desc.setFriction(sceneMaterial.friction);
			if (sceneMaterial.restitution != null) desc.setRestitution(sceneMaterial.restitution);
			desc.setCollisionGroups(groups);
			const collider = world.createCollider(desc, body);
			// a hit reads as the TERRAIN (On Impact / impacts name the object the rock belongs to)
			colliderOwner.set(collider.handle, { uuid: o.uuid, entry: null, sensor: false, object: o });
		}
		scatterBodies.set(o.uuid, { body, block, pending: waiting, count: descs.length });
	});
	for (const uuid of [...scatterBodies.keys()]) if (!live.has(uuid)) dropScatterBody(uuid);
	if (pending && !scatterRetry)
		scatterRetry = setTimeout(() => {
			scatterRetry = null;
			syncScatterColliders();
		}, 500);
}

/** @param {string} uuid */
function dropScatterBody(uuid) {
	const had = scatterBodies.get(uuid);
	if (!had) return;
	scatterBodies.delete(uuid);
	if (!world) return;
	for (let i = 0; i < had.body.numColliders(); i++) colliderOwner.delete(had.body.collider(i).handle);
	world.removeRigidBody(had.body);
}

/**
 * B4: a body leaves the world. Delete needs it now; B7's spawner gets its
 * inverse for free. Leaves the OBJECT alone — the caller decides whether the
 * scene keeps it. @param {string} uuid
 */
export function physicsRemoveBody(uuid) {
	if (!world) return false;
	const index = bodies.findIndex((e) => e.object.uuid === uuid);
	if (index === -1) return false;
	const entry = bodies[index];
	entry.colliders.forEach((c) => colliderOwner.delete(c.handle));
	world.removeRigidBody(entry.body);
	bodies.splice(index, 1);
	beforeStates = beforeStates.filter((b) => b.uuid !== uuid);
	// B7: a recycling spawner removes bodies for the whole run, so the per-uuid impact
	// cooldown would grow without bound. Purging is also strictly correct — a uuid is
	// never reused, so a surviving row could only ever suppress nothing.
	lastImpactAt.delete(uuid);
	lastAnyImpactAt.delete(uuid);
	return true;
}

/**
 * A dynamic body back where the run began, at rest: beforeStates already holds that transform per uuid (for a
 * spawned copy, the place it was dealt). @param {BodyEntry} entry
 */
function bodyToStart(entry) {
	const before = beforeStates.find((b) => b.uuid === entry.object.uuid)?.before;
	if (!before) return false;
	entry.object.position.fromArray(before.pos);
	entry.object.rotation.set(before.rot[0], before.rot[1], before.rot[2]);
	const target = kinematicTargetOf(entry);
	entry.body.setTranslation({ x: target.pos.x, y: target.pos.y, z: target.pos.z }, true);
	entry.body.setRotation({ x: target.quat.x, y: target.quat.y, z: target.quat.z, w: target.quat.w }, true);
	entry.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
	entry.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
	entry.lastWritten.pos.copy(entry.object.position);
	entry.lastWritten.quat.copy(entry.object.quaternion);
	entry.oob = false; // it is back in play
	return true;
}

/**
 * The Reset Physics node: the run goes on, its bodies start over. With a uuid only that body; without one every
 * dynamic body, and spawned copies go (the Reset button's rule), so a Spawn on the same trigger deals fresh ones.
 * Initiator-only, and a body somebody holds is left in their hand. The moves reach peers as any other motion.
 * @param {string | null} [uuid]
 */
export function resetBodies(uuid = null) {
	if (!world || !get(simulating)) return false;
	if (!uuid) {
		for (const copy of transientUuids()) physicsRemoveBody(copy);
		removeTransientObjects();
	}
	let any = false;
	for (const entry of bodies) {
		if (entry.mode !== 'dynamic' || entry.hold || (uuid && entry.object.uuid !== uuid)) continue;
		// "freeze" when out of bounds made it a fixed body
		if (entry.oob) entry.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
		entry.restSince = null;
		any = bodyToStart(entry) || any;
	}
	return any;
}

/**
 * B4: a dynamic body fell past the scene's out-of-bounds limit. ONE toast per
 * burst rather than per body: a collapsing stack drops several in the same
 * frame, and plain-string toasts dedupe but would still emit one per distinct
 * count. @param {BodyEntry} entry @param {string} action
 */
function handleOutOfBounds(entry, action) {
	const uuid = entry.object.uuid;
	entry.oob = true;
	if (action === 'freeze') {
		entry.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
		entry.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
		entry.body.setBodyType(RAPIER.RigidBodyType.Fixed, true);
		// a frozen body produces no movement, so the broadcast gate already
		// silences it — no extra bookkeeping needed
	} else if (action === 'delete') {
		physicsRemoveBody(uuid);
		// objectActions imports joints/geometries/flowRuntime/history, so a STATIC
		// edge from here is the cycle shape CLAUDE.md warns about
		import('./objectActions')
			.then((m) => m.deleteObjectsByUuid([uuid]))
			.catch(() => {});
	} else {
		if (!bodyToStart(entry)) return;
	}
	oobCount++;
	oobAction = action;
	clearTimeout(oobTimer);
	oobTimer = setTimeout(flushOutOfBoundsToast, 400);
}

function flushOutOfBoundsToast() {
	if (oobCount === 0) return;
	const what = oobCount === 1 ? '1 object fell' : oobCount + ' objects fell';
	const fate =
		oobAction === 'freeze'
			? 'frozen in place'
			: oobAction === 'delete'
				? 'removed'
				: 'returned to spawn';
	oobCount = 0;
	showToast(what + ' out of bounds: ' + fate, [
		{ label: 'Physics settings', action: () => openSceneSection('Physics') }
	]);
}

const bodyQuat = new THREE.Quaternion();
const rotatedOffset = new THREE.Vector3();
const targetQuat = new THREE.Quaternion();
const invInitial = new THREE.Quaternion();
const targetPos = new THREE.Vector3();

/** The body pose that matches the object's CURRENT transform (inverse of the
 * dynamic write-back math). @param {any} entry */
function kinematicTargetOf(entry) {
	const { object, offset, initialQuat } = entry;
	invInitial.copy(initialQuat).invert();
	targetQuat.copy(object.quaternion).multiply(invInitial);
	rotatedOffset.copy(offset).applyQuaternion(targetQuat);
	targetPos.copy(object.position).sub(rotatedOffset);
	return { pos: targetPos.clone(), quat: targetQuat.clone() };
}

/** Ring buffer of recent held poses -> a release-velocity estimate. B2 stores
 * the QUATERNION, not the Euler: differencing Euler components is wrong across a
 * wrap and wrong in general (YXZ couples the axes).
 * @param {any} entry @param {number} now */
function recordHoldSample(entry, now) {
	entry.samples.push({
		t: now,
		pos: entry.object.position.clone(),
		quat: entry.object.quaternion.clone()
	});
	if (entry.samples.length > 4) entry.samples.shift();
}

/** Flip a held body back to dynamic, imparting the estimated velocity (throw).
 * `velocity` lets a caller hand over a value it measured itself (play-mode
 * release, B5's `throw` message); both paths end in clampThrow, which is the
 * whole reason the receive side needs no validation of its own.
 * @param {any} entry
 * @param {{linvel: any, angvel: any} | null} [velocity]
 */
function releaseHold(entry, velocity = null) {
	entry.hold = null;
	lastHeldAt = Date.now(); // 78-int u1: a carry starts/ends — the handoff waits (simPace.handoffBlocked)
	entry.holdUntil = 0;
	entry.holdPeer = null;
	entry.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
	// no measurement and fewer than two samples: leave the body's own velocity
	// alone, exactly as before — an instant release is not a throw of zero
	const v = velocity
		? clampThrow(velocity.linvel, velocity.angvel)
		: entry.samples.length >= 2
			? velocityFromSamples(entry.samples)
			: null;
	if (v) {
		entry.body.setLinvel({ x: v.linvel.x, y: v.linvel.y, z: v.linvel.z }, true);
		entry.body.setAngvel({ x: v.angvel.x, y: v.angvel.y, z: v.angvel.z }, true);
		// B4: CCD unconditionally for a FAST release, whatever the scene toggle
		// says — a 20 m/s throw travels 0.33 m per step and would tunnel a wall.
		// B6's rest detector clears it again.
		if (v.linvel.length() > 5) entry.body.enableCcd(true);
	}
	// Whoever held this body moved the OBJECT while the write-back was skipping
	// it, so lastWritten still describes the pose at grab time. Refresh it here or
	// the very next step reads that as a phantom EXTERNAL write, re-engages a
	// kinematic hold, and eats the throw — measured: a released crate came back
	// hold:'external', bodyType kinematic, one frame later. (The same trap B5's
	// applyThrow has to answer for an incoming message.)
	entry.lastWritten.pos.copy(entry.object.position);
	entry.lastWritten.quat.copy(entry.object.quaternion);
	entry.samples = [];
	return v;
}

/**
 * The initiator grabbed a dynamic body (gizmo/multi-pivot drag): it follows the
 * pointer as a kinematic until release. @param {string} uuid
 */
export function holdBody(uuid) {
	const entry = bodies.find((e) => e.object.uuid === uuid && e.mode === 'dynamic');
	if (!entry || !world) return false;
	entry.hold = 'user';
	lastHeldAt = Date.now(); // 78-int u1: a carry starts/ends — the handoff waits (simPace.handoffBlocked)
	entry.samples = [];
	entry.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
	return true;
}

/** Drag ended: back to dynamic + throw velocity. `velocity` overrides the
 * sample-derived estimate (play-mode measures its own; a cancel passes zeros —
 * a cancel is not a throw). @param {string} uuid
 * @param {{linvel: any, angvel: any} | null} [velocity] */
export function releaseBody(uuid, velocity = null) {
	const entry = bodies.find((e) => e.object.uuid === uuid && e.hold === 'user');
	if (!entry || !world) return false;
	// 33 E4: in EDIT a release PARKS the body where it was put (see editParking)
	if (editParking()) {
		parkHold(entry);
		return true;
	}
	releaseHold(entry, velocity);
	return true;
}

// 33 E4 — "not all objects positions can be moved in edit mode when in game". A game's
// simulation keeps running after you leave Play (maybeSimOnPlay starts, never stops), so in
// EDIT every dynamic body was handed back to physics the moment the gizmo or a grip let go:
// MEASURED across the seven games, Towers' pieces flung ~47 m off the map, Stars Room's stars
// and planets drifted away, the football rolled off — 47 objects in four games that could not
// be put anywhere. A game may re-assert positions only in Interact/Play, so in Edit a release
// PARKS the body: it stays a kinematic at the pose it was put down at (hold 'edit' — the
// write-back and the deviation detector both skip it, its kinematic target IS the object's
// pose) until the editor leaves Edit, when every parked body is released with NO velocity and
// physics takes it from where it was left. Scoped to a GAME scene (a state-bound HUD screen, or
// a play block that runs the sim on Play): a plain physics playground keeps P-A's editor throw
// — flinging a crate with the gizmo is that scene's whole point.

/** is a release in this mode a placement rather than a throw? */
function editParking() {
	if (get(editorMode) !== 'edit' || get(isLocked) === true) return false;
	return get(scenePlay)?.simOnPlay === true || isGameHud(get(hudDocs));
}

/** @param {BodyEntry} entry */
function parkHold(entry) {
	entry.hold = 'edit';
	entry.holdUntil = 0;
	entry.holdPeer = null;
	entry.samples = [];
	entry.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
	entry.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
	entry.lastWritten.pos.copy(entry.object.position);
	entry.lastWritten.quat.copy(entry.object.quaternion);
}

/** Leaving Edit: every parked body goes back to physics, at rest, from where it was put.
 * Exported for the suite. @returns {number} how many were released */
export function releaseParkedBodies() {
	let n = 0;
	for (const entry of bodies) {
		if (entry.hold !== 'edit') continue;
		releaseHold(entry, { linvel: [0, 0, 0], angvel: [0, 0, 0] });
		n++;
	}
	return n;
}

/** suites: the uuids parked right now */
export function parkedBodies() {
	return bodies.filter((e) => e.hold === 'edit').map((e) => e.object.uuid);
}

/**
 * An incoming peer `move` landed on a body mid-sim (peerHandler calls this after
 * moveGeometry applied the transform). A dynamic body becomes an EXTERNAL
 * kinematic hold that follows the move stream; 250ms of silence releases it
 * with a (coarse, ~10Hz-sampled) velocity estimate. Returns true if consumed.
 * @param {string} uuid
 */
export function physicsExternalMove(uuid, peerId = null) {
	// somebody who is not in Play puts it there (in Play it is a throw)
	if (peerId && peerId !== get(remoteSimulating) && /** @type {any} */ (get(peerPlayModes))?.[peerId] !== 'playing' && (get(simulating) || get(remoteSimulating)))
		noteStartMove(get(objectsGroup)?.getObjectByProperty('uuid', uuid));
	if (!world || !get(simulating)) return false;
	const entry = bodies.find((e) => e.object.uuid === uuid && e.mode === 'dynamic');
	if (!entry || entry.hold === 'user') return false;
	// B5: the minimum arbitration that stops two 20 Hz streams fighting over one
	// crate — FIRST CLAIM holds it until the hold expires. Deliberately not a hard
	// lock: two people wrestling a crate is a feature in a party game, and the
	// claim only keeps it from becoming jitter.
	if (peerId && entry.hold === 'external' && entry.holdPeer && entry.holdPeer !== peerId)
		return false;
	if (entry.hold !== 'external') {
		entry.hold = 'external';
		lastHeldAt = Date.now(); // 78-int u1: a carry starts/ends — the handoff waits (simPace.handoffBlocked)
		entry.samples = [];
		entry.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
	}
	if (peerId) entry.holdPeer = peerId;
	entry.holdUntil = performance.now() + EXTERNAL_HOLD_MS;
	return true;
}

/**
 * 29-F: drop the external holds ONE peer's move stream claimed, now rather than at the
 * 250 ms timeout.
 *
 * Called when that peer's stream is known to have ended — it yielded a Play race to us,
 * or it told us its run stopped. Without this the bodies it was dragging stay kinematic
 * for a further quarter of a second after there is anything left to drag them, which on a
 * ball in flight is a visible stall; with it, the release is the SAME release the timeout
 * would have performed (`releaseHold`'s own sample-derived estimate, so the body carries
 * on along the path it was already on) and only the timing changes.
 *
 * Deliberately NOT extended to `physicsPeerDisconnected`: a disconnect already has the
 * timeout as its answer, and a peer that dropped mid-carry has no "ended cleanly" moment
 * to hang an immediate release on.
 * @param {string|null|undefined} peerId @returns {number} how many were released
 */
function releaseExternalHoldsBy(peerId) {
	if (!world || !peerId || !get(simulating)) return 0;
	let released = 0;
	bodies.forEach((entry) => {
		if (entry.hold !== 'external' || entry.holdPeer !== peerId) return;
		releaseHold(entry);
		released++;
	});
	return released;
}

/**
 * B5: a peer released something they were carrying, and told us EXACTLY how.
 *
 * Applied by the INITIATOR only (rule 8: two peers authoring one flight is
 * mixing sync models) and never re-broadcast — the flight replicates through
 * the existing movement-gated move stream, so peers converge with zero new
 * state on the wire. A throw is an EVENT like nodetrigger/ping, so there is no
 * full-state reply to owe either.
 *
 * The incoming vectors go through the SAME clampThrow as the local path, so a
 * hostile linvel is bounded without a line of validation here.
 * @param {any} data {uuid, pos, rot, linvel, angvel}
 */
export function applyThrow(data) {
	if (!world || !get(simulating)) return false;
	const entry = bodies.find((e) => e.object.uuid === data?.uuid && e.mode === 'dynamic');
	if (!entry) return false;
	const object = entry.object;
	// pos/rot ride along so the handler is independent of message ORDER: a
	// DataConnection is ordered, so the last carry move precedes this, but the
	// 20 Hz gate may have dropped the final one
	if (Array.isArray(data.pos)) object.position.fromArray(data.pos);
	if (Array.isArray(data.rot)) object.rotation.set(data.rot[0], data.rot[1], data.rot[2]);
	object.updateMatrixWorld();
	const target = kinematicTargetOf(entry);
	entry.body.setTranslation({ x: target.pos.x, y: target.pos.y, z: target.pos.z }, true);
	entry.body.setRotation(
		{ x: target.quat.x, y: target.quat.y, z: target.quat.z, w: target.quat.w },
		true
	);
	entry.hold = null;
	lastHeldAt = Date.now(); // 78-int u1: a carry starts/ends — the handoff waits (simPace.handoffBlocked)
	entry.holdUntil = 0;
	entry.holdPeer = null;
	entry.samples = [];
	entry.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
	const v = clampThrow(data.linvel, data.angvel);
	entry.body.setLinvel({ x: v.linvel.x, y: v.linvel.y, z: v.linvel.z }, true);
	entry.body.setAngvel({ x: v.angvel.x, y: v.angvel.y, z: v.angvel.z }, true);
	if (v.linvel.length() > 5) entry.body.enableCcd(true); // B4
	// writing the object pose from a message is EXACTLY what the deviation
	// detector exists to catch, so without this the very next step re-engages an
	// external kinematic hold and EATS the throw
	entry.lastWritten.pos.copy(object.position);
	entry.lastWritten.quat.copy(object.quaternion);
	pokeScene();
	return true;
}

/**
 * 24-A A1: a hand (or a walking player) KNOCKED a dynamic body — the throw's sibling.
 *
 * Same authority rule as applyThrow: the INITIATOR applies it and nobody re-broadcasts,
 * because the flight itself replicates through the ordinary move stream. Unlike a
 * throw there is no pose to reseat — the hitter never moved the object, so the body
 * keeps its own position and only its VELOCITY changes (add-on-top semantics were
 * resolved by the sender: `linvel` is the absolute result). The vectors go through
 * the SAME clampThrow as every release, plus the scene's own `knock.maxSpeed` — the
 * config is shared latest-wins, so the initiator can hold the cap it authored without
 * trusting the sender's number (F2: never trust the sender's numbers).
 *
 * A HELD body refuses: knocking a crate somebody is carrying would fight their hold,
 * and an EXTERNAL hold means a peer's move stream owns the pose right now. The return
 * is the body's answer only; the hit LOG is knock.js's business and is written on every
 * peer whether or not a body took it (convergence over refusal, see noteRemoteHit).
 * @param {any} data {uuid, linvel, angvel}
 */
export function applyHit(data) {
	if (!world || !get(simulating)) return false;
	const entry = bodies.find((e) => e.object.uuid === data?.uuid && e.mode === 'dynamic');
	if (!entry || entry.hold) return false;
	const v = clampThrow(data.linvel, data.angvel);
	const cap = Math.min(get(sceneKnock)?.maxSpeed ?? MAX_LINVEL, MAX_LINVEL);
	if (v.linvel.length() > cap) v.linvel.setLength(cap);
	entry.body.setLinvel({ x: v.linvel.x, y: v.linvel.y, z: v.linvel.z }, true);
	entry.body.setAngvel({ x: v.angvel.x, y: v.angvel.y, z: v.angvel.z }, true);
	if (v.linvel.length() > 5) entry.body.enableCcd(true); // B4: a fast body must not tunnel
	return true;
}

/**
 * A1: a dynamic body's EXACT velocity, for the knock's approach test on the peer that
 * steps the world. Null off the initiator (there is no body) — knock.js then falls
 * back to its own estimate off the poses it renders. `held` lets the probe skip a body
 * somebody is CARRYING (a `user` hold) without a second lookup; `hold` is the raw kind,
 * because an `external` hold is a different thing — a body some other writer drives (a
 * module walking it every frame, a peer's move stream) is not carried, and a hand that
 * meets it at speed has hit it. 29-F: `held: !!entry.hold` folded the two together, so
 * the waves template's walkers could not be knocked on the one peer that steps the world.
 * @param {string} uuid
 * @returns {{linvel: number[], angvel: number[], held: boolean, hold: 'user'|'external'|'edit'|null} | null}
 */
export function bodyVelocityOf(uuid) {
	if (!world) return null;
	const entry = bodies.find((e) => e.object.uuid === uuid && e.mode === 'dynamic');
	if (!entry) return null;
	const l = entry.body.linvel();
	const a = entry.body.angvel();
	return { linvel: [l.x, l.y, l.z], angvel: [a.x, a.y, a.z], held: entry.hold === 'user', hold: entry.hold };
}

const FIXED_DT = 1 / 60;
// 78 F25: the old fixed caps (8 substeps / 0.25 s) are simPace's BASE_SUBSTEPS / BASE_FEED now
const buoyOut = buoyancyOut(); // 36-sim I1: one scratch result for every body

/** @param {number} now */
// 27-C (audit M7): rapier steps inside a WASM boundary, and a NaN transform off the wire
// or a poisoned body makes it panic. The throw escaped into flowRuntime's post-tick slot,
// which logged it 60 times a second forever with the simulation already dead and nothing
// telling the user. Now a throw stops the run ONCE, says so, and leaves the scene intact.
/** @param {number} now */
function step(now) {
	try {
		const started = performance.now();
		// mac-play-stop-walls: how long the page was NOT stepping since the last step ended (a stall, a hidden tab)
		const idle = lastStepEnd ? started - lastStepEnd : 0;
		// phone-host-handoff: BACK FROM AWAY (hidden, frozen, suspended): the room may have given the run to a successor
		// while this page slept, and its claim is queued behind this frame. Hold the first steps (and so every move
		// they would send) until it has been read; the epoch rule then stops this run before it rewinds the game.
		if (resumeHoldUntil) {
			if (started < resumeHoldUntil) return;
			resumeHoldUntil = 0;
		} else {
			const hold = resumeHoldMs(idle, hasOpenPeers());
			if (hold) {
				resumeHoldUntil = started + hold;
				awayStats.resumeHolds++;
				return;
			}
		}
		stepInner(now);
		const ended = performance.now();
		lastStepEnd = ended;
		noteStepMs(ended - started);
		// 26-G (roadmap 26 Stage 3): A SIMULATION THAT CANNOT KEEP UP. 27-C catches a step
		// that THROWS; nothing caught one that simply takes longer than the frame it runs
		// in, which turns every frame late before rendering starts and reads as the app
		// freezing. Streak-based and ONCE per streak (a single slow step while a big body
		// is built is not a scene too heavy to simulate), and the toast carries Resume so
		// the stop is never a dead end.
		// mac-play-stop-walls: the step's OWN compute only, and a step after an idle gap over PHYSICS_GAP_MS resets the
		// streak (a stalled page is not a scene too heavy to simulate)
		if (slowStepWatch.note(ended - started, idle)) stopForSlowSteps();
	} catch (error) {
		console.warn('physics step failed, stopping the simulation', error);
		// stopSimulation clears the post-tick hook itself, so this cannot re-enter.
		try {
			stopSimulation({ reason: 'error' });
		} catch (stopError) {
			// a teardown that also throws must not take the frame loop with it
			console.warn('stopping after a physics failure also failed', stopError);
		}
		announceSelfStop('error', 'Physics stopped after an error - the scene is intact.', 'Press play to run it again.');
	}
}

// mac-play-stop-walls: A STOP THE APP MADE DURING PLAY HOLDS THE PLAYER. The level's walls were this world's
// colliders, so without it the walker, the built-in flier and the VR walker walk through every one of them.
// The toast is the one it always was; it lives in #editor-chrome, which Play hides, so the Play half of it is
// PlayNotices' world-held card (up for as long as the hold, Resume / P). Resume restarts the world, which frees the player
// (startSimulation), and so does leaving Play. Outside Play nothing is held.
/** @param {string} reason @param {string} what what happened @param {string} editorHint the error toast's tail */
function announceSelfStop(reason, what, editorHint) {
	holdWalker(reason);
	if (reason === 'error') showToast(what + ' ' + editorHint);
	else showToast(what, [{ label: 'Resume', action: () => void toggleSimulation() }]);
}

const slowStepWatch = createSlowStepWatch({ overMs: PHYSICS_SLOW_MS, count: PHYSICS_SLOW_STEPS, gapMs: PHYSICS_GAP_MS });
/** when the last step ended (performance.now), 0 = none this run */
let lastStepEnd = 0;

// 26-E: what a simulation COSTS, for the budget sampler and the stress rig. Roadmap 26
// section 2 budgets dynamic bodies (<200 desktop) and section 3 names the step time;
// neither was readable anywhere. Registered, never imported — sceneBudget is a leaf and
// physics sits in the history family. A step ring rather than the last value, because
// the question is the same as for frames: the step you FEEL is the slow one.
const STEP_RING = 120;
/** @type {number[]} */
let stepTimes = [];
/** @param {number} ms */
function noteStepMs(ms) {
	stepTimes.push(ms);
	if (stepTimes.length > STEP_RING) stepTimes.shift();
}
/** p95 of the recent steps, or null when no simulation is running (a stale ring from a
 * run that ended must not read as a live cost). */
export function physicsStepStats() {
	if (!world || !stepTimes.length) return null;
	const sorted = [...stepTimes].sort((a, b) => a - b);
	const at = (/** @type {number} */ q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
	return { n: sorted.length, p50: at(0.5), p95: at(0.95), max: sorted[sorted.length - 1] };
}
registerMetricSource('bodies', () => (world ? bodies.length : 0));
registerMetricSource('physicsStepMs', () => {
	const stats = physicsStepStats();
	return stats ? Math.round(stats.p95 * 100) / 100 : null;
});

/** ONE stop path for the slow-step streak, shared by the real step and the test hook so
 * the two cannot drift apart. */
function stopForSlowSteps() {
	slowStepWatch.reset();
	stopSimulation({ reason: 'too slow' });
	announceSelfStop('too slow', 'Physics stopped: the simulation was too slow for this device (over ' + PHYSICS_SLOW_MS + 'ms a step). The scene is intact.', '');
}

/** TEST-ONLY: feed `n` step durations of `ms` through the SAME watch the real step uses,
 * so the slow-step stop is provable without building a scene slow enough on the CI box. */
export function noteSlowStepsForTest(/** @type {number} */ n, /** @type {number} */ ms) {
	let fired = false;
	for (let i = 0; i < n; i++) {
		if (slowStepWatch.note(ms, 0)) {
			fired = true;
			stopForSlowSteps();
		}
	}
	return fired;
}

/** TEST-ONLY: force the next step to throw, so the guard around it is provable. */
let throwOnNextStep = false;
export function throwOnNextStepForTest() {
	throwOnNextStep = true;
}

/** @param {number} now */
function stepInner(now) {
	if (throwOnNextStep) {
		throwOnNextStep = false;
		throw new Error('forced physics failure (test hook)');
	}
	if (!world) return;
	if (get(simPaused)) {
		lastStep = filmMs(now); // don't accumulate a giant timestep across the pause
		accumulator = 0;
		return;
	}
	// fixed-timestep accumulator: sim time tracks REAL time even when rAF is
	// throttled (background/headless tabs) — the old per-frame 1/30 clamp made
	// the sim run in slow motion below 30fps. Backlog is capped (spiral guard).
	// B4: global time scale. Scale the accumulator FEED, never world.timestep —
	// changing the timestep changes solver behaviour, i.e. makes the sim
	// differently wrong rather than slower.
	// 78 F25: THE CAPS FOLLOW THIS DEVICE. They were 0.25 s of feed and 8 substeps a frame, and
	// the backlog past them was thrown away, so below ~30 fps the whole session's world ran in
	// slow motion (only the initiator steps it). paceLimits sizes both from the measured cost
	// of a substep, and the backlog is KEPT up to one feed (beyond that it is dropped — the
	// spiral guard), so sim time keeps up with wall time unless stepping itself is the slow part.
	const timeScale = get(scenePhysicsDefaults).timeScale ?? 1;
	const limits = paceLimits(substepEma, FIXED_DT);
	pace.maxSub = limits.maxSub;
	pace.feed = limits.feed;
	const clock = filmMs(now); // a film's own clock while one is made
	accumulator += catchUpFeed((clock - lastStep) / 1000, limits.feed) * timeScale; // a gap catches up one feed at most
	lastStep = clock;
	const substeps = Math.min(Math.floor(accumulator / FIXED_DT + 1e-6), limits.maxSub); // (a film's 1/30 s is two steps, not 1.9999999)
	if (substeps === 0) return; // sub-frame remainder — step next frame
	accumulator -= substeps * FIXED_DT;
	const keep = Math.max(FIXED_DT, limits.feed * timeScale);
	if (accumulator > keep) {
		pace.dropped += accumulator - keep;
		accumulator = keep;
	}
	if (timeScale > 0) pace.simTime += (substeps * FIXED_DT) / timeScale;
	pace.substeps += substeps;

	// EXTERNAL-write detection: a dynamic body's object transform is physics-
	// owned between our write-backs — if it deviated, another writer (a peer's
	// move stream, undo, an AI edit) moved it. Engage/refresh a kinematic hold;
	// 250ms without further writes releases it. Detecting by DEVIATION keeps the
	// mechanism self-contained (the dev server can split module instances, so a
	// hook called from peerHandler can land on a different physics instance).
	bodies.forEach((entry) => {
		if (entry.mode !== 'dynamic' || entry.hold === 'user' || entry.hold === 'edit') return;
		const written = entry.lastWritten;
		// component-wise compare — NOT quaternion dot: dot(q,q) = |q|^2, and
		// rapier's f32 components leave the norm ~1e-9 off unit, which reads as
		// a phantom deviation and pins resting bodies in a permanent hold
		const q = entry.object.quaternion;
		const deviated =
			written.pos.distanceToSquared(entry.object.position) > 1e-10 ||
			Math.abs(written.quat.x - q.x) +
				Math.abs(written.quat.y - q.y) +
				Math.abs(written.quat.z - q.z) +
				Math.abs(written.quat.w - q.w) >
				1e-6;
		if (!deviated) return;
		if (entry.hold !== 'external') {
			entry.hold = 'external';
			lastHeldAt = Date.now(); // 78-int u1: a carry starts/ends — the handoff waits (simPace.handoffBlocked)
			entry.samples = [];
			entry.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
		}
		entry.holdUntil = now + EXTERNAL_HOLD_MS;
		written.pos.copy(entry.object.position);
		written.quat.copy(entry.object.quaternion);
	});

	// kinematic targets are INTERPOLATED across the substeps: feeding the final
	// pose only once would give the body its full velocity on substep 1 and ZERO
	// on the rest — friction would alternately drag and brake a resting box and
	// a spinning platform would net no fling. Slerp keeps the velocity continuous.
	/** @type {{entry: BodyEntry, startPos: THREE.Vector3, startQuat: THREE.Quaternion, end: {pos: THREE.Vector3, quat: THREE.Quaternion}}[]} */
	const feeds = [];
	bodies.forEach((entry) => {
		if (entry.mode === 'kinematic' || entry.hold) {
			const t = entry.body.translation();
			const r = entry.body.rotation();
			feeds.push({
				entry,
				startPos: new THREE.Vector3(t.x, t.y, t.z),
				startQuat: new THREE.Quaternion(r.x, r.y, r.z, r.w),
				end: kinematicTargetOf(entry)
			});
			if (entry.hold) {
				recordHoldSample(entry, now);
				if (entry.hold === 'external' && now > entry.holdUntil) releaseHold(entry);
			}
		}
	});

	world.timestep = FIXED_DT;
	sensorEventSeen.clear(); // A3: per-frame dedupe window
	// 36-sim I1: the bodies that may float this frame (normalized once per frame, applied
	// per substep — the force must follow the body as it sinks within the frame)
	/** @type {{entry: BodyEntry, floats: ReturnType<typeof normalizeFloats>}[]} */
	const floaters = [];
	ensureWaterRoot(get(objectsGroup));
	const anyWater = beginWaterFrame();
	syncGroundHoles();
	if (anyWater)
		for (const entry of bodies)
			if (entry.mode === 'dynamic' && entry.buoy) {
				const floats = normalizeFloats(entry.object.userData?.physics?.floats);
				if (!floats.off) floaters.push({ entry, floats });
			}
	const gravityY = floaters.length ? get(sceneGravity) : 0;
	const stepPos = new THREE.Vector3();
	const stepQuat = new THREE.Quaternion();
	const substepsStarted = performance.now(); // 78 F25: what a substep costs on this device
	for (let k = 1; k <= substeps; k++) {
		const f = k / substeps;
		for (const feed of feeds) {
			if (feed.entry.hold === null && feed.entry.mode !== 'kinematic') continue; // released mid-frame
			stepPos.copy(feed.startPos).lerp(feed.end.pos, f);
			stepQuat.copy(feed.startQuat).slerp(feed.end.quat, f);
			feed.entry.body.setNextKinematicTranslation({ x: stepPos.x, y: stepPos.y, z: stepPos.z });
			feed.entry.body.setNextKinematicRotation({ x: stepQuat.x, y: stepQuat.y, z: stepQuat.z, w: stepQuat.w });
		}
		// PFX-C: impact strength must be sampled BEFORE the step — contact
		// resolution rewrites linvel during it (a bounce reads as upward after).
		// fix-batch-1 #14: the whole vector (a wall hit is horizontal), every body
		// (a kinematic mover or a held one is the OTHER side of somebody's impact)
		bodies.forEach((entry) => {
			const v = entry.body.linvel();
			const pre = (entry.preV ??= { x: 0, y: 0, z: 0 });
			pre.x = v.x;
			pre.y = v.y;
			pre.z = v.z;
		});
		for (const f of floaters)
			if (!f.entry.hold && f.entry.buoy)
				applyBuoyancy(f.entry.body, f.entry.buoy, queryWater, f.floats, gravityY, FIXED_DT, buoyOut);
		softNow()?.syncRopeLoads(world, RAPIER, worldSteps, (/** @type {string} */ id) => bodies.find((b) => b.object.uuid === id)?.body ?? fixedBodies.get(id), dropLiveJoint);
		// contacts per SUBSTEP or events from early substeps get merged/lost
		RAPIER.stepWorld(world, bodies, eventQueue, (/** @type {number} */ h1, /** @type {number} */ h2, /** @type {boolean} */ started) => {
			if (started) queueContact(h1, h2, now);
			queueSensorEvent(h1, h2, started); // A3: enter/exit edges
		});
		worldSteps++;
	}
	const perSubstep = (performance.now() - substepsStarted) / substeps;
	substepEma = substepEma ? substepEma * 0.8 + perSubstep * 0.2 : perSubstep;
	dispatchImpacts();
	softNow()?.breakNow()?.stepped();
	dispatchEnterExit();

	/** @type {any} */
	const peer = get(peers);
	const broadcast = now - lastBroadcast > 100;
	if (broadcast) lastBroadcast = now;
	const sceneCcd = !!get(scenePhysicsDefaults).ccd;
	const boundsCfg = get(scenePhysicsBounds);
	const oobLimit = boundsCfg.limit ?? -100;
	const oobActionNow = boundsCfg.action ?? 'respawn';
	/** @type {BodyEntry[]} */
	const pendingOob = [];

	bodies.forEach((entry) => {
		const { object, body, offset, initialQuat, mode, hold } = entry;
		// kinematic platforms + held bodies: flow/gizmo own the object transform
		if (mode === 'kinematic' || hold) return;
		const t = body.translation();
		const r = body.rotation();
		bodyQuat.set(r.x, r.y, r.z, r.w);
		rotatedOffset.copy(offset).applyQuaternion(bodyQuat);
		object.position.set(t.x + rotatedOffset.x, t.y + rotatedOffset.y, t.z + rotatedOffset.z);
		object.quaternion.copy(bodyQuat).multiply(initialQuat);
		entry.lastWritten.pos.copy(object.position);
		entry.lastWritten.quat.copy(object.quaternion);
		// B4: out of bounds. Inside the write-back loop the object pose is already
		// in hand, so this costs one comparison per dynamic body per frame. The
		// ACTION runs after the loop: 'delete' splices the bodies array, and
		// mutating the array a forEach is walking silently skips the next entry.
		if (object.position.y < oobLimit && !entry.oob) pendingOob.push(entry);
		// B6: REST detection. Initiator-detected and replicated as a shared trigger
		// stamp, exactly like impacts — and deliberately NOT rapier's isSleeping(),
		// because sleep is off by design (a kinematic platform moving under a
		// sleeping body never wakes it).
		const linear = body.linvel();
		const spin = body.angvel();
		RAPIER.freshContacts(entry, spin);
		const still =
			Math.hypot(linear.x, linear.y, linear.z) < 0.05 &&
			Math.hypot(spin.x, spin.y, spin.z) < 0.1;
		if (still) {
			entry.restSince ??= now;
			// B4: a body that was thrown fast carries CCD until it settles
			if (!(entry.ccd ?? sceneCcd) && body.isCcdEnabled?.()) body.enableCcd(false);
			fireObjectRest(object.uuid, (now - entry.restSince) / 1000);
		} else if (entry.restSince != null) {
			entry.restSince = null;
			fireObjectRest(object.uuid, 0); // re-arm any On Rest node watching it
		}
		// CL-C C3: exact-ish speed feed on the initiator (velocity node)
		noteObjectPose(object.uuid, object.position.x, object.position.y, object.position.z);
		if (broadcast && peer) {
			// sleep is disabled (kinematic-wake), so gate broadcasts on MOVEMENT:
			// settled bodies stop producing traffic
			const moved =
				!entry.lastSent ||
				entry.lastSent.pos.distanceToSquared(object.position) > 1e-8 ||
				Math.abs(entry.lastSent.quat.dot(object.quaternion)) < 1 - 1e-8;
			if (moved) {
				entry.lastSent ??= { pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
				entry.lastSent.pos.copy(object.position);
				entry.lastSent.quat.copy(object.quaternion);
				// 60 Q2: a body's pose stream rides the fast channel
				peer.send(
					{
						type: 'move',
						uuid: object.uuid,
						pos: object.position.toArray(),
						rot: [object.rotation.x, object.rotation.y, object.rotation.z],
						scale: object.scale.toArray()
					},
					{ fast: true }
				);
			}
		}
	});
	pendingOob.forEach((entry) => handleOutOfBounds(entry, oobActionNow));
	tellMoves(pendingOob.length > 0);
}

/** the last step moved something: the step after it is told too, so the pose things come to rest in reaches every reader */
let toldMoving = false;
/**
 * "The scene changed" only while a body moves (by the solver, a flow, a hand, a peer): each signal redraws the object
 * list and re-runs every reader of the scene, 60 times a second, and a level at rest sent it for nothing.
 * @param {boolean} also something besides a pose changed
 */
function tellMoves(also) {
	let moving = also;
	for (const entry of bodies) {
		const { position: p, quaternion: q } = entry.object;
		const was = entry.told;
		// 0.1 mm or 0.01 degree since the last signal; by component, not by dot (the solver's quaternions are not quite unit).
		// q and -q are one rotation, and a save hands a tumbled body back with the other sign: that is no move
		const s = was && was.quat.dot(q) < 0 ? -1 : 1;
		if (was && was.pos.distanceToSquared(p) < 1e-8 && Math.abs(was.quat.x - s * q.x) + Math.abs(was.quat.y - s * q.y) + Math.abs(was.quat.z - s * q.z) + Math.abs(was.quat.w - s * q.w) < 1e-4) continue;
		entry.told = { pos: (was?.pos ?? new THREE.Vector3()).copy(p), quat: (was?.quat ?? new THREE.Quaternion()).copy(q) };
		moving = true;
	}
	if (moving || toldMoving) pokeScene();
	toldMoving = moving;
}

/**
 * A contact-start seen inside the substep loop. Either side that is a DYNAMIC body (not held)
 * registers an impact when it passes either channel, each with its own cooldown:
 *   down  — the pre-step DOWNWARD velocity reaches 1.2 m/s (a landing; the only rule up to
 *           1.43, kept for On Impact nodes set to "down" and every node saved before the
 *           option existed, and for the emitters' "On impact" burst)
 *   speed — fix-batch-1 #14: the two bodies CLOSE along the contact normal at ≥ 1.2 m/s,
 *           from any side (a ball thrown at a wall, a crate shoved into a target, a
 *           kinematic paddle hitting a ball at rest)
 * Dynamic-vs-ground, dynamic-vs-scenery and dynamic-vs-dynamic all count.
 *
 * 49 P2: the body it landed ON hears it too when that body cannot register for itself — a
 * fixed or kinematic object (a pressure plate, a target, a moving platform) gets the same
 * impact with `other` = the mover. A DYNAMIC partner is left to its own test above, so two
 * dynamic bodies never fire twice for one contact; a sensor partner has On Enter instead.
 * The passive event rides the mover's cooldowns, so it cannot machine-gun either.
 * @param {number} h1 @param {number} h2 @param {number} now step clock (ms)
 */
function queueContact(h1, h2, now) {
	for (const handle of [h1, h2]) {
		if (groundHandles.has(handle)) continue;
		const entry = colliderOwner.get(handle)?.entry;
		if (!entry || entry.mode !== 'dynamic' || entry.hold || !entry.preV) continue;
		const other = handle === h1 ? h2 : h1;
		const hit = groundHandles.has(other) ? null : colliderOwner.get(other);
		const uuid = entry.object.uuid;
		softNow()?.breakNow()?.met(entry, hit, () => closingSpeed(/** @type {any} */ (entry.preV), hit?.entry?.preV ?? null, RAPIER.contactNormal(world, handle, other)), () => RAPIER.contactPlace(world, handle, other)?.point ?? null);
		const fall = -entry.preV.y;
		const down = fall >= IMPACT_MIN_DOWN_VY && now - (lastImpactAt.get(uuid) ?? -Infinity) >= IMPACT_COOLDOWN_MS ? fall : null;
		let speed = null;
		if (now - (lastAnyImpactAt.get(uuid) ?? -Infinity) >= IMPACT_COOLDOWN_MS) {
			// the ground and fixed scenery stand still; anything else brings its own velocity
			const closing = closingSpeed(entry.preV, hit?.entry?.preV ?? null, RAPIER.contactNormal(world, handle, other));
			if (closing >= IMPACT_MIN_SPEED) speed = closing;
		}
		if (down === null && speed === null) continue;
		if (down !== null) lastImpactAt.set(uuid, now);
		if (speed !== null) lastAnyImpactAt.set(uuid, now);
		// 36 X6: and what it hit — the other collider's owner, '' for the ground
		// 102 M3: + WHERE (world point, the other surface's outward normal) for Stamp decal
		const contact = RAPIER.contactPlace(world, handle, other);
		// only asked for when somebody will hear of it: a ray through the scene for every ground landing otherwise
		const under = groundHandles.has(other)
			? levelWithGround(soundsOn() || hasImpactNodes(), /** @type {any} */ (get(objectsGroup)), contact, world.getCollider(other).translation().y + GROUND_THICK / 2, entry.object)
			: '';
		pendingImpacts.push({ uuid, down, speed, other: hit?.uuid ?? '', under, contact });
		if (hit && !hit.sensor && hit.uuid !== uuid && hit.entry?.mode !== 'dynamic')
			pendingImpacts.push({ uuid: hit.uuid, down, speed, other: uuid, contact: RAPIER.contactPlace(world, other, handle) });
	}
}

/**
 * CL-A A3: a sensor pair crossed (started) or separated (stopped) — collect
 * the edge for BOTH tracked sides. Sensors bypass the downward-velocity
 * impact filter entirely (enter/exit are edges, not impulses); repeated
 * events for the same pair within a frame dedupe.
 * @param {number} h1 @param {number} h2 @param {boolean} entered
 */
function queueSensorEvent(h1, h2, entered) {
	const o1 = colliderOwner.get(h1);
	const o2 = colliderOwner.get(h2);
	if (!o1 || !o2) return; // ground / unknown
	// one side is a trigger zone and the other a BODY: two zones that overlap are not a visit
	if (!!o1.sensor === !!o2.sensor) return;
	const key = o1.uuid + '|' + o2.uuid + '|' + entered;
	if (sensorEventSeen.has(key)) return;
	sensorEventSeen.add(key);
	pendingEnterExit.push({ uuid: o1.uuid, otherUuid: o2.uuid, entered });
	pendingEnterExit.push({ uuid: o2.uuid, otherUuid: o1.uuid, entered });
}

/** CL-A A3: fire collected enter/exit edges AFTER the substep loop. The
 * dispatch fns live in flowRuntime (replicated trigger stamps); with no
 * onenter/onexit nodes in any graph they no-op — CL-C adds the nodes. */
function dispatchEnterExit() {
	if (!pendingEnterExit.length) return;
	const events = pendingEnterExit;
	pendingEnterExit = [];
	events.forEach(({ uuid, otherUuid, entered }) => {
		if (entered) fireObjectEnter(uuid, otherUuid);
		else fireObjectExit(uuid, otherUuid);
	});
}

// ---- 78 F10: THE PLAYER IS FELT BY SENSORS ------------------------------------
//
// The walker's capsule is created straight onto the world (charController.js) and holds no
// colliderOwner entry, so queueSensorEvent above never saw the player — and only the STEPPING
// peer has a world at all. A joiner's player could never be felt by anything.
//
// So the player is tested HERE, on EVERY peer, against the scene's sensors, with or without a
// running simulation: each peer asks only for ITS OWN player (LOCAL — the kit.pickups touch
// rule), and an edge rides the ordinary replicated trigger stamp (fireObjectEnter/Exit with
// other = 'player'), so every peer sees the same pulse. The shapes are the SAME ones a sensor
// body gets (colliderSpec -> colliderDescsFor), placed in world space and tested with rapier's
// shape-vs-shape query — no world, no solver, nothing a peer has to agree on but the scene.
// Collision groups count: a sensor whose "collides with" leaves Player out is not felt.

/** the value `other` carries for the local player (a contact's other body is otherwise a uuid) */
export const PLAYER_OTHER = 'player';
/** uuid -> {key, parts} — a sensor's world-space shapes, rebuilt only when its pose or params move
 * @type {Map<string, {key: string, parts: {shape: any, pos: any, rot: any, groups: number}[]}>} */
let playerSensorShapes = new Map();
/** the sensors THIS peer's player stands in @type {Set<string>} */
let playerInside = new Set();
/** collectParams is a graph walk: re-read on a graph edit, a scene revision, or every 500 ms */
/** @type {{graphs: any, revision: any, at: number, sensors: [string, any][]}} */
let playerSensorParams = { graphs: null, revision: null, at: 0, sensors: [] };
/** @type {any} */ let playerCapsuleShape = null;
let playerCapsuleKey = '';

/** the sensors in the scene and their params (cached; see playerSensorParams) @param {any} group */
function sensorParams(group) {
	const graphs = get(flowGraphs);
	const revision = get(sceneRevision);
	const now = performance.now();
	const c = playerSensorParams;
	if (c.graphs === graphs && c.revision === revision && now - c.at < 500) return c.sensors;
	const params = collectParams(group);
	/** @type {[string, any][]} */
	const sensors = [];
	for (const [uuid, p] of Object.entries(params)) if (p?.sensor) sensors.push([uuid, p]);
	playerSensorParams = { graphs, revision, at: now, sensors };
	return sensors;
}

/** a sensor's shapes in WORLD space — a body at the origin with identity rotation, so the
 * body frame IS the world (the objects group sits at the origin, physics' own assumption)
 * @param {any} object @param {any} p */
function sensorShapesOf(object, p) {
	object.updateMatrixWorld?.();
	const m = object.matrixWorld?.elements ?? [];
	const geo = object.geometry?.uuid ?? '';
	const key = JSON.stringify(p) + '|' + geo + '|' + Array.from(m, (v) => Math.round(v * 1e4)).join(',');
	const held = playerSensorShapes.get(object.uuid);
	if (held && held.key === key) return held.parts;
	/** @type {{shape: any, pos: any, rot: any, groups: number}[]} */
	let parts = [];
	try {
		const spec = specOf(object, p, false);
		if (spec) {
			const descs = colliderDescsFor(RAPIER, spec, {
				origin: object.position.clone(),
				center: spec.center.clone(),
				relQuat: spec.quat.clone()
			});
			const groups = interactionGroups(p?.group ?? 'default', p?.collidesWith);
			parts = descs.map((/** @type {any} */ d) => ({ shape: d.shape, pos: { ...d.translation }, rot: { ...d.rotation }, groups }));
		}
	} catch (error) {
		console.log('player sensor shape failed', error);
		parts = [];
	}
	playerSensorShapes.set(object.uuid, { key, parts });
	return parts;
}

/**
 * One frame of the LOCAL player against the scene's sensors (flowRuntime calls it while this
 * peer plays and some On Enter / On Exit node exists). `body` = the player's eye (world), the
 * height of its feet and its radius — the capsule the walker sweeps. Fires On Enter / On Exit
 * with other = 'player' on the edges. Returns the sensors the player stands in.
 * @param {{eye: {x: number, y: number, z: number}, feetY: number, radius: number} | null} body
 * @returns {string[]}
 */
export function tickPlayerSensors(body) {
	if (!RAPIER) {
		warmup().catch(() => {});
		return [];
	}
	const group = get(objectsGroup);
	if (!group || !body) {
		resetPlayerSensors();
		return [];
	}
	const top = body.eye.y;
	const bottom = Math.min(body.feetY, top);
	const radius = Math.max(0.05, body.radius);
	const half = Math.max(0.01, (top - bottom) / 2 - radius);
	const capKey = half.toFixed(3) + '|' + radius.toFixed(3);
	if (!playerCapsuleShape || capKey !== playerCapsuleKey) {
		playerCapsuleShape = new RAPIER.Capsule(half, radius);
		playerCapsuleKey = capKey;
	}
	const capPos = { x: body.eye.x, y: (top + bottom) / 2, z: body.eye.z };
	const capRot = { x: 0, y: 0, z: 0, w: 1 };
	const playerGroups = playerInteractionGroups();
	// mac-walk-sweep: the walk's moves since the last probe; a sensor the end pose misses is swept along them
	// (the capsule cast exactly, rapier's shape cast), so a long frame cannot step through a finish line
	const moves = sensorPath();
	const centreBelowEye = top - capPos.y;
	/** @type {Set<string>} */
	const inside = new Set();
	/** walked through in one move, inside at neither end @type {Set<string>} */
	const crossed = new Set();
	/** @type {Set<string>} */
	const seen = new Set();
	for (const [uuid, p] of sensorParams(group)) {
		const object = group.getObjectByProperty('uuid', uuid);
		if (!object) continue;
		seen.add(uuid);
		for (const part of sensorShapesOf(object, p)) {
			if (!groupsInteract(part.groups, playerGroups)) continue;
			let hit = false;
			try {
				hit = playerCapsuleShape.intersectsShape(capPos, capRot, part.shape, part.pos, part.rot);
			} catch {
				hit = false;
			}
			if (hit) {
				inside.add(uuid);
				break;
			}
			if (moves.length && !crossed.has(uuid) && sweptShapeHit(playerCapsuleShape, capRot, centreBelowEye, moves, part)) crossed.add(uuid);
		}
	}
	// forget the shapes of sensors that left the scene (or stopped being sensors)
	for (const uuid of [...playerSensorShapes.keys()]) if (!seen.has(uuid)) playerSensorShapes.delete(uuid);
	const before = playerInside;
	playerInside = inside;
	for (const uuid of inside) if (!before.has(uuid)) fireObjectEnter(uuid, PLAYER_OTHER);
	// a sensor walked THROUGH in one long frame: it was entered and left
	for (const uuid of crossed)
		if (!inside.has(uuid) && !before.has(uuid)) {
			fireObjectEnter(uuid, PLAYER_OTHER);
			fireObjectExit(uuid, PLAYER_OTHER);
		}
	// a sensor deleted while we stood in it ends SILENTLY: there is nothing left to leave
	for (const uuid of before) if (!inside.has(uuid) && seen.has(uuid)) fireObjectExit(uuid, PLAYER_OTHER);
	return [...inside];
}

/** mac-walk-sweep: the walk's moves (walkPath.js) the player probe has not yet read */
const sensorPath = walkReader();
/** The player left play (or the scene went): forget what it stood in WITHOUT pulsing — leaving
 * the game is not walking out of a door. */
export function resetPlayerSensors() {
	sensorPath();
	playerInside = new Set();
	if (playerSensorShapes.size) playerSensorShapes = new Map();
}

/** the debug hook / suites: the sensors this peer's player stands in */
export function playerSensorState() {
	return { inside: [...playerInside], cached: playerSensorShapes.size };
}

/** Fire the collected impacts AFTER the substep loop (keeps the stepping tight
 * and the peer sends out of the drain callback). Initiator-only by construction. */
function dispatchImpacts() {
	if (!pendingImpacts.length) return;
	const impacts = pendingImpacts;
	pendingImpacts = [];
	const group = get(objectsGroup);
	impacts.forEach(({ uuid, down, speed, other, under, contact }) => {
		// flow path: pulse On Impact nodes targeting this object — the trigger
		// stamp replicates (nodetrigger), so every peer computes the same pulse.
		// fix-batch-1 #14: each node picks its channel (direction any | down)
		fireObjectImpact(uuid, down, other, speed, contact, under);
		hearContact(uuid, other || under || '', speed, contact); // world sounds: nothing unless the scene has them on
		// the emitters keep the landing rule: their "On impact" has no direction option, so
		// a sideways contact bursting them would change every scene that uses one
		if (down === null) return;
		// zero-flow path: an emitter set to "On impact" bursts for everyone
		// (replicated particleburst timestamp) — userData emitters checked on
		// the object, NODE emitters through the runtime
		const object = group?.getObjectByProperty('uuid', uuid);
		if (object?.userData?.particles?.mode === 'impact' || hasImpactEmitter(uuid))
			burstObjectParticles(uuid);
	});
}

/** Pause/resume the stepping (world + suspensions stay alive). Peers simply see
 * motion stop; the pause flag rides the existing simulate message. @param {boolean=} paused */
export function pauseSimulation(paused) {
	if (!get(simulating)) return;
	const next = paused ?? !get(simPaused);
	simPaused.set(next);
	/** @type {any} */
	const peer = get(peers);
	if (peer) peer.send({ type: 'simulate', running: true, paused: next, epoch: myEpoch });
}

/** @param {{reset?: boolean, reason?: string, yielded?: boolean, handoff?: boolean}=} opts reset restores the
 * initial layout (no undo entry); 27-C passes a `reason` when a failing step stops the run;
 * 29-F passes `yielded` when this run lost a Play race (see below); 78 F25 passes `handoff`
 * when the run moved to a faster peer (the settling moves still go out, so the new initiator
 * starts from these exact poses, but no undo entry and no toast — the run did not end). */
export function stopSimulation(opts = {}) {
	if (!get(simulating)) return;
	setPostTick(null); // clear the hook BEFORE freeing the world
	liveUnsubs.forEach((unsub) => unsub());
	liveUnsubs = [];
	// B7: spawned objects live only for the run. Swept BEFORE the beforeStates loop on
	// purpose: their rows are in it (they were dynamic), so sweeping afterwards would put
	// them in the transformSet undo entry and broadcast a `move` for an object that no
	// longer exists. Gone first, the loop's own `if (!object) return` skips them, and the
	// run leaves nothing on the undo stack that a spawner created.
	removeTransientObjects();
	/** @type {any} */
	const peer = get(peers);
	const group = get(objectsGroup);

	/** @type {{uuid: string, before: any, after: any}[]} */
	const items = [];
	beforeStates.forEach(({ uuid, before }) => {
		const object = group?.getObjectByProperty('uuid', uuid);
		if (!object) return;
		if (opts.reset) {
			// reset = put everything back where it started; a net no-op for history
			object.position.fromArray(before.pos);
			object.rotation.set(before.rot[0], before.rot[1], before.rot[2]);
			object.scale.fromArray(before.scale);
		}
		const after = transformOf(object);
		// 29-F: A YIELDED RUN LEAVES NOTHING BEHIND. This run lost the race, so its poses
		// were never authoritative and the winner's stream is the truth — broadcasting a
		// settling `move` per body would put the WINNER's copy of every one of them under
		// a fresh `hold: 'external'` on the way out (the exact shape the yield exists to
		// end), and an undo entry would offer Ctrl+Z over a layout nobody ever saw.
		// `notifyExternalMove` still runs either way: our local poses are about to be
		// replaced by the winner's stream, and a half-applied interpolation must not
		// survive that.
		if (!opts.reset && !opts.yielded && !opts.handoff && JSON.stringify(before) !== JSON.stringify(after))
			items.push({ uuid, before, after });
		notifyExternalMove(uuid);
		if (peer && !opts.yielded)
			peer.send({ type: 'move', uuid: uuid, pos: after.pos, rot: after.rot, scale: after.scale });
	});
	if (items.length > 0) recordTransformSet(items);

	// resume the effects we suspended for dynamic+animated objects: the settled
	// (or reset) pose becomes the new animation base
	suspendedForRun.forEach((uuid) => resumeAnimation(uuid));
	suspendedForRun = [];
	heldOut = new Set();
	runFrom = null;

	clearTimeout(oobTimer);
	oobTimer = null;
	oobCount = 0;
	groundCollider = null;
	groundHandle = -1;
	groundColliders = [];
	groundHandles = new Set();
	groundHolesKey = '';
	world?.free?.();
	world = null;
	eventQueue?.free?.();
	eventQueue = null;
	colliderOwner = new Map();
	pendingImpacts = [];
	pendingEnterExit = [];
	sensorEventSeen = new Set();
	bodies = [];
	beforeStates = [];
	liveJoints = new Map();
	liveJointDefs.clear(); // 102b
	fixedBodies = new Map();
	fixedColliders = new Map();
	fixedShapeKeys = new Map();
	scatterBodies = new Map();
	if (scatterRetry) clearTimeout(scatterRetry);
	scatterRetry = null;
	simulating.set(false);
	simPaused.set(false);
	if (peer) peer.send({ type: 'simulate', running: false, epoch: myEpoch });
	if (items.length > 0) showToast('Simulation stopped. Ctrl+Z restores the initial layout');
	pokeScene();
}

/** Reset: restore the initial layout and stop (no history entry — net no-op). */
export function resetSimulation() {
	stopSimulation({ reset: true });
}

/** Whether THIS peer is the one stepping the world (initiator-authority). */
export function isInitiator() {
	return get(simulating);
}

/** Drive a revolute joint's motor mid-sim (P-B) — initiator-only (only the
 * stepping peer holds live joints; forward inputs to it, pong-paddle pattern).
 * @param {string} jointId @param {number} vel rad/s @param {number=} maxForce */
export function setJointMotor(jointId, vel, maxForce = 100) {
	if (!world || !get(simulating)) return false;
	const joint = liveJoints.get(jointId);
	if (!joint?.configureMotorVelocity) return false;
	joint.configureMotorVelocity(vel, maxForce);
	return true;
}

/** 37-fx: drive a revolute joint to an ANGLE (radians) — a steering knuckle. Initiator-only,
 * like setJointMotor. @param {string} jointId @param {number} angle
 * @param {number=} stiffness @param {number=} damping */
export function setJointMotorPosition(jointId, angle, stiffness = 400, damping = 40) {
	if (!world || !get(simulating)) return false;
	const joint = liveJoints.get(jointId);
	if (!joint?.configureMotorPosition || !Number.isFinite(angle)) return false;
	joint.configureMotorPosition(angle, stiffness, damping);
	return true;
}

/** Push a dynamic body (module SDK) — initiator-only, mid-sim.
 * @param {string} uuid @param {number[]} impulse [x,y,z] */
export function applyImpulse(uuid, impulse) {
	if (!world || !get(simulating)) return false;
	const entry = bodies.find((e) => e.object.uuid === uuid && e.mode === 'dynamic' && !e.hold);
	if (!entry) return false;
	entry.body.applyImpulse({ x: impulse[0] ?? 0, y: impulse[1] ?? 0, z: impulse[2] ?? 0 }, true);
	return true;
}

/** Spin a dynamic body (module SDK, C2) — initiator-only, mid-sim.
 * @param {string} uuid @param {number[]} torque world-space [x,y,z] */
export function applyTorqueImpulse(uuid, torque) {
	if (!world || !get(simulating)) return false;
	const entry = bodies.find((e) => e.object.uuid === uuid && e.mode === 'dynamic' && !e.hold);
	if (!entry) return false;
	entry.body.applyTorqueImpulse({ x: torque[0] ?? 0, y: torque[1] ?? 0, z: torque[2] ?? 0 }, true);
	return true;
}

/**
 * B6: set a dynamic body's velocity outright (the Set Velocity node) —
 * initiator-only, mid-sim, and refused while something holds the body, exactly
 * like applyImpulse. This is a KINEMATIC-ish override rather than a force: it
 * replaces the velocity instead of adding to it.
 * @param {string} uuid @param {number[]|null} linvel @param {number[]|null} angvel
 */
export function setBodyVelocity(uuid, linvel, angvel) {
	if (!world || !get(simulating)) return false;
	const entry = bodies.find((e) => e.object.uuid === uuid && e.mode === 'dynamic' && !e.hold);
	if (!entry) return false;
	if (linvel)
		entry.body.setLinvel({ x: linvel[0] ?? 0, y: linvel[1] ?? 0, z: linvel[2] ?? 0 }, true);
	if (angvel)
		entry.body.setAngvel({ x: angvel[0] ?? 0, y: angvel[1] ?? 0, z: angvel[2] ?? 0 }, true);
	return true;
}

/**
 * A peer's run started, stopped or paused.
 *
 * 29-F: this is also where a DUAL-SIMULATOR RACE is resolved, and it is the only place
 * it can be — a peer cannot know it is racing until the other side's message lands, which
 * is precisely what `maybeSimOnPlay`'s "nothing is running anywhere" guard is still
 * waiting for when both presses go through. `simulateVerdict` holds the rule (lower peer
 * id keeps the world) and the reasoning; everything below is what each verdict COSTS.
 *
 * Yielding has to be clean, not merely quiet: the loser's 30 Hz `move` stream is what
 * pins every one of the winner's bodies under a permanent `hold: 'external'`, so the run
 * must actually end (`stopSimulation` clears the post-tick hook, which is what stops the
 * stream) and must end without broadcasting the settling moves that would pin them one
 * last time. The winner has two mirror duties: the moves that arrived before the verdict
 * did have already claimed holds in its world, and those are dropped here; and it answers
 * the competing claim with its own start, which is what reaches a peer that never heard
 * the first one.
 * @param {any} data
 */
export function applySimulate(data) {
	/** @type {any} */
	const peer = get(peers);
	const theirs = typeof data?.peerId === 'string' ? data.peerId : null;
	const theirEpoch = readEpoch(data?.epoch);
	if (theirEpoch && theirEpoch > seenEpoch) seenEpoch = theirEpoch;
	const watched = get(remoteSimulating);
	// phone-host-handoff: the watched stepper's BEAT ("I stepped") is not a claim: note it and change nothing
	if (data?.beat === true && data?.running && theirs && theirs === watched && !get(simulating)) {
		stepperBeatAt = Date.now();
		stepperBeats++;
		if (theirEpoch) stepperEpoch = theirEpoch;
		remoteSimPaused.set(!!data?.paused);
		return;
	}
	let verdict = simulateVerdict({
		running: !!data?.running,
		mine: peer?.peer?.id ?? null,
		theirs,
		simulating: get(simulating) === true,
		remote: watched
	});
	// phone-host-handoff: TWO CLAIMS ON ONE WORLD — the higher epoch keeps it, whatever the ids (a page that slept
	// through its own succession wakes still believing it steps; its epoch is the older one). Equal or absent
	// epochs leave the lower-id verdict above as it was.
	let byEpoch = false;
	if (data?.running && theirs && theirs !== (peer?.peer?.id ?? null)) {
		if (get(simulating)) {
			const e = epochVerdict(myEpoch, theirEpoch);
			if (e) verdict = e === 'theirs' ? 'yield' : 'keep';
			byEpoch = e === 'theirs';
		} else if (watched && watched !== theirs) {
			const e = epochVerdict(stepperEpoch, theirEpoch);
			if (e) verdict = e === 'theirs' ? 'adopt' : 'ignore';
		}
	}
	if (verdict === 'ignore') {
		// a stop from a peer we were not watching still ends ITS stream, so the holds it
		// claimed in our world can go now (the race's loser sends exactly this)
		if (!data?.running) releaseExternalHoldsBy(theirs);
		return;
	}
	if (verdict === 'keep') {
		releaseExternalHoldsBy(theirs);
		// AND TELL THEM. In an ordinary race the two starts cross, so the loser reaches
		// its own verdict from ours and this is redundant. It is not redundant for a peer
		// that never heard our start at all — one that travelled into this room after the
		// run began, since the `simulate` push rides `sendHandshake` and is not repeated
		// on arrival — because nothing else will ever tell it, and it would step a second
		// world forever. At most ONE of these per race (only the keeper sends, and the
		// loser answers with a stop we `ignore`), so it cannot storm.
		if (peer) peer.send({ type: 'simulate', running: true, paused: get(simPaused), epoch: myEpoch });
		return;
	}
	// paused-handoff-edges (frozen case): an older build's leave path starts a PAUSED run we hold running, and the
	// lower id gives it the room. The flip stands (simSuccessor.olderResumesPaused says why); it is said, once
	const stepping = get(simulating) === true;
	const olderResumed = olderResumesPaused({
		verdict,
		running: !!data?.running,
		paused: data?.paused === true,
		epoch: theirEpoch,
		heldPaused: stepping ? get(simPaused) === true : !!watched && get(remoteSimPaused) === true,
		theirs,
		held: stepping ? (peer?.peer?.id ?? null) : watched
	});
	if (verdict === 'yield') {
		stopSimulation({ yielded: true });
		if (olderResumed) {
			// noteSuccessor says it below
		} else if (byEpoch) {
			awayStats.epochYields++;
			console.info('[physics] this page was away: ' + theirs + ' runs the game now (epoch ' + theirEpoch + ' over ' + myEpoch + ')');
			showToast(nameOf(data.peerId) + ' runs the game now (this tab was in the background)', undefined, PLAY_NOTICE_USERS);
		} else showToast(nameOf(data.peerId) + ' is simulating too, handing the physics over (lower id keeps it)');
	}
	if (verdict === 'clear') releaseExternalHoldsBy(theirs);
	const before = get(remoteSimulating);
	if (data?.running && theirs && theirs !== before) noteSuccessor(theirs, before, peer, data?.paused === true, olderResumed);
	if (!data?.running || theirs !== before) {
		runPoses.clear();
		stepperBeats = 0;
		stepperBeatAt = 0;
	}
	stepperEpoch = data?.running ? theirEpoch : null;
	if (data?.running && !watched) {
		const root = get(objectsGroup);
		const movable = Object.entries(collectParams(root)).filter(([, p]) => p.mass != null && !p.forceStatic);
		noteRun(movable.map(([uuid]) => ({ object: root?.getObjectByProperty('uuid', uuid) })), data?.handoff === true || verdict === 'yield');
	}
	if (data?.running) startsHeard++;
	remoteSimulating.set(data?.running ? theirs : null);
	arrivalWaits = false;
	queryOwnerLeft = false; // mac-play-walls-guest: a run started or stopped — the query world follows it again
	remoteSimPaused.set(!!(data?.running && data?.paused));
	// a finished run must not leave an interpolation half-applied
	if (!data?.running) import('./moveSmoothing').then((m) => m.clearMoveSmoothing()).catch(() => {});
	// 78 F25: a handed-over run is the same run moving house — no "is simulating" toast
	if (data?.running && !data?.paused && verdict !== 'yield' && !data?.handoff && !olderResumed)
		showToast('▶ ' + nameOf(data.peerId) + ' is simulating physics');
	if (data?.running) ensurePaceTimer();
	// 78 F25: the old initiator's stop is the cue to take the world it handed us (it arrives
	// after its simhandoff and its settling moves on the same ordered connection)
	if (!data?.running && pendingHandoff && theirs === pendingHandoff.from) takeHandoff();
}

// ---- 78 F25: the slow-initiator handoff -------------------------------------------------------
//
// Only the initiator steps the world, so its frame rate is everybody's clock. While a run is on,
// every spectator reports its frame time (`simvote`, every VOTE_EVERY_MS); the initiator hands the
// world to a clearly faster peer (simPace.handoffCandidate + handoffDue: at most 60 % of our frame
// time, for 3 s running, at most once per 10 s) with every body's velocity and the run's start
// poses (`simhandoff`), then stops quietly. The target starts on the stop. Never handed to or by:
// an AI agent's page (1.48.0: an agent never steps), a viewer (its moves would be refused), and
// never away from an initiator that is IN PLAY on its world, walking or flying (its walls exist only there).

function resetPace() {
	pace = { simTime: 0, startedAt: performance.now(), maxSub: pace.maxSub, feed: pace.feed, substeps: 0, dropped: 0 };
	simVotes.clear();
	handoffState = { candidate: null, since: 0, lastHandoff: handoffState.lastHandoff };
	pendingHandoff = null;
}

/** start the vote/handoff round timer (idempotent; it stops itself once no run is on) */
function ensurePaceTimer() {
	startFrameMeter();
	listenForAway();
	if (paceTimer || typeof setInterval !== 'function') return;
	paceTimer = setInterval(paceRound, VOTE_EVERY_MS);
}

function paceRound() {
	/** @type {any} */
	const peer = get(peers);
	const mine = peer?.peer?.id;
	if (signallingDown()) signallingDownAt = Date.now(); // mac-play-sim-successor: were WE the one offline?
	const roundNow = Date.now();
	const roundLateMs = lastRoundAt ? roundNow - lastRoundAt - VOTE_EVERY_MS : 0;
	lastRoundAt = roundNow;
	if (get(simulating)) {
		maybeHandOff(peer, mine);
		// phone-host-handoff: the BEAT — "a step ran here just now" (a hidden tab's timers still fire, its frames do
		// not, so the timer alone proves nothing). A paused run steps nothing and beats anyway, so a paused page that froze
		// goes quiet like a running one (host-away-cards).
		if (get(simulating) && peer && mine && (get(simPaused) || (lastStepEnd && performance.now() - lastStepEnd < BEAT_STEP_MS)))
			peer.send({ type: 'simulate', running: true, paused: get(simPaused), epoch: myEpoch, handoff: true, beat: true });
		return;
	}
	if (get(remoteSimulating)) {
		// mac-play-sim-successor: the stepper's link is up (how long a gap was, if it ever goes)
		const stepper = get(remoteSimulating);
		if (stepper && peer?.connections?.[stepper]?.open) stepperSeenAt = Date.now();
		// a spectator votes; an agent page and a viewer never take the world, so they never vote
		if (!peer || !mine || !peerFacts.mayBeAuthority() || isViewer()) return;
		// phone-host-handoff: a hidden page draws no frames, so its last frame time is stale: it neither votes (so it is
		// never handed the world) nor judges the stepper
		const hidden = pageHidden();
		// paused-handoff-edges (2): `awaySince` = when the stepper's `linkaway` said hidden (0 = visible): a hidden paused
		// page whose handler did not run keeps beating on its timers, so its beats alone never go quiet
		const awaySince = Number(peer.awayPeers?.get?.(stepper)) || 0;
		if (stepper && !loading() && stepperSilent({ now: roundNow, heardAt: Math.max(stepperBeatAt, runMoveAt), beats: stepperBeats, linkOpen: !!peer.connections?.[stepper]?.open, selfHidden: hidden, roundLateMs, awaySince })) {
			deposeSilentStepper(stepper);
			return;
		}
		if (hidden) return;
		const frameMs = currentFrameMs();
		// host-away-followups: `takesPaused` = this build starts a run handed over paused, paused (an older one ignores
		// the handoff's flag and would run it)
		if (frameMs > 0) peer.send({ type: 'simvote', peerId: mine, frameMs: Math.round(frameMs * 10) / 10, dev: myDevice(), takesPaused: true });
		return;
	}
	if (paceTimer) clearInterval(paceTimer);
	paceTimer = null;
}

/** @param {any} peer @param {string | undefined} mine */
function maybeHandOff(peer, mine) {
	if (!peer || !mine || !handoffEnabled || get(simPaused)) return;
	// IN PLAY ON OUR OWN WORLD: the walls stop our player only here (fork 4). mac-play-stop-walls: any Play, not
	// only a Character Controller walker — the built-in flier (the grounded eye-height pin of a walk level too)
	// collides on this world since 30b P3, and a handoff left it walking through every wall (measured: gem-arena,
	// a 7 s stall lifted A's frame time over the line, the world went to B, A walked to z -11.6)
	if (get(isLocked) === true) return;
	const now = Date.now();
	// mac-play-sim-successor: no ping-pong — a peer that took a run over keeps it a while before any automatic handoff
	if (takenOverAt && now - takenOverAt < SUCCESSOR_HOLD_MS) return;
	// 78-int u1: never mid-carry or mid-throw (simPace.handoffBlocked): the hold lives in this world
	let holding = false;
	bodies.forEach((entry) => {
		if (entry.hold === 'user' || entry.hold === 'external') holding = true;
	});
	if (holding) lastHeldAt = now;
	if (handoffBlocked(holding, lastHeldAt, now)) return;
	const open = new Set(peer.openedPeers ?? []);
	const votes = [...simVotes.values()].filter((v) => !open.size || open.has(v.peerId));
	const due = handoffDue(handoffState, handoffCandidate(currentFrameMs(), votes, now), now);
	if (!due) return;
	console.info('[physics] handing the simulation to', due, '(frame', currentFrameMs().toFixed(1), 'ms here, theirs', simVotes.get(due)?.frameMs, 'ms)');
	handOffTo(peer, mine, due);
}

/** the F25 handoff itself: every body's velocity + the run's start poses to `to`, then a quiet stop (the target
 * starts on the stop; one ordered connection) @param {any} peer @param {string} mine @param {string} to */
function handOffTo(peer, mine, to) {
	/** @type {Record<string, number[]>} */
	const velocities = {};
	bodies.forEach((entry) => {
		if (entry.mode !== 'dynamic') return;
		const l = entry.body.linvel();
		const a = entry.body.angvel();
		velocities[entry.object.uuid] = [l.x, l.y, l.z, a.x, a.y, a.z].map((n) => Math.round(n * 1e4) / 1e4);
	});
	/** @type {Record<string, any>} */
	const before = {};
	beforeStates.forEach((row) => (before[row.uuid] = row.before));
	handoffCount++;
	peer.send({ type: 'simhandoff', to, from: mine, velocities, before, ...(get(simPaused) ? { paused: true } : {}) });
	stopSimulation({ handoff: true });
}

// ---- phone-host-handoff: the stepper's page goes away (simAway.js) -----------------------------------

function pageHidden() {
	return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

/** @type {'desktop' | 'phone' | 'vr' | null} */
let myDeviceKind = null;
function myDevice() {
	if (myDeviceKind) return myDeviceKind;
	let coarse = false;
	try {
		coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
	} catch {}
	return (myDeviceKind = deviceOf({ ua: typeof navigator !== 'undefined' ? navigator.userAgent : '', coarse }));
}

/** hidden / pagehide / freeze on the page that steps: hand the world to the best visible spectator NOW, in this
 * handler (the page may be frozen right after it). Unlike the slow-initiator vote this ignores Play, the successor
 * hold and a carry: a page that is away walks nowhere and holds nothing, and its world would stand still.
 * host-away-followups: a PAUSED run moves too, still paused (only to a voter that promised to keep it paused), so the
 * room can resume it without the away page. @param {string} why */
function hostAway(why) {
	if (!get(simulating) || !handoffEnabled) return;
	/** @type {any} */
	const peer = get(peers);
	const mine = peer?.peer?.id;
	if (!peer || !mine) return;
	const now = Date.now();
	const paused = get(simPaused) === true;
	const to = pickAwayTarget(awayVotes([...simVotes.values()], paused), now, { open: peer.openedPeers ?? [] });
	awayStats.last = { why, to, at: now, epoch: myEpoch, paused };
	if (!to) return; // nobody visible voted: the spectators' silence rule is the backstop
	awayStats.handoffs++;
	handoffState.lastHandoff = now;
	console.info('[physics] this page is going away (' + why + '): handing the simulation to', to);
	handOffTo(peer, mine, to);
}

function listenForAway() {
	if (awayListening || typeof document === 'undefined' || typeof window === 'undefined') return;
	awayListening = true;
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'hidden') hostAway('hidden');
	});
	window.addEventListener('pagehide', () => hostAway('pagehide'));
	document.addEventListener('freeze', () => hostAway('freeze'));
}

/** the stepper we watch has its link up and says nothing (its page is frozen or its frames stopped): to this peer
 * it is gone, and the ordinary succession decides who runs the game. Its epoch stays behind: when it wakes, the
 * successor's higher one makes it yield. host-away-cards: a PAUSED run is handed over paused (the successor starts it
paused, as an away handoff does), so the room resumes it without the frozen page. @param {string} stepper */
function deposeSilentStepper(stepper) {
	const paused = get(remoteSimPaused) === true;
	awayStats.silent++;
	awayStats.last = { why: 'silent', stepper, at: Date.now(), epoch: stepperEpoch, paused };
	console.info('[physics] the stepping peer is silent (' + stepper + '): its page is away');
	if (queryWorld) queryOwnerLeft = true;
	remoteSimulating.set(null);
	remoteSimPaused.set(false);
	stepperBeats = 0;
	import('./moveSmoothing').then((m) => m.clearMoveSmoothing()).catch(() => {});
	armSuccession(stepper, false, true, paused);
}

/** a spectator's frame time (initiator side) @param {any} data @param {string} fromPeer the connection's peer */
export function applySimVote(data, fromPeer) {
	// paused-handoff-edges (3): every page hears every vote (a broadcast): remember who starts a run handed over paused,
	// paused (the successor rule prefers them for a paused run). A page never changes its build without a new link.
	if (fromPeer) {
		if (data?.takesPaused === true) pausedTakers.add(String(fromPeer));
		else pausedTakers.delete(String(fromPeer));
	}
	if (!get(simulating)) return;
	const frameMs = Number(data?.frameMs);
	if (!fromPeer || !Number.isFinite(frameMs) || frameMs <= 0) return;
	// host-away-followups: the device kind and the paused-run promise ride along (the away pick reads both; the kind was
	// dropped here before, so "a desktop first" never applied)
	simVotes.set(fromPeer, { peerId: fromPeer, frameMs, at: Date.now(), dev: readDev(data?.dev), takesPaused: data?.takesPaused === true });
}

/** the initiator picked us: remember it, and start on its stop (applySimulate)
 * @param {any} data @param {string} fromPeer the connection's peer */
export function applySimHandoff(data, fromPeer) {
	/** @type {any} */
	const peer = get(peers);
	if (!peer?.peer?.id || data?.to !== peer.peer.id || !fromPeer) return;
	if (get(simulating) || !peerFacts.mayBeAuthority()) return;
	// a run is handed over by the peer that steps it: with no run on, or from another peer, the notice is nothing
	if (get(remoteSimulating) !== fromPeer) return;
	const velocities = data?.velocities && typeof data.velocities === 'object' ? data.velocities : {};
	const before = data?.before && typeof data.before === 'object' ? data.before : {};
	pendingHandoff = { from: fromPeer, at: Date.now(), velocities, before, paused: data?.paused === true };
}

function takeHandoff() {
	const handoff = pendingHandoff;
	pendingHandoff = null;
	if (!handoff || Date.now() - handoff.at > VOTE_STALE_MS || get(simulating)) return;
	handoffCount++;
	// the settling moves are still easing in: land them before the world is built from the poses
	import('./moveSmoothing')
		.then((m) => m.clearMoveSmoothing())
		.catch(() => {})
		.then(() => startSimulation({ handoff }))
		.catch((error) => console.warn('taking over the simulation failed', error));
}

/** TEST/DEBUG: switch the handoff off (or back on) on THIS peer @param {boolean} on */
export function setSimHandoffEnabled(on) {
	handoffEnabled = !!on;
}

/** 78 F25: this run's pace on THIS peer — sim seconds stepped (timeScale removed) since the run
 * started here, the live caps, the measured costs, the frame time and the handoff count. */
export function physicsPace() {
	return {
		running: !!world,
		simTime: pace.simTime,
		wallMs: world ? performance.now() - pace.startedAt : 0,
		/** wall ms up to the last frame that stepped (simTime is exact at that moment, to one substep) */
		steppedWallMs: world ? lastStep - pace.startedAt : 0,
		maxSub: pace.maxSub,
		feed: pace.feed,
		substeps: pace.substeps,
		dropped: pace.dropped,
		substepMs: Math.round(substepEma * 1000) / 1000,
		frameMs: Math.round(currentFrameMs() * 10) / 10,
		votes: [...simVotes.values()],
		handoffs: handoffCount,
		pendingHandoff: pendingHandoff ? pendingHandoff.from : null,
		handoffEnabled
	};
}

/** @param {string} peerId */
export function physicsPeerDisconnected(peerId) {
	// mac-play-sim-successor: our own signalling is down and this was the last peer of the run we step — we are the
	// one that went offline, so the room has (or will have) a successor; our run carries on for our player alone
	// until a link is back, and then gives way (yieldOrphanedRun)
	if (get(simulating) && (signallingDown() || Date.now() - signallingDownAt < ORPHAN_SIGNAL_MS)) {
		/** @type {any} */
		const peer = get(peers);
		const left = [...(peer?.openedPeers ?? [])].map(String).filter((id) => id !== peerId);
		if (!left.length) orphanedRun = { at: Date.now() };
	}
	simVotes.delete(peerId); // 78 F25: a peer that left cannot take the world
	if (pendingHandoff?.from === peerId) pendingHandoff = null;
	pausedTakers.delete(peerId);
	if (get(remoteSimulating) === peerId) {
		if (queryWorld) queryOwnerLeft = true; // mac-play-walls-guest: our player keeps the level's walls
		// paused-handoff-edges (1): a run that was PAUSED when its stepper left moves paused, as the away and silent
		// paths do (before, the leave path armed the succession without the flag and the successor ran it)
		const paused = get(remoteSimPaused) === true;
		remoteSimulating.set(null);
		remoteSimPaused.set(false);
		import('./moveSmoothing').then((m) => m.clearMoveSmoothing()).catch(() => {});
		armSuccession(peerId, false, false, paused); // mac-play-sim-successor: one remaining player takes the run over
	} else if (arrivalWaits) void arriveInScene();
	// B5: drop that peer's grab claim, or their crate stays theirs forever
	bodies.forEach((entry) => {
		if (entry.holdPeer === peerId) entry.holdPeer = null;
	});
}

// ---- mac-play-sim-successor: a shared game survives the peer that runs its physics leaving ------------
//
// Only the stepping peer simulates, so when it left (closed its tab, lost its network, reloaded) every other peer
// only cleared `remoteSimulating` and the dynamic bodies froze where they were for everyone still playing. Now, once
// the stepper's link is FINALIZED (its own goodbye, or the existing reconnect window run out: handleDisconnected),
// every remaining peer computes the same successor from data it already holds (simSuccessor.pickSuccessor: players
// in Play, no agents, no viewers under a roles map, an admin first, else the lowest id) and that ONE peer starts the
// run from what it has: the poses the move stream left it and a velocity per body from the stream's last two poses,
// through the 78 F25 handoff path (`startSimulation({handoff})`: a run moving house, not a restart). It announces
// with the ordinary `simulate` (handoff: true, so no "is simulating" toast), repeated a few times so a peer whose own
// window on the old stepper ran longer adopts it when it gets there. Nothing about who is BELIEVED changes: every
// receiver judges that start with the unchanged `simulateVerdict`; two successors (two different views of who is in
// Play) are a 29-F race and the lower id keeps the world. A take-over is refused while any stepper is known here
// (takeOverVerdict 'present'), and nothing here ever runs while the stepper's link is up.

/** a `move` from a peer landed here: keep the stepper's last two poses per body (the velocity a take-over starts
 * the body with). Spectators only; anything not from the peer we watch is ignored.
 * @param {string} uuid @param {any} pos @param {any} rot @param {string | null | undefined} fromPeer */
export function noteRunPose(uuid, pos, rot, fromPeer) {
	if (!fromPeer || fromPeer !== get(remoteSimulating) || get(simulating)) return;
	if (!Array.isArray(pos) || pos.length < 3 || !Array.isArray(rot) || rot.length < 3) return;
	if (![...pos.slice(0, 3), ...rot.slice(0, 3)].every(Number.isFinite)) return;
	runMoveAt = Date.now();
	const row = {
		t: performance.now(),
		pos: new THREE.Vector3(pos[0], pos[1], pos[2]),
		quat: new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]))
	};
	const list = runPoses.get(uuid);
	if (!list) runPoses.set(uuid, [row]);
	else {
		list.push(row);
		if (list.length > 2) list.shift();
	}
}

/** each body's velocity as the stream last showed it ([lx, ly, lz, ax, ay, az]); a body the stream had stopped
 * moving (no move in the last 400 ms of the stream) is at rest, and gets none */
function successionVelocities() {
	/** @type {Record<string, number[]>} */
	const out = {};
	let newest = 0;
	runPoses.forEach((list) => (newest = Math.max(newest, list[list.length - 1].t)));
	runPoses.forEach((list, uuid) => {
		if (list.length < 2) return;
		const a = list[0];
		const b = list[list.length - 1];
		if (newest - b.t > 400 || b.t - a.t > 600) return;
		const v = velocityFromSamples(list);
		out[uuid] = [v.linvel.x, v.linvel.y, v.linvel.z, v.angvel.x, v.angvel.y, v.angvel.z].map((n) => Math.round(n * 1e4) / 1e4);
	});
	return out;
}

/** the stepper `gone` left the room: decide (after a breath, so a burst of teardowns settles) who runs the game now
 * @param {string} gone */
function armSuccession(gone, quiet = false, away = false, paused = false) {
	if (!peerFacts.mayBeAuthority()) return; // an agent's page never steps; it adopts whoever does
	if (succession) clearTimeout(succession.timer);
	const seenAt = quiet ? Date.now() : Math.max(stepperSeenAt, runMoveAt) || Date.now();
	succession = { from: gone, name: gone ? nameOf(gone) : '', seenAt, tries: 0, skip: [], timer: null, away, paused };
	succession.timer = setTimeout(decideSuccession, SUCCESSION_SETTLE_MS);
}

function hasOpenPeers() {
	/** @type {any} */
	const peer = get(peers);
	return [...(peer?.openedPeers ?? [])].length > 0;
}

/** phone-host-handoff: the epoch of the run this peer steps (peerHandler's handshake push carries it) */
export function simEpoch() {
	return myEpoch;
}

/** our own link to the signalling server is down (peerjs `disconnected`, or not open): we are the one offline */
function signallingDown() {
	/** @type {any} */
	const p = /** @type {any} */ (get(peers))?.peer;
	return !!p && (p.disconnected === true || p.open === false);
}

/**
 * A run this peer kept stepping alone while it was offline is no longer the room's run: the room's successor has
 * stepped it meanwhile. On the first link that opens again (peerHandler.sendHandshake, BEFORE it pushes our
 * `simulate`) the orphaned run stops quietly — the 29-F yield, so it sends no settling moves and records no undo —
 * and the handshake that follows makes us adopt the room's run. If nobody steps a few seconds on, the successor rule
 * runs again (it may pick us). A voluntary yield by the peer that was away: no message, no field, receivers unchanged.
 * Two ways to know we were the one away: we finalized the run's last peer while our signalling was down
 * (physicsPeerDisconnected), or this handshake HEALS a link that was down `downMs` >= ORPHAN_DOWN_MS while it was.
 * @param {{downMs?: number}} [opts] @returns {boolean} whether a run was given up
 */
export function yieldOrphanedRun(opts = {}) {
	const downMs = Number(opts.downMs) || 0;
	const awayLong = downMs >= ORPHAN_DOWN_MS && Date.now() - signallingDownAt < downMs + 2 * VOTE_EVERY_MS;
	if (!orphanedRun && !awayLong) return false;
	orphanedRun = null;
	if (!get(simulating)) return false;
	orphanYields++;
	console.info('[physics] back online: the room kept the game running, so the run kept here while offline gives way');
	stopSimulation({ yielded: true });
	setTimeout(() => {
		if (get(simulating) || get(remoteSimulating)) return;
		armSuccession('', true);
	}, ORPHAN_RECHECK_MS);
	return true;
}

/** the facts every peer holds, as THIS peer sees them @param {string} gone @param {string[]} skip */
function successionFacts(gone, skip = []) {
	/** @type {any} */
	const peer = get(peers);
	const me = peer?.peer?.id ? String(peer.peer.id) : null;
	const open = [...(peer?.openedPeers ?? [])].map(String).filter((id) => !skip.includes(id));
	const modes = /** @type {Record<string, string>} */ (get(peerPlayModes) ?? {});
	const info = /** @type {any} */ (get(rolesInfo));
	const agents = peerFacts.agentsAmong(open, me);
	return {
		me,
		peers: open,
		gone,
		playing: (/** @type {string} */ id) => (id === me ? get(playingNow) : modes[id] === 'playing'),
		agents,
		roleOf: typeof info?.roleOf === 'function' ? (/** @type {string} */ id) => info.roleOf(id) : null,
		selfOffline: signallingDown(),
		away: awaySuccessors(peer, me, open),
		// paused-handoff-edges (3): a paused run prefers a page that keeps it paused (this one does)
		paused: succession?.paused === true,
		pausedTakers: [...pausedTakers, ...(me ? [me] : [])],
		olderStarts: succession ? succession.away !== true : true
	};
}

/** host-away-cards: the pages that are away (their last `linkaway` said hidden or frozen), this one too while it is
 * hidden: the successor rule passes them over as the frame-time vote does (simSuccessor `away`)
 * @param {any} peer @param {string | null} me @param {string[]} open @returns {string[]} */
function awaySuccessors(peer, me, open) {
	const ids = [...(peer?.awayPeers?.keys?.() ?? [])].map(String).filter((id) => open.includes(id));
	if (me && pageHidden()) ids.push(me);
	return ids;
}

function decideSuccession() {
	const s = succession;
	if (!s) return;
	// half a scene is no world to step: decide once the load is done
	if (loading()) {
		void loadSettled().then(() => {
			if (succession === s) decideSuccession();
		});
		return;
	}
	const facts = successionFacts(s.from, s.skip);
	const { pick, why, resumes } = pickSuccessor(facts);
	const verdict = takeOverVerdict({ simulating: get(simulating) === true, remote: get(remoteSimulating), me: facts.me, pick, why });
	lastSuccession = { from: s.from, pick, why, verdict, tries: s.tries, at: Date.now(), paused: s.paused === true, resumes: resumes === true };
	if (verdict === 'present' || verdict === 'none') {
		succession = null;
		return;
	}
	if (verdict === 'pause') {
		succession = null;
		showToast(`The game's host left. Nobody here can run the game, so it is paused.`, undefined, PLAY_NOTICE_PAUSE);
		return;
	}
	if (verdict === 'wait') {
		// the pick starts and we adopt its `simulate`; a pick that never does (its page stalled, or it left too and
		// our window on it is still open) is passed over on the second miss
		s.tries++;
		if (s.tries >= 2 && pick && !s.skip.includes(pick)) s.skip.push(pick);
		s.timer = setTimeout(decideSuccession, SUCCESSION_WAIT_MS);
		return;
	}
	succession = null;
	takeOver(s);
}

/** counts the scenes this page replaced: a start that was on its way when one went away starts nothing */
let sceneRuns = 0;
/** a take-over is starting its run */
let takingOver = false;
/**
 * A scene is being replaced here: its run ends quietly (no settling moves, no undo step), and so does a run that is only on
 * its way. A guest alone in one scene takes the run over there; before, a hop back to the host's scene could overtake that
 * start, and the guest then stepped the HOST's scene and took its run away.
 */
export function endRunForScene() {
	sceneRuns++;
	arrivalWaits = false;
	if (succession) clearTimeout(succession.timer);
	succession = null;
	if (get(simulating)) stopSimulation({ yielded: true });
}
/** we came into a scene somebody here may run, and have not heard who does */
let arrivalWaits = false;
/**
 * This peer travelled into a scene; the load ended the run of the one it left. With somebody here who may run this one,
 * their word decides. Alone, nobody else will ever start it, and a player still in Play stood there with no walls and no
 * ground: it starts as pressing Play here starts it. Asked again when somebody leaves before that word came (their link can
 * look open for seconds after their page is gone).
 */
export async function arriveInScene() {
	const scene = sceneRuns;
	const [{ sameRoomOrUnknown }, { simOnArrival }] = await Promise.all([import('./peerScenes'), import('./playMode')]);
	if (scene !== sceneRuns) return;
	arrivalWaits = false;
	if (get(simulating) || get(remoteSimulating) || succession || takingOver) return;
	const conns = /** @type {any} */ (get(peers))?.connections ?? {};
	arrivalWaits = Object.keys(conns).some((id) => conns[id]?.open && sameRoomOrUnknown(id));
	if (!arrivalWaits) simOnArrival();
}
// a load that ended starts the watch on the stepper afresh: what was not heard in another scene, or while the page was busy
// loading, says nothing about the one that runs this scene
sceneLoad.subscribe((job) => {
	if (!job && get(remoteSimulating) && stepperBeatAt) stepperBeatAt = Date.now();
});

/** we are the pick: the run carries on here from the state the stream left us @param {NonNullable<typeof succession>} s */
function takeOver(s) {
	const scene = sceneRuns;
	takingOver = true;
	const velocities = successionVelocities();
	runPoses.clear();
	takeOverCount++;
	import('./moveSmoothing')
		.then((m) => m.clearMoveSmoothing())
		.catch(() => {})
		.then(async () => {
			if (scene !== sceneRuns || get(simulating) || get(remoteSimulating)) return false; // another scene, or somebody got there first: adopt them
			await startSimulation({ handoff: { from: s.from, velocities, before: {}, ...(s.paused ? { paused: true } : {}) } });
			return get(simulating) === true;
		})
		.then((started) => {
			const gapMs = Date.now() - s.seenAt;
			lastSuccession = { ...(lastSuccession ?? {}), took: !!started, gapMs };
			if (!started) return;
			takenOverAt = Date.now();
			console.info('[physics] the stepping peer left (' + s.from + '): this peer runs the game now, ' + Object.keys(velocities).length + ' bodies in motion, gap ' + gapMs + ' ms');
			if (s.from && gapMs > SUCCESSION_NOTICE_GAP_MS) showToast(`The game's host ${s.away ? 'is away' : 'left'}. You now run it.`, undefined, PLAY_NOTICE_USERS);
			for (const ms of SUCCESSION_REANNOUNCE_MS)
				setTimeout(() => {
					/** @type {any} */
					const peer = get(peers);
					if (get(simulating) && peer?.peer?.id) peer.send({ type: 'simulate', running: true, paused: get(simPaused), epoch: myEpoch, handoff: true });
				}, ms);
		})
		.catch((error) => console.warn('taking the game over failed', error))
		.finally(() => (takingOver = false));
}

/** a peer's run start was adopted here: if the peer we watched before is gone (or we knew the stepper left),
 * this is the successor — say so to a player when the world stood still long enough to notice
 * @param {string} theirs @param {string | null} before @param {any} peer
 * @param {boolean} [theirsPaused] @param {boolean} [olderResumed] an older build started a paused run we held running */
function noteSuccessor(theirs, before, peer, theirsPaused = false, olderResumed = false) {
	const knewLeft = !!succession;
	const away = succession?.away === true;
	// paused-handoff-edges (3): an older build that takes a paused run over starts it RUNNING (it ignores the handoff's
	// paused flag). It is only the pick when no page that keeps it paused can be: say so, whatever the gap
	const resumed = succession?.paused === true && !theirsPaused;
	const oldGone = !!before && !peer?.connections?.[before]?.open;
	if (succession) clearTimeout(succession.timer);
	succession = null;
	const seenAt = Math.max(stepperSeenAt, runMoveAt);
	stepperSeenAt = Date.now();
	if (olderResumed) {
		// the frozen case: no succession is pending here (a newer page held the run, paused) and the page we watched
		// may still be in the room, so neither gate below would let the notice through
		resumedByOlder++;
		lastSuccession = { ...(lastSuccession ?? {}), adopted: theirs, resumed: true, displaced: before ?? peer?.peer?.id ?? null };
		showToast(`The game was paused. ${nameOf(theirs)} now runs it on an older version of the app, so the game is running again.`, undefined, PLAY_NOTICE_USERS);
		return;
	}
	if (!knewLeft && !oldGone) return;
	const gapMs = seenAt ? Date.now() - seenAt : 0;
	lastSuccession = { ...(lastSuccession ?? {}), adopted: theirs, gapMs };
	if (resumed) {
		resumedByOlder++;
		lastSuccession = { ...lastSuccession, resumed: true };
		showToast(`The game's host ${away ? 'is away' : 'left'} while the game was paused. ${nameOf(theirs)} now runs it on an older version of the app, so the game is running again.`, undefined, PLAY_NOTICE_USERS);
	} else if (gapMs > SUCCESSION_NOTICE_GAP_MS) showToast(`The game's host ${away ? 'is away' : 'left'}. ${nameOf(theirs)} now runs it.`, undefined, PLAY_NOTICE_USERS);
}

/**
 * TEST/DEBUG (and the refusal half of the rule): ask to take the run over NOW, as if its stepper had left. Refused
 * ('present') while any stepper is known here — a peer never takes a running world from a stepper that is present;
 * otherwise the ordinary decision runs ('start' / 'wait' / 'pause' / 'none').
 * @returns {string} the verdict
 */
export function maybeTakeOverSimulation() {
	const remote = get(remoteSimulating);
	const facts = successionFacts(remote ?? '');
	const { pick, why } = pickSuccessor(facts);
	const verdict = takeOverVerdict({ simulating: get(simulating) === true, remote, me: facts.me, pick, why });
	lastSuccession = { from: remote, pick, why, verdict, asked: true, at: Date.now() };
	if (verdict === 'start') takeOver({ from: '', name: '', seenAt: Date.now(), tries: 0, skip: [], timer: null });
	return verdict;
}

/** mac-play-sim-successor: what this peer knows about the last succession (debug / suites) */
export function successionDebug() {
	return { away: { ...awayStats, myEpoch, seenEpoch, stepperEpoch, stepperBeats, stepperBeatAt, resumeHoldUntil, hidden: pageHidden(), device: myDevice() }, pending: succession ? { from: succession.from, tries: succession.tries, skip: [...succession.skip] } : null, last: lastSuccession, takeOvers: takeOverCount, takenOverAt, resumedByOlder, pausedTakers: [...pausedTakers], stepperSeenAt, runMoveAt, poses: runPoses.size, orphaned: !!orphanedRun, orphanYields, signallingDown: signallingDown(), signallingDownAgoMs: signallingDownAt ? Date.now() - signallingDownAt : null };
}

/**
 * 21-E6: the LIVE world + the rapier module, or null when nothing is simulating.
 *
 * This is the whole seam the character walker needs, and it is a getter rather than an
 * export of `world` because `world` is reassigned on every start and NULLED on stop —
 * a binding captured once would be stale for the rest of the session. Returning null
 * IS the contract, not a failure: the world exists only while a sim runs, which is why
 * the walker's ground resolution is tiered rather than assuming rapier is there.
 *
 * A caller building a collider through this owns it entirely: it gets no `colliderOwner`
 * entry, so physics.js's own body list, write-back, impact and sensor paths all skip it
 * (both already look every handle up and bail on an unknown one).
 * @returns {{world: any, RAPIER: any, steps: number} | null}
 */
export function physicsRuntime() {
	return world && RAPIER ? { world, RAPIER, steps: worldSteps } : null;
}

/** 197-walker-hidden: the stepping world keeps the collider of an object that was hidden or deleted mid-run; the
 * player's own queries pass this (sim/playerSolid.js) so the player does not walk into what is not there */
const stepSolid = playerSolidFilter((handle) => colliderOwner.get(handle));

// ---- mac-play-walls-guest: THE PLAYER'S WORLD ON A PEER THAT DOES NOT STEP --------------------------------
//
// Only the stepping peer has `world`, so a guest's player had no walls (sim/queryWorld.js says why and what).
// While ANOTHER peer steps the level's world and this peer's player walks or flies, the walker asks for
// `playerWorldRuntime()` and gets a QUERY WORLD built here from this peer's own scene: the same collider specs
// startSimulation builds (every top-level object; sensors and water are pass-through for the player, so they
// are left out), bodies the other peer simulates and flow-animated platforms as kinematic copies of their
// replicated poses. Built on the first ask, kept while asked, freed when this peer starts stepping itself,
// when nobody steps any more, or 2 s after the last ask (Play left). LOCAL: no message, no save, no owner change.

/** @type {import('./sim/queryWorld.js').QueryWorld | null} */
let queryWorld = null;
let queryAskedAt = 0;
/** the peer that stepped the world left the room while our player used its query world */
let queryOwnerLeft = false;
let querySyncAt = 0;
let queryScanAt = 0;
/** @type {{graphs: any, revision: any, locked: any, hidden: string}} */
let queryScanFor = { graphs: null, revision: null, locked: null, hidden: '' };
/** @type {ReturnType<typeof setInterval> | null} */
let queryReaper = null;
const QUERY_SCAN_MS = 250; // a fixed collider moved in the editor reaches the query world within this
const QUERY_IDLE_MS = 2000;

function dropQueryWorld() {
	queryOwnerLeft = false;
	queryScanMs = 0;
	queryScanMax = 0;
	if (queryReaper) clearInterval(queryReaper);
	queryReaper = null;
	if (!queryWorld) return;
	queryLib.freeQueryWorld(queryWorld);
	queryWorld = null;
}

/** a block of settings, as its reader takes it @param {any} v */
const isBlock = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** cloth or a rope (softbody/): walked through and drawn elsewhere, never a solid of its own @param {any} object */
const isSoft = (object) => object.isMesh && !object.isSkinnedMesh && (isBlock(object.userData?.cloth) || isBlock(object.userData?.rope));

/** the things a cloth can lie on, out of `objects`, each following its object (softbody/softRuntime.js)
 * @param {any} group @param {any[]} objects */
export function softRows(group, objects) {
	return queryRows(group, objects);
}

/** the rows: every top-level object as startSimulation builds it, minus what the player passes through. `only`: just
 * these, and all of them follow their object @param {any} group @param {any[]} [only] */
function queryRows(group, only) {
	const params = collectParams(group);
	const locked = editedElsewhere();
	/** @type {import('./sim/queryWorld.js').QueryRow[]} */
	const rows = [];
	(only ?? group.children).forEach((/** @type {any} */ object) => {
		if (isSoft(object)) return;
		const p = params[object.uuid];
		if (p?.sensor || p?.group === 'water') return; // the walker sweeps EXCLUDE_SENSORS: nothing to stop it
		if (object.visible === false) return; // 197-walker-hidden: a hidden object is not there for the player
		const dynamic = !!p && p.mass != null && !p.forceStatic && !locked.has(object.uuid);
		const moving = !!only || dynamic || isAnimatedTarget(object.uuid);
		const pose = moving
			? object.scale.toArray().map((/** @type {number} */ v) => Math.round(v * 1e4)).join(',')
			: [...object.position.toArray(), ...object.quaternion.toArray(), ...object.scale.toArray()].map((v) => Math.round(v * 1e4)).join(',');
		const key = shapeKeyOf(p, object) + '|' + (object.geometry?.uuid ?? '') + '|' + (moving ? 'm' : 'f') + '|' + pose;
		// the spec (an AABB walk over the object's meshes) only when the row is (re)built
		rows.push({ uuid: object.uuid, object, key, spec: () => specOf(object, p, dynamic), groups: interactionGroups(p?.group ?? 'default', p?.collidesWith), moving });
	});
	return rows;
}

/** rebuild what changed: the rows, the ground, the scatter's rocks */
function scanQueryWorld(/** @type {any} */ group) {
	if (!queryWorld) return;
	queryLib.syncRows(queryWorld, queryRows(group));
	const cfg = get(scenePhysicsGround);
	if (cfg?.enabled) {
		const height = cfg.height ?? 0;
		ensureWaterRoot(group);
		beginWaterFrame();
		const holes = waterHoles(currentWaterVolumes(), height);
		setLiveGroundHoles(holes);
		queryLib.setGround(queryWorld, height + '|' + holesKey(holes), groundSlabs(height, holes), GROUND_THICK);
	} else queryLib.setGround(queryWorld, 'off', [], GROUND_THICK);
	// 48 B1: the scatter's rocks (its builders arrive with the first stepping world, or are loaded here)
	if (!scatterBuild && !queryScatterAsked) {
		queryScatterAsked = true;
		Promise.all([import('./terrainSurface'), import('./scatterColliders')])
			.then(([a, b]) => {
				scatterRuntime ??= a;
				scatterBuild ??= b;
			})
			.catch(() => {});
	}
	if (scatterRuntime && scatterBuild) {
		/** @type {Set<string>} */
		const live = new Set();
		group.traverse((/** @type {any} */ o) => {
			const block = o.userData?.terrainScatter;
			if (!block || !queryWorld) return;
			live.add(o.uuid);
			if (queryWorld.extra.get(o.uuid)?.key === block) return;
			const { sets, pending } = scatterRuntime.scatterPhysicsSets(o);
			o.updateWorldMatrix(true, false);
			const descs = sets.length ? scatterBuild.terrainScatterDescs(RAPIER, sets, o.matrixWorld) : [];
			queryLib.setExtra(queryWorld, o.uuid, pending ? null : block, descs, interactionGroups('default'));
		});
		queryLib.pruneExtra(queryWorld, live);
	}
}
let queryScatterAsked = false;

/**
 * THE WORLD THIS PEER'S PLAYER COLLIDES WITH: the stepping world when we step, else (another peer steps the level)
 * the query world, built and brought up to date here at most once a frame. Null when no world exists anywhere.
 * The walker and the built-in flier ask through this; `ask: false` (a pack door's leaf) reads it without
 * creating or keeping it. @param {{ask?: boolean}} [opts]
 * @returns {{world: any, RAPIER: any, steps: number, query?: boolean, solid?: (collider: any) => boolean} | null}
 */
export function playerWorldRuntime(opts = {}) {
	if (world && RAPIER) {
		if (queryWorld) dropQueryWorld();
		return { world, RAPIER, steps: worldSteps, solid: stepSolid };
	}
	// the level's walls do not leave with a player: a world whose stepping peer LEFT the room stays up for our
	// player until Play ends (its bodies hold their last replicated poses). A run that STOPPED takes it away, as
	// it takes the walls from the stepping peer's own player.
	if (!get(remoteSimulating) && !(queryWorld && queryOwnerLeft)) {
		if (queryWorld) dropQueryWorld();
		return null;
	}
	const ask = opts.ask !== false;
	if (!queryWorld && !ask) return null;
	if (!RAPIER) {
		if (ask) warmup().catch(() => {});
		return null;
	}
	const group = get(objectsGroup);
	if (!group) return null;
	const now = performance.now();
	if (ask) queryAskedAt = now;
	if (!queryWorld) {
		queryWorld = queryLib.createQueryWorld(RAPIER);
		queryScanAt = 0;
		querySyncAt = 0;
		queryReaper = setInterval(() => {
			if (performance.now() - queryAskedAt > QUERY_IDLE_MS) dropQueryWorld();
		}, 1000);
	}
	const qw = /** @type {import('./sim/queryWorld.js').QueryWorld} */ (queryWorld);
	// once a frame (the walker cuts a long frame into parts and asks for each)
	if (now - querySyncAt > 4) {
		const t0 = now;
		const dt = querySyncAt ? (now - querySyncAt) / 1000 : 1 / 60;
		querySyncAt = now;
		const graphs = get(flowGraphs);
		const revision = get(sceneRevision);
		const locked = get(lockedObjects);
		const f = queryScanFor;
		// 197-walker-hidden: a hide or a show (a collected pickup, an opened gate) is a rescan THIS frame
		const hidden = hiddenKey(group.children);
		if (!qw.steps || now - queryScanAt > QUERY_SCAN_MS || f.graphs !== graphs || f.revision !== revision || f.locked !== locked || f.hidden !== hidden) {
			queryScanAt = now;
			queryScanFor = { graphs, revision, locked, hidden };
			const s0 = performance.now();
			scanQueryWorld(group);
			const sm = performance.now() - s0;
			queryScanMs = queryScanMs ? queryScanMs * 0.9 + sm * 0.1 : sm;
			queryScanMax = Math.max(queryScanMax, sm);
		}
		queryLib.followMoving(qw);
		// its colliders reach the scene queries on a step: a fresh world steps before its first answer
		queryLib.stepQueryWorld(qw, dt);
		const ms = performance.now() - t0;
		qw.syncMs = qw.syncMs ? qw.syncMs * 0.9 + ms * 0.1 : ms;
	}
	return { world: qw.world, RAPIER, steps: qw.steps, query: true };
}

let queryScanMs = 0;
let queryScanMax = 0;
/** test/debug: the query world's size and cost (null when there is none). `bytes` (asked for) = its rapier snapshot,
 * the size of the world's state, beside the stepping world's when this peer steps one. @param {{bytes?: boolean}} [opts] */
export function playerQueryWorldDebug(opts = {}) {
	const stats = queryLib.queryWorldStats(queryWorld);
	if (!stats || !queryWorld) return stats;
	/** @type {any} */
	const out = { ...stats, scanMs: Math.round(queryScanMs * 1000) / 1000, scanMaxMs: Math.round(queryScanMax * 1000) / 1000, ownerLeft: queryOwnerLeft };
	if (opts.bytes) {
		try {
			out.bytes = queryWorld.world.takeSnapshot().length;
		} catch {
			out.bytes = null;
		}
	}
	return out;
}
/** test/debug: the STEPPING world's snapshot size (the host's), for the comparison @returns {number | null} */
export function steppingWorldBytes() {
	try {
		return world ? world.takeSnapshot().length : null;
	} catch {
		return null;
	}
}

/**
 * 65 walk: which object a collider belongs to (its uuid), or null (the ground, a caller's own collider). The walk's
 * ground probe casts a rapier ray while a sim runs and must skip a walker's own colliders and ride what it hit.
 * @param {number} handle @returns {{uuid: string, sensor: boolean} | null}
 */
export function colliderOwnerOf(handle) {
	const o = colliderOwner.get(handle);
	return o ? { uuid: o.uuid, sensor: o.sensor } : null;
}

/** B4: test/debug view of the world-level state (ground, bounds, timing) */
/** 36 X2: a collider's rapier shape type by NAME ('TriMesh', 'Cuboid' …) for the debug views. @param {any} c */
function shapeNameOf(c) {
	return RAPIER?.ShapeType?.[c.shapeType?.()] ?? null;
}

export function physicsWorldDebug() {
	return {
		running: !!world,
		groundHandle,
		groundEnabled: !!groundCollider,
		// 36-fb-water F12: the ground's slabs (1 = no water cuts it) + the holes' key
		groundSlabs: groundColliders.length,
		groundHoles: groundHolesKey,
		groundTop: groundCollider ? (get(scenePhysicsGround).height ?? 0) : null,
		bodies: bodies.length,
		ownerHandles: [...colliderOwner.keys()],
		oobPending: oobCount,
		// B7: the FIXED half of the construction — createBodyFor's other branch, and the
		// one physicsDebug says nothing about. Named, for the same parity reason.
		fixed: [...fixedBodies.keys()].map((uuid) => ({
			name: get(objectsGroup)?.getObjectByProperty('uuid', uuid)?.name ?? uuid,
			colliders: (fixedColliders.get(uuid) ?? []).length,
			shapes: (fixedColliders.get(uuid) ?? []).map(shapeNameOf), // 36 X2
			shapeKey: fixedShapeKeys.get(uuid) ?? null
		})),
		beforeStates: beforeStates.length,
		suspended: [...suspendedForRun],
		// 48 B1: per scattered terrain, how many static instance colliders this run built
		scatter: [...scatterBodies].map(([uuid, e]) => ({ uuid, colliders: e.count, pending: e.pending }))
	};
}

/**
 * test/debug view of the live bodies.
 *
 * B7 widened it with the four fields the createBodyFor extraction could plausibly have
 * broken silently — the write-back bookkeeping (`offset`, `initialQuat`), the collider
 * change-detection key and the body mass. `flow-spawner` section 1 compares these
 * against a snapshot taken from the pre-extraction code, which is the only safe way to
 * land a refactor of the construction block. `name` is there so that comparison can be
 * keyed by something stable across runs (uuids are fresh every time).
 */
/** mcp-fix: why an object can never carry a joint (no body is built for it), or null. Bodies exist only for
 * top-level objects with a shape.
 * @param {any} object @returns {string|null} */
export function jointBodyProblem(object) {
	if (!object) return 'not found';
	if (object.parent !== get(objectsGroup)) return 'it is inside a group, and physics bodies are built for top-level objects only';
	if (!specOf(object, undefined, false)) return 'it has no shape to simulate (a light or an empty)';
	return null;
}

/** mcp-fix: joints of the running world that could not be built (a side has no body) @returns {string[]} ids */
export function unbuiltJointIds() {
	return world ? get(sceneJoints).filter((j) => !liveJoints.has(j.id)).map((j) => j.id) : [];
}

/** 37-fx test view: ids of the joints live in the stepping world */
export function liveJointIds() {
	return [...liveJoints.keys()];
}

export function physicsDebug() {
	return bodies.map((entry) => ({
		uuid: entry.object.uuid,
		name: entry.object.name || entry.object.type,
		mode: entry.mode,
		hull: !!entry.hull,
		offset: entry.offset.toArray(),
		initialQuat: entry.initialQuat.toArray(),
		shapeKey: entry.shapeKey,
		mass: entry.body?.mass?.() ?? null,
		linearDamping: entry.body?.linearDamping?.() ?? null,
		angularDamping: entry.body?.angularDamping?.() ?? null,
		gravityScale: entry.body?.gravityScale?.() ?? null, // 102b
		hold: entry.hold,
		bodyType: entry.body?.bodyType?.(),
		sleeping: entry.body?.isSleeping?.() ?? null,
		linvel: entry.body?.linvel?.() ?? null,
		angvel: entry.body?.angvel?.() ?? null,
		oob: !!entry.oob,
		holdPeer: entry.holdPeer ?? null,
		colliders: entry.colliders.map((/** @type {any} */ c) => c.handle),
		shapes: entry.colliders.map(shapeNameOf), // 36 X2: what rapier really holds
		ccd: entry.body?.isCcdEnabled?.() ?? null,
		bodyRot: entry.body?.rotation?.() ?? null
	}));
}

// 33 E4: leaving Edit (to Interact, or into Play) hands every parked body back to physics.
// Module-level and LAST: subscribe runs synchronously at eval, so `bodies` above must exist.
let wasEditParking = false;
function onModeChange() {
	const now = editParking();
	if (wasEditParking && !now) releaseParkedBodies();
	wasEditParking = now;
}
editorMode.subscribe(onModeChange);
isLocked.subscribe(onModeChange);
