// @ts-nocheck
// flow-copy-wire: copyGraphFrom (duplicate with flow, merge import, prefab paste) and the undo of a flow delete
// sent `nodes` with `graphs` only. wireValidate's `nodes` rule wants top-level nodes + edges arrays, so every
// receiver refused them (invalid:nodes). Counterfactual: on v1.93.0 the "validator takes" rows fail.
import { describe, it, expect, beforeEach } from 'vitest';

const { peers } = await import('../../src/stores/appStore');
const { flowGraphs } = await import('../../src/stores/flowStore.js');
const F = await import('../../src/lib/flowGraphs.js');
const H = await import('../../src/lib/history.js');
const { validateWireMessage } = await import('../../src/lib/wireValidate.js');
const N = await import('../../src/lib/nodesHandler.js');

const doc = () => ({
	nodes: [
		{ id: 'a', type: 'number', position: { x: 0, y: 0 }, data: { value: 7 } },
		{ id: 'b', type: 'number', position: { x: 200, y: 0 }, data: { value: 9 } }
	],
	edges: [{ id: 'e-a-b', source: 'a', target: 'b' }]
});
const graphs = () => {
	let all;
	flowGraphs.subscribe((v) => (all = v))();
	return all;
};
let sent;
beforeEach(() => {
	sent = [];
	flowGraphs.set({ scene: { nodes: [], edges: [] } });
	peers.set({ send: (m) => sent.push(m), connections: {}, peer: { id: 'me' } });
});
const nodesMsgs = (uuid) => sent.filter((m) => m.type === 'nodes' && m.graphs?.[uuid]);

describe('flow copy / undo on the wire', () => {
	it('copyGraphFrom sends a nodes message the validator takes', () => {
		expect(F.copyGraphFrom(doc(), 'obj-copy')).toBe(true);
		const msgs = nodesMsgs('obj-copy');
		expect(msgs.length).toBe(1);
		expect(validateWireMessage(msgs[0])).toBe(true);
		expect(msgs[0].graphs['obj-copy'].nodes.length).toBe(2);
		expect(msgs[0].graphs['obj-copy'].edges.length).toBe(1);
	});

	it('the receiver installs the copy from that message (the top-level arrays change nothing)', () => {
		F.copyGraphFrom(doc(), 'obj-copy');
		const msg = nodesMsgs('obj-copy')[0];
		const mine = graphs()['obj-copy'];
		flowGraphs.set({ scene: { nodes: [{ id: 's1', type: 'number', position: { x: 0, y: 0 }, data: {} }], edges: [] } });
		F.applyGraphCreate('obj-copy');
		N.applyNodesSnapshot(msg.nodes, msg.edges, msg.graphs, msg.replaceGraphs, 'peer-a');
		const got = graphs();
		expect(got['obj-copy'].nodes.map((n) => n.id).sort()).toEqual(mine.nodes.map((n) => n.id).sort());
		expect(got['obj-copy'].edges.map((e) => e.id)).toEqual(mine.edges.map((e) => e.id));
		expect(got.scene.nodes.map((n) => n.id)).toEqual(['s1']); // the empty arrays did not touch the scene graph
	});

	it('undo of a flow delete sends a nodes message the validator takes, with the whole flow', () => {
		flowGraphs.set({ scene: { nodes: [], edges: [] }, 'obj-1': doc() });
		F.deleteObjectGraph('obj-1');
		expect(graphs()['obj-1']).toBeUndefined();
		sent.length = 0;
		H.undo();
		expect(graphs()['obj-1'].nodes.length).toBe(2);
		const msgs = nodesMsgs('obj-1');
		expect(msgs.length).toBe(1);
		expect(validateWireMessage(msgs[0])).toBe(true);
		expect(msgs[0].graphs['obj-1'].nodes.map((n) => n.data.value).sort()).toEqual([7, 9]);
		expect(msgs[0].graphs['obj-1'].edges.map((e) => e.id)).toEqual(['e-a-b']);
	});

	it('the receiver of the undo gets the flow back after its graphdelete + graphcreate', () => {
		flowGraphs.set({ scene: { nodes: [], edges: [] }, 'obj-1': doc() });
		F.deleteObjectGraph('obj-1');
		sent.length = 0;
		H.undo();
		const msg = nodesMsgs('obj-1')[0];
		flowGraphs.set({ scene: { nodes: [], edges: [] }, 'obj-1': doc() });
		F.applyGraphDelete('obj-1');
		F.applyGraphCreate('obj-1');
		N.applyNodesSnapshot(msg.nodes, msg.edges, msg.graphs, msg.replaceGraphs, 'peer-a');
		expect(graphs()['obj-1'].nodes.map((n) => n.id).sort()).toEqual(['a', 'b']);
	});
});
