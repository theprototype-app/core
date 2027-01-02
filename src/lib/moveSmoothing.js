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
//
// SR2 (2.0.2): DEAD-RECKONING across a late packet. The ease lands on the newest
// pose exactly when the NEXT one is due, so any packet that arrives late (jitter,
// a lost fast-channel frame) used to STOP a flying crate dead until it came: a
// stop-start stutter on exactly the throws this module exists for. Now a body that
// is really moving (COAST_MIN_SPEED, measured from its last two authority poses)
// keeps going on that velocity and spin for up to COAST_MS. The next packet eases
// on from wherever the coast had it, as before. If none comes in time, the body
// SETTLES back onto the last authority pose over SETTLE_MS, so the guarantee
// above holds: smoothing changes WHEN a pose is reached, never WHICH pose.

/** @typedef {{pos: THREE.Vector3, quat: THREE.Quaternion}} Pose */
/** @typedef {{from: Pose, to: Pose, t0: number, dur: number, object?: any, drawn?: Pose,
 *   vel?: THREE.Vector3|null, spin?: {axis: THREE.Vector3, rate: number}|null, coast?: number}} Ease
 * `drawn` is the pose this module last WROTE onto the object (the rewind, then each frame's step).
 * SR2: `vel` (m per ms) and `spin` (rad per ms about `axis`) are the body's motion between its last
 * two authority poses; `coast` is how long (ms) it may keep moving on them after `to` (0 = it stops). */
/** @type {Map<string, Ease>} */
const eases = new Map();
/** @type {Map<string, {last: number, interval: number, pos?: THREE.Vector3, quat?: THREE.Quaternion, vel?: THREE.Vector3|null}>}
 * `pos` / `quat`: the last AUTHORITY pose (SR2: the velocity is measured between two of them); `vel` the step before */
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
/** SR2: how far past the newest pose a moving body may coast while the next one is late */
export const COAST_MS = 150;
/** SR2: below this a body is placed or settling, not thrown: it stops on its pose as before (m/s) */
const COAST_MIN_SPEED = 0.5;
/** SR2: a measured speed above this is a teleport the SNAP rule missed, never coasted on (m/s) */
const COAST_MAX_SPEED = 60;
/** SR2: a coast that ran out with no packet eases back onto the last authority pose in this long */
const SETTLE_MS = 80;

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
	const target = { pos: object.position.clone(), quat: object.quaternion.clone() };
	// SR2: the motion of THIS step, and whether it agrees with the step before. One step is not a flight: a
	// park or a respawn under SNAP_DISTANCE is a single jump, and coasting on it would carry the body past
	// where it was put (knock-node 3.1: the parked ball drifted off the probe's line)
	const motion = gap < STREAM_MS && beat?.pos && beat.quat ? motionBetween(beat.pos, beat.quat, target, gap) : null;
	const steady = !!motion && !!beat?.vel && sameFlight(beat.vel, motion.vel);
	cadence.set(uuid, { last: now, interval, pos: target.pos, quat: target.quat, vel: motion?.vel ?? null });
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
		to: target,
		t0: now,
		dur: interval,
		object,
		drawn: { pos: from.pos.clone(), quat: from.quat.clone() },
		vel: steady && motion ? motion.vel : null,
		spin: steady && motion ? motion.spin : null,
		coast: steady ? COAST_MS : 0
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
		}, interval + coastSpan(/** @type {Ease} */ (eases.get(uuid))) + 60)
	);
	return true;
}

/** SR2: the velocity and spin between two authority poses `gap` ms apart, or null when the body is
 * not really moving (a place-down, a settle) or the jump is no motion at all (a teleport).
 * @param {THREE.Vector3} pos @param {THREE.Quaternion} quat @param {Pose} to @param {number} gap */
