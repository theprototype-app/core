// 102b-papercuts (scout row 18): an effect that reaches no object is no longer silently inert
import { describe, it, expect } from 'vitest';
import { validateScene } from '../../src/lib/ai/runtimeCore.js';
import { publishLiveStates, nodeLiveStates, liveStateGraph, clearLiveStates, INERT_LINE } from '../../src/lib/nodeLiveState.js';
import { get } from 'svelte/store';

const EFFECTS = new Set(['spin', 'setcolor', 'script']);
const world = (/** @type {any} */ w) => ({
	nodes: [],
	edges: [],
	objects: { box: { name: 'Box' } },
	envLit: true,
	isSource: () => false,
	isAction: () => false,
	inputsOf: () => [],
	isObjectEffect: (/** @type {string} */ t) => EFFECTS.has(t),
	...w
});
const codes = (/** @type {any} */ r) => r.issues.map((/** @type {any} */ i) => i.code);

describe('validate_scene: effect-no-object', () => {
	it('a scene-graph Spin with no selector is flagged (warning)', () => {
		const r = validateScene(world({ nodes: [{ id: 's', type: 'spin', data: {} }] }));
		expect(codes(r)).toContain('effect-no-object');
		expect(r.issues.find((/** @type {any} */ i) => i.code === 'effect-no-object').level).toBe('warning');
	});
	it('a selector with no object picked still acts on nothing', () => {
		const r = validateScene(world({ nodes: [{ id: 's', type: 'spin' }, { id: 'o', type: 'objectselector', data: { selected: '' } }], edges: [{ source: 's', target: 'o' }] }));
		expect(codes(r)).toContain('effect-no-object');
	});
	it('wired to a picked object, in an object graph, or with its own target: fine', () => {
		expect(codes(validateScene(world({ nodes: [{ id: 's', type: 'spin' }, { id: 'o', type: 'objectselector', data: { selected: 'box' } }], edges: [{ source: 's', target: 'o' }] })))).not.toContain('effect-no-object');
		expect(codes(validateScene(world({ nodes: [{ id: 's', type: 'spin', __graph: 'box' }] })))).not.toContain('effect-no-object');
		expect(codes(validateScene(world({ nodes: [{ id: 's', type: 'setcolor', data: { target: 'box' } }] })))).not.toContain('effect-no-object');
	});
	it('wired to a tag / group / name selector: fine (102-int-3 seam: 102b-flows)', () => {
		for (const data of [{ pick: 'tag', match: 'coin', selected: '-None-' }, { pick: 'group', match: 'g1' }, { pick: 'name', match: 'Coin*' }]) {
			const r = validateScene(world({ nodes: [{ id: 's', type: 'spin' }, { id: 'o', type: 'objectselector', data }], edges: [{ source: 's', target: 'o' }], selectorSet: () => ['box'] }));
			expect(codes(r)).not.toContain('effect-no-object');
		}
	});
	it('a Script with outputs is a value, not an effect', () => {
		expect(codes(validateScene(world({ nodes: [{ id: 's', type: 'script', data: { outputs: [{ name: 'n', type: 'number' }] } }] })))).not.toContain('effect-no-object');
	});
	it('a library instance wired onward is a value, not an effect (its outputs are its module\'s)', () => {
		const tally = { id: 't', type: 'script', data: { use: 'std/tally@1.0.0', hash: 'h' } };
		const wired = validateScene(world({ nodes: [tally, { id: 'a', type: 'announce', data: {} }], edges: [{ source: 't', target: 'a', sourceHandle: 'count', targetHandle: 'value' }], isObjectEffect: (/** @type {string} */ t) => t === 'script' }));
		expect(codes(wired)).not.toContain('effect-no-object');
		// wired to nothing it still says so: nothing reads it
		expect(codes(validateScene(world({ nodes: [tally], isObjectEffect: (/** @type {string} */ t) => t === 'script' })))).toContain('effect-no-object');
	});
	it('a library instance wired onward is a value, not an effect (std/compare into a HUD node)', () => {
		const nodes = [{ id: 'c', type: 'script', data: { use: 'std/compare@1.0.0', params: { op: 'gte' } } }, { id: 'h', type: 'hudvisible' }];
		expect(codes(validateScene(world({ nodes, edges: [{ source: 'c', sourceHandle: 'out', target: 'h', targetHandle: 'visible' }] })))).not.toContain('effect-no-object');
	});
	it('the World probe for a code node value (the card rule) wins over the outputs list', () => {
		const nodes = [{ id: 'c', type: 'script', data: { use: 'std/compare@1.0.0' } }];
		expect(codes(validateScene(world({ nodes, isScriptValue: () => true })))).not.toContain('effect-no-object');
		expect(codes(validateScene(world({ nodes, isScriptValue: () => false })))).toContain('effect-no-object');
	});
	it('a library instance wired nowhere, or a plain Script with no outputs, still acts on nothing', () => {
		expect(codes(validateScene(world({ nodes: [{ id: 'c', type: 'script', data: { use: 'std/compare@1.0.0' } }] })))).toContain('effect-no-object');
		const nodes = [{ id: 's', type: 'script', data: {} }, { id: 'h', type: 'hudvisible' }];
		expect(codes(validateScene(world({ nodes, edges: [{ source: 's', target: 'h' }] })))).toContain('effect-no-object');
	});
	it('a World without the probe (an older caller) is unchanged', () => {
		const w = world({ nodes: [{ id: 's', type: 'spin' }] });
		delete w.isObjectEffect;
		expect(codes(validateScene(w))).not.toContain('effect-no-object');
	});
});

describe('the card line', () => {
	it('an inert effect shows INERT_LINE ahead of its own reader', () => {
		liveStateGraph.set('scene');
		clearLiveStates();
		publishLiveStates({
			nodes: [{ id: 'a', type: 'counter' }, { id: 'b', type: 'spin' }],
			now: 1000,
			time: 1,
			motionTime: 1,
			motionRests: false,
			capturing: null,
			value: () => 2,
			pulseAt: () => null,
			inert: (/** @type {any} */ n) => n.id === 'b'
		});
		expect(get(nodeLiveStates)).toEqual({ a: 'count 2', b: INERT_LINE });
		expect(INERT_LINE.length).toBeLessThanOrEqual(40); // the card clips at 40
		liveStateGraph.set(null);
	});
});
