// @ts-check
// K11 (lane fw-mesh-kernel, from the fw-mesh-review prototype proto/fw-mesh-review/subdivRefiner.js): the live
// Catmull-Clark surface as a SPARSE LINEAR MAP from the cage. `buildRefiner` refines the TOPOLOGY once (own compact
// arrays, not the kernel), builds each level's subdivision matrix row by row and composes S = S_L ... S_1 on the fly,
// so `evaluate` is ONE CSR multiply from cage positions to the refined vertices of the last level. A drag then
// costs `affectedRows` + a partial evaluate; a topology or crease edit rebuilds (K12 journal says which).
//
// RULES: the one table in catmullClark.js (hard edges, semi-sharp creases s = 10 c^2, the k < 2 / k = 2 / k > 2
// vertex rule). PARITY LAW (tests/unit/meshKernelSubdiv.test.js): evaluate(buildRefiner(m, L)) equals the positions
// of catmullClark(copy of m, L) to 1e-9, creases included, so Apply gives exactly the preview.
// Corner attributes (uv, colour...): v1 is LINEAR PER FACE, what the destructive op does (a face point takes the mean
// of its face's corners, an edge point the midpoint of the face's two corners): one corner stencil serves every
// attribute, and a UV seam stays a seam. `uv: 'smooth'` (the refiner run on the UV topology) is v2: asked for, it
// falls back to linear and says so (`uvMode`).
// Numbering per level: [vertex points (old rows), edge points, face points]; the child quad of corner k of face f is
// (v_k, ep(e_k), fp(f), ep(e_{k-1})), the destructive op's winding, one quad per parent corner in corner order.
// Pure: typed arrays, no three.js, no stores (Worker-safe). Not in v1: limit positions / normals, vertex sharpness,
// GPU evaluation.

import { EDGE_SHARP } from './kernel.js';
import { HARD_SHARPNESS, creaseToSharpness, childSharpness, edgeSmoothShare, vertexRule, RULE_CREASE, RULE_SMOOTH } from './catmullClark.js';

/** @typedef {import('./kernel.js').MeshKernel} MeshKernel */
/** @typedef {{ rowStart: Uint32Array, col: Uint32Array, weight: Float64Array | Float32Array }} Stencil */
/**
 * @typedef {{
 *   nv: number, nf: number, ne: number,
 *   fStart: Uint32Array, fVert: Uint32Array, fEdge: Uint32Array,
 *   eV0: Uint32Array, eV1: Uint32Array, eSharp: Float64Array, eLabel: Int32Array, vLabel: Int32Array,
 *   faceCage: Int32Array, ve: { start: Uint32Array, list: Uint32Array } | null
 * }} Topology
 */
/**
 * @typedef {{
 *   levels: number,
 *   vertexCount: number,
 *   cageVertexIds: Int32Array,
 *   columnOf: Int32Array,
 *   cageCornerCount: number,
 *   quads: Uint32Array,
 *   quadParentFace: Int32Array,
 *   stencil: Stencil,
 *   cornerStencil: Stencil | null,
 *   uvMode: 'linear',
 *   csc: { colStart: Uint32Array, rowIdx: Uint32Array },
 *   affectedRows: (cols: Iterable<number>) => Uint32Array,
 *   cage: Float64Array,
 *   stats: { levels: object[], nnz: number, cornerNnz: number, bytes: number, quadBytes: number, ms: Record<string, number> },
 *   debug: { eSharp: Float64Array, eLabel: Int32Array, vLabel: Int32Array },
 *   split?: { corner: Uint32Array, fan: Uint32Array, fanCount: number } | null,
 *   _vq?: { start: Uint32Array, list: Uint32Array, stamp: Uint32Array, epoch: number }
 * }} Refiner
 */

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
/** levels the refiner builds (a stored level is clamped to this; the display budget clamps further) */
export const MAX_REFINER_LEVELS = 4;

class GrowU32 {
	constructor(n = 1024) {
		this.a = new Uint32Array(Math.max(16, n));
		this.n = 0;
	}
	/** @param {number} x */
	push(x) {
		if (this.n === this.a.length) {
			const b = new Uint32Array(this.a.length * 2);
			b.set(this.a);
			this.a = b;
		}
		this.a[this.n++] = x;
	}
	trim() {
		return this.a.slice(0, this.n);
	}
}
class GrowF64 {
	constructor(n = 1024) {
		this.a = new Float64Array(Math.max(16, n));
		this.n = 0;
	}
	/** @param {number} x */
	push(x) {
		if (this.n === this.a.length) {
			const b = new Float64Array(this.a.length * 2);
			b.set(this.a);
			this.a = b;
		}
		this.a[this.n++] = x;
	}
	trim() {
		return this.a.slice(0, this.n);
	}
}

/** the cage as a level-0 topology (live, non-degenerate faces; edges in first-seen order) @param {MeshKernel} mesh
 * @param {Map<number, number> | null} sharpness per-edge override of the stored crease */
