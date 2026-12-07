// Roadmap 99 K4 family 1: extrude / inset / move on the kernel.
//
// Each operator takes the REGION as output-triangle indices (the editor's selection) and works
// on its faces. The soup operators these replace walked triangles, so the order in which walls and
// rings are emitted follows the region's triangles, each triangle's corners in order — that is
// what keeps every output triangle at the index the soup gave it (survivors in place, new quads
// appended, the cap's indices unchanged, which the selection and the agent's `kept` rely on).
//
// The topology rule (the soup's, made explicit): a region vertex is DUPLICATED when it sits on the
// region's border or is used by a face outside the region (the region detaches there; a border
// edge gets a wall / ring quad, a corner-only contact gets none); every other region vertex moves
// in place. Every face keeps its ID; a region face keeps its corner order and triangulation.

import { isolateTriangles, refaceKeep, appendToView, newGroup, cornerOf } from './opMesh.js';
import { NONE } from '../meshKernel/kernel.js';
import { borderQuad, borderOffsets, offsetCollapseDistance, newellNormal, uvInFace } from './polygon.js';

/** @typedef {import('./opMesh.js').OpMesh} OpMesh @typedef {[number, number, number]} Vec */

/** @param {number[] | Float64Array} a @param {number[] | Float64Array} b @returns {Vec} */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** @param {number[]} a @param {number[]} b @returns {Vec} */
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** @param {number[]} a @param {number[]} b */
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** three's Vector3.normalize: a zero vector stays zero @param {number[]} a @returns {Vec} */
function normalize(a) {
	const l = Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]) || 1;
	return [a[0] / l, a[1] / l, a[2] / l];
}
/** @param {number[]} a @param {number[]} b @param {number[]} c */
const triNormal = (a, b, c) => normalize(cross(sub(b, a), sub(c, a)));

/** @param {OpMesh} om @param {number} v @returns {Vec} */
function pos(om, v) {
	const p = om.mesh.vPos;
	return [p[v * 3], p[v * 3 + 1], p[v * 3 + 2]];
}

/** @param {OpMesh} om @param {number} c @returns {[number, number]} */
function uvOf(om, c) {
	const uv = om.mesh.attrs.uv;
	return uv ? [uv.data[c * 2], uv.data[c * 2 + 1]] : [0, 0];
}

/** the unit normal of output triangle t (current positions) @param {OpMesh} om @param {number} t */
export function triangleNormal(om, t) {
	const m = om.mesh;
	return triNormal(pos(om, m.cVert[cornerOf(om, t, 0)]), pos(om, m.cVert[cornerOf(om, t, 1)]), pos(om, m.cVert[cornerOf(om, t, 2)]));
}

/** the soup's averagedNormal: the unit normals of the triangles summed, then normalized
 * @param {OpMesh} om @param {number[]} tris @returns {Vec} */
export function averagedNormal(om, tris) {
	let n = [0, 0, 0];
	for (const t of tris) {
		const tn = triangleNormal(om, t);
		n = [n[0] + tn[0], n[1] + tn[1], n[2] + tn[2]];
	}
	if (dot(n, n) < 1e-9) n = triangleNormal(om, tris[0]);
	return normalize(n);
}

/**
 * Connected pieces of a triangle set (shared vertex = connected), in the soup's order: pieces by
 * their first triangle, triangles in input order. @param {OpMesh} om @param {number[]} tris
 * @returns {number[][]}
 */
