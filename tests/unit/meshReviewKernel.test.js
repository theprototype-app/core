// @ts-nocheck: fixture meshes built ad hoc (the checkJs rule for test fixtures)
// fw-mesh-review (design review scout): geometry probes of the headless mesh kernel at v1.92.1.
// Every `BUG-K<n>` test asserts the CORRECT behaviour and is RED at this commit; a fix lane turns it green.
// The `holds` block keeps the probes that passed, short. Timings are logged, never asserted, except BUG-K10's ratio.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
	MeshKernel,
	NONE,
	SpatialHash,
	triangulatePolygon,
	fromArrays,
	toArrays,
	toMeshGeo,
	fromMeshGeo
} from '$lib/meshKernel/index.js';
import { toBufferGeometry } from '$lib/meshKernel/three.js';

const KERNEL_PATH = fileURLToPath(new URL('../../src/lib/meshKernel/kernel.js', import.meta.url));

// ---- fixtures: each function IS the reproducing scene -------------------------------------------

/** one face that visits vertex a twice (two triangles touching at a): [a,b,c,a,d,e] */
function pinchedHexagon() {
	const m = new MeshKernel();
	const a = m.addVertex(0, 0, 0);
	const b = m.addVertex(1, -0.5, 0);
	const c = m.addVertex(1, 0.5, 0);
	const d = m.addVertex(-1, 0.5, 0);
	const e = m.addVertex(-1, -0.5, 0);
	const f = m.addFace([a, b, c, a, d, e]);
	return { m, a, b, c, d, e, f };
}

/** the same pinched face as face 0, plus an ordinary triangle as face 1 (IDs 0 and 1) */
function pinchedPlusTriangle() {
	const s = pinchedHexagon();
	const g = s.m.addVertex(5, 0, 0);
	const h = s.m.addVertex(6, 0, 0);
	const i = s.m.addVertex(5, 1, 0);
	const t = s.m.addFace([g, h, i]);
	return { ...s, t };
}

/** a degenerate quad (consecutive repeat: a welded sliver) as face 0 and a triangle as face 1 */
function degenerateQuadPlusTriangle() {
	const m = new MeshKernel();
	const a = m.addVertex(0, 0, 0);
	const b = m.addVertex(1, 0, 0);
	const c = m.addVertex(1, 1, 0);
	const d = m.addVertex(3, 0, 0);
	const e = m.addVertex(4, 0, 0);
	const g = m.addVertex(3, 1, 0);
	const f0 = m.addFace([a, a, b, c]);
	const f1 = m.addFace([d, e, g]);
	return { m, f0, f1 };
}

/** two triangles sharing only a vertex */
function bowTie() {
	const m = new MeshKernel();
	const o = m.addVertex(0, 0, 0);
	const v = [m.addVertex(1, -0.5, 0), m.addVertex(1, 0.5, 0), m.addVertex(-1, 0.5, 0), m.addVertex(-1, -0.5, 0)];
	m.addFace([o, v[0], v[1]]);
	m.addFace([o, v[2], v[3]]);
	return { m, o };
}

/** three triangles on one edge (0-1): a non-manifold fin */
function threeFinFan() {
	const m = new MeshKernel({ attributes: { uv: 2 } });
	const a = m.addVertex(0, 0, 0);
	const b = m.addVertex(0, 0, 1);
	const p = [m.addVertex(1, 0, 0.5), m.addVertex(-0.5, 0.87, 0.5), m.addVertex(-0.5, -0.87, 0.5)];
	for (const x of p) m.addFace([a, b, x], { attrs: { uv: [0, 0, 0, 1, 1, 0.5] } });
	return { m, a, b };
}

/** a closed tetrahedron, outward wound */
function tetrahedron() {
	const m = new MeshKernel();
	const v = [m.addVertex(0, 0, 0), m.addVertex(1, 0, 0), m.addVertex(0, 1, 0), m.addVertex(0, 0, 1)];
	m.addFace([v[0], v[2], v[1]]);
	m.addFace([v[0], v[1], v[3]]);
	m.addFace([v[0], v[3], v[2]]);
	m.addFace([v[1], v[2], v[3]]);
	return { m, v };
}

