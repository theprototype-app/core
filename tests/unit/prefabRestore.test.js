// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';
vi.mock('../../src/lib/geometries.svelte.js', () => ({}));
vi.mock('../../src/lib/commandsHandler.svelte', () => ({ clearSceneLocal: () => {} }));
vi.mock('../../src/lib/cameraBookmarks', async () => ({ bookmarks: (await import('svelte/store')).writable([]) }));
globalThis.indexedDB ??= {};
const store = new Map();
const fail = { get: false, put: false, slow: 0 };
const toasts = [];
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => { if (fail.slow) await new Promise((r) => setTimeout(r, fail.slow)); if (fail.get) throw new Error('idb get timed out'); return structuredClone(store.get(k)); },
	idbPut: async (k, v) => { if (fail.put) throw new Error('quota'); store.set(k, structuredClone(v)); },
	idbUpdate: async (k, fn) => { if (fail.get) throw new Error('get'); const n = fn(structuredClone(store.get(k))); if (fail.put) throw new Error('quota'); if (n !== undefined) store.set(k, structuredClone(n)); return n; },
	idbDelete: async (k) => void store.delete(k),
	idbKeys: async () => [...store.keys()]
}));
vi.mock('../../src/stores/appStore', async (o) => ({ ...(await o()), showToast: (t) => toasts.push(String(t)) }));
const el = () => ({ metadata: { version: 4.6, type: 'Object', generator: 't' }, object: { uuid: 'e1', type: 'Group', userData: {} } });
const old = { id: 'old', name: 'Old', createdAt: 1, thumbnail: 'data:,', element: el() };
let P;
beforeEach(async () => { store.clear(); toasts.length = 0; Object.assign(fail, { get: false, put: false, slow: 0 }); vi.resetModules(); P = await import('../../src/lib/prefabs.js'); store.set('prefabs-v1', [old]); });
const add = () => P.addPrefabRecord({ name: 'New', element: el(), thumbnail: 'data:,' });
const names = () => (store.get('prefabs-v1') ?? []).map((p) => p.name).sort();
describe('the prefab library is never overwritten blind', () => {
	it('snapshot + restore puts the rig back', async () => {
		P.prefabs.set([{ ...old, rig: { hash: 'r1', kind: 'gltf', data: {} } }]);
		const snap = P.prefabSnapshot('old');
		P.prefabs.set([{ ...old, rev: 1 }]);
		await P.restorePrefabBytes(snap);
		expect(P.prefabById('old').rig?.hash).toBe('r1');
	});
	it('a rename during a restore is kept', async () => {
		await P.loadPrefabs();
		const snap = P.prefabSnapshot('old');
		fail.slow = 10;
		const job = P.restorePrefabBytes(snap);
		await P.renamePrefab('old', 'Renamed');
		await job;
		expect(P.prefabById('old').name).toBe('Renamed');
	});
});
