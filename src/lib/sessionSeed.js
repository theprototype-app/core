// LIB-01 (c): THE SESSION SEED: the one number every peer's code nodes roll from.
//
// A code node may call `random()` (sandbox/scripts.js). For two peers, a late joiner and a reloaded
// save to roll the SAME numbers, the guest's generator is seeded from this value, the node's id and
// the call index, and from nothing else: no clock, no per-device state.
//
// WHO WRITES IT. The first tab that needs one mints it (the host: the tab that holds the graphs), a
// loaded save brings its own, and every other tab adopts what it is sent. The rule that settles two
// different seeds is a total order on `at`, the same on every peer, so no host election is needed:
//   a seed LOADED from a save carries at = +now  (a later load wins: the newest scene is the scene)
//   a seed MINTED on first use carries at = -now (the EARLIER mint wins: a joiner never replaces
//                                                 the seed a running session already rolls from)
//   any loaded seed beats any minted one; an equal `at` falls to the smaller value.
// A tab that has not run code yet holds NO seed and so loses to everything, which is the late joiner.
//
// A LEAF (no svelte, no app state): the wire lives in peerHandler, the save key in sessions / autosave.

/** @typedef {{ value: number, at: number }} SeedState */

/** @type {SeedState | null} */
let state = null;
/** @type {Set<(s: SeedState, why: 'mint' | 'load' | 'adopt') => void>} */
const listeners = new Set();

/** a non-zero unsigned 32-bit integer from the device's generator (the page realm: the guest has none) */
function mint() {
	const box = new Uint32Array(1);
	if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(box);
	else box[0] = Math.floor(Math.random() * 0x100000000);
	return box[0] >>> 0 || 1;
}

/** @param {any} v a saved or sent seed value, or 0 when it is not one */
export function seedValueOf(v) {
	return typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 0xffffffff ? v : 0;
}

/** @param {SeedState} next @param {'mint' | 'load' | 'adopt'} why */
function set(next, why) {
	state = next;
	for (const fn of listeners) {
		try {
			fn(next, why);
		} catch (error) {
			console.warn('[sessionSeed] a listener failed:', error);
		}
	}
}

/** The session seed, minted now when this tab holds none (first use). */
export function sessionSeed() {
	if (!state) set({ value: mint(), at: -Date.now() }, 'mint');
	return /** @type {SeedState} */ (state).value;
}

/** What this tab holds, without minting: `{value, at}` or null. */
export function sessionSeedState() {
	return state ? { ...state } : null;
}

/** the wire and autosave form `[value, at]`, or null when this tab holds no seed */
export function sessionSeedWire() {
	return state ? [state.value, state.at] : null;
}

/**
 * A save was loaded: its seed becomes this tab's. A save WITHOUT one (older, or a scene with no code)
 * leaves the seed as it is. `local` (a load every peer runs itself, or one that is not shared): the
 * value ranks as minted now, so it never outranks the seed a session already rolls from.
 * Returns true when the value changed.
 * @param {any} value the save's `seed` @param {{ local?: boolean }} [opts]
 */
export function loadSessionSeed(value, opts = {}) {
	const v = seedValueOf(value);
	if (!v) return false;
	const changed = !state || state.value !== v;
	if (!changed && opts.local) return false;
	set({ value: v, at: opts.local ? -Date.now() : Date.now() }, 'load');
	return changed;
}

/**
 * The save's `seed` key: the seed when some node of `graphs` holds code (a Script or code node, a
 * built-in with its own code, a custom node), else null: a scene without code saves no seed, so its
 * file is what it was.
 * @param {Record<string, {nodes?: any[]}> | null | undefined} graphs
 */
export function seedForSave(graphs) {
	for (const graph of Object.values(graphs ?? {}))
		for (const node of graph?.nodes ?? []) {
			const d = node?.data;
			if (node?.type === 'script' || d?.type === 'script' || typeof d?.code === 'string' || typeof d?.defId === 'string') return sessionSeed();
		}
	return null;
}

/** does seed `a` win over seed `b`? @param {SeedState} a @param {SeedState | null} b */
export function seedWins(a, b) {
	if (!b) return true;
	if (a.at !== b.at) return a.at > b.at;
	return a.value < b.value;
}

/**
 * A peer (or an autosave) sent its seed `[value, at]`.
 *   'adopted'  it wins: this tab now rolls from it
 *   'same'     the same value (the stronger `at` is kept)
 *   'kept'     ours wins: the caller answers with `sessionSeedWire()` so the sender adopts it
 *   'bad'      not a seed
 * @param {any} wire @returns {'adopted' | 'same' | 'kept' | 'bad'}
 */
export function mergeSessionSeed(wire) {
	const value = seedValueOf(Array.isArray(wire) ? wire[0] : 0);
	const at = Array.isArray(wire) && typeof wire[1] === 'number' && Number.isFinite(wire[1]) ? wire[1] : NaN;
	if (!value || Number.isNaN(at)) return 'bad';
	if (state && state.value === value) {
		if (at > state.at) state = { value, at };
		return 'same';
	}
	if (!seedWins({ value, at }, state)) return 'kept';
	set({ value, at }, 'adopt');
	return 'adopted';
}

/** leaving a session / tests: this tab holds no seed again */
export function forgetSessionSeed() {
	state = null;
}

/** Called on every change (mint, load, adopt). Returns the unsubscribe. @param {(s: SeedState, why: 'mint' | 'load' | 'adopt') => void} fn */
export function onSessionSeed(fn) {
	listeners.add(fn);
	return () => listeners.delete(fn);
}

/**
 * The per-node seed the guest's `random()` starts from: FNV-1a over the session seed and the node id,
 * then one avalanche round. The same on every peer and every app version: CHANGING THIS FUNCTION
 * CHANGES EVERY ROLL IN EVERY SAVE (tests/unit/sessionSeed.test.js pins its values).
 * @param {number} seed @param {string} nodeId
 */
export function nodeSeedOf(seed, nodeId) {
	let h = (0x811c9dc5 ^ (seed >>> 0)) >>> 0;
	h = Math.imul(h, 0x01000193) >>> 0;
	const id = String(nodeId ?? '');
	for (let i = 0; i < id.length; i++) {
		h ^= id.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	h ^= h >>> 16;
	h = Math.imul(h, 0x85ebca6b) >>> 0;
	h ^= h >>> 13;
	h = Math.imul(h, 0xc2b2ae35) >>> 0;
	h ^= h >>> 16;
	return h >>> 0;
}
