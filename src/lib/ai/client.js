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
// sk3-int: the error half lives in a leaf so the boot paths that only NAME an AI error (stt.js, in the
// play boot) stop pulling this whole client in; re-exported, so every import of client.js is unchanged
import { AiHttpError, AiRedirectError, TEST_TIMEOUT_MS, describeAiError } from './aiErrors.js';
export { AiHttpError, AiRedirectError, TEST_TIMEOUT_MS, serverErrorHint, describeAiError } from './aiErrors.js';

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
 * @param {(text: string) => void} [opts.onDelta]
 * @param {(text: string) => void} [opts.onReasoning]
 * @param {AbortSignal} [opts.signal]
 * @param {boolean} [opts.stream] set false to use a plain (non-SSE) completion — some
 *   self-hosted servers only parse tool calls correctly when NOT streaming
 * @returns {Promise<{content: string, toolCalls: ToolCall[], finishReason: string|null, fromText: boolean}>}
 */
export async function chatOnce({ config, messages, tools, onDelta, onReasoning, signal, stream = true }) {
	/** @type {any} */
	const body = { model: config.model, messages: wireMessages(messages), stream };
	if (typeof config.temperature === 'number') body.temperature = config.temperature;
	if (tools && tools.length) {
		body.tools = tools;
		body.tool_choice = 'auto';
	}

	const res = await keyedFetch(config, endpoint(config, '/chat/completions'), {
		method: 'POST',
		body: JSON.stringify(body),
		signal
	});

	if (!res.ok) {
		const text = await res.text().catch(() => '');
		throw new AiHttpError(res.status, text);
	}

	if (!stream) {
		/** @type {any} */
		const json = await res.json();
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
		const settled = finalizeTurn(String(message.content || ''), rawCalls, tools);
		// no SSE, so feed the whole visible answer at once
		if (onDelta && settled.content) onDelta(settled.content);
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
		if (!onDelta) return;
		const upto = visiblePrefixLength(content, final);
		if (upto > emitted) {
			onDelta(content.slice(emitted, upto));
			emitted = upto;
		}
	};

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
		const choice = json.choices && json.choices[0];
		if (!choice) return;
		const delta = choice.delta || {};
		const reasoning = delta.reasoning_content ?? delta.reasoning;
		if (typeof reasoning === 'string' && reasoning && onReasoning) onReasoning(reasoning);
		if (typeof delta.content === 'string' && delta.content) {
			content += delta.content;
			flushVisible(false);
		}
		if (Array.isArray(delta.tool_calls)) {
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
		try {
			reader.cancel();
		} catch {}
	}

	const calls = [...toolCalls.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v);
	return { ...finalizeTurn(content, calls, tools), finishReason };
}

/** @param {any[]} [tools] @returns {string[]} */
function toolNames(tools) {
	return (tools || []).map((/** @type {any} */ t) => t?.function?.name).filter(Boolean);
}

/**
 * Settle one turn: when the server produced no tool_calls but the TEXT carries one
 * (endpoint without a tool-call parser), recover it and strip the markup.
 * @param {string} content @param {ToolCall[]} calls @param {any[]} [tools]
 * @returns {{content: string, toolCalls: ToolCall[], fromText: boolean}}
 */
function finalizeTurn(content, calls, tools) {
	if (!calls.length && content) {
		const recovered = parseTextToolCalls(content, toolNames(tools));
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
 */
function turnUnusable(content, calls, tools) {
	if (!content.trim() && !calls.length) return true;
	const known = toolNames(tools);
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
 * @param {any[]} opts.tools
 * @param {(name: string, args: any) => Promise<any>} opts.executeTool
 * @param {(text: string) => void} [opts.onDelta]
 * @param {(text: string) => void} [opts.onReasoning]
 * @param {(text: string) => void} [opts.onTurnText] settled text for this turn, with any
 *   text-mode tool-call markup stripped — lets the UI correct what onDelta streamed
 * @param {(name: string, args: any) => void} [opts.onToolStart]
 * @param {(name: string, result: any) => void} [opts.onToolResult]
 * @param {(text: string) => void} [opts.onNotice] non-fatal diagnostics for the UI
 * @param {AbortSignal} [opts.signal]
 * @param {number} [opts.maxIterations]
 * @returns {Promise<{content: string, iterations: number, toolRuns: number}>}
 */
export async function runChat({
	config,
	messages,
	tools,
	executeTool,
	onDelta,
	onReasoning,
	onTurnText,
	onToolStart,
	onToolResult,
	onNotice,
	signal,
	maxIterations = 12
}) {
	let toolRuns = 0;
	let finalContent = '';
	let stream = !streamingDisabled(config);
	let i = 0;
	for (; i < maxIterations; i++) {
		let turn = await chatOnce({ config, messages, tools, onDelta, onReasoning, signal, stream });
		// Streamed turn came back unusable? The endpoint's streaming tool-call parser
		// is mismatched — redo this turn unstreamed and stay unstreamed from here.
		if (stream && turnUnusable(turn.content, turn.toolCalls, tools)) {
			stream = false;
			brokenStreaming.add(providerKey(config));
			// drop the dead turn's bubble FIRST — onTurnText only rewrites the LAST
			// message, and a notice pushed ahead of it would shadow the bubble
			if (onTurnText) onTurnText('');
			if (onNotice) onNotice('Streamed tool calls came back empty — retrying without streaming');
			turn = await chatOnce({ config, messages, tools, onDelta, onReasoning, signal, stream });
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
				if (onToolResult) onToolResult(call.name, errResult);
				continue;
			}
			if (onToolStart) onToolStart(call.name, args);
			let result;
			try {
				result = await executeTool(call.name, args);
			} catch (err) {
				result = { error: err instanceof Error ? err.message : String(err) };
			}
			toolRuns++;
			messages.push({
				role: 'tool',
				tool_call_id: call.id || 'call_' + i + '_' + call.name,
				name: call.name,
				content: JSON.stringify(result ?? { ok: true })
			});
			if (onToolResult) onToolResult(call.name, result);
		}
	}
	return { content: finalContent, iterations: i, toolRuns };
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
		const res = await keyedFetch(config, endpoint(config, '/chat/completions'), {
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
