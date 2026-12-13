// LIB-01 (a): how a save carries library code, and how it is checked before anything runs.
//
//   save.nodeLibrary = { 'std/math@1.0.0': { code: 'export default node({...});\n', hash: 'sha256-...' } }
//     sorted keys, only modules in use, each once. `hash` = SHA-256 over the canonical text.
//   an instance (a `script` node): data.use = 'std/math@1.0.0', data.hash = the same stamp (the PIN),
//     data.params, data.values (by socket ID), data.sockets = { in: [ids], out: [ids] } (the live ones).
//     It holds no code.
//
// The SAVE is the authority: a peer runs the text the scene carries, never its own bundled copy.
import { hashOf, isInstance } from './libraryState.js';
export { hashOf, isInstance, libraryDigest, sortedLibrary, libraryInUse } from './libraryState.js';
import { canonical, parseNodeModule } from './nodeModule.js';

/** @param {string} lib @param {string} version */
export const useOf = (lib, version) => `${lib}@${version}`;

/** One library entry for a module text, or the reason it is not one.
 * @param {string} text @returns {{ ok: true, use: string, entry: { code: string, hash: string } } | { ok: false, error: string }} */
export function libraryEntry(text) {
	const code = canonical(text);
	const p = parseNodeModule(code);
	if (!p.ok) return { ok: false, error: p.error };
	if (p.problems.length) return { ok: false, error: p.problems[0] };
	if (!p.lib || !p.version) return { ok: false, error: 'a library module needs `lib` and `version`' };
	return { ok: true, use: useOf(p.lib, p.version), entry: { code, hash: hashOf(code) } };
}

/** Why an entry or an instance does not run, in a person's words (the node card shows it). */
export const EMBED_REASON = {
	'bad-hash': 'Its library code was changed outside the app, so it does not run.',
	'bad-shape': 'Its library code cannot be read, so it does not run.',
	missing: 'Its library code is not in this scene, so it does not run.',
	'pin-differs': 'It was made for another copy of this library node, so it does not run.'
};

/** @type {Map<string, 'ok' | 'bad-hash' | 'bad-shape'>} one verdict per (key, hash, text): a tick may ask again */
const entryCache = new Map();

/** @param {string} use @param {any} m @returns {'ok' | 'bad-hash' | 'bad-shape'} */
export function verifyEntry(use, m) {
	if (!m || typeof m.code !== 'string' || typeof m.hash !== 'string') return 'bad-shape';
	const key = use + '\n' + m.hash + '\n' + m.code;
	let v = entryCache.get(key);
	if (v) return v;
	if (canonical(m.code) !== m.code || hashOf(m.code) !== m.hash) v = 'bad-hash';
	else {
		const p = parseNodeModule(m.code);
		v = p.ok && !p.problems.length && p.lib && p.version && useOf(p.lib, p.version) === use ? 'ok' : 'bad-shape';
	}
	if (entryCache.size > 200) entryCache.clear();
	entryCache.set(key, v);
	return v;
}

/**
 * What a peer does with the library map of a save or a host snapshot BEFORE any code node runs.
 * Per entry: 'ok' | 'bad-hash' (the text does not hash to its stamp) | 'bad-shape' (not one
 * node({...}) stored under its own `lib@version`). Per instance: 'ok' | 'missing' | 'pin-differs'
 * (the entry is fine but is not the one this node pins) or its entry's verdict. Anything but ok =
 * that node does not run and its card says why; the rest of the graph runs.
 * @param {Record<string, any> | null | undefined} nodeLibrary @param {any[]} nodes
 */
export function verifyEmbed(nodeLibrary, nodes) {
	/** @type {Record<string, 'ok' | 'bad-hash' | 'bad-shape'>} */
	const entries = {};
	const lib = nodeLibrary && typeof nodeLibrary === 'object' ? nodeLibrary : {};
	for (const use of Object.keys(lib)) entries[use] = verifyEntry(use, lib[use]);
	/** @type {Record<string, 'ok' | 'bad-hash' | 'bad-shape' | 'missing' | 'pin-differs'>} */
	const instances = {};
	for (const n of nodes ?? []) {
		if (!isInstance(n)) continue;
		const use = n.data.use;
		instances[n.id] = !Object.hasOwn(lib, use) ? 'missing' : entries[use] !== 'ok' ? entries[use] : lib[use].hash !== n.data.hash ? 'pin-differs' : 'ok';
	}
	return { entries, instances, runnable: Object.values(instances).every((v) => v === 'ok') };
}

/**
 * What an instance runs with: the module's sockets narrowed to the instance's live ones, each
 * input's own value (the instance's, else the module's default), and params over the defaults.
 * @param {import('./nodeModule.js').ParsedModule} shape @param {any} data the instance's data
 */
export function instanceShape(shape, data) {
	const liveIn = Array.isArray(data?.sockets?.in) ? new Set(data.sockets.in) : null;
	const liveOut = Array.isArray(data?.sockets?.out) ? new Set(data.sockets.out) : null;
	const values = data?.values && typeof data.values === 'object' ? data.values : {};
	return {
		inputs: shape.inputs.filter((s) => !liveIn || liveIn.has(s.id)).map((s) => ({ ...s, value: Object.hasOwn(values, s.id) ? values[s.id] : s.value })),
		outputs: shape.outputs.filter((s) => !liveOut || liveOut.has(s.id)),
		params: { ...shape.params, ...(data?.params && typeof data.params === 'object' ? data.params : {}) }
	};
}
