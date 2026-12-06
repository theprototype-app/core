import { get } from 'svelte/store';
import { showConfirm } from './confirmDialog.js';
import {
	flowGraphs,
	SCENE_GRAPH,
	graphExists,
	graphOf,
	updateGraph,
	removeGraphDocument
} from '../stores/flowStore';
import { peers } from '../stores/appStore';
import { registerHistoryKind, recordEntry, beginHistoryBatch, endHistoryBatch, historyBatchOpen } from './history';
import { removeEmbedsOf, addObjectFlowToScene } from './objectFlow';
import {
	createFlowNode,
	createFlowEdge,
	moveFlowNode,
	deleteFlowNodes,
	deleteFlowEdges,
	updateFlowNodeData,
	serializeNode,
	serializeEdge
} from './nodesHandler';

// H1 (flow v2): object-flow lifecycle -- create/delete graph documents,
// replicated (graphcreate/graphdelete) and undoable (the 'flowgraph' history
// kind). The view<->store mirror and the whole-world read helpers live in
// flowStore.js (leaf module) so the runtime can use them without closing an
// import cycle through history.js.

// --- lifecycle ---------------------------------------------------------------

/** @param {string} uuid @param {{replicate?: boolean, record?: boolean}} [opts] */
export function createObjectGraph(uuid, opts = {}) {
	const { replicate = true, record = true } = opts;
	if (!uuid || uuid === SCENE_GRAPH || graphExists(uuid)) return;
	updateGraph(uuid, () => ({ nodes: [], edges: [] }));
	if (record)
		recordEntry({
			kind: 'flowgraph',
			op: 'create',
			uuid,
			graph: { nodes: [], edges: [] },
			before: 'before',
			after: 'after'
		});
	/** @type {any} */
	const peer = get(peers);
	if (replicate && peer) peer.send({ type: 'graphcreate', uuid });
}

/**
 * #20 P1 (duplicate parity): give `to` its OWN copy of `from`'s flow document.
 *
 * Node ids are REGENERATED (a node id is global to the app, not scoped to its
 * graph) and the edges remap onto them, rebuilding each edge id in the editor's
 * handle-qualified format — a divergent id breaks peer dedupe (the AI flow
 * tools carry the same note).
 *
 * An embedded `objectflow` node keeps pointing at the object it referenced.
 * Re-pointing it at the copy is a user decision, and leaving the reference alone
 * is the safe default.
 *
 * Not a history entry of its own, for the reason `copyAnimationsTo` documents:
 * the object's create entry owns the lifecycle, and a deleted object keeps its
 * graph so undo->redo finds it (serializeGraphs prunes at output only).
 *
 * Replication reuses the pair the 'flowgraph' undo path already sends —
 * `graphcreate` then a whole-document `nodes` — so there is no new wire type.
 * @param {string} fromUuid @param {string} toUuid
 * @returns {boolean} true when a graph was copied
 */
export function copyGraphTo(fromUuid, toUuid) {
	if (!fromUuid || fromUuid === toUuid) return false;
	return copyGraphFrom(graphOf(fromUuid), toUuid);
}

/** Deterministic fallback layout for a node with no authored position.
 * @param {number} index */
export function gridPosition(index) {
	return { x: 40 + (index % 4) * 220, y: 40 + Math.floor(index / 4) * 140 };
}

/**
 * A6.3: the same install, from a DOCUMENT rather than from the live store — what a
 * MERGE import needs, because `importObjects` re-uuids every object it parses and
 * the payload's graphs are keyed by the OLD uuids, so they were silently dropped.
 * `copyGraphTo` cannot serve that case: the source graph is in a file, not loaded.
 * @param {any} doc `{nodes, edges}` @param {string} toUuid
 * @returns {boolean} true when a graph was installed
 */
