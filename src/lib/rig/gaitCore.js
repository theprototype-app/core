// 108 K2 — GAIT SPIKE, the pure half: which legs step together, when a foot steps, where it lands,
// how the body sits on its feet. Plain numbers only (no three, no scene, no stores), so it is unit
// tested on its own and the runtime (gaitRuntime.js) is only the plumbing: home points from the
// body's matrix, the ground probe, and the foot points handed to the EXISTING IK (ik2 / ikchain
// through constraintRuntime's per-tab `point` override). There is no second solver.
//
// THE RECORD (`userData.gait` on the moving object, the "body"):
//   { hull: 'Hull',                      the child the body height / tilt is laid on (and that
//                                        holds the legs' IK entries); '' = the body itself
//     legs: [{ foot: 'Foot L1', home: [x, y, z] }],  foot = the IK entry's `bone`; home = where
//                                        the foot rests, in the BODY's frame (y = the ground)
//     stride, stepHeight, stepTime,     metres, metres, seconds
//     follow: 0..1,                      how much the hull tilts with the feet (height follows fully)
//     mode: 'distance' | 'clock' }       'clock' = groups take turns on the shared clock (see Q3)
//
// GROUPS: legs are split by side (x < 0 is left) and ranked front to back (+z is front); a leg's
// group is (side + rank) % 2. That one rule is the tripod for six (L1 R2 L3 | R1 L2 R3), the
// diagonal pairs for four (a trot) and the alternating tetrapod for eight, and in every case no leg
// shares a group with a neighbour (the one beside it or the one across from it), so "never lift a
// leg while a neighbour is up" and "groups take turns" are the same rule.

export const GAIT_MODES = Object.freeze(['distance', 'clock']);
export const MAX_LEGS = 12;

const num = (/** @type {any} */ v, /** @type {number} */ d, /** @type {number} */ lo, /** @type {number} */ hi) => {
	const n = Number(v);
	return Number.isFinite(n) && v !== null && v !== '' ? Math.min(hi, Math.max(lo, n)) : d;
};
const str = (/** @type {any} */ v) => (typeof v === 'string' ? v.slice(0, 200) : '');

/**
 * @typedef {{foot: string, home: [number, number, number]}} GaitLeg
 * @typedef {{hull: string, legs: GaitLeg[], stride: number, stepHeight: number, stepTime: number, follow: number, mode: string}} Gait
 */

/** @param {any} g @returns {Gait | null} */
export function normalizeGait(g) {
	if (!g || typeof g !== 'object' || !Array.isArray(g.legs)) return null;
	/** @type {GaitLeg[]} */
	const legs = [];
	for (const l of g.legs) {
		const foot = str(l?.foot);
		if (!foot || !Array.isArray(l.home) || l.home.length < 3 || !l.home.slice(0, 3).every((/** @type {any} */ v) => Number.isFinite(Number(v)))) continue;
		legs.push({ foot, home: [Number(l.home[0]), Number(l.home[1]), Number(l.home[2])] });
		if (legs.length >= MAX_LEGS) break;
	}
	if (legs.length < 2) return null;
	return {
		hull: str(g.hull),
		legs,
		stride: num(g.stride, 0.3, 0.02, 10),
		stepHeight: num(g.stepHeight, 0.1, 0, 5),
		stepTime: num(g.stepTime, 0.16, 0.03, 5),
		follow: num(g.follow, 0.5, 0, 1),
		mode: GAIT_MODES.includes(g.mode) ? g.mode : 'distance'
	};
}

/** Each leg's group (0 / 1): side, then rank front to back. @param {GaitLeg[]} legs @returns {number[]} */
export function groupsFor(legs) {
	const out = new Array(legs.length).fill(0);
	for (const side of [0, 1]) {
		const mine = legs.map((l, i) => ({ i, z: l.home[2], left: l.home[0] < 0 })).filter((e) => (side === 0 ? e.left : !e.left));
		mine.sort((a, b) => b.z - a.z || a.i - b.i); // front (+z) first
		mine.forEach((e, rank) => (out[e.i] = (side + rank) % 2));
	}
	return out;
}

/** smooth lift: 0 at both ends, 1 in the middle @param {number} t */
export const liftCurve = (t) => Math.sin(Math.PI * Math.min(1, Math.max(0, t)));
/** ease the horizontal travel (slow off, slow on) @param {number} t */
export const easeStep = (t) => {
	const x = Math.min(1, Math.max(0, t));
	return x * x * (3 - 2 * x);
};

