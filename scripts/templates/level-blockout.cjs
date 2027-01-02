// Template def `level-blockout` — one file per template (34 R4 A3). Authored by scripts/author-templates.cjs;
// the def schema is the comment block at the top of that file; the table is ./index.cjs.
//
// 2.0 (TEMP-10): a greybox you can WALK. Play starts on the start pad; a ramp (walk) and two steps (jump)
// lead up to a platform with the goal on it; three markers are hidden on the way. The scene graph is
// small on purpose: each marker is a Pickup and a Tally counts them (both from the node library, L());
// the goal says how many were found, and walking back onto the start pad puts the markers back.
// Grey look and plain primitives: this scene is in the offline seed.

const { gray, graphBuilder } = require('./_builders.cjs');
const { walkGraph } = require('./_level-kit.cjs');

const MARKERS = [
	{ name: 'Marker 1', pos: [-3, 0.8, 2] }, // behind Cover A
	{ name: 'Marker 2', pos: [4.4, 2.13, -6] }, // on the top step
	{ name: 'Marker 3', pos: [-7, 0.8, -4.5] } // by the tower
];
// the ramp: 7 m along the floor, 2 m up (about 16 degrees). Its top face runs from the floor at
// z = 4 to the platform edge (y 2, z -3); the box is 0.3 thick, so its centre sits just under it.
const RAMP = { run: 7, rise: 2, thick: 0.3 };
const rampAngle = Math.atan2(RAMP.rise, RAMP.run);
const rampLength = Math.hypot(RAMP.run, RAMP.rise);
const r3 = (/** @type {number} */ v) => Math.round(v * 1000) / 1000;

// A trigger answers for every Object Selector it can reach downstream, so the only selector wires
// are trigger -> its own object; Visibility names its object directly (`target`).
/** the scene graph: walking, the three markers, the goal */
function courseGraph() {
	const g = graphBuilder();
	const walk = walkGraph().nodes[0];
	g.N('walk', 'charcontroller', walk.data.label, 40, -120, { mode: walk.data.mode, speed: walk.data.speed, jumpHeight: walk.data.jumpHeight, eyeHeight: walk.data.eyeHeight, gravity: walk.data.gravity });
	// the start pad puts every marker back
	g.N('ssel', 'objectselector', 'Start', 40, 40, { selected: 'Start' });
	g.N('again', 'onenter', 'Back on the start pad', 40, 140, { who: 'player' });
	g.E('again', 'ssel');
	g.L('found', 'std/tally', 'Markers found', 900, 500, { sockets: { in: ['a', 'b', 'c'], out: ['count', 'left', 'all', 'done'] } });
	g.N('say', 'announce', 'Announce: a marker', 1180, 400, { text: 'Marker {v} of ' + MARKERS.length, sub: '', seconds: 1.2, color: '#ffd76a' });
	g.E('found', 'say', 'value', 'count');
	MARKERS.forEach((m, i) => {
		const n = i + 1;
		const y = 320 + i * 240;
		g.N('msel' + n, 'objectselector', m.name, 40, y, { selected: m.name });
		g.N('touch' + n, 'onenter', m.name + ' touched', 40, y + 100, { who: 'player' });
		g.E('touch' + n, 'msel' + n);
		g.L('pick' + n, 'std/pickup', m.name + ' taken', 320, y + 100);
		g.E('touch' + n, 'pick' + n, 'take');
		g.E('again', 'pick' + n, 'reset');
		// taken = gone from the course, on every screen
		g.N('show' + n, 'visibility', m.name + ' shown', 600, y, { on: true, target: m.name });
		g.E('pick' + n, 'show' + n, 'on', 'free');
		g.E('pick' + n, 'found', 'abc'[i], 'taken');
		g.E('pick' + n, 'say', 'trigger', 'first');
	});
	// the goal: reaching it says how many markers were found
	g.N('gsel', 'objectselector', 'Goal', 900, 40, { selected: 'Goal' });
	g.N('reach', 'onenter', 'The goal is reached', 900, 140, { who: 'player' });
	g.E('reach', 'gsel');
	g.N('won', 'announce', 'Announce: the goal', 1180, 140, { text: 'Goal! {v} of ' + MARKERS.length + ' markers found', sub: 'Walk back to the start pad to go again', seconds: 3, color: '#8fe08a' });
	g.E('reach', 'won', 'trigger');
	g.E('found', 'won', 'value', 'count');
	g.T('about', 'The course', 'Pickup and Tally come from the node library (search "std"). Copy a marker block to add a fourth marker and wire it into the Tally.', 320, -160, { w: 320, h: 130 });
	return g.done();
}

const solid = { physics: { mode: 'static' } };
const sensor = { physics: { mode: 'static', sensor: true } };

module.exports = {
	kind: 'template',
	slug: 'level-blockout',
	title: 'Level blockout',
	description: 'A greybox course you can walk: a ramp and steps up to a platform, three markers to find and a goal at the top',
	license: 'CC0-1.0',
	author: 'theprototype',
	tags: ['greybox', 'level design'],
	objects: [
		{ type: 'box', name: 'Floor', color: gray.floor, size: [24, 0.5, 24], pos: [0, -0.25, 0], ...solid },
		{ type: 'cylinder', name: 'Start', color: gray.accent, r: 1.2, h: 0.1, pos: [0, 0.05, 9], ...sensor },
		{ type: 'box', name: 'Platform', color: gray.block, size: [6, 2, 6], pos: [8, 1, -6], ...solid },
		{
			type: 'box',
			name: 'Ramp',
			color: gray.block,
			size: [3, RAMP.thick, r3(rampLength)],
			pos: [8, r3(RAMP.rise / 2 - (RAMP.thick / 2) * Math.cos(rampAngle)), r3(0.5 - (RAMP.thick / 2) * Math.sin(rampAngle))],
			rot: [r3(rampAngle), 0, 0],
			...solid
		},
		{ type: 'box', name: 'Step 1', color: gray.block, size: [1.2, 0.67, 2.4], pos: [3.2, 0.335, -6], ...solid },
		{ type: 'box', name: 'Step 2', color: gray.block, size: [1.2, 1.33, 2.4], pos: [4.4, 0.665, -6], ...solid },
		{ type: 'box', name: 'Wall west', color: gray.wall, size: [0.5, 3, 14], pos: [-10, 1.5, -2], ...solid },
		{ type: 'box', name: 'Wall north', color: gray.wall, size: [14, 3, 0.5], pos: [-3, 1.5, -11], ...solid },
		{ type: 'box', name: 'Cover A', color: gray.block, size: [2, 2, 2], pos: [-3, 1, 4], ...solid },
		{ type: 'box', name: 'Cover B', color: gray.block, size: [3, 1, 1.2], pos: [3.5, 0.5, 6], ...solid },
		{ type: 'cylinder', name: 'Tower', color: gray.wall, r: 1.5, h: 6, pos: [-7, 3, -7], ...solid },
		...MARKERS.map((m) => ({ type: 'torus', name: m.name, color: gray.accent, r: 0.3, tube: 0.08, pos: m.pos, ...sensor })),
		// the goal: a see-through column on the platform; walking into it is the finish
		{ type: 'cylinder', name: 'Goal', color: gray.accent, emissive: gray.accent, emissiveIntensity: 0.5, opacity: 0.45, r: 0.8, h: 2.4, pos: [8, 3.2, -7.5], shadow: false, ...sensor }
	],
	graphs: { scene: courseGraph() },
	physics: { play: { spawn: { position: [0, 0, 9], yaw: 0 } } },
	view: { pos: [-5, 13, 24], target: [1, 0, -1] }
};
