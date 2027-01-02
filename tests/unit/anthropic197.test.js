// @ts-nocheck (a fake provider: loose fetch and stream shapes)
// 197-anthropic-provider — the Anthropic (Claude) provider against a FAKE Messages endpoint: no key, no network.
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
	anthropicBody,
	anthropicMessages,
	anthropicThinking,
	anthropicTools,
	anthropicHeaders,
	anthropicStream,
	isAnthropic,
	maxTokensLimit,
	ANTHROPIC_VERSION
} from '../../src/lib/ai/anthropicWire.js';
import {
	runChat,
	listModels,
	testConnection,
	describeAiError,
	AiHttpError
} from '../../src/lib/ai/client.js';
import { newStats, waitLine } from '../../src/lib/ai/chatWaitCore.js';
import { presetFor, chatEndpointFor, PROVIDER_PRESETS } from '../../src/lib/ai/providers.js';

const KEY = 'sk-ant-test-0000';
const cfg = {
	id: 'a1',
	preset: 'anthropic',
	label: 'Anthropic (Claude)',
	baseUrl: 'https://api.anthropic.com/v1',
	apiKey: KEY,
	model: 'claude-haiku-5-5'
};
const TOOLS = [
	{
		type: 'function',
		function: {
			name: 'create_objects',
			description: 'Add objects',
			parameters: { type: 'object', properties: { kind: { type: 'string' } }, required: ['kind'] }
		}
	}
];

/** events -> the bytes of an SSE answer, cut at awkward places so a line spans two chunks */
function sse(events, status = 200, headers = {}) {
	const text = events
		.map((e) => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n')
		.join('');
	const bytes = new TextEncoder().encode(text);
	const cut = Math.floor(bytes.length / 3) + 1;
	const body = new ReadableStream({
		start(c) {
			for (let i = 0; i < bytes.length; i += cut) c.enqueue(bytes.slice(i, i + cut));
			c.close();
		}
	});
	return new Response(body, {
		status,
		headers: { 'content-type': 'text/event-stream', ...headers }
	});
}
const errorBody = (type, message, extra = {}) =>
	JSON.stringify({ type: 'error', error: { type, message, ...extra }, request_id: 'req_011' });
const start = (model = 'claude-haiku-5-5') => ({
	type: 'message_start',
	message: {
		id: 'msg_01',
		type: 'message',
		role: 'assistant',
		model,
		content: [],
		stop_reason: null,
		usage: { input_tokens: 25, cache_read_input_tokens: 100, output_tokens: 1 }
	}
});
const end = (stop, out = 15) => [
	{
		type: 'message_delta',
		delta: { stop_reason: stop, stop_sequence: null },
		usage: { output_tokens: out }
	},
	{ type: 'message_stop' }
];
const textTurn = (text) => [
	start(),
	{ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
	{ type: 'ping' },
	{ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(0, 3) } },
	{ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(3) } },
	{ type: 'content_block_stop', index: 0 },
	...end('end_turn')
];
const toolTurn = [
	start(),
	{
		type: 'content_block_start',
		index: 0,
		content_block: { type: 'thinking', thinking: '', signature: '' }
	},
	{
		type: 'content_block_delta',
		index: 0,
		delta: { type: 'thinking_delta', thinking: 'A cube, ' }
	},
	{
		type: 'content_block_delta',
		index: 0,
		delta: { type: 'thinking_delta', thinking: 'one call.' }
	},
	{ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG==' } },
	{ type: 'content_block_stop', index: 0 },
	{ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
	{ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Adding it.' } },
	{ type: 'content_block_stop', index: 1 },
	{
		type: 'content_block_start',
		index: 2,
		content_block: { type: 'tool_use', id: 'toolu_01', name: 'create_objects', input: {} }
	},
	{ type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '' } },
	{
		type: 'content_block_delta',
		index: 2,
		delta: { type: 'input_json_delta', partial_json: '{"kind": "cu' }
	},
	{
		type: 'content_block_delta',
		index: 2,
		delta: { type: 'input_json_delta', partial_json: 'be"}' }
	},
	{ type: 'content_block_stop', index: 2 },
	...end('tool_use', 40)
];

/** @type {{url: string, init: any, body: any}[]} */
let calls = [];
function fake(...answers) {
	calls = [];
	vi.stubGlobal('fetch', async (url, init = {}) => {
		calls.push({ url: String(url), init, body: init.body ? JSON.parse(init.body) : null });
		const a = answers[Math.min(calls.length - 1, answers.length - 1)];
		return typeof a === 'function' ? a(url, init) : a;
	});
}
afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});
const run = (over = {}) => {
	const seen = { text: '', thinking: '', phases: [], tools: [] };
	const messages = over.messages ?? [
		{ role: 'system', content: 'You build scenes.' },
		{ role: 'user', content: 'Add a cube' }
	];
	const p = runChat({
		config: cfg,
		messages,
		tools: TOOLS,
		executeTool: async (name, args) => (seen.tools.push({ name, args }), { ok: true, created: 1 }),
		onDelta: (t) => (seen.text += t),
		onReasoning: (t) => (seen.thinking += t),
		onPhase: (p) => seen.phases.push(p.phase),
		...over
	});
	return { p, seen, messages };
};

