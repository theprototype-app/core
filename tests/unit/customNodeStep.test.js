// @ts-nocheck
// NODE-06: a custom node becomes its own node({...}) code node (step U09).
import { describe, it, expect } from 'vitest';
import { convertCustomPayload, convertCustomNode, customModuleText, customModuleParts, resolveCodeNode, convertPayload } from '../../src/lib/nodes/library/codeNodes.js';
import { parseNodeModule } from '../../src/lib/nodes/library/nodeModule.js';
import { codeNodeArgs } from '../../src/lib/scriptIO.js';
import { upgradePayload, UPGRADE_STEPS, setLibraryConvert, hasCustomNodes } from '../../src/lib/format/upgrades.js';

const DEF = {
	id: 'def-1',
	name: 'Wobble',
	params: [
		{ key: 'speed', kind: 'range', min: 1, max: 10, step: 0.5 },
		{ key: 'axis', kind: 'select', options: ['x', 'y', 'z'] },
		{ key: 'label', kind: 'range', min: 2, max: 4, step: 1 }
	],
	code: '// spin\nobject.rotation[data.axis ?? "y"] = base.rot[1] + time * (data.speed ?? 1);\nobject.seen = [params.speed, params.axis, data.amount];\n'
};
const node = (id, data) => ({ id, type: 'customnode', position: { x: 10, y: 20 }, v: 1, data: { type: 'customnode', label: 'Wobble', defId: 'def-1', ...data } });
const payload = () => ({
	formatMinor: 3,
	nodeDefs: [DEF, { id: 'unused', name: 'Other', params: [], code: '' }],
	graphs: {
		scene: {
			nodes: [node('a', { speed: 3, axis: 'z' }), node('b', {}), { id: 'c', type: 'customnode', data: { defId: 'gone' } }, { id: 't', type: 'time', data: {} }],
			edges: [
				{ id: 'e1', source: 't', target: 'a', targetHandle: 'speed' },
				{ id: 'e2', source: 't', target: 'a', targetHandle: 'axis' },
				{ id: 'e3', source: 'a', target: 'obj' }
			]
		}
	}
});

/** run the old form and the new form on the same frame @returns {[any, any]} */
function both(def, oldData, wired = {}) {
	const mk = () => ({ rotation: { x: 0, y: 0, z: 0 } });
	const base = { rot: [0, 0.5, 0] };
	const o1 = mk();
	const d1 = { ...oldData, ...wired };
	new Function('object', 'base', 'data', 'time', 'params', def.code)(o1, base, d1, 2, d1);
	const made = convertCustomNode({ id: 'n', type: 'customnode', data: oldData }, new Map([[def.id, def]]));
	const cn = resolveCodeNode(made.node.data);
	expect(cn.ok, cn.reason).toBe(true);
	expect(cn.kind).toBe('effect');
	const d2 = { ...made.node.data, ...wired };
	const byId = {};
	for (const s of cn.inputs) byId[s.name] = d2[s.name] ?? s.value;
	const o2 = mk();
	new Function('object', 'base', 'data', 'time', 'params', 'inputs', 'dist', 'lerp', 'clamp', 'api', cn.body)(o2, base, d2, 2, d2, codeNodeArgs(cn, byId));
	return [o1, o2];
}

