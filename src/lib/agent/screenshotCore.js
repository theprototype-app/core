// Roadmap 55 A5 — THE ARITHMETIC OF AN AGENT'S SCREENSHOT. Imports nothing (the unit layer's rule):
// where the temporary camera stands for each view, how big the picture is, and how a LINEAR float
// frame becomes sRGB bytes.
//
// Why the pixel half exists at all: the screenshot renders into an OFFSCREEN render target, so no
// person's canvas or camera is ever touched — and three applies its output colour space and tone
// mapping only when it draws to the canvas (`currentRenderTarget === null`). The target therefore
// holds LINEAR light, and the conversion the canvas would have done is done here.

import { SCREENSHOT_VIEWS, SCREENSHOT_MAX_SIZE, SCREENSHOT_DEFAULT_SIZE } from './contract.js';

/** Smallest side a request may ask for. */
export const SCREENSHOT_MIN_SIZE = 64;

/** @param {any} view @returns {'current'|'top'|'front'|'iso'|'focus'|'camera'} */
export function normalizeView(view) {
	const v = String(view ?? '').toLowerCase();
	return /** @type {any} */ (SCREENSHOT_VIEWS.includes(/** @type {any} */ (v)) ? v : 'iso');
}

/** @param {any} size @returns {number} the longest side, clamped */
export function clampSize(size) {
	const n = Math.round(Number(size));
	if (!Number.isFinite(n) || n <= 0) return SCREENSHOT_DEFAULT_SIZE;
	return Math.max(SCREENSHOT_MIN_SIZE, Math.min(SCREENSHOT_MAX_SIZE, n));
}

/**
 * Output size for a longest side and an aspect (w/h).
 * @param {number} size @param {number} aspect
 * @returns {{w: number, h: number}}
 */
export function frameSize(size, aspect) {
	const a = Number.isFinite(aspect) && aspect > 0 ? Math.max(0.25, Math.min(4, aspect)) : 16 / 9;
	return a >= 1 ? { w: size, h: Math.max(1, Math.round(size / a)) } : { w: Math.max(1, Math.round(size * a)), h: size };
}

/** 17: a framed view is this shape whatever the window is; only `current` keeps the person's canvas */
export const FRAMED_ASPECT = 4 / 3;

/**
 * @param {any} aspect "4:3", "16/9", a number, or nothing
 * @returns {number | null} w/h, null when it does not read as one (frameSize clamps it)
 */
export function parseAspect(aspect) {
	if (typeof aspect === 'number') return Number.isFinite(aspect) && aspect > 0 ? aspect : null;
	if (typeof aspect !== 'string') return null;
	const m = /^\s*(\d*\.?\d+)\s*(?:[:/x]\s*(\d*\.?\d+)\s*)?$/.exec(aspect);
	if (!m) return null;
	const a = Number(m[1]) / (m[2] === undefined ? 1 : Number(m[2]));
	return Number.isFinite(a) && a > 0 ? a : null;
}

/** @param {number[]} v */
function norm(v) {
	const l = Math.hypot(v[0], v[1], v[2]) || 1;
	return [v[0] / l, v[1] / l, v[2] / l];
}

/** Direction FROM the subject TO the camera, per view (Y up; the front looks down -Z). */
export const VIEW_DIRS = /** @type {Record<string, number[]>} */ ({
	top: [0, 1, 0],
	front: [0, 0, 1],
	iso: norm([1, 0.8, 1]),
	focus: norm([1, 0.8, 1])
});

/** The named angles a shot may be taken `from`: direction from the subject to the camera. */
export const SHOT_ANGLES = /** @type {Record<string, number[]>} */ ({
	front: [0, 0, 1],
	back: [0, 0, -1],
	left: [-1, 0, 0],
	right: [1, 0, 0],
	top: [0, 1, 0],
	below: [0, -1, 0],
	iso: VIEW_DIRS.iso
});

/**
 * @param {any} from a name from SHOT_ANGLES, or {yaw, pitch} in degrees: yaw 0 is the front, 90 the right, pitch 90 straight down from above
 * @returns {number[] | null} a unit direction from the subject to the camera
 */
