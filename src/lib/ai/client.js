// OpenAI-compatible chat client (roadmap #10, A2). Plain fetch, no SDK — keeps the
// bundle light and works against Grok, Gemini's OpenAI-compat layer and any vLLM /
// OpenAI-compatible endpoint. Handles SSE streaming + the tool-call agent loop.
//
// CORS note: this runs in the browser. Gemini's OpenAI-compat endpoint and vLLM
// (started with `--allowed-origins`) accept browser origins; a self-hosted server that
// does NOT set CORS headers fails with a network/TypeError — the same one a bad
// certificate or a closed port gives. There is no proxy fallback (static app):
// Test connection tells them apart (diagnoseNetwork), describeAiError() says it plainly.

import { parseTextToolCalls, visiblePrefixLength } from './toolCallText.js';
import { normalizeEndpointUrl, CHAT_TAILS, serverKind, corsBlockedMessage, isPrivateHost, PRIVATE_NETWORK_HINT } from './url.js'; // fix-batch-2: a leaf
import { wireMessages } from './visionParts.js'; // 73 AI2: a leaf
import { requestParts, rawRequest, addUsageExtras, addToolRun } from './chatActionsRun.js'; // 197-chat-actions: a leaf
// the assistant takes these through this file, so the leaf has one importer and no file of its own
export { thinkingLabel, trimRawRequests, sentRowOf, cutTranscript, rowPictures } from './chatActionsRun.js';
// sk3-int: the error half lives in a leaf so the boot paths that only NAME an AI error (stt.js, in the
// play boot) stop pulling this whole client in; re-exported, so every import of client.js is unchanged
import { AiHttpError, AiRedirectError, TEST_TIMEOUT_MS, describeAiError } from './aiErrors.js';
export { AiHttpError, AiIdleTimeout, AiRedirectError, TEST_TIMEOUT_MS, serverErrorHint, describeAiError, explainAiError } from './aiErrors.js';
import { AiIdleTimeout } from './aiErrors.js';
import { thinkingBody, idleMs, rateWaitMs, addUsage, RATE_RETRIES, IDLE_SOFT_MS, LARGE_REQUEST_TOKENS } from './chatWaitCore.js';
import { redactRaw, mapProviderError } from './errorMap.js'; // 197-chat-wait: off the boot, see its head
import { setErrorMapper } from './aiErrors.js';
// 197-anthropic-provider: the one provider that is not OpenAI-shaped on the wire (static: same chunk as this client)
import { isAnthropic } from './anthropicWire.js';
import { anthropicCall, anthropicModels, anthropicProbe } from './anthropicCall.js';
setErrorMapper(mapProviderError);

/**
 * @typedef {import('./providers.js').AiProviderConfig} AiProviderConfig
 * @typedef {{role: string, content?: string|any[]|null, tool_calls?: any[], tool_call_id?: string, name?: string}} ChatMessage
 * @typedef {{id: string, name: string, arguments: string, extra?: any}} ToolCall
 */
// ToolCall.extra = provider extras that MUST be echoed back when the assistant turn is
// replayed. Gemini's OpenAI-compat layer attaches `extra_content.google.thought_signature`
// to each tool call and 400s ("missing thought_signature" / "function_response.name")
// if the replayed tool_calls drop it.

/** @param {AiProviderConfig} config @param {string} path */
function endpoint(config, path) {
	// fix-batch-2 B1: a config saved before the shared URL rule (no scheme, a pasted tail)
	// still calls the right address
	return normalizeEndpointUrl(config.baseUrl, { tails: CHAT_TAILS }) + path;
}

/** Providers whose STREAMING tool calls proved unusable this session (see
 * runChat) — keyed by id so the next prompt skips straight to non-streaming.
 * @type {Set<string>} */
const brokenStreaming = new Set();
/** 197-chat-wait: providers that refused `stream_options` (usage in the stream) — asked without it from then on
 * @type {Set<string>} */
const noStreamUsage = new Set();

/** @param {AiProviderConfig} config */
function providerKey(config) {
	return config.id || config.baseUrl + '|' + config.model;
}

/** @param {AiProviderConfig} config @returns {boolean} */
export function streamingDisabled(config) {
	return config.stream === false || brokenStreaming.has(providerKey(config));
}

/** @param {AiProviderConfig} config */
function authHeaders(config) {
	/** @type {Record<string,string>} */
	const h = { 'Content-Type': 'application/json' };
	if (config.apiKey) h['Authorization'] = 'Bearer ' + config.apiKey;
	return h;
}

/** how long an error response's body is read before the status alone is the error */
const ERROR_BODY_MS = 3000;

/**
 * provider-redirect: the init of a provider request. One that carries the key never follows a
 * redirect: `redirect: 'manual'` stops at the redirect (the browser sends nothing on) and hands back
 * an opaque-redirect answer, which `keyedFetch` turns into AiRedirectError. `manual` and not `error`,
 * because `error` rejects with the same TypeError as CORS or a closed port and the message could not
 * say a redirect was refused. A request without a key is unchanged (it follows, as before).
 * Exported for the unit rows.
 * @param {AiProviderConfig} config @param {RequestInit} [init] @returns {RequestInit}
 */
