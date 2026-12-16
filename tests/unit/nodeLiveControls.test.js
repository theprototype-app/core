// @ts-nocheck — partial fixtures
// Per-node controls for module nodes: a row's `controlsFor(data)` makes Properties rows from THIS
// node's data (one slider per recipe number), `write(value)` gives the node-data patch, and the
// module's own bookkeeping writes (`setNodeData(id, patch, {history: false})`) replicate without
// becoming an undo step, so Ctrl+Z undoes the person's slider change, not a build status.
import { describe, test, expect, vi, beforeEach } from 'vitest';

const recorded = [];
vi.mock('../../src/lib/sdk/refs.js', () => ({
	flowGraphsRef: { recordFlowNodesEntry: (entry) => recorded.push(entry) },
	flowRuntimeRef: null,
	nodeCatalogRef: null
}));

const { propertyRows, propPatch, MAX_DERIVED, createLiveDrags } = await import('../../src/lib/nodeProps.js');
const { peers } = await import('../../src/stores/appStore');
const { flowGraphs } = await import('../../src/stores/flowStore');
const { sdkFlow } = await import('../../src/lib/sdk/flow.js');
const { moduleNodeGroups } = await import('../../src/lib/sdk/registries.js');
const { previewNodeData, isNodePreviewing, withoutPreview, updateFlowNodeData } = await import('../../src/lib/nodesHandler.js');
const { get } = await import('svelte/store');

/** a recipe "box W" with one slider for W, like the Sculpt part module's */
const spec = {
	type: 'sculptpart',
	defaults: { recipe: 'box 1', status: '' },
	paramsFor: (data) => {
		const w = Number(String(data.recipe).split(' ')[1]);
		return [{ key: 'step0.a0', kind: 'range', label: '1 box width', group: 'Recipe steps', min: 0.05, max: 5, step: 0.01, value: w, live: true, write: (v) => ({ recipe: 'box ' + v }) }];
	}
};

describe('per-node controls (controlsFor)', () => {
	test('rows come from the node data, carry live + write, and come before default rows', () => {
		const rows = propertyRows({ id: 'n', type: 'sculptpart', data: { recipe: 'box 2.5' } }, spec, []);
		expect(rows[0]).toMatchObject({ key: 'step0.a0', kind: 'range', value: 2.5, min: 0.05, max: 5, live: true, source: 'derived', group: 'Recipe steps' });
		expect(rows.map((r) => r.key)).toEqual(['step0.a0', 'recipe', 'status']);
	});
	test('write() is the patch; a non-object, empty or throwing write is no patch', () => {
		const row = propertyRows({ id: 'n', type: 'sculptpart', data: { recipe: 'box 1' } }, spec, [])[0];
		expect(propPatch({ data: {} }, row, 3)).toEqual({ recipe: 'box 3' });
		for (const write of [() => null, () => [1], () => ({}), () => 'x', () => { throw new Error('no'); }])
			expect(propPatch({ data: {} }, { ...row, write }, 1)).toBeNull();
	});
	test('a throwing controlsFor, malformed rows and too many rows never break the panel', () => {
		const boom = { ...spec, paramsFor: () => { throw new Error('bad module'); } };
		expect(propertyRows({ id: 'n', type: 'x', data: { recipe: 'box 1' } }, boom, []).map((r) => r.key)).toEqual(['recipe', 'status']);
		const odd = { ...spec, paramsFor: () => [null, { key: 'a', kind: 'range' }, { kind: 'range', write: () => ({}) }, { key: 'ok', kind: 'toggle', write: () => ({ ok: 1 }), label: 'L'.repeat(200) }] };
		const rows = propertyRows({ id: 'n', type: 'x', data: {} }, odd, []).filter((r) => r.source === 'derived');
		expect(rows.map((r) => r.key)).toEqual(['ok']);
		expect(rows[0].label.length).toBe(80);
		const many = { ...spec, paramsFor: () => Array.from({ length: 200 }, (_, i) => ({ key: 'k' + i, kind: 'number', write: () => ({ a: i }) })) };
		expect(propertyRows({ id: 'n', type: 'x', data: {} }, many, []).filter((r) => r.source === 'derived').length).toBe(MAX_DERIVED);
	});
});

