// Template def `starter-game` — roadmap 92 GC7: "Make it feel like a real game", the starter that has what players
// expect wired up: a title screen, a pause menu, a gamepad-ready third-person camera, save slots and a talking
// NPC. One file per template (34 R4 A3).
//
// 2.0 (TEMP-13): rebuilt in the kit look, as a game of TWO LEVELS in one scene (it takes over what the
// `two-levels` template taught: a portal, checkpoints, a loading screen):
//   - level 1, the village: two cottages, a well and the Guide, who talks to whoever walks up (a Dialogue),
//     asks for help and points at the gate; past the gate a portal leads up the hill;
//   - level 2, the hill: three logs lie along the path (a checkpoint halfway); with all three, a click on
//     the beacon lights it. That is the goal.
// The logic is library nodes only (`beaconGraph` below): each log is a Pickup, a Tally counts them, a click
// on the beacon runs a short Timer ("the spark"), and a second Tally fires at the moment there is a spark
// AND all the wood (a third Tally says when there is a spark and wood is missing); a last Pickup remembers that the beacon is lit. No old value or logic node.
//
// THE PARTS AND WHO OWNS THEM (92):
//   - the talking NPC: the Guide's own flow below (Proximity near the player -> Dialogue -> Announce);
//   - the third-person camera: the Character Controller's `camera: 'third'` (92-input GC4);
//   - the title screen, the pause menu and the save slots: `MENUS` below, the scene play block's `menus`
//     (the agent's game_setup {title} / {pause} / {saves} write the same block).
const { graphBuilder } = require('./_builders.cjs');
const { A, N, P, TK, PI, H, COLLIDERS, TRUNKS, namer, rng, r3, piece, walkGraph, lookPost, DYNAMIC, cottage } = require('./_level-kit.cjs');

/** the hill stands well away from the village, so neither level shows from the other */
const HX = 64;
const LOGS = [
	{ name: 'Log 1', pos: [HX - 4.5, 0, 6], yaw: 0.5 },
	{ name: 'Log 2', pos: [HX + 5, 0, 0.5], yaw: -0.8 },
	{ name: 'Log 3', pos: [HX - 4, 0, -5.5], yaw: 1.9 }
];

const GUIDE_SCRIPT = [
	'Guide: Welcome to the village, traveller!',
	'Guide: Press Esc (or Start on a gamepad) any time for the pause menu. Save game keeps your progress in a slot.',
	'Guide: The beacon on the hill has gone out. Will you light it for me?',
	"> I'll do it. [set quest = 1] -> yes",
	'> Not yet. -> later',
	'# yes',
	'Guide: Wonderful! Go through the gate and step into the portal. Gather the three logs on the hill, then click the beacon.',
	'# later',
	'Guide: Come back when you are ready. I will be by the well.'
].join('\n');

/** the scene graph: the walker, in third person (92-input) */
function sceneGraph() {
	const g = walkGraph();
	g.nodes[0].data = { ...g.nodes[0].data, camera: 'third' };
	return g;
}

/** the Guide's own flow: walk up -> the talk -> when it ends, the goal on screen */
function guideGraph() {
	const g = graphBuilder();
	g.N('guide', 'objectselector', 'Object Selector', 40, 40, { selected: 'Guide' });
	g.N('near', 'proximity', 'Proximity', 260, 40, { to: 'player', radius: 2.5 });
	g.N('talk', 'dialogue', 'Dialogue: Guide', 480, 40, { script: GUIDE_SCRIPT, who: 'me', scope: 'player' });
	g.N('goal', 'announce', 'Announce', 760, 40, { text: 'Light the beacon', sub: 'Through the gate, then up the hill', seconds: 2.5, color: '#ffd76a' });
	g.E('guide', 'near', 'a');
	g.E('near', 'talk', 'trigger');
	g.E('talk', 'goal', 'trigger');
	g.T('about', 'The Guide', "Edit the Dialogue's lines: Speaker: text, \"> choice -> part\", \"# part\". Only the player who walks up sees the talk.", 480, 300, { w: 300, h: 150 });
	return g.done();
}

