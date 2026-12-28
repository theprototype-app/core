// 2.0 N1 — the Physics family: ONE definition per node type. A definition is its palette
// entry (label, defaults, params, inputs, note — exactly what nodeCatalog lists) plus the halves that
// used to live elsewhere: `sockets` (flowSockets OUTPUT / INPUT / OUTPUT_HANDLES), `card` (the
// Nodes.svelte component key) and `eval` (evalNodeBody's case; runtime helpers come in as `rt`).
// A LEAF: nothing here imports the runtime. Adding a node = one entry in this file.
import * as shared from '../evalShared.js';
import { isGroupId } from '../../collisionGroups.js'; // a leaf: the collision group ids
import { CORE_NODE_VERSIONS } from '../nodeVersions.js'; // 2.0: per-node versions (the steps live there, a leaf)

/** @type {import('../registry.js').NodeFamily} */
export default {
	group: 'Physics',
	nodes: [
		// 36 X6: the CONTACT triggers moved here from Triggers — they gained a `filter`
		// input (only fire for that other object) and an `other` output, and Triggers
		// holds only input-less sources (the palette rule). Palette-only: no wire change.
		// PFX-C: fires when the physics sim lands this object on the ground /
		// another object (initiator-detected, replicated trigger stamp).
		// fix-batch-1 #14: from ANY side by default; a node saved before `direction`
		// existed is written 'down' when its file is opened (its v1 step), so old scenes fire as they did
		{
			type: 'onimpact',
			label: 'On Impact',
			...CORE_NODE_VERSIONS.onimpact,
			defaults: { pulse: 0.3, minStrength: 1, direction: 'any' },
			params: [
				{ key: 'minStrength', kind: 'range', min: 0, max: 10, step: 0.1 },
				{
					key: 'direction',
					kind: 'select',
					options: ['any', 'down'],
					doc: 'any = a hit from any side (speed along the contact); down = landings only'
				}
			],
			// PFX-C
			// 36 X6: contacts take an OBJECT filter — fire only when the other body is that one
			// 36 X6: the OTHER body of the contact, as an object (wire it into lookat/distance)
			sockets: { out: 'event', in: { filter: 'object' }, outHandles: { other: 'object', strength: 'number', surface: 'any' } },
			// 36 X6: filter input + other output; world sounds: how hard (m/s) and what it hit sounds like
			flags: ['needsPhysics'],
			card: 'ContactNode',
			eval(node, { ctx, time, d }, rt) {
				// PFX-C: physics impacts arrive as replicated trigger stamps too; 36 X6: the
				// OTHER body rides a named `other` output (the onhit shape)
				const trig = ctx && ctx.triggers ? ctx.triggers[node.id] : null;
				const dt = trig ? time - trig.lastT : Infinity;
				return {
					__default: dt >= 0 && dt < rt.num(d.pulse ?? 0.3) ? 1 : 0,
					__handles: { other: rt.contactOthers.get(node.id) ?? '', strength: rt.contactHits.get(node.id)?.strength ?? 0, surface: rt.contactHits.get(node.id)?.surface ?? '' }
				};
			}
		},
		// world sounds: a foot came down (worldSound/runtime.js hears it, on the walker's own device for a player, on the device
		// that decides for a character; the stamp is replicated like a contact's)
		{
			type: 'onstep',
			label: 'On Step',
			defaults: { pulse: 0.2, who: 'player' },
			params: [{ key: 'who', kind: 'select', options: ['player', 'object'], doc: 'player = any player walking in Play; object = the connected character' }],
			sockets: { out: 'event', outHandles: { speed: 'number', surface: 'any' } },
			card: 'ContactNode',
			eval(node, { ctx, time, d }, rt) {
				const trig = ctx && ctx.triggers ? ctx.triggers[node.id] : null;
				const dt = trig ? time - trig.lastT : Infinity;
				const hit = rt.contactHits.get(node.id);
				return { __default: dt >= 0 && dt < rt.num(d.pulse ?? 0.2) ? 1 : 0, __handles: { speed: hit?.strength ?? 0, surface: hit?.surface ?? '' } };
			}
		},
		// CL-C C2: sensor overlap edges (initiator-detected, replicated stamps)
		// 78 F10: + the player (every peer feels its own); `who` picks anything / player / objects
		{
			type: 'onenter',
			label: 'On Enter',
			...CORE_NODE_VERSIONS.onenter,
			defaults: { pulse: 0.3, who: 'any' },
			params: [{ key: 'who', kind: 'select', options: ['any', 'player', 'objects'], doc: 'any = objects and the player; player = only a player walking in; objects = only bodies' }],
			sockets: { out: 'event', in: { filter: 'object' }, outHandles: { other: 'object' } },
			// CL-C sensor edges; 36 X6: the contact card
			flags: ['needsPhysics'],
			card: 'ContactNode',
			eval: shared.evalSensorEdge
		},
		{
			type: 'onexit',
			label: 'On Exit',
			...CORE_NODE_VERSIONS.onexit,
			defaults: { pulse: 0.3, who: 'any' },
			params: [{ key: 'who', kind: 'select', options: ['any', 'player', 'objects'], doc: 'any = objects and the player; player = only a player walking out; objects = only bodies' }],
			// CL-C: sensor overlap edges
			sockets: { out: 'event', in: { filter: 'object' }, outHandles: { other: 'object' } },
			flags: ['needsPhysics'],
			card: 'ContactNode',
			eval: shared.evalSensorEdge
		},
		{
			type: 'mass',
			label: 'Mass',
			defaults: { kg: 1 },
			params: [{ key: 'kg', kind: 'range', min: 0.1, max: 100, step: 0.1 }],
			sockets: { out: 'effect' },
			aliases: ['weight'],
			flags: ['needsPhysics'],
			// flow wiring wins over userData (incl. re-dynamicizing a 'static' object)
			body(node, entry) {
				entry.mass = node.data?.kg ?? 1;
				delete entry.forceStatic;
			},
			card: 'AnimationNode'
		},
		{
			type: 'bounciness',
			label: 'Bounciness',
			defaults: { value: 0.3 },
			params: [{ key: 'value', kind: 'range', min: 0, max: 1, step: 0.05 }],
			sockets: { out: 'effect' },
			aliases: ['restitution'],
			flags: ['needsPhysics'],
			body(node, entry) {
				entry.restitution = node.data?.value ?? 0.3;
			},
			card: 'AnimationNode'
		},
		{
			type: 'friction',
			label: 'Friction',
			defaults: { value: 0.5 },
			params: [{ key: 'value', kind: 'range', min: 0, max: 1, step: 0.05 }],
			sockets: { out: 'effect' },
			flags: ['needsPhysics'],
			body(node, entry) {
				entry.friction = node.data?.value ?? 0.5;
			},
			card: 'AnimationNode'
		},
		// C2 (roadmap #13): constant rotation under physics. Both are consumed
		// by physics.js (sim start + live re-apply on node edits), like mass.
		{
			type: 'angularvelocity',
			label: 'Angular Velocity',
			defaults: { axis: 'y', speed: 2 },
			params: [
				{ key: 'axis', kind: 'select', options: ['x', 'y', 'z'] },
				{ key: 'speed', kind: 'range', min: -10, max: 10, step: 0.1 }
			],
			sockets: { out: 'effect' },
			aliases: ['torque'],
			flags: ['needsPhysics'],
			// C2: constant spin implies dynamic (mass 1) so wiring it ALONE works; an explicit Mass node still wins (??=)
			body(node, entry) {
				entry.angvel = { axis: node.data?.axis ?? 'y', speed: node.data?.speed ?? 2 };
				if (!entry.forceStatic) entry.mass ??= 1;
			},
			card: 'AnimationNode'
		},
		// CL-C C1: collider shape override (wins over the Inspector pick, the
		// mass precedent); shape 'object' hulls the wired source object
		{
			type: 'collider',
			label: 'Collider',
			defaults: { shape: 'box', sensor: false, scale: 1, group: 'inherit' },
			params: [
				{ key: 'shape', kind: 'select', options: ['box', 'sphere', 'capsule', 'cylinder', 'cone', 'hull', 'trimesh', 'custom', 'object'] },
				{ key: 'scale', kind: 'range', min: 0.25, max: 4, step: 0.05 },
				{ key: 'sensor', kind: 'toggle' },
				// 36 X5: collision group ('inherit' keeps the Inspector's pick)
				{ key: 'group', kind: 'select', options: ['inherit', 'default', 'a', 'b', 'c', 'd', 'water'] }
			],
			// CL-C: collider takes an object source (shape 'object') + a scale number;
			// velocity reads the wired object's live speed
			sockets: { out: 'effect', in: { source: 'object', scale: 'number' } },
			// CL-C
			flags: ['needsPhysics'],
			// shape / sensor / scale / group WIN over the Inspector pick (flow overrides Inspector, the mass precedent);
			// shape 'object' hulls the object wired into the `source` handle
			body(node, entry, { edges, byId }) {
				entry.collider = node.data?.shape ?? 'box';
				// 36 X5: the node's group wins too ('inherit' keeps the Inspector's)
				if (isGroupId(node.data?.group)) entry.group = node.data.group;
				if (node.data?.scale != null) entry.colliderScale = node.data.scale;
				if (node.data?.sensor) entry.sensor = true;
				const sourceEdge = edges.find((/** @type {any} */ e) => e.target === node.id && e.targetHandle === 'source');
				const sourceNode = sourceEdge ? byId.get(sourceEdge.source) : null;
				const sourceUuid = sourceNode?.type === 'objectselector' ? sourceNode.data?.selected : null;
				if (sourceUuid && sourceUuid !== '-None-') entry.colliderSource = sourceUuid;
			},
			card: 'ColliderNode'
		},
		{
			type: 'motor',
			label: 'Motor',
			// B6: `side` — one motor node used to drive EVERY revolute joint on the
			// object identically, so differential steering could not be expressed
			defaults: { vel: 3, maxForce: 100, side: 'all' },
			params: [
				{ key: 'vel', kind: 'range', min: -20, max: 20, step: 0.1 },
				{ key: 'maxForce', kind: 'range', min: 0, max: 500, step: 5 },
				{ key: 'side', kind: 'select', options: ['all', '+x', '-x', '+z', '-z'] }
			],
			sockets: { out: 'effect' },
			flags: ['needsPhysics'],
			// C2: drives every revolute joint touching the selected object (the car recipe: select the body, all wheel
			// motors). Joints stay def-owned.
			body(node, entry) {
				entry.motor = { vel: node.data?.vel ?? 3, maxForce: node.data?.maxForce ?? 100, side: node.data?.side ?? 'all' };
			},
			card: 'AnimationNode'
		},
		// B6: THE single biggest hole in the catalog — nothing in a graph could
		// push anything. api.physics.applyImpulse existed with no node at all.
		// ONE card with a mode select (the animstate precedent), not two.
		{
			type: 'impulse',
			label: 'Impulse',
			defaults: { mode: 'impulse', space: 'world', x: 0, y: 5, z: 0 },
			inputs: ['trigger', 'force', 'target'],
			inputLabels: { force: 'force: wire a Vector 3', target: 'target object' },
			// no x/y/z dials: a vector belongs in a Vector 3 node, and carrying both
			// only raises the question of which one wins. `defaults` still holds
			// (0, 5, 0), so an unwired Impulse hops rather than doing nothing.
			params: [
				{ key: 'mode', kind: 'select', options: ['impulse', 'torque'] },
				{ key: 'space', kind: 'select', options: ['world', 'local'] }
			],
			// B6: the physics ACTION nodes feed an Object Selector
			sockets: { out: 'effect', in: { trigger: 'event', force: 'vector3', target: 'object' } },
			// NODE-01 part D: what it does on a rising trigger (updatePhysicsActions keeps the edge, the stale-pulse refusal
			// and the no-simulation warning); initiator-gated by physics.js, so no message of its own
			fire: {
				gate: 'physics',
				run(node, { data, target }, rt) {
					const vector = rt.vectorFrom(data.force, [data.x, data.y, data.z]);
					const world = (data.space ?? 'world') === 'local' ? rt.toWorldVector(/** @type {string} */ (target), vector) : vector;
					if ((data.mode ?? 'impulse') === 'torque') rt.physicsRef?.applyTorqueImpulse?.(target, world);
					else rt.physicsRef?.applyImpulse?.(target, world);
				}
			},
			// B6
			card: 'AnimationNode'
		},
		// B6: reset-to-grid, freeze, stop-a-topple. 'continuous' is a
		// kinematic-ish override rather than a force — it REPLACES the velocity
		// every frame the trigger is high.
		{
			type: 'setvelocity',
			label: 'Set Velocity',
			defaults: { mode: 'once', x: 0, y: 0, z: 0 },
			inputs: ['trigger', 'linear', 'angular', 'target'],
			inputLabels: {
				linear: 'linear: wire a Vector 3',
				angular: 'angular: wire a Vector 3',
				target: 'target object'
			},
			params: [{ key: 'mode', kind: 'select', options: ['once', 'continuous'] }],
			sockets: { out: 'effect', in: { trigger: 'event', linear: 'vector3', angular: 'vector3', target: 'object' } },
			// NODE-01 part D: `continuous` REPLACES the velocity every tick the trigger is high (no edge needed)
			fire: {
				gate: 'physics',
				continuous: (data) => (data.mode ?? 'once') === 'continuous',
				run(node, { data, target }, rt) {
					const linear = rt.vectorFrom(data.linear, [data.x, data.y, data.z]);
					const angular = Array.isArray(data.angular) ? data.angular.map(rt.num) : null;
					rt.physicsRef?.setBodyVelocity?.(target, linear, angular);
				}
			},
			// B6
			card: 'AnimationNode'
		},
		// Bodies back to where the run began, at rest, without stopping Play: until now only the editor's Reset did it
		{
			type: 'resetphysics',
			label: 'Reset Physics',
			defaults: { what: 'everything' },
			inputs: ['trigger', 'target'],
			inputLabels: { target: 'target object (what: target)' },
			params: [{ key: 'what', kind: 'select', options: ['everything', 'target'], doc: 'everything = every body goes back to its start and spawned copies go; target = only that object' }],
			sockets: { out: 'effect', in: { trigger: 'event', target: 'object' } },
			aliases: ['resetbodies'],
			fire: {
				gate: 'physics',
				whole: (data) => data.what !== 'target',
				run: (node, { data, target }, rt) => void rt.physicsRef?.resetBodies?.(data.what === 'target' ? target : null)
			},
			card: 'AnimationNode'
		},
		// B6: joints were scene data with no node. Reuses joints.createJoint, so
		// the undo entry and the jointcreate message are the existing ones.
		{
			type: 'joint',
			label: 'Joint',
			defaults: { kind: 'revolute', axis: 'y', vel: 0, maxForce: 100 },
			inputs: ['trigger', 'a', 'b'],
			// the handle IDS stay a/b (the wire and the docs call them that); the CARD
			// says which end of the joint each one is
			inputLabels: { a: 'a: anchor', b: 'b: attached' },
			params: [
				{ key: 'kind', kind: 'select', options: ['revolute', 'weld', 'ball', 'slider', 'spring', 'rope'] }, // 102b
				{ key: 'axis', kind: 'select', options: ['x', 'y', 'z'] },
				{ key: 'vel', kind: 'range', min: -20, max: 20, step: 0.1 },
				{ key: 'maxForce', kind: 'range', min: 0, max: 500, step: 5 }
			],
			sockets: { out: 'effect', in: { trigger: 'event', a: 'object', b: 'object' } },
			// NODE-01 part D: joints are SCENE DATA (sceneJoints / jointcreate), so this goes through the same createJoint
			// every other path uses: one undo entry, one message
			fire: {
				gate: 'physics',
				run(node, { data, target }, rt) {
					const a = typeof data.a === 'string' && data.a !== '-None-' ? data.a : target;
					const b = typeof data.b === 'string' && data.b !== '-None-' ? data.b : null;
					if (!b || a === b) return;
					rt.jointsRef?.createJoint?.(data.kind ?? 'revolute', a, b, data.axis ?? 'y', data.vel ? { vel: rt.num(data.vel), maxForce: rt.num(data.maxForce ?? 100) } : null);
				}
			},
			// B6
			card: 'AnimationNode'
		}
	]
};
