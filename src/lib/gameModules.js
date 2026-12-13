import { get } from 'svelte/store';
import { initModules, isModuleLoaded, disabledModules } from './moduleSDK';
import { GAME_MODULE_IDS, GAME_MARKERS } from './moduleRequirements';

// 2.0 TEMP-19: the core game rule modules (Towers, Escape, Marble, Mini Golf, Sky Run, Target Toss,
// Race) load WITH their scene, not at boot. Their code is one lazy chunk (modules/games.js); a scene's
// `modules` list, a peer's module list or an unknown node triggers it. Module ids do not change, so
// old saves resolve exactly as before.

/** @type {(() => void) | null} */
let announce = null;
/**
 * The peer handler's re-announce. The `modules` handshake goes out once, at the link; a game module that loads after it
 * (the host opens a game while a guest is already in) is told again, so the guest loads it too (game-graphs-peers).
 * @param {() => void} fn
 */
export const registerGameModulesAnnounce = (fn) => void (announce = fn);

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
	announce?.();
	return true;
}

/** every game module not loaded yet (a scene that lost its `modules` list but uses their nodes) */
export function ensureAllGameModules() {
	return ensureGameModules(pendingGameModules());
}

/** @param {any} object @param {Set<string>} out */
function collectNames(object, out) {
	if (!object || typeof object !== 'object') return;
	if (typeof object.name === 'string') out.add(object.name);
	for (const child of Array.isArray(object.children) ? object.children : []) collectNames(child, out);
}

/**
 * Load the game modules a scene payload needs: the ones its `modules` list names, and the ones whose marker
 * object it carries (a scene saved before the list existed, or built by a script). Await it before restoring.
 * @param {any} payload
 */
export async function ensureGameModulesFor(payload) {
	if (!pendingGameModules().length) return false;
	const ids = Array.isArray(payload?.modules) ? payload.modules.map((/** @type {any} */ e) => e?.id) : [];
	const names = new Set();
	for (const row of Array.isArray(payload?.objects) ? payload.objects : []) collectNames(row?.object ?? row, names);
	for (const [id, marker] of Object.entries(GAME_MARKERS)) if (names.has(marker)) ids.push(id);
	return ensureGameModules(ids);
}
