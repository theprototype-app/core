// sk3-int — THE AI ERROR HALF, a leaf (it imports only url.js). ai/client.js re-exports all of it, so
// `instanceof AiHttpError` is one class everywhere. It exists so a boot-path module that only names an
// AI error (stt.js, in the play boot) does not pull the whole chat client (~5 KB gz) in with it.
import { normalizeEndpointUrl, serverKind } from './url.js'; // fix-batch-2: a leaf

/** @typedef {import('./providers.js').AiProviderConfig} AiProviderConfig */

/** 197-chat-wait: the provider error tables (errorMap.js) are handed in by the chat client when it loads, never
 * imported here: this file is in the play boot (through stt.js) and the tables are not worth 4 KB there. Before the
 * client has loaded, an error reads with the plain hints below.
 * @type {ErrorMapper | null} */
let mapProviderError = null;
/** @typedef {(x: any) => {id: string, text: string, action?: 'models'} | null} ErrorMapper */
/** @param {ErrorMapper | null} fn */
export function setErrorMapper(fn) {
	mapProviderError = fn;
}

/** Raised when the API responds non-OK; carries status for describeAiError. */
export class AiHttpError extends Error {
	/** @param {number} status @param {string} body */
	constructor(status, body) {
		super('AI request failed (' + status + ')');
		this.name = 'AiHttpError';
		this.status = status;
		this.body = body;
		/** 197-chat-wait: the response's Retry-After header, when it had one @type {string|null} */
		this.retryAfter = null;
		/** 197-chat-wait: how many times the request was already tried again before this error left */
		this.retried = 0;
		/** 197-chat-wait: the error came inside a 200 stream (an error line), not as the response's status */
		this.inStream = false;
	}
}

/** 197-chat-wait: nothing at all arrived (no token, no thinking, no keepalive) for the provider's silence limit
 * (chatWaitCore.idleMs). `started` = some of the reply had come before it went silent. */
export class AiIdleTimeout extends Error {
	/** @param {number} ms @param {boolean} [started] */
	constructor(ms, started = false) {
		const s = Math.round(ms / 1000);
		super(started ? 'The reply went silent for ' + s + ' s' : 'No reply started within ' + s + ' s');
		this.name = 'AiIdleTimeout';
		this.ms = ms;
		this.started = started;
	}
}

/**
 * provider-redirect: a request that carries the API key met a redirect and was not sent on (the key
 * must not travel to an address the person did not type). Raised by `fetchKeyed` below. Its message
 * is the plain sentence, so a caller that shows `error.message` (the mesh jobs) says it too.
 */
export class AiRedirectError extends Error {
	/** @param {string} host the host that answered with the redirect */
	constructor(host) {
		super(redirectRefusedMessage(host));
		this.name = 'AiRedirectError';
		this.host = host;
	}
}

/** @param {string} [host] */
export function redirectRefusedMessage(host) {
	return (
		'Redirect refused: ' +
		(host || 'the server') +
		' answered with a redirect to another address, and a request that carries your API key is not sent on.' +
		' Set the base URL to the address it redirects to (check http or https, and the path).'
	);
}

/** header names that carry a key or token */
const KEY_HEADER = /^(authorization|proxy-authorization|x-api-key|xi-api-key|api-key)$/i;

/**
 * keyed-fetch-redirects: does this request carry a key? Read from the headers themselves, so no
 * caller can forget to say so. @param {RequestInit} [init] @returns {boolean}
 */
export function carriesKey(init) {
	const h = init?.headers;
	if (!h) return false;
	const entries = typeof Headers !== 'undefined' && h instanceof Headers ? [...h.entries()] : Array.isArray(h) ? h : Object.entries(h);
	return entries.some(([name, value]) => KEY_HEADER.test(name) && !!value);
}

/**
 * The init of a request to a server the person set up. One that carries a key never follows a
 * redirect: `redirect: 'manual'` stops there (the browser sends nothing on) and hands back an
 * opaque-redirect answer. `manual` and not `error`: `error` rejects with the same TypeError as CORS
 * or a closed port, and the message could not say a redirect was refused. A request without a key is
 * returned as it came (it follows, as before).
 * @param {RequestInit} [init] @param {boolean} [keyed] @returns {RequestInit}
 */
export function keyedInit(init = {}, keyed = carriesKey(init)) {
	return keyed ? { ...init, redirect: 'manual' } : init;
}

/**
 * fetch for every request that may carry a key (chat, speech, transcription, mesh providers): a keyed
 * one that meets a redirect throws AiRedirectError and nothing is sent on.
 * @param {string} url @param {RequestInit} [init] @returns {Promise<Response>}
 */
