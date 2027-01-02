// MY MOVES: a person's own camera move as a Library file ("Camera moves/Swoop.move.json"). Pure: no stores, no scene,
// no three. The built-in moves are cameraMoves.js; this file turns a shot's keys into a move that fits any subject, and
// a move back into keys. cameraMoveLibrary.js reads and writes the files, cameraMoveRun.js makes the shot.
//
// A move is kept in its SUBJECT'S OWN MEASURE: the origin is the subject's middle, one unit is its radius, and +z points
// from it to where the camera stood when the shot began (level: height stays height). Times run 0..1 over the shot. So
// the same numbers play round a cup and round a house, from whichever side they are used. Rotations turn with the frame.
//
// WHAT IS KEPT ARE THE KEYS, not a recording: a curve cut by the shot's ends is split where it is cut (the same curve,
// de Casteljau), so a move made of two keys and an ease stays two keys and an ease. Only a shot whose motion is not
// plain keys on its own camera (a glide to a second camera, single-axis tracks, a moving parent) is sampled.

import { normalizeCurve, sampleCurve, reducePose, reduceSamples, SAME_TIME } from './curveCore.js';

export const MOVE_FORMAT = 'tp-camera-move';
export const MOVE_VERSION = 1;
export const MOVE_EXT = '.move.json';
export const MOVE_NAME_MAX = 60;
export const MOVE_MAX_BYTES = 64 * 1024;
/** keys one channel of a move may hold */
export const MOVE_MAX_KEYS = 120;
/** the smallest subject a move is measured by, metres (a point has no size to scale by) */
export const MIN_RADIUS = 0.05;
/** the furthest a move may go, in subject sizes: a bad file must not throw the camera out of the world */
const FAR = 1000;
const LENS = /** @type {const} */ ({ fov: [1, 179], roll: [-180, 180] });

/** @typedef {{center: number[], radius: number, yaw: number}} MoveFrame */
/** @typedef {{seconds: number, position: any[], rotation: any[], fov?: number | any[], roll?: number | any[]}} CameraMove */

const isNum = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);
const r6 = (/** @type {number} */ v) => Math.round(v * 1e6) / 1e6 + 0;

/** @param {number[]} v @param {number} a turned about world up */
const turnY = (v, a) => [v[0] * Math.cos(a) + v[2] * Math.sin(a), v[1], -v[0] * Math.sin(a) + v[2] * Math.cos(a)];
/** @param {number[]} q [x, y, z, w] @param {number} a turned about world up */
function turnQuat(q, a) {
	const s = Math.sin(a / 2);
	const c = Math.cos(a / 2);
	return [c * q[0] + s * q[2], c * q[1] + s * q[3], c * q[2] - s * q[0], c * q[3] - s * q[1]];
}

/**
 * The frame a move is kept in: from the subject towards `eye`. An eye right above (or below) the subject has no side,
 * so there the way the camera faces decides (`facing` = the direction it looks in, or its up when it looks straight down).
 * @param {{center: number[], radius: number}} subject @param {number[]} eye @param {number[]} [facing] @returns {MoveFrame}
 */
export function moveFrame(subject, eye, facing) {
	const radius = Math.max(MIN_RADIUS, subject.radius);
	const d = [eye[0] - subject.center[0], eye[2] - subject.center[2]];
	if (Math.hypot(d[0], d[1]) > radius * 0.05) return { center: subject.center, radius, yaw: Math.atan2(d[0], d[1]) };
	return { center: subject.center, radius, yaw: facing && Math.hypot(facing[0], facing[2]) > 1e-6 ? Math.atan2(-facing[0], -facing[2]) : 0 };
}

// ---------------------------------------------------------------- a shot -> a move

