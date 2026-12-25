// RECIPES: short worked builds, from the tasks the N3a agents failed (tools/agent/eval). A LEAF (data only).
// what_can_you_do {recipe} hands them out (AGEN-31: they moved there from describe_node_types), and
// tools/agent/eval/controls-recipes.json replays them against the eval task each was written for
// (`npm run eval:recipes` in tools/agent): a recipe that stops working there is a red, not a stale doc.
//
// CODE FIRST: a step that calls a tool is { call, args }, and args is what to send, word for word: a behaviour's
// source is real code, a flow's text is real graph lines. Words in <angle brackets> stand for an id of this scene
// (a uuid from list_scene, or an id an earlier step answered). A step of plain words is a note.
// LIBRARY FIRST: a value worked out of other values, a timer, a pickup or a count is a library node (std/...);
// a behaviour is for rules and state the library has no node for; a script of one's own comes last.
// EDGES STAY IN ONE GRAPH: a behaviour made without a target lives in the scene graph, so every node wired to it
// goes in the scene graph too (an object is named there with an Object Selector).

export const RECIPE_RULE =
	'Library first: a value worked out of other values, a timer, a pickup or a count is a library node (describe_node_types {search}; its id is the type, "std/timer"). Rules, state, scoring and rounds the library has no node for: a behaviour (one JS module, replicated, late joiners get its state). Nodes wire it and show it (an event into a behaviour input, a behaviour output into Visibility / HUD Text / Set Game State). Edges stay in one graph: a behaviour lives in the scene graph, so the nodes wired to it go there too, with an Object Selector naming the object. A VALUE (latch, gate, compare) never fires an event input: an action needs an event.';

/** @typedef {{ call: string, args: Record<string, any>, note?: string }} RecipeCall a tool call: `args` is what to send */
/** @typedef {{name: string, when: string, steps: (RecipeCall | string)[], rule?: false, module?: string}} Recipe `rule: false` = not a behaviour / nodes build (the rule is left out of its answer); `module` = its node types are that module's */

/** @param {string[]} lines */
const code = (...lines) => lines.join('\n');

