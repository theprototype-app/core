// boot-diet-195 — the EVALUATION half of sequenceCore: what a sequence shows at a time (shots, crossed
// starts, live items, the playhead, props) and the Timeline's snapping and ruler. Only the player, the
// Timeline editor, the cut runtime and the AI's timeline tools use it, and they are all lazy, so it rides the
// sequence-run file; sequenceCore keeps the document rules (normalize, names, captions) the boot needs.
import { DEFAULT_DURATION, DEFAULT_FPS, MIN_DURATION, clamp, isTrackKind, num } from './sequenceCore';
import { sampleCurve } from './curveCore.js';

// ---- evaluation ---------------------------------------------------------------

/** smoothstep, the default shot ease @param {number} x */
export function smooth(x) {
	const t = clamp(x, 0, 1);
	return t * t * (3 - 2 * t);
}

/** How far through its glide a shot is at t, eased — over its `b0..b1` slice when split.
 * @param {any} item @param {number} t */
export function shotBlend(item, t) {
	const x = clamp(item.dur > 0 ? (t - item.t) / item.dur : 1, 0, 1);
	const g = (item.b0 ?? 0) + ((item.b1 ?? 1) - (item.b0 ?? 0)) * x;
	return item.ease === 'linear' ? clamp(g, 0, 1) : smooth(g);
}

/**
 * The camera shot covering time t: the LAST unmuted camera item that has started and
 * not ended (a later shot cuts an earlier one). Null between shots = the player's own
 * view. `blend` is 0..1 through the shot, already eased.
 * @param {any} seq @param {number} t
 * @returns {{item: any, track: any, blend: number}|null}
 */
export function shotAt(seq, t) {
	/** @type {{item: any, track: any, blend: number}|null} */
	let best = null;
	for (const track of seq?.tracks ?? []) {
		if (track.kind !== 'camera' || track.muted) continue;
		for (const item of track.items) {
			if (!item.camera) continue;
			if (t < item.t || t >= item.t + item.dur) continue;
			if (!best || item.t >= best.item.t) {
				best = { item, track, blend: shotBlend(item, t) };
			}
		}
	}
	return best;
}

/**
 * Items whose START the playhead crossed going from `prev` to `now` (prev exclusive,
 * now inclusive, so an item under a resting playhead cannot fire twice — the
 * animmarker interval rule). `prev < 0` means "starting now": an item at t=0 fires.
 * @param {any} seq @param {number} prev @param {number} now @param {string} [kind]
 * @returns {{item: any, track: any}[]}
 */
export function crossedStarts(seq, prev, now, kind) {
	/** @type {{item: any, track: any}[]} */
	const out = [];
	if (!(now > prev)) return out;
	for (const track of seq?.tracks ?? []) {
		if (track.muted) continue;
		// a prop track has no items, and an opaque (newer) kind's items are not ours to fire
		if (track.kind === 'prop' || !isTrackKind(track.kind)) continue;
		if (kind && track.kind !== kind) continue;
		for (const item of track.items) if (item.t > prev && item.t <= now) out.push({ item, track });
	}
	out.sort((a, b) => a.item.t - b.item.t);
	return out;
}

/**
 * Items of `kind` that are LIVE at t (started, not ended) — what a scrub or a mid-way
 * start has to bring up with an offset (an audio clip half played, a clip half run).
 * @param {any} seq @param {number} t @param {string} kind
 */
export function liveItems(seq, t, kind) {
	/** @type {{item: any, track: any, offset: number}[]} */
	const out = [];
	for (const track of seq?.tracks ?? []) {
		if (track.muted || track.kind !== kind) continue;
		for (const item of track.items)
			if (t >= item.t && t < item.t + item.dur) out.push({ item, track, offset: t - item.t });
	}
	return out;
}

/** Where a running sequence's playhead is. `elapsed` = now − start stamp, seconds.
 * @param {any} seq @param {number} elapsed @param {number} [from] the offset it started at
 * @returns {{t: number, done: boolean, wraps: number}} */
export function playheadAt(seq, elapsed, from = 0) {
	const dur = Math.max(MIN_DURATION, num(seq?.duration, DEFAULT_DURATION));
	const raw = Math.max(0, from + Math.max(0, elapsed));
	if (seq?.loop) {
		const wraps = Math.floor(raw / dur);
		return { t: raw - wraps * dur, done: false, wraps };
	}
	return raw >= dur ? { t: dur, done: true, wraps: 0 } : { t: raw, done: false, wraps: 0 };
}

