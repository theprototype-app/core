// 113-final (owner answers, 6 Dec): Q6a, an invited agent (a bridge) asks the person who invited it, on their screen,
// whether it may post in this session's Chat. The agent page sends one `agentconfirmreq` with `own: "chat"` to the host
// (invites are made and checked in the host's tab); the host's tab words the card itself and answers `agentconfirmans`.
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { cards, sent, withdrawn, isAgent, peersStore, people, hostStore, writable } = await vi.hoisted(async () => {
	const { writable } = await import('svelte/store');
	return {
		writable,
		cards: /** @type {{text: string, actions: {label: string, action: () => void}[]}[]} */ ([]),
		sent: /** @type {[string, any][]} */ ([]),
		withdrawn: /** @type {string[]} */ ([]),
		isAgent: new Set(['AGENT']),
		peersStore: writable(/** @type {any} */ (null)),
		people: writable(/** @type {any[]} */ ([])),
		hostStore: writable(/** @type {string | null} */ (null))
	};
});
vi.mock('../../src/stores/appStore.js', () => ({
	peers: peersStore,
	userdata: people,
	showToast: (/** @type {string} */ text, /** @type {any[]} */ actions) => cards.push({ text, actions: actions ?? [] }),
	showAskToast: (/** @type {string} */ _id, /** @type {string} */ text, /** @type {any[]} */ actions) => cards.push({ text, actions: actions ?? [] }),
	withdrawAskToast: (/** @type {string} */ id) => withdrawn.push(id),
	dismissToastById: () => {},
	notificationActions: writable({})
}));
vi.mock('$lib/cloudHooks', () => ({ rolesInfo: writable(null) }));
vi.mock('$lib/connectionState', () => ({ sessionHost: hostStore }));
vi.mock('$lib/inviteStore', () => ({ isAgentPeer: (/** @type {string} */ id) => isAgent.has(id) }));
vi.mock('$lib/debugHookRegistry.js', () => ({ registerDebugHook: () => {} }));
vi.mock('../../src/lib/debugHookRegistry.js', () => ({ registerDebugHook: () => {} }));
vi.mock('../../src/lib/agent/agentMode.js', () => ({ agentRequested: () => true }));
vi.mock('$lib/connector/connectorStore.js', () => ({ connectorState: writable({ who: 'Claude' }) }));

import { handleConfirmRelay, inviterChatAnswer, inviterChatState, resetInviterChatForTest } from '../../src/lib/agent/confirmGate.js';
import { setTogether3ForTest, TOGETHER3_WORDS as W } from '../../src/lib/ai/together3.js';
import { validateWireMessage } from '../../src/lib/wireValidate.js';
import { createInbox } from '../../src/lib/agent/agentInboxCore.js';

const open = (/** @type {string[]} */ ids, me = 'ME') =>
	peersStore.set({ peer: { id: me }, connections: Object.fromEntries(ids.map((id) => [id, { open: true, send: (/** @type {any} */ m) => sent.push([id, m]) }])) });

beforeEach(() => {
	cards.length = 0;
	sent.length = 0;
	withdrawn.length = 0;
	resetInviterChatForTest();
	setTogether3ForTest(true);
	people.set([['AGENT', 'Builder', 0, 0, 0, {}, { kind: 'agent' }]]);
});

