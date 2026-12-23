// Example def `torn-banners`: cloth that tears (Inspector, Cloth, Tears). A castle gate with war banners: the red button
// blows up a gale that shreds the worn ones, the great blade swings when it is clicked and cuts two hanging sheets in
// half, and the first banner to give parts the veil in the gate. Whole again at every start.
const { A, P, COLLIDERS, namer, piece } = require('./_level-kit.cjs');

/** @param {string} id @param {string} type @param {any} data */
const node = (id, type, data, x = 40, y = 40) => ({ id, type, position: { x, y }, data, class: 'w-[150px]' });
const WOOD = 0x5a4030;
const IRON = 0x3a3e46;
const STATIC = { mode: 'static' };
const WALL = -6;

/** the wall with its gate, two towers, battlements and the flagstones before it */
function castle() {
	const n = namer();
	/** @type {any[]} */
	const o = [];
	for (const x of [-6, -4, -2, 2, 4, 6]) o.push(piece(A, 'WallStone', n('Wall'), [x, 0, WALL]));
	for (const x of [-6, -4, -2, 0, 2, 4, 6]) {
		o.push(piece(A, 'WallStone', n('Upper wall'), [x, 3, WALL]));
		o.push(piece(A, 'Battlement', n('Battlement'), [x, 6, WALL]));
	}
	for (const x of [-1, 1]) o.push(piece(A, 'Pillar', n('Gate pillar'), [x, 0, WALL + 0.2]));
	for (const x of [-8.2, 8.2]) for (const y of [0, 3, 6]) o.push(piece(A, 'Tower', n(x < 0 ? 'West tower' : 'East tower'), [x, y, WALL]));
	for (const x of [-7, -5, -3, -1, 1, 3, 5, 7]) for (const z of [-5, -3, -1, 1, 3]) o.push(piece(A, 'FloorStone', n('Flagstone'), [x, 0, z]));
	for (const x of [-2.1, 2.1]) o.push(piece(P, 'WallTorch', n('Wall torch'), [x, 1.6, WALL + 0.125], 0, { physics: COLLIDERS.sensor }));
	o.push(piece(P, 'Chest', 'Treasure chest', [0, 0.1, WALL - 1.6]));
	o.push(piece(P, 'CrateStack', 'Crate stack', [6.4, 0, -4.4], -0.6));
	o.push(piece(P, 'Barrel', n('Barrel'), [-6.6, 0, -4.6], 0));
	return o;
}
/** a war banner on the wall @param {string} name @param {number} x @param {string} color @param {number} worn */
const banner = (name, x, color, worn) => [
	{ type: 'cylinder', name: name + ' pole', color: WOOD, r: 0.05, h: 1.75, pos: [x, 5.7, WALL + 0.8], rot: [0, 0, Math.PI / 2] },
	{ type: 'cloth', preset: 'banner', name, color, side: 'double', roughness: 0.95, pos: [x, 4.05, WALL + 0.8], scale: [1.75, 1.6, 1], cloth: { fabric: 'cotton', wind: 0.6, tear: { on: true, strength: 0.32, worn, fray: 0.8 } } }
];
const SWEEP = 0.2; // the plane the blade swings in
const AXE = 4.4; // and where it hangs
/** a sheet for the blade @param {string} name @param {number} x */
const sheet = (name, x) => [
	{ type: 'cloth', preset: 'banner', name, color: '#e9dfc6', side: 'double', roughness: 0.95, pos: [x, 1.95, SWEEP], scale: [1.4, 1.05, 1], cut: ['Blade edge'], cloth: { fabric: 'canvas', wind: 0.3, tear: { on: true, strength: 0.9, fray: 0.6 } } }
];

