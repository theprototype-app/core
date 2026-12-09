<script lang="ts">
	// 86 B1/B2 — CONNECT CLAUDE, in the AI assistant window. A signed-in cloud build only: with no
	// connector provider (the OSS build) this renders nothing. One row: what the state is in words (a dot
	// is never the only signal), the one button that fits it, and the hint that matters — the tab must
	// stay open, because the tools run HERE.
	// 86-fix N1: `welcome` = the same control as the first choice of the AI window's welcome (no AI provider set
	// up): a card with a title and what it means, and — signed out on a cloud build (cloudHooks.connectorSignInSlot)
	// — "Sign in to connect" in place of the button. One instance at a time, so the ids hold.
	// FW-AI (76): that press opens the top-right profile pop-up; no login buttons live in this window.
	// mac-connect-any-ai: ANY AI app connects here (Claude, ChatGPT, Gemini CLI, VS Code, Cursor: docs ai/use-any-ai.md),
	// so the words name no app where the step is the same for all, and the one step that differs (adding theprototype in
	// the app) has a pick per app. The ids keep their `connect-claude-*` spelling: suites and ui_tree's refusal read them.
	import { onDestroy } from 'svelte';
	import Icon from '../../ui/Icon.svelte';
	import Button from '../../ui/Button.svelte';
	import Toggle from '../../ui/Toggle.svelte';
	import { connectorState, connectorAvailable, connectorLine, connectClaude, disconnectClaude, awayOf, AWAY_WORDS, onRest } from '$lib/connector/connectorStore';
	import { CONNECTOR_DIRECTORY_URL, CONNECTOR_MCP_URL, TESTED_APPS_DOCS_URL, SETUP_DONE_KEY } from '$lib/connector/connectorLinks.js';
	import { safeStorage } from '$lib/safeStorage';
	import { connectorSignInSlot } from '$lib/cloudHooks';
	import { showToast } from '../../../stores/appStore';
	import { openSettingsAt } from '$lib/settings/openSettingsAt.js';
	import { requestSignIn } from '$lib/connector/connectorSignIn.js';
	import { tipShown, dismissTip, TIP_AGENT_SHAPES, AGENT_TIP_TOOLS, TIP_AGENT_GAMES, AGENT_GAMES_TIP_TOOLS } from '$lib/tips.js';

	let { welcome = false }: { welcome?: boolean } = $props();
	const signIn = $derived(welcome && !$connectorAvailable && !!$connectorSignInSlot);

	const s = $derived($connectorState);
	const live = $derived(s.phase === 'connected' || s.phase === 'reconnecting' || s.phase === 'pairing' || s.phase === 'connecting');
	/** 85a: the first-use hint for the shape, look and undo tools, until Claude has used one of them */
	const shapesTip = tipShown(TIP_AGENT_SHAPES);
	$effect(() => {
		const c = s.lastCall;
		if (c?.ok && AGENT_TIP_TOOLS.has(c.tool) && $shapesTip) dismissTip(TIP_AGENT_SHAPES);
	});
	/** 85b (1.60): worlds, HUDs, sky and game checks — shown first, one hint at a time */
	const gamesTip = tipShown(TIP_AGENT_GAMES);
	$effect(() => {
		const c = s.lastCall;
		if (c?.ok && AGENT_GAMES_TIP_TOOLS.has(c.tool) && $gamesTip) dismissTip(TIP_AGENT_GAMES);
	});
	const tone = $derived(s.phase === 'connected' ? 'ok' : s.phase === 'reconnecting' || s.throttled || awayOf(s) ? 'warn' : s.phase === 'closed' || s.phase === 'error' ? 'bad' : 'idle');

	/** which app's way of adding theprototype step 1 shows; the rest of the steps are the same for every app */
	const APPS = [
		{ id: 'claude', name: 'Claude' },
		{ id: 'chatgpt', name: 'ChatGPT' },
		{ id: 'other', name: 'Other' }
	];
	let app = $state('claude');

	/** ai-window-wording: the switch is ON for every live phase; turning it off is the kill switch */
	const away = $derived(awayOf(s));
	/** the away line answers a press of the switch: in the folded phone's dock tab (128 px) it would sit below the
	 *  visible part, so it is brought into view once when it appears (nearest: nothing moves when it is already shown) */
	$effect(() => {
		if (!away) return;
		queueMicrotask(() => document.getElementById('connect-claude-use-tab')?.scrollIntoView({ block: 'nearest' }));
	});
	function toggle() {
		if (live) disconnectClaude();
		else connectClaude();
	}

	/** the steps fold to one line once an AI app has connected on this device (a grant came back while on) */
	let setupDone = $state(safeStorage.getItem(SETUP_DONE_KEY) === '1');
	let stepsOpen = $state(false);
	$effect(() => {
		if (!setupDone && s.phase === 'connected' && s.connections.length > 0) {
			safeStorage.setItem(SETUP_DONE_KEY, '1');
			setupDone = true;
		}
	});
	const stepsShown = $derived(!setupDone || stepsOpen);

	let copied = $state(false);
	let copiedTimer: ReturnType<typeof setTimeout> | undefined;
	onDestroy(() => clearTimeout(copiedTimer));

	async function copyMcpLink() {
		try {
			await navigator.clipboard.writeText(CONNECTOR_MCP_URL);
			copied = true;
			clearTimeout(copiedTimer);
			copiedTimer = setTimeout(() => (copied = false), 2000);
		} catch {
			showToast('Copy did not work here: the link is ' + CONNECTOR_MCP_URL);
		}
	}

	function openConnectedApps() {
		// uir-account: Connected apps lives in Settings ▸ Account now
		openSettingsAt('ai', 'connected-apps-settings'); // 89 I2: Connected apps lives on Settings ▸ AI
	}
