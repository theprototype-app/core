// @ts-nocheck: scene fixtures built ad hoc
// An untouched kit piece stays a short reference whichever reader made it; a real edit is always saved whole.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
globalThis.self ??= globalThis;
globalThis.ProgressEvent ??= class extends Event {};
globalThis.FileReader ??= class {
	readAsDataURL(blob) {
		blob.arrayBuffer().then((buf) => { this.result = `data:${blob.type || 'application/octet-stream'};base64,` + Buffer.from(buf).toString('base64'); this.onloadend?.(); });
	}
	readAsArrayBuffer(blob) {
		blob.arrayBuffer().then((buf) => { this.result = buf; this.onloadend?.(); });
	}
};
const packs = await import('../../src/lib/packRefs');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const { stampGltfPrimitives } = await import('../../src/lib/animatedImports');

const write = (root) => new GLTFExporter().parseAsync(root, { binary: true, onlyVisible: false });
const read = async (bytes, stamp) => {
	const gltf = await new GLTFLoader().parseAsync(bytes, '');
	if (stamp) stampGltfPrimitives(gltf);
	return gltf.scene;
};
const part = (root, name) => root.getObjectByName(name);
let file;
beforeAll(async () => {
	const root = new THREE.Group();
	for (const [name, color, x] of [['wall', 0x884422, 0], ['roof', 0x2244aa, 2]]) {
		const m = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshStandardMaterial({ color }));
		m.name = name;
		m.position.x = x;
		root.add(m);
	}
	file = await write(root);
});
const ref = { pack: 'p', item: 'house', path: 'house/house.glb' };
let n = 0;
/** the piece as it was placed: `stamp` = its reader notes where each part was in the file */
const placed = async (stamp) => {
	const root = await read(file, stamp);
	packs.stampPackRef(root, ref, 'h' + ++n);
	return root;
};
/** the piece as it comes back from a save that wrote it whole */
const again = async (root) => {
	root.name = 'Piece';
	const holder = new THREE.Group();
	holder.add(root);
	const out = part(await read(await write(holder), true), 'Piece');
	out.userData.packRef = root.userData.packRef;
	return out;
};
/** the piece as a scene file fills it from its reference */
const filled = async () => {
	vi.stubGlobal('fetch', async () => new Response(file.slice(0), { status: 200 }));
	const stub = new THREE.Group();
	stub.userData = { packRef: { ...ref }, packStub: true };
	const scene = new THREE.Group();
	scene.add(stub);
	objectsGroup.set(scene); // only a piece in the scene is filled
	expect(await packs.fillPackRef(stub)).toBe(true);
	return stub;
};
const EDITS = {
	'a part renamed': (r) => (part(r, 'wall').name = 'door'),
	'a colour changed': (r) => part(r, 'wall').material.color.set(0xff0000),
	'its geometry changed': (r) => {
		const wall = part(r, 'wall');
		wall.geometry = wall.geometry.clone();
		wall.geometry.attributes.position.setX(0, 9);
	},
	'a part moved': (r) => (part(r, 'wall').position.y = 3),
	'a child added': (r) => r.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial())),
	'a child removed': (r) => part(r, 'wall').removeFromParent(),
	'a note of its own on a part': (r) => (part(r, 'wall').userData.name = 'my wall')
};
const PIECES = { 'placed from a pack': () => placed(false), 'placed, its reader notes the file parts': () => placed(true), 'filled from a scene': filled };

describe.each(Object.entries(PIECES))('a piece %s', (_, make) => {
	it('untouched: a reference, also after a trip through a file', async () => {
		const root = await make();
		expect(packs.isPristinePackRef(root)).toBe(true);
		expect(packs.isPristinePackRef(await again(root))).toBe(true);
	});
	it.each(Object.entries(EDITS))('%s: saved whole, also after a trip through a file', async (__, edit) => {
		const root = await make();
		edit(root);
		root.updateMatrixWorld(true);
		expect(packs.isPristinePackRef(root)).toBe(false);
		expect(packs.isPristinePackRef(await again(root))).toBe(false);
	});
});
it('a part that is another part of the file is an edit; one whose reader did not say is not', async () => {
	const root = await placed(true);
	const print = packs.fingerprintOf(root);
	const other = root.clone();
	part(other, 'wall').userData.gltfPrimitive = [7, 0];
	expect(packs.sameFingerprint(print, packs.fingerprintOf(other))).toBe(false);
	expect(packs.sameFingerprint(packs.fingerprintOf(other), print)).toBe(false);
	delete part(other, 'wall').userData.gltfPrimitive;
	expect(packs.sameFingerprint(print, packs.fingerprintOf(other))).toBe(true);
});
