// @ts-nocheck
// LIB-01 (a) + (b): a node({...}) code node and a library instance resolved and RUN: in the sandbox
// guest by default, natively only when the instance's pinned hash is in the app's table.
import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import { loadSandbox, foreignSlot, foreignSettled, ELSEWHERE } from '../../src/lib/sandbox/engine.js';
import { runScriptValue, runScript } from '../../src/lib/scriptRuntime.js';
import { codeNode, codeNodeArgs, scriptInputs, scriptOutputs, isScriptV2, isScriptValue, harvestOutputs, isCodeModule, coerceInput, SCRIPT_HELPERS } from '../../src/lib/scriptIO.js';
import { lintScript } from '../../src/lib/scriptLint.js';
import { printNodeModule } from '../../src/lib/nodes/library/nodeModule.js';
import { libraryEntry, EMBED_REASON } from '../../src/lib/nodes/library/nodeLibrary.js';
import { setNodeLibrary, ensureCodeNodes, mergeNodeLibrary, getNodeLibrary, usedNodeLibrary, libraryNeeds, libraryDigest } from '../../src/lib/nodes/library/libraryState.js';
import { registerNative, nativeEvalFor, nativeEntries, forgetNative } from '../../src/lib/nodes/library/nativeTable.js';

const scale = (version, body) =>
	printNodeModule({
		lib: 'std/scale', version, name: 'Scale',
		inputs: [{ name: 'speed', id: 'a', type: 'number', value: 2 }, { name: 'extra', id: 'c', type: 'number' }],
		outputs: [{ name: 'result', id: 'out', type: 'number' }],
		params: { gain: 3 },
		fn: { key: 'eval', args: 'inputs, params, { time, clamp }', body }
	});
const V1 = scale('1.0.0', 'return { result: clamp(inputs.speed * params.gain + (inputs.extra ?? 0), -1000, 1000) + time * 0 };');
const V11 = scale('1.1.0', 'return { result: inputs.speed * params.gain + 100 };');
const e1 = /** @type {any} */ (libraryEntry(V1));
const e11 = /** @type {any} */ (libraryEntry(V11));
const instance = (e, extra = {}) => ({ use: e.use, hash: e.entry.hash, params: {}, values: {}, sockets: { in: ['a'], out: ['out'] }, ...extra });

let seq = 0;
/** one pull, the way the Script node's eval does it: gather by socket id, call, harvest */
function pull(data, wired = {}, time = 0) {
	const cn = codeNode(data);
	if (!cn?.ok) return { refused: cn?.reason ?? 'not a code node' };
	const byId = {};
	// flowRuntime.scriptInputValue: every input is coerced to its socket type BEFORE either path sees it
	for (const s of scriptInputs(data)) byId[s.name] = coerceInput(s.type, wired[s.name] ?? s.value);
	const args = codeNodeArgs(cn, byId);
	const outputs = scriptOutputs(data);
	if (cn.native) {
		const r = cn.native(args.i, args.p, { time, api: null, ...SCRIPT_HELPERS });
		const byHandle = {};
		for (const s of cn.outputs) if (s.key in r) byHandle[s.name] = r[s.key];
		return { native: true, value: harvestOutputs(byHandle, outputs).value };
	}
	return { native: false, value: runScriptValue('n' + ++seq, cn.body, args, time, outputs, null) };
}

describe('before the parser half is in', () => {
	it('a node({...}) node is pending: no sockets, nothing to run, and it is not mistaken for an old body', () => {
		const data = { code: V1 };
		expect(isCodeModule(data)).toBe(true);
		expect(codeNode(data)).toMatchObject({ ok: false, pending: true });
		expect(scriptInputs(data)).toEqual([]);
		expect(isScriptV2(data)).toBe(true);
		expect(codeNode({ code: 'return { out: 1 };', inputs: [], outputs: [{ name: 'out', type: 'number' }] })).toBe(null);
	});
});

