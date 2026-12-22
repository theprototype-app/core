// 110 (roadmap 110 "AI hands and eyes", scout 10.1 + 10.2 + 12.1): a style sheet worn by a SEQUENCE, and a SHOT LIST
// the Timeline plays. Pure: no stores, no three. timelineRun.js resolves the scene (objects, bounds, sounds) and
// writes the document; this file turns words into tracks.
//
//   restyleDoc(doc, worn, ctx)   every property track played in the sheet (null = the plain keys back)
//   readShots(raw)               a tp-shot-list checked: all optional, clamped, notes; refuses only a non-object / > 32 KB
//   planShots(list, scene)       the tool track specs (camera shots, camera moves, actions, captions, sounds) per beat
//
// The plain keys of a styled property track are kept on it (`style.plain`, the tool's own [{t, v, ease}]), so taking
// the style off, or wearing another, starts from what was written. Tracks the style or the story made say so
// (`style.made`, `story`), so a rebuild removes exactly those.

import { propKeys, toolPath, quatToEulerDeg, EASE_BEZIER } from './timelineCore.js';
import { styleFor, styleValues, styleTrack, squashKeys, unmatchedOverrides } from './animStyleCore.js';
import { normalizeTrack } from '../sequenceCore.js';
import { moveKeys, followKeys, lookAtDeg, MOVE_EASES, MAX_ANGLE } from '../cameraMoves.js';
import { moveFrame, placeMove, thinCurve } from '../cameraMoveFile.js';

export { lookAtDeg };

const r3 = (/** @type {number} */ v) => Math.round(v * 1000) / 1000 + 0;
const isNum = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (/** @type {number} */ v, /** @type {number} */ lo, /** @type {number} */ hi) => Math.min(hi, Math.max(lo, v));
const DEG = Math.PI / 180;

/** the tool path of a document property track @param {any} tr */
const pathOf = (tr) => toolPath(tr.path === 'quaternion' ? 'rotation' : tr.path);

/** a four-number curve -> the nearest named preset (Timeline property keys take the named presets) @param {any} e */
export function nearestEase(e) {
	if (!Array.isArray(e)) return e;
	let best = 'smooth';
	let d = Infinity;
	for (const [name, c] of Object.entries(EASE_BEZIER)) {
		const dd = c.reduce((s, v, i) => s + (v - e[i]) ** 2, 0);
		if (dd < d) [best, d] = [name, dd];
	}
	return best;
}

/** a track's plain keys in the tool's words: the kept ones, else read back from the curve (eases unknown) @param {any} tr */
function plainOf(tr) {
	if (Array.isArray(tr.style?.plain)) return { keys: tr.style.plain, read: false };
	const p = pathOf(tr);
	return { keys: (tr.keys ?? []).map((/** @type {any} */ k) => ({ t: k.t, v: p.fromCurve(k.v) })), read: true };
}

/** linear value at t of vector keys @param {{t: number, v: number[]}[]} ks @param {number} t */
function sampleAt(ks, t) {
	if (t <= ks[0].t) return ks[0].v;
	for (let i = 1; i < ks.length; i++) {
		if (t <= ks[i].t) {
			const a = ks[i - 1];
			const b = ks[i];
			const f = (t - a.t) / Math.max(1e-9, b.t - a.t);
			return a.v.map((x, j) => r3(x + (b.v[j] - x) * f));
		}
	}
	return ks[ks.length - 1].v;
}

/**
 * The sequence worn in a sheet: every property track (but the story camera's) played in it. `worn` null = the style off:
 * the plain keys back, the style's own tracks gone.
 * @param {any} doc a normalized sequence (changed in place and returned)
 * @param {{sheet: any, name?: string, from?: string} | null} worn
 * @param {{nameOf: (uuid: string) => string, value: (uuid: string, path: string) => any, tagsOf?: (uuid: string) => string[]}} ctx
 * @returns {{moves: number, keysAdded: number, notes: string[], override: number}}
 */
