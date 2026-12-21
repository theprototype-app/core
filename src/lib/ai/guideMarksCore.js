import { sayTool } from '../agent/toolFamilies.js'; // result-hints-profile
// Roadmap 108 U1b (lane 108-marks) — GUIDE MARKS, the pure half (a LEAF: no imports). guideMarks.js draws them.
//
// The assistant points at things on the person's OWN screen the way the docs' pictures do: an arrow, a ring, a
// numbered badge, a short label. A mark is a picture in this tab and nothing else:
//   - never sent: no wire message, never in a save, a recording, a photo, Share as video or an export (the layer is
//     DOM over the canvas; every capture path copies the WebGL canvas only)
//   - takes no pointer events (pointer-events: none on the whole layer): it cannot catch, block or redirect a click
//   - hides while a question card, an approval card or a dialog is open, and does not come back over one
//   - plain text only (no markup, no links, no emoji), at most 80 characters; at most 12 marks; a new call replaces
//     the old set; 20 s by default, at most 120 s; the "<app>'s marks" chip with Clear is up while they are; Esc clears
//
// Style = the docs' marks (docs repo tools/shots/lib/draw.cjs): one warm accent on a dark halo (tokens --mark,
// --mark-halo, --mark-on), a 2.4 px stroke on a 5.2 px halo, a 12.5 px numbered badge, a seeded hand-drawn wobble.
// Never the app's own buttons, cards or toasts.

// ai-marks: 'glow' outlines an object in the 3D view (the selection outline's pass, in this tab only; a box in a headset)
// card-ai-screen-marks: 'path' is a hand-drawn line (a few points, an optional head) in a control's box or in the view
export const MARK_KINDS = /** @type {const} */ (['arrow', 'ring', 'number', 'label', 'glow', 'path']);
/** a path's points, and every path's points in one set together */
export const PATH_POINTS_MIN = 2;
export const PATH_POINTS_MAX = 32;
export const SET_POINTS_MAX = 96;
/** a path in a control's box may reach this far round it (0..1 = the box itself) */
export const BOX_REACH = [-0.5, 1.5];
export const MARKS_MAX = 12;
export const TEXT_MAX = 80;
export const LIFE_DEFAULT_S = 20;
export const LIFE_MAX_S = 120;
/** the docs' sizes, css px */
export const STROKE = 2.4;
export const HALO = 5.2;
export const BADGE_R = 12.5;
/** an edge arrow sits this far inside the viewport's border */
export const EDGE_INSET = 30;

/** @typedef {{kind: 'arrow'|'ring'|'number'|'label'|'glow'|'path', anchor: {object: string} | {at: number[]} | {screen: number[]} | {control: string} | {view: true}, n?: number, text?: string, points?: number[][], head?: boolean}} Mark */

