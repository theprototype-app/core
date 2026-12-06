// 48 S1/S2 — the PURE half of sequences (timeline / cutscene sequencer).
//
// Imports nothing, so the unit layer can run it (vitest.config.ts: the entry rule).
// Everything here is a function of its arguments: normalizing a sequence document,
// what a sequence says at time t, which items a playhead CROSSED between two ticks,
// and the snapping maths the Timeline editor uses. The store, the wire and the player
// live in sequences.js / sequenceSync.js / sequencePlayer.js.
//
// THE DOCUMENT (scene data, keyed by sequence id in the `sequences` store):
//   { id, name, duration (s), fps, autoplay, loop, tracks: Track[], changedAt }
//   Track = { id, kind: 'camera'|'anim'|'audio'|'event', name, muted, items: Item[] }
//   Item  = { id, t (s), dur (s), ...per-kind fields }
//     camera: { camera: uuid, to: uuid|'' , ease: 'linear'|'smooth' } — a SHOT: look
//             through `camera`; with `to`, glide from its pose to that camera's over
//             the shot (a dolly / pan between two marks — the camera-rig shot)
//     anim:   { target: uuid, clip: name ('' = the object's default clip), speed }
//     audio:  { sound: content hash ('' = none yet), name, gain, caption? }
//             53 (A6/A5): `caption` = one line shown while the clip plays to players with Captions
//             on (captions.js); ABSENT when unset, so a captionless document is byte-identical
//     event:  { name } — fires the graph event `name` (On Sequence Event) as the
//             playhead crosses `t`; `dur` is ignored
//     caption: { text, speaker? } — 77 C1: a SUBTITLE cue, on screen while the playhead is
//             inside [t, t+dur) (`captionsAt`); `text` may hold line breaks (≤ 3 lines);
//             `speaker` is ABSENT when unset. Drawn by the caption overlay, the VR strip and
//             the recorder's burn-in; imported/exported as .srt/.vtt (subtitleFormat.js)
// Unknown fields RIDE THROUGH every normalize (the hudSync rule): a newer peer's field
// survives an older peer's edit of the same document.
//
// 68 — PROPERTY tracks (the one keyframe model, curveCore.js):
//   Track = { id, kind: 'prop', name, muted, target: uuid, path, type, keys: Key[], raw?, items: [] }
//   `path` is a key into the allowlisted registry (propTracks.js); `type` is the curve type
//   the path animates with; `keys` are curveCore keys in SEQUENCE seconds; `raw` is the
//   content-addressed recording a take was reduced from (RawRef, rides through). A prop
//   track has no items; shots, crossings and live items skip it.
// 77 (the cut) — two more kinds and a few OPTIONAL item fields (absent when unset, so an
// older document stays byte-identical):
//   video:  { src: content hash, name, media: 'video'|'image', in (source s), srcDur (source
//             length, 0 = unknown), gain (the clip's own sound), fit: 'cover'|'contain',
//             opacity } — a clip or a still that covers the frame while it runs; the track
//             nearer the TOP of the list draws on top
//   title:  { text, sub, preset, align?, color?, size?, y? } — a title / lower third (troika)
//   any item with a length: `in` (where its source starts: a clip's frame, an anim clip's
//             or a sound's offset — what a split leaves on the right half), `trans` (how it
//             comes IN: {kind: 'crossfade'|'fade'|'dip'|'wipe', dur, color?, dir?}; absent =
//             a cut) and `fadeOut` (seconds of fade at its end)
//   camera: `b0`/`b1` = the slice of the glide this shot covers (a split glide keeps moving)
//   Sequence: `markers: [{id, t, name}]` — ruler marks the edit tools snap to
// OLDER PEERS (≤ 1.43) coerce an unknown kind to `event` and zero its items' `dur`, and that
// build is already out there, so the NEW side carries the migration: a video/title track also
// writes its kind as `ext` and every item its length as `len` (unknown fields ride an old
// normalize), and `{kind: 'event', ext: 'video'}` arriving back is revived here.
//
// 68 — UNKNOWN track kinds are kept OPAQUE (they used to coerce to `event`, so an older peer
// editing a sequence would have broken a newer peer's track). Only id/name/muted/items are
// made safe; the rest rides through verbatim, and the player and editor skip the track.

import { normalizeCurve, isCurveType, sampleCurve } from './curveCore.js';

export const TRACK_KINDS = /** @type {const} */ (['camera', 'anim', 'audio', 'event', 'prop', 'caption', 'video', 'title']);

/** The kinds the editor's Add-track menu offers (a prop track is made by recording or by
 *  "Animate a property", which pick its target and path). */
export const ADDABLE_KINDS = /** @type {const} */ (['camera', 'anim', 'audio', 'event', 'caption', 'video', 'title']);

