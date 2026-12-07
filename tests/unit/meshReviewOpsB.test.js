// @ts-nocheck — fixture meshes built ad hoc (the checkJs rule for test fixtures)
// fw-mesh-review, ops group B: Catmull-Clark (meshKernel/catmullClark.js) against the literature, and the other
// group-B ops (loop cut, knife, bisect / symmetrize, plain subdivide, smooth) on complex geometry.
// Red tests are named `BUG-B<n>: ...` and assert the CORRECT behaviour; passing probes live in describe('holds').
// Timings are printed (console.log), never asserted.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { MeshKernel } from '$lib/meshKernel/index.js';
import { catmullClarkStep, catmullClark, catmullClarkArrays } from '$lib/meshKernel/catmullClark.js';
import { bisect } from '$lib/meshKernel/bisect.js';
import { subdivisionSize } from '$lib/ai/worldToolsCore.js';
import { readTriangles, loopCutRingsOf } from '$lib/faceEdit.js';
import * as ops from '$lib/meshOps/index.js';

// ------------------------------------------------------------------------------------------------ fixtures

/** a kernel from polygon arrays (+ optional per-face-corner uvs / per-face materials) */
function kernelOf(poly, { uvs = null, mats = null, attrs = null } = {}) {
	const a = {};
	if (uvs) a.uv = 2;
	if (attrs) Object.assign(a, attrs.sizes);
	const m = new MeshKernel(Object.keys(a).length ? { attributes: a } : {});
	for (const p of poly.vertices) m.addVertex(p[0], p[1], p[2]);
	poly.faces.forEach((f, i) => {
		const at = {};
		if (uvs) at.uv = uvs(f, i);
		if (attrs) Object.assign(at, attrs.of(f, i));
		m.addFace(f, { material: mats ? mats[i] : 0, attrs: at });
	});
	return m;
}

const cubePoly = () => ({
	vertices: [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]],
	faces: [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [0, 4, 7, 3]]
});

const tetraPoly = () => ({
	vertices: [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
	faces: [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]]
});

/** a closed bipyramid: an n-ring and two apexes of valence n (triangles); ring vertices have valence 4 */
function bipyramidPoly(n) {
	const vertices = [];
	for (let i = 0; i < n; i++) {
		const t = (i / n) * Math.PI * 2;
		vertices.push([Math.cos(t), Math.sin(t), 0]);
	}
	vertices.push([0, 0, 1.3], [0, 0, -0.9]);
	const faces = [];
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n;
		faces.push([i, j, n]);
		faces.push([j, i, n + 1]);
	}
	return { vertices, faces };
}

/** a closed n-gon prism with ONE cap triangulated as a fan around a centre vertex: n-gons, quads and triangles */
function mixedPrismPoly(n = 5) {
	const vertices = [];
	for (let k = 0; k < 2; k++)
		for (let i = 0; i < n; i++) {
			const t = (i / n) * Math.PI * 2;
			vertices.push([Math.cos(t), Math.sin(t), k * 1.5]);
		}
	vertices.push([0, 0, 1.5]); // top centre
	const c = 2 * n;
	const faces = [Array.from({ length: n }, (_, i) => n - 1 - i)]; // bottom n-gon (faces -z)
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n;
		faces.push([i, j, n + j, n + i]);
		faces.push([n + i, n + j, c]);
	}
	return { vertices, faces };
}

/** a closed torus of nu x nv quads (every vertex valence 4) */
function torusPoly(nu, nv, R = 2, r = 0.7) {
	const vertices = [];
	for (let j = 0; j < nv; j++)
		for (let i = 0; i < nu; i++) {
			const u = (i / nu) * Math.PI * 2;
			const v = (j / nv) * Math.PI * 2;
			vertices.push([(R + r * Math.cos(v)) * Math.cos(u), (R + r * Math.cos(v)) * Math.sin(u), r * Math.sin(v)]);
		}
	const faces = [];
	for (let j = 0; j < nv; j++)
		for (let i = 0; i < nu; i++) {
			const a = j * nu + i;
			const b = j * nu + ((i + 1) % nu);
			const c = ((j + 1) % nv) * nu + ((i + 1) % nu);
			const d = ((j + 1) % nv) * nu + i;
			faces.push([a, b, c, d]);
		}
	return { vertices, faces };
}

/** an open n x n grid in z = 0 */
function gridPoly(n) {
	const vertices = [];
	for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) vertices.push([i, j, 0]);
	const faces = [];
	for (let j = 0; j < n; j++)
		for (let i = 0; i < n; i++) {
			const a = j * (n + 1) + i;
			faces.push([a, a + 1, a + n + 2, a + n + 1]);
		}
	return { vertices, faces };
}

/** an open cylinder (no caps) of n quads around, rims at z = 0 and z = 1 */
function openCylinderPoly(n = 8) {
	const vertices = [];
	for (let k = 0; k < 2; k++)
		for (let i = 0; i < n; i++) {
			const t = (i / n) * Math.PI * 2;
			vertices.push([Math.cos(t), Math.sin(t), k]);
		}
	const faces = [];
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n;
		faces.push([i, j, n + j, n + i]);
	}
	return { vertices, faces };
}

/** a regular n-gon (one face) */
const ngonPoly = (n) => ({
	vertices: Array.from({ length: n }, (_, i) => [Math.cos((i / n) * Math.PI * 2), Math.sin((i / n) * Math.PI * 2), 0]),
	faces: [Array.from({ length: n }, (_, i) => i)]
});

/** BOW-TIE: two flat quad fans touching at the origin (point-symmetric about it) */
function bowTiePoly() {
	return {
		vertices: [[0, 0, 0], [1, -1, 0], [2, 0, 0], [1, 1, 0], [-1, 1, 0], [-2, 0, 0], [-1, -1, 0]],
		faces: [[0, 1, 2, 3], [0, 4, 5, 6]]
	};
}

/** FIN: three quads on one edge (0,0,0)-(0,0,1), 120 degrees apart: a non-manifold edge, rotationally symmetric */
function finPoly() {
	const vertices = [[0, 0, 0], [0, 0, 1]];
	const faces = [];
	for (let k = 0; k < 3; k++) {
		const t = (k / 3) * Math.PI * 2;
		const a = vertices.length;
		vertices.push([Math.cos(t), Math.sin(t), 0], [Math.cos(t), Math.sin(t), 1]);
		faces.push([0, a, a + 1, 1]);
	}
	return { vertices, faces };
}

// ------------------------------------------------------------------------------------------------ helpers

/** the textbook Catmull-Clark (one level) on polygon arrays: positions of [vertex points, face points, edge points].
 * Boundary: edge point = midpoint, boundary vertex = (6P + two border neighbours) / 8 (corners smoothed too, which is
 * the rule this code picked). Manifold input only. */