module.exports = {
	kind: 'example',
	slug: 'torn-banners',
	title: 'Torn Banners',
	description: 'War banners on a castle gate. Press the red button and a gale tears them to rags, click the great blade and it swings through the sheets',
	license: 'CC0-1.0',
	author: 'theprototype',
	tags: ['cloth', 'tearing', 'wind', 'castle', 'showcase'],
	env: {
		preset: 'daylight',
		exposure: 1.15,
		background: { top: '#41566f', bottom: '#e2b48c' },
		fog: { color: '#d8b190', near: 30, far: 110 },
		ground: { color: '#6b5a45', roughness: 0.95 },
		sun: { color: '#ffe6c4', intensity: 4.4, dir: [-0.6, 0.55, 0.6] },
		hemi: { sky: '#c4d4ec', ground: '#8a745a', intensity: 1.7 }
	},
	view: { pos: [-3.4, 2.8, 7.6], target: [0.5, 2.7, -2.5] },
	physics: { simOnLoad: true },
	objects: [
		...castle(),
		...banner('Red banner', -5, '#a3241f', 0.55),
		...banner('Gold banner', -2.7, '#c98f22', 0.3),
		...banner('Blue banner', 2.7, '#2a4f8f', 0.3),
		...banner('Green banner', 5, '#2f6b45', 0.55),
		// the veil in the gate: parted by the first banner that gives
		{ type: 'cloth', preset: 'curtain', name: 'Gate veil', color: '#6d4a8a', side: 'double', opacity: 0.94, pos: [0, 1.52, WALL], scale: [0.95, 1.36, 1], cloth: { wind: 0.15, gather: 0.1, tear: { on: true, strength: 1, seam: 'strips', fray: 0.5 } } },
		{ type: 'light', kind: 'point', name: 'Treasure glow', color: 0xffc04d, intensity: 14, distance: 7, pos: [0, 1.4, WALL - 1.2] },
		// the gantry, its rope of sheets and the blade
		{ type: 'box', name: 'Gantry left', color: WOOD, size: [0.2, 4.3, 0.2], pos: [AXE - 2.6, 2.15, SWEEP], physics: STATIC },
		{ type: 'box', name: 'Gantry right', color: WOOD, size: [0.2, 4.3, 0.2], pos: [AXE + 2.6, 2.15, SWEEP], physics: STATIC },
		{ type: 'box', name: 'Gantry beam', color: WOOD, size: [5.8, 0.24, 0.28], pos: [AXE, 4.4, SWEEP], physics: STATIC },
		{ type: 'cylinder', name: 'Sheet rail left', color: IRON, r: 0.025, h: 1.5, pos: [AXE - 1.85, 3, SWEEP], rot: [0, 0, Math.PI / 2] },
		{ type: 'cylinder', name: 'Sheet rail right', color: IRON, r: 0.025, h: 1.5, pos: [AXE + 1.85, 3, SWEEP], rot: [0, 0, Math.PI / 2] },
		...sheet('Left sheet', AXE - 1.75),
		...sheet('Right sheet', AXE + 1.75),
		{
			type: 'group', name: 'Great blade', pos: [AXE, 4.28, SWEEP],
			children: [
				{ type: 'cylinder', name: 'Blade shaft', color: WOOD, r: 0.045, h: 2.5, pos: [0, -1.25, 0] },
				{ type: 'cylinder', name: 'Blade head', color: 0xc4cad2, r: 0.5, h: 0.05, pos: [0, -2.5, 0], rot: [Math.PI / 2, 0, 0], metalness: 0.35, roughness: 0.35 },
				{ type: 'box', name: 'Blade edge', color: 0xe2e6ec, size: [0.03, 0.03, 0.8], pos: [0, -2.5, 0], metalness: 0.35, roughness: 0.3 }
			]
		},
		{ type: 'box', name: 'Button stand', color: 0x5b6068, size: [0.5, 0.9, 0.5], pos: [-1.6, 0.55, 2.4], physics: STATIC },
		{ type: 'cylinder', name: 'Gale button', color: 0xcc3322, r: 0.2, h: 0.16, pos: [-1.6, 1.08, 2.4], emissive: 0x661a10 }
	],
	graphs: {
		'Gale button': {
			nodes: [node('tb1', 'onclick', { label: 'On Click' }), node('tb2', 'latch', { label: 'Latch' }, 240), node('tb3', 'setwind', { label: 'Set Wind', strength: 24, direction: -25, gust: 0.8, enabled: true }, 440)],
			edges: [
				{ id: 'e-tb1-tb2.toggle', source: 'tb1', target: 'tb2', targetHandle: 'toggle' },
				{ id: 'e-tb2-tb3.enabled', source: 'tb2', target: 'tb3', targetHandle: 'enabled' }
			]
		},
		'Great blade': {
			nodes: [node('gb1', 'onclick', { label: 'On Click' }), node('gb2', 'oscillate', { label: 'Swing', property: 'rotation', axis: 'z', amplitude: 62, period: 3.4, damping: 0.06, wave: 'sine', pivot: 'top' }, 240)],
			edges: [{ id: 'e-gb1-gb2.trigger', source: 'gb1', target: 'gb2', targetHandle: 'trigger' }]
		},
		'Red banner': {
			nodes: [node('rb1', 'ontear', { label: 'On Tear', pulse: 0.3, when: 'first' }), node('rb2', 'tearcloth', { label: 'Tear Cloth', how: 'seam', target: 'Gate veil' }, 240)],
			edges: [{ id: 'e-rb1-rb2.trigger', source: 'rb1', target: 'rb2', targetHandle: 'trigger' }]
		}
	},
	generate: [{ tool: 'set_sky', on: 'Button stand', args: { wind: { strength: 4, direction: -30, gust: 0.5 } } }],
	generateWaitMs: 1500
};
