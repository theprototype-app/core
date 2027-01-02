// 197-chat-wait — PROVIDER ERROR JSON -> ONE PLAIN SENTENCE. A leaf (it imports only url.js). It is NOT on a boot
// path and must stay off it (~4 KB): the chat client (client.js, a lazy chunk) hands mapProviderError to aiErrors
// with setErrorMapper, so aiErrors (in the play boot through stt.js) never imports this file. describeAiError asks
// the mapper first. One table of rules per provider plus a shared table ('*'); the first rule that matches wins, a
// provider's own rules before the shared ones. The raw body is never lost: the chat's Details shows it (redacted).
//
// THE STABLE PART (another module may plug its provider's shapes in): registerErrorRules(provider, rules).
//   rule = { id: string, match: (e: ProviderError) => boolean, text: (e: ProviderError) => string, action?: 'models' }
//   action 'models' = the chat offers "Choose a model" next to the text.

/**
 * @typedef {object} ProviderError what a rule reads
 * @property {number} status the HTTP status
 * @property {string} body the raw response body
 * @property {string} message the provider's own message, out of the body's JSON ('' when there is none)
 * @property {string} code error.code / error.status / error.type, lower case ('' when there is none)
 * @property {string} type error.type, lower case
 * @property {string} provider 'groq' | 'gemini' | 'openai' | 'anthropic' | 'other' (or a registered name)
 * @property {string} name how the sentence names the provider ("Groq", the provider's own label, "the provider")
 * @property {string} model the model the request asked for ('' when unknown)
 * @property {number|null} retrySec what Retry-After (or the message) asks for, in seconds
 * @property {number} retried how many times the request was already tried again
 *
 * @typedef {{id: string, match: (e: ProviderError) => boolean, text: (e: ProviderError) => string, action?: 'models'}} ErrorRule
 * @typedef {{id: string, text: string, action?: 'models'}} MappedError
 */

import { hostOf } from './url.js';
export { hostOf };

/** @type {Map<string, ErrorRule[]>} */
const tables = new Map();
/** @type {{name: string, test: RegExp, label: string}[]} */
const hosts = [
	{ name: 'groq', test: /(^|\.)groq\.com$/i, label: 'Groq' },
	{ name: 'gemini', test: /(^|\.)googleapis\.com$/i, label: 'Gemini' },
	{ name: 'openai', test: /(^|\.)openai\.com$/i, label: 'OpenAI' },
	{ name: 'anthropic', test: /(^|\.)anthropic\.com$/i, label: 'Anthropic' }
];

/** which table a base URL reads @param {string|undefined|null} baseUrl @returns {string} */
export function providerOf(baseUrl) {
	const host = hostOf(baseUrl);
	return hosts.find((h) => h.test.test(host))?.name ?? 'other';
}

/**
 * Add (or with `replace`, swap) a provider's rules. `host` + `label` teach providerOf a new provider.
 * @param {string} provider a table name, or '*' for the shared table
 * @param {ErrorRule[]} rules
 * @param {{replace?: boolean, host?: RegExp, label?: string}} [opts]
 */
export function registerErrorRules(provider, rules, opts = {}) {
	const have = opts.replace ? [] : (tables.get(provider) ?? []);
	const ids = new Set(rules.map((r) => r.id));
	tables.set(provider, [...have.filter((r) => !ids.has(r.id)), ...rules]);
	if (opts.host && !hosts.some((h) => h.name === provider))
		hosts.push({ name: provider, test: opts.host, label: opts.label || provider });
}

/**
 * The provider's own words out of an error body. Shapes: OpenAI / Groq {error:{message,type,code}}, Gemini's
 * compat layer [{error:{code,message,status}}], Anthropic {type:'error',error:{type,message}}, plain {message}.
 * A body cut off mid-JSON still gives its message.
 * @param {string} body @returns {{message: string, code: string, type: string}}
 */