function cageTopology(mesh, sharpness) {
	const faces = mesh.faceIds();
	const colOf = new Int32Array(mesh.vTop).fill(-1);
	let nc = 0;
	for (const f of faces) {
		nc += mesh.fLen[f];
		for (let k = 0, c = mesh.fFirst[f]; k < mesh.fLen[f]; k++, c++) colOf[mesh.cVert[c]] = 0;
	}
	let nv = 0;
	/** @type {number[]} */
	const ids = [];
	for (let v = 0; v < mesh.vTop; v++)
		if (colOf[v] === 0) {
			colOf[v] = nv++;
			ids.push(v);
		}
	const edgeOf = new Int32Array(mesh.eTop).fill(-1);
	/** @type {number[]} */
	const edgeIds = [];
	const fStart = new Uint32Array(faces.length + 1);
	const fVert = new Uint32Array(nc);
	const fEdge = new Uint32Array(nc);
	let at = 0;
	faces.forEach((f, i) => {
		fStart[i] = at;
		for (let k = 0, c = mesh.fFirst[f]; k < mesh.fLen[f]; k++, c++) {
			fVert[at] = colOf[mesh.cVert[c]];
			const e = mesh.cEdge[c];
			if (edgeOf[e] < 0) {
				edgeOf[e] = edgeIds.length;
				edgeIds.push(e);
			}
			fEdge[at++] = edgeOf[e];
		}
	});
	fStart[faces.length] = at;
	const ne = edgeIds.length;
	const eV0 = new Uint32Array(ne);
	const eV1 = new Uint32Array(ne);
	const eSharp = new Float64Array(ne);
	const eLabel = new Int32Array(ne);
	for (let i = 0; i < ne; i++) {
		const e = edgeIds[i];
		eV0[i] = colOf[mesh.eVert[e * 2]];
		eV1[i] = colOf[mesh.eVert[e * 2 + 1]];
		eLabel[i] = e;
		eSharp[i] = sharpness?.get(e) ?? creaseToSharpness(mesh.eCrease[e]);
	}
	// vertex -> edges in the kernel's disk order
	const veStart = new Uint32Array(nv + 1);
	const veList = new GrowU32(nc * 2 + 8);
	for (let i = 0; i < nv; i++) {
		veStart[i] = veList.n;
		const v = ids[i];
		let e = mesh.vEdge[v];
		let guard = mesh.eTop + 1;
		while (e !== -1 && guard-- > 0) {
			if (edgeOf[e] >= 0) veList.push(edgeOf[e]);
			e = mesh.eDisk[mesh.eVert[e * 2] === v ? e * 2 : e * 2 + 1];
		}
	}
	veStart[nv] = veList.n;
	/** @type {Topology} */
	const T = {
		nv,
		nf: faces.length,
		ne,
		fStart,
		fVert,
		fEdge,
		eV0,
		eV1,
		eSharp,
		eLabel,
		vLabel: new Int32Array(nv).fill(-1),
		faceCage: Int32Array.from(faces),
		ve: { start: veStart, list: veList.trim() }
	};
	return { T, cageVertexIds: Int32Array.from(ids), columnOf: colOf };
}

/** face sides per edge, the first two faces, vertex -> unique faces, vertex -> edges @param {Topology} T */
function adjacency(T) {
	const { nv, nf, ne, fStart, fVert, fEdge, eV0, eV1 } = T;
	const eCount = new Uint32Array(ne);
	const eF0 = new Int32Array(ne).fill(-1);
	const eF1 = new Int32Array(ne).fill(-1);
	const vfCount = new Uint32Array(nv + 1);
	for (let f = 0; f < nf; f++)
		for (let c = fStart[f]; c < fStart[f + 1]; c++) {
			const e = fEdge[c];
			const k = eCount[e]++;
			if (k === 0) eF0[e] = f;
			else if (k === 1) eF1[e] = f;
			vfCount[fVert[c]]++;
		}
	const vfStart = new Uint32Array(nv + 1);
	for (let v = 0; v < nv; v++) vfStart[v + 1] = vfStart[v] + vfCount[v];
	const vfList = new Uint32Array(vfStart[nv]);
	const vfLen = new Uint32Array(nv);
	for (let f = 0; f < nf; f++)
		for (let c = fStart[f]; c < fStart[f + 1]; c++) {
			const v = fVert[c];
			const s = vfStart[v];
			let dup = false;
			for (let i = 0; i < vfLen[v]; i++) if (vfList[s + i] === f) dup = true;
			if (!dup) vfList[s + vfLen[v]++] = f;
		}
	let ve = T.ve;
	if (!ve) {
		const cnt = new Uint32Array(nv + 1);
		for (let e = 0; e < ne; e++) {
			cnt[eV0[e]]++;
			cnt[eV1[e]]++;
		}
		const start = new Uint32Array(nv + 1);
		for (let v = 0; v < nv; v++) start[v + 1] = start[v] + cnt[v];
		const fill = start.slice(0, nv);
		const list = new Uint32Array(start[nv]);
		for (let e = 0; e < ne; e++) {
			list[fill[eV0[e]]++] = e;
			list[fill[eV1[e]]++] = e;
		}
		ve = { start, list };
	}
	return { eCount, eF0, eF1, vfStart, vfList, vfLen, ve };
}

