// @ts-nocheck — fixtures built ad hoc
// card-undo-wait: a tool call that waits for the person's answer ({confirmId, wait}) holds no undo step meanwhile. What
// the person does while the question is open is their own step (never labelled the app's, never taken back with it, never
// the app's own line in the action log), and what the call does after the answer is the call's step. The calls run through
// the real agentCore, history and gates; only the tools' work is a stand-in.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { get } from 'svelte/store';

vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());

const history = await import('../../src/lib/history.js');
const { whileAsking } = await import('../../src/lib/askWait.js');
const { createAgentCore } = await import('../../src/lib/agent/agentCore.js');
const { gateScenewide } = await import('../../src/lib/agent/confirmGate.js');
const { askPerson } = await import('../../src/lib/ai/personAsk.js');
const { toastStore: toasts } = await import('../../src/stores/appStore.js');

history.registerHistoryKind('uw', () => true);
history.registerHistoryMerge('uw', { merge: () => false });
const rec = (n, more = {}) => history.recordEntry({ kind: 'uw', n, before: 'b', after: 'a', ...more });
const names = (list) => list.map((e) => (e.entries ? '[' + names(e.entries) + ']' : e.n)).join(',');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const OWNER = 'connector:c1';
const caller = { connector: true, owner: OWNER, by: 'Claude' };

const change = { summary: 'make it night', apply: () => (rec('app'), { updated: true }) };
const question = { summary: 'open it', prompt: 'Open it?', choices: [{ label: 'Allow', value: 'yes' }, { label: 'No', value: 'no', cancel: true }], apply: () => (rec('app'), { updated: true }), owner: OWNER };
const GATES = { scenewide: (tool, args) => gateScenewide(tool, args, change, caller), person: (tool, args) => askPerson(tool, args, question) };

/** an agent page or connector on the real history, whose tools answer through `run` */
const agentOn = (run, over = {}) =>
	createAgentCore({
		getTools: () => [],
		runTool: run,
		resolveName: (name) => ({ name }),
		systemPrompt: () => '',
		summarize: () => ({ objects: [] }),
		beginBatch: () => history.beginHistoryBatch(),
		endBatch: (label, call, opened) => history.endHistoryBatch(label, call?.owner ?? OWNER, opened),
		inSession: () => true,
		peerId: () => 'a',
		role: () => 'editor',
		rolesSettled: () => true,
		host: () => null,
		waiting: () => false,
		openPeers: () => [],
		inVR: () => false,
		missingTools: () => [],
		missingModules: () => [],
		onSceneChange: () => () => {},
		screenshot: async () => '',
		leave: async () => {},
		...over
	}).agent;

const press = (label) => {
	for (const t of [...get(toasts)].reverse()) {
		const b = (t.actions ?? []).find((a) => a.label === label);
		if (b) return b.action();
	}
	throw new Error('no button ' + label + ' in ' + JSON.stringify(get(toasts).map((t) => (t.actions ?? []).map((a) => a.label))));
};
const stack = () => get(history.undoStack);
beforeEach(() => {
	if (history.historyBatchOpen()) history.endHistoryBatch('left over');
	history.undoStack.set([]);
	toasts.set([]);
});
afterEach(() => vi.useRealTimers());

// the tools that take a confirmId, by the gate their question goes through (toolMarks.js holds the full list)
const TOOLS = [
	['set_look', 'scenewide'], ['edit_shader', 'scenewide'], ['create_shader', 'scenewide'], ['set_quality', 'scenewide'],
	['files', 'person'], ['show', 'person'], ['scene', 'person'], ['play_mode', 'person'], ['press', 'person'], ['show_hud', 'person'], ['show_timeline', 'person']
];

describe.each(TOOLS)('%s waits with its confirmId (%s gate)', (tool, gate) => {
	let agent;
	beforeEach(() => (agent = agentOn((name, args) => GATES[gate](name, args)))); // its own queue: a red row blocks no other
	const ask = async () => {
		const first = await agent.exec(tool, {});
		expect(first.confirmId, JSON.stringify(first)).toBeTruthy();
		return first.confirmId;
	};
	it('a yes: the edit made during the wait is the person\'s step, the change is the app\'s', async () => {
		const confirmId = await ask();
		const call = agent.exec(tool, { confirmId, wait: 30 });
		await tick(5);
		rec('hand');
		expect(names(stack())).toBe('hand'); // Ctrl+Z reaches it at once
		press('Allow');
		expect((await call).updated).toBe(true);
		expect(names(stack())).toBe('hand,[app]');
		expect(stack()[0].by).toBe('you');
		expect(stack()[0].person).toBe(true);
		expect(stack()[1].person).toBeUndefined();
		expect(history.historyBatchOpen()).toBe(false);
	});
	it('no answer: the edits stay the person\'s, one step each, with no label of the app', async () => {
		const confirmId = await ask();
		const call = agent.exec(tool, { confirmId, wait: 0.03 });
		await tick(5);
		rec('h1');
		rec('h2');
		expect((await call).status).toBe('pending');
		expect(names(stack())).toBe('h1,h2');
		expect(stack().some((e) => e.label || e.actor)).toBe(false);
		expect(history.historyBatchOpen()).toBe(false);
	});
});

