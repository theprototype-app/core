// Roadmap 99 K5 (lane 99-live, row 1): the edit session's TRIANGLE FRAME — flat arrays over the live geometry,
// replacing the Vector3 triangle soup (`FS.workingTris`, ~200k Vector3 at 67k triangles, rebuilt on every swap).
//
// A frame reads exactly what is drawn: the position attribute itself (zero-copy when it is a plain non-indexed
// Float32 attribute — every geometry an operator commits — else one expanded copy), the material slot per
// triangle and the uv per corner. Its triangle order is the op mesh's output view, so a triangle index means the
// same thing to the frame, the selection, the overlay and the kernel. `weld` adds an integer vertex id per corner
// whose classes are exactly faceEdit's `keyOf` grid (= the op mesh's OP_WELD), built once per frame and only when
// an adjacency reader asks.
//
// The helpers below are the ONE implementation of each topology reader; faceEdit's soup-shaped exports (VR, the
// agent path, the e2e suites) reach them through `frameOfTris`. A live edit (row 2) writes the position attribute
// in place, so the frame stays valid while a grab runs (positions are read live; the weld describes the grab's
// start, which is what every grab-time reader wants).
import * as THREE from 'three';

/**
 * @typedef {{
 *   count: number,
 *   P: Float32Array | Float64Array,
 *   M: Int32Array | null,
 *   UV: Float32Array | Float64Array | null,
 *   V: Int32Array | null,
 *   nV: number,
 *   geometry: any,
 *   live: boolean
 * }} TriFrame
 * `P` = x,y,z per corner (corner c of triangle t at (3t+c)*3); `M` = slot per triangle (null = all 0);
 * `UV` = u,v per corner (null = untextured); `V` = the weld (null until `weld`); `live` = `P` IS the
 * geometry's position array (a write to one is a write to the other).
 */

/** the editor's weld grid (faceEdit `keyOf`, meshOps OP_WELD) */
const SCALE = 1e4;

/** the welded key of a point (faceEdit's keyOf, verbatim) @param {number} x @param {number} y @param {number} z */
export function keyOf(x, y, z) {
	return `${Math.round(x * SCALE)},${Math.round(y * SCALE)},${Math.round(z * SCALE)}`;
}

/**
 * The frame of a geometry (index expanded, interleaved / normalized attributes read through the accessors —
 * readTriangles' values exactly). @param {any} geometry @returns {TriFrame}
 */
export function frameOfGeometry(geometry) {
	const pos = geometry.attributes.position;
	const index = geometry.index;
	const corners = index ? index.count : pos.count;
	const count = Math.floor(corners / 3);
	const plain =
		!index && !pos.isInterleavedBufferAttribute && !pos.normalized && pos.itemSize === 3 && pos.array instanceof Float32Array;
	/** @type {Float32Array} */
	let P;
	if (plain) P = pos.array;
	else {
		P = new Float32Array(count * 9);
		for (let i = 0; i < count * 3; i++) {
			const j = index ? index.getX(i) : i;
			P[i * 3] = pos.getX(j);
			P[i * 3 + 1] = pos.getY(j);
			P[i * 3 + 2] = pos.getZ(j);
		}
	}
	/** @type {Int32Array | null} */
	let M = null;
	if (geometry.groups?.length) {
		const slots = new Int32Array(corners);
		for (const group of geometry.groups) {
			const start = Math.max(group.start | 0, 0);
			const end = Math.min(start + (group.count | 0), corners);
			for (let i = start; i < end; i++) slots[i] = group.materialIndex || 0;
		}
		M = new Int32Array(count);
		let any = false;
		for (let t = 0; t < count; t++) if ((M[t] = slots[t * 3] || 0)) any = true;
		if (!any) M = null;
	}
	const uvAttr = geometry.attributes.uv;
	/** @type {Float32Array | null} */
	let UV = null;
	if (uvAttr) {
		UV = new Float32Array(count * 6);
		for (let i = 0; i < count * 3; i++) {
			const j = index ? index.getX(i) : i;
			UV[i * 2] = uvAttr.getX(j);
			UV[i * 2 + 1] = uvAttr.getY(j);
		}
	}
	return { count, P, M, UV, V: null, nV: 0, geometry, live: plain };
}

/**
 * The frame of a triangle soup (`[Vector3, Vector3, Vector3]` with `mi` / `uv`): Float64, the soup's values
 * exactly. @param {any[]} tris @returns {TriFrame}
 */
