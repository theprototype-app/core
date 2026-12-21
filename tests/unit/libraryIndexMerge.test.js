// @ts-nocheck : index rows built ad hoc (the checkJs rule for test fixtures)
// dataloss-index: THE LIBRARY INDEX IS NEVER WRITTEN BLIND.
// (1) A boot read that failed used to leave empty stores behind a `loaded` flag, and the next write put that
//     near-empty index over the real one (every scene and import gone from the Library, bytes orphaned).
// (2) Two tabs: each wrote its whole in-memory index, so a stale tab's next write dropped the other tab's new
//     scene. Writes now merge by id with what is stored, inside the transaction that puts the result.
// (3) A failed write was only a console line: the save path then pruned old versions and said "Scene saved".
// The store below is a Map behind the same idb functions, with a switch that makes reads or writes fail.
// Counterfactual (origin/main 7c25e6530, explorer.js swapped back): rows in "boot read failed", "two tabs" and
// "a failed write" are red there (the index is overwritten / the other tab's row is dropped / no failure seen).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get, writable } from 'svelte/store';

// loadExplorer stands down where there is no IndexedDB at all; the functions below are the store
globalThis.indexedDB ??= {};
const store = new Map();
const fail = { get: false, put: false };
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => {
		if (fail.get) throw new Error('idb get timed out');
		return structuredClone(store.get(k));
	},
	idbPut: async (k, v) => {
		if (fail.put) throw new Error('idb transaction failed');
		store.set(k, structuredClone(v));
	},
	// one transaction: a failed read writes nothing
	idbUpdate: async (k, fn) => {
		if (fail.get) throw new Error('idb get timed out');
		const next = fn(structuredClone(store.get(k)));
		if (fail.put) throw new Error('idb transaction failed');
		if (next !== undefined) store.set(k, structuredClone(next));
		return store.get(k);
	},
	idbDelete: async (k) => void store.delete(k),
	idbKeys: async () => [...store.keys()]
}));
vi.mock('../../src/lib/cameraBookmarks', () => ({ bookmarks: writable([]) }));
vi.mock('../../src/lib/geometries.svelte.js', () => ({}));
vi.mock('../../src/stores/appStore.js', async (importOriginal) => ({
	...(await importOriginal()),
	showToast: () => {}
}));

const explorer = await import('../../src/lib/explorer.js');
const KEY = 'explorer:index';
const row = (id, extra = {}) => ({ id, name: id + '.tpscene', kind: 'scene', folderId: null, size: 1, hash: 'h' + id, thumbnail: null, createdAt: 1, ...extra });
const ids = (list) => list.map((r) => r.id).sort();
/** a write the test can await on any build: deleting an id that is not there still writes the index */
const flush = () => explorer.deleteItem('no-such-item');

beforeEach(() => {
	store.clear();
	fail.get = false;
	fail.put = false;
	explorer.resetLibraryIndexForTest?.();
	explorer.explorerFolders.set([]);
	explorer.explorerItems.set([]);
	explorer.hiddenItems.set([]);
});

describe('the merge (pure)', () => {
	const m = (base, local, disk) => explorer.mergeLibraryIndex(base, local, disk);
	it("keeps the other writer's new row and ours", () => {
		const out = m({ items: [row('a')] }, { items: [row('a'), row('mine')] }, { items: [row('a'), row('theirs')] });
		expect(ids(out.items)).toEqual(['a', 'mine', 'theirs']);
	});
	it('a row we removed stays removed; one the other side removed goes too', () => {
		const base = { items: [row('a'), row('b')] };
		expect(ids(m(base, { items: [row('b')] }, base).items)).toEqual(['b']);
		expect(ids(m(base, base, { items: [row('a')] }).items)).toEqual(['a']);
	});
	it('a row the other side removed stays removed even if we renamed or hid it (its file is gone)', () => {
		const base = { items: [row('a')], hidden: [] };
		expect(m(base, { items: [row('a', { name: 'renamed' })] }, { items: [] }).items).toEqual([]);
		const hid = m(base, { items: [], hidden: [row('a')] }, { items: [], hidden: [] });
		expect(hid.items.length + hid.hidden.length).toBe(0);
	});
	it("each side's own change wins on its own rows", () => {
		const base = { items: [row('a'), row('b')] };
		const out = m(base, { items: [row('a', { name: 'A2' }), row('b')] }, { items: [row('a'), row('b', { name: 'B2' })] });
		expect(out.items.map((r) => r.name)).toEqual(['A2', 'B2']);
	});
	it('with no base (the read failed) a merge can only add', () => {
		const out = m(null, { items: [row('new')] }, { items: [row('a'), row('b')], folders: [{ id: 'f', name: 'F', parentId: null }] });
		expect(ids(out.items)).toEqual(['a', 'b', 'new']);
		expect(out.folders.length).toBe(1);
	});
	it('a row moving to the hidden shelf moves, not duplicates', () => {
		const base = { items: [row('a')], hidden: [] };
		const out = m(base, { items: [], hidden: [row('a')] }, base);
		expect(ids(out.items)).toEqual([]);
		expect(ids(out.hidden)).toEqual(['a']);
	});
});

