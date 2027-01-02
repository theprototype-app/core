// Template def `ai-starter` — one file per template (34 R4 A3). Authored by scripts/author-templates.cjs;
// the def schema is the comment block at the top of that file; the table is ./index.cjs.
//
// 2.0 (TEMP-12): the ONE place to start building with the AI. It takes over from the two older stages
// (`agent-workshop`, the plain room, and `game-plot`, the empty plot): a green plot with a start pad and
// a finish arch, a workbench corner (table, lamp, crate, ball, door), a fire pit and four gems. Every
// request in the docs lands on something here: "put a curvy vase on the table", "give the table a wood
// look", "make the ball look like glass", "hills with a forest and a lake", "make the fire pit a campfire
// that crackles", "a timer to the arch", "undo that".
//
// The scene is built ONLY through the app's agent tools (`agentSteps`), so it holds exactly what a
// connected AI makes with the same calls. The one piece of logic is small on purpose, and made the way
// the AI is asked to make it: each gem is a Pickup and a Tally counts them (node library, by id).
/** @typedef {(name: string, args: any) => Promise<any>} Tool */

/** the uuids a create_objects result carries, in order @param {any} r */
function uuidsOf(r) {
	const list = r?.created || r?.objects || r?.results || [];
	return (Array.isArray(list) ? list : []).map((/** @type {any} */ o) => o?.uuid || o).filter((/** @type {any} */ u) => typeof u === 'string');
}
/** create_objects, answering {name: uuid} @param {Tool} tool @param {any[]} objects */
async function make(tool, objects) {
	const ids = uuidsOf(await tool('create_objects', { objects }));
	if (ids.length !== objects.length) throw new Error('ai-starter: create_objects made ' + ids.length + ' of ' + objects.length);
	return Object.fromEntries(objects.map((o, i) => [o.name, ids[i]]));
}
/** @param {string} primitive @param {string} name @param {number[]} params @param {number[]} position @param {string} color @param {any} [more] */
const prim = (primitive, name, params, position, color, more = {}) => ({ kind: 'primitive', primitive, name, params, position, color, ...more });

const GEMS = [
	[4, 0.6, 8],
	[6, 0.6, -1],
	[-3, 0.6, -3],
	[2.5, 0.6, -7]
];
const SPAWN = [0, 0, 12];

