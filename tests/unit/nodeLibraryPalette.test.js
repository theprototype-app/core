// @ts-nocheck
// LIB-03: the library as the palette sees it (newest version per module), import = embed + pin,
// the update plan with the module's `upgrade` steps, and the one search over built-in + library.
import { describe, it, expect, afterEach } from 'vitest';
import { parseNodeModule } from '../../src/lib/nodes/library/nodeModule.js';
import { libraryEntry, verifyEmbed } from '../../src/lib/nodes/library/nodeLibrary.js';
import { registerNative, forgetNative, nativeEntries } from '../../src/lib/nodes/library/nativeTable.js';
import { libraryCatalog, libraryItem, planImport, libraryUpdates, planLibraryUpdate, upgradeInstance, compareVersions, splitUse } from '../../src/lib/nodes/library/libraryCatalog.js';
import { searchPalette, paletteScore } from '../../src/lib/nodes/library/paletteSearch.js';

const mod = ({ lib = 'std/scale', version = '1.0.0', name = 'Scale', params = '{ gain: 3 }', inputs = 'speed: { id: "a", type: "number", value: 2 }', extra = '' } = {}) =>
	`export default node({\n\tlib: "${lib}",\n\tversion: "${version}",\n\tname: "${name}",\n\tdoc: "Multiplies speed.",\n\tfamily: "Math",\n\tinputs: { ${inputs} },\n\toutputs: { result: { id: "out", type: "number" } },\n\tparams: ${params},${extra}\n\teval(inputs, params) {\n\t\treturn { result: inputs.speed };\n\t}\n});\n`;
const V1 = mod();
const V2 = mod({ version: '1.1.0', params: '{ factor: 3, mode: "linear" }', inputs: 'speed: { id: "a", type: "number", value: 2 }, bias: { id: "b", type: "number", value: 0 }', extra: '\n\tupgrade: { "1.0.0": { rename: { gain: "factor" }, set: { mode: "linear" } } },' });
const V3 = mod({ version: '1.2.0', params: '{ factor: 3 }', extra: '\n\tupgrade: { "1.0.0": { rename: { gain: "factor" }, set: { mode: "linear" } }, "1.1.0": { drop: ["mode"] } },' });
const CLAMP = mod({ lib: 'std/clamp', name: 'Clamp' });
const fn = () => ({ result: 0 });
const ship = (...texts) => texts.map((t) => { const e = libraryEntry(t); if (!e.ok) throw new Error(e.error); registerNative(e.use, t, fn); return e; });
const inst = (id, e, extra = {}) => ({ id, type: 'script', data: { type: 'script', label: id, use: e.use, hash: e.entry.hash, params: {}, values: {}, sockets: { in: ['a'], out: ['out'] }, ...extra } });

afterEach(() => { for (const e of nativeEntries()) forgetNative(e.hash); });

describe('the module shape: family and upgrade steps', () => {
	it('reads family and literal upgrade steps', () => {
		const p = parseNodeModule(V2);
		expect(p.ok && p.problems).toEqual([]);
		expect(p.family).toBe('Math');
		expect(p.upgrade).toEqual({ '1.0.0': { rename: { gain: 'factor' }, set: { mode: 'linear' } } });
	});
	it('refuses a step that is not data', () => {
		for (const bad of ['upgrade: { "1.0.0": { run: { a: 1 } } },', 'upgrade: { "one": {} },', 'upgrade: { "1.0.0": { drop: "x" } },', 'upgrade: { "1.0.0": { rename: { a: 2 } } },', 'upgrade: [],']) {
			const p = parseNodeModule(mod({ extra: '\n\t' + bad }));
			expect(p.ok && p.problems.length, bad).toBe(1);
		}
	});
});