describe('boot read failed', () => {
	it('the next write does not replace the stored index', async () => {
		store.set(KEY, { folders: [{ id: 'f1', name: 'Mine', parentId: null }], items: [row('a'), row('b')], hidden: [row('old')] });
		fail.get = true;
		await explorer.loadExplorer();
		expect(get(explorer.explorerItems)).toEqual([]);
		// the read still fails when the write comes: nothing is written at all
		explorer.createFolder('New');
		await flush();
		expect(ids(store.get(KEY).items)).toEqual(['a', 'b']);
		expect(store.get(KEY).folders.length).toBe(1);
		expect(explorer.libraryIndexAtRisk()).toBe(true);
		// the storage comes back: the next write merges, the Library is whole again, and the new folder is in it
		fail.get = false;
		await flush();
		expect(ids(store.get(KEY).items)).toEqual(['a', 'b']);
		expect(ids(store.get(KEY).hidden)).toEqual(['old']);
		expect(store.get(KEY).folders.map((f) => f.name).sort()).toEqual(['Mine', 'New']);
		expect(ids(get(explorer.explorerItems))).toEqual(['a', 'b']);
		expect(explorer.libraryIndexAtRisk()).toBe(false);
	});

	it('a later load retries the read', async () => {
		store.set(KEY, { folders: [], items: [row('a')], hidden: [] });
		fail.get = true;
		await explorer.loadExplorer();
		fail.get = false;
		await explorer.loadExplorer();
		expect(ids(get(explorer.explorerItems))).toEqual(['a']);
	});
});

describe('two tabs', () => {
	it("a stale tab's write keeps the other tab's new scene", async () => {
		store.set(KEY, { folders: [], items: [row('a')], hidden: [] });
		await explorer.loadExplorer();
		// the other tab saves a scene: the stored index gains a row this tab never saw
		store.set(KEY, { ...store.get(KEY), items: [row('a'), row('other-tab')] });
		explorer.renameItem('a', 'renamed.tpscene');
		await flush();
		expect(ids(store.get(KEY).items)).toEqual(['a', 'other-tab']);
		expect(store.get(KEY).items.find((r) => r.id === 'a').name).toBe('renamed.tpscene');
		// and this tab now shows it too
		expect(ids(get(explorer.explorerItems))).toEqual(['a', 'other-tab']);
	});

	it("the other tab's delete is not undone by this tab's write", async () => {
		store.set(KEY, { folders: [], items: [row('a'), row('b')], hidden: [] });
		await explorer.loadExplorer();
		store.set(KEY, { ...store.get(KEY), items: [row('a')] });
		explorer.createFolder('Later');
		await flush();
		expect(ids(store.get(KEY).items)).toEqual(['a']);
	});
});

describe('a failed write', () => {
	it('is reported to the caller and blocks pruning, and the next write lands it', async () => {
		store.set(KEY, { folders: [], items: [row('a')], hidden: [] });
		await explorer.loadExplorer();
		fail.put = true;
		explorer.createFolder('Pending');
		await flush();
		expect(explorer.libraryIndexAtRisk()).toBe(true);
		fail.put = false;
		await flush();
		expect(explorer.libraryIndexAtRisk()).toBe(false);
		expect(store.get(KEY).folders.map((f) => f.name)).toEqual(['Pending']);
	});
});
