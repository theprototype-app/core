import { get } from 'svelte/store';
import { usedNodeLibrary, mergeNodeLibrary, preloadCodeNodesFor, getNodeLibrary, libraryDigest, libraryNeeds } from './nodes/library/libraryState.js'; // LIB-01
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
import { codeNode } from './scriptIO'; // NODE-06: pruneCustomControlEdges reads a code node's sockets (scriptIO imports nothing of ours)
import { heldByOther } from './lockHeld';
import { privateSceneNow } from './privateHold.js'; // a leaf: the private mark, read when a snapshot goes out
import { isViewer } from './objectPermissions';
import { cleanFlowNode, cleanFlowEdge } from './flowClean.js';
import { retryUntilOpen } from './netBackoff.js';
import { sendSeedBeforeNodes } from './sessionSeedSync.js';
import { sendToPeer } from './wire/send.js';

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

/** Live-slider previews: per `graphId\nid`, each previewed key's value from before the drag
 * (previewNodeData). A sent snapshot (sendNodes) carries these, never the preview; any other
 * write to a key (the drag's commit, a peer's edit) ends its preview. @type {Map<string, Record<string, any>>} */
const previewBefore = new Map();
let previewWrite = false;

/** @param {string} id @param {any} data @param {string} [graphId] */
export function updateFlowNodeData(id, data, graphId = SCENE_GRAPH) {
	const entry = previewWrite ? null : previewBefore.get(graphId + '\n' + id);
	if (entry) {
		for (const k of Object.keys(data ?? {})) delete entry[k];
		if (!Object.keys(entry).length) previewBefore.delete(graphId + '\n' + id);
	}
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
// ggp-reply-mark: the reply is MARKED. Each getnodes carries an id (`ask`) and the snapshot that answers it echoes
// the id (`re`); every other snapshot this build sends says `re: 0`. So a snapshot nobody asked for (a scene the peer
// loaded, a flow it copied, a heal) that lands between an ask and its reply is no longer taken for the reply, and an
// ask that is never answered (the peer's graphs were empty, it chose not to share) no longer waits for the next
// unasked snapshot. A peer older than this sends no `re`: for it the rule above stays (the next plain snapshot is the
// reply), but only for NODES_ASK_MS after the ask; later than that the snapshot is nobody's reply.
/** an UNMARKED snapshot (an older peer) answers an ask only this long after it was sent */
export const NODES_ASK_MS = 30000;
const ASKS_KEPT = 8; // per peer; a marked reply finds its ask however late it comes (a share question can wait minutes)
/** @type {Map<string, {id: number, at: number, keepOurs?: boolean}[]>} peerId -> the getnodes we sent it that are not answered yet, oldest first */
const nodesAsks = new Map();
let nextAskId = 1 + Math.floor(Math.random() * 0x3fffffff); // not 1: a reloaded page must not match a reply to its old self
/** @type {Map<string, number>} peerId -> the id of its latest getnodes we have not answered yet */
const asksToAnswer = new Map();
/** a wire value is an ask id: a positive safe integer @param {any} v @returns {v is number} */
const isAskId = (v) => Number.isSafeInteger(v) && v > 0;
/** @type {Map<string, number>} graphId \n nodeId \n key -> when we last wrote it here */
const localDataAt = new Map();
/** we are sending `peerId` a getnodes: the id it must carry as `ask`. `keepOurs`: that peer's page reloaded, so what it
 * holds is an older copy (its autosave): its reply only adds what we lack, as an objects reply to us does
 * @param {string} peerId @param {{keepOurs?: boolean}} [opts] @returns {number} */
export function noteNodesAsked(peerId, opts = {}) {
	const id = nextAskId++;
	if (!peerId) return id;
	const asks = nodesAsks.get(peerId) ?? [];
	asks.push({ id, at: Date.now(), ...(opts.keepOurs ? { keepOurs: true } : {}) });
	if (asks.length > ASKS_KEPT) asks.splice(0, asks.length - ASKS_KEPT);
	nodesAsks.set(peerId, asks);
	return id;
}
/** `peerId` sent us a getnodes with this `ask`: the reply echoes it (an older peer sends none) @param {string} peerId @param {any} ask */
export function noteNodesAskFrom(peerId, ask) {
	if (!peerId) return;
	if (isAskId(ask)) asksToAnswer.set(peerId, ask);
	else asksToAnswer.delete(peerId);
}
/**
 * Which of our asks does this snapshot from `from` answer? That ask, or undefined for a snapshot nobody asked for.
 * @param {string | undefined} from @param {any} re the snapshot's mark (undefined = an older peer) @param {boolean} plain no `replaceGraphs`
 */
function takeAsk(from, re, plain) {
	const asks = from ? nodesAsks.get(from) : undefined;
	if (!from || !asks?.length) return undefined;
	if (re === undefined) {
		// an older peer: the next plain snapshot is the reply (a `replaceGraphs` chunk, a flow given, leaves the ask open)
		const last = asks[asks.length - 1];
		if (plain) nodesAsks.delete(from);
		return Date.now() - last.at <= NODES_ASK_MS ? last : undefined;
	}
	const i = isAskId(re) ? asks.findIndex((a) => a.id === re) : -1;
	if (i < 0) return undefined; // `re: 0`, or an ask we no longer hold: not a reply, and the open asks stay open
	const answered = asks[i];
	asks.splice(0, i + 1); // the link is ordered: the peer saw the older asks first, and this answers them too
	if (!asks.length) nodesAsks.delete(from);
	return answered;
}
/** tests: the asks to `peerId` still open @param {string} peerId */
export function nodesAsksOpen(peerId) {
	return (nodesAsks.get(peerId) ?? []).map((a) => a.id);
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
export function mayWriteGraph(graphId) {
	return !isViewer() && (graphId === SCENE_GRAPH || !heldByOther(graphId));
}

/** Merge one graph's snapshot: known nodes update in place, unknown append. */
/** @param {string} graphId @param {any[]} nodes @param {any[]} edges @param {number} [askedAt] the reply's ask
 * @param {boolean} [keepOurs] the sender's copy is the older one: a node we hold stays as it is */
function mergeGraphSnapshot(graphId, nodes, edges, askedAt, keepOurs = false) {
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
				if (keepOurs) return n;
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

// Merge a full snapshot received from a peer: {graphs: {graphId: {nodes, edges}}}. Nodes we
// already have are updated in place (position + data) so drift heals when a
// resync arrives.
// 102-int-3: `replace` lists OBJECT graph ids the sender replaced whole (giving a flow to the selection, updating
// all copies, undoing either): those take the snapshot exactly — a merge would keep the old nodes running beside
// the new copies. Never the scene graph.
/** @param {Record<string, any>} graphs @param {any} [replace] @param {string} [from] its sender @param {any} [re] its reply mark (ggp-reply-mark; undefined from an older peer) @param {any} [library] LIB-01: the nodeLibrary that came with it */
export function applyNodesSnapshot(graphs, replace, from, re, library) {
	// LIB-01: the map before the instances it serves; the parser half starts if a node needs it
	if (library) mergeNodeLibrary(library);
	preloadCodeNodesFor({ graphs });
	const ask = takeAsk(from, re, replace === undefined);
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
			mergeGraphSnapshot(graphId, graph?.nodes ?? [], graph?.edges ?? [], ask?.at, ask?.keepOurs);
		}
	}
	// a stale snapshot must not resurrect edges into a control a custom node no longer has (NODE-06)...
	pruneCustomControlEdges();
	// H5: ...nor into removed embedded Object Flow sockets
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
		nodesAsks.clear();
		asksToAnswer.clear();
		return;
	}
	nodesAsks.delete(peerId);
	asksToAnswer.delete(peerId);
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
	if (data.lib !== undefined) noteLibraryDigest(data.peerId, data.lib); // LIB-01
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
	sendToPeer(conn, { type: 'getnodes', ask: noteNodesAsked(data.peerId) });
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
		const lib = myLibraryDigest(); // LIB-01: additive, absent when the scene has no library node
		peer.send({ type: 'nodesync', hash: graphHash(), count: count, ...(lib ? { lib } : {}) });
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
 * A LOCAL preview of a node-data patch while a person drags a live slider: this tab's graph
 * changes (its module rebuilds, its card redraws), nothing is sent and nothing is recorded.
 * The drag end commits the value with setNodeData + one undo entry, which brings every peer
 * (and this tab's own copy, if the drag was abandoned) to the same data.
 * @param {string} id @param {Record<string, any>} data @param {string} [graphId]
 */
export function previewNodeData(id, data, graphId) {
	const target = graphId ?? get(activeGraphId);
	const key = target + '\n' + id;
	const node = /** @type {any} */ (get(flowGraphs))?.[target]?.nodes?.find((/** @type {any} */ n) => n.id === id);
	const entry = previewBefore.get(key) ?? {};
	for (const k of Object.keys(data ?? {})) {
		if (!Object.hasOwn(entry, k)) entry[k] = node?.data?.[k];
		// a drag put back to its value from before is no longer a preview
		else if (entry[k] === data[k]) delete entry[k];
	}
	if (Object.keys(entry).length) previewBefore.set(key, entry);
	else previewBefore.delete(key);
	previewWrite = true;
	try {
		updateFlowNodeData(id, data, target);
	} finally {
		previewWrite = false;
	}
}

/**
 * Is a live-slider preview of this node open in THIS tab (its data holds values nobody else has)?
 * @param {string} id @param {string} [graphId] any graph when absent
 */
export function isNodePreviewing(id, graphId) {
	if (graphId) return previewBefore.has(graphId + '\n' + id);
	for (const key of previewBefore.keys()) if (key.endsWith('\n' + id)) return true;
	return false;
}

/** a node as peers last heard of it: an open preview's keys back to their values from before
 * @param {string} graphId @param {any} node */
export function withoutPreview(graphId, node) {
	const entry = previewBefore.get(graphId + '\n' + node?.id);
	return entry ? { ...node, data: { ...node.data, ...entry } } : node;
}

/**
 * Sends ALL node graphs to the given peer (late-joiner full state / drift heal).
 * The message is the {graphs} map (protocol 2: no second copy of the scene graph beside it). Waits for our outgoing connection to exist and open --
 * messages sent earlier are dropped by peerjs.
 * @param {string} peerId - The ID of the peer to send the nodes to.
 * @param {number} [attempt]
 * @param {number} [re] the ask this answers (replyNodes); 0 = nobody asked (a heal)
 */
export function sendNodes(peerId, attempt = 0, re = 0) {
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
		// 2.1.1: a live slider's preview stays in this tab (the snapshot carries the value from before it)
		const nodes = graph.nodes.map((n) => serializeNode(withoutPreview(graphId, n)));
		const edges = graph.edges.map(serializeEdge);
		if (nodes.length === 0 && edges.length === 0) continue;
		graphs[graphId] = { nodes, edges };
		total += nodes.length + edges.length;
	}
	if (total === 0) return;

	// our connection back to this peer may still be getting (re)established -- retry until it is open
	const conn = peer.connections[peerId];
	if (!conn || !conn.open) {
		retryUntilOpen(attempt, 20, 500, (n) => sendNodes(peerId, n, re));
		return;
	}
	// a snapshot is scene content: a scene open privately sends none, also one queued before it opened
	if (privateSceneNow() !== null) return;
	console.log('Sending ' + total + ' nodes+edges across ' + Object.keys(graphs).length + ' graphs to ' + peerId);
	sendSeedBeforeNodes(conn); // LIB-01 (c): the seed first, so the joiner's first code node rolls what ours rolls
	sendToPeer(conn, {
		type: 'nodes',
		graphs,
		// LIB-01: the library text the instances pin travels beside the graphs (the scene is the
		// authority: a peer runs THIS text, never its own bundled copy); absent when there is none
		...usedNodeLibrary(graphs),
		re
	});
}

// --- LIB-01: how two peers agree on library code. The join handshake (`modules`) and every
// nodesync carry ONE string, libraryDigest. A peer that holds an instance whose entry it lacks,
// and hears a digest that differs from its own, pulls the graphs (and the map with them) again. ---
/** @type {Map<string, string>} peerId -> the digest it last told us */
const libraryDigests = new Map();
let lastLibraryPull = 0;

/** our own digest ('' = no library node in this scene) */
export const myLibraryDigest = () => libraryDigest(getNodeLibrary());

/** @param {string} peerId @param {any} digest what the peer's handshake or nodesync said */
export function noteLibraryDigest(peerId, digest) {
	if (typeof digest !== 'string' || digest.length > 80) return;
	libraryDigests.set(peerId, digest);
	healLibraryFrom(peerId);
}

/** Pull the map again from `peerId` when it holds library text we need. At most one pull per 10 s.
 * @param {string} peerId @returns {boolean} whether a pull went out */
export function healLibraryFrom(peerId) {
	const theirs = libraryDigests.get(peerId);
	if (!theirs || theirs === myLibraryDigest() || !libraryNeeds(get(flowGraphs))) return false;
	/** @type {any} */
	const peer = get(peers);
	const conn = peer?.connections?.[peerId];
	const now = Date.now();
	if (!conn?.open || now - lastLibraryPull < 10000) return false;
	lastLibraryPull = now;
	sendToPeer(conn, { type: 'getnodes', ask: noteNodesAsked(peerId) });
	return true;
}

/** A module joined the scene's library here (an import, a paste, an agent): every peer gets the
 * map before the node that pins it, so no card ever shows "not in this scene" on the way.
 * Graphs and the library go only to peers the room allows. */
export function shareNodeLibrary() {
	/** @type {any} */
	const peer = get(peers);
	for (const [peerId, conn] of Object.entries(peer?.connections ?? {})) {
		// the same per-peer rules a broadcast of graphs obeys: the peer's room, its pending join
		if (!(/** @type {any} */ (conn)?.open) || peer.withholdFrom?.(peerId, { type: 'nodes' })) continue;
		sendNodes(peerId);
	}
}

/** tests / debug */
export function libraryDigestDebug() {
	return { mine: myLibraryDigest(), peers: Object.fromEntries(libraryDigests), lastLibraryPull };
}

/** Answer `peerId`'s getnodes: the snapshot, marked with the ask it answers. @param {string} peerId */
export function replyNodes(peerId) {
	const re = asksToAnswer.get(peerId) ?? 0;
	asksToAnswer.delete(peerId);
	sendNodes(peerId, 0, re);
}

/**
 * NODE-06: the snapshot post-pass (what customNodes.pruneAllCustomNodeEdges was). A stale peer's
 * snapshot must not bring back a wire into a control a custom node no longer has. Local and
 * deterministic (every peer drops the same wires), never a broadcast. A module that is not read
 * yet keeps its wires.
 */
export function pruneCustomControlEdges() {
	for (const [graphId, graph] of Object.entries(get(flowGraphs))) {
		/** @type {Set<string>} */
		const bad = new Set();
		for (const node of graph.nodes) {
			if (node.type !== 'script') continue;
			/** @type {any} */
			const cn = codeNode(node.data);
			if (!cn || !cn.ok || !cn.controls) continue;
			const names = new Set(cn.inputs.map((/** @type {any} */ s) => s.name));
			for (const e of graph.edges) if (e.target === node.id && e.targetHandle && !names.has(e.targetHandle)) bad.add(e.id);
		}
		if (bad.size) updateGraph(graphId, (g) => ({ nodes: g.nodes, edges: g.edges.filter((/** @type {any} */ e) => !bad.has(e.id)) }));
	}
}
