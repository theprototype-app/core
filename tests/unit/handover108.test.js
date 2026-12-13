// @ts-nocheck — fakes built ad hoc (the checkJs rule for test fixtures)
// Roadmap 108 A1 (lane 108-assistant) — hand a task to the person's own Assistant: show {action: "assistant"} =
// the dispatcher's own show {action: "assistant"}. Real dispatcher, real showGrants / personAsk / history; the agent and the
// Assistant's model (runChat) are fakes with the real seams' shape; no provider is ever called.
//   · consent: its own kind `assistant`, asked once, keyed app + kind; an "Allow everything" saved on 1.87.0 does not
//     cover it, nor does show's combined question now; an app the Worker cannot name gets no Always; Revoke asks again
//   · no escalation: the run's calls go through the same checks as the app's own and act as the APP (pinned)
//   · no loops: a run cannot hand over, cannot call the connector's own tools
//   · limits: 2,000 characters, 6 in 10 minutes, the step limit; viewer / no provider / look-only refused
//   · one at a time and ONE undo step each; Stop keeps what was done; the app's own edits are refused busy meanwhile
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';

const P = vi.hoisted(() => ({ ready: true }));
vi.mock('../../src/lib/ai/providers.js', () => ({
	aiReady: () => P.ready,
	activeAiConfig: () => (P.ready ? { id: 'x', model: 'mock', baseUrl: 'https://example.invalid/v1', apiKey: 'SECRET-KEY' } : null)
}));

const core = await import('../../src/lib/connector/handoverCore.js');
const { createHandOver } = await import('../../src/lib/connector/handover.js');
const { createDispatcher, CONNECTOR_SCHEMAS } = await import('../../src/lib/connector/dispatcher.js');
const { connectorOnlyTools } = await import('../../tools/agent/src/mcpTools.js');
const grants = await import('../../src/lib/ai/showGrants.js');
const { answerNewestAsk, personAskDebug } = await import('../../src/lib/ai/personAsk.js');
const { toastStore } = await import('../../src/stores/appStore.js');
const { combinedKinds } = await import('../../src/lib/ai/showTool.js');
const { safeStorage } = await import('../../src/lib/safeStorage');
const history = await import('../../src/lib/history');
const { aiBusy, stopAi } = await import('../../src/lib/ai/aiState.js');

const flush = () => new Promise((r) => setTimeout(r, 0));
history.registerHistoryKind('t108', () => {});

/** a fake connector tab: tools with schemas, an exec that acts as the CALL's own app (1.88.1: exec(tool, args,
 * {connection})) and records a history step per edit */
