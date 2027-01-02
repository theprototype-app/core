<script>
	import { editorFilesNote } from '$lib/sceneRefTrust';
	// 55 A4 — THE INVITE SHEET (Connect ▸ Invite; 78 PL36 folded the robot "Request AI" into it). ONE
	// mechanism, two tabs: *Person* (first, the default) and *AI agent* mint the same signed, host-verified invite (inviteCore/inviteStore). The
	// host picks the role (View preselected for people, Edit for agents — hidden in the OSS
	// build, where every peer edits), the expiry and how many may use it; then copies the
	// link, the ready MCP command (agents) or one sentence for any chat. Once used, the sheet
	// says "used by <name> (<id>)", live from the record. No typed join code (owner's call).
	import { get } from 'svelte/store';
	import { tick } from 'svelte';
	import ModalDialog from '../ui/ModalDialog.svelte';
	import Tabs from '../ui/Tabs.svelte';
	import Segmented from '../ui/Segmented.svelte';
	import Button from '../ui/Button.svelte';
	import Icon from '../ui/Icon.svelte';
	// 78 PL37: the join link as a QR code, drawn here (no network)
	import QrCode from '../ui/QrCode.svelte';
	import { peers, showToast } from '../../stores/appStore';
	import { rolesInfo } from '$lib/cloudHooks';
	import { peerServerStatus, inviteServerParam } from '$lib/peerServer';
	import { invites, inviteSheet, createInvite, revokeInvite, listInvites, handover, tokenOf, takeJobsInvites, setTakeJobs, takeJobsOffered, TAKE_JOBS_WORDS } from '$lib/inviteStore';
	import Toggle from '../ui/Toggle.svelte';
	// 94 SP4: a person invite also comes as a PLAY link (the play-only entry joins the session)
	import { playInviteLink } from '$lib/inviteCore';
	import { playUrl } from '$lib/playOrigin.js';
	import { connectorAvailable } from '$lib/connector/connectorStore';
	import { openSettingsAt } from '$lib/settings/openSettingsAt.js';

	/** 89 I2 (find-it): an AI app in its own window (ChatGPT, claude.ai) needs no invite — it connects in Settings ▸ AI */
	function openAiApps() {
		inviteSheet.set(null);
		openSettingsAt('ai', 'ai-card-in-scene');
	}

	/** @type {'agent'|'person'} */
	let tab = $state(get(inviteSheet) === 'agent' ? 'agent' : 'person');
	let open = $state(true);
	$effect(() => {
		if (!open) inviteSheet.set(null);
	});

	let now = $state(Date.now());
	$effect(() => {
		const t = setInterval(() => (now = Date.now()), 15000);
		return () => clearInterval(t);
	});

	// the settings per tab — the defaults the owner chose (View for people, Edit for agents)
	let role = $state(/** @type {'view'|'edit'} */ (get(inviteSheet) === 'agent' ? 'edit' : 'view'));
	let expiry = $state('30m');
	let uses = $state('1');
	/** 71 AS4: why the last Create was refused ('' = it was not) */
	let refused = $state('');
	/** the invite minted in this sheet, per tab @type {Record<string, string>} */
	let minted = $state({});

	const rolesOn = $derived(!!$rolesInfo);
	const myId = $derived(String($peers?.peer?.id || ''));

	/** @param {string} next */
	function switchTab(next) {
		tab = next === 'person' ? 'person' : 'agent';
		role = tab === 'agent' ? 'edit' : 'view';
	}

	const current = $derived(minted[tab] ? listInvites($invites, now).find((r) => r.id === minted[tab]) ?? null : null);
	const strings = $derived.by(() => {
		if (!current) return null;
		const token = tokenOf(current.id);
		return token ? handover(myId, token, current.kind, inviteServerParam($peerServerStatus)) : null;
	});
	/** 94 SP4: the same invite, opening the player instead of the editor (people only) */
	const playLink = $derived.by(() => {
		if (!current || current.kind !== 'person') return '';
		const token = tokenOf(current.id);
		return token ? playInviteLink(playUrl('/play'), myId, token, inviteServerParam($peerServerStatus)) : '';
	});

	function create() {
		if (!myId || !$peers?.peer?.open) {
			showToast('Not connected to the signaling server yet. Try again in a moment.');
			return;
		}
		const { record, refused: no } = createInvite({
			hostId: myId,
			kind: tab,
			// the OSS build has no roles: an invite simply admits (everyone edits)
			role: rolesOn ? role : tab === 'agent' ? 'edit' : 'view',
			expiry,
			maxUses: Number(uses),
			srvTail: inviteServerParam($peerServerStatus)
		});
		// 71 AS4: past 20 live links or 10 made in 10 minutes nothing is minted, and the sheet says why
		refused = no ? no.message : '';
		if (no || !record) return;
		minted = { ...minted, [tab]: record.id };
		// the Create button is gone now: hand the keyboard to Copy, so Escape and Tab stay in the sheet
		tick().then(() => /** @type {HTMLElement | null} */ (document.querySelector('#invite-copy-link'))?.focus());
	}

	/** @param {string} text @param {string} what */
	async function copyText(text, what) {
		try {
			await navigator.clipboard.writeText(text);
			showToast(what + ' copied.');
		} catch {
			showToast('Could not reach the clipboard. Select the text and copy it.');
		}
	}

	/** @param {number} ms */
	function left(ms) {
		if (ms <= 0) return 'expired';
		const m = Math.round(ms / 60000);
		return m >= 90 ? 'expires in ' + Math.round(m / 60) + ' h' : 'expires in ' + Math.max(1, m) + ' min';
	}
	const stateText = $derived.by(() => {
		if (!current) return '';
		const n = current.maxUses;
		const head = n === 1 ? 'Single use' : 'Up to ' + n + ' people';
		const tail =
			current.state === 'revoked' ? 'revoked'
			: current.state === 'expired' ? 'expired'
			: current.state === 'used' ? 'all uses taken'
			: left(current.expiresAt - now);
		return head + ' · ' + tail + (rolesOn ? ' · ' + (current.role === 'edit' ? 'Edit' : 'View') : '');
	});
