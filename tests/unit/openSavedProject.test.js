// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// Sessions > Open project: the library on this device leaves only when the project really opens, and
// "Save project" carries the old scene versions that opening (or "Save mine first") then deletes.
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });

const stored = new Map();
let failSessionWrites = false;
vi.mock('../../src/lib/idb.js', () => ({
	idbGet: async (k) => stored.get(k),
	idbPut: async (k, v) => {
		if (failSessionWrites && String(k).startsWith('session')) throw new Error('quota exceeded');
		stored.set(k, v);
	},
	idbDelete: async (k) => void stored.delete(k),
	idbUpdate: async (k, fn) => {
		const v = fn(stored.get(k));
		if (v !== undefined) stored.set(k, v);
		return stored.get(k);
	},
	idbKeys: async () => [...stored.keys()]
}));
vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));
let sizeAnswer = 'open';
const asked = [];
vi.mock('../../src/lib/confirmDialog', async (importOriginal) => ({
	...(await importOriginal()),
	showChoice: async (o) => (asked.push(o.title), sizeAnswer)
}));

let S, app, explorer, fmt, project, pm, zip;
const names = () => get(explorer.explorerItems).map((i) => i.name).sort();
const hidden = () => get(explorer.hiddenItems).map((i) => i.name).sort();
const bytes = (t) => new TextEncoder().encode(t).buffer;
beforeAll(async () => {
	S = await import('../../src/stores/sceneStore');
	app = await import('../../src/stores/appStore');
	explorer = await import('../../src/lib/explorer.js');
	fmt = await import('../../src/lib/sessionFormat.js');
	pm = await import('../../src/lib/projectManifest.js');
	zip = await import('../../src/lib/sessionZip.js');
	project = await import('../../src/lib/projectFile.js');
}, 120000);

let saved;
beforeEach(async () => {
	failSessionWrites = false;
	sizeAnswer = 'open';
	asked.length = 0;
	app.peers.set({ peer: { id: 'me' }, connections: {}, openedPeers: new Map(), send() {} });
	const g = new THREE.Group();
	const m = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
	m.name = 'box';
	g.add(m);
	S.objectsGroup.set(g);
	await explorer.clearLibrary();
	pm.manifestRestore({ name: 'Castle', scenes: { Arena: { history: ['v1', 'v2'], pinned: [] } } });
	await explorer.addItemFromBytes(bytes('arena v2'), 'Arena.tpscene');
	const old = await explorer.addItemFromBytes(bytes('arena v1'), 'Arena.tpscene');
	explorer.setItemHidden(old.id, true);
	saved = await fmt.saveSessionWithLibrary('Castle');
	// then something else is worked on
	await explorer.clearLibrary();
	await explorer.addItemFromBytes(bytes('mine'), 'mine.png');
	pm.manifestRestore({ name: 'Mine', scenes: { Home: { history: ['h1'], pinned: [] } } });
});

describe('Open project from Sessions', () => {
	it('opens: the library is exactly the project, old scene versions and their history included', async () => {
		expect(await project.openSavedProject(saved.id, 'Castle')).toBe(true);
		expect(names()).toEqual(['Arena.tpscene']);
		expect(hidden()).toEqual(['Arena.tpscene']);
		expect(await (await explorer.itemBlob(get(explorer.hiddenItems)[0].id)).text()).toBe('arena v1');
		expect(get(pm.projectManifest).name).toBe('Castle');
		expect(get(pm.projectManifest).scenes.Arena.history).toEqual(['v1', 'v2']);
		expect(get(pm.projectManifest).scenes.Home).toBeUndefined();
	});

	it('answering no to the size question changes nothing', async () => {
		const row = stored.get([...stored.keys()].find((k) => String(k).endsWith(saved.id)));
		row.objects = Array.from({ length: 60000 }, () => ({ object: { type: 'Mesh' } }));
		sizeAnswer = null;
		expect(await project.openSavedProject(saved.id, 'Castle')).toBe(false);
		expect(asked).toEqual(['This scene is large']);
		expect(names()).toEqual(['mine.png']);
		expect(await explorer.itemBlob(get(explorer.explorerItems)[0].id)).toBeTruthy();
		expect(get(pm.projectManifest).name).toBe('Mine');
	});

	it('a backup that cannot be saved changes nothing', async () => {
		failSessionWrites = true;
		expect(await project.openSavedProject(saved.id, 'Castle')).toBe(false);
		expect(names()).toEqual(['mine.png']);
		expect(Object.keys(get(pm.projectManifest).scenes)).toEqual(['Home']);
	});

	it('a load that fails half way puts the library and the project back', async () => {
		// the scene's restore needs the peer object: without one it throws after the library has left
		app.peers.set(null);
		expect(await project.openSavedProject(saved.id, 'Castle')).toBe(false);
		expect(names()).toEqual(['mine.png']);
		expect(hidden()).toEqual([]);
		await pm.projectWritten();
		expect(Object.keys(stored.get('project:manifest').scenes)).toEqual(['Home']);
	});
});

describe('the old versions in a saved project', () => {
	it('are counted in its size, not in its files, and stay out of a download', async () => {
		expect(saved.library.items).toHaveLength(1);
		expect(saved.library.versions).toHaveLength(1);
		expect(JSON.parse(fmt.exportSession(saved)).library.versions).toBeUndefined();
		const { unzipSync, strFromU8 } = await import('fflate');
		const files = unzipSync(new Uint8Array(await zip.exportSessionZip(saved)));
		const lib = JSON.parse(strFromU8(files['session.json'])).library;
		expect(Object.keys(lib).sort()).toEqual(['folders', 'items']);
	});

	it('survive a mounted project being saved back', async () => {
		await fmt.writeSessionLibrary(saved.id, { folders: [], items: [] });
		const back = await fmt.getSession(saved.id);
		expect(back.library.items).toEqual([]);
		expect(back.library.versions).toHaveLength(1);
	});
});
