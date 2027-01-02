// @ts-nocheck — partial payload fixtures and scene files as plain JSON
// CONV-01, the convert step (nodes/library/convertStep.js, the door's U08): a math / compare / gate /
// select / maprange / random graph node becomes an INSTANCE of its standard-library module.
//   - the shape: same id, same wires, use + hash pin + params + values by socket id, convertedFrom;
//   - the rules of a step: pure, twice = once, order-independent (two peers write the same bytes);
//   - the corpus: after the step no built-in scene holds a graph node of the six types, every
//     instance verifies, no edge changed;
//   - parity per CONVERTED NODE: each one, with its real data and its real wires, reads what the
//     built-in it replaces reads, over the value grid on every wired handle (native and guest).
import { describe, test, expect, beforeAll } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';
import { openPayload } from '../../src/lib/format/open.js';
import { upgradePayload, UPGRADE_STEPS, LIBRARY_TYPES, hasLibraryTypes, setLibraryConvert } from '../../src/lib/format/upgrades.js';
import { setNodeLibrary, ensureCodeNodes, convertToLibrary, graphNodes } from '../../src/lib/nodes/library/libraryState.js';
import { verifyEmbed } from '../../src/lib/nodes/library/nodeLibrary.js';
import { STD_TYPES, stdLibrary, stdUseOf } from '../../src/lib/nodes/library/std.js';
import { convertPayload, convertGraph, convertNode } from '../../src/lib/nodes/library/convertStep.js';
import { codeNode, codeNodeArgs, callNative, guestPlain, scriptInputs, scriptOutputs, harvestOutputs, coerceInput, coerceOutput, SCRIPT_HELPERS } from '../../src/lib/scriptIO.js';
import { runScriptValue } from '../../src/lib/scriptRuntime.js';
import { loadSandbox, foreignFrame, resumeForeign, foreignSlot, foreignSettled, ELSEWHERE } from '../../src/lib/sandbox/engine.js';
import { convertedFromOk } from '../../src/lib/sceneSchema.js';
import { cleanFlowNode } from '../../src/lib/flowClean.js';
import { conversionState } from '../../src/lib/nodes/convertState.js';
import { VALUES, MISSING, builtIn, same } from './helpers/builtInEval.js';

const APPLY = { apply: true };
const TESTS = fileURLToPath(new URL('..', import.meta.url));
const sceneFiles = (dir) => readdirSync(dir).sort().flatMap((name) => {
	const full = join(dir, name);
	return statSync(full).isDirectory() ? sceneFiles(full) : name.endsWith('.tpscene') ? [full] : [];
});
const key = (file) => relative(TESTS, file).split(sep).join('/');
const FILES = [...sceneFiles(join(TESTS, 'fixtures')), ...sceneFiles(join(TESTS, 'e2e', 'fixtures'))];
const sessionText = (file) => strFromU8(unzipSync(readFileSync(file), { filter: (f) => f.name === 'session.json' })['session.json']);
const freezeDeep = (v) => {
	if (v && typeof v === 'object') {
		Object.values(v).forEach(freezeDeep);
		Object.freeze(v);
	}
	return v;
};
const isSix = (n) => STD_TYPES.includes(n?.type);
const node = (id, type, data = {}, extra = {}) => ({ id, type, position: { x: 10, y: 20 }, data: { type, ...data }, ...extra });
const edge = (source, target, targetHandle, sourceHandle) => ({ id: `${source}-${target}-${targetHandle}`, source, target, targetHandle, ...(sourceHandle ? { sourceHandle } : {}) });
/** one of each type, wired from two constants, with a consumer on an unnamed source handle */
const scene = () => ({
	format: 1,
	appVersion: '1.99.0',
	objects: [],
	graphs: {
		scene: {
			nodes: [
				node('n1', 'number', { value: 3 }),
				node('n2', 'number', { value: 4 }),
				node('m', 'math', { op: 'mul', a: 2, b: 5, label: 'Area' }, { class: 'tint-2', v: 3 }),
				node('c', 'compare', { op: 'lt', a: 1, b: 2 }),
				node('g', 'gate', { op: 'xor', a: true, b: false, muted: true }),
				node('s', 'select', { index: 1, a: 'x', b: 'y' }),
				node('r', 'maprange', { inMin: 0, inMax: 10, outMin: 0, outMax: 100, clamp: false, a: 5 }),
				node('d', 'random', { min: 1, max: 6, integer: true, seed: 7 }),
				node('h', 'hudtext', { text: 'x' })
			],
			edges: [edge('n1', 'm', 'a'), edge('n2', 'm', 'b'), edge('m', 'c', 'a'), edge('c', 'g', 'a'), edge('n1', 's', 'index'), edge('n2', 's', 'c'), edge('m', 'r', 'a'), edge('s', 'h', 'value')]
		},
		'obj-1': { nodes: [node('m', 'math', { op: 'add', a: 1, b: 1 })], edges: [] }
	}
});

