// @ts-nocheck — module mocks (the checkJs rule for test fixtures)
// Roadmap 110 row 13 (lane 110-arrange): the two flow paper cuts. (c) create_flow_nodes takes an edges-only call
// that wires nodes already in the graph (one flownodes entry, the ordinary edgecreate); (d) describe_node_types says
// what Toggle Animation's poses hold and points a lid at Rotate To.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';

vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/physics', () => ({ setPhysicsFor: () => {}, physicsShapeChanged: () => {} }));

const { peers } = await import('../../src/stores/appStore');
const history = await import('../../src/lib/history.js');
const flow = await import('../../src/lib/ai/flowTools.js');
const { findNodeSpec } = await import('../../src/lib/nodeCatalog.js');
const { nodeDoc } = await import('../../src/lib/nodeDocs.js');
const { paramsOf } = await import('../../src/lib/ai/nodeTypesCore.js');

let sent = [];
beforeEach(() => {
	sent = [];
	peers.set({ peer: { id: 'me' }, send: (m) => sent.push(m) });
	history.undoStack.set([]);
});

describe('110 row 13c create_flow_nodes edges only', () => {
	it('wires two nodes made in an earlier call, in one undo step', () => {
		const made = flow.createFlowNodesTool({ graph: 'scene', nodes: [{ ref: 'k', type: 'keypress' }, { ref: 'c', type: 'counter' }] });
		expect(made.error).toBeUndefined();
		const [k, c] = made.created.map((n) => n.id);
		sent = [];
		const steps = get(history.undoStack).length;
		const r = flow.createFlowNodesTool({ graph: 'scene', edges: [{ from: k, to: c, toHandle: 'pulse' }] });
		expect(r.error).toBeUndefined();
		expect(r.created).toEqual([]);
		expect(r.edges).toBeTruthy();
		expect(sent.filter((m) => m.type === 'edgecreate' || m.type === 'nodeedges' || /edge/.test(m.type)).length).toBeGreaterThan(0);
		expect(sent.some((m) => m.type === 'nodecreate')).toBe(false);
		expect(get(history.undoStack).length).toBe(steps + 1);
	});
	it('still refuses an empty call, and edges on an object with no flow yet make nothing', () => {
		expect(flow.createFlowNodesTool({ graph: 'scene' }).error).toMatch(/wire lines alone join nodes that exist/);
		expect(flow.createFlowNodesTool({ graph: 'scene', edges: [] }).error).toMatch(/no nodes provided/);
	});
});

describe('110 row 13d Toggle Animation poses', () => {
	it('describe says what a pose holds, in radians, and where a lid goes', () => {
		const poses = paramsOf(findNodeSpec('toggleanim')).find((p) => p.key === 'poses');
		expect(poses.type).toBe('array');
		expect(poses.doc).toMatch(/RADIANS/);
		expect(poses.doc).toMatch(/closed first/);
		expect(poses.doc).toMatch(/rotateto/);
		expect(nodeDoc('toggleanim')).toMatch(/Rotate To with axis x, pivot back/);
	});
});