describe('the wait itself', () => {
	/** a tool that waits until `go` is called */
	const waiting = (owner) => {
		let go;
		const until = new Promise((r) => (go = r));
		return { go, wait: () => whileAsking(() => until, owner) };
	};
	it('a batch that already holds steps of the call is left whole', async () => {
		const w = waiting();
		const call = agentOn(async () => { rec('a1'); await w.wait(); rec('a2'); return {}; }).exec('set_look', {});
		await tick(5);
		rec('hand');
		w.go();
		await call;
		expect(names(stack())).toBe('[a1,hand,a2]');
	});
	it('a drag not yet sealed when the answer comes is sealed as the person\'s step', async () => {
		const w = waiting();
		const call = agentOn(async () => { await w.wait(); rec('app'); return {}; }).exec('set_look', {});
		await tick(5);
		const off = history.registerPendingSeal(() => { off(); rec('drag'); });
		w.go();
		await call;
		expect(names(stack())).toBe('drag,[app]');
		expect(stack()[0].person).toBe(true);
	});
	it('another call that runs during the wait keeps its own step, whichever ends first', async () => {
		const w = waiting();
		const v = waiting();
		// two connections: each has its own queue, and their calls share the one history
		const a = agentOn(async () => { await w.wait(); return {}; }).exec('set_look', {});
		await tick(5);
		const b = agentOn(async () => { rec('b1'); await v.wait(); rec('b2'); return {}; }).exec('update_objects', {});
		await tick(5);
		w.go();
		await a; // the unanswered call ends while the other is half done
		v.go();
		await b;
		expect(names(stack())).toBe('[b1,b2]');
		expect(stack()[0].label).toBe('Agent: update_objects');
		expect(stack()[0].person).toBeUndefined();
		expect(history.historyBatchOpen()).toBe(false);
	});
	it('a call that ran out of time during its wait opens nothing afterwards', async () => {
		const w = waiting();
		const r = await agentOn(async () => { await w.wait(); return {}; }, { callLimitMs: 20 }).exec('set_look', {});
		expect(r.timedOut).toBe(true);
		w.go();
		await tick(5);
		expect(history.historyBatchOpen()).toBe(false);
		rec('hand');
		expect(names(stack())).toBe('hand');
		expect(stack()[0].person).toBeUndefined();
	});
	it('the Assistant\'s lane steps aside too, and comes back for the rest of the prompt', async () => {
		const A = history.ASSISTANT_WRITER;
		const w = waiting('self');
		history.openHistoryLane(A);
		history.enterHistoryLane(A);
		const waited = w.wait();
		rec('hand');
		expect(names(stack())).toBe('hand');
		w.go();
		await waited;
		rec('p1');
		history.leaveHistoryLane(A);
		history.closeHistoryLane(A, 'AI: x');
		expect(names(stack())).toBe('hand,[p1]');
	});
	it('a prompt that already made steps is left whole: they are older than the edit, and undo runs newest first', async () => {
		const A = history.ASSISTANT_WRITER;
		const w = waiting('self');
		history.openHistoryLane(A);
		history.enterHistoryLane(A);
		rec('p1');
		const waited = w.wait();
		rec('hand');
		w.go();
		await waited;
		rec('p2');
		history.leaveHistoryLane(A);
		history.closeHistoryLane(A, 'AI: x');
		expect(names(stack())).toBe('[p1,hand,p2]');
	});
	it('an app that waits never moves the Assistant out of its lane', async () => {
		const A = history.ASSISTANT_WRITER;
		const w = waiting(OWNER);
		history.openHistoryLane(A);
		history.enterHistoryLane(A);
		const waited = w.wait();
		rec('p1');
		w.go();
		await waited;
		rec('p2');
		history.leaveHistoryLane(A);
		history.closeHistoryLane(A, 'AI: x');
		expect(names(stack())).toBe('[p1,p2]');
		expect(stack()[0].person).toBeUndefined();
	});
	it('a wait with no batch of its own (a My nodes card) still marks the edits as the person\'s', async () => {
		const w = waiting(OWNER);
		const waited = w.wait();
		rec('hand');
		w.go();
		await waited;
		rec('later');
		expect(stack().map((e) => !!e.person)).toEqual([true, false]);
		expect(history.historyBatchOpen()).toBe(false);
	});
	it('a lane left or closed during the wait is not entered again', async () => {
		const A = history.ASSISTANT_WRITER;
		const w = waiting('self');
		history.openHistoryLane(A);
		history.enterHistoryLane(A);
		const waited = w.wait();
		history.leaveHistoryLane(A); // the call ran out of time
		w.go();
		await waited;
		expect(history.historyBatchOpen()).toBe(false);
		history.closeHistoryLane(A, 'AI: x');
	});
	it('a wait that throws gives the batch back', async () => {
		history.beginHistoryBatch();
		await expect(whileAsking(async () => { throw new Error('x'); })).rejects.toThrow('x');
		expect(history.historyBatchOpen()).toBe(true);
		history.endHistoryBatch('x');
	});
});

it('every module that lets a call wait for an answer waits through whileAsking', () => {
	const files = ['src/lib/ai', 'src/lib/agent', 'src/lib/community'].flatMap((d) => readdirSync(d).filter((f) => f.endsWith('.js')).map((f) => d + '/' + f));
	const waits = files.filter((f) => /waiters\.push\(/.test(readFileSync(f, 'utf8')));
	expect(waits.length).toBeGreaterThanOrEqual(5);
	for (const f of waits) {
		const text = readFileSync(f, 'utf8');
		expect((text.match(/whileAsking\(/g) ?? []).length, f).toBeGreaterThanOrEqual((text.match(/waiters\.push\(/g) ?? []).length);
	}
});