export function dirFrom(from) {
	if (typeof from === 'string') return SHOT_ANGLES[from] ?? null;
	const yaw = Number(from?.yaw);
	const pitch = Number(from?.pitch);
	if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) return null;
	const y = (yaw * Math.PI) / 180;
	const p = (Math.max(-90, Math.min(90, pitch)) * Math.PI) / 180;
	return norm([Math.sin(y) * Math.cos(p), Math.sin(p), Math.cos(y) * Math.cos(p)]);
}

/** @param {any} v @returns {boolean} */
const isPoint = (v) => Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(Number(x)));

/**
 * What a screenshot's options ask for, with no scene and no renderer. Precedence: a free `camera`, then `from`, then `view`.
 * @param {any} opts @param {number} canvasAspect the person's canvas
 * @returns {{problem: string} | {problem: null, view: string, current: boolean, free: {position: number[], target: number[]} | null, dir: number[] | null,
 *   uuids: string[], aspect: number, w: number, h: number, zoom: number, margin: number, subject: string | null}}
 */
export function planShot(opts, canvasAspect) {
	const o = opts ?? {};
	const view = normalizeView(o.view);
	const uuids = [...new Set([...(Array.isArray(o.uuids) ? o.uuids : []), ...(o.uuid ? [o.uuid] : [])].map(String))];
	const free = o.camera ?? null;
	if (free && !(isPoint(free.position) && isPoint(free.target))) return { problem: 'camera needs position and target, each [x,y,z]' };
	if (free && free.position.every((/** @type {any} */ x, /** @type {number} */ i) => Number(x) === Number(free.target[i]))) return { problem: 'camera position and target are the same point' };
	const dir = o.from === undefined || o.from === null ? null : dirFrom(o.from);
	if (o.from !== undefined && o.from !== null && !dir) return { problem: 'from is one of ' + Object.keys(SHOT_ANGLES).join(', ') + ', or {yaw, pitch} in degrees' };
	if (o.aspect !== undefined && o.aspect !== null && parseAspect(o.aspect) === null) return { problem: 'aspect is like "4:3", "1:1", "16:9", or a number' };
	if (!free && view === 'focus' && !uuids.length) return { problem: 'focus needs the uuid of an object in the scene' };
	// mcp-diorama2 (26): through a scene camera — its own pose, so from / camera do not apply
	if (view === 'camera' && uuids.length !== 1) return { problem: 'view camera needs uuid: one camera object in the scene (list_scene shows them)' };
	if (view === 'camera' && (free || dir)) return { problem: 'view camera looks through that camera: leave camera and from out' };
	// 104 A4: what a scene-wide shot frames — 'content' leaves big water and ground planes out, 'scene' everything
	const subject = o.subject === undefined || o.subject === null ? null : String(o.subject).toLowerCase();
	if (subject !== null && subject !== 'content' && subject !== 'scene') return { problem: 'subject is "content" (leave a big sea or ground plane out of the framing) or "scene" (frame everything)' };
	const current = !free && !dir && view === 'current';
	const aspect = parseAspect(o.aspect) ?? (current ? canvasAspect : FRAMED_ASPECT);
	const { w, h } = frameSize(clampSize(o.size), aspect);
	const clampTo = (/** @type {any} */ v, /** @type {number} */ lo, /** @type {number} */ hi, /** @type {number} */ d) => (Number.isFinite(Number(v)) && v !== null && v !== undefined ? Math.max(lo, Math.min(hi, Number(v))) : d);
	return {
		problem: null,
		view,
		current,
		free: free ? { position: free.position.map(Number), target: free.target.map(Number) } : null,
		dir,
		uuids,
		aspect: w / h,
		w,
		h,
		zoom: clampTo(o.zoom, 0.1, 10, 1),
		margin: clampTo(o.margin, 0.5, 4, 1.15),
		subject
	};
}

/**
 * Where the temporary camera stands to frame a sphere (center, radius) from a view. A perspective
 * camera fits the sphere when it stands radius / sin(fov/2) away along the view direction — the
 * NARROWER of the two fovs decides, so a tall frame does not crop a wide scene.
 * @param {'top'|'front'|'iso'|'focus'} view
 * @param {{center: number[], radius: number}} bounds
 * @param {number} fovDeg vertical field of view
 * @param {number} aspect w/h
 * @param {number} [margin] 1 = the sphere touches the frame
 * @param {number[] | null} [dir] from the subject to the camera, instead of the view's own
 * @param {number} [zoom] above 1 stands closer
 * @returns {{position: number[], target: number[], up: number[], near: number, far: number}}
 */
