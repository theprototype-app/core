import { get } from 'svelte/store';
import {
	flowNodes,
	flowEdges,
	flowGraphs,
	flowCursors,
	SCENE_GRAPH,
	updateGraph,
	graphTotals,
	orphanGraphIds,
	activeGraphId,
	graphExists,
	graphTombstoned
} from '../stores/flowStore';
import { peers } from '../stores/appStore';
import { heldByOther } from './lockHeld';
import { isViewer } from './objectPermissions';
import { cleanFlowNode, cleanFlowEdge } from './flowClean.js';

// Strip runtime-only fields (computed, selected, dragging, __graph) so the node
// is serializable for peerjs
/** @param {any} node */
export function serializeNode(node) {
	return {
		id: node.id,
		type: node.type,
		position: { x: node.position.x, y: node.position.y },
		data: { ...node.data },
		...(node.class ? { class: node.class } : {}),
		// 2.0-n3c: the definition version it was saved with (absent = 1, so every node today is unchanged)
		...(node.v !== undefined ? { v: node.v } : {})
	};
}

/** @param {any} edge */
export function serializeEdge(edge) {
	const out = {
		id: edge.id,
		source: edge.source,
		target: edge.target,
		...(edge.sourceHandle ? { sourceHandle: edge.sourceHandle } : {}),
		...(edge.targetHandle ? { targetHandle: edge.targetHandle } : {}),
		// visual pass (69): edge shape + arrow replicate so graphs match
		...(edge.type ? { type: edge.type } : {}),
		...(edge.markerEnd ? { markerEnd: edge.markerEnd } : {})
	};
	return cleanFlowEdge(out);
}

// --- Remote appliers (no re-broadcast). H1: every applier takes the graph the
// message targets (absent on old-format messages = the scene graph) and routes
// through updateGraph, which mirrors into the editor view when active. ---

/** @param {any} node @param {string} [graphId] */
export function createFlowNode(node, graphId = SCENE_GRAPH) {
	node = cleanFlowNode(node);
	updateGraph(graphId, (g) => ({
		nodes: g.nodes.some((n) => n.id === node.id) ? g.nodes : [...g.nodes, node],
		edges: g.edges
	}));
}

/** @param {string} id @param {{x: number, y: number}} position @param {string} [graphId] */
export function moveFlowNode(id, position, graphId = SCENE_GRAPH) {
	updateGraph(graphId, (g) => ({
		nodes: g.nodes.map((n) => (n.id === id ? { ...n, position } : n)),
		edges: g.edges
	}));
}

/** @param {string} id @param {any} data @param {string} [graphId] */
export function updateFlowNodeData(id, data, graphId = SCENE_GRAPH) {
	updateGraph(graphId, (g) => ({
		nodes: g.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, ...data } } : n)),
		edges: g.edges
	}));
}

/** @param {string[]} ids @param {string} [graphId] */
export function deleteFlowNodes(ids, graphId = SCENE_GRAPH) {
	updateGraph(graphId, (g) => ({
		nodes: g.nodes.filter((n) => !ids.includes(n.id)),
		edges: g.edges.filter((e) => !ids.includes(e.source) && !ids.includes(e.target))
	}));
}

/** @param {any} edge @param {string} [graphId] */
export function createFlowEdge(edge, graphId = SCENE_GRAPH) {
	edge = cleanFlowEdge(edge);
	updateGraph(graphId, (g) => ({
		nodes: g.nodes,
		edges: g.edges.some((e) => e.id === edge.id) ? g.edges : [...g.edges, edge]
	}));
}

/** @param {string[]} ids @param {string} [graphId] */
export function deleteFlowEdges(ids, graphId = SCENE_GRAPH) {
	updateGraph(graphId, (g) => ({
		nodes: g.nodes,
		edges: g.edges.filter((e) => !ids.includes(e.id))
	}));
}

/** Apply a peer's flow-editor cursor position (or remove it on leave) @param {any} data */
export function applyFlowCursor(data) {
	flowCursors.update((map) => {
		const next = { ...map };
		if (data.leave) delete next[data.id];
		else
			next[data.id] = {
				x: data.x,
				y: data.y,
				name: data.name,
				ts: Date.now(),
				graphId: data.graphId ?? SCENE_GRAPH
			};
		return next;
	});
}

