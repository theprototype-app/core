// The named winds, apart from windCore: the Play page runs the wind and never needs these.
/** @typedef {import('./windCore.js').Wind} Wind */

/** the named winds (the Wind section's chips, the AI's `wind`) @type {Readonly<Record<string, Wind | null>>} */
export const WIND_PRESETS = Object.freeze({
	still: null,
	breeze: { direction: 0, strength: 3, gust: 0.4 },
	windy: { direction: 0, strength: 8, gust: 0.5 },
	strong: { direction: 0, strength: 14, gust: 0.6 },
	storm: { direction: 0, strength: 24, gust: 0.8 }
});
/** the preset whose strength and gusts a wind has, or null @param {Wind | null} wind */
export function windPresetOf(wind) {
	for (const [k, p] of Object.entries(WIND_PRESETS)) if (p ? wind?.strength === p.strength && wind.gust === p.gust : !wind) return k;
	return null;
}
