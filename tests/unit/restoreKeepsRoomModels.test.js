// @ts-nocheck: scene fixtures built ad hoc
// A reloaded tab pressing Restore inside a shared session: an imported model the session holds WHOLE stays (it is not
// taken out and read again from the draft), and so does a multi-material mesh the session holds. A still shape standing
// in for the model, or a model whose file is still being read, is not whole: the draft's copy goes in. Where the kept
// model differs from the draft's, the draft is kept as the earlier copy and one message says so. Alone, a restore
// replaces both as before. IndexedDB is mocked (none under node).
import { beforeEach, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import { packGlb } from '../../src/lib/gltfOptimize/glbPost.js';

// runes are shimmed: the message's part reaches a few `.svelte.js` modules at import
globalThis.$state = (v) => v;
globalThis.$state.raw = (v) => v;
globalThis.$derived = (v) => v;
globalThis.$derived.by = (f) => f();
globalThis.$effect = () => {};
globalThis.$effect.root = (f) => f();

const stored = new Map();
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => stored.get(k),
	idbPut: async (k, v) => {
		stored.set(k, v);
	},
	idbDelete: async (k) => {
		stored.delete(k);
	},
	idbKeys: async () => [...stored.keys()]
}));
vi.mock('../../src/lib/geometries.svelte.js', () => ({}));

const { peers, toastStore } = await import('../../src/stores/appStore');
const { objectsGroup } = await import('../../src/stores/sceneStore');
const models = await import('../../src/lib/animatedImports');
const clips = await import('../../src/lib/animationPreview.js');
const autosave = await import('../../src/lib/autosave.js');

const U = '11111111-1111-4111-8111-111111111111';
const M = '22222222-2222-4222-8222-222222222222';
/** Hips > Arm with one clip, Walk */
function glb() {
	const f = new Float32Array([0, 1, 0, 0, 0, 1, 0, 0, Math.SQRT1_2, Math.SQRT1_2]);
	return packGlb({
		asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }],
		nodes: [{ name: 'Hips', children: [1] }, { name: 'Arm', translation: [0, 1, 0] }],
		buffers: [{ byteLength: f.byteLength }],
		bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 8 }, { buffer: 0, byteOffset: 8, byteLength: 32 }],
		accessors: [{ bufferView: 0, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] }, { bufferView: 1, componentType: 5126, count: 2, type: 'VEC4' }],
		animations: [{ name: 'Walk', samplers: [{ input: 0, output: 1 }], channels: [{ sampler: 0, target: { node: 1, path: 'rotation' } }] }]
	}, new Uint8Array(f.buffer)).buffer;
}
let group, sent;
const find = (uuid = U) => group.getObjectByProperty('uuid', uuid);
const link = () => peers.set({ openedPeers: new Set(['guest']), connections: { guest: { open: true } }, send: (m) => sent.push(m) });
const place = (extra = {}) => models.applyObjectFile({ uuid: U, name: 'Ana', kind: 'gltf', buffer: glb(), ...extra });
/** the draft's entry for the model as it stands now */
const entryNow = () => structuredClone(models.animatedImportsSnapshot(group).find((e) => e.uuid === U));
const restore = async (s) => {
	autosave.restoreAvailable.set({ snapshot: { ts: 1000, objects: 1, ...s } });
	await autosave.restoreSnapshot();
};
const keptNote = () => get(toastStore).filter((t) => t.id === 'restore-kept-shared');
const twoMaterials = (name) => {
	const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [new THREE.MeshStandardMaterial(), new THREE.MeshStandardMaterial()]);
	mesh.uuid = M;
	mesh.name = name;
	return mesh;
};
const draftMesh = () => [{ uuid: M, element: twoMaterials('draft').toJSON() }];

beforeEach(() => {
	models.dropAllAnimatedImports();
	clips.animations.set({});
	group = new THREE.Group();
	new THREE.Scene().add(group);
	objectsGroup.set(group);
	sent = [];
	peers.set(null);
	stored.clear();
	toastStore.set([]);
	autosave.debugNewBoot();
});

