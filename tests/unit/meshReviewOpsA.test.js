// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// fw-mesh-review, ops group A (extrude / inset / bevel / chain bevel / bridge / fill / dissolve / merge / delete):
// probes on complex inputs. Each test asserts the CORRECT behaviour; `BUG-A<n>` tests are red at v1.92.1.
import { describe, it, expect } from 'vitest';
import { MeshKernel, toArrays } from '$lib/meshKernel/index.js';
import * as ops from '$lib/meshOps/index.js';

// ---------------------------------------------------------------------------------------------- helpers

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const keyOf = (p) => `${Math.round(p[0] * 1e4)},${Math.round(p[1] * 1e4)},${Math.round(p[2] * 1e4)}`;
const edgeKey = (a, b) => (a < b ? a + '|' + b : b + '|' + a);

/** uv modes: 'none' | 'world' (continuous: a function of position) | 'perFace' (every edge a seam) */
function uvFor(mode, p, i, n) {
	if (mode === 'world') return [p[0] + 0.5 * p[2], p[1] + 0.25 * p[2]];
	if (mode === 'perFace') return [0.5 + 0.5 * Math.cos((2 * Math.PI * i) / n), 0.5 + 0.5 * Math.sin((2 * Math.PI * i) / n)];
	return null;
}

/**
 * An op mesh (begun) from polygons, through the real import path: a kernel with the faces -> toArrays (ear-clipped
 * output triangles + the stored partition) -> opMeshFromArrays (the editor's weld). `mats` = material slot per face.
 */
function build(P, F, { uv = 'none', mats = null } = {}) {
	const k = new MeshKernel(uv !== 'none' ? { attributes: { uv: 2 } } : {});
	const ids = P.map((p) => k.addVertex(p[0], p[1], p[2]));
	F.forEach((f, fi) => {
		const attrs = {};
		if (uv !== 'none') attrs.uv = f.flatMap((v, i) => uvFor(uv, P[v], i, f.length));
		k.addFace(
			f.map((v) => ids[v]),
			{ material: mats ? mats[fi] : 0, attrs }
		);
	});
	const a = toArrays(k);
	return ops.beginOp(
		ops.opMeshFromArrays({
			positions: a.positions,
			uv: a.attributes.uv ? a.attributes.uv.array : null,
			groups: a.groups,
			partition: a.faces
		})
	);
}

/** prism over a planar polygon `ring` (xz plane, y = 0..h), caps as n-gons, CCW ring = outward caps */
function prism(ring, h = 1) {
	const n = ring.length;
	const P = [...ring.map(([x, z]) => [x, 0, z]), ...ring.map(([x, z]) => [x, h, z])];
	// ring CCW seen from +y: top cap walks it reversed? (x,z) CCW from +y means (x, -z) ... pick by normal below
	const top = ring.map((_, i) => n + i);
	const bot = ring.map((_, i) => n - 1 - i);
	const F = [top, bot];
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n;
		F.push([i, j, n + j, n + i]);
	}
	return orientOutward(P, F);
}

/** flip every face of a closed fixture so Newell normals point away from the centroid side (convex-ish solids)
 *  — used only to author fixtures; then a consistent winding pass from face 0 */
function orientOutward(P, F) {
	const newell = (f) => {
		let n = [0, 0, 0];
		for (let i = 0; i < f.length; i++) {
			const p = P[f[i]];
			const q = P[f[(i + 1) % f.length]];
			n = [n[0] + (p[1] - q[1]) * (p[2] + q[2]), n[1] + (p[2] - q[2]) * (p[0] + q[0]), n[2] + (p[0] - q[0]) * (p[1] + q[1])];
		}
		return n;
	};
	// signed volume of the closed fan; consistent winding by propagation
	const out = F.map((f) => f.slice());
	const dirOf = new Map();
	const setDirs = (fi) => out[fi].forEach((v, i) => dirOf.set(v + '>' + out[fi][(i + 1) % out[fi].length], fi));
	const done = new Set([0]);
	setDirs(0);
	let changed = true;
	while (changed) {
		changed = false;
		for (let fi = 0; fi < out.length; fi++) {
			if (done.has(fi)) continue;
			const f = out[fi];
			let rel = 0;
			for (let i = 0; i < f.length; i++) {
				const a = f[i];
				const b = f[(i + 1) % f.length];
				if (dirOf.has(a + '>' + b)) rel = -1;
				else if (dirOf.has(b + '>' + a)) rel = 1;
				if (rel) break;
			}
			if (!rel) continue;
			if (rel < 0) out[fi].reverse();
			done.add(fi);
			setDirs(fi);
			changed = true;
		}
	}
	let vol = 0;
	for (const f of out) for (let i = 1; i + 1 < f.length; i++) vol += dot(P[f[0]], cross(P[f[i]], P[f[i + 1]]));
	if (vol < 0) out.forEach((f) => f.reverse());
	return { P, F: out };
}

// ------------------------------------------------------------------------------------------- fixtures

const cubeRing = () => [
	[-0.5, -0.5],
	[0.5, -0.5],
	[0.5, 0.5],
	[-0.5, 0.5]
];
/** closed unit cube centred on x/z, y 0..1 */
const cubeMesh = () => prism(cubeRing());
/** cylinder: an n-gon cap prism */
const cylinder = (n = 8, r = 1) => prism(Array.from({ length: n }, (_, i) => [r * Math.cos((2 * Math.PI * i) / n), r * Math.sin((2 * Math.PI * i) / n)]));
/** L-shaped hexagon prism (concave caps) */
const lShapedPrism = () =>
	prism([
		[0, 0],
		[2, 0],
		[2, 1],
		[1, 1],
		[1, 2],
		[0, 2]
	]);
/** U / C-shaped octagon prism: the cap's centroid lies OUTSIDE the cap */
const cShapedPrism = () =>
	prism([
		[0, 0],
		[3, 0],
		[3, 3],
		[0, 3],
		[0, 2.6],
		[2.6, 2.6],
		[2.6, 0.4],
		[0, 0.4]
	]);
/** square cap with a collinear vertex mid-way on every side (8-gon, 4 straight angles) */
const collinearPrism = () =>
	prism([
		[-1, -1],
		[0, -1],
		[1, -1],
		[1, 0],
		[1, 1],
		[0, 1],
		[-1, 1],
		[-1, 0]
	]);
