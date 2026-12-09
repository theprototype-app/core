// @ts-nocheck
// FORM-23: versions for the two node sources outside core (custom definitions, module node types).
import { describe, it, expect, beforeEach } from 'vitest';
import {
	noteNodeVersion, liveDefinitionOf, liveNodeIsNewer, versionChainErrors, cleanDefinitionV, defVersionKey,
	takeLiveRuns, resetNotedVersionsForTest, upgradePayloadNodes, upgradeGraphNodes, CORE_NODE_VERSIONS
} from '../../src/lib/nodes/nodeVersions.js';
import { normalizeNodeDefs } from '../../src/lib/sceneSchema.js';
import { stampNodeVersions } from '../../src/lib/nodes/index.js';
import { nodeRuntime } from '../../src/lib/ai/runtimeCore.js';

const def = (extra = {}) => ({ id: 'a1b2c3d4-0000-4000-8000-000000000001', name: 'Wobble', params: [], code: 'return 1', ...extra });
const rename = { 1: (n) => ({ ...n, data: { ...n.data, speed: n.data.speed ?? n.data.rate ?? 1 } }), 2: (n) => ({ ...n, data: { ...n.data, mode: n.data.mode ?? 'loop' } }) };

beforeEach(() => resetNotedVersionsForTest());

describe('nodeDefs[i].v (custom definitions)', () => {
	it('keeps a whole version above 1, and writes none for 1 / absent / unreadable', () => {
		expect(normalizeNodeDefs([def({ v: 3 })]).defs[0].v).toBe(3);
		for (const v of [undefined, 1, 0, -2, 1.5, '2', 1e7, null]) expect('v' in normalizeNodeDefs([def({ v })]).defs[0]).toBe(false);
	});
	it('a file without v is byte-unchanged', () => {
		const d = def();
		expect(JSON.stringify(normalizeNodeDefs([d]).defs[0])).toBe(JSON.stringify(d));
	});
	it('cleanDefinitionV', () => {
		expect(cleanDefinitionV(2)).toBe(2);
		expect(cleanDefinitionV(1)).toBeUndefined();
	});
	it('an instance saved under a newer definition than the file carries is left untouched at the door', () => {
		const node = { id: 'n1', type: 'customnode', v: 4, data: { defId: def().id, x: 1 } };
		const payload = { nodeDefs: [def({ v: 2 })], graphs: { scene: { nodes: [node], edges: [] } } };
		expect(upgradePayloadNodes(payload)).toBe(payload);
	});
	it('a save stamps an instance with its definition version, never a node that carries one', () => {
		noteNodeVersion(defVersionKey(def().id), { v: 2 });
		const graphs = { scene: { nodes: [{ id: 'a', type: 'customnode', data: { defId: def().id } }, { id: 'b', type: 'customnode', v: 5, data: { defId: def().id } }, { id: 'c', type: 'customnode', data: { defId: 'other' } }] } };
		stampNodeVersions(graphs);
		expect(graphs.scene.nodes.map((n) => n.v)).toEqual([2, 5, undefined]);
	});
});

