// @ts-nocheck (a mock provider: loose fetch shapes)
// 197-chat-actions — the action row under a chat message: the pure core, and the client's request figures against a
// MOCK provider (no keys, no network).
import { describe, it, expect, vi, afterEach } from 'vitest';
import {
	compactCount,
	countWords,
	tokensPerSecond,
	summaryLine,
	sentSummary,
	sentDetails,
	replyDetails,
	detailsText,
	rawText
} from '../../src/lib/ai/chatActionsCore.js';
import {
	requestParts,
	rawRequest,
	thinkingLabel,
	addUsageExtras,
	addToolRun,
	sentRowOf,
	cutTranscript,
	trimRawRequests,
	rowPictures,
	TOOL_LIST_CAP
} from '../../src/lib/ai/chatActionsRun.js';
import { newStats } from '../../src/lib/ai/chatWaitCore.js';
import { redactRaw } from '../../src/lib/ai/errorMap.js';
import { splitAiImages } from '../../src/lib/chat/chatSavesCore.js';
import { readFileSync } from 'node:fs';

const PIC = 'data:image/jpeg;base64,' + 'A'.repeat(4000);
const body = () => ({
	model: 'mock-1',
	stream: true,
	messages: [
		{ role: 'system', content: 's'.repeat(400) },
		{ role: 'user', content: 'h'.repeat(80) },
		{
			role: 'assistant',
			content: null,
			tool_calls: [
				{ id: 'c1', type: 'function', function: { name: 'list_scene', arguments: '{}' } }
			]
		},
		{ role: 'tool', tool_call_id: 'c1', name: 'list_scene', content: 't'.repeat(120) },
		{
			role: 'user',
			content: [
				{ type: 'text', text: 'c'.repeat(200) + 'make it red' },
				{ type: 'image_url', image_url: { url: PIC } }
			]
		}
	],
	tools: [
		{
			type: 'function',
			function: { name: 'list_scene', description: 'd'.repeat(300), parameters: { type: 'object' } }
		}
	]
});

describe('197-chat-actions: figures', () => {
	it('compact counts read like the owner’s example', () => {
		expect([312, 999, 1000, 78412, 99949, 123456, 1234567].map(compactCount)).toEqual([
			'312',
			'999',
			'1.0k',
			'78.4k',
			'99.9k',
			'123k',
			'1.23M'
		]);
		expect(compactCount(-5)).toBe('0');
		expect(compactCount(NaN)).toBe('0');
	});
	it('words', () => {
		expect(countWords('  make  it\nred ')).toBe(3);
		expect(countWords('')).toBe(0);
	});
	it('a request by part: system, tools, history, scene, the message, pictures apart', () => {
		const b = body();
		const p = requestParts(b, 200);
		expect(p.system).toBe(100);
		expect(p.toolCount).toBe(1);
		expect(p.tools).toBe(Math.round(JSON.stringify(b.tools).length / 4));
		expect(p.scene).toBe(50);
		expect(p.message).toBe(Math.round(11 / 4));
		expect(p.history).toBe(
			Math.round((80 + 120 + JSON.stringify(b.messages[2].tool_calls).length) / 4)
		);
		expect(p.pictures).toBe(1);
		expect(p.pictureBytes).toBe(3000);
		expect(p.total).toBe(p.system + p.tools + p.history + p.scene + p.message);
	});
	it('the scene share never exceeds the message it rides in; an empty body is zeros', () => {
		expect(requestParts({ messages: [{ role: 'user', content: 'hi' }] }, 999)).toMatchObject({
			scene: 1,
			message: 0,
			tools: 0,
			toolCount: 0
		});
		expect(requestParts({}).total).toBe(0);
	});
	it('thinking in words', () => {
		expect(thinkingLabel({})).toBe('provider default');
		expect(thinkingLabel({ thinking: 'high' })).toBe('high');
		expect(thinkingLabel({ thinking: 'default', thinkingBudget: 2048 })).toBe(
			'provider default · budget 2,048 tokens'
		);
	});
	it('tokens a second only when the answer streamed long enough to say', () => {
		expect(tokensPerSecond({ outTokens: 300, streamMs: 6000 })).toBe(50);
		expect(tokensPerSecond({ outTokens: 300, streamMs: 100 })).toBe(null);
		expect(tokensPerSecond({ outTokens: null, streamMs: 6000 })).toBe(null);
	});
	it('usage extras: thinking tokens (both spellings) and a cost only where the provider sends one', () => {
		const s = newStats({ label: 'X' });
		addUsageExtras(s, { completion_tokens_details: { reasoning_tokens: 40 } });
		addUsageExtras(s, { output_tokens_details: { reasoning_tokens: 2 }, cost: 0.0031 });
		addUsageExtras(s, { cost: '9' });
		addUsageExtras(s, null);
		expect(s.thinkTokens).toBe(42);
		expect(s.cost).toBeCloseTo(0.0031);
	});
	it('tool runs are listed in order, capped', () => {
		const s = newStats({});
		for (let i = 0; i < TOOL_LIST_CAP + 5; i++) addToolRun(s, 'tool' + i, i !== 1, 12.4);
		expect(s.tools.length).toBe(TOOL_LIST_CAP);
		expect(s.tools[1]).toEqual({ name: 'tool1', ok: false, ms: 12 });
	});
});

