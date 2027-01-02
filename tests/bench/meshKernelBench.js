// @ts-nocheck — bench harness
// Roadmap 99 K1 row 4: the kernel bench. ONE module, run by node (meshKernel.bench.test.js) and by
// the Deck's browser (meshKernelBrowser.cjs imports it from the vite dev server), so both measure
// the same code on the same meshes.
//
// Meshes: a UV sphere and a quad grid as NON-INDEXED SOUPS (the form an edited mesh has), at
// ~10k / 67k (the audit's edit-entry number) / 100k / 1M triangles.
// Paths, per mesh:
//   kernel.import      fromBufferGeometry, exact weld (lossless) — the adjacency build
//   kernel.import1e-4  the same with weld 1e-4 (the editor's keyOf tolerance)
//   kernel.topo        the grid with its quad partition stored (__topo): n-gon import
//   kernel.ring        one-ring walk of every vertex (vertexFaces) — adjacency query cost
//   kernel.output      toArrays (what a commit would emit)
//   kernel.dissolve    the grid imported WITHOUT its partition, then every quad's diagonal dissolved
//                      (dissolveEdge): what today's pairQuads infers, done as K4 edits
//   kernel.hash        spatialHash over the live vertices + one radius query per vertex (brush-sized)
//   today.enter        readTriangles + groupFaces + pairQuads = faceEdit's rebuildFaces, i.e. what
//                      entering edit mode costs today (the "workingTris path")
// Memory: kernel = exact typed-array bytes in use (byteSize().used) per triangle; both paths also
// as a GC'd heap delta when the runtime exposes one (node --expose-gc; Chromium performance.memory).
import * as THREE from 'three';
import { fromBufferGeometry, toArrays } from '$lib/meshKernel/index.js';
import { readTriangles, groupFaces, pairQuads } from '$lib/faceEdit.js';

/** sphere segments for ~N triangles (2 * w * (h - 1)) */
const SIZES = { '10k': [100, 51], '67k': [260, 130], '100k': [316, 159], '1M': [1000, 501] };