// A trigger answers for EVERY Object Selector it can reach downstream, so the only selector wires are
// trigger -> its own object; Visibility names its object directly (`target`).
/** the beacon's own flow: three logs (Pickups) -> a Tally; a click = a spark (Timer); spark + all the wood = lit */
function beaconGraph() {
	const g = graphBuilder();
	// the wood: a log walked into is taken, and counts
	g.L('wood', 'std/tally', 'Logs gathered', 900, 300, { sockets: { in: ['a', 'b', 'c'], out: ['count', 'left', 'all', 'done'] } });
	g.N('found', 'announce', 'Announce: a log', 1180, 140, { text: 'Log {v} of ' + LOGS.length, sub: '', seconds: 1.2, color: '#ffd76a' });
	g.E('wood', 'found', 'value', 'count');
	g.N('ready', 'announce', 'Announce: enough wood', 1180, 300, { text: 'That is all the wood', sub: 'Click the beacon to light it', seconds: 2.5, color: '#ffd76a' });
	g.E('wood', 'ready', 'trigger', 'done');
	LOGS.forEach((log, i) => {
		const n = i + 1;
		const y = 40 + i * 240;
		g.N('lsel' + n, 'objectselector', log.name, 40, y, { selected: log.name });
		g.N('touch' + n, 'onenter', log.name + ' touched', 40, y + 100, { who: 'player' });
		g.E('touch' + n, 'lsel' + n);
		g.L('pick' + n, 'std/pickup', log.name + ' taken', 320, y + 100);
		g.E('touch' + n, 'pick' + n, 'take');
		g.N('show' + n, 'visibility', log.name + ' shown', 600, y, { on: true, target: log.name });
		g.E('pick' + n, 'show' + n, 'on', 'free');
		g.E('pick' + n, 'wood', 'abc'[i], 'taken');
		g.E('pick' + n, 'found', 'trigger', 'first');
	});
	// the click: a spark that lasts a moment
	g.N('bsel', 'objectselector', 'Beacon', 40, 800, { selected: 'Beacon' });
	g.N('click', 'onclick', 'The beacon is clicked', 40, 900, {});
	g.E('click', 'bsel');
	g.L('spark', 'std/timer', 'A spark', 320, 900, { params: { seconds: 1.5 } });
	g.E('click', 'spark', 'start');
	// a spark and not all the wood yet: say what is missing
	g.L('short', 'std/gate', 'Wood missing', 900, 620, { params: { op: 'not' } });
	g.E('wood', 'short', 'a', 'all');
	// (a Tally of the two: its done pulse fires at the moment both are true, and a pulse is what an Announce waits for)
	g.L('damp', 'std/tally', 'A spark, too little wood', 1180, 620, { sockets: { in: ['a', 'b'], out: ['all', 'done'] } });
	g.E('spark', 'damp', 'a', 'on');
	g.E('short', 'damp', 'b');
	g.N('need', 'announce', 'Announce: wood missing', 1460, 620, { text: 'The beacon needs wood', sub: 'Gather the three logs on the hill', seconds: 2.5, color: '#ff8a70' });
	g.E('damp', 'need', 'trigger', 'done');
	// a spark and all the wood: the beacon is lit, and stays lit
	g.L('fire', 'std/tally', 'Spark and wood', 900, 900, { sockets: { in: ['a', 'b'], out: ['all', 'done'] } });
	g.E('spark', 'fire', 'a', 'on');
	g.E('wood', 'fire', 'b', 'all');
	g.L('lit', 'std/pickup', 'The beacon is lit', 1180, 900);
	g.E('fire', 'lit', 'take', 'done');
	g.N('flame', 'visibility', 'The flame shows', 1460, 820, { on: false, target: 'Beacon flame' });
	g.E('lit', 'flame', 'on', 'taken');
	g.N('win', 'announce', 'Announce: lit', 1460, 980, { text: 'The beacon is lit!', sub: 'The village can see it from the square', seconds: 3, color: '#ffb14a' });
	g.E('lit', 'win', 'trigger', 'first');
	g.T('about', 'The beacon', 'Timer, Pickup, Tally and Gate come from the node library (search "std"). Copy a log block and wire it into the Tally to ask for a fourth log, or change the seconds on the Timer.', 320, -180, { w: 320, h: 150 });
	return g.done();
}

/** 92-menus (GC1 / GC2 / GC5): the title screen (also over editor Play), a pause menu that pauses when you play
 * alone, and the save slots (Continue on the title, Save / Load in the menu) */
const MENUS = {
	v: 1,
	title: { title: 'The Beacon', subtitle: 'A starter game', background: 'scene', editor: true },
	pause: { on: true },
	saves: { on: true }
};

