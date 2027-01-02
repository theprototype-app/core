// The editor-only half of triFrame.js: what only the (lazy) face editor reads of a TriFrame. Kept out of triFrame
// so the boot path (meshGeoApply's normals, meshSoup) does not carry it. Pure apart from THREE and triFrame.
import * as THREE from 'three';
import { groupByRoot, keyOf, unionFind, weld, frameOfGeometry } from './triFrame';

/** @typedef {import('./triFrame').TriFrame} TriFrame */

/** the canonical key of the edge between two vertex keys @param {string} a @param {string} b */
export const edgeKey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);

/** the empty frame (no session) @type {TriFrame} */
export const EMPTY_FRAME = Object.freeze({
	count: 0,
	P: new Float32Array(0),
	M: null,
	UV: null,
	V: new Int32Array(0),
	nV: 0,
	geometry: null,
	live: false
});

/** does triangle `t` exist @param {TriFrame} f @param {number} t */
export const hasTri = (f, t) => t >= 0 && t < f.count;

/** material slot of triangle `t` @param {TriFrame} f @param {number} t */
export const slotOf = (f, t) => (f.M ? f.M[t] : 0);

/** corner `c` of triangle `t` into `out` (a Vector3, default a new one) @param {TriFrame} f @param {number} t
 * @param {number} c @param {any} [out] @returns {THREE.Vector3} */
export function cornerOf(f, t, c, out = new THREE.Vector3()) {
	const o = (t * 3 + c) * 3;
	return out.set(f.P[o], f.P[o + 1], f.P[o + 2]);
}

