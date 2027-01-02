// @ts-nocheck (a mock provider: loose fetch and stream shapes)
// 197-chat-wait — the chat while it waits: the pure core, and the client against a MOCK provider (no keys, no network).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
	formatElapsed,
	waitLine,
	rateWaitMs,
	thinkingBody,
	thinkingLevel,
	idleMs,
	IDLE_MS,
	newStats,
	addUsage,
	statsLine,
	stoppedLine,
	emptyReplyLine,
	RATE_WAIT_MAX_MS
} from '../../src/lib/ai/chatWaitCore.js';
import {
	runChat,
	chatOnce,
	AiIdleTimeout,
	AiHttpError,
	describeAiError
} from '../../src/lib/ai/client.js';
import { splitAiImages } from '../../src/lib/chat/chatSavesCore.js';

describe('197 core: the status row, the waits, the details line', () => {
	it('elapsed time is m:ss, h:mm:ss past the hour', () => {
		expect([0, 999, 1000, 102000, 3600000 + 62000].map(formatElapsed)).toEqual([
			'0:00',
			'0:00',
			'0:01',
			'1:42',
			'1:01:02'
		]);
	});
	it('the row names the time and what it waits on', () => {
		const since = 1000;
		expect(waitLine({ phase: 'sent', since }, 103000)).toBe(
			'Waiting 1:42 · request sent, waiting for the first reply'
		);
		expect(waitLine({ phase: 'thinking', since }, 103000)).toBe(
			'Thinking 1:42 · the model is thinking'
		);
		expect(waitLine({ phase: 'streaming', since }, 4000)).toBe('Replying 0:03 · streaming');
		expect(waitLine({ phase: 'tool', since, detail: 'Creating 3 object(s)' }, 4000)).toBe(
			'Working 0:03 · tool call: Creating 3 object(s)'
		);
		expect(waitLine({ phase: 'retry', since, until: 9500, status: 429 }, 4000)).toBe(
			'Waiting 0:03 · rate limited (429), retry in 6 s'
		);
		expect(waitLine(null, 5)).toBe('');
	});
	it('a 429 waits Retry-After (seconds or a date), else 2 s then 6 s, never past the cap', () => {
		expect(rateWaitMs('3', 0)).toBe(3000);
		expect(rateWaitMs(new Date(10000).toUTCString(), 0, 6000)).toBe(4000);
		expect([rateWaitMs(null, 0), rateWaitMs('', 1), rateWaitMs('soon', 2)]).toEqual([
			2000, 6000, 18000
		]);
		expect(rateWaitMs('3600', 0)).toBe(RATE_WAIT_MAX_MS);
		expect(rateWaitMs('0', 0)).toBe(500);
	});
	it('thinking: default sends nothing; levels, off and the Gemini budget each have one shape', () => {
		expect(thinkingBody({ baseUrl: 'https://api.x.ai/v1' })).toEqual({});
		expect(thinkingBody({ baseUrl: 'https://api.x.ai/v1', thinking: 'bogus' })).toEqual({});
		expect(thinkingBody({ baseUrl: 'https://api.openai.com/v1', thinking: 'high' })).toEqual({
			reasoning_effort: 'high'
		});
		expect(thinkingBody({ baseUrl: 'https://api.openai.com/v1', thinking: 'off' })).toEqual({
			reasoning_effort: 'none'
		});
		expect(thinkingBody({ baseUrl: 'http://127.0.0.1:8000/v1', thinking: 'off' })).toEqual({
			chat_template_kwargs: { enable_thinking: false }
		});
		const gem = 'https://generativelanguage.googleapis.com/v1beta/openai';
		expect(thinkingBody({ baseUrl: gem, thinking: 'low' })).toEqual({ reasoning_effort: 'low' });
		expect(thinkingBody({ baseUrl: gem, thinking: 'off', thinkingBudget: 2048 })).toEqual({
			reasoning_effort: 'none'
		});
		expect(thinkingBody({ baseUrl: gem, thinking: 'medium', thinkingBudget: 2048 })).toEqual({
			extra_body: { google: { thinking_config: { thinking_budget: 2048 } } }
		});
		expect(
			thinkingBody({ baseUrl: gem, thinkingBudget: 999999 }).extra_body.google.thinking_config
				.thinking_budget
		).toBe(32768);
		expect(thinkingBody({ baseUrl: 'https://api.openai.com/v1', thinkingBudget: 2048 })).toEqual(
			{}
		); // the budget is Gemini's
		expect(thinkingLevel('HIGH')).toBe('default');
	});
	it('the silence limit: three minutes by default, a clamped own value, 0 = for ever', () => {
		expect(idleMs({})).toBe(IDLE_MS);
		expect(IDLE_MS).toBe(180000);
		expect([
			idleMs({ idleSec: 30 }),
			idleMs({ idleSec: 1 }),
			idleMs({ idleSec: 99999 }),
			idleMs({ idleSec: 0 })
		]).toEqual([30000, 5000, 900000, 0]);
	});
	it('the details line says only what is known', () => {
		const s = newStats({ label: 'Gemini', model: 'gemini-flash-latest' });
		s.totalMs = 800;
		expect(statsLine(s)).toBe('Gemini · gemini-flash-latest · total 0.8 s');
		addUsage(s, { prompt_tokens: 1200, completion_tokens: 34 });
		addUsage(s, { prompt_tokens: 1300, completion_tokens: 6 });
		addUsage(s, null);
		Object.assign(s, {
			firstMs: 1420,
			totalMs: 102000,
			toolCalls: 2,
			retries: 1,
			errors: 1,
			end: 'stopped'
		});
		expect(statsLine(s)).toBe(
			'Gemini · gemini-flash-latest · 2,500 in / 40 out tokens · first reply 1.4 s · total 102 s · 2 tool calls · 1 retry · 1 error · stopped'
		);
		expect(statsLine(null)).toBe('');
	});
	it('an empty reply is an error with its own words; the raw answer never goes into a saved chat', () => {
		expect(emptyReplyLine({ ...newStats({ label: 'Gemini (Google)' }), finish: 'stop' })).toBe(
			'Empty reply: Gemini (Google) ended the answer with no text and no tool call. Send it again, lower Thinking, or switch model.'
		);
		expect(emptyReplyLine({ ...newStats({ label: 'Gemini (Google)' }), finish: 'length', outTokens: 4096 })).toBe(
			'Empty reply: Gemini (Google) ended the answer with no text and no tool call (finish reason: length). It spent 4,096 output tokens, so it thought and then wrote nothing. Send it again, lower Thinking, or switch model.'
		);
		const stats = { ...newStats({ label: 'Mock', baseUrl: 'https://mock.example/v1' }), status: 503, raw: '{"error":"busy"}' };
		const { messages } = splitAiImages([{ role: 'error', content: 'busy', stats, action: 'models' }]);
		expect(messages[0].stats).toMatchObject({ host: 'mock.example', status: 503 });
		expect('raw' in messages[0].stats).toBe(false);
		expect(stats.raw).toBe('{"error":"busy"}'); // the live row keeps it
	});
	it('Stop says what was kept, never a bare Cancelled', () => {
		expect(stoppedLine({ text: true, toolCalls: 2, applied: 3, ms: 42000 })).toBe(
			'Stopped after 0:42. Kept the reply so far and 2 finished tool calls. What it changed stays in the scene (Ctrl+Z undoes it).'
		);
		expect(stoppedLine({ text: false, toolCalls: 0, applied: 0, ms: 3000 })).toBe(
			'Stopped after 0:03. Nothing had arrived yet.'
		);
	});
});

