// @ts-check
// K13: the polygon helpers that replace every "centre point" use in the mesh operators.
//
// An operator that reached for the centroid of a loop (inset toward it, fan a cap from it, pair two loops by
// angle about it, wind a wall away from it) is right only while the loop is STAR-SHAPED from that point; a
// C / U / L outline, or a region with a hole, puts the centroid outside the polygon or on a corner, and the
// result folds. These helpers answer the same questions from the polygon itself:
//   - winding: a new quad on a border side continues the side's own direction in its face (`borderQuad`);
//   - inward offset: per vertex, from the two side normals in the face plane (`inwardSideNormal`,
//     `miterOffset`, `borderOffsets`), clamped where offsets would cross (`offsetCollapseDistance`);
//   - caps: one n-gon ear-clipped by the kernel's `triangulatePolygon` (`polygonTriangles`);
//   - bridges: keep loop order, start where the two loops twist least (`leastTwistShift`);
//   - uv for a new corner: interpolated in its source face (`uvInFace`).
// `seesPoint` is the test an operator uses to keep its old centroid path where that path was right (so
// ordinary convex input stays bit-identical) and switch to these only where it was wrong.
//
// Pure (no three.js, no op mesh): positions are plain [x, y, z] arrays. Shared by extrude / inset, bridge and
// fill; written for bevel and dissolve to reuse.

import { sub, add, scale, dot, cross, normalize } from './rebuild.js';
import { triangulatePolygon } from '../meshKernel/triangulate.js';

/** @typedef {[number, number, number]} Vec */

/** @param {ArrayLike<number>} a */
const lengthSq = (a) => a[0] * a[0] + a[1] * a[1] + a[2] * a[2];

/**
 * The Newell normal of a closed loop, NOT normalised (its length is twice the polygon's area).
 * @param {ArrayLike<number>[]} points @returns {Vec}
 */
export function newellNormal(points) {
	const n = points.length;
	let x = 0;
	let y = 0;
	let z = 0;
	for (let i = 0; i < n; i++) {
		const p = points[i];
		const q = points[(i + 1) % n];
		x += (p[1] - q[1]) * (p[2] + q[2]);
		y += (p[2] - q[2]) * (p[0] + q[0]);
		z += (p[0] - q[0]) * (p[1] + q[1]);
	}
	return [x, y, z];
}

/**
 * The loop's signed area seen from `normal` (unit): positive = counter-clockwise from the normal's tip.
 * @param {ArrayLike<number>[]} points @param {ArrayLike<number>} normal
 */
export function signedArea(points, normal) {
	return dot(newellNormal(points), /** @type {number[]} */ (Array.from(normal))) / 2;
}

/**
 * Does every side of the loop see `point` on its inner side (the loop is star-shaped from it)? Each side
 * a -> b with the point must make a triangle facing along `normal` with twice-area above `eps`. This is the
 * old centroid path's assumption: where it holds, a fan from / inset toward / pairing about the point is
 * right; where it fails, use the other helpers here.
 * @param {ArrayLike<number>[]} points loop in winding order @param {ArrayLike<number>} point
 * @param {ArrayLike<number>} normal facing direction of the loop @param {number} [eps] twice-area floor
 */
export function seesPoint(points, point, normal, eps = 0) {
	const n = points.length;
	const c = /** @type {number[]} */ (Array.from(point));
	const nn = /** @type {number[]} */ (Array.from(normal));
	for (let i = 0; i < n; i++) {
		const a = /** @type {number[]} */ (Array.from(points[i]));
		const b = /** @type {number[]} */ (Array.from(points[(i + 1) % n]));
		if (dot(cross(sub(b, a), sub(c, a)), nn) <= eps) return false;
	}
	return true;
}

