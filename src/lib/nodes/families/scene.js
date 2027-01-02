// 2.0 N1 — the Scene family: ONE definition per node type. A definition is its palette
// entry (label, defaults, params, inputs, note — exactly what nodeCatalog lists) plus the halves that
// used to live elsewhere: `sockets` (flowSockets OUTPUT / INPUT / OUTPUT_HANDLES), `card` (the
// Nodes.svelte component key) and `eval` (evalNodeBody's case; runtime helpers come in as `rt`).
// A LEAF: nothing here imports the runtime. Adding a node = one entry in this file.
import * as shared from '../evalShared.js';
import { CORE_NODE_VERSIONS } from '../nodeVersions.js'; // 2.0: per-node versions (the steps live there, a leaf)

/** @type {import('../registry.js').NodeFamily} */
export default {
	group: 'Scene',
	nodes: [
		{
			type: 'objectselector', label: 'Object Selector', ...CORE_NODE_VERSIONS.objectselector, defaults: { selected: '-None-', pick: 'object' },
			// 102b-flows: what it picks: 'object' = the one `selected` object (a selector from before the key gets it written, its v1 step)
			params: [
				{ key: 'pick', kind: 'select', options: ['object', 'tag', 'group', 'name'] },
				{ key: 'match', kind: 'text', maxLength: 120, doc: 'tag: a tag; group: a group uuid; name: a glob (Star*, ? = one character, no * = contains)' }
			],
			sockets: { out: 'object', in: { _default: 'effect' } },
			card: 'ObjectSelectorNode',
			eval(node, { d }, rt) {
				// 102b-flows: a selector picking a SET (tag / group / name) is, as a value, the member a
				// trigger fired for last — else its first member. Always ONE uuid, so every object input
				// keeps working; `pick` absent = the old single object, unchanged.
				if (rt.isManySelector(d)) return rt.selectorFiredBy.get(node.id) ?? rt.selectorTargets(node)[0];
				return d.selected && d.selected !== '-None-' ? d.selected : undefined;
			}
		},
		// 102b-flows: WHICH object fired a trigger. Wire On Click (or any object trigger) into it; with a
		// many-target Object Selector it says which member was clicked / entered / hit, so the action
		// downstream can act on that one (an Impulse's `target`, a Look At, a Distance).
		{
			type: 'firedobject',
			label: 'Fired Object',
			defaults: {},
			inputs: ['trigger'],
			sockets: { out: 'object', in: { trigger: 'event' } },
			card: 'AnimationNode',
			eval(node, { allEdges }, rt) {
				for (const e of allEdges) {
					if (e.target !== node.id) continue;
					const uuid = rt.firedObjectOf(e.source);
					if (uuid) return uuid;
				}
				return undefined;
			}
		},
		// CL-C C3: live speed (m/s) of the wired object — LOCAL feed, exact on
		// the sim initiator, ~10Hz move-delta approximation on other peers
		{
			type: 'velocity', label: 'Velocity', defaults: {},
			// CL-C: live speed readout
			sockets: { out: 'number', in: { target: 'object' } },
			// CL-C
			flags: ['needsPhysics'],
			card: 'VelocityNode',
			eval(node, { input, ctx }, rt) {
				// CL-C: live speed (m/s) of the wired object (or the graph owner).
				// APPROXIMATE on non-initiators: fed by ~10Hz move-message deltas,
				// exact-ish on the stepping peer (per-step write-back deltas).
				const target = input('target', null) || rt.implicitOwnerOf(node);
				return typeof target === 'string' && ctx && ctx.speed ? ctx.speed(target) : 0;
			}
		},
		// the air where an object stands: a windmill's speed, a weather vane's heading, a gust as an event (compare it)
		{
			type: 'readwind',
			label: 'Read Wind',
			defaults: {},
			inputs: ['target'],
			inputLabels: { target: 'target object' },
			sockets: { out: 'number', in: { target: 'object' }, outHandles: { direction: 'number', vector: 'vector3' } },
			card: 'AnimationNode',
			eval(node, { input, time }, rt) {
				const target = input('target', null) || rt.implicitOwnerOf(node);
				const e = typeof target === 'string' ? rt.sceneObjects?.getObjectByProperty('uuid', target)?.matrixWorld?.elements : undefined;
				return rt.windNow()?.readWind(e, rt.effectTime(time)) ?? { __default: 0, __handles: { direction: 0, vector: [0, 0, 0] } };
			}
		},
		// a cloth came apart (the runtime half of these two is lazy: softbody/tearNodes.js)
		{
			type: 'ontear',
			label: 'On Tear',
			defaults: { pulse: 0.3, when: 'first' },
			params: [{ key: 'when', kind: 'select', options: ['first', 'every', 'piece'] }],
			sockets: { out: 'event', outHandles: { torn: 'number' } },
			card: 'AnimationNode',
			eval: (node, at, rt) => ({ ...shared.evalSensorEdge(node, at, rt), __handles: { torn: rt.softNow()?.tornShare.get(node.id) ?? 0 } })
		},
		// the other way round: a node tears it
		{
			type: 'tearcloth',
			label: 'Tear Cloth',
			defaults: { how: 'seam' },
			inputs: ['trigger', 'target', 'blade'],
			params: [{ key: 'how', kind: 'select', options: ['seam', 'down', 'across', 'strips', 'blade'] }],
			sockets: { out: 'effect', in: { trigger: 'event', target: 'object', blade: 'object' } },
			flags: ['directTarget'],
			card: 'AnimationNode'
		},
		// a thing broke, and the other way round (their runtime half is lazy too: breaking/breakNodes.js)
		{
			type: 'onbreak',
			label: 'On Break',
			defaults: { pulse: 0.3, when: 'first' },
			params: [{ key: 'when', kind: 'select', options: ['first', 'every', 'gone'] }],
			sockets: { out: 'event', outHandles: { broken: 'number', place: 'vector3' } },
			card: 'AnimationNode',
			eval(node, at, rt) {
				const b = rt.softNow()?.brokenShare.get(node.id);
				return { ...shared.evalSensorEdge(node, at, rt), __handles: { broken: b?.share ?? 0, place: b?.at ?? [0, 0, 0] } };
			}
		},
		{
			type: 'break',
			label: 'Break',
			defaults: { how: 'all', radius: 0.5 },
			inputs: ['trigger', 'target', 'at'],
			params: [
				{ key: 'how', kind: 'select', options: ['all', 'place', 'mend'] },
				{ key: 'radius', kind: 'range', min: 0.05, max: 10, step: 0.05 }
			],
			sockets: { out: 'effect', in: { trigger: 'event', target: 'object', at: 'vector3', radius: 'number' } },
			flags: ['directTarget'],
			card: 'AnimationNode'
		},
		// how taut a rope is: a bell pull, a mooring that strains, a tripwire (compare it)
		{
			type: 'readrope',
			label: 'Read Rope',
			defaults: {},
			inputs: ['target'],
			inputLabels: { target: 'rope' },
			note: '0 = its ends are together, 1 = pulled straight; span is the metres between them.',
			sockets: { out: 'number', in: { target: 'object' }, outHandles: { span: 'number', length: 'number' } },
			card: 'AnimationNode',
			eval(node, { input }, rt) {
				const target = input('target', null) || rt.implicitOwnerOf(node);
				const s = typeof target === 'string' ? rt.softNow()?.ropePull(rt.sceneObjects, rt.sceneObjects?.getObjectByProperty('uuid', target)) : null;
				return { __default: s?.pull ?? 0, __handles: { span: s?.span ?? 0, length: s?.length ?? 0 } };
			}
		},
		// the wind of the whole scene from logic (a storm that starts, a slider): over the scene's own wind while it is
		// on. State, not a press, so someone who joins later has the same wind
		{
			type: 'setwind',
			label: 'Set Wind',
			defaults: { strength: 8, direction: 0, gust: 0.5, enabled: true },
			inputs: ['enabled'],
			inputLabels: { enabled: 'on' },
			params: [
				{ key: 'strength', kind: 'range', min: 0, max: 40, step: 0.5, doc: 'm/s (3 a breeze, 8 windy, 14 strong, 24 a storm)' },
				{ key: 'direction', kind: 'range', min: -180, max: 180, step: 1, doc: 'degrees it blows toward: 0 = +x, 90 = -z' },
				{ key: 'gust', kind: 'range', min: 0, max: 1, step: 0.05 },
				{ key: 'enabled', kind: 'toggle', label: 'on' }
			],
			sockets: { out: 'effect', in: { strength: 'number', direction: 'number', gust: 'number', enabled: 'boolean' } },
			card: 'AnimationNode'
		},
		// B6: the numbers a rule graph asks for — how tall is this, where is its
		// top. From colliderSpecOf, the same spec physics builds the body from.
		{
			type: 'measure',
			label: 'Measure',
			defaults: { read: 'top' },
			inputs: ['target'],
			inputLabels: { target: 'target object' },
			params: [{ key: 'read', kind: 'select', options: ['top', 'bottom', 'height', 'y', 'speed'] }],
			// B6: top / bottom / height / y / speed
			// B6: the physics action nodes. `target` is an alternative to wiring the node
			// into an Object Selector, exactly like velocity's.
			sockets: { out: 'number', in: { target: 'object' } },
			// B6
			card: 'AnimationNode',
			eval(node, { input, d, ctx }, rt) {
				// B6: the numbers a rule graph actually asks for — how tall is the
				// stack, where is its top. Read from colliderSpecOf, the same spec
				// physics builds the body from, rather than a per-frame Box3.
				const target = input('target', null) || rt.implicitOwnerOf(node);
				if (typeof target !== 'string') return 0;
				const read = d.read ?? 'top';
				if (read === 'speed') return ctx && ctx.speed ? ctx.speed(target) : 0;
				const object = rt.sceneObjects?.getObjectByProperty('uuid', target);
				if (!object) return 0;
				if (read === 'y') return object.position.y;
				// only the measured AABB is read, which every kind shares — asking for
				// 'box' never builds a hull or a 20k-triangle trimesh per frame (36 X2)
				const spec = rt.colliderSpecOf(object, 'box');
				if (!spec) return object.position.y;
				const half = spec.halfExtents?.y ?? 0;
				const centre = spec.center?.y ?? object.position.y;
				if (read === 'bottom') return centre - half;
				if (read === 'height') return half * 2;
				return centre + half; // 'top'
			}
		},
		// 21-B B7: THE SPAWNER. Copies of a template object, with real bodies — the
		// thing that could not exist before, because startSimulation walked the scene
		// exactly once and anything created during a run was inert.
		{
			type: 'spawn',
			label: 'Spawn',
			defaults: {
				x: 0,
				y: 3,
				z: 0,
				count: 1,
				maxAlive: 32,
				interval: 0,
				spread: 0.5
			},
			inputs: ['trigger', 'at', 'source', 'position'],
			inputLabels: {
				at: 'at: offset from the template (wire a Vector 3)',
				// 31: a PLACE (the On Clap point) wins over the offset
				position: 'place: copies land exactly here (e.g. an On Clap point)',
				source: 'template: the object copies are made from'
			},
			// `count`/`maxAlive` are CLAMPED again in spawner.js (20 and 200): a param is
			// an authored value, never a limit — a peer's edited node arrives as data.
			params: [
				{ key: 'count', kind: 'range', min: 1, max: 20, step: 1, label: 'copies per fire' },
				{ key: 'maxAlive', kind: 'range', min: 1, max: 200, step: 1, label: 'max alive' },
				{ key: 'interval', kind: 'range', min: 0, max: 10, step: 0.1, label: 'min seconds between' },
				{ key: 'spread', kind: 'range', min: 0, max: 5, step: 0.1 }
			],
			// the two things that WILL be reported otherwise
			// B7: a spawner's Object Selector names the TEMPLATE it copies, not a target it
			// writes to — but the channel is the same one, so no coercion table change
			// B7: `source` is the alternative to an Object Selector edge (impulse's `target`
			// precedent); `at` is an offset, so it takes the same vector3 a force does. Every
			// range param keeps the numeric fallback, so only these three need declaring — an
			// undeclared handle types as 'number', which would refuse an Object Selector.
			// 31: + a place
			sockets: { out: 'effect', in: { trigger: 'event', at: 'vector3', source: 'object', position: 'vector3' } },
			// B7: spec-driven (named input rows, four ranges, and the catalog `note`). A new
			// node type has TWO registries and only one of them complains — a `spawn` in the
			// catalog and not here renders as UnknownNode ("install the module that ships it").
			card: 'AnimationNode'
		},
		// 102 M3: STAMP DECAL — a mark (a footprint, a scorch, a splat) pressed onto a surface at a
		// point + normal: the last contact of the On Impact wired into its trigger, or a wired
		// point. Runtime only (never saved, never undone), cleared when the run stops; the
		// stepping peer stamps and every peer draws the same mark from its one message.
		{
			type: 'decalstamp',
			label: 'Stamp Decal',
			defaults: { size: 0.4, depth: 0.3, lifetime: 10, cap: 64 },
			inputs: ['trigger', 'source', 'target', 'point', 'normal'],
			inputLabels: {
				source: 'look: a Decal object to copy the image, tint and opacity from',
				target: 'on: the object to mark (default: what the wired On Impact hit)',
				point: 'at: a world point (default: where the wired On Impact touched)',
				normal: 'facing: the surface direction at that point (default: up)'
			},
			params: [
				{ key: 'size', kind: 'range', min: 0.05, max: 5, step: 0.05, label: 'size (m)' },
				{ key: 'depth', kind: 'range', min: 0.02, max: 2, step: 0.02, label: 'depth (m)' },
				{ key: 'lifetime', kind: 'range', min: 0, max: 600, step: 1, label: 'seconds (0 = for the run)' },
				{ key: 'cap', kind: 'range', min: 1, max: 64, step: 1, label: 'most at once (oldest go)' }
			],
			sockets: { out: 'effect', in: { trigger: 'event', source: 'object', target: 'object', point: 'vector3', normal: 'vector3' } },
			card: 'AnimationNode'
		},
		// THE STORM: Lightning strikes a place, Set Storm turns the weather for this Play, On Lightning listens to it.
		// Every device draws from the one replicated stamp (or works the storm's own strikes out): nothing new is sent.
		{
			type: 'lightning',
			label: 'Lightning',
			defaults: { distance: 300, thunder: 0.9, color: '#cfd8ff' },
			inputs: ['trigger', 'target', 'position'],
			inputLabels: {
				target: 'object it strikes',
				position: 'world point'
			},
			params: [
				{ key: 'distance', kind: 'range', min: 20, max: 5000, step: 10, label: 'how far (m)' },
				{ key: 'thunder', kind: 'range', min: 0, max: 1, step: 0.05 },
				{ key: 'color', kind: 'color' }
			],
			sockets: { out: 'effect', in: { trigger: 'event', target: 'object', position: 'vector3' } },
			aliases: ['bolt', 'thunder', 'strike'],
			card: 'AnimationNode',
			fire: { gate: 'seen', run: (node, { data, stamp }, rt) => rt.runStorm(node, data, stamp) }
		},
		{
			type: 'setstorm',
			label: 'Set Storm',
			defaults: { storm: 'rolling' },
			inputs: ['trigger'],
			params: [{ key: 'storm', kind: 'select', options: ['off', 'distant', 'rolling', 'violent', 'scene'] }],
			sockets: { out: 'effect', in: { trigger: 'event' } },
			aliases: ['storm'],
			card: 'AnimationNode',
			fire: { gate: 'seen', run: (node, { data, stamp }, rt) => rt.runStorm(node, data, stamp) }
		},
		{
			type: 'onlightning',
			label: 'On Lightning',
			defaults: { on: 'flash', within: 0, pulse: 0.3 },
			params: [
				{ key: 'on', kind: 'select', options: ['flash', 'thunder'] },
				{ key: 'within', kind: 'number', min: 0, max: 5000, step: 10, label: 'within (m, 0 = any)' }
			],
			sockets: { out: 'event' },
			aliases: ['onthunder', 'onstrike'],
			schedule: { beat: 'storm' },
			card: 'AnimationNode',
			eval(node, { ctx, time, d }, rt) {
				return rt.pulseAt(rt.scheduledFireAt(node, null, ctx), time, rt.num(d.pulse ?? 0.3));
			}
		}
	]
};
