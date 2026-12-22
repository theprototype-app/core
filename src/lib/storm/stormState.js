// THE SCENE'S STORM, the pure BOOT half (imports NOTHING): `environment.storm`, beside `lodBias` / `shadowLevel`.
// Absent = no storm, so a scene that never asked saves byte-identical. Strikes are never sent: every device works
// them out from these numbers and the session clock (stormCore.js, lazy), so a late joiner sees the same next one.
//
// stormOf is the ONE normalizer, at every boundary (wire, restore, save, undo, agent): a received storm is data.

export const STORM_COLOR = '#cfd8ff';
export const STORM_RATE_MAX = 20;

/** @typedef {{intensity: number, rate: number, near: number, far: number, bolts: number, thunder: number, clouds: number, color: string, seed: number}} Storm */

/** @param {any} raw @param {string} key @param {number} lo @param {number} hi @param {number} dflt */
const num = (raw, key, lo, hi, dflt) => {
	const v = Object.hasOwn(raw, key) ? raw[key] : dflt;
	return typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt;
};

/**
 * intensity 0..1 (0 = none), rate = strikes a minute, near / far = metres from the scene's middle, bolts = the share
 * drawn as a bolt (the rest light the clouds from inside), thunder and clouds 0..1.
 * @param {any} raw @returns {Storm | null}
 */
export function stormOf(raw) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const intensity = num(raw, 'intensity', 0, 1, 0);
	if (!intensity) return null;
	const near = num(raw, 'near', 20, 5000, 400);
	return {
		intensity,
		rate: num(raw, 'rate', 0.5, STORM_RATE_MAX, 6),
		near,
		far: Math.max(near, num(raw, 'far', 20, 5000, 2500)),
		bolts: num(raw, 'bolts', 0, 1, 0.6),
		thunder: num(raw, 'thunder', 0, 1, 0.8),
		clouds: num(raw, 'clouds', 0, 1, 0.7),
		color: typeof raw.color === 'string' && Object.hasOwn(raw, 'color') && /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color : STORM_COLOR,
		seed: Number.isInteger(raw.seed) && Math.abs(raw.seed) <= 0x7fffffff && Object.hasOwn(raw, 'seed') ? raw.seed : 1
	};
}