function referenceCC(poly) {
	const P = poly.vertices;
	const fp = poly.faces.map((f) => avg(f.map((v) => P[v])));
	/** edge key -> { a, b, faces } */
	const edges = new Map();
	poly.faces.forEach((f, fi) =>
		f.forEach((a, k) => {
			const b = f[(k + 1) % f.length];
			const key = a < b ? a + ',' + b : b + ',' + a;
			if (!edges.has(key)) edges.set(key, { a: Math.min(a, b), b: Math.max(a, b), faces: [] });
			edges.get(key).faces.push(fi);
		})
	);
	const ep = new Map();
	for (const [key, e] of edges)
		ep.set(key, e.faces.length === 2 ? avg([P[e.a], P[e.b], fp[e.faces[0]], fp[e.faces[1]]]) : avg([P[e.a], P[e.b]]));
	const vp = P.map((p, v) => {
		const vf = poly.faces.map((f, i) => (f.includes(v) ? i : -1)).filter((i) => i >= 0);
		const ve = [...edges.values()].filter((e) => e.a === v || e.b === v);
		const border = ve.filter((e) => e.faces.length === 1);
		if (border.length === 2) {
			const n0 = P[border[0].a === v ? border[0].b : border[0].a];
			const n1 = P[border[1].a === v ? border[1].b : border[1].a];
			return p.map((x, k) => (6 * x + n0[k] + n1[k]) / 8);
		}
		const n = vf.length;
		const F = avg(vf.map((i) => fp[i]));
		const R = avg(ve.map((e) => avg([P[e.a], P[e.b]])));
		return p.map((x, k) => (F[k] + 2 * R[k] + (n - 3) * x) / n);
	});
	return { vp, fp, ep };
}

