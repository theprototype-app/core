// 197-anthropic-provider: the Anthropic Messages API, as data. The chat loop keeps ONE transcript shape (the
// OpenAI one: assistant `tool_calls`, `role:'tool'` results); this leaf turns it into a Messages request and
// turns the answer (whole, or its server-sent events) back into the loop's turn. No fetch, no DOM: unit-tested.
// Shapes follow the API reference (messages, streaming, models, errors), version 2026-10-21.

import { thinkingLevel } from './chatWaitCore.js';
import { hostOf } from './url.js';

export const ANTHROPIC_VERSION = '2026-10-21';
export const ANTHROPIC_BASE_URL = 'https://api.anthropic.com/v1';
/** `max_tokens` is required: room to finish when streamed, under a plain request's time limit when not */
export const MAX_TOKENS_STREAM = 64000;
export const MAX_TOKENS_PLAIN = 16000;

/** the preset, or any provider pointed at the Anthropic host @param {any} config @returns {boolean} */
export function isAnthropic(config) {
	if (config?.preset === 'anthropic') return true;
	return /(^|\.)anthropic\.com$/.test(hostOf(config?.baseUrl || '') || '');
}

/** The key goes in `x-api-key`, never in a URL. The third header is what lets a browser call the API at all:
 * without it the API answers 401 to any request that carries an Origin.
 * @param {any} config @returns {Record<string,string>} */
export function anthropicHeaders(config) {
	/** @type {Record<string,string>} */
	const h = {
		'content-type': 'application/json',
		'anthropic-version': ANTHROPIC_VERSION,
		'anthropic-dangerous-direct-browser-access': 'true'
	};
	if (config?.apiKey) h['x-api-key'] = config.apiKey;
	return h;
}

/** thinking cannot be switched off: depth is set by effort alone @param {string} model */
const alwaysThinks = (model) => /fable|mythos|opus-5-5/.test(model);
/** thinks unless told otherwise; its thinking text is hidden unless a summary is asked for @param {string} model */
const thinksByDefault = (model) => /fable|mythos|(opus|sonnet|haiku)-5/.test(model);
/** models before adaptive thinking: a token budget, and no effort field @param {string} model */
const takesBudget = (model) =>
	/claude-3|claude-(opus|sonnet|haiku)-4-[015](?!\d)|claude-(opus|sonnet)-4-20/.test(model);

const BUDGETS = { low: 2048, medium: 8192, high: 16384 };

/**
 * The app's one thinking setting (default | off | low | medium | high) as this model's request fields.
 * `default` changes nothing about how much the model thinks; on the models that hide their thinking it only asks
 * for the readable summary, so a long think is not a silent wait.
 * @param {any} config @param {number} maxTokens @returns {Record<string, any>}
 */
export function anthropicThinking(config, maxTokens) {
	const model = String(config?.model || '');
	const level = thinkingLevel(config?.thinking);
	if (takesBudget(model)) {
		if (level === 'default' || level === 'off') return {};
		const asked = Number(config?.thinkingBudget);
		const budget =
			Number.isFinite(asked) && asked >= 1024
				? Math.round(asked)
				: BUDGETS[/** @type {'low'} */ (level)];
		return {
			thinking: {
				type: 'enabled',
				budget_tokens: Math.max(1024, Math.min(budget, maxTokens - 1024))
			}
		};
	}
	if (level === 'default')
		return thinksByDefault(model) ? { thinking: { type: 'adaptive', display: 'summarized' } } : {};
	if (level === 'off') {
		if (alwaysThinks(model))
			return {
				thinking: { type: 'adaptive', display: 'summarized' },
				output_config: { effort: 'low' }
			};
		// the one model with its own off switch; it takes no other field beside it
		if (/sonnet-5-5/.test(model)) return { thinking: { type: 'between_tools' } };
		return { thinking: { type: 'disabled' } };
	}
	return {
		thinking: { type: 'adaptive', display: 'summarized' },
		output_config: { effort: level }
	};
}