describe('live drag + module bookkeeping', () => {
	let sent;
	beforeEach(() => {
		sent = [];
		recorded.length = 0;
		peers.set({ peer: { id: 'me' }, send: (m) => sent.push(m) });
		moduleNodeGroups.set([{ items: [{ type: 'sculptpart', moduleId: 'sculpt-part' }] }, { items: [{ type: 'otherpart', moduleId: 'other' }] }]);
		flowGraphs.set({
			scene: {
				nodes: [
					{ id: 'n1', type: 'sculptpart', data: { recipe: 'box 1' } },
					{ id: 'n2', type: 'sculptpart', data: { recipe: 'box 4' } },
					{ id: 's1', type: 'script', data: { code: 'a' } },
					{ id: 'o1', type: 'otherpart', data: { note: '' } }
				],
				edges: []
			}
		});
	});
	const data = (id = 'n1') => get(flowGraphs).scene.nodes.find((n) => n.id === id).data;

	test('previewNodeData changes this tab only: nothing sent, nothing recorded', () => {
		previewNodeData('n1', { recipe: 'box 1.5' }, 'scene');
		previewNodeData('n1', { recipe: 'box 2' }, 'scene');
		expect(data().recipe).toBe('box 2');
		expect(sent).toEqual([]);
		expect(recorded).toEqual([]);
	});
	test('setNodeData records one undo step; {history: false} replicates without one', () => {
		const api = sdkFlow({ moduleId: 'sculpt-part', owned: (_k, off) => off }).flow;
		expect(api.setNodeData('n1', { recipe: 'box 3' })).toBe(true);
		expect(recorded).toHaveLength(1);
		expect(recorded[0].items[0]).toMatchObject({ id: 'n1', before: { recipe: 'box 1' }, after: { recipe: 'box 3' } });
		expect(api.setNodeData('n1', { status: 'live: 12 triangles' }, { history: false })).toBe(true);
		expect(recorded).toHaveLength(1);
		expect(sent.filter((m) => m.type === 'nodedata').map((m) => m.data)).toEqual([{ recipe: 'box 3' }, { status: 'live: 12 triangles' }]);
		expect(data()).toMatchObject({ recipe: 'box 3', status: 'live: 12 triangles' });
	});
	test('{history: false} is honoured only on the module\'s own node types', () => {
		const api = sdkFlow({ moduleId: 'sculpt-part', owned: (_k, off) => off }).flow;
		expect(api.setNodeData('s1', { code: 'b' }, { history: false })).toBe(true);
		expect(recorded).toHaveLength(1);
		expect(recorded[0].items[0]).toMatchObject({ id: 's1', before: { code: 'a' }, after: { code: 'b' } });
		expect(api.setNodeData('o1', { note: 'x' }, { history: false })).toBe(true);
		expect(recorded).toHaveLength(2);
		expect(api.setNodeData('n2', { status: 'ok' }, { history: false })).toBe(true);
		expect(recorded).toHaveLength(2);
		expect(data('s1').code).toBe('b');
	});
	test('a drag is keyed by node: switching nodes puts the preview back, a commit on B takes B\'s before', () => {
		const drags = createLiveDrags();
		const previewOn = (id, recipe) => {
			const patch = { recipe };
			drags.begin(id, 'scene', 'step0.a0', patch, data(id));
			previewNodeData(id, patch, 'scene');
		};
		previewOn('n1', 'box 2');
		previewOn('n1', 'box 3');
		expect(data('n1').recipe).toBe('box 3');
		// the panel switches to n2 with no change event: n1 goes back, nothing sent or recorded
		for (const d of drags.release('n2')) previewNodeData(d.id, d.before, d.graphId);
		expect(data('n1').recipe).toBe('box 1');
		previewOn('n2', 'box 5');
		expect(drags.take('n2', 'step0.a0')).toEqual({ recipe: 'box 4' });
		expect(drags.take('n1', 'step0.a0')).toBeUndefined();
		// keyed by node even when both drags are open: n1's before never reaches n2's commit
		previewOn('n1', 'box 2');
		previewOn('n2', 'box 6');
		expect(drags.take('n2', 'step0.a0')).toEqual({ recipe: 'box 5' });
		expect(drags.take('n1', 'step0.a0')).toEqual({ recipe: 'box 1' });
		expect(sent).toEqual([]);
		expect(recorded).toEqual([]);
	});
	test('closing the panel puts every open drag back; the kept node\'s drag stays open', () => {
		const drags = createLiveDrags();
		drags.begin('n1', 'scene', 'a', { recipe: 'box 2' }, data('n1'));
		previewNodeData('n1', { recipe: 'box 2' }, 'scene');
		expect(drags.release('n1')).toEqual([]);
		const back = drags.release();
		expect(back).toEqual([{ id: 'n1', graphId: 'scene', before: { recipe: 'box 1' } }]);
		for (const d of back) previewNodeData(d.id, d.before, d.graphId);
		expect(data('n1').recipe).toBe('box 1');
		expect(drags.release()).toEqual([]);
	});
	test('2.1.1: a preview never leaves the tab: snapshots carry the value from before; a commit or put-back ends it', () => {
		const api = sdkFlow({ moduleId: 'sculpt-part', owned: (_k, off) => off }).flow;
		updateFlowNodeData('n2', { recipe: 'box 4' }, 'scene'); // any earlier test's open preview of n2 ends
		previewNodeData('n2', { recipe: 'box 4.5' }, 'scene');
		previewNodeData('n2', { recipe: 'box 5' }, 'scene');
		expect(isNodePreviewing('n2')).toBe(true);
		expect(api.previewing('n2')).toBe(true);
		const node = get(flowGraphs).scene.nodes.find((n) => n.id === 'n2');
		expect(node.data.recipe).toBe('box 5');
		expect(withoutPreview('scene', node).data.recipe).toBe('box 4');
		// the drag end commits: the preview is over, the snapshot is the committed value
		api.setNodeData('n2', { recipe: 'box 5' });
		expect(api.previewing('n2')).toBe(false);
		expect(withoutPreview('scene', get(flowGraphs).scene.nodes.find((n) => n.id === 'n2')).data.recipe).toBe('box 5');
		// a drag put back to its value from before ends the preview too
		previewNodeData('n2', { recipe: 'box 6' }, 'scene');
		expect(api.previewing('n2')).toBe(true);
		previewNodeData('n2', { recipe: 'box 5' }, 'scene');
		expect(api.previewing('n2')).toBe(false);
		// a peer's edit of the key ends it as well
		previewNodeData('n2', { recipe: 'box 7' }, 'scene');
		updateFlowNodeData('n2', { recipe: 'box 8' }, 'scene');
		expect(api.previewing('n2')).toBe(false);
	});
});
