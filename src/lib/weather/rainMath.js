// HOW WET IT IS NOW, from a rain record and the session clock (pure, lazy; the record itself: rainCore.js).
import { RAIN_DEFAULTS, num, rainOf } from './rainCore.js';

/** @typedef {import('./rainCore.js').Rain} Rain */

/** standing water fills and drains this much slower than the surface film */
export const POOL_FILL = 2;
export const POOL_DRY = 3;

/** From a to b, exactly there after `seconds` (fast first, as a surface soaks and dries).
 * @param {number} a @param {number} b @param {number} dt @param {number} seconds */
export function approach(a, b, dt, seconds) {
	if (!(seconds > 0) || dt >= seconds) return b;
	if (dt <= 0) return a;
	const end = Math.exp(-3);
	return b + ((a - b) * (Math.exp((-3 * dt) / seconds) - end)) / (1 - end);
}

/** One step from `now` to `goal`, never past it. @param {number} now @param {number} goal @param {number} step */
export const toward = (now, goal, step) => (goal > now ? Math.min(goal, now + step) : Math.max(goal, now - step));

/** How wet the open ground is at `now` (session ms): the surface film and the standing water, each 0..1.
 * @param {Rain | null | undefined} rain @param {number} now @returns {[number, number]} */
export function wetAt(rain, now) {
	if (!rain) return [0, 0];
	let dt = (now - rain.at) / 1000;
	if (dt < -10) dt = Infinity; // a stamp from a clock that ran far ahead: settled, or it would hold for good
	const pool = rain.level * rain.puddles;
	return [
		approach(rain.from[0], rain.level, dt, rain.level > rain.from[0] ? rain.soak : rain.dry),
		approach(rain.from[1], pool, dt, pool > rain.from[1] ? rain.soak * POOL_FILL : rain.dry * POOL_DRY)
	];
}

/** A changed record that starts from how wet things are now. `seconds` 0 = there at once; absent = the record's own
 * soak and dry times. @param {any} before @param {any} patch @param {number} now @param {number} [seconds] @returns {Rain} */
export function rainPatched(before, patch, now, seconds) {
	const old = rainOf(before);
	const next = /** @type {Rain} */ (rainOf({ ...RAIN_DEFAULTS, ...old, ...patch, from: undefined, at: now }));
	if (seconds === 0) return next; // rainOf's defaults ARE the settled values
	next.from = wetAt(old, now);
	// the time asked for is this change's: soaking when it gets wetter, drying when it gets drier
	if (seconds !== undefined) {
		if (next.level < next.from[0]) next.dry = num(seconds, 0, 3600, next.dry);
		else next.soak = num(seconds, 0, 600, next.soak);
	}
	return next;
}

/** Nothing to draw and nothing left to dry: such a record is not saved. @param {any} rain @param {number} now */
export function rainIdle(rain, now) {
	if (!rain) return true;
	const [film, pool] = wetAt(rain, now);
	return rain.level === 0 && film === 0 && pool === 0;
}

/** A soaked bone chain (hair, a tail) hangs heavier, swings slower and shorter, and the wind moves it less.
 * @template {{ gravity: number, damping: number, stiffness: number, maxOffset: number, windFollow?: number }} T @param {T} p @param {number} wet 0..1 @returns {T} */
export function wetSpring(p, wet) {
	if (!(wet > 0)) return p;
	const w = Math.min(1, wet);
	return { ...p, gravity: p.gravity + 0.6 * w, damping: Math.min(2, p.damping + 0.45 * w), stiffness: p.stiffness * (1 - 0.35 * w), maxOffset: p.maxOffset * (1 - 0.3 * w), windFollow: (p.windFollow ?? 0) * (1 - 0.65 * w) };
}
