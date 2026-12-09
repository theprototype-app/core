import { get } from 'svelte/store';
import { customNodeDefs, flowGraphs, updateGraph } from '../stores/flowStore';
import { peers } from '../stores/appStore';
import { normalizeNodeDefs } from './sceneSchema.js';
import { privateSceneNow, holdNodeDef, unholdNodeDef, isNodeDefHeld, takeHeldNodeDefs } from './privateHold.js';
import { retryUntilOpen } from './netBackoff.js';
import { noteNodeVersion, defVersionKey, cleanDefinitionV } from './nodes/nodeVersions.js';

// User-designed node definitions ({id, name, params[], code}) — replicated
// with the annotations pattern: CRUD broadcasts + full sync in the handshake.
// Node instances reference defs by data.defId; the runtime executes def.code.

/** @param {string} id */
export function findNodeDef(id) {
	return get(customNodeDefs).find((def) => def.id === id) ?? null;
}

/** Build node.data defaults for an instance of a def @param {any} def */
export function defDefaults(def) {
	const data = { defId: def.id };
	(def.params ?? []).forEach((param) => {
		data[param.key] = param.kind === 'select' ? param.options?.[0] : param.min ?? 0;
	});
	return data;
}

// --- remote appliers (no re-broadcast) ---

/** @param {any} def */
export function applyNodeDef(def) {
	// FORM-23: the definition's own version (absent = 1); a module's steps for it stay noted
	if (typeof def?.id === 'string') noteNodeVersion(defVersionKey(def.id), { v: cleanDefinitionV(def.v) ?? 1 });
	customNodeDefs.update((defs) => {
		const existing = defs.findIndex((d) => d.id === def.id);
		if (existing >= 0) return defs.map((d, i) => (i === existing ? def : d));
		return [...defs, def];
	});
	// B4.5: a def edit can REMOVE params — prune edges into now-gone input
	// sockets. Runs in the applier so every peer prunes identically (a
	// deterministic invariant, never a broadcast).
	pruneCustomNodeEdges(def.id);
}

/** B4.5: drop edges targeting a custom-node input whose def param no longer
 * exists (deleted-handle edges would dangle + diverge). H1: instances can live
 * in ANY graph document — prune each graph. @param {string} defId */
export function pruneCustomNodeEdges(defId) {
	const def = get(customNodeDefs).find((d) => d.id === defId);
	const valid = new Set((def?.params ?? []).filter((/** @type {any} */ p) => p.kind === 'range').map((/** @type {any} */ p) => p.key));
	for (const [graphId, graph] of Object.entries(get(flowGraphs))) {
		const instances = new Set(
			graph.nodes.filter((/** @type {any} */ n) => n.data?.defId === defId).map((/** @type {any} */ n) => n.id)
		);
		if (!instances.size) continue;
		const dangling = graph.edges.some(
			(/** @type {any} */ e) => instances.has(e.target) && e.targetHandle && !valid.has(e.targetHandle)
		);
		if (dangling)
			updateGraph(graphId, (g) => ({
				nodes: g.nodes,
				edges: g.edges.filter(
					(/** @type {any} */ e) => !(instances.has(e.target) && e.targetHandle && !valid.has(e.targetHandle))
				)
			}));
	}
}

/** B4.5: snapshot post-pass — a stale peer's snapshot must not resurrect
 * dangling custom-node edges (drift-heal safe). */
export function pruneAllCustomNodeEdges() {
	get(customNodeDefs).forEach((def) => pruneCustomNodeEdges(def.id));
}

/** @param {string} id */
export function applyNodeDefDelete(id) {
	customNodeDefs.update((defs) => defs.filter((d) => d.id !== id));
}

/** @param {any[]} defs */
export function applyNodeDefsSnapshot(defs) {
	if (Array.isArray(defs)) defs.forEach(applyNodeDef);
}

// --- local actions (apply + broadcast) ---

/** Create or update a definition @param {any} def */
export function saveNodeDef(def) {
	// FORM-23: an edit keeps the definition's version (the designer does not know the field)
	const kept = findNodeDef(def?.id)?.v;
	if (kept && def.v === undefined) def = { ...def, v: kept };
	applyNodeDef(def);
	// saved in a privately opened scene: it stays out of every later snapshot until that scene is shared
	const scene = privateSceneNow();
	if (scene !== null) holdNodeDef(def?.id, scene);
	else unholdNodeDef(def?.id);
	/** @type {any} */
	const peer = get(peers);
	if (peer) peer.send({ type: 'nodedef', def: def });
}