export function viewPose(view, bounds, fovDeg, aspect, margin = 1.15, dir = null, zoom = 1) {
	const r = Math.max(0.05, Number(bounds.radius) || 0);
	const c = bounds.center.map((x) => Number(x) || 0);
	const vFov = ((Math.max(5, Math.min(120, fovDeg || 50)) * Math.PI) / 180) / 2;
	const hFov = Math.atan(Math.tan(vFov) * (aspect > 0 ? aspect : 1));
	const half = Math.min(vFov, hFov);
	const dist = (r * margin) / Math.sin(half) / (zoom > 0 ? zoom : 1);
	const d = dir ?? VIEW_DIRS[view] ?? VIEW_DIRS.iso;
	const position = [c[0] + d[0] * dist, c[1] + d[1] * dist, c[2] + d[2] * dist];
	// looking straight down, "up" on the picture is -Z (north), and straight up +Z, never the degenerate +Y
	const up = d[1] > 0.999 ? [0, 0, -1] : d[1] < -0.999 ? [0, 0, 1] : [0, 1, 0];
	return { position, target: c, up, near: Math.max(0.01, dist - r * 4), far: dist + r * 4 };
}

/**
 * A bounding box as a sphere; an empty box is a small default patch at the origin.
 * @param {{min: number[], max: number[]} | null} box
 */
export function boundsOf(box) {
	if (!box || !box.min.every(Number.isFinite) || !box.max.every(Number.isFinite) || box.min.some((v, i) => v > box.max[i]))
		return { center: [0, 0.5, 0], radius: 4, empty: true };
	const center = box.min.map((v, i) => (v + box.max[i]) / 2);
	const radius = Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) / 2;
	return { center, radius: Math.max(0.25, radius), empty: false };
}