// Drop a peer's flow cursor on disconnect. The TTL sweep in PeerCursors only
// runs while the flow pane is mounted, so a dropped peer's cursor otherwise
// leaks in the store; clear it as part of the disconnect teardown (172).
/** @param {string} peerId */
export function dropPeerCursor(peerId) {
	flowCursors.update((map) => {
		if (!(peerId in map)) return map;
		const next = { ...map };
		delete next[peerId];
		return next;
	});
}

// A snapshot we ASKED for is the peer's graph as of our getnodes: on an ordered link it cannot hold a data write we
// made after asking, so those keys keep our value. The merge used to put the old value back, and the next resync is
// 30 s gated (variadic-nodes 4: a nodesync pull crossing setNodeData). Local writes only, nothing on the wire.
// ggp-authority: an ask is answered ONCE. It used to stay for the life of the link, so every later snapshot from that
// peer was read as the reply to the join's getnodes: a scene that peer LOADED (same node id, new code) lost each key
// we had ever written since joining, and this peer went on running the old scene's rules under the new name.
/** @type {Map<string, number>} peerId -> when we sent it the getnodes it has not answered yet */
const nodesAskedAt = new Map();
/** @type {Map<string, number>} graphId \n nodeId \n key -> when we last wrote it here */
const localDataAt = new Map();
/** we just sent `peerId` a getnodes @param {string} peerId */
export function noteNodesAsked(peerId) {
	if (peerId) nodesAskedAt.set(peerId, Date.now());
}
/** @param {string} graphId @param {string} id @param {any} update @param {number | undefined} askedAt */
function keepLocalWrites(graphId, id, update, askedAt) {
	if (askedAt === undefined || !update) return update;
	// 191-int (claude:9 lock rule): only a write this peer was ALLOWED to make is ours. Against another's hold, or as a
	// viewer, the snapshot (the holder's heal) puts the holder's value back.
	if (!mayWriteGraph(graphId)) return update;
	const out = { ...update };
	for (const k of Object.keys(out)) if ((localDataAt.get(graphId + '\n' + id + '\n' + k) ?? -1) >= askedAt) delete out[k];
	return out;
}

/** may this peer write graph `graphId` now (not a viewer; its object not held by another)? @param {string} graphId */
function mayWriteGraph(graphId) {
	return !isViewer() && (graphId === SCENE_GRAPH || !heldByOther(graphId));
}

/** Merge one graph's snapshot: known nodes update in place, unknown append. */
/** @param {string} graphId @param {any[]} nodes @param {any[]} edges @param {number} [askedAt] the reply's ask */
function mergeGraphSnapshot(graphId, nodes, edges, askedAt) {
	// the receiver mirrors the sender: nothing is filled in here (a fill on this side only - 2.0-n3c tried data.type -
	// makes a live node created without it hash differently on every joiner for ever: nodesync-join). A file's nodes
	// are filled by the SENDER (sessions.applySession sends what restoreGraphs made of them).
	if (Array.isArray(nodes)) nodes = nodes.map(cleanFlowNode);
	if (Array.isArray(edges)) edges = edges.map(cleanFlowEdge);
	updateGraph(graphId, (g) => {
		let nextNodes = g.nodes;
		if (Array.isArray(nodes)) {
			const incoming = new Map(nodes.map((n) => [n.id, n]));
			nextNodes = g.nodes.map((n) => {
				const update = incoming.get(n.id);
				if (!update) return n;
				incoming.delete(n.id);
				// 2.0-n3c: a node whose TYPE changed under the same id (a scene saved with a node converted to code,
				// loaded into a room that holds the built-in) is a different node: take the snapshot's whole. The
				// in-place merge kept our type and our data keys, so the nodesync hashes could never agree.
				if (update.type !== undefined && update.type !== n.type) return { ...update, ...(n.selected ? { selected: true } : {}) };
				// 2.0-n3c: `v` travels with the node (it is in serializeNode, so in the nodesync hash): a node we
				// already hold takes the snapshot's, or a resync could never heal a v difference
				return { ...n, position: update.position, data: { ...n.data, ...keepLocalWrites(graphId, n.id, update.data, askedAt) }, ...(update.v !== undefined ? { v: update.v } : {}) };
			});
			nextNodes = [...nextNodes, ...incoming.values()];
		}
		let nextEdges = g.edges;
		if (Array.isArray(edges)) {
			const have = new Set(g.edges.map((e) => e.id));
			nextEdges = [...g.edges, ...edges.filter((e) => !have.has(e.id))];
		}
		return { nodes: nextNodes, edges: nextEdges };
	});
}

