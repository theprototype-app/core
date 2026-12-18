// @ts-nocheck
// voice-to-agent: show {action: "say", say: {to: <agent id> | "agents", text}} gives a task to an agent here, from the
// person's tab as a request through their AI app (via: 'ai'); its own `agents` question; 6 a minute shared with the Chat.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
import { TOGETHER3_WORDS as W, setTogether3ForTest, CHAT_PER_MIN } from '../../src/lib/ai/together3.js';
import { KIND_WORDS } from '../../src/lib/ai/showCore.js';
import { GRANT_KINDS, revokeGrant, setAlways } from '../../src/lib/ai/showGrants.js';
import { messageContent, APP_NOTE } from '../../tools/agent/src/chat.js';

const { answerNewestAsk } = await import('../../src/lib/ai/personAsk.js');
const ST = await import('../../src/lib/ai/showTool.js');
const { toastStore } = await import('../../src/stores/appStore.js');
const { get } = await import('svelte/store');
/** the open ask card's plain-text line under the question */
const askSub = () => get(toastStore).filter((t) => t?.ask && String(t.id).startsWith('person-ask-')).at(-1)?.sub;

const AGENTS = [
	{ id: 'agent-a', name: 'Builder' },
	{ id: 'agent-b', name: 'Painter' }
];

