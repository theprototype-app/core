// Roadmap 107 part 2 T1 (lane 107b-timeline) — THE PURE HALF of the `timeline` tools: a tool's spec ->
// a sequence document, an edit of one, the answers a list gives, and keys for a whole object (the
// Animation panel's authored clip) with easing. Imports only pure leaves (sequenceCore, curveCore,
// curveEdit, propTracks), so tests/unit/timelineCore.test.js runs it in node.
//
// Every write the tools make is ONE document per call: create / edit build the whole next sequence
// here and timelineTools.js writes it with the Timeline's own setter (setSequence: one `seq` message a
// 1.84 peer applies, one `seq` undo entry). key_object builds the whole next clip and writes it with
// the Animation panel's setter (one `animdata` message, one `anim` undo entry).
//
// What the store needs from the scene comes in `ctx` (resolvers), so nothing here reads a store:
//   ctx.object(ref)  -> {uuid, name, camera?: boolean} | null     a uuid or an exact name
//   ctx.sound(ref)   -> {hash, name} | null                       a Library sound by name or hash
//   ctx.media(ref)   -> {hash, name, kind} | null                 77: a Library video or image (a video track's clip)
//   ctx.value(uuid, path) -> the property's value now (curve units) | null (does not apply)
//   ctx.nameOf(uuid) -> a display name ('' when gone)

import { normalizeSequence, normalizeTrack, normalizeItem, newId, uniqueName, clamp, findSequence, MIN_DURATION, MAX_DURATION, TRANSITIONS } from '../sequenceCore.js';
import { contentEnd } from '../sequenceEval.js';
import { insertKey, normalizeCurve, widthOf } from '../curveCore.js';
import { applyPreset } from '../curveEdit.js';
import { resolvePath, propType } from '../propTracks.js';
import { styleChannels } from './animStyleCore.js';

/** the one ease vocabulary of the tools (both keyframe systems) */
export const EASES = /** @type {const} */ (['linear', 'smooth', 'ease-in', 'ease-out', 'ease-in-out', 'overshoot', 'anticipate', 'stepped', 'bounce']);

/** tool ease -> curveEdit preset (Timeline property keys) */
const CURVE_PRESET = /** @type {Record<string, string>} */ ({
	linear: 'linear',
	smooth: 'auto',
	'ease-in': 'easeIn',
	'ease-out': 'easeOut',
	'ease-in-out': 'easeInOut',
	overshoot: 'overshoot',
	anticipate: 'anticipate',
	stepped: 'stepped',
	bounce: 'bounce'
});

/** tool ease -> the Animation panel's cubic-bezier (authored keys; stepped and bounce insert keys) */
export const EASE_BEZIER = /** @type {Record<string, number[]>} */ ({
	linear: [0, 0, 1, 1],
	smooth: [0.25, 0.1, 0.25, 1],
	'ease-in': [0.42, 0, 1, 1],
	'ease-out': [0, 0, 0.58, 1],
	'ease-in-out': [0.42, 0, 0.58, 1],
	overshoot: [0.34, 1.56, 0.64, 1],
	anticipate: [0.36, 0, 0.66, -0.56]
});

/** the kinds a tool names, -> the document's kind */
const KIND_OF = /** @type {Record<string, string>} */ ({ camera: 'camera', shot: 'camera', shots: 'camera', anim: 'anim', clip: 'anim', clips: 'anim', animation: 'anim', audio: 'audio', sound: 'audio', event: 'event', events: 'event', property: 'prop', prop: 'prop', caption: 'caption', captions: 'caption', subtitle: 'caption', subtitles: 'caption', title: 'title', titles: 'title', video: 'video', videos: 'video' });

/** 77: the title looks a title item may wear (lib/cut/titlePresets.js ids) */
const TITLE_PRESET_IDS = ['title', 'lower', 'caption', 'corner', 'end'];
/** 77: how an item comes in (sequenceCore TRANSITIONS), and its fade out — on any item with a length */
/** @param {any} raw @param {string} where */
function cutSpec(raw, where) {
	const out = /** @type {any} */ ({});
	if (raw.trans !== undefined && raw.trans !== null) {
		const tr = typeof raw.trans === 'string' ? { kind: raw.trans } : raw.trans;
		if (!tr || !TRANSITIONS.includes(tr.kind)) refuse(where + '.trans: ' + TRANSITIONS.join(', ') + ' (or {kind, dur, color?, dir?}); null = a cut');
		out.trans = { ...tr, ...(tr.dur !== undefined ? { dur: num(tr.dur, where + '.trans.dur') } : {}) };
	}
	if (raw.fadeOut !== undefined && raw.fadeOut !== null) out.fadeOut = num(raw.fadeOut, where + '.fadeOut');
	if (raw.in !== undefined) out.in = num(raw.in, where + '.in');
	// 77 K4: a sound's volume curve, [{t (item seconds), v (0..2 x gain)}], linear between keys; null / [] = none
	if (Array.isArray(raw.vol) && raw.vol.length) {
		if (raw.vol.length > MAX_KEYS) refuse(where + '.vol: at most ' + MAX_KEYS + ' keys');
		out.vol = raw.vol.map((/** @type {any} */ k, /** @type {number} */ n) => ({ t: num(k?.t, where + '.vol[' + n + '].t'), v: num(k?.v, where + '.vol[' + n + '].v'), i: 'linear' }));
	} else if (raw.vol !== undefined && raw.vol !== null && !Array.isArray(raw.vol)) refuse(where + '.vol: a list of {t, v} (seconds into the item, level 0..2)');
	return out;
}

/** 77 K4: a track's mix role in the tool's words: voice (dialogue) and duck (0..1, true = 0.3, false = off) @param {any} raw @param {string} where */
function mixSpec(raw, where) {
	const out = /** @type {any} */ ({});
	if (raw.voice !== undefined) out.voice = !!raw.voice;
	if (raw.duck !== undefined && raw.duck !== null) out.duck = typeof raw.duck === 'boolean' ? raw.duck : Math.min(1, Math.max(0, num(raw.duck, where + '.duck')));
	return out;
}

/** how many items / keys one call may write (a tool call is a sentence, not a recording) */
export const MAX_ITEMS = 200;

/** an ease the tools take: a name of the nine, or four numbers (a curve of the model's own: x 0..1, y -2..3) @param {any} v @param {string} where */
function curveOrName(v, where) {
	if (typeof v === 'string' && (/** @type {readonly string[]} */ (EASES)).includes(v)) return v;
	if (Array.isArray(v) && v.length === 4 && v.every(isNum)) return [clamp(v[0], 0, 1), clamp(v[1], -2, 3), clamp(v[2], 0, 1), clamp(v[3], -2, 3)];
	return refuse(where + ': ' + EASES.join(', ') + ', or four numbers [x1, y1, x2, y2]');
}
export const MAX_KEYS = 400;

const r3 = (/** @type {number} */ v) => Math.round(v * 1000) / 1000 + 0;
const DEG = Math.PI / 180;

/** @param {any} v */
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** a refusal the tool returns as it is @param {string} msg */
class Refusal extends Error {}
/** @param {string} msg @returns {never} */
function refuse(msg) {
	throw new Refusal(msg);
}

/**
 * Run a builder; a Refusal becomes {error}. @template T @param {() => T} fn @returns {T | {error: string}}
 */
export function attempt(fn) {
	try {
		return fn();
	} catch (e) {
		if (e instanceof Refusal) return { error: e.message };
		throw e;
	}
}

// ---------------------------------------------------------------- property paths