beforeAll(async () => {
	await loadSandbox();
	foreignSlot(ELSEWHERE); // code not marked as made here: its own engine
	await foreignSettled();
	await ensureCodeNodes(); // the library chunk: from here on the door's U08 is live
});

describe('CONV-01: the step in the registry', () => {
	test('U08 is an apply step by shape, and the door knows the same six types the library ships', () => {
		const step = UPGRADE_STEPS.find((s) => s.id === 'U08-library-instances');
		expect([step.minor, step.since, step.when]).toEqual(['shape', '2.0.0', 'apply']);
		expect([...LIBRARY_TYPES]).toEqual([...STD_TYPES]);
		expect(hasLibraryTypes(scene())).toBe(true);
		expect(hasLibraryTypes({ objects: [], nodes: [node('a', 'math')] })).toBe(true);
		expect(hasLibraryTypes({ objects: [], graphs: { scene: { nodes: [node('h', 'hudtext')], edges: [] } } })).toBe(false);
		expect(hasLibraryTypes(null)).toBe(false);
	});
	test('a file that is only read keeps its nodes; opened as the scene they become instances', () => {
		const p = scene();
		expect(openPayload(JSON.stringify(p)).graphs.scene.nodes.filter(isSix).length).toBe(6);
		const opened = upgradePayload(p, APPLY);
		expect([...graphNodes(opened.graphs)].filter(isSix)).toEqual([]);
		expect(Object.keys(opened.nodeLibrary)).toEqual(['std/compare@1.0.0', 'std/gate@1.0.0', 'std/maprange@1.0.0', 'std/math@1.0.0', 'std/random@1.0.0', 'std/select@1.0.0']);
	});
	test('before the library chunk is in, the step leaves the payload alone (the same object)', () => {
		setLibraryConvert(null);
		const p = scene();
		const ran = [];
		expect(upgradePayload(p, { apply: true, ran }).graphs.scene.nodes.filter(isSix).length).toBe(6);
		expect(ran.includes('U08-library-instances')).toBe(false);
		setLibraryConvert(convertPayload);
	});
	test('a restored draft takes the same step (convertToLibrary), and one without such a node is the same object', async () => {
		const draft = { graphs: scene().graphs };
		const out = await convertToLibrary(draft);
		expect(JSON.stringify(out)).toBe(JSON.stringify(convertPayload(draft)));
		expect(Object.keys(out.nodeLibrary).length).toBe(6);
		const plain = { graphs: { scene: { nodes: [node('h', 'hudtext')], edges: [] } } };
		expect(await convertToLibrary(plain)).toBe(plain);
	});
});

