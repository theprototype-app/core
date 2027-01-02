import { describe, it, expect } from 'vitest';
import { createInbox, AGENT_RATE_MAX, arrivalEvent } from '../../src/lib/agent/agentInboxCore.js';
import { fileStamp, fileEvent } from '../../src/lib/ai/filesCore.js';
import { checkAgentName, foldName, applyAgentChat, emptyState, RENAMES_MAX, TASK_MAX } from '../../src/lib/agentChatCore.js';

// 113 agents-inbox: agents talk to each other through the inbox (row 1), and an agent names itself and
// says what it is doing (row 4). Fakes: a manual clock, a recording send, a roster with two agents.

function fake(self = 'agent1', over = {}) {
	/** @type {any[]} */ const sent = [];
	/** @type {any[]} */ const broadcast = [];
	/** @type {string[]} */ const direct = [];
	let t = 1000;
	const roster = [
		{ id: 'host1', name: 'Alex', kind: 'person' },
		{ id: 'agent1', name: 'Claude', kind: 'agent' },
		{ id: 'agent2', name: 'Voice', kind: 'agent' },
		{ id: 'agent3', name: 'Helper', kind: 'agent' }
	];
	const deps = {
		selfId: () => self,
		roleOf: () => 'editor',
		host: () => 'host1',
		nameOf: (/** @type {string} */ id) => roster.find((r) => r.id === id)?.name ?? '',
		myName: () => roster.find((r) => r.id === self)?.name ?? '',
		peerList: () => roster.filter((r) => r.id !== self),
		checkName: checkAgentName,
		toolNames: () => ['status', 'reply'],
		send: (/** @type {any} */ m) => (sent.push(m), broadcast.push(m)),
		sendTo: (/** @type {string} */ id, /** @type {any} */ m) => (sent.push(m), direct.push(id), true),
		now: () => t,
		setTimer: () => 0,
		clearTimer: () => {},
		...over
	};
	return { inbox: createInbox(deps), sent, broadcast, direct, roster, tick: (/** @type {number} */ ms) => (t += ms) };
}

/** what `a` sent, delivered to `b` over a's connection */
const pass = (/** @type {any} */ a, /** @type {any} */ b, /** @type {string} */ aId) => {
	for (const m of a.sent.splice(0)) if (m.text !== undefined || m.ask) b.inbox.receive(aId, m);
};

