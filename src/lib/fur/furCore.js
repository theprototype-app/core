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

// The Inspector and the AI read this without drawing anything: import nothing that grows or draws (what looks at a mesh is in
// furParts.js). tests/unit/furRecordLight.test.js holds that.

/** the parts of a body a coat by rule can have its own length on */
export const AREAS = Object.freeze(['face', 'ears', 'neck', 'back', 'belly', 'legs', 'tail', 'mane']);
/** an area nobody set: as the rule says, and no mane: a deer has hooves too @param {string} k */
export const usual = (k) => (k === 'mane' ? 0 : 1);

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

/** @typedef {{ strands: number, blades: number, links: number, shells: number, coats: number, parts: number, full: number, layered: number, shadow: boolean, fringe: number, fine: number, least: number, deep: number, sharing?: boolean, filled?: number, thin?: boolean }} Level */
/** WHAT EACH LEVEL DRAWS. blades = of grass, on one ground | strands, links = ribbons on one coat and corners along each | shells = undercoat layers |
 * coats = how many animals grow theirs, one of several coats all of them (furAnimals.js; the rest are painted) | parts = how many meshes in all | full = how many coats get all their strands; more share | sharing = those are animals, not coats: one of several coats has the strands of one, all as thick (needOf) filled = so many times that for an animal of several coats (about four in ten of its hairs find no place: 70,000 grow), and a thin coat among them leaves its hairs to the others | layered = triangles the undercoat of all of them may draw; one past it has hairs alone | fringe = up to how many animals each have a soft edge (furFringe.js) | fine = so many times as many hairs, each that much thinner, for as few animals with a coat by body part. `off` = the painted coat alone. Measured in the fur study.
 * least = pixels a hair has to be long, or the coat is not drawn and the painted one does; from one and a half times that on it gets shorter and
 * thinner | deep = how dark it gets down in the coat, 1 = as in a closed one: few hairs shade nothing, and with dark roots each is a splinter on the skin. A strong phone pays 8 to 14 ms of a frame for nine undercoat layers and the hairs, and still 8 to 10 for 16,000 hairs without
 * layers. Three layers still look like nine; with none the skin shows. thin = a hair soon gets narrow and its end keeps near the colour of the skin: few hairs are broad ones, and those were light spikes.
 * @type {Readonly<Record<'off' | 'simple' | 'low' | 'light' | 'mid' | 'high', Level>>} */
export const FUR_LEVELS = Object.freeze({
	off: { strands: 0, blades: 0, links: 0, shells: 0, coats: 0, parts: 0, full: 1, layered: 0, shadow: false, fringe: 0, fine: 1, least: 0, deep: 1 },
	simple: { strands: 10000, blades: 20000, links: 2, shells: 0, coats: 1, parts: 8, full: 1, layered: 0, shadow: false, fringe: 0, fine: 1, least: 30, deep: 0.3, sharing: true, thin: true },
	low: { strands: 20000, blades: 60000, links: 2, shells: 3, coats: 2, parts: 16, full: 1, layered: 1.5e6, shadow: false, fringe: 0, fine: 1, least: 16, deep: 0.45, sharing: true },
	light: { strands: 70000, blades: 150000, links: 3, shells: 6, coats: 8, parts: 64, full: 2, layered: 3e6, shadow: true, fringe: 2, fine: 1, least: 0, deep: 1, sharing: true, filled: 1.6 },
	mid: { strands: 80000, blades: 300000, links: 3, shells: 13, coats: 8, parts: 64, full: 8, layered: 6e6, shadow: true, fringe: 2, fine: 2.5, least: 0, deep: 1 },
	high: { strands: 160000, blades: 500000, links: 4, shells: 18, coats: 8, parts: 64, full: 4, layered: 9e6, shadow: true, fringe: 2, fine: 2.5, least: 0, deep: 1 }
});
/** A coat on its way to the painted one, on a small device: how long its hairs still are, how many of them, how dark it gets between them. All
 * nothing = the painted coat alone. The hairs take the colour of the skin before they get few, so neither they nor the step to none shows.
 * @param {number} pixels a whole hair is long @param {Pick<Level, 'least' | 'deep'>} l @returns {{ long: number, many: number, deep: number }} */
export function furAway(pixels, l) {
	if (!l.least) return { long: 1, many: 1, deep: l.deep };
	const long = Math.min(1, (pixels / l.least - 1) * 2);
	if (!(long >= SPARSE)) return { long: 0, many: 0, deep: 0 };
	return { long, many: Math.sqrt(long), deep: l.deep * ((long - SPARSE) / (1 - SPARSE)) };
}
/** shorter than this the few hairs left are specks */
const SPARSE = 0.25;
/** How far over a coat it asks the shadow map, all in the world. Its own hairs and the round of its own cheek have to stay under that, or their shadow lies on it with a hard
 * edge: so it goes by the animal, not by the hair alone (a cat's are short). Not much further than it takes: the head's shadow on the throat is a real one.
 * @param {number} hair its length @param {number} radius of the animal */
