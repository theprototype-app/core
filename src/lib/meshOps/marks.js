// fw-mesh-features stage 3 (DESIGN 5 + owner additions, 5 Dec): edge marks on the op mesh (crease, sharp, seam),
// select by mark, the derived helpers (sharp from angle, seams from UV islands, crease from sharp), the mesh health
// line and Repair (weld, drop slivers, fix normals). Pure kernel code: one op = one commit by the caller.
import { EDGE_SEAM, EDGE_SHARP } from '../meshKernel/kernel.js';
import { keyOfPos } from './rebuild.js';

/** @typedef {import('./opMesh.js').OpMesh} OpMesh @typedef {import('../meshKernel/kernel.js').MeshKernel} MeshKernel */

/** @param {'sharp'|'seam'} kind */
const bitOf = (kind) => (kind === 'seam' ? EDGE_SEAM : EDGE_SHARP);

/** @param {MeshKernel} m @param {number} v @returns {number[]} */
const P = (m, v) => [m.vPos[v * 3], m.vPos[v * 3 + 1], m.vPos[v * 3 + 2]];

/** the live edges of vertex pairs (from edgesOfKeys); pairs naming no edge are counted, not thrown on
 * @param {MeshKernel} m @param {[number, number][]} pairs */
export function edgesOfPairs(m, pairs) {
	/** @type {number[]} */
	const edges = [];
	let missing = 0;
	const seen = new Set();
	for (const [a, b] of pairs) {
		const e = a >= 0 && b >= 0 && a !== b ? m.findEdge(a, b) : -1;
		if (e < 0) {
			missing++;
			continue;
		}
		if (!seen.has(e)) edges.push(e), seen.add(e);
	}
	return { edges, missing };
}

/**
 * Mark the picked edges. `crease` 0..1 sets the crease; `sharp` / `seam` true marks, false clears; an absent field
 * is left alone. @param {OpMesh} om @param {[number, number][]} pairs
 * @param {{ crease?: number, sharp?: boolean, seam?: boolean }} what
 * @returns {{ changed: number, edges: number, missing: number } | { error: string }}
 */
export function markEdges(om, pairs, what) {
	const m = om.mesh;
	const { edges, missing } = edgesOfPairs(m, pairs);
	if (!edges.length) return { error: 'Pick an edge first' };
	const hasCrease = typeof what.crease === 'number' && Number.isFinite(what.crease);
	if (!hasCrease && typeof what.sharp !== 'boolean' && typeof what.seam !== 'boolean') return { error: 'Nothing to mark' };
	let changed = 0;
	for (const e of edges) {
		const c0 = m.eCrease[e];
		const k0 = m.eMark[e];
		if (hasCrease) m.setEdgeCrease(e, /** @type {number} */ (what.crease));
		if (typeof what.sharp === 'boolean') m.setEdgeMark(e, EDGE_SHARP, what.sharp);
		if (typeof what.seam === 'boolean') m.setEdgeMark(e, EDGE_SEAM, what.seam);
		// the wire keeps a crease in 8 bits: compare as stored
		if (Math.round(c0 * 255) !== Math.round(m.eCrease[e] * 255) || k0 !== m.eMark[e]) changed++;
	}
	if (!changed) return { error: 'Those edges are already marked that way' };
	return { changed, edges: edges.length, missing };
}

/** @param {MeshKernel} m @param {number} e @param {'crease'|'sharp'|'seam'} kind */
export function edgeHas(m, e, kind) {
	return kind === 'crease' ? Math.round(m.eCrease[e] * 255) > 0 : (m.eMark[e] & bitOf(kind)) !== 0;
}

/**
 * The edges carrying a mark as the editor's edge keys (welded position keys, `a|b`, sorted), for "select
 * creased / sharp / seam". @param {OpMesh} om @param {'crease'|'sharp'|'seam'} kind @returns {string[]}
 */
export function markedEdgeKeys(om, kind) {
	const m = om.mesh;
	/** @type {Set<string>} */
	const keys = new Set();
	for (const e of m.edgeIds()) {
		if (!edgeHas(m, e, kind)) continue;
		const [a, b] = m.edgeVertices(e);
		const ka = keyOfPos(P(m, a));
		const kb = keyOfPos(P(m, b));
		if (ka !== kb) keys.add(ka < kb ? ka + '|' + kb : kb + '|' + ka);
	}
	return [...keys];
}

