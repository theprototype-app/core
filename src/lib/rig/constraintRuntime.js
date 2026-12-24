// 102 M7 — CONSTRAINTS AT RUN TIME: evaluate every object's `userData.constraints` once a frame,
// after animation (mixers, clips, the sequencer) and before physics reads the poses, on EVERY
// peer from the replicated records and targets. Nothing here sends: no pose, no bone, no message.
//
// THE BASE RULE (golden rule 10, the propPlayback shape): a constrained node's pose is LOCAL
// derived state laid over its authored pose, so the authored pose (the "base") is remembered:
//   - at the start of a frame, a node still showing exactly what we wrote last frame is put back
//     on its base (nobody else touched it), and the constraints run again from there;
//   - a node showing anything else was moved by someone (an animation, a remote move, an undo,
//     the gizmo): that pose IS the new base;
//   - every serializer parks the base through parkHooks, so saves, the peer sync and exports
//     never carry a constrained pose as authored (the GLB export's "bake constraints" opts in);
//   - a gizmo drag HOLDS the object (Scene.svelte, beside suspendAnimation): it sits on its base
//     so the gizmo edits the base, and the drag's move message carries the base.
// A dynamic physics body is left to physics while a simulation runs (physics owns that pose).
//
// Flow nodes override a weight or a target LOCALLY (every peer runs the same replicated graph,
// so every peer sets the same override); an override not refreshed for 250 ms lapses.
//
// 65-servo: a SERVO stands where its command puts it on the SHARED session clock (servoCore.js),
// so the runtime reads `sessionNow()` once a frame and two peers draw the same angle; a STROKE stop
// pulls its joint back toward the joint's base (the authored pose this file already keeps).

import { get } from 'svelte/store';
import * as THREE from 'three';
import { objectsGroup } from '../../stores/sceneStore';
import { registerPosePark } from '../parkHooks';
import { filmMs } from '../filmClock.js';
import { sessionNow } from '../sessionClock';
import { servoState, commandServo, forgetServos, noteServoHeld } from './servoCore.js';
import {
	normalizeConstraints,
	dependenciesOf,
	evaluationOrder,
	applyConstraint,
	nodesWritten,
	poseOf
} from './constraintCore.js';
import { tickGait, markGaitDirty, resetGaitForTest, gaitStats, walkPoseFor, governPass } from './gaitRuntime.js'; // 65 walk (rides this chunk)
export { gaitDebug, gaitStats, resetGaitStats, walkStatusFor, GOVERNOR, resetGovernor } from './gaitRuntime.js';
export { groundIndexState, groundStats } from './walkGround.js';
// 96 R6: the spring chain runs the jiggle node's own bone spring (one spring, two ways to ask for it)
import { springBoneStep, springBoneState } from '../sim/jiggleRuntime.js';
import { soaked } from '../weather/wetGate.js';

/** @typedef {import('./constraintCore.js').Constraint} Constraint */
/** @typedef {{p: THREE.Vector3, q: THREE.Quaternion, s: THREE.Vector3}} Pose */

const RESCAN_MS = 1000;
const OVERRIDE_TTL_MS = 250;
const EPS = 1e-7;

/** owner uuid -> {object, list (normalized), raw (the userData array it came from)} */
/** @type {Map<string, {object: THREE.Object3D, list: Constraint[], raw: any}>} */
let owners = new Map();
/** @type {string[]} */
let order = [];
let dirty = true;
let lastScan = -Infinity;
/** node -> {base, written} */
/** @type {Map<THREE.Object3D, {base: Pose, written: Pose | null, owner: string}>} */
const bases = new Map();
/** owners a gizmo drag holds */
const held = new Set();
/** "uuid|id" -> {weight?, target?, at} */
/** @type {Map<string, {weight?: number, target?: any, point?: THREE.Vector3, pole?: THREE.Vector3, tipUp?: THREE.Vector3, tipFrom?: THREE.Vector3, walk?: {pace?: number, mode?: string}, at: number}>} */
const overrides = new Map();
/** the last frame's results, for the Inspector's status line: "uuid|id" -> {ok, miss, reason} */
/** @type {Map<string, {ok: boolean, miss?: number, reason?: string, value?: number, length?: number, stopped?: boolean, f?: number}>} */
export const lastResults = new Map();
/** 96 R6: per-constraint state between frames (follow's trailing pose, spring's tips): "uuid|id" -> memo. LOCAL. */
/** @type {Map<string, any>} */
const memos = new Map();
let lastTick = 0;

