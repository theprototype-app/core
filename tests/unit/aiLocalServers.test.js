import { describe, it, expect } from 'vitest';
import { PROVIDER_PRESETS, presetFor, normalizeBaseUrl } from '../../src/lib/ai/providers.js';
import { LOCAL_SERVERS, findLocalServers } from '../../src/lib/ai/localServers.js';

// connect-any-ai-finish: the hosted presets with a get-a-key link, the local-server presets,
// and the "Find local servers" probe (no key sent, nothing but the fixed loopback ports asked).
describe('provider presets', () => {
	it('has OpenAI and OpenRouter with their API bases', () => {
		expect(presetFor('openai').baseUrl).toBe('https://api.openai.com/v1');
		expect(presetFor('openrouter').baseUrl).toBe('https://openrouter.ai/api/v1');
	});
	it('gives every hosted preset an https get-a-key link and no local one', () => {
		for (const p of PROVIDER_PRESETS) {
			if (p.preset === 'custom') continue;
			if (p.local) expect(p.keyUrl, p.preset).toBeUndefined();
			else expect(p.keyUrl, p.preset).toMatch(/^https:\/\//);
		}
	});
	it('has one local preset per probed server, on loopback, unchanged by normalizing', () => {
		for (const key of LOCAL_SERVERS) {
			const p = presetFor(key);
			expect(p.preset).toBe(key);
			expect(p.local).toBe(true);
			expect(p.baseUrl).toMatch(/^http:\/\/localhost:\d+\/v1$/);
			expect(normalizeBaseUrl(p.baseUrl)).toBe(p.baseUrl);
		}
	});
	it('keeps Custom last and keys unique', () => {
		expect(PROVIDER_PRESETS.at(-1)?.preset).toBe('custom');
		const keys = PROVIDER_PRESETS.map((p) => p.preset);
		expect(new Set(keys).size).toBe(keys.length);
	});
});

/** @param {(url: string, init: any) => any} answer */
function fake(answer) {
	/** @type {{url: string, init: any}[]} */
	const calls = [];
	const fetchImpl = async (/** @type {any} */ url, /** @type {any} */ init) => {
		calls.push({ url: String(url), init });
		return answer(String(url), init);
	};
	return { calls, fetchImpl: /** @type {typeof fetch} */ (fetchImpl) };
}
const down = () => {
	throw new TypeError('Failed to fetch');
};
const json = (/** @type {any} */ body, status = 200) => new Response(JSON.stringify(body), { status });

describe('findLocalServers', () => {
	it('finds nothing when every port is closed', async () => {
		const f = fake(down);
		expect(await findLocalServers({ fetchImpl: f.fetchImpl })).toEqual([]);
	});
	it('lists a server with its models, and one that wants a key', async () => {
		const f = fake((url) => {
			if (url.includes(':11434/')) return json({ data: [{ id: 'qwen3:8b' }, { id: 'llama3' }] });
			if (url.includes(':8000/')) return json({ error: 'no' }, 401);
			return down();
		});
		const found = await findLocalServers({ fetchImpl: f.fetchImpl });
		expect(found).toEqual([
			{ preset: 'ollama', label: 'Ollama', baseUrl: 'http://localhost:11434/v1', state: 'ok', models: ['qwen3:8b', 'llama3'] },
			{ preset: 'vllm', label: 'vLLM', baseUrl: 'http://localhost:8000/v1', state: 'key', models: [] }
		]);
	});
	it('reports a server that answers but refuses this site as blocked', async () => {
		const f = fake((url, init) => {
			if (url.includes(':1234/')) {
				if (init.mode === 'no-cors') return new Response(null);
				return down();
			}
			return down();
		});
		const found = await findLocalServers({ fetchImpl: f.fetchImpl });
		expect(found.map((s) => [s.preset, s.state])).toEqual([['lmstudio', 'blocked']]);
	});
	it('ignores a port that serves something else', async () => {
		const f = fake((url) => (url.includes(':8080/') ? new Response('<html>', { status: 404 }) : url.includes(':8000/') ? json({ hello: 1 }) : down()));
		expect(await findLocalServers({ fetchImpl: f.fetchImpl })).toEqual([]);
	});
	it('sends no key or cookie, follows no redirect, and asks only the listed loopback addresses', async () => {
		const f = fake(down);
		await findLocalServers({ fetchImpl: f.fetchImpl });
		const allowed = LOCAL_SERVERS.map((key) => presetFor(key).baseUrl);
		for (const c of f.calls) {
			expect(allowed.some((base) => c.url === base || c.url === base + '/models'), c.url).toBe(true);
			expect(c.init.headers).toBeUndefined();
			expect(c.init.credentials).toBe('omit');
			if (c.init.mode !== 'no-cors') expect(c.init.redirect).toBe('error');
		}
		expect(f.calls.length).toBeGreaterThan(0);
	});
});