describe('Q6a: the agent page asks its inviter (the host)', () => {
	it('one question to the host, own: "chat", the summary is the table\'s words; pending until answered', () => {
		hostStore.set('HOST');
		open(['HOST', 'OTHER']);
		expect(inviterChatState()).toBe('none');
		expect(inviterChatAnswer('Builder')).toBe('pending');
		expect(sent).toHaveLength(1);
		const [to, msg] = sent[0];
		expect(to).toBe('HOST');
		expect(msg).toMatchObject({ type: 'agentconfirmreq', tool: 'show.say', own: 'chat', summary: W.chat, who: 'Builder' });
		expect(validateWireMessage(msg)).toBeTruthy();
		// asked once: a second call does not ask again
		expect(inviterChatAnswer('Builder')).toBe('pending');
		expect(sent).toHaveLength(1);
		// only the host it asked answers
		handleConfirmRelay('OTHER', { type: 'agentconfirmans', id: msg.id, allow: true });
		expect(inviterChatState()).toBe('pending');
		handleConfirmRelay('HOST', { type: 'agentconfirmans', id: msg.id, allow: true });
		expect(inviterChatState()).toBe('allowed');
	});
	it('a question the host could not show (another card of this agent is open) is no No: it is asked again', () => {
		hostStore.set('HOST');
		open(['HOST']);
		inviterChatAnswer('Builder');
		handleConfirmRelay('HOST', { type: 'agentconfirmans', id: sent[0][1].id, allow: false, busy: true, error: 'a question from you is already waiting for an answer' });
		expect(inviterChatState()).toBe('none');
		expect(inviterChatAnswer('Builder')).toBe('pending');
		expect(sent).toHaveLength(2);
	});
	it('a No stays No for the page (not asked again)', () => {
		hostStore.set('HOST');
		open(['HOST']);
		inviterChatAnswer('Builder');
		handleConfirmRelay('HOST', { type: 'agentconfirmans', id: sent[0][1].id, allow: false });
		expect(inviterChatAnswer('Builder')).toBe('denied');
		expect(sent).toHaveLength(1);
	});
	it('no host, the link down or the flag off: nobody to ask', () => {
		hostStore.set(null);
		open(['HOST']);
		expect(inviterChatAnswer('Builder')).toBe('none');
		hostStore.set('HOST');
		open([]);
		expect(inviterChatAnswer('Builder')).toBe('none');
		open(['HOST']);
		setTogether3ForTest(false);
		expect(inviterChatAnswer('Builder')).toBe('none');
		expect(sent).toHaveLength(0);
	});
	it('the wire carries only own: "chat"', () => {
		const base = { type: 'agentconfirmreq', id: 'q1', tool: 'show.say', summary: W.chat };
		expect(validateWireMessage({ ...base, own: 'chat' })).toBeTruthy();
		expect(validateWireMessage({ ...base, own: 'lock' })).toBeFalsy();
	});
});

describe('Q6a: the host\'s card (words of its own, Allow / No)', () => {
	const ask = { type: 'agentconfirmreq', id: 'q-1', tool: 'show.say', summary: 'anything the asker wrote', own: 'chat', who: 'Spoof' };
	it('in the host\'s tab, from an agent peer: the table\'s sentence with the name the host knows; Allow answers yes', () => {
		hostStore.set(null);
		open(['AGENT']);
		handleConfirmRelay('AGENT', ask);
		expect(cards).toHaveLength(1);
		expect(cards[0].text).toBe("Let Builder post in this session's Chat? Everyone here sees its messages, marked as from Builder (agent).");
		expect(cards[0].actions.map((a) => a.label)).toEqual(['Allow', 'No']);
		cards[0].actions[0].action();
		expect(sent).toEqual([['AGENT', { type: 'agentconfirmans', id: 'q-1', allow: true }]]);
	});
	it('No answers no; one card per agent at a time', () => {
		hostStore.set(null);
		open(['AGENT']);
		handleConfirmRelay('AGENT', ask);
		handleConfirmRelay('AGENT', { ...ask, id: 'q-2' });
		expect(cards).toHaveLength(1);
		expect(sent[0][1]).toMatchObject({ id: 'q-2', allow: false, busy: true }); // not shown is not a No
		cards[0].actions[1].action();
		expect(sent[1]).toEqual(['AGENT', { type: 'agentconfirmans', id: 'q-1', allow: false }]);
	});
	// fable-read-193: the agent's page forgets a No on reload; the host's tab keeps it
	it('a No is kept in the host\'s tab: the same agent, or one back under a new id with the same name, gets no second card', () => {
		hostStore.set(null);
		open(['AGENT', 'AGENT2']);
		handleConfirmRelay('AGENT', ask);
		cards[0].actions[1].action();
		handleConfirmRelay('AGENT', { ...ask, id: 'q-3' });
		expect(cards).toHaveLength(1);
		expect(sent[1]).toEqual(['AGENT', { type: 'agentconfirmans', id: 'q-3', allow: false, error: 'the person who invited you said No: Chat stays off for you in this session' }]);
		// reloaded: a new peer id, the name the host knows is the same
		people.set([['AGENT', 'Builder', 0, 0, 0, {}, { kind: 'agent' }], ['AGENT2', ' builder', 0, 0, 0, {}, { kind: 'agent' }]]);
		isAgent.add('AGENT2');
		handleConfirmRelay('AGENT2', { ...ask, id: 'q-4' });
		isAgent.delete('AGENT2');
		expect(cards).toHaveLength(1);
		expect(sent[2][1]).toMatchObject({ id: 'q-4', allow: false });
	});
	it('an Allow is not a No: nothing is kept against the agent', () => {
		hostStore.set(null);
		open(['AGENT']);
		handleConfirmRelay('AGENT', ask);
		cards[0].actions[0].action();
		handleConfirmRelay('AGENT', { ...ask, id: 'q-5' });
		expect(cards).toHaveLength(2);
		cards[1].actions[0].action();
	});
	it('an unanswered card is withdrawn when the question expires; a late press answers nothing; the next ask gets a new card', () => {
		vi.useFakeTimers();
		try {
			hostStore.set(null);
			open(['AGENT']);
			handleConfirmRelay('AGENT', ask);
			expect(withdrawn).toEqual([]);
			vi.advanceTimersByTime(10 * 60 * 1000 + 1);
			expect(withdrawn).toEqual(['agent-chat-ask:AGENT']);
			cards[0].actions[0].action();
			expect(sent).toEqual([]);
			handleConfirmRelay('AGENT', { ...ask, id: 'q-6' });
			expect(cards).toHaveLength(2);
			cards[1].actions[0].action();
			expect(sent).toEqual([['AGENT', { type: 'agentconfirmans', id: 'q-6', allow: true }]]);
		} finally {
			vi.useRealTimers();
		}
	});
	it('refused with no card: a person (not an agent), a tab that is not the host, the flag off, another own kind', () => {
		open(['AGENT', 'PERSON']);
		hostStore.set(null);
		handleConfirmRelay('PERSON', ask);
		hostStore.set('HOST');
		handleConfirmRelay('AGENT', ask);
		hostStore.set(null);
		setTogether3ForTest(false);
		handleConfirmRelay('AGENT', ask);
		setTogether3ForTest(true);
		handleConfirmRelay('AGENT', { ...ask, own: 'lock' });
		expect(cards).toHaveLength(0);
		expect(sent.map(([, m]) => m.allow)).toEqual([false, false, false, false]);
	});
});