describe('197 anthropic: the preset', () => {
	it('is listed before Custom, with the API address and the newest models', () => {
		const p = presetFor('anthropic');
		expect(p.label).toBe('Anthropic (Claude)');
		expect(p.baseUrl).toBe('https://api.anthropic.com/v1');
		expect(p.defaultModel).toBe('claude-opus-5-5');
		expect(p.models).toEqual([
			'claude-opus-5-5',
			'claude-sonnet-5-5',
			'claude-haiku-5-5',
			'claude-fable-5-2'
		]);
		expect(PROVIDER_PRESETS.at(-1).preset).toBe('custom');
		expect(presetFor('nope').preset).toBe('custom');
	});
	it('"Will call" names the Messages endpoint', () => {
		expect(chatEndpointFor('https://api.anthropic.com/v1')).toContain(
			'api.anthropic.com/v1/messages'
		);
		expect(chatEndpointFor('api.anthropic.com')).toContain('api.anthropic.com/v1/messages');
		expect(chatEndpointFor('https://api.x.ai/v1')).toContain('/chat/completions');
	});
	it('a custom provider on the Anthropic host is the same provider', () => {
		expect(isAnthropic({ preset: 'custom', baseUrl: 'https://api.anthropic.com/v1' })).toBe(true);
		expect(isAnthropic({ preset: 'custom', baseUrl: 'https://notanthropic.com/v1' })).toBe(false);
		expect(isAnthropic({ preset: 'grok', baseUrl: 'https://api.x.ai/v1' })).toBe(false);
	});
});

