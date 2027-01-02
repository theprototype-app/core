// @ts-check
// Lane mesh-followups: the subdivision view's surface build as PLAIN ARRAYS, so the same code runs in the page
// (small cages, node tests) and in a Worker (a build predicted over ~100 ms: subdivView.js decides). No three.js,
// no stores. In: the cage as the kernel import's arrays (positions, index, uv, groups, the face partition, the K9
// edge channel). Out: the corner-split surface buffers (4 vertices per refined quad, 6 indices, one group per
// material slot), the refiner, and which refiner cage column each cage-geometry vertex feeds.
// `packSurface` / `unpackSurface` carry a build across postMessage: every table is a typed array (transferred, not
// copied) and the one closure a refiner holds (`affectedRows`) is made again on the other side from its CSC tables.

import { fromArrays } from './arrays.js';
import { buildRefiner, evaluate, computeNormals, cageCornerValues, evaluateCorners, affectedRowsOf, applySplitNormals } from './subdiv.js';

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/**
 * Which refiner cage column each cage-geometry vertex feeds (the kernel import welds EXACT positions, so a column is
 * a set of coincident geometry vertices); -1 = none (a vertex no live face uses).
 * @param {ArrayLike<number>} positions the cage geometry's position array (3 per vertex)
 * @param {{ cageVertexIds: Int32Array }} R @param {{ vPos: ArrayLike<number> }} mesh @returns {Int32Array}
 */
export function columnsOfPositions(positions, R, mesh) {
	/** @type {Map<string, number>} */
	const byKey = new Map();
	for (let c = 0; c < R.cageVertexIds.length; c++) {
		const v = R.cageVertexIds[c] * 3;
		byKey.set(`${Math.fround(mesh.vPos[v])},${Math.fround(mesh.vPos[v + 1])},${Math.fround(mesh.vPos[v + 2])}`, c);
	}
	const count = Math.floor(positions.length / 3);
	const out = new Int32Array(count).fill(-1);
	for (let i = 0; i < count; i++)
		out[i] = byKey.get(`${Math.fround(positions[i * 3])},${Math.fround(positions[i * 3 + 1])},${Math.fround(positions[i * 3 + 2])}`) ?? -1;
	return out;
}

/**
 * Write the refined rows into the corner-split buffers (position + normal per quad corner).
 * @param {any} R @param {ArrayLike<number>} pos @param {ArrayLike<number>} nrm @param {Float32Array} P @param {Float32Array} N
 */
export function writeCorners(R, pos, nrm, P, N) {
	const quads = R.quads;
	for (let c = 0; c < quads.length; c++) {
		const r = quads[c] * 3;
		const o = c * 3;
		P[o] = pos[r];
		P[o + 1] = pos[r + 1];
		P[o + 2] = pos[r + 2];
		N[o] = nrm[r];
		N[o + 1] = nrm[r + 1];
		N[o + 2] = nrm[r + 2];
	}
	applySplitNormals(R, pos, N); // corners on a sharp cage edge: one normal per fan, not per row
}

/**
 * Build the surface of a cage at `levels`.
 * @param {import('./arrays.js').MeshArrays} arrays the cage; `faces` is the partition to subdivide (the caller's)
 * @param {number} levels @param {'linear' | 'smooth'} uv @param {boolean} slots one group per material slot
 */