/** the next level's topology, built structurally @param {Topology} T @returns {Topology} */
function refineTopology(T) {
	const { nv, nf, ne, fStart, fVert, fEdge, eV0, eV1, eSharp, eLabel, vLabel, faceCage } = T;
	const nc = fStart[nf];
	const epBase = nv;
	const fpBase = nv + ne;
	const cnv = nv + ne + nf;
	const cne = 2 * ne + nc;
	const cV0 = new Uint32Array(cne);
	const cV1 = new Uint32Array(cne);
	const cSharp = new Float64Array(cne);
	const cLabel = new Int32Array(cne).fill(-1);
	for (let e = 0; e < ne; e++) {
		const s = childSharpness(eSharp[e]);
		cV0[2 * e] = eV0[e];
		cV1[2 * e] = epBase + e;
		cV0[2 * e + 1] = epBase + e;
		cV1[2 * e + 1] = eV1[e];
		cSharp[2 * e] = cSharp[2 * e + 1] = s;
		cLabel[2 * e] = cLabel[2 * e + 1] = eLabel[e];
	}
	const cfStart = new Uint32Array(nc + 1);
	const cfVert = new Uint32Array(nc * 4);
	const cfEdge = new Uint32Array(nc * 4);
	const cFaceCage = new Int32Array(nc);
	for (let f = 0; f < nf; f++) {
		const s = fStart[f];
		const n = fStart[f + 1] - s;
		for (let k = 0; k < n; k++) {
			const c = s + k;
			const cp = s + ((k + n - 1) % n);
			const v = fVert[c];
			const e = fEdge[c];
			const ep = fEdge[cp];
			cV0[2 * ne + c] = epBase + e;
			cV1[2 * ne + c] = fpBase + f;
			const o = c * 4;
			cfStart[c] = o;
			cfVert[o] = v;
			cfVert[o + 1] = epBase + e;
			cfVert[o + 2] = fpBase + f;
			cfVert[o + 3] = epBase + ep;
			cfEdge[o] = 2 * e + (eV0[e] === v ? 0 : 1);
			cfEdge[o + 1] = 2 * ne + c;
			cfEdge[o + 2] = 2 * ne + cp;
			cfEdge[o + 3] = 2 * ep + (eV0[ep] === v ? 0 : 1);
			cFaceCage[c] = faceCage[f];
		}
	}
	cfStart[nc] = nc * 4;
	const cvLabel = new Int32Array(cnv).fill(-1);
	cvLabel.set(vLabel, 0);
	for (let e = 0; e < ne; e++) cvLabel[epBase + e] = eLabel[e];
	return {
		nv: cnv,
		nf: nc,
		ne: cne,
		fStart: cfStart,
		fVert: cfVert,
		fEdge: cfEdge,
		eV0: cV0,
		eV1: cV1,
		eSharp: cSharp,
		eLabel: cLabel,
		vLabel: cvLabel,
		faceCage: cFaceCage,
		ve: null
	};
}

/**
 * A sparse row builder: rows are pushed as (column, weight) terms over the PREVIOUS level's rows and composed with
 * the previous composite `prev` (null = identity) into rows over the cage columns.
 * @param {number} rows @param {number} ncols @param {Stencil | null} prev
 */
function composer(rows, ncols, prev) {
	let rc = new Uint32Array(256);
	let rw = new Float64Array(256);
	let rn = 0;
	const rowStart = new Uint32Array(rows + 1);
	const col = new GrowU32(rows * 8);
	const wt = new GrowF64(rows * 8);
	const acc = new Float64Array(ncols);
	const mark = new Int32Array(ncols).fill(-1);
	const touched = new Uint32Array(ncols);
	let row = 0;
	let levelNnz = 0;
	return {
		/** @param {number} j @param {number} w */
		push(j, w) {
			if (rn === rc.length) {
				const c2 = new Uint32Array(rn * 2);
				c2.set(rc);
				rc = c2;
				const w2 = new Float64Array(rn * 2);
				w2.set(rw);
				rw = w2;
			}
			rc[rn] = j;
			rw[rn++] = w;
		},
		flush() {
			levelNnz += rn;
			let tn = 0;
			for (let i = 0; i < rn; i++) {
				const j = rc[i];
				const w = rw[i];
				if (w === 0) continue;
				if (!prev) {
					if (mark[j] !== row) {
						mark[j] = row;
						acc[j] = 0;
						touched[tn++] = j;
					}
					acc[j] += w;
				} else
					for (let p = prev.rowStart[j], q = prev.rowStart[j + 1]; p < q; p++) {
						const c = prev.col[p];
						if (mark[c] !== row) {
							mark[c] = row;
							acc[c] = 0;
							touched[tn++] = c;
						}
						acc[c] += w * prev.weight[p];
					}
			}
			// insertion sort the (short) column list: cache order for evaluate
			for (let i = 1; i < tn; i++) {
				const x = touched[i];
				let k = i - 1;
				while (k >= 0 && touched[k] > x) {
					touched[k + 1] = touched[k];
					k--;
				}
				touched[k + 1] = x;
			}
			rowStart[row] = col.n;
			for (let i = 0; i < tn; i++) {
				col.push(touched[i]);
				wt.push(acc[touched[i]]);
			}
			row++;
			rn = 0;
		},
		/** @returns {Stencil & { levelNnz: number }} */
		done() {
			rowStart[rows] = col.n;
			return { rowStart, col: col.trim(), weight: wt.trim(), levelNnz };
		}
	};
}

