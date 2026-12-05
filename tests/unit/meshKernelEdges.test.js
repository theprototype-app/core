// @ts-nocheck: fixture meshes built ad hoc (the checkJs rule for test fixtures)
// fw-mesh-kernel stage 1 (K9): edge data (crease, seam, sharp) in the kernel, through its edits,
// compact, the Worker transfer and the corner-keyed channel on toArrays / meshgeo.
import { describe, it, expect } from 'vitest';
import { MeshKernel, NONE, EDGE_SEAM, EDGE_SHARP, fromArrays, toArrays, toMeshGeo, fromMeshGeo } from '$lib/meshKernel/index.js';

/** an n x n grid of quads in the xy plane, uv per corner */
function grid(n = 4) {
	const m = new MeshKernel({ attributes: { uv: 2 } });
	const v = [];
	for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) v.push(m.addVertex(i, j, 0));
	const at = (i, j) => v[j * (n + 1) + i];
	for (let j = 0; j < n; j++)
		for (let i = 0; i < n; i++) {
			const q = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
			m.addFace(q, { attrs: { uv: q.flatMap((x) => [m.position(x)[0] / n, m.position(x)[1] / n]) } });
		}
	return { m, at };
}

/** a closed unit cube of quads */
function cube() {
	const m = new MeshKernel();
	const p = [
		[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
		[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]
	].map(([x, y, z]) => m.addVertex(x, y, z));
	for (const f of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]])
		m.addFace(f.map((i) => p[i]));
	return { m, p };
}

/** deterministic PRNG */
function rng(seed) {
	let s = seed >>> 0;
	return () => {
		s = (s * 1664525 + 1013904223) >>> 0;
		return s / 4294967296;
	};
}

/** live edge data keyed by the end positions (survives renumbering and the wire) */
function marksByPosition(m) {
	const out = new Map();
	for (const e of m.edgeIds()) {
		if (m.edgeFaces(e).length === 0) continue;
		const [a, b] = m.edgeVertices(e).map((v) => m.position(v).map((x) => Math.fround(x)).join(','));
		const key = a < b ? a + '|' + b : b + '|' + a;
		if (m.edgeCrease(e) > 0 || m.edgeMark(e)) out.set(key, [Math.fround(m.edgeCrease(e)), m.edgeMark(e)]);
	}
	return out;
}

