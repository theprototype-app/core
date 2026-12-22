// Example def `night-street`: rain on a small street at night (Configure Scene, Rain and wetness). Neon in the puddles,
// dry ground under the awning, a dry ring round the fire barrel (Wet Zone), and two buttons that stop and start the rain.
// Authored by scripts/author-templates.cjs; the def schema is the comment block at the top of that file.

/** @param {string} id @param {string} type @param {any} data */
const node = (id, type, data, x = 40, y = 40) => ({ id, type, position: { x, y }, data, class: 'w-[150px]' });
/** a button that sets the rain in Play @param {string} id @param {number} level @param {number} seconds */
const rainButton = (id, level, seconds) => ({
	nodes: [node(id + 'a', 'onclick', { label: 'On Click' }), node(id + 'b', 'setrain', { label: 'Set Rain', level, seconds }, 260)],
	edges: [{ id: `e-${id}a-${id}b.trigger`, source: id + 'a', target: id + 'b', targetHandle: 'trigger' }]
});
/** a tube of neon @param {string} name @param {number} color @param {number[]} size @param {number[]} pos */
const neon = (name, color, size, pos) => ({ type: 'box', name, color, size, pos, emissive: color, emissiveIntensity: 3.2, shadow: false });
/** a bar of a window frame @param {string} name @param {number[]} size @param {number[]} pos */
const bar = (name, size, pos) => ({ type: 'box', name, color: 0x17120f, size, pos, roughness: 0.7, shadow: false });
/** a lit window with its frame @param {string} name @param {number[]} pos @param {number} glow */
const pane = (name, [x, y, z], glow) => [
	{ type: 'box', name, color: 0x2a2018, size: [1.1, 1.3, 0.06], pos: [x, y, z], emissive: 0xffb45e, emissiveIntensity: glow, shadow: false },
	bar(name + ' post', [0.06, 1.3, 0.1], [x, y, z + 0.02]),
	bar(name + ' rail', [1.1, 0.06, 0.1], [x, y + 0.15, z + 0.02]),
	bar(name + ' sill', [1.3, 0.09, 0.22], [x, y - 0.68, z + 0.06])
];

