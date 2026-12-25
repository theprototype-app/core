// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Every way a whole scene is written: a hidden object goes in, and the same hidden object comes out.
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
		readAsText(blob) {
			blob.text().then((text) => {
				this.result = text;
				this.onload?.({ target: this });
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
	new THREE.Scene().add(g);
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
const NAMES = ['shown', 'hiddenBox', 'cart', 'body', 'wheel', 'lampPart', 'scripted'];
const states = (root) => {
	const out = {};
	root.traverse((o) => NAMES.includes(o.name) && (out[o.name] = o.visible));
	return out;
};
const WANT = { shown: true, hiddenBox: false, cart: true, body: true, wheel: false, lampPart: false, scripted: false };
const scene = () => {
	const hide = (o) => ((o.visible = false), o);
	const cart = new THREE.Group();
	cart.name = 'cart';
	const lamp = new THREE.PointLight('#ffcc88', 2);
	lamp.name = 'lampPart';
	const scripted = box('scripted');
	scripted.userData.note = { on: 'click' };
	cart.add(box('body'), hide(box('wheel')), hide(lamp), hide(scripted));
	return put(box('shown'), hide(box('hiddenBox', '#ff0000')), cart);
};
const payload = async () => JSON.parse(JSON.stringify((await import('../../src/lib/sessionFormat.js')).buildSessionPayload('Kept', { thumbnail: false })));
const open = async (p) => {
	put();
	await (await import('../../src/lib/sessionApply.js')).applySession(p, { backup: false, replicate: false, quiet: true });
};
beforeEach(() => stored.clear());

const WAYS = {
	'the crash copy': crash,
	'a saved session': async () => open(await payload()),
	'a scene file (also what a project, a version and the cloud keep)': async () => {
		const zip = await import('../../src/lib/sessionZip.js');
		const bytes = await zip.exportSessionZip(await payload(), { assets: true, packs: false, flow: true });
		await open(await zip.readSessionZip(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)));
	},
	'a checkpoint': async () => {
		const c = await import('../../src/lib/checkpoints.js');
		const row = await c.saveCheckpoint({ name: 'Point', quiet: true });
		put();
		expect(await c.restoreCheckpoint(row.id)).toBe('applied');
	},
	'the peers who join': async () => {
		const sent = [];
		const { parkAnimatedAtBase } = await import('../../src/lib/flowRuntime.js');
		const m = await import('../../src/lib/commandsHandler.svelte.js');
		// shapes of their own, so that they go as glTF and not as a recipe
		get(S.objectsGroup).traverse((o) => o.isMesh && (o.geometry = new THREE.BufferGeometry().copy(o.geometry)));
		const park = parkAnimatedAtBase();
		m.sendObject({ open: true, peer: 'p', send: (x) => sent.push(x) }, undefined);
		park();
		await vi.waitFor(() => expect(sent.length).toBe(7), { timeout: 5000 });
		const out = put();
		for (const x of sent) {
			const o = x.type === 'group' ? Object.assign(new THREE.Group(), { name: x.name }) : x.uuids ? (await parse(JSON.stringify(x.element))).getObjectByProperty('isMesh', true) : new THREE.ObjectLoader().parse(x.element);
			if (x.visible === false) o.visible = false;
			out.add(o);
		}
	}
};
for (const [name, way] of Object.entries(WAYS))
	it(name, async () => {
		scene();
		await way();
		expect(states(get(S.objectsGroup))).toEqual(WANT);
	}, 60000);

describe('Export all', () => {
	for (const format of ['gltf', 'json'])
		it(format + ': hidden objects are in the file, marked, and read back hidden', async () => {
			scene();
			said.length = 0;
			const text = await download(format);
			expect(states(await parse(text))).toEqual(WANT);
			expect(states(get(S.objectsGroup)), 'the scene itself is as it was').toEqual(WANT);
			expect(said.some((t) => /4 hidden objects are in the file/.test(t))).toBe(format === 'gltf');
		}, 60000);
	it('nothing hidden: no mark and no word about it', async () => {
		put(box('shown'));
		said.length = 0;
		expect(await download('gltf')).not.toMatch(/KHR_node_visibility/);
		expect(said.join()).not.toMatch(/hidden/);
	}, 60000);
	it('the scene JSON opens again with its hidden objects', async () => {
		scene();
		const text = await download('json');
		put();
		await (await import('../../src/lib/fileHandler.svelte.js')).load(new File([text], 'old.json'));
		expect(states(get(S.objectsGroup))).toEqual(WANT);
	}, 60000);
});
