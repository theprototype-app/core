// THE HAIR MAP: colour by hand, for each place on the scalp and each step from root to tip. It is one short string in the
// hair record (`userData.hair.map`), so it is saved, sent, undone and copied with it, and a file without one looks as it did.
// Every device draws from it (hairMapShader.js). Pure, and lazy: loaded where a head has a map or somebody colours one.
//
// A PLACE is the way out from the middle of the head, laid flat round the crown: the middle of the square is straight up, its
// rim is far down the neck, +x is the figure's left, +z its face. No seam in the hair, the other side is the mirrored place,
// and no texture coordinates are needed. It belongs to the scalp, not to a hair: another cut keeps its colours.
import { Deflate, inflateSync } from 'fflate';
import { MAP_MOST } from './hairCore.js';

/** places across the square, and steps along a hair */
export const PLACES = 48;
export const STEPS = 8;
/** how far down the square's rim is, from straight up */
export const RIM = 0.8 * Math.PI;
/** the colour itself (all hair of a place), the thin tresses that take another one, only what lies under the rest, and whole locks picked one by one */
export const LAYERS = Object.freeze(['hand', 'lights', 'inner', 'strand']);
/** how wide a tress of `lights` is, one for the whole head */
export const WIDTHS = Object.freeze(['fine', 'medium', 'wide']);
const LAYER = PLACES * PLACES * STEPS;
/** 'h1.' = the first layer alone, as it was before there were more; 'h2.' says which ones it has */
const [HEAD, HEAD2] = ['h1.', 'h2.'];
/** bits of a colour and of how much of it there is: 8 keep it as it was picked (with 5 a pale blond came out greenish khaki, 7 degrees off), 7 are one step of 255 off.
 * A head of fine scribble gets fewer, or it had no room */
const DEPTHS = [[8, 4], [7, 4], [6, 4], [5, 4], [4, 3], [3, 2], [2, 1]];
/** letters a map in full colour may have: it is sent again and again while somebody paints */
const FULL = 12000;
/** ... and scribble on every layer fewer places too: null here would be a head without its colours */
const ROOM = [...DEPTHS.map((d) => [...d, 1]), [3, 2, 2], [2, 1, 2], [2, 1, 3]];

/** @typedef {{ at: number, wide: number, rgba: Uint8Array }} HairMap at = how far down the middle of the head is, in heights of the object;
 * rgba = for each of LAYERS, STEPS squares one after the other, a = how much of the hair's own colour it hides; in `lights` how many of the tresses take it.
 * wide = of WIDTHS */
/** @typedef {{ colour?: string, colours?: string[], strength?: number, erase?: boolean, turn?: number, layer?: string }} Paint one colour, or 2 to 3 from root to tip,
 * the middle of the change at `turn` of the way (0.5); erase takes it off every layer */

const clamp = (/** @type {number} */ x, lo = 0, hi = 1) => (x > lo ? (x < hi ? x : hi) : lo); // (NaN is lo)
const smooth = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ x) => ((x = clamp((x - a) / (b - a))), x * x * (3 - 2 * x));

/** @returns {HairMap} */
export const emptyMap = (at = 0.5) => ({ at: clamp(at, 0.05, 0.5), wide: 1, rgba: new Uint8Array(LAYER * LAYERS.length * 4) });

/** the place of a way out from the middle of the head, 0..1 each @param {number} x @param {number} y up @param {number} z @returns {[number, number]} */
export function placeAt(x, y, z) {
	const flat = Math.hypot(x, z), r = clamp(Math.atan2(flat, y) / RIM) / 2;
	return flat > 1e-9 ? [0.5 + (r * x) / flat, 0.5 + (r * z) / flat] : [0.5, 0.5];
}
/** ... and back @param {number} u @param {number} v @returns {[number, number, number]} */
export function wayTo(u, v) {
	const x = u - 0.5, z = v - 0.5, r = Math.hypot(x, z), down = Math.min(1, r * 2) * RIM;
	return r > 1e-9 ? [(Math.sin(down) * x) / r, Math.cos(down), (Math.sin(down) * z) / r] : [0, 1, 0];
}