export function providerInit(config, init = {}) {
	return config.apiKey ? { ...init, redirect: 'manual' } : init;
}

/**
 * fetch for every provider request of this client (the only caller of authHeaders).
 * @param {AiProviderConfig} config @param {string} url @param {RequestInit} [init]
 */
async function keyedFetch(config, url, init = {}) {
	const res = await fetch(url, providerInit(config, { ...init, headers: authHeaders(config) }));
	if (res.type === 'opaqueredirect') {
		let host = '';
		try {
			host = new URL(url).host;
		} catch {
			/* the message names "the server" */
		}
		throw new AiRedirectError(host);
	}
	return res;
}

/**
 * One streamed chat-completions call. Accumulates assistant text (via onDelta) and
 * tool_calls (index-keyed — providers stream `function.arguments` in fragments).
 * Also accumulates `reasoning`/`reasoning_content` deltas (thinking models served by
 * vLLM/Ollama with a reasoning parser) — those are NOT chat content and never go back
 * into the transcript; they only drive a "thinking" indicator via onReasoning.
 *
 * When the server returns no tool_calls but the text CONTAINS a tool call (a
 * self-hosted endpoint without `--tool-call-parser`), the call is recovered from the
 * text and `fromText` is set — see toolCallText.js.
 * @param {Object} opts
 * @param {AiProviderConfig} opts.config
 * @param {ChatMessage[]} opts.messages
 * @param {any[]} [opts.tools]
 * @param {string[]} [opts.known] every tool name that exists, when `tools` lists only some (197 chat-compact)
 * @param {(text: string) => void} [opts.onDelta]
 * @param {(text: string) => void} [opts.onReasoning]
 * @param {AbortSignal} [opts.signal]
 * @param {(phase: 'sent'|'thinking'|'streaming'|'quiet', more?: object) => void} [opts.onPhase] 197-chat-wait: what
 *   the request waits on ('sent' carries idleMs and, for a large request, tokens; 'quiet' = nothing for 30 s)
 * @param {{keepWaiting?: (() => void) | null}} [opts.control] 197-chat-wait: while the request runs, keepWaiting()
 *   starts its silence clock again (the person pressed "Keep waiting")
 * @param {import('./chatWaitCore.js').ReplyStats & {t0?: number}} [opts.stats] 197-chat-wait: usage and the
 *   time of the first byte are added to it
 * @param {{content: string}} [opts.kept] 197-chat-wait: the visible text so far, also when the call throws (Stop,
 *   a dropped connection) — the caller keeps it
 * @param {boolean} [opts.stream] set false to use a plain (non-SSE) completion — some
 *   self-hosted servers only parse tool calls correctly when NOT streaming
 * @returns {Promise<{content: string, toolCalls: ToolCall[], finishReason: string|null, fromText: boolean}>}
 */
export async function chatOnce(opts) {
	const { config, signal, stream = true } = opts;
	// 197-chat-wait: THE IDLE WAIT. A limit never cuts a model off mid-thinking: the clock is the time since the LAST
	// byte (a token, a reasoning delta, an SSE keepalive: any chunk at all) and every byte starts it again; the total
	// time has no limit. After IDLE_SOFT_MS of silence the caller is told ('quiet': the chat offers Keep waiting /
	// Stop / Switch model); after the provider's wait (default 3:00, 0 = for ever) the request is given up. An
	// unstreamed call sends nothing before its whole answer, so its wait is three times as long.
	const hardMs = idleMs(config) * (stream ? 1 : 3);
	const inner = new AbortController();
	const onOuter = () => inner.abort(signal?.reason);
	if (signal?.aborted) onOuter();
	else signal?.addEventListener('abort', onOuter, { once: true });
	let timedOut = false;
	let anyByte = false;
	let quiet = false;
	let lastByte = Date.now();
	/** @type {any} */
	let shown = 'sent';
	/** @type {any} */
	let soft = null;
	/** @type {any} */
	let hard = null;
	/** @param {any} phase @param {object} [more] */
	const phase = (phase, more) => {
		shown = phase;
		if (opts.onPhase) opts.onPhase(phase, phase === 'sent' ? { ...more, idleMs: hardMs } : more);
	};
	// one timer each, set again only when it fires early: a byte costs one Date.now(), not two timers
	const softOn = !hardMs || hardMs > IDLE_SOFT_MS;
	const armSoft = (ms = IDLE_SOFT_MS) => {
		soft = setTimeout(() => {
			const left = lastByte + IDLE_SOFT_MS - Date.now();
			if (left > 0) return armSoft(left);
			quiet = true;
			if (opts.onPhase)
				opts.onPhase('quiet', { idleSince: lastByte, until: hardMs ? lastByte + hardMs : undefined, started: anyByte });
		}, ms);
	};
	const armHard = (/** @type {number} */ ms) => {
		hard = setTimeout(() => {
			const left = lastByte + hardMs - Date.now();
			if (left > 0) return armHard(left);
			timedOut = true;
			inner.abort();
		}, ms);
	};
	/** anything arrived (or the person said "keep waiting"): the silence starts again */
	const alive = () => {
		lastByte = Date.now();
		if (!quiet) return;
		quiet = false;
		if (opts.onPhase) opts.onPhase(shown, shown === 'sent' ? { idleMs: hardMs } : {});
		if (softOn) armSoft();
	};
	let firstAt = 0;
	const gotByte = () => {
		anyByte = true;
		if (!firstAt) firstAt = Date.now();
		if (opts.stats && opts.stats.firstMs === null) opts.stats.firstMs = Date.now() - (opts.stats.t0 ?? Date.now());
		alive();
	};
	if (softOn) armSoft();
	if (hardMs) armHard(hardMs);
	if (opts.control) opts.control.keepWaiting = alive;
	try {
		return await chatCall({ ...opts, onPhase: phase }, inner.signal, gotByte);
	} catch (err) {
		if (timedOut && !signal?.aborted) throw new AiIdleTimeout(hardMs, anyByte);
		throw err;
	} finally {
		clearTimeout(soft);
		clearTimeout(hard);
		// 197-chat-actions: how long the answer took to arrive once it had started (tokens a second)
		if (opts.stats && firstAt) opts.stats.streamMs = (opts.stats.streamMs ?? 0) + (Date.now() - firstAt);
		if (opts.control) opts.control.keepWaiting = null;
		signal?.removeEventListener('abort', onOuter);
	}
}