/** The furthest any item (or property key) reaches — the editor offers to grow the duration to it. @param {any} seq */
export function contentEnd(seq) {
	let end = 0;
	for (const track of seq?.tracks ?? []) {
		for (const item of track.items ?? []) end = Math.max(end, item.t + (Number(item.dur) || 0));
		if (track.kind === 'prop' && track.keys?.length) end = Math.max(end, track.keys[track.keys.length - 1].t);
	}
	return end;
}

/**
 * 68: what every unmuted PROPERTY track says at time t — the player writes these onto
 * their targets. `skip` = target uuids to leave alone (Film mode's live camera).
 * @param {any} seq @param {number} t @param {Set<string>} [skip]
 * @returns {{track: any, target: string, path: string, type: string, value: any}[]}
 */
export function propsAt(seq, t, skip) {
	const out = [];
	for (const track of seq?.tracks ?? []) {
		if (track.kind !== 'prop' || track.muted || !track.target || !track.path || !track.keys?.length) continue;
		if (skip?.has(track.target)) continue;
		out.push({ track, target: track.target, path: track.path, type: track.type, value: sampleCurve(track.type, track.keys, t) });
	}
	return out;
}

// ---- snapping -----------------------------------------------------------------

/** Round a time to the sequence's frame grid. @param {number} t @param {number} fps */
export function snapToFrame(t, fps) {
	const f = Math.max(1, fps || DEFAULT_FPS);
	return Math.round(t * f) / f;
}

/**
 * Snap a time to the nearest candidate within `tolerance` seconds (item edges, the
 * playhead, 0 and the end), else to the frame grid. Returns the snapped time and
 * what it snapped to, so the editor can draw the guide.
 * @param {number} t @param {number[]} targets @param {number} tolerance @param {number} fps
 * @returns {{t: number, to: number|null}}
 */
export function snapTime(t, targets, tolerance, fps) {
	let best = null;
	let dist = tolerance;
	for (const c of targets) {
		const d = Math.abs(c - t);
		if (d <= dist) {
			dist = d;
			best = c;
		}
	}
	if (best !== null) return { t: best, to: best };
	return { t: snapToFrame(t, fps), to: null };
}

/** Every edge an item may snap to, minus the items being dragged.
 * @param {any} seq @param {Set<string>} [exclude] @param {number} [playhead] */
export function snapTargets(seq, exclude, playhead) {
	/** @type {number[]} */
	const out = [0, num(seq?.duration, DEFAULT_DURATION)];
	if (typeof playhead === 'number') out.push(playhead);
	for (const m of seq?.markers ?? []) out.push(m.t);
	for (const track of seq?.tracks ?? []) {
		if (!isTrackKind(track.kind)) continue;
		for (const item of track.items ?? []) {
			if (exclude?.has(item.id)) continue;
			out.push(item.t);
			if (item.dur > 0) out.push(item.t + item.dur);
		}
		if (track.kind === 'prop') for (const key of track.keys ?? []) if (!exclude?.has(key.id)) out.push(key.t);
	}
	return out;
}

/** A friendly "m:ss.ff" readout. @param {number} t @param {number} [fps] */
export function formatTime(t, fps = DEFAULT_FPS) {
	const s = Math.max(0, t);
	const m = Math.floor(s / 60);
	const sec = Math.floor(s % 60);
	const frame = Math.floor((s - Math.floor(s)) * fps + 1e-6);
	return `${m}:${String(sec).padStart(2, '0')}.${String(frame).padStart(2, '0')}`;
}

/** Ruler ticks for a visible window: a major step that keeps labels ~`minPx` apart.
 * @param {number} start @param {number} end @param {number} width px @param {number} [minPx] */
export function rulerTicks(start, end, width, minPx = 60) {
	const span = Math.max(1e-6, end - start);
	const pxPerSec = width / span;
	const steps = [1 / 30, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
	const step = steps.find((s) => s * pxPerSec >= minPx) ?? 600;
	/** @type {number[]} */
	const ticks = [];
	const first = Math.ceil(start / step - 1e-9) * step;
	for (let t = first; t <= end + 1e-9 && ticks.length < 400; t += step)
		ticks.push(Math.round(t * 1000) / 1000 + 0); // + 0: no -0 label
	return { step, ticks };
}