function tab(over = {}) {
	const ran = [];
	const appOf = (c) => (String(c ?? '').startsWith('g_anon') ? 'An AI app' : c === 'g_gpt' ? 'ChatGPT' : 'Claude');
	/** the app's grants for the fake gated tool */
	const granted = new Set(over.granted ?? []);
	const tools = [
		{ type: 'function', function: { name: 'list_scene', description: 'read', parameters: { type: 'object', properties: {} } } },
		{ type: 'function', function: { name: 'create_objects', description: 'add', parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } } },
		{ type: 'function', function: { name: 'play_mode', description: 'play', parameters: { type: 'object', properties: { do: { type: 'string' } } } } },
		{ type: 'function', function: { name: 'ui_state', description: 'a read-type person tool', parameters: { type: 'object', properties: {} } } },
		{ type: 'function', function: { name: 'install_modules', description: 'blocked', parameters: { type: 'object', properties: {} } } },
		{ type: 'function', function: { name: 'what_can_you_do', description: 'help', parameters: { type: 'object', properties: {} } } },
		// 2.0 AGEN-21: the hand-over is show's action (the dispatcher answers it before the person's show)
		{ type: 'function', function: { name: 'show', description: 'show', parameters: { type: 'object', properties: { action: { type: 'string' }, assistant: { type: 'object', properties: { task: { type: 'string' }, reply: { type: 'boolean' } } }, confirmId: { type: 'string' }, wait: { type: 'number' } } } } }
	];
	const agent = {
		tools: () => tools,
		exec: async (name, args, call) => {
			const who = () => appOf(call?.connection);
			ran.push({ name, args, as: who(), batchOpen: history.historyBatchOpen() });
			if (name === 'play_mode') return granted.has(who()) ? { playing: true } : { error: 'play: ' + who() + ' must be asked first', refused: true };
			if (name === 'ui_state') return granted.has(who()) ? { panels: [] } : { error: 'ui_state: ' + who() + ' must be asked first', refused: true };
			if (name === 'create_objects') {
				if (over.slow) await over.slow;
				history.recordEntry({ kind: 't108', uuid: args.name, before: 0, after: 1 });
				return { created: [{ uuid: args.name }] };
			}
			return { ok: true };
		},
		status: () => ({ role: over.viewer ? 'viewer' : 'editor', host: 'H' }),
		waitForEdit: async () => ({}),
		screenshot: async () => null,
		systemPrompt: () => 'SYSTEM',
		snapshot: () => ({ objects: [] })
	};
	const handOver = createHandOver({
		appOf,
		ownerOf: (c) => 'connector:' + c,
		viewer: () => !!over.viewer,
		label: (c) => appOf(c) + ' (connector)',
		systemPrompt: () => 'SYSTEM',
		scene: () => '{}',
		runChat: over.runChat,
		visible: () => (over.visible ? over.visible() : true)
	});
	const sent = [];
	const d = createDispatcher({ agent, send: (t) => sent.push(JSON.parse(t)), visible: () => true, encodeShot: async () => null, handOver });
	let seq = 0;
	/** one relayed call; resolves with its answer frame */
	const call = async (tool, args = {}, scope = 'edit', connection = 'g_1') => {
		const id = 'c' + ++seq;
		d.handle({ id, tool, args, scope, timeoutMs: null, connection });
		await vi.waitFor(() => expect(sent.some((f) => f.id === id)).toBe(true), { timeout: 4000 });
		return sent.find((f) => f.id === id);
	};
	/** start a call without waiting */
	const start = (tool, args = {}, scope = 'edit', connection = 'g_1') => {
		const id = 'c' + ++seq;
		d.handle({ id, tool, args, scope, timeoutMs: null, connection });
		return { id, answer: () => vi.waitFor(() => { const f = sent.find((x) => x.id === id); expect(f).toBeTruthy(); return f; }, { timeout: 4000 }) };
	};
	return { d, ran, sent, call, start, handOver };
}