</script>

<ModalDialog
	title="Invite to this session"
	bind:open
	modal={false}
	outsideclose
	width="sm"
	desktopWidth="440px"
	onkeydown={(/** @type {KeyboardEvent} */ e) => {
		if (e.key === 'Escape') open = false;
	}}
>
	{#snippet bar()}
		<Tabs
			tabs={[
				{ id: 'person', label: 'Person', icon: 'user-plus' },
				{ id: 'agent', label: 'AI agent', icon: 'bot' }
			]}
			value={tab}
			idPrefix="invite"
			label="Who the invite is for"
			onchange={switchTab}
		/>
	{/snippet}
	<div id="invite-sheet" class="inv" data-tab={tab}>
		<p class="inv-lead">
			{#if tab === 'agent'}
				A link an AI agent (Claude Code, Claude Desktop) uses to join, with no approval card. It joins as an AI, with no character.
			{:else}
				A link a friend opens to join straight away, with no approval card.
			{/if}
		</p>
		{#if tab === 'agent' && $connectorAvailable}
			<p class="inv-ai-apps" id="invite-ai-apps">
				ChatGPT, claude.ai or another AI app in its own window? It needs no invite:
				<button type="button" class="inv-ai-apps-link" onclick={openAiApps}>connect it in Settings ▸ AI</button>
			</p>
		{/if}

		{#if !current}
			{#if rolesOn}
				<div class="inv-row">
					<span class="inv-label" id="invite-role-label">Role</span>
					<Segmented
						id="invite-role"
						labelledby="invite-role-label"
						options={[
							{ value: 'view', label: 'View' },
							{ value: 'edit', label: 'Edit' }
						]}
						bind:value={role}
					/>
				</div>
				{#if role === 'edit'}<p class="inv-note" id="invite-editor-note">{$editorFilesNote}</p>{/if}
			{/if}
			<div class="inv-row">
				<span class="inv-label" id="invite-expiry-label">Expires</span>
				<Segmented
					id="invite-expiry"
					labelledby="invite-expiry-label"
					options={[
						{ value: '10m', label: '10 min' },
						{ value: '30m', label: '30 min' },
						{ value: '24h', label: '24 h' }
					]}
					bind:value={expiry}
				/>
			</div>
			<div class="inv-row">
				<span class="inv-label" id="invite-uses-label">Can be used by</span>
				<Segmented
					id="invite-uses"
					labelledby="invite-uses-label"
					options={[
						{ value: '1', label: '1' },
						{ value: '5', label: '5' },
						{ value: '10', label: '10' },
						{ value: '25', label: '25' }
					]}
					bind:value={uses}
				/>
			</div>
			<div class="inv-actions">
				<Button variant="primary" id="invite-create" icon="link" onclick={create}>Create invite link</Button>
			</div>
			{#if refused}<p id="invite-refused" class="invite-refused" role="alert">{refused}</p>{/if}
		{:else}
			<p id="invite-state" class="inv-state" data-state={current.state}>{stateText}</p>
			{#if tab === 'agent' && takeJobsOffered(current.id)}
				<!-- plan 90 A6: the host's own pre-answer to the agents question, this tab's memory only; a person's press, never an AI's -->
				<div class="inv-row inv-take-jobs" data-tree-skip>
					<span class="inv-label" id="invite-take-jobs-label">{TAKE_JOBS_WORDS.label}</span>
					<Toggle id="invite-take-jobs" labelledby="invite-take-jobs-label" describedby="invite-take-jobs-help" checked={$takeJobsInvites.has(current.id)} onchange={(/** @type {boolean} */ on) => setTakeJobs(current.id, on)} />
				</div>
				<p id="invite-take-jobs-help" class="inv-take-jobs-help" data-tree-skip>{TAKE_JOBS_WORDS.help}</p>
			{/if}
			{#if strings && current.state === 'active'}
				<div class="inv-field">
					<span class="inv-label">Link</span>
					<div class="inv-copy">
						<input id="invite-link" class="ui-input inv-text" readonly value={strings.link} aria-label="Invite link" />
						<Button variant="secondary" size="sm" id="invite-copy-link" icon="copy" onclick={() => copyText(strings.link, 'Invite link')}>Copy</Button>
					</div>
				</div>
				{#if tab === 'person'}
					<!-- 78 PL37: a phone joins by pointing its camera at the screen -->
					<div class="inv-qr" id="invite-qr-wrap">
						<QrCode id="invite-qr" text={strings.link} size={176} label="QR code of the invite link" />
						<p class="inv-qr-note"><Icon name="qr-code" size={16} aria-hidden="true" /><span>Scan with a phone camera to join. Made on this device, nothing is sent anywhere.</span></p>
					</div>
				{/if}
				{#if playLink}
					<div class="inv-field">
						<span class="inv-label" id="invite-play-label">Play link: opens straight into the game, no editor</span>
						<div class="inv-copy">
							<input id="invite-play-link" class="ui-input inv-text" readonly value={playLink} aria-labelledby="invite-play-label" />
							<Button variant="secondary" size="sm" id="invite-copy-play-link" icon="play" onclick={() => copyText(playLink, 'Play link')}>Copy</Button>
						</div>
					</div>
				{/if}
				{#if tab === 'agent'}
					<div class="inv-field">
						<span class="inv-label">MCP command</span>
						<div class="inv-copy">
							<input id="invite-mcp" class="ui-input inv-text" readonly value={strings.mcp} aria-label="MCP command" />
							<Button variant="secondary" size="sm" id="invite-copy-mcp" icon="terminal" onclick={() => copyText(strings.mcp, 'MCP command')}>Copy</Button>
						</div>
					</div>
				{/if}
				<div class="inv-field">
					<span class="inv-label">For a chat</span>
					<div class="inv-copy">
						<input id="invite-chat" class="ui-input inv-text" readonly value={strings.sentence} aria-label="Chat sentence" />
						<Button variant="secondary" size="sm" id="invite-copy-chat" icon="message-square" onclick={() => copyText(strings.sentence, 'Sentence')}>Copy</Button>
					</div>
				</div>
			{/if}
			{#if current.usedBy.length}
				<ul id="invite-used-by" class="inv-used">
					{#each current.usedBy as who (who)}
						<li>Used by {who}</li>
					{/each}
				</ul>
			{/if}
			<div class="inv-actions">
				<Button variant="ghost" id="invite-new" onclick={() => (minted = { ...minted, [tab]: '' })}>New invite</Button>
				{#if current.state === 'active' || current.state === 'used'}
					<Button variant="warn-text" id="invite-revoke" onclick={() => revokeInvite(current.id)}>Revoke</Button>
				{/if}
			</div>
		{/if}
		<p class="inv-note">
			<Icon name="info" size={16} aria-hidden="true" />
			<span>The link holds a one-off key in the part after <code>#</code>, which browsers never send to a server. Anyone you forward it to can use it. Revoke it in Users.</span>
		</p>
	</div>
</ModalDialog>

<style>
	.invite-refused {
		margin: 6px 0 0;
		font-size: var(--fs-desc);
		color: var(--warn-text);
	}
	.inv {
		display: flex;
		flex-direction: column;
		gap: 12px;
		font-size: var(--fs-body);
	}
	.inv-lead,
	.inv-note {
		color: var(--text-muted);
		margin: 0;
	}
	.inv-note {
		display: flex;
		gap: 6px;
		align-items: flex-start;
		font-size: var(--fs-desc);
	}
	.inv-take-jobs-help {
		margin: -4px 0 0;
		font-size: 12px;
		opacity: 0.75;
	}
	.inv-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		flex-wrap: wrap;
	}
	.inv-label {
		color: var(--text-muted);
		font-size: var(--fs-desc);
	}
	.inv-field {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.inv-copy {
		display: flex;
		gap: 6px;
		align-items: center;
	}
	.inv-text {
		flex: 1;
		min-width: 0;
		font-family: var(--font-ui-mono);
		font-size: var(--fs-desc);
	}
	.inv-actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
	.inv-state {
		margin: 0;
		font-weight: 600;
	}
	.inv-state[data-state='revoked'],
	.inv-state[data-state='expired'] {
		color: var(--ink-warn);
	}
	.inv-qr {
		display: flex;
		align-items: center;
		gap: 12px;
	}
	.inv-qr-note {
		display: flex;
		gap: 6px;
		align-items: flex-start;
		margin: 0;
		color: var(--text-muted);
		font-size: var(--fs-desc);
	}
	@media (max-width: 420px) {
		.inv-qr {
			flex-direction: column;
			align-items: flex-start;
		}
	}
	.inv-used {
		margin: 0;
		padding-left: 18px;
		color: var(--text-muted);
	}
	.inv-ai-apps {
		margin: 0;
		font-size: var(--fs-desc);
		color: var(--text-muted);
	}
	.inv-ai-apps-link {
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		color: var(--accent-text);
		text-decoration: underline;
		cursor: pointer;
	}
</style>
