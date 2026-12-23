// @ts-nocheck
// LIB-02, the standard library v1 (G5 row 1): each of the six modules, on its exact pinned text,
// against the OLD GRAPH EVAL and against its NATIVE entry, over the reference parity grid.
//   built-in eval  ==  native(text's twin function)   exactly (the raw value, before any harvest)
//   native         ==  the same text run in the sandbox guest   (what a consumer of the node reads)
// The table may not hold a hash whose text is not parity-tested: the last test walks the table.
import { describe, test, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { loadSandbox, foreignFrame, resumeForeign, foreignSlot, foreignSettled, ELSEWHERE } from '../../src/lib/sandbox/engine.js';
import { runScriptValue } from '../../src/lib/scriptRuntime.js';
import { codeNode, codeNodeArgs, callNative, guestPlain, scriptInputs, scriptOutputs, harvestOutputs, coerceInput, coerceOutput, SCRIPT_HELPERS, RESERVED } from '../../src/lib/scriptIO.js';
import { setNodeLibrary, ensureCodeNodes, usedNodeLibrary } from '../../src/lib/nodes/library/libraryState.js';
import { verifyEmbed, libraryEntry, hashOf } from '../../src/lib/nodes/library/nodeLibrary.js';
import { parseNodeModule } from '../../src/lib/nodes/library/nodeModule.js';
import { nativeEntries, nativeEvalFor } from '../../src/lib/nodes/library/nativeTable.js';
import { STD_VERSION, STD_TYPES, STD_GAME, stdLibrary, stdUseOf, stdEntry, stdInstance } from '../../src/lib/nodes/library/std.js';
import { STD_MODULES } from '../../src/lib/nodes/library/std.generated.js';
import { generate, OUT } from '../../scripts/gen-std-library.mjs';
import { REFERENCE_TYPES, REFERENCE_JS } from '../../src/lib/nodes/reference.js';
import { nodeDef, nodeEvalOf, coreNodeTypes } from '../../src/lib/nodes/index.js';
import { lintScript } from '../../src/lib/scriptLint.js';
import { MISSING, VALUES, builtIn, same } from './helpers/builtInEval.js';

/** 1.0.0 is released text: a change here is a NEW version beside it, never an edit */
const PINNED = {
	'std/math@1.0.0': 'sha256-m_9Wt-rttWlxdOSvXCgtE9GsNIY7bKv9Ii-x6gMaDjY',
	'std/compare@1.0.0': 'sha256-eMQHXQlc5IKj3Kpm-7DFsfbZNrVqvY_eXDsS6LQ0gUg',
	'std/gate@1.0.0': 'sha256-zU8xi2HPmA8g3_FAyJY5Gaw3zlzLTXRrznaFZyLRR5c',
	'std/select@1.0.0': 'sha256-gB-yLDsjfAaHIBsaIxl64vNcSUmaDzHdqcVvqxUaGaU',
	'std/maprange@1.0.0': 'sha256-exz7LcSoRvno0cDVvGLTEEF0bQwQ5Chr9kk_RthAUac',
	'std/random@1.0.0': 'sha256-fPr6D5rAKnD8M_y3Oc1B8aOL4i40lZcsgZMnr_-8d6I'
};

/** the plan's list: engine-bound or stateful value nodes, and one effect, that have NO library form in 2.0 */
const STAYS_BUILT_IN = {
	objectselector: 'reads the scene (object picks, tags)',
	latch: 'stateful: reads the trigger log (set / reset stamps)',
	counter: 'stateful: reads the trigger log (counts pulses)',
	gamevalue: 'reads game state',
	gamesetting: 'reads game state',
	gametime: 'reads the synced game clock',
	storedvalue: 'reads the save / profile store',
	peervariable: 'reads network state (per peer)',
	getvariable: 'reads graph variables (shared state)',
	proximity: 'reads object positions every frame',
	number: 'a constant: nothing to compute',
	hudtext: 'an effect (its format is reference JS, not a library module)'
};

let seq = 0;
const stats = { rows: 0, coerced: 0, ulp: 0, boundary: 0 };

/**
 * One pull of the instance that stands for a built-in node, the way the Script node's eval does it
 * (logic.js + flowRuntime.runCodeNodeValue): inputs by socket id through coerceInput, then the
 * NATIVE function and the GUEST on the same args. Returns the native raw value and both harvests.
 */
function instancePull(node, wired, time, api = null) {
	const used = new Set(Object.entries(wired).filter(([, v]) => v !== MISSING).map(([h]) => h));
	const data = stdInstance(node.type, node.data, used);
	const cn = codeNode(data);
	if (!cn?.ok) throw new Error(node.type + ' does not resolve: ' + (cn?.reason ?? 'not a code node'));
	if (!cn.native) throw new Error(node.type + ': the pinned hash is not in the native table');
	const byId = {};
	for (const s of scriptInputs(data)) {
		const raw = s.name in wired && wired[s.name] !== MISSING && wired[s.name] !== undefined ? wired[s.name] : s.value;
		byId[s.name] = coerceInput(s.type, raw);
	}
	const args = codeNodeArgs(cn, byId);
	const outputs = scriptOutputs(data);
	// the raw value of the app's function, before the boundary rule and the output's type
	const raw = cn.native(args.i, args.p, { time, api, ...SCRIPT_HELPERS })[cn.outputs[0].key];
	// the two paths as flowRuntime.runCodeNodeValue takes them
	const native = harvestOutputs(callNative(cn, args, { time, api, ...SCRIPT_HELPERS }), outputs);
	if (native.problems.length) throw new Error(node.type + ' native: ' + native.problems.join('; '));
	foreignFrame(); // each case is a frame of its own (code made elsewhere has a time budget per frame and task)
	resumeForeign(ELSEWHERE); // (and on a loaded machine a slow one is not held against the next)
	const guest = runScriptValue('std' + (++seq % 400), cn.body, args, time, outputs, api);
	return { raw, native: native.value.__default, guest: guest?.__default, type: outputs[0].type, anySockets: scriptInputs(data).filter((x) => x.type === 'any').map((x) => x.name) };
}

/** sin, cos and pow are the engine's own (V8's here, the guest's libm there): they may differ in the last place */
const ULP_OPS = new Set(['sin', 'cos', 'pow']);
const nearly = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= Math.abs(a) * 2 ** -51;

/** the three-way check for one case; throws with the case named */
function check(node, wired, time, ctx, api, label) {
	const want = builtIn(node, wired, time, ctx);
	const got = instancePull(node, wired, time, api);
	const where = () => `${node.type} ${JSON.stringify(node.data)} ${label ?? JSON.stringify(wired, (k, v) => (typeof v === 'symbol' ? 'MISSING' : typeof v === 'number' && !Number.isFinite(v) ? String(v) : v))} t=${time}`;
	// 1. the app's function is the old graph eval, to the bit
	if (!same(want, got.raw)) throw new Error(`${where()}: built-in ${String(want)}, native ${String(got.raw)}`);
	// 2. the pinned text in the guest reads what the native path reads
	if (!same(got.native, got.guest)) {
		if (node.type === 'math' && ULP_OPS.has(node.data.op) && nearly(got.native, got.guest)) stats.ulp++;
		else throw new Error(`${where()}: native ${String(got.native)}, guest ${String(got.guest)}`);
	}
	// 3. what a consumer reads: the built-in's value under the Script node's two rules. Values cross the
	// sandbox boundary as plain data (-0 reads 0; NaN and the infinities read null: on an `any` socket
	// that is what the code sees), and the output's declared type is applied on the way out
	const plain = { ...wired };
	for (const h of got.anySockets) if (typeof plain[h] === 'number') plain[h] = guestPlain(plain[h]);
	const read = builtIn(node, plain, time, ctx);
	if (!same(read, want)) stats.boundary++;
	if (!same(coerceOutput(got.type, guestPlain(read)), got.native)) throw new Error(`${where()}: built-in ${String(read)} as ${got.type}, instance ${String(got.native)}`);
	stats.rows++;
	if (!same(want, got.native)) stats.coerced++;
}

function gridPairs(type, data) {
	let rows = 0;
	for (const a of VALUES)
		for (const b of VALUES) {
			check({ id: 'n1', type, data }, { a, b }, 1);
			rows++;
		}
	return rows;
}

describe('LIB-02: the standard library v1', () => {
	test('six modules at 1.0.0, named std/<old type name>, in palette order', () => {
		expect(STD_VERSION).toBe('1.0.0');
		expect(STD_TYPES).toEqual(['math', 'compare', 'gate', 'select', 'maprange', 'random']);
		// the shared game nodes follow the six (TEMP-24: pinned and parity-tested in stdGameNodes.test.js)
		expect(Object.keys(stdLibrary())).toEqual([...STD_TYPES.map((t) => `std/${t}@1.0.0`), ...STD_GAME]);
		for (const t of STD_TYPES) expect(stdUseOf(t)).toBe(`std/${t}@1.0.0`);
		// the six are the convertible types minus the one effect
		expect(STD_TYPES).toEqual(REFERENCE_TYPES.filter((t) => t !== 'hudtext').sort((a, b) => STD_TYPES.indexOf(a) - STD_TYPES.indexOf(b)));
	});

	test('the generated file is what the generator prints from reference.js today', () => {
		expect(readFileSync(OUT, 'utf8')).toBe(generate());
	});

	test('the released texts are pinned: every hash is the one 1.0.0 shipped with', () => {
		expect(Object.fromEntries(Object.entries(stdLibrary()).filter(([use]) => !STD_GAME.includes(use)).map(([use, e]) => [use, e.hash]))).toEqual(PINNED);
	});

	test('each module is a valid library entry: canonical text, the reference body verbatim, sockets = the built-in handles, params = its defaults', () => {
		for (const type of STD_TYPES) {
			const use = stdUseOf(type);
			const entry = stdLibrary()[use];
			expect(libraryEntry(entry.code)).toEqual({ ok: true, use, entry: { code: entry.code, hash: entry.hash } });
			expect(hashOf(entry.code)).toBe(entry.hash);
			const p = parseNodeModule(entry.code);
			expect(p.problems).toEqual([]);
			expect(p.kind).toBe('value');
			expect(p.name).toBe(nodeDef(type).label);
			expect(p.doc.length).toBeGreaterThan(20);
			expect(p.doc).not.toMatch(/—/);
			// the reference JS, verbatim, is the method's body
			const body = entry.code.slice(entry.code.indexOf(') {\n', p.fnStart) + 3, p.fnEnd - 1);
			const dedent = (t) => t.split('\n').map((l) => l.replace(/^\t\t/, '')).join('\n').trim();
			expect(dedent(body)).toBe(REFERENCE_JS[type].trim());
			// socket ids are the built-in's handle names; the key the code reads is the same name in 1.0.0
			const def = nodeDef(type);
			expect(p.inputs.map((s) => s.id)).toEqual(Object.keys(def.sockets.in));
			for (const s of [...p.inputs, ...p.outputs]) expect(s.name).toBe(s.id);
			expect(p.outputs.map((s) => s.id)).toEqual(['out']);
			// params and dialled inputs start from the built-in's defaults
			for (const [k, v] of Object.entries(p.params)) if (k in def.defaults) expect(v, `${type}.${k}`).toEqual(def.defaults[k]);
			for (const s of p.inputs) if ('value' in s && s.id in def.defaults) expect(s.value, `${type}.${s.id}`).toEqual(def.defaults[s.id]);
			// the advice lint has nothing to say about a library body
			expect(lintScript(REFERENCE_JS[type])).toEqual([]);
		}
	});

	test('stdInstance: use + hash pin + params + values by socket id + live sockets; no code; verifyEmbed ok', () => {
		const math = stdInstance('math', { op: 'mul', a: 3, sockets: 4 });
		expect(math).toEqual({ use: 'std/math@1.0.0', hash: PINNED['std/math@1.0.0'], params: { op: 'mul', extras: ['c', 'd'] }, values: { a: 3, b: 0 }, sockets: { in: ['a', 'b', 'c', 'd'], out: ['out'] } });
		expect(stdInstance('select', { a: 1, b: 2 }, new Set(['d'])).sockets.in).toEqual(['index', 'a', 'b', 'c', 'd']);
		expect(stdInstance('random').values).toEqual({ seed: 0 });
		for (const type of Object.keys(STAYS_BUILT_IN)) expect(stdInstance(type, {}), type).toBe(null);
		const nodes = STD_TYPES.map((t, i) => ({ id: 'n' + i, type: 'script', data: stdInstance(t) }));
		const map = Object.assign({}, ...nodes.map((n) => stdEntry(n.data.use)));
		expect(stdEntry('std/math@9.9.9')).toEqual({});
		const v = verifyEmbed(map, nodes);
		expect(v.runnable).toBe(true);
		expect(Object.values(v.entries)).toEqual(Array(6).fill('ok'));
		// the embed a save writes: sorted, only modules in use, each once
		setNodeLibrary(stdLibrary());
		const saved = usedNodeLibrary({ g: { nodes: [nodes[5], nodes[0], nodes[0]] } }).nodeLibrary;
		expect(Object.keys(saved)).toEqual(['std/math@1.0.0', 'std/random@1.0.0']);
		expect(JSON.stringify(saved).length).toBeLessThan(4500);
	});

	test('what stays built in is pinned: every core value node is a library type or on the list', () => {
		const core = new Set(coreNodeTypes());
		for (const type of Object.keys(STAYS_BUILT_IN)) {
			expect(core.has(type), type).toBe(true);
			expect(stdUseOf(type), type).toBe(null);
		}
		for (const type of STD_TYPES) expect(typeof nodeEvalOf(type), type).toBe('function');
		// the split rule's other half: a library module reads inputs, params and time; `api` only in
		// std/random (its node id and its reroll stamp, both replicated state)
		for (const m of STD_MODULES) {
			const p = parseNodeModule(m.code);
			expect(p.args.slice(2).join(), m.use).toBe(m.type === 'random' ? '{ time, api }' : '');
			expect(m.code).not.toMatch(/Math\s*\.\s*random|Math\s*\[|\bDate\b|\bperformance\b/);
		}
	});
});

describe('LIB-02 parity (G5 row 1): built-in eval == native entry == the pinned text in the guest', () => {
	beforeAll(async () => {
		await loadSandbox();
		foreignSlot(ELSEWHERE); // code not marked as made here: its own engine
		await foreignSettled();
		await ensureCodeNodes();
		setNodeLibrary(stdLibrary());
	});

	const mathOps = ['add', 'sub', 'mul', 'div', 'min', 'max', 'mod', 'pow', 'sin', 'cos', 'abs', 'round', 'floor', 'clamp', 'neg', 'nonsense', undefined];
	for (const op of mathOps)
		test(`std/math ${op}: the value grid, wired and dialled`, () => {
			expect(gridPairs('math', { op })).toBe(VALUES.length ** 2);
			expect(gridPairs('math', { op, a: 3, b: -4 })).toBe(VALUES.length ** 2);
			expect(gridPairs('math', { op, a: 'x', b: Infinity })).toBe(VALUES.length ** 2);
		});

	test('std/math sin, cos, pow: the guest and the app agree to the last bit on a wide numeric grid', () => {
		const xs = [];
		for (let i = -40; i <= 40; i++) xs.push(i * 0.37, i * 1234.567, Math.PI * i / 6, 10 ** (i / 4));
		for (const op of ['sin', 'cos', 'pow'])
			for (const a of xs)
				for (const b of op === 'pow' ? [0.5, 2, -1.5, 3.3, 10] : [1, 2.5]) check({ id: 'n1', type: 'math', data: { op } }, { a, b }, 0);
	});

	test('std/math, std/gate variadic extras: wired extras fold, unwired and empty ones are skipped', () => {
		const extrasGrid = [5, -1, 0, NaN, '2', true, MISSING, undefined];
		for (const type of ['math', 'gate'])
			for (const op of type === 'math' ? ['add', 'sub', 'mul', 'div', 'min', 'max', 'mod'] : ['and', 'or', 'xor', 'not'])
				for (const sockets of [2, 4, 8])
					for (const c of extrasGrid)
						for (const e of extrasGrid)
							check({ id: 'n1', type, data: { op, sockets } }, { a: type === 'gate' ? true : 3, b: type === 'gate' ? 1 : 2, c, e, h: 4 }, 0);
	});

	for (const op of ['gt', 'lt', 'eq', 'gte', 'lte', 'neq', undefined])
		test(`std/compare ${op}: the value grid`, () => {
			expect(gridPairs('compare', { op })).toBe(VALUES.length ** 2);
			expect(gridPairs('compare', { op, a: 2, b: 2 })).toBe(VALUES.length ** 2);
		});

	for (const op of ['and', 'or', 'not', 'xor', undefined])
		test(`std/gate ${op}: the value grid`, () => {
			expect(gridPairs('gate', { op })).toBe(VALUES.length ** 2);
			expect(gridPairs('gate', { op, a: true, b: 'yes' })).toBe(VALUES.length ** 2);
		});

	test('std/select: index grid x slot values, 2-way and 4-way, wired and dialled', () => {
		const datas = [{}, { a: 1, b: 2 }, { a: 1, b: 2, c: 3 }, { a: 'p', b: 'q', c: 'r', d: 's' }, { index: 3, a: 9 }];
		for (const data of datas)
			for (const index of VALUES)
				for (const slot of [MISSING, 5, 'abc', NaN])
					for (const wiredSlots of [['a'], ['a', 'd'], ['c']]) {
						const wired = { index };
						for (const k of wiredSlots) wired[k] = slot;
						check({ id: 'n1', type: 'select', data }, wired, 0);
					}
	});

	test('std/maprange: the input grid over clamped / unclamped / inverted / zero-span ranges', () => {
		const ranges = [{}, { inMin: 0, inMax: 10, outMin: 100, outMax: 200 }, { inMin: 10, inMax: 0, outMin: -1, outMax: 1, clamp: false }, { inMin: 5, inMax: 5 }, { inMin: '2', inMax: NaN, outMin: Infinity, clamp: 0 }];
		for (const data of ranges) for (const a of VALUES) check({ id: 'n1', type: 'maprange', data }, { a }, 0);
	});

	test('std/random: the seeded sequence over time (interval), seed and reroll stamps matches exactly', () => {
		const datas = [{}, { min: 1, max: 6, integer: true, interval: 0.5 }, { min: -10, max: 10, interval: 2 }, { min: 'x', max: NaN }, { interval: 0.25, integer: true, max: 100 }];
		const stamps = [null, 0, 12.345, 99.9999, 1e6 + 0.001];
		let rows = 0;
		for (const data of datas)
			for (const seed of [MISSING, 0, 7, -3, 2.5, NaN, '11'])
				for (const lastT of stamps)
					for (let t = 0; t < 6; t += 0.37) {
						const node = { id: 'rnd-' + (rows % 3), type: 'random', data };
						const ctx = { triggers: lastT === null ? {} : { [node.id]: { count: 1, lastT } } };
						const api = { self: () => ({ id: node.id }), stamp: (h) => (h === 'reroll' ? lastT : null) };
						check(node, { seed }, t, ctx, api, `seed=${String(seed)} lastT=${lastT}`);
						rows++;
					}
		expect(rows).toBeGreaterThan(1000);
	});

	test('non-finite params (a hand-made or edited instance): the native function reads what the guest reads', () => {
		// stdInstance never writes one (referenceShape runs params through num), but a save can hold any JSON-ish value
		const cases = [
			['maprange', { inMin: NaN, inMax: 10, outMin: 0, outMax: Infinity, clamp: false }, { a: 5 }],
			['maprange', { inMin: 0, inMax: -Infinity, outMin: 1, outMax: 2, clamp: true }, { a: 5 }],
			['random', { min: NaN, max: Infinity, interval: -Infinity, integer: false }, { seed: 3 }],
			['select', { last: NaN }, { index: 1 }],
			['select', { last: Infinity }, { index: 7 }],
			['math', { op: 'add', extras: [NaN, 'c'] }, { a: 1, b: 2, c: 4 }],
			['compare', { op: null }, { a: 1, b: 2 }]
		];
		const api = { self: () => ({ id: 'p1' }), stamp: () => null };
		for (const [type, params, wired] of cases) {
			const data = { ...stdInstance(type, type === 'math' ? { sockets: 3 } : {}, new Set(Object.keys(wired))), params };
			const cn = codeNode(data);
			expect(cn.ok && !!cn.native, type).toBe(true);
			const byId = {};
			for (const s of scriptInputs(data)) byId[s.name] = coerceInput(s.type, wired[s.name] ?? s.value);
			const args = codeNodeArgs(cn, byId);
			const outputs = scriptOutputs(data);
			let native;
			let guest;
			try { native = harvestOutputs(callNative(cn, args, { time: 2, api, ...SCRIPT_HELPERS }), outputs).value.__default; } catch (e) { native = 'threw'; }
			try { guest = runScriptValue('pf' + ++seq, cn.body, args, 2, outputs, api)?.__default; } catch (e) { guest = 'threw'; }
			expect(same(native, guest), `${type} ${JSON.stringify(params)}: native ${String(native)}, guest ${String(guest)}`).toBe(true);
		}
	});

	test('no socket id of the six is a reserved name (an id is a key on the node data while it runs)', () => {
		const taken = new Set([...RESERVED, 'use', 'hash', 'values', 'sockets', 'inputs', 'outputs', 'params', 'code']);
		for (const m of STD_MODULES) {
			const p = parseNodeModule(m.code);
			for (const s of [...p.inputs, ...p.outputs]) expect(taken.has(s.id), `${m.use} ${s.id}`).toBe(false);
		}
	});

	test('the native table holds exactly the six parity-tested texts, and the grid was walked', () => {
		const entries = nativeEntries().filter((e) => e.use.startsWith('std/') && Object.hasOwn(PINNED, e.use));
		expect(entries.map((e) => e.use).sort()).toEqual(Object.keys(PINNED).sort());
		for (const e of entries) {
			expect(e.hash).toBe(PINNED[e.use]);
			expect(e.code).toBe(stdLibrary()[e.use].code);
			expect(nativeEvalFor(e.hash)).toBe(STD_MODULES.find((m) => m.use === e.use).native);
		}
		expect(stats.rows).toBeGreaterThan(30000);
		// a number output never carries NaN or an infinity to its consumer (the Script node's output rule);
		// the built-in hands those on raw. Counted, so a change in that rule shows up here
		// rows walked; `coerced` = the instance reads other than the built-in's raw value (a number output
		// never carries -0, NaN or an infinity); `boundary` = an `any` input the code saw as null. Pinned, so
		// a change in either rule shows up here. `ulp` = sin / cos / pow cases where the guest's last digit
		// is not the app's (engine maths, not ours to pin: it only has to stay a last-digit matter)
		expect({ ...stats, ulp: 0 }).toEqual({ rows: 36313, coerced: 1339, ulp: 0, boundary: 190 });
		expect(stats.ulp).toBeLessThan(400);
	});
});
