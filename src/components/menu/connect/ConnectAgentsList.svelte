<script lang="ts">
	// 1.93 O2 (owner, 5 Dec): the Connect bar's ONE agent icon opens ONE list — the AI connected through THIS tab's
	// AI assistant window (when it is) and every connected agent: its name, its status, and the Stop / Mute the peer
	// menu already offers (same rules: agentChat's canStop / canMuteAgents). Nothing here asks for or grants anything:
	// the connector's switch and its Disconnect stay in the AI assistant, which the first row opens.
	import Icon from '../../ui/Icon.svelte';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import PeerAvatar from '../../ui/PeerAvatar.svelte';
	import { sessionPeople } from '$lib/sessionPeople';
	import { connectorState, connectorLine } from '$lib/connector/connectorStore';
	import { agentChatState, agentStatusOf, agentRunsOf, stopAgent, muteAgent, canMuteAgents, canStop } from '$lib/agentChat';
	import { toolsUnavailable } from '$lib/agentChatCore';
	import { aiAssistantHidden, peerListFocus, peersPanelOpen } from '../../../stores/appStore';

	let { anchor = null, onclose }: { anchor?: HTMLElement | null; onclose: () => void } = $props();

	const WIDTH = 320;
	let pos = $state<{ left: number; top: number | null; bottom: number | null; max: number }>({ left: 8, top: 56, bottom: null, max: 400 });
	let listEl: HTMLElement | null = $state(null);
	// 1.93 (folded phone): the icon can sit low on the screen, so the list opens on the side with room for it
	// (below first) and is never taller than that room: every row stays on screen
	function place() {
		const r = anchor?.getBoundingClientRect();
		if (!r) return;
		const w = Math.min(WIDTH, window.innerWidth - 16);
		const left = Math.round(Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)));
		const below = Math.floor(window.innerHeight - r.bottom - 14);
		const above = Math.floor(r.top - 14);
		const need = listEl ? listEl.scrollHeight : 0;
		pos =
			need <= below || below >= above
				? { left, top: Math.round(r.bottom + 6), bottom: null, max: below }
				: { left, top: null, bottom: Math.round(window.innerHeight - r.top + 6), max: above };
	}
	$effect(() => {
		void anchor;
		void listEl;
		place();
		window.addEventListener('resize', place);
		return () => window.removeEventListener('resize', place);
	});

	const claudeLine = $derived(connectorLine($connectorState));
	const who = $derived($connectorState.who || 'Claude');
	const STATUS: Record<string, string> = { listening: 'Listening', working: 'Working', away: 'Away' };
	function statusOf(id: string) {
		const st = agentStatusOf($agentChatState, id);
		if (toolsUnavailable(st)) return 'Stalled: tools unavailable';
		const word = st?.status ? STATUS[st.status] ?? st.status : 'Connected';
		return word + (st?.muted ? ' · muted' : '');
	}
	const stoppable = (id: string) => agentRunsOf($agentChatState, id).some((r: any) => canStop(r));
	const muted = (id: string) => !!agentStatusOf($agentChatState, id)?.muted;

	function openAssistant() {
		aiAssistantHidden.set('');
		onclose();
	}
	function showInPeople(id: string) {
		peerListFocus.set({ id, at: Date.now() });
		peersPanelOpen.set(true);
		onclose();
	}
</script>

<div
	id="connect-agents-list"
	use:minimalScroll
	class="cal tp-ui hud-glass"
	role="dialog"
	aria-label="AI connected to this session"
	style:left="{pos.left}px"
	style:top={pos.top === null ? null : pos.top + 'px'}
	style:bottom={pos.bottom === null ? null : pos.bottom + 'px'}
	style:max-height="{pos.max}px"
	bind:this={listEl}
>
	{#if claudeLine}
		<div class="cal-row" id="connect-agents-claude" data-phase={$connectorState.phase}>
			<span class="cal-av" class:warn={$connectorState.phase !== 'connected'} aria-hidden="true"><Icon name="bot" size={16} aria-hidden="true" /></span>
			<span class="cal-text">
				<span class="cal-name">{who} connected through the AI assistant window</span>
				<span class="cal-status">{$connectorState.phase === 'connected' ? 'This tab · keep it open' : claudeLine}</span>
			</span>
			<button type="button" class="cal-btn" id="connect-agents-assistant" title="Open the AI assistant (its Disconnect is there)" onclick={openAssistant}
				>AI assistant</button
			>
		</div>
	{/if}
	{#each $sessionPeople.agents as a (a.id)}
		<div class="cal-row" data-peer-id={a.id}>
			<button type="button" class="cal-who" title={'Show ' + a.name + ' in the people list'} onclick={() => showInPeople(a.id)}>
				<PeerAvatar id={a.id} row={a.row} size={24} agentLetter />
				<span class="cal-text">
					<span class="cal-name">{a.name}</span>
					<span class="cal-status">{statusOf(a.id)}</span>
				</span>
			</button>
			{#if stoppable(a.id)}
				<button type="button" class="cal-btn cal-stop" title="Stop what it is answering" onclick={() => stopAgent(a.id)}
					><Icon name="circle-x" size={16} aria-hidden="true" />Stop request</button
				>
			{/if}
			{#if canMuteAgents()}
				<button type="button" class="cal-btn cal-mute" aria-pressed={muted(a.id)} onclick={() => muteAgent(a.id, !muted(a.id))}
					><Icon name={muted(a.id) ? 'mic' : 'mic-off'} size={16} aria-hidden="true" />{muted(a.id) ? 'Unmute agent' : 'Mute agent'}</button
				>
			{/if}
		</div>
	{/each}
</div>

<style>
	.cal {
		position: fixed;
		/* above the top-right toolbar and the lifted Connect bar (1.93 B3) */
		z-index: calc(var(--z-popover) + 6);
		width: min(320px, calc(100vw - 16px));
		overflow-y: auto;
		box-sizing: border-box;
		padding: 6px;
		border: 1px solid var(--border);
		border-radius: var(--radius-window);
		color: var(--text);
		pointer-events: auto;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.cal-row {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 6px;
		padding: 4px;
	}
	.cal-who {
		display: flex;
		align-items: center;
		gap: 8px;
		flex: 1 1 140px;
		min-width: 0;
		padding: 0;
		border: 0;
		background: transparent;
		color: inherit;
		text-align: left;
		cursor: pointer;
	}
	.cal-av {
		display: inline-grid;
		place-items: center;
		flex: none;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		color: var(--ink-good);
		box-shadow: inset 0 0 0 2px var(--ink-good);
	}
	.cal-av.warn {
		color: var(--ink-warn);
		box-shadow: inset 0 0 0 2px var(--ink-warn);
	}
	.cal-text {
		display: flex;
		flex-direction: column;
		flex: 1 1 140px;
		min-width: 0;
	}
	.cal-name {
		font-size: var(--fs-desc);
		overflow-wrap: anywhere;
	}
	.cal-status {
		color: var(--text-2);
		font-size: var(--fs-badge);
	}
	.cal-btn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-height: 32px;
		padding: 0 8px;
		border: 1px solid var(--border);
		border-radius: var(--radius-pill);
		background: transparent;
		color: var(--text);
		font-size: var(--fs-badge);
		cursor: pointer;
	}
	.cal-btn:hover,
	.cal-who:hover {
		background: var(--surface-hover);
	}
	.cal-btn:focus-visible,
	.cal-who:focus-visible {
		outline: var(--focus-ring-width) solid var(--focus-ring);
		outline-offset: var(--focus-ring-offset);
	}
</style>