/** per-kind counts of marked edges (the summary's `creased`, `sharp`, `seams`) @param {MeshKernel} m */
export function markCounts(m) {
	let creased = 0;
	let sharp = 0;
	let seams = 0;
	for (const e of m.edgeIds()) {
		if (Math.round(m.eCrease[e] * 255) > 0) creased++;
		if (m.eMark[e] & EDGE_SHARP) sharp++;
		if (m.eMark[e] & EDGE_SEAM) seams++;
	}
	return { creased, sharp, seams };
}

/** Newell normal of a face (length = 2 x area) @param {MeshKernel} m @param {number} f */
function newell(m, f) {
	const vs = m.faceVertices(f);
	let x = 0;
	let y = 0;
	let z = 0;
	for (let i = 0; i < vs.length; i++) {
		const a = vs[i] * 3;
		const b = vs[(i + 1) % vs.length] * 3;
		const p = m.vPos;
		x += (p[a + 1] - p[b + 1]) * (p[a + 2] + p[b + 2]);
		y += (p[a + 2] - p[b + 2]) * (p[a] + p[b]);
		z += (p[a] - p[b]) * (p[a + 1] + p[b + 1]);
	}
	return [x, y, z];
}

/** a face's area @param {MeshKernel} m @param {number} f */
export function faceArea(m, f) {
	const [x, y, z] = newell(m, f);
	return Math.hypot(x, y, z) / 2;
}

/** the mesh's size, for scale-free tolerances @param {MeshKernel} m */
function sizeOf(m) {
	let lo = [Infinity, Infinity, Infinity];
	let hi = [-Infinity, -Infinity, -Infinity];
	for (const v of m.vertexIds()) {
		for (let k = 0; k < 3; k++) {
			const q = m.vPos[v * 3 + k];
			if (q < lo[k]) lo[k] = q;
			if (q > hi[k]) hi[k] = q;
		}
	}
	const d = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
	return Number.isFinite(d) && d > 0 ? d : 1;
}

/** zero-area faces (area under 1e-10 of the mesh size squared, or the kernel's own degenerate flag) @param {MeshKernel} m */
export function zeroAreaFaces(m) {
	const tiny = 1e-10 * sizeOf(m) ** 2;
	/** @type {number[]} */
	const out = [];
	for (const f of m.faceIds({ degenerate: true })) if (m.isDegenerate(f) || faceArea(m, f) <= tiny) out.push(f);
	return out;
}

/**
 * The health line's facts (after an operation, never per frame).
 * @param {MeshKernel} m
 * @returns {{ openEdges: number, nonManifold: number, zeroArea: number, flipped: number, clean: boolean }}
 */
export function meshHealth(m) {
	const r = m.topologyReport();
	const zeroArea = zeroAreaFaces(m).length;
	const nonManifold = r.nonManifoldEdges + r.nonManifoldVertices;
	const out = { openEdges: r.boundaryEdges, nonManifold, zeroArea, flipped: r.windingConflicts, clean: false };
	out.clean = !out.openEdges && !nonManifold && !zeroArea && !out.flipped;
	return out;
}

/** @param {number} n @param {string} one @param {string} [many] */
const count = (n, one, many = one + 's') => n + ' ' + (n === 1 ? one : many);

/** The health line in words. @param {ReturnType<typeof meshHealth>} h @returns {string} */
export function healthSentence(h) {
	if (h.clean) return 'Mesh is clean';
	return [
		h.openEdges ? count(h.openEdges, 'open edge') : '',
		h.nonManifold ? count(h.nonManifold, 'non-manifold spot') : '',
		h.zeroArea ? count(h.zeroArea, 'zero-area face') : '',
		h.flipped ? count(h.flipped, 'flipped neighbour', 'flipped neighbours') : ''
	]
		.filter(Boolean)
		.join(' · ');
}

/**
 * Make every face of each piece agree with its neighbours (a breadth-first walk over two-sided edges), then turn a
 * closed piece that is inside out. @param {MeshKernel} m @returns {number} faces flipped
 */
