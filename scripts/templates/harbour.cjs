// Example def `harbour`: cloth and ropes at work (Add, Cloth and rope). A moored boat rides the swell on two ropes that
// really hold it, its sail fills, a crane's chain carries a crate, and an awning, a flag, a tablecloth and bunting move in
// the same wind. The red button starts a storm. All its cloth together stays under the 2400 points a computer moves at once
// (softRuntime BUDGET), so nothing stands still. Authored by scripts/author-templates.cjs (the def schema is its comment block).

/** @param {string} id @param {string} type @param {any} data */
const node = (id, type, data, x = 40, y = 40) => ({ id, type, position: { x, y }, data, class: 'w-[150px]' });
const WOOD = 0x8a6a4a;
const DARK = 0x4a3a2c;
/** @param {string} name @param {number} x @param {number} z */
const bollard = (name, x, z) => ({ type: 'cylinder', name, color: 0x2e3238, r: 0.16, r2: 0.2, h: 0.55, pos: [x, 1.27, z], metalness: 0.5, roughness: 0.5, physics: { mode: 'static' } });
/** an open wooden boat, bow at -z: ribs from bow to stern joined into planks, inside and out @param {number} len @param {number} beam @param {number} deep */
function hull(len, beam, deep) {
	const RIBS = 12;
	const SIDE = 4;
	/** @type {number[]} */ const positions = [];
	/** @type {number[]} */ const index = [];
	for (const inset of [0, 0.05]) {
		const from = positions.length / 3;
		for (let i = 0; i <= RIBS; i++) {
			const t = i / RIBS;
			const wide = Math.max(0.02, (beam / 2) * Math.pow(Math.sin(Math.min(1, t * 1.5 + 0.02) * Math.PI * 0.5), 0.8) * (1 - 0.22 * Math.max(0, t - 0.6) / 0.4) - inset);
			const sheer = 0.32 * (1 - t) ** 2 + 0.08 * t * t;
			const keel = -deep * (0.55 + 0.45 * Math.sin(Math.min(1, t * 1.6) * Math.PI * 0.5)) + inset * 1.6;
			for (let k = -SIDE; k <= SIDE; k++) {
				const a = Math.abs(k) / SIDE;
				positions.push(Math.sign(k) * wide * Math.pow(a, 0.6), keel + (0.3 + sheer - keel) * Math.pow(a, 2.2), (t - 0.5) * len);
			}
		}
		const W = SIDE * 2 + 1;
		for (let i = 0; i < RIBS; i++)
			for (let k = 0; k < W - 1; k++) {
				const [a, b, c, d] = [from + i * W + k, from + i * W + k + 1, from + (i + 1) * W + k, from + (i + 1) * W + k + 1];
				index.push(...(inset ? [a, c, b, b, c, d] : [a, b, c, b, d, c]));
			}
		// the stern board
		const s = from + RIBS * W;
		for (let k = 1; k < W - 1; k++) index.push(...(inset ? [s, s + k + 1, s + k] : [s, s + k, s + k + 1]));
	}
	return { positions, index };
}
const LINE = { from: [-6.5, 4.6, -1.1], to: [1.5, 4.6, -1.1] };
const ROOF = -Math.PI / 2;
const PENNANTS = ['#d8432f', '#f2c14e', '#2f6fd8', '#f4efe2', '#3d9a6a', '#d8432f', '#f2c14e'];