/**
 * A tool's property path -> the registry's, and how a tool value becomes a curve value. Rotation is
 * DEGREES at the tool (as the Timeline shows it) and radians / a quaternion in the document;
 * `rotation` = [x, y, z] degrees keys the quaternion track Film writes.
 * @param {string} path @returns {{path: string, type: string, toCurve: (v: any) => any, fromCurve: (v: any) => any}}
 */
export function toolPath(path) {
	const raw = String(path ?? '').trim();
	if (raw === 'rotation') return { path: 'quaternion', type: 'quat', toCurve: (v) => eulerDegToQuat(v), fromCurve: (v) => quatToEulerDeg(v) };
	if (raw === 'fov' || raw === 'lens') return toolPath('camera.fov');
	const p = resolvePath(raw);
	if (!p) refuse('path "' + raw + '" cannot be keyed on the Timeline. Paths: position, position.x|y|z, rotation ([x, y, z] degrees), rotation.x|y|z (degrees), scale, visible, camera.fov, camera.focus, camera.aperture, camera.roll, camera.exposure, constraint.<id>.weight');
	const type = propType(p);
	if (/^rotation\.[xyz]$/.test(p)) return { path: p, type, toCurve: (v) => num(v, p) * DEG, fromCurve: (v) => r3(v / DEG) };
	if (type === 'step') return { path: p, type, toCurve: (v) => (v === true || v === 1 || v === '1' ? 1 : v === false || v === 0 || v === '0' ? 0 : refuse(p + ' takes true or false')), fromCurve: (v) => !!v };
	if (type === 'vec3') return { path: p, type, toCurve: (v) => vec3(v, p), fromCurve: (v) => v.map(r3) };
	return { path: p, type, toCurve: (v) => num(v, p), fromCurve: (v) => (isNum(v) ? r3(v) : v) };
}

/** @param {any} v @param {string} what */
function num(v, what) {
	const n = Number(v);
	if (v === null || v === '' || typeof v === 'boolean' || !Number.isFinite(n)) refuse(what + ' takes a number (got ' + JSON.stringify(v) + ')');
	return n;
}

/** @param {any} v @param {string} what */
function vec3(v, what) {
	if (isNum(v)) return [v, v, v]; // a uniform scale
	if (!Array.isArray(v) || v.length < 3 || !v.slice(0, 3).every(isNum)) refuse(what + ' takes [x, y, z] (got ' + JSON.stringify(v) + ')');
	return v.slice(0, 3).map(Number);
}

/** XYZ Euler degrees -> [x, y, z, w] (three's 'XYZ' order) @param {any} v */
export function eulerDegToQuat(v) {
	const [x, y, z] = vec3(v, 'rotation').map((d) => (d * DEG) / 2);
	const c1 = Math.cos(x), c2 = Math.cos(y), c3 = Math.cos(z);
	const s1 = Math.sin(x), s2 = Math.sin(y), s3 = Math.sin(z);
	return [s1 * c2 * c3 + c1 * s2 * s3, c1 * s2 * c3 - s1 * c2 * s3, c1 * c2 * s3 + s1 * s2 * c3, c1 * c2 * c3 - s1 * s2 * s3];
}

/** [x, y, z, w] -> XYZ Euler degrees (three's setFromRotationMatrix, 'XYZ') @param {number[]} q */
export function quatToEulerDeg(q) {
	const [x, y, z, w] = q;
	const m11 = 1 - 2 * (y * y + z * z), m12 = 2 * (x * y - z * w), m13 = 2 * (x * z + y * w);
	const m22 = 1 - 2 * (x * x + z * z), m23 = 2 * (y * z - x * w);
	const m32 = 2 * (y * z + x * w), m33 = 1 - 2 * (x * x + y * y);
	const ey = Math.asin(clamp(m13, -1, 1));
	let ex, ez;
	if (Math.abs(m13) < 0.9999999) {
		ex = Math.atan2(-m23, m33);
		ez = Math.atan2(-m12, m11);
	} else {
		ex = Math.atan2(m32, m22);
		ez = 0;
	}
	return [ex, ey, ez].map((r) => r3(r / DEG));
}

// ---------------------------------------------------------------- items and tracks

/** @param {any} v @param {string} what */
function time(v, what) {
	const t = num(v ?? 0, what);
	if (t < 0) refuse(what + ' must be 0 or more seconds');
	return t;
}

/** @param {string} kind */
function kindOf(kind) {
	const k = KIND_OF[String(kind ?? '').toLowerCase()];
	if (!k) refuse('track kind "' + kind + '": camera (shots), clip (an object\'s animation), audio, event, property, caption (subtitles), title or video');
	return k;
}

/**
 * One item as the document stores it, from the tool's words.
 * @param {string} kind document kind @param {any} raw @param {any} ctx @param {string} where for errors
 */
export function itemFromSpec(kind, raw, ctx, where) {
	if (!raw || typeof raw !== 'object') refuse(where + ': an item is an object');
	const base = { t: time(raw.t ?? raw.at, where + '.t'), ...(raw.dur !== undefined || raw.length !== undefined ? { dur: num(raw.dur ?? raw.length, where + '.dur') } : {}) };
	if (kind === 'camera') {
		const cam = ctx.object(raw.camera);
		if (!cam) refuse(where + ': no object "' + raw.camera + '" (a shot names a camera object by uuid or name)');
		if (!cam.camera) refuse(where + ': "' + cam.name + '" is not a camera (a shot needs a camera object)');
		let to = '';
		if (raw.to) {
			const t2 = ctx.object(raw.to);
			if (!t2?.camera) refuse(where + '.to: "' + raw.to + '" is not a camera');
			to = t2.uuid;
		}
		const ease = raw.ease === undefined ? 'smooth' : raw.ease;
		if (ease !== 'smooth' && ease !== 'linear') refuse(where + '.ease: a shot glides smooth or linear');
		// 110: a shot list's beat id and its words ride the shot (the Timeline shows them; kept by every edit)
		const story = raw.beat ? { beat: String(raw.beat).slice(0, 40), ...(raw.note ? { note: String(raw.note).slice(0, 300) } : {}) } : {};
		return normalizeItem('camera', { ...base, ...cutSpec(raw, where), camera: cam.uuid, to, ease, ...story });
	}
	if (kind === 'anim') {
		const o = ctx.object(raw.object ?? raw.target);
		if (!o) refuse(where + ': no object "' + (raw.object ?? raw.target) + '" (pass its uuid or exact name)');
		const clip = String(raw.clip ?? '');
		if (clip && ctx.clipNames && !ctx.clipNames(o.uuid).includes(clip)) {
			const has = ctx.clipNames(o.uuid);
			refuse(where + ': "' + o.name + '" has no clip "' + clip + '"' + (has.length ? ' (it has: ' + has.join(', ') + ')' : ' (it has no clips yet: key it with keys, or put a Library clip on it with edit_clip assign)'));
		}
		return normalizeItem('anim', { ...base, target: o.uuid, clip, ...(raw.speed !== undefined ? { speed: num(raw.speed, where + '.speed') } : {}) });
	}
	if (kind === 'audio') {
		const caption = raw.caption === undefined ? undefined : String(raw.caption).slice(0, 200);
		// 110: a caption with no sound is a subtitle (the player shows it, sequencePlayer startAudio)
		const s = !raw.sound && caption ? { hash: '', name: '' } : ctx.sound(raw.sound);
		if (!s) refuse(where + ': no sound "' + raw.sound + '" in the Library (assets upload or effects sound put one there; a caption alone needs no sound)');
		return normalizeItem('audio', { ...base, sound: s.hash, name: s.name, ...(raw.gain !== undefined ? { gain: num(raw.gain, where + '.gain') } : {}), ...(caption ? { caption } : {}), ...cutSpec(raw, where) });
	}
	// 77 C1: a subtitle cue
	if (kind === 'caption') {
		const text = String(raw.text ?? raw.caption ?? '').trim();
		if (!text) refuse(where + ': a caption cue needs text');
		return normalizeItem('caption', { ...base, text, ...(raw.speaker ? { speaker: String(raw.speaker) } : {}) });
	}
	// 77 cut-a: a title / lower third over the frame
	if (kind === 'title') {
		const preset = raw.preset === undefined ? 'title' : String(raw.preset);
		if (!TITLE_PRESET_IDS.includes(preset)) refuse(where + '.preset: ' + TITLE_PRESET_IDS.join(', '));
		return normalizeItem('title', { ...base, ...cutSpec(raw, where), text: String(raw.text ?? 'Title'), sub: String(raw.sub ?? ''), preset });
	}
	// 77 cut-a: a clip or a still from the Library (it covers the frame while it runs)
	if (kind === 'video') {
		const m = ctx.media?.(raw.clip ?? raw.src ?? raw.video ?? raw.file);
		if (!m) refuse(where + ': no video or image "' + (raw.clip ?? raw.src ?? '') + '" in the Library (Timeline ▸ Import clip…, or assets upload puts one there)');
		const look = /** @type {any} */ ({});
		if (raw.fit !== undefined) look.fit = raw.fit === 'contain' ? 'contain' : 'cover';
		if (raw.opacity !== undefined) look.opacity = num(raw.opacity, where + '.opacity');
		if (raw.gain !== undefined) look.gain = num(raw.gain, where + '.gain');
		return normalizeItem('video', { ...base, ...cutSpec(raw, where), src: m.hash, name: m.name, media: m.kind === 'image' ? 'image' : 'video', ...look });
	}
	const name = String(raw.name ?? raw.event ?? '').trim();
	if (!name) refuse(where + ': an event needs a name (an On Sequence Event node hears it)');
	return normalizeItem('event', { t: base.t, name: name.slice(0, 80) });
}

