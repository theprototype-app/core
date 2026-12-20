// ai-marks: MARKS ON A REVIEW NOTE, the pure half (a LEAF: only noteReplies' range constant).
//
// A note can carry a small drawing in the 3D view among the objects: arrows, rings and paths. The drawing rides the
// note (the ordinary `annotation` message, the save, the `annotation` undo kind), so it is seen by exactly the people
// who see the note, hides with the pins (the local Pins switch and the Open / Resolved filter) and goes when the note
// goes. Never drawn in Play, Interact, a clean recording or the play app (NoteMarks.svelte decides that).
//
// Points are stored in the note's OWNER frame, like the note's own offset, so a drawing on an object moves with it.
// The tool takes and answers world points; the owner's matrix converts them.
//
//   {kind: 'arrow', points: [tail, head]}
//   {kind: 'ring',  points: [centre], r}            a flat ring (in the owner's frame) of radius r metres
//   {kind: 'path',  points: [p0 … pn], head?: true}  a line through 2..32 points, an arrow head at the end if head
import { NOTE_RANGE_M } from './noteReplies.js';

export const NOTE_MARK_KINDS = /** @type {const} */ (['arrow', 'ring', 'path']);
/** marks on one note, at most */
export const NOTE_MARKS_MAX = 8;
/** points on one path, at most */
export const PATH_POINTS_MAX = 32;
/** a ring's radius, metres */
export const RING_R_MIN = 0.02;
export const RING_R_MAX = 50;
/** one mark's longest stretch, metres: a drawing points at things among the objects, not across the world */
export const MARK_SPAN_MAX = 500;

/** @typedef {{kind: 'arrow'|'ring'|'path', points: number[][], r?: number, head?: true}} NoteMark */

/** @param {unknown} p */
const isPoint = (p) => Array.isArray(p) && p.length === 3 && p.every((v) => typeof v === 'number' && Number.isFinite(v)) && Math.hypot(p[0], p[1], p[2]) <= NOTE_RANGE_M;
/** @param {number[]} p */
const round = (p) => p.map((v) => Math.round(v * 1e4) / 1e4);
/** @param {number[]} a @param {number[]} b */
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/**
 * One mark, or the reason it is refused. @param {any} m @returns {{mark: NoteMark} | {error: string}}
 */
export function checkNoteMark(m) {
	if (!m || typeof m !== 'object' || Array.isArray(m)) return { error: 'an object {kind, points, r?, head?}' };
	const kind = String(m.kind ?? '');
	if (!NOTE_MARK_KINDS.includes(/** @type {any} */ (kind))) return { error: 'kind: one of ' + NOTE_MARK_KINDS.join(', ') };
	const extra = Object.keys(m).filter((k) => !['kind', 'points', 'r', 'head'].includes(k));
	if (extra.length) return { error: 'a mark takes kind, points, r (a ring) and head (a path): not ' + extra.slice(0, 4).join(', ') };
	const pts = m.points;
	const want = kind === 'arrow' ? 'two points [tail, head]' : kind === 'ring' ? 'one point [centre]' : '2 to ' + PATH_POINTS_MAX + ' points';
	if (!Array.isArray(pts)) return { error: 'points: ' + want + ', each [x, y, z]' };
	const n = pts.length;
	if ((kind === 'arrow' && n !== 2) || (kind === 'ring' && n !== 1) || (kind === 'path' && (n < 2 || n > PATH_POINTS_MAX))) return { error: 'points: ' + want };
	if (!pts.every(isPoint)) return { error: 'points: each [x, y, z], three numbers within ' + NOTE_RANGE_M + ' m of the scene origin' };
	const points = pts.map((/** @type {number[]} */ p) => round(p));
	for (let i = 1; i < n; i++) if (dist(points[0], points[i]) > MARK_SPAN_MAX) return { error: 'points: a mark spans at most ' + MARK_SPAN_MAX + ' m' };
	if (kind !== 'ring' && points.every((p) => dist(p, points[0]) < 1e-3)) return { error: 'points: the points are all in one place' };
	/** @type {NoteMark} */
	const mark = { kind: /** @type {any} */ (kind), points };
	if (kind === 'ring') {
		const r = Number(m.r);
		if (!Number.isFinite(r) || r < RING_R_MIN || r > RING_R_MAX) return { error: 'r: the ring radius in metres, ' + RING_R_MIN + ' to ' + RING_R_MAX };
		mark.r = Math.round(r * 1e4) / 1e4;
	} else if (m.r !== undefined) return { error: 'r: only a ring has a radius' };
	if (m.head !== undefined) {
		if (kind !== 'path') return { error: 'head: only a path takes head (an arrow always has one)' };
		if (typeof m.head !== 'boolean') return { error: 'head: true or false' };
		if (m.head) mark.head = true;
	}
	return { mark };
}

/**
 * A tool's marks: all checked, every reason at once; one wrong mark refuses the whole list (a half drawing points at
 * the wrong thing). An empty list is allowed: it takes the drawing away.
 * @param {unknown} input @returns {{marks: NoteMark[]} | {error: string, problems: string[]}}
 */
export function checkNoteMarks(input) {
	if (!Array.isArray(input)) return { error: 'marks: a list of up to ' + NOTE_MARKS_MAX + ' marks ([] takes them away)', problems: [] };
	if (input.length > NOTE_MARKS_MAX) return { error: 'marks: at most ' + NOTE_MARKS_MAX + ' on one note (got ' + input.length + '): leave another note for more', problems: [] };
	/** @type {string[]} */
	const problems = [];
	/** @type {NoteMark[]} */
	const marks = [];
	input.forEach((m, i) => {
		const r = checkNoteMark(m);
		if ('error' in r) problems.push('marks[' + i + ']: ' + r.error);
		else marks.push(r.mark);
	});
	if (problems.length) return { error: 'nothing was drawn: ' + problems[0] + (problems.length > 1 ? ' (and ' + (problems.length - 1) + ' more)' : ''), problems };
	return { marks };
}

/**
 * The boundary normaliser (a save, a peer's message, an undo): the valid marks, at most NOTE_MARKS_MAX; a wrong one is
 * dropped, never drawn. @param {unknown} raw @returns {NoteMark[]}
 */
export function normalizeNoteMarks(raw) {
	if (!Array.isArray(raw)) return [];
	/** @type {NoteMark[]} */
	const out = [];
	for (const m of raw.slice(0, NOTE_MARKS_MAX)) {
		const r = checkNoteMark(m);
		if ('mark' in r) out.push(r.mark);
	}
	return out;
}

/**
 * Map every point of a set (world -> owner frame, or back). @param {NoteMark[]} marks
 * @param {(p: number[]) => number[]} fn @returns {NoteMark[]}
 */
export function mapMarkPoints(marks, fn) {
	return marks.map((m) => ({ ...m, points: m.points.map((p) => round(fn(p))) }));
}
