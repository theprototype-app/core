// A character exported as GLB beside an object whose pivot was moved: the export works on copies then, and the copied
// skinned mesh named bones that were not in the file, so no program could open it.
import { beforeEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
/** @type {any} */ (globalThis).self = globalThis;
/** @type {any} */ (globalThis).$state = Object.assign((/** @type {any} */ v) => v, { raw: (/** @type {any} */ v) => v });
/** @type {any} */ (globalThis).ProgressEvent ??= class extends Event {}; // the loader reads a .gltf's data through fetch
/** @type {any} */ (globalThis).FileReader ??= class {
	/** @param {Blob} b */
	readAsDataURL(b) {
		b.arrayBuffer().then((buf) => {
			/** @type {any} */ (this).result = 'data:' + b.type + ';base64,' + Buffer.from(buf).toString('base64');
			/** @type {any} */ (this).onloadend?.();
		});
	}
	/** @param {Blob} b */
	readAsArrayBuffer(b) {
		b.arrayBuffer().then((buf) => {
			/** @type {any} */ (this).result = buf;
			/** @type {any} */ (this).onloadend?.();
		});
	}
};
vi.mock('../../src/lib/idb.js', () => ({ idbGet: async () => undefined, idbPut: async () => {}, idbUpdate: async () => {}, idbDelete: async () => {}, idbKeys: async () => [] }));
vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('../../src/lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
const { globalScene, objectsGroup } = await import('../../src/stores/sceneStore');
const files = await import('../../src/lib/fileHandler.svelte.js');

/** @type {any} */ let group;
/** @type {any} */ let hero;
/** @type {any} */ let door;
beforeEach(() => {
	const scene = new THREE.Scene();
	scene.add((group = new THREE.Group()));
	/** @type {any} */ (globalScene).set(scene);
	objectsGroup.set(group);
	hero = new THREE.Group();
	hero.name = 'Hero';
	const hip = Object.assign(new THREE.Bone(), { name: 'Hip' });
	const head = Object.assign(new THREE.Bone(), { name: 'Head' });
	head.position.y = 1;
	hip.add(head);
	const g = new THREE.BoxGeometry(0.4, 2, 0.4).translate(0, 1, 0);
	const n = g.attributes.position.count;
	g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : +(g.attributes.position.getY(i / 4) > 1))), 4));
	g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(Array.from({ length: n * 4 }, (_, i) => (i % 4 ? 0 : 1)), 4));
	const body = Object.assign(new THREE.SkinnedMesh(g, new THREE.MeshStandardMaterial()), { name: 'Body' });
	hero.add(hip, body);
	hero.updateMatrixWorld(true);
	body.bind(new THREE.Skeleton([hip, head]));
	door = Object.assign(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()), { name: 'Door' });
	door.userData.origin = [0.5, 0, 0];
	group.add(hero, door);
});
/** where the highest vertex is drawn with the head bent @param {any} root */
function bentTop(root) {
	const body = root.getObjectByName('Body');
	root.getObjectByName('Head').rotation.x = 1;
	root.updateMatrixWorld(true);
	const p = body.geometry.attributes.position;
	let top = 0;
	for (let i = 0; i < p.count; i++) if (p.getY(i) > p.getY(top)) top = i;
	return body.getVertexPosition(top, new THREE.Vector3()).applyMatrix4(body.matrixWorld).toArray().map((/** @type {number} */ v) => +v.toFixed(3));
}
const open = (/** @type {any} */ data) => new GLTFLoader().parseAsync(data, '');

it('the bytes of a character and a moved pivot open, and the character bends', async () => {
	const { scene } = await open(await files.gltfBytesFor([hero, door], { binary: true }));
	expect(bentTop(scene)).toEqual(bentTop(hero));
	expect(scene.getObjectByName('Door')?.position.x).toBeCloseTo(0.5); // the pivot is in the file
	expect(hero.getObjectByName('Body').skeleton.bones[1]).toBe(hero.getObjectByName('Head')); // the live one is untouched
	expect(door.userData.origin).toEqual([0.5, 0, 0]);
});
it('the downloaded .gltf opens too', async () => {
	/** @type {Blob[]} */
	const saved = [];
	const link = { style: {}, click() {} };
	vi.stubGlobal('document', { createElement: () => link, body: { appendChild() {}, removeChild() {} } });
	vi.stubGlobal('window', { ...globalThis, URL: { createObjectURL: (/** @type {Blob} */ b) => (saved.push(b), 'blob:x'), revokeObjectURL() {} } });
	try {
		files.exportObjectsAsGltf([hero, door], 'both.gltf');
		await vi.waitFor(() => expect(saved.length).toBe(1), 5000);
	} finally {
		vi.unstubAllGlobals();
	}
	const { scene } = await open(await saved[0].text());
	expect(bentTop(scene)).toEqual(bentTop(hero));
});
