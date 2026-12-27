// THE HAIR TOOLBOX'S LAYOUT, all of it: which tools it has and in what order, where it sits, and what each setting starts as. These are
// the suggested settings of the Hair colours tryout page; another pick changes this file only. A person's own settings go over them.

/** 'under' = below the head, at the bottom of the view; 'side' = a column at the right */
export const PLACE = /** @type {'under' | 'side'} */ ('under');

/** the ready looks (hairLooks.js), before the brushes */
export const LOOKS = { value: 'looks', label: 'Looks', hint: 'Ready colours, one tap each' };

/** size = half the brush's width, in pixels of the screen */
export const TOOLS = [
	{ value: 'colour', label: 'Colour', size: 46, hint: 'Stroke the hair to colour it' },
	{ value: 'lights', label: 'Highlights', size: 56, hint: 'Stroke to colour thin strands among the rest' },
	{ value: 'strand', label: 'One strand', size: 14, hint: 'Press the hair to colour one strand' },
	{ value: 'inner', label: 'Inside', size: 56, hint: 'Stroke to colour only the hair that lies under the rest' },
	{ value: 'off', label: 'Take off', size: 46, hint: 'Stroke to bring back the hair’s own colour' }
];

/** which part of the hair a stroke takes */
export const WHERE = [
	{ value: 'here', label: 'Only here' },
	{ value: 'whole', label: 'Whole hair' },
	{ value: 'roots', label: 'Roots' },
	{ value: 'tips', label: 'Tips' }
];

/** where highlights start, and how wide each is (hairMap.js WIDTHS; one for the whole head) */
export const LIGHTS = [
	{ value: 'whole', label: 'From the root' },
	{ value: 'lengths', label: 'Balayage' }
];
export const WIDE = [
	{ value: 'fine', label: 'Fine' },
	{ value: 'medium', label: 'Medium' },
	{ value: 'wide', label: 'Wide' }
];
/** how far down the hair two or three colours change, in percent */
export const TURN = { min: 15, max: 85 };

/** strength in percent; share = how many of a hundred strands become highlights; turn = of TURN; colours = how many from root to tip (two or three always take the whole hair). Two-finger zoom is off for every brush (brushTouch.js) */
export const START = Object.freeze({ tool: 'colour', where: 'here', many: 1, strength: 70, share: 35, from: 'whole', turn: 50, mirror: true, colours: ['#e6397c', '#ff7a3d', '#f4c542'] }); // tokens-ok: hair colours (data, not UI)

/** one tap each; any other through the colour field */
export const DOTS = ['#e6397c', '#ff7a3d', '#f4c542', '#4fae5a', '#19b5b0', '#2f6fe0', '#6a45d1', '#b23fc4', '#e9dcc0', '#b98a4e', '#8a3a1c', '#5b3a24', '#15161a', '#c9ced6']; // tokens-ok: hair colours (data, not UI)

export const SIZES = { min: 8, max: 90 };