/** Something about constraints changed (a write, an apply, a load): rescan next frame. */
export function markConstraintsDirty() {
	dirty = true;
	markGaitDirty();
}

/** @param {THREE.Object3D} n @param {Pose} p */
function put(n, p) {
	n.position.copy(p.p);
	n.quaternion.copy(p.q);
	n.scale.copy(p.s);
}

/**
 * The start of a frame for a node we posed: PER CHANNEL, a channel still showing what we wrote
 * goes back to its base, a channel someone changed (a typed X in the Inspector, a remote move,
 * an undo) becomes the base. Per channel, because a one-field edit must not bake the rest of the
 * constrained pose into the authored one. Rotation is one channel (a quaternion moves together).
 * @param {THREE.Object3D} n @param {{base: Pose, written: Pose | null}} e
 */
function rebase(n, e) {
	const w = e.written;
	if (!w) return;
	for (const k of /** @type {const} */ (['x', 'y', 'z'])) {
		if (Math.abs(n.position[k] - w.p[k]) < EPS) n.position[k] = e.base.p[k];
		else e.base.p[k] = n.position[k];
		if (Math.abs(n.scale[k] - w.s[k]) < EPS) n.scale[k] = e.base.s[k];
		else e.base.s[k] = n.scale[k];
	}
	const q = n.quaternion;
	if (Math.abs(q.x - w.q.x) < EPS && Math.abs(q.y - w.q.y) < EPS && Math.abs(q.z - w.q.z) < EPS && Math.abs(q.w - w.q.w) < EPS) q.copy(e.base.q);
	else e.base.q.copy(q);
}

/** Put a node back on its base when nobody moved it since our last write; forget it. @param {THREE.Object3D} n */
function letGo(n) {
	const e = bases.get(n);
	if (!e) return;
	rebase(n, e);
	bases.delete(n);
}

/** 65: object -> name -> the node last found (checked on every use: still that name, still inside the object), so a
 * frame does not walk every body's tree once per constraint (50 walkers x 7 entries did) */
/** @type {WeakMap<THREE.Object3D, Map<string, THREE.Object3D | null>>} */
const named = new WeakMap();

/** @param {THREE.Object3D} n @param {THREE.Object3D} object */
function inside(n, object) {
	for (let p = n.parent; p; p = p.parent) if (p === object) return true;
	return false;
}

/** A named node inside an object (a bone, or a child part); '' = the object. @param {THREE.Object3D} object @param {string} name */
export function nodeIn(object, name) {
	if (!name) return object;
	let byName = named.get(object);
	const hit = byName?.get(name);
	if (hit && hit.name === name && inside(hit, object)) return hit;
	/** @type {THREE.Object3D | null} */
	let found = null;
	object.traverse((n) => {
		if (found || n === object) return;
		if (n.name === name) found = n;
	});
	if (found) {
		if (!byName) named.set(object, (byName = new Map()));
		byName.set(name, found);
	}
	return found;
}

