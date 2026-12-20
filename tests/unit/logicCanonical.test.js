// @ts-nocheck: module mocks (the checkJs rule for test fixtures)
// 2.0 D3 (AGEN-30, 33 = NODE-08): create_flow_nodes reads graph lines only; an old name the standard library holds
// places its library node (no refusal); the node lists name the six once, as library nodes.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { readFileSync } from 'node:fs';

vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const flow = await import('../../src/lib/ai/flowTools.js');
const { flowGraphs } = await import('../../src/stores/flowStore');
const { LIBRARY_TYPES } = await import('../../src/lib/format/upgrades.js');
const { STD_TYPES } = await import('../../src/lib/nodes/library/std.js');
const { paletteCatalog, libraryIdFor, enabledCatalog } = await import('../../src/lib/nodeTypePrefs.js');
const { nodeCatalog } = await import('../../src/lib/nodeCatalog.js');
const { codeNodesNow } = await import('../../src/lib/nodes/library/libraryState.js');
const { default: flowCatalog } = await import('../../src/lib/agent/catalog/tools-flow.js');

const sceneNodes = () => Object.values(get(flowGraphs) ?? {}).flatMap((g) => g?.nodes ?? []);
const text = (lines) => lines.join('\n');

beforeEach(() => {
	peers.set({ peer: { id: 'me' }, send: () => {} });
	history.undoStack.set([]);
});

describe('NODE-08: create_flow_nodes reads text only', () => {
	it('the tool has graph and text, both needed; no nodes or edges field', () => {
		const tool = flowCatalog.find((t) => t.name === 'create_flow_nodes');
		expect(Object.keys(tool.parameters.properties)).toEqual(['graph', 'text']);
		expect(tool.parameters.required).toEqual(['graph', 'text']);
		expect(tool.brief + tool.description).not.toMatch(/nodes\/edges|edges arrays|toHandle|fromHandle|OMIT edges/);
		expect(Object.keys(flowCatalog.find((t) => t.name === 'describe_node_types').parameters.properties)).toEqual(['types', 'group', 'search', 'source']);
	});
	it('a call that still sends the arrays is told the text form, by field', () => {
		expect(flow.arraysGone({ graph: 'scene', text: 'c = onclick' })).toBeNull();
		expect(flow.arraysGone({ graph: 'scene', nodes: [{ type: 'spin' }] })).toMatch(/^create_flow_nodes reads graph lines in text; nodes as an array is not read\. Send text: /);
		expect(flow.arraysGone({ graph: 'scene', nodes: [], edges: [] })).toMatch(/nodes and edges as arrays are not read/);
		expect(flow.arraysGone({ graph: 'scene', edges: null })).toBeNull();
	});
	it('the dispatcher hands the tool graph and text alone (red without the cut)', () => {
		const src = readFileSync(new URL('../../src/lib/ai/tools.js', import.meta.url), 'utf8');
		expect(src).toContain('if (arraysGone(args)) return { error: arraysGone(args) };');
		expect(src).toContain('return createFlowNodesTool({ graph: args?.graph, text: args?.text }, { physics });');
	});
	it('text does what the arrays did: nodes with params, wires by ref, wire lines alone for nodes that exist', () => {
		const made = flow.createFlowNodesTool({ graph: 'scene', text: text(['k = keypress {code: "KeyP"}', 'c = counter', 'k -> c.pulse']) });
		expect(made.error).toBeUndefined();
		expect(made.created.map((n) => n.type)).toEqual(['keypress', 'counter']);
		const [k, c] = made.created.map((n) => n.id);
		const again = flow.createFlowNodesTool({ graph: 'scene', text: k + ' -> ' + c + '.reset' });
		expect(again.error).toBeUndefined();
		expect(again.created).toEqual([]);
		expect(flow.createFlowNodesTool({ graph: 'scene', text: '' }).error).toMatch(/no nodes provided: pass text/);
	});
});