/**
 * A property track's keys from the tool's [{t, v, ease}]: inserted the curve editor's way, eased with
 * its presets, marked as the person's own (src 'user', so a Film retake keeps them).
 * @param {{path: string, type: string, toCurve: (v: any) => any}} p @param {any[]} keys @param {any[]} [into] @param {string} [where]
 */
export function propKeys(p, keys, into = [], where = 'keys') {
	if (!Array.isArray(keys) || !keys.length) refuse(where + ': [{t, v, ease}] (at least one key)');
	if (keys.length > MAX_KEYS) refuse(where + ': at most ' + MAX_KEYS + ' keys in one call');
	let out = normalizeCurve(p.type, into);
	/** @type {[number, string][]} */
	const eased = [];
	// a camera move's arc (cameraMoves.js) brings its own handles: set once every key is there, or each insert clamps
	// them to a segment that is not final
	/** @type {[number, any][]} */
	const arcs = [];
	keys.forEach((k, i) => {
		if (!k || typeof k !== 'object') refuse(where + '[' + i + ']: {t, v, ease}');
		const t = time(k.t, where + '[' + i + '].t');
		const v = p.toCurve(k.v ?? k.value);
		out = insertKey(p.type, out, t, v, { src: 'user' });
		if (p.type === 'vec3' && k.in && k.out) arcs.push([t, { h: 'free', in: k.in, out: k.out }]);
		if (k.ease !== undefined) {
			if (!CURVE_PRESET[k.ease]) refuse(where + '[' + i + '].ease: ' + EASES.join(', '));
			eased.push([t, k.ease]);
		}
	});
	if (arcs.length) {
		const at = new Map(arcs);
		out = normalizeCurve(p.type, out.map((k) => ({ ...k, ...at.get(k.t) })));
	}
	for (const [t, ease] of eased) {
		const key = out.find((k) => Math.abs(k.t - t) < 1e-6);
		if (key) out = applyPreset(p.type, out, [key.id], CURVE_PRESET[ease]);
	}
	return out;
}

/**
 * One track as the document stores it.
 * @param {any} raw @param {any} ctx @param {string} where
 */
export function trackFromSpec(raw, ctx, where) {
	if (!raw || typeof raw !== 'object') refuse(where + ': a track is {kind, items} or {kind: "property", object, path, keys}');
	const kind = kindOf(raw.kind);
	const name = raw.name === undefined ? '' : String(raw.name).slice(0, 80);
	if (kind === 'prop') {
		const o = ctx.object(raw.object ?? raw.target);
		if (!o) refuse(where + ': no object "' + (raw.object ?? raw.target) + '"');
		const p = toolPath(raw.path);
		if (ctx.value(o.uuid, p.path) === null) refuse(where + ': ' + p.path + ' does not apply to "' + o.name + '"' + (p.path.startsWith('camera.') ? ' (it is not a camera)' : ''));
		const keys = propKeys(p, raw.keys, [], where + '.keys');
		return normalizeTrack({ kind: 'prop', name, muted: !!raw.muted, target: o.uuid, path: p.path, type: p.type, keys, ...(ctx.keepPlain ? { style: { plain: plainKeys(raw.keys) } } : {}), ...(raw.story ? { story: true } : {}) });
	}
	const list = raw.items ?? raw.shots ?? raw.clips ?? raw.events ?? [];
	if (!Array.isArray(list)) refuse(where + '.items: a list');
	return normalizeTrack({ kind, name, muted: !!raw.muted, items: list.map((it, i) => itemFromSpec(kind, it, ctx, where + '.items[' + i + ']')), ...(raw.story ? { story: true } : {}), ...(kind === 'audio' || kind === 'video' ? mixSpec(raw, where) : {}) });
}

/** 110: a property track's keys as written (the tool's [{t, v, ease}]), kept so a style can be taken off @param {any[]} keys */
export function plainKeys(keys) {
	return keys.map((k) => ({ t: Number(k.t), v: k.v ?? k.value, ...(k.ease !== undefined ? { ease: k.ease } : {}) }));
}

/** 110: merge newly written keys into a styled track's kept ones (same time = replaced) @param {any[]} plain @param {any[]} keys @param {boolean} replace */
export function mergePlain(plain, keys, replace) {
	const add = plainKeys(keys);
	const kept = replace ? [] : plain.filter((k) => !add.some((a) => Math.abs(a.t - k.t) < 1e-6));
	return [...kept, ...add].sort((a, b) => a.t - b.t);
}

/** the sequence-level fields a tool may set @param {any} set @param {string} where */
function seqFields(set, where) {
	if (set === undefined) return {};
	if (!set || typeof set !== 'object') refuse(where + ': {name, duration, fps, autoplay, loop}');
	/** @type {any} */
	const out = {};
	if (set.name !== undefined) {
		const n = String(set.name).trim();
		if (!n) refuse(where + '.name is empty');
		out.name = n.slice(0, 80);
	}
	if (set.duration !== undefined) out.duration = clamp(num(set.duration, where + '.duration'), MIN_DURATION, MAX_DURATION);
	if (set.fps !== undefined) out.fps = num(set.fps, where + '.fps');
	if (set.autoplay !== undefined) out.autoplay = !!set.autoplay;
	if (set.loop !== undefined) out.loop = !!set.loop;
	return out;
}

/** @param {any} seq */
function countItems(seq) {
	return seq.tracks.reduce((/** @type {number} */ n, /** @type {any} */ tr) => n + (tr.items?.length ?? 0) + (tr.keys?.length ?? 0), 0);
}

/**
 * create_sequence: a whole new document. `duration` left out = long enough for what it holds (at
 * least the Timeline's default 10 s).
 * @param {any} args @param {Record<string, any>} all the sequences now @param {any} ctx
 * @returns {{id: string, doc: any}}
 */
