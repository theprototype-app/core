// Open project keeps the old library when the restore throws. Before this change the
// library (index + every blob) was wiped BEFORE the restore, so a throw part-way through
// left the person with an empty Explorer and only a console line. Counterfactual: on the
// base tree row 1 is red (old items gone, no toast).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { writable, get } from 'svelte/store';

const store = new Map();
let failBlobPuts = false;
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (/** @type {string} */ k) => store.get(k),
	idbPut: async (/** @type {string} */ k, /** @type {any} */ v) => {
		if (failBlobPuts && k.startsWith('explorer:blob:')) throw new Error('quota exceeded');
		store.set(k, v);
	},
	idbDelete: async (/** @type {string} */ k) => void store.delete(k),
	idbUpdate: async (/** @type {string} */ k, /** @type {(v: any) => any} */ fn) => {
		const next = fn(store.get(k));
		if (next !== undefined) store.set(k, next);
		return store.get(k);
	},
	idbKeys: async () => [...store.keys()]
}));
vi.mock('../../src/lib/cameraBookmarks', () => ({ bookmarks: writable([]) }));
vi.mock('../../src/lib/geometries.svelte.js', () => ({}));
const toasts = /** @type {string[]} */ ([]);
vi.mock('../../src/stores/appStore.js', async (importOriginal) => ({
	...(/** @type {any} */ (await importOriginal())),
	showToast: (/** @type {string} */ m) => void toasts.push(m)
}));
vi.mock('../../src/lib/confirmDialog', () => ({ showConfirm: async () => true }));
// the scene side of an open is not under test: no scene is reopened (the file names none)
vi.mock('../../src/lib/levels', () => ({
	ensureScenesFolder: async () => null,
	currentLevel: writable(null),
	travelToScene: async () => false
}));
vi.mock('../../src/lib/sceneOpenGuard', () => ({ sceneAtRisk: () => false }));
vi.mock('../../src/lib/chat/tpchatDoor.js', () => ({ sceneBytesForDoor: async () => null }));
vi.mock('../../src/lib/assetShare', () => ({ applyAssetFile: async () => {} }));
vi.mock('../../src/lib/importDuplicates', () => ({ resolveDuplicates: async () => null }));

const explorer = await import('../../src/lib/explorer.js');
const { openProject } = await import('../../src/lib/projectFile.js');
const { zipSync, strToU8 } = await import('fflate');

const bytes = (/** @type {number} */ seed) => new Uint8Array(64).map((_, i) => (i * seed + 1) & 255).buffer;
const tp = (/** @type {any} */ scenes = {}) =>
	zipSync({
		'project.json': strToU8(
			JSON.stringify({
				format: 1,
				name: 'New',
				manifest: { name: 'New', scenes },
				items: [{ id: 'n1', name: 'new.txt', file: 'items/n1' }]
			})
		),
		'items/n1': new Uint8Array(bytes(5))
	}).buffer;

beforeEach(() => {
	store.clear();
	toasts.length = 0;
	failBlobPuts = false;
});

describe('Open project failure path', () => {
	it('1. a restore that throws keeps the old library and says so', async () => {
		await explorer.loadExplorer();
		const a = await explorer.addItemFromBytes(bytes(3), 'old-a.txt');
		const b = await explorer.addItemFromBytes(bytes(7), 'old-b.txt');
		expect(a && b).toBeTruthy();
		failBlobPuts = true;
		const result = await openProject(tp());
		expect(result).toBeNull();
		const names = get(explorer.explorerItems).map((/** @type {any} */ r) => r.name);
		expect(names.sort()).toEqual(['old-a.txt', 'old-b.txt']);
		expect(store.has('explorer:blob:' + a.id)).toBe(true);
		expect(store.has('explorer:blob:' + b.id)).toBe(true);
		expect(toasts.some((t) => /Could not open that project/.test(t))).toBe(true);
	});

	it('2. a restore that works replaces the library and frees the old bytes', async () => {
		await explorer.loadExplorer();
		const a = await explorer.addItemFromBytes(bytes(3), 'old-a.txt');
		const result = await openProject(tp());
		expect(result?.items).toBe(1);
		expect(get(explorer.explorerItems).map((/** @type {any} */ r) => r.name)).toEqual(['new.txt']);
		expect(store.has('explorer:blob:' + a.id)).toBe(false);
	});

	it('3. while an open holds the old library, a write for one of its ids does not overwrite its bytes', async () => {
		await explorer.loadExplorer();
		const a = await explorer.addItemFromBytes(bytes(3), 'old-a.txt');
		const kept = store.get('explorer:blob:' + a.id);
		const ids = get(explorer.explorerItems).map((/** @type {any} */ r) => r.id);
		const held = await explorer.detachLibrary();
		expect(await explorer.addItemFromBytes(bytes(9), 'peer.txt', null, { id: a.id })).toBeNull();
		expect(store.get('explorer:blob:' + a.id)).toBe(kept);
		expect(store.has('explorer:index-detached')).toBe(true);
		await held.rollback();
		expect(store.has('explorer:index-detached')).toBe(false);
		expect(get(explorer.explorerItems).map((/** @type {any} */ r) => r.id)).toEqual(ids);
	});

	it('4. a tab closed mid-open: the next load brings the held library back beside the new one', async () => {
		const hadIdb = 'indexedDB' in globalThis;
		// the load reads the store only where IndexedDB exists (the idb module itself is mocked)
		/** @type {any} */ (globalThis).indexedDB ??= {};
		explorer.resetLibraryIndexForTest();
		explorer.explorerItems.set([]);
		explorer.hiddenItems.set([]);
		explorer.explorerFolders.set([]);
		store.set('explorer:index', { folders: [], items: [{ id: 'n1', name: 'new.txt' }], hidden: [] });
		store.set('explorer:index-detached', { folders: [], items: [{ id: 'o1', name: 'old.txt' }], hidden: [] });
		await explorer.loadExplorer();
		const ids = get(explorer.explorerItems).map((/** @type {any} */ r) => r.id);
		expect(ids).toEqual(['o1', 'n1']);
		expect(store.get('explorer:index').items.map((/** @type {any} */ r) => r.id)).toEqual(['o1', 'n1']);
		expect(store.has('explorer:index-detached')).toBe(false);
		if (!hadIdb) delete (/** @type {any} */ (globalThis).indexedDB);
	});
});

describe('Open project over a private scene', () => {
	it('the scene that stays on screen stays private, tied to no file; any other loses its name', async () => {
		const { currentLevel } = await import('../../src/lib/levels');
		currentLevel.set(/** @type {any} */ ({ hash: 'h', name: 'Mine', private: true, signature: 's' }));
		expect(await openProject(tp())).not.toBeNull();
		expect(get(currentLevel)).toEqual({ hash: '', name: 'Mine', unsaved: true, private: true });
		currentLevel.set(/** @type {any} */ ({ hash: 'h', name: 'Taken', private: true }));
		expect(await openProject(tp({ Taken: { current: 'x', history: ['x'] } }))).not.toBeNull();
		expect(get(currentLevel)).toMatchObject({ name: 'Taken (private)', private: true });
		currentLevel.set(/** @type {any} */ ({ hash: 'h', name: 'Open' }));
		expect(await openProject(tp())).not.toBeNull();
		expect(get(currentLevel)).toBeNull();
	});
});
