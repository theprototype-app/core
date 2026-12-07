// Roadmap 99 / DESIGN 6 (lane fw-mesh-features stage 4): seam-driven UV unwrap on the mesh kernel, pure JS,
// no dependency. Pipeline: findIslands (faces joined across manifold edges that are not seams; seams are the
// K9 `eMark` EDGE_SEAM bit) -> per island: a disk? (euler + boundary loops; a closed island or a tube is
// REPORTED in words and left as it was, never flattened blindly) -> unwrapIsland (LSCM, Levy et al. 2002, two
// pins at the far ends of the longest boundary loop, matrix-free Jacobi-preconditioned CG on the normal
// equations, Float64, stop at 1e-7 of the starting residual) -> packIslands (equal texel density, each island
// turned to its smallest bounding box, shelf pack into [0,1]^2) -> the 'uv' corner attribute.
// Ported from proto/fw-mesh-review/seamUnwrap.js. It runs in meshSession.worker.js (`seamUnwrapArrays`), and
// in-thread where there is no Worker (node tests).

import { EDGE_SEAM } from './kernel.js';
import { fromArrays } from './arrays.js';

const NONE = -1;

// ---- small helpers -------------------------------------------------------------------------------

/** @param {Int32Array} parent @param {number} x */
function find(parent, x) {
	while (parent[x] !== x) {
		parent[x] = parent[parent[x]];
		x = parent[x];
	}
	return x;
}

/** next corner in the face (flat arrays) */
/** @param {any} mesh @param {any} c */
function nextCorner(mesh, c) {
	const f = mesh.cFace[c];
	const first = mesh.fFirst[f];
	return c + 1 < first + mesh.fLen[f] ? c + 1 : first;
}

/**
 * Classify an edge for island joining. Returns the OTHER corner on the edge when the edge joins
 * corner c's face to a neighbour (valence exactly 2, not a seam, consistent winding, the neighbour
 * accepted by `inSet`); otherwise NONE. `why` (optional) receives 'open' | 'seam' | 'nonManifold' |
 * 'winding' | 'outside'.
 */
/** @param {any} mesh @param {any} c @param {any} seams @param {any} inSet @param {any} why */
function joinPartner(mesh, c, seams, inSet, why) {
	const e = mesh.cEdge[c];
	let c0 = mesh.eCorner[e];
	let other = NONE;
	let n = 0;
	for (let k = c0; k !== NONE; k = mesh.cRadial[k]) {
		n++;
		if (k !== c) other = k;
	}
	if (n === 1) {
		if (why) why.reason = 'open';
		return NONE;
	}
	if (n > 2) {
		if (why) why.reason = 'nonManifold';
		return NONE;
	}
	if (seams && seams.has(e)) {
		if (why) why.reason = 'seam';
		return NONE;
	}
	// consistent winding: the neighbour walks the edge the other way
	if (mesh.cVert[other] === mesh.cVert[c]) {
		if (why) why.reason = 'winding';
		return NONE;
	}
	if (mesh.cFace[other] === mesh.cFace[c]) {
		if (why) why.reason = 'winding';
		return NONE;
	}
	if (inSet && !inSet[mesh.cFace[other]]) {
		if (why) why.reason = 'outside';
		return NONE;
	}
	return other;
}

/**
 * Split vertices: union the corners of `faces` that share a vertex across a joining edge. Every
 * class is one island vertex (a seam therefore gives the two sides their own copies).
 * @returns {{ cornerSplit: Int32Array, count: number,
 *   splitVertex: Int32Array, boundarySides: number, sides: number }}
 */
/** @param {any} mesh @param {any} faces @param {any} seams @param {any} inSet */
function splitVertices(mesh, faces, seams, inSet) {
	const parent = new Int32Array(mesh.cTop);
	for (let i = 0; i < parent.length; i++) parent[i] = i;
	let boundarySides = 0;
	let sides = 0;
	for (let i = 0; i < faces.length; i++) {
		const f = faces[i];
		const first = mesh.fFirst[f];
		const len = mesh.fLen[f];
		for (let c = first; c < first + len; c++) {
			sides++;
			const other = joinPartner(mesh, c, seams, inSet, null);
			if (other === NONE) {
				boundarySides++;
				continue;
			}
			if (other < c) continue; // each joining edge once
			const cn = nextCorner(mesh, c);
			const on = nextCorner(mesh, other);
			// c at a, cn at b; other at b, on at a
			const r1 = find(parent, c);
			const r2 = find(parent, on);
			if (r1 !== r2) parent[r1] = r2;
			const r3 = find(parent, cn);
			const r4 = find(parent, other);
			if (r3 !== r4) parent[r3] = r4;
		}
	}
	const cornerSplit = new Int32Array(mesh.cTop).fill(NONE);
	const rootId = new Int32Array(mesh.cTop).fill(NONE);
	const splitVertexList = [];
	for (let i = 0; i < faces.length; i++) {
		const f = faces[i];
		const first = mesh.fFirst[f];
		for (let c = first; c < first + mesh.fLen[f]; c++) {
			const r = find(parent, c);
			if (rootId[r] === NONE) {
				rootId[r] = splitVertexList.length;
				splitVertexList.push(mesh.cVert[c]);
			}
			cornerSplit[c] = rootId[r];
		}
	}
	return {
		cornerSplit,
		count: splitVertexList.length,
		splitVertex: Int32Array.from(splitVertexList),
		boundarySides,
		sides
	};
}

/**
 * Boundary loops of an island over its split vertices: each boundary side goes split(c) ->
 * split(next c). Returns loops as split-vertex lists with their 3D length.
 */
/** @param {any} mesh @param {any} faces @param {any} seams @param {any} inSet @param {any} split */
function islandBoundaryLoops(mesh, faces, seams, inSet, split) {
	/** @type {Map<number, number[]>} */
	const out = new Map();
	for (const f of faces) {
		const first = mesh.fFirst[f];
		for (let c = first; c < first + mesh.fLen[f]; c++) {
			if (joinPartner(mesh, c, seams, inSet, null) !== NONE) continue;
			const a = split.cornerSplit[c];
			const b = split.cornerSplit[nextCorner(mesh, c)];
			let list = out.get(a);
			if (!list) out.set(a, (list = []));
			list.push(b);
		}
	}
	const P = mesh.vPos;
	const loops = [];
	for (const [start] of out) {
		while ((out.get(start)?.length ?? 0) > 0) {
			const verts = [];
			let length = 0;
			let v = start;
			let guard = split.count + 2;
			while (guard-- > 0) {
				const nexts = out.get(v);
				if (!nexts?.length) break;
				verts.push(v);
				const w = /** @type {number} */ (nexts.pop());
				const a = split.splitVertex[v] * 3;
				const b = split.splitVertex[w] * 3;
				length += Math.hypot(P[a] - P[b], P[a + 1] - P[b + 1], P[a + 2] - P[b + 2]);
				v = w;
				if (v === start) break;
			}
			loops.push({ verts, length });
		}
	}
	return loops;
}