describe('197 anthropic: the request', () => {
	it('headers: key, version, browser access; no bearer', () => {
		const h = anthropicHeaders(cfg);
		expect(h).toEqual({
			'content-type': 'application/json',
			'anthropic-version': ANTHROPIC_VERSION,
			'anthropic-dangerous-direct-browser-access': 'true',
			'x-api-key': KEY
		});
		expect(ANTHROPIC_VERSION).toBe('2026-10-21');
	});
	it('tools map to name / description / input_schema', () => {
		expect(anthropicTools(TOOLS)).toEqual([
			{
				name: 'create_objects',
				description: 'Add objects',
				input_schema: TOOLS[0].function.parameters
			}
		]);
	});
	it('the transcript: system on top, tool calls as tool_use, their answers in ONE user message', () => {
		const t = [
			{ role: 'system', content: 'S' },
			{
				role: 'user',
				content: [
					{ type: 'text', text: 'see', tpName: 'a.png' },
					{ type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }
				]
			},
			{
				role: 'assistant',
				content: 'ok',
				tool_calls: [
					{ id: 't1', type: 'function', function: { name: 'a', arguments: '{"x":1}' } },
					{ id: 't2', type: 'function', function: { name: 'b', arguments: '' } }
				]
			},
			{ role: 'tool', tool_call_id: 't1', content: '{"ok":true}' },
			{ role: 'tool', tool_call_id: 't2', content: '{"error":"no such object"}' },
			{ role: 'assistant', content: 'done' },
			{ role: 'user', content: 'thanks' }
		];
		const w = anthropicMessages(t);
		expect(w.system).toBe('S');
		expect(w.messages).toEqual([
			{
				role: 'user',
				content: [
					{ type: 'text', text: 'see' },
					{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }
				]
			},
			{
				role: 'assistant',
				content: [
					{ type: 'text', text: 'ok' },
					{ type: 'tool_use', id: 't1', name: 'a', input: { x: 1 } },
					{ type: 'tool_use', id: 't2', name: 'b', input: {} }
				]
			},
			{
				role: 'user',
				content: [
					{ type: 'tool_result', tool_use_id: 't1', content: '{"ok":true}' },
					{
						type: 'tool_result',
						tool_use_id: 't2',
						content: '{"error":"no such object"}',
						is_error: true
					}
				]
			},
			{ role: 'assistant', content: [{ type: 'text', text: 'done' }] },
			{ role: 'user', content: [{ type: 'text', text: 'thanks' }] }
		]);
	});
	it('a call that was stopped before its answer gets a failed answer', () => {
		const w = anthropicMessages([
			{ role: 'user', content: 'go' },
			{
				role: 'assistant',
				content: null,
				tool_calls: [{ id: 't1', type: 'function', function: { name: 'a', arguments: '{}' } }]
			},
			{ role: 'user', content: 'never mind' }
		]);
		expect(w.messages[2]).toEqual({
			role: 'user',
			content: [
				{
					type: 'tool_result',
					tool_use_id: 't1',
					content: 'No result: the call was stopped.',
					is_error: true
				}
			]
		});
		expect(w.messages[3].content[0].text).toBe('never mind');
	});
	it('thinking blocks go back whole, in the running exchange and in older turns (the cached bytes stay the same)', () => {
		const blocks = [
			{ type: 'thinking', thinking: 'hm', signature: 'S' },
			{ type: 'tool_use', id: 't1', name: 'a', input: {} }
		];
		const turn = {
			role: 'assistant',
			content: null,
			tool_calls: [
				{
					id: 't1',
					type: 'function',
					function: { name: 'a', arguments: '{}' },
					extra_content: { anthropic: { content: blocks } }
				}
			]
		};
		const result = { role: 'tool', tool_call_id: 't1', content: '{}' };
		const running = anthropicMessages([{ role: 'user', content: 'go' }, turn, result]);
		expect(running.messages[1].content).toEqual(blocks);
		const older = anthropicMessages([
			{ role: 'user', content: 'go' },
			turn,
			result,
			{ role: 'assistant', content: 'done' },
			{ role: 'user', content: 'more' }
		]);
		expect(older.messages[1].content).toEqual(blocks);
		expect(
			anthropicMessages([{ role: 'user', content: 'go' }, turn, result], { stripThinking: true })
				.messages[1].content
		).toEqual([blocks[1]]);
	});
	it('the body: max_tokens always, never temperature or a forced tool choice', () => {
		const b = anthropicBody({
			config: { ...cfg, temperature: 0.2 },
			messages: [{ role: 'user', content: 'hi' }],
			tools: TOOLS
		});
		expect(b.max_tokens).toBe(64000);
		expect(b.stream).toBe(true);
		expect('temperature' in b || 'tool_choice' in b || 'top_p' in b).toBe(false);
		expect(
			anthropicBody({ config: cfg, messages: [{ role: 'user', content: 'hi' }], stream: false })
				.max_tokens
		).toBe(16000);
	});
	it('the thinking setting, per model', () => {
		const t = (model, thinking, extra = {}) =>
			anthropicThinking({ model, thinking, ...extra }, 64000);
		const shown = { type: 'adaptive', display: 'summarized' };
		expect(t('claude-opus-5-5', 'default')).toEqual({ thinking: shown });
		expect(t('claude-opus-4-8', 'default')).toEqual({});
		expect(t('claude-haiku-5-5', 'high')).toEqual({
			thinking: shown,
			output_config: { effort: 'high' }
		});
		// thinking cannot be switched off on these: the lowest effort is as close as it gets
		expect(t('claude-opus-5-5', 'off')).toEqual({
			thinking: shown,
			output_config: { effort: 'low' }
		});
		expect(t('claude-fable-5-2', 'off')).toEqual({
			thinking: shown,
			output_config: { effort: 'low' }
		});
		expect(t('claude-sonnet-5-5', 'off')).toEqual({ thinking: { type: 'between_tools' } });
		expect(t('claude-haiku-5-5', 'off')).toEqual({ thinking: { type: 'disabled' } });
		// before adaptive thinking: a token budget, under max_tokens
		expect(t('claude-haiku-4-5', 'medium')).toEqual({
			thinking: { type: 'enabled', budget_tokens: 8192 }
		});
		expect(t('claude-haiku-4-5-20251001', 'low', { thinkingBudget: 4000 })).toEqual({
			thinking: { type: 'enabled', budget_tokens: 4000 }
		});
		expect(t('claude-haiku-4-5', 'off')).toEqual({});
		expect(
			anthropicThinking({ model: 'claude-haiku-4-5', thinking: 'high' }, 8000).thinking
				.budget_tokens
		).toBe(6976);
	});
	it('reads the smaller output cap out of a refusal', () => {
		expect(
			maxTokensLimit(
				'max_tokens: 64000 > 32000, which is the maximum allowed number of output tokens for claude-x'
			)
		).toBe(32000);
		expect(maxTokensLimit('prompt is too long')).toBe(null);
	});
});

