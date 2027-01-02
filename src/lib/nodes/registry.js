// 2.0 N1 — THE NODE DEFINITION REGISTRY. A core node type used to live in four places that had to
// agree by hand: its palette entry (nodeCatalog.js), its card (Nodes.svelte CORE_NODE_TYPES), its
// socket types (flowSockets OUTPUT / INPUT / OUTPUT_HANDLES) and its value (a case in flowRuntime's
// evalNodeBody switch) — "a new node type has TWO registries and only one of them complains" (B7).
// Now ONE definition per type, one file per palette group (`families/<group>.js`, palette order =
// file order), and the four places are GENERATED from it (`index.js`). A definition missing a
// required half fails `npm run build` (the `node-registry-check` plugin in vite.config.ts runs
// `registryErrors`), not silently at run time.
//
// A pure LEAF (imports nothing): the shapes, the split of a definition into its palette SPEC and its
// runtime halves, and the checks. The tick model does not change: `eval` is the old case body,
// handed the same locals (`x`) and flowRuntime's helpers (`rt`).

/**
 * A1: `kind: 'text'` is a free-text param. It writes on COMMIT (change/blur),
 * never per keystroke — a node edit replicates the whole node, so an input-time
 * write is one broadcast per character. `placeholder`/`maxLength` are hints for it.
 *
 * 21-B B6: `inputs` declares NAMED target sockets (trigger, force, target…) and
 * `inputLabels` gives one a friendlier label than its wire name. A spec with
 * `inputs` renders its sockets as labelled ROWS instead of by pixel offset.
 * 21-F2: `label` is optional and the KEY is still the default, because a key like
 * `initial` or `invert` reads perfectly well on a card. It exists for the ones that do
 * not — a flag whose meaning is a sentence ("reset each round") cannot be a camelCase
 * identifier without becoming a riddle.
 * 21-B B7: `note` is one line of prose the CARD renders under its rows. It exists for the
 * facts a socket label cannot carry and that get filed as bugs otherwise — "my peer does
 * not see it", "my copies vanished when I stopped the sim". HudNode had hand-rolled
 * exactly this for `hudscreen`; a spec field means the next such node needs no card of
 * its own to say its one important thing.
 * @typedef {{ key: string, kind: 'range' | 'select' | 'toggle' | 'text' | 'number' | 'color' | 'vector3' | 'code' | 'form', label?: string, doc?: string, group?: string, socket?: boolean, min?: number, max?: number, hardMin?: number, hardMax?: number, step?: number, options?: string[], placeholder?: string, maxLength?: number, showIf?: Record<string, string[]> }} NodeParam
 * @typedef {{ type: string, label: string, defaults: Record<string, any>, params?: NodeParam[], inputs?: string[], inputLabels?: Record<string, string>, note?: string, dataDocs?: Record<string, string | (Partial<NodeParam> & { default?: any })>, defaultsBy?: Record<string, Record<string, Record<string, any>>>, fresh?: Record<string, any>, hidden?: boolean }} NodeSpec
 */

/**
 * The old evalNodeBody locals, handed to a definition's `eval` unchanged.
 * @typedef {{ d: any, input: (handle: string, fallback: any) => any, time: number, ctx: any, allNodes: any[], allEdges: any[], seen: Set<any> }} EvalLocals
 * `rt` = flowRuntime's helper bag (a TYPE reference only: nothing here imports the runtime).
 * @typedef {(node: any, x: EvalLocals, rt: import('../flowRuntime.js').FlowRuntimeHelpers) => any} NodeEval
 */

/**
 * NODE-01: the locals of an effect's apply (applyAnimation's case), handed to a definition's `tick`: the target
 * object, its base pose, the node's resolved data (wired inputs already in), the effect clock and the tick context.
 * @typedef {{ object: any, base: any, data: any, time: number, ctx: any }} TickLocals
 * @typedef {(node: any, x: TickLocals, rt: import('../flowRuntime.js').FlowRuntimeHelpers) => void} NodeTick
 */