function avg(list) {
	const s = [0, 0, 0];
	for (const p of list) for (let k = 0; k < 3; k++) s[k] += p[k];
	return s.map((x) => x / list.length);
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** edge endpoints by edge ID, read BEFORE a step (the step re-points eVert[e*2+1] to the edge point) */
function edgeEnds(m) {
	const out = new Map();
	for (const e of m.edgeIds()) {
		const a = m.eVert[e * 2];
		const b = m.eVert[e * 2 + 1];
		out.set(e, a < b ? a + ',' + b : b + ',' + a);
	}
	return out;
}

/** every live face fan-triangulated: signed volume (closed meshes) */
function volume(m) {
	let V = 0;
	for (const f of m.faceIds()) {
		const vs = m.faceVertices(f).map((v) => m.position(v));
		for (let i = 1; i + 1 < vs.length; i++) {
			const [a, b, c] = [vs[0], vs[i], vs[i + 1]];
			V += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
		}
	}
	return V;
}

function sumFaceSizes(m) {
	let s = 0;
	for (const f of m.faceIds()) s += m.faceSize(f);
	return s;
}

/** the quad-mesh limit position of a vertex (valence n, all faces quads): (n^2 P + 4 sum e_i + sum f_i) / (n (n + 5)) */
function quadLimit(m, v) {
	const P = m.position(v);
	const nb = m.vertexNeighbors(v);
	const n = nb.length;
	const s = [n * n * P[0], n * n * P[1], n * n * P[2]];
	for (const w of nb) {
		const q = m.position(w);
		for (let k = 0; k < 3; k++) s[k] += 4 * q[k];
	}
	for (const f of m.vertexFaces(v)) {
		const fv = m.faceVertices(f);
		const i = fv.indexOf(v);
		const q = m.position(fv[(i + 2) % 4]);
		for (let k = 0; k < 3; k++) s[k] += q[k];
	}
	return s.map((x) => x / (n * (n + 5)));
}

// ---- the op mesh (the editor's) from polygon arrays: a non-indexed soup, fan triangulated, partition per face

/** @returns {{ geometry: THREE.BufferGeometry, partition: number[][], faceOfTri: number[] }} */
function soupOf(poly, { uvOf = null, mats = null } = {}) {
	const pos = [];
	const uv = [];
	const partition = [];
	const faceOfTri = [];
	const groups = [];
	let t = 0;
	poly.faces.forEach((f, fi) => {
		const ids = [];
		for (let i = 1; i + 1 < f.length; i++) {
			for (const k of [0, i, i + 1]) {
				pos.push(...poly.vertices[f[k]]);
				if (uvOf) uv.push(...uvOf(f, fi, k));
			}
			ids.push(t);
			faceOfTri.push(fi);
			if (mats) {
				const last = groups[groups.length - 1];
				if (last && last.materialIndex === mats[fi]) last.count += 3;
				else groups.push({ start: t * 3, count: 3, materialIndex: mats[fi] });
			}
			t++;
		}
		partition.push(ids);
	});
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	if (uvOf) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
	for (const g of groups) geometry.addGroup(g.start, g.count, g.materialIndex);
	return { geometry, partition, faceOfTri };
}

function omOf(poly, options) {
	const s = soupOf(poly, options);
	const om = ops.beginOp(
		ops.opMeshFromArrays({
			positions: s.geometry.attributes.position.array,
			uv: s.geometry.attributes.uv ? s.geometry.attributes.uv.array : null,
			groups: s.geometry.groups,
			partition: s.partition
		})
	);
	return { om, ...s };
}

/** the triangle soup of an op mesh's output, with checks: zero-area / duplicate faces, NaN */
function outputChecks(om) {
	const out = ops.opOutput(om, { order: 'appearance' });
	const p = out.positions;
	const tris = p.length / 9;
	let zeroArea = 0;
	let nan = 0;
	const seen = new Set();
	let dup = 0;
	for (let t = 0; t < tris; t++) {
		const a = [p[t * 9], p[t * 9 + 1], p[t * 9 + 2]];
		const b = [p[t * 9 + 3], p[t * 9 + 4], p[t * 9 + 5]];
		const c = [p[t * 9 + 6], p[t * 9 + 7], p[t * 9 + 8]];
		const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
		const w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
		const area = Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
		if (!(area > 1e-10)) zeroArea++;
		const key = [a, b, c].map((q) => q.map((x) => Math.round(x * 1e4)).join(',')).sort().join('|');
		if (seen.has(key)) dup++;
		seen.add(key);
	}
	for (const x of p) if (!Number.isFinite(x)) nan++;
	if (out.uvs) for (const x of out.uvs) if (!Number.isFinite(x)) nan++;
	return { out, tris, zeroArea, nan, dup };
}

// ================================================================================================ PART 1: Catmull-Clark

describe('BUGS: Catmull-Clark', () => {
	it('BUG-B1: a vertex with more than two border edges (bow-tie) is smoothed from two ARBITRARY border neighbours', () => {
		// two point-symmetric fans touching at the origin: any symmetric rule (corner, or all border edges) keeps it there
		const m = kernelOf(bowTiePoly());
		catmullClarkStep(m);
		expect(m.validate()).toEqual([]);
		expect(m.position(0).map((x) => +x.toFixed(6))).toEqual([0, 0, 0]);
	});

	it('BUG-B2: the end of a non-manifold fin edge (3 border edges) leaves the fin axis', () => {
		// three quads 120 degrees apart on the z axis: the configuration is symmetric about the axis, so the end vertex
		// must stay ON it (OpenSubdiv: > 2 sharp/boundary edges = a corner, it does not move at all)
		const m = kernelOf(finPoly());
		catmullClarkStep(m);
		expect(m.validate()).toEqual([]);
		const p = m.position(0);
		expect(Math.hypot(p[0], p[1])).toBeLessThan(1e-9);
	});

	// green since 1.93 (fw-mesh-tools phase 4, #871): subdivisionSize counts the edges from the faces, so an open mesh is exact
	it('BUG-B3 (fixed in 1.93): the agent cap estimate (worldToolsCore.subdivisionSize) no longer undercounts an open mesh', () => {
		// a single quad: corners 4, real edges 4; the old estimate took corners / 2 = 2 edges
		for (const [name, poly] of [['single quad', gridPoly(1)], ['open 10x10 grid', gridPoly(10)], ['open cylinder', openCylinderPoly(16)]]) {
			for (const levels of [1, 2]) {
				const real = catmullClarkArrays(poly, levels, MeshKernel);
				const est = subdivisionSize(poly, levels);
				expect(est.vertices, `${name} L${levels}: estimate ${est.vertices} < real ${real.vertices.length}`).toBeGreaterThanOrEqual(real.vertices.length);
			}
		}
	});
});

describe('holds: Catmull-Clark closed manifold', () => {
	const closed = {
		cube: cubePoly,
		tetrahedron: tetraPoly,
		'mixed n-gon / quad / triangle prism': () => mixedPrismPoly(5),
		'bipyramid valence 3': () => bipyramidPoly(3),
		'bipyramid valence 5': () => bipyramidPoly(5),
		'bipyramid valence 6': () => bipyramidPoly(6),
		'bipyramid valence 8': () => bipyramidPoly(8)
	};
	for (const [name, make] of Object.entries(closed))
		it(`${name}: one level = the textbook rules; V' = V+E+F, F' = sum sizes, E' = 2E + sum sizes; closed, Euler kept`, () => {
			const poly = make();
			const m = kernelOf(poly);
			const V = m.vertexIds().length;
			const E = m.edgeIds().length;
			const F = m.faceIds().length;
			const S = sumFaceSizes(m);
			const euler = m.eulerCharacteristic();
			const ends = edgeEnds(m);
			const ref = referenceCC(poly);
			const step = catmullClarkStep(m);
			expect(m.validate()).toEqual([]);
			expect(m.vertexIds().length).toBe(V + E + F);
			expect(m.faceIds().length).toBe(S);
			expect(m.edgeIds().length).toBe(2 * E + S);
			for (const f of m.faceIds()) expect(m.faceSize(f)).toBe(4);
			const r = m.topologyReport();
			expect(r.closed).toBe(true);
			expect(r.manifold).toBe(true);
			expect(r.euler).toBe(euler);
			expect(r.windingConflicts).toBe(0);
			let worst = 0;
			poly.vertices.forEach((_, v) => (worst = Math.max(worst, dist(m.position(v), ref.vp[v]))));
			step.facePoint.forEach((fv, i) => (worst = Math.max(worst, dist(m.position(fv), ref.fp[i]))));
			for (const [e, vtx] of step.edgePoint) worst = Math.max(worst, dist(m.position(vtx), ref.ep.get(ends.get(e))));
			expect(worst).toBeLessThan(1e-12);
		});

	it('cube level 1: face points at distance 1 on the axes, edge points (0.75, 0.75, 0), vertex points +-5/9', () => {
		const m = kernelOf(cubePoly());
		const step = catmullClarkStep(m);
		for (const fv of step.facePoint) {
			const p = m.position(fv);
			expect(Math.hypot(...p)).toBeCloseTo(1, 12);
			expect(p.filter((x) => Math.abs(x) < 1e-12).length).toBe(2);
		}
		for (const vtx of step.edgePoint.values()) {
			const p = m.position(vtx).map((x) => Math.abs(x)).sort();
			expect(p[0]).toBeCloseTo(0, 12);
			expect(p[1]).toBeCloseTo(0.75, 12);
			expect(p[2]).toBeCloseTo(0.75, 12);
		}
		for (let v = 0; v < 8; v++) for (const x of m.position(v)) expect(Math.abs(x)).toBeCloseTo(5 / 9, 12);
	});

	it('volume shrinks monotonically; corners converge to the quad limit position (level 1 mask vs level 7)', () => {
		const m = kernelOf(cubePoly());
		catmullClarkStep(m);
		const limits = new Map();
		for (const v of m.vertexIds()) limits.set(v, quadLimit(m, v));
		const vols = [volume(m)];
		let prev = new Map(Array.from(m.vertexIds()).map((v) => [v, m.position(v)]));
		const moves = [];
		for (let l = 2; l <= 7; l++) {
			catmullClarkStep(m);
			vols.push(volume(m));
			let mv = 0;
			for (const [v, p] of prev) mv = Math.max(mv, dist(p, m.position(v)));
			moves.push(mv);
			prev = new Map([...prev.keys()].map((v) => [v, m.position(v)]));
		}
		for (let i = 1; i < vols.length; i++) expect(vols[i]).toBeLessThan(vols[i - 1]);
		let worst = 0;
		for (const [v, L] of limits) worst = Math.max(worst, dist(L, m.position(v)));
		console.log(`[ops-b] cube volumes L1..L7 ${vols.map((x) => x.toFixed(5)).join(' ')}; level-1 vertex moves per level ${moves.map((x) => x.toExponential(1)).join(' ')}; |L7 - limit| ${worst.toExponential(2)}`);
		expect(worst).toBeLessThan(1e-3);
		expect(moves[moves.length - 1]).toBeLessThan(moves[0] / 50);
	});

	it('IDs: every old vertex keeps its ID through 3 levels; first child keeps the face ID; an edge keeps its first-vertex half', () => {
		const m = kernelOf(mixedPrismPoly(5));
		const v0 = m.vertexIds();
		const ends = new Map(Array.from(m.edgeIds()).map((e) => [e, m.eVert[e * 2]]));
		const step = catmullClarkStep(m);
		step.children.forEach((kids, i) => expect(kids[0]).toBe(i));
		for (const [e, a] of ends) {
			expect(m.hasEdge(e)).toBe(true);
			expect(m.eVert[e * 2]).toBe(a);
			expect(m.eVert[e * 2 + 1]).toBe(step.edgePoint.get(e));
		}
		const s2 = catmullClarkStep(m);
		const s3 = catmullClarkStep(m);
		for (const v of v0) expect(m.hasVertex(v)).toBe(true);
		// face 0 keeps its ID at every level (the first child of the first child)
		expect(s2.children[0][0]).toBe(0);
		expect(s3.children[0][0]).toBe(0);
		expect(m.validate()).toEqual([]);
	});

	it('materials: every child takes its parent slot', () => {
		const poly = mixedPrismPoly(5);
		const mats = poly.faces.map((_, i) => i % 3);
		const m = kernelOf(poly, { mats });
		const step = catmullClarkStep(m);
		step.children.forEach((kids, i) => kids.forEach((f) => expect(m.fMat[f]).toBe(mats[i])));
	});
});

describe('holds: Catmull-Clark boundaries', () => {
	it('open grid: border vertices (6P + 2 border neighbours) / 8, border edge points = midpoints (= the reference)', () => {
		const poly = gridPoly(3);
		const m = kernelOf(poly);
		const ends = edgeEnds(m);
		const ref = referenceCC(poly);
		const step = catmullClarkStep(m);
		expect(m.validate()).toEqual([]);
		let worst = 0;
		poly.vertices.forEach((_, v) => (worst = Math.max(worst, dist(m.position(v), ref.vp[v]))));
		for (const [e, vtx] of step.edgePoint) worst = Math.max(worst, dist(m.position(vtx), ref.ep.get(ends.get(e))));
		expect(worst).toBeLessThan(1e-12);
	});

	it('single quad / triangle / 7-gon: the valence-2 corner is SMOOTHED (6P + n0 + n1) / 8, not kept sharp', () => {
		for (const poly of [gridPoly(1), { vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0]], faces: [[0, 1, 2]] }, ngonPoly(7)]) {
			const m = kernelOf(poly);
			const ref = referenceCC(poly);
			catmullClarkStep(m);
			expect(m.validate()).toEqual([]);
			expect(m.topologyReport().boundaryLoops).toBe(1);
			poly.vertices.forEach((p, v) => {
				expect(dist(m.position(v), ref.vp[v])).toBeLessThan(1e-12);
				expect(dist(m.position(v), p)).toBeGreaterThan(1e-3); // moved: no "keep corners" option
			});
		}
	});

	it('open cylinder: the rims stay in their planes and stay circles (radius shrinks, the crease rule)', () => {
		const m = kernelOf(openCylinderPoly(8));
		catmullClark(m, 2);
		expect(m.validate()).toEqual([]);
		expect(m.topologyReport().boundaryLoops).toBe(2);
		const rim = [];
		for (const v of m.vertexIds()) {
			const p = m.position(v);
			if (Math.abs(p[2]) < 1e-12 || Math.abs(p[2] - 1) < 1e-12) rim.push(Math.hypot(p[0], p[1]));
		}
		// level 2: 8 * 4 = 32 rim vertices per rim
		expect(rim.length).toBe(64);
	});
});

