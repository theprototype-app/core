// fw-mesh-features stage 3: edge marks on the op mesh, select by mark, derived helpers, mesh health + Repair,
// and the stored marks reaching the kernel import (creases shape the subdivision surface)
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import * as ops from '$lib/meshOps/index.js';
import { geometryArrays } from '$lib/meshKernel/geometry.js';
import { storeEdges } from '$lib/meshTopology.js';
import { buildSurfaceGeometry, edgesKey } from '$lib/subdivView.js';

/** an op mesh from plain arrays @param {any} src */
const omOf = (src) => ops.opMeshFromArrays(src);
const boxSrc = () => {
	const g = new THREE.BoxGeometry(2, 2, 2);
	return { positions: g.attributes.position.array, index: /** @type {any} */ (g.index).array, uv: g.attributes.uv.array };
};
/** the editor's key of the edge between two points */
const key = (/** @type {number[]} */ a, /** @type {number[]} */ b) => {
	const ka = ops.keyOfPos(a);
	const kb = ops.keyOfPos(b);
	return ka < kb ? ka + '|' + kb : kb + '|' + ka;
};
const topLoop = [
	key([-1, 1, -1], [1, 1, -1]),
	key([1, 1, -1], [1, 1, 1]),
	key([1, 1, 1], [-1, 1, 1]),
	key([-1, 1, 1], [-1, 1, -1])
];
/** the op output as a soup geometry carrying its marks (what a commit leaves on the object) @param {any} om */
const geometryOf = (om) => {
	const out = ops.opOutput(om);
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(out.positions, 3));
	if (out.uvs) g.setAttribute('uv', new THREE.BufferAttribute(out.uvs, 2));
	g.userData = {};
	if (out.edges) storeEdges(g, out.edges);
	return { g, out };
};
const signedVolume = (/** @type {ArrayLike<number>} */ p) => {
	let v = 0;
	for (let i = 0; i < p.length; i += 9)
		v +=
			p[i] * (p[i + 4] * p[i + 8] - p[i + 5] * p[i + 7]) -
			p[i + 1] * (p[i + 3] * p[i + 8] - p[i + 5] * p[i + 6]) +
			p[i + 2] * (p[i + 3] * p[i + 7] - p[i + 4] * p[i + 6]);
	return v / 6;
};

describe('edge marks (stage 3)', () => {
	it('crease the top loop: 4 edges, one channel entry each, select creased finds them, undo-able by clearing', () => {
		const om = omOf(boxSrc());
		const r = ops.markEdges(om, ops.edgesOfKeys(om, topLoop), { crease: 1 });
		expect(r).toMatchObject({ changed: 4, edges: 4, missing: 0 });
		expect(ops.markCounts(om.mesh)).toEqual({ creased: 4, sharp: 0, seams: 0 });
		expect(ops.markedEdgeKeys(om, 'crease').sort()).toEqual([...topLoop].sort());
		const { out } = geometryOf(om);
		expect(out.edges?.at.length).toBe(4);
		expect(ops.markEdges(om, ops.edgesOfKeys(om, topLoop), { crease: 1 })).toEqual({ error: 'Those edges are already marked that way' });
		expect(ops.markEdges(om, ops.edgesOfKeys(om, topLoop), { crease: 0 })).toMatchObject({ changed: 4 });
		expect(ops.markCounts(om.mesh).creased).toBe(0);
		expect(ops.markEdges(om, [], { sharp: true })).toEqual({ error: 'Pick an edge first' });
	});
	it('sharp and seam bits are independent and survive output -> geometry -> import', () => {
		const om = omOf(boxSrc());
		ops.markEdges(om, ops.edgesOfKeys(om, topLoop.slice(0, 2)), { sharp: true });
		ops.markEdges(om, ops.edgesOfKeys(om, topLoop.slice(1, 3)), { seam: true });
		const { g } = geometryOf(om);
		const again = omOf({ ...geometryArrays(g).arrays, uv: g.attributes.uv.array });
		expect(ops.markCounts(again.mesh)).toEqual({ creased: 0, sharp: 2, seams: 2 });
		expect(ops.markedEdgeKeys(again, 'sharp').sort()).toEqual(topLoop.slice(0, 2).sort());
	});
	it('the kernel import reads stored marks (geometryArrays passes __edges), so a crease shapes the surface', () => {
		const om = omOf(boxSrc());
		const plain = geometryOf(om).g;
		ops.markEdges(om, ops.edgesOfKeys(om, topLoop), { crease: 1 });
		const creased = geometryOf(om).g;
		expect(geometryArrays(creased).arrays.edges?.at.length).toBe(4);
		expect(geometryArrays(plain).arrays.edges).toBeNull();
		expect(edgesKey(creased)).not.toBe(edgesKey(plain));
		const maxY = (/** @type {any} */ g) => {
			const p = buildSurfaceGeometry(g, 2, 'linear', false).geometry.attributes.position;
			let m = -Infinity;
			for (let i = 0; i < p.count; i++) m = Math.max(m, p.getY(i));
			return m;
		};
		// a full crease on the top loop keeps the top face on its plane; without it the top rounds off
		expect(maxY(creased)).toBeCloseTo(1, 5);
		expect(maxY(plain)).toBeLessThan(0.95);
	});
	it('a channel that no longer fits the triangle count is dropped by the import, never re-fitted', () => {
		const g = new THREE.BoxGeometry(2, 2, 2);
		g.userData.__edges = { at: [0, 999], val: [255, 255] };
		expect(geometryArrays(g).arrays.edges).toBeNull();
	});
	it('derived helpers: sharp from angle (12 cube edges), crease from sharp, seams from the box UV islands', () => {
		const om = omOf(boxSrc());
		expect(ops.sharpFromAngle(om, 30)).toEqual({ changed: 12 });
		expect(ops.sharpFromAngle(om, 30)).toMatchObject({ error: expect.stringMatching(/No unmarked edges/) });
		expect(ops.creaseFromSharp(om)).toEqual({ changed: 12 });
		expect(ops.seamsFromIslands(om)).toEqual({ changed: 12 });
		expect(ops.markCounts(om.mesh)).toEqual({ creased: 12, sharp: 12, seams: 12 });
		// the flat diagonals inside each square are never sharp
		const flat = omOf(boxSrc());
		expect(ops.sharpFromAngle(flat, 100)).toMatchObject({ error: expect.any(String) });
	});
});

