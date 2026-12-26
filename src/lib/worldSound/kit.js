// WORLD SOUNDS, the sound kit: what a step or a hit on a surface sounds like. Loaded the first time a scene plays one.
//
// Three versions of every surface (surfaces.js VERSIONS). `mixed`: gravel, metal and water are MADE here from four parts (a noise burst, a ringing body, grains, bubbles). Grass, wood and stone
// are short recorded takes (takes.mp3, all CC0: see SOURCES.md) with made grit around them. `recorded` and `generated`: takes for all
// six, varied on every play. Two plays are never the same.
//
// The parts come from papers, not from any program's code:
//   ringing body  van den Doel + Pai 1998, "The Sounds of Physical Shapes" (a knock through a bank of narrow filters)
//   grains        Cook 1997, "Physically Informed Sonic Modeling" (many tiny collisions whose energy fades)
//   bubbles       Minnaert 1933 (pitch from size), van den Doel 2005, "Physically based models for liquid sounds"
//
// Nothing here knows about the scene: a context, a destination, a random source and four words go in, so a suite can render it
// into an OfflineAudioContext and measure it.
import { sfxNoise as noise } from '../gameSfx';
import { packOf } from './takes.js';

/** @typedef {() => number} Rnd */
/** @typedef {{surface: string, kind: 'walk' | 'run' | 'land' | 'hit', strength?: number, pitch?: number, level?: number, version?: string, soft?: number}} WorldSound pitch: a factor; soft 0..1 */
/** @typedef {(pack: import('./takes.js').Pack, surface: string, take: string) => AudioBuffer | null} Takes */

/** @param {Rnd} r @param {number} a one plus or minus `a` */
const j = (r, a) => 1 + (r() * 2 - 1) * a;
/** @param {number} a @param {number} b @param {number} s */
const mix = (a, b, s) => a + (b - a) * s;
/** @param {BaseAudioContext} ctx @param {number} value */
const gainOf = (ctx, value) => {
	const g = ctx.createGain();
	g.gain.value = value;
	return g;
};
/** @param {BaseAudioContext} ctx @param {BiquadFilterType} type @param {number} hz @param {number} q */
const filterOf = (ctx, type, hz, q) => {
	const f = ctx.createBiquadFilter();
	f.type = type;
	f.frequency.value = Math.min(hz, ctx.sampleRate * 0.45);
	f.Q.value = q;
	return f;
};

// ---- the parts ----------------------------------------------------------------------------------------------------

/**
 * A ringing body: a short knock through one narrow filter per tone. Returns the knock's input, so more can shake the same body.
 * @param {BaseAudioContext} ctx @param {AudioNode} dest
 * @param {{t0: number, r: Rnd, modes: number[][], hard: number, peak: number, pitch?: number, tilt?: number}} o
 *   modes: [hz, seconds until quiet, level]; hard 0..1: a harder knock is shorter and brighter; tilt > 0 favours the high tones
 */
function body(ctx, dest, { t0, r, modes, hard, peak, pitch = 1, tilt = 0 }) {
	const knock = gainOf(ctx, 1);
	const soft = filterOf(ctx, 'lowpass', 500 * Math.pow(24, hard), 0.5); // a soft contact cannot wake the high tones
	knock.connect(soft);
	noise(ctx, knock, { t0, dur: 0.012 - 0.008 * hard, peak: 1, attack: 0.0005, filter: 'allpass', freq: 1000 });
	const shift = pitch * j(r, 0.04);
	for (const [hz, sec, level] of modes) {
		const long = sec * j(r, 0.2);
		const f = filterOf(ctx, 'bandpass', hz * shift * j(r, 0.012), 1);
		f.Q.value = Math.max(0.7, (Math.PI * hz * long) / 6.9);
		// where it is hit decides which tones speak: a new mix every time
		const g = gainOf(ctx, peak * level * j(r, 0.45) * long * 40 * Math.pow(hz / 900, tilt));
		soft.connect(f).connect(g).connect(dest);
	}
	return knock;
}

