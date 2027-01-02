// SR2 (2.0.2): WHO is carrying what, as this peer sees it. A peer carrying an object (a Play grab, an
// Interact carry, a VR grip) marks its pose stream `held: true`; every receiver notes the sender here
// and GrabIndicators draws that peer's avatar over the object. Nothing else is on the wire: a hold is
// only as alive as its stream, so it ends by itself HOLD_TTL_MS after the last held pose (the carry
// streams send at 20 Hz; the slowest stream floor is 8 Hz), or at once when the same peer sends the
// object un-held (its release pose). Local and display-only: never saved, never sent on.

export const HOLD_TTL_MS = 400;

/** @type {Map<string, {peer: string, until: number}>} object uuid -> holder */
const holds = new Map();

/** A `move` from `peer` about `uuid` was applied. @param {string} uuid @param {string} peer
 * @param {boolean} held the message said `held: true` @param {number} now */
export function noteRemoteHold(uuid, peer, held, now) {
	if (!uuid || !peer) return;
	if (held) holds.set(uuid, { peer, until: now + HOLD_TTL_MS });
	else if (holds.get(uuid)?.peer === peer) holds.delete(uuid); // its own release pose
}

/** the live holds, expired ones dropped @param {number} now @returns {{uuid: string, peer: string}[]} */
export function remoteHoldsNow(now) {
	/** @type {{uuid: string, peer: string}[]} */
	const out = [];
	for (const [uuid, h] of holds) {
		if (h.until <= now) holds.delete(uuid);
		else out.push({ uuid, peer: h.peer });
	}
	return out;
}

/** who holds `uuid` right now, or null @param {string} uuid @param {number} now */
export function remoteHolderOf(uuid, now) {
	const h = holds.get(uuid);
	return h && h.until > now ? h.peer : null;
}

/** the session ended or the scene changed */
export function clearRemoteHolds() {
	holds.clear();
}