describe('the shipped library, as a list', () => {
	it('is empty when the app ships no module', () => {
		expect(libraryCatalog()).toEqual([]);
	});
	it('lists the newest version of each module, by name, with doc, family and sockets', () => {
		ship(V2, V1, CLAMP);
		const list = libraryCatalog();
		expect(list.map((i) => i.use)).toEqual(['std/clamp@1.0.0', 'std/scale@1.1.0']);
		const scale = list[1];
		expect([scale.name, scale.doc, scale.family, scale.kind]).toEqual(['Scale', 'Multiplies speed.', 'Math', 'value']);
		expect(scale.inputs.map((s) => s.name + ':' + s.id)).toEqual(['speed:a', 'bias:b']);
		expect(libraryItem('std/scale').version).toBe('1.1.0');
		expect(libraryItem('std/scale@1.0.0').version).toBe('1.0.0');
		expect(libraryItem('std/nope')).toBe(null);
	});
	it('compares versions by number, not by text', () => {
		expect(compareVersions('1.10.0', '1.9.0')).toBeGreaterThan(0);
		expect(compareVersions('2.0.0', '2.0.0')).toBe(0);
		expect(splitUse('std/math@1.0.0')).toEqual({ lib: 'std/math', version: '1.0.0' });
	});
});

describe('import = embed + pin', () => {
	it('gives the entry to embed and an instance that holds no code and verifies', () => {
		const [e] = ship(V1);
		const plan = planImport(libraryItem('std/scale'), {});
		expect(plan.ok).toBe(true);
		expect(plan.entry).toEqual({ [e.use]: e.entry });
		expect(plan.data).toEqual({ label: 'Scale', type: 'script', use: e.use, hash: e.entry.hash, params: {}, values: {}, sockets: { in: ['a'], out: ['out'] } });
		expect('code' in plan.data).toBe(false);
		expect(verifyEmbed(plan.entry, [{ id: 'n', data: plan.data }]).instances.n).toBe('ok');
	});
	it('pins the copy the scene already holds and embeds nothing twice', () => {
		const [e] = ship(V1);
		const plan = planImport(libraryItem('std/scale'), { [e.use]: e.entry });
		expect(plan.ok && plan.entry).toEqual({});
		expect(plan.data.hash).toBe(e.entry.hash);
	});
	it('refuses when the scene holds a copy under that name that does not verify', () => {
		const [e] = ship(V1);
		const plan = planImport(libraryItem('std/scale'), { [e.use]: { code: e.entry.code + '// x\n', hash: e.entry.hash } });
		expect(plan.ok).toBe(false);
		expect(plan.error).toMatch(/was not added/);
	});
});