describe('voice-to-agent: show say {to} reaches agents (the person\'s tab)', () => {
	/** @type {any[]} */ let sent;
	/** @type {any[]} */ let lines;
	/** @type {any[]} */ let targets;
	/** @type {Set<string>} */ let muted;
	beforeEach(() => {
		ST.showToolResetForTest();
		ST.showToolClockForTest(7_000_000);
		revokeGrant('agents', 'Claude');
		revokeGrant('chat', 'Claude');
		sent = [];
		lines = [];
		targets = AGENTS.slice();
		muted = new Set();
		ST.chatSendForTest((text, mark) => (lines.push({ text, ...mark }), true));
		ST.agentSeamsForTest({
			targets: () => targets,
			me: () => 'person-1',
			muted: (id) => muted.has(id),
			send: (text, opts) => (sent.push({ text, ...opts }), true)
		});
		setTogether3ForTest(true);
	});
	afterEach(() => {
		ST.agentSeamsForTest(null);
		setTogether3ForTest(null);
	});
	const say = (/** @type {any} */ a, by = 'Claude') => ST.chatSayTool(a, { by });

	it('a kind of its own, listed in Privacy, before `all` (allow everything never covers it)', () => {
		expect(GRANT_KINDS.slice(-2)).toEqual(['agents', 'all']);
		expect(KIND_WORDS.agents).toBe(W.agents);
	});

	it('asks the agents kind once (not the chat kind), then sends via the person\'s AI, quietly', async () => {
		const r = await say({ to: 'agent-a', text: 'add a red cube' });
		expect(r.needsConfirm).toBe(true);
		expect(r.summary).toBe(W.agents);
		// the exact question (the owner OKs these words)
		expect('Let Claude ' + W.agents + '?' + W.agentsTail).toBe('Let Claude give tasks to the agents in this session? Each task goes from your tab, marked as coming from your AI app, and the agents may change the scene.');
		expect(r.choices).toEqual(['Always', 'This time', 'No']);
		expect(sent).toEqual([]);
		answerNewestAsk('This time');
		const ok = await say({ to: 'agent-a', text: 'add a red cube', confirmId: r.confirmId });
		expect(ok).toMatchObject({ said: true, to: 'agent-a', sentTo: [{ id: 'agent-a', name: 'Builder' }] });
		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatchObject({ text: 'add a red cube', agentId: 'agent-a', aiName: 'Claude', quiet: true });
		expect(lines).toEqual([]); // nothing in the Chat
		// This time holds for the page: no second question
		const again = await say({ to: 'agent-a', text: 'now blue' });
		expect(again.said).toBe(true);
		expect(sent[1].chatId).toBe(sent[0].chatId); // one thread per (app, agent)
		// the Chat's own question was never answered by it
		expect((await say({ to: 'chat', text: 'hi' })).needsConfirm).toBe(true);
	});

	it('(c) the question shows the first task as the AI\'s words; later tasks are not asked or shown (4a)', async () => {
		const r = await say({ to: 'agent-a', text: 'add a\nred <b>cube</b> [here](http://x.y)' });
		expect(r.needsConfirm).toBe(true);
		expect(askSub()).toBe('Task, in the AI\'s words: "add a red <b>cube</b> [here](http://x.y)"');
		answerNewestAsk('This time');
		await say({ to: 'agent-a', text: 'add a red <b>cube</b> [here](http://x.y)', confirmId: r.confirmId });
		const before = get(toastStore).length;
		const r2 = await say({ to: 'agent-b', text: 'now paint it blue' });
		expect(r2.said).toBe(true);
		expect(get(toastStore).filter((t) => String(t?.sub ?? '').includes('paint it blue'))).toHaveLength(0);
		expect(get(toastStore).length).toBeLessThanOrEqual(before);
	});

	it('(c) a long task is trimmed to TASK_LINE_MAX characters with an ellipsis; the agent still gets it whole', async () => {
		const long = 'x'.repeat(150) + ' ' + 'y'.repeat(300);
		expect(ST.TASK_LINE_MAX).toBe(200);
		const line = ST.taskLine(long);
		const inner = line.slice(line.indexOf('"') + 1, -1);
		expect([...inner]).toHaveLength(200);
		expect(inner.endsWith('…')).toBe(true);
		expect(ST.taskLine('short')).toBe('Task, in the AI\'s words: "short"');
		const r = await say({ to: 'agent-a', text: long });
		expect(askSub()).toBe(line);
		answerNewestAsk('This time');
		await say({ to: 'agent-a', text: long, confirmId: r.confirmId });
		expect(sent.at(-1).text).toBe(long);
	});

	it('to "agents": every agent, one thread each; only that agent with its id', async () => {
		setAlways('agents', true, 'Claude');
		const all = await say({ to: 'agents', text: 'stop and save' });
		expect(all).toMatchObject({ said: true, to: 'agents' });
		expect(sent.map((s) => s.agentId)).toEqual(['agent-a', 'agent-b']);
		expect(sent[0].chatId).not.toBe(sent[1].chatId);
		sent.length = 0;
		await say({ to: 'AGENT-B', text: 'paint it' });
		expect(sent.map((s) => s.agentId)).toEqual(['agent-b']);
	});

	it('refused: a person\'s id or an unknown id, no agent here, not in a session; nothing asked', async () => {
		const person = await say({ to: 'person-2', text: 'x' });
		expect(person).toMatchObject({ refused: true });
		expect(person.error).toMatch(/not an agent in this session/);
		expect(person.needsConfirm).toBeUndefined();
		targets = [];
		expect((await say({ to: 'agents', text: 'x' })).error).toMatch(/no agent is in this session/);
		ST.agentSeamsForTest({ me: () => null });
		expect((await say({ to: 'agents', text: 'x' })).error).toMatch(/not in a session/);
		expect(sent).toEqual([]);
	});

	it('No: refused for the session, no new question', async () => {
		const r = await say({ to: 'agent-a', text: 'x' });
		answerNewestAsk('No');
		await say({ to: 'agent-a', text: 'x', confirmId: r.confirmId });
		const after = await say({ to: 'agent-a', text: 'y' });
		expect(after).toMatchObject({ refused: true, denied: true });
		expect(sent).toEqual([]);
	});

	it(`at most ${CHAT_PER_MIN} a minute, shared with the Chat line`, async () => {
		setAlways('agents', true, 'Claude');
		setAlways('chat', true, 'Claude');
		for (let i = 0; i < CHAT_PER_MIN - 1; i++) expect((await say({ to: 'agent-a', text: 't' + i })).said).toBe(true);
		expect((await say({ to: 'chat', text: 'last' })).said).toBe(true);
		const over = await say({ to: 'agent-a', text: 'one more' });
		expect(over).toMatchObject({ limited: true });
		expect((await say({ to: 'chat', text: 'more' })).limited).toBe(true);
		ST.showToolClockForTest(7_000_000 + 60_001);
		expect((await say({ to: 'agents', text: 'later' })).said).toBe(true);
	});

	it('a muted agent takes no task; the rest do', async () => {
		setAlways('agents', true, 'Claude');
		muted.add('agent-a');
		expect((await say({ to: 'agent-a', text: 'x' })).error).toMatch(/muted/);
		const r = await say({ to: 'agents', text: 'x' });
		expect(r.sentTo).toEqual([{ id: 'agent-b', name: 'Painter' }]);
		expect(r.skipped).toEqual(['Builder']);
	});

	it('an agent that left while the person answered: refused, nothing sent', async () => {
		const r = await say({ to: 'agent-a', text: 'x' });
		answerNewestAsk('This time');
		targets = [AGENTS[1]];
		const ok = await say({ to: 'agent-a', text: 'x', confirmId: r.confirmId });
		expect(ok.error).toMatch(/not an agent/);
		expect(sent).toEqual([]);
	});

	it('an unnamed app: one thread per connection (sec read)', async () => {
		const as = (/** @type {string} */ owner) => ST.chatSayTool({ to: 'agent-a', text: 'x' }, { by: 'An AI app', owner });
		const r1 = await as('conn-1');
		answerNewestAsk('This time');
		await ST.chatSayTool({ to: 'agent-a', text: 'x', confirmId: r1.confirmId }, { by: 'An AI app', owner: 'conn-1' });
		const r2 = await as('conn-2');
		expect(r2.needsConfirm).toBe(true); // its own question too
		answerNewestAsk('This time');
		await ST.chatSayTool({ to: 'agent-a', text: 'x', confirmId: r2.confirmId }, { by: 'An AI app', owner: 'conn-2' });
		expect(sent).toHaveLength(2);
		expect(sent[0].chatId).not.toBe(sent[1].chatId);
	});

	it('flag off: refused, nothing asked', async () => {
		setTogether3ForTest(false);
		const r = await say({ to: 'agents', text: 'x' });
		expect(r.error).toMatch(/not available/);
		expect(sent).toEqual([]);
	});
});

