// @ts-nocheck
// A rigged model that was moved must still be hit by a ray (skinnedPicking.js). The trap: something
// measures the model after it was placed and before its first frame, and three keeps that box for good.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import '../../src/lib/bvhPicking.js'; // the app's own door: it brings skinnedPicking along

/** a 0.4 m box skinned to two bones that hang beside the mesh, the way a glTF comes in */
function rigged() {
	const root = new THREE.Group();
	const geometry = new THREE.BoxGeometry(0.4, 0.4, 0.4, 2, 4, 2).translate(0, 0.2, 0);
	const n = geometry.attributes.position.count;
	const index = new Uint16Array(n * 4);
	const weight = new Float32Array(n * 4);
	for (let i = 0; i < n; i++) {
		const up = geometry.attributes.position.getY(i) / 0.4;
		index[i * 4 + 1] = 1;
		weight[i * 4] = 1 - up;
		weight[i * 4 + 1] = up;
	}
	geometry.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
	geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
	const low = new THREE.Bone();
	const high = new THREE.Bone();
	high.position.y = 0.2;
	low.add(high);
	const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
	root.add(low, mesh);
	root.updateMatrixWorld(true);
	mesh.bind(new THREE.Skeleton([low, high]), new THREE.Matrix4());
	return { root, mesh, low, high };
}

/** hits of a level ray towards `at` */
const hitsAt = (root, at) =>
	new THREE.Raycaster(new THREE.Vector3(at.x, at.y, at.z + 5), new THREE.Vector3(0, 0, -1)).intersectObject(root, true).length;
const mid = (root) => root.localToWorld(new THREE.Vector3(0, 0.2, 0));

describe('a rigged model that was moved', () => {
	it('is hit after it was measured before its first frame', () => {
		const { root, mesh } = rigged();
		root.position.set(-3, 0.5, 2);
		const box = new THREE.Box3().setFromObject(root);
		root.updateMatrixWorld(true); // the first frame
		expect(box.min.x).toBeCloseTo(-3.2, 5);
		expect(box.max.z).toBeCloseTo(2.2, 5);
		expect(mesh.boundingBox.min.x).toBeCloseTo(-0.2, 5);
		expect(hitsAt(root, mid(root))).toBeGreaterThan(0);
	});

	it('is hit again after every later move, turn and scale', () => {
		const { root } = rigged();
		root.position.set(1, 0, 0);
		new THREE.Box3().setFromObject(root);
		for (const [x, y, z, turn, size] of [[4, 0, 0, 0, 1], [-6, 2, 1, 1, 3], [0, 0, -9, 2, 0.2]]) {
			root.position.set(x, y, z);
			root.rotation.y = turn;
			root.scale.setScalar(size);
			root.updateMatrixWorld(true);
			expect(hitsAt(root, mid(root))).toBeGreaterThan(0);
			expect(hitsAt(root, mid(root).add(new THREE.Vector3(size, 0, 0)))).toBe(0);
		}
	});

	it('keeps a sphere that is right too: the ray and culling both start with it', () => {
		const still = rigged().mesh;
		still.computeBoundingSphere();
		const { root, mesh } = rigged();
		root.position.set(20, 0, 0);
		for (const o of [root, ...root.children]) o.updateWorldMatrix(false, true); // the bones are current ...
		mesh.bindMatrixInverse.identity(); // ... and the mesh's own inverse is still the old one
		mesh.computeBoundingSphere();
		expect(mesh.boundingSphere.center.distanceTo(still.boundingSphere.center)).toBeLessThan(1e-5);
		expect(mesh.boundingSphere.radius).toBeCloseTo(still.boundingSphere.radius, 5);
	});
});
