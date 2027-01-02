// @ts-nocheck — K11 / K12 (lane fw-mesh-kernel stage 3): the subdivision refiner (src/lib/meshKernel/subdiv.js),
// the crease-aware destructive Catmull-Clark (catmullClark.js, the ONE rule table), the batched edge split (BUG-B4)
// and the change journal. Fixtures from the fw-mesh-review prototype suite (tests/unit/fwMeshReviewProtoSubdiv, commit
// 814c339ff). The PARITY LAW: evaluate(buildRefiner(m, L)) == positions(catmullClark(copy(m), L)) to 1e-9, creases
// included, on random meshes with random creases.
import { describe, it, expect } from 'vitest';
import { MeshKernel } from '$lib/meshKernel/index.js';
import { catmullClark, catmullClarkArrays, catmullClarkStep, creaseToSharpness, sharpnessToCrease } from '$lib/meshKernel/catmullClark.js';
import {
	buildRefiner,
	evaluate,
	cagePositions,
	cageCornerValues,
	evaluateCorners,
	computeNormals,
	updateNormals,
	updateFromJournal
} from '$lib/meshKernel/subdiv.js';

// ---- fixtures -------------------------------------------------------------------------------
const cube = () => ({
	vertices: [
		[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
		[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]
	],
	faces: [
		[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4],
		[2, 3, 7, 6], [1, 2, 6, 5], [0, 4, 7, 3]
	]
});
const tetra = () => ({ vertices: [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]], faces: [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]] });
function grid(n) {
	const vertices = [];
	for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) vertices.push([i, j, Math.sin(i) * Math.cos(j) * 0.3]);
	const faces = [];
	for (let j = 0; j < n; j++)
		for (let i = 0; i < n; i++) {
			const a = j * (n + 1) + i;
			faces.push([a, a + 1, a + n + 2, a + n + 1]);
		}
	return { vertices, faces };
}
/** a pentagon ringed by three quads and four triangles (open, bumpy) */
function mixed() {
	const vertices = [];
	for (let r = 1; r <= 2; r++)
		for (let i = 0; i < 5; i++) {
			const t = (i / 5) * Math.PI * 2;
			vertices.push([r * Math.cos(t), r * Math.sin(t), r === 2 ? 0.3 * Math.sin(3 * t) : 0.1 * i]);
		}
	const p = (i) => i % 5;
	const o = (i) => 5 + (i % 5);
	const faces = [[0, 1, 2, 3, 4]];
	for (let i = 0; i < 3; i++) faces.push([p(i + 1), p(i), o(i), o(i + 1)]);
	for (let i = 3; i < 5; i++) faces.push([p(i + 1), p(i), o(i)], [p(i + 1), o(i), o(i + 1)]);
	return { vertices, faces };
}
function cylinder(n = 8, rings = 3) {
	const vertices = [];
	for (let r = 0; r < rings; r++)
		for (let i = 0; i < n; i++) {
			const t = (i / n) * Math.PI * 2;
			vertices.push([Math.cos(t), Math.sin(t), r * 0.7]);
		}
	const faces = [];
	for (let r = 0; r < rings - 1; r++)
		for (let i = 0; i < n; i++) {
			const j = (i + 1) % n;
			faces.push([r * n + i, r * n + j, (r + 1) * n + j, (r + 1) * n + i]);
		}
	return { vertices, faces };
}
/** k quads round one centre vertex (interior valence k), open */
function fan(k) {
	const vertices = [[0, 0, 0.4]];
	for (let i = 0; i < 2 * k; i++) {
		const t = (i / (2 * k)) * Math.PI * 2;
		const r = i % 2 ? 1.6 : 1;
		vertices.push([r * Math.cos(t), r * Math.sin(t), 0.1 * (i % 3)]);
	}
	const faces = [];
	for (let i = 0; i < k; i++) faces.push([0, 1 + 2 * i, 2 + 2 * i, 1 + ((2 * i + 2) % (2 * k))]);
	return { vertices, faces };
}
function prism(n) {
	const vertices = [];
	for (let k = 0; k < 2; k++)
		for (let i = 0; i < n; i++) {
			const t = (i / n) * Math.PI * 2;
			vertices.push([Math.cos(t), Math.sin(t), k]);
		}
	const faces = [Array.from({ length: n }, (_, i) => n - 1 - i), Array.from({ length: n }, (_, i) => n + i)];
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n;
		faces.push([i, j, n + j, n + i]);
	}
	return { vertices, faces };
}
/** a closed all-quad mesh with valence 3, 4 and 5 vertices: one CC level of a pentagonal prism, bumped */
function extraordinary() {
	const m = catmullClarkArrays(prism(5), 1, MeshKernel);
	return { vertices: m.vertices.map(([x, y, z], i) => [x, y, z + 0.05 * Math.sin(i)]), faces: m.faces };
}
/** three quads on one edge (a non-manifold fin) */
function fin() {
	return {
		vertices: [[0, 0, 0], [0, 0, 1], [1, 0, 0], [1, 0, 1], [-1, 0.2, 0], [-1, 0.2, 1], [0, 1, 0], [0, 1, 1]],
		faces: [[0, 1, 3, 2], [1, 0, 4, 5], [0, 1, 7, 6]]
	};
}
/** two quads sharing only a vertex (a bowtie: 4 border edges at one vertex) */
function bowtie() {
	return {
		vertices: [[0, 0, 0], [1, 0, 0], [1, 1, 0.2], [0, 1, 0], [-1, 0, 0], [-1, -1, 0.1], [0, -1, 0]],
		faces: [[0, 1, 2, 3], [0, 4, 5, 6]]
	};
}
/** a quad sphere: a cube with n x n quads per side, projected on the unit sphere (closed, valence 3 at 8 corners) */
function quadSphere(n) {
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
function kernelOf(poly, attributes) {
	const m = new MeshKernel({ vertices: poly.vertices.length, faces: poly.faces.length, attributes });
	for (const p of poly.vertices) m.addVertex(p[0], p[1], p[2]);
	poly.faces.forEach((f, fi) => m.addFace(f, attributes?.uv ? { attrs: { uv: f.flatMap((v, k) => poly.uv(fi, k, v)) } } : {}));
	return m;
}
const copyOf = (m) => MeshKernel.fromTransfer(m.toTransfer());
const cornerSum = (poly) => poly.faces.reduce((s, f) => s + f.length, 0);
/** a seeded generator (mulberry32) */
function rng(seed) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

// ---- oracle comparison ---------------------------------------------------------------------------
/** refine `mesh` both ways (refiner and destructive copy, same sharpness), match rows to oracle vertices by position
 * (1e-9), then check every refined quad is an oracle face (same winding) */
function compareWithOracle(mesh, levels, sharpness = null) {
	const R = buildRefiner(mesh, { levels, sharpness });
	const pos = evaluate(R, cagePositions(R, mesh), new Float64Array(R.vertexCount * 3));
	const om = copyOf(mesh);
	let faces = null;
	let sharp = sharpness;
	for (let l = 0; l < levels; l++) {
		const step = catmullClarkStep(om, faces, sharp);
		faces = step.faces;
		sharp = step.sharpness;
	}
	expect(om.validate()).toEqual([]);
	const used = new Set();
	for (const f of faces) for (const v of om.faceVertices(f)) used.add(v);
	const ov = [...used].map((v) => ({ v, p: om.position(v) })).sort((a, b) => a.p[0] - b.p[0]);
	const xs = ov.map((o) => o.p[0]);
	const lower = (x) => {
		let lo = 0;
		let hi = xs.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (xs[mid] < x) lo = mid + 1;
			else hi = mid;
		}
		return lo;
	};
	const map = new Int32Array(R.vertexCount).fill(-1);
	const taken = new Set();
	let worst = 0;
	let unmatched = 0;
	for (let r = 0; r < R.vertexCount; r++) {
		const x = pos[r * 3];
		let best = -1;
		let bd = Infinity;
		for (let i = lower(x - 1e-7); i < ov.length && ov[i].p[0] <= x + 1e-7; i++) {
			if (taken.has(ov[i].v)) continue;
			const d = Math.hypot(ov[i].p[0] - x, ov[i].p[1] - pos[r * 3 + 1], ov[i].p[2] - pos[r * 3 + 2]);
			if (d < bd) {
				bd = d;
				best = ov[i].v;
			}
		}
		if (best < 0 || bd > 1e-9) unmatched++;
		else {
			worst = Math.max(worst, bd);
			taken.add(best);
			map[r] = best;
		}
	}
	const canon = (vs) => {
		let k = 0;
		for (let i = 1; i < vs.length; i++) if (vs[i] < vs[k]) k = i;
		return vs.slice(k).concat(vs.slice(0, k)).join(',');
	};
	const oFaces = new Set(faces.map((f) => canon(om.faceVertices(f))));
	let badQuads = 0;
	for (let q = 0; q < R.quads.length / 4; q++) {
		const vs = [0, 1, 2, 3].map((k) => map[R.quads[q * 4 + k]]);
		if (!oFaces.has(canon(vs))) badQuads++;
	}
	return { R, pos, om, faces, map, unmatched, worst, badQuads, oracleVerts: used.size, oracleFaces: faces.length };
}