describe('K9 edge data in the kernel', () => {
	it('set / read, clamped crease, mark bits on and off', () => {
		const { m, p } = cube();
		const e = m.findEdge(p[0], p[1]);
		m.setEdgeCrease(e, 2);
		expect(m.edgeCrease(e)).toBe(1);
		m.setEdgeCrease(e, NaN);
		expect(m.edgeCrease(e)).toBe(0);
		m.setEdgeMark(e, EDGE_SEAM | EDGE_SHARP);
		m.setEdgeMark(e, EDGE_SEAM, false);
		expect(m.edgeMark(e)).toBe(EDGE_SHARP);
		expect(m.hasEdgeData()).toBe(true);
		expect(() => m.setEdgeCrease(999, 1)).toThrow();
	});

	it('splitEdge: both halves inherit; splitFace: the new edge is clean', () => {
		const { m, p } = cube();
		const e = m.findEdge(p[0], p[1]);
		m.setEdgeCrease(e, 0.5);
		m.setEdgeMark(e, EDGE_SEAM);
		const { edge } = m.splitEdge(e);
		expect([m.edgeCrease(e), m.edgeMark(e), m.edgeCrease(edge), m.edgeMark(edge)]).toEqual([0.5, EDGE_SEAM, 0.5, EDGE_SEAM]);
		const top = m.vertexFaces(p[6]).find((f) => m.faceVertices(f).includes(p[4]));
		const { edge: cut } = m.splitFace(top, p[4], p[6]);
		expect([m.edgeCrease(cut), m.edgeMark(cut)]).toEqual([0, 0]);
		expect(m.validate()).toEqual([]);
	});

	it('dissolveEdge: the value dies with the edge', () => {
		const { m, at } = grid(2);
		const e = m.findEdge(at(1, 0), at(1, 1));
		m.setEdgeCrease(e, 1);
		expect(m.dissolveEdge(e)).not.toBe(NONE);
		expect(m.hasEdge(e)).toBe(false);
		expect(m.hasEdgeData()).toBe(false);
	});

	it('mergeVertices / collapseEdge: two edges becoming one keep the max crease and the OR of marks', () => {
		// two quads side by side with their own copy of the shared side, welded together
		const m2 = new MeshKernel();
		const v = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [1, 0, 0], [2, 0, 0], [2, 1, 0], [1, 1, 0]].map((q) => m2.addVertex(...q));
		m2.addFace([v[0], v[1], v[2], v[3]]);
		m2.addFace([v[4], v[5], v[6], v[7]]);
		const left = m2.findEdge(v[1], v[2]);
		const right = m2.findEdge(v[7], v[4]);
		m2.setEdgeCrease(left, 0.25);
		m2.setEdgeMark(left, EDGE_SEAM);
		m2.setEdgeCrease(right, 0.75);
		m2.setEdgeMark(right, EDGE_SHARP);
		m2.mergeVertices(v[1], v[4]);
		m2.mergeVertices(v[2], v[7]);
		const one = m2.findEdge(v[1], v[2]);
		expect(m2.edgeValence(one)).toBe(2);
		expect([m2.edgeCrease(one), m2.edgeMark(one)]).toEqual([0.75, EDGE_SEAM | EDGE_SHARP]);
		expect(m2.validate()).toEqual([]);
	});

	it('compact copies through the edge map; the Worker transfer keeps it; a pre-K9 transfer reads as unmarked', () => {
		const { m, p } = cube();
		m.removeFace(m.faceIds()[0]);
		const e = m.findEdge(p[4], p[5]);
		m.setEdgeCrease(e, 0.5);
		m.setEdgeMark(e, EDGE_SHARP);
		const before = marksByPosition(m);
		m.compact();
		expect(marksByPosition(m)).toEqual(before);
		const back = MeshKernel.fromTransfer(structuredClone(m.toTransfer()));
		expect(marksByPosition(back)).toEqual(before);
		const old = m.toTransfer();
		delete old.eCrease;
		delete old.eMark;
		const plain = MeshKernel.fromTransfer(old);
		expect(plain.hasEdgeData()).toBe(false);
		plain.splitEdge(plain.edgeIds()[0]); // grows without throwing
		expect(plain.validate()).toEqual([]);
	});

	it('flipFace keeps edge data (an edge is not wound)', () => {
		const { m, p } = cube();
		const e = m.findEdge(p[0], p[1]);
		m.setEdgeMark(e, EDGE_SEAM);
		for (const f of m.faceIds()) m.flipFace(f);
		expect(m.edgeMark(m.findEdge(p[0], p[1]))).toBe(EDGE_SEAM);
	});
});