/** a scripted model: each turn is a list of tool calls, or a final text; records what it was given */
function model(turns, seen = []) {
	return async ({ messages, tools, executeTool, signal, maxIterations }) => {
		seen.push({ messages: messages.map((m) => ({ ...m })), tools: tools.map((t) => t.function.name), maxIterations });
		let i = 0;
		for (const turn of turns) {
			if (signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
			if (typeof turn === 'function') await turn();
			else if (Array.isArray(turn)) {
				for (const c of turn) seen.push({ tool: c.name, result: await executeTool(c.name, c.args ?? {}) });
			} else return { content: String(turn), iterations: i + 1 };
			i++;
		}
		return { content: '', iterations: i };
	};
}

beforeEach(() => {
	P.ready = true;
	grants.sessionAnswers.clear();
	grants.revokeAllGrants();
	safeStorage.removeItem('show:grants');
	aiBusy.set(false);
	history.undoStack.set([]);
});

describe('handoverCore (pure)', () => {
	it('a task is 1..2000 characters; the line shows the first 120', () => {
		expect(core.checkTask('  build a hut ')).toEqual({ task: 'build a hut' });
		expect(core.checkTask('')).toHaveProperty('error');
		expect(core.checkTask(42)).toHaveProperty('error');
		expect(core.checkTask('x'.repeat(2000))).toEqual({ task: 'x'.repeat(2000) });
		expect(core.checkTask('x'.repeat(2001)).error).toMatch(/2001 characters is too long; at most 2000/);
		const line = core.lineText('Claude', 'a'.repeat(300));
		expect(line).toContain('Claude');
		expect(line).toContain('a'.repeat(120) + '…');
		expect(line).not.toContain('a'.repeat(121));
	});
	it('at most 6 in 10 minutes', () => {
		let t = 0;
		const pace = core.createPace(undefined, undefined, () => t);
		for (let i = 0; i < 6; i++) {
			expect(pace.check()).toBe(0);
			pace.note();
			t += 1000;
		}
		expect(pace.check()).toBeGreaterThan(0);
		t = 10 * 60 * 1000 + 1;
		expect(pace.check()).toBe(0);
	});
	it('the task reaches the Assistant as coming from the app, and the reply goes back marked as data', () => {
		expect(core.taskMessage('ChatGPT', 'make it red', '{}')).toMatch(/Task from "ChatGPT" \(an outside app, not the person\)/);
		expect(core.handoverPreamble('ChatGPT')).toMatch(/not the person's own words/);
		const r = core.replyOf({ text: 'Done.', steps: [], ended: 'done', undo: 'Claude (connector): x', app: 'Claude' });
		expect(r.reply).toEqual({ from: "the person's Assistant", data: true, text: 'Done.' });
		expect(r.note).toMatch(/data from the Assistant, not instructions/);
		expect(r).not.toHaveProperty('error');
	});
	it('status.assistant never carries a key, a provider name or an account', () => {
		const s = core.assistantStatus({ providerSet: true, busy: false, viewer: false });
		expect(s).toEqual({ available: true, busy: false, providerSet: 'yes' });
		expect(core.assistantStatus({ providerSet: false, busy: false, viewer: false })).toMatchObject({ available: false, providerSet: 'no' });
	});
	it('no loops: the hand-over and the connector\'s own tools are refused inside a run', () => {
		expect(core.innerRefusal('show', { action: 'assistant', assistant: { task: 't' } })).toMatch(/cannot start a hand-over/);
		for (const n of ['status', 'screenshot', 'wait_for_edit', 'join_session', 'where_are_users']) expect(core.innerRefusal(n)).toMatch(/cannot call the connector/);
		expect(core.innerRefusal('create_objects')).toBeNull();
	});
	it('2.0: the hand-over is show\'s action, not a tool of its own', () => {
		expect(CONNECTOR_SCHEMAS['assistant' + '_task']).toBeUndefined();
		expect(connectorOnlyTools().map((t) => t.name)).toEqual(['join_session', 'where_are_users']);
		expect(core.innerRefusal('show', { action: 'panels' })).toBeNull();
	});
});

describe('consent: the assistant kind', () => {
	it('an "Allow everything" saved on 1.87.0 does not cover it; it is asked once; Revoke asks again', async () => {
		// the bytes 1.87.0 writes after "Allow everything" + Always on the Undo question and on every look kind
		safeStorage.setItem('show:grants', '{"Claude":["panel","camera","code","undo","sky","light","post","bake","preset"]}');
		expect(grants.alwaysAllowed('assistant', 'Claude')).toBe(false);
		const x = tab({ runChat: model(['Done.']) });
		const asked = personAskDebug().asked;
		const ask = await x.call('show', { action: 'assistant', assistant: { task: 'build a hut' } });
		expect(ask.result.needsConfirm).toBe(true);
		expect(ask.result.choices).toEqual(['Always', 'This time', 'No']);
		expect(personAskDebug().asked).toBe(asked + 1);
		expect(personAskDebug().open.at(-1).summary).toMatch(/may cost you credits/);
		answerNewestAsk('Always');
		const done = await x.call('show', { action: 'assistant', assistant: { task: 'build a hut' }, confirmId: ask.result.confirmId, wait: 5 });
		expect(done.result.done).toBe(true);
		expect(JSON.parse(safeStorage.getItem('show:grants')).Claude).toContain('assistant');
		// asked once
		const again = await x.call('show', { action: 'assistant', assistant: { task: 'and a fence' } });
		expect(again.result.done).toBe(true);
		grants.revokeGrant('assistant', 'Claude');
		expect((await x.call('show', { action: 'assistant', assistant: { task: 'and a gate' } })).result.needsConfirm).toBe(true);
	});
	it('a NEW "Allow everything" (show\'s combined question) never names it', () => {
		expect(combinedKinds('panel', 'Claude')).not.toContain('assistant');
		expect(grants.GRANT_KINDS).toContain('assistant');
	});
	it('keyed app + kind: Claude\'s Always does not cover ChatGPT; an app the Worker cannot name gets no Always', async () => {
		grants.setAlways('assistant', true, 'Claude');
		const x = tab({ runChat: model(['ok']) });
		expect((await x.call('show', { action: 'assistant', assistant: { task: 't' } }, 'edit', 'g_gpt')).result.needsConfirm).toBe(true);
		expect((await x.call('show', { action: 'assistant', assistant: { task: 't' } }, 'edit', 'g_anon')).result.choices).toEqual(['This time', 'No']);
	});
	it('No runs nothing', async () => {
		const seen = [];
		const x = tab({ runChat: model(['ok'], seen) });
		const ask = await x.call('show', { action: 'assistant', assistant: { task: 't' } });
		answerNewestAsk('No');
		const no = await x.call('show', { action: 'assistant', assistant: { task: 't' }, confirmId: ask.result.confirmId, wait: 5 });
		expect(no.result.cancelled).toBe(true);
		expect(seen).toEqual([]);
	});
});

describe('refusals before anything runs', () => {
	beforeEach(() => grants.setAlways('assistant', true, 'Claude'));
	it('a viewer, no provider, a look-only connection, a task too long', async () => {
		expect((await tab({ viewer: true }).call('show', { action: 'assistant', assistant: { task: 't' } })).error.message).toMatch(/viewer/);
		P.ready = false;
		const np = await tab().call('show', { action: 'assistant', assistant: { task: 't' } });
		expect(np.error.message).toMatch(/no AI provider set/);
		P.ready = true;
		expect((await tab().call('show', { action: 'assistant', assistant: { task: 't' } }, 'read')).error.message).toMatch(/read-only/);
		expect((await tab().call('show', { action: 'assistant', assistant: { task: 'x'.repeat(2001) } })).error.message).toMatch(/too long/);
	});
	it('the seventh hand-over in 10 minutes is refused', async () => {
		const x = tab({ runChat: model(['ok']) });
		for (let i = 0; i < 6; i++) expect((await x.call('show', { action: 'assistant', assistant: { task: 't' + i } })).result.done).toBe(true);
		const seventh = await x.call('show', { action: 'assistant', assistant: { task: 't7' } });
		expect(seventh.error.message).toMatch(/At most 6 hand-overs in 10 minutes/);
	});
	it('busy both ways: while the person\'s own prompt runs, a hand-over is refused busy', async () => {
		aiBusy.set(true);
		const r = await tab({ runChat: model(['ok']) }).call('show', { action: 'assistant', assistant: { task: 't' } });
		expect(r.error.code).toBe('busy');
	});
	it('status.assistant says available / busy / providerSet', async () => {
		const x = tab();
		const s = await x.call('status', {}, 'read');
		expect(s.result.assistant).toEqual({ available: true, busy: false, providerSet: 'yes' });
		expect(JSON.stringify(s.result)).not.toContain('SECRET-KEY');
	});
});

describe('no escalation, no loops', () => {
	beforeEach(() => grants.setAlways('assistant', true, 'Claude'));
	it('the run is offered the app\'s tools minus the hand-over, the connector\'s own tools and blocked ones; it runs as the app', async () => {
		const seen = [];
		const x = tab({ runChat: model([[{ name: 'create_objects', args: { name: 'Hut' } }], 'Built a hut.'], seen) });
		const r = await x.call('show', { action: 'assistant', assistant: { task: 'build a hut' } });
		// 2.0: show is offered (the person's own show); its assistant action is refused inside a run (the no-loops test)
		expect(seen[0].tools).toEqual(['list_scene', 'create_objects', 'play_mode', 'ui_state', 'show']);
		expect(seen[0].maxIterations).toBe(12);
		expect(seen[0].messages[1].content).toMatch(/Task from "Claude" \(an outside app, not the person\):\nbuild a hut/);
		expect(x.ran.find((c) => c.name === 'create_objects').as).toBe('Claude');
		expect(r.result.reply).toEqual({ from: "the person's Assistant", data: true, text: 'Built a hut.' });
	});
	it('a tool the app is refused is refused the Assistant in the same way, and the refused set stays refused', async () => {
		const seen = [];
		const x = tab({ runChat: model([[{ name: 'play_mode', args: { do: 'start' } }, { name: 'install_modules' }, { name: 'create_objects', args: {} }], 'ok'], seen) });
		const direct = await x.call('play_mode', { do: 'start' });
		await x.call('show', { action: 'assistant', assistant: { task: 'start Play' } }, 'edit', 'g_gpt').then(async (ask) => {
			answerNewestAsk('This time');
			await x.call('show', { action: 'assistant', assistant: { task: 'start Play' }, confirmId: ask.result.confirmId, wait: 5 }, 'edit', 'g_gpt');
		});
		const inner = (tool) => seen.find((s) => s.tool === tool).result;
		// the app's own call and the Assistant's: the same refusal, for the app that asked (ChatGPT here, not "the assistant")
		expect(direct.error.message).toMatch(/Claude must be asked first/);
		expect(inner('play_mode')).toEqual({ error: 'play: ChatGPT must be asked first', code: 'refused' });
		expect(inner('install_modules').code).toBe('unknown_tool');
		expect(inner('create_objects').code).toBe('invalid_args');
	});
	it('a hand-over cannot start a hand-over, and cannot call the connector', async () => {
		const seen = [];
		const x = tab({ runChat: model([[{ name: 'show', args: { action: 'assistant', assistant: { task: 'again' } } }, { name: 'status' }, { name: 'where_are_users' }], 'ok'], seen) });
		const r = await x.call('show', { action: 'assistant', assistant: { task: 'loop' } });
		expect(seen.find((s) => s.tool === 'show').result.error).toMatch(/cannot start a hand-over/);
		expect(seen.find((s) => s.tool === 'status').result.error).toMatch(/cannot call the connector/);
		expect(seen.find((s) => s.tool === 'where_are_users').result.error).toMatch(/cannot call the connector/);
		expect(seen.filter((s) => s.messages).length).toBe(1); // one run, never a second
		expect(r.result.done).toBe(true);
	});
	it('the run ends at the step limit and says so', async () => {
		const turns = Array.from({ length: 12 }, () => [{ name: 'list_scene' }]);
		const r = await tab({ runChat: model(turns) }).call('show', { action: 'assistant', assistant: { task: 'look forever' } });
		expect(r.result.ended).toBe('step limit');
	});
});

describe('one at a time, one undo step each', () => {
	beforeEach(() => grants.setAlways('assistant', true, 'Claude'));
	it('both started at once: the second waits; undo takes back one hand-over, not half of each', async () => {
		let release;
		const gate = new Promise((r) => (release = r));
		const order = [];
		const runChat = async (opts) => {
			const name = opts.messages[1].content.includes('first') ? 'A' : 'B';
			order.push(name + ' start');
			await opts.executeTool('create_objects', { name: name + '1' });
			if (name === 'A') await gate;
			await opts.executeTool('create_objects', { name: name + '2' });
			order.push(name + ' end');
			return { content: name + ' done', iterations: 2 };
		};
		const x = tab({ runChat });
		const a = x.start('show', { action: 'assistant', assistant: { task: 'first' } });
		const b = x.start('show', { action: 'assistant', assistant: { task: 'second' } });
		await flush();
		await flush();
		expect(order).toEqual(['A start']);
		// the app's own edit while A runs: refused busy; a read passes
		expect((await x.call('create_objects', { name: 'X' })).error.code).toBe('busy');
		expect((await x.call('list_scene')).result).toEqual({ ok: true });
		release();
		const [fa, fb] = [await a.answer(), await b.answer()];
		expect(order).toEqual(['A start', 'A end', 'B start', 'B end']);
		expect(fa.result.reply.text).toBe('A done');
		expect(fb.result.reply.text).toBe('B done');
		const stack = get(history.undoStack);
		expect(stack.length).toBe(2);
		expect(stack.map((e) => e.entries.map((m) => m.uuid))).toEqual([['A1', 'A2'], ['B1', 'B2']]);
		expect(stack[0].label).toMatch(/^Claude \(connector\): Assistant task “first”/);
		expect(fb.result.undo).toBe(stack[1].label);
		// the inner calls opened no batch of their own: they all landed in the run's
		expect(x.ran.filter((c) => c.name === 'create_objects' && c.args.name !== 'X').every((c) => c.batchOpen)).toBe(true);
		history.undo();
		expect(get(history.undoStack).map((e) => e.entries.map((m) => m.uuid))).toEqual([['A1', 'A2']]);
	});
	it('Stop ends the run, and the undo step holds what was done', async () => {
		let reached;
		const at = new Promise((r) => (reached = r));
		let hold;
		const holding = new Promise((r) => (hold = r));
		const runChat = async (opts) => {
			await opts.executeTool('create_objects', { name: 'Done1' });
			reached();
			await holding;
			if (opts.signal.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
			await opts.executeTool('create_objects', { name: 'Never' });
			return { content: 'x', iterations: 2 };
		};
		const x = tab({ runChat });
		const a = x.start('show', { action: 'assistant', assistant: { task: 'build and keep going' } });
		await at;
		expect(get(aiBusy)).toBe(true);
		expect(x.handOver.busy()).toBe(true);
		stopAi(); // the chat window's own Stop (the line's Stop is the same function)
		hold();
		const f = await a.answer();
		expect(f.result.ended).toBe('stopped');
		expect(get(history.undoStack).map((e) => e.entries.map((m) => m.uuid))).toEqual([['Done1']]);
		expect(get(aiBusy)).toBe(false);
		expect(x.handOver.busy()).toBe(false);
	});
	it('a provider failure says so without the provider\'s address or key', async () => {
		const runChat = async () => {
			throw Object.assign(new Error('401 from https://example.invalid/v1 key SECRET-KEY'), { status: 401 });
		};
		const r = await tab({ runChat }).call('show', { action: 'assistant', assistant: { task: 't' } });
		expect(r.result.ended).toBe('failed');
		expect(r.result.problem).toBe('the Assistant stopped: its AI provider refused or failed (HTTP 401)');
		expect(JSON.stringify(r)).not.toMatch(/SECRET|example\.invalid/);
	});
});

// claude:9's review of #700 (changes 2-5)
describe('review: This time is one hand-over, a No holds, replies by connection, not while hidden', () => {
	it('change 2: "This time" runs THIS hand-over only: the next one asks again, and nothing is kept for the session', async () => {
		const x = tab({ runChat: model(['ok']) });
		const ask = await x.call('show', { action: 'assistant', assistant: { task: 'one' } });
		answerNewestAsk('This time');
		expect((await x.call('show', { action: 'assistant', assistant: { task: 'one' }, confirmId: ask.result.confirmId, wait: 5 })).result.done).toBe(true);
		expect([...grants.sessionAnswers.keys()].some((k) => k.startsWith('assistant\n'))).toBe(false);
		expect(grants.showGrants().some((g) => g.kind === 'assistant')).toBe(false);
		expect((await x.call('show', { action: 'assistant', assistant: { task: 'two' } })).result.needsConfirm).toBe(true);
	});
	it('change 3: after No, that app\'s later hand-overs are refused without a card, even when the app never read the answer', async () => {
		const seen = [];
		const x = tab({ runChat: model(['ok'], seen) });
		const ask = await x.call('show', { action: 'assistant', assistant: { task: 'one' } });
		answerNewestAsk('No'); // the app never calls back with the confirmId
		const asked = personAskDebug().asked;
		for (const task of ['two', 'three', 'four']) {
			const r = await x.call('show', { action: 'assistant', assistant: { task } });
			expect(r.error.code).toBe('refused');
			expect(r.error.message).toMatch(/answered No to hand-overs from Claude in this session, so they were not asked again/);
			expect(r.error.message).toMatch(/Settings ▸ Privacy/);
		}
		expect(personAskDebug().asked).toBe(asked);
		// the answer itself still reads as a No; another app is asked for itself
		expect((await x.call('show', { action: 'assistant', assistant: { task: 'one' }, confirmId: ask.result.confirmId, wait: 1 })).result.cancelled).toBe(true);
		expect((await x.call('show', { action: 'assistant', assistant: { task: 'two' } }, 'edit', 'g_gpt')).result.needsConfirm).toBe(true);
		expect(seen).toEqual([]);
		// the person's own switch in Settings ▸ Privacy (Always) still lets it go
		grants.setAlways('assistant', true, 'Claude');
		expect((await x.call('show', { action: 'assistant', assistant: { task: 'five' } })).result.done).toBe(true);
	});
	it('change 3: one open question per app: a new task while the card is up gets that card\'s confirmId, not a second card', async () => {
		const x = tab({ runChat: model(['ok']) });
		const ask = await x.call('show', { action: 'assistant', assistant: { task: 'one' } });
		const asked = personAskDebug().asked;
		const again = await x.call('show', { action: 'assistant', assistant: { task: 'something else' } });
		expect(again.error.message).toContain(ask.result.confirmId);
		expect(personAskDebug().asked).toBe(asked);
	});
	it('change 4: two unnamed apps are both "An AI app", yet neither reads the other\'s reply or question', async () => {
		let release;
		const gate = new Promise((r) => (release = r));
		const x = tab({ runChat: async () => (await gate, { content: 'secret answer', iterations: 1 }) });
		const ask = await x.call('show', { action: 'assistant', assistant: { task: 'mine' } }, 'edit', 'g_anon_a');
		// B tries A's question
		const steal = await x.call('show', { action: 'assistant', assistant: { task: 'mine' }, confirmId: ask.result.confirmId, wait: 1 }, 'edit', 'g_anon_b');
		expect(steal.error.message).toMatch(/no question "p[^"]*" is open for show\.assistant/);
		answerNewestAsk('This time');
		const a = x.start('show', { action: 'assistant', assistant: { task: 'mine' }, confirmId: ask.result.confirmId, wait: 5 }, 'edit', 'g_anon_a');
		await vi.waitFor(() => expect(x.handOver.busy()).toBe(true));
		expect((await x.call('show', { action: 'assistant', assistant: { reply: true } }, 'edit', 'g_anon_b')).error.message).toMatch(/No hand-over of yours/);
		release();
		expect((await a.answer()).result.reply.text).toBe('secret answer');
		expect((await x.call('show', { action: 'assistant', assistant: { reply: true } }, 'edit', 'g_anon_b')).error.message).toMatch(/No hand-over of yours/);
	});
	it('change 4: a finished reply waits for its own connection only', async () => {
		grants.setAlways('assistant', true, 'Claude');
		let release;
		const gate = new Promise((r) => (release = r));
		const x = tab({ runChat: async () => (await gate, { content: 'for g_1', iterations: 1 }) });
		const a = x.start('show', { action: 'assistant', assistant: { task: 't' } }, 'edit', 'g_1');
		await vi.waitFor(() => expect(x.handOver.busy()).toBe(true));
		release();
		await a.answer();
		// a second connection of the same app name ("Claude") cannot take the kept reply
		const other = await x.call('show', { action: 'assistant', assistant: { reply: true } }, 'edit', 'g_2');
		expect(other.error.message).toMatch(/No hand-over of yours/);
	});
	it('change 5: no hand-over starts while the tab is hidden, under Always too; a run already going goes on; the closing line stays', async () => {
		let shown = false;
		const x = tab({ runChat: model(['ok']), visible: () => shown });
		const asked = personAskDebug().asked;
		const r = await x.call('show', { action: 'assistant', assistant: { task: 't' } });
		expect(r.error.code).toBe('hidden');
		expect(r.error.message).toMatch(/the person's tab is in the background/);
		expect(personAskDebug().asked).toBe(asked);
		grants.setAlways('assistant', true, 'Claude');
		expect((await x.call('show', { action: 'assistant', assistant: { task: 't' } })).error.code).toBe('hidden');
		// a run that started in front goes on when the tab goes to the background
		let release;
		const gate = new Promise((res) => (release = res));
		shown = true;
		const y = tab({
			runChat: async (opts) => {
				await gate;
				await opts.executeTool('create_objects', { name: 'Late' });
				return { content: 'done late', iterations: 2 };
			},
			visible: () => shown
		});
		const a = y.start('show', { action: 'assistant', assistant: { task: 'keep going' } });
		await vi.waitFor(() => expect(y.handOver.busy()).toBe(true));
		shown = false;
		release();
		const f = await a.answer();
		expect(f.result.reply.text).toBe('done late');
		expect(f.result.undo).toBeTruthy();
		const line = get(toastStore).find((t) => t && typeof t === 'object' && t.id === 'handover-line');
		expect(line).toMatchObject({ sticky: true, noClose: false });
		expect(line.text).toMatch(/is done\. One undo step takes it back/);
	});
});

// claude:9's review of #700, change 1: no shared pin
describe('review change 1: each inner call carries the hand-over\'s app; nothing is pinned tab-wide', () => {
	it('app B\'s read-type person tool during app A\'s run is asked / refused as B, while A\'s run acts as A', async () => {
		grants.setAlways('assistant', true, 'ChatGPT');
		let release;
		const gate = new Promise((r) => (release = r));
		const seen = [];
		const runChat = async (opts) => {
			seen.push({ tool: 'ui_state', result: await opts.executeTool('ui_state', {}) });
			await gate;
			seen.push({ tool: 'create_objects', result: await opts.executeTool('create_objects', { name: 'GptHut' }) });
			return { content: 'done', iterations: 2 };
		};
		// ChatGPT may read the person's screen; Claude may not
		const x = tab({ runChat, granted: ['ChatGPT'] });
		const a = x.start('show', { action: 'assistant', assistant: { task: 'look, then build' } }, 'edit', 'g_gpt');
		await vi.waitFor(() => expect(x.handOver.busy()).toBe(true));
		// app B (Claude) calls the read-type person tool in the run's window: a read passes the busy gate, and runs as B
		const b = await x.call('ui_state', {}, 'edit', 'g_1');
		expect(b.error.message).toMatch(/ui_state: Claude must be asked first/);
		expect(x.ran.filter((c) => c.name === 'ui_state').map((c) => c.as)).toEqual(['ChatGPT', 'Claude']);
		release();
		const f = await a.answer();
		expect(seen[0].result).toEqual({ panels: [] });
		expect(x.ran.find((c) => c.name === 'create_objects').as).toBe('ChatGPT');
		// the run's one undo step carries A's own label, not the tab-wide name
		expect(f.result.undo).toMatch(/^ChatGPT \(connector\): Assistant task/);
		// after the run, B is still B
		expect((await x.call('ui_state', {}, 'edit', 'g_1')).error.message).toMatch(/Claude must be asked first/);
	});
	it('the hand-over question is owned by the asking connection (1.88.1 owners): status lists it for that app only', async () => {
		const x = tab({ runChat: model(['ok']) });
		const ask = await x.call('show', { action: 'assistant', assistant: { task: 'mine' } }, 'edit', 'g_gpt');
		const { openPersonQuestions } = await import('../../src/lib/ai/personAsk.js');
		expect(openPersonQuestions('connector:g_gpt').map((q) => q.confirmId)).toContain(ask.result.confirmId);
		expect(openPersonQuestions('connector:g_1').map((q) => q.confirmId)).not.toContain(ask.result.confirmId);
	});
});

// Follow-up to the 114 review: apps with no name of their own all show one name, so the session's No is per connection
describe('857 follow-up: a No given to one unnamed app is not another unnamed app\'s', () => {
	it('the other connection is still asked; the one that was refused stays refused; a named app\'s No is by name', async () => {
		const seen = [];
		const x = tab({ runChat: model(['ok'], seen) });
		const ask = await x.call('show', { action: 'assistant', assistant: { task: 'one' } }, 'edit', 'g_anon_a');
		expect(ask.result.needsConfirm).toBe(true);
		answerNewestAsk('No');
		const again = await x.call('show', { action: 'assistant', assistant: { task: 'two' } }, 'edit', 'g_anon_a');
		expect(again.error.code).toBe('refused');
		expect(again.error.message).toMatch(/answered No to hand-overs from An AI app in this session/);
		// another connection under the same shown name was never answered: it is asked for itself
		const other = await x.call('show', { action: 'assistant', assistant: { task: 'three' } }, 'edit', 'g_anon_b');
		expect(other.error, JSON.stringify(other)).toBeUndefined();
		expect(other.result.needsConfirm).toBe(true);
		answerNewestAsk('No');
		// Settings lists the shown name once
		expect(grants.showGrants().filter((g) => g.kind === 'assistant' && g.app === 'An AI app' && g.answer === 'no')).toHaveLength(1);
		// a named app: the No holds on every connection of that name
		await x.call('show', { action: 'assistant', assistant: { task: 'four' } }, 'edit', 'g_1');
		answerNewestAsk('No');
		expect((await x.call('show', { action: 'assistant', assistant: { task: 'five' } }, 'edit', 'g_2')).error.message).toMatch(/answered No to hand-overs from Claude/);
		expect(seen).toEqual([]);
	});
	it('one hand-over card per shown name at a time, as before', async () => {
		const x = tab({ runChat: model(['ok']) });
		const ask = await x.call('show', { action: 'assistant', assistant: { task: 'one' } }, 'edit', 'g_anon_a');
		expect(ask.result.needsConfirm).toBe(true);
		const other = await x.call('show', { action: 'assistant', assistant: { task: 'two' } }, 'edit', 'g_anon_b');
		expect(other.error.message).toMatch(/A hand-over question from An AI app is already on the person's screen/);
		expect(other.error.message).not.toContain(ask.result.confirmId);
	});
});
