// A HAIR LOOK AS DATA (`userData.hair`): the clamps, the presets and the numbers the shader gets. Pure, lazy (never import it
// from code a page boots with). The record sits on an object and covers every mesh inside it; the nearest record up
// the tree wins. It is saved, sent and undone like `userData.wet`, and every read goes through hairOf, so what a peer or a
// file says is clamped before anything uses it. Colour stays the material's own.

/** @typedef {{ shine: number, spread: number, shift: number, tint: string | null, strands: number, variation: number,
 *   soft: number, clump: number, along: 'down' | 'u' | 'v', length: number, density: number, curl: number, hold: number,
 *   volume: number, cover: number, color: string | null, comb: 'down' | 'back' | 'parted', collide: 'off' | 'body' | 'chosen', things: string[], sway: number, over: number, soaked: number, spring: number, map: string | null }} Hair */

export const HAIR_ALONG = Object.freeze(['down', 'u', 'v']);
export const HAIR_COMB = Object.freeze(['down', 'back', 'parted']);
/** what long hair lies on besides its own head: nothing, the body under it, or that and the things chosen for it (their ids, so many at most) */
export const HAIR_COLLIDE = Object.freeze(['off', 'body', 'chosen']);
export const THINGS_MOST = 4;
/** colours by hand, as text (hairMap.js reads it): so many letters at most */
export const MAP_MOST = 30000;
/** shine = strength of both highlights | spread = how wide they are | shift = how far apart | tint = the second one's
 * colour (null = the hair's own) | strands = how many across | variation = how different they are | soft = light coming
 * through and round | clump = how much water draws it into locks | along = which way it grows.
 * The rest is real strands: length = how long, in heights of the object (0 = none, only the look) | density | curl | hold = how
 * stiffly it keeps its shape | volume | cover = how far down the object it grows |
 * color = the hair's (null = the object's own) | comb | collide = what it lies on, things = the ids of those chosen |
 * sway = how it moves in the wind: calm .. wild | over = how much of it the wind lays over the face and the head (windOf in strandsCore.js) |
 * soaked = when it is wet: tidy .. soaked through | spring = how much curls bounce when the head stops | map = colours by hand, by place and root to tip (hairMap.js), null = none @type {Readonly<Hair>} */
export const HAIR_DEFAULTS = Object.freeze({ shine: 0.5, spread: 0.35, shift: 0.5, tint: null, strands: 240, variation: 0.5, soft: 0.5, clump: 1, along: 'down', length: 0, density: 0.5, curl: 0, hold: 0.25, volume: 0.4, cover: 0.55, color: null, comb: 'down', collide: 'body', things: /** @type {string[]} */ ([]), sway: 0.5, over: 0.5, soaked: 0.5, spring: 0.5, map: null });
const STRANDS = /** @type {const} */ (['length', 'density', 'curl', 'hold', 'volume', 'cover', 'comb']);

/** strands on an object nobody gave a hair colour: skin and hair are rarely the same */
export const HAIR_BROWN = '#4a2c17';

/** hair shorter than this has no locks beside the face: coloured there it is a light cap, so that part is not offered */
export const FACE_LOCKS = 0.6;

/** @type {ReadonlyArray<{ value: string, label: string, hair: Partial<Hair> }>} */
export const HAIR_STYLES = Object.freeze([
	{ value: 'none', label: 'None', hair: { length: 0 } },
	{ value: 'short', label: 'Short', hair: { length: 0.25, density: 0.7, curl: 0, hold: 0.6, volume: 0.35, cover: 0.5, comb: 'back' } },
	{ value: 'bob', label: 'Bob', hair: { length: 1.1, density: 0.7, curl: 0.05, hold: 0.14, volume: 0.28, cover: 0.55, comb: 'parted' } },
	{ value: 'long', label: 'Long', hair: { length: 2, density: 0.75, curl: 0.22, hold: 0.12, volume: 0.35, cover: 0.55, comb: 'parted' } },
	{ value: 'curly', label: 'Curly', hair: { length: 1.35, density: 0.75, curl: 0.75, hold: 0.35, volume: 0.9, cover: 0.55, comb: 'parted' } },
	{ value: 'spiky', label: 'Spiky', hair: { length: 0.36, density: 0.7, curl: 0, hold: 1, volume: 0.15, cover: 0.5, comb: 'back' } }
]);

/** @type {ReadonlyArray<{ value: string, label: string, hair: Hair }>} */
export const HAIR_PRESETS = Object.freeze([
	{ value: 'natural', label: 'Natural', hair: { ...HAIR_DEFAULTS } },
	{ value: 'silky', label: 'Silky', hair: { ...HAIR_DEFAULTS, shine: 0.85, spread: 0.18, strands: 320, variation: 0.3 } },
	// dark hair keeps its own colour: at the natural shine the two highlights lie over it like a pale veil
	{ value: 'deep', label: 'Deep colour', hair: { ...HAIR_DEFAULTS, shine: 0.3 } },
	{ value: 'coarse', label: 'Coarse', hair: { ...HAIR_DEFAULTS, shine: 0.3, spread: 0.6, strands: 140, variation: 0.85 } },
	{ value: 'fine', label: 'Fine and soft', hair: { ...HAIR_DEFAULTS, shine: 0.35, spread: 0.5, strands: 420, variation: 0.4, soft: 0.9 } },
	{ value: 'doll', label: 'Doll', hair: { ...HAIR_DEFAULTS, shine: 1, spread: 0.1, shift: 0.2, strands: 180, variation: 0.15, soft: 0.15 } }
]);

