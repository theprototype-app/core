// Example def `highland-meadow`: fur and grass (Inspector, Material, Fur and grass). Shaggy cattle made of plain spheres and
// cylinders, each one coat over all its parts, in tall grass that covers the whole hill. The lever is the wind, the two buttons
// bring rain and sun: grass and coats bend in the same gusts and hang dark and heavy when wet.
// Authored by scripts/author-templates.cjs; the def schema is the comment block at the top of that file.

/** @param {string} id @param {string} type @param {any} data */
const node = (id, type, data, x = 40, y = 40) => ({ id, type, position: { x, y }, data, class: 'w-[150px]' });
/** @param {string} from @param {string} to @param {string} handle */
const wire = (from, to, handle) => ({ id: `e-${from}-${to}.${handle}`, source: from, target: to, targetHandle: handle });

/** One animal: what has a coat is one group with the fur on it; horns, eyes, nose and hooves stand beside it.
 * @param {string} name @param {number} size @param {[number, number, number]} pos @param {number} turn @param {number} color @param {string} tip @param {string} preset @param {any} fur @param {boolean} horns */
function beast(name, size, pos, turn, color, tip, preset, fur, horns) {
	const s = (/** @type {number[]} */ v) => v.map((x) => x * size);
	const leg = (/** @type {string} */ n, /** @type {number} */ x, /** @type {number} */ z) => ({ type: 'cylinder', name: `${name} ${n} leg`, color, r: 0.13 * size, r2: 0.1 * size, h: 0.75 * size, pos: s([x, 0.42, z]) });
	const hoof = (/** @type {string} */ n, /** @type {number} */ x, /** @type {number} */ z) => ({ type: 'cylinder', name: `${name} ${n} hoof`, color: 0x2a211c, r: 0.115 * size, h: 0.12 * size, pos: s([x, 0.06, z]), roughness: 0.5 });
	const feet = /** @type {[string, number, number][]} */ ([['front left', -0.3, 0.55], ['front right', 0.3, 0.55], ['back left', -0.3, -0.6], ['back right', 0.3, -0.6]]);
	return {
		type: 'group',
		name,
		pos,
		rot: [0, turn, 0],
		children: [
			{
				type: 'group',
				name: `${name} coat`,
				fur: { preset, tip, ...fur },
				children: [
					{ type: 'sphere', name: `${name} body`, color, r: 0.5 * size, scale: [1, 1, 1.75], pos: s([0, 1.08, 0]) },
					{ type: 'sphere', name: `${name} shoulders`, color, r: 0.44 * size, pos: s([0, 1.24, 0.55]) },
					{ type: 'sphere', name: `${name} head`, color, r: 0.27 * size, scale: [1, 1, 1.35], pos: s([0, 1.42, 1.2]) },
					{ type: 'sphere', name: `${name} left ear`, color, r: 0.11 * size, scale: [2, 0.6, 1], pos: s([-0.38, 1.45, 1.08]) },
					{ type: 'sphere', name: `${name} right ear`, color, r: 0.11 * size, scale: [2, 0.6, 1], pos: s([0.38, 1.45, 1.08]) },
					{ type: 'cylinder', name: `${name} tail`, color, r: 0.05 * size, r2: 0.05 * size, h: 0.6 * size, pos: s([0, 1, -0.93]), rot: [0.2, 0, 0] },
					...feet.map(([n, x, z]) => leg(n, x, z))
				]
			},
			{ type: 'sphere', name: `${name} nose`, color: 0xc98f7c, r: 0.15 * size, scale: [1.05, 0.8, 0.8], pos: s([0, 1.31, 1.52]), roughness: 0.4 },
			...[-1, 1].flatMap((d) => [
				{ type: 'sphere', name: `${name} ${d < 0 ? 'left' : 'right'} nostril`, color: 0x4a2c26, r: 0.028 * size, pos: s([d * 0.07, 1.33, 1.63]), roughness: 0.4 },
				...(horns
					? [
							{ type: 'cylinder', name: `${name} ${d < 0 ? 'left' : 'right'} horn`, color: 0xe9dcc0, r: 0.05 * size, r2: 0.065 * size, h: 0.45 * size, pos: s([d * 0.42, 1.66, 1.12]), rot: [0, 0, -d * 1.25], roughness: 0.35 },
							{ type: 'sphere', name: `${name} ${d < 0 ? 'left' : 'right'} horn bend`, color: 0xe2d2b2, r: 0.052 * size, pos: s([d * 0.63, 1.71, 1.13]), roughness: 0.35 },
							{ type: 'cone', name: `${name} ${d < 0 ? 'left' : 'right'} horn tip`, color: 0xcdb98f, r: 0.05 * size, h: 0.4 * size, pos: s([d * 0.68, 1.88, 1.14]), rot: [0, 0, -d * 0.35], roughness: 0.35 }
						]
					: [{ type: 'sphere', name: `${name} ${d < 0 ? 'left' : 'right'} eye`, color: 0x15110f, r: 0.045 * size, pos: s([d * 0.17, 1.5, 1.48]), roughness: 0.1 }])
			]),
			...feet.map(([n, x, z]) => hoof(n, x, z))
		]
	};
}

