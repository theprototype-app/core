<script lang="ts">
	// team-demo-fixes (Team demo 3, step 8) — THE ACTIVITY TAB of the AI window: what each agent in this session is
	// doing, one row each, with Stop on the row and Stop all at the top. Stop reaches the agent's work whatever started
	// it (a request from this window, team files, its own plan): `{halt}` to the agent page, which refuses its edits
	// until it picks up its next message. Found in one step: the AI window's third tab, always there.
	import Button from '../ui/Button.svelte';
	import Icon from '../ui/Icon.svelte';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import { agentChatState, agentTargets, haltAgent, haltAllAgents, canHaltAgents, peerLabel, myPeerId } from '$lib/agentChat';
	import { runningRequest, samePeer, waitingOnOwner, toolsUnavailable } from '$lib/agentChatCore';
	import { toastStore, connectDrawerOpen, connectDrawerTab } from '../../stores/appStore';

	let { visible = false }: { visible?: boolean } = $props();

	/** one row per connected agent: what it says it is doing, else the request it is answering */
	const rows = $derived.by(() => {
		const me = myPeerId();
		return ($agentTargets as any[]).map((a) => {
			const st: any = Object.entries($agentChatState.agents).find(([k]) => samePeer(k, a.id))?.[1] ?? {};
			let request: any = null;
			for (const chat of Object.values($agentChatState.chats) as any[]) if (samePeer(chat.agent, a.id)) request = runningRequest(chat) ?? request;
			const stopped = st.stoppedBy && (!st.at || st.stoppedAt >= st.at || st.status !== 'working');
			const by = stopped ? (samePeer(st.stoppedBy, me ?? '') ? 'you' : peerLabel(st.stoppedBy)) : '';
			const doing = st.task || (request ? String(request.text ?? '').slice(0, 120) : '');
			const state = toolsUnavailable(st) ? 'Stalled: tools unavailable' : a.muted ? 'Muted' : stopped ? 'Stopped by ' + by : a.status === 'working' || request ? 'Working' : a.status === 'away' ? 'Away' : 'Listening';
			return { id: a.id, name: a.name, state, doing, busy: !stopped && (a.status === 'working' || !!request) };
		});
	});
	// agent-status-rows: what is held on the person (an open card, a question, a Stop), with a button that goes to it
	const waiting = $derived(waitingOnOwner($toastStore as any[], rows));
	let listEl: HTMLElement | null = $state(null);
	function jump(j: string) {
		if (j.startsWith('agent:')) {
			const row = listEl?.querySelector('[data-agent="' + CSS.escape(j.slice(6)) + '"]') as HTMLElement | null;
			row?.scrollIntoView({ block: 'nearest' });
			(row?.querySelector('button') as HTMLElement | null)?.focus();
			return;
		}
		const card = j ? (document.querySelector('[data-toast-id="' + CSS.escape(j) + '"]') as HTMLElement | null) : null;
		if (card) {
			card.scrollIntoView({ block: 'nearest' });
			(card.querySelector('button') as HTMLElement | null)?.focus();
		} else {
			// the card is past the stack's three: the drawer lists every toast
			connectDrawerTab.set('toasts');
			connectDrawerOpen.set(true);
		}
	}
	const anyBusy = $derived(rows.some((r) => r.busy));
	const may = $derived(rows.length > 0 && canHaltAgents());
</script>

<!-- activity-phone-stop: only the agent list scrolls, so Stop all stays in reach above it however far the list is
     scrolled (a phone shows this tab in a half-height sheet: with 5+ agents the old single scroller carried Stop all away) -->
<div id="chat-activity" class="flex min-h-0 flex-1 flex-col gap-2 p-2" role="tabpanel" aria-labelledby="chat-tab-activity" hidden={!visible}>
	<div class="flex shrink-0 items-center gap-2">
		<p class="flex-1 text-sm text-muted-foreground">{rows.length ? 'What each agent is doing' : 'No agents in this session.'}</p>
		<Button id="activity-stop-all" variant={anyBusy ? 'danger' : 'outline'} size="sm" icon="square" disabled={!may} onclick={() => haltAllAgents()}>Stop all</Button>
	</div>
	{#if waiting.length}
		<ul id="activity-waiting" class="flex shrink-0 flex-col gap-1" aria-label="Waiting for you">
			{#each waiting as w (w.key)}
				<li class="activity-waiting-row flex items-center gap-2 rounded-md border border-border px-2 py-1.5" data-waiting={w.key}>
					<Icon name="hand" size={16} aria-hidden="true" />
					<div class="min-w-0 flex-1">
						<div class="truncate text-sm font-medium">{w.who}</div>
						<div class="truncate text-xs text-muted-foreground"><span class="activity-state">Waiting for you</span>: {w.what}</div>
					</div>
					<Button data-jump={w.key} variant="outline" size="sm" aria-label={'Go to ' + w.who + "'s question"} onclick={() => jump(w.jump)}>Go to it</Button>
				</li>
			{/each}
		</ul>
	{/if}
	<ul class="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto" aria-label="Agents" bind:this={listEl} use:minimalScroll>
		{#each rows as r (r.id)}
			<li class="activity-row flex items-center gap-2 rounded-md border border-border px-2 py-1.5" data-agent={r.id} data-state={r.state}>
				<Icon name="activity" size={16} aria-hidden="true" />
				<div class="min-w-0 flex-1">
					<div class="truncate text-sm font-medium">{r.name}</div>
					<div class="truncate text-xs text-muted-foreground"><span class="activity-state">{r.state}</span>{r.doing ? ': ' + r.doing : ''}</div>
				</div>
				<Button data-stop={r.id} variant="outline" size="sm" disabled={!may} aria-label={'Stop ' + r.name} onclick={() => haltAgent(r.id)}>Stop</Button>
			</li>
		{/each}
	</ul>
</div>
