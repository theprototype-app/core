import { describe, it, expect, vi, afterEach } from 'vitest';
import {
	providerInit,
	testConnection,
	chatOnce,
	describeAiError,
	AiRedirectError
} from '../../src/lib/ai/client.js';
import { redirectRefusedMessage } from '../../src/lib/ai/aiErrors.js';

// provider-redirect: a provider request that carries the API key never follows a redirect, and the
// message says a redirect was refused. A request without a key follows as before. Test connection
// tells three things apart: redirect refused / CORS / could not reach.

/** @param {(url: string, init: RequestInit) => Promise<any>} impl */
function stubFetch(impl) {
	const calls = /** @type {{url: string, init: any}[]} */ ([]);
	vi.stubGlobal('fetch', (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
		calls.push({ url, init });
		return impl(url, init);
	});
	return calls;
}
const cfg = (/** @type {string} */ baseUrl, apiKey = '') => ({
	id: 't',
	preset: 'custom',
	label: '',
	baseUrl,
	apiKey,
	model: 'm'
});
const REDIRECT = { type: 'opaqueredirect', ok: false, status: 0, text: async () => '', json: async () => ({}) };
const netFail = async () => {
	throw new TypeError('Failed to fetch');
};

afterEach(() => vi.unstubAllGlobals());

describe('the request init', () => {
	it('with a key: stops at a redirect', () => {
		expect(providerInit(cfg('https://a.example/v1', 'sk-secret'), { method: 'POST' })).toEqual({
			method: 'POST',
			redirect: 'manual'
		});
	});
	it('without a key: unchanged (follows)', () => {
		const init = { method: 'POST' };
		expect(providerInit(cfg('https://a.example/v1'), init)).toBe(init);
		expect('redirect' in providerInit(cfg('https://a.example/v1'))).toBe(false);
	});
});

describe('Test connection', () => {
	it('keyed request met a redirect: says so, names the host, asks nothing more', async () => {
		const calls = stubFetch(async () => REDIRECT);
		const r = await testConnection(cfg('https://gw.example.net/v1', 'sk-secret'));
		expect(r.ok).toBe(false);
		expect(r.detail).toMatch(/^Redirect refused: gw\.example\.net answered with a redirect/);
		expect(r.detail).not.toMatch(/CORS|Could not reach|sk-secret/);
		expect(calls.length).toBe(1); // no probe, no completion
		expect(calls[0].url).toBe('https://gw.example.net/v1/models');
		expect(calls[0].init.redirect).toBe('manual');
		expect(calls[0].init.headers.Authorization).toBe('Bearer sk-secret');
	});
	it('every keyed request of the test carries redirect manual; the probe carries no key', async () => {
		// /models answers 404 (no list), so the completion decides, and it meets the redirect
		const calls = stubFetch(async (url) =>
			url.endsWith('/models') ? { type: 'cors', ok: false, status: 404, text: async () => '' } : REDIRECT
		);
		const r = await testConnection(cfg('https://gw.example.net/v1', 'sk-secret'));
		expect(r.detail).toMatch(/^Redirect refused/);
		expect(calls.map((c) => c.url)).toEqual([
			'https://gw.example.net/v1/models',
			'https://gw.example.net/v1/chat/completions'
		]);
		for (const c of calls) expect(c.init.redirect).toBe('manual');
	});
	it('without a key the requests follow redirects as before', async () => {
		const calls = stubFetch(async () => ({
			type: 'cors',
			ok: true,
			status: 200,
			json: async () => ({ data: [{ id: 'm' }] })
		}));
		const r = await testConnection(cfg('https://gw.example.net/v1'));
		expect(r.ok).toBe(true);
		expect('redirect' in calls[0].init).toBe(false);
		expect(calls[0].init.headers.Authorization).toBeUndefined();
	});
	it('three results, three messages: redirect refused / CORS / could not reach', async () => {
		const config = cfg('https://gw.example.net/v1', 'sk-secret');
		stubFetch(async () => REDIRECT);
		const redirect = (await testConnection(config)).detail;
		vi.unstubAllGlobals();
		// the keyed request fails, the keyless no-cors probe is answered
		const corsCalls = stubFetch(async (_u, init) => (init.mode === 'no-cors' ? { type: 'opaque' } : netFail()));
		const cors = (await testConnection(config)).detail;
		expect(corsCalls[1].init.redirect).toBe('follow');
		expect(JSON.stringify(corsCalls[1].init)).not.toMatch(/sk-secret|Bearer|Authorization/);
		vi.unstubAllGlobals();
		stubFetch(netFail);
		const down = (await testConnection(config)).detail;
		expect(redirect).toMatch(/^Redirect refused/);
		expect(cors).toMatch(/browser blocked it \(CORS\)/);
		expect(down).toMatch(/^Could not reach gw\.example\.net/);
		expect(cors).not.toMatch(/[Rr]edirect/);
		expect(down).not.toMatch(/[Rr]edirect|CORS/);
	});
});

describe('chat', () => {
	it('a keyed chat request that met a redirect throws AiRedirectError with the same words', async () => {
		const calls = stubFetch(async () => REDIRECT);
		const config = cfg('https://gw.example.net/v1', 'sk-secret');
		const err = await chatOnce({ config, messages: [{ role: 'user', content: 'hi' }] }).catch((e) => e);
		expect(err).toBeInstanceOf(AiRedirectError);
		expect(calls[0].init.redirect).toBe('manual');
		expect(describeAiError(err, config)).toBe(redirectRefusedMessage('gw.example.net'));
		expect(describeAiError(err, config)).not.toMatch(/sk-secret/);
	});
});

// the Anthropic wire (2.0) carries the key in its own header: the same rule holds there
describe('anthropic provider: a keyed request stops at a redirect', () => {
	afterEach(() => vi.unstubAllGlobals());
	it('probe with a key: redirect manual, opaque redirect = AiRedirectError', async () => {
		const { anthropicProbe } = await import('../../src/lib/ai/anthropicCall.js');
		const calls = stubFetch(async () => ({ type: 'opaqueredirect', ok: false, status: 0 }));
		await expect(anthropicProbe({ ...cfg('https://api.anthropic.com/v1', 'k'), preset: 'anthropic' })).rejects.toBeInstanceOf(AiRedirectError);
		expect(calls[0].init.redirect).toBe('manual');
	});
	it('without a key the request is unchanged', async () => {
		const { anthropicProbe } = await import('../../src/lib/ai/anthropicCall.js');
		const calls = stubFetch(async () => ({ type: 'basic', ok: true, status: 200 }));
		await anthropicProbe({ ...cfg('https://api.anthropic.com/v1'), preset: 'anthropic' });
		expect(calls[0].init.redirect).toBeUndefined();
	});
});