/** 197-anthropic-provider: a chat that moved here from the Anthropic provider still carries that model's own
 * blocks (thinking, signatures) on its tool calls; they mean nothing to another provider and do not travel
 * @param {any[]} messages @returns {any[]} */
function foreignExtrasOut(messages) {
	if (!messages.some((m) => m?.tool_calls?.some?.((/** @type {any} */ c) => c?.extra_content?.anthropic))) return messages;
	return messages.map((m) =>
		Array.isArray(m?.tool_calls)
			? {
					...m,
					tool_calls: m.tool_calls.map((/** @type {any} */ c) => {
						if (!c?.extra_content?.anthropic) return c;
						const { anthropic: _a, ...rest } = c.extra_content;
						const { extra_content: _e, ...call } = c;
						return Object.keys(rest).length ? { ...call, extra_content: rest } : call;
					})
				}
			: m
	);
}

/** one request, under chatOnce's first-byte wait @param {any} opts @param {AbortSignal} signal @param {() => void} gotByte
 * @returns {Promise<{content: string, toolCalls: ToolCall[], finishReason: string|null, fromText: boolean}>} */
async function chatCall(opts, signal, gotByte) {
	if (isAnthropic(opts.config)) return anthropicCall(opts, signal, gotByte);
	const { config, messages, tools, known, onDelta, onReasoning, onPhase, stats, kept, stream = true } = opts;
	/** @type {any} */
	const body = { model: config.model, messages: wireMessages(foreignExtrasOut(messages)), stream, ...thinkingBody(config) };
	if (typeof config.temperature === 'number') body.temperature = config.temperature;
	if (stream && !noStreamUsage.has(providerKey(config))) body.stream_options = { include_usage: true };
	if (tools && tools.length) {
		body.tools = tools;
		body.tool_choice = 'auto';
	}

	if (stats) {
		// 197-chat-actions: what the prompt's first request weighed by part, and the newest request as plain JSON
		// (no headers, so no key; pictures as their size) for the Raw panel
		if (!stats.sent) stats.sent = requestParts(body, stats.sceneChars);
		const shown = rawRequest(body, redactRaw);
		stats.rawRequest = shown.request;
		stats.rawTools = shown.tools;
	}
	const wire = JSON.stringify(body);
	// a rough size, four characters a token: only to warn that a big request takes a thinking model a while
	const tokens = Math.round(wire.length / 4);
	if (onPhase) onPhase('sent', tokens >= LARGE_REQUEST_TOKENS ? { tokens } : undefined);
	const res = await keyedFetch(config, endpoint(config, '/chat/completions'), {
		method: 'POST',
		body: wire,
		signal
	});
	if (stats) stats.status = res.status;

	if (!res.ok) {
		// an error status is the answer, whatever the body does: a body that never ends (an error sent as an open
		// event stream) is read for 3 s at most, so the error shows at once and never as "thinking" for ever
		const text = await Promise.race([res.text().catch(() => ''), new Promise((r) => setTimeout(() => r(''), ERROR_BODY_MS))]);
		gotByte();
		// a server that does not know stream_options: ask again without it, and never with it again this session
		if (res.status === 400 && body.stream_options && /stream_options|include_usage/i.test(text)) {
			noStreamUsage.add(providerKey(config));
			return chatCall(opts, signal, gotByte);
		}
		if (stats) stats.raw = redactRaw(text);
		const error = new AiHttpError(res.status, text);
		error.retryAfter = res.headers?.get?.('retry-after') ?? null;
		throw error;
	}

	if (!stream) {
		/** @type {any} */
		const json = await res.json();
		gotByte();
		if (stats) {
			addUsage(stats, json.usage);
			addUsageExtras(stats, json.usage);
			stats.finish = json.choices?.[0]?.finish_reason ?? null;
			stats.raw = redactRaw({ id: json.id, model: json.model, finish_reason: json.choices?.[0]?.finish_reason ?? null, usage: json.usage ?? null });
		}
		const message = (json.choices && json.choices[0] && json.choices[0].message) || {};
		const reasoning = message.reasoning_content ?? message.reasoning;
		if (typeof reasoning === 'string' && reasoning && onReasoning) onReasoning(reasoning);
		const rawCalls = Array.isArray(message.tool_calls)
			? message.tool_calls.map((/** @type {any} */ c) => ({
					id: c.id || '',
					name: (c.function && c.function.name) || '',
					arguments: (c.function && c.function.arguments) || '',
					extra: c.extra_content
				}))
			: [];
		const settled = finalizeTurn(String(message.content || ''), rawCalls, tools, known);
		// no SSE, so feed the whole visible answer at once
		if (onDelta && settled.content) onDelta(settled.content);
		if (kept) kept.content = settled.content;
		const finish = (json.choices && json.choices[0] && json.choices[0].finish_reason) || null;
		return { ...settled, finishReason: finish };
	}

	const body_ = res.body;
	if (!body_) throw new AiHttpError(res.status, 'empty response body');
	const reader = body_.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	let content = '';
	let finishReason = /** @type {string|null} */ (null);
	/** @type {Map<number, ToolCall>} */
	const toolCalls = new Map();

	// Stream text out only up to the first tool-call marker (and hold back a possible
	// partial marker), so raw `<tool_call>` markup never flashes in the transcript.
	let emitted = 0;
	/** @param {boolean} final */
	const flushVisible = (final) => {
		if (!onDelta && !kept) return;
		const upto = visiblePrefixLength(content, final);
		if (upto > emitted) {
			if (onDelta) onDelta(content.slice(emitted, upto));
			emitted = upto;
			if (kept) kept.content = content.slice(0, emitted);
		}
	};
	/** the LAST usage object of the stream (some servers repeat a running total on every chunk) @type {any} */
	let usage = null;
	/** the last chunk's id and model, for the Details view @type {{id?: string, model?: string}} */
	let head = {};
	let errRaw = false;

	/** @param {string} payload */
	const handlePayload = (payload) => {
		if (payload === '[DONE]') return;
		/** @type {any} */
		let json;
		try {
			json = JSON.parse(payload);
		} catch {
			return; // skip partial/keepalive lines
		}
		if (json.usage) usage = json.usage;
		if (json.id || json.model) head = { id: json.id, model: json.model };
		// an error sent INSIDE a 200 stream ({"error": {...}} as a data line, or after `event: error`): it ends the
		// reply as that error (the text so far is kept by the caller), never as a silent end
		if (json.error || (json.type === 'error' && json.message)) {
			const e = json.error && typeof json.error === 'object' ? json.error : json;
			const code = Number(e.code ?? e.status_code ?? json.code ?? json.status);
			const status = code >= 400 && code <= 599 ? code : /overloaded|unavailable/i.test(String(e.type ?? e.status ?? e.code ?? '')) ? 503 : 500;
			if (stats) {
				stats.status = status;
				stats.raw = redactRaw(json);
				errRaw = true;
			}
			const error = new AiHttpError(status, payload);
			error.inStream = true;
			throw error;
		}
		const choice = json.choices && json.choices[0];
		if (!choice) return;
		const delta = choice.delta || {};
		const reasoning = delta.reasoning_content ?? delta.reasoning;
		if (typeof reasoning === 'string' && reasoning) {
			if (onPhase) onPhase('thinking');
			if (onReasoning) onReasoning(reasoning);
		}
		if (typeof delta.content === 'string' && delta.content) {
			if (onPhase) onPhase('streaming');
			content += delta.content;
			flushVisible(false);
		}
		if (Array.isArray(delta.tool_calls)) {
			if (onPhase && delta.tool_calls.length) onPhase('streaming');
			for (const tc of delta.tool_calls) {
				const idx = typeof tc.index === 'number' ? tc.index : toolCalls.size;
				const existing = toolCalls.get(idx) || { id: '', name: '', arguments: '' };
				if (tc.id) existing.id = tc.id;
				if (tc.extra_content) existing.extra = tc.extra_content;
				if (tc.function) {
					if (tc.function.name) existing.name = tc.function.name;
					if (typeof tc.function.arguments === 'string') existing.arguments += tc.function.arguments;
				}
				toolCalls.set(idx, existing);
			}
		}
		if (choice.finish_reason) finishReason = choice.finish_reason;
	};

	try {
		for (;;) {
			const { done, value } = await reader.read();
			gotByte();
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			let nl;
			while ((nl = buffer.indexOf('\n')) >= 0) {
				const line = buffer.slice(0, nl).trim();
				buffer = buffer.slice(nl + 1);
				if (line.startsWith('data:')) handlePayload(line.slice(5).trim());
			}
		}
		// flush any trailing buffered line
		const tail = buffer.trim();
		if (tail.startsWith('data:')) handlePayload(tail.slice(5).trim());
		flushVisible(true);
	} finally {
		if (stats) {
			addUsage(stats, usage);
			addUsageExtras(stats, usage);
			stats.finish = finishReason;
			if (!errRaw) stats.raw = redactRaw({ ...head, finish_reason: finishReason, usage });
		}
		try {
			// a rejected cancel (the stream already errored by Stop) is not an unhandled rejection
			Promise.resolve(reader.cancel()).catch(() => {});
		} catch {}
	}

	const calls = [...toolCalls.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
	return { ...finalizeTurn(content, calls, tools, known), finishReason };
}

/** 197-anthropic-provider: a 429 that waiting cannot cure (the account's spend limit) is not asked again
 * @param {AiHttpError} err */
function noRetry(err) {
	return /enforced_spend_limit_reached|spend limit/i.test(err.body || '');
}

/** @param {any[]} [tools] @returns {string[]} */
function toolNames(tools) {
	return (tools || []).map((/** @type {any} */ t) => t?.function?.name).filter(Boolean);
}

/**
 * Settle one turn: when the server produced no tool_calls but the TEXT carries one
 * (endpoint without a tool-call parser), recover it and strip the markup.
 * @param {string} content @param {ToolCall[]} calls @param {any[]} [tools] @param {string[]} [known]
 * @returns {{content: string, toolCalls: ToolCall[], fromText: boolean}}
 */
function finalizeTurn(content, calls, tools, known) {
	if (!calls.length && content) {
		const recovered = parseTextToolCalls(content, known ?? toolNames(tools));
		if (recovered.calls.length) {
			return { content: recovered.text, toolCalls: recovered.calls, fromText: true };
		}
	}
	return { content, toolCalls: calls, fromText: false };
}

/**
 * Did this turn come back useless? Two shapes seen from self-hosted servers whose
 * STREAMING tool-call parser doesn't match the model's format (vLLM 0.26 + Qwen3.5):
 * the whole turn arrives empty, or a tool call arrives with an invented name and NO
 * arguments (the parser swallowed the real call). Non-streaming is unaffected, so the
 * turn is worth one retry. An unknown name WITH arguments is repairable — not this.
 * @param {string} content @param {ToolCall[]} calls @param {any[]} [tools]
 * @param {string[]} [all] every name that exists when the list is short: a real tool called with no arguments
 *   (play_mode {}) is a call, not a swallowed one
 */
function turnUnusable(content, calls, tools, all) {
	if (!content.trim() && !calls.length) return true;
	const known = all ?? toolNames(tools);
	return calls.some((c) => {
		const args = (c.arguments || '').trim();
		return !known.includes(c.name) && (!args || args === '{}');
	});
}

/**
 * The tool-call agent loop: call the model, run any tool calls, feed results back,
 * repeat until a plain-text turn or the iteration cap.
 * @param {Object} opts
 * @param {AiProviderConfig} opts.config
 * @param {ChatMessage[]} opts.messages   seeded conversation (mutated: turns appended)
 * @param {any[] | (() => any[])} opts.tools the list, or a function read before each request (197 chat-compact:
 *   a short list grows by the tools the model asked about)
 * @param {string[]} [opts.known] every tool name that exists, when `tools` lists only some
 * @param {(name: string, args: any) => Promise<any>} opts.executeTool
 * @param {(text: string) => void} [opts.onDelta]
 * @param {(text: string) => void} [opts.onReasoning]
 * @param {(text: string) => void} [opts.onTurnText] settled text for this turn, with any
 *   text-mode tool-call markup stripped — lets the UI correct what onDelta streamed
 * @param {(name: string, args: any) => void} [opts.onToolStart]
 * @param {(name: string, result: any) => void} [opts.onToolResult]
 * @param {(text: string) => void} [opts.onNotice] non-fatal diagnostics for the UI
 * @param {(w: import('./chatWaitCore.js').WaitStep) => void} [opts.onPhase]
 *   197-chat-wait: what the prompt waits on right now (request sent / thinking / streaming / tool call / retry)
 * @param {{keepWaiting?: (() => void) | null}} [opts.control] 197-chat-wait: see chatOnce
 * @param {import('./chatWaitCore.js').ReplyStats & {t0?: number}} [opts.stats] 197-chat-wait: filled as the prompt runs,
 *   so the caller has it when the run throws too (Stop, an error)
 * @param {AbortSignal} [opts.signal]
 * @param {number} [opts.maxIterations]
 * @returns {Promise<{content: string, iterations: number, toolRuns: number}>}
 */
export async function runChat({
	config,
	messages,
	tools: toolList,
	known,
	executeTool,
	onDelta,
	onReasoning,
	onTurnText,
	onToolStart,
	onToolResult,
	onNotice,
	onPhase,
	control,
	stats,
	signal,
	maxIterations = 12
}) {
	let toolRuns = 0;
	let finalContent = '';
	let stream = !streamingDisabled(config);
	let i = 0;
	if (stats && stats.t0 === undefined) stats.t0 = Date.now();
	/** @type {string} */
	let lastPhase = '';
	/** @param {import('./chatWaitCore.js').WaitPhase} phase @param {object} [more] */
	const say = (phase, more) => {
		if (!onPhase || (phase === lastPhase && !more)) return;
		lastPhase = phase;
		onPhase({ phase, ...more });
	};
	/** One model call. A 429 waits (Retry-After, else 2 s then 6 s) and asks again, RATE_RETRIES times; text that
	 * arrived before the call broke (Stop, a dropped connection) goes into the transcript before the error leaves.
	 * @param {boolean} streamed @param {any[]|undefined} tools this turn's list (197 chat-compact: it can grow) */
	const callModel = async (streamed, tools) => {
		for (let attempt = 0; ; attempt++) {
			const kept = { content: '' };
			if (stats) stats.requests++;
			try {
				return await chatOnce({ config, messages, tools, known, onDelta, onReasoning, signal, stream: streamed, stats, kept, control, onPhase: say });
			} catch (err) {
				if (err instanceof AiHttpError && (err.status === 429 || err.status === 529) && !noRetry(err) && attempt < RATE_RETRIES) {
					if (stats) stats.retries++;
					const wait = rateWaitMs(err.retryAfter, attempt);
					say('retry', { until: Date.now() + wait, status: err.status });
					await abortableSleep(wait, signal);
					continue;
				}
				if (kept.content.trim()) messages.push({ role: 'assistant', content: kept.content });
				if (err instanceof AiHttpError) err.retried = attempt;
				throw err;
			}
		}
	};
	for (; i < maxIterations; i++) {
		const tools = typeof toolList === 'function' ? toolList() : toolList;
		let turn = await callModel(stream, tools);
		// Streamed turn came back unusable? The endpoint's streaming tool-call parser
		// is mismatched — redo this turn unstreamed and stay unstreamed from here.
		if (stream && turnUnusable(turn.content, turn.toolCalls, tools, known)) {
			stream = false;
			brokenStreaming.add(providerKey(config));
			// drop the dead turn's bubble FIRST — onTurnText only rewrites the LAST
			// message, and a notice pushed ahead of it would shadow the bubble
			if (onTurnText) onTurnText('');
			if (onNotice) onNotice('Streamed tool calls came back empty — retrying without streaming');
			turn = await callModel(stream, tools);
		}
		const { content, toolCalls, fromText } = turn;
		finalContent = content;
		// a text-mode call means onDelta may have streamed markup we've now stripped
		if (fromText && onTurnText) onTurnText(content);

		// Treat ANY accumulated tool calls as a tool turn even if finish_reason
		// isn't exactly 'tool_calls' (Gemini-compat is inconsistent here).
		if (!toolCalls.length) break;

		messages.push({
			role: 'assistant',
			content: content || null,
			tool_calls: toolCalls.map((c) => ({
				id: c.id || 'call_' + i + '_' + c.name,
				type: 'function',
				function: { name: c.name, arguments: c.arguments || '{}' },
				// echo provider extras verbatim (Gemini thought_signature — see ToolCall.extra)
				...(c.extra ? { extra_content: c.extra } : {})
			}))
		});

		for (const call of toolCalls) {
			/** @type {any} */
			let args = {};
			try {
				args = call.arguments ? JSON.parse(call.arguments) : {};
			} catch {
				const errResult = { error: 'invalid JSON arguments: ' + call.arguments };
				messages.push({
					role: 'tool',
					tool_call_id: call.id || 'call_' + i + '_' + call.name,
					name: call.name,
					content: JSON.stringify(errResult)
				});
				if (stats) stats.errors++;
				addToolRun(stats, call.name, false, 0);
				if (onToolResult) onToolResult(call.name, errResult);
				continue;
			}
			say('tool', { detail: call.name });
			if (onToolStart) onToolStart(call.name, args);
			let result;
			const toolAt = Date.now();
			try {
				result = await executeTool(call.name, args);
			} catch (err) {
				result = { error: err instanceof Error ? err.message : String(err) };
			}
			toolRuns++;
			if (stats) {
				stats.toolCalls++;
				const bad = !!(result && typeof result === 'object' && result.error);
				if (bad) stats.errors++;
				addToolRun(stats, call.name, !bad, Date.now() - toolAt);
			}
			messages.push({
				role: 'tool',
				tool_call_id: call.id || 'call_' + i + '_' + call.name,
				name: call.name,
				content: JSON.stringify(result ?? { ok: true })
			});
			if (onToolResult) onToolResult(call.name, result);
		}
		// 197-chat-wait: Stop during a tool call ends here — the finished calls and their results stay in the
		// transcript, and no further request is sent
		if (signal?.aborted) throw abortError();
	}
	return { content: finalContent, iterations: i, toolRuns };
}

function abortError() {
	const e = new Error('Cancelled');
	e.name = 'AbortError';
	return e;
}

/** a wait Stop ends at once @param {number} ms @param {AbortSignal} [signal] @returns {Promise<void>} */
function abortableSleep(ms, signal) {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) return reject(abortError());
		const onAbort = () => {
			clearTimeout(t);
			reject(abortError());
		};
		const t = setTimeout(() => {
			signal?.removeEventListener('abort', onAbort);
			resolve();
		}, ms);
		signal?.addEventListener('abort', onAbort, { once: true });
	});
}

