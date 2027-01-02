// @ts-nocheck
import { it, expect, vi, beforeEach } from 'vitest';
import { get, writable } from 'svelte/store';
const store = new Map();
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => store.get(k), idbPut: async (k, v) => void store.set(k, v),
	idbDelete: async (k) => void store.delete(k),
	idbUpdate: async (k, fn) => { const n = fn(store.get(k)); if (n !== undefined) store.set(k, n); return store.get(k); },
	idbKeys: async () => [...store.keys()]
}));
vi.mock('../../src/lib/cameraBookmarks', () => ({ bookmarks: writable([]) }));
vi.mock('../../src/lib/geometries.svelte.js', () => ({}));
vi.mock('../../src/lib/confirmDialog', () => ({ showConfirm: async () => true }));
vi.mock('../../src/lib/levels', () => ({ ensureScenesFolder: async () => null, currentLevel: writable(null), travelToScene: async () => false }));
vi.mock('../../src/lib/sceneOpenGuard', () => ({ sceneAtRisk: () => false }));
vi.mock('../../src/lib/chat/tpchatDoor.js', () => ({ sceneBytesForDoor: async (b) => ({ changed: false, bytes: b, dropped: 0 }) }));
vi.mock('../../src/lib/assetShare', () => ({ applyAssetFile: async () => {} }));
vi.mock('../../src/lib/importDuplicates', () => ({ resolveDuplicates: async () => null }));
let record = null;
vi.mock('../../src/lib/sessions', () => ({ emptySessionPayload: (name) => ({ name, objects: [] }), importSessionPayload: async (p) => (record = p) }));
const ex = await import('../../src/lib/explorer.js');
const pm = await import('../../src/lib/projectManifest.js');
const pf = await import('../../src/lib/projectFile.js');
const { zipSync, unzipSync, strToU8, strFromU8 } = await import('fflate');
const b = (n) => new TextEncoder().encode('file ' + n).buffer;
const docOf = (r) => JSON.parse(strFromU8(unzipSync(r.bytes)['project.json']));

it('a folder saved as a project file lists the files of that folder', async () => {
	await ex.loadExplorer();
	const f = ex.createFolder('In');
	const a = await ex.addItemFromBytes(b(1), 'in.txt', f.id);
	const o = await ex.addItemFromBytes(b(2), 'other.txt', null);
	pm.publishSharedIndex([{ id: f.id, name: 'In', parentId: null }], [a, o].map((r) => ({ id: r.id, hash: r.hash, name: r.name, kind: 'text', folderId: r.folderId })));
	const doc = docOf(await pf.exportProject({ folderId: f.id }));
	expect(doc.items.map((r) => r.name)).toEqual(['in.txt']);
	expect((doc.manifest.items ?? []).map((r) => r.name)).toEqual(['in.txt']);
});
it('a library file whose bytes are gone is counted, not dropped silently', async () => {
	const o = await ex.addItemFromBytes(b(3), 'gone.txt', null);
	store.delete('explorer:blob:' + o.id);
	const doc = docOf(await pf.exportProject({}));
	expect(doc.items.some((r) => r.name === 'gone.txt')).toBe(false);
	expect(Object.values(doc.skipped).some((n) => n > 0)).toBe(true);
});
it('the document of a folder file holds that folder only, field by field', async () => {
	const f = ex.createFolder('Out');
	const sub = ex.createFolder('Sub', f.id);
	const other = ex.createFolder('ElsewhereFolder');
	const mine = await ex.addItemFromBytes(b(11), 'mine.txt', sub.id);
	const moved = await ex.addItemFromBytes(b(12), 'elsewhere-moved.txt', other.id);
	const scene = await ex.addItemFromBytes(b(13), 'Arena.tpscene', f.id);
	const elsewhere = await ex.addItemFromBytes(b(14), 'ElsewhereScene.tpscene', other.id);
	pm.projectManifest.set(pm.normalizeManifest({
		name: 'ElsewhereProject',
		scenes: { Arena: { history: [scene.hash] }, ElsewhereScene: { history: [elsewhere.hash] } },
		assets: [moved.hash],
		changedAt: 5,
		folders: [{ id: sub.id, name: 'Sub', parentId: f.id }, { id: other.id, name: 'ElsewhereFolder', parentId: null }],
		items: [
			{ id: mine.id, hash: mine.hash, name: 'mine.txt', kind: 'text', folderId: sub.id },
			// the shared row still names the folder this file was moved out of
			{ id: moved.id, hash: moved.hash, name: 'elsewhere-moved.txt', kind: 'text', folderId: f.id },
			{ id: 'peer1', hash: 'c'.repeat(64), name: 'elsewhere-peer.txt', kind: 'text', folderId: null }
		],
		deleted: [{ hash: 'd'.repeat(64), name: 'elsewhere-deleted.txt', kind: 'text', at: 4 }],
		removed: { items: { ['e'.repeat(64)]: 4 }, folders: { elsewheregone: 4 } },
		renames: { Pit: { to: 'Yard', at: 1 }, Yard: { to: 'Arena', at: 2 }, ElsewhereOld: { to: 'ElsewhereScene', at: 3 } },
		laterField: { note: 'elsewhere-later' }
	}));
	const doc = docOf(await pf.exportProject({ folderId: f.id }));
	const text = JSON.stringify(doc);
	expect(text).not.toMatch(/elsewhere/i);
	for (const h of [moved.hash, elsewhere.hash, 'c'.repeat(64), 'd'.repeat(64), 'e'.repeat(64)]) expect(text).not.toContain(h);
	// what the folder holds is all there, re-rooted
	expect(doc.manifest.items).toEqual([expect.objectContaining({ name: 'mine.txt', folderId: sub.id })]);
	expect(doc.manifest.folders).toEqual([expect.objectContaining({ name: 'Sub', parentId: null })]);
	expect(Object.keys(doc.manifest.scenes)).toEqual(['Arena']);
	expect(Object.keys(doc.manifest.renames).sort()).toEqual(['Pit', 'Yard']);
});
it('the whole project still says everything', async () => {
	const doc = docOf(await pf.exportProject({}));
	expect(doc.manifest.name).toBe('ElsewhereProject');
	expect(doc.manifest.deleted.length).toBe(1);
	expect(doc.manifest.laterField).toEqual({ note: 'elsewhere-later' });
});