/** @param {any} part a user content part in the transcript's shape @returns {any|null} */
function userPart(part) {
	if (!part || typeof part !== 'object') return null;
	if (part.type === 'text') return part.text ? { type: 'text', text: String(part.text) } : null;
	if (part.type === 'image_url') {
		const url = String(part.image_url?.url || '');
		const m = /^data:([^;,]+);base64,(.*)$/s.exec(url);
		if (m) return { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } };
		return /^https?:/.test(url) ? { type: 'image', source: { type: 'url', url } } : null;
	}
	return null;
}

/** @param {any} content @returns {string} */
const textOf = (content) =>
	typeof content === 'string'
		? content
		: Array.isArray(content)
			? content
					.filter((p) => p?.type === 'text')
					.map((p) => p.text)
					.join('\n')
			: '';

/** @param {string} s @returns {any} */
function parseInput(s) {
	try {
		const v = JSON.parse(s || '{}');
		return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
	} catch {
		return {};
	}
}

/** a tool's answer reads as a failure when it is `{error: ...}` @param {string} s */
function isErrorResult(s) {
	if (!s || s[0] !== '{') return false;
	try {
		const v = JSON.parse(s);
		return !!v && typeof v === 'object' && 'error' in v && v.error !== null && v.error !== false;
	} catch {
		return false;
	}
}

/** the blocks this model produced for a tool turn, kept on the first call @param {any} m @returns {any[]|null} */
const keptBlocks = (m) => {
	const blocks = m?.tool_calls?.[0]?.extra_content?.anthropic?.content;
	return Array.isArray(blocks) && blocks.length ? blocks : null;
};

/**
 * The transcript as `system` + `messages`.
 * - leading system messages become the top-level `system`; a later one is a user note;
 * - an assistant turn with tool calls becomes text + `tool_use` blocks; the tool answers that follow it become
 *   ONE user message of `tool_result` blocks (split across messages, the model stops calling tools in parallel);
 * - a tool call that never got its answer (Stop in the middle) gets a short failed one, or the API refuses the turn;
 * - thinking: every turn goes back exactly as the model wrote it, thinking and signatures included (2.0
 *   prompt-cache: an older turn sent without its thinking changed the bytes the provider had cached, so every
 *   new prompt paid for the last exchange again; the API drops, unbilled, a block the model cannot read).
 * @param {any[]} messages @param {{stripThinking?: boolean}} [o]
 * @returns {{system: string, messages: any[]}}
 */
export function anthropicMessages(messages, o = {}) {
	/** @type {string[]} */
	const system = [];
	/** @type {any[]} */
	const out = [];
	/** tool_use ids still waiting for their result @type {string[]} */
	let pending = [];
	/** the user message collecting tool results @type {any|null} */
	let results = null;
	const settle = () => {
		if (pending.length) {
			if (!results) out.push((results = { role: 'user', content: [] }));
			for (const id of pending)
				results.content.push({
					type: 'tool_result',
					tool_use_id: id,
					content: 'No result: the call was stopped.',
					is_error: true
				});
		}
		pending = [];
		results = null;
	};
	let head = true;
	for (let i = 0; i < messages.length; i++) {
		const m = messages[i];
		if (!m) continue;
		if (m.role === 'system') {
			const text = textOf(m.content);
			if (!text) continue;
			if (head) system.push(text);
			else {
				settle();
				out.push({ role: 'user', content: [{ type: 'text', text: '[System note] ' + text }] });
			}
			continue;
		}
		head = false;
		if (m.role === 'tool') {
			const id = String(m.tool_call_id || '');
			if (!pending.includes(id)) continue; // an answer to nothing: the API would refuse it
			pending = pending.filter((p) => p !== id);
			if (!results) out.push((results = { role: 'user', content: [] }));
			const content = typeof m.content === 'string' ? m.content : JSON.stringify(m.content ?? '');
			results.content.push({
				type: 'tool_result',
				tool_use_id: id,
				content: content || '(empty)',
				...(isErrorResult(content) ? { is_error: true } : {})
			});
			continue;
		}
		settle();
		if (m.role === 'assistant') {
			const calls = Array.isArray(m.tool_calls) ? m.tool_calls : [];
			const kept = keptBlocks(m);
			/** @type {any[]} */
			let content;
			if (kept && !o.stripThinking) content = kept;
			else if (kept)
				content = kept.filter((b) => b.type !== 'thinking' && b.type !== 'redacted_thinking');
			else {
				content = [];
				const text = textOf(m.content);
				if (text.trim()) content.push({ type: 'text', text });
				for (const c of calls)
					content.push({
						type: 'tool_use',
						id: String(c.id || ''),
						name: String(c.function?.name || ''),
						input: parseInput(c.function?.arguments)
					});
			}
			if (!content.length) continue;
			out.push({ role: 'assistant', content });
			pending = content.filter((b) => b.type === 'tool_use').map((b) => b.id);
			continue;
		}
		if (m.role === 'user') {
			const parts = Array.isArray(m.content) ? m.content.map(userPart).filter(Boolean) : [];
			const text = typeof m.content === 'string' ? m.content : '';
			if (text) parts.push({ type: 'text', text });
			if (parts.length) out.push({ role: 'user', content: parts });
		}
	}
	settle();
	return { system: system.join('\n\n'), messages: out };
}

