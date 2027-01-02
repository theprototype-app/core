import { describe, it, expect, vi, afterEach } from 'vitest';
import { carriesKey, keyedInit, fetchKeyed, AiRedirectError, redirectRefusedMessage } from '../../src/lib/ai/aiErrors.js';
import { fetchSpeech, listTtsChoices, describeTtsError, normalizeTtsConfig } from '../../src/lib/ai/tts.js';
import { transcribe, describeSttError, normalizeSttConfig } from '../../src/lib/ai/stt.js';
import { testMeshProvider } from '../../src/lib/ai/meshTest.js';
import * as meshy from '../../src/lib/ai/meshAdapters/meshy.js';
import * as comfyui from '../../src/lib/ai/meshAdapters/comfyui.js';

// keyed-fetch-redirects: the rule of provider-redirect (core #906) for every other request that
// carries a key: speech, transcription, the mesh providers and their Test. With a key the request
// stops at a redirect and the message says so; without a key it is sent as before.

const REDIRECT = { type: 'opaqueredirect', ok: false, status: 0, text: async () => '', json: async () => ({}) };
/** @param {(url: string, init: any) => any} impl */
function stubFetch(impl) {
	const calls = /** @type {{url: string, init: any}[]} */ ([]);
	vi.stubGlobal('fetch', async (/** @type {string} */ url, /** @type {any} */ init) => {
		calls.push({ url, init });
		return impl(url, init);
	});
	return calls;
}
const json = (/** @type {any} */ body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
const REFUSED = /^Redirect refused: gw\.example\.net answered with a redirect/;

afterEach(() => vi.unstubAllGlobals());

describe('the shared helper', () => {
	it('reads the key from the headers: object, pairs or Headers, any case; a blank value is no key', () => {
		expect(carriesKey({ headers: { Authorization: 'Bearer k' } })).toBe(true);
		expect(carriesKey({ headers: { 'X-API-Key': 'k' } })).toBe(true);
		expect(carriesKey({ headers: [['xi-api-key', 'k']] })).toBe(true);
		expect(carriesKey({ headers: new Headers({ authorization: 'Bearer k' }) })).toBe(true);
		expect(carriesKey({ headers: { Authorization: '' } })).toBe(false);
		expect(carriesKey({ headers: { 'Content-Type': 'application/json' } })).toBe(false);
		expect(carriesKey({})).toBe(false);
		expect(carriesKey(undefined)).toBe(false);
	});
	it('keyed init stops at a redirect; an unkeyed init is the same object', () => {
		expect(keyedInit({ method: 'POST', headers: { Authorization: 'Bearer k' } })).toEqual({ method: 'POST', headers: { Authorization: 'Bearer k' }, redirect: 'manual' });
		const plain = { method: 'POST', headers: { 'Content-Type': 'application/json' } };
		expect(keyedInit(plain)).toBe(plain);
	});
	it('a keyed request that met a redirect throws the plain sentence, without the key', async () => {
		const calls = stubFetch(() => REDIRECT);
		const e = await fetchKeyed('https://gw.example.net/v1/x', { headers: { Authorization: 'Bearer sk-secret' } }).catch((x) => x);
		expect(e).toBeInstanceOf(AiRedirectError);
		expect(e.message).toBe(redirectRefusedMessage('gw.example.net'));
		expect(e.message).not.toMatch(/sk-secret/);
		expect(calls.length).toBe(1);
		expect(calls[0].init.redirect).toBe('manual');
	});
	it('an unkeyed request is passed through untouched', async () => {
		const calls = stubFetch(() => json({ ok: 1 }));
		const init = { method: 'GET' };
		const res = await fetchKeyed('https://gw.example.net/v1/x', init);
		expect(res.ok).toBe(true);
		expect(calls[0].init).toBe(init);
	});
});

describe('tts.js', () => {
	const config = normalizeTtsConfig({ preset: 'custom', baseUrl: 'https://gw.example.net/v1', apiKey: 'sk-secret', format: 'wav', speed: 1 });
	it('speech with a key: stops at a redirect and says so', async () => {
		const calls = stubFetch(() => REDIRECT);
		const e = await fetchSpeech('Hi.', { model: 'm', voice: 'v' }, { config }).catch((x) => x);
		expect(e).toBeInstanceOf(AiRedirectError);
		expect(describeTtsError(e)).toMatch(REFUSED);
		expect(calls.length).toBe(1);
		expect(calls[0].init.redirect).toBe('manual');
		expect(calls[0].init.headers.Authorization).toBe('Bearer sk-secret');
	});
	it('speech without a key: no redirect mode set (follows, as before)', async () => {
		const calls = stubFetch(() => new Response(new Uint8Array(200), { status: 200 }));
		await fetchSpeech('Hi.', { model: 'm', voice: 'v' }, { config: { ...config, apiKey: '' } });
		expect('redirect' in calls[0].init).toBe(false);
	});
	it('the lists: keyed requests stop at a redirect and the lists stay empty; unkeyed unchanged', async () => {
		let calls = stubFetch(() => REDIRECT);
		expect(await listTtsChoices({ config })).toEqual({ models: [], voices: [] });
		expect(calls.length).toBe(2);
		expect(calls.every((c) => c.init.redirect === 'manual')).toBe(true);
		calls = stubFetch(() => json({ data: [{ id: 'kokoro' }] }));
		await listTtsChoices({ config: { ...config, apiKey: '' } });
		expect(calls.length).toBeGreaterThan(0);
		expect(calls.some((c) => 'redirect' in c.init)).toBe(false);
	});
});

describe('stt.js', () => {
	const blob = new Blob([new Uint8Array(8)], { type: 'audio/webm' });
	it('transcription with a key: stops at a redirect and says so', async () => {
		const calls = stubFetch(() => REDIRECT);
		const config = { ...normalizeSttConfig({ preset: 'custom', apiKey: 'sk-secret' }), baseUrl: 'https://gw.example.net/v1', model: 'whisper' };
		const e = await transcribe(blob, { config }).catch((x) => x);
		expect(e).toBeInstanceOf(AiRedirectError);
		expect(describeSttError(e)).toMatch(REFUSED);
		expect(calls.length).toBe(1);
		expect(calls[0].init.redirect).toBe('manual');
	});
	it('transcription without a key: no redirect mode set', async () => {
		const calls = stubFetch(() => new Response('hello', { status: 200, headers: { 'content-type': 'text/plain' } }));
		const config = { ...normalizeSttConfig({ preset: 'custom', apiKey: '' }), baseUrl: 'http://127.0.0.1:8000/v1', model: 'whisper' };
		expect(await transcribe(blob, { config })).toBe('hello');
		expect('redirect' in calls[0].init).toBe(false);
	});
});

describe('meshTest.js', () => {
	it('Meshy Test: a redirect is refused, named, and is not "could not reach"', async () => {
		const calls = stubFetch(() => REDIRECT);
		const r = await testMeshProvider({ kind: 'meshy', baseUrl: 'https://gw.example.net', apiKey: 'msy-secret' });
		expect(r.ok).toBe(false);
		expect(r.detail).toMatch(REFUSED);
		expect(r.detail).not.toMatch(/Could not reach|msy-secret/);
		expect(calls.length).toBe(1);
		expect(calls[0].init.redirect).toBe('manual');
	});
	it('ComfyUI Test with a token: refused; without one: sent as before', async () => {
		let calls = stubFetch(() => REDIRECT);
		const r = await testMeshProvider({ kind: 'comfyui', baseUrl: 'https://gw.example.net', apiKey: 'tok' });
		expect(r.detail).toMatch(REFUSED);
		calls = stubFetch(() => json({}));
		const ok = await testMeshProvider({ kind: 'comfyui', baseUrl: 'http://192.168.0.20:8188', apiKey: '', workflowJson: '{"1":{"text":"{{PROMPT}}"}}' }); // leakcheck: allow (test vector)
		expect(ok.ok).toBe(true);
		expect('redirect' in calls[0].init).toBe(false);
	});
	it('a network failure still reads as could not reach', async () => {
		stubFetch(() => {
			throw new TypeError('Failed to fetch');
		});
		const r = await testMeshProvider({ kind: 'meshy', baseUrl: 'https://gw.example.net', apiKey: 'k' });
		expect(r.detail).toBe('Could not reach https://gw.example.net');
	});
});

describe('meshAdapters/meshy.js', () => {
	const config = { kind: 'meshy', label: 'Meshy', baseUrl: 'https://gw.example.net', apiKey: 'msy-secret', mode: 'preview' };
	it('submit: stops at a redirect, the error message is the plain sentence', async () => {
		const calls = stubFetch(() => REDIRECT);
		const e = await meshy.submit(config, { prompt: 'a chair' }).catch((x) => x);
		expect(e).toBeInstanceOf(AiRedirectError);
		expect(e.message).toMatch(REFUSED);
		expect(calls.length).toBe(1);
		expect(calls[0].init.redirect).toBe('manual');
	});
	it('poll: a redirect is an error result, not a throw the job would poll through', async () => {
		const calls = stubFetch(() => REDIRECT);
		const r = await meshy.poll(config, { taskId: 't1', phase: 'preview', mode: 'preview' });
		expect(r.status).toBe('error');
		expect(r.error).toMatch(REFUSED);
		expect(calls[0].init.redirect).toBe('manual');
	});
	it('poll: a network blip still throws (the job keeps polling)', async () => {
		stubFetch(() => {
			throw new TypeError('Failed to fetch');
		});
		await expect(meshy.poll(config, { taskId: 't1', phase: 'preview', mode: 'preview' })).rejects.toBeInstanceOf(TypeError);
	});
	it('the result download carries no key and no redirect mode (a signed CDN address may redirect)', async () => {
		const calls = stubFetch(() => new Response(new Uint8Array(16), { status: 200 }));
		await meshy.fetchResult({ ...config, proxyUrl: '' }, { url: 'https://cdn.example.org/a.glb' });
		expect(calls.length).toBe(1);
		expect(calls[0].init?.headers).toBeUndefined();
		expect(calls[0].init?.redirect).toBeUndefined();
	});
});

describe('meshAdapters/comfyui.js', () => {
	const workflowJson = '{"1":{"inputs":{"text":"{{PROMPT}}"}}}';
	const keyed = { kind: 'comfyui', label: 'ComfyUI', baseUrl: 'https://gw.example.net', apiKey: 'tok-secret', workflowJson };
	const lan = { ...keyed, baseUrl: 'http://192.168.0.20:8188', apiKey: '' }; // leakcheck: allow (test vector)
	it('submit with a token: stops at a redirect', async () => {
		const calls = stubFetch(() => REDIRECT);
		const e = await comfyui.submit(keyed, { prompt: 'a chair', seed: 1 }).catch((x) => x);
		expect(e).toBeInstanceOf(AiRedirectError);
		expect(e.message).toMatch(REFUSED);
		expect(calls.length).toBe(1);
		expect(calls[0].init.redirect).toBe('manual');
	});
	it('submit on a LAN without a token: no redirect mode set', async () => {
		const calls = stubFetch(() => json({ prompt_id: 'p1' }));
		await comfyui.submit(lan, { prompt: 'a chair', seed: 1 });
		expect('redirect' in calls[0].init).toBe(false);
	});
	it('poll with a token: a redirect is an error result; without one unchanged', async () => {
		let calls = stubFetch(() => REDIRECT);
		const r = await comfyui.poll(keyed, { promptId: 'p1' });
		expect(r.status).toBe('error');
		expect(r.error).toMatch(REFUSED);
		calls = stubFetch(() => json({}));
		expect((await comfyui.poll(lan, { promptId: 'p1' })).status).toBe('running');
		expect('redirect' in calls[0].init).toBe(false);
	});
	it('the picture upload and the result download with a token stop at a redirect too', async () => {
		let calls = stubFetch(() => REDIRECT);
		const up = await comfyui
			.submit({ ...keyed, workflowJson: '{"1":{"inputs":{"text":"{{PROMPT}}","image":"{{IMAGE}}"}}}' }, { prompt: 'x', seed: 1, image: { data: 'AAAA', mimeType: 'image/png' } })
			.catch((x) => x);
		expect(up).toBeInstanceOf(AiRedirectError);
		expect(calls.length).toBe(1);
		expect(calls[0].url).toMatch(/\/upload\/image$/);
		expect(calls[0].init.redirect).toBe('manual');
		calls = stubFetch(() => REDIRECT);
		const down = await comfyui.fetchResult(keyed, { filename: 'a.glb', subfolder: '', type: 'output' }).catch((x) => x);
		expect(down).toBeInstanceOf(AiRedirectError);
		expect(calls[0].init.redirect).toBe('manual');
	});
});