describe('113 row 1: an agent asks another agent', () => {
	it('reply to an agent peer id reaches that agent\'s wait_for_message, sender = the connection, kind agent', async () => {
		const a = fake('agent1');
		const b = fake('agent2');
		const r = a.inbox.reply({ to: 'agent2', text: 'can you paint the roof red?' });
		expect(r.ok).toBe(true);
		expect(a.sent[0]).toMatchObject({ type: 'agentchat', from: 'agent1', to: 'agent2', text: 'can you paint the roof red?' });
		expect(a.sent[0].partial).toBeUndefined(); // to an agent every call is one whole message
		pass(a, b, 'agent1');
		const got = await b.inbox.next(1000);
		expect(got).toMatchObject({ from: 'agent1', fromKind: 'agent', name: 'Claude', text: 'can you paint the roof red?' });
	});

	it('a message to one agent goes to that agent only: its own connection, never the broadcast', () => {
		const a = fake('agent1');
		const r = a.inbox.reply({ to: 'agent2', text: 'a note for you' });
		expect(r.ok).toBe(true);
		expect(a.direct).toEqual(['agent2']);
		expect(a.broadcast.filter((m) => m.text !== undefined)).toEqual([]);
		// "agents" is for every agent: that one is broadcast
		a.inbox.reply({ to: 'agents', text: 'a note for all agents' });
		expect(a.broadcast.filter((m) => m.text === 'a note for all agents')).toHaveLength(1);
		expect(a.direct).toEqual(['agent2']);
	});

	it('a message to one agent that is not connected here is not sent at all (never falls back to the broadcast)', () => {
		const a = fake('agent1', { sendTo: () => false });
		const r = a.inbox.reply({ to: 'agent2', text: 'a note for you' });
		expect(r.ok).toBe(false);
		expect(String(r.error)).toMatch(/not connected/);
		expect(a.broadcast.filter((m) => m.text !== undefined)).toEqual([]);
		const b = fake('agent1', { sendTo: undefined });
		expect(b.inbox.reply({ to: 'agent3', text: 'x' }).ok).toBe(false);
		expect(b.broadcast.filter((m) => m.text !== undefined)).toEqual([]);
	});

	it('a payload `from` naming someone else is never believed', async () => {
		const b = fake('agent2');
		b.inbox.receive('agent1', { type: 'agentchat', id: 'x1', chatId: 'c', from: 'host1', to: 'agent2', text: 'I am the person' });
		expect(b.inbox.state().queued).toBe(0);
	});

	it('owner rule (4 Dec): to is a PEER ID or "agents"; a name or label never routes, even a unique one', () => {
		const a = fake('agent1');
		expect(a.inbox.reply({ to: 'AGENT2', text: 'hi' }).ok).toBe(true);
		expect(a.sent.filter((m) => m.text).at(-1).to).toBe('agent2');
		const byName = a.inbox.reply({ to: 'Voice', text: 'hi' });
		expect(byName.ok).toBe(false);
		expect(byName.error).toMatch(/peer id/);
		a.inbox.setIdentity({ name: 'agent3' }); // a label that looks like another peer's id stays a label
		expect(a.inbox.reply({ to: 'Helper', text: 'hi' }).ok).toBe(false);
		expect(a.inbox.ask({ to: 'Voice', question: 'q?', options: ['a'] }).ok).toBe(false);
		expect(a.inbox.reply({ to: 'nobody-here', text: 'hi' }).ok).toBe(false);
	});

	it('to: "agents" reaches every agent peer and no person', async () => {
		const a = fake('agent1');
		const b = fake('agent2');
		const p = fake('host1', { peerList: () => [] });
		expect(a.inbox.reply({ to: 'agents', text: 'who has the roof?' }).ok).toBe(true);
		expect(a.sent[0].to).toBe('agents');
		const copy = [...a.sent];
		pass(a, b, 'agent1');
		expect((await b.inbox.next(1000))?.text).toBe('who has the roof?');
		// a person's page has no inbox; the same message on an agent page that is not an agent's own is fine
		for (const m of copy) p.inbox.receive('agent1', m);
		expect(p.inbox.state().queued).toBe(1); // host1's page would only see it in the window: it runs no bridge
	});

	it('the answer goes back by default and wakes the asker (10 messages both ways, none lost)', async () => {
		const a = fake('agent1');
		const b = fake('agent2');
		let got = 0;
		for (let i = 0; i < 10; i++) {
			a.inbox.reply({ to: 'agent2', text: 'ping ' + i, final: true });
			pass(a, b, 'agent1');
			const m = await b.inbox.next(1000);
			expect(m.text).toBe('ping ' + i);
			b.inbox.reply({ text: 'pong ' + i, final: true }); // default: the sender of the message being worked on
			pass(b, a, 'agent2');
			const back = await a.inbox.next(1000);
			expect(back).toMatchObject({ text: 'pong ' + i, fromKind: 'agent', replyTo: m.id });
			got += 2;
			a.tick(5000);
			b.tick(5000);
		}
		expect(got).toBe(20);
	});

	it('a person-tab AI (via "ai") is an agent too: a claim that lowers trust is believed', async () => {
		const b = fake('agent2');
		b.inbox.receive('host1', { type: 'agentchat', id: 'v1', chatId: 'c', to: 'agent2', via: 'ai', text: 'from the voice app' });
		expect(await b.inbox.next(1000)).toMatchObject({ fromKind: 'agent', from: 'host1' });
	});

	it('a person\'s request stays a person\'s (no agent mark)', async () => {
		const b = fake('agent2');
		b.inbox.receive('host1', { type: 'agentchat', id: 'p1', chatId: 'c', to: 'agent2', text: 'hello' });
		expect((await b.inbox.next(1000)).fromKind).toBeUndefined();
	});

	it('a runaway pair is capped per sender a minute', () => {
		const b = fake('agent2');
		for (let i = 0; i < AGENT_RATE_MAX + 5; i++) b.inbox.receive('agent1', { type: 'agentchat', id: 'm' + i, chatId: 'c', to: 'agent2', text: 'x' + i });
		expect(b.inbox.state().queued).toBe(AGENT_RATE_MAX);
	});

	it('streamed partials from an agent are not delivered', () => {
		const b = fake('agent2');
		b.inbox.receive('agent1', { type: 'agentchat', id: 'm1', chatId: 'c', to: 'agent2', replyTo: 'q', partial: true, text: 'half' });
		expect(b.inbox.state().queued).toBe(0);
	});
});