describe('CONV-01: what a node becomes', () => {
	test('same id, position and class; type script; use + hash pin + params + values by socket id + live sockets; no code', () => {
		const out = convertPayload(scene());
		const m = out.graphs.scene.nodes.find((n) => n.id === 'm');
		expect(m).toEqual({
			id: 'm',
			type: 'script',
			position: { x: 10, y: 20 },
			class: 'tint-2',
			data: {
				label: 'Area',
				type: 'script',
				use: 'std/math@1.0.0',
				hash: stdLibrary()['std/math@1.0.0'].hash,
				params: { op: 'mul', extras: [] },
				values: { a: 2, b: 5 },
				sockets: { in: ['a', 'b'], out: ['out'] },
				convertedFrom: { type: 'math', v: 3 }
			}
		});
		for (const n of out.graphs.scene.nodes.filter((x) => x.data.use)) {
			expect(n.data.code).toBeUndefined();
			expect(n.data.use).toBe(stdUseOf(n.data.convertedFrom.type));
			expect('v' in n).toBe(false);
		}
	});
	test('the card keys ride along (label, muted, collapsed); a node without a label takes its module name', () => {
		const nodes = convertPayload(scene()).graphs.scene.nodes;
		const by = (id) => nodes.find((n) => n.id === id).data;
		expect(by('g').muted).toBe(true);
		expect([by('c').label, by('g').label, by('s').label, by('r').label, by('d').label]).toEqual(['Compare', 'Gate', 'Select', 'Map Range', 'Random']);
		expect(by('c').convertedFrom).toEqual({ type: 'compare', v: 1 });
	});
	test("Select keeps the slots in use: a wired c is a live socket, and the node's own wires decide (per graph)", () => {
		const s = convertPayload(scene()).graphs.scene.nodes.find((n) => n.id === 's').data;
		expect(s.sockets.in).toEqual(['index', 'a', 'b', 'c']);
		expect(s.params).toEqual({ last: 2 });
		expect(s.values).toEqual({ index: 1, a: 'x', b: 'y', c: 0 });
	});
	test('no edge changes: every graph keeps its very edge list, and every other node is the same object', () => {
		const p = scene();
		const out = convertPayload(p);
		for (const id of Object.keys(p.graphs)) expect(out.graphs[id].edges).toBe(p.graphs[id].edges);
		for (const id of ['n1', 'n2', 'h']) expect(out.graphs.scene.nodes.find((n) => n.id === id)).toBe(p.graphs.scene.nodes.find((n) => n.id === id));
	});
	test('every instance verifies against the embedded map, and the mark passes the schema and the node cleaner', () => {
		const out = convertPayload(scene());
		const all = [...graphNodes(out.graphs)];
		const verdict = verifyEmbed(out.nodeLibrary, all);
		expect(Object.values(verdict.entries).every((v) => v === 'ok')).toBe(true);
		const instances = all.filter((n) => n.data.use);
		expect(instances.length).toBe(7);
		for (const n of instances) {
			expect(verdict.instances[n.id]).toBe('ok');
			expect(convertedFromOk(n.data.convertedFrom, true)).toBe(true);
			expect(convertedFromOk(n.data.convertedFrom)).toBe(false); // the bare mark is an instance's only
			expect(cleanFlowNode(n)).toBe(n);
			expect(conversionState(n, out.graphs.scene)).toBe(null); // one way: no Convert back, no "edited"
		}
		expect(convertedFromOk({ type: 'math', v: 1, extra: 1 }, true)).toBe(false);
		expect(convertedFromOk({ type: 'math', code: 'x' }, true)).toBe(false); // a Convert to code mark still needs both halves
	});
	test('a file from before the graphs map: its top-level nodes convert in place', () => {
		const p = { format: 1, objects: [], nodes: [node('m', 'math', { op: 'add', a: 1, b: 2 })], edges: [] };
		const out = convertPayload(p);
		expect(out.nodes[0].data.use).toBe('std/math@1.0.0');
		expect(out.edges).toBe(p.edges);
		expect(Object.keys(out.nodeLibrary)).toEqual(['std/math@1.0.0']);
	});
	test('not one of the six, or junk: null / the same object', () => {
		expect(convertNode(node('h', 'hudtext'), new Set(), {})).toBe(null);
		expect(convertNode(node('x', 'script', { code: 'return 1' }), new Set(), {})).toBe(null);
		expect(convertNode(null, new Set(), {})).toBe(null);
		for (const junk of [null, 3, 'x', { objects: [] }, { objects: [], graphs: [] }, { objects: [], graphs: { scene: null } }, { objects: [], graphs: { scene: { nodes: [null, 3, {}] } } }]) expect(convertPayload(junk)).toBe(junk);
		const uses = new Set();
		const g = { nodes: [node('h', 'hudtext')], edges: [] };
		expect(convertGraph(g, {}, uses)).toBe(g);
	});
});

