// NODE-14 spike (not for merge) step 3: socket ids survive a rename; one row per flag; the embed (step 7).
import { test, expect, describe } from 'vitest';
import { analyzeBody, parseNodeModule, compileNode, renameInput, upgradeScript } from '../../../scripts/spike-node-shape/nodeShape.js';
import { buildLibrary, upgradeGraph, verifyEmbed, libraryDigest, canonical, hashOf, evalInstance } from '../../../scripts/spike-node-shape/library.js';
import * as io from '../../../src/lib/scriptIO.js';

const MOD = `export default node({
	name: "Thrust",
	inputs: {
		speed: { id: "a", type: "number", value: 2 },
		boost: { type: "number", value: 1 },
		on: "boolean"
	},
	outputs: { out: { id: "out", type: "number" } },
	eval(inputs, params, { time }) {
		const { speed, on } = inputs;
		// speed in a comment and in "a speed string" must not move
		const label = "speed";
		return { out: on ? speed * inputs.boost * inputs["boost"] + time * 0 : label.length * 0 };
	}
});
`;
const run = (code, wired, shapeOnly) => {
	const c = compileNode(code);
	if (shapeOnly) return c.shape;
	// a wire delivers by socket ID; the code reads by NAME
	const inputs = Object.fromEntries(c.shape.inputs.map((s) => [s.name, s.id in wired ? wired[s.id] : s.value]));
	return c.def.eval(inputs, {}, { time: 1 }).out;
};

describe('socket ids: a rename keeps the wire', () => {
	const wires = { a: 5, boost: 3, on: true }; // edges: targetHandle a / boost / on
	test('rename a destructured input with an explicit id', () => {
		const r = renameInput(MOD, 'speed', 'pace');
		expect(r.ok, r.reason).toBe(true);
		expect(run(r.code, {}, true).inputs.map((s) => s.name + '=' + s.id)).toEqual(['pace=a', 'boost=boost', 'on=on']);
		expect(r.code).toContain('const { pace: speed, on } = inputs;');
		expect(r.code).toContain('// speed in a comment and in "a speed string" must not move');
		expect(run(r.code, wires)).toBe(run(MOD, wires));
		expect(run(MOD, wires)).toBe(45);
	});
	test('rename a member-read input whose id was implicit: the id is written down first', () => {
		const r = renameInput(MOD, 'boost', 'gain');
		expect(r.ok, r.reason).toBe(true);
		expect(run(r.code, {}, true).inputs.map((s) => s.name + '=' + s.id)).toEqual(['speed=a', 'gain=boost', 'on=on']);
		expect(r.code).toContain('inputs.gain * inputs["gain"]');
		expect(run(r.code, wires)).toBe(45);
	});
	test('rename a short-form socket ("boolean")', () => {
		const r = renameInput(MOD, 'on', 'enabled');
		expect(r.ok, r.reason).toBe(true);
		expect(run(r.code, {}, true).inputs[2]).toMatchObject({ name: 'enabled', id: 'on', type: 'boolean' });
		expect(run(r.code, wires)).toBe(45);
	});
	test('twice round: rename there and back gives the same wires and the same value', () => {
		const a = renameInput(MOD, 'speed', 'pace');
		const b = renameInput(a.code, 'pace', 'speed');
		expect(run(b.code, wires)).toBe(45);
		expect(run(b.code, {}, true).inputs[0]).toMatchObject({ name: 'speed', id: 'a' });
	});
	test('refused, never guessed', () => {
		expect(renameInput(MOD, 'speed', 'boost')).toEqual({ ok: false, reason: 'name-taken' });
		expect(renameInput(MOD, 'nope', 'x')).toEqual({ ok: false, reason: 'no-such-input' });
		expect(renameInput(MOD, 'speed', 'not ok')).toEqual({ ok: false, reason: 'not-an-identifier' });
		expect(renameInput(MOD.replace('inputs["boost"]', 'inputs[label]'), 'speed', 'pace')).toEqual({ ok: false, reason: 'dynamic-input-access' });
		expect(renameInput(MOD.replace('label.length * 0', 'String(inputs).length'), 'speed', 'pace')).toEqual({ ok: false, reason: 'inputs-escapes' });
		expect(renameInput(MOD.replace('const label = "speed";', 'const f = (inputs) => inputs.speed; const label = "x";'), 'speed', 'pace')).toEqual({ ok: false, reason: 'inputs-redeclared' });
	});
	test('a duplicate id is a problem the parser reports', () => {
		expect(parseNodeModule(MOD.replace('boost: { type', 'boost: { id: "a", type')).problems).toEqual(['inputs: socket id `a` is used twice']);
	});
	test('a non-literal shape and a second top-level statement are refused', () => {
		expect(parseNodeModule(MOD.replace('value: 2', 'value: Math.PI')).problems).toEqual(['`inputs` must be a literal']);
		expect(parseNodeModule('const x = 1;\n' + MOD)).toMatchObject({ ok: false });
		expect(parseNodeModule(MOD.replace('eval(', 'evil('))).toMatchObject({ ok: false });
	});
});