// ---- the mock provider ----
const enc = new TextEncoder();
const sse = (/** @type {any} */ o) =>
	'data: ' + (typeof o === 'string' ? o : JSON.stringify(o)) + '\n\n';
const delta = (/** @type {any} */ d, finish = null) => ({
	choices: [{ delta: d, finish_reason: finish }]
});
/** a streamed response whose chunks the test releases one by one; honours the request's signal like fetch does */
function streamed(/** @type {AbortSignal|undefined} */ signal) {
	/** @type {ReadableStreamDefaultController<Uint8Array>} */
	let ctl;
	const body = new ReadableStream({ start: (c) => void (ctl = c) });
	signal?.addEventListener('abort', () => {
		const e = new Error('aborted');
		e.name = 'AbortError';
		try {
			ctl.error(e);
		} catch {}
	});
	return {
		res: new Response(body, { status: 200 }),
		send: (/** @type {any} */ o) => ctl.enqueue(enc.encode(sse(o))),
		end: () => ctl.close()
	};
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const cfg = {
	id: 'mock',
	label: 'Mock',
	baseUrl: 'https://mock.example/v1',
	apiKey: '',
	model: 'mock-1'
};
/** @type {{url: string, body: any, signal: AbortSignal}[]} */
let requests = [];
/** @param {(n: number, req: {body: any, signal: AbortSignal}) => Response | Promise<Response>} answer */
function mockFetch(answer) {
	requests = [];
	vi.stubGlobal('fetch', (/** @type {string} */ url, /** @type {any} */ init) => {
		const req = { url, body: JSON.parse(init.body), signal: init.signal };
		requests.push(req);
		return new Promise((resolve, reject) => {
			init.signal?.addEventListener('abort', () => {
				const e = new Error('aborted');
				e.name = 'AbortError';
				reject(e);
			});
			Promise.resolve(answer(requests.length, req)).then(resolve, reject);
		});
	});
}
const whole = (/** @type {any[]} */ chunks) =>
	new Response(chunks.map(sse).join('') + sse('[DONE]'), { status: 200 });

describe('197 client against a mock provider', () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('a streamed reply: phases in order, usage and first-byte time in the stats, thinking in the request', async () => {
		mockFetch(() =>
			whole([
				delta({ reasoning_content: 'hm' }),
				delta({ content: 'Hel' }),
				delta({ content: 'lo' }, 'stop'),
				{ choices: [], usage: { prompt_tokens: 11, completion_tokens: 2 } }
			])
		);
		const phases = [];
		const stats = newStats(cfg);
		const out = await runChat({
			config: { ...cfg, thinking: 'low' },
			messages: [{ role: 'user', content: 'hi' }],
			tools: [],
			executeTool: async () => ({}),
			onPhase: (w) => phases.push(w.phase),
			stats
		});
		expect(out.content).toBe('Hello');
		expect(phases).toEqual(['sent', 'thinking', 'streaming']);
		expect(stats).toMatchObject({
			inTokens: 11,
			outTokens: 2,
			requests: 1,
			toolCalls: 0,
			retries: 0,
			errors: 0
		});
		expect(stats.firstMs).toBeGreaterThanOrEqual(0);
		expect(requests[0].body).toMatchObject({
			reasoning_effort: 'low',
			stream: true,
			stream_options: { include_usage: true }
		});
	});

	it('default thinking adds no field; a server that refuses stream_options is asked again without it, once', async () => {
		const c = { ...cfg, id: 'old-server' };
		mockFetch((n) =>
			n === 1
				? new Response('{"error":"Unrecognized request argument: stream_options"}', { status: 400 })
				: whole([delta({ content: 'ok' }, 'stop')])
		);
		const out = await chatOnce({ config: c, messages: [{ role: 'user', content: 'hi' }] });
		expect(out.content).toBe('ok');
		expect(requests.map((r) => 'stream_options' in r.body)).toEqual([true, false]);
		expect('reasoning_effort' in requests[0].body || 'extra_body' in requests[0].body).toBe(false);
		await chatOnce({ config: c, messages: [{ role: 'user', content: 'again' }] });
		expect('stream_options' in requests[2].body).toBe(false);
	});

	it('no first byte within the wait: the request is given up with its own error (not "Cancelled")', async () => {
		vi.useFakeTimers();
		mockFetch(() => new Promise(() => {})); // headers never come
		const p = chatOnce({
			config: { ...cfg, idleSec: 20 },
			messages: [{ role: 'user', content: 'hi' }]
		});
		const seen = p.catch((e) => e);
		await vi.advanceTimersByTimeAsync(19000);
		expect(requests[0].signal.aborted).toBe(false);
		await vi.advanceTimersByTimeAsync(1500);
		const err = await seen;
		expect(err).toBeInstanceOf(AiIdleTimeout);
		expect(describeAiError(err)).toMatch(/^No reply started within 20 s/);
		expect(requests[0].signal.aborted).toBe(true);
	});

	it('the limit is SILENCE, not total time: every byte starts it again, a long thinking run is never cut', async () => {
		vi.useFakeTimers();
		let s = /** @type {any} */ (null);
		mockFetch((n, req) => (s = streamed(req.signal)).res);
		const silent = chatOnce({ config: { ...cfg, idleSec: 20 }, messages: [] }).catch((e) => e);
		await vi.advanceTimersByTimeAsync(20500);
		const none = await silent;
		expect(none).toBeInstanceOf(AiIdleTimeout);
		expect(none.started).toBe(false);

		// five minutes of thinking, a byte every 15 s (under the 20 s limit): it runs to its end
		const alive = chatOnce({ config: { ...cfg, idleSec: 20 }, messages: [] });
		await vi.advanceTimersByTimeAsync(10);
		for (let i = 0; i < 20; i++) {
			s.send(i % 2 ? ': keepalive' : delta({ reasoning_content: 'hm' }));
			await vi.advanceTimersByTimeAsync(15000);
		}
		s.send(delta({ content: 'late' }, 'stop'));
		s.end();
		await vi.advanceTimersByTimeAsync(10);
		expect((await alive).content).toBe('late');
	});

	it('a reply that goes silent mid-stream is ended at the limit, says so, and its text is kept', async () => {
		vi.useFakeTimers();
		let s = /** @type {any} */ (null);
		mockFetch((n, req) => (s = streamed(req.signal)).res);
		const messages = [{ role: 'user', content: 'hi' }];
		const p = runChat({ config: { ...cfg, idleSec: 40 }, messages, tools: [], executeTool: async () => ({}) }).catch((e) => e);
		await vi.advanceTimersByTimeAsync(10);
		s.send(delta({ content: 'Half an ans' }));
		await vi.advanceTimersByTimeAsync(39000);
		expect(requests[0].signal.aborted).toBe(false);
		await vi.advanceTimersByTimeAsync(1500);
		const err = await p;
		expect(err).toBeInstanceOf(AiIdleTimeout);
		expect(err.started).toBe(true);
		expect(describeAiError(err)).toMatch(/^The reply went silent for 40 s — .*what arrived is kept/);
		expect(messages.at(-1)).toEqual({ role: 'assistant', content: 'Half an ans' });
	});

	it('30 s of silence: the row is told (quiet, with when it stops); a byte or "Keep waiting" starts the count again', async () => {
		vi.useFakeTimers();
		let s = /** @type {any} */ (null);
		mockFetch((n, req) => (s = streamed(req.signal)).res);
		/** @type {any[]} */
		const seen = [];
		const control = /** @type {any} */ ({});
		const t0 = Date.now();
		const p = runChat({
			config: cfg, // the default limit: 3:00
			messages: [{ role: 'user', content: 'hi' }],
			tools: [],
			executeTool: async () => ({}),
			control,
			onPhase: (w) => seen.push(w)
		});
		await vi.advanceTimersByTimeAsync(10);
		expect(seen.at(-1)).toEqual({ phase: 'sent', idleMs: 180000 });
		await vi.advanceTimersByTimeAsync(29000);
		expect(seen.length).toBe(1);
		await vi.advanceTimersByTimeAsync(1500);
		expect(seen.at(-1)).toMatchObject({ phase: 'quiet', started: false, until: t0 + 180000 });
		expect(waitLine({ ...seen.at(-1), since: t0 }, t0 + 30000)).toBe('No reply yet 0:30 · nothing for 0:30, will stop at 3:00 of silence');

		// Keep waiting: back to the phase it was in, and the three minutes start from the press
		expect(typeof control.keepWaiting).toBe('function');
		control.keepWaiting();
		expect(seen.at(-1)).toEqual({ phase: 'sent', idleMs: 180000 });
		await vi.advanceTimersByTimeAsync(160000); // 3:10 after the send, 2:40 after the press: still running
		expect(requests[0].signal.aborted).toBe(false);
		expect(seen.at(-1).phase).toBe('quiet');

		// a byte ends the notice; thirty more silent seconds bring it back, now as "gone quiet"
		s.send(delta({ reasoning_content: 'hm' }));
		await vi.advanceTimersByTimeAsync(10);
		expect(seen.at(-1).phase).toBe('thinking');
		await vi.advanceTimersByTimeAsync(31000);
		expect(seen.at(-1)).toMatchObject({ phase: 'quiet', started: true });
		expect(waitLine({ ...seen.at(-1), since: t0 }, Date.now())).toMatch(/^Gone quiet 3:\d\d · nothing more for 0:3\d, will stop at 3:00 of silence$/);
		s.send(delta({ content: 'ok' }, 'stop'));
		s.end();
		await vi.advanceTimersByTimeAsync(10);
		expect((await p).content).toBe('ok');
		expect(control.keepWaiting).toBe(null);
	});

	it('a limit of 30 s or less has no notice before it; 0 = for ever still gets the notice, with no stop named', async () => {
		vi.useFakeTimers();
		mockFetch(() => new Promise(() => {}));
		/** @type {any[]} */
		const seen = [];
		const short = chatOnce({ config: { ...cfg, idleSec: 30 }, messages: [], onPhase: (p, m) => seen.push({ phase: p, ...m }) }).catch((e) => e);
		await vi.advanceTimersByTimeAsync(31000);
		expect(await short).toBeInstanceOf(AiIdleTimeout);
		expect(seen.map((w) => w.phase)).toEqual(['sent']);

		const ac = new AbortController();
		const forever = chatOnce({ config: { ...cfg, idleSec: 0 }, messages: [], signal: ac.signal, onPhase: (p, m) => seen.push({ phase: p, ...m }) }).catch((e) => e);
		await vi.advanceTimersByTimeAsync(1000000);
		expect(seen.at(-1)).toMatchObject({ phase: 'quiet', until: undefined });
		expect(waitLine({ ...seen.at(-1), since: seen.at(-1).idleSince }, seen.at(-1).idleSince + 45000)).toBe('No reply yet 0:45 · nothing for 0:45');
		ac.abort();
		expect((await forever).name).toBe('AbortError');
	});

	it('a large request says so in the row (characters / 4, from 50k tokens); a small one does not', async () => {
		mockFetch(() => whole([delta({ content: 'ok' }, 'stop')]));
		/** @type {any[]} */
		const seen = [];
		await chatOnce({ config: cfg, messages: [{ role: 'user', content: 'x'.repeat(320000) }], onPhase: (p, m) => seen.push({ phase: p, ...m }) });
		expect(seen[0]).toMatchObject({ phase: 'sent', idleMs: 180000 });
		expect(seen[0].tokens).toBeGreaterThan(80000);
		expect(waitLine({ ...seen[0], since: 0 }, 5000)).toBe(
			'Waiting 0:05 · request sent, waiting for the first reply · large request ~80k tokens, thinking models may take a minute or more · will stop if nothing arrives for 3:00'
		);
		seen.length = 0;
		await chatOnce({ config: { ...cfg, idleSec: 0 }, messages: [{ role: 'user', content: 'hi' }], onPhase: (p, m) => seen.push({ phase: p, ...m }) });
		expect(seen[0]).toEqual({ phase: 'sent', idleMs: 0 });
		expect(waitLine({ ...seen[0], since: 0 }, 5000)).toBe('Waiting 0:05 · request sent, waiting for the first reply');
	});

	it('Details: the host and status code ride the stats; the raw answer is there with keys removed', async () => {
		mockFetch(() => whole([{ id: 'cmpl-1', model: 'mock-1-0520', ...delta({ content: 'ok' }, 'stop') }, { choices: [], usage: { prompt_tokens: 7, completion_tokens: 2 } }]));
		const ok = newStats(cfg);
		await runChat({ config: cfg, messages: [{ role: 'user', content: 'hi' }], tools: [], executeTool: async () => ({}), stats: ok });
		expect(ok).toMatchObject({ host: 'mock.example', status: 200 });
		expect(JSON.parse(ok.raw)).toEqual({ id: 'cmpl-1', model: 'mock-1-0520', finish_reason: 'stop', usage: { prompt_tokens: 7, completion_tokens: 2 } });
		expect(statsLine({ ...ok, totalMs: 1200 })).toMatch(/ · mock\.example \(200\)$/);

		mockFetch(() => new Response(JSON.stringify({ error: { message: 'Incorrect API key provided: sk-abcdefgh12345678', code: 'invalid_api_key' } }), { status: 401 }));
		const bad = newStats(cfg);
		const err = await runChat({ config: cfg, messages: [{ role: 'user', content: 'hi' }], tools: [], executeTool: async () => ({}), stats: bad }).catch((e) => e);
		expect(err).toBeInstanceOf(AiHttpError);
		expect(bad.status).toBe(401);
		expect(bad.raw).toMatch(/invalid_api_key/);
		expect(bad.raw).not.toMatch(/sk-abcdefgh/);

		// no response at all: no status, no raw
		mockFetch(() => Promise.reject(new TypeError('Failed to fetch')));
		const none = newStats(cfg);
		await runChat({ config: cfg, messages: [{ role: 'user', content: 'hi' }], tools: [], executeTool: async () => ({}), stats: none }).catch((e) => e);
		expect(none.status).toBe(null);
		expect(none.raw).toBeUndefined();
		expect(statsLine({ ...none, totalMs: 300 })).toMatch(/ · mock\.example$/);
	});

	it('a STREAMED request answered with an error status: the error leaves at once, with its body, never "thinking" for ever', async () => {
		const body = '[{"error":{"code":404,"message":"models/gemini-decision-1 is not found for API version v1main, or is not supported for generateContent.","status":"NOT_FOUND"}}]';
		mockFetch(() => new Response(body, { status: 404, headers: { 'content-type': 'text/event-stream' } }));
		/** @type {any[]} */
		const seen = [];
		const stats = newStats(cfg);
		const gem = { ...cfg, label: 'Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-decision-1' };
		const err = await runChat({ config: gem, messages: [{ role: 'user', content: 'hi' }], tools: [], executeTool: async () => ({}), stats, onPhase: (w) => seen.push(w.phase) }).catch((e) => e);
		expect(err).toBeInstanceOf(AiHttpError);
		expect(err.status).toBe(404);
		expect(requests[0].body.stream).toBe(true);
		expect(seen).toEqual(['sent']);
		expect(stats.status).toBe(404);
		expect(describeAiError(err, gem)).toBe('Model gemini-decision-1 is no longer available on Gemini — pick another from the model list.');
	});

	it('an error status whose body never ends (an open event stream): the status is the error after 3 s, not a hang', async () => {
		vi.useFakeTimers();
		mockFetch(() => new Response(new ReadableStream({ start() {} }), { status: 404 }));
		const p = chatOnce({ config: cfg, messages: [] }).catch((e) => e);
		await vi.advanceTimersByTimeAsync(3100);
		const err = await p;
		expect(err).toBeInstanceOf(AiHttpError);
		expect(err.status).toBe(404);
		expect(describeAiError(err, cfg)).toMatch(/Endpoint not found/);
	});

	it('an error INSIDE a 200 stream (an error line, mid-reply or first): it ends the reply as that error, the text so far is kept', async () => {
		const midErr = { error: { code: 503, message: 'The model is overloaded. Please try again later.', status: 'UNAVAILABLE' } };
		mockFetch(() => new Response(sse(delta({ content: 'Half ' })) + 'event: error\n' + sse(midErr), { status: 200 }));
		const messages = [{ role: 'user', content: 'hi' }];
		const stats = newStats(cfg);
		const err = await runChat({ config: cfg, messages, tools: [], executeTool: async () => ({}), stats }).catch((e) => e);
		expect(err).toBeInstanceOf(AiHttpError);
		expect(err).toMatchObject({ status: 503, inStream: true });
		expect(describeAiError(err, cfg)).toBe('Mock is busy (503) — try again in a moment, or switch model.');
		expect(messages.at(-1)).toEqual({ role: 'assistant', content: 'Half ' });
		expect(stats.status).toBe(503);
		expect(stats.raw).toMatch(/overloaded/);

		// first line of the stream, OpenAI / Groq shape with a word for a code: a plain 500 with the provider's words kept
		mockFetch(() => new Response(sse({ error: { message: 'Internal failure', type: 'server_error', code: 'internal_error' } }), { status: 200 }));
		const first = await chatOnce({ config: cfg, messages: [] }).catch((e) => e);
		expect(first).toMatchObject({ status: 500, inStream: true });
		expect(first.body).toMatch(/Internal failure/);
		// Anthropic's shape through a compat layer
		mockFetch(() => new Response(sse({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }), { status: 200 }));
		expect(await chatOnce({ config: cfg, messages: [] }).catch((e) => e)).toMatchObject({ status: 503 });
	});

	it('429: waits Retry-After, says so, asks again; the third 429 is the error', async () => {
		vi.useFakeTimers();
		mockFetch((n) =>
			n === 1
				? new Response('slow down', { status: 429, headers: { 'retry-after': '4' } })
				: whole([delta({ content: 'done' }, 'stop')])
		);
		const waits = [];
		const stats = newStats(cfg);
		const p = runChat({
			config: cfg,
			messages: [{ role: 'user', content: 'hi' }],
			tools: [],
			executeTool: async () => ({}),
			stats,
			onPhase: (w) => waits.push(w)
		});
		await vi.advanceTimersByTimeAsync(3900);
		expect(requests.length).toBe(1);
		expect(waits.at(-1)).toMatchObject({ phase: 'retry', status: 429 });
		expect(waits.at(-1).until - Date.now()).toBeGreaterThan(0);
		await vi.advanceTimersByTimeAsync(200);
		expect((await p).content).toBe('done');
		expect(stats).toMatchObject({ retries: 1, requests: 2 });

		mockFetch(() => new Response('quota', { status: 429 }));
		const always = runChat({
			config: cfg,
			messages: [{ role: 'user', content: 'hi' }],
			tools: [],
			executeTool: async () => ({})
		}).catch((e) => e);
		await vi.advanceTimersByTimeAsync(9000);
		const err = await always;
		expect(err).toBeInstanceOf(AiHttpError);
		expect(err.status).toBe(429);
		expect(requests.length).toBe(3);
		// the FINAL 429 names the wait and the tries, not a bare "Rate limited"
		expect(err.retried).toBe(2);
		expect(describeAiError(Object.assign(err, { retryAfter: '4' }), cfg)).toBe(
			'Rate limited (429). Mock asks to wait 4 s. Tried again 2 times and it is still limited. Wait a little and send again, or switch model.'
		);
	});

	it('Stop during the 429 wait ends it at once', async () => {
		vi.useFakeTimers();
		mockFetch(() => new Response('slow down', { status: 429, headers: { 'retry-after': '25' } }));
		const ac = new AbortController();
		const p = runChat({
			config: cfg,
			messages: [{ role: 'user', content: 'hi' }],
			tools: [],
			executeTool: async () => ({}),
			signal: ac.signal
		}).catch((e) => e);
		await vi.advanceTimersByTimeAsync(1000);
		ac.abort();
		await vi.advanceTimersByTimeAsync(1);
		expect((await p).name).toBe('AbortError');
		expect(requests.length).toBe(1);
	});

	it('Stop mid-stream keeps the text that arrived: in the bubble (onDelta) and in the transcript', async () => {
		let s = /** @type {any} */ (null);
		mockFetch((n, req) => (s = streamed(req.signal)).res);
		const ac = new AbortController();
		const messages = [{ role: 'user', content: 'tell me' }];
		let shown = '';
		const stats = newStats(cfg);
		const p = runChat({
			config: cfg,
			messages,
			tools: [],
			executeTool: async () => ({}),
			onDelta: (t) => (shown += t),
			signal: ac.signal,
			stats
		}).catch((e) => e);
		await tick();
		s.send(delta({ content: 'Half an ans' }));
		await tick();
		await tick();
		ac.abort();
		const err = await p;
		expect(err.name).toBe('AbortError');
		expect(err).not.toBeInstanceOf(AiIdleTimeout);
		expect(shown).toBe('Half an ans');
		expect(messages.at(-1)).toEqual({ role: 'assistant', content: 'Half an ans' });
		expect(stats.firstMs).not.toBeNull();
	});

	it('Stop during a tool call: the call finishes, its result stays in the transcript, no further request', async () => {
		const call = { index: 0, id: 'c1', function: { name: 'list_scene', arguments: '{}' } };
		mockFetch(() => whole([delta({ tool_calls: [call] }, 'tool_calls')]));
		const ac = new AbortController();
		const messages = [{ role: 'user', content: 'look' }];
		const stats = newStats(cfg);
		const phases = [];
		const tools = [{ type: 'function', function: { name: 'list_scene' } }];
		const err = await runChat({
			config: cfg,
			messages,
			tools,
			stats,
			signal: ac.signal,
			onPhase: (w) => phases.push(w.phase + (w.detail ? ':' + w.detail : '')),
			executeTool: async () => {
				ac.abort();
				return { count: 3 };
			}
		}).catch((e) => e);
		expect(err.name).toBe('AbortError');
		expect(requests.length).toBe(1);
		expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool']);
		expect(messages.at(-1).content).toBe('{"count":3}');
		expect(stats).toMatchObject({ toolCalls: 1, requests: 1 });
		expect(phases).toEqual(['sent', 'streaming', 'tool:list_scene']);
	});

	it('an unstreamed provider: usage from the JSON, three times the wait', async () => {
		vi.useFakeTimers();
		mockFetch(() => new Promise(() => {}));
		const p = chatOnce({ config: { ...cfg, idleSec: 10 }, messages: [], stream: false }).catch(
			(e) => e
		);
		await vi.advanceTimersByTimeAsync(29000);
		expect(requests[0].signal.aborted).toBe(false);
		await vi.advanceTimersByTimeAsync(1500);
		expect(await p).toBeInstanceOf(AiIdleTimeout);
		vi.useRealTimers();
		mockFetch(
			() =>
				new Response(
					JSON.stringify({
						choices: [{ message: { content: 'plain' }, finish_reason: 'stop' }],
						usage: { prompt_tokens: 5, completion_tokens: 1 }
					}),
					{ status: 200 }
				)
		);
		const stats = newStats(cfg);
		const out = await chatOnce({ config: cfg, messages: [], stream: false, stats });
		expect(out.content).toBe('plain');
		expect(stats).toMatchObject({ inTokens: 5, outTokens: 1 });
		expect('stream_options' in requests[0].body).toBe(false);
	});
});

