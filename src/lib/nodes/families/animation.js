// 2.0 N1 — the Animation family: ONE definition per node type. A definition is its palette
// entry (label, defaults, params, inputs, note — exactly what nodeCatalog lists) plus the halves that
// used to live elsewhere: `sockets` (flowSockets OUTPUT / INPUT / OUTPUT_HANDLES), `card` (the
// Nodes.svelte component key) and `eval` (evalNodeBody's case; runtime helpers come in as `rt`).
// NODE-01: what a motion effect DOES lives here too (`tick`: applyAnimation's per-object case); the
// runtime's helpers come in as `rt`. The animation-player nodes (Play Animation, Set Expression, Blend by
// Speed, Set Animation Parameter, Attach to Socket) hand their live pairs over through `tickPairs`.
// A LEAF: nothing here imports the runtime. Adding a node = one entry in this file.
import { GAME_SOUNDS as GAME_SOUND_NAMES } from '../../gameSfx';
import { EASINGS, PIVOTS } from '../../motion/tweenCore.js';
import { TWEEN_LABELS } from '../catalogShared.js';
import * as shared from '../evalShared.js';

/**
 * 85 N1: Move To / Rotate To / Scale To share one tick (motion/tweenNodes.js does the type's maths)
 * @type {import('../registry.js').NodeTick}
 */
function tweenTick(anim, { object, base, data, time, ctx }, rt) {
	const key = anim.id + '|' + object.uuid;
	const s = rt.tweenStamps(anim, ctx);
	const read = rt.tweenPosition(key, data, time, s);
	rt.noteTweenRead(key, read);
	rt.applyTween(anim.type, object, base, data, read.pos, { root: rt.sceneObjects });
}

/** Mist Bank and Light Beam: air/airLook.js draws what was noted this frame @type {import('../registry.js').NodeTick} */
function airTick(anim, { object, data }, rt) {
	rt.noteAir(anim.type === 'mistbank' ? 'mist' : 'beam', anim.id + '|' + object.uuid, object, data);
}