export function triangleComponents(om, tris) {
	const m = om.mesh;
	// joined by POSITION KEY on the current positions (faceEdit's keyOf), the soup's rule: after an op moved
	// points, two vertices that now share a key belong to one piece even when the topology keeps them apart
	/** @type {Map<number, string>} */
	const keyOfVertex = new Map();
	/** @param {number} v */
	const key = (v) => {
		let k = keyOfVertex.get(v);
		if (k === undefined) {
			const p = m.vPos;
			k = `${Math.round(p[v * 3] * 1e4)},${Math.round(p[v * 3 + 1] * 1e4)},${Math.round(p[v * 3 + 2] * 1e4)}`;
			keyOfVertex.set(v, k);
		}
		return k;
	};
	/** @type {Map<string, string>} */
	const parent = new Map();
	/** @param {string} k */
	const find = (k) => {
		let r = k;
		while (parent.get(r) !== r) r = /** @type {string} */ (parent.get(r));
		while (parent.get(k) !== r) {
			const next = /** @type {string} */ (parent.get(k));
			parent.set(k, r);
			k = next;
		}
		return r;
	};
	const keysOf = (/** @type {number} */ t) => [0, 1, 2].map((c) => key(m.cVert[cornerOf(om, t, c)]));
	for (const t of tris) {
		const ks = keysOf(t);
		for (const k of ks) if (!parent.has(k)) parent.set(k, k);
		for (let i = 1; i < 3; i++) parent.set(find(ks[0]), find(ks[i]));
	}
	/** @type {Map<string, number[]>} */
	const byRoot = new Map();
	for (const t of tris) {
		const root = find(keysOf(t)[0]);
		let list = byRoot.get(root);
		if (!list) byRoot.set(root, (list = []));
		list.push(t);
	}
	return [...byRoot.values()];
}

/**
 * The region's border, in soup order, by the soup's RULE: a side of a region triangle whose unordered pair of
 * POSITION KEYS (faceEdit's keyOf, on the current positions) is walked by exactly one region triangle side. On a
 * clean mesh that is the topological border (key weld = one vertex per key, a fully covered face's diagonal is
 * walked twice); it also stays the soup's answer where an op squeezed points into one key cell (a saturated bevel
 * step: a collapsed side counts twice or pairs a key with itself, and is no border, as it was).
 * @param {OpMesh} om @param {number[]} tris @param {Set<number>} [_faces] unused (kept for the callers)
 * @returns {{ t: number, va: number, vb: number, ca: number, cb: number, f: number }[]}
 */
export function borderOf(om, tris, _faces) {
	const m = om.mesh;
	const p = m.vPos;
	/** @type {Map<number, string>} */
	const keys = new Map();
	/** @param {number} v */
	const keyOfVertex = (v) => {
		let k = keys.get(v);
		if (k === undefined) {
			k = `${Math.round(p[v * 3] * 1e4)},${Math.round(p[v * 3 + 1] * 1e4)},${Math.round(p[v * 3 + 2] * 1e4)}`;
			keys.set(v, k);
		}
		return k;
	};
	/** @type {Map<string, number>} */
	const count = new Map();
	/** @type {{ t: number, va: number, vb: number, ca: number, cb: number, f: number, ek: string }[]} */
	const sides = [];
	for (const t of tris) {
		const f = om.view.tFace[t];
		const first = m.fFirst[f];
		for (let e = 0; e < 3; e++) {
			const ca = first + om.view.tLoc[t * 3 + e];
			const cb = first + om.view.tLoc[t * 3 + ((e + 1) % 3)];
			const va = m.cVert[ca];
			const vb = m.cVert[cb];
			const ka = keyOfVertex(va);
			const kb = keyOfVertex(vb);
			const ek = ka < kb ? ka + '|' + kb : kb + '|' + ka;
			count.set(ek, (count.get(ek) ?? 0) + 1);
			sides.push({ t, va, vb, ca, cb, f, ek });
		}
	}
	return sides.filter((s) => count.get(s.ek) === 1);
}

/**
 * Detach the region and give its vertices new positions. Returns the old -> new vertex map (a
 * duplicated vertex keeps the OLD position for the outside; an undupli­cated one was moved in place).
 * @param {OpMesh} om @param {Set<number>} faces @param {Set<number>} borderVerts
 * @param {(v: number) => Vec} target the new position of a region vertex (read before any write)
 * @param {(f: number, corner: number, local: number) => [number, number] | null} [uvAt] a corner's new uv
 * @returns {Map<number, number>}
 */
