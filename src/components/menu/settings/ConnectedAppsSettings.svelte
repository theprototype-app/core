<script module>
	/** 86 B5: what the settings search matches beyond the row names */
	export const keywords = ['claude', 'connector', 'connected apps', 'mcp', 'revoke', 'oauth', 'voice', 'claude.ai', 'disconnect', 'chatgpt', 'ai apps', 'remove app'];
</script>

<script>
	// 89 I2: drawn by Settings ▸ AI ▸ "AI apps that work in your scene" now (Account keeps a link row, ConnectedAppsLink).
	// Each row says WHICH app: the Worker's trusted name (`app`, from the exact callback) or, for an unknown callback,
	// the client's own name marked as its own. A Worker before 89 sends no `app`: the rows read as they always did.
	// 86 B5 — Settings ▸ Account ▸ Connected apps (uir-account: its own page before, now the Account page's last groups): the apps this ACCOUNT allowed to use theprototype (claude.ai,
	// Claude Code…), each with its last use and Revoke, plus this tab's own link. Rendered only while the
	// cloud plugin installs a connector provider (a signed-in cloud build); the plugin talks to the
	// connector service, core draws the rows. Its own file so the settings index stays a one-line union.
	import { onMount } from 'svelte';
	import Section from '../../ui/Section.svelte';
	import SettingRow from '../../ui/SettingRow.svelte';
	import Button from '../../ui/Button.svelte';
	import { connectorProvider } from '$lib/cloudHooks';
	import Toggle from '../../ui/Toggle.svelte';
	import { connectorState, connectorLine, connectClaude, disconnectClaude, awayWords, onRest } from '$lib/connector/connectorStore';
	import { showConfirm } from '$lib/confirmDialog';
	import { showToast } from '../../../stores/appStore';

	/** @type {{id: string, client: string, app?: string, redirectHost?: string, scopes?: string[], created?: number, lastUsed?: number}[]} */
	let apps = $state([]);
	let loading = $state(true);
	let failed = $state('');
	/** the row whose Revoke is running */
	let busy = $state('');

	const s = $derived($connectorState);
	const live = $derived(s.phase === 'connected' || s.phase === 'reconnecting' || s.phase === 'pairing' || s.phase === 'connecting');
	const away = $derived(!!awayWords(s));

	async function load() {
		const p = /** @type {any} */ ($connectorProvider);
		if (!p?.connections) return;
		loading = true;
		failed = '';
		try {
			const r = await p.connections();
			apps = Array.isArray(r?.connections) ? r.connections.slice(0, 50) : [];
		} catch (e) {
			failed = e instanceof Error ? e.message : 'Could not load your connected apps.';
		} finally {
			loading = false;
		}
	}
	onMount(load);

	/** @param {number|undefined} at */
	function when(at) {
		if (!at) return 'never used';
		const d = new Date(at);
		return 'last used ' + d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	}

	/** @param {string[]|undefined} scopes */
	const access = (scopes) => ((scopes ?? []).includes('session:edit') ? 'can build' : 'can look');

	/** 89: the row's name — the trusted app name, else the client's own @param {{client: string, app?: string}} app */
	const nameOf = (app) => (typeof app.app === 'string' && app.app ? app.app : app.client);
	/** 89: a row whose app the Worker could not name (it sent `app: ''`) says the name is the app's own @param {{app?: string}} app */
	const unnamed = (app) => app.app === '';

	/** @param {{id: string, client: string, app?: string}} app */
	async function revoke(app) {
		const name = nameOf(app);
		const ok = await showConfirm({
			title: 'Revoke ' + name + '?',
			message:
				name +
				(app.app === undefined || app.app === 'Claude'
					? ' can no longer use theprototype for you. Adding the connector again in claude.ai asks you to sign in again.'
					: ' can no longer use theprototype for you. Adding theprototype again in ' + (app.app || 'that app') + ' asks you to sign in again.'),
			confirmLabel: 'Revoke',
			cancelLabel: 'Cancel'
		});
		if (!ok) return;
		busy = app.id;
		try {
			await /** @type {any} */ ($connectorProvider).revoke(app.id);
			showToast(name + ' was revoked.');
		} catch (e) {
			showToast('Could not revoke: ' + (e instanceof Error ? e.message : String(e)));
		} finally {
			busy = '';
			void load();
		}
	}

	async function revokeAll() {
		const ok = await showConfirm({
			title: 'Disconnect every app?',
			message: 'Every connected app loses access, and this tab stops answering them.',
			confirmLabel: 'Disconnect all',
			cancelLabel: 'Cancel'
		});
		if (!ok) return;
		busy = '*';
		try {
			await /** @type {any} */ ($connectorProvider).revokeAll();
			void disconnectClaude();
			showToast('Every connected app was disconnected.');
		} catch (e) {
			showToast('Could not disconnect: ' + (e instanceof Error ? e.message : String(e)));
		} finally {
			busy = '';
			void load();
		}
	}
