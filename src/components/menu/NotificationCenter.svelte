<script>
	import Icon from '../ui/Icon.svelte';
	import { pressAllowed, armWait, armSettled } from '$lib/askArm.js';
	import WindowChrome from '../ui/WindowChrome.svelte';
	import EmptyState from '../ui/EmptyState.svelte';
	// E1 (roadmap #13): notification center. A bell with an unread badge; the panel
	// is the SCROLLABLE history of everything that flashed as a toast, so a message
	// missed (or dismissed while a modal was open) is still recoverable. Placed in the
	// top-right chrome next to the peers/profile cluster (Users.svelte), mirroring the
	// peers popover pattern (absolute dropdown, click-catcher backdrop).
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import { notifications, notificationsUnread, notificationCenterOpen, notificationActions } from '../../stores/appStore.js';

	function toggle() {
		const willOpen = !$notificationCenterOpen;
		notificationCenterOpen.set(willOpen);
		if (willOpen) notificationsUnread.set(0); // opening clears the badge
	}

	function clearAll() {
		notifications.set([]);
		notificationsUnread.set(0);
		notificationActions.set({});
	}

	/** F-5: the newest entry of a group that still offers buttons @param {any[]} items */
	function liveActionsOf(items) {
		for (let i = items.length - 1; i >= 0; i--) {
			const acts = $notificationActions[items[i].id];
			if (acts?.length) return acts;
		}
		return null;
	}

	/** build_with_code: the program a question is about @param {any[] | null | undefined} acts @returns {string | undefined} */
	const programOf = (acts) => acts?.find((a) => a.program)?.program;

	// NOTES-38 #13 (user): a message that repeats ("Cannot reach the peer server. Retrying…"
	// eleven times) is ONE entry — ×N and its latest time — expandable to each time. A view
	// over the same history: the store, the badge and Clear all are untouched. Newest first.
	const groups = $derived.by(() => {
		/** @type {Map<string, {key: string, text: string, source?: string, sub?: string, items: any[]}>} */
		const byText = new Map();
		for (const n of $notifications) {
			// mac-play-notices-3: a module's / plugin's / scene script's line groups under its source, never with the app's
			const k = (n.source ? n.source + '\n' + n.text : n.text) + (n.sub ? '\n' + n.sub : '') + (programOf($notificationActions[n.id]) ? '\n' + n.id : ''); // two programs are two questions
			const g = byText.get(k);
			if (g) g.items.push(n);
			else byText.set(k, { key: k, text: n.text, source: n.source, sub: n.sub, items: [n] });
		}
		return [...byText.values()]
			.map((g) => ({ ...g, latest: g.items[g.items.length - 1] }))
			.sort((a, b) => b.latest.ts - a.latest.ts || b.latest.id - a.latest.id);
	});
	/** expanded groups, by key (the text; a source's line: source + text) @type {Record<string, boolean>} */
	let open = $state({});

	/** @param {number} ts */
	function ago(ts) {
		const s = Math.floor((Date.now() - ts) / 1000);
		if (s < 60) return 'just now';
		const m = Math.floor(s / 60);
		if (m < 60) return m + 'm ago';
		const h = Math.floor(m / 60);
		if (h < 24) return h + 'h ago';
		return Math.floor(h / 24) + 'd ago';
	}
</script>

