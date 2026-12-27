// 30 P4 — WHAT A GAME REMEMBERS ON THIS DEVICE (roadmap 30 fork 7).
//
// Two consumers, one rule: a module's `api.storage` and the Store Value / Stored Value flow
// nodes. Both are LOCAL per device by design — a best score, unlocked levels, a "seen the
// tutorial" flag — so nothing here replicates, nothing enters a scene file and nothing is
// undone. A peer's best is theirs; the card says so ("Saved on this device only").
//
// THE KEYS ARE A CONTRACT, byte for byte, because a module that must run on an older core
// (untangle's fallback for a 1.16 client) writes the SAME key itself so its data survives
// the upgrade:
//
//     tp:mod:<moduleId>:<key>          a module's own namespace (api.storage)
//     tp:sid:<scene id>:<key>          a flow graph's namespace, per scene (1.96: the
//                                      project manifest entry's `id`, so two scenes that
//                                      share a name stay apart and a rename keeps them)
//     tp:scene:<scene name>:<key>      the OLD flow namespace ('untitled' when unnamed):
//                                      still what a scene with no id writes (a loose file,
//                                      an untitled scene), and read as a fallback for one
//                                      release (see sceneReadKey)
//     tp:sidmoved:<scene name>         which scene id the one-time move gave that name's
//                                      old values to (see adoptLegacySceneValues)
//
// VALUES ARE JSON. `set(key, value)` stores `JSON.stringify(value)`; `get` parses it back
// and hands the fallback over on a missing key OR a value that does not parse (a hand-edited
// entry, a truncated write), because a broken save must never crash a game's boot.
//
// THE CAP is per MODULE (256 KB), measured as the JSON text of every entry in the namespace
// plus its key — what the browser actually spends. A write that would cross it returns
// false and nothing is written; the caller hears it once per session through `onOverCap`
// (moduleSDK turns that into ONE toast), never once per frame.
//
// A DELIBERATE LEAF: it imports safeStorage (itself a leaf) and nothing else, so moduleSDK,
// flowRuntime and a unit test can all reach it. safeStorage is what makes the promise
// honest: in Safari private mode, a sandboxed frame or a full quota the write falls back to
// memory for the session instead of throwing.

import { runningForeign } from './sandbox/engine.js';
import { STORAGE_BYTES } from './sandbox/capabilities.js';
import { safeStorage, onDisk } from './safeStorage';

/** bytes (UTF-16 code units, i.e. JSON text length) one module may keep */
export const MODULE_STORAGE_CAP = 256 * 1024;

/** @param {string} moduleId */
export function modulePrefix(moduleId) {
	return 'tp:mod:' + String(moduleId) + ':';
}

/** @param {string|null|undefined} sceneName */
export function scenePrefix(sceneName) {
	const name = typeof sceneName === 'string' && sceneName.trim() ? sceneName.trim() : 'untitled';
	return 'tp:scene:' + name + ':';
}

/** The full key a module writes. @param {string} moduleId @param {string} key */
export function moduleStorageKey(moduleId, key) {
	return modulePrefix(moduleId) + String(key);
}

/** The full key a Store Value node writes. @param {string|null|undefined} sceneName @param {string} key */
export function sceneStorageKey(sceneName, key) {
	return scenePrefix(sceneName) + String(key);
}

/** 1.96 values-by-scene-id: the namespace of the scene with this id. @param {string} id */
export function sceneIdPrefix(id) {
	return 'tp:sid:' + String(id) + ':';
}

/** @param {string} name the scene name, as scenePrefix trims it */
function movedMarker(name) {
	return 'tp:sidmoved:' + name;
}

/** the name part of the old namespace @param {string|null|undefined} sceneName */
function legacyName(sceneName) {
	return scenePrefix(sceneName).slice('tp:scene:'.length, -1);
}

/** Session memo: scene ids whose one-time move already ran here. @type {Set<string>} */
const adopted = new Set();

/**
 * THE ONE-TIME MOVE. Stored values used to be keyed by the scene NAME; the first time a
 * scene with an id reads or writes one, every value under its name's old namespace moves
 * to its id (an id key that already holds a value keeps it), the old keys go, and a marker
 * records which id took them. The first scene opened under the name after the update is
 * the most recently opened one, so it is the one that gets the values; another scene with
 * the same name starts empty, and the log says so. Returns how many values moved.
 * @param {string|null|undefined} sceneName @param {string} id @param {{log?: (msg: string) => void}} [opts]
 */
