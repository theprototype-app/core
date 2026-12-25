// 57 M3: the Blend by Speed node's arithmetic — a LEAF of plain numbers (unit-tested).
// A 1D blend space: idle→walk between 0 and the walk speed, walk→run between the walk and run
// speeds, the walk/run clips played faster or slower so the feet keep pace (within limits, past
// which a stride looks wrong). A missing slot hands its range to its neighbour.

const RATE_MIN = 0.6;
const RATE_MAX = 1.6;
/** below this the body stands (m/s) — the avatars' locomotion constant */
export const IDLE_SPEED = 0.15;

/**
 * Target weights + clip rates for a speed.
 * @param {number} speed m/s
 * @param {{walkSpeed?: number, runSpeed?: number, idle?: boolean, walk?: boolean, run?: boolean}} o which slots have a clip
 * @returns {{weights: {idle: number, walk: number, run: number}, rates: {idle: number, walk: number, run: number}}}
 */
export function blendSpeedWeights(speed, o = {}) {
	const s = Math.max(0, Number(speed) || 0);
	const W = Math.max(0.05, o.walkSpeed ?? 1.4);
	const R = Math.max(W + 0.05, o.runSpeed ?? 3.5);
	const has = { idle: o.idle !== false, walk: o.walk !== false, run: o.run !== false };
	let idle = 0;
	let walk = 0;
	let run = 0;
	if (s <= IDLE_SPEED) idle = 1;
	else if (s < W) {
		const k = (s - IDLE_SPEED) / (W - IDLE_SPEED);
		idle = 1 - k;
		walk = k;
	} else if (s < R) {
		const k = (s - W) / (R - W);
		walk = 1 - k;
		run = k;
	} else run = 1;
	// a slot with no clip gives its weight to the nearest one that has one
	if (!has.run) [walk, run] = [walk + run, 0];
	if (!has.walk) {
		if (has.run && s >= W / 2) [run, walk] = [run + walk, 0];
		else [idle, walk] = [idle + walk, 0];
	}
	if (!has.idle) [walk, idle] = has.walk ? [walk + idle, 0] : [walk, idle];
	if (!has.idle && !has.walk && has.run) [run, idle] = [run + idle, 0];
	const clamp = (/** @type {number} */ x) => Math.min(RATE_MAX, Math.max(RATE_MIN, x));
	return {
		weights: { idle, walk, run },
		rates: { idle: 1, walk: has.walk ? clamp(s / W) : 1, run: has.run ? clamp(s / R) : has.walk ? clamp(s / W) : 1 }
	};
}

/** how long an animal takes to change its gait, and its step length (s) */
const GAIT_FADE = 0.25;
const LENGTH_FADE = 0.4;
/** @typedef {'idle' | 'walk' | 'run' | 'sprint'} Gait */
/** @typedef {{gait: Gait, w: Record<Gait, number>, len: {walk: number, run: number}}} GaitMix which gait it is in, how far the change to it has come, how long its steps are (0 short .. 1 full) */

/** up to this speed a four-legged animal stands (m/s): anything faster is a clean walk @param {{walkSpeed: number}} b */
export const standsBelow = (b) => Math.min(IDLE_SPEED, b.walkSpeed * 0.4);

/**
 * Which gait a speed asks for. An animal changes gait, it never stays between two: `now` keeps it in its gait a little longer.
 * @param {number} s @param {any} b @param {Gait} [now] @returns {Gait}
 */
function gaitFor(s, b, now) {
	const order = /** @type {Gait[]} */ (['idle', 'walk', 'run', 'sprint']), at = now ? order.indexOf(now) : -1;
	const edges = [standsBelow(b), Math.sqrt(b.walkSpeed * b.runSpeed), b.sprint ? Math.sqrt(b.runSpeed * b.sprintSpeed) : Infinity];
	let g = 0;
	edges.forEach((e, i) => (g = s > e * (at < 0 ? 1 : at > i ? 0.9 : i ? 1.06 : 1) ? i + 1 : g));
	return order[g];
}
/** the length of the steps at a speed: a slower animal takes shorter AND fewer steps, each by the root of the speed */
const lengthFor = (/** @type {number} */ s, /** @type {any} */ b, /** @type {'walk' | 'run'} */ k) => {
	const short = b[k + 'ShortSpeed'] / b[k + 'Speed']; // how far the short clip goes, as a share of the full one
	return short < 1 ? Math.min(1, Math.max(0, (Math.sqrt(s / b[k + 'Speed']) - short) / (1 - short))) : 1;
};

