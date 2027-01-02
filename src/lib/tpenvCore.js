// tpenv-v1: SCENE LOOKS AS FILES. The pure half (a LEAF: imports nothing, so every rule here is unit-tested
// with plain objects; tests/unit/tpenvCore.test.js).
//
// A .tpenv file is JSON:
//
//   { "tpenv": 1,
//     "look":  { "preset": "sunset", "exposure": 1 }          the look the scene opens with
//     "looks": { "Dusk": { ...payload }, "Night": { "preset": "night" } } }   named looks
//
// A payload is the environment preset payload environment.js renders (background, gradient, fog, hemi, sun,
// hdri, exposure, lights, label), or {"preset": "<built-in key>"} to name a built-in.
//
// Two files, layered: the project's `global.tpenv` (an Explorer text item, this device's library) and the
// scene's own `<scene>.tpenv` (saved in the scene, sent to peers). A look name resolves SCENE, then PROJECT,
// then BUILT-IN (resolveLook). A scene whose file says nothing about its look opens with the project's look.
//
// EVERYTHING here that reads a file is a VALIDATOR: a .tpenv can come from a peer (the scene's looks ride the
// environment message and the handshake) or from a hand edit in the Code tab, so it is data, never trusted:
// bounded sizes, known keys only, finite clamped numbers, short strings. Whatever does not pass is dropped,
// with a line in `problems`.

export const TPENV_VERSION = 1;
export const TPENV_EXT = 'tpenv';
export const PROJECT_TPENV = 'global.tpenv';
/** the most named looks one file holds */
export const MAX_LOOKS = 32;
/** the longest look name */
export const MAX_LOOK_NAME = 60;
/** the largest .tpenv text read (bytes of JSON, roughly) */
export const MAX_TPENV_CHARS = 64 * 1024;
/** the largest named-looks map kept anywhere (file, wire, .tpscene, autosave), as compact JSON characters */
export const MAX_LOOKS_CHARS = MAX_TPENV_CHARS;
/** extra environment lights a payload may carry */
export const MAX_LIGHTS = 16;
/** the longest blend a Set look preset node runs, in seconds */
export const MAX_BLEND = 60;

const MAX_STRING = 200;
const NUM_LIMIT = 1e6;

/** known payload keys and how each is read */
const COLOR = 'color';
const NUM = 'num';
const BOOL = 'bool';
const STR = 'str';
const VEC3 = 'vec3';

/** @type {Record<string, Record<string, string>>} the sub-objects a payload may hold, by key */
const SHAPES = {
	fog: { color: COLOR, near: NUM, far: NUM, density: NUM, base: NUM, thickness: NUM, kind: STR, fit: BOOL },
	hemi: { sky: COLOR, ground: COLOR, intensity: NUM },
	sun: { color: COLOR, intensity: NUM, position: VEC3, castShadow: BOOL },
	gradient: { top: COLOR, bottom: COLOR },
	ground: { color: COLOR, roughness: NUM, fade: NUM },
	hdri: {
		src: STR,
		name: STR,
		hash: STR,
		background: BOOL,
		blur: NUM,
		intensity: NUM,
		rotation: NUM,
		quality: STR,
		minQuality: STR,
		toneMapping: STR
	}
};
const LIGHT = { id: STR, kind: STR, color: COLOR, groundColor: COLOR, intensity: NUM, position: VEC3, castShadow: BOOL, name: STR };
const LIGHT_KINDS = ['hemisphere', 'directional', 'point', 'spot', 'ambient'];
/** top-level payload keys besides the SHAPES ones */
/** @type {Record<string, string>} */
const TOP = { label: STR, basedOn: STR, background: COLOR, exposure: NUM, pro: BOOL, preset: STR, stars: BOOL };