describe('flags: one row each', () => {
	const flagsOf = (body) => analyzeBody(body).flags;
	const v2 = (code, inputs = [{ name: 'a', type: 'number' }], outputs = [{ name: 'out', type: 'number' }]) => upgradeScript({ code, inputs, outputs }, io);
	const rows = [
		['uses-this', 'return { out: this.x };'],
		['uses-arguments', 'return { out: arguments[0] };'],
		['await-or-yield', 'const f = async () => { await 1; }; return { out: 1 };'],
		['dynamic-input-access', 'const k = "a"; return { out: inputs[k] };'],
		['inputs-escapes', 'return { out: Object.keys(inputs).length };'],
		['non-literal-return', 'const r = { out: 1 }; return r;'],
		['dynamic-return-keys', 'const k = "out"; return { [k]: 1 };'],
		['no-return', 'const x = inputs.a;'],
		['bare-return', 'if (inputs.a) return; return { out: 1 };']
	];
	for (const [flag, body] of rows) test(flag, () => expect(flagsOf(body)).toContain(flag));
	test('a clean body has no flag; `this` inside a nested function is not the node\'s', () => {
		expect(flagsOf('const { a } = inputs; return { out: a + 1 };')).toEqual([]);
		expect(flagsOf('function f() { return this; } return { out: 1 };')).toEqual([]);
	});
	test('AMBIGUOUS (the node is left as it is): this / arguments / await / an undeclared input / unbound params', () => {
		expect(v2('return { out: this.x };').ambiguous).toEqual(['uses-this']);
		expect(v2('return { out: arguments[0] };').ambiguous).toEqual(['uses-arguments']);
		expect(v2('return { out: inputs.zz };').ambiguous).toEqual(['reads-undeclared-input:zz']);
		expect(v2('return { out: params.k };').ambiguous).toEqual(['reads-params-unbound']);
	});
	test('NOTES (upgraded, the card says so)', () => {
		expect(v2('const params = { k: 2 }; return { out: params.k };').notes).toEqual(['params-lifted']);
		expect(v2('let params = { k: 2 }; return { out: params.k };').notes).toEqual(['declares-own-params']);
		expect(v2('const params = { k: Math.PI }; return { out: params.k };').notes).toEqual(['declares-own-params']);
		expect(v2('return { other: 1 };').notes).toEqual(['returns-undeclared-output:other']);
		expect(v2('params.x = 1;', [{ name: 'a', type: 'number' }], []).notes).toEqual(['params-alias-of-data']);
	});
	test('a syntax error is not upgraded at all', () => expect(v2('return {')).toMatchObject({ ok: false }));
});