export function restyleDoc(doc, worn, ctx) {
	/** @type {string[]} */
	const notes = [];
	let moves = 0;
	let added = 0;
	doc.tracks = doc.tracks.filter((/** @type {any} */ tr) => !tr.style?.made);
	const camera = doc.story?.camera ?? '';
	// the story camera frames the shots; a style never plays it
	for (const tr of doc.tracks) if (tr.kind === 'prop' && camera && tr.target === camera) delete tr.style;
	const props = doc.tracks.filter((/** @type {any} */ tr) => tr.kind === 'prop' && tr.target !== camera);
	if (!worn) {
		for (const tr of props) {
			if (!Array.isArray(tr.style?.plain)) continue;
			tr.keys = propKeys(pathOf(tr), tr.style.plain, [], 'plain');
			delete tr.style;
		}
		// null, not delete: the Timeline's setter merges a patch onto the document it holds
		doc.style = null;
		return { moves: 0, keysAdded: 0, notes, override: -1 };
	}
	const order = [...new Set(props.map((/** @type {any} */ tr) => tr.target))];
	const objs = order.map((uuid) => ({ uuid, name: ctx.nameOf(uuid), tags: ctx.tagsOf?.(uuid) ?? [] }));
	notes.push(...unmatchedOverrides(worn.sheet, objs));
	let read = 0;
	let curves = 0;
	let lastOverride = -1;
	/** @type {any[]} */
	const extra = [];
	for (const tr of props) {
		const index = order.indexOf(tr.target);
		const { eff, override } = styleFor(worn.sheet, objs[index]);
		if (override >= 0) lastOverride = override;
		const s = styleValues(eff);
		const plain = plainOf(tr);
		if (plain.read) read++;
		const p = pathOf(tr);
		const vec = (/** @type {any} */ v) => (Array.isArray(v) ? v.map(Number) : [Number(v)]);
		const keys = [...plain.keys].sort((a, b) => a.t - b.t).map((k) => ({ t: k.t, v: vec(k.v), ease: k.ease }));
		const r = styleTrack(keys, s, { offset: index * s.stagger, position: tr.path === 'position' });
		moves += r.moves.length;
		let out = r.keys;
		curves += out.filter((k) => Array.isArray(k.ease)).length;
		if (s.holdFrames > 0 && out.length > 1) {
			const step = s.holdFrames / (s.fps ?? doc.fps ?? 24);
			/** @type {any[]} */
			const held = [];
			for (let t = out[0].t; t < out[out.length - 1].t + 1e-6 && held.length < 380; t += step) held.push({ t: r3(t), v: sampleAt(out, t), ease: 'stepped' });
			out = held;
		}
		const toolKeys = out.map((k) => {
			const ease = nearestEase(k.ease);
			return { t: k.t, v: tr.type === 'vec3' || tr.type === 'quat' ? k.v : k.v[0], ...(ease ? { ease } : {}) };
		});
		added += Math.max(0, toolKeys.length - keys.length);
		tr.keys = propKeys(p, toolKeys, [], 'style');
		tr.style = { plain: plain.keys };
		if (tr.path === 'position' && s.squash > 0) {
			if (props.some((/** @type {any} */ o) => o.target === tr.target && o.path === 'scale')) notes.push('squash: "' + objs[index].name + '" has its own scale track, so no squash');
			else {
				const base = ctx.value(tr.target, 'scale');
				const sq = Array.isArray(base) ? squashKeys(r.moves, base, s) : [];
				if (sq.length) {
					added += sq.length;
					extra.push(normalizeTrack({ kind: 'prop', name: 'Squash (style)', muted: false, target: tr.target, path: 'scale', type: 'vec3', keys: propKeys(toolPath('scale'), sq.map((k) => ({ t: k.t, v: k.v, ease: nearestEase(k.ease) })), [], 'squash'), style: { made: true } }));
				}
			}
		}
	}
	doc.tracks.push(...extra);
	if (read) notes.push(read + ' track(s) had no kept keys: read back from the curve, their eases as smooth');
	if (curves) notes.push('four-number eases on the Timeline play as the nearest named ease');
	if (s0(worn.sheet) && !props.length) notes.push('the sheet plays property keys: this sequence has none yet');
	doc.style = { sheet: worn.sheet, ...(worn.name ? { name: worn.name } : {}), ...(worn.from ? { from: worn.from } : {}) };
	return { moves, keysAdded: added, notes, override: lastOverride };
}