/** a cone: n-gon base + a triangle fan pole at the apex (closed) */
function poleCone(n = 8) {
	const P = [[0, 1.5, 0], ...Array.from({ length: n }, (_, i) => [Math.cos((2 * Math.PI * i) / n), 0, Math.sin((2 * Math.PI * i) / n)])];
	const F = [Array.from({ length: n }, (_, i) => 1 + i)];
	for (let i = 0; i < n; i++) F.push([0, 1 + i, 1 + ((i + 1) % n)]);
	return orientOutward(P, F);
}
/** an open flat grid n x n of quads in the xz plane (y = 0, normals +y), optionally without some cells */
function gridPlane(n = 3, size = 1, skip = []) {
	const P = [];
	for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) P.push([i * size, 0, j * size]);
	const F = [];
	const at = (i, j) => j * (n + 1) + i;
	for (let j = 0; j < n; j++)
		for (let i = 0; i < n; i++) {
			if (skip.some(([a, b]) => a === i && b === j)) continue;
			F.push([at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)]); // CCW seen from +y
		}
	return { P, F };
}
/** a fin: three quads on one edge (x axis 0..1) — a non-manifold edge with 3 faces */
const finEdge = () => ({
	P: [
		[0, 0, 0],
		[1, 0, 0],
		[1, 0, 1],
		[0, 0, 1],
		[1, 1, 0],
		[0, 1, 0],
		[1, 0, -1],
		[0, 0, -1]
	],
	F: [
		[0, 3, 2, 1],
		[0, 1, 4, 5],
		[0, 7, 6, 1]
	]
});
/** bow-tie: two triangles sharing only vertex 0 */
const bowTie = () => ({
	P: [
		[0, 0, 0],
		[1, 0, 1],
		[1, 0, -1],
		[-1, 0, -1],
		[-1, 0, 1]
	],
	F: [
		[0, 1, 2],
		[0, 3, 4]
	]
});

/** move a closed fixture by an offset (for two shells) */
const shifted = ({ P, F }, d) => ({ P: P.map((p) => [p[0] + d[0], p[1] + d[1], p[2] + d[2]]), F });
function joined(a, b) {
	const off = a.P.length;
	return { P: [...a.P, ...b.P], F: [...a.F, ...b.F.map((f) => f.map((v) => v + off))] };
}

// -------------------------------------------------------------------------------------------- reading

const posOf = (om, v) => [om.mesh.vPos[v * 3], om.mesh.vPos[v * 3 + 1], om.mesh.vPos[v * 3 + 2]];
function newellOf(om, f) {
	const vs = om.mesh.faceVertices(f).map((v) => posOf(om, v));
	let n = [0, 0, 0];
	for (let i = 0; i < vs.length; i++) {
		const p = vs[i];
		const q = vs[(i + 1) % vs.length];
		n = [n[0] + (p[1] - q[1]) * (p[2] + q[2]), n[1] + (p[2] - q[2]) * (p[0] + q[0]), n[2] + (p[0] - q[0]) * (p[1] + q[1])];
	}
	return n.map((x) => x / 2);
}
const liveFaces = (om) => Array.from(om.mesh.faceIds());
/** output triangles (current view) whose face's Newell normal points along `dir` */
function trisFacing(om, dir, cos = 0.99) {
	const out = [];
	for (let t = 0; t < om.view.count; t++) {
		const n = newellOf(om, om.view.tFace[t]);
		const l = len(n);
		if (l > 0 && dot(n, dir) / l >= cos) out.push(t);
	}
	return out;
}
/** output triangles of face(s) whose vertices all satisfy pred */
function trisWhere(om, pred) {
	const out = [];
	for (let t = 0; t < om.view.count; t++) {
		const f = om.view.tFace[t];
		if (om.mesh.faceVertices(f).every((v) => pred(posOf(om, v)))) out.push(t);
	}
	return out;
}
const vertexAt = (om, p) => om.mesh.vertexIds().find((v) => keyOf(posOf(om, v)) === keyOf(p));

/**
 * Everything the review checks on a result. `planarTol`: faces flatter than this get the overlap test.
 */
function audit(om) {
	const m = om.mesh;
	const out = {
		invalid: m.validate(),
		report: m.topologyReport(),
		zeroArea: [],
		duplicate: [],
		badTriCount: [],
		flippedTri: [],
		overlapTri: [],
		nanPos: 0,
		nanUv: 0
	};
	const seen = new Map();
	for (const f of liveFaces(om)) {
		const vs = m.faceVertices(f);
		const n = newellOf(om, f);
		const area = len(n);
		if (area < 1e-9) out.zeroArea.push(f);
		const sig = [...vs].sort((a, b) => a - b).join(',');
		if (seen.has(sig)) out.duplicate.push([seen.get(sig), f]);
		else seen.set(sig, f);
		const tri = m.faceTriangles(f);
		if (tri.length / 3 !== vs.length - 2) out.badTriCount.push(f);
		if (area < 1e-9) continue;
		const nn = n.map((x) => x / area);
		const P = vs.map((v) => posOf(om, v));
		// planarity
		let dev = 0;
		for (const p of P) dev = Math.max(dev, Math.abs(dot(sub(p, P[0]), nn)));
		let sum = 0;
		let flipped = false;
		for (let i = 0; i < tri.length; i += 3) {
			const c = cross(sub(P[tri[i + 1]], P[tri[i]]), sub(P[tri[i + 2]], P[tri[i]]));
			const s = dot(c, nn) / 2;
			if (s < -1e-12) flipped = true;
			sum += Math.abs(s);
		}
		if (flipped) out.flippedTri.push(f);
		else if (dev < 1e-6 && Math.abs(sum - area) > 1e-6 * Math.max(1, area)) out.overlapTri.push(f);
	}
	for (let i = 0; i < m.vTop * 3; i++) if (m.hasVertex(Math.floor(i / 3)) && !Number.isFinite(m.vPos[i])) out.nanPos++;
	if (m.attrs.uv)
		for (const f of liveFaces(om)) for (const c of m.faceCorners(f)) for (const x of m.cornerAttribute(c, 'uv')) if (!Number.isFinite(x)) out.nanUv++;
	return out;
}
/** the clean-result expectation: nothing broken, nothing degenerate, nothing flipped */
function expectClean(a, label = '') {
	expect(a.invalid, label + ' validate').toEqual([]);
	expect(a.zeroArea, label + ' zero-area faces').toEqual([]);
	expect(a.duplicate, label + ' duplicate faces').toEqual([]);
	expect(a.badTriCount, label + ' n-2 triangles').toEqual([]);
	expect(a.flippedTri, label + ' flipped triangles').toEqual([]);
	expect(a.overlapTri, label + ' overlapping triangles').toEqual([]);
	expect(a.report.windingConflicts, label + ' winding conflicts').toBe(0);
	expect(a.nanPos + a.nanUv, label + ' NaN').toBe(0);
}
/** signed volume of the output triangles */
function volume(om) {
	const { positions: p, count } = ops.opTriangles(om);
	let v = 0;
	for (let t = 0; t < count; t++) {
		const a = [p[t * 9], p[t * 9 + 1], p[t * 9 + 2]];
		const b = [p[t * 9 + 3], p[t * 9 + 4], p[t * 9 + 5]];
		const c = [p[t * 9 + 6], p[t * 9 + 7], p[t * 9 + 8]];
		v += dot(a, cross(b, c)) / 6;
	}
	return v;
}
/** total |area| of the faces with all vertices satisfying pred */
function areaWhere(om, pred) {
	let s = 0;
	for (const f of liveFaces(om)) if (om.mesh.faceVertices(f).every((v) => pred(posOf(om, v)))) s += len(newellOf(om, f));
	return s;
}


// ------------------------------------------------------------------------------------------ more helpers