function motionBetween(pos, quat, to, gap) {
	if (!(gap > 0)) return null;
	const vel = new THREE.Vector3().subVectors(to.pos, pos).divideScalar(gap);
	const speed = vel.length() * 1000;
	if (speed < COAST_MIN_SPEED || speed > COAST_MAX_SPEED) return null;
	// the rotation from the older pose to the newer, as an axis and a rate
	const delta = new THREE.Quaternion().multiplyQuaternions(to.quat, quat.clone().invert());
	if (delta.w < 0) delta.set(-delta.x, -delta.y, -delta.z, -delta.w); // the short way round
	const angle = 2 * Math.acos(Math.min(1, delta.w));
	const s = Math.sqrt(Math.max(0, 1 - delta.w * delta.w));
	const spin = angle > 1e-4 && s > 1e-6 ? { axis: new THREE.Vector3(delta.x / s, delta.y / s, delta.z / s), rate: angle / gap } : null;
	return { vel, spin };
}

/** SR2: two consecutive steps of one flight: the same way (within ~45 degrees) at a similar speed (within 2x)
 * @param {THREE.Vector3} a @param {THREE.Vector3} b */
function sameFlight(a, b) {
	const la = a.length();
	const lb = b.length();
	if (!(la > 0 && lb > 0)) return false;
	return a.dot(b) / (la * lb) > 0.7 && lb / la < 2 && la / lb < 2;
}

/** SR2: how long after its ease an entry may still move (coast, then settle back) @param {Ease|undefined} ease */
function coastSpan(ease) {
	return ease?.coast ? ease.coast + SETTLE_MS : 0;
}

const SAME_EPS = 1e-6;
/** @param {Pose} a @param {Pose} b */
function samePose(a, b) {
	return a.pos.distanceToSquared(b.pos) <= SAME_EPS * SAME_EPS && Math.abs(Math.abs(a.quat.dot(b.quat)) - 1) <= SAME_EPS;
}

const spinQuat = new THREE.Quaternion();

/** Where an ease puts its body at time `now`, frame or no frame, written into `out`. Returns false once
 * the entry is over (the body sits on `to`). SR2: past `dur` a moving body coasts on, and a coast that
 * ran out settles back onto `to`.
 * @param {Ease} ease @param {number} now @param {Pose} out */
function evalEase(ease, now, out) {
	const e = now - ease.t0;
	if (e < ease.dur) {
		const t = ease.dur > 0 ? Math.max(0, e / ease.dur) : 1;
		out.pos.lerpVectors(ease.from.pos, ease.to.pos, t);
		out.quat.slerpQuaternions(ease.from.quat, ease.to.quat, t);
		return true;
	}
	const coast = ease.coast ?? 0;
	const past = e - ease.dur;
	if (!coast || past >= coast + SETTLE_MS) {
		out.pos.copy(ease.to.pos);
		out.quat.copy(ease.to.quat);
		return false;
	}
	coastPose(ease, Math.min(past, coast), out);
	if (past > coast) {
		// the coast ran out with no packet: back onto the authority pose
		const t = (past - coast) / SETTLE_MS;
		out.pos.lerp(ease.to.pos, t);
		out.quat.slerp(ease.to.quat, t);
	}
	return true;
}

/** `to` carried on for `ms` at the measured velocity and spin @param {Ease} ease @param {number} ms @param {Pose} out */
function coastPose(ease, ms, out) {
	out.pos.copy(ease.to.pos);
	if (ease.vel) out.pos.addScaledVector(ease.vel, ms);
	out.quat.copy(ease.to.quat);
	if (ease.spin) out.quat.premultiply(spinQuat.setFromAxisAngle(ease.spin.axis, ease.spin.rate * ms));
}

/** where an ease puts its body at time `now`, frame or no frame
 * @param {Ease} ease @param {number} now @returns {Pose} */
function poseAt(ease, now) {
	const out = { pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
	evalEase(ease, now, out);
	return out;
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
		if (!evalEase(ease, now, { pos: object.position, quat: object.quaternion })) {
			eases.delete(uuid);
			continue;
		}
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
	let coasting = 0;
	const now = performance.now();
	for (const ease of eases.values()) if (ease.coast && now - ease.t0 > ease.dur) coasting++;
	return { active: eases.size, coasting, intervals: [...cadence.values()].map((c) => Math.round(c.interval)) };
}
