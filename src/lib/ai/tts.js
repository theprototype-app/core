import { writable, get } from 'svelte/store';
import { safeStorage } from '../safeStorage';
import { registerSecretSource } from '../diagnostics';
import { AiHttpError, describeAiError } from './aiErrors.js';
import { normalizeEndpointUrl } from './url.js';
import { registerSpeechLoader } from './aiState.js';

// Text to speech (lane fw-voice-replies): SPOKEN REPLIES for the AI window and the VR AI panel. ONE local
// per-device config, the stt.js pattern (plaintext safeStorage, like every AI key here). Every engine is the
// person's own choice and nothing is downloaded into the app:
//   browser  the browser's own speechSynthesis: no key, no server, the default. Some browser voices are
//            cloud-backed (Chrome, Android), which the setting's hint says.
//   openai   POST {base}/audio/speech {model, voice, input, response_format}
//   custom   any OpenAI-style /audio/speech server (Kokoro-FastAPI, openedai-speech, a Piper or Qwen3-TTS wrapper)
//   lab      the same call, named for a speech server on the person's own Mac or PC; no address is built in
// A voice is chosen PER LANGUAGE (English and Russian): a Russian reply on an English voice is unusable, so a
// language with no voice stays silent and the hint says why. ttsPlayback.js is the one queue that speaks.

/**
 * @typedef {{model: string, voice: string}} LangVoice browser engine: `voice` is a voiceURI ('' = the device's own
 *   pick) and `model` is unused; a server engine sends both
 * @typedef {Object} TtsConfig
 * @property {boolean} speak the "Speak replies" switch
 * @property {string} preset 'browser' | 'openai' | 'custom' | 'lab'
 * @property {string} baseUrl OpenAI-style base (no trailing /audio/speech)
 * @property {string} apiKey bearer token (plaintext; may be empty for the person's own server)
 * @property {'mp3' | 'wav' | 'opus' | 'flac' | 'aac'} format `response_format`
 * @property {number} speed 0.5..2
 * @property {'short' | 'full'} length how much of a reply is spoken (speakableCore SPEAK_LIMITS)
 * @property {Record<string, LangVoice>} voices by language: en, ru
 */

/** OpenAI's voices (its API has no list call) */
const OPENAI_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'fable', 'nova', 'onyx', 'sage', 'shimmer', 'verse'];