const summ = (a) =>
	`inv=${a.invalid.length}${a.invalid.length ? '(' + a.invalid.slice(0, 2).join(';') + ')' : ''} zero=${a.zeroArea.length} dup=${a.duplicate.length} triCnt=${a.badTriCount.length} flipTri=${a.flippedTri.length} overlap=${a.overlapTri.length} wind=${a.report.windingConflicts} nmE=${a.report.nonManifoldEdges} nmV=${a.report.nonManifoldVertices} bnd=${a.report.boundaryEdges} wire=${a.report.wireEdges} iso=${a.report.isolatedVertices} eul=${a.report.euler} comp=${a.report.components} nan=${a.nanPos + a.nanUv}`;

const ek = (a, b) => edgeKey(keyOf(a), keyOf(b));
/** run the chain bevel on an op mesh's soup + stored partition; the result back as an op mesh */
function chain(om, keys, opts) {
	const tris = ops.toSoup(om);
	const faces = ops.opPartition(om, 'stored');
	const r = ops.bevelEdgeChains(tris, faces, keys, opts);
	return [ops.fromSoup(r.tris, r.faces), r];
}
const ringKeys = (pts) => pts.map((p, i) => ek(p, pts[(i + 1) % pts.length]));
/** a 2x2 quad grid around a centre vertex, the -z edge midpoint dented inward (the outline is concave there) */
function dentedFan(dent = 0.7) {
	const P = [
		[0, 0, 0],
		[1, 0, 0],
		[1, 0, 1],
		[0, 0, 1],
		[-1, 0, 1],
		[-1, 0, 0],
		[-1, 0, -1],
		[0, 0, -1 + dent],
		[1, 0, -1]
	];
	const F = [
		[0, 1, 2, 3].reverse(),
		[0, 3, 4, 5].reverse(),
		[0, 5, 6, 7].reverse(),
		[0, 7, 8, 1].reverse()
	];
	return { P, F };
}
const pairOf = (om, a, b) => [vertexAt(om, a), vertexAt(om, b)];
/** faces whose normal points against `dir` (a flat input facing `dir` must stay facing it) */
function againstDir(om, dir, faces = liveFaces(om)) {
	return faces.filter((f) => { const n = newellOf(om, f); return len(n) > 1e-9 && dot(n, dir) < 0; });
}
/** folded manifold edges: the two faces' normals more than ~150 deg apart */
function folds(om) {
	const m = om.mesh;
	let n = 0;
	for (const e of m.edgeIds()) {
		const fs = m.edgeFaces(e);
		if (fs.length !== 2) continue;
		const a = newellOf(om, fs[0]);
		const b = newellOf(om, fs[1]);
		if (len(a) < 1e-9 || len(b) < 1e-9) continue;
		if (dot(a, b) / len(a) / len(b) < -0.866) n++;
	}
	return n;
}
/** vertices whose corners carry more than one uv (a seam) */
function seamVerts(om) {
	const m = om.mesh;
	let n = 0;
	for (const v of m.vertexIds()) {
		const set = new Set(m.vertexCorners(v).map((c) => m.cornerAttribute(c, 'uv').map((x) => x.toFixed(5)).join(',')));
		if (set.size > 1) n++;
	}
	return n;
}
const ngonTri = () => ({
	P: [[0, 0, 0], [1, 0, -0.5], [2, 0, 0], [2, 0, 1], [1, 0, 1.5], [0, 0, 1], [3, 0, 0.5]],
	F: [[5, 4, 3, 2, 1, 0], [3, 6, 2]]
});

/** two L-shaped hexagon plates stacked (y = 0 facing down, y = 1 facing up): two separate shells to bridge */
function lPlates() {
	const L = (y) => [
		[0, y, 0],
		[2, y, 0],
		[2, y, 1],
		[1, y, 1],
		[1, y, 2],
		[0, y, 2]
	];
	return { P: [...L(0), ...L(1)], F: [[5, 4, 3, 2, 1, 0], [6, 7, 8, 9, 10, 11]] };
}
/** the closed fixture without some faces (an open hole to fill) */
const withoutFaces = (fx, drop) => ({ P: fx.P, F: fx.F.filter((_, i) => !drop.includes(i)) });
/** faces added by an op (IDs not live before) */
const newFaces = (om, before) => liveFaces(om).filter((f) => !before.has(f));
const faceArea = (om, faces) => faces.reduce((s, f) => s + len(newellOf(om, f)), 0);
/** every live face and vertex, to compare after an op (IDs never reused until compact) */
function snapshot(om) {
	const m = om.mesh;
	const faces = new Map(liveFaces(om).map((f) => [f, Array.from(m.faceVertices(f)).join(',') + '/' + m.fMat[f]]));
	const verts = new Map(Array.from(m.vertexIds()).map((v) => [v, keyOf(posOf(om, v))]));
	return { faces, verts };
}
/** faces of `snap` still live with the same corners + slot; vertices still live at the same place */
function kept(om, snap, faceIds, vertIds) {
	const now = snapshot(om);
	return {
		facesChanged: faceIds.filter((f) => now.faces.get(f) !== snap.faces.get(f)),
		vertsChanged: vertIds.filter((v) => now.verts.get(v) !== snap.verts.get(v))
	};
}
function uvBox(om, faces) {
	const b = [Infinity, Infinity, -Infinity, -Infinity];
	for (const f of faces)
		for (const c of om.mesh.faceCorners(f)) {
			const [u, v] = om.mesh.cornerAttribute(c, 'uv');
			b[0] = Math.min(b[0], u), b[1] = Math.min(b[1], v), b[2] = Math.max(b[2], u), b[3] = Math.max(b[3], v);
		}
	return b;
}
const near = (a, b, tol) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThan(tol);

// ======================================================================================== BUGS (red now)

