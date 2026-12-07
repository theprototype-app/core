// Roadmap 99 K1: plain arrays <-> kernel. The lossless core of every adapter (no three.js here:
// a Worker can import this file as it is).
//
// IMPORT welds corners into vertices (exact numeric equality by default, so nothing moves), turns
// each stored face of the partition into one n-gon when it is a clean disk, and keeps every source
// triangle as that face's triangulation with its source index as the ORDER key. OUTPUT walks the
// faces and re-emits those triangles in that order. So geometry -> kernel -> geometry returns the
// same triangles, in the same order, with the same corner values — the round-trip contract the
// scene tests hold every mesh to.

import { MeshKernel, NONE, EDGE_SEAM, EDGE_SHARP } from './kernel.js';
import { SpatialHash } from './spatialHash.js';

/**
 * @typedef {{ array: ArrayLike<number>, itemSize: number }} PlainAttribute
 * @typedef {{ start: number, count: number, materialIndex?: number }} Group
 * @typedef {{
 *   positions: ArrayLike<number>,
 *   index?: ArrayLike<number>|null,
 *   attributes?: Record<string, PlainAttribute>,
 *   groups?: Group[]|null,
 *   faces?: number[][]|null,
 *   cornerVertex?: ArrayLike<number>|null,
 *   triFace?: ArrayLike<number>|null,
 *   cornerLocal?: ArrayLike<number>|null,
 *   edges?: EdgeChannel|null,
 *   loose?: LooseChannel|null
 * }} MeshArrays
 * @typedef {{ positions: ArrayLike<number>, vertex?: ArrayLike<number>|null, edges?: ArrayLike<number>|null }} LooseChannel K11:
 *   what has no triangle. `positions` = one point per vertex that is isolated or ends a wire edge, `vertex` = its
 *   vertex ID (the ID channel), `edges` = the wire edges as point-index pairs.
 * @typedef {{ at: ArrayLike<number>, val: ArrayLike<number> }} EdgeChannel K9: one entry per marked edge. `at[i]` is
 *   an output corner c: the triangle side from c to the next corner of its triangle. `val[i]` = crease (bits 0-7,
 *   0..255) | seam (bit 8) | sharp (bit 9).
 * @typedef {{ weld?: number|false|{ key: number } }} ImportOptions `{ key: s }` welds by the editor's position KEY
 *   (`Math.round(x * s)` per axis, faceEdit's keyOf at s = 1e4): exactly the vertices the soup operators treat as one
 * @typedef {{ triangles: number, faces: number, ngons: number, degenerate: number, fallbackFaces: number, partition: 'used'|'absent'|'invalid'|'ids', vertices: number }} ImportReport
 */

const f64 = new Float64Array(1);
const u32 = new Uint32Array(f64.buffer);
/** @param {number} x */
function bitsHash(x) {
	f64[0] = x + 0; // -0 -> 0: numerically equal, one key
	return Math.imul(u32[0] ^ Math.imul(u32[1], 0x9e3779b1), 0x85ebca6b);
}

/**
 * Exact weld: source vertex -> the first source vertex with the SAME position (numeric equality,
 * so -0 meets 0). Open addressing on the float bits.
 * @param {ArrayLike<number>} p @param {number} n @returns {Int32Array}
 */
function exactWeld(p, n) {
	let size = 1;
	while (size < n * 2) size <<= 1;
	const mask = size - 1;
	const table = new Int32Array(size).fill(-1);
	const rep = new Int32Array(n);
	for (let i = 0; i < n; i++) {
		const x = p[i * 3];
		const y = p[i * 3 + 1];
		const z = p[i * 3 + 2];
		let h = (bitsHash(x) ^ Math.imul(bitsHash(y), 0x27d4eb2f) ^ Math.imul(bitsHash(z), 0x165667b1)) & mask;
		for (;;) {
			const j = table[h];
			if (j < 0) {
				table[h] = i;
				rep[i] = i;
				break;
			}
			if (p[j * 3] === x && p[j * 3 + 1] === y && p[j * 3 + 2] === z) {
				rep[i] = j;
				break;
			}
			h = (h + 1) & mask;
		}
	}
	return rep;
}


/**
 * Is `faces` a partition of `triCount` triangles (each exactly once)? Mirrors meshTopology's
 * facesValidFor without importing it (this file stays dependency-free for Workers).
 * @param {any} faces @param {number} triCount
 */