const HERD = [
	beast('Hamish', 1.35, [-0.4, 0, 0.6], 0.55, 0xa9501c, '#c97a38', 'long', { length: 0.12, clump: 0.6, density: 0.95 }, true),
	beast('Morag', 1.2, [-4.6, 0, -2.6], 1.5, 0x5a3420, '#8a5732', 'long', { length: 0.11, clump: 0.6, density: 0.95 }, true),
	beast('Isla', 0.7, [2.6, 0, 1.9], -0.7, 0xc98a4e, '#deb07a', 'fox', { length: 0.09, comb: 'down', lie: 0.65 }, false),
	beast('Skye', 0.62, [3.9, 0, -0.4], -1.9, 0xe9dfcc, '#ffffff', 'plush', { length: 0.06 }, false)
];

module.exports = {
	kind: 'example',
	slug: 'highland-meadow',
	title: 'Highland meadow',
	description: 'Shaggy cattle in tall grass, every hair and blade in one wind. Pull the lever for a gale, press a button for rain or sun',
	license: 'CC0-1.0',
	author: 'theprototype',
	tags: ['fur', 'grass', 'wind', 'rain', 'nature'],
	env: { preset: 'meadow' },
	view: { pos: [3.2, 2.1, 7.6], target: [-0.4, 1.2, 0.4] },
	objects: [
		{ type: 'terrain', name: 'Hill', color: 0x5b4a30, terrain: { size: 64, segments: 48, seed: 21, amplitude: 1.1, frequency: 1.2, octaves: 2, falloff: 'flat' }, fur: { preset: 'meadow', length: 0.42 }, physics: { mode: 'static' } },
		...HERD,
		{ type: 'cylinder', name: 'Wind lever', color: 0x3c7fd6, r: 0.22, h: 0.9, pos: [-2.6, 0.5, 3.6], roughness: 0.4 },
		{ type: 'cylinder', name: 'Rain button', color: 0x35a7a0, r: 0.22, h: 0.9, pos: [-1.8, 0.5, 4], roughness: 0.4 },
		{ type: 'cylinder', name: 'Sun button', color: 0xf0b63c, r: 0.22, h: 0.9, pos: [-1, 0.5, 4.3], roughness: 0.4 },
		{ type: 'light', kind: 'directional', name: 'Sun', color: 0xffe6bf, intensity: 2.8, pos: [-9, 9, 7], target: [0, 0, 0] }
	],
	graphs: {
		'Wind lever': {
			nodes: [node('hm-w1', 'onclick', { label: 'On Click' }), node('hm-w2', 'latch', { label: 'Latch' }, 240), node('hm-w3', 'setwind', { label: 'Set Wind', strength: 20, direction: 70, gust: 0.8, enabled: true }, 440)],
			edges: [wire('hm-w1', 'hm-w2', 'toggle'), wire('hm-w2', 'hm-w3', 'enabled')]
		},
		'Rain button': { nodes: [node('hm-r1', 'onclick', { label: 'On Click' }), node('hm-r2', 'setrain', { label: 'Set Rain', level: 0.85, seconds: 6 }, 240)], edges: [wire('hm-r1', 'hm-r2', 'trigger')] },
		'Sun button': { nodes: [node('hm-s1', 'onclick', { label: 'On Click' }), node('hm-s2', 'setrain', { label: 'Set Rain', level: 0, seconds: 10 }, 240)], edges: [wire('hm-s1', 'hm-s2', 'trigger')] }
	},
	generate: [{ tool: 'set_sky', on: 'Hill', args: { wind: { strength: 6, direction: 70, gust: 0.6 } } }],
	generateWaitMs: 2500
};
