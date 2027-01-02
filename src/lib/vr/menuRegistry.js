// play-diet-195: the VR radial menu's REGISTRY and ring navigation, a leaf (svelte/store only). Boot code
// (tours, the SDK, module hooks) registers entries before any headset exists; the menu itself
// (vrRadialMenu.js, the VR controls chunk) loads when VR is entered and reads the same Map.
import { writable } from 'svelte/store';

/** 36 (R11): the last activated sector + when — VRMenu flashes it @type {import('svelte/store').Writable<{id: string, at: number}>} */
export const vrMenuPressed = writable({ id: '', at: 0 });

/** the ring currently shown: 'root' or a sub-ring group name */
export const activeRing = writable('root');
/** bumps whenever the registry changes so the menu re-derives */
export const ringVersion = writable(0);

// navigation STACK (109): rings can nest (System ▸ Mic ▸) — Back pops one
// level instead of teleporting to root
let ringStack = ['root'];
/** @param {string} ring */
export function pushRing(ring) {
	// a page the first page opens starts the way anew: a style that shows those pages all the time (the tablet's
	// side) goes from one to the other, and Back does not walk through them. The round menu only reaches them from the first page
	if (ringStack.length > 1 && (registry.get('root') ?? []).some((e) => e.ring === ring)) ringStack = ['root'];
	ringStack.push(ring);
	activeRing.set(ring);
}
export function popRing() {
	if (ringStack.length > 1) ringStack.pop();
	activeRing.set(ringStack[ringStack.length - 1]);
}
export function resetRings() {
	ringStack = ['root'];
	activeRing.set('root');
}

/** a style that is not a ring says which buttons it shows, so the stick can move a cursor over them (menuTablet.js tabletStep);
 * null = the round menu, where the stick points at a sector @type {import('svelte/store').Writable<null | {side: string[], top: string[], grid: string[], out: string, more: boolean, cols?: number, quick?: string[]}>} */
export const menuStickIds = writable(null);

/** @type {Map<string, any[]>} group -> entries */
export const registry = new Map();

/** 36: the old System ring became Settings — an entry a module still files under 'system' lands there */
const GROUP_ALIASES = /** @type {Record<string, string>} */ ({ system: 'settings' });

/**
 * Register (or replace, by id) a radial menu entry.
 * @param {{id: string, group?: string, label: string | (() => string), order?: number,
 *   ring?: string, action?: () => void, active?: () => boolean,
 *   color?: string, closes?: boolean, visible?: () => boolean,
 *   disabled?: () => boolean, icon?: string | (() => string), value?: () => string, shape?: string}} entry
 * `ring` makes it a navigation sector into that sub-ring; `color` renders the
 * sector as a swatch; `closes` closes the menu after the action runs;
 * `disabled` greys the sector out and blocks activation (D4). 36: `icon` = a lucide name (the
 * desktop menu's icon for the same command, drawn above the label); `value` = a second, smaller
 * line (a setting's current value). `shape` = the button shape it asks a menu style for (menuList.js MENU_SHAPES).
 */
export function registerVRMenuEntry(entry) {
	const group = GROUP_ALIASES[entry.group ?? 'root'] ?? entry.group ?? 'root';
	let list = registry.get(group);
	if (!list) {
		list = [];
		registry.set(group, list);
	}
	const existing = list.findIndex((e) => e.id === entry.id);
	if (existing >= 0) list[existing] = entry;
	else list.push(entry);
	ringVersion.update((v) => v + 1);
}

/**
 * Remove a registered entry (A2: module teardown for the dev-mode reload).
 * @param {string} id the FULL id as registered (module entries carry the
 * `moduleId:` prefix the SDK adds) @param {string=} group
 */
export function unregisterVRMenuEntry(id, group = 'root') {
	const list = registry.get(GROUP_ALIASES[group] ?? group);
	if (!list) return;
	const index = list.findIndex((e) => e.id === id);
	if (index < 0) return;
	list.splice(index, 1);
	ringVersion.update((v) => v + 1);
}

/**
 * Entries of a ring, in order, minus any whose `visible()` predicate is false.
 * @param {string} group
 */
export function ringEntries(group) {
	return [...(registry.get(group) ?? [])]
		.filter((e) => (e.visible ? e.visible() : true))
		.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/** every id the list has now, on every page @returns {string[]} */
export function allMenuIds() {
	return [...registry.values()].flatMap((list) => list.map((e) => e.id));
}

/** Find an entry by id across all rings @param {string} id */
export function findMenuEntry(id) {
	for (const list of registry.values()) {
		const entry = list.find((e) => e.id === id);
		if (entry) return entry;
	}
	return null;
}