export function orientFaces(m) {
	/** @type {Set<number>} faces whose final winding differs from the start */
	const flipped = new Set();
	const toggle = (/** @type {number} */ f) => (flipped.has(f) ? flipped.delete(f) : flipped.add(f));
	const seen = new Uint8Array(m.fTop);
	for (const start of m.faceIds()) {
		if (seen[start]) continue;
		/** @type {number[]} */
		const piece = [start];
		seen[start] = 1;
		let closed = true;
		for (let i = 0; i < piece.length; i++) {
			const f = piece[i];
			for (const e of m.faceEdges(f)) {
				const cs = m.edgeCorners(e);
				if (cs.length !== 2) {
					closed = false;
					continue;
				}
				const g = m.cFace[cs[0]] === f ? m.cFace[cs[1]] : m.cFace[cs[0]];
				if (g === f || seen[g]) continue;
				seen[g] = 1;
				piece.push(g);
				// two sides walked the same way = the neighbour is wound against f
				if (m.cVert[cs[0]] === m.cVert[cs[1]]) {
					m.flipFace(g);
					toggle(g);
				}
			}
		}
		if (!closed) continue;
		// signed volume (divergence theorem, a fan per face): negative = inside out
		let vol = 0;
		for (const f of piece) {
			const vs = m.faceVertices(f);
			const a = P(m, vs[0]);
			for (let k = 1; k + 1 < vs.length; k++) {
				const b = P(m, vs[k]);
				const c = P(m, vs[k + 1]);
				vol += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
			}
		}
		if (vol < 0)
			for (const f of piece) {
				m.flipFace(f);
				toggle(f);
			}
	}
	return flipped.size;
}

/**
 * Repair: weld coincident vertices (`weld` = the caller's merge-by-distance on the op mesh, so the merge rule is the
 * one Merge by Distance uses), collapse the remaining slivers onto their shortest edge, then fix normals.
 * @param {OpMesh} om @param {{ weld?: (om: OpMesh) => any, threshold?: number }} [o]
 * @returns {{ welded: number, slivers: number, flipped: number, before: ReturnType<typeof meshHealth>, after: ReturnType<typeof meshHealth> } | { error: string }}
 */
