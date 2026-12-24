// FUR AND GRASS AS DATA (`userData.fur`): the clamps, the presets and the ONE table of what each device draws. Pure, lazy (never
// import it from code a page boots with). The record sits on an object and covers every mesh inside it; the nearest
// record up the tree wins. Saved, sent and undone like `userData.hair`; every read goes through furOf, so what a peer or
// a file says is clamped first. Colour is the mesh's own (material, picture, vertex colours) unless the record has one.
//
// Where it grows and which way can be painted into the mesh: a vertex attribute `_fur` (x, y, z = the way it lies in
// the mesh's own space, w = length 0..1 of the record's). Without one it is the same length everywhere, combed by `comb`.

/** @typedef {{ kind: 'fur' | 'grass', length: number, density: number, lie: number, clump: number, messy: number,
 *   variation: number, shine: number, sway: number, comb: 'back' | 'down' | 'up' | 'out', color: string | null, tip: string | null, rule?: 'animal', areas?: Record<string, number> }} Fur
 * rule = lengths and directions worked out from the skeleton (coatRule.js), where the mesh has no painted ones | areas = how long each part of the body is, 1 = as the rule says */

import { AREAS, pieces, usual } from './coatRule.js';

export const FUR_KINDS = Object.freeze(['fur', 'grass']);
export const FUR_COMB = Object.freeze(['back', 'down', 'up', 'out']);
/** length = of the object's longest side; of grass: metres | density | lie = 0 stands up, 1 lies flat | clump = how much it draws into tufts | messy |
 * variation = how different the hairs are | shine | sway = how much wind and motion move it | comb | color, tip = null for
 * the mesh's own @type {Readonly<Fur>} */
export const FUR_DEFAULTS = Object.freeze({ kind: 'fur', length: 0.05, density: 0.6, lie: 0.6, clump: 0.6, messy: 0.35, variation: 0.6, shine: 0.35, sway: 0.5, comb: 'back', color: null, tip: null });

/** @type {ReadonlyArray<{ value: string, label: string, fur: Fur }>} */
export const FUR_PRESETS = Object.freeze([
	{ value: 'short', label: 'Short coat', fur: { ...FUR_DEFAULTS, length: 0.018, density: 0.8, lie: 0.75, clump: 0.2, messy: 0.15, shine: 0.5 } },
	{ value: 'fox', label: 'Thick fur', fur: { ...FUR_DEFAULTS } },
	{ value: 'long', label: 'Long and shaggy', fur: { ...FUR_DEFAULTS, length: 0.13, density: 0.6, lie: 0.7, clump: 0.75, messy: 0.5, comb: 'down' } },
	{ value: 'plush', label: 'Plush toy', fur: { ...FUR_DEFAULTS, length: 0.03, density: 0.9, lie: 0.15, clump: 0.25, messy: 0.55, shine: 0.12, comb: 'out' } },
	{ value: 'rug', label: 'Rug', fur: { ...FUR_DEFAULTS, length: 0.035, density: 0.7, lie: 0.35, clump: 0.6, messy: 0.7, shine: 0.15, sway: 0.1, comb: 'out' } },
	{ value: 'lawn', label: 'Lawn', fur: { ...FUR_DEFAULTS, kind: 'grass', length: 0.07, density: 0.7, lie: 0.3, clump: 0.15, messy: 0.5, shine: 0.15, comb: 'up', color: '#3d5a22', tip: '#8a9c4c' } },
	{ value: 'meadow', label: 'Tall grass', fur: { ...FUR_DEFAULTS, kind: 'grass', length: 0.4, density: 0.7, lie: 0.35, clump: 0.4, messy: 0.8, shine: 0.2, sway: 0.9, comb: 'up', color: '#46562a', tip: '#a89d5e' } }
]);

/** @typedef {{ strands: number, blades: number, links: number, shells: number, coats: number, parts: number, full: number, layered: number, shadow: boolean, fringe: number, fine: number, least: number }} Level */
/** WHAT EACH LEVEL DRAWS. blades = of grass, on one ground | strands, links = ribbons on one coat and corners along each | shells = undercoat layers |
 * coats = how many animals grow one (the rest are painted) | parts = how many meshes in all | full = how many of them get all their strands; more share | layered = triangles the undercoat of all of them may draw; one past it has hairs alone | fringe = up to how many animals each have a soft edge (furFringe.js) | fine = so many times as many hairs, each that much thinner, for as few animals with a coat by body part. `off` = the painted coat alone. Measured in the fur study.
 * least = pixels a hair has to be long, or the coat is not drawn and the painted one does; from one and a half times that on it gets shorter and
 * thinner. A strong phone pays 8 to 14 ms of a frame for nine undercoat layers and the hairs, and still 8 to 10 for 16,000 hairs without
 * layers. Three layers still look like nine; with none the skin shows.
 * @type {Readonly<Record<'off' | 'simple' | 'low' | 'mid' | 'high', Level>>} */