function detachRegion(om, faces, borderVerts, target, uvAt) {
	const m = om.mesh;
	/** @type {Set<number>} */
	const verts = new Set();
	for (const f of faces) for (const v of m.faceVertices(f)) verts.add(v);
	/** @type {Map<number, Vec>} */
	const next = new Map();
	for (const v of verts) next.set(v, target(v));
	/** @type {Map<number, number>} */
	const dup = new Map();
	for (const v of verts) {
		let split = borderVerts.has(v);
		if (!split)
			for (const c of m.vertexCorners(v))
				if (!faces.has(m.cFace[c])) {
					split = true;
					break;
				}
		const p = /** @type {Vec} */ (next.get(v));
		if (split) dup.set(v, m.addVertex(p[0], p[1], p[2]));
		else m.setPosition(v, p[0], p[1], p[2]);
	}
	// K9: every region edge's data by vertex pair, read before any face is re-pointed
	/** @type {[number, number, number, number][]} */
	const edgeData = [];
	for (const f of faces) {
		const fv = m.faceVertices(f);
		for (let i = 0; i < fv.length; i++) {
			const e = m.findEdge(fv[i], fv[(i + 1) % fv.length]);
			if (e !== NONE && (m.edgeMark(e) || m.edgeCrease(e) > 0)) edgeData.push([fv[i], fv[(i + 1) % fv.length], m.edgeMark(e), m.edgeCrease(e)]);
		}
	}
	for (const f of faces) {
		const verts2 = m.faceVertices(f);
		const changed = verts2.some((v) => dup.has(v));
		if (!changed && !uvAt) continue;
		let attrs = m._faceAttrs(f);
		if (uvAt && attrs.uv) {
			const first = m.fFirst[f];
			for (let i = 0; i < verts2.length; i++) {
				const uv = uvAt(f, first + i, i);
				if (uv) {
					attrs.uv[i * 2] = uv[0];
					attrs.uv[i * 2 + 1] = uv[1];
				}
			}
		}
		refaceKeep(m, f, verts2.map((v) => dup.get(v) ?? v), attrs);
	}
	// K9: the region keeps its edge data; a moved copy (an end was duplicated) takes seam + sharp, not
	// the crease (DESIGN K9); the base side keeps its own; walls / ring spokes are new edges and get none
	for (const [a, b, mark, crease] of edgeData) {
		const a2 = dup.get(a) ?? a;
		const b2 = dup.get(b) ?? b;
		const e = m.findEdge(a2, b2);
		if (e === NONE) continue;
		if (mark) m.setEdgeMark(e, mark);
		if (a2 === a && b2 === b && crease > m.edgeCrease(e)) m.setEdgeCrease(e, crease);
	}
	return dup;
}

/**
 * The soup's pushQuad as a kernel face: corners a, b, c, d wound so the first triangle faces
 * `wantDir`, triangulated a-b-c / a-c-d (or a-c-b / a-d-c flipped), uvs following the corners.
 * `wantDir` null = keep the corners' order (a quad already wound by `borderQuad`).
 * @param {OpMesh} om @param {number[]} q [a, b, c, d] vertex IDs @param {number[] | null} wantDir
 * @param {number} material @param {number[][] | null} uvs
 */
function pushQuad(om, q, wantDir, material, uvs) {
	const m = om.mesh;
	const [a, b, c, d] = q;
	const flip = !!wantDir && dot(triNormal(pos(om, a), pos(om, b), pos(om, c)), wantDir) < 0;
	// flipped: the soup's triangles [a,c,b] [a,d,c] are the quad a-d-c-b's [0,2,3] [0,1,2]
	const verts = flip ? [a, d, c, b] : [a, b, c, d];
	const triangles = flip ? [0, 2, 3, 0, 1, 2] : [0, 1, 2, 0, 2, 3];
	const order = flip ? [0, 3, 2, 1] : [0, 1, 2, 3];
	/** @type {Record<string, number[]>} */
	const attrs = {};
	if (m.attrs.uv) attrs.uv = order.flatMap((i) => (uvs ? uvs[i] : [0, 0]));
	const f = m.addFace(verts, { material, attrs, triangles });
	newGroup(om, f);
	return f;
}