/**
 * The corners of a new quad standing on border side a -> b (as its face walks it) whose far side is a2 -> b2
 * (the copies of a and b): [a, b, b2, a2]. The quad takes over the side in the SAME direction the face had
 * (the face moved to the copies, which it walks a2 -> b2, opposite to the quad's b2 -> a2), so it meets the
 * face, its old neighbour and the next quad with no winding conflict, whatever way the copies moved. Use it
 * for extrude walls, inset rings and bevel strips instead of a geometric "face this way" test.
 * @param {number} a @param {number} b @param {number} a2 @param {number} b2 @returns {number[]}
 */
export function borderQuad(a, b, a2, b2) {
	return [a, b, b2, a2];
}

/**
 * The unit normal of side a -> b in the plane of the face that walks it, pointing INTO that face.
 * @param {number[]} a @param {number[]} b @param {number[]} faceNormal unit @returns {Vec}
 */
export function inwardSideNormal(a, b, faceNormal) {
	return normalize(cross(faceNormal, sub(b, a)));
}

/**
 * The miter at a corner between the side coming in (inward normal `nIn`) and the side going out (`nOut`):
 * the offset `o` with o . nIn = o . nOut = 1, so moving the corner by d * o moves both sides inward by d. A
 * corner that turns back on itself (a spike) has no miter; its length is capped at `maxLength` along the
 * bisector, or, for an exact reversal, it steps back along the incoming side.
 * @param {number[]} nIn @param {number[]} nOut @param {number[]} [inDir] incoming side direction (for a reversal)
 * @param {number} [maxLength] @returns {Vec}
 */
export function miterOffset(nIn, nOut, inDir, maxLength = 4) {
	const sum = add(nIn, nOut);
	const denom = 1 + dot(nIn, nOut);
	if (lengthSq(sum) < 1e-18) return inDir ? scale(normalize(inDir), -1) : [0, 0, 0];
	if (denom * maxLength * maxLength < 2) return scale(normalize(sum), maxLength);
	return scale(sum, 1 / denom);
}

/**
 * @typedef {{ a: number, b: number, pa: number[], pb: number[], normal: number[] }} BorderSide
 * a directed border side a -> b (vertex IDs) as its face walks it, its two positions and the face's unit normal
 */

/**
 * Per-vertex inward offsets (per unit distance) of a region's border: a vertex with one side in and one side
 * out gets the miter of the two side normals (each in its own face's plane); any other border vertex (a
 * pinch, a dangling end) gets the mean of its sides' inward normals.
 * @param {BorderSide[]} sides @returns {Map<number, Vec>}
 */
export function borderOffsets(sides) {
	/** @type {Map<number, { into: BorderSide[], out: BorderSide[] }>} */
	const at = new Map();
	const slot = (/** @type {number} */ v) => {
		let s = at.get(v);
		if (!s) at.set(v, (s = { into: [], out: [] }));
		return s;
	};
	for (const s of sides) {
		slot(s.b).into.push(s);
		slot(s.a).out.push(s);
	}
	const inward = (/** @type {BorderSide} */ s) => inwardSideNormal(s.pa, s.pb, s.normal);
	/** @type {Map<number, Vec>} */
	const out = new Map();
	for (const [v, { into, out: from }] of at) {
		if (into.length === 1 && from.length === 1) out.set(v, miterOffset(inward(into[0]), inward(from[0]), sub(into[0].pb, into[0].pa)));
		else {
			let sum = /** @type {Vec} */ ([0, 0, 0]);
			for (const s of [...into, ...from]) sum = add(sum, inward(s));
			out.set(v, normalize(sum));
		}
	}
	return out;
}

/**
 * The clamp: the smallest distance at which an offset border side shrinks to nothing (its two ends' offsets
 * cross); Infinity when no side shrinks. Inset by less than this and no side reverses.
 * @param {BorderSide[]} sides @param {Map<number, number[]>} offsets per unit distance
 */
