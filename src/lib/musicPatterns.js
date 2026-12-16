// Music pattern maths for the beat and pattern nodes (On Beat, Euclidean Rhythm, Scale Note,
// Arpeggio, Random in Key) and Note Trigger's snap. A LEAF: it imports nothing, so the flow
// runtime, the node definitions and the unit suite all read the same pure functions.
//
// THE RULE: every answer is a pure function of the shared transport document ({bpm, startedAt,
// playing, anchoredAt}) and node data. Nothing here reads a local clock or Math.random, so every
// peer that holds the same transport and graph computes the same beats and the same notes.

/** beats in one bar (the transport's fixed 4/4 grid; musicClock.BEATS_PER_BAR) */
export const BEATS_PER_BAR = 4;

/** a hair under one sample at 48 kHz, in beats at 300 bpm: absorbs float error at a grid point */
const EPS = 1e-6;

// ---- the transport grid (pure copies of musicClock's beatAt / wallForBeat) -------------------

/** @param {any} state @param {number} wallMs */
export function beatAtWall(state, wallMs) {
	if (!state?.playing || !state.startedAt || !(state.bpm > 0)) return null;
	return ((wallMs - state.startedAt) / 1000) * (state.bpm / 60);
}

/** @param {any} state @param {number} beat */
export function wallAtBeat(state, beat) {
	return state.startedAt + (beat * 60000) / state.bpm;
}

/**
 * The earliest wall time a beat of the CURRENT run may sit at. A tempo change re-anchors the
 * transport (a new `startedAt`, so the beat now is continuous) and stamps `anchoredAt`; under the
 * new anchor a beat that already went by maps to a slightly different wall time, and a consumer
 * that dedupes on the stamp would play it twice. Beats before the anchor are therefore history.
 * A (re)start anchors at `startedAt` itself, so beat 0 counts.
 * @param {any} state
 */
export function runAnchor(state) {
	const anchored = typeof state?.anchoredAt === 'number' ? state.anchoredAt : 0;
	return Math.max(state?.startedAt || 0, anchored);
}

// ---- On Beat ----------------------------------------------------------------------------------

/**
 * An On Beat node's grid: one pulse every `period` beats, shifted by `offset` beats.
 * `every` counts beats or bars (`unit`); the offset is always in beats, so "the and of 2" is 1.5.
 * @param {any} d node data @returns {{period: number, offset: number}}
 */
export function onBeatGrid(d) {
	const every = Number.isFinite(+d?.every) && +d.every > 0 ? +d.every : 1;
	const period = Math.max(1 / 16, d?.unit === 'bars' ? every * BEATS_PER_BAR : every);
	const off = Number.isFinite(+d?.offset) ? +d.offset : 0;
	return { period, offset: ((off % period) + period) % period };
}

/** The newest grid beat at or before `beat` (null before the first). @param {number} beat
 * @param {{period: number, offset: number}} grid */
export function lastGridBeat(beat, grid) {
	const k = Math.floor((beat - grid.offset) / grid.period + EPS);
	return k < 0 ? null : grid.offset + k * grid.period;
}

/** The first grid beat strictly after `beat`. @param {number} beat
 * @param {{period: number, offset: number}} grid */
export function nextGridBeat(beat, grid) {
	const k = Math.max(0, Math.floor((beat - grid.offset) / grid.period + EPS) + 1);
	return grid.offset + k * grid.period;
}

// ---- Euclidean rhythm -------------------------------------------------------------------------

/**
 * Bjorklund's algorithm: `hits` onsets spread as evenly as possible over `steps`, starting on an
 * onset (Toussaint's tables: E(3,8) = x..x..x.). `rotation` turns the pattern LEFT by that many
 * steps, so rotation 1 of x..x..x. is ..x..x.x
 * @param {number} hits @param {number} steps @param {number} [rotation] @returns {boolean[]}
 */
