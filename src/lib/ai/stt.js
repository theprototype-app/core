import { writable, get } from 'svelte/store';
import { safeStorage } from '../safeStorage';
import { registerSecretSource } from '../diagnostics';
import { AiHttpError, describeAiError, fetchKeyed, speechErrorHint } from './aiErrors.js'; // sk3-int: the leaf, not the whole chat client (play boot)
import { normalizeEndpointUrl, STT_TAILS } from './url.js'; // fix-batch-2 B1: a leaf

// Speech to text (36-vr-ai, plan F2): voice typing for the AI assistant. ONE local per-device config,
// the providers.js pattern (plaintext safeStorage, like every AI key here). All three presets speak the
// OpenAI-compatible `POST {base}/audio/transcriptions` multipart shape (file + model -> {text}), so one
// `transcribe` covers OpenAI's whisper-1, Groq's whisper-large-v3 and a self-hosted faster-whisper /
// whisper.cpp server. There are no VR-side settings: this is edited in desktop Settings ▸ AI only.

/**
 * @typedef {Object} SttConfig
 * @property {string} preset   'openai' | 'groq' | 'custom'
 * @property {string} baseUrl  OpenAI-compatible base (no trailing /audio/transcriptions)
 * @property {string} apiKey   bearer token (plaintext; may be empty for a self-hosted server)
 * @property {string} model    model id sent as `model`
 * @property {string} [language] optional ISO-639-1 hint ('en', 'de'…); empty = the server detects it
 * @property {boolean} [enabled] 59 T4: Tools & connections ▸ Disable keeps the server set up but off.
 *   ABSENT (every config saved before it) = on, so nothing migrates
 */

/** @type {{preset: string, label: string, baseUrl: string, defaultModel: string, needsKey: boolean}[]} */
export const STT_PRESETS = [
	{ preset: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', defaultModel: 'whisper-1', needsKey: true },
	{ preset: 'groq', label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', defaultModel: 'whisper-large-v3', needsKey: true },
	{ preset: 'custom', label: 'Self-hosted (OpenAI-compatible)', baseUrl: '', defaultModel: 'whisper-1', needsKey: false }
];

/** @param {string} preset */
export function sttPresetFor(preset) {
	return STT_PRESETS.find((p) => p.preset === preset) ?? STT_PRESETS[0];
}

const STT_KEY = 'aiStt';

/** @returns {SttConfig} the default: OpenAI, no key yet (locked 2026-07-21) */
function defaultConfig() {
	const p = STT_PRESETS[0];
	return { preset: p.preset, baseUrl: p.baseUrl, apiKey: '', model: p.defaultModel, language: '' };
}

/** @param {any} raw @returns {SttConfig} */
export function normalizeSttConfig(raw) {
	const base = defaultConfig();
	if (!raw || typeof raw !== 'object') return base;
	const preset = sttPresetFor(String(raw.preset ?? base.preset));
	return {
		preset: preset.preset,
		baseUrl: normalizeEndpointUrl(String(raw.baseUrl ?? preset.baseUrl), { tails: STT_TAILS }), // fix-batch-2 B1
		apiKey: String(raw.apiKey ?? '').trim(),
		model: String(raw.model || preset.defaultModel).trim(),
		language: String(raw.language ?? '').trim(),
		...(raw.enabled === false ? { enabled: false } : {})
	};
}

function loadConfig() {
	try {
		const raw = safeStorage.getItem(STT_KEY);
		return normalizeSttConfig(raw ? JSON.parse(raw) : null);
	} catch {
		return defaultConfig();
	}
}

/** @type {import('svelte/store').Writable<SttConfig>} */
export const sttConfig = writable(loadConfig());
// 69 T2: the keys never reach a pasted diagnostics bundle
registerSecretSource(() => get(sttConfig).apiKey ? [get(sttConfig).apiKey] : []);

/** Merge a patch into the config and persist it @param {Partial<SttConfig>} patch */
export function setSttConfig(patch) {
	const next = normalizeSttConfig({ ...get(sttConfig), ...patch });
	sttConfig.set(next);
	try {
		safeStorage.setItem(STT_KEY, JSON.stringify(next));
	} catch {}
	return next;
}

/** Switch preset: base URL and model follow it, the key stays (a person may paste it first) @param {string} preset */
export function applySttPreset(preset) {
	const p = sttPresetFor(preset);
	return setSttConfig({ preset: p.preset, baseUrl: p.baseUrl, model: p.defaultModel });
}

/** 59 T4: shared by the Voice typing page's Test and the Tools & connections row. Half a second of silence as a 16 kHz mono WAV — enough for the server to answer, nothing to transcribe */
export function silentWav() {
	const samples = 8000;
	const buffer = new ArrayBuffer(44 + samples * 2);
	const view = new DataView(buffer);
	const text = (/** @type {number} */ at, /** @type {string} */ s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
	text(0, 'RIFF');
	view.setUint32(4, 36 + samples * 2, true);
	text(8, 'WAVE');
	text(12, 'fmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, 16000, true);
	view.setUint32(28, 32000, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	text(36, 'data');
	view.setUint32(40, samples * 2, true);
	return new Blob([buffer], { type: 'audio/wav' });
}

/** Can voice typing run? A hosted preset needs a key; a self-hosted one only a base URL and a model.
 * @param {SttConfig=} config @returns {boolean} */
export function sttReady(config = get(sttConfig)) {
	if (!config?.baseUrl || !config?.model || config.enabled === false) return false;
	return sttPresetFor(config.preset).needsKey ? !!config.apiKey : true;
}

/** the file name a recording travels under — servers pick the decoder by its extension @param {string} type */
function fileNameFor(type) {
	if (/mp4|m4a|aac/.test(type)) return 'speech.m4a';
	if (/ogg/.test(type)) return 'speech.ogg';
	if (/wav/.test(type)) return 'speech.wav';
	return 'speech.webm';
}

/**
 * Transcribe a recording. Multipart `file` + `model` (+ `language` when set) to {base}/audio/transcriptions,
 * bearer key when there is one; resolves the transcript text. Non-OK -> AiHttpError (describeSttError).
 * @param {Blob} blob @param {{config?: SttConfig, signal?: AbortSignal}=} opts @returns {Promise<string>}
 */
export async function transcribe(blob, opts = {}) {
	const config = opts.config ?? get(sttConfig);
	const form = new FormData();
	form.append('file', blob, fileNameFor(blob.type || ''));
	form.append('model', config.model);
	if (config.language) form.append('language', config.language);
	/** @type {Record<string, string>} */
	const headers = {};
	if (config.apiKey) headers['Authorization'] = 'Bearer ' + config.apiKey;
	const res = await fetchKeyed(config.baseUrl.replace(/\/+$/, '') + '/audio/transcriptions', {
		method: 'POST',
		headers,
		body: form,
		signal: opts.signal
	});
	if (!res.ok) throw new AiHttpError(res.status, await res.text().catch(() => ''));
	const kind = res.headers.get('content-type') || '';
	if (kind.includes('application/json')) {
		const data = await res.json();
		return String(data?.text ?? '').trim();
	}
	// response_format=text servers answer with the bare transcript
	return (await res.text()).trim();
}

/** A short human message for a failed transcription @param {unknown} error */
export function describeSttError(error) {
	if (error instanceof Error && error.name === 'TypeError') {
		// fix-batch-2 B2: the same TypeError is CORS, a certificate, DNS or a closed port
		return 'Could not reach the speech server — a network, certificate or CORS problem (a self-hosted one must allow this site as an origin)';
	}
	return speechErrorHint(error) ?? describeAiError(error);
}