/** one quad; with `normals`, per-corner normals bent 90 degrees across it (+x on the left, +y on the right) */
function bentQuad() {
	const m = new MeshKernel({ attributes: { normal: 3 } });
	const v = [m.addVertex(0, 0, 0), m.addVertex(1, 0, 0), m.addVertex(1, 1, 0), m.addVertex(0, 1, 0)];
	const f = m.addFace(v, { attrs: { normal: [1, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0] } });
	return { m, v, f };
}

/** a flat quad with honest +z normals at every corner */
function flatQuadWithNormals() {
	const m = new MeshKernel({ attributes: { normal: 3 } });
	const v = [m.addVertex(0, 0, 0), m.addVertex(1, 0, 0), m.addVertex(1, 1, 0), m.addVertex(0, 1, 0)];
	const f = m.addFace(v, { attrs: { normal: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1] } });
	return { m, v, f };
}

/** a single quad (the diagonal-merge scene) */
function lonelyQuad() {
	const m = new MeshKernel();
	const v = [m.addVertex(0, 0, 0), m.addVertex(1, 0, 0), m.addVertex(1, 1, 0), m.addVertex(0, 1, 0)];
	const f = m.addFace(v);
	return { m, v, f };
}

/** two triangles; the source groups cover only the first (three never draws the second) */
function hiddenSecondTriangle() {
	return fromArrays({
		positions: [0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 2, 1, 0],
		groups: [{ start: 0, count: 3, materialIndex: 0 }]
	});
}

/** one triangle drawn by two overlapping groups (three draws it with BOTH slots) */
function overlappingGroups() {
	return fromArrays({
		positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
		groups: [
			{ start: 0, count: 3, materialIndex: 0 },
			{ start: 0, count: 3, materialIndex: 1 }
		]
	});
}

/** a triangle plus a wire edge and an isolated vertex */
function triangleWithWireAndLoose() {
	const m = new MeshKernel();
	const v = [m.addVertex(0, 0, 0), m.addVertex(1, 0, 0), m.addVertex(0, 1, 0), m.addVertex(5, 5, 5), m.addVertex(6, 6, 6)];
	m.addFace([v[0], v[1], v[2]]);
	m.addEdge(v[0], v[3]);
	return { m, v };
}

/** a square with a zero-width spike out of its top edge: corners 3 and 5 sit on one point */
const spikePolygon = () => [[0, 0], [2, 0], [2, 2], [1, 2], [1, 5], [1, 2], [0, 2]];
/** a square with a slit down from the top: corners 3 and 5 coincide (a keyhole seam) */
const slitPolygon = () => [[0, 0], [4, 0], [4, 4], [2, 4], [2, 2], [2, 4], [0, 4]];
/** a polygon that walks back along its own base: corner 4 lies on corner 1 */
const backtrackPolygon = () => [[0, 0], [1, 0], [2, 0], [2, 1], [1, 0], [0, 1]];

/** a strip of quads twisted once (a Mobius band) */
function mobiusStrip(n = 8) {
	const m = new MeshKernel();
	const top = [];
	const bot = [];
	for (let i = 0; i < n; i++) {
		const t = (i / n) * Math.PI * 2;
		const w = Math.cos(t / 2) * 0.3;
		const h = Math.sin(t / 2) * 0.3;
		const r = 2;
		top.push(m.addVertex((r + w) * Math.cos(t), (r + w) * Math.sin(t), h));
		bot.push(m.addVertex((r - w) * Math.cos(t), (r - w) * Math.sin(t), -h));
	}
	for (let i = 0; i < n - 1; i++) m.addFace([bot[i], bot[i + 1], top[i + 1], top[i]]);
	m.addFace([bot[n - 1], top[0], bot[0], top[n - 1]]); // the twist: top and bottom swap
	return m;
}

/** an indexed triangle grid of (n x n) quads, 2 triangles each, through the import */
function triGrid(n) {
	const positions = [];
	for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) positions.push(x, y, 0);
	const index = new Uint32Array(n * n * 6);
	let k = 0;
	for (let y = 0; y < n; y++)
		for (let x = 0; x < n; x++) {
			const a = y * (n + 1) + x;
			const b = a + 1;
			const c = a + n + 1;
			const d = c + 1;
			index.set([a, b, d, a, d, c], k);
			k += 6;
		}
	return fromArrays({ positions: new Float32Array(positions), index }).mesh;
}

