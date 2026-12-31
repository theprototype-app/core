// screenshot {look} and screenshot {strip}: the part with no scene and no renderer. Both answer ONE picture made of
// several: `look` = the same cameras every time, in the scene's light and in grey, or 2-4 candidates side by side
// without their names (blind); `strip` = one camera over time. What a caller may ask for is bounded here.
import { SCREENSHOT_MAX_SIZE } from './contract.js';
import { dirFrom, parseAspect, FRAMED_ASPECT, SHOT_ANGLES } from './screenshotCore.js';

/** longest side of a sheet when none is asked for */
export const SHEET_SIZE = 1536;
/** longest side of ONE picture of a strip sent as a list */
export const LIST_SIZE = 768;
export const LIST_MAX_SIZE = 1024;
/** the most a sheet or a whole list may weigh, in characters of data URL */
export const SHEET_MAX_CHARS = 4_000_000;
export const STRIP_FRAMES = Object.freeze([2, 12]);
export const STRIP_SECONDS = Object.freeze([0.1, 10]);
/** pictures in one look */
export const LOOK_MAX_CELLS = 32;
/** a slow page stops here, with what it has (ms, on top of a strip's own seconds) */
export const SHEET_PATIENCE_MS = 20_000;
/** the lens of both, whatever the person's own is: the same subject gives the same picture on every screen */
export const SHEET_FOV = 35;
const GAP = 4;

/** the standard cameras, turned with the subject's front */
export const LOOK_VIEWS = Object.freeze(['three-quarter', 'front', 'right', 'behind']);
const NAMED = /** @type {Record<string, any>} */ ({ 'three-quarter': { yaw: 35, pitch: 12 }, behind: { yaw: -145, pitch: 20 } });
const FRONTS = /** @type {Record<string, number[]>} */ ({ '+x': [1, 0, 0], '-x': [-1, 0, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] });
/** options that answer something else than a frame, or a frame of their own */
const ALONE = ['reference', 'references', 'uv', 'suggest', 'words', 'compare', 'selection', 'hud', 'mode', 'video'];

