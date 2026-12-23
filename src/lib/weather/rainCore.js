// THE SCENE'S RAIN AS DATA: the clamps (pure, in the boot chunk because every received record passes them: keep it
// small; how it soaks and dries is rainMath.js, lazy).
//
// `environment.rain` is scene data like the sky: saved, sent to late joiners, undone, newest wins. Nothing about
// wetness is sent per frame: how wet the ground is NOW is a closed form of the record and the session clock, so
// every person computes the same number, one who joins mid-shower too. `from` is the wetness [film, pool] when the
// record was written, `at` the session time of that moment (ms). A record from an old save reads as settled.

/** @typedef {{ level: number, puddles: number, soak: number, dry: number, fall: boolean, shelter: boolean, from: [number, number], at: number }} Rain */

export const RAIN_DEFAULTS = Object.freeze({ level: 0, puddles: 0.5, soak: 8, dry: 30, fall: true, shelter: true });
/** @param {any} v @param {number} lo @param {number} hi @param {number} fallback */
export function num(v, lo, hi, fallback) {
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

/** An object's own wetness (`userData.wet`), clamped: how wet it always is, and whether rain and zones reach it. null for
 * the default (dry until it rains), which is never stored. @param {any} v @returns {{ amount: number, rain: boolean } | null} */
export function wetOf(v) {
	if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
	const amount = num(v.amount, 0, 1, 0);
	const rain = v.rain !== false;
	return amount === 0 && rain ? null : { amount, rain };
}
