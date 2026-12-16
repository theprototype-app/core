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

// parametric-part-12: two more module registries (same leaf rules).
//
//   add items      rows in the Add menu (the viewport's Add ▸ and the Add search box) under the module's
//                  own group: `place(point)` makes the object (the point the menu was opened at, or null).
//   recipe makers  a module that builds objects from a text recipe (Parametric modelling): the agent's
//                  create_part makes one through `create(spec)`, set_geometry {recipe | parametric} on an
//                  object the module stamped (userData.moduleModel.module) goes to `edit(uuid, spec)`.

/**
 * @typedef {{key: string, moduleId: string, id: string, group: string, label: string, tooltip?: string,
 *   place: (point: number[] | null) => any}} AddItem
 * @typedef {{moduleId: string, label: string,
 *   create: (spec: {recipe: string, name?: string, position?: number[], template?: string}) => Promise<any>,
 *   edit: (uuid: string, spec: {recipe?: string, parametric?: string}) => Promise<any>}} RecipeMaker
 */

/** @type {import('svelte/store').Writable<AddItem[]>} */
export const moduleAddItems = writable([]);
/** @type {import('svelte/store').Writable<RecipeMaker[]>} */
export const moduleRecipeMakers = writable([]);

/** @param {AddItem} entry @returns {() => void} */
export function addAddItem(entry) {
	moduleAddItems.update((list) => [...list.filter((a) => a.key !== entry.key), entry]);
	return () => moduleAddItems.update((list) => list.filter((a) => a !== entry));
}

/** the Add items grouped by their group, in registration order @param {AddItem[]} list
 * @returns {{group: string, items: AddItem[]}[]} */
export function addItemGroups(list) {
	/** @type {Map<string, AddItem[]>} */
	const groups = new Map();
	for (const item of list) {
		const g = groups.get(item.group);
		if (g) g.push(item);
		else groups.set(item.group, [item]);
	}
	return [...groups].map(([group, items]) => ({ group, items }));
}

/** one maker per module (a second registration replaces the first) @param {RecipeMaker} entry @returns {() => void} */
export function addRecipeMaker(entry) {
	moduleRecipeMakers.update((list) => [...list.filter((m) => m.moduleId !== entry.moduleId), entry]);
	return () => moduleRecipeMakers.update((list) => list.filter((m) => m !== entry));
}

/** the maker for a module (the stamp on an object), or with no id the first one registered
 * @param {RecipeMaker[]} list @param {string} [moduleId] */
export function recipeMakerFor(list, moduleId) {
	// pp12: no id (create_part) = the Parametric modelling module's maker when it is on, else the first one
	return (moduleId ? list.find((m) => m.moduleId === moduleId) : (list.find((m) => m.moduleId === 'parametric-modelling') ?? list[0])) ?? null;
}

/**
 * pp12: a model file never brings a module's stamp (`userData.moduleModel`, api.placeModel): only the
 * module's own placeModel / replaceModel write it (a saved scene and a peer's sync keep theirs).
 * @param {any} root a parsed model's root (its whole tree is cleared)
 */
export function dropModuleStamps(root) {
	root?.traverse?.((/** @type {any} */ o) => {
		if (o.userData && 'moduleModel' in o.userData) delete o.userData.moduleModel;
	});
}

/**
 * pp12: run a module's callback (an Add row's place, an object action's open) so a throw or a rejected
 * promise stays a warning about that module, never an app error.
 * @param {string} what for the warning @param {(...a: any[]) => any} fn @param {...any} args
 */
export function runModuleCallback(what, fn, ...args) {
	const warn = (/** @type {any} */ e) => console.warn('[module] ' + what + ' failed', e);
	try {
		Promise.resolve(fn(...args)).catch(warn);
	} catch (e) {
		warn(e);
	}
}