export function buildSequence(args, all, ctx) {
	const a = args && typeof args === 'object' ? args : {};
	const fields = seqFields({ name: a.name, duration: a.duration, fps: a.fps, autoplay: a.autoplay, loop: a.loop }, 'create');
	const taken = Object.values(all).map((s) => String(s.name));
	if (fields.name && taken.some((n) => n.toLowerCase() === fields.name.toLowerCase())) refuse('a sequence called "' + fields.name + '" exists: edit it, or pick another name');
	const tracks = (Array.isArray(a.tracks) ? a.tracks : a.tracks === undefined ? [] : refuse('tracks: a list')).map((/** @type {any} */ t, /** @type {number} */ i) => trackFromSpec(t, ctx, 'tracks[' + i + ']'));
	const id = newId('seq');
	const doc = normalizeSequence({ id, ...fields, name: fields.name ?? uniqueName(taken), tracks });
	if (countItems(doc) > MAX_ITEMS + MAX_KEYS) refuse('too much for one call: at most ' + MAX_ITEMS + ' items');
	if (fields.duration === undefined) doc.duration = clamp(Math.max(10, Math.ceil(contentEnd(doc) * 10) / 10), MIN_DURATION, MAX_DURATION);
	return { id, doc };
}

/** find a track by id or (case-insensitive) name @param {any} seq @param {any} ref */
function trackRef(seq, ref) {
	const key = String(ref ?? '').trim();
	const hit = seq.tracks.find((/** @type {any} */ tr) => tr.id === key) ?? seq.tracks.find((/** @type {any} */ tr) => String(tr.name).toLowerCase() === key.toLowerCase());
	if (!hit) refuse('no track "' + key + '" in "' + seq.name + '" (tracks: ' + (seq.tracks.map((/** @type {any} */ t) => t.name + ' ' + t.id).join(', ') || 'none') + ')');
	return hit;
}

/**
 * edit_sequence: the next document from the current one. ONE result, so the tool writes it once (one
 * message, one undo step). Order: set, remove, change, add, fit.
 * @param {any} seq the current document @param {any} args @param {Record<string, any>} all @param {any} ctx
 * @returns {{doc: any, added: string[], removed: string[], changed: string[]}}
 */
export function editSequenceDoc(seq, args, all, ctx) {
	const a = args && typeof args === 'object' ? args : {};
	const doc = structuredClone(seq);
	const fields = seqFields(a.set, 'set');
	if (fields.name && Object.values(all).some((s) => s.id !== seq.id && String(s.name).toLowerCase() === fields.name.toLowerCase())) refuse('a sequence called "' + fields.name + '" exists');
	Object.assign(doc, fields);
	/** @type {string[]} */
	const removed = [];
	/** @type {string[]} */
	const changed = [];
	/** @type {string[]} */
	const added = [];
	for (const id of a.remove === undefined ? [] : Array.isArray(a.remove) ? a.remove : refuse('remove: a list of track or item ids')) {
		const key = String(id);
		const before = doc.tracks.length;
		doc.tracks = doc.tracks.filter((/** @type {any} */ tr) => tr.id !== key);
		if (doc.tracks.length < before) {
			removed.push(key);
			continue;
		}
		let hit = false;
		for (const tr of doc.tracks) {
			const n = tr.items.length;
			tr.items = tr.items.filter((/** @type {any} */ it) => it.id !== key);
			if (tr.items.length < n) hit = true;
		}
		if (!hit) refuse('remove: no track or item "' + key + '" in "' + seq.name + '" (list {sequence} shows the ids)');
		removed.push(key);
	}
	const changes = a.change === undefined ? [] : Array.isArray(a.change) ? a.change : refuse('change: a list of {id, ...fields}');
	changes.forEach((/** @type {any} */ c, /** @type {number} */ i) => {
		const where = 'change[' + i + ']';
		const key = String(c?.id ?? '');
		const tr = doc.tracks.find((/** @type {any} */ t) => t.id === key);
		if (tr) {
			if (c.name !== undefined) tr.name = String(c.name).slice(0, 80);
			if (c.muted !== undefined) tr.muted = !!c.muted;
			if (c.voice !== undefined || c.duck !== undefined) {
				if (tr.kind !== 'audio' && tr.kind !== 'video') refuse(where + ': voice / duck go on an audio or video track');
				Object.assign(tr, mixSpec(c, where));
				if (c.duck === null) tr.duck = false;
			}
			if (c.keys !== undefined) {
				if (tr.kind !== 'prop') refuse(where + ': keys go on a property track');
				const p = toolPathForTrack(tr);
				tr.keys = propKeys(p, c.keys, c.replace === true ? [] : tr.keys, where + '.keys');
				if (Array.isArray(tr.style?.plain)) tr.style.plain = mergePlain(tr.style.plain, c.keys, c.replace === true);
			}
			changed.push(key);
			return;
		}
		for (const t of doc.tracks) {
			const at = t.items.findIndex((/** @type {any} */ it) => it.id === key);
			if (at < 0) continue;
			const cur = t.items[at];
			const merged = { ...publicItem(t.kind, cur), ...stripId(c) };
			const next = itemFromSpec(t.kind, merged, ctx, where);
			t.items[at] = { ...cur, ...next, id: cur.id };
			if (c.caption === '' || c.caption === null) delete t.items[at].caption;
			// 77: null takes a transition / fade off (a cut again)
			if (c.trans === null) delete t.items[at].trans;
			if (c.fadeOut === null || c.fadeOut === 0) delete t.items[at].fadeOut;
			if (c.vol === null || (Array.isArray(c.vol) && !c.vol.length)) delete t.items[at].vol;
			changed.push(key);
			return;
		}
		refuse(where + ': no track or item "' + key + '" (list {sequence} shows the ids)');
	});
	const adds = a.add === undefined ? [] : Array.isArray(a.add) ? a.add : refuse('add: a list of tracks, or {track, items} / {track, keys}');
	adds.forEach((/** @type {any} */ spec, /** @type {number} */ i) => {
		const where = 'add[' + i + ']';
		if (spec?.track !== undefined && spec.kind === undefined) {
			const tr = trackRef(doc, spec.track);
			if (tr.kind === 'prop') {
				if (!spec.keys) refuse(where + ': a property track takes keys');
				tr.keys = propKeys(toolPathForTrack(tr), spec.keys, tr.keys, where + '.keys');
				if (Array.isArray(tr.style?.plain)) tr.style.plain = mergePlain(tr.style.plain, spec.keys, false);
				changed.push(tr.id);
				return;
			}
			const list = spec.items ?? spec.shots ?? spec.clips ?? spec.events;
			if (!Array.isArray(list) || !list.length) refuse(where + '.items: the items to put on "' + tr.name + '"');
			for (const [n, it] of list.entries()) {
				const item = itemFromSpec(tr.kind, it, ctx, where + '.items[' + n + ']');
				tr.items.push(item);
				added.push(item.id);
			}
			tr.items.sort((/** @type {any} */ x, /** @type {any} */ y) => x.t - y.t);
			return;
		}
		const track = trackFromSpec(spec, ctx, where);
		doc.tracks.push(track);
		added.push(track.id);
	});
	if (a.fit === true) doc.duration = clamp(Math.max(MIN_DURATION, Math.ceil(contentEnd(doc) * 100) / 100), MIN_DURATION, MAX_DURATION);
	const next = normalizeSequence({ ...doc, id: seq.id });
	if (countItems(next) > MAX_ITEMS * 10) refuse('this sequence would hold too much');
	return { doc: next, added, removed, changed };
}

