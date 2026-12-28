// THE HAIR MAP: colour by hand, for each place on the scalp and each step from root to tip. It is one short string in the
// hair record (`userData.hair.map`), so it is saved, sent, undone and copied with it, and a file without one looks as it did.
// Every device draws from it (hairMapShader.js). Pure, and lazy: loaded where a head has a map or somebody colours one.
//
// A PLACE is the way out from the middle of the head, laid flat round the crown: the middle of the square is straight up, its
// rim is far down the neck, +x is the figure's left, +z its face. No seam in the hair, the other side is the mirrored place,
// and no texture coordinates are needed. It belongs to the scalp, not to a hair: another cut keeps its colours.
import { deflateSync, inflateSync } from 'fflate';
import { MAP_MOST } from './hairCore.js';

/** places across the square, and steps along a hair */
export const PLACES = 48;
export const STEPS = 8;
/** how far down the square's rim is, from straight up */
export const RIM = 0.8 * Math.PI;
const HEAD = 'h1.';
/** bits of a colour and of how much of it there is: a head of fine scribble gets fewer, or it had no room */
const DEPTHS = [[5, 4], [4, 3], [3, 2], [2, 1]];

/** @typedef {{ at: number, rgba: Uint8Array }} HairMap at = how far down the middle of the head is, in heights of the object;
 * rgba = STEPS squares one after the other, a = how much of the hair's own colour it hides */
/** @typedef {{ colour?: string, colours?: string[], strength?: number, erase?: boolean }} Paint one colour, or 2 to 3 from root to tip */

const clamp = (/** @type {number} */ x, lo = 0, hi = 1) => (x > lo ? (x < hi ? x : hi) : lo); // (NaN is lo)
const smooth = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ x) => ((x = clamp((x - a) / (b - a))), x * x * (3 - 2 * x));

/** @returns {HairMap} */
export const emptyMap = (at = 0.5) => ({ at: clamp(at, 0.05, 0.5), rgba: new Uint8Array(PLACES * PLACES * STEPS * 4) });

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
const cells = [];
for (let j = 0; j < PLACES; j++)
	for (let i = 0; i < PLACES; i++) {
		const u = (i + 0.5) / PLACES, v = (j + 0.5) / PLACES;
		if (Math.hypot(u - 0.5, v - 0.5) < 0.5 + 1.5 / PLACES) cells.push({ i: j * PLACES + i, way: wayTo(u, v) }); // (a row more: the picture is read between places)
	}

/** The string, null when nothing is coloured. @param {HairMap} m @returns {string | null} */
export function writeMap(m) {
	const n = cells.length * STEPS;
	for (const [bits, much] of DEPTHS) {
		const [most, all] = [2 ** bits - 1, 2 ** much - 1];
		const out = new Uint8Array(4 + n * 4);
		out.set([PLACES, STEPS, Math.round(m.at * 255), bits * 16 + much]);
		let any = false;
		for (let s = 0, o = 4; s < STEPS; s++)
			for (const { i } of cells) {
				const p = (s * PLACES * PLACES + i) * 4, a = Math.round((m.rgba[p + 3] / 255) * all);
				if (a) {
					any = true;
					for (let k = 0; k < 3; k++) out[o + k * n] = Math.round((m.rgba[p + k] / 255) * most);
					out[o + 3 * n] = a;
				}
				o++;
			}
		if (!any) return null;
		const packed = deflateSync(out, { level: 9 });
		let text = '';
		for (let i = 0; i < packed.length; i += 8192) text += String.fromCharCode(...packed.subarray(i, i + 8192));
		const made = HEAD + btoa(text);
		if (made.length <= MAP_MOST) return made;
	}
	return null;
}

/** A map from its string; null for anything else. It comes from a file or another person: never more is unpacked than a map has. @param {any} text @returns {HairMap | null} */
export function readMap(text) {
	if (typeof text !== 'string' || !text.startsWith(HEAD) || text.length > MAP_MOST) return null;
	try {
		const n = cells.length * STEPS;
		const packed = Uint8Array.from(atob(text.slice(HEAD.length)), (c) => c.charCodeAt(0));
		const from = inflateSync(packed, { out: new Uint8Array(4 + n * 4) });
		const [bits, much] = [from[3] >> 4, from[3] & 15];
		if (from.length !== 4 + n * 4 || from[0] !== PLACES || from[1] !== STEPS || !bits || bits > 8 || !much || much > 8) return null;
		const [most, all] = [2 ** bits - 1, 2 ** much - 1];
		const m = emptyMap(from[2] / 255);
		for (let s = 0, o = 4; s < STEPS; s++)
			for (const { i } of cells) {
				const p = (s * PLACES * PLACES + i) * 4;
				if (from[o + 3 * n]) for (let k = 0; k < 4; k++) m.rgba[p + k] = Math.round((Math.min(from[o + k * n], k < 3 ? most : all) / (k < 3 ? most : all)) * 255);
				o++;
			}
		return m;
	} catch {
		return null;
	}
}

/** What is on a hair: colour 0..255 and how much of it. @param {HairMap} m @param {number[]} way out from the middle @param {number} t root 0 .. tip 1 @returns {number[]} */
export function colourAt(m, way, t) {
	const [u, v] = placeAt(way[0], way[1], way[2]), at = (/** @type {number} */ x) => Math.min(PLACES - 1, Math.floor(x * PLACES));
	const p = (Math.round(clamp(t) * (STEPS - 1)) * PLACES * PLACES + at(v) * PLACES + at(u)) * 4;
	return [...m.rgba.subarray(p, p + 4)];
}

