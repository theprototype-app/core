// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get, writable } from 'svelte/store';
globalThis.indexedDB ??= {};
const store = new Map();
const fail = { get: false, put: false };
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => { if (fail.get) throw new Error('get'); return structuredClone(store.get(k)); },
	idbPut: async (k, v) => { if (fail.put) throw new Error('put'); store.set(k, structuredClone(v)); },
	idbUpdate: async (k, fn) => { if (fail.update) throw new Error('quota'); const n = fn(structuredClone(store.get(k))); if (n !== undefined) store.set(k, structuredClone(n)); return n; },
	idbDelete: async (k) => void store.delete(k),
	idbKeys: async () => [...store.keys()]
}));
vi.mock('../../src/stores/appStore.js', async (o) => ({ ...(await o()), showToast: () => {} }));
const X = await import('../../src/lib/explorer.js');
const row = (id) => ({ id, name: id + '.txt', kind: 'text', folderId: null, size: 1, hash: 'h' + id, thumbnail: null, createdAt: 1 });
const bytes = { bytes: new Uint8Array([1]).buffer, type: '', name: 'a' };
describe('library bytes and index', () => {
	beforeEach(() => { store.clear(); Object.assign(fail, { get: false, put: false, update: false }); X.resetLibraryIndexForTest(); X.explorerItems.set([]); X.hiddenItems.set([]); X.explorerFolders.set([]); });
	it('rekey with a failed index write: the stored index still finds the bytes', async () => {
		store.set('explorer:index', { folders: [], items: [row('a')], hidden: [] });
		store.set('explorer:blob:a', bytes);
		await X.loadExplorer();
		fail.update = true;
		await X.rekeyItem('a', 'b');
		for (const it of store.get('explorer:index').items) expect(store.has('explorer:blob:' + it.id)).toBe(true);
	});
});
