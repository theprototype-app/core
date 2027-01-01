<script>
	// mac-play-notices — THE ONE PLAY NOTICE SURFACE (WorldHeldNotice, generalised). Every toast lives inside
	// #editor-chrome, which Play — and an embed, a play link, the play entry — hides, so a line a PLAYER must read
	// (lib/play/playNotices: the call sites pass `{ play: '<icon>' }`) is drawn here instead, top centre under the
	// banner, ONE at a time with a small queue ("+N" says what waits). The rules are the toast's: a plain line 5 s,
	// one with buttons 15 s, a sticky (a state: the held world, a paused flow) until its source clears it; ✕ and a
	// button close it as they close the toast — and the toast too, so an answered question is not asked again in
	// the editor. Reachable by touch (the buttons take the pointer; the card body never does) and by keyboard (real
	// buttons in the tab order, plus a notice's own key: Resume = P, since shortcuts stand down in Play). It never
	// covers the HUD's own buttons or the join card: it drops below them. Not in a headset (DOM is invisible there:
	// the in-scene notice is a follow-up card). STATIC on purpose: a lazy chunk is two more build files and the
	// export is at its file ceiling, so this stays small (boot line rule, < 2 KB gz on the play entry).
	// mac-play-notices-2: an API notice (a module, the cloud plugin, a scene script) is drawn PLAIN under its source
	// line — no accent button, a status not an alert — so it never reads as one of the app's own questions.
	import { untrack } from 'svelte';
	import { pressAllowed, armWait } from '$lib/askArm.js';
	import Icon from '../ui/Icon.svelte';
	import { isLocked, isVRMode } from '../../stores/sceneStore';
	import { toastStore } from '../../stores/appStore';
	import { embedMode } from '$lib/playMode';
	import { worldHold, walkerState } from '$lib/charController';
	import { playNotices, playNoticeMs, playNoticeSource, queuePlayNotice, dropPlayNotice, dropTransientPlayNotices, dropBelow } from '$lib/play/playNotices.js';

	/** how long the player may be held at Play entry before the reason is said */
	const WORLD_NOTICE_MS = 700;
	const shown = $derived(!$isVRMode && ($isLocked === true || !!$embedMode));
	const head = $derived(shown ? $playNotices[0] : null);
	const waiting = $derived($playNotices.length - 1);
	const source = $derived(head ? playNoticeSource(head) : '');

	// a Play stint's transient lines are its own: entering or leaving Play drops them (the toasts said them). The
	// first run only records — a line queued during the play entry's boot, before this mounted, is for this stint.
	/** @type {boolean | null} */
	let was = null;
	$effect(() => {
		if (was !== null && shown !== was) dropTransientPlayNotices();
		was = shown;
	});

	// mac-play-stop-walls: the world the app stopped by itself holds the player — the card is up exactly as long
	$effect(() => {
		const hold = $worldHold;
		if (!hold) return dropPlayNotice('world-held');
		queuePlayNotice({
			key: 'world-held',
			icon: 'pause',
			sticky: true,
			noClose: true,
			text: `Physics stopped: ${hold.reason === 'error' ? 'a physics step failed' : 'the simulation was too slow for this device'}. You are held in place, so no wall lets you through.${$isVRMode ? ' Switch to Edit to move.' : ''}`,
			actions: [{ label: 'Resume', key: 'KeyP', keepOpen: true, action: () => import('$lib/physics').then((m) => m.toggleSimulation()) }]
		});
	});

	// Play entry holds the player still until the physics world has stepped (walker source 'wait'): say so, once it
	// has taken long enough to be noticed
	const worldLoading = $derived($isLocked === true && $walkerState.source === 'wait');
	$effect(() => {
		if (!worldLoading) return;
		const t = setTimeout(
			() => queuePlayNotice({ key: 'world-loading', icon: 'loader-circle', sticky: true, noClose: true, text: 'Loading physics. You can move in a moment.' }),
			WORLD_NOTICE_MS
		);
		return () => {
			clearTimeout(t);
			dropPlayNotice('world-loading');
		};
	});

	// the shown notice's own clock starts when it is on screen; a reworded id'd notice gets its full time again
	$effect(() => {
		const n = head;
		const ms = n && playNoticeMs(n);
		if (!ms) return;
		void n.text;
		const t = setTimeout(() => dropPlayNotice(n.key), ms);
		return () => clearTimeout(t);
	});

	/** close it here AND in the editor's stack (the row it mirrors) @param {any} n @param {any} [a] @param {any} [e] the press */
	function done(n, a, e) {
		// an armed question (askArm.js) takes only a real press or key, after its wait
		if (a && !pressAllowed(a, e)) return;
		if (a) a.action();
		else n.onDismiss?.();
		if (a?.keepOpen) return;
		dropPlayNotice(n.key);
		toastStore.update((list) => list.filter((t) => t !== n.row && !(t?.id && t.id === n.row?.id)));
	}

	/** @param {KeyboardEvent} e */
	function onKey(e) {
		const a = head?.actions.find((x) => x.key === e.code);
		const t = /** @type {any} */ (e.target);
		if (!a || e.repeat || e.ctrlKey || e.metaKey || e.altKey || t?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName)) return;
		e.preventDefault();
		done(head, a, e);
	}

	// NEVER OVER THE HUD'S OWN BUTTONS: re-measured while a notice is up (a HUD changes screens by itself)
	/** @type {HTMLElement | undefined} */
	let card = $state();
	let drop = $state(0);
	function place() {
		if (!card) return;
		const r = card.getBoundingClientRect();
		const base = r.top - drop;
		const rects = [...document.querySelectorAll('[data-hud-avoid],#play-join-card,#hud-layer :is(button,input,select,[role=button])')]
			.map((o) => o.getBoundingClientRect())
			.filter((b) => b.width && b.height);
		drop = Math.max(0, Math.min(Math.round(dropBelow({ left: r.left, right: r.right, height: r.height }, rects, base) - base), innerHeight * 0.6));
	}
	$effect(() => {
		if (!head || !card) return;
		void head.text;
		untrack(place); // it reads and writes `drop`
		const t = setInterval(place, 500);
		return () => clearInterval(t);
	});