/** one level's vertex rows (K11 rules) composed with `prev` @param {Topology} T @param {ReturnType<typeof adjacency>} A
 * @param {Stencil | null} prev @param {number} ncols */
function composeLevel(T, A, prev, ncols) {
	const { nv, nf, ne, fStart, fVert, eV0, eV1, eSharp } = T;
	const { eCount, eF0, eF1, vfStart, vfList, vfLen, ve } = A;
	const C = composer(nv + ne + nf, ncols, prev);
	/** @param {number} f @param {number} w */
	const addFace = (f, w) => {
		const s = fStart[f];
		const n = fStart[f + 1] - s;
		for (let c = s; c < s + n; c++) C.push(fVert[c], w / n);
	};
	/** @param {number} e */
	const manifold = (e) => eCount[e] === 2 && eF0[e] !== eF1[e];

	// vertex points
	for (let v = 0; v < nv; v++) {
		const n = vfLen[v];
		const es = ve.start[v];
		const m = ve.start[v + 1] - es;
		/** @param {number} scale */
		const smooth = (scale) => {
			const fs = vfStart[v];
			for (let i = 0; i < n; i++) addFace(vfList[fs + i], scale / (n * n));
			for (let i = 0; i < m; i++) {
				const e = ve.list[es + i];
				C.push(eV0[e], scale / (n * m));
				C.push(eV1[e], scale / (n * m));
			}
			C.push(v, (scale * (n - 3)) / n);
		};
		if (n === 0 || m === 0) {
			C.push(v, 1);
			C.flush();
			continue;
		}
		let k = 0;
		let k0 = -1;
		let k1 = -1;
		let sum = 0;
		for (let i = 0; i < m; i++) {
			const e = ve.list[es + i];
			const s = manifold(e) ? eSharp[e] : HARD_SHARPNESS;
			if (s > 0) {
				if (k === 0) k0 = e;
				else if (k === 1) k1 = e;
				k++;
				sum += s;
			}
		}
		const rule = vertexRule(k, sum);
		/** @param {number} e */
		const other = (e) => (eV0[e] === v ? eV1[e] : eV0[e]);
		const w = rule.kind === RULE_SMOOTH ? 0 : rule.w;
		if (w > 0) {
			if (rule.kind === RULE_CREASE) {
				C.push(v, (6 / 8) * w);
				C.push(other(k0), w / 8);
				C.push(other(k1), w / 8);
			} else C.push(v, w);
		}
		if (w < 1) smooth(1 - w);
		C.flush();
	}
	// edge points
	for (let e = 0; e < ne; e++) {
		const a = eV0[e];
		const b = eV1[e];
		const sm = manifold(e) ? edgeSmoothShare(eSharp[e]) : 0;
		const s = 1 - sm;
		C.push(a, s / 2 + sm / 4);
		C.push(b, s / 2 + sm / 4);
		if (sm > 0) {
			addFace(eF0[e], sm / 4);
			addFace(eF1[e], sm / 4);
		}
		C.flush();
	}
	// face points
	for (let f = 0; f < nf; f++) {
		addFace(f, 1);
		C.flush();
	}
	return C.done();
}

/** one level's CORNER rows (linear per face) composed with `prev` (rows over the cage corners) @param {Topology} T
 * @param {Stencil | null} prev @param {number} ncols */
function composeCornerLevel(T, prev, ncols) {
	const { nf, fStart } = T;
	const nc = fStart[nf];
	const C = composer(nc * 4, ncols, prev);
	for (let f = 0; f < nf; f++) {
		const s = fStart[f];
		const n = fStart[f + 1] - s;
		for (let k = 0; k < n; k++) {
			const c = s + k;
			const cn = s + ((k + 1) % n);
			const cp = s + ((k + n - 1) % n);
			C.push(c, 1); // v_k
			C.flush();
			C.push(c, 0.5); // ep(e_k)
			C.push(cn, 0.5);
			C.flush();
			for (let j = s; j < s + n; j++) C.push(j, 1 / n); // fp(f)
			C.flush();
			C.push(cp, 0.5); // ep(e_{k-1})
			C.push(c, 0.5);
			C.flush();
		}
	}
	return C.done();
}

