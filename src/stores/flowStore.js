import { writable, get } from 'svelte/store';
import { safeStorage } from '../lib/safeStorage';
import { loadFlowViews } from '../lib/flowView';
import { objectsGroup } from './sceneStore';
import { cleanFlowNode, cleanFlowEdge } from '../lib/flowClean.js';
import { upgradeGraphNodes, liveDefinitionOf, versionKeyOf, takeLiveRuns } from '../lib/nodes/nodeVersions.js';
// 102b-flows: the selector's boot half rides in THIS module's chunk (it is ~0.8 KB; as a chunk of its own
// its name joined every lazy import's preload list, ~20 B in each of a hundred boot chunks)
export { resolveTargets } from '../lib/selectorPick.js';

// Shared node graph state, replicated between peers.
//
// H1 (flow v2): graphs are PER-OBJECT documents. `flowGraphs` is the source of
// truth -- a map keyed 'scene' | objectUuid, each entry {nodes, edges}. The
// legacy `flowNodes`/`flowEdges` stores remain as the ACTIVE graph's live VIEW
// (what the xyflow editor binds to); the mirror below keeps the two in sync.
// Code that needs the whole world (runtime, physics, serializers) reads
// flowGraphs; editor-scoped code keeps reading flowNodes/flowEdges.

export const SCENE_GRAPH = 'scene';

/** @type {import('svelte/store').Writable<Record<string, {nodes: any[], edges: any[]}>>} */
export const flowGraphs = writable({ [SCENE_GRAPH]: { nodes: [], edges: [] } });

/** The graph the editor is currently showing ('scene' or an object uuid -- the
 * uuid may have NO graph yet: the editor then shows the create-flow empty state). */
/** @type {import('svelte/store').Writable<string>} */
export const activeGraphId = writable(SCENE_GRAPH);

/** @type {import('svelte/store').Writable<any[]>} */
export const flowNodes = writable([]);

/** @type {import('svelte/store').Writable<any[]>} */
export const flowEdges = writable([]);

// --- the view <-> store mirror (lives HERE, in the leaf store module, so the
// runtime/physics can consume flowGraphs without importing a module that pulls
// in history/peers -- history.js statically imports flowRuntime, and a
// flowRuntime -> flowGraphs -> history edge would close a TDZ cycle) ----------

let mirroring = false;
let mirrorStarted = false;

/** Read one graph document. @param {string} graphId */
export function graphOf(graphId) {
	const all = get(flowGraphs);
	return all?.[graphId] ?? null;
}

/** True when this graph document exists. @param {string} id */
export function graphExists(id) {
	return !!graphOf(id);
}

/** @param {string} graphId */
function pushViewFromGraph(graphId) {
	const graph = graphOf(graphId) ?? { nodes: [], edges: [] };
	mirroring = true;
	flowNodes.set(graph.nodes);
	flowEdges.set(graph.edges);
	mirroring = false;
}

/** Start the editor-view mirror (idempotent; wired from startFlowRuntime). */
export function startGraphMirror() {
	if (mirrorStarted || typeof window === 'undefined') return;
	mirrorStarted = true;
	// view -> store: editor edits (xyflow bind mutations, FlowCode applies, legacy
	// direct-view writers) land in the ACTIVE graph. An object view with no graph
	// document stays view-only (the empty state) -- documents are only born
	// through createObjectGraph (flowGraphs.js).
	flowNodes.subscribe((nodes) => {
		if (mirroring) return;
		const id = get(activeGraphId);
		flowGraphs.update((all) => {
			if (id !== SCENE_GRAPH && !all[id]) return all;
			return { ...all, [id]: { nodes, edges: all[id]?.edges ?? [] } };
		});
	});
	flowEdges.subscribe((edges) => {
		if (mirroring) return;
		const id = get(activeGraphId);
		flowGraphs.update((all) => {
			if (id !== SCENE_GRAPH && !all[id]) return all;
			return { ...all, [id]: { nodes: all[id]?.nodes ?? [], edges } };
		});
	});
	pushViewFromGraph(SCENE_GRAPH);
}

/**
 * Switch the editor to a graph. `id` may be an object uuid WITHOUT a graph --
 * the editor then shows the create-flow empty state over an empty view.
 * @param {string} id
 */
export function setActiveGraph(id) {
	const current = get(activeGraphId);
	if (current === id) return;
	activeGraphId.set(id);
	pushViewFromGraph(id);
}

/**
 * Mutate one graph document (remote appliers use this so edits to NON-active
 * graphs apply without disturbing the editor). Mirrors into the view when the
 * mutated graph is the active one. Creates the document if missing.
 * @param {string} graphId
 * @param {(graph: {nodes: any[], edges: any[]}) => {nodes: any[], edges: any[]}} fn
 */
