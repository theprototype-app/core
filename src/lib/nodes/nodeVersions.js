// PER-NODE VERSIONS: what an old saved node becomes, one small step per change of a node type.
//
// A saved node carries an integer `v` beside `id, type, position, data`: the version of its
// type's definition it was saved with. Absent = 1; it is written only when above 1. A definition
// carries `v` (its current version) and `upgrade: { 1: (node) => node2, 2: ... }`: one PURE
// function per step, JSON in and JSON out (no stores, no three.js objects), that never drops
// data it does not understand and returns the SAME node when it has nothing to change.
//
// The one runner here takes every node from its `v` to its definition's, at the door
// (format/upgrades.js, step U07-node-versions). Everything after the door sees the newest shape
// only, so the runtime never asks how old a node is. A node whose `v` is ABOVE the definition's
// was made with a newer version of the app: it is left untouched (nodeIsNewer says so).
//
// RULES (tests/unit/nodeVersions.test.js, and the registry check in nodes/registry.js):
//   - a definition with `v` above 1 has an `upgrade` entry for every lower version, and a test
//     case per entry;
//   - a shipped entry is never edited: a fix is the next version;
//   - upgrading twice equals upgrading once.
//
// The core chains live in this file, not in the family files, so the door stays a leaf; each
// family definition takes its `v` and `upgrade` from here (`...CORE_NODE_VERSIONS.onimpact`) and
// the registry check holds the two equal. A module's node definition declares the same two keys
// (api.registerNodeGroup items).
//
// A LEAF: no imports.

/** the largest `v` a file may carry (sceneSchema.nodeVersionOk holds the same bound) */
export const MAX_NODE_VERSION = 1e6;

/**
 * @typedef {(node: any) => any} NodeUpgrade
 * @typedef {{ v?: number, upgrade?: Record<number, NodeUpgrade> }} NodeVersioned what the runner reads of a definition
 */

/** the node with `key: value` written into its data, when the data does not say it @param {any} node @param {string} key @param {any} value */
function withAbsent(node, key, value) {
	const data = node.data && typeof node.data === 'object' ? node.data : {};
	return data[key] === undefined ? { ...node, data: { ...data, [key]: value } } : node;
}

/**
 * The core node types that have changed since they first shipped.
 * @type {Readonly<Record<string, Readonly<{ v: number, upgrade: Record<number, NodeUpgrade> }>>>}
 */
export const CORE_NODE_VERSIONS = Object.freeze({
	// v2 (2.0): `direction` is always written. A node from before the key fired on landings only
	onimpact: Object.freeze({ v: 2, upgrade: { 1: (/** @type {any} */ node) => withAbsent(node, 'direction', 'down') } }),
	// v2 (2.0): `who` is always written. A node from before the key answered to objects and the player
	onenter: Object.freeze({ v: 2, upgrade: { 1: (/** @type {any} */ node) => withAbsent(node, 'who', 'any') } }),
	onexit: Object.freeze({ v: 2, upgrade: { 1: (/** @type {any} */ node) => withAbsent(node, 'who', 'any') } }),
	// v2 (2.0): `pick` is always written. A selector from before the key picks its one `selected` object
	objectselector: Object.freeze({ v: 2, upgrade: { 1: (/** @type {any} */ node) => withAbsent(node, 'pick', 'object') } }),
	// v2 (2.0): `to` is always written. A node from before the key measures to the object wired into b
	proximity: Object.freeze({ v: 2, upgrade: { 1: (/** @type {any} */ node) => withAbsent(node, 'to', 'object') } }),
	// v2 (2.0): `items` + `index` are the choice. A node from before them said it with `shape`
	// ('cube' | 'pyramid'), which stays in the data untouched
	switcher: Object.freeze({
		v: 2,
		upgrade: {
			1: (/** @type {any} */ node) => {
				const data = node.data && typeof node.data === 'object' ? node.data : {};
				const hasItems = Array.isArray(data.items) && data.items.length > 0;
				if (hasItems && data.index !== undefined && data.index !== null) return node;
				const items = hasItems ? data.items : ['cube', 'pyramid'];
				const index = data.index ?? Math.max(items.map(String).indexOf(String(data.shape ?? 'cube')), 0);
				return { ...node, data: { ...data, items, index } };
			}
		}
	})
});

/** a node's saved version (absent or unreadable = 1) @param {any} node @returns {number} */
export function nodeVersion(node) {
	const v = node?.v;
	return Number.isInteger(v) && v >= 1 && v <= MAX_NODE_VERSION ? v : 1;
}

