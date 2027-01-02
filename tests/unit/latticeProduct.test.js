// @ts-nocheck
// 111 deform-core: what the product rows rest on, without a browser.
//   - a block made with a newer version is told apart, never normalized, and unknown fields of a readable block ride
//   - the range of the offsets bounds every vertex's displacement (culling and framing grow by it)
//   - the uniform-driven block's weights (one loop for both modes) give the same sum as the compiled-in formula
//   - the deformer registry takes a mesh with several material slots, and a copy of a deformed mesh
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
	normalizeLattice, makeLattice, latticeIsNewer, offsetRange, axisWeightsAny, evalUvw, pointCount, LATTICE_GLSL_ANY, LATTICE_VERSION, LATTICE_MAX_POINTS
} from '../../src/lib/lattice/latticeCore.js';
import { addDeformer, removeDeformer, hasDeformer } from '../../src/lib/vertexDeform.js';
import { markLatticesDirty, takeLatticesDirty } from '../../src/lib/lattice/latticeMark.js';

const BOX = { min: [-1, 0, -0.5], size: [2, 3, 1] };
/** a small deterministic generator (no Math.random: the same numbers every run) */
function rng(seed) {
	let s = seed >>> 0;
	return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

describe('a block made with a newer version', () => {
	it('is told apart: a higher v, an unknown mode or order, more than 5 points on an axis', () => {
		expect(LATTICE_VERSION).toBe(1);
		expect(latticeIsNewer({ n: [2, 2, 2], box: BOX, p: [] })).toBe(false);
		expect(latticeIsNewer({ v: 1, n: [2, 2, 2], mode: 'bez', order: 'pre', box: BOX })).toBe(false);
		expect(latticeIsNewer({ v: 2, n: [2, 2, 2], box: BOX })).toBe(true);
		expect(latticeIsNewer({ n: [2, 2, 2], mode: 'nurbs', box: BOX })).toBe(true);
		expect(latticeIsNewer({ n: [2, 2, 2], order: 'both', box: BOX })).toBe(true);
		expect(latticeIsNewer({ n: [2, 6, 2], box: BOX })).toBe(true);
		expect(latticeIsNewer(null)).toBe(false);
		expect(latticeIsNewer([1, 2])).toBe(false);
	});

	it('is never normalized (null), so no writer can bend it into a shape this build knows', () => {
		const raw = { v: 2, n: [2, 2, 2], mode: 'nurbs', box: BOX, p: new Array(24).fill(0.5), knots: [0, 0, 1, 1] };
		const copy = JSON.parse(JSON.stringify(raw));
		expect(normalizeLattice(raw)).toBe(null);
		expect(raw).toEqual(copy); // and the read left it as it came
	});

	it('a readable block keeps the fields this build does not know, up to 2,000 characters of them', () => {
		const lat = normalizeLattice({ n: [2, 2, 2], box: BOX, p: [], falloff: 0.25, tags: ['a', 'b'] });
		expect(lat.falloff).toBe(0.25);
		expect(lat.tags).toEqual(['a', 'b']);
		// a second pass keeps them (every write normalizes again)
		expect(normalizeLattice(lat).falloff).toBe(0.25);
		const big = normalizeLattice({ n: [2, 2, 2], box: BOX, p: [], blob: 'x'.repeat(5000) });
		expect('blob' in big).toBe(false);
		// a block with nothing unknown is exactly the shape it always was
		expect(Object.keys(makeLattice([2, 2, 2], BOX)).sort()).toEqual(['box', 'mode', 'n', 'p']);
	});
});

describe('bounds: the range of the offsets', () => {
	it('is the smallest and largest offset per axis, zeros for an empty pose', () => {
		expect(offsetRange([0.1, -2, 3, -0.4, 5, 3])).toEqual([-0.4, -2, 3, 0.1, 5, 3]);
		expect(offsetRange([])).toEqual([0, 0, 0, 0, 0, 0]);
	});

	it('no vertex moves outside it, in both modes, inside and outside the box (2,000 samples a shape)', () => {
		const rand = rng(111);
		for (const mode of ['tri', 'bez'])
			for (const n of [[2, 2, 2], [3, 4, 5], [5, 5, 5]]) {
				const p = Array.from({ length: pointCount(n) * 3 }, () => (rand() - 0.5) * 4);
				const range = offsetRange(p);
				const d = [0, 0, 0];
				let worst = 0;
				for (let s = 0; s < 2000; s++) {
					evalUvw(n, mode, p, rand() * 1.6 - 0.3, rand() * 1.6 - 0.3, rand() * 1.6 - 0.3, d, null);
					for (let c = 0; c < 3; c++) worst = Math.max(worst, range[c] - d[c], d[c] - range[3 + c]);
				}
				expect(worst).toBeLessThanOrEqual(1e-9);
			}
	});
});

describe('the uniform-driven block (one material for every object)', () => {
	it('declares the largest lattice and every identifier under one prefix', () => {
		expect(LATTICE_GLSL_ANY).toContain('uniform vec3 lovPts[' + LATTICE_MAX_POINTS + ']');
		expect(LATTICE_MAX_POINTS).toBe(125);
		expect(LATTICE_GLSL_ANY).toContain('vec3 lovEval(vec3 p, out mat3 J)');
		// nothing named like the compiled-in block (`lat` + capital), which vertexDeform suffixes per slot
		expect(/\blat[A-Z]/.test(LATTICE_GLSL_ANY)).toBe(false);
	});

	it('its weights sum the offsets to the same displacement and Jacobian as the compiled-in formula', () => {
		const rand = rng(7);
		let worst = 0;
		for (const mode of ['tri', 'bez'])
			for (const n of [[2, 2, 2], [2, 3, 4], [4, 2, 5], [5, 5, 5]]) {
				const p = Array.from({ length: pointCount(n) * 3 }, () => (rand() - 0.5) * 2);
				for (let s = 0; s < 200; s++) {
					const u = rand(), v = rand(), w = rand();
					const want = [0, 0, 0], jac = new Array(9).fill(0);
					evalUvw(n, mode, p, u, v, w, want, jac);
					const U = axisWeightsAny(mode === 'bez', n[0], u), V = axisWeightsAny(mode === 'bez', n[1], v), W = axisWeightsAny(mode === 'bez', n[2], w);
					const d = [0, 0, 0], du = [0, 0, 0], dv = [0, 0, 0], dw = [0, 0, 0];
					for (let k = 0; k < n[2]; k++)
						for (let j = 0; j < n[1]; j++)
							for (let i = 0; i < n[0]; i++)
								for (let c = 0; c < 3; c++) {
									const o = p[(i + n[0] * (j + n[1] * k)) * 3 + c];
									d[c] += o * U.w[i] * V.w[j] * W.w[k];
									du[c] += o * U.g[i] * V.w[j] * W.w[k];
									dv[c] += o * U.w[i] * V.g[j] * W.w[k];
									dw[c] += o * U.w[i] * V.w[j] * W.g[k];
								}
					for (let c = 0; c < 3; c++) worst = Math.max(worst, Math.abs(d[c] - want[c]), Math.abs(du[c] - jac[c]), Math.abs(dv[c] - jac[3 + c]), Math.abs(dw[c] - jac[6 + c]));
				}
			}
		expect(worst).toBeLessThan(1e-9);
	});

	it('the weights of an axis add up to one and their slopes to zero', () => {
		for (const bez of [false, true])
			for (let count = 2; count <= 5; count++)
				for (const t of [0, 0.13, 0.5, 0.99, 1]) {
					const { w, g } = axisWeightsAny(bez, count, t);
					expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
					expect(g.reduce((a, b) => a + b, 0)).toBeCloseTo(0, 9);
					expect(w.every((x) => x >= -1e-12)).toBe(true);
				}
	});
});

describe('the deformer registry (vertexDeform)', () => {
	const spec = (extra = {}) => ({ kind: 'lattice', prefix: 'lat', key: 'k', decl: '', vertex: '#include <begin_vertex>', uniforms: {}, ...extra });

	it('a mesh with several material slots: refused as before without `slots`, cloned slot by slot with it', () => {
		const a = new THREE.MeshStandardMaterial({ color: 0xff0000 }), b = new THREE.MeshBasicMaterial({ color: 0x00ff00 });
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(), [a, b]);
		expect(addDeformer(mesh, 'x', spec())).toBe(null); // Body Wave and Jiggle still get null
		expect(mesh.material[0]).toBe(a);
		const seen = [];
		const clones = addDeformer(mesh, 'x', spec({ variant: (m) => (seen.push(m), { key: m.type, vertex: '#include <begin_vertex>' }) }), { slots: true });
		expect(Array.isArray(clones)).toBe(true);
		expect(mesh.material).toBe(clones);
		expect(clones[0]).not.toBe(a);
		expect(clones[0].uuid).toBe(a.uuid); // a save taken now serializes the same materials
		expect(clones[1].uuid).toBe(b.uuid);
		expect(seen).toEqual([a, b]); // each slot asked for its own code
		expect(clones[0].customProgramCacheKey()).not.toBe(clones[1].customProgramCacheKey());
		expect(hasDeformer(mesh, 'x')).toBe(true);
		// a slot replaced in place is "the material was swapped under us"
		mesh.material[1] = new THREE.MeshBasicMaterial();
		expect(hasDeformer(mesh, 'x')).toBe(false);
	});

	it('the last deformer out puts the original slots back, with what was edited on the clones', () => {
		const a = new THREE.MeshStandardMaterial({ color: 0xff0000 }), b = new THREE.MeshStandardMaterial({ color: 0x00ff00 });
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(), [a, b]);
		addDeformer(mesh, 'x', spec(), { slots: true });
		mesh.material[1].color.set(0x0000ff);
		removeDeformer(mesh, 'x');
		expect(mesh.material[0]).toBe(a);
		expect(mesh.material[1]).toBe(b);
		expect(b.color.getHex()).toBe(0x0000ff);
	});

	it('a copy made while deformed (it shares the clone) starts from the ORIGINAL, not from the other mesh\'s deformers', () => {
		const original = new THREE.MeshStandardMaterial();
		const first = new THREE.Mesh(new THREE.BoxGeometry(), original);
		const firstClone = addDeformer(first, 'lattice:first', spec({ key: 'first' }));
		const copy = first.clone(); // Object3D.clone shares the material: the copy holds `first`'s clone
		expect(copy.material).toBe(firstClone);
		const copyClone = addDeformer(copy, 'lattice:copy', spec({ key: 'copy' }));
		expect(copyClone).not.toBe(firstClone);
		// compiled: only its own block (the other mesh's key is not in its program key)
		expect(copyClone.customProgramCacheKey()).toContain('copy');
		expect(copyClone.customProgramCacheKey()).not.toContain('first');
		removeDeformer(copy, 'lattice:copy');
		expect(copy.material).toBe(original);
		expect(first.material).toBe(firstClone); // the first mesh is still deformed
	});
});

describe('the dirty flag (latticeMark, no imports)', () => {
	it('is raised by a mark and taken once', () => {
		markLatticesDirty();
		expect(takeLatticesDirty()).toBe(true);
		expect(takeLatticesDirty()).toBe(false);
	});
});