export function updateGraph(graphId, fn) {
	flowGraphs.update((all) => {
		// fix-late-joiners: a graph made again (graphcreate, an undo, a copy) is no longer gone
		if (!all[graphId]) graphTombstones.delete(graphId);
		const graph = all[graphId] ?? { nodes: [], edges: [] };
		return { ...all, [graphId]: fn(graph) };
	});
	if (get(activeGraphId) === graphId) pushViewFromGraph(graphId);
}

// fix-late-joiners (102b-flows' note: "a snapshot MERGE never deletes") — GRAPH TOMBSTONES.
// A `nodes` snapshot is merged, never authoritative about absence, so a snapshot pulled from a peer
// that had not yet applied a `graphdelete` (it is in flight, or that peer's own drift resync answered
// first) put the deleted object graph straight back. A deleted graph id is remembered for
// GRAPH_TOMBSTONE_MS; the snapshot merge skips a graph we do not hold while it is remembered, and
// any ordinary creation (updateGraph on a missing document: graphcreate, an undo, a copy) lifts it.
// Bounded in time AND size: a peer that really re-made the graph sends graphcreate first, and one
// that missed it heals on the next resync after the window. A new world (restore / clear) forgets all.
const GRAPH_TOMBSTONE_MS = 60000;
const GRAPH_TOMBSTONES_MAX = 512;
/** @type {Map<string, number>} */
const graphTombstones = new Map();
/** @param {string} graphId */
function noteGraphGone(graphId) {
	graphTombstones.delete(graphId);
	graphTombstones.set(graphId, Date.now());
	while (graphTombstones.size > GRAPH_TOMBSTONES_MAX) graphTombstones.delete(/** @type {string} */ (graphTombstones.keys().next().value));
}
/** was this graph deleted here within the window (and not made again since)? @param {string} graphId */
export function graphTombstoned(graphId) {
	const at = graphTombstones.get(graphId);
	if (at === undefined) return false;
	if (Date.now() - at > GRAPH_TOMBSTONE_MS) {
		graphTombstones.delete(graphId);
		return false;
	}
	return true;
}

/** Remove a graph document (lifecycle wrappers in flowGraphs.js replicate/record).
 * @param {string} graphId */
export function removeGraphDocument(graphId) {
	if (graphId === SCENE_GRAPH) return;
	noteGraphGone(graphId);
	flowGraphs.update((all) => {
		if (!all[graphId]) return all;
		const next = { ...all };
		delete next[graphId];
		return next;
	});
	if (get(activeGraphId) === graphId) pushViewFromGraph(graphId);
}

/**
 * All nodes across every graph, each tagged with a runtime-only `__graph`
 * field (never serialized -- serializeNode copies explicit fields only). The
 * runtime uses the tag for implicit-owner targeting in object graphs.
 */
export function allNodes() {
	const all = get(flowGraphs);
	const out = [];
	for (const [graphId, graph] of Object.entries(all ?? {})) {
		for (const node of graph.nodes) {
			if (node.__graph !== graphId) node.__graph = graphId;
			out.push(node);
		}
	}
	return out;
}

/** Find a node in ANY graph. @param {(n: any) => boolean} pred
 * @returns {{node: any, graphId: string} | null} */
export function findNodeAnyGraph(pred) {
	const all = get(flowGraphs);
	for (const [graphId, graph] of Object.entries(all ?? {})) {
		const node = graph.nodes.find(pred);
		if (node) return { node, graphId };
	}
	return null;
}

/** All edges across every graph. */
export function allEdges() {
	const all = get(flowGraphs);
	const out = [];
	for (const graph of Object.values(all ?? {})) out.push(...graph.edges);
	return out;
}

/**
 * 36 U11: what the RUNTIME evaluates — every node minus the editor-only kinds (a group,
 * a note: annotation, never evaluated) and minus MUTED nodes (`data.muted`, the node
 * editor's M / "Mute (bypass)"), plus only the wires whose both ends survive. A muted
 * node is as good as absent: its effect stops, its value reads as unwired downstream.
 * A graph with nothing muted and no groups/notes is passed through UNCHANGED (the same
 * arrays), so the cost of the filter is one scan.
 * @param {any[]} nodes @param {any[]} edges @returns {{nodes: any[], edges: any[]}}
 */
export function runtimeGraph(nodes, edges) {
	const skip = (/** @type {any} */ n) => n.type === 'group' || n.type === 'note' || n.data?.muted === true;
	if (!nodes.some(skip)) return { nodes, edges };
	const live = nodes.filter((n) => !skip(n));
	const ids = new Set(live.map((n) => n.id));
	return { nodes: live, edges: edges.filter((e) => ids.has(e.source) && ids.has(e.target)) };
}

