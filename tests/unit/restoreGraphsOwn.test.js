// @ts-nocheck
// The graph store OWNS its nodes: restoreGraphs keeps a copy of each payload node, never the payload's
// own object. The run-time `__graph` tag (allNodes) is written on the store's node; on an adopted
// object it appeared in the payload the caller still held, so a scene saved, applied and saved again
// gave two payloads that differed only by that tag (seen by e2e node-file-minor3).
// Counterfactual: with `map((n) => withDataType(cleanFlowNode(n)))` the first test is red.
import { describe, test, expect } from 'vitest';
import { get } from 'svelte/store';

const { flowGraphs, restoreGraphs, allNodes, clearGraphs } = await import('../../src/stores/flowStore.js');
const { serializeNode } = await import('../../src/lib/nodesHandler.js');

const payload = () => ({
	scene: { nodes: [{ id: 'a', type: 'spin', position: { x: 1, y: 2 }, data: { type: 'spin', speed: 2 } }], edges: [] },
	'obj-1': { nodes: [{ id: 'b', type: 'spin', position: { x: 0, y: 0 }, data: { type: 'spin' } }], edges: [] }
});

describe('restoreGraphs keeps its own node objects', () => {
	test('walking the graphs tags the store, not the payload that was applied', () => {
		const held = payload();
		const before = JSON.stringify(held);
		restoreGraphs(held);
		const live = allNodes();
		expect(live.map((n) => n.__graph).sort()).toEqual(['obj-1', 'scene']);
		expect(JSON.stringify(held)).toBe(before);
		expect(get(flowGraphs).scene.nodes[0]).not.toBe(held.scene.nodes[0]);
		expect(get(flowGraphs).scene.nodes[0]).toEqual({ ...held.scene.nodes[0], __graph: 'scene' });
		clearGraphs();
	});

	test('a tag that a payload carries is not taken in, and a save never writes one', () => {
		const held = payload();
		held['obj-1'].nodes[0].__graph = 'somewhere-else';
		restoreGraphs(held);
		expect('__graph' in get(flowGraphs)['obj-1'].nodes[0]).toBe(false);
		expect(allNodes().find((n) => n.id === 'b').__graph).toBe('obj-1');
		expect(allNodes().map(serializeNode).some((n) => '__graph' in n)).toBe(false);
		clearGraphs();
	});
});
