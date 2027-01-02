// 197-chat-wait — provider error JSON -> one plain sentence (src/lib/ai/errorMap.js), one fixture per shape.
// No network, no keys: the bodies are what the providers send, the keys in them are made up.
import { describe, it, expect } from 'vitest';
// through client.js: loading the chat client is what hands the tables to aiErrors (they stay off the boot)
import { AiHttpError, describeAiError, explainAiError } from '../../src/lib/ai/client.js';
import { describeAiError as bootDescribe, setErrorMapper } from '../../src/lib/ai/aiErrors.js';
import {
	mapProviderError,
	parseErrorBody,
	parseTokenLimit,
	parseRetrySec,
	providerOf,
	hostOf,
	registerErrorRules,
	redactRaw
} from '../../src/lib/ai/errorMap.js';

const GROQ = /** @type {any} */ ({
	baseUrl: 'https://api.groq.com/openai/v1',
	model: 'qwen/qwen3.8-27b',
	label: 'Groq'
});
const GEMINI = /** @type {any} */ ({
	baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
	model: 'gemini-2.0-flash-exp',
	label: 'Gemini (Google)'
});
const OPENAI = /** @type {any} */ ({ baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o', label: 'OpenAI' });
const ANTHROPIC = /** @type {any} */ ({
	baseUrl: 'https://api.anthropic.com/v1',
	model: 'claude-3-sonnet-20240229',
	label: 'Anthropic'
});
const LOCAL = /** @type {any} */ ({ baseUrl: 'http://localhost:8000/v1', model: 'qwen', label: 'My vLLM' });

/** the owner's screen, verbatim: the body is cut off after "Requested 8" */
const GROQ_413_CUT =
	'{"error":{"message":"Request too large for model `qwen/qwen3.8-27b` in organization `` service tier `on_demand` on input tokens per minute (ITPM): Limit 7000, Requested 8...';
const GROQ_413_FULL =
	'{"error":{"message":"Request too large for model `qwen/qwen3.8-27b` in organization `org_01abc` service tier `on_demand` on input tokens per minute (ITPM): Limit 7000, Requested 8421, please reduce your message size and try again. Need more tokens? Upgrade to Dev Tier today at https://console.groq.com/settings/billing","type":"tokens","code":"rate_limit_exceeded"}}';
const GROQ_429 =
	'{"error":{"message":"Rate limit reached for model `qwen/qwen3.8-27b` in organization `org_01abc` service tier `on_demand` on tokens per minute (TPM): Limit 6000, Used 5804, Requested 912. Please try again in 7.16s. Need more tokens? Upgrade to Dev Tier today","type":"tokens","code":"rate_limit_exceeded"}}';
const GROQ_404 =
	'{"error":{"message":"The model `qwen/qwen3.8-27b` has been decommissioned and is no longer supported. Please refer to https://console.groq.com/docs/deprecations","type":"invalid_request_error","code":"model_decommissioned"}}';
const GEMINI_404 =
	'[{"error":{"code":404,"message":"models/gemini-2.0-flash-exp is not found for API version v1main, or is not supported for generateContent. Call ListModels to see the list of available models and their supported methods.","status":"NOT_FOUND"}}]';
const GEMINI_404_NEW_USERS =
	'[{"error":{"code":404,"message":"This model models/gemini-2.0-flash-exp is no longer available to new users. Please update your code to use a newer model for the latest features and improvements.","status":"NOT_FOUND"}}]';
const GEMINI_503 =
	'[{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}]';
const GEMINI_429 =
	'[{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits.\\n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 10\\nPlease retry in 34.512s.","status":"RESOURCE_EXHAUSTED"}}]';
const GEMINI_429_DAY =
	'[{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details.","status":"RESOURCE_EXHAUSTED"}}]';
const OPENAI_429_TPM =
	'{"error":{"message":"Request too large for gpt-4o in organization org-abc on tokens per min (TPM): Limit 30000, Requested 45210. The input or output tokens must be reduced in order to run successfully.","type":"tokens","param":null,"code":"rate_limit_exceeded"}}';
const OPENAI_429_QUOTA =
	'{"error":{"message":"You exceeded your current quota, please check your plan and billing details.","type":"insufficient_quota","param":null,"code":"insufficient_quota"}}';
const OPENAI_404 =
	'{"error":{"message":"The model `gpt-4o` does not exist or you do not have access to it.","type":"invalid_request_error","param":null,"code":"model_not_found"}}';
const OPENAI_503 =
	'{"error":{"message":"The server is overloaded or not ready yet.","type":"server_error","param":null,"code":null}}';
const ANTHROPIC_404 =
	'{"type":"error","error":{"type":"not_found_error","message":"model: claude-3-sonnet-20240229"},"request_id":"req_011abc"}';
const ANTHROPIC_529 =
	'{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"},"request_id":"req_011abc"}';
const ANTHROPIC_429 =
	'{"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed your organization’s rate limit of 30,000 input tokens per minute."},"request_id":"req_011abc"}';
const ANTHROPIC_413 =
	'{"type":"error","error":{"type":"request_too_large","message":"Request exceeds the maximum allowed number of bytes."}}';
const ANTHROPIC_400_LONG =
	'{"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long: 213042 tokens > 200000 maximum"}}';
const ANTHROPIC_400_CREDIT =
	'{"type":"error","error":{"type":"invalid_request_error","message":"Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing to upgrade or purchase credits."}}';

/** @param {number} status @param {string} body @param {any} [config] @param {Partial<AiHttpError>} [more] */
const say = (status, body, config, more) =>
	describeAiError(Object.assign(new AiHttpError(status, body), more), config);

describe('197 error map: reading a body', () => {
	it('each provider shape gives its message and code; a body cut mid-JSON still gives its message', () => {
		expect(parseErrorBody(GROQ_413_FULL)).toMatchObject({
			code: 'rate_limit_exceeded',
			type: 'tokens'
		});
		expect(parseErrorBody(GEMINI_503)).toMatchObject({ code: 'unavailable' });
		expect(parseErrorBody(GEMINI_503).message).toMatch(/high demand/);
		expect(parseErrorBody(ANTHROPIC_529)).toEqual({
			message: 'Overloaded',
			code: 'overloaded_error',
			type: 'overloaded_error'
		});
		expect(parseErrorBody(GROQ_413_CUT).message).toMatch(
			/^Request too large for model `qwen\/qwen3\.8-27b`.*Requested 8\.\.\.$/
		);
		expect(parseErrorBody('Not Found')).toEqual({ message: 'Not Found', code: '', type: '' });
		expect(parseErrorBody('')).toEqual({ message: '', code: '', type: '' });
	});
	it('the host picks the table', () => {
		expect(providerOf(GROQ.baseUrl)).toBe('groq');
		expect(providerOf(GEMINI.baseUrl)).toBe('gemini');
		expect(providerOf(OPENAI.baseUrl)).toBe('openai');
		expect(providerOf(ANTHROPIC.baseUrl)).toBe('anthropic');
		expect(providerOf(LOCAL.baseUrl)).toBe('other');
		expect(providerOf('https://notgroq.com.example/v1')).toBe('other');
		expect(hostOf('https://user:pw@api.groq.com:443/openai/v1?key=1')).toBe('api.groq.com');
		expect(hostOf('192.168.1.20:8000/v1')).toBe('192.168.1.20'); // leakcheck: allow (test vector)
		expect(hostOf('')).toBe('');
	});
	it('limit and requested: exact when whole, "~8k+" when the text was cut in the number', () => {
		expect(parseTokenLimit(GROQ_413_FULL)).toEqual({
			limit: 7000,
			requested: '8,421',
			unit: 'tokens/min',
			model: 'qwen/qwen3.8-27b',
			tier: 'on_demand'
		});
		expect(parseTokenLimit(parseErrorBody(GROQ_413_CUT).message)).toMatchObject({
			limit: 7000,
			requested: '~8k+',
			tier: 'on_demand'
		});
		expect(parseTokenLimit('Limit 7000, Requested 84')?.requested).toBe('~8k+');
		expect(parseTokenLimit('Limit 30000, Requested 4…')?.requested).toBe('~40k+');
		expect(parseTokenLimit('Limit 7000, Requested 8421.')?.requested).toBe('8,421');
		expect(
			parseTokenLimit('on tokens per day (TPD): Limit 500000, Used 499000, Requested 2000. Please')
		).toMatchObject({ limit: 500000, requested: '2,000', unit: 'tokens/day' });
		expect(parseTokenLimit(OPENAI_429_TPM)).toMatchObject({
			model: 'gpt-4o',
			limit: 30000,
			requested: '45,210'
		});
		expect(parseTokenLimit('nothing here')).toBe(null);
	});
	it('the wait a message asks for', () => {
		expect(parseRetrySec('Please try again in 7.16s.')).toBe(8);
		expect(parseRetrySec('Please retry in 34.512s.')).toBe(35);
		expect(parseRetrySec('try again in 1m20.5s')).toBe(81);
		expect(parseRetrySec('try again in 250ms')).toBe(1);
		expect(parseRetrySec('try later')).toBe(null);
	});
});

describe('197 error map: one sentence per provider shape', () => {
	it('Groq 413, the owner’s cut-off screen: model, tier, limit, and never a wrong exact figure', () => {
		const text = say(413, GROQ_413_CUT, GROQ);
		expect(text).toBe(
			'Too large for Groq on_demand tier, model qwen/qwen3.8-27b: this request is ~8k+ tokens, your limit is 7,000 tokens/min. Use a smaller tool set (compact) or another model/plan.'
		);
		expect(text).not.toMatch(/Request failed|\{/);
	});
	it('Groq 413, the whole body: the exact figure', () => {
		expect(say(413, GROQ_413_FULL, GROQ)).toMatch(
			/Too large for Groq on_demand tier, model qwen\/qwen3\.8-27b: this request is 8,421 tokens, your limit is 7,000 tokens\/min\./
		);
	});
	it('Groq 429: the wait from the message, the retries, the limit', () => {
		expect(say(429, GROQ_429, GROQ, { retried: 2 })).toBe(
			'Rate limited (429). Groq asks to wait 8 s. Tried again 2 times and it is still limited. Limit 6,000 tokens/min. Wait a little and send again, or switch model.'
		);
	});
	it('429: the Retry-After header wins over the message; no header and no message = no wait named', () => {
		expect(say(429, GROQ_429, GROQ, { retryAfter: '12' })).toMatch(/Groq asks to wait 12 s\./);
		expect(say(429, '', LOCAL, { retried: 1 })).toBe(
			'Rate limited (429). Tried again once and it is still limited. Wait a little and send again, or switch model.'
		);
		expect(
			mapProviderError({
				status: 429,
				retryAfter: 'Wed, 21 Oct 2026 07:28:30 GMT',
				now: Date.parse('Wed, 21 Oct 2026 07:28:00 GMT')
			})?.text
		).toMatch(/the provider asks to wait 30 s/);
	});
	it('Groq: a decommissioned model', () => {
		const e = explainAiError(new AiHttpError(404, GROQ_404), GROQ);
		expect(e).toEqual({
			id: 'model-gone',
			text: 'Model qwen/qwen3.8-27b is no longer available on Groq — pick another from the model list.',
			action: 'models'
		});
	});
	it('Gemini 404: a retired model; one closed to new users names the replacement Google gives', () => {
		const gone = explainAiError(new AiHttpError(404, GEMINI_404), GEMINI);
		expect(gone.text).toBe(
			'Model gemini-2.0-flash-exp is no longer available on Gemini — pick another from the model list.'
		);
		expect(gone.action).toBe('models');
		// the owner's sweep, verbatim
		const sweep =
			'[{"error":{"code":404,"message":"This model models/gemini-2.5-flash-lite is no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite for the latest features and improvements.","status":"NOT_FOUND"}}]';
		expect(
			explainAiError(new AiHttpError(404, sweep), { ...GEMINI, model: 'gemini-2.5-flash-lite' })
		).toEqual({
			id: 'model-gone',
			text: 'Model gemini-2.5-flash-lite is no longer available on Gemini — pick another from the model list. Gemini suggests gemini-3.5-flash-lite.',
			action: 'models'
		});
		expect(explainAiError(new AiHttpError(404, GEMINI_404_NEW_USERS), GEMINI).text).toBe(
			'Model gemini-2.0-flash-exp is no longer available on Gemini — pick another from the model list.'
		);
	});
	it('a model without tool use (the sweep: Gemini and Groq wording): it cannot build, pick another', () => {
		for (const [cfg, msg] of /** @type {const} */ ([
			[
				{ ...GEMINI, model: 'antigravity-preview-latest' },
				'Function calling is not enabled for models/antigravity-preview-latest'
			],
			[
				{ ...GEMINI, model: 'genie-4' },
				'models/genie-4 is only available through the Interactions API.'
			],
			[{ ...GROQ, model: 'allam-2-7b' }, '`tool calling` is not supported with this model']
		])) {
			const e = explainAiError(
				new AiHttpError(400, JSON.stringify({ error: { message: msg, code: 400 } })),
				cfg
			);
			expect(e).toEqual({
				id: 'no-tools',
				text:
					'Model ' +
					cfg.model +
					' cannot build in the scene (it has no tool use) — pick another model.',
				action: 'models'
			});
		}
	});
	it('Gemini 503: busy, not "server error"', () => {
		expect(say(503, GEMINI_503, GEMINI)).toBe(
			'Gemini is busy (503) — try again in a moment, or switch model.'
		);
	});
	it('Gemini 429: with a wait it is a rate limit, without one it is the quota', () => {
		expect(say(429, GEMINI_429, GEMINI)).toMatch(
			/^Rate limited \(429\)\. Gemini asks to wait 35 s\./
		);
		expect(say(429, GEMINI_429_DAY, GEMINI)).toBe(
			'This Gemini key has no quota for gemini-2.0-flash-exp (429) — a free key has none for most Pro and preview models. Pick a Flash-Lite model, or check the plan and billing.'
		);
	});
	it('OpenAI: too large for the plan (a 429 body), out of quota, a missing model, overloaded', () => {
		expect(say(429, OPENAI_429_TPM, OPENAI)).toBe(
			'Too large for OpenAI, model gpt-4o: this request is 45,210 tokens, your limit is 30,000 tokens/min. Use a smaller tool set (compact) or another model/plan.'
		);
		expect(say(429, OPENAI_429_QUOTA, OPENAI)).toMatch(/^Out of quota on this OpenAI key/);
		expect(explainAiError(new AiHttpError(404, OPENAI_404), OPENAI)).toMatchObject({
			id: 'model-gone',
			action: 'models'
		});
		expect(say(503, OPENAI_503, OPENAI)).toBe(
			'OpenAI is busy (503) — try again in a moment, or switch model.'
		);
	});
	it('Anthropic: a retired model, overloaded (529), rate limit, too large, a long prompt, no credit', () => {
		expect(explainAiError(new AiHttpError(404, ANTHROPIC_404), ANTHROPIC)).toEqual({
			id: 'model-gone',
			text: 'Model claude-3-sonnet-20240229 is no longer available on Anthropic — pick another from the model list.',
			action: 'models'
		});
		expect(say(529, ANTHROPIC_529, ANTHROPIC)).toBe(
			'Anthropic is busy (529) — try again in a moment, or switch model.'
		);
		expect(say(429, ANTHROPIC_429, ANTHROPIC, { retryAfter: '20' })).toMatch(
			/^Rate limited \(429\)\. Anthropic asks to wait 20 s\./
		);
		expect(say(413, ANTHROPIC_413, ANTHROPIC)).toBe(
			'Request too large for Anthropic, model claude-3-sonnet-20240229 (413): it is over this plan’s size limit. Use a smaller tool set (compact) or another model/plan.'
		);
		expect(say(400, ANTHROPIC_400_LONG, ANTHROPIC)).toBe(
			'The conversation is longer than the model’s context (213,042 tokens, the limit is 200,000) — start a new chat or use a smaller tool set (compact).'
		);
		expect(say(400, ANTHROPIC_400_CREDIT, ANTHROPIC)).toMatch(
			/^Out of credit on this Anthropic key/
		);
	});
	it('an unknown server keeps the hints it had: key, model, CORS, the plain fallbacks', () => {
		expect(say(404, '{"message":"The model `qwen` does not exist."}', LOCAL)).toMatch(
			/Unknown model/
		);
		expect(say(404, 'Not Found', LOCAL)).toMatch(/Endpoint not found/);
		expect(say(401, '', GROQ)).toBe('Invalid API key or unauthorized');
		expect(
			say(400, '{"error":{"message":"API key not valid. Please pass a valid API key."}}', GEMINI)
		).toMatch(/Key rejected/);
		expect(say(500, 'oops', LOCAL)).toBe('Provider server error (500)');
		expect(say(503, '', LOCAL)).toBe(
			'My vLLM is busy (503) — try again in a moment, or switch model.'
		);
		expect(say(503, '')).toBe('Provider is busy (503) — try again in a moment, or switch model.');
		expect(describeAiError(new TypeError('Failed to fetch'), LOCAL)).toMatch(
			/Could not reach the server/
		);
		expect(mapProviderError({ status: 418, body: 'teapot' })).toBe(null);
	});
});

describe('197 error map: off the boot', () => {
	it('aiErrors does not import the tables; without the chat client an error reads with the plain hints', async () => {
		const { readFileSync } = await import('node:fs');
		expect(
			readFileSync(new URL('../../src/lib/ai/aiErrors.js', import.meta.url), 'utf8')
		).not.toMatch(/from '\.\/errorMap/);
		expect(
			readFileSync(new URL('../../src/lib/ai/chatWaitCore.js', import.meta.url), 'utf8')
		).not.toMatch(/from '\.\/errorMap/);
		setErrorMapper(null);
		expect(bootDescribe(new AiHttpError(503, GEMINI_503), GEMINI)).toBe(
			'Provider server error (503)'
		);
		expect(bootDescribe(new AiHttpError(429, ''), GEMINI)).toBe(
			'Rate limited — slow down or check your quota'
		);
		setErrorMapper(mapProviderError);
		expect(bootDescribe(new AiHttpError(503, GEMINI_503), GEMINI)).toMatch(/Gemini is busy/);
	});
});

describe('197 error map: the table another module plugs into', () => {
	it('registerErrorRules adds a provider with its host; its rules come before the shared ones; an id is replaced', () => {
		registerErrorRules(
			'acme',
			[
				{
					id: 'rate',
					match: (e) => e.status === 429,
					text: (e) => e.name + ' says slow down (' + e.type + ')'
				}
			],
			{ host: /(^|\.)acme\.test$/, label: 'Acme' }
		);
		expect(providerOf('https://api.acme.test/v1')).toBe('acme');
		expect(
			mapProviderError({
				status: 429,
				body: '{"error":{"type":"slow"}}',
				baseUrl: 'https://api.acme.test/v1'
			})
		).toEqual({ id: 'rate', text: 'Acme says slow down (slow)' });
		// the shared rules still answer what the provider's table does not
		expect(mapProviderError({ status: 503, baseUrl: 'https://api.acme.test/v1' })?.text).toBe(
			'Acme is busy (503) — try again in a moment, or switch model.'
		);
		registerErrorRules('acme', [
			{ id: 'rate', match: (e) => e.status === 429, text: () => 'second' }
		]);
		expect(mapProviderError({ status: 429, baseUrl: 'https://api.acme.test/v1' })?.text).toBe(
			'second'
		);
		// a rule that throws is skipped, not the whole answer
		registerErrorRules(
			'acme',
			[
				{
					id: 'bad',
					match: () => {
						throw new Error('x');
					},
					text: () => 'never'
				}
			],
			{ replace: true }
		);
		expect(mapProviderError({ status: 429, baseUrl: 'https://api.acme.test/v1' })?.id).toBe('rate');
	});
});

describe('197 Details: the raw body without keys', () => {
	it('bearer tokens, key fields, key= in a URL and bare keys are redacted; the rest stays', () => {
		const raw = redactRaw(
			JSON.stringify({
				error: {
					message:
						'Incorrect API key provided: sk-proj-abcdefgh12345678. See https://x.test/v1?key=AIzaSyA-1234567890abcdefghij_KLMNOP&alt=sse'
				},
				headers: { Authorization: 'Bearer gsk_abcdefgh12345678', 'x-api-key': 'plainsecretvalue' },
				api_key: 'another-secret',
				model: 'gpt-4o'
			})
		);
		expect(raw).not.toMatch(/sk-proj|gsk_|AIza|plainsecretvalue|another-secret/);
		expect(raw).toMatch(/"model": "gpt-4o"/);
		expect(raw).toMatch(/\?key=\[redacted\]&alt=sse/);
		expect(raw).toMatch(/Incorrect API key provided: \[redacted\]/);
	});
	it('text that is not JSON is kept as text; a long body is capped and says by how much', () => {
		expect(redactRaw('upstream said: Bearer abcdef123456')).toBe(
			'upstream said: Bearer [redacted]'
		);
		const long = redactRaw('x'.repeat(5000), 100);
		expect(long.length).toBeLessThan(140);
		expect(long).toMatch(/… \(4900 more characters\)$/);
		expect(redactRaw({ a: 1, token: 't0ken-value' })).toMatch(/"token": "\[redacted\]"/);
	});
});