/** the welded key of corner `c` of triangle `t` @param {TriFrame} f @param {number} t @param {number} c */
export function keyAt(f, t, c) {
	const o = (t * 3 + c) * 3;
	return keyOf(f.P[o], f.P[o + 1], f.P[o + 2]);
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
/** triangle `t`'s unit normal (faceEdit triNormal's arithmetic: (b-a) x (c-a), a zero normal stays zero)
 * @param {TriFrame} f @param {number} t @param {any} [out] @returns {THREE.Vector3} */
export function normalOf(f, t, out = new THREE.Vector3()) {
	cornerOf(f, t, 0, _a);
	cornerOf(f, t, 1, _b);
	cornerOf(f, t, 2, _c);
	return out.subVectors(_b, _a).cross(_c.sub(_a)).normalize();
}

/** triangle `t` as a soup triangle (faceEdit withSlot's shape: fresh Vector3s, `mi`, `uv` when textured) — for
 * the few readers that hand a handful of triangles to a soup-shaped core @param {TriFrame} f @param {number} t */
export function triOf(f, t) {
	/** @type {any} */
	const tri = [cornerOf(f, t, 0), cornerOf(f, t, 1), cornerOf(f, t, 2)];
	tri.mi = slotOf(f, t);
	if (f.UV) {
		const o = t * 6;
		tri.uv = [
			[f.UV[o], f.UV[o + 1]],
			[f.UV[o + 2], f.UV[o + 3]],
			[f.UV[o + 4], f.UV[o + 5]]
		];
	}
	return tri;
}

/**
 * Split `triIndices` into connected components welded by vertex (componentsOfTris): groups in order of their
 * first member in `triIndices`. @param {TriFrame} f @param {number[]} triIndices @returns {number[][]}
 */
export function componentsOf(f, triIndices) {
	const V = weld(f);
	/** @type {Map<number, number>} */
	const parent = new Map();
	/** @param {number} k */
	const find = (k) => {
		let root = k;
		while (parent.get(root) !== root) root = /** @type {number} */ (parent.get(root));
		while (parent.get(k) !== root) {
			const next = /** @type {number} */ (parent.get(k));
			parent.set(k, root);
			k = next;
		}
		return root;
	};
	for (const t of triIndices) {
		const a = V[t * 3];
		for (let c = 0; c < 3; c++) if (!parent.has(V[t * 3 + c])) parent.set(V[t * 3 + c], V[t * 3 + c]);
		for (let c = 1; c < 3; c++) parent.set(find(a), find(V[t * 3 + c]));
	}
	/** @type {Map<number, number[]>} */
	const byRoot = new Map();
	for (const t of triIndices) {
		const root = find(V[t * 3]);
		let list = byRoot.get(root);
		if (!list) byRoot.set(root, (list = []));
		list.push(t);
	}
	return [...byRoot.values()];
}

/**
 * Every welded edge with the triangles touching it, in first-seen (triangle, side) order: `ends` = the two vertex
 * ids (as met), `tris` = the triangles. Keyed by the unordered vertex-id pair. @param {TriFrame} f
 * @returns {Map<number, number[]>} pair key -> triangle list
 */
function edgeTriangles(f) {
	const V = weld(f);
	const nV = f.nV;
	/** @type {Map<number, number[]>} */
	const map = new Map();
	for (let t = 0; t < f.count; t++)
		for (let e = 0; e < 3; e++) {
			const a = V[t * 3 + e];
			const b = V[t * 3 + ((e + 1) % 3)];
			const k = a < b ? a * nV + b : b * nV + a;
			let list = map.get(k);
			if (!list) map.set(k, (list = []));
			list.push(t);
		}
	return map;
}

/** the triangle normals of a frame (Vector3 each, triNormal's arithmetic) @param {TriFrame} f */
export function normalsOf(f) {
	const out = new Array(f.count);
	for (let t = 0; t < f.count; t++) out[t] = normalOf(f, t);
	return out;
}

/**
 * Logical faces: triangles that share a welded edge AND are coplanar (groupFaces). `[{triIndices, normal,
 * centroid}]` in order of their first triangle. @param {TriFrame} f @param {number} coplanar the |dot| bound
 */
export function groupFacesOf(f, coplanar) {
	const n = f.count;
	const { parent, find } = unionFind(n);
	const normals = normalsOf(f);
	for (const list of edgeTriangles(f).values())
		for (let i = 1; i < list.length; i++)
			if (Math.abs(normals[list[0]].dot(normals[list[i]])) > coplanar) parent[find(list[0])] = find(list[i]);
	return groupByRoot(n, find).map((triIndices) => {
		const normal = normals[triIndices[0]].clone();
		const centroid = new THREE.Vector3();
		const p = new THREE.Vector3();
		let count = 0;
		for (const t of triIndices) for (let c = 0; c < 3; c++) centroid.add(cornerOf(f, t, c, p)), count++;
		centroid.divideScalar(count || 1);
		return { triIndices, normal, centroid };
	});
}

/**
 * Pair coplanar co-facing neighbours into convex QUADS, greedy best-first by squareness (pairQuads, verbatim
 * arithmetic: the shared edge's ends are taken in the order of their key STRINGS, as the soup's split edge key
 * gave them, so equal-score ties sum identically). @param {TriFrame} f @param {number} coplanar
 * @param {(ring: any[], normal: any) => number | null} quadScore @returns {Int32Array}
 */
export function pairQuadsOf(f, coplanar, quadScore) {
	const V = weld(f);
	const partner = new Int32Array(f.count).fill(-1);
	const normals = normalsOf(f);
	/** vertex id -> one corner carrying it (to read its position / key) */
	const rep = new Int32Array(f.nV);
	for (let i = V.length - 1; i >= 0; i--) rep[V[i]] = i;
	/** @param {number} v */
	const keyOfV = (v) => keyAt(f, Math.floor(rep[v] / 3), rep[v] % 3);
	/** the corner of `t` at vertex `v` (the first one: the soup's find) @param {number} t @param {number} v */
	const cornerAtV = (t, v) => (V[t * 3] === v ? 0 : V[t * 3 + 1] === v ? 1 : V[t * 3 + 2] === v ? 2 : -1);
	/** @type {{ a: number, b: number, score: number }[]} */
	const candidates = [];
	const nV = f.nV;
	for (const [k, list] of edgeTriangles(f)) {
		if (list.length !== 2) continue;
		const [a, b] = list;
		if (a === b) continue;
		if (normals[a].dot(normals[b]) < coplanar) continue;
		const lo = Math.floor(k / nV);
		const hi = k - lo * nV;
		// shared[0] / shared[1] = the ends in key-string order
		const [s0, s1] = keyOfV(lo) <= keyOfV(hi) ? [lo, hi] : [hi, lo];
		const off = (/** @type {number} */ t) => {
			for (let c = 0; c < 3; c++) if (V[t * 3 + c] !== s0 && V[t * 3 + c] !== s1) return c;
			return -1;
		};
		const ca = off(a);
		const cb = off(b);
		const cp = cornerAtV(a, s0);
		const cq = cornerAtV(a, s1);
		if (ca < 0 || cb < 0 || cp < 0 || cq < 0) continue;
		const score = quadScore([cornerOf(f, a, cp), cornerOf(f, a, ca), cornerOf(f, a, cq), cornerOf(f, b, cb)], normals[a]);
		if (score === null) continue;
		candidates.push({ a: Math.min(a, b), b: Math.max(a, b), score });
	}
	candidates.sort((x, y) => x.score - y.score || x.a - y.a || x.b - y.b);
	for (const { a, b } of candidates) {
		if (partner[a] !== -1 || partner[b] !== -1) continue;
		partner[a] = b;
		partner[b] = a;
	}
	return partner;
}

/**
 * Boundary edges of a triangle set: directed sides walked once (unordered) within the set (boundaryEdges):
 * `{ek, p0, p1, ti, c0, c1}` with fresh Vector3 ends, `ek` = the welded edge key string.
 * @param {TriFrame} f @param {number[]} triIndices
 */
export function boundaryEdgesOf(f, triIndices) {
	const V = weld(f);
	const nV = f.nV;
	/** @type {Map<number, number>} */
	const count = new Map();
	/** @type {{ k: number, t: number, e: number }[]} */
	const sides = [];
	for (const t of triIndices)
		for (let e = 0; e < 3; e++) {
			const a = V[t * 3 + e];
			const b = V[t * 3 + ((e + 1) % 3)];
			const k = a < b ? a * nV + b : b * nV + a;
			count.set(k, (count.get(k) || 0) + 1);
			sides.push({ k, t, e });
		}
	/** @type {any[]} */
	const out = [];
	for (const s of sides) {
		if (count.get(s.k) !== 1) continue;
		const c1 = (s.e + 1) % 3;
		out.push({
			ek: edgeKey(keyAt(f, s.t, s.e), keyAt(f, s.t, c1)),
			p0: cornerOf(f, s.t, s.e),
			p1: cornerOf(f, s.t, c1),
			v0: V[s.t * 3 + s.e],
			v1: V[s.t * 3 + c1],
			ti: s.t,
			c0: s.e,
			c1
		});
	}
	return out;
}

/** The ordered boundary LOOP of a triangle set (boundaryLoop): fresh Vector3s, null unless the boundary is ONE
 * closed loop. @param {TriFrame} f @param {number[]} triIndices @returns {THREE.Vector3[] | null} */
export function boundaryLoopOf(f, triIndices) {
	const dir = boundaryEdgesOf(f, triIndices);
	if (dir.length < 3) return null;
	/** @type {Map<number, any>} */
	const byStart = new Map();
	for (const e of dir) byStart.set(e.v0, e);
	const start = dir[0].v0;
	/** @type {THREE.Vector3[]} */
	const loop = [];
	let edge = dir[0];
	do {
		loop.push(edge.p0.clone());
		edge = byStart.get(edge.v1);
		if (!edge) return null;
	} while (edge.v0 !== start && loop.length <= dir.length);
	return loop.length === dir.length ? loop : null;
}

/** the welded vertex keys of a triangle set (faceVertexKeys) @param {TriFrame} f @param {number[]} triIndices
 * @returns {Set<string>} */
export function vertexKeysOf(f, triIndices) {
	const keys = new Set();
	for (const t of triIndices) for (let c = 0; c < 3; c++) keys.add(keyAt(f, t, c));
	return keys;
}

/**
 * The welded edge keys internal to a face (internalEdgeKeys): with `faces`, every edge met twice inside one face;
 * without, the quad diagonals of `partner`. @param {TriFrame} f @param {number[][] | null} faces
 * @param {Int32Array} partner @returns {Set<string>}
 */
export function internalEdgeKeysOf(f, faces, partner) {
	const out = new Set();
	if (!faces) {
		const V = weld(f);
		for (let i = 0; i < f.count; i++) {
			const mate = partner[i];
			if (mate == null || mate < 0 || mate < i || mate >= f.count) continue;
			/** @type {number[]} */
			const shared = [];
			for (let c = 0; c < 3; c++) {
				const v = V[i * 3 + c];
				// (no dedupe: a degenerate triangle meeting one key twice is skipped, as the soup's filter did)
				if (V[mate * 3] === v || V[mate * 3 + 1] === v || V[mate * 3 + 2] === v) shared.push(c);
			}
			if (shared.length === 2) out.add(edgeKey(keyAt(f, i, shared[0]), keyAt(f, i, shared[1])));
		}
		return out;
	}
	for (const face of faces) {
		if (face.length < 2) continue;
		/** @type {Map<string, number>} */
		const count = new Map();
		for (const t of face) {
			if (!hasTri(f, t)) continue;
			const keys = [keyAt(f, t, 0), keyAt(f, t, 1), keyAt(f, t, 2)];
			for (let e = 0; e < 3; e++) {
				const key = edgeKey(keys[e], keys[(e + 1) % 3]);
				count.set(key, (count.get(key) ?? 0) + 1);
			}
		}
		for (const [key, seen] of count) if (seen >= 2) out.add(key);
	}
	return out;
}

/** lane 99-scrub: the unordered welded edge between vertex ids `a` and `b` as one number (`edgeKey` of their keys,
 * without strings: the weld's ids are equal exactly when the keys are) @param {TriFrame} f @param {number} a
 * @param {number} b */
export const edgeIdOf = (f, a, b) => (a < b ? a * f.nV + b : b * f.nV + a);

/**
 * `internalEdgeKeysOf` as weld-id edges (`edgeIdOf`): the same edges, member for member, for a wire that keys by
 * id (lane 99-scrub: at 67k the string keys were ~90 ms of every wire build). @param {TriFrame} f
 * @param {number[][] | null} faces @param {Int32Array} partner @returns {Set<number>}
 */
export function internalEdgeIdsOf(f, faces, partner) {
	const V = weld(f);
	const out = new Set();
	if (!faces) {
		for (let i = 0; i < f.count; i++) {
			const mate = partner[i];
			if (mate == null || mate < 0 || mate < i || mate >= f.count) continue;
			let first = -1;
			let second = -1;
			let shared = 0;
			for (let c = 0; c < 3; c++) {
				const v = V[i * 3 + c];
				if (V[mate * 3] === v || V[mate * 3 + 1] === v || V[mate * 3 + 2] === v) {
					if (shared === 0) first = c;
					else if (shared === 1) second = c;
					shared++;
				}
			}
			if (shared === 2) out.add(edgeIdOf(f, V[i * 3 + first], V[i * 3 + second]));
		}
		return out;
	}
	for (const face of faces) {
		if (face.length < 2) continue;
		/** @type {Map<number, number>} */
		const count = new Map();
		for (const t of face) {
			if (!hasTri(f, t)) continue;
			for (let e = 0; e < 3; e++) {
				const id = edgeIdOf(f, V[t * 3 + e], V[t * 3 + ((e + 1) % 3)]);
				count.set(id, (count.get(id) ?? 0) + 1);
			}
		}
		for (const [id, seen] of count) if (seen >= 2) out.add(id);
	}
	return out;
}

/** centroid of a triangle set (every corner counted) @param {TriFrame} f @param {number[]} triIndices */
export function centroidOf(f, triIndices) {
	const centroid = new THREE.Vector3();
	const p = new THREE.Vector3();
	let count = 0;
	for (const t of triIndices) for (let c = 0; c < 3; c++) centroid.add(cornerOf(f, t, c, p)), count++;
	return centroid.divideScalar(count || 1);
}

/**
 * A commit state of the frame's triangles (`trisToPositions` / `trisToGroups` / `trisToUVs` of the soup): all of
 * them, or the listed ones in list order; `flip` = triangles whose b/c corners (and uvs) swap. Positions are a
 * Float32Array for a geometry frame (the values the soup held), a plain array for a soup frame.
 * @param {TriFrame} f @param {{ tris?: ArrayLike<number> | null, flip?: Set<number> | null }} [options]
 * @returns {{ positions: Float32Array | number[], groups: any[] | null, uvs: number[] | null }}
 */
export function stateOf(f, options = {}) {
	const list = options.tris ?? null;
	const flip = options.flip ?? null;
	const n = list ? list.length : f.count;
	const positions = f.P instanceof Float32Array ? new Float32Array(n * 9) : new Array(n * 9);
	const uvs = f.UV ? new Array(n * 6) : null;
	/** @type {any[] | null} */
	let groups = null;
	let runStart = 0;
	let runSlot = -1;
	let anySlot = false;
	for (let i = 0; i < n; i++) {
		const t = list ? list[i] : i;
		const swap = !!flip && flip.has(t);
		for (let c = 0; c < 3; c++) {
			const src = swap && c > 0 ? 3 - c : c;
			const o = (t * 3 + src) * 3;
			positions[i * 9 + c * 3] = f.P[o];
			positions[i * 9 + c * 3 + 1] = f.P[o + 1];
			positions[i * 9 + c * 3 + 2] = f.P[o + 2];
			if (uvs && f.UV) {
				uvs[i * 6 + c * 2] = f.UV[(t * 3 + src) * 2];
				uvs[i * 6 + c * 2 + 1] = f.UV[(t * 3 + src) * 2 + 1];
			}
		}
		const slot = slotOf(f, t);
		if (slot > 0) anySlot = true;
		if (i === 0) runSlot = slot;
		else if (slot !== runSlot) {
			(groups ??= []).push({ start: runStart * 3, count: (i - runStart) * 3, materialIndex: runSlot });
			runStart = i;
			runSlot = slot;
		}
	}
	if (!anySlot || !n) return { positions, groups: null, uvs };
	(groups ??= []).push({ start: runStart * 3, count: (n - runStart) * 3, materialIndex: runSlot });
	return { positions, groups, uvs };
}

// ---- 99 K5 row 2: normals on a live edit -------------------------------------------------------------------------
// A move recomputes only the TOUCHED corners: every corner at a vertex of a triangle that moved. A touched corner whose
// normal was its own face normal (flat shading — every geometry an operator committed) gets its new face normal; the
// others keep their smoothing group (the corners at the same vertex whose normals were equal: an authored smooth vertex,
// a smooth-shaded object's welded vertex) and get the normalized sum of the group's new face normals. Every other normal
// stays byte-identical. The arithmetic is three's computeVertexNormals / faceEdit's smoothWeldedNormals exactly, so on a
// flat or smooth-shaded mesh the result equals a full recompute.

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