describe('node({...}) code nodes run in the guest', () => {
	beforeAll(async () => {
		await loadSandbox();
		foreignSlot(ELSEWHERE); // code not marked as made here: its own engine
		await foreignSettled();
		await ensureCodeNodes();
		setNodeLibrary({});
	});

	it('an own module: sockets are wire IDS, the code reads NAMES, outputs come back by id', () => {
		const data = { code: V1 };
		expect(scriptInputs(data)).toEqual([{ name: 'a', key: 'speed', type: 'number', value: 2 }, { name: 'c', key: 'extra', type: 'number' }]);
		expect(scriptOutputs(data)).toEqual([{ name: 'out', key: 'result', type: 'number' }]);
		expect(isScriptValue(data)).toBe(true);
		expect(pull(data)).toEqual({ native: false, value: { __handles: { out: 6 }, __default: 6 } });
		expect(pull(data, { a: 5, c: 1 }).value.__default).toBe(16);
		expect(pull({ code: V1, params: { gain: 10 }, values: { a: 4 } }).value.__default).toBe(40);
	});
	it('the old lint and the loop guard accept the module body (no `eval(` word in what the guest gets)', () => {
		const cn = codeNode({ code: V1 });
		expect(lintScript(cn.body)).toEqual([]);
		expect(cn.body).not.toMatch(/\beval\s*\(/);
	});
	it('an `eval: function (...) {}` spelling runs too, and an error names the module line', () => {
		const code = 'export default node({\n\tinputs: { a: "number" },\n\toutputs: { out: "number" },\n\teval: function (inputs) {\n\t\treturn { out: inputs.a + 1 };\n\t}\n});\n';
		expect(pull({ code }, { a: 1 }).value.__default).toBe(2);
		expect(codeNode({ code }).body.split('\n').findIndex((l) => l.includes('const __f')) + 1).toBe(4);
	});
	it('a module that does not parse, or has a problem, does not run and says why', () => {
		expect(pull({ code: 'export default node({ inputs: { a: { id: "x" }, b: { id: "x" } }, outputs: {}, eval() { return {}; } });' }).refused).toBe('This code node cannot be read: inputs: socket id `x` is used twice');
		expect(pull({ code: 'export default node({ inputs: { a: { id: "hash" } }, outputs: {}, eval() { return {}; } });' }).refused).toMatch(/needs a plain name and id/);
		expect(pull({ code: 'export default node({' }).refused).toMatch(/^This code node cannot be read: /);
	});
	it('an effect module moves its object; it has no value outputs', () => {
		const code = 'export default node({\n\tinputs: { lift: { id: "a", type: "number", value: 1 } },\n\tparams: { k: 2 },\n\trun(inputs, params, { object, base, time }) {\n\t\tobject.position.y = base.pos[1] + inputs.lift * params.k + time;\n\t}\n});\n';
		const data = { code };
		const cn = codeNode(data);
		expect([cn.ok, cn.kind, scriptOutputs(data)]).toEqual([true, 'effect', []]);
		const o = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
		runScript('fx1', cn.body, o, { pos: [0, 1, 0], rot: [0, 0, 0], scale: [1, 1, 1], visible: true }, data, 0.5, codeNodeArgs(cn, { a: 3 }), null);
		expect(o.position.y).toBe(7.5);
	});
});

describe('library instances: verifyEmbed before anything runs', () => {
	beforeAll(async () => {
		await loadSandbox();
		await ensureCodeNodes();
	});
	it('ok: runs the pinned text with values by socket id and only its live sockets', () => {
		setNodeLibrary({ [e1.use]: e1.entry });
		const data = instance(e1, { values: { a: 7 }, params: { gain: 2 } });
		expect(scriptInputs(data)).toEqual([{ name: 'a', key: 'speed', type: 'number', value: 7 }]);
		expect(pull(data)).toEqual({ native: false, value: { __handles: { out: 14 }, __default: 14 } });
		expect(pull(instance(e1, { sockets: { in: ['a', 'c'], out: ['out'] } }), { c: 5 }).value.__default).toBe(11);
	});
	it.each([
		['missing', () => setNodeLibrary({}), instance(e1)],
		['bad-hash', () => setNodeLibrary({ [e1.use]: { code: e1.entry.code.replace('params.gain', '1000'), hash: e1.entry.hash } }), instance(e1)],
		['bad-shape', () => setNodeLibrary({ 'std/other@1.0.0': e1.entry }), { ...instance(e1), use: 'std/other@1.0.0' }],
		['pin-differs', () => setNodeLibrary({ [e1.use]: e1.entry }), { ...instance(e1), hash: e11.entry.hash }]
	])('%s: the node does not run and its card says why', (verdict, arrange, data) => {
		arrange();
		expect(pull(data)).toEqual({ refused: EMBED_REASON[verdict] });
		expect(scriptInputs(data)).toEqual([]);
	});
	it('the map changing re-resolves the same node (a pulled map heals a missing entry)', () => {
		setNodeLibrary({});
		const data = instance(e1);
		expect(pull(data).refused).toBe(EMBED_REASON.missing);
		mergeNodeLibrary({ [e1.use]: e1.entry });
		expect(pull(data).value.__default).toBe(6);
	});
	it('two versions side by side: each instance runs the version it pins', () => {
		setNodeLibrary({ [e1.use]: e1.entry, [e11.use]: e11.entry });
		expect(pull(instance(e1)).value.__default).toBe(6);
		expect(pull(instance(e11)).value.__default).toBe(106);
	});
});

describe('LIB-01 (b): native by hash', () => {
	beforeAll(async () => {
		await loadSandbox();
		await ensureCodeNodes();
	});
	const native = (inputs, params, { clamp }) => ({ result: clamp(inputs.speed * params.gain + (inputs.extra ?? 0), -1000, 1000) });
	const GRID = [0, 1, -1, 0.5, 2, 333.25, -1e6, 1e6, NaN, Infinity, -Infinity, undefined, null, '7', true];

	it('an instance whose pinned hash is in the table is evaluated natively; the same text in the guest gives the same values (parity grid)', () => {
		setNodeLibrary({ [e1.use]: e1.entry });
		const wide = instance(e1, { sockets: { in: ['a', 'c'], out: ['out'] } });
		const guest = [];
		for (const a of GRID) for (const c of [undefined, 0, 2.5, -4]) for (const gain of [3, -0.5]) guest.push(JSON.stringify(pull({ ...wide, params: { gain } }, { a, c })));
		expect(guest.every((g) => g.includes('"native":false'))).toBe(true);
		const hash = registerNative(e1.use, V1, native);
		expect(hash).toBe(e1.entry.hash);
		setNodeLibrary({}); setNodeLibrary({ [e1.use]: e1.entry }); // a new map revision: nodes resolve again
		const got = [];
		for (const a of GRID) for (const c of [undefined, 0, 2.5, -4]) for (const gain of [3, -0.5]) got.push(JSON.stringify(pull({ ...wide, params: { gain } }, { a, c })));
		expect(got.every((g) => g.includes('"native":true'))).toBe(true);
		expect(got.map((g) => g.replace('"native":true', '"native":false'))).toEqual(guest);
		expect(got.length).toBe(120);
	});
	it('G5 (2): a save pinned at 1.0.0 runs 1.0.0 code when the build knows only 1.1.0; the unknown hash runs in the guest', () => {
		forgetNative(e1.entry.hash);
		registerNative(e11.use, V11, (inputs, params) => ({ result: inputs.speed * params.gain + 100 }));
		setNodeLibrary({ [e1.use]: e1.entry });
		expect(pull(instance(e1))).toEqual({ native: false, value: { __handles: { out: 6 }, __default: 6 } });
		setNodeLibrary({ [e1.use]: e1.entry, [e11.use]: e11.entry });
		expect(pull(instance(e11))).toEqual({ native: true, value: { __handles: { out: 106 }, __default: 106 } });
	});
	it('never native: an own module with the same text (no pin), an edited text, a refused instance', () => {
		registerNative(e1.use, V1, native);
		setNodeLibrary({ [e1.use]: e1.entry });
		expect(codeNode({ code: V1 }).native).toBe(null);
		expect(codeNode({ code: V1.replace('1000', '999') }).native).toBe(null);
		expect(codeNode({ ...instance(e1), hash: e11.entry.hash }).native).toBe(null);
		expect(nativeEvalFor('sha256-nope')).toBe(null);
	});
	it('the table cannot name a hash without its text: registerNative hashes the text it is given', () => {
		for (const e of nativeEntries()) expect(libraryEntry(e.code)).toMatchObject({ ok: true, use: e.use, entry: { hash: e.hash } });
	});
});

describe('what a save and a peer carry', () => {
	it('usedNodeLibrary: only pinned modules, sorted, omitted when none; libraryNeeds sees a missing or other-hash entry', () => {
		setNodeLibrary({ [e11.use]: e11.entry, [e1.use]: e1.entry });
		const graphs = { scene: { nodes: [{ id: 'n1', type: 'script', data: instance(e11) }], edges: [] }, obj: { nodes: [{ id: 'n2', type: 'math', data: {} }], edges: [] } };
		expect(usedNodeLibrary(graphs)).toEqual({ nodeLibrary: { [e11.use]: e11.entry } });
		expect(usedNodeLibrary({ scene: { nodes: [], edges: [] } })).toEqual({});
		expect(libraryNeeds(graphs)).toBe(false);
		setNodeLibrary({ [e1.use]: e1.entry });
		expect(libraryNeeds(graphs)).toBe(true);
		setNodeLibrary({ [e11.use]: { ...e11.entry, hash: 'sha256-other' } });
		expect(libraryNeeds(graphs)).toBe(true);
	});
	it('mergeNodeLibrary: additive; on a clash the smaller hash wins on every peer; a loaded save wins outright', () => {
		const other = { code: 'x\n', hash: 'sha256-0000' };
		setNodeLibrary({ [e1.use]: e1.entry });
		mergeNodeLibrary({ [e11.use]: e11.entry });
		expect(Object.keys(getNodeLibrary())).toEqual([e1.use, e11.use]);
		const a = (setNodeLibrary({ [e1.use]: e1.entry }), mergeNodeLibrary({ [e1.use]: other }), libraryDigest(getNodeLibrary()));
		const b = (setNodeLibrary({ [e1.use]: other }), mergeNodeLibrary({ [e1.use]: e1.entry }), libraryDigest(getNodeLibrary()));
		expect(a).toBe(b);
		mergeNodeLibrary({ [e1.use]: e1.entry }, { theirsWins: true });
		expect(getNodeLibrary()[e1.use]).toEqual(e1.entry);
	});
	it('format limits: an oversized entry is dropped, not stored', () => {
		setNodeLibrary({ big: { code: 'x'.repeat(100_001), hash: 'h' }, ok: { code: 'y', hash: 'h' } });
		expect(Object.keys(getNodeLibrary())).toEqual(['ok']);
	});
});