/** @param {any} sheet */
const s0 = (sheet) => !!sheet && typeof sheet === 'object';

// ---------------------------------------------------------------- the shot list

export const SHOTS_FORMAT = 'tp-shot-list';
export const SHOTS_MAX_BYTES = 32 * 1024;
export const SHOT_WORDS = ['wide', 'medium', 'close', 'low', 'top', 'over the shoulder'];
const MOVE_WORDS = ['push in', 'pull out', 'pan left', 'pan right', 'orbit', 'rise up', 'follow', 'still'];
/** an orbit with no angle (degrees): gentle enough for a 3 s beat */
const ORBIT_ANGLE = 45;
/** keys all the sampled moves of one list may take on a track (a call is capped, timelineCore MAX_KEYS) */
const ARC_KEYS = 240;
const DO_WORDS = ['move', 'drop', 'jump', 'hide', 'show'];

/** @param {any} v @param {number} n */
const text = (v, n) => (v === undefined || v === null ? '' : String(v).slice(0, n));

/**
 * A shot list checked the style sheet's way: every field optional, a wrong one falls back with a note, an unknown
 * one is kept (in the raw list the sequence stores) and skipped.
 * @param {any} raw an object, or JSON text
 * @returns {{list: any, raw: any, notes: string[]} | {error: string}}
 */
