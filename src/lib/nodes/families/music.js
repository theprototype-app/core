// 2.0 N1 — the Music family: ONE definition per node type. A definition is its palette
// entry (label, defaults, params, inputs, note — exactly what nodeCatalog lists) plus the halves that
// used to live elsewhere: `sockets` (flowSockets OUTPUT / INPUT / OUTPUT_HANDLES), `card` (the
// Nodes.svelte component key) and `eval` (evalNodeBody's case; runtime helpers come in as `rt`).
// A LEAF: nothing here imports the runtime. Adding a node = one entry in this file.

import { SCALE_NAMES, CHORD_NAMES, ARP_ORDERS, SNAP_OPTIONS, CHORD_TONES, chordTone, arpNote, randomInKey, rateBeats } from '../../musicPatterns.js';

// NODE-01: `tick` is the effect apply that was applyAnimation's case, moved verbatim; it gets the same
// locals (`x`: object, base, resolved data, time, ctx) and the runtime helpers as `rt`.

/** the trigger stamp each Note Trigger node last fired on (nodeId -> stamp); seeded
 * from whatever stamp is standing when the node is first seen, so a late joiner does
 * not replay history (the soundRuntime firedAt rule) @type {Map<string, any>} */
const noteTriggerStamps = new Map();
/** sound-nodes-a: beat stamps a Note Trigger already handed to the audio clock AHEAD of the beat
 * (nodeId -> the last few), so the stamp arriving on the beat itself does not play it twice
 * @type {Map<string, number[]>} */
const noteTriggerAhead = new Map();
/** how far ahead a beat-driven note is handed to the audio clock, seconds (musicClock's HORIZON_MS,
 * plus a frame: the flow ticks per frame, the scheduler every 25 ms) */
const NOTE_LOOKAHEAD = 0.12;
/** sound-nodes-a: the pattern nodes' step: `every` beats per step on the shared transport, or a
 * wired `step` @param {any} input @param {any} d @param {number} time @param {any} rt */