function isPartition(faces, triCount) {
	if (!Array.isArray(faces) || !faces.length) return false;
	const seen = new Uint8Array(triCount);
	let total = 0;
	for (const face of faces) {
		if (!Array.isArray(face) || !face.length) return false;
		for (const t of face) {
			if (!Number.isInteger(t) || t < 0 || t >= triCount || seen[t]) return false;
			seen[t] = 1;
			total++;
		}
	}
	return total === triCount;
}

/**
 * The boundary loop of a set of triangles when they form one clean disk with no interior vertex
 * (the only shape an n-gon can stand for), else null.
 * @param {Int32Array} vt vertex per corner @param {number[]} tris
 * @returns {number[]|null}
 */
function diskLoop(vt, tris) {
	/** @type {Map<number, number>} directed edge key -> count */
	const directed = new Map();
	const K = 67108864; // 2^26, the kernel's vertex ID width
	for (const t of tris) {
		for (let k = 0; k < 3; k++) {
			const a = vt[t * 3 + k];
			const b = vt[t * 3 + ((k + 1) % 3)];
			if (a === b) return null;
			const key = a * K + b;
			if (directed.has(key)) return null; // two triangles walk one side the same way
			directed.set(key, 1);
		}
	}
	/** @type {Map<number, number>} vertex -> next on the boundary */
	const next = new Map();
	for (const key of directed.keys()) {
		const a = Math.floor(key / K);
		const b = key - a * K;
		if (directed.has(b * K + a)) continue; // interior edge
		if (next.has(a)) return null; // the boundary touches itself
		next.set(a, b);
	}
	if (next.size < 3) return null;
	const start = /** @type {number} */ (next.keys().next().value);
	/** @type {number[]} */
	const loop = [];
	let v = start;
	for (let guard = 0; guard <= next.size; guard++) {
		loop.push(v);
		const n = next.get(v);
		if (n === undefined) return null;
		v = n;
		if (v === start) break;
	}
	if (v !== start || loop.length !== next.size) return null; // two loops (a hole) or an open walk
	if (tris.length !== loop.length - 2) return null; // an interior vertex, or a folded disk
	return loop;
}

/**
 * Build a kernel from plain arrays.
 * @param {MeshArrays} src @param {ImportOptions} [options]
 * @returns {{ mesh: MeshKernel, report: ImportReport }}
 */