/** the places inside the rim, and the way out of each @type {{ i: number, way: [number, number, number] }[]} */
export const cells = [];
for (let j = 0; j < PLACES; j++)
	for (let i = 0; i < PLACES; i++) {
		const u = (i + 0.5) / PLACES, v = (j + 0.5) / PLACES;
		if (Math.hypot(u - 0.5, v - 0.5) < 0.5 + 1.5 / PLACES) cells.push({ i: j * PLACES + i, way: wayTo(u, v) }); // (a row more: the picture is read between places)
	}

/** packing that is quick, and the tightest: a quarter of the time for a twelfth more letters. The tight one only where a map has no room by less than that */
const [QUICK, TIGHT, NEARLY] = [7, 9, 1.25];
/** a map's layers as they were packed last, and what they were made of: a stroke paints one, the others go out again as they are
 * @type {WeakMap<HairMap, ({ of: Uint32Array, made: Map<string, { any: boolean, bytes: Uint8Array }> } | undefined)[]>} */
const kept = new WeakMap();
/** a layer, a place at a time @param {HairMap} m @param {number} l */
const placesOf = (m, l) => new Uint32Array(m.rgba.buffer, m.rgba.byteOffset + l * LAYER * 4, LAYER);
/** what has been packed of a layer as it is now @param {HairMap} m @param {number} l */
function packsOf(m, l) {
	let own = kept.get(m);
	if (!own) kept.set(m, (own = []));
	const now = placesOf(m, l), was = own[l]?.of;
	let same = !!was;
	for (let p = 0; was && same && p < LAYER; p++) same = was[p] === now[p];
	return (same && own[l]) || (own[l] = { of: now.slice(), made: new Map() });
}
/** One layer, packed by itself up to a whole byte: one behind the other they are one plain stream. any = there is something on it, this roughly
 * @param {HairMap} m @param {number} l @param {number[]} depth of ROOM @param {number} level */
function packed(m, l, [bits, much, coarse], level) {
	const { made } = packsOf(m, l), key = [bits, much, coarse, level].join(), was = made.get(key);
	if (was) return was;
	const n = cells.length * STEPS, out = new Uint8Array(n * 4), from = l * LAYER * 4;
	const [colour, amount] = [bits, much].map((b) => Uint8Array.from({ length: 256 }, (_, x) => Math.round((x / 255) * (2 ** b - 1))));
	let any = false;
	for (let s = 0, o = 0; s < STEPS; s++)
		for (let c = 0; c < cells.length; c++, o++) {
			const { i } = cells[c], at = coarse > 1 ? i - (i % PLACES % coarse) - (Math.floor(i / PLACES) % coarse) * PLACES : i;
			const p = from + (s * PLACES * PLACES + at) * 4, a = amount[m.rgba[p + 3]];
			if (!a) continue;
			any = true;
			for (let k = 0; k < 3; k++) out[o + k * n] = colour[m.rgba[p + k]];
			out[o + 3 * n] = a;
		}
	/** @type {Uint8Array[]} */
	const parts = [];
	const z = new Deflate({ level: /** @type {any} */ (level) }, (part) => parts.push(part));
	z.push(out);
	z.flush(true);
	const one = { any, bytes: joined(parts) };
	made.set(key, one);
	return one;
}
/** Somebody is painting: one layer that was not packed yet is, so that the first string of a stroke has not all of them to do. @param {HairMap} m @param {number[]} but the layers being painted: they change again */
export function packAhead(m, but) {
	const l = LAYERS.findIndex((_, x) => !but.includes(x) && !kept.get(m)?.[x] && anyIn(m, x));
	if (l >= 0) packed(m, l, ROOM[0], QUICK);
}
/** @param {Uint8Array[]} parts */
function joined(parts) {
	const all = new Uint8Array(parts.reduce((sum, x) => sum + x.length, 0));
	let at = 0;
	for (const x of parts) all.set(x, at), (at += x.length);
	return all;
}
/** a few bytes as they are, in a packed stream @param {number[]} bytes */
const asIs = (bytes) => Uint8Array.from([0, bytes.length, 0, 255 - bytes.length, 255, ...bytes]);
/** ... and its end */
const END = Uint8Array.of(3, 0);

