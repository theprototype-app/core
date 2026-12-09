// NODE-14 spike (not for merge): CONV-01 DIRECT. Every value node of the built-in scenes -> a library
// instance in one step; parity against the built-in eval with the node's real data and real wires.
import { test, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { nodeEvalOf } from '../../../src/lib/nodes/index.js';
import { REFERENCE_TYPES } from '../../../src/lib/nodes/reference.js';
import { socketCount, opFolds, foldMath, foldGate, INPUT_LETTERS } from '../../../src/lib/variadicNodes.js';
import { findScenes, readSession, graphsOf, classify } from '../../../scripts/spike-node-shape/inventory.js';
import { buildLibrary, convertDirect, evalInstance, useOf, NO_LIBRARY_FORM, hashOf } from '../../../scripts/spike-node-shape/library.js';
import { parseNodeModule } from '../../../scripts/spike-node-shape/nodeShape.js';
import { rng } from '../../../scripts/spike-node-shape/parityWorld.js';

const num = (v) => { if (Array.isArray(v)) return Number(v[0]) || 0; if (typeof v === 'boolean') return v ? 1 : 0; const n = Number(v); return Number.isFinite(n) ? n : 0; };
const bool = (v) => (Array.isArray(v) ? v.length > 0 : typeof v === 'number' ? v !== 0 : !!v);
const hashString = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h >>> 0; };
const mulberry32 = (seed) => { let t = (seed + 0x6d2b79f5) >>> 0; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const MISSING = Symbol('missing');
const VALUES = [0, 1, -2.5, 7, 0.5, 2, NaN, Infinity, -Infinity, '4', ' 3 ', 'abc', '', true, false, null, [2, 3, 4], [], MISSING];
/** tests/unit/referenceParity.test.js builtIn(), with a trigger log for Random */
function builtIn(node, wired, time, ctx = { triggers: {} }, extraEdges = []) {
	const allEdges = [...Object.entries(wired).filter(([, v]) => v !== MISSING).map(([h]) => ({ id: 'e' + h, source: 'src-' + h, target: node.id, targetHandle: h })), ...extraEdges];
	const input = (h, fallback) => (h in wired && wired[h] !== MISSING && wired[h] !== undefined ? wired[h] : fallback);
	const rt = { num, bool, socketCount, opFolds, foldMath, foldGate, hashString, mulberry32,
		variadicExtras: (n, edges, inp) => { const has = new Set(edges.filter((e) => e.target === n.id).map((e) => e.targetHandle)); return INPUT_LETTERS.slice(2, socketCount(n.data)).filter((h) => has.has(h)).map((h) => inp(h, undefined)).filter((v) => v !== undefined); } };
	return nodeEvalOf(node.type)(node, { d: node.data, input, time, ctx, allNodes: [node], allEdges, seen: new Set() }, rt);
}
const same = (a, b) => Object.is(a, b) || (Array.isArray(a) && JSON.stringify(a) === JSON.stringify(b));
const lib = buildLibrary();

/** all combinations when small, a seeded sample otherwise */
function* wiredCases(handles, seed) {
	if (!handles.length) { yield {}; return; }
	const total = VALUES.length ** handles.length;
	if (total <= 400) { for (let i = 0; i < total; i++) { const w = {}; let k = i; for (const h of handles) { w[h] = VALUES[k % VALUES.length]; k = Math.floor(k / VALUES.length); } yield w; } return; }
	const r = rng(seed);
	for (let i = 0; i < 400; i++) { const w = {}; for (const h of handles) w[h] = VALUES[Math.floor(r() * VALUES.length)]; yield w; }
}
function parityOf(node, handles, seed) {
	const inst = convertDirect(node, new Set(handles), lib);
	let cases = 0; const fails = [];
	for (const w of wiredCases(handles, seed)) for (const time of [1, 12.5]) {
		cases++;
		const want = builtIn(node, w, time);
		const lw = Object.fromEntries(Object.entries(w).map(([h, v]) => [h, v === MISSING ? undefined : v]));
		let got;
		try { got = evalInstance(lib, inst, lw, time).raw; } catch (e) { got = 'THROW ' + e.message; }
		if (!same(want, got) && fails.length < 3) fails.push(`${JSON.stringify(node.data)} wired=${JSON.stringify(lw)}: built-in ${String(want)}, library ${String(got)}`);
	}
	return { inst, cases, fails };
}

test('the library: 7 modules, each parses statically, hash is stable, ids are explicit', () => {
	expect(Object.keys(lib).sort()).toEqual(REFERENCE_TYPES.map((t) => useOf(t)).sort());
	for (const [use, m] of Object.entries(lib)) {
		const p = parseNodeModule(m.code);
		expect(p.ok, use + ' ' + p.error).toBe(true);
		expect(p.problems).toEqual([]);
		expect(p.kind).toBe('value');
		expect(m.hash).toBe(hashOf(m.code));
		expect(buildLibrary()[use].hash).toBe(m.hash);
		for (const s of [...p.inputs, ...p.outputs]) expect(typeof s.id).toBe('string');
	}
	if (process.env.SPIKE_OUT) fs.writeFileSync(process.env.SPIKE_OUT + '/std-library.json', JSON.stringify(lib, null, 1));
});

test('synthetic grid: every library type == its built-in (settings x wires)', () => {
	const sets = {
		math: ['add', 'sub', 'mul', 'div', 'min', 'max', 'mod', 'pow', 'sin', 'cos', 'abs', 'round', 'floor', 'clamp', 'neg', 'nonsense', undefined].flatMap((op) => [{ op }, { op, sockets: 4 }, { op, a: 3, b: -1 }]),
		compare: ['gt', 'lt', 'eq', 'gte', 'lte', 'neq', undefined].map((op) => ({ op })),
		gate: ['and', 'or', 'not', 'xor', undefined].flatMap((op) => [{ op }, { op, sockets: 3 }]),
		select: [{}, { index: 1 }, { c: 5 }, { c: 'x', d: [1] }],
		maprange: [{}, { inMin: 2, inMax: 2 }, { inMin: -1, inMax: 3, outMin: 10, outMax: -10, clamp: false }]
	};
	const handlesOf = { math: (d) => ['a', 'b', ...(d.sockets ? ['c', 'd'] : [])], compare: () => ['a', 'b'], gate: (d) => ['a', 'b', ...(d.sockets ? ['c'] : [])], select: (d) => ['index', 'a', 'b', ...('c' in d ? ['c'] : [])], maprange: () => ['a'] };
	const out = {};
	for (const [type, list] of Object.entries(sets)) {
		let cases = 0; const fails = [];
		list.forEach((data, i) => { const r = parityOf({ id: 'n1', type, data }, handlesOf[type](data), 7 + i); cases += r.cases; fails.push(...r.fails); });
		out[type] = { settings: list.length, cases, fails };
		expect(fails, type).toEqual([]);
	}
	// Random: needs the node id + the reroll stamp through api (the two things a code node gets from its host)
	let rc = 0;
	for (const data of [{}, { min: -5, max: 5, interval: 2 }, { min: 0, max: 100, integer: true, interval: 0.5 }])
		for (const seed of [0, 3, '4', NaN, MISSING]) for (const lastT of [null, 0, 12.345, 1e6 + 0.001]) for (const t of [0, 0.49, 0.5, 7.3, 3600]) {
			const node = { id: 'rnd-' + (rc % 3), type: 'random', data };
			const ctx = { triggers: lastT === null ? {} : { [node.id]: { count: 1, lastT } } };
			const want = builtIn(node, { seed }, t, ctx);
			const inst = convertDirect(node, new Set(['seed']), lib);
			const got = evalInstance(lib, inst, { seed: seed === MISSING ? undefined : seed }, t, { self: () => ({ id: node.id }), stamp: (h) => (h === 'reroll' ? lastT : null) }).raw;
			expect(got, `random ${JSON.stringify(data)} seed=${String(seed)} lastT=${lastT} t=${t}`).toBe(want);
			rc++;
		}
	out.random = { settings: 3, cases: rc, fails: [] };
	if (process.env.SPIKE_OUT) fs.writeFileSync(process.env.SPIKE_OUT + '/conv01-synthetic.json', JSON.stringify(out, null, 1));
});

const root = process.env.SPIKE_SCENES;
test.skipIf(!root)('42 scenes: every value node, direct conversion, parity with real data + real wires', () => {
	const perScene = []; const perType = {}; const failures = []; const usedModules = new Set(); let edgesChanged = 0;
	for (const f of findScenes(root)) {
		const scene = path.relative(root, path.dirname(f));
		const row = { scene, value: 0, converted: 0, parity: 0, cases: 0, none: {} };
		for (const g of graphsOf(readSession(f))) for (const n of g.nodes) {
			if (classify(n.type) !== 'value') continue;
			row.value++;
			const t = (perType[n.type] ??= { nodes: 0, converted: 0, parity: 0, cases: 0, reason: '' });
			t.nodes++;
			const handles = [...new Set(g.edges.filter((e) => e.target === n.id && e.targetHandle).map((e) => e.targetHandle))];
			if (!REFERENCE_TYPES.includes(n.type)) { row.none[n.type] = (row.none[n.type] ?? 0) + 1; t.reason = NO_LIBRARY_FORM[n.type] ?? 'NOT CLASSIFIED'; continue; }
			const r = parityOf(n, handles, hashString(scene + n.id));
			row.converted++; t.converted++; row.cases += r.cases; t.cases += r.cases;
			usedModules.add(r.inst.data.use);
			// edges untouched: every wire into the node lands on a live socket id; every wire out of it uses the first output
			for (const e of g.edges) {
				if (e.target === n.id && e.targetHandle && !r.inst.data.sockets.in.includes(e.targetHandle)) { edgesChanged++; failures.push({ scene, id: n.id, type: n.type, why: 'wire into `' + e.targetHandle + '` has no socket' }); }
				if (e.source === n.id && e.sourceHandle && !r.inst.data.sockets.out.includes(e.sourceHandle)) { edgesChanged++; failures.push({ scene, id: n.id, type: n.type, why: 'wire out of `' + e.sourceHandle + '` has no socket' }); }
			}
			if (r.fails.length) failures.push({ scene, id: n.id, type: n.type, why: r.fails[0] });
			else { row.parity++; t.parity++; }
		}
		perScene.push(row);
	}
	const out = { perScene, perType, failures, usedModules: [...usedModules], edgesChanged,
		embedBytes: Object.fromEntries([...usedModules].map((u) => [u, lib[u].code.length])) };
	fs.writeFileSync(process.env.SPIKE_OUT + '/conv01-direct.json', JSON.stringify(out, null, 1));
	expect(Object.values(perType).filter((t) => t.reason === 'NOT CLASSIFIED')).toEqual([]);
});