/** linear [0,1] -> sRGB [0,1] @param {number} c */
export function linearToSrgb(c) {
	const x = c <= 0 ? 0 : c >= 1 ? 1 : c;
	return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

/** three's ACESFilmicToneMapping (the fitted RRT+ODT), per channel triple, exposure applied @param {number[]} rgb @param {number} exposure */
export function acesFilmic(rgb, exposure = 1) {
	// three's version scales by exposure / 0.6 and works in the ACES AP1 space
	const e = exposure / 0.6;
	const r = rgb[0] * e;
	const g = rgb[1] * e;
	const b = rgb[2] * e;
	// sRGB -> AP1 (ACESInputMat), column-major as three writes it
	const ir = 0.59719 * r + 0.35458 * g + 0.04823 * b;
	const ig = 0.076 * r + 0.90834 * g + 0.01566 * b;
	const ib = 0.0284 * r + 0.13383 * g + 0.83777 * b;
	/** @param {number} v */
	const rrt = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
	const tr = rrt(ir);
	const tg = rrt(ig);
	const tb = rrt(ib);
	// AP1 -> sRGB (ACESOutputMat)
	return [
		1.60475 * tr - 0.53108 * tg - 0.07367 * tb,
		-0.10208 * tr + 1.10813 * tg - 0.00605 * tb,
		-0.00327 * tr - 0.07276 * tg + 1.07602 * tb
	];
}

/**
 * A linear RGBA frame read back from a render target (BOTTOM row first, as WebGL reads) to
 * top-down sRGB bytes, applying the tone mapping the canvas would have.
 * @param {ArrayLike<number>} src RGBA, floats in linear light (or bytes when `bytes` is true)
 * @param {number} w @param {number} h
 * @param {{toneMapping?: 'none'|'linear'|'aces', exposure?: number, bytes?: boolean}} [opts]
 * @returns {Uint8ClampedArray}
 */
export function linearFrameToSrgb(src, w, h, opts = {}) {
	const out = new Uint8ClampedArray(w * h * 4);
	const exposure = Number.isFinite(opts.exposure) ? /** @type {number} */ (opts.exposure) : 1;
	const scale = opts.bytes ? 1 / 255 : 1;
	const tm = opts.toneMapping ?? 'none';
	/** byte inputs: one table instead of a pow per channel @type {Uint8ClampedArray|null} */
	let lut = null;
	if (opts.bytes && tm === 'none') {
		lut = new Uint8ClampedArray(256);
		for (let i = 0; i < 256; i++) lut[i] = Math.round(linearToSrgb(i / 255) * 255);
	}
	const rgb = [0, 0, 0];
	for (let y = 0; y < h; y++) {
		const from = (h - 1 - y) * w * 4;
		const to = y * w * 4;
		for (let x = 0; x < w; x++) {
			const i = from + x * 4;
			const o = to + x * 4;
			if (lut) {
				out[o] = lut[src[i]];
				out[o + 1] = lut[src[i + 1]];
				out[o + 2] = lut[src[i + 2]];
			} else {
				rgb[0] = src[i] * scale;
				rgb[1] = src[i + 1] * scale;
				rgb[2] = src[i + 2] * scale;
				const m = tm === 'aces' ? acesFilmic(rgb, exposure) : tm === 'linear' ? [rgb[0] * exposure, rgb[1] * exposure, rgb[2] * exposure] : rgb;
				out[o] = Math.round(linearToSrgb(m[0]) * 255);
				out[o + 1] = Math.round(linearToSrgb(m[1]) * 255);
				out[o + 2] = Math.round(linearToSrgb(m[2]) * 255);
			}
			out[o + 3] = 255;
		}
	}
	return out;
}

// ---------------------------------------------------------------- 104 A4 + A5: what a scene-wide shot frames, in words

/** a backdrop is left out of a `content` shot when its ground footprint is more than this many times the rest's */
export const CONTENT_RATIO = 4;
/** views whose framing defaults to `content` when a backdrop dwarfs the rest */
export const CONTENT_VIEWS = Object.freeze(['iso', 'top', 'front']);

/** @param {{min: number[], max: number[]}} b the ground footprint, at least 1 m² */
const footprint = (b) => Math.max(1, (b.max[0] - b.min[0]) * (b.max[2] - b.min[2]));

/**
 * 104 A4: which top-level objects a `content` shot frames. Backdrops (water bodies and flat ground planes) are left
 * out, the biggest first, while one's footprint is more than CONTENT_RATIO times the footprint of everything still
 * framed — so the 80 m ocean round a 24 m island goes, the pool in a garden stays. A terrain is LAND (the owner's
 * island is the content), never a backdrop. Nothing but backdrops = frame them all (today's framing).
 * @param {{uuid: string, name: string, kind: 'water' | 'ground' | 'object', box: {min: number[], max: number[]}}[]} items
 * @returns {{keep: string[], left: {uuid: string, name: string, kind: string}[]}}
 */
export function contentSplit(items) {
	let rest = items.slice();
	/** @type {{uuid: string, name: string, kind: string}[]} */
	const left = [];
	const backdrops = items.filter((i) => i.kind !== 'object').sort((a, b) => footprint(b.box) - footprint(a.box));
	for (const c of backdrops) {
		const others = rest.filter((i) => i !== c);
		if (!others.some((i) => i.kind === 'object')) break;
		const u = { min: [0, 1, 2].map((k) => Math.min(...others.map((o) => o.box.min[k]))), max: [0, 1, 2].map((k) => Math.max(...others.map((o) => o.box.max[k]))) };
		if (footprint(c.box) <= CONTENT_RATIO * footprint(u)) break;
		left.push({ uuid: c.uuid, name: c.name, kind: c.kind });
		rest = others;
	}
	return { keep: rest.map((i) => i.uuid), left };
}

/** the compass side a camera looks from, relative to what it looks at @param {number[]} from @param {number[]} to */
export function compassSide(from, to) {
	const dx = from[0] - to[0];
	const dz = from[2] - to[2];
	const flat = Math.hypot(dx, dz);
	const dy = from[1] - to[1];
	if (flat < 1e-6 || Math.abs(dy) > flat * 4) return dy >= 0 ? 'straight above' : 'straight below';
	// +Z is south (the picture's "up" from the top view is -Z, north)
	const names = ['south', 'south-east', 'east', 'north-east', 'north', 'north-west', 'west', 'south-west'];
	const deg = (Math.atan2(dx, dz) * 180) / Math.PI;
	return 'the ' + names[((Math.round(deg / 45) % 8) + 8) % 8];
}

/**
 * 104 A5: a short text of a frame, built from the scene (not from a vision model), for clients that cannot see
 * the picture (voice). `inView` = objects by their share of the picture, biggest first.
 * @param {{from: number[], target: number[], inView: {name: string, share: number}[], sky?: string | null, under?: string | null, left?: {name: string, kind: string}[], through?: string | null}} f
 * @returns {string}
 */
export function frameText(f) {
	const parts = [];
	const lift = Math.round((f.from[1] - f.target[1]) * 10) / 10;
	parts.push(
		f.through
			? 'Through the camera ' + f.through + '.'
			: 'Seen from ' + compassSide(f.from, f.target) + (Math.abs(lift) >= 0.5 ? ', ' + Math.abs(lift) + ' m ' + (lift > 0 ? 'above' : 'below') + ' what it looks at' : '') + '.'
	);
	const shown = f.inView.filter((o) => o.share >= 0.01).slice(0, 6);
	if (shown.length) parts.push('In the picture: ' + shown.map((o) => o.name + ' (' + Math.round(o.share * 100) + ' %)').join(', ') + '.');
	else parts.push('Nothing of the scene is in the picture.');
	if (f.sky) parts.push('Background: ' + f.sky + '.');
	if (f.under) parts.push('Under the camera: ' + f.under + '.');
	if (f.left?.length) parts.push('Left out of the framing: ' + f.left.map((l) => l.name + ' (' + l.kind + ')').join(', ') + '.');
	return parts.join(' ');
}

// ---------------------------------------------------------------- 110 (110-data-eyes): picture fallbacks
// The data comes first (an edit's `changed`, probe {relate / measure}, edit_mesh {summary}); these are for when the
// numbers leave a doubt. All five are options of the ONE screenshot tool and none moves anybody's view.
//   shading: "wireframe"     the edges, not the surfaces (a loop cut shows; a shaded shot of it shows nothing)
//   shading: "studio"        neutral, even light and a plain backdrop instead of the scene's own (what is it made of?)
//   shading: "grey"          studio light and one plain grey on everything, fur and hair left off: the form alone
//   projection: "ortho"      no perspective: parallel lines stay parallel, a row reads as straight
//   dims: true               the subject's width / height / depth drawn on its box, and answered as numbers
//   selection: true          what is selected (this tab's selection, what other people hold, an Edit Mesh pick) outlined
//   only: true | [uuids]     nothing else in the frame (true = just the subject)
//   compare: "undo"          (110-data-eyes-2) the last AI edit history {action: "undo"} would take back: each changed object's box
//                            before (dashed amber) and now (green), framed on them unless a subject is given
//   words: true              (110-data-eyes-2) no picture: the frame in words and one row per thing in view

export const SHOT_SHADINGS = Object.freeze(['shaded', 'wireframe', 'studio', 'grey']);
export const SHOT_PROJECTIONS = Object.freeze(['perspective', 'ortho']);

/**
 * The picture-fallback options of a shot, checked. `plan` is planShot's answer for the same options.
 * @param {any} opts @param {{view: string, uuids: string[]}} plan
 * @returns {{problem: string} | {problem: null, shading: string, ortho: boolean, dims: boolean, selection: boolean, only: string[] | null, compare: boolean, words: boolean}}
 */
export function planExtras(opts, plan) {
	const o = opts ?? {};
	const given = (/** @type {any} */ v) => v !== undefined && v !== null;
	const shading = given(o.shading) ? String(o.shading).toLowerCase() : 'shaded';
	if (!SHOT_SHADINGS.includes(shading)) return { problem: 'shading is "shaded" (default), "studio" (neutral light, plain backdrop), "grey" (the form alone) or "wireframe"' };
	const asked = given(o.projection) ? String(o.projection).toLowerCase() : 'perspective';
	const projection = asked === 'orthographic' ? 'ortho' : asked;
	if (!SHOT_PROJECTIONS.includes(projection)) return { problem: 'projection is "perspective" (default) or "ortho"' };
	if (projection === 'ortho' && plan.view === 'camera') return { problem: 'projection: view camera draws with that camera\'s own lens; leave projection out' };
	/** @type {string[] | null} */
	let only = null;
	if (o.only === true) {
		if (!plan.uuids.length) return { problem: 'only: true draws just the subject: give uuid or uuids (or only: [uuids])' };
		only = plan.uuids;
	} else if (Array.isArray(o.only) && o.only.length && o.only.every((/** @type {any} */ u) => typeof u === 'string' && u)) only = [...new Set(/** @type {string[]} */ (o.only))];
	else if (given(o.only) && o.only !== false) return { problem: 'only is true (just the subject) or [uuids]' };
	if (given(o.compare) && o.compare !== false && o.compare !== 'undo') return { problem: 'compare is "undo": the last AI edit, before and now' };
	if (given(o.words) && typeof o.words !== 'boolean') return { problem: 'words is true (the frame in words, no picture) or false' };
	return { problem: null, shading, ortho: projection === 'ortho', dims: o.dims === true, selection: o.selection === true, only, compare: o.compare === 'undo', words: o.words === true };
}

/** where a point of the frame is, in words (x, y in -1..1, NDC) @param {number} x @param {number} y */
export function frameSpot(x, y) {
	const col = x < -1 / 3 ? 'left' : x > 1 / 3 ? 'right' : '';
	const row = y > 1 / 3 ? 'top' : y < -1 / 3 ? 'bottom' : '';
	return [row, col].filter(Boolean).join(' ') || 'centre';
}

/**
 * 110 (110-data-eyes-2) screenshot {words: true}: one row per thing in view, biggest first: name, uuid, share of the
 * picture (%), where its middle is (top left … bottom right, centre) and how far from the camera (m). At most `max`.
 * @param {{name: string, uuid?: string, share: number, at?: number[], distance?: number}[]} inView @param {number} [max]
 */
export function wordsRows(inView, max = 12) {
	const shown = inView.filter((o) => o.share >= 0.0005);
	const rows = shown.slice(0, max).map((o) => ({
		name: o.name,
		...(o.uuid ? { uuid: o.uuid } : {}),
		share: Math.round(o.share * 1000) / 10,
		...(o.at ? { at: frameSpot(o.at[0], o.at[1]) } : {}),
		...(Number.isFinite(o.distance) ? { distance: Math.round(Number(o.distance) * 10) / 10 } : {})
	}));
	return { rows, ...(shown.length > max ? { more: shown.length - max } : {}) };
}

/**
 * The twelve edges of a box, as point pairs.
 * @param {number[]} min @param {number[]} max @returns {number[][][]}
 */
export function boxEdges(min, max) {
	const c = (/** @type {number} */ i) => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]];
	/** @type {number[][][]} */
	const out = [];
	for (let i = 0; i < 8; i++) for (const bit of [1, 2, 4]) if (!(i & bit)) out.push([c(i), c(i | bit)]);
	return out;
}