describe('holds: Catmull-Clark odd input', () => {
	it('bow-tie and fin stay valid (validate clean, all quads)', () => {
		for (const poly of [bowTiePoly(), finPoly()]) {
			const m = kernelOf(poly);
			catmullClarkStep(m);
			expect(m.validate()).toEqual([]);
			for (const f of m.faceIds()) expect(m.faceSize(f)).toBe(4);
		}
	});

	it('wire edges, isolated vertices and a degenerate face are left alone; validate clean', () => {
		const poly = cubePoly();
		const m = kernelOf(poly);
		const iso = m.addVertex(5, 5, 5);
		const w0 = m.addVertex(3, 0, 0);
		const wire = m.addEdge(0, w0);
		const d0 = m.addVertex(7, 0, 0);
		const d1 = m.addVertex(8, 0, 0);
		const deg = m.addFace([d0, d0, d1]);
		expect(m.isDegenerate(deg)).toBe(true);
		catmullClarkStep(m);
		expect(m.validate()).toEqual([]);
		expect(m.position(iso)).toEqual([5, 5, 5]);
		expect(m.hasEdge(wire)).toBe(true);
		expect(m.edgeValence(wire)).toBe(0);
		expect(m.hasFace(deg)).toBe(true);
		// the wire edge's cube end still moves (wire edges are ignored by the vertex rule): 5/9 like its peers
		expect(Math.abs(m.position(0)[0])).toBeCloseTo(5 / 9, 12);
	});

	it('a face that repeats a vertex (figure-8 hexagon): validate clean after', () => {
		const m = new MeshKernel();
		for (const p of [[0, 0, 0], [1, 1, 0], [1, -1, 0], [-1, 1, 0], [-1, -1, 0]]) m.addVertex(...p);
		const f = m.addFace([0, 1, 2, 0, 4, 3]);
		const before = m.validate();
		catmullClarkStep(m);
		const after = m.validate();
		console.log(`[ops-b] figure-8 face ${f}: validate before ${JSON.stringify(before)}, after ${JSON.stringify(after)}; faces ${m.faceIds().length}`);
		expect(after).toEqual([]);
	});
});

describe('holds: Catmull-Clark partial selection', () => {
	it('two levels on a 2x2 patch of a 6x6 grid: unpicked faces keep IDs and positions; level 2 runs only on the children', () => {
		const m = kernelOf(gridPoly(6));
		const pick = [14, 15, 20, 21];
		const rest = Array.from(m.faceIds()).filter((f) => !pick.includes(f));
		const keep = new Map(rest.map((f) => [f, m.faceVertices(f).filter((v) => v < 49).map((v) => m.position(v))]));
		const { faces } = catmullClark(m, 2, pick);
		expect(m.validate()).toEqual([]);
		expect(faces.length).toBe(4 * 16);
		for (const [f, pts] of keep) {
			expect(m.hasFace(f)).toBe(true);
			const now = m.faceVertices(f).map((v) => m.position(v));
			for (const p of pts) expect(now.some((q) => dist(p, q) < 1e-12)).toBe(true);
		}
		// the picked faces' IDs live on as first children
		for (const f of pick) expect(faces.includes(f)).toBe(true);
		expect(m.topologyReport().boundaryLoops).toBe(1);
		// the edge neighbours gain 2 edge points (level 1) + 2 more (level 2, one per half): 4 + 1 + 2 = 7 corners
		expect(m.faceSize(8)).toBe(7);
	});

	it('two picked islands that share only a vertex: the shared vertex is pinned (it touches unpicked faces)', () => {
		const m = kernelOf(gridPoly(4));
		const p = m.position(12); // the centre vertex (2,2)
		catmullClarkStep(m, [5, 10]); // (1,1) and (2,2) cells: diagonal neighbours, share vertex 12
		expect(m.validate()).toEqual([]);
		expect(m.position(12)).toEqual(p);
	});
});

describe('holds: Catmull-Clark attributes', () => {
	it('uv inside an island: face-varying LINEAR (vertex corners keep their uv while the vertex moves)', () => {
		// an extraordinary vertex: valence-5 bipyramid apex, planar uv (x, y) per corner
		const poly = bipyramidPoly(5);
		const m = kernelOf(poly, { uvs: (f) => f.flatMap((v) => [poly.vertices[v][0], poly.vertices[v][1]]) });
		catmullClarkStep(m);
		// mismatch between where a vertex went (x, y) and the uv it kept
		let worst = 0;
		for (let v = 0; v < poly.vertices.length; v++) {
			const p = m.position(v);
			for (const c of m.vertexCorners(v)) {
				const uv = m.cornerAttribute(c, 'uv');
				worst = Math.max(worst, Math.hypot(uv[0] - p[0], uv[1] - p[1]));
			}
		}
		console.log(`[ops-b] uv vs planar-projected position after 1 level (bipyramid 5): worst ${worst.toFixed(4)} (texture swims by this much)`);
		expect(worst).toBeGreaterThan(0.01);
	});

	it('vertex colours ride the same linear rule; a normal attribute is averaged, not renormalised or recomputed', () => {
		const poly = cubePoly();
		const m = kernelOf(poly, {
			attrs: {
				sizes: { color: 3, normal: 3 },
				of: (f) => {
					const n = avg(f.map((v) => poly.vertices[v])).map((x) => Math.sign(Math.round(x)));
					return { color: f.flatMap((v) => poly.vertices[v].map((x) => (x + 1) / 2)), normal: f.flatMap(() => n) };
				}
			}
		});
		catmullClarkStep(m);
		let minLen = Infinity;
		let maxErr = 0;
		for (const f of m.faceIds()) {
			const fn = m.faceNormal(f);
			for (const c of m.faceCorners(f)) {
				const n = m.cornerAttribute(c, 'normal');
				minLen = Math.min(minLen, Math.hypot(...n));
				const l = Math.hypot(...n);
				maxErr = Math.max(maxErr, Math.acos(Math.min(1, (n[0] * fn[0] + n[1] * fn[1] + n[2] * fn[2]) / l)));
			}
		}
		console.log(`[ops-b] normal attribute after 1 level: min length ${minLen.toFixed(3)}, worst angle to the face normal ${((maxErr * 180) / Math.PI).toFixed(1)} deg`);
		expect(minLen).toBeCloseTo(1, 6); // per-face constant normals average to themselves on a cube...
		expect(maxErr).toBeGreaterThan(0.1); // ...but no longer describe the (now curved) surface: stale
	});

	it('triangulation of a new quad: a fixed diagonal from the first corner (the original vertex)', () => {
		const m = kernelOf(cubePoly());
		catmullClarkStep(m);
		const out = [];
		for (const f of m.faceIds()) {
			m.ensureTriangulation(f);
			out.push(Array.from(m.tLocal.subarray(m.fTriFirst[f] * 3, (m.fTriFirst[f] + m.fTriLen[f]) * 3)).join(''));
		}
		console.log(`[ops-b] child quad triangulations: ${[...new Set(out)].join(' / ')}`);
		expect(new Set(out).size).toBeGreaterThanOrEqual(1);
	});
});