export function readShots(raw) {
	let src = raw;
	if (typeof raw === 'string') {
		if (raw.length > SHOTS_MAX_BYTES) return { error: 'shots: larger than 32 KB' };
		try {
			src = JSON.parse(raw);
		} catch {
			return { error: 'shots: not JSON' };
		}
	}
	if (!src || typeof src !== 'object' || Array.isArray(src)) return { error: 'shots: a shot list is a JSON object {format: "tp-shot-list", cast, places, beats}' };
	if (JSON.stringify(src).length > SHOTS_MAX_BYTES) return { error: 'shots: larger than 32 KB' };
	/** @type {string[]} */
	const notes = [];
	if (src.format !== undefined && src.format !== SHOTS_FORMAT) notes.push('format "' + text(src.format, 40) + '": read as a shot list anyway');
	const KNOWN = ['format', 'version', 'title', 'style', 'cast', 'places', 'beats'];
	for (const k of Object.keys(src)) if (!KNOWN.includes(k)) notes.push(k + ': not a field, ignored');
	/** @param {any} v @param {string} what @param {number} max */
	const listOf = (v, what, max) => {
		if (v === undefined) return [];
		if (!Array.isArray(v)) return notes.push(what + ': a list, ignored'), [];
		if (v.length > max) notes.push(what + ': at most ' + max + ', the rest ignored');
		return v.slice(0, max).filter((x, i) => (x && typeof x === 'object' ? true : (notes.push(what + '[' + i + ']: not an object, ignored'), false)));
	};
	const cast = listOf(src.cast, 'cast', 32).map((c, i) => ({ id: text(c.id ?? 'cast' + (i + 1), 40), from: text(c.from, 200), count: clamp(Math.round(isNum(c.count) ? c.count : 1), 1, 12), note: text(c.note, 200) }));
	const places = listOf(src.places, 'places', 32).map((p, i) => ({ id: text(p.id ?? 'place' + (i + 1), 40), at: Array.isArray(p.at) && p.at.length >= 3 && p.at.slice(0, 3).every(isNum) ? p.at.slice(0, 3) : text(p.at, 200) }));
	let t = 0;
	const beats = listOf(src.beats, 'beats', 64).map((b, i) => {
		const where = 'beats[' + i + ']';
		let duration = 3;
		if (b.duration !== undefined) {
			if (!isNum(b.duration)) notes.push(where + '.duration is not a number: used 3');
			else {
				duration = clamp(b.duration, 0.2, 60);
				if (duration !== b.duration) notes.push(where + '.duration ' + b.duration + ': used ' + duration);
			}
		}
		const cam = b.camera && typeof b.camera === 'object' ? b.camera : {};
		let shot = String(cam.shot ?? 'wide').toLowerCase();
		if (!SHOT_WORDS.includes(shot)) {
			notes.push(where + '.camera.shot "' + text(cam.shot, 40) + '": one of ' + SHOT_WORDS.join(', ') + ', used wide');
			shot = 'wide';
		}
		const mv = String(cam.move ?? 'still').toLowerCase();
		// a person's own move, by name: said apart, because "Slow orbit" is a name too
		const saved = text(/^\s*saved\s*:\s*(.+)$/i.exec(String(cam.move ?? ''))?.[1]?.trim(), 80);
		const move = saved ? 'saved' : MOVE_WORDS.find((w) => mv.includes(w)) ?? (mv.includes('push') ? 'push in' : mv.includes('pull') ? 'pull out' : /rise|rising|crane|boom/.test(mv) && !/down|lower/.test(mv) ? 'rise up' : 'still');
		if (cam.move !== undefined && move === 'still' && !mv.includes('still')) notes.push(where + '.camera.move "' + text(cam.move, 40) + '": ' + MOVE_WORDS.join(', ') + ', used still');
		if (cam.angle !== undefined && !isNum(cam.angle)) notes.push(where + '.camera.angle is not a number: used ' + ORBIT_ANGLE);
		const angle = isNum(cam.angle) ? clamp(cam.angle, -MAX_ANGLE, MAX_ANGLE) : ORBIT_ANGLE;
		const ease = MOVE_EASES.includes(cam.ease) ? cam.ease : 'ease-in-out';
		if (cam.ease !== undefined && ease !== cam.ease) notes.push(where + '.camera.ease "' + text(cam.ease, 40) + '": one of ' + MOVE_EASES.join(', ') + ', used ease-in-out');
		const action = (Array.isArray(b.action) ? b.action : b.action ? [b.action] : []).slice(0, 16).filter((/** @type {any} */ a) => a && typeof a === 'object').map((/** @type {any} */ a) => {
			const d = String(a.do ?? 'move').toLowerCase();
			const verb = DO_WORDS.find((w) => d.includes(w)) ?? 'move';
			return { who: text(a.who, 40), do: verb, to: a.to, from: a.from, pace: String(a.pace ?? '').toLowerCase(), stagger: isNum(a.stagger) ? clamp(a.stagger, 0, 5) : 0 };
		});
		const beat = { id: text(b.id ?? 'b' + (i + 1), 40), t: r3(t), duration, place: text(b.place, 40), what: text(b.what, 300), shot, on: text(cam.on, 40), move, ...(saved ? { saved } : {}), angle, ease, action, caption: text(b.caption, 200), sound: text(b.sound, 200) };
		t += duration;
		return beat;
	});
	if (!beats.length) notes.push('beats: none, so nothing plays (a beat is {duration, what, camera, action, caption, sound})');
	return { list: { title: text(src.title, 80), style: src.style, cast, places, beats }, raw: src, notes };
}

/** "find: small grey mouse" -> the words; else null @param {string} from */
export function findWords(from) {
	const m = /^\s*find\s*:\s*(.+)$/i.exec(from ?? '');
	return m ? m[1].toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1) : null;
}

/** the names that match the most words (at least one) @param {{name: string}[]} items @param {string[]} words */
export function bestByWords(items, words) {
	let best = /** @type {any[]} */ ([]);
	let score = 0;
	for (const it of items) {
		const n = String(it.name ?? '').toLowerCase();
		const s = words.filter((w) => n.includes(w)).length;
		if (s > score) [best, score] = [[it], s];
		else if (s === score && s > 0) best.push(it);
	}
	return best;
}

