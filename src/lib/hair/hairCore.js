// A HAIR LOOK AS DATA (`userData.hair`): the clamps, the presets and the numbers the shader gets. Pure, lazy (never import it
// from code a page boots with). The record sits on an object and covers every mesh inside it; the nearest record up
// the tree wins. It is saved, sent and undone like `userData.wet`, and every read goes through hairOf, so what a peer or a
// file says is clamped before anything uses it. Colour stays the material's own.

/** @typedef {{ shine: number, spread: number, shift: number, tint: string | null, strands: number, variation: number,
 *   soft: number, clump: number, along: 'down' | 'u' | 'v' }} Hair */

export const HAIR_ALONG = Object.freeze(['down', 'u', 'v']);
/** shine = strength of both highlights | spread = how wide they are | shift = how far apart | tint = the second one's
 * colour (null = the hair's own) | strands = how many across | variation = how different they are | soft = light coming
 * through and round | clump = how much water draws it into locks | along = which way it grows @type {Readonly<Hair>} */
export const HAIR_DEFAULTS = Object.freeze({ shine: 0.5, spread: 0.35, shift: 0.5, tint: null, strands: 240, variation: 0.5, soft: 0.5, clump: 1, along: 'down' });

/** @type {ReadonlyArray<{ value: string, label: string, hair: Hair }>} */
export const HAIR_PRESETS = Object.freeze([
	{ value: 'natural', label: 'Natural', hair: { ...HAIR_DEFAULTS } },
	{ value: 'silky', label: 'Silky', hair: { ...HAIR_DEFAULTS, shine: 0.85, spread: 0.18, strands: 320, variation: 0.3 } },
	{ value: 'coarse', label: 'Coarse', hair: { ...HAIR_DEFAULTS, shine: 0.3, spread: 0.6, strands: 140, variation: 0.85 } },
	{ value: 'fine', label: 'Fine and soft', hair: { ...HAIR_DEFAULTS, shine: 0.35, spread: 0.5, strands: 420, variation: 0.4, soft: 0.9 } },
	{ value: 'doll', label: 'Doll', hair: { ...HAIR_DEFAULTS, shine: 1, spread: 0.1, shift: 0.2, strands: 180, variation: 0.15, soft: 0.15 } }
]);

/** @param {any} v @param {number} lo @param {number} hi @param {number} fallback */
const num = (v, lo, hi, fallback) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

/** A stored, received or edited record, clamped; null for anything that is not one (= no hair look). @param {any} v @returns {Hair | null} */
export function hairOf(v) {
	if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
	const d = HAIR_DEFAULTS;
	return {
		shine: num(v.shine, 0, 1, d.shine),
		spread: num(v.spread, 0, 1, d.spread),
		shift: num(v.shift, 0, 1, d.shift),
		tint: typeof v.tint === 'string' && /^#[0-9a-f]{6}$/i.test(v.tint) ? v.tint.toLowerCase() : null,
		strands: Math.round(num(v.strands, 8, 2000, d.strands)),
		variation: num(v.variation, 0, 1, d.variation),
		soft: num(v.soft, 0, 1, d.soft),
		clump: num(v.clump, 0, 1, d.clump),
		along: HAIR_ALONG.includes(v.along) ? v.along : d.along
	};
}

/** @param {string} value @returns {Hair | null} */
export const hairPreset = (value) => {
	const p = HAIR_PRESETS.find((x) => x.value === value);
	return p ? { ...p.hair } : null;
};

/** the preset a record is, whatever way it grows; '' for one tuned by hand, 'none' without one @param {any} raw */
export function hairPresetOf(raw) {
	const h = hairOf(raw);
	if (!h) return 'none';
	const same = (/** @type {any} */ p) => Object.keys(HAIR_DEFAULTS).every((k) => k === 'along' || p[k] === /** @type {any} */ (h)[k]);
	return HAIR_PRESETS.find((p) => same(p.hair))?.value ?? '';
}

/** the shader's numbers: [strength, lobe width, shift, strands] and [variation, soft, clump, along 0 down 1 u 2 v]
 * @param {Hair} h @returns {{ a: number[], b: number[] }} */
export function hairNumbers(h) {
	return {
		a: [h.shine * h.shine * 4, 0.05 + 0.3 * h.spread * h.spread + 0.08 * h.spread, 0.02 + 0.08 * h.shift, h.strands],
		b: [h.variation, h.soft, h.clump, HAIR_ALONG.indexOf(h.along)]
	};
}