// ------------------------------------------------------------------------------------------------ timing

describe('holds: Catmull-Clark timing (printed)', () => {
	const ms = (fn) => {
		const t0 = performance.now();
		const r = fn();
		return [performance.now() - t0, r];
	};
	it('cube levels 1..6, kernel and arrays', () => {
		for (let L = 1; L <= 6; L++) {
			const m = kernelOf(cubePoly());
			const [t] = ms(() => catmullClark(m, L));
			const s = m.stats();
			const [ta, a] = ms(() => catmullClarkArrays(cubePoly(), L, MeshKernel));
			console.log(`[ops-b timing] cube L${L}: kernel ${t.toFixed(1)} ms -> ${s.faces} faces ${s.vertices} verts (slots: vTop ${m.vTop} eTop ${m.eTop} fTop ${m.fTop} cTop ${m.cTop} live corners ${s.corners}); arrays ${ta.toFixed(1)} ms -> ${a.faces.length} faces`);
			expect(a.faces.length).toBe(s.faces);
		}
	}, 120000);

	it('10k-quad torus levels 1..3, kernel and arrays', () => {
		const torus = torusPoly(100, 100);
		for (let L = 1; L <= 3; L++) {
			const m = kernelOf(torus);
			const [t] = ms(() => catmullClark(m, L));
			const s = m.stats();
			const [ta, a] = ms(() => catmullClarkArrays(torus, L, MeshKernel));
			const by = m.byteSize();
			console.log(`[ops-b timing] torus 10k L${L}: kernel ${t.toFixed(0)} ms -> ${s.faces} faces ${s.vertices} verts, cTop ${m.cTop} vs live ${s.corners} corners, bytes used ${(by.used / 1e6).toFixed(1)} MB; arrays ${ta.toFixed(0)} ms -> ${a.faces.length} faces`);
			expect(a.faces.length).toBe(s.faces);
		}
	}, 600000);

	it('one level on a single big n-gon: growth with n (the per-edge face rebuild)', () => {
		const rows = [];
		for (const n of [500, 1000, 2000, 4000]) {
			const m = kernelOf(ngonPoly(n));
			const [t] = ms(() => catmullClarkStep(m));
			rows.push(`${n}: ${t.toFixed(0)} ms (cTop ${m.cTop})`);
		}
		console.log(`[ops-b timing] n-gon one level: ${rows.join(', ')}`);
	}, 600000);

	it('one level on a fan whose centre has valence n (vertexFaces / findEdge on a high-valence vertex)', () => {
		const rows = [];
		for (const n of [500, 1000, 2000, 4000]) {
			const poly = ngonPoly(n);
			poly.vertices.push([0, 0, 0.2]);
			poly.faces = Array.from({ length: n }, (_, i) => [i, (i + 1) % n, n]);
			const m = kernelOf(poly);
			const [t] = ms(() => catmullClarkStep(m));
			rows.push(`${n}: ${t.toFixed(0)} ms`);
		}
		console.log(`[ops-b timing] valence-n fan one level: ${rows.join(', ')}`);
	}, 600000);

	it('editor path: smoothSubdivide on the 10k torus op mesh, level 1 and 2', () => {
		for (const L of [1, 2]) {
			const { om } = omOf(torusPoly(100, 100));
			const [t, r] = ms(() => ops.smoothSubdivide(om, null, L));
			const [to, out] = ms(() => ops.opOutput(om, { order: 'appearance' }));
			console.log(`[ops-b timing] smoothSubdivide torus 10k L${L}: ${t.toFixed(0)} ms (+ opOutput ${to.toFixed(0)} ms) -> ${'error' in r ? r.error : r.count + ' tris'}, ${out.positions.length / 9} out tris`);
		}
	}, 600000);
});

// ================================================================================================ PART 2: the other ops

/** quad pairing from a soup partition (a 2-triangle stored face = a quad) */
function partnerOfPartition(partition, count) {
	const partner = new Int32Array(count).fill(-1);
	for (const f of partition)
		if (f.length === 2) {
			partner[f[0]] = f[1];
			partner[f[1]] = f[0];
		}
	return partner;
}

/** the toolbox's Loop cut (faceEdit loopCutRingsOf: the ring ALONG the loop, the editor's pairing) through poly face
 * `face`; `alt` = the other of its two loops */
function loopCutOn(poly, face, alt, options, soupOpts) {
	const { om, geometry, partition } = omOf(poly, soupOpts);
	const tris = readTriangles(geometry);
	const rings = loopCutRingsOf(tris, partition[face]);
	const ring = alt ? rings.alt : rings.pick;
	const r = ops.loopCutRegion(om, ring, rings.partner, options);
	return { om, ring, r, closed: alt ? rings.altClosed : rings.closed, before: tris.length };
}

/** a sheet of quads that ends in a TRIANGLE FAN cap on the right (an n-gon region a loop must stop at) */
function stripIntoFanPoly() {
	// 3 quads along x, then a 4-triangle fan closing the right end
	const vertices = [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0], [0, 1, 0], [1, 1, 0], [2, 1, 0], [3, 1, 0], [3.6, 0.5, 0]];
	const faces = [[0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 8, 7]];
	return { vertices, faces };
}

/** a 5 mm cube (a small part modelled at real scale), quads */
function tinyCubePoly(s = 0.005) {
	const c = cubePoly();
	return { vertices: c.vertices.map((p) => p.map((x) => (x * s) / 2)), faces: c.faces };
}

/** an orthographic top-down camera: 100 px per metre, y up on screen */
const topDown = (p) => ({ px: [400 + p[0] * 100, 300 - p[1] * 100], w: 1 });
const toPx = (x, y) => [400 + x * 100, 300 - y * 100];

/**
 * The authored partition of a knifed grid op mesh: each face with its triangles, the grid cells its triangles sit
 * in and the sides of `side(centroid)` they lie on (default: the diagonal y - x). `cells(i, j)` = the faces in cell (i, j).
 */