describe('the embed (step 7): library id, version, code hash, socket ids', () => {
	const lib = buildLibrary();
	const graph = {
		nodes: [
			{ id: 'm1', type: 'math', position: { x: 0, y: 0 }, data: { op: 'sub', a: 3.49, b: 0, label: '3.49 - time' } },
			{ id: 'm2', type: 'math', data: { op: 'mul', a: 2, b: 2 } },
			{ id: 'c1', type: 'compare', data: { op: 'lt' } },
			{ id: 'h1', type: 'hudtext', data: { format: '{v}' } },
			{ id: 'o1', type: 'objectselector', data: {} }
		],
		edges: [{ id: 'e1', source: 'm2', target: 'm1', targetHandle: 'b' }, { id: 'e2', source: 'm1', target: 'c1', targetHandle: 'a' }, { id: 'e3', source: 'c1', target: 'h1', targetHandle: 'value' }]
	};
	const once = upgradeGraph(graph, lib);
	test('one step, same ids, same edges; only the modules in use are embedded, once each', () => {
		expect(once.converted).toBe(3);
		expect(once.nodes.map((n) => n.id + ':' + n.type)).toEqual(['m1:code', 'm2:code', 'c1:code', 'h1:hudtext', 'o1:objectselector']);
		expect(once.edges).toBe(graph.edges);
		expect(Object.keys(once.nodeLibrary)).toEqual(['std/compare@1.0.0', 'std/math@1.0.0']);
		expect(once.nodes[0].data).toEqual({ label: '3.49 - time', use: 'std/math@1.0.0', hash: lib['std/math@1.0.0'].hash, params: { op: 'sub', extras: [] }, values: { a: 3.49, b: 0 }, sockets: { in: ['a', 'b'], out: ['out'] }, convertedFrom: { type: 'math', v: 1 } });
	});
	test('upgrade twice = once (byte-equal JSON)', () => {
		const twice = upgradeGraph(once, lib, once.nodeLibrary);
		expect(twice.converted).toBe(0);
		expect(JSON.stringify({ n: twice.nodes, l: twice.nodeLibrary })).toBe(JSON.stringify({ n: once.nodes, l: once.nodeLibrary }));
	});
	test('two peers that convert in a different order write the same library bytes and digest', () => {
		const other = upgradeGraph({ nodes: [...graph.nodes].reverse(), edges: graph.edges }, buildLibrary());
		expect(JSON.stringify(other.nodeLibrary)).toBe(JSON.stringify(once.nodeLibrary));
		expect(libraryDigest(other.nodeLibrary)).toBe(libraryDigest(once.nodeLibrary));
	});
	test('the hash is of the canonical text: stable over a JSON round trip, CRLF and BOM normalise to it', () => {
		const m = once.nodeLibrary['std/math@1.0.0'];
		expect(m.hash).toMatch(/^sha256-[A-Za-z0-9_-]{43}$/);
		expect(hashOf(JSON.parse(JSON.stringify(m)).code)).toBe(m.hash);
		expect(hashOf(canonical('﻿' + m.code.replace(/\n/g, '\r\n')))).toBe(m.hash);
		expect(canonical(m.code)).toBe(m.code);
	});
	test('a peer verifies before it runs: ok', () => {
		expect(verifyEmbed(once.nodeLibrary, once.nodes, parseNodeModule)).toEqual({ entries: { 'std/compare@1.0.0': 'ok', 'std/math@1.0.0': 'ok' }, instances: { m1: 'ok', m2: 'ok', c1: 'ok' }, runnable: true });
	});
	test('edited text under an old stamp: refused (bad-hash), and evalInstance refuses a pin that differs', () => {
		const bad = structuredClone(once.nodeLibrary);
		bad['std/math@1.0.0'].code = bad['std/math@1.0.0'].code.replace('a + b', 'a - b');
		const v = verifyEmbed(bad, once.nodes, parseNodeModule);
		expect(v.entries['std/math@1.0.0']).toBe('bad-hash');
		expect(v.instances).toEqual({ m1: 'bad-hash', m2: 'bad-hash', c1: 'ok' });
		expect(v.runnable).toBe(false);
		// re-stamped (someone edited the module AND its hash): the entry is self-consistent, the instances' pins are not
		bad['std/math@1.0.0'].hash = hashOf(bad['std/math@1.0.0'].code);
		expect(verifyEmbed(bad, once.nodes, parseNodeModule).instances.m1).toBe('pin-differs');
		expect(() => evalInstance(bad, once.nodes[0], {}, 1)).toThrow('library hash differs');
		expect(libraryDigest(bad)).not.toBe(libraryDigest(once.nodeLibrary));
	});
	test('a missing module and a module under the wrong key are refused', () => {
		const { 'std/math@1.0.0': math, ...rest } = once.nodeLibrary;
		expect(verifyEmbed(rest, once.nodes, parseNodeModule).instances.m1).toBe('missing');
		expect(verifyEmbed({ ...rest, 'std/math@9.9.9': math }, once.nodes, parseNodeModule).entries['std/math@9.9.9']).toBe('bad-shape');
	});
	test('two versions side by side: each instance runs the version it pins', () => {
		const v2code = canonical(lib['std/math@1.0.0'].code.replace('version: "1.0.0"', 'version: "1.1.0"').replace("case 'neg': return { out: -a };", "case 'neg': return { out: 0 - a };"));
		const both = { ...once.nodeLibrary, 'std/math@1.1.0': { code: v2code, hash: hashOf(v2code) } };
		const newer = { ...once.nodes[1], id: 'm3', data: { ...once.nodes[1].data, use: 'std/math@1.1.0', hash: hashOf(v2code), params: { op: 'neg', extras: [] } } };
		expect(verifyEmbed(both, [...once.nodes, newer], parseNodeModule).runnable).toBe(true);
		expect(evalInstance(both, newer, {}, 1).raw).toBe(-2);
		expect(evalInstance(both, { ...once.nodes[1], data: { ...once.nodes[1].data, params: { op: 'neg', extras: [] } } }, {}, 1).raw).toBe(-2);
	});
});
