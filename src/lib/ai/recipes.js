// 2.0-n3b step 3 — SHORT RECIPES (six, + touch-behaviour from agent-tool-gaps), from the tasks the N3a agents failed (tools/agent/eval). A LEAF (data only):
// describe_node_types {recipe} hands them out, and tools/agent/eval/controls-recipes.json replays each one, step by
// step, against the eval task it was written for (`npm run eval:recipes` in tools/agent) — a recipe that stops working
// there is a red, not a stale doc. EDGES STAY IN ONE GRAPH: a behaviour made without a target lives in the scene graph,
// so every node wired to it goes in the scene graph too (an object is named there with an Object Selector).
//
// The rule they all follow: RULES, STATE, SCORING, ROUNDS -> a behaviour (one JS module, run on the authority,
// replicated, late joiners get its state); WIRING, TRIGGERS, WHAT TO SHOW -> nodes (On Click / On Enter / On Key into
// the behaviour's inputs, its outputs into Visibility / HUD Text / Set Game State).

export const RECIPE_RULE =
	'Behaviour for rules, state, scoring and rounds (one JS module, replicated, late joiners get its state); nodes for wiring, triggers and what to show (an event into a behaviour input, a behaviour output into Visibility / HUD Text / Set Game State). Edges stay in one graph: a behaviour lives in the scene graph, so the nodes wired to it go there too, with an Object Selector naming the object. A VALUE (latch, gate, compare) never fires an event input: an action needs an event.';

/** @typedef {{name: string, when: string, steps: string[], rule?: false}} Recipe `rule: false` = not a behaviour / nodes build (the rule is left out of its answer) */

