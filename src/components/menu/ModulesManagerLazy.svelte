<script>
	// boot-diet-190-fix — THE MODULES MANAGER ON FIRST OPEN. The manager (and what only it uses) is fetched the
	// first time Modules opens and stays mounted after; it opens from `modulesOpen`, so mounting it already open
	// behaves as before. While it is open but not mounted yet, keys reach no editor shortcut (Escape closes, the
	// rest is dropped: the C2 rule of the palette); a load that fails after the retry closes it (the next open
	// tries again).
	import { modulesOpen } from '../../stores/appStore.js';
	import { retryImport } from '$lib/chunkReload';

	const load = () =>
		import('./ModulesManager.svelte')
			.catch((e) => retryImport(() => import('./ModulesManager.svelte'), e))
			.then(
				(m) => ((loaded = true), m),
				(error) => {
					console.error('modules manager: it did not load', error);
					manager = null;
					modulesOpen.set(false);
					return null;
				}
			);

	/** @type {ReturnType<typeof load> | null} */
	let manager = $state(null);
	let loaded = $state(false);
	// first mounted while OPEN: closed before the chunk landed, it waits for the next open (the manager restores
	// the side panels when it sees modulesOpen false, so a closed first mount could undo another modal's hide)
	let shown = $state(false);
	$effect(() => {
		if (!manager && $modulesOpen) manager = load();
		if (loaded && $modulesOpen) shown = true;
	});
	$effect(() => {
		if (!$modulesOpen || loaded) return;
		/** @param {KeyboardEvent} e */
		const hold = (e) => {
			e.stopImmediatePropagation();
			if (e.key !== 'Escape') return;
			e.preventDefault();
			modulesOpen.set(false);
		};
		window.addEventListener('keydown', hold, true);
		return () => window.removeEventListener('keydown', hold, true);
	});
</script>

{#if manager}
	{#await manager then m}{#if m && shown}<m.default />{/if}{/await}
{/if}