/**
 * EXTRUDE the region by `offset`, stitching a wall quad on every border side.
 * The wall's uv runs ALONG the extrusion at the base edge's texel density (the soup's M1 rule).
 * @param {OpMesh} om @param {number[]} tris @param {number[]} normal unit direction @param {number} dist
 */
export function extrudeRegion(om, tris, normal, dist) {
	const m = om.mesh;
	const faces = isolateTriangles(om, tris);
	const border = borderOf(om, tris, faces);
	const offset = [normal[0] * dist, normal[1] * dist, normal[2] * dist];
	// everything the walls need, read before the region moves
	const walls = border.map((b) => {
		const p0 = pos(om, b.va);
		const p1 = pos(om, b.vb);
		const uvA = uvOf(om, b.ca);
		const uvB = uvOf(om, b.cb);
		const along = [uvB[0] - uvA[0], uvB[1] - uvA[1]];
		const uvLen = Math.hypot(along[0], along[1]);
		const worldLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
		const step = uvLen > 1e-9 && worldLen > 1e-9 ? (uvLen / worldLen) * dist : dist;
		const perp = uvLen > 1e-9 ? [(-along[1] / uvLen) * step, (along[0] / uvLen) * step] : [0, step];
		const uvA2 = [uvA[0] + perp[0], uvA[1] + perp[1]];
		const uvB2 = [uvB[0] + perp[0], uvB[1] + perp[1]];
		return { b, uvs: [uvA, uvB, uvB2, uvA2], material: m.fMat[b.f] };
	});
	const borderVerts = new Set(border.flatMap((b) => [b.va, b.vb]));
	const dup = detachRegion(om, faces, borderVerts, (v) => {
		const p = pos(om, v);
		return [p[0] + offset[0], p[1] + offset[1], p[2] + offset[2]];
	});
	// K13 (BUG-A1): a wall is wound by its border side (`borderQuad`), never by an "outward" test: a negative
	// distance moves the copies the other way and the test flipped every wall against its neighbours
	const added = walls.map((w) =>
		pushQuad(om, borderQuad(w.b.va, w.b.vb, /** @type {number} */ (dup.get(w.b.va)), /** @type {number} */ (dup.get(w.b.vb))), null, w.material, m.attrs.uv ? w.uvs : null)
	);
	appendToView(om, added);
	return { walls: added.length };
}

/**
 * INSET: each connected piece shrinks toward its own centre by fraction `amount` (clamped 0..0.95)
 * in space and in uv, and a ring quad joins every border side to its inset copy.
 * @param {OpMesh} om @param {number[]} tris @param {number} amount
 */
export function insetRegion(om, tris, amount) {
	const t = Math.min(Math.max(amount, 0), 0.95);
	let rings = 0;
	for (const piece of triangleComponents(om, tris)) rings += insetPiece(om, piece, t);
	return { rings };
}