export function adoptLegacySceneValues(sceneName, id, opts = {}) {
	if (!id || adopted.has(id)) return 0;
	adopted.add(id);
	const name = legacyName(sceneName);
	const marker = movedMarker(name);
	if (safeStorage.getItem(marker) !== null) return 0; // the move for this name already ran
	const from = scenePrefix(sceneName);
	const keys = fullKeysUnder(from);
	if (!keys.length) return 0;
	const to = sceneIdPrefix(id);
	let left = 0;
	for (const full of keys) {
		const target = to + full.slice(from.length);
		const text = safeStorage.getItem(full);
		if (text !== null && safeStorage.getItem(target) === null) {
			const landed = safeStorage.setItem(target, text) || !onDisk(full);
			cache.delete(target);
			// a full storage keeps the copy for this tab only: the original stays, and the next visit moves it
			if (!landed) {
				left++;
				continue;
			}
		}
		removeStored(full);
	}
	if (left) return keys.length - left;
	safeStorage.setItem(marker, JSON.stringify(id));
	(opts.log ?? console.info)(
		'[stored values] moved ' + keys.length + ' value(s) saved under the scene name "' + name + '" to the open scene (id ' + id + '); another scene with that name starts with none'
	);
	return keys.length;
}

/**
 * The full key a Store Value node WRITES: by id when the scene has one, by name otherwise.
 * Runs the one-time move first, so a write never lands beside values still under the name.
 * @param {{name?: string|null, id?: string|null}|null|undefined} scene @param {string} key
 */
export function sceneValueKey(scene, key) {
	const id = scene?.id ? String(scene.id) : '';
	if (!id) return sceneStorageKey(scene?.name, key);
	adoptLegacySceneValues(scene?.name, id);
	return sceneIdPrefix(id) + String(key);
}

/**
 * The full key a Stored Value node READS. The id key when it holds a value; otherwise, for
 * ONE release, the old name key when this scene is the one the move gave that name to (or
 * no move ran): an older build in another tab may still write there. A scene the move did
 * not pick never reads the old key, so same-name scenes stay apart.
 * @param {{name?: string|null, id?: string|null}|null|undefined} scene @param {string} key
 */
export function sceneReadKey(scene, key) {
	const full = sceneValueKey(scene, key);
	const id = scene?.id ? String(scene.id) : '';
	if (!id || hasStored(full)) return full;
	const old = sceneStorageKey(scene?.name, key);
	if (!hasStored(old)) return full;
	const marker = safeStorage.getItem(movedMarker(legacyName(scene?.name)));
	return marker === null || marker === JSON.stringify(id) ? old : full;
}

/**
 * Copy every value of one scene id to another (a duplicated scene starts with its
 * source's values; an id that a merge replaced hands its values on). A key the target
 * already holds keeps its value. Returns how many were copied.
 * @param {string} fromId @param {string} toId @param {{move?: boolean}} [opts] move = remove the source keys
 */
export function copySceneValues(fromId, toId, opts = {}) {
	if (!fromId || !toId || fromId === toId) return 0;
	const from = sceneIdPrefix(fromId);
	const to = sceneIdPrefix(toId);
	let n = 0;
	for (const full of fullKeysUnder(from)) {
		const target = to + full.slice(from.length);
		const text = safeStorage.getItem(full);
		if (text !== null && safeStorage.getItem(target) === null) {
			const landed = safeStorage.setItem(target, text) || !onDisk(full);
			cache.delete(target);
			n++;
			if (!landed) continue; // kept for this tab only: the original stays on disk
		}
		if (opts.move) removeStored(full);
	}
	return n;
}

/** 116: storage written while code that was not made here runs lands in that code's own namespace (the
 * host derives it from the running slot; the code cannot name another one) */
const FOREIGN_PREFIX = 'tpf:';
/** @param {string} full */
function foreignKey(full) {
	const slot = runningForeign();
	if (!slot) return full;
	return FOREIGN_PREFIX + slot.key.replace(/:/g, '_') + ':' + full;
}

/** Parsed-value cache keyed by the FULL key. Every write through this module keeps it
 * current, so a Stored Value node read every frame costs a Map lookup, not a
 * localStorage read and a JSON.parse. @type {Map<string, {text: string|null, value: any}>} */
const cache = new Map();

