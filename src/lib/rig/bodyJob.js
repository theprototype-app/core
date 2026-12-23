// ONE JOB FOR THE WHOLE BODY (a LEAF: no three, no scene; the weights worker runs it, the unit tests call it): open the
// mouth when asked (mouthCut), then weigh every part as one surface with the limits its bones carry (bodyWeights).
import { bodyWeights } from './bodyWeights.js';
import { cutMouth } from './mouthCut.js';

/** the most one job takes: past this a phone runs out of memory before the time limit ends it */
export const MAX_BODY_VERTICES = 300000;
export const MAX_BODY_TRIANGLES = 600000;

/** @typedef {{index: ArrayLike<number> | null, attributes: Record<string, {array: Float32Array, size: number}>}} BodyPart */
/** @typedef {{corner: number[], lip: number[], side: number[], size?: number}} Mouth */

/** why a body is too much for one job ('' = it fits) @param {number[]} vertices per part @param {number} [triangles] */
export function bodyTooBig(vertices, triangles = 0) {
	const n = vertices.reduce((a, b) => a + b, 0);
	if (n <= MAX_BODY_VERTICES && triangles <= MAX_BODY_TRIANGLES) return '';
	return 'Too detailed for whole-body weights (' + n + ' vertices, ' + triangles + ' triangles; at most ' + MAX_BODY_VERTICES + ' and ' + MAX_BODY_TRIANGLES + '): simplify it first, or build it with fewer.';
}

/**
 * A point that lies ON the mouth line belongs to neither lip: the cut would call it one and its weights the other. Move
 * such points off the line by `gap` (a hair: under a thousandth of the body).
 * @param {BodyPart[]} parts @param {Mouth} m @param {number} gap @returns {BodyPart[]}
 */
function offTheLine(parts, m, gap) {
	const a = m.lip.map((v, k) => v - m.corner[k]), s = m.side;
	const n = [s[1] * a[2] - s[2] * a[1], s[2] * a[0] - s[0] * a[2], s[0] * a[1] - s[1] * a[0]], l = Math.hypot(...n) || 1;
	return parts.map((p) => {
		const P = p.attributes.position.array.slice();
		for (let i = 0; i < P.length; i += 3) {
			const h = ((P[i] - m.corner[0]) * n[0] + (P[i + 1] - m.corner[1]) * n[1] + (P[i + 2] - m.corner[2]) * n[2]) / l;
			if (Math.abs(h) < gap) for (let k = 0; k < 3; k++) P[i + k] += (n[k] / l) * ((h < 0 ? -gap : gap) - h);
		}
		return { ...p, attributes: { ...p.attributes, position: { array: P, size: 3 } } };
	});
}

/**
 * @param {{parts: BodyPart[], bones: any[], mouth?: Mouth | null, softness?: number}} job bones: normalized (parent = index),
 *   with their `limits` / `first`, and what a preset adds (wins, tube, still, radius)
 * @returns {{parts: (BodyPart & {skinIndex: Uint16Array, skinWeight: Float32Array})[], lining: BodyPart | null, cut: number, steps: number}}
 *   a mouth's lining is the last part
 */
export function bodyJob({ parts, bones, mouth = null, softness }) {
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
	/** @type {BodyPart | null} */
	let lining = null;
	let cut = 0;
	if (mouth) {
		const size = mouth.size ?? diag * 0.7;
		const r = cutMouth(offTheLine(parts, mouth, size * 2.4e-4), { ...mouth, size });
		cut = r.cut;
		parts = r.parts;
		if (r.lining) parts = [...parts, (lining = { index: r.lining.index, attributes: { position: { array: r.lining.positions, size: 3 } } })];
	}
	const w = bodyWeights(
		parts.map((p) => ({ positions: p.attributes.position.array, index: p.index })),
		bones.map((b) => ({ ...b, parent: b.parent >= 0 ? bones[b.parent].name : null, wins: b.wins ?? (b.first ? 1e4 : undefined) })),
		softness === undefined ? {} : { softness }
	);
	return { parts: parts.map((p, i) => ({ ...p, ...w.parts[i] })), lining, cut, steps: w.steps };
}