/** split a curve at `t` (inside it) without changing its shape; every handle becomes its own @param {string} type @param {any[]} keys @param {number} t */
function splitAt(type, keys, t) {
	const n = keys.findIndex((k) => k.t > t + SAME_TIME);
	if (n < 1 || Math.abs(keys[n - 1].t - t) <= SAME_TIME) return keys;
	const a = keys[n - 1];
	const b = keys[n];
	const v = sampleCurve(type, keys, t);
	/** @type {any} */
	const mid = { t, v, i: a.i, h: 'free' };
	if (a.i !== 'bezier') return [...keys.slice(0, n), mid, ...keys.slice(n)];
	const list = (/** @type {any} */ x) => (Array.isArray(x) ? x : [x]);
	const p = [[a.t, ...list(a.v)], [], [], [b.t, ...list(b.v)]];
	p[1] = p[0].map((x, i) => x + a.out[i]);
	p[2] = p[3].map((x, i) => x + b.in[i]);
	let lo = 0;
	let hi = 1;
	for (let i = 0; i < 60; i++) {
		const u = (lo + hi) / 2;
		const m = 1 - u;
		if (m * m * m * p[0][0] + 3 * m * m * u * p[1][0] + 3 * m * u * u * p[2][0] + u * u * u * p[3][0] < t) lo = u;
		else hi = u;
	}
	const mix = (/** @type {number[]} */ x, /** @type {number[]} */ y) => x.map((c, i) => c + (y[i] - c) * lo);
	const from = (/** @type {number[]} */ x, /** @type {number[]} */ y) => x.map((c, i) => c - y[i]);
	const l1 = mix(p[0], p[1]);
	const q = mix(p[1], p[2]);
	const r2 = mix(p[2], p[3]);
	const l2 = mix(l1, q);
	const r1 = mix(q, r2);
	const at = mix(l2, r1);
	return [...keys.slice(0, n - 1), { ...a, out: from(l1, p[0]) }, { ...mid, in: from(l2, at), out: from(r1, at) }, { ...b, in: from(r2, p[3]) }, ...keys.slice(n + 1)];
}

/**
 * The part of a curve between two moments, the same curve, its times still the sequence's.
 * @param {string} type @param {any[]} raw @param {number} t0 @param {number} t1 @returns {any[]}
 */
export function cutCurve(type, raw, t0, t1) {
	let keys = normalizeCurve(type, raw).map((k) => ({ ...k, h: 'free' }));
	if (!keys.length) return [];
	const held = [{ t: t0, v: sampleCurve(type, keys, t0), i: type === 'quat' ? 'linear' : 'bezier', h: 'free' }];
	if (t0 >= keys[keys.length - 1].t || t1 <= keys[0].t) return held;
	for (const t of [t0, t1]) if (t > keys[0].t && t < keys[keys.length - 1].t) keys = splitAt(type, keys, t);
	keys = keys.filter((k) => k.t >= t0 - SAME_TIME && k.t <= t1 + SAME_TIME);
	// a jump right at the end belongs to what comes next (a shot list cuts its one camera this way)
	if (keys.length > 1 && keys[keys.length - 1].t >= t1 - SAME_TIME && keys[keys.length - 2].i === 'constant') keys.pop();
	return keys;
}

/** a channel's keys in the file's words: time 0..1, only the handles a curve uses
 * @param {any[]} keys @param {number} t0 @param {number} dur @param {(v: any) => any} value @param {(d: number[]) => number[]} slope */
function fileKeys(keys, t0, dur, value, slope) {
	const list = keys.map((k, n) => {
		/** @type {any} */
		const out = { t: r6(Math.min(1, Math.max(0, (k.t - t0) / dur))), v: value(k.v), i: k.i };
		if (k.in && keys[n - 1]?.i === 'bezier') out.in = [r6(k.in[0] / dur), ...slope(k.in.slice(1)).map(r6)];
		if (k.out && k.i === 'bezier' && n < keys.length - 1) out.out = [r6(k.out[0] / dur), ...slope(k.out.slice(1)).map(r6)];
		return out;
	});
	// two keys the rounding made one moment: the later one is where the camera is from then on
	return list.filter((k, n) => k.t !== list[n + 1]?.t);
}

/**
 * A shot as a move. The caller reads the scene: `poseAt` gives what the shot's camera does at a moment, `curves` the
 * camera's own keys when they are the whole story (else null and the poses are sampled).
 * @param {{t0: number, dur: number, subject: {center: number[], radius: number},
 *   poseAt: (t: number) => {p: number[], q: number[], fov: number, roll: number},
 *   curves: {position?: any[] | null, quaternion?: any[] | null, fov?: any[] | null, roll?: any[] | null} | null}} o
 * @returns {{move: CameraMove} | {error: string}}
 */