/** a colour: hex (#rgb .. #rrggbbaa) or a CSS name / rgb() in a short string @param {unknown} v */
function colorOf(v) {
	if (typeof v !== 'string') return undefined;
	const s = v.trim();
	if (s.length > 40) return undefined;
	if (/^#[0-9a-f]{3,8}$/i.test(s) || /^[a-z]{3,24}$/i.test(s) || /^(rgb|hsl)a?\([0-9.,%\s]+\)$/i.test(s)) return s;
	return undefined;
}
/** @param {unknown} v */
function numOf(v) {
	if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
	return Math.max(-NUM_LIMIT, Math.min(NUM_LIMIT, v));
}
/** @param {unknown} v */
function strOf(v) {
	return typeof v === 'string' ? v.slice(0, MAX_STRING) : undefined;
}
/** @param {unknown} v */
function vec3Of(v) {
	if (!Array.isArray(v) || v.length !== 3) return undefined;
	const out = v.map(numOf);
	return out.every((n) => n !== undefined) ? out : undefined;
}
/** @param {string} kind @param {unknown} v */
function readField(kind, v) {
	if (kind === COLOR) return colorOf(v);
	if (kind === NUM) return numOf(v);
	if (kind === BOOL) return typeof v === 'boolean' ? v : undefined;
	if (kind === STR) return strOf(v);
	if (kind === VEC3) return vec3Of(v);
	return undefined;
}

/** @param {unknown} v */
function isPlain(v) {
	return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * Read one object against its shape: known keys only.
 * @param {any} obj @param {Record<string, string>} shape @param {string} where @param {string[]} problems
 */
function readShape(obj, shape, where, problems) {
	/** @type {Record<string, any>} */
	const out = {};
	for (const [key, value] of Object.entries(obj)) {
		const kind = shape[key];
		if (!kind) {
			problems.push(`${where}.${key}: unknown key, left out`);
			continue;
		}
		const read = readField(kind, value);
		if (read === undefined) problems.push(`${where}.${key}: not a ${kind === VEC3 ? '[x, y, z]' : kind === NUM ? 'number' : kind}, left out`);
		else out[key] = read;
	}
	return out;
}

/** names that would reach an object's prototype are never keys @param {string} name */
function safeName(name) {
	return name !== '__proto__' && name !== 'constructor' && name !== 'prototype';
}

/**
 * Validate one look payload. Returns null when nothing usable is left.
 * @param {unknown} raw @param {string} [where] @param {string[]} [problems]
 * @returns {Record<string, any> | null}
 */
export function sanitizePayload(raw, where = 'look', problems = []) {
	if (!isPlain(raw)) {
		problems.push(`${where}: not an object, left out`);
		return null;
	}
	/** @type {Record<string, any>} */
	const out = {};
	for (const [key, value] of Object.entries(/** @type {any} */ (raw))) {
		if (key === 'lights') {
			if (!Array.isArray(value)) {
				problems.push(`${where}.lights: not a list, left out`);
				continue;
			}
			if (value.length > MAX_LIGHTS) problems.push(`${where}.lights: more than ${MAX_LIGHTS}, the rest left out`);
			out.lights = value
				.slice(0, MAX_LIGHTS)
				.filter(isPlain)
				.map((l, i) => readShape(l, LIGHT, `${where}.lights[${i}]`, problems))
				.filter((l) => LIGHT_KINDS.includes(l.kind));
			continue;
		}
		if (SHAPES[key]) {
			if (value === null) out[key] = null;
			else if (isPlain(value)) out[key] = readShape(value, SHAPES[key], `${where}.${key}`, problems);
			else problems.push(`${where}.${key}: not an object, left out`);
			continue;
		}
		const kind = TOP[key];
		if (!kind) {
			problems.push(`${where}.${key}: unknown key, left out`);
			continue;
		}
		const read = readField(kind, value);
		if (read === undefined) problems.push(`${where}.${key}: not a ${kind === NUM ? 'number' : kind}, left out`);
		else out[key] = read;
	}
	if (out.exposure !== undefined) out.exposure = Math.max(0, Math.min(20, out.exposure));
	return Object.keys(out).length ? out : null;
}

/** a look name as kept: trimmed, bounded, never a prototype key @param {unknown} name */
export function lookNameOf(name) {
	if (typeof name !== 'string') return '';
	const n = name.trim().slice(0, MAX_LOOK_NAME);
	return n && safeName(n) ? n : '';
}

/**
 * Validate a named-looks map ({name: payload}). Received from a peer or read from a file: same rules.
 * @param {unknown} raw @param {string[]} [problems]
 * @returns {Record<string, Record<string, any>>}
 */
export function sanitizeLooks(raw, problems = []) {
	/** @type {Record<string, Record<string, any>>} */
	const out = Object.create(null);
	if (raw == null) return { ...out };
	if (!isPlain(raw)) {
		problems.push('looks: not an object, left out');
		return { ...out };
	}
	let count = 0;
	for (const [rawName, payload] of Object.entries(/** @type {any} */ (raw))) {
		const name = lookNameOf(rawName);
		if (!name) {
			problems.push(`looks: a look with no usable name, left out`);
			continue;
		}
		if (count >= MAX_LOOKS) {
			problems.push(`looks: more than ${MAX_LOOKS}, "${name}" and the rest left out`);
			break;
		}
		const p = sanitizePayload(payload, `looks.${name}`, problems);
		if (!p) continue;
		out[name] = p;
		if (looksChars(out) > MAX_LOOKS_CHARS) {
			delete out[name];
			problems.push(`looks: more than ${MAX_LOOKS_CHARS} characters, "${name}" and the rest left out`);
			break;
		}
		count++;
	}
	return { ...out };
}

/** a named-looks map's size as compact JSON (what MAX_LOOKS_CHARS bounds); with a look, the whole file's written size
 * @param {Record<string, any>} looks @param {any} [look] */
export function looksChars(looks, look) {
	return look === undefined ? JSON.stringify(looks).length : serializeTpenv({ look, looks }).length;
}

/**
 * Read a .tpenv text. Never throws: bad JSON gives ok false and a problem line.
 * @param {string} text
 * @returns {{ok: boolean, look: Record<string, any> | null, looks: Record<string, Record<string, any>>, problems: string[]}}
 */
export function parseTpenv(text) {
	/** @type {string[]} */
	const problems = [];
	const empty = { ok: false, look: null, looks: {}, problems };
	if (typeof text !== 'string') {
		problems.push('not text');
		return empty;
	}
	if (text.length > MAX_TPENV_CHARS) {
		problems.push(`too big: ${text.length} characters (at most ${MAX_TPENV_CHARS})`);
		return empty;
	}
	/** @type {any} */
	let doc;
	try {
		doc = text.trim() ? JSON.parse(text) : {};
	} catch (err) {
		problems.push('not JSON: ' + String(/** @type {any} */ (err)?.message ?? err).slice(0, 120));
		return empty;
	}
	if (!isPlain(doc)) {
		problems.push('not a JSON object');
		return empty;
	}
	if (doc.tpenv !== undefined && doc.tpenv !== TPENV_VERSION) problems.push(`tpenv ${String(doc.tpenv).slice(0, 10)}: read as version ${TPENV_VERSION}`);
	for (const key of Object.keys(doc)) if (!['tpenv', 'look', 'looks'].includes(key)) problems.push(`${key}: unknown key, left out`);
	const look = doc.look == null ? null : sanitizePayload(doc.look, 'look', problems);
	const looks = sanitizeLooks(doc.looks, problems);
	return { ok: true, look, looks, problems };
}

/**
 * Write a .tpenv text (stable key order, two-space indent: it is read and edited by people).
 * @param {{look?: Record<string, any> | null, looks?: Record<string, any> | null}} parts
 */
export function serializeTpenv({ look = null, looks = null } = {}) {
	/** @type {Record<string, any>} */
	const doc = { tpenv: TPENV_VERSION };
	if (look) doc.look = look;
	doc.looks = looks && Object.keys(looks).length ? looks : {};
	const text = JSON.stringify(doc, null, 2) + '\n';
	// a full file is written compact rather than past the read limit (the reader would refuse it)
	return text.length > MAX_TPENV_CHARS ? JSON.stringify(doc) + '\n' : text;
}

/**
 * The scene's look as a .tpenv "look": the environment state's preset or its custom payload.
 * @param {{preset?: string, exposure?: number, customPreset?: any, lights?: any[]}} state
 */
export function lookFromState(state) {
	if (!state) return null;
	/** @type {Record<string, any>} */
	const look =
		state.preset === 'custom' && state.customPreset
			? JSON.parse(JSON.stringify(state.customPreset))
			: { preset: String(state.preset ?? 'studio') };
	if ((state.exposure ?? 1) !== 1) look.exposure = state.exposure;
	if (state.lights?.length) look.lights = JSON.parse(JSON.stringify(state.lights));
	return look;
}

/**
 * A validated look as environment state fields ({preset, exposure, customPreset, lights}).
 * {"preset": key} on a built-in stays a plain preset; anything else becomes a custom payload.
 * @param {Record<string, any>} look @param {Record<string, any>} builtins ENVIRONMENT_PRESETS
 */
export function stateFromLook(look, builtins) {
	const { exposure, lights, preset, ...rest } = look ?? {};
	const plain = typeof preset === 'string' && builtins[preset] && !Object.keys(rest).some((k) => k !== 'label');
	if (plain) return { preset, exposure: exposure ?? 1, customPreset: null, lights: lights ?? [] };
	const base = typeof preset === 'string' && builtins[preset] ? JSON.parse(JSON.stringify(builtins[preset])) : null;
	/** @type {Record<string, any>} */
	const payload = { ...(base ?? { background: '#363b43', fog: null, hemi: null, sun: null }), ...rest };
	if (base) payload.basedOn = preset;
	delete payload.exposure;
	return { preset: 'custom', exposure: exposure ?? 1, customPreset: payload, lights: lights ?? [] };
}

/**
 * Which look a name means: the scene's own, then the project's, then a built-in preset (by key or label,
 * case ignored). scene > project > built-in.
 * @param {string} name
 * @param {{scene?: Record<string, any> | null, project?: Record<string, any> | null, builtins: Record<string, any>}} layers
 * @returns {{from: 'scene' | 'project' | 'builtin', name: string, look: Record<string, any>} | null}
 */
export function resolveLook(name, { scene, project, builtins }) {
	const n = lookNameOf(name);
	if (!n) return null;
	const low = n.toLowerCase();
	/** @param {Record<string, any> | null | undefined} map */
	const find = (map) => {
		if (!map) return null;
		if (Object.prototype.hasOwnProperty.call(map, n)) return n;
		return Object.keys(map).find((k) => k.toLowerCase() === low) ?? null;
	};
	const s = find(scene);
	if (s && scene) return { from: 'scene', name: s, look: scene[s] };
	const p = find(project);
	if (p && project) return { from: 'project', name: p, look: project[p] };
	const key = Object.keys(builtins).find((k) => k.toLowerCase() === low || String(builtins[k]?.label ?? '').toLowerCase() === low);
	if (key) return { from: 'builtin', name: key, look: { preset: key } };
	return null;
}

/**
 * Every look name a picker offers, scene first; a project look the scene redefines shows once (as the scene's).
 * @param {Record<string, any> | null | undefined} scene @param {Record<string, any> | null | undefined} project
 * @returns {{name: string, from: 'scene' | 'project'}[]}
 */
export function lookNames(scene, project) {
	/** @type {{name: string, from: 'scene' | 'project'}[]} */
	const out = [];
	const seen = new Set();
	for (const name of Object.keys(scene ?? {})) {
		out.push({ name, from: 'scene' });
		seen.add(name.toLowerCase());
	}
	for (const name of Object.keys(project ?? {})) if (!seen.has(name.toLowerCase())) out.push({ name, from: 'project' });
	return out;
}

/**
 * The old saved presets (IndexedDB `envpreset:<name>` records, [{name, payload}]) as project looks: added to
 * what global.tpenv already holds; a name it already has keeps the file's.
 * @param {{name: string, payload: any}[]} old @param {Record<string, any>} [current] @param {any} [look] the file's own look (counted in the size)
 * `moved` holds the look names, `movedFrom` the old records' own names (row.name, the key to delete) in the same
 * order; a row left out (no room, no usable name or payload) is in neither and its record stays.
 * @returns {{looks: Record<string, Record<string, any>>, moved: string[], movedFrom: string[], kept: string[]}}
 */
export function migrateOldPresets(old, current = {}, look = null) {
	/** @type {Record<string, Record<string, any>>} */
	const looks = { ...current };
	/** @type {string[]} */
	const moved = [];
	/** @type {string[]} */
	const movedFrom = [];
	/** @type {string[]} */
	const kept = [];
	for (const row of old ?? []) {
		const name = lookNameOf(row?.name);
		const from = String(row?.name ?? '');
		if (name && Object.keys(looks).some((k) => k.toLowerCase() === name.toLowerCase())) {
			moved.push(name);
			movedFrom.push(from);
			continue;
		}
		const p = name && Object.keys(looks).length < MAX_LOOKS ? sanitizePayload(row?.payload, `looks.${name}`) : null;
		const trial = p ? { ...looks, [name]: p } : null;
		if (!p || !trial || looksChars(trial) > MAX_LOOKS_CHARS || looksChars(trial, look) > MAX_TPENV_CHARS) {
			kept.push(from);
			continue;
		}
		looks[name] = p;
		moved.push(name);
		movedFrom.push(from);
	}
	return { looks, moved, movedFrom, kept };
}

// ---- blending (Set look preset node) ----------------------------------------

/** @param {string} hex */
function rgbOf(hex) {
	const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(hex ?? ''));
	if (!m) return null;
	const h = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
	return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
/** @param {number[]} rgb */
function hexOf(rgb) {
	return '#' + rgb.map((c) => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, '0')).join('');
}
/** @param {any} a @param {any} b @param {number} t @returns {any} */
function mixValue(a, b, t) {
	if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * t;
	if (typeof a === 'string' && typeof b === 'string') {
		const ra = rgbOf(a);
		const rb = rgbOf(b);
		if (ra && rb) return hexOf(ra.map((c, i) => c + (rb[i] - c) * t));
	}
	if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x) => typeof x === 'number'))
		return a.map((x, i) => mixValue(x, b[i], t));
	if (isPlain(a) && isPlain(b)) {
		/** @type {Record<string, any>} */
		const out = { ...b };
		for (const k of Object.keys(b)) if (k in a) out[k] = mixValue(a[k], b[k], t);
		return out;
	}
	return t < 0.5 ? a : b; // a step: a sky image, a fog kind, a light that comes or goes
}