describe('K11 refiner: parity with the destructive op (no creases)', () => {
	const cases = {
		cube,
		tetrahedron: tetra,
		'open 4x4 grid': () => grid(4),
		'triangles + quads + pentagon': mixed,
		'open cylinder': () => cylinder(8, 3),
		'valence-5 fan': () => fan(5),
		'valence-3 fan': () => fan(3),
		'closed valence 3/4/5 (CC prism)': extraordinary,
		'single open quad (valence-2 corners)': () => ({ vertices: [[0, 0, 0], [1, 0, 0], [1, 1, 0.3], [0, 1, 0]], faces: [[0, 1, 2, 3]] }),
		'non-manifold fin (3 faces on an edge)': fin,
		'bow-tie vertex (4 border edges)': bowtie
	};
	for (const [name, make] of Object.entries(cases))
		for (const levels of [1, 2, 3])
			it(`${name}, level ${levels}`, () => {
				const poly = make();
				const r = compareWithOracle(kernelOf(poly), levels);
				expect(r.unmatched).toBe(0);
				expect(r.R.vertexCount).toBe(r.oracleVerts);
				expect(r.worst).toBeLessThan(1e-9);
				expect(r.R.quads.length / 4).toBe(cornerSum(poly) * 4 ** (levels - 1));
				expect(r.oracleFaces).toBe(r.R.quads.length / 4);
				expect(r.badQuads).toBe(0);
			});

	it('quad parent faces are the cage face ids', () => {
		const m = kernelOf(mixed());
		const R = buildRefiner(m, { levels: 2 });
		const counts = new Map();
		for (const f of R.quadParentFace) counts.set(f, (counts.get(f) ?? 0) + 1);
		for (const f of m.faceIds()) expect(counts.get(f)).toBe(m.faceSize(f) * 4);
	});
});