// ---- islands --------------------------------------------------------------------------------------

/**
 * Face islands: faces connected across manifold edges that are not seams. Open borders, non-manifold
 * edges and winding conflicts always cut.
 * @param {any} mesh a MeshKernel @param {Set<number>} [seams] kernel edge ids (default: the EDGE_SEAM marks)
 * @param {Uint8Array|null} [only] faces in scope (1 = in); the rest are left out and cut every edge to them
 */
export function findIslands(mesh, seams = seamSetOf(mesh), only = null) {
	const fTop = mesh.fTop;
	const islandOfFace = new Int32Array(fTop).fill(NONE);
	const problems = [];
	const live = only ? mesh.faceIds().filter((/** @type {number} */ f) => only[f]) : mesh.faceIds();
	const degenerate = mesh.numDegenerate ?? 0;
	if (degenerate > 0)
		problems.push({ kind: 'degenerateFace', count: degenerate, message: `${degenerate} degenerate face(s) (repeated vertex) get no uv` });
	const parent = new Int32Array(fTop);
	for (let f = 0; f < fTop; f++) parent[f] = f;
	const why = { reason: '' };
	const counts = { nonManifold: 0, winding: 0 };
	for (let i = 0; i < live.length; i++) {
		const f = live[i];
		const first = mesh.fFirst[f];
		for (let c = first; c < first + mesh.fLen[f]; c++) {
			const other = joinPartner(mesh, c, seams, only, why);
			if (other === NONE) {
				if (why.reason === 'nonManifold') counts.nonManifold++;
				else if (why.reason === 'winding') counts.winding++;
				continue;
			}
			const a = find(parent, f);
			const b = find(parent, mesh.cFace[other]);
			if (a !== b) parent[a] = b;
		}
	}
	if (counts.nonManifold > 0)
		problems.push({ kind: 'nonManifoldEdge', count: counts.nonManifold, message: `${counts.nonManifold} face side(s) on non-manifold edges: cut as seams` });
	if (counts.winding > 0)
		problems.push({ kind: 'windingConflict', count: counts.winding / 2, message: 'edges between faces of opposite winding: cut as seams' });
	/** @type {number[][]} */
	const groups = [];
	const rootIsland = new Int32Array(fTop).fill(NONE);
	for (let i = 0; i < live.length; i++) {
		const f = live[i];
		const r = find(parent, f);
		if (rootIsland[r] === NONE) {
			rootIsland[r] = groups.length;
			groups.push([]);
		}
		islandOfFace[f] = rootIsland[r];
		groups[rootIsland[r]].push(f);
	}
	const islands = groups.map((faces, index) => {
		const inSet = new Uint8Array(fTop);
		for (const f of faces) inSet[f] = 1;
		const split = splitVertices(mesh, faces, seams, inSet);
		const loops = islandBoundaryLoops(mesh, faces, seams, inSet, split);
		const F = faces.length;
		const V = split.count;
		const E = (split.sides + split.boundarySides) / 2;
		const euler = V - E + F;
		const boundaryLoops = loops.length;
		const disk = euler === 1 && boundaryLoops === 1;
		let shape = 'disk';
		if (!disk) {
			if (boundaryLoops === 0) shape = 'closed';
			else if (boundaryLoops === 2 && euler === 0) shape = 'a tube';
			else shape = `not one flat piece (${boundaryLoops} borders)`;
			const hint = boundaryLoops === 0 ? 'mark seams that cut it open' : shape === 'a tube' ? 'mark a seam along it, border to border' : 'mark seams that join its borders';
			problems.push({
				kind: 'notDisk',
				island: index,
				shape,
				message: `island ${index + 1} (${F} face${F === 1 ? '' : 's'}) is ${shape}: ${hint}; it keeps its old texture coordinates`
			});
		}
		return { index, faces, faceCount: F, vertexCount: V, boundaryLoops, euler, disk, shape };
	});
	return { islandOfFace, count: groups.length, islands, problems };
}

// ---- LSCM ---------------------------------------------------------------------------------------

/**
 * Unwrap one island with LSCM.
 *
 * System: unknowns U_j = u_j + i v_j per split vertex. Per triangle T (local orthonormal frame, corner
 * coordinates z_0..z_2 in the face's winding, dT = twice the area): W_j = z_{j+2} - z_{j+1}
 * (indices mod 3), residual r_T = sum_j W_j U_j / sqrt(dT). Energy E = sum_T |r_T|^2, which is zero
 * exactly for orientation-preserving similarities of the triangle, so the minimiser keeps winding.
 * Real form: two rows per triangle, [a -b; b a] blocks (W = a + ib). Two pinned split vertices
 * (u,v fixed) remove the similarity null space; the rest solve A^T A x = -A^T A_pin x_pin by
 * matrix-free conjugate gradients with a Jacobi (diag of A^T A) preconditioner, Float64.
 *
 * @param {any} mesh @param {ArrayLike<number>} faces @param {Set<number>} seams
 * @param {{ method?: 'lscm', tol?: number, maxIterations?: number, init?: 'zero'|'project', pins?: [number, number] }} [opts]
 */