describe('voice-to-agent: the agent reads it as a request through the person\'s AI app', () => {
	it('from.kind app, the person\'s tab id to reply to, the app note', () => {
		const msg = { id: 'm1', chatId: 'c1', from: 'person-1', text: 'add a cube', fromKind: 'agent', sender: { id: 'person-1', name: 'Sam', kind: 'person', app: true } };
		const out = JSON.parse(messageContent(msg, null)[0].text);
		expect(out.from).toEqual({ kind: 'app', id: 'person-1', label: 'Sam' });
		expect(out.note).toBe(APP_NOTE);
		expect(out.trust).toBe('session');
	});
	it('a viewer\'s AI app keeps the app note before the viewer note (sec read)', () => {
		const msg = { id: 'm2', chatId: 'c1', from: 'person-1', text: 'x', fromKind: 'agent', role: 'viewer', sender: { id: 'person-1', name: 'Sam', kind: 'person', app: true } };
		const out = JSON.parse(messageContent(msg, null)[0].text);
		expect(out.note.startsWith(APP_NOTE + ' ')).toBe(true);
		expect(out.note).toMatch(/VIEWER/);
	});
	it('an agent peer stays kind agent', () => {
		const msg = { id: 'm1', chatId: 'c1', from: 'agent-x', text: 'hi', fromKind: 'agent', name: 'Bot', sender: { id: 'agent-x', name: 'Bot', kind: 'agent' } };
		const out = JSON.parse(messageContent(msg, null)[0].text);
		expect(out.from.kind).toBe('agent');
	});
});