/**
 * NODE-01: the locals of an ACTION node's fire (a fresh trigger stamp), handed to its `fire.run`: the node's
 * resolved data (wired inputs already in), the stamp it fires on, the flow clock and the tick context.
 * `gate` says which runtime loop takes the stamp edge: `seen` = the game shell's (updateGameNodes: actionSeenAt,
 * so a fresh node never adopts an old stamp), `historic` = a HUD loop's own acted map + the history epoch,
 * `physics` = updatePhysicsActions (a rising trigger or a fresh stamp, refused while nothing simulates; `target` = the
 * resolved body; `continuous(data)` = it runs every tick the trigger is high instead, Set Velocity's mode;
 * `whole(data)` = it acts on the scene, so it runs with no `target` too).
 * The gate, its acted map and the loop order stay in the runtime; `run` is only what the node does.
 * @typedef {{ data: any, stamp: number, time: number, ctx: any, target?: string }} FireLocals
 * @typedef {{ gate: 'seen' | 'historic' | 'physics', continuous?: (data: any) => boolean, whole?: (data: any) => boolean, run: (node: any, x: FireLocals, rt: import('../flowRuntime.js').FlowRuntimeHelpers) => void }} NodeFire
 */

/**
 * NODE-01: what a HUD node says on its element at the throttled HUD publish (`hudState`): the node's resolved
 * data, its element id, what earlier nodes this pass already said on that element (`prev`), the flow clock
 * and the tick context. It returns the element's new entry, or undefined to say nothing.
 * @typedef {{ data: any, element: string, prev: any, time: number, ctx: any }} HudStateLocals
 * @typedef {(node: any, x: HudStateLocals, rt: import('../flowRuntime.js').FlowRuntimeHelpers) => any} NodeHudState
 */

/**
 * NODE-01 part A: the locals of an ACTION node's turn (updateCharNodes' loop), handed to `trigger.act`: the node's
 * resolved data, `fired(handle)` (did that handle just get a fresh, not-stale stamp; it consumes the stamp, so ask each
 * handle once and in the order the old body did), the clock and the tick context. One object refilled per call.
 * @typedef {{ data: any, fired: (handle: string) => boolean, time: number, ctx: any }} ActLocals
 * @typedef {(node: any, x: ActLocals, rt: import('../flowRuntime.js').FlowRuntimeHelpers) => void} NodeAct
 */

/**
 * NODE-01 part A: the event half of a node. `on` = the object event that pulses this SOURCE (fireObjectClick /
 * fireObjectGrab find their nodes by it); `check` = that fire site writes the "why did it fire" row (noteCheck);
 * `key` = a key-like source the input runtime fires on its edge: 'keyboard' matches `data.code` against a KeyboardEvent
 * code, 'gamepad' matches `data.button` against a 'Gamepad*' code; a held key re-stamps it, and that re-stamp counts as one
 * press (heldRestamp); `act` = an action node's
 * per-tick turn on its fresh handle stamps (the Character family); `push` = the PUSH state a wired pulse leaves in
 * the trigger log for this TARGET (nextTriggerLog), a function of (handle, stamp, held entry, the node, rt; the last two
 * for its params and the round rule): it returns the new entry, null to delete it, or undefined to leave the log as it is.
 * @typedef {{ on?: 'click' | 'grab', check?: true, key?: 'keyboard' | 'gamepad', act?: NodeAct, push?: (handle: string | null, t: number, held: { count: number, lastT: number } | undefined, node: any, rt: import('../flowRuntime.js').FlowRuntimeHelpers) => { count: number, lastT: number } | null | undefined }} NodeTrigger
 */

/**
 * NODE-01 part A: what a VALUE source does to an object it is wired to directly (through an Object Selector),
 * applyColors' old per-type branch: `base` is the object's animation base pose when it has one (write the scale
 * there, the effect pass applies it), else undefined.
 * @typedef {(source: any, object: any, base: any, rt: import('../flowRuntime.js').FlowRuntimeHelpers) => void} NodeDrive
 */

/**
 * NODE-01 part D: what a physics node writes onto the body entry of each object it is wired to (physics.js
 * physicsMap, at sim start and on every graph change mid-sim): `entry` is that object's entry, `edges` / `byId`
 * the live graph (a node that reads its own wiring, Collider's `source`). Flow wiring wins over the Inspector.
 * @typedef {(node: any, entry: any, x: { edges: any[], byId: Map<string, any> }) => void} NodeBody
 */

/**
 * NODE-01 part D: an event source whose output stamp is DERIVED, not logged (scheduledFireAt). `beat` = the moment
 * comes off the shared transport grid (beatSourceMoment: 'grid' = On Beat's every / unit, 'euclid' = a Euclidean pattern, 'storm' = the scene storm's own strikes); else `at(node, handle, inT, ctx, seen, rt)` = the moment
 * off the newest `trigger` stamp `inT` (null = none); `steps` = its named output handles, one moment each.
 * Each peer reaches the moment on its own clock from the one shared stamp: nothing is scheduled or sent.
 * @typedef {{ beat?: 'grid' | 'euclid' | 'storm', steps?: string[], at?: (node: any, handle: string | null | undefined, inT: number, ctx: any, seen: Set<string>, rt: import('../flowRuntime.js').FlowRuntimeHelpers) => number | null }} NodeSchedule
 */