/** one buffer as one voice @param {BaseAudioContext} ctx @param {number} seconds @param {(d: Float32Array, sr: number) => void} write */
function written(ctx, seconds, write) {
	const buffer = ctx.createBuffer(1, Math.ceil(seconds * ctx.sampleRate), ctx.sampleRate);
	write(buffer.getChannelData(0), ctx.sampleRate);
	const src = ctx.createBufferSource();
	src.buffer = buffer;
	return src;
}

/**
 * Grains: a cloud of tiny hits that thins out, in one buffer: 5 or 300 grains are one voice.
 * @param {BaseAudioContext} ctx @param {AudioNode | null} dest
 * @param {{t0: number, r: Rnd, count: number, dur: number, thin?: number, fade?: number, ms?: number, wild?: number, rise?: number, peak?: number,
 *   bands?: [BiquadFilterType, number, number, number][], into?: AudioNode}} o
 */
function grains(ctx, dest, { t0, r, count, dur, thin = 1.6, fade = 0.15, ms = 1.5, wild = 0.7, rise = 0, peak = 1, bands = [], into }) {
	const src = written(ctx, dur + 0.02, (d, sr) => {
		for (let i = 0; i < count; i++) {
			const at = Math.pow((i + r()) / count, thin) * dur;
			const len = Math.max(2, Math.round((ms * (0.5 + r()) * sr) / 1000));
			const u = r();
			const a = (1 - wild + wild * u * u * u * 2.2) * Math.pow(fade, at / dur) * (rise ? Math.min(1, at / rise) : 1) * (r() < 0.5 ? -1 : 1);
			const s = Math.floor(at * sr);
			for (let k = 0; k < len && s + k < d.length; k++) d[s + k] += a * (1 - k / len) * (r() * 2 - 1);
		}
	});
	if (dest) for (const [type, hz, q, level] of bands) src.connect(filterOf(ctx, type, hz, q)).connect(gainOf(ctx, level * peak)).connect(dest);
	if (into) src.connect(into);
	src.start(t0);
}

/**
 * Bubbles: one short tone per air bubble, fading and climbing as it comes up.
 * @param {BaseAudioContext} ctx @param {AudioNode} dest
 * @param {{t0: number, r: Rnd, count: number, dur: number, min?: number, max: number, small?: number, thin?: number, fade?: number, peak: number}} o sizes in metres
 */
function bubbles(ctx, dest, { t0, r, count, dur, min = 0.0008, max, small = 2.2, thin = 1.4, fade = 0.2, peak }) {
	const src = written(ctx, dur + 0.25, (d, sr) => {
		for (let i = 0; i < count; i++) {
			const at = Math.pow((i + r()) / count, thin) * dur;
			const size = min + (max - min) * Math.pow(r(), small);
			const damp = 0.13 / size + 0.0072 * Math.pow(size, -1.5);
			const up = 0.1 * damp * (r() < 0.45 ? r() * 1.6 : 0.1);
			const a = Math.pow(size / max, 0.8) * (0.25 + 0.75 * r()) * Math.pow(fade, at / dur);
			const s = Math.floor(at * sr);
			const len = Math.min(d.length - s, Math.ceil((6 / damp) * sr));
			let ph = 0;
			for (let k = 0; k < len; k++) {
				const t = k / sr;
				ph += (2 * Math.PI * (3.26 / size) * (1 + up * t)) / sr;
				d[s + k] += a * Math.sin(ph) * Math.exp(-damp * t) * Math.min(1, k / 24);
			}
		}
	});
	src.connect(gainOf(ctx, peak)).connect(dest);
	src.start(t0);
}

// ---- the surfaces --------------------------------------------------------------------------------------------------