describe('module node types (v + upgrade)', () => {
	it('the chain rule: v above 1 needs every lower step, and no step at or above v', () => {
		expect(versionChainErrors('t', { v: 3, upgrade: rename })).toEqual([]);
		expect(versionChainErrors('t', {})).toEqual([]);
		expect(versionChainErrors('t', { v: 3, upgrade: { 1: rename[1] } })).toEqual(['t: v 3 needs upgrade[2]']);
		expect(versionChainErrors('t', { v: 2, upgrade: rename })).toEqual(['t: upgrade[2] is not a step below v 2']);
		expect(versionChainErrors('t', { v: 0 }).length).toBe(1);
		expect(versionChainErrors('t', { v: 2, upgrade: 7 }).length).toBe(1);
	});
	it('a noted type upgrades live nodes in order and stamps them', () => {
		noteNodeVersion('mod-wobble', { v: 3, upgrade: rename });
		const graphs = { scene: { nodes: [{ id: 'a', type: 'mod-wobble', data: { rate: 4 } }, { id: 'b', type: 'spin', data: {} }], edges: [] } };
		const out = upgradeGraphNodes(graphs, liveDefinitionOf);
		expect(out.scene.nodes[0]).toEqual({ id: 'a', type: 'mod-wobble', v: 3, data: { rate: 4, speed: 4, mode: 'loop' } });
		expect(out.scene.nodes[1]).toBe(graphs.scene.nodes[1]);
		expect(upgradeGraphNodes(out, liveDefinitionOf)).toBe(out);
	});
	it('a file opened after the module registered passes the door steps', () => {
		noteNodeVersion('mod-wobble', { v: 2, upgrade: { 1: rename[1] } });
		const out = upgradePayloadNodes({ graphs: { scene: { nodes: [{ id: 'a', type: 'mod-wobble', data: { rate: 2 } }], edges: [] } } });
		expect(out.graphs.scene.nodes[0]).toMatchObject({ v: 2, data: { speed: 2 } });
	});
	it('a shipped definition: v from the file, steps from the module', () => {
		noteNodeVersion(defVersionKey(def().id), { v: 2, upgrade: { 1: rename[1] } });
		const payload = { nodeDefs: [def({ v: 2 })], graphs: { scene: { nodes: [{ id: 'n', type: 'customnode', data: { defId: def().id, rate: 9 } }], edges: [] } } };
		expect(upgradePayloadNodes(payload).graphs.scene.nodes[0]).toMatchObject({ v: 2, data: { speed: 9 } });
	});
	it('core types are never overridden, and forgetting works', () => {
		noteNodeVersion('switcher', { v: 9 });
		expect(liveDefinitionOf({ type: 'switcher' })).toBe(CORE_NODE_VERSIONS.switcher);
		noteNodeVersion('mod-x', { v: 2, upgrade: { 1: (n) => n } });
		noteNodeVersion('mod-x', null);
		expect(liveDefinitionOf({ type: 'mod-x' })).toBe(null);
	});
	it('the live run happens once per key per page', () => {
		noteNodeVersion('mod-x', { v: 2, upgrade: { 1: (n) => n } });
		expect(takeLiveRuns(['mod-x', 'unknown'])).toEqual(['mod-x']);
		expect(takeLiveRuns(['mod-x'])).toEqual([]);
	});
});

describe('made with a newer version', () => {
	it('is said for a noted type and for core, and the AI row carries it', () => {
		noteNodeVersion('mod-x', { v: 2, upgrade: { 1: (n) => n } });
		expect(liveNodeIsNewer({ type: 'mod-x', v: 3 })).toBe(true);
		expect(liveNodeIsNewer({ type: 'mod-x', v: 2 })).toBe(false);
		expect(liveNodeIsNewer({ type: 'nope', v: 3 })).toBe(false);
		const w = { triggers: {}, isSource: () => false, isAction: () => false };
		expect(nodeRuntime(w, { id: 'n', type: 'switcher', v: 99, data: {} }).newer).toMatch(/newer version/);
		expect('newer' in nodeRuntime(w, { id: 'n', type: 'switcher', v: 2, data: {} })).toBe(false);
		// a core type with no chain is at version 1; an unknown type is not called newer
		const wk = { ...w, knownType: (/** @type {string} */ t) => t === 'onclick' };
		expect(nodeRuntime(wk, { id: 'n', type: 'onclick', v: 2, data: {} }).newer).toMatch(/newer version/);
		expect('newer' in nodeRuntime(wk, { id: 'n', type: 'onclick', data: {} })).toBe(false);
		expect('newer' in nodeRuntime(wk, { id: 'n', type: 'nope', v: 2, data: {} })).toBe(false);
	});
});