/** @param {any} group @param {number} now */
function rescan(group, now) {
	const next = new Map();
	group?.traverse?.((/** @type {THREE.Object3D} */ o) => {
		const raw = o.userData?.constraints;
		if (!Array.isArray(raw) || !raw.length) return;
		const prev = owners.get(o.uuid);
		next.set(o.uuid, { object: o, raw, list: prev && prev.raw === raw ? prev.list : normalizeConstraints(raw) });
	});
	// nodes no longer constrained (an entry deleted, an object removed) go back on their base
	const live = new Set();
	for (const { object, list } of next.values())
		for (const c of list) {
			const owner = nodeIn(object, c.bone);
			if (owner) for (const n of nodesWritten(owner, c, group)) live.add(n);
		}
	for (const n of [...bases.keys()]) if (!live.has(n)) letGo(n);
	owners = next;
	for (const key of [...memos.keys()]) {
		const [uuid, id] = key.split('|');
		if (!next.get(uuid)?.list.some((/** @type {any} */ c) => c.id === id)) memos.delete(key);
	}
	// the order: targets and poles first, then each owner's nearest constrained ancestor
	const depthOf = (/** @type {THREE.Object3D} */ o) => {
		let d = 0;
		for (let p = o.parent; p && p !== group; p = p.parent) d++;
		return d;
	};
	const entries = [...owners.entries()].map(([uuid, { object, list }]) => {
		const deps = dependenciesOf(list);
		for (let p = object.parent; p && p !== group; p = p.parent)
			if (owners.has(p.uuid)) {
				deps.push(p.uuid);
				break;
			}
		// a target that is a node INSIDE another constrained object depends on that object
		return { uuid, depth: depthOf(object), deps: deps.map((d) => ownerOf(d, group) ?? d) };
	});
	order = evaluationOrder(entries);
	dirty = false;
	lastScan = now;
}

/** The constrained object a uuid belongs to (itself, or the nearest owner above it). @param {string} uuid @param {any} group */
function ownerOf(uuid, group) {
	if (owners.has(uuid)) return uuid;
	const o = group?.getObjectByProperty?.('uuid', uuid);
	for (let p = o?.parent; p && p !== group; p = p.parent) if (owners.has(p.uuid)) return p.uuid;
	return null;
}

/** @param {any} group @param {{uuid: string, bone?: string}} ref */
function resolveIn(group, ref) {
	const o = group?.getObjectByProperty?.('uuid', ref.uuid) ?? null;
	if (!o) return null;
	return ref.bone ? nodeIn(o, ref.bone) : o;
}

/**
 * The frame's pass. `physicsRunning` = a simulation steps the world (dynamic bodies are its).
 * @param {{now?: number, physicsRunning?: boolean, session?: number}} [opts] `session` = the session
 *   clock in ms (servos; default sessionNow())
 * @returns {number} how many constraints ran
 */
export function tickConstraints(opts = {}) {
	const group = /** @type {any} */ (get(objectsGroup));
	if (!group) return 0;
	const now = opts.now ?? performance.now();
	if (dirty || now - lastScan > RESCAN_MS) rescan(group, now);
	if (!owners.size) return 0;
	if (parkedCount > 0) {
		if (performance.now() - parkedAt < PARK_STALE_MS) return 0;
		parkedCount = 0;
	}
	// 65 walk: the gait lays its foot points (per-tab overrides) and hull poses before the solve
	const passStart = performance.now();
	const walkers = tickGait(group, now, setConstraintOverride, liveOverride, { physicsRunning: opts.physicsRunning });
	try {
		return solvePass(group, now, opts);
	} finally {
		const ms = performance.now() - passStart;
		gaitStats.passMs += ms;
		if (walkers > 0 || gaitStats.dropped > 0) governPass(ms, gaitStats.active + gaitStats.dropped);
	}
}

/** a flow node's override of one entry, while it is fresh (else null) @param {string} uuid @param {string} id @param {number} now */
function liveOverride(uuid, id, now) {
	const ov = overrides.get(uuid + '|' + id);
	return ov && now - ov.at <= OVERRIDE_TTL_MS ? ov : null;
}

