<script>
	// boot-diet-190 — THE COMMAND PALETTE ON FIRST OPEN. The palette and what it lists (commandPalette.js,
	// commandRank.js and the Settings search index) are not part of the editor boot: they are fetched the
	// first time Ctrl+K (or the menu row) opens it, and stay mounted after. The palette builds its list on
	// open, so mounting it already open behaves as before.
	import { commandPaletteOpen } from '../../stores/appStore';
	import { retryImport } from '$lib/chunkReload';

	// boot-diet-190-fix C2: a load that fails after the retry closes the palette (the next Ctrl+K tries again).
	const load = () =>
		import('./CommandPalette.svelte')
			.catch((e) => retryImport(() => import('./CommandPalette.svelte'), e))
			.then(
				(m) => ((loaded = true), m),
				(error) => {
					console.error('command palette: it did not load', error);
					palette = null;
					commandPaletteOpen.set(false);
					return null;
				}
			);

	/** @type {ReturnType<typeof load> | null} */
	let palette = $state(null);
	let loaded = $state(false);
	$effect(() => {
		if (!palette && $commandPaletteOpen) palette = load();
	});
	// boot-diet-190-fix C2: the palette used to take focus at once; while it is open but not mounted yet, keys
	// typed after Ctrl+K must not run editor shortcuts (shortcuts.js does not look at the palette). This takes
	// every keydown first (window, capture): Escape closes, the rest is dropped.
	$effect(() => {
		if (!$commandPaletteOpen || loaded) return;
		/** @param {KeyboardEvent} e */
		const hold = (e) => {
			e.stopImmediatePropagation();
			if (e.key !== 'Escape') return;
			e.preventDefault();
			commandPaletteOpen.set(false);
		};
		window.addEventListener('keydown', hold, true);
		return () => window.removeEventListener('keydown', hold, true);
	});
</script>

{#if palette}
	{#await palette then m}{#if m}<m.default />{/if}{/await}
{/if}
