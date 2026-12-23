// Example def `castle-siege`: things that break (Inspector, Breakable). Five cannons before a castle: click one and its
// ball goes through the wall, the gate, a tower or the great window; what nothing holds up comes down and breaks up where
// it lands. The gate's fall tears the king's banner. Whole again at every start.

/** @param {string} id @param {string} type @param {any} data */
const node = (id, type, data, x = 40, y = 40) => ({ id, type, position: { x, y }, data, class: 'w-[150px]' });
const STONE = 0xa79d8c;
const STONE_DARK = 0x8d8476;
const WOOD = 0x6b4a2e;
const IRON = 0x2c2e33;
const STATIC = { mode: 'static' };
const WALL = -6;

/** a wall with its battlements, one thing @param {string} name @param {number} x @param {number} w @param {number} color @param {number} seed */
const curtain = (name, x, w, color, seed) => {
	const teeth = Math.round(w / 1.1);
	return {
		type: 'group', name, skin: 'blocks', pos: [x, 0, WALL], physics: STATIC, breakable: { pattern: 'brick', pieces: 150, strength: 0.55, seed, debris: 40, dust: 0.8 },
		children: [
			{ type: 'box', name: name + ' stones', color, roughness: 0.95, size: [w, 4, 0.8], pos: [0, 2, 0] },
			...Array.from({ length: teeth }, (_, i) => ({ type: 'box', name: name + ' merlon ' + (i + 1), color, roughness: 0.95, size: [0.6, 0.7, 0.45], pos: [((i + 0.5) / teeth - 0.5) * w, 4.35, 0.17] }))
		]
	};
};
/** @param {string} name @param {number} x @param {number} seed */
const tower = (name, x, seed) => ({
	type: 'group', name, skin: 'stone', pos: [x, 0, WALL], physics: { mode: 'static', collider: 'compound' }, breakable: { pattern: 'stone', pieces: 130, strength: 0.6, seed, debris: 45, dust: 0.9 },
	children: [
		{ type: 'cylinder', name: name + ' shaft', color: STONE_DARK, roughness: 0.95, r: 1.25, h: 6.2, pos: [0, 3.1, 0] },
		{ type: 'cylinder', name: name + ' crown', color: STONE_DARK, roughness: 0.95, r: 1.55, h: 0.8, pos: [0, 6.5, 0] }
	]
});
/** a pane of the great window @param {number} i @param {number} x @param {number} h @param {string} color */
const pane = (i, x, h, color) => ({ type: 'box', name: 'Window ' + i, color, roughness: 0.08, transparent: true, opacity: 0.55, size: [1.3, h, 0.05], pos: [x, 4.6 + h / 2, WALL - 4.4], physics: STATIC, breakable: { pattern: 'glass', pieces: 80, strength: 0.12, seed: i, debris: 25 } });

/** a cannon, the ball in its mouth, and what a click does @param {number} i @param {number} x @param {number[]} v how the ball leaves */
const cannon = (i, x, v) => {
	const turn = Math.atan2(-v[0], -v[2]);
	const [c, s] = [Math.cos(turn), Math.sin(turn)];
	/** @param {number} dz */
	const ahead = (dz) => [x - s * dz, 0, 8 - c * dz];
	const ball = ahead(1.15);
	return {
		objects: [
			{
				type: 'group', name: 'Cannon ' + i, pos: [x, 0, 8], rot: [0, turn, 0], physics: { mode: 'static', sensor: true },
				children: [
					{ type: 'cylinder', name: 'Barrel ' + i, color: IRON, metalness: 0.5, roughness: 0.45, r: 0.24, h: 1.9, pos: [0, 0.78, -0.1], rot: [Math.PI / 2 - 0.09, 0, 0] },
					{ type: 'sphere', name: 'Breech ' + i, color: IRON, metalness: 0.5, roughness: 0.45, r: 0.26, pos: [0, 0.7, 0.85] },
					{ type: 'box', name: 'Carriage ' + i, color: WOOD, roughness: 0.9, size: [0.4, 0.3, 1.5], pos: [0, 0.42, 0.3] },
					...[-0.36, 0.36].map((w, k) => ({ type: 'cylinder', name: 'Wheel ' + i + (k ? ' right' : ' left'), color: WOOD, roughness: 0.9, r: 0.42, h: 0.1, pos: [w, 0.42, 0], rot: [0, 0, Math.PI / 2] }))
				]
			},
			{ type: 'box', name: 'Cradle ' + i, color: WOOD, roughness: 0.9, size: [0.3, 0.62, 0.3], pos: [ball[0], 0.31, ball[2]], physics: STATIC },
			{ type: 'sphere', name: 'Ball ' + i, color: 0x1f2125, metalness: 0.4, roughness: 0.5, r: 0.2, pos: [ball[0], 0.82, ball[2]], physics: { mode: 'dynamic', mass: 40, ccd: true } }
		],
		graph: {
			nodes: [
				node('cn1', 'onclick', { label: 'On Click' }),
				node('cn2', 'once', { label: 'Once', pulse: 0.3, perPlay: true }, 220),
				node('cn3', 'setvelocity', { label: 'Set Velocity', mode: 'once', x: v[0], y: v[1], z: v[2], target: 'Ball ' + i }, 420),
				node('cn4', 'camerashake', { label: 'Camera Shake', strength: 0.12, seconds: 0.3, who: 'everyone' }, 420, 200)
			],
			edges: [
				{ id: 'e-cn1-cn2.trigger', source: 'cn1', target: 'cn2', targetHandle: 'trigger' },
				{ id: 'e-cn2-cn3.trigger', source: 'cn2', target: 'cn3', targetHandle: 'trigger' },
				{ id: 'e-cn2-cn4.trigger', source: 'cn2', target: 'cn4', targetHandle: 'trigger' }
			]
		}
	};
};
const CANNONS = [
	cannon(1, -6, [-0.6, 3.4, -27]),
	cannon(2, -3, [0.4, 3.2, -28]),
	cannon(3, 0, [0, 2.4, -26]),
	cannon(4, 3, [2.6, 4.6, -27]),
	cannon(5, 6, [-6.4, 11.2, -24])
];