/**
 * 55 (1.48.1, Q1): OBJECT graphs whose owner is not in the scene (the savers' `pruneMissing` rule: an owner is an
 * objectsGroup descendant). A deleted object's flow stays in the store on purpose — undoing the delete finds it — but
 * nothing reads it as live: the runtime skips it, and the nodes reply / hash / count leave it out, so a joiner gets
 * no orphan and two peers that differ only by one never re-pull. One walk, only when object graphs exist; no scene
 * yet = none (nothing can be judged). @returns {Set<string>}
 */
export function orphanGraphIds() {
	const ids = Object.keys(get(flowGraphs) ?? {}).filter((id) => id !== SCENE_GRAPH);
	/** @type {any} */
	const group = get(objectsGroup);
	if (!ids.length || !group) return new Set();
	/** @type {Set<string>} */
	const present = new Set();
	group.traverse((/** @type {any} */ o) => present.add(o.uuid));
	return new Set(ids.filter((id) => !present.has(id)));
}

/** nodes+edges count across every live graph (nodesync drift heal; orphan graphs left out). */
export function graphTotals() {
	const all = get(flowGraphs);
	const orphans = orphanGraphIds();
	let count = 0;
	for (const [graphId, graph] of Object.entries(all ?? {})) if (!orphans.has(graphId)) count += graph.nodes.length + graph.edges.length;
	return count;
}

/**
 * 36 (U10): every node card reads its spec through `data.type` (the editor writes it on every
 * node it makes); a node authored in CODE — a game template's graph — often carried only the
 * top-level `type`, so its card found no spec and drew no sockets and no controls. Filled in on
 * the way in (the same on every peer that loads the file; a joiner receives the filled copy).
 * @param {any} node
 */
export function withDataType(node) {
	if (!node || !node.type || !node.data || node.data.type !== undefined) return node;
	return { ...node, data: { ...node.data, type: node.type } };
}

/** A payload's node as the store keeps it: cleaned, `data.type` filled, a copy, no run-time tag. @param {any} node */
function ownNode(node) {
	const out = withDataType(cleanFlowNode(node));
	if (!out || typeof out !== 'object') return out;
	const own = out === node ? { ...node } : out;
	delete own.__graph;
	return own;
}

/**
 * Replace all graph documents (session/autosave restore). Resets the editor to
 * the scene graph.
 * 36 F10: a wholesale replace is a NEW scene for the node editor too — the file's saved
 * views (`opts.views`, the payload's `flowViews`; absent = none) replace this session's,
 * and the open editor re-opens the active graph (its saved view, else framed).
 * @param {Record<string, {nodes: any[], edges: any[]}>} graphs
 * @param {{views?: any}} [opts]
 */
export function restoreGraphs(graphs, opts = {}) {
	graphTombstones.clear();
	/** @type {Record<string, {nodes: any[], edges: any[]}>} */
	const next = { [SCENE_GRAPH]: { nodes: [], edges: [] } };
	for (const [graphId, graph] of Object.entries(graphs ?? {})) {
		// a file's graphs: only what the app itself writes reaches the editor (flowClean.js)
		// THE STORE OWNS ITS NODES: each one is a copy, never the payload's own object. The run-time
		// `__graph` tag (allNodes, above) is written on the store's node, and on an adopted object it
		// showed up in the payload the caller still held (two saves of one scene then differed by it
		// when the first was applied in between). A tag a payload already carries is dropped here.
		next[graphId] = { nodes: (graph.nodes ?? []).map(ownNode), edges: (graph.edges ?? []).map(cleanFlowEdge) };
	}
	flowGraphs.set(next);
	activeGraphId.set(SCENE_GRAPH);
	pushViewFromGraph(SCENE_GRAPH);
	loadFlowViews(opts.views ?? null);
}

/** Empty every graph (clear scene). */
export function clearGraphs() {
	graphTombstones.clear();
	flowGraphs.set({ [SCENE_GRAPH]: { nodes: [], edges: [] } });
	activeGraphId.set(SCENE_GRAPH);
	pushViewFromGraph(SCENE_GRAPH);
	loadFlowViews(null);
}

// scene object uuids whose flow effects (animations/colors) are muted locally
/** @type {import('svelte/store').Writable<string[]>} */
/**
 * 27-C: the flow runtime has STOPPED ticking after repeated failures (audit top-10 #3).
 * It lives HERE rather than in flowRuntime because 27-D's safe-mode boot sets it before
 * the runtime starts, and because flowRuntime sits inside the documented history cycle.
 * A store, so the Resume toast and any future indicator read one truth.
 * @type {import('svelte/store').Writable<{paused: boolean, reason: string}>}
 */