</script>

{#if $connectorAvailable || signIn}
	<section
		id="connect-claude"
		class="cc"
		class:cc-card={welcome}
		data-phase={s.phase}
		data-tone={tone}
		data-away={away || undefined}
		aria-labelledby="connect-claude-title"
	>
		<!-- ai-window-wording (owner, 2 Dec, Option A): a switch named AI building; its state is the words beside it -->
		<div class="cc-head">
			{#if welcome}
				<h3 id="connect-claude-title" class="cc-title">AI building</h3>
			{:else}
				<span id="connect-claude-title" class="cc-name">AI building</span>
			{/if}
			{#if signIn}
				<Button id="connect-claude-signin" variant="secondary" size="sm" onclick={requestSignIn}>Sign in to connect</Button>
			{:else}
				<!-- the word and the switch are one press target (a label for the button): 32 px, 44 px on touch. Tier NEVER
				     (M2): the label flips the switch, so it and all inside are no tree node and no AI path resolves them -->
				<label class="cc-switch" id="connect-claude-switch-label" for="connect-claude-switch" data-tree-skip>
					<span class="cc-sw-label" aria-hidden="true">{live ? 'On' : 'Off'}</span>
					<Toggle id="connect-claude-switch" checked={live} labelledby="connect-claude-title" describedby="connect-claude-status" title={live ? 'AI building: on' : 'AI building: off'} onchange={toggle} />
				</label>
			{/if}
		</div>
		{#if welcome}
			<p class="cc-desc" id="connect-claude-desc">Let an AI app you already use build in this tab. Your account, no API key.</p>
		{/if}
		<div class="cc-row">
			<span class="cc-dot" aria-hidden="true"></span>
			<!-- one polite live region: the screen reader hears every state change, the two-tab ones included (the modal is gone) -->
			<span class="cc-text" id="connect-claude-status" role="status" aria-live="polite">
				{#if s.phase === 'connected'}
					<span class="cc-on">On in this tab</span> · {onRest(s)}{#if s.busy}<span class="cc-busy"> · working</span>{/if}
				{:else if live}
					{connectorLine(s)}
				{:else if away}
					<span class="cc-away">{AWAY_WORDS[away][0]}</span> {AWAY_WORDS[away][1]}
				{:else if s.message}
					{s.message}
				{:else if signIn}
					Sign in from your profile, top right.
				{:else if welcome}
					{#if !setupDone}First time? Set up once, below.{/if}
				{:else}
					Let an AI app you already use build in this tab. Your account, no API key.
				{/if}
			</span>
			{#if away && !signIn}
				<Button id="connect-claude-use-tab" variant="secondary" size="sm" onclick={() => connectClaude(true)}>Use this tab</Button>
			{/if}
		</div>
		{#if welcome && !live}
			{#if stepsShown}
				<!-- what to do in the AI app: one set of steps; only adding theprototype differs per app -->
				<ol id="connect-claude-steps" class="cc-steps">
					<li id="connect-claude-step-1">
						<!-- the app pick sits beside the step's title (wraps under it when narrow): the N6 unfolded welcome fits unscrolled -->
						<div class="cc-step-head">
							<span class="cc-step-title">Add theprototype to your AI app</span>
							<div class="tp-seg cc-apps" role="group" aria-label="Your AI app">
								{#each APPS as a (a.id)}
									<button type="button" class="tp-seg-btn cc-app" id={'connect-claude-app-' + a.id} aria-pressed={app === a.id} onclick={() => (app = a.id)}>{a.name}</button>
								{/each}
							</div>
						</div>
						<div class="cc-app-way" id="connect-claude-app-way">
							{#if app === 'claude'}
								<div class="cc-add">
									<Button id="connect-claude-add" variant="secondary" size="sm" icon="plus" iconRight="external-link" href={CONNECTOR_DIRECTORY_URL} target="_blank" rel="noopener noreferrer">Add to Claude</Button>
								</div>
								<p class="cc-manual">or Settings ▸ Connectors ▸ Add custom connector, and paste the address.</p>
							{:else if app === 'chatgpt'}
								<p class="cc-manual">Settings ▸ Apps ▸ Advanced settings, turn on Developer mode, then Create: paste the address and choose OAuth. Needs a plan that allows write tools.</p>
							{:else}
								<p class="cc-manual">Works with any app that supports remote MCP servers with OAuth sign-in. Add the address as a remote (HTTP) MCP server. <a id="connect-claude-tested" class="cc-link" href={TESTED_APPS_DOCS_URL} target="_blank" rel="noopener noreferrer">Apps we have tested</a></p>
							{/if}
						</div>
						<div class="cc-address">
							<code class="cc-url">{#each CONNECTOR_MCP_URL.split(/(?<=\/)(?!\/)/) as part, i (i)}{#if i}<wbr />{/if}{part}{/each}</code>
							<Button id="connect-claude-copy" variant="icon" size="sm" icon={copied ? 'check' : 'copy'} label="Copy connector address" onclick={copyMcpLink} />
						</div>
						<span class="sr-only" role="status" aria-live="polite">{copied ? 'Copied' : ''}</span>
					</li>
					<li id="connect-claude-step-2"><b>Approve</b> the sign-in page your AI app opens.</li>
					<li id="connect-claude-step-3"><b>Turn on AI building</b> in this window.</li>
				</ol>
				<p class="cc-note" id="connect-claude-note">Keep this page open while the AI builds.</p>
			{:else}
				<button type="button" id="connect-claude-setup-more" class="cc-link cc-more" aria-expanded="false" onclick={() => (stepsOpen = true)}>Set up another AI app</button>
			{/if}
		{/if}
		{#if s.phase === 'connected' && s.throttled}
			<p class="cc-hint cc-warn" id="connect-claude-throttled">
				<Icon name="triangle-alert" size={16} aria-hidden="true" />
				This tab was in the background long enough for the browser to slow it down. Keep it in front while the AI app works.
			</p>
		{:else if live}
			<p class="cc-hint" id="connect-claude-keep-open">
				Keep this tab open while it builds. It works with your access in this session.
				{#if s.phase === 'connected' && !s.connections.length}
					Add theprototype in your AI app (the steps are in Settings ▸ AI) to talk to it.
				{/if}
				<button type="button" class="cc-link" onclick={openConnectedApps}>Connected apps</button>
			</p>
			{#if s.phase === 'connected' && $gamesTip}
				<p class="cc-hint cc-new" id="connect-claude-tip" role="note">
					New in 1.60: ask {s.who || 'the AI app'} for hills with a forest and a lake, a campfire that crackles, a race HUD, a night sky with fog — or “check my game”.
				</p>
			{:else if s.phase === 'connected' && $shapesTip}
				<p class="cc-hint cc-new" id="connect-claude-tip" role="note">
					New: ask {s.who || 'the AI app'} for a curvy vase, a handrail or a star-shaped sign, a wood or glass look — or say “undo that”.
				</p>
			{/if}
		{/if}
	</section>
{/if}

<style>
	.cc {
		padding: 6px 10px;
		border-bottom: 1px solid var(--border);
	}
	/* 86-fix N1: the welcome's first choice */
	.cc-card {
		padding: 10px 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		background: var(--surface-2);
	}
	.cc-title {
		margin: 0;
		font-size: var(--fs-body);
		font-weight: 600;
		color: var(--text);
	}
	/* ai-window-wording: the title and its switch on one line; the switch's state is also a word (On / Off) */
	.cc-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		min-height: 32px;
	}
	.cc-name {
		font-size: var(--fs-desc);
		font-weight: 600;
		color: var(--text);
	}
	.cc-switch {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 32px;
		padding-left: 6px;
		cursor: pointer;
	}
	@media (pointer: coarse) {
		.cc-switch {
			min-height: 44px;
		}
	}
	.cc-sw-label {
		font-size: var(--fs-section);
		font-weight: 600;
		color: var(--text-muted);
	}
	.cc-on {
		color: var(--ink-good);
		font-weight: 600;
	}
	.cc-away {
		color: var(--warn-text);
		font-weight: 600;
	}
	.cc-note {
		margin: 4px 0 0;
		font-size: var(--fs-section);
		color: var(--text-muted);
	}
	.cc-more {
		min-height: 32px;
		margin-top: 2px;
		font-size: var(--fs-desc);
	}
	.cc-desc {
		margin: 2px 0 6px;
		font-size: var(--fs-desc);
		color: var(--text-muted);
	}
	.cc-steps {
		margin: 6px 0 0;
		padding-left: 18px;
		list-style: decimal;
		font-size: var(--fs-desc);
		color: var(--text-muted);
	}
	.cc-steps li + li {
		margin-top: 4px;
	}
	.cc-step-title {
		display: block;
		color: var(--text);
		font-weight: 600;
	}
	.cc-add {
		margin-top: 4px;
	}
	.cc-manual {
		margin: 4px 0;
	}
	.cc-address {
		display: flex;
		align-items: center;
		gap: 4px;
		min-width: 0;
		padding-left: 8px;
		border: 1px solid var(--border);
		border-radius: var(--radius-input);
		background: var(--surface-1);
	}
	.cc-url {
		flex: 1;
		min-width: 0;
		/* dock-fixes (device lab): break after a "/" (the <wbr>s), mid-word only when a segment alone is too wide */
		overflow-wrap: break-word;
		color: var(--text);
	}
	/* a thumb-sized copy button wherever people use a thumb, whatever the kit's own size is at this width */
	@media (pointer: coarse), (max-width: 900px) {
		.cc-address :global(#connect-claude-copy) {
			min-width: 44px;
			min-height: 44px;
		}
	}
	.sr-only {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.cc-row {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.cc-dot {
		flex-shrink: 0;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--text-faint);
	}
	/* shape as well as colour: connected is a filled dot, the others rings */
	.cc[data-tone='ok'] .cc-dot {
		background: var(--ink-good);
	}
	.cc[data-tone='warn'] .cc-dot {
		background: transparent;
		border: 2px solid var(--ink-warn);
	}
	.cc[data-tone='bad'] .cc-dot {
		background: transparent;
		border: 2px solid var(--ink-bad);
	}
	.cc-text {
		flex: 1;
		min-width: 0;
		font-size: var(--fs-desc);
		color: var(--text);
	}
	.cc-busy {
		color: var(--text-muted);
	}
	.cc-new {
		color: var(--accent-text);
	}
	.cc-hint {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px;
		margin: 4px 0 0 16px;
		font-size: var(--fs-section);
		color: var(--text-muted);
	}
	.cc-warn {
		color: var(--warn-text);
	}
	/* mac-connect-any-ai: the app pick under step 1's title; a thumb-sized half on a phone */
	.cc-step-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px var(--space-2);
	}
	.cc-app {
		min-height: 26px;
		padding: 2px 10px;
		font-size: var(--fs-desc);
	}
	@media (pointer: coarse) {
		.cc-app {
			min-height: 32px;
		}
	}
	.cc-app-way {
		min-width: 0;
	}
	.cc-link {
		padding: 0 2px;
		border: 0;
		border-radius: var(--radius-input);
		background: transparent;
		color: var(--accent-text);
		font: inherit;
		cursor: pointer;
	}
	.cc-link:hover {
		background: var(--surface-hover);
	}
	.cc-link:focus-visible {
		outline: 2px solid var(--focus-ring, var(--accent));
		outline-offset: 1px;
	}
</style>