/** @param {string} kind @param {string} size */
export function makeMesh(kind, size) {
	const [w, h] = SIZES[size];
	if (kind === 'sphere') return new THREE.SphereGeometry(1, w, h).toNonIndexed();
	// grid: sqrt(N/2) quads a side, partition = consecutive triangle pairs (PlaneGeometry's order)
	const n = Math.round(Math.sqrt((2 * w * (h - 1)) / 2));
	const g = new THREE.PlaneGeometry(1, 1, n, n).toNonIndexed();
	const tris = g.attributes.position.count / 3;
	const counts = new Array(tris / 2).fill(2);
	const list = Array.from({ length: tris }, (_, i) => i);
	g.userData.__topo = { counts, tris: list };
	return g;
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** GC'd heap in bytes, or null when the runtime does not expose one */
async function heap() {
	if (typeof globalThis.gc === 'function') {
		globalThis.gc();
		globalThis.gc();
	}
	if (typeof process !== 'undefined' && process.memoryUsage) {
		const m = process.memoryUsage();
		return m.heapUsed + m.arrayBuffers;
	}
	if (typeof performance !== 'undefined' && performance.memory) {
		await new Promise((r) => setTimeout(r, 50));
		return performance.memory.usedJSHeapSize;
	}
	return null;
}

/**
 * Heap retained by ONE build: GC, build, GC with the result still held, GC again after dropping it.
 * Reported as the larger of (held - before) and (held - after): the second is immune to garbage
 * the build left behind being collected late.
 * @param {() => any} build
 */
async function retained(build) {
	const before = await heap();
	if (before === null) return null;
	let kept = build();
	const held = await heap();
	void kept;
	kept = null;
	const after = await heap();
	return Math.max(held - before, held - after);
}

/** median of `runs` timings of fn @param {() => any} fn */
function time(fn, runs) {
	const out = [];
	let last;
	for (let i = 0; i < runs; i++) {
		const t0 = now();
		last = fn();
		out.push(now() - t0);
	}
	out.sort((a, b) => a - b);
	return { ms: out[Math.floor(out.length / 2)], result: last };
}

/**
 * @param {{ sizes?: string[], todayMax?: string, runs?: number, log?: (s: string) => void }} [options]
 *   `todayMax`: the largest size the old path is run at (it is quadratic in places and holds a
 *   Vector3 per corner; 1M can take minutes and gigabytes)
 */
export async function runBench(options = {}) {
	const sizes = options.sizes ?? ['10k', '67k', '100k', '1M'];
	const order = ['10k', '67k', '100k', '1M'];
	const todayMax = order.indexOf(options.todayMax ?? '1M');
	const log = options.log ?? (() => {});
	const rows = [];
	for (const size of sizes) {
		const runs = size === '1M' ? 1 : (options.runs ?? 3);
		const sphere = makeMesh('sphere', size);
		const tris = sphere.attributes.position.count / 3;
		const row = { size, triangles: tris };

		const imp = time(() => fromBufferGeometry(sphere), runs);
		row['kernel.import ms'] = imp.ms;
		const mesh = imp.result.mesh;
		const bytes = mesh.byteSize();
		row['kernel bytes/tri'] = bytes.used / tris;
		const kHeap = await retained(() => fromBufferGeometry(sphere));
		row['kernel heap bytes/tri'] = kHeap === null ? null : kHeap / tris;
		row.vertices = mesh.stats().vertices;
		row.edges = mesh.stats().edges;
		row['kernel.import1e-4 ms'] = time(() => fromBufferGeometry(sphere, { weld: 1e-4 }), runs).ms;
		row['kernel.ring ms'] = time(() => {
			let s = 0;
			for (let v = 0; v < mesh.vTop; v++) s += mesh.vertexFaces(v).length;
			return s;
		}, runs).ms;
		row['kernel.output ms'] = time(() => toArrays(mesh), runs).ms;
		const grid = makeMesh('grid', size);
		const topo = time(() => fromBufferGeometry(grid), runs);
		row['kernel.topo ms'] = topo.ms;
		row['topo triangles'] = grid.attributes.position.count / 3;
		row['topo ngons'] = topo.result.report.ngons;
		const soup = grid.clone();
		soup.userData = {};
		const dissolve = time(() => {
			const g = fromBufferGeometry(soup).mesh;
			let joined = 0;
			for (let f = 0; f + 1 < g.fTop; f += 2) {
				const other = new Set(g.faceEdges(f + 1));
				const diag = g.faceEdges(f).find((e) => other.has(e));
				if (diag !== undefined && g.dissolveEdge(diag) !== -1) joined++;
			}
			return joined;
		}, runs);
		row['kernel.dissolve ms'] = dissolve.ms;
		row['dissolved quads'] = dissolve.result;
		row['kernel.hash ms'] = time(() => {
			const cell = 4 / Math.sqrt(row.vertices);
			const hash = mesh.spatialHash(cell);
			let hits = 0;
			for (let v = 0; v < mesh.vTop; v++) {
				const [x, y, z] = mesh.position(v);
				hits += hash.within(x, y, z, cell).length;
			}
			return hits;
		}, runs).ms;
		log(`${size}: kernel done ${JSON.stringify(row)}`);

		if (order.indexOf(size) <= todayMax) {
			const enterOnce = () => {
				const working = readTriangles(sphere);
				const faces = groupFaces(working);
				const partner = pairQuads(working);
				return { working, faces, partner };
			};
			row['today.enter ms'] = time(enterOnce, runs).ms;
			const tHeap = await retained(enterOnce);
			row['today heap bytes/tri'] = tHeap === null ? null : tHeap / tris;
		} else {
			row['today.enter ms'] = null;
			row['today heap bytes/tri'] = null;
		}
		log(`${size}: ${JSON.stringify(row)}`);
		rows.push(row);
	}
	return rows;
}

/** the rows as a markdown table @param {any[]} rows @param {string} title */
export function benchTable(rows, title) {
	// K11 subdiv rows carry their own columns (runSubdivBench)
	const cols = rows[0] && 'cage' in rows[0] ? Object.keys(rows[0]).map((k) => [k, k]) : [
		['size', 'mesh'],
		['triangles', 'tris'],
		['kernel.import ms', 'kernel build ms'],
		['kernel.import1e-4 ms', 'build+weld 1e-4 ms'],
		['kernel.ring ms', 'one-ring all verts ms'],
		['kernel.output ms', 'output ms'],
		['kernel.topo ms', 'quad-topo build ms'],
		['kernel.dissolve ms', 'build+dissolve to quads ms'],
		['kernel.hash ms', 'hash + query every vert ms'],
		['today.enter ms', 'today enter-edit ms'],
		['kernel bytes/tri', 'kernel B/tri'],
		['kernel heap bytes/tri', 'kernel heap B/tri'],
		['today heap bytes/tri', 'today heap B/tri']
	];
	const fmt = (v) => (v === null || v === undefined ? 'n/a' : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : v.toFixed(v < 10 ? 2 : 0)) : String(v));
	const lines = [`### ${title}`, '', '| ' + cols.map((c) => c[1]).join(' | ') + ' |', '|' + cols.map(() => '---').join('|') + '|'];
	for (const r of rows) lines.push('| ' + cols.map((c) => fmt(r[c[0]])).join(' | ') + ' |');
	return lines.join('\n');
}