describe('197 settings: the provider fields and the two preference rows', () => {
	it('a provider keeps thinking / budget / first-reply wait only when set, clamped; clearing removes them', async () => {
		const { addAiProvider, updateAiProvider, aiProviders, removeAiProvider } =
			await import('../../src/lib/ai/providers.js');
		const { get } = await import('svelte/store');
		const id = addAiProvider({
			preset: 'custom',
			label: 'T',
			baseUrl: 'https://mock.example/v1',
			model: 'm',
			apiKey: 'k',
			thinking: 'high',
			thinkingBudget: 99999999,
			idleSec: 2
		});
		const row = () => get(aiProviders).find((p) => p.id === id);
		expect(row()).toMatchObject({ thinking: 'high', thinkingBudget: 32768, idleSec: 5 });
		updateAiProvider(id, {
			thinking: /** @type {any} */ ('default'),
			thinkingBudget: undefined,
			idleSec: undefined
		});
		expect(['thinking', 'thinkingBudget', 'idleSec'].filter((k) => k in row())).toEqual([]);
		updateAiProvider(id, { idleSec: 0, thinking: /** @type {any} */ ('nonsense') });
		expect(row().idleSec).toBe(0);
		expect('thinking' in row()).toBe(false);
		removeAiProvider(id);
	});
	it('thinking_effort changes ONE field of the active provider; reply_details is the switch', async () => {
		const { addAiProvider, setAiActiveProvider, aiProviders, removeAiProvider } =
			await import('../../src/lib/ai/providers.js');
		const { PREF_BINDINGS } = await import('../../src/lib/ai/prefsTool.js');
		const { findPref, prefValue } = await import('../../src/lib/ai/prefsCore.js');
		const { replyStats } = await import('../../src/lib/ai/aiState.js');
		const { get } = await import('svelte/store');
		const other = addAiProvider({
			preset: 'custom',
			label: 'Other',
			baseUrl: 'https://other.example/v1',
			model: 'o',
			apiKey: 'k2'
		});
		const id = addAiProvider({
			preset: 'custom',
			label: 'Mine',
			baseUrl: 'https://mock.example/v1',
			model: 'm',
			apiKey: 'SECRET'
		});
		setAiActiveProvider(id);
		const before = { ...get(aiProviders).find((p) => p.id === id) };
		expect(PREF_BINDINGS.thinking_effort.read()).toBe('default');
		PREF_BINDINGS.thinking_effort.write('low');
		expect(PREF_BINDINGS.thinking_effort.read()).toBe('low');
		expect(get(aiProviders).find((p) => p.id === id)).toEqual({ ...before, thinking: 'low' });
		expect('thinking' in get(aiProviders).find((p) => p.id === other)).toBe(false);
		PREF_BINDINGS.thinking_effort.write('default');
		expect(get(aiProviders).find((p) => p.id === id)).toEqual(before);
		const row = findPref('thinking_effort');
		expect(row.effect).toMatch(/spends more tokens on their own key/);
		for (const bad of ['max', 'xhigh', 5, true, null, { budget: 1 }])
			expect(prefValue(row, bad).ok, String(bad)).toBe(false);
		for (const name of [
			'thinking_budget',
			'first_reply_wait',
			'model',
			'provider',
			'api_key',
			'base_url'
		])
			expect(findPref(name), name).toBeFalsy();

		PREF_BINDINGS.reply_details.write(true);
		expect(get(replyStats)).toBe(true);
		PREF_BINDINGS.reply_details.write(false);
		expect(PREF_BINDINGS.reply_details.read()).toBe(false);
		removeAiProvider(id);
		removeAiProvider(other);
	}, 30000); // cold imports of the whole AI stack: past 5 s on a loaded runner
});