describe('197-chat-actions: the words', () => {
	const stats = () => ({
		...newStats({ label: 'Groq', model: 'qwen-x', baseUrl: 'https://api.groq.com/openai/v1' }),
		inTokens: 78412,
		outTokens: 312,
		firstMs: 1240,
		totalMs: 12100,
		streamMs: 6000,
		requests: 3,
		toolCalls: 3,
		tools: [
			{ name: 'create_objects', ok: true, ms: 420 },
			{ name: 'update_objects', ok: false, ms: 30 }
		],
		retries: 1,
		errors: 1,
		finish: 'stop',
		status: 200,
		thinkTokens: 200,
		thinking: 'high',
		sent: {
			system: 2100,
			tools: 60200,
			toolCount: 42,
			history: 12000,
			scene: 3900,
			message: 16,
			pictures: 2,
			pictureBytes: 421888,
			total: 78216
		}
	});
	it('the one-line summary is the owner’s example', () => {
		expect(summaryLine(stats())).toBe('78.4k in / 312 out · 12 s · 3 tools · 1 retry');
		expect(summaryLine({ ...stats(), totalMs: 9100, retries: 0, toolCalls: 1 })).toBe(
			'78.4k in / 312 out · 9.1 s · 1 tool'
		);
	});
	it('no usage from the provider: the estimate, marked "~"; nothing at all: only the time', () => {
		expect(
			summaryLine({ ...stats(), inTokens: null, outTokens: null, toolCalls: 0, retries: 0 })
		).toBe('~78.2k in / ? out · 12 s');
		expect(summaryLine({ ...newStats({}), totalMs: 2000, end: 'stopped' })).toBe('2.0 s · stopped');
		expect(summaryLine(null)).toBe('');
	});
	it('the sent summary', () => {
		expect(sentSummary(stats(), 'make it red')).toBe('3 words · 78.4k tokens sent');
		expect(sentSummary(null, 'hi')).toBe('1 word');
	});
	it('sent details: words, the provider’s count, the estimate by part, attachments, model, endpoint, thinking', () => {
		const rows = Object.fromEntries(sentDetails(stats(), 'make it red', 2));
		expect(rows.Message).toBe('3 words · 11 characters · 2 pictures');
		expect(rows['Tokens sent']).toBe('78,412 over 3 requests (the provider’s count)');
		expect(rows.Estimate).toBe(
			'~78.2k in the first request: system 2.1k · tools 60.2k (42) · history 12.0k · scene 3.9k · message 16'
		);
		expect(rows.Attachments).toMatch(/^2 pictures, 412 KB/);
		expect(rows.Model).toBe('Groq · qwen-x');
		expect(rows.Endpoint).toBe('api.groq.com');
		expect(rows.Thinking).toBe('high');
	});
	it('a message from a saved chat (no figures) still has its words', () => {
		expect(sentDetails(null, 'hello there')).toEqual([['Message', '2 words · 11 characters']]);
	});
	it('reply details: out and thinking tokens, times, speed, each tool call, retries, stop reason', () => {
		const rows = Object.fromEntries(replyDetails(stats()));
		expect(rows['Tokens out']).toBe('312 (thinking 200)');
		expect(rows['First token']).toBe('1.2 s');
		expect(rows['Total time']).toBe('12 s');
		expect(rows.Speed).toBe('52 tokens/s while it wrote');
		expect(rows['Tool calls']).toBe(
			'3\ncreate_objects · ok · 0.4 s\nupdate_objects · failed · 0.0 s\n… and 1 more'
		);
		expect(rows.Retries).toBe('1');
		expect(rows['Stop reason']).toBe('stop');
		expect(rows.Cost).toBeUndefined();
	});
	it('stop reason of a stop and of an error; a cost when the provider gave one', () => {
		expect(Object.fromEntries(replyDetails({ ...stats(), end: 'stopped' }))['Stop reason']).toBe(
			'stopped by you'
		);
		expect(
			Object.fromEntries(replyDetails({ ...stats(), end: 'error', status: 429, finish: null }))[
				'Stop reason'
			]
		).toBe('error (429)');
		expect(Object.fromEntries(replyDetails({ ...stats(), cost: 0.0031 })).Cost).toBe(
			'$0.0031 (as the provider reports it)'
		);
		expect(Object.fromEntries(replyDetails({ ...stats(), outTokens: null }))['Tokens out']).toBe(
			'not reported by the provider'
		);
	});
	it('Copy details is the panel as text', () => {
		expect(
			detailsText(
				[
					['A', '1'],
					['Tool calls', '2\nx · ok']
				],
				'head'
			)
		).toBe('head\nA: 1\nTool calls: 2\n  x · ok');
	});
});