describe('K11 rules: more than two hard edges at a vertex = a corner (BUG-B1 / B2, both paths)', () => {
	for (const [name, make] of [['bow-tie', bowtie], ['fin', fin]])
		it(`${name}: the shared vertex does not move at levels 1-3 (refiner and destructive)`, () => {
			for (const L of [1, 2, 3]) {
				const m = kernelOf(make());
				const p0 = m.position(0);
				const R = buildRefiner(m, { levels: L });
				const pos = evaluate(R, cagePositions(R, m), new Float64Array(R.vertexCount * 3));
				const row = R.columnOf[0]; // vertex rows keep their cage column index at every level
				for (let k = 0; k < 3; k++) expect(pos[row * 3 + k]).toBe(p0[k]);
				const om = copyOf(m);
				catmullClark(om, L);
				expect(om.position(0)).toEqual(p0);
			}
		});
	it('the result does not depend on edit history (disk order): a fin built in two face orders refines the same', () => {
		const a = fin();
		const b = { vertices: a.vertices, faces: [...a.faces].reverse() };
		const pa = compareWithOracle(kernelOf(a), 2);
		const pb = compareWithOracle(kernelOf(b), 2);
		const sortRows = (p) => [...Array(p.length / 3).keys()].map((r) => [p[r * 3], p[r * 3 + 1], p[r * 3 + 2]].map((x) => x.toFixed(9)).join(',')).sort();
		expect(sortRows(pb.pos)).toEqual(sortRows(pa.pos));
	});
});

// ---- the parity law, creases included ---------------------------------------------------------------
/** a random cage: one of the fixtures, jittered, with random sharpness (0, fractional, 1..4, 10) on random edges */
function randomCase(seed) {
	const r = rng(seed);
	const makers = [cube, tetra, () => grid(3), mixed, () => cylinder(6, 2), () => fan(5), extraordinary, () => prism(5), () => quadSphere(3)];
	const poly = makers[Math.floor(r() * makers.length)]();
	const vertices = poly.vertices.map((p) => p.map((x) => x + (r() - 0.5) * 0.2));
	const m = kernelOf({ vertices, faces: poly.faces });
	const sharpness = new Map();
	const pick = [0, 0.3, 0.5, 0.75, 1, 1.5, 2, 3.25, 10];
	for (const e of m.edgeIds()) if (r() < 0.35) sharpness.set(e, pick[Math.floor(r() * pick.length)]);
	return { m, sharpness };
}

