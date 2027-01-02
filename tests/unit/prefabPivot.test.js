// @ts-nocheck
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { prefabPivot, shiftGlbRoots } from '../../src/lib/prefabSync.js';

// Owner bug: a prefab kept its scene offset, so the gizmo sat metres from the meshes.
// prefabPivot is the point a prefab turns about; shiftGlbRoots writes the .glb around it.

const box = (x, y, z) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
	m.position.set(x, y, z);
	return m;
};

/** a GLB as GLTFExporter writes it for an array of roots: one scene, the roots as its nodes,
 * TRS or a matrix per node, then a BIN chunk. Node has no FileReader, so the exporter itself
 * cannot run here; the e2e prefab-pivot drives the real export. */
const makeGlb = (objects) => {
	const nodes = objects.map((o) =>
		o.matrixAutoUpdate ? { translation: o.position.toArray(), mesh: 0 } : { matrix: o.matrix.toArray(), mesh: 0 }
	);
	const json = { asset: { version: '2.0' }, scenes: [{ nodes: nodes.map((_, i) => i) }], scene: 0, nodes, buffers: [{ byteLength: 12 }] };
	const text = new TextEncoder().encode(JSON.stringify(json));
	const jsonLen = Math.ceil(text.length / 4) * 4;
	const bin = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
	const out = new Uint8Array(12 + 8 + jsonLen + 8 + bin.length);
	const v = new DataView(out.buffer);
	v.setUint32(0, 0x46546c67, true);
	v.setUint32(4, 2, true);
	v.setUint32(8, out.length, true);
	v.setUint32(12, jsonLen, true);
	v.setUint32(16, 0x4e4f534a, true);
	out.fill(0x20, 20, 20 + jsonLen);
	out.set(text, 20);
	v.setUint32(20 + jsonLen, bin.length, true);
	v.setUint32(24 + jsonLen, 0x004e4942, true);
	out.set(bin, 28 + jsonLen);
	return out.buffer;
};
const jsonOf = (glb) => {
	const v = new DataView(glb);
	return JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, v.getUint32(12, true))));
};

describe('prefabPivot', () => {
	it('one object turns about its own origin', () => {
		expect(prefabPivot([box(6, 0.5, -10)]).toArray()).toEqual([6, 0.5, -10]);
	});
	it('a selection turns about the bottom centre of its bounds', () => {
		expect(prefabPivot([box(6, 0.5, -10), box(8, 0.5, -10)]).toArray()).toEqual([7, 0, -10]);
	});
});

describe('shiftGlbRoots', () => {
	it('moves the root nodes by -offset and keeps a valid GLB', () => {
		const objects = [box(6, 0.5, -10), box(8, 0.5, -10)];
		const glb = makeGlb(objects);
		const before = jsonOf(glb).nodes.map((n) => n.translation);
		// the counterfactual: without the shift the file carries the scene offset
		expect(before).toEqual([
			[6, 0.5, -10],
			[8, 0.5, -10]
		]);
		const out = shiftGlbRoots(glb, prefabPivot(objects));
		const v = new DataView(out);
		expect(v.getUint32(8, true)).toBe(out.byteLength);
		expect(v.getUint32(12, true) % 4).toBe(0);
		expect(jsonOf(out).nodes.map((n) => n.translation)).toEqual([
			[-1, 0.5, 0],
			[1, 0.5, 0]
		]);
		// the BIN chunk is carried over byte for byte (the geometry survives)
		const binAt = (b) => 20 + new DataView(b).getUint32(12, true);
		expect(new Uint8Array(out, binAt(out))).toEqual(new Uint8Array(glb, binAt(glb)));
		expect(jsonOf(out).buffers).toEqual(jsonOf(glb).buffers);
	});
	it('moves a root that carries a matrix', () => {
		const m = box(6, 0.5, -10);
		m.rotation.y = 0.5;
		m.matrixAutoUpdate = false;
		m.updateMatrix();
		const glb = makeGlb([m]);
		const out = shiftGlbRoots(glb, { x: 6, y: 0.5, z: -10 });
		const node = jsonOf(out).nodes[0];
		expect(node.matrix.slice(12, 15).map((n) => Math.round(n * 1e6) / 1e6)).toEqual([0, 0, 0]);
	});
	it('leaves bytes that are not a GLB alone', () => {
		const junk = new ArrayBuffer(32);
		expect(shiftGlbRoots(junk, { x: 1, y: 0, z: 0 })).toBe(junk);
	});
});