/** @param {string} full @returns {{text: string|null, value: any}} */
function read(full) {
	const hit = cache.get(full);
	if (hit) return hit;
	const text = safeStorage.getItem(full);
	/** @type {any} */
	let value;
	let ok = text !== null;
	if (ok) {
		try {
			value = JSON.parse(/** @type {string} */ (text));
		} catch {
			ok = false;
		}
	}
	const entry = { text: ok ? text : null, value: ok ? value : undefined };
	cache.set(full, entry);
	return entry;
}

/** Read a full key: the parsed value, or `fallback` when it is missing or unreadable.
 * @param {string} full @param {any} [fallback] */
export function readStored(full, fallback = undefined) {
	const entry = read(foreignKey(full));
	return entry.text === null ? fallback : entry.value;
}

/** Does a full key hold a readable value? @param {string} full */
export function hasStored(full) {
	return read(foreignKey(full)).text !== null;
}

/** Write a full key (JSON). `undefined` removes it. Returns the JSON text written, or
 * null when the value cannot be serialized (a cycle, a BigInt).
 * @param {string} full @param {any} value @returns {string|null} */
export function writeStored(full, value) {
	full = foreignKey(full);
	if (value === undefined) {
		safeStorage.removeItem(full);
		cache.delete(full);
		return '';
	}
	/** @type {string} */
	let text;
	try {
		const out = JSON.stringify(value);
		if (typeof out !== 'string') return null; // a function, a symbol
		text = out;
	} catch {
		return null;
	}
	// 116: code not made here has STORAGE_BYTES in its own namespace, never more
	if (full.startsWith(FOREIGN_PREFIX) && usedBytes(full.slice(0, full.indexOf(':', FOREIGN_PREFIX.length) + 1), full) + full.length + text.length > STORAGE_BYTES) return null;
	safeStorage.setItem(full, text);
	cache.set(full, { text, value: JSON.parse(text) });
	return text;
}

/** @param {string} full */
export function removeStored(full) {
	full = foreignKey(full);
	safeStorage.removeItem(full);
	cache.delete(full);
}

/** Every full key under a prefix. @param {string} prefix @returns {string[]} */
function fullKeysUnder(prefix) {
	return safeStorage.keys().filter((key) => key.startsWith(prefix));
}

/** The JSON bytes a namespace holds, optionally pretending one key held `replace` instead.
 * @param {string} prefix @param {string} [except] a full key to leave out */
function usedBytes(prefix, except) {
	let total = 0;
	for (const full of fullKeysUnder(prefix)) {
		if (full === except) continue;
		const text = safeStorage.getItem(full);
		if (text !== null) total += full.length + text.length;
	}
	return total;
}

/**
 * The `api.storage` object for one module.
 * @param {string} moduleId
 * @param {{cap?: number, onOverCap?: (info: {key: string, bytes: number, cap: number}) => void}} [options]
 */
export function makeModuleStorage(moduleId, options = {}) {
	const prefix = modulePrefix(moduleId);
	const cap = options.cap ?? MODULE_STORAGE_CAP;
	return {
		/** @param {string} key @param {any} [fallback] */
		get(key, fallback = undefined) {
			return readStored(prefix + String(key), fallback);
		},
		/** @param {string} key @param {any} value @returns {boolean} written */
		set(key, value) {
			const full = prefix + String(key);
			if (value === undefined) {
				removeStored(full);
				return true;
			}
			/** @type {string|undefined} */
			let text;
			try {
				text = JSON.stringify(value);
			} catch {
				return false;
			}
			if (typeof text !== 'string') return false;
			const bytes = usedBytes(prefix, full) + full.length + text.length;
			if (bytes > cap) {
				options.onOverCap?.({ key: String(key), bytes, cap });
				return false;
			}
			return writeStored(full, value) !== null;
		},
		/** @param {string} key */
		remove(key) {
			removeStored(prefix + String(key));
		},
		/** this module's keys, without the prefix, sorted @returns {string[]} */
		keys() {
			return fullKeysUnder(prefix)
				.map((full) => full.slice(prefix.length))
				.sort();
		},
		/** forget everything this module stored — the module's own reset */
		clear() {
			for (const full of fullKeysUnder(prefix)) removeStored(full);
		},
		/** how much of the cap is spent (JSON text of every entry + its key) */
		bytes() {
			return usedBytes(prefix);
		}
	};
}

/** TEST SEAM: forget the parsed-value cache (a suite that writes localStorage directly). */
export function debugResetGameStorage() {
	cache.clear();
	adopted.clear();
}
