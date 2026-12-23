// Example def `fan-stage`: moving air with no weather. A stage fan (Wind Zone, fan) streams ribbons and throws confetti, a
// grate in the floor (Wind Zone, tunnel) lifts more of it; the button switches both, the same for everyone.
// Authored by scripts/author-templates.cjs; the def schema is the comment block at the top of that file.

/** @param {string} id @param {string} type @param {any} data */
const node = (id, type, data, x = 40, y = 40) => ({ id, type, position: { x, y }, data, class: 'w-[150px]' });
/** @param {string} source @param {string} target @param {string} handle */
const wire = (source, target, handle) => ({ id: `e-${source}-${target}.${handle}`, source, target, targetHandle: handle });
/** the button's graph: one Latch, on at the start, and what it switches on other objects @param {any[]} effects [object, type, data, input] */
const button = (...effects) => ({
	nodes: [
		node('fs-click', 'onclick', { label: 'On Click' }),
		node('fs-latch', 'latch', { label: 'Latch', initial: true }, 240),
		...effects.flatMap(([object, type, data], i) => [node('fs-e' + i, type, data, 440, 40 + i * 180), node('fs-o' + i, 'objectselector', { label: 'Object Selector', selected: object }, 680, 40 + i * 180)])
	],
	edges: [wire('fs-click', 'fs-latch', 'toggle'), ...effects.flatMap(([, , , input], i) => [wire('fs-latch', 'fs-e' + i, input), { id: `e-fs-e${i}-fs-o${i}`, source: 'fs-e' + i, target: 'fs-o' + i }])]
});
const COLORS = [0xff4a6e, 0xffb23f, 0xffe45e, 0x4fd6a0, 0x3fa9ff, 0xa06bff];
const RIBBONS = COLORS.map((color, i) => ({
	type: 'box', name: 'Ribbon ' + (i + 1), color, size: [0.02, 2 - (i % 2) * 0.35, 0.42], segments: [1, 26, 5], shadow: false,
	pos: [-0.9, 3.55 - (2 - (i % 2) * 0.35) / 2, -1.5 + i * 0.6], side: 'double', roughness: 0.6, emissive: color, emissiveIntensity: 0.25
}));
const paper = { preset: 'confetti', mode: 'continuous', windFollow: 0.4, colorMode: 'particle', gravity: -0.9, drag: 1.4, turbulence: 0.7, sizeStart: 0.1, sizeEnd: 0.09 };

module.exports = {
	kind: 'example',
	slug: 'fan-stage',
	title: 'Fan stage',
	description: 'A stage fan streams the ribbons and the confetti, an air grate lifts more of it. Press the button to switch the air off and on',
	license: 'CC0-1.0',
	author: 'theprototype',
	tags: ['wind', 'effects', 'toy'],
	env: { preset: 'night' },
	view: { pos: [1.6, 2.7, 8.6], target: [0.6, 1.9, 0] },
	objects: [
		{ type: 'box', name: 'Stage', color: 0x2b2d38, size: [12, 0.3, 7], pos: [0, -0.15, 0], roughness: 0.55, physics: { mode: 'static' } },
		{ type: 'box', name: 'Backdrop', color: 0x3a2350, size: [12, 5.4, 0.2], pos: [0, 2.7, -3.4], roughness: 0.95, physics: { mode: 'static' } },
		{ type: 'torus', name: 'Fan ring', color: 0xc9ccd6, r: 1.15, tube: 0.09, pos: [-3.6, 1.75, 0], rot: [0, Math.PI / 2, 0], metalness: 0.7, roughness: 0.35 },
		{ type: 'box', name: 'Fan', color: 0x8d92a3, size: [0.5, 0.42, 0.42], pos: [-3.8, 1.75, 0], roughness: 0.4 },
		{ type: 'box', name: 'Blade upright', color: 0xdfe3ee, size: [0.05, 2.1, 0.32], pos: [-3.5, 1.75, 0], rot: [0, 0.35, 0], roughness: 0.4 },
		{ type: 'box', name: 'Blade across', color: 0xdfe3ee, size: [0.05, 0.32, 2.1], pos: [-3.46, 1.75, 0], rot: [0, 0, 0.35], roughness: 0.4 },
		{ type: 'box', name: 'Fan foot', color: 0x565b6b, size: [0.7, 0.6, 1.2], pos: [-3.8, 0.3, 0], roughness: 0.5 },
		{ type: 'cylinder', name: 'Bar post back', color: 0x565b6b, r: 0.05, h: 3.6, pos: [-0.9, 1.8, -2] },
		{ type: 'cylinder', name: 'Bar post front', color: 0x565b6b, r: 0.05, h: 3.6, pos: [-0.9, 1.8, 2] },
		{ type: 'box', name: 'Bar', color: 0xc9ccd6, size: [0.07, 0.07, 4.1], pos: [-0.9, 3.58, 0] },
		...RIBBONS,
		{ type: 'box', name: 'Confetti shaker', color: 0xffb23f, size: [0.4, 0.25, 0.4], pos: [-2.5, 3.1, 0], particles: { ...paper, count: 420, lifetime: 2.6, speed: 0.5, shape: 'cone', angle: 60, radius: 0.2 } },
		{ type: 'cylinder', name: 'Air grate', color: 0x9aa0b2, r: 0.75, h: 0.08, pos: [3.6, 0.04, 0.3], metalness: 0.6, roughness: 0.4, particles: { ...paper, count: 260, lifetime: 2.4, speed: 0.6, shape: 'disc', angle: 25, radius: 0.6 } },
		{ type: 'cylinder', name: 'Button post', color: 0x565b6b, r: 0.12, h: 0.9, pos: [1.2, 0.45, 2.4] },
		{ type: 'cylinder', name: 'Fan button', color: 0xff3b30, r: 0.2, h: 0.12, pos: [1.2, 0.96, 2.4], emissive: 0xff3b30, emissiveIntensity: 0.4 },
		{ type: 'light', kind: 'directional', name: 'Key light', color: 0xfff0dd, intensity: 2.6, pos: [4, 7, 7], target: [0, 1.5, 0] },
		{ type: 'light', kind: 'point', name: 'Warm spot', color: 0xff8a5c, intensity: 30, pos: [-3, 3.6, 2.6] },
		{ type: 'light', kind: 'point', name: 'Cool spot', color: 0x5c9dff, intensity: 30, pos: [4, 3.6, 2.2] }
	],
	graphs: {
		'Fan button': button(
			['Fan', 'windzone', { label: 'Wind Zone', shape: 'fan', axis: '+x', strength: 11, length: 9, radius: 2.2, falloff: 0.6, enabled: true }, 'enabled'],
			['Air grate', 'windzone', { label: 'Wind Zone', shape: 'tunnel', axis: '+y', strength: 4, length: 4.5, radius: 1, falloff: 0.5, enabled: true }, 'enabled'],
			['Blade upright', 'rotor', { label: 'Rotate / Motor', axis: 'x', rpm: 110, spinUp: 1.5, on: true }, 'on'],
			['Blade across', 'rotor', { label: 'Rotate / Motor', axis: 'x', rpm: 110, spinUp: 1.5, on: true }, 'on']
		),
		...Object.fromEntries(RIBBONS.map((r, i) => [r.name, { nodes: [node('fsr' + i, 'windsway', { label: 'Wind Sway', source: 'scene', mode: 'flag', anchor: 'top', strength: 0.2, frequency: 1 + i * 0.07, wavelength: 1.2 })], edges: [] }]))
	}
};