/**
 * A camera pose from shot words, framed on a subject's bounds (centre + radius), seen from `az` degrees around it
 * (0 = from +z). @param {string} shot @param {{center: number[], radius: number}} subj @param {number} [az] @param {number} [k] distance factor
 * @returns {{position: number[], rotation: number[]}}
 */
export function shotPose(shot, subj, az = 0, k = 1) {
	const r = Math.max(0.2, subj.radius);
	const c = subj.center;
	const dist = { wide: 4 * r + 3, medium: 2.4 * r + 0.6, close: 1.3 * r + 0.2, low: 2.4 * r + 0.6, top: 3 * r + 2, 'over the shoulder': 1.8 * r + 0.4 }[shot] ?? 4 * r + 3;
	const height = { wide: 0.6 * r + 1, medium: 0.25 * r, close: 0.1 * r, low: -0.7 * r, top: 3 * r + 2, 'over the shoulder': 0.5 * r }[shot] ?? 0.6 * r + 1;
	const a = (az + (shot === 'over the shoulder' ? 150 : 0)) * DEG;
	const flat = shot === 'top' ? 0.15 * dist : dist;
	const pos = [c[0] + Math.sin(a) * flat * k, Math.max(c[1] - r + 0.15, c[1] + height * (shot === 'top' ? 1 : k)), c[2] + Math.cos(a) * flat * k].map(r3);
	return { position: pos, rotation: lookAtDeg(pos, c) };
}

/**
 * The tool track specs a checked shot list plays. Who the cast is and where things are come resolved from the scene.
 * @param {any} list from readShots
 * @param {{camera: string, cast: Record<string, {uuid: string, center: number[], radius: number, base: number[]}[]>, places: Record<string, number[]>, sounds: Record<string, string | null>, moves?: Record<string, any>}} scene `moves` = the saved moves by name
 * @returns {{tracks: any[], beats: any[], notes: string[], duration: number}}
 */
