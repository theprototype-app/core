import { writable, get } from 'svelte/store';
import { safeStorage } from '../safeStorage';
import { localList } from '../localList.js';
import { registerSecretSource } from '../diagnostics';
import { normalizeEndpointUrl } from './url.js'; // fix-batch-2 B1: a leaf

// Text/image -> 3D mesh generation providers (roadmap #11, G1). Mirrors
// ai/providers.js (the LLM providers) but for mesh backends: a self-hosted ComfyUI
// (running a TRELLIS text->image->3D workflow) or a hosted API (Meshy, ...). LOCAL
// per-device config; keys are PLAINTEXT localStorage (same caveat as LLM keys).
// See docs/plan/roadmap-11-generative-3d.md and docs/ai/generation.md.

/**
 * @typedef {Object} MeshProviderConfig
 * @property {string} id
 * @property {'comfyui'|'meshy'} kind
 * @property {string} label
 * @property {string} baseUrl      no trailing slash
 * @property {string} apiKey       bearer token (plaintext; blank for a LAN ComfyUI)
 * @property {string} [workflowJson]  comfyui: API-format graph w/ {{PROMPT}}/{{SEED}} placeholders
 * @property {string} [outputNodeId]  comfyui: node id whose file output is the GLB (blank = auto-detect)
 * @property {string} [mode]          meshy: 'preview' | 'refine'
 * @property {string} [assetProxy]    meshy: CORS proxy for the GLB download — Meshy's
 *   assets CDN sends no Access-Control-Allow-Origin, so browsers can't fetch the
 *   result directly. Blank = the build-time VITE_ASSET_PROXY default (meshy.js).
 * @property {string} [managedBy] cloudApi v3.1 (roadmap 29 G-3): the tag of the cloud
 *   plugin that OWNS this entry (`api.aiPresets.seed`). Absent = the user's own (see
 *   ai/providers.js — same rule, same reason).
 */

/**
 * Presets. ComfyUI is the recommended self-hosted TRELLIS path (text->image->3D in
 * one graph). Meshy is the reference hosted provider.
 * @type {{kind: string, label: string, baseUrl: string, defaults: any}[]}
 */
export const MESH_PRESETS = [
	{
		kind: 'comfyui',
		label: 'ComfyUI (self-hosted TRELLIS)',
		baseUrl: 'http://localhost:8188',
		defaults: { workflowJson: '', outputNodeId: '' }
	},
	{
		kind: 'meshy',
		label: 'Meshy (hosted)',
		baseUrl: 'https://api.meshy.ai',
		defaults: { mode: 'preview' }
	}
];

/** @param {string} kind */
export function meshPresetFor(kind) {
	return MESH_PRESETS.find((p) => p.kind === kind) ?? MESH_PRESETS[0];
}

const PROVIDERS_KEY = 'meshProviders';
const ACTIVE_KEY = 'meshActiveProvider';
const ENABLED_KEY = 'meshGenEnabled';

/** fix-batch-2 B1: a URL saved before the shared rule (`host:8188`) works on load. A row that is right stays the same object
 * @param {MeshProviderConfig[]} list */
const cleanUrls = (list) =>
	list.map((p) => {
		const baseUrl = typeof p.baseUrl === 'string' ? meshBaseUrl(p.baseUrl, p.kind) : p.baseUrl;
		return baseUrl === p.baseUrl ? p : { ...p, baseUrl };
	});

/** another tab removed the provider in use here: turn to the one it chose (its own choice is stored already) */
function followActive() {
	const has = (/** @type {string|null} */ id) => get(meshProviders).some((p) => p.id === id);
	if (!get(meshActiveProvider) || has(get(meshActiveProvider))) return;
	const chosen = safeStorage.getItem(ACTIVE_KEY);
	meshActiveProvider.set(has(chosen) ? chosen : (get(meshProviders)[0]?.id ?? null));
}

/** Saved mesh-provider configs. One list for every tab (localList.js). */
export const meshProviders = /** @type {ReturnType<typeof localList<MeshProviderConfig>>} */ (localList({ key: PROVIDERS_KEY, clean: cleanUrls, onRemote: followActive }));
// 69 T2: the keys never reach a pasted diagnostics bundle
registerSecretSource(() => get(meshProviders).map((p) => p.apiKey));

/** @type {import('svelte/store').Writable<string|null>} */
export const meshActiveProvider = writable(
	(() => {
		try {
			return safeStorage.getItem(ACTIVE_KEY) || null;
		} catch {
			return null;
		}
	})()
);

/** Master on/off for mesh generation (opt-in; entry points hidden until enabled). */
export const meshGenEnabled = writable(
	(() => {
		try {
			return safeStorage.getItem(ENABLED_KEY) === 'true';
		} catch {
			return false;
		}
	})()
);

/** 1.92.2: how many meshes guests (people and agents in the session) may generate with this device's
 * provider in one session, after the host's Allow for each of them. Settings ▸ AI; this device only. */