describe('Q6a: reply {to: "chat"} on the agent page reads the inviter\'s answer', () => {
	const make = (/** @type {any} */ over) => {
		/** @type {any[]} */ const chat = [];
		const inbox = createInbox({
			selfId: () => 'agent1',
			roleOf: () => 'editor',
			host: () => 'host1',
			nameOf: () => 'Claude',
			myName: () => 'Claude',
			send: () => {},
			now: () => 1000,
			setTimer: () => 0,
			clearTimer: () => {},
			peerList: () => [],
			together3: () => true,
			sendChat: (text, mark) => (chat.push({ text, ...mark }), true),
			...over
		});
		return { inbox, chat };
	};
	it('pending: asked, nothing posted; denied: refused; allowed: posted; nobody to ask: the old refusal', () => {
		let st = /** @type {any} */ ('pending');
		/** @type {string[]} */ const asked = [];
		const { inbox, chat } = make({ chatAllowed: () => st === 'allowed', chatAsk: (/** @type {string} */ n) => (asked.push(n), st) });
		expect(inbox.reply({ to: 'chat', text: 'hi' })).toMatchObject({ ok: false, pending: true, asked: true });
		expect(asked).toEqual(['Claude']);
		st = 'denied';
		expect(inbox.reply({ to: 'chat', text: 'hi' })).toMatchObject({ ok: false, refused: true, denied: true });
		st = 'none';
		expect(inbox.reply({ to: 'chat', text: 'hi' })).toMatchObject({ ok: false, refused: true });
		st = 'allowed';
		expect(inbox.reply({ to: 'chat', text: 'hi' })).toMatchObject({ ok: true, to: 'chat' });
		expect(chat).toEqual([{ text: 'hi', agent: 'Claude' }]);
	});
	it('an empty line or a / command is refused before anyone is asked', () => {
		/** @type {string[]} */ const asked = [];
		const { inbox } = make({ chatAsk: (/** @type {string} */ n) => (asked.push(n), 'pending') });
		expect(inbox.reply({ to: 'chat', text: '' }).ok).toBe(false);
		expect(inbox.reply({ to: 'chat', text: '/kick' }).ok).toBe(false);
		expect(asked).toEqual([]);
	});
});