/** a plate, [hz, seconds, level]: tones in uneven steps and two close pairs that beat, as a real sheet has them */
const METAL = [
	[171, 0.35, 0.4], [297, 0.52, 0.5], [312, 0.44, 0.3], [561, 0.62, 0.62], [742, 0.7, 0.5], [1187, 0.68, 0.72], [1213, 0.55, 0.4], [1846, 0.5, 0.42],
	[2095, 0.6, 0.6], [3240, 0.45, 0.52], [3715, 0.32, 0.3], [5420, 0.32, 0.36], [6150, 0.22, 0.2], [8700, 0.18, 0.2]
];

/** what a foot is made of: heel and toe, or both feet at once: [seconds later, level, length] @param {string} kind @param {Rnd} r @returns {number[][]} */
function contacts(kind, r) {
	if (kind === 'walk') return [[0, 1, 1], [0.09 * j(r, 0.25), 0.55, 0.8]];
	if (kind === 'run') return [[0, 1, 0.8], [0.035 * j(r, 0.3), 0.6, 0.7]];
	if (kind === 'land') return [[0, 1, 1.5], [0.03 * j(r, 0.5), 0.8, 1.3]];
	return [[0, 1, 1]];
}
/** how strong a step of each kind is, 0..1 @type {Record<string, number>} */
const STEP = { walk: 0.4, run: 0.65, land: 0.95 };

/** @typedef {{ctx: BaseAudioContext, out: AudioNode, r: Rnd, t0: number, g: number, len: number, s: number, kind: string, pitch: number}} Hit */

/** @param {Hit} h */
function gravel({ ctx, out, r, t0, g, len, s, kind, pitch }) {
	const hit = kind === 'hit';
	const long = hit ? mix(0.35, 1.5, s) : kind === 'run' ? 0.7 : kind === 'land' ? 1.5 : 1;
	const many = hit ? mix(0.22, 1.35, s) : 0.6 + 0.6 * s;
	/** @param {{count: number, dur: number, thin: number, fade: number, ms: number, peak: number, bands: [BiquadFilterType, number, number, number][]}} o */
	const G = (o) => grains(ctx, out, { r, t0, wild: 0.85, ...o, count: Math.max(2, Math.round(o.count * many * j(r, 0.2))), dur: o.dur * long * j(r, 0.15), peak: o.peak * g });
	// the push into the bed: a tap has none, a throw digs in
	noise(ctx, out, { t0, dur: 0.1 * len * (hit ? mix(0.4, 1.8, s) : 1), peak: (hit ? mix(0.04, 0.8, s) : 0.3 + 0.35 * s) * g, filter: 'lowpass', freq: (hit ? mix(520, 300, s) : 380) * pitch * j(r, 0.1), to: 110 * pitch, attack: 0.002 });
	// stones: big ones first, then the small ones settle
	G({ count: 34, dur: 0.34, thin: hit ? mix(1.2, 2, s) : 1.5, fade: 0.14, ms: hit ? mix(1.8, 3.8, s) : 3.2, peak: 1.8, bands: [['bandpass', 620 * pitch * j(r, 0.12), 1.3, hit ? mix(0.4, 1.3, s) : 1.2], ['bandpass', 1250 * pitch * j(r, 0.12), 1.4, 0.9]] });
	G({ count: 70, dur: 0.4, thin: 1.4, fade: 0.12, ms: 1.6, peak: 0.85, bands: [['bandpass', 2700 * pitch * j(r, 0.12), 1.2, 0.8], ['highpass', 5200 * pitch, 0.6, 0.35]] });
}

