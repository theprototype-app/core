// Example def `night-street`: rain on an old town street at night (Configure Scene, Rain and wetness). Neon and lit
// windows in the puddles, dry ground under the awning, a dry ring round the fire (Wet Zone), and two plates on the
// notice board that stop and start the rain. The houses and props are kit pieces, so the file stays small.
// Authored by scripts/author-templates.cjs; the def schema is the comment block at the top of that file.

const { A, N, P, I, TK, PI, H, namer, piece, playPhysics } = require('./_level-kit.cjs');

/** @param {string} id @param {string} type @param {any} data */
const node = (id, type, data, x = 40, y = 40) => ({ id, type, position: { x, y }, data, class: 'w-[150px]' });
/** a button that sets the rain in Play @param {string} id @param {number} level @param {number} seconds */
const rainButton = (id, level, seconds) => ({
	nodes: [node(id + 'a', 'onclick', { label: 'On Click' }), node(id + 'b', 'setrain', { label: 'Set Rain', level, seconds }, 260)],
	edges: [{ id: `e-${id}a-${id}b.trigger`, source: id + 'a', target: id + 'b', targetHandle: 'trigger' }]
});

const FRONT = -4; // where the house fronts stand
const FLOOR = 0.1; // the pavement's top
const n = namer();
/** a glowing sheet behind a window @param {number[]} pos @param {number} glow @param {number} [yaw] @param {number} [color] */
const glowPane = (pos, glow, yaw = 0, color = 0xff8c34) => ({ type: 'box', name: n('Window light'), color: 0x2a1a0c, size: [1.3, 1.5, 0.04], pos, ...(yaw ? { rot: [0, yaw, 0] } : {}), emissive: color, emissiveIntensity: glow, shadow: false });

/** one house front along x: `floors` rows of cells, 'w' wall, 'o' lit window, 'x' dark window, 'd' door
 * @param {string} name @param {number} x0 the left cell's middle @param {string} wall @param {string[]} floors from the ground up */
function house(name, x0, wall, floors) {
	const o = [];
	const wide = floors[0].length * 2;
	floors.forEach((row, f) => {
		const y = FLOOR + f * 3;
		[...row].forEach((c, i) => {
			const x = x0 + i * 2;
			const kind = c === 'd' ? 'Door' : c === 'w' ? '' : 'Window';
			o.push(piece(A, wall + kind, n(name + ' wall'), [x, y, FRONT]));
			if (c === 'd') o.push(piece(A, 'Door', name + ' door', [x, y, FRONT]));
			if (c === 'o' || c === 'x') o.push(piece(A, 'Window', n(name + ' window'), [x, y, FRONT]));
			if (c === 'o') {
				// no two rooms alike: warm, amber or a cold lamp, bright or low, some with a curtain half drawn
				const k = Math.abs(x * 7 + f * 3) % 5;
				o.push(glowPane([x, y + 1.6, FRONT - 0.17], [2.6, 1, 1.9, 0.6, 1.5][k], 0, [0xff9a42, 0xff6a2a, 0xffa858, 0xff7a34, 0xd8c8a0][k]));
				if (k % 2 === 0) o.push({ type: 'box', name: n('Curtain'), color: 0x5a1f18, size: [0.4, 1.3, 0.03], pos: [x + (k ? 0.36 : -0.36), y + 1.6, FRONT - 0.13], emissive: 0x9a2c14, emissiveIntensity: 0.5, shadow: false });
			}
		});
		if (f) for (let i = 0; i < row.length; i++) o.push(piece(A, 'Beam', n(name + ' beam'), [x0 + i * 2, y - 0.15, FRONT + 0.1]));
	});
	const top = FLOOR + floors.length * 3;
	const mid = x0 + wide / 2 - 1;
	// what stands behind the front: keeps the light in and the roof shut
	o.push({ type: 'box', name: name + ' rooms', color: 0x2a2622, size: [wide - 0.05, top, 3.7], pos: [mid, top / 2, FRONT - 2.1], roughness: 0.95 });
	for (let i = 0; i < floors[0].length; i++) o.push(piece(A, 'RoofSlope', n(name + ' roof'), [x0 + i * 2, top, FRONT - 1]));
	return o;
}

