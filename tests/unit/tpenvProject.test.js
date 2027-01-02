// tpenv-v1-fix: the project looks file's writes. The migration deletes only the old records the file holds after
// a read-back; a global.tpenv that does not parse is never overwritten (save, import, migration all refuse).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { writable } from 'svelte/store';

const lib = vi.hoisted(() => ({ items: /** @type {any} */ (null), texts: new Map(), idb: new Map(), toasts: /** @type {string[]} */ ([]) }));

vi.mock('../../src/lib/explorer.js', () => {
	lib.items = writable([]);
	let n = 0;
	return {
		explorerItems: lib.items,
		loadExplorer: async () => {},
		itemBlob: async (/** @type {string} */ id) => ({ text: async () => lib.texts.get(id) ?? '' }),
		updateItemBytes: async (/** @type {string} */ id, /** @type {string} */ text) => {
			lib.texts.set(id, text);
			lib.items.update((/** @type {any[]} */ list) => list.map((it) => (it.id === id ? { ...it, hash: 'h' + ++n } : it)));
		},
		addItemFromBytes: async (/** @type {ArrayBuffer} */ buf, /** @type {string} */ name) => {
			const id = 'i' + ++n;
			lib.texts.set(id, new TextDecoder().decode(buf));
			lib.items.update((/** @type {any[]} */ list) => [...list, { id, name, hash: 'h' + n }]);
		}
	};
});
vi.mock('../../src/lib/idb', () => ({
	idbKeys: async () => [...lib.idb.keys()],
	idbGet: async (/** @type {string} */ k) => lib.idb.get(k),
	idbDelete: async (/** @type {string} */ k) => void lib.idb.delete(k)
}));
vi.mock('../../src/lib/sceneAssets.js', () => ({ registerSceneEntrySource: () => {}, refreshSceneAssets: () => {} }));
vi.mock('../../src/lib/environment', () => ({
	environment: writable({}),
	envPresets: writable([]),
	setProjectDefaultLook: () => {},
	environmentSnapshot: () => null,
	environmentRestore: () => {},
	registerProjectLooks: () => {},
	broadcastEnvPresets: () => {},
	setProjectLooks: () => {}
}));
vi.mock('../../src/stores/appStore', () => ({ peers: writable(null), showToast: (/** @type {string} */ m) => lib.toasts.push(m) }));

const P = await import('../../src/lib/tpenvProject.js');
const { MAX_LOOKS } = await import('../../src/lib/tpenvCore.js');

/** @param {string} text */
function seedFile(text) {
	lib.texts.set('g', text);
	lib.items.set([{ id: 'g', name: 'global.tpenv', hash: 'h0' }]);
}

beforeEach(async () => {
	lib.texts.clear();
	lib.idb.clear();
	lib.toasts.length = 0;
	lib.items.set([]);
	await P.readProjectTpenv();
});

describe('tpenv project file', () => {
	it('migration: 40 old presets, 32 move, 8 stay as records, told once', async () => {
		for (let i = 0; i < 40; i++) lib.idb.set('envpreset:p' + i, { background: '#112233', label: 'p' + i });
		lib.idb.set('other:key', 1);
		const done = await P.migrateOldEnvPresets();
		expect(done.length).toBe(MAX_LOOKS);
		const file = JSON.parse(lib.texts.get([...lib.texts.keys()][0]));
		expect(Object.keys(file.looks).length).toBe(MAX_LOOKS);
		const left = [...lib.idb.keys()].filter((k) => k.startsWith('envpreset:'));
		expect(left.length).toBe(8);
		// nothing lost: every old name is in the file or still a record
		for (let i = 0; i < 40; i++) expect(('p' + i) in file.looks || lib.idb.has('envpreset:p' + i)).toBe(true);
		expect(lib.idb.has('other:key')).toBe(true);
		expect(lib.toasts.length).toBe(1);
		expect(lib.toasts[0]).toContain('8 saved presets');
	});

	it('migration deletes nothing when the read-back does not hold the looks (broken file)', async () => {
		seedFile('{ "looks": { "Mine": { "background": "#ffffff" }, ');
		await P.readProjectTpenv();
		lib.idb.set('envpreset:Old', { background: '#000000' });
		const done = await P.migrateOldEnvPresets();
		expect(done).toEqual([]);
		expect(lib.idb.has('envpreset:Old')).toBe(true);
		expect(lib.texts.get('g')).toBe('{ "looks": { "Mine": { "background": "#ffffff" }, ');
	});

	it('a file that does not parse is never overwritten: save, delete and write refuse', async () => {
		const broken = '{ "tpenv": 1, "looks": { "Hand": { "background": "#abcdef" } } oops';
		seedFile(broken);
		await P.readProjectTpenv();
		await expect(P.saveProjectLook('New', { background: '#000000' })).rejects.toThrow(/Code tab/);
		await expect(P.deleteProjectLook('Hand')).rejects.toThrow(/Code tab/);
		await expect(P.writeProjectTpenv({ looks: {} })).rejects.toMatchObject({ projectFile: true });
		expect(lib.texts.get('g')).toBe(broken);
	});

	it('a file that parses takes a save and keeps the rest', async () => {
		seedFile('{ "tpenv": 1, "looks": { "Hand": { "background": "#abcdef" } } }');
		await P.readProjectTpenv();
		await P.saveProjectLook('New', { background: '#000000' });
		const file = JSON.parse(lib.texts.get('g'));
		expect(Object.keys(file.looks)).toEqual(['Hand', 'New']);
	});
});