export function fromArrays(src, options = {}) {
	const positions = src.positions;
	const index = src.index ?? null;
	const srcCount = Math.floor(positions.length / 3);
	const triCount = Math.floor((index ? index.length : srcCount) / 3);
	const cornerCount = triCount * 3;
	/** source vertex of each corner */
	const sc = new Int32Array(cornerCount);
	for (let c = 0; c < cornerCount; c++) sc[c] = index ? index[c] : c;

	const attrs = Object.entries(src.attributes ?? {}).filter(([name]) => name !== 'position');
	/** @type {Record<string, number>} */
	const sizes = {};
	for (const [name, attr] of attrs) sizes[name] = attr.itemSize;
	const mesh = new MeshKernel({
		vertices: Math.max(srcCount, 1),
		faces: Math.max(triCount, 1),
		corners: Math.max(cornerCount, 3),
		attributes: sizes
	});

	// ---- vertices -----------------------------------------------------------------------------
	const vt = new Int32Array(cornerCount); // kernel vertex per corner
	// K11: points with no triangle (isolated vertices, wire-edge ends), kernel vertex per point
	const loose = src.loose && src.loose.positions ? src.loose : null;
	const looseCount = loose ? Math.floor(loose.positions.length / 3) : 0;
	const pv = new Int32Array(looseCount).fill(NONE);
	if (src.cornerVertex) {
		// IDs supplied (a kernel's own output coming back): no welding, the IDs ARE the topology
		const ids = src.cornerVertex;
		const lids = loose?.vertex && loose.vertex.length >= looseCount ? loose.vertex : null;
		let max = -1;
		for (let c = 0; c < cornerCount; c++) if (ids[c] > max) max = ids[c];
		if (lids) for (let i = 0; i < looseCount; i++) if (lids[i] > max) max = lids[i];
		mesh._ensureVerts(max + 1);
		mesh.vTop = max + 1;
		for (let c = 0; c < cornerCount; c++) {
			const v = ids[c];
			vt[c] = v;
			if (mesh.vFlag[v]) continue;
			const s = sc[c];
			mesh.vPos[v * 3] = positions[s * 3];
			mesh.vPos[v * 3 + 1] = positions[s * 3 + 1];
			mesh.vPos[v * 3 + 2] = positions[s * 3 + 2];
			mesh.vFlag[v] = 1;
			mesh.numVerts++;
		}
		// without their IDs the points cannot be placed among the sender's vertices: left out
		if (lids && loose)
			for (let i = 0; i < looseCount; i++) {
				const v = lids[i];
				if (!(v >= 0)) continue;
				pv[i] = v;
				if (mesh.vFlag[v]) continue;
				mesh.vPos[v * 3] = loose.positions[i * 3];
				mesh.vPos[v * 3 + 1] = loose.positions[i * 3 + 1];
				mesh.vPos[v * 3 + 2] = loose.positions[i * 3 + 2];
				mesh.vFlag[v] = 1;
				mesh.numVerts++;
			}
	} else if (loose) {
		// K11: the loose points weld with the corners (appended after them, so a corner keeps its vertex)
		const all = new Float64Array((srcCount + looseCount) * 3);
		for (let i = 0; i < srcCount * 3; i++) all[i] = positions[i];
		for (let i = 0; i < looseCount * 3; i++) all[srcCount * 3 + i] = loose.positions[i];
		const n = srcCount + looseCount;
		const weld = options.weld ?? 0;
		/** @type {Int32Array|null} */
		let rep = null;
		if (weld === 0) rep = exactWeld(all, n);
		else if (typeof weld === 'number' && weld > 0) rep = epsilonWeld(all, n, weld);
		else if (weld && typeof weld === 'object' && weld.key > 0) rep = keyWeld(all, n, weld.key);
		const kernelOf = new Int32Array(n).fill(NONE);
		/** @param {number} s0 */
		const vertexOf = (s0) => {
			const s = rep ? rep[s0] : s0;
			let v = kernelOf[s];
			if (v === NONE) {
				v = mesh.addVertex(all[s * 3], all[s * 3 + 1], all[s * 3 + 2]);
				kernelOf[s] = v;
			}
			return v;
		};
		for (let c = 0; c < cornerCount; c++) vt[c] = vertexOf(sc[c]);
		for (let i = 0; i < looseCount; i++) pv[i] = vertexOf(srcCount + i);
	} else {
		const weld = options.weld ?? 0;
		/** @type {Int32Array|null} */
		let rep = null;
		if (weld === 0) rep = exactWeld(positions, srcCount);
		else if (typeof weld === 'number' && weld > 0) rep = epsilonWeld(positions, srcCount, weld);
		else if (weld && typeof weld === 'object' && weld.key > 0) rep = keyWeld(positions, srcCount, weld.key);
		const kernelOf = new Int32Array(srcCount).fill(NONE);
		for (let c = 0; c < cornerCount; c++) {
			// weld:false on a soup still shares a vertex between corners naming one source index
			const s = rep ? rep[sc[c]] : sc[c];
			let v = kernelOf[s];
			if (v === NONE) {
				v = mesh.addVertex(positions[s * 3], positions[s * 3 + 1], positions[s * 3 + 2]);
				kernelOf[s] = v;
			}
			vt[c] = v;
		}
	}

	// ---- materials ----------------------------------------------------------------------------
	const groups = src.groups ?? null;
	const mat = new Int32Array(triCount);
	/** K12: triangle -> the other slots that also draw it (overlapping groups); null when none overlap
	 * @type {Map<number, number[]>|null} */
	let over = null;
	if (groups && groups.length) {
		// three draws only what a group covers: an uncovered triangle keeps slot -1 (not drawn)
		mat.fill(-1);
		const hit = groups.length > 1 ? new Uint8Array(triCount) : null;
		let overlap = false;
		for (const g of groups) {
			const start = Math.max(g.start | 0, 0);
			const end = Math.min(start + (g.count | 0), cornerCount);
			for (let c = start; c < end; c++)
				if (c % 3 === 0) {
					mat[c / 3] = g.materialIndex || 0;
					if (hit) {
						if (hit[c / 3]) overlap = true;
						hit[c / 3] = 1;
					}
				}
		}
		if (overlap) {
			// the LAST group's slot stays the face's slot (as before); the others draw it too
			over = new Map();
			for (const g of groups) {
				const start = Math.max(g.start | 0, 0);
				const end = Math.min(start + (g.count | 0), cornerCount);
				const slot = g.materialIndex || 0;
				for (let c = start; c < end; c++) {
					if (c % 3 !== 0 || mat[c / 3] === slot) continue;
					let list = over.get(c / 3);
					if (!list) over.set(c / 3, (list = []));
					if (!list.includes(slot)) list.push(slot);
				}
			}
		}
		mesh.hasMaterials = 1;
	}
	/** @param {number} t */
	const overKey = (t) => (over ? (over.get(t)?.join(',') ?? '') : '');

	// ---- faces ----------------------------------------------------------------------------------
	/** @type {ImportReport} */
	const report = {
		triangles: triCount,
		faces: 0,
		ngons: 0,
		degenerate: 0,
		fallbackFaces: 0,
		partition: 'absent',
		vertices: 0
	};
	const attrData = attrs.map(([name, attr]) => ({
		src: attr.array,
		size: attr.itemSize,
		dst: mesh.attrs[name]
	}));
	const verts3 = new Int32Array(3);
	const TRI = new Int32Array([0, 1, 2]);
	const order1 = new Float64Array(1);
	/** @param {number} t @param {number} [id] */
	const addTriangle = (t, id) => {
		const f = mesh._claimFace(id);
		mesh.fMat[f] = mat[t];
		verts3[0] = vt[t * 3];
		verts3[1] = vt[t * 3 + 1];
		verts3[2] = vt[t * 3 + 2];
		mesh._attachFace(f, verts3, null);
		const base = mesh.fFirst[f];
		for (const { src: a, size, dst } of attrData) {
			const d = dst.data;
			for (let k = 0; k < 3; k++) {
				const s = sc[t * 3 + k];
				for (let j = 0; j < size; j++) d[(base + k) * size + j] = a[s * size + j];
			}
		}
		order1[0] = t;
		mesh.setTriangulation(f, TRI, order1);
		if (over && over.has(t)) mesh.setFaceOverlay(f, /** @type {number[]} */ (over.get(t)));
		return f;
	};
	const cl = src.cornerLocal && src.cornerLocal.length >= cornerCount ? src.cornerLocal : null;
	/**
	 * K2: a face rebuilt from the sender's own corner indices (`cornerLocal`): exact, so a face that
	 * visits a vertex twice (a pinch) or repeats one (a degenerate face kept for output) comes back
	 * as the one face it was. NONE when the channel does not describe one clean face.
	 * @param {number[]} tris @param {number} [id]
	 */
	const addLocal = (tris, id) => {
		if (!cl) return NONE;
		const n = tris.length + 2;
		const m = mat[tris[0]];
		const ok0 = overKey(tris[0]);
		for (const t of tris) if (mat[t] !== m || overKey(t) !== ok0) return NONE;
		const loop = new Int32Array(n).fill(NONE);
		const firstCorner = new Int32Array(n).fill(-1);
		for (const t of tris)
			for (let k = 0; k < 3; k++) {
				const c = t * 3 + k;
				const l = cl[c];
				if (!Number.isInteger(l) || l < 0 || l >= n) return NONE;
				if (firstCorner[l] < 0) {
					firstCorner[l] = c;
					loop[l] = vt[c];
					continue;
				}
				if (loop[l] !== vt[c]) return NONE;
				const s0 = sc[firstCorner[l]];
				const s1 = sc[c];
				for (const { src: a, size } of attrData)
					for (let j = 0; j < size; j++) if (a[s0 * size + j] !== a[s1 * size + j]) return NONE;
			}
		for (let l = 0; l < n; l++) if (firstCorner[l] < 0) return NONE;
		const f = mesh._claimFace(id);
		mesh.fMat[f] = m;
		mesh._attachFace(f, loop, null);
		const base = mesh.fFirst[f];
		for (const { src: a, size, dst } of attrData)
			for (let l = 0; l < n; l++) {
				const s = sc[firstCorner[l]];
				for (let j = 0; j < size; j++) dst.data[(base + l) * size + j] = a[s * size + j];
			}
		const local = new Int32Array(tris.length * 3);
		const orders = new Float64Array(tris.length);
		tris.forEach((t, i) => {
			for (let k = 0; k < 3; k++) local[i * 3 + k] = cl[t * 3 + k];
			orders[i] = t;
		});
		mesh.setTriangulation(f, local, orders);
		if (over && over.has(tris[0])) mesh.setFaceOverlay(f, /** @type {number[]} */ (over.get(tris[0])));
		if (tris.length > 1) report.ngons++;
		return f;
	};
	/** K2: with supplied IDs, the extra triangles of a face that fell back wait until every ID is
	 * claimed, so one cannot take a later face's ID. @type {number[]|null} */
	let deferred = null;
	/** @param {number[]} tris @param {number} [id] */
	const addGroup = (tris, id) => {
		const exact = addLocal(tris, id);
		if (exact !== NONE) return exact;
		if (tris.length === 1) return addTriangle(tris[0], id);
		const m = mat[tris[0]];
		const ok0 = overKey(tris[0]);
		const loop = tris.every((t) => mat[t] === m && overKey(t) === ok0) ? diskLoop(vt, tris) : null;
		/** corner of each loop vertex, attributes checked equal across the group */
		let ok = loop !== null;
		/** @type {Map<number, number>} */
		const localOf = new Map();
		/** @type {number[]} */
		const firstCorner = [];
		if (ok && loop) {
			loop.forEach((v, i) => localOf.set(v, i));
			for (const t of tris)
				for (let k = 0; k < 3 && ok; k++) {
					const c = t * 3 + k;
					const i = /** @type {number} */ (localOf.get(vt[c]));
					if (firstCorner[i] === undefined) {
						firstCorner[i] = c;
						continue;
					}
					const s0 = sc[firstCorner[i]];
					const s1 = sc[c];
					for (const { src: a, size } of attrData)
						for (let j = 0; j < size; j++)
							if (a[s0 * size + j] !== a[s1 * size + j]) {
								ok = false; // a seam inside the face: an n-gon corner has one value
								break;
							}
				}
		}
		if (!ok || !loop) {
			report.fallbackFaces++;
			const first = addTriangle(tris[0], id);
			for (let i = 1; i < tris.length; i++) {
				if (deferred) deferred.push(tris[i]);
				else addTriangle(tris[i]);
			}
			return first;
		}
		const f = mesh._claimFace(id);
		mesh.fMat[f] = m;
		mesh._attachFace(f, loop, null);
		const base = mesh.fFirst[f];
		for (const { src: a, size, dst } of attrData)
			for (let i = 0; i < loop.length; i++) {
				const s = sc[firstCorner[i]];
				for (let j = 0; j < size; j++) dst.data[(base + i) * size + j] = a[s * size + j];
			}
		const local = new Int32Array(tris.length * 3);
		const orders = new Float64Array(tris.length);
		tris.forEach((t, n) => {
			for (let k = 0; k < 3; k++) local[n * 3 + k] = /** @type {number} */ (localOf.get(vt[t * 3 + k]));
			orders[n] = t;
		});
		mesh.setTriangulation(f, local, orders);
		if (over && over.has(tris[0])) mesh.setFaceOverlay(f, /** @type {number[]} */ (over.get(tris[0])));
		report.ngons++;
		return f;
	};

	if (src.triFace) {
		report.partition = 'ids';
		/** @type {Map<number, number[]>} */
		const byFace = new Map();
		for (let t = 0; t < triCount; t++) {
			const id = src.triFace[t];
			let list = byFace.get(id);
			if (!list) byFace.set(id, (list = []));
			list.push(t);
		}
		// claim the supplied IDs first so a fallback triangle cannot take one
		const ids = [...byFace.keys()].sort((a, b) => a - b);
		mesh._ensureFaces((ids[ids.length - 1] ?? 0) + 1);
		deferred = [];
		for (const id of ids) addGroup(/** @type {number[]} */ (byFace.get(id)), id);
		const rest = deferred;
		deferred = null;
		for (const t of rest) addTriangle(t);
	} else if (src.faces && isPartition(src.faces, triCount)) {
		report.partition = 'used';
		for (const face of src.faces) addGroup(face);
	} else {
		if (src.faces) report.partition = 'invalid';
		for (let t = 0; t < triCount; t++) addTriangle(t);
	}
	mesh.nextOrder = Math.max(mesh.nextOrder, triCount);
	// K11: wire edges (point-index pairs)
	if (loose?.edges)
		for (let i = 0; i + 1 < loose.edges.length; i += 2) {
			const a = loose.edges[i];
			const b = loose.edges[i + 1];
			if (!(a >= 0 && a < looseCount && b >= 0 && b < looseCount)) continue;
			const va = pv[a];
			const vb = pv[b];
			if (va !== NONE && vb !== NONE && va !== vb) mesh.addEdge(va, vb);
		}
	if (src.edges) applyEdgeChannel(mesh, src.edges, vt, cornerCount);
	mesh.trim(); // the import sized every table for the worst case (a soup: one vertex per corner)
	report.faces = mesh.numFaces - mesh.numDegenerate;
	report.degenerate = mesh.numDegenerate;
	report.vertices = mesh.numVerts;
	return { mesh, report };
}