describe('NODE-06 custom node -> own code node', () => {
	it('writes a module the parser reads: sockets, params, controls, run', () => {
		const text = customModuleText(DEF);
		const m = parseNodeModule(text);
		expect(m.ok && m.problems).toEqual([]);
		expect(m.kind).toBe('effect');
		expect(m.name).toBe('Wobble');
		expect(m.lib).toBeUndefined();
		expect(m.inputs).toEqual([{ name: 'speed', id: 'speed', type: 'number', value: 1 }]);
		expect(m.params).toEqual({ axis: 'x', label: 2 }); // a select, and a range whose key cannot be a socket id
		expect(m.controls.map((c) => c.key)).toEqual(['speed', 'axis', 'label']);
	});

	it('the designer form round-trips through the text', () => {
		const parts = customModuleParts(customModuleText(DEF));
		expect(parts.name).toBe('Wobble');
		expect(parts.code).toBe(DEF.code);
		expect(parts.params).toEqual([
			{ key: 'speed', kind: 'range', min: 1, max: 10, step: 0.5 },
			{ key: 'axis', kind: 'select', options: ['x', 'y', 'z'] },
			{ key: 'label', kind: 'range', min: 2, max: 4, step: 1 }
		]);
		expect(customModuleText(parts)).toBe(customModuleText(DEF));
		expect(customModuleParts('export default node({ inputs: {}, outputs: {}, run() { object.x = 1; } });')).toBeNull();
	});

	it('code that declares a name the method has still parses (its own block) and round-trips', () => {
		const def = { id: 'd', name: 'N', params: [], code: 'const inputs = 2;\nobject.rotation.y = inputs;\n' };
		const text = customModuleText(def);
		expect(parseNodeModule(text).ok).toBe(true);
		expect(customModuleParts(text).code).toBe(def.code);
		const [o1, o2] = both(def, { defId: 'd' });
		expect(o2).toEqual(o1);
	});

	it('runs the same: set values, defaults, a wired control', () => {
		for (const [data, wired] of [[{ defId: 'def-1', speed: 3, axis: 'z' }, {}], [{ defId: 'def-1', speed: 3, axis: 'x', amount: 7 }, { speed: 8 }]]) {
			const [o1, o2] = both(DEF, data, wired);
			expect(o2).toEqual(o1);
		}
	});

	it('a control nobody set reads what the old card showed (its minimum, the first option), not undefined', () => {
		const [, o2] = both(DEF, { defId: 'def-1' });
		expect(o2.rotation).toEqual({ x: 2.5, y: 0, z: 0 });
		expect(o2.seen).toEqual([1, 'x', undefined]);
	});

	it('one instance: same id, position and values; no defId; a select value is a param', () => {
		const { node: n, sockets } = convertCustomNode(node('a', { speed: 3, axis: 'z', muted: true }), new Map([['def-1', DEF]]));
		expect(n.id).toBe('a');
		expect(n.type).toBe('script');
		expect(n.position).toEqual({ x: 10, y: 20 });
		expect(n.v).toBeUndefined();
		expect(n.data.defId).toBeUndefined();
		expect(n.data.use).toBeUndefined();
		expect(n.data.speed).toBe(3);
		expect(n.data.muted).toBe(true);
		expect(n.data.params).toEqual({ axis: 'z' });
		expect(n.data.label).toBe('Wobble');
		expect([...sockets]).toEqual(['speed']);
		expect(resolveCodeNode(n.data).params).toEqual({ axis: 'z', label: 2 });
	});

	it('a payload: instances with a definition convert, wires stay, nodeDefs goes, input untouched', () => {
		const before = payload();
		const frozen = JSON.stringify(before);
		const after = convertCustomPayload(before);
		expect(JSON.stringify(before)).toBe(frozen);
		expect('nodeDefs' in after).toBe(false);
		const g = after.graphs.scene;
		expect(g.nodes.map((n) => n.type)).toEqual(['script', 'script', 'customnode', 'time']);
		expect(g.nodes.map((n) => n.id)).toEqual(['a', 'b', 'c', 't']);
		expect(g.edges.map((e) => e.id)).toEqual(['e1', 'e3']); // the wire into the select (no socket) goes
		expect(convertCustomPayload(after)).toBe(after);
		const flat = convertCustomPayload({ nodeDefs: [DEF], nodes: [node('a', {})], edges: [] });
		expect(flat.nodes[0].type).toBe('script');
	});

	it('is step U09 of the door, on apply only, after the chunk is in', () => {
		const ids = UPGRADE_STEPS.map((s) => s.id); // the last of the steps that read the shape (the numbered ones follow)
		expect(ids.indexOf('U09-custom-nodes')).toBe(ids.indexOf('U08-library-instances') + 1);
		expect(hasCustomNodes(payload())).toBe(true);
		expect(hasCustomNodes({ graphs: {} })).toBe(false);
		setLibraryConvert(convertPayload, convertCustomPayload);
		const read = upgradePayload(payload());
		expect(Array.isArray(read.nodeDefs)).toBe(true); // a file that is only read keeps its shape
		const ran = [];
		const applied = upgradePayload(payload(), { apply: true, ran });
		expect('nodeDefs' in applied).toBe(false);
		expect(applied.graphs.scene.nodes.find((n) => n.id === 'a').type).toBe('script');
		expect(ran).toContain('U09-custom-nodes');
		setLibraryConvert(null);
	});
});

