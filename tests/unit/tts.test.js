import { describe, it, expect, afterEach, vi } from 'vitest';
import { get } from 'svelte/store';
import { TTS_PRESETS, ttsPresetFor, normalizeTtsConfig, ttsConfig, setTtsConfig, setTtsVoice, applyTtsPreset, ttsReady, ttsMissing, serverVoiceFor, fetchSpeech, listTtsChoices, describeTtsError, resetTts } from '../../src/lib/ai/tts.js';
import { createSpeechQueue } from '../../src/lib/ai/ttsPlayback.js';
import { AiHttpError } from '../../src/lib/ai/client.js';
import { replySpeech, speakReplies, loadSpeech } from '../../src/lib/ai/aiState.js';

// fw-voice-replies: the spoken-replies config, the OpenAI-style /audio/speech call, and the one queue
// (order, the next sentence fetched while one plays, stop at once, a failed sentence drops the rest).

afterEach(() => {
	vi.unstubAllGlobals();
	resetTts();
	setTtsConfig({ apiKey: '' });
	speakReplies.set(false);
});

describe('engines', () => {
	it('ships the four engines, the browser voice first (the default), and no address for a person\'s own server', () => {
		expect(TTS_PRESETS.map((p) => p.preset)).toEqual(['browser', 'openai', 'custom', 'lab']);
		expect(ttsPresetFor('openai')).toMatchObject({ baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini-tts', defaultVoice: 'alloy', needsKey: true });
		expect(ttsPresetFor('custom')).toMatchObject({ baseUrl: '', needsKey: false, server: true });
		expect(ttsPresetFor('lab')).toMatchObject({ baseUrl: '', needsKey: false, server: true, label: 'Mac/PC lab (OpenAI-style)' });
		expect(ttsPresetFor('nope').preset).toBe('browser');
	});
	it('the default is the browser voice, short replies', () => {
		expect(normalizeTtsConfig(null)).toEqual({ preset: 'browser', baseUrl: '', apiKey: '', format: 'mp3', speed: 1, length: 'short', voices: { en: { model: '', voice: '' }, ru: { model: '', voice: '' } } });
	});
	it('normalising: speed is clamped; a pasted /audio/speech tail is forgiven', () => {
		expect(normalizeTtsConfig({ speed: 9 }).speed).toBe(2);
		expect(normalizeTtsConfig({ speed: 0.1 }).speed).toBe(0.5);
		expect(normalizeTtsConfig({ speed: 'fast' }).speed).toBe(1);
		expect(normalizeTtsConfig({ format: 'exe' }).format).toBe('mp3');
		expect(normalizeTtsConfig({ length: 'everything' }).length).toBe('short');
		expect(normalizeTtsConfig({ preset: 'custom', baseUrl: 'http://127.0.0.1:8000/v1/audio/speech' }).baseUrl).toBe('http://127.0.0.1:8000/v1');
		expect(normalizeTtsConfig({ preset: 'browser', baseUrl: 'http://x/v1' }).baseUrl).toBe('');
	});
	it('switching engine moves the address and the voices but keeps the key and the speed', () => {
		setTtsConfig({ apiKey: 'sk-1', speed: 1.25 });
		applyTtsPreset('openai');
		expect(get(ttsConfig)).toMatchObject({ preset: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-1', speed: 1.25, voices: { en: { model: 'gpt-4o-mini-tts', voice: 'alloy' }, ru: { model: 'gpt-4o-mini-tts', voice: 'alloy' } } });
		applyTtsPreset('lab');
		expect(get(ttsConfig)).toMatchObject({ preset: 'lab', baseUrl: '', voices: { en: { model: '', voice: '' }, ru: { model: '', voice: '' } } });
	});
	it('ready: OpenAI needs a key, a person\'s own server only an address', () => {
		applyTtsPreset('openai');
		expect(ttsReady()).toBe(false);
		expect(ttsMissing()).toBe('Needs an API key');
		setTtsConfig({ apiKey: 'sk-1' });
		expect(ttsReady()).toBe(true);
		applyTtsPreset('custom');
		setTtsConfig({ apiKey: '' });
		expect(ttsMissing()).toBe('Needs a base URL');
		setTtsConfig({ baseUrl: 'http://127.0.0.1:8000/v1' });
		expect(ttsReady()).toBe(true);
		expect(ttsMissing()).toBe('');
	});
	it('the switch is its own store and key (aiSpeak), apart from the engine config; only `true` switches it on', () => {
		expect(get(speakReplies)).toBe(false);
		speakReplies.set(true);
		expect(get(speakReplies)).toBe(true);
		expect('speak' in get(ttsConfig)).toBe(false);
		speakReplies.set(/** @type {any} */ ('on'));
		expect(get(speakReplies)).toBe(false);
	});
	it('a Settings reset goes back to the browser voice and keeps the key', () => {
		applyTtsPreset('openai');
		setTtsConfig({ apiKey: 'sk-1', speed: 1.5, length: 'full' });
		resetTts();
		expect(get(ttsConfig)).toMatchObject({ preset: 'browser', baseUrl: '', apiKey: 'sk-1', speed: 1, length: 'short' });
	});
	it('the one loader is exported by the boot leaf (the e2e suite ai-speak drives it: the assistant chunk does not load under vitest)', () => {
		expect(typeof loadSpeech).toBe('function');
	});
});

describe('a voice per language', () => {
	it('each language has its own model and voice; a language with neither stays silent', () => {
		applyTtsPreset('custom');
		setTtsConfig({ baseUrl: 'http://127.0.0.1:8000/v1' });
		setTtsVoice('en', { model: 'kokoro', voice: 'af_heart' });
		const cfg = get(ttsConfig);
		expect(serverVoiceFor(cfg, 'en')).toEqual({ model: 'kokoro', voice: 'af_heart' });
		expect(serverVoiceFor(cfg, 'ru')).toBe(null);
		expect(serverVoiceFor(cfg, 'other')).toBe(null);
		setTtsVoice('ru', { model: 'piper', voice: 'irina' });
		expect(serverVoiceFor(get(ttsConfig), 'ru')).toEqual({ model: 'piper', voice: 'irina' });
		expect(serverVoiceFor(get(ttsConfig), 'en')).toEqual({ model: 'kokoro', voice: 'af_heart' });
	});
	it('OpenAI\'s voices speak every language: another script borrows the English row', () => {
		applyTtsPreset('openai');
		expect(serverVoiceFor(get(ttsConfig), 'other')).toEqual({ model: 'gpt-4o-mini-tts', voice: 'alloy' });
		expect(serverVoiceFor(get(ttsConfig), 'ru')).toEqual({ model: 'gpt-4o-mini-tts', voice: 'alloy' });
	});
});

describe('fetchSpeech: the OpenAI-style /audio/speech call', () => {
	const config = normalizeTtsConfig({ preset: 'custom', baseUrl: 'http://127.0.0.1:8000/v1/', apiKey: '', format: 'wav', speed: 1 });
	const audio = () => new Response(new Uint8Array(200), { status: 200, headers: { 'content-type': 'audio/wav' } });
	it('posts {model, voice, input, response_format} as JSON, with no Authorization when there is no key', async () => {
		const fetchMock = vi.fn(async () => audio());
		vi.stubGlobal('fetch', fetchMock);
		const bytes = await fetchSpeech('Added three trees.', { model: 'kokoro', voice: 'af_heart' }, { config });
		expect(bytes.byteLength).toBe(200);
		const [url, init] = /** @type {any} */ (fetchMock.mock.calls[0]);
		expect(url).toBe('http://127.0.0.1:8000/v1/audio/speech');
		expect(init.method).toBe('POST');
		expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
		expect(JSON.parse(init.body)).toEqual({ input: 'Added three trees.', response_format: 'wav', model: 'kokoro', voice: 'af_heart' });
	});
	it('sends the bearer key and the speed when they are set; a blank model is left out', async () => {
		const fetchMock = vi.fn(async () => audio());
		vi.stubGlobal('fetch', fetchMock);
		await fetchSpeech('Hi there.', { model: '', voice: 'irina' }, { config: { ...config, apiKey: 'sk-9', speed: 1.5 } });
		const [, init] = /** @type {any} */ (fetchMock.mock.calls[0]);
		expect(init.headers.Authorization).toBe('Bearer sk-9');
		expect(JSON.parse(init.body)).toEqual({ input: 'Hi there.', response_format: 'wav', voice: 'irina', speed: 1.5 });
	});
	it('a refusal is an AiHttpError with the server\'s words; an empty answer is an error too', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":{"message":"voice not found"}}', { status: 400 })));
		await expect(fetchSpeech('x', { model: 'm', voice: 'v' }, { config })).rejects.toBeInstanceOf(AiHttpError);
		vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(3), { status: 200 })));
		await expect(fetchSpeech('x', { model: 'm', voice: 'v' }, { config })).rejects.toThrow(/no audio/);
	});
	it('describes a network failure with the https-or-localhost advice', () => {
		expect(describeTtsError(new TypeError('Failed to fetch'))).toMatch(/CORS/);
		expect(describeTtsError(new TypeError('Failed to fetch'))).toMatch(/https or localhost/);
		expect(describeTtsError(new Error('The speech server answered with no audio'))).toBe('The speech server answered with no audio');
		expect(describeTtsError(new AiHttpError(503, '{"error":"busy"}'))).toMatch(/busy or not running/);
		expect(describeTtsError(new AiHttpError(400, '{"detail":"unknown model \'x\'; see /v1/models"}'))).toMatch(/does not know this model name/);
	});
});

