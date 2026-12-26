// ONE JOB FOR THE WHOLE BODY (a LEAF: no three, no scene; the weights worker runs it, the unit tests call it): open the
// mouth when asked (mouthCut), then weigh every part as one surface with the limits its bones carry (bodyWeights).
import { bodyWeights } from './bodyWeights.js';
import { cutMouth } from './mouthCut.js';
import { laddersOf, thickHalves } from './halfBones.js';
import { legsMissing } from './legCheck.js';
import { jointRings } from './jointRings.js';

/** the most one job takes: past this a phone runs out of memory before the time limit ends it */
export const MAX_BODY_VERTICES = 300000;
export const MAX_BODY_TRIANGLES = 600000;

/** @typedef {{index: ArrayLike<number> | null, attributes: Record<string, {array: Float32Array, size: number}>}} BodyPart */
/** @typedef {{corner: number[], lip: number[], side: number[], chin?: number[], size?: number, bone?: string}} Mouth   bone = the jaw: its FIRST limit is the plane under the mouth line */

/** why a body is too much for one job ('' = it fits) @param {number[]} vertices per part @param {number} [triangles] */
export function bodyTooBig(vertices, triangles = 0) {
	const n = vertices.reduce((a, b) => a + b, 0);
	if (n <= MAX_BODY_VERTICES && triangles <= MAX_BODY_TRIANGLES) return '';
	return 'Too detailed for whole-body weights (' + n + ' vertices, ' + triangles + ' triangles; at most ' + MAX_BODY_VERTICES + ' and ' + MAX_BODY_TRIANGLES + '): simplify it first, or build it with fewer.';
}

/**
 * @param {{parts: BodyPart[], bones: any[], mouth?: Mouth | null, softness?: number, halves?: number[]}} job bones: normalized (parent = index),
 *   with their `limits` / `first`, and what a preset adds (wins, tube, still, radius)
 * @returns {{parts: (BodyPart & {skinIndex: Uint16Array, skinWeight: Float32Array})[], lining: BodyPart | null, cut: number, steps: number, stray: {part: number, at: number[]}[], halves: number[]}} halves = the helpers it kept
 *   a mouth's lining is the last part
 */
export function bodyJob({ parts, bones, mouth = null, softness, halves }) {
	const diag = sizeOf(parts), unfit = legsMissing(parts, bones);
	if (unfit) throw new Error(unfit);
	if (!halves?.length) return weigh({ parts, bones, mouth, softness, halves, diag });
	// a coarse leg gets the points it needs to bend (jointRings.js), unless the body has no room for more
	const more = jointRings(parts, bones, thickHalves(parts.map((p) => ({ positions: p.attributes.position.array })), bones, halves)).parts;
	return weigh({ parts: tooBig(more) ? parts : more, bones, mouth, softness, halves, diag });
}

const tooBig = (/** @type {BodyPart[]} */ parts) => bodyTooBig(parts.map((p) => p.attributes.position.array.length / 3), parts.reduce((n, p) => n + (p.index?.length ?? p.attributes.position.array.length / 3) / 3, 0));

/** the body from corner to corner @param {BodyPart[]} parts */
function sizeOf(parts) {
	const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
	for (const p of parts) {
		const a = p.attributes.position.array;
		for (let i = 0; i < a.length; i++) {
			const v = a[i], k = i % 3;
			if (!Number.isFinite(v)) throw new Error('a point of this mesh is not a number');
			if (v < lo[k]) lo[k] = v;
			if (v > hi[k]) hi[k] = v;
		}
	}
	const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
	if (!(diag > 0)) throw new Error('this mesh has no size');
	return diag;
}