describe('ops group A: bugs', () => {
	it.fails('BUG-A1: extrude with a negative distance winds every wall against its neighbours (cubeMesh, top -0.5)', () => {
		const c = cubeMesh();
		const om = build(c.P, c.F, { uv: 'world' });
		ops.extrudeRegion(om, trisFacing(om, [0, 1, 0]), [0, 1, 0], -0.5);
		const a = audit(om);
		expect(a.report.windingConflicts).toBe(0);
		near(volume(om), 0.5, 1e-6); // the cube with a 0.5-deep pocket
	});

	it.fails('BUG-A2: inset of a non-star n-gon (cShapedPrism top cap, centroid outside) flips ring quads and grows the cap', () => {
		const c = cShapedPrism();
		const om = build(c.P, c.F, { uv: 'world' });
		ops.insetRegion(om, trisFacing(om, [0, 1, 0]), 0.3);
		expect(audit(om).report.windingConflicts).toBe(0);
		near(areaWhere(om, (p) => p[1] === 1), 3.28, 1e-6); // an inset keeps the cap's footprint
	});

	it.fails('BUG-A3: inset of a region with a hole (gridPlane 3x3 minus the centre) flips the inner ring and covers the hole', () => {
		const g = gridPlane(3, 1, [[1, 1]]);
		const om = build(g.P, g.F, { uv: 'world' });
		ops.insetRegion(om, [...Array(om.view.count).keys()], 0.2);
		expect(audit(om).report.windingConflicts).toBe(0);
		near(areaWhere(om, () => true), 8, 1e-6);
	});

	it.fails('BUG-A4: edge bevel beside a concave n-gon offsets toward the face centroid, i.e. out of the face (cShapedPrism)', () => {
		const c = cShapedPrism();
		const om = build(c.P, c.F);
		const r = ops.bevelEdges(om, [ek([0, 1, 2.6], [2.6, 1, 2.6])], { width: 0.1 });
		expect(r.done).toBe(1);
		const a = audit(om);
		expect(a.report.windingConflicts).toBe(0);
		expect(a.zeroArea).toEqual([]);
		near(volume(om), 3.28, 0.05); // a 0.1 bevel removes ~0.013
	});

	it.fails('BUG-A5: vertex bevel at a reflex corner (lShapedPrism top (1,1,1)) caps the wrong way', () => {
		const c = lShapedPrism();
		const om = build(c.P, c.F);
		const r = ops.bevelVertices(om, [keyOf([1, 1, 1])], { width: 0.2 });
		expect(r.done).toBe(1);
		expect(audit(om).report.windingConflicts).toBe(0);
		near(volume(om), 3, 0.02);
	});

	it.fails('BUG-A6: fill of a non-star concave hole (cShapedPrism without its top) fans from a centroid outside the loop', () => {
		const om = build(...Object.values(withoutFaces(cShapedPrism(), [0])));
		const before = new Set(liveFaces(om));
		const r = ops.fillHole(om, ops.edgesOfKeys(om, [ek([0, 1, 0], [3, 1, 0])]));
		expect(r.ok).toBe(true);
		const cap = newFaces(om, before);
		expect(againstDir(om, [0, 1, 0], cap)).toEqual([]);
		near(faceArea(om, cap), 3.28, 1e-6);
		near(volume(om), 3.28, 1e-6);
	});

	it.fails('BUG-A7: dissolving edges into an L-shaped region stores an n-gon whose fan has a flipped triangle (gridPlane 3x3)', () => {
		const g = gridPlane(3);
		const om = build(g.P, g.F, { uv: 'world' });
		const r = ops.dissolveEdgeRegions(om, [pairOf(om, [1, 0, 0], [1, 0, 1]), pairOf(om, [0, 0, 1], [1, 0, 1])]);
		expect(r.ok).toBe(true);
		const a = audit(om);
		expect(a.flippedTri).toEqual([]);
		expect(a.overlapTri).toEqual([]);
	});

	it.fails('BUG-A8: dissolving edges into a U-shaped region falls back to a centroid hub fan that folds over (gridPlane 3x3)', () => {
		const g = gridPlane(3);
		const om = build(g.P, g.F);
		const r = ops.dissolveEdgeRegions(om, [
			pairOf(om, [1, 0, 0], [1, 0, 1]),
			pairOf(om, [2, 0, 0], [2, 0, 1]),
			pairOf(om, [0, 0, 1], [1, 0, 1]),
			pairOf(om, [2, 0, 1], [3, 0, 1])
		]);
		expect(r.ok).toBe(true);
		const a = audit(om);
		expect(againstDir(om, [0, 1, 0])).toEqual([]);
		expect(a.zeroArea).toEqual([]);
		near(areaWhere(om, () => true), 9, 1e-6);
	});

	it.fails('BUG-A9: bridging two concave loops pairs vertices by angle about the centre and twists walls (lPlates)', () => {
		const fx = lPlates();
		const om = build(fx.P, fx.F);
		const r = ops.bridgeRegions(om, trisWhere(om, (p) => p[1] === 0), trisWhere(om, (p) => p[1] === 1));
		expect(r.ok).toBe(true);
		const a = audit(om);
		expect(a.zeroArea).toEqual([]);
		expect(a.report.windingConflicts).toBe(0);
		// each wall joins a bottom vertex to the one straight above it: two distinct (x, z) columns per wall
		const twisted = liveFaces(om).filter((f) => new Set(om.mesh.faceVertices(f).map((v) => { const p = posOf(om, v); return p[0] + ',' + p[2]; })).size !== 2);
		expect(twisted).toEqual([]);
	});

	it.fails('BUG-A10: bridge of a piece with itself returns ok and deletes the face (cubeMesh top as both pieces)', () => {
		const c = cubeMesh();
		const om = build(c.P, c.F);
		const top = trisFacing(om, [0, 1, 0]);
		const r = ops.bridgeRegions(om, top, top);
		expect('error' in r).toBe(true);
		expect(om.mesh.topologyReport().closed).toBe(true);
	});

	it.fails('BUG-A11: vertex bevel refuses a flat interior vertex (gridPlane 3x3, valence 4) with a misleading reason', () => {
		const g = gridPlane(3);
		const om = build(g.P, g.F);
		const r = ops.bevelVertices(om, [keyOf([1, 0, 1])], { width: 0.2 });
		expect(r.done).toBe(1);
		expectClean(audit(om));
	});

	it.fails('BUG-A12: fill of an L-shaped hole puts the hub ON the reflex corner: two zero-area cap triangles (lShapedPrism)', () => {
		const om = build(...Object.values(withoutFaces(lShapedPrism(), [0])));
		const r = ops.fillHole(om, ops.edgesOfKeys(om, [ek([0, 1, 0], [2, 1, 0])]));
		expect(r.ok).toBe(true);
		expect(audit(om).zeroArea).toEqual([]);
	});

	it.fails('BUG-A13: single-edge bevel gives the strip a fixed 0..1 uv square: new seams on a seamless mesh (cubeMesh, world uv)', () => {
		const c = cubeMesh();
		const om = build(c.P, c.F, { uv: 'world' });
		const src = trisWhere(om, (p) => p[1] === 1 || p[2] === -0.5).map((t) => om.view.tFace[t]);
		const box = uvBox(om, src);
		const before = new Set(liveFaces(om));
		ops.bevelEdges(om, [ek([-0.5, 1, -0.5], [0.5, 1, -0.5])], { width: 0.1 });
		const nb = uvBox(om, newFaces(om, before));
		expect(nb[0]).toBeGreaterThanOrEqual(box[0] - 1e-6);
		expect(nb[2]).toBeLessThanOrEqual(box[2] + 1e-6);
		expect(seamVerts(om)).toBe(0);
	});

	it.fails('BUG-A14: chain bevel keeps the ORIGINAL corner uv at slid points: new seams on a seamless mesh (cubeMesh, world uv)', () => {
		const c = cubeMesh();
		const om = build(c.P, c.F, { uv: 'world' });
		const [out, r] = chain(om, [ek([-0.5, 1, -0.5], [0.5, 1, -0.5]), ek([0.5, 1, -0.5], [0.5, 1, 0.5])], { width: 0.1 });
		expect(r.done).toBe(2);
		expect(seamVerts(out)).toBe(0);
	});

	it.fails('BUG-A15: vertex bevel gives every cap corner one uv (a zero-area uv cap, seams) (cubeMesh, world uv)', () => {
		const c = cubeMesh();
		const om = build(c.P, c.F, { uv: 'world' });
		const r = ops.bevelVertices(om, [keyOf([0.5, 1, 0.5])], { width: 0.2 });
		expect(r.done).toBe(1);
		expect(seamVerts(om)).toBe(0);
	});

	it.fails('BUG-A16: dissolving the pole of a cone makes a second face on the base outline (poleCone(8))', () => {
		const c = poleCone(8);
		const om = build(c.P, c.F);
		const r = ops.dissolveVertices(om, [vertexAt(om, c.P[0])]);
		// correct: refuse (the result is a zero-volume pillow) or leave no duplicate face
		if (r.done) expect(audit(om).duplicate).toEqual([]);
		else expect(r.skipped).toBe(1);
	});

	it.fails('BUG-A17: solidify of a non-manifold fin is accepted and stores a face with a flipped triangle (finEdge)', () => {
		const fx = finEdge();
		const om = build(fx.P, fx.F);
		const r = ops.solidifyRegion(om, [...Array(om.view.count).keys()], { thickness: 0.1 });
		// correct: refuse a non-manifold selection, or produce faces with valid triangulations
		if (r.ok) expect(audit(om).flippedTri).toEqual([]);
		else expect(typeof r.error).toBe('string');
	});
});

