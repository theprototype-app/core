<script module>
	import { registerSettingsKeywords } from '$lib/settingsSearch';
	const ROW_WORDS = {
		'session size': ['peers', 'people', 'cap', 'limit', 'bandwidth'],
		'signaling server': ['peerjs', 'network', 'server', 'self-hosted', 'public cloud', 'local dev'],
		'custom server': ['host', 'port', 'path', 'wss', 'turn', 'stun', 'relay', 'nat', 'firewall'],
		'apply changes': ['reconnect', 'reload', 'switch server'],
		'show where ai agents look': ['ai', 'agent', 'camera', 'marker', 'screenshot'],
		'let ai agents join as guests': ['ai', 'agent', 'claude', 'mcp', 'bot', 'guests', 'auto', 'admit', 'approval', 'invite']
	};
	for (const [row, words] of Object.entries(ROW_WORDS)) registerSettingsKeywords(row, words);
	registerSettingsKeywords('turn urls', ['relay', 'nat', 'firewall', 'network']);
	registerSettingsKeywords('locks', ['lock', 'held', 'editing', 'select', 'together', 'room']);
	registerSettingsKeywords('stun urls', ['nat', 'network']);
</script>

<script>
	// 37-settings (R21) — Settings ▸ Connection on the redesign kit (docs/settings-inventory.md §3.12):
	// the server choice as a segmented control, the Custom server's fields on their own SUB-PAGE
	// ("Connection › Custom server", one field per row — Port + path and the TURN credentials were
	// two inputs in one row). Same store / key (peerServerConfig, connect:softPeerCap).
	// 24-D2: Apply switches WITHOUT a reload (PeerConnection.switchServer keeps the session id).
	import { getContext } from 'svelte';
	import Section from '../../ui/Section.svelte';
	import SettingRow from '../../ui/SettingRow.svelte';
	import NavRow from '../../ui/NavRow.svelte';
	import Toggle from '../../ui/Toggle.svelte';
	import Segmented from '../../ui/Segmented.svelte';
	import Button from '../../ui/Button.svelte';
	import { NAV_CONTEXT } from '$lib/settingsNav';
	import { peers, showToast } from '../../../stores/appStore.js';
	import { softPeerCap, HARD_PEER_CAP, SOFT_PEER_CAP_DEFAULT, sessionHost } from '$lib/connectionState';
	// 80a K15: the room's lock mode, the host's to set (an admin's too under a roles plugin)
	import { lockMode, setLockMode, maySetLockMode } from '$lib/lockMode';
	// the room's "Files added to a scene:", the host's to set like the lock mode
	import { sceneFilesScope, setSceneFilesScope } from '$lib/sceneFilesScope';
	// this device's "My files in a scene:" (hosting people you do not know)
	import { sceneRefs, setSceneRefs } from '$lib/sceneRefTrust';
	import { rolesInfo } from '$lib/cloudHooks';
	import { nameOf } from '$lib/lockHeld';
	import { agentsAsGuests } from '$lib/inviteStore'; // 55 A4
	import { showAgentMarkers } from '$lib/agentLog'; // 55 A7
	import { peerRateLimits } from '$lib/peerRateGate'; // 71 TR7
	import { requireApproval, setRequireApproval } from '$lib/peerModeration'; // 71 AS3
	import { peerServerConfig, HAS_SELF_HOSTED, SELF_HOSTED_HOST, peerServerStatus } from '$lib/peerServer';

	const nav = /** @type {any} */ (getContext(NAV_CONTEXT));
	const sub = nav?.sub;
	const customPage = $derived($sub?.id === 'conn:custom');

	let applyingServer = $state(false);
	async function applyPeerServer() {
		const p = /** @type {any} */ ($peers);
		if (!p?.switchServer) {
			location.reload();
			return;
		}
		applyingServer = true;
		const ok = await p.switchServer(null);
		applyingServer = false;
		if (ok) showToast('Connected to ' + ($peerServerStatus?.label ?? 'the peer server') + '. Your session id is unchanged.');
	}
	/** @param {any} v */
	function setPeerMode(v) {
		peerServerConfig.update((c) => ({ ...c, mode: v }));
	}
	/** @param {string} k @param {any} v */
	function setPeerCustom(k, v) {
		peerServerConfig.update((c) => ({ ...c, custom: { ...c.custom, [k]: v } }));
	}
	/** @param {Event} e */
	const value = (e) => /** @type {HTMLInputElement} */ (e.currentTarget).value;

	const LOCK_MODE_OPTIONS = [
		{ value: 'select', label: 'While selected', title: 'Lock while selected (default)' },
		{ value: 'edit', label: 'Only while editing', title: 'Lock only while editing: free 3 seconds after the last change' }
	];
	const SCENE_FILES_OPTIONS = [
		{ value: 'session', label: 'Whole session', title: 'Everyone in the session can get them (default)' },
		{ value: 'scene', label: 'Only people in that scene', title: 'Only people standing in that scene get them' }
	];
	const SCENE_REFS_OPTIONS = [
		{ value: 'any', label: 'Any the scene uses', title: 'A file of yours goes to the session when the scene uses it, whoever added it (default)' },
		{ value: 'mine', label: 'Only ones I added or shared', title: 'For a file an Editor made the scene use, you are asked first' }
	];
	const canSetLocks = $derived.by(() => {
		void $sessionHost;
		void $rolesInfo;
		return maySetLockMode();
	});
	const MODES = [
		{ value: 'default', label: 'Default', title: HAS_SELF_HOSTED ? 'Self-hosted, with the public cloud as fallback' : 'The public PeerJS cloud' },
		{ value: 'public', label: 'Public', title: 'The public PeerJS cloud' },
		{ value: 'custom', label: 'Custom', title: 'Your own server (no fallback)' },
		{ value: 'local', label: 'Local dev', title: 'npm run peer on this machine (localhost:9001)' }
	];
	const modeNote = $derived(
		$peerServerConfig.mode === 'default'
			? HAS_SELF_HOSTED
				? 'Uses ' + SELF_HOSTED_HOST + ' and falls back to the public PeerJS cloud.'
				: 'The public PeerJS cloud.'
			: $peerServerConfig.mode === 'public'
				? 'The public PeerJS cloud.'
				: $peerServerConfig.mode === 'custom'
					? 'Your own server, no fallback.'
					: 'The npm run peer server on this machine.'
	);