describe('update: explicit, planned, never automatic', () => {
	it('lists "1.0.0 here, 1.2.0 available" per embedded module in use, with its instance count', () => {
		const [e1, , e3] = ship(V1, V2, V3);
		const [c] = ship(CLAMP);
		const nodes = [inst('a', e1), inst('b', e1), inst('c', e3), inst('d', c), { id: 'x', type: 'math', data: {} }];
		expect(libraryUpdates(nodes)).toEqual([{ use: 'std/scale@1.0.0', lib: 'std/scale', name: 'Scale', here: '1.0.0', available: '1.2.0', count: 2 }]);
	});
	it('a library the app does not ship, or a newer pin than the app has, is not offered', () => {
		const [e2] = ship(V2);
		forgetNative(e2.entry.hash);
		const [e1] = ship(V1);
		expect(libraryUpdates([inst('a', e2)])).toEqual([]);
		forgetNative(e1.entry.hash);
		expect(libraryUpdates([inst('a', e1)])).toEqual([]);
	});
	it('runs the upgrade steps in order from the instance version to the target', () => {
		const [e1, e2, e3] = ship(V1, V2, V3);
		const to2 = libraryItem('std/scale@1.1.0');
		const to3 = libraryItem('std/scale');
		const old = parseNodeModule(V1);
		const data = inst('a', e1, { params: { gain: 7, stray: 1 }, values: { a: 5, zz: 1 } }).data;
		// 1.0.0 -> 1.1.0: gain becomes factor, mode arrives, the new socket b is live
		expect(upgradeInstance(data, '1.0.0', to2, old)).toEqual({ use: e2.use, hash: e2.entry.hash, params: { factor: 7, mode: 'linear' }, values: { a: 5 }, sockets: { in: ['a', 'b'], out: ['out'] } });
		// 1.0.0 -> 1.2.0: both steps; mode is dropped again and socket b does not exist there
		expect(upgradeInstance(data, '1.0.0', to3, old)).toEqual({ use: e3.use, hash: e3.entry.hash, params: { factor: 7 }, values: { a: 5 }, sockets: { in: ['a'], out: ['out'] } });
		// 1.1.0 -> 1.2.0: only the second step (a 1.1.0 instance never had `gain`)
		expect(upgradeInstance({ ...data, params: { factor: 2, mode: 'x' } }, '1.1.0', to3, parseNodeModule(V2)).params).toEqual({ factor: 2 });
	});
	it('a socket the person removed from the instance stays removed', () => {
		const [e1] = ship(V1, V2);
		const data = inst('a', e1, { sockets: { in: [], out: ['out'] } }).data;
		expect(upgradeInstance(data, '1.0.0', libraryItem('std/scale'), parseNodeModule(V1)).sockets).toEqual({ in: ['b'], out: ['out'] });
	});
	it('plans one patch per instance across graphs, embeds the target once, and the result verifies', () => {
		const [e1, , e3] = ship(V1, V2, V3);
		const graphs = { scene: { nodes: [inst('a', e1, { params: { gain: 9 } }), inst('up', e3)] }, obj1: { nodes: [inst('b', e1)] } };
		const scene = { [e1.use]: e1.entry, [e3.use]: e3.entry };
		const plan = planLibraryUpdate(graphs, { [e1.use]: e1.entry });
		expect(plan.entry).toEqual({ [e3.use]: e3.entry });
		expect(plan.items.map((i) => i.graphId + '/' + i.id)).toEqual(['scene/a', 'obj1/b']);
		expect(plan.items[0].before).toEqual({ use: e1.use, hash: e1.entry.hash, params: { gain: 9 }, values: {}, sockets: { in: ['a'], out: ['out'] } });
		expect(plan.items[0].after.params).toEqual({ factor: 9 });
		expect(plan.moved).toEqual([{ lib: 'std/scale', name: 'Scale', from: '1.0.0', to: '1.2.0', count: 2 }]);
		const after = plan.items.map((i) => ({ id: i.id, data: { ...i.after } }));
		expect(verifyEmbed(scene, after).runnable).toBe(true);
		// undo = the `before` patches: the old pin still verifies against the old entry, which stays embedded
		expect(verifyEmbed(scene, plan.items.map((i) => ({ id: i.id, data: { ...i.before } }))).runnable).toBe(true);
		// the scene's own copy of the target is not embedded again
		expect(planLibraryUpdate(graphs, scene).entry).toEqual({});
		// narrowed to one node, or to another module
		expect(planLibraryUpdate(graphs, scene, { ids: ['b'] }).items.map((i) => i.id)).toEqual(['b']);
		expect(planLibraryUpdate(graphs, scene, { lib: 'std/clamp' }).items).toEqual([]);
		// twice = nothing left to do
		const done = { scene: { nodes: plan.items.filter((i) => i.graphId === 'scene').map((i) => ({ id: i.id, type: 'script', data: i.after })) } };
		expect(planLibraryUpdate(done, scene).items).toEqual([]);
	});
});

