// 197-chat-wait — THE CHAT WHILE IT WAITS, the pure half (a LEAF: it imports only url.js, a leaf
// too). The client (client.js) reports what a request is waiting on, the orchestrator (assistant.js) turns that into the one status row, and the chat
// window prints the per-reply details line. Everything a test wants to pin lives here.

import { hostOf } from './url.js';

/** a request that has sent nothing at all for this long is given up: SILENCE, not total time (every byte starts it
 * again). Per provider: `idleSec` (0 = wait for ever). */
export const IDLE_MS = 180000;
/** this long without a byte and the row says so, with Keep waiting / Stop / Switch model */
export const IDLE_SOFT_MS = 30000;
/** a request estimated (characters / 4) at this many tokens or more gets the "large request" note */
export const LARGE_REQUEST_TOKENS = 50000;
export const IDLE_MIN_SEC = 5;
export const IDLE_MAX_SEC = 900;
/** a 429 is tried again this many times, then it is the turn's error */
export const RATE_RETRIES = 2;
/** the longest one wait after a 429, whatever Retry-After says */
export const RATE_WAIT_MAX_MS = 30000;

/** what a call says for the thinking row, in the row's own order */
export const THINKING_LEVELS = /** @type {const} */ (['default', 'off', 'low', 'medium', 'high']);
export const THINKING_BUDGET_MAX = 32768;

/** @param {unknown} v @returns {'default'|'off'|'low'|'medium'|'high'} */
export function thinkingLevel(v) {
	return /** @type {any} */ (THINKING_LEVELS).includes(v) ? /** @type {any} */ (v) : 'default';
}

/** the per-provider first-byte wait in ms (0 = none) @param {{idleSec?: number}|null|undefined} config */
export function idleMs(config) {
	const s = config?.idleSec;
	if (typeof s !== 'number' || !Number.isFinite(s)) return IDLE_MS;
	if (s <= 0) return 0;
	return Math.min(IDLE_MAX_SEC, Math.max(IDLE_MIN_SEC, s)) * 1000;
}

/** @param {string} [baseUrl] */
const isGemini = (baseUrl) => /generativelanguage\.googleapis\.com/i.test(baseUrl || '');
/** self-hosted servers that read the chat template's own switch @param {string} [baseUrl] */
const isLocalTemplate = (baseUrl) =>
	/vllm|ollama|llama|lmstudio|lm-studio|localhost|127\.0\.0\.1|\[::1\]|:(8000|11434|1234)(\/|$)/i.test(
		baseUrl || ''
	);

/**
 * The request-body fields for a provider's thinking setting. 'default' (or nothing set) adds NOTHING: a model that
 * does not know the field would refuse the request.
 *  - every OpenAI-compatible server: `reasoning_effort` low | medium | high, and 'none' for off
 *  - Gemini's compat layer with a token budget: `extra_body.google.thinking_config.thinking_budget` (it refuses a
 *    budget together with reasoning_effort, so the budget wins)
 *  - a self-hosted server (vLLM, Ollama, llama.cpp, LM Studio): off is the chat template's own `enable_thinking: false`
 * @param {{baseUrl?: string, thinking?: string, thinkingBudget?: number}|null|undefined} config
 * @returns {Record<string, any>}
 */
export function thinkingBody(config) {
	const level = thinkingLevel(config?.thinking);
	const budget = config?.thinkingBudget;
	if (
		isGemini(config?.baseUrl) &&
		typeof budget === 'number' &&
		Number.isFinite(budget) &&
		budget >= 0 &&
		level !== 'off'
	) {
		if (level === 'default' && budget === 0) return {};
		return {
			extra_body: {
				google: {
					thinking_config: { thinking_budget: Math.min(THINKING_BUDGET_MAX, Math.round(budget)) }
				}
			}
		};
	}
	if (level === 'default') return {};
	if (level === 'off')
		return isLocalTemplate(config?.baseUrl)
			? { chat_template_kwargs: { enable_thinking: false } }
			: { reasoning_effort: 'none' };
	return { reasoning_effort: level };
}

