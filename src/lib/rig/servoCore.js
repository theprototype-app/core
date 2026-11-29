// 65-servo — A JOINT THAT MOVES TO A COMMANDED ANGLE (or a slide to a commanded length), the PURE half.
// No three, no stores: constraintCore poses the node, constraintRuntime and flowRuntime call in here.
//
// DETERMINISM IS THE NETCODE (the Tween-node rule). Where a servo stands is a pure function of its
// command and the SHARED session clock: {value (the goal), from (where the move began), at (the
// session ms it began), speed, ease}. Two peers holding the same command draw the same pose, so a
// move is never streamed: an edit sends the new command once (the record, through the existing
// `objectParameters` 'constraints' message) and every peer plays the move itself.
//
// TWO SOURCES OF A COMMAND, the newer wins:
//   - the RECORD (Inspector, the rig tool, undo, a peer's edit): stored and saved. A changed record is
//     adopted as it is (an undo snaps back, the way every undo does);
//   - a FLOW command (Set Joint Target): derived on every peer from the graph's replicated trigger
//     stamp, never stored, never sent. It starts from where the servo stands at its own stamp, so two
//     peers that saw the same stamps agree, and a late joiner agrees once the move settles.

import { ease as easeOf } from '../motion/tweenCore.js';

export const SERVO_MODES = Object.freeze(['angle', 'length']);
export const SERVO_AXES = Object.freeze(['x', 'y', 'z']);
export const SERVO_EASES = Object.freeze(['smooth', 'linear', 'ease in', 'ease out']);
/** the defaults per mode: degrees and degrees a second, metres and metres a second */
export const SERVO_DEFAULTS = Object.freeze({
	angle: Object.freeze({ min: -180, max: 180, speed: 45, limit: 180, top: 3600 }),
	length: Object.freeze({ min: -1, max: 1, speed: 0.25, limit: 100, top: 100 })
});

/** @typedef {{value: number, from: number, at: number, speed: number, ease: string}} ServoCommand */

const num = (/** @type {any} */ v, /** @type {number} */ d) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : d);

/**
 * The servo fields of a constraint record, cleaned (constraintCore.normalizeConstraint calls this).
 * @param {any} c @returns {{mode: string, axis: string, value: number, from: number, at: number, speed: number, ease: string, min: number, max: number}}
 */
export function normalizeServoFields(c) {
	const mode = SERVO_MODES.includes(c?.mode) ? c.mode : 'angle';
	const d = SERVO_DEFAULTS[/** @type {'angle' | 'length'} */ (mode)];
	const min = Math.max(-d.limit, Math.min(d.limit, num(c?.min, d.min)));
	const max = Math.max(min, Math.min(d.limit, num(c?.max, d.max)));
	const clampV = (/** @type {number} */ v) => Math.min(max, Math.max(min, v));
	const value = clampV(num(c?.value, 0));
	return {
		mode,
		axis: SERVO_AXES.includes(c?.axis) ? c.axis : mode === 'angle' ? 'z' : 'y',
		value,
		from: clampV(num(c?.from, value)),
		at: Math.max(0, Math.round(num(c?.at, 0))),
		speed: Math.max(d.top / 1e5, Math.min(d.top, num(c?.speed, d.speed))),
		ease: SERVO_EASES.includes(c?.ease) ? c.ease : 'smooth',
		min,
		max
	};
}

/** how long a command's move takes, in ms (0 = already there) @param {ServoCommand} cmd */
export function servoDuration(cmd) {
	const span = Math.abs(cmd.value - cmd.from);
	return span > 1e-9 && cmd.speed > 0 ? (span / cmd.speed) * 1000 : 0;
}

/** the session ms the move ends @param {ServoCommand} cmd */
export function servoArrival(cmd) {
	return cmd.at + servoDuration(cmd);
}

/**
 * Where the servo stands at session time `t` (ms). Before `at` it is still at `from`; the ease runs
 * over the whole move, so `speed` is the move's average speed.
 * @param {ServoCommand} cmd @param {number} t
 */
export function servoValueAt(cmd, t) {
	const dur = servoDuration(cmd);
	if (dur <= 0) return cmd.value;
	const u = (t - cmd.at) / dur;
	if (u <= 0) return cmd.from;
	if (u >= 1) return cmd.value;
	return cmd.from + (cmd.value - cmd.from) * easeOf(cmd.ease, u);
}

// ---- the live command per servo (shared by the runtime, the Inspector and the flow nodes) -------------