/** @param {string} id */
export function deleteNodeDef(id) {
	applyNodeDefDelete(id);
	unholdNodeDef(id);
	/** @type {any} */
	const peer = get(peers);
	if (peer) peer.send({ type: 'nodedefdelete', id: id });
}

/**
 * Send all definitions to a peer (handshake). Retries until the connection
 * back to them is open — earlier messages are dropped by peerjs.
 * @param {string} peerId
 */
export function sendNodeDefs(peerId, attempt = 0) {
	/** @type {any} */
	const peer = get(peers);
	if (!peer) return;
	const defs = get(customNodeDefs).filter((d) => !isNodeDefHeld(d.id));
	if (defs.length === 0) return;
	const conn = peer.connections[peerId];
	if (!conn || !conn.open) {
		retryUntilOpen(attempt, 20, 500, (n) => sendNodeDefs(peerId, n));
		return;
	}
	conn.send({ type: 'nodedefs', defs: defs });
}

// --- 2.0-n3c (formatMinor 3): the definitions travel IN the scene file ---
// customNodeDefs was a session store with no save path, so a scene with a custom node, reloaded
// alone, had instances and no definition (an "Unknown node" card that runs nothing). A save now
// carries every definition the session holds (omitted when there are none: byte-identical), and a
// load MERGES them by id (the handshake snapshot's rule: a definition somebody in the room made is
// never dropped by opening a scene) and replicates them on the ordinary `nodedefs` snapshot.

/**
 * The definitions to save: the ones some node in `graphs` RUNS (by `data.defId`), or null when none is.
 * Only used ones, because the store also holds every installed module's seeded definitions
 * (`mod-<id>-<key>`, sdk/nodes.js): saving the whole store wrote a module's nodes into every scene and
 * made a scene with no custom node differ from a 1.68 save. Without `graphs`: every definition.
 * @param {Record<string, {nodes?: any[]}>} [graphs] @returns {any[] | null}
 */
export function customNodeDefsSnapshot(graphs) {
	let defs = get(customNodeDefs);
	if (graphs) {
		const used = new Set();
		for (const g of Object.values(graphs)) for (const n of g?.nodes ?? []) if (typeof n?.data?.defId === 'string') used.add(n.data.defId);
		defs = defs.filter((d) => used.has(d.id));
	}
	return defs.length ? structuredClone(defs) : null;
}

/**
 * Restore a file's definitions (checked by the 101 F2 scene rows first). Returns what was dropped.
 * @param {any} list @param {boolean} [replicate] @returns {{path: string, reason: string}[]}
 */
export function customNodeDefsRestore(list, replicate = false) {
	const { defs, dropped } = normalizeNodeDefs(list);
	if (dropped.length) console.warn('[nodeDefs] dropped while loading:', dropped);
	if (!defs.length) return dropped;
	applyNodeDefsSnapshot(defs);
	const scene = privateSceneNow();
	if (scene !== null) holdSceneNodeDefs(defs, scene);
	else if (replicate) defs.forEach((d) => unholdNodeDef(d.id));
	/** @type {any} */
	const peer = get(peers);
	if (replicate && peer) peer.send({ type: 'nodedefs', defs });
	return dropped;
}

/**
 * A scene was opened PRIVATELY: the definitions its file carried stay out of every snapshot this page
 * sends, also after the person is back in the session. (The open marks the scene private after the
 * load, so the load itself cannot know.) @param {any} list @param {string} scene
 */
export function holdSceneNodeDefs(list, scene) {
	if (Array.isArray(list)) for (const d of list) holdNodeDef(d?.id, scene);
}

/** The same scene opened openly: its definitions are the session's again @param {any} list */
export function unholdSceneNodeDefs(list) {
	if (Array.isArray(list)) for (const d of list) unholdNodeDef(d?.id);
}

/** Share: the shared scene's held definitions go to the session now @param {string} scene @returns {number} */
export function shareHeldNodeDefs(scene) {
	const ids = new Set(takeHeldNodeDefs(scene));
	const defs = get(customNodeDefs).filter((d) => ids.has(d.id));
	/** @type {any} */
	const peer = get(peers);
	if (defs.length && peer) peer.send({ type: 'nodedefs', defs });
	return defs.length;
}
