// THE ONE SEND TO A PEER (2.0, NET-12): every message that leaves on a peer's link goes through `sendToPeer`.
//
// `PeerConnection.broadcast` (peerHandler.svelte.js) runs the room, private-scene and share-or-stash rules per
// peer and then sends here; a reply or a handshake line addressed to ONE peer calls this directly. Both end in
// the link's own `send`, which the link layer wraps once per link (peerHandler `handleData`: the rejoin-proof
// hold, the draft gate, the scratch-key scrub), so no path reaches a peer around those.
//
// `scripts/check-link-send.cjs` (CI) fails on a link `.send(` anywhere else in src/.
import { get } from 'svelte/store';
import { peers } from '../../stores/appStore';
import { noteWire } from '../sceneBudget';

/** Direct sends since load, and how many of them the private-scene rule names (see `setPrivateProbe`). */
/** @type {{direct: number, failed: number, privateNamed: number, privateNamedTypes: Record<string, number>}} */
const stats = { direct: 0, failed: 0, privateNamed: 0, privateNamedTypes: {} };

/** The types of the last direct sends, oldest first (types only: no ids, no payload). A suite reads the order of
 * a handshake from it: `sendStats().direct` says how many there were, so a slice of the tail is "since then". */
/** @type {string[]} */
const recent = [];
const RECENT_MAX = 256;

/** @type {((msg: any) => boolean) | null} */
let privateProbe = null;

/**
 * The link layer's answer to "does the private-scene rule of `broadcast` name this message right now"
 * (peerHandler `withholdFrom`, its two private lines). A direct send is judged by its caller, as it always
 * was; this only COUNTS the ones the rule names, so a suite can pin the number (`sendStats().privateNamed`).
 * @param {((msg: any) => boolean) | null} fn
 */
export function setPrivateProbe(fn) {
	privateProbe = fn;
}

/**
 * Send one message to one peer.
 * @param {any} target a peer id (its stable link is looked up), or the link the caller already holds
 * @param {any} msg
 * @param {{counted?: boolean}} [opts] `counted: false`: `broadcast` has counted this message already
 * @returns {boolean} true when the message was handed to the link, false when there is no link to hand it to;
 * a send the link itself refuses throws, as the link's own `send` does
 */
export function sendToPeer(target, msg, opts) {
	/** @type {any} */
	const conn = typeof target === 'string' ? /** @type {any} */ (get(peers))?.connections?.[target] : target;
	if (!conn || typeof conn.send !== 'function') return false;
	// counted BEFORE the link's own gates (the rejoin-proof hold, the draft gate) can still drop it: the counters
	// say what a caller tried to send, which is what the private probe is for; they never under-count
	if (opts?.counted !== false) {
		stats.direct++;
		noteWire('out', msg);
		if (recent.push(String(msg?.type)) > RECENT_MAX) recent.shift();
		if (privateProbe?.(msg)) {
			stats.privateNamed++;
			const type = String(msg?.type);
			stats.privateNamedTypes[type] = (stats.privateNamedTypes[type] ?? 0) + 1;
		}
	}
	try {
		conn.send(msg);
		return true;
	} catch (err) {
		// counted, and still the caller's to handle: `broadcast` logs it and goes on to the next peer, a reply
		// that watches for it stops its transfer
		stats.failed++;
		throw err;
	}
}

/** @returns {{direct: number, failed: number, privateNamed: number, privateNamedTypes: Record<string, number>, recent: string[]}} */
export function sendStats() {
	return { ...stats, privateNamedTypes: { ...stats.privateNamedTypes }, recent: recent.slice() };
}
