// The scene wind's normalizer, apart from windCore: every page holds this leaf, the wind itself loads with a scene that has some.
export const MAX_WIND = 40;

/** @param {any} v @param {number} d @param {number} lo @param {number} hi */
export const num = (v, d, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/**
 * The one normalizer (wire, save, undo, tool): known keys only, finite and in range.
 * @param {any} raw @returns {import('./windCore.js').Wind | null} null = still air
 */
export function windOf(raw) {
	if (!raw || typeof raw !== 'object') return null;
	const strength = num(raw.strength, 0, 0, MAX_WIND);
	if (!strength) return null;
	const deg = num(raw.direction, 0, -1e6, 1e6);
	const direction = deg >= -180 && deg <= 180 ? deg : ((((deg + 180) % 360) + 360) % 360) - 180;
	return { direction, strength, gust: num(raw.gust, 0.5, 0, 1) };
}