/** a definition's current version (absent = 1) @param {NodeVersioned | null | undefined} def @returns {number} */
export function definitionVersion(def) {
	const v = def?.v;
	return Number.isInteger(v) && /** @type {number} */ (v) >= 1 ? /** @type {number} */ (v) : 1;
}

/** was this node made with a newer version of its definition than this build has? @param {any} node @param {NodeVersioned | null | undefined} def */
export function nodeIsNewer(node, def) {
	return !!def && nodeVersion(node) > definitionVersion(def);
}

/**
 * Take one node to its definition's version. Pure: the input is never mutated, and the same
 * object comes back when nothing changed (no definition, already current, or newer).
 * A chain with a hole, or a step that throws or returns something that is not a node of the same
 * id and type, stops there: the node keeps the version it reached, with its data as it was then.
 * @param {any} node @param {NodeVersioned | null | undefined} def
 * @returns {any}
 */
export function upgradeNode(node, def) {
	if (!node || typeof node !== 'object' || !def) return node;
	const target = definitionVersion(def);
	const from = nodeVersion(node);
	if (from >= target) return node;
	let out = node;
	let v = from;
	while (v < target) {
		const step = def.upgrade?.[v];
		if (typeof step !== 'function') break;
		let next;
		try {
			next = step(out);
		} catch {
			break;
		}
		if (!next || typeof next !== 'object' || next.id !== node.id || next.type !== node.type) break;
		out = next;
		v++;
	}
	return v === from ? node : { ...out, v };
}

/**
 * The runner over a list of nodes. @param {any} nodes @param {(node: any) => NodeVersioned | null | undefined} definitionOf
 * @returns {any} the same array when no node changed
 */
export function upgradeNodeList(nodes, definitionOf) {
	if (!Array.isArray(nodes)) return nodes;
	let changed = false;
	const out = nodes.map((node) => {
		const next = upgradeNode(node, node && typeof node === 'object' ? definitionOf(node) : null);
		if (next !== node) changed = true;
		return next;
	});
	return changed ? out : nodes;
}

/**
 * The runner over a `graphs` map (`{ [graphId]: { nodes, edges } }`).
 * @param {any} graphs @param {(node: any) => NodeVersioned | null | undefined} definitionOf
 * @returns {any} the same map when no node changed
 */
export function upgradeGraphNodes(graphs, definitionOf) {
	if (!graphs || typeof graphs !== 'object' || Array.isArray(graphs)) return graphs;
	/** @type {Record<string, any> | null} */
	let out = null;
	for (const [id, graph] of Object.entries(graphs)) {
		if (!graph || typeof graph !== 'object') continue;
		const nodes = upgradeNodeList(graph.nodes, definitionOf);
		if (nodes !== graph.nodes) (out ??= { ...graphs })[id] = { ...graph, nodes };
	}
	return out ?? graphs;
}

/** the type of a custom ("Node designer") node instance; its definition is `nodeDefs[i]`, found by `data.defId` */
const CUSTOM_NODE = 'customnode';

/**
 * Who answers for a node of a saved payload: a core chain by type, a custom node's own definition
 * (`nodeDefs[i].v`; it is JSON, so it has a version and no steps). A module's node types are not
 * known at the door: their chains run when the module registers them.
 * @param {any} payload @returns {(node: any) => NodeVersioned | null}
 */
export function payloadDefinitionOf(payload) {
	const custom = new Map((Array.isArray(payload?.nodeDefs) ? payload.nodeDefs : []).filter((/** @type {any} */ d) => d && typeof d.id === 'string').map((/** @type {any} */ d) => [d.id, d]));
	return (node) => {
		if (node.type === CUSTOM_NODE) return custom.get(node.data?.defId) ?? null;
		return Object.hasOwn(CORE_NODE_VERSIONS, node.type) ? CORE_NODE_VERSIONS[node.type] : null;
	};
}

/**
 * The scene step: every graph node of a payload at its definition's version (the `graphs` map, and
 * the top-level `nodes` twin of the scene graph while files still carry one).
 * @param {any} payload @returns {any} the same payload when no node changed
 */
export function upgradePayloadNodes(payload) {
	const definitionOf = payloadDefinitionOf(payload);
	const graphs = upgradeGraphNodes(payload.graphs, definitionOf);
	const nodes = upgradeNodeList(payload.nodes, definitionOf);
	if (graphs === payload.graphs && nodes === payload.nodes) return payload;
	return { ...payload, ...(graphs !== payload.graphs ? { graphs } : {}), ...(nodes !== payload.nodes ? { nodes } : {}) };
}