</script>

{#if $connectorProvider}
	<div class="contents" data-keywords={keywords.join(' ')} id="connected-apps-settings">
		<Section variant="card" label="This tab" badge="This device">
			<!-- S2 (claude:9 read): the AI window's switch words. The switch is a Settings control: never in ui_tree (Settings
			     is refused whole, and connected-apps-* by id) -->
			<SettingRow id="row-connector-tab" label="AI building" keywords="connect ai claude chatgpt gemini cursor vs code connector tab voice ai apps switch on off">
				{#snippet desc()}
					<span id="connected-apps-status">
						{s.phase === 'connected'
							? 'On in this tab · ' + onRest(s)
							: live
								? connectorLine(s)
								: away
									? awayWords(s)
									: 'Let an AI app you already use build in this tab. Your account, no API key.'}
					</span>
				{/snippet}
				{#if away && !live}
					<Button id="connected-apps-use-tab" variant="secondary" size="sm" onclick={() => connectClaude(true)}>Use this tab</Button>
				{/if}
				<span class="ca-sw" aria-hidden="true">{live ? 'On' : 'Off'}</span>
				<Toggle id="connected-apps-switch" checked={live} label="AI building" describedby="connected-apps-status" title={live ? 'AI building: on' : 'AI building: off'} onchange={() => (live ? disconnectClaude() : connectClaude())} />
			</SettingRow>
		</Section>
		<Section variant="card" label="Connected apps" badge="Your account">
			{#if loading && !apps.length}
				<SettingRow id="row-connected-apps-loading" label="Loading…" />
			{:else if failed}
				<SettingRow id="row-connected-apps-failed" label="Connected apps" description={failed}>
					<Button variant="outline" size="sm" onclick={load}>Retry</Button>
				</SettingRow>
			{:else if !apps.length}
				<SettingRow
					id="row-connected-apps-none"
					label="No connected apps"
					description="Add theprototype in Claude, ChatGPT or another AI app, approve it, and it appears here."
				/>
			{:else}
				{#each apps as app (app.id)}
					<SettingRow id={'row-connected-app-' + app.id} label={nameOf(app)} data-app={app.id} data-app-name={app.app ?? ''} keywords="revoke connector">
						{#snippet desc()}
							{unnamed(app) ? 'name chosen by the app · ' : ''}{access(app.scopes)} · {app.redirectHost ? app.redirectHost + ' · ' : ''}{when(app.lastUsed)}
						{/snippet}
						<Button variant="warn-text" size="sm" disabled={!!busy} aria-label={'Revoke ' + nameOf(app)} onclick={() => revoke(app)}>Revoke</Button>
					</SettingRow>
				{/each}
				<SettingRow id="row-connected-apps-all" label="Disconnect everything" description="Every app above loses access and this tab’s link ends.">
					<Button id="connected-apps-revoke-all" variant="warn-text" size="sm" disabled={!!busy} onclick={revokeAll}>Disconnect all</Button>
				</SettingRow>
			{/if}
		</Section>
	</div>
{/if}

<style>
	.ca-sw {
		font-size: var(--fs-section);
		font-weight: 600;
		color: var(--text-muted);
	}
</style>
