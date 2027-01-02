// Roadmap 56 — THE AGENT PAGE's INBOX, wired (behaviour: ./agentInboxCore.js). Reached only by dynamic
// imports: peerHandler's `agentchat` line on an agent page, and tpAgent.js. A person's page never loads it.
//
// The `.tpchat` store (56-media, `src/lib/chat/tpchatStore.js`) answers history for a chat this page did
// not witness (C11). It is found by a glob, so this file works with or without that module in the build.

import { get } from 'svelte/store';
import { createInbox, HEARTBEAT_MS } from './agentInboxCore.js';
export { arrivalEvent, relayAllowed } from './agentInboxCore.js';
import { peers, userdata } from '../../stores/appStore.js';
import { sessionHost } from '$lib/connectionState';
import { knownRoleOf, rolesInfo } from '$lib/cloudHooks';
import { checkAgentName } from '../agentChatCore.js';
import { agentChatState, agentNameOf, setOriginCarry } from '../agentChat.js';
import { isAgentPeer } from '../inviteStore.js';
import { together3On } from '../ai/together3.js';
import { inviterChatState, inviterChatAnswer } from './confirmGate.js';
import { markTaskTarget, taskReplied } from '../busyMarkers.js'; // plan 90 A1/A10
import { sendToPeer } from '../wire/send.js';

const chatStores = import.meta.glob('../chat/tpchatStore.js');

/** @returns {Promise<((chatId: string) => any) | null>} */
async function chatReader() {
	const load = Object.values(chatStores)[0];
	if (!load) return null;
	try {
		const m = /** @type {any} */ (await load());
		return typeof m.readChat === 'function' ? m.readChat : null;
	} catch {
		return null;
	}
}

/** @param {string} id */
function nameOf(id) {
	const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((u) => Array.isArray(u) && u[0] === id);
	return row?.[1] ? String(row[1]) : '';
}

function myId() {
	const p = /** @type {any} */ (get(peers));
	return p?.peer?.id ?? p?.myId ?? null;
}

/** this page's open connection to the host it joined, or null (the host itself has none) */
function hostConn() {
	const host = String(get(sessionHost) ?? '').toLowerCase();
	const conns = /** @type {any} */ (get(peers))?.connections ?? {};
	const key = host ? Object.keys(conns).find((k) => k.toLowerCase() === host) : undefined;
	const conn = key ? conns[key] : null;
	return conn && conn.open ? conn : null;
}

/**
 * agentchat-via-host: the agents the session lists (not this page, not the host) while the link to the host is
 * open: the host can forward a whole message to them. Lower-case peer ids.
 * @returns {string[]}
 */
function hostReachableAgents() {
	if (!hostConn()) return [];
	const me = String(myId() ?? '').toLowerCase();
	const host = String(get(sessionHost) ?? '').toLowerCase();
	return (/** @type {any[]} */ (get(userdata)) ?? [])
		.filter((r) => Array.isArray(r) && r[6]?.kind === 'agent')
		.map((r) => String(r[0]).toLowerCase())
		.filter((id) => id && id !== me && id !== host);
}

/** agentchat-via-host: those of them this page has NO open link to (the host path is their only one) @returns {string[]} */
export function viaHostAgents() {
	const far = hostReachableAgents();
	if (!far.length) return far;
	const open = new Set([.../** @type {any} */ (get(peers))?.openedPeers ?? []].map((id) => String(id).toLowerCase()));
	return far.filter((id) => !open.has(id));
}

/** @type {ReturnType<typeof createInbox> | null} */
let inbox = null;
/** 113 row 3: this agent's tool names, for its status row (tpAgent sets it) @type {(() => string[]) | null} */
let toolNamesHook = null;
/** @param {() => string[]} fn */
export function setAgentToolNames(fn) {
	toolNamesHook = fn;
}