describe('mesh health + Repair (owner addition, 5 Dec)', () => {
	it('a clean cube says so; Repair has nothing to do', () => {
		const om = omOf(boxSrc());
		expect(ops.meshHealth(om.mesh)).toMatchObject({ openEdges: 0, nonManifold: 0, zeroArea: 0, flipped: 0, clean: true });
		expect(ops.healthSentence(ops.meshHealth(om.mesh))).toBe('Mesh is clean');
		expect(ops.repairMesh(om, { weld: (o) => ops.mergeByDistance(o, 0.001) })).toMatchObject({ error: expect.stringMatching(/^Nothing to repair/) });
	});
	it('unwelded soup (cracks under the import weld): open edges -> weld -> clean', () => {
		const src = boxSrc();
		// shift each face's corners a little apart (0.2 mm per axis: over the import weld, within Merge by Distance's 1 mm on the diagonal)
		const g = new THREE.BoxGeometry(2, 2, 2).toNonIndexed();
		const p = g.attributes.position.array;
		for (let i = 0; i < p.length; i++) p[i] += ((Math.floor(i / 18) % 3) - 1) * 0.0002;
		const om = omOf({ positions: p, uv: g.attributes.uv.array });
		const h = ops.meshHealth(om.mesh);
		expect(h.openEdges).toBeGreaterThan(0);
		expect(ops.healthSentence(h)).toMatch(/open edges/);
		const r = /** @type {any} */ (ops.repairMesh(om, { weld: (o) => ops.mergeByDistance(o, 0.001) }));
		expect('error' in r).toBe(false);
		expect(r.welded).toBeGreaterThan(0);
		expect(r.after).toMatchObject({ openEdges: 0, clean: true });
		expect(ops.repairSentence(r)).toMatch(/^Repaired: welded \d+ vertices.*Mesh is clean$/);
		void src;
	});
	it('inside-out cube (BUG-C2 shape): Repair turns it outward; one flipped face: Repair flips exactly that one', () => {
		const src = boxSrc();
		const rev = Uint16Array.from(src.index);
		for (let i = 0; i < rev.length; i += 3) [rev[i + 1], rev[i + 2]] = [rev[i + 2], rev[i + 1]];
		const om = omOf({ ...src, index: rev });
		expect(signedVolume(ops.opOutput(om).positions)).toBeLessThan(0);
		const r = /** @type {any} */ (ops.repairMesh(om, {}));
		expect(r.flipped).toBeGreaterThan(0);
		expect(signedVolume(ops.opOutput(om).positions)).toBeCloseTo(8, 4);
		const one = Uint16Array.from(src.index);
		[one[1], one[2]] = [one[2], one[1]];
		const om2 = omOf({ ...src, index: one });
		expect(ops.meshHealth(om2.mesh).flipped).toBeGreaterThan(0);
		const r2 = /** @type {any} */ (ops.repairMesh(om2, {}));
		expect(r2.flipped).toBe(1);
		expect(r2.after.clean).toBe(true);
		expect(signedVolume(ops.opOutput(om2).positions)).toBeCloseTo(8, 4);
	});
	it('a collinear needle (a T-junction sliver) goes without moving the outline', () => {
		// square A(0,0) B(2,0) C(2,2) D(0,2), M(1,0) on AB; the needle A-M-B has zero area
		const positions = [0, 0, 0, 2, 0, 0, 2, 2, 0, 0, 2, 0, 1, 0, 0];
		const index = [0, 4, 2, 4, 1, 2, 0, 2, 3, 0, 1, 4];
		const om = omOf({ positions, index, partition: [[0], [1], [2], [3]] });
		expect(ops.meshHealth(om.mesh).zeroArea).toBe(1);
		const r = /** @type {any} */ (ops.repairMesh(om, {}));
		expect(r.slivers).toBeGreaterThan(0);
		expect(r.after.zeroArea).toBe(0);
		const out = ops.opOutput(om).positions;
		let area = 0;
		const xs = new Set();
		for (let i = 0; i < out.length; i += 9) {
			area += Math.abs((out[i + 3] - out[i]) * (out[i + 7] - out[i + 1]) - (out[i + 6] - out[i]) * (out[i + 4] - out[i + 1])) / 2;
			for (let k = 0; k < 9; k += 3) xs.add(out[i + k] + ',' + out[i + k + 1]);
		}
		expect(area).toBeCloseTo(4, 6);
		expect([...xs].sort()).toEqual(['0,0', '0,2', '2,0', '2,2']);
	});
});
