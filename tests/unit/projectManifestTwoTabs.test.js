// @ts-nocheck : documents built ad hoc (the checkJs rule for test fixtures)
// dataloss-index: THE STORED PROJECT IS SHARED BY EVERY TAB. A write used to put this tab's whole document over
// it, so a stale tab's next save dropped the scene versions another tab had published. A write now merges with
// what is stored (the peer merge), inside the transaction that puts the result, and a failed read writes nothing.
// Counterfactual (origin/main 7c25e6530): all three rows are red there (the stored document holds only this tab's).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';

const store = new Map();
const fail = { get: false };
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => {
		if (fail.get) throw new Error('idb get timed out');
		return structuredClone(store.get(k));
	},
	idbPut: async (k, v) => void store.set(k, structuredClone(v)),
	idbUpdate: async (k, fn) => {
		if (fail.get) throw new Error('idb get timed out');
		const next = fn(structuredClone(store.get(k)));
		if (next !== undefined) store.set(k, structuredClone(next));
		return store.get(k);
	},
	idbDelete: async (k) => void store.delete(k),
	idbKeys: async () => [...store.keys()]
}));

const pm = await import('../../src/lib/projectManifest.js');
const KEY = 'project:manifest';
const settle = async () => {
	for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};
const other = (at, name = 'Other tab') => ({ changedAt: at, scenes: { [name]: { history: ['h-' + name], pinned: [], labels: {} } }, assets: [] });

beforeEach(() => {
	store.clear();
	fail.get = false;
});

describe('two tabs, one stored project', () => {
	it("a newer write from another tab survives this tab's save", async () => {
		store.set(KEY, other(Date.now() + 60_000));
		pm.publishSceneVersion('Mine', 'h-mine-1');
		await settle();
		expect(Object.keys(store.get(KEY).scenes).sort()).toEqual(['Mine', 'Other tab']);
		// on disk only: this tab's live document (what its room is sent) does not take the other tab's scenes
		expect(Object.keys(get(pm.projectManifest).scenes)).not.toContain('Other tab');
	});

	it('an older stored document still loses nothing of its own', async () => {
		store.set(KEY, other(1, 'Older tab'));
		pm.publishSceneVersion('Mine', 'h-mine-2');
		await settle();
		expect(Object.keys(store.get(KEY).scenes)).toContain('Older tab');
		expect(store.get(KEY).scenes.Mine.history).toContain('h-mine-2');
	});

	it('a save can wait for its own write', async () => {
		pm.publishSceneVersion('Mine', 'h-mine-w');
		expect(store.get(KEY)?.scenes?.Mine?.history ?? []).not.toContain('h-mine-w');
		expect(await pm.projectWritten()).toBe(true);
		expect(store.get(KEY).scenes.Mine.history).toContain('h-mine-w');
	});

	it('a read that fails writes nothing', async () => {
		store.set(KEY, other(5, 'Kept'));
		fail.get = true;
		pm.publishSceneVersion('Mine', 'h-mine-3');
		await settle();
		expect(Object.keys(store.get(KEY).scenes)).toEqual(['Kept']);
	});
});

describe('opening a project replaces the stored one', () => {
	const opened = (history = ['n1']) => pm.normalizeManifest({ name: 'New', scenes: { Arena: { history, pinned: [] } } });
	it('the project before it is not back on disk, and same-named scenes do not mix', async () => {
		store.set(KEY, { ...other(5, 'Old scene'), name: 'Old', scenes: { 'Old scene': { history: ['h1'], pinned: [] }, Arena: { history: ['old'], pinned: [] } } });
		pm.manifestRestore(opened(), false);
		expect(await pm.projectWritten()).toBe(true);
		expect(Object.keys(store.get(KEY).scenes)).toEqual(['Arena']);
		expect(store.get(KEY).scenes.Arena.history).toEqual(['n1']);
	});

	it('also when the first write fails: the next one replaces', async () => {
		store.set(KEY, other(5, 'Old scene'));
		fail.get = true;
		pm.manifestRestore(opened(), false);
		expect(await pm.projectWritten()).toBe(false);
		fail.get = false;
		pm.publishSceneVersion('Arena', 'n2');
		await pm.projectWritten();
		expect(Object.keys(store.get(KEY).scenes)).toEqual(['Arena']);
	});

	it('also when the opened project is empty', async () => {
		store.set(KEY, other(5, 'Old scene'));
		pm.manifestRestore(pm.normalizeManifest({}), false);
		await pm.projectWritten();
		expect(Object.keys(store.get(KEY).scenes)).toEqual([]);
	});

	it('the write after it merges again', async () => {
		pm.manifestRestore(opened(), false);
		await pm.projectWritten();
		store.set(KEY, other(Date.now() + 60_000));
		pm.publishSceneVersion('Arena', 'n3');
		await pm.projectWritten();
		expect(Object.keys(store.get(KEY).scenes).sort()).toEqual(['Arena', 'Other tab']);
	});
});