/** @param {Hit} h */
function metal({ ctx, out, r, t0, g, len, s, kind, pitch }) {
	const hit = kind === 'hit';
	// a foot stays on the plate and damps it; a tap wakes the thin high tones, a hard hit the whole sheet
	const damp = (hit ? mix(0.55, 1.35, s) : 0.5) * (0.8 + 0.2 * len);
	const modes = METAL.map(([f, d, l]) => [f, d * damp, l]);
	const hard = hit ? mix(0.8, 0.7, s) : kind === 'run' ? 0.58 : 0.52;
	const tilt = hit ? mix(0.55, -0.2, s) : 0;
	const knock = body(ctx, out, { t0, r, peak: g, hard, modes, pitch, tilt });
	const shake = gainOf(ctx, hit ? 0.08 + 0.05 * s : 0.17 * g);
	shake.connect(knock);
	grains(ctx, null, { t0: t0 + 0.02, r, count: Math.round((hit ? mix(3, 10, s) : 16) * j(r, 0.3)), dur: (hit ? mix(0.08, 0.3, s) : kind === 'land' ? 0.36 : kind === 'run' ? 0.17 : 0.24) * j(r, 0.2), thin: 1.3, fade: 0.1, ms: hit ? 2 : 4, wild: 0.9, into: shake });
	if (hit) {
		// a hard hit bounces: two or three more knocks, quicker and weaker
		let at = 0.13 * j(r, 0.25);
		for (let i = 0, k = 0.5; i < 3 && s > 0.6; i++, k *= 0.5) {
			const again = gainOf(ctx, k * (s - 0.6) * 1.6);
			again.connect(knock);
			noise(ctx, again, { t0: t0 + at, dur: 0.008, peak: 1, attack: 0.0005, filter: 'highpass', freq: 500 });
			at += 0.09 * Math.pow(0.62, i) * j(r, 0.2);
		}
		noise(ctx, out, { t0, dur: 0.03 + 0.04 * s, peak: 0.3 * s * g, filter: 'lowpass', freq: 420, to: 140, attack: 0.001 });
	} else {
		noise(ctx, out, { t0, dur: 0.05 * len, peak: 0.1 * g, filter: 'lowpass', freq: 240 * j(r, 0.15), to: 90, attack: 0.003 });
		grains(ctx, out, { t0: t0 + 0.008, r, count: Math.round(30 * (0.6 + 0.6 * s)), dur: 0.26 * len, thin: 1.2, fade: 0.15, ms: 1, wild: 0.8, rise: 0.012, peak: 0.015 * g, bands: [['bandpass', 2200 * j(r, 0.15), 0.5, 1]] });
	}
}

/** water by kind: [bubbles, seconds, biggest bubble, spray 0..1] @type {Record<string, number[]>} */
const WATER = { walk: [26, 0.42, 0.007, 0.35], run: [30, 0.34, 0.008, 0.6], land: [70, 0.7, 0.014, 1] };

/** @param {Hit} h */
function water({ ctx, out, r, t0, g, s, kind, pitch }) {
	const [count, dur, big, spray] = WATER[kind] ?? [mix(4, 60, s), mix(0.16, 0.75, s), mix(0.0045, 0.017, s), mix(0, 1, s)];
	const max = big / pitch; // a bubble twice the size sings an octave lower
	const drop = kind === 'hit' ? Math.min(1, s * 2.5) : 1; // a pebble goes plop, it does not slap
	// the slap, and with it the sheet of water that is torn open: loud at once, wide, gone in a tenth of a second
	noise(ctx, out, { t0, dur: 0.05 + 0.05 * s, peak: (0.16 + 0.3 * s) * g * drop, filter: 'bandpass', freq: 700 * pitch * j(r, 0.2), to: 320 * pitch, q: 0.6, attack: 0.002 });
	noise(ctx, out, { t0, dur: (0.06 + 0.09 * spray) * j(r, 0.2), peak: (0.12 + 0.5 * spray) * g * drop, filter: 'bandpass', freq: 3200 * pitch * j(r, 0.15), to: 1300 * pitch, q: 0.35, attack: 0.002 });
	if (spray > 0.05) grains(ctx, out, { t0: t0 + 0.004, r, count: Math.round((60 + 240 * spray) * j(r, 0.2)), dur: (0.14 + 0.36 * spray) * j(r, 0.2), thin: 1.7, fade: 0.06, ms: 2.2, wild: 0.75, peak: (0.25 + 0.6 * spray) * g, bands: [['bandpass', 2300 * pitch * j(r, 0.15), 0.7, 1], ['highpass', 5000 * pitch, 0.5, 0.6]] });
	// then the air that comes back up, and the drops that fall in again
	bubbles(ctx, out, { t0: t0 + 0.012, r, count: Math.round(count * j(r, 0.2)), dur: dur * j(r, 0.15), min: 0.0008 / pitch, max, peak: (kind === 'hit' ? mix(0.6, 0.36, s) : 0.34) * g });
	bubbles(ctx, out, { t0: t0 + 0.03, r, count: Math.round(count * 2.5 * spray) + 3, dur: dur * 1.1, min: 0.0005 / pitch, max: 0.0016 / pitch, small: 1.2, thin: 1.2, fade: 0.25, peak: 0.16 * g });
}

