// 2.0 N1 — the Music family: ONE definition per node type. A definition is its palette
// entry (label, defaults, params, inputs, note — exactly what nodeCatalog lists) plus the halves that
// used to live elsewhere: `sockets` (flowSockets OUTPUT / INPUT / OUTPUT_HANDLES), `card` (the
// Nodes.svelte component key) and `eval` (evalNodeBody's case; runtime helpers come in as `rt`).
// A LEAF: nothing here imports the runtime. Adding a node = one entry in this file.

// NODE-01: `tick` is the effect apply that was applyAnimation's case, moved verbatim; it gets the same
// locals (`x`: object, base, resolved data, time, ctx) and the runtime helpers as `rt`.

/** the trigger stamp each Note Trigger node last fired on (nodeId -> stamp); seeded
 * from whatever stamp is standing when the node is first seen, so a late joiner does
 * not replay history (the soundRuntime firedAt rule) @type {Map<string, any>} */
const noteTriggerStamps = new Map();

/** @type {import('../registry.js').NodeFamily} */
export default {
	group: 'Music',
	nodes: [
		// writes ONE param of the device this graph belongs to (or the object a Selector
		// names) — LOCAL per peer, the setcolor rule: the value already arrives through the
		// replicated graph, so it is never broadcast again
		// fix-batch-1: `value` is what the runtime writes (flowSockets types it) and had no
		// socket — found by the audit's undrawn-input guard, the docs-1 Q1 class
		{
			type: 'deviceparam', label: 'Device Param', defaults: { key: 'level', value: 0 }, inputs: ['value'], inputLabels: { value: 'value: wire an LFO, a slider' }, params: [{ key: 'key', kind: 'text', placeholder: 'param key (level, freq, ...)', maxLength: 40 }],
			// 23-B3: the music nodes (devicelevel / transportbeat are value nodes; their inputs
			// and output types come from the moduleNodeIO registry they register through)
			sockets: { out: 'effect', in: { value: 'number' } },
			// 23-B3 music: the spec-driven card, like the physics family above. A type in
			// nodeCatalog but NOT here falls through to UnknownNode — "this node comes from a
			// module that isn't installed" — which is what these four did from the palette.
			flags: ['poseFree'],
			card: 'AnimationNode',
			// 23-B3: write a device param from the graph. LOCAL per peer, the setcolor rule:
			// the value arrives through the replicated graph and the shared clock, so every
			// peer writes the same thing and nothing is sent. No history entry and no poke —
			// an LFO writes every frame, and a poke per frame would starve the debounced
			// reconciles behind objectsGroup.
			tick(_anim, { object, data }, rt) {
				const key = typeof data.key === 'string' ? data.key.trim() : '';
				const device = object.userData?.device;
				if (key && device?.kind && typeof data.value === 'number') {
					const devices = rt.audioDevicesRef;
					// clamp to the param's declared range: a +-1 LFO into a 0..1 cutoff must pin at the
					// rails, not hand the device a negative filter frequency
					const spec = devices?.deviceSpec?.(device.kind)?.params?.find((/** @type {any} */ p) => p?.key === key);
					let value = data.value;
					if (spec && Number.isFinite(spec.min)) value = Math.max(spec.min, value);
					if (spec && Number.isFinite(spec.max)) value = Math.min(spec.max, value);
					if (device.params?.[key] !== value) devices?.previewDeviceParams?.(object.uuid, { [key]: value }, { broadcast: false, poke: false });
				}
			}
		},
		// the device's live output level, 0..1 — feeds core nodes and the HUD
		{
			type: 'devicelevel', label: 'Device Level', defaults: {},
			sockets: { out: 'effect' },
			card: 'AnimationNode'
		},
		// the shared transport as a number: beat, bar, phase (0..1 of the loop), bpm, playing
		{
			type: 'transportbeat', label: 'Transport', defaults: { read: 'beat' }, params: [{ key: 'read', kind: 'select', options: ['beat', 'bar', 'phase', 'bpm', 'playing', 'loopBeats'] }],
			sockets: { out: 'effect' },
			card: 'AnimationNode'
		},
		// a note-on per trigger pulse: the pulse is already the replicated event, so every
		// peer synthesizes the note itself (once per pulse per peer)
		// fix-batch-1: it drew NO socket, so a note could not be triggered by hand (the audit guard)
		{
			type: 'notetrigger', label: 'Note Trigger', defaults: { note: 60, velocity: 0.9 }, inputs: ['trigger', 'note', 'velocity'],
			sockets: { out: 'effect', in: { trigger: 'event', note: 'number', velocity: 'number' } },
			flags: ['poseFree'],
			card: 'AnimationNode',
			// 23-B3: a note-on per PULSE, the Sound node's firedAt rule verbatim: an event input
			// carries a pulse LEVEL (0/1 for a window), so the edge is read off the trigger's
			// shared STAMP instead — one note per distinct stamp, on every peer, from the same
			// already-replicated log. Never re-broadcast. First sight seeds whatever stamp is
			// standing (possibly none), so a late joiner never replays history and a live first
			// pulse still fires. The note's time is the stamp itself, so peers agree on it.
			tick(anim, { object, data, ctx }, rt) {
				const stamp = rt.triggerStampFor(anim.id, ctx);
				if (!noteTriggerStamps.has(anim.id)) noteTriggerStamps.set(anim.id, stamp);
				else if (typeof stamp === 'number' && noteTriggerStamps.get(anim.id) !== stamp) {
					noteTriggerStamps.set(anim.id, stamp);
					rt.audioDevicesRef?.noteDevice?.(
						object.uuid,
						{
							note: Number.isFinite(+data.note) ? +data.note : 60,
							velocity: typeof data.velocity === 'number' ? data.velocity : 0.9,
							at: Math.floor(rt.sessionNow() / 86400000) * 86400000 + stamp * 1000
						},
						{ replicate: false }
					);
				}
			}
		}
	]
};
