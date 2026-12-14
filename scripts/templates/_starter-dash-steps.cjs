// 63 PG4 — the authoring steps of "Starter Dash" (starter-dash.cjs; the runner runs them through the
// app's agent tools). The game, built only from the Game Kit and the HUD (no module, no behaviour code; two kinds of node from the node library):
//   · an arena (a floor, four low walls) and five gold coins on posts of light;
//   · each coin is a sensor + a Pickup from the node library (2.0, TEMP-16: `std/pickup`; walking into the
//     coin takes it, taken = hidden); a Tally (`std/tally`) counts the five;
//   · Kit: Round runs the shell: a Start screen (menu), the score while playing, "You win!" + Restart
//     when the last coin is taken (the Tally's done pulse -> round win); Start and Play again put
//     every coin back (the Pickups' reset);
//   · the score is the Tally's count -> a HUD text ("Coins 3 / 5");
//   · Play is first-person walking (WASD / the touch stick; Space / the touch jump button).
/** @typedef {(name: string, args: any) => Promise<any>} Tool */

/** the uuids a create_objects result carries, in order @param {any} r */
function uuidsOf(r) {
	const list = r?.created || r?.objects || r?.results || [];
	return (Array.isArray(list) ? list : []).map((/** @type {any} */ o) => o?.uuid || o).filter((/** @type {any} */ u) => typeof u === 'string');
}
/** ids of the elements a create_hud result carries, by their text / label @param {any} r */
function hudIds(r) {
	/** @type {Record<string, string>} */
	const out = {};
	const walk = (/** @type {any} */ v) => {
		if (!v || typeof v !== 'object') return;
		if (Array.isArray(v)) return v.forEach(walk);
		if (typeof v.id === 'string' && (v.text || v.label || v.name)) out[String(v.text || v.label || v.name)] = v.id;
		Object.values(v).forEach(walk);
	};
	walk(r);
	return out;
}

const COINS = [
	[-6, 0.9, -6],
	[6, 0.9, -6],
	[0, 0.9, 0],
	[-6, 0.9, 6],
	[6, 0.9, 6]
];

