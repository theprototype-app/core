<script>
	// The finish card: this round's time and score beside this device's best, "New best!" when it was
	// beaten. HudLayer loads it with the first round; the rules are in $lib/roundBest.js.
	// A readout: it takes no click and stands clear of the finish screen's own elements.
	import { onMount } from 'svelte';
	import { hudDocs, hudRuntime } from '$lib/hudDocs';
	import { currentLevel } from '$lib/levels';
	import { resultRows, resultTop, resultWanted, roundResult } from '$lib/roundBest.js';
	import { startRoundBest } from '$lib/roundBestRuntime.js';

	/** @type {{screens: {key: string, screen: any}[], visible: boolean}} */
	let { screens, visible } = $props();

	onMount(() => startRoundBest(() => $currentLevel?.name || ''));

	const rows = $derived(resultRows($roundResult));
	const show = $derived(visible && rows.length > 0 && resultWanted(screens.map((s) => s.screen), $hudDocs, $hudRuntime));

	/** @type {HTMLElement | null} */
	let card = $state(null);
	let top = $state(0);
	$effect(() => {
		if (!show || !card) return;
		const el = card;
		const place = () => {
			const boxes = [...document.querySelectorAll('#hud-layer .hud-slot:not(.hud-hidden)')].map((n) => n.getBoundingClientRect());
			top = resultTop(boxes, window.innerWidth, window.innerHeight, el.offsetWidth, el.offsetHeight);
		};
		place();
		// the finish screen can still move (safe areas, text size), like HudLayer's own measuring
		const id = setInterval(place, 500);
		window.addEventListener('resize', place);
		return () => {
			clearInterval(id);
			window.removeEventListener('resize', place);
		};
	});
</script>

{#if show}
	<div id="round-result" class="round-result" role="status" bind:this={card} style="top: {top}px">
		{#each rows as row (row.label)}
			<div class="rr-row" data-result={row.label.toLowerCase()}>
				<span class="rr-label">{row.label}</span>
				<span class="rr-value">{row.value}</span>
				{#if row.isNew}<span class="rr-new">New best!</span>{:else}<span class="rr-best">Best {row.best}</span>{/if}
			</div>
		{/each}
	</div>
{/if}

<style>
	.round-result {
		position: fixed;
		left: 50%;
		transform: translateX(-50%);
		z-index: var(--z-hud, 45);
		pointer-events: none;
		max-width: calc(100vw - 24px);
		padding: 8px 16px;
		border-radius: 12px;
		background: color-mix(in srgb, var(--bg-app) 82%, transparent);
		color: var(--text);
		border: 1px solid var(--border);
		font-size: 16px;
		line-height: 1.5;
		font-variant-numeric: tabular-nums;
	}
	.rr-row {
		display: flex;
		align-items: baseline;
		gap: 10px;
		white-space: nowrap;
	}
	.rr-label,
	.rr-best {
		color: var(--text-2);
	}
	.rr-value {
		font-weight: 700;
	}
	.rr-new {
		font-weight: 700;
		color: var(--live);
	}
</style>
