<!-- 113-consent (flag ai-together-3, Q2): "Tour mode · 9 min · Stop" while an agent has the person's Tour mode. Stop ends it
     at once (showTool.endTour); it also ends at the time or when that agent disconnects. -->
<script>
	import { onDestroy } from 'svelte';
	import { tourChip, tourStopper, TOGETHER3_WORDS } from '../../lib/ai/together3.js';

	let now = $state(Date.now());
	const tick = setInterval(() => (now = Date.now()), 5000);
	onDestroy(() => clearInterval(tick));
	// the minutes left, rounded up ("10 min" at the person's "10 minutes", "1 min" in the last one)
	const min = $derived($tourChip ? Math.max(1, Math.ceil(($tourChip.until - now) / 60_000)) : 0);
	$effect(() => {
		if ($tourChip && now >= $tourChip.until) tourStopper.stop();
	});
</script>

{#if $tourChip}
	<div id="tour-chip" class="tour-chip" role="status" aria-live="polite" data-by={$tourChip.by} data-until={$tourChip.until}>
		<span title={$tourChip.by}>{TOGETHER3_WORDS.tourChip(min)}</span>
		<button type="button" id="tour-chip-stop" class="tc-stop" onclick={() => tourStopper.stop()}>{TOGETHER3_WORDS.tourStop}</button>
	</div>
{/if}

<style>
	.tour-chip {
		position: fixed;
		top: 88px;
		left: 50%;
		transform: translateX(-50%);
		z-index: var(--z-chrome);
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 3px 4px 3px 12px;
		border-radius: 9999px;
		border: 1px solid var(--accent);
		background: var(--surface-1);
		color: var(--text);
		font-size: 12px;
		white-space: nowrap;
		box-shadow: 0 4px 14px color-mix(in srgb, var(--bg-app) 45%, transparent);
	}
	.tc-stop {
		padding: 2px 10px;
		border-radius: 9999px;
		background: var(--accent-fill);
		color: var(--on-accent);
	}
	.tc-stop:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
</style>