/** the app's tool list (`{type:'function', function:{name, description, parameters}}`) as Anthropic tools
 * @param {any[]|undefined} tools @returns {any[]} */
export function anthropicTools(tools) {
	return (tools || [])
		.map((t) => t?.function || t)
		.filter((f) => f?.name)
		.map((f) => ({
			name: f.name,
			...(f.description ? { description: f.description } : {}),
			input_schema:
				f.parameters && typeof f.parameters === 'object'
					? f.parameters
					: { type: 'object', properties: {} }
		}));
}

/**
 * 2.0 prompt-cache: the mark that asks the API to keep everything up to and including its block (5 minutes,
 * renewed by every read). A request renders tools, then system, then messages, so a mark on the system block
 * keeps the tool list + instructions, and one on the newest block keeps the conversation so far.
 */
export const CACHE_MARK = Object.freeze({ type: 'ephemeral' });

/** the messages with the mark on the last block of the last one (copies; the transcript's blocks are not touched)
 * @param {any[]} messages @returns {any[]} */
function markTail(messages) {
	const last = messages[messages.length - 1];
	if (!last || !Array.isArray(last.content) || !last.content.length) return messages;
	const blocks = last.content.slice();
	blocks[blocks.length - 1] = { ...blocks[blocks.length - 1], cache_control: CACHE_MARK };
	return [...messages.slice(0, -1), { ...last, content: blocks }];
}

/**
 * One request body. The stable part (tools, then the instructions) ends in a cache mark, and so does the newest
 * message: the next request of the chat reads all of it back at the cached price. No temperature / top_p / top_k (this API version refuses them) and no forced tool choice
 * (the current models refuse it): the model picks its tools.
 * @param {{config: any, messages: any[], tools?: any[], stream?: boolean, maxTokens?: number, stripThinking?: boolean}} o
 * @returns {Record<string, any>}
 */
export function anthropicBody({
	config,
	messages,
	tools,
	stream = true,
	maxTokens,
	stripThinking = false
}) {
	const max = maxTokens ?? (stream ? MAX_TOKENS_STREAM : MAX_TOKENS_PLAIN);
	const wire = anthropicMessages(messages, { stripThinking });
	/** @type {Record<string, any>} */
	const body = {
		model: config.model,
		max_tokens: max,
		messages: markTail(wire.messages),
		...anthropicThinking(config, max)
	};
	const list = anthropicTools(tools);
	if (wire.system) body.system = [{ type: 'text', text: wire.system, cache_control: CACHE_MARK }];
	else if (list.length) list[list.length - 1] = { ...list[list.length - 1], cache_control: CACHE_MARK };
	if (stream) body.stream = true;
	if (list.length) body.tools = list;
	return body;
}

/** "max_tokens: 64000 > 32000, which is the maximum allowed ..." -> 32000 @param {string} text @returns {number|null} */
export function maxTokensLimit(text) {
	const m = /max_tokens[^0-9]{0,12}\d+\s*>\s*(\d+)/.exec(text || '');
	const n = m ? Number(m[1]) : NaN;
	return Number.isFinite(n) && n >= 1 ? n : null;
}