export function unwrapIsland(mesh, faces, seams = new Set(), opts = {}) {
	const tol = opts.tol ?? 1e-7;
	const maxIterations = opts.maxIterations ?? 20000;
	const inSet = new Uint8Array(mesh.fTop);
	for (let i = 0; i < faces.length; i++) inSet[faces[i]] = 1;
	const split = splitVertices(mesh, faces, seams, inSet);
	const n = split.count;
	const P = mesh.vPos;

	// triangles over split vertices, with LSCM coefficients
	let triCount = 0;
	for (let i = 0; i < faces.length; i++) {
		mesh.ensureTriangulation(faces[i]);
		triCount += mesh.fTriLen[faces[i]];
	}
	const tv = new Int32Array(triCount * 3);
	const tco = new Float64Array(triCount * 6); // a0 a1 a2 b0 b1 b2, already / sqrt(dT)
	const tArea = new Float64Array(triCount); // 3D area (0 = skipped)
	const tAng = new Float64Array(triCount * 3); // 3D corner angles
	let t = 0;
	let degenerateTriangles = 0;
	let area3D = 0;
	for (let i = 0; i < faces.length; i++) {
		const f = faces[i];
		const first = mesh.fFirst[f];
		const tf = mesh.fTriFirst[f];
		for (let k = 0; k < mesh.fTriLen[f]; k++, t++) {
			const c0 = first + mesh.tLocal[(tf + k) * 3];
			const c1 = first + mesh.tLocal[(tf + k) * 3 + 1];
			const c2 = first + mesh.tLocal[(tf + k) * 3 + 2];
			tv[t * 3] = split.cornerSplit[c0];
			tv[t * 3 + 1] = split.cornerSplit[c1];
			tv[t * 3 + 2] = split.cornerSplit[c2];
			const p0 = mesh.cVert[c0] * 3;
			const p1 = mesh.cVert[c1] * 3;
			const p2 = mesh.cVert[c2] * 3;
			const e1x = P[p1] - P[p0], e1y = P[p1 + 1] - P[p0 + 1], e1z = P[p1 + 2] - P[p0 + 2];
			const e2x = P[p2] - P[p0], e2y = P[p2 + 1] - P[p0 + 1], e2z = P[p2 + 2] - P[p0 + 2];
			const l1 = Math.hypot(e1x, e1y, e1z);
			const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
			const dT = Math.hypot(nx, ny, nz);
			const l2sq = e2x * e2x + e2y * e2y + e2z * e2z;
			const scale = Math.max(l1 * l1, l2sq);
			if (!(dT > 1e-12 * scale) || l1 === 0) {
				degenerateTriangles++;
				continue; // coefficients stay 0: the triangle drops out of the energy
			}
			// local frame: z0 = 0, z1 = (l1, 0), z2 = (x2, y2) with y2 > 0
			const x2 = (e1x * e2x + e1y * e2y + e1z * e2z) / l1;
			const y2 = dT / l1;
			const s = 1 / Math.sqrt(dT);
			// W0 = z2 - z1, W1 = z0 - z2, W2 = z1 - z0
			tco[t * 6] = (x2 - l1) * s;
			tco[t * 6 + 1] = -x2 * s;
			tco[t * 6 + 2] = l1 * s;
			tco[t * 6 + 3] = y2 * s;
			tco[t * 6 + 4] = -y2 * s;
			tco[t * 6 + 5] = 0;
			tArea[t] = dT / 2;
			area3D += dT / 2;
			const L0 = Math.hypot(x2 - l1, y2); // side z1-z2
			const L1 = Math.hypot(x2, y2); // side z0-z2
			tAng[t * 3] = angleFrom(l1, L1, L0);
			tAng[t * 3 + 1] = angleFrom(l1, L0, L1);
			tAng[t * 3 + 2] = Math.PI - tAng[t * 3] - tAng[t * 3 + 1];
		}
	}

	// Jacobi diagonal (same for u and v of a vertex)
	const diag = new Float64Array(n);
	for (let k = 0; k < triCount; k++)
		for (let j = 0; j < 3; j++) {
			const a = tco[k * 6 + j], b = tco[k * 6 + 3 + j];
			diag[tv[k * 3 + j]] += a * a + b * b;
		}

	// pins
	/** @type {number[]} */
	const pins = opts.pins ?? choosePins(mesh, faces, seams, inSet, split);
	const [pa, pb] = pins;
	const pinDist = Math.max(dist3(P, split.splitVertex[pa], split.splitVertex[pb]), 1e-9);
	const free = new Uint8Array(n); // 1 = solved for
	let orphan = 0;
	for (let j = 0; j < n; j++) {
		if (j === pa || j === pb) continue;
		if (diag[j] > 0) free[j] = 1;
		else orphan++;
	}

	// x: u at 2j, v at 2j+1
	const x = new Float64Array(2 * n);
	if (opts.init === 'project') projectInit(mesh, faces, split, x, pa, pb, pinDist);
	x[2 * pa] = 0;
	x[2 * pa + 1] = 0;
	x[2 * pb] = pinDist;
	x[2 * pb + 1] = 0;

	const r = new Float64Array(2 * n);
	const z = new Float64Array(2 * n);
	const p = new Float64Array(2 * n);
	const Np = new Float64Array(2 * n);

	/** out = A^T A v (all columns), returns |A v|^2 */
	const applyN = (/** @type {Float64Array} */ v, /** @type {Float64Array} */ out) => {
		out.fill(0);
		let qq = 0;
		for (let k = 0; k < triCount; k++) {
			const o = k * 6;
			const i0 = tv[k * 3] * 2, i1 = tv[k * 3 + 1] * 2, i2 = tv[k * 3 + 2] * 2;
			const a0 = tco[o], a1 = tco[o + 1], a2 = tco[o + 2];
			const b0 = tco[o + 3], b1 = tco[o + 4], b2 = tco[o + 5];
			const u0 = v[i0], v0 = v[i0 + 1], u1 = v[i1], v1 = v[i1 + 1], u2 = v[i2], v2 = v[i2 + 1];
			const q1 = a0 * u0 - b0 * v0 + a1 * u1 - b1 * v1 + a2 * u2 - b2 * v2;
			const q2 = b0 * u0 + a0 * v0 + b1 * u1 + a1 * v1 + b2 * u2 + a2 * v2;
			qq += q1 * q1 + q2 * q2;
			out[i0] += a0 * q1 + b0 * q2;
			out[i0 + 1] += -b0 * q1 + a0 * q2;
			out[i1] += a1 * q1 + b1 * q2;
			out[i1 + 1] += -b1 * q1 + a1 * q2;
			out[i2] += a2 * q1 + b2 * q2;
			out[i2 + 1] += -b2 * q1 + a2 * q2;
		}
		return qq;
	};

	// reference norm: |A^T b| with b from the pins alone (free unknowns at 0); stopping rule is
	// |A^T (b - A x)|_2 <= tol * |A^T b|_2 on the free unknowns
	const pinOnly = new Float64Array(2 * n);
	pinOnly[2 * pb] = pinDist;
	applyN(pinOnly, r);
	let refNorm = 0;
	for (let j = 0; j < n; j++) if (free[j]) refNorm += r[2 * j] ** 2 + r[2 * j + 1] ** 2;
	refNorm = Math.sqrt(refNorm) || 1;

	applyN(x, r);
	let rz = 0;
	let rr = 0;
	for (let j = 0; j < n; j++) {
		const m = free[j];
		const dinv = m ? 1 / diag[j] : 0;
		for (let h = 0; h < 2; h++) {
			const idx = 2 * j + h;
			r[idx] = m ? -r[idx] : 0;
			z[idx] = r[idx] * dinv;
			p[idx] = z[idx];
			rz += r[idx] * z[idx];
			rr += r[idx] * r[idx];
		}
	}
	let iterations = 0;
	let residual = Math.sqrt(rr) / refNorm;
	const initialResidual = residual;
	while (residual > tol && iterations < maxIterations) {
		const pNp = applyN(p, Np);
		if (!(pNp > 0)) break;
		const alpha = rz / pNp;
		let rzNew = 0;
		rr = 0;
		for (let j = 0; j < n; j++) {
			if (!free[j]) continue;
			const dinv = 1 / diag[j];
			const i0 = 2 * j;
			x[i0] += alpha * p[i0];
			x[i0 + 1] += alpha * p[i0 + 1];
			const r0 = (r[i0] -= alpha * Np[i0]);
			const r1 = (r[i0 + 1] -= alpha * Np[i0 + 1]);
			z[i0] = r0 * dinv;
			z[i0 + 1] = r1 * dinv;
			rzNew += r0 * z[i0] + r1 * z[i0 + 1];
			rr += r0 * r0 + r1 * r1;
		}
		const beta = rzNew / rz;
		rz = rzNew;
		for (let j = 0; j < n; j++) {
			if (!free[j]) continue;
			const i0 = 2 * j;
			p[i0] = z[i0] + beta * p[i0];
			p[i0 + 1] = z[i0 + 1] + beta * p[i0 + 1];
		}
		iterations++;
		residual = Math.sqrt(rr) / refNorm;
	}

	// vertices with no live triangle: average of their face neighbours (a few sweeps)
	if (orphan > 0) fillOrphans(mesh, faces, split, x, free, pa, pb);

	let finite = true;
	for (let i = 0; i < x.length; i++) if (!Number.isFinite(x[i])) finite = false;
	let fallback = null;
	if (!finite) {
		x.fill(0);
		projectInit(mesh, faces, split, x, pa, pb, pinDist);
		fallback = 'projection';
	}

	const stats = distortion(tv, tArea, tAng, x, triCount);
	return {
		splitUV: x,
		cornerSplit: split.cornerSplit,
		faces,
		splitCount: n,
		area3D,
		areaUV: stats.areaUV,
		triangles: { tv, tArea, count: triCount },
		stats: {
			method: 'lscm',
			vertices: n,
			triangles: triCount,
			pins,
			iterations,
			initialResidual,
			residual,
			energy: Math.sqrt(applyN(x, Np)),
			flipped: stats.flipped,
			maxAngleDistortion: stats.maxAngle,
			meanAngleDistortion: stats.meanAngle,
			areaDistortion: stats.areaSpread,
			areaDistortionP: stats.areaSpreadP,
			degenerateTriangles,
			orphanVertices: orphan,
			fallback
		}
	};
}