/** @param {any} c */
function stripId(c) {
	const { id: _id, ...rest } = c ?? {};
	return rest;
}

/** the tool path of a property track already in a document @param {any} tr */
function toolPathForTrack(tr) {
	return tr.path === 'quaternion' ? toolPath('rotation') : toolPath(tr.path);
}

/** 77: an item's transition / fade / source start, in the tool's words @param {any} it */
function cutOf(it) {
	return { ...(it.trans ? { trans: it.trans } : {}), ...(it.fadeOut ? { fadeOut: it.fadeOut } : {}), ...(it.in ? { in: it.in } : {}), ...(it.vol?.length ? { vol: it.vol.map((/** @type {any} */ k) => ({ t: r3(k.t), v: r3(k.v) })) } : {}) };
}

/** an item in the tool's words (the shape itemFromSpec reads back) @param {string} kind @param {any} it */
function publicItem(kind, it) {
	if (kind === 'caption') return { t: it.t, dur: it.dur, text: it.text, ...(it.speaker ? { speaker: it.speaker } : {}) };
	if (kind === 'title') return { t: it.t, dur: it.dur, text: it.text, sub: it.sub, preset: it.preset, ...cutOf(it) };
	if (kind === 'video') return { t: it.t, dur: it.dur, clip: it.src, fit: it.fit, opacity: it.opacity, gain: it.gain, ...cutOf(it) };
	if (kind === 'camera') return { t: it.t, dur: it.dur, camera: it.camera, ...(it.to ? { to: it.to } : {}), ease: it.ease };
	if (kind === 'anim') return { t: it.t, dur: it.dur, object: it.target, clip: it.clip, speed: it.speed };
	if (kind === 'audio') return { t: it.t, dur: it.dur, sound: it.sound, gain: it.gain, ...(it.caption ? { caption: it.caption } : {}), ...cutOf(it) };
	return { t: it.t, name: it.name };
}

// ---------------------------------------------------------------- answers

/**
 * One sequence as list answers it. `full` adds every item and key (names, not only uuids).
 * @param {any} seq @param {(uuid: string) => string} nameOf @param {{full?: boolean, playing?: boolean}} [opts]
 */
export function describeSequence(seq, nameOf, opts = {}) {
	const s = normalizeSequence(seq);
	const out = /** @type {any} */ ({ id: s.id, name: s.name, duration: r3(s.duration), fps: s.fps, autoplay: s.autoplay, loop: s.loop });
	if (opts.playing) out.previewing = true;
	const end = contentEnd(s);
	if (end > s.duration + 1e-6) out.note = 'items run past the end (' + r3(end) + ' s): edit {fit: true} grows it';
	// 110: the sheet it wears and the shot list it was made from (whole only in the full view)
	if (s.style?.sheet) out.style = opts.full ? { ...(s.style.name ? { name: s.style.name } : {}), ...(s.style.from ? { from: s.style.from } : {}), sheet: s.style.sheet } : s.style.name || s.style.from || 'a style sheet';
	if (s.shots) out.shots = opts.full ? s.shots : (s.shots.beats?.length ?? 0) + ' beats';
	if (opts.full && s.story) out.story = { camera: s.story.camera, standins: s.story.standins ?? [] };
	if (!opts.full) {
		out.tracks = s.tracks.map((/** @type {any} */ tr) => ({ id: tr.id, kind: tr.kind === 'anim' ? 'clip' : tr.kind === 'prop' ? 'property' : tr.kind, name: tr.name, ...(tr.kind === 'prop' ? { keys: tr.keys.length } : { items: tr.items.length }) }));
		return out;
	}
	out.tracks = s.tracks.map((/** @type {any} */ tr) => {
		const head = { id: tr.id, kind: tr.kind === 'anim' ? 'clip' : tr.kind === 'prop' ? 'property' : tr.kind, name: tr.name, ...(tr.muted ? { muted: true } : {}), ...(tr.story ? { story: true } : {}), ...(tr.voice ? { voice: true } : {}), ...(tr.duck != null && tr.duck !== false ? { duck: tr.duck === true ? 0.3 : tr.duck } : {}), ...(tr.style?.made ? { fromStyle: true } : tr.style?.plain ? { styled: tr.style.plain.length + ' keys as written' } : {}) };
		if (tr.kind === 'prop') {
			const p = toolPathForTrack(tr);
			return { ...head, object: tr.target, objectName: nameOf(tr.target) || '(gone)', path: tr.path === 'quaternion' ? 'rotation' : tr.path, keys: tr.keys.map((/** @type {any} */ k) => ({ t: r3(k.t), v: p.fromCurve(k.v) })) };
		}
		if (!['camera', 'anim', 'audio', 'event', 'caption', 'title', 'video'].includes(tr.kind)) return { ...head, note: 'a newer kind of track: kept as it is' };
		return {
			...head,
			items: tr.items.map((/** @type {any} */ it) => {
				const base = { id: it.id, t: r3(it.t), ...(tr.kind === 'event' ? {} : { dur: r3(it.dur) }) };
				if (tr.kind === 'camera') return { ...base, camera: it.camera, cameraName: nameOf(it.camera) || '(gone)', ...(it.to ? { to: it.to, toName: nameOf(it.to) || '(gone)' } : {}), ease: it.ease, ...(it.beat ? { beat: it.beat, note: it.note ?? '' } : {}) };
				if (tr.kind === 'anim') return { ...base, object: it.target, objectName: nameOf(it.target) || '(gone)', clip: it.clip || '(its default clip)', speed: it.speed };
				if (tr.kind === 'audio') return { ...base, sound: it.name || it.sound, gain: it.gain, ...(it.caption ? { caption: it.caption } : {}), ...cutOf(it) };
				// 77: the captions and the cut
				if (tr.kind === 'caption') return { ...base, text: it.text, ...(it.speaker ? { speaker: it.speaker } : {}) };
				if (tr.kind === 'title') return { ...base, text: it.text, ...(it.sub ? { sub: it.sub } : {}), preset: it.preset, ...cutOf(it) };
				if (tr.kind === 'video') return { ...base, clip: it.name || it.src, media: it.media, ...(it.fit !== 'cover' ? { fit: it.fit } : {}), ...(it.opacity !== 1 ? { opacity: it.opacity } : {}), ...cutOf(it) };
				return { ...base, name: it.name };
			})
		};
	});
	return out;
}

/** the sequence a tool names (id or name), or a refusal listing what there is @param {Record<string, any>} all @param {any} ref */
export function sequenceRef(all, ref) {
	const hit = findSequence(all, String(ref ?? ''));
	if (hit) return hit;
	const names = Object.values(all).map((s) => '"' + s.name + '"');
	return refuse(ref ? 'no sequence "' + ref + '"' + (names.length ? ' (there are: ' + names.join(', ') + ')' : ' (the scene has none: create one)') : 'sequence: the id or name of a sequence (list shows them)');
}

// ---------------------------------------------------------------- whole-object keys (authored clips)

/**
 * The tool's key fields -> the Animation panel's channels. A compound field splits into its scalar
 * channels exactly as the panel stores them (rotation in radians, colour 0-1 per component).
 */
export const KEY_FIELDS = /** @type {const} */ (['position', 'rotation', 'scale', 'opacity', 'color', 'visible', 'light', 'fov', 'metalness', 'roughness', 'emissive', 'form', 'deform']);