/** @param {Paint} paint the colour at each step, 0..255 */
function steps(paint) {
	const list = (paint.colours?.length ? paint.colours.slice(0, 3) : [paint.colour ?? '#ffffff']).map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) || 0));
	return Array.from({ length: STEPS }, (_, s) => {
		const t = (s / (STEPS - 1)) * (list.length - 1), i = Math.min(list.length - 2, Math.floor(t));
		return i < 0 ? list[0] : list[i].map((c, k) => c + (list[i + 1][k] - c) * (t - i));
	});
}

/** `much` of a colour over what was there (from), or that much less of it @param {Uint8Array} to @param {Uint8Array} from @param {number} p @param {number[]} colour @param {number} much @param {boolean} erase */
function lay(to, from, p, colour, much, erase) {
	const was = from[p + 3] / 255, a = erase ? was * (1 - much) : was + much * (1 - was);
	if (!(a > 1 / 512)) return void to.fill(0, p, p + 4);
	if (erase) to.set(from.subarray(p, p + 3), p);
	else for (let k = 0; k < 3; k++) to[p + k] = Math.round(from[p + k] + (colour[k] - from[p + k]) * (much / a));
	to[p + 3] = Math.round(a * 255);
}

/** A stroke, drawn into the map as it goes. However often it passes a place, it goes no deeper than its strength.
 * @param {HairMap} m @param {Paint & { size?: number, where?: 'here' | 'whole' | 'roots' | 'tips', soft?: number, long?: number, mirror?: boolean }} o
 * size = how far round the head it reaches, radians; long = and how much of a hair's length; where = which part of each hair takes it */
export function startStroke(m, o) {
	const before = m.rgba.slice(), size = clamp(o.size ?? 0.3, 0.06, Math.PI), strength = clamp(o.strength ?? 0.7), soft = clamp(o.soft ?? 0.6, 0.05, 1);
	const reach = Math.max(size, 2.2 / PLACES * RIM), long = Math.max(0.12, o.long ?? size * 0.4), where = o.where ?? 'here', colours = steps(o);
	const depth = new Float32Array(m.rgba.length / 4);
	const one = (/** @type {number[]} */ way, /** @type {number} */ t) => {
		const l = Math.hypot(way[0], way[1], way[2]);
		if (!(l > 1e-9)) return;
		const along = Array.from({ length: STEPS }, (_, s) => partOf(where, s / (STEPS - 1), t, long));
		for (const { i, way: w } of cells) {
			const far = Math.acos(clamp((w[0] * way[0] + w[1] * way[1] + w[2] * way[2]) / l, -1, 1)) / reach;
			if (far >= 1) continue;
			const near = 1 - smooth(1 - soft, 1, far);
			for (let s = 0; s < STEPS; s++) {
				const q = s * PLACES * PLACES + i, much = near * along[s] * strength;
				if (much <= depth[q]) continue;
				depth[q] = much;
				lay(m.rgba, before, q * 4, colours[s], much, !!o.erase);
			}
		}
	};
	return {
		/** @param {number[]} way out from the middle of the head @param {number} t where along the hair */
		dab(way, t) {
			one(way, t);
			if (o.mirror) one([-way[0], way[1], way[2]], t);
		},
		cancel: () => m.rgba.set(before)
	};
}
/** @param {string} where @param {number} s a step @param {number} t where the brush is @param {number} long */
const partOf = (where, s, t, long) => (where === 'whole' ? 1 : where === 'roots' ? 1 - smooth(0.2, 0.55, s) : where === 'tips' ? smooth(0.45, 0.8, s) : 1 - smooth(0.35, 1, Math.abs(s - clamp(t)) / long));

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
	front: (w) => smooth(0.38, 0.66, w[2])
};
/** how far on in a blend the lowest hair starts */
const LOW = 0.5;
/** @param {number[][]} colours one a step @param {number} t */
function between(colours, t) {
	const at = t * (STEPS - 1), i = Math.min(STEPS - 2, Math.floor(at));
	return colours[i].map((c, k) => c + (colours[i + 1][k] - c) * (at - i));
}
export const REGIONS = Object.freeze(Object.keys(REGION));

/** Colour a part of the head by its name (the Inspector, an AI). @param {HairMap} m @param {string} region @param {Paint} paint @returns {boolean} false = no such part */
export function colourRegion(m, region, paint) {
	if (!Object.hasOwn(REGION, region)) return false;
	const colours = steps(paint), strength = clamp(paint.strength ?? 1);
	for (const { i, way } of cells) {
		// a blend goes down the HEAD as well as along each hair: hair that starts low starts further on in it, or a short cut's nape, all root, stayed in the root's colour
		const low = LOW * (1 - smooth(-0.2, 0.55, way[1]));
		for (let s = 0; s < STEPS; s++) {
			const t = s / (STEPS - 1), much = strength * REGION[region](way, t), p = (s * PLACES * PLACES + i) * 4;
			if (much > 0) lay(m.rgba, m.rgba, p, between(colours, t + (1 - t) * low), much, !!paint.erase);
		}
	}
	return true;
}