describe('197-chat-actions: raw', () => {
	it('the request JSON: no picture bytes, tool schemas apart, key-like values redacted', () => {
		const b = body();
		b.messages[1].content = 'my key is sk-abcdefgh12345678 ok';
		const r = rawRequest(b, redactRaw);
		expect(r.request).not.toContain('AAAA');
		expect(r.request).toMatch(/\[picture, 3 KB, not shown\]/);
		expect(r.request).toContain('[1 tool schema, listed apart]');
		expect(r.request).not.toContain('sk-abcdefgh12345678');
		expect(JSON.parse(r.request).model).toBe('mock-1');
		expect(JSON.parse(r.tools)[0].function.name).toBe('list_scene');
		// the body that goes on the wire is untouched
		expect(b.messages[4].content[1].image_url.url).toBe(PIC);
		expect(Array.isArray(b.tools)).toBe(true);
	});
	it('no tools: no tools text, no placeholder', () => {
		const r = rawRequest({ model: 'm', messages: [{ role: 'user', content: 'hi' }] }, redactRaw);
		expect(r.tools).toBe('');
		expect(r.request).not.toContain('tool schema');
	});
	it('Copy raw: a sent message copies the request and its tools, a reply the answer', () => {
		const s = { rawRequest: '{"a":1}', rawTools: '[1]', raw: '{"id":"x"}' };
		expect(rawText(s, true)).toBe('// request\n{"a":1}\n\n// tools\n[1]');
		expect(rawText(s, false)).toBe('{"id":"x"}');
		expect(rawText(null, true)).toBe('');
	});
	it('only the newest prompts keep their raw request; rows of one prompt still share one stats object', () => {
		const list = [];
		for (let p = 0; p < 4; p++) {
			const stats = { n: p, rawRequest: 'r' + p, rawTools: 't', raw: 'a' + p };
			list.push({ role: 'user', content: 'q', stats }, { role: 'assistant', content: 'a', stats });
		}
		const out = trimRawRequests(list, 2);
		expect(out.map((m) => m.stats.rawRequest)).toEqual([
			undefined,
			undefined,
			undefined,
			undefined,
			'r2',
			'r2',
			'r3',
			'r3'
		]);
		expect(out[0].stats).toBe(out[1].stats);
		expect(out[0].stats.raw).toBe('a0');
		expect(out[6]).toBe(list[6]);
		expect(trimRawRequests(out, 2)).toBe(out);
	});
	it('a saved chat keeps the figures and none of the raw JSON', () => {
		const stats = {
			...newStats({ label: 'X' }),
			raw: '{}',
			rawRequest: '{}',
			rawTools: '[]',
			sent: { total: 5 },
			tools: [{ name: 'a', ok: true, ms: 1 }]
		};
		const { messages } = splitAiImages([
			{ role: 'user', content: 'q', stats },
			{ role: 'assistant', content: 'a', stats }
		]);
		for (const m of messages) {
			expect(m.stats.raw).toBeUndefined();
			expect(m.stats.rawRequest).toBeUndefined();
			expect(m.stats.rawTools).toBeUndefined();
			expect(m.stats.sent.total).toBe(5);
			expect(m.stats.tools.length).toBe(1);
		}
	});
});