export async function fetchKeyed(url, init = {}) {
	const res = await fetch(url, keyedInit(init));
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

/** fix-batch-2 B3: every Test stage gives up after this long instead of "Testing…" forever */
export const TEST_TIMEOUT_MS = 10000;

/**
 * fix-batch-2 B3/B4: known server error bodies -> one line that says what to change.
 * @param {number} status @param {string} body @returns {string | null}
 */
export function serverErrorHint(status, body) {
	const b = body || '';
	if (/API_KEY_INVALID|API key not valid/i.test(b))
		return 'Key rejected — check the API key (Gemini keys: aistudio.google.com/apikey)';
	if (status === 403 && /PERMISSION_DENIED|SERVICE_DISABLED|has not been used|is disabled/i.test(b))
		return 'Permission denied — this key’s project does not have the Generative Language API enabled, or the key is restricted';
	if (/auto"? tool choice requires|enable-auto-tool-choice|tool-call-parser/i.test(b))
		return 'The server is not set up for tool calls — start vLLM with --enable-auto-tool-choice --tool-call-parser <parser> (Qwen3: qwen3_xml; many others: hermes)';
	if (/maximum context length|max_model_len|max-model-len|context_length_exceeded|context length/i.test(b))
		return 'The conversation is longer than the model’s context — start a new chat, or raise --max-model-len on the server';
	if (/model_not_found|model[^\n]{0,120}(does not exist|not found)|unknown model/i.test(b))
		return 'Unknown model — use an id from the model list (on vLLM it is the --served-model-name value)';
	return null;
}

/**
 * Speech servers (voice typing, spoken replies): the answers a lab or self-hosted OpenAI-style speech server gives that the
 * chat tables word for a chat model. 503 = busy / models unloaded for a held run / not running; 400 + unknown model.
 * @param {unknown} error @returns {string | null}
 */
export function speechErrorHint(error) {
	if (!(error instanceof AiHttpError)) return null;
	if (error.status === 503) return 'The speech server is busy or not running right now: try again in a moment';
	if (error.status === 400 && /unknown model|model[^\n]{0,80}(not found|not served|does not exist)/i.test(error.body || ''))
		return 'The speech server does not know this model name: pick one from its model list (the server answers GET /v1/models)';
	return null;
}

/**
 * Normalize an error into a short human message.
 * @param {unknown} error
 * @param {AiProviderConfig} [config] when known, network hints name this server's setting
 * @returns {string}
 */
export function describeAiError(error, config) {
	return explainAiError(error, config).text;
}

/**
 * 197-chat-wait: the message plus what the chat may offer next to it ('models' = "Choose a model").
 * @param {unknown} error @param {AiProviderConfig} [config]
 * @returns {{text: string, action?: 'models'}}
 */
export function explainAiError(error, config) {
	if (error instanceof AiHttpError && mapProviderError) {
		// the provider tables first (too large, rate limit, busy, a retired model), then the server hints
		const mapped = mapProviderError({
			status: error.status,
			body: error.body,
			retryAfter: error.retryAfter,
			retried: error.retried,
			baseUrl: config?.baseUrl,
			model: config?.model,
			label: config?.label
		});
		if (mapped) return mapped;
	}
	return { text: describePlain(error, config) };
}

/** @param {unknown} error @param {AiProviderConfig} [config] @returns {string} */
function describePlain(error, config) {
	if (error instanceof AiHttpError) {
		const hint = serverErrorHint(error.status, error.body);
		if (hint) return hint;
		if (error.status === 401 || error.status === 403) return 'Invalid API key or unauthorized';
		if (error.status === 429) return 'Rate limited — slow down or check your quota';
		if (error.status === 404) return 'Endpoint not found — check the base URL';
		if (error.status >= 500) return 'Provider server error (' + error.status + ')';
		const snippet = (error.body || '').slice(0, 200);
		return 'Request failed (' + error.status + ')' + (snippet ? ': ' + snippet : '');
	}
	if (error instanceof AiIdleTimeout)
		return (
			error.message +
			(error.started
				? ' — the connection stopped sending, so the request was ended; what arrived is kept. Send it again, or switch model.'
				: ' — the server sent nothing at all (no text, no thinking). Send it again or switch model; a slow server can be given longer in Settings ▸ AI ▸ Stop after silence.')
		);
	if (error instanceof AiRedirectError) return redirectRefusedMessage(error.host);
	if (error instanceof Error) {
		if (error.name === 'AbortError') return 'Cancelled';
		if (error.name === 'TimeoutError') return 'No answer within ' + TEST_TIMEOUT_MS / 1000 + ' s — the server is slow or unreachable';
		if (error.name === 'TypeError') {
			// B2: this TypeError is CORS, a certificate, DNS or a closed port alike — say so
			const vllm = config?.baseUrl && serverKind(normalizeEndpointUrl(config.baseUrl)) === 'vllm';
			return (
				'Could not reach the server — a network, certificate or CORS problem' +
				(vllm ? ' (vLLM needs --allowed-origins)' : '') +
				'. Settings ▸ AI ▸ Test tells which.'
			);
		}
		return error.message;
	}
	return String(error);
}
