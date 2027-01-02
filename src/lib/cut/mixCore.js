// 77 K4 + K6 — THE CUT'S MIX AND ITS FILE, the pure half (numbers in, numbers out; a unit suite pins it).
//
// K4 AUDIO MIX — three optional fields, ABSENT when unset (an older document stays byte-identical,
// and an older peer's normalize lets them ride through as unknown fields):
//   item `vol`     a VOLUME CURVE on an audio item or a video clip's own sound: curveCore 'number'
//                  keys (the one keyframe model, 68) in ITEM seconds (0 = the item's start), values
//                  0..2 times the item's `gain`; moving the item moves its curve
//   item fades     the item's `trans` (any kind) fades its sound in over `trans.dur`, `fadeOut`
//                  fades it out — the same two fields that fade its picture (cut-a)
//   track `voice`  true: this audio / video track is dialogue (a voice line, a talking clip)
//   track `duck`   0..1: this track (the music) drops to this level while any voice item plays,
//                  easing down over DUCK_ATTACK before the line and back up over DUCK_RELEASE after
// One envelope per item = gain × fades × curve × duck, sampled into [time, gain] breakpoints that
// the live player (Web Audio automation on the voice's gain) and the offline export (the same
// automation in an OfflineAudioContext) both play, so what you hear is what the file holds.
//
// K6 EXPORT CHECKS — the cues on the FILE's clock (the .vtt sidecar beside an export), which frame
// each cue first and last shows (caption sync ±1 frame), and the frame-count rule.
import { normalizeCurve, sampleCurve } from '../curveCore.js';

export const DUCK_ATTACK = 0.25;
export const DUCK_RELEASE = 0.5;
/** the level a ducked track drops to when `duck: true` (or an unreadable number) is set */
export const DUCK_DEFAULT = 0.3;
export const VOL_MAX = 2;
/** envelope sample spacing (s) and the most points one item's envelope may hold */
export const ENV_STEP = 1 / 30;
export const ENV_MAX = 4000;

/** @param {any} v @param {number} lo @param {number} hi */
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
/** @param {any} v @param {number} d */
const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);

/** A well-formed volume curve (sorted, values 0..VOL_MAX), or undefined when there is none. @param {any} raw */
export function normalizeVol(raw) {
	if (!Array.isArray(raw) || !raw.length) return undefined;
	const keys = normalizeCurve('number', raw).map((k) => ({ ...k, v: clamp(num(k.v, 1), 0, VOL_MAX) }));
	return keys.length ? keys : undefined;
}

/** The duck level of a track (null = it does not duck). @param {any} track */
export function duckLevel(track) {
	if (!track || track.duck == null || track.duck === false) return null;
	if (track.duck === true) return DUCK_DEFAULT;
	const v = Number(track.duck);
	return Number.isFinite(v) ? clamp(v, 0, 1) : DUCK_DEFAULT;
}

/** Does an item's sound need an envelope (else it plays flat at its gain, as before K4)? @param {any} track @param {any} item */
export function needsMix(track, item) {
	return !!((Array.isArray(item?.vol) && item.vol.length) || item?.trans || item?.fadeOut > 0 || duckLevel(track) != null);
}

/** does this item make a sound? @param {any} track @param {any} item */
function sounds(track, item) {
	if (track.kind === 'audio') return !!item.sound;
	if (track.kind === 'video') return item.media !== 'image' && !!item.src && num(item.gain, 1) > 0;
	return false;
}

/**
 * Where dialogue plays: the merged [start, end) spans of every sounding item on an unmuted `voice` track.
 * @param {any} seq @returns {number[][]}
 */
