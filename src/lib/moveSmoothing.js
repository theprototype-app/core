import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup, pokeScene } from '../stores/sceneStore';


// 21-B: a thrown crate is SMOOTH on the peer watching it.
//
// The physics initiator broadcasts `move` on a 100 ms gate (and only while a
// body is actually moving), so a watching peer receives ~10 poses a second and
// `moveGeometry` SNAPS to each one. At walking pace that is invisible; on a
// 20 m/s throw it is a slideshow — reported as "the updates are choppy on the
// remote peer, like 10-20 fps".
//
// Raising the send rate was the obvious fix and the wrong one: it costs
// bandwidth for every body in every scene to solve a problem that only exists on
// the RECEIVER, and it would still be a step function between packets. This
// interpolates instead — free on the wire, and it works just as well for a peer
// on a bad connection, whose packets are the ones that arrive late.
//
// The trade is one interval of display latency (~100 ms): the object is rewound
// to where it was and eased to where it now is, rather than jumping. That is the
// standard interpolation bargain, and it is invisible next to the choppiness it
// removes. The initiator's own view is untouched — it never goes through here.
//
// SCOPE, deliberately narrow, and gated on what is OBSERVED rather than on
// session state: an object carrying physics params whose moves arrive as a
// STREAM (two inside 400 ms). remoteSimulating was the obvious gate and the
// wrong one — a late joiner is never told that a sim is already running, so the
// peer that needs this most would have been the one peer without it.
//
// A single move — a gizmo nudge, an undo, a module write — has no cadence and
// snaps exactly as before, so nothing outside a live stream changes.

/** @typedef {{pos: THREE.Vector3, quat: THREE.Quaternion}} Pose */
/** @typedef {{from: Pose, to: Pose, t0: number, dur: number, object?: any, drawn?: Pose}} Ease
 * `drawn` is the pose this module last WROTE onto the object (the rewind, then each frame's step). */
/** @type {Map<string, Ease>} */
const eases = new Map();
/** @type {Map<string, {last: number, interval: number}>} */
const cadence = new Map();
/** @type {Map<string, any>} the belt-and-braces landing timers */
const landings = new Map();

const MIN_MS = 50;
const MAX_MS = 250;
/** a jump this big is a teleport (respawn, undo, a thrown body's own apply) —
 * smearing across it would draw the object through everything in between */
const SNAP_DISTANCE = 3;
/** two moves closer together than this are a STREAM, not a one-off write */
const STREAM_MS = 400;

/**
 * A remote `move` has just been applied to `object`. `before` is the pose it had
 * a moment ago; the object is rewound there and eased forward from the next
 * frame, so what the viewer sees is continuous instead of stepped.
 * @param {string} uuid @param {any} object
 * @param {{pos: THREE.Vector3, quat: THREE.Quaternion}} before
 */
export function noteRemoteMove(uuid, object, before) {
	if (!object) return false;
	if (!object.userData?.physics) return false; // scenery snaps exactly as before
	const now = performance.now();
	// how fast is this peer actually sending? Measured per object rather than
	// assumed, so a slower stream eases over a longer window instead of arriving
	// early and stalling
	const beat = cadence.get(uuid);
	const gap = beat ? now - beat.last : Infinity;
	const interval = beat
		? Math.min(MAX_MS, Math.max(MIN_MS, beat.interval * 0.7 + gap * 0.3))
		: MAX_MS / 2;
	cadence.set(uuid, { last: now, interval });
	// Gate on the STREAM itself, not on a session flag. remoteSimulating is the
	// obvious test and the wrong one: a late joiner is never told that a sim is
	// already running, so the peer most in need of this would be the one peer
	// without it. A single move (a gizmo nudge, an undo) has no cadence and snaps
	// exactly as before; two inside 400 ms is a stream, and a stream is what looks
	// choppy.
	if (!(gap < STREAM_MS)) return false;

	// mac-remote-bodies-1fps (card 141.99156): smooth from where the body should be NOW. `before` is the
	// pose the object carries, which is the last pose a FRAME drew. On a page drawing ~1 frame a second
	// (a throttled tab, a slow device) no frame runs between two moves, so every move rewound the body to
	// that same stale pose and restarted the ease from it: the body advanced only one frame's sliver of
	// the gap per second and crawled further behind the stepper with every packet. While an ease is
	// still in flight and nothing else has moved the body since this module last wrote it, its true
	// current pose is the running ease evaluated at this instant, independent of whether a frame ran.
	// If something else DID move it (a knock prediction ending, a local write), that pose is respected
	// exactly as before.
	const live = eases.get(uuid);
	const from =
		live?.drawn && samePose(before, live.drawn) ? poseAt(live, now) : { pos: before.pos.clone(), quat: before.quat.clone() };
	if (from.pos.distanceTo(object.position) > SNAP_DISTANCE) {
		eases.delete(uuid);
		return false;
	}
	eases.set(uuid, {
		from,
		to: { pos: object.position.clone(), quat: object.quaternion.clone() },
		t0: now,
		dur: interval,
		object,
		drawn: { pos: from.pos.clone(), quat: from.quat.clone() }
	});
	// rewind: the ease starts where the eye should see it now
	object.position.copy(from.pos);
	object.quaternion.copy(from.quat);
	// BELT AND BRACES. The ease is advanced by the frame loop, and a frame loop
	// can stall — a backgrounded tab is throttled to a few frames a second or
	// fewer. If the stream then STOPS (the body settled), the object would sit
	// wherever the last frame left it: measured 1.8 m short on a page rendering at
	// ~4 fps. A timer lands it on the exact target regardless, so interpolation can
	// only ever affect WHEN the pose is reached, never WHICH pose.
	clearTimeout(landings.get(uuid));
	landings.set(
		uuid,
		setTimeout(() => {
			landings.delete(uuid);
			const pending = eases.get(uuid);
			if (!pending) return;
			object.position.copy(pending.to.pos);
			object.quaternion.copy(pending.to.quat);
			eases.delete(uuid);
			pokeScene();
		}, interval + 60)
	);
	return true;
}

