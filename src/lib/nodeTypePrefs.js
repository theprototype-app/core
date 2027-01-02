// 36 B7: the NODE MANAGER's state — node types switched off on this device. The
// disabledModules pattern (a persisted id list, LOCAL): a disabled type leaves the palette,
// the add menus and the node search, so a long catalog can be trimmed to what a person
// actually uses. Nodes of that type already in a graph keep working (a graph is shared,
// a preference is not), and a type can always be switched back on in Settings ▸ Node types.
import { writable, get } from 'svelte/store';
import { safeStorage } from './safeStorage';
import { LIBRARY_TYPES } from './format/upgrades.js';

const KEY = 'disabledNodeTypes';

function read() {
	try {
		const list = JSON.parse(safeStorage.getItem(KEY) ?? '[]');
		return Array.isArray(list) ? list.filter((t) => typeof t === 'string') : [];
	} catch {
		return [];
	}
}

/** @type {import('svelte/store').Writable<string[]>} */
export const disabledNodeTypes = writable(typeof localStorage === 'undefined' ? [] : read());
disabledNodeTypes.subscribe((list) => {
	if (typeof localStorage === 'undefined') return;
	if (list.length) safeStorage.setItem(KEY, JSON.stringify(list));
	else safeStorage.removeItem(KEY);
});

/** @param {string[]} types @param {boolean} enabled */
export function setNodeTypesEnabled(types, enabled) {
	disabledNodeTypes.update((list) => {
		const set = new Set(list);
		for (const t of types) enabled ? set.delete(t) : set.add(t);
		return [...set].sort();
	});
}

/**
 * A palette/menu catalog without the disabled types (empty groups dropped).
 * @template {{group: string, items: {type: string}[]}} G
 * @param {G[]} groups @param {string[]} disabled @returns {G[]}
 */
export function enabledCatalog(groups, disabled) {
	if (!disabled.length && !groups.some((g) => g.items.some((i) => /** @type {any} */ (i).hidden))) return groups;
	const off = new Set(disabled);
	// a definition marked `hidden` runs in a saved graph but is not offered (a node not finished yet)
	return groups
		.map((g) => ({ ...g, items: g.items.filter((i) => !off.has(i.type) && !(/** @type {any} */ (i).hidden)) }))
		.filter((g) => g.items.length > 0);
}

/** NODE-08: the library id that stands for a built-in type, when the library the app shipped lists it
 * @param {string} type @param {{ lib: string }[]} library the shipped library (empty = it did not load) @returns {string | null} */
export function libraryIdFor(type, library) {
	if (!LIBRARY_TYPES.includes(type)) return null;
	const id = 'std/' + type;
	return library.some((m) => m.lib === id) ? id : null;
}

/**
 * NODE-08: what the palette and the add menu list: the enabled catalog without the types the library holds (Math,
 * Compare, Gate, Select, Map Range, Random are listed once, as library nodes). With no library they stay.
 * @template {{group: string, items: {type: string}[]}} G
 * @param {G[]} groups @param {string[]} disabled @param {{ lib: string }[]} library @returns {G[]}
 */
export function paletteCatalog(groups, disabled, library) {
	const on = enabledCatalog(groups, disabled);
	if (!on.some((g) => g.items.some((i) => libraryIdFor(i.type, library)))) return on;
	return on.map((g) => ({ ...g, items: g.items.filter((i) => !libraryIdFor(i.type, library)) })).filter((g) => g.items.length > 0);
}