/** @type {import('../registry.js').NodeFamily} */
export default {
	group: 'Animation',
	nodes: [
		// 78 F2: a swing / wobble / pop from hover stamps — every peer computes the same pose
		{
			type: 'hoveranimate',
			label: 'Hover Animate',
			defaults: { style: 'swing', mode: 'energy', amount: 20, axis: 'z', freq: 1.2, damping: 1.2, seconds: 0.25, sound: 'none', soundName: 'ring' },
			inputs: ['trigger'],
			inputLabels: { trigger: 'trigger - an On Hover (or any event)' },
			params: [
				{ key: 'style', kind: 'select', options: ['swing', 'wobble', 'pop'] },
				{ key: 'mode', kind: 'select', options: ['energy', 'once', 'restart', 'while', 'stop', 'inout'] },
				{ key: 'amount', kind: 'range', min: 0, max: 90, step: 1, label: 'amount (degrees, % for pop)' },
				{ key: 'axis', kind: 'select', options: ['z', 'x', 'y'] },
				{ key: 'freq', kind: 'range', min: 0.2, max: 6, step: 0.1, label: 'swings per second' },
				{ key: 'damping', kind: 'range', min: 0, max: 6, step: 0.1 },
				{ key: 'seconds', kind: 'range', min: 0.05, max: 2, step: 0.05, label: 'in-out seconds' },
				{ key: 'sound', kind: 'select', options: ['none', 'start', 'extremes'] },
				{ key: 'soundName', kind: 'select', options: [...GAME_SOUND_NAMES] }
			],
			sockets: { out: 'effect', in: { trigger: 'event' } },
			// 78 F2
			tick(anim, { object, base, data, time, ctx }, rt) {
				rt.applyHoverAnimate(object, base, anim, data, time, ctx);
			},
			card: 'AnimationNode'
		},
		// 78 F3 / F8: a door, a lid, a drawer — between captured poses, state saved in the node
		{
			type: 'toggleanim',
			label: 'Toggle Animation',
			defaults: { duration: 0.6, ease: 'smooth', interrupt: 'reverse', autoClose: 0, pose: '', openSound: 'none', closeSound: 'none', poses: [] },
			inputs: ['trigger', 'open', 'close', 'goto', 'pose', 'enabled'],
			params: [
				{ key: 'duration', kind: 'range', min: 0, max: 5, step: 0.05 },
				{ key: 'ease', kind: 'select', options: ['smooth', 'linear'] },
				{ key: 'interrupt', kind: 'select', options: ['reverse', 'finish'] },
				{ key: 'autoClose', kind: 'range', min: 0, max: 60, step: 0.5 },
				{ key: 'pose', kind: 'text', placeholder: 'pose for "go to" (name or number)', maxLength: 40 },
				{ key: 'openSound', kind: 'select', options: ['none', ...GAME_SOUND_NAMES] },
				{ key: 'closeSound', kind: 'select', options: ['none', ...GAME_SOUND_NAMES] }
			],
			// 110-arrange (row 13d): the field the editor captures, said for an agent that writes it
			dataDocs: {
				poses:
					'[{name, p: [x, y, z], r: [x, y, z]}, ...] in order, closed first: p the object\'s own (local) position in metres, r its rotation in RADIANS (optional s: scale); two or more replace the default. Empty = closed is where it stands and open is a quarter turn about Y, which swings a lid sideways like a door: give poses (a lid: r turned about X) or use rotateto {axis: "x", pivot: "back"}.'
			},
			// 78 F3: the door's state beside its effect output
			sockets: { out: 'effect', in: { trigger: 'event', open: 'event', close: 'event', goto: 'event', pose: 'any', enabled: 'boolean' }, outHandles: { isOpen: 'boolean', moving: 'boolean', pose: 'number', opened: 'event', closed: 'event' } },
			// 78 F3 / F8
			tick(anim, { object, base, data, time, ctx }, rt) {
				rt.applyToggleAnim(object, base, anim, data, time, ctx);
			},
			card: 'ToggleAnimNode',
			eval(node, { ctx, time }, rt) {
				// 78 F3: the door's state (computed where it is posed, read here a frame later)
				const door = rt.doors.get(node.id);
				const pulse = (/** @type {string} */ name) => {
					const trig = ctx && ctx.triggers ? ctx.triggers[node.id + '#' + name] : null;
					const dt = trig ? time - trig.lastT : Infinity;
					return dt >= 0 && dt < 0.3 ? 1 : 0;
				};
				const isOpen = !!door && door.st.to !== 0;
				return { __handles: { isOpen, moving: !!door?.moving, pose: door ? door.st.to : 0, opened: pulse('opened'), closed: pulse('closed') }, __default: isOpen };
			}
		},
		{
			type: 'shake',
			label: 'Shake',
			defaults: { intensity: 0.2, speed: 10 },
			params: [
				{ key: 'intensity', kind: 'range', min: 0, max: 1, step: 0.01 },
				{ key: 'speed', kind: 'range', min: 1, max: 30, step: 1 }
			],
			sockets: { out: 'effect' },
			aliases: ['wobble'],
			tick(anim, { object, data, time }) {
				const intensity = data.intensity ?? 0.2;
				const speed = data.speed ?? 10;
				// deterministic jitter from overlapping sine waves
				object.position.x += Math.sin(time * speed * 7.1) * intensity * 0.3;
				object.position.y += Math.sin(time * speed * 8.9 + 1.3) * intensity * 0.3;
				object.position.z += Math.sin(time * speed * 6.3 + 2.7) * intensity * 0.3;
			},
			card: 'AnimationNode'
		},
		{
			type: 'spin',
			label: 'Spin',
			defaults: { axis: 'y', speed: 1 },
			params: [
				{ key: 'axis', kind: 'select', options: ['x', 'y', 'z'] },
				{ key: 'speed', kind: 'range', min: -5, max: 5, step: 0.1 }
			],
			sockets: { out: 'effect' },
			aliases: ['rotate', 'rotation', 'rotator'],
			flags: ['directTarget'],
			tick(anim, { object, base, data, time }, rt) {
				const axis = data.axis ?? 'y';
				const speed = data.speed ?? 1;
				// 17-D: spin turns about the object's ORIGIN when it carries one, so a hinged door swings on its
				// hinge and a wheel turns on its axle. Still a pure function of (base pose, time).
				if (rt.originOffsetOf(object)) {
					const pivot = rt.originPivotOf(object, base);
					const angle = rt.spinAngle(time, speed);
					object.rotation[axis] += angle;
					object.position.fromArray(rt.spinPositionAbout(base.pos, pivot, axis, angle));
					return;
				}
				object.rotation[axis] += rt.spinAngle(time, speed);
			},
			card: 'AnimationNode'
		},
		// gaps-logic-nodes: the product-shot spin, said in seconds per turn (a rotor underneath: local axis,
		// the object's origin as the pivot, an ease-in from rest)
		{
			type: 'turntable',
			label: 'Turntable',
			defaults: { seconds: 8, reverse: false, ease: 1, axis: 'y', on: true },
			inputs: ['on'],
			inputLabels: { on: 'on: wire a boolean (off rests at its pose)' },
			params: [
				{ key: 'seconds', kind: 'range', min: 0.5, max: 120, step: 0.5, doc: 'seconds for one full turn' },
				{ key: 'reverse', kind: 'toggle', doc: 'turn the other way' },
				{ key: 'ease', kind: 'range', min: 0, max: 10, step: 0.1, doc: 'seconds to reach full speed from rest' },
				{ key: 'axis', kind: 'select', options: ['x', 'y', 'z'] }
			],
			sockets: { out: 'effect', in: { on: 'boolean' } },
			aliases: ['orbitdemo', 'showcase', 'productspin', 'carousel'],
			flags: ['poseFree'], // the rotor's rule: on a dynamic body in a run it drives, it does not pose
			tick(anim, { object, base, data, time }, rt) {
				// gaps-logic-nodes: a turntable is a rotor in seconds per turn
				rt.rotorTick(object, base, rt.turntableAsRotor(data), time, anim.id + '|' + object.uuid);
			},
			card: 'AnimationNode'
		},
		// 36-fb F25: a real axle — a LOCAL axis (a tilted wheel turns about its own hub), the
		// object's origin as the pivot, rpm with a spin-up, and on a DYNAMIC body during a run a
		// torque-limited motor instead (sim/motionNodes.js)
		{
			type: 'rotor',
			label: 'Rotate / Motor',
			defaults: { axis: 'x', rpm: 10, torque: 50, spinUp: 1, on: true },
			inputs: ['on'],
			inputLabels: { on: 'on: wire a boolean (off rests at its pose)' },
			params: [
				{ key: 'axis', kind: 'select', options: ['x', 'y', 'z'] },
				{ key: 'rpm', kind: 'range', min: -120, max: 120, step: 1 },
				{ key: 'torque', kind: 'range', min: 0, max: 2000, step: 5 },
				{ key: 'spinUp', kind: 'range', min: 0, max: 10, step: 0.1 }
			],
			// 36-fb F25
			sockets: { out: 'effect', in: { on: 'boolean' } },
			// 36-fb F25
			flags: ['poseFree'],
			tick(anim, { object, base, data, time }, rt) {
				// 36-fb F25: the water machinery (sim/motionNodes.js, a leaf)
				rt.rotorTick(object, base, data, time, anim.id + '|' + object.uuid);
			},
			card: 'AnimationNode'
		},
		// 36-fb F24: ride a Flow path (the nearest one when nothing is wired)
		{
			type: 'flowfloat',
			label: 'Float Along Flow',
			defaults: { speed: 1, bob: 0.03, align: true },
			inputs: ['path'],
			inputLabels: { path: 'path: a Flow path (else the nearest)' },
			params: [
				{ key: 'speed', kind: 'range', min: 0, max: 5, step: 0.05 },
				{ key: 'bob', kind: 'range', min: 0, max: 0.3, step: 0.01 },
				{ key: 'align', kind: 'toggle' }
			],
			// 36-fb F24
			sockets: { out: 'effect', in: { path: 'object' } },
			// 36-fb F24
			tick(anim, { object, base, data, time }, rt) {
				rt.applyFlowFloat(object, base, data, time, { root: rt.sceneObjects, key: anim.id + '|' + object.uuid });
			},
			card: 'AnimationNode'
		},
		{
			type: 'bounce',
			label: 'Bounce',
			defaults: { amplitude: 0.5, speed: 2 },
			params: [
				{ key: 'amplitude', kind: 'range', min: 0, max: 3, step: 0.05 },
				{ key: 'speed', kind: 'range', min: 0, max: 10, step: 0.1 }
			],
			sockets: { out: 'effect' },
			aliases: ['jump', 'hop'],
			tick(anim, { object, data, time }) {
				const amplitude = data.amplitude ?? 0.5;
				const speed = data.speed ?? 2;
				object.position.y += Math.abs(Math.sin(time * speed)) * amplitude;
			},
			card: 'AnimationNode'
		},
		{
			type: 'orbit',
			label: 'Orbit',
			defaults: { radius: 1, speed: 1 },
			params: [
				{ key: 'radius', kind: 'range', min: 0, max: 5, step: 0.05 },
				{ key: 'speed', kind: 'range', min: -5, max: 5, step: 0.1 }
			],
			sockets: { out: 'effect' },
			tick(anim, { object, base, data, time }, rt) {
				const radius = data.radius ?? 1;
				const speed = data.speed ?? 1;
				// 17-D: with an origin the orbit circle is centred ON the origin instead of the base pose
				if (rt.originOffsetOf(object)) {
					const pivot = rt.originPivotOf(object, base);
					object.position.set(pivot.x + Math.cos(time * speed) * radius, object.position.y, pivot.z + Math.sin(time * speed) * radius);
					return;
				}
				object.position.x += Math.cos(time * speed) * radius;
				object.position.z += Math.sin(time * speed) * radius;
			},
			card: 'AnimationNode'
		},
		// 85 N1: a swing / sway / bob — a sine on rotation, position or scale from the shared clock,
		// about a PIVOT face (a sign on its hook, a door on its hinge). A wired trigger starts a
		// swing that dies away with damping (a struck bell). motion/tweenNodes.js
		{
			type: 'oscillate',
			label: 'Oscillate / Swing',
			defaults: { property: 'rotation', axis: 'z', amplitude: 20, period: 2, phase: 0, damping: 0, wave: 'sine', pivot: 'top' },
			inputs: ['trigger'],
			inputLabels: { trigger: 'trigger: start a swing that dies away (optional)' },
			params: [
				{ key: 'property', kind: 'select', options: ['rotation', 'position', 'scale'] },
				{ key: 'axis', kind: 'select', options: ['x', 'y', 'z', 'all'] },
				{ key: 'amplitude', kind: 'range', min: -180, max: 180, step: 0.01, doc: 'degrees (rotation), metres (position) or a fraction (scale)' },
				{ key: 'period', kind: 'range', min: 0.1, max: 20, step: 0.05, doc: 'seconds per full swing' },
				{ key: 'phase', kind: 'range', min: 0, max: 1, step: 0.01 },
				{ key: 'damping', kind: 'range', min: 0, max: 5, step: 0.05, doc: 'how fast a triggered swing dies away' },
				{ key: 'wave', kind: 'select', options: ['sine', 'triangle', 'bob'] },
				{ key: 'pivot', kind: 'select', options: PIVOTS }
			],
			// 85 N1/N2/N4: the swing's trigger; the tweens' go / back / toggle events, held boolean,
			// hand-driven amount and goal (a point, or an object off a selector); the light switch
			sockets: { out: 'effect', in: { trigger: 'event', amplitude: 'number', period: 'number', phase: 'number', damping: 'number' } },
			// 85 N1
			aliases: ['swing', 'sway', 'pendulum', 'oscillator'],
			flags: ['directTarget'],
			tick(anim, { object, data, time, ctx }, rt) {
				const start = rt.effectStamp(rt.triggerStampFor(anim.id, ctx));
				const armed = rt.edgesInto(rt.edges, anim.id).some((/** @type {any} */ e) => e.targetHandle === 'trigger');
				rt.applyOscillate(object, data, time, { start, armed });
			},
			card: 'AnimationNode'
		},
		// 85 N2: the TWEENS — go to a goal over a duration with easing, and back. Every peer computes
		// the pose from the same replicated trigger stamps (trigger = go, back = return, toggle =
		// alternate, open = a boolean held true / false). motion/tweenNodes.js
		{
			type: 'moveto',
			label: 'Move To',
			defaults: { x: 0, y: 1, z: 0, space: 'offset', duration: 1, easing: 'smooth', repeat: 'none' },
			inputs: ['trigger', 'back', 'toggle', 'open', 'amount', 'to'],
			inputLabels: TWEEN_LABELS,
			params: [
				{ key: 'x', kind: 'range', min: -20, max: 20, step: 0.05 },
				{ key: 'y', kind: 'range', min: -20, max: 20, step: 0.05 },
				{ key: 'z', kind: 'range', min: -20, max: 20, step: 0.05 },
				{ key: 'space', kind: 'select', options: ['offset', 'world'] },
				{ key: 'duration', kind: 'range', min: 0.05, max: 10, step: 0.05 },
				{ key: 'easing', kind: 'select', options: EASINGS },
				{ key: 'repeat', kind: 'select', options: ['none', 'pingpong', 'loop'] }
			],
			sockets: { out: 'effect', in: { trigger: 'event', back: 'event', toggle: 'event', open: 'boolean', amount: 'number', to: 'vector3', x: 'number', y: 'number', z: 'number', duration: 'number' } },
			// 85 N2
			aliases: ['tween'],
			flags: ['directTarget', 'tween', 'toggleTween'],
			tick: tweenTick,
			card: 'AnimationNode'
		},
		{
			type: 'rotateto',
			label: 'Rotate To',
			defaults: { axis: 'y', angle: 90, pivot: 'origin', duration: 1, easing: 'smooth', repeat: 'none' },
			inputs: ['trigger', 'back', 'toggle', 'open', 'amount', 'to'],
			inputLabels: { ...TWEEN_LABELS, to: 'to: match this object\'s rotation (optional)' },
			params: [
				{ key: 'axis', kind: 'select', options: ['x', 'y', 'z'] },
				{ key: 'angle', kind: 'range', min: -360, max: 360, step: 1, doc: 'degrees from the rest pose' },
				{ key: 'pivot', kind: 'select', options: PIVOTS },
				{ key: 'duration', kind: 'range', min: 0.05, max: 10, step: 0.05 },
				{ key: 'easing', kind: 'select', options: EASINGS },
				{ key: 'repeat', kind: 'select', options: ['none', 'pingpong', 'loop'] }
			],
			sockets: { out: 'effect', in: { trigger: 'event', back: 'event', toggle: 'event', open: 'boolean', amount: 'number', to: 'object', angle: 'number', duration: 'number' } },
			aliases: ['opendoor', 'door', 'turnto'],
			flags: ['directTarget', 'tween', 'toggleTween'],
			tick: tweenTick,
			card: 'AnimationNode'
		},
		{
			type: 'scaleto',
			label: 'Scale To',
			defaults: { factor: 2, axis: 'all', pivot: 'origin', duration: 1, easing: 'smooth', repeat: 'none' },
			inputs: ['trigger', 'back', 'toggle', 'open', 'amount', 'to'],
			inputLabels: { ...TWEEN_LABELS, to: 'to: match this object\'s size (optional)' },
			params: [
				{ key: 'factor', kind: 'range', min: 0, max: 10, step: 0.05, doc: 'times the rest size' },
				{ key: 'axis', kind: 'select', options: ['all', 'x', 'y', 'z'] },
				{ key: 'pivot', kind: 'select', options: PIVOTS },
				{ key: 'duration', kind: 'range', min: 0.05, max: 10, step: 0.05 },
				{ key: 'easing', kind: 'select', options: EASINGS },
				{ key: 'repeat', kind: 'select', options: ['none', 'pingpong', 'loop'] }
			],
			sockets: { out: 'effect', in: { trigger: 'event', back: 'event', toggle: 'event', open: 'boolean', amount: 'number', to: 'object', factor: 'number', duration: 'number' } },
			aliases: ['grow'],
			flags: ['directTarget', 'tween', 'toggleTween'],
			tick: tweenTick,
			card: 'AnimationNode'
		},
		{
			// 78 F4: walks a PATH OBJECT (`path`, picked on the card or wired) on its schedule —
			// waits, speeds, gaps, events, loop modes all live on the Path. `trigger` starts a
			// once-walk; `offset` (s) spreads several guards on one path. Clicked waypoints
			// (`points`) are the legacy walk, and the card offers Convert
			type: 'pathpatrol',
			label: 'Path patrol',
			defaults: { points: [], speed: 1, mode: 'loop', path: '', offset: 0, face: true },
			inputs: ['path', 'trigger'],
			inputLabels: { path: 'path: a Path object', trigger: 'trigger: starts a Once walk' },
			// 78 F4: the Path object it walks
			sockets: { out: 'effect', in: { path: 'object' } },
			aliases: ['patrol', 'path', 'waypoints', 'walk', 'move'],
			tick(anim, { object, data, time, ctx }, rt) {
				// fix-batch-2: the node whose waypoints are being placed holds still at its base pose, so the
				// object stays where you can click it
				if (anim.id === rt.capturingPathNode) return;
				// 78 F4: on a Path object (`path` = its uuid, picked on the card or wired), the walk is the Path's
				// schedule (waits, speeds, gaps, events); clicked waypoints are the legacy walk
				const onPath = typeof data.path === 'string' && data.path && data.path !== '-None-';
				if (!onPath) rt.applyPathPatrol(object, data, time);
				else if (!rt.pathPreviewHeld(rt.sceneObjects, data.path, rt.get(rt.isLocked) === true)) {
					// the walk's start in the EFFECT clock: a wired trigger's stamp, else the round's start
					const shift = rt.pauseOffset;
					const stamp = rt.triggerStampFor(anim.id, ctx);
					const rc = rt.synced ? rt.roundCutoff() : null;
					const roundStart = rc !== null && rc !== Infinity ? rt.toSyncedStamp(rc) : null;
					const start = typeof stamp === 'number' ? stamp - shift : roundStart !== null ? roundStart - shift : null;
					rt.applyPatrolOnPath(object, data, time, {
						root: rt.sceneObjects,
						key: anim.id + '|' + object.uuid,
						nodeId: anim.id,
						start,
						onEvent: (/** @type {string} */ pathUuid, /** @type {string} */ name, /** @type {number} */ at) => rt.firePathEvent(pathUuid, name, at + shift)
					});
				}
			},
			card: 'PathPatrolNode'
		},
		{
			// 78 F4: a walker on a Path arrived at a point carrying an EVENT (named on the point).
			// Blank path / event = any. Fired LOCALLY on every peer at the SAME shared moment
			// (each walks the same schedule), the onseqevent reasoning
			type: 'onpathevent',
			label: 'On Path Event',
			defaults: { path: '', event: '', pulse: 0.3 },
			// 78 F4: a walker on a Path arrived at a point with an event
			sockets: { out: 'event' },
			// 78 F4: On Path Event
			card: 'PathEventNode',
			// no pulled value: consumers read this node's trigger log (a stamp-edge source)
			eval: null
		},
		// 40 F15: GENERAL-PURPOSE motion (motion/motionNodes.js). Movers first (Follow Path,
		// Wander are pure functions of the shared clock), then the followers that read the
		// motion they produce (Orient to Velocity turns, Body Wave bends) — flowRuntime
		// applies them in that order whatever order the graph lists them in.
		{
			type: 'followpath',
			label: 'Follow Path',
			defaults: {
				points: [],
				speed: 0.5,
				mode: 'loop',
				closed: true,
				smooth: true,
				offset: 0,
				align: true,
				pitch: true,
				bank: 0.5,
				maxBank: 30,
				forward: '+z'
			},
			inputs: ['path'],
			inputLabels: { path: 'path: a Spline or Flow path' },
			params: [
				{ key: 'speed', kind: 'range', min: -5, max: 5, step: 0.05 },
				{ key: 'offset', kind: 'range', min: 0, max: 1, step: 0.01 },
				{ key: 'mode', kind: 'select', options: ['loop', 'pingpong', 'once'] },
				{ key: 'align', kind: 'toggle' },
				{ key: 'pitch', kind: 'toggle' },
				{ key: 'bank', kind: 'range', min: 0, max: 1, step: 0.05 },
				{ key: 'maxBank', kind: 'range', min: 0, max: 80, step: 1 },
				{ key: 'forward', kind: 'select', options: ['+z', '-z', '+x', '-x'] }
			],
			// 40 F15
			sockets: { out: 'effect', in: { path: 'object' } },
			// 40 F15
			tick(anim, { object, base, data, time }, rt) {
				// 40 F15: the general-purpose motion nodes (motion/motionNodes.js, a leaf)
				rt.applyFollowPath(object, base, data, time, { root: rt.sceneObjects, key: anim.id + '|' + object.uuid });
			},
			card: 'AnimationNode'
		},
		{
			type: 'wander',
			label: 'Wander',
			// 54i r: a new Wander walks on the ground (ground: true holds its placed height); switch it
			// off for a fish or a bird, which drift in 3-D within ry
			defaults: { speed: 0.3, seed: 0, margin: 0.2, rx: 1, ry: 0.3, rz: 1, ground: true },
			inputs: ['area'],
			inputLabels: { area: 'area: stay inside this object' },
			params: [
				{ key: 'speed', kind: 'range', min: 0, max: 3, step: 0.05 },
				{ key: 'seed', kind: 'range', min: 0, max: 999, step: 1 },
				{ key: 'margin', kind: 'range', min: 0, max: 2, step: 0.05 },
				{ key: 'rx', kind: 'range', min: 0, max: 10, step: 0.1 },
				{ key: 'ry', kind: 'range', min: 0, max: 10, step: 0.1 },
				{ key: 'rz', kind: 'range', min: 0, max: 10, step: 0.1 },
				{ key: 'ground', kind: 'toggle' }
			],
			// 40 F15
			sockets: { out: 'effect', in: { area: 'object' } },
			tick(anim, { object, base, data, time }, rt) {
				rt.applyWander(object, base, data, time, { root: rt.sceneObjects });
			},
			card: 'AnimationNode'
		},
		// 85 N3: AMBIENT ANIMALS — Wander with rests, facing where it goes, looking at the nearest
		// player while resting, optionally shying away; an animated model plays its idle / walk /
		// run clips (57's Blend by Speed). motion/ambientNodes.js
		{
			type: 'ambientanimal',
			label: 'Ambient Animal',
			defaults: { speed: 0.3, seed: 0, rx: 3, ry: 0.3, rz: 3, margin: 0.2, ground: true, rest: 0.35, restTime: 3, lookRadius: 4, fleeRadius: 0, fleeDistance: 2, turnSpeed: 4, forward: '+z', clips: true },
			inputs: ['area'],
			inputLabels: { area: 'area: stay inside this object (a pen, a tank)' },
			params: [
				{ key: 'speed', kind: 'range', min: 0, max: 3, step: 0.05 },
				{ key: 'rest', kind: 'range', min: 0, max: 0.9, step: 0.05, doc: 'the share of time it stands still (0 = never)' },
				{ key: 'restTime', kind: 'range', min: 0.5, max: 30, step: 0.5, doc: 'seconds per rest' },
				{ key: 'lookRadius', kind: 'range', min: 0, max: 20, step: 0.5, doc: 'looks at a player this close while resting (0 = never)' },
				{ key: 'fleeRadius', kind: 'range', min: 0, max: 20, step: 0.5, doc: 'shies away from a player this close (0 = tame)' },
				{ key: 'fleeDistance', kind: 'range', min: 0, max: 10, step: 0.1 },
				{ key: 'rx', kind: 'range', min: 0, max: 30, step: 0.1 },
				{ key: 'ry', kind: 'range', min: 0, max: 10, step: 0.1 },
				{ key: 'rz', kind: 'range', min: 0, max: 30, step: 0.1 },
				{ key: 'seed', kind: 'range', min: 0, max: 999, step: 1 },
				{ key: 'turnSpeed', kind: 'range', min: 0.5, max: 30, step: 0.5 },
				{ key: 'forward', kind: 'select', options: ['+z', '-z', '+x', '-x'] },
				{ key: 'ground', kind: 'toggle', label: 'walks on the ground (off: fish, birds)' },
				{ key: 'clips', kind: 'toggle', label: 'play idle / walk / run clips' }
			],
			// 85 N3
			sockets: { out: 'effect', in: { area: 'object', speed: 'number' } },
			// 85 N3
			aliases: ['animal', 'ambient', 'critter', 'pet', 'graze', 'cat', 'dog', 'fish', 'bird', 'deer'],
			flags: ['directTarget'],
			tick(anim, { object, base, data, time }, rt) {
				rt.applyAmbientAnimal(object, base, data, time, { root: rt.sceneObjects, key: anim.id + '|' + object.uuid, players: rt.tickPlayers() });
			},
			card: 'AnimationNode'
		},
		{
			type: 'orientvelocity',
			label: 'Orient to Velocity',
			defaults: { turnSpeed: 4, bank: 0.5, maxBank: 30, pitch: true, minSpeed: 0.02, forward: '+z' },
			params: [
				{ key: 'turnSpeed', kind: 'range', min: 0.1, max: 30, step: 0.1 },
				{ key: 'bank', kind: 'range', min: 0, max: 1, step: 0.05 },
				{ key: 'maxBank', kind: 'range', min: 0, max: 80, step: 1 },
				{ key: 'minSpeed', kind: 'range', min: 0, max: 2, step: 0.01 },
				{ key: 'pitch', kind: 'toggle' },
				{ key: 'forward', kind: 'select', options: ['+z', '-z', '+x', '-x'] }
			],
			sockets: { out: 'effect' },
			tick(anim, { object, base, data, time }, rt) {
				rt.applyOrientVelocity(object, base, data, time, { key: anim.id + '|' + object.uuid });
			},
			card: 'AnimationNode'
		},
		{
			type: 'bodywave',
			label: 'Body Wave',
			defaults: {
				forward: '+z',
				side: 'horizontal',
				amplitude: 0.08,
				wavelength: 1,
				frequency: 1.5,
				stiffness: 0.3,
				falloff: 2,
				speedGain: 1,
				ampGain: 0.5,
				turnBend: 0.5,
				reverse: false
			},
			params: [
				{ key: 'amplitude', kind: 'range', min: 0, max: 0.5, step: 0.01 },
				{ key: 'wavelength', kind: 'range', min: 0.2, max: 4, step: 0.05 },
				{ key: 'frequency', kind: 'range', min: 0, max: 10, step: 0.1 },
				{ key: 'stiffness', kind: 'range', min: 0, max: 0.95, step: 0.05 },
				{ key: 'falloff', kind: 'range', min: 0.25, max: 6, step: 0.25 },
				{ key: 'speedGain', kind: 'range', min: 0, max: 10, step: 0.1 },
				{ key: 'ampGain', kind: 'range', min: 0, max: 5, step: 0.1 },
				{ key: 'turnBend', kind: 'range', min: 0, max: 2, step: 0.05 },
				{ key: 'forward', kind: 'select', options: ['+z', '-z', '+x', '-x'] },
				{ key: 'side', kind: 'select', options: ['horizontal', 'vertical'] },
				{ key: 'reverse', kind: 'toggle' }
			],
			sockets: { out: 'effect' },
			tick(anim, { object, base, data, time }, rt) {
				rt.applyBodyWave(object, base, data, time, { key: anim.id + '|' + object.uuid });
			},
			card: 'AnimationNode'
		},
		// 85 N5: WIND — plants lean and sway in gusts, flags wave from their pole. A vertex
		// deformer like Body Wave, so it composes with Jiggle / Body Wave on the same mesh.
		{
			type: 'windsway',
			label: 'Wind Sway',
			defaults: { mode: 'plant', anchor: 'bottom', strength: 0.15, frequency: 0.6, gust: 0.5, direction: 0, wavelength: 1, flutter: 0.3, source: 'own' },
			fresh: { source: 'scene' },
			params: [
				{ key: 'source', kind: 'select', label: 'wind', options: ['own', 'scene'], doc: 'scene = follow the scene wind and wind zones' },
				{ key: 'mode', kind: 'select', options: ['plant', 'flag'] },
				{ key: 'anchor', kind: 'select', options: ['bottom', 'top', 'left', 'right', 'front', 'back'], doc: 'the fixed end: bottom for a plant, left for a flag on a pole' },
				{ key: 'strength', kind: 'range', min: 0, max: 2, step: 0.01, doc: 'metres the free end moves (in the scene wind: at 5 m/s)' },
				{ key: 'frequency', kind: 'range', min: 0, max: 5, step: 0.05 },
				{ key: 'gust', kind: 'range', min: 0, max: 1, step: 0.05 },
				{ key: 'direction', kind: 'range', min: -180, max: 180, step: 1, doc: 'wind heading in degrees (0 = +x)' },
				{ key: 'wavelength', kind: 'range', min: 0.1, max: 10, step: 0.05 },
				{ key: 'flutter', kind: 'range', min: 0, max: 1, step: 0.05 }
			],
			// 85 N5
			sockets: { out: 'effect', in: { strength: 'number', direction: 'number', gust: 'number' } },
			// 85 N5
			aliases: ['wind'],
			flags: ['poseFree', 'directTarget'],
			tick(anim, { object, data, time }, rt) {
				const key = anim.id + '|' + object.uuid;
				rt.noteLiveSway(key);
				rt.windNow()?.applyWindSway(object, data, time, { key });
			},
			card: 'AnimationNode'
		},
		// WIND ZONE: a fan, a wind tunnel or a blast of air on an object; everything that follows the scene wind feels it
		{
			type: 'windzone',
			label: 'Wind Zone',
			defaults: { shape: 'fan', strength: 8, length: 6, radius: 1.5, falloff: 0.5, axis: '+z', enabled: true },
			inputs: ['enabled'],
			inputLabels: { enabled: 'on' },
			params: [
				{ key: 'shape', kind: 'select', options: ['fan', 'tunnel', 'blast'], doc: 'fan = strongest at the object, spreading and fading; tunnel = even along its length; blast = outwards in every direction' },
				{ key: 'strength', kind: 'range', min: -40, max: 40, step: 0.5, doc: 'm/s; negative sucks air in' },
				{ key: 'length', kind: 'range', min: 0.5, max: 200, step: 0.5, showIf: { shape: ['fan', 'tunnel'] }, doc: 'metres' },
				{ key: 'radius', kind: 'range', min: 0.1, max: 100, step: 0.1, doc: 'metres' },
				{ key: 'falloff', kind: 'range', min: 0, max: 1, step: 0.05, doc: 'how soft the edge is' },
				{ key: 'axis', kind: 'select', label: 'blows along', options: ['+z', '-z', '+x', '-x', '+y', '-y'], showIf: { shape: ['fan', 'tunnel'] } },
				{ key: 'enabled', kind: 'toggle', label: 'on' }
			],
			sockets: { out: 'effect', in: { strength: 'number', length: 'number', radius: 'number', enabled: 'boolean' } },
			aliases: ['fan', 'windtunnel', 'blower'],
			flags: ['poseFree', 'directTarget'],
			tick(anim, { object, data }, rt) {
				rt.windNow()?.noteWindZone(anim.id + '|' + object.uuid, object, data);
			},
			card: 'AnimationNode'
		},
		// MIST BANK, LIGHT BEAM: air you can see, hung on an object (air/airLook.js, lazy)
		{
			type: 'mistbank',
			label: 'Mist Bank',
			defaults: { width: 20, height: 3, depth: 12, amount: 0.5, drift: 0.4, color: '#f2f5f8', enabled: true },
			inputs: ['color', 'enabled'],
			inputLabels: { enabled: 'on' },
			params: [
				{ key: 'width', kind: 'range', min: 0.5, max: 600, step: 0.5, doc: 'metres along the object' },
				{ key: 'height', kind: 'range', min: 0.2, max: 100, step: 0.1, doc: 'metres' },
				{ key: 'depth', kind: 'range', min: 0.5, max: 600, step: 0.5, doc: 'metres' },
				{ key: 'amount', kind: 'range', min: 0, max: 1, step: 0.05, doc: 'how thick it is' },
				{ key: 'drift', kind: 'range', min: -10, max: 10, step: 0.1, doc: 'metres per second along the width' },
				{ key: 'color', kind: 'color' },
				{ key: 'enabled', kind: 'toggle', label: 'on' }
			],
			sockets: { out: 'effect', in: { amount: 'number', drift: 'number', color: 'color', enabled: 'boolean' } },
			aliases: ['mist', 'fogbank', 'groundfog'],
			flags: ['poseFree', 'directTarget'],
			tick: airTick,
			card: 'AnimationNode'
		},
		{
			type: 'lightbeam',
			label: 'Light Beam',
			defaults: { from: 'sun', rays: 5, length: 20, width: 1.5, area: 8, spread: 0, strength: 0.4, color: '#ffe9c4', enabled: true },
			inputs: ['color', 'enabled'],
			inputLabels: { enabled: 'on' },
			params: [
				{ key: 'from', kind: 'select', options: ['sun', 'object'], doc: 'sun = along the sunlight and in its colour; object = straight down from the object, turn it to aim' },
				{ key: 'rays', kind: 'range', min: 1, max: 16, step: 1 },
				{ key: 'length', kind: 'range', min: 0.5, max: 600, step: 0.5, doc: 'metres from the object' },
				{ key: 'width', kind: 'range', min: 0.05, max: 60, step: 0.05, doc: 'metres, one ray' },
				{ key: 'area', kind: 'range', min: 0, max: 300, step: 0.5, doc: 'metres the rays are spread over' },
				{ key: 'spread', kind: 'range', min: 0, max: 1, step: 0.05, doc: 'how much it opens on its way, for a lamp' },
				{ key: 'strength', kind: 'range', min: 0, max: 1, step: 0.05 },
				{ key: 'color', kind: 'color' },
				{ key: 'enabled', kind: 'toggle', label: 'on' }
			],
			sockets: { out: 'effect', in: { strength: 'number', length: 'number', color: 'color', enabled: 'boolean' } },
			aliases: ['godrays', 'sunbeam', 'lightshaft'],
			flags: ['poseFree', 'directTarget'],
			tick: airTick,
			card: 'AnimationNode'
		},
		// HOLD CLOTH: a curtain that drops, a banner let go, a cloth that catches more or less of the wind
		{
			type: 'holdcloth',
			label: 'Hold Cloth',
			defaults: { held: true, wind: 1 },
			inputs: ['held'],
			inputLabels: { held: 'held' },
			params: [
				{ key: 'held', kind: 'toggle', label: 'held', doc: 'off = its pins let go and it falls; on again it hangs where it did' },
				{ key: 'wind', kind: 'range', min: 0, max: 5, step: 0.05, doc: 'times the wind it catches by itself' }
			],
			note: 'For an object that moves as cloth (Inspector, Cloth). The same for everyone, someone who joins later too.',
			sockets: { out: 'effect', in: { held: 'boolean', wind: 'number' } },
			flags: ['poseFree', 'directTarget'],
			tick(anim, { object, data }, rt) {
				if (object.userData?.cloth) rt.softNow()?.driveSoft(object.uuid, { go: data.held === false || data.held === 0, wind: Number(data.wind) });
			},
			card: 'AnimationNode'
		},
		// ROPE LENGTH: a winch, a crane, a swing let down
		{
			type: 'ropelength',
			label: 'Rope Length',
			defaults: { length: 3, enabled: true },
			inputs: ['enabled'],
			inputLabels: { enabled: 'on' },
			params: [
				{ key: 'length', kind: 'range', min: 0.1, max: 50, step: 0.05, doc: 'metres; wire a tween or a slider to wind it in' },
				{ key: 'enabled', kind: 'toggle', label: 'on' }
			],
			note: 'For a rope, cable or chain. With Holds weight on, winding it in lifts what hangs on it.',
			sockets: { out: 'effect', in: { length: 'number', enabled: 'boolean' } },
			aliases: ['winch'],
			flags: ['poseFree', 'directTarget'],
			tick(anim, { object, data }, rt) {
				if (object.userData?.rope && data.enabled !== false && data.enabled !== 0) rt.softNow()?.driveSoft(object.uuid, { length: Number(data.length) });
			},
			card: 'AnimationNode'
		},
		// RELIEF DEPTH: how much of its own deep relief an object shows (relief/reliefRuntime.js)
		{
			type: 'reliefdepth',
			label: 'Relief Depth',
			defaults: { amount: 1 },
			params: [{ key: 'amount', kind: 'range', min: 0, max: 1, step: 0.01, doc: '0 = flat, 1 = its full depth' }],
			sockets: { out: 'effect', in: { amount: 'number' } },
			aliases: ['depth', 'emboss'],
			flags: ['poseFree', 'directTarget'],
			tick(anim, { object, data }, rt) {
				rt.relief().then((/** @type {any} */ m) => m?.noteDepth(object, data.amount));
			},
			card: 'AnimationNode'
		},
		// WETNESS: how wet one object looks (weather/wetRuntime.js draws it); wire a number in to soak or dry it
		{
			type: 'wetness',
			label: 'Wetness',
			defaults: { amount: 1, rain: true },
			params: [
				{ key: 'amount', kind: 'range', min: 0, max: 1, step: 0.01, doc: '0 = dry, 1 = soaked' },
				{ key: 'rain', kind: 'toggle', label: 'rain reaches it too' }
			],
			sockets: { out: 'effect', in: { amount: 'number' } },
			aliases: ['wet', 'soak', 'dry'],
			flags: ['poseFree', 'directTarget'],
			tick(anim, { object, data }, rt) {
				rt.wet('noteWet', object, data.amount, data.rain);
			},
			card: 'AnimationNode'
		},
		// WET ZONE: a ball round the object where things dry (a fire, a sun lamp) or get wet (a sprinkler, a waterfall)
		{
			type: 'wetzone',
			label: 'Wet Zone',
			defaults: { does: 'dries', radius: 3, strength: 1 },
			params: [
				{ key: 'does', kind: 'select', options: ['dries', 'wets'], doc: 'dries for a fire or a lamp, wets for a sprinkler or a waterfall' },
				{ key: 'radius', kind: 'range', min: 0.1, max: 50, step: 0.1, doc: 'metres' },
				{ key: 'strength', kind: 'range', min: 0, max: 1, step: 0.01 }
			],
			sockets: { out: 'effect', in: { radius: 'number', strength: 'number' } },
			aliases: ['heat', 'sprinkler'],
			flags: ['poseFree', 'directTarget'],
			tick(anim, { object, data }, rt) {
				rt.wet('noteWetZone', anim.id + '|' + object.uuid, object, data.radius, data.strength, data.does === 'wets');
			},
			card: 'AnimationNode'
		},
		// 85 N5: FLOWING WATER — the material's maps scroll with the current and the surface swells;
		// a mesh with no normal map borrows the procedural ripples (the Water preset's)
		{
			type: 'waterflow',
			label: 'Flowing Water',
			defaults: { speed: 0.1, direction: 0, swell: 0.03, swellSize: 2, ripples: true, source: 'own' },
			fresh: { source: 'scene' },
			params: [
				{ key: 'source', kind: 'select', label: 'wind', options: ['own', 'scene'], doc: 'scene = the scene wind raises the swell; the current keeps its own direction' },
				{ key: 'speed', kind: 'range', min: -2, max: 2, step: 0.01, doc: 'texture tiles per second' },
				{ key: 'direction', kind: 'range', min: -180, max: 180, step: 1 },
				{ key: 'swell', kind: 'range', min: 0, max: 0.5, step: 0.005, doc: 'metres up and down' },
				{ key: 'swellSize', kind: 'range', min: 0.2, max: 20, step: 0.1 },
				{ key: 'ripples', kind: 'toggle', label: 'add ripples if the material has none' }
			],
			sockets: { out: 'effect', in: { speed: 'number', swell: 'number' } },
			aliases: ['water', 'river', 'flowingwater'],
			flags: ['poseFree', 'directTarget'],
			tick(anim, { object, data, time }, rt) {
				const key = anim.id + '|' + object.uuid;
				rt.noteLiveSway(key);
				rt.windNow()?.applyWaterFlow(object, data, time, { key });
			},
			card: 'AnimationNode'
		},
		{
			// 17-E: the other half of Play Animation — pulses when a clip FINISHES,
			// so a movement can hand off to whatever comes next (a door that has
			// finished opening plays a latch sound, or starts the next door). Fired
			// locally on every peer from the same deterministic end-of-clip the
			// runtime already computes, so it needs no message of its own.
			type: 'animfinished',
			label: 'Animation Finished',
			defaults: { clip: '', pulse: 0.3 },
			// 17-E: a clip reached its end
			sockets: { out: 'event' },
			// 17-E: a pulse when a clip ends
			card: 'OnClickNode',
			// 17-E: fired locally when a clip reaches its end
			eval: shared.evalPulseWindow
		},
		{
			// 17-E F5: pulses as the playhead CROSSES a named point in the clip, so
			// a footstep sound or a puff of dust can sit at the exact frame of a
			// movement instead of only at its end. `name` empty = any marker on the
			// clip, which is one node for "every beat". Fired locally on every peer:
			// each travels the same clip interval from the same synced stamp.
			type: 'animmarker',
			label: 'Animation Marker',
			defaults: { name: '', pulse: 0.3 },
			// 17-E F5: the playhead crossed a named point in a clip
			sockets: { out: 'event' },
			// 17-E F5: a pulse at a named point in a clip
			card: 'OnClickNode',
			// 17-E F5: fired locally when the playhead crosses one
			eval: shared.evalPulseWindow
		},
		{
			// 17-E F3: the READABLE half of Animation Finished — a value node, so
			// the clip can drive something continuously instead of only handing
			// off at its end (progress into a Map Range that fades a light, or
			// `playing` into a Gate). One number socket whose meaning `read`
			// picks: a boolean rides a number socket already, and it keeps the
			// card in the same shape as Math / Select.
			type: 'animstate',
			label: 'Animation State',
			defaults: { clip: '', read: 'progress' },
			params: [
				{
					key: 'read',
					kind: 'select',
					options: ['progress', 'playing', 'position', 'duration', 'remaining']
				}
			],
			// 17-E F3: progress / playing / position, one at a time
			// 17-E F3: whose clip to read (or the graph owner)
			sockets: { out: 'number', in: { target: 'object' } },
			// 17-E F3: the readable half of it
			card: 'AnimStateNode',
			eval(node, { input, d }, rt) {
				// 17-E F3: the readable half of animfinished. ONE number output whose
				// meaning the `read` param picks, rather than a multi-output handle map:
				// a boolean rides a number socket already (the COERCE table), and this
				// keeps the node in the same shape as math/select.
				//
				// LOCAL like velocity, and for a stronger reason — the transport itself
				// replicates (animplay, a synced-clock stamp), so every peer computes the
				// same reading from the same data with no message of its own.
				const target = input('target', null) || rt.implicitOwnerOf(node);
				if (typeof target !== 'string' || !rt.animRef?.transportOf) return 0;
				const t = rt.animRef.transportOf(target);
				// an empty clip name means "whatever is loaded"; a named one reports 0
				// unless THAT clip is the one on the transport
				if (d.clip) {
					const wanted = rt.animRef.clipIdByName?.(target, d.clip);
					if (!wanted || wanted !== t.clipId) return 0;
				}
				const span = t.rangeOut - t.rangeIn;
				switch (d.read ?? 'progress') {
					case 'playing':
						return t.playing ? 1 : 0;
					case 'position':
						return t.position;
					case 'duration':
						return t.duration;
					case 'remaining':
						return Math.max(0, t.rangeOut - t.position);
					default:
						// progress through the A/B window, which is what the transport
						// actually loops over — clamped, because a parked playhead can sit
						// outside a window set after it was parked
						return span > 1e-6 ? Math.min(1, Math.max(0, (t.position - t.rangeIn) / span)) : 0;
				}
			}
		},
		{
			// 17-E A5: drives an AUTHORED clip (or a clip the model was imported
			// with) from a flow event — wire On Click to it and a door opens when
			// someone clicks it. Not in `animationTypes`: it is an event consumer
			// that starts a keyed clip, not a per-frame offset.
			type: 'playanim',
			label: 'Play Animation',
			defaults: { clip: '', action: 'toggle', speed: 1, crossfade: 0 },
			params: [
				{ key: 'action', kind: 'select', options: ['toggle', 'play', 'stop', 'restart'] },
				{ key: 'speed', kind: 'range', min: 0.1, max: 4, step: 0.1 },
				// 57 M3: seconds a clip change blends over (imported / clip-asset clips) instead of snapping
				{ key: 'crossfade', kind: 'range', min: 0, max: 2, step: 0.05 }
			],
			// 17-E A5: the trigger that starts/stops an authored clip, plus a wired speed
			sockets: { out: 'effect', in: { trigger: 'event', speed: 'number' } },
			// 17-E A5
			aliases: ['playanimation', 'play_animation', 'startanimation', 'start_animation', 'stopanimation', 'animate'],
			// 17-E A5: a RISING-EDGE read of the wired event (the pulse is high ~0.3 s; act once)
			tickPairs: { stamp: false, keyed: false, order: 1, run: (pairs, time, rt, ctx) => rt.updatePlayAnim(pairs, ctx) },
			card: 'PlayAnimNode'
		},
		{
			// 57 M4: a VRM character's FACE — sets one expression (happy, blink, aa, a custom one)
			// to a weight when the trigger fires. Every peer runs it from the shared trigger stamp
			// (the playanim reasoning), so the face needs no message of its own.
			type: 'setexpression',
			label: 'Set Expression',
			defaults: { expression: 'happy', weight: 1 },
			inputs: ['trigger', 'weight'],
			params: [
				{ key: 'expression', kind: 'text', placeholder: 'happy / blink / aa', maxLength: 64 },
				{ key: 'weight', kind: 'range', min: 0, max: 1, step: 0.05 }
			],
			// 57 M4: a VRM's face
			sockets: { out: 'effect', in: { trigger: 'event', weight: 'number' } },
			// 57 M4: spec-driven (expression text + weight)
			// 57 M4: the same pair collection, the same rising edge
			tickPairs: {
				stamp: false,
				keyed: false,
				order: 1,
				run(pairs, time, rt) {
					if (pairs.length || rt.setExpressionEdge.size) rt.updateSetExpression(pairs);
				}
			},
			card: 'AnimationNode'
		},
		{
			// 57 M3: idle / walk / run by a SPEED, blended and eased — a character stops snapping
			// between poses. Unwired, the speed is the object's own; empty clips pick by name.
			type: 'blendspeed',
			label: 'Blend by Speed',
			defaults: { idle: '', walk: '', run: '', walkSpeed: 1.4, runSpeed: 3.5, crossfade: 0.25, speed: 0 },
			inputs: ['speed'],
			params: [
				{ key: 'walkSpeed', kind: 'range', min: 0.2, max: 4, step: 0.1 },
				{ key: 'runSpeed', kind: 'range', min: 0.5, max: 10, step: 0.1 },
				{ key: 'crossfade', kind: 'range', min: 0, max: 1, step: 0.05 }
			],
			// 57 M3
			sockets: { out: 'effect', in: { speed: 'number' } },
			// 57 M3
			// 57 M3: `wired` = something feeds its speed socket; an Ambient Animal with clips joins the same blend
			tickPairs: {
				stamp: false,
				keyed: false,
				order: 1,
				extra: (node, rt) => ({ wired: rt.edges.some((/** @type {any} */ e) => e.target === node.id && e.targetHandle === 'speed') }),
				run(pairs, time, rt, ctx) {
					rt.pushAmbientClips(pairs);
					if (pairs.length || rt.blendTrackers.size) rt.updateBlendSpeed(pairs, ctx, rt.logicNow(), rt.sceneObjects);
				}
			},
			card: 'BlendSpeedNode'
		},
		{
			// 57 M11: drives a model's Animation states graph from logic — set a parameter (on a
			// pulse, or continuously when nothing is wired to trigger) or fire a trigger (Jump)
			type: 'setanimparam',
			label: 'Set Animation Parameter',
			defaults: { name: 'jump', mode: 'trigger', value: 0 },
			inputs: ['trigger', 'value'],
			inputLabels: { trigger: 'trigger: sets on the pulse', value: 'value: wire a number' },
			params: [
				{ key: 'name', kind: 'text', placeholder: 'speed / jump', maxLength: 40 },
				{ key: 'mode', kind: 'select', options: ['trigger', 'set'] },
				{ key: 'value', kind: 'range', min: -10, max: 10, step: 0.1 }
			],
			// 57 M11
			sockets: { out: 'effect', in: { trigger: 'event', value: 'number' } },
			// 57 M11 (spec-driven: named inputs + text/select/range)
			// 57 M11: `triggered` = an event is wired; the run also primes On Animation State
			tickPairs: {
				stamp: false,
				keyed: false,
				order: 1,
				extra: (node, rt) => ({ triggered: rt.edges.some((/** @type {any} */ e) => e.target === node.id && e.targetHandle === 'trigger') }),
				run(pairs, time, rt, ctx) {
					rt.primeOnAnimState();
					if (pairs.length || rt.animParamEdge.size) rt.updateAnimParams(pairs, ctx);
				}
			},
			card: 'AnimationNode'
		},
		{
			// 57 M12: a model's named node (a hand, a hook, a rotor arm) becomes an attach point —
			// on a pulse the wired `item` follows it (or lets go). The model is the node's owner.
			type: 'attachsocket',
			label: 'Attach to Socket',
			defaults: { socket: '', action: 'attach', snap: true },
			inputs: ['trigger', 'item'],
			inputLabels: { trigger: 'trigger: attach on the pulse', item: 'item: the object to attach' },
			params: [
				{ key: 'socket', kind: 'text', placeholder: 'hand_r', maxLength: 80 },
				{ key: 'action', kind: 'select', options: ['attach', 'detach'] },
				{ key: 'snap', kind: 'toggle' }
			],
			// 57 M12
			sockets: { out: 'effect', in: { trigger: 'event', item: 'object' } },
			// 57 M12
			// 57 M12: the owner / Object Selector is the MODEL
			tickPairs: {
				stamp: false,
				keyed: false,
				order: 1,
				run(pairs, time, rt) {
					if (pairs.length || rt.attachEdge.size) rt.updateAttachSockets(pairs);
				}
			},
			card: 'AnimationNode'
		},
		{
			// 57 M11: pulses when the model's Animation states machine ENTERS a state (empty = any).
			// Fired locally on every peer: each runs the same machine from the same inputs.
			type: 'onanimstate',
			label: 'On Animation State',
			defaults: { state: '', pulse: 0.3 },
			params: [{ key: 'state', kind: 'text', placeholder: 'any state', maxLength: 40 }],
			// 57 M11: an Animation states machine entered a state
			sockets: { out: 'event' },
			// 57 M11 (the onrest precedent: a trigger with params)
			card: 'AnimationNode',
			// 57 M11: fired locally when a state machine enters a state
			eval: shared.evalPulseWindow
		},
		{
			// 48 S2: plays a Timeline SEQUENCE (camera shots, clips, audio, events) on the
			// trigger's rising stamp — on EVERY peer from that shared stamp, so the cutscene
			// lines up with no message of its own; a shot changes each player's own view.
			type: 'playseq',
			label: 'Play Sequence',
			defaults: { sequence: '', action: 'play' },
			inputs: ['trigger'],
			params: [{ key: 'action', kind: 'select', options: ['play', 'stop', 'toggle', 'restart'] }],
			// 48 S2
			sockets: { out: 'effect', in: { trigger: 'event' } },
			// 48 S2: Play Sequence
			card: 'TimelineSeqNode'
		},
		{
			// 48 S2: the event half of the Timeline — pulses as a running sequence crosses an
			// EVENT item (`end` = it finished). Blank sequence / event = any. Fired LOCALLY on
			// every peer, the animmarker reasoning: each runs the same sequence itself.
			type: 'onseqevent',
			label: 'On Sequence Event',
			defaults: { sequence: '', event: '', pulse: 0.3 },
			// 48 S2: a running sequence crossed an event item (or ended)
			sockets: { out: 'event' },
			// 48 S2: On Sequence Event
			card: 'TimelineSeqNode',
			// no pulled value: consumers read this node's trigger log (a stamp-edge source)
			eval: null
		},
		{
			// 65-servo: command one of the object's SERVO constraints (Inspector > Constraints): a joint
			// turns to `value` degrees (a slide to `value` m) at the servo's speed, or this node's. LOCAL
			// on every peer from the replicated graph: a wired trigger starts the move at its shared
			// stamp (peers agree to the frame); unwired, a changed value starts it when the peer sees it
			// (they agree once it settles: the Tween `open` rule). Nothing is sent, nothing is saved.
			type: 'jointtarget',
			label: 'Set Joint Target',
			defaults: { constraint: '', value: 45, speed: 0 },
			inputs: ['trigger'],
			inputLabels: { trigger: 'trigger: move now (unwired: follows the value)' },
			params: [
				{ key: 'constraint', kind: 'text', label: 'servo', doc: 'which servo: its number in Inspector > Constraints, or empty = the first servo' },
				{ key: 'value', kind: 'range', min: -180, max: 180, step: 1, label: 'target', doc: 'degrees from the rest pose (a slide: metres)' },
				{ key: 'speed', kind: 'range', min: 0, max: 360, step: 1, doc: 'degrees (or metres) a second; 0 = the servo\'s own' }
			],
			sockets: { out: 'effect', in: { trigger: 'event', value: 'number', speed: 'number' } },
			flags: ['constraintEffect', 'poseFree'],
			tick(anim, { object, data, ctx }, rt) {
				// 65-servo: a servo's FLOW command (rig/servoCore), LOCAL on every peer from the replicated
				// graph and re-asserted every frame (the same command again changes nothing); no message
				const c = rt.pickServo(object.userData?.constraints, data.constraint);
				const cmd = c ? rt.jointCommand(anim, object.uuid, data, ctx) : null;
				if (c && cmd) rt.setServoCommand(object.uuid, c.id, cmd);
			},
			card: 'AnimationNode'
		},
		{
			// 65-servo: pulses when a servo's move ENDS (it reached its target, or sits at a stroke stop
			// while the move runs out). Fired LOCALLY on every peer, the animfinished reasoning: each
			// derives the same arrival time from the same command and the shared clock, and the pulse
			// is stamped with that time, so peers agree on it.
			type: 'jointreached',
			label: 'Joint Reached Target',
			defaults: { constraint: '', pulse: 0.3 },
			params: [{ key: 'constraint', kind: 'text', label: 'servo', doc: 'which servo: its number in Inspector > Constraints, or empty = any servo on the object' }],
			sockets: { out: 'event' },
			card: 'AnimationNode',
			eval: shared.evalPulseWindow
		}
	]
};