/** m:ss (h:mm:ss past the hour) @param {number} ms */
export function formatElapsed(ms) {
	const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
	const h = Math.floor(s / 3600);
	const m = Math.floor((s % 3600) / 60);
	const two = (/** @type {number} */ n) => String(n).padStart(2, '0');
	return h ? h + ':' + two(m) + ':' + two(s % 60) : m + ':' + two(s % 60);
}

/**
 * @typedef {'sent'|'thinking'|'streaming'|'tool'|'retry'|'writer'|'quiet'} WaitPhase
 * @typedef {{phase: WaitPhase, detail?: string, until?: number, status?: number, idleMs?: number, tokens?: number,
 *   idleSince?: number, started?: boolean}} WaitStep
 * @typedef {WaitStep & {since: number}} WaitState
 *   since = when the PROMPT started (the clock the row shows); until = when a retry fires / when a quiet request is
 *   given up; detail = the tool's words; idleMs = the provider's silence limit (0 = none); tokens = a large request's
 *   estimated size; idleSince = when the last byte came; started = some of the reply had arrived before it went quiet
 */

/**
 * The one status row: a verb, the time since the prompt was sent, and what it waits on.
 * @param {WaitState|null} w @param {number} now @returns {string}
 */
export function waitLine(w, now) {
	if (!w) return '';
	const t = formatElapsed(now - w.since);
	switch (w.phase) {
		case 'sent':
			return (
				'Waiting ' +
				t +
				' · request sent, waiting for the first reply' +
				(w.tokens
					? ' · large request ~' + Math.round(w.tokens / 1000) + 'k tokens, thinking models may take a minute or more'
					: '') +
				(w.idleMs ? ' · will stop if nothing arrives for ' + formatElapsed(w.idleMs) : '')
			);
		case 'quiet': {
			const idle = formatElapsed(now - (w.idleSince ?? now));
			return (
				(w.started ? 'Gone quiet ' : 'No reply yet ') +
				t +
				' · nothing ' +
				(w.started ? 'more ' : '') +
				'for ' +
				idle +
				(w.until ? ', will stop at ' + formatElapsed(w.until - (w.idleSince ?? now)) + ' of silence' : '')
			);
		}
		case 'thinking':
			return 'Thinking ' + t + ' · the model is thinking';
		case 'streaming':
			return 'Replying ' + t + ' · streaming';
		case 'tool':
			return 'Working ' + t + ' · tool call' + (w.detail ? ': ' + w.detail : '');
		case 'writer':
			return 'Waiting ' + t + ' · ' + (w.detail || 'another writer');
		case 'retry': {
			const left = Math.max(0, Math.ceil(((w.until ?? now) - now) / 1000));
			return (
				'Waiting ' +
				t +
				' · ' +
				(w.status === 429 ? 'rate limited (429)' : w.status === 529 ? 'provider busy (529)' : 'no answer') +
				', retry in ' +
				left +
				' s'
			);
		}
	}
	return '';
}

/**
 * How long to wait after a 429: Retry-After (seconds or an HTTP date) when the server gave one, else 2 s, 6 s, ...;
 * never past RATE_WAIT_MAX_MS.
 * @param {string|null|undefined} retryAfter @param {number} attempt 0-based @param {number} [now]
 */
export function rateWaitMs(retryAfter, attempt, now = Date.now()) {
	let ms = NaN;
	const raw = String(retryAfter ?? '').trim();
	if (/^\d+(\.\d+)?$/.test(raw)) ms = Number(raw) * 1000;
	else if (raw) ms = Date.parse(raw) - now;
	if (!Number.isFinite(ms) || ms < 0) ms = 2000 * 3 ** Math.max(0, attempt);
	return Math.min(RATE_WAIT_MAX_MS, Math.max(500, Math.round(ms)));
}

