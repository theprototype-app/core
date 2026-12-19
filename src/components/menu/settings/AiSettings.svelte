<script module>
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import { registerSettingsKeywords } from '$lib/settingsSearch';
	const ROW_WORDS = {
		'add chat provider': ['provider', 'api key', 'model', 'ai', 'llm', 'claude', 'openai', 'assistant', 'prompt'],
		'add mesh provider': ['meshy', 'comfyui', 'provider', 'mesh', 'mesh generation', 'text to 3d', 'trellis'],
		// 113-show-pace (row 9)
		thinking: ['reasoning', 'reasoning effort', 'thinking budget', 'think', 'slow reply'],
		'stop after silence': ['timeout', 'first byte', 'hang', 'no answer', 'give up', 'idle', 'wait for the first reply'],
		'always show details line': ['reply details', 'tokens', 'stats', 'usage', 'time to first token', 'model', 'cost', 'retries'],
		pace: ['ai pace', 'show', 'tour', 'calm', 'rate limit', 'guided tour', 'too slow', 'wait'],
		'camera moves': ['camera speed', 'fly', 'flight', 'instant', 'ai camera', 'view moves'],
		'unwrap new meshes': ['uv', 'unwrap', 'texture coordinates', 'seams', 'ai', 'mesh'],
		// ai-trust-toast
		'show a badge while bypass is on': ['bypass', 'allow everything', 'trust level', 'ask', 'permission', 'without asking', 'badge'],
		'bypass everything': ['safety', 'still asked', 'credits', 'pictures', 'removing', 'replacing', 'bypass', 'ask before'],
		'set per connected app': ['permissions', 'your assistant', 'assistant level', 'every ai', 'bypass', 'allow everything', 'safety', 'trust level']
	};
	for (const [row, words] of Object.entries(ROW_WORDS)) registerSettingsKeywords(row, words);
</script>