describe('K9 corner-keyed channel', () => {
	it('absent when nothing is marked (toArrays / toMeshGeo unchanged)', () => {
		const { m } = cube();
		expect(toArrays(m).edges).toBe(null);
		expect('edges' in toMeshGeo(m)).toBe(false);
	});

	it('toArrays -> fromArrays and toMeshGeo -> fromMeshGeo keep every mark bit-exact (6 bytes per edge)', () => {
		const { m, p } = cube();
		const marks = [
			[0, 1, 255, EDGE_SEAM],
			[1, 2, 128, 0],
			[4, 5, 1, EDGE_SHARP],
			[6, 7, 0, EDGE_SEAM | EDGE_SHARP]
		];
		for (const [a, b, k, bits] of marks) {
			const e = m.findEdge(p[a], p[b]);
			m.setEdgeCrease(e, k / 255);
			m.setEdgeMark(e, bits);
		}
		const before = marksByPosition(m);
		const out = toArrays(m);
		expect(out.edges.at.length).toBe(4);
		expect(out.edges.at.byteLength + out.edges.val.byteLength).toBe(24);
		const again = fromArrays({ positions: out.positions, faces: out.faces, edges: out.edges }).mesh;
		expect(marksByPosition(again)).toEqual(before);
		const wire = fromMeshGeo(structuredClone(toMeshGeo(m))).mesh;
		expect(marksByPosition(wire)).toEqual(before);
		const withIds = fromMeshGeo(structuredClone(toMeshGeo(m, { ids: true }))).mesh;
		expect(marksByPosition(withIds)).toEqual(before);
	});

	it('hostile channel entries are skipped, never thrown on', () => {
		const { m } = cube();
		const msg = toMeshGeo(m);
		msg.edges = { at: new Uint32Array([0, 999999, 1, 2]).buffer, val: new Uint16Array([0xffff, 3, 0, 300]).buffer };
		const back = fromMeshGeo(msg).mesh;
		expect(back.validate()).toEqual([]);
		for (const e of back.edgeIds()) {
			expect(back.edgeCrease(e)).toBeLessThanOrEqual(1);
			expect(back.edgeMark(e)).toBeLessThanOrEqual(3);
		}
		for (const bad of [{ at: 5, val: 5 }, { at: new Uint32Array(2).buffer, val: new Uint16Array(3).buffer }, 'x', null]) {
			const g = toMeshGeo(m);
			g.edges = bad;
			expect(fromMeshGeo(g).mesh.hasEdgeData()).toBe(false);
		}
	});
});

describe('K9 property: random edit sequences', () => {
	for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
		it(`seed ${seed}: validate() stays empty, marks follow the rules, the wire keeps them`, () => {
			const r = rng(seed);
			const { m } = grid(4);
			const pick = (list) => list[Math.floor(r() * list.length)];
			for (const e of m.edgeIds()) if (r() < 0.3) {
				m.setEdgeCrease(e, Math.floor(r() * 256) / 255);
				m.setEdgeMark(e, Math.floor(r() * 4));
			}
			for (let step = 0; step < 40; step++) {
				const kind = Math.floor(r() * 5);
				const edges = m.edgeIds();
				if (kind === 0) {
					const e = pick(edges);
					const before = [m.edgeCrease(e), m.edgeMark(e)];
					const { edge } = m.splitEdge(e, 0.25 + r() * 0.5);
					expect([m.edgeCrease(e), m.edgeMark(e)]).toEqual(before);
					expect([m.edgeCrease(edge), m.edgeMark(edge)]).toEqual(before);
				} else if (kind === 1) {
					const f = pick(Array.from(m.faceIds()));
					const vs = m.faceVertices(f);
					if (vs.length >= 4) {
						const { edge } = m.splitFace(f, vs[0], vs[2]);
						expect([m.edgeCrease(edge), m.edgeMark(edge)]).toEqual([0, 0]);
					}
				} else if (kind === 2) {
					m.dissolveEdge(pick(edges));
				} else if (kind === 3) {
					m.flipFace(pick(Array.from(m.faceIds())));
					// flip one face of a consistent grid breaks winding; flip it back to keep dissolve legal
				} else {
					const e = pick(edges);
					const [a, b] = m.edgeVertices(e);
					const touching = new Set([...m.vertexEdges(a), ...m.vertexEdges(b)].filter((x) => x !== e));
					let maxC = 0;
					let orBits = 0;
					for (const x of touching) {
						maxC = Math.max(maxC, m.edgeCrease(x));
						orBits |= m.edgeMark(x);
					}
					m.collapseEdge(e);
					for (const x of m.vertexEdges(a)) {
						expect(m.edgeCrease(x)).toBeLessThanOrEqual(maxC);
						expect(m.edgeMark(x) & ~orBits).toBe(0);
					}
				}
				expect(m.validate()).toEqual([]);
				for (const e of m.edgeIds()) {
					expect(m.edgeCrease(e) >= 0 && m.edgeCrease(e) <= 1).toBe(true);
					expect(m.edgeMark(e) & ~3).toBe(0);
				}
			}
			const before = marksByPosition(m);
			m.compact();
			expect(marksByPosition(m)).toEqual(before);
			expect(marksByPosition(fromMeshGeo(structuredClone(toMeshGeo(m))).mesh)).toEqual(before);
		});
	}
});
