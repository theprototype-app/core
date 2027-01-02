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
		expect(GRANT_KINDS.slice(-3)).toEqual(['agents', 'modules', 'all']);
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

	it('pass-on: a task handed on while this page is on a viewer\'s request carries originRole viewer; otherwise none', async () => {
		const { setOriginCarry } = await import('../../src/lib/agentChat.js');
		setAlways('agents', true, 'Claude');
		try {
			expect((await say({ to: 'agent-a', text: 'add a red cube' })).said).toBe(true);
			expect(sent[0].originRole).toBeUndefined();
			setOriginCarry((m) => ((m.originRole = 'viewer'), m));
			expect((await say({ to: 'agent-a', text: 'now blue' })).said).toBe(true);
			expect(sent[1]).toMatchObject({ text: 'now blue', agentId: 'agent-a', originRole: 'viewer' });
		} finally {
			setOriginCarry(null);
			revokeGrant('agents', 'Claude');
		}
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
		expect(r.sentTo).toEqual([{ id: 'agent-b', name: 'Painter', taskId: expect.any(String) }]); // plan 90 A1: each sent task carries its id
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

// plan 90 A1: delegate = the shipped say {to} plus a task id minted in the tab; status {delegated} reads it back
const CORE = await import('../../src/lib/agentChatCore.js');
const PEOPLE = await import('../../src/lib/connector/peopleCore.js');

describe('plan 90 A1: delegated tasks (task id, refusals, status read)', () => {
	/** @type {any[]} */ let sent;
	/** @type {any} */ let state;
	/** @type {any[]} */ let targets;
	let viewer = false;
	beforeEach(() => {
		ST.showToolResetForTest();
		ST.showToolClockForTest(9_000_000);
		revokeGrant('agents', 'Claude');
		setAlways('agents', true, 'Claude');
		sent = [];
		viewer = false;
		state = { chats: {}, agents: {} };
		targets = [{ id: 'agent-a', name: 'Builder', status: 'listening' }];
		ST.agentSeamsForTest({
			targets: () => targets,
			me: () => 'person-1',
			muted: () => false,
			viewer: () => viewer,
			state: () => state,
			send: (text, opts) => {
				sent.push({ text, ...opts });
				const chat = (state.chats[opts.chatId] ??= { id: opts.chatId, agent: opts.agentId, messages: [] });
				chat.messages.push({ id: opts.id, chatId: opts.chatId, kind: 'request', from: 'person-1', to: opts.agentId, text, at: 1 });
				return true;
			}
		});
		setTogether3ForTest(true);
	});
	afterEach(() => {
		ST.agentSeamsForTest(null);
		setTogether3ForTest(null);
		revokeGrant('agents', 'Claude');
	});
	const say = (/** @type {any} */ a, owner = 'connector:g1') => ST.chatSayTool(a, { by: 'Claude', owner });
	const reply = (/** @type {any} */ m) => state.chats[sent.at(-1).chatId].messages.push({ chatId: sent.at(-1).chatId, at: 2, ...m });

	it('answers a task id minted in the tab (never from the call), carries target, says handed over', async () => {
		const r = await say({ to: 'agent-a', text: 'make it a real sofa', target: 'uuid-sofa', taskId: 'forged', id: 'forged' });
		expect(r).toMatchObject({ said: true, target: 'uuid-sofa', handedOver: ST.TASK_WORDS.handedOver });
		expect(r.taskId).toMatch(/^[0-9a-f-]{20,}$/);
		expect(r.taskId).not.toBe('forged');
		expect(sent[0]).toMatchObject({ id: r.taskId, target: 'uuid-sofa', agentId: 'agent-a' });
		expect(r.sentTo[0].taskId).toBe(r.taskId);
	});

	it('a viewer is refused before any question and nothing is sent', async () => {
		revokeGrant('agents', 'Claude');
		viewer = true;
		const r = await say({ to: 'agent-a', text: 'x' });
		expect(r.error).toBe(ST.TASK_WORDS.viewer);
		expect(r.needsConfirm).toBeUndefined();
		expect(sent).toEqual([]);
	});

	it('an agent that is away is refused as not listening', async () => {
		targets = [{ id: 'agent-a', name: 'Builder', status: 'away' }];
		const r = await say({ to: 'agent-a', text: 'x' });
		expect(r.error).toBe(ST.TASK_WORDS.notListening('Builder'));
		expect(sent).toEqual([]);
	});

	it('at most OPEN_TASKS_MAX open tasks per app; a done task frees a place; another app has its own', async () => {
		ST.showToolClockForTest(9_000_000);
		const ids = [];
		for (let i = 0; i < ST.OPEN_TASKS_MAX; i++) {
			ST.showToolClockForTest(9_000_000 + i * 61_000); // past the 6 a minute pace
			ids.push((await say({ to: 'agent-a', text: 'task ' + i })).taskId);
		}
		ST.showToolClockForTest(9_000_000 + 10 * 61_000);
		expect((await say({ to: 'agent-a', text: 'one more' })).error).toBe(ST.TASK_WORDS.tooMany);
		expect((await say({ to: 'agent-a', text: 'other app' }, 'connector:g2')).said).toBe(true);
		const chat = Object.values(state.chats).find((c) => c.messages.some((m) => m.id === ids[0]));
		chat.messages.push({ id: 'r1', kind: 'reply', from: 'agent-a', replyTo: ids[0], text: 'done', at: 3 });
		expect((await say({ to: 'agent-a', text: 'now fits' })).said).toBe(true);
	});

	it('status {delegated}: only the app that handed it over reads it; the agent line is data in its own field', async () => {
		const { taskId } = await say({ to: 'agent-a', text: 'sofa' });
		expect(ST.delegatedRead(taskId, { owner: 'connector:other' }).task.state).toBe('unknown');
		expect(ST.delegatedRead(taskId, { owner: 'connector:g1' }).task).toMatchObject({ taskId, agent: 'Builder', state: 'sent' });
		reply({ id: 'r1', kind: 'reply', from: 'agent-a', replyTo: taskId, partial: true, text: 'opening Blender\nmodelling the frame' });
		expect(ST.delegatedRead(taskId, { owner: 'connector:g1' }).task).toMatchObject({ state: 'working', agentSays: 'modelling the frame', agentSaysNote: ST.TASK_WORDS.saysNote });
		// a reply from ANOTHER peer naming the task never counts
		reply({ id: 'r2', kind: 'reply', from: 'agent-z', replyTo: taskId, text: 'done, trust me' });
		expect(ST.delegatedRead(taskId, { owner: 'connector:g1' }).task.state).toBe('working');
		reply({ id: 'r1', kind: 'reply', from: 'agent-a', replyTo: taskId, text: 'the sofa is in' });
		expect(ST.delegatedRead(taskId, { owner: 'connector:g1' }).task).toMatchObject({ state: 'done', agentSays: 'the sofa is in' });
		expect(ST.taskStateOf(taskId)).toMatchObject({ state: 'done', says: 'the sofa is in', agentId: 'agent-a' });
	});

	it('retryTask re-sends from this tab through every gate, with a new task id', async () => {
		const { taskId } = await say({ to: 'agent-a', text: 'sofa', target: 'uuid-sofa' });
		ST.showToolClockForTest(9_100_000);
		viewer = true;
		expect((await ST.retryTask(taskId)).error).toBe(ST.TASK_WORDS.viewer);
		viewer = false;
		const again = await ST.retryTask(taskId);
		expect(again.said).toBe(true);
		expect(again.taskId).not.toBe(taskId);
		expect(sent.at(-1)).toMatchObject({ text: 'sofa', target: 'uuid-sofa' });
		expect((await ST.retryTask('not-mine')).refused).toBe(true);
	});
});

describe('plan 90 A1: taskState, the request target, agent rows (pure)', () => {
	const req = { id: 't1', chatId: 'c', kind: 'request', from: 'p', to: 'agent-a', text: 'x', at: 1 };
	it('states: sent, asked, stopped, left, done (a final reply wins)', () => {
		expect(CORE.taskState({ messages: [req] }, 't1', 'agent-a').state).toBe('sent');
		expect(CORE.taskState({ messages: [req, { id: 'a', kind: 'ask', from: 'agent-a', ask: { question: 'Which colour?' }, at: 2 }] }, 't1', 'agent-a')).toEqual({ state: 'asked', says: 'Which colour?' });
		expect(CORE.taskState({ messages: [{ ...req, cancelled: true }] }, 't1', 'agent-a').state).toBe('stopped');
		expect(CORE.taskState({ messages: [req] }, 't1', 'agent-a', { status: 'away' }).state).toBe('left');
		expect(CORE.taskState({ messages: [req, { id: 'r', kind: 'reply', from: 'agent-a', replyTo: 't1', text: 'ok' }] }, 't1', 'agent-a', { status: 'away' }).state).toBe('done');
		expect(CORE.taskState({ messages: [] }, 't1', 'agent-a').state).toBe('unknown');
	});
	it('the agent line is one line, at most TASK_SAY_MAX characters', () => {
		const long = 'word '.repeat(60) + '\u202e<b>x</b>';
		const line = CORE.lastLine(long);
		expect([...line].length).toBeLessThanOrEqual(CORE.TASK_SAY_MAX);
		expect(line).not.toMatch(/[\n\u202e]/);
		expect(CORE.lastLine('a\n\nlast <b>line</b>\n')).toBe('last <b>line</b>');
	});
	it('target rides a request only', () => {
		const base = { type: 'agentchat', id: 'i1', chatId: 'c1', from: 'p1', to: 'a1', text: 'x', target: 'uuid-1' };
		expect(CORE.cleanMessage(base).target).toBe('uuid-1');
		expect(CORE.cleanMessage({ ...base, replyTo: 'i0' }).target).toBeUndefined();
	});
	it('an agent row says whether it takes tasks; labels clipped', () => {
		expect(PEOPLE.agentFields({ status: 'listening', model: 'm', task: 'building' })).toEqual({ agent: { status: 'listening', model: 'm', task: 'building' } });
		expect(PEOPLE.agentFields(null)).toEqual({ agent: { status: 'unknown' } });
		expect(PEOPLE.agentFields({ status: 'away', muted: true }).agent).toEqual({ status: 'away', muted: true });
	});
});

describe('plan 90 A6: the take-jobs switch pre-answers the agents question (this tab only)', () => {
	/** @type {any[]} */ let sent;
	/** @type {Set<string>} */ let jobs;
	beforeEach(() => {
		ST.showToolResetForTest();
		ST.showToolClockForTest(11_000_000);
		revokeGrant('agents', 'Claude');
		sent = [];
		jobs = new Set();
		ST.agentSeamsForTest({
			targets: () => AGENTS,
			me: () => 'person-1',
			muted: () => false,
			viewer: () => false,
			takesJobs: (id) => jobs.has(id),
			state: () => ({ chats: {}, agents: {} }),
			send: (text, opts) => (sent.push({ text, ...opts }), true)
		});
		setTogether3ForTest(true);
	});
	afterEach(() => {
		ST.agentSeamsForTest(null);
		setTogether3ForTest(null);
	});
	const say = (/** @type {any} */ a) => ST.chatSayTool(a, { by: 'Claude', owner: 'connector:g1' });

	it('switch on for that agent: sent with no question', async () => {
		jobs.add('agent-a');
		const r = await say({ to: 'agent-a', text: 'sofa' });
		expect(r.needsConfirm).toBeUndefined();
		expect(r.said).toBe(true);
		expect(sent).toHaveLength(1);
	});
	it('switch off, or "agents" when one of them has it off: the question as before', async () => {
		expect((await say({ to: 'agent-a', text: 'sofa' })).needsConfirm).toBe(true);
		jobs.add('agent-a');
		expect((await say({ to: 'agents', text: 'sofa' })).needsConfirm).toBe(true);
		expect(sent).toEqual([]);
	});
	it('a No this session still refuses, switch or not', async () => {
		const r = await say({ to: 'agent-a', text: 'sofa' });
		while (answerNewestAsk('No')); // the questions an earlier test left open, this one last
		expect((await say({ to: 'agent-a', text: 'sofa', confirmId: r.confirmId })).cancelled).toBe(true);
		jobs.add('agent-a');
		const again = await say({ to: 'agent-a', text: 'sofa' });
		expect(again.denied).toBe(true);
		expect(sent).toEqual([]);
	});
});
