// ONE LIST, MANY LOOKS. Everything the VR menu can do, as plain items: what it is called, its icon, the page it
// opens, its state, its press. A menu style (the round menu, later others) only DRAWS this list; it adds no item
// and no power of its own. The items come from the one registry (menuRegistry.js), where the app and modules file them.
import { ringEntries, hubEntry, ringTitle, entryLabel, entryIcon } from './vrRadialMenu';
import { executeVRMenuAction } from './radial.js';

/** the button shapes a style can draw @typedef {'square' | 'rounded' | 'round' | 'pill' | 'hexagon' | 'wedge'} MenuShape */
export const MENU_SHAPES = /** @type {MenuShape[]} */ (['square', 'rounded', 'round', 'pill', 'hexagon', 'wedge']);

/**
 * @typedef {object} MenuItem
 * @property {string} id the item's own name; a press is press(), the same as the laser's press on it
 * @property {string} words
 * @property {string | null} icon a lucide name
 * @property {MenuShape | null} shape the button shape the item asks for; null = the style's own (the round menu draws sectors whatever it says)
 * @property {string} value a second, smaller line (a setting's value), or ''
 * @property {string | null} page the page this item opens, or null when it acts
 * @property {string | null} colour a colour swatch item
 * @property {boolean} on lit: the state it shows is on (read when asked, it follows the app)
 * @property {boolean} off greyed: it cannot be pressed now (read when asked)
 * @property {() => void} press
 */

/** @param {any} entry a registry entry @returns {MenuItem} */
export function menuItem(entry) {
	return {
		id: entry.id,
		words: entryLabel(entry),
		icon: entryIcon(entry),
		shape: MENU_SHAPES.includes(entry.shape) ? entry.shape : null,
		value: entry.value ? entry.value() : '',
		page: entry.ring ?? null,
		colour: entry.color ?? null,
		get on() {
			return !!entry.active?.();
		},
		get off() {
			return !!entry.disabled?.();
		},
		press: () => executeVRMenuAction(entry.id)
	};
}

/**
 * One page of the menu: its title, its items in order, and the way out (Close, Back, or Selected on the first page
 * while something is selected).
 * @param {string} page 'root' or the name of a page @param {boolean} hasSelection
 * @returns {{page: string, title: string, out: {id: string, words: string, icon: string, press: () => void}, items: MenuItem[]}}
 */
export function menuPage(page, hasSelection) {
	const hub = hubEntry(page, hasSelection);
	return {
		page,
		title: ringTitle(page),
		out: { id: hub.id, words: hub.label, icon: hub.icon, press: () => executeVRMenuAction(hub.id) },
		items: ringEntries(page).map(menuItem)
	};
}