/**
 * The rows that read any of the given cage columns, ascending: a closure over the stencil's transpose (CSC). Its own
 * function so a refiner that crossed a Worker boundary as plain arrays gets the same reader (subdivSurface.js).
 * @param {Uint32Array} colStart @param {Uint32Array} rowIdx @param {Uint32Array} stamp one entry per row, zeroed
 * @returns {(cols: Iterable<number>) => Uint32Array}
 */
export function affectedRowsOf(colStart, rowIdx, stamp) {
	const ncols = colStart.length - 1;
	let epoch = 0;
	return (cols) => {
		epoch++;
		const out = new GrowU32(64);
		for (const c of cols) {
			if (!(c >= 0 && c < ncols)) continue;
			for (let p = colStart[c]; p < colStart[c + 1]; p++) {
				const r = rowIdx[p];
				if (stamp[r] !== epoch) {
					stamp[r] = epoch;
					out.push(r);
				}
			}
		}
		return out.trim().sort();
	};
}

/**
 * Build the refiner for `mesh` at `levels` (1..4). `corners: true` also builds the corner stencil (uv / colour).
 * `sharpness` overrides the stored crease per edge (exact semi-sharp values; catmullClarkStep takes the same map).
 * @param {MeshKernel} mesh
 * @param {{ levels?: number, corners?: boolean, uv?: 'linear' | 'smooth', weights?: 'f64' | 'f32', sharpness?: Map<number, number> | null }} [options]
 * @returns {Refiner}
 */
export function buildRefiner(mesh, options = {}) {
	const levels = Math.max(1, Math.min(MAX_REFINER_LEVELS, Math.floor(options.levels ?? 1)));
	const t0 = now();
	const cage = cageTopology(mesh, options.sharpness ?? null);
	let T = cage.T;
	const ncols = T.nv;
	const ncorners = T.fStart[T.nf];
	const wantCorners = !!options.corners || options.uv !== undefined;
	/** @type {object[]} */
	const info = [];
	/** @type {(Stencil & { levelNnz: number }) | null} */
	let prev = null;
	/** @type {(Stencil & { levelNnz: number }) | null} */
	let prevCorner = null;
	let topoMs = 0;
	let composeMs = 0;
	for (let l = 0; l < levels; l++) {
		let t = now();
		const A = adjacency(T);
		topoMs += now() - t;
		t = now();
		const S = composeLevel(T, A, prev, ncols);
		if (wantCorners) prevCorner = composeCornerLevel(T, prevCorner, ncorners);
		composeMs += now() - t;
		t = now();
		const child = refineTopology(T);
		topoMs += now() - t;
		info.push({ level: l + 1, vertices: child.nv, faces: child.nf, edges: child.ne, levelNnz: S.levelNnz, composedNnz: S.col.length });
		prev = S;
		T = child;
	}
	const S = /** @type {Stencil} */ (prev);
	const t1 = now();
	const nrows = T.nv;
	/** @type {Stencil} */
	const stencil = { rowStart: S.rowStart, col: S.col, weight: options.weights === 'f32' ? Float32Array.from(S.weight) : S.weight };
	// CSC (transpose) for affectedRows
	const nnz = stencil.col.length;
	const colStart = new Uint32Array(ncols + 1);
	for (let p = 0; p < nnz; p++) colStart[stencil.col[p] + 1]++;
	for (let c = 0; c < ncols; c++) colStart[c + 1] += colStart[c];
	const fill = colStart.slice(0, ncols);
	const rowIdx = new Uint32Array(nnz);
	for (let r = 0; r < nrows; r++)
		for (let p = stencil.rowStart[r]; p < stencil.rowStart[r + 1]; p++) rowIdx[fill[stencil.col[p]]++] = r;
	const cscMs = now() - t1;
	const stamp = new Uint32Array(nrows);
	const affectedRows = affectedRowsOf(colStart, rowIdx, stamp);
	/** @type {Stencil | null} */
	const cornerStencil = prevCorner ? { rowStart: prevCorner.rowStart, col: prevCorner.col, weight: prevCorner.weight } : null;
	const cornerBytes = cornerStencil ? cornerStencil.rowStart.byteLength + cornerStencil.col.byteLength + cornerStencil.weight.byteLength : 0;
	const bytes =
		stencil.rowStart.byteLength + stencil.col.byteLength + stencil.weight.byteLength + colStart.byteLength + rowIdx.byteLength + stamp.byteLength + cornerBytes;
	/** @type {Refiner} */
	const R = {
		levels,
		vertexCount: nrows,
		cageVertexIds: cage.cageVertexIds,
		columnOf: cage.columnOf,
		cageCornerCount: ncorners,
		quads: T.fVert,
		quadParentFace: T.faceCage,
		stencil,
		cornerStencil,
		uvMode: 'linear',
		csc: { colStart, rowIdx },
		affectedRows,
		cage: cagePositions({ cageVertexIds: cage.cageVertexIds }, mesh),
		stats: {
			levels: info,
			nnz,
			cornerNnz: cornerStencil ? cornerStencil.col.length : 0,
			bytes,
			quadBytes: T.fVert.byteLength + T.faceCage.byteLength,
			ms: { total: now() - t0, topology: topoMs, compose: composeMs, csc: cscMs }
		},
		// test hooks: the final level's edge sharpness and cage-edge lineage, and each row's cage-edge lineage
		debug: { eSharp: T.eSharp, eLabel: T.eLabel, vLabel: T.vLabel }
	};
	R.split = levels > 0 ? sharpSplit(T, mesh) : null;
	return R;
}