/** @type {Recipe[]} */
export const RECIPES = [
	{
		name: 'pause-key',
		when: 'P pauses, P again resumes (any key toggling two actions)',
		steps: [
			{
				call: 'create_behaviour',
				args: {
					name: 'PauseKey',
					source: code(
						'export default behaviour({',
						"  name: 'PauseKey',",
						'  state: { paused: false },',
						"  inputs: ['pressed'],",
						"  outputs: ['pause', 'resume'],",
						'  on: {',
						"    pressed() { this.state.paused = !this.state.paused; this.emit(this.state.paused ? 'pause' : 'resume'); }",
						'  }',
						'});'
					)
				},
				note: 'its answer names the node it made: created[0].id is <behaviour> below'
			},
			{
				call: 'create_flow_nodes',
				args: {
					graph: 'scene',
					text: code('k = keypress {code: "KeyP"}', 'p = setgamestate {state: "paused"}', 'r = setgamestate {state: "playing"}', 'k -> <behaviour>.pressed', '<behaviour>.pause -> p.trigger', '<behaviour>.resume -> r.trigger')
				}
			},
			'NOT latch -> setgamestate: a latch fires on every change (pause AND resume both fire); a gate or a compare never fires'
		]
	},
	{
		name: 'shared-toggle',
		when: 'a button switches a lamp off / on for everybody',
		steps: [
			{
				call: 'create_flow_nodes',
				args: { graph: '<button uuid>', text: code('c = onclick', 'l = latch {initial: true}', 's = lightswitch {target: "<lamp uuid>"}', 'c -> l.toggle', 'l -> s.on') },
				note: 'all three in the BUTTON\'s graph (edges stay in one graph); visibility {target, on} in place of lightswitch shows and hides an object'
			},
			'keep the click SHARED (no Per-player on it): every person sees one lamp, and a press from anyone flips it for all'
		]
	},
	{
		name: 'pickup',
		when: 'walk into a coin: it disappears for everyone, the walker gets the point',
		steps: [
			// gaps-tools-2: the kit takes the coin on touch by itself (no sensor, so no set_physics and no Physics tools switch)
			{
				call: 'create_flow_nodes',
				args: { graph: '<coin uuid>', text: 'c = kit-pickups-collect {score: 1}' },
				note: 'each person keeps a score of their own: this one node takes the coin on touch (no sensor or physics needed), hides it for everybody and gives the taker the point'
			},
			'the win: w = kit-pickups-allCollected (scene graph) pulses when the last pickup is taken. The flag or exit that ends the level is a pickup with goal: true (c = kit-pickups-collect {goal: true}): it pulses kit-pickups-goalCollected, not kit-pickups-collected, and is not counted among the coins',
			{
				call: 'create_hud',
				args: { screens: [{ name: 'Coins', showWhile: 'playing', elements: [{ kind: 'text', text: 'Coins: 0', anchor: 'top-left', x: 20, y: 20 }] }] },
				note: 'its answer names the text element: elements[0].id is <hud text id> below (the connector calls this tool hud {action: "create", create: {screens}})'
			},
			{ call: 'create_flow_nodes', args: { graph: 'scene', text: code('m = kit-score-mine', 'h = hudtext {element: "<hud text id>", format: "Coins: {v}"}', 'm -> h.value') } },
			{
				call: 'create_flow_nodes',
				args: {
					graph: 'scene',
					text: code(
						's1 = objectselector {selected: "<coin 1 uuid>"}',
						'e1 = onenter {who: "player"}',
						'p1 = std/pickup',
						'v1 = visibility {target: "<coin 1 uuid>"}',
						't = std/tally {params: {points: 10}}',
						'h = hudtext {element: "<hud text id>", format: "Team: {v}"}',
						's1 -> e1.filter',
						'e1 -> p1.take',
						'p1.free -> v1.on',
						'p1.taken -> t.a',
						't.score -> h.value'
					)
				},
				note: 'INSTEAD of the two kit nodes, when the whole team shares one count: a library Pickup per coin (s2, e2, p2, v2 into t.b, and so on up to t.h) and one Tally. t.done fires when the last coin is taken; a pulse into p1.reset puts a coin back'
			}
		]
	},
	{
		// gaps-logic-nodes: the walk-up trigger, the door that opens once, "all steps done" and the turntable
		name: 'walk-up',
		when: 'something happens when the player comes near: a door opens once, a story point shows, an ending after all points are found',
		steps: [
			{
				call: 'create_flow_nodes',
				args: { graph: '<door uuid>', text: code('a = onarea {radius: 3, once: true}', 'r = rotateto {axis: "y", angle: 100, duration: 1.2}', 'a -> r.trigger') },
				note: 'in the DOOR\'s graph: On Enter Area fires when a player walks within radius metres of the door (no Sensor, no physics); once: true = only the first time in each Play. Any action takes its place: announce, playanim, a.out -> <behaviour>.hit'
			},
			{
				call: 'create_flow_nodes',
				args: {
					graph: 'scene',
					text: code(
						's1 = objectselector {selected: "<point 1 uuid>"}',
						's2 = objectselector {selected: "<point 2 uuid>"}',
						'a1 = onarea {radius: 2}',
						'a2 = onarea {radius: 2}',
						'p = onplaystart',
						'q = std/objectives',
						'n = announce {text: "All found!"}',
						's1 -> a1.a',
						's2 -> a2.a',
						'a1 -> q.step1',
						'a2 -> q.step2',
						'p -> q.reset',
						'q.done -> n.trigger'
					)
				},
				note: 'all of these, in any order: Objectives remembers each step pulse (up to step8; a click, a Dialogue node\'s end pulse or a true / false value works too), q.done fires when the last wired step is done, q.done1.. and q.count / q.left feed a HUD. On Play start -> reset starts every Play clean'
			},
			'a true / false VALUE (proximity, a compare, a latch) into an input that needs a pulse: put w = std/whentrue between them (v -> w.value, w.on -> x.trigger; w.off fires when it turns false)',
			'a slow showroom spin is one node in the object\'s graph: t = turntable {seconds: 12} (reverse: true turns the other way; put it on a group to turn everything in it)',
			'a talk that branches on an earlier choice: set_dialogue lines take if: "bread = 1" (script: "[if bread = 1] Aldric: Thanks!")'
		]
	},
	{
		name: 'race',
		when: 'a race: gates passed in order, laps, a clock that counts up and stops at the finish, a best time, a kart to drive',
		steps: [
			'create_objects the gates along the track first (an arch or two posts each), in the order they are driven; the last one is the finish line',
			{
				call: 'create_flow_nodes',
				args: { graph: '<gate 1 uuid>', text: 'g = kit-race-gate {order: 1, radius: 4}' },
				note: 'once per gate, in that gate\'s own graph, order 1, 2, 3 and so on. A player within radius metres passes it; a gate out of order counts nothing; a passed gate is where that player respawns'
			},
			{
				call: 'create_hud',
				args: { screens: [{ name: 'Race', showWhile: 'playing', elements: [{ kind: 'text', text: '0:00.00', anchor: 'top-center', x: 0, y: 20 }, { kind: 'text', text: 'Best 0:00.00', anchor: 'top-right', x: 20, y: 20 }] }] },
				note: 'its answer names the text elements: <time text id> and <best text id> below (the connector calls this tool hud {action: "create", create: {screens}})'
			},
			{
				call: 'create_flow_nodes',
				args: {
					graph: 'scene',
					text: code(
						's = kit-race-start {laps: 3, win: true}',
						't = kit-race-time',
						'h = hudtext {element: "<time text id>", format: "{t}"}',
						't -> h.value',
						'b = kit-race-best',
						'hb = hudtext {element: "<best text id>", format: "Best {t}"}',
						'b -> hb.value'
					)
				},
				note: 'Start race left unwired only sets the rules: each player\'s clock starts on their own Play press. {t} shows seconds as 1:05.32. kit-race-lap, kit-race-laps, kit-race-lapTime and the events kit-race-finish / kit-race-lapDone are there for more'
			},
			{ call: 'set_play_camera', args: { mode: 'kart', topSpeed: 18 }, note: 'the player drives (gas, brake, steer); leave this step out for a foot race' }
		]
	},
	{
		name: 'chase-wall',
		when: 'a storm, smoke or an avalanche that hunts the players along a course (a flight, a run, a race), with what they see and hear of it',
		steps: [
			'make a Path object along the course, from the start to the end (the wall comes from behind its first point)',
			{
				call: 'create_flow_nodes',
				args: {
					graph: 'scene',
					text: code(
						'p = objectselector {selected: "<path uuid>"}',
						'w = kit-chase-start {kind: "storm", speed: 26, start: 230, near: 45, far: 250, back: 190, mercy: 0.5}',
						'p -> w.path'
					)
				},
				note: 'left unwired it starts behind the players at the first Play press; wire an event into trigger to start it again. speed: a little under the player\'s own (metres per second). Whom it catches goes back to the start or the last race gate'
			},
			{
				call: 'create_flow_nodes',
				args: {
					graph: '<uuid of the object that shows the wall>',
					text: code('f = kit-chase-front', 'one = number {value: 1}', 'm = moveto {space: "world"}', 'f -> m.to', 'one -> m.amount')
				},
				note: 'the wall has no look of its own: this carries a wide dark object (or a group with rain and a Wind Zone) with it. kit-chase-dark, kit-chase-sound, kit-chase-gust, kit-chase-bits and kit-chase-shake say how much of it this player should see, hear and feel; kit-chase-gap is the distance for a meter; kit-chase-caught is the event'
			}
		]
	},
	{
		name: 'mist-and-sunbeams',
		when: 'depth and mood in a landscape or a hall: a bank of mist over water or in a valley, sunbeams through a gap or a window, the cone of a lamp',
		steps: [
			'set_look a low sun first: mist glows when you look towards it, sunbeams follow it; then create_objects one small object where the mist or the light should be (its middle for mist, the gap for beams)',
			{
				call: 'create_flow_nodes',
				args: { graph: '<uuid of the object in the mist>', text: code('m = mistbank {width: 60, height: 6, depth: 25, amount: 0.5, drift: 0.6}') },
				note: 'metres. Several thin banks one behind the other give more depth than one thick bank'
			},
			{
				call: 'create_flow_nodes',
				args: { graph: '<uuid of the object in the gap>', text: code('b = lightbeam {from: "sun", rays: 6, length: 40, width: 3, area: 14, strength: 0.4}') },
				note: 'a lamp instead: from: "object", rays: 1, spread: 0.5 shines straight down from the object; turn the object to aim it'
			}
		]
	},
	{
		name: 'once-per-round',
		when: 'a star lights once per round (a second click does nothing), and a new round makes it dark again',
		steps: [
			'create_objects a glow for each star first (a slightly bigger emissive sphere at the star)',
			{
				call: 'create_flow_nodes',
				args: { graph: '<star uuid>', text: code('c = onclick', 'l = latch {initial: false, perRound: true}', 'v = visibility {target: "<glow uuid>", on: false}', 'c -> l.set', 'l -> v.on') },
				note: 'once per star, in that star\'s graph. perRound: true is "Reset each round"'
			},
			'how many are lit: with the latches in ONE graph (the scene graph, each On Click behind an Object Selector), wire them into a library Tally: t = std/tally, l1 -> t.a, l2 -> t.b, t.count -> a hudtext value, t.done when all are lit. A score with rules of its own is a behaviour (on.starTaken() { this.state.stars++ })'
		]
	},
	{
		name: 'zone-damage',
		when: 'standing in spikes drains health, at 0 health the player respawns',
		steps: [
			{ call: 'set_physics', args: { updates: [{ uuid: '<spikes uuid>', sensor: true }] }, note: 'On Enter / On Exit fire only for SENSORS' },
			{
				call: 'create_hud',
				args: { screens: [{ name: 'Health', showWhile: 'playing', elements: [{ kind: 'bar', anchor: 'top-left', x: 20, y: 20, w: 240, h: 20, min: 0, max: 100, value: 100 }] }] },
				note: 'elements[0].id of its answer is <bar id> below (the connector calls this tool hud {action: "create", create: {screens}})'
			},
			{
				call: 'create_behaviour',
				args: {
					name: 'PlayerHealth',
					source: code(
						'export default behaviour({',
						"  name: 'PlayerHealth',",
						'  state: { hp: 100, on: false },',
						"  inputs: ['enter', 'exit'],",
						"  outputs: ['hp', 'died'],",
						'  on: {',
						"    enter() { if (!this.state.on) { this.state.on = true; this.after(0.25, 'tick'); } },",
						'    exit() { this.state.on = false; }',
						'  },',
						'  tick() {',
						'    if (!this.state.on) return;',
						'    this.state.hp = Math.max(0, this.state.hp - 5);',
						"    if (!this.state.hp) { this.state.hp = 100; this.state.on = false; this.emit('died'); return; }",
						"    this.after(0.25, 'tick');",
						'  }',
						'});'
					)
				},
				note: 'health that drains over time is state with a rule: code. created[0].id of its answer is <behaviour> below'
			},
			{
				call: 'create_flow_nodes',
				args: {
					graph: 'scene',
					text: code(
						's = objectselector {selected: "<spikes uuid>"}',
						'e = onenter {who: "player"}',
						'x = onexit {who: "player"}',
						'b = hudbar {element: "<bar id>"}',
						'r = kit-levels-respawn',
						's -> e.filter',
						's -> x.filter',
						'e -> <behaviour>.enter',
						'x -> <behaviour>.exit',
						'<behaviour>.hp -> b.value',
						'<behaviour>.died -> r.trigger'
					)
				},
				note: 'the behaviour is in the scene graph, so the On Enter goes there too; its filter names the spikes'
			}
		]
	},
	{
		// agent-tool-gaps (2): script-then-wire was 0 of 32 in the tool-map sequences (the trigger went in another graph)
		name: 'touch-behaviour',
		when: 'walking into an object fires a behaviour input (a button, a pressure plate, a trap)',
		steps: [
			{
				call: 'create_behaviour',
				args: {
					name: 'Counter',
					target: '<button uuid>',
					source: code(
						'export default behaviour({',
						"  name: 'Counter',",
						'  state: { hits: 0 },',
						"  inputs: ['hit'],",
						"  outputs: ['hits'],",
						'  on: {',
						"    hit() { this.state.hits++; this.emit('hits', this.state.hits); }",
						'  }',
						'});'
					)
				},
				note: 'made ON the button (target): its node is in the BUTTON\'s graph. created[0].id of its answer is <behaviour> below'
			},
			{ call: 'set_physics', args: { updates: [{ uuid: '<button uuid>', sensor: true }] }, note: 'On Enter fires only for a SENSOR' },
			{
				call: 'create_flow_nodes',
				args: { graph: '<button uuid>', text: code('e = onenter {who: "player"}', 'e -> <behaviour>.hit') },
				note: 'the graph the behaviour is in; an On Enter in an object\'s graph watches that object'
			},
			{
				call: 'create_flow_nodes',
				args: { graph: 'scene', text: code('s = objectselector {selected: "<button uuid>"}', 'e = onenter {who: "player"}', 's -> e.filter', 'e -> <behaviour>.hit') },
				note: 'INSTEAD of the step before, when the behaviour was made with no target: it is in the scene graph, so the trigger goes there'
			}
		]
	},
	{
		name: 'remembered-state',
		when: 'clicked lanterns stay lit, and someone joining later sees exactly the lit ones',
		steps: [
			'create_objects a glow sphere at each lantern first (emissive)',
			{
				call: 'create_flow_nodes',
				args: { graph: '<lantern uuid>', text: code('c = onclick', 'p = std/pickup', 'v = visibility {target: "<glow uuid>", on: false}', 'c -> p.take', 'p.taken -> v.on') },
				note: 'once per lantern, in that lantern\'s graph. The library Pickup remembers the click on every device, and a late joiner reads the same; a pulse into p.reset makes it dark again'
			},
			{
				call: 'create_behaviour',
				args: {
					name: 'Lanterns',
					source: code(
						'export default behaviour({',
						"  name: 'Lanterns',",
						'  state: { lit1: false, lit2: false, lit3: false },',
						"  inputs: ['click1', 'click2', 'click3'],",
						"  outputs: ['lit1', 'lit2', 'lit3'],",
						'  on: {',
						'    click1() { this.state.lit1 = true; },',
						'    click2() { this.state.lit2 = true; },',
						'    click3() { this.state.lit3 = true; }',
						'  }',
						'});'
					)
				},
				note: 'INSTEAD, when what is remembered has a rule (an order, a limit, a code to match): behaviour STATE also reaches a late joiner'
			},
			{
				call: 'create_flow_nodes',
				args: {
					graph: 'scene',
					text: code('c = onclick', 'p = objectselector {selected: "<lantern 1 uuid>"}', 'v = visibility {target: "<glow 1 uuid>", on: false}', 'c -> p', 'c -> <behaviour>.click1', '<behaviour>.lit1 -> v.on')
				},
				note: 'the wiring for that behaviour, once per lantern (click2 / lit2, and so on), in the scene graph where it lives'
			}
		]
	},
	{
		// LIB-05: library first. The six value nodes an agent reached for most (math, compare, gate, select, maprange,
		// random) and the three game nodes (timer, pickup, tally) are library nodes; a script of one's own comes last.
		// agent-std-library.test.cjs replays these steps.
		name: 'library-value',
		when: 'a number or a yes / no worked out of other values: scale or clamp a speed, compare a score, pick one of two, map a range, a random number everyone shares, a countdown',
		rule: false,
		steps: [
			{ call: 'describe_node_types', args: { search: 'map range' }, note: 'or "clamp", "compare", "pick one", "random number", "timer", "count": a result with library is a ready node; its card names its inputs, outputs and params' },
			{
				call: 'create_flow_nodes',
				args: { graph: '<graph>', text: code('s = slider {min: 0, max: 10}', 'm = std/maprange {params: {inMin: 0, inMax: 10, outMin: 0, outMax: 3}}', 'r = spin {axis: "y"}', 's -> m.a', 'm.out -> r.speed') },
				note: 'the library id is the type; wire by the socket names on its card'
			},
			{
				call: 'create_flow_nodes',
				args: { graph: '<graph>', text: 'm = std/math {params: {op: "mul"}, values: {b: 2}}' },
				note: 'params set it, values give an input that has no wire. A third input of Math or Gate (c to h) joins in once it has a wire or a value. An old name (math, compare, gate, select, maprange, random) places the same library node'
			},
			{
				call: 'create_flow_nodes',
				args: { graph: 'scene', text: code('k = keypress {code: "KeyG"}', 't = std/timer {params: {seconds: 30}}', 'h = hudtext {element: "<hud text id>", format: "Time: {v}"}', 'e = setgamestate {state: "lost"}', 'k -> t.start', 't.left -> h.value', 't.done -> e.trigger') },
				note: 'a countdown everyone shares: the library Timer gives left, progress, on and a done pulse'
			},
			'the scene keeps its own copy of each module (the same result on every device); a newer version is never taken on its own: update_flow_nodes {library_update: {}} moves the scene when you ask',
			{
				call: 'create_flow_nodes',
				args: { graph: '<graph>', text: 'd = script {code: "export default node({\\n  name: \\"Double\\",\\n  inputs: { a: { type: \\"number\\", value: 0 } },\\n  outputs: { out: { type: \\"number\\" } },\\n  eval(inputs) { return { out: inputs.a * 2 }; }\\n});"}' },
				note: 'only when no result fits: a script node whose code is ONE node({ inputs, outputs, params, eval }) module'
			}
		]
	},
	{
		// edit-mesh-hints: mesh-fix-injected (an extrude made before the model arrived) was the hardest mesh sequence of the
		// tool-map runs. The unit layer replays these steps on a real mesh (editMeshHints.test.js).
		name: 'undo-extrude',
		when: 'an extrude went on the wrong face or the wrong way (yours, or one made before you came)',
		rule: false,
		steps: [
			'your own last call: history {action: "undo"} takes it back. An edit_mesh answer carries changed (size before and after), so a wrong extrude shows at once',
			'someone else\'s, or an older one: repair the mesh. edit_mesh {object: "<uuid>", summary: true} gives its size and its faces by direction: the side that stands out too far is the extruded cap, and how far = the size now minus the size it should have',
			'edit_mesh {object: "<uuid>", select: {normal: "bottom"}, ops: [{op: "move", distance: -1}, {op: "repair"}]}: the cap goes back by that distance (negative = against its normal) and repair removes the flattened side walls. changed then says "shorter by 1 m" and the face count is the old one',
			'then the extrude that was meant: edit_mesh {object: "<uuid>", select: {normal: "top"}, ops: [{op: "extrude", distance: 1}]}',
			'NOT a second extrude with a negative distance: it adds another band of faces inside the mesh'
		]
	},
	{
		// parametric-part-12: the Parametric modelling module's parts (the agent found the 1.1 node only when told)
		name: 'parametric-part',
		// made by a module (Parametric modelling), not built in
		module: 'parametric-modelling',
		when: 'a solid part with exact sizes, holes, bevels or a shell (a mug, a bolt, a pipe, a frame, a table leg): a real object rebuilt from a recipe',
		rule: false,
		steps: [
			{
				call: 'create_part',
				args: { name: 'Mug', recipe: 'cyl 0.4 0.9 48 | union torus 0.22 0.05 rot 90 0 0 at 0.45 0 0 | cut cyl 0.35 0.9 48 at 0 0.08 0', position: [0, 0, 0] },
				note: 'needs the Parametric modelling module (Modules). Recipes are Y-up: a shape (box w h d, sphere r, cyl r h, cone r1 r2 h, torus R r, pipe ro ri h) with at x y z / rot x y z, then steps after |: bevel w [segs], shell t, cut|union|intersect <shape>, move, rotate, scale, mirror x|y|z, array n dx dy dz, subsurf n [crease], unwrap, decimate keep, inset w; off before a step keeps it in the recipe but switched off; cyl/cone axis word x|y|z. Code with ( ) is raw Sculta script, Z-up. template: mug | bolt | pipe | frame | table leg | blank box instead of recipe'
			},
			'the answer has the uuid and a status: triangles, closed or NOT closed, size and world bounds (check it there, no screenshot needed). It is a real object: move it with update_objects, paint it, list_scene shows it with its recipe',
			{ call: 'set_geometry', args: { updates: [{ uuid: '<part uuid>', recipe: 'cyl 0.45 1 48 | cut cyl 0.4 1 48 at 0 0.08 0' }] }, note: 'rebuilds the same object in place (same uuid and transform), one undo step' },
			'set_geometry {uuid, parametric: "convert"} makes it a normal editable mesh (the recipe stays with it); "restore" rebuilds it from the recipe. Exports (STEP, 3MF, STL) are the person\'s Inspector buttons',
			'at play time a Set part value node changes one number of a part\'s recipe (a lid opening, a bar growing): create_flow_nodes "s = setpartvalue {part: \"<uuid>\", index: 1, value: 0.5}" fed by a trigger',
			'templates: bolt "cyl 0.18 0.12 6 | bevel 0.01 | move 0 0.56 0 | union cyl 0.08 1 24", pipe "pipe 0.3 0.25 2 | rotate 0 0 90", frame "box 1 1.4 0.06 | cut box 0.8 1.2 0.2 | bevel 0.01 2", table leg "cone 0.05 0.035 0.72 24 | union box 0.14 0.06 0.14 at 0 0.33 0"'
		]
	}
];

