// THE HAIR TOOLBOX'S LAYOUT, all of it: which tools it has and in what order, where it sits, and what each setting starts as. These are
// the suggested settings of the Hair colours tryout page; another pick changes this file only. A person's own settings go over them.

/** 'under' = below the head, at the bottom of the view; 'side' = a column at the right */
export const PLACE = /** @type {'under' | 'side'} */ ('under');

/** the ready looks (hairLooks.js), before the brushes */
export const LOOKS = { value: 'looks', label: 'Looks', hint: 'Ready colours, one tap each' };

/** size = half the brush's width, in pixels of the screen */
export const TOOLS = [
	{ value: 'colour', label: 'Colour', size: 46, hint: 'Stroke the hair to colour it' },
	{ value: 'glitter', label: 'Glitter', size: 46, hint: 'Stroke to lay glitter on the hair' },
	{ value: 'off', label: 'Take off', size: 46, hint: 'Stroke to bring back the hair’s own colour. Glitter has its own Take off' }
];

/** which part of the hair a stroke takes */
export const WHERE = [
	{ value: 'here', label: 'Only here' },
	{ value: 'whole', label: 'Whole hair' },
	{ value: 'roots', label: 'Roots' },
	{ value: 'tips', label: 'Tips' }
];

/** strength in percent; colours = how many from root to tip (two or three always take the whole hair). Two-finger zoom is off for every brush (brushTouch.js) */
export const START = Object.freeze({ tool: 'colour', where: 'here', many: 1, strength: 70, mirror: true, wipe: false, glitter: '#dfe4ee', colours: ['#e6397c', '#ff7a3d', '#f4c542'] }); // tokens-ok: hair colours (data, not UI)

/** one tap each; any other through the colour field */
export const DOTS = ['#e6397c', '#ff7a3d', '#f4c542', '#4fae5a', '#19b5b0', '#2f6fe0', '#6a45d1', '#b23fc4', '#e9dcc0', '#b98a4e', '#8a3a1c', '#5b3a24', '#15161a', '#c9ced6']; // tokens-ok: hair colours (data, not UI)

/** glitter: silver first, the rest as sold for hair */
export const GLITTER_DOTS = ['#dfe4ee', '#ffc94a', '#ff9fb0', '#ff5fa8', '#b98cff', '#6fb4ff', '#5fe0c0', '#ff7a4a']; // tokens-ok: glitter colours (data, not UI)

export const SIZES = { min: 8, max: 90 };
