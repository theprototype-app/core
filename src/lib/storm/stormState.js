// THE SCENE'S STORM, the pure BOOT half (imports NOTHING): `environment.storm`, beside `lodBias` / `shadowLevel`.
// Absent = no storm, so a scene that never asked saves byte-identical. Strikes are never sent: every device works
// them out from these numbers and the session clock (stormCore.js, lazy), so a late joiner sees the same next one.
//
// stormOf is the ONE normalizer, at every boundary (wire, restore, save, undo, agent): a received storm is data.

export const STORM_COLOR = '#cfd8ff';
export const STORM_RATE_MAX = 20;

/** @typedef {{intensity: number, rate: number, near: number, far: number, bolts: number, thunder: number, clouds: number, color: string, seed: number}} Storm */

/** [lowest, highest, when absent], in save order @type {[string, number, number, number][]} */
const FIELDS = [
	['intensity', 0, 1, 0],
	['rate', 0.5, STORM_RATE_MAX, 6],
	['near', 20, 5000, 400],
	['far', 20, 5000, 2500],
	['bolts', 0, 1, 0.6],
	['thunder', 0, 1, 0.8],
	['clouds', 0, 1, 0.7]
];

/**
 * intensity 0..1 (0 = none), rate = strikes a minute, near / far = metres from the scene's middle, bolts = the share
 * drawn as a bolt (the rest light the clouds from inside), thunder and clouds 0..1.
 * Own fields only; anything that is not a finite number takes the default (so a string or a list has no intensity = null).
 * @param {any} raw @returns {Storm | null}
 */
export function stormOf(raw) {
	/** @param {string} k */
	const own = (k) => (Object.hasOwn(raw ?? 0, k) ? raw[k] : undefined);
	/** @type {any} */
	const out = {};
	for (const [k, lo, hi, dflt] of FIELDS) out[k] = Number.isFinite(own(k)) ? Math.min(hi, Math.max(lo, own(k))) : dflt;
	if (!out.intensity) return null;
	out.far = Math.max(out.near, out.far);
	const color = own('color');
	out.color = typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : STORM_COLOR;
	const seed = own('seed');
	out.seed = Number.isInteger(seed) && Math.abs(seed) <= 0x7fffffff ? seed : 1;
	return out;
}

const base = { bolts: 0.6, thunder: 0.8, clouds: 0.7, color: '#cfd8ff', seed: 1 };
/** @type {Record<string, Storm>} */
export const STORM_PRESETS = Object.freeze({
	distant: { ...base, intensity: 0.4, rate: 5, near: 2500, far: 5000, bolts: 0.35, thunder: 0.5, clouds: 0.5 },
	rolling: { ...base, intensity: 0.7, rate: 7, near: 700, far: 3000 },
	violent: { ...base, intensity: 1, rate: 14, near: 150, far: 1600, bolts: 0.75, thunder: 1, clouds: 0.9 }
});

/** What a person or the AI asked for: a preset name, 'off' / null, or fields (over a `preset`).
 * @param {any} ask @returns {Storm | null | undefined} undefined = not understood */
export function stormFrom(ask) {
	if (ask === null || ask === 'off') return null;
	if (typeof ask === 'string') return Object.hasOwn(STORM_PRESETS, ask) ? { ...STORM_PRESETS[ask] } : undefined;
	if (!ask || typeof ask !== 'object' || Array.isArray(ask)) return undefined;
	const { preset, ...fields } = ask;
	const under = preset === undefined ? STORM_PRESETS.rolling : Object.hasOwn(STORM_PRESETS, preset) ? STORM_PRESETS[preset] : undefined;
	return under && stormOf({ ...under, ...fields });
}