/**
 * `out` = the type of the node's unnamed output (`effect` = it drives an Object Selector, the old
 * fallback, now said out loud); `in` = typed named inputs (`_default` = an unnamed target handle);
 * `outHandles` = named outputs whose type is not the node's.
 * @typedef {{ out: string, in?: Record<string, string>, outHandles?: Record<string, string> }} NodeSockets
 */

/**
 * One node type: its palette spec (every key that is not a half below) plus its halves.
 * `eval: null` = a non-effect output with NO pulled value: consumers read its trigger log
 * (a stamp-edge source) — declared, so the check can tell it from a forgotten eval.
 * `tick` / `trigger` are the optional runtime slots (NODE-01 moves the effect APPLY path into them,
 * one family at a time): `tick` = what an effect does to ONE object it drives this frame (TickLocals: one object refilled per call, so a tick reads it and never keeps it).
 * `tickPairs` = a node with its own keyed runtime (sound, particles): the runtime gathers
 * the live (node, object) pairs once a frame and hands them to `run(pairs, time, rt, ctx)`; `stamp: true`
 * puts each pair's wired event stamp on it as `trigger`. `keyed: false` keeps a set member's pair on the
 * node's own id (the animation players key their edges by node id); `extra(node, rt)` adds fields to each
 * pair; `order` runs a later group after the lower ones (palette order inside a group).
 * `referenceJs: true` = this type has a reference body (its built-in rule as a code node's JS) and so
 * converts to code. Only the FLAG is here: the bodies are ~10 KB of source that load with Convert
 * (nodes/reference.js), and the check below holds the flags, the bodies and the list in step.
 * `aliases` = the near-miss names an agent reaches for instead of `type` ("rotate" for spin). A name is
 * looked up only after the exact, case-only and flattened matches against the real types failed
 * (ai/nodeTypeMatch.js), with whitespace, `_` and `-` already removed from the agent's word: so an alias
 * is written flattened, and it may not be a real type's name (the type would always win).
 * @typedef {{ stamp: boolean, keyed?: boolean, order?: number, extra?: (node: any, rt: import('../flowRuntime.js').FlowRuntimeHelpers) => Record<string, any>, run: (pairs: any[], time: number, rt: import('../flowRuntime.js').FlowRuntimeHelpers, ctx: any) => void }} NodePairTick
 * @typedef {NodeSpec & { sockets: NodeSockets, card: string, eval?: NodeEval | null, tick?: NodeTick, tickPairs?: NodePairTick, fire?: NodeFire, hudState?: NodeHudState, body?: NodeBody, schedule?: NodeSchedule, trigger?: NodeTrigger, drive?: NodeDrive, referenceJs?: true, v?: number, upgrade?: Record<number, (node: any) => any>, aliases?: string[], flags?: NodeFlag[] }} NodeDef
 * @typedef {{ group: string, nodes: NodeDef[] }} NodeFamily
 */

/**
 * NODE-20: what the runtime and the tools ask about a TYPE, said on its definition (`flags: [...]`) instead of
 * in a list of type names kept by hand beside each reader. The sets are generated (index.coreTypesFlagged).
 * - `constraintEffect`: only steers the constraint runtime (no pose, no flow base)
 * - `poseFree`: writes no pose, so it still runs while something else owns its object's pose
 * - `directTarget`: may name its object in `data.target` instead of by a wire
 * - `tween`: eases toward a goal pose (moveto / rotateto / scaleto)
 * - `toggleTween`: its `toggle` trigger keeps a Latch-style parity
 * - `needsPhysics`: inert without a running sim (the AI is offered it only when the physics tools are on)
 * - `ownCode`: its code lives in its own data (`data.code`), a source a file can hold
 */
export const NODE_FLAGS = /** @type {const} */ (['constraintEffect', 'poseFree', 'directTarget', 'tween', 'toggleTween', 'needsPhysics', 'ownCode']);
/** @typedef {(typeof NODE_FLAGS)[number]} NodeFlag */