/**
 * Key weld: source vertex -> the first source vertex with the same rounded key (Math.round(x * s)
 * per axis — faceEdit's keyOf at s = 1e4, so the topology is the one every soup operator saw). The
 * first vertex of a key keeps its position. Open addressing on the integer keys.
 * @param {ArrayLike<number>} p @param {number} n @param {number} s @returns {Int32Array}
 */
function keyWeld(p, n, s) {
	let size = 1;
	while (size < n * 2) size <<= 1;
	const mask = size - 1;
	const table = new Int32Array(size).fill(-1);
	const keys = new Float64Array(n * 3);
	const rep = new Int32Array(n);
	for (let i = 0; i < n; i++) {
		// + 0: Math.round(-0.4) is -0, which must meet 0 (the string key prints both as "0")
		const x = (keys[i * 3] = Math.round(p[i * 3] * s) + 0);
		const y = (keys[i * 3 + 1] = Math.round(p[i * 3 + 1] * s) + 0);
		const z = (keys[i * 3 + 2] = Math.round(p[i * 3 + 2] * s) + 0);
		let h = (bitsHash(x) ^ Math.imul(bitsHash(y), 0x27d4eb2f) ^ Math.imul(bitsHash(z), 0x165667b1)) & mask;
		for (;;) {
			const j = table[h];
			if (j < 0) {
				table[h] = i;
				rep[i] = i;
				break;
			}
			if (keys[j * 3] === x && keys[j * 3 + 1] === y && keys[j * 3 + 2] === z) {
				rep[i] = j;
				break;
			}
			h = (h + 1) & mask;
		}
	}
	return rep;
}