/** @param {{parts: BodyPart[], bones: any[], mouth: Mouth | null, softness?: number, halves?: number[], diag: number}} job diag = the body before it got more points */
function weigh({ parts, bones, mouth, softness, halves, diag }) {
	/** @type {BodyPart | null} */
	let lining = null;
	let cut = 0;
	if (mouth) {
		const size = mouth.size ?? diag * 0.7;
		const r = cutMouth(parts, /** @type {any} */ ({ ...mouth, size }));
		// the cut says of every point beside it which lip it is, and where the jaw ends in front
		bones = bones.map((b) => (b.name !== mouth.bone ? b : { ...b, limits: [...(b.limits ?? []).map((/** @type {any} */ l, /** @type {number} */ i) => (i ? l : { ...l, lip: true })), ...(r.limit ? [r.limit] : [])] }));
		cut = r.cut;
		parts = r.parts;
		if (r.lining) parts = [...parts, (lining = /** @type {any} */ ({ index: r.lining.index, lip: r.lining.lip, attributes: { position: { array: r.lining.positions, size: 3 }, color: { array: r.lining.colors, size: 3 } } }))];
		// a cut can grow a mesh many times over, and its lining more: the size counts again
		const big = tooBig(parts);
		if (big) throw new Error('the mouth cut goes through too much of this mesh. ' + big);
	}
	if (halves) halves = thickHalves(parts.map((p) => ({ positions: p.attributes.position.array })), bones, halves);
	const w = bodyWeights(
		parts.map((p) => ({ positions: p.attributes.position.array, index: p.index, lip: /** @type {any} */ (p).lip })),
		bones.map((b) => ({ ...b, parent: b.parent >= 0 ? bones[b.parent].name : null, wins: b.wins ?? (b.first ? 1e4 : undefined) })),
		{ ...(softness === undefined ? {} : { softness }), ...(halves ? { halves, ladders: laddersOf(bones) } : {}) }
	);
	// small loose pieces on the stretched corner of the mouth: named for the answer, never taken out of the person's model
	const stray = parts.flatMap((p, i) => looseIn(p, w.stray[i]).map((at) => ({ part: i, at })));
	return { parts: parts.map((p, i) => ({ ...p, ...w.parts[i] })), lining, cut, steps: w.steps, stray, halves: halves ?? [] };
}

const SOLID = 8;

/**
 * The middle of each loose piece made of marked points (points at one place are one point: a hard edge has several).
 * A piece with fewer points than a box is a hair card: it lies along the skin and is not named.
 * @param {BodyPart} part @param {Uint8Array} marked @returns {number[][]} the largest first
 */
function looseIn(part, marked) {
	const P = part.attributes.position.array;
	/** @type {Map<string, string>} */
	const up = new Map();
	const key = (/** @type {number} */ v) => P[v * 3] + ',' + P[v * 3 + 1] + ',' + P[v * 3 + 2];
	const top = (/** @type {string} */ k) => {
		for (let u = up.get(k) ?? k; u !== k; u = up.get(k) ?? k) {
			up.set(k, up.get(u) ?? u);
			k = u;
		}
		return k;
	};
	const n = part.index?.length ?? marked.length,
		corner = (/** @type {number} */ t) => (part.index ? part.index[t] : t);
	for (let t = 0; t + 2 < n; t += 3) {
		if (!marked[corner(t)]) continue;
		const keys = [0, 1, 2].map((e) => key(corner(t + e)));
		for (const k of keys) if (!up.has(k)) up.set(k, k);
		for (const k of keys) up.set(top(k), top(keys[0]));
	}
	/** @type {Map<string, {n: number, sum: number[]}>} */
	const pieces = new Map();
	for (const k of [...up.keys()]) {
		const g = pieces.get(top(k)) ?? { n: 0, sum: [0, 0, 0] };
		k.split(',').forEach((x, a) => (g.sum[a] += Number(x)));
		g.n++;
		pieces.set(top(k), g);
	}
	return [...pieces.values()].filter((g) => g.n >= SOLID).sort((a, b) => b.n - a.n).map((g) => g.sum.map((x) => x / g.n));
}