/** "uuid|id" -> the command in force and the record signature it was last synced to; `held` = where a
 * stroke stop holds the joint this frame (a new command starts THERE, not from the virtual value past
 * the stop: a hydraulic arm reverses from where it stopped)
 * @type {Map<string, ServoCommand & {sig: string, flow: boolean, held?: number}>} */
const live = new Map();

/** @param {any} c */
const sigOf = (c) => [c.value, c.from, c.at, c.speed, c.ease, c.min, c.max, c.mode].join('|');

/**
 * The command in force for one servo record. A record that changed since we last looked (an edit, an
 * undo, a load, a peer's message) is adopted as it is.
 * @param {string} key "ownerUuid|constraintId" @param {any} c the normalized record
 * @returns {ServoCommand & {flow: boolean}}
 */
export function servoCommand(key, c) {
	const sig = sigOf(c);
	let e = live.get(key);
	if (!e || e.sig !== sig) {
		e = { value: c.value, from: c.from, at: c.at, speed: c.speed, ease: c.ease, sig, flow: false };
		live.set(key, e);
	}
	return e;
}

/**
 * A FLOW command (Set Joint Target): a new goal from session time `at`, starting from where the servo
 * stands then. An older command than the one in force is ignored (the newer wins); the same command
 * again (a node re-asserting it every frame) changes nothing.
 * @param {string} key @param {any} c the normalized record @param {{value: number, at: number, speed?: number}} cmd
 * @returns {boolean} whether the command in force changed
 */
export function commandServo(key, c, cmd) {
	const e = servoCommand(key, c);
	if (!Number.isFinite(cmd?.value) || !Number.isFinite(cmd?.at)) return false;
	const at = Math.round(cmd.at);
	const value = Math.min(c.max, Math.max(c.min, cmd.value));
	const d = SERVO_DEFAULTS[/** @type {'angle' | 'length'} */ (c.mode)] ?? SERVO_DEFAULTS.angle;
	const speed = Number.isFinite(cmd.speed) && /** @type {number} */ (cmd.speed) > 0 ? Math.min(d.top, /** @type {number} */ (cmd.speed)) : c.speed;
	if (at < e.at) return false;
	if (Math.abs(value - e.value) < 1e-9 && Math.abs(speed - e.speed) < 1e-9) return false;
	const from = startOf(e, at);
	Object.assign(e, { value, from, at, speed, flow: true });
	return true;
}

/** where a new command starts: where the stop holds the joint, else the move's value then @param {ServoCommand & {held?: number}} e @param {number} at */
function startOf(e, at) {
	return typeof e.held === 'number' ? e.held : servoValueAt(e, at);
}

/**
 * The runtime saw a stroke stop hold this servo's joint at `value` this frame (null = not held). Every
 * peer runs the same stop on the same pose, so they note the same value.
 * @param {string} key @param {number | null} value
 */
export function noteServoHeld(key, value) {
	const e = live.get(key);
	if (!e) return;
	if (typeof value === 'number' && Number.isFinite(value)) e.held = value;
	else delete e.held;
}

/**
 * The servo's state at session time `t`: where it stands, its goal, whether it still moves and when
 * it arrives (session ms).
 * @param {string} key @param {any} c @param {number} t
 */
export function servoState(key, c, t) {
	const cmd = /** @type {ServoCommand & {flow: boolean, held?: number}} */ (servoCommand(key, c));
	const arrive = servoArrival(cmd);
	return { value: servoValueAt(cmd, t), goal: cmd.value, moving: t < arrive, arrive, at: cmd.at, flow: cmd.flow, held: typeof cmd.held === 'number' ? cmd.held : null };
}

/**
 * Stamp a LOCAL edit of a servo's goal: the move starts now from where it stands, so the record sent
 * to every peer carries the whole move. Returns the fields to store (unchanged when the goal did not).
 * @param {string} key @param {any} before the record before the edit (null = a new servo) @param {any} after @param {number} now
 */
export function stampServoEdit(key, before, after, now) {
	if (!before) return { ...after, from: 0 < after.min || 0 > after.max ? after.value : 0, at: Math.round(now) };
	const goalChanged = Math.abs(before.value - after.value) > 1e-9;
	const caller = after.at !== before.at || after.from !== before.from; // the caller stamped it already
	if (!goalChanged || caller) return after;
	const from = Math.min(after.max, Math.max(after.min, startOf(servoCommand(key, before), now)));
	return { ...after, from, at: Math.round(now) };
}

/** forget every live command (a new scene, unit tests) */
export function forgetServos() {
	live.clear();
}
