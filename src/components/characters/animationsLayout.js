// 206 A1: HOW THE ANIMATIONS WINDOW IS LAID OUT, and nothing else. A different pick changes this file only.
// Each value is also a switch in the window (View); a person's own choice is kept on their device.

/**
 * @typedef {{size: 'small' | 'medium' | 'large', group: 'kind' | 'source', tap: 'try' | 'use', play: 'all' | 'one'}} AnimationsLayout
 *   tap = what a press on a movement does: try it large first, or put it on the figure at once
 *   play = which pictures move: every one in view, or only the chosen one
 */

/** @type {AnimationsLayout} */
export const DEFAULT_LAYOUT = Object.freeze({ size: 'medium', group: 'kind', tap: 'try', play: 'all' });

/** the smallest width of one picture, px */
export const TILE = Object.freeze({ small: 84, medium: 116, large: 168 });
/** the chosen movement's large picture, px high */
export const STAGE_HEIGHT = 200;
/** the window's width on a desktop (a phone always gets the whole screen) @type {'sm' | 'md' | 'lg' | 'xl'} */
export const WINDOW_WIDTH = 'md';

/** the switches, in the order View shows them @type {{key: keyof AnimationsLayout, label: string, options: [string, string][]}[]} */
export const LAYOUT_SWITCHES = [
	{ key: 'size', label: 'Pictures', options: [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']] },
	{ key: 'group', label: 'Sorted by', options: [['kind', 'Kind'], ['source', 'Source']] },
	{ key: 'tap', label: 'A press', options: [['try', 'Tries it'], ['use', 'Uses it']] },
	{ key: 'play', label: 'Moving', options: [['all', 'All in view'], ['one', 'Only the chosen one']] }
];

/** what was kept on this device, made whole @param {any} raw @returns {AnimationsLayout} */
export function layoutOf(raw) {
	/** @type {any} */
	const out = { ...DEFAULT_LAYOUT };
	for (const { key, options } of LAYOUT_SWITCHES) if (options.some(([v]) => v === raw?.[key])) out[key] = raw[key];
	return out;
}