/** @type {Record<string, (h: Hit) => void>} */
const MADE = { gravel, metal, water };
/** how long each may ring, seconds @type {Record<string, number>} */
const LONG = { gravel: 0.95, metal: 1.3, water: 1.15, grass: 0.9, wood: 1.1, stone: 1.3 };

/** the level that brings each set to the same loudness (rendered and measured, tools: SOURCES.md) @type {Record<string, Record<string, number>>} */
export const EVEN = {
	gravel: { walk: 0.617, run: 0.646, land: 0.996, light: 0.667, hard: 1.32 },
	metal: { walk: 3.08, run: 4.98, land: 6.94, light: 1.61, hard: 8.04 },
	water: { walk: 0.552, run: 0.661, land: 0.47, light: 0.487, hard: 0.671 },
	grass: { walk: 0.892, run: 1.15, land: 0.834, light: 0.387, hard: 1.81 },
	wood: { walk: 0.434, run: 0.795, land: 0.744, light: 0.402, hard: 1.21 },
	stone: { walk: 0.384, run: 1.24, land: 1.32, light: 0.753, hard: 0.831 }
};

/** the same for the takes of the other two versions @type {Record<string, Record<string, Record<string, number>>>} */
export const EVEN_OF = {
	recorded: {
		gravel: { walk: 0.458, run: 0.828, land: 0.883, light: 0.315, hard: 1.12 },
		metal: { walk: 0.472, run: 0.765, land: 0.797, light: 0.366, hard: 1.05 },
		water: { walk: 1.11, run: 1.85, land: 1.45, light: 0.471, hard: 1.36 }
	},
	wood: {
		wood: { walk: 0.387, run: 0.78, land: 0.797, light: 0.267, hard: 1.72 }
	},
	generated: {
		grass: { walk: 0.498, run: 0.764, land: 1.38, light: 0.462, hard: 0.953 },
		gravel: { walk: 0.405, run: 0.955, land: 1.74, light: 0.649, hard: 1.58 },
		stone: { walk: 0.557, run: 0.869, land: 0.925, light: 0.534, hard: 1.59 },
		metal: { walk: 0.387, run: 0.915, land: 0.759, light: 0.26, hard: 0.598 },
		water: { walk: 0.296, run: 0.818, land: 0.67, light: 0.624, hard: 0.935 }
	}
};

/** the last take of every set, so the same one never plays twice running @type {Map<string, number>} */
const lastTake = new Map();