export function planShots(list, scene) {
	/** @type {string[]} */
	const notes = [];
	/** @type {any[]} */
	const camItems = [];
	/** @type {any[]} */
	const camPos = [];
	/** @type {any[]} */
	const camRot = [];
	/** @type {any[]} */
	const captions = [];
	/** @type {Map<string, any[]>} */
	const moves = new Map();
	/** @type {Map<string, number[]>} */
	const now = new Map();
	for (const members of Object.values(scene.cast)) for (const m of members) now.set(m.uuid, m.base);
	const firstCast = list.cast[0]?.id;
	const sampled = list.beats.filter((/** @type {any} */ b) => ['orbit', 'rise up', 'pull out', 'saved'].includes(b.move)).length;
	/** the most keys one sampled move may put on the story camera's tracks */
	const share = Math.max(3, Math.floor(ARC_KEYS / Math.max(1, sampled)) - 1);
	/** a cast member's middle when its position is `at` @param {any} m @param {number[] | undefined} at */
	const middle = (m, at) => (at ? m.center.map((/** @type {number} */ c, /** @type {number} */ i) => c + at[i] - m.base[i]) : m.center);
	/** @param {any} ref */
	const where = (ref) => {
		if (Array.isArray(ref) && ref.length >= 3 && ref.slice(0, 3).every(isNum)) return ref.slice(0, 3);
		const id = String(ref ?? '');
		if (scene.places[id]) return scene.places[id];
		const m = scene.cast[id]?.[0];
		return m ? now.get(m.uuid) ?? m.center : null;
	};
	const beatsOut = list.beats.map((/** @type {any} */ b) => {
		const t0 = b.t;
		const t1 = b.t + b.duration;
		const made = { camera: '', keys: 0, items: 0 };
		const before = new Map(now);
		// actions first: the camera frames where the subject ends up (a follow: where it starts)
		for (const act of b.action) {
			const members = scene.cast[act.who];
			if (!members) {
				notes.push(b.id + ': no cast "' + act.who + '"');
				continue;
			}
			const pace = act.pace.includes('slow') ? 1 : act.pace.includes('fast') || act.pace.includes('quick') ? 0.45 : 0.75;
			members.forEach((m, i) => {
				const ks = moves.get(m.uuid) ?? [{ t: 0, v: m.base }];
				const from = now.get(m.uuid) ?? m.base;
				const start = r3(t0 + i * act.stagger);
				const end = r3(Math.min(t1, start + b.duration * pace));
				let a = from;
				let z = from;
				if (act.do === 'move' || act.do === 'jump') {
					const to = where(act.to);
					if (!to) notes.push(b.id + ': "' + act.who + '" moves to "' + text(act.to, 40) + '", not a place or cast: stays');
					else z = [to[0] + (i - (members.length - 1) / 2) * m.radius * 2.2, from[1], to[2]];
				} else if (act.do === 'drop') {
					const top = where(typeof act.from === 'string' ? act.from.replace(/^top of\s+/i, '') : act.from);
					a = [from[0], (top ? top[1] : from[1]) + 3, from[2]];
				} else if (act.do === 'hide' || act.do === 'show') {
					notes.push(b.id + ': ' + act.do + ' is not played yet: use a property track on visible');
					return;
				}
				if (ks.length && a !== from) ks.push({ t: start, v: a, ease: 'stepped' });
				if (!(a !== from) && ks[ks.length - 1].t < start - 1e-6) ks.push({ t: start, v: from });
				if (act.do === 'jump') {
					const mid = [(a[0] + z[0]) / 2, Math.max(a[1], z[1]) + m.radius * 2, (a[2] + z[2]) / 2];
					ks.push({ t: r3((start + end) / 2), v: mid.map(r3) });
				}
				ks.push({ t: end, v: z.map(r3), ease: 'ease-in-out' });
				ks[ks.length - 2].ease ??= act.do === 'drop' ? 'ease-in' : 'ease-in-out';
				moves.set(m.uuid, ks);
				now.set(m.uuid, z);
				made.keys += 2;
			});
		}
		// the camera, framed on `on` (else the first cast member, else the place)
		const onId = b.on || firstCast;
		const subj = scene.cast[onId];
		const placeAt = scene.places[b.place];
		const seen = b.move === 'follow' ? before : now;
		const framing = subj?.length ? frameOf(subj.map((m) => ({ center: middle(m, seen.get(m.uuid)), radius: m.radius }))) : placeAt ? { center: placeAt, radius: 1 } : { center: [0, 0.5, 0], radius: 2 };
		if (b.on && !subj) notes.push(b.id + '.camera.on "' + b.on + '": not in the cast, framed ' + (placeAt ? 'the place' : 'the middle'));
		const A = shotPose(b.shot, framing);
		// the last key stands just before the cut, so the next shot's first key does not pull on it
		const end = r3(t1 - 0.02);
		const own = b.saved ? scene.moves?.[b.saved] : null;
		/** @type {{position: any[], rotation: any[]}} */
		let camKeys;
		if (b.move === 'pan left' || b.move === 'pan right') {
			const turned = [A.rotation[0], r3(A.rotation[1] + (b.move === 'pan left' ? 20 : -20)), A.rotation[2]];
			camKeys = { position: [{ t: t0, v: A.position }], rotation: [{ t: t0, v: A.rotation, ease: 'linear' }, { t: end, v: turned }] };
		} else if (own) {
			camKeys = savedKeys(own, framing, A.position, t0, end, share);
			if (Array.isArray(own.fov) || Math.abs((own.fov ?? 50) - 50) > 0.5) notes.push(b.id + ': "' + b.saved + '" also sets a lens: not played, the shots share one camera');
		} else {
			camKeys = moveKeys(b.move, { from: A.position, center: framing.center, t0, t1: end, ease: b.ease, angle: b.angle, floor: framing.center[1] - framing.radius + 0.15, steps: share });
			if (b.move === 'follow') {
				const lead = subj?.[0];
				const path = lead ? (moves.get(lead.uuid) ?? []).filter((k) => k.t >= t0 - 1e-6) : [];
				const start = lead && before.get(lead.uuid);
				// the first of a group leads
				if (start && path.length > 1) camKeys.position = followKeys(path, start, A.position).map((k) => ({ ...k, t: Math.min(k.t, end) }));
				else notes.push(b.id + ': follow: "' + (onId ?? '') + '" does not move in this beat, so the camera holds still');
			}
		}
		for (const [into, keys] of [[camPos, camKeys.position], [camRot, camKeys.rotation]]) {
			keys[keys.length - 1].ease = 'stepped';
			into.push(...keys);
		}
		camItems.push({ t: t0, dur: b.duration, camera: scene.camera, beat: b.id, note: b.what });
		made.camera = b.shot + (b.move === 'saved' ? ', ' + (own ? 'saved move ' + b.saved : 'still') : b.move !== 'still' ? ', ' + b.move : '') + (b.move === 'orbit' ? ' ' + b.angle : '') + (subj ? ' on ' + onId : '');
		if (b.caption || b.sound) {
			const hash = b.sound ? scene.sounds[b.sound] ?? null : null;
			if (b.sound && !hash) notes.push(b.id + '.sound "' + b.sound + '": not in the Library' + (b.caption ? ', the caption plays alone' : ', skipped'));
			if (b.caption || hash) {
				captions.push({ t: t0, dur: b.duration, sound: hash ?? '', ...(b.caption ? { caption: b.caption } : {}) });
				made.items++;
			}
		}
		made.items++;
		return { id: b.id, t: t0, duration: b.duration, made };
	});
	/** @type {any[]} */
	const tracks = [];
	if (camItems.length) {
		tracks.push({ kind: 'camera', name: 'Story shots', items: camItems, story: true });
		tracks.push({ kind: 'property', name: 'Story camera position', object: scene.camera, path: 'position', keys: camPos, story: true });
		tracks.push({ kind: 'property', name: 'Story camera turn', object: scene.camera, path: 'rotation', keys: camRot, story: true });
	}
	for (const [uuid, ks] of moves) if (ks.length > 1) tracks.push({ kind: 'property', name: 'Story moves', object: uuid, path: 'position', keys: ks, story: true });
	if (captions.length) tracks.push({ kind: 'audio', name: 'Story captions and sound', items: captions, story: true });
	const duration = list.beats.reduce((/** @type {number} */ s, /** @type {any} */ b) => s + b.duration, 0);
	return { tracks, beats: beatsOut, notes, duration: r3(duration) };
}

