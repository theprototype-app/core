// NODE-14 spike (not for merge) step 6: per-pull cost of a value node, three ways:
//   built-in  = the registry eval (today's graph eval)
//   guest     = the same reference code as a Script value node in the QuickJS guest (today's code node)
//   realm     = the library module's eval called in the page realm (what a hash-verified FIRST-PARTY module could do)
// Runs only with SPIKE_BENCH=1 (a timing: run it alone).
import { test, beforeAll } from 'vitest';
import fs from 'node:fs';
import { nodeEvalOf } from '../../../src/lib/nodes/index.js';
import { referenceShape } from '../../../src/lib/nodes/reference.js';
import { convertedCode } from '../../../src/lib/nodes/convertCode.js';
import { coerceInput, harvestOutputs, SCRIPT_HELPERS } from '../../../src/lib/scriptIO.js';
import { socketCount, opFolds, foldMath, foldGate, INPUT_LETTERS } from '../../../src/lib/variadicNodes.js';
import { loadSandbox } from '../../../src/lib/sandbox/engine.js';
import { compileInGuest, runValueInGuest } from '../../../src/lib/sandbox/scripts.js';
import { buildLibrary, convertDirect } from '../../../scripts/spike-node-shape/library.js';
import { compileNode } from '../../../scripts/spike-node-shape/nodeShape.js';

const num = (v) => { if (Array.isArray(v)) return Number(v[0]) || 0; if (typeof v === 'boolean') return v ? 1 : 0; const n = Number(v); return Number.isFinite(n) ? n : 0; };
const bool = (v) => (Array.isArray(v) ? v.length > 0 : typeof v === 'number' ? v !== 0 : !!v);
const hashString = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h >>> 0; };
const mulberry32 = (seed) => { let t = (seed + 0x6d2b79f5) >>> 0; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const rt = { num, bool, socketCount, opFolds, foldMath, foldGate, hashString, mulberry32,
	variadicExtras: (n, edges, inp) => { const has = new Set(edges.filter((e) => e.target === n.id).map((e) => e.targetHandle)); return INPUT_LETTERS.slice(2, socketCount(n.data)).filter((h) => has.has(h)).map((h) => inp(h, undefined)).filter((v) => v !== undefined); } };

const CASES = [
	['math add', { type: 'math', data: { op: 'add', a: 1, b: 2 } }, ['a', 'b']],
	['math sin', { type: 'math', data: { op: 'sin', a: 0, b: 2 } }, ['a']],
	['math add x4', { type: 'math', data: { op: 'add', sockets: 4 } }, ['a', 'b', 'c', 'd']],
	['compare gt', { type: 'compare', data: { op: 'gt' } }, ['a', 'b']],
	['gate and', { type: 'gate', data: { op: 'and' } }, ['a', 'b']],
	['select', { type: 'select', data: { a: 1, b: 2 } }, ['index']],
	['maprange', { type: 'maprange', data: { inMin: 0, inMax: 10, outMin: -1, outMax: 1 } }, ['a']],
	['random', { type: 'random', data: { min: 0, max: 10, interval: 0.5 } }, ['seed']]
];
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
function time(fn, iters, rounds = 7) {
	for (let i = 0; i < Math.min(iters, 2000); i++) fn(i); // warm
	const out = [];
	for (let r = 0; r < rounds; r++) { const t0 = performance.now(); for (let i = 0; i < iters; i++) fn(i); out.push(((performance.now() - t0) * 1e6) / iters); }
	return median(out); // ns per call
}

beforeAll(async () => { await loadSandbox(); });

test.skipIf(!process.env.SPIKE_BENCH)('per-pull cost: built-in vs guest vs realm', () => {
	const lib = buildLibrary();
	const rows = [];
	let sink = 0;
	CASES.forEach(([label, n, handles], ci) => {
		const node = { id: 'bench-' + ci, ...n };
		const allEdges = handles.map((h) => ({ id: 'e' + h, source: 's' + h, target: node.id, targetHandle: h }));
		const wiredAt = (i) => (i % 97) * 0.37 - 5;
		const ev = nodeEvalOf(node.type);
		const ctx = { triggers: {} };
		let tick = 0;
		const input = (h, fallback) => (handles.includes(h) ? wiredAt(tick) : fallback);
		const env = { d: node.data, input, time: 0, ctx, allNodes: [node], allEdges, seen: new Set() };
		const builtIn = time((i) => { tick = i; env.time = i * 0.011; sink += Number(ev(node, env, rt)) || 0; }, 200000);

		const shape = referenceShape(node.type, node.data, new Set(handles));
		const api = { self: () => ({ id: node.id }), stamp: () => null };
		const mk = (i) => { const inputs = {}; for (const s of shape.inputs) inputs[s.name] = coerceInput(s.type, handles.includes(s.name) ? wiredAt(i) : s.value); return inputs; };
		const key = 'bench' + ci;
		const err = compileInGuest(key, 'value', '"use strict";\n' + convertedCode(node.type, shape.params));
		if (err) throw new Error(label + ': ' + err);
		let guestOk = true;
		const first = runValueInGuest(key, mk(1), 0.011, api);
		if (!first || !(shape.outputs[0].name in first)) guestOk = false;
		const guest = guestOk ? time((i) => { const r = runValueInGuest(key, mk(i), i * 0.011, api); sink += Number(harvestOutputs(r, shape.outputs).value.__default) || 0; }, 4000) : NaN;

		const inst = convertDirect(node, new Set(handles), lib);
		const c = compileNode(lib[inst.data.use].code);
		const params = { ...c.def.params, ...inst.data.params };
		const bag = { time: 0, api, ...SCRIPT_HELPERS };
		const realm = time((i) => { bag.time = i * 0.011; sink += Number(harvestOutputs(c.def.eval(mk(i), params, bag), shape.outputs).value.__default) || 0; }, 200000);
		rows.push({ label, builtIn: Math.round(builtIn), guest: Math.round(guest), realm: Math.round(realm), guestX: Math.round(guest / builtIn), realmX: +(realm / builtIn).toFixed(1) });
	});
	fs.writeFileSync(process.env.SPIKE_OUT + '/cost-bench.json', JSON.stringify({ node: process.version, sink: sink > 0, rows }, null, 1));
}, 600000);
