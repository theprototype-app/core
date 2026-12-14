// Template def `starter-recipes` — 78 F27: a small yard that shows the four starter recipes at work
// (node search ▸ Recipes): a door you click, a door that opens when you walk up, a bell and a guard on
// a patrol loop. The recipes are inserted by the REAL `insertStarterRecipe` (generate {recipe, on}), so
// the scene holds exactly what a person gets from the menu. One file per template (34 R4 A3).
//
// 2.0 (TEMP-24, TEMP-12): the yard is also a small GAME, built from the three shared game nodes of the
// standard library (the scene graph, `keysGraph` below): ringing the bell starts a Timer; three keys
// are Pickups; a Tally counts the keys taken while the timer is on and opens the vault when it has
// all three. No old value or logic node: Timer, Pickup, Tally and Gate are library nodes (L()).

const { gray, graphBuilder } = require('./_builders.cjs');

const SECONDS = 30;
const KEYS = [
	{ name: 'Key 1', pos: [-8, 0.8, 3] },
	{ name: 'Key 2', pos: [8, 0.8, 3] },
	{ name: 'Key 3', pos: [0, 0.8, -3.5] }
];
const GOLD = 0xe0b530;

// A trigger answers for EVERY Object Selector it can reach downstream, through any number of nodes, and this
// graph loops (the tally stops the timer, the timer frees the keys). So the only selector wires here are
// trigger -> its own object; Visibility and Move To name their object directly (`target`).
/** the scene graph: bell -> Timer; a key walked into -> its Pickup; the Tally of the keys -> the vault */
function keysGraph() {
	const g = graphBuilder();
	// the bell starts the round: the timer runs, every key is back, the vault shuts
	g.N('bell', 'objectselector', 'Bell', 40, 40, { selected: 'Bell' });
	g.N('ring', 'onclick', 'The bell is rung', 40, 140, {});
	g.E('ring', 'bell');
	g.L('timer', 'std/timer', 'Time to find the keys', 320, 140, { params: { seconds: SECONDS } });
	g.E('ring', 'timer', 'start');
	g.N('go', 'announce', 'Announce: go', 600, 40, { text: 'Find the three keys', sub: SECONDS + ' seconds, starting now', seconds: 2.5, color: '#ffd76a' });
	g.E('ring', 'go', 'trigger');
	g.N('late', 'announce', 'Announce: time is up', 600, 200, { text: 'Time is up', sub: 'Ring the bell to try again', seconds: 2.5, color: '#ff8a70' });
	g.E('timer', 'late', 'trigger', 'done');
	// the tally: a key counts while the timer is on
	g.L('keys', 'std/tally', 'Keys found', 1180, 560, { sockets: { in: ['a', 'b', 'c'], out: ['count', 'left', 'all', 'done'] } });
	g.N('found', 'announce', 'Announce: a key', 1460, 460, { text: 'Key {v} of ' + KEYS.length, sub: '', seconds: 1.2, color: '#ffd76a' });
	g.E('keys', 'found', 'value', 'count');
	KEYS.forEach((key, i) => {
		const n = i + 1;
		const y = 400 + i * 260;
		g.N('ksel' + n, 'objectselector', key.name, 40, y, { selected: key.name });
		g.N('touch' + n, 'onenter', key.name + ' touched', 40, y + 100, { who: 'player' });
		g.E('touch' + n, 'ksel' + n);
		g.L('pick' + n, 'std/pickup', key.name + ' taken', 320, y + 100);
		g.E('touch' + n, 'pick' + n, 'take');
		g.E('ring', 'pick' + n, 'reset');
		g.E('timer', 'pick' + n, 'reset', 'done');
		// taken = gone from the yard, on every screen
		g.N('show' + n, 'visibility', key.name + ' shown', 600, y, { on: true, target: key.name });
		g.E('pick' + n, 'show' + n, 'on', 'free');
		g.L('counts' + n, 'std/gate', key.name + ' counts', 900, y + 100, { params: { op: 'and' } });
		g.E('pick' + n, 'counts' + n, 'a', 'taken');
		g.E('timer', 'counts' + n, 'b', 'on');
		g.E('counts' + n, 'keys', 'abc'[i]);
		g.E('pick' + n, 'found', 'trigger', 'first');
	});
	// all three: the timer stops, the vault opens
	g.E('keys', 'timer', 'stop', 'done');
	g.N('win', 'announce', 'Announce: the vault opens', 1460, 620, { text: 'The vault is open!', sub: 'Ring the bell to play again', seconds: 3, color: '#8fe08a' });
	g.E('keys', 'win', 'trigger', 'done');
	g.N('slide', 'moveto', 'The vault door slides down', 1460, 800, { target: 'Vault door', x: 0, y: -2.3, z: 0, space: 'offset', duration: 1.2, easing: 'smooth', repeat: 'none' });
	g.E('keys', 'slide', 'trigger', 'done');
	g.E('ring', 'slide', 'back');
	g.T('about', 'The key hunt', 'Timer, Pickup and Tally come from the node library (search "std"). Change the seconds on the Timer, or copy a key block to add a fourth key and wire it into the Tally.', 320, -160, { w: 320, h: 150 });
	return g.done();
}