/** the U-shaped 8-gon: front, top and back of a box dissolved into one face, open at the bottom */
function uStrip() {
	const m = new MeshKernel();
	const p = [
		[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], // front (z = 0)
		[1, 1, 1], [0, 1, 1], // top back edge
		[1, 0, 1], [0, 0, 1] // back bottom
	];
	const v = p.map((q) => m.addVertex(...q));
	m.addFace([v[0], v[1], v[2], v[3]]); // front, normal -z... winding only needs to be consistent
	m.addFace([v[3], v[2], v[4], v[5]]); // top
	m.addFace([v[5], v[4], v[6], v[7]]); // back
	return { m, v };
}

// ---- small helpers -------------------------------------------------------------------------------

/** signed areas of a 2D triangulation relative to the polygon's orientation */
function triangulationStats(pts) {
	const n = pts.length;
	const coords = new Float64Array(n * 3);
	pts.forEach((p, i) => {
		coords[i * 3] = p[0];
		coords[i * 3 + 1] = p[1];
	});
	const t = triangulatePolygon(coords, n);
	let area = 0;
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n;
		area += (pts[i][0] * pts[j][1] - pts[j][0] * pts[i][1]) / 2;
	}
	let flipped = 0;
	let covered = 0;
	for (let k = 0; k < t.length; k += 3) {
		const [a, b, c] = [pts[t[k]], pts[t[k + 1]], pts[t[k + 2]]];
		const s = ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
		if (s * Math.sign(area) < -1e-12) flipped++;
		covered += Math.abs(s);
	}
	return { triangles: t.length / 3, area, covered, flipped };
}

const len3 = (a) => Math.hypot(a[0], a[1], a[2]);

/** run a snippet in a child node with a deadline: { timedOut, stdout } */
function runWithDeadline(code, ms = 4000) {
	const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { timeout: ms, encoding: 'utf8' });
	return { timedOut: r.error?.code === 'ETIMEDOUT' || r.signal === 'SIGTERM', stdout: r.stdout, stderr: r.stderr };
}

/** a face whose corner list walks one edge twice (both directions): zero area by construction */
function faceUsesAnEdgeTwice(m, f) {
	const edges = m.faceEdges(f);
	return new Set(edges).size !== edges.length;
}

// ---- the bugs (red at v1.92.1) -------------------------------------------------------------------

