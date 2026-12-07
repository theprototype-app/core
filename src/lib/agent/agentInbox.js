// Roadmap 56 — THE AGENT PAGE's INBOX, wired (behaviour: ./agentInboxCore.js). Reached only by dynamic
// imports: peerHandler's `agentchat` line on an agent page, and tpAgent.js. A person's page never loads it.
//
// The `.tpchat` store (56-media, `src/lib/chat/tpchatStore.js`) answers history for a chat this page did
// not witness (C11). It is found by a glob, so this file works with or without that module in the build.

import { get } from 'svelte/store';
import { createInbox, HEARTBEAT_MS } from './agentInboxCore.js';
export { arrivalEvent } from './agentInboxCore.js';
import { peers, userdata } from '../../stores/appStore.js';
import { sessionHost } from '$lib/connectionState';
import { knownRoleOf, rolesInfo } from '$lib/cloudHooks';
import { checkAgentName } from '../agentChatCore.js';
import { agentChatState, agentNameOf } from '../agentChat.js';
import { isAgentPeer } from '../inviteStore.js';
import { together3On } from '../ai/together3.js';
import { inviterChatState, inviterChatAnswer } from './confirmGate.js';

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
				conn.send(msg);
				return true;
			} catch {
				return false;
			}
		},
		readChat: async (chatId) => (await chatReader())?.(chatId) ?? null,
		// 113: the other open peers, agents named as they named themselves (to: a name / "agents", the rename rule)
		peerList: () => {
			const p = /** @type {any} */ (get(peers));
			const me = String(myId() ?? '').toLowerCase();
			const rows = /** @type {any[]} */ (get(userdata)) ?? [];
			const state = get(agentChatState);
			return [...(p?.openedPeers ?? [])]
				.map((id) => String(id))
				.filter((id) => id.toLowerCase() !== me)
				.map((id) => (isAgentPeer(id) ? { id, name: agentNameOf(rows, state, id), kind: 'agent' } : { id, name: nameOf(id), kind: 'person' }));
		},
		checkName: checkAgentName,
		toolNames: () => toolNamesHook?.() ?? []
	});
	const beat = inbox.heartbeat;
	// relay-no-agent: an answer held for an asking agent whose link was down leaves when the link is open again
	const flushOwed = () => {
		for (const id of /** @type {any} */ (get(peers))?.openedPeers ?? []) /** @type {any} */ (inbox).linkOpened(String(id));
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

/** 113-consent row 5: a session Chat line (peerHandler's `sent`, an agent page only) @param {string} fromPeer @param {any} data */
export function receiveChatLine(fromPeer, data) {
	return agentInbox().receiveChatLine(fromPeer, data);
}