function objects() {
	const n = namer();
	/** @type {any[]} */
	const o = [];
	/** trees and grass round a centre, clear of what `keep` says @param {number} cx @param {number} cz @param {number} seed @param {(x: number, z: number) => boolean} keep */
	const dress = (cx, cz, seed, keep) => {
		const ring = rng(seed);
		for (let i = 0; i < 18; i++) {
			const a = (i / 18) * 2 * PI + ring() * 0.25;
			const r = 19 + ring() * 5;
			const item = i % 5 === 2 ? 'Oak' : i % 5 === 4 ? 'Birch' : 'Pine';
			const x = r3(cx + Math.cos(a) * r);
			o.push(piece(N, item, n(item), [x, 0, r3(cz + Math.sin(a) * r)], x * 0.61, { scale: r3(1 + ring() * 0.3), physics: TRUNKS[item] }));
		}
		for (let i = 0; i < 30; i++) {
			const x = r3(cx - 13 + ring() * 26);
			const z = r3(cz - 13 + ring() * 26);
			if (keep(x, z)) continue;
			const kind = i % 6 === 0 ? 'Bush' : i % 6 === 3 ? 'FlowerPatch' : i % 2 ? 'GrassTuft' : 'Flowers';
			o.push(piece(N, kind, n(kind === 'Bush' ? 'Bush' : 'Grass'), [x, 0, z], ring() * 6, kind === 'Bush' ? {} : { physics: COLLIDERS.sensor }));
		}
	};

	// ---- level 1: the village -------------------------------------------------------------
	for (let z = 10; z >= -10; z -= 2) o.push(piece(N, 'PathTile', n('Path'), [0, 0, z]));
	cottage(o, n, { at: [-8, 3], yaw: H, name: 'West cottage', door: 'open', shutters: true });
	cottage(o, n, { at: [8, -1], yaw: -H, name: 'East cottage', plaster: false, door: 'shut' });
	o.push(piece(TK, 'Well', 'Well', [3.6, 0, 5]));
	// the Guide stands by the well (the talk opens within 2.5 m)
	o.push({ type: 'capsule', name: 'Guide', color: 0x5a7fb8, r: 0.32, h: 1, pos: [1.5, 0.82, 5.6], roughness: 0.6 });
	o.push(piece(TK, 'NoticeBoard', 'Notice board', [-3.2, 0, 7.5], 0.5));
	o.push(piece(TK, 'ParkBench', 'Bench', [3.4, 0, 8.2], PI));
	o.push(piece(TK, 'LampPost', n('Lamp post'), [-1.8, 0, 1]));
	o.push(piece(TK, 'LampPost', n('Lamp post'), [1.8, 0, -6.5]));
	o.push(piece(TK, 'HayBale', n('Hay bale'), [-4.5, 0, -3], 0.3));
	o.push(piece(TK, 'HayBale', n('Hay bale'), [-5.4, 0, -4.4], 1.2));
	o.push(piece(P, 'Barrel', n('Barrel'), [4.4, 0, 1.6], 0, { physics: DYNAMIC(25) }));
	o.push(piece(P, 'Crate', n('Crate'), [4.6, 0, 0.5], 0.4, { physics: DYNAMIC(15) }));
	// the village gate: a fence across the north side, open on the path
	for (const x of [-9, -7, -5, -3, 3, 5, 7, 9]) o.push(piece(TK, 'Fence', n('Fence'), [x, 0, -8]));
	for (const x of [-1.6, 1.6]) o.push(piece(A, 'Pillar', n('Gate post'), [x, 0, -8], 0, { scale: [1, 0.6, 1] }));
	o.push(piece(P, 'Signpost', 'Signpost', [2.6, 0, -9.6], -0.6));
	o.push({ type: 'checkpoint', name: 'Village pad', pos: [0, 0, 12], checkpoint: { show: false } });
	o.push({ type: 'checkpoint', name: 'Village gate', pos: [0, 0, -8], checkpoint: { label: 'The village gate' } });
	o.push({ type: 'portal', name: 'To the hill', pos: [0, 0, -12], portal: { level: 'hill', transition: 'iris' } });
	dress(0, 0, 92, (x, z) => Math.abs(x) < 1.8 || (x < -4.5 && z > -0.5 && z < 6.5) || (x > 4.5 && z > -4.5 && z < 2.5) || (x > 1.5 && x < 5.5 && z > 3 && z < 9.5) || Math.abs(z + 8) < 1);

	// ---- level 2: the hill ----------------------------------------------------------------
	for (let z = 10; z >= -6; z -= 2) o.push(piece(N, 'PathTile', n('Hill path'), [HX, 0, z]));
	for (const x of [-10, -6, -2, 2, 6, 10]) o.push(piece(N, 'Cliff', n('Cliff'), [HX + x, 0, -14]));
	o.push(piece(N, 'BoulderCluster', 'Boulders', [HX - 7.5, 0, -9.5], 0.9));
	o.push(piece(N, 'RockLarge', 'Big rock', [HX + 7.5, 0, -8], 2.2));
	o.push(piece(N, 'RockMedium', n('Rock'), [HX + 3.6, 0, 6.5], 0.5));
	o.push(piece(N, 'Stump', 'Stump', [HX - 6.2, 0, 1.5], 0.8));
	// the logs: sensors (walking into one takes it)
	for (const log of LOGS) o.push(piece(N, 'Log', log.name, log.pos, log.yaw, { scale: 0.7, physics: { mode: 'static', sensor: true } }));
	// the beacon: a stone plinth, an iron bowl, and the flame that shows when it is lit
	o.push(piece(A, 'Block', 'Beacon plinth', [HX, 0, -9]));
	o.push(piece(P, 'Cauldron', 'Beacon', [HX, 1, -9], 0, { scale: 1.3 }));
	o.push({
		type: 'sphere', name: 'Beacon flame', color: 0xffa040, emissive: 0xff7a1a, emissiveIntensity: 3, r: 0.42, pos: [HX, 2.05, -9], shadow: false,
		children: [{ type: 'light', name: 'Beacon glow', pos: [0, 0.4, 0], color: 0xffa858, intensity: 30, distance: 22, decay: 2 }]
	});
	o.push({ type: 'checkpoint', name: 'Hill pad', pos: [HX, 0, 10], checkpoint: { show: false } });
	o.push({ type: 'checkpoint', name: 'Halfway up', pos: [HX, 0, 2], checkpoint: { label: 'Halfway up' } });
	o.push({ type: 'portal', name: 'Back to the village', pos: [HX + 4, 0, 10], portal: { level: 'village', transition: 'fade' } });
	dress(HX, -1, 93, (x, z) => Math.abs(x - HX) < 1.8 || z < -11 || LOGS.some((l) => Math.hypot(x - l.pos[0], z - l.pos[2]) < 1.8) || (Math.abs(x - HX) < 2.5 && z < -6.5) || (x > HX + 2.5 && x < HX + 5.5 && z > 8.5));
	return o;
}

