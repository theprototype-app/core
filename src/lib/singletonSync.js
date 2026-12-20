// NET-08: ONE SHAPE FOR A SCENE SINGLETON (environment, music, sound edits, scene physics, post, bake, transport, patch).
//
// A singleton is one latest-wins record on a `changedAt` stamp: the handshake pushes `{type, ...state}`, a local write
// sends the same, a receiver takes a NEWER stamp silently (golden rule 1). Two receive rules exist today and each family
// keeps its own: `equalWins` takes an equal stamp (an ordered DataConnection means an equal stamp arrived later, the
// scenephysics / transport / patch rule), without it only a strictly newer one is taken (environment, music, sound
// edits, bake). The pull answer (`getscenepost`, `getscenebake`) retries until the conn opens: peerjs silently drops
// anything sent earlier (golden rule 2).
//
// The family module keeps its message name, its exports, its normalize and its store; this leaf holds no state.

import { get } from 'svelte/store';
import { sessionNow } from './sessionClock';
import { peers } from '../stores/appStore';
import { retryUntilOpen } from './netBackoff.js';
import { sendToPeer } from './wire/send.js';

/**
 * A stamp above both the session clock and the previous one: a gesture writes several times inside one millisecond, and
 * a receiver that refuses an equal or older stamp would drop every write after the first.
 * @param {number} prev
 */
export function nextStamp(prev) {
	return Math.max(sessionNow(), prev + 1);
}

/**
 * @template {Record<string, any>} T
 * @typedef {{
 *   type: string, state: () => T, equalWins?: boolean,
 *   pullMessages?: () => Record<string, any>[], pullTries?: number, pullMs?: number
 * }} SingletonSpec
 *   `state` = the record as it goes on the wire (spread under `type`); `pullMessages` = what a pull answer sends (default
 *   the one state message; an empty list sends nothing, "never set, nothing to say")
 */

/** @template {Record<string, any>} T @param {SingletonSpec<T>} spec */
export function createSingletonSync(spec) {
	/** the handshake / write message @returns {T & {type: string}} */
	const message = () => ({ type: spec.type, ...spec.state() });

	/** @param {Record<string, any>} [msg] the message to send to every peer (default the current state) */
	function broadcast(msg) {
		/** @type {any} */
		const peer = get(peers);
		if (peer) peer.send(msg ?? message());
	}

	/**
	 * the receive gate: true when an incoming stamp is taken over the current one (both already numbers, read the
	 * family's way) @param {number} incoming @param {number} current
	 */
	function newer(incoming, current) {
		return spec.equalWins ? incoming >= current : incoming > current;
	}

	/** answer a pull, retrying until the conn opens @param {string} peerId @param {number} [attempt] */
	function sendTo(peerId, attempt = 0) {
		/** @type {any} */
		const peer = get(peers);
		if (!peer) return;
		const msgs = spec.pullMessages ? spec.pullMessages() : [message()];
		if (!msgs.length) return;
		const conn = peer.connections?.[peerId];
		if (!conn || !conn.open) {
			retryUntilOpen(attempt, spec.pullTries ?? 20, spec.pullMs ?? 500, (n) => sendTo(peerId, n));
			return;
		}
		for (const msg of msgs) sendToPeer(conn, msg);
	}

	return { message, broadcast, newer, sendTo };
}