/**
 * The gait of an animal, one picture on: the change of gait and of step length take their time, a steady speed is one pure gait.
 * @param {GaitMix | undefined} m (mutated) none = it starts here @param {number} speed @param {any} b @param {number} dt
 * @returns {GaitMix}
 */
export function gaitStep(m, speed, b, dt) {
	const s = Math.max(0, speed), g = gaitFor(s, b, m?.gait), walk = lengthFor(s, b, 'walk'), run = lengthFor(s, b, 'run');
	if (!m) return { gait: g, w: { idle: 0, walk: 0, run: 0, sprint: 0, [g]: 1 }, len: { walk: g === 'idle' ? 0 : walk, run } };
	m.gait = g;
	const left = 1 - m.w[g], next = Math.max(0, left - dt / GAIT_FADE);
	for (const k of /** @type {Gait[]} */ (Object.keys(m.w))) m.w[k] = k === g ? 1 - next : left > 0 ? (m.w[k] * next) / left : 0;
	const to = (/** @type {number} */ a, /** @type {number} */ c) => a + Math.min(dt / LENGTH_FADE, Math.max(-dt / LENGTH_FADE, c - a));
	// the first step is a short one
	m.len.walk = m.w.idle === 1 ? 0 : to(m.len.walk, walk);
	m.len.run = to(m.len.run, run);
	return m;
}

/**
 * The gait blend of a four-legged animal: stand, walk, run (trot) and sprint (gallop) on ONE stride phase. Standing never
 * mixes with moving feet for longer than a start or a stop takes. The strides per second follow from the stride length that is
 * drawn, so a foot on the ground moves back exactly as fast as the body goes forward, at every speed.
 * @param {number} speed @param {any} b the blend (speeds, clips, strides per clip) @param {Record<string, number>} durations seconds per clip
 * @param {GaitMix} [mix] where a change of gait is; without it: the gait this speed settles in
 * @returns {{weights: Record<string, number>, cadence: number}} weights per slot: idle, walk, walkShort, run, runShort, sprint
 */
export function gaitBlend(speed, b, durations, mix = gaitStep(undefined, speed, b, 0)) {
	const s = Math.max(0, speed);
	/** @type {Record<string, number>} */
	const w = { idle: mix.w.idle, walk: mix.w.walk, run: mix.w.run, sprint: mix.w.sprint };
	for (const k of /** @type {const} */ (['walk', 'run'])) if (b[k + 'Short'] && w[k] > 0) (w[k + 'Short'] = w[k] * (1 - mix.len[k])), (w[k] *= mix.len[k]);
	// how far one stride carries each clip = its own speed times its own stride time
	let length = 0, moving = 0;
	for (const k of Object.keys(w)) if (k !== 'idle' && w[k] > 0) (moving += w[k]), (length += w[k] * b[k + 'Speed'] * ((durations[b[k]] ?? 1) / b.strides[k.replace('Short', '')]));
	return { weights: w, cadence: length > 0 && mix.gait !== 'idle' ? Math.min((s * moving) / length, 4) : 0 };
}

/**
 * Ease current weights toward the targets: 95 % of the way in `crossfade` seconds (0 = snap).
 * @param {Record<string, number>} cur @param {Record<string, number>} target @param {number} dt @param {number} crossfade
 * @returns {Record<string, number>}
 */
export function smoothWeights(cur, target, dt, crossfade) {
	if (!(crossfade > 0)) return { ...target };
	const k = 1 - Math.exp((-3 * Math.max(0, dt)) / crossfade);
	/** @type {Record<string, number>} */
	const out = {};
	for (const key of new Set([...Object.keys(cur), ...Object.keys(target)])) out[key] = (cur[key] ?? 0) + ((target[key] ?? 0) - (cur[key] ?? 0)) * k;
	return out;
}

const AUTO = {
	idle: /idle|stand|breath/i,
	walk: /walk(?!.*back)|stroll/i,
	run: /run(?!.*strafe)|sprint|jog/i
};

/**
 * The clip for a slot: the one named in the node, else the first of the model's clips whose name
 * says it (Idle / Walking_A / Running_A …). '' = none.
 * @param {string[]} names the model's clips @param {'idle'|'walk'|'run'} slot @param {string} [wanted]
 */
export function clipForSlot(names, slot, wanted) {
	const w = String(wanted ?? '').trim();
	if (w) return names.includes(w) ? w : '';
	return names.find((n) => AUTO[slot].test(n)) ?? '';
}
