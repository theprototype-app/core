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

// 99-sculpt: object controls (same leaf rules). A module's sliders, toggles and buttons for ONE object
// in the Inspector's Model section (Parametric modelling: one card per recipe step), and its drag
// handles in the viewport (moduleHandles.js draws them while the Handles button is on). `rows(uuid)` is
// read each render; `preview(uuid, key, value)` runs while a slider or handle moves (LOCAL: the module
// shows the change on this device only); `commit(uuid, key, value)` runs on release and is the module's
// one write (its own replicated, undoable path, e.g. api.replaceModel). A button row commits `true`.

/**
 * @typedef {{key: string, kind: 'range' | 'toggle' | 'button', label: string, group: string,
 *   min?: number, max?: number, step?: number, value?: any, icon?: string, tooltip?: string}} ControlRow
 * @typedef {{key: string, origin: number[], dir: number[], perUnit: number, min: number, max: number,
 *   value: number, label: string}} ControlHandle
 * @typedef {{key: string, moduleId: string, id: string, label: string,
 *   when?: (uuid: string) => boolean, rows: (uuid: string) => any[],
 *   preview?: (uuid: string, key: string, value: any) => any, commit: (uuid: string, key: string, value: any) => any,
 *   handles?: (uuid: string) => any[]}} ObjectControls
 */

/** most rows / handles one module shows for one object (a long recipe stays a usable panel) */
export const MAX_CONTROL_ROWS = 64;
export const MAX_CONTROL_HANDLES = 16;

/** @type {import('svelte/store').Writable<ObjectControls[]>} */
export const moduleObjectControls = writable([]);

/** @param {ObjectControls} entry @returns {() => void} */
export function addObjectControls(entry) {
	moduleObjectControls.update((list) => [...list.filter((c) => c.key !== entry.key), entry]);
	return () => moduleObjectControls.update((list) => list.filter((c) => c !== entry));
}

const num = (/** @type {any} */ v) => typeof v === 'number' && Number.isFinite(v);
const vec3 = (/** @type {any} */ v) => Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every(num);

/**
 * One row as core shows it, or null for a malformed one (left out, never an app error).
 * @param {any} r @returns {ControlRow | null}
 */
export function cleanControlRow(r) {
	if (!r || typeof r.key !== 'string' || !r.key) return null;
	const kind = r.kind === 'toggle' || r.kind === 'button' ? r.kind : r.kind === 'range' ? 'range' : null;
	if (!kind) return null;
	if (kind === 'range' && !(num(r.min) && num(r.max) && num(r.value))) return null;
	return {
		key: r.key.slice(0, 80),
		kind,
		label: String(r.label ?? r.key).slice(0, 80),
		group: String(r.group ?? '').slice(0, 40),
		...(kind === 'range' ? { min: Math.min(r.min, r.max), max: Math.max(r.min, r.max), step: num(r.step) && r.step > 0 ? r.step : 0.01, value: r.value } : {}),
		...(kind === 'toggle' ? { value: !!r.value } : {}),
		icon: typeof r.icon === 'string' ? r.icon.slice(0, 40) : undefined,
		tooltip: typeof r.tooltip === 'string' ? r.tooltip.slice(0, 200) : undefined
	};
}

/**
 * A handle tied to one of the object's range rows (it moves that number), or null. `origin` and `dir`
 * are in the object's LOCAL space; dragging one local unit along `dir` changes the value by `perUnit`.
 * @param {any} h @param {ControlRow[]} rows @returns {ControlHandle | null}
 */
export function cleanControlHandle(h, rows) {
	const row = rows.find((r) => r.kind === 'range' && r.key === h?.key);
	if (!row || !vec3(h.origin) || !vec3(h.dir)) return null;
	const d = h.dir.slice(0, 3);
	const len = Math.hypot(d[0], d[1], d[2]);
	if (!(len > 1e-9)) return null;
	return {
		key: row.key,
		origin: h.origin.slice(0, 3),
		dir: d.map((/** @type {number} */ x) => x / len),
		perUnit: num(h.perUnit) && h.perUnit !== 0 ? h.perUnit : 1,
		min: /** @type {number} */ (row.min),
		max: /** @type {number} */ (row.max),
		value: row.value,
		label: row.label
	};
}

