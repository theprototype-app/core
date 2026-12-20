// LIB-01 (c): the session seed on the wire (sessionSeed.js holds the value and the order).
//
// ONE message, `{type: 'seed', seed: [value, at]}`, room-scoped like the graphs it serves:
//   - sent to a peer just BEFORE the `nodes` snapshot it asked for, so a late joiner holds the seed
//     before its first code node runs (nodesHandler.sendNodes);
//   - sent to everyone when this tab mints one while connected, or loads a save that brings one;
//   - answered with ours when ours wins, and passed on when theirs does (a peer linked only to the
//     host still hears it), so any two tabs that can reach each other end on the same seed.
// Adoption is strict (sessionSeed.seedWins is a total order), so the passing-on cannot loop.

import { get } from 'svelte/store';
import { peers } from '../stores/appStore';
import { sessionSeed, sessionSeedWire, mergeSessionSeed, loadSessionSeed, onSessionSeed } from './sessionSeed.js';
import { sendToPeer } from './wire/send.js';

/** @param {any} conn */
function sendTo(conn) {
	const seed = sessionSeedWire();
	if (!seed || !conn?.open) return;
	try {
		sendToPeer(conn, { type: 'seed', seed });
	} catch (error) {
		console.warn('[seed] send failed:', error);
	}
}

/** to every linked peer (room rules apply in peer.send) */
function broadcast() {
	const seed = sessionSeedWire();
	/** @type {any} */
	const peer = get(peers);
	if (seed && peer) peer.send({ type: 'seed', seed });
}

/** The seed ahead of a `nodes` snapshot: this tab holds graphs, so it holds (or now mints) the seed. @param {any} conn */
export function sendSeedBeforeNodes(conn) {
	sessionSeed();
	sendTo(conn);
}

/**
 * A peer's `seed` message.
 * @param {any} data the message @param {any} conn the link it came on
 * @returns {'adopted' | 'same' | 'kept' | 'bad'}
 */
export function applySeed(data, conn) {
	const result = mergeSessionSeed(data?.seed);
	if (result === 'kept') sendTo(conn);
	else if (result === 'adopted') {
		/** @type {any} */
		const peer = get(peers);
		const seed = sessionSeedWire();
		for (const [id, other] of Object.entries(peer?.connections ?? {})) {
			if (id === conn?.peer || !(/** @type {any} */ (other)?.open)) continue;
			try {
				sendToPeer(other, { type: 'seed', seed });
			} catch {
				/* a link that closed under us: its next snapshot brings the seed */
			}
		}
	}
	return result;
}

/**
 * A scene was loaded. `replicate` true: the save's seed becomes the session's and is sent (a save
 * without one changes nothing). false (a travel every peer runs itself, a scene that is not shared):
 * the value is taken locally and nothing is sent; every peer that runs the same load holds the same value.
 * @param {any} payload @param {boolean} replicate
 */
export function restoreSessionSeed(payload, replicate) {
	if (loadSessionSeed(payload?.seed, { local: !replicate }) && replicate) broadcast();
}

// a seed minted while linked (the first code node of an empty session) is told at once, so two tabs that
// both minted settle within one round trip instead of rolling apart
onSessionSeed((_, why) => {
	if (why === 'mint') broadcast();
});