/** @param {any} v @param {number} lo @param {number} hi @param {number} fallback */
const num = (v, lo, hi, fallback) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);

/** @param {any} v @returns {string | null} */
const hex = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null);

/** @param {any} v @returns {string | null} */
const mapText = (v) => (typeof v === 'string' && v.length <= MAP_MOST && /^h[12]\.[\w+/=]+$/.test(v) ? v : null);

/** @param {any} v @returns {string[]} */
const ids = (v) => (Array.isArray(v) ? [...new Set(v.slice(0, 32).filter((x) => typeof x === 'string' && /^[\w-]{1,64}$/.test(x)))].slice(0, THINGS_MOST) : []);

/** A stored, received or edited record, clamped; null for anything that is not one (= no hair look). @param {any} v @returns {Hair | null} */
export function hairOf(v) {
	if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
	const d = HAIR_DEFAULTS;
	return {
		shine: num(v.shine, 0, 1, d.shine),
		spread: num(v.spread, 0, 1, d.spread),
		shift: num(v.shift, 0, 1, d.shift),
		tint: hex(v.tint),
		color: hex(v.color),
		strands: Math.round(num(v.strands, 8, 2000, d.strands)),
		variation: num(v.variation, 0, 1, d.variation),
		soft: num(v.soft, 0, 1, d.soft),
		clump: num(v.clump, 0, 1, d.clump),
		along: HAIR_ALONG.includes(v.along) ? v.along : d.along,
		length: num(v.length, 0, 4, d.length),
		density: num(v.density, 0, 1, d.density),
		curl: num(v.curl, 0, 1, d.curl),
		hold: num(v.hold, 0, 1, d.hold),
		volume: num(v.volume, 0, 1, d.volume),
		cover: num(v.cover, 0.05, 1, d.cover),
		comb: HAIR_COMB.includes(v.comb) ? v.comb : d.comb,
		collide: HAIR_COLLIDE.includes(v.collide) ? v.collide : d.collide,
		things: ids(v.things),
		sway: num(v.sway, 0, 1, d.sway),
		over: num(v.over, 0, 1, d.over),
		soaked: num(v.soaked, 0, 1, d.soaked),
		map: mapText(v.map),
		spring: num(v.spring, 0, 1, d.spring)
	};
}

/** @param {string} value @returns {Hair | null} */
export const hairPreset = (value) => {
	const p = HAIR_PRESETS.find((x) => x.value === value);
	return p ? { ...p.hair } : null;
};

/** the strand style a record has; '' for one tuned by hand @param {any} raw */
export function hairStyleOf(raw) {
	const h = /** @type {any} */ (hairOf(raw));
	if (!h?.length) return 'none';
	return HAIR_STYLES.find((s) => STRANDS.every((k) => /** @type {any} */ (s.hair)[k] === h[k]))?.value ?? '';
}

/** the style in words, for one tuned by hand too: which style it is nearest to @param {any} raw @returns {string} */
export function hairStyleWords(raw) {
	const known = hairStyleOf(raw);
	if (known) return known;
	const h = /** @type {any} */ (hairOf(raw));
	const far = (/** @type {any} */ s) => STRANDS.reduce((sum, k) => sum + (typeof h[k] === 'number' ? Math.abs((s[k] ?? HAIR_DEFAULTS[k]) - h[k]) : (s[k] ?? HAIR_DEFAULTS[k]) === h[k] ? 0 : 0.5), 0);
	const near = HAIR_STYLES.filter((s) => s.value !== 'none').reduce((a, b) => (far(b.hair) < far(a.hair) ? b : a));
	return 'custom (' + near.value + ', tuned)';
}

/** the preset a record is, whatever way it grows and however long it is; '' for one tuned by hand, 'none' without one @param {any} raw */
export function hairPresetOf(raw) {
	const h = hairOf(raw);
	if (!h) return 'none';
	const same = (/** @type {any} */ p) => Object.keys(HAIR_DEFAULTS).every((k) => k === 'along' || k === 'color' || ['collide', 'things', 'sway', 'over', 'soaked', 'spring', 'map'].includes(k) || STRANDS.includes(/** @type {any} */ (k)) || p[k] === /** @type {any} */ (h)[k]);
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

/** What this screen does with an object's long hair, in words. Every screen decides for itself (hairRuntime.js); '' = nothing to say.
 * @param {{ asked: number, most: number, grows: string[], cannot: string[] }} here @param {string} uuid */
export function strandsLine({ asked, most, grows, cannot }, uuid) {
	if (!asked) return '';
	if (grows.includes(uuid)) return asked > most ? 'This one grows strands; ' + most + ' of ' + asked + ' heads with long hair do on this device' : '';
	if (cannot.includes(uuid)) return 'No strands can grow on this shape, this one shows the painted look';
	if (!most) return 'No strands on this device, this one shows the painted look';
	return 'Strands on ' + most + ' heads at most on this device, this one shows the painted look';
}