module.exports = {
	kind: 'example',
	slug: 'harbour',
	title: 'Harbour',
	description: 'A moored sailing boat, a crane, an awning and bunting in one wind. Press the red button for a storm, or drag the boat and feel the ropes hold',
	license: 'CC0-1.0',
	author: 'theprototype',
	tags: ['cloth', 'rope', 'wind', 'water', 'showcase'],
	env: {
		preset: 'sunset',
		background: { top: '#5d8fc4', bottom: '#f6dcbc' },
		fog: { color: '#eed9c2', near: 50, far: 170 },
		// the sea is wide, so the sun is a light of the scene with a shadow just around the quay
		sun: null,
		hemi: { sky: '#cfe4ff', ground: '#5a5148', intensity: 0.9 }
	},
	view: { pos: [0.6, 3.4, 12.4], target: [0.6, 2.1, 0] },
	// Play starts on the quay's sunny end, looking along it (without a spawn the editor's Play starts at `view`, over the water)
	physics: { simOnLoad: true, play: { spawn: { position: [-9, 1, -3.2], yaw: -1.95 } } },
	objects: [
		{ type: 'box', name: 'Sea', color: 0x2a6f8f, size: [220, 6, 220], pos: [0, -3, 0], water: { preset: 'lake', shape: 'plane', waves: { amplitude: 0.1, wavelength: 7 } } },
		{ type: 'box', name: 'Quay', color: 0xa39a8c, size: [24, 3, 8], pos: [0, -0.5, -4], roughness: 0.95, physics: { mode: 'static' } },
		{ type: 'box', name: 'Quay edge', color: 0x7f776b, size: [24, 0.16, 0.5], pos: [0, 1.05, -0.2], roughness: 0.9, physics: { mode: 'static' } },
		// the boat: one body that floats, everything else rides on it
		{
			type: 'mesh', ...hull(4.6, 1.9, 0.5), name: 'Boat', color: 0x2d5fa8, side: 'double', pos: [1.2, 0.2, 2.7], rot: [0, Math.PI / 2, 0], roughness: 0.6,
			physics: { mode: 'dynamic', mass: 260, collider: 'hull', friction: 0.6, linearDamping: 0.4, angularDamping: 0.9, floats: { density: 300 } },
			children: [
				{ type: 'box', name: 'Boat floor', color: 0xb98d5c, size: [0.8, 0.05, 2.7], pos: [0, -0.2, 0.45] },
				{ type: 'box', name: 'Boat seat', color: 0xb98d5c, size: [1.32, 0.06, 0.34], pos: [0, 0.14, 1.35] },
				{ type: 'box', name: 'Boat bench', color: 0xb98d5c, size: [1.3, 0.06, 0.3], pos: [0, 0.16, -0.62] },
				{ type: 'cylinder', name: 'Boat mast', color: 0xd9c9a8, r: 0.055, h: 4.7, pos: [0, 2.1, -0.7] },
				{ type: 'cylinder', name: 'Boat boom', color: 0xd9c9a8, r: 0.035, h: 2.5, pos: [0, 0.93, 0.5], rot: [Math.PI / 2, 0, 0] }
			]
		},
		{ type: 'cloth', preset: 'sail', name: 'Sail', color: '#f3ead6', pos: [1.55, 2.68, 2.7], rot: [0, 0, 0], on: 'Boat', cloth: { wind: 0.35 } },
		bollard('Bollard left', -2.2, -0.12),
		bollard('Bollard right', 4.4, -0.12),
		{ type: 'rope', preset: 'rope', name: 'Bow rope', pos: [-2.2, 1.4, -0.12], a: { on: 'Bollard left', at: [0, 0.1, 0.19] }, b: { on: 'Boat', at: [0, 0.6, -2.33] }, rope: { length: 3.25, radius: 0.03, load: true } },
		{ type: 'rope', preset: 'rope', name: 'Stern rope', pos: [4.4, 1.4, -0.12], a: { on: 'Bollard right', at: [0, 0.1, 0.19] }, b: { on: 'Boat', at: [0.5, 0.36, 2.1] }, rope: { length: 3.2, radius: 0.03, load: true } },
		// the crane: a chain that carries a crate
		{ type: 'cylinder', name: 'Crane post', color: DARK, r: 0.14, h: 4.6, pos: [7.2, 3.3, -1.6], physics: { mode: 'static' } },
		{ type: 'box', name: 'Crane arm', color: DARK, size: [0.2, 0.22, 3.6], pos: [7.2, 5.5, -0.3], physics: { mode: 'static' } },
		{ type: 'cylinder', name: 'Crane brace', color: DARK, r: 0.06, h: 2.3, pos: [7.2, 4.75, -0.85], rot: [0.8, 0, 0] },
		{ type: 'box', name: 'Crate', color: 0xb0824e, size: [0.9, 0.9, 0.9], bevel: 0.04, pos: [7.2, 2.2, 1.2], physics: { mode: 'dynamic', mass: 40, linearDamping: 0.2, angularDamping: 0.6 }, children: [{ type: 'torus', name: 'Crate ring', color: 0x2e3238, r: 0.09, tube: 0.02, pos: [0, 0.52, 0], metalness: 0.7, roughness: 0.4 }] },
		{ type: 'rope', preset: 'chain', name: 'Crane chain', pos: [7.2, 5.4, 1.2], a: { on: 'Crane arm', at: [0, -0.11, 1.5] }, b: { on: 'Crate', at: [0, 0.6, 0] }, rope: { length: 2.75, radius: 0.022, load: true } },
		// the fish shop: an awning on two poles, a table with a cloth
		{ type: 'box', name: 'Shop', color: 0xf1e2c8, size: [5, 3.2, 2.6], pos: [-2.6, 2.6, -5], roughness: 0.95 },
		{ type: 'block', shape: 'Wedge', args: [1.6, 1.1, 5.4], name: 'Shop roof front', color: 0x9c4a34, pos: [-2.6, 4.2, -4.2], rot: [0, ROOF, 0] },
		{ type: 'block', shape: 'Wedge', args: [1.6, 1.1, 5.4], name: 'Shop roof back', color: 0x9c4a34, pos: [-2.6, 4.2, -5.8], rot: [0, -ROOF, 0] },
		{ type: 'box', name: 'Shop door', color: 0x3c6e71, size: [0.95, 2.1, 0.08], pos: [-0.9, 2.05, -3.68] },
		{ type: 'box', name: 'Shop window', color: 0x8fb7c9, size: [1.5, 1, 0.08], pos: [-3.5, 2.5, -3.68], roughness: 0.15 },
		{ type: 'cloth', preset: 'awning', name: 'Awning', color: '#d8573f', pos: [-3.5, 3.15, -3.02], scale: [1.15, 1, 1], cloth: { wind: 0.6 } },
		{ type: 'cylinder', name: 'Awning pole left', color: 0xe8e4da, r: 0.03, h: 1.92, pos: [-4.88, 1.96, -2.37] },
		{ type: 'cylinder', name: 'Awning pole right', color: 0xe8e4da, r: 0.03, h: 1.92, pos: [-2.12, 1.96, -2.37] },
		{ type: 'box', name: 'Table', color: WOOD, size: [1.3, 0.8, 0.9], pos: [-3.5, 1.4, -1.5], physics: { mode: 'static' } },
		{ type: 'cloth', preset: 'tablecloth', name: 'Tablecloth', color: '#f4f1e8', pos: [-3.5, 1.86, -1.5], scale: [1.05, 1, 0.85], cloth: { wind: 0.25, detail: 2 } },
		{ type: 'cylinder', name: 'Barrel', color: 0x7a5534, r: 0.36, h: 0.95, pos: [0.9, 1.48, -1.9] },
		{ type: 'cylinder', name: 'Barrel two', color: 0x86603c, r: 0.36, h: 0.95, pos: [1.7, 1.48, -2.3] },
		// the flag and the bunting
		{ type: 'cylinder', name: 'Flag pole', color: 0xf0ece2, r: 0.05, r2: 0.07, h: 6, pos: [3.6, 4, -2.6] },
		{ type: 'cloth', preset: 'flag', name: 'Flag', color: '#c8372d', pos: [4.56, 6.35, -2.6], cloth: { detail: 2 } },
		{ type: 'cylinder', name: 'Bunting post left', color: DARK, r: 0.06, h: 3.7, pos: [LINE.from[0], 2.8, LINE.from[2]] },
		{ type: 'cylinder', name: 'Bunting post right', color: DARK, r: 0.06, h: 3.7, pos: [LINE.to[0], 2.8, LINE.to[2]] },
		{ type: 'rope', preset: 'cable', name: 'Bunting line', color: '#e9e2d2', pos: LINE.from, rope: { length: 8.12, radius: 0.012 }, b: { at: [8, 0, 0] } },
		...PENNANTS.map((color, i) => {
			const u = (i + 1) / (PENNANTS.length + 1);
			return { type: 'cloth', preset: 'banner', name: 'Pennant ' + (i + 1), color, pos: [LINE.from[0] + 8 * u, LINE.from[1] - 0.6 * 4 * u * (1 - u) - 0.22, LINE.from[2]], scale: [0.5, 0.24, 1], cloth: { detail: 1, wind: 0.5, collide: false } };
		}),
		{ type: 'box', name: 'Button stand', color: 0x5b6068, size: [0.5, 0.9, 0.5], pos: [-6.2, 1.45, -0.6] },
		{ type: 'cylinder', name: 'Storm button', color: 0xcc3322, r: 0.2, h: 0.16, pos: [-6.2, 1.98, -0.6], emissive: 0x661a10 },
		{ type: 'light', kind: 'directional', name: 'Sun', color: 0xffe0b0, intensity: 2.6, pos: [-10, 13, 14], target: [0.5, 1, -1], shadowRadius: 12, shadowMapSize: 2048 }
	],
	graphs: {
		'Storm button': {
			nodes: [node('hb1', 'onclick', { label: 'On Click' }), node('hb2', 'latch', { label: 'Latch' }, 240), node('hb3', 'setwind', { label: 'Set Wind', strength: 14, direction: 45, gust: 0.5, enabled: true }, 440)],
			edges: [
				{ id: 'e-hb1-hb2.toggle', source: 'hb1', target: 'hb2', targetHandle: 'toggle' },
				{ id: 'e-hb2-hb3.enabled', source: 'hb2', target: 'hb3', targetHandle: 'enabled' }
			]
		}
	},
	generate: [{ tool: 'set_sky', on: 'Quay', args: { wind: { strength: 5, direction: 45, gust: 0.4 } } }],
	generateWaitMs: 1500
};