export const TRACK_LABELS = /** @type {Record<string, string>} */ ({
	camera: 'Camera',
	anim: 'Animation',
	audio: 'Audio',
	event: 'Event',
	prop: 'Property',
	caption: 'Captions',
	video: 'Video',
	title: 'Title'
});

/** 77 C1: a cue's text cap and line cap (an .srt line wraps on screen; three is the subtitle norm's limit) */
export const CAPTION_TEXT_MAX = 300;
export const CAPTION_LINES_MAX = 3;

/** 77: the kinds an older peer turns into `event` — written with the `ext` / `len` mirrors */
export const CUT_KINDS = /** @type {const} */ (['video', 'title']);

/** 77: how an item comes in; absent = a cut */
export const TRANSITIONS = /** @type {const} */ (['crossfade', 'fade', 'dip', 'wipe']);
export const WIPE_DIRS = /** @type {const} */ (['left', 'right', 'up', 'down']);

export const DEFAULT_DURATION = 10;
export const MIN_DURATION = 0.1;
export const MAX_DURATION = 3600;
export const DEFAULT_FPS = 30;
/** the shortest item a drag may leave behind */
export const MIN_ITEM = 1 / 30;
/** The event every sequence fires when it reaches its end (a non-looping run). */
export const END_EVENT = 'end';

/** @param {any} v @param {number} d */
export function num(v, d) {
	const n = Number(v);
	return Number.isFinite(n) ? n : d;
}

/** @param {number} v @param {number} lo @param {number} hi */
export function clamp(v, lo, hi) {
	return Math.min(hi, Math.max(lo, v));
}

/** @param {any} v */
function str(v) {
	return typeof v === 'string' ? v : '';
}

/** A short random id with a readable prefix. @param {string} prefix */
export function newId(prefix) {
	return prefix + '-' + Math.random().toString(36).slice(2, 10);
}

/** @param {string} kind */
export function isTrackKind(kind) {
	return /** @type {readonly string[]} */ (TRACK_KINDS).includes(kind);
}

/** The length a new item of this kind gets. @param {string} kind */
export function defaultItemDur(kind) {
	return kind === 'event' ? 0 : kind === 'camera' || kind === 'title' ? 3 : kind === 'video' ? 4 : 2;
}

/** @param {string} kind */
function isCutKind(kind) {
	return /** @type {readonly string[]} */ (CUT_KINDS).includes(kind);
}

/** 77: a well-formed transition, or undefined (= a cut) @param {any} raw @param {number} dur */
export function normalizeTrans(raw, dur) {
	if (!raw || typeof raw !== 'object') return undefined;
	const kind = /** @type {readonly string[]} */ (TRANSITIONS).includes(raw.kind) ? raw.kind : '';
	if (!kind) return undefined;
	/** @type {any} */
	const out = { ...raw, kind, dur: clamp(num(raw.dur, 0.5), MIN_ITEM, Math.max(MIN_ITEM, dur)) };
	if (kind === 'dip') out.color = raw.color === 'white' ? 'white' : 'black';
	else delete out.color;
	if (kind === 'wipe') out.dir = /** @type {readonly string[]} */ (WIPE_DIRS).includes(raw.dir) ? raw.dir : 'left';
	else delete out.dir;
	return out;
}

/** the optional fields every item with a length may carry (absent stays absent)
 * @param {any} r @param {any} base */
function withCutFields(r, base) {
	const out = { ...base };
	delete out.in;
	delete out.trans;
	delete out.fadeOut;
	const at = Math.max(0, num(r.in, 0));
	if (at > 0) out.in = at;
	const trans = normalizeTrans(r.trans, base.dur);
	if (trans) out.trans = trans;
	const fade = clamp(num(r.fadeOut, 0), 0, base.dur);
	if (fade > 0) out.fadeOut = fade;
	// 77 K4: a sound's volume curve (curveCore keys in item seconds, 0..2); an empty one is no field
	delete out.vol;
	if (Array.isArray(r.vol) && r.vol.length) out.vol = normalizeCurve('number', r.vol).map((k) => ({ ...k, v: clamp(k.v, 0, 2) }));
	return out;
}

/**
 * @param {string} kind @param {any} raw
 * @returns {any} a well-formed item (unknown fields kept)
 */
