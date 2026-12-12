import { get } from 'svelte/store';
import { initModules, isModuleLoaded, disabledModules } from './moduleSDK';
import { GAME_MODULE_IDS } from '../modules/gameIds.js';

// 2.0 TEMP-19: the core game rule modules (Towers, Escape, Marble, Mini Golf, Sky Run, Target Toss,
// Race) load WITH their scene, not at boot. Their code is one lazy chunk (modules/games.js); a scene's
// `modules` list, a peer's module list or an unknown node triggers it. Module ids do not change, so
// old saves resolve exactly as before.

/** @param {string} id */
export const isGameModuleId = (id) => GAME_MODULE_IDS.includes(id);

/** game modules still waiting to load (and not switched off by the person) */
export function pendingGameModules() {
	const off = get(disabledModules);
	return GAME_MODULE_IDS.filter((id) => !isModuleLoaded(id) && !off.includes(id));
}

/**
 * Register the game modules among `ids` that are not loaded yet. Call it BEFORE the scene's nodes
 * are restored (node components and effects must exist when the runtime first looks them up).
 * @param {any[]} [ids] module ids (anything else is ignored; no ids = nothing to do)
 * @returns {Promise<boolean>} true when something was registered
 */
export async function ensureGameModules(ids) {
	if (!Array.isArray(ids)) return false;
	const pending = pendingGameModules();
	const want = pending.filter((id) => ids.includes(id));
	if (!want.length) return false;
	const { gameModules } = await import('../modules/games.js');
	initModules(gameModules.filter((/** @type {any} */ mod) => want.includes(mod.id)));
	return true;
}

/** every game module not loaded yet (a scene that lost its `modules` list but uses their nodes) */
export function ensureAllGameModules() {
	return ensureGameModules(pendingGameModules());
}
