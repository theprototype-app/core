// @ts-nocheck
import * as THREE from 'three';
import { get } from 'svelte/store';

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
globalThis.$state = (v) => v;
globalThis.$state.raw = (v) => v;
globalThis.$derived = (v) => v;
globalThis.$derived.by = (f) => f();
globalThis.$effect = () => {};
globalThis.$effect.root = (f) => f();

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
	idbPut: async (k, v) => { if (globalThis.__gate && k === 'latest') await globalThis.__gate; if (globalThis.__full && String(k).startsWith('session:')) { const e = new Error('full'); e.name = 'QuotaExceededError'; throw e; } stored.set(k, v); },
	idbDelete: async (k) => void stored.delete(k),
	idbKeys: async () => [...stored.keys()]
}));
vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));
let sessions, format, objectsGroup, autosave, loader, app;
beforeAll(async () => {
	({ objectsGroup } = await import('../../src/stores/sceneStore'));
	app = await import('../../src/stores/appStore');
	loader = await import('../../src/lib/sceneLoader.js');
	format = await import('../../src/lib/sessionFormat.js');
	sessions = await import('../../src/lib/sessions.js');
	autosave = await import('../../src/lib/autosave.js');
	autosave.autosaveEnabled.set(true);
});
const mesh = (name) => { const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial()); m.name = name; return m; };
beforeEach(() => { app.peers.set({ connections: {}, openedPeers: new Map(), peer: { id: 'me' }, send() {} }); stored.clear(); const g = new THREE.Group(); g.add(mesh('mine')); objectsGroup.set(g); globalThis.__full = false; globalThis.__gate = null; });
describe('storage full while opening a scene', () => {
	it('the load ends, the scene stays, the person is told', async () => {
		globalThis.__full = true;
		let threw = null;
		const ok = await sessions.requestLoadPayload(format.emptySessionPayload('B')).catch((e) => ((threw = e), false));
		expect(ok).toBe(false);
		expect(get(objectsGroup).children.length).toBe(1);
		expect({ stillLoading: !!get(loader.sceneLoad), threw: threw?.name ?? null }).toEqual({ stillLoading: false, threw: null });
	}, 20000);
});