describe('197-chat-actions: resend', () => {
	const ui = [
		{ role: 'user' },
		{ role: 'assistant' },
		{ role: 'user' },
		{ role: 'tool-status' },
		{ role: 'assistant' },
		{ role: 'summary' }
	];
	it('the sent message a row belongs to', () => {
		expect([0, 1, 2, 3, 5, 99].map((i) => sentRowOf(ui, i))).toEqual([0, 0, 2, 2, 2, 2]);
		expect(sentRowOf([{ role: 'assistant' }], 0)).toBe(-1);
	});
	it('the transcript is cut at the nth user turn from the end', () => {
		const h = [
			{ role: 'system' },
			{ role: 'user', n: 1 },
			{ role: 'assistant' },
			{ role: 'user', n: 2 },
			{ role: 'assistant' },
			{ role: 'tool' },
			{ role: 'assistant' }
		];
		expect(cutTranscript(h, 1).length).toBe(3);
		expect(cutTranscript(h, 2)).toEqual([{ role: 'system' }]);
		// older than the window: the model starts from an empty transcript
		expect(cutTranscript(h, 3)).toEqual([]);
	});
	it('a row’s pictures go back to the composer’s shape; one held only by key is left out', () => {
		expect(
			rowPictures({
				images: [
					{ url: 'data:image/png;base64,QUJD', name: 'a.png' },
					{ key: 'k1', name: 'b' }
				]
			})
		).toEqual([{ mimeType: 'image/png', data: 'QUJD', name: 'a.png' }]);
		expect(rowPictures({})).toEqual([]);
	});
});

describe('197-chat-actions: the client fills the figures (mock provider)', () => {
	afterEach(() => vi.unstubAllGlobals());
	it('first-request parts, the raw request, thinking tokens, each tool call with its time', async () => {
		const { runChat } = await import('../../src/lib/ai/client.js');
		const answers = [
			{
				choices: [
					{
						finish_reason: 'tool_calls',
						message: {
							content: null,
							tool_calls: [
								{ id: 'c1', type: 'function', function: { name: 'list_scene', arguments: '{}' } },
								{ id: 'c2', type: 'function', function: { name: 'boom', arguments: '{}' } }
							]
						}
					}
				],
				usage: {
					prompt_tokens: 50,
					completion_tokens: 7,
					completion_tokens_details: { reasoning_tokens: 3 }
				}
			},
			{
				choices: [{ finish_reason: 'stop', message: { content: 'done' } }],
				usage: { prompt_tokens: 80, completion_tokens: 2, cost: 0.002 }
			}
		];
		const seen = [];
		vi.stubGlobal('fetch', async (_url, init) => {
			seen.push(JSON.parse(init.body));
			const json = answers[seen.length - 1];
			return {
				ok: true,
				status: 200,
				headers: new Map(),
				json: async () => json,
				text: async () => JSON.stringify(json)
			};
		});
		const config = {
			label: 'Mock',
			model: 'mock-1',
			baseUrl: 'https://mock.example/v1',
			apiKey: 'sk-secretsecret1234',
			stream: false
		};
		const stats = { ...newStats(config), sceneChars: 20 };
		const messages = [
			{ role: 'system', content: 'x'.repeat(40) },
			{ role: 'user', content: 'S'.repeat(20) + 'hello' }
		];
		await runChat({
			config,
			messages,
			tools: [{ type: 'function', function: { name: 'list_scene', parameters: {} } }],
			executeTool: async (name) => (name === 'boom' ? { error: 'no' } : { ok: true }),
			stats
		});
		expect(seen.length).toBe(2);
		expect(stats.sent).toMatchObject({
			system: 10,
			scene: 5,
			message: 1,
			toolCount: 1,
			history: 0
		});
		expect(stats.tools.map((t) => [t.name, t.ok])).toEqual([
			['list_scene', true],
			['boom', false]
		]);
		expect(stats.thinkTokens).toBe(3);
		expect(stats.cost).toBeCloseTo(0.002);
		// the newest request: it holds the tool turns of this prompt, and no key
		expect(JSON.parse(stats.rawRequest).messages.length).toBe(5);
		expect(stats.rawRequest + stats.rawTools).not.toContain('sk-secretsecret1234');
		expect(JSON.parse(stats.rawTools).length).toBe(1);
	});
});

describe('197-chat-actions: build files', () => {
	const read = (f) => readFileSync(new URL('../../src/' + f, import.meta.url), 'utf8');
	it('the words leaf imports nothing; the figures leaf has ONE importer (a second one makes it a build file of its own)', () => {
		expect(read('lib/ai/chatActionsCore.js').match(/^import .*$/gm)).toBe(null);
		expect(read('lib/ai/chatActionsRun.js')).not.toMatch(/from '.\/errorMap/);
		for (const f of [
			'lib/ai/assistant.js',
			'lib/ai/aiState.js',
			'components/menu/chat/ChatAssistant.svelte'
		])
			expect(read(f)).not.toMatch(/chatActionsRun/);
		expect(read('lib/ai/assistant.js')).not.toMatch(/chatActionsCore/);
	});
});
