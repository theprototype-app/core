// 34 R2 — kit.pickups: the spec (api.kit.pickups AND the "Kit: Pickups" node group). See pickups.js.
/** @type {import('./spec.js').KitSpec} */
export default {
	piece: 'pickups',
	group: 'Kit: Pickups',
	calls: [
		{
			name: 'collect',
			kind: 'action',
			label: 'Collect pickup',
			doc: 'Takes a pickup ONCE for everybody: with "Collect on touch" on (the default) a player walking over the pickup takes it, no wiring needed; or wire an On Click / On Enter into it. The pickup is the object wired into "pickup", else the object whose graph holds the node. Its points go to the shared score and to the player who took it, and it comes back after "respawn" seconds (0 = never). A second take before it is back is refused. With "Hide when collected" on (the default for a new node) the pickup hides while it is taken and shows again when it comes back, for everybody.',
			args: [
				{ key: 'pickup', type: 'object' },
				{ key: 'score', type: 'number', default: 1, min: 0, max: 1000, step: 1 },
				{ key: 'respawn', type: 'number', default: 0, min: 0, max: 600, step: 1 }
			],
			// 78 F12: walking over the pickup takes it — no On Enter, no code (a node-only scene)
			// 2.0-n3b (G27): a taken pickup hides — ON for every new node (editor and agent), while a node saved
			// before this has no key and keeps showing (legacy false: no shipped scene changes)
			nodeArgs: [
				{ key: 'touch', type: 'boolean', default: true, label: 'Collect on touch' },
				{ key: 'hide', type: 'boolean', default: true, legacy: false, label: 'Hide when collected' },
				// gaps-logic-nodes: the pickup that ends the level; it pulses "On goal pickup taken", not "On pickup"
				{ key: 'goal', type: 'boolean', default: false, label: 'Goal pickup' }
			],
			authority: true
		},
		{ name: 'resetPickups', kind: 'action', label: 'Reset pickups', doc: 'Puts every pickup back (a new round does this by itself).', args: [], authority: true },
		{ name: 'available', kind: 'value', label: 'Pickup available?', vtype: 'boolean', doc: 'Is this pickup there to take (never taken, or back after its respawn)? Collect\'s "Hide when collected" already hides it; wire this into a Visibility node only for a different look (or on a Collect saved before that setting).', args: [{ key: 'pickup', type: 'object' }] },
		{ name: 'taken', kind: 'value', label: 'Pickups taken', vtype: 'number', doc: 'How many pickups are taken right now.', args: [] },
		{ name: 'left', kind: 'value', label: 'Pickups left', vtype: 'number', doc: 'How many registered pickups are still there to take.', args: [] },
		{ name: 'collected', kind: 'event', label: 'On pickup', doc: 'Pulses when any pickup is taken.', args: [] },
		{ name: 'respawned', kind: 'event', label: 'On pickup back', doc: 'Pulses when a taken pickup comes back.', args: [] },
		{ name: 'allCollected', kind: 'event', label: 'On all pickups taken', doc: 'Pulses when the last registered pickup is taken (a "collect them all" win). Goal pickups are not counted.', args: [] },
		{ name: 'goalCollected', kind: 'event', label: 'On goal pickup taken', doc: 'Pulses when a pickup marked "Goal pickup" is taken (the flag, the key, the exit). A goal pickup does not pulse "On pickup" and is not counted in "Pickups left" or "On all pickups taken", so it can share a scene with coins.', args: [] }
	]
};