/**
 * Lane mesh-followups: where the surface's normals SPLIT. A cage edge marked sharp (`EDGE_SHARP`, the mark the
 * cage's own shading splits on) keeps a hard line on the surface: its refined children are the final-level edges
 * whose lineage (`eLabel`) is that cage edge. Around each row on such an edge the quad corners fall into FANS, a fan
 * = corners joined across edges that are not hard (the cage's `fansOf` rule), and each fan gets one normal. Returned
 * as tables over quad CORNERS (index into `quads`): `corner[i]` is in fan `fan[i]`. null when nothing is sharp.
 * @param {{ nf: number, ne: number, fVert: Uint32Array, fEdge: Uint32Array, eV0: Uint32Array, eV1: Uint32Array, eLabel: Int32Array, nv: number }} T
 * @param {any} mesh @returns {{ corner: Uint32Array, fan: Uint32Array, fanCount: number } | null}
 */
function sharpSplit(T, mesh) {
	const { ne, fVert, fEdge, eV0, eV1, eLabel } = T;
	const eMark = mesh.eMark;
	if (!eMark) return null;
	const hard = new Uint8Array(ne);
	const onHard = new Uint8Array(T.nv);
	let any = 0;
	for (let e = 0; e < ne; e++) {
		const l = eLabel[e];
		if (l >= 0 && eMark[l] & EDGE_SHARP) {
			hard[e] = 1;
			onHard[eV0[e]] = onHard[eV1[e]] = 1;
			any++;
		}
	}
	if (!any) return null;
	/** @type {number[]} */
	const corners = [];
	for (let c = 0; c < fVert.length; c++) if (onHard[fVert[c]]) corners.push(c);
	// union-find over the listed corners; an edge end (edge, which end) is shared by the two corners either side of it
	const slotOf = new Int32Array(fVert.length).fill(-1);
	for (let i = 0; i < corners.length; i++) slotOf[corners[i]] = i;
	const parent = new Int32Array(corners.length);
	for (let i = 0; i < parent.length; i++) parent[i] = i;
	const find = (/** @type {number} */ i) => {
		while (parent[i] !== i) i = parent[i] = parent[parent[i]];
		return i;
	};
	const first = new Int32Array(ne * 2).fill(-1);
	for (let i = 0; i < corners.length; i++) {
		const c = corners[i];
		const q = c & ~3;
		const k = c & 3;
		const v = fVert[c];
		// edge k joins corner k and k + 1; the corner's other edge is the one before it
		for (const e of [fEdge[c], fEdge[q + ((k + 3) & 3)]]) {
			if (hard[e]) continue;
			const end = e * 2 + (eV0[e] === v ? 0 : 1);
			if (first[end] < 0) first[end] = i;
			else parent[find(i)] = find(first[end]);
		}
	}
	const fanOfRoot = new Int32Array(corners.length).fill(-1);
	const fan = new Uint32Array(corners.length);
	let fanCount = 0;
	for (let i = 0; i < corners.length; i++) {
		const r = find(i);
		if (fanOfRoot[r] < 0) fanOfRoot[r] = fanCount++;
		fan[i] = fanOfRoot[r];
	}
	return { corner: Uint32Array.from(corners), fan, fanCount };
}

/**
 * Write the split normals over a corner-layout normal buffer (3 per quad corner, the surface's layout): every
 * listed corner gets its fan's normal (the area-weighted sum of the fan's quads, as `computeNormals` weights).
 * @param {{ quads: Uint32Array, split?: { corner: Uint32Array, fan: Uint32Array, fanCount: number } | null }} refiner
 * @param {ArrayLike<number>} pos refined rows @param {Float32Array} N
 */
export function applySplitNormals(refiner, pos, N) {
	const sp = refiner.split;
	if (!sp) return;
	const acc = new Float64Array(sp.fanCount * 3);
	const s = [0, 0, 0];
	for (let i = 0; i < sp.corner.length; i++) {
		s[0] = s[1] = s[2] = 0;
		addQuadNormal(refiner.quads, pos, sp.corner[i] & ~3, s);
		const o = sp.fan[i] * 3;
		acc[o] += s[0];
		acc[o + 1] += s[1];
		acc[o + 2] += s[2];
	}
	for (let o = 0; o < acc.length; o += 3) {
		const l = Math.hypot(acc[o], acc[o + 1], acc[o + 2]) || 1;
		acc[o] /= l;
		acc[o + 1] /= l;
		acc[o + 2] /= l;
	}
	for (let i = 0; i < sp.corner.length; i++) {
		const o = sp.fan[i] * 3;
		const at = sp.corner[i] * 3;
		N[at] = acc[o];
		N[at + 1] = acc[o + 1];
		N[at + 2] = acc[o + 2];
	}
}