export const flowPaused = writable({ paused: false, reason: '' });

/** @type {import('svelte/store').Writable<any[]>} */
export const mutedFlowObjects = writable([]);

// live output value of each value/logic node (133), for the on-card readouts --
// the runtime writes it ~6/s; nodeId -> number | boolean | [x,y,z] | string
// Working it out costs a run of every value node, so the runtime skips it while nobody reads: a READ (a
// subscriber, or svelte's `get`) first asks the runtime for the readout it still owes, and keeps the readouts
// coming for as long as it goes on.
const flowValuesStore = writable(/** @type {Record<string, any>} */ ({}));
const READ_KEEPS_MS = 5000;
let valueReaders = 0;
let valuesReadAt = -Infinity;
/** @type {() => void} */ let settleValues = () => {};
/** @type {import('svelte/store').Writable<Record<string, any>>} */
export const flowValues = {
	set: flowValuesStore.set,
	update: flowValuesStore.update,
	subscribe(run, invalidate) {
		valuesReadAt = performance.now();
		settleValues();
		const off = flowValuesStore.subscribe(run, invalidate);
		valueReaders++;
		let live = true;
		return () => {
			if (live) valueReaders--;
			live = false;
			off();
		};
	}
};
/** is the readout read now, or was it a moment ago? */
export const flowValuesWanted = () => valueReaders > 0 || performance.now() - valuesReadAt < READ_KEEPS_MS;
/** @param {() => void} fn publishes the readout the runtime owes, before a new reader gets the value */
export const onFlowValuesRead = (fn) => void (settleValues = fn);

// event-node state (134): OnClick/Counter ride replicated trigger messages, not
// streamed state. nodeId -> { count, lastT } (lastT = shared synced time of the
// last pulse). A trigger log, deterministic because the timestamp is shared.
/** @type {import('svelte/store').Writable<Record<string, {count: number, lastT: number}>>} */
export const flowTriggers = writable({});

// live peer cursors in the flow editor: peerId -> { x, y, name, ts, graphId }
/** @type {import('svelte/store').Writable<Record<string, any>>} */
export const flowCursors = writable({});

// animations use wall-clock time so phases match across peers (NTP keeps
// machines within tens of ms); off = local page time like before
export const syncedAnimations = writable(
	typeof localStorage === 'undefined' || safeStorage.getItem('syncedAnimations') !== 'false'
);

// the palette's Custom entries a module ships ({id, name, params, code}): session-only, local (lib/customNodes.js)
/** @type {import('svelte/store').Writable<any[]>} */
export const customNodeDefs = writable([]);

// script side panel: node id being edited (null = closed)
/** @type {import('svelte/store').Writable<string | null>} */
export const scriptEditorOpen = writable(null);

// 34 R3 (D2): the behaviour whose derived live view covers the Node editor — {id, graphId} (null = closed)
/** @type {import('svelte/store').Writable<{id: string, graphId: string} | null>} */
export const behaviourViewOpen = writable(null);

// node designer modal: { nodeId } = edit that code node, { create } = make one (null = closed)
/** @type {import('svelte/store').Writable<any>} */
export const nodeDesignerOpen = writable(null);

// nodeId -> last script error message (shown as a badge on the node)
/** @type {import('svelte/store').Writable<Record<string, string>>} */
export const scriptErrors = writable({});
// 36-code: nodeId -> why the code workspace's last save did NOT reach this node (a parse
// error: the node keeps running its last good code). Beside scriptErrors, set by codeWorkspace.
/** @type {import('svelte/store').Writable<Record<string, string>>} */
export const scriptFileErrors = writable({});

/**
 * FORM-23: a module's node types (and the definitions it ships) are known only after the door, so
 * their steps run here, over every live graph, the first time they register on this page. Local and
 * unrecorded, like the door: every peer with the module takes the same steps from the same data.
 * @param {string[]} keys `type`, or `def:<defId>` (nodeVersions.versionKeyOf) @returns {number} nodes changed
 */
export function upgradeLiveNodes(keys) {
	const want = new Set(takeLiveRuns(keys));
	if (!want.size) return 0;
	const all = get(flowGraphs);
	const next = upgradeGraphNodes(all, (node) => (want.has(versionKeyOf(node)) ? liveDefinitionOf(node) : null));
	if (next === all) return 0;
	let changed = 0;
	for (const [id, g] of Object.entries(next)) if (g !== all[id]) changed += g.nodes.filter((/** @type {any} */ n, /** @type {number} */ i) => n !== all[id].nodes[i]).length;
	flowGraphs.set(next);
	pushViewFromGraph(get(activeGraphId));
	return changed;
}
