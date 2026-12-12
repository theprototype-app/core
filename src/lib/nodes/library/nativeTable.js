// LIB-01 (b): native by hash. `hash -> native eval` for library modules whose EXACT text the app
// knows. An instance whose pinned hash is here is evaluated by the app's own function (what a
// built-in costs); any other hash (a newer version, a detached or edited node, a person's own node)
// runs in the sandbox guest. Nothing between: text from a save is never run in the page realm.
//
// The rule that keeps two peers equal: an entry may only be added together with the module text it
// stands for, and the parity suite (tests/unit/nodeLibraryNative.test.js) runs that text against the
// native function. `registerNative` recomputes the hash from the text, so a table entry cannot
// name a hash whose text was not given.
import { hashOf } from './nodeLibrary.js';
import { canonical } from './nodeModule.js';

/** @typedef {(inputs: Record<string, any>, params: Record<string, any>, ctx: { time: number, api: any, dist: Function, lerp: Function, clamp: Function }) => any} NativeEval */

/** @type {Map<string, { use: string, code: string, fn: NativeEval }>} */
const table = new Map();

/**
 * Register the native side of one library module. `fn` takes what the module's `eval` takes
 * (inputs by NAME, params, ctx) and returns what it returns (outputs by NAME).
 * @param {string} use `lib@version` @param {string} code the module text @param {NativeEval} fn @returns {string} the hash
 */
export function registerNative(use, code, fn) {
	const text = canonical(code);
	const hash = hashOf(text);
	table.set(hash, { use, code: text, fn });
	changed?.();
	return hash;
}

/** @type {(() => void) | null} */
let changed = null;
/** LIB-03: the palette lists what this table holds, so it hears when a module arrives (the standard library's chunk, a test) @param {() => void} fn */
export function onNativeChange(fn) {
	changed = fn;
}

/** @param {string} hash @returns {NativeEval | null} */
export const nativeEvalFor = (hash) => table.get(hash)?.fn ?? null;

/** every entry, for the parity suite: the table may not hold a hash whose text is not parity-tested */
export const nativeEntries = () => [...table].map(([hash, e]) => ({ hash, ...e }));

/** tests only @param {string} hash */
export function forgetNative(hash) {
	table.delete(hash);
	changed?.();
}