export const FUR_LEVELS = Object.freeze({
	off: { strands: 0, blades: 0, links: 0, shells: 0, coats: 0, parts: 0, full: 1, layered: 0, shadow: false, fringe: 0, fine: 1, least: 0 },
	simple: { strands: 10000, blades: 20000, links: 2, shells: 0, coats: 1, parts: 8, full: 1, layered: 0, shadow: false, fringe: 0, fine: 1, least: 30 },
	low: { strands: 20000, blades: 60000, links: 2, shells: 3, coats: 2, parts: 16, full: 1, layered: 1.5e6, shadow: false, fringe: 0, fine: 1, least: 16 },
	mid: { strands: 80000, blades: 300000, links: 3, shells: 13, coats: 8, parts: 64, full: 8, layered: 6e6, shadow: true, fringe: 2, fine: 2.5, least: 0 },
	high: { strands: 160000, blades: 500000, links: 4, shells: 18, coats: 8, parts: 64, full: 4, layered: 9e6, shadow: true, fringe: 2, fine: 2.5, least: 0 }
});
/** WHERE EACH DEVICE STARTS. pc: mid, timed on a fast desktop card with one animal (1.2 to 1.6 ms a frame, 0.8 without fur)
 * and with eight (5.8, 3.4 without). A weaker one is not timed: furGovernor steps it down. */
export const FUR_START = Object.freeze({ pc: 'mid', phone: 'low', phoneSimple: 'simple', quest: 'off' });
const ORDER = /** @type {const} */ (['off', 'simple', 'low', 'mid', 'high']);

/** The level a device starts on. `gpu` = the renderer's own name; a phone nobody measured is a simple one.
 * @param {'pc' | 'phone' | 'quest'} tier @param {string} gpu @returns {keyof typeof FUR_LEVELS} */
export function furStart(tier, gpu) {
	if (tier !== 'phone') return /** @type {any} */ (FUR_START[tier]);
	const adreno = /adreno[^0-9]*(\d{3})/i.exec(gpu);
	const strong = (adreno && +adreno[1] >= 800) || /apple (gpu|a1[7-9]|m\d)/i.test(gpu);
	return /** @type {any} */ (strong ? FUR_START.phone : FUR_START.phoneSimple);
}

/** Drops a level when frames stay slow, never comes back up by itself (a coat that comes and goes is worse than a plain one).
 * @param {keyof typeof FUR_LEVELS} start @param {number} [slow] ms */
export function furGovernor(start, slow = start === 'mid' || start === 'high' ? 24 : 30) {
	let level = start;
	let mean = 0;
	let bad = 0;
	let stuck = 0;
	return {
		get level() {
			return level;
		},
		/** @param {number} ms since the frame before @returns {boolean} it dropped */
		frame(ms) {
			// one long frame is a hidden tab or a loading hitch and says nothing about fur; several in a row do
			stuck = ms > 250 ? stuck + 1 : 0;
			if (!(ms > 0) || (ms > 250 && stuck < 4)) return false;
			ms = Math.min(ms, 1250); // a second a frame: down a level every two or three, not every ten
			mean = mean ? mean + (ms - mean) * 0.05 : ms;
			bad = mean > slow ? bad + ms : 0;
			if (bad < 2500 || level === 'off') return false;
			level = ORDER[ORDER.indexOf(level) - 1];
			mean = bad = 0;
			return true;
		}
	};
}

/** @param {any} v @param {number} lo @param {number} hi @param {number} fallback */
const num = (v, lo, hi, fallback) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
/** @param {any} v @returns {string | null} */
const hex = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null);

/** @param {any} v @returns {{ rule?: 'animal', areas?: Record<string, number> }} */
function ruleOf(v) {
	if (v.rule !== 'animal' || v.kind === 'grass') return {};
	const list = AREAS.flatMap((k) => (typeof v.areas?.[k] === 'number' && Number.isFinite(v.areas[k]) && v.areas[k] !== usual(k) ? [[k, Math.min(2, Math.max(0, v.areas[k]))]] : []));
	return { rule: 'animal', ...(list.length ? { areas: Object.fromEntries(list) } : {}) };
}

/** A stored, received or edited record, clamped; null for anything that is not one. @param {any} v @returns {Fur | null} */
export function furOf(v) {
	if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
	const d = FUR_DEFAULTS;
	return {
		kind: FUR_KINDS.includes(v.kind) ? v.kind : d.kind,
		length: num(v.length, 0.002, v.kind === 'grass' ? 2 : 0.5, d.length),
		density: num(v.density, 0, 1, d.density),
		lie: num(v.lie, 0, 1, d.lie),
		clump: num(v.clump, 0, 1, d.clump),
		messy: num(v.messy, 0, 1, d.messy),
		variation: num(v.variation, 0, 1, d.variation),
		shine: num(v.shine, 0, 1, d.shine),
		sway: num(v.sway, 0, 1, d.sway),
		comb: FUR_COMB.includes(v.comb) ? v.comb : d.comb,
		color: hex(v.color),
		tip: hex(v.tip),
		...ruleOf(v)
	};
}