/** "#rrggbb" or [r, g, b] (0-1, sRGB) -> linear 0-1 components (three's working colour space) @param {any} v */
export function colorToLinear(v) {
	/** @type {number[]} */
	let srgb;
	if (typeof v === 'string' && /^#?[0-9a-f]{6}$/i.test(v.trim())) {
		const h = v.trim().replace('#', '');
		srgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
	} else if (Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every(isNum)) srgb = v.slice(0, 3).map((c) => clamp(Number(c), 0, 1));
	else return refuse('color takes "#rrggbb" or [r, g, b] from 0 to 1');
	return srgb.map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
}

/**
 * One key's fields -> {channel: value} for the panel's channels.
 * @param {any} k @param {string} where @param {string[]} [forms] 111 deform: every form this call keys
 * @returns {Record<string, number>}
 */
export function channelsOfKey(k, where, forms = []) {
	/** @type {Record<string, number>} */
	const out = {};
	// 111 deform: `form: name` = the object IS that form at this instant: its weight 1, every other form
	// this call keys 0 ("rest" = all 0). `deform: {points: {"i": [x, y, z]}}` = raw control-point offsets.
	if (k.form !== undefined) {
		const name = String(k.form).trim().toLowerCase();
		for (const f of forms) out['lat.form.' + f] = f === name ? 1 : 0;
	}
	if (k.deform !== undefined) {
		const pts = k.deform?.points;
		if (!pts || typeof pts !== 'object' || Array.isArray(pts)) refuse(where + '.deform: a preset name, {preset, amount, axis} or {points: {"index": [x, y, z]}}');
		for (const [i, v] of Object.entries(pts)) vec3(v, where + '.deform.points.' + i).forEach((x, c) => (out['lat.' + Number(i) + '.' + 'xyz'[c]] = x));
	}
	if (k.position !== undefined) vec3(k.position, where + '.position').forEach((v, i) => (out['pos.' + 'xyz'[i]] = v));
	if (k.rotation !== undefined) vec3(k.rotation, where + '.rotation').forEach((v, i) => (out['rot.' + 'xyz'[i]] = v * DEG));
	if (k.scale !== undefined) {
		if (isNum(k.scale)) out.scale = k.scale;
		else vec3(k.scale, where + '.scale').forEach((v, i) => (out['scale.' + 'xyz'[i]] = v));
	}
	if (k.opacity !== undefined) out.opacity = clamp(num(k.opacity, where + '.opacity'), 0, 1);
	if (k.color !== undefined) colorToLinear(k.color).forEach((v, i) => (out['color.' + 'rgb'[i]] = v));
	if (k.visible !== undefined) out.visible = k.visible === true || k.visible === 1 ? 1 : k.visible === false || k.visible === 0 ? 0 : refuse(where + '.visible takes true or false');
	if (k.light !== undefined) out['light.intensity'] = Math.max(0, num(k.light, where + '.light'));
	if (k.fov !== undefined) out['camera.fov'] = clamp(num(k.fov, where + '.fov'), 1, 179);
	for (const f of /** @type {const} */ (['metalness', 'roughness'])) if (k[f] !== undefined) out[f] = clamp(num(k[f], where + '.' + f), 0, 1);
	if (k.emissive !== undefined) out.emissive = Math.max(0, num(k.emissive, where + '.emissive'));
	return out;
}

/** what a channel is called in the tool's words @param {string} ch */
export function fieldOfChannel(ch) {
	if (ch.startsWith('pos.')) return 'position';
	if (ch.startsWith('rot.')) return 'rotation';
	if (ch.startsWith('scale')) return 'scale';
	if (ch.startsWith('color.')) return 'color';
	if (ch === 'light.intensity') return 'light';
	if (ch === 'camera.fov') return 'fov';
	if (ch.startsWith('lat.form.')) return 'form';
	if (ch.startsWith('lat.')) return 'deform';
	return ch;
}

/** easeOutBounce's touch-downs and peaks, as curveEdit draws them (fraction of time, of value) */
const BOUNCE = [
	[1 / 2.75, 1, 'touch'],
	[1.5 / 2.75, 0.75, 'peak'],
	[2 / 2.75, 1, 'touch'],
	[2.25 / 2.75, 0.9375, 'peak'],
	[2.5 / 2.75, 1, 'touch'],
	[2.625 / 2.75, 0.984375, 'peak']
];

/**
 * The keys of one channel with their eases made real: a bezier on the key, a held value for stepped
 * (an extra key just before the next), a bounce as the touch-down keys curveEdit inserts.
 * @param {{t: number, v: number, ease: any, made?: string}[]} keys sorted @returns {{t: number, v: number, ease?: number[]}[]}
 */
export function easedKeys(keys) {
	/** @type {{t: number, v: number, ease?: number[], e?: any, made?: string}[]} */
	const out = [];
	// 110: each key keeps the tool's own ease (`e`: a name of the nine or four numbers) and a key an ease or a style
	// made is marked (`made`), so list_clips reads the curve back and never lists a made key as the person's own
	const tag = (/** @type {any} */ k, made = /** @type {string | undefined} */ (undefined)) => ({ e: Array.isArray(k.ease) ? [...k.ease] : k.ease, ...(made ? { made } : k.made ? { made: k.made } : {}) });
	keys.forEach((k, n) => {
		const next = keys[n + 1];
		if (Array.isArray(k.ease)) return void out.push({ t: k.t, v: k.v, ease: [...k.ease], ...tag(k) });
		if (!next || (k.ease !== 'stepped' && k.ease !== 'bounce')) {
			out.push({ t: k.t, v: k.v, ease: [...(EASE_BEZIER[k.ease] ?? EASE_BEZIER['ease-in-out'])], ...tag(k) });
			return;
		}
		const dt = next.t - k.t;
		const dv = next.v - k.v;
		if (k.ease === 'stepped') {
			out.push({ t: k.t, v: k.v, ease: [...EASE_BEZIER.linear], ...tag(k) });
			if (dt > 0.002) out.push({ t: next.t - 0.001, v: k.v, ease: [...EASE_BEZIER.linear], ...tag(k, 'ease') });
			return;
		}
		// bounce: fall in (ease-in) to each touch-down, rise out (ease-out) to each peak
		out.push({ t: k.t, v: k.v, ease: [...EASE_BEZIER['ease-in']], ...tag(k) });
		for (const [ft, fv, kind] of BOUNCE.slice(0, -1)) out.push({ t: k.t + /** @type {number} */ (ft) * dt, v: k.v + /** @type {number} */ (fv) * dv, ease: [...EASE_BEZIER[kind === 'touch' ? 'ease-out' : 'ease-in']], ...tag(k, 'ease') });
		const last = BOUNCE[BOUNCE.length - 1];
		out.push({ t: k.t + /** @type {number} */ (last[0]) * dt, v: k.v + /** @type {number} */ (last[1]) * dv, ease: [...EASE_BEZIER['ease-in']], ...tag(k, 'ease') });
	});
	return out;
}

/** the tool's ease of a stored key: its own `e`, else the name whose curve it is, else the four numbers @param {any} k */
export function easeOfKey(k) {
	if (k.e !== undefined) return k.e;
	if (!Array.isArray(k.ease)) return 'ease-in-out';
	const hit = Object.entries(EASE_BEZIER).find(([, b]) => b.every((x, i) => Math.abs(x - k.ease[i]) < 1e-6));
	return hit ? hit[0] : k.ease.map(r3);
}

/** a clip's plain keys per channel (what was keyed, without what an ease or a style made) @param {any} clip */
export function plainKeysOf(clip) {
	/** @type {Map<string, {t: number, v: number, ease: any}[]>} */
	const per = new Map();
	if (clip?.style?.plain) {
		for (const [ch, list] of Object.entries(clip.style.plain)) per.set(ch, /** @type {any[]} */ (list).map(([t, v, ease]) => ({ t, v, ease })));
		return per;
	}
	for (const tr of clip?.tracks ?? []) per.set(tr.channel, tr.keys.filter((/** @type {any} */ k) => !k.made).map((/** @type {any} */ k) => ({ t: k.t, v: k.v, ease: easeOfKey(k) })));
	return per;
}

