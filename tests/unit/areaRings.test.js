import { describe, it, expect } from 'vitest';
import { areaRingsOf, areaRingSegments } from '../../src/lib/areaRings.js';

const U = 'obj-1';
const V = 'obj-2';

describe('areaRingsOf', () => {
	it('a Proximity in the object\'s own flow with nothing in `a` is a ring of that object', () => {
		const graphs = { scene: { nodes: [], edges: [] }, [U]: { nodes: [{ id: 'p', type: 'proximity', data: { to: 'player', radius: 2.1 } }], edges: [] } };
		expect(areaRingsOf(U, graphs)).toEqual([{ radius: 2.1, kind: 'near', node: 'p', graph: U }]);
		expect(areaRingsOf(V, graphs)).toEqual([]);
	});

	it('an On Enter Area is kind area and defaults to 3 m', () => {
		const graphs = { [U]: { nodes: [{ id: 'a', type: 'onarea', data: {} }], edges: [] } };
		expect(areaRingsOf(U, graphs)).toEqual([{ radius: 3, kind: 'area', node: 'a', graph: U }]);
	});

	it('the set_dialogue walk-up shape (selector -> proximity.a -> dialogue.trigger) is a talk ring', () => {
		const graphs = {
			[U]: {
				nodes: [
					{ id: 's', type: 'objectselector', data: { selected: U } },
					{ id: 'p', type: 'proximity', data: { to: 'player', radius: 1.3 } },
					{ id: 'd', type: 'dialogue', data: {} }
				],
				edges: [
					{ source: 's', target: 'p', targetHandle: 'a' },
					{ source: 'p', target: 'd', targetHandle: 'trigger' }
				]
			}
		};
		expect(areaRingsOf(U, graphs)).toEqual([{ radius: 1.3, kind: 'talk', node: 'p', graph: U }]);
	});

	it('a selector into `a` names the centre, in any graph; the owner then has no ring', () => {
		const nodes = [
			{ id: 's', type: 'objectselector', data: { selected: V } },
			{ id: 'a', type: 'onarea', data: { radius: 4 } }
		];
		const edges = [{ source: 's', target: 'a', targetHandle: 'a' }];
		expect(areaRingsOf(V, { scene: { nodes, edges } })).toEqual([{ radius: 4, kind: 'area', node: 'a', graph: 'scene' }]);
		expect(areaRingsOf(V, { [U]: { nodes, edges } })).toHaveLength(1);
		expect(areaRingsOf(U, { [U]: { nodes, edges } })).toEqual([]);
	});

	it('the scene flow has no owner, and a node wired into a selector does not measure from the owner', () => {
		expect(areaRingsOf('scene', { scene: { nodes: [{ id: 'p', type: 'proximity', data: {} }], edges: [] } })).toEqual([]);
		const graphs = {
			[U]: {
				nodes: [
					{ id: 'p', type: 'proximity', data: {} },
					{ id: 's', type: 'objectselector', data: { selected: V } }
				],
				edges: [{ source: 'p', target: 's' }]
			}
		};
		expect(areaRingsOf(U, graphs)).toEqual([]);
	});

	it('skips other node types and a radius that is not a positive number', () => {
		const graphs = {
			[U]: {
				nodes: [
					{ id: 'x', type: 'distance', data: { radius: 2 } },
					{ id: 'p', type: 'proximity', data: { radius: 0 } },
					{ id: 'q', type: 'onarea', data: { radius: 'wide' } }
				],
				edges: []
			}
		};
		expect(areaRingsOf(U, graphs)).toEqual([]);
		expect(areaRingsOf(U, /** @type {any} */ (null))).toEqual([]);
	});
});

describe('areaRingSegments', () => {
	it('three closed circles of the radius around the centre', () => {
		/** @type {number[]} */ const pos = [];
		/** @type {number[]} */ const col = [];
		areaRingSegments([1, 2, 3], 2, [1, 0.5, 0], pos, col, 8);
		expect(pos.length).toBe(3 * 8 * 2 * 3);
		expect(col.length).toBe(pos.length);
		for (let i = 0; i < pos.length; i += 3) expect(Math.hypot(pos[i] - 1, pos[i + 1] - 2, pos[i + 2] - 3)).toBeCloseTo(2, 6);
		// the floor circle stays at the centre's height and is the bright one
		for (let i = 0; i < 8 * 2 * 3; i += 3) expect(pos[i + 1]).toBe(2);
		expect(col.slice(0, 3)).toEqual([1, 0.5, 0]);
		expect(col[8 * 2 * 3]).toBeCloseTo(0.4, 6);
	});
});