export function repairMesh(om, o = {}) {
	const m = om.mesh;
	const before = meshHealth(m);
	let welded = 0;
	let slivers = 0;
	const w = o.weld?.(om);
	if (w && !('error' in w)) {
		welded = w.moved ?? 0;
		slivers += w.dropped ?? 0;
	}
	// collinear needles survive a weld: merge the needle's middle vertex (the widest corner) onto its nearer
	// neighbour, which keeps that neighbour's position, so the outline does not move; a face left with fewer than
	// three distinct corners goes
	for (let guard = 0; guard < 4; guard++) {
		const bad = zeroAreaFaces(m);
		if (!bad.length) break;
		let progress = 0;
		for (const f of bad) {
			if (!m.hasFace(f)) continue;
			const vs = m.faceVertices(f);
			if (m.isDegenerate(f) || new Set(vs).size < 3) {
				m.removeFace(f);
				progress++;
				continue;
			}
			let mid = -1;
			let near = -1;
			let widest = -2;
			for (let i = 0; i < vs.length; i++) {
				const p = P(m, vs[i]);
				const a = P(m, vs[(i + vs.length - 1) % vs.length]);
				const b = P(m, vs[(i + 1) % vs.length]);
				const u = [a[0] - p[0], a[1] - p[1], a[2] - p[2]];
				const w = [b[0] - p[0], b[1] - p[1], b[2] - p[2]];
				const lu = Math.hypot(u[0], u[1], u[2]);
				const lw = Math.hypot(w[0], w[1], w[2]);
				// -cos: 1 at a straight corner (the needle's middle)
				const open = lu && lw ? -(u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (lu * lw) : 2;
				if (open > widest) {
					widest = open;
					mid = vs[i];
					near = lu <= lw ? vs[(i + vs.length - 1) % vs.length] : vs[(i + 1) % vs.length];
				}
			}
			try {
				m.mergeVertices(near, mid);
				if (m.hasFace(f)) m.removeFace(f);
			} catch {
				if (m.hasFace(f)) m.removeFace(f);
			}
			progress++;
		}
		for (const f of m.faceIds({ degenerate: true }))
			if (m.isDegenerate(f) || new Set(m.faceVertices(f)).size < 3) m.removeFace(f);
		slivers += progress;
		if (!progress) break;
	}
	const flipped = orientFaces(m);
	const after = meshHealth(m);
	if (!welded && !slivers && !flipped) return { error: 'Nothing to repair: ' + healthSentence(after).toLowerCase() };
	return { welded, slivers, flipped, before, after };
}

/** The Repair toast. @param {{ welded: number, slivers: number, flipped: number, after: ReturnType<typeof meshHealth> }} r */
export function repairSentence(r) {
	const did = [
		r.welded ? 'welded ' + count(r.welded, 'vertex', 'vertices') : '',
		r.slivers ? 'removed ' + count(r.slivers, 'sliver face') : '',
		r.flipped ? 'flipped ' + count(r.flipped, 'face') : ''
	].filter(Boolean);
	return 'Repaired: ' + did.join(', ') + '. ' + healthSentence(r.after);
}

/**
 * Sharp from angle: mark sharp every two-sided edge whose faces meet at more than `angle` degrees (and every open
 * edge is left alone). @param {OpMesh} om @param {number} angle degrees @param {number[] | null} [only] edges
 * @returns {{ changed: number } | { error: string }}
 */
export function sharpFromAngle(om, angle = 30, only = null) {
	const m = om.mesh;
	const cosMax = Math.cos((Math.max(0, Math.min(180, angle)) * Math.PI) / 180);
	let changed = 0;
	for (const e of only ?? m.edgeIds()) {
		const fs = m.edgeFaces(e);
		if (fs.length !== 2) continue;
		const a = newell(m, fs[0]);
		const b = newell(m, fs[1]);
		const la = Math.hypot(a[0], a[1], a[2]);
		const lb = Math.hypot(b[0], b[1], b[2]);
		if (!la || !lb) continue;
		const cos = (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (la * lb);
		if (cos < cosMax - 1e-9 && !(m.eMark[e] & EDGE_SHARP)) {
			m.setEdgeMark(e, EDGE_SHARP, true);
			changed++;
		}
	}
	if (!changed) return { error: 'No unmarked edges sharper than ' + angle + '°' };
	return { changed };
}

/**
 * Seams from UV islands: mark seam every two-sided edge whose corner uvs differ across it (the rule dissolveEdge
 * uses for a uv border). @param {OpMesh} om @returns {{ changed: number } | { error: string }}
 */
export function seamsFromIslands(om) {
	const m = om.mesh;
	if (!m.attrs.uv) return { error: 'This mesh has no UVs' };
	const uv = (/** @type {number} */ c) => m.cornerAttribute(c, 'uv');
	const near = (/** @type {number[]} */ p, /** @type {number[]} */ q) => Math.abs(p[0] - q[0]) < 1e-5 && Math.abs(p[1] - q[1]) < 1e-5;
	let changed = 0;
	for (const e of m.edgeIds()) {
		const cs = m.edgeCorners(e);
		if (cs.length !== 2 || m.eMark[e] & EDGE_SEAM) continue;
		const [a, b] = m.edgeVertices(e);
		/** the corner of the face of side c that sits on vertex v @param {number} c @param {number} v */
		const at = (c, v) => (m.cVert[c] === v ? c : m.cornerNext(c));
		if (!near(uv(at(cs[0], a)), uv(at(cs[1], a))) || !near(uv(at(cs[0], b)), uv(at(cs[1], b)))) {
			m.setEdgeMark(e, EDGE_SEAM, true);
			changed++;
		}
	}
	if (!changed) return { error: 'The UVs have no island borders to mark' };
	return { changed };
}

/** Crease from sharp: every sharp edge gets crease 1. @param {OpMesh} om @returns {{ changed: number } | { error: string }} */
export function creaseFromSharp(om) {
	const m = om.mesh;
	let changed = 0;
	for (const e of m.edgeIds())
		if (m.eMark[e] & EDGE_SHARP && m.eCrease[e] < 1) {
			m.setEdgeCrease(e, 1);
			changed++;
		}
	if (!changed) return { error: 'No sharp edges without a full crease' };
	return { changed };
}