/** @type {{preset: string, label: string, short: string, server: boolean, baseUrl: string, defaultModel: string, defaultVoice: string, needsKey: boolean, placeholder: string, voices?: string[]}[]} */
export const TTS_PRESETS = [
	{ preset: 'browser', label: 'Browser voice', short: 'Browser', server: false, baseUrl: '', defaultModel: '', defaultVoice: '', needsKey: false, placeholder: '' },
	{ preset: 'openai', label: 'OpenAI', short: 'OpenAI', server: true, baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini-tts', defaultVoice: 'alloy', needsKey: true, placeholder: 'https://…/v1', voices: OPENAI_VOICES },
	{ preset: 'custom', label: 'Custom server (OpenAI-style)', short: 'Custom', server: true, baseUrl: '', defaultModel: '', defaultVoice: '', needsKey: false, placeholder: 'https://…/v1' },
	{ preset: 'lab', label: 'Mac/PC lab (OpenAI-style)', short: 'Mac/PC lab', server: true, baseUrl: '', defaultModel: '', defaultVoice: '', needsKey: false, placeholder: 'http://127.0.0.1:PORT/v1' }
];

/** the languages a voice is chosen for; anything else is 'other' (spoken only where a voice covers every language) */
export const VOICE_LANGS = /** @type {const} */ (['en', 'ru']);
/** 'ru-RU', 'ru_RU' (Android), 'RU' -> 'ru' @param {unknown} tag */
export const langOf = (tag) =>
	String(tag ?? '')
		.toLowerCase()
		.split(/[-_]/)[0];

/** is a reply being spoken right now (written by the queue, ttsPlayback.js) */
export const speaking = writable(false);
/** why the last sentence stayed silent, in words for the switch's hint ('' = nothing to say) */
export const ttsHint = writable('');

/** @param {string} preset */
export function ttsPresetFor(preset) {
	return TTS_PRESETS.find((p) => p.preset === preset) ?? TTS_PRESETS[0];
}

export const TTS_FORMATS = /** @type {const} */ (['mp3', 'wav', 'opus', 'flac', 'aac']);
/** what the URL field forgives at the end of a pasted address */
export const TTS_TAILS = ['/audio/speech', '/audio/voices', '/models'];
/** the names of the voice languages, for the settings rows and the hints */
export const LANG_NAMES = /** @type {Record<string, string>} */ ({ en: 'English', ru: 'Russian' });

const TTS_KEY = 'aiTts';

/** a preset's own voices: OpenAI's voices speak every language, a person's own server starts empty @param {string} preset */
function presetVoices(preset) {
	const p = ttsPresetFor(preset);
	/** @type {Record<string, LangVoice>} */
	const voices = {};
	for (const lang of VOICE_LANGS) voices[lang] = { model: p.defaultModel, voice: p.defaultVoice };
	return voices;
}

/** @returns {TtsConfig} the default: off, the browser's own voice */
function defaultConfig() {
	return { speak: false, preset: 'browser', baseUrl: '', apiKey: '', format: 'mp3', speed: 1, length: 'short', voices: presetVoices('browser') };
}

const clean = (/** @type {unknown} */ v, max = 200) => String(v ?? '').trim().slice(0, max);

/** @param {any} raw @returns {TtsConfig} */
export function normalizeTtsConfig(raw) {
	const base = defaultConfig();
	if (!raw || typeof raw !== 'object') return base;
	const preset = ttsPresetFor(String(raw.preset ?? base.preset));
	const fallback = presetVoices(preset.preset);
	/** @type {Record<string, LangVoice>} */
	const voices = {};
	for (const lang of VOICE_LANGS) {
		const v = raw.voices?.[lang];
		voices[lang] = v && typeof v === 'object' ? { model: preset.server ? clean(v.model) : '', voice: clean(v.voice) } : fallback[lang];
	}
	const speed = Number(raw.speed);
	return {
		speak: raw.speak === true,
		preset: preset.preset,
		baseUrl: preset.server ? normalizeEndpointUrl(String(raw.baseUrl ?? preset.baseUrl), { tails: TTS_TAILS }) : '',
		apiKey: clean(raw.apiKey, 400),
		format: /** @type {readonly string[]} */ (TTS_FORMATS).includes(raw.format) ? raw.format : 'mp3',
		speed: Number.isFinite(speed) ? Math.min(2, Math.max(0.5, Math.round(speed * 20) / 20)) : 1,
		length: raw.length === 'full' ? 'full' : 'short',
		voices
	};
}

function loadConfig() {
	try {
		const raw = safeStorage.getItem(TTS_KEY);
		return normalizeTtsConfig(raw ? JSON.parse(raw) : null);
	} catch {
		return defaultConfig();
	}
}

/** @type {import('svelte/store').Writable<TtsConfig>} */
export const ttsConfig = writable(loadConfig());
registerSecretSource(() => (get(ttsConfig).apiKey ? [get(ttsConfig).apiKey] : []));

/** Merge a patch into the config and persist it @param {Partial<TtsConfig>} patch */
export function setTtsConfig(patch) {
	const next = normalizeTtsConfig({ ...get(ttsConfig), ...patch });
	ttsConfig.set(next);
	try {
		safeStorage.setItem(TTS_KEY, JSON.stringify(next));
	} catch {}
	return next;
}

/** Switch engine: the address and the voices follow it, the key, the switch and the speed stay @param {string} preset */
export function applyTtsPreset(preset) {
	const p = ttsPresetFor(preset);
	return setTtsConfig({ preset: p.preset, baseUrl: p.baseUrl, voices: presetVoices(p.preset) });
}

/** one language's model or voice @param {string} lang @param {Partial<LangVoice>} patch */
export function setTtsVoice(lang, patch) {
	const cfg = get(ttsConfig);
	return setTtsConfig({ voices: { ...cfg.voices, [lang]: { ...cfg.voices[lang], ...patch } } });
}

/** the "Speak replies" switch, as one store a preference row can bind (show {action: "preference"}) */
export const speakReplies = {
	subscribe: (/** @type {(v: boolean) => void} */ run) => ttsConfig.subscribe((c) => run(c.speak)),
	set: (/** @type {boolean} */ on) => void setTtsConfig({ speak: on === true })
};

/** does this device have a speech engine of its own at all? */
export const browserSpeech = () => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function';

/**
 * Is the chosen engine set up? The browser voice needs nothing; OpenAI a key; a person's own server an address.
 * (Whether a LANGUAGE has a voice is asked per reply: serverVoiceFor / speakableCore.pickVoice.)
 * @param {TtsConfig=} config @returns {boolean}
 */
export function ttsReady(config = get(ttsConfig)) {
	const p = ttsPresetFor(config?.preset);
	if (!p.server) return browserSpeech();
	if (!config.baseUrl) return false;
	return p.needsKey ? !!config.apiKey : true;
}

/** what is missing, in the words the status badge shows ('' = ready) @param {TtsConfig=} config */
export function ttsMissing(config = get(ttsConfig)) {
	const p = ttsPresetFor(config?.preset);
	if (!p.server) return browserSpeech() ? '' : 'This browser has no voice';
	if (!config.baseUrl) return 'Needs a base URL';
	if (p.needsKey && !config.apiKey) return 'Needs an API key';
	return '';
}

/**
 * The model and voice a server engine sends for a language, or null = stay silent. A language outside the list
 * ('other': Japanese, Arabic…) borrows the English row only on OpenAI, whose voices speak every language.
 * @param {TtsConfig} config @param {string} lang @returns {LangVoice | null}
 */
export function serverVoiceFor(config, lang) {
	const row = config.voices[lang] ?? (config.preset === 'openai' ? config.voices.en : null);
	if (!row || (!row.voice && !row.model)) return null;
	return row;
}

/** @param {TtsConfig} config */
const headersOf = (config) => {
	/** @type {Record<string, string>} */
	const headers = {};
	if (config.apiKey) headers['Authorization'] = 'Bearer ' + config.apiKey;
	return headers;
};
const baseOf = (/** @type {TtsConfig} */ config) => config.baseUrl.replace(/\/+$/, '');

/**
 * One sentence as audio. JSON `{model, voice, input, response_format}` (+ `speed` when it is not 1) to
 * {base}/audio/speech, bearer key when there is one. Non-OK -> AiHttpError (describeTtsError).
 * @param {string} text @param {LangVoice} voice @param {{config?: TtsConfig, signal?: AbortSignal}=} opts
 * @returns {Promise<ArrayBuffer>}
 */
export async function fetchSpeech(text, voice, opts = {}) {
	const config = opts.config ?? get(ttsConfig);
	/** @type {Record<string, any>} */
	const body = { input: text, response_format: config.format };
	if (voice.model) body.model = voice.model;
	if (voice.voice) body.voice = voice.voice;
	if (config.speed !== 1) body.speed = config.speed;
	const res = await fetch(baseOf(config) + '/audio/speech', {
		method: 'POST',
		headers: { ...headersOf(config), 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
		signal: opts.signal
	});
	if (!res.ok) throw new AiHttpError(res.status, await res.text().catch(() => ''));
	const bytes = await res.arrayBuffer();
	if (bytes.byteLength < 64) throw new Error('The speech server answered with no audio');
	return bytes;
}

/**
 * The models and voices a server offers, for the fields' suggestions: GET {base}/models and {base}/audio/voices,
 * each optional (a server without the list keeps the free-text field). OpenAI: its speech models only, and its
 * fixed voices. Never throws.
 * @param {{config?: TtsConfig, signal?: AbortSignal}=} opts @returns {Promise<{models: string[], voices: string[]}>}
 */
export async function listTtsChoices(opts = {}) {
	const config = opts.config ?? get(ttsConfig);
	const p = ttsPresetFor(config.preset);
	if (!p.server || !config.baseUrl) return { models: [], voices: [] };
	const read = async (/** @type {string} */ path) => {
		try {
			const res = await fetch(baseOf(config) + path, { headers: headersOf(config), signal: opts.signal });
			if (!res.ok) return [];
			return namesFromList(await res.json());
		} catch {
			return [];
		}
	};
	const [models, voices] = await Promise.all([p.needsKey && !config.apiKey ? [] : read('/models'), p.voices ? p.voices : read('/audio/voices')]);
	return { models: p.preset === 'openai' ? models.filter((m) => /tts/i.test(m)) : models, voices };
}

/** A short human message for a failed speech request @param {unknown} error */
export function describeTtsError(error) {
	if (error instanceof Error && error.name === 'TypeError') {
		return 'Could not reach the speech server: a network, certificate or CORS problem (your own server must allow this site as an origin, and a plain http address works only on this computer: use https or localhost)';
	}
	if (error instanceof Error && error.name === 'EncodingError') return 'The browser could not play the audio the server sent: try another format';
	if (error instanceof Error && !(error instanceof AiHttpError) && error.name === 'Error') return error.message;
	return describeAiError(error);
}

/**
 * The names a speech server offers, from whatever its list looks like: OpenAI's `{data: [{id}]}`, Kokoro-FastAPI's
 * `{voices: ["af_heart", …]}`, `[{voice_id | id | name}]`. Sorted, unique, at most 400, each at most 80 characters.
 * @param {any} body @returns {string[]}
 */
export function namesFromList(body) {
	const list = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : Array.isArray(body?.voices) ? body.voices : Array.isArray(body?.models) ? body.models : [];
	/** @type {Set<string>} */
	const names = new Set();
	for (const item of list) {
		const name = typeof item === 'string' ? item : (item?.id ?? item?.voice_id ?? item?.name ?? '');
		if (typeof name === 'string' && name.trim() && name.length <= 80) names.add(name.trim());
		if (names.size >= 400) break;
	}
	return [...names].sort((a, b) => a.localeCompare(b));
}

// ---------------------------------------------------------------- the queue, loaded when it is first wanted

/** @type {Promise<typeof import('./ttsPlayback.js')> | null} */
let playback = null;
/**
 * The speech queue (ttsPlayback.js: speak, stopSpeaking, speakTest, feedReply, spokenLog). It rides the assistant's
 * lazy chunk, so it costs the editor's boot nothing and the build no file; this is the ONE way to it.
 * @returns {Promise<typeof import('./ttsPlayback.js')>}
 */
export function loadPlayback() {
	return (playback ??= import('./assistant.js')
		.then((m) => m.ttsPlayback)
		.catch((e) => {
			playback = null;
			throw e;
		}));
}
// a reply that streams while the switch is on fetches the queue (aiState keeps what streamed meanwhile)
registerSpeechLoader(() => {
	if (!get(ttsConfig).speak) return false;
	void loadPlayback().catch(() => {});
	return true;
});

// ---------------------------------------------------------------- the browser's own voices

/** the device's voices, filled late by most browsers (`voiceschanged`) @type {import('svelte/store').Writable<SpeechSynthesisVoice[]>} */
export const browserVoiceList = writable([]);
let watching = false;

/** read the device's voices now and keep the store current from here on */
function watchVoices() {
	if (!browserSpeech()) return;
	const read = () => {
		try {
			browserVoiceList.set(window.speechSynthesis.getVoices() ?? []);
		} catch {}
	};
	read();
	if (watching) return;
	watching = true;
	try {
		window.speechSynthesis.addEventListener?.('voiceschanged', read);
	} catch {}
}

/**
 * The device's voices, waiting (at most `waitMs`) for a browser that loads them late.
 * @param {number} [waitMs] @returns {Promise<SpeechSynthesisVoice[]>}
 */
export async function loadBrowserVoices(waitMs = 1500) {
	if (!browserSpeech()) return [];
	watchVoices();
	if (get(browserVoiceList).length) return get(browserVoiceList);
	await new Promise((resolve) => {
		const stop = browserVoiceList.subscribe((list) => list.length && resolve(null));
		setTimeout(resolve, waitMs);
		setTimeout(stop, waitMs + 10);
	});
	watchVoices();
	return get(browserVoiceList);
}