describe('CONV-01: the rules of a step', () => {
	test('pure: a deep-frozen payload converts without a write', () => {
		const p = freezeDeep(scene());
		const before = JSON.stringify(p);
		expect(convertPayload(p)).not.toBe(p);
		expect(JSON.stringify(p)).toBe(before);
	});
	test('twice = once: the second run returns the same object, a re-parsed copy the same bytes', () => {
		const once = upgradePayload(scene(), APPLY);
		expect(upgradePayload(once, APPLY)).toBe(once);
		expect(convertPayload(once)).toBe(once);
		const bytes = JSON.stringify(once);
		expect(JSON.stringify(upgradePayload(JSON.parse(bytes), APPLY))).toBe(bytes);
	});
	test('order-independent: two peers that walk the graphs and nodes in another order write the same nodeLibrary bytes', () => {
		const a = scene();
		const b = scene();
		b.graphs = { 'obj-1': b.graphs['obj-1'], scene: { ...b.graphs.scene, nodes: [...b.graphs.scene.nodes].reverse() } };
		const A = convertPayload(a);
		const B = convertPayload(b);
		expect(JSON.stringify(B.nodeLibrary)).toBe(JSON.stringify(A.nodeLibrary));
		const sorted = (p) => JSON.stringify([...p.graphs.scene.nodes].sort((x, y) => (x.id < y.id ? -1 : 1)));
		expect(sorted(B)).toBe(sorted(A));
	});
	test('only the modules in use are embedded, each once; what the scene already holds is kept', () => {
		const own = { 'my/thing@1.0.0': { code: 'x', hash: 'sha256-x' } };
		const p = { objects: [], nodeLibrary: own, graphs: { scene: { nodes: [node('a', 'math'), node('b', 'math'), node('c', 'gate')], edges: [] } } };
		const out = convertPayload(p);
		expect(Object.keys(out.nodeLibrary)).toEqual(['my/thing@1.0.0', 'std/gate@1.0.0', 'std/math@1.0.0']);
		expect(out.nodeLibrary['my/thing@1.0.0']).toEqual(own['my/thing@1.0.0']);
		expect(out.nodeLibrary['std/math@1.0.0']).toEqual(stdLibrary()['std/math@1.0.0']);
	});
	test('a scene that holds the module key with OTHER text: that type is left a graph node (never pinned to an untested text)', () => {
		const other = { 'std/math@1.0.0': { code: 'export default node({ lib: "std/math", version: "1.0.0", eval() { return { out: 1 }; } });\n', hash: 'sha256-other' } };
		const p = { objects: [], nodeLibrary: other, graphs: { scene: { nodes: [node('a', 'math'), node('c', 'gate')], edges: [] } } };
		const out = convertPayload(p);
		expect(out.graphs.scene.nodes.map((n) => n.type)).toEqual(['math', 'script']);
		expect(out.nodeLibrary['std/math@1.0.0']).toEqual(other['std/math@1.0.0']);
		expect(convertPayload(out)).toBe(out);
		// the very same text is fine: the instance pins what the scene holds
		const same1 = { objects: [], nodeLibrary: { 'std/math@1.0.0': stdLibrary()['std/math@1.0.0'] }, graphs: { scene: { nodes: [node('a', 'math')], edges: [] } } };
		expect(convertPayload(same1).graphs.scene.nodes[0].type).toBe('script');
	});
});

// ---- the corpus -------------------------------------------------------------------------------

/** one pull of a converted instance, as the Script node's eval takes it (logic.js + flowRuntime.runCodeNodeValue) */
let seq = 0;
function pull(data, wired, time) {
	const cn = codeNode(data);
	if (!cn?.ok) throw new Error('does not resolve: ' + (cn?.reason ?? 'not a code node'));
	if (!cn.native) throw new Error('the pinned hash is not in the native table');
	const byId = {};
	for (const s of scriptInputs(data)) {
		const raw = s.name in wired && wired[s.name] !== MISSING && wired[s.name] !== undefined ? wired[s.name] : s.value;
		byId[s.name] = coerceInput(s.type, raw);
	}
	const args = codeNodeArgs(cn, byId);
	const outputs = scriptOutputs(data);
	const native = harvestOutputs(callNative(cn, args, { time, api: null, ...SCRIPT_HELPERS }), outputs);
	if (native.problems.length) throw new Error('native: ' + native.problems.join('; '));
	foreignFrame(); // each case is a frame of its own (code made elsewhere has a time budget per frame and task)
	resumeForeign(ELSEWHERE); // (and on a loaded machine a slow one is not held against the next)
	const guest = runScriptValue('cv' + (++seq % 400), cn.body, args, time, outputs, null);
	return { native: native.value.__default, guest: guest?.__default, type: outputs[0].type, any: scriptInputs(data).filter((x) => x.type === 'any').map((x) => x.name) };
}
const ULP_OPS = new Set(['sin', 'cos', 'pow']);
const nearly = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= Math.abs(a) * 2 ** -51;