const URLISH = /(https?:|www\.|[a-z0-9-]+\.(com|org|net|io|app|dev|ai)\b|mailto:|javascript:)/i;
const MARKUP = /[<>]|&[a-z#0-9]+;|\[[^\]]*\]\(/i;
const PICTO = /\p{Extended_Pictographic}/u;
// control characters, bidi overrides and zero-width marks: never drawn
// eslint-disable-next-line no-control-regex
const INVISIBLE = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g;

/** @param {unknown} v @param {number} len */
const isVec = (v, len) => Array.isArray(v) && v.length === len && v.every((n) => typeof n === 'number' && Number.isFinite(n));

/**
 * A label's text, or the reason it is refused. Refused, never cut: the assistant writes it again.
 * @param {unknown} raw @returns {{text: string} | {error: string}}
 */
export function plainText(raw) {
	if (raw === undefined || raw === null || raw === '') return { text: '' };
	if (typeof raw !== 'string') return { error: 'text is a string' };
	const text = raw.replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim();
	if ([...text].length > TEXT_MAX) return { error: 'text is at most ' + TEXT_MAX + ' characters (this one has ' + [...text].length + '): say it shorter' };
	if (MARKUP.test(text)) return { error: 'text is plain words: no markup, tags or entities' };
	if (URLISH.test(text)) return { error: 'text is plain words: no links or addresses' };
	if (PICTO.test(text)) return { error: 'text is plain words: no emoji' };
	return { text };
}

/**
 * Check and normalise one call's marks. One wrong mark refuses the whole call (a half-drawn set points at the wrong
 * thing), with every reason at once. `objectExists(uuid)` says whether an object anchor resolves; `controlOk(id)` (phase
 * 2) whether a control anchor does.
 * @param {unknown} input
 * @param {{objectExists?: (uuid: string) => boolean, controlOk?: (id: string) => true | string}} [check]
 * @returns {{marks: Mark[]} | {error: string, problems: string[]}}
 */
export function normalizeMarks(input, check = {}) {
	if (!Array.isArray(input) || !input.length) return { error: 'marks: a list of 1 to ' + MARKS_MAX + ' marks', problems: [] };
	if (input.length > MARKS_MAX) return { error: 'at most ' + MARKS_MAX + ' marks at once (got ' + input.length + ')', problems: [] };
	/** @type {string[]} */
	const problems = [];
	/** @type {Mark[]} */
	const marks = [];
	let setPoints = 0;
	input.forEach((raw, i) => {
		const at = 'marks[' + i + ']';
		const m = raw && typeof raw === 'object' ? /** @type {any} */ (raw) : null;
		if (!m) return void problems.push(at + ': an object {kind, object | at | screen, n?, text?}');
		const kind = String(m.kind ?? '');
		if (!MARK_KINDS.includes(/** @type {any} */ (kind))) return void problems.push(at + '.kind: one of ' + MARK_KINDS.join(', '));
		const given = ['object', 'at', 'screen', 'control'].filter((k) => m[k] !== undefined && m[k] !== null);
		if (kind === 'path') {
			const p = pathMark(m, given, at, check);
			if ('error' in p) return void problems.push(p.error);
			setPoints += /** @type {number[][]} */ (p.mark.points).length;
			return void marks.push(p.mark);
		}
		if (m.points !== undefined || m.head !== undefined) return void problems.push(at + ': points and head belong to a path (kind "path")');
		if (given.length !== 1) return void problems.push(at + ': exactly one anchor: object (a uuid), at ([x, y, z] in the world) or screen ([x, y], 0..1 of the view)');
		/** @type {any} */
		let anchor;
		if (given[0] === 'object') {
			const uuid = String(m.object);
			if (check.objectExists && !check.objectExists(uuid)) return void problems.push(at + '.object: no object "' + uuid.slice(0, 40) + '" in the scene (' + sayTool('list_scene') + ' gives uuids)');
			anchor = { object: uuid };
		} else if (given[0] === 'at') {
			if (!isVec(m.at, 3)) return void problems.push(at + '.at: [x, y, z], three numbers');
			anchor = { at: m.at.map(Number) };
		} else if (given[0] === 'screen') {
			if (!isVec(m.screen, 2) || m.screen.some((/** @type {number} */ n) => n < 0 || n > 1)) return void problems.push(at + '.screen: [x, y] inside the view, each 0..1 from its top-left');
			anchor = { screen: m.screen.map(Number) };
		} else {
			const id = String(m.control);
			const ok = check.controlOk ? check.controlOk(id) : 'control anchors are not available in this build';
			if (ok !== true) return void problems.push(at + '.control: ' + ok);
			anchor = { control: id };
		}
		if (kind === 'glow') {
			if (given[0] !== 'object') return void problems.push(at + ': a glow outlines an object: give object (a uuid)');
			if ((m.text !== undefined && m.text !== null && m.text !== '') || (m.n !== undefined && m.n !== null)) return void problems.push(at + ': a glow takes no text or n (add a label or number mark for words)');
			return void marks.push({ kind: 'glow', anchor });
		}
		/** @type {Mark} */
		const mark = { kind: /** @type {any} */ (kind), anchor };
		if (m.n !== undefined && m.n !== null) {
			const n = Number(m.n);
			if (!Number.isInteger(n) || n < 1 || n > 99) return void problems.push(at + '.n: a whole number 1..99');
			mark.n = n;
		} else if (kind === 'number') mark.n = i + 1;
		const t = plainText(m.text);
		if ('error' in t) return void problems.push(at + '.text: ' + t.error);
		if (t.text) mark.text = t.text;
		if (kind === 'label' && !mark.text) return void problems.push(at + ': a label needs text');
		marks.push(mark);
	});
	if (setPoints > SET_POINTS_MAX) problems.push('at most ' + SET_POINTS_MAX + ' points in one set, all paths together (got ' + setPoints + ')');
	if (problems.length) return { error: 'nothing was drawn: ' + problems[0] + (problems.length > 1 ? ' (and ' + (problems.length - 1) + ' more)' : ''), problems };
	return { marks };
}

/**
 * One path mark, or its reason. Points are [x, y]: in a control's box (control given: 0,0 its top-left, 1,1 its
 * bottom-right, -0.5..1.5 to reach round it), else 0..1 of the view. No object, world or screen anchor; no badge number.
 * @param {any} m @param {string[]} given @param {string} at @param {{controlOk?: (id: string) => true | string}} check
 * @returns {{mark: Mark} | {error: string}}
 */
function pathMark(m, given, at, check) {
	if (given.some((k) => k !== 'control')) return { error: at + ': a path takes points, and control (a ui_tree id) to draw in that control\'s box; no object, at or screen' };
	const pts = m.points;
	if (!Array.isArray(pts) || pts.length < PATH_POINTS_MIN || pts.length > PATH_POINTS_MAX) return { error: at + '.points: ' + PATH_POINTS_MIN + ' to ' + PATH_POINTS_MAX + ' points [x, y]' };
	const boxed = given.length === 1;
	const [lo, hi] = boxed ? BOX_REACH : [0, 1];
	const bad = pts.findIndex((/** @type {unknown} */ p) => !isVec(p, 2) || /** @type {number[]} */ (p).some((n) => n < lo || n > hi));
	if (bad >= 0) return { error: at + '.points[' + bad + ']: [x, y], each ' + lo + '..' + hi + (boxed ? ' of the control\'s box (0,0 its top-left, 1,1 its bottom-right)' : ' of the view from its top-left') };
	if (m.head !== undefined && m.head !== null && typeof m.head !== 'boolean') return { error: at + '.head: true or false (an arrow head on the last point)' };
	if (m.n !== undefined && m.n !== null) return { error: at + ': a path takes no n (add a number mark for a step)' };
	/** @type {any} */
	let anchor = { view: true };
	if (boxed) {
		const id = String(m.control);
		const ok = check.controlOk ? check.controlOk(id) : 'control anchors are not available in this build';
		if (ok !== true) return { error: at + '.control: ' + ok };
		anchor = { control: id };
	}
	/** @type {Mark} */
	const mark = { kind: 'path', anchor, points: pts.map((/** @type {number[]} */ p) => [Number(p[0]), Number(p[1])]) };
	if (m.head === true) mark.head = true;
	const t = plainText(m.text);
	if ('error' in t) return { error: at + '.text: ' + t.error };
	if (t.text) mark.text = t.text;
	return { mark };
}

/**
 * A hand-drawn line through view points: a smooth curve (midpoint quadratics) with a seeded wobble of about a pixel,
 * and an arrow head on the last point when asked. @param {number[][]} pts @param {boolean} head @param {number} seed
 * @returns {string[]}
 */
export function strokePath(pts, head, seed) {
	const r = rng(seed);
	const q = pts.map(([x, y], i) => (i === 0 || i === pts.length - 1 ? [x, y] : [x + (r() - 0.5) * 2, y + (r() - 0.5) * 2]));
	let d = 'M' + f1(q[0][0]) + ' ' + f1(q[0][1]);
	if (q.length === 2) d += 'L' + f1(q[1][0]) + ' ' + f1(q[1][1]);
	else {
		for (let i = 1; i < q.length - 1; i++) {
			const mx = (q[i][0] + q[i + 1][0]) / 2, my = (q[i][1] + q[i + 1][1]) / 2;
			d += 'Q' + f1(q[i][0]) + ' ' + f1(q[i][1]) + ' ' + f1(i === q.length - 2 ? q[i + 1][0] : mx) + ' ' + f1(i === q.length - 2 ? q[i + 1][1] : my);
		}
	}
	const out = [d];
	if (head) {
		const [ex, ey] = q[q.length - 1], [px, py] = q[q.length - 2];
		const ang = Math.atan2(ey - py, ex - px), hl = 13;
		out.push(
			'M' + f1(ex - hl * Math.cos(ang - 0.45)) + ' ' + f1(ey - hl * Math.sin(ang - 0.45)) +
			'L' + f1(ex) + ' ' + f1(ey) +
			'L' + f1(ex - hl * Math.cos(ang + 0.45)) + ' ' + f1(ey - hl * Math.sin(ang + 0.45))
		);
	}
	return out;
}

/** the life of a set, s: default 20, at most 120 @param {unknown} v @returns {{life: number, capped: boolean}} */
export function lifeOf(v) {
	const n = Number(v);
	if (v === undefined || v === null || v === '' || !Number.isFinite(n) || n <= 0) return { life: LIFE_DEFAULT_S, capped: false };
	return { life: Math.min(LIFE_MAX_S, Math.max(1, n)), capped: n > LIFE_MAX_S };
}

/**
 * Normalised device coordinates -> a point in a w x h view (top-left origin). `behind` = the point is behind the camera:
 * its projection is mirrored, so the direction is flipped and the point is pushed far out (it is never on screen).
 * @param {number} nx @param {number} ny @param {boolean} behind @param {number} w @param {number} h
 * @returns {{x: number, y: number, on: boolean}}
 */
export function toView(nx, ny, behind, w, h) {
	let x = nx, y = ny;
	if (behind) {
		x = -x;
		y = -y;
		const len = Math.hypot(x, y) || 1;
		x = (x / len) * 1e4;
		y = (y / len) * 1e4;
	}
	const px = ((x + 1) / 2) * w, py = ((1 - y) / 2) * h;
	return { x: px, y: py, on: !behind && px >= 0 && px <= w && py >= 0 && py <= h };
}

/**
 * Where an off-screen point's edge arrow goes: on the border of the view inset by `inset`, along the line from the
 * view's centre to the point, and the angle it points (radians, screen y down).
 * @param {{x: number, y: number}} p @param {number} w @param {number} h @param {number} [inset]
 * @returns {{x: number, y: number, angle: number}}
 */
export function edgePoint(p, w, h, inset = EDGE_INSET) {
	const cx = w / 2, cy = h / 2;
	const dx = p.x - cx, dy = p.y - cy;
	const hx = Math.max(1, cx - inset), hy = Math.max(1, cy - inset);
	const t = Math.min(Math.abs(dx) > 1e-9 ? hx / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-9 ? hy / Math.abs(dy) : Infinity);
	const k = Number.isFinite(t) ? t : 0;
	return { x: cx + dx * k, y: cy + dy * k, angle: Math.atan2(dy, dx) };
}

/** a stable 31-bit seed from a string (the docs' FNV), so a mark keeps its wobble while it moves @param {string} s */
export function seedOf(s) {
	let h = 2166136261;
	for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
	return (h >>> 0) % 2147483647 || 1;
}

/** a small seeded random in [0, 1) @param {number} seed */
function rng(seed) {
	let s = seed % 2147483647 || 1;
	return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

const f1 = (/** @type {number} */ n) => Math.round(n * 10) / 10;

/**
 * A hand-drawn ellipse: one pass that overshoots its start a little, the radius wobbling a few per cent (the docs'
 * rough.js look, without the library). SVG path data.
 * @param {number} cx @param {number} cy @param {number} rx @param {number} ry @param {number} seed
 */
export function ringPath(cx, cy, rx, ry, seed) {
	const r = rng(seed);
	const start = r() * Math.PI * 2;
	const sweep = Math.PI * 2 + 0.35 + r() * 0.25;
	const steps = 28;
	const pts = [];
	for (let i = 0; i <= steps; i++) {
		const a = start + (sweep * i) / steps;
		const k = 1 + (r() - 0.5) * 0.05 + (i / steps) * 0.06; // the end lands a little outside the start, like a pen
		pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
	}
	// a smooth curve through the points (Catmull-Rom as cubic Béziers)
	let d = 'M' + f1(pts[0][0]) + ' ' + f1(pts[0][1]);
	for (let i = 0; i < pts.length - 1; i++) {
		const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
		const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
		const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
		d += 'C' + f1(c1[0]) + ' ' + f1(c1[1]) + ' ' + f1(c2[0]) + ' ' + f1(c2[1]) + ' ' + f1(p2[0]) + ' ' + f1(p2[1]);
	}
	return d;
}

/**
 * The docs' arrow: from a tail to a head, bent sideways by 12 % of its length, with an open head of two strokes.
 * @param {number} sx @param {number} sy @param {number} ex @param {number} ey @param {number} seed
 * @returns {{line: string, head: string}}
 */
export function arrowPath(sx, sy, ex, ey, seed) {
	const r = rng(seed);
	const len = Math.hypot(ex - sx, ey - sy) || 1;
	const ux = (ex - sx) / len, uy = (ey - sy) / len;
	const bend = (0.1 + r() * 0.04) * len;
	const mx = (sx + ex) / 2 - uy * bend, my = (sy + ey) / 2 + ux * bend;
	const line = 'M' + f1(sx) + ' ' + f1(sy) + 'Q' + f1(mx) + ' ' + f1(my) + ' ' + f1(ex) + ' ' + f1(ey);
	const ang = Math.atan2(ey - my, ex - mx), hl = 13;
	const head =
		'M' + f1(ex - hl * Math.cos(ang - 0.45)) + ' ' + f1(ey - hl * Math.sin(ang - 0.45)) +
		'L' + f1(ex) + ' ' + f1(ey) +
		'L' + f1(ex - hl * Math.cos(ang + 0.45)) + ' ' + f1(ey - hl * Math.sin(ang + 0.45));
	return { line, head };
}

/**
 * Where an arrow starts for a target at (tx, ty) of radius `rad` in a w x h view: towards the view's centre, the
 * docs' 80 px beyond the target (a target AT the centre gets its tail below-left). Returns the tail and the head
 * (just short of the target's edge).
 * @param {number} tx @param {number} ty @param {number} rad @param {number} w @param {number} h
 */
export function arrowTail(tx, ty, rad, w, h) {
	let dx = w / 2 - tx, dy = h / 2 - ty;
	if (Math.hypot(dx, dy) < 40) (dx = -0.6), (dy = 0.8);
	const len = Math.hypot(dx, dy) || 1;
	const reach = rad + 80;
	const sx = tx + (dx / len) * reach, sy = ty + (dy / len) * reach;
	const ex = tx + (dx / len) * (rad + 6), ey = ty + (dy / len) * (rad + 6);
	return { sx, sy, ex, ey };
}

/** the chip's words for an app ("Claude's marks") @param {string} by */
export function chipWords(by) {
	const who = String(by || 'The assistant').trim() || 'The assistant';
	return who + (/s$/i.test(who) ? "' marks" : "'s marks");
}

/** text that would run off the view goes to the other side @param {string} text @param {number} x @param {number} w */
const sideOf = (text, x, w) => (x + 14 + String(text).length * 8.4 > w - 6 ? 'end' : 'start');
/** @param {number} y @param {number} h */
const clampY = (y, h) => Math.max(18, Math.min(h - 10, y));

/**
 * One mark's drawing in a w x h view, from its place this frame (guideMarks.computeFrame's item): the strokes (SVG path
 * data, each drawn as a halo then the ink), the numbered badge, the label and a dot. PURE, so the layout is tested.
 * @param {any} it {kind, n?, text?, x, y, rx?, ry?, edge?, angle?} @param {number} w @param {number} h @param {number} seed
 * @returns {{strokes: string[], badge: null | {x: number, y: number}, label: null | {x: number, y: number, anchor: 'start'|'end'}, dot: null | {x: number, y: number}}}
 */
export function layoutMark(it, w, h, seed) {
	/** @type {string[]} */
	const strokes = [];
	/** @type {null | {x: number, y: number}} */
	let badge = null;
	/** @type {null | {x: number, y: number, anchor: 'start'|'end'}} */
	let label = null;
	/** @type {null | {x: number, y: number}} */
	let dot = null;
	const hasN = it.n !== undefined && it.n !== null;
	if (it.kind === 'path') {
		const pts = /** @type {number[][]} */ (it.pts ?? []);
		if (pts.length < 2) return { strokes, badge, label, dot };
		strokes.push(...strokePath(pts, !!it.head, seed));
		if (it.text) {
			const [ex, ey] = pts[pts.length - 1];
			const lx = ex + 12;
			const anchor = sideOf(it.text, lx, w);
			label = { x: anchor === 'end' ? ex - 12 : lx, y: clampY(ey - 12, h), anchor };
		}
		return { strokes, badge, label, dot };
	}
	if (it.edge) {
		// off screen: a short arrow on the border pointing out at it, the badge and the words behind it
		const ux = Math.cos(it.angle), uy = Math.sin(it.angle);
		const a = arrowPath(it.x - ux * 30, it.y - uy * 30, it.x + ux * 4, it.y + uy * 4, seed);
		strokes.push(a.line, a.head);
		if (hasN) badge = { x: it.x - ux * 46, y: it.y - uy * 46 };
		if (it.text) label = { x: it.x - ux * (hasN ? 62 : 40), y: clampY(it.y - uy * 40, h), anchor: ux > 0 ? 'end' : 'start' };
		return { strokes, badge, label, dot };
	}
	const rx = it.rx ?? 26, ry = it.ry ?? 26;
	if (it.kind === 'ring') {
		strokes.push(ringPath(it.x, it.y, rx, ry, seed));
		const k = Math.SQRT1_2;
		if (hasN) badge = { x: it.x - rx * k, y: it.y - ry * k };
		if (it.text) {
			// the docs' rule: the words go on the side of the badge (or the ring's top-left) away from the target; only when
			// they would run off the view's left edge do they go right of the ring
			const ox = badge ? badge.x - BADGE_R - 6 : it.x - rx * k - 4;
			const oy = badge ? badge.y : it.y - ry * k - 6;
			label = ox - String(it.text).length * 8.4 > 6 ? { x: ox, y: clampY(oy, h), anchor: 'end' } : { x: it.x + rx + 10, y: clampY(it.y, h), anchor: 'start' };
		}
	} else if (it.kind === 'arrow') {
		const rad = Math.min(rx, ry) > 26 ? Math.min(rx, ry) : 8;
		const t = arrowTail(it.x, it.y, rad, w, h);
		const a = arrowPath(t.sx, t.sy, t.ex, t.ey, seed);
		strokes.push(a.line, a.head);
		if (hasN) badge = { x: t.sx, y: t.sy };
		if (it.text) {
			const right = t.sx >= it.x;
			const lx = t.sx + (hasN ? BADGE_R + 6 : 6) * (right ? 1 : -1);
			label = { x: lx, y: clampY(t.sy + (hasN ? 0 : 4), h), anchor: right ? sideOf(it.text, lx, w) : 'end' };
		}
	} else if (it.kind === 'number') {
		const big = Math.min(rx, ry) > 26;
		badge = big ? { x: it.x - rx * 0.7, y: it.y - ry * 0.7 } : { x: it.x, y: it.y };
		if (it.text) {
			const lx = badge.x + BADGE_R + 6;
			const anchor = sideOf(it.text, lx, w);
			label = { x: anchor === 'end' ? badge.x - BADGE_R - 6 : lx, y: clampY(badge.y, h), anchor };
		}
	} else {
		dot = { x: it.x, y: it.y };
		const lx = it.x + 10;
		const anchor = sideOf(it.text, lx, w);
		label = { x: anchor === 'end' ? it.x - 10 : lx, y: clampY(it.y - 10, h), anchor };
	}
	return { strokes, badge, label, dot };
}