/**
 * A saved move in the tool's keys, round a subject and from the side `eye` stands on.
 * @param {any} move @param {{center: number[], radius: number}} subject @param {number[]} eye @param {number} t0 @param {number} t1 @param {number} max
 */
function savedKeys(move, subject, eye, t0, t1, max) {
	const placed = placeMove(move, moveFrame(subject, eye), t0, t1);
	const ease = (/** @type {any} */ k) => (k.i === 'linear' ? { ease: 'linear' } : k.i === 'constant' ? { ease: 'stepped' } : {});
	const position = thinCurve('vec3', placed.position, max).map((k) => ({ t: k.t, v: k.v, in: k.in, out: k.out, ...ease(k) }));
	const rotation = thinCurve('quat', placed.quaternion, max).map((k) => ({ t: k.t, v: quatToEulerDeg(k.v), ...ease(k) }));
	// the shots share one camera: a move whose first key comes later holds its start, not the last shot's end
	for (const keys of /** @type {any[][]} */ ([position, rotation])) if (keys[0].t > t0 + 1e-6) keys.unshift({ t: t0, v: keys[0].v, ease: 'stepped' });
	return { position, rotation };
}

/** one frame around several subjects @param {{center: number[], radius: number}[]} ms */
function frameOf(ms) {
	const c = [0, 1, 2].map((i) => ms.reduce((s, m) => s + m.center[i], 0) / ms.length);
	const radius = Math.max(...ms.map((m) => Math.hypot(m.center[0] - c[0], m.center[1] - c[1], m.center[2] - c[2]) + m.radius));
	return { center: c, radius };
}