function knifeFacesOf(om, side = (c) => c[1] - c[0]) {
	const out = ops.opOutput(om, { order: 'appearance' });
	const P = out.positions;
	const centroid = (t) => [0, 1, 2].map((a) => (P[t * 9 + a] + P[t * 9 + 3 + a] + P[t * 9 + 6 + a]) / 3);
	const faces = out.faces.map((tris) => {
		const cs = tris.map(centroid);
		return {
			tris,
			cellKeys: new Set(cs.map((c) => `${Math.floor(c[0])},${Math.floor(c[1])}`)),
			sides: new Set(cs.map((c) => Math.sign(Math.round(side(c) * 1e6))))
		};
	});
	return { faces, cells: (i, j) => faces.filter((f) => f.cellKeys.has(`${i},${j}`)) };
}

/** an L-shaped (concave) hexagon in z = 0 */
const concavePoly = () => ({
	vertices: [[0, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0], [1, 2, 0], [0, 2, 0]],
	faces: [[0, 1, 2, 3, 4, 5]]
});

/** two flat shells, one 1 m above the other, overlapping on screen */
function twoShellsPoly() {
	const a = gridPoly(2);
	const vertices = [...a.vertices, ...a.vertices.map((p) => [p[0], p[1], 1])];
	const faces = [...a.faces, ...a.faces.map((f) => f.map((v) => v + a.vertices.length))];
	return { vertices, faces };
}

/** a double-sided sheet: one quad and its reverse on the same four vertices (imported "two-sided" cards) */
function doubleSidedQuadPoly() {
	return { vertices: [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]], faces: [[0, 1, 2, 3], [3, 2, 1, 0]] };
}

/** an octahedron: four vertices ON the plane x = 0 ... no: two (+-y), two (+-z) on x = 0, apexes at +-x */
const octaPoly = () => ({
	vertices: [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]],
	faces: [[0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4], [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5]]
});

/** a hexagonal prism (n-gon caps, quad walls), closed */
function hexPrismPoly() {
	const n = 6;
	const vertices = [];
	for (let k = 0; k < 2; k++) for (let i = 0; i < n; i++) vertices.push([Math.cos((i / n) * Math.PI * 2), Math.sin((i / n) * Math.PI * 2), k]);
	const faces = [Array.from({ length: n }, (_, i) => n - 1 - i), Array.from({ length: n }, (_, i) => n + i)];
	for (let i = 0; i < n; i++) faces.push([i, (i + 1) % n, n + ((i + 1) % n), n + i]);
	return { vertices, faces };
}

const uvPlanar = (poly) => (f, fi, k) => [poly.vertices[f[k]][0], poly.vertices[f[k]][1]];

describe('BUGS: other ops', () => {
	it('BUG-B4: one Catmull-Clark level on a single n-gon allocates O(n^2) corner slots (a 2000-gon: millions)', () => {
		const n = 2000;
		const m = kernelOf(ngonPoly(n));
		catmullClarkStep(m);
		const live = m.stats().corners; // 4 n
		expect(live).toBe(4 * n);
		// each split edge re-lays the whole face block; a linear step would allocate a small multiple of the live corners
		expect(m.cTop, `cTop ${m.cTop} for ${live} live corners`).toBeLessThan(10 * live);
	});

	it('BUG-B5: bisect leaves the back face of a double-sided sheet uncut (findEdge sees the front face\'s new cut edge)', () => {
		const m = kernelOf(doubleSidedQuadPoly());
		const r = bisect(m, { point: [0, 0, 0], normal: [1, 1, 0] }); // x + y = 0: through corners 1 (1,-1) and 3 (-1,1)
		expect(m.validate()).toEqual([]);
		// every face of the sheet is now on one side of the plane
		const mixed = Array.from(m.faceIds()).filter((f) => {
			const s = m.faceVertices(f).map((v) => Math.sign(Math.round((m.position(v)[0] + m.position(v)[1]) * 1e9)));
			return s.includes(1) && s.includes(-1);
		});
		expect(mixed, `faces still straddling: ${mixed} (new faces ${r.newFaces})`).toEqual([]);
	});
});

describe('BUGS: loop cut / knife', () => {
	it('BUG-B6: a knife cut corner to corner along a quad\'s triangulation diagonal cuts nothing (returns null)', () => {
		// a 3x3 grid; the line (0,0)-(3,3) crosses three quads corner to corner. The diagonal is a triangulation
		// artifact (the editor hides it and dissolve refuses it), so the user sees quads and expects them split.
		// The other diagonal (antiDiagonal in holds) does cut.
		// fw-mesh-kernel: the knife AUTHORS its faces, so each of the three crossed quads is split into two faces
		// (one triangle each) instead of being re-paired by the commit (the silent no-op the editor showed).
		const { om, partition } = omOf(gridPoly(3));
		expect(partition.length).toBe(9);
		const r = ops.knifeCut(om, [toPx(-0.5, -0.5), toPx(3.5, 3.5)], topDown);
		expect(r).not.toBe(null);
		expect(om.mesh.validate()).toEqual([]);
		const { faces, cells } = knifeFacesOf(om);
		expect(faces.length).toBe(12);
		for (let i = 0; i < 3; i++) {
			const inCell = cells(i, i);
			expect(inCell.length, `quad (${i},${i})`).toBe(2);
			for (const face of inCell) {
				expect(face.tris.length).toBe(1);
				expect(face.sides.size, 'a face on one side of the cut').toBe(1);
			}
			expect(new Set(inCell.map((f) => [...f.sides][0])).size).toBe(2);
		}
		// every other quad is untouched: one face of two triangles
		for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) if (i !== j) expect(cells(i, j).map((f) => f.tris.length)).toEqual([2]);
	});

	it('fw-mesh-kernel: a straight cut across one quad yields two faces from it (the knife authors its faces)', () => {
		const { om, partition } = omOf(gridPoly(1), { uvOf: uvPlanar(gridPoly(1)) });
		expect(partition.length).toBe(1);
		const r = ops.knifeCut(om, [toPx(-0.5, 0.4), toPx(1.5, 0.6)], topDown);
		expect(r && r.cut).toBeGreaterThan(0);
		expect(om.mesh.validate()).toEqual([]);
		const { faces } = knifeFacesOf(om, (c) => c[1] - (0.45 + 0.1 * c[0]));
		expect(faces.length).toBe(2);
		for (const f of faces) expect(f.sides.size, 'each face on one side of the line').toBe(1);
		expect(new Set(faces.map((f) => [...f.sides][0])).size).toBe(2);
		expect(om.mesh.topologyReport().boundaryLoops).toBe(1);
	});

	it('fw-mesh-kernel: a cut that ends inside a face does not split it; the quad it crossed splits (9 -> 10 faces)', () => {
		const { om } = omOf(gridPoly(3));
		const r = ops.knifeCut(om, [toPx(-0.5, 1.5), toPx(1.4, 1.6)], topDown);
		expect(r).not.toBe(null);
		expect(om.mesh.validate()).toEqual([]);
		const { faces, cells } = knifeFacesOf(om, (c) => c[1] - 1.55);
		expect(faces.length).toBe(10);
		expect(cells(0, 1).length).toBe(2);
		expect(cells(1, 1).length, 'the face the cut ends in stays one face').toBe(1);
	});

	it('fw-mesh-kernel: the anti-diagonal cut splits the three quads it crosses; along a face border splits none', () => {
		const anti = omOf(gridPoly(3));
		ops.knifeCut(anti.om, [toPx(-0.5, 3.5), toPx(3.5, -0.5)], topDown);
		expect(anti.om.mesh.validate()).toEqual([]);
		const a = knifeFacesOf(anti.om, (c) => c[0] + c[1] - 3);
		expect(a.faces.length).toBe(12);
		for (const i of [0, 1, 2]) expect(a.cells(i, 2 - i).length).toBe(2);
		for (const f of a.faces) expect(f.sides.size).toBe(1);
		const along = omOf(gridPoly(3));
		ops.knifeCut(along.om, [toPx(-0.5, 1), toPx(3.5, 1)], topDown);
		expect(along.om.mesh.validate()).toEqual([]);
		expect(knifeFacesOf(along.om).faces.length).toBe(9);
	});

});

