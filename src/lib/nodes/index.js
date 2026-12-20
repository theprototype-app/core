// 2.0 N1 — the core node families IN PALETTE ORDER, and the tables generated from them. Everything
// that used to list core node types by hand reads these: nodeCatalog (the palette groups),
// flowSockets (OUTPUT / INPUT / OUTPUT_HANDLES), Nodes.svelte (the card map) and flowRuntime
// (evalNodeBody dispatches `eval`). Adding a node = one entry in its family file; adding a GROUP =
// one file plus one line here. Kit nodes stay generated from the piece specs (kit/catalog.js), and
// module nodes come from `provides.nodes` rows (sdk/nodes.js registerNode), adapters onto the same
// lookups (moduleSDK, moduleNodeIO).
import input from './families/input.js';
import scene from './families/scene.js';
import objectFlow from './families/objectFlow.js';
import game from './families/game.js';
import character from './families/character.js';
import hud from './families/hud.js';
import logic from './families/logic.js';
import triggers from './families/triggers.js';
import animation from './families/animation.js';
import physics from './families/physics.js';
import effects from './families/effects.js';
import music from './families/music.js';
import { buildRegistry, registryErrors } from './registry.js';
import { REFERENCE_TYPES } from './referenceShape.js';
import { CORE_NODE_VERSIONS, definitionVersion, liveDefinitionOf } from './nodeVersions.js';

/** @type {import('./registry.js').NodeFamily[]} */
export const NODE_FAMILIES = [
	input,
	scene,
	objectFlow,
	game,
	character,
	hud,
	logic,
	triggers,
	animation,
	physics,
	effects,
	music
];

const registry = buildRegistry(NODE_FAMILIES);

/** the core palette groups, generated (nodeCatalog prepends nothing and appends the kit) */
export const coreCatalogGroups = registry.groups;

/** one core node type's definition, or undefined @param {string} type */
export function nodeDef(type) {
	return registry.defs.get(type);
}

/** near-miss name -> core type, from each definition's `aliases` (the agent's type matcher) @returns {Record<string, string>} */
export function coreNodeAliases() {
	return registry.aliases;
}

/** every core node type, in palette order */
export function coreNodeTypes() {
	return [...registry.defs.keys()];
}

/** a core type's value function (evalNodeBody's dispatch); undefined = not a core value node @param {string} type */
export function nodeEvalOf(type) {
	return registry.defs.get(type)?.eval ?? undefined;
}

/** NODE-01: a core effect type's apply (applyAnimation's dispatch); undefined = the apply still lives in flowRuntime @param {string} type */
export function nodeTickOf(type) {
	return registry.defs.get(type)?.tick ?? undefined;
}

/** NODE-01: a core action type's fire (what it does on a fresh trigger stamp); undefined = not a core action, or its fire still lives in flowRuntime @param {string} type */
export function nodeFireOf(type) {
	return registry.defs.get(type)?.fire ?? undefined;
}

/** NODE-01 part D: the core types whose `fire` runs in the given gate's loop, in palette order @param {'seen' | 'historic' | 'physics'} gate @returns {string[]} */
export function coreFireTypes(gate) {
	return [...registry.defs].filter(([, def]) => def.fire?.gate === gate).map(([type]) => type);
}

/** NODE-01: what a core HUD type says on its element at the HUD publish; undefined = it says nothing there @param {string} type */
export function nodeHudStateOf(type) {
	return registry.defs.get(type)?.hudState ?? undefined;
}

/** NODE-01 part A: a core type's event half (`trigger`); undefined = none @param {string} type */
export function nodeTriggerOf(type) {
	return registry.defs.get(type)?.trigger ?? undefined;
}

/** NODE-01 part A: a core VALUE source's direct apply to a wired object (`drive`); undefined = none @param {string} type */
export function nodeDriveOf(type) {
	return registry.defs.get(type)?.drive ?? undefined;
}

/**
 * NODE-01 part A: the core types whose `trigger` carries `key` (truthy), in palette order; with `value`, only those
 * whose `trigger[key]` equals it ('on', 'click' = the On Click sources)
 * @param {'on' | 'check' | 'key' | 'act' | 'push'} key @param {any} [value] @returns {string[]}
 */
export function coreTriggerTypes(key, value) {
	const out = [];
	for (const [type, def] of registry.defs) {
		const v = /** @type {any} */ (def.trigger)?.[key];
		if (value === undefined ? v : v === value) out.push(type);
	}
	return out;
}

/** NODE-01 part A: the core types with a `drive`, in palette order @returns {string[]} */
export function coreDriveTypes() {
	return [...registry.defs].filter(([, def]) => typeof def.drive === 'function').map(([type]) => type);
}

/** NODE-01 part D: a core type's write onto a physics body entry (`body`); undefined = none @param {string} type */
export function nodeBodyOf(type) {
	return registry.defs.get(type)?.body ?? undefined;
}

/** NODE-01 part D: the core types with a `body`, in palette order @returns {string[]} */
export function coreBodyTypes() {
	return [...registry.defs].filter(([, def]) => typeof def.body === 'function').map(([type]) => type);
}

/** NODE-01 part D: a core type's derived output stamp (`schedule`); undefined = a logged stamp @param {string} type */
export function nodeScheduleOf(type) {
	return registry.defs.get(type)?.schedule ?? undefined;
}

