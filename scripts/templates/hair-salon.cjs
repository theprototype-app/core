// Example def `hair-salon`: long hair (Inspector, Material, Long hair) on five turning heads. The lever is a hair dryer for the
// whole room (Set Wind), the button is the shower (Wetness): hair swings, blows, and hangs in dark locks when wet.
// Authored by scripts/author-templates.cjs; the def schema is the comment block at the top of that file.

/** @param {string} id @param {string} type @param {any} data */
const node = (id, type, data, x = 40, y = 40) => ({ id, type, position: { x, y }, data, class: 'w-[150px]' });
/** @param {string} from @param {string} to @param {string} handle */
const wire = (from, to, handle) => ({ id: `e-${from}-${to}.${handle}`, source: from, target: to, targetHandle: handle });

/** style, look, hair colour, skin, seconds for one turn (minus = the other way) */
const WHO = [
	['Ada', 'short', 'natural', '#20140c', 0xc68a63, 12],
	['Bea', 'bob', 'silky', '#5b2a12', 0xe0ac86, -9],
	['Cleo', 'long', 'silky', '#c49a55', 0xf0c6a4, 8],
	['Dot', 'curly', 'natural', '#7c2412', 0x8d5a3c, -10],
	['Eve', 'spiky', 'coarse', '#7fd6c9', 0xd9a27e, 9]
];
const X = (/** @type {number} */ i) => (i - 2) * 1.55;
const heads = WHO.map(([name, style, preset, color, skin], i) => ({
	type: 'group',
	name: `${name} bust`,
	pos: [X(i), 0, Math.abs(i - 2) * 0.3],
	children: [
		{ type: 'cylinder', name: `${name} stand`, color: 0x2b2e36, r: 0.36, r2: 0.44, h: 0.9, pos: [0, 0.45, 0], roughness: 0.35 },
		{ type: 'cylinder', name: `${name} neck`, color: skin, r: 0.15, r2: 0.24, h: 0.5, pos: [0, 1.12, -0.03], roughness: 0.6 },
		{ type: 'sphere', name, color: skin, r: 0.46, pos: [0, 1.72, 0], roughness: 0.55, hair: { style, preset, color } },
		{ type: 'sphere', name: `${name} left eye`, color: 0x16181d, r: 0.045, pos: [-0.15, 1.74, 0.425], roughness: 0.15 },
		{ type: 'sphere', name: `${name} right eye`, color: 0x16181d, r: 0.045, pos: [0.15, 1.74, 0.425], roughness: 0.15 },
		{ type: 'sphere', name: `${name} nose`, color: skin, r: 0.05, pos: [0, 1.65, 0.46], roughness: 0.5 }
	]
}));

module.exports = {
	kind: 'example',
	slug: 'hair-salon',
	title: 'Hair salon',
	description: 'Five heads of real strands. Press Play, turn on the dryer, then the shower, and watch the hair blow and drip',
	license: 'CC0-1.0',
	author: 'theprototype',
	tags: ['hair', 'wind', 'rain', 'toy'],
	env: {
		preset: 'custom',
		base: 'studio',
		exposure: 1.35,
		background: { top: '#8f86b8', bottom: '#e8c6bd' },
		sun: { color: '#fff0dc', intensity: 3.6, dir: [-0.45, 0.8, 0.75] },
		hemi: { sky: '#cfd6ff', ground: '#b08a7c', intensity: 1.7 }
	},
	view: { pos: [0, 2.2, 7.6], target: [0, 1.4, 0] },
	objects: [
		{ type: 'cylinder', name: 'Floor', color: 0xb58d90, r: 7.5, h: 0.2, pos: [0, -0.1, 0], roughness: 0.7, physics: { mode: 'static' } },
		...heads,
		{ type: 'box', name: 'Dryer switch', color: 0xf0a33c, size: [0.5, 0.5, 0.2], bevel: 0.06, pos: [-1.1, 0.45, 2.7], roughness: 0.4, physics: { mode: 'static' } },
		{ type: 'box', name: 'Shower switch', color: 0x3c9df0, size: [0.5, 0.5, 0.2], bevel: 0.06, pos: [1.1, 0.45, 2.7], roughness: 0.4, physics: { mode: 'static' } },
		{ type: 'box', name: 'Dryer label', color: 0xffffff, size: [0.26, 0.06, 0.02], pos: [-1.1, 0.45, 2.81] },
		{ type: 'box', name: 'Shower label', color: 0xffffff, size: [0.06, 0.26, 0.02], pos: [1.1, 0.45, 2.81] },
		{ type: 'light', kind: 'spot', name: 'Key light', color: 0xfff2e2, intensity: 90, angle: 0.7, penumbra: 0.7, distance: 16, pos: [-2.5, 4.6, 6], target: [0, 1.5, 0], castShadow: false },
		{ type: 'light', kind: 'point', name: 'Rim light', color: 0xffb48a, intensity: 14, distance: 9, pos: [-3.6, 3.4, -3] },
		{ type: 'light', kind: 'point', name: 'Back light', color: 0x8ab4ff, intensity: 14, distance: 9, pos: [3.6, 3.4, -3] }
	],
	graphs: {
		...Object.fromEntries(WHO.map(([name, , , , , turn], i) => [`${name} bust`, { nodes: [node('hs-t' + i, 'turntable', { label: 'Turntable', seconds: Math.abs(turn), reverse: turn < 0 })], edges: [] }])),
		'Dryer switch': {
			nodes: [node('hs-d1', 'onclick', { label: 'On Click' }), node('hs-d2', 'latch', { label: 'Latch' }, 240), node('hs-d3', 'setwind', { label: 'Set Wind', strength: 12, direction: 90, gust: 0.7 }, 440)],
			edges: [wire('hs-d1', 'hs-d2', 'toggle'), wire('hs-d2', 'hs-d3', 'enabled')]
		},
		'Shower switch': {
			nodes: [
				node('hs-s1', 'onclick', { label: 'On Click' }),
				node('hs-s2', 'latch', { label: 'Latch' }, 240),
				...WHO.flatMap(([name], i) => [node('hs-w' + i, 'wetness', { label: 'Wetness', amount: 0 }, 440, 40 + i * 120), node('hs-o' + i, 'objectselector', { label: 'Object Selector', selected: name }, 660, 40 + i * 120)])
			],
			edges: [wire('hs-s1', 'hs-s2', 'toggle'), ...WHO.flatMap((_, i) => [wire('hs-s2', 'hs-w' + i, 'amount'), { id: 'e-hs-w' + i, source: 'hs-w' + i, target: 'hs-o' + i }])]
		}
	}
};