module.exports = {
	kind: 'example',
	slug: 'night-street',
	title: 'Night street in the rain',
	description: 'Neon in the puddles, a dry spot under the awning and another by the fire. Stop the rain and watch it dry',
	license: 'CC0-1.0',
	author: 'theprototype',
	tags: ['rain', 'night', 'light', 'toy'],
	env: {
		preset: 'custom',
		base: 'night',
		exposure: 1.05,
		background: { top: '#070a14', bottom: '#1a1f33' },
		fog: { color: '#141a2b', near: 16, far: 60 },
		sun: { color: '#8fa6d8', intensity: 0.35, dir: [0.4, -1, -0.3] },
		hemi: { sky: '#40507a', ground: '#1a1512', intensity: 0.55 }
	},
	view: { pos: [-3.4, 1.25, 9.2], target: [1.5, 1.3, -1.6] },
	objects: [
		{ type: 'box', name: 'Road', color: 0x3a3c42, size: [26, 0.2, 12], pos: [0, -0.1, 3], roughness: 0.92, physics: { mode: 'static' } },
		{ type: 'box', name: 'Pavement', color: 0x77706a, size: [26, 0.16, 3], pos: [0, 0.08, -2.5], roughness: 0.88, physics: { mode: 'static' } },
		{ type: 'box', name: 'Noodle bar', color: 0x7c3b2e, size: [7, 5.4, 4], pos: [2.6, 2.86, -6], roughness: 0.9 },
		{ type: 'box', name: 'Corner shop', color: 0x3f5560, size: [6, 7.2, 4], pos: [-4.4, 3.76, -6], roughness: 0.85 },
		{ type: 'box', name: 'Old hotel', color: 0x5a4a62, size: [6, 6.2, 4], pos: [9.4, 3.26, -6], roughness: 0.9 },
		{ type: 'box', name: 'Street end right', color: 0x4a4350, size: [2, 8.4, 16], pos: [13.6, 4.1, 2], roughness: 0.9 },
		{ type: 'box', name: 'Street end left', color: 0x3b4a58, size: [2, 7.6, 16], pos: [-13.6, 3.7, 2], roughness: 0.9 },
		{ type: 'box', name: 'Lit doorway', color: 0x2a2018, size: [0.06, 2.4, 1.6], pos: [12.57, 1.2, 0.6], emissive: 0xff7a3c, emissiveIntensity: 1.8, shadow: false },
		{ type: 'box', name: 'Neon doorway', color: 0x35ffa0, size: [0.08, 0.1, 2.2], pos: [12.55, 2.75, 0.6], emissive: 0x35ffa0, emissiveIntensity: 3, shadow: false },
		{ type: 'box', name: 'Bar window', color: 0x33210f, size: [3.6, 1.5, 0.08], pos: [1.8, 1.75, -3.98], emissive: 0xffa64d, emissiveIntensity: 1.5, shadow: false },
		...[0.6, 1.2, 1.8, 2.4, 3].map((x, i) => bar('Bar window post ' + (i + 1), [0.05, 1.5, 0.1], [x, 1.75, -3.95])),
		bar('Bar window rail', [3.6, 0.05, 0.1], [1.8, 2.15, -3.95]),
		bar('Bar window sill', [3.8, 0.12, 0.3], [1.8, 0.97, -3.88]),
		{ type: 'box', name: 'Bar door', color: 0x241a16, size: [1.1, 2.3, 0.1], pos: [4.9, 1.31, -3.97], roughness: 0.5 },
		...pane('Window 1', [-5.6, 2, -3.98], 0.9),
		...pane('Window 2', [-3.4, 4.9, -3.98], 1.2),
		...pane('Window 3', [0.8, 4.6, -3.98], 0.5),
		...pane('Window 4', [4.2, 4.6, -3.98], 1.1),
		...pane('Window 5', [8.4, 2.1, -3.98], 0.8),
		{ type: 'box', name: 'Awning', color: 0xb8322c, size: [5.2, 0.08, 2.1], pos: [2.2, 3, -2.95], rot: [0.2, 0, 0], roughness: 0.95, sheen: 0.6, sheenColor: 0xff8d7a, sheenRoughness: 0.6 },
		{ type: 'cylinder', name: 'Awning post left', color: 0x22242a, r: 0.04, h: 2.7, pos: [-0.2, 1.5, -2], metalness: 0.8, roughness: 0.4 },
		{ type: 'cylinder', name: 'Awning post right', color: 0x22242a, r: 0.04, h: 2.7, pos: [4.6, 1.5, -2], metalness: 0.8, roughness: 0.4 },
		{ type: 'cylinder', name: 'Table', color: 0x8a6a48, r: 0.45, h: 0.05, pos: [1.3, 0.92, -2.6], roughness: 0.7 },
		{ type: 'cylinder', name: 'Table leg', color: 0x22242a, r: 0.04, h: 0.75, pos: [1.3, 0.53, -2.6], metalness: 0.8, roughness: 0.4 },
		{ type: 'cylinder', name: 'Stool left', color: 0xc79a3d, r: 0.2, h: 0.5, pos: [0.5, 0.41, -2.4], roughness: 0.8 },
		{ type: 'cylinder', name: 'Stool right', color: 0xc79a3d, r: 0.2, h: 0.5, pos: [2.1, 0.41, -2.4], roughness: 0.8 },

		neon('Neon bowl', 0xff2f7d, [1.9, 0.1, 0.1], [2.2, 3.75, -3.9]),
		{ type: 'torus', name: 'Neon ring', color: 0x23d9ff, r: 0.62, tube: 0.05, pos: [2.2, 4.55, -3.88], emissive: 0x23d9ff, emissiveIntensity: 3.2, shadow: false },
		neon('Neon sign post', 0x9b5cff, [0.12, 2.6, 0.12], [-1.55, 4.2, -3.7]),
		neon('Neon sign dash', 0x35ffa0, [0.12, 0.9, 0.12], [-1.2, 4.7, -3.7]),
		neon('Hotel stripe', 0xffc23a, [3.4, 0.09, 0.09], [9, 4.2, -3.9]),
		{ type: 'light', name: 'Pink glow', color: 0xff3d86, intensity: 26, distance: 13, decay: 2, pos: [2.2, 3.7, -3.1] },
		{ type: 'light', name: 'Cyan glow', color: 0x2fd8ff, intensity: 14, distance: 11, decay: 2, pos: [2.2, 4.7, -3.1] },
		{ type: 'light', name: 'Violet glow', color: 0x8e6bff, intensity: 18, distance: 11, decay: 2, pos: [-1.4, 4, -2.9] },
		{ type: 'light', name: 'Bar light', color: 0xffb060, intensity: 12, distance: 8, decay: 2, pos: [1.8, 2.1, -3.2] },

		{ type: 'cylinder', name: 'Street lamp', color: 0x1d2026, r: 0.07, h: 4.4, pos: [-6.4, 2.2, -1.4], metalness: 0.8, roughness: 0.45 },
		{ type: 'sphere', name: 'Lamp globe', color: 0xffe2b0, r: 0.24, pos: [-6.4, 4.5, -1.4], emissive: 0xffd9a0, emissiveIntensity: 2.4, shadow: false },
		{ type: 'light', name: 'Lamp light', color: 0xffcf94, intensity: 30, distance: 15, decay: 2, pos: [-6.4, 4.3, -1.1] },

		{ type: 'cylinder', name: 'Fire barrel', color: 0x8a5a3c, r: 0.34, h: 0.85, pos: [-2.2, 0.43, 2.4], roughness: 0.75, metalness: 0.35, particles: { preset: 'fire' } },
		{ type: 'light', name: 'Fire light', color: 0xff8a3a, intensity: 16, distance: 8, decay: 2, pos: [-2.2, 1.35, 2.4] },
		{ type: 'box', name: 'Crate', color: 0x9a7448, size: [0.7, 0.7, 0.7], pos: [-3.3, 0.35, 1.6], rot: [0, 0.4, 0], roughness: 0.9 },

		{ type: 'sphere', name: 'Scooter lamp', color: 0xfff4d6, r: 0.11, pos: [5.2, 0.95, 1.3], emissive: 0xfff1c9, emissiveIntensity: 2, shadow: false },
		{ type: 'box', name: 'Scooter body', color: 0x1fa39a, size: [0.4, 0.5, 1.3], pos: [5.2, 0.62, 0.55], bevel: 0.12, roughness: 0.35, metalness: 0.1, physical: true, clearcoat: 0.6 },
		{ type: 'box', name: 'Scooter seat', color: 0x2b1d18, size: [0.36, 0.12, 0.7], pos: [5.2, 0.95, 0.35], bevel: 0.05, roughness: 0.6 },
		{ type: 'torus', name: 'Front wheel', color: 0x15161a, r: 0.24, tube: 0.08, pos: [5.2, 0.3, 1.25], rot: [0, Math.PI / 2, 0], roughness: 0.9 },
		{ type: 'torus', name: 'Back wheel', color: 0x15161a, r: 0.24, tube: 0.08, pos: [5.2, 0.3, 0], rot: [0, Math.PI / 2, 0], roughness: 0.9 },

		{ type: 'cylinder', name: 'Stop rain', color: 0xffb02e, r: 0.14, h: 0.6, pos: [1.6, 0.3, 4.6], emissive: 0xff9a1f, emissiveIntensity: 0.5 },
		{ type: 'cylinder', name: 'Start rain', color: 0x2f7dff, r: 0.14, h: 0.6, pos: [2.2, 0.3, 4.6], emissive: 0x2f7dff, emissiveIntensity: 0.6 }
	],
	graphs: {
		'Fire barrel': { nodes: [node('ns1', 'wetzone', { label: 'Wet Zone', does: 'dries', radius: 2.1, strength: 1 })], edges: [] },
		'Stop rain': rainButton('ns2', 0, 3),
		'Start rain': rainButton('ns3', 0.85, 6)
	},
	generate: [{ tool: 'set_sky', on: 'Road', args: { rain: { level: 0.9, puddles: 0.72, dry: 25 } } }],
	generateWaitMs: 1500
};