/** The string, null when nothing is coloured. @param {HairMap} m @returns {string | null} */
export function writeMap(m) {
	const used = LAYERS.map((_, l) => l).filter((l) => anyIn(m, l));
	if (!used.length) return null;
	const plain = used.length === 1 && !used[0];
	for (const depth of ROOM) {
		const [bits, much] = depth, room = bits > 7 ? FULL : MAP_MOST;
		const head = asIs([PLACES, STEPS, Math.round(m.at * 255), bits * 16 + much, ...(plain ? [] : [used.reduce((sum, l) => sum + 2 ** l, 0), m.wide])]);
		for (const level of [QUICK, TIGHT]) {
			const layers = used.map((l) => packed(m, l, depth, level));
			if (!layers.some((x) => x.any)) return null;
			const whole = joined([head, ...layers.map((x) => x.bytes), END]);
			let text = '';
			for (let i = 0; i < whole.length; i += 8192) text += String.fromCharCode(...whole.subarray(i, i + 8192));
			const made = (plain ? HEAD : HEAD2) + btoa(text);
			if (made.length <= room) return made;
			if (made.length > room * NEARLY) break;
		}
	}
	return null;
}
/** is there anything on a layer @param {HairMap} m @param {number} l */
export function anyIn(m, l) {
	for (let p = l * LAYER * 4 + 3, end = p + LAYER * 4; p < end; p += 4) if (m.rgba[p]) return true;
	return false;
}

/** A map from its string; null for anything else. It comes from a file or another person: never more is unpacked than a map has. @param {any} text @returns {HairMap | null} */
export function readMap(text) {
	if (typeof text !== 'string' || text.length > MAP_MOST) return null;
	const plain = text.startsWith(HEAD), start = plain ? 4 : 6;
	if (!plain && !text.startsWith(HEAD2)) return null;
	try {
		const n = cells.length * STEPS;
		const packed = Uint8Array.from(atob(text.slice(HEAD.length)), (c) => c.charCodeAt(0));
		const from = inflateSync(packed, { out: new Uint8Array(start + n * 4 * (plain ? 1 : LAYERS.length)) });
		const [bits, much] = [from[3] >> 4, from[3] & 15], used = LAYERS.map((_, l) => l).filter((l) => (plain ? !l : from[4] & (2 ** l)));
		if (from.length !== start + n * 4 * used.length || !used.length || from[0] !== PLACES || from[1] !== STEPS || !bits || bits > 8 || !much || much > 8) return null;
		if (!plain && (from[4] >= 2 ** LAYERS.length || from[5] >= WIDTHS.length)) return null;
		const [most, all] = [2 ** bits - 1, 2 ** much - 1];
		const m = emptyMap(from[2] / 255);
		if (!plain) m.wide = from[5];
		for (const [nth, l] of used.entries())
			for (let s = 0, o = start + nth * n * 4; s < STEPS; s++)
				for (const { i } of cells) {
					const p = (l * LAYER + s * PLACES * PLACES + i) * 4;
					if (from[o + 3 * n]) for (let k = 0; k < 4; k++) m.rgba[p + k] = Math.round((Math.min(from[o + k * n], k < 3 ? most : all) / (k < 3 ? most : all)) * 255);
					o++;
				}
		return m;
	} catch {
		return null;
	}
}

/** What is on a hair: colour 0..255 and how much of it. @param {HairMap} m @param {number[]} way out from the middle @param {number} t root 0 .. tip 1 @param {string} [layer] @returns {number[]} */
export function colourAt(m, way, t, layer = 'hand') {
	const [u, v] = placeAt(way[0], way[1], way[2]), at = (/** @type {number} */ x) => Math.min(PLACES - 1, Math.floor(x * PLACES));
	const p = (LAYERS.indexOf(layer) * LAYER + Math.round(clamp(t) * (STEPS - 1)) * PLACES * PLACES + at(v) * PLACES + at(u)) * 4;
	return [...m.rgba.subarray(p, p + 4)];
}

/** @param {Paint} paint the colour at each step, 0..255 */
function steps(paint) {
	const list = (paint.colours?.length ? paint.colours.slice(0, 3) : [paint.colour ?? '#ffffff']).map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) || 0));
	const bend = Math.log(0.5) / Math.log(clamp(paint.turn ?? 0.5, 0.15, 0.85)); // half way through the colours at `turn` of the hair
	return Array.from({ length: STEPS }, (_, s) => {
		const t = (s / (STEPS - 1)) ** bend * (list.length - 1), i = Math.min(list.length - 2, Math.floor(t));
		return i < 0 ? list[0] : list[i].map((c, k) => c + (list[i + 1][k] - c) * (t - i));
	});
}