/** cage positions by column, read from the kernel @param {{ cageVertexIds: Int32Array }} refiner @param {MeshKernel} mesh
 * @returns {Float64Array} */
export function cagePositions(refiner, mesh) {
	const ids = refiner.cageVertexIds;
	const out = new Float64Array(ids.length * 3);
	for (let i = 0; i < ids.length; i++) {
		const o = ids[i] * 3;
		out[i * 3] = mesh.vPos[o];
		out[i * 3 + 1] = mesh.vPos[o + 1];
		out[i * 3 + 2] = mesh.vPos[o + 2];
	}
	return out;
}

/**
 * out[row] = sum weight * values[col] for `size` components per row; only `rows` when given.
 * @param {Stencil} st @param {ArrayLike<number>} values @param {number} size
 * @param {{ [i: number]: number, length: number }} out @param {ArrayLike<number>} [rows]
 */
function multiply(st, values, size, out, rows) {
	const { rowStart, col, weight } = st;
	const n = rows ? rows.length : rowStart.length - 1;
	for (let i = 0; i < n; i++) {
		const r = rows ? rows[i] : i;
		const o = r * size;
		for (let k = 0; k < size; k++) out[o + k] = 0;
		for (let p = rowStart[r], q = rowStart[r + 1]; p < q; p++) {
			const c = col[p] * size;
			const w = weight[p];
			for (let k = 0; k < size; k++) out[o + k] += w * values[c + k];
		}
	}
	return out;
}

/** refined positions: out[row] = S * cage (only `rows` when given) @param {Refiner} refiner
 * @param {ArrayLike<number>} cage @param {Float64Array | Float32Array} out @param {ArrayLike<number>} [rows] */
export function evaluate(refiner, cage, out, rows) {
	const { rowStart, col, weight } = refiner.stencil;
	const n = rows ? rows.length : rowStart.length - 1;
	for (let i = 0; i < n; i++) {
		const r = rows ? rows[i] : i;
		let x = 0;
		let y = 0;
		let z = 0;
		for (let p = rowStart[r], q = rowStart[r + 1]; p < q; p++) {
			const c = col[p] * 3;
			const w = weight[p];
			x += w * cage[c];
			y += w * cage[c + 1];
			z += w * cage[c + 2];
		}
		out[r * 3] = x;
		out[r * 3 + 1] = y;
		out[r * 3 + 2] = z;
	}
	return out;
}

/** a corner attribute of the cage, in the refiner's cage corner order (`size` per corner)
 * @param {Refiner} refiner @param {MeshKernel} mesh @param {string} name @returns {Float64Array} */
export function cageCornerValues(refiner, mesh, name) {
	const attr = mesh.attrs[name];
	if (!attr) throw new Error(`mesh kernel: no corner attribute ${name}`);
	const size = attr.size;
	const out = new Float64Array(refiner.cageCornerCount * size);
	let at = 0;
	for (const f of mesh.faceIds()) {
		const first = mesh.fFirst[f];
		for (let k = 0; k < mesh.fLen[f]; k++) for (let j = 0; j < size; j++) out[at++] = attr.data[(first + k) * size + j];
	}
	return out;
}

/** refined corner values (4 per refined quad, quad corner order) from cage corner values, linear per face
 * @param {Refiner} refiner @param {ArrayLike<number>} values @param {number} size @param {Float64Array | Float32Array} [out] */
export function evaluateCorners(refiner, values, size, out) {
	if (!refiner.cornerStencil) throw new Error('mesh kernel: refiner built without corners');
	const o = out ?? new Float64Array(refiner.quads.length * size);
	return multiply(refiner.cornerStencil, values, size, o);
}

/**
 * K12: bring the refined positions up to date from the kernel's drained journal. A topology / crease change cannot
 * be evaluated (`rebuild: true`: build a new refiner); otherwise only the moved cage vertices are re-read and only
 * the rows that read them are evaluated.
 * @param {Refiner} refiner @param {MeshKernel} mesh @param {Float64Array | Float32Array} out
 * @param {{ moved: ArrayLike<number>, topology: boolean } | null} change
 * @returns {{ rebuild: boolean, rows: Uint32Array }}
 */
export function updateFromJournal(refiner, mesh, out, change) {
	if (!change) return { rebuild: false, rows: new Uint32Array(0) };
	if (change.topology) return { rebuild: true, rows: new Uint32Array(0) };
	/** @type {number[]} */
	const cols = [];
	for (let i = 0; i < change.moved.length; i++) {
		const v = change.moved[i];
		const c = v < refiner.columnOf.length ? refiner.columnOf[v] : -1;
		if (c < 0) continue;
		cols.push(c);
		refiner.cage[c * 3] = mesh.vPos[v * 3];
		refiner.cage[c * 3 + 1] = mesh.vPos[v * 3 + 1];
		refiner.cage[c * 3 + 2] = mesh.vPos[v * 3 + 2];
	}
	const rows = refiner.affectedRows(cols);
	evaluate(refiner, refiner.cage, out, rows);
	return { rebuild: false, rows };
}