module.exports = {
	kind: 'example',
	slug: 'castle-siege',
	title: 'Castle Siege',
	description: 'Five loaded cannons and a castle. Click a cannon and watch the wall, the gate, a tower or the great window come down stone by stone',
	license: 'CC0-1.0',
	author: 'theprototype',
	tags: ['breaking', 'physics', 'cloth', 'castle', 'showcase'],
	env: {
		preset: 'daylight',
		exposure: 1.9,
		background: { top: '#4f6f96', bottom: '#f0c79a' },
		fog: { color: '#e2bd96', near: 35, far: 130 },
		ground: { color: '#6f6a45', roughness: 1 },
		sun: { color: '#ffdcae', intensity: 4.6, dir: [-0.5, 0.62, 0.75] },
		hemi: { sky: '#c4d6f0', ground: '#8f8560', intensity: 2.8 }
	},
	view: { pos: [-5.5, 3.6, 13.5], target: [0.6, 2.4, -4] },
	physics: { simOnLoad: true },
	objects: [
		curtain('West wall', -6.1, 6, STONE, 3),
		curtain('East wall', 6.1, 6, STONE, 8),
		tower('West gate tower', -2.35, 5),
		tower('East gate tower', 2.35, 12),
		{ type: 'box', name: 'Gate', skin: 'wood', color: 0x8a623f, roughness: 0.85, size: [2.3, 3.4, 0.22], pos: [0, 1.7, WALL], physics: STATIC, breakable: { pattern: 'wood', pieces: 70, strength: 0.4, hold: 'edges', grain: 'y', debris: 40 } },
		// the keep behind, and the great window in it
		{ type: 'box', name: 'Keep', skin: 'stone', color: STONE_DARK, roughness: 0.95, size: [9, 4.6, 3.4], pos: [0, 2.3, WALL - 5.6], physics: STATIC },
		{ type: 'box', name: 'Keep left', skin: 'stone', color: STONE_DARK, roughness: 0.95, size: [2.2, 5, 3.4], pos: [-3.4, 7.1, WALL - 5.6], physics: STATIC },
		{ type: 'box', name: 'Keep right', skin: 'stone', color: STONE_DARK, roughness: 0.95, size: [2.2, 5, 3.4], pos: [3.4, 7.1, WALL - 5.6], physics: STATIC },
		{ type: 'box', name: 'Keep roof', skin: 'stone', color: STONE, roughness: 0.95, size: [9.4, 0.7, 3.8], pos: [0, 9.6, WALL - 5.6], physics: STATIC },
		pane(1, -1.45, 4.3, '#c2473d'),
		pane(2, 0, 4.3, '#d9a23a'),
		pane(3, 1.45, 4.3, '#3f6fb5'),
		{ type: 'light', kind: 'point', name: 'Hall light', color: 0xffc27a, intensity: 40, distance: 12, pos: [0, 6.4, WALL - 5.6] },
		// the king's banner on its own poles before the gate, and two war banners
		...[
			['King\'s banner', 0, 5.9, 2.6, '#8f1d22', WALL + 1.9],
			['West banner', -8.6, 4.4, 1.5, '#274a86', WALL + 2.4],
			['East banner', 8.6, 4.4, 1.5, '#274a86', WALL + 2.4]
		].flatMap(([name, x, y, w, color, z]) => [
			{ type: 'cylinder', name: name + ' rail', color: WOOD, r: 0.05, h: Number(w) + 0.5, pos: [x, y, z], rot: [0, 0, Math.PI / 2] },
			...[-1, 1].map((side) => ({ type: 'cylinder', name: name + (side < 0 ? ' left' : ' right') + ' pole', color: WOOD, r: 0.06, h: y, pos: [Number(x) + (side * (Number(w) + 0.4)) / 2, Number(y) / 2, z], physics: STATIC })),
			{ type: 'cloth', preset: 'banner', name, color, side: 'double', roughness: 0.95, pos: [x, Number(y) - 1.05, z], scale: [Number(w) / 0.8, 1, 1], cloth: { fabric: 'cotton', wind: 0.5, tear: { on: true, strength: 0.45, worn: 0.12, fray: 0.7 } } }
		]),
		{ type: 'box', name: 'Earthwork', color: 0x7a6b48, roughness: 1, size: [17, 0.12, 4], pos: [0, 0.02, 8.2], physics: STATIC },
		...CANNONS.flatMap((c) => c.objects)
	],
	graphs: {
		...Object.fromEntries(CANNONS.map((c, i) => ['Cannon ' + (i + 1), c.graph])),
		Gate: {
			nodes: [node('gt1', 'onbreak', { label: 'On Break', pulse: 0.3, when: 'first' }), node('gt2', 'tearcloth', { label: 'Tear Cloth', how: 'strips', target: 'King\'s banner' }, 240)],
			edges: [{ id: 'e-gt1-gt2.trigger', source: 'gt1', target: 'gt2', targetHandle: 'trigger' }]
		}
	},
	generate: [{ tool: 'set_sky', on: 'Keep', args: { wind: { strength: 5, direction: -20, gust: 0.5 } } }],
	generateWaitMs: 1500
};