export function copyGraphFrom(doc, toUuid) {
	if (!toUuid || toUuid === SCENE_GRAPH) return false;
	const nodesIn = doc?.nodes ?? [];
	const edgesIn = doc?.edges ?? [];
	if (!nodesIn.length && !edgesIn.length) return false;
	if (graphExists(toUuid)) return false; // a fresh clone never has one; never clobber

	/** @type {Record<string, string>} old node id -> new */
	const idMap = {};
	const nodes = nodesIn.map((/** @type {any} */ node, /** @type {number} */ index) => {
		const id = crypto.randomUUID();
		idMap[node.id] = id;
		return {
			...node,
			id,
			// xyflow dereferences node.position while ADOPTING nodes, so a document
			// that never had one (written programmatically, or by a tool that ignored
			// layout) crashes the editor on mount. Fill it in on a DETERMINISTIC grid,
			// so two peers installing the same document still agree byte for byte.
			position: node.position ? { ...node.position } : gridPosition(index),
			data: { ...node.data }
		};
	});
	const edges = edgesIn
		.map((/** @type {any} */ edge) => {
			const source = idMap[edge.source];
			const target = idMap[edge.target];
			if (!source || !target) return null; // an edge to a node we did not copy
			return {
				...edge,
				id:
					'e-' + source + (edge.sourceHandle ? '.' + edge.sourceHandle : '') +
					'-' + target + (edge.targetHandle ? '.' + edge.targetHandle : ''),
				source,
				target
			};
		})
		.filter(Boolean);

	updateGraph(toUuid, () => ({ nodes, edges }));
	/** @type {any} */
	const peer = get(peers);
	if (peer) {
		peer.send({ type: 'graphcreate', uuid: toUuid });
		// flow-copy-wire: wireValidate's `nodes` rule wants top-level nodes + edges arrays (every peer since 27-A);
		// without them the copy was refused as invalid:nodes. Empty: with `graphs` present they are ignored.
		peer.send({
			type: 'nodes',
			nodes: [],
			edges: [],
			re: 0, // ggp-reply-mark: nobody asked for this
			graphs: { [toUuid]: { nodes: nodes.map(serializeNode), edges: edges.map(serializeEdge) } }
		});
	}
	return true;
}

/** @param {string} uuid @param {{replicate?: boolean, record?: boolean}} [opts] */
export function deleteObjectGraph(uuid, opts = {}) {
	const { replicate = true, record = true } = opts;
	const graph = graphOf(uuid);
	if (!graph || uuid === SCENE_GRAPH) return;
	if (record)
		recordEntry({
			kind: 'flowgraph',
			op: 'delete',
			uuid,
			graph: {
				nodes: graph.nodes.map((/** @type {any} */ n) => ({ ...n })),
				edges: graph.edges.map((/** @type {any} */ e) => ({ ...e }))
			},
			before: 'before',
			after: 'after'
		});
	removeGraphDocument(uuid);
	removeEmbedsOf(uuid); // H5: embedded Object Flow nodes die with their flow
	/** @type {any} */
	const peer = get(peers);
	if (replicate && peer) peer.send({ type: 'graphdelete', uuid });
}

// remote appliers (no re-broadcast) -- golden rule 1
/** @param {string} uuid */
export function applyGraphCreate(uuid) {
	if (!uuid || uuid === SCENE_GRAPH || graphExists(uuid)) return;
	updateGraph(uuid, (g) => g);
}
/** @param {string} uuid */
export function applyGraphDelete(uuid) {
	removeGraphDocument(uuid);
	removeEmbedsOf(uuid); // deterministic on the applier side too
}

// 'flowgraph' history kind: undo of create removes the graph; undo of delete
// restores the captured document (and replicates the restoration).
registerHistoryKind('flowgraph', (entry, state) => {
	const undoing = state === entry.before;
	const shouldExist = entry.op === 'create' ? !undoing : undoing;
	if (shouldExist) {
		updateGraph(entry.uuid, () => ({
			nodes: entry.graph.nodes.map((/** @type {any} */ n) => ({ ...n })),
			edges: entry.graph.edges.map((/** @type {any} */ e) => ({ ...e }))
		}));
		/** @type {any} */
		const peer = get(peers);
		if (peer) {
			peer.send({ type: 'graphcreate', uuid: entry.uuid });
			// fix-batch-4 G24: the entry holds the LIVE node/edge shapes (xyflow's measured/selected/
			// internals ride along), which the receiver's validator refuses as `invalid:nodes` — the wire
			// carries the serialized copies, the same as every other `nodes` sender
			if (entry.graph.nodes.length || entry.graph.edges.length)
				peer.send({
					type: 'nodes',
					nodes: [], // flow-copy-wire: the validator's required arrays (copyGraphFrom's note)
					edges: [],
					re: 0,
					graphs: { [entry.uuid]: { nodes: entry.graph.nodes.map(serializeNode), edges: entry.graph.edges.map(serializeEdge) } }
				});
		}
	} else {
		deleteObjectGraph(entry.uuid, { record: false });
	}
	return true;
});

