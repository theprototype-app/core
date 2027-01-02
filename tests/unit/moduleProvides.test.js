// @ts-nocheck
// NODE-15 (2.0): a module's nodes come from its manifest (`provides.nodes`), through ONE
// registerNode. Proven here: what is read and what is skipped, the row checks, the adapters
// to the runtime tables (value and effect), and that unloading drops exactly the module's rows.
import { describe, test, expect, vi, afterEach } from 'vitest';
import { get } from 'svelte/store';
import { readProvides, registerNode, nodeRowProblem, moduleSdkProblem, PROVIDES_KEYS, REMOVED_NODE_CALLS } from '../../src/lib/sdk/nodes.js';
import { moduleNodeGroups, moduleEffects } from '../../src/lib/sdk/registries.js';
import { disposeRegistrations, registrationCount } from '../../src/lib/sdk/lifecycle.js';
import { isModuleValueNode, evalModuleValueNode, moduleInputHandles, moduleValueTypes } from '../../src/lib/moduleNodeIO.js';

const valueRow = (type = 'pv-double') => ({
	type,
	group: 'Provides test',
	label: 'Double',
	def: {
		doc: 'Twice the input.',
		inputs: { amount: { id: 'in', type: 'number', value: 3 } },
		outputs: { out: { id: 'out', type: 'number' } },
		params: { gain: 2 },
		controls: [{ key: 'gain', kind: 'range', min: 0, max: 4, step: 1 }],
		eval: (inputs, params, ctx) => ({ out: inputs.amount * params.gain + (ctx.time ?? 0) })
	}
});
const itemsOf = (group) => get(moduleNodeGroups).find((g) => g.group === group)?.items ?? [];

afterEach(() => {
	disposeRegistrations('pv');
	vi.restoreAllMocks();
});

describe('the sdk gate', () => {
	test('a module that says sdk: 2 passes; anything else is told what to change', () => {
		expect(moduleSdkProblem({ id: 'a', sdk: 2 })).toBe('');
		for (const mod of [{ id: 'a' }, { id: 'a', sdk: 1 }, { id: 'a', sdk: '2' }, null]) {
			expect(moduleSdkProblem(mod)).toMatch(/sdk: 2/);
			expect(moduleSdkProblem(mod)).toMatch(/provides\.nodes/);
		}
	});
	test('the four 1.x node calls are named for the author', () => {
		expect(REMOVED_NODE_CALLS).toEqual(['registerNodeGroup', 'registerEffect', 'registerValueNode', 'registerNodeDefs']);
	});
});

describe('readProvides', () => {
	test('no manifest, or one without nodes: nothing registered, nothing logged', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		expect(readProvides({ id: 'pv', name: 'PV' })).toBe(0);
		expect(readProvides({ id: 'pv', name: 'PV', provides: {} })).toBe(0);
		expect(warn).not.toHaveBeenCalled();
		expect(registrationCount('pv')).toBe(0);
	});
	test('an unknown key is skipped with ONE console line and the nodes still load', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		expect(PROVIDES_KEYS).toEqual(['nodes', 'vrMenuStyles']);
		const count = readProvides({ id: 'pv', name: 'PV', provides: { nodes: [valueRow()], tools: [{ name: 'x' }] } });
		expect(count).toBe(1);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(String(warn.mock.calls[0][0])).toBe('[module pv] provides.tools is not read by this version; skipped');
		expect(isModuleValueNode('pv-double')).toBe(true);
	});
	test('a manifest of the wrong shape is skipped, not thrown', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		expect(readProvides({ id: 'pv', provides: [] })).toBe(0);
		expect(readProvides({ id: 'pv', provides: 'nodes' })).toBe(0);
		expect(readProvides({ id: 'pv', provides: { nodes: { type: 'x' } } })).toBe(0);
		expect(warn).toHaveBeenCalledTimes(3);
	});
	test('a bad row is skipped with its reason; the good rows beside it register', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const count = readProvides({ id: 'pv', name: 'PV', provides: { nodes: [{ type: 'pv-broken' }, valueRow('pv-ok')] } });
		expect(count).toBe(1);
		expect(String(warn.mock.calls[0][0])).toMatch(/\[module pv\] node skipped: pv-broken: `def` must be an object/);
		expect(isModuleValueNode('pv-ok')).toBe(true);
		expect(isModuleValueNode('pv-broken')).toBe(false);
	});
	test('a row without a group sits in a group named after the module', () => {
		const row = valueRow('pv-nogroup');
		delete row.group;
		readProvides({ id: 'pv', name: 'PV module', provides: { nodes: [row] } });
		expect(itemsOf('PV module').map((i) => i.type)).toEqual(['pv-nogroup']);
	});
});

