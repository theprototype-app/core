// @ts-nocheck: handler stubs built ad hoc (the checkJs rule for test fixtures)
// lane tool-always-answers (from agent-look-maps, core #969): an AI tool call ALWAYS answers. Every tool tools.js routes
// (each `case '<name>'`, read from its source as toolDispatch.test.js does: tools.js itself does not load in vitest) is
// driven through agentCore (the connector's and the agent package's way in) with a handler stub that throws, rejects,
// rejects with no words, answers an error with no words, or never settles; each one must answer
// {ok: false, error: '<tool>: ...'}, and the call queued behind it must still run.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createAgentCore } from '../../src/lib/agent/agentCore.js';
import { answerAlways, causeOf, settledAnswer, TOOL_TIME_LIMIT_MS } from '../../src/lib/ai/toolAnswer.js';

const source = readFileSync(fileURLToPath(new URL('../../src/lib/ai/tools.js', import.meta.url)), 'utf8');
const TOOLS = [...new Set([...source.matchAll(/^\t+case '([a-z_]+)':/gm)].map((m) => m[1]))];

/** the failure a handler stub makes */
const FAULTS = {
	throws: () => {
		throw new Error('kaput');
	},
	rejects: async () => {
		throw new TypeError('bad read');
	},
	'rejects with no words': () => Promise.reject(new DOMException('', 'DataCloneError')),
	'answers an error with no words': async () => ({ error: '' }),
	'never settles': () => new Promise(() => {})
};
const SAYS = {
	throws: /it stopped on an error \(kaput\)/,
	rejects: /it stopped on an error \(bad read\)/,
	'rejects with no words': /it stopped on an error \(DataCloneError\)/,
	'answers an error with no words': /it failed \(no message\)/,
	'never settles': /took too long \(no answer after/
};

/** an editor agent page whose every scene tool (but those in `healthy`) is `fault`, and whose extra tool `extra_tool` is too */
function core(fault, healthy = new Set()) {
	const deps = {
		appVersion: '1.94.1',
		getTools: () => [],
		resolveName: (n) => ({ name: n }),
		runTool: async (name) => (healthy.has(name) ? { objects: [] } : FAULTS[fault]()),
		extraTools: { extra_tool: { schema: {}, run: () => FAULTS[fault]() } },
		systemPrompt: () => '',
		summarize: () => ({ objects: [] }),
		beginBatch: () => {},
		endBatch: () => {},
		peerId: () => 'e6f54',
		role: () => 'editor',
		host: () => 'host1',
		waiting: () => false,
		openPeers: () => [{ id: 'host1', name: 'Alex' }],
		inVR: () => false,
		missingTools: () => [],
		missingModules: () => [],
		onSceneChange: () => () => {},
		screenshot: async () => null,
		leave: async () => {},
		callLimitMs: 5
	};
	return createAgentCore(deps).agent;
}

afterEach(() => vi.restoreAllMocks());

describe('every routed tool answers through agentCore', () => {
	it('reads the routed tool names from tools.js', () => {
		expect(TOOLS.length).toBeGreaterThan(100);
		expect(TOOLS).toContain('set_material');
	});
	for (const fault of Object.keys(FAULTS))
		it('a handler that ' + fault + ': every tool answers {ok: false, error: "<tool>: ..."}, once logged', async () => {
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
			const agent = core(fault);
			const answers = await Promise.all([...TOOLS, 'extra_tool'].map((t) => agent.exec(t, {}).then((r) => [t, r])));
			const wrong = answers.filter(([t, r]) => !(r && r.ok === false && typeof r.error === 'string' && r.error.startsWith(t + ': ') && SAYS[fault].test(r.error)));
			expect(wrong.slice(0, 3)).toEqual([]);
			if (fault === 'never settles') expect(answers.every(([, r]) => r.timedOut === true)).toBe(true);
			// logged once per call, where the failure became an answer
			expect(warn).toHaveBeenCalledTimes(TOOLS.length + 1);
		});
	it('a call queued behind one that never settles still runs', async () => {
		const agent = core('never settles', new Set(['list_scene']));
		const hung = agent.exec('set_material', {});
		const next = agent.exec('list_scene', {});
		expect((await hung).error).toMatch(/^set_material: took too long/);
		expect(await next).toEqual({ objects: [] });
	});
});

describe('answerAlways (toolAnswer.js)', () => {
	const quiet = { log: () => {} };
	it('passes an answer through untouched, a structured error included', async () => {
		expect(await answerAlways('t', () => ({ updated: [1] }), quiet)).toEqual({ updated: [1] });
		expect(await answerAlways('t', async () => ({ error: 'that slot has no texture' }), quiet)).toEqual({ error: 'that slot has no texture' });
		expect(await answerAlways('t', () => ({ error: { code: 'x', message: 'y' } }), quiet)).toEqual({ error: { code: 'x', message: 'y' } });
	});
	it('the limit is above every wait a tool means to make (take_photo video 100 s, a person question 60 s)', () => {
		expect(TOOL_TIME_LIMIT_MS).toBeGreaterThan(100000);
	});
	it('a timed-out call clears nothing it should not, and a settled one clears its timer', async () => {
		const cleared = [];
		await answerAlways('t', () => 1, { ...quiet, setTimer: () => 'T', clearTimer: (t) => cleared.push(t) });
		expect(cleared).toEqual(['T']);
	});
	it('causeOf never answers empty words', () => {
		expect(causeOf(undefined)).toBe('no message');
		expect(causeOf('')).toBe('no message');
		expect(causeOf(new Error(''))).toBe('Error');
		expect(causeOf({ message: 'idb transaction failed' })).toBe('idb transaction failed');
	});
	it('settledAnswer leaves a worded error and a result alone', () => {
		expect(settledAnswer('t', { error: 'no' })).toEqual({ error: 'no' });
		expect(settledAnswer('t', [1])).toEqual([1]);
		expect(settledAnswer('t', null)).toBe(null);
	});
});

describe('the in-app assistant path (tools.js, by its source)', () => {
	it('executeAiTool runs every call through answerAlways, observed or not', () => {
		const body = source.slice(source.indexOf('async function observedAiTool('), source.indexOf('/** list-scene-repeat: rows'));
		expect(body).toMatch(/const guarded = \(\) => answerAlways\(/);
		expect(body).toMatch(/if \(!aiToolObserver\) return guarded\(\);/);
		expect(body).toMatch(/const result = await guarded\(\);/);
	});
	it('dispatchAiTool awaits the switch inside its try, so an un-awaited case is caught', () => {
		const body = source.slice(source.indexOf('async function dispatchAiTool('), source.indexOf('async function dispatchCases('));
		expect(body).toMatch(/try \{[\s\S]*return await dispatchCases\(/);
		expect(body).toMatch(/failAnswer\(name, /);
	});
});
