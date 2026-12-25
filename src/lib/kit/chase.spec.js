// kit.chase: the spec (api.kit.chase AND the "Kit: Chase" node group). See chase.js.
/** @type {import('./spec.js').KitSpec} */
export default {
	piece: 'chase',
	group: 'Kit: Chase',
	calls: [
		{
			name: 'start',
			kind: 'action',
			label: 'Chase wall',
			doc: 'A wall that hunts the players along a path: a storm, smoke or an avalanche. Left unwired it starts behind them when the first player presses Play. Wired (a button, On round start), it starts again from there. Whom it catches goes back to their start or last race gate, and the wall falls back to give them room. "path" = a Path object from the start to the end of the course. Speeds in metres per second, distances in metres. "mercy" = how much it holds back right behind a player (0 = none). It has no look of its own: wire Wall place, Darkness, Loudness, Wall wind and Shaking into what you want to see and hear.',
			args: [{ key: 'path', type: 'object' }],
			nodeArgs: [
				{ key: 'kind', type: 'string', default: 'storm', options: ['storm', 'smoke', 'snow'] },
				{ key: 'speed', type: 'number', default: 30, min: 0.5, max: 120, step: 0.5 },
				{ key: 'start', type: 'number', default: 230, min: 0, max: 1000, step: 5, label: 'Starts behind' },
				{ key: 'near', type: 'number', default: 45, min: 1, max: 300, step: 1, label: 'Slower within' },
				{ key: 'far', type: 'number', default: 250, min: 5, max: 1500, step: 5, label: 'Felt from' },
				{ key: 'back', type: 'number', default: 190, min: 1, max: 1000, step: 5, label: 'Room after a catch' },
				{ key: 'wind', type: 'number', default: 14, min: 0, max: 60, step: 1 },
				{ key: 'mercy', type: 'number', default: 0, min: 0, max: 0.9, step: 0.05 },
				{ key: 'chase', type: 'string', default: 'last', options: ['last', 'first'], label: 'Hunts the' }
			],
			authority: true
		},
		{ name: 'stop', kind: 'action', label: 'Stop chase wall', doc: 'The wall is gone until Chase wall is triggered again.', args: [], authority: true },
		{ name: 'gap', kind: 'value', label: 'Wall distance', vtype: 'number', doc: 'How far the wall is behind this player, in metres along the path (0 = it is here, or there is none).', args: [] },
		{ name: 'chasing', kind: 'value', label: 'Wall chasing?', vtype: 'boolean', doc: 'Is a wall hunting this player now?', args: [] },
		{ name: 'dark', kind: 'value', label: 'Wall darkness', vtype: 'number', doc: 'How dark it is around this player, 0 to 1.', args: [] },
		{ name: 'sound', kind: 'value', label: 'Wall loudness', vtype: 'number', doc: 'How loud the wall is for this player, 0 to 1. You hear it before you see it.', args: [] },
		{ name: 'gust', kind: 'value', label: 'Wall wind', vtype: 'number', doc: 'The wind the wall pushes before it, in metres per second.', args: [] },
		{ name: 'bits', kind: 'value', label: 'Wall rain', vtype: 'number', doc: 'How much rain, ash or snow is around this player, 0 to 1.', args: [] },
		{ name: 'shake', kind: 'value', label: 'Wall shaking', vtype: 'number', doc: 'How much it shakes around this player, 0 to 1 (always 0 with Reduced motion).', args: [] },
		{ name: 'front', kind: 'value', label: 'Wall place', vtype: 'vector3', doc: 'Where the wall stands on the path: wire it into Move To (to) with amount 1, on the object that shows the wall.', args: [] },
		{ name: 'heading', kind: 'value', label: 'Wall heading', vtype: 'number', doc: 'Which way the wall goes, in degrees around the up axis.', args: [] },
		{ name: 'caught', kind: 'event', label: 'On caught', doc: 'Pulses when the wall takes any player.', args: [] }
	]
};