module.exports = {
	kind: 'template',
	// kit pieces come from the pack CDN, so this is not part of the bundled offline seed
	seed: false,
	slug: 'starter-game',
	title: 'Starter game',
	description: 'A game that feels finished: a title screen, a pause menu, a third-person camera, save slots, a character who talks, and two levels joined by a portal. Gather the wood and light the beacon.',
	license: 'CC0-1.0',
	author: 'theprototype',
	tags: ['game', 'starter', 'dialogue', 'menus', 'levels', 'portal', 'kits'],
	objects: objects(),
	// late afternoon: a warm low sun, so the lit beacon reads against the cliff
	env: {
		preset: 'daylight',
		exposure: 1.15,
		background: { top: '#5a86c4', bottom: '#f0dcc0' },
		fog: { color: '#e6d8c2', near: 20, far: 58 },
		ground: { color: '#7c9a50', roughness: 1 },
		sun: { color: '#ffe6bf', intensity: 2.8, dir: [-0.5, 0.55, 0.45] },
		hemi: { sky: '#dce8ff', ground: '#7c9a50', intensity: 1.5 }
	},
	post: lookPost(0.7),
	graphs: { scene: sceneGraph(), Guide: guideGraph(), Beacon: beaconGraph() },
	physics: {
		ground: { enabled: true, height: 0, friction: 0.8, restitution: 0 },
		bounds: { limit: -20, action: 'respawn' },
		damping: { linear: 0.1, angular: 0.4 },
		play: { interaction: 'grab', grounded: false, simOnPlay: true, spawn: { position: [0, 0.35, 12], yaw: 0 }, menus: MENUS },
		levels: {
			list: [
				{ id: 'village', name: 'The village', spawn: 'Village pad', goal: 'Talk to the Guide, then take the portal past the gate' },
				{ id: 'hill', name: 'The hill', spawn: 'Hill pad', goal: 'Gather three logs and light the beacon' }
			],
			keep: ['score'],
			unlock: 'all',
			loading: { preset: 'bar', title: 'The Beacon', tips: ['Portals take you to the next level', 'Step on a checkpoint to save your place', 'Esc opens the pause menu'] }
		}
	},
	view: { pos: [-9, 9, 19], target: [1, 1, -2] },
	thumb: {}
};
