// Example def `windy-hill`: one wind for the whole scene (Configure Scene, Wind). Grass, trees, flags, chimney smoke and
// a washing line all move in it, gust by gust, the same for everyone; the lever starts a storm (Set Wind).
// Authored by scripts/author-templates.cjs; the def schema is the comment block at the top of that file.

/** @param {string} id @param {string} type @param {any} data */
const node = (id, type, data, x = 40, y = 40) => ({ id, type, position: { x, y }, data, class: 'w-[150px]' });
/** cloth held on one side, in the scene wind @param {string} id @param {any} data */
const sway = (id, data) => ({ nodes: [node(id, 'windsway', { label: 'Wind Sway', source: 'scene', ...data })], edges: [] });
/** @param {string} name @param {number} x @param {number} z @param {number} color */
const flag = (name, x, z, color) => [
	{ type: 'cylinder', name: name + ' pole', color: 0xe8e4da, r: 0.05, h: 5, pos: [x, 4.4, z] },
	{ type: 'box', name, color, size: [2, 1.2, 0.02], segments: [32, 12, 1], shadow: false, pos: [x + 1.05, 6.2, z], side: 'double', roughness: 0.8, emissive: color, emissiveIntensity: 0.18 }
];
// the washing line stands across the wind, so the washing streams away from it; it hangs a little
const TURN = (-70 * Math.PI) / 180;
/** a place on the line @param {number} a metres along it from its middle @param {number} y */
const along = (a, y) => [3 + a * Math.cos(TURN), y, 6 - a * Math.sin(TURN)];
/** @param {number} a */
const sag = (a) => 3.3 - 0.3 * (1 - (a / 2.6) ** 2);
const LINE = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
	const a = -2.6 + i * 0.65;
	const rise = sag(a + 0.65) - sag(a);
	return { type: 'box', name: 'Washing line ' + (i + 1), color: 0xf5f5f0, size: [Math.hypot(0.65, rise) + 0.01, 0.025, 0.025], pos: along(a + 0.325, sag(a) + rise / 2), rot: [0, TURN, Math.atan2(rise, 0.65)] };
});
/** one piece of washing and its two pegs @param {string} name @param {number} a @param {number} w @param {number} h @param {number} color */
const wash = (name, a, w, h, color) => [
	{ type: 'box', name, color, size: [w, h, 0.02], segments: [14, 20, 1], shadow: false, pos: along(a, sag(a) - h / 2), rot: [0, TURN, 0], side: 'double', roughness: 0.95, emissive: color, emissiveIntensity: 0.3 },
	...[-1, 1].map((k) => ({ type: 'box', name: name + (k < 0 ? ' peg left' : ' peg right'), color: 0xb98a55, size: [0.05, 0.14, 0.06], pos: along(a + k * (w / 2 - 0.08), sag(a)), rot: [0, TURN, 0] }))
];

