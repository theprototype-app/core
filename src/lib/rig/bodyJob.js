// ONE JOB FOR THE WHOLE BODY (a LEAF: no three, no scene; the weights worker runs it, the unit tests call it): open the
// mouth when asked (mouthCut), then weigh every part as one surface with the limits its bones carry (bodyWeights).
import { bodyWeights } from './bodyWeights.js';
import { cutMouth } from './mouthCut.js';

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
 * @param {{parts: BodyPart[], bones: any[], mouth?: Mouth | null, softness?: number}} job bones: normalized (parent = index),
 *   with their `limits` / `first`, and what a preset adds (wins, tube, still, radius)
 * @returns {{parts: (BodyPart & {skinIndex: Uint16Array, skinWeight: Float32Array})[], lining: BodyPart | null, cut: number, steps: number, stray: number}}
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
		const r = cutMouth(parts, /** @type {any} */ ({ ...mouth, size }));
		// the cut says of every point beside it which lip it is, and where the jaw ends in front
		bones = bones.map((b) => (b.name !== mouth.bone ? b : { ...b, limits: [...(b.limits ?? []).map((/** @type {any} */ l, /** @type {number} */ i) => (i ? l : { ...l, lip: true })), ...(r.limit ? [r.limit] : [])] }));
		cut = r.cut;
		parts = r.parts;
		if (r.lining) parts = [...parts, (lining = /** @type {any} */ ({ index: r.lining.index, lip: r.lining.lip, attributes: { position: { array: r.lining.positions, size: 3 }, color: { array: r.lining.colors, size: 3 } } }))];
		// a cut can grow a mesh many times over, and its lining more: the size counts again
		const big = bodyTooBig(parts.map((p) => p.attributes.position.array.length / 3), parts.reduce((n, p) => n + (p.index?.length ?? p.attributes.position.array.length / 3) / 3, 0));
		if (big) throw new Error('the mouth cut goes through too much of this mesh. ' + big);
	}
	const w = bodyWeights(
		parts.map((p) => ({ positions: p.attributes.position.array, index: p.index, lip: /** @type {any} */ (p).lip })),
		bones.map((b) => ({ ...b, parent: b.parent >= 0 ? bones[b.parent].name : null, wins: b.wins ?? (b.first ? 1e4 : undefined) })),
		softness === undefined ? {} : { softness }
	);
	// small loose pieces on the stretched corner of the mouth: counted for the answer, never taken out of the person's model
	let stray = 0;
	parts.forEach((p, i) => {
		const s = w.stray[i], n = p.index?.length ?? s.length;
		for (let t = 0; t + 2 < n; t += 3) if (s[p.index ? p.index[t] : t]) stray++;
	});
	return { parts: parts.map((p, i) => ({ ...p, ...w.parts[i] })), lining, cut, steps: w.steps, stray };
}
