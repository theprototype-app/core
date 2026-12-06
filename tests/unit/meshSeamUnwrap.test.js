// Roadmap 99 / DESIGN 6 (lane fw-mesh-features stage 4): seam unwrap on the kernel.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { geometryArrays } from '$lib/meshKernel/geometry.js';
import { fromArrays, edgeChannelOf, toArrays } from '$lib/meshKernel/arrays.js';
import { EDGE_SEAM } from '$lib/meshKernel/kernel.js';
import { unwrap, seamUnwrapArrays } from '$lib/meshKernel/seamUnwrap.js';

const WELD = { key: 1e4 };
/** @param {any} g */
const kernelOf = (g) => fromArrays(geometryArrays(g).arrays, { weld: WELD }).mesh;
/** @param {any} mesh @param {number} v */
const pos = (mesh, v) => [mesh.vPos[v * 3], mesh.vPos[v * 3 + 1], mesh.vPos[v * 3 + 2]];
/** mark seams on the edges whose two ends pass `test` @param {any} mesh @param {(a: number[], b: number[]) => boolean} test */
function seamWhere(mesh, test) {
	let n = 0;
	for (const e of mesh.edgeIds()) {
		const [a, b] = mesh.edgeVertices(e);
		if (test(pos(mesh, a), pos(mesh, b))) {
			mesh.eMark[e] |= EDGE_SEAM;
			n++;
		}
	}
	return n;
}
/** a cube edge (not a face diagonal): the ends differ on exactly one axis */
const cubeEdge = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.filter((x, i) => Math.abs(x - b[i]) > 1e-6).length === 1;

describe('seam unwrap (DESIGN 6)', () => {
	it('a cube with all 12 edges as seams: 6 square islands, no distortion, equal areas', () => {
		const mesh = kernelOf(new THREE.BoxGeometry(2, 2, 2));
		expect(seamWhere(mesh, cubeEdge)).toBe(12);
		const r = unwrap(mesh);
		expect(r.solved).toBe(6);
		expect(r.problems).toEqual([]);
		for (const isl of r.islands) expect(isl).toMatchObject({ unwrapped: true, flipped: 0, shape: 'flat piece' });
		for (const isl of r.islands) expect(isl.worstAngle).toBeLessThan(0.01);
	});
	it('a cube cut by a 7-edge spanning tree unfolds as ONE cross: one island, no distortion', () => {
		const mesh = kernelOf(new THREE.BoxGeometry(2, 2, 2));
		// top loop minus its +x edge, bottom loop minus its +x edge, one vertical edge at (-1, -1)
		const n = seamWhere(mesh, (a, b) => {
			if (!cubeEdge(a, b)) return false;
			const horiz = Math.abs(a[1] - b[1]) < 1e-6;
			if (horiz) return !(a[0] > 0.5 && b[0] > 0.5);
			return a[0] < -0.5 && a[2] < -0.5;
		});
		expect(n).toBe(7);
		const r = unwrap(mesh);
		expect(r.islands).toHaveLength(1);
		expect(r.islands[0]).toMatchObject({ unwrapped: true, flipped: 0, faces: 12 }); // no stored partition: 12 triangle faces
		expect(r.islands[0].worstAngle).toBeLessThan(0.01);
	});
	it('a cube with no seams is closed: reported in words, not flattened', () => {
		const mesh = kernelOf(new THREE.BoxGeometry(2, 2, 2));
		const r = unwrap(mesh);
		expect(r.solved).toBe(0);
		expect(r.islands[0]).toMatchObject({ unwrapped: false, shape: 'closed' });
		expect(r.problems.map((p) => p.message).join()).toMatch(/is closed: mark seams that cut it open/);
	});
	it('an open cylinder: no seam = a tube (words); one seam = one rectangle, circumference by height', () => {
		const g = new THREE.CylinderGeometry(1, 1, 2, 24, 1, true);
		const tube = unwrap(kernelOf(g));
		expect(tube.islands[0]).toMatchObject({ unwrapped: false, shape: 'a tube' });
		expect(tube.problems[0].message).toMatch(/a tube: mark a seam along it/);
		const mesh = kernelOf(g);
		expect(seamWhere(mesh, (a, b) => Math.abs(a[0]) < 1e-6 && Math.abs(b[0]) < 1e-6 && a[2] > 0 && b[2] > 0)).toBe(1);
		const r = unwrap(mesh);
		expect(r.solved).toBe(1);
		expect(r.islands[0]).toMatchObject({ unwrapped: true, flipped: 0 });
		const uv = mesh.attrs.uv.data;
		let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
		for (const f of mesh.faceIds())
			for (let c = mesh.fFirst[f]; c < mesh.fFirst[f] + mesh.fLen[f]; c++) {
				uMin = Math.min(uMin, uv[c * 2]), uMax = Math.max(uMax, uv[c * 2]);
				vMin = Math.min(vMin, uv[c * 2 + 1]), vMax = Math.max(vMax, uv[c * 2 + 1]);
			}
		const w = uMax - uMin, h = vMax - vMin;
		const ratio = Math.max(w, h) / Math.min(w, h);
		const circ = 24 * 2 * Math.sin(Math.PI / 24); // the 24-gon's perimeter
		expect(ratio).toBeCloseTo(circ / 2, 1);
	});
	it('an island over the limit is refused with words before solving', () => {
		const mesh = kernelOf(new THREE.BoxGeometry(2, 2, 2));
		seamWhere(mesh, cubeEdge);
		const r = unwrap(mesh, { maxIslandTriangles: 1 });
		expect(r.solved).toBe(0);
		expect(r.problems[0].message).toMatch(/island 1 has 2 triangles, over 1: mark seams to split it, or use Smart unwrap/);
	});
	it('seamUnwrapArrays: marks ride the edge channel; uv per SOURCE corner; scope keeps the rest NaN', () => {
		const g = new THREE.BoxGeometry(2, 2, 2).toNonIndexed();
		// mark the seams on a kernel, export the channel the way a commit stores it
		const k = kernelOf(g);
		seamWhere(k, cubeEdge);
		const out = toArrays(k);
		const edges = edgeChannelOf(k, out.cornerVertex, out.cornerVertex.length / 3);
		const arrays = { ...geometryArrays(g).arrays, edges };
		const all = seamUnwrapArrays(arrays, WELD);
		expect(all.solved).toBe(6);
		expect(all.uv.every((x) => Number.isFinite(x))).toBe(true);
		// each source triangle's 3 uv corners span a right triangle of the same size (6 equal squares)
		const area = (/** @type {number} */ t) => {
			const u = all.uv;
			const o = t * 6;
			return Math.abs((u[o + 2] - u[o]) * (u[o + 5] - u[o + 1]) - (u[o + 4] - u[o]) * (u[o + 3] - u[o + 1])) / 2;
		};
		for (let t = 1; t < 12; t++) expect(area(t)).toBeCloseTo(area(0), 5);
		// only the first face (triangles 0, 1): the other 10 triangles keep their uv (NaN = not written)
		const one = seamUnwrapArrays(arrays, WELD, { onlyTris: [0, 1], fit: [0.5, 0.5, 1, 1] });
		expect(one.solved).toBe(1);
		for (let i = 0; i < 12; i++) expect(Number.isFinite(one.uv[i])).toBe(true);
		for (let i = 12; i < one.uv.length; i++) expect(Number.isNaN(one.uv[i])).toBe(true);
		for (let i = 0; i < 12; i++) expect(one.uv[i]).toBeGreaterThanOrEqual(0.5 - 1e-6);
	});
});

