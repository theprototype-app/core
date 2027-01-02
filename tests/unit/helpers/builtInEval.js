// The built-in value nodes' evals, run outside flowRuntime: the harness the parity suites share
// (referenceParity.test.js: reference JS == built-in; stdLibrary.test.js: library module == built-in).
import { nodeEvalOf } from '../../../src/lib/nodes/index.js';
import { socketCount, opFolds, foldMath, foldGate, INPUT_LETTERS } from '../../../src/lib/variadicNodes.js';

/** flowRuntime's num / bool / hashString / mulberry32, verbatim (they are module-private there) */
export const num = (/** @type {any} */ v) => {
	if (Array.isArray(v)) return Number(v[0]) || 0;
	if (typeof v === 'boolean') return v ? 1 : 0;
	const n = Number(v);
	return Number.isFinite(n) ? n : 0;
};
export const bool = (/** @type {any} */ v) => (Array.isArray(v) ? v.length > 0 : typeof v === 'number' ? v !== 0 : !!v);
export const hashString = (/** @type {string} */ s) => {
	let h = 5381;
	for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
	return h >>> 0;
};
export const mulberry32 = (/** @type {number} */ seed) => {
	let t = (seed + 0x6d2b79f5) >>> 0;
	t = Math.imul(t ^ (t >>> 15), t | 1);
	t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

export const MISSING = Symbol('missing');
/** the value grid every input walks */
export const VALUES = [0, 1, -2.5, 7, 0.5, 2, NaN, Infinity, -Infinity, '4', ' 3 ', 'abc', '', true, false, null, [2, 3, 4], [], MISSING];

/**
 * The built-in's value. `wired` maps a handle to its raw value (MISSING = no wire); the rt bag is
 * flowRuntime's helpers for these evals.
 * @param {any} node @param {Record<string, any>} wired @param {number} time @param {any} ctx
 */
export function builtIn(node, wired, time, ctx = { triggers: {} }) {
	const allEdges = Object.entries(wired)
		.filter(([, v]) => v !== MISSING)
		.map(([h]) => ({ id: 'e' + h, source: 'src-' + h, target: node.id, targetHandle: h }));
	const input = (/** @type {string} */ h, /** @type {any} */ fallback) => (h in wired && wired[h] !== MISSING && wired[h] !== undefined ? wired[h] : fallback);
	const rt = /** @type {any} */ ({
		num,
		bool,
		socketCount,
		opFolds,
		foldMath,
		foldGate,
		hashString,
		mulberry32,
		variadicExtras: (/** @type {any} */ n, /** @type {any[]} */ edges, /** @type {any} */ inp) => {
			const has = new Set(edges.filter((e) => e.target === n.id).map((e) => e.targetHandle));
			return INPUT_LETTERS.slice(2, socketCount(n.data))
				.filter((h) => has.has(h))
				.map((h) => inp(h, undefined))
				.filter((v) => v !== undefined);
		}
	});
	const ev = /** @type {any} */ (nodeEvalOf(node.type));
	return ev(node, { d: node.data, input, time, ctx, allNodes: [node], allEdges, seen: new Set() }, rt);
}

/** Object.is, but NaN-safe already; arrays by JSON */
export const same = (/** @type {any} */ a, /** @type {any} */ b) => Object.is(a, b) || (Array.isArray(a) && JSON.stringify(a) === JSON.stringify(b));