const steps = [
	// the plot: ground, start pad, the sun
	/** @param {Tool} tool @param {any} ctx */
	async (tool, ctx) => {
		ctx.plot = await make(tool, [
			prim('Box', 'Ground', [32, 0.2, 32], [0, -0.1, 0], '#6f8f4e'),
			prim('Cylinder', 'Start pad', [1.2, 1.2, 0.1], [SPAWN[0], 0.05, SPAWN[2]], '#d9d2c0'),
			prim('Cylinder', 'Fire pit', [0.7, 0.8, 0.25], [5, 0.125, 4], '#5a5550'),
			{ kind: 'light', light: 'directional', name: 'Sun', position: [8, 14, 6], aim: [0, 0, 0], color: '#fff1d6', intensity: 3 }
		]);
	},
	// the workbench corner: a floor, a table with a lamp, a crate, a ball and a door
	/** @param {Tool} tool @param {any} ctx */
	async (tool, ctx) => {
		ctx.bench = await make(tool, [
			prim('Box', 'Workshop floor', [8, 0.1, 6], [-7, 0.05, 6], '#8a8a8a'),
			prim('Box', 'Table', [1.6, 0.75, 0.9], [-7, 0.475, 6], '#7a5230'),
			prim('Box', 'Crate', [0.6, 0.6, 0.6], [-9, 0.4, 7], '#a0703c'),
			prim('Sphere', 'Ball', [0.25], [-5.5, 0.35, 7], '#2a6fdb'),
			prim('Box', 'Door', [1, 2.1, 0.08], [-7, 1.15, 3.2], '#5b3a1e'),
			{ kind: 'group', name: 'Lamp', position: [-6.5, 0.85, 6] }
		]);
		const lamp = ctx.bench['Lamp'];
		await make(tool, [
			prim('Cylinder', 'Lamp base', [0.05, 0.1, 0.4], [0, 0.2, 0], '#333333', { parentUuid: lamp }),
			prim('Cone', 'Lamp shade', [0.2, 0.25], [0, 0.5, 0], '#f2e6c9', { parentUuid: lamp }),
			{ kind: 'light', light: 'point', name: 'Lamp light', position: [0, 0.45, 0], color: '#ffe2b0', intensity: 2, distance: 6, parentUuid: lamp }
		]);
	},
	// the finish arch, far end
	/** @param {Tool} tool @param {any} ctx */
	async (tool, ctx) => {
		const arch = (await make(tool, [{ kind: 'group', name: 'Finish arch', position: [0, 0, -10] }]))['Finish arch'];
		await make(tool, [
			prim('Box', 'Arch left', [0.3, 3, 0.3], [-2, 1.5, 0], '#e8e8e8', { parentUuid: arch }),
			prim('Box', 'Arch right', [0.3, 3, 0.3], [2, 1.5, 0], '#e8e8e8', { parentUuid: arch }),
			prim('Box', 'Arch top', [4.3, 0.4, 0.3], [0, 3.1, 0], '#d94a3a', { parentUuid: arch })
		]);
	},
	// four gems: sensors, so walking into one takes it
	/** @param {Tool} tool @param {any} ctx */
	async (tool, ctx) => {
		ctx.gems = await make(
			tool,
			GEMS.map((p, i) => prim('Icosahedron', 'Gem ' + (i + 1), [0.25], p, '#37c6e6'))
		);
		await tool('set_physics', { updates: Object.values(ctx.gems).map((uuid) => ({ uuid, sensor: true })) });
	},
	// Play: start on the pad, walk, first person
	/** @param {Tool} tool */
	async (tool) => {
		await tool('place_spawn', { position: SPAWN, yaw: 0 });
		await tool('set_play_camera', { mode: 'first' });
	},
	// the gem count. A trigger answers for every Object Selector it can reach downstream, so a selector
	// is wired only from its own trigger and Visibility names its gem in `target`.
	/** @param {Tool} tool @param {any} ctx */
	async (tool, ctx) => {
		const names = Object.keys(ctx.gems);
		/** @type {any[]} */ const nodes = [
			{ ref: 'gems', type: 'std/tally', data: { label: 'Gems found' } },
			{ ref: 'say', type: 'announce', data: { label: 'Announce: a gem', text: 'Gem {v} of ' + names.length, sub: '', seconds: 1.2, color: '#7fe3f5' } },
			{ ref: 'all', type: 'announce', data: { label: 'Announce: every gem', text: 'All ' + names.length + ' gems found!', sub: 'Ask the AI for what comes next: a timer, a score, a way out', seconds: 3.5, color: '#8fe08a' } }
		];
		/** @type {any[]} */ const edges = [
			{ from: 'gems', fromHandle: 'count', to: 'say', toHandle: 'value' },
			{ from: 'gems', fromHandle: 'done', to: 'all', toHandle: 'trigger' }
		];
		names.forEach((name, i) => {
			const n = i + 1;
			const uuid = ctx.gems[name];
			nodes.push(
				{ ref: 'sel' + n, type: 'objectselector', data: { label: name, selected: uuid } },
				{ ref: 'touch' + n, type: 'onenter', data: { label: name + ' touched', who: 'player' } },
				{ ref: 'pick' + n, type: 'std/pickup', data: { label: name + ' taken' } },
				{ ref: 'show' + n, type: 'visibility', data: { label: name + ' shown', on: true, target: uuid } }
			);
			edges.push(
				{ from: 'touch' + n, to: 'sel' + n },
				{ from: 'touch' + n, to: 'pick' + n, toHandle: 'take' },
				{ from: 'pick' + n, fromHandle: 'free', to: 'show' + n, toHandle: 'on' },
				{ from: 'pick' + n, fromHandle: 'taken', to: 'gems', toHandle: 'abcd'[i] },
				{ from: 'pick' + n, fromHandle: 'first', to: 'say', toHandle: 'trigger' }
			);
		});
		await tool('create_flow_nodes', { graph: 'scene', nodes, edges });
		// the same check the AI is asked to run after a build
		const check = await tool('validate_scene', {});
		console.log('  validate_scene: ' + JSON.stringify(check).slice(0, 600));
	}
];

module.exports = {
	kind: 'template',
	slug: 'ai-starter',
	title: 'AI starter',
	description:
		'A small plot to build on with the AI: a workbench, a door, a fire pit, a finish arch and four gems to find. Ask for hills and a lake, a campfire that crackles, a curvy vase on the table, then say "undo that"',
	license: 'CC0-1.0',
	author: 'theprototype',
	tags: ['ai', 'agent', 'claude', 'starter', 'game'],
	agentSteps: steps,
	objects: [],
	graphTidy: 'layout',
	view: { pos: [3, 6, 19.5], target: [-2, 0.5, 1] }
};
