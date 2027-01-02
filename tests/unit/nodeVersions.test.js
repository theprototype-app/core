// @ts-nocheck — plain JSON nodes
// 2.0 per-node versions (nodes/nodeVersions.js): the runner, the rules, and ONE CASE PER SHIPPED STEP.
// A new step on a core definition adds its case to CASES below, or the "a case per step" test is red.
import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
	CORE_NODE_VERSIONS,
	nodeVersion,
	definitionVersion,
	nodeIsNewer,
	upgradeNode,
	upgradeNodeList,
	upgradeGraphNodes,
	upgradePayloadNodes
} from '../../src/lib/nodes/nodeVersions.js';
import { upgradePayload, UPGRADE_STEPS } from '../../src/lib/format/upgrades.js';
import { coreRegistryErrors, nodeDef, stampNodeVersions } from '../../src/lib/nodes/index.js';
import { upgradeChainErrors, registryErrors } from '../../src/lib/nodes/registry.js';
import { impactStrengthFor } from '../../src/lib/impactSpeed.js';
import { switcherRadioIndex, switcherItems } from '../../src/lib/variadicNodes.js';
import { pickOf } from '../../src/lib/selectorPick.js';

const node = (type, data, extra = {}) => ({ id: 'n1', type, position: { x: 0, y: 0 }, data, ...extra });
const json = (x) => JSON.stringify(x);

// a made-up definition three versions on: v1 `size` -> v2 `width` -> v3 `width` in metres + `unit`
const FAKE = {
	v: 3,
	upgrade: {
		1: (n) => ({ ...n, data: { ...n.data, width: n.data.width ?? n.data.size ?? 1 } }),
		2: (n) => ({ ...n, data: { ...n.data, width: n.data.width / 100, unit: 'm' } })
	}
};

describe('the runner', () => {
	test('a node without v is version 1 and runs every step, in order', () => {
		const old = node('fake', { size: 250, keep: 'me' });
		const out = upgradeNode(old, FAKE);
		expect(out).toEqual(node('fake', { size: 250, keep: 'me', width: 2.5, unit: 'm' }, { v: 3 }));
		expect(old).toEqual(node('fake', { size: 250, keep: 'me' })); // the input is not mutated
	});
	test('a node at v2 runs only the last step', () => {
		expect(upgradeNode(node('fake', { width: 300 }, { v: 2 }), FAKE).data).toEqual({ width: 3, unit: 'm' });
	});
	test('a current node, a node of no definition and a definition without v come back as the same object', () => {
		const current = node('fake', { width: 1 }, { v: 3 });
		expect(upgradeNode(current, FAKE)).toBe(current);
		const plain = node('other', {});
		expect(upgradeNode(plain, null)).toBe(plain);
		expect(upgradeNode(plain, {})).toBe(plain);
	});
	test('a node made with a newer version is left untouched, and says so', () => {
		const newer = node('fake', { width: 1, later: true }, { v: 7 });
		expect(upgradeNode(newer, FAKE)).toBe(newer);
		expect(nodeIsNewer(newer, FAKE)).toBe(true);
		expect(nodeIsNewer(node('fake', {}, { v: 3 }), FAKE)).toBe(false);
		expect(nodeIsNewer(newer, null)).toBe(false);
	});
	test('upgrading twice equals upgrading once, byte for byte', () => {
		const once = upgradeNode(node('fake', { size: 100 }), FAKE);
		expect(upgradeNode(once, FAKE)).toBe(once);
		expect(json(upgradeNode(JSON.parse(json(once)), FAKE))).toBe(json(once));
	});
	test('a step that changes nothing still moves the version on', () => {
		const def = { v: 2, upgrade: { 1: (n) => n } };
		expect(upgradeNode(node('x', { a: 1 }), def)).toEqual(node('x', { a: 1 }, { v: 2 }));
	});
	test('a hole in the chain, a throw or a step that returns another node stops there, data kept', () => {
		expect(upgradeNode(node('x', { a: 1 }), { v: 3, upgrade: { 1: (n) => ({ ...n, data: { ...n.data, b: 2 } }) } })).toEqual(node('x', { a: 1, b: 2 }, { v: 2 }));
		const thrower = { v: 2, upgrade: { 1: () => { throw new Error('no'); } } };
		const n = node('x', { a: 1 });
		expect(upgradeNode(n, thrower)).toBe(n);
		expect(upgradeNode(n, { v: 2, upgrade: { 1: () => null } })).toBe(n);
		expect(upgradeNode(n, { v: 2, upgrade: { 1: (m) => ({ ...m, id: 'other' }) } })).toBe(n);
		expect(upgradeNode(n, { v: 2, upgrade: { 1: (m) => ({ ...m, type: 'other' }) } })).toBe(n);
	});
	test('an unreadable v counts as 1', () => {
		for (const v of [0, -1, 1.5, '2', null, 2e6]) expect(nodeVersion({ v })).toBe(1);
		expect(nodeVersion({ v: 4 })).toBe(4);
		expect(definitionVersion({})).toBe(1);
		expect(definitionVersion({ v: 5 })).toBe(5);
	});
	test('lists and graph maps come back as the same object when nothing changed', () => {
		const of = (n) => (n.type === 'fake' ? FAKE : null);
		const same = [node('other', {}), node('fake', { width: 1 }, { v: 3 })];
		expect(upgradeNodeList(same, of)).toBe(same);
		const graphs = { scene: { nodes: same, edges: [] }, obj: { nodes: [node('fake', { size: 100 })], edges: [{ id: 'e' }] } };
		const out = upgradeGraphNodes(graphs, of);
		expect(out).not.toBe(graphs);
		expect(out.scene).toBe(graphs.scene);
		expect(out.obj.edges).toBe(graphs.obj.edges);
		expect(out.obj.nodes[0].v).toBe(3);
		expect(upgradeGraphNodes(out, of)).toBe(out);
		expect(upgradeNodeList(undefined, of)).toBe(undefined);
		expect(upgradeGraphNodes(null, of)).toBe(null);
	});
});

