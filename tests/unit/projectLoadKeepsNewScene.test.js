// @ts-nocheck
import { it, expect, vi } from 'vitest';
import { get } from 'svelte/store';
const store = new Map([['project:manifest', { name: '', scenes: { Old: { history: ['o1'], pinned: [] } }, assets: [], changedAt: 5 }]]);
let release; const gate = new Promise((r) => (release = r));
vi.stubGlobal('indexedDB', {});
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => { const v = structuredClone(store.get(k)); await gate; return v; },
	idbPut: async (k, v) => void store.set(k, structuredClone(v)),
	// IndexedDB runs a store's transactions in order: the write waits for the read before it
	idbUpdate: async (k, fn) => { await gate; await new Promise((r) => setTimeout(r, 0)); const n = fn(structuredClone(store.get(k))); if (n !== undefined) store.set(k, structuredClone(n)); return store.get(k); },
	idbDelete: async (k) => void store.delete(k), idbKeys: async () => [...store.keys()]
}));
const pm = await import('../../src/lib/projectManifest.js');
it('a scene saved while the project is still loading at boot is kept', async () => {
	const load = pm.loadProjectManifest();
	expect(pm.publishSceneVersion('New', 'n1')).toBe(true);
	release(); await load; await pm.projectWritten();
	expect(Object.keys(get(pm.projectManifest).scenes).sort()).toEqual(['New', 'Old']);
	expect(Object.keys(store.get('project:manifest').scenes).sort()).toEqual(['New', 'Old']);
});