/**
 * fix-batch-2 (1.45.1, C2): the object menu's "Add flow to Scene graph" no longer dead-ends
 * on an object with no flow. When the flow is missing it is CREATED, seeded with one Flow
 * Input and one Flow Output (an embed with no interface has no sockets and reads as broken),
 * then embedded in the Scene graph — the whole thing ONE undo step and replicated on the
 * ordinary paths (graphcreate, nodecreate). Ordering holds because both travel on one
 * ordered connection.
 * @param {string} uuid @param {string} [label]
 * @returns {'created' | 'added' | 'already'} what happened
 */
export function addFlowToSceneGraph(uuid, label) {
	const own = !historyBatchOpen();
	if (own) beginHistoryBatch();
	let created = false;
	try {
		if (!graphExists(uuid)) {
			createObjectGraph(uuid);
			const seed = [
				{
					id: crypto.randomUUID(),
					type: 'flowinput',
					position: { x: 40, y: 80 },
					data: { label: 'Flow Input', type: 'flowinput', name: 'value', vtype: 'number', fallback: 0 },
					class: 'w-[150px]'
				},
				{
					id: crypto.randomUUID(),
					type: 'flowoutput',
					position: { x: 320, y: 80 },
					data: { label: 'Flow Output', type: 'flowoutput', name: 'out', fallback: 0 },
					class: 'w-[150px]'
				}
			];
			/** @type {any} */
			const peer = get(peers);
			for (const node of seed) {
				createFlowNode(node, uuid);
				if (peer) peer.send({ type: 'nodecreate', node: serializeNode(node), graphId: uuid });
			}
			recordFlowNodesEntry({ op: 'create', graphId: uuid, nodes: seed.map(serializeNode), edges: [] });
			created = true;
		}
		if (!addObjectFlowToScene(uuid, label)) return 'already';
		// the embed is a scene-graph node like any other: undo removes it (and redo re-adds it)
		const embed = graphOf(SCENE_GRAPH)?.nodes.find((n) => n.type === 'objectflow' && n.data?.flowUuid === uuid);
		if (embed) recordFlowNodesEntry({ op: 'create', graphId: SCENE_GRAPH, nodes: [serializeNode(embed)], edges: [] });
		return created ? 'created' : 'added';
	} finally {
		if (own) endHistoryBatch(created ? 'Create flow and add to Scene graph' : 'Add flow to Scene graph');
	}
}

// 'flownodes' history kind (AI flow tools): node/edge creation, data edits and
// removals INSIDE one graph as a single undoable entry. Entries carry
// SERIALIZED node/edge copies (serializeNode/serializeEdge shapes) so replayed
// re-broadcasts hash identically on every peer (nodesync drift guard).

/**
 * Record an undoable flow-node mutation.
 * op 'create'/'delete' take {nodes, edges} (serialized); op 'data' takes
 * {items: [{id, before, after, graphId?}]} of node-data patches. An item's own
 * `graphId` overrides the entry's (R29 S3: a module's group edit spans one graph per
 * object, and it is still ONE undo step). `moduleId` attributes a module's write.
 * 36 U11: op 'move' takes {items: [{id, before: {x, y}, after: {x, y}}]} — a drag, a nudge
 * or an align in the node editor, replicated as the ordinary `nodemove`.
 * @param {{op: 'create'|'delete'|'data'|'move', graphId: string, nodes?: any[],
 *   edges?: any[], items?: {id: string, before: any, after: any, graphId?: string}[],
 *   moduleId?: string}} info
 */
export function recordFlowNodesEntry(info) {
	recordEntry({ kind: 'flownodes', ...info, before: 'before', after: 'after' });
}

