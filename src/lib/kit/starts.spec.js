// roadmap 112 — kit.starts: the spec (api.kit.starts AND the "Kit: Starts" node group). See starts.js.
/** @type {import('./spec.js').KitSpec} */
export default {
	piece: 'starts',
	group: 'Kit: Starts',
	calls: [
		{
			name: 'setRule',
			kind: 'action',
			label: 'Set start rule',
			doc: 'How players are given a start: ring (around the scene start), slots (one start point each, in order), random (any start point) or team (the start points of your team). "scene" hands the choice back to the scene. Teams: how many teams the team rule deals (0 leaves it).',
			args: [
				{ key: 'rule', type: 'string', default: 'slots', options: ['scene', 'ring', 'slots', 'random', 'team'] },
				{ key: 'teams', type: 'number', default: 0, min: 0, max: 8, step: 1 }
			],
			authority: true
		},
		{
			name: 'setTeam',
			kind: 'action',
			label: 'Set team',
			doc: 'Puts a player on a team (1 to 8; 0 = back to the automatic deal). No player = whoever fired this (the player who walked in, pressed, collected).',
			args: [
				{ key: 'team', type: 'number', default: 1, min: 0, max: 8, step: 1 },
				{ key: 'player', type: 'string', default: '' }
			],
			authority: true
		},
		{
			name: 'setStart',
			kind: 'action',
			label: 'Set start',
			doc: 'Gives a player their own start: the name or id of an object (they start on it, facing its arrow). Empty = back to the rule. No player = whoever fired this. It is where they respawn; it does not move them now.',
			args: [
				{ key: 'point', type: 'string', default: '' },
				{ key: 'player', type: 'string', default: '' }
			],
			authority: true
		},
		{ name: 'respawn', kind: 'action', local: true, label: 'Respawn', doc: 'Puts THIS player back on their start now. Per player: mark the chain Per player so a press moves only whoever pressed it.', args: [] },
		{ name: 'team', kind: 'value', label: 'My team', vtype: 'number', doc: "This player's team (1 to 8) under the team rule, else 0.", args: [] },
		{ name: 'rule', kind: 'value', label: 'Start rule', vtype: 'string', doc: 'The start rule the kit sets, or "" when the scene decides.', args: [] },
		{ name: 'respawned', kind: 'event', local: true, label: 'On respawned', doc: 'Pulses on the player who was just put back on their start (a fall, a Respawn): only for that player.', args: [] }
	]
};
