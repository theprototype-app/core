<script lang="ts">
	// team-demo-fixes (Team demo 3, step 8) — THE ACTIVITY TAB of the AI window: what each agent in this session is
	// doing, one row each, with Stop on the row and Stop all at the top. Stop reaches the agent's work whatever started
	// it (a request from this window, team files, its own plan): `{halt}` to the agent page, which refuses its edits
	// until it picks up its next message. Found in one step: the AI window's third tab, always there.
	import { onDestroy } from 'svelte';
	import Button from '../../ui/Button.svelte';
	import Icon from '../../ui/Icon.svelte';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import { agentChatState, agentTargets, haltAgent, haltAllAgents, canHaltAgents, peerLabel, myPeerId, stopAgentRequest, canStop } from '$lib/agentChat';
	import { runningRequest, samePeer, waitingOnOwner, toolsUnavailable, agentTaskRows } from '$lib/agentChatCore';
	import { toastStore, connectDrawerOpen, connectDrawerTab } from '../../../stores/appStore';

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
			// one line per open request (task), each with its own Stop: the agent's other tasks go on
			const tasks = agentTaskRows($agentChatState, a.id).map((t) => ({ ...t, who: samePeer(t.from, me ?? '') ? 'you' : peerLabel(t.from), may: canStop(t) }));
			return { id: a.id, name: a.name, state, doing, tasks, busy: !stopped && (a.status === 'working' || !!request) };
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

	// settings-map-114 (lane trust-duration) — TRUST PER AGENT / PER INVITE, WITH A DURATION. The host's tab only: what
	// each agent may do without a question, for how long, with Revoke; and the Trust log under the list. The book and
	// the gate live in agent/confirmGate (its chunk is loaded when this tab is first shown with an agent in it). The
	// whole block is `data-tree-skip` and uses native selects (nothing portalled): no agent reads or presses it.
	let G: any = $state(null);
	let trustV = $state(0);
	let openFor = $state('');
	let pick = $state({ what: 'sky', duration: 'task', scope: 'agent' });
	let asked = false;
	let off = () => {};
	$effect(() => {
		if (!visible || asked || !rows.length) return;
		asked = true;
		import('$lib/agent/confirmGate')
			.then((m) => {
				G = m;
				off = m.trustVersion.subscribe((n: number) => (trustV = n));
			})
			.catch(() => (asked = false));
	});
	onDestroy(() => off());
	const trust = $derived.by(() => {
		void trustV;
		const out: Record<string, any> = {};
		if (G) for (const r of rows) out[r.id] = G.trustView(r.id);
		return out;
	});
	const trustLines = $derived.by(() => {
		void trustV;
		return G ? (G.trustLog() as { at: number; text: string }[]) : [];
	});
	const WHAT = [
		{ value: 'sky', name: 'Sky, fog and exposure' },
		{ value: 'light', name: 'Scene lights' },
		{ value: 'post', name: 'Post effects' },
		{ value: 'bake', name: 'Baking the lighting' },
		{ value: 'preset', name: 'Look presets' },
		{ value: 'all', name: 'Every look and shader change' }
	];
	const FOR = [
		{ value: 'task', name: 'This task' },
		{ value: 'hour', name: '1 hour' },
		{ value: 'session', name: 'This session' }
	];
	function allow(id: string) {
		const invite = pick.scope === 'invite';
		// an invite has no task: the shortest it takes is 1 hour
		const duration = invite && pick.duration === 'task' ? 'hour' : pick.duration;
		G?.trustGrant(id, pick.what === 'all' ? { level: 'all', duration, invite } : { level: 'kind', kind: pick.what, duration, invite });
		openFor = '';
	}
	const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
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
			{@const t = trust[r.id]}
			<li class="activity-row rounded-md border border-border px-2 py-1.5" data-agent={r.id} data-state={r.state}>
				<div class="flex items-center gap-2">
					<Icon name="activity" size={16} aria-hidden="true" />
					<div class="min-w-0 flex-1">
						<div class="truncate text-sm font-medium">{r.name}</div>
						<div class="truncate text-xs text-muted-foreground"><span class="activity-state">{r.state}</span>{r.doing ? ': ' + r.doing : ''}</div>
					</div>
					<Button data-stop={r.id} variant="outline" size="sm" disabled={!may} aria-label={'Stop ' + r.name} onclick={() => haltAgent(r.id)}>Stop</Button>
				</div>
				{#if r.tasks.length}
					<ul class="activity-tasks mt-1 flex flex-col gap-1 border-t border-border pt-1" aria-label={'Tasks of ' + r.name}>
						{#each r.tasks as t (t.chatId)}
							<li class="activity-task flex items-center gap-2 pl-6" data-task={t.id} data-task-state={t.state}>
								<div class="min-w-0 flex-1 truncate text-xs text-muted-foreground"><span class="activity-state">{t.state}</span>, from {t.who}: {t.text}</div>
								<Button data-stop-task={t.id} variant="ghost" size="sm" disabled={!t.may} aria-label={'Stop this task of ' + r.name + ': ' + t.text.slice(0, 40)} onclick={() => stopAgentRequest(t.chatId)}>Stop task</Button>
							</li>
						{/each}
					</ul>
				{/if}
				{#if t?.host}
					<div class="activity-trust mt-1 flex flex-col gap-1 border-t border-border pt-1" data-tree-skip data-trust={r.id}>
						<div class="flex items-center gap-2">
							<p class="trust-text min-w-0 flex-1 text-xs text-muted-foreground" data-standing={t.standing || t.invite.length > 0}>{t.text}</p>
							{#if t.standing || t.invite.length}
								<Button data-trust-revoke={r.id} variant="outline" size="sm" aria-label={'Revoke what ' + r.name + ' may do without asking'} onclick={() => G?.trustRevoke(r.id)}>Revoke</Button>
							{/if}
							{#if t.eligible}
								<Button data-trust-open={r.id} variant="ghost" size="sm" aria-expanded={openFor === r.id} onclick={() => (openFor = openFor === r.id ? '' : r.id)}>Allow…</Button>
							{/if}
						</div>
						{#if openFor === r.id}
							<div class="flex flex-wrap items-center gap-1 text-xs">
								<span>Without asking:</span>
								<select class="trust-select rounded-md border border-border bg-background px-1 py-0.5" data-trust-what aria-label="What it may change without asking" bind:value={pick.what}>
									{#each WHAT as o (o.value)}<option value={o.value}>{o.name}</option>{/each}
								</select>
								<span>for</span>
								<select class="trust-select rounded-md border border-border bg-background px-1 py-0.5" data-trust-for aria-label="For how long" bind:value={pick.duration}>
									{#each FOR as o (o.value)}<option value={o.value} disabled={pick.scope === 'invite' && o.value === 'task'}>{o.name}</option>{/each}
								</select>
								{#if t.inviteId}
									<select class="trust-select rounded-md border border-border bg-background px-1 py-0.5" data-trust-scope aria-label="Who this is for" bind:value={pick.scope}>
										<option value="agent">{r.name} only</option>
										<option value="invite">Every agent on its invite</option>
									</select>
								{/if}
								<Button data-trust-allow={r.id} variant="outline" size="sm" onclick={() => allow(r.id)}>Allow</Button>
							</div>
							<p class="text-xs text-muted-foreground">After that it asks again. Undo, plans, deleting many things, Chat and other people's reference images always ask.</p>
							{#if t.invite.length}
								<Button data-trust-revoke-invite={r.id} variant="outline" size="sm" onclick={() => G?.trustRevoke(r.id, { invite: true })}>Revoke for every agent on its invite</Button>
							{/if}
						{/if}
					</div>
				{/if}
			</li>
		{/each}
	</ul>
	{#if trustLines.length}
		<details class="activity-trust-log shrink-0 text-xs" data-tree-skip open>
			<summary class="cursor-pointer text-muted-foreground">Trust log</summary>
			<ul class="max-h-24 overflow-y-auto" aria-label="Trust log" use:minimalScroll>
				{#each trustLines as l, i (i + ':' + l.at)}
					<li class="trust-log-line"><span class="text-muted-foreground">{clock(l.at)}</span> {l.text}</li>
				{/each}
			</ul>
		</details>
	{/if}
</div>