/** `much` of a colour over what was there (from), or that much less of it @param {Uint8Array} to @param {Uint8Array} from @param {number} p @param {number[]} colour @param {number} much @param {boolean} erase
 * @param {boolean} [count] it says how many tresses, not how deep: a second stroke makes it that many, not more and more */
function lay(to, from, p, colour, much, erase, count = false) {
	const was = from[p + 3] / 255, a = erase ? was * (1 - much) : count ? Math.max(was, much) : was + much * (1 - was);
	if (!(a > 1 / 512)) return void to.fill(0, p, p + 4);
	if (erase) to.set(from.subarray(p, p + 3), p);
	else for (let k = 0; k < 3; k++) to[p + k] = Math.round(from[p + k] + (colour[k] - from[p + k]) * (count && was ? Math.min(1, (much / a) * 1.5) : much / a));
	to[p + 3] = Math.round(a * 255);
}

/** the layers a paint goes on @param {Paint} paint */
const layersOf = (paint) => (paint.erase ? LAYERS.map((_, l) => l) : [Math.max(0, LAYERS.indexOf(paint.layer ?? 'hand'))]);

/** A stroke, drawn into the map as it goes. However often it passes a place, it goes no deeper than its strength.
 * @param {HairMap} m @param {Paint & { size?: number, where?: 'here' | 'whole' | 'roots' | 'tips' | 'lengths', soft?: number, long?: number, mirror?: boolean }} o
 * size = how far round the head it reaches, radians (one tress: as little as the map can hold); long = and how much of a hair's length; where = which part of each hair takes it */
export function startStroke(m, o) {
	const before = m.rgba.slice(), size = clamp(o.size ?? 0.3, 0.06, Math.PI), strength = clamp(o.strength ?? 0.7), soft = clamp(o.soft ?? 0.6, 0.05, 1);
	const reach = Math.max(size, 2.2 / PLACES * RIM), long = Math.max(0.12, o.long ?? size * 0.4), where = o.where ?? 'here', colours = steps(o);
	const depth = new Float32Array(m.rgba.length / 4), on = layersOf(o);
	const one = (/** @type {number[]} */ way, /** @type {number} */ t, /** @type {boolean} */ hidden) => {
		const l = Math.hypot(way[0], way[1], way[2]);
		if (!(l > 1e-9)) return;
		const along = Array.from({ length: STEPS }, (_, s) => partOf(where, s / (STEPS - 1), t, long));
		for (const { i, way: w } of cells) {
			const far = Math.acos(clamp((w[0] * way[0] + w[1] * way[1] + w[2] * way[2]) / l, -1, 1)) / reach;
			if (far >= 1) continue;
			const near = 1 - smooth(1 - soft, 1, far);
			for (let s = 0; s < STEPS; s++) {
				const much = near * along[s] * strength;
				for (const l of on) {
					if (hidden && l !== 2) continue;
					const q = l * LAYER + s * PLACES * PLACES + i;
					if (much <= depth[q]) continue;
					depth[q] = much;
					lay(m.rgba, before, q * 4, colours[s], much, !!o.erase, l === 1);
				}
			}
		}
	};
	return {
		/** @param {number[]} way out from the middle of the head @param {number} t where along the hair @param {boolean} [hidden] that hair is under the rest: only the colour inside is meant */
		dab(way, t, hidden = false) {
			one(way, t, hidden);
			if (o.mirror) one([-way[0], way[1], way[2]], t, hidden);
		},
		on,
		cancel: () => m.rgba.set(before)
	};
}
/** @param {string} where @param {number} s a step @param {number} t where the brush is @param {number} long */
const partOf = (where, s, t, long) => (where === 'whole' ? 1 : where === 'roots' ? 1 - smooth(0.2, 0.55, s) : where === 'tips' ? smooth(0.45, 0.8, s) : where === 'lengths' ? REGION.lengths([], s) : 1 - smooth(0.35, 1, Math.abs(s - clamp(t)) / long));

/** Highlights all over the head leave out what grows low at the back (light strips under the chin from the front), and most of what hangs right beside the face
 * (one light lock there was a flat tape) @param {number[]} w */
