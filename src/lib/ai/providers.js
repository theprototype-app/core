import { thinkingLevel, THINKING_BUDGET_MAX, IDLE_MIN_SEC, IDLE_MAX_SEC } from './chatWaitCore.js'; // 197-chat-wait: a leaf
import { writable, get } from 'svelte/store';
import { safeStorage } from '../safeStorage';
import { localList } from '../localList.js';
import { registerSecretSource } from '../diagnostics';
import { normalizeEndpointUrl, CHAT_TAILS, willCall, hostOf } from './url.js'; // fix-batch-2 B1: a leaf

// AI provider settings (roadmap #10, A1). A LOCAL per-device preference — the
// only credentials the app stores. Keys live in PLAINTEXT localStorage (there is
// no secure-store precedent here); "Reset settings" (localStorage.clear) wipes
// them. Every provider speaks the OpenAI chat-completions dialect, so one client
// (ai/client.js) covers Grok, Gemini and any vLLM / OpenAI-compatible endpoint.
// See docs/plan/roadmap-10-ai.md.

/**
 * @typedef {Object} AiProviderConfig
 * @property {string} id       stable local id
 * @property {string} preset   preset key (PROVIDER_PRESETS[].preset)
 * @property {string} label    display name
 * @property {string} baseUrl  OpenAI-compatible base (no trailing /chat/completions)
 * @property {string} apiKey   bearer token (plaintext)
 * @property {string} model    model id sent as `model`
 * @property {boolean} [stream] false = never use SSE streaming for this provider.
 *   Some self-hosted servers only parse tool calls correctly when NOT streaming
 *   (vLLM 0.26 + Qwen3.5 swallows the call and streams an invented tool name);
 *   ai/client.js also detects that at runtime and falls back for the session.
 * @property {number} [temperature] sampling temperature; omitted = server default
 * @property {'off'|'low'|'medium'|'high'} [thinking] 197-chat-wait: how much the model thinks before it answers
 *   (chatWaitCore.thinkingBody: `reasoning_effort`); absent = the server's default, nothing is sent
 * @property {number} [thinkingBudget] 197-chat-wait: Gemini only, thinking tokens (`thinking_budget`); wins over a level
 * @property {number} [idleSec] 197-chat-wait: give a request up when nothing at all arrived for this long
 *   (absent = 120 s, 0 = wait for ever)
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
 * Built-in presets. Hosted ones carry `keyUrl` (the provider's own page for making a key); `local`
 * ones are servers on this computer at their default port (localServers.js looks for them) and need no
 * key. "custom" is a blank template for any other OpenAI-compatible server, and stays last.
 * OpenAI, OpenRouter and the local ones have no default model: pick from the endpoint's own list.
 * @type {{preset: string, label: string, baseUrl: string, defaultModel: string, models?: string[], keyUrl?: string, local?: boolean}[]}
 */
export const PROVIDER_PRESETS = [
	{
		preset: 'grok',
		label: 'Grok (x.ai)',
		baseUrl: 'https://api.x.ai/v1',
		defaultModel: 'grok-3-mini',
		keyUrl: 'https://console.x.ai/'
	},
	{
		preset: 'gemini',
		label: 'Gemini (Google)',
		baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
		defaultModel: 'gemini-flash-latest',
		keyUrl: 'https://aistudio.google.com/apikey'
	},
	{
		// 197-anthropic-provider: the native Messages API (anthropicWire.js), straight from the browser
		preset: 'anthropic',
		label: 'Anthropic (Claude)',
		baseUrl: 'https://api.anthropic.com/v1',
		defaultModel: 'claude-opus-5-5',
		// offered before the models call has answered (it needs the key): the newest of each line
		models: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'],
		keyUrl: 'https://console.anthropic.com/settings/keys'
	},
	{
		preset: 'openai',
		label: 'OpenAI',
		baseUrl: 'https://api.openai.com/v1',
		defaultModel: '',
		keyUrl: 'https://platform.openai.com/api-keys'
	},
	{
		preset: 'openrouter',
		label: 'OpenRouter',
		baseUrl: 'https://openrouter.ai/api/v1',
		defaultModel: '',
		keyUrl: 'https://openrouter.ai/keys'
	},
	{ preset: 'ollama', label: 'Ollama', baseUrl: 'http://localhost:11434/v1', defaultModel: '', local: true },
	{ preset: 'lmstudio', label: 'LM Studio', baseUrl: 'http://localhost:1234/v1', defaultModel: '', local: true },
	{ preset: 'llamacpp', label: 'llama.cpp', baseUrl: 'http://localhost:8080/v1', defaultModel: '', local: true },
	{ preset: 'vllm', label: 'vLLM', baseUrl: 'http://localhost:8000/v1', defaultModel: '', local: true },
	{
		preset: 'custom',
		label: 'Custom (vLLM / OpenAI-compatible)',
		baseUrl: '',
		defaultModel: ''
	}
];