export function captureMove(o) {
	const { t0, dur } = o;
	const t1 = t0 + dur;
	// the frame at the very end may already be the next shot's
	const last = t1 - Math.min(1e-4, dur / 100);
	const count = Math.min(1200, Math.max(24, Math.ceil(dur * 60)));
	const samples = Array.from({ length: count + 1 }, (_, i) => {
		const t = t0 + (dur * i) / count;
		return { t, ...o.poseAt(Math.min(t, last)) };
	});
	const a = samples[0];
	const back = turnFrom(a.q, [0, 0, 1]);
	const up = turnFrom(a.q, [0, 1, 0]);
	// straight down: the top of the picture is the way it faces
	const facing = Math.hypot(back[0], back[2]) > 0.05 ? back.map((v) => -v) : up;
	const frame = moveFrame(o.subject, a.p, facing);
	const { radius, yaw } = frame;
	const moves = samples.some((s) => Math.hypot(...s.p.map((v, i) => v - a.p[i])) > radius * 1e-3 || angle(s.q, a.q) > 0.1 || Math.abs(s.fov - a.fov) > 0.05 || Math.abs(s.roll - a.roll) > 0.05);
	if (!moves) return { error: 'The camera does not move in this shot, so there is no move to save. Add position or rotation keys to its camera first.' };

	let position = o.curves && (o.curves.position ? cutCurve('vec3', o.curves.position, t0, t1) : [{ t: t0, v: a.p, i: 'bezier' }]);
	let rotation = o.curves && (o.curves.quaternion ? cutCurve('quat', o.curves.quaternion, t0, t1) : [{ t: t0, v: a.q, i: 'linear' }]);
	if (!position || !rotation || position.length > MOVE_MAX_KEYS || rotation.length > MOVE_MAX_KEYS) {
		const poses = samples.map((s) => ({ t: s.t, pos: s.p, quat: s.q }));
		for (let k = 1; ; k *= 2) {
			const pose = reducePose(poses, { pos: radius * 0.002 * k, angDeg: 0.1 * k });
			position = pose.position;
			rotation = pose.quaternion;
			if (position.length <= MOVE_MAX_KEYS) break;
		}
	}
	const vec = (/** @type {number[]} */ d) => turnY(d, -yaw).map((v) => r6(v / radius));
	const same = (/** @type {any} */ v) => v;
	/** @type {CameraMove} */
	const move = {
		seconds: Math.round(dur * 1000) / 1000,
		position: fileKeys(position, t0, dur, (v) => vec(v.map((/** @type {number} */ c, /** @type {number} */ i) => c - frame.center[i])), vec),
		rotation: fileKeys(rotation, t0, dur, (v) => turnQuat(v, -yaw).map(r6), same)
	};
	for (const lens of /** @type {const} */ (['fov', 'roll'])) {
		const at = samples.map((s) => ({ t: s.t, v: s[lens] }));
		if (at.every((s) => Math.abs(s.v - at[0].v) <= 1e-6)) {
			if (lens === 'fov' || Math.abs(at[0].v) > 1e-6) move[lens] = r6(at[0].v);
			continue;
		}
		const own = o.curves?.[lens];
		let keys = own ? cutCurve('number', own, t0, t1) : null;
		for (let k = 1; !keys || keys.length > MOVE_MAX_KEYS; k *= 2) keys = reduceSamples('number', at, 0.05 * k);
		move[lens] = fileKeys(keys, t0, dur, r6, same);
	}
	// what is written must be readable: only a camera very far from a very small subject is not
	if ('error' in readMove(moveText(move))) return { error: 'The camera is too far from its subject to keep this move. Select a larger object first.' };
	return { move };
}

/** @param {number[]} q @param {number[]} v */
function turnFrom(q, v) {
	const [x, y, z, w] = q;
	const t = [2 * (y * v[2] - z * v[1]), 2 * (z * v[0] - x * v[2]), 2 * (x * v[1] - y * v[0])];
	return [v[0] + w * t[0] + y * t[2] - z * t[1], v[1] + w * t[1] + z * t[0] - x * t[2], v[2] + w * t[2] + x * t[1] - y * t[0]];
}
/** degrees between two orientations @param {number[]} a @param {number[]} b */
const angle = (a, b) => (2 * Math.acos(Math.min(1, Math.abs(a.reduce((s, v, i) => s + v * b[i], 0)))) * 180) / Math.PI;

// ---------------------------------------------------------------- a move -> keys

/**
 * A move played round a subject from `t0` to `t1`: curve keys for the camera's position, rotation and lens.
 * @param {CameraMove} move @param {MoveFrame} frame @param {number} t0 @param {number} t1
 * @returns {{position: any[], quaternion: any[], fov?: number | any[], roll?: number | any[]}}
 */