const SEEN = (w) => (1 - (1 - smooth(-0.3, 0.15, w[1])) * smooth(0, 0.3, -w[2])) * (1 - 0.65 * smooth(0.45, 0.7, w[2]));
/** what grows on top of the head, from above the temples on (from higher up, one lock at the temple was a bright streak) @param {number[]} w */
const CROWN = (w) => smooth(0.4, 0.75, w[1]);
/** @type {Record<string, (way: number[], t: number) => number>} */
const REGION = {
	all: () => 1,
	roots: (_, t) => partOf('roots', t, 0, 1),
	/** what has grown since it was coloured: gone by a third of the way. One end for all places: moved from place to place here, whole wide locks stayed dark, like
	 * paint that ran (each hair has its own depth in the shaders). Less of it where the hair starts low: its roots hang free under the crown's hair, a dark band across the back */
	regrowth: (w, t) => (1 - smooth(0.04, 0.33, t)) * (0.3 + 0.7 * smooth(-0.1, 0.6, w[1])),
	tips: (_, t) => partOf('tips', t, 0, 1),
	/** what the top hair hangs over. Its upper edge is soft both ways, down the head and along each hair: a level line showed across the back */
	inside: (w, t) => (1 - smooth(-0.2, 0.42, w[1])) * (1 - 0.75 * smooth(-0.35, 0, w[1]) * (1 - smooth(0, 0.65, t))),
	left: (w) => smooth(-0.03, 0.03, w[0]),
	right: (w) => smooth(-0.03, 0.03, -w[0]),
	front: (w) => smooth(0.38, 0.66, w[2]),
	/** the locks beside the face. Over the top they start as the hair's own colour and take this one bit by bit further down: one lock grows at the forehead and
	 * lies back over the crown, light from its root it was a bright loop there with a straight edge against the brown behind it. (Not even: half a colour in linear
	 * light looks like nearly all of it, the edge had no dark tones) */
	face: (w, t) => smooth(-0.22, 0.36, w[2]) ** 1.4 * (1 - 0.88 * CROWN(w) * (1 - clamp(t / 0.6))),
	back: (w) => smooth(0.05, 0.35, -w[2]),
	/** painted by hand onto the lengths: few tresses near the root, more and more of them to the tips, so each starts at a height of its own */
	lengths: (_, t) => clamp((t - 0.12) / 0.8) ** 0.7
};
/** how far on in a blend the lowest hair starts */
const LOW = 0.5;
/** @param {number[][]} colours one a step @param {number} t */
function between(colours, t) {
	const at = t * (STEPS - 1), i = Math.min(STEPS - 2, Math.floor(at));
	return colours[i].map((c, k) => c + (colours[i + 1][k] - c) * (at - i));
}
export const REGIONS = Object.freeze(Object.keys(REGION));

/** Colour a part of the head by its name (the Inspector, an AI). @param {HairMap} m @param {string} region @param {Paint} paint @param {string} [also] only where it is this part too @returns {boolean} false = no such part */
export function colourRegion(m, region, paint, also = 'all') {
	if (!Object.hasOwn(REGION, region) || !Object.hasOwn(REGION, also)) return false;
	const colours = steps(paint), strength = clamp(paint.strength ?? 1), on = layersOf(paint);
	for (const { i, way } of cells) {
		// a blend goes down the HEAD as well as along each hair: hair that starts low starts further on in it, or a short cut's nape, all root, stayed in the root's colour
		const low = LOW * (1 - smooth(-0.2, 0.55, way[1]));
		for (let s = 0; s < STEPS; s++) {
			const t = s / (STEPS - 1), part = REGION[region](way, t) * REGION[also](way, t);
			const lights = paint.layer === 'lights';
			// highlights beside the face stay off its soft edge: a light strand alone in the brown behind it was a stray string. And off the roots on top, see `face`
			const much = strength * (lights && also === 'face' ? smooth(0.65, 1, part) * (1 - CROWN(way) * (1 - smooth(0.12, 0.5, t))) : lights && region === 'all' && also === 'all' ? SEEN(way) : part);
			if (much > 0) for (const l of on) lay(m.rgba, m.rgba, (l * LAYER + s * PLACES * PLACES + i) * 4, between(colours, t + (1 - t) * low), much, !!paint.erase, l === 1);
		}
	}
	return true;
}