/**
 * @typedef {object} ReplyStats what one prompt cost, kept on its last row
 * @property {string} provider the provider's own label
 * @property {string} model
 * @property {number} [cachedTokens] of inTokens, what the provider read from its cache (billed at a fraction)
 * @property {number} [cacheWriteTokens] of inTokens, what the provider stored for the next request
 * @property {number|null} inTokens summed over the prompt's requests (null = the server reported no usage)
 * @property {number|null} outTokens
 * @property {number|null} firstMs prompt sent -> the first byte of the first reply
 * @property {number} totalMs
 * @property {number} requests
 * @property {number} toolCalls
 * @property {number} retries
 * @property {number} errors failed tool calls + the error that ended the prompt
 * @property {'done'|'stopped'|'error'} end
 * @property {string|null} [finish] the last response's finish reason
 * @property {string} [host] the endpoint's host (no path, no key)
 * @property {number|null} [status] the last HTTP status (null = no response at all)
 * @property {string} [raw] the provider's error body, or the last response's id / model / finish reason / usage:
 *   plain JSON, keys redacted, capped (errorMap.redactRaw). Not written into a saved chat.
 * @property {import('./chatActionsRun.js').SentParts} [sent] 197-chat-actions: the first request by part (estimate)
 * @property {number} [sceneChars] characters of scene summary in front of the person's words (set by the caller)
 * @property {string} [thinking] the provider row's thinking setting, in words
 * @property {number} [thinkTokens] reasoning tokens, where the provider reports them
 * @property {number} [streamMs] first byte -> end, summed over the requests
 * @property {{name: string, ok: boolean, ms: number}[]} [tools] the tool calls in order
 * @property {number} [cost] in dollars, only where the provider's usage carries one
 * @property {string} [rawRequest] the newest request as JSON (session only, newest prompts only)
 * @property {string} [rawTools] its tool schemas
 */

/** @param {{label?: string, model?: string, baseUrl?: string}|null|undefined} config @returns {ReplyStats} */
export function newStats(config) {
	return {
		provider: String(config?.label || 'AI'),
		model: String(config?.model || ''),
		inTokens: null,
		outTokens: null,
		firstMs: null,
		totalMs: 0,
		requests: 0,
		toolCalls: 0,
		retries: 0,
		errors: 0,
		end: 'done',
		host: hostOf(config?.baseUrl),
		status: null
	};
}

/** add one response's `usage` (OpenAI names) @param {ReplyStats} stats @param {any} usage */
export function addUsage(stats, usage) {
	if (!usage || typeof usage !== 'object') return;
	const i = Number(usage.prompt_tokens ?? usage.input_tokens);
	const o = Number(usage.completion_tokens ?? usage.output_tokens);
	if (Number.isFinite(i)) stats.inTokens = (stats.inTokens ?? 0) + i;
	if (Number.isFinite(o)) stats.outTokens = (stats.outTokens ?? 0) + o;
	// 2.0 prompt-cache: the part of the input the provider read from its cache (OpenAI, Gemini and routers name it
	// prompt_tokens_details.cached_tokens; anthropicWire.usageOf writes the same shape)
	const c = Number(usage.prompt_tokens_details?.cached_tokens ?? usage.input_tokens_details?.cached_tokens);
	if (Number.isFinite(c) && c > 0) stats.cachedTokens = (stats.cachedTokens ?? 0) + c;
	const w = Number(usage.prompt_tokens_details?.cache_write_tokens);
	if (Number.isFinite(w) && w > 0) stats.cacheWriteTokens = (stats.cacheWriteTokens ?? 0) + w;
}

/** the transcript's cap, and what a cut leaves: a cut moves the start of what the provider cached, so it is made
 * once every (MAX - KEEP) messages, not on every prompt */