describe('the scene step (U07-node-versions)', () => {
	const old = () => ({
		format: 1,
		formatMinor: 2,
		objects: [],
		nodes: [node('onimpact', { pulse: 0.3 })],
		graphs: {
			scene: { nodes: [node('onimpact', { pulse: 0.3 }), { id: 'n2', type: 'nosuchtype', data: { odd: [1] } }], edges: [] },
			'obj-1': { nodes: [{ id: 'n3', type: 'objectselector', data: { selected: 'abc' } }], edges: [] }
		}
	});
	test('it is in the registry, by shape (each node says its own version)', () => {
		const step = UPGRADE_STEPS.find((s) => s.id === 'U07-node-versions');
		expect(step?.minor).toBe('shape');
		expect(step?.when).toBeUndefined();
	});
	test('an old file: every graph and the top-level twin are upgraded and stamped; unknown types untouched', () => {
		const input = old();
		const before = json(input);
		const out = upgradePayload(input);
		expect(json(input)).toBe(before);
		expect(out.graphs.scene.nodes[0]).toEqual(node('onimpact', { pulse: 0.3, direction: 'down' }, { v: 2 }));
		expect(out.nodes[0]).toEqual(out.graphs.scene.nodes[0]);
		expect(out.graphs.scene.nodes[1]).toBe(input.graphs.scene.nodes[1]);
		expect(out.graphs['obj-1'].nodes[0]).toEqual({ id: 'n3', type: 'objectselector', data: { selected: 'abc', pick: 'object' }, v: 2 });
	});
	test('load, save, reload: byte-stable', () => {
		const first = upgradePayload(old());
		const saved = JSON.parse(json(first));
		expect(upgradePayload(saved)).toBe(saved);
		// the save stamp leaves an upgraded node alone and gives a fresh node its definition's version
		const fresh = { scene: { nodes: [...saved.graphs.scene.nodes, { id: 'n9', type: 'proximity', data: { radius: 3, to: 'player' } }] } };
		stampNodeVersions(fresh);
		expect(fresh.scene.nodes[0].v).toBe(2);
		expect(fresh.scene.nodes[1].v).toBeUndefined();
		expect(fresh.scene.nodes[2].v).toBe(2);
		expect(upgradePayloadNodes({ objects: [], graphs: fresh }).graphs).toBe(fresh);
	});
	test('a custom node answers to its own definition: a newer instance is untouched, an older one has no steps to run', () => {
		const p = { objects: [], nodeDefs: [{ id: 'def-1', v: 2, code: '' }], graphs: { scene: { nodes: [node('customnode', { defId: 'def-1' }), node('customnode', { defId: 'def-1' }, { v: 3 })], edges: [] } } };
		expect(upgradePayloadNodes(p)).toBe(p);
	});
});