export const PEER_MESH_LIMIT_KEY = 'ai:peerMeshLimit';
export const PEER_MESH_LIMIT_DEFAULT = 5;
export const PEER_MESH_LIMIT_MAX = 50;
/** @param {any} v @returns {number} 0..PEER_MESH_LIMIT_MAX, the default for anything unreadable */
export function clampPeerMeshLimit(v) {
	const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
	return Number.isFinite(n) ? Math.max(0, Math.min(PEER_MESH_LIMIT_MAX, Math.round(n))) : PEER_MESH_LIMIT_DEFAULT;
}
export const peerMeshLimit = writable(
	(() => {
		try {
			return clampPeerMeshLimit(safeStorage.getItem(PEER_MESH_LIMIT_KEY));
		} catch {
			return PEER_MESH_LIMIT_DEFAULT;
		}
	})()
);
let peerMeshLimitRead = false;
peerMeshLimit.subscribe((v) => {
	// the first call is the value just read: nothing to write
	if (!peerMeshLimitRead) return void (peerMeshLimitRead = true);
	try {
		safeStorage.setItem(PEER_MESH_LIMIT_KEY, String(clampPeerMeshLimit(v)));
	} catch {
		/* safeStorage degrades per key */
	}
});

let idCounter = 0;
/** @returns {string} */
function newId() {
	try {
		if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
	} catch {}
	idCounter += 1;
	return 'mesh-' + idCounter + '-' + get(meshProviders).length;
}

/**
 * fix-batch-2 B1: the shared URL rule. A ComfyUI box is plain http on its LAN port by default
 * (the preset itself is http://localhost:8188), so a typed `host:8188` gets http there;
 * every hosted API gets https.
 * @param {string} raw @param {string} kind
 */
export function meshBaseUrl(raw, kind) {
	return normalizeEndpointUrl(raw, { scheme: kind === 'comfyui' ? 'http' : 'https' });
}

/**
 * @param {Partial<MeshProviderConfig>} config
 * @returns {string} the new id
 */
export function addMeshProvider(config) {
	const preset = meshPresetFor(config.kind ?? 'comfyui');
	/** @type {MeshProviderConfig} */
	const entry = {
		id: newId(),
		kind: /** @type {any} */ (preset.kind),
		label: (config.label || preset.label).trim(),
		baseUrl: meshBaseUrl(config.baseUrl ?? preset.baseUrl, preset.kind),
		apiKey: (config.apiKey ?? '').trim(),
		...preset.defaults,
		...(config.workflowJson !== undefined ? { workflowJson: config.workflowJson } : {}),
		...(config.outputNodeId !== undefined ? { outputNodeId: String(config.outputNodeId).trim() } : {}),
		...(config.mode !== undefined ? { mode: config.mode } : {}),
		...(config.assetProxy !== undefined ? { assetProxy: String(config.assetProxy).trim() } : {}),
		// v3.1: a plugin-managed preset keeps its tag
		...(typeof config.managedBy === 'string' && config.managedBy ? { managedBy: config.managedBy } : {})
	};
	meshProviders.update((list) => [...list, entry]);
	if (!get(meshActiveProvider)) setMeshActiveProvider(entry.id);
	return entry.id;
}

/**
 * @param {string} id
 * @param {Partial<MeshProviderConfig>} patch
 */
export function updateMeshProvider(id, patch) {
	meshProviders.update((list) => list.map((p) => {
		if (p.id !== id) return p;
		const next = { ...p, ...patch };
		if (typeof next.baseUrl === 'string') next.baseUrl = meshBaseUrl(next.baseUrl, next.kind);
		if (typeof next.label === 'string') next.label = next.label.trim();
		if (typeof next.apiKey === 'string') next.apiKey = next.apiKey.trim();
		if (typeof next.outputNodeId === 'string') next.outputNodeId = next.outputNodeId.trim();
		if (typeof next.assetProxy === 'string') next.assetProxy = next.assetProxy.trim();
		return next;
	}));
}

/** @param {string} id */
export function removeMeshProvider(id) {
	meshProviders.update((all) => all.filter((p) => p.id !== id));
	const list = get(meshProviders);
	if (get(meshActiveProvider) === id) setMeshActiveProvider(list.length ? list[0].id : null);
}

/** @param {string|null} id */
export function setMeshActiveProvider(id) {
	meshActiveProvider.set(id);
	try {
		if (id) safeStorage.setItem(ACTIVE_KEY, id);
		else safeStorage.removeItem(ACTIVE_KEY);
	} catch {}
}

/** @param {boolean} on */
export function setMeshGenEnabled(on) {
	meshGenEnabled.set(!!on);
	try {
		safeStorage.setItem(ENABLED_KEY, String(!!on));
	} catch {}
}

/** @returns {MeshProviderConfig|null} */
export function activeMeshConfig() {
	const id = get(meshActiveProvider);
	if (!id) return null;
	return get(meshProviders).find((p) => p.id === id) ?? null;
}

/**
 * Roadmap 73 AI1: can this provider start from a picture? Meshy always; a ComfyUI workflow when it
 * carries the {{IMAGE}} placeholder.
 * @param {MeshProviderConfig | null | undefined} cfg @returns {boolean}
 */
export function meshTakesImage(cfg) {
	if (!cfg) return false;
	if (cfg.kind === 'meshy') return true;
	return cfg.kind === 'comfyui' && !!cfg.workflowJson?.includes('{{IMAGE}}');
}

/** Whether mesh generation can run (enabled + a usable active provider). @returns {boolean} */
export function meshGenReady() {
	if (!get(meshGenEnabled)) return false;
	const cfg = activeMeshConfig();
	if (!cfg || !cfg.baseUrl) return false;
	if (cfg.kind === 'comfyui') return !!(cfg.workflowJson && cfg.workflowJson.trim());
	if (cfg.kind === 'meshy') return !!cfg.apiKey;
	return true;
}
