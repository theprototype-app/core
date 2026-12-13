// CONV-01: THE CONVERT STEP. A `math` / `compare` / `gate` / `select` / `maprange` / `random` graph
// node becomes an INSTANCE of its standard-library module (std.js), when a scene is opened:
//   - same node id, same position, same wires: the socket ids are the old handle names and an
//     unnamed source handle reads the first output, so NO edge changes;
//   - `use` + the `hash` pin + `params` + `values` by socket id + the live `sockets`; never a
//     per-node copy of the code. The module text goes into the payload's `nodeLibrary`, once;
//   - `convertedFrom: { type, v }` says what it was. One way: there is no convert back.
// Pure over JSON (the registry's rule): the input is never mutated, the same object comes back
// when there is nothing to convert, a second run is a no-op, and the result does not depend on
// the order two peers walk the graphs in (`nodeLibrary` is written with sorted keys).
//
// A node is LEFT as it is when the scene already holds its module's key with OTHER text (the
// instance would pin a text that was never parity-tested against the built-in), so a file can
// never be made worse by opening it.
//
// It rides the library chunk (codeNodes.js): the step in format/upgrades.js (U08) calls it
// through `setLibraryConvert`, and an apply waits for the chunk when `hasLibraryTypes(payload)`.
import { stdUseOf, stdLibrary, stdInstance } from './std.js';
import { sortedLibrary } from './libraryState.js';
import { parseNodeModule } from './nodeModule.js';

/** @type {Map<string, string>} use -> the module's own `name` */
const names = new Map();
/** @param {string} use */
function nameOf(use) {
	if (!names.has(use)) {
		const m = /** @type {any} */ (parseNodeModule(stdLibrary()[use].code));
		names.set(use, typeof m?.name === 'string' && m.name ? m.name : use);
	}
	return /** @type {string} */ (names.get(use));
}

/** the keys of the built-in's data that are the card's own, not the node's settings */
const CARD_KEYS = ['label', 'muted', 'collapsed'];

/**
 * One node. Null = not one of the six, or its module is held with other text.
 * @param {any} node @param {Set<string>} wired the target handles of this node that have a wire
 * @param {Record<string, any>} held the payload's own nodeLibrary
 */
export function convertNode(node, wired, held) {
	const use = node && typeof node.type === 'string' ? stdUseOf(node.type) : null;
	if (!use) return null;
	const instance = stdInstance(node.type, node.data ?? {}, wired);
	if (!instance) return null;
	if (Object.hasOwn(held, use) && held[use]?.hash !== instance.hash) return null;
	/** @type {Record<string, any>} */
	const keep = {};
	for (const k of CARD_KEYS) if (node.data?.[k] !== undefined) keep[k] = node.data[k];
	if (typeof keep.label !== 'string' || !keep.label) keep.label = nameOf(use);
	const v = Number.isInteger(node.v) && node.v > 0 ? node.v : 1;
	const { v: _v, ...rest } = node;
	return { ...rest, type: 'script', data: { ...keep, type: 'script', ...instance, convertedFrom: { type: node.type, v } } };
}

/**
 * One graph document. The same object when it holds none of the six.
 * @param {any} graph `{ nodes, edges }` @param {Record<string, any>} held @param {Set<string>} uses collects the modules now in use
 */
export function convertGraph(graph, held, uses) {
	const nodes = Array.isArray(graph?.nodes) ? graph.nodes : null;
	if (!nodes || !nodes.some((/** @type {any} */ n) => stdUseOf(n?.type))) return graph;
	/** @type {Map<string, Set<string>>} */
	const wired = new Map();
	const wire = (/** @type {any} */ id, /** @type {any} */ handle) => {
		if (typeof id !== 'string' || typeof handle !== 'string' || !handle) return;
		if (!wired.has(id)) wired.set(id, new Set());
		/** @type {Set<string>} */ (wired.get(id)).add(handle);
	};
	for (const e of Array.isArray(graph.edges) ? graph.edges : []) wire(e?.target, e?.targetHandle);
	let changed = false;
	const out = nodes.map((/** @type {any} */ n) => {
		const next = convertNode(n, wired.get(n?.id) ?? new Set(), held);
		if (!next) return n;
		uses.add(next.data.use);
		changed = true;
		return next;
	});
	return changed ? { ...graph, nodes: out } : graph;
}

/**
 * A whole scene payload: every graph document (and the top-level `nodes` / `edges` of a file
 * from before the `graphs` map), plus the modules the new instances pin in `nodeLibrary`.
 * @param {any} payload @returns {any} the same object when nothing converted
 */
export function convertPayload(payload) {
	if (!payload || typeof payload !== 'object') return payload;
	const held = payload.nodeLibrary && typeof payload.nodeLibrary === 'object' && !Array.isArray(payload.nodeLibrary) ? payload.nodeLibrary : {};
	/** @type {Set<string>} */
	const uses = new Set();
	/** @type {Record<string, any>} */
	const patch = {};
	if (payload.graphs && typeof payload.graphs === 'object' && !Array.isArray(payload.graphs)) {
		let changed = false;
		/** @type {Record<string, any>} */
		const graphs = {};
		for (const [id, g] of Object.entries(payload.graphs)) {
			graphs[id] = convertGraph(g, held, uses);
			if (graphs[id] !== g) changed = true;
		}
		if (changed) patch.graphs = graphs;
	} else if (Array.isArray(payload.nodes)) {
		const g = convertGraph({ nodes: payload.nodes, edges: payload.edges }, held, uses);
		if (g.nodes !== payload.nodes) patch.nodes = g.nodes;
	}
	if (!uses.size) return payload;
	const std = stdLibrary();
	/** @type {Record<string, any>} */
	const add = {};
	for (const use of uses) if (!Object.hasOwn(held, use)) add[use] = std[use];
	return { ...payload, ...patch, nodeLibrary: sortedLibrary({ ...held, ...add }) };
}