// Merge a full snapshot received from a peer. Old format = {nodes, edges} for
// the scene graph; H1 format adds {graphs: {graphId: {nodes, edges}}}. Nodes we
// already have are updated in place (position + data) so drift heals when a
// resync arrives.
// 102-int-3: `replace` lists OBJECT graph ids the sender replaced whole (giving a flow to the selection, updating
// all copies, undoing either): those take the snapshot exactly — a merge would keep the old nodes running beside
// the new copies. Never the scene graph.
/** @param {any[]} nodes @param {any[]} edges @param {Record<string, any>} [graphs] @param {any} [replace] @param {string} [from] its sender */
export function applyNodesSnapshot(nodes, edges, graphs, replace, from) {
	const askedAt = from ? nodesAskedAt.get(from) : undefined;
	// the reply is a plain snapshot: a `replaceGraphs` chunk (a flow given, never asked for) leaves the ask open
	if (from && replace === undefined) nodesAskedAt.delete(from);
	const whole = new Set(Array.isArray(replace) ? replace.filter((g) => typeof g === 'string' && g !== SCENE_GRAPH) : []);
	if (graphs && typeof graphs === 'object') {
		for (const [graphId, graph] of Object.entries(graphs)) {
			if (whole.has(graphId)) {
				const n = Array.isArray(graph?.nodes) ? graph.nodes.map(cleanFlowNode) : [];
				const e = Array.isArray(graph?.edges) ? graph.edges.map(cleanFlowEdge) : [];
				updateGraph(graphId, () => ({ nodes: n, edges: e }));
				continue;
			}
			// fix-late-joiners: a graph deleted here moments ago is not brought back by a stale snapshot
			if (graphId !== SCENE_GRAPH && !graphExists(graphId) && graphTombstoned(graphId)) continue;
			mergeGraphSnapshot(graphId, graph?.nodes ?? [], graph?.edges ?? [], askedAt);
		}
	} else if (Array.isArray(nodes) || Array.isArray(edges)) {
		// legacy format (pre-H1 peer / old session): scene graph only
		mergeGraphSnapshot(SCENE_GRAPH, nodes, edges, askedAt);
	}
	// B4.5: a stale snapshot must not resurrect edges into removed custom-node
	// params -- prune deterministically after every snapshot apply
	import('./customNodes').then((m) => m.pruneAllCustomNodeEdges());
	// H5: same invariant for embedded Object Flow sockets
	import('./objectFlow').then((m) => m.pruneObjectFlowEdges());
}

// --- Drift detection: peers periodically exchange a graph hash and pull a
// fresh snapshot when theirs differs (heals missed nodedata/move messages) ---

/**
 * djb2 over ALL serialized graphs, order-independent via sort
 * @param {{withOrphans?: boolean}} [opts] withOrphans: count graphs whose object is not (yet) here too
 */
export function graphHash(opts = {}) {
	const all = get(flowGraphs);
	// 55 Q1: what the reply leaves out, the hash leaves out
	const orphans = opts.withOrphans ? new Set() : orphanGraphIds();
	/** @type {any[]} */
	const parts = [];
	for (const graphId of Object.keys(all).sort()) {
		if (orphans.has(graphId)) continue;
		const graph = all[graphId];
		const nodes = graph.nodes.map(serializeNode).sort((a, b) => a.id.localeCompare(b.id));
		// hash edges by STRUCTURE only -- cosmetic type/marker are LOCAL editor
		// prefs (166), so different per-peer edge styles must not trigger a resync
		const edges = graph.edges
			.map((e) => ({
				id: e.id,
				source: e.source,
				target: e.target,
				sourceHandle: e.sourceHandle ?? null,
				targetHandle: e.targetHandle ?? null
			}))
			.sort((a, b) => a.id.localeCompare(b.id));
		if (nodes.length || edges.length) parts.push([graphId, nodes, edges]);
	}
	const text = JSON.stringify(parts);
	let hash = 5381;
	for (let i = 0; i < text.length; i++) hash = ((hash * 33) ^ text.charCodeAt(i)) >>> 0;
	return hash;
}