export const shadeAsked = (hair, radius) => Math.min(3 * hair, Math.max(0.7 * hair, 0.2 * radius));
/** What a layer of the undercoat covers on average, by its height 0..1: where its dots are finer than a pixel it is there whole or not at all
 * (furShader.js SHELL_DOT, cinematic/furCover.js) @param {number} h */
const covers = (h) => (h <= 0.55 ? 1 : 0) * (0.95 - 0.83 * h);
/** From how many dots a pixel on that is so in every pixel. It begins at 1, of cells
 * up to twice as coarse (furShader.js SHELL_DOT); a stretched skin has fewer than one thinks */
const FINE = 2.4;
/** Which layers of an undercoat one can see: `count` of them, the first at height `first`, the next ones `step` further. Near, all of them. Where the dots are finer
 * than a pixel, only the highest that covers more than half is seen: those above draw nothing, those below lie under it. It stays at ITS height, or the coat would get
 * darker and lighter as one walks away: how light it is goes by the height. Of those below there are two a pixel and never under four in all: with fewer a small animal gets darker at its edges.
 * The highest is drawn last: far away short fur lies closer than the depth of the picture can tell, and the last one wins.
 * @param {number} dots cells of the pattern a pixel, at least @param {number} pixels how high the undercoat is @param {number} most @param {number} had the count before
 * @returns {{ count: number, first: number, step: number }} */
export function layersSeen(dots, pixels, most, had) {
	let top = most;
	while (top > 1 && !(covers(top / most) > 0.5)) top--;
	if (!(dots >= FINE)) return { count: most, first: 1 / most, step: 1 / most };
	const least = Math.min(4, top);
	const want = Math.min(top, Math.max(least, (2 * pixels * top) / most));
	const count = had <= top && had >= least && Math.abs(want - had) < 0.75 ? had : Math.round(want);
	return { count, first: top / most / count, step: top / most / count };
}
/** WHERE EACH DEVICE STARTS. pc: mid, timed on a fast desktop card with one animal (1.2 to 1.6 ms a frame, 0.8 without fur) and with eight (5.8, 3.4 without).
 * pcSmall: a known built-in graphics chip. On one (Radeon 890M, 1080p, one animal, its fur alone) light costs half of mid: 6.6 against 13.5 ms with a fox's face filling the picture, 5.0 against 11.3
 * for a cat; the whole animal in view 2.5 against 5.3 and 1.7 against 3.7. Near the camera mid is the better picture (blind judges, films: 6.63 against 6.39). Any other weak one is stepped down by furGovernor. */
export const FUR_START = Object.freeze({ pc: 'mid', pcSmall: 'light', phone: 'low', phoneSimple: 'simple', quest: 'off' });
const ORDER = /** @type {const} */ (['off', 'simple', 'low', 'light', 'mid', 'high']);

/** A computer's built-in chip, by the renderer's own name: a Steam Deck (Van Gogh), Intel HD, UHD, Iris and those without a number ("Intel(R) Graphics", "Arc(TM) Graphics"), AMD "Radeon Graphics", "Radeon Vega 8 Graphics", "Radeon 890M Graphics". Not an Intel Arc card
 * (A770, B580), not a Radeon RX or Pro, not Apple: those, and a name nobody knows, are no small ones. @param {string} gpu */
const builtIn = (gpu) => /van ?gogh|intel.*\b(u?hd graphics|iris)|intel *(\(r\))? *(arc *(\(tm\))? *)?graphics/i.test(gpu) || (/radeon *(\(tm\))? *(vega \d+ |\d{3}m )?graphics/i.test(gpu) && !/\b(rx|pro)\b/i.test(gpu));

/** The level a device starts on. `gpu` = the renderer's own name; a phone nobody measured is a simple one.
 * @param {'pc' | 'phone' | 'quest'} tier @param {string} gpu @returns {keyof typeof FUR_LEVELS} */
export function furStart(tier, gpu) {
	if (tier !== 'phone') return /** @type {any} */ (FUR_START[tier === 'pc' && builtIn(gpu) ? 'pcSmall' : tier]);
	const adreno = /adreno[^0-9]*(\d{3})/i.exec(gpu);
	const strong = (adreno && +adreno[1] >= 800) || /apple (gpu|a1[7-9]|m\d)/i.test(gpu);
	return /** @type {any} */ (strong ? FUR_START.phone : FUR_START.phoneSimple);
}

/** a scene or the Cinematic view that opens, and programs that are made, say nothing of how it runs: nor do the pictures for this long after */
export const FUR_OPENING_MS = 3000;
/** what never ends, or starts again and again, is no opening */
const OPENING_MOST_MS = 30000;
/** and this long of drawn pictures well under the limit gives the last level back */
export const FUR_CALM_MS = 20000;