describe('listTtsChoices: the fetched model and voice lists', () => {
	it('reads /models and /audio/voices of a person\'s own server', async () => {
		const fetchMock = vi.fn(async (/** @type {string} */ url) =>
			url.endsWith('/models') ? Response.json({ data: [{ id: 'kokoro' }, { id: 'piper' }] }) : url.endsWith('/audio/voices') ? Response.json({ voices: ['irina', 'af_heart'] }) : new Response('', { status: 404 })
		);
		vi.stubGlobal('fetch', fetchMock);
		const config = normalizeTtsConfig({ preset: 'lab', baseUrl: 'http://127.0.0.1:8000/v1' });
		expect(await listTtsChoices({ config })).toEqual({ models: ['kokoro', 'piper'], voices: ['af_heart', 'irina'] });
	});
	it('a server without the lists answers empty lists (the fields stay free text), and never throws', async () => {
		vi.stubGlobal('fetch', vi.fn(async (/** @type {string} */ url) => { if (url.endsWith('/models')) throw new TypeError('Failed to fetch'); return new Response('nope', { status: 404 }); }));
		const config = normalizeTtsConfig({ preset: 'custom', baseUrl: 'http://127.0.0.1:8000/v1' });
		expect(await listTtsChoices({ config })).toEqual({ models: [], voices: [] });
	});
	it('OpenAI: its speech models only, its fixed voices, and no call without a key', async () => {
		const fetchMock = vi.fn(async () => Response.json({ data: [{ id: 'gpt-4o' }, { id: 'tts-1' }, { id: 'gpt-4o-mini-tts' }] }));
		vi.stubGlobal('fetch', fetchMock);
		const noKey = await listTtsChoices({ config: normalizeTtsConfig({ preset: 'openai' }) });
		expect(noKey.models).toEqual([]);
		expect(noKey.voices).toContain('alloy');
		expect(fetchMock).not.toHaveBeenCalled();
		const withKey = await listTtsChoices({ config: normalizeTtsConfig({ preset: 'openai', apiKey: 'sk-1' }) });
		expect(withKey.models).toEqual(['gpt-4o-mini-tts', 'tts-1']);
	});
	it('the browser voice asks no server', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		expect(await listTtsChoices({ config: normalizeTtsConfig(null) })).toEqual({ models: [], voices: [] });
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

/** a fake engine: `prepare` and `play` finish when the test says so */
function fakeEngine() {
	/** @type {string[]} */
	const events = [];
	/** @type {Map<string, () => void>} */
	const playing = new Map();
	/** @type {Map<string, (v?: any) => void>} */
	const preparing = new Map();
	let manualPrepare = false;
	const engine = {
		/** @param {{text: string}} item @param {AbortSignal} signal */
		prepare(item, signal) {
			events.push('prepare ' + item.text);
			signal.addEventListener('abort', () => events.push('abort ' + item.text));
			if (item.text.startsWith('silent')) return null;
			if (item.text.startsWith('bad')) throw new Error('server said no');
			if (!manualPrepare) return { ok: item.text };
			return new Promise((resolve) => preparing.set(item.text, () => resolve({ ok: item.text })));
		},
		/** @param {{text: string}} item */
		play(item) {
			events.push('play ' + item.text);
			return new Promise((resolve) => playing.set(item.text, () => resolve(undefined)));
		},
		cancel: () => events.push('cancel'),
		onError: (/** @type {any} */ e, /** @type {any} */ item) => events.push('error ' + item.text + ': ' + e.message)
	};
	return { engine, events, end: (/** @type {string} */ t) => playing.get(t)?.(), ready: (/** @type {string} */ t) => preparing.get(t)?.(), manual: () => (manualPrepare = true) };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('createSpeechQueue', () => {
	it('speaks in order, one at a time, and fetches the next sentence while one plays', async () => {
		const f = fakeEngine();
		/** @type {boolean[]} */
		const states = [];
		const q = createSpeechQueue(f.engine, (on) => states.push(on));
		q.push({ text: 'one', lang: 'en' });
		q.push({ text: 'two', lang: 'en' });
		q.push({ text: 'three', lang: 'en' });
		await tick();
		expect(f.events).toEqual(['prepare one', 'prepare two', 'play one']); // two is ready before one ends; three waits
		f.end('one');
		await tick();
		expect(f.events).toEqual(['prepare one', 'prepare two', 'play one', 'prepare three', 'play two']);
		f.end('two');
		await tick();
		f.end('three');
		await tick();
		expect(f.events.filter((e) => e.startsWith('play'))).toEqual(['play one', 'play two', 'play three']);
		expect(states).toEqual([true, false]);
		expect(q.size).toBe(0);
	});
	it('a sentence pushed while one plays is fetched at once', async () => {
		const f = fakeEngine();
		const q = createSpeechQueue(f.engine);
		q.push({ text: 'one', lang: 'en' });
		await tick();
		q.push({ text: 'two', lang: 'en' });
		await tick();
		expect(f.events).toEqual(['prepare one', 'play one', 'prepare two']);
	});
	it('stop cuts the sound at once, aborts what was being fetched and empties the queue', async () => {
		const f = fakeEngine();
		/** @type {boolean[]} */
		const states = [];
		const q = createSpeechQueue(f.engine, (on) => states.push(on));
		q.push({ text: 'one', lang: 'en' });
		q.push({ text: 'two', lang: 'en' });
		await tick();
		q.stop();
		expect(states).toEqual([true, false]); // idle in the same turn: nothing waits for the sound to end
		expect(f.events).toContain('cancel');
		expect(f.events).toContain('abort one');
		expect(f.events).toContain('abort two');
		expect(q.size).toBe(0);
		f.end('one'); // the cut sentence "ending" later starts nothing
		await tick();
		expect(f.events.filter((e) => e.startsWith('play'))).toEqual(['play one']);
	});
	it('speaks again after a stop, and a stop during a fetch plays nothing of the old reply', async () => {
		const f = fakeEngine();
		f.manual();
		const q = createSpeechQueue(f.engine);
		q.push({ text: 'old', lang: 'en' });
		await tick();
		q.stop();
		q.push({ text: 'new', lang: 'en' });
		await tick();
		f.ready('old'); // the old fetch lands late
		f.ready('new');
		await tick();
		expect(f.events.filter((e) => e.startsWith('play'))).toEqual(['play new']);
	});
	it('a sentence with no voice is skipped in silence and the next one is spoken', async () => {
		const f = fakeEngine();
		const q = createSpeechQueue(f.engine);
		q.push({ text: 'silent ru', lang: 'ru' });
		q.push({ text: 'two', lang: 'en' });
		await tick();
		expect(f.events.filter((e) => e.startsWith('play'))).toEqual(['play two']);
	});
	it('a failed sentence says why once and drops the rest of the reply', async () => {
		const f = fakeEngine();
		/** @type {boolean[]} */
		const states = [];
		const q = createSpeechQueue(f.engine, (on) => states.push(on));
		q.push({ text: 'bad one', lang: 'en' });
		q.push({ text: 'two', lang: 'en' });
		q.push({ text: 'three', lang: 'en' });
		await tick();
		expect(f.events.filter((e) => e.startsWith('error'))).toEqual(['error bad one: server said no']);
		expect(f.events.filter((e) => e.startsWith('play'))).toEqual([]);
		expect(q.size).toBe(0);
		expect(states).toEqual([true, false]);
	});
});

describe('the preference row (show {action: "preference"})', () => {
	it('speak_replies is bound to the switch and to nothing else', async () => {
		const { PREF_BINDINGS } = await import('../../src/lib/ai/prefsTool.js');
		expect(PREF_BINDINGS.speak_replies.read()).toBe(false);
		PREF_BINDINGS.speak_replies.write(true);
		expect(get(speakReplies)).toBe(true);
		expect(get(ttsConfig)).toMatchObject({ preset: 'browser', baseUrl: '', apiKey: '' }); // the engine is not the row's
		PREF_BINDINGS.speak_replies.write(false);
		expect(PREF_BINDINGS.speak_replies.read()).toBe(false);
	});
});

describe('the reply feed (aiState.replySpeech)', () => {
	it('is registered by the playback module, and says nothing while the switch is off', () => {
		// ttsPlayback is imported above: its queue is the feed now. Off = nothing is cut, queued or fetched
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		expect(get(speakReplies)).toBe(false);
		replySpeech.feed('r1', 'Added three trees. They stand by the fire.', true);
		expect(fetchMock).not.toHaveBeenCalled();
		expect(() => replySpeech.stop()).not.toThrow();
	});
});