let lastResyncRequest = 0;

/**
 * fix-agenttest 5: A JOIN IS NOT DRIFT. A host's 10 s nodesync can reach a joiner before the
 * handshake's own `getnodes` has been answered (or, through an approval, before it was even
 * sent — the two conns of a pair are not ordered against each other), and the joiner then
 * logged "Node graph differs ... requesting a snapshot" and pulled the graphs a second time.
 * Until a peer's full `nodes` snapshot has reached us, its nodesync is not compared for
 * NODESYNC_HANDSHAKE_MS from the start of the handshake; after that (a snapshot that never came)
 * it pulls as before, and once a snapshot has arrived drift detection is unchanged.
 *
 * 54i row g: THE HANDSHAKE STARTS WITH THE LINK, not with the peer's first nodesync. A peer whose
 * graphs were EMPTY at the join sends no snapshot (sendNodes has nothing to send) and no nodesync
 * (a count of 0 is not broadcast), so the first nodesync it ever sent came minutes later, with its
 * first object graph. Timed from THAT, the window held a real change back for 15 s, two more 10 s
 * rounds went by, and the graph reached the peer after ~25-30 s (measured 26.5 s on a cloud build;
 * the timeline suite's "B has the graph" premise red). The host side never asks a joiner for its
 * graphs at all, so there was no snapshot to wait for in the first place. `noteNodeSyncHandshake`
 * starts the window when the link opens (sendHandshake) and again when we ask (`getnodes` in
 * requestFullState, which a share-or-stash decision can defer), so that late nodesync is compared
 * at once; a nodesync that beats both still starts the window itself.
 */
export const NODESYNC_HANDSHAKE_MS = 15000;
/** @type {Map<string, number>} peerId -> when the handshake began: the link / our getnodes, else its first nodesync */
const handshakeSyncs = new Map();
/** @type {Set<string>} peers whose full `nodes` snapshot has reached us */
const snapshotFrom = new Set();
let handshakeSkips = 0;

/** a full `nodes` snapshot from `peerId` was applied @param {string} peerId */
export function noteNodesSnapshot(peerId) {
	if (peerId) snapshotFrom.add(peerId);
	handshakeSyncs.delete(peerId);
}

/** a handshake with `peerId` starts now (the link opened, or we asked for its graphs): the window
 * runs from here. Nothing to hold once its snapshot has arrived. @param {string} peerId */
export function noteNodeSyncHandshake(peerId) {
	if (peerId && !snapshotFrom.has(peerId)) handshakeSyncs.set(peerId, Date.now());
}

/** forget a departed peer (no argument: everyone, on leaving the session) @param {string} [peerId] */
export function forgetNodeSyncPeer(peerId) {
	if (peerId === undefined) {
		handshakeSyncs.clear();
		snapshotFrom.clear();
		return;
	}
	handshakeSyncs.delete(peerId);
	snapshotFrom.delete(peerId);
}

/** tests: how many nodesyncs were held back as mid-handshake, and from whom we hold a snapshot */
export function nodeSyncDebug() {
	return { handshakeSkips, snapshotFrom: [...snapshotFrom], waiting: [...handshakeSyncs.keys()] };
}

/**
 * Compare a peer's graph hash with ours and pull a snapshot on mismatch.
 * Only one direction may pull or two drifted peers would swap graphs forever:
 * the peer with fewer nodes+edges pulls; equal counts tiebreak on peer id.
 * @param {any} data
 */
