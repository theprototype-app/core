import { writable, get } from 'svelte/store';
import { safeStorage } from '../safeStorage';
import { registerSecretSource } from '../diagnostics';
import { normalizeEndpointUrl, CHAT_TAILS, willCall } from './url.js'; // fix-batch-2 B1: a leaf

// AI provider settings (roadmap #10, A1). A LOCAL per-device preference — the
// only credentials the app stores. Keys live in PLAINTEXT localStorage (there is
// no secure-store precedent here); "Reset settings" (localStorage.clear) wipes
// them. Every provider speaks the OpenAI chat-completions dialect, so one client
// (ai/client.js) covers Grok, Gemini and any vLLM / OpenAI-compatible endpoint.
// See docs/plan/roadmap-10-ai.md.

/**
 * @typedef {Object} AiProviderConfig
 * @property {string} id       stable local id
 * @property {string} preset   preset key ('grok' | 'gemini' | 'custom')
 * @property {string} label    display name
 * @property {string} baseUrl  OpenAI-compatible base (no trailing /chat/completions)
 * @property {string} apiKey   bearer token (plaintext)
 * @property {string} model    model id sent as `model`
 * @property {boolean} [stream] false = never use SSE streaming for this provider.
 *   Some self-hosted servers only parse tool calls correctly when NOT streaming
 *   (vLLM 0.26 + Qwen3.5 swallows the call and streams an invented tool name);
 *   ai/client.js also detects that at runtime and falls back for the session.
 * @property {number} [temperature] sampling temperature; omitted = server default
 * @property {boolean} [physicsTools] offer the physics tool set (set_physics /
 *   create_joints / control_simulation) to this provider. Off by default —
 *   multi-step physics is hard for small local models (see the docs page).
 * @property {'auto' | 'compact' | 'full'} [toolList] 197 chat-compact: the tool list a turn sends. compact =
 *   the everyday tools plus a lookup of the rest; full = every tool; auto / unset = by host (url.js chatProfileFor)
 * @property {string[]} [models]   model ids the endpoint reported on the last
 *   successful Test connection (GET /models) — Settings' model-picker suggestions.
 *   Persisted so the picker still works after a reload without re-fetching.
 * @property {string} [managedBy] cloudApi v3.1 (roadmap 29 G-3): the tag of the cloud
 *   plugin that OWNS this entry (`api.aiPresets.seed`). ABSENT = the user's own — every
 *   entry saved before the seam existed reads as theirs with no migration, and a preset
 *   is untouchable-by-construction for anything but its own tag.
 */

/**
 * Built-in presets. Grok + Gemini expose OpenAI-compatible endpoints; "custom"
 * is a blank template for a self-hosted vLLM / OpenAI-compatible server.
 * @type {{preset: string, label: string, baseUrl: string, defaultModel: string}[]}
 */
export const PROVIDER_PRESETS = [
	{
		preset: 'grok',
		label: 'Grok (x.ai)',
		baseUrl: 'https://api.x.ai/v1',
		defaultModel: 'grok-3-mini'
	},
	{
		preset: 'gemini',
		label: 'Gemini (Google)',
		baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
		defaultModel: 'gemini-flash-latest'
	},
	{
		preset: 'custom',
		label: 'Custom (vLLM / OpenAI-compatible)',
		baseUrl: '',
		defaultModel: ''
	}
];

/** @param {string} preset */
export function presetFor(preset) {
	return PROVIDER_PRESETS.find((p) => p.preset === preset) ?? PROVIDER_PRESETS[2];
}

/**
 * Fix common paste mistakes. Gemini users paste the NATIVE REST shapes from Google's
 * docs — base `.../v1beta` or `.../v1beta/models` (only `/v1beta/openai` speaks the
 * OpenAI dialect) and model `models/x` or `x:generateContent` — all of which 400/fail
 * in confusing ways. Normalize instead of erroring.
 * @param {string} baseUrl @returns {string}
 */
export function normalizeBaseUrl(baseUrl) {
	// fix-batch-2 B1: the shared helper adds the missing scheme and strips a pasted endpoint tail
	const url = normalizeEndpointUrl(baseUrl, { tails: CHAT_TAILS });
	if (/^https:\/\/generativelanguage\.googleapis\.com(\/|$)/.test(url) && !/\/openai$/.test(url)) {
		return 'https://generativelanguage.googleapis.com/v1beta/openai';
	}
	return url;
}

/** fix-batch-2 B1: the chat endpoint a typed base URL resolves to ("Will call …").
 * @param {string} baseUrl */
export function chatEndpointFor(baseUrl) {
	return willCall(normalizeBaseUrl(baseUrl), '/chat/completions');
}