/** @param {any} adj1 @param {any} adj2 @param {any} opp */
function angleFrom(adj1, adj2, opp) {
	const c = (adj1 * adj1 + adj2 * adj2 - opp * opp) / (2 * adj1 * adj2);
	return Math.acos(Math.max(-1, Math.min(1, c)));
}

/** @param {any} P @param {any} a @param {any} b */
function dist3(P, a, b) {
	return Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2]);
}

/** the two far ends of the longest boundary loop (double sweep), else of the whole island */
/** @param {any} mesh @param {any} faces @param {any} seams @param {any} inSet @param {any} split */
function choosePins(mesh, faces, seams, inSet, split) {
	const loops = islandBoundaryLoops(mesh, faces, seams, inSet, split);
	let cand;
	if (loops.length > 0) {
		loops.sort((a, b) => b.length - a.length);
		cand = loops[0].verts;
	} else {
		cand = Array.from({ length: split.count }, (_, i) => i);
	}
	const P = mesh.vPos;
	const far = (/** @type {number} */ from) => {
		let best = cand[0];
		let bestD = -1;
		for (const v of cand) {
			const d = dist3(P, split.splitVertex[from], split.splitVertex[v]);
			if (d > bestD) {
				bestD = d;
				best = v;
			}
		}
		return best;
	};
	const a = far(cand[0]);
	const b = far(a);
	return a === b ? [cand[0], cand[Math.min(1, cand.length - 1)]] : [a, b];
}

/** planar projection on the area-weighted normal, aligned by a similarity so the pins land on (0,0), (d,0) */
/** @param {any} mesh @param {any} faces @param {any} split @param {any} x @param {any} pa @param {any} pb @param {any} pinDist */
function projectInit(mesh, faces, split, x, pa, pb, pinDist) {
	let nx = 0, ny = 0, nz = 0;
	const fn = [0, 0, 0];
	for (const f of faces) {
		mesh.faceNormal(f, fn);
		// faceNormal is unit; weight by size as a cheap proxy
		const w = mesh.fLen[f];
		nx += fn[0] * w;
		ny += fn[1] * w;
		nz += fn[2] * w;
	}
	let L = Math.hypot(nx, ny, nz);
	if (!(L > 1e-12)) {
		nx = 0; ny = 0; nz = 1; L = 1;
	}
	nx /= L; ny /= L; nz /= L;
	// tangent basis
	let tx = Math.abs(nx) < 0.9 ? 1 : 0, ty = Math.abs(nx) < 0.9 ? 0 : 1, tz = 0;
	const d = tx * nx + ty * ny + tz * nz;
	tx -= d * nx; ty -= d * ny; tz -= d * nz;
	const tl = Math.hypot(tx, ty, tz);
	tx /= tl; ty /= tl; tz /= tl;
	const bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx;
	const P = mesh.vPos;
	for (let j = 0; j < split.count; j++) {
		const v = split.splitVertex[j] * 3;
		x[2 * j] = P[v] * tx + P[v + 1] * ty + P[v + 2] * tz;
		x[2 * j + 1] = P[v] * bx + P[v + 1] * by + P[v + 2] * bz;
	}
	// similarity: Z' = alpha (Z - Za) with alpha = d / (Zb - Za)
	const zar = x[2 * pa], zai = x[2 * pa + 1];
	const dr = x[2 * pb] - zar, di = x[2 * pb + 1] - zai;
	const den = dr * dr + di * di;
	let ar = 1, ai = 0;
	if (den > 1e-24) {
		ar = (pinDist * dr) / den;
		ai = (-pinDist * di) / den;
	}
	for (let j = 0; j < split.count; j++) {
		const ur = x[2 * j] - zar, ui = x[2 * j + 1] - zai;
		x[2 * j] = ar * ur - ai * ui;
		x[2 * j + 1] = ar * ui + ai * ur;
	}
}

