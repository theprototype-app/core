<script>
	// stale-tab-500: anything that reaches SvelteKit's error page gets a Reload card, never its bare "500 Internal
	// Error". The card itself is static/boot-prefs.js (one implementation, no stylesheet needed); the markup below is
	// only for a page whose boot-prefs.js is older than this chunk.
	import { onMount } from 'svelte';

	let carded = $state(false);

	onMount(() => {
		const show = /** @type {any} */ (window).tpShowReloadCard;
		if (!show) return;
		show();
		carded = true;
	});
</script>

{#if !carded}
	<div role="alert">
		<p>This page did not load.</p>
		<button type="button" onclick={() => location.reload()}>Reload</button>
	</div>
{/if}