describe('automatic seams (owner addition: AI-created meshes get an unwrap)', () => {
	/** @param {any} g */
	const auto = (g) => {
		const a = geometryArrays(g).arrays;
		return seamUnwrapArrays(a, WELD, { auto: true });
	};
	it('a cube: its 12 sharp edges -> 6 flat islands, every corner written', () => {
		const r = auto(new THREE.BoxGeometry(2, 2, 2));
		expect(r.solved).toBe(6);
		expect(r.problems).toEqual([]);
		expect(r.uv.every((x) => Number.isFinite(x))).toBe(true);
	});
	it('a sphere (closed, smooth): cut pole to pole, one flat island, no folds', () => {
		const r = auto(new THREE.SphereGeometry(1, 16, 8));
		expect(r.problems).toEqual([]);
		expect(r.solved).toBe(1);
		expect(r.islands[0]).toMatchObject({ unwrapped: true, flipped: 0 });
		expect(r.uv.every((x) => Number.isFinite(x))).toBe(true);
	});
	it('an open cylinder: the tube is cut border to border, one island, no folds', () => {
		const r = auto(new THREE.CylinderGeometry(1, 1, 2, 16, 2, true));
		expect(r.problems).toEqual([]);
		expect(r.solved).toBe(1);
		expect(r.islands[0]).toMatchObject({ unwrapped: true, flipped: 0 });
	});
	it('a torus (a handle): cut open, every corner written', () => {
		const r = auto(new THREE.TorusGeometry(1, 0.3, 8, 16));
		expect(r.problems).toEqual([]);
		expect(r.solved).toBeGreaterThanOrEqual(1);
		expect(r.uv.every((x) => Number.isFinite(x))).toBe(true);
	});
});
