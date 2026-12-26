// 206 A1: HOW THE ANIMATIONS WINDOW IS LAID OUT, and nothing else. A different pick changes this file only.
// Each value is also a switch in the window (View); a person's own choice is kept on their device.

/**
 * @typedef {{place: 'row' | 'page', tap: 'try' | 'use', size: 'small' | 'medium' | 'large', group: 'kind' | 'source', play: 'all' | 'one'}} AnimationsLayout
 *   place = a low row under the figure with the scene in sight, or a big page of pictures
 *   tap = what a press on a movement does: try it first, or put it on the figure at once
 *   play = which pictures move: every one in view, or only the chosen one
 */

/** what a press does until the person says otherwise: in the row the figure itself shows it, on the page the large picture does @type {Record<AnimationsLayout['place'], AnimationsLayout['tap']>} */
export const TAP_OF = Object.freeze({ row: 'use', page: 'try' });

/** @type {AnimationsLayout} */
export const DEFAULT_LAYOUT = Object.freeze({ place: 'row', tap: TAP_OF.row, size: 'medium', group: 'kind', play: 'all' });

/** the smallest width of one picture on the big page, px */
export const TILE = Object.freeze({ small: 84, medium: 116, large: 168 });
/** the width of one picture in the row, px: low enough that a phone keeps the scene in sight */
export const ROW_TILE = Object.freeze({ small: 72, medium: 96, large: 132 });
/** the chosen movement's large picture on the big page, px high */
export const STAGE_HEIGHT = 200;
/** the big page's width on a desktop (a phone gives it the whole screen) */
export const WINDOW_WIDTH = '720px';
/** the row's greatest width on a desktop (a phone gives it the whole width) */
export const ROW_WIDTH = '920px';

/** the switches, in the order View shows them @type {{key: keyof AnimationsLayout, label: string, options: [string, string][]}[]} */
export const LAYOUT_SWITCHES = [
	{ key: 'place', label: 'Place', options: [['row', 'Row under the figure'], ['page', 'Big page']] },
	{ key: 'tap', label: 'A press', options: [['use', 'Uses it'], ['try', 'Tries it']] },
	{ key: 'size', label: 'Pictures', options: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']] },
	{ key: 'group', label: 'Sorted by', options: [['kind', 'Kind'], ['source', 'Source']] },
	{ key: 'play', label: 'Moving', options: [['all', 'All in view'], ['one', 'Only the chosen one']] }
];

/** only what the person chose themselves, so a default can still follow the place @param {any} raw @returns {Partial<AnimationsLayout>} */
export function picksOf(raw) {
	/** @type {any} */
	const out = {};
	for (const { key, options } of LAYOUT_SWITCHES) if (options.some(([v]) => v === raw?.[key])) out[key] = raw[key];
	return out;
}

/** the whole layout from what was picked @param {any} raw @returns {AnimationsLayout} */
export function layoutOf(raw) {
	const picks = picksOf(raw);
	return { ...DEFAULT_LAYOUT, tap: TAP_OF[picks.place ?? DEFAULT_LAYOUT.place], ...picks };
}