describe('one search over built-in and library entries', () => {
	const entries = [
		{ type: 'math', label: 'Math', group: 'Logic', doc: 'Adds, subtracts or scales two numbers.', sockets: ['a', 'b'] },
		{ type: 'maprange', label: 'Map Range', group: 'Logic', doc: 'Maps a number from one range to another.', sockets: ['value'] },
		{ type: 'library:std/scale', label: 'Scale', group: 'Math', doc: 'Multiplies speed.', sockets: ['speed', 'result'] },
		{ type: 'spin', label: 'Spin', group: 'Effects', doc: 'Turns an object.', sockets: ['speed'] }
	];
	const types = (q) => searchPalette(entries, q).map((e) => e.type);
	it('an empty query keeps the list', () => {
		expect(searchPalette(entries, '  ')).toBe(entries);
	});
	it('ranks the name over the family, a socket and the doc', () => {
		expect(types('math')).toEqual(['math', 'library:std/scale']);
		expect(types('speed')).toEqual(['library:std/scale', 'spin']);
		expect(types('range')).toEqual(['maprange']);
		expect(types('std/scale')).toEqual(['library:std/scale']);
		expect(types('numbers')).toEqual(['math']);
	});
	it('every word must be found; no match is an empty list', () => {
		expect(types('map number')).toEqual(['maprange']);
		expect(types('map banana')).toEqual([]);
		expect(paletteScore(entries[0], ['zzz'])).toBe(0);
	});
});

describe('describe_node_types { search }: built-in types and library cards in one answer', async () => {
	const { describeNodeTypes, MAX_SEARCH } = await import('../../src/lib/ai/nodeTypesCore.js');
	const card = { type: 'std/scale', library: 'std/scale@1.0.0', label: 'Scale', group: 'Math', doc: 'Multiplies speed.', inputs: [{ name: 'a', reads: 'speed', type: 'number' }], outputs: [{ name: 'out', reads: 'result', type: 'number' }] };
	const src = {
		vocabulary: [{ group: 'Logic', types: ['math', 'slider'] }, { group: 'Effects', types: ['spin'] }],
		spec: (t) => ({ label: t[0].toUpperCase() + t.slice(1) }),
		doc: (t) => ({ math: 'Adds two numbers.', slider: 'A number you drag.', spin: 'Turns an object at a speed.' })[t],
		inputs: (t) => (t === 'spin' ? [{ name: 'speed', type: 'number' }] : []),
		output: () => 'number',
		namedOutputs: () => [],
		match: (r) => r,
		search: searchPalette,
		library: () => [card]
	};
	it('ranks a library node by name, family, the socket the code reads, and gives its whole card', () => {
		const a = describeNodeTypes({ search: 'scale' }, src);
		expect(a.results).toEqual([card]);
		expect(a.next).toMatch(/create_flow_nodes/);
		expect(describeNodeTypes({ search: 'speed' }, src).results.map((r) => r.type)).toEqual(['std/scale', 'spin']); // a tie on the socket: by name
		expect(describeNodeTypes({ search: 'math' }, src).results.map((r) => r.type)).toEqual(['math', 'std/scale']);
	});
	it('a built-in result is short (type, label, group, doc)', () => {
		expect(describeNodeTypes({ search: 'slider' }, src).results).toEqual([{ type: 'slider', label: 'Slider', group: 'Logic', doc: 'A number you drag.' }]);
	});
	it('no match says so; many matches are cut to the best few', () => {
		const none = describeNodeTypes({ search: 'zzqx' }, src);
		expect(none.results).toEqual([]);
		expect(none.note).toMatch(/node\(\{/);
		const many = { ...src, vocabulary: [{ group: 'Logic', types: Array.from({ length: 20 }, (_, i) => 'num' + i) }], doc: () => 'x', library: () => [] };
		const cut = describeNodeTypes({ search: 'num' }, many);
		expect(cut.results.length).toBe(MAX_SEARCH);
		expect(cut.note).toMatch(/best 8 of 20/);
	});
	it('types: [library id] answers with the library card, by id or by pinned version', () => {
		expect(describeNodeTypes({ types: ['std/scale'] }, src).types).toEqual([card]);
		expect(describeNodeTypes({ types: ['std/scale@1.0.0', 'std/nope'] }, src)).toMatchObject({ types: [card], unknown: ['std/nope'] });
	});
	it('without the library (the lazy half not in) search still answers from the built-in types', () => {
		expect(describeNodeTypes({ search: 'spin' }, { ...src, library: undefined }).results.map((r) => r.type)).toEqual(['spin']);
	});
});