/** @param {any} group @param {number} now @param {{physicsRunning?: boolean, session?: number}} opts */
function solvePass(group, now, opts) {
	let ran = 0;
	// a long gap (a hidden tab, a parked save) is not a fling: the springs step as if one frame passed
	const clock = filmMs(now);
	const dt = lastTick && clock - lastTick < 1000 ? Math.max(0, clock - lastTick) / 1000 : 1 / 60;
	// ... but a damped follow that missed that second is simply where its target is (it snaps, never crawls back)
	const stale = !!lastTick && clock - lastTick >= 1000;
	lastTick = clock;
	const resolve = (/** @type {any} */ ref) => resolveIn(group, ref);
	const session = opts.session ?? sessionNow();
	const baseOf = (/** @type {THREE.Object3D} */ n) => bases.get(n)?.base ?? null;
	for (const uuid of order) {
		const entry = owners.get(uuid);
		if (!entry) continue;
		const { object } = entry;
		if (!object.parent) continue; // removed since the scan
		// a REPLACED list (a keyed weight, an edit) is read at once; a removed one waits for the rescan
		const raw = object.userData?.constraints;
		if (raw !== entry.raw) {
			if (!Array.isArray(raw) || !raw.length) {
				dirty = true;
				continue;
			}
			entry.raw = raw;
			entry.list = normalizeConstraints(raw);
		}
		let list = entry.list;
		const dynamic = opts.physicsRunning && object.userData?.physics?.mode === 'dynamic';
		const walks = list.some((c) => c.kind === 'walk');
		if (held.has(uuid) || (dynamic && !walks)) {
			for (const c of list) {
				const owner = nodeIn(object, c.bone);
				if (owner) for (const n of nodesWritten(owner, c, group)) letGo(n);
			}
			continue;
		}
		if (walks) {
			// 65: a walk runs FIRST in its stack (the hull must be on its feet before the legs reach for them); on a
			// dynamic body physics owns the body's own pose, so only the entries posing its parts run
			list = [...list.filter((c) => c.kind === 'walk'), ...list.filter((c) => c.kind !== 'walk')];
			if (dynamic)
				list = list.filter((c) => {
					const owner = nodeIn(object, c.bone);
					const own = !owner || nodesWritten(owner, c, group).includes(object);
					if (own && owner) for (const n of nodesWritten(owner, c, group)) letGo(n);
					return !own;
				});
		}
		// 1. every node this object's constraints write: back on its base (or adopt a new base)
		/** @type {THREE.Object3D[]} */
		const touched = [];
		for (const c of list) {
			const owner = nodeIn(object, c.bone);
			if (!owner) continue;
			for (const n of nodesWritten(owner, c, group)) {
				if (touched.includes(n)) continue;
				touched.push(n);
				const e = bases.get(n);
				if (e && e.written) rebase(n, e);
				else bases.set(n, { base: poseOf(n), written: null, owner: uuid });
			}
		}
		// 2. fresh world matrices from the root down, then the stack in list order
		object.updateWorldMatrix(true, true);
		/** 65-servo: the servo that posed each bone this frame, for a stroke stop after it @type {Map<string, {key: string, value: number}>} */
		const servoOn = new Map();
		for (const c of list) {
			const key = uuid + '|' + c.id;
			const owner = nodeIn(object, c.bone);
			if (!owner) {
				lastResults.set(key, { ok: false, reason: 'no such bone' });
				continue;
			}
			const ov = overrides.get(key);
			const live = ov && now - ov.at <= OVERRIDE_TTL_MS ? ov : null;
			const eff = live?.target ? { ...c, target: live.target } : c;
			let memo;
			if (c.kind === 'follow' || c.kind === 'spring') {
				memo = memos.get(key);
				if (!memo || memo.owner !== owner) memos.set(key, (memo = { owner }));
			}
			const res = applyConstraint(owner, eff, resolve, {
				weight: live && Number.isFinite(live.weight) ? live.weight : c.weight,
				stop: group,
				point: live?.point ?? null,
				pole: live?.pole ?? null,
				tipUp: live?.tipUp ?? null,
				tipFrom: live?.tipFrom ?? null,
				walk: c.kind === 'walk' ? walkPoseFor(uuid, c.id) : null,
				servo: (/** @type {Constraint} */ sc) => servoState(key, sc, session).value,
				base: baseOf,
				memo,
				dt,
				stale,
				springStep: (/** @type {any} */ b, /** @type {any} */ s, /** @type {any} */ p, /** @type {number} */ h) => springBoneStep(b, s, soaked(object, p), h),
				springState: springBoneState
			});
			lastResults.set(key, res);
			if (res.ok) ran++;
			if (c.kind === 'servo' && res.ok && typeof res.value === 'number') servoOn.set(c.bone, { key, value: res.value });
			else if (c.kind === 'stroke') {
				const s = servoOn.get(c.bone);
				if (s) noteServoHeld(s.key, res.ok && res.stopped && typeof res.f === 'number' ? s.value * res.f : null);
			}
		}
		// 3. remember what we wrote, so next frame can tell our pose from someone else's
		for (const n of touched) {
			const e = bases.get(n);
			if (e) e.written = poseOf(n);
		}
	}
	return ran;
}

