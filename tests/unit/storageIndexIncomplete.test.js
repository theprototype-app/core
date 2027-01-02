// @ts-nocheck : Settings > Storage must not offer the person's own data as unclaimed leftovers
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { writable, get } from 'svelte/store';
globalThis.indexedDB ??= {};
const store = new Map();
let failIndex = false;
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => {
		if (failIndex && k === 'explorer:index') throw new Error('idb get timed out');
		return structuredClone(store.get(k));
	},
	idbPut: async (k, v) => void store.set(k, structuredClone(v)),
	idbUpdate: async (k, fn) => {
		const n = fn(structuredClone(store.get(k)));
		if (n !== undefined) store.set(k, structuredClone(n));
		return store.get(k);
	},
	idbDelete: async (k) => void store.delete(k),
	idbKeys: async () => [...store.keys()]
}));
vi.mock('../../src/lib/cameraBookmarks', () => ({ bookmarks: writable([]) }));
vi.mock('../../src/lib/geometries.svelte.js', () => ({}));
vi.mock('../../src/stores/appStore.js', async (o) => ({ ...(await o()), showToast: () => {} }));
vi.mock('../../src/lib/sessions', () => ({ sessions: writable([]), loadSessions: async () => {}, deleteSession: async () => {} }));
vi.mock('../../src/lib/sharedLibrary', () => ({ deletedLog: () => [], purgeDeletedItem: async () => {} }));
vi.mock('../../src/lib/prefabs', () => ({ prefabs: writable([]), removePrefab: async () => {} }));
vi.mock('../../src/lib/environment', () => ({ envPresets: writable([]), deleteEnvPreset: async () => {} }));
vi.mock('../../src/lib/materialPresets', () => ({ deleteMaterialPreset: async () => {} }));
vi.mock('../../src/lib/userModules', () => ({ userModules: writable([]), removeUserModule: async () => {} }));
vi.mock('../../src/lib/assetShare', () => ({ sharedThumbs: writable({}), forgetSharedThumb: () => {} }));
vi.mock('../../src/lib/vr/vrSleeve', () => ({ sleeveSlots: writable([]), clearSlot: () => {} }));
vi.mock('../../src/lib/autosave', () => ({ clearSavedSession: async () => {}, clearEarlierCopy: async () => {} }));
vi.mock('../../src/lib/checkpoints', () => ({ checkpoints: writable([]), deleteCheckpoint: async () => {}, KEY: 'checkpoint:', INDEX_KEY: 'checkpoints:index' }));
vi.mock('../../src/lib/packCache', () => ({ loadPackCacheIndex: async () => {}, packCacheIndex: writable(new Map()), deletePackCache: async () => 0, clearPackCache: async () => 0 }));
vi.mock('../../src/lib/placementDims', () => ({ clearMeasuredDims: async () => {} }));
vi.mock('../../src/lib/packs', () => ({ PACKS_BASE: 'https://x.test', packs: writable([]) }));
vi.mock('../../src/lib/image/imageVersions', () => ({ listImageVersions: async () => [], forgetImageVersions: async () => {}, isImageVersionKey: () => false }));
const explorer = await import('../../src/lib/explorer.js');
const usage = await import('../../src/lib/storageUsage.js');
const other = (scan) => scan.categories.find((c) => c.key === 'other').rows.filter((r) => r.removable).map((r) => r.id);
beforeEach(() => {
	store.clear();
	failIndex = false;
	explorer.resetLibraryIndexForTest?.();
	explorer.explorerItems.set([]);
	explorer.hiddenItems.set([]);
	explorer.explorerFolders.set([]);
});
describe('storage scan', () => {
	it('files are not orphans while the library index could not be read', async () => {
		store.set('explorer:index', { folders: [], hidden: [], items: [{ id: 'f1', name: 'a.png', kind: 'image', size: 3, hash: 'h' }] });
		store.set('explorer:blob:f1', new Blob(['abc']));
		failIndex = true;
		await explorer.loadExplorer();
		failIndex = false;
		const rows = (await usage.scanStorage()).categories.find((c) => c.key === 'other').rows;
		await usage.reclaimRows(rows);
		expect(store.has('explorer:blob:f1')).toBe(true);
	});
	it('files of a library an Open project holds aside are not orphans', async () => {
		explorer.explorerItems.set([{ id: 'f1', name: 'a.png', kind: 'image', size: 3, hash: 'h' }]);
		store.set('explorer:blob:f1', new Blob(['abc']));
		const held = await explorer.detachLibrary();
		const rows = (await usage.scanStorage()).categories.find((c) => c.key === 'other').rows;
		await usage.reclaimRows(rows.filter((r) => r.removable));
		await held.rollback();
		expect(store.has('explorer:blob:f1')).toBe(true);
	});
});
