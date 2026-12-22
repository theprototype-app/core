import { describe, it, expect, vi, afterEach } from 'vitest';
import { isPrivateHost, corsBlockedMessage, PRIVATE_NETWORK_HINT } from '../../src/lib/ai/url.js';
import { diagnoseNetwork, probeInit } from '../../src/lib/ai/client.js';

// provider-cors-message (gap 8): Settings > AI > Test said "Could not reach" or a generic CORS line
// where the real fault was `Access-Control-Allow-Headers: *` without Authorization. claude:9's
// conditions: the probe goes only to the typed URL, once, with no key, headers or cookies, and the
// message never claims more than the probe proved.

/** @param {(url: string, init: RequestInit) => Promise<any>} impl */
function stubFetch(impl) {
	const calls = /** @type {{url: string, init: RequestInit}[]} */ ([]);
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

afterEach(() => vi.unstubAllGlobals());

describe('the probe request', () => {
	it('carries no key, no headers, no cookies, no referrer (redirect stays follow: no-cors refuses any other)', () => {
		const init = /** @type {any} */ (probeInit());
		expect(init.mode).toBe('no-cors');
		expect(init.credentials).toBe('omit');
		expect(init.redirect).toBe('follow');
		expect(init.referrerPolicy).toBe('no-referrer');
		expect(init.method).toBe('GET');
		expect('headers' in init).toBe(false);
		expect('body' in init).toBe(false);
		expect(JSON.stringify(init)).not.toMatch(/Bearer|Authorization|sk-secret/i);
	});
	it('goes once, to the typed URL only, even with a key configured', async () => {
		const calls = stubFetch(async () => ({ type: 'opaque' }));
		await diagnoseNetwork(cfg('gw.example.net:8443/v1/chat/completions', 'sk-secret'));
		expect(calls.length).toBe(1);
		expect(calls[0].url).toBe('https://gw.example.net:8443/v1');
		expect(JSON.stringify(calls[0].init)).not.toMatch(/sk-secret|Bearer|Authorization/);
		expect(/** @type {any} */ (calls[0].init).headers).toBeUndefined();
	});
	it('logs nothing about the endpoint', async () => {
		const spies = ['log', 'info', 'warn', 'error', 'debug'].map((k) =>
			vi.spyOn(console, /** @type {any} */ (k)).mockImplementation(() => {})
		);
		stubFetch(async () => {
			throw new TypeError('Failed to fetch');
		});
		await diagnoseNetwork(cfg('https://gw.example.net/v1', 'sk-secret'));
		for (const s of spies) expect(s).not.toHaveBeenCalled();
		for (const s of spies) s.mockRestore();
	});
});

describe('the three messages', () => {
	it('(b) the probe answered: CORS, and Authorization named when a key was sent', async () => {
		stubFetch(async () => ({ type: 'opaque' }));
		const withKey = await diagnoseNetwork(cfg('https://gw.example.net/v1', 'k'));
		expect(withKey).toMatch(/server is up but the browser blocked it \(CORS\)/);
		expect(withKey).toMatch(/name Authorization in Access-Control-Allow-Headers/);
		const noKey = await diagnoseNetwork(cfg('https://gw.example.net/v1'));
		expect(noKey).toMatch(/\(CORS\)/);
		expect(noKey).not.toMatch(/Authorization/);
		expect(noKey).toMatch(/Access-Control-Allow-Origin/);
	});
	it('(a) the probe also failed: never CORS', async () => {
		stubFetch(async () => {
			throw new TypeError('Failed to fetch');
		});
		const msg = await diagnoseNetwork(cfg('https://gw.example.net/v1', 'k'));
		expect(msg).toMatch(/^Could not reach gw\.example\.net/);
		expect(msg).not.toMatch(/CORS|blocked it/);
		expect(msg).not.toContain(PRIVATE_NETWORK_HINT);
	});
	it('(a) a local-network address from a public page adds the private-network possibility, not a claim', async () => {
		vi.stubGlobal('location', { protocol: 'https:', hostname: 'theprototype.app' });
		stubFetch(async () => {
			throw new TypeError('Failed to fetch');
		});
		const msg = await diagnoseNetwork(cfg('https://192.168.1.20:8443/v1', 'k')); // leakcheck: allow (test vector)
		expect(msg).toMatch(/^Could not reach 192\.168\.1\.20:8443/);
		expect(msg).toContain(PRIVATE_NETWORK_HINT);
		expect(msg).not.toMatch(/\(CORS\)/);
		// the same address from a page on this computer: no such rule applies
		vi.stubGlobal('location', { protocol: 'https:', hostname: 'localhost' });
		expect(await diagnoseNetwork(cfg('https://192.168.1.20:8443/v1', 'k'))).not.toContain( // leakcheck: allow (test vector)
			PRIVATE_NETWORK_HINT
		);
	});
	it('a timeout and a cancel keep their own words', async () => {
		stubFetch(async () => {
			throw Object.assign(new Error('t'), { name: 'TimeoutError' });
		});
		expect(await diagnoseNetwork(cfg('https://gw.example.net/v1'))).toMatch(
			/^No answer from gw\.example\.net/
		);
		stubFetch(async () => {
			throw Object.assign(new Error('a'), { name: 'AbortError' });
		});
		expect(await diagnoseNetwork(cfg('https://gw.example.net/v1'))).toBe('Cancelled');
	});
});

describe('url.js helpers', () => {
	it('isPrivateHost', () => {
		for (const h of [
			'localhost',
			'127.0.0.1',
			'10.0.0.5', // leakcheck: allow (test vector)
			'192.168.0.16', // leakcheck: allow (test vector)
			'172.16.0.1', // leakcheck: allow (test vector)
			'172.31.9.9', // leakcheck: allow (test vector)
			'169.254.1.1', // leakcheck: allow (test vector)
			'[::1]',
			'fd12:3456::1',
			'nas.local'
		])
			expect(isPrivateHost(h), h).toBe(true);
		for (const h of [
			'theprototype.app',
			'8.8.8.8',
			'172.32.0.1', // leakcheck: allow (test vector)
			'192.169.0.1', // leakcheck: allow (test vector)
			'api.openai.com',
			'',
			'2001:db8::1'
		])
			expect(isPrivateHost(h), h).toBe(false);
	});
	it('corsBlockedMessage names the known server flag', () => {
		expect(corsBlockedMessage('ollama', false)).toMatch(/OLLAMA_ORIGINS/);
		expect(corsBlockedMessage('unknown', true)).not.toMatch(/\(\)/);
	});
});
