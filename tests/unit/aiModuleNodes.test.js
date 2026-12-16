// @ts-nocheck: module mocks (the checkJs rule for test fixtures)
// sculta-node lane: the assistant's flow tool may add the nodes of LOADED modules (a person places them
// from the palette, free tier). Before this the executor's type check held only built-in types, so no
// module node was AI-creatable. A hidden row stays out; an unloaded module's type is still refused.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';

vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const { moduleNodeGroups } = await import('../../src/lib/sdk/registries.js');
const flow = await import('../../src/lib/ai/flowTools.js');

let sent = [];
beforeEach(() => {
	sent = [];
	peers.set({ peer: { id: 'me' }, send: (m) => sent.push(m) });
	history.undoStack.set([]);
	moduleNodeGroups.set([]);
});

const loaded = () =>
	moduleNodeGroups.set([
		{
			group: 'Modules',
			items: [
				{ type: 'sculptpart', label: 'Sculpt part' },
				{ type: 'secretnode', label: 'Hidden', hidden: true }
			]
		}
	]);

describe('AI flow tool + module node types', () => {
	it('refuses a module type while its module is not loaded', () => {
		const r = flow.createFlowNodesTool({ graph: 'scene', nodes: [{ ref: 's', type: 'sculptpart' }] });
		expect(r.created ?? []).toEqual([]);
		expect(sent.some((m) => m.type === 'nodecreate')).toBe(false);
	});
	it('adds a loaded module node with its data, in one undo step', () => {
		loaded();
		expect(flow.moduleNodeTypes()).toEqual(['sculptpart']);
		const r = flow.createFlowNodesTool({ graph: 'scene', nodes: [{ ref: 's', type: 'sculptpart', data: { recipe: 'box | bevel 0.05' } }] });
		expect(r.error).toBeUndefined();
		expect(r.created.map((n) => n.type)).toEqual(['sculptpart']);
		expect(get(history.undoStack).length).toBe(1);
	});
	it('reads the graph-lines text form too', () => {
		loaded();
		const r = flow.createFlowNodesTool({ graph: 'scene', text: 's = sculptpart "Bracket" {recipe: "box 1 2 3"}' });
		expect(r.error).toBeUndefined();
		expect(r.created.map((n) => n.type)).toEqual(['sculptpart']);
	});
	it('describe_node_types gives a module row its own doc line', async () => {
		moduleNodeGroups.set([{ group: 'Modules', items: [{ type: 'sculptpart', label: 'Sculpt part', doc: 'Builds a solid part from a recipe.', moduleId: 'sculpt-part', defaults: { recipe: 'box' } }] }]);
		const r = await flow.describeNodeTypesTool({ types: ['sculptpart'] });
		const row = r.types?.find((t) => t.type === 'sculptpart');
		expect(row?.doc ?? row?.description ?? JSON.stringify(row)).toMatch(/Builds a solid part from a recipe/);
	});
	it('keeps a hidden module row out', () => {
		loaded();
		const r = flow.createFlowNodesTool({ graph: 'scene', nodes: [{ ref: 'x', type: 'secretnode' }] });
		expect(r.created ?? []).toEqual([]);
	});
});