/**
 * Where a lifted foot should land: its home, pushed ahead along the home's own velocity so the foot
 * lands in front and the next step comes a stride later (a foot that lands ON its home steps again
 * at once). Capped at 0.8 stride ahead. @param {number[]} home @param {number[]} vel
 * @param {Gait} g @returns {[number, number, number]}
 */
export function landingPoint(home, vel, g) {
	const vx = vel[0], vz = vel[2];
	const sp = Math.hypot(vx, vz);
	if (sp < 1e-6) return [home[0], home[1], home[2]];
	const lead = Math.min(g.stride * 0.8, sp * g.stepTime + g.stride * 0.45);
	return [home[0] + (vx / sp) * lead, home[1], home[2] + (vz / sp) * lead];
}

/**
 * One frame of step decisions for one body, DISTANCE mode (or CLOCK mode with `clock`).
 * `legs[i]` = {err (horizontal metres from home to the planted foot), swinging (bool)}.
 * Returns the legs that lift this frame. Rules: a leg never lifts while a leg of the other group is
 * up; the group with the worst leg goes first; when it goes, every leg of it that is a quarter
 * stride off lifts with it (the group moves as one, the rhythm reads); a leg past 1.6 strides lifts
 * whatever the other group does (a shove, a teleport: never stretch for ever).
 * @param {{err: number, swinging: boolean}[]} legs @param {number[]} groups @param {Gait} g
 * @param {{phase?: number} | null} [clock] clock mode: phase 0..1 of the shared cycle
 * @param {boolean} [settle] the body has stood still a moment: a quarter stride off is enough to step home
 * @returns {number[]} leg indices to lift
 */
export function chooseSteps(legs, groups, g, clock = null, settle = false) {
	const up = [false, false];
	for (let i = 0; i < legs.length; i++) if (legs[i].swinging) up[groups[i]] = true;
	/** @type {number[]} */
	const out = [];
	for (let i = 0; i < legs.length; i++) if (!legs[i].swinging && legs[i].err > g.stride * 1.6) out.push(i);
	if (clock && g.mode === 'clock') {
		// the group whose half of the cycle it is may lift; the other waits for its half
		const k = /** @type {number} */ (clock.phase) < 0.5 ? 0 : 1;
		if (!up[1 - k]) for (let i = 0; i < legs.length; i++) if (groups[i] === k && !legs[i].swinging && legs[i].err > g.stride * 0.25 && !out.includes(i)) out.push(i);
		return out;
	}
	if (up[0] || up[1]) return out;
	let worst = -1, worstErr = settle ? g.stride * 0.25 : g.stride;
	for (let i = 0; i < legs.length; i++) if (!legs[i].swinging && legs[i].err > worstErr) (worstErr = legs[i].err), (worst = i);
	if (worst < 0) return out;
	const k = groups[worst];
	for (let i = 0; i < legs.length; i++) if (groups[i] === k && !legs[i].swinging && legs[i].err > g.stride * 0.25 && !out.includes(i)) out.push(i);
	return out;
}

/**
 * How the hull sits on the planted feet, in the BODY's frame: lift = mean foot height above its
 * home (fully: the body rides up a step), pitch / roll = the slope of the feet front to back and
 * side to side, times `follow` ("a little"). Feet in the air count where they will land.
 * @param {number[][]} feet body-frame foot points @param {GaitLeg[]} legs @param {number} follow
 * @returns {{lift: number, pitch: number, roll: number}} metres, radians (pitch: +x axis, roll: +z axis)
 */
export function bodyFit(feet, legs, follow) {
	const n = feet.length;
	if (!n) return { lift: 0, pitch: 0, roll: 0 };
	let lift = 0, cz = 0, cx = 0;
	for (let i = 0; i < n; i++) {
		lift += feet[i][1] - legs[i].home[1];
		cz += legs[i].home[2];
		cx += legs[i].home[0];
	}
	lift /= n;
	cz /= n;
	cx /= n;
	// least squares of dy against z (pitch) and against x (roll), separately (the legs sit on a grid)
	let szz = 0, szy = 0, sxx = 0, sxy = 0;
	for (let i = 0; i < n; i++) {
		const dz = legs[i].home[2] - cz, dx = legs[i].home[0] - cx, dy = feet[i][1] - legs[i].home[1] - lift;
		szz += dz * dz;
		szy += dz * dy;
		sxx += dx * dx;
		sxy += dx * dy;
	}
	const slopeZ = szz > 1e-9 ? szy / szz : 0; // dy per metre forward
	const slopeX = sxx > 1e-9 ? sxy / sxx : 0; // dy per metre to the right (+x)
	return { lift, pitch: -Math.atan(slopeZ) * follow, roll: Math.atan(slopeX) * follow };
}
