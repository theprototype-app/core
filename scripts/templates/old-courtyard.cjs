// Example def `old-courtyard`: deep relief (a material's Height map read as real depth). Two dozen flat boxes and two cylinders
// make a ruined yard at low sun: cobbles, stone blocks, planks and tiles that hide what lies behind them as you walk, and a
// carved door whose pattern rises out of the stone and sinks back (Relief Depth). No mesh in it has more than a few faces.
// Authored by scripts/author-templates.cjs; the def schema is the comment block at the top of that file.
const { graphBuilder } = require('./_builders.cjs');

const door = graphBuilder();
// the clock everyone shares, held a moment at both ends, so the door looks the same on every screen
door.N('oc1', 'time', 'Time', 40, 60, { mode: 'sin', rate: 0.6 });
door.L('oc2', 'std/maprange', 'Wait at both ends', 260, 60, { params: { inMin: -0.6, inMax: 0.6, outMin: 0, outMax: 1, clamp: true } });
door.N('oc3', 'reliefdepth', 'Relief Depth', 480, 60, { amount: 1 });
door.N('oc4', 'objectselector', 'Carved door', 700, 60, { selected: 'Carved door' });
door.E('oc1', 'oc2', 'a');
door.E('oc2', 'oc3', 'amount', 'out');
door.E('oc3', 'oc4');

/** a flat box that takes a surface @param {string} name @param {number[]} size @param {number[]} pos @param {any} [more] */
const slab = (name, size, pos, more = {}) => ({ type: 'box', name, color: 0xffffff, size, pos, roughness: 1, physics: { mode: 'static' }, ...more });
/** @param {string} name @param {number} x @param {number} z @param {number} h */
const pillar = (name, x, z, h) => ({ type: 'cylinder', name, color: 0xffffff, r: 0.42, h, pos: [x, h / 2, z], roughness: 1, physics: { mode: 'static' } });
/** the tool a person's connected AI uses, so the file holds exactly what it makes
 * @param {string | string[]} on @param {any} relief */
const surface = (on, relief) => (Array.isArray(on) ? { tool: 'set_material', on: on[0], args: { objects: on, params: { relief } } } : { tool: 'set_material', on, args: { params: { relief } } });
const WALLS = ['Back wall left', 'Back wall right', 'Low wall', 'Course left', 'Course left end', 'Course right', 'Course right end'];
const STONES = ['Step', 'Foot left', 'Foot right', 'Head left', 'Head right', 'Fallen stone', 'Fallen stone small', 'Bench foot left', 'Bench foot right'];
const BRICKS = ['Side wall', 'Side wall top'];

module.exports = {
	kind: 'example',
	slug: 'old-courtyard',
	title: 'Old courtyard',
	description: 'Cobbles, stone and a carving that rises out of a door, all on flat boxes. Walk up close and look along the wall',
	license: 'CC0-1.0',
	author: 'theprototype',
	tags: ['relief', 'materials', 'light', 'place'],
	env: {
		preset: 'custom',
		base: 'sunset',
		exposure: 1.25,
		background: { top: '#5d7fa6', bottom: '#f0c9a0' },
		fog: { color: '#e3bf9c', near: 22, far: 70 },
		sun: { color: '#ffd9ad', intensity: 6.5, position: [-14, 8, 11] },
		hemi: { sky: '#9db7dc', ground: '#8a6f55', intensity: 2 }
	},
	view: { pos: [-2.9, 1.45, 4.6], target: [0.9, 1.05, -1.6] },
	objects: [
		slab('Yard', [12, 0.3, 11], [0, -0.15, 0]),
		slab('Back wall left', [4.4, 3.6, 0.7], [-3.2, 1.8, -3.6]),
		slab('Back wall right', [4.4, 2.7, 0.7], [3.2, 1.35, -3.6]),
		// what is left of the courses above: no wall of a ruin ends in one straight line
		slab('Course left', [1.5, 0.42, 0.64], [-4.6, 3.81, -3.6]),
		slab('Course left end', [0.7, 0.4, 0.6], [-2.6, 3.8, -3.6]),
		slab('Course right', [1.7, 0.41, 0.64], [2, 2.9, -3.6]),
		slab('Course right end', [0.62, 0.38, 0.6], [4.4, 2.89, -3.6]),
		slab('Lintel', [2.6, 0.7, 0.86], [0, 2.75, -3.6]),
		slab('Carved door', [2, 2.4, 0.3], [0, 1.2, -3.55]),
		slab('Side wall', [0.7, 2.1, 6.6], [5.05, 1.05, -0.1]),
		slab('Side wall top', [0.7, 0.4, 2.1], [5.05, 2.3, -2.2]),
		slab('Low wall', [0.6, 0.95, 4.2], [-5.1, 0.475, -1]),
		slab('Step', [2.6, 0.16, 0.9], [0, 0.08, -2.75]),
		pillar('Pillar left', -1.75, -2.3, 2.9),
		pillar('Pillar right', 1.75, -2.3, 1.5),
		slab('Foot left', [1.05, 0.2, 1.05], [-1.75, 0.1, -2.3]),
		slab('Foot right', [1.05, 0.2, 1.05], [1.75, 0.1, -2.3]),
		slab('Head left', [1.05, 0.22, 1.05], [-1.75, 3.01, -2.3]),
		slab('Head right', [1, 0.18, 1], [1.75, 1.59, -2.3]),
		slab('Fallen stone', [0.75, 0.42, 0.5], [3.3, 0.21, 1.2]),
		slab('Fallen stone small', [0.4, 0.26, 0.36], [2.55, 0.13, 0.75]),
		slab('Bench', [1.9, 0.12, 0.6], [3.3, 0.52, -1.6]),
		slab('Bench foot left', [0.22, 0.46, 0.5], [2.6, 0.23, -1.6]),
		slab('Bench foot right', [0.22, 0.46, 0.5], [4, 0.23, -1.6]),
		{ type: 'sphere', name: 'Lamp', color: 0xffe0b0, r: 0.13, pos: [-0.95, 2.05, -3.05], emissive: 0xffb765, emissiveIntensity: 3, shadow: false },
		{ type: 'light', name: 'Lamp light', color: 0xffa85a, intensity: 7, distance: 6, decay: 2, pos: [-0.95, 2.05, -2.8] }
	],
	graphs: { scene: door.done() },
	generate: [
		// a box is mapped 0 to 1 on every side, so a wall's narrow end would show the stones squeezed
		{ tool: 'uv_unwrap', on: 'Yard', args: { method: 'box', objects: [...WALLS, ...STONES, ...BRICKS, 'Yard', 'Bench'] } },
		surface('Yard', { surface: 'cobbles', seed: 4 }),
		surface(WALLS, { surface: 'blocks', seed: 2 }),
		surface(STONES, { surface: 'blocks', seed: 11, metres: 3.2, depth: 0.03 }),
		surface('Lintel', { surface: 'carved', seed: 9, metres: 0.7 }),
		surface('Carved door', { surface: 'carved', seed: 9, metres: 1, depth: 0.07 }),
		surface([...BRICKS, 'Pillar left', 'Pillar right'], { surface: 'bricks', seed: 7 }),
		surface('Bench', { surface: 'planks', seed: 1 })
	],
	generateWaitMs: 300
};