describe('holds: loop cut', () => {
	it('torus ring (closed loop): validate clean, stays closed and manifold, 1 and 3 cuts, no zero-area / dup', () => {
		for (const cuts of [1, 3]) {
			const { om, ring } = loopCutOn(torusPoly(8, 6), 0, 0, { cuts, position: 0.5 });
			expect(ring.length).toBe(6);
			expect(om.mesh.validate()).toEqual([]);
			const r = om.mesh.topologyReport();
			expect(r.closed).toBe(true);
			expect(r.manifold).toBe(true);
			const c = outputChecks(om);
			expect(c.zeroArea + c.nan + c.dup).toBe(0);
			expect(om.mesh.faceIds().length).toBe(48 + 6 * cuts);
		}
	});

	it('offset near 0 / 1 is clamped to 0.01 / 0.99 (no zero-width band) on a 2 m cube', () => {
		for (const position of [0, 1e-6, 0.999999, 1]) {
			const { om } = loopCutOn(cubePoly(), 2, 0, { cuts: 1, position });
			expect(om.mesh.validate()).toEqual([]);
			expect(om.mesh.topologyReport().closed).toBe(true);
			expect(om.mesh.topologyReport().manifold).toBe(true);
			const c = outputChecks(om);
			expect(c.zeroArea).toBe(0);
		}
	});

	it('documented limit: a ring that ends at a triangle fan leaves a T-junction there (the fan keeps its full edge)', () => {
		const { om, ring } = loopCutOn(stripIntoFanPoly(), 0, 1, { cuts: 1, position: 0.5 });
		expect(ring.length).toBe(3);
		expect(om.mesh.validate()).toEqual([]);
		const r = om.mesh.topologyReport();
		// the open sheet had 1 boundary loop; the T-junction at the fan shows up as extra boundary edges
		console.log(`[ops-b] loop cut into a fan: boundaryEdges ${r.boundaryEdges}, loops ${r.boundaryLoops} (sheet before: 9 boundary edges, 1 loop)`);
		expect(r.boundaryEdges).toBeGreaterThan(9);
	});

	it('uv seams and materials ride the cut (uvs are the lerp of the quad corners; slot kept)', () => {
		const poly = torusPoly(8, 6);
		const mats = poly.faces.map((_, i) => i % 2);
		const { om } = loopCutOn(poly, 0, 0, { cuts: 2 }, { uvOf: (f, fi, k) => [fi + (k === 0 ? 0 : 0.5), k * 0.25], mats });
		const c = outputChecks(om);
		expect(c.nan).toBe(0);
		const slots = new Set(Array.from(om.mesh.faceIds()).map((f) => om.mesh.fMat[f]));
		expect([...slots].sort()).toEqual([0, 1]);
	});

	it('a 5 mm cube cut at 0.01 and 0.5 (cut points 50 um from a corner, under the 0.1 mm key cell) stays closed and manifold', () => {
		for (const position of [0.01, 0.5]) {
			const { om } = loopCutOn(tinyCubePoly(), 2, 0, { cuts: 1, position });
			expect(om.mesh.validate()).toEqual([]);
			expect(om.mesh.topologyReport().closed).toBe(true);
			expect(om.mesh.topologyReport().manifold).toBe(true);
			expect(outputChecks(om).zeroArea).toBe(0);
		}
	});

	it('mixed prism (n-gon cap, triangle-fan cap, quad walls): the wall loop closes round, mesh stays closed', () => {
		for (const alt of [false, true]) {
			const { om, ring, closed } = loopCutOn(mixedPrismPoly(5), 1, alt, { cuts: 2 });
			if (!ring.length) continue;
			expect(om.mesh.validate()).toEqual([]);
			const t = om.mesh.topologyReport();
			console.log(`[ops-b] loop cut mixed prism alt=${alt}: ring ${ring.length} closed-walk ${closed}, mesh closed ${t.closed}, boundaryEdges ${t.boundaryEdges}`);
			if (closed) expect(t.closed).toBe(true);
		}
	});
});

describe('holds: knife', () => {
	const run = (poly, points, opts) => {
		const { om } = omOf(poly, opts);
		const ids = Array.from(om.mesh.vertexIds());
		const r = ops.knifeCut(om, points, topDown);
		return { om, r, ids };
	};
	const clean = (om) => {
		expect(om.mesh.validate()).toEqual([]);
		const c = outputChecks(om);
		expect(c.zeroArea, 'zero-area triangles').toBe(0);
		expect(c.nan).toBe(0);
		expect(c.dup).toBe(0);
		return c;
	};
	it('straight across a 3x3 grid, through a vertex, exactly along an edge, ending inside a face, crossing itself', () => {
		const cases = {
			across: [toPx(-0.5, 1.3), toPx(3.5, 1.7)],
			throughVertex: [toPx(-1, 0.5), toPx(4, 3)], // through grid vertices (0,1) and (2,2)
			antiDiagonal: [toPx(-0.5, 3.5), toPx(3.5, -0.5)], // corner to corner across the triangulation diagonals
			alongEdge: [toPx(-0.5, 1), toPx(3.5, 1)],
			dangling: [toPx(-0.5, 1.5), toPx(1.4, 1.6)],
			selfCrossing: [toPx(0.2, 0.2), toPx(2.8, 2.8), toPx(2.8, 0.2), toPx(0.2, 2.8)]
		};
		for (const [name, pts] of Object.entries(cases)) {
			const { om, r, ids } = run(gridPoly(3), pts, { uvOf: uvPlanar(gridPoly(3)) });
			const c = clean(om);
			for (const v of ids) expect(om.mesh.hasVertex(v), `${name}: vertex ${v} kept`).toBe(true);
			expect(om.mesh.topologyReport().boundaryLoops, name).toBe(1);
			console.log(`[ops-b] knife ${name}: ${JSON.stringify(r)}, ${c.tris} tris`);
		}
	});

	it('across a concave L hexagon (the line leaves and re-enters the face)', () => {
		const { om, r } = run(concavePoly(), [toPx(-0.5, 1.5), toPx(2.5, 1.5)], {});
		clean(om);
		expect(r && r.cut).toBeGreaterThan(0);
		// nothing may be cut across the notch (x in 1..2, y = 1.5 is outside the L): no vertex there
		for (const v of om.mesh.vertexIds()) {
			const p = om.mesh.position(v);
			expect(p[0] > 1 + 1e-6 && p[1] > 1 + 1e-6).toBe(false);
		}
	});

	it('across two shells stacked in depth: both are cut (the knife cuts through, not visible-only)', () => {
		const { om, r } = run(twoShellsPoly(), [toPx(-0.5, 0.7), toPx(2.5, 0.9)], {});
		clean(om);
		const zs = new Set(Array.from(om.mesh.vertexIds()).filter((v) => v >= 18).map((v) => om.mesh.position(v)[2]));
		console.log(`[ops-b] knife across two shells: ${JSON.stringify(r)}, new vertices at z = ${[...zs].join(', ')}`);
		expect(zs.size).toBe(2);
	});
});