registerHistoryKind('flownodes', (entry, state) => {
	const undoing = state === entry.before;
	/** @type {any} */
	const peer = get(peers);
	const graphId = entry.graphId;
	if (entry.op === 'move') {
		for (const item of entry.items ?? []) {
			const position = undoing ? item.before : item.after;
			if (!position) continue;
			const gid = item.graphId ?? graphId;
			moveFlowNode(item.id, { x: position.x, y: position.y }, gid);
			if (peer) peer.send({ type: 'nodemove', id: item.id, position: { x: position.x, y: position.y }, graphId: gid });
		}
		return true;
	}
	if (entry.op === 'data') {
		// undo walks the items BACKWARDS: a batch that writes one node twice recorded the
		// second item's `before` AFTER the first write, so only the reverse order lands on
		// the first item's `before` last
		const items = entry.items ?? [];
		for (const item of undoing ? [...items].reverse() : items) {
			const data = undoing ? item.before : item.after;
			const gid = item.graphId ?? graphId;
			updateFlowNodeData(item.id, data, gid);
			if (peer) peer.send({ type: 'nodedata', id: item.id, data, graphId: gid });
		}
		return true;
	}
	const removing = entry.op === 'create' ? undoing : !undoing;
	if (removing) {
		const edgeIds = (entry.edges ?? []).map((/** @type {any} */ e) => e.id);
		const nodeIds = (entry.nodes ?? []).map((/** @type {any} */ n) => n.id);
		if (edgeIds.length) deleteFlowEdges(edgeIds, graphId);
		if (nodeIds.length) deleteFlowNodes(nodeIds, graphId);
		if (peer) {
			if (edgeIds.length) peer.send({ type: 'edgedelete', ids: edgeIds, graphId });
			if (nodeIds.length) peer.send({ type: 'nodedelete', ids: nodeIds, graphId });
		}
	} else {
		// resurrect the graph document defensively (redo after its owner graph
		// was deleted, or undo of a delete in a fresh session)
		if (graphId !== SCENE_GRAPH && !graphExists(graphId)) {
			updateGraph(graphId, () => ({ nodes: [], edges: [] }));
			if (peer) peer.send({ type: 'graphcreate', uuid: graphId });
		}
		for (const node of entry.nodes ?? []) {
			createFlowNode({ ...node }, graphId);
			if (peer) peer.send({ type: 'nodecreate', node, graphId });
		}
		for (const edge of entry.edges ?? []) {
			createFlowEdge({ ...edge }, graphId);
			if (peer) peer.send({ type: 'edgecreate', edge, graphId });
		}
	}
	return true;
});

// --- serialization helpers -----------------------------------------------------

/**
 * Serialize every graph via the caller-supplied node/edge serializers
 * (nodesHandler owns those; passed in to keep this module import-light).
 * @param {(n: any) => any} serializeNode @param {(e: any) => any} serializeEdge
 * @param {{pruneMissing?: (uuid: string) => boolean}} [opts] pruneMissing returns
 *   true when the OWNER OBJECT no longer exists -- orphan graphs are dropped
 *   from the OUTPUT only (kept live in the store so undoing an object delete
 *   finds its flow intact).
 */
export function serializeGraphs(serializeNode, serializeEdge, opts = {}) {
	const { pruneMissing } = opts;
	/** @type {Record<string, {nodes: any[], edges: any[]}>} */
	const out = {};
	for (const [graphId, graph] of Object.entries(get(flowGraphs))) {
		if (graphId !== SCENE_GRAPH && pruneMissing && pruneMissing(graphId)) continue;
		out[graphId] = {
			nodes: graph.nodes.map(serializeNode),
			edges: graph.edges.map(serializeEdge)
		};
	}
	return out;
}

/** Guarded delete for the editor UI: a confirm MODAL (41 G16 — a destructive question is never a
 * toast), then the replicated delete.
 * @param {string} uuid @param {string} label object name for the message */
export async function requestDeleteObjectGraph(uuid, label) {
	const graph = graphOf(uuid);
	if (!graph) return;
	const count = graph.nodes.length;
	const ok = await showConfirm({
		title: 'Delete this flow?',
		message: count
			? 'The flow of "' + (label || 'object') + '" has ' + count + ' node' + (count === 1 ? '' : 's') +
				'. Deleting it removes ' + (count === 1 ? 'it' : 'them') + ' for everyone in the session.'
			: 'The flow of "' + (label || 'object') + '" is empty. Deleting it removes it for everyone in the session.',
		confirmLabel: 'Delete flow'
	});
	if (ok) deleteObjectGraph(uuid);
}

