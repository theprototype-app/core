// @ts-nocheck: scene fixtures built ad hoc (the checkJs rule for test fixtures)
// An object of a scene file that cannot be read is named when the scene opens, and not counted as loaded.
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

let S, app, apply;
beforeAll(async () => {
	S = await import('../../src/stores/sceneStore');
	app = await import('../../src/stores/appStore');
	await import('../../src/lib/animatedImports.js');
	apply = await import('../../src/lib/sessionApply.js');
}, 120000);
let said = [];
let stop = () => {};
beforeEach(() => {
	stop();
	S.objectsGroup.set(new THREE.Group());
	app.toastStore.set([]);
	said = [];
	stop = app.toastStore.subscribe((l) => said.push(JSON.stringify(l)));
});
const box = (name) => {
	const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	m.name = name;
	return m.toJSON();
};
const broken = (name) => {
	const o = box(name);
	o.geometries[0] = { uuid: o.geometries[0].uuid, type: 'BufferGeometry', data: { attributes: { position: { itemSize: 3, type: 'Float32Array', array: 'broken' } } } };
	return o;
};
const open = (objects, opts = {}) => apply.applySession({ id: 'x', name: 'Old scene', format: 1, count: objects.length, objects, graphs: {} }, { backup: false, replicate: false, ...opts });
const names = () => get(S.objectsGroup).children.map((c) => c.name);

it('one that cannot be read is named and not counted', async () => {
	await open([box('floor'), broken('statue')]);
	await vi.waitFor(() => expect(said.join()).toMatch(/1 object of this scene could not be read and was left out: statue\./));
	expect(said.join()).toMatch(/Old scene \(1 objects\)/);
	expect(names()).toEqual(['floor']);
});
it('said on a quiet load too, and a long list is cut', async () => {
	await open([...'abcdefg'].map(broken), { quiet: true });
	await vi.waitFor(() => expect(said.join()).toMatch(/7 objects of this scene .* a, b, c, d, e and 2 more\./));
});
it('CONTROL: a whole scene says nothing of the kind', async () => {
	await open([box('floor')]);
	await vi.waitFor(() => expect(said.join()).toMatch(/\(1 objects\)/));
	expect(said.join()).not.toMatch(/left out/);
});