describe('197 anthropic: the stream', () => {
	it('text, thinking, signature and tool input deltas; ping and unknown events are skipped', () => {
		const s = anthropicStream();
		const got = [...toolTurn, { type: 'something_new' }].map((e) => s.event(e)).filter(Boolean);
		expect(got).toEqual([
			{ thinking: 'A cube, ' },
			{ thinking: 'one call.' },
			{ text: 'Adding it.' },
			{ tool: true }
		]);
		const turn = s.turn();
		expect(turn.content).toBe('Adding it.');
		expect(turn.finishReason).toBe('tool_calls');
		expect(turn.toolCalls.map(({ extra: _e, ...c }) => c)).toEqual([
			{ id: 'toolu_01', name: 'create_objects', arguments: '{"kind":"cube"}' }
		]);
		expect(turn.toolCalls[0].extra.anthropic.content).toEqual([
			{ type: 'thinking', thinking: 'A cube, one call.', signature: 'SIG==' },
			{ type: 'text', text: 'Adding it.' },
			{ type: 'tool_use', id: 'toolu_01', name: 'create_objects', input: { kind: 'cube' } }
		]);
		// cached tokens count as input; output_tokens is a running total
		expect(s.usage()).toEqual({
			prompt_tokens: 125,
			completion_tokens: 40,
			prompt_tokens_details: { cached_tokens: 100, cache_write_tokens: 0 }
		});
	});
	it('a turn cut at the token limit runs no half-written call', () => {
		const s = anthropicStream();
		[
			start(),
			{
				type: 'content_block_start',
				index: 0,
				content_block: { type: 'tool_use', id: 't', name: 'a', input: {} }
			},
			{
				type: 'content_block_delta',
				index: 0,
				delta: { type: 'input_json_delta', partial_json: '{"kind": "cu' }
			},
			...end('max_tokens')
		].forEach((e) => s.event(e));
		expect(s.turn()).toMatchObject({ toolCalls: [], finishReason: 'length' });
	});
	it('a refusal runs nothing and says so', () => {
		const s = anthropicStream();
		[
			start(),
			{
				type: 'content_block_start',
				index: 0,
				content_block: { type: 'tool_use', id: 't', name: 'a', input: {} }
			},
			{ type: 'content_block_stop', index: 0 },
			{
				type: 'message_delta',
				delta: { stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'cyber' } },
				usage: { output_tokens: 3 }
			}
		].forEach((e) => s.event(e));
		expect(s.turn()).toMatchObject({
			toolCalls: [],
			finishReason: 'refusal',
			content: 'Claude declined this request (cyber).'
		});
	});
});

