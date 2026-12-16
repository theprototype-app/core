// 61-nav — two small registries a module fills and core's menus read (a LEAF: svelte/store only).
//
//   view toggles    rows in the viewport menu's View submenu (a module overlay: the navmesh, the NPC
//                   debug view). LOCAL: each row reads and writes the module's own per-device state
//                   through `get` / `set`; core only lists them and re-renders when `bump()` is called.
//   object actions  rows in the object menu (right-click / the Selected submenu): "Make this an
//                   enemy…", and/or buttons in the Inspector's Model section (`where`: 'menu' (default),
//                   'inspector' or 'both'; a module's "Edit recipe" on a part it placed). `open(uuid)` is the person's door (a sheet), `apply(uuid, spec)` the same
//                   recipe with no UI, which the agent tools call (game_setup {npc}).
//
// Both are torn down with the module (sdk/gameWorld.js journals the undo).

import { writable } from 'svelte/store';

/**
 * @typedef {{key: string, moduleId: string, id: string, label: string, tooltip?: string,
 *   get: () => boolean, set: (on: boolean) => void}} ViewToggle
 * @typedef {{key: string, moduleId: string, id: string, label: string, icon?: string, tooltip?: string,
 *   when?: (uuid: string) => boolean, open: (uuid: string) => void,
 *   apply?: (uuid: string, spec: any) => any, where?: 'menu' | 'inspector' | 'both'}} ObjectAction
 */

/** the navigation module's "Make this an enemy…" action (core's object-menu door names it before the
 * module loads; npcEntry.js, the lazy door itself, re-exports it) */
export const ENEMY_ACTION_KEY = 'navigation:enemy';

/** @type {import('svelte/store').Writable<ViewToggle[]>} */
export const moduleViewToggles = writable([]);
/** @type {import('svelte/store').Writable<ObjectAction[]>} */
export const moduleObjectActions = writable([]);

/** @param {ViewToggle} entry @returns {() => void} */
export function addViewToggle(entry) {
	moduleViewToggles.update((list) => [...list.filter((t) => t.key !== entry.key), entry]);
	return () => moduleViewToggles.update((list) => list.filter((t) => t !== entry));
}

/** @param {ObjectAction} entry @returns {() => void} */
export function addObjectAction(entry) {
	moduleObjectActions.update((list) => [...list.filter((a) => a.key !== entry.key), entry]);
	return () => moduleObjectActions.update((list) => list.filter((a) => a !== entry));
}

/** the action a module registered under `moduleId:id`, or null @param {ObjectAction[]} list @param {string} key */
export function objectActionByKey(list, key) {
	return list.find((a) => a.key === key) ?? null;
}

/** the actions that fit `uuid` in one place: `menu` (the object menu) or `inspector` (Inspector buttons);
 * a `when` that throws hides its row @param {ObjectAction[]} list @param {string} uuid @param {'menu' | 'inspector'} place */
export function objectActionsFor(list, uuid, place) {
	return list.filter((a) => {
		const where = a.where ?? 'menu';
		if (where !== 'both' && where !== place) return false;
		try {
			return !a.when || !!a.when(uuid);
		} catch {
			return false;
		}
	});
}
