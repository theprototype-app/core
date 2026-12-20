// @ts-nocheck
// LIB-04: "My nodes" as the library sees it: a module stamped `mine/<name>@<version>`, the account's rows read and
// re-checked here (never trusted), the palette's newest-per-node list, the save plan (1.0.0, then the next patch), and
// an import that never swaps a scene's copy for another person's node of the same name. The cloud seam reads as null
// unless a provider has both list and save.
import { describe, it, expect, afterEach } from 'vitest';
import { get } from 'svelte/store';
import { parseNodeModule, stampLibrary } from '../../src/lib/nodes/library/nodeModule.js';
import { verifyEntry, libraryEntry } from '../../src/lib/nodes/library/nodeLibrary.js';
import { setMineRows, mineCatalog, libraryItem, planImport, planMineSave, mineSlug, libraryUpdates, planLibraryUpdate } from '../../src/lib/nodes/library/libraryCatalog.js';
import { myNodesProvider, setMyNodesProvider } from '../../src/lib/cloudHooks.js';

const LOCAL = 'export default node({\n\tname: "Rolling Door",\n\tinputs: { open: { id: "a", type: "boolean" } },\n\toutputs: {},\n\trun(inputs, params, { object }) {\n\t\tobject.position.y = inputs.open ? 2 : 0;\n\t}\n});\n';
const LOCAL_2 = LOCAL.replace('? 2 : 0', '? 3 : 0');
const saved = (code, lib, version) => {
	const s = stampLibrary(code, lib, version);
	if (!s.ok) throw new Error(s.reason);
	return { lib, version, code: s.code };
};

afterEach(() => {
	setMineRows([]);
	setMyNodesProvider(null);
});

describe('stamping a module as a library module', () => {
	it('puts lib and version first and keeps the rest byte for byte', () => {
		const s = stampLibrary(LOCAL, 'mine/rolling-door', '1.0.0');
		expect(s.ok).toBe(true);
		const p = parseNodeModule(s.code);
		expect(p.ok && p.problems).toEqual([]);
		expect([p.lib, p.version, p.name]).toEqual(['mine/rolling-door', '1.0.0', 'Rolling Door']);
		expect(s.code.replace('\tlib: "mine/rolling-door",\n\tversion: "1.0.0",\n', '')).toBe(LOCAL);
	});
	it('re-stamps an existing lib and version in place', () => {
		const one = stampLibrary(LOCAL, 'mine/rolling-door', '1.0.0').code;
		const two = stampLibrary(one, 'mine/rolling-door', '1.0.1');
		expect(two.ok && parseNodeModule(two.code).version).toBe('1.0.1');
		expect(two.code.split('\n').length).toBe(one.split('\n').length);
	});
	it('refuses a bad id, a bad version and a text that is no module', () => {
		expect(stampLibrary(LOCAL, 'Mine/Door', '1.0.0').ok).toBe(false);
		expect(stampLibrary(LOCAL, 'mine/door', '1.0').ok).toBe(false);
		expect(stampLibrary('let x = 1', 'mine/door', '1.0.0').ok).toBe(false);
	});
});

describe('the account rows, re-checked', () => {
	it('lists the newest version of each, by name, and resolves a mine/ id', () => {
		const rows = [saved(LOCAL, 'mine/rolling-door', '1.0.0'), saved(LOCAL_2, 'mine/rolling-door', '1.0.1')];
		const list = setMineRows(rows);
		expect(list.map((i) => i.use)).toEqual(['mine/rolling-door@1.0.1']);
		expect(list[0].source).toBe('mine');
		expect(libraryItem('mine/rolling-door')?.version).toBe('1.0.1');
		expect(libraryItem('mine/rolling-door@1.0.0')?.version).toBe('1.0.0');
		expect(libraryItem('mine/nothing')).toBeNull();
	});
	it('works the stamp out itself and leaves out a row that does not read or is not mine/', () => {
		const good = saved(LOCAL, 'mine/rolling-door', '1.0.0');
		const list = setMineRows([
			{ ...good, hash: 'sha256-forged' },
			{ lib: 'mine/x', version: '1.0.0', code: 'not code' },
			saved(LOCAL, 'std/math', '9.0.0'),
			{ ...saved(LOCAL, 'mine/other', '1.0.0'), version: '2.0.0' },
			{ lib: 'mine/big', version: '1.0.0', code: 'x'.repeat(100_001) },
			null
		]);
		expect(list.map((i) => i.use)).toEqual(['mine/rolling-door@1.0.0']);
		expect(list[0].hash).not.toBe('sha256-forged');
		expect(verifyEntry(list[0].use, { code: list[0].code, hash: list[0].hash })).toBe('ok');
	});
	it('a list that is not an array is no rows', () => {
		expect(setMineRows({ evil: true })).toEqual([]);
		expect(mineCatalog()).toEqual([]);
	});
});

