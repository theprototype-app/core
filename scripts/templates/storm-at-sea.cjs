// Template def `storm-at-sea`: one file per template. Authored by scripts/author-templates.cjs; the def
// schema is the comment block at the top of that file; the table is ./index.cjs.
//
// The scene's storm (Configure Scene > Storm) on a ship: a violent storm over a heavy swell, rain across a wet deck,
// a lantern that gutters at every strike (On Lightning) and a bell that calls a bolt down on the mast (On Click ->
// Lightning, aimed at the mast head). The hull floats, so the deck rolls under the camera.
const { graphBuilder } = require('./_builders.cjs');

const WOOD = { color: 0x4a3526, roughness: 0.28, clearcoat: 0.7, clearcoatRoughness: 0.18 }; // wet: dark, with a film
const DARK = { color: 0x43362c, roughness: 0.4, clearcoat: 0.4, clearcoatRoughness: 0.3 };
// the barrels' lids lie flat: with the film on, each mirrored the Sky fill whole and was nearly white from the deck
const CASK = { roughness: 0.9 };
const IRON = { color: 0x24272b, roughness: 0.35, metalness: 0.8 };
const ROPE = { color: 0x8a7a5c, roughness: 0.9 };

/** a stay between two points, as a thin cylinder @param {string} name @param {number[]} a @param {number[]} b @param {number} r */
function stay(name, a, b, r = 0.025) {
	const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
	const h = Math.hypot(...d);
	// Euler XYZ that takes +y onto d, with no turn about y
	const rz = -Math.asin(d[0] / h);
	const rx = Math.atan2(d[2], d[1]);
	return { type: 'cylinder', name, ...ROPE, r, h, pos: a.map((v, i) => v + d[i] / 2), rot: [rx, 0, rz] };
}

/** deck planks, bow to stern */
const planks = Array.from({ length: 13 }, (_, i) => ({
	type: 'box',
	name: 'Plank ' + (i + 1),
	...WOOD,
	color: [0x4a3526, 0x523b2a, 0x432f22][i % 3],
	size: [0.36, 0.08, i === 0 || i === 12 ? 10.4 : 12],
	pos: [-2.28 + i * 0.38, 0.79, 0]
}));

/** posts and a rail down one side @param {number} s */
const rail = (s) => [
	...Array.from({ length: 7 }, (_, i) => ({ type: 'cylinder', name: 'Rail post ' + (s < 0 ? 'port ' : 'starboard ') + (i + 1), ...DARK, r: 0.05, h: 0.9, pos: [s * 2.45, 1.25, -5.1 + i * 1.7] })),
	{ type: 'box', name: 'Rail ' + (s < 0 ? 'port' : 'starboard'), ...WOOD, size: [0.14, 0.1, 10.8], pos: [s * 2.45, 1.72, 0] }
];

const g = graphBuilder();
g.N('bell', 'onclick', 'Ring the bell', 0, 0, { pulse: 0.3 });
g.N('bolt', 'lightning', 'Strike the mast', 260, 0, { target: 'Mast head', thunder: 1, distance: 300, color: '#cfd8ff' });
g.E('bell', 'bolt', 'trigger');

// the lantern gutters at each strike: 1 at rest, 0.25 while the pulse is up
const gutter = graphBuilder();
gutter.N('strike', 'onlightning', 'On Lightning', 0, 0, { on: 'flash', within: 0, pulse: 0.35 });
gutter.L('low', 'std/maprange', 'Gutter', 260, 0, { params: { inMin: 0, inMax: 1, outMin: 1, outMax: 0.25 } });
gutter.N('dim', 'lightintensity', 'Light Intensity', 520, 0, { level: 1, fade: 0.06, glow: true });
gutter.E('strike', 'low', 'a');
gutter.E('low', 'dim', 'level');

