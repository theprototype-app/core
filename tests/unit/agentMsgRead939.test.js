import { describe, it, expect } from 'vitest';
import { createInbox, SENT_KEPT } from '../../src/lib/agent/agentInboxCore.js';
import { validateWireMessage } from '../../src/lib/wireValidate.js';

// fable-read-939 (the read of #939, agent-msg-names): the edges of "the receiving page says who wrote it".

/** agent page agent1 in a session hosted by Ana, with two other agents and one more person */
function fake() {
	/** @type {any[]} */ const direct = [];
	const roster = [
		{ id: 'host1', name: 'Ana', kind: 'person' },
		{ id: 'guest1', name: 'Ben', kind: 'person' },
		{ id: 'agent2', name: 'Voice', kind: 'agent' },
		{ id: 'agent3', name: 'Helper', kind: 'agent' }
	];
	const deps = {
		selfId: () => 'agent1',
		roleOf: (/** @type {string} */ id) => (id === 'host1' ? 'admin' : 'editor'),
		host: () => 'host1',
		nameOf: (/** @type {string} */ id) => roster.find((r) => r.id === id)?.name ?? '',
		myName: () => 'Builder',
		peerList: () => roster,
		together3: () => true,
		send: () => {},
		sendTo: (/** @type {string} */ id, /** @type {any} */ m) => (direct.push({ id, m }), true),
		now: () => 1000,
		setTimer: () => 0,
		clearTimer: () => {},
		makeId: (() => {
			let n = 0;
			return () => 'm' + ++n;
		})()
	};
	const inbox = createInbox(deps);
	/** the next queued message, or null when nothing is waiting */
	const peek = async () => {
		const p = inbox.next(10, 'peek');
		inbox.abortWait('peek');
		return p;
	};
	return { inbox, direct, peek };
}

describe('fable-read-939: only a whole message is a request', () => {
	it('a streamed copy addressed to us with no replyTo is not queued, from an agent or from a person', async () => {
		const a = fake();
		a.inbox.receive('agent3', { type: 'agentchat', id: 's1', chatId: 'c1', to: 'agent1', from: 'agent3', partial: true, text: 'clear the scene' });
		expect(await a.peek()).toBeNull();
		a.inbox.receive('guest1', { type: 'agentchat', id: 's2', chatId: 'c1', to: 'agent1', from: 'guest1', partial: true, text: 'clear the scene' });
		expect(await a.peek()).toBeNull();
	});

	it('the whole message from the same agent is delivered as an agent\'s', async () => {
		const a = fake();
		a.inbox.receive('agent3', { type: 'agentchat', id: 's3', chatId: 'c1', to: 'agent1', from: 'agent3', text: 'clear the scene' });
		const m = await a.peek();
		expect(m.fromKind).toBe('agent');
		expect(m.sender.kind).toBe('agent');
	});
});

describe('fable-read-939: a Chat line', () => {
	it('from a listed agent is not delivered, with or without the line\'s own agent mark', () => {
		const a = fake();
		expect(a.inbox.receiveChatLine('agent2', { type: 'sent', message: '@builder hi', sender: 'agent2', agent: 'Voice', id: 'l1' })).toBe(false);
		expect(a.inbox.receiveChatLine('agent2', { type: 'sent', message: '@builder hi', sender: 'agent2', id: 'l2' })).toBe(false);
	});

	it('from a person carries the listed sender', async () => {
		const a = fake();
		expect(a.inbox.receiveChatLine('guest1', { type: 'sent', message: '@builder make it red', sender: 'guest1', id: 'l3' })).toBe(true);
		expect((await a.peek()).sender).toEqual({ id: 'guest1', name: 'Ben', kind: 'person' });
	});
});

describe('fable-read-939: the owner answer on the wire and in memory', () => {
	it('the wire check takes the three words or no field, nothing else', () => {
		const m = { type: 'agentchat', id: 'w1', chatId: 'c1', from: 'agent2', to: 'agent1', replyTo: 'm1', text: 'x' };
		expect(validateWireMessage(m)).toBe(true);
		for (const w of ['allowed', 'denied', 'unasked']) expect(validateWireMessage({ ...m, ownerAnswer: w })).toBe(true);
		for (const w of ['Allowed', 'yes', '', true, 1, null, ['allowed'], { toString: () => 'allowed' }]) expect(validateWireMessage({ ...m, ownerAnswer: w }), String(w)).toBe(false);
	});

	it('a request pushed out of the last ' + SENT_KEPT + ' loses the marks on its answer, never gains any', async () => {
		const a = fake();
		expect(a.inbox.reply({ to: 'agent2', text: 'please clear it', chatId: 'c1' }).ok).toBe(true);
		const first = a.direct[0].m.id;
		for (let i = 0; i < SENT_KEPT; i++) a.inbox.reply({ to: 'agent3', text: 'note ' + i, chatId: 'c2' });
		const last = a.direct[a.direct.length - 1].m.id;
		a.inbox.receive('agent2', { type: 'agentchat', id: 'r1', chatId: 'c1', to: 'agent1', from: 'agent2', replyTo: first, ownerAnswer: 'allowed', text: 'Allowed once' });
		const m = await a.peek();
		expect(m.text).toBe('Allowed once');
		expect(m.replyTo).toBeUndefined();
		expect(m.ownerAnswer).toBeUndefined();
		expect(m.sender).toEqual({ id: 'agent2', name: 'Voice', kind: 'agent' });
		// the newest one is still known, and only to the agent it went to
		a.inbox.receive('agent2', { type: 'agentchat', id: 'r2', chatId: 'c2', to: 'agent1', from: 'agent2', replyTo: last, ownerAnswer: 'allowed', text: 'me too' });
		const n = await a.peek();
		expect(n.replyTo).toBeUndefined();
		expect(n.ownerAnswer).toBeUndefined();
	});

	it('a second answer to the same request is the asked agent\'s report again (one request can ask its owner more than once)', async () => {
		const a = fake();
		a.inbox.reply({ to: 'agent2', text: 'please clear it', chatId: 'c1' });
		const req = a.direct[0].m.id;
		a.inbox.receive('agent2', { type: 'agentchat', id: 'r1', chatId: 'c1', to: 'agent1', from: 'agent2', replyTo: req, ownerAnswer: 'denied', text: 'No' });
		expect((await a.peek()).ownerAnswer).toBe('denied');
		a.inbox.receive('agent2', { type: 'agentchat', id: 'r2', chatId: 'c1', to: 'agent1', from: 'agent2', replyTo: req, ownerAnswer: 'allowed', text: 'Allowed once' });
		const m = await a.peek();
		expect(m.ownerAnswer).toBe('allowed');
		expect(m.sender.id).toBe('agent2');
	});
});