</script>

<div class="settings-page-body" data-keywords="peer network server invite room session">
	{#if customPage}
		<Section variant="card" label="Server" badge="This device">
			<SettingRow id="row-peer-host" label="Host" description="Your PeerJS server, no https:// and no path." wide>
				<input class="settings-text" id="peer-custom-host" placeholder="peer.example.com" value={$peerServerConfig.custom.host} onchange={(e) => setPeerCustom('host', value(e))} />
			</SettingRow>
			<SettingRow id="row-peer-port" label="Port" description="443 behind Caddy / TLS.">
				<input class="settings-num" id="peer-custom-port" placeholder="443" value={$peerServerConfig.custom.port} onchange={(e) => setPeerCustom('port', value(e))} />
			</SettingRow>
			<SettingRow id="row-peer-path" label="Path" description="/peerjs behind Caddy / TLS.">
				<input class="settings-text" id="peer-custom-path" placeholder="/peerjs" value={$peerServerConfig.custom.path} onchange={(e) => setPeerCustom('path', value(e))} />
			</SettingRow>
			<SettingRow id="row-peer-secure" label="Secure (wss)" description="Use TLS. Leave on unless testing a plain-ws server.">
				<Toggle id="peer-custom-secure" label="Secure (wss)" checked={!!$peerServerConfig.custom.secure} onchange={(on) => setPeerCustom('secure', on)} />
			</SettingRow>
		</Section>
		<Section variant="card" label="Relays">
			<SettingRow id="row-peer-turn" label="TURN URLs" description="The NAT relay, comma-separated. Blank allows direct connections only." wide>
				<input class="settings-text" id="peer-custom-turn" placeholder="turn:host:3478?transport=udp,…" value={$peerServerConfig.custom.turnUrls} onchange={(e) => setPeerCustom('turnUrls', value(e))} />
			</SettingRow>
			<SettingRow id="row-peer-turn-user" label="TURN username" wide>
				<input class="settings-text" id="peer-custom-turn-user" placeholder="turn user" value={$peerServerConfig.custom.turnUsername} onchange={(e) => setPeerCustom('turnUsername', value(e))} />
			</SettingRow>
			<SettingRow id="row-peer-turn-credential" label="TURN credential" wide>
				<input class="settings-text" id="peer-custom-turn-credential" placeholder="turn credential" value={$peerServerConfig.custom.turnCredential} onchange={(e) => setPeerCustom('turnCredential', value(e))} />
			</SettingRow>
			<SettingRow id="row-peer-stun" label="STUN URLs" description="Optional, comma-separated." wide>
				<input class="settings-text" id="peer-custom-stun" placeholder="stun:host:3478" value={$peerServerConfig.custom.stunUrls} onchange={(e) => setPeerCustom('stunUrls', value(e))} />
			</SettingRow>
		</Section>
	{:else}
		<!-- 80a K15: how this room locks objects; the host decides, everyone follows (late joiners too) -->
		<Section variant="card" label="Editing together" badge="This room">
			<SettingRow
				id="row-lock-mode"
				label="Locks"
				description={canSetLocks
					? 'While selected: an object is yours from the moment you select it. Only while editing: it is yours while you change it, and free again 3 seconds after your last change.'
					: 'The host sets this' + ($sessionHost ? ' (' + nameOf($sessionHost) + ')' : '') + '. While selected: an object is held from selection. Only while editing: held while changing it, free 3 seconds after the last change.'}
				wide
			>
				<Segmented
					id="lock-mode"
					label="Locks"
					options={LOCK_MODE_OPTIONS}
					value={$lockMode.mode}
					disabled={!canSetLocks}
					onchange={(v) => {
						if (!setLockMode(v === 'edit' ? 'edit' : 'select')) showToast('Only the host can change how this room locks objects');
					}}
				/>
			</SettingRow>
			<SettingRow
				id="row-scene-files"
				label="Files added to a scene:"
				description={(canSetLocks ? '' : 'The host sets this' + ($sessionHost ? ' (' + nameOf($sessionHost) + ')' : '') + '. ') +
					'Textures, sounds and other files a scene uses. Whole session: anyone in the session can get them. Only people in that scene: people in other scenes do not get them. Files you share in the Explorer reach the whole session either way.'}
				keywords="share files scene room assets"
				wide
			>
				<Segmented
					id="scene-files"
					label="Files added to a scene:"
					options={SCENE_FILES_OPTIONS}
					value={$sceneFilesScope.scope}
					disabled={!canSetLocks}
					onchange={(v) => {
						if (!setSceneFilesScope(v === 'scene' ? 'scene' : 'session')) showToast('Only the host can change where scene files go');
					}}
				/>
			</SettingRow>
		</Section>
		<Section variant="card" label="Session" badge="This device">
			<SettingRow id="row-session-size" label="Session size" description={'How many people you expect. Past this an approval warns; the hard limit is ' + HARD_PEER_CAP + '.'}>
				<input
					id="soft-peer-cap"
					class="settings-num"
					type="number"
					min="2"
					max={HARD_PEER_CAP}
					aria-label="Session size"
					value={$softPeerCap}
					onchange={(e) => {
						const n = Number(e.currentTarget.value);
						softPeerCap.set(Number.isFinite(n) ? Math.min(HARD_PEER_CAP, Math.max(2, Math.round(n))) : SOFT_PEER_CAP_DEFAULT);
					}}
				/>
			</SettingRow>
			<!-- 71 TR7: per-peer limits, applied on this device -->
			<SettingRow id="row-peer-rate-limits" label="Limit floods from peers" description="Ignores edits and chat from someone sending far more than a person would. The session host is never limited." wide>
				<Segmented id="peer-rate-limits" label="Limit floods from peers" bind:value={$peerRateLimits} options={[{ value: 'off', label: 'Off' }, { value: 'normal', label: 'Normal' }, { value: 'strict', label: 'Strict' }]} />
			</SettingRow>
			<!-- 71 AS3: this session only — every automatic join (invite links too) becomes the approval card -->
			<SettingRow id="row-require-approval" label="Require approval to join" description="This session: nobody joins by themselves, not even with an invite link. Each person waits for your approval. Off again when you leave." keywords="block guest invite approve">
				<Toggle id="require-approval" label="Require approval to join" checked={$requireApproval} onchange={(on) => setRequireApproval(on, { quiet: true })} />
			</SettingRow>
			<SettingRow
				id="row-scene-refs"
				label="My files in a scene:"
				description="Which of your files people in the session get because the open scene uses them. Any the scene uses: an Editor can make the scene use any file of yours. Only ones I added or shared: files in the scene before guests joined and files you share are sent, and you are asked about any other. Use it when you host people you do not know."
				keywords="editor strangers class public private files reference host"
				wide
			>
				<Segmented id="scene-refs" label="My files in a scene:" options={SCENE_REFS_OPTIONS} value={$sceneRefs} onchange={(v) => setSceneRefs(v)} />
			</SettingRow>
			<!-- 55 A4: an AI agent's dial gets the approval card even where guests join automatically -->
			<SettingRow id="row-agents-as-guests" label="Let AI agents join as guests" description="Off: an AI agent asks first even when your room lets guests join automatically. An invite link always lets it in.">
				<Toggle id="agents-as-guests" label="Let AI agents join as guests" checked={$agentsAsGuests} onchange={(on) => agentsAsGuests.set(on)} />
			</SettingRow>
			<!-- 55 A7: an agent has no character; this is the one mark of it in the world -->
			<SettingRow id="row-agent-markers" label="Show where AI agents look" description="A small AI camera marker at the spot an agent's last screenshot was taken from.">
				<Toggle id="agent-markers" label="Show where AI agents look" checked={$showAgentMarkers} onchange={(on) => showAgentMarkers.set(on)} />
			</SettingRow>
		</Section>
		<Section variant="card" label="Signaling server" badge="This device">
			<SettingRow id="row-peer-mode" label="Signaling server" description={'Where peers find each other. ' + modeNote} wide>
				<Segmented id="peer-server-mode" label="Signaling server" options={MODES} value={$peerServerConfig.mode} onchange={(v) => setPeerMode(v)} />
			</SettingRow>
			{#if $peerServerConfig.mode === 'custom'}
				<NavRow id="peer-custom-open" label="Custom server" value={$peerServerConfig.custom.host || 'not set'} onclick={() => nav.openSub('conn:custom', 'Custom server', 'connection')} />
			{/if}
			<SettingRow id="row-peer-apply" label="Apply changes" description="Switches the server now and keeps your session id; an open session is left first.">
				<Button id="peer-server-reload" size="sm" variant="ghost" onclick={() => location.reload()}>Reload</Button>
				<Button id="peer-server-apply" size="sm" variant="outline" disabled={applyingServer} onclick={applyPeerServer}>{applyingServer ? 'Switching…' : 'Apply'}</Button>
			</SettingRow>
		</Section>
	{/if}
</div>

<style>
	.settings-page-body {
		display: contents;
	}
</style>