/** a level lower has to make a frame at least this much shorter, or fur is not what makes it slow */
const GAIN = 0.9;
/** fur that was not the cause is asked about again when a frame takes this much longer than it did then... */
const WORSE = 1.25;
/** ...or when that slowness is over: 33 ms on a screen of 30 pictures a second is still held at 60 (16.7), one a second of a covered window is not */
const OVER = 0.45;
/** the first pictures of a new level are not measured, then this many ms are */
const LOOK_AFTER_MS = 500;
const LOOK_MS = 2500;

/** Drops a level when frames stay slow, then compares: without a real gain fur was not the cause (a screen that saves energy by 30 pictures a second, a
 * heavy scene) and the level is given back and kept. After a calm while it gives one back, once, and from none at all it tries the simplest, once: a coat that comes and goes is worse than a plain one.
 * @param {keyof typeof FUR_LEVELS} start @param {number} [slow] ms */
export function furGovernor(start, slow = start === 'light' || start === 'mid' || start === 'high' ? 24 : 30) {
	let level = start;
	let mean = 0;
	let bad = 0;
	/** the frames in `bad` */
	let frames = 0;
	let stuck = 0;
	let calm = 0;
	let closed = FUR_OPENING_MS;
	let opened = 0;
	let returned = false;
	let tried = false;
	/** a frame's ms when fur was found not to be the cause; 0 = not so */
	let held = 0;
	/** a level lower, not compared yet: the level and a frame's ms before it, and how long the old coats stayed, and what was measured since @type {{ from: keyof typeof FUR_LEVELS, was: number, old: number, waited: number, ms: number, n: number } | null} */
	let look = null;
	/** @param {number} by */
	const step = (by) => {
		level = ORDER[ORDER.indexOf(level) + by];
		mean = bad = frames = calm = 0;
		return true;
	};
	return {
		get level() {
			return level;
		},
		/** nothing is drawn now, and it may still try once or give the coat back */
		get waits() {
			return level === 'off' && start !== 'off' && (!tried || !!look);
		},
		/** @param {number} ms since the frame before @param {boolean} [opening] something is opened or made @param {boolean} [drawn] false = nothing was drawn: says nothing good
		 * @param {boolean} [shown] false = coats of another level are still on the screen @returns {boolean} it changed */
		frame(ms, opening = false, drawn = true, shown = true) {
			if (!(ms > 0)) return false;
			closed = opening ? 0 : closed + ms;
			opened = closed < FUR_OPENING_MS ? opened + ms : 0;
			if (opened && opened < OPENING_MOST_MS) {
				mean = bad = frames = stuck = calm = 0;
				if (look) look.ms = look.n = look.waited = 0;
				return false;
			}
			// one long frame is a hidden tab or a loading hitch and says nothing about fur; several in a row do
			stuck = ms > 250 ? stuck + 1 : 0;
			if (ms > 250 && stuck < 4) return false;
			ms = Math.min(ms, 1250); // a second a frame: down a level every two or three, not every ten
			if (look) {
				// a skin that never stops changing never has its new coat: then as it is
				if (!shown && (look.old += ms) < OPENING_MOST_MS) return (look.ms = look.n = look.waited = 0), false;
				if (!drawn && ms < look.was * GAIN) return false;
				look.waited += ms;
				if (look.waited <= LOOK_AFTER_MS) return false;
				look.ms += ms;
				look.n++;
				if (look.ms < LOOK_MS) return false;
				const { from, was, ms: sum, n } = look;
				look = null;
				if (sum / n > was * GAIN) {
					// `light` saves too little to reach a screen's next step every time: only what `low` does tells
					if (level === 'light') {
						look = { from, was, old: 0, waited: 0, ms: 0, n: 0 };
						return step(-1);
					}
					held = was;
					return step(ORDER.indexOf(from) - ORDER.indexOf(level));
				}
				// it helped: what was measured counts for the next step
				held = 0;
				[mean, bad, frames] = sum / n > slow ? [sum / n, sum, n] : [sum / n, 0, 0];
			}
			mean = mean ? mean + (ms - mean) * 0.05 : ms;
			if (mean < held * OVER) held = 0;
			if (mean > Math.max(slow, held * WORSE)) [bad, frames] = [bad + ms, frames + 1];
			else bad = frames = 0;
			if (bad >= 2500 && level !== 'off') {
				look = { from: level, was: bad / frames, old: 0, waited: 0, ms: 0, n: 0 };
				return step(-1);
			}
			if (mean > slow * 0.75) calm = 0;
			else if (drawn) calm += ms;
			if (calm < FUR_CALM_MS) return false;
			held = 0; // that slowness is over
			const none = level === 'off';
			if (level === start || (none ? tried : returned)) return false;
			if (none) tried = true;
			else returned = true;
			return step(1);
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