/** @type {Recipe[]} */
export const RECIPES = [
	{
		name: 'pause-key',
		when: 'P pauses, P again resumes (any key toggling two actions)',
		steps: [
			'create_behaviour PauseKey: state {paused: false}, inputs ["pressed"], outputs ["pause", "resume"], on.pressed() { this.state.paused = !this.state.paused; this.emit(this.state.paused ? "pause" : "resume"); }',
			'create_flow_nodes scene: k = keypress {code: "KeyP"}; p = setgamestate {state: "paused"}; r = setgamestate {state: "playing"}; k -> <behaviour>.pressed; <behaviour>.pause -> p.trigger; <behaviour>.resume -> r.trigger',
			'NOT latch -> setgamestate: a latch fires on every change (pause AND resume both fire); a gate/compare never fires'
		]
	},
	{
		name: 'shared-toggle',
		when: 'a button switches a lamp off / on for everybody',
		steps: [
			'create_flow_nodes <button uuid>: c = onclick; l = latch {initial: true}; s = lightswitch {target: "<lamp uuid>"} (or visibility); c -> l.toggle; l -> s.on (all three in the BUTTON\'s graph: edges stay in one graph)',
			'keep the click SHARED (no Per-player on it): every person sees one lamp, and a press from anyone flips it for all'
		]
	},
	{
		name: 'pickup',
		when: 'walk into a coin: it disappears for everyone, the walker gets the point',
		steps: [
			'set_physics {uuid: <coin>, sensor: true}',
			'create_flow_nodes <coin uuid>: c = kit-pickups-collect {score: 1} (touch on: walking over it takes it; hide on: it hides while taken, for everybody; the taker gets the point)',
			'per-person count on screen: hud {action: "create"} with a text element, then create_flow_nodes scene: m = kit-score-mine; h = hudtext {element: "<hud text id>", format: "Coins: {v}"}; m -> h.value'
		]
	},
	{
		name: 'once-per-round',
		when: 'a star lights once per round (a second click does nothing), and a new round makes it dark again',
		steps: [
			'create_objects a glow for each star (a slightly bigger emissive sphere at the star), then create_flow_nodes <star uuid>: c = onclick; l = latch {initial: false, perRound: true}; v = visibility {target: "<glow uuid>", on: false}; c -> l.set; l -> v.on (perRound: true is "Reset each round")',
			'count them in a behaviour (on.starTaken({by}) { this.state.stars++ }) or kit-score: a Latch is per-round state, the score is the rule'
		]
	},
	{
		name: 'zone-damage',
		when: 'standing in spikes drains health, at 0 health the player respawns',
		steps: [
			'set_physics {uuid: <spikes>, sensor: true} (On Enter / On Exit fire only for SENSORS); hud {action: "create"} with a bar element (min 0, max 100)',
			'create_behaviour PlayerHealth: state {hp: 100, on: false}, inputs ["enter", "exit"], outputs ["hp", "died"], on.enter() { if (!this.state.on) { this.state.on = true; this.after(0.25, "tick"); } }, on.exit() { this.state.on = false; }, tick() { if (!this.state.on) return; this.state.hp = Math.max(0, this.state.hp - 5); if (!this.state.hp) { this.state.hp = 100; this.state.on = false; this.emit("died"); return; } this.after(0.25, "tick"); }',
			'create_flow_nodes scene: s = objectselector {selected: "<spikes uuid>"}; e = onenter {who: "player"}; x = onexit {who: "player"}; b = hudbar {element: "<bar id>"}; r = kit-levels-respawn; s -> e.filter; s -> x.filter; e -> <behaviour>.enter; x -> <behaviour>.exit; <behaviour>.hp -> b.value; <behaviour>.died -> r.trigger (the behaviour is in scene, so the On Enter goes there too; its filter names the spikes)'
		]
	},
	{
		// agent-tool-gaps (2): script-then-wire was 0 of 32 in the tool-map sequences (the trigger went in another graph)
		name: 'touch-behaviour',
		when: 'walking into an object fires a behaviour input (a button, a pressure plate, a trap)',
		steps: [
			'create_behaviour Counter {target: "<button uuid>"}: state {hits: 0}, inputs ["hit"], outputs ["hits"], on.hit() { this.state.hits++; this.emit("hits", this.state.hits); } (made ON the button: its node is in the BUTTON\'s graph)',
			'set_physics {updates: [{uuid: <button uuid>, sensor: true}]} (On Enter fires only for a SENSOR)',
			'create_flow_nodes <button uuid>: e = onenter {who: "player"}; e -> <behaviour>.hit (the graph the behaviour is in; an On Enter in an object\'s graph watches that object)',
			'a behaviour made with no target is in the scene graph: then create_flow_nodes scene: s = objectselector {selected: "<button uuid>"}; e = onenter {who: "player"}; s -> e.filter; e -> <behaviour>.hit'
		]
	},
	{
		name: 'remembered-state',
		when: 'clicked lanterns stay lit, and someone joining later sees exactly the lit ones',
		steps: [
			'create_behaviour Lanterns: state {lit1: false, lit2: false, lit3: false}, inputs ["click1", "click2", "click3"], outputs ["lit1", "lit2", "lit3"], on.click1() { this.state.lit1 = true } (…2, 3)',
			'create_objects a glow sphere at each lantern (emissive), then for each lantern n, create_flow_nodes scene (the behaviour\'s graph): c = onclick; p = objectselector {selected: "<lantern n uuid>"}; v = visibility {target: "<glow n uuid>", on: false}; c -> p; c -> <behaviour>.clickN; <behaviour>.litN -> v.on (behaviour STATE replicates to a late joiner; a node chain re-derives from the trigger log)'
		]
	},
	{
		// LIB-05: library first. The six value nodes an agent reached for most (math, compare, gate, select, maprange,
		// random) are library nodes; a script of one's own comes last. agent-std-library.test.cjs replays these steps.
		name: 'library-value',
		when: 'a number or a yes / no worked out of other values: scale or clamp a speed, compare a score, pick one of two, map a range, a random number everyone shares',
		rule: false,
		steps: [
			'describe_node_types {search: "clamp"} (or "compare", "pick one", "map range", "random number"): a result with `library` is a ready node; its card names its inputs, outputs and params',
			'create_flow_nodes <graph>: s = slider {min: 0, max: 10}; m = std/maprange {params: {inMin: 0, inMax: 10, outMin: 0, outMax: 3}}; r = spin {axis: "y"}; s -> m.a; m.out -> r.speed (the library id is the type; wire by the socket names on its card)',
			'set it with data {params: {…}, values: {<input name>: …}}: m = std/math {params: {op: "mul"}, values: {b: 2}}. A third input of Math or Gate (c to h) joins in once it has a wire or a value',
			'the scene keeps its own copy of the module (the same result on every device); a newer version is never taken on its own: update_flow_nodes {library_update: {}} moves the scene when you ask',
			'only when no result fits: a script node whose code is ONE node({ inputs, outputs, params, eval }) module'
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
	}
];

/**
 * describe_node_types {recipe}: '' / true = the list (name + when), a name = that recipe's steps.
 * @param {any} which @param {string} [gap] flow-text-newlines: why create_behaviour is not in the caller's tools (none = it is) @returns {any}
 */
export function recipeAnswer(which, gap) {
	const name = typeof which === 'string' ? which.trim().toLowerCase() : '';
	const note = gap ? behaviourGapNote(gap) : null;
	if (!name)
		return { rule: RECIPE_RULE, recipes: RECIPES.map((r) => ({ name: r.name, when: r.when })), next: 'pass recipe:"<name>" for its steps', ...(note ? { note } : {}) };
	const r = RECIPES.find((x) => x.name === name);
	if (!r) return { error: 'no recipe "' + String(which).slice(0, 40) + '". Recipes: ' + RECIPES.map((x) => x.name).join(', ') };
	const names = note && r.steps.some((s) => /\bcreate_behaviour\b/.test(s));
	return { recipe: r.name, when: r.when, steps: r.steps, ...(r.rule === false ? {} : { rule: RECIPE_RULE }), ...(names ? { note } : {}) };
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