/** was a recipe asked for? (`recipe: ""` and `recipe: true` ask for the list) @param {any} args */
export const wantsRecipe = (args) => !!args && typeof args === 'object' && args.recipe !== undefined && args.recipe !== false && args.recipe !== null;

/** a step as one line of words (tests and logs read recipes this way) @param {RecipeCall | string} step */
export const stepText = (step) => (typeof step === 'string' ? step : step.call + ' ' + JSON.stringify(step.args) + (step.note ? ' (' + step.note + ')' : ''));

/**
 * what_can_you_do {recipe}: '' / true = the list (name + when), a name = that recipe's steps.
 * @param {any} which @param {string} [gap] flow-text-newlines: why create_behaviour is not in the caller's tools (none = it is) @returns {any}
 */
export function recipeAnswer(which, gap) {
	const name = typeof which === 'string' ? which.trim().toLowerCase() : '';
	const note = gap ? behaviourGapNote(gap) : null;
	if (!name)
		return { rule: RECIPE_RULE, recipes: RECIPES.map((r) => ({ name: r.name, when: r.when })), next: 'pass recipe:"<name>" for its steps', ...(note ? { note } : {}) };
	const r = RECIPES.find((x) => x.name === name);
	if (!r) return { error: 'no recipe "' + String(which).slice(0, 40) + '". Recipes: ' + RECIPES.map((x) => x.name).join(', ') };
	const names = note && r.steps.some((s) => typeof s !== 'string' && s.call === 'create_behaviour');
	return {
		recipe: r.name,
		when: r.when,
		steps: r.steps,
		how: 'a step with call is a tool call: send its args as they are, with each <name> replaced by that id of this scene; a step of words is a note',
		...(r.rule === false ? {} : { rule: RECIPE_RULE }),
		...(names ? { note } : {})
	};
}

/**
 * flow-text-newlines: a recipe answer to a caller whose tools lack create_behaviour says so, instead of sending it to a
 * tool it does not have ("unknown tool create_behaviour" in the tool-map runs).
 * @param {string} gap the missingTools reason for create_behaviour
 */
export function behaviourGapNote(gap) {
	return /^loading\b/.test(gap)
		? 'create_behaviour is not in your tools yet (code behaviours are still loading in this page): list the tools again in a moment, then follow the steps'
		: 'create_behaviour is not in your tools here (' + gap + '): do the rule part with a script node (create_flow_nodes) instead, and wire it the same way';
}