export function placeMove(move, frame, t0, t1) {
	const dur = t1 - t0;
	const vec = (/** @type {number[]} */ d) => turnY(d, frame.yaw).map((v) => v * frame.radius);
	/** @param {string} type @param {any[]} keys @param {(v: any) => any} value @param {(d: number[]) => number[]} slope */
	const curve = (type, keys, value, slope) =>
		normalizeCurve(
			type,
			keys.map((k) => ({
				t: r6(t0 + k.t * dur),
				v: value(k.v),
				i: k.i,
				h: k.in || k.out ? 'free' : 'autoClamped',
				src: 'user',
				...(k.in ? { in: [k.in[0] * dur, ...slope(k.in.slice(1))] } : {}),
				...(k.out ? { out: [k.out[0] * dur, ...slope(k.out.slice(1))] } : {})
			}))
		);
	const same = (/** @type {any} */ v) => v;
	/** @type {{position: any[], quaternion: any[], fov?: number | any[], roll?: number | any[]}} */
	const out = {
		position: curve('vec3', move.position, (v) => vec(v).map((c, i) => r6(c + frame.center[i])), vec),
		quaternion: curve('quat', move.rotation, (v) => turnQuat(v, frame.yaw), same)
	};
	for (const lens of /** @type {const} */ (['fov', 'roll'])) {
		const v = move[lens];
		if (v !== undefined) out[lens] = Array.isArray(v) ? curve('number', v, same, same) : v;
	}
	return out;
}

/**
 * At most `max` keys of a curve: itself when it has no more, else even steps along it (a shot list shares one track
 * between all its beats). @param {string} type @param {any[]} keys @param {number} max
 */
export function thinCurve(type, keys, max) {
	if (keys.length <= max) return keys;
	const t0 = keys[0].t;
	const span = keys[keys.length - 1].t - t0;
	const n = Math.max(2, max) - 1;
	return normalizeCurve(type, Array.from({ length: n + 1 }, (_, i) => ({ t: r6(t0 + (span * i) / n), v: sampleCurve(type, keys, t0 + (span * i) / n), i: 'linear', src: 'user' })));
}

// ---------------------------------------------------------------- the file

/** @param {CameraMove} move */
export const moveText = (move) => JSON.stringify({ format: MOVE_FORMAT, version: MOVE_VERSION, ...move });

/** @param {any} name a Library file's name */
export const isMoveFile = (name) => typeof name === 'string' && name.length > MOVE_EXT.length && name.toLowerCase().endsWith(MOVE_EXT);
/** a file's name as people read it @param {string} name */
export const moveNameOf = (name) => name.slice(0, -MOVE_EXT.length).slice(0, MOVE_NAME_MAX);
/** why a typed name cannot be used, or '' @param {string} name @param {string[]} [taken] names in use */
export function moveNameProblem(name, taken = []) {
	const n = name.trim();
	if (!n) return 'Give the move a name';
	if (n.length > MOVE_NAME_MAX) return 'A name can be at most ' + MOVE_NAME_MAX + ' characters';
	if (/[*\\/]/.test(n)) return 'A name cannot contain * \\ or /';
	if (taken.some((x) => x.toLowerCase() === n.toLowerCase())) return 'You already have a move called ' + n;
	return '';
}

/**
 * A move read back. The file may come from anyone, so nothing in it is trusted or repaired: every number is checked,
 * what is not known is left behind, and the first thing wrong refuses the file.
 * @param {string} text @returns {{move: CameraMove} | {error: string}}
 */