/**
 * Epsilon weld over source vertices through the spatial hash (neighbour cells included, so a pair
 * across a cell wall merges); union-find to the LOWEST index, whose position wins.
 * @param {ArrayLike<number>} p @param {number} n @param {number} eps @returns {Int32Array}
 */
function epsilonWeld(p, n, eps) {
	return new SpatialHash(p, { cellSize: eps * 2, count: n }).clusters(eps);
}

/**
 * @typedef {{
 *   positions: Float32Array,
 *   attributes: Record<string, { array: Float32Array, itemSize: number }>,
 *   groups: Group[]|null,
 *   material: Int32Array,
 *   triFace: Int32Array,
 *   cornerVertex: Int32Array,
 *   cornerLocal: Int32Array,
 *   faces: number[][],
 *   edges: { at: Uint32Array, val: Uint16Array }|null,
 *   loose: { positions: Float32Array, vertex: Int32Array, edges: Int32Array }|null
 * }} OutputArrays
 */

/**
 * Triangulate for output: a non-indexed triangle list (the form the editor commits today), with
 * per-corner attributes, material groups (runs of one slot in output order; slot -1 is left out),
 * and the ID channels a receiver needs to rebuild the same topology: `cornerVertex` (vertex ID
 * per output corner), `triFace` (face ID per output triangle) and `faces` (output triangle
 * indices per face, the `__topo` partition). K2: `cornerLocal` (the corner's index in its face) lets
 * a receiver rebuild a face that visits a vertex twice. K11: `loose` carries what has no triangle
 * (isolated vertices, wire edges), null when there is none. K12: a face drawn by overlapping groups
 * adds a group per extra slot after the ordinary ones.
 * @param {MeshKernel} mesh @returns {OutputArrays}
 */