module.exports = {
	kind: 'template',
	slug: 'starter-recipes',
	title: 'Doors, a bell and a guard',
	description: 'The starter recipes at work, and a small key hunt: ring the bell, find three keys before the time runs out, and keep away from the guard',
	license: 'CC0-1.0',
	author: 'theprototype',
	tags: ['game', 'recipes', 'nodes'],
	objects: [
		{ type: 'box', name: 'Yard floor', color: gray.floor, size: [24, 0.5, 24], pos: [0, -0.25, 0], physics: { mode: 'static' } },
		// the click door, in a frame
		{ type: 'box', name: 'Frame left', color: gray.wall, size: [0.2, 2.4, 0.3], pos: [-6.6, 1.2, -6], physics: { mode: 'static' } },
		{ type: 'box', name: 'Frame right', color: gray.wall, size: [0.2, 2.4, 0.3], pos: [-5.4, 1.2, -6], physics: { mode: 'static' } },
		{ type: 'box', name: 'Door', color: gray.accent, size: [1, 2.2, 0.1], pos: [-6, 1.1, -6] },
		// the walk-up door
		{ type: 'box', name: 'Gate frame left', color: gray.wall, size: [0.2, 2.4, 0.3], pos: [5.4, 1.2, -6], physics: { mode: 'static' } },
		{ type: 'box', name: 'Gate frame right', color: gray.wall, size: [0.2, 2.4, 0.3], pos: [6.6, 1.2, -6], physics: { mode: 'static' } },
		{ type: 'box', name: 'Gate', color: gray.accent, size: [1, 2.2, 0.1], pos: [6, 1.1, -6] },
		// the bell on a post
		{ type: 'cylinder', name: 'Bell post', color: gray.wall, r: 0.08, h: 2.6, pos: [0, 1.3, -8], physics: { mode: 'static' } },
		{ type: 'cone', name: 'Bell', color: 0xc9a227, r: 0.35, h: 0.5, pos: [0, 2.2, -7.7] },
		// the guard, patrolling the middle of the yard
		{ type: 'capsule', name: 'Guard', color: 0x8a3b3b, r: 0.3, h: 1, pos: [0, 0.8, 3] },
		// the key hunt: three keys (sensors: walking into one takes it) and the vault they open
		...KEYS.map((key) => ({ type: 'torus', name: key.name, color: GOLD, r: 0.3, tube: 0.08, pos: key.pos, physics: { mode: 'static', sensor: true } })),
		{ type: 'box', name: 'Vault left', color: gray.wall, size: [0.3, 2.4, 1.6], pos: [-1.15, 1.2, -11], physics: { mode: 'static' } },
		{ type: 'box', name: 'Vault right', color: gray.wall, size: [0.3, 2.4, 1.6], pos: [1.15, 1.2, -11], physics: { mode: 'static' } },
		{ type: 'box', name: 'Vault back', color: gray.wall, size: [2.6, 2.4, 0.3], pos: [0, 1.2, -11.85], physics: { mode: 'static' } },
		{ type: 'box', name: 'Vault roof', color: gray.wall, size: [2.6, 0.3, 1.9], pos: [0, 2.55, -11], physics: { mode: 'static' } },
		{ type: 'sphere', name: 'Treasure', color: GOLD, r: 0.45, pos: [0, 0.45, -11.1] },
		{ type: 'box', name: 'Vault door', color: gray.accent, size: [2, 2.3, 0.15], pos: [0, 1.15, -10.2] }
	],
	graphs: { scene: keysGraph() },
	generate: [
		{ recipe: 'door', on: 'Door', waitMs: 600 },
		{ recipe: 'door-walk', on: 'Gate', waitMs: 600 },
		{ recipe: 'bell', on: 'Bell', waitMs: 600 },
		{ recipe: 'guard', on: 'Guard', waitMs: 1200 }
	],
	physics: { play: { spawn: { position: [0, 0, 9], yaw: 0 } } },
	view: { pos: [0, 10, 16], target: [0, 1, -3] }
};