describe('K11 parity law: refiner == crease-aware destructive Catmull-Clark (random meshes, random creases)', () => {
	for (let seed = 1; seed <= 24; seed++)
		it(`seed ${seed}, levels 1-3`, () => {
			for (const L of [1, 2, 3]) {
				const { m, sharpness } = randomCase(seed * 7919);
				const r = compareWithOracle(m, L, sharpness);
				expect(r.unmatched, `L${L}`).toBe(0);
				expect(r.worst).toBeLessThan(1e-9);
				expect(r.badQuads).toBe(0);
			}
		});

	it('the stored crease drives both paths the same (no override): crease c -> sharpness 10 c^2', () => {
		const m = kernelOf(cube());
		const ids = [...m.edgeIds()];
		ids.forEach((e, i) => m.setEdgeCrease(e, [0, 0.2, 0.5, 0.7, 1][i % 5]));
		for (const L of [1, 2, 3]) {
			const r = compareWithOracle(m, L);
			expect(r.unmatched).toBe(0);
			expect(r.worst).toBeLessThan(1e-9);
		}
		expect(creaseToSharpness(1)).toBe(10);
		expect(creaseToSharpness(0.5)).toBe(2.5);
		expect(sharpnessToCrease(2.5)).toBeCloseTo(0.5, 15);
	});

	it('Apply leaves the rest of the crease on both halves (s - L); new inner edges carry none', () => {
		const m = kernelOf(cube());
		const e45 = m.findEdge(4, 5);
		m.setEdgeCrease(e45, sharpnessToCrease(3));
		const om = copyOf(m);
		catmullClark(om, 2);
		const creased = [...om.edgeIds()].filter((e) => om.edgeCrease(e) > 0);
		expect(creased.length).toBe(4); // e45 split twice
		for (const e of creased) expect(creaseToSharpness(om.edgeCrease(e))).toBeCloseTo(1, 5);
		expect(om.validate()).toEqual([]);
	});
});

// ---- semi-sharp creases (prototype rows, through the kernel) ----------------------------------------
function cubeWithCrease(sel, s, levels) {
	const m = kernelOf(cube());
	const sharpness = new Map();
	for (const e of m.edgeIds()) if (sel(m, e)) sharpness.set(e, s);
	const R = buildRefiner(m, { levels, sharpness });
	const pos = evaluate(R, cagePositions(R, m), new Float64Array(R.vertexCount * 3));
	return { m, R, pos };
}
const all = () => true;
const topEdge = (m, e) => {
	const [a, b] = m.edgeVertices(e);
	return m.position(a)[2] === 1 && m.position(b)[2] === 1;
};
/** max distance of the rows descended from cage edge 4-5 (y = -1, z = 1) from that edge's line */
function creaseDistance(R, pos, edge) {
	let d = 0;
	for (let r = 0; r < R.vertexCount; r++)
		if (R.debug.vLabel[r] === edge) d = Math.max(d, Math.hypot(pos[r * 3 + 1] + 1, pos[r * 3 + 2] - 1));
	return d;
}
function stencilChecks(st) {
	const { rowStart, weight } = st;
	let worstSum = 0;
	let minW = Infinity;
	for (let r = 0; r < rowStart.length - 1; r++) {
		let s = 0;
		for (let p = rowStart[r]; p < rowStart[r + 1]; p++) {
			s += weight[p];
			minW = Math.min(minW, weight[p]);
		}
		worstSum = Math.max(worstSum, Math.abs(s - 1));
	}
	return { worstSum, minW };
}