export function euclid(hits, steps, rotation = 0) {
	const n = Math.max(1, Math.min(64, Math.round(+steps) || 1));
	const k = Math.max(0, Math.min(n, Math.round(+hits) || 0));
	/** @type {number[][]} */
	let a = [];
	/** @type {number[][]} */
	let b = [];
	for (let i = 0; i < k; i++) a.push([1]);
	for (let i = 0; i < n - k; i++) b.push([0]);
	// at least one pass while a remainder is left: E(3,4) is x.xx (Toussaint), not xxx.
	for (let first = true; a.length > 0 && (b.length > 1 || (first && b.length === 1)); first = false) {
		const m = Math.min(a.length, b.length);
		/** @type {number[][]} */
		const joined = [];
		for (let i = 0; i < m; i++) joined.push(a[i].concat(b[i]));
		const rest = a.length > m ? a.slice(m) : b.slice(m);
		a = joined;
		b = rest;
	}
	const flat = a.concat(b).flat();
	const r = (((Math.round(+rotation) || 0) % n) + n) % n;
	return flat.slice(r).concat(flat.slice(0, r)).map((x) => x === 1);
}

/** step length in beats for a Euclidean / Arpeggio rate name @param {any} rate */
export function rateBeats(rate) {
	switch (rate) {
		case '1/16':
			return 0.25;
		case '1/8':
			return 0.5;
		case '1/2':
			return 2;
		case 'bar':
			return BEATS_PER_BAR;
		default:
			return 1; // 'beat' (a quarter note)
	}
}

/** A Euclidean node's pattern and step length. @param {any} d */
export function euclidSpec(d) {
	const steps = Math.max(1, Math.min(64, Math.round(+(d?.steps ?? 8)) || 8));
	return { pattern: euclid(+(d?.hits ?? 3), steps, +(d?.rotation ?? 0)), step: rateBeats(d?.rate ?? '1/16') };
}

/** The newest onset beat at or before `beat`. @param {number} beat @param {{pattern: boolean[], step: number}} spec */
export function lastEuclidBeat(beat, spec) {
	const n = spec.pattern.length;
	if (!spec.pattern.includes(true)) return null;
	let i = Math.floor(beat / spec.step + EPS);
	for (let back = 0; back < n && i >= 0; back++, i--) if (spec.pattern[((i % n) + n) % n]) return i * spec.step;
	return null;
}

/** The first onset beat strictly after `beat`. @param {number} beat @param {{pattern: boolean[], step: number}} spec */
export function nextEuclidBeat(beat, spec) {
	const n = spec.pattern.length;
	if (!spec.pattern.includes(true)) return null;
	let i = Math.max(0, Math.floor(beat / spec.step + EPS) + 1);
	for (let fwd = 0; fwd < n; fwd++, i++) if (spec.pattern[i % n]) return i * spec.step;
	return null;
}

// ---- scales and chords -------------------------------------------------------------------------

/** semitone steps from the root, one octave @type {Record<string, number[]>} */
export const SCALES = {
	major: [0, 2, 4, 5, 7, 9, 11],
	minor: [0, 2, 3, 5, 7, 8, 10],
	harmonicminor: [0, 2, 3, 5, 7, 8, 11],
	dorian: [0, 2, 3, 5, 7, 9, 10],
	mixolydian: [0, 2, 4, 5, 7, 9, 10],
	pentatonic: [0, 2, 4, 7, 9],
	minorpentatonic: [0, 3, 5, 7, 10],
	blues: [0, 3, 5, 6, 7, 10],
	chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
};
export const SCALE_NAMES = Object.keys(SCALES);

/** semitones above the root @type {Record<string, number[]>} */
export const CHORDS = {
	major: [0, 4, 7],
	minor: [0, 3, 7],
	maj7: [0, 4, 7, 11],
	min7: [0, 3, 7, 10],
	dom7: [0, 4, 7, 10],
	sus4: [0, 5, 7],
	dim: [0, 3, 6],
	aug: [0, 4, 8]
};
export const CHORD_NAMES = Object.keys(CHORDS);

/** a MIDI note number, clamped to 0..127 @param {number} n */
const midi = (n) => Math.max(0, Math.min(127, Math.round(n)));

/** @param {any} v @param {number} fallback */
const finite = (v, fallback) => (Number.isFinite(+v) ? +v : fallback);

/**
 * The note on a scale degree: degree 0 is the root, 7 in a seven-note scale is the root an
 * octave up, -1 is the step below the root. Fractions round down.
 * @param {number} root MIDI note @param {string} scale @param {number} degree @param {number} [octave]
 */
export function scaleNote(root, scale, degree, octave = 0) {
	const steps = SCALES[scale] ?? SCALES.major;
	const deg = Math.floor(finite(degree, 0));
	const len = steps.length;
	const oct = Math.floor(deg / len);
	const idx = deg - oct * len;
	return midi(finite(root, 60) + 12 * (oct + Math.round(finite(octave, 0))) + steps[idx]);
}