it('1. linked: a whole model the session holds stays as it is, and nothing about it is sent', async () => {
	await place();
	const draft = entryNow();
	// the other tab moved and renamed it during the reload
	const held = find();
	held.position.set(3, 0, 0);
	held.name = 'Bea';
	link();
	await restore({ animated: [draft] });
	expect(find()).toBe(held);
	expect(find().name).toBe('Bea');
	expect(find().position.x).toBe(3);
	expect(sent.filter((m) => m.type === 'objectfile')).toEqual([]);
});

it('2. linked: a still shape standing in for the model is not whole, the draft copy goes in', async () => {
	await place();
	const draft = entryNow();
	models.dropAllAnimatedImports();
	group.clear();
	const shape = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
	shape.uuid = U;
	group.add(shape);
	link();
	await restore({ animated: [draft] });
	expect(find()).not.toBe(shape);
	expect(models.hasAnimatedImport(U)).toBe(true);
	expect(find().name).toBe('Ana');
	expect(sent.filter((m) => m.type === 'objectfile').length).toBe(1);
});

it('3. linked: a model whose newer file is still being read is not whole, the draft copy goes in', async () => {
	await place();
	const draft = entryNow();
	const held = find();
	link();
	// its file is held open until the restore is over
	let land;
	const arriving = models.applyObjectFile({ uuid: U, name: 'Late', kind: 'gltf', buffer: glb(), replace: true, parsed: new Promise((resolve) => (land = resolve)) });
	await restore({ animated: [draft] });
	land({ root: new THREE.Group(), animations: [] });
	await arriving;
	expect(find()).not.toBe(held);
	expect(find().name).toBe('Ana');
});

it('4. alone: the draft copy replaces the model as before', async () => {
	await place();
	const draft = entryNow();
	const held = find();
	held.name = 'Bea';
	await restore({ animated: [draft] });
	expect(find()).not.toBe(held);
	expect(find().name).toBe('Ana');
	expect(keptNote()).toEqual([]);
	expect([...stored.keys()].filter((key) => key !== 'latest')).toEqual([]);
});

it('5. linked, the model differs from the draft: the draft is kept as the earlier copy and one message says so', async () => {
	await place();
	const draft = entryNow();
	find().position.set(3, 0, 0);
	link();
	// the draft as it lies on disk
	const snapshot = { ts: 1000, objects: 1, animated: [draft] };
	stored.set('latest', snapshot);
	await restore(snapshot);
	expect(keptNote().length).toBe(1);
	expect(keptNote()[0].text).toContain('Ana');
	expect(keptNote()[0].text).toContain('earlier copy');
	expect(stored.get(autosave.EARLIER_KEY).animated).toEqual([draft]);
	// the page's first write replaces the newest copy and leaves the draft as the earlier one
	autosave.autosaveEnabled.set(true);
	await autosave.saveNow();
	expect(stored.get('latest').ts).not.toBe(1000); // premise: it wrote
	expect(stored.get(autosave.EARLIER_KEY).animated).toEqual([draft]);
});

it('6. linked, the model equals the draft: no message, no earlier copy', async () => {
	await place();
	const draft = entryNow();
	link();
	await restore({ animated: [draft] });
	expect(keptNote()).toEqual([]);
	expect([...stored.keys()].filter((key) => key !== 'latest')).toEqual([]);
});

it('7. linked: a multi-material mesh the session holds stays', async () => {
	const held = twoMaterials('session');
	group.add(held);
	link();
	await restore({ multiMaterial: draftMesh() });
	expect(find(M)).toBe(held);
	expect(find(M).name).toBe('session');
});

it('8. linked: the draft mesh still takes the place of the parts a draft left for it', async () => {
	const twin = new THREE.Group();
	twin.uuid = M;
	twin.position.set(2, 0, 0);
	group.add(twin);
	link();
	await restore({ multiMaterial: draftMesh() });
	expect(find(M).isMesh).toBe(true);
	expect(find(M).name).toBe('draft');
	expect(find(M).position.x).toBe(2);
});

it('9. alone: the draft mesh replaces a multi-material mesh as before', async () => {
	const held = twoMaterials('here');
	group.add(held);
	await restore({ multiMaterial: draftMesh() });
	expect(find(M)).not.toBe(held);
	expect(find(M).name).toBe('draft');
});