describe('K11 semi-sharp creases', () => {
	it('all 12 cube edges at 10: levels 1-3 stay on the cube surface, corners fixed', () => {
		for (const L of [1, 2, 3]) {
			const { R, pos } = cubeWithCrease(all, 10, L);
			for (let r = 0; r < R.vertexCount; r++) {
				const m = Math.max(Math.abs(pos[r * 3]), Math.abs(pos[r * 3 + 1]), Math.abs(pos[r * 3 + 2]));
				expect(Math.abs(m - 1)).toBeLessThan(1e-12);
			}
			const c = cube().vertices;
			for (let v = 0; v < 8; v++) for (let k = 0; k < 3; k++) expect(pos[v * 3 + k]).toBe(c[v][k]);
		}
	});

	it('only the 4 top edges at 10: the top outline stays planar (z = 1); the bottom rounds', () => {
		for (const L of [1, 2, 3]) {
			const { m, R, pos } = cubeWithCrease(topEdge, 10, L);
			const top = new Set([...m.edgeIds()].filter((e) => topEdge(m, e)));
			let onOutline = 0;
			for (let r = 0; r < R.vertexCount; r++)
				if (top.has(R.debug.vLabel[r]) || (r >= 4 && r < 8)) {
					expect(Math.abs(pos[r * 3 + 2] - 1)).toBeLessThan(1e-12);
					onOutline++;
				}
			expect(onOutline).toBe(4 * 2 ** L);
			expect(pos[2]).toBeGreaterThan(-0.95);
			if (L === 1) {
				expect([pos[18], pos[19], pos[20]]).toEqual([0.75, 0.75, 1]);
				for (let k = 0; k < 3; k++) expect(pos[k]).toBeCloseTo(-5 / 9, 12);
			}
		}
	});

	it('sharpness 0 < 0.5 < 1 < 2 < 3 < 10 tightens the edge monotonically (all 12 edges, level 4)', () => {
		const e45 = kernelOf(cube()).findEdge(4, 5);
		const d = [0, 0.5, 1, 2, 3, 10].map((s) => {
			const { R, pos } = cubeWithCrease(all, s, 4);
			return creaseDistance(R, pos, e45);
		});
		for (let i = 1; i < d.length; i++) expect(d[i]).toBeLessThan(d[i - 1]);
		for (const i of [2, 3, 4]) expect(d[i]).toBeGreaterThan(1e-3);
		expect(d[5]).toBeLessThan(1e-12);
	});

	it('fractional 0.5 at level 1 is the mean of s = 0 and s = 1 (edge and vertex rules)', () => {
		const a = cubeWithCrease(all, 0, 1).pos;
		const b = cubeWithCrease(all, 1, 1).pos;
		const h = cubeWithCrease(all, 0.5, 1).pos;
		for (let i = 0; i < h.length; i++) expect(Math.abs(h[i] - (a[i] + b[i]) / 2)).toBeLessThan(1e-15);
		expect(Math.abs(h[0] - a[0])).toBeGreaterThan(0.1);
	});

	it('a single sharp edge on a closed cube (dart): smooth rule at both ends, midpoint on the edge', () => {
		const e45 = kernelOf(cube()).findEdge(4, 5);
		const sharp = cubeWithCrease((m, e) => e === e45, 10, 1);
		const smooth = cubeWithCrease(all, 0, 1);
		for (const v of [4, 5]) for (let k = 0; k < 3; k++) expect(sharp.pos[v * 3 + k]).toBeCloseTo(smooth.pos[v * 3 + k], 14);
		const row = [...Array(sharp.R.vertexCount).keys()].find((r) => sharp.R.debug.vLabel[r] === e45);
		expect([sharp.pos[row * 3], sharp.pos[row * 3 + 1], sharp.pos[row * 3 + 2]]).toEqual([0, -1, 1]);
	});

	it('stencil rows sum to 1 and every weight is >= 0 (meshes, crease variants, corner stencils)', () => {
		for (const poly of [cube(), tetra(), grid(4), mixed(), cylinder(), fan(5), fan(3), extraordinary(), fin(), bowtie()])
			for (const L of [1, 2, 3]) {
				const R = buildRefiner(kernelOf(poly), { levels: L, corners: true });
				for (const st of [R.stencil, R.cornerStencil]) {
					const c = stencilChecks(st);
					expect(c.worstSum).toBeLessThan(1e-12);
					expect(c.minW).toBeGreaterThanOrEqual(0);
				}
			}
		for (const s of [0.5, 1, 2.5, 10])
			for (const sel of [all, topEdge]) {
				const c = stencilChecks(cubeWithCrease(sel, s, 3).R.stencil);
				expect(c.worstSum).toBeLessThan(1e-12);
				expect(c.minW).toBeGreaterThanOrEqual(0);
			}
	});
});