export const TRANSCRIPT_MAX = 40;
export const TRANSCRIPT_KEEP = 28;

/**
 * 2.0 prompt-cache: the system message + the newest turns. Under the cap nothing moves (the provider's cached
 * prefix stays good); over it the oldest turns go in ONE step, down to `keep`, and the kept part starts at a
 * person's message when one is near (never in the middle of a tool exchange).
 * @param {any[]} history system message first @param {number} [max] @param {number} [keep] @returns {any[]}
 */
export function trimTranscript(history, max = TRANSCRIPT_MAX, keep = TRANSCRIPT_KEEP) {
	if (history.length <= max) return history;
	let from = history.length - (keep - 1);
	for (let i = from; i < history.length - 1 && i < from + 8; i++)
		if (history[i]?.role === 'user') {
			from = i;
			break;
		}
	return [history[0], ...history.slice(from)];
}

/** 1234 -> "1,234" without Intl (one spelling on every device) @param {number} n */
const thousands = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** @param {number} ms */
const seconds = (ms) => (ms < 9950 ? (ms / 1000).toFixed(1) : String(Math.round(ms / 1000))) + ' s';

/**
 * The details line under a reply. Only what is known is said; zero counts are left out.
 * @param {ReplyStats|null|undefined} s @returns {string}
 */
export function statsLine(s) {
	if (!s) return '';
	const parts = [s.model ? s.provider + ' · ' + s.model : s.provider];
	if (s.inTokens !== null || s.outTokens !== null)
		parts.push(
			thousands(s.inTokens ?? 0) +
				' in' +
				(s.cachedTokens ? ' (' + thousands(s.cachedTokens) + ' from cache)' : '') +
				' / ' +
				thousands(s.outTokens ?? 0) +
				' out tokens'
		);
	if (s.firstMs !== null) parts.push('first reply ' + seconds(s.firstMs));
	parts.push('total ' + seconds(s.totalMs));
	if (s.toolCalls) parts.push(s.toolCalls + (s.toolCalls === 1 ? ' tool call' : ' tool calls'));
	if (s.retries) parts.push(s.retries + (s.retries === 1 ? ' retry' : ' retries'));
	if (s.errors) parts.push(s.errors + (s.errors === 1 ? ' error' : ' errors'));
	if (s.end === 'stopped') parts.push('stopped');
	if (s.host) parts.push(s.host + (s.status ? ' (' + s.status + ')' : ''));
	return parts.join(' · ');
}

/**
 * A 200 that carried no text and no tool call: an error with its own words (it used to read "(no response)").
 * @param {ReplyStats|null|undefined} s
 */
export function emptyReplyLine(s) {
	const fin = s?.finish && s.finish !== 'stop' ? ' (finish reason: ' + s.finish + ')' : '';
	const out = s?.outTokens ? ' It spent ' + thousands(s.outTokens) + ' output tokens, so it thought and then wrote nothing.' : '';
	return (
		'Empty reply: ' + (s?.provider || 'the provider') + ' ended the answer with no text and no tool call' + fin + '.' + out +
		' Send it again, lower Thinking, or switch model.'
	);
}

/**
 * What Stop says in place of a bare "Cancelled": what was kept.
 * @param {{text: boolean, toolCalls: number, applied: number, ms: number}} kept
 */
export function stoppedLine(kept) {
	const bits = [];
	if (kept.text) bits.push('the reply so far');
	if (kept.toolCalls)
		bits.push(
			kept.toolCalls + (kept.toolCalls === 1 ? ' finished tool call' : ' finished tool calls')
		);
	const what = bits.length ? 'Kept ' + bits.join(' and ') + '.' : 'Nothing had arrived yet.';
	return (
		'Stopped after ' +
		formatElapsed(kept.ms) +
		'. ' +
		what +
		(kept.applied ? ' What it changed stays in the scene (Ctrl+Z undoes it).' : '')
	);
}