export function normalizeItem(kind, raw) {
	const r = raw && typeof raw === 'object' ? raw : {};
	// 77: an older peer zeroed a cut item's dur as an event; `len` is the length it kept
	const len = isCutKind(kind) ? num(r.len, NaN) : NaN;
	const dur = kind === 'event' ? 0 : Math.max(MIN_ITEM, num(Number.isFinite(len) && !(num(r.dur, 0) > 0) ? len : r.dur, defaultItemDur(kind)));
	const base = {
		...r,
		id: str(r.id) || newId('it'),
		t: Math.max(0, num(r.t, 0)),
		dur
	};
	if (kind === 'event') return { ...base, name: str(r.name) || 'event' };
	const cut = withCutFields(r, base);
	if (kind === 'camera') {
		/** @type {any} */
		const shot = {
			...cut,
			camera: str(r.camera),
			to: str(r.to),
			ease: r.ease === 'linear' ? 'linear' : 'smooth'
		};
		delete shot.b0;
		delete shot.b1;
		const b0 = clamp(num(r.b0, 0), 0, 1);
		const b1 = clamp(num(r.b1, 1), 0, 1);
		if (b0 !== 0 || b1 !== 1) Object.assign(shot, { b0, b1 });
		return shot;
	}
	if (kind === 'anim')
		return {
			...cut,
			target: str(r.target),
			clip: str(r.clip),
			speed: clamp(num(r.speed, 1) || 1, 0.1, 4)
		};
	if (kind === 'audio')
		return { ...cut, sound: str(r.sound), name: str(r.name), gain: clamp(num(r.gain, 1), 0, 2) };
	if (kind === 'caption') {
		const out = { ...base, text: cleanCueText(r.text) };
		if (str(r.speaker).trim()) out.speaker = str(r.speaker).trim().slice(0, 60);
		else delete out.speaker;
		return out;
	}
	if (kind === 'video')
		return {
			...cut,
			src: str(r.src),
			name: str(r.name),
			media: r.media === 'image' ? 'image' : 'video',
			srcDur: Math.max(0, num(r.srcDur, 0)),
			gain: clamp(num(r.gain, 1), 0, 2),
			fit: r.fit === 'contain' ? 'contain' : 'cover',
			opacity: clamp(num(r.opacity, 1), 0, 1),
			len: dur
		};
	if (kind === 'title')
		return {
			...cut,
			text: typeof r.text === 'string' ? r.text.slice(0, 500) : 'Title',
			sub: str(r.sub).slice(0, 500),
			preset: str(r.preset) || 'title',
			len: dur
		};
	return { ...base, name: str(r.name) || 'event' };
}

/** A cue's text: line breaks kept (≤ CAPTION_LINES_MAX, each trimmed), capped. @param {any} v */
export function cleanCueText(v) {
	return str(v)
		.replace(/\r\n?/g, '\n')
		.split('\n')
		.map((l) => l.replace(/\s+/g, ' ').trim())
		.filter(Boolean)
		.slice(0, CAPTION_LINES_MAX)
		.join('\n')
		.slice(0, CAPTION_TEXT_MAX);
}

/**
 * Break a cue into rows of at most `max` characters, at spaces where it can (a hard break
 * inside one over-long word), keeping its own line breaks. Pure.
 * @param {string} text @param {number} max @returns {string[]}
 */
export function splitCaption(text, max) {
	/** @type {string[]} */
	const rows = [];
	for (const line of String(text ?? '').split('\n')) {
		let row = '';
		for (const word of line.split(' ').filter(Boolean)) {
			let w = word;
			while (w.length > max) {
				if (row) rows.push(row);
				rows.push(w.slice(0, max));
				w = w.slice(max);
				row = '';
			}
			if (!row) row = w;
			else if (row.length + 1 + w.length <= max) row += ' ' + w;
			else {
				rows.push(row);
				row = w;
			}
		}
		if (row) rows.push(row);
	}
	return rows;
}

/** @param {any} raw @returns {any} */
export function normalizeTrack(raw) {
	const r = raw && typeof raw === 'object' ? raw : {};
	if (typeof r.kind === 'string' && r.kind && !isTrackKind(r.kind)) {
		// a newer peer's kind: opaque, kept verbatim (its items are not ours to normalize)
		return {
			...r,
			id: str(r.id) || newId('tr'),
			name: str(r.name) || r.kind,
			muted: !!r.muted,
			items: Array.isArray(r.items) ? r.items : []
		};
	}
	if (r.kind === 'prop') {
		const type = isCurveType(r.type) ? r.type : 'number';
		return {
			...r,
			id: str(r.id) || newId('tr'),
			kind: 'prop',
			name: str(r.name) || TRACK_LABELS.prop,
			muted: !!r.muted,
			target: str(r.target),
			path: str(r.path),
			type,
			keys: normalizeCurve(type, r.keys),
			items: []
		};
	}
	// 77: an older peer's `event` coercion of one of our cut tracks — revive it
	const kind = r.kind === 'event' && isCutKind(r.ext) ? r.ext : isTrackKind(r.kind) ? r.kind : 'event';
	const items = (Array.isArray(r.items) ? r.items : []).map((/** @type {any} */ it) =>
		normalizeItem(kind, it)
	);
	items.sort((/** @type {any} */ a, /** @type {any} */ b) => a.t - b.t);
	/** @type {any} */
	const track = {
		...r,
		id: str(r.id) || newId('tr'),
		kind,
		name: str(r.name) || TRACK_LABELS[kind],
		muted: !!r.muted,
		items
	};
	if (isCutKind(kind)) track.ext = kind;
	return track;
}

