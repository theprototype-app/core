// @ts-nocheck: plain records
// A reference image belongs to a scene by its name: the name given at the first save, and a rename, take it along.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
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

let U, L;
const plan = (id, scene) => ({ id, name: id, src: 'data:image/png;base64,AAAA', scene });
const seen = () => get(U.underlays).map((u) => u.id);
beforeEach(async () => {
	stored.clear();
	vi.resetModules();
	U = await import('../../src/lib/underlays.js');
	L = await import('../../src/lib/levels.js');
}, 60000);

// a change is saved 250 ms later: left pending, the save of one test lands on the rows of the next
afterEach(() => U.saveUnderlaysNow());

it('the first name of a scene takes its images along, on this device too', async () => {
	stored.set('underlays:v1', [plan('a', ''), plan('other', 'Garden')]);
	await U.loadUnderlays();
	U.underlaySceneNamed('', 'House');
	U.setUnderlayScene('House');
	expect(seen()).toEqual(['a']);
	await U.saveUnderlaysNow();
	expect(stored.get('underlays:v1').map((u) => u.scene)).toEqual(['House', 'Garden']);
});
it('a name given before the stored images were read counts too', async () => {
	stored.set('underlays:v1', [plan('a', '')]);
	U.underlaySceneNamed('', 'House');
	await U.loadUnderlays();
	U.setUnderlayScene('House');
	expect(seen()).toEqual(['a']);
});
it('renaming the open file of a scene takes them along', async () => {
	stored.set('underlays:v1', [plan('a', 'House')]);
	await U.loadUnderlays();
	L.currentLevel.set({ hash: 'h1', name: 'House', unsaved: true });
	expect(L.renameOpenLooseScene('h1', 'Villa.tpscene')).toBe(true);
	U.setUnderlayScene(get(L.currentLevel).name);
	expect(seen()).toEqual(['a']);
});
it('CONTROL: opening another scene takes nothing along', async () => {
	stored.set('underlays:v1', [plan('a', '')]);
	await U.loadUnderlays();
	U.setUnderlayScene('Garden');
	expect(seen()).toEqual([]);
	U.setUnderlayScene('');
	expect(seen()).toEqual(['a']);
});
it('saving a scene without a name for the first time takes them along', async () => {
	stored.set('underlays:v1', [plan('a', '')]);
	await U.loadUnderlays();
	const S = await import('../../src/stores/sceneStore');
	const g = new THREE.Group();
	g.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial()));
	S.objectsGroup.set(g);
	await L.saveSceneAsLevel('House');
	U.setUnderlayScene(get(L.currentLevel)?.name ?? '');
	expect([get(L.currentLevel)?.name, seen()]).toEqual(['House', ['a']]);
});
