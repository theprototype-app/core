// The storm's named styles and what a person or the AI asked for. Lazy (vite.config.ts scene-effects): Play reads a
// saved storm through stormOf alone, so these stay out of its boot.
import { stormOf } from './stormState.js';

/** @typedef {import('./stormState.js').Storm} Storm */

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