/** @param {string} preset */
export function presetFor(preset) {
	return PROVIDER_PRESETS.find((p) => p.preset === preset) ?? /** @type {any} */ (PROVIDER_PRESETS.find((p) => p.preset === 'custom'));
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
	// 197-anthropic-provider: that host speaks its own Messages API
	if (/(^|\.)anthropic\.com$/.test(hostOf(baseUrl))) return willCall(normalizeEndpointUrl(baseUrl, { tails: [...CHAT_TAILS, '/messages'] }).replace(/^(https?:\/\/[^/]+)$/, '$1/v1'), '/messages');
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

/** another tab removed the provider in use here: turn to the one it chose (its own choice is stored already) */
function followActive() {
	const has = (/** @type {string|null} */ id) => get(aiProviders).some((p) => p.id === id);
	if (!get(aiActiveProvider) || has(get(aiActiveProvider))) return;
	const chosen = safeStorage.getItem(ACTIVE_KEY);
	aiActiveProvider.set(has(chosen) ? chosen : (get(aiProviders)[0]?.id ?? null));
}

/** Saved provider configs (list — a user can keep Grok + several vLLM boxes).
 * One list for every tab (localList.js). */
export const aiProviders = /** @type {ReturnType<typeof localList<AiProviderConfig>>} */ (localList({ key: PROVIDERS_KEY, onRemote: followActive }));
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

const WAIT_KEYS = /** @type {const} */ (['thinking', 'thinkingBudget', 'idleSec']);
/** 197-chat-wait: the three waiting fields, only when set to something (a saved list never carries a default)
 * @param {Partial<AiProviderConfig>} config @returns {Partial<AiProviderConfig>} */
function waitFields(config) {
	/** @type {Partial<AiProviderConfig>} */
	const out = {};
	const level = thinkingLevel(config.thinking);
	if (level !== 'default') out.thinking = level;
	const budget = config.thinkingBudget;
	if (typeof budget === 'number' && Number.isFinite(budget) && budget >= 0) out.thinkingBudget = Math.min(THINKING_BUDGET_MAX, Math.round(budget));
	const wait = config.idleSec;
	if (typeof wait === 'number' && Number.isFinite(wait) && wait >= 0) out.idleSec = wait === 0 ? 0 : Math.min(IDLE_MAX_SEC, Math.max(IDLE_MIN_SEC, Math.round(wait)));
	return out;
}

/** 197-chat-wait: the ACTIVE chat provider's thinking level, for the `thinking_effort` preference row ('default' when
 * none is set, or no provider) @returns {'default'|'off'|'low'|'medium'|'high'} */
export function activeThinking() {
	return thinkingLevel(activeAiConfig()?.thinking);
}
/** @param {string} level one of chatWaitCore.THINKING_LEVELS; changes ONLY that field of the active provider */
export function setActiveThinking(level) {
	const active = activeAiConfig();
	if (active) updateAiProvider(active.id, { thinking: /** @type {any} */ (thinkingLevel(level)) });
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
	Object.assign(entry, waitFields(config));
	if (Array.isArray(config.models) && config.models.length) {
		entry.models = config.models.map(String).slice(0, 500);
	}
	// v3.1: a plugin-managed preset keeps its tag (the whitelist above used to drop it)
	if (typeof config.managedBy === 'string' && config.managedBy) entry.managedBy = config.managedBy;
	aiProviders.update((list) => [...list, entry]);
	// first provider becomes active automatically
	if (!get(aiActiveProvider)) setAiActiveProvider(entry.id);
	return entry.id;
}

/**
 * @param {string} id
 * @param {Partial<AiProviderConfig>} patch
 */
export function updateAiProvider(id, patch) {
	aiProviders.update((list) => list.map((p) => {
		if (p.id !== id) return p;
		const next = { ...p, ...patch };
		for (const k of WAIT_KEYS) delete next[k];
		Object.assign(next, waitFields({ ...p, ...patch }));
		if (typeof next.baseUrl === 'string') next.baseUrl = normalizeBaseUrl(next.baseUrl);
		if (typeof next.label === 'string') next.label = next.label.trim();
		if (typeof next.apiKey === 'string') next.apiKey = next.apiKey.trim();
		if (typeof next.model === 'string') next.model = normalizeModel(next.model);
		return next;
	}));
}

/** @param {string} id */
export function removeAiProvider(id) {
	aiProviders.update((all) => all.filter((p) => p.id !== id));
	const list = get(aiProviders);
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