module.exports = [
	/** @param {Tool} tool @param {any} ctx */
	async (tool, ctx) => {
		const arena = await tool('create_objects', {
			objects: [
				{ kind: 'primitive', primitive: 'Box', name: 'Floor', params: [18, 0.2, 18], position: [0, -0.1, 0], color: '#3f6f8f' },
				{ kind: 'primitive', primitive: 'Box', name: 'Wall north', params: [18, 1, 0.4], position: [0, 0.5, -9], color: '#24435a' },
				{ kind: 'primitive', primitive: 'Box', name: 'Wall south', params: [18, 1, 0.4], position: [0, 0.5, 9], color: '#24435a' },
				{ kind: 'primitive', primitive: 'Box', name: 'Wall east', params: [0.4, 1, 18], position: [9, 0.5, 0], color: '#24435a' },
				{ kind: 'primitive', primitive: 'Box', name: 'Wall west', params: [0.4, 1, 18], position: [-9, 0.5, 0], color: '#24435a' },
				{ kind: 'light', light: 'directional', name: 'Sun', position: [6, 10, 4] },
				{ kind: 'light', light: 'ambient', name: 'Fill' }
			]
		});
		ctx.arena = uuidsOf(arena);
		const coins = await tool('create_objects', {
			objects: COINS.map((p, i) => ({ kind: 'primitive', primitive: 'Cylinder', name: 'Coin ' + (i + 1), params: [0.45, 0.45, 0.12], position: p, rotation: [Math.PI / 2, 0, 0], color: '#f2c14e' }))
		});
		ctx.coins = uuidsOf(coins);
	},
	/** @param {Tool} tool @param {any} ctx */
	async (tool, ctx) => {
		await tool('set_physics', { updates: ctx.coins.map((/** @type {string} */ uuid) => ({ uuid, sensor: true })) });
		for (const uuid of ctx.coins) await tool('create_flow_nodes', { graph: uuid, text: 's = spin {speed: 1.5}' });
		await tool('place_spawn', { position: [0, 0, 7.5], facing: [0, 0.9, 0] });
		await tool('set_play_camera', { mode: 'first' });
	},
	/** @param {Tool} tool @param {any} ctx */
	async (tool, ctx) => {
		const hud = await tool('create_hud', {
			screens: [
				{
					name: 'Start',
					showWhile: 'menu',
					input: 'menu',
					active: true,
					elements: [
						{ kind: 'text', text: 'Starter Dash', anchor: 'center', y: -70, style: { size: 40, color: '#f8fafc' } },
						{ kind: 'text', text: 'Grab all five coins', anchor: 'center', y: -20, style: { size: 18, color: '#f8fafc' } },
						{ kind: 'button', text: 'Start', anchor: 'center', y: 40, w: 160, h: 44, style: { size: 18 } }
					]
				},
				{ name: 'Play', showWhile: 'playing', active: false, elements: [{ kind: 'text', text: 'Coins 0 / 5', anchor: 'top-left', x: 20, y: 20, style: { size: 22, color: '#f8fafc' } }] },
				{
					name: 'Won',
					showWhile: 'over',
					input: 'menu',
					active: false,
					elements: [
						{ kind: 'text', text: 'You win!', anchor: 'center', y: -40, style: { size: 40, color: '#f8fafc' } },
						{ kind: 'button', text: 'Play again', anchor: 'center', y: 30, w: 160, h: 44, style: { size: 18 } }
					]
				}
			]
		});
		ctx.hud = hudIds(hud);
		console.log('  hud ids: ' + JSON.stringify(ctx.hud));
	},
	/** @param {Tool} tool @param {any} ctx */
	async (tool, ctx) => {
		const start = ctx.hud['Start'];
		const again = ctx.hud['Play again'];
		const score = ctx.hud['Coins 0 / 5'];
		// A trigger answers for every Object Selector it can reach downstream, so the only selector wire of a
		// coin is its own touch -> its own selector; Visibility names its coin in `target`.
		/** @type {any[]} */ const nodes = [
			{ ref: 'b', type: 'hudbutton', data: { element: start } },
			{ ref: 'r', type: 'kit-round-start' },
			{ ref: 'a', type: 'hudbutton', data: { element: again } },
			{ ref: 'rr', type: 'kit-round-restart' },
			{ ref: 'coins', type: 'std/tally', data: { label: 'Coins taken' } },
			{ ref: 'w', type: 'kit-round-win', data: { reason: 'all coins' } },
			{ ref: 'h', type: 'hudtext', data: { element: score, format: 'Coins {v} / 5' } }
		];
		/** @type {any[]} */ const edges = [
			{ from: 'b', to: 'r' },
			{ from: 'a', to: 'rr' },
			{ from: 'coins', fromHandle: 'done', to: 'w' },
			{ from: 'coins', fromHandle: 'count', to: 'h', toHandle: 'value' }
		];
		ctx.coins.forEach((/** @type {string} */ uuid, /** @type {number} */ i) => {
			const n = i + 1;
			nodes.push(
				{ ref: 'sel' + n, type: 'objectselector', data: { selected: uuid } },
				{ ref: 'touch' + n, type: 'onenter', data: { who: 'player' } },
				{ ref: 'pick' + n, type: 'std/pickup', data: { label: 'Coin ' + n + ' taken' } },
				{ ref: 'show' + n, type: 'visibility', data: { on: true, target: uuid } }
			);
			edges.push(
				{ from: 'touch' + n, to: 'sel' + n },
				{ from: 'touch' + n, to: 'pick' + n, toHandle: 'take' },
				{ from: 'b', to: 'pick' + n, toHandle: 'reset' },
				{ from: 'a', to: 'pick' + n, toHandle: 'reset' },
				{ from: 'pick' + n, fromHandle: 'free', to: 'show' + n, toHandle: 'on' },
				{ from: 'pick' + n, fromHandle: 'taken', to: 'coins', toHandle: 'abcde'[i] }
			);
		});
		const made = await tool('create_flow_nodes', { graph: 'scene', nodes, edges });
		if (made?.error || made?.partial || made?.created?.length !== nodes.length || made?.edges !== edges.length)
			throw new Error('starter-dash: the scene graph was not made whole: ' + JSON.stringify({ error: made?.error, errors: made?.errors, n: made?.created?.length, edges: made?.edges }).slice(0, 600));
	}
];