// ---- K11 subdivision refiner (lane fw-mesh-kernel stage 3) ----------------------------------------------------------
// Cages = the prototype's quad spheres (1,536 / 10,086 / 40,344 quads); medians of `runs` after one warm run.
// SUBDIV_SIZES=1.5k,10k,40k narrows it. REFERENCE = the prototype's numbers (scout/proto-subdiv.md, M5 Ultra, node).
import { MeshKernel } from '$lib/meshKernel/index.js';
import { catmullClark } from '$lib/meshKernel/catmullClark.js';
import { buildRefiner, evaluate, cagePositions, computeNormals, updateNormals } from '$lib/meshKernel/subdiv.js';

export const SUBDIV_REFERENCE = {
	'1.5k L1': { build: 1.2, eval: 0.06, inc1: 0.0007, inc1k: 0.17 },
	'1.5k L2': { build: 8.2, eval: 0.41, inc1: 0.004, inc1k: 1.11 },
	'1.5k L3': { build: 43.7, eval: 1.99, inc1: 0.041, inc1k: 4.69 },
	'10k L1': { build: 7.9, eval: 0.46, inc1: 0.0013, inc1k: 0.13 },
	'10k L2': { build: 56.8, eval: 2.85, inc1: 0.01, inc1k: 0.77 },
	'10k L3': { build: 245.7, eval: 12.2, inc1: 0.034, inc1k: 4.08 },
	'40k L1': { build: 27.6, eval: 1.6, inc1: 0.0013, inc1k: 0.13 },
	'40k L2': { build: 192.9, eval: 10.1, inc1: 0.007, inc1k: 0.8 }
};
const SUBDIV_CAGES = { '1.5k': 16, '10k': 41, '40k': 82 };