/** the keys of a definition that are NOT its palette spec */
export const HALVES = ['sockets', 'card', 'eval', 'tick', 'tickPairs', 'fire', 'hudState', 'body', 'schedule', 'trigger', 'drive', 'referenceJs', 'v', 'aliases', 'flags'];

/**
 * The data a node PLACED NOW starts with. `defaults` is also what an absent key of a saved node means (and what
 * the text views leave out), so a new behaviour that old scenes must not pick up goes in the definition's `fresh`.
 * @param {any} spec
 */
export const freshData = (spec) => ({ ...(spec?.defaults ?? {}), ...(spec?.fresh ?? {}) });

/** the socket types a definition may name */
export const SOCKET_TYPES = [
	'number',
	'vector3',
	'boolean',
	'color',
	'object',
	'event',
	'effect',
	'any'
];

/** every card component Nodes.svelte can render a core node with (its CARDS map has exactly these keys) */
export const CARD_KEYS = /** @type {const} */ ([
	'AnimationNode',
	'HudNode',
	'OnClickNode',
	'EffectNode',
	'GameCameraNode',
	'ContactNode',
	'BinaryNode',
	'TimelineSeqNode',
	'ObjectPairNode',
	'GamepadNode',
	'FlowIONode',
	'VelocityNode',
	'Vector3Node',
	'TravelNode',
	'ToggleNode',
	'ToggleAnimNode',
	'TimerNode',
	'TimeNode',
	'SwitcherNode',
	'SoundNode',
	'SliderNode',
	'SequenceNode',
	'SelectNode',
	'ScriptNode',
	'RandomNode',
	'PlayAnimNode',
	'PathPatrolNode',
	'PathEventNode',
	'ParticleNode',
	'OnHitNode',
	'OnClapNode',
	'ObjectSelectorNode',
	'ObjectFlowNode',
	'NumberNode',
	'MoveInputNode',
	'MapRangeNode',
	'LoopNode',
	'KeyPressNode',
	'CounterNode',
	'ColorPickerNode',
	'ColliderNode',
	'CodeRefNode',
	'BlendSpeedNode',
	'BehaviourNode',
	'AnimStateNode'
]);

/** a definition's palette spec: its own keys minus the halves, in its own order @param {NodeDef} def @returns {NodeSpec} */
export function specOf(def) {
	/** @type {any} */
	const spec = {};
	for (const key of Object.keys(def))
		if (!HALVES.includes(key)) spec[key] = /** @type {any} */ (def)[key];
	return spec;
}

/**
 * Build the registry from the families, in order.
 * @param {NodeFamily[]} families
 * @returns {{ defs: Map<string, NodeDef & { group: string }>, groups: { group: string, items: NodeSpec[] }[], specs: Map<string, NodeSpec>, aliases: Record<string, string> }}
 */
export function buildRegistry(families) {
	/** alias -> type (no prototype: `constructor` is not an alias) @type {Record<string, string>} */
	const aliases = Object.create(null);
	/** @type {Map<string, NodeDef & { group: string }>} */
	const defs = new Map();
	/** @type {Map<string, NodeSpec>} */
	const specs = new Map();
	const groups = [];
	for (const family of families) {
		const items = [];
		for (const def of family.nodes) {
			// a duplicate keeps the FIRST definition (registryErrors names it)
			if (defs.has(def.type)) continue;
			defs.set(def.type, Object.assign(Object.create(null), def, { group: family.group }));
			const spec = specOf(def);
			specs.set(def.type, spec);
			for (const alias of def.aliases ?? []) aliases[alias] ??= def.type;
			items.push(spec);
		}
		groups.push({ group: family.group, items });
	}
	return { defs, groups, specs, aliases };
}

/**
 * 2.0 per-node versions: a definition with `v` above 1 needs one `upgrade` step for every lower version
 * (nodes/nodeVersions.js), and has none at or above its own. Module definitions are held to the same rule.
 * @param {{ v?: any, upgrade?: any }} def @returns {string[]}
 */
export function upgradeChainErrors(def) {
	const errors = [];
	const v = Number.isInteger(def?.v) && def.v >= 1 ? def.v : 1;
	const upgrade = def?.upgrade;
	if (upgrade !== undefined && (!upgrade || typeof upgrade !== 'object' || Array.isArray(upgrade))) return ['upgrade must be a map of version -> function'];
	for (let from = 1; from < v; from++)
		if (typeof upgrade?.[from] !== 'function') errors.push(`v is ${v} and upgrade has no step from version ${from}`);
	for (const key of Object.keys(upgrade ?? {})) {
		const from = Number(key);
		if (!Number.isInteger(from) || from < 1 || from >= v) errors.push(`upgrade step "${key}" is not a version below v (${v})`);
		else if (typeof upgrade[key] !== 'function') errors.push(`upgrade step "${key}" is not a function`);
	}
	return errors;
}

