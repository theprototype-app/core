// 48 S2 — replication + history for sequences (the hudSync shape).
//
// Lives apart from sequences.js so that module stays a leaf; this is the module whose BODY
// calls registerHistoryKind, so it must never be reachable from history's own imports.
//
// Wire: `seq` {id, doc} / `seqdelete` {id, changedAt} per edit, `seqs` {seqs} as the
// late-joiner reply to `getseqs` (requestFullState). No `handleDisconnected` cleanup:
// sequences are scene data, not per-peer state.
//
// 77: a received document MERGES with ours (sequenceMerge.js — per-item / per-track stamps and
// tombstones), so two peers editing one cut at once both keep their edits; when the merge holds
// something the sender lacked, it goes back out once. A document relayed by an OLDER peer
// (unstamped since its last change) takes the old rule: latest wins on `changedAt`, refusing
// only a STRICTLY older one (an ordered DataConnection makes an equal stamp "later"). Undo
// re-applies only what its own step changed (applyDelta), never a whole old document.

import { recordEntry } from './history';
import { registerHistoryKind } from './historyKinds';
import {
	sequences,
	sequenceOf,
	setSequence,
	registerSequenceBroadcast,
	registerSequenceHistory
} from './sequences';
import { get } from 'svelte/store';
import { normalizeSequence } from './sequenceCore';
import { adoptSequenceSync } from './sequenceBoot';
import { isStamped, stampChanges } from './sequenceMerge';
import { createDocSync } from './docSync.js';
import { mergeSequences, sameContent, applyDelta } from './sequenceMergeJoin'; // boot-diet-195: the lazy half

/** @param {any} a @param {any} b */
function sameDoc(a, b) {
	if (!a || !b) return a === b;
	return sameContent({ ...a, changedAt: 0 }, { ...b, changedAt: 0 });
}

// NET-06: the shared keyed-document shape (createDocSync); sequences bring their own merge (77) as the appliers
const sync = createDocSync({
	type: 'seq',
	deleteType: 'seqdelete',
	allType: 'seqs',
	allField: 'seqs',
	keyField: 'id',
	skipEmpty: true,
	holdInGesture: true,
	normalize: normalizeSequence,
	docOf: sequenceOf,
	all: () => get(sequences),
	write: (id, doc, opts) => setSequence(id, doc, opts),
	kind: 'seq',
	record: recordEntry,
	same: sameDoc,
	applyOne: applyRemoteSequence,
	applyDelete: applyRemoteSequenceDelete
});

// ---- outbound -------------------------------------------------------------------

/**
 * Full-state reply for a late joiner (golden rule 3), retried until the conn is OPEN —
 * peerjs silently drops anything sent earlier (golden rule 2). Nothing is sent for no sequences.
 * @param {string} peerId
 */
export function sendSequences(peerId) {
	sync.sendAll(peerId);
}

// ---- inbound --------------------------------------------------------------------

/** @param {any} data */
export function applyRemoteSequence(data) {
	const id = typeof data?.id === 'string' ? data.id : '';
	if (!id || !data?.doc || typeof data.doc !== 'object') return;
	const incoming = normalizeSequence({ ...data.doc, id });
	const mine = sequenceOf(id);
	// silent: a receiver must not re-broadcast, and a remote edit is not OUR undo step
	if (!mine || !isStamped(mine) || !isStamped(incoming)) {
		if (mine && (mine.changedAt ?? 0) > (incoming.changedAt ?? 0)) return;
		// an older peer's whole-document edit: adopted into the stamps, so a later merge with a
		// third peer does not quietly undo it
		const doc = mine && !isStamped(incoming) ? stampChanges(mine, incoming, incoming.changedAt) : incoming;
		setSequence(id, doc, { silent: true, raw: true, stamp: incoming.changedAt });
		return;
	}
	const merged = mergeSequences(mine, incoming);
	if (sameContent(merged, mine) && JSON.stringify(merged.gone ?? {}) === JSON.stringify(mine.gone ?? {})) {
		if (!sameContent(merged, incoming)) sync.broadcast(id, merged);
		return;
	}
	setSequence(id, merged, { silent: true, raw: true, stamp: merged.changedAt });
	// the sender lacks something we had: one send back (content-idempotent, so it settles)
	if (!sameContent(merged, incoming)) sync.broadcast(id, merged);
}

/** @param {any} data */
export function applyRemoteSequenceDelete(data) {
	const id = typeof data?.id === 'string' ? data.id : '';
	if (!id) return;
	const mine = sequenceOf(id);
	if (!mine || (mine.changedAt ?? 0) > (Number(data?.changedAt) || 0)) return;
	setSequence(id, null, { silent: true });
}

/** The whole map, from a `getseqs` reply. @param {any} data */
export function applyRemoteSequences(data) {
	sync.applyAll(data);
}

// ---- history --------------------------------------------------------------------

// A drag writes on every pointermove; ONE undo step and ONE broadcast per gesture.
export const beginSequenceGesture = sync.beginGesture;
export const endSequenceGesture = sync.endGesture;
/** Drop an open gesture, putting the document back as it was (Esc on a drag). */
export const cancelSequenceGesture = sync.cancelGesture;

registerHistoryKind('seq', (/** @type {any} */ entry, /** @type {any} */ state) => {
	// `state` IS entry.before or entry.after — an IDENTITY comparison (the hud/anim idiom)
	const undoing = state === entry.before;
	const doc = undoing ? entry.before : entry.after;
	const other = undoing ? entry.after : entry.before;
	// 77: only what THIS step changed goes back, onto the document as it is now (a peer's edit
	// since stays) — a created / deleted sequence is still the whole document
	const cur = sequenceOf(entry.key);
	const next = doc && other && cur ? applyDelta(cur, other, doc) : doc;
	// through the single write path, so an undo replicates exactly like an edit. History
	// mutes its own recording while applying, so this cannot re-record.
	setSequence(entry.key, next ? { ...next, changedAt: undefined } : null, { whole: true });
	return true;
});

// ---- wiring ---------------------------------------------------------------------

/** @type {(()=>void)[]} */
let disposers = [];

/** Install the seams. Idempotent. */
export function startSequenceSync() {
	if (disposers.length) return;
	disposers.push(registerSequenceBroadcast(localBroadcast));
	disposers.push(registerSequenceHistory(localHistory));
}

/** a local write -> the peers (sequenceBoot hands over the ones made before this module loaded)
 * @param {string} id @param {any} doc @param {number} [at] when the write was made, for one that waited */
export function localBroadcast(id, doc, at) {
	sync.onWrite(id, doc, at); // inside a gesture: the end sends the settled doc once
}

/** a local write -> one undo step @param {string} id @param {any} before @param {any} after */
export function localHistory(id, before, after) {
	sync.onHistory(id, before, after);
}

/** Test seam. */
export function stopSequenceSync() {
	for (const dispose of disposers) dispose();
	disposers = [];
	sync.clearGestures();
}

/** test/debug view */
export function sequenceSyncDebug() {
	return { wired: disposers.length > 0, gestures: sync.gestureKeys() };
}

// boot-diet-195: the boot's door (sequenceBoot) gets this module the moment it runs, and hands over what waited
adoptSequenceSync({ startSequenceSync, localBroadcast, localHistory, applyRemoteSequence, applyRemoteSequenceDelete, applyRemoteSequences, sendSequences });