// ============================================================================================== HOLDS

describe('holds', () => {
	describe('extrude', () => {
		const run = (fx, pick, dir, dist, opts) => {
			const om = build(fx.P, fx.F, opts);
			const tris = pick(om);
			ops.extrudeRegion(om, tris, dir ?? ops.averagedNormal(om, tris), dist);
			return om;
		};
		it('cube top +0.5: clean, closed, volume 1.5', () => {
			const om = run(cubeMesh(), (o) => trisFacing(o, [0, 1, 0]), [0, 1, 0], 0.5, { uv: 'world' });
			const a = audit(om);
			expectClean(a);
			expect(a.report.closed).toBe(true);
			near(volume(om), 1.5, 1e-9);
		});
		it('L-shaped (concave) cap: clean, volume 4.5', () => {
			const om = run(lShapedPrism(), (o) => trisFacing(o, [0, 1, 0]), [0, 1, 0], 0.5);
			expectClean(audit(om));
			near(volume(om), 4.5, 1e-9);
		});
		it('one triangle of a pole fan (poleCone 8): clean, closed', () => {
			const c = poleCone(8);
			const om = build(c.P, c.F);
			const f = liveFaces(om).find((x) => om.mesh.faceSize(x) === 3);
			const tris = [...Array(om.view.count).keys()].filter((t) => om.view.tFace[t] === f);
			ops.extrudeRegion(om, tris, ops.averagedNormal(om, tris), 0.3);
			const a = audit(om);
			expectClean(a);
			expect(a.report.closed).toBe(true);
		});
		it('a face on a non-manifold fin edge: no NEW non-manifold edge (finEdge)', () => {
			const om = run(finEdge(), (o) => trisWhere(o, (p) => p[1] === 0 && p[2] >= 0), [0, 1, 0], 0.3);
			const a = audit(om);
			expectClean(a);
			expect(a.report.nonManifoldEdges).toBe(1);
		});
		it('a region touching the open border (gridPlane corner cell): clean, border count unchanged', () => {
			const om = run(gridPlane(3), (o) => trisWhere(o, (p) => p[0] <= 1 && p[2] <= 1), [0, 1, 0], 0.4);
			const a = audit(om);
			expectClean(a);
			expect(a.report.boundaryEdges).toBe(12);
		});
		it('a region over two shells: both extruded, both closed', () => {
			const fx = joined(cubeMesh(), shifted(cubeMesh(), [3, 0, 0]));
			const om = run(fx, (o) => trisFacing(o, [0, 1, 0]), [0, 1, 0], 0.3);
			const a = audit(om);
			expectClean(a);
			expect(a.report.components).toBe(2);
			near(volume(om), 2.6, 1e-9);
		});
		it('a flipped neighbour next to the region: no new winding conflict', () => {
			const c = cubeMesh();
			const om = build(c.P, c.F.map((f, i) => (i === 2 ? f.slice().reverse() : f)));
			const w0 = om.mesh.topologyReport().windingConflicts;
			ops.extrudeRegion(om, trisFacing(om, [0, 1, 0]), [0, 1, 0], 0.3);
			expect(om.mesh.topologyReport().windingConflicts).toBe(w0);
		});
		it('zero distance leaves 4 zero-area walls (doubles, Blender-like); merge by distance cleans them', () => {
			const om = run(cubeMesh(), (o) => trisFacing(o, [0, 1, 0]), [0, 1, 0], 0);
			expect(audit(om).zeroArea.length).toBe(4);
			expect(ops.mergeByDistance(om, 0.001).ok).toBe(true);
			const a = audit(om);
			expectClean(a);
			expect(liveFaces(om).length).toBe(6);
		});
		it('IDs: every face and vertex off the region keeps its ID, corners, slot and position; walls take the region slot', () => {
			const c = cubeMesh();
			const om = build(c.P, c.F, { mats: c.F.map((_, i) => (i === 0 ? 1 : 0)) });
			const top = trisFacing(om, [0, 1, 0]);
			const topFaces = new Set(top.map((t) => om.view.tFace[t]));
			const snap = snapshot(om);
			const before = new Set(liveFaces(om));
			ops.extrudeRegion(om, top, [0, 1, 0], 0.3);
			const off = [...snap.faces.keys()].filter((f) => !topFaces.has(f));
			const bottomVerts = [...snap.verts.keys()].filter((v) => posOf(om, v)[1] === 0);
			const k = kept(om, snap, off, bottomVerts);
			expect(k).toEqual({ facesChanged: [], vertsChanged: [] });
			for (const f of newFaces(om, before)) expect(om.mesh.fMat[f]).toBe(1);
		});
	});

	describe('inset', () => {
		for (const [name, fx, area] of [
			['cube top', cubeMesh(), 1],
			['L-shaped (concave) cap', lShapedPrism(), 3],
			['8-gon cap with collinear corners', collinearPrism(), 4],
			['12-gon cylinder cap', cylinder(12), 3 * Math.sin(Math.PI / 6) * 2 * 1]
		])
			it(`${name}: clean, the cap footprint kept, no seams on a seamless mesh`, () => {
				const om = build(fx.P, fx.F, { uv: 'world' });
				ops.insetRegion(om, trisFacing(om, [0, 1, 0]), 0.3);
				expectClean(audit(om));
				near(areaWhere(om, (p) => p[1] === 1), area, 1e-6);
				expect(seamVerts(om)).toBe(0);
			});
		it('a region at the open border (gridPlane corner cell): clean', () => {
			const g = gridPlane(3);
			const om = build(g.P, g.F);
			ops.insetRegion(om, trisWhere(om, (p) => p[0] <= 1 && p[2] <= 1), 0.3);
			expectClean(audit(om));
			near(areaWhere(om, () => true), 9, 1e-6);
		});
		it('a non-planar quad: clean', () => {
			const om = build([[0, 0, 0], [1, 0.3, 0], [1, 0, 1], [0, 0.3, 1]], [[3, 2, 1, 0]]);
			ops.insetRegion(om, [0, 1], 0.3);
			expectClean(audit(om));
		});
	});

	describe('face bevel', () => {
		it('12-gon cap, 3 segments, world uv: clean and closed', () => {
			const c = cylinder(12);
			const om = build(c.P, c.F, { uv: 'world' });
			ops.bevelRegion(om, trisFacing(om, [0, 1, 0]), [0, 1, 0], { width: 0.1, segments: 3 });
			const a = audit(om);
			expectClean(a);
			expect(a.report.closed).toBe(true);
		});
		it('two shells at once: clean', () => {
			const fx = joined(cubeMesh(), shifted(cubeMesh(), [3, 0, 0]));
			const om = build(fx.P, fx.F);
			ops.bevelRegion(om, trisFacing(om, [0, 1, 0]), [0, 1, 0], { width: 0.1, segments: 2 });
			expectClean(audit(om));
		});
	});

	describe('edge bevel (single edge)', () => {
		const cases = [
			['cube top edge', () => cubeMesh(), [[-0.5, 1, -0.5], [0.5, 1, -0.5]], { width: 0.1 }],
			['cube top edge, 3 segments + profile', () => cubeMesh(), [[-0.5, 1, -0.5], [0.5, 1, -0.5]], { width: 0.1, segments: 3, profile: 0.5 }],
			['width 5 on a 1 m edge (clamped)', () => cubeMesh(), [[-0.5, 1, -0.5], [0.5, 1, -0.5]], { width: 5 }],
			['cylinder rim edge next to a 12-gon', () => cylinder(12), null, { width: 0.05 }],
			['cone base edge (one end valence 3, pole nearby)', () => poleCone(8), 'base', { width: 0.05 }],
			['cone spoke (ends at the pole)', () => poleCone(8), 'spoke', { width: 0.05 }],
			['L reflex top edge', () => lShapedPrism(), [[1, 1, 1], [2, 1, 1]], { width: 0.1 }],
			['L vertical reflex edge', () => lShapedPrism(), [[1, 0, 1], [1, 1, 1]], { width: 0.1 }],
			['thin box (0.02 wide) long edge, width 0.2', () => prism([[0, 0], [1, 0], [1, 0.02], [0, 0.02]]), [[0, 1, 0], [1, 1, 0]], { width: 0.2 }]
		];
		for (const [name, fx, edge, opts] of cases)
			it(`${name}: done, clean, closed`, () => {
				const c = fx();
				const e = edge === null ? [c.P[12], c.P[13]] : edge === 'base' ? [c.P[1], c.P[2]] : edge === 'spoke' ? [c.P[0], c.P[1]] : edge;
				const om = build(c.P, c.F);
				const v0 = volume(om);
				const r = ops.bevelEdges(om, [ek(e[0], e[1])], opts);
				expect(r.done).toBe(1);
				const a = audit(om);
				expectClean(a);
				expect(a.report.closed).toBe(true);
				// a bevel moves the volume by a sliver (out at a convex edge, in at a reflex one)
				expect(Math.abs(volume(om) - v0)).toBeLessThan(0.15 * v0);
			});
		it('two materials: the strip takes a slot of its two faces', () => {
			const c = cubeMesh();
			const om = build(c.P, c.F, { uv: 'perFace', mats: c.F.map((_, i) => i % 2) });
			const before = new Set(liveFaces(om));
			ops.bevelEdges(om, [ek([-0.5, 1, -0.5], [0.5, 1, -0.5])], { width: 0.1 });
			expectClean(audit(om));
			for (const f of newFaces(om, before)) expect([0, 1]).toContain(om.mesh.fMat[f]);
		});
		it('IDs: the faces off the bevel (bottom, back) keep ID, corners and slot', () => {
			const c = cubeMesh();
			const om = build(c.P, c.F);
			const snap = snapshot(om);
			const off = [...snap.faces.keys()].filter((f) => om.mesh.faceVertices(f).every((v) => posOf(om, v)[1] === 0 || posOf(om, v)[2] === 0.5));
			expect(off.length).toBe(2);
			ops.bevelEdges(om, [ek([-0.5, 1, -0.5], [0.5, 1, -0.5])], { width: 0.1 });
			expect(kept(om, snap, off, []).facesChanged).toEqual([]);
		});
		it('refusals: a fin edge (3 faces) and a second edge sharing a moved corner (the run goes to the chain bevel)', () => {
			const f = finEdge();
			const om = build(f.P, f.F);
			expect(ops.bevelEdges(om, [ek([0, 0, 0], [1, 0, 0])], { width: 0.1 })).toEqual({ done: 0, refusedValence: 0, refusedBorder: 1 });
			const c = cubeMesh();
			const o2 = build(c.P, c.F);
			const r = ops.bevelEdges(o2, [ek([-0.5, 1, -0.5], [0.5, 1, -0.5]), ek([0.5, 1, -0.5], [0.5, 1, 0.5])], { width: 0.1 });
			expect(r).toEqual({ done: 1, refusedValence: 0, refusedBorder: 1 });
			expectClean(audit(o2));
		});
	});

	describe('vertex bevel', () => {
		for (const [name, fx, at, opts] of [
			['cube corner (valence 3)', () => cubeMesh(), () => [0.5, 1, 0.5], { width: 0.2 }],
			['cube corner, 3 segments + profile', () => cubeMesh(), () => [0.5, 1, 0.5], { width: 0.2, segments: 3, profile: 0.5 }],
			['cone pole valence 8', () => poleCone(8), () => [0, 1.5, 0], { width: 0.2 }],
			['cone pole valence 5', () => poleCone(5), () => [0, 1.5, 0], { width: 0.2 }]
		])
			it(`${name}: done, clean, closed`, () => {
				const c = fx();
				const om = build(c.P, c.F);
				expect(ops.bevelVertices(om, [keyOf(at())], opts).done).toBe(1);
				const a = audit(om);
				expectClean(a);
				expect(a.report.closed).toBe(true);
			});
		it('a border vertex is skipped (documented: open corner)', () => {
			const g = gridPlane(3);
			const om = build(g.P, g.F);
			expect(ops.bevelVertices(om, [keyOf([1, 0, 0])], { width: 0.2 })).toMatchObject({ done: 0, skipped: 1 });
		});
	});

	describe('chain bevel', () => {
		const cases = [
			['cube top loop', () => cubeMesh(), () => ringKeys([[-0.5, 1, -0.5], [0.5, 1, -0.5], [0.5, 1, 0.5], [-0.5, 1, 0.5]]), { width: 0.1 }, 4],
			['two cube edges, 3 segments + profile', () => cubeMesh(), () => [ek([-0.5, 1, -0.5], [0.5, 1, -0.5]), ek([0.5, 1, -0.5], [0.5, 1, 0.5])], { width: 0.1, segments: 3, profile: 0.5 }, 2],
			['L top loop (reflex corner)', () => lShapedPrism(), () => ringKeys([[0, 1, 0], [2, 1, 0], [2, 1, 1], [1, 1, 1], [1, 1, 2], [0, 1, 2]]), { width: 0.1 }, 6],
			['C top loop (non-star cap)', () => cShapedPrism(), () => ringKeys([[0, 1, 0], [3, 1, 0], [3, 1, 3], [0, 1, 3], [0, 1, 2.6], [2.6, 1, 2.6], [2.6, 1, 0.4], [0, 1, 0.4]]), { width: 0.1 }, 8],
			['12-gon rim loop', () => cylinder(12), (c) => ringKeys(c.P.slice(12)), { width: 0.05 }, 12],
			['two spokes at a pole', () => poleCone(8), (c) => [ek(c.P[0], c.P[1]), ek(c.P[0], c.P[5])], { width: 0.05 }, 2],
			['a 90 deg turn down a vertical edge', () => cubeMesh(), () => [ek([-0.5, 1, -0.5], [0.5, 1, -0.5]), ek([0.5, 1, -0.5], [0.5, 0, -0.5])], { width: 0.1 }, 2],
			['thin box top loop (width clamped)', () => prism([[0, 0], [1, 0], [1, 0.02], [0, 0.02]]), () => ringKeys([[0, 1, 0], [1, 1, 0], [1, 1, 0.02], [0, 1, 0.02]]), { width: 0.2 }, 4]
		];
		for (const [name, fx, keys, opts, done] of cases)
			it(`${name}: all done, clean, closed`, () => {
				const c = fx();
				const om = build(c.P, c.F, { mats: c.F.map((_, i) => i % 2) });
				const [out, r] = chain(om, keys(c), opts);
				expect(r.done).toBe(done);
				const a = audit(out);
				expectClean(a);
				expect(a.report.closed).toBe(true);
			});
	});

	describe('bridge', () => {
		it('two cubes facing: one closed shell, volume = both cubes + the tunnel', () => {
			const fx = joined(cubeMesh(), shifted(cubeMesh(), [3, 0, 0]));
			const om = build(fx.P, fx.F, { uv: 'world' });
			const r = ops.bridgeRegions(om, trisWhere(om, (p) => p[0] === 0.5), trisWhere(om, (p) => p[0] === 2.5));
			expect(r).toEqual({ ok: true, walls: 4 });
			const a = audit(om);
			expectClean(a);
			expect(a.report.closed).toBe(true);
			near(volume(om), 4, 1e-9);
		});
		for (const [name, fx, vol] of [
			['cube', cubeMesh(), 0.64],
			['8-gon cylinder', cylinder(8), null]
		])
			it(`a hole through one shell (${name}: inset both caps, bridge them): clean, closed, genus 1`, () => {
				const om = build(fx.P, fx.F);
				const top = trisFacing(om, [0, 1, 0]);
				const bot = trisFacing(om, [0, -1, 0]);
				ops.insetRegion(om, top, 0.4);
				ops.insetRegion(om, bot, 0.4);
				expect(ops.bridgeRegions(om, top, bot).ok).toBe(true);
				const a = audit(om);
				expectClean(a);
				expect(a.report.closed).toBe(true);
				expect(a.report.euler).toBe(0);
				if (vol !== null) near(volume(om), vol, 1e-9);
				expect(volume(om)).toBeGreaterThan(0);
			});
		it('loops of different counts (4 vs 8) are refused with a sentence that names both counts (documented)', () => {
			const fx = joined(cubeMesh(), shifted(cylinder(8, 0.5), [0, 3, 0]));
			const om = build(fx.P, fx.F);
			const r = ops.bridgeRegions(om, trisWhere(om, (p) => p[1] === 1 && p[0] <= 0.5), trisWhere(om, (p) => p[1] === 3));
			expect(r).toEqual({ error: 'Bridge needs matching edge counts (4 vs 8)' });
		});
		it('two plates facing the same way vs opposite ways: both bridge clean (an open tube)', () => {
			for (const flip of [false, true]) {
				const b = gridPlane(1);
				const fx = joined(gridPlane(1), shifted({ P: b.P, F: flip ? b.F.map((f) => f.slice().reverse()) : b.F }, [0, 1, 0]));
				const om = build(fx.P, fx.F);
				expect(ops.bridgeRegions(om, trisWhere(om, (p) => p[1] === 0), trisWhere(om, (p) => p[1] === 1)).ok).toBe(true);
				const a = audit(om);
				expectClean(a);
				expect(a.report.boundaryEdges).toBe(8);
			}
		});
	});

	describe('fill', () => {
		for (const [name, fx, drop, edge, area] of [
			['cube top hole', cubeMesh(), [0], [[-0.5, 1, -0.5], [0.5, 1, -0.5]], 1],
			['12-gon hole', cylinder(12), [0], 'rim', 3],
			['8-gon hole with collinear corners', collinearPrism(), [0], [[-1, 1, -1], [0, 1, -1]], 4]
		])
			it(`${name}: closed again, cap faces up, cap area right`, () => {
				const om = build(...Object.values(withoutFaces(fx, drop)));
				const before = new Set(liveFaces(om));
				const e = edge === 'rim' ? [fx.P[12], fx.P[13]] : edge;
				const r = ops.fillHole(om, ops.edgesOfKeys(om, [ek(e[0], e[1])]));
				expect(r.ok).toBe(true);
				const a = audit(om);
				expectClean(a);
				expect(a.report.closed).toBe(true);
				const cap = newFaces(om, before);
				expect(againstDir(om, [0, 1, 0], cap)).toEqual([]);
				near(faceArea(om, cap), area, 1e-6);
			});
		for (const [name, skip, edge] of [
			['grid hole', [[1, 1]], [[1, 0, 1], [2, 0, 1]]],
			['grid L hole (3 cells)', [[1, 1], [2, 1], [1, 2]], [[1, 0, 1], [2, 0, 1]]],
			['figure-eight (two holes touching at a vertex): fills the picked one', [[1, 1], [2, 2]], [[1, 0, 1], [2, 0, 1]]]
		])
			it(`${name}: clean, cap faces up`, () => {
				const g = gridPlane(4, 1, skip);
				const om = build(g.P, g.F);
				const before = new Set(liveFaces(om));
				expect(ops.fillHole(om, ops.edgesOfKeys(om, [ek(edge[0], edge[1])])).ok).toBe(true);
				expectClean(audit(om));
				expect(againstDir(om, [0, 1, 0], newFaces(om, before))).toEqual([]);
			});
	});

	describe('dissolve', () => {
		it('vertices: dented 2x2 fan centre (concave union) -> one clean 8-gon', () => {
			const d = dentedFan();
			const om = build(d.P, d.F);
			expect(ops.dissolveVertices(om, [vertexAt(om, [0, 0, 0])]).done).toBe(1);
			expectClean(audit(om));
			expect(liveFaces(om).map((f) => om.mesh.faceSize(f))).toEqual([8]);
		});
		for (const [name, fx, at, faces, uv] of [
			['cube corner (valence 3): closed', () => cubeMesh(), [0.5, 1, 0.5], 4, 'none'],
			['collinear vertex (valence 2) leaves both faces', () => collinearPrism(), [0, 1, -1], 8, 'none'],
			['grid border vertex leaves the border', () => gridPlane(3), [1, 0, 0], 8, 'none'],
			['grid interior vertex, world uv: no seams', () => gridPlane(3), [1, 0, 1], 6, 'world'],
			['vertex on a hole corner', () => gridPlane(3, 1, [[1, 1]]), [1, 0, 1], 6, 'none']
		])
			it(`vertices: ${name}`, () => {
				const c = fx();
				const om = build(c.P, c.F, { uv });
				expect(ops.dissolveVertices(om, [vertexAt(om, at)]).done).toBe(1);
				expectClean(audit(om));
				expect(liveFaces(om).length).toBe(faces);
				if (uv === 'world') expect(seamVerts(om)).toBe(0);
			});
		it('vertices: a fin vertex and a bow-tie vertex are skipped, nothing changes', () => {
			for (const fx of [finEdge(), bowTie()]) {
				const om = build(fx.P, fx.F);
				const n = liveFaces(om).length;
				expect(ops.dissolveVertices(om, [vertexAt(om, [0, 0, 0])])).toEqual({ done: 0, skipped: 1 });
				expect(liveFaces(om).length).toBe(n);
			}
		});
		it('edge regions: n-gon | triangle -> one 7-gon, uv kept, no seams', () => {
			const d = ngonTri();
			const om = build(d.P, d.F, { uv: 'world' });
			expect(ops.dissolveEdgeRegions(om, [pairOf(om, [2, 0, 0], [2, 0, 1])])).toMatchObject({ ok: true, faces: 1 });
			expectClean(audit(om));
			expect(liveFaces(om).map((f) => om.mesh.faceSize(f))).toEqual([7]);
			expect(seamVerts(om)).toBe(0);
		});
		it('edge regions: all 4 edges round a grid vertex -> one face, clean', () => {
			const g = gridPlane(3);
			const om = build(g.P, g.F);
			const ps = [[0, 0, 1], [2, 0, 1], [1, 0, 0], [1, 0, 2]].map((p) => pairOf(om, [1, 0, 1], p));
			expect(ops.dissolveEdgeRegions(om, ps)).toMatchObject({ ok: true, dissolved: 4, faces: 1 });
			expectClean(audit(om));
		});
		it('edge regions: across two material slots and across a uv seam (the op takes them; the kernel dissolveEdge would refuse)', () => {
			for (const opts of [{ mats: gridPlane(3).F.map((_, i) => i % 2) }, { uv: 'perFace' }]) {
				const g = gridPlane(3);
				const om = build(g.P, g.F, opts);
				expect(ops.dissolveEdgeRegions(om, [pairOf(om, [1, 0, 0], [1, 0, 1])])).toMatchObject({ ok: true, faces: 1 });
				expectClean(audit(om));
			}
		});
		it('edge regions: the ring round a hole is refused with a sentence that says what to do (documented)', () => {
			const g = gridPlane(3, 1, [[1, 1]]);
			const om = build(g.P, g.F);
			const ps = [
				[[1, 0, 0], [1, 0, 1]], [[2, 0, 0], [2, 0, 1]], [[1, 0, 2], [1, 0, 3]], [[2, 0, 2], [2, 0, 3]],
				[[0, 0, 1], [1, 0, 1]], [[0, 0, 2], [1, 0, 2]], [[2, 0, 1], [3, 0, 1]], [[2, 0, 2], [3, 0, 2]]
			].map(([a, b]) => pairOf(om, a, b));
			const r = ops.dissolveEdgeRegions(om, ps);
			expect(r.error).toMatch(/hole in it \(leave one edge of the ring\)/);
		});
		it('edge regions: a model corner is refused with a sentence (documented)', () => {
			const c = collinearPrism();
			const om = build(c.P, c.F);
			expect(ops.dissolveEdgeRegions(om, [pairOf(om, [0, 1, -1], [1, 1, -1])]).error).toMatch(/TWO COPLANAR faces/);
		});
		it('edge regions: IDs of the faces off the region survive', () => {
			const g = gridPlane(3);
			const om = build(g.P, g.F);
			const snap = snapshot(om);
			const off = [...snap.faces.keys()].filter((f) => om.mesh.faceVertices(f).some((v) => posOf(om, v)[2] >= 2));
			ops.dissolveEdgeRegions(om, [pairOf(om, [1, 0, 0], [1, 0, 1])]);
			expect(kept(om, snap, off, [...snap.verts.keys()]).facesChanged).toEqual([]);
			expect(kept(om, snap, off, [...snap.verts.keys()]).vertsChanged).toEqual([]);
		});
	});

	describe('merge by distance / delete / solidify', () => {
		it('merge collapses a thin quad strip (0.0005 wide) and leaves the two big quads clean', () => {
			const P = [[0, 0, 0], [1, 0, 0], [2, 0, 0], [0, 0, 0.0005], [1, 0, 0.0005], [2, 0, 0.0005], [0, 0, 1], [1, 0, 1], [2, 0, 1]];
			const om = build(P, [[0, 3, 4, 1], [1, 4, 5, 2], [3, 6, 7, 4], [4, 7, 8, 5]]);
			expect(ops.mergeByDistance(om, 0.001)).toMatchObject({ ok: true, dropped: 4 });
			expectClean(audit(om));
			expect(liveFaces(om).length).toBe(2);
		});
		it('merge collapsing an n-gon edge keeps it closed and clean', () => {
			const c = collinearPrism();
			const P = c.P.map((p) => (p[0] === 0 && p[2] === -1 ? [0.9995, p[1], -1] : p));
			const om = build(P, c.F);
			expect(ops.mergeByDistance(om, 0.001).ok).toBe(true);
			const a = audit(om);
			expectClean(a);
			expect(a.report.closed).toBe(true);
		});
		it('delete leaves no wire edge or isolated vertex (cube top, grid all but one, cone fan)', () => {
			for (const [fx, pick] of [
				[cubeMesh(), (om) => trisFacing(om, [0, 1, 0])],
				[gridPlane(3), (om) => trisWhere(om, (p) => !(p[0] <= 1 && p[2] <= 1))],
				[poleCone(8), (om) => [...Array(om.view.count).keys()].filter((t) => om.mesh.faceSize(om.view.tFace[t]) === 3)]
			]) {
				const om = build(fx.P, fx.F);
				ops.deleteTriangles(om, pick(om));
				const a = audit(om);
				expectClean(a);
				expect(a.report.wireEdges + a.report.isolatedVertices).toBe(0);
			}
		});
		it('solidify a grid and a grid with a hole: closed slabs', () => {
			for (const [g, eul] of [[gridPlane(3), 2], [gridPlane(3, 1, [[1, 1]]), 0]]) {
				const om = build(g.P, g.F, { uv: 'world' });
				expect(ops.solidifyRegion(om, [...Array(om.view.count).keys()], { thickness: 0.1 }).ok).toBe(true);
				const a = audit(om);
				expectClean(a);
				expect(a.report.closed).toBe(true);
				expect(a.report.euler).toBe(eul);
			}
		});
	});
});
