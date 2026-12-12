// @ts-nocheck
// 2.0 prompt-cache: providers bill a request's START at a fraction when it is byte-identical to an earlier
// request's (Anthropic: up to a cache mark; OpenAI, Gemini and routers: automatically). These rows hold the
// start still: the same tool list and instructions on every request of a chat, and a transcript that only grows.
import { describe, it, expect } from 'vitest';
import { anthropicBody, CACHE_MARK } from '../../src/lib/ai/anthropicWire.js';
import { addUsage, newStats, statsLine, trimTranscript, TRANSCRIPT_MAX, TRANSCRIPT_KEEP } from '../../src/lib/ai/chatWaitCore.js';
import { chatTools, revealTool } from '../../src/lib/ai/chatProfile.js';
import { wireMessages } from '../../src/lib/ai/visionParts.js';

const config = { preset: 'anthropic', model: 'claude-haiku-5-5', apiKey: 'k' };
const tool = (name) => ({ type: 'function', function: { name, description: 'Does ' + name + '.', parameters: { type: 'object', properties: { a: { type: 'number' } } } } });
const TOOLS = ['create_objects', 'update_objects', 'list_scene'].map(tool);

/** an assistant turn that thought, then called one tool (the blocks ride on the call, as client.js keeps them) */
const called = (id, text) => ({
	role: 'assistant',
	content: text,
	tool_calls: [
		{
			id,
			type: 'function',
			function: { name: 'create_objects', arguments: '{"a":1}' },
			extra_content: {
				anthropic: {
					content: [
						{ type: 'thinking', thinking: 'plan ' + id, signature: 'SIG' + id },
						{ type: 'text', text },
						{ type: 'tool_use', id, name: 'create_objects', input: { a: 1 } }
					]
				}
			}
		}
	]
});

/** the transcript as it stands before each request of a three-prompt chat (two tool rounds in the first) */
function requests() {
	const h = [{ role: 'system', content: 'You build scenes.' }, { role: 'user', content: 'Current scene:\n{"objects":[]}\n\nRequest: a table' }];
	const snaps = [structuredClone(h)];
	h.push(called('t1', 'Top first.'), { role: 'tool', tool_call_id: 't1', content: '{"ok":true}' });
	snaps.push(structuredClone(h));
	h.push(called('t2', 'Now legs.'), { role: 'tool', tool_call_id: 't2', content: '{"ok":true}' });
	snaps.push(structuredClone(h));
	h.push({ role: 'assistant', content: 'A table is in.' }, { role: 'user', content: 'Current scene:\n{"objects":[1]}\n\nRequest: make it red' });
	snaps.push(structuredClone(h));
	h.push(called('t3', 'Red.'), { role: 'tool', tool_call_id: 't3', content: '{"ok":true}' });
	snaps.push(structuredClone(h));
	h.push({ role: 'assistant', content: 'Red now.' }, { role: 'user', content: 'Current scene:\n{"objects":[1]}\n\nRequest: taller' });
	snaps.push(structuredClone(h));
	return snaps;
}

/** a body without its cache marks (the mark moves with the newest message; marked blocks still read from cache) */
const unmarked = (v) => JSON.parse(JSON.stringify(v, (k, x) => (k === 'cache_control' ? undefined : x)));
const marks = (v) => (JSON.stringify(v).match(/"cache_control"/g) || []).length;

describe('2.0 prompt-cache: the Anthropic request', () => {
	it('marks the end of the stable part (tools + instructions) and the newest message, and nothing else', () => {
		const body = anthropicBody({ config, messages: requests()[2], tools: TOOLS });
		expect(body.system).toEqual([{ type: 'text', text: 'You build scenes.', cache_control: CACHE_MARK }]);
		const last = body.messages.at(-1).content.at(-1);
		expect(last.cache_control).toEqual({ type: 'ephemeral' });
		expect(marks(body)).toBe(2); // the API takes at most 4
		expect(marks(body.tools)).toBe(0);
	});
	it('with no instructions the mark sits on the last tool', () => {
		const body = anthropicBody({ config, messages: [{ role: 'user', content: 'hi' }], tools: TOOLS });
		expect(body.system).toBeUndefined();
		expect(body.tools.at(-1).cache_control).toEqual(CACHE_MARK);
		expect(marks(body.tools)).toBe(1);
	});
	it('building a body leaves the transcript alone (no mark leaks into the kept blocks)', () => {
		const h = requests()[4];
		const before = JSON.stringify(h);
		anthropicBody({ config, messages: h, tools: TOOLS });
		expect(JSON.stringify(h)).toBe(before);
	});
	it('every request of a chat starts with the bytes of the one before: tools, system, then all its messages', () => {
		const bodies = requests().map((messages) => unmarked(anthropicBody({ config, messages, tools: TOOLS })));
		for (let i = 1; i < bodies.length; i++) {
			const a = bodies[i - 1];
			const b = bodies[i];
			expect(JSON.stringify(b.tools)).toBe(JSON.stringify(a.tools));
			expect(JSON.stringify(b.system)).toBe(JSON.stringify(a.system));
			expect(JSON.stringify(b.thinking)).toBe(JSON.stringify(a.thinking));
			expect(b.messages.length).toBeGreaterThan(a.messages.length);
			// a new prompt after a finished exchange: the older turns keep their thinking blocks, byte for byte
			expect(JSON.stringify(b.messages.slice(0, a.messages.length))).toBe(JSON.stringify(a.messages));
		}
	});
	it('the same transcript gives the same bytes twice (no clock, no random id in the request)', () => {
		const h = requests()[5];
		expect(JSON.stringify(anthropicBody({ config, messages: h, tools: TOOLS }))).toBe(JSON.stringify(anthropicBody({ config, messages: structuredClone(h), tools: TOOLS })));
	});
});