const SAME_EPS = 1e-6;
/** @param {Pose} a @param {Pose} b */
function samePose(a, b) {
	return a.pos.distanceToSquared(b.pos) <= SAME_EPS * SAME_EPS && Math.abs(Math.abs(a.quat.dot(b.quat)) - 1) <= SAME_EPS;
}

/** where an ease puts its body at time `now`, frame or no frame
 * @param {Ease} ease @param {number} now @returns {Pose} */
function poseAt(ease, now) {
	const t = ease.dur > 0 ? Math.min(1, Math.max(0, (now - ease.t0) / ease.dur)) : 1;
	return {
		pos: new THREE.Vector3().lerpVectors(ease.from.pos, ease.to.pos, t),
		quat: new THREE.Quaternion().slerpQuaternions(ease.from.quat, ease.to.quat, t)
	};
}

/** Per frame, from Scene's useTask. Writes the exact target pose on the last
 * step, so an interrupted or finished ease never leaves the object short. */
// 31-perf P1: this ran on EVERY watching peer, every frame a remote body moved — a
// whole-tree `getObjectByProperty` per eased body plus a full pokeScene, which re-runs
// every $objectsGroup subscriber in the app (~30 components) at the display rate. A pose
// write is not a tree change: the ease keeps its object (re-found only if it left the
// tree) and the UI hears about the motion at POKE_MS, plus once when the last ease lands.
const POKE_MS = 100;
let lastPokeAt = 0;

export function tickMoveSmoothing() {
	if (eases.size === 0) return;
	const now = performance.now();
	for (const [uuid, ease] of eases) {
		let object = ease.object;
		if (!object?.parent) {
			object = get(objectsGroup)?.getObjectByProperty('uuid', uuid);
			ease.object = object;
		}
		if (!object) {
			eases.delete(uuid);
			continue;
		}
		const t = ease.dur > 0 ? (now - ease.t0) / ease.dur : 1;
		if (t >= 1) {
			object.position.copy(ease.to.pos);
			object.quaternion.copy(ease.to.quat);
			eases.delete(uuid);
			continue;
		}
		object.position.lerpVectors(ease.from.pos, ease.to.pos, t);
		object.quaternion.slerpQuaternions(ease.from.quat, ease.to.quat, t);
		ease.drawn?.pos.copy(object.position);
		ease.drawn?.quat.copy(object.quaternion);
	}
	if (eases.size === 0 || now - lastPokeAt >= POKE_MS) {
		lastPokeAt = now;
		pokeScene();
	}
}

/** the sim stopped, the peer left, the scene changed — land everything at once */
export function clearMoveSmoothing() {
	const group = get(objectsGroup);
	for (const [uuid, ease] of eases) {
		const object = group?.getObjectByProperty('uuid', uuid);
		if (!object) continue;
		object.position.copy(ease.to.pos);
		object.quaternion.copy(ease.to.quat);
	}
	for (const timer of landings.values()) clearTimeout(timer);
	landings.clear();
	eases.clear();
	cadence.clear();
}

/** test/debug view */
export function moveSmoothingDebug() {
	return { active: eases.size, intervals: [...cadence.values()].map((c) => Math.round(c.interval)) };
}
