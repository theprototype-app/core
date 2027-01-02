// CAMERA MOVES: the geometry of a push in, pull back, orbit, rise up and follow, as Timeline keys. Pure: no stores,
// no scene. Two callers share it: a shot list's beats (ai/storyCore.js planShots) and the Timeline's Camera move
// dialog (cameraMoveRun.js), so a move is the same shot whoever asks for it.
//
// Keys are the tool's own ({t, v, ease}, rotation in XYZ degrees): ai/timelineCore.js trackFromSpec turns them into
// property tracks. A straight move is two keys and an ease, so it stays easy to edit. An orbit is a key every few
// degrees with its handles on the arc (`in` / `out`): two keys would send the camera through the chord. Rotation keys
// only slerp at an even rate, so a turn that has to keep up with an eased path is sampled at the same times.

import { easeSegment } from './curveCore.js';
import { EASE_BEZIER, quatToEulerDeg } from './ai/timelineCore.js';

export const CAMERA_MOVES = /** @type {const} */ (['push in', 'orbit', 'pull out', 'rise up', 'follow']);
export const MOVE_EASES = /** @type {const} */ (['ease-in-out', 'linear', 'ease-in', 'ease-out']);
/** the distance a push in ends at and a pull out ends at, as a share of where it starts */
export const PUSH = 0.65;
export const PULL = 1.5;
/** how far a rise goes, as a share of the distance to the subject (about 30 degrees of extra height) */
export const RISE = 0.6;
export const MAX_ANGLE = 720;

const DEG = Math.PI / 180;
const r = (/** @type {number} */ v, /** @type {number} */ p) => Math.round(v * p) / p + 0;
const r3 = (/** @type {number[]} */ v) => v.map((x) => r(x, 1e3));
const r5 = (/** @type {number[]} */ v) => v.map((x) => r(x, 1e5));

/** a level camera at `pos` looking at `at` -> XYZ degrees (the tool's rotation) @param {number[]} pos @param {number[]} at */
export function lookAtDeg(pos, at) {
	const d = [at[0] - pos[0], at[1] - pos[1], at[2] - pos[2]];
	const yaw = Math.atan2(-d[0], -d[2]) / 2;
	const pitch = Math.atan2(d[1], Math.hypot(d[0], d[2])) / 2;
	// turn about world up, then tilt: never a roll
	return quatToEulerDeg([Math.cos(yaw) * Math.sin(pitch), Math.sin(yaw) * Math.cos(pitch), -Math.sin(yaw) * Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)]);
}

/** the camera's place at `s` (0..1, eased) of a move @param {string} move @param {number[]} from @param {number[]} c @param {number} angle @param {number} floor @returns {(s: number) => number[]} */
function pathOf(move, from, c, angle, floor) {
	const d = [from[0] - c[0], from[1] - c[1], from[2] - c[2]];
	if (move === 'orbit') {
		return (s) => {
			const a = angle * DEG * s;
			return [c[0] + d[0] * Math.cos(a) + d[2] * Math.sin(a), from[1], c[2] - d[0] * Math.sin(a) + d[2] * Math.cos(a)];
		};
	}
	const k = move === 'push in' ? PUSH : move === 'pull out' ? PULL : 1;
	const end = [c[0] + d[0] * k, c[1] + d[1] * k + (move === 'rise up' ? RISE * Math.hypot(d[0], d[1], d[2]) : 0), c[2] + d[2] * k];
	// a low camera pulling back would sink through the ground
	end[1] = Math.max(end[1], Math.min(from[1], floor));
	return (s) => from.map((v, i) => v + (end[i] - v) * s);
}

/**
 * A move around a subject that stands still, from `t0` to `t1`.
 * @param {string} move push in, pull out, orbit or rise up (anything else holds the start)
 * @param {{from: number[], center: number[], t0: number, t1: number, ease?: string, angle?: number, floor?: number, steps?: number}} o
 *   `angle` = degrees of an orbit (negative = the other way), `floor` = the lowest a pull out may end,
 *   `steps` = at most this many keys on a sampled path
 * @returns {{position: any[], rotation: any[]}}
 */