// What a file may ask of the step: the limits the 1.x loader of `nodeDefs` had, and no more text
// than the file itself held plus a fixed share for further copies. Each row's twin is the value at the limit.
describe('NODE-06 the step keeps the 1.x limits of a saved definition', () => {
	const one = (def, n = 1, data = {}) =>
		convertCustomPayload({ nodeDefs: [def], graphs: { scene: { nodes: Array.from({ length: n }, (_, i) => ({ id: 'n' + i, type: 'customnode', data: { defId: def.id, ...data } })), edges: [] } } });
	const types = (out) => out.graphs.scene.nodes.map((n) => n.type);

	it('code: a string up to 64 KB converts, a longer one or no string leaves the node as it is', () => {
		const at = 'x'.repeat(64 * 1024);
		expect(types(one({ id: 'd', params: [], code: at }))).toEqual(['script']);
		expect(types(one({ id: 'd', params: [], code: at + 'x' }))).toEqual(['customnode']);
		expect(types(one({ id: 'd', params: [], code: { length: 3 } }))).toEqual(['customnode']);
		expect(one({ id: 'd', params: [], code: at + 'x' }).nodeDefs).toBeUndefined();
	});
	it('id: the 1.x pattern', () => {
		expect(types(one({ id: 'a-b_9', params: [], code: '' }))).toEqual(['script']);
		expect(types(one({ id: 'a b', params: [], code: '' }))).toEqual(['customnode']);
		expect(types(one({ id: 'a'.repeat(65), params: [], code: '' }))).toEqual(['customnode']);
	});
	it('definitions: the first 200', () => {
		const nodeDefs = Array.from({ length: 201 }, (_, i) => ({ id: 'd' + i, params: [], code: '' }));
		const out = convertCustomPayload({ nodeDefs, graphs: { scene: { nodes: [{ id: 'a', type: 'customnode', data: { defId: 'd199' } }, { id: 'b', type: 'customnode', data: { defId: 'd200' } }], edges: [] } } });
		expect(types(out)).toEqual(['script', 'customnode']);
	});
	it('controls: 32, with a 1.x key; options: 64 of 80 characters', () => {
		const params = [{ key: 'bad key', kind: 'range' }, { key: 'pick', kind: 'select', options: Array.from({ length: 70 }, (_, i) => String(i).padEnd(90, 'o')) }];
		for (let i = 0; i < 40; i++) params.push({ key: 'k' + i, kind: 'range', min: 0, max: 1, step: 0.1 });
		const out = one({ id: 'd', params, code: '' });
		const m = parseNodeModule(out.graphs.scene.nodes[0].data.code);
		expect(m.ok).toBe(true);
		expect(m.controls.map((c) => c.key)).toEqual(['pick', ...Array.from({ length: 30 }, (_, i) => 'k' + i)]);
		expect(m.controls[0].options).toHaveLength(64);
		expect(m.controls[0].options.every((o) => o.length === 80)).toBe(true);
	});
	it('many instances of one big definition: one text in memory, and further copies stop at the share', () => {
		const code = '//' + 'x'.repeat(60 * 1024);
		const few = one({ id: 'd', params: [], code }, 3).graphs.scene.nodes;
		expect(few.map((n) => n.type)).toEqual(['script', 'script', 'script']);
		const many = one({ id: 'd', params: [], code }, 200).graphs.scene.nodes;
		const made = many.filter((n) => n.type === 'script');
		const size = made[0].data.code.length;
		expect(made.length).toBe(1 + Math.floor((4 * 1024 * 1024) / size));
		expect(made.length).toBeLessThan(200);
		expect(many.filter((n) => n.type === 'customnode')).toHaveLength(200 - made.length);
		// a small definition is not touched by the share
		expect(one({ id: 'd', params: [], code: 'object.visible = true;' }, 2000).graphs.scene.nodes.every((n) => n.type === 'script')).toBe(true);
	});
});
