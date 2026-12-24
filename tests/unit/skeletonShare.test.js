import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
// @ts-ignore - three addons ship no declarations here (project-wide)
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { shareSkeletons, cloneSkinned } from '../../src/lib/skeletonShare.js';
import { createGltfLoader } from '../../src/lib/gltfLoader.js';

/** two pieces on one skeleton of three bones, plus a third piece bound at other bind numbers when `odd` */
function animal(odd = false) {
	const root = new THREE.Group();
	const bones = [0, 1, 2].map((i) => Object.assign(new THREE.Bone(), { name: 'b' + i }));
	bones[0].add(bones[1]); bones[1].add(bones[2]);
	bones[1].position.set(0, 1, 0); bones[2].position.set(0.3, 1, 0);
	root.add(bones[0]);
	root.updateMatrixWorld(true);
	const skeleton = new THREE.Skeleton(bones);
	for (let k = 0; k < (odd ? 3 : 2); k++) {
		const geo = new THREE.BoxGeometry(0.4, 2, 0.4, 1, 6, 1).translate(0.1 * k, 1, 0), p = geo.attributes.position;
		const index = [], weight = [];
		for (let i = 0; i < p.count; i++) { const w = Math.min(1, Math.max(0, p.getY(i) / 2)); index.push(0, 1, 2, 0); weight.push((1 - w) * 0.5, 0.5, w * 0.5, 0); }
		geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(index, 4));
		geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weight, 4));
		const mesh = new THREE.SkinnedMesh(geo, new THREE.MeshBasicMaterial());
		const own = k === 2 ? new THREE.Skeleton(bones, skeleton.boneInverses.map((m) => m.clone().multiply(new THREE.Matrix4().makeTranslation(0.05, 0, 0)))) : skeleton;
		mesh.bind(own, new THREE.Matrix4().makeTranslation(0, 0.1 * k, 0));
		root.add(mesh);
	}
	return root;
}
/** @param {any} root @returns {any[]} */
function skins(root) {
	/** @type {any[]} */
	const out = [];
	root.traverse((/** @type {any} */ o) => o.isSkinnedMesh && out.push(o));
	return out;
}
const count = (/** @type {any} */ root) => new Set(skins(root).map((m) => m.skeleton)).size;
/** every point of every piece in a bent pose */
function posed(/** @type {any} */ root) {
	['b0', 'b1', 'b2'].forEach((n, i) => root.getObjectByName(n).rotation.set(0.3 * i, 0.2, -0.4 * (i + 1)));
	root.updateMatrixWorld(true);
	return skins(root).flatMap((m) => {
		m.skeleton.update();
		return Array.from({ length: m.geometry.attributes.position.count }, (_, i) => m.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(m.matrixWorld).toArray()).flat();
	});
}

describe('one skeleton per animal', () => {
	it('three\'s own clone gives each piece one; ours gives the animal one, and every point stays exactly where it was', () => {
		const src = animal(), plain = clone(src), ours = cloneSkinned(src);
		expect([count(src), count(plain), count(ours)]).toEqual([1, 2, 1]);
		expect(posed(ours)).toEqual(posed(plain));
		// the copy moves by its own bones, never by the original's
		expect(skins(ours)[0].skeleton.bones[0]).toBe(ours.getObjectByName('b0'));
		expect(skins(ours)[1].bindMatrix.equals(skins(src)[1].bindMatrix)).toBe(true);
	});

	it('a piece bound at other numbers keeps its own', () => {
		const src = animal(true), plain = clone(src), ours = cloneSkinned(src);
		expect([count(plain), count(ours)]).toEqual([3, 2]);
		expect(posed(ours)).toEqual(posed(plain));
	});

	it('two animals side by side never share, and a second pass changes nothing', () => {
		const scene = new THREE.Group();
		scene.add(cloneSkinned(animal()), cloneSkinned(animal()));
		expect(count(shareSkeletons(scene))).toBe(2);
	});

	it('the app\'s loader: a file with one skin per piece, as three\'s exporter writes it', async () => {
		const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), joints = new Uint16Array(12), weights = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
		const inv = new Float32Array([...new THREE.Matrix4().toArray(), ...new THREE.Matrix4().makeTranslation(0, -1, 0).toArray()]);
		const parts = [pos, joints, weights, inv].map((a) => Buffer.from(a.buffer));
		let at = 0;
		const bufferViews = parts.map((b) => { const v = { buffer: 0, byteOffset: at, byteLength: b.length }; at += b.length; return v; });
		const json = {
			asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0, 2, 3] }],
			nodes: [{ name: 'a', children: [1] }, { name: 'b', translation: [0, 1, 0] }, { mesh: 0, skin: 0 }, { mesh: 0, skin: 1 }],
			meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } }] }],
			skins: [{ joints: [0, 1], inverseBindMatrices: 3 }, { joints: [0, 1], inverseBindMatrices: 3 }],
			accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }, { bufferView: 1, componentType: 5123, count: 3, type: 'VEC4' }, { bufferView: 2, componentType: 5126, count: 3, type: 'VEC4' }, { bufferView: 3, componentType: 5126, count: 2, type: 'MAT4' }],
			bufferViews, buffers: [{ byteLength: at }]
		};
		const text = Buffer.from(JSON.stringify(json).padEnd(Math.ceil(JSON.stringify(json).length / 4) * 4)), bin = Buffer.concat(parts);
		const word = (/** @type {number[]} */ ...n) => Buffer.from(new Uint32Array(n).buffer);
		const glb = Buffer.concat([word(0x46546c67, 2, 28 + text.length + bin.length, text.length, 0x4e4f534a), text, word(bin.length, 0x004e4942), bin]);
		/** @type {any} */
		const gltf = await new Promise((resolve, reject) => createGltfLoader().parse(new Uint8Array(glb).buffer, '', resolve, reject));
		expect(skins(gltf.scene).length).toBe(2);
		expect(count(gltf.scene)).toBe(1);
	});
});