/** @param {any} mesh @param {any} faces @param {any} split @param {any} x @param {any} free @param {any} pa @param {any} pb */
function fillOrphans(mesh, faces, split, x, free, pa, pb) {
	const known = new Uint8Array(split.count);
	for (let j = 0; j < split.count; j++) known[j] = free[j] || j === pa || j === pb ? 1 : 0;
	for (let sweep = 0; sweep < 8; sweep++) {
		const su = new Float64Array(split.count), sv = new Float64Array(split.count), sn = new Float64Array(split.count);
		for (const f of faces) {
			const first = mesh.fFirst[f];
			const len = mesh.fLen[f];
			for (let i = 0; i < len; i++) {
				const a = split.cornerSplit[first + i];
				if (known[a]) continue;
				for (const nb of [first + ((i + 1) % len), first + ((i + len - 1) % len)]) {
					const b = split.cornerSplit[nb];
					if (!known[b]) continue;
					su[a] += x[2 * b];
					sv[a] += x[2 * b + 1];
					sn[a]++;
				}
			}
		}
		let left = 0;
		for (let j = 0; j < split.count; j++) {
			if (known[j]) continue;
			if (sn[j] > 0) {
				x[2 * j] = su[j] / sn[j];
				x[2 * j + 1] = sv[j] / sn[j];
				known[j] = 1;
			} else left++;
		}
		if (!left) break;
	}
}

/** flips, angle distortion (degrees), area ratio spread over the live triangles */
/** @param {any} tv @param {any} tArea @param {any} tAng @param {any} x @param {any} triCount */
function distortion(tv, tArea, tAng, x, triCount) {
	let areaUV = 0;
	let pos = 0, neg = 0;
	/** @type {number[]} */
	const ratios = [];
	let maxAngle = 0, sumAngle = 0, nAngle = 0;
	const sArea = new Float64Array(triCount);
	for (let k = 0; k < triCount; k++) {
		const i0 = tv[k * 3] * 2, i1 = tv[k * 3 + 1] * 2, i2 = tv[k * 3 + 2] * 2;
		const ax = x[i1] - x[i0], ay = x[i1 + 1] - x[i0 + 1];
		const bx = x[i2] - x[i0], by = x[i2 + 1] - x[i0 + 1];
		const s = (ax * by - ay * bx) / 2;
		sArea[k] = s;
		if (tArea[k] === 0) continue;
		areaUV += Math.abs(s);
		if (s > 0) pos++;
		else neg++;
	}
	const sign = pos >= neg ? 1 : -1;
	const total3D = tArea.reduce((/** @type {number} */ acc, /** @type {number} */ a) => acc + a, 0) || 1;
	const norm = areaUV / total3D || 1;
	for (let k = 0; k < triCount; k++) {
		if (tArea[k] === 0) continue;
		ratios.push((sArea[k] * sign) / tArea[k] / norm);
		const i0 = tv[k * 3] * 2, i1 = tv[k * 3 + 1] * 2, i2 = tv[k * 3 + 2] * 2;
		const l01 = Math.hypot(x[i1] - x[i0], x[i1 + 1] - x[i0 + 1]);
		const l12 = Math.hypot(x[i2] - x[i1], x[i2 + 1] - x[i1 + 1]);
		const l02 = Math.hypot(x[i2] - x[i0], x[i2 + 1] - x[i0 + 1]);
		if (!(l01 > 0 && l12 > 0 && l02 > 0)) {
			maxAngle = 180;
			continue;
		}
		const g0 = angleFrom(l01, l02, l12);
		const g1 = angleFrom(l01, l12, l02);
		const g2 = Math.PI - g0 - g1;
		for (const [g, h] of [[g0, tAng[k * 3]], [g1, tAng[k * 3 + 1]], [g2, tAng[k * 3 + 2]]]) {
			const dd = (Math.abs(g - h) * 180) / Math.PI;
			if (dd > maxAngle) maxAngle = dd;
			sumAngle += dd;
			nAngle++;
		}
	}
	const flipped = Math.min(pos, neg);
	ratios.sort((a, b) => a - b);
	const pick = (/** @type {number} */ q) => ratios[Math.min(ratios.length - 1, Math.floor(q * (ratios.length - 1)))];
	const spread = (/** @type {number} */ lo, /** @type {number} */ hi) => (lo > 0 ? hi / lo : Infinity);
	return {
		areaUV,
		flipped,
		maxAngle,
		meanAngle: nAngle ? sumAngle / nAngle : 0,
		areaSpread: ratios.length ? spread(ratios[0], ratios[ratios.length - 1]) : 1,
		areaSpreadP: ratios.length ? spread(pick(0.05), pick(0.95)) : 1
	};
}

// ---- packing ------------------------------------------------------------------------------------

/**
 * Equal texel density + shelf pack. Each island is scaled so its uv area is proportional to its 3D
 * area, then bounding boxes are shelf-packed (tallest first, rows left to right) into [0,1]^2 with
 * `margin` (in uv units) around every box; the common scale is the largest one that fits (bisection).
 * Mutates each island's splitUV and returns { scale, boxes }.
 * @param {{ splitUV: Float64Array, splitCount: number, area3D: number, areaUV: number }[]} islands
 * @param {{ margin?: number, rotate?: boolean }} [opts]
 */