describe('row checks', () => {
	test.each([
		[null, /must be an object/],
		[{}, /needs a `type`/],
		[{ type: 't' }, /`def` must be an object/],
		[{ type: 't', def: { eval: 1 } }, /`def\.eval` must be a function/],
		[{ type: 't', def: { run: 5 } }, /`def\.run` must be a function, or text/],
		[{ type: 't', def: { run: 'return 1', eval: () => ({}) } }, /cannot also have `eval`/],
		[{ type: 't', def: { eval: () => ({}) } }, /needs one entry in `def\.outputs`/]
	])('%j', (row, message) => {
		expect(nodeRowProblem(row)).toMatch(message);
	});
	test('a value row and an effect row are fine', () => {
		expect(nodeRowProblem(valueRow())).toBe('');
		expect(nodeRowProblem({ type: 't', def: { run: () => {} } })).toBe('');
		expect(nodeRowProblem({ type: 't', def: { run: 'object.position.y = 1;' } })).toBe('');
	});
});

describe('registerNode', () => {
	test('a value row: palette item, declared inputs, and eval reads inputs by KEY from the wire id', () => {
		expect(registerNode('pv', 'PV', valueRow())).toBe(true);
		const item = itemsOf('Provides test').find((i) => i.type === 'pv-double');
		expect(item).toMatchObject({ type: 'pv-double', label: 'Double', defaults: { gain: 2 }, doc: 'Twice the input.', moduleId: 'pv' });
		expect(item.params).toEqual([{ key: 'gain', kind: 'range', min: 0, max: 4, step: 1 }]);
		expect(item.def).toBeUndefined();
		expect(moduleInputHandles('pv-double')).toEqual(['in']);
		expect(moduleValueTypes['pv-double']).toBe('number');
		// wired input 5 on handle `in`, gain 2, time 1
		expect(evalModuleValueNode('pv-double', { in: 5, gain: 2 }, 1, { id: 'n1' })).toBe(11);
		// nothing wired: the socket's own value (3)
		expect(evalModuleValueNode('pv-double', { gain: 2 }, 0, { id: 'n1' })).toBe(6);
	});
	test('an effect row: run gets the inputs, the params and one context object', () => {
		const run = vi.fn();
		registerNode('pv', 'PV', { type: 'pv-fx', group: 'Provides test', def: { inputs: { target: { id: 'target', type: 'object' } }, params: { amount: 1 }, run } });
		const object = { name: 'o' };
		const base = { position: [0, 0, 0] };
		const data = { amount: 4, target: 'uuid-1' };
		moduleEffects['pv-fx'](object, base, data, 2.5, { id: 'n2', graphId: 'g', trigger: null });
		expect(run).toHaveBeenCalledTimes(1);
		const [inputs, params, ctx] = run.mock.calls[0];
		expect(inputs).toEqual({ target: 'uuid-1' });
		expect(params).toBe(data);
		expect(ctx).toMatchObject({ object, base, data, time: 2.5, id: 'n2', graphId: 'g' });
		expect(isModuleValueNode('pv-fx')).toBe(false);
	});
	test('more than one output: one console line, the first is used', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const row = valueRow('pv-two');
		row.def.outputs = { a: { id: 'a', type: 'number' }, b: { id: 'b', type: 'number' } };
		row.def.eval = () => ({ a: 1, b: 2 });
		registerNode('pv', 'PV', row);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(evalModuleValueNode('pv-two', {}, 0, {})).toBe(1);
	});
	test('unloading the module drops exactly its rows', () => {
		registerNode('other', 'Other', valueRow('pv-other'));
		registerNode('pv', 'PV', valueRow());
		registerNode('pv', 'PV', { type: 'pv-fx', group: 'Provides test', def: { run: () => {} } });
		expect(registrationCount('pv')).toBe(2);
		disposeRegistrations('pv');
		expect(registrationCount('pv')).toBe(0);
		expect(isModuleValueNode('pv-double')).toBe(false);
		expect(moduleEffects['pv-fx']).toBeUndefined();
		expect(moduleInputHandles('pv-double')).toEqual([]);
		expect(itemsOf('Provides test').map((i) => i.type)).toEqual(['pv-other']);
		expect(isModuleValueNode('pv-other')).toBe(true);
		disposeRegistrations('other');
		expect(get(moduleNodeGroups).some((g) => g.group === 'Provides test')).toBe(false);
	});
});