/** @param {Hit} h @param {string} surface @param {Takes} takes @param {import('./takes.js').Pack} pack @param {boolean} grit made grains around it @returns {boolean} */
function recorded({ ctx, out, r, t0, g, s, kind, pitch }, surface, takes, pack, grit) {
	const take = kind === 'hit' ? (s < 0.5 ? 'light' : 'hard') : kind;
	const set = `${pack}-${surface}-${take}`;
	const turn = lastTake.has(set) ? 1 - /** @type {number} */ (lastTake.get(set)) : r() < 0.5 ? 0 : 1;
	lastTake.set(set, turn);
	const buffer = takes(pack, surface, `${take}-${turn + 1}`);
	if (!buffer) return false;
	const src = ctx.createBufferSource();
	src.buffer = buffer;
	src.playbackRate.value = pitch * j(r, 0.07);
	const tone = filterOf(ctx, 'highshelf', 1800, 0.7);
	// inside one take a weaker hit is duller, a stronger one brighter
	const force = kind === 'hit' ? (s < 0.5 ? s * 2 : s * 2 - 1) - 0.5 : 0;
	tone.gain.value = (r() * 2 - 1) * 4 + force * 6;
	src.connect(tone).connect(gainOf(ctx, g)).connect(out);
	src.start(t0);
	if (grit && kind !== 'hit')
		grains(ctx, out, { t0: t0 + 0.02, r, count: Math.round(26 * j(r, 0.4)), dur: 0.22 * j(r, 0.3), thin: 1.2, fade: 0.15, ms: 1.2, wild: 0.85, rise: 0.015, peak: (surface === 'stone' ? 0.07 : 0.03) * (0.6 + 0.6 * s) * g, bands: [['bandpass', (surface === 'stone' ? 3000 : 1500) * j(r, 0.2), 0.5, 1]] });
	return true;
}

/** softer = rounder: the top goes first; whoever plays also takes the edge off the first moment @param {BaseAudioContext} ctx @param {AudioNode} dest @param {number} soft 0..1 @returns {AudioNode} */
export function softened(ctx, dest, soft) {
	const round = filterOf(ctx, 'lowpass', 14000 * Math.pow(0.03, soft), 0.5);
	round.connect(dest);
	return round;
}

/**
 * Build one step or hit into `dest`, starting at `t0`. Returns the seconds it may ring, 0 when there is nothing to play.
 * @param {BaseAudioContext} ctx @param {AudioNode} dest @param {WorldSound} sound @param {number} t0 @param {Takes} takes @param {Rnd} [r]
 */
export function buildWorldSound(ctx, dest, { surface, kind, strength = 0.5, pitch = 1, level = 1, version = 'mixed', soft = 0 }, t0, takes, r = Math.random) {
	const s = kind === 'hit' ? Math.min(1, Math.max(0, strength)) : (STEP[kind] ?? 0.4);
	/** @type {import('./takes.js').Pack | ''} */
	let pack = packOf(surface, version);
	// takes that are not here yet: the made version speaks (grass, wood and stone have none: their own takes)
	if (pack && pack !== 'base' && !takes(pack, surface, 'walk-1')) {
		version = 'mixed';
		pack = packOf(surface, version);
	}
	const even = (pack && EVEN_OF[pack]?.[surface]) || EVEN[surface];
	if (!even) return 0;
	const g = level * (kind === 'hit' ? even.light * Math.pow(even.hard / even.light, s) : (even[kind] ?? 1)) * j(r, 0.12);
	const out = gainOf(ctx, g);
	if (soft > 0) {
		out.gain.setValueAtTime(g * (1 - soft), t0);
		out.gain.linearRampToValueAtTime(g, t0 + 0.002 + 0.03 * soft);
	}
	out.connect(soft > 0 ? softened(ctx, dest, soft) : dest);
	/** @type {Hit} */
	const h = { ctx, out, r, t0: t0 + 0.001, g: 1, len: 1, s, kind, pitch };
	if (!pack) for (const [dt, lvl, len] of contacts(kind, r)) MADE[surface]({ ...h, t0: h.t0 + dt, g: lvl, len });
	else if (!recorded(h, surface, takes, pack, version === 'mixed')) return 0;
	return LONG[surface] / Math.min(1, pitch);
}