export function frameOfTris(tris) {
	const count = tris.length;
	const P = new Float64Array(count * 9);
	/** @type {Int32Array | null} */
	let M = null;
	const textured = tris.some((t) => !!t.uv);
	const UV = textured ? new Float64Array(count * 6) : null;
	for (let t = 0; t < count; t++) {
		const tri = tris[t];
		for (let c = 0; c < 3; c++) {
			const v = tri[c];
			P[t * 9 + c * 3] = v.x;
			P[t * 9 + c * 3 + 1] = v.y;
			P[t * 9 + c * 3 + 2] = v.z;
			if (UV && tri.uv) {
				UV[t * 6 + c * 2] = tri.uv[c][0];
				UV[t * 6 + c * 2 + 1] = tri.uv[c][1];
			}
		}
		if (tri.mi) (M ??= new Int32Array(count))[t] = tri.mi;
	}
	return { count, P, M, UV, V: null, nV: 0, geometry: null, live: false };
}

/**
 * The integer weld: a vertex id per corner, equal exactly when the corners' `keyOf` keys are equal (the
 * editor's 1e-4 grid; ids in first-seen corner order). Built once per frame. @param {TriFrame} f
 * @returns {Int32Array}
 */
export function weld(f) {
	if (f.V) return f.V;
	const n = f.count * 3;
	const V = new Int32Array(n);
	const P = f.P;
	const R = new Int32Array(n * 3);
	let small = true;
	for (let i = 0; i < n * 3; i++) {
		const r = Math.round(P[i] * SCALE);
		if (!(r > -2147483648 && r < 2147483647)) {
			small = false;
			break;
		}
		R[i] = r === 0 ? 0 : r; // -0 keys as 0 (keyOf's template string does)
	}
	let nV = 0;
	if (small) {
		let size = 16;
		while (size < n * 2) size <<= 1;
		const mask = size - 1;
		const table = new Int32Array(size).fill(-1); // -> the representative corner
		const idOf = new Int32Array(n);
		for (let i = 0; i < n; i++) {
			const x = R[i * 3];
			const y = R[i * 3 + 1];
			const z = R[i * 3 + 2];
			let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & mask;
			for (;;) {
				const rep = table[h];
				if (rep < 0) {
					table[h] = i;
					idOf[i] = V[i] = nV++;
					break;
				}
				if (R[rep * 3] === x && R[rep * 3 + 1] === y && R[rep * 3 + 2] === z) {
					V[i] = idOf[rep];
					break;
				}
				h = (h + 1) & mask;
			}
		}
	} else {
		/** @type {Map<string, number>} */
		const ids = new Map();
		for (let i = 0; i < n; i++) {
			const k = keyOf(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
			let id = ids.get(k);
			if (id === undefined) ids.set(k, (id = nV++));
			V[i] = id;
		}
	}
	f.V = V;
	f.nV = nV;
	return V;
}

/** union-find over `n` items @param {number} n */
export function unionFind(n) {
	const parent = new Int32Array(n);
	for (let i = 0; i < n; i++) parent[i] = i;
	/** @param {number} a */
	const find = (a) => {
		while (parent[a] !== a) {
			parent[a] = parent[parent[a]];
			a = parent[a];
		}
		return a;
	};
	return { parent, find };
}

/**
 * The connected components ("shells") of the whole frame, welded: tri-index groups in order of their first
 * triangle (shellsOfTris). @param {TriFrame} f @returns {number[][]}
 */
export function shellsOf(f) {
	const V = weld(f);
	const n = f.count;
	const { parent, find } = unionFind(n);
	const first = new Int32Array(f.nV).fill(-1);
	for (let t = 0; t < n; t++)
		for (let c = 0; c < 3; c++) {
			const v = V[t * 3 + c];
			if (first[v] < 0) first[v] = t;
			else parent[find(first[v])] = find(t);
		}
	return groupByRoot(n, find);
}

/** @param {number} n @param {(i: number) => number} find @returns {number[][]} */
export function groupByRoot(n, find) {
	/** @type {Map<number, number[]>} */
	const groups = new Map();
	for (let i = 0; i < n; i++) {
		const root = find(i);
		let list = groups.get(root);
		if (!list) groups.set(root, (list = []));
		list.push(i);
	}
	return [...groups.values()];
}

/** the normal tolerance that makes two corners one smoothing group, and a corner "flat" */
const SAME_NORMAL = 1e-5;

/**
 * three's per-triangle normal as computeVertexNormals stores it: (c-b) x (a-b), rounded to Float32, then normalized
 * from the rounded values and rounded again. Writes x,y,z at out[o..o+2]. @param {ArrayLike<number>} P
 * @param {number} t @param {Float32Array | Float64Array} out @param {number} o
 */
function faceNormalF32(P, t, out, o) {
	const i = t * 9;
	const ax = P[i], ay = P[i + 1], az = P[i + 2];
	const bx = P[i + 3], by = P[i + 4], bz = P[i + 5];
	const cbx = P[i + 6] - bx, cby = P[i + 7] - by, cbz = P[i + 8] - bz;
	const abx = ax - bx, aby = ay - by, abz = az - bz;
	const x = Math.fround(cby * abz - cbz * aby);
	const y = Math.fround(cbz * abx - cbx * abz);
	const z = Math.fround(cbx * aby - cby * abx);
	const len = Math.sqrt(x * x + y * y + z * z) || 1;
	const s = 1 / len;
	out[o] = Math.fround(x * s);
	out[o + 1] = Math.fround(y * s);
	out[o + 2] = Math.fround(z * s);
}

/**
 * The normal update for a set of corners about to move, planned from the CURRENT positions and normals (call before
 * the move). `null` when the geometry has no usable normal attribute (the caller recomputes in full).
 * @param {TriFrame} f @param {ArrayLike<number> | null} normals the normal attribute's array (x,y,z per corner)
 * @param {ArrayLike<number>} moved corner indices (3t + c) that will move
 * @param {{ smooth?: boolean }} [options] `smooth` = a smooth-shaded object (terrain, shading 'smooth'): every corner
 *   at a vertex is one group, smoothWeldedNormals' rule
 */
export function normalPlan(f, normals, moved, options = {}) {
	if (!normals || normals.length < f.count * 9) return null;
	const V = weld(f);
	const nV = f.nV;
	/** vertices of the touched triangles */
	const hot = new Uint8Array(nV);
	const touchedTri = new Uint8Array(f.count);
	for (let i = 0; i < moved.length; i++) touchedTri[Math.floor(moved[i] / 3)] = 1;
	for (let t = 0; t < f.count; t++) if (touchedTri[t]) for (let c = 0; c < 3; c++) hot[V[t * 3 + c]] = 1;
	/** @type {number[]} */
	const list = [];
	for (let i = 0; i < f.count * 3; i++) if (hot[V[i]]) list.push(i);
	const corners = Int32Array.from(list);
	const n = corners.length;
	const flat = new Uint8Array(n);
	const face = new Float64Array(3);
	for (let k = 0; k < n && !options.smooth; k++) {
		const ci = corners[k];
		faceNormalF32(f.P, Math.floor(ci / 3), face, 0);
		const o = ci * 3;
		flat[k] =
			Math.abs(normals[o] - face[0]) < SAME_NORMAL &&
			Math.abs(normals[o + 1] - face[1]) < SAME_NORMAL &&
			Math.abs(normals[o + 2] - face[2]) < SAME_NORMAL
				? 1
				: 0;
	}
	// smoothing groups among the non-flat corners of each vertex: equal old normals (members in corner order)
	const group = new Int32Array(n).fill(-1);
	/** @type {number[][]} */
	const groups = [];
	/** vertex -> its groups so far (indices into `groups`) @type {Map<number, number[]>} */
	const byVertex = new Map();
	for (let k = 0; k < n; k++) {
		if (flat[k]) continue;
		const ci = corners[k];
		const v = V[ci];
		const o = ci * 3;
		let mine = byVertex.get(v);
		if (!mine) byVertex.set(v, (mine = []));
		let gi = options.smooth && mine.length ? mine[0] : -1;
		for (const g of gi < 0 ? mine : []) {
			const r = corners[groups[g][0]] * 3;
			if (
				Math.abs(normals[o] - normals[r]) < SAME_NORMAL &&
				Math.abs(normals[o + 1] - normals[r + 1]) < SAME_NORMAL &&
				Math.abs(normals[o + 2] - normals[r + 2]) < SAME_NORMAL
			) {
				gi = g;
				break;
			}
		}
		if (gi < 0) {
			gi = groups.length;
			groups.push([]);
			mine.push(gi);
		}
		groups[gi].push(k);
		group[k] = gi;
	}
	return { corners, flat, group, groups };
}

/**
 * Apply a normal plan after the move: writes the touched corners' normals into `normals` (Float32).
 * @param {TriFrame} f @param {Float32Array} normals @param {{ corners: Int32Array, flat: Uint8Array, group: Int32Array,
 * groups: number[][] }} plan
 */
export function applyNormalPlan(f, normals, plan) {
	const { corners, flat, groups } = plan;
	const n = corners.length;
	const face = new Float64Array(n * 3);
	for (let k = 0; k < n; k++) faceNormalF32(f.P, Math.floor(corners[k] / 3), face, k * 3);
	for (let k = 0; k < n; k++) {
		if (!flat[k]) continue;
		const o = corners[k] * 3;
		normals[o] = face[k * 3];
		normals[o + 1] = face[k * 3 + 1];
		normals[o + 2] = face[k * 3 + 2];
	}
	for (const members of groups) {
		let x = 0, y = 0, z = 0;
		for (const k of members) (x += face[k * 3]), (y += face[k * 3 + 1]), (z += face[k * 3 + 2]);
		if (members.length < 2) {
			// a lone smooth corner (its vertex's other corners are flat or split): its own face normal, as
			// computeVertexNormals gives it (smoothWeldedNormals skips a group of one)
			const o = corners[members[0]] * 3;
			normals[o] = x;
			normals[o + 1] = y;
			normals[o + 2] = z;
			continue;
		}
		const len = Math.sqrt(x * x + y * y + z * z) || 1;
		const s = 1 / len;
		const nx = Math.fround(x * s), ny = Math.fround(y * s), nz = Math.fround(z * s);
		for (const k of members) {
			const o = corners[k] * 3;
			normals[o] = nx;
			normals[o + 1] = ny;
			normals[o + 2] = nz;
		}
	}
}

/**
 * The corners whose positions differ between two arrays of the same length (x,y,z per corner).
 * @param {ArrayLike<number>} a @param {ArrayLike<number>} b @returns {Int32Array}
 */
export function changedCorners(a, b) {
	/** @type {number[]} */
	const out = [];
	for (let i = 0, n = Math.min(a.length, b.length) / 3; i < n; i++) {
		const o = i * 3;
		if (a[o] !== b[o] || a[o + 1] !== b[o + 1] || a[o + 2] !== b[o + 2]) out.push(i);
	}
	return Int32Array.from(out);
}

/**
 * How rectangular a candidate quad is (lower is better), or null when the ring
 * is concave or degenerate — which means those two triangles do NOT form a quad.
 * @param {any[]} ring 4 corners in order @param {any} normal
 */
export function quadScore(ring, normal) {
	let score = 0;
	let sign = 0;
	for (let i = 0; i < 4; i++) {
		const cur = ring[i];
		const u = new THREE.Vector3().subVectors(ring[(i + 3) % 4], cur);
		const v = new THREE.Vector3().subVectors(ring[(i + 1) % 4], cur);
		if (u.lengthSq() < 1e-12 || v.lengthSq() < 1e-12) return null;
		u.normalize();
		v.normalize();
		// every corner must turn the same way around the face normal, or the ring
		// folds over itself (the bow-tie case)
		const turn = new THREE.Vector3().crossVectors(v, u).dot(normal);
		if (Math.abs(turn) < 1e-9) return null; // collinear corner
		if (sign === 0) sign = Math.sign(turn);
		else if (Math.sign(turn) !== sign) return null; // concave
		// squareness: 0 at a right angle, approaching 1 as the corner collapses
		score += Math.abs(u.dot(v));
	}
	return score;
}

/**
 * fw-mesh-features: a geometry's face partition, stored (`__topo`) else derived exactly as the face editor derives
 * it (pairQuadsOf + quadScore at 0.999, a lone triangle its own face), so the subdivision view's surface and
 * Apply (subdivide_smooth through facePartitionOf) start from the same faces.
 * @param {any} geometry @param {number[][] | null} stored @returns {number[][]}
 */
export function derivedFacesOf(geometry, stored) {
	if (stored) return stored;
	const f = frameOfGeometry(geometry);
	const partner = pairQuadsOf(f, 0.999, quadScore);
	/** @type {number[][]} */
	const out = [];
	for (let t = 0; t < f.count; t++) {
		const m = partner[t] ?? -1;
		if (m > t) out.push([t, m]);
		else if (m < 0) out.push([t]);
	}
	return out;
}