/**
 * What every module shows for `uuid`: its rows (cleaned, capped) and handles. A `when`, `rows` or
 * `handles` that throws hides that module's controls.
 * @param {ObjectControls[]} list @param {string} uuid
 * @returns {{entry: ObjectControls, rows: ControlRow[], handles: ControlHandle[]}[]}
 */
export function objectControlsFor(list, uuid) {
	const out = [];
	for (const entry of list) {
		try {
			if (entry.when && !entry.when(uuid)) continue;
			const raw = entry.rows(uuid);
			const seen = new Set();
			const rows = (Array.isArray(raw) ? raw : [])
				.map(cleanControlRow)
				.filter((r) => !!r && !seen.has(r.key) && !!seen.add(r.key)) // one row per key (the panel keys by it)
				.slice(0, MAX_CONTROL_ROWS);
			const rawH = entry.handles ? entry.handles(uuid) : [];
			const handles = (Array.isArray(rawH) ? rawH : [])
				.map((h) => cleanControlHandle(h, /** @type {ControlRow[]} */ (rows)))
				.filter((h) => !!h)
				.slice(0, MAX_CONTROL_HANDLES);
			if (rows.length || handles.length)
				out.push({ entry, rows: /** @type {ControlRow[]} */ (rows), handles: /** @type {ControlHandle[]} */ (handles) });
		} catch {
			/* a module's controls that throw are left out */
		}
	}
	return out;
}

// A module's rebuild (api.replaceModel) replaces the whole mesh under the object: hand edits to it
// (Edit Mesh, sculpt, edit_mesh) and objects a person parented under it would go with it. The rebuild
// refuses then unless the person or the AI asked for it once (set_geometry {recipe, force: true}).

/** the error code of a rebuild that would replace hand work (modelReplace throws it; the UI asks once) */
export const REBUILD_LOSES = 'rebuild-loses-work';

/** a mesh under `object` (itself included) was edited by hand @param {any} object */
export function handEditedUnder(object) {
	let hit = false;
	object?.traverse?.((/** @type {any} */ o) => {
		if (o.userData?.vertexEdited || o.userData?.faceEdited || o.geometry?.userData?.__topo) hit = true;
	});
	return hit;
}

/** @type {Map<string, number>} uuid -> until (ms): one rebuild may replace hand work */
const lossPasses = new Map();
/** allow ONE rebuild of `uuid` to replace hand work (within 30 s) @param {string} uuid */
export function allowRebuildLoss(uuid) {
	lossPasses.set(uuid, Date.now() + 30000);
}
/** take the pass for `uuid` (true once) @param {string} uuid */
export function takeRebuildLoss(uuid) {
	const until = lossPasses.get(uuid);
	lossPasses.delete(uuid);
	return !!until && until >= Date.now();
}

/**
 * What a rebuild of `current` into `root` would throw away, in words, or '' (nothing): hand edits to a
 * mesh under it, or objects under it the new model does not have (a person parented them there).
 * @param {any} current @param {any} root
 */
export function rebuildLoses(current, root) {
	if (handEditedUnder(current)) return 'its mesh was edited by hand (Edit Mesh or sculpt)';
	/** @type {Map<string, number>} */
	const names = new Map();
	root.traverse((/** @type {any} */ o) => o !== root && names.set(o.name, (names.get(o.name) ?? 0) + 1));
	/** @type {string[]} */
	const gone = [];
	for (const child of current.children) {
		child.traverse((/** @type {any} */ o) => {
			const n = names.get(o.name) ?? 0;
			if (n > 0) names.set(o.name, n - 1);
			else if (!o.parent || o.parent === current || !gone.includes(o.parent.name)) gone.push(o.name || 'an object');
		});
	}
	return gone.length ? 'it holds ' + gone.slice(0, 3).map((n) => '"' + String(n).slice(0, 40) + '"').join(', ') + (gone.length > 3 ? ' and more' : '') + ' that a rebuild would remove' : '';
}