/** The caller's signal plus a per-stage timeout. @param {AbortSignal} [signal] */
function stageSignal(signal) {
	const timeout = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(TEST_TIMEOUT_MS) : null;
	if (!signal) return timeout ?? undefined;
	if (!timeout) return signal;
	return typeof AbortSignal.any === 'function' ? AbortSignal.any([signal, timeout]) : signal;
}

/**
 * GET /models, keeping WHY it failed (listModels throws that away).
 * @param {AiProviderConfig} config @param {AbortSignal} [signal]
 * @returns {Promise<{models: string[]|null, error: unknown}>}
 */
async function fetchModels(config, signal) {
	if (isAnthropic(config)) return anthropicModels(config, signal);
	try {
		const res = await keyedFetch(config, endpoint(config, '/models'), { signal });
		if (!res.ok) return { models: null, error: new AiHttpError(res.status, await res.text().catch(() => '')) };
		/** @type {any} */
		const json = await res.json().catch(() => ({}));
		if (!Array.isArray(json.data)) return { models: null, error: null };
		const models = json.data
			.map((/** @type {any} */ m) => String(m.id || ''))
			// Gemini's compat layer prefixes ids with "models/" — normalize to what
			// the chat endpoint expects (matches providers.normalizeModel)
			.map((/** @type {string} */ id) => id.replace(/^models\//, ''))
			.filter(Boolean)
			.slice(0, 500);
		return { models, error: null };
	} catch (err) {
		return { models: null, error: err };
	}
}

/**
 * List the endpoint's models (GET /models — served by vLLM, Gemini's OpenAI-compat
 * layer, Grok, OpenAI alike). Returns null when the endpoint doesn't support it.
 * @param {AiProviderConfig} config
 * @param {AbortSignal} [signal]
 * @returns {Promise<string[]|null>}
 */
export async function listModels(config, signal) {
	return (await fetchModels(config, signal)).models;
}

/** A tiny completion against the configured model — the definitive "does this model
 * answer" check. fix-batch-2 B6: NO max_tokens (reasoning models reject it and thinking
 * models spend one token thinking and come back empty) — a 2xx is the answer.
 * @param {AiProviderConfig} config @param {AbortSignal} [signal]
 * @returns {Promise<{ok: boolean, detail: string}>} */
async function probeCompletion(config, signal) {
	try {
		const res = isAnthropic(config)
			? await anthropicProbe(config, stageSignal(signal))
			: await keyedFetch(config, endpoint(config, '/chat/completions'), {
					method: 'POST',
					body: JSON.stringify({
						model: config.model,
						messages: [{ role: 'user', content: 'Reply with OK.' }],
						stream: false
					}),
					signal: stageSignal(signal)
				});
		if (res.ok) return { ok: true, detail: 'Connected' };
		return { ok: false, detail: describeAiError(new AiHttpError(res.status, await res.text().catch(() => '')), config) };
	} catch (err) {
		if (isNetworkError(err)) return { ok: false, detail: await diagnoseNetwork(config, signal) };
		return { ok: false, detail: describeAiError(err, config) };
	}
}

/** @param {unknown} err */
function isNetworkError(err) {
	return err instanceof Error && err.name === 'TypeError';
}

/** @param {string} host */
function isLoopback(host) {
	return host === 'localhost' || host === '[::1]' || /^127\./.test(host);
}

/**
 * fix-batch-2 B2: a failed fetch is one TypeError whatever happened — CORS, a self-signed
 * certificate, DNS, a closed port, mixed content. A `no-cors` request to the same server
 * tells two of them apart: it RESOLVES when the server answered with valid TLS (so the
 * real failure was CORS), and fails when it could not be reached at all.
 * provider-cors-message (claude:9's conditions): the probe goes to the URL the person typed (not
 * /models), with no key, no headers, no cookies and no referrer, once per Test press; nothing about
 * the endpoint is logged. It must follow redirects: Fetch turns a no-cors request with any other
 * redirect mode into a network error, which read as "Could not reach" for every server. The words never claim more
 * than the probe proved: CORS only when it answered, never when it also failed.
 * provider-redirect: the probe carries no key, so following is safe, and it is never how a redirect
 * is found: a keyed request that met a redirect the page may read is AiRedirectError before this runs.
 * A redirect the page may NOT read (no Access-Control-Allow-Origin on it, or one on the preflight) is a
 * plain TypeError and lands here as CORS, which is what it is.
 * @param {AiProviderConfig} config @param {AbortSignal} [signal] @returns {Promise<string>}
 */
export async function diagnoseNetwork(config, signal) {
	const base = normalizeEndpointUrl(config.baseUrl, { tails: CHAT_TAILS });
	/** @type {URL} */
	let url;
	try {
		url = new URL(base);
	} catch {
		return 'The base URL is not a valid address';
	}
	const kind = serverKind(base);
	try {
		await fetch(base, probeInit(signal));
		return corsBlockedMessage(kind, !!config.apiKey);
	} catch (err) {
		if (err instanceof Error && err.name === 'AbortError') return 'Cancelled';
		if (err instanceof Error && err.name === 'TimeoutError') return 'No answer from ' + url.host + ' within ' + TEST_TIMEOUT_MS / 1000 + ' s';
	}
	const page = typeof location !== 'undefined' ? location : null;
	if ((page?.protocol ?? 'https:') === 'https:' && url.protocol === 'http:' && !isLoopback(url.hostname)) {
		return 'The browser blocks an http:// address on this https page — use https, or http://127.0.0.1 for a server on this computer';
	}
	const pageIsPublic = !page || !isPrivateHost(page.hostname);
	return (
		'Could not reach ' + url.host + ' — check the address, the port and that the server is running.' +
		(url.protocol === 'https:'
			? ' A self-signed certificate is refused: open ' + base + '/models in a new tab, accept it, then test again.'
			: '') +
		(pageIsPublic && isPrivateHost(url.hostname) ? PRIVATE_NETWORK_HINT : '')
	);
}

/**
 * The probe's whole request: no headers, no credentials, no referrer.
 * Exported for the unit row that holds claude:9's no-credentials condition.
 * @param {AbortSignal} [signal] @returns {RequestInit}
 */
export function probeInit(signal) {
	return {
		method: 'GET',
		mode: 'no-cors',
		credentials: 'omit',
		redirect: 'follow',
		referrerPolicy: 'no-referrer',
		cache: 'no-store',
		signal: stageSignal(signal)
	};
}

/**
 * Probe a provider config. Tries GET /models (also feeding the Settings model
 * suggestions), then validates the CONFIGURED model: listed -> good; not listed or
 * no list -> a completion decides (aliases like gemini-flash-latest may answer
 * without being listed). Every stage times out (TEST_TIMEOUT_MS).
 * @param {AiProviderConfig} config
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ok: boolean, detail: string, models: string[]|null, modelOk: boolean|null, modelDetail?: string}>}
 *   modelOk: true = the configured model is confirmed (listed or answered),
 *   false = it failed the probe (modelDetail says why), null = no model configured / nothing verifiable
 */
export async function testConnection(config, signal) {
	if (!config.baseUrl) return { ok: false, detail: 'No base URL set', models: null, modelOk: null };
	const { models, error } = await fetchModels(config, stageSignal(signal));
	const model = (config.model || '').trim();

	if (models) {
		if (!model) return { ok: true, detail: 'Connected — ' + models.length + ' models', models, modelOk: null };
		if (models.includes(model)) {
			return { ok: true, detail: 'Connected — ' + models.length + ' models', models, modelOk: true };
		}
		// not listed — an alias may still answer; let the completion decide (and keep its reason)
		const probe = await probeCompletion(config, signal);
		return {
			ok: true,
			detail: 'Connected — ' + models.length + ' models',
			models,
			modelOk: probe.ok,
			...(probe.ok ? {} : { modelDetail: probe.detail })
		};
	}

	// /models failed in a way that would fail the completion too: stop here with the reason
	if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
		return { ok: false, detail: describeAiError(error, config), models: null, modelOk: null };
	// provider-redirect: a keyed request stopped at a redirect; the completion would stop there too
	if (error instanceof AiRedirectError)
		return { ok: false, detail: describeAiError(error, config), models: null, modelOk: null };
	if (isNetworkError(error))
		return { ok: false, detail: await diagnoseNetwork(config, signal), models: null, modelOk: null };
	if (error instanceof AiHttpError && isKeyError(error))
		return { ok: false, detail: describeAiError(error, config), models: null, modelOk: null };

	// endpoint without /models — the completion probe is the whole test
	if (!model) {
		return {
			ok: false,
			detail: 'This endpoint lists no models — enter a model id, then test again',
			models: null,
			modelOk: null
		};
	}
	const probe = await probeCompletion(config, signal);
	return { ...probe, models: null, modelOk: probe.ok };
}

/** @param {AiHttpError} error */
function isKeyError(error) {
	if (error.status === 401 || error.status === 403) return true;
	return /API_KEY_INVALID|API key not valid/i.test(error.body || '');
}