/**
 * What is wrong with the families, one line per problem (empty = every definition is whole).
 * Required: `type`, `label`, `defaults`, a family `group`, `sockets.out` (a known type), `card` (a
 * known card key) and, for a non-effect `out`, an `eval` (a function, or `null` said on purpose).
 * @param {NodeFamily[]} families @returns {string[]}
 */
export function registryErrors(families) {
	/** @type {string[]} */
	const errors = [];
	const seen = new Map();
	/** alias -> where it was first given @type {Map<string, string>} */
	const aliasOf = new Map();
	for (const family of families) {
		if (!family || typeof family.group !== 'string' || !family.group) {
			errors.push('a family has no group name');
			continue;
		}
		if (!Array.isArray(family.nodes)) {
			errors.push(`family ${family.group}: nodes is not an array`);
			continue;
		}
		for (const def of family.nodes) {
			const where = `${family.group} › ${def?.type ?? '(no type)'}`;
			if (!def || typeof def.type !== 'string' || !/^[a-z0-9]+$/.test(def.type)) {
				errors.push(`${where}: type must be lowercase letters/digits`);
				continue;
			}
			if (seen.has(def.type))
				errors.push(`${where}: defined twice (also in ${seen.get(def.type)})`);
			seen.set(def.type, family.group);
			if (typeof def.label !== 'string' || !def.label)
				errors.push(`${where}: no label (the palette spec)`);
			if (!def.defaults || typeof def.defaults !== 'object' || Array.isArray(def.defaults))
				errors.push(`${where}: no defaults object (the palette spec)`);
			const s = def.sockets;
			if (!s || typeof s !== 'object') errors.push(`${where}: no sockets`);
			else {
				if (!SOCKET_TYPES.includes(s.out))
					errors.push(`${where}: sockets.out "${s.out}" is not a socket type`);
				for (const [h, t] of Object.entries(s.in ?? {}))
					if (!SOCKET_TYPES.includes(t)) errors.push(`${where}: input ${h} has type "${t}"`);
				for (const [h, t] of Object.entries(s.outHandles ?? {}))
					if (!SOCKET_TYPES.includes(t)) errors.push(`${where}: output ${h} has type "${t}"`);
				if (s.out !== 'effect' && def.eval === undefined)
					errors.push(
						`${where}: a ${s.out} output needs an eval (or eval: null for a stamp-edge source)`
					);
			}
			if (!(/** @type {readonly string[]} */ (CARD_KEYS).includes(def.card)))
				errors.push(`${where}: card "${def.card}" is not one of CARD_KEYS`);
			if (def.eval != null && typeof def.eval !== 'function')
				errors.push(`${where}: eval is not a function`);
			if (def.tick !== undefined && typeof def.tick !== 'function') errors.push(`${where}: tick is not a function`);
			if (def.tickPairs !== undefined && (typeof def.tickPairs?.run !== 'function' || typeof def.tickPairs.stamp !== 'boolean'))
				errors.push(`${where}: tickPairs needs run (a function) and stamp (a boolean)`);
			if (def.tick && def.tickPairs) errors.push(`${where}: tick and tickPairs are two runtimes for one node; pick one`);
			if ((def.tick || def.tickPairs) && def.sockets?.out !== 'effect') errors.push(`${where}: only an effect output has a tick`);
			if (def.fire !== undefined && (typeof def.fire?.run !== 'function' || !['seen', 'historic', 'physics'].includes(def.fire.gate)))
				errors.push(`${where}: fire needs run (a function) and gate ('seen', 'historic' or 'physics')`);
			if (def.fire?.whole !== undefined && (typeof def.fire.whole !== 'function' || def.fire.gate !== 'physics')) errors.push(`${where}: fire.whole is a function, for the physics gate only`);
			if (def.fire?.continuous !== undefined && (typeof def.fire.continuous !== 'function' || def.fire.gate !== 'physics'))
				errors.push(`${where}: fire.continuous is a function, on a physics action only`);
			if (def.hudState !== undefined && typeof def.hudState !== 'function') errors.push(`${where}: hudState is not a function`);
			if (def.trigger !== undefined) {
				const tr = def.trigger;
				if (!tr || typeof tr !== 'object') errors.push(`${where}: trigger is not an object`);
				else {
					for (const key of Object.keys(tr))
						if (!['on', 'check', 'key', 'act', 'push'].includes(key)) errors.push(`${where}: trigger.${key} is not a trigger key`);
					if (tr.on !== undefined && tr.on !== 'click' && tr.on !== 'grab') errors.push(`${where}: trigger.on "${tr.on}" is not click or grab`);
					if (tr.key !== undefined && tr.key !== 'keyboard' && tr.key !== 'gamepad') errors.push(`${where}: trigger.key "${tr.key}" is not keyboard or gamepad`);
					if (tr.act !== undefined && typeof tr.act !== 'function') errors.push(`${where}: trigger.act is not a function`);
					if (tr.push !== undefined && typeof tr.push !== 'function') errors.push(`${where}: trigger.push is not a function`);
					if ((tr.on || tr.key) && def.sockets?.out !== 'event') errors.push(`${where}: only an event source has trigger.on / key`);
				}
			}
			if (def.drive !== undefined && typeof def.drive !== 'function') errors.push(`${where}: drive is not a function`);
			if (def.body !== undefined && typeof def.body !== 'function') errors.push(`${where}: body is not a function`);
			if (def.body && (def.tick || def.tickPairs)) errors.push(`${where}: body and a tick are two runtimes for one node; pick one`);
			if (def.body && !def.flags?.includes('needsPhysics')) errors.push(`${where}: a body node needs the needsPhysics flag`);
			if (def.schedule !== undefined) {
				const sc = /** @type {any} */ (def.schedule);
				if (!sc || typeof sc !== 'object') errors.push(`${where}: schedule is not an object`);
				else {
					if (sc.beat !== undefined && !['grid', 'euclid', 'storm'].includes(sc.beat)) errors.push(`${where}: schedule.beat "${sc.beat}" is not grid, euclid or storm`);
					if ((sc.beat !== undefined) === (typeof sc.at === 'function')) errors.push(`${where}: schedule needs a beat or an at function, not both`);
					if (sc.steps !== undefined && !(Array.isArray(sc.steps) && sc.steps.length && sc.steps.every((/** @type {any} */ h) => typeof h === 'string')))
						errors.push(`${where}: schedule.steps is not a list of handle names`);
					if (def.sockets?.out !== 'event') errors.push(`${where}: only an event source has a schedule`);
				}
			}
			if (def.aliases !== undefined && !Array.isArray(def.aliases)) errors.push(`${where}: aliases is not an array`);
			else
				for (const alias of def.aliases ?? []) {
					if (typeof alias !== 'string' || !/^[a-z0-9_]+$/.test(alias)) errors.push(`${where}: alias "${alias}" must be lowercase letters/digits`);
					else if (aliasOf.has(alias)) errors.push(`${where}: alias "${alias}" is also given by ${aliasOf.get(alias)}`);
					else aliasOf.set(alias, where);
				}
			if (def.flags !== undefined && !Array.isArray(def.flags)) errors.push(`${where}: flags is not an array`);
			else {
				const flags = def.flags ?? [];
				for (const flag of flags) {
					if (!NODE_FLAGS.includes(flag)) errors.push(`${where}: flag "${flag}" is not one of NODE_FLAGS`);
					else if (flags.indexOf(flag) !== flags.lastIndexOf(flag)) errors.push(`${where}: flag "${flag}" is given twice`);
				}
			}
			if (def.referenceJs !== undefined && def.referenceJs !== true)
				errors.push(`${where}: referenceJs must be true (the flag; the body lives in nodes/reference.js)`);
			// 2.0-n3c: `v` = the definition's version (absent = 1); bump it when a saved node of this type
			// must be told apart from one made before (a changed default, a changed meaning)
			if (def.v !== undefined && !(Number.isInteger(def.v) && def.v >= 1))
				errors.push(`${where}: v must be an integer >= 1`);
			errors.push(...upgradeChainErrors(def).map((e) => `${where}: ${e}`));
			// 2.0: `legacy` (what a node from before a key reads) is gone: the node's upgrade step writes the key
			for (const p of def.params ?? []) if (p && 'legacy' in p) errors.push(`${where}: param ${p.key} has "legacy"; write the old value in an upgrade step (nodes/nodeVersions.js)`);
		}
	}
	for (const [alias, where] of aliasOf) if (seen.has(alias)) errors.push(`${where}: alias "${alias}" is a node type (the type always wins)`);
	return errors;
}
