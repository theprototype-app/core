// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Copies of a prefab carry the original's geometry and material ids. Painted or reshaped, each is kept as it is.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
globalThis.self ??= globalThis;
globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 0);

// GLTFExporter writes its buffers as data URIs through FileReader, which node does not have
if (typeof globalThis.FileReader === 'undefined') {
	globalThis.FileReader = class {
		readAsDataURL(blob) {
			blob.arrayBuffer().then((buf) => {
				this.result = 'data:' + (blob.type || 'application/octet-stream') + ';base64,' + Buffer.from(buf).toString('base64');
				this.onloadend?.();
			});
		}
		readAsArrayBuffer(blob) {
			blob.arrayBuffer().then((buf) => {
				this.result = buf;
				this.onloadend?.();
			});
		}
	};
}

// and GLTFLoader's FileLoader (reading the data URIs back) reports through ProgressEvent
if (typeof globalThis.ProgressEvent === 'undefined') {
	globalThis.ProgressEvent = class extends Event {
		constructor(type, init = {}) {
			super(type);
			Object.assign(this, init);
		}
	};
}

const stored = new Map();
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => stored.get(k),
	idbPut: async (k, v) => void stored.set(k, v),
	idbDelete: async (k) => void stored.delete(k),
	idbUpdate: async (k, fn) => (stored.set(k, fn(stored.get(k))), stored.get(k)),
	idbKeys: async () => [...stored.keys()]
}));
vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));

let S, app;
const box = (name, color = '#ffffff') => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ color }));
	m.name = name;
	return m;
};
/** what a file download would have written @type {any[]} */
let files = [];
const said = [];
beforeAll(async () => {
	S = await import('../../src/stores/sceneStore');
	app = await import('../../src/stores/appStore');
	await import('../../src/lib/animatedImports.js');
	app.peers.set({ peer: { id: 'me' }, connections: {}, openedPeers: new Map(), send() {} });
	for (const m of ['autosave.js', 'commandsHandler.svelte.js', 'fileHandler.svelte.js', 'gltfLookExport.js', 'materialVariants.js', 'sessionApply.js', 'checkpoints.js']) await import('../../src/lib/' + m);
	URL.createObjectURL = (b) => (files.push(b), 'blob:x');
	URL.revokeObjectURL = () => {};
	app.toastStore?.subscribe?.((t) => t && said.push(JSON.stringify(t)));
}, 120000);
const put = (...objects) => {
	const g = new THREE.Group();
	if (objects.length) g.add(...objects);
	S.objectsGroup.set(g);
	return g;
};
const crash = async () => {
	const autosave = await import('../../src/lib/autosave.js');
	autosave.autosaveEnabled.set(true);
	await autosave.saveNow();
	const snapshot = structuredClone(stored.get('latest'));
	put();
	autosave.restoreAvailable.set({ snapshot });
	await autosave.restoreSnapshot();
};
/** a page only for the length of a download: the modules are loaded, and none of them may take this for a browser */
const download = async (format) => {
	files = [];
	const el = () => ({ style: {}, click() {}, appendChild() {}, remove() {}, setAttribute() {} });
	globalThis.window = { URL };
	globalThis.document = { createElement: el, body: el() };
	try {
		return await downloaded(format);
	} finally {
		delete globalThis.window;
		delete globalThis.document;
	}
};
const downloaded = async (format) => {
	const { save } = await import('../../src/lib/fileHandler.svelte.js');
	const { confirmDialog } = await import('../../src/lib/confirmDialog.js');
	save(format);
	const stop = confirmDialog.subscribe((d) => d?.resolve && queueMicrotask(() => (d.resolve('all'), confirmDialog.set(null))));
	await vi.waitFor(() => expect(files.length).toBe(1), { timeout: 15000 });
	stop();
	return files[0].text();
};
const parse = async (text) => {
	const { createGltfLoader } = await import('../../src/lib/gltfLoader.js');
	return (await createGltfLoader().parseAsync(text, '')).scene;
};
/** a copy as placing a prefab makes it: a new object, the ids of its shape and its material kept */
const copyOf = (o, name) => {
	const c = new THREE.ObjectLoader().parse(o.toJSON());
	c.uuid = THREE.MathUtils.generateUUID();
	c.name = name;
	return c;
};
const byName = (root, n) => root.getObjectByName(n);
const colours = (root) => ['one', 'two', 'three'].map((n) => byName(root, n).material.color.getHexString());
const three = () => {
	const one = box('one');
	const [two, third] = [copyOf(one, 'two'), copyOf(one, 'three')];
	expect([two.material.uuid, two.geometry.uuid], 'premise').toEqual([one.material.uuid, one.geometry.uuid]);
	return [one, two, third];
};
beforeEach(() => stored.clear());

it('a painted original, a painted copy: each keeps its colour through a crash', async () => {
	const all = three();
	all[0].material.color.set('#123456');
	all[1].material.color.set('#ff0000');
	put(...all);
	await crash();
	expect(colours(get(S.objectsGroup))).toEqual(['123456', 'ff0000', 'ffffff']);
}, 60000);
it('a reshaped copy keeps its shape', async () => {
	const all = three();
	all[1].geometry.attributes.position.setX(0, 7);
	put(...all);
	await crash();
	expect(['one', 'two', 'three'].map((n) => { byName(get(S.objectsGroup), n).geometry.computeBoundingBox(); return byName(get(S.objectsGroup), n).geometry.boundingBox.max.x; })).toEqual([0.5, 7, 0.5]);
}, 60000);
it('equal copies are still written once', async () => {
	put(...three());
	const autosave = await import('../../src/lib/autosave.js');
	autosave.autosaveEnabled.set(true);
	await autosave.saveNow();
	const { scene } = stored.get('latest');
	expect([scene.meshes.length, scene.materials.length]).toEqual([1, 1]);
}, 60000);
it('after Restore, painting one copy leaves the others alone', async () => {
	put(...three());
	await crash();
	const root = get(S.objectsGroup);
	const { setObjectColor } = await import('../../src/lib/materialsHandler.js');
	setObjectColor(byName(root, 'two').uuid, '#00ff00', false);
	byName(root, 'two').geometry.attributes.position.setX(0, 7);
	expect(colours(root)).toEqual(['ffffff', '00ff00', 'ffffff']);
	expect(byName(root, 'one').geometry.attributes.position.getX(0)).toBe(0.5);
	expect(byName(root, 'one').geometry.uuid, 'still one shape for the next file').toBe(byName(root, 'three').geometry.uuid);
}, 60000);
for (const format of ['gltf', 'json'])
	it('Export all as ' + format + ': each its own colour', async () => {
		const all = three();
		all[1].material.color.set('#ff0000');
		put(...all);
		expect(colours(await parse(await download(format)))).toEqual(['ffffff', 'ff0000', 'ffffff']);
	}, 60000);
