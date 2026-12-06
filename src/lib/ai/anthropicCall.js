// 197-anthropic-provider: one Messages API request, for the chat client (same contract as its OpenAI call:
// phases, deltas, kept text, stats, AiHttpError with retryAfter). The shapes live in anthropicWire.js.

import { AiHttpError, AiRedirectError } from './aiErrors.js';
import { addUsage, LARGE_REQUEST_TOKENS } from './chatWaitCore.js';
import { redactRaw } from './errorMap.js';
import { normalizeEndpointUrl, CHAT_TAILS } from './url.js';
import {
	ANTHROPIC_BASE_URL,
	anthropicHeaders,
	anthropicBody,
	anthropicStream,
	turnOfMessage,
	usageOf,
	finishOf,
	maxTokensLimit,
	isThinkingReplayRefusal,
	modelIds
} from './anthropicWire.js';

/**
 * provider-redirect: a request that carries the key never follows a redirect (as client.js keyedFetch):
 * `redirect: 'manual'` stops there and the opaque-redirect answer becomes AiRedirectError.
 * @param {any} config @param {string} url @param {RequestInit} init @returns {Promise<Response>}
 */
async function keyedAnthropicFetch(config, url, init) {
	const res = await fetch(url, config?.apiKey ? { ...init, redirect: 'manual' } : init);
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

/** the output cap a model answered with, for the session @type {Map<string, number>} */
const maxTokensFor = new Map();

/** @param {any} config @param {string} path */
export function anthropicUrl(config, path) {
	let base =
		normalizeEndpointUrl(config.baseUrl || ANTHROPIC_BASE_URL, {
			tails: [...CHAT_TAILS, '/messages']
		}) || ANTHROPIC_BASE_URL;
	// the bare host, as the console shows it: the API lives under /v1
	if (/^https?:\/\/[^/]+$/.test(base)) base += '/v1';
	return base + path;
}

/**
 * @param {any} opts chatOnce's options @param {AbortSignal} signal @param {() => void} gotByte
 * @param {{stripThinking?: boolean, again?: boolean}} [retry]
 * @returns {Promise<{content: string, toolCalls: any[], finishReason: string|null, fromText: boolean}>}
 */
export async function anthropicCall(opts, signal, gotByte, retry = {}) {
	const {
		config,
		messages,
		tools,
		onDelta,
		onReasoning,
		onPhase,
		stats,
		kept,
		stream = true
	} = opts;
	const body = anthropicBody({
		config,
		messages,
		tools,
		stream,
		maxTokens: maxTokensFor.get(config.model),
		stripThinking: retry.stripThinking
	});
	const wire = JSON.stringify(body);
	const tokens = Math.round(wire.length / 4);
	if (onPhase) onPhase('sent', tokens >= LARGE_REQUEST_TOKENS ? { tokens } : undefined);
	const res = await keyedAnthropicFetch(config, anthropicUrl(config, '/messages'), {
		method: 'POST',
		headers: anthropicHeaders(config),
		body: wire,
		signal
	});
	if (stats) stats.status = res.status;

	if (!res.ok) {
		const text = await res.text().catch(() => '');
		if (res.status === 400 && !retry.again) {
			// an older model with a smaller output cap: ask again inside it, and remember it
			const cap = maxTokensLimit(text);
			if (cap && cap < body.max_tokens) {
				maxTokensFor.set(config.model, cap);
				return anthropicCall(opts, signal, gotByte, { ...retry, again: true });
			}
			// thinking written in another conversation (another key, an edited chat): the turn is still good without it
			if (!retry.stripThinking && isThinkingReplayRefusal(400, text))
				return anthropicCall(opts, signal, gotByte, { stripThinking: true, again: true });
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
		const turn = turnOfMessage(json);
		if (stats) {
			addUsage(stats, usageOf(json.usage));
			stats.finish = turn.finishReason;
			stats.raw = redactRaw({
				id: json.id,
				model: json.model,
				stop_reason: json.stop_reason ?? null,
				usage: json.usage ?? null
			});
		}
		if (turn.thinking && onReasoning) onReasoning(turn.thinking);
		if (onDelta && turn.content) onDelta(turn.content);
		if (kept) kept.content = turn.content;
		return {
			content: turn.content,
			toolCalls: turn.toolCalls,
			finishReason: turn.finishReason,
			fromText: false
		};
	}

	if (!res.body) throw new AiHttpError(res.status, 'empty response body');
	const reader = res.body.getReader();
	const decoder = new TextDecoder();
	const state = anthropicStream();
	let buffer = '';
	let errRaw = false;
	let said = false;
	/** @param {string} payload */
	const handle = (payload) => {
		/** @type {any} */
		let json;
		try {
			json = JSON.parse(payload);
		} catch {
			return;
		}
		const got = state.event(json);
		if (!got) return;
		if (got.error) {
			if (stats) {
				stats.status = got.error.status;
				stats.raw = redactRaw(json);
			}
			errRaw = true;
			throw new AiHttpError(got.error.status, got.error.body);
		}
		if (got.thinking) {
			if (onPhase) onPhase('thinking');
			if (onReasoning) onReasoning(got.thinking);
		} else if (got.text) {
			said = true;
			if (onPhase) onPhase('streaming');
			if (onDelta) onDelta(got.text);
			if (kept) kept.content += got.text;
		} else if (got.tool && onPhase) onPhase('streaming');
	};
	try {
		for (;;) {
			const { done, value } = await reader.read();
			gotByte(); // a `ping` is a byte too: the silence clock starts again
			if (done) break;
			buffer += decoder.decode(value, { stream: true });
			let nl;
			while ((nl = buffer.indexOf('\n')) >= 0) {
				const line = buffer.slice(0, nl).trim();
				buffer = buffer.slice(nl + 1);
				if (line.startsWith('data:')) handle(line.slice(5).trim());
			}
		}
		const tail = buffer.trim();
		if (tail.startsWith('data:')) handle(tail.slice(5).trim());
	} finally {
		if (stats) {
			addUsage(stats, state.usage());
			stats.finish = finishOf(state.stop());
			if (!errRaw)
				stats.raw = redactRaw({ ...state.head(), stop_reason: state.stop(), usage: state.usage() });
		}
		try {
			Promise.resolve(reader.cancel()).catch(() => {});
		} catch {}
	}
	const turn = state.turn();
	// a refusal with nothing said: the one sentence is the reply
	if (turn.content && !said) {
		if (onDelta) onDelta(turn.content);
		if (kept) kept.content = turn.content;
	}
	return turn;
}

/** GET /models (newest first) @param {any} config @param {AbortSignal} [signal]
 * @returns {Promise<{models: string[]|null, error: any}>} */
export async function anthropicModels(config, signal) {
	try {
		const res = await keyedAnthropicFetch(config, anthropicUrl(config, '/models?limit=1000'), {
			headers: anthropicHeaders(config),
			signal
		});
		if (!res.ok)
			return { models: null, error: new AiHttpError(res.status, await res.text().catch(() => '')) };
		return { models: modelIds(await res.json().catch(() => ({}))), error: null };
	} catch (err) {
		return { models: null, error: err };
	}
}

/** the smallest request the configured model answers @param {any} config @param {AbortSignal} [signal] @returns {Promise<Response>} */
export function anthropicProbe(config, signal) {
	return keyedAnthropicFetch(config, anthropicUrl(config, '/messages'), {
		method: 'POST',
		headers: anthropicHeaders(config),
		body: JSON.stringify({
			model: config.model,
			max_tokens: 1024,
			messages: [{ role: 'user', content: 'Reply with OK.' }]
		}),
		signal
	});
}