describe('bugs', () => {
	it.fails('BUG-K3: splitFace on a pinched face accepts two corners that are neighbours through the repeated vertex and makes a manifold disk non-manifold', () => {
		const { m, a, c, f } = pinchedHexagon();
		// a sits at corners 0 and 3; c (corner 2) is the neighbour of the SECOND a. indexOf only sees the first.
		let threw = false;
		try {
			m.splitFace(f, a, c);
		} catch {
			threw = true;
		}
		expect(m.validate()).toEqual([]);
		// correct: refuse (they are neighbours), so the side c-a stays a boundary edge used once
		expect({ threw, valenceCA: m.edgeValence(m.findEdge(a, c)) }).toEqual({ threw: true, valenceCA: 1 });
	});

	it.fails('BUG-K2: fromMeshGeo with ids throws when a stored face falls back to triangles (pinched face) and a later face ID is taken', () => {
		const { m, f, t } = pinchedPlusTriangle();
		const msg = toMeshGeo(m, { ids: true });
		let rebuilt = null;
		let error = null;
		try {
			rebuilt = fromMeshGeo(structuredClone(msg)).mesh;
		} catch (e) {
			error = String(e.message);
		}
		expect(error).toBe(null);
		expect(Array.from(rebuilt.faceIds())).toEqual([f, t]);
	});

	it.fails('BUG-K2b: fromMeshGeo with ids throws the same way on a degenerate quad (a welded sliver kept for output)', () => {
		const { m, f0, f1 } = degenerateQuadPlusTriangle();
		const sent = Array.from(m.faceIds({ degenerate: true }));
		const msg = toMeshGeo(m, { ids: true });
		let error = null;
		let got = null;
		try {
			got = Array.from(fromMeshGeo(structuredClone(msg)).mesh.faceIds({ degenerate: true }));
		} catch (e) {
			error = String(e.message);
		}
		expect({ error, got }).toEqual({ error: null, got: sent });
		expect(sent).toEqual([f0, f1]);
	});

	it.fails('BUG-K6: toMeshGeo -> fromMeshGeo draws a triangle no group covered (slot -1 becomes slot 0)', () => {
		const { mesh } = hiddenSecondTriangle();
		expect(Array.from(mesh.faceIds()).map((f) => mesh.faceMaterial(f))).toEqual([0, -1]);
		const back = fromMeshGeo(structuredClone(toMeshGeo(mesh))).mesh;
		expect(Array.from(back.faceIds()).map((f) => back.faceMaterial(f))).toEqual([0, -1]);
	});

	it.fails('BUG-K5: triangulatePolygon flips a triangle on a square with a zero-width spike (a valid triangulation exists)', () => {
		expect(triangulationStats(spikePolygon())).toMatchObject({ flipped: 0, covered: 4 });
	});

	it.fails('BUG-K5b: ... and on a slit (keyhole) square and a polygon that backtracks along its base', () => {
		expect(triangulationStats(slitPolygon())).toMatchObject({ flipped: 0, covered: 16 });
		expect(triangulationStats(backtrackPolygon())).toMatchObject({ flipped: 0, covered: 1 });
	});

	it.fails('BUG-K4: mergeVertices across a quad diagonal keeps a zero-area face that walks one edge twice', () => {
		const { m, v, f } = lonelyQuad();
		m.mergeVertices(v[0], v[2]);
		expect(m.validate()).toEqual([]);
		// correct: the quad collapses to two 2-gons and goes (Blender's rule); at the least no face walks an edge twice
		const bad = Array.from(m.faceIds()).filter((g) => faceUsesAnEdgeTwice(m, g));
		expect({ alive: m.hasFace(f), bad }).toEqual({ alive: false, bad: [] });
	});

	it.fails('BUG-K9: topologyReport calls a face that visits a vertex twice manifold (the pinch is a non-manifold vertex)', () => {
		const { m } = pinchedHexagon();
		const r = m.topologyReport();
		expect({ nonManifoldVertices: r.nonManifoldVertices, manifold: r.manifold }).toEqual({
			nonManifoldVertices: 1,
			manifold: false
		});
	});

	it.fails('BUG-K7: flipFace reverses the winding but leaves the corner normals pointing the old way', () => {
		const { m, f } = flatQuadWithNormals();
		m.flipFace(f);
		const fn = m.faceNormal(f);
		expect(fn[2]).toBeCloseTo(-1, 9);
		const zs = m.faceCorners(f).map((c) => m.cornerAttribute(c, 'normal')[2]);
		expect(zs).toEqual([-1, -1, -1, -1]);
	});

	it.fails('BUG-K8: splitEdge lerps corner normals without renormalising (a 90 degree bend gives length 0.707)', () => {
		const { m, v } = bentQuad();
		const { vertex } = m.splitEdge(m.findEdge(v[0], v[1]));
		const c = m.vertexCorners(vertex)[0];
		expect(len3(m.cornerAttribute(c, 'normal'))).toBeCloseTo(1, 6);
	});

	it.fails('BUG-K11: toArrays / toMeshGeo silently drop a wire edge and an isolated vertex (toTransfer keeps them)', () => {
		const { m } = triangleWithWireAndLoose();
		const back = fromMeshGeo(structuredClone(toMeshGeo(m, { ids: true }))).mesh;
		expect({ vertices: back.stats().vertices, edges: back.stats().edges }).toEqual({
			vertices: m.stats().vertices,
			edges: m.stats().edges
		});
	});

	it.fails('BUG-K12: a triangle drawn by two overlapping groups comes back drawn by one', () => {
		const { mesh } = overlappingGroups();
		const groups = toArrays(mesh).groups;
		expect(groups.map((g) => g.materialIndex).sort()).toEqual([0, 1]);
	});

	it.fails('BUG-K10: one degenerate face anywhere makes every mergeVertices / removeVertex scan every face (O(mesh) per edit)', () => {
		const time = (withDegenerate) => {
			const m = triGrid(316); // 199,712 triangles
			if (withDegenerate) {
				const a = m.addVertex(-5, -5, 0);
				const b = m.addVertex(-6, -5, 0);
				m.addFace([a, a, b]);
			}
			const edges = Array.from(m.edgeIds()).filter((e, i) => i % 97 === 0).slice(0, 300);
			const t0 = performance.now();
			let done = 0;
			for (const e of edges) if (m.hasEdge(e)) (m.collapseEdge(e), done++);
			return { ms: performance.now() - t0, done };
		};
		const clean = time(false);
		const dirty = time(true);
		console.log(`[K10] 300 collapses on a 200k-tri grid: ${clean.ms.toFixed(1)} ms clean, ${dirty.ms.toFixed(1)} ms with one degenerate face`);
		expect(dirty.ms / Math.max(clean.ms, 1)).toBeLessThan(5);
	}, 60000);
});

