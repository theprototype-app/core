// THE SCENE'S RAIN AS DATA (pure, in the boot chunk because environment.js reads it: keep it small).
//
// `environment.rain` is scene data like the sky: saved, sent to late joiners, undone, newest wins. Nothing about
// wetness is sent per frame: how wet the ground is NOW is a closed form of the record and the session clock, so
// every person computes the same number, one who joins mid-shower too. `from` is the wetness [film, pool] when the
// record was written, `at` the session time of that moment (ms). A record from an old save reads as settled.

/** @typedef {{ level: number, puddles: number, soak: number, dry: number, fall: boolean, shelter: boolean, from: [number, number], at: number }} Rain */

export const RAIN_DEFAULTS = Object.freeze({ level: 0, puddles: 0.5, soak: 8, dry: 30, fall: true, shelter: true });
/** standing water fills and drains this much slower than the surface film */
export const POOL_FILL = 2;
export const POOL_DRY = 3;

/** @param {any} v @param {number} lo @param {number} hi @param {number} fallback */
function num(v, lo, hi, fallback) {
	return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;
}

/** A received, loaded or edited record, clamped; null for anything that is not one. @param {any} v @returns {Rain | null} */
export function rainOf(v) {
	if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
	const d = RAIN_DEFAULTS;
	const from = Array.isArray(v.from) ? v.from : [];
	const level = num(v.level, 0, 1, d.level);
	const puddles = num(v.puddles, 0, 1, d.puddles);
	return {
		level,
		puddles,
		soak: num(v.soak, 0, 600, d.soak),
		dry: num(v.dry, 0, 3600, d.dry),
		fall: v.fall !== false,
		shelter: v.shelter !== false,
		from: [num(from[0], 0, 1, level), num(from[1], 0, 1, level * puddles)],
		at: num(v.at, 0, 1e15, 0)
	};
}

/** From a to b, exactly there after `seconds` (fast first, as a surface soaks and dries).
 * @param {number} a @param {number} b @param {number} dt @param {number} seconds */
export function approach(a, b, dt, seconds) {
	if (!(seconds > 0) || dt >= seconds) return b;
	if (dt <= 0) return a;
	const end = Math.exp(-3);
	return b + ((a - b) * (Math.exp((-3 * dt) / seconds) - end)) / (1 - end);
}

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

/** An object's own wetness (`userData.wet`), clamped: how wet it always is, and whether rain and zones reach it. null for
 * the default (dry until it rains), which is never stored. @param {any} v @returns {{ amount: number, rain: boolean } | null} */
export function wetOf(v) {
	if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
	const amount = num(v.amount, 0, 1, 0);
	const rain = v.rain !== false;
	return amount === 0 && rain ? null : { amount, rain };
}