/** the street: cobbles with the pavement's kerb behind them, their top at 0 */
function ground() {
	const o = [];
	for (let x = -10; x <= 14; x += 2) {
		for (let z = 0; z <= 10; z += 2) o.push(piece(TK, 'Road', n('Road'), [x, -0.2, z], ((x + z) / 2) % 2 ? PI : 0, { physics: { mode: 'static' } }));
		o.push(piece(TK, 'RoadCurb', n('Kerb'), [x, -0.2, -2], 0, { physics: { mode: 'static' } }));
		o.push(piece(TK, 'Sidewalk', n('Pavement'), [x, -0.2, -4], 0, { physics: { mode: 'static' } }));
	}
	return o;
}

/** a street lamp with its light @param {number} x @param {number} z @param {number} power */
const lamp = (x, z, power) => [
	piece(TK, 'LampPost', n('Lamp post'), [x, FLOOR, z]),
	{ type: 'light', name: n('Lamp light'), color: 0xffc27a, intensity: power, distance: 13, decay: 2, pos: [x, 3.05, z + 0.45] }
];
/** a plate to click @param {string} name @param {number} color @param {number} y */
const plate = (name, color, y) => ({ type: 'box', name, color, size: [1.15, 0.36, 0.05], bevel: 0.02, pos: [6.4, y, -0.23], roughness: 0.5 });
/** neon lettering @param {string} name @param {string} text @param {string} neon @param {number} size @param {number[]} position */
const neon = (name, text, neon, size, position) => ({ tool: 'create_text', on: 'Awning', args: { name, text, font: 'rounded', size, neon, emissive: 4, position } });
/** the words on a plate @param {string} on @param {string} text @param {string} color */
const label = (on, text, color) => ({ tool: 'create_text', on, args: { name: on + ' words', text, font: 'rounded', size: 0.17, color, emissive: 1.6, parentUuid: '$' + on, position: [0, 0, 0.035] } });