/** @param {OpMesh} om @param {number[]} piece @param {number} t */
function insetPiece(om, piece, t) {
	const m = om.mesh;
	const faces = isolateTriangles(om, piece);
	// the soup's centroids: every triangle corner counts (a shared vertex counts once per triangle)
	const c = [0, 0, 0];
	let n = 0;
	let u = 0;
	let w = 0;
	let nu = 0;
	const hasUv = !!m.attrs.uv;
	for (const tri of piece)
		for (let k = 0; k < 3; k++) {
			const corner = cornerOf(om, tri, k);
			const p = pos(om, m.cVert[corner]);
			c[0] += p[0];
			c[1] += p[1];
			c[2] += p[2];
			n++;
			if (hasUv) {
				const uv = uvOf(om, corner);
				u += uv[0];
				w += uv[1];
				nu++;
			}
		}
	const centroid = [c[0] / (n || 1), c[1] / (n || 1), c[2] / (n || 1)];
	const uvc = nu ? [u / nu, w / nu] : [0, 0];
	/** @param {number[]} q @returns {[number, number]} */
	const lerpUv = (q) => [q[0] + (uvc[0] - q[0]) * t, q[1] + (uvc[1] - q[1]) * t];
	const border = borderOf(om, piece, faces);
	// K13: shrinking toward the centroid is right only while every border side sees the centroid on its
	// inner side (the piece is star-shaped from it): then no ring quad faces against its side's face and
	// the old path below is kept, bit for bit. A C / U outline or a piece with a hole has a side that
	// does not — its ring quad would flip and the cap would grow over it — so that piece is inset by a
	// per-vertex offset in the face planes instead.
	const toward = (/** @type {number[]} */ p) => [p[0] + (centroid[0] - p[0]) * t, p[1] + (centroid[1] - p[1]) * t, p[2] + (centroid[2] - p[2]) * t];
	const star = border.every((b) => {
		const pa = pos(om, b.va);
		const pb = pos(om, b.vb);
		const cn = cross(sub(pb, pa), sub(toward(pb), pa));
		return dot(cn, cn) > 0 && dot(cn, triangleNormal(om, b.t)) >= 0;
	});
	if (!star && t > 0) return insetPieceByOffset(om, faces, border, t);
	const rings = border.map((b) => {
		const uvA = uvOf(om, b.ca);
		const uvB = uvOf(om, b.cb);
		return { b, want: triangleNormal(om, b.t), uvs: [uvA, uvB, lerpUv(uvB), lerpUv(uvA)], material: m.fMat[b.f] };
	});
	const borderVerts = new Set(border.flatMap((b) => [b.va, b.vb]));
	const dup = detachRegion(
		om,
		faces,
		borderVerts,
		(v) => {
			const p = pos(om, v);
			return [p[0] + (centroid[0] - p[0]) * t, p[1] + (centroid[1] - p[1]) * t, p[2] + (centroid[2] - p[2]) * t];
		},
		hasUv ? (_f, corner) => lerpUv(uvOf(om, corner)) : undefined
	);
	const added = rings.map((r) =>
		pushQuad(om, [r.b.va, r.b.vb, /** @type {number} */ (dup.get(r.b.vb)), /** @type {number} */ (dup.get(r.b.va))], r.want, r.material, hasUv ? r.uvs : null)
	);
	appendToView(om, added);
	return added.length;
}

/**
 * K13 inset of a piece the centroid path folds (not star-shaped from its centroid, or with a hole): every
 * border vertex moves inward by d along the miter of its two sides' normals (`borderOffsets`, each in its
 * own face's plane), the other region vertices stay. d = t x the deepest offset at which nothing folds:
 * the first side collapse (`offsetCollapseDistance`), lowered until no region face's triangle reverses. A
 * moved corner's uv is interpolated in its own face; ring quads are wound by their border side.
 * @param {OpMesh} om @param {Set<number>} faces @param {ReturnType<typeof borderOf>} border @param {number} t
 */