describe('2.0 prompt-cache: the OpenAI-style request (OpenAI, Gemini, routers, local servers)', () => {
	it('its messages are a plain map of the transcript: a longer chat starts with the bytes of the shorter one', () => {
		const snaps = requests();
		const whole = snaps.at(-1);
		for (const s of snaps) expect(JSON.stringify(wireMessages(whole).slice(0, s.length))).toBe(JSON.stringify(wireMessages(s)));
	});

	it('a picture part keeps its bytes on every later request (only the private name is dropped)', () => {
		const pic = { role: 'user', content: [{ type: 'text', text: 'like this' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' }, tpName: 'me.png' }] };
		const h = [...requests()[1], pic];
		const later = [...h, { role: 'assistant', content: 'Seen.' }];
		expect(JSON.stringify(wireMessages(later).slice(0, h.length))).toBe(JSON.stringify(wireMessages(h)));
		expect(JSON.stringify(wireMessages(h))).not.toContain('me.png');
	});
});

describe('2.0 prompt-cache: the transcript cap', () => {
	const history = (n) => [{ role: 'system', content: 'S' }, ...Array.from({ length: n }, (_, i) => ({ role: i % 4 === 0 ? 'user' : i % 4 === 3 ? 'assistant' : i % 4 === 1 ? 'assistant' : 'tool', content: 'm' + i }))];
	it('under the cap nothing moves', () => {
		const h = history(TRANSCRIPT_MAX - 1);
		expect(trimTranscript(h)).toBe(h);
	});
	it('over the cap it cuts ONCE, well under the cap, and the kept part starts at a person message', () => {
		const h = history(TRANSCRIPT_MAX + 3);
		const cut = trimTranscript(h);
		expect(cut[0]).toBe(h[0]);
		expect(cut.length).toBeLessThanOrEqual(TRANSCRIPT_KEEP);
		expect(cut.length).toBeGreaterThan(TRANSCRIPT_KEEP - 9);
		expect(cut[1].role).toBe('user');
		expect(cut.at(-1)).toBe(h.at(-1));
		// the next prompts add to it without another cut: the cached start holds for (MAX - KEEP) more messages
		const grown = [...cut, ...history(TRANSCRIPT_MAX - cut.length).slice(1)];
		expect(trimTranscript(grown)).toBe(grown);
	});
});

describe('2.0 prompt-cache: the short tool list', () => {
	const all = ['create_objects', 'update_objects', 'set_material', 'set_sky', 'create_hud', 'rig', 'timeline'].map(tool);
	const names = (list) => list.map((t) => t.function.name);
	it('a tool asked about later lands at the end: the list before it keeps its bytes', () => {
		let revealed = revealTool([], 'timeline');
		const first = chatTools(all, 'compact', revealed);
		revealed = revealTool(revealed, 'create_hud'); // earlier in the whole list than timeline
		const second = chatTools(all, 'compact', revealed);
		expect(names(second).slice(-2)).toEqual(['timeline', 'create_hud']);
		expect(JSON.stringify(second.slice(0, first.length))).toBe(JSON.stringify(first));
	});
	it('the full list is the same array every request', () => {
		expect(JSON.stringify(chatTools(all, 'full', ['rig']))).toBe(JSON.stringify(chatTools(all, 'full', [])));
	});
});

describe('2.0 prompt-cache: the reply details count what came from the cache', () => {
	it('adds cached tokens across a prompt and says them', () => {
		const stats = newStats({ preset: 'openai', model: 'm', baseUrl: 'https://api.openai.com/v1' });
		addUsage(stats, { prompt_tokens: 1000, completion_tokens: 10 });
		addUsage(stats, { prompt_tokens: 1200, completion_tokens: 10, prompt_tokens_details: { cached_tokens: 1000 } });
		expect(stats.inTokens).toBe(2200);
		expect(stats.cachedTokens).toBe(1000);
		stats.totalMs = 1000;
		expect(statsLine(stats)).toContain('2,200 in (1,000 from cache) / 20 out tokens');
	});
	it('says nothing about the cache when the provider reported none', () => {
		const stats = newStats({ preset: 'openai', model: 'm', baseUrl: 'https://api.openai.com/v1' });
		addUsage(stats, { prompt_tokens: 1000, completion_tokens: 10 });
		stats.totalMs = 1000;
		expect(statsLine(stats)).toContain('1,000 in / 10 out tokens');
	});
});