export function toArrays(mesh) {
	const faceList = mesh.faceIds({ degenerate: true });
	let total = 0;
	for (const f of faceList) {
		mesh.ensureTriangulation(f);
		total += mesh.fTriLen[f];
	}
	// triangle records in face order, then sorted by order key when the faces interleave
	const recF = new Int32Array(total);
	const recT = new Int32Array(total);
	let at = 0;
	let sorted = true;
	let last = -Infinity;
	for (const f of faceList) {
		const first = mesh.fTriFirst[f];
		for (let t = 0; t < mesh.fTriLen[f]; t++) {
			recF[at] = f;
			recT[at] = first + t;
			const o = mesh.tOrder[first + t];
			if (o < last) sorted = false;
			last = o;
			at++;
		}
	}
	let perm = null;
	if (!sorted) {
		const p = Array.from({ length: total }, (_, i) => i);
		p.sort((a, b) => mesh.tOrder[recT[a]] - mesh.tOrder[recT[b]] || a - b);
		perm = Int32Array.from(p);
	}
	const positions = new Float32Array(total * 9);
	const cornerVertex = new Int32Array(total * 3);
	const cornerLocal = new Int32Array(total * 3);
	const triFace = new Int32Array(total);
	const material = new Int32Array(total);
	/** @type {Record<string, { array: Float32Array, itemSize: number }>} */
	const attributes = {};
	const names = mesh.attributeNames();
	for (const name of names) attributes[name] = { array: new Float32Array(total * 3 * mesh.attrs[name].size), itemSize: mesh.attrs[name].size };
	/** @type {Map<number, number[]>} */
	const facesOf = new Map();
	for (let i = 0; i < total; i++) {
		const r = perm ? perm[i] : i;
		const f = recF[r];
		const tr = recT[r];
		const base = mesh.fFirst[f];
		triFace[i] = f;
		material[i] = mesh.fMat[f];
		let list = facesOf.get(f);
		if (!list) facesOf.set(f, (list = []));
		list.push(i);
		for (let k = 0; k < 3; k++) {
			const c = base + mesh.tLocal[tr * 3 + k];
			const v = mesh.cVert[c];
			cornerVertex[i * 3 + k] = v;
			cornerLocal[i * 3 + k] = mesh.tLocal[tr * 3 + k];
			positions[i * 9 + k * 3] = mesh.vPos[v * 3];
			positions[i * 9 + k * 3 + 1] = mesh.vPos[v * 3 + 1];
			positions[i * 9 + k * 3 + 2] = mesh.vPos[v * 3 + 2];
			for (const name of names) {
				const size = mesh.attrs[name].size;
				const src = mesh.attrs[name].data;
				const dst = attributes[name].array;
				for (let j = 0; j < size; j++) dst[(i * 3 + k) * size + j] = src[c * size + j];
			}
		}
	}
	/** @type {Group[]|null} */
	let groups = null;
	if (mesh.hasMaterials) {
		groups = [];
		let i = 0;
		while (i < total) {
			const m = material[i];
			let j = i + 1;
			while (j < total && material[j] === m) j++;
			if (m >= 0) groups.push({ start: i * 3, count: (j - i) * 3, materialIndex: m });
			i = j;
		}
		if (mesh.fOverlay) groups.push(...overlayGroups(mesh, triFace, total));
	}
	return {
		positions,
		attributes,
		groups,
		material,
		triFace,
		cornerVertex,
		cornerLocal,
		faces: [...facesOf.values()],
		edges: edgeChannelOf(mesh, cornerVertex, total),
		loose: looseOf(mesh)
	};
}

