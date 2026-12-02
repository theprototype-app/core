<script>
	// boot-diet-190 — THE COMMAND PALETTE ON FIRST OPEN. The palette and what it lists (commandPalette.js,
	// commandRank.js and the Settings search index) are not part of the editor boot: they are fetched the
	// first time Ctrl+K (or the menu row) opens it, and stay mounted after. The palette builds its list on
	// open, so mounting it already open behaves as before.
	import { commandPaletteOpen } from '../../stores/appStore';
	import { retryImport } from '$lib/chunkReload';

	const load = () => import('./CommandPalette.svelte').catch((e) => retryImport(() => import('./CommandPalette.svelte'), e));
	/** @param {any} error */
	const failed = (error) => (console.error('command palette: it did not load', error), '');

	/** @type {ReturnType<typeof load> | null} */
	let palette = $state(null);
	$effect(() => {
		if (!palette && $commandPaletteOpen) palette = load();
	});
</script>

{#if palette}
	{#await palette then m}<m.default />{:catch error}{failed(error)}{/await}
{/if}