/**
 * key_object: the next authored clip of one object. Each channel a key names is REPLACED by the
 * call's keys (the clip's other channels stay, unless `clear`); a channel whose first key comes after
 * 0 s starts from the object's value now (so "fade out from 1 s to 3 s" holds until 1 s). Position
 * keys are where it goes; the panel replays a movement from where the object stands when it plays
 * (relative to the first key), so a moved object still runs the same path from its new place.
 * @param {any} clip the clip now (null = a new one) @param {any} spec the tool's args
 * @param {{value: (channel: string) => number, applies: (channel: string) => boolean, name: string, uuid?: string, tags?: string[]}} obj
 * @returns {{clip: any, channels: string[], fields: string[], style?: any}}
 */
export function buildAuthoredClip(clip, spec, obj) {
	const keys = spec.keys === undefined && spec.style !== undefined && clip ? [] : spec.keys;
	if (!Array.isArray(keys) || (!keys.length && !(spec.style !== undefined && clip))) refuse('keys: [{t, position | rotation | scale | opacity | color | visible | light | fov | metalness | roughness | emissive, ease}]');
	if (keys.length > MAX_KEYS) refuse('keys: at most ' + MAX_KEYS + ' in one call');
	/** @type {Map<string, {t: number, v: number, ease: any}[]>} */
	const per = new Map();
	// 111 deform: the forms this call keys (a key naming one sets the others to 0)
	const forms = [...new Set(keys.map((/** @type {any} */ k) => (typeof k?.form === 'string' ? k.form.trim().toLowerCase() : '')).filter((/** @type {string} */ f) => f && f !== 'rest'))];
	keys.forEach((/** @type {any} */ k, /** @type {number} */ i) => {
		const where = 'keys[' + i + ']';
		if (!k || typeof k !== 'object') refuse(where + ': {t, ...values, ease}');
		const t = time(k.t, where + '.t');
		const ease = curveOrName(k.ease === undefined ? (spec.ease ?? 'ease-in-out') : k.ease, where + '.ease');
		const values = channelsOfKey(k, where, forms);
		if (!Object.keys(values).length) refuse(where + ': no value to key (' + KEY_FIELDS.join(', ') + ')');
		for (const [ch, v] of Object.entries(values)) {
			if (!obj.applies(ch)) refuse(where + ': ' + fieldOfChannel(ch) + ' does not apply to "' + obj.name + '"' + (ch.startsWith('lat.form.') ? ' (it has no form "' + ch.slice(9) + '": shape_form {op: "save"} first, or key deform: "squash")' : ch.startsWith('lat.') ? ' (no such control point: its lattice is smaller, or it has none)' : ch === 'light.intensity' ? ' (it is not a light)' : ch === 'camera.fov' ? ' (it is not a perspective camera)' : ' (it has no material for it)'));
			const list = per.get(ch) ?? [];
			const same = list.findIndex((x) => Math.abs(x.t - t) < 1e-4);
			if (same >= 0) list[same] = { t, v, ease };
			else list.push({ t, v, ease });
			per.set(ch, list);
		}
	});
	const base = clip && !spec.clear ? structuredClone(clip) : { name: 'Movement', tracks: [], duration: 2, loop: 'loop' };
	for (const [ch, list] of per) {
		list.sort((a, b) => a.t - b.t);
		if (list[0].t > 1e-4) list.unshift({ t: 0, v: obj.value(ch), ease: list[0].ease === 'stepped' ? 'stepped' : 'linear' });
	}
	// 110: the style sheet. `spec.style` = a checked sheet (readStyle), null = take it off; left out = a clip that
	// wears one re-applies it to its new plain keys
	const wearing = clip && !spec.clear ? clip.style ?? null : null;
	const sheet = spec.style === undefined ? wearing?.sheet ?? null : spec.style?.sheet ?? null;
	/** @type {any} */
	let styled = null;
	let play = per;
	if (sheet || (spec.style === null && wearing)) {
		// the whole clip's plain keys: this call's channels replace theirs, the others stay as they were keyed
		const all = clip && !spec.clear ? plainKeysOf(clip) : new Map();
		for (const [ch, list] of per) all.set(ch, list.map(({ t, v, ease }) => ({ t, v, ease })));
		play = all;
		if (sheet) {
			styled = styleChannels(all, sheet, { name: obj.name, uuid: obj.uuid, tags: obj.tags, scale: obj.applies('scale.x') ? ['scale.x', 'scale.y', 'scale.z'].map(obj.value) : null });
			play = styled.per;
			base.style = { sheet, ...(spec.style?.name ?? wearing?.name ? { name: spec.style?.name ?? wearing?.name } : {}), ...(spec.style?.from ?? (spec.style === undefined ? wearing?.from : undefined) ? { from: spec.style?.from ?? wearing?.from } : {}), plain: Object.fromEntries([...all].map(([ch, l]) => [ch, l.map((/** @type {any} */ k) => [k.t, k.v, k.ease])])) };
			// held motion: the pose changes every holdFrames frames of fps (the clip's STEP is that rate, in poses a second)
			if (styled.holdFrames > 0) base.step = Math.max(1, Math.round((styled.fps ?? base.fps ?? 24) / styled.holdFrames));
			else delete base.step;
		} else {
			delete base.style;
			delete base.step;
		}
		// channels the style made (squash) and no longer makes go
		base.tracks = base.tracks.filter((/** @type {any} */ tr) => play.has(tr.channel));
	}
	let end = 0;
	for (const [ch, list] of play) {
		const made = easedKeys(list);
		end = Math.max(end, made[made.length - 1].t);
		const track = { id: 'k' + Math.random().toString(36).slice(2, 10), channel: ch, keys: made };
		const at = base.tracks.findIndex((/** @type {any} */ tr) => tr.channel === ch);
		if (at >= 0) base.tracks[at] = { ...track, id: base.tracks[at].id };
		else base.tracks.push(track);
	}
	if (spec.name !== undefined) base.name = String(spec.name).trim().slice(0, 80) || base.name;
	if (spec.duration !== undefined) base.duration = Math.max(0.05, num(spec.duration, 'duration'));
	else base.duration = Math.max(clip && !spec.clear ? Number(base.duration) || 0 : 0, end, 0.05);
	if (spec.loop !== undefined) {
		const loop = spec.loop === true ? 'loop' : spec.loop === false ? 'once' : String(spec.loop);
		if (!['loop', 'once', 'pingpong'].includes(loop)) refuse('loop: loop, once or pingpong');
		base.loop = loop;
	}
	return { clip: base, channels: [...per.keys()], fields: [...new Set([...per.keys()].map(fieldOfChannel))], ...(styled ? { style: styled.report } : {}) };
}

/**
 * An authored clip in the tool's words (list_clips): channels back as the key fields, rotation in
 * degrees; values rounded. @param {string} id @param {any} clip @param {boolean} active
 */