module.exports = {
	kind: 'example',
	slug: 'windy-hill',
	title: 'Windy hill',
	description: 'Grass, flags, smoke and washing in one wind. Pull the lever for a storm, or set your own in Configure Scene, Wind',
	license: 'CC0-1.0',
	author: 'theprototype',
	tags: ['wind', 'nature', 'toy'],
	env: { preset: 'meadow' },
	view: { pos: [-7, 4.6, 15], target: [1, 3, 0] },
	objects: [
		{ type: 'terrain', name: 'Hill', color: 0x6f9a4a, terrain: { size: 48, segments: 48, seed: 7, amplitude: 1.6, frequency: 1.6, octaves: 3, falloff: 'flat' }, physics: { mode: 'static' } },
		...flag('Red flag', -5, 0, 0xd8432f),
		...flag('Blue flag', -1.5, -3, 0x2f6fd8),
		{ type: 'box', name: 'House', color: 0xf1e6d2, size: [3.4, 2.6, 3], pos: [5.5, 2.3, -3] },
		{ type: 'box', name: 'Gable', color: 0xf1e6d2, size: [3.38, 2.1, 2.1], pos: [5.5, 3.6, -3], rot: [Math.PI / 4, 0, 0] },
		{ type: 'box', name: 'Roof front', color: 0x9c4a34, size: [3.9, 0.12, 2.6], pos: [5.5, 4.26, -2.08], rot: [Math.PI / 4, 0, 0] },
		{ type: 'box', name: 'Roof back', color: 0x9c4a34, size: [3.9, 0.12, 2.6], pos: [5.5, 4.26, -3.92], rot: [-Math.PI / 4, 0, 0] },
		{ type: 'box', name: 'Chimney', color: 0x7c6a5c, size: [0.5, 1.6, 0.5], pos: [6.5, 5.1, -3], particles: { preset: 'smoke', offset: [0, 0.9, 0], windFollow: 0.35, count: 400, lifetime: 3.2, speed: 1.5, sizeStart: 0.35, sizeEnd: 2.2, opacity: 0.32, fadeIn: 0.03, fadeOut: 0.7, turbulence: 0.8, colorStart: '#e8eaee', colorEnd: '#b9bec6' } },
		{ type: 'cylinder', name: 'Line post left', color: 0x8a6a48, r: 0.06, h: 3, pos: along(-2.6, 2) },
		{ type: 'cylinder', name: 'Line post right', color: 0x8a6a48, r: 0.06, h: 3, pos: along(2.6, 2) },
		...LINE,
		...wash('Sheet', -1.65, 1.4, 1.5, 0xffffff),
		...wash('Shirt', -0.35, 0.7, 0.8, 0xf2c14e),
		...wash('Towel', 0.55, 0.6, 1.1, 0x58b5a5),
		...wash('Blanket', 1.65, 1.1, 1.25, 0xd9728b),
		{ type: 'cylinder', name: 'Storm button', color: 0xcc3322, r: 0.35, h: 0.3, pos: [-3, 1.65, 6] },
		{ type: 'light', kind: 'directional', name: 'Sun', color: 0xfff1d8, intensity: 2.4, pos: [-9, 12, 8], target: [0, 0, 0] }
	],
	graphs: {
		'Red flag': sway('wh1', { mode: 'flag', anchor: 'left', strength: 0.16, frequency: 1.2, wavelength: 1.5 }),
		'Blue flag': sway('wh2', { mode: 'flag', anchor: 'left', strength: 0.16, frequency: 1.2, wavelength: 1.5 }),
		Sheet: sway('wh3', { mode: 'flag', anchor: 'top', strength: 0.2, frequency: 0.8, wavelength: 1.4 }),
		Shirt: sway('wh4', { mode: 'flag', anchor: 'top', strength: 0.12, frequency: 1.15, wavelength: 0.9 }),
		Towel: sway('wh5', { mode: 'flag', anchor: 'top', strength: 0.14, frequency: 1, wavelength: 1.1 }),
		Blanket: sway('wh6', { mode: 'flag', anchor: 'top', strength: 0.16, frequency: 0.7, wavelength: 1.3 }),
		'Storm button': {
			nodes: [node('wh7', 'onclick', { label: 'On Click' }), node('wh8', 'latch', { label: 'Latch' }, 240), node('wh9', 'setwind', { label: 'Set Wind', strength: 24, direction: 20, gust: 0.8, enabled: true }, 440)],
			edges: [
				{ id: 'e-wh7-wh8.toggle', source: 'wh7', target: 'wh8', targetHandle: 'toggle' },
				{ id: 'e-wh8-wh9.enabled', source: 'wh8', target: 'wh9', targetHandle: 'enabled' }
			]
		}
	},
	generate: [
		{ tool: 'set_sky', on: 'Hill', args: { wind: { strength: 7, direction: 20, gust: 0.6 } } },
		{ tool: 'scatter', on: 'Hill', args: { surface: '$Hill', asset: 'pack:nature-kit/GrassTuft', count: 2600, scale: [0.8, 1.5], seed: 3, wind: 1 } },
		{ tool: 'scatter', on: 'Hill', args: { surface: '$Hill', assets: ['pack:nature-kit/Flowers', 'pack:nature-kit/FlowersViolet'], count: 260, seed: 5, wind: 1 } },
		{ tool: 'scatter', on: 'Hill', args: { surface: '$Hill', assets: ['pack:nature-kit/Birch', 'pack:nature-kit/Bush'], count: 26, spacing: 4, seed: 11, wind: 0.7, avoid: [{ position: [5.5, 0, -3], radius: 3.5 }, { position: [3, 0, 6], radius: 4 }, { position: [-3, 0, 6], radius: 3 }, { position: [-3, 0, -1.5], radius: 3.5 }] } }
	],
	generateWaitMs: 1500
};