describe('NODE-08: an old name places the library node', () => {
	it('premise: the list here is the library\'s own', () => {
		expect([...LIBRARY_TYPES]).toEqual([...STD_TYPES]);
	});
	it('the library chunk is asked for when the text names an old type; a plain build does not ask', async () => {
		await flow.codeModulesReady({ graph: 'scene', text: 'c = onclick\nl = latch\nc -> l.set' });
		expect(codeNodesNow()).toBeNull();
		await flow.codeModulesReady({ graph: 'scene', text: 'c = onclick\nm = math {op: "mul"}' });
		expect(codeNodesNow()).toBeTruthy();
	});
	it.each(STD_TYPES)('"%s" in a create line makes its library instance, with no error', async (t) => {
		await flow.codeModulesReady({ graph: 'scene', text: 'n = ' + t });
		const r = flow.createFlowNodesTool({ graph: 'scene', text: 'n = ' + t });
		expect(r.error).toBeUndefined();
		expect(r.errors).toBeUndefined();
		expect(r.created).toHaveLength(1);
		expect(r.created[0]).toMatchObject({ ref: 'n', type: 'script', library: 'std/' + t + '@1.0.0' });
		const node = sceneNodes().find((n) => n.id === r.created[0].id);
		expect(node.type).toBe('script');
		expect(node.data.use).toBe('std/' + t + '@1.0.0');
		expect(node.data.code).toBeUndefined();
	});
	it('the built-in\'s flat params and a wire by its handle name carry over; a near miss of the name too', async () => {
		await flow.codeModulesReady({ graph: 'scene', text: 'm = math' });
		const r = flow.createFlowNodesTool({ graph: 'scene', text: text(['s = slider', 'm = Math {op: "mul", b: 3}', 'g = MapRange', 's -> m.a']) });
		expect(r.error ?? r.errors).toBeUndefined();
		expect(r.created.map((n) => n.library ?? n.type)).toEqual(['slider', 'std/math@1.0.0', 'std/maprange@1.0.0']);
		const m = sceneNodes().find((n) => n.id === r.created[1].id);
		expect(m.data.params.op).toBe('mul');
		expect(m.data.values.b).toBe(3);
		expect(r.edges).toBe(1);
	});
	it('the same line by library id and by old name make the same node data', async () => {
		await flow.codeModulesReady({ graph: 'scene', text: 'm = std/compare' });
		const a = flow.createFlowNodesTool({ graph: 'scene', text: 'a = std/compare {params: {op: "lt"}, values: {b: 5}}' });
		const b = flow.createFlowNodesTool({ graph: 'scene', text: 'b = compare {params: {op: "lt"}, values: {b: 5}}' });
		const data = (r) => sceneNodes().find((n) => n.id === r.created[0].id).data;
		expect(data(b)).toEqual(data(a));
	});
	it('gaps-tools-2: the answer says what a library node took (its params, the values given, its inputs)', async () => {
		await flow.codeModulesReady({ graph: 'scene', text: 'm = std/compare' });
		const r = flow.createFlowNodesTool({ graph: 'scene', text: 'c = compare {op: "gte", b: 5}' });
		const row = r.created[0];
		expect(row.library).toBe('std/compare@1.0.0');
		expect(row.params.op).toBe('gte');
		expect(row.values.b).toBe(5);
		expect(row.inputs).toEqual(expect.arrayContaining(['a', 'b']));
	});
});

describe('NODE-08: the node lists name the six once, as library nodes', () => {
	it('the AI vocabulary has none of the old names; the library line has their ids', () => {
		const names = flow.aiNodeVocabulary(true).flatMap((g) => g.types);
		for (const t of STD_TYPES) expect(names, t).not.toContain(t);
		expect(names).toContain('latch'); // a stateful built-in stays
		for (const t of STD_TYPES) expect(flow.aiLibraryTypes(), t).toContain('std/' + t);
	});
	it('the palette hides a built-in type only when the shipped library lists its node', () => {
		const library = STD_TYPES.map((t) => ({ lib: 'std/' + t }));
		const all = enabledCatalog(nodeCatalog, []).flatMap((g) => g.items.map((i) => i.type));
		for (const t of STD_TYPES) expect(all, 'premise: ' + t + ' is a catalog type').toContain(t);
		const shown = paletteCatalog(nodeCatalog, [], library).flatMap((g) => g.items.map((i) => i.type));
		expect(all.filter((t) => !shown.includes(t)).sort()).toEqual([...STD_TYPES].sort());
		// the library did not load: nothing is hidden, the built-ins are still placeable
		expect(paletteCatalog(nodeCatalog, [], [])).toBe(enabledCatalog(nodeCatalog, []));
		expect(libraryIdFor('math', library)).toBe('std/math');
		expect(libraryIdFor('math', [])).toBeNull();
		expect(libraryIdFor('latch', library)).toBeNull();
		// a type a person switched off stays off
		expect(paletteCatalog(nodeCatalog, ['latch'], library).flatMap((g) => g.items.map((i) => i.type))).not.toContain('latch');
	});
});
