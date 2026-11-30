// 65 WALK ON LEGS (from the 108 K2 gait spike), the pure half: which legs step together, when a foot steps, where it
// lands, how the body sits on its feet. Plain numbers only (no three, no scene, no stores), so it is unit tested on its
// own and the runtime (gaitRuntime.js) is only the plumbing: home points from the body's matrix, the ground probe
// (walkGround.js), and the foot points handed to the EXISTING IK (ik2 / ikchain through constraintRuntime's per-tab
// `point` override). There is no second solver.
//
// THE RECORD is a constraint of kind `walk` on the moving object, the "body" (constraintCore normalizes it with
// `normalizeWalkFields` below):
//   { kind: 'walk', hull: 'Hull',          the child the body height / tilt is laid on; '' = none
//     legs: [{ foot: 'Foot L1', home: [x, y, z] }],  foot = the node an IK entry's tip is; home = where the foot
//                                          rests, in the BODY's frame (y = the ground under it at rest)
//     stride, stepHeight, stepTime,       metres, metres, seconds ("speed feel": short = a skitter)
//     follow: 0..1,                        how much the hull tilts with the feet (height follows fully)
//     mode: 'distance' | 'clock' }         'clock' = "Same feet for everyone": groups take turns on the session clock
//
// GROUPS: legs are split by side (x < 0 is left) and ranked front to back (+z is front); a leg's
// group is (side + rank) % 2. That one rule is the tripod for six (L1 R2 L3 | R1 L2 R3), the
// diagonal pairs for four (a trot) and the alternating tetrapod for eight, and in every case no leg
// shares a group with a neighbour (the one beside it or the one across from it), so "never lift a
// leg while a neighbour is up" and "groups take turns" are the same rule. Two legs walk left, right.

export const GAIT_MODES = Object.freeze(['distance', 'clock']);
export const MAX_LEGS = 12;
export const WALK_DEFAULTS = Object.freeze({ stride: 0.3, stepHeight: 0.1, stepTime: 0.16, follow: 0.5, mode: 'distance' });

const num = (/** @type {any} */ v, /** @type {number} */ d, /** @type {number} */ lo, /** @type {number} */ hi) => {
	const n = Number(v);
	return Number.isFinite(n) && v !== null && v !== '' ? Math.min(hi, Math.max(lo, n)) : d;
};
const str = (/** @type {any} */ v) => (typeof v === 'string' ? v.slice(0, 200) : '');
const r6 = (/** @type {number} */ v) => Math.round(v * 1e6) / 1e6 + 0;

/**
 * @typedef {{foot: string, home: [number, number, number]}} GaitLeg
 * @typedef {{hull: string, legs: GaitLeg[], stride: number, stepHeight: number, stepTime: number, follow: number, mode: string}} Gait
 */

/** The legs: at most 12, each a foot name and a finite home; a repeated foot is dropped. @param {any} list @returns {GaitLeg[]} */
export function normalizeLegs(list) {
	/** @type {GaitLeg[]} */
	const legs = [];
	if (!Array.isArray(list)) return legs;
	const seen = new Set();
	for (const l of list) {
		const foot = str(l?.foot);
		if (!foot || seen.has(foot) || !Array.isArray(l.home) || l.home.length < 3 || !l.home.slice(0, 3).every((/** @type {any} */ v) => v !== null && v !== '' && Number.isFinite(Number(v)))) continue;
		seen.add(foot);
		legs.push({ foot, home: [r6(Number(l.home[0])), r6(Number(l.home[1])), r6(Number(l.home[2]))] });
		if (legs.length >= MAX_LEGS) break;
	}
	return legs;
}

/** A walk constraint's own fields, cleaned (constraintCore adds id / kind / mute / weight). @param {any} c @returns {Gait} */
export function normalizeWalkFields(c) {
	return {
		hull: str(c?.hull),
		legs: normalizeLegs(c?.legs),
		stride: num(c?.stride, WALK_DEFAULTS.stride, 0.02, 10),
		stepHeight: num(c?.stepHeight, WALK_DEFAULTS.stepHeight, 0, 5),
		stepTime: num(c?.stepTime, WALK_DEFAULTS.stepTime, 0.03, 5),
		follow: num(c?.follow, WALK_DEFAULTS.follow, 0, 1),
		mode: GAIT_MODES.includes(c?.mode) ? c.mode : WALK_DEFAULTS.mode
	};
}