describe('197 anthropic: the chat against a fake endpoint', () => {
	it('streams text: one POST to /messages with the three headers, the reply and its usage', async () => {
		fake(() => sse(textTurn('Hello there')));
		const stats = newStats();
		const { p, seen } = run({ stats, tools: [] });
		const out = await p;
		expect(seen.text).toBe('Hello there');
		expect(out.content ?? out).toBeTruthy();
		expect(calls).toHaveLength(1);
		expect(calls[0].url).toBe('https://api.anthropic.com/v1/messages');
		expect(calls[0].init.method).toBe('POST');
		expect(calls[0].init.headers['x-api-key']).toBe(KEY);
		expect(calls[0].init.headers['anthropic-version']).toBe('2026-10-21');
		expect(calls[0].init.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
		expect(calls[0].init.headers.Authorization).toBeUndefined();
		expect(calls[0].body).toMatchObject({
			model: 'claude-haiku-5-5',
			stream: true,
			max_tokens: 64000,
			// 2.0 prompt-cache: the instructions end in a cache mark, and so does the newest message
			system: [{ type: 'text', text: 'You build scenes.', cache_control: { type: 'ephemeral' } }],
			messages: [
				{ role: 'user', content: [{ type: 'text', text: 'Add a cube', cache_control: { type: 'ephemeral' } }] }
			]
		});
		expect(calls[0].body.tools).toBeUndefined();
		expect(stats).toMatchObject({ status: 200, inTokens: 125, outTokens: 15, cachedTokens: 100, finish: 'stop' });
		expect(seen.phases).toContain('streaming');
		// the key is in no Details text
		expect(JSON.stringify(stats)).not.toContain(KEY);
	});
	it('thinking events reach the thinking view, then a tool call round trip, then the answer', async () => {
		fake(
			() => sse(toolTurn),
			() => sse(textTurn('The cube is in.'))
		);
		const { p, seen, messages } = run();
		await p;
		expect(seen.thinking).toBe('A cube, one call.');
		expect(seen.phases.indexOf('thinking')).toBeGreaterThan(-1);
		expect(seen.tools).toEqual([{ name: 'create_objects', args: { kind: 'cube' } }]);
		expect(seen.text).toBe('Adding it.The cube is in.');
		expect(calls).toHaveLength(2);
		expect(calls[0].body.tools[0]).toMatchObject({
			name: 'create_objects',
			input_schema: { type: 'object' }
		});
		// the second request: the model's own turn exactly as written (thinking + signature), then the result
		expect(calls[1].body.messages.slice(1)).toEqual([
			{
				role: 'assistant',
				content: [
					{ type: 'thinking', thinking: 'A cube, one call.', signature: 'SIG==' },
					{ type: 'text', text: 'Adding it.' },
					{ type: 'tool_use', id: 'toolu_01', name: 'create_objects', input: { kind: 'cube' } }
				]
			},
			{
				role: 'user',
				content: [
					{
						type: 'tool_result',
						tool_use_id: 'toolu_01',
						content: JSON.stringify({ ok: true, created: 1 }),
						cache_control: { type: 'ephemeral' }
					}
				]
			}
		]);
		// the transcript itself keeps the app's one shape
		expect(messages[2]).toMatchObject({
			role: 'assistant',
			tool_calls: [
				{
					id: 'toolu_01',
					type: 'function',
					function: { name: 'create_objects', arguments: '{"kind":"cube"}' }
				}
			]
		});
		expect(messages[3]).toMatchObject({ role: 'tool', tool_call_id: 'toolu_01' });
	});
	it('unstreamed: the same turn out of one JSON message', async () => {
		fake(
			() =>
				Response.json({
					id: 'msg_1',
					model: 'claude-haiku-5-5',
					role: 'assistant',
					stop_reason: 'tool_use',
					content: [
						{ type: 'thinking', thinking: 'hm', signature: 'S' },
						{ type: 'tool_use', id: 'toolu_9', name: 'create_objects', input: { kind: 'ball' } }
					],
					usage: { input_tokens: 5, output_tokens: 7 }
				}),
			() =>
				Response.json({
					id: 'msg_2',
					model: 'claude-haiku-5-5',
					role: 'assistant',
					stop_reason: 'end_turn',
					content: [{ type: 'text', text: 'Done.' }],
					usage: { input_tokens: 9, output_tokens: 2 }
				})
		);
		const { p, seen } = run({ config: { ...cfg, stream: false } });
		await p;
		expect(calls[0].body.stream).toBeUndefined();
		expect(calls[0].body.max_tokens).toBe(16000);
		expect(seen.tools).toEqual([{ name: 'create_objects', args: { kind: 'ball' } }]);
		expect(seen.thinking).toBe('hm');
		expect(seen.text).toBe('Done.');
	});
	it('a smaller output cap is learned from the 400 and the request is sent again', async () => {
		fake(
			() =>
				new Response(
					errorBody(
						'invalid_request_error',
						'max_tokens: 64000 > 8192, which is the maximum allowed number of output tokens for claude-old'
					),
					{ status: 400 }
				),
			() => sse(textTurn('ok then'))
		);
		const { p, seen } = run({ config: { ...cfg, model: 'claude-old' } });
		await p;
		expect(calls.map((c) => c.body.max_tokens)).toEqual([64000, 8192]);
		expect(seen.text).toBe('ok then');
	});
	it('thinking from another conversation is refused once, then sent without it', async () => {
		const blocks = [
			{ type: 'thinking', thinking: 'hm', signature: 'BAD' },
			{ type: 'tool_use', id: 't1', name: 'create_objects', input: {} }
		];
		const messages = [
			{ role: 'user', content: 'go' },
			{
				role: 'assistant',
				content: null,
				tool_calls: [
					{
						id: 't1',
						type: 'function',
						function: { name: 'create_objects', arguments: '{}' },
						extra_content: { anthropic: { content: blocks } }
					}
				]
			},
			{ role: 'tool', tool_call_id: 't1', content: '{}' }
		];
		fake(
			() =>
				new Response(
					errorBody(
						'invalid_request_error',
						'messages.1.content.0: Invalid `signature` in `thinking` block'
					),
					{ status: 400 }
				),
			() => sse(textTurn('fine'))
		);
		await run({ messages }).p;
		expect(calls[0].body.messages[1].content).toEqual(blocks);
		expect(calls[1].body.messages[1].content).toEqual([blocks[1]]);
	});
	it('another provider never receives these blocks', async () => {
		const messages = [
			{ role: 'user', content: 'go' },
			{
				role: 'assistant',
				content: null,
				tool_calls: [
					{
						id: 't1',
						type: 'function',
						function: { name: 'create_objects', arguments: '{}' },
						extra_content: {
							anthropic: { content: [{ type: 'thinking', thinking: 'hm', signature: 'S' }] }
						}
					}
				]
			},
			{ role: 'tool', tool_call_id: 't1', content: '{}' },
			{ role: 'user', content: 'again' }
		];
		fake(
			() =>
				new Response(
					'data: ' +
						JSON.stringify({ choices: [{ delta: { content: 'hi' }, finish_reason: 'stop' }] }) +
						'\n\ndata: [DONE]\n\n',
					{ status: 200 }
				)
		);
		await runChat({
			config: {
				id: 'g',
				preset: 'grok',
				label: 'Grok',
				baseUrl: 'https://api.x.ai/v1',
				apiKey: 'k',
				model: 'grok-3-mini'
			},
			messages,
			tools: [],
			executeTool: async () => ({})
		});
		expect(calls[0].url).toBe('https://api.x.ai/v1/chat/completions');
		expect(JSON.stringify(calls[0].body)).not.toContain('signature');
		expect(calls[0].body.messages[1].tool_calls[0].extra_content).toBeUndefined();
		// the transcript is not rewritten: back on Claude the blocks are still there
		expect(messages[1].tool_calls[0].extra_content.anthropic).toBeTruthy();
	});
});

describe('197 anthropic: errors, in the same words as the other providers', () => {
	const fail = async (status, body, headers = {}, over = {}) => {
		fake(() => new Response(body, { status, headers }));
		const stats = newStats();
		const err = await run({ stats, ...over }).p.catch((e) => e);
		expect(err).toBeInstanceOf(AiHttpError);
		expect(err.status).toBe(status);
		return { err, text: describeAiError(err, cfg), stats };
	};
	it('401: the key, and the browser header', async () => {
		const { text, stats } = await fail(401, errorBody('authentication_error', 'invalid x-api-key'));
		expect(text).toMatch(/^Anthropic rejected the key \(401\)/);
		expect(text).toMatch(/browser access header/);
		expect(text).not.toContain(KEY);
		expect(stats.status).toBe(401);
		expect(calls).toHaveLength(1);
	});
	it('403: this key may not use the model', async () => {
		const { text } = await fail(
			403,
			errorBody(
				'permission_error',
				'Your API key does not have permission to use the specified resource.'
			)
		);
		expect(text).toMatch(/may not use claude-haiku-5-5 \(403\)/);
	});
	it('404: the model is gone, pick another', async () => {
		const { text } = await fail(404, errorBody('not_found_error', 'model: claude-haiku-5-5'));
		expect(text).toMatch(/Model claude-haiku-5-5 is no longer available on Anthropic/);
	});
	it('413: too large, also when the edge answers without JSON', async () => {
		expect(
			(await fail(413, errorBody('request_too_large', 'Request exceeds the maximum size'))).text
		).toMatch(/^Request too large for Anthropic.*\(413\)/);
		expect((await fail(413, '<html>413 Request Entity Too Large</html>')).text).toMatch(
			/^Request too large for Anthropic.*\(413\)/
		);
	});
	it('402 and the spend limit are not waited out', async () => {
		expect(
			(await fail(402, errorBody('billing_error', 'There is an issue with your billing'))).text
		).toMatch(/billing \(402\)/);
		const { text } = await fail(
			429,
			errorBody('rate_limit_error', 'Spend limit reached', {
				details: { error_code: 'enforced_spend_limit_reached' }
			})
		);
		expect(text).toMatch(/spend limit \(429\)/);
		expect(calls).toHaveLength(1);
	});
	it('429 with retry-after: waits what it asks, sends again, and says so when it stays limited', async () => {
		vi.useFakeTimers();
		fake(
			() =>
				new Response(errorBody('rate_limit_error', 'This request would exceed your rate limit'), {
					status: 429,
					headers: { 'retry-after': '3' }
				})
		);
		const phases = [];
		const p = run({ onPhase: (ph) => phases.push([ph.phase, ph.status]) }).p.catch((e) => e);
		await vi.advanceTimersByTimeAsync(60000);
		const err = await p;
		expect(err.status).toBe(429);
		expect(err.retryAfter).toBe('3');
		expect(calls.length).toBeGreaterThan(1);
		expect(phases).toContainEqual(['retry', 429]);
		expect(describeAiError(err, cfg)).toMatch(
			/^Rate limited \(429\)\. Anthropic \(Claude\) asks to wait 3 s\.|^Rate limited \(429\)\. Anthropic asks to wait 3 s\./
		);
	});
	it('529 overloaded: tried again like a rate limit, then "busy"; and it can recover', async () => {
		vi.useFakeTimers();
		fake(() => new Response(errorBody('overloaded_error', 'Overloaded'), { status: 529 }));
		const p = run().p.catch((e) => e);
		await vi.advanceTimersByTimeAsync(60000);
		const err = await p;
		expect(err.status).toBe(529);
		expect(calls.length).toBeGreaterThan(1);
		expect(describeAiError(err, cfg)).toMatch(/is busy \(529\)/);
		expect(
			waitLine(
				{ phase: 'retry', status: 529, t0: Date.now(), until: Date.now() + 2000 },
				Date.now()
			)
		).toMatch(/provider busy \(529\), retry in/);
		fake(
			() => new Response(errorBody('overloaded_error', 'Overloaded'), { status: 529 }),
			() => sse(textTurn('back'))
		);
		const again = run();
		await vi.advanceTimersByTimeAsync(60000);
		await again.p;
		expect(again.seen.text).toBe('back');
	});
	it('an error event inside a 200 stream is the same error (overloaded = 529), and the text before it is kept', async () => {
		vi.useFakeTimers();
		const events = [
			...textTurn('Half an ans').slice(0, 5),
			{ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }
		];
		fake(
			() => sse(events),
			() =>
				sse([start(), { type: 'error', error: { type: 'invalid_request_error', message: 'bad' } }])
		);
		const stats = newStats();
		const { p, messages } = run({ stats });
		const caught = p.catch((e) => e);
		await vi.advanceTimersByTimeAsync(60000);
		const err = await caught;
		expect(err).toBeInstanceOf(AiHttpError);
		expect(err.status).toBe(400);
		expect(calls).toHaveLength(2); // the 529 was retried, the 400 was not
		expect(stats.status).toBe(400);
		expect(messages.at(-1).role).not.toBe('tool');
	});
});

describe('197 anthropic: models and Test connection', () => {
	const list = {
		data: [
			{ id: 'claude-fable-5-2', display_name: 'Claude Fable 5.2' },
			{ id: 'claude-opus-5-5' },
			{ id: 'claude-haiku-5-5' }
		],
		has_more: false
	};
	it('GET /models with the same headers, newest first as listed', async () => {
		fake(() => Response.json(list));
		expect(await listModels({ ...cfg, model: '' })).toEqual([
			'claude-fable-5-2',
			'claude-opus-5-5',
			'claude-haiku-5-5'
		]);
		expect(calls[0].url).toBe('https://api.anthropic.com/v1/models?limit=1000');
		expect(calls[0].init.headers['x-api-key']).toBe(KEY);
		expect(calls[0].init.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
		expect(calls[0].init.method).toBeUndefined();
	});
	it('Test connection: connected with a listed model; an unlisted alias is asked with a tiny message', async () => {
		fake(() => Response.json(list));
		expect(await testConnection(cfg)).toMatchObject({ ok: true, modelOk: true });
		fake(
			() => Response.json(list),
			() => Response.json({ content: [{ type: 'text', text: 'OK' }], stop_reason: 'end_turn' })
		);
		expect(await testConnection({ ...cfg, model: 'claude-haiku-latest' })).toMatchObject({
			ok: true,
			modelOk: true
		});
		expect(calls[1].url).toBe('https://api.anthropic.com/v1/messages');
		expect(calls[1].body).toMatchObject({ model: 'claude-haiku-latest', max_tokens: 1024 });
		expect(calls[1].body.stream).toBeUndefined();
	});
	it('Test connection with a bad key says what the chat would say', async () => {
		fake(
			() => new Response(errorBody('authentication_error', 'invalid x-api-key'), { status: 401 })
		);
		const r = await testConnection(cfg);
		expect(r.ok).toBe(false);
		expect(r.detail).toMatch(/Anthropic rejected the key \(401\)/);
	});
});
