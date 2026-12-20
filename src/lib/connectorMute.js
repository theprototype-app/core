// 113-final, owner Q6b (6 Dec): the host's (or an admin's) "Mute AI lines" for a PERSON. The Chat lines that person's own
// connector posts from their tab (marked "<name> (agent)") are HIDDEN for everyone else in the session. Display only:
// nothing is dropped on the wire, their AI is not stopped, and Unmute shows the lines again. An invited agent peer keeps
// its own "Mute agent" (agentChat.muteAgent); this is the same idea for a connector, which has no peer of its own.
//
// One small wire message, `connectormute` {to, mute}: believed only from the session's host or an admin; the host hands
// the list to a late joiner. A LEAF (stores only): peerHandler, Users, ChatSession and showTool read it.
import { writable, get } from 'svelte/store';
import { peers } from '../stores/appStore.js';
import { sessionHost } from './connectionState';
import { rolesInfo } from './cloudHooks';
import { sendToPeer } from './wire/send.js';

/** the people whose connector lines are hidden (lower-case peer ids) */
export const mutedConnectors = writable(/** @type {string[]} */ ([]));

/** @param {unknown} id */
const norm = (id) => String(id ?? '').toLowerCase();

/** are this person's connector lines hidden? @param {unknown} id @param {string[]} [list] */
export const connectorMutedPeer = (id, list = get(mutedConnectors)) => !!id && list.includes(norm(id));

/** may this tab mute: the host, or an admin (the rule of an agent's Mute) */
export function canMuteConnectors() {
	/** @type {any} */
	const ri = get(rolesInfo);
	if (ri) return !!ri.amAdmin || (get(sessionHost) === null && ri.myRole !== 'viewer');
	return get(sessionHost) === null;
}

/** @param {string} id @param {boolean} mute */
function apply(id, mute) {
	const key = norm(id);
	if (!key) return;
	mutedConnectors.update((list) => (mute ? (list.includes(key) ? list : [...list, key]) : list.filter((x) => x !== key)));
}

/**
 * Mute or unmute a person's connector lines for everyone. @param {string} peerId @param {boolean} mute
 * @returns {boolean} sent
 */
export function setConnectorMute(peerId, mute) {
	if (!peerId || !canMuteConnectors()) return false;
	apply(peerId, !!mute);
	try {
		/** @type {any} */ (get(peers))?.send?.({ type: 'connectormute', to: String(peerId), mute: !!mute });
		return true;
	} catch {
		return false;
	}
}

/**
 * peerHandler's `connectormute`: believed only from the host or an admin (a guest's own claim changes nothing).
 * @param {string} from @param {any} data @param {{host?: string | null, roleOf?: (id: string) => any}} [facts] tests
 */
export function receiveConnectorMute(from, data, facts) {
	if (!data || typeof data.to !== 'string' || typeof data.mute !== 'boolean') return false;
	const host = facts ? facts.host : get(sessionHost);
	/** @type {any} */
	const ri = facts ? { roleOf: facts.roleOf } : get(rolesInfo);
	const admin = typeof ri?.roleOf === 'function' && ri.roleOf(from) === 'admin';
	if (!(admin || (host && norm(host) === norm(from)))) return false;
	apply(data.to, data.mute);
	return true;
}

/** the host hands its list to a late joiner @param {{send: (m: any) => void}} conn */
export function sendConnectorMutesTo(conn) {
	if (get(sessionHost) !== null) return;
	for (const to of get(mutedConnectors)) {
		try {
			sendToPeer(conn, { type: 'connectormute', to, mute: true });
		} catch {}
	}
}

/** a new session: nobody is muted */
export function resetConnectorMutes() {
	mutedConnectors.set([]);
}