export function voiceSpans(seq) {
	/** @type {number[][]} */
	const spans = [];
	for (const track of seq?.tracks ?? []) {
		if (!track?.voice || track.muted) continue;
		for (const it of track.items ?? []) if (sounds(track, it) && it.dur > 0) spans.push([it.t, it.t + it.dur]);
	}
	spans.sort((a, b) => a[0] - b[0]);
	/** @type {number[][]} */
	const out = [];
	for (const s of spans) {
		const last = out[out.length - 1];
		// two lines closer than the duck's down + up stay ducked between them (no pumping)
		if (last && s[0] <= last[1] + DUCK_ATTACK + DUCK_RELEASE) last[1] = Math.max(last[1], s[1]);
		else out.push([...s]);
	}
	return out;
}

/** The duck multiplier at sequence time t. @param {number[][]} spans @param {number|null} level @param {number} t */
export function duckGain(spans, level, t) {
	if (level == null || level >= 1) return 1;
	let g = 1;
	for (const [a, b] of spans) {
		let w = 0;
		if (t >= a && t < b) w = 1;
		else if (t < a && t > a - DUCK_ATTACK) w = 1 - (a - t) / DUCK_ATTACK;
		else if (t >= b && t < b + DUCK_RELEASE) w = 1 - (t - b) / DUCK_RELEASE;
		if (w > 0) g = Math.min(g, 1 - w * (1 - level));
	}
	return g;
}

/** The fade multiplier at u seconds into the item. @param {any} item @param {number} u */
export function fadeGain(item, u) {
	let g = 1;
	const fin = num(item?.trans?.dur, 0);
	if (fin > 0 && u < fin) g *= clamp(u / fin, 0, 1);
	const fout = num(item?.fadeOut, 0);
	const left = num(item?.dur, 0) - u;
	if (fout > 0 && left < fout) g *= clamp(left / fout, 0, 1);
	return g;
}

/** normalized curves by their raw array (an envelope samples one curve thousands of times) */
const volCache = new WeakMap();

/** The volume curve at u seconds into the item (1 with no curve). @param {any} item @param {number} u */
export function volGain(item, u) {
	const raw = item?.vol;
	if (!Array.isArray(raw) || !raw.length) return 1;
	let keys = volCache.get(raw);
	if (!keys) volCache.set(raw, (keys = normalizeVol(raw)));
	return keys ? clamp(/** @type {number} */ (sampleCurve('number', keys, u)), 0, VOL_MAX) : 1;
}

/**
 * The item's sound level at sequence time t: gain × fades × curve × duck.
 * @param {any} seq @param {any} track @param {any} item @param {number} t @param {number[][]} [spans] voiceSpans(seq), once per sequence
 */
export function itemGainAt(seq, track, item, t, spans) {
	const u = t - item.t;
	if (u < 0 || u > item.dur) return 0;
	const level = duckLevel(track);
	const duck = level == null || track.voice ? 1 : duckGain(spans ?? voiceSpans(seq), level, t);
	return clamp(num(item.gain, 1), 0, VOL_MAX) * fadeGain(item, u) * volGain(item, u) * duck;
}

/**
 * The item's envelope over sequence time [from, to] as [t, gain] breakpoints (linear between): a grid
 * plus every edge (fade ends, curve keys, duck ramps), so a fade lands on its exact second.
 * @param {any} seq @param {any} track @param {any} item @param {number} from @param {number} to
 * @param {number[][]} [spans] @returns {number[][]}
 */