/**
 * NODE-01 part D: the core types with a `schedule`, in palette order; `beat` = only those off the transport grid
 * @param {boolean} [beat] @returns {string[]}
 */
export function coreScheduledTypes(beat) {
	return [...registry.defs].filter(([, def]) => def.schedule && (!beat || !!def.schedule.beat)).map(([type]) => type);
}

/** NODE-01: the core types with their own keyed runtime, palette order, each with its `tickPairs` @returns {[string, import('./registry.js').NodePairTick][]} */
export function corePairTicks() {
	/** @type {[string, import('./registry.js').NodePairTick][]} */
	const out = [];
	for (const [type, def] of registry.defs) if (def.tickPairs) out.push([type, def.tickPairs]);
	// a stable sort: palette order inside one `order` group
	return out.sort((a, b) => (a[1].order ?? 0) - (b[1].order ?? 0));
}

/** type -> card key, for Nodes.svelte's CORE_NODE_TYPES @returns {Record<string, string>} */
export function coreCardKeys() {
	return Object.fromEntries([...registry.defs].map(([type, def]) => [type, def.card]));
}

/**
 * flowSockets' three tables, generated. OUTPUT lists every core type (an `effect` output is now
 * said out loud instead of being the fallback — `outputType` answers the same either way).
 */
export function coreSocketTables() {
	/** @type {Record<string, string>} */ const OUTPUT = {};
	/** @type {Record<string, Record<string, string>>} */ const INPUT = {};
	/** @type {Record<string, Record<string, string>>} */ const OUTPUT_HANDLES = {};
	for (const [type, def] of registry.defs) {
		OUTPUT[type] = def.sockets.out;
		if (def.sockets.in) INPUT[type] = def.sockets.in;
		if (def.sockets.outHandles) OUTPUT_HANDLES[type] = def.sockets.outHandles;
	}
	return { OUTPUT, INPUT, OUTPUT_HANDLES };
}

/** what is wrong with the core families (empty = whole) — the build check and the unit test */
export function coreRegistryErrors() {
	const errors = registryErrors(NODE_FAMILIES);
	// NODE-02: the definitions say which types convert (`referenceJs: true`); referenceShape's list (a boot
	// leaf the node menu reads, in the order Convert's message lists them) must hold the same types
	const flagged = coreReferenceTypes();
	if ([...flagged].sort().join() !== [...REFERENCE_TYPES].sort().join())
		errors.push(`referenceJs flags (${flagged.join(', ')}) are not referenceShape.REFERENCE_TYPES (${REFERENCE_TYPES.join(', ')})`);
	// 2.0 per-node versions: the door reads the chains from nodeVersions.js (a leaf), the definitions carry the
	// same `v` + `upgrade`; a definition versioned on its own, or a chain without a definition, would be skipped
	for (const [type, def] of registry.defs) {
		const chain = CORE_NODE_VERSIONS[type];
		if ((def.v ?? 1) > 1 || def.upgrade) {
			if (!chain || chain.v !== def.v || chain.upgrade !== def.upgrade) errors.push(`${type}: v / upgrade are not CORE_NODE_VERSIONS.${type} (nodes/nodeVersions.js)`);
		} else if (chain) errors.push(`${type}: CORE_NODE_VERSIONS has a chain the definition does not carry`);
	}
	for (const type of Object.keys(CORE_NODE_VERSIONS)) if (!registry.defs.has(type)) errors.push(`CORE_NODE_VERSIONS.${type}: no such core node type`);
	return errors;
}

/**
 * NODE-20: the core types whose definition carries a flag (registry.NODE_FLAGS), in palette order. The
 * runtime's and the tools' type sets are built from this, so a new node joins one by its definition.
 * @param {import('./registry.js').NodeFlag} flag @returns {string[]}
 */
export function coreTypesFlagged(flag) {
	return [...registry.defs].filter(([, def]) => def.flags?.includes(flag)).map(([type]) => type);
}

/** the core types whose definition carries `referenceJs: true` (they convert to code), in palette order */
export function coreReferenceTypes() {
	return [...registry.defs].filter(([, def]) => def.referenceJs === true).map(([type]) => type);
}

/**
 * 2.0-n3c (formatMinor 3): stamp each saved node that has no `v` yet with its definition's version, when
 * that is above 1 (absent = 1, so today every node saves unchanged). A node that already carries `v` keeps
 * it: it says what the node was MADE with. Mutates and returns the serialized copies.
 * @template {Record<string, {nodes?: any[]}>} G
 * @param {G} graphs @param {(type: string, node?: any) => number} [versionOf] core by type, else a custom or module definition's (FORM-23)
 * @returns {G}
 */
export function stampNodeVersions(graphs, versionOf = (type, node) => /** @type {any} */ (nodeDef(type))?.v ?? definitionVersion(liveDefinitionOf(node))) {
	for (const g of Object.values(graphs ?? {}))
		for (const n of g?.nodes ?? []) {
			if (!n || n.v !== undefined) continue;
			const v = versionOf(n.type, n);
			if (Number.isInteger(v) && v > 1) n.v = v;
		}
	return graphs;
}
