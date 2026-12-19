// gaps-race-kart (G2) — kit.race: the spec (api.kit.race AND the "Kit: Race" node group). See race.js.
/** @type {import('./spec.js').KitSpec} */
export default {
	piece: 'race',
	group: 'Kit: Race',
	calls: [
		{
			name: 'gate',
			kind: 'action',
			label: 'Race gate',
			doc: 'A gate of the race. Gates are passed in the order of their "order" numbers (1, 2, 3…); a gate reached out of order counts nothing. The gate with the highest order is the finish line: passing it ends a lap, and the last lap ends the race for that player. With "Pass on touch" on (the default) a player moving within "radius" metres of the gate passes it, no wiring needed; or wire an On Enter into it. The gate is the object wired into "gate", else the object whose graph holds the node. With "respawn" on, a passed gate becomes that player\'s respawn point (a fall, a Respawn node).',
			args: [
				{ key: 'gate', type: 'object' },
				{ key: 'order', type: 'number', default: 1, min: 1, max: 99, step: 1 },
				{ key: 'respawn', type: 'boolean', default: true, label: 'Respawn here' }
			],
			nodeArgs: [
				{ key: 'touch', type: 'boolean', default: true, label: 'Pass on touch' },
				{ key: 'radius', type: 'number', default: 3, min: 0.5, max: 30, step: 0.5 }
			],
			authority: true
		},
		{
			name: 'start',
			kind: 'action',
			label: 'Start race',
			doc: 'The race rules, and the shared start. Laps: how many times the gates are passed in order. "Finish wins": the first player to finish wins the kit round. Left unwired it only sets the rules, and each player\'s clock starts when they press Play. Wired (a button, On round start), it puts every player back to gate 1 and starts one shared clock.',
			args: [
				{ key: 'laps', type: 'number', default: 1, min: 1, max: 99, step: 1 },
				{ key: 'win', type: 'boolean', default: false, label: 'Finish wins' }
			],
			authority: true
		},
		{ name: 'time', kind: 'value', label: 'Race time', vtype: 'number', doc: "This player's race time in seconds: counts up from the start and stops when they finish. Wire it into a HUD Text with the format {t} for 1:05.32.", args: [] },
		{ name: 'lap', kind: 'value', label: 'Lap', vtype: 'number', doc: "The lap this player is on (1 = the first).", args: [] },
		{ name: 'laps', kind: 'value', label: 'Laps', vtype: 'number', doc: 'How many laps the race has.', args: [] },
		{ name: 'lapTime', kind: 'value', label: 'Last lap time', vtype: 'number', doc: "This player's last finished lap in seconds (0 before the first).", args: [] },
		{ name: 'bestLap', kind: 'value', label: 'Best lap time', vtype: 'number', doc: "This player's fastest lap of this race in seconds (0 before the first).", args: [] },
		{ name: 'best', kind: 'value', label: 'Best time', vtype: 'number', doc: 'The best finish time on this device in seconds (0 = none yet). Kept on the device between visits.', args: [] },
		{ name: 'nextGate', kind: 'value', label: 'Next gate', vtype: 'number', doc: "The order number of this player's next gate (0 once they finished).", args: [] },
		{ name: 'finished', kind: 'value', label: 'Finished?', vtype: 'boolean', doc: 'Has this player finished the race?', args: [] },
		{ name: 'place', kind: 'value', label: 'Place', vtype: 'number', doc: "This player's finishing place (1 = first; 0 while racing).", args: [] },
		{ name: 'started', kind: 'event', label: 'On race start', doc: 'Pulses when Start race starts the shared clock.', args: [] },
		{ name: 'gatePassed', kind: 'event', label: 'On gate passed', doc: 'Pulses when any player passes their next gate.', args: [] },
		{ name: 'lapDone', kind: 'event', label: 'On lap', doc: 'Pulses when any player finishes a lap.', args: [] },
		{ name: 'finish', kind: 'event', label: 'On finish', doc: 'Pulses when any player finishes the race.', args: [] },
		{ name: 'newBest', kind: 'event', local: true, label: 'On new best time', doc: 'Pulses on the device whose player just beat its best time: only for that player.', args: [] }
	]
};