/** K12: one group per run of output triangles an extra slot also draws, slot by slot
 * @param {MeshKernel} mesh @param {Int32Array} triFace @param {number} total @returns {Group[]} */
function overlayGroups(mesh, triFace, total) {
	/** @type {Set<number>} */
	const slots = new Set();
	for (const list of /** @type {Map<number, number[]>} */ (mesh.fOverlay).values()) for (const s of list) slots.add(s);
	/** @type {Group[]} */
	const out = [];
	for (const slot of [...slots].sort((a, b) => a - b)) {
		if (slot < 0) continue;
		const has = (/** @type {number} */ i) => mesh.faceOverlay(triFace[i])?.includes(slot) ?? false;
		let i = 0;
		while (i < total) {
			if (!has(i)) {
				i++;
				continue;
			}
			let j = i + 1;
			while (j < total && has(j)) j++;
			out.push({ start: i * 3, count: (j - i) * 3, materialIndex: slot });
			i = j;
		}
	}
	return out;
}

/** K11: isolated vertices and wire edges (no triangle carries them), or null when there are none
 * @param {MeshKernel} mesh */
function looseOf(mesh) {
	/** @type {number[]} */
	const wire = [];
	for (let e = 0; e < mesh.eTop; e++) if (mesh.eFlag[e] & 1 && mesh.eCorner[e] === NONE) wire.push(e);
	/** @type {number[]} */
	const verts = [];
	/** @type {Map<number, number>} */
	const pointOf = new Map();
	/** @param {number} v */
	const point = (v) => {
		let p = pointOf.get(v);
		if (p === undefined) {
			p = verts.length;
			pointOf.set(v, p);
			verts.push(v);
		}
		return p;
	};
	for (let v = 0; v < mesh.vTop; v++) if (mesh.vFlag[v] & 1 && mesh.vEdge[v] === NONE) point(v);
	if (!wire.length && !verts.length) return null;
	const edges = new Int32Array(wire.length * 2);
	wire.forEach((e, i) => {
		edges[i * 2] = point(mesh.eVert[e * 2]);
		edges[i * 2 + 1] = point(mesh.eVert[e * 2 + 1]);
	});
	const positions = new Float32Array(verts.length * 3);
	for (let i = 0; i < verts.length; i++)
		for (let k = 0; k < 3; k++) positions[i * 3 + k] = mesh.vPos[verts[i] * 3 + k];
	return { positions, vertex: Int32Array.from(verts), edges };
}

