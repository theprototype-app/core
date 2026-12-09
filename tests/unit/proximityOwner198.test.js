// T98-2: Proximity with nothing wired into `a` measures from the graph's own object, and the run inspection does not
// call a value node an event node with no source.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import logic from '../../src/lib/nodes/families/logic.js';
import { explainNode } from '../../src/lib/ai/runtimeCore.js';

const proximity = /** @type {any} */ (logic.nodes.find((/** @type {any} */ n) => n.type === 'proximity'));
const where = { owner: new THREE.Vector3(0, 0, 0), far: new THREE.Vector3(10, 0, 0), near: new THREE.Vector3(1, 0, 0) };

/** @param {any} d @param {Record<string, any>} wired @param {string | null} owner */
const run = (d, wired, owner) => {
	const rt = {
		implicitOwnerOf: () => owner,
		pointOf: (/** @type {any} */ v) => where[/** @type {keyof typeof where} */ (v)] ?? null,
		num: Number,
		gameFeelActive: () => true,
		localPlayerBody: () => ({ eye: new THREE.Vector3(1, 1.6, 0), feetY: 0 }),
		bodyDistance: (/** @type {any} */ p, /** @type {any} */ eye) => Math.hypot(p.x - eye.x, p.z - eye.z)
	};
	const input = (/** @type {string} */ name, /** @type {any} */ fallback) => wired[name] ?? fallback;
	return proximity.eval({ id: 'p' }, { input, d: { radius: 3, ...d }, ctx: {} }, rt);
};

describe('proximity with an unwired a', () => {
	it('to: player measures from the graph owner', () => {
		expect(run({ to: 'player' }, {}, 'owner')).toBe(true);
		expect(run({ to: 'player' }, {}, 'far')).toBe(false);
	});
	it('to: object measures from the graph owner', () => {
		expect(run({}, { b: 'near' }, 'owner')).toBe(true);
	});
	it('a wired a wins over the owner', () => {
		expect(run({ to: 'player' }, { a: 'far' }, 'owner')).toBe(false);
	});
	it('the scene graph has no owner: false', () => {
		expect(run({ to: 'player' }, {}, null)).toBe(false);
	});
});

describe('explainNode on a value node with inputs and no source', () => {
	/** @param {string} type @param {{name: string, type: string}[]} inputs */
	const why = (type, inputs) =>
		explainNode(
			{
				nodes: [{ id: 's', type: 'objectselector', data: {} }, { id: 'n', type, data: {} }],
				edges: [{ source: 's', target: 'n', targetHandle: inputs[0].name }],
				triggers: {}, now: 0, objects: {}, hudElements: [], hudScreens: [], play: {}, envLit: true, behaviours: [],
				isSource: () => false, isAction: () => false, inputsOf: (/** @type {string} */ t) => (t === type ? inputs : [])
			},
			'n'
		).why.join(' ');
	it('says it is a value node', () => {
		expect(why('proximity', [{ name: 'b', type: 'object' }])).toMatch(/is a value node/);
	});
	it('still names the missing source for a node with an event input', () => {
		expect(why('counter', [{ name: 'in', type: 'event' }])).toMatch(/No event source upstream/);
	});
});