function insetPieceByOffset(om, faces, border, t) {
	const m = om.mesh;
	const hasUv = !!m.attrs.uv;
	const sides = border.map((b) => ({ a: b.va, b: b.vb, pa: pos(om, b.va), pb: pos(om, b.vb), normal: triangleNormal(om, b.t) }));
	const dirs = borderOffsets(sides);
	// every region face as it stands: corner positions, uvs, triangulation and facing (the fold test, the uv source)
	const faceData = new Map(
		[...faces].map((f) => {
			const vs = m.faceVertices(f);
			const P = vs.map((v) => pos(om, v));
			const first = m.fFirst[f];
			return [f, { vs, P, uvs: vs.map((_, i) => uvOf(om, first + i)), tri: Array.from(m.faceTriangles(f)), normal: newellNormal(P) }];
		})
	);
	/** @param {number} v @param {number} d @returns {Vec} */
	const moved = (v, d) => {
		const p = pos(om, v);
		const o = dirs.get(v);
		return o ? [p[0] + o[0] * d, p[1] + o[1] * d, p[2] + o[2] * d] : p;
	};
	/** does any region triangle that faced along its face reverse (or vanish) at offset d @param {number} d */
	const folds = (d) => {
		for (const { vs, P, tri, normal } of faceData.values()) {
			const Q = vs.map((v) => (dirs.has(v) ? moved(v, d) : null));
			for (let i = 0; i + 2 < tri.length; i += 3) {
				const [a, b, c] = [tri[i], tri[i + 1], tri[i + 2]];
				if (!Q[a] && !Q[b] && !Q[c]) continue;
				if (dot(cross(sub(P[b], P[a]), sub(P[c], P[a])), normal) <= 0) continue;
				const qa = Q[a] ?? P[a];
				if (dot(cross(sub(Q[b] ?? P[b], qa), sub(Q[c] ?? P[c], qa)), normal) <= 0) return true;
			}
		}
		return false;
	};
	let dMax = offsetCollapseDistance(sides, dirs);
	if (!Number.isFinite(dMax)) {
		let size = 0;
		for (const s of sides) size = Math.max(size, Math.hypot(s.pb[0] - s.pa[0], s.pb[1] - s.pa[1], s.pb[2] - s.pa[2]));
		dMax = size;
	}
	if (folds(dMax * (1 - 1e-9))) {
		let lo = 0;
		let hi = dMax;
		for (let i = 0; i < 48; i++) {
			const mid = (lo + hi) / 2;
			if (folds(mid)) hi = mid;
			else lo = mid;
		}
		dMax = lo;
	}
	const d = dMax * t;
	/** the uv of vertex v's moved position in face f (null = not moved: the corner keeps its own)
	 * @param {number} f @param {number} v */
	const uvMoved = (f, v) => {
		const fd = faceData.get(f);
		if (!fd || !dirs.has(v)) return null;
		return uvInFace(fd.P, fd.uvs, fd.tri, moved(v, d));
	};
	const rings = border.map((b) => ({
		b,
		uvs: [uvOf(om, b.ca), uvOf(om, b.cb), uvMoved(b.f, b.vb) ?? uvOf(om, b.cb), uvMoved(b.f, b.va) ?? uvOf(om, b.ca)],
		material: m.fMat[b.f]
	}));
	const borderVerts = new Set(border.flatMap((b) => [b.va, b.vb]));
	const dup = detachRegion(
		om,
		faces,
		borderVerts,
		(v) => moved(v, d),
		hasUv ? (f, _corner, local) => uvMoved(f, /** @type {any} */ (faceData.get(f)).vs[local]) : undefined
	);
	const added = rings.map((r) => {
		const q = borderQuad(r.b.va, r.b.vb, /** @type {number} */ (dup.get(r.b.va)), /** @type {number} */ (dup.get(r.b.vb)));
		return pushQuad(om, q, null, r.material, hasUv ? r.uvs : null);
	});
	appendToView(om, added);
	return added.length;
}

/**
 * MOVE (push / pull) the region by `normal * dist`, WELDED the soup's way: every vertex whose
 * position key equals a region vertex's moves too, so the faces around it stretch (nothing
 * detaches, no face is added). Matching by KEY rather than by connectivity is the soup's rule and
 * it matters after an op that created coincident points (an inset ring meeting an unconnected
 * vertex of the same key): those move as well, as they did. @param {OpMesh} om @param {number[]} tris
 * @param {number[]} normal @param {number} dist
 */