/** A gizmo drag starts on an object: put it on its base and leave it there. @param {string} uuid */
export function holdConstraints(uuid) {
	if (!owners.has(uuid)) return;
	held.add(uuid);
	const group = get(objectsGroup);
	const entry = owners.get(uuid);
	if (!entry) return;
	for (const c of entry.list) {
		const owner = nodeIn(entry.object, c.bone);
		if (owner) for (const n of nodesWritten(owner, c, /** @type {any} */ (group))) letGo(n);
	}
}

/** The drag ended: the pose it left is the new base. @param {string} uuid */
export function releaseConstraints(uuid) {
	held.delete(uuid);
}

/**
 * A flow node's LOCAL override of one constraint (weight 0-1, or another target).
 * @param {string} uuid @param {string} id @param {{weight?: number, target?: {uuid: string, bone?: string} | null, point?: THREE.Vector3 | null, pole?: THREE.Vector3 | null, tipUp?: THREE.Vector3 | null, tipFrom?: THREE.Vector3 | null, walk?: {pace?: number, mode?: string} | null, at?: number}} patch
 */
export function setConstraintOverride(uuid, id, patch) {
	const key = uuid + '|' + id;
	const prev = overrides.get(key) ?? { at: 0 };
	/** @type {any} */
	const next = { ...prev, at: Number.isFinite(/** @type {any} */ (patch).at) ? /** @type {any} */ (patch).at : performance.now() };
	if ('weight' in patch && Number.isFinite(Number(patch.weight))) next.weight = Math.min(1, Math.max(0, Number(patch.weight)));
	// 65 walk: a world point for an IK entry, this tab only (a planted foot), and the knee's auto pole
	if ('point' in patch) next.point = patch.point && Number.isFinite(patch.point.x) ? (next.point ?? new THREE.Vector3()).copy(patch.point) : undefined;
	if ('pole' in patch) next.pole = patch.pole && Number.isFinite(patch.pole.x) ? (next.pole ?? new THREE.Vector3()).copy(patch.pole) : undefined;
	// a biped's sole on the ground: the foot's up (the body's) turns onto the ground's normal
	if ('tipUp' in patch) next.tipUp = patch.tipUp && Number.isFinite(patch.tipUp.x) ? (next.tipUp ?? new THREE.Vector3()).copy(patch.tipUp) : undefined;
	if ('tipFrom' in patch) next.tipFrom = patch.tipFrom && Number.isFinite(patch.tipFrom.x) ? (next.tipFrom ?? new THREE.Vector3()).copy(patch.tipFrom) : undefined;
	// 65 walk: the Walk on Legs node's pace (step speed x) and stepping mode, for a walk entry
	if ('walk' in patch) next.walk = patch.walk && typeof patch.walk === 'object' ? { ...(Number.isFinite(Number(patch.walk.pace)) ? { pace: Number(patch.walk.pace) } : {}), ...(patch.walk.mode === 'distance' || patch.walk.mode === 'clock' ? { mode: patch.walk.mode } : {}) } : undefined;
	if ('target' in patch) next.target = patch.target && typeof patch.target.uuid === 'string' ? { uuid: patch.target.uuid, ...(patch.target.bone ? { bone: String(patch.target.bone) } : {}) } : undefined;
	overrides.set(key, next);
}

export function clearConstraintOverrides() {
	overrides.clear();
}

/** the object's normalized entry `id` (null when it is not a servo) @param {string} uuid @param {string} id */
function servoEntry(uuid, id) {
	const group = /** @type {any} */ (get(objectsGroup));
	const o = group?.getObjectByProperty?.('uuid', uuid);
	const c = normalizeConstraints(o?.userData?.constraints).find((x) => x.id === id);
	return c && c.kind === 'servo' ? c : null;
}