// ---- corner attributes ------------------------------------------------------------------------------
describe('K11 corner attributes: uv linear per face (the destructive op\'s rule), seams kept', () => {
	/** planar uv per corner, with a SEAM: face 0 maps its corners shifted by +5 in u */
	const seamUv = (poly) => (fi, k, v) => [poly.vertices[v][0] + (fi === 0 ? 5 : 0), poly.vertices[v][1] + poly.vertices[v][2] * 0.5];
	for (const [name, make] of [['cube', cube], ['triangles + quads + pentagon', mixed], ['open cylinder', () => cylinder(6, 2)]])
		it(`${name}: refined corner uvs == the destructive op's corner uvs (levels 1-3)`, () => {
			for (const L of [1, 2, 3]) {
				const poly = make();
				poly.uv = seamUv(poly);
				const m = kernelOf(poly, { uv: 2 });
				const R = buildRefiner(m, { levels: L, corners: true });
				const uv = evaluateCorners(R, cageCornerValues(R, m, 'uv'), 2);
				const r = compareWithOracle(m, L);
				expect(r.unmatched).toBe(0);
				// each refined quad -> the oracle face with the same vertices; compare uv per matching corner
				const byKey = new Map();
				for (const f of r.faces) byKey.set([...r.om.faceVertices(f)].sort((a, b) => a - b).join(','), f);
				let worst = 0;
				for (let q = 0; q < R.quads.length / 4; q++) {
					const vs = [0, 1, 2, 3].map((k) => r.map[R.quads[q * 4 + k]]);
					const f = byKey.get([...vs].sort((a, b) => a - b).join(','));
					const fv = r.om.faceVertices(f);
					const first = r.om.fFirst[f];
					for (let k = 0; k < 4; k++) {
						const c = first + fv.indexOf(vs[k]);
						const ou = r.om.cornerAttribute(c, 'uv');
						worst = Math.max(worst, Math.abs(ou[0] - uv[(q * 4 + k) * 2]), Math.abs(ou[1] - uv[(q * 4 + k) * 2 + 1]));
					}
				}
				expect(worst, `L${L}`).toBeLessThan(1e-5); // the kernel stores corner attributes as Float32
			}
		});

	it('a seam stays a seam: the corners of face 0 and of its neighbours differ at a shared refined vertex', () => {
		const poly = cube();
		poly.uv = seamUv(poly);
		const m = kernelOf(poly, { uv: 2 });
		const R = buildRefiner(m, { levels: 2, corners: true });
		const uv = evaluateCorners(R, cageCornerValues(R, m, 'uv'), 2);
		const f0 = m.faceIds()[0];
		const valuesAt = new Map(); // refined vertex -> set of (inFace0, u)
		for (let q = 0; q < R.quads.length / 4; q++)
			for (let k = 0; k < 4; k++) {
				const v = R.quads[q * 4 + k];
				if (!valuesAt.has(v)) valuesAt.set(v, []);
				valuesAt.get(v).push([R.quadParentFace[q] === f0, uv[(q * 4 + k) * 2]]);
			}
		let seamVerts = 0;
		for (const list of valuesAt.values()) {
			const inside = list.filter((x) => x[0]);
			const outside = list.filter((x) => !x[0]);
			if (!inside.length || !outside.length) continue;
			seamVerts++;
			for (const [, u] of inside) for (const [, w] of outside) expect(Math.abs(u - w - 5)).toBeLessThan(1e-9);
		}
		expect(seamVerts).toBe(4 * 4); // the 4 sides of face 0, 4 refined vertices each at level 2 (shared corners once)
	});

	it('uv: \'smooth\' is v2: asked for, the refiner says linear', () => {
		const m = kernelOf(cube());
		expect(buildRefiner(m, { levels: 1, uv: 'smooth' }).uvMode).toBe('linear');
	});
});

// ---- incremental evaluate + the K12 journal --------------------------------------------------------
describe('K11 incremental evaluate', () => {
	for (const [label, cols] of [['one cage vertex', [17]], ['200 cage vertices', Array.from({ length: 200 }, (_, i) => i)]])
		it(`moving ${label}: affectedRows evaluate == full evaluate; affected normals == full normals`, () => {
			const m = kernelOf(quadSphere(10));
			const R = buildRefiner(m, { levels: 3, sharpness: new Map([[3, 2.5], [40, 0.5]]) });
			const cage = Float32Array.from(cagePositions(R, m));
			const out = evaluate(R, cage, new Float32Array(R.vertexCount * 3));
			const nrm = computeNormals(R, out, new Float32Array(R.vertexCount * 3));
			for (const c of cols) {
				cage[c * 3] += 0.13;
				cage[c * 3 + 2] -= 0.07;
			}
			const rows = R.affectedRows(cols);
			expect(rows.length).toBeLessThan(R.vertexCount);
			evaluate(R, cage, out, rows);
			updateNormals(R, out, nrm, rows);
			const full = evaluate(R, cage, new Float32Array(R.vertexCount * 3));
			expect(out).toEqual(full);
			const fullN = computeNormals(R, full, new Float32Array(R.vertexCount * 3));
			let worst = 0;
			for (let i = 0; i < nrm.length; i++) worst = Math.max(worst, Math.abs(nrm[i] - fullN[i]));
			expect(worst).toBeLessThan(1e-5);
			const set = new Set(rows);
			const { rowStart, col } = R.stencil;
			const moved = new Set(cols);
			for (let r = 0; r < R.vertexCount; r++) {
				if (set.has(r)) continue;
				for (let p = rowStart[r]; p < rowStart[r + 1]; p++) expect(moved.has(col[p])).toBe(false);
			}
		});
});