module.exports = {
	kind: 'template',
	seed: false,
	slug: 'storm-at-sea',
	title: 'Storm at sea',
	description:
		'A ship in heavy weather: lightning over a rolling sea, thunder that follows each flash, rain on a wet deck. Press Play, walk the deck and ring the bell to call lightning down on the mast. Change the storm in Configure Scene.',
	author: 'theprototype',
	license: 'CC0-1.0',
	tags: ['storm', 'lightning', 'water', 'weather', 'showcase'],
	env: {
		preset: 'night',
		background: { top: '#0b1018', bottom: '#1b242d' },
		fog: { color: '#1b242d', near: 20, far: 185 },
		sun: { color: '#8fa6c8', intensity: 0.5, dir: [0.4, 0.7, 0.5] },
		hemi: { sky: '#5d7391', ground: '#2a3440', intensity: 0.8 },
		storm: { intensity: 1, rate: 13, near: 150, far: 1500, bolts: 0.8, thunder: 1, clouds: 0.95, color: '#cfd8ff', seed: 41 }
	},
	objects: [
		{
			type: 'box',
			name: 'Sea',
			color: 0x16303c,
			size: [420, 12, 420],
			pos: [0, -6, 0],
			water: { preset: 'ocean', shape: 'plane', look: { shallowColor: '#33474c', deepColor: '#0c1a20', foam: 0.9, roughness: 0.3 }, waves: { amplitude: 0.75, wavelength: 24 } }
		},
		{
			type: 'box',
			name: 'Ship',
			...DARK,
			size: [5.2, 1.5, 13],
			bevel: 0.6,
			pos: [0, 0.35, 0],
			physics: { mode: 'dynamic', mass: 9000, collider: 'hull', friction: 0.9, floats: { density: 420 } },
			children: [
				...planks,
				...rail(-1),
				...rail(1),
				{ type: 'cylinder', name: 'Mast', ...WOOD, r: 0.13, r2: 0.2, h: 9.5, pos: [0, 5.4, -1.2] },
				{ type: 'sphere', name: 'Mast head', ...IRON, r: 0.16, pos: [0, 10.2, -1.2] },
				{ type: 'cylinder', name: 'Yard', ...WOOD, r: 0.09, h: 5.6, pos: [0, 8.2, -1.05], rot: [0, 0, Math.PI / 2] },
				{ type: 'cylinder', name: 'Furled canvas', color: 0xb9b2a0, roughness: 0.7, r: 0.2, h: 5, pos: [0, 8.0, -0.95], rot: [0, 0, Math.PI / 2] },
				stay('Forestay', [0, 0.9, -6.1], [0, 10, -1.2]),
				stay('Backstay', [0, 0.9, 6.1], [0, 10, -1.2]),
				...[-1, 1].flatMap((s) => [0, 1, 2].map((i) => stay('Shroud ' + (s < 0 ? 'port ' : 'starboard ') + (i + 1), [s * 2.4, 1.2, -2.2 + i * 1], [s * 0.1, 8.6, -1.2]))),
				{ type: 'box', name: 'Cabin', ...WOOD, size: [2.6, 1.5, 2.4], bevel: 0.06, pos: [0, 1.55, 4.2] },
				{ type: 'box', name: 'Cabin roof', ...DARK, size: [2.9, 0.12, 2.7], pos: [0, 2.36, 4.2] },
				{ type: 'box', name: 'Cabin door', color: 0x1d1712, roughness: 0.4, size: [0.7, 1.2, 0.05], pos: [0, 1.42, 2.98] },
				{ type: 'sphere', name: 'Lantern', color: 0xffc070, emissive: 0xff9a3c, emissiveIntensity: 3, r: 0.12, pos: [0.75, 1.95, 2.9] },
				{ type: 'light', kind: 'point', name: 'Lantern light', color: 0xffa14a, intensity: 9, distance: 9, decay: 2, pos: [0.75, 1.95, 2.6] },
				{ type: 'cylinder', name: 'Bell post', ...DARK, r: 0.05, h: 1.4, pos: [-0.9, 1.5, 1.6] },
				{ type: 'cone', name: 'Bell', color: 0xb98b3e, metalness: 0.9, roughness: 0.25, r: 0.2, h: 0.32, pos: [-0.9, 2.05, 1.6] },
				{ type: 'cylinder', name: 'Barrel 1', color: WOOD.color, ...CASK, r: 0.32, h: 0.8, pos: [1.6, 1.24, 1.4] },
				{ type: 'cylinder', name: 'Barrel 2', color: DARK.color, ...CASK, r: 0.3, h: 0.75, pos: [1.75, 1.2, 0.6] }
			]
		},
		{ type: 'empty', name: 'Rain', pos: [0, 12, 0], particles: { preset: 'rain', area: [58, 58], count: 4000, fall: 11.2, lifetime: 1.4, wind: [2.6, 0, 0.8] } },
		// weak and cool, from the start view's side: the ship reads against the night, the lantern stays the warmest light
		{ type: 'light', kind: 'point', name: 'Sky fill', color: 0x8aa8dc, intensity: 70, distance: 30, decay: 2, pos: [9, 8, -8] }
	],
	graphs: { Bell: g.done(), 'Lantern light': gutter.done() },
	// from the starboard bow: the ship, the cabin and the lit lantern (from astern it was a black cabin wall)
	view: { pos: [14.3, 4.2, -7], target: [0, 2.6, -0.4] },
	// Play starts on the deck, looking at the bow; the deck rides between 0.2 and 1.95 m here, so the feet start near its top
	physics: { simOnLoad: true, play: { spawn: { position: [0.4, 1.7, 2.3], yaw: 0 } } }
};