export function gainEnvelope(seq, track, item, from, to, spans) {
	const a = Math.max(from, item.t);
	const b = Math.min(to, item.t + item.dur);
	if (!(b > a)) return [];
	const sp = spans ?? voiceSpans(seq);
	const step = Math.max(ENV_STEP, (b - a) / ENV_MAX);
	const fin = num(item?.trans?.dur, 0);
	const fout = num(item?.fadeOut, 0);
	const edges = [item.t + fin, item.t + item.dur - fout];
	for (const k of normalizeVol(item.vol) ?? []) edges.push(item.t + k.t);
	if (duckLevel(track) != null && !track.voice)
		for (const [s, e] of sp) edges.push(s - DUCK_ATTACK, s, e, e + DUCK_RELEASE);
	// the edges exact, the grid between them (a grid point a hair from an edge is dropped)
	const fixed = [a, b, ...edges.filter((t) => t > a && t < b)].sort((x, y) => x - y);
	const times = [...fixed];
	const n = Math.floor((b - a) / step);
	for (let k = 1, e = 0; k <= n; k++) {
		const t = a + k * step;
		while (e < fixed.length - 1 && fixed[e] < t) e++;
		if (t < b && Math.abs(fixed[e] - t) > 1e-6 && Math.abs(fixed[Math.max(0, e - 1)] - t) > 1e-6) times.push(t);
	}
	return [...new Set(times)]
		.sort((x, y) => x - y)
		.map((t) => [t, itemGainAt(seq, track, item, Math.min(t, item.t + item.dur), sp)]);
}

/**
 * A volume curve shifted by dt item-seconds (a left trim moves the item's start; keys before 0 go,
 * with a key at 0 holding the level there). @param {any} vol @param {number} dt
 */
export function shiftVol(vol, dt) {
	const keys = normalizeVol(vol);
	if (!keys || !dt) return keys;
	const at0 = /** @type {number} */ (sampleCurve('number', keys, dt));
	const kept = keys.filter((k) => k.t - dt > 1e-6).map((k) => ({ ...k, t: k.t - dt }));
	return normalizeVol([{ t: 0, v: at0, i: 'linear' }, ...kept]);
}

/**
 * A curve split at `at` item-seconds: both halves keep the level at the cut.
 * @param {any} vol @param {number} at @returns {[any, any]}
 */
export function splitVol(vol, at) {
	const keys = normalizeVol(vol);
	if (!keys) return [undefined, undefined];
	const v = /** @type {number} */ (sampleCurve('number', keys, at));
	const left = normalizeVol([...keys.filter((k) => k.t < at - 1e-6), { t: at, v, i: 'linear' }]);
	return [left, shiftVol(keys, at)];
}

/* ------------------------------------------------------------- K6 the file ---- */

/**
 * The caption cues on the FILE's clock (what the .vtt sidecar holds): each cue cut to the stretches
 * of the file that show it, the way the frames show the timeline (frameClock / timelineSegments).
 * @param {any[]} cues subtitleFormat cues {t, dur, text, speaker?} in sequence time
 * @param {{at: number, len: number, tl: number}[]} segments exportAudioCore.timelineSegments(seq, seconds, ranges)
 */
export function fileCues(cues, segments) {
	/** @type {{t: number, dur: number, text: string, speaker?: string}[]} */
	const out = [];
	for (const seg of segments) {
		for (const c of cues) {
			const a = Math.max(c.t, seg.tl);
			const b = Math.min(c.t + c.dur, seg.tl + seg.len);
			if (b - a <= 1e-6) continue;
			const cue = { t: round3(seg.at + (a - seg.tl)), dur: round3(b - a), text: c.text };
			out.push(c.speaker ? { ...cue, speaker: c.speaker } : cue);
		}
	}
	return out.sort((x, y) => x.t - y.t);
}

/** @param {number} v */
const round3 = (v) => Math.round(v * 1000) / 1000;

/**
 * The frames a cue is on screen in a file at `fps` (frame i shows file time i / fps): the first and
 * the last, or null when it falls between two frames. @param {{t: number, dur: number}} cue @param {number} fps
 */
export function cueFrames(cue, fps) {
	const first = Math.ceil(cue.t * fps - 1e-6);
	const last = Math.ceil((cue.t + cue.dur) * fps - 1e-6) - 1;
	return last >= first ? { first, last } : null;
}

/** The frame-count rule: a file of `seconds` at `fps` holds exactly round(seconds × fps) frames. @param {number} seconds @param {number} fps */
export function expectedFrames(seconds, fps) {
	return Math.max(1, Math.round(seconds * fps));
}