/** chord tone name -> scale degrees above the chord's root (stacked thirds in the scale) */
export const CHORD_TONES = { root: 0, third: 2, fifth: 4, seventh: 6 };

/** One tone of the chord built on a scale degree (degree 0 in C major: C E G B).
 * @param {number} root @param {string} scale @param {number} degree @param {string} tone @param {number} [octave] */
export function chordTone(root, scale, degree, tone, octave = 0) {
	const add = CHORD_TONES[/** @type {keyof typeof CHORD_TONES} */ (tone)] ?? 0;
	return scaleNote(root, scale, Math.floor(finite(degree, 0)) + add, octave);
}

// ---- seeded random ------------------------------------------------------------------------------

/** mulberry32 -> [0, 1) @param {number} seed */
export function mulberry32(seed) {
	let t = (seed + 0x6d2b79f5) | 0;
	t = Math.imul(t ^ (t >>> 15), t | 1);
	t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** one 32-bit seed from a seed number and a step index (both from shared data) @param {number} seed @param {number} step */
export function stepSeed(seed, step) {
	const s = Math.round(finite(seed, 0)) | 0;
	const k = Math.floor(finite(step, 0)) | 0;
	return (Math.imul(s ^ 0x9e3779b9, 0x85ebca6b) + Math.imul(k, 0xc2b2ae35)) | 0;
}

/**
 * Random in Key: a note of the scale, `octaves` octaves up from the root, picked by the seed and
 * the step. Same seed and step = same note on every peer and every run.
 * @param {{root?: number, scale?: string, octaves?: number, seed?: number}} d @param {number} step
 */
export function randomInKey(d, step) {
	const steps = SCALES[/** @type {string} */ (d.scale)] ?? SCALES.major;
	const octaves = Math.max(1, Math.min(4, Math.round(finite(d.octaves, 1))));
	const span = steps.length * octaves;
	const pick = Math.floor(mulberry32(stepSeed(finite(d.seed, 0), step)) * span);
	return scaleNote(finite(d.root, 60), d.scale ?? 'major', Math.min(span - 1, pick));
}

// ---- arpeggio ----------------------------------------------------------------------------------

export const ARP_ORDERS = ['up', 'down', 'updown', 'random'];

/**
 * The notes of one arpeggio cycle, in play order. `updown` does not repeat its top or bottom
 * note (C E G E, not C E G G E C). `random` is a seeded shuffle that changes every cycle.
 * @param {{root?: number, chord?: string, order?: string, octaves?: number, seed?: number}} d @param {number} [cycle]
 */
export function arpCycle(d, cycle = 0) {
	const intervals = CHORDS[/** @type {string} */ (d.chord)] ?? CHORDS.major;
	const octaves = Math.max(1, Math.min(4, Math.round(finite(d.octaves, 1))));
	const root = finite(d.root, 60);
	/** @type {number[]} */
	const up = [];
	for (let o = 0; o < octaves; o++) for (const i of intervals) up.push(midi(root + 12 * o + i));
	if (d.order === 'down') return up.slice().reverse();
	if (d.order === 'updown') return up.length > 2 ? up.concat(up.slice(1, -1).reverse()) : up;
	if (d.order === 'random') {
		const out = up.slice();
		for (let i = out.length - 1; i > 0; i--) {
			const j = Math.floor(mulberry32(stepSeed(finite(d.seed, 0), cycle * 64 + i)) * (i + 1));
			[out[i], out[j]] = [out[j], out[i]];
		}
		return out;
	}
	return up;
}

/** The arpeggio's note at a step (step 0 is the first note of cycle 0). @param {any} d @param {number} step */
export function arpNote(d, step) {
	const k = Math.floor(finite(step, 0));
	const len = arpCycle(d, 0).length;
	const cycle = Math.floor(k / len);
	return arpCycle(d, cycle)[k - cycle * len];
}

// ---- Note Trigger's snap ------------------------------------------------------------------------

export const SNAP_OPTIONS = ['off', '1/16', '1/8', 'beat', 'bar'];

/** The first snap grid point at or after `beat`; `snap` 'off' (or unknown) returns the beat
 * unchanged. @param {number} beat @param {string} snap */
export function snapBeat(beat, snap) {
	if (!SNAP_OPTIONS.includes(snap) || snap === 'off') return beat;
	const div = rateBeats(snap);
	return Math.ceil(beat / div - EPS) * div;
}
