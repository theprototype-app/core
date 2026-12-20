// NET-06: ONE SHAPE FOR A FAMILY OF KEYED SCENE DOCUMENTS (shader graphs, HUDs, ...).
//
// Each family has four messages: `x` (one document, latest-wins on `changedAt`), `xdelete` (a tombstone with its own
// stamp), `xs` (the whole map, the late joiner's reply) and the `getxs` pull that asks for it. A receiver applies
// SILENTLY and never re-broadcasts (golden rule 1); an equal stamp is accepted (a DataConnection is ordered, so equal
// means "arrived later in the same millisecond"; refusing it dropped every write of a fast gesture after the first).
// A gesture (a drag, a scrub) is ONE undo step: the document before it is kept and one entry is recorded at its end.
//
// The family module keeps its message names, its exports, its data module and its history registration (the module
// whose body calls registerHistoryKind must stay out of history's import subtree, so history is passed in as
// `record`, never imported here).

import { get } from 'svelte/store';
import { sessionNow } from './sessionClock';
import { peers } from '../stores/appStore';
import { retryUntilOpen } from './netBackoff.js';
import { sendToPeer } from './wire/send.js';

/**
 * @typedef {{
 *   type: string, deleteType: string, allType: string, allField: string,
 *   normalize: (doc: any) => any, docOf: (key: string) => any, all: () => Record<string, any>,
 *   write: (key: string, doc: any, opts?: any) => void, kind: string, record: (entry: any) => void,
 *   holdInGesture?: boolean, keyField?: string, skipEmpty?: boolean, same?: (a: any, b: any) => boolean,
 *   applyOne?: (data: any) => void, applyDelete?: (data: any) => void
 * }} DocSyncSpec
 *   `write` = the family's single write path (`{silent: true}` from the applier);
 *   `holdInGesture` = a gesture's writes are not broadcast, the end sends the final document once;
 *   `keyField` = the wire's key field (default `key`; sequences say `id`); `skipEmpty` = no late-joiner reply for an
 *   empty map; `same` = "nothing changed" for history (default: the same JSON); `applyOne` / `applyDelete` = a family
 *   with its own merge (sequences) brings its own appliers, the rest of the shape stays shared
 */

/** @param {DocSyncSpec} spec */
export function createDocSync(spec) {
	/** what goes on the wire: the normalized doc, so an older peer gets every field it knows @param {any} doc */
	const wireDoc = (doc) => (doc ? spec.normalize(doc) : null);
	/** key -> the document before an open gesture @type {Map<string, any>} */
	const gestures = new Map();
	const keyField = spec.keyField ?? 'key';
	const same = spec.same ?? ((/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a) === JSON.stringify(b));

	/** @param {string} key @param {any} doc @param {number} [at] when a delete was made (default: now) */
	function broadcast(key, doc, at) {
		/** @type {any} */
		const peer = get(peers);
		if (!peer) return;
		if (doc) peer.send({ type: spec.type, [keyField]: key, doc: wireDoc(doc) });
		else peer.send({ type: spec.deleteType, [keyField]: key, changedAt: at ?? sessionNow() });
	}

	/**
	 * Full-state reply for a late joiner. Retry until the conn is open: peerjs silently drops anything sent before.
	 * @param {string} peerId @param {number} [tries]
	 */
	function sendAll(peerId, tries = 0) {
		/** @type {any} */
		const peer = get(peers);
		const conn = peer?.peer?.connections?.[peerId]?.[0] ?? peer?.connections?.[peerId];
		if (!conn) return;
		if (spec.skipEmpty && !Object.keys(spec.all()).length) return;
		if (!conn.open) {
			retryUntilOpen(tries, 40, 250, (n) => sendAll(peerId, n));
			return;
		}
		/** @type {Record<string, any>} */
		const out = {};
		for (const [key, doc] of Object.entries(spec.all())) out[key] = wireDoc(doc);
		sendToPeer(conn, { type: spec.allType, [spec.allField]: out });
	}

	/** one document from a peer, latest-wins on `changedAt` (only a STRICTLY older one is refused) @param {any} data */
	function latestWins(data) {
		const key = data?.key;
		if (!key || !data?.doc) return;
		const incoming = spec.normalize(data.doc);
		const mine = spec.docOf(key);
		if (mine && (mine.changedAt ?? 0) > (incoming.changedAt ?? 0)) return;
		spec.write(key, incoming, { silent: true, stamp: incoming.changedAt });
	}

	/** @param {any} data */
	function deleteLatestWins(data) {
		const key = data?.key;
		if (!key) return;
		const mine = spec.docOf(key);
		if (mine && (mine.changedAt ?? 0) > (data?.changedAt ?? 0)) return;
		spec.write(key, null, { silent: true });
	}

	const applyOne = spec.applyOne ?? latestWins;
	const applyDelete = spec.applyDelete ?? deleteLatestWins;

	/** the whole map, from the late joiner's reply @param {any} data */
	function applyAll(data) {
		const docs = data?.[spec.allField];
		if (!docs || typeof docs !== 'object') return;
		for (const [key, doc] of Object.entries(docs)) applyOne({ [keyField]: key, doc });
	}

	/** @param {string} key */
	function beginGesture(key) {
		if (!gestures.has(key)) gestures.set(key, spec.docOf(key));
	}

	/** @param {string} key */
	function endGesture(key) {
		if (!gestures.has(key)) return;
		const before = gestures.get(key);
		gestures.delete(key);
		const after = spec.docOf(key);
		if (same(before, after)) return;
		spec.record({ kind: spec.kind, key, before, after });
		if (spec.holdInGesture) broadcast(key, after);
	}

	/** drop an open gesture, putting the document back as it was (Esc on a drag) @param {string} key */
	function cancelGesture(key) {
		if (!gestures.has(key)) return;
		const before = gestures.get(key);
		gestures.delete(key);
		spec.write(key, before, { silent: true, raw: true });
	}

	return {
		broadcast,
		sendAll,
		applyOne,
		applyDelete,
		applyAll,
		beginGesture,
		endGesture,
		cancelGesture,
		/** @param {string} key */
		gestureActive: (key) => gestures.has(key),
		/** the data module's broadcast seam @param {string} key @param {any} doc @param {number} [at] */
		onWrite(key, doc, at) {
			if (spec.holdInGesture && gestures.has(key)) return;
			broadcast(key, doc, at);
		},
		/** the data module's history seam: inside a gesture the entry waits for its end @param {string} key @param {any} before @param {any} after */
		onHistory(key, before, after) {
			if (gestures.has(key)) return;
			if (same(before, after)) return;
			spec.record({ kind: spec.kind, key, before, after });
		},
		clearGestures: () => gestures.clear(),
		gestureKeys: () => [...gestures.keys()]
	};
}
