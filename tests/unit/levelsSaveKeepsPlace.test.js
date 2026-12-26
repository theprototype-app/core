// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get, writable } from 'svelte/store';
const h = vi.hoisted(() => ({ live: null, zips: 0, zipHook: null, added: [], toasts: [], counts: null, file: null }));
vi.mock('../../src/stores/appStore', async (o) => ({ ...(await o()), showToast: (t) => h.toasts.push(t), showInfoToast: () => {} }));
vi.mock('../../src/lib/sessions', () => ({
	buildSessionPayload: (name) => ({ name, ...h.live() }),
	emptySessionPayload: (name) => ({ name, objects: [] }),
	exportSessionZip: async () => (h.zips++, await h.zipHook?.(), new Uint8Array([1, 2, h.zips])),
	readSessionZip: async () => h.file,
	applySession: async (p) => (h.apply?.(p), true),
	keepLook: () => () => {}
}));
vi.mock('../../src/lib/explorer', async (o) => {
	const m = await o();
	return { ...m, loadExplorer: async () => {}, deleteItem: async () => {}, itemBlob: async () => new Blob(['x']),
		addItemFromBytes: async (_b, name, folderId) => {
			const item = { id: 'i' + h.zips, hash: 'hash' + h.zips, name, kind: 'scene', folderId };
			h.added.push(item); m.explorerItems.update((l) => [...l, item]); return item;
		} };
});
vi.mock('../../src/lib/lockControl', () => ({ nameOf: (id) => id }));
vi.mock('../../src/lib/gameIdentity.js', () => ({ ensureGameId: () => 'g1' }));
vi.mock('../../src/lib/objectPermissions', async (o) => ({ ...(await o()), withoutLocalObjects: (fn) => ({ result: fn(), excluded: 0 }), noteLocalObjectsExcluded: () => {} }));
vi.mock('../../src/lib/peerScenes', () => ({ resyncRoomPeers: () => 0, amPrivate: () => false, peerScenes: writable({}), myScene: () => null, elsewhereThan: () => '', sameRoomOrUnknown: () => true }));
vi.mock('../../src/lib/commandsHandler.svelte', () => ({ clearSceneLocal: () => {} }));
vi.mock('../../src/lib/geometries.svelte.js', () => ({}));
vi.mock('../../src/lib/cameraBookmarks', async () => ({ bookmarks: (await import('svelte/store')).writable([]) }));
const L = await import('../../src/lib/levels.js');
const PM = await import('../../src/lib/projectManifest.js');
const F = await import('../../src/stores/flowStore.js');
const X = await import('../../src/lib/explorer.js');
const S = await import('../../src/stores/sceneStore.js');
const travelNode = (sceneName) => ({ id: 'n1', type: 'travel', position: { x: 0, y: 0 }, data: { type: 'travel', sceneName } });
let objects = [];
const setGraph = (name) => F.flowGraphs.set({ scene: { nodes: [travelNode(name)], edges: [] } });
const graphs = () => ({ scene: { nodes: (get(F.flowGraphs).scene?.nodes ?? []).map((n) => ({ id: n.id, data: { ...n.data } })) } });
const tick = () => new Promise((r) => setTimeout(r, 10));
beforeEach(async () => {
	Object.assign(h, { zips: 0, zipHook: null, added: [], toasts: [], file: null, apply: null });
	objects = [{ n: 1 }];
	h.live = () => ({ objects: [...objects], count: objects.length, graphs: graphs(), appVersion: 'x' });
	X.explorerItems.set([]); X.hiddenItems.set([]);
	S.objectsGroup.set({ children: [] });
	PM.projectManifest.set(PM.normalizeManifest({ scenes: { Hub: { history: ['hub1'], pinned: [] }, Arena: { history: ['ar1'], pinned: [] } } }));
	setGraph('Arena');
	L.currentLevel.set({ hash: 'hub1', name: 'Hub', signature: L.liveSceneSignature('Hub') });
	await tick();
});
describe('levels', () => {
	it('a rename of another scene keeps the open scene unsaved when it holds edits', async () => {
		objects.push({ n: 2 }); // an unsaved edit
		expect(L.liveSceneSignature('Hub')).not.toBe(get(L.currentLevel).signature);
		expect(L.renameScene('Arena', 'Forge').ok).toBe(true);
		await tick();
		expect(graphs().scene.nodes[0].data.sceneName).toBe('Forge'); // the rewrite ran
		expect(L.liveSceneSignature('Hub')).not.toBe(get(L.currentLevel).signature);
	});
	it('with no edit the rename leaves it clean', async () => {
		L.renameScene('Arena', 'Forge');
		await tick();
		expect(L.liveSceneSignature('Hub')).toBe(get(L.currentLevel).signature);
	});
	it('a save that ends after another scene was opened does not rename that scene', async () => {
		h.zipHook = () => { h.zipHook = null; objects = [{ other: 1 }]; L.currentLevel.set({ hash: 'loose1', name: 'Other', signature: 'o', unsaved: true }); X.explorerItems.set([{ id: 'l', hash: 'loose1', name: 'Other.tpscene', kind: 'scene', folderId: null }]); };
		await L.saveSceneAsLevel('Hub');
		expect(get(L.currentLevel).name).toBe('Other');
		expect(h.toasts.join(' ')).not.toMatch(/undefined/);
		expect(get(PM.projectManifest).scenes.Hub.history).not.toContain('loose1');
	});
	it('an automatic version is never an empty file while objects show', async () => {
		objects = [];
		S.objectsGroup.set({ children: [{ userData: {} }, { userData: {} }] });
		await L.publishCurrentIfChanged({ force: true });
		expect(h.added).toEqual([]);
	});
	it('the manual save refuses the same', async () => {
		objects = [];
		S.objectsGroup.set({ children: [{ userData: {} }, { userData: {} }] });
		expect(await L.saveSceneAsLevel('Hub')).toBe(null);
	});
	it('publish keeps its hands off a scene opened meanwhile', async () => {
		objects.push({ n: 2 });
		h.zipHook = () => { h.zipHook = null; L.currentLevel.set({ hash: 'z', name: 'Other', signature: 'o' }); };
		await L.publishCurrentIfChanged({ force: true });
		expect(get(L.currentLevel).name).toBe('Other');
	});
	it('a new empty scene never takes the name of a scene the project has', async () => {
		const item = await L.newLevel('Arena');
		await L.foldSceneVersions();
		const shown = !item || get(X.explorerItems).some((i) => i.id === item.id);
		expect(shown).toBe(true);
		expect(get(PM.projectManifest).scenes.Arena.history).toEqual(['ar1']);
	});
});