/** K9 channel bits (`EdgeChannel.val`) */
export const EDGE_VAL_SEAM = 256;
export const EDGE_VAL_SHARP = 512;

/**
 * K9: the kernel's edge data as the sparse corner-keyed channel (null when nothing is marked).
 * Each marked edge is named by the FIRST output corner whose triangle side walks it; an edge no
 * triangle side walks (a wire edge) cannot be named and is left out.
 * @param {MeshKernel} mesh @param {Int32Array} cornerVertex @param {number} triCount
 * @returns {{ at: Uint32Array, val: Uint16Array }|null}
 */
export function edgeChannelOf(mesh, cornerVertex, triCount) {
	if (!mesh.hasEdgeData()) return null;
	const seen = new Uint8Array(mesh.eTop);
	/** @type {number[]} */
	const at = [];
	/** @type {number[]} */
	const val = [];
	for (let t = 0; t < triCount; t++)
		for (let k = 0; k < 3; k++) {
			const a = cornerVertex[t * 3 + k];
			const b = cornerVertex[t * 3 + ((k + 1) % 3)];
			if (a === b) continue;
			const e = mesh.findEdge(a, b);
			if (e === NONE || seen[e]) continue;
			seen[e] = 1;
			const crease = Math.round(Math.min(Math.max(mesh.eCrease[e], 0), 1) * 255);
			const mark = mesh.eMark[e];
			if (crease === 0 && mark === 0) continue;
			at.push(t * 3 + k);
			val.push(crease | (mark & EDGE_SEAM ? EDGE_VAL_SEAM : 0) | (mark & EDGE_SHARP ? EDGE_VAL_SHARP : 0));
		}
	return at.length ? { at: Uint32Array.from(at), val: Uint16Array.from(val) } : null;
}

/**
 * K9: write a corner-keyed edge channel onto a freshly imported kernel. Entries out of range or
 * naming no kernel edge are skipped (never thrown on: the channel arrives from peers).
 * @param {MeshKernel} mesh @param {EdgeChannel} ch @param {Int32Array} vt kernel vertex per corner @param {number} cornerCount
 * @returns {number} entries applied
 */
function applyEdgeChannel(mesh, ch, vt, cornerCount) {
	const n = Math.min(ch.at?.length ?? 0, ch.val?.length ?? 0);
	let applied = 0;
	for (let i = 0; i < n; i++) {
		const c = Number(ch.at[i]);
		if (!(c >= 0 && c < cornerCount) || c !== Math.floor(c)) continue;
		const t = Math.floor(c / 3);
		const a = vt[c];
		const b = vt[t * 3 + ((c - t * 3 + 1) % 3)];
		if (a === b) continue;
		const e = mesh.findEdge(a, b);
		if (e === NONE) continue;
		const v = Number(ch.val[i]) & 0x3ff;
		mesh.eCrease[e] = (v & 255) / 255;
		mesh.eMark[e] = (v & EDGE_VAL_SEAM ? EDGE_SEAM : 0) | (v & EDGE_VAL_SHARP ? EDGE_SHARP : 0);
		applied++;
	}
	return applied;
}