module.exports = {
	kind: 'example',
	slug: 'night-street',
	title: 'Night street in the rain',
	description: 'Neon and lit windows in the puddles, a dry spot under the awning and another by the fire. Stop the rain and watch the street dry',
	license: 'CC0-1.0',
	author: 'theprototype',
	tags: ['rain', 'night', 'light', 'kits'],
	env: {
		preset: 'custom',
		base: 'night',
		exposure: 1,
		background: { top: '#0a1024', bottom: '#26304f' },
		fog: { color: '#1b2440', near: 12, far: 48 },
		sun: { color: '#8fa6d8', intensity: 0.35, dir: [0.5, 1, 0.7] },
		hemi: { sky: '#56699c', ground: '#1c1a20', intensity: 0.6 }
	},
	post: {
		enabled: true,
		effects: [
			{ id: 'ao', kind: 'ao', enabled: true, params: {} },
			{ id: 'haze', kind: 'volumetricfog', enabled: true, params: { amount: 1, color: '#8fa0c8', density: 0.018, falloff: 0.25, baseHeight: 0, scatter: 1.4, steps: 16, maxDistance: 60 } },
			{ id: 'aa', kind: 'smaa', enabled: true, params: {} },
			{ id: 'bloom', kind: 'bloom', enabled: true, params: { intensity: 0.9, luminanceThreshold: 0.75, luminanceSmoothing: 0.1, radius: 0.75 } },
			{ id: 'tone', kind: 'tonemapping', enabled: true, params: { mode: 'ACES_FILMIC' } },
			{ id: 'edge', kind: 'vignette', enabled: true, params: { offset: 0.4, darkness: 0.5, technique: 'DEFAULT' } }
		],
		changedAt: 0
	},
	physics: playPhysics([-1, 0.1, 7.5], 0),
	view: { pos: [-2.9, 1.6, 9.2], target: [0.75, 0.75, -2] },
	objects: [
		...ground(),
		...house('Corner house', -8, 'WallStone', ['oxo', 'wow', 'owo']),
		...house('Noodle bar', -2, 'WallPlaster', ['oood', 'owoo']),
		...house('Old inn', 6, 'WallStone', ['odow', 'oxow', 'wowo']),
		// the street's end, turned to face us
		...[-3, -1, 1, 3].flatMap((z, i) => [
			piece(A, i % 2 ? 'WallPlasterWindow' : 'WallPlaster', n('End wall'), [13, FLOOR, z], -H),
			piece(A, i % 2 ? 'WallPlaster' : 'WallPlasterWindow', n('End wall'), [13, FLOOR + 3, z], -H),
			piece(A, 'Window', n('End window'), [13, FLOOR + (i % 2 ? 0 : 3), z], -H),
			glowPane([13.17, FLOOR + (i % 2 ? 0 : 3) + 1.6, z], 2, -H)
		]),
		{ type: 'box', name: 'End rooms', color: 0x2a2622, size: [3, 6.1, 9], pos: [14.8, 3.05, 0], roughness: 0.95 },

		{ type: 'box', name: 'Awning', color: 0xffffff, size: [6, 0.06, 2], pos: [0, 2.86, -3], rot: [0.24, 0, 0], roughness: 0.95, sheen: 0.4, sheenColor: 0xff9d8a, sheenRoughness: 0.6 },
		{ type: 'box', name: 'Awning edge', color: 0xffffff, size: [6, 0.26, 0.04], pos: [0, 2.5, -2.03], roughness: 0.95 },
		...[-2.9, 2.9].map((x) => ({ type: 'cylinder', name: n('Awning post'), color: 0x2a2320, r: 0.045, h: 2.45, pos: [x, 1.33, -2.1], metalness: 0.7, roughness: 0.45 })),
		piece(I, 'TavernTableSet', 'Table', [-0.9, FLOOR, -2.75], 0.4),
		piece(P, 'Lantern', 'Table lantern', [-0.9, 0.87, -2.75], 0.3),
		piece(TK, 'FlowerBoxLong', 'Flowers', [1.6, FLOOR, -3.55]),
		piece(TK, 'BarrelCluster', 'Barrels', [3.5, FLOOR, -2.6], 0.5),
		piece(P, 'CrateStack', 'Crates', [-6.4, 0, 0.2], 0.25),
		piece(TK, 'BannerPole', 'Banner', [-3.7, FLOOR, -2.6]),
		piece(TK, 'LoadedCart', 'Cart', [2.2, 0, 0.3], 1.75),
		piece(TK, 'NoticeBoard', 'Notice board', [6.4, 0, -0.5]),
		piece(TK, 'ParkBench', 'Bench', [9.2, FLOOR, -2.6]),
		...lamp(-5.6, -1.7, 11),
		...lamp(8.4, -1.7, 13),
		{ type: 'light', name: 'Bar light', color: 0xffa95a, intensity: 9, distance: 7, decay: 2, pos: [-0.4, 2.2, -2.7] },
		{ type: 'light', name: 'Pink glow', color: 0xff3d86, intensity: 13, distance: 11, decay: 2, pos: [0, 3.9, -2.4] },
		{ type: 'light', name: 'Cyan glow', color: 0x2fd8ff, intensity: 12, distance: 10, decay: 2, pos: [8.1, 4.2, -2.5] },

		piece(P, 'Cauldron', 'Fire bowl', [-3.9, 0.16, 1.2], 0.6),
		piece(N, 'FlatRock', 'Fire stone', [-3.9, 0, 1.2], 0.4),
		{ type: 'cylinder', name: 'Embers', color: 0x2a0f05, r: 0.3, h: 0.05, pos: [-3.9, 0.68, 1.2], emissive: 0xff5a1a, emissiveIntensity: 2.2, shadow: false, particles: { preset: 'fire' } },
		{ type: 'light', name: 'Fire light', color: 0xff8a3a, intensity: 9, distance: 7, decay: 2, pos: [-3.6, 1.4, 1.7] },

		plate('Stop rain', 0x3a2414, 1.5),
		plate('Start rain', 0x14263f, 1.05)
	],
	graphs: {
		'Fire bowl': { nodes: [node('ns1', 'wetzone', { label: 'Wet Zone', does: 'dries', radius: 1.5, strength: 1 })], edges: [] },
		'Stop rain': rainButton('ns2', 0, 3),
		'Start rain': rainButton('ns3', 0.85, 6)
	},
	generate: [
		{ tool: 'set_material', on: 'Awning', args: { pattern: { name: 'stripes', colors: ['#a8201f', '#efe3cf'] } } },
		{ tool: 'set_material', on: 'Awning edge', args: { pattern: { name: 'stripes', colors: ['#a8201f', '#efe3cf'] } } },
		{ tool: 'set_uv', on: 'Awning', args: { rotation: 1.5708, tiling: [1, 2] } },
		{ tool: 'set_uv', on: 'Awning edge', args: { rotation: 1.5708, tiling: [1, 2] } },
		neon('Neon noodles', 'NOODLES', '#ff2f7d', 0.62, [0, 3.62, -3.78]),
		neon('Neon inn', 'INN', '#23d9ff', 0.6, [8.1, 3.95, -3.78]),
		label('Stop rain', 'Stop the rain', '#ffc861'),
		label('Start rain', 'Let it rain', '#8fd0ff'),
		{ tool: 'set_sky', on: 'Awning', args: { rain: { level: 0.9, puddles: 0.8, dry: 25 } } }
	],
	generateWaitMs: 1500
};