describe('K12 change journal', () => {
	it('off by default; setPosition records each moved vertex once; drain resets', () => {
		const m = kernelOf(cube());
		expect(m.drainJournal()).toBe(null);
		m.startJournal();
		m.setPosition(3, 0, 0, 0);
		m.setPosition(3, 1, 0, 0);
		m.setPosition(5, 0, 2, 0);
		const j = m.drainJournal();
		expect([...j.moved]).toEqual([3, 5]);
		expect(j.topology).toBe(false);
		expect(m.drainJournal()).toEqual({ moved: new Uint32Array(0), topology: false, marks: false });
		m.stopJournal();
		m.setPosition(3, 0, 0, 0);
		expect(m.drainJournal()).toBe(null);
	});

	it('topology edits, material slots and creases raise the topology flag; marks raise marks', () => {
		const ops = [
			(m) => m.splitEdge(m.findEdge(0, 1)),
			(m) => m.addVertex(9, 9, 9),
			(m) => m.removeFace(m.faceIds()[0]),
			(m) => m.setFaceMaterial(m.faceIds()[0], 2),
			(m) => m.setEdgeCrease(m.findEdge(0, 1), 0.5)
		];
		for (const op of ops) {
			const m = kernelOf(cube());
			m.startJournal();
			op(m);
			expect(m.drainJournal().topology).toBe(true);
		}
		const m = kernelOf(cube());
		m.startJournal();
		m.setEdgeMark(m.findEdge(0, 1), 1);
		const j = m.drainJournal();
		expect(j.topology).toBe(false);
		expect(j.marks).toBe(true);
	});

	it('a drag drained into updateFromJournal == a fresh full evaluate; a topology edit asks for a rebuild', () => {
		const m = kernelOf(quadSphere(6));
		const R = buildRefiner(m, { levels: 2 });
		const out = evaluate(R, R.cage, new Float64Array(R.vertexCount * 3));
		m.startJournal();
		for (const v of [0, 7, 12]) {
			const p = m.position(v);
			m.setPosition(v, p[0] + 0.2, p[1] - 0.1, p[2] + 0.05);
		}
		const res = updateFromJournal(R, m, out, m.drainJournal());
		expect(res.rebuild).toBe(false);
		expect(res.rows.length).toBeGreaterThan(0);
		expect(res.rows.length).toBeLessThan(R.vertexCount);
		const full = evaluate(R, cagePositions(R, m), new Float64Array(R.vertexCount * 3));
		expect(out).toEqual(full);
		m.splitEdge(m.edgeIds()[0]);
		expect(updateFromJournal(R, m, out, m.drainJournal()).rebuild).toBe(true);
	});
});

// ---- BUG-B4: the batched split ---------------------------------------------------------------------
describe('K11 splitEdges (BUG-B4)', () => {
	it('equals splitEdge on each edge in turn (ids, corners, uv lerps, creases), and validates', () => {
		const poly = mixed();
		poly.uv = (fi, k, v) => [poly.vertices[v][0] * 0.5 + fi, poly.vertices[v][1]];
		const a = kernelOf(poly, { uv: 2 });
		a.setEdgeCrease(a.edgeIds()[2], 0.4);
		const b = copyOf(a);
		const edges = [...a.edgeIds()].filter((_, i) => i % 2 === 0);
		const seq = edges.map((e) => a.splitEdge(e, 0.3));
		const bat = b.splitEdges(edges, 0.3);
		expect(bat).toEqual(seq);
		expect(b.validate()).toEqual([]);
		for (const f of a.faceIds()) {
			expect(b.faceVertices(f)).toEqual(a.faceVertices(f));
			const ca = a.faceCorners(f).map((c) => a.cornerAttribute(c, 'uv'));
			const cb = b.faceCorners(f).map((c) => b.cornerAttribute(c, 'uv'));
			expect(cb).toEqual(ca);
		}
		for (const e of a.edgeIds()) expect(b.edgeCrease(e)).toBe(a.edgeCrease(e));
		expect(b.cTop).toBeLessThan(a.cTop);
	});

	it('a 2000-gon: one Catmull-Clark level allocates a small multiple of the live corners', () => {
		const n = 2000;
		const vertices = Array.from({ length: n }, (_, i) => [Math.cos((i / n) * 2 * Math.PI), Math.sin((i / n) * 2 * Math.PI), 0]);
		const m = kernelOf({ vertices, faces: [Array.from({ length: n }, (_, i) => i)] });
		catmullClarkStep(m);
		expect(m.stats().corners).toBe(4 * n);
		expect(m.cTop).toBeLessThan(10 * 4 * n);
		expect(m.validate()).toEqual([]);
	});
});