export function describeAuthoredClip(id, clip, active) {
	/** @type {Record<string, any[]>} */
	const fields = {};
	for (const tr of clip.tracks ?? []) {
		const f = fieldOfChannel(tr.channel);
		const deg = tr.channel.startsWith('rot.');
		// 110: each key as [t, v, ease] (the curve to the next key: a name, or four numbers); keys an ease (bounce,
		// stepped) or a style sheet made are counted, not listed as the person's own
		const own = tr.keys.filter((/** @type {any} */ k) => !k.made);
		const made = tr.keys.length - own.length;
		(fields[f] ??= []).push({ channel: tr.channel, keys: own.map((/** @type {any} */ k) => [r3(k.t), r3(deg ? k.v / DEG : k.v), easeOfKey(k)]), ...(made ? { madeKeys: made } : {}) });
	}
	const st = clip.style ? { style: { ...(clip.style.name ? { name: clip.style.name } : {}), ...(clip.style.from ? { from: clip.style.from } : {}), sheet: clip.style.sheet } } : {};
	return { clip: clip.name, id, kind: 'keys', duration: r3(clip.duration), loop: clip.loop, ...(clip.step ? { step: clip.step } : {}), ...(active ? { default: true } : {}), ...st, ...(clip.markers?.length ? { markers: clip.markers.map((/** @type {any} */ m) => ({ t: r3(m.t), name: m.name })) } : {}), channels: fields };
}

/**
 * A `.tpanim`'s contents in the tool's words: the facts and every track (which node, which property,
 * how many keys, over which times). `track` = one track's keys too (values rounded; rotation as XYZ
 * degrees), at most `MAX_KEYS`.
 * @param {any} tp a decoded TpClip @param {{track?: number}} [opts]
 */
export function describeClipFile(tp, opts = {}) {
	const nodeName = (/** @type {number} */ i) => {
		if (tp.humanoid) for (const [bone, n] of Object.entries(tp.humanoid)) if (n === i) return bone;
		return tp.nodes[i]?.name ?? '#' + i;
	};
	const tracks = tp.tracks.map((/** @type {any} */ tr, /** @type {number} */ i) => ({
		track: i,
		node: nodeName(tr.node),
		property: tr.path === 'translation' ? 'position' : tr.path,
		keys: tr.times.length,
		from: r3(tr.times[0] ?? 0),
		to: r3(tr.times[tr.times.length - 1] ?? 0),
		...(tr.interp && tr.interp !== 'LINEAR' ? { interpolation: tr.interp.toLowerCase() } : {})
	}));
	const out = /** @type {any} */ ({
		clip: tp.name,
		duration: r3(tp.duration),
		fps: tp.fps,
		frames: tp.frames,
		loop: tp.loop,
		rootMotion: tp.rootMotion,
		humanoid: !!tp.humanoid,
		bones: tp.humanoid ? Object.keys(tp.humanoid).length : tp.nodes.length,
		...(tp.provenance ? { madeBy: tp.provenance.tool ?? undefined, from: tp.provenance.source ?? undefined } : {}),
		tracks: tracks.length > 120 ? tracks.slice(0, 120) : tracks,
		...(tracks.length > 120 ? { more: tracks.length - 120 + ' more tracks: ask for one by number (track)' } : {})
	});
	if (opts.track !== undefined) {
		const tr = tp.tracks[Number(opts.track)];
		if (!tr) refuse('track ' + opts.track + ': this clip has tracks 0 to ' + (tp.tracks.length - 1));
		const w = tr.path === 'rotation' ? 4 : 3;
		const n = Math.min(tr.times.length, MAX_KEYS);
		/** @type {any[]} */
		const keys = [];
		for (let k = 0; k < n; k++) {
			const v = Array.from(tr.values.slice(k * w, k * w + w));
			keys.push([r3(tr.times[k]), w === 4 ? quatToEulerDeg(/** @type {number[]} */ (v)) : v.map(r3)]);
		}
		out.keys = { track: Number(opts.track), node: nodeName(tr.node), property: tr.path === 'translation' ? 'position' : tr.path === 'rotation' ? 'rotation (XYZ degrees)' : tr.path, keys, ...(tr.times.length > n ? { more: tr.times.length - n } : {}) };
	}
	return out;
}

/**
 * Edit one track of a `.tpanim` (a new clip; the caller saves it as a new file, the clip tools' rule):
 * the tool's [[t, value], ...] replace the track's keys, LINEAR between them. A rotation is XYZ degrees,
 * a position / scale [x, y, z] in the file's units. The clip's length grows to the last key.
 * @param {any} tp a decoded TpClip @param {number} index @param {any[]} keys @returns {any} the new TpClip
 */
export function withTrackKeys(tp, index, keys) {
	const tr = tp.tracks[Number(index)];
	if (!tr) refuse('track ' + index + ': this clip has tracks 0 to ' + (tp.tracks.length - 1));
	if (!Array.isArray(keys) || keys.length < 1) refuse('keys: [[t, value], ...] (list_clips {file, track} shows them)');
	if (keys.length > MAX_KEYS) refuse('keys: at most ' + MAX_KEYS);
	const rot = tr.path === 'rotation';
	const rows = keys.map((/** @type {any} */ k, /** @type {number} */ i) => {
		if (!Array.isArray(k) || k.length < 2) refuse('keys[' + i + ']: [t, value]');
		const t = time(k[0], 'keys[' + i + '][0]');
		const v = rot ? eulerDegToQuat(k[1]) : vec3(k[1], 'keys[' + i + '][1]');
		return /** @type {[number, number[]]} */ ([t, v]);
	});
	rows.sort((a, b) => a[0] - b[0]);
	for (let i = 1; i < rows.length; i++) if (rows[i][0] - rows[i - 1][0] < 1e-6) refuse('keys: two keys at ' + rows[i][0] + ' s');
	const w = rot ? 4 : 3;
	const times = new Float32Array(rows.map((r) => r[0]));
	const values = new Float32Array(rows.length * w);
	rows.forEach((r, i) => values.set(r[1], i * w));
	const { inT: _i, outT: _o, ...rest } = tr;
	const tracks = tp.tracks.map((/** @type {any} */ x, /** @type {number} */ i) => (i === Number(index) ? { ...rest, times, values, interp: 'LINEAR' } : x));
	const duration = Math.max(tp.duration, rows[rows.length - 1][0]);
	return { ...tp, tracks, duration, frames: Math.round(duration * tp.fps) };
}

export { widthOf };

/** 111 deform-motion: a position channel's axis index @type {Record<string, number>} */
export const POS_AXIS = { 'pos.x': 0, 'pos.y': 1, 'pos.z': 2 };

/**
 * 111 deform-motion (`key_object {space: 'relative'}`): position keys as offsets from where the object stands, made
 * absolute. A key whose position is not three numbers is left for buildAuthoredClip to refuse.
 * @param {any} keys @param {number[]} stands
 */
export function relativeKeys(keys, stands) {
	if (!Array.isArray(keys)) return keys;
	const ok = (/** @type {any} */ p) => Array.isArray(p) && p.length === 3 && p.every((v) => typeof v === 'number' && Number.isFinite(v));
	return keys.map((k) => (k && ok(k.position) ? { ...k, position: k.position.map((/** @type {number} */ v, /** @type {number} */ i) => v + stands[i]) } : k));
}

/**
 * 111 deform-motion: a replay adds (key - first key) to where the object stands (animationPreview R1), so absolute
 * keys need the object AT the first key. The position this call's keys start at, or null when it already stands
 * there or the call keys no position (a key after 0 s gets a 0 s key at where it stands, which is absolute already).
 * @param {{clip: any, channels: string[]}} built @param {number[]} stands @returns {number[] | null}
 */
export function startOfClip(built, stands) {
	const to = [...stands];
	let moves = false;
	for (const tr of built.clip.tracks) {
		const i = POS_AXIS[tr.channel];
		if (i === undefined || !built.channels.includes(tr.channel)) continue;
		const first = tr.keys[0];
		if (first && first.t <= 1e-4 && Math.abs(first.v - stands[i]) > 1e-6) {
			to[i] = first.v;
			moves = true;
		}
	}
	return moves ? to : null;
}