/** the preset a record is; '' for one tuned by hand, 'none' without one @param {any} raw */
export function furPresetOf(raw) {
	const f = /** @type {any} */ (furOf(raw));
	if (!f) return 'none';
	return FUR_PRESETS.find((p) => Object.keys(FUR_DEFAULTS).every((k) => /** @type {any} */ (p.fur)[k] === f[k]))?.value ?? '';
}

/** The coat painted on the mesh, as a hair look (hair/hairCore.js): all there is where nothing grows, and the ground under what does.
 * @param {Fur} f */
export const paintedCoat = (f) => ({ shine: f.kind === 'grass' ? 0 : f.shine * 0.6, spread: 0.6, strands: Math.round(120 + 260 * f.density), variation: f.kind === 'grass' ? 0 : f.variation, soft: 0.6, clump: 1, along: 'down', length: 0, color: f.kind === 'grass' ? soil(f) : f.color });

/** the ground under grass, and all there is of it far away: between its blade and its tip @param {Fur} f */
function soil({ color, tip }) {
	if (!color) return null;
	const part = (/** @type {string} */ c, /** @type {number} */ i) => parseInt(c.slice(i, i + 2), 16);
	return '#' + [1, 3, 5].map((i) => Math.round((part(color, i) * 0.42 + part(tip ?? color, i) * 0.58)).toString(16).padStart(2, '0')).join('');
}

/** Where hair grows, painted into the mesh: four numbers for each of its points, or it is not one (a file can hold anything)
 * @param {any} g a geometry @returns {any} the attribute or null */
export const furPaint = (g) => (g?.attributes?._fur?.itemSize === 4 && g.attributes._fur.count === g.attributes.position?.count ? g.attributes._fur : null);

/** parts no animal has fur on, by their own or their material's name */
const BARE = /\b(eye|lid|lash|mouth|gum|tooth|teeth|fang|tongue|nose|nostril|claw|nail|hoof|hooves|horn|antler|beak|whisker)/i;
/** The corners of a mesh's triangles, exactly as many as it says: a file can hold a list of another shape, or share one long buffer between many.
 * @param {any} g @returns {ArrayLike<number> | null | undefined} null = none, its points are the corners; undefined = no list one can use */
export function cornersOf(g) {
	const i = g.index;
	if (!i) return null;
	if (i.itemSize !== 1 || i.isInterleavedBufferAttribute || !i.array) return undefined;
	const n = Math.min(i.count, i.array.length);
	return i.array.length === n ? i.array : i.array.subarray(0, n);
}
/** its biggest piece, measured once @type {WeakMap<any, number>} */
const biggest = new WeakMap();
/** @param {any} g */
function loose(g) {
	let s = biggest.get(g);
	if (s === undefined) biggest.set(g, (s = g.attributes.position.count > 300000 || (g.index && !(/** @type {any} */ (cornersOf(g))?.length <= 1800000)) ? Infinity : pieces(plain(g.attributes.position), cornersOf(g) ?? null).size.reduce((a, b) => Math.max(a, b), 0)));
	return s;
}
/** @param {any} a @returns {Float32Array} */
const plain = (a) => (a.isInterleavedBufferAttribute || a.normalized || !(a.array instanceof Float32Array) ? Float32Array.from({ length: a.count * 3 }, (_, i) => a.getComponent(Math.floor(i / 3), i % 3)) : a.array);

/** The parts of an animal without a coat: eyes, claws, a nose. One part has a painted coat: only painted parts have one. Else the ones
 * tiny next to the biggest. A part with a record of its own always has it.
 * @param {any} holder the object with the record @returns {Set<any>} */
export function bareParts(holder) {
	/** @type {[any, number][]} */
	const parts = [];
	let painted = false;
	const walk = (/** @type {any} */ o) => {
		if (o !== holder && (o.userData?.fur || o.userData?.hair)) return;
		o.updateWorldMatrix?.(o === holder, false); // from the top down, each once: asked mesh by mesh, a deep tree is walked again for every one
		const g = o.isMesh ? o.geometry : null;
		if (g?.attributes?.position) {
			if (furPaint(g)) painted = true;
			if (!g.boundingSphere) g.computeBoundingSphere();
			parts.push([o, (g.boundingSphere?.radius || 0) * o.matrixWorld.getMaxScaleOnAxis()]);
		}
		for (const c of o.children) walk(c);
	};
	walk(holder);
	const most = parts.reduce((m, p) => Math.max(m, p[1]), 0);
	// by rule: a part that is all small pieces (four paws of claws, whiskers) is bare too, however far apart they are
	if (!painted && furOf(holder.userData?.fur)?.rule) return new Set(parts.filter(([o]) => o !== holder && (BARE.test((o.name + ' ' + (o.material?.name ?? '')).replace(/([a-z])([A-Z])/g, '$1 $2')) || loose(o.geometry) * o.matrixWorld.getMaxScaleOnAxis() < most * 0.2)).map((p) => p[0]));
	return new Set(parts.filter(([o, r]) => o !== holder && (painted ? !furPaint(o.geometry) : r < most * 0.1)).map((p) => p[0]));
}