export function parseErrorBody(body) {
	const raw = String(body || '');
	const at = raw.search(/[{[]/);
	if (at >= 0) {
		try {
			let j = JSON.parse(raw.slice(at));
			if (Array.isArray(j)) j = j[0];
			const e = j && typeof j.error === 'object' && j.error ? j.error : j;
			if (e && typeof e === 'object') {
				const str = (/** @type {any} */ v) =>
					typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
				const message =
					str(e.message) || (typeof j.error === 'string' ? j.error : '') || str(j.detail);
				const type = str(e.type).toLowerCase();
				const code = (
					str(typeof e.code === 'string' ? e.code : '') ||
					str(e.status) ||
					type
				).toLowerCase();
				return { message, code, type };
			}
		} catch {}
	}
	// not JSON, or JSON cut short: the message field as far as it goes
	const m = /"message"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(raw);
	const type = /"type"\s*:\s*"([a-z_]+)"/i.exec(raw);
	const code = /"(?:code|status)"\s*:\s*"([A-Za-z_]+)"/.exec(raw);
	return {
		message: m ? m[1].replace(/\\(["\\/])/g, '$1').replace(/\\n/g, ' ') : at < 0 ? raw.trim() : '',
		code: (code?.[1] ?? type?.[1] ?? '').toLowerCase(),
		type: (type?.[1] ?? '').toLowerCase()
	};
}

/** 1234 -> "1,234" @param {number} n */
const thousands = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/**
 * "Limit 7000, Requested 8421" out of a too-large / rate message. A number the text was CUT OFF in ("Requested 8...")
 * is never printed as if it were exact: it reads "~8k+" (it is at least the limit's size, or the limit would hold).
 * @param {string} text
 * @returns {{limit: number, requested: string, unit: string, model: string, tier: string} | null}
 */
export function parseTokenLimit(text) {
	const t = String(text || '');
	const m = /Limit:?\s+(\d+)\s*,\s*(?:Used:?\s+\d+\s*,\s*)?Requested:?\s+(\d+)([\s\S]{0,3})/i.exec(
		t
	);
	if (!m) return null;
	const limit = Number(m[1]);
	const cut = /^(\.{2,}|…|)$/.test(m[3].trim()) && !/^\.\s/.test(m[3]) && m[3] !== '.';
	let requested;
	if (cut) {
		let n = m[2];
		while (Number(n) <= limit) n += '0';
		const lead = Number(n) >= 1000 ? Math.floor(Number(n) / 1000) + 'k' : n;
		requested = '~' + lead + '+';
	} else requested = thousands(Number(m[2]));
	const unit = /per day|\bTPD\b/i.test(t)
		? 'tokens/day'
		: /per min|\bI?TPM\b/i.test(t)
			? 'tokens/min'
			: 'tokens';
	const model =
		/for model\s+`([^`]+)`/i.exec(t)?.[1] ??
		/for (?:model\s+)?([\w./:-]+)\s+in organization/i.exec(t)?.[1] ??
		'';
	const tier = /service tier\s+`([^`]+)`/i.exec(t)?.[1] ?? '';
	return { limit, requested, unit, model, tier };
}

/** seconds a message asks to wait ("try again in 7.2s", "retry in 34.5s", "in 1m20s") @param {string} text */
export function parseRetrySec(text) {
	const m = /(?:try again|retry)\s+in\s+(?:(\d+)m\s*)?(\d+(?:\.\d+)?)\s*(ms|s)?/i.exec(
		String(text || '')
	);
	if (!m) return null;
	const n = Number(m[2]);
	if (m[3] === 'ms') return Math.max(1, Math.ceil(n / 1000));
	return Math.ceil((m[1] ? Number(m[1]) * 60 : 0) + n);
}

/** @param {ProviderError} e */
const tooLarge = (e) => {
	const p = parseTokenLimit(e.message || e.body);
	const model = p?.model || e.model;
	const where =
		e.name + (p?.tier ? ' ' + p.tier + ' tier' : '') + (model ? ', model ' + model : '');
	const fix = ' Use a smaller tool set (compact) or another model/plan.';
	if (!p)
		return (
			'Request too large for ' +
			where +
			' (' +
			e.status +
			'): it is over this plan’s size limit.' +
			fix
		);
	return (
		'Too large for ' +
		where +
		': this request is ' +
		p.requested +
		' tokens, your limit is ' +
		thousands(p.limit) +
		' ' +
		p.unit +
		'.' +
		fix
	);
};
/** @param {ProviderError} e */
const isTooLarge = (e) =>
	e.status === 413 ||
	e.code === 'request_too_large' ||
	/request too large|tokens per (min|day)[^\n]{0,80}Limit:?\s+\d+,\s*Requested/i.test(
		e.message || e.body
	);

/** @param {ProviderError} e */
const rateLimited = (e) => {
	const wait = e.retrySec !== null ? ' ' + e.name + ' asks to wait ' + e.retrySec + ' s.' : '';
	const tried = e.retried
		? ' Tried again ' +
			(e.retried === 1 ? 'once' : e.retried + ' times') +
			' and it is still limited.'
		: '';
	const p = parseTokenLimit(e.message || e.body);
	const lim = p ? ' Limit ' + thousands(p.limit) + ' ' + p.unit + '.' : '';
	return (
		'Rate limited (429).' + wait + tried + lim + ' Wait a little and send again, or switch model.'
	);
};
/** @param {ProviderError} e */
const outOfQuota = (e) =>
	'Out of quota on this ' +
	e.name +
	' key (429) — check the plan and billing at the provider, or switch model.';
/** @param {ProviderError} e */
const busy = (e) =>
	(e.name === 'the provider' ? 'Provider' : e.name) +
	' is busy (' +
	e.status +
	') — try again in a moment, or switch model.';
/** @param {ProviderError} e */
const modelGone = (e) => {
	// Gemini names the replacement: "... Please update your code to use models/gemini-x for the latest ..."
	const next = /\buse (?:models\/)?([\w.:-]*[a-z][\w.:-]*\d[\w.:-]*)/i.exec(e.message)?.[1];
	return (
		'Model ' +
		(e.model ? e.model + ' ' : '') +
		'is no longer available on ' +
		e.name +
		' — pick another from the model list.' +
		(next && next !== e.model ? ' ' + e.name + ' suggests ' + next.replace(/[.]$/, '') + '.' : '')
	);
};
/** @param {ProviderError} e */
const isModelGone = (e) =>
	(e.status === 404 || e.status === 400 || e.status === 410) &&
	/model_not_found|model_decommissioned|not_found_error|no longer available|has been (decommissioned|retired|deprecated)|is not found for API version|models?\/[\w.:-]+ is not found|model[^\n]{0,120}(does not exist|not found|not supported)|not available to new users/i.test(
		e.code + ' ' + (e.message || e.body)
	);
/** @param {ProviderError} e */
const isBusy = (e) =>
	e.status === 503 ||
	e.status === 529 ||
	/overloaded|unavailable|high demand|over capacity/i.test(e.code + ' ' + e.message);

/** a model that cannot call tools cannot build: the app's chat always sends its tools @param {ProviderError} e */
const isNoTools = (e) =>
	e.status === 400 &&
	/function calling is not enabled|tool calling`? is not supported|does not support (tools|function calling|tool use)|only available through the Interactions API/i.test(
		e.message || e.body
	);
/** @param {ProviderError} e */
const noTools = (e) =>
	'Model ' +
	(e.model ? e.model + ' ' : '') +
	'cannot build in the scene (it has no tool use) — pick another model.';

/** @type {ErrorRule[]} */
const shared = [
	{ id: 'no-tools', match: isNoTools, text: noTools, action: 'models' },
	{ id: 'too-large', match: isTooLarge, text: tooLarge },
	{
		id: 'quota',
		match: (e) => e.status === 429 && e.code === 'insufficient_quota',
		text: outOfQuota
	},
	{ id: 'rate', match: (e) => e.status === 429, text: rateLimited },
	{ id: 'busy', match: (e) => e.status >= 500 && isBusy(e), text: busy }
];
registerErrorRules('*', shared);
registerErrorRules('groq', [
	{ id: 'model-gone', match: isModelGone, text: modelGone, action: 'models' }
]);
registerErrorRules('openai', [
	{ id: 'model-gone', match: isModelGone, text: modelGone, action: 'models' }
]);
registerErrorRules('gemini', [
	{ id: 'model-gone', match: isModelGone, text: modelGone, action: 'models' },
	// Gemini says "exceeded your current quota" for a per-minute limit too: with a wait named it is a rate limit
	{
		id: 'quota',
		match: (e) => e.status === 429 && e.retrySec === null && /quota/i.test(e.message),
		text: (e) =>
			'This Gemini key has no quota' +
			(e.model ? ' for ' + e.model : '') +
			' (429) — a free key has none for most Pro and preview models. Pick a Flash-Lite model, or check the plan and billing.',
		action: 'models'
	}
]);
registerErrorRules('anthropic', [
	{
		id: 'model-gone',
		match: (e) => e.status === 404 && (e.type === 'not_found_error' || isModelGone(e)),
		text: modelGone,
		action: 'models'
	},
	{
		id: 'context',
		match: (e) => /prompt is too long/i.test(e.message),
		text: (e) => {
			const m = /(\d+)\s*tokens?\s*>\s*(\d+)/.exec(e.message);
			return (
				'The conversation is longer than the model’s context' +
				(m
					? ' (' +
						thousands(Number(m[1])) +
						' tokens, the limit is ' +
						thousands(Number(m[2])) +
						')'
					: '') +
				' — start a new chat or use a smaller tool set (compact).'
			);
		}
	},
	{
		id: 'credit',
		match: (e) => /credit balance is too low/i.test(e.message),
		text: () =>
			'Out of credit on this Anthropic key — add credit in the Anthropic console, or switch provider.'
	},
	// 197-anthropic-provider: the rest of the API's error table (401, 402, 403, the spend cap); 413, 429 and 529 are the shared rows
	{
		id: 'key',
		// also what the API answers a browser request that lacks its direct-browser-access header
		match: (e) => e.status === 401,
		text: () =>
			'Anthropic rejected the key (401) — check that it was pasted whole and is still active in the Anthropic console. From a browser the API also needs its browser access header: the Anthropic (Claude) provider sends it.'
	},
	{
		id: 'credit',
		match: (e) => e.status === 402 || e.type === 'billing_error',
		text: () =>
			'Anthropic refused the request for billing (402) — check the payment details in the Anthropic console, or switch provider.'
	},
	{
		id: 'spend-limit',
		match: (e) => e.status === 429 && /enforced_spend_limit_reached|spend limit/i.test(e.body),
		text: () =>
			'This Anthropic key reached its spend limit (429) — raise the limit in the Anthropic console, or switch provider. Waiting does not help.'
	},
	{
		id: 'permission',
		match: (e) => e.status === 403,
		text: (e) =>
			'This Anthropic key may not use ' +
			(e.model ? e.model : 'this model') +
			' (403) — pick another model, or check the key’s workspace and permissions in the Anthropic console.',
		action: 'models'
	}
]);

/**
 * @param {{status: number, body?: string, retryAfter?: string|null, retried?: number, baseUrl?: string|null,
 *   model?: string|null, label?: string|null, now?: number}} x
 * @returns {MappedError | null} null = no rule knows this error (the caller's own words stand)
 */
export function mapProviderError(x) {
	const body = String(x.body || '');
	const parsed = parseErrorBody(body);
	const provider = providerOf(x.baseUrl);
	const known = hosts.find((h) => h.name === provider);
	let retrySec = null;
	const ra = String(x.retryAfter ?? '').trim();
	if (/^\d+(\.\d+)?$/.test(ra)) retrySec = Math.ceil(Number(ra));
	else if (ra && Number.isFinite(Date.parse(ra)))
		retrySec = Math.max(0, Math.ceil((Date.parse(ra) - (x.now ?? Date.now())) / 1000));
	if (retrySec === null) retrySec = parseRetrySec(parsed.message || body);
	/** @type {ProviderError} */
	const e = {
		status: x.status,
		body,
		...parsed,
		provider,
		name: known ? known.label : String(x.label || '').trim() || 'the provider',
		model: String(x.model || ''),
		retrySec,
		retried: Math.max(0, Number(x.retried) || 0)
	};
	for (const rule of [...(tables.get(provider) ?? []), ...(tables.get('*') ?? [])]) {
		let hit = false;
		try {
			hit = rule.match(e);
		} catch {}
		if (hit)
			return { id: rule.id, text: rule.text(e), ...(rule.action ? { action: rule.action } : {}) };
	}
	return null;
}

const SECRET_KEYS =
	/^(authorization|proxy-authorization|x-api-key|api[-_]?key|x-goog-api-key|key|token|access[-_]?token|secret|password)$/i;
/**
 * A raw provider body for the Details view: keys out, size capped. Bearer tokens, sk-/gsk_/AIza keys, key= in a URL
 * and any value under an authorization / key / token field are replaced by [redacted].
 * @param {unknown} raw @param {number} [cap] characters
 * @returns {string}
 */
export function redactRaw(raw, cap = 4000) {
	let s;
	if (typeof raw === 'string') {
		s = raw;
		try {
			s = JSON.stringify(
				JSON.parse(raw),
				(k, v) => (SECRET_KEYS.test(k) && typeof v === 'string' ? '[redacted]' : v),
				1
			);
		} catch {}
	} else {
		try {
			s =
				JSON.stringify(
					raw,
					(k, v) => (SECRET_KEYS.test(k) && typeof v === 'string' ? '[redacted]' : v),
					1
				) ?? '';
		} catch {
			s = String(raw);
		}
	}
	s = s
		.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [redacted]')
		.replace(/([?&](?:key|api[-_]?key|access_token|token)=)[^&\s"']+/gi, '$1[redacted]')
		.replace(
			/\b(sk-[A-Za-z0-9_-]{8,}|gsk_[A-Za-z0-9]{8,}|AIza[0-9A-Za-z_-]{20,}|xai-[A-Za-z0-9]{8,})/g,
			'[redacted]'
		);
	return s.length > cap ? s.slice(0, cap) + '\n… (' + (s.length - cap) + ' more characters)' : s;
}