/** @param {string} model @returns {string} */
export function normalizeModel(model) {
	return (model || '')
		.trim()
		.replace(/^models\//, '')
		.replace(/:(generateContent|streamGenerateContent)$/, '');
}

const PROVIDERS_KEY = 'aiProviders';
const ACTIVE_KEY = 'aiActiveProvider';
const ENABLED_KEY = 'aiEnabled';

/** @returns {AiProviderConfig[]} */
function loadProviders() {
	try {
		const raw = safeStorage.getItem(PROVIDERS_KEY);
		const parsed = raw ? JSON.parse(raw) : null;
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		return [];
	}
}

/** @param {AiProviderConfig[]} list */
function persistProviders(list) {
	try {
		safeStorage.setItem(PROVIDERS_KEY, JSON.stringify(list));
	} catch {}
}

/** Saved provider configs (list — a user can keep Grok + several vLLM boxes).
 * @type {import('svelte/store').Writable<AiProviderConfig[]>} */
export const aiProviders = writable(loadProviders());
// 69 T2: the keys never reach a pasted diagnostics bundle
registerSecretSource(() => get(aiProviders).map((p) => p.apiKey));

/** id of the active provider, or null.
 * @type {import('svelte/store').Writable<string|null>} */
export const aiActiveProvider = writable(
	(() => {
		try {
			return safeStorage.getItem(ACTIVE_KEY) || null;
		} catch {
			return null;
		}
	})()
);

/** Master on/off for the assistant UI (opt-in; hidden until enabled). */
export const aiEnabled = writable(
	(() => {
		try {
			return safeStorage.getItem(ENABLED_KEY) === 'true';
		} catch {
			return false;
		}
	})()
);

/** owner addition (5 Dec, lane fw-mesh-features): a mesh an AI builds from raw data (create_mesh without uvs)
 * gets an automatic seam unwrap. On by default; this device's choice (Settings > AI). */
const AUTO_UNWRAP_KEY = 'aiAutoUnwrap';
export const aiAutoUnwrap = writable(
	(() => {
		try {
			return safeStorage.getItem(AUTO_UNWRAP_KEY) !== 'false';
		} catch {
			return true;
		}
	})()
);
/** the stored choice, read fresh (the store may be another module copy's in a dev page) */
export function readAutoUnwrapOff() {
	try {
		return safeStorage.getItem(AUTO_UNWRAP_KEY) === 'false';
	} catch {
		return false;
	}
}
/** @param {boolean} on */
export function setAiAutoUnwrap(on) {
	aiAutoUnwrap.set(!!on);
	try {
		safeStorage.setItem(AUTO_UNWRAP_KEY, String(!!on));
	} catch {}
}

let idCounter = 0;
/** @returns {string} a stable-enough local id */
function newId() {
	try {
		if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
	} catch {}
	idCounter += 1;
	return 'ai-' + idCounter + '-' + get(aiProviders).length;
}

/**
 * Add a provider config. Missing label/model fall back to the preset.
 * @param {Partial<AiProviderConfig>} config
 * @returns {string} the new id
 */
export function addAiProvider(config) {
	const preset = presetFor(config.preset ?? 'custom');
	/** @type {AiProviderConfig} */
	const entry = {
		id: newId(),
		preset: preset.preset,
		label: (config.label || preset.label).trim(),
		baseUrl: normalizeBaseUrl(config.baseUrl ?? preset.baseUrl),
		apiKey: (config.apiKey ?? '').trim(),
		model: normalizeModel(config.model || preset.defaultModel)
	};
	if (config.stream === false) entry.stream = false;
	if (config.physicsTools === true) entry.physicsTools = true;
	if (config.toolList === 'compact' || config.toolList === 'full') entry.toolList = config.toolList;
	if (typeof config.temperature === 'number') entry.temperature = config.temperature;
	if (Array.isArray(config.models) && config.models.length) {
		entry.models = config.models.map(String).slice(0, 500);
	}
	// v3.1: a plugin-managed preset keeps its tag (the whitelist above used to drop it)
	if (typeof config.managedBy === 'string' && config.managedBy) entry.managedBy = config.managedBy;
	const list = [...get(aiProviders), entry];
	aiProviders.set(list);
	persistProviders(list);
	// first provider becomes active automatically
	if (!get(aiActiveProvider)) setAiActiveProvider(entry.id);
	return entry.id;
}

/**
 * @param {string} id
 * @param {Partial<AiProviderConfig>} patch
 */
export function updateAiProvider(id, patch) {
	const list = get(aiProviders).map((p) => {
		if (p.id !== id) return p;
		const next = { ...p, ...patch };
		if (typeof next.baseUrl === 'string') next.baseUrl = normalizeBaseUrl(next.baseUrl);
		if (typeof next.label === 'string') next.label = next.label.trim();
		if (typeof next.apiKey === 'string') next.apiKey = next.apiKey.trim();
		if (typeof next.model === 'string') next.model = normalizeModel(next.model);
		return next;
	});
	aiProviders.set(list);
	persistProviders(list);
}

/** @param {string} id */
export function removeAiProvider(id) {
	const list = get(aiProviders).filter((p) => p.id !== id);
	aiProviders.set(list);
	persistProviders(list);
	if (get(aiActiveProvider) === id) {
		setAiActiveProvider(list.length ? list[0].id : null);
	}
}

/** @param {string|null} id */
export function setAiActiveProvider(id) {
	aiActiveProvider.set(id);
	try {
		if (id) safeStorage.setItem(ACTIVE_KEY, id);
		else safeStorage.removeItem(ACTIVE_KEY);
	} catch {}
}

/** @param {boolean} on */
export function setAiEnabled(on) {
	aiEnabled.set(!!on);
	try {
		safeStorage.setItem(ENABLED_KEY, String(!!on));
	} catch {}
}

/** The active provider config, or null if none is selected/valid.
 * @returns {AiProviderConfig|null} */
export function activeAiConfig() {
	const id = get(aiActiveProvider);
	if (!id) return null;
	return get(aiProviders).find((p) => p.id === id) ?? null;
}

/** Whether the assistant can run (enabled + a usable active provider).
 * @returns {boolean} */
export function aiReady() {
	if (!get(aiEnabled)) return false;
	const cfg = activeAiConfig();
	return !!(cfg && cfg.baseUrl && cfg.model);
}