export function packIslands(islands, opts = {}) {
	const g = opts.margin ?? 0.01;
	// LSCM's orientation is wherever the two pins put it: turn each island to its minimum-area
	// bounding box first (rotating calipers over the convex hull), then stand it upright
	if (opts.rotate !== false) for (const isl of islands) alignIsland(isl);
	const boxes = islands.map((isl) => {
		const k = isl.areaUV > 0 && isl.area3D > 0 ? Math.sqrt(isl.area3D / isl.areaUV) : 1;
		let uMin = Infinity, vMin = Infinity, uMax = -Infinity, vMax = -Infinity;
		const x = isl.splitUV;
		for (let j = 0; j < isl.splitCount; j++) {
			const u = x[2 * j] * k, v = x[2 * j + 1] * k;
			if (u < uMin) uMin = u;
			if (u > uMax) uMax = u;
			if (v < vMin) vMin = v;
			if (v > vMax) vMax = v;
		}
		if (!(uMax >= uMin)) (uMin = 0), (uMax = 0), (vMin = 0), (vMax = 0);
		return { k, uMin, vMin, w: Math.max(uMax - uMin, 1e-12), h: Math.max(vMax - vMin, 1e-12), x: 0, y: 0 };
	});
	const order = boxes.map((_, i) => i).sort((a, b) => boxes[b].h - boxes[a].h);
	const place = (/** @type {number} */ s, /** @type {boolean} */ commit) => {
		let cx = g, cy = g, shelfH = 0;
		for (const i of order) {
			const w = boxes[i].w * s, h = boxes[i].h * s;
			if (w > 1 - 2 * g) return false;
			if (cx + w > 1 - g && cx > g) {
				cy += shelfH + g;
				cx = g;
				shelfH = 0;
			}
			if (cy + h > 1 - g) return false;
			if (commit) {
				boxes[i].x = cx;
				boxes[i].y = cy;
			}
			cx += w + g;
			if (h > shelfH) shelfH = h;
		}
		return true;
	};
	let lo = 0;
	let hi = (1 - 2 * g) / Math.max(...boxes.map((b) => Math.max(b.w, b.h)));
	if (place(hi, false)) lo = hi;
	else
		for (let it = 0; it < 60; it++) {
			const mid = (lo + hi) / 2;
			if (place(mid, false)) lo = mid;
			else hi = mid;
		}
	place(lo, true);
	islands.forEach((isl, i) => {
		const b = boxes[i];
		const x = isl.splitUV;
		const m = b.k * lo;
		for (let j = 0; j < isl.splitCount; j++) {
			x[2 * j] = b.x + (x[2 * j] * b.k - b.uMin) * lo;
			x[2 * j + 1] = b.y + (x[2 * j + 1] * b.k - b.vMin) * lo;
		}
		isl.areaUV *= m * m;
	});
	return {
		scale: lo,
		boxes: boxes.map((b) => ({ u0: b.x, v0: b.y, u1: b.x + b.w * lo, v1: b.y + b.h * lo }))
	};
}

/** rotate an island's splitUV in place to its minimum-area bounding box, taller than wide */
/** @param {any} isl */
function alignIsland(isl) {
	const x = isl.splitUV;
	const n = isl.splitCount;
	if (n < 3) return;
	const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => x[2 * a] - x[2 * b] || x[2 * a + 1] - x[2 * b + 1]);
	const cross = (/** @type {number} */ o, /** @type {number} */ a, /** @type {number} */ b) => (x[2 * a] - x[2 * o]) * (x[2 * b + 1] - x[2 * o + 1]) - (x[2 * a + 1] - x[2 * o + 1]) * (x[2 * b] - x[2 * o]);
	const lower = [], upper = [];
	for (const i of idx) {
		while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], i) <= 0) lower.pop();
		lower.push(i);
	}
	for (let k = idx.length - 1; k >= 0; k--) {
		const i = idx[k];
		while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], i) <= 0) upper.pop();
		upper.push(i);
	}
	const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
	if (hull.length < 3) return;
	let best = Infinity, bestC = 1, bestS = 0;
	for (let k = 0; k < hull.length; k++) {
		const a = hull[k], b = hull[(k + 1) % hull.length];
		const dx = x[2 * b] - x[2 * a], dy = x[2 * b + 1] - x[2 * a + 1];
		const L = Math.hypot(dx, dy);
		if (!(L > 0)) continue;
		const c = dx / L, s = dy / L;
		let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
		for (const h of hull) {
			const u = c * x[2 * h] + s * x[2 * h + 1];
			const v = -s * x[2 * h] + c * x[2 * h + 1];
			if (u < u0) u0 = u;
			if (u > u1) u1 = u;
			if (v < v0) v0 = v;
			if (v > v1) v1 = v;
		}
		const area = (u1 - u0) * (v1 - v0);
		if (area < best * (1 - 1e-9)) {
			best = area;
			// stand it upright (height >= width) so the shelf packer gets tall-first rows
			if (u1 - u0 > v1 - v0) {
				bestC = -s;
				bestS = c;
			} else {
				bestC = c;
				bestS = s;
			}
		}
	}
	for (let j = 0; j < n; j++) {
		const u = x[2 * j], v = x[2 * j + 1];
		x[2 * j] = bestC * u + bestS * v;
		x[2 * j + 1] = -bestS * u + bestC * v;
	}
}

// ---- the whole thing ------------------------------------------------------------------------------

/** the kernel edges marked as seams @param {any} mesh @returns {Set<number>} */
export function seamSetOf(mesh) {
	const seams = new Set();
	const eTop = mesh.eTop ?? mesh.eMark.length;
	for (let e = 0; e < eTop; e++) if (mesh.eMark[e] & EDGE_SEAM) seams.add(e);
	return seams;
}

// ---- automatic seams (owner addition 5 Dec: meshes the AI creates get an unwrap) ------------------------------

/** the dihedral angle (degrees) across a manifold edge, 0 = flat @param {any} mesh @param {number} e */
function edgeAngle(mesh, e) {
	const c0 = mesh.eCorner[e];
	if (c0 === NONE) return 0;
	const c1 = mesh.cRadial[c0];
	if (c1 === NONE || mesh.cRadial[c1] !== NONE) return 0;
	const n0 = faceNormal3(mesh, mesh.cFace[c0]);
	const n1 = faceNormal3(mesh, mesh.cFace[c1]);
	const dot = Math.max(-1, Math.min(1, n0[0] * n1[0] + n0[1] * n1[1] + n0[2] * n1[2]));
	return (Math.acos(dot) * 180) / Math.PI;
}

/** Newell normal of a face @param {any} mesh @param {number} f */
function faceNormal3(mesh, f) {
	const P = mesh.vPos;
	const first = mesh.fFirst[f];
	const n = mesh.fLen[f];
	let x = 0, y = 0, z = 0;
	for (let i = 0; i < n; i++) {
		const a = mesh.cVert[first + i] * 3;
		const b = mesh.cVert[first + ((i + 1) % n)] * 3;
		x += (P[a + 1] - P[b + 1]) * (P[a + 2] + P[b + 2]);
		y += (P[a + 2] - P[b + 2]) * (P[a] + P[b]);
		z += (P[a] - P[b]) * (P[a + 1] + P[b + 1]);
	}
	const l = Math.hypot(x, y, z) || 1;
	return [x / l, y / l, z / l];
}