/** The page's one inbox (made on first use; the heartbeat starts with it). */
export function agentInbox() {
	if (inbox) return inbox;
	inbox = createInbox({
		selfId: myId,
		// the host we joined is trusted when the plugin did not come, as the receive gate trusts it (null = no roles)
		roleOf: (id) => (!get(rolesInfo) && id === get(sessionHost) ? null : knownRoleOf(id)),
		host: () => get(sessionHost),
		nameOf,
		myName: () => nameOf(myId()),
		send: (msg) => /** @type {any} */ (get(peers))?.send?.(msg),
		together3: together3On, // 113-consent row 5: Chat lines that @mention this agent
		sendChat: (text, mark) => {
			const p = /** @type {any} */ (get(peers));
			if (!p?.sendMessage) return false;
			p.sendMessage(text, 'sent', mark);
			return true;
		},
		// owner Q6a (6 Dec): the person who invited this agent answers "Let <agent> post in this session's Chat?" on their
		// own screen (the host's tab: invites are made and checked there); one answer for this page's session
		chatAllowed: () => inviterChatState() === 'allowed',
		chatAsk: (name) => inviterChatAnswer(name),
		// 113: a direct message to one agent: that peer's connection only (ids compared without case)
		sendTo: (id, msg) => {
			/** @type {any} */
			const conns = /** @type {any} */ (get(peers))?.connections ?? {};
			const key = Object.keys(conns).find((k) => k.toLowerCase() === String(id).toLowerCase());
			const conn = key ? conns[key] : null;
			if (!conn || !conn.open) return false;
			try {
				sendToPeer(conn, msg);
				return true;
			} catch {
				return false;
			}
		},
		// agentchat-via-host: no link to that agent, but the host we joined lists it: the host forwards (`relayTo`)
		sendVia: (id, msg) => {
			const to = String(id).toLowerCase();
			// any listed agent, linked or not: the inbox picks the path (its own link first, the host path kept a moment)
			if (!hostReachableAgents().includes(to)) return false;
			try {
				return sendToPeer(hostConn(), { ...msg, relayTo: to });
			} catch {
				return false;
			}
		},
		readChat: async (chatId) => (await chatReader())?.(chatId) ?? null,
		// plan 90 A1/A10: a delegated task's object is marked busy while this agent works on it
		onTaskTaken: (uuid, taskId) => void markTaskTarget(uuid, taskId),
		onTaskReply: (taskId, text, final) => taskReplied(taskId, text, final),
		// 113: the other open peers, agents named as they named themselves (to: a name / "agents", the rename rule)
		peerList: () => {
			const p = /** @type {any} */ (get(peers));
			const me = String(myId() ?? '').toLowerCase();
			const rows = /** @type {any[]} */ (get(userdata)) ?? [];
			const state = get(agentChatState);
			return [...(p?.openedPeers ?? [])]
				.map((id) => String(id))
				.filter((id) => id.toLowerCase() !== me)
				.map((id) => (isAgentPeer(id) ? { id, name: agentNameOf(rows, state, id), kind: 'agent' } : { id, name: nameOf(id), kind: 'person' }))
				.concat(viaHostAgents().map((id) => ({ id, name: agentNameOf(rows, state, id), kind: 'agent', via: 'host' })));
		},
		checkName: checkAgentName,
		toolNames: () => toolNamesHook?.() ?? []
	});
	setOriginCarry(inbox.carry); // a task this agent page hands on says whose request it is on
	const beat = inbox.heartbeat;
	// relay-no-agent: an answer held for an asking agent whose link was down leaves when the link is open again
	const flushOwed = () => {
		for (const id of /** @type {any} */ (get(peers))?.openedPeers ?? []) /** @type {any} */ (inbox).linkOpened(String(id));
		for (const id of viaHostAgents()) /** @type {any} */ (inbox).linkOpened(id); // agentchat-via-host: or the host forwards it
	};
	peers.subscribe(flushOwed);
	setInterval(() => {
		if (myId()) beat();
		flushOwed();
	}, HEARTBEAT_MS);
	return inbox;
}

/** peerHandler's `agentchat` line on an agent page @param {string} fromPeer @param {any} data */
export function receiveAgentChat(fromPeer, data) {
	agentInbox().receive(fromPeer, data);
}

/** the host could not pass on the message we asked it to (peerHandler checked the notice) @param {string} messageId */
export function receiveRefusal(messageId) {
	agentInbox().notDelivered(messageId);
}

/** 113-consent row 5: a session Chat line (peerHandler's `sent`, an agent page only) @param {string} fromPeer @param {any} data */
export function receiveChatLine(fromPeer, data) {
	return agentInbox().receiveChatLine(fromPeer, data);
}