/** a 400 that says the thinking blocks sent back are not this conversation's @param {number} status @param {string} text */
export function isThinkingReplayRefusal(status, text) {
	return (
		status === 400 &&
		/invalid[^a-z]{0,3}signature|signature.{0,40}(invalid|verif)|different conversation|thinking.{0,60}(cannot be modified|modified|unchanged)/i.test(
			text || ''
		)
	);
}

/** an error that arrived inside a 200 stream, as the status it would have had @param {string} type @returns {number} */
export function streamErrorStatus(type) {
	return (
		{
			overloaded_error: 529,
			rate_limit_error: 429,
			invalid_request_error: 400,
			authentication_error: 401,
			billing_error: 402,
			permission_error: 403,
			not_found_error: 404,
			request_too_large: 413,
			timeout_error: 504
		}[type] ?? 500
	);
}

/** the loop's `finish_reason` words @param {string|null|undefined} stop @returns {string|null} */
export function finishOf(stop) {
	if (!stop) return null;
	return (
		{ end_turn: 'stop', stop_sequence: 'stop', tool_use: 'tool_calls', max_tokens: 'length' }[
			stop
		] ?? stop
	);
}

/** usage in the names the reply-details line reads; `input_tokens` leaves cached tokens out, the line wants all
 * (cached ones named as the OpenAI shape names them, so one reader serves every provider)
 * @param {any} u @returns {{prompt_tokens: number, completion_tokens: number, prompt_tokens_details: {cached_tokens: number, cache_write_tokens: number}}|null} */