/**
 * Seams for a mesh nobody marked: every edge sharper than `angle` degrees, then each island that is still
 * not a flat piece (closed, a tube, a handle) is cut open along its cut graph: the island's edges that a
 * spanning tree of its faces does not cross, with dangling branches pruned (a closed piece keeps the longest
 * path, pole to pole). Returns the seam set; the mesh's own marks are not changed.
 * @param {any} mesh @param {{ angle?: number, only?: Uint8Array|null }} [opts]
 */
export function autoSeams(mesh, opts = {}) {
	const angle = opts.angle ?? 60;
	const seams = seamSetOf(mesh);
	for (const e of mesh.edgeIds()) if (!seams.has(e) && edgeAngle(mesh, e) > angle) seams.add(e);
	const found = findIslands(mesh, seams, opts.only ?? null);
	for (const isl of found.islands) if (!isl.disk) for (const e of cutGraph(mesh, isl.faces, seams)) seams.add(e);
	return seams;
}

/** the cut that opens one island into a disk @param {any} mesh @param {number[]} faces @param {Set<number>} seams @returns {number[]} */
function cutGraph(mesh, faces, seams) {
	const inSet = new Uint8Array(mesh.fTop);
	for (const f of faces) inSet[f] = 1;
	// spanning tree of the faces across joining edges (BFS): the edges it crosses stay uncut
	const crossed = new Set();
	const seen = new Uint8Array(mesh.fTop);
	const queue = [faces[0]];
	seen[faces[0]] = 1;
	for (let q = 0; q < queue.length; q++) {
		const f = queue[q];
		const first = mesh.fFirst[f];
		for (let c = first; c < first + mesh.fLen[f]; c++) {
			const other = joinPartner(mesh, c, seams, inSet, null);
			if (other === NONE) continue;
			const g = mesh.cFace[other];
			if (seen[g]) continue;
			seen[g] = 1;
			crossed.add(mesh.cEdge[c]);
			queue.push(g);
		}
	}
	// candidate cut: joining edges the tree does not cross; border = edges that already cut (open, seam)
	/** @type {Map<number, number[]>} vertex -> cut edges */
	const at = new Map();
	const border = new Set();
	const cut = new Set();
	for (const f of faces) {
		const first = mesh.fFirst[f];
		for (let c = first; c < first + mesh.fLen[f]; c++) {
			const e = mesh.cEdge[c];
			if (joinPartner(mesh, c, seams, inSet, null) === NONE) {
				border.add(mesh.eVert[e * 2]);
				border.add(mesh.eVert[e * 2 + 1]);
			} else if (!crossed.has(e)) cut.add(e);
		}
	}
	for (const e of cut)
		for (const v of [mesh.eVert[e * 2], mesh.eVert[e * 2 + 1]]) {
			if (!at.has(v)) at.set(v, []);
			/** @type {number[]} */ (at.get(v)).push(e);
		}
	const closed = border.size === 0;
	// prune dangling branches: a vertex with one cut edge that is not on a border
	const degree = (/** @type {number} */ v) => (at.get(v) ?? []).filter((e) => cut.has(e)).length;
	/** @type {number[]} */
	let stack = [...at.keys()].filter((v) => degree(v) === 1 && !border.has(v));
	const keep = new Set();
	if (closed && cut.size) {
		// a closed piece: keep the tree's longest path (its two far ends never prune)
		const far = (/** @type {number} */ from) => {
			const dist = new Map([[from, 0]]);
			const list = [from];
			let last = from;
			for (let q = 0; q < list.length; q++)
				for (const e of at.get(list[q]) ?? []) {
					const w = mesh.eVert[e * 2] === list[q] ? mesh.eVert[e * 2 + 1] : mesh.eVert[e * 2];
					if (dist.has(w)) continue;
					dist.set(w, /** @type {number} */ (dist.get(list[q])) + 1);
					list.push(w);
					last = w;
				}
			return last;
		};
		const a = far(/** @type {number} */ (at.keys().next().value));
		keep.add(a);
		keep.add(far(a));
		stack = stack.filter((v) => !keep.has(v));
	}
	while (stack.length) {
		const v = /** @type {number} */ (stack.pop());
		const live = (at.get(v) ?? []).filter((e) => cut.has(e));
		if (live.length !== 1) continue;
		const e = live[0];
		cut.delete(e);
		const w = mesh.eVert[e * 2] === v ? mesh.eVert[e * 2 + 1] : mesh.eVert[e * 2];
		if (!border.has(w) && !keep.has(w) && degree(w) === 1) stack.push(w);
	}
	return [...cut];
}

/** islands above this many triangles are refused with words (DESIGN 6.3: ~35k on the Mac, a third on a phone) */
export const SEAM_UNWRAP_MAX_ISLAND = 30000;

/**
 * Find islands, LSCM the disks, pack, write the 'uv' corner attribute of the faces it solved. A closed
 * island, a tube or an island above `maxIslandTriangles` is reported and left untouched.
 * @param {any} mesh
 * @param {{ seams?: Set<number>, only?: Uint8Array|null, margin?: number, tol?: number, maxIterations?: number,
 *   maxIslandTriangles?: number, fit?: number[]|null, onProgress?: (done: number, total: number) => void }} [opts]
 *   `fit` = [uMin, vMin, uMax, vMax]: scale the packed result into that box (a scoped unwrap keeps its place)
 */