// ONE CASE PER SHIPPED STEP: `type@from` -> rows of [what, data before, data after]
const CASES = {
	'onimpact@1': [
		['no direction: landings only, as it fired before the key', { pulse: 0.3 }, { pulse: 0.3, direction: 'down' }],
		['a direction is kept', { direction: 'any' }, { direction: 'any' }]
	],
	'onenter@1': [
		['no who: objects and the player', { pulse: 0.3 }, { pulse: 0.3, who: 'any' }],
		['a who is kept', { who: 'player' }, { who: 'player' }]
	],
	'onexit@1': [
		['no who: objects and the player', {}, { who: 'any' }],
		['a who is kept', { who: 'objects' }, { who: 'objects' }]
	],
	'objectselector@1': [
		['no pick: the one selected object', { selected: 'u-1' }, { selected: 'u-1', pick: 'object' }],
		['a pick is kept', { pick: 'tag', match: 'coin' }, { pick: 'tag', match: 'coin' }]
	],
	'proximity@1': [
		['no to: the object wired into b', { radius: 3 }, { radius: 3, to: 'object' }],
		['a to is kept', { radius: 3, to: 'player' }, { radius: 3, to: 'player' }]
	],
	'switcher@1': [
		['shape only: pyramid is item 1 of the two old items', { shape: 'pyramid' }, { shape: 'pyramid', items: ['cube', 'pyramid'], index: 1 }],
		['shape cube', { shape: 'cube' }, { shape: 'cube', items: ['cube', 'pyramid'], index: 0 }],
		['nothing at all: the cube', {}, { items: ['cube', 'pyramid'], index: 0 }],
		['items without index: the shape picks among them', { items: ['a', 'pyramid', 'c'], shape: 'pyramid' }, { items: ['a', 'pyramid', 'c'], shape: 'pyramid', index: 1 }],
		['items and index are kept', { items: ['a', 'b'], index: 1, shape: 'cube' }, { items: ['a', 'b'], index: 1, shape: 'cube' }]
	]
};