export function buildSurfaceArrays(arrays, levels, uv, slots) {
	const t0 = now();
	const { mesh } = fromArrays(arrays, { weld: 0 });
	const hasUv = !!mesh.attrs.uv;
	const R = buildRefiner(mesh, { levels, ...(hasUv ? { uv } : {}) });
	const pos = new Float32Array(R.vertexCount * 3);
	evaluate(R, R.cage, pos);
	const nrm = computeNormals(R, pos, new Float32Array(R.vertexCount * 3));
	const cuv = hasUv ? evaluateCorners(R, cageCornerValues(R, mesh, 'uv'), 2) : null;
	const nq = R.quads.length / 4;
	const P = new Float32Array(nq * 12);
	const N = new Float32Array(nq * 12);
	const U = cuv ? Float32Array.from(cuv) : null;
	writeCorners(R, pos, nrm, P, N);
	const faces = mesh.faceIds();
	/** @type {Map<number, number[]>} */
	const bySlot = new Map();
	for (let q = 0; q < nq; q++) {
		const s = slots ? mesh.fMat[faces[R.quadParentFace[q]]] : 0;
		let list = bySlot.get(s);
		if (!list) bySlot.set(s, (list = []));
		list.push(q);
	}
	const index = new Uint32Array(nq * 6);
	/** @type {{ start: number, count: number, slot: number }[]} */
	const groups = [];
	let at = 0;
	for (const s of [...bySlot.keys()].sort((a, b) => a - b)) {
		const startAt = at;
		for (const q of /** @type {number[]} */ (bySlot.get(s))) {
			const b = q * 4;
			index[at] = b;
			index[at + 1] = b + 1;
			index[at + 2] = b + 2;
			index[at + 3] = b;
			index[at + 4] = b + 2;
			index[at + 5] = b + 3;
			at += 6;
		}
		if (slots) groups.push({ start: startAt, count: at - startAt, slot: s });
	}
	const srcCol = columnsOfPositions(arrays.positions, R, mesh);
	return { P, N, U, index, groups, quads: nq, refiner: R, mesh, pos, nrm, srcCol, ms: now() - t0 };
}

/**
 * A build as a postMessage payload: only what the page needs to draw the surface and to refresh it in place.
 * @param {ReturnType<typeof buildSurfaceArrays>} built @returns {{ message: any, transfer: ArrayBufferLike[] }}
 */
export function packSurface(built) {
	const R = built.refiner;
	const message = {
		P: built.P,
		N: built.N,
		U: built.U,
		index: built.index,
		groups: built.groups,
		quads: built.quads,
		pos: built.pos,
		nrm: built.nrm,
		srcCol: built.srcCol,
		ms: built.ms,
		refiner: {
			levels: R.levels,
			vertexCount: R.vertexCount,
			quads: R.quads,
			cage: R.cage,
			rowStart: R.stencil.rowStart,
			col: R.stencil.col,
			weight: R.stencil.weight,
			colStart: R.csc.colStart,
			rowIdx: R.csc.rowIdx,
			splitCorner: R.split?.corner ?? null,
			splitFan: R.split?.fan ?? null,
			fanCount: R.split?.fanCount ?? 0
		}
	};
	/** @type {Set<ArrayBufferLike>} */
	const transfer = new Set();
	for (const a of [message.P, message.N, message.U, message.index, message.pos, message.nrm, message.srcCol, ...Object.values(message.refiner)])
		if (a && typeof a === 'object' && ArrayBuffer.isView(a)) transfer.add(a.buffer);
	return { message, transfer: [...transfer] };
}

/**
 * The page's side of `packSurface`: the same shape `buildSurfaceArrays` returns, minus the kernel (`mesh`) and the
 * tables only a build reads; the refiner evaluates and refreshes exactly as the one it was packed from.
 * @param {any} message
 */
export function unpackSurface(message) {
	const r = message.refiner;
	const refiner = {
		levels: r.levels,
		vertexCount: r.vertexCount,
		quads: r.quads,
		cage: r.cage,
		stencil: { rowStart: r.rowStart, col: r.col, weight: r.weight },
		csc: { colStart: r.colStart, rowIdx: r.rowIdx },
		split: r.splitCorner ? { corner: r.splitCorner, fan: r.splitFan, fanCount: r.fanCount } : null,
		affectedRows: affectedRowsOf(r.colStart, r.rowIdx, new Uint32Array(r.vertexCount))
	};
	return { ...message, refiner, mesh: null };
}
