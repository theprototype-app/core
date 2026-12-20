// 55 (1.48.1, 41's voice-Claude finding b): WHO holds a lock, said in the AI tools' skip. "locked by another peer"
// left an agent guessing which object and whom to ask; the skip now names both. A leaf (stores only), shared by
// tools.js and flowTools.js.

import { get } from 'svelte/store';
import { lockedObjects } from '../../stores/sceneStore.js';
import { userdata } from '../../stores/appStore.js';
import { remoteAgentOf } from '../agentLocks.js';
import { busyRefusal } from '../busyMarkers.js';

/** @param {string} uuid @returns {{peerId: string, name: string} | null} the peer holding the object's lock */
export function lockHolder(uuid) {
	const row = /** @type {any[]} */ (get(lockedObjects)).find((l) => l?.[1] === uuid);
	if (!row) return null;
	const peerId = String(row[0] ?? '');
	const user = /** @type {any[]} */ (get(userdata) ?? []).find((u) => u?.[0] === peerId);
	const agent = remoteAgentOf(peerId, uuid); // 113-consent row 6: an agent in that tab holds it
	return { peerId, name: String(user?.[1] ?? ''), ...(agent ? { agent } : {}) };
}

/**
 * The skip text: the object (by name when it has one) and who holds it. Pure over its inputs (exported for the unit test).
 * @param {string} uuid @param {string} objectName @param {{peerId: string, name: string, agent?: string}} holder
 */
export function lockNoteText(uuid, objectName, holder) {
	const what = objectName ? '"' + objectName + '" (' + uuid + ')' : uuid;
	const who = holder.name ? holder.name + ' (peer ' + holder.peerId + ')' : 'peer ' + holder.peerId;
	// 113-consent row 6: an agent's lock names the agent, then whose tab it works in
	if (holder.agent) return what + ' is locked by ' + holder.agent + ' (agent, working for ' + who + ') — try again when it lets go, or ask ' + (holder.name || 'them');
	return what + ' is locked by ' + who + ' — they are editing it; try again when they let go';
}

/** @param {string} uuid @param {any} [object] @returns {string | null} the skip text, or null when nobody holds it */
export function lockSkip(uuid, object) {
	// plan 90 A2: another page's agent is building it (a soft hold: agents are refused, people are asked)
	const busy = busyRefusal(uuid);
	if (busy) return busy;
	const holder = lockHolder(uuid);
	return holder ? lockNoteText(uuid, String(object?.name ?? ''), holder) : null;
}

/**
 * card-maker-2: held by another peer itself, through a parent (the holder drags it along) or through a part inside
 * it (that part would jump mid-drag). The Tidy moves (Spread, Randomise) leave such objects where they are.
 * @param {any} o @returns {boolean}
 */
export function heldInTree(o) {
	const held = new Set(/** @type {any[]} */ (get(lockedObjects)).map((l) => l?.[1]));
	if (!held.size || !o) return false;
	for (let p = o; p; p = p.parent) if (held.has(p.uuid)) return true;
	let hit = false;
	o.traverse?.((/** @type {any} */ c) => {
		if (held.has(c.uuid)) hit = true;
	});
	return hit;
}