describe('CONV-01 over the save corpus (42 built-in scenes + the fixtures)', () => {
	const totals = { files: 0, converted: 0, byFile: {}, byType: {}, bytes: 0, cases: 0, paper: 0, ulp: 0 };

	test.each(FILES.map((f) => [key(f), f]))('%s', (name, file) => {
		const text = sessionText(file);
		const read = openPayload(text);
		const stepsBefore = UPGRADE_STEPS.filter((s) => s.id !== 'U08-library-instances');
		const before = upgradePayload(read, { apply: true, steps: stepsBefore });
		const opened = upgradePayload(read, APPLY);
		const olds = [...graphNodes(before.graphs)].filter(isSix);
		const all = [...graphNodes(opened.graphs)];

		// zero graph nodes of the six types; one instance per old node, under the same id
		expect(all.filter(isSix), name + ': a graph node of the six types is left').toEqual([]);
		const made = all.filter((n) => n.data?.convertedFrom && n.data.use);
		expect(made.length).toBe(olds.length);
		// no edge changed, no node added or lost
		for (const [id, g] of Object.entries(before.graphs ?? {})) {
			expect(opened.graphs[id].edges, name + ': edges of ' + id).toEqual(g.edges);
			expect(opened.graphs[id].nodes.map((n) => n.id)).toEqual(g.nodes.map((n) => n.id));
		}
		// every instance verifies; only modules in use are embedded
		const verdict = verifyEmbed(opened.nodeLibrary ?? {}, all);
		expect(Object.values(verdict.entries).every((v) => v === 'ok')).toBe(true);
		for (const n of made) expect(verdict.instances[n.id], name + ' ' + n.id).toBe('ok');
		if (!olds.length) {
			expect(opened.nodeLibrary).toEqual(before.nodeLibrary);
			return;
		}
		expect(Object.keys(opened.nodeLibrary).sort()).toEqual([...new Set(made.map((n) => n.data.use))].sort());

		// parity per converted node: its real data, its real wires; every wired handle walks the grid
		setNodeLibrary(opened.nodeLibrary);
		for (const [gid, g] of Object.entries(before.graphs)) {
			for (const old of g.nodes.filter(isSix)) {
				const inst = opened.graphs[gid].nodes.find((n) => n.id === old.id);
				const handles = [...new Set(g.edges.filter((e) => e.target === old.id && e.targetHandle).map((e) => e.targetHandle))];
				const base = Object.fromEntries(handles.map((h) => [h, 1]));
				const rows = [base];
				for (const h of handles) for (const v of VALUES) rows.push({ ...base, [h]: v === MISSING ? undefined : v });
				// two wired handles also walk the grid against each other (a x b: where a fold or a compare can differ)
				const val = (v) => (v === MISSING ? undefined : v);
				for (let i = 0; i < handles.length; i++) for (let j = i + 1; j < handles.length; j++) for (const a of VALUES) for (const b of VALUES) rows.push({ ...base, [handles[i]]: val(a), [handles[j]]: val(b) });
				for (const wired of rows)
					for (const time of [0, 12.34]) {
						const got = pull(inst.data, wired, time);
						const where = () => `${name} ${gid}/${old.id} ${old.type} ${JSON.stringify(old.data)} ${JSON.stringify(wired, (k, v) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v))} t=${time}`;
						// the built-in's value under the Script node's two rules (plain data over the boundary, the output's type)
						const plain = { ...wired };
						for (const h of got.any) if (typeof plain[h] === 'number') plain[h] = guestPlain(plain[h]);
						const want = coerceOutput(got.type, guestPlain(builtIn(old, plain, time)));
						if (!same(want, got.native)) throw new Error(`${where()}: built-in ${String(want)}, instance ${String(got.native)}`);
						if (!same(got.native, got.guest)) {
							if (old.type === 'math' && ULP_OPS.has(old.data.op) && nearly(got.native, got.guest)) totals.ulp++;
							else throw new Error(`${where()}: native ${String(got.native)}, guest ${String(got.guest)}`);
						}
						if (!same(builtIn(old, wired, time), got.native)) totals.paper++;
						totals.cases++;
					}
				totals.byType[old.type] = (totals.byType[old.type] ?? 0) + 1;
			}
		}
		totals.files++;
		totals.converted += olds.length;
		totals.byFile[name] = olds.length;
		totals.bytes += Object.values(opened.nodeLibrary).reduce((n, m) => n + m.code.length, 0);
	});

	test('the built-in content: 70 nodes in 2 scenes (stars-room 55, jam-room 15), 4 modules', () => {
		expect(totals.byFile).toEqual({ 'fixtures/builtin-1.96/games/jam-room/scene.tpscene': 15, 'fixtures/builtin-1.96/games/stars-room/scene.tpscene': 55 });
		expect(totals.byType).toEqual({ math: 30, select: 30, compare: 6, gate: 4 });
		expect(totals.cases).toBeGreaterThan(20000);
		console.log(`CONV-01 corpus: ${totals.converted} nodes in ${totals.files} files, ${totals.cases} parity cases (${totals.paper} where the raw built-in value differs on paper: -0 / NaN / infinity on a number output, NaN on an any socket; ${totals.ulp} last-digit native/guest), ${totals.bytes} bytes embedded`);
	});
});