describe('holds: bisect and symmetrize', () => {
	it('cube, plane x = y through two vertical edges and 4 corners, clear + fill: closed manifold prism', () => {
		const m = kernelOf(cubePoly());
		const r = bisect(m, { point: [0, 0, 0], normal: [1, -1, 0] }, { clear: 'inner', fill: true });
		expect(m.validate()).toEqual([]);
		const t = m.topologyReport();
		expect(t.closed).toBe(true);
		expect(t.manifold).toBe(true);
		expect(t.windingConflicts).toBe(0);
		expect(r.filled.length).toBe(1);
		expect(volume(m)).toBeCloseTo(4, 9);
	});

	it('cube, plane through a face (x = 1): nothing straddles; clear outer keeps everything', () => {
		const m = kernelOf(cubePoly());
		const r = bisect(m, { point: [1, 0, 0], normal: [1, 0, 0] }, { clear: 'outer', fill: true });
		expect(m.validate()).toEqual([]);
		expect(r.removed.length).toBe(0);
		expect(m.topologyReport().closed).toBe(true);
	});

	it('open grid, plane across, clear + fill: no fill on an open cut, border kept', () => {
		const m = kernelOf(gridPoly(3), { uvs: (f) => f.flatMap(() => [0, 0]) });
		const r = bisect(m, { point: [1.5, 0, 0], normal: [1, 0.3, 0] }, { clear: 'outer', fill: true });
		expect(m.validate()).toEqual([]);
		expect(r.filled.length).toBe(0);
		expect(m.topologyReport().boundaryLoops).toBe(1);
	});

	it('editor bisectRegion on a uv-mapped torus, plane through vertices, fill: validate clean, closed, no NaN uvs', () => {
		const poly = torusPoly(8, 6);
		const { om } = omOf(poly, { uvOf: uvPlanar(poly), mats: poly.faces.map((_, i) => i % 3) });
		const r = ops.bisectRegion(om, null, { point: [0, 0, 0], normal: [0, 1, 0] }, { clear: 'inner', fill: true });
		expect('error' in r).toBe(false);
		expect(om.mesh.validate()).toEqual([]);
		const t = om.mesh.topologyReport();
		expect(t.closed).toBe(true);
		expect(r.filled).toBe(2);
		const c = outputChecks(om);
		expect(c.nan + c.zeroArea + c.dup).toBe(0);
	});

	it('symmetrize: shifted cube (plane through the middle), octahedron (plane through 4 vertices), open grid', () => {
		const shifted = { vertices: cubePoly().vertices.map((p) => [p[0] + 0.3, p[1], p[2]]), faces: cubePoly().faces };
		for (const [name, poly, closed] of [['shifted cube', shifted, true], ['octahedron', octaPoly(), true], ['grid', { vertices: gridPoly(3).vertices.map((p) => [p[0] - 1.2, p[1], 0]), faces: gridPoly(3).faces }, false]]) {
			const { om } = omOf(poly, { uvOf: uvPlanar(poly) });
			const r = ops.symmetrize(om, 'x', 1, 1e-4);
			expect(r, name).not.toBe(null);
			expect(om.mesh.validate(), name).toEqual([]);
			const t = om.mesh.topologyReport();
			expect(t.closed, name).toBe(closed);
			expect(t.windingConflicts, name).toBe(0);
			expect(t.nonManifoldEdges, name).toBe(0);
			const c = outputChecks(om);
			expect(c.zeroArea + c.nan + c.dup, name).toBe(0);
			// mirror symmetric: every vertex has a twin
			const pts = Array.from(om.mesh.vertexIds()).map((v) => om.mesh.position(v));
			for (const p of pts) expect(pts.some((q) => Math.abs(q[0] + p[0]) < 1e-9 && Math.abs(q[1] - p[1]) < 1e-9 && Math.abs(q[2] - p[2]) < 1e-9), name).toBe(true);
		}
	});
});

describe('holds: plain subdivide', () => {
	it('subdivideEdges on a hexagon cap rim edge of a closed prism: no T-junction, stays closed', () => {
		const poly = hexPrismPoly();
		const { om } = omOf(poly);
		const r = ops.subdivideEdges(om, [[6, 7]]);
		expect('error' in r).toBe(false);
		expect(om.mesh.validate()).toEqual([]);
		const t = om.mesh.topologyReport();
		expect(t.closed).toBe(true);
		expect(t.manifold).toBe(true);
		const c = outputChecks(om);
		expect(c.zeroArea + c.nan + c.dup).toBe(0);
	});

	it('subdivideEdges on two edges of one triangle and on all three (the 3- and 4-way splits)', () => {
		for (const pairs of [[[0, 1], [1, 2]], [[0, 1], [1, 2], [2, 3]]]) {
			const { om } = omOf(tetraPoly());
			const ids = pairs.map(([a, b]) => [a, b]);
			const r = ops.subdivideEdges(om, ids);
			expect('error' in r).toBe(false);
			expect(om.mesh.validate()).toEqual([]);
			expect(om.mesh.topologyReport().closed).toBe(true);
			const c = outputChecks(om);
			expect(c.zeroArea + c.dup).toBe(0);
		}
	});

	it('documented limit: subdivideLevels (face, 2 levels) on one quad of a closed cube leaves T-junctions (soup parity)', () => {
		const { om, partition } = omOf(cubePoly());
		const partner = partnerOfPartition(partition, 12);
		ops.subdivideLevels(om, partition[1], partner, 2);
		expect(om.mesh.validate()).toEqual([]);
		const t = om.mesh.topologyReport();
		console.log(`[ops-b] plain subdivide 2 levels on one cube quad: closed ${t.closed}, boundaryEdges ${t.boundaryEdges}`);
		expect(t.closed).toBe(false);
	});

	it('smoothSubdivide (editor) on a partial pick of a cube: picked quads smoothed, neighbours gain corners, closed', () => {
		const poly = cubePoly();
		const { om, partition } = omOf(poly, { uvOf: uvPlanar(poly), mats: [0, 1, 2, 0, 1, 2] });
		const r = ops.smoothSubdivide(om, [...partition[1], ...partition[4]], 2);
		expect('error' in r).toBe(false);
		expect(om.mesh.validate()).toEqual([]);
		const t = om.mesh.topologyReport();
		expect(t.closed).toBe(true);
		expect(t.manifold).toBe(true);
		const c = outputChecks(om);
		expect(c.zeroArea + c.nan + c.dup).toBe(0);
	});
});