// ---- lane mesh-followups: sharp cage edges split the surface's normals ---------------------------------
describe('sharp marks on the refined surface', async () => {
	const { EDGE_SHARP } = await import('$lib/meshKernel/kernel.js');
	const { applySplitNormals } = await import('$lib/meshKernel/subdiv.js');
	/** the top loop of the cube: the 4 edges of face [4, 5, 6, 7] */
	const topLoop = (m) => [m.findEdge(4, 5), m.findEdge(5, 6), m.findEdge(6, 7), m.findEdge(7, 4)];

	it('no sharp mark = no split table (the surface is built as before)', () => {
		const R = buildRefiner(kernelOf(cube()), { levels: 2 });
		expect(R.split).toBe(null);
	});

	it('a sharp loop: each row on it has two fans (above and below), every other row has none', () => {
		const m = kernelOf(cube());
		for (const e of topLoop(m)) m.setEdgeMark(e, EDGE_SHARP);
		const R = buildRefiner(m, { levels: 2 });
		const sp = R.split;
		expect(sp).not.toBe(null);
		// 4 cage edges, each split into 4 at level 2: 16 rows on the loop, 4 quad corners around each
		const fansOfRow = new Map();
		for (let i = 0; i < sp.corner.length; i++) {
			const row = R.quads[sp.corner[i]];
			if (!fansOfRow.has(row)) fansOfRow.set(row, new Map());
			const f = fansOfRow.get(row);
			f.set(sp.fan[i], (f.get(sp.fan[i]) ?? 0) + 1);
		}
		expect(fansOfRow.size).toBe(16);
		for (const [row, fans] of fansOfRow) {
			expect(fans.size, `row ${row}`).toBe(2);
		}
		// the split normals: the two fans of a row differ, and the fan facing up has the larger y
		const pos = evaluate(R, cagePositions(R, m), new Float64Array(R.vertexCount * 3));
		const nrm = computeNormals(R, pos, new Float64Array(R.vertexCount * 3));
		const N = new Float32Array(R.quads.length * 3);
		for (let c = 0; c < R.quads.length; c++) for (let k = 0; k < 3; k++) N[c * 3 + k] = nrm[R.quads[c] * 3 + k];
		const smooth = Float32Array.from(N);
		applySplitNormals(R, pos, N);
		const listed = new Set(sp.corner);
		for (let c = 0; c < R.quads.length; c++)
			if (!listed.has(c)) for (let k = 0; k < 3; k++) expect(N[c * 3 + k]).toBe(smooth[c * 3 + k]); // untouched elsewhere
		const byRow = new Map();
		for (let i = 0; i < sp.corner.length; i++) {
			const row = R.quads[sp.corner[i]];
			const n = [N[sp.corner[i] * 3], N[sp.corner[i] * 3 + 1], N[sp.corner[i] * 3 + 2]];
			expect(Math.hypot(...n)).toBeCloseTo(1, 5);
			if (!byRow.has(row)) byRow.set(row, new Map());
			const prior = byRow.get(row).get(sp.fan[i]);
			if (prior) expect(n).toEqual(prior); // one normal per fan
			else byRow.get(row).set(sp.fan[i], n);
		}
		for (const fans of byRow.values()) {
			const [a, b] = [...fans.values()];
			const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
			expect(dot).toBeLessThan(0.99); // a break across the marked line (an unmarked row has dot = 1)
			// face [4, 5, 6, 7] is the +z cap of this cube: one fan leans to +z more than the other
			expect(Math.abs(a[2] - b[2])).toBeGreaterThan(0.05);
		}
		// counterfactual: the smooth normals give those corners ONE normal per row
		for (const row of byRow.keys()) {
			const seen = new Set();
			for (let i = 0; i < sp.corner.length; i++)
				if (R.quads[sp.corner[i]] === row) seen.add(`${smooth[sp.corner[i] * 3]},${smooth[sp.corner[i] * 3 + 1]},${smooth[sp.corner[i] * 3 + 2]}`);
			expect(seen.size).toBe(1);
		}
	});

	it('one sharp edge (a dart): its inner rows split in two, its end rows stay whole', () => {
		const m = kernelOf(cube());
		m.setEdgeMark(m.findEdge(4, 5), EDGE_SHARP);
		const R = buildRefiner(m, { levels: 2 });
		const fansOfRow = new Map();
		for (let i = 0; i < R.split.corner.length; i++) {
			const row = R.quads[R.split.corner[i]];
			if (!fansOfRow.has(row)) fansOfRow.set(row, new Set());
			fansOfRow.get(row).add(R.split.fan[i]);
		}
		const sizes = [...fansOfRow.values()].map((s) => s.size).sort();
		expect(sizes).toEqual([1, 1, 2, 2, 2]); // 5 rows on the edge: the two ends are joined around the far side
	});

	it('Apply keeps the sharp mark on both halves of each split edge', () => {
		const m = kernelOf(cube());
		for (const e of topLoop(m)) m.setEdgeMark(e, EDGE_SHARP);
		const om = copyOf(m);
		catmullClark(om, 2);
		const sharp = [...om.edgeIds()].filter((e) => om.edgeMark(e) & EDGE_SHARP);
		expect(sharp.length).toBe(16);
		expect(om.validate()).toEqual([]);
	});
});
