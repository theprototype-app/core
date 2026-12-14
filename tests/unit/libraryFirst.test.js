// @ts-nocheck
// LIB-05: agents look in the library first. describe_node_types over the REAL six std modules:
// a built-in type that has a library form answers as its library node; the list and the cards name
// the library; graph text takes a library id as a type; the library-value recipe names what ships.
import { describe, it, expect } from 'vitest';
import { describeNodeTypes, LIBRARY_RULE } from '../../src/lib/ai/nodeTypesCore.js';
import { searchPalette } from '../../src/lib/nodes/library/paletteSearch.js';
import { libraryCatalog } from '../../src/lib/nodes/library/libraryCatalog.js';
import { STD_TYPES, STD_GAME, stdUseOf } from '../../src/lib/nodes/library/std.js';
const GAME = STD_GAME.map((u) => u.replace(/@.*$/, ''));
import { parseGraphText, graphsToText } from '../../src/lib/graphText.js';
import { recipeAnswer, stepText } from '../../src/lib/ai/recipes.js';

const cards = () =>
	libraryCatalog().map((m) => ({
		type: m.lib, library: m.use, label: m.name, group: m.family, doc: m.doc,
		inputs: m.inputs.map((s) => ({ name: s.id, type: s.type })), outputs: m.outputs.map((s) => ({ name: s.id, type: s.type }))
	}));
const DOCS = { math: 'Adds, multiplies or clamps two numbers.', compare: 'Is a greater than b?', gate: 'and / or of two flags.', select: 'Picks one of its inputs.', maprange: 'Remaps a number.', random: 'A random number.', slider: 'A number you drag.', spin: 'Turns an object at a speed.' };
const LABELS = { maprange: 'Map Range' };
const src = {
	// NODE-08: as the app lists them: the six old types are not in the vocabulary, the library stands for them
	vocabulary: [{ group: 'Logic', types: ['slider'] }, { group: 'Effects', types: ['spin'] }],
	formerTypes: STD_TYPES,
	spec: (t) => ({ label: LABELS[t] ?? t[0].toUpperCase() + t.slice(1) }),
	doc: (t) => DOCS[t],
	inputs: (t) => (t === 'spin' ? [{ name: 'speed', type: 'number' }] : []),
	output: () => 'number',
	namedOutputs: () => [],
	match: (r) => (r in DOCS ? r : null),
	search: searchPalette,
	library: cards,
	libraryForm: (t) => stdUseOf(t)?.replace(/@[^@]*$/, '') ?? null
};

describe('LIB-05: the six std modules in describe_node_types', () => {
	it('premise: the app ships six modules, one per built-in value type', () => {
		expect(STD_TYPES).toEqual(['math', 'compare', 'gate', 'select', 'maprange', 'random']);
		expect(cards().map((c) => c.type).sort()).toEqual([...STD_TYPES.map((t) => 'std/' + t), ...GAME].sort());
	});
	it.each(STD_TYPES)('search "%s": the library node leads and the built-in of that name is not offered beside it', (t) => {
		const r = describeNodeTypes({ search: t }, src).results;
		expect(r[0]).toMatchObject({ type: 'std/' + t, library: 'std/' + t + '@1.0.0' });
		expect(r.map((x) => x.type)).not.toContain(t);
		expect(r.filter((x) => x.type === 'std/' + t)).toHaveLength(1);
	});
	it('a word only the BUILT-IN\'s doc holds still answers with the library node', () => {
		// "multiplies" is in the built-in's manual line, not in the module's doc
		expect(describeNodeTypes({ search: 'multiplies' }, src).results.map((x) => x.type)).toEqual(['std/math']);
	});
	it('words an agent would use find the right module', () => {
		const first = (q) => describeNodeTypes({ search: q }, src).results[0]?.type;
		expect(describeNodeTypes({ search: 'clamp' }, src).results.map((x) => x.type)).toEqual(['std/maprange', 'std/math']); // both docs say it: by name
		expect(first('random number')).toBe('std/random');
		expect(first('map range')).toBe('std/maprange');
		expect(first('remap')).toBe('std/maprange');
		expect(first('xor')).toBe('std/gate');
		expect(first('index')).toBe('std/select');
		expect(first('gte')).toBe('std/compare');
	});
	it('TEMP-24: the shared game nodes are found by the words a person or an agent would use', () => {
		const first = (q) => describeNodeTypes({ search: q }, src).results[0];
		expect(first('timer')).toMatchObject({ type: 'std/timer', library: 'std/timer@1.0.0' });
		expect(first('pickup')).toMatchObject({ type: 'std/pickup', library: 'std/pickup@1.0.0' });
		expect(first('tally')).toMatchObject({ type: 'std/tally', library: 'std/tally@1.0.0' });
		expect(first('coin')?.type).toBe('std/pickup');
		expect(first('time left')?.type).toBe('std/timer');
		expect(first('targets hit')?.type).toBe('std/tally');
	});
	it('a built-in without a library form answers as itself; the answer says when to write your own', () => {
		const a = describeNodeTypes({ search: 'slider' }, src);
		expect(a.results).toEqual([{ type: 'slider', label: 'Slider', group: 'Logic', doc: 'A number you drag.' }]);
		expect(a.next).toMatch(/Write your own node\(\{\.\.\.\}\) only when no result fits/);
	});
	it('no arguments: the library is listed beside the groups, with the rule', () => {
		const a = describeNodeTypes({}, src);
		expect(a.library.sort()).toEqual([...STD_TYPES.map((t) => 'std/' + t), ...GAME].sort());
		expect(a.library_rule).toBe(LIBRARY_RULE);
		expect(a.next).toMatch(/^pass search:/);
		expect(a.recipes).toBeUndefined(); // AGEN-31: the recipes are in what_can_you_do
		expect(a.next).toMatch(/what_can_you_do \{recipe: ""\}/);
		expect(Object.values(a.groups).flat()).not.toContain('math');
		const bare = describeNodeTypes({}, { ...src, library: undefined });
		expect('library' in bare || 'library_rule' in bare).toBe(false);
	});
	it('NODE-08: an old name answers as its library node; a group lists the library nodes of its family', () => {
		const a = describeNodeTypes({ types: ['math', 'slider', 'std/gate'] }, src);
		expect(a.types.map((c) => [c.type, c.library])).toEqual([['std/math', 'std/math@1.0.0'], ['slider', undefined], ['std/gate', 'std/gate@1.0.0']]);
		expect(a.resolved).toEqual({ math: 'std/math' });
		expect(a.unknown).toBeUndefined();
		expect(a.library).toMatch(/library node/);
		expect(JSON.stringify(a)).not.toMatch(/library_form|toHandle|fromHandle/);
		expect(describeNodeTypes({ types: ['slider'] }, src).library).toBeUndefined();
		const family = cards().find((c) => c.type === 'std/gate').group;
		const g = describeNodeTypes({ group: family }, src).types;
		expect(g.find((x) => x.type === 'std/gate')).toMatchObject({ library: 'std/gate@1.0.0' });
		expect(g.some((x) => x.type === 'gate')).toBe(false);
		// an app that does not have the library in (the lazy half failed) names the old type as unknown, never a wrong card
		expect(describeNodeTypes({ types: ['math'] }, { ...src, library: () => [] }).unknown).toEqual(['math']);
	});
	it('AGEN-31: a recipe asked for here is sent to what_can_you_do', () => {
		expect(describeNodeTypes({ recipe: 'pickup' }, src).error).toMatch(/what_can_you_do \{recipe: "pickup"\}/);
		expect(describeNodeTypes({ recipe: '' }, src).error).toMatch(/what_can_you_do \{recipe: ""\}/);
	});
});