/** 77: does the frame need the cut runtime (clips, titles, transitions)? Lives here, not in
 * cutCore, so the player's boot-graph import stays this small module. @param {any} seq */
export function hasCutContent(seq) {
	for (const tr of seq?.tracks ?? []) {
		if (tr.kind === 'video' || tr.kind === 'title') {
			if (tr.items.length) return true;
			continue;
		}
		if (tr.kind === 'camera') for (const it of tr.items) if (it.trans || it.fadeOut) return true;
	}
	return false;
}

/** 77: ruler markers, sorted; undefined when there are none (absent stays absent) @param {any} raw */
export function normalizeMarkers(raw) {
	if (!Array.isArray(raw) || !raw.length) return undefined;
	const out = raw
		.filter((m) => m && typeof m === 'object')
		.slice(0, 200)
		.map((m) => ({ ...m, id: str(m.id) || newId('mk'), t: Math.max(0, num(m.t, 0)), name: str(m.name).slice(0, 80) }));
	out.sort((a, b) => a.t - b.t || a.id.localeCompare(b.id));
	return out.length ? out : undefined;
}

/** @param {any} raw @returns {any} */
export function normalizeSequence(raw) {
	const r = raw && typeof raw === 'object' ? raw : {};
	const markers = normalizeMarkers(r.markers);
	/** @type {any} */
	const out = {
		...r,
		id: str(r.id) || newId('seq'),
		name: str(r.name) || 'Sequence',
		duration: clamp(num(r.duration, DEFAULT_DURATION), MIN_DURATION, MAX_DURATION),
		fps: clamp(Math.round(num(r.fps, DEFAULT_FPS)), 1, 120),
		autoplay: !!r.autoplay,
		loop: !!r.loop,
		tracks: (Array.isArray(r.tracks) ? r.tracks : []).map(normalizeTrack),
		changedAt: num(r.changedAt, 0)
	};
	if (markers) out.markers = markers;
	else delete out.markers;
	return out;
}

/** A sequence name that is not taken yet: "Sequence", "Sequence 2", …
 * @param {string[]} taken @param {string} [base] */
export function uniqueName(taken, base = 'Sequence') {
	const set = new Set(taken.map((n) => n.toLowerCase()));
	if (!set.has(base.toLowerCase())) return base;
	for (let i = 2; i < 1000; i++) if (!set.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
	return `${base} ${Date.now()}`;
}

/** Find a sequence by id, falling back to a case-insensitive NAME (a node authored by
 * name, or one whose sequence was deleted and re-made under the same name).
 * @param {Record<string, any>} all @param {string} ref */
export function findSequence(all, ref) {
	const key = String(ref ?? '').trim();
	if (!key) return null;
	if (all[key]) return all[key];
	const lower = key.toLowerCase();
	return Object.values(all).find((s) => String(s?.name ?? '').toLowerCase() === lower) ?? null;
}

// boot-diet-195: the EVALUATION + snapping half (shotAt, playheadAt, liveItems, propsAt, snapTime,
// rulerTicks...) is sequenceEval.js: only the player and the Timeline use it, and it loads with them.

/**
 * 77 C1: the subtitle cues on screen at t — every unmuted caption track's items covering t
 * (start inclusive, end exclusive, so back-to-back cues never show together), in track order.
 * Pure: the overlay, the VR strip and a frame-exact burn-in all read it.
 * @param {any} seq @param {number} t
 * @returns {{id: string, text: string, speaker?: string}[]}
 */
export function captionsAt(seq, t) {
	/** @type {{id: string, text: string, speaker?: string}[]} */
	const out = [];
	for (const track of seq?.tracks ?? []) {
		if (track.kind !== 'caption' || track.muted) continue;
		for (const item of track.items ?? [])
			if (item.text && t >= item.t && t < item.t + item.dur)
				out.push(item.speaker ? { id: item.id, text: item.text, speaker: item.speaker } : { id: item.id, text: item.text });
	}
	return out;
}

/** The prop track animating `path` on `target`, if any. @param {any} seq @param {string} target @param {string} path */
export function propTrackOf(seq, target, path) {
	return seq?.tracks?.find((/** @type {any} */ tr) => tr.kind === 'prop' && tr.target === target && tr.path === path) ?? null;
}