</script>

<svelte:window onkeydown={onKey} onresize={place} />

{#if head}
	<!-- data-play-chrome: a top-anchored game HUD moves below the card (hudSafeArea), as it does for the banner -->
	<div
		id="play-notice"
		bind:this={card}
		data-play-chrome
		data-notice={head.key}
		data-source={head.source?.kind}
		class="tp-ui hud-glass play-notice"
		class:pn-api={!!source}
		style:--pn-drop="{drop}px"
		role={head.actions.length && !source ? 'alert' : 'status'}
	>
		<Icon name={head.icon ?? 'info'} size={16} aria-hidden="true" />
		<span class="pn-body">
			{#if source}<span class="pn-src">{source}</span>{/if}
			<span class="pn-text">{head.text}</span>
		</span>
		{#each head.actions as a}
			<button type="button" class="pn-act" class:pn-plain={!!source} use:armWait={a} onclick={(e) => done(head, a, e)}>{a.label}{#if a.key}<kbd>{a.key.slice(-1)}</kbd>{/if}</button>
		{/each}
		{#if waiting}<span class="pn-more">+{waiting}</span>{/if}
		{#if !head.noClose}
			<button type="button" class="pn-close" aria-label="Dismiss" onclick={() => done(head)}><Icon name="x" size={16} aria-hidden="true" /></button>
		{/if}
	</div>
{/if}

<style>
	.play-notice {
		position: fixed;
		top: calc(max(12px, env(safe-area-inset-top)) + var(--hud-row-h) + 8px + var(--pn-drop, 0px));
		left: 50%;
		transform: translateX(-50%);
		z-index: var(--z-hud);
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 6px 6px 6px 12px;
		border-radius: var(--radius-window);
		color: var(--text-2);
		font-size: var(--fs-desc);
		width: max-content;
		max-width: min(560px, calc(100vw - 32px));
		pointer-events: none;
	}
	.pn-body {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}
	.pn-text {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.pn-src {
		color: var(--text-muted);
		font-size: var(--fs-badge);
		overflow-wrap: anywhere;
	}
	.pn-act,
	.pn-close {
		pointer-events: auto;
		flex: none;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		min-height: 32px;
		min-width: 32px;
		padding: 0;
		border: 0;
		border-radius: var(--radius-window);
		background: transparent;
		color: var(--text-muted);
		font: inherit;
		cursor: pointer;
	}
	.pn-act {
		padding: 4px 10px;
		background: var(--accent);
		color: var(--on-accent);
	}
	.pn-act.pn-plain {
		background: transparent;
		color: var(--text-2);
		box-shadow: inset 0 0 0 1px var(--border);
	}
	.pn-close:hover {
		color: var(--text);
	}
	.pn-act:focus-visible,
	.pn-close:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.pn-act kbd {
		padding: 0 4px;
		border: 1px solid currentColor;
		border-radius: 4px;
		background: transparent; /* the global kbd chip is a light fill: on the accent button it hid the letter */
		color: inherit;
		font: 500 11px var(--font-ui-mono);
	}
	@media (pointer: coarse) {
		.pn-act kbd {
			display: none; /* a touch player has no P key; the button is the way */
		}
		/* a finger needs 44 px on any touch screen, folded or unfolded */
		.pn-act,
		.pn-close {
			min-height: 44px;
			min-width: 44px;
		}
	}
	.pn-more {
		flex: none;
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}
</style>