describe('LIB-05: a library id is a type in graph text', () => {
	const parse = (t) => parseGraphText(t);
	it('bare, with a version, with data', () => {
		const { graphs, order, errors } = parse('m = std/math {params: {op: "mul"}, values: {b: 2}}\nr = std/random@1.0.0\ns = slider\ns -> m.a\nm.out -> r.seed');
		expect(errors).toEqual([]);
		const g = graphs[order[0]];
		expect(g.nodes.map((n) => n.type)).toEqual(['std/math', 'std/random@1.0.0', 'slider']);
		expect(g.nodes[0].data).toMatchObject({ params: { op: 'mul' }, values: { b: 2 } });
		expect(g.edges.map((e) => [e.source, e.sourceHandle ?? null, e.target, e.targetHandle ?? null])).toEqual([['s', null, 'm', 'a'], ['m', 'out', 'r', 'seed']]);
	});
	it('still refuses what is not an id: two slashes, a trailing slash', () => {
		expect(parse('m = std/math/x').errors.length).toBe(1);
		expect(parse('m = std/').errors.length).toBe(1);
	});
	it('a printed built-in graph reads back the same', () => {
		const graphs = { scene: { nodes: [{ id: 'a', type: 'spin', position: { x: 0, y: 0 }, data: { speed: 2 } }], edges: [] } };
		const text = graphsToText(graphs);
		expect(graphsToText(parse(text).graphs)).toBe(text);
	});
});

describe('LIB-05: the library-value recipe names what the app ships', () => {
	const steps = recipeAnswer('library-value').steps;
	it('every std id in it is a shipped module, every socket and param it uses exists', () => {
		const text = steps.map(stepText).join('\n');
		const ids = [...new Set([...text.matchAll(/\bstd\/[a-z]+/g)].map((m) => m[0]))];
		expect(ids.length).toBeGreaterThanOrEqual(3);
		const cat = libraryCatalog();
		for (const id of ids) expect(cat.some((m) => m.lib === id), id).toBe(true);
		const map = cat.find((m) => m.lib === 'std/maprange');
		expect(map.inputs.map((s) => s.id)).toContain('a');
		expect(map.outputs.map((s) => s.id)).toContain('out');
		for (const k of ['inMin', 'inMax', 'outMin', 'outMax']) expect(Object.keys(map.params)).toContain(k);
		expect(cat.find((m) => m.lib === 'std/math').code).toMatch(/case 'mul'/);
	});
	it('it is not a behaviour / nodes build (no rule), and ends with the own-node step', () => {
		expect(recipeAnswer('library-value').rule).toBeUndefined();
		expect(steps.at(-1).note).toMatch(/only when no result fits/);
		expect(steps.at(-1).args.text).toMatch(/export default node\(\{/);
	});
});