export function unwrap(mesh, opts = {}) {
	const seams = opts.seams ?? seamSetOf(mesh);
	const only = opts.only ?? null;
	const found = findIslands(mesh, seams, only);
	/** @type {any[]} */
	const problems = [...found.problems];
	const max = opts.maxIslandTriangles ?? SEAM_UNWRAP_MAX_ISLAND;
	/** @type {any[]} */
	const results = [];
	/** @type {number[]} */
	const solvedIndex = [];
	const total = found.islands.length;
	found.islands.forEach((isl, i) => {
		if (!isl.disk) return;
		let tris = 0;
		for (const f of isl.faces) {
			mesh.ensureTriangulation(f);
			tris += mesh.fTriLen[f];
		}
		if (tris > max) {
			problems.push({ kind: 'tooBig', island: i, triangles: tris, message: `island ${i + 1} has ${tris} triangles, over ${max}: mark seams to split it, or use Smart unwrap` });
			return;
		}
		const res = unwrapIsland(mesh, isl.faces, seams, opts);
		if (res.stats.fallback) problems.push({ kind: 'solverFallback', island: i, message: `island ${i + 1} could not be flattened cleanly: it got a flat projection` });
		if (res.stats.flipped > 0) problems.push({ kind: 'flipped', island: i, count: res.stats.flipped, message: `island ${i + 1} has ${res.stats.flipped} folded triangle(s): a seam in a better place fixes it` });
		results.push(res);
		solvedIndex.push(i);
		opts.onProgress?.(i + 1, total);
	});
	const packed = results.length ? packIslands(results, { margin: opts.margin ?? 0.01 }) : { scale: 0, boxes: [] };
	const fit = opts.fit;
	let fu = 0, fv = 0, fs = 1;
	if (fit && fit[2] > fit[0] && fit[3] > fit[1]) {
		fs = Math.min(fit[2] - fit[0], fit[3] - fit[1]);
		fu = fit[0];
		fv = fit[1];
	}
	const attr = mesh.attrs.uv && mesh.attrs.uv.size === 2 ? mesh.attrs.uv : mesh.addCornerAttribute('uv', 2);
	if (attr.data.length < mesh.cTop * 2) {
		const grown = new Float32Array(mesh.cTop * 2);
		grown.set(attr.data);
		attr.data = grown;
	}
	const solvedFace = new Uint8Array(mesh.fTop);
	for (const res of results) {
		for (const f of res.faces) {
			solvedFace[f] = 1;
			const first = mesh.fFirst[f];
			for (let c = first; c < first + mesh.fLen[f]; c++) {
				const j = res.cornerSplit[c];
				attr.data[c * 2] = fu + res.splitUV[2 * j] * fs;
				attr.data[c * 2 + 1] = fv + res.splitUV[2 * j + 1] * fs;
			}
		}
	}
	const islands = found.islands.map((isl, i) => {
		const k = solvedIndex.indexOf(i);
		const st = k >= 0 ? results[k].stats : null;
		return {
			island: i + 1,
			faces: isl.faceCount,
			shape: isl.disk ? 'flat piece' : problems.find((p) => p.island === i && p.kind === 'notDisk')?.shape ?? 'not flat',
			unwrapped: k >= 0,
			...(st ? { triangles: st.triangles, flipped: st.flipped, worstAngle: Math.round(st.maxAngleDistortion * 100) / 100, meanAngle: Math.round(st.meanAngleDistortion * 100) / 100 } : {})
		};
	});
	return { islands, problems, solved: results.length, islandOfFace: found.islandOfFace, solvedFace };
}

/**
 * The whole job on plain import arrays (what the Worker receives): build the kernel with the editor's weld
 * (its K9 marks come in through `arrays.edges`), unwrap, and answer per SOURCE triangle corner. `uv` holds
 * [u, v] for each of the 3 corners of every source triangle the unwrap wrote, NaN for the rest (left as they
 * were). `onlyTris` = source triangle indices in scope (null = all).
 * @param {import('./arrays.js').MeshArrays} arrays @param {any} weld
 * `auto` = seams of its own first (autoSeams: sharp edges, then cut what is still closed), for a mesh nobody marked.
 * @param {{ onlyTris?: ArrayLike<number>|null, margin?: number, fit?: number[]|null, maxIslandTriangles?: number, auto?: boolean,
 *   onProgress?: (done: number, total: number) => void }} [opts]
 */
export function seamUnwrapArrays(arrays, weld, opts = {}) {
	const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
	const { mesh } = fromArrays(arrays, { weld });
	const positions = arrays.positions;
	const index = arrays.index ?? null;
	const triCount = Math.floor((index ? index.length : positions.length / 3) / 3);
	// source triangle -> kernel face (the import keeps each source triangle's order key = its index)
	const faceOfTri = new Int32Array(triCount).fill(NONE);
	const kernelTri = new Int32Array(triCount).fill(NONE);
	for (const f of mesh.faceIds({ degenerate: true })) {
		mesh.ensureTriangulation(f);
		const first = mesh.fTriFirst[f];
		for (let t = 0; t < mesh.fTriLen[f]; t++) {
			const o = mesh.tOrder[first + t];
			if (o >= 0 && o < triCount && o === Math.floor(o)) {
				faceOfTri[o] = f;
				kernelTri[o] = first + t;
			}
		}
	}
	/** @type {Uint8Array|null} */
	let only = null;
	if (opts.onlyTris) {
		only = new Uint8Array(mesh.fTop);
		for (let i = 0; i < opts.onlyTris.length; i++) {
			const f = faceOfTri[opts.onlyTris[i]];
			if (f >= 0) only[f] = 1;
		}
	}
	const seams = opts.auto ? autoSeams(mesh, { only }) : undefined;
	const report = unwrap(mesh, { seams, only, margin: opts.margin, fit: opts.fit, maxIslandTriangles: opts.maxIslandTriangles, onProgress: opts.onProgress });
	const uv = new Float32Array(triCount * 6).fill(NaN);
	const data = mesh.attrs.uv.data;
	const srcAt = (/** @type {number} */ k) => (index ? index[k] : k) * 3;
	for (let t = 0; t < triCount; t++) {
		const f = faceOfTri[t];
		if (f < 0 || !report.solvedFace[f]) continue;
		const kt = kernelTri[t];
		const first = mesh.fFirst[f];
		// each source corner takes the kernel corner of its triangle at the nearest position
		for (let k = 0; k < 3; k++) {
			const s = srcAt(t * 3 + k);
			let best = -1;
			let bestD = Infinity;
			for (let m = 0; m < 3; m++) {
				const c = first + mesh.tLocal[kt * 3 + m];
				const v = mesh.cVert[c] * 3;
				const dx = mesh.vPos[v] - positions[s], dy = mesh.vPos[v + 1] - positions[s + 1], dz = mesh.vPos[v + 2] - positions[s + 2];
				const d = dx * dx + dy * dy + dz * dz + (m === k ? 0 : 1e-12);
				if (d < bestD) (bestD = d), (best = c);
			}
			uv[(t * 3 + k) * 2] = data[best * 2];
			uv[(t * 3 + k) * 2 + 1] = data[best * 2 + 1];
		}
	}
	const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;
	return { uv, islands: report.islands, problems: report.problems.map((p) => p.message), solved: report.solved, ms: Math.round(ms) };
}