export function readMove(text) {
	const bad = (/** @type {string} */ why) => ({ error: 'This file is not a camera move the app can use: ' + why });
	if (typeof text !== 'string' || text.length > MOVE_MAX_BYTES) return bad('it is larger than ' + MOVE_MAX_BYTES / 1024 + ' KB');
	/** @type {any} */
	let raw;
	try {
		raw = JSON.parse(text);
	} catch {
		return bad('it is not JSON');
	}
	if (!raw || typeof raw !== 'object' || raw.format !== MOVE_FORMAT) return bad('it is another kind of file');
	if (raw.version !== MOVE_VERSION) return bad(raw.version > MOVE_VERSION ? 'it was made with a newer version of the app' : 'it has no version');
	/** @param {any} list @param {number} width @param {(v: number[]) => boolean} fits @param {boolean} scalar @param {boolean} curved */
	const keysOf = (list, width, fits, scalar, curved) => {
		if (!Array.isArray(list) || !list.length || list.length > MOVE_MAX_KEYS) return null;
		const nums = (/** @type {any} */ v, /** @type {number} */ n) => Array.isArray(v) && v.length === n && v.every(isNum);
		const out = [];
		let before = -1;
		for (const k of list) {
			if (!k || typeof k !== 'object' || !isNum(k.t) || k.t < 0 || k.t > 1 || k.t <= before) return null;
			before = k.t;
			const v = scalar ? [k.v] : k.v;
			if (!nums(v, width) || !fits(v)) return null;
			if (!['linear', 'constant', ...(curved ? ['bezier'] : [])].includes(k.i)) return null;
			/** @type {any} */
			const key = { t: k.t, v: scalar ? k.v : [...k.v], i: k.i };
			for (const side of curved ? ['in', 'out'] : []) {
				if (k[side] === undefined) continue;
				if (!nums(k[side], width + 1) || !k[side].every((/** @type {number} */ x) => Math.abs(x) <= FAR * 2)) return null;
				key[side] = [...k[side]];
			}
			out.push(key);
		}
		return out;
	};
	const position = keysOf(raw.position, 3, (v) => v.every((x) => Math.abs(x) <= FAR), false, true);
	if (!position) return bad('its position keys are wrong');
	const rotation = keysOf(raw.rotation, 4, (v) => Math.abs(Math.hypot(...v) - 1) < 0.01, false, false);
	if (!rotation) return bad('its rotation keys are wrong');
	/** @type {CameraMove} */
	const move = { seconds: isNum(raw.seconds) && raw.seconds > 0 && raw.seconds <= 3600 ? raw.seconds : 5, position, rotation };
	for (const lens of /** @type {const} */ (['fov', 'roll'])) {
		if (raw[lens] === undefined) continue;
		const [lo, hi] = LENS[lens];
		const v = isNum(raw[lens]) ? (raw[lens] >= lo && raw[lens] <= hi ? raw[lens] : null) : keysOf(raw[lens], 1, (x) => x[0] >= lo && x[0] <= hi, true, true);
		if (v === null) return bad('its lens keys are wrong');
		move[lens] = v;
	}
	return { move };
}

// ---------------------------------------------------------------- what a camera looks at

/**
 * The thing a shot is about when nobody says: the one the middle of the picture rests on longest, the nearer one when
 * two tie. Only the first thing in the way is seen. A thing the camera stands in (the room, a sky) is not looked at,
 * and one much larger than it is far (the ground, a backdrop) counts only when there is nothing else.
 * @template T @param {{eye: number[], dir: number[], boxes: {min: number[], max: number[], of: T}[]}[]} views moments of the shot @returns {T | null}
 */
export function lookedAt(views) {
	/** @type {Map<T, {hits: number, behind: number, far: number}>} */
	const seen = new Map();
	for (const { eye, dir, boxes } of views) {
		/** @type {{box: {min: number[], max: number[], of: T}, near: number} | null} */
		let first = null;
		for (const box of boxes) {
			let near = -Infinity;
			let far = Infinity;
			for (let i = 0; i < 3; i++) {
				if (Math.abs(dir[i]) < 1e-9) {
					if (eye[i] < box.min[i] || eye[i] > box.max[i]) far = -Infinity;
					continue;
				}
				const x = (box.min[i] - eye[i]) / dir[i];
				const y = (box.max[i] - eye[i]) / dir[i];
				near = Math.max(near, Math.min(x, y));
				far = Math.min(far, Math.max(x, y));
			}
			if (near > 0 && near <= far && (!first || near < first.near)) first = { box, near };
		}
		if (!first) continue;
		const { box, near } = first;
		const away = near * Math.hypot(...dir);
		const backdrop = Math.hypot(...box.max.map((v, i) => v - box.min[i])) / 2 > away;
		const s = seen.get(box.of) ?? { hits: 0, behind: 0, far: 0 };
		seen.set(box.of, { hits: s.hits + (backdrop ? 0 : 1), behind: s.behind + (backdrop ? 1 : 0), far: s.far + away });
	}
	const order = [...seen].sort(([, a], [, b]) => b.hits - a.hits || b.behind - a.behind || a.far - b.far);
	return order.length ? order[0][0] : null;
}