// ---- probes that passed ------------------------------------------------------------------------

describe('holds', () => {
	it('three-fin edge: split keeps valence 3 on both halves, dissolve refuses, removeFace leaves valence 2, removeEdge takes all', () => {
		const { m, a, b } = threeFinFan();
		expect(m.topologyReport().nonManifoldEdges).toBe(1);
		const { vertex } = m.splitEdge(m.findEdge(a, b));
		expect(m.validate()).toEqual([]);
		expect(m.edgeValence(m.findEdge(a, vertex))).toBe(3);
		expect(m.edgeValence(m.findEdge(vertex, b))).toBe(3);
		expect(m.dissolveEdge(m.findEdge(a, vertex))).toBe(NONE);
		m.removeFace(m.faceIds()[0]);
		expect(m.edgeValence(m.findEdge(a, vertex))).toBe(2);
		m.removeEdge(m.findEdge(a, vertex));
		expect(m.validate()).toEqual([]);
		expect(m.stats().faces).toBe(0);
	});

	it('bow tie: one non-manifold vertex, two boundary loops covering 6 edges; removeVertex is clean', () => {
		const { m, o } = bowTie();
		const r = m.topologyReport();
		expect(r.nonManifoldVertices).toBe(1);
		expect(m.boundaryLoops().reduce((s, l) => s + l.length, 0)).toBe(6);
		m.removeVertex(o);
		expect(m.validate()).toEqual([]);
		expect(m.topologyReport().isolatedVertices).toBe(4);
	});

	it('mergeVertices of two separate triangles makes a bow tie; merging into a duplicate face stays valid', () => {
		const m = new MeshKernel();
		const v = [0, 1, 2, 3, 4, 5].map((i) => m.addVertex(i, i % 2, 0));
		m.addFace([v[0], v[1], v[2]]);
		m.addFace([v[3], v[4], v[5]]);
		m.mergeVertices(v[0], v[3]);
		expect(m.validate()).toEqual([]);
		expect(m.topologyReport().nonManifoldVertices).toBe(1);
		const d = new MeshKernel();
		const w = [0, 1, 2, 3].map((i) => d.addVertex(i, i * i, 0));
		d.addFace([w[0], w[1], w[2]]);
		d.addFace([w[3], w[2], w[1]]);
		d.mergeVertices(w[0], w[3]); // two faces on one vertex set, opposite winding: a closed pillow
		expect(d.validate()).toEqual([]);
		expect(d.topologyReport()).toMatchObject({ closed: true, windingConflicts: 0 });
	});

	it('collapseEdge on a tetrahedron (link condition violated) leaves a valid closed pillow of 2 faces', () => {
		const { m, v } = tetrahedron();
		m.collapseEdge(m.findEdge(v[0], v[1]));
		expect(m.validate()).toEqual([]);
		expect(m.stats()).toMatchObject({ vertices: 3, edges: 3, faces: 2 });
		expect(m.topologyReport()).toMatchObject({ closed: true, euler: 2 });
	});

	it('collapseEdge on a boundary edge of a grid and a lone triangle stays valid (the lone one leaves a wire edge)', () => {
		const g = triGrid(3);
		g.collapseEdge(g.findEdge(0, 1));
		expect(g.validate()).toEqual([]);
		const m = new MeshKernel();
		const v = [m.addVertex(0, 0, 0), m.addVertex(1, 0, 0), m.addVertex(0, 1, 0)];
		m.addFace(v);
		m.collapseEdge(m.findEdge(v[0], v[1]));
		expect(m.validate()).toEqual([]);
		expect(m.topologyReport().wireEdges).toBe(1);
	});

	it('Mobius strip: reported non-orientable; splitEdge across the twist keeps validate empty', () => {
		const m = mobiusStrip();
		expect(m.topologyReport()).toMatchObject({ orientable: false, boundaryEdges: 16 });
		const e = m.edgeIds().find((x) => m.topologyReport() && m.edgeValence(x) === 2);
		m.splitEdge(e);
		expect(m.validate()).toEqual([]);
	});

	it('pinched face: dissolveEdge refuses repeats, splitEdge / flip / compact / transfer stay valid', () => {
		const { m, a, b, f } = pinchedHexagon();
		m.splitEdge(m.findEdge(a, b));
		m.flipFace(f);
		expect(m.validate()).toEqual([]);
		m.compact();
		expect(m.validate()).toEqual([]);
		expect(MeshKernel.fromTransfer(structuredClone(m.toTransfer())).validate()).toEqual([]);
	});

	it('random edit soup on a grid with holes, then compact, ids round trip and transfer: validate stays empty', () => {
		const m = triGrid(6);
		let s = 7;
		const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
		for (let i = 0; i < 60; i++) {
			const es = m.edgeIds();
			const e = es[Math.floor(r() * es.length)];
			const op = Math.floor(r() * 5);
			if (op === 0) m.splitEdge(e, r());
			else if (op === 1) m.dissolveEdge(e);
			else if (op === 2) m.collapseEdge(e);
			else if (op === 3) m.flipFace(m.faceIds()[Math.floor(r() * m.faceIds().length)]);
			else m.removeFace(m.edgeFaces(e)[0] ?? NONE);
			expect(m.validate()).toEqual([]);
		}
		const sent = Array.from(m.faceIds());
		const back = fromMeshGeo(structuredClone(toMeshGeo(m, { ids: true }))).mesh;
		expect(Array.from(back.faceIds())).toEqual(sent);
		m.compact();
		expect(m.validate()).toEqual([]);
	});

	it('degenerate input: faceNormal is zero, toBufferGeometry({computeNormals}) writes no NaN', () => {
		const m = new MeshKernel();
		const v = [m.addVertex(0, 0, 0), m.addVertex(1, 0, 0), m.addVertex(2, 0, 0), m.addVertex(0, 1, 0)];
		const f = m.addFace([v[0], v[1], v[2]]); // collinear
		m.addFace([v[3], v[3], v[0]]); // degenerate
		expect(m.faceNormal(f)).toEqual([0, 0, 0]);
		const { geometry } = toBufferGeometry(m, { computeNormals: true });
		expect(Array.from(geometry.attributes.normal.array).some(Number.isNaN)).toBe(false);
	});

	it('weld: across a cell wall at negative coordinates merges; eps = 0 merges exact duplicates only', () => {
		const m = new MeshKernel();
		m.addVertex(-1e-3 + 1e-9, 0, 0);
		m.addVertex(-1e-3 - 1e-9, 0, 0);
		m.addVertex(0, 0, 0);
		m.addVertex(0, 0, 0);
		m.addVertex(1e-12, 0, 0);
		expect(m.weldByDistance(0)).toBe(1);
		expect(m.weldByDistance(1e-8)).toBe(2);
	});

	it('Float32 drift: one meshgeo round trip is lossy once, then a fixed point', () => {
		const m = new MeshKernel();
		const v = [m.addVertex(0.1, 0.2, 0.3), m.addVertex(1e6 + 0.1, 0, 0), m.addVertex(0, 1e-6, 0)];
		m.addFace(v);
		const once = fromMeshGeo(toMeshGeo(m)).mesh;
		const twice = fromMeshGeo(toMeshGeo(once)).mesh;
		expect(Array.from(twice.vPos.slice(0, 9))).toEqual(Array.from(once.vPos.slice(0, 9)));
		console.log(`[drift] 0.1 -> ${once.vPos[0]}, 1e6+0.1 -> ${once.vPos[3]}`);
	});

	it('65k+ vertices: a 70k-vertex soup goes in and out with no index-width loss', () => {
		const n = 24000; // 72,000 corners
		const pos = new Float32Array(n * 9);
		for (let i = 0; i < n * 9; i++) pos[i] = (i * 7919) % 100003;
		const { mesh } = fromArrays({ positions: pos }, { weld: false });
		const out = toArrays(mesh);
		expect(out.positions).toEqual(pos);
		expect(Math.max(...out.cornerVertex)).toBeGreaterThan(65535);
	});

	it('triangulator: collinear runs, staircases, reflex-on-diagonal, 1e6 offsets and 1e-6 scales are exact', () => {
		const shapes = [
			[[0, 0], [3, 0], [3, 1], [2, 1], [2, 2], [1, 2], [1, 3], [0, 3], [0, 2], [0, 1]],
			[[0, 0], [1, 0], [2, 0], [3, 0], [3, 3], [2, 3], [2, 1], [1, 1], [1, 3], [0, 3], [0, 2], [0, 1]],
			[[0, 0], [4, 0], [4, 4], [2, 2], [0, 4], [0, 2]]
		];
		for (const s of shapes)
			for (const [scale, off] of [[1, 0], [1e-6, 0], [1, 1e6]]) {
				const st = triangulationStats(s.map(([x, y]) => [x * scale + off, y * scale + off]));
				expect(st.flipped).toBe(0);
				expect(st.covered).toBeCloseTo(Math.abs(st.area), 6);
			}
	});

	it('pinched polygon (one vertex twice) triangulates as 2 real + 2 zero-area triangles, none flipped', () => {
		const st = triangulationStats([[0, 0], [1, -0.5], [1, 0.5], [0, 0], [-1, 0.5], [-1, -0.5]]);
		expect(st).toMatchObject({ triangles: 4, flipped: 0 });
		expect(st.covered).toBeCloseTo(1, 12);
	});
});