/** The record the runtime walks with, or null when it has fewer than two legs. @param {any} g @returns {Gait | null} */
export function normalizeGait(g) {
	if (!g || typeof g !== 'object') return null;
	const out = normalizeWalkFields(g);
	return out.legs.length >= 2 ? out : null;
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
 * @param {boolean} [strict] a biped: one foot is always down, so even a leg past 1.6 strides waits for the other
 * @returns {number[]} leg indices to lift
 */
export function chooseSteps(legs, groups, g, clock = null, settle = false, strict = false) {
	const up = [false, false];
	for (let i = 0; i < legs.length; i++) if (legs[i].swinging) up[groups[i]] = true;
	/** @type {number[]} */
	const out = [];
	for (let i = 0; i < legs.length; i++) if (!legs[i].swinging && legs[i].err > g.stride * 1.6 && !(strict && up[1 - groups[i]])) out.push(i);
	// strict: two far legs of different groups (a teleport) do not both go; the worse one does
	if (strict && out.length > 1) {
		const worst = out.reduce((a, b) => (legs[b].err > legs[a].err ? b : a));
		out.length = 0;
		out.push(worst);
		return out;
	}
	if (strict && out.length) return out;
	if (clock && g.mode === 'clock') {
		// the group whose half of the cycle it is may lift; the other waits for its half. Standing still, a foot more
		// than a millimetre off its home steps onto it, so every tab ends with the same feet (the homes come from the
		// body's shared pose)
		const k = /** @type {number} */ (clock.phase) < 0.5 ? 0 : 1;
		const off = settle ? 0.001 : g.stride * 0.25;
		if (!up[1 - k]) for (let i = 0; i < legs.length; i++) if (groups[i] === k && !legs[i].swinging && legs[i].err > off && !out.includes(i)) out.push(i);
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

/**
 * THE REACH CHECK on the hull: every planted (or landing) foot must stay within its leg's reach of its hip. A hull lift
 * `lift` moves every hip up by `lift`; each foot allows a band of lifts, and the hull takes the wanted lift clamped to
 * the band all feet share. When the bands do not meet (a foot on a high step, another in a dip), the hull rises toward
 * the HIGHEST foot (the lower one straightens). A foot too far out sideways for any lift is left out (the landing
 * check refuses such spots). All in the body's frame and units.
 * @param {number} lift the wanted lift (bodyFit's, smoothed) @param {number[][]} feet @param {(number[] | null)[]} hips
 *   each leg's top joint with no lift (null = not a chain) @param {number[]} reaches each leg's length at rest
 * @returns {number}
 */
export function reachLift(lift, feet, hips, reaches) {
	let lo = -Infinity, hi = Infinity;
	for (let i = 0; i < feet.length; i++) {
		const h = hips[i], R = (reaches[i] ?? 0) * 0.97;
		if (!h || !(R > 0)) continue;
		const dx = feet[i][0] - h[0], dz = feet[i][2] - h[2];
		const flat = dx * dx + dz * dz;
		if (flat >= R * R) continue;
		const s = Math.sqrt(R * R - flat);
		const dy = feet[i][1] - h[1];
		lo = Math.max(lo, dy - s);
		hi = Math.min(hi, dy + s);
	}
	if (lo === -Infinity) return lift;
	if (lo > hi) return lo;
	return Math.min(hi, Math.max(lo, lift));
}

// ---------------------------------------------------------------------------------------------------------------------
// TWO LEGS (mac-biped-steps). A biped has no tripod to stand on, so four rules change for it (gaitRuntime's `biped`):
//   - one foot is always down (chooseSteps' `strict`);
//   - the hull's height follows the STANCE foot (the planted one; both when both are down), a little crouched so the
//     stance leg has room to push up (`stanceLift`), and the hips shift over the stance foot (`SWAY`); stepping UP,
//     the hull rises toward the landing as the swing goes, and the stance heel lifts off (`heelRise`) to reach it;
//   - the swing foot clears what lies between its take-off and its landing: the ground along the step is probed once
//     when the step starts and again when its landing is picked (`swingClear` reads that profile);
//   - on a slope the step shortens (`slopeStride`).

/** how far the hips shift toward the stance foot, as a fraction of the foot's distance off the middle */
export const SWAY = 0.35;
/** the stance leg's bend while walking, as a fraction of the leg (room to rise onto a step) */
export const CROUCH = 0.06;

/**
 * The stride on a slope: a step shortens as the ground under the planted feet tilts (20 degrees: 0.76 of it, never under
 * 0.6). @param {number} ny the smallest up-component of the ground normals under the planted feet @returns {number}
 */
export function slopeStride(ny) {
	const y = Math.min(1, Math.max(0, ny));
	return Math.max(0.6, Math.min(1, 1 - (1 - y) * 4));
}

/**
 * The hull's wanted lift for a biped (body frame): the stance foot's height above its home, the mean of both when both
 * are down, less the crouch. @param {number[][]} feet body-frame foot points (planted; a swinging foot's take-off)
 * @param {boolean[]} swinging @param {GaitLeg[]} legs @param {number} crouch metres, body frame
 * @returns {number}
 */
export function stanceLift(feet, swinging, legs, crouch) {
	let sum = 0, n = 0;
	for (let i = 0; i < feet.length; i++) {
		if (swinging[i]) continue;
		sum += feet[i][1] - legs[i].home[1];
		n++;
	}
	return (n ? sum / n : 0) - crouch;
}

/**
 * How high above the straight line between take-off and landing a swinging foot must be at `u` (0..1 along the step's
 * horizontal travel) so the whole foot clears the ground the step passes over. `profile` = the ground tops along the
 * step, `[u, y]`, sampled when the step started and when its landing was picked; the foot reaches `toe` ahead of the
 * foot point and `heel` behind it (fractions of the step's length), and its sole is `sole` under the foot point. A top
 * ahead of the foot is met on a ramp of `ramp` (rise per unit of u), so the foot rises BEFORE an edge, not at it.
 * @param {number[][]} profile @param {number} u @param {number} lineY the straight line's height at u
 * @param {{toe: number, heel: number, sole: number, ramp: number, margin: number}} f
 * @returns {number} the extra lift needed (>= 0)
 */
export function swingClear(profile, u, lineY, f) {
	let need = -Infinity;
	for (const [pu, y] of profile) {
		// how far the sample is outside the foot's span along the step
		const out = pu > u + f.toe ? pu - u - f.toe : pu < u - f.heel ? u - f.heel - pu : 0;
		need = Math.max(need, y - out * f.ramp);
	}
	return need === -Infinity ? 0 : Math.max(0, need + f.sole + f.margin - lineY);
}

/**
 * A biped's stance heel rising (the foot pivots on its toe) so the hull can climb onto the step the other foot is
 * reaching for: how far the stance foot joint must rise for the hip, at `lift`, to be within the leg's reach of it,
 * at most `max` (the toe's length allows). Body frame. @param {number} lift @param {number[]} foot @param {number[] | null} hip
 * the hip with no lift @param {number} reach the leg's length @param {number} max @returns {number}
 */
export function heelRise(lift, foot, hip, reach, max) {
	if (!hip || !(reach > 0) || !(max > 0)) return 0;
	const R = reach * 0.97;
	const dx = foot[0] - hip[0], dz = foot[2] - hip[2];
	const flat = dx * dx + dz * dz;
	if (flat >= R * R) return 0;
	const top = foot[1] - hip[1] + Math.sqrt(R * R - flat); // the highest lift this foot keeps in reach
	return Math.min(max, Math.max(0, lift - top));
}