describe('the core steps', () => {
	test('the definitions carry the chains, and the registry is whole', () => {
		expect(coreRegistryErrors()).toEqual([]);
		for (const [type, chain] of Object.entries(CORE_NODE_VERSIONS)) {
			expect(nodeDef(type).v).toBe(chain.v);
			expect(nodeDef(type).upgrade).toBe(chain.upgrade);
		}
	});
	test('a case per step: every shipped step has rows in CASES, and CASES names no step that is not there', () => {
		const shipped = Object.entries(CORE_NODE_VERSIONS).flatMap(([type, chain]) => Object.keys(chain.upgrade).map((from) => `${type}@${from}`));
		expect(Object.keys(CASES).sort()).toEqual(shipped.sort());
	});
	for (const [key, rows] of Object.entries(CASES)) {
		const [type, from] = key.split('@');
		for (const [what, before, after] of rows)
			test(`${type} ${from} -> ${Number(from) + 1}: ${what}`, () => {
				const input = node(type, before, Number(from) > 1 ? { v: Number(from) } : {});
				const frozen = json(input);
				const out = CORE_NODE_VERSIONS[type].upgrade[from](input);
				expect(json(input)).toBe(frozen);
				expect(out.data).toEqual(after);
				expect(out.id).toBe(input.id);
				if (json(before) === json(after)) expect(out).toBe(input);
			});
	}
	// "same value out": what the runtime read from the old data equals what it reads from the new
	test('onimpact: an old node fires on what it fired on (the downward channel)', () => {
		const up = upgradeNode(node('onimpact', {}), CORE_NODE_VERSIONS.onimpact);
		expect(impactStrengthFor(up.data.direction, 2, 5)).toBe(2);
		expect(impactStrengthFor(up.data.direction, null, 5)).toBe(null);
	});
	test('objectselector: an old node still picks its one object', () => {
		expect(pickOf(upgradeNode(node('objectselector', { selected: 'u' }), CORE_NODE_VERSIONS.objectselector).data)).toBe('object');
	});
	test('switcher: the selected item is the one the old shape named, over a grid of old data', () => {
		// what 1.99 read: items default to cube / pyramid, the index falls back to the shape's place
		const oldRead = (d) => {
			const items = Array.isArray(d.items) && d.items.length ? d.items.map(String) : ['cube', 'pyramid'];
			const raw = d.index ?? Math.max(items.indexOf(d.shape ?? 'cube'), 0);
			const n = Math.round(Number(raw));
			return items[Math.min(Math.max(Number.isFinite(n) ? n : 0, 0), items.length - 1)];
		};
		for (const items of [undefined, [], ['cube', 'pyramid'], ['pyramid', 'cube'], ['a', 'b', 'c']])
			for (const shape of [undefined, 'cube', 'pyramid', 'ball'])
				for (const index of [undefined, 0, 1, 2, 9]) {
					const d = { ...(items ? { items } : {}), ...(shape ? { shape } : {}), ...(index !== undefined ? { index } : {}) };
					const up = upgradeNode(node('switcher', d), CORE_NODE_VERSIONS.switcher).data;
					expect(switcherItems(up)[switcherRadioIndex(up)], json(d)).toBe(oldRead(d));
				}
	});
});

describe('the build check', () => {
	test('v above 1 needs a step for every lower version', () => {
		expect(upgradeChainErrors({})).toEqual([]);
		expect(upgradeChainErrors({ v: 1 })).toEqual([]);
		expect(upgradeChainErrors(FAKE)).toEqual([]);
		expect(upgradeChainErrors({ v: 3, upgrade: { 2: (n) => n } })).toEqual(['v is 3 and upgrade has no step from version 1']);
		expect(upgradeChainErrors({ v: 2 })).toEqual(['v is 2 and upgrade has no step from version 1']);
	});
	test('a step at or above v, a step that is not a function, an upgrade that is not a map', () => {
		expect(upgradeChainErrors({ v: 2, upgrade: { 1: (n) => n, 2: (n) => n } })).toEqual(['upgrade step "2" is not a version below v (2)']);
		expect(upgradeChainErrors({ upgrade: { 1: (n) => n } })).toEqual(['upgrade step "1" is not a version below v (1)']);
		expect(upgradeChainErrors({ v: 2, upgrade: { 1: 'x' } })).toEqual(['v is 2 and upgrade has no step from version 1', 'upgrade step "1" is not a function']);
		expect(upgradeChainErrors({ v: 2, upgrade: [] })).toEqual(['upgrade must be a map of version -> function']);
	});
	test('the registry check reports a broken chain and a `legacy` param', () => {
		const def = { type: 'x', label: 'X', defaults: {}, sockets: { out: 'effect' }, card: 'AnimationNode', v: 2, params: [{ key: 'k', kind: 'toggle', legacy: true }] };
		const errors = registryErrors([{ group: 'G', nodes: [def] }]);
		expect(errors.some((e) => e.includes('no step from version 1'))).toBe(true);
		expect(errors.some((e) => e.includes('param k has "legacy"'))).toBe(true);
	});
	test('the leaf imports nothing', () => {
		expect(readFileSync(new URL('../../src/lib/nodes/nodeVersions.js', import.meta.url), 'utf8')).not.toMatch(/^import /m);
	});
});