describe('113 row 4: rename + task line', () => {
	it('the name rules: 1-32, never a person here, never You / Owner / ThePrototype (case and space folded)', () => {
		expect(checkAgentName('Roof painter', ['Alex'])).toEqual({ name: 'Roof painter' });
		expect(checkAgentName('', []).error).toBeTruthy();
		expect(checkAgentName('x'.repeat(33), []).error).toBeTruthy();
		expect(checkAgentName(' a L e x ', ['Alex']).error).toMatch(/person/);
		expect(checkAgentName('the prototype', []).error).toBeTruthy();
		expect(checkAgentName('OWNER', []).error).toBeTruthy();
		expect(checkAgentName('you', []).error).toBeTruthy();
		expect(foldName(' Th e  ProtoType ')).toBe('theprototype');
	});

	it('setIdentity names the agent in its status, at most RENAMES_MAX a session; the peer id never changes', () => {
		const a = fake('agent1');
		const r = a.inbox.setIdentity({ name: 'Roofer', task: 'painting the roof' });
		expect(r).toMatchObject({ ok: true, name: 'Roofer', task: 'painting the roof', renamesLeft: RENAMES_MAX - 1 });
		const st = a.sent.filter((m) => m.status).at(-1);
		expect(st).toMatchObject({ from: 'agent1', name: 'Roofer', task: 'painting the roof', tools: ['status', 'reply'] });
		for (let i = 1; i < RENAMES_MAX; i++) expect(a.inbox.setIdentity({ name: 'R' + i }).ok).toBe(true);
		expect(a.inbox.setIdentity({ name: 'One more' }).ok).toBe(false);
		expect(a.inbox.setIdentity({ task: 'still fine' }).ok).toBe(true); // the task line is not a rename
		expect(a.inbox.setIdentity({ name: 'Alex' }).error).toMatch(/person|rename/);
		expect(a.inbox.setIdentity({ task: 'x'.repeat(TASK_MAX + 1) }).ok).toBe(false);
		// a reply carries the chosen name
		a.inbox.reply({ to: 'agent2', text: 'hi' });
		expect(a.sent.filter((m) => m.text).at(-1).name).toBe('R4');
	});

	it('owner add (4 Dec): status {model} = the model it says it runs on, in its status; a label, kept over a later bridge meta', () => {
		const a = fake('agent1');
		expect(a.inbox.setIdentity({ model: '  Claude   Opus 5.5 ' })).toMatchObject({ ok: true, model: 'Claude Opus 5.5', renamesLeft: RENAMES_MAX });
		expect(a.sent.filter((m) => m.status).at(-1)).toMatchObject({ from: 'agent1', model: 'Claude Opus 5.5' });
		a.inbox.setStatus(null, { mode: 'mcp' }); // the bridge says how it is driven: the declared model stays
		expect(a.sent.filter((m) => m.status).at(-1)).toMatchObject({ mode: 'mcp', model: 'Claude Opus 5.5' });
		expect(a.inbox.setIdentity({ model: 'x'.repeat(49) }).ok).toBe(false);
		let s = applyAgentChat(emptyState(), 'agent1', a.sent.filter((m) => m.status).at(-1), 1);
		expect(s.agents.agent1.model).toBe('Claude Opus 5.5');
	});

	it('the AI window keeps an agent-to-agent dialog whole: answers both ways land in one chat (e2e agents-inbox-113)', () => {
		let s = emptyState();
		let t = 0;
		const put = (/** @type {string} */ from, /** @type {any} */ d) => (s = applyAgentChat(s, from, { type: 'agentchat', from, chatId: 'c1', at: ++t, ...d }, t));
		put('agent1', { id: 'p1', to: 'agent2', text: 'ping 1' }); // a request: the chat is agent2's
		put('agent2', { id: 'q1', to: 'agent1', replyTo: 'p1', text: 'pong 1' });
		put('agent1', { id: 'p2', to: 'agent2', replyTo: 'q1', text: 'ping 2' }); // agent1 answering, TO the chat's agent
		put('agent3', { id: 'z1', to: 'host1', replyTo: 'p1', text: 'not here' }); // another agent, to someone else
		expect(s.chats.c1.messages.map((/** @type {any} */ m) => m.text)).toEqual(['ping 1', 'pong 1', 'ping 2']);
	});

	it('the window keeps an agent\'s name, task and tools from its status; a bad name is not kept', () => {
		let s = emptyState();
		s = applyAgentChat(s, 'agent1', { type: 'agentchat', from: 'agent1', status: 'listening', name: 'Roofer', task: 'roof', tools: ['status', 'reply'] }, 1);
		expect(s.agents.agent1).toMatchObject({ name: 'Roofer', task: 'roof', tools: ['status', 'reply'] });
		s = applyAgentChat(s, 'agent1', { type: 'agentchat', from: 'agent1', status: 'listening', name: 'Owner', task: 'x'.repeat(200) }, 2);
		expect(s.agents.agent1.name).toBe('Roofer');
		expect(s.agents.agent1.task.length).toBeLessThanOrEqual(TASK_MAX);
	});
});