export function moveKeys(move, o) {
	const { from, center, t0, t1 } = o;
	const ease = o.ease ?? 'ease-in-out';
	const angle = Math.max(-MAX_ANGLE, Math.min(MAX_ANGLE, o.angle ?? 360));
	if (!['push in', 'pull out', 'orbit', 'rise up'].includes(move)) return { position: [{ t: t0, v: r3(from) }], rotation: [{ t: t0, v: lookAtDeg(from, center) }] };
	const at = pathOf(move, from, center, angle, o.floor ?? -Infinity);
	const curve = EASE_BEZIER[ease] ?? EASE_BEZIER['ease-in-out'];
	const span = t1 - t0;
	const pose = (/** @type {number} */ x) => at(easeSegment(curve, x));
	const n = Math.max(2, Math.min(o.steps ?? Infinity, move === 'orbit' ? Math.max(6, Math.ceil(Math.abs(angle) / 15)) : 8));
	const times = Array.from({ length: n + 1 }, (_, i) => i / n);
	const keyT = (/** @type {number} */ x) => r(t0 + span * x, 1e4);
	const a = lookAtDeg(from, center);
	const b = lookAtDeg(at(1), center);
	const turns = move === 'orbit' || a.some((v, i) => Math.abs(v - b[i]) > 0.05);
	const rotation = turns
		? times.map((x) => ({ t: keyT(x), v: lookAtDeg(pose(x), center), ease: 'linear' }))
		: [{ t: t0, v: a, ease: 'linear' }, { t: t1, v: a }];
	if (move !== 'orbit') return { position: [{ t: t0, v: r3(from), ease }, { t: t1, v: r3(at(1)) }], rotation };
	const h = 1e-3;
	const position = times.map((x) => {
		// the path's own slope, so the curve between two keys stays on the arc
		const lo = Math.max(0, x - h);
		const hi = Math.min(1, x + h);
		const p = pose(lo);
		const slope = pose(hi).map((v, i) => (v - p[i]) / (hi - lo) / n / 3);
		return { t: keyT(x), v: r5(pose(x)), in: [-span / n / 3, ...slope.map((v) => -v)], out: [span / n / 3, ...slope] };
	});
	return { position, rotation };
}

/**
 * FOLLOW: the camera makes the subject's own move, so the framing holds. The subject's position keys carried over with
 * their eases and handles, starting where the camera stands. Works on the tool's keys and on a track's curve keys.
 * @param {any[]} keys the subject's position keys @param {number[]} v0 the subject's position when the shot starts
 * @param {number[]} from the camera then @param {(d: number[]) => number[]} [turn] the subject's parent axes -> world
 */
export function followKeys(keys, v0, from, turn) {
	const lin = turn ?? ((d) => d);
	const handle = (/** @type {any} */ h) => [h[0], ...lin(h.slice(1))];
	return keys.map((k) => {
		const d = lin(k.v.map((/** @type {number} */ v, /** @type {number} */ i) => v - v0[i]));
		return { ...k, v: r5(d.map((v, i) => v + from[i])), ...(k.in ? { in: handle(k.in) } : {}), ...(k.out ? { out: handle(k.out) } : {}) };
	});
}

/**
 * Where a camera stands so a subject fills the frame, seen from `dir` (from the subject; the editor's view now).
 * Kept level or above and never straight down. A push in starts further out, so it ends on the framing.
 * @param {{center: number[], radius: number}} subject @param {number[]} dir @param {string} move @param {number} [fov] degrees
 * @returns {number[]}
 */
export function startPosition(subject, dir, move, fov = 50) {
	const flat = Math.hypot(dir[0], dir[2]);
	const [x, z] = flat > 1e-6 ? [dir[0] / flat, dir[2] / flat] : [0, 1];
	const up = Math.max(0, Math.min(55 * DEG, Math.atan2(dir[1], flat)));
	const dist = ((Math.max(0.2, subject.radius) * 1.1) / Math.sin((fov / 2) * DEG)) / (move === 'push in' ? PUSH : 1);
	const c = subject.center;
	return r3([c[0] + x * Math.cos(up) * dist, c[1] + Math.sin(up) * dist, c[2] + z * Math.cos(up) * dist]);
}
