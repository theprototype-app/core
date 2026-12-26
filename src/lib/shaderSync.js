// Replication + history for shader graph documents (plan SH2).
//
// Lives apart from `shaderGraph.js` on purpose: that module owns the DATA and exposes
// broadcast/history SEAMS, so it imports neither `peers` nor `history` and stays a leaf.
// This one closes the loop. It is also the module whose BODY calls registerHistoryKind,
// which must never be reachable from history's own import subtree (the flowGraphs/joints
// rule) — nothing in that subtree imports shaderSync.
//
// Model: graphs are keyed documents, so this follows `animdata`'s latest-wins-PER-KEY
// shape rather than the scenePhysics singleton. A receiver applies and NEVER
// re-broadcasts (golden rule 1); a late joiner pulls the whole map (golden rule 3).

import { recordEntry, sameJson, beginHistoryBatch, endHistoryBatch, historyBatchOpen } from './history';
import { registerHistoryKind, registerHistoryMerge } from './historyKinds';
import { createDocSync } from './docSync.js';
import {
	shaderGraphs,
	shaderGraphOf,
	setShaderGraphFor,
	normalizeShaderGraph,
	registerShaderBroadcast,
	registerShaderHistory,
	registerShaderMove
} from './shaderGraph';
import { get } from 'svelte/store';

// NET-06: the four messages, latest-wins, the late joiner's reply and the gesture are the shared document shape
const docs = createDocSync({
	type: 'shadergraph',
	deleteType: 'shadergraphdelete',
	allType: 'shadergraphs',
	allField: 'graphs',
	normalize: normalizeShaderGraph,
	docOf: shaderGraphOf,
	all: () => get(shaderGraphs),
	write: setShaderGraphFor,
	kind: 'shadergraph',
	record: recordEntry
});

/** Full-state reply for a late joiner (retries until the conn is open). @param {string} peerId @param {number} [tries] */
export const sendShaderGraphs = docs.sendAll;
/** One document from a peer, latest-wins on `changedAt`. @param {any} data */
export const applyRemoteShaderGraph = docs.applyOne;
/** @param {any} data */
export const applyRemoteShaderGraphDelete = docs.applyDelete;
/** The whole map, from a `getshadergraphs` reply. @param {any} data */
export const applyRemoteShaderGraphs = docs.applyAll;
// A drag writes many times a second; ONE undo step covers the whole gesture.
/** @param {string} key */
export const beginShaderGesture = docs.beginGesture;
/** @param {string} key */
export const endShaderGesture = docs.endGesture;
/** Is a gesture open for this key? (tests/debug) @param {string} key */
export const shaderGestureActive = docs.gestureActive;

// 37 R26: one scrub/typing gesture on a graph field is ONE step (historyGesture.js)
registerHistoryMerge('shadergraph', {
	merge(top, next) {
		if (top.key !== next.key) return false;
		top.after = next.after;
		return true;
	},
	noop: (e) => sameJson(e.before, e.after)
});

registerHistoryKind('shadergraph', (/** @type {any} */ entry, /** @type {any} */ state) => {
	// `state` IS the doc history hands us (applyState passes entry.before or entry.after),
	// so the direction is an IDENTITY comparison - the idiom every other kind uses. This
	// read `state.present`, a flag that does not exist on a graph document, so it was
	// ALWAYS falsy and redo restored `before`: undo worked and redo silently did nothing.
	// Measured on release/next before the fix: 2 nodes -> undo 1 -> redo 1.
	const doc = state === entry.before ? entry.before : entry.after;
	// goes through the SINGLE write path, so undo replicates and recompiles exactly like
	// an edit does. History mutes its own recording while applying, so this cannot
	// re-record; the broadcast is deliberate (the joints precedent).
	setShaderGraphFor(entry.key, doc ?? null);
	return true;
});

// ---- wiring ---------------------------------------------------------------------

/** @type {(()=>void)[]} */
let disposers = [];

/** Install the seams. Idempotent. */
export function startShaderSync() {
	if (disposers.length) return;
	disposers.push(registerShaderBroadcast(docs.onWrite));
	// 105-slot-shaders: "Only this slot" / "All slots" moves a document between an object's two keys — two
	// ordinary `shadergraph` writes (the wire and save shapes do not change), ONE undo step
	disposers.push(
		registerShaderMove((fromKey, toKey, doc) => {
			const own = !historyBatchOpen();
			if (own) beginHistoryBatch();
			setShaderGraphFor(toKey, structuredClone(doc));
			setShaderGraphFor(fromKey, null);
			if (own) endHistoryBatch('Move shader');
			return true;
		})
	);
	disposers.push(
		// inside a gesture the entry is deferred to endShaderGesture
		registerShaderHistory(docs.onHistory)
	);
}

/** Test seam. */
export function stopShaderSync() {
	for (const dispose of disposers) dispose();
	disposers = [];
	docs.clearGestures();
}

/** test/debug view */
export function shaderSyncDebug() {
	return { wired: disposers.length > 0, gestures: docs.gestureKeys() };
}