export function offsetCollapseDistance(sides, offsets) {
	let best = Infinity;
	for (const s of sides) {
		const e = sub(s.pb, s.pa);
		const oa = offsets.get(s.a) ?? [0, 0, 0];
		const ob = offsets.get(s.b) ?? [0, 0, 0];
		const shrink = dot(e, sub(ob, oa));
		if (shrink < 0) best = Math.min(best, -lengthSq(e) / shrink);
	}
	return best;
}

/**
 * Ear-clip a polygon as ONE n-gon with the kernel's `triangulatePolygon` (in the plane of its Newell normal,
 * robust for weakly simple loops): local corner triples, wound like the polygon. Use it for a new cap
 * instead of a fan from a hub vertex.
 * @param {ArrayLike<number>[]} points @returns {number[]}
 */
export function polygonTriangles(points) {
	const n = points.length;
	const coords = new Float64Array(n * 3);
	points.forEach((p, i) => coords.set([p[0], p[1], p[2]], i * 3));
	return triangulatePolygon(coords, n);
}

/**
 * The uv of point `p` interpolated in a source face: barycentric in the face triangle that holds it best
 * (the largest smallest weight; a point just outside extrapolates linearly from the nearest one), so a new
 * corner keeps the face's own mapping and a continuous uv stays seamless.
 * @param {number[][]} points the face's corner positions @param {number[][]} uvs its corner uvs
 * @param {ArrayLike<number>} triangles local corner triples @param {number[]} p @returns {[number, number]}
 */
export function uvInFace(points, uvs, triangles, p) {
	/** @type {[number, number, number] | null} */
	let bestW = null;
	let bestT = 0;
	let bestMin = -Infinity;
	for (let t = 0; t + 2 < triangles.length; t += 3) {
		const A = points[triangles[t]];
		const v0 = sub(points[triangles[t + 1]], A);
		const v1 = sub(points[triangles[t + 2]], A);
		const v2 = sub(p, A);
		const d00 = dot(v0, v0);
		const d01 = dot(v0, v1);
		const d11 = dot(v1, v1);
		const d20 = dot(v2, v0);
		const d21 = dot(v2, v1);
		const den = d00 * d11 - d01 * d01;
		if (!(Math.abs(den) > 1e-24)) continue;
		const wb = (d11 * d20 - d01 * d21) / den;
		const wc = (d00 * d21 - d01 * d20) / den;
		const wa = 1 - wb - wc;
		const min = Math.min(wa, wb, wc);
		if (min > bestMin) {
			bestMin = min;
			bestW = [wa, wb, wc];
			bestT = t;
		}
	}
	if (!bestW) return [uvs[0][0], uvs[0][1]];
	const [ua, ub, uc] = [uvs[triangles[bestT]], uvs[triangles[bestT + 1]], uvs[triangles[bestT + 2]]];
	return [bestW[0] * ua[0] + bestW[1] * ub[0] + bestW[2] * uc[0], bestW[0] * ua[1] + bestW[1] * ub[1] + bestW[2] * uc[1]];
}

/**
 * Bridge pairing: loop B (already in the same rotational direction as loop A) shifted so that corner k of A
 * meets corner (k + shift) of B with the least twist — the smallest sum of squared distances between the
 * two loops' corners taken relative to their own centres. Ties go to the lower shift.
 * @param {number[][]} PA @param {number[][]} PB equal lengths @param {number[]} centreA @param {number[]} centreB
 */
export function leastTwistShift(PA, PB, centreA, centreB) {
	const n = PA.length;
	const ra = PA.map((p) => sub(p, centreA));
	const rb = PB.map((p) => sub(p, centreB));
	let best = 0;
	let bestCost = Infinity;
	for (let s = 0; s < n; s++) {
		let cost = 0;
		for (let k = 0; k < n && cost < bestCost; k++) cost += lengthSq(sub(ra[k], rb[(k + s) % n]));
		if (cost < bestCost * (1 - 1e-12)) {
			bestCost = cost;
			best = s;
		}
	}
	return best;
}
