// 2.0 D0, the one tool catalog: standalone tools (flow).
// Plain data. This folder loads in plain Node and imports nothing from the app (tests/unit/toolCatalog.test.js).
// The text and fields here ARE the tool: the app list, tools/agent/catalog.json and the Worker list are made from it.
export default [
	{
		name: 'create_flow_nodes',
		title: 'Add and wire flow nodes',
		marks: { destructive: false },
		brief: 'Add flow nodes to a node graph and WIRE them: this is how objects get MOTION and interactivity: spin, bounce, patrol a path, pulse, blink, flicker like a flame (lightflicker), react to clicks. graph is "scene", an object uuid or its exact name (ONE graph per call). KEY RULE: a motion or effect node placed in an OBJECT\'s graph with no edges automatically drives that object: most motions are one node, zero edges, so usually send no wires. Nodes and wires are graph lines in text. A call with some bad nodes still creates the good ones and returns partial:true + errors[]: resend only what errors[] names. An action needs an EVENT wired into its trigger; game rules (state, scoring, rounds) are LOGIC: code, in create_behaviour. Worked builds: what_can_you_do {recipe: ""}. LIBRARY FIRST for a value worked out of other values (math, compare, pick, map a range, random), a timer, a pickup or a count: describe_node_types {search} finds the library node, its id is the type ("std/math"); write a script only when nothing fits.',
		description: 'Add flow nodes to a node graph and WIRE them: this is how objects get MOTION and interactivity: spin, bounce, patrol a path, pulse, blink, flicker like a flame (lightflicker), react to clicks. graph is "scene", an object uuid or its exact name (ONE graph per call). KEY RULE: a motion or effect node placed in an OBJECT\'s graph with no edges automatically drives that object: most motions are one node, zero wires, so usually send no wire lines. A script node runs every frame FROM THE BASE POSE, so object.rotation.y += 0.02 lands at base + 0.02 and stays: write object.rotation.y = base.rot[1] + elapsed * speed (base has pos, rot, scale as arrays; elapsed = seconds since Play started, time = the shared clock, seconds of the day, a large number). Particle gravity is the acceleration along world Y: negative falls, positive rises. Nodes and wires are graph lines in text: `ref = type "label" {params}` per new node, `ref.out -> other.in` per wire (refs of this call, or ids of nodes that exist). Params, e.g.: spin {axis: "y", speed: 2}; bounce {amplitude: 0.5, speed: 2}; pathpatrol {path: "<Path object uuid from create_path>", offset: 0, face: true} (walks the Path: its waits, speeds and events live on the Path); onpathevent {path, event} fires when a walker arrives at a point carrying that event; setcolor {color: "#ff0000"}; latch {initial: false}; delay {seconds: 3}; sequence {delay1: 0, delay2: 0.5, delay3: 0.5, delay4: 0.5} (delays are CUMULATIVE). A call with some bad nodes still creates the good ones and returns partial:true + errors[]: resend only what errors[] names. GAME RULES (state, scoring, rounds, toggles two people press) are LOGIC: code, in create_behaviour; nodes only WIRE it (an event into its inputs, its outputs into Visibility / HUD / Set Game State). An action needs an EVENT: a value (latch, gate, compare) wired into a trigger is refused. Worked builds: what_can_you_do {recipe: ""}. LIBRARY FIRST for a value worked out of other values (math, compare, pick, map a range, a random number), a timer, a pickup or a count: describe_node_types {search} finds the library node, and its id is the type ("std/math", set with {params: {…}, values: {<input>: …}}); an old name (math, compare, gate, select, maprange, random) places the same library node. Write a script only when nothing fits.',
		standalone: true,
		parameters: {
			type: 'object',
			properties: {
				graph: { type: 'string', description: '"scene", an existing object uuid or its exact name (nodes in an object\'s graph drive that object)' },
				text: {
					type: 'string',
					description: 'graph lines: `ref = type "label" {params}` per new node (omitted params = defaults; type = a node type from the system prompt\'s Node types, or a library id from describe_node_types {search} such as std/math), `ref.out -> other.in` per wire (refs or existing node ids; wire lines alone join nodes that exist). e.g. "c = onclick\\nl = latch {initial: false}\\nc -> l.set"'
				}
			},
			required: ['graph', 'text']
		}
	},
	{
		name: 'update_flow_nodes',
		title: 'Change or remove flow nodes',
		marks: { destructive: true },
		permission: { default: 'free', cases: { 'save_to_my_nodes: keep a node in the person\'s My nodes': 'prepare only', 'remove_from_my_nodes: take a node out of the person\'s My nodes': 'prepare only' } },
		brief: 'Tune or remove flow nodes in one graph (ids and data: the scene summary\'s "flow", or list_scene {flow}). Script code runs every frame from the base pose: object.rotation.y = base.rot[1] + elapsed * speed, not +=. The Node editor\'s hand actions too: disconnect wires ("a.out -> b.in"), move cards, tidy, group / ungroup, data {muted} or {collapsed}; a note is create_flow_nodes type "note". One undo step. library_update moves library nodes to the newest version (asked for, never automatic).',
		description: 'Tune or remove existing flow nodes in one graph. Node ids and current data are in the scene summary under each object\'s "flow" (and "sceneFlow"). Script code runs every frame from the base pose: use object.rotation.y = base.rot[1] + elapsed * speed, not += (elapsed = seconds since Play started, time = the shared clock, seconds of the day). The Node editor\'s hand actions, as the person\'s own: disconnect wires ("a.out -> b.in", as list_scene {flow} prints them), move cards (list_scene {flow, positions: true} reads where they are), tidy the layout, group / ungroup, and data {muted: true} (bypass) or {collapsed: true} on any node; a note is create_flow_nodes type "note" {text, title, frame: [ids]}. The whole call is one undo step.',
		standalone: true,
		parameters: {
			type: 'object',
			properties: {
				graph: { type: 'string', description: '"scene", an object uuid or its exact name' },
				updates: {
					type: 'array',
					items: {
						type: 'object',
						properties: { id: { type: 'string' }, data: { type: 'object', description: 'data keys to change, e.g. {speed: 3}' } },
						required: ['id', 'data']
					}
				},
				remove: { type: 'array', items: { type: 'string' }, description: 'node ids to delete' },
				convert: {
					type: 'array',
					description: 'turn pure value nodes (math, compare, gate, select, maprange, random, hudtext) into a Script node holding the same logic as editable JS ("code"), same id and wires; "back" returns the built-in while that code is unchanged',
					items: { type: 'object', properties: { id: { type: 'string' }, to: { type: 'string', enum: ['code', 'back'] } }, required: ['id', 'to'] }
				},
				disconnect: {
					type: 'array',
					items: { type: 'string' },
					description: 'wires to delete: "from.out -> to.in" (handles optional: "a -> b" takes every wire a to b) or an edge id'
				},
				move: {
					type: 'array',
					description: 'cards to move: {id, x, y} (canvas units), {id, dx, dy}, or {id, near: other id} (just right of it)',
					items: {
						type: 'object',
						properties: {
							id: { type: 'string' },
							x: { type: 'number' },
							y: { type: 'number' },
							dx: { type: 'number' },
							dy: { type: 'number' },
							near: { type: 'string' }
						},
						required: ['id']
					}
				},
				tidy: { type: 'boolean', description: 'true = lay the graph out in the order its wires flow, nothing overlapping (the editor\'s Tidy)' },
				library_update: {
					type: 'object',
					description: 'move library nodes to the newest version this app has, as one undo step: {} = every library node in the scene, { lib: "std/math" } = one module, { ids: [...] } = these nodes. Never happens on its own; describe_node_types { search } shows "1.0.0 here, 1.1.0 available"',
					properties: { lib: { type: 'string' }, ids: { type: 'array', items: { type: 'string' } } }
				},
				group: {
					type: 'object',
					description: 'group these nodes into one card: {ids, label}',
					properties: { ids: { type: 'array', items: { type: 'string' } }, label: { type: 'string' } },
					required: ['ids']
				},
				ungroup: { type: 'array', items: { type: 'string' }, description: 'group ids to dissolve (the nodes stay where they are)' },
				save_to_my_nodes: {
					type: 'object',
					description: 'offer to keep a node({...}) node you wrote in the person\'s My nodes (their account), for any scene: {id} puts a card on their screen and only their Save keeps it; {confirmId, wait} (up to 60 s) reads their answer. Offer it for a node that is useful again, never on your own for every node. Alone in the call',
					properties: { id: { type: 'string' }, confirmId: { type: 'string' }, wait: { type: 'number' } }
				},
				remove_from_my_nodes: {
					type: 'object',
					description: 'only when the person asks: offer to take one of their My nodes out of their account: {id: "mine/<name>"} (every version) or {id, old_versions: true} (keep the newest) puts a card on their screen and only their press removes; {confirmId, wait} (up to 60 s) reads their answer. Scenes keep their own copy. Alone in the call',
					properties: { id: { type: 'string' }, old_versions: { type: 'boolean' }, confirmId: { type: 'string' }, wait: { type: 'number' } }
				}
			},
			required: ['graph']
		}
	},
	{
		name: 'describe_node_types',
		title: 'Look up flow node types',
		marks: { read: true },
		description: 'Look up flow node types before wiring them: per type its inputs (the names a wire ends on + socket types), its output type and named outputs (the names a wire starts from), its params with types and defaults, and one line on what it does. No arguments = every built-in type name by group and the library nodes; group = that group with one-line docs; types = full details (up to 12; an old name the library holds, such as math, answers as its library node); search = the best matches by name, description, family or socket over the built-in types AND the library nodes (std/…), library first: search before you write a node of your own. Worked builds are in what_can_you_do {recipe}. Changes nothing.',
		standalone: true,
		parameters: {
			type: 'object',
			properties: {
				types: { type: 'array', items: { type: 'string' }, description: 'node types to describe, e.g. ["latch","spin","onclick"]' },
				group: { type: 'string', description: 'a palette group, e.g. "Logic" or "Triggers"' },
				search: {
					type: 'string',
					description: 'words to find a node by, e.g. "clamp" or "random number"; a library result carries `library` and is created by its type ("std/math")'
				},
				source: {
					type: 'string',
					enum: ['mine', 'community'],
					description: '"mine" = the person\'s My nodes (nodes they kept in their account; with search, the best matches). Their type ("mine/door") places them like a library node. "community" = node kits by other people (the person is asked first; assets search has the rest)'
				}
			}
		}
	},
	{
		name: 'create_behaviour',
		title: 'Write game logic as code (a behaviour)',
		marks: { destructive: false },
		brief: 'Write game LOGIC as code, a behaviour: rules, waves, scoring, timers, win/lose as ONE JavaScript module, run on the session authority and replicated. Prefer it over large node graphs for game rules; a motion (spin, bounce, patrol) is one flow node, not a behaviour. Linted before it is applied; problems come back with line numbers. The result names the node id and its sockets: wire them with create_flow_nodes.\nexport default behaviour({ name, params: {k: literal}, state: {plain JSON}, inputs: [names], outputs: [names], on: {event(payload) {...}}, ...methods });\nA trigger wired into input "x" runs on.x({by}); a state field = a value output, any other output = an event fired by this.emit("name"). It does NOT move, recolour or hide objects: its outputs drive effect nodes. NO per-frame hook: repeat with this.after(seconds, "method"). Refused: Math.random, Date, setTimeout/setInterval, fetch, document/window, import: use this.rand(), this.now(), this.after(). The whole API (this.*, events, kit calls) and a worked example: what_can_you_do {"tool": "create_behaviour"}: read it before writing more than a counter.',
		description: 'Write game LOGIC as code, a behaviour: rules, waves, scoring, timers, win/lose as ONE JavaScript module, run on the session authority and replicated. Prefer it over large node graphs for game rules; a motion (spin, bounce, patrol) is one flow node, not a behaviour. Linted before it is applied; problems come back with line numbers. The result names the node id and its sockets: wire them with create_flow_nodes (an On Click / On Enter into an input; an output into HUD Text, Visibility, Announce…). Its state reaches a late joiner; a press says who made it (on.x({by})). Worked builds: describe_node_types {recipe: ""}.\nBEHAVIOURS (create_behaviour / edit_behaviour): game logic as ONE JavaScript module, run on ONE peer (the session authority); `state` replicates to everyone.\nexport default behaviour({ name, params: {k: literal | {value, min, max, step, unit}}, state: {plain JSON}, inputs: [names], outputs: [names], on: {event(payload) {...}}, ...methods });\ninputs: a trigger wired into input "x" runs on.x({by}) (by = the peer id of whoever fired it). outputs: a state field = a value output, any other name = an event fired by this.emit("name").\nState is SHARED; per person = keyed by `by` (state.coins[by]). A shared toggle two people press at once must not cancel: ignore a press within 0.3 s of the last (this.now()).\nA behaviour does NOT move, rotate, recolour or hide objects (no such this.*): it drives effect nodes (spin, visibility, setcolor…) via its outputs. NO per-frame hook (no onTick/update): repeat with this.after(seconds, "method").\nthis: params, state, kit (also bare `kit`), after(seconds, "method", ...args) (survives the host leaving; counts PLAY time: it holds while the game is paused), cancel(key), rand(), randInt(a,b), pick(list), now(), find(glob) / findAll(glob) -> {uuid, name, pos, tags}, object, log(): always as this.find(…) etc. (only `kit` and the helpers are bare). Helpers: dist(a,b), clamp, lerp.\nevents: load (runs on EVERY peer when the behaviour loads: local, state read-only: register things there), start (once, on the authority); grabRequest({piece, distance, hand, refuse}) (runs on the grabbing peer, read-only: call refuse(reason)); any kit event as "piece.event" or roundStart, go, won, lost, paused, resumed, menu, levelSelected, scored, collected, allCollected, spawned, despawned, emptied, damaged, healed, died, revived, stuck, grabRefused. Entity payloads have entity.is(glob), entity.hasTag(t).\nkit calls: kit.round.start/win(reason)/lose(reason), kit.score.add(n), kit.spawner.spawn({kind, template: uuid, at, count, hp, mover: {speed}}), kit.health.damage(id, n), kit.mover.chase(kind, "nearestPlayer"), kit.rules.set({reach, jump}), kit.starts.setRule("team", 2) / setTeam(n, by) / setStart(objectName, by) / respawn() (starts and teams), kit.pickups.register({id, score, respawn, radius}): register pickups in on.load (every peer must know them, or touching one does nothing), never in start.\nA handler that throws is rolled back (state, after() timers, emits; kit calls already sent stay) and its error names the handler. A refused kit call answers {refused: true, reason}.\nForbidden (the load is refused): Math.random, Date / Date.now, performance.now, localStorage, document/window/globalThis, fetch, eval, setTimeout/setInterval, import. Unknown this.* members, unknown events and hook-named methods nothing calls are refused too.\nEXAMPLE (passes the lint; wire a trigger into input gemTouched, output left into a HUD Text, timeUp into a Visibility or Announce):\nexport default behaviour({\n  name: \'Countdown\',\n  params: { seconds: 30 },\n  state: { left: 30, found: 0 },\n  inputs: [\'gemTouched\'],\n  outputs: [\'left\', \'found\', \'timeUp\'],\n  on: {\n    start() { this.state.left = this.params.seconds; this.after(1, \'tick\'); },\n    gemTouched() { this.state.found += 1; }\n  },\n  tick() {\n    this.state.left -= 1;\n    if (this.state.left > 0) this.after(1, \'tick\');\n    else this.emit(\'timeUp\');\n  }\n});',
		when: 'behaviours',
		standalone: true,
		parameters: {
			type: 'object',
			properties: {
				name: { type: 'string', description: 'a short unique name, letters/digits/_/-' },
				target: { type: 'string', description: '"scene" (default) or an object uuid the behaviour belongs to' },
				source: {
					type: 'string',
					description: 'the whole behaviour module source (plain JavaScript, the format in create_behaviour\'s description). Must be deterministic: no Math.random (use rand()), no Date.now/new Date (use the session clock), no DOM, no localStorage, no timers (use this.after), no loop without an exit.'
				}
			},
			required: ['name', 'source']
		}
	},
	{
		name: 'edit_behaviour',
		title: 'Edit a code behaviour',
		marks: { destructive: true },
		description: 'Replace an existing behaviour\'s source (the scene summary lists them; read the current source with the name). Linted before it is applied. Same format as create_behaviour (see its description).',
		when: 'behaviours',
		standalone: true,
		parameters: {
			type: 'object',
			properties: {
				name: { type: 'string' },
				source: {
					type: 'string',
					description: 'the whole behaviour module source (plain JavaScript, the format in create_behaviour\'s description). Must be deterministic: no Math.random (use rand()), no Date.now/new Date (use the session clock), no DOM, no localStorage, no timers (use this.after), no loop without an exit.'
				}
			},
			required: ['name', 'source']
		}
	}
];