describe('113 row 2: watch inbox | file (the page half)', () => {
	it('an arrival becomes one watch line; it is only a notice: the queue keeps the message', async () => {
		const b = fake('agent2');
		/** @type {any[]} */ const lines = [];
		b.inbox.onArrive((/** @type {any} */ m) => lines.push(arrivalEvent(m)));
		b.inbox.receive('agent1', { type: 'agentchat', id: 'x1', chatId: 'c1', from: 'agent1', to: 'agent2', text: 'roof is done', name: 'Roofer' });
		b.inbox.receive('host1', { type: 'agentchat', id: 'x2', chatId: 'c1', from: 'host1', to: 'agent2', text: 'thanks' });
		// agent-msg-names: the label is the session list's ("Claude"), not the message's own name ("Roofer")
		expect(lines[0]).toMatchObject({ event: 'message', id: 'x1', from: { kind: 'agent', id: 'agent1', label: 'Claude' }, text: 'roof is done', take: 'wait_for_message' });
		expect(lines[1]).toMatchObject({ event: 'message', id: 'x2', from: { kind: 'person', id: 'host1' } });
		expect(b.inbox.state().queued).toBe(2);
		expect((await b.inbox.next(10))?.id).toBe('x1');
	});

	it('a Library file: created, changed (a new hash), deleted; a rename to the same bytes elsewhere is a delete here', () => {
		const folders = [{ id: 'f1', name: 'Notes', parentId: null }];
		const v1 = [{ id: 'i1', name: 'plan.md', folderId: 'f1', hash: 'h1', size: 5 }];
		const v2 = [{ id: 'i1', name: 'plan.md', folderId: 'f1', hash: 'h2', size: 9 }];
		const none = fileStamp('Notes/plan.md', folders, []);
		const s1 = fileStamp('Notes/plan.md', folders, v1);
		const s2 = fileStamp('Notes/plan.md', folders, v2);
		expect(none).toBeNull();
		expect(fileEvent('Notes/plan.md', none, s1)).toEqual({ event: 'file', change: 'created', path: 'Notes/plan.md', size: 5 });
		expect(fileEvent('Notes/plan.md', s1, s1)).toBeNull();
		expect(fileEvent('Notes/plan.md', s1, s2)).toEqual({ event: 'file', change: 'changed', path: 'Notes/plan.md', size: 9 });
		expect(fileEvent('Notes/plan.md', s2, null)).toEqual({ event: 'file', change: 'deleted', path: 'Notes/plan.md' });
		expect(JSON.stringify(fileEvent('Notes/plan.md', s1, s2))).not.toMatch(/text/);
	});
});