const given = (/** @type {any} */ v) => v !== undefined && v !== null && v !== false;
const isObject = (/** @type {any} */ v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** is this a look or a strip? @param {any} o */
export const isSheet = (o) => !!o && typeof o === 'object' && (given(o.look) || given(o.strip));

/** @param {any} v @param {number} lo @param {number} hi @param {number} d */
const clamp = (v, lo, hi, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

/** @param {any} view @returns {{name: string, yaw: number, pitch: number} | null} an angle around the subject */
function angle(view) {
	const name = typeof view === 'string' ? view : '';
	const asked = NAMED[name] ?? (name ? (Object.hasOwn(SHOT_ANGLES, name) ? name : null) : view);
	const d = asked === null || (typeof asked !== 'string' && !isObject(asked)) ? null : dirFrom(asked);
	if (!d) return null;
	const pitch = (Math.asin(Math.max(-1, Math.min(1, d[1]))) * 180) / Math.PI;
	const yaw = Math.hypot(d[0], d[2]) < 1e-6 ? 0 : (Math.atan2(d[0], d[2]) * 180) / Math.PI;
	return { name: name || Math.round(yaw) + '°, ' + Math.round(pitch) + '°', yaw, pitch };
}

/** degrees a subject's front is turned from +z @param {number[]} front its front in the world */
export function headingOf(front) {
	return Math.hypot(front[0], front[2]) < 1e-6 ? 0 : (Math.atan2(front[0], front[2]) * 180) / Math.PI;
}

/** the direction from the subject to the camera @param {{yaw: number, pitch: number}} a @param {number} heading */
export const dirOf = (a, heading) => /** @type {number[]} */ (dirFrom({ yaw: a.yaw + heading, pitch: a.pitch }));

/**
 * What a look or a strip asks for, checked.
 * @param {any} o
 * @returns {{problem: string} | {problem: null, reveal: string} | {problem: null, kind: 'look' | 'strip', uuids: string[], front: number[], size: number, aspect: number,
 *   views: {name: string, yaw: number, pitch: number}[], shadings: string[], blind: boolean, hold: {min: number[], max: number[]} | null,
 *   frames: number, seconds: number, list: boolean}}
 */
export function planSheet(o) {
	if (given(o.look) && given(o.strip)) return { problem: 'look and strip are two pictures: ask for one' };
	const kind = given(o.look) ? 'look' : 'strip';
	const ask = o[kind] === true ? {} : o[kind];
	if (!isObject(ask)) return { problem: kind + ' is true, or an object' };
	const beside = ALONE.filter((k) => given(o[k]) && !(k === 'mode' && o[k] === 'frame'));
	if (beside.length) return { problem: kind + ' does not go with ' + beside.join(', ') };
	if (['uv', 'reference'].includes(String(o.view ?? '').toLowerCase())) return { problem: kind + ' shows the scene, not view ' + o.view };
	if (kind === 'look' && ask.reveal !== undefined) return typeof ask.reveal === 'string' && ask.reveal ? { problem: null, reveal: ask.reveal } : { problem: 'look.reveal is the code a blind look answered' };
	const asked0 = [...(Array.isArray(o.uuids) ? o.uuids : []), ...(o.uuid ? [o.uuid] : [])];
	// only: [uuids] with no subject of its own names the subject
	const uuids = [...new Set(asked0.length || !Array.isArray(o.only) ? asked0 : o.only)];
	if (!uuids.every((u) => typeof u === 'string')) return { problem: 'uuid and uuids are the ids list_scene answers' };
	const side = ask.front === undefined ? '+z' : ask.front;
	const front = typeof side === 'string' && Object.hasOwn(FRONTS, side) ? FRONTS[side] : null;
	if (!front) return { problem: kind + '.front is the side its face is on: "+z" (default), "-z", "+x" or "-x"' };
	const aspect = given(o.aspect) ? parseAspect(o.aspect) : FRAMED_ASPECT;
	if (!aspect) return { problem: 'aspect is like "4:3", "1:1", "16:9", or a number' };
	const list = kind === 'strip' && ask.list === true;
	const base = {
		problem: null,
		uuids,
		front,
		size: Math.round(clamp(o.size, 256, list ? LIST_MAX_SIZE : SCREENSHOT_MAX_SIZE, list ? LIST_SIZE : SHEET_SIZE)),
		aspect: Math.max(0.5, Math.min(2, aspect)),
		list
	};
	if (kind === 'strip')
		return { ...base, kind, views: [], shadings: [], blind: false, hold: null, frames: Math.round(clamp(ask.frames, STRIP_FRAMES[0], STRIP_FRAMES[1], 8)), seconds: clamp(ask.seconds, STRIP_SECONDS[0], STRIP_SECONDS[1], 1) };
	if (given(o.camera) || given(o.from) || given(o.view)) return { problem: 'look has its own cameras: leave view, from and camera out (look.views changes them)' };
	const asked = ask.views === undefined ? LOOK_VIEWS : ask.views;
	if (!Array.isArray(asked) || !asked.length || asked.length > 6) return { problem: 'look.views is 1 to 6 angles' };
	/** @type {{name: string, yaw: number, pitch: number}[]} */
	const views = [];
	for (const v of asked) {
		const a = angle(v);
		if (!a) return { problem: 'look.views: each is one of ' + [...Object.keys(NAMED), ...Object.keys(SHOT_ANGLES)].join(', ') + ', or {yaw, pitch} in degrees' };
		views.push(a);
	}
	const blind = ask.blind === true;
	if (blind && (uuids.length < 2 || uuids.length > 4)) return { problem: 'look.blind compares 2 to 4 candidates: give their uuids' };
	if (blind && given(o.dims)) return { problem: 'look.blind draws no dims: the sizes would tell the candidates apart' };
	const shading = given(o.shading) ? String(o.shading).toLowerCase() : 'shaded';
	const shadings = ask.grey === false || shading === 'grey' ? [shading] : [shading, 'grey'];
	const cells = views.length * shadings.length * (blind ? uuids.length : 1);
	if (cells > LOOK_MAX_CELLS) return { problem: 'that is ' + cells + ' pictures, at most ' + LOOK_MAX_CELLS + ': fewer views, or grey: false' };
	/** @type {{min: number[], max: number[]} | null} */
	let hold = null;
	if (given(ask.hold)) {
		const { min, max } = ask.hold;
		const point = (/** @type {any} */ p) => Array.isArray(p) && p.length === 3 && p.every((n) => Number.isFinite(n));
		if (!point(min) || !point(max) || min.some((/** @type {number} */ n, /** @type {number} */ i) => n > max[i])) return { problem: 'look.hold is {min: [x, y, z], max: [x, y, z]}, as an earlier look answered it' };
		if (blind) return { problem: 'look.hold is one place: a blind look frames each candidate by itself' };
		hold = { min: min.slice(), max: max.slice() };
	}
	return { ...base, kind, views, shadings, blind, hold, frames: 0, seconds: 0 };
}

/**
 * The camera that just holds a box from one side: a sphere round a long animal leaves most of the picture empty.
 * @param {{min: number[], max: number[]}} box @param {number[]} dir from the box to the camera (unit) @param {number} aspect w/h @param {number} margin 1 touches the frame
 * @param {number} [fov] vertical, degrees
 */
export function fitBox(box, dir, aspect, margin, fov = SHEET_FOV) {
	const target = box.min.map((n, i) => (n + box.max[i]) / 2);
	const half = box.min.map((n, i) => Math.max(0.01, (box.max[i] - n) / 2));
	// the picture's right and up; straight up or down there is no level "up"
	const flat = Math.hypot(dir[0], dir[2]);
	const right = flat < 0.04 ? [1, 0, 0] : [dir[2] / flat, 0, -dir[0] / flat];
	const up = [dir[1] * right[2] - dir[2] * right[1], dir[2] * right[0] - dir[0] * right[2], dir[0] * right[1] - dir[1] * right[0]];
	const reach = (/** @type {number[]} */ axis, /** @type {number[]} */ c) => axis[0] * c[0] + axis[1] * c[1] + axis[2] * c[2];
	const tan = Math.tan((fov * Math.PI) / 360);
	let far = 0;
	for (let k = 0; k < 8; k++) {
		const c = half.map((n, i) => (k & (1 << i) ? n : -n));
		far = Math.max(far, reach(dir, c) + (margin * Math.abs(reach(right, c))) / (tan * aspect), reach(dir, c) + (margin * Math.abs(reach(up, c))) / tan);
	}
	return { position: target.map((n, i) => n + dir[i] * far), target };
}

/** columns of a strip: 2-4 in one row, more in even rows @param {number} n */
export const stripColumns = (n) => (n <= 4 ? n : n <= 6 ? 3 : n === 9 ? 3 : 4);

/**
 * Where each picture goes: every cell the same size, the whole no longer than `size` on its longest side.
 * @param {number} count @param {number} columns @param {number} aspect w/h of one cell @param {number} size
 */
export function sheetGrid(count, columns, aspect, size) {
	const rows = Math.ceil(count / columns);
	const byWidth = (size - GAP * (columns - 1)) / columns;
	const byHeight = ((size - GAP * (rows - 1)) / rows) * aspect;
	const w = Math.max(1, Math.floor(Math.min(byWidth, byHeight)));
	const h = Math.max(1, Math.floor(w / aspect));
	return {
		w,
		h,
		width: w * columns + GAP * (columns - 1),
		height: h * rows + GAP * (rows - 1),
		at: Array.from({ length: count }, (_, i) => [(i % columns) * (w + GAP), Math.floor(i / columns) * (h + GAP)])
	};
}

/** @template T @param {T[]} list @param {() => number} random 0 to 1 @returns {T[]} in a new order */
export function shuffled(list, random) {
	const out = list.slice();
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.min(i, Math.floor(random() * (i + 1)));
		[out[i], out[j]] = [out[j], out[i]];
	}
	return out;
}

/** how much of a picture changed since the one before, in % of its pixels @param {ArrayLike<number>} a RGBA @param {ArrayLike<number>} b */
export function changedShare(a, b) {
	const n = Math.min(a.length, b.length) / 4;
	let moved = 0;
	for (let i = 0; i < n * 4; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 30) moved++;
	return n ? Math.round((moved / n) * 1000) / 10 : 0;
}

/** a sheet's warning, the one a single picture has: pictures of one colour with something in the frame
 * @param {{ label: string, seen: string }[]} flat the ones that are @param {number} of how many there are @param {boolean} [blind] never says what is in them @returns {string | null} */
export function flatWarning(flat, of, blind = false) {
	if (!flat.length) return null;
	const which = flat.length === of ? 'every picture is one colour' : flat.length + ' of ' + of + ' pictures are one colour (' + flat.map((f) => f.label).join('; ') + ')';
	return which + ' although ' + (blind ? 'something' : flat[0].seen) + ' is in the frame: do not take it for what the person sees';
}

/** what a strip's answer says about its movement and its timing @param {number[]} changed @param {number[]} times seconds @param {{seconds: number, frames: number}} asked */
export function stripNotes(changed, times, asked) {
	const notes = [];
	if (changed.length && changed.every((c) => c < 0.1)) notes.push('nothing moved between these pictures: is the animation playing?');
	if (times.length < asked.frames) notes.push('this page draws slowly: ' + times.length + ' of ' + asked.frames + ' pictures were taken');
	else if (times[times.length - 1] > asked.seconds * 1.25 + 0.05) notes.push('this page draws slowly: the pictures are further apart than asked, their times are the real ones');
	return notes;
}