/** the quad normal (cross of the diagonals, area-weighted) of quad q, added into s @param {Uint32Array} quads
 * @param {ArrayLike<number>} pos @param {number} q @param {number[]} s */
function addQuadNormal(quads, pos, q, s) {
	const a = quads[q] * 3;
	const b = quads[q + 1] * 3;
	const c = quads[q + 2] * 3;
	const d = quads[q + 3] * 3;
	const ux = pos[c] - pos[a];
	const uy = pos[c + 1] - pos[a + 1];
	const uz = pos[c + 2] - pos[a + 2];
	const vx = pos[d] - pos[b];
	const vy = pos[d + 1] - pos[b + 1];
	const vz = pos[d + 2] - pos[b + 2];
	s[0] += uy * vz - uz * vy;
	s[1] += uz * vx - ux * vz;
	s[2] += ux * vy - uy * vx;
}

/** smooth vertex normals of the refined mesh (area-weighted quad normals) @param {Refiner} refiner
 * @param {ArrayLike<number>} pos @param {Float64Array | Float32Array} nrm */
export function computeNormals(refiner, pos, nrm) {
	const q = refiner.quads;
	nrm.fill(0);
	const s = [0, 0, 0];
	for (let i = 0; i < q.length; i += 4) {
		s[0] = s[1] = s[2] = 0;
		addQuadNormal(q, pos, i, s);
		for (let k = 0; k < 4; k++) {
			const o = q[i + k] * 3;
			nrm[o] += s[0];
			nrm[o + 1] += s[1];
			nrm[o + 2] += s[2];
		}
	}
	for (let o = 0; o < nrm.length; o += 3) {
		const l = Math.hypot(nrm[o], nrm[o + 1], nrm[o + 2]) || 1;
		nrm[o] /= l;
		nrm[o + 1] /= l;
		nrm[o + 2] /= l;
	}
	return nrm;
}

/** @param {Refiner} refiner */
function vertexQuads(refiner) {
	if (refiner._vq) return refiner._vq;
	const q = refiner.quads;
	const n = refiner.vertexCount;
	const start = new Uint32Array(n + 1);
	for (let i = 0; i < q.length; i++) start[q[i] + 1]++;
	for (let v = 0; v < n; v++) start[v + 1] += start[v];
	const fill = start.slice(0, n);
	const list = new Uint32Array(q.length);
	for (let i = 0; i < q.length; i++) list[fill[q[i]]++] = i >> 2;
	refiner._vq = { start, list, stamp: new Uint32Array(n), epoch: 0 };
	return refiner._vq;
}

/** normals of every vertex of a quad touching `rows` (gathered from their incident quads) @param {Refiner} refiner
 * @param {ArrayLike<number>} pos @param {Float64Array | Float32Array} nrm @param {ArrayLike<number>} rows
 * @returns {number} vertices updated */
export function updateNormals(refiner, pos, nrm, rows) {
	const vq = vertexQuads(refiner);
	const q = refiner.quads;
	const ep = ++vq.epoch;
	let count = 0;
	const s = [0, 0, 0];
	for (let i = 0; i < rows.length; i++) {
		const r = rows[i];
		for (let p = vq.start[r]; p < vq.start[r + 1]; p++) {
			const f = vq.list[p] * 4;
			for (let k = 0; k < 4; k++) {
				const v = q[f + k];
				if (vq.stamp[v] === ep) continue;
				vq.stamp[v] = ep;
				count++;
				s[0] = s[1] = s[2] = 0;
				for (let t = vq.start[v]; t < vq.start[v + 1]; t++) addQuadNormal(q, pos, vq.list[t] * 4, s);
				const l = Math.hypot(s[0], s[1], s[2]) || 1;
				nrm[v * 3] = s[0] / l;
				nrm[v * 3 + 1] = s[1] / l;
				nrm[v * 3 + 2] = s[2] / l;
			}
		}
	}
	return count;
}

/** stencil bytes a refiner of `levels` would take on a cage of `quads` quads (closed, valence 4; the prototype's
 * measured nnz per row 6.2 / 10.6 / 13.1 at levels 1-3, 12 bytes per nnz with f64 weights + CSC): the display budget
 * refuses a level over 64 MB (DESIGN 4.3) @param {number} quads @param {number} levels */
export function refinerBytesEstimate(quads, levels) {
	const perRow = [0, 6.2, 10.6, 13.1, 15][Math.max(0, Math.min(4, levels))];
	const rows = quads * 4 ** levels; // ~ refined vertices of a closed quad mesh
	return Math.round(rows * perRow * 16);
}