/**
 * A payload part way from `from` to `to` (t 0..1): numbers and #hex colours mix, anything else steps at
 * half way. Both are render payloads (environment.presetPayload); exposure is mixed by the caller.
 * @param {Record<string, any>} from @param {Record<string, any>} to @param {number} t
 */
export function blendPayload(from, to, t) {
	const k = Math.max(0, Math.min(1, Number(t) || 0));
	if (k >= 1) return to;
	if (k <= 0) return from;
	/** @type {Record<string, any>} */
	const out = {};
	for (const key of new Set([...Object.keys(from ?? {}), ...Object.keys(to ?? {})])) {
		const a = from?.[key];
		const b = to?.[key];
		out[key] = a == null || b == null ? (k < 0.5 ? a : b) : mixValue(a, b, k);
	}
	return out;
}

/** a node's blend time, read safely @param {unknown} v */
export function blendSecondsOf(v) {
	const n = Number(v);
	return Number.isFinite(n) ? Math.max(0, Math.min(MAX_BLEND, n)) : 0;
}

/** is this Explorer file name a .tpenv @param {string} name */
export function isTpenvName(name) {
	return /\.tpenv$/i.test(String(name ?? ''));
}

/** the file name a scene's own looks show as @param {string | null | undefined} sceneName */
export function sceneTpenvName(sceneName) {
	const stem = String(sceneName ?? '')
		.replace(/\.tpscene$/i, '')
		.replace(/[\\/:*?"<>|]+/g, ' ')
		.trim()
		.slice(0, 80);
	return (stem || 'scene') + '.tpenv';
}