export function moveRegion(om, tris, normal, dist) {
	const m = om.mesh;
	/** @type {Set<string>} */
	const keys = new Set();
	// the region's key box: a vertex outside it cannot share a key, so only the few inside build a string
	let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
	for (const t of tris)
		for (let k = 0; k < 3; k++) {
			const p = pos(om, m.cVert[cornerOf(om, t, k)]);
			const kx = Math.round(p[0] * 1e4), ky = Math.round(p[1] * 1e4), kz = Math.round(p[2] * 1e4);
			keys.add(`${kx},${ky},${kz}`);
			if (kx < x0) x0 = kx;
			if (kx > x1) x1 = kx;
			if (ky < y0) y0 = ky;
			if (ky > y1) y1 = ky;
			if (kz < z0) z0 = kz;
			if (kz > z1) z1 = kz;
		}
	const ox = normal[0] * dist;
	const oy = normal[1] * dist;
	const oz = normal[2] * dist;
	/** @type {number[]} */
	const moved = [];
	const vp = m.vPos;
	for (let v = 0; v < m.vTop; v++) {
		if (!m.hasVertex(v)) continue;
		const kx = Math.round(vp[v * 3] * 1e4), ky = Math.round(vp[v * 3 + 1] * 1e4), kz = Math.round(vp[v * 3 + 2] * 1e4);
		if (kx < x0 || kx > x1 || ky < y0 || ky > y1 || kz < z0 || kz > z1) continue;
		if (keys.has(`${kx},${ky},${kz}`)) moved.push(v);
	}
	for (const v of moved) m.setPosition(v, vp[v * 3] + ox, vp[v * 3 + 1] + oy, vp[v * 3 + 2] + oz);
	return { moved: moved.length };
}

/**
 * EXTRUDE INDIVIDUAL: each connected piece along its own averaged normal (read before any piece
 * moves; pieces share no vertex, so no earlier piece touches a later one).
 * @param {OpMesh} om @param {number[]} tris @param {number} dist
 */
export function extrudeIndividual(om, tris, dist) {
	const pieces = triangleComponents(om, tris).map((piece) => ({ piece, normal: averagedNormal(om, piece) }));
	let walls = 0;
	for (const { piece, normal } of pieces) walls += extrudeRegion(om, piece, normal, dist).walls;
	return { walls };
}

/**
 * INSET, extended (the adjust engine's): `individual` insets each unit on its own (the granularity
 * units the selection was built from, else connected pieces), then `depth` pushes each piece of the
 * cap along its own averaged normal, welded so the ring stretches with it.
 * @param {OpMesh} om @param {number[]} tris @param {{ amount?: number, depth?: number, individual?: boolean, units?: number[][] | null }} [options]
 */
export function insetExtended(om, tris, options = {}) {
	const amount = options.amount ?? 0.2;
	const depth = options.depth ?? 0;
	if (options.individual) {
		const units = options.units?.length ? options.units : triangleComponents(om, tris);
		for (const unit of units) insetRegion(om, unit, amount);
	} else insetRegion(om, tris, amount);
	if (depth)
		for (const piece of triangleComponents(om, tris)) moveRegion(om, piece, averagedNormal(om, piece), depth);
}

/** does the region have a border (an open region; a closed one cannot be extruded)
 * @param {OpMesh} om @param {number[]} tris */
export function regionHasBorder(om, tris) {
	const m = om.mesh;
	const faces = new Set(tris.map((t) => om.view.tFace[t]));
	// a partly covered face has a border inside it (the triangle edge the soup counted once)
	/** @type {Map<number, number>} */
	const picked = new Map();
	for (const t of tris) picked.set(om.view.tFace[t], (picked.get(om.view.tFace[t]) ?? 0) + 1);
	for (const [f, n] of picked) if (n < m.fTriLen[f]) return true;
	return borderOf(om, tris, faces).length > 0;
}
