// LIB-02: the STANDARD LIBRARY v1. Six modules at 1.0.0: std/math, std/compare, std/gate,
// std/select, std/maprange, std/random. Each is the built-in's reference JS as one node({...})
// module (socket ids = the built-in's handle names, params with the built-in's defaults); the
// library id of a converted type is `std/<old type name>`.
//
// The texts and their native functions come from std.generated.js (scripts/gen-std-library.mjs).
// Loading this file fills the native table, so an instance that pins one of these exact texts is
// evaluated by the app; any other text runs in the sandbox guest. It rides the parser half
// (codeNodes.js): no node({...}) node resolves before the table is filled, and the library is in
// the offline cache with the rest of the build.
//
// The save stays the authority: a scene runs the entry IT carries. `stdLibrary()` is only what
// the app offers to put into a scene (the palette, the agent tools, the convert step).
import { STD_MODULES, STD_GAME_MODULES } from './std.generated.js';
import { registerNative } from './nativeTable.js';
import { referenceShape } from '../referenceShape.js';

export const STD_VERSION = '1.0.0';

/** @type {Record<string, { code: string, hash: string }>} */
const library = {};
/** @type {Map<string, string>} type -> the newest `lib@version` the app ships */
const newest = new Map();
for (const m of STD_MODULES) {
	library[m.use] = Object.freeze({ code: m.code, hash: registerNative(m.use, m.code, m.native) });
	newest.set(m.type, m.use);
}
/** TEMP-24: the shared game nodes (Timer, Pickup, Tally). They stand for no old built-in type, so they are NOT in
 * `newest` / STD_TYPES: the convert step and stdUseOf keep reading "old type names only". @type {string[]} */
const game = [];
for (const m of STD_GAME_MODULES) {
	library[m.use] = Object.freeze({ code: m.code, hash: registerNative(m.use, m.code, m.native) });
	game.push(m.use);
}
Object.freeze(library);

/** the built-in types that have a library form, in palette order @type {readonly string[]} */
export const STD_TYPES = Object.freeze([...newest.keys()]);

/** the shared game nodes the app ships, as `lib@version`, in palette order @type {readonly string[]} */
export const STD_GAME = Object.freeze(game);

/** every module the app ships: `{ 'std/math@1.0.0': { code, hash } }` (frozen) */
export const stdLibrary = () => library;

/** `std/math@1.0.0` for the old type name `math`; null = the type stays built in @param {string} type */
export const stdUseOf = (type) => newest.get(type) ?? null;

/** one shipped entry as a map, ready for addToNodeLibrary; {} when the app does not ship it @param {string} use */
export const stdEntry = (use) => (Object.hasOwn(library, use) ? { [use]: library[use] } : {});

/**
 * The library instance that stands for a built-in node of `type` with `data`: what a Script node's
 * data holds (`use`, the `hash` pin, `params`, `values` by socket id, the live `sockets`). `wired` =
 * the target handles that have a wire (Select's slots in use). Null = no library form.
 * @param {string} type @param {any} [data] @param {Set<string>} [wired]
 * @returns {{ use: string, hash: string, params: Record<string, any>, values: Record<string, any>, sockets: { in: string[], out: string[] } } | null}
 */
export function stdInstance(type, data = {}, wired = new Set()) {
	const use = stdUseOf(type);
	const shape = use ? referenceShape(type, data, wired) : null;
	if (!use || !shape) return null;
	/** @type {Record<string, any>} */
	const values = {};
	for (const s of shape.inputs) if (s.value !== undefined) values[s.name] = s.value;
	return { use, hash: library[use].hash, params: shape.params, values, sockets: { in: shape.inputs.map((s) => s.name), out: shape.outputs.map((s) => s.name) } };
}
