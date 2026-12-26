// @ts-nocheck
// A rigged model that was moved must still be hit by a ray (skinnedPicking.js). The trap: something
// measures the model after it was placed and before its first frame, and three keeps that box for good.
import { describe, it, expect, beforeAll, vi } from 'vitest';
import * as THREE from 'three';
import { ensureBoundsTrees } from '../../src/lib/bvhPicking.js'; // the app's own door: it brings skinnedPicking along
import { skinnedPickingDebug } from '../../src/lib/skinnedPicking.js';

/** a 0.4 m box skinned to two bones that hang beside the mesh, the way a glTF comes in */
function rigged() {
	const root = new THREE.Group();
	const geometry = new THREE.BoxGeometry(0.4, 0.4, 0.4, 2, 4, 2).translate(0, 0.2, 0);
	const n = geometry.attributes.position.count;
	const index = new Uint16Array(n * 4);
	const weight = new Float32Array(n * 4);
	for (let i = 0; i < n; i++) {
		const up = Math.min(1, Math.max(0, geometry.attributes.position.getY(i) / 0.4)); // a weight under 0 gets the full test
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

describe('the fast ray test is a chunk of its own', () => {
	/** the import is over, and what waited for it has run; asks for nothing itself */
	const landed = async () => {
		await vi.dynamicImportSettled();
		await new Promise((done) => setTimeout(done, 20));
	};

	it('a ray before it is here is answered in full, and fetches it', async () => {
		const { root } = rigged();
		const before = skinnedPickingDebug();
		const hits = hitsAt(root, mid(root));
		expect(hits).toBeGreaterThan(0);
		expect(skinnedPickingDebug().plain).toBe(before.plain + 1);
		await landed();
		expect(hitsAt(root, mid(root))).toBe(hits);
		expect(skinnedPickingDebug()).toMatchObject({ rays: before.rays + 2, plain: before.plain + 1, built: before.built + 1 });
	});

	it('measuring a rigged model fetches it, so the first ray finds it here', async () => {
		vi.resetModules();
		const fresh = await import('../../src/lib/skinnedPicking.js');
		const { root, mesh } = rigged();
		mesh.computeBoundingSphere();
		await landed();
		expect(hitsAt(root, mid(root))).toBeGreaterThan(0);
		expect(fresh.skinnedPickingDebug()).toMatchObject({ rays: 1, plain: 0, built: 1 });
	});
});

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

// The ray test skips most triangles, and must answer exactly what testing every one of them answers.
describe('a ray at a rigged model', () => {
	/** the copy the prototype uses now (the test above loaded a second one) @type {any} */
	let picking;
	beforeAll(async () => {
		picking = await import('../../src/lib/skinnedPicking.js');
		await picking.loadSkinnedPatches();
	});
	let seed = 7;
	const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
	const between = (a, b) => a + (b - a) * rand();

	/** a bumpy tube along a chain of bones, every point on up to four of them */
	function animal({ bones: boneCount = 8, around = 20, along = 40, indexed = true, morph = false, sum = 1 } = {}) {
		let geometry = new THREE.CylinderGeometry(0.2, 0.3, 2, around, along);
		if (!indexed) geometry = geometry.toNonIndexed();
		const p = geometry.attributes.position;
		const index = new Uint16Array(p.count * 4);
		const weight = new Float32Array(p.count * 4);
		for (let i = 0; i < p.count; i++) {
			const at = ((p.getY(i) + 1) / 2) * (boneCount - 1);
			const w = [0, 1, 2, 3].map((k) => {
				index[i * 4 + k] = Math.min(boneCount - 1, Math.max(0, Math.floor(at) - 1 + k));
				return Math.max(0, 1.6 - Math.abs(at - (Math.floor(at) - 1 + k)));
			});
			const total = w.reduce((a, b) => a + b, 0);
			w.forEach((x, k) => (weight[i * 4 + k] = (x / total) * sum));
		}
		geometry.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4));
		geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weight, 4));
		if (morph) {
			const d = new Float32Array(p.count * 3);
			for (let i = 0; i < p.count; i++) if (p.getY(i) > 0.5) d[i * 3] = 0.8;
			geometry.morphAttributes.position = [new THREE.BufferAttribute(d, 3)];
			geometry.morphTargetsRelative = true;
		}
		const chain = Array.from({ length: boneCount }, (_, i) => {
			const bone = new THREE.Bone();
			bone.position.y = i ? 2 / (boneCount - 1) : -1;
			return bone;
		});
		chain.reduce((a, b) => (a.add(b), b));
		const root = new THREE.Group();
		const mesh = new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial());
		root.add(chain[0], mesh);
		root.updateMatrixWorld(true);
		mesh.bind(new THREE.Skeleton(chain), new THREE.Matrix4());
		return { root, mesh, chain };
	}

	const pose = ({ root, mesh, chain }) => {
		root.position.set(between(-40, 40), between(-2, 2), between(-40, 40));
		root.rotation.set(rand() * 6, rand() * 6, rand() * 6);
		root.scale.set(between(0.2, 3), between(0.2, 3), between(0.2, 3));
		for (const bone of chain) bone.rotation.set(between(-0.7, 0.7), between(-0.7, 0.7), between(-0.7, 0.7));
		if (mesh.morphTargetInfluences) mesh.morphTargetInfluences[0] = rand();
		root.updateMatrixWorld(true);
	};

	/** every triangle, the way three does it with no sphere and no box before it */
	const plain = (mesh, ray) => {
		const out = [];
		mesh._computeIntersections(ray, out, ray.ray.clone().applyMatrix4(mesh.matrixWorld.clone().invert()));
		return out.sort((a, b) => a.distance - b.distance);
	};
	const brief = (hits) => hits.map((h) => [h.faceIndex, h.distance, h.face.materialIndex, h.uv?.x, h.normal?.x]);

	/** rays at a point ON the model as it is drawn now, and some past it */
	function compare(made, poses, each) {
		let hits = 0;
		for (let i = 0; i < poses; i++) {
			pose(made);
			for (let j = 0; j < each; j++) {
				const at = made.mesh.getVertexPosition(Math.floor(rand() * made.mesh.geometry.attributes.position.count), new THREE.Vector3());
				made.mesh.localToWorld(at.add(new THREE.Vector3(between(-0.1, 0.1), between(-0.1, 0.1), between(-0.1, 0.1))));
				const eye = at.clone().add(new THREE.Vector3(between(-5, 5), between(-5, 5), between(-5, 5)));
				const ray = new THREE.Raycaster(eye, at.sub(eye).normalize(), 0, j % 5 ? Infinity : 4);
				const got = ray.intersectObject(made.root, true);
				const want = plain(made.mesh, ray);
				expect(brief(got)).toEqual(brief(want));
				hits += want.length;
			}
		}
		return hits;
	}

	it.each([
		['indexed', {}],
		['not indexed', { indexed: false }],
		['with a morph target', { morph: true }],
		['weights a little off 1', { sum: 0.992 }],
		['weights far off 1 (the plain test)', { sum: 0.7, along: 20 }]
	])('hits what testing every triangle hits: %s', (_, options) => {
		expect(compare(animal(options), 8, 20)).toBeGreaterThan(80);
	});

	it('and with two sides, material groups and a draw range', () => {
		const made = animal();
		made.mesh.material.side = THREE.DoubleSide;
		expect(compare(made, 6, 25)).toBeGreaterThan(100);
		made.mesh.material.side = THREE.BackSide;
		expect(compare(made, 6, 25)).toBeGreaterThan(50);
		made.mesh.material = [new THREE.MeshBasicMaterial(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), new THREE.MeshBasicMaterial()];
		expect(compare(made, 6, 25)).toBeGreaterThan(50);
		made.mesh.geometry.setDrawRange(900, 2400);
		expect(compare(made, 6, 25)).toBeGreaterThan(20);
		expect(made.mesh.geometry.drawRange).toEqual({ start: 900, count: 2400 });
	});

	it('works out a small part of the triangles', () => {
		const made = animal({ around: 80, along: 280 });
		const total = made.mesh.geometry.index.count / 3;
		pose(made);
		const before = picking.skinnedPickingDebug();
		let hits = 0;
		for (let i = 0; i < 60; i++) {
			const at = made.mesh.localToWorld(made.mesh.getVertexPosition(Math.floor(rand() * 20000), new THREE.Vector3()));
			const eye = at.clone().add(new THREE.Vector3(between(-5, 5), between(-5, 5), between(-5, 5)));
			hits += new THREE.Raycaster(eye, at.sub(eye).normalize()).intersectObject(made.root, true).length;
		}
		const after = picking.skinnedPickingDebug();
		expect(hits).toBeGreaterThan(50);
		expect(after.built - before.built).toBe(1);
		expect(after.plain).toBe(before.plain);
		expect((after.triangles - before.triangles) / (after.rays - before.rays)).toBeLessThan(total * 0.2);
	});

	it('sees an edited shape, and builds no bounds tree it would never use', () => {
		const made = animal();
		compare(made, 1, 5);
		const p = made.mesh.geometry.attributes.position;
		for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + 3);
		p.needsUpdate = true;
		expect(compare(made, 3, 20)).toBeGreaterThan(20);
		ensureBoundsTrees(made.root);
		expect(made.mesh.geometry.boundsTree).toBeUndefined();
	});
});