describe('import embeds and pins, like a library node', () => {
	it('embeds the text, and the instance verifies against it', () => {
		const [item] = setMineRows([saved(LOCAL, 'mine/rolling-door', '1.0.0')]);
		const plan = planImport(item, {});
		expect(plan.ok).toBe(true);
		expect(Object.keys(plan.entry)).toEqual(['mine/rolling-door@1.0.0']);
		expect(plan.data.use).toBe('mine/rolling-door@1.0.0');
		expect(plan.data.hash).toBe(item.hash);
		expect(plan.data.code).toBeUndefined();
	});
	it('refuses when the scene holds another person\'s node under the same id and version', () => {
		const theirs = libraryEntry(saved(LOCAL_2, 'mine/rolling-door', '1.0.0').code);
		const [mine] = setMineRows([saved(LOCAL, 'mine/rolling-door', '1.0.0')]);
		const plan = planImport(mine, { [theirs.use]: theirs.entry });
		expect(plan.ok).toBe(false);
		expect(plan.error).toMatch(/already holds a different mine\/rolling-door@1\.0\.0/);
	});
	it('pins the scene copy when it is the same text', () => {
		const [mine] = setMineRows([saved(LOCAL, 'mine/rolling-door', '1.0.0')]);
		const plan = planImport(mine, { [mine.use]: { code: mine.code, hash: mine.hash } });
		expect(plan.ok && plan.entry).toEqual({});
	});
	it('a newer saved version is offered as an update, and never over another person\'s copy', () => {
		const v1 = libraryEntry(saved(LOCAL, 'mine/rolling-door', '1.0.0').code);
		setMineRows([saved(LOCAL, 'mine/rolling-door', '1.0.0'), saved(LOCAL_2, 'mine/rolling-door', '1.0.1')]);
		const node = { id: 'n1', type: 'script', data: { type: 'script', use: v1.use, hash: v1.entry.hash, params: {}, values: {}, sockets: { in: ['a'], out: [] } } };
		expect(libraryUpdates([node], mineCatalog()).map((u) => u.available)).toEqual(['1.0.1']);
		const plan = planLibraryUpdate({ g: { nodes: [node] } }, { [v1.use]: v1.entry }, {}, mineCatalog());
		expect(plan.items.map((i) => i.after.use)).toEqual(['mine/rolling-door@1.0.1']);
		const other = libraryEntry(saved(LOCAL, 'mine/rolling-door', '1.0.1').code.replace('? 2', '? 9'));
		const held = planLibraryUpdate({ g: { nodes: [node] } }, { [v1.use]: v1.entry, [other.use]: other.entry }, {}, mineCatalog());
		expect(held.items).toEqual([]);
	});
});

describe('updates only move the person\'s own pins', () => {
	it('another person\'s node of the same name is never offered your newer version', () => {
		const theirs = libraryEntry(saved(LOCAL, 'mine/rolling-door', '1.0.0').code.replace('? 2', '? 7'));
		setMineRows([saved(LOCAL, 'mine/rolling-door', '1.0.0'), saved(LOCAL_2, 'mine/rolling-door', '1.0.1')]);
		const node = { id: 'n1', type: 'script', data: { type: 'script', use: theirs.use, hash: theirs.entry.hash, params: {}, values: {}, sockets: { in: ['a'], out: [] } } };
		expect(libraryUpdates([node], mineCatalog())).toEqual([]);
		expect(planLibraryUpdate({ g: { nodes: [node] } }, { [theirs.use]: theirs.entry }, {}, mineCatalog()).items).toEqual([]);
	});
});

describe('a large account', () => {
	it('reads at most 5 MB of text', () => {
		const pad = '\n// ' + 'x'.repeat(90_000) + '\n';
		const many = Array.from({ length: 60 }, (_, i) => saved(LOCAL.replace('});\n', '});' + pad).replace('"Rolling Door"', `"Door ${i}"`), `mine/door-${i}`, '1.0.0'));
		expect(setMineRows(many).length).toBeLessThan(60);
		expect(setMineRows(many).length).toBeGreaterThan(40);
	});
});

describe('the save plan', () => {
	it('names it from the node, starts at 1.0.0 and moves one patch per changed save', () => {
		const first = planMineSave(LOCAL);
		expect(first).toMatchObject({ ok: true, lib: 'mine/rolling-door', version: '1.0.0', name: 'Rolling Door', same: false });
		setMineRows([{ lib: first.lib, version: first.version, code: first.code }]);
		expect(planMineSave(LOCAL)).toMatchObject({ ok: true, version: '1.0.0', same: true });
		expect(planMineSave(LOCAL_2)).toMatchObject({ ok: true, version: '1.0.1', same: false });
	});
	it('refuses a library node of someone else, and a text that is no module', () => {
		expect(planMineSave(saved(LOCAL, 'std/door', '1.0.0').code)).toMatchObject({ ok: false });
		expect(planMineSave('nope')).toMatchObject({ ok: false });
	});
	it('makes an id part out of any name', () => {
		expect(mineSlug('Rolling Door')).toBe('rolling-door');
		expect(mineSlug('Été 2')).toBe('ete-2');
		expect(mineSlug('3 lamps')).toBe('n-3-lamps');
		expect(mineSlug('***')).toBe('node');
	});
});

describe('the cloud seam', () => {
	it('is null unless the provider can list and save', () => {
		setMyNodesProvider({ list: async () => [] });
		expect(get(myNodesProvider)).toBeNull();
		const p = { list: async () => [], save: async () => ({ ok: true }) };
		setMyNodesProvider(p);
		expect(get(myNodesProvider)).toBe(p);
		setMyNodesProvider(null);
		expect(get(myNodesProvider)).toBeNull();
	});
});