export function applyNodeSync(data) {
	if (data.hash === graphHash()) return;
	// A joiner holds the snapshot's object graphs before the objects themselves arrive, and until
	// then they read as orphans (55 Q1) — the same graphs counted in full are not drift
	if (data.hash === graphHash({ withOrphans: true })) return;
	/** @type {any} */
	const peer = get(peers);
	if (!peer) return;
	const myCount = graphTotals();
	if (data.count < myCount) return; // they pull from us instead
	if (data.count === myCount && data.peerId <= peer.peer.id) return;
	const now = Date.now();
	if (!snapshotFrom.has(data.peerId)) {
		const first = handshakeSyncs.get(data.peerId) ?? now;
		handshakeSyncs.set(data.peerId, first);
		if (now - first < NODESYNC_HANDSHAKE_MS) {
			handshakeSkips++;
			return; // the handshake's own getnodes reply is still on its way
		}
	}
	if (now - lastResyncRequest < 30000) return; // resyncs are cheap but not free
	const conn = peer.connections[data.peerId];
	if (!conn?.open) return;
	lastResyncRequest = now;
	console.log('Node graph differs from ' + data.peerId + ' -- requesting a snapshot');
	conn.send({ type: 'getnodes', sender: peer.peer.id });
	noteNodesAsked(data.peerId);
}

/** @type {any} */
let syncTimer = null;

/** Broadcast our graph hash every 10s so peers can detect drift */
export function startNodeSync() {
	if (syncTimer || typeof window === 'undefined') return;
	syncTimer = setInterval(() => {
		/** @type {any} */
		const peer = get(peers);
		if (!peer) return;
		const count = graphTotals();
		if (count === 0) return;
		peer.send({ type: 'nodesync', peerId: peer.peer.id, hash: graphHash(), count: count });
	}, 10000);
}

// --- Broadcast helpers ---

// Update local node data and replicate it to all peers. `graphId` defaults to
// the ACTIVE graph -- node components call this from the editor.
/** @param {string} id @param {any} data @param {string} [graphId] */
export function setNodeData(id, data, graphId) {
	const target = graphId ?? get(activeGraphId);
	const now = Date.now();
	if (mayWriteGraph(target)) for (const k of Object.keys(data ?? {})) localDataAt.set(target + '\n' + id + '\n' + k, now);
	updateFlowNodeData(id, data, target);
	/** @type {any} */
	const peer = get(peers);
	if (peer) peer.send({ type: 'nodedata', id: id, data: data, graphId: target });
}

/**
 * Sends ALL node graphs to the given peer (late-joiner full state / drift heal).
 * Keeps the legacy {nodes, edges} fields carrying the scene graph alongside the
 * H1 {graphs} map. Waits for our outgoing connection to exist and open --
 * messages sent earlier are dropped by peerjs.
 * @param {string} peerId - The ID of the peer to send the nodes to.
 */
export function sendNodes(peerId, attempt = 0) {
	/** @type {any} */
	const peer = get(peers);
	if (!peer) return;
	const all = get(flowGraphs);
	/** @type {Record<string, {nodes: any[], edges: any[]}>} */
	const graphs = {};
	let total = 0;
	const orphans = orphanGraphIds(); // 55 Q1: a deleted object's flow is not sent (the savers prune it too)
	for (const [graphId, graph] of Object.entries(all)) {
		if (orphans.has(graphId)) continue;
		const nodes = graph.nodes.map(serializeNode);
		const edges = graph.edges.map(serializeEdge);
		if (nodes.length === 0 && edges.length === 0) continue;
		graphs[graphId] = { nodes, edges };
		total += nodes.length + edges.length;
	}
	if (total === 0) return;

	// our connection back to this peer may still be getting (re)established -- retry until it is open
	const conn = peer.connections[peerId];
	if (!conn || !conn.open) {
		if (attempt < 20) setTimeout(() => sendNodes(peerId, attempt + 1), 500);
		return;
	}
	console.log('Sending ' + total + ' nodes+edges across ' + Object.keys(graphs).length + ' graphs to ' + peerId);
	conn.send({
		type: 'nodes',
		graphs,
		nodes: graphs[SCENE_GRAPH]?.nodes ?? [],
		edges: graphs[SCENE_GRAPH]?.edges ?? []
	});
}