/**
 * 65-servo: a FLOW command (Set Joint Target), LOCAL on every peer from the replicated graph: the
 * new goal from session time `at`. Nothing is sent or stored. @param {string} uuid @param {string} id
 * @param {{value: number, at: number, speed?: number}} cmd @returns {boolean} whether it changed the command
 */
export function setServoCommand(uuid, id, cmd) {
	const c = servoEntry(uuid, id);
	return c ? commandServo(uuid + '|' + id, c, cmd) : false;
}

/** 65-servo: every servo in the scene, {uuid, id, index (its place in the stack)} (Joint Reached Target) */
export function servoOwners() {
	/** @type {{uuid: string, id: string, index: number}[]} */
	const out = [];
	for (const [uuid, { list }] of owners) list.forEach((c, index) => c.kind === 'servo' && out.push({ uuid, id: c.id, index }));
	return out;
}

/**
 * 65-servo: where a servo stands now (the Inspector, the rig tool, Joint Reached Target).
 * @param {string} uuid @param {string} id @param {number} [at] session ms (default now)
 */
export function servoStatus(uuid, id, at) {
	const c = servoEntry(uuid, id);
	return c ? servoState(uuid + '|' + id, c, at ?? sessionNow()) : null;
}

/** open parks (a serializer holds the authored pose) and when the newest began */
let parkedCount = 0;
let parkedAt = 0;
/** a park nobody restored (a serializer that threw) stops holding the tick after this */
const PARK_STALE_MS = 15000;

/** "Bake constraints" (a GLTF export): the next parks leave constrained poses in place */
let keepPosed = false;
/**
 * Run `fn` with constraint parking off (the export's parkAnimatedAtBase keeps the posed result);
 * everything else still parks. @template T @param {() => T} fn @returns {T}
 */
export function withConstraintsPosed(fn) {
	keepPosed = true;
	try {
		return fn();
	} finally {
		keepPosed = false;
	}
}

/** Park every constrained node on its base (serializers); returns the re-apply. */
function park() {
	if (keepPosed) return null;
	/** @type {[THREE.Object3D, Pose, {written: Pose | null}][]} */
	const lifted = [];
	for (const [n, e] of bases) {
		if (!e.written) continue;
		const now = poseOf(n);
		rebase(n, e); // also adopts any channel changed since our write
		lifted.push([n, now, e]);
		n.updateMatrix();
	}
	if (!lifted.length) return null;
	const group = /** @type {any} */ (get(objectsGroup));
	group?.updateMatrixWorld?.(true);
	// a GLTF export reads the parked pose ASYNCHRONOUSLY (frames run before it finishes): the tick
	// stands still until the serializer puts the pose back, or it would re-pose what the file reads
	parkedAt = performance.now();
	parkedCount++;
	let restored = false;
	return Object.assign(() => {
		if (restored) return;
		restored = true;
		parkedCount = Math.max(0, parkedCount - 1);
		for (const [n, p, e] of lifted) {
			put(n, p);
			e.written = poseOf(n); // the posed pose is ours again: the next frame rebases from it
		}
		group?.updateMatrixWorld?.(true);
	}, { nodes: lifted.map(([n]) => n) });
}

/** Is any constraint in the scene? (the export dialog shows "Bake constraints" only then) */
export function hasConstraints() {
	if (dirty) {
		const group = /** @type {any} */ (get(objectsGroup));
		if (group) rescan(group, performance.now());
	}
	return owners.size > 0;
}

let unregister = registerPosePark(park, { top: true, still: true });

/** Test seam: forget everything (between unit runs). */
export function resetConstraintRuntimeForTest() {
	for (const n of [...bases.keys()]) letGo(n);
	parkedCount = 0;
	owners = new Map();
	order = [];
	dirty = true;
	held.clear();
	overrides.clear();
	lastResults.clear();
	resetGaitForTest();
	forgetServos();
	memos.clear();
	lastTick = 0;
	unregister();
	unregister = registerPosePark(park, { top: true, still: true });
}

/** Debug: what the runtime holds. */
export function constraintRuntimeState() {
	return { owners: [...owners.keys()], order: [...order], bases: bases.size, held: [...held], overrides: overrides.size, parked: parkedCount };
}