<script>
	// 89 I2: Settings ▸ AI again (it was "Tools & connections" since 59 T4; 'tools' / 'toolsconnections' stay deep-link
	// aliases), in TWO cards: "AI inside the app (your key)" — every form below, unchanged — and "AI apps that work in
	// your scene" — the agents rows + Connected apps (moved here from Settings ▸ Account, which keeps a link row).
	// Desktop tools sit under them as "Other tools". One docs page explains both: USE_ANY_AI_DOCS_URL.
	// 59 T4: this page is Settings ▸ TOOLS & CONNECTIONS now. Its main view is the registry's hub
	// (ToolsHub.svelte); the provider / mesh / voice FORMS below stay here as its sub-pages, unchanged,
	// so the stores and storage keys they write are the ones every saved setup already uses.
	// 37-settings (R21) — Settings ▸ AI on the redesign kit (docs/settings-inventory.md §3.11): the
	// providers are a list of NavRows (+ Add provider) opening a provider SUB-PAGE with the form, the
	// same for mesh providers and the voice-typing server; the storage note is a muted footnote. The
	// form logic moved here from Settings.svelte unchanged (roadmap #10 / #11): per-preset key memory,
	// the silent /models refresh with its sequence guard, Test connection. Same stores, same keys.
	import { getContext, tick } from 'svelte';
	import { readable } from 'svelte/store';
	import Section from '../../ui/Section.svelte';
	import SettingRow from '../../ui/SettingRow.svelte';
	import Toggle from '../../ui/Toggle.svelte';
	import Segmented from '../../ui/Segmented.svelte';
	import Button from '../../ui/Button.svelte';
	import AiSttSettings from './AiSttSettings.svelte';
	import ToolsHub from './ToolsHub.svelte';
	import { toolsFocus } from '$lib/tools/toolStatus.js';
	import ChatPictureSettings from './ChatPictureSettings.svelte'; // 56 C8
	import ConnectedAppsSettings from './ConnectedAppsSettings.svelte'; // 86 B5, moved here by 89 I2
	import AiTrustLevels from './AiTrustLevels.svelte'; // ai-trust-toast: Ask / Allow everything / Bypass per AI app
	// 113-show-pace (row 9): how fast AI apps show you things. PERSON-ONLY rows: never an agent's (tier Never), not in
	// prefsCore.PREFS, no grant covers them; an agent may only LOWER its own pace (show {action: "pace"})
	import { PACE_KEY, CAMERA_SPEED_KEY, PACES, readPace, readCameraSpeed } from '$lib/ai/showCore.js';
	import { safeStorage } from '$lib/safeStorage';
	import { reducedMotion } from '$lib/motion';
	/** @param {{burst: number, refillMs: number}} p */
	const rateWords = (p) => (p.burst > 1 ? p.burst + ' in a row, then one every ' + p.refillMs / 1000 + ' s' : 'one every ' + p.refillMs / 1000 + ' s');
	const PACE_OPTIONS = [
		{ value: 'calm', label: 'Calm', title: rateWords(PACES.calm) },
		{ value: 'normal', label: 'Normal', title: rateWords(PACES.normal) },
		{ value: 'tour', label: 'Tour', title: rateWords(PACES.tour) }
	];
	const CAMERA_OPTIONS = [
		{ value: 'slow', label: 'Slow', title: 'A 1 s flight' },
		{ value: 'normal', label: 'Normal', title: 'A 0.6 s flight' },
		{ value: 'instant', label: 'Instant', title: 'A cut, no flight' }
	];
	let showPace = $state(readPace(safeStorage));
	let cameraSpeed = $state(readCameraSpeed(safeStorage));
	/** @param {string} v */
	const setShowPace = (v) => {
		showPace = /** @type {any} */ (v);
		safeStorage.setItem(PACE_KEY, v);
	};
	/** @param {string} v */
	const setCameraSpeed = (v) => {
		cameraSpeed = /** @type {any} */ (v);
		safeStorage.setItem(CAMERA_SPEED_KEY, v);
	};
	import { USE_ANY_AI_DOCS_URL } from '$lib/connector/connectorLinks.js';
	/** 89 I2: bring a card to the top of the page and move focus to its heading @param {string} id */
	function jumpTo(id) {
		const card = document.getElementById(id);
		card?.scrollIntoView({ block: 'start' });
		/** @type {HTMLElement | null} */ (card?.querySelector('.ai-card-title') ?? null)?.focus({ preventScroll: true });
	}
	/** 89 I2: the tool sections each card draws (toolStatus TOOL_SECTIONS ids) */
	const IN_APP = ['chat', 'mesh', 'animation', 'aibox'];
	const IN_SCENE = ['agents'];
	const OTHER = ['desktop'];
	import { NAV_CONTEXT } from '$lib/settingsNav';
	import { showToast } from '../../../stores/appStore.js';
	import { replyStats } from '$lib/ai/aiState.js'; // 197-chat-wait
	import {
		aiProviders,
		aiActiveProvider,
		setAiActiveProvider,
		addAiProvider,
		updateAiProvider,
		removeAiProvider,
		PROVIDER_PRESETS,
		presetFor,
		normalizeBaseUrl,
		chatEndpointFor,
		aiAutoUnwrap,
		setAiAutoUnwrap
	} from '$lib/ai/providers';
	import { chatProfileFor, toolListSetting, corsHint } from '$lib/ai/url.js'; // 197 chat-compact
	import { findLocalServers } from '$lib/ai/localServers.js';
	// sk3-int: the chat client is loaded by the Test / model-list actions, not by the Settings boot
	const aiClient = () => import('$lib/ai/client');
	import {
		meshProviders,
		meshActiveProvider,
		setMeshActiveProvider,
		addMeshProvider,
		updateMeshProvider,
		removeMeshProvider,
		MESH_PRESETS,
		meshPresetFor,
		peerMeshLimit,
		clampPeerMeshLimit,
		PEER_MESH_LIMIT_MAX
	} from '$lib/ai/meshProviders';

	const nav = /** @type {any} */ (getContext(NAV_CONTEXT));
	const sub = nav?.sub;
	/** 89 I2: the jump line stands down while a search shows rows from every page */
	const searching = nav?.searching ?? readable(false);
	/** this page's section key (sectionKeyOf('AI')) */
	const PAGE = 'ai';

	/** a hub row's form (built-in sections) @param {string} kind @param {any} [ref] */
	function openForm(kind, ref) {
		if (kind === 'chat') aiStartEdit(ref);
		else if (kind === 'chat:new') aiStartAdd();
		else if (kind === 'mesh') meshStartEdit(ref);
		else if (kind === 'mesh:new') meshStartAdd();
		else if (kind === 'voice') nav.openSub('ai:stt', 'Voice', PAGE);
	}
	// T5: a missing-tool link lands on the hub, never inside a form left open earlier
	$effect(() => {
		if ($toolsFocus && $sub) nav.closeSub();
	});
	const view = $derived(
		$sub?.id === 'ai:stt' ? 'stt' : $sub?.id?.startsWith('ai:provider') ? 'provider' : $sub?.id?.startsWith('ai:mesh') ? 'mesh' : 'main'
	);

	// ---- the AI provider add / edit form (roadmap #10) ----
	/** @type {string | null} */
	let aiEditId = $state(null);
	let aiFormPreset = $state('grok');
	let aiFormLabel = $state('');
	let aiFormBaseUrl = $state('');
	let aiFormKey = $state('');
	let aiFormModel = $state('');
	let aiFormStream = $state(true);
	let aiFormPhysics = $state(false);
	/** 197 chat-compact: 'auto' | 'compact' | 'full' */
	let aiFormToolList = $state('auto');
	const aiFormAutoList = $derived(chatProfileFor({ baseUrl: aiFormBaseUrl, model: aiFormModel }));
	let aiFormTemp = $state('');
	// 197-chat-wait: thinking and the silence limit, per provider
	let aiFormThinking = $state('default');
	let aiFormBudget = $state('');
	let aiFormWait = $state('');
	const THINKING_OPTIONS = [
		{ value: 'default', label: 'Default' },
		{ value: 'off', label: 'Off' },
		{ value: 'low', label: 'Low' },
		{ value: 'medium', label: 'Medium' },
		{ value: 'high', label: 'High' }
	];
	// 197-anthropic-provider: the Messages API takes no temperature
	const aiFormIsAnthropic = $derived(aiFormPreset === 'anthropic' || /^(https?:\/\/)?([^/]*\.)?anthropic\.com(\/|$)/i.test(aiFormBaseUrl.trim()));
	const aiFormIsGemini = $derived(/generativelanguage\.googleapis\.com/i.test(aiFormBaseUrl));
	let aiTesting = $state(false);
	/** @type {{ ok: boolean, detail: string, modelOk?: boolean | null, model?: string } | null} */
	let aiTestResult = $state(null);
	// model picker: suggestions from the endpoint's GET /models (persisted on the provider so Edit
	// works after a reload); free text stays allowed — aliases and custom ids are legitimate
	/** @type {string[]} */
	let aiFormModels = $state([]);
	let aiModelListOpen = $state(false);
	let aiModelsFetching = $state(false);
	// per-preset API-key entries while the form is OPEN (switching Grok→Gemini must not carry the
	// Grok key into the Gemini box); only Save persists a key
	/** @type {Record<string, string>} */
	let aiFormKeys = {};
	let aiFormPresetPrev = 'grok';
	const aiModelFiltered = $derived.by(() => {
		const q = (aiFormModel || '').trim().toLowerCase();
		return q ? aiFormModels.filter((m) => m.toLowerCase().includes(q)) : aiFormModels;
	});

	/** silent best-effort refresh of the model suggestions; the sequence guard keeps a slow answer
	 * for a PREVIOUS endpoint from filling the current one */
	let aiFetchSeq = 0;
	async function aiRefreshModels() {
		const baseUrl = normalizeBaseUrl(aiFormBaseUrl);
		if (!baseUrl) return;
		const seq = ++aiFetchSeq;
		aiModelsFetching = true;
		const list = await aiClient()
			.then((c) => c.listModels({ id: 'probe', preset: aiFormPreset, label: '', baseUrl, apiKey: aiFormKey.trim(), model: '' }))
			.catch(() => null);
		if (seq !== aiFetchSeq) return;
		aiModelsFetching = false;
		if (list && list.length) aiFormModels = list;
	}
	function aiApplyPreset() {
		const preset = presetFor(aiFormPreset);
		aiFormLabel = preset.label;
		aiFormBaseUrl = preset.baseUrl;
		aiFormModel = preset.defaultModel;
	}
	/** preset switch: stash the old preset's key, restore the new one's, refetch if a key is there */
	function aiPresetChanged() {
		aiFormKeys[aiFormPresetPrev] = aiFormKey;
		aiApplyPreset();
		aiFormKey = aiFormKeys[aiFormPreset] ?? '';
		aiFormModels = presetFor(aiFormPreset).models ?? [];
		aiModelListOpen = false;
		aiTestResult = null;
		aiFormPresetPrev = aiFormPreset;
		if (aiFormKey.trim() || aiFormPreset === 'custom' || presetFor(aiFormPreset).local) aiRefreshModels();
	}
	// "Find local servers": only on press; the answers are offered, nothing is saved until Save
	let aiFinding = $state(false);
	/** @type {import('$lib/ai/localServers.js').FoundServer[] | null} */
	let aiFound = $state(null);
	async function aiFindLocal() {
		aiFinding = true;
		aiFound = null;
		const found = await findLocalServers();
		aiFinding = false;
		aiFound = found;
	}
	/** @param {import('$lib/ai/localServers.js').FoundServer} server */
	function aiUseFound(server) {
		aiFormPreset = server.preset;
		aiPresetChanged();
		if (server.models.length) {
			aiFormModels = server.models;
			aiFormModel = server.models[0];
		}
	}
	function aiStartAdd() {
		aiEditId = null;
		aiFormPreset = 'grok';
		aiApplyPreset();
		aiFormKey = '';
		aiFormStream = true;
		aiFormPhysics = false;
		aiFormToolList = 'auto';
		aiFormTemp = '';
		aiFormThinking = 'default';
		aiFormBudget = '';
		aiFormWait = '';
		aiTestResult = null;
		aiFormModels = [];
		aiModelListOpen = false;
		aiFormKeys = {};
		aiFormPresetPrev = aiFormPreset;
		aiFound = null;
		nav.openSub('ai:provider:new', 'Add chat provider', PAGE);
	}
	/** @param {any} p */
	function aiStartEdit(p) {
		aiEditId = p.id;
		aiFormPreset = p.preset;
		aiFormLabel = p.label;
		aiFormBaseUrl = p.baseUrl;
		aiFormKey = p.apiKey;
		aiFormModel = p.model;
		aiFormStream = p.stream !== false;
		aiFormPhysics = p.physicsTools === true;
		aiFormToolList = toolListSetting(p.toolList);
		aiFormTemp = typeof p.temperature === 'number' ? String(p.temperature) : '';
		aiFormThinking = p.thinking ?? 'default';
		aiFormBudget = typeof p.thinkingBudget === 'number' ? String(p.thinkingBudget) : '';
		aiFormWait = typeof p.idleSec === 'number' ? String(p.idleSec) : '';
		aiTestResult = null;
		aiFormModels = Array.isArray(p.models) ? p.models : [];
		aiModelListOpen = false;
		aiFormKeys = { [p.preset]: p.apiKey };
		aiFormPresetPrev = p.preset;
		aiFound = null;
		nav.openSub('ai:provider:' + p.id, p.label, PAGE);
		aiRefreshModels(); // silent; keeps the picker current without a Test click
	}
	function aiSaveProvider() {
		if (!aiFormBaseUrl.trim() || !aiFormModel.trim()) {
			showToast('Base URL and model are required');
			return;
		}
		const temp = parseFloat(aiFormTemp);
		const config = {
			preset: aiFormPreset,
			label: aiFormLabel,
			baseUrl: aiFormBaseUrl,
			apiKey: aiFormKey,
			model: aiFormModel,
			stream: aiFormStream,
			physicsTools: aiFormPhysics,
			toolList: toolListSetting(aiFormToolList),
			temperature: aiFormIsAnthropic ? undefined : Number.isFinite(temp) ? temp : undefined,
			thinking: /** @type {any} */ (aiFormThinking),
			thinkingBudget: aiFormIsGemini && aiFormBudget.trim() !== '' && Number.isFinite(Number(aiFormBudget)) ? Number(aiFormBudget) : undefined,
			idleSec: aiFormWait.trim() !== '' && Number.isFinite(Number(aiFormWait)) ? Number(aiFormWait) : undefined,
			models: aiFormModels
		};
		if (aiEditId) updateAiProvider(aiEditId, config);
		else addAiProvider(config);
		aiEditId = null;
		nav.closeSub();
	}
	async function aiTest() {
		if (!aiFormBaseUrl.trim()) {
			aiTestResult = { ok: false, detail: 'Enter a base URL first' };
			return;
		}
		aiTesting = true;
		aiTestResult = null;
		const config = {
			id: 'test',
			preset: aiFormPreset,
			label: aiFormLabel,
			baseUrl: normalizeBaseUrl(aiFormBaseUrl),
			apiKey: aiFormKey.trim(),
			model: aiFormModel.trim()
		};
		/** @type {{ ok: boolean, detail: string, models?: string[] | null, modelOk?: boolean | null, modelDetail?: string }} */
		const result = await aiClient()
			.then((c) => c.testConnection(config))
			.catch(() => ({ ok: false, detail: 'Could not load the connection test. Check your network and try again', models: null, modelOk: null }));
		if (result.models && result.models.length) aiFormModels = result.models;
		// pin the tested model into the result so later typing can't mislabel it
		aiTestResult = { ok: result.ok, detail: result.detail, modelOk: result.modelOk, modelDetail: result.modelDetail, model: aiFormModel.trim() };
		aiTesting = false;
		// fix-batch-2 B3: the result sits under the actions — bring it into a short Settings window
		await tick();
		document.getElementById('ai-test-result')?.scrollIntoView({ block: 'nearest' });
	}

	// ---- the mesh-generation provider form (roadmap #11) ----
	/** @type {string | null} */
	let meshEditId = $state(null);
	let meshFormKind = $state('comfyui');
	let meshFormLabel = $state('');
	let meshFormBaseUrl = $state('');
	let meshFormKey = $state('');
	let meshFormWorkflow = $state('');
	let meshFormOutputNode = $state('');
	let meshFormMode = $state('preview');
	let meshFormAssetProxy = $state('');

	function meshApplyPreset() {
		const preset = meshPresetFor(meshFormKind);
		meshFormLabel = preset.label;
		meshFormBaseUrl = preset.baseUrl;
	}
	function meshStartAdd() {
		meshEditId = null;
		meshFormKind = 'comfyui';
		meshApplyPreset();
		meshFormKey = '';
		meshFormWorkflow = '';
		meshFormOutputNode = '';
		meshFormMode = 'preview';
		meshFormAssetProxy = '';
		nav.openSub('ai:mesh:new', 'Add mesh provider', PAGE);
	}
	/** @param {any} p */
	function meshStartEdit(p) {
		meshEditId = p.id;
		meshFormKind = p.kind;
		meshFormLabel = p.label;
		meshFormBaseUrl = p.baseUrl;
		meshFormKey = p.apiKey ?? '';
		meshFormWorkflow = p.workflowJson ?? '';
		meshFormOutputNode = p.outputNodeId ?? '';
		meshFormMode = p.mode ?? 'preview';
		meshFormAssetProxy = p.assetProxy ?? '';
		nav.openSub('ai:mesh:' + p.id, p.label, PAGE);
	}
	function meshSaveProvider() {
		if (!meshFormBaseUrl.trim()) {
			showToast('A base URL is required');
			return;
		}
		if (meshFormKind === 'comfyui' && meshFormWorkflow.trim()) {
			try {
				JSON.parse(meshFormWorkflow);
			} catch {
				showToast('The ComfyUI workflow is not valid JSON. Re-export it in API format');
				return;
			}
		}
		/** @type {any} */
		const config = { kind: meshFormKind, label: meshFormLabel, baseUrl: meshFormBaseUrl, apiKey: meshFormKey };
		if (meshFormKind === 'comfyui') {
			config.workflowJson = meshFormWorkflow;
			config.outputNodeId = meshFormOutputNode;
		} else {
			config.mode = meshFormMode;
			config.assetProxy = meshFormAssetProxy;
		}
		if (meshEditId) updateMeshProvider(meshEditId, config);
		else addMeshProvider(config);
		meshEditId = null;
		nav.closeSub();
	}

	const MESH_MODES = [
		{ value: 'preview', label: 'Preview', title: 'Geometry only: faster, cheaper' },
		{ value: 'refine', label: 'Refine', title: 'Adds textures: more credits' }
	];
	/** @param {string} id */
	function removeAi(id) {
		removeAiProvider(id);
		nav.closeSub();
	}
	/** @param {string} id */
	function removeMesh(id) {
		removeMeshProvider(id);
		nav.closeSub();
	}