// ---- documented limits, measured ----------------------------------------------------------------

describe('limits (measured, documented)', () => {
	it('a folding move keeps the cached diagonals: overlap measured (API.md Limits)', () => {
		const m = new MeshKernel();
		// a square; its cached diagonal 0-2 (or 1-3) is kept across the move
		const p = [[0, 0], [2, 0], [2, 2], [0, 2]];
		const v = p.map(([x, y]) => m.addVertex(x, y, 0));
		const f = m.addFace(v);
		const diag = m.faceTriangles(f);
		// the corner off the diagonal is pushed halfway past the centre: a simple dart, its cached diagonal now outside
		const across = [0, 1, 2, 3].find((i) => diag.filter((x) => x === i).length === 1);
		m.setPosition(v[across], 1 + (1 - p[across][0]) * 0.5, 1 + (1 - p[across][1]) * 0.5, 0);
		const pts = m.faceVertices(f).map((x) => m.position(x));
		const tris = m.faceTriangles(f);
		let flipped = 0;
		let covered = 0;
		for (let k = 0; k < tris.length; k += 3) {
			const [a, b, c] = [pts[tris[k]], pts[tris[k + 1]], pts[tris[k + 2]]];
			const s = ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
			if (s < 0) flipped++;
			covered += Math.abs(s);
		}
		let area = 0;
		for (let i = 0; i < pts.length; i++) {
			const j = (i + 1) % pts.length;
			area += (pts[i][0] * pts[j][1] - pts[j][0] * pts[i][1]) / 2;
		}
		console.log(`[fold] cached tris: ${flipped} flipped, covered ${covered.toFixed(3)} vs area ${area.toFixed(3)}`);
		expect(flipped).toBeGreaterThan(0);
	});

	it('a non-planar dissolved U face re-triangulates (after a split) as a fan that spans its open side', () => {
		const { m, v } = uStrip();
		const f = m.dissolveEdge(m.findEdge(v[3], v[2]));
		const g = m.dissolveEdge(m.findEdge(v[5], v[4]));
		expect(g).toBe(f);
		m.splitEdge(m.findEdge(v[0], v[1]));
		const pts = m.faceVertices(f).map((x) => m.position(x));
		const tris = m.faceTriangles(f);
		// the source faces lie in z = 0, y = 1, z = 1: a triangle in none of them cuts across the open sides
		let bridging = 0;
		for (let k = 0; k < tris.length; k += 3) {
			const q = [tris[k], tris[k + 1], tris[k + 2]].map((i) => pts[i]);
			const inPlane = (ax, val) => q.every((x) => x[ax] === val);
			if (!inPlane(2, 0) && !inPlane(1, 1) && !inPlane(2, 1)) bridging++;
		}
		console.log(`[U] ${tris.length / 3} triangles, ${bridging} lie off the source planes (cut across the opening)`);
		expect(bridging).toBeGreaterThan(0);
	});

	it('weld chains are transitive: a strip of 20 points eps/2 apart collapses to one (spans 9.5 eps)', () => {
		const m = new MeshKernel();
		for (let i = 0; i < 20; i++) m.addVertex(i * 0.5e-3, 0, 0);
		expect(m.weldByDistance(1e-3)).toBe(19);
	});

	it('corner and triangle records are never reused until compact(): 10k flips of one quad', () => {
		const { m, f } = lonelyQuad();
		for (let i = 0; i < 10000; i++) m.flipFace(f);
		const before = m.byteSize();
		console.log(`[leak] cTop ${m.cTop} tTop ${m.tTop} bytes used ${before.used}`);
		m.compact();
		console.log(`[leak] after compact cTop ${m.cTop} tTop ${m.tTop} bytes used ${m.byteSize().used}`);
		expect(m.cTop).toBe(4);
	});

	it('normals: the meshgeo wire carries uv and colour3 only (normal, uv1, colour4 dropped); computeNormals is flat per triangle', () => {
		const m = new MeshKernel({ attributes: { normal: 3, uv1: 2, color: 4 } });
		const v = [m.addVertex(0, 0, 0), m.addVertex(1, 0, 0), m.addVertex(1, 1, 0), m.addVertex(0, 1, 1)];
		m.addFace([v[0], v[1], v[2]]);
		m.addFace([v[0], v[2], v[3]]);
		const back = fromMeshGeo(toMeshGeo(m)).mesh;
		expect(back.attributeNames()).toEqual([]);
		const { geometry } = toBufferGeometry(m, { computeNormals: true });
		const n = geometry.attributes.normal.array;
		// corner 0 of triangle 0 and corner 0 of triangle 1 are both vertex 0: two different normals (flat)
		const a = [n[0], n[1], n[2]];
		const b = [n[9], n[10], n[11]];
		expect(a).not.toEqual(b);
	});

	it('timings on a 200k-triangle grid (logged)', () => {
		const t = (label, fn) => {
			const t0 = performance.now();
			const r = fn();
			console.log(`[perf] ${label}: ${(performance.now() - t0).toFixed(1)} ms`);
			return r;
		};
		const m = t('fromArrays 199,712 tris', () => triGrid(316));
		t('toArrays', () => toArrays(m));
		t('topologyReport', () => m.topologyReport());
		t('validate', () => m.validate());
		t('stats (triangleCount scans faces)', () => m.stats());
		t('1000 splitEdge', () => {
			const es = m.edgeIds();
			for (let i = 0; i < 1000; i++) m.splitEdge(es[i * 101]);
		});
		// a 20k-valence vertex: findEdge walks the disk
		const hub = new MeshKernel();
		const c = hub.addVertex(0, 0, 0);
		const ring = [];
		for (let i = 0; i < 20000; i++) ring.push(hub.addVertex(Math.cos(i), Math.sin(i), 0));
		for (let i = 0; i < 20000; i++) hub.addFace([c, ring[i], ring[(i + 1) % 20000]]);
		t('1000 findEdge on a 20k-valence hub (worst case)', () => {
			for (let i = 0; i < 1000; i++) hub.findEdge(c, ring[0]);
		});
		t('one splitEdge of a hub spoke', () => hub.splitEdge(hub.findEdge(c, ring[5])));
		t('one vertexFaces on the hub', () => hub.vertexFaces(c));
		t('compact', () => m.compact());
	}, 60000);
});

// keep SpatialHash imported for the record of what was probed through weldByDistance
void SpatialHash;