<div class="relative">
	<button
		id="notif-bell"
		class="hud-cell"
		class:on={$notificationCenterOpen}
		title="Notifications"
		aria-label="Notifications"
		onclick={toggle}
	>
		<Icon name="bell" size={20} aria-hidden="true" />
		{#if $notificationsUnread > 0}
			<!-- 38 R8: an unread count is information, not an alarm — the accent, not red -->
			<span class="hud-count">
				{$notificationsUnread > 9 ? '9+' : $notificationsUnread}
			</span>
		{/if}
	</button>

	{#if $notificationCenterOpen}
		<div class="notif-backdrop fixed inset-0" style="z-index: 1;" role="presentation" onclick={() => notificationCenterOpen.set(false)}></div>
		<!-- 38 R6: the notification centre is a tool window (ui/WindowChrome) -->
		<div id="notif-panel" data-key-scope="panel" class="notif-pop absolute right-0 top-10" style="z-index: 3;">
			<WindowChrome
				size="tool"
				title="Notifications"
				count={$notifications.length || undefined}
				elevated
				padded={false}
				onclose={() => notificationCenterOpen.set(false)}
			>
				{#snippet actions()}
					{#if $notifications.length}
						<button class="wc-act-text" onclick={clearAll}>Clear all</button>
					{/if}
				{/snippet}
				{#if !$notifications.length}
					<EmptyState icon="bell" title="You are all caught up" description="Connection messages, joins and saves appear here." />
				{:else}
					<ul class="notif-list">
						{#each groups as g (g.key)}
							<li class="notif-row" data-count={g.items.length} data-source={g.source ? 'api' : undefined}>
								<span class="notif-icon" aria-hidden="true"><Icon name="info" size={16} /></span>
								<span class="min-w-0">
									{#if g.source}<span class="notif-src">{g.source}</span>{/if}
									<span class="notif-text">{g.text}</span>
									{#if g.sub}<span class="notif-sub">{g.sub}</span>{/if}
									<span class="notif-time">{ago(g.latest.ts)}</span>
									{#if liveActionsOf(g.items)}
										{#if programOf(liveActionsOf(g.items))}<details class="ask-program" data-tree-skip ontoggle={(e) => e.isTrusted && armSettled(e.currentTarget.parentElement)}><summary>Show the program</summary><pre class="ask-program-code" dir="ltr" use:minimalScroll>{programOf(liveActionsOf(g.items))}</pre></details>{/if}
										<span class="notif-actions">
											{#each liveActionsOf(g.items) ?? [] as a (a.label)}
												<button class="notif-act" class:notif-act--plain={!!g.source} use:armWait={a} onclick={(e) => pressAllowed(a, e) && a.action()}>{a.label}</button>
											{/each}
										</span>
									{/if}
									{#if g.items.length > 1 && open[g.key]}
										<ul class="notif-times">
											{#each [...g.items].reverse() as n (n.id)}
												<li>{ago(n.ts)} · {new Date(n.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</li>
											{/each}
										</ul>
									{/if}
								</span>
								{#if g.items.length > 1}
									<button
										class="notif-count"
										aria-expanded={!!open[g.key]}
										title={open[g.key] ? 'Hide the individual times' : 'Show each time'}
										onclick={() => (open = { ...open, [g.key]: !open[g.key] })}
									>×{g.items.length}</button>
								{:else}
									<span></span>
								{/if}
							</li>
						{/each}
					</ul>
				{/if}
			</WindowChrome>
		</div>
	{/if}
</div>

<style>
	.notif-pop {
		width: min(360px, calc(100vw - 24px));
	}
	.notif-pop :global(.wc-body) {
		max-height: 60vh;
	}
	.notif-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 4px;
	}
	.notif-act {
		font-size: var(--fs-badge);
		padding: 2px 8px;
		border-radius: 6px;
		border: 1px solid var(--border);
		background: transparent;
		color: var(--accent);
		cursor: pointer;
	}
	.notif-act:hover {
		background: var(--surface-hover);
	}
	.notif-act--plain {
		color: var(--text-2);
	}
	.notif-sub {
		display: block;
		font-size: var(--fs-badge);
		color: var(--text-muted);
		font-family: var(--font-ui-mono);
	}
	.notif-src {
		display: block;
		font-size: var(--fs-badge);
		color: var(--text-muted);
		overflow-wrap: anywhere;
	}
	.notif-list {
		margin: 0;
		padding: 4px 0;
		list-style: none;
	}
	.notif-row {
		display: grid;
		grid-template-columns: 16px minmax(0, 1fr) auto;
		gap: 10px;
		padding: 10px 14px;
		font-size: var(--fs-desc);
	}
	.notif-row + .notif-row {
		border-top: 1px solid var(--border);
	}
	.notif-icon {
		display: inline-flex;
		margin-top: 1px;
		color: var(--text-faint);
	}
	.notif-text {
		display: block;
		color: var(--text);
	}
	.notif-time {
		display: block;
		margin-top: 2px;
		font-size: var(--fs-badge);
		color: var(--text-faint);
	}
	.notif-count {
		align-self: start;
		height: 20px;
		padding: 0 7px;
		border: 1px solid var(--border);
		border-radius: var(--radius-pill);
		background: var(--surface-inset);
		color: var(--text-muted);
		font-family: var(--font-ui-mono);
		font-size: var(--fs-badge);
		cursor: pointer;
	}
	.notif-count:hover,
	.notif-count[aria-expanded='true'] {
		border-color: var(--border-strong);
		color: var(--text);
	}
	.notif-times {
		margin: 6px 0 0;
		padding: 0 0 0 8px;
		border-left: 1px solid var(--border);
		list-style: none;
		font-family: var(--font-ui-mono);
		font-size: var(--fs-badge);
		color: var(--text-faint);
	}
</style>