const patternStep = (input, d, time, rt) => {
	const wired = input('step', undefined);
	if (typeof wired === 'number' && Number.isFinite(wired)) return Math.floor(wired);
	return Math.floor(rt.transportBeatAt(time) / rateBeats(d.rate ?? 'beat') + 1e-6);
};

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
			type: 'notetrigger', label: 'Note Trigger', defaults: { note: 60, velocity: 0.9, snap: 'off' }, inputs: ['trigger', 'note', 'velocity'],
			// sound-nodes-a: snap a pulse forward to the next grid point of the shared transport
			params: [{ key: 'snap', kind: 'select', label: 'snap to beat', options: SNAP_OPTIONS }],
			sockets: { out: 'effect', in: { trigger: 'event', note: 'number', velocity: 'number' } },
			flags: ['poseFree'],
			card: 'AnimationNode',
			// 23-B3: a note-on per PULSE, the Sound node's firedAt rule verbatim: an event input
			// carries a pulse LEVEL (0/1 for a window), so the edge is read off the trigger's
			// shared STAMP instead — one note per distinct stamp, on every peer, from the same
			// already-replicated log. Never re-broadcast. First sight seeds whatever stamp is
			// standing (possibly none), so a late joiner never replays history and a live first
			// pulse still fires. The note's time is the stamp itself, so peers agree on it.
			// sound-nodes-a: a beat source (On Beat, Euclidean Rhythm) wired into `trigger` is read
			// AHEAD: its next beat goes to the audio clock up to NOTE_LOOKAHEAD early with the beat's
			// exact time, so the note starts on the beat to the sample instead of a frame late. The
			// note and velocity inputs are read AT the note's moment, so an Arpeggio or a Random in
			// Key wired in gives the note of that beat, the same on every peer.
			tick(anim, { object, data, ctx }, rt) {
				const stamp = rt.triggerStampFor(anim.id, ctx);
				if (!noteTriggerStamps.has(anim.id)) {
					noteTriggerStamps.set(anim.id, stamp);
					return;
				}
				const ahead = noteTriggerAhead.get(anim.id) ?? [];
				/** @param {number} at */
				const play = (at) => {
					const note = rt.inputAt(anim.id, 'note', at, ctx);
					const velocity = rt.inputAt(anim.id, 'velocity', at, ctx);
					rt.audioDevicesRef?.noteDevice?.(
						object.uuid,
						{
							note: Number.isFinite(+(note ?? data.note)) ? +(note ?? data.note) : 60,
							velocity: typeof (velocity ?? data.velocity) === 'number' ? (velocity ?? data.velocity) : 0.9,
							at: rt.stampWall(at)
						},
						{ replicate: false }
					);
				};
				const next = rt.upcomingBeatStamp(anim.id, NOTE_LOOKAHEAD);
				if (typeof next === 'number' && !ahead.includes(next)) {
					ahead.push(next);
					if (ahead.length > 8) ahead.shift();
					noteTriggerAhead.set(anim.id, ahead);
					play(next);
				}
				if (typeof stamp === 'number' && noteTriggerStamps.get(anim.id) !== stamp) {
					noteTriggerStamps.set(anim.id, stamp);
					if (!ahead.includes(stamp)) play(rt.snapStamp(stamp, data.snap));
				}
			}
		},
		// ---- sound-nodes-a: beat and pattern nodes. Every one is a pure function of the shared
		// transport and its own data, so each peer computes the same pulses and notes, and nothing
		// new crosses the wire.
		// a pulse on the shared transport grid: every N beats or bars, shifted by an offset in beats
		{
			type: 'onbeat', label: 'On Beat', defaults: { every: 1, unit: 'beats', offset: 0, pulse: 0.1 },
			params: [
				{ key: 'every', kind: 'number', step: 0.25 },
				{ key: 'unit', kind: 'select', options: ['beats', 'bars'] },
				{ key: 'offset', kind: 'number', step: 0.25, label: 'offset (beats)' }
			],
			sockets: { out: 'event' },
			aliases: ['beat', 'metronome', 'clock', 'tempo', 'bar', 'beatpulse'],
			schedule: { beat: 'grid' }, // NODE-01 part D: a derived stamp off the shared transport grid (beatSourceMoment)
			card: 'AnimationNode',
			// a SCHEDULED node: its moment is the newest grid beat (flowRuntime beatSourceMoment)
			eval(node, { ctx, time, d }, rt) {
				return rt.pulseAt(rt.scheduledFireAt(node, null, ctx), time, rt.num(d.pulse ?? 0.1));
			}
		},
		// k hits spread as evenly as possible over n steps (Bjorklund), turned by a rotation
		{
			type: 'euclid', label: 'Euclidean Rhythm', defaults: { hits: 3, steps: 8, rotation: 0, rate: '1/16', pulse: 0.05 },
			params: [
				{ key: 'hits', kind: 'number', step: 1 },
				{ key: 'steps', kind: 'number', step: 1 },
				{ key: 'rotation', kind: 'number', step: 1 },
				{ key: 'rate', kind: 'select', label: 'step', options: ['1/16', '1/8', 'beat', '1/2', 'bar'] }
			],
			sockets: { out: 'event' },
			aliases: ['euclidean', 'bjorklund', 'rhythm', 'pattern', 'drumpattern'],
			schedule: { beat: 'euclid' }, // NODE-01 part D: a derived stamp off the shared transport grid (beatSourceMoment)
			card: 'AnimationNode',
			eval(node, { ctx, time, d }, rt) {
				return rt.pulseAt(rt.scheduledFireAt(node, null, ctx), time, rt.num(d.pulse ?? 0.05));
			}
		},
		// a MIDI note from a scale degree, or one tone of the chord built on that degree
		{
			type: 'scalenote', label: 'Scale Note', defaults: { root: 60, scale: 'major', degree: 0, octave: 0, tone: 'root' }, inputs: ['degree', 'octave'],
			params: [
				{ key: 'degree', kind: 'number', step: 1 },
				{ key: 'root', kind: 'number', step: 1, label: 'root (MIDI note)' },
				{ key: 'scale', kind: 'select', options: SCALE_NAMES },
				{ key: 'tone', kind: 'select', label: 'chord tone', options: Object.keys(CHORD_TONES) }
			],
			sockets: { out: 'number', in: { degree: 'number', octave: 'number' } },
			aliases: ['scale', 'chord', 'degree', 'scaledegree'],
			card: 'AnimationNode',
			eval(_node, { input, d }, rt) {
				return chordTone(rt.num(d.root ?? 60), d.scale, rt.num(input('degree', d.degree ?? 0)), d.tone, rt.num(input('octave', d.octave ?? 0)));
			}
		},
		// the notes of a chord in turn, one per step of the transport (or a wired step)
		{
			type: 'arpeggio', label: 'Arpeggio', defaults: { root: 60, chord: 'major', order: 'up', octaves: 1, rate: '1/8', seed: 1 }, inputs: ['step'],
			params: [
				{ key: 'root', kind: 'number', step: 1, label: 'root (MIDI note)' },
				{ key: 'chord', kind: 'select', options: CHORD_NAMES },
				{ key: 'order', kind: 'select', options: ARP_ORDERS },
				{ key: 'octaves', kind: 'number', step: 1 },
				{ key: 'rate', kind: 'select', label: 'step', options: ['1/16', '1/8', 'beat', '1/2', 'bar'] }
			],
			sockets: { out: 'number', in: { step: 'number' } },
			aliases: ['arp', 'arpeggiator', 'brokenchord'],
			card: 'AnimationNode',
			eval(_node, { input, d, time }, rt) {
				return arpNote(d, patternStep(input, d, time, rt));
			}
		},
		// a random note of the scale, from a SHARED seed: the same seed and step give the same note
		// on every peer (never a local random)
		{
			type: 'randomkey', label: 'Random in Key', defaults: { root: 60, scale: 'minorpentatonic', octaves: 1, seed: 1, rate: 'beat' }, inputs: ['step', 'seed'],
			params: [
				{ key: 'root', kind: 'number', step: 1, label: 'root (MIDI note)' },
				{ key: 'scale', kind: 'select', options: SCALE_NAMES },
				{ key: 'octaves', kind: 'number', step: 1 },
				{ key: 'seed', kind: 'number', step: 1 },
				{ key: 'rate', kind: 'select', label: 'step', options: ['1/16', '1/8', 'beat', '1/2', 'bar'] }
			],
			sockets: { out: 'number', in: { step: 'number', seed: 'number' } },
			aliases: ['randomnote', 'melody', 'generative', 'randommelody'],
			card: 'AnimationNode',
			eval(_node, { input, d, time }, rt) {
				const seed = rt.num(input('seed', d.seed ?? 1));
				return randomInKey({ ...d, seed }, patternStep(input, d, time, rt));
			}
		}
	]
};