/**
 * The three dimension lines of a box: from its bottom corner nearest the eye, one edge along each axis.
 * @param {number[]} min @param {number[]} max @param {number[]} eye
 * @returns {{axis: 'x' | 'y' | 'z', name: 'width' | 'height' | 'depth', value: number, from: number[], to: number[]}[]}
 */
export function dimLines(min, max, eye) {
	const x = Math.abs(eye[0] - min[0]) <= Math.abs(eye[0] - max[0]) ? [min[0], max[0]] : [max[0], min[0]];
	const z = Math.abs(eye[2] - min[2]) <= Math.abs(eye[2] - max[2]) ? [min[2], max[2]] : [max[2], min[2]];
	const at = [x[0], min[1], z[0]];
	const r = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;
	return [
		{ axis: 'x', name: 'width', value: r(max[0] - min[0]), from: at, to: [x[1], min[1], z[0]] },
		{ axis: 'y', name: 'height', value: r(max[1] - min[1]), from: at, to: [x[0], max[1], z[0]] },
		{ axis: 'z', name: 'depth', value: r(max[2] - min[2]), from: at, to: [x[0], min[1], z[1]] }
	];
}

/** "1.2 m", "35 cm", "4 mm": a length as a person would write it on a drawing @param {number} metres */
export function dimLabel(metres) {
	const m = Math.abs(metres);
	if (m >= 1) return Math.round(m * 100) / 100 + ' m';
	if (m >= 0.01) return Math.round(m * 1000) / 10 + ' cm';
	return Math.round(m * 10000) / 10 + ' mm';
}

/** fw-mcp-enhance B: an answer's numbers to 3 decimals (never -0, never 1.49e-8) @param {number[]} p */
export const mm = (p) => p.map((x) => (typeof x === 'number' && Number.isFinite(x) ? Math.round(x * 1000) / 1000 || 0 : x));