/** the prototype suite's quad sphere: 6 n^2 quads on the unit sphere @param {number} n */
export function quadSphere(n) {
	const key = new Map();
	const vertices = [];
	const id = (x, y, z) => {
		const k = (x * (n + 1) + y) * (n + 1) + z;
		let v = key.get(k);
		if (v === undefined) {
			v = vertices.length;
			key.set(k, v);
			const px = x / n - 0.5;
			const py = y / n - 0.5;
			const pz = z / n - 0.5;
			const l = Math.hypot(px, py, pz);
			vertices.push([px / l, py / l, pz / l]);
		}
		return v;
	};
	const sides = [
		[[0, 0, n], [1, 0, 0], [0, 1, 0]], [[0, 0, 0], [0, 1, 0], [1, 0, 0]],
		[[n, 0, 0], [0, 1, 0], [0, 0, 1]], [[0, 0, 0], [0, 0, 1], [0, 1, 0]],
		[[0, n, 0], [0, 0, 1], [1, 0, 0]], [[0, 0, 0], [1, 0, 0], [0, 0, 1]]
	];
	const faces = [];
	for (const [o, u, v] of sides) {
		const P = (i, j) => id(o[0] + u[0] * i + v[0] * j, o[1] + u[1] * i + v[1] * j, o[2] + u[2] * i + v[2] * j);
		for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) faces.push([P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)]);
	}
	return { vertices, faces };
}

/** @param {{ sizes?: string[], runs?: number, maxRefined?: number, log?: (s: string) => void }} [options] */
export function runSubdivBench(options = {}) {
	const runs = options.runs ?? 10;
	const maxRefined = options.maxRefined ?? 700000;
	const rows = [];
	for (const size of options.sizes ?? Object.keys(SUBDIV_CAGES)) {
		const poly = quadSphere(SUBDIV_CAGES[size]);
		const mesh = new MeshKernel({ vertices: poly.vertices.length, faces: poly.faces.length });
		for (const p of poly.vertices) mesh.addVertex(p[0], p[1], p[2]);
		for (const f of poly.faces) mesh.addFace(f);
		for (const L of [1, 2, 3]) {
			const refined = poly.faces.length * 4 ** L;
			const key = `${size} L${L}`;
			if (refined > maxRefined) {
				options.log?.(`[subdiv-bench] ${key}: skipped (${refined} refined quads > ${maxRefined})`);
				continue;
			}
			buildRefiner(mesh, { levels: L });
			const build = time(() => buildRefiner(mesh, { levels: L }), Math.max(3, Math.ceil(runs / 3)));
			const R = build.result;
			const cage = Float32Array.from(cagePositions(R, mesh));
			const out = new Float32Array(R.vertexCount * 3);
			const nrm = new Float32Array(R.vertexCount * 3);
			const ev = time(() => evaluate(R, cage, out), runs);
			const nf = time(() => computeNormals(R, out, nrm), runs);
			const one = [17];
			const thousand = Array.from({ length: Math.min(1000, R.cageVertexIds.length) }, (_, i) => i);
			const inc1 = time(() => evaluate(R, cage, out, R.affectedRows(one)), runs);
			const inc1k = time(() => {
				const r = R.affectedRows(thousand);
				evaluate(R, cage, out, r);
				updateNormals(R, out, nrm, r);
			}, runs);
			const oracle = time(() => {
				const m = MeshKernel.fromTransfer(mesh.toTransfer());
				catmullClark(m, L);
			}, Math.max(2, Math.ceil(runs / 5)));
			const row = {
				cage: key,
				refinedQuads: R.quads.length / 4,
				nnz: R.stats.nnz,
				'stencil MB': +(R.stats.bytes / 1048576).toFixed(1),
				'build ms': +build.ms.toFixed(2),
				'eval ms': +ev.ms.toFixed(3),
				'normals ms': +nf.ms.toFixed(3),
				'inc1 ms': +inc1.ms.toFixed(4),
				'inc1k+normals ms': +inc1k.ms.toFixed(3),
				'oracle ms': +oracle.ms.toFixed(1),
				'ref build ms': SUBDIV_REFERENCE[key]?.build ?? null,
				'ref eval ms': SUBDIV_REFERENCE[key]?.eval ?? null
			};
			options.log?.(`[subdiv-bench] ${JSON.stringify(row)}`);
			rows.push(row);
		}
	}
	return rows;
}
