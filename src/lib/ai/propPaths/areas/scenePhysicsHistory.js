// Roadmap 107 part 2, I1 (107b-scene) — UNDO for the scene's physics + Play block when an agent sets it by path.
// `setScenePhysics` records no history (the Inspector rows never did), and the agent's rule is one undo step per
// call. An entry holds ONLY the keys the call touched — `{gravity: -9.81}` / `{ground: {height: 0}}` / `{play:
// {reach: null}}` — and replays them through setScenePhysics, which merges nested blocks: an undo replicates like
// the edit did (the same `scenephysics` message a 1.84 peer applies) and never puts back somebody else's later
// change to another key.
// 107b-int-1: its own history KIND, `scenepaths`. 107b H1 registers `scenephysics` for hand edits with WHOLE top-level
// keys replayed by setScenePhysicsKeys (replace), and registerHistoryKind keeps only the last handler: under one name,
// an undo of `world.ground.height` replaced the whole ground block with {height} (or a hand edit's added key was never
// removed), depending on which module loaded last. Same message on the wire either way; the words are the same.
// This file's BODY calls registerHistoryKind, so nothing in history's import subtree may reach it: only the
// scene areas load it (statically since 107b-int-1, inside the propPaths chunk that tools.js loads lazily).
import { get } from 'svelte/store';
import { recordEntry } from '../../../history';
import { registerHistoryKind } from '../../../historyKinds';
import { setScenePhysics, scenePhysicsState_ } from '../../../scenePhysics';

const NESTED = ['ground', 'bounds', 'material', 'damping', 'play', 'knock'];

/**
 * The current value of exactly the keys a partial touches (absent = null, so a replay removes it again).
 * @param {Record<string, any>} partial @returns {Record<string, any>}
 */
export function touchedNow(partial) {
	const state = /** @type {any} */ (get(scenePhysicsState_));
	/** @type {Record<string, any>} */
	const out = {};
	for (const [key, value] of Object.entries(partial ?? {})) {
		if (NESTED.includes(key) && value && typeof value === 'object') {
			/** @type {Record<string, any>} */
			const block = {};
			for (const inner of Object.keys(value)) block[inner] = state?.[key]?.[inner] ?? null;
			out[key] = block;
		} else out[key] = state?.[key] ?? null;
	}
	return JSON.parse(JSON.stringify(out));
}

registerHistoryKind('scenepaths', (/** @type {any} */ entry, /** @type {any} */ state) => {
	setScenePhysics(state === entry.before ? entry.before : entry.after);
	return true;
});

/**
 * Write a partial through the scene's own setter and record it as one undo entry.
 * @param {Record<string, any>} partial @returns {any} the new state
 */
export function writeScenePhysics(partial) {
	const before = touchedNow(partial);
	const state = setScenePhysics(partial);
	const after = touchedNow(partial);
	if (JSON.stringify(before) !== JSON.stringify(after)) recordEntry({ kind: 'scenepaths', before, after });
	return state;
}
