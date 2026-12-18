// Template def `motion-starter`: one file per template. Authored by scripts/author-templates.cjs; the def
// schema is the comment block at the top of that file; the table is ./index.cjs.
//
// AA5: the starter for animation. Five small stations on a floor, one idea each, every one made with the
// same calls a connected AI makes (`agentSteps`: create_objects, key_object, create_flow_nodes):
//   a ball that bounces (position keys, ease-in falling, ease-out rising), a sign that turns (linear
//   rotation, the curve as a straight line), a lamp that breathes (a light's intensity, pingpong), a cube
//   that fades (opacity, smooth) and a door that swings open when you click it (a once clip with an
//   overshoot ease, started by On Click and Play Animation); the other four start their clip with On Play start. Open the Animation window on any of them and
//   the Graph view shows its curve; right-click a value in the Inspector and pick Animate this to key it.
/** @typedef {(name: string, args: any) => Promise<any>} Tool */

/** the uuids a create_objects result carries, in order @param {any} r */
function uuidsOf(r) {
	const list = r?.created || r?.objects || r?.results || [];
	return (Array.isArray(list) ? list : []).map((/** @type {any} */ o) => o?.uuid || o).filter((/** @type {any} */ u) => typeof u === 'string');
}
/** create_objects, answering {name: uuid} @param {Tool} tool @param {any[]} objects */
async function make(tool, objects) {
	const ids = uuidsOf(await tool('create_objects', { objects }));
	if (ids.length !== objects.length) throw new Error('motion-starter: create_objects made ' + ids.length + ' of ' + objects.length);
	return Object.fromEntries(objects.map((o, i) => [o.name, ids[i]]));
}
/** @param {string} primitive @param {string} name @param {number[]} params @param {number[]} position @param {string} color @param {any} [more] */
const prim = (primitive, name, params, position, color, more = {}) => ({ kind: 'primitive', primitive, name, params, position, color, ...more });
/** a call that must succeed (an error answer stops the authoring run) @param {Tool} tool @param {string} name @param {any} args */
async function must(tool, name, args) {
	const r = await tool(name, args);
	const text = typeof r === 'string' ? r : JSON.stringify(r);
	if (/^\s*(error|\{"error")/i.test(text)) throw new Error('motion-starter: ' + name + ' failed: ' + text.slice(0, 300));
	return r;
}

const steps = [
	/** @param {Tool} tool @param {any} ctx */
	async (tool, ctx) => {
		const ids = await make(tool, [
			prim('Box', 'Floor', [16, 0.1, 10], [0, -0.05, 0], '#3b4250'),
			prim('Sphere', 'Bouncing ball', [0.35, 32, 16], [-4.5, 2.2, 0], '#e8553d'),
			prim('Cylinder', 'Ball spot', [0.5, 0.5, 0.02, 32], [-4.5, 0.01, 0], '#2a2f3a'),
			prim('Box', 'Turning sign', [1.4, 0.8, 0.08], [-2, 1.6, 0], '#f2c14e'),
			prim('Cylinder', 'Sign post', [0.05, 0.05, 1.2, 12], [-2, 0.6, 0], '#9aa3b2'),
			prim('Cylinder', 'Lamp base', [0.25, 0.3, 0.9, 24], [0.5, 0.45, 0], '#d8dde6'),
			prim('Sphere', 'Lamp shade', [0.3, 24, 12], [0.5, 1.15, 0], '#fff3d6', { emissive: '#ffd27a', emissiveIntensity: 1 }),
			prim('Box', 'Fading cube', [0.9, 0.9, 0.9], [2.8, 0.45, 0], '#5fb6e8'),
			prim('Box', 'Door frame', [1.6, 2.4, 0.2], [5.2, 1.2, -0.12], '#6b5a4a'),
			prim('Box', 'Door', [1.1, 2.0, 0.08], [5.2, 1.0, 0.0], '#a77b52'),
			{ kind: 'light', light: 'directional', name: 'Sun', position: [6, 10, 6], aim: [0, 0, 0], color: '#fff1d6', intensity: 2.5 }
		]);
		ctx.ids = ids;
		Object.assign(ids, await make(tool, [{ kind: 'light', light: 'point', name: 'Lamp light', position: [0, 0, 0], color: '#ffe2b0', intensity: 2, distance: 5, parentUuid: ids['Lamp shade'] }]));
	},
	/** the keys: every station is one key_object call @param {Tool} tool @param {any} ctx */
	async (tool, ctx) => {
		const ids = ctx.ids;
		// falls with ease-in (speeding up), rises with ease-out (slowing at the top)
		await must(tool, 'key_object', {
			object: ids['Bouncing ball'],
			clip: 'Bounce',
			loop: 'loop',
			keys: [
				{ t: 0, position: [-4.5, 2.2, 0], ease: 'ease-in' },
				{ t: 0.55, position: [-4.5, 0.35, 0], ease: 'ease-out' },
				{ t: 1.1, position: [-4.5, 2.2, 0] }
			]
		});
		// a straight line on the graph: the same speed all the way round
		await must(tool, 'key_object', {
			object: ids['Turning sign'],
			clip: 'Turn',
			loop: 'loop',
			keys: [
				{ t: 0, rotation: [0, 0, 0], ease: 'linear' },
				{ t: 4, rotation: [0, 360, 0] }
			]
		});
		await must(tool, 'key_object', {
			object: ids['Lamp shade'],
			clip: 'Breathe',
			loop: 'pingpong',
			keys: [
				{ t: 0, emissive: 0.2, ease: 'smooth' },
				{ t: 1.5, emissive: 2.5 }
			]
		});
		await must(tool, 'key_object', {
			object: ids['Fading cube'],
			clip: 'Fade',
			loop: 'pingpong',
			keys: [
				{ t: 0, opacity: 1, ease: 'smooth' },
				{ t: 1.2, opacity: 0.15 }
			]
		});
		// once, not started: the click starts it; overshoot swings past and settles back
		await must(tool, 'key_object', {
			object: ids['Door'],
			clip: 'Open',
			loop: 'once',
			play: false,
			keys: [
				{ t: 0, rotation: [0, 0, 0], ease: 'overshoot' },
				{ t: 0.9, rotation: [0, -95, 0] }
			]
		});
	},
	/** the logic: click the door (On Click -> Play Animation, toggle), the rest start with Play @param {Tool} tool @param {any} ctx */
	async (tool, ctx) => {
		await must(tool, 'create_flow_nodes', {
			graph: ctx.ids['Door'],
			text: 'click = onclick\nplay = playanim {clip: "Open", action: "toggle"}\nclick -> play.trigger'
		});
		// a saved clip waits to be played: each looping station starts its clip when Play starts
		for (const [name, clip] of [['Bouncing ball', 'Bounce'], ['Turning sign', 'Turn'], ['Lamp shade', 'Breathe'], ['Fading cube', 'Fade']]) {
			await must(tool, 'create_flow_nodes', {
				graph: ctx.ids[name],
				text: 'start = onplaystart\nplay = playanim {clip: "' + clip + '", action: "play"}\nstart -> play.trigger'
			});
		}
		const check = await tool('validate_scene', {});
		console.log('  validate_scene: ' + JSON.stringify(check).slice(0, 600));
	}
];

module.exports = {
	kind: 'template',
	seed: false,
	slug: 'motion-starter',
	title: 'Motion starter',
	description:
		'Five things that move, one idea each: a bouncing ball, a turning sign, a breathing lamp, a fading cube and a door that opens when you click it. Press Play to see them move, open the Animation window and pick Graph to see each curve, or right-click a value in the Inspector and pick Animate this.',
	author: 'theprototype',
	license: 'CC0-1.0',
	tags: ['animation', 'curves', 'keys', 'starter'],
	agentSteps: steps,
	objects: [],
	view: { pos: [0.5, 3.4, 9.5], target: [0.5, 1.0, 0] }
};