</script>

<div class="settings-page-body" data-keywords="assistant llm model">
	{#if view === 'stt'}
		<AiSttSettings subpage={true} />
	{:else if view === 'provider'}
		<Section variant="card" label={aiEditId ? 'Provider' : 'New provider'} badge="This device">
			<SettingRow id="row-ai-preset" label="Preset" wide>
				<select id="ai-form-preset" class="settings-text" bind:value={aiFormPreset} onchange={aiPresetChanged}>
					{#each PROVIDER_PRESETS as preset (preset.preset)}
						<option value={preset.preset}>{preset.label}</option>
					{/each}
				</select>
			</SettingRow>
			<SettingRow id="row-ai-find" label="Local servers" description="Looks for Ollama, LM Studio, llama.cpp and vLLM on this computer at their default ports. Your browser may ask to allow local network access." wide>
				<Button id="ai-find-local" variant="outline" size="sm" disabled={aiFinding} onclick={aiFindLocal}>{aiFinding ? 'Looking…' : 'Find local servers'}</Button>
				{#snippet extra()}
					{#if aiFound}
						<div id="ai-found" class="ai-found" aria-live="polite">
							{#each aiFound as server (server.preset)}
								<div class="ai-found-row" data-server={server.preset} data-state={server.state}>
									<span>
										<b>{server.label}</b> <code>{server.baseUrl}</code>
										{#if server.state === 'ok'}
											· {server.models.length} {server.models.length === 1 ? 'model' : 'models'}
										{:else if server.state === 'key'}
											· needs an API key
										{:else}
											· something answers but blocks this site: {corsHint(/** @type {any} */ (server.preset))}
										{/if}
									</span>
									<Button variant="outline" size="sm" onclick={() => aiUseFound(server)}>Use</Button>
								</div>
							{:else}
								<p class="ai-found-none">No local server found. Start one, or pick Custom and type its address.</p>
							{/each}
						</div>
					{/if}
				{/snippet}
			</SettingRow>
			<SettingRow id="row-ai-label" label="Label" wide>
				<input id="ai-form-label" class="settings-text" placeholder="Label" autocomplete="off" bind:value={aiFormLabel} />
			</SettingRow>
			<SettingRow id="row-ai-base" label="Base URL" description="Ends in /v1. Leaving the field fetches the model list." wide>
				<input id="ai-form-base" class="settings-text" placeholder="Base URL (…/v1)" autocomplete="off" bind:value={aiFormBaseUrl} onchange={aiRefreshModels} />
				<!-- fix-batch-2 B1: the address the shared URL rule resolves the field to -->
				{#snippet extra()}
					{#if aiFormBaseUrl.trim()}
						<p id="ai-will-call" class="ai-will-call">Will call <code>{chatEndpointFor(aiFormBaseUrl)}</code></p>
					{/if}
				{/snippet}
			</SettingRow>
			<SettingRow id="row-ai-key" label="API key" wide>
				<!-- new-password: keeps Chrome's password manager from saving base-url + key as a login pair -->
				<input id="ai-form-key" class="settings-text" type="password" placeholder="API key / bearer token" autocomplete="new-password" bind:value={aiFormKey} onchange={aiRefreshModels} />
				{#snippet extra()}
					{#if presetFor(aiFormPreset).keyUrl}
						<a id="ai-key-link" class="ai-key-link" href={presetFor(aiFormPreset).keyUrl} target="_blank" rel="noopener noreferrer">Get a key</a>
					{:else if presetFor(aiFormPreset).local}
						<p class="ai-key-link">A local server usually needs no key.</p>
					{/if}
				{/snippet}
			</SettingRow>
			<SettingRow id="row-ai-model" label="Model" description="Pick from the list or type any id (aliases work)." wide>
				<input
					id="ai-model-input"
					class="settings-text"
					placeholder={aiModelsFetching ? 'Model id (fetching list…)' : aiFormModels.length ? 'Model id (' + aiFormModels.length + ' available)' : 'Model id'}
					autocomplete="off"
					bind:value={aiFormModel}
					onfocus={() => (aiModelListOpen = true)}
					oninput={() => (aiModelListOpen = true)}
					onkeydown={(e) => {
						if (e.key === 'Escape' || e.key === 'Enter') aiModelListOpen = false;
					}}
					onblur={() => setTimeout(() => (aiModelListOpen = false), 150)}
				/>
				{#snippet extra()}
					{#if aiModelListOpen && aiFormModels.length}
						<div id="ai-model-list" class="ai-models" use:minimalScroll>
							{#each aiModelFiltered as m (m)}
								<button
									type="button"
									class="ai-model"
									class:ai-model-on={m === aiFormModel.trim()}
									onmousedown={(e) => {
										e.preventDefault();
										aiFormModel = m;
										aiModelListOpen = false;
									}}>{m}</button
								>
							{/each}
							{#if !aiModelFiltered.length}
								<div class="ai-model-none">No match. Free text works too.</div>
							{/if}
						</div>
					{/if}
				{/snippet}
			</SettingRow>
			<SettingRow id="row-ai-stream" label="Stream responses" description="Turn off for a self-hosted server whose tool calls only work unstreamed. The assistant also falls back by itself.">
				<Toggle id="ai-form-stream" label="Stream responses" bind:checked={aiFormStream} />
			</SettingRow>
			<SettingRow
				id="row-ai-tool-list"
				label="Tool list"
				description={'Short sends the everyday tools and lets the assistant look up the rest: about a tenth of the size, for free tiers and small models. Full sends every tool each turn. Automatic is ' +
					(aiFormAutoList === 'full' ? 'Full' : 'Short') +
					' for this address.'}
			>
				<select id="ai-form-tool-list" class="settings-text" bind:value={aiFormToolList}>
					<option value="auto">Automatic</option>
					<option value="compact">Short</option>
					<option value="full">Full</option>
				</select>
			</SettingRow>
			<SettingRow id="row-ai-physics" label="Physics tools" badge="Advanced">
				{#snippet desc()}Lets the assistant set physics bodies, joints and the simulation. Best with 14B+ or hosted models. <a href="https://docs.theprototype.app/ai/local-models/" target="_blank" rel="noopener">Local &amp; small models guide</a>{/snippet}
				<Toggle id="ai-physics-tools" label="Physics tools" bind:checked={aiFormPhysics} />
			</SettingRow>
{#if !aiFormIsAnthropic}
			<SettingRow id="row-ai-temp" label="Temperature" description="Blank uses the server’s default.">
				<input id="ai-form-temp" class="settings-num" placeholder="—" bind:value={aiFormTemp} />
			</SettingRow>
			{/if}
			<!-- 197-chat-wait -->
			<SettingRow id="row-ai-thinking" label="Thinking" description="How much the model thinks before it answers. More is slower and uses more tokens. Default sends nothing; a model without the setting may refuse another value.">
				<Segmented id="ai-form-thinking" label="Thinking" options={THINKING_OPTIONS} value={aiFormThinking} onchange={(v) => (aiFormThinking = v)} />
			</SettingRow>
			{#if aiFormIsGemini}
				<SettingRow id="row-ai-thinking-budget" label="Thinking budget" description="Gemini: thinking tokens, used in place of the level. Blank uses the level.">
					<input id="ai-form-thinking-budget" class="settings-num" inputmode="numeric" placeholder="—" bind:value={aiFormBudget} />
				</SettingRow>
			{/if}
			<SettingRow id="row-ai-idle-wait" label="Stop after silence" description="Seconds with nothing at all from the server (no text, no thinking) before the request is ended. Anything that arrives starts the count again, so a model that is thinking is never cut off; the total time has no limit. Blank is 180; 0 waits for ever.">
				<input id="ai-form-idle-wait" class="settings-num" inputmode="numeric" placeholder="180" bind:value={aiFormWait} />
			</SettingRow>
		</Section>
		<div class="ai-actions">
			<Button id="ai-form-save" variant="primary" size="sm" onclick={aiSaveProvider}>Save</Button>
			<Button id="ai-form-test" variant="outline" size="sm" disabled={aiTesting} onclick={aiTest}>{aiTesting ? 'Testing…' : 'Test connection'}</Button>
			{#if aiEditId && $aiActiveProvider !== aiEditId}
				<Button id="ai-form-use" variant="outline" size="sm" onclick={() => aiEditId && setAiActiveProvider(aiEditId)}>Use this provider</Button>
			{/if}
			<Button id="ai-form-cancel" variant="ghost" size="sm" onclick={() => nav.closeSub()}>Cancel</Button>
			{#if aiEditId}
				<span class="ai-spacer"></span>
				<Button id="ai-form-remove" variant="warn-text" size="sm" onclick={() => aiEditId && removeAi(aiEditId)}>Remove</Button>
			{/if}
		</div>
		{#if aiTestResult}
			<p id="ai-test-result" class="ai-result">
				{#if aiTestResult.ok}
					<span class="ai-ok">✓ {aiTestResult.detail}</span>
					{#if !aiTestResult.model}
						<span class="ai-bad"> · no model selected</span>
					{:else if aiTestResult.modelOk}
						<span class="ai-ok"> · model <code>{aiTestResult.model}</code>: Configuration OK</span>
					{:else if aiTestResult.modelOk === false}
						<span class="ai-bad"> · model “{aiTestResult.model}” did not respond: {aiTestResult.modelDetail || 'pick one from the list'}</span>
					{/if}
				{:else}
					<span class="ai-bad">✗ {aiTestResult.detail}</span>
					<!-- provider-cors-message: the browser hides the reason, the guide says what the server must send -->
					{#if /CORS|local-network/.test(aiTestResult.detail)}
						<a id="ai-test-help" href="https://docs.theprototype.app/ai/local-models/" target="_blank" rel="noopener">Local &amp; small models guide</a>
					{/if}
				{/if}
			</p>
		{/if}
	{:else if view === 'mesh'}
		<Section variant="card" label={meshEditId ? 'Mesh provider' : 'New mesh provider'} badge="This device">
			<SettingRow id="row-mesh-kind" label="Kind" wide>
				<select id="mesh-form-kind" class="settings-text" bind:value={meshFormKind} onchange={meshApplyPreset}>
					{#each MESH_PRESETS as preset (preset.kind)}
						<option value={preset.kind}>{preset.label}</option>
					{/each}
				</select>
			</SettingRow>
			<SettingRow id="row-mesh-label" label="Label" wide>
				<input class="settings-text" placeholder="Label" autocomplete="off" bind:value={meshFormLabel} />
			</SettingRow>
			<SettingRow id="row-mesh-url" label="URL" wide>
				<input class="settings-text" placeholder={meshFormKind === 'comfyui' ? 'http://host:8188' : 'https://api.meshy.ai'} autocomplete="off" bind:value={meshFormBaseUrl} />
			</SettingRow>
			<SettingRow id="row-mesh-key" label={meshFormKind === 'comfyui' ? 'Bearer token' : 'API key'} description={meshFormKind === 'comfyui' ? 'Only if proxied; blank on a LAN.' : ''} wide>
				<input class="settings-text" type="password" autocomplete="new-password" bind:value={meshFormKey} />
			</SettingRow>
			{#if meshFormKind === 'comfyui'}
				<SettingRow id="row-mesh-workflow" label="Workflow JSON" wide>
					{#snippet desc()}API format. Put <code>{'{{PROMPT}}'}</code> in the text node and <code>{'{{SEED}}'}</code> in the sampler seed.{/snippet}
					{#snippet extra()}
						<textarea class="settings-text ai-workflow" bind:value={meshFormWorkflow}></textarea>
					{/snippet}
				</SettingRow>
				<SettingRow id="row-mesh-output" label="Output node" description="Optional. The SaveGLB node is found by itself." wide>
					<input class="settings-text" placeholder="node id" bind:value={meshFormOutputNode} />
				</SettingRow>
			{:else}
				<SettingRow id="row-mesh-mode" label="Mode">
					<Segmented id="mesh-form-mode" label="Mode" options={MESH_MODES} value={meshFormMode} onchange={(v) => (meshFormMode = v)} />
				</SettingRow>
				<SettingRow id="row-mesh-proxy" label="Asset proxy" description="The assets CDN sends no CORS headers, so downloads go through a proxy. Blank uses the built-in defaults." wide>
					<input class="settings-text" placeholder="https://proxy.theprototype.app" bind:value={meshFormAssetProxy} />
				</SettingRow>
			{/if}
		</Section>
		<div class="ai-actions">
			<Button id="mesh-form-save" variant="primary" size="sm" onclick={meshSaveProvider}>Save</Button>
			{#if meshEditId && $meshActiveProvider !== meshEditId}
				<Button variant="outline" size="sm" onclick={() => meshEditId && setMeshActiveProvider(meshEditId)}>Use this provider</Button>
			{/if}
			<Button variant="ghost" size="sm" onclick={() => nav.closeSub()}>Cancel</Button>
			{#if meshEditId}
				<span class="ai-spacer"></span>
				<Button variant="warn-text" size="sm" onclick={() => meshEditId && removeMesh(meshEditId)}>Remove</Button>
			{/if}
		</div>
	{:else}
		<!-- owner change 19 Dec: Permissions is the page's first section (one level for every AI, or per connected app) -->
		<AiTrustLevels />
		<!-- 89 I2 (find-it): the page is long, so its two cards are one press away from the top -->
		{#if !$searching}<p class="ai-jump" id="ai-jump">
			<span>On this page:</span>
			<button type="button" class="ai-jump-link" id="ai-jump-in-app" onclick={() => jumpTo('ai-card-in-app')}>AI inside the app (your key)</button>
			<span aria-hidden="true">·</span>
			<button type="button" class="ai-jump-link" id="ai-jump-in-scene" onclick={() => jumpTo('ai-card-in-scene')}>AI apps that work in your scene (ChatGPT, Claude, connected apps)</button>
		</p>{/if}
		<div class="ai-card" id="ai-card-in-app" data-ai-card="in-app" data-settings-group role="group" aria-labelledby="ai-card-in-app-title">
			<div class="ai-card-head">
				<h3 class="ai-card-title" id="ai-card-in-app-title" tabindex="-1">AI inside the app (your key)</h3>
				<p class="ai-card-desc">The app's own assistant, voice typing and 3D generation, run with a key or a server you set up here.</p>
			</div>
			<ToolsHub onform={openForm} only={IN_APP}>
				{#snippet afterChat()}
					<Section variant="card" label="Chat pictures" badge="This device">
						<ChatPictureSettings /><!-- 56 C8 -->
					</Section>
				{/snippet}
			</ToolsHub>
			<!-- 197-chat-wait: the details line under each reply -->
			<Section variant="card" label="Replies" badge="This device">
				<SettingRow id="row-ai-reply-details" label="Always show details line" description="Under each reply and error: provider and model, tokens in and out, time to the first reply and in total, tool calls, retries, errors, the server and its status code. Off: press Details by a reply to see them, with the provider’s raw answer (keys removed).">
					<Toggle id="ai-reply-details" label="Always show details line" checked={$replyStats} onchange={(v) => replyStats.set(v)} />
				</SettingRow>
			</Section>
			<!-- owner addition (5 Dec, fw-mesh-features): AI-built meshes get texture coordinates by themselves -->
			<Section variant="card" label="Meshes the assistant builds" badge="This device">
				<SettingRow id="row-ai-auto-unwrap" label="Unwrap new meshes" description="A mesh the app's assistant builds from points gets texture coordinates cut at its sharp edges, so a texture sits on it. Meshes that already exist are never re-unwrapped. An AI app working from outside the app unwraps too, unless it asks not to.">
					<Toggle id="ai-auto-unwrap" label="Unwrap new meshes" checked={$aiAutoUnwrap} onchange={setAiAutoUnwrap} />
				</SettingRow>
			</Section>
			<!-- roadmap 84 (connect any AI) adds its presets and "Test connection" to THIS card; nothing of it is built here -->
		</div>
		<div class="ai-card" id="ai-card-in-scene" data-ai-card="in-scene" data-settings-group role="group" aria-labelledby="ai-card-in-scene-title">
			<div class="ai-card-head">
				<h3 class="ai-card-title" id="ai-card-in-scene-title" tabindex="-1">AI apps that work in your scene</h3>
				<p class="ai-card-desc">
					Claude, ChatGPT and other AI apps build in this tab with your access. No key here: add theprototype in the app, connect this tab, and revoke an app
					any time below.
					<a class="ai-card-link" href={USE_ANY_AI_DOCS_URL} target="_blank" rel="noopener">Which one do I need?</a>
				</p>
			</div>
			<ToolsHub onform={openForm} only={IN_SCENE} footnote={false} />
			<Section variant="card" label="Showing you things" badge="This device">
				<SettingRow id="row-ai-pace" label="Pace" description={'How fast an AI may change your screen: Calm, Normal, Tour. Building is never paced. Now: ' + rateWords(PACES[showPace]) + '.'}>
					<Segmented id="ai-show-pace" label="Pace" options={PACE_OPTIONS} value={showPace} onchange={setShowPace} />
				</SettingRow>
				<SettingRow id="row-ai-camera-moves" label="Camera moves" description={$reducedMotion ? 'Camera moves: Slow, Normal, Instant. Your reduce-motion setting makes them Instant.' : 'Camera moves: Slow, Normal, Instant.'}>
					<Segmented id="ai-camera-moves" label="Camera moves" options={CAMERA_OPTIONS} value={$reducedMotion ? 'instant' : cameraSpeed} disabled={$reducedMotion} onchange={setCameraSpeed} />
				</SettingRow>
			</Section>
			<ConnectedAppsSettings />
			<!-- 1.92.2: guests' use of this device's mesh provider (the host Allows each guest once per session) -->
			<Section variant="card" label="Guests and your mesh provider" badge="This device">
				<SettingRow
					id="row-peer-mesh-limit"
					label="Meshes guests may generate, per session"
					description="People and agents in your session ask first, and you Allow each of them once. 0 = never."
				>
					<input
						id="peer-mesh-limit"
						aria-label="Meshes guests may generate, per session"
						class="settings-num"
						type="number"
						min="0"
						max={PEER_MESH_LIMIT_MAX}
						step="1"
						value={$peerMeshLimit}
						onchange={(e) => {
							const v = clampPeerMeshLimit(e.currentTarget.value);
							peerMeshLimit.set(v);
							e.currentTarget.value = String(v);
						}}
					/>
				</SettingRow>
			</Section>
		</div>
		<div class="ai-card" id="ai-card-other" data-ai-card="other" data-settings-group role="group" aria-labelledby="ai-card-other-title">
			<div class="ai-card-head">
				<h3 class="ai-card-title" id="ai-card-other-title">Other tools</h3>
			</div>
			<ToolsHub onform={openForm} only={OTHER} footnote={false} />
		</div>
	{/if}
</div>

<style>
	.settings-page-body {
		display: contents;
	}
	.ai-jump {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: var(--space-1) var(--space-2);
		margin: 0 0 var(--space-3);
		font-size: var(--fs-desc);
		color: var(--text-muted);
	}
	.ai-jump-link {
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		color: var(--accent-text);
		text-decoration: underline;
		cursor: pointer;
	}
	.ai-jump-link:focus-visible {
		outline: 2px solid var(--focus-ring, var(--accent));
		outline-offset: 2px;
	}
	/* 89 I2: the page's two cards (and Other tools) — a heading + a line, then that card's groups */
	.ai-card {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.ai-card + .ai-card {
		margin-top: var(--space-4);
		padding-top: var(--space-4);
		border-top: 1px solid var(--border);
	}
	.ai-card-head {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	.ai-card-title {
		margin: 0;
		font-size: var(--fs-panel-title);
		font-weight: 600;
		color: var(--text);
	}
	.ai-card-desc {
		margin: 0;
		font-size: var(--fs-desc);
		color: var(--text-muted);
	}
	.ai-card-link {
		color: var(--accent-text);
	}
	.ai-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		margin-top: -8px;
	}
	.ai-spacer {
		flex: 1;
	}
	.ai-result {
		margin: -8px 0 0;
		font-size: var(--fs-desc);
	}
	.ai-key-link {
		display: inline-block;
		margin: 0.25rem 0 0;
		font-size: 0.75rem;
	}
	a.ai-key-link {
		text-decoration: underline;
	}
	.ai-found {
		margin-top: 0.4rem;
		font-size: 0.8rem;
	}
	.ai-found-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.2rem 0;
		overflow-wrap: anywhere;
	}
	.ai-found-none {
		margin: 0;
	}
	.ai-will-call {
		margin: 0;
		font-size: var(--fs-desc);
		color: var(--text-muted);
		overflow-wrap: anywhere;
	}
	.ai-ok {
		color: var(--ink-good);
	}
	.ai-bad {
		color: var(--ink-bad);
	}
	.ai-models {
		max-height: 10rem;
		overflow-y: auto;
		border: 1px solid var(--border);
		border-radius: 6px;
		background: var(--surface-inset);
	}
	.ai-model {
		display: block;
		width: 100%;
		padding: 4px 10px;
		border: 0;
		background: transparent;
		font-family: var(--font-ui-mono);
		font-size: 12px;
		text-align: left;
		color: var(--text-2);
		cursor: pointer;
	}
	.ai-model:hover {
		background: var(--surface-hover);
	}
	.ai-model-on {
		background: var(--accent-soft);
		color: var(--accent-soft-text);
	}
	.ai-model-none {
		padding: 4px 10px;
		font-size: 12px;
		color: var(--text-faint);
	}
	.ai-workflow {
		width: 100%;
		height: auto;
		min-height: 90px;
		padding: 8px 10px;
		resize: vertical;
		font-family: var(--font-ui-mono);
		font-size: 11px;
	}
</style>
