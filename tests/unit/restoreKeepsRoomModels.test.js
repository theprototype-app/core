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
/** the browser cannot write (storage full) */
let putFails = false;
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => stored.get(k),
	idbPut: async (k, v) => {
		if (putFails) throw new Error('QuotaExceededError');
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
	putFails = false;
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

// The draft that holds an own version the message named: it stays the earlier copy until it is restored outside a
// session or passed over in the question (7 days at most), and a protected earlier copy is not pushed out for it.
const DAY = 24 * 3600_000;
/** row 5 with a fresh date: Ana differs, the draft is the earlier copy and the message came */
async function ownVersionKept() {
	await place();
	const draft = entryNow();
	find().position.set(3, 0, 0);
	link();
	const snapshot = { ts: Date.now() - 60_000, objects: 1, animated: [draft] };
	stored.set('latest', snapshot);
	await restore(snapshot);
	expect(keptNote().length).toBe(1); // premise
	autosave.autosaveEnabled.set(true);
	await autosave.saveNow();
	expect(stored.get(autosave.EARLIER_KEY).animated).toEqual([draft]); // premise
	return { draft, snapshot };
}

it('10. the message names the way out', async () => {
	await ownVersionKept();
	expect(keptNote()[0].text).toContain('Your own version is saved as the earlier copy; restore it outside this session to use it.');
});

it('11. reload, join, Restore earlier copy: the shared model wins again and the own version is STILL the earlier copy', async () => {
	const { draft, snapshot } = await ownVersionKept();
	autosave.debugNewBoot();
	toastStore.set([]);
	const newest = stored.get('latest');
	expect(newest.ts).not.toBe(snapshot.ts); // premise: another copy is the newest one
	autosave.restoreAvailable.set({ snapshot: newest, earlier: { ts: snapshot.ts, objects: 1 } });
	await autosave.restoreEarlier();
	expect(find().position.x).toBe(3); // the shared model won
	expect(keptNote().length).toBe(1);
	expect(keptNote()[0].text).toContain('earlier copy');
	await autosave.saveNow();
	expect(stored.get('latest').ts).not.toBe(newest.ts); // premise: the first write happened
	expect(stored.get(autosave.EARLIER_KEY).animated).toEqual([draft]);
});

it('12. one plain reload into the session, no question: the first write does not replace the own version', async () => {
	const { draft } = await ownVersionKept();
	autosave.debugNewBoot();
	const newest = stored.get('latest');
	expect(newest.objects).toBeGreaterThanOrEqual(1); // premise: not a smaller copy
	find().position.set(4, 0, 0);
	await new Promise((done) => setTimeout(done, 5)); // a copy is told from another by its date, in whole milliseconds
	await autosave.saveNow();
	expect(stored.get('latest').ts).not.toBe(newest.ts); // premise: the first write happened
	expect(stored.get(autosave.EARLIER_KEY).animated).toEqual([draft]);
});

it('13. restored outside a session, the own version is an earlier copy like any other again', async () => {
	const { snapshot } = await ownVersionKept();
	autosave.debugNewBoot();
	peers.set(null);
	const newest = stored.get('latest');
	await new Promise((done) => setTimeout(done, 5));
	await autosave.saveNow(); // this page has written: the swap of the two copies is not what frees it
	expect(stored.get(autosave.EARLIER_KEY).ts).toBe(snapshot.ts); // premise: still held
	autosave.restoreAvailable.set({ snapshot: newest, earlier: { ts: snapshot.ts, objects: 1 } });
	await autosave.restoreEarlier();
	expect(find().position.x).toBe(0); // the own version is in the scene
	autosave.debugNewBoot();
	await autosave.saveNow();
	expect(stored.get(autosave.EARLIER_KEY).ts).not.toBe(snapshot.ts);
});

const BLOCKED = 'The shared version of "Ana" was kept. Your own version is not saved: the earlier copy holds other work.';
const SAVED = 'The shared version of "Ana" was kept. Your own version is saved as the earlier copy; restore it outside this session to use it.';
/** Ana differs and a larger earlier copy nobody was shown is in the way: the card with the choice is up */
async function blocked() {
	await place();
	const draft = entryNow();
	find().position.set(3, 0, 0);
	link();
	const big = { ts: Date.now() - DAY, objects: 40, scene: {} };
	stored.set(autosave.EARLIER_KEY, big);
	const snapshot = { ts: Date.now() - 60_000, objects: 1, animated: [draft] };
	stored.set('latest', snapshot);
	await restore(snapshot);
	expect(keptNote().length).toBe(1); // premise
	return { draft, big, snapshot };
}
/** a press on the card's one button, as Toasts.svelte does it (the card stays: keepOpen) */
const press = () => keptNote()[0].actions[0].action();
/** the card's close, as Toasts.svelte does it */
const close = () => {
	keptNote()[0].onDismiss?.();
	toastStore.set([]);
};

it('14. a larger earlier copy nobody was shown is not pushed out: nothing is written, the card says NOT SAVED and offers the choice', async () => {
	const { big } = await blocked();
	expect(keptNote()[0].text).toBe(BLOCKED);
	expect(keptNote()[0].actions.map((a) => a.label)).toEqual(['Keep mine as the earlier copy']);
	expect(keptNote()[0].actions[0].keepOpen).toBe(true);
	expect(stored.get(autosave.EARLIER_KEY)).toBe(big);
});

it('17. blocked, a press: the draft is the earlier copy with the own mark, the card says saved, and the first write leaves it', async () => {
	const { draft, snapshot } = await blocked();
	await press();
	expect(stored.get(autosave.EARLIER_KEY).ts).toBe(snapshot.ts);
	expect(stored.get(autosave.EARLIER_KEY).own).toBe(true);
	expect(keptNote().length).toBe(1);
	expect(keptNote()[0].text).toBe(SAVED);
	expect(keptNote()[0].actions).toEqual([]);
	autosave.autosaveEnabled.set(true);
	await autosave.saveNow();
	expect(stored.get('latest').ts).not.toBe(snapshot.ts); // premise: the first write happened
	expect(stored.get(autosave.EARLIER_KEY).animated).toEqual([draft]);
	expect(stored.get(autosave.EARLIER_KEY).own).toBe(true);
	// ...and the next page keeps it too
	autosave.debugNewBoot();
	await new Promise((done) => setTimeout(done, 5));
	await autosave.saveNow();
	expect(stored.get(autosave.EARLIER_KEY).animated).toEqual([draft]);
});

it('18. blocked, the page writes first, then a press: the draft is still what goes in, with the own mark', async () => {
	const { draft, big, snapshot } = await blocked();
	autosave.autosaveEnabled.set(true);
	await autosave.saveNow();
	expect(stored.get('latest').ts).not.toBe(snapshot.ts); // premise: the draft is in no copy now
	expect(stored.get(autosave.EARLIER_KEY)).toBe(big); // premise
	await press();
	expect(stored.get(autosave.EARLIER_KEY).animated).toEqual([draft]);
	expect(stored.get(autosave.EARLIER_KEY).own).toBe(true);
	expect(keptNote()[0].text).toBe(SAVED);
	await new Promise((done) => setTimeout(done, 5));
	await autosave.saveNow();
	expect(stored.get(autosave.EARLIER_KEY).animated).toEqual([draft]);
});

it('19. blocked, the card closed: the held copy is untouched, and the draft is let go (a late press writes nothing)', async () => {
	const { big } = await blocked();
	const late = keptNote()[0].actions[0].action;
	close();
	expect(stored.get(autosave.EARLIER_KEY)).toBe(big);
	await late();
	expect(stored.get(autosave.EARLIER_KEY)).toBe(big);
	expect(keptNote().length).toBe(0);
});

it('20. the write fails: the card says NOT SAVED with Try again, and a press that works turns it into the saved sentence', async () => {
	await place();
	const draft = entryNow();
	find().position.set(3, 0, 0);
	link();
	putFails = true;
	const snapshot = { ts: Date.now() - 60_000, objects: 1, animated: [draft] };
	await restore(snapshot);
	expect(keptNote().length).toBe(1);
	expect(keptNote()[0].text).toBe('The shared version of "Ana" was kept. Your own version is not saved: the browser could not write it.');
	expect(keptNote()[0].actions.map((a) => a.label)).toEqual(['Try again']);
	await press(); // still full
	expect(keptNote()[0].text).toContain('Your own version is not saved');
	expect(keptNote()[0].actions.map((a) => a.label)).toEqual(['Try again']);
	expect(stored.get(autosave.EARLIER_KEY)).toBeUndefined();
	putFails = false;
	await press();
	expect(stored.get(autosave.EARLIER_KEY).animated).toEqual([draft]);
	expect(stored.get(autosave.EARLIER_KEY).own).toBe(true);
	expect(keptNote()[0].text).toBe(SAVED);
	expect(keptNote()[0].actions).toEqual([]);
});

it('21. blocked, a press, the write fails: NOT SAVED with Try again, the held copy untouched', async () => {
	const { big } = await blocked();
	putFails = true;
	await press();
	expect(keptNote()[0].text).toBe('The shared version of "Ana" was kept. Your own version is not saved: the browser could not write it.');
	expect(keptNote()[0].actions.map((a) => a.label)).toEqual(['Try again']);
	expect(stored.get(autosave.EARLIER_KEY)).toBe(big);
	putFails = false;
	await press();
	expect(stored.get(autosave.EARLIER_KEY).own).toBe(true);
	expect(keptNote()[0].text).toBe(SAVED);
});

it('15. a model over the saved size is saved as its smaller copy: other bytes alone are no difference', async () => {
	const file = new Uint8Array(models.MAX_SAVED_BYTES + 4096);
	file.set(new Uint8Array(glb()));
	await place({ buffer: file.buffer });
	expect(models.animatedImportPayload(U).byteLength).toBeGreaterThan(models.MAX_SAVED_BYTES); // premise
	const draft = { ...structuredClone(models.animatedImportsSnapshot(group, { refsOnly: true })[0]), bytes: 'AAAA' };
	link();
	const held = find();
	await restore({ animated: [draft] });
	expect(find()).toBe(held); // premise: kept
	expect(keptNote()).toEqual([]);
});

it('16. an own change outside place and file (hidden, behaviour, own data) is a difference too', async () => {
	await place();
	const draft = { ...entryNow(), userData: { note: 'mine' } };
	link();
	const held = find();
	await restore({ animated: [draft] });
	expect(find()).toBe(held); // premise: kept
	expect(keptNote().length).toBe(1);
	// what plays now is not part of it
	toastStore.set([]);
	await restore({ animated: [{ ...entryNow(), anim: { clip: 'Walk', playing: true, speed: 2 } }] });
	expect(keptNote()).toEqual([]);
});