export function usageOf(u) {
	if (!u || typeof u !== 'object') return null;
	const n = (/** @type {any} */ v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
	return {
		prompt_tokens:
			n(u.input_tokens) + n(u.cache_read_input_tokens) + n(u.cache_creation_input_tokens),
		completion_tokens: n(u.output_tokens),
		prompt_tokens_details: {
			cached_tokens: n(u.cache_read_input_tokens),
			cache_write_tokens: n(u.cache_creation_input_tokens)
		}
	};
}

/** @param {any} details */
const refusalText = (details) =>
	'Claude declined this request' + (details?.category ? ' (' + details.category + ')' : '') + '.';

/**
 * Finished content blocks -> the loop's turn. The blocks ride along on the first tool call (`extra.anthropic`)
 * so the next request can send the turn back exactly as it was written.
 * @param {any[]} blocks @param {string|null} stop @param {any} [details]
 * @returns {{content: string, toolCalls: {id: string, name: string, arguments: string, extra?: any}[], finishReason: string|null, fromText: boolean}}
 */
export function turnOf(blocks, stop, details) {
	const clean = blocks.filter((b) => b && (b.type !== 'text' || b.text));
	let content = clean
		.filter((b) => b.type === 'text')
		.map((b) => b.text)
		.join('');
	// a refusal runs nothing, and a turn cut at the token limit may hold half a call
	const uses =
		stop === 'refusal'
			? []
			: clean.filter((b) => b.type === 'tool_use' && !(stop === 'max_tokens' && b.cut));
	const toolCalls = uses.map((b) => ({
		id: String(b.id || ''),
		name: String(b.name || ''),
		arguments: JSON.stringify(b.input ?? {})
	}));
	if (toolCalls.length) {
		const keep = clean
			.filter((b) => b.type !== 'tool_use' || uses.includes(b))
			.map(({ cut: _c, ...b }) => b);
		/** @type {any} */ (toolCalls[0]).extra = { anthropic: { content: keep } };
	}
	if (stop === 'refusal' && !content.trim()) content = refusalText(details);
	return { content, toolCalls, finishReason: finishOf(stop), fromText: false };
}

/** a whole (unstreamed) message -> the loop's turn @param {any} json */
export function turnOfMessage(json) {
	const blocks = Array.isArray(json?.content) ? json.content : [];
	return {
		...turnOf(blocks, json?.stop_reason ?? null, json?.stop_details),
		thinking: blocks
			.filter((/** @type {any} */ b) => b.type === 'thinking')
			.map((/** @type {any} */ b) => b.thinking || '')
			.join('')
	};
}

/**
 * The stream, one event at a time. `event(json)` returns what the caller shows: `{text}` or `{thinking}` for a
 * delta, `{tool: true}` when a tool call starts, null otherwise (ping, signatures, starts and stops). An `error`
 * event throws `{status, body}`-shaped data through `onError`'s return: the caller raises its own error class.
 * @returns {{event: (json: any) => ({text?: string, thinking?: string, tool?: boolean, error?: {status: number, body: string}}|null), turn: () => ReturnType<typeof turnOf>, usage: () => any, head: () => {id?: string, model?: string}, stop: () => string|null}}
 */
export function anthropicStream() {
	/** @type {any[]} */
	const blocks = [];
	/** partial tool input, by block index @type {Map<number, string>} */
	const partial = new Map();
	/** @type {any} */
	let usage = null;
	/** @type {{id?: string, model?: string}} */
	let head = {};
	/** @type {string|null} */
	let stop = null;
	/** @type {any} */
	let details = null;
	return {
		event(json) {
			if (!json || typeof json !== 'object') return null;
			switch (json.type) {
				case 'message_start': {
					const m = json.message || {};
					head = { id: m.id, model: m.model };
					if (m.usage) usage = { ...m.usage };
					return null;
				}
				case 'content_block_start': {
					const b = json.content_block || {};
					const i = Number(json.index) || 0;
					if (b.type === 'tool_use') {
						blocks[i] = {
							type: 'tool_use',
							id: b.id,
							name: b.name,
							input: b.input && Object.keys(b.input).length ? b.input : {}
						};
						partial.set(i, '');
						return { tool: true };
					}
					if (b.type === 'text') blocks[i] = { type: 'text', text: b.text || '' };
					else if (b.type === 'thinking')
						blocks[i] = {
							type: 'thinking',
							thinking: b.thinking || '',
							signature: b.signature || ''
						};
					else blocks[i] = { ...b }; // redacted_thinking and anything newer: kept whole, sent back whole
					return null;
				}
				case 'content_block_delta': {
					const b = blocks[Number(json.index) || 0];
					const d = json.delta || {};
					if (!b) return null;
					if (d.type === 'text_delta' && typeof d.text === 'string') {
						b.text = (b.text || '') + d.text;
						return d.text ? { text: d.text } : null;
					}
					if (d.type === 'thinking_delta' && typeof d.thinking === 'string') {
						b.thinking = (b.thinking || '') + d.thinking;
						return d.thinking ? { thinking: d.thinking } : null;
					}
					if (d.type === 'signature_delta' && typeof d.signature === 'string')
						b.signature = (b.signature || '') + d.signature;
					else if (d.type === 'input_json_delta' && typeof d.partial_json === 'string')
						partial.set(
							Number(json.index) || 0,
							(partial.get(Number(json.index) || 0) || '') + d.partial_json
						);
					return null;
				}
				case 'content_block_stop': {
					const i = Number(json.index) || 0;
					const b = blocks[i];
					if (b?.type === 'tool_use' && partial.get(i)) {
						try {
							b.input = JSON.parse(/** @type {string} */ (partial.get(i)));
						} catch {
							b.cut = true;
						}
						partial.delete(i);
					}
					return null;
				}
				case 'message_delta': {
					if (json.delta?.stop_reason) stop = json.delta.stop_reason;
					if (json.delta?.stop_details) details = json.delta.stop_details;
					// output_tokens here is the running total, not a step
					if (json.usage) usage = { ...(usage || {}), ...json.usage };
					return null;
				}
				case 'error': {
					const type = String(json.error?.type || '');
					return { error: { status: streamErrorStatus(type), body: JSON.stringify(json) } };
				}
				default:
					return null; // ping, message_stop, event types added later
			}
		},
		turn() {
			// a call whose input never closed (the stream ended inside it) is half a call
			for (const [i, s] of partial) if (s && blocks[i]) blocks[i].cut = true;
			return turnOf(blocks.filter(Boolean), stop, details);
		},
		usage: () => usageOf(usage),
		head: () => head,
		stop: () => stop
	};
}

/** GET /models answer -> ids, newest first as the API lists them @param {any} json @returns {string[]|null} */
export function modelIds(json) {
	if (!Array.isArray(json?.data)) return null;
	return json.data
		.map((/** @type {any} */ m) => String(m?.id || ''))
		.filter(Boolean)
		.slice(0, 500);
}
