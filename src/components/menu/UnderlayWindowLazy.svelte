<script>
	// boot-diet-191 — THE REFERENCE IMAGES WINDOW ON FIRST USE. The window (and what only it uses: the gizmo,
	// the calibration, the edit maths, underlayGizmo.js / underlayEdit.js / underlayPose.js) is fetched the first
	// time the window opens or an image drop asks "Use as reference", and stays mounted after. Both open from
	// stores (`underlayWindowOpen`, `underlayDropMenu`), so mounting it then behaves as before. A load that fails
	// after the retry closes both (the next open tries again); nothing is added while it is not loaded.
	import { underlayWindowOpen, underlayDropMenu } from '$lib/underlays';
	import { retryImport } from '$lib/chunkReload';

	const load = () =>
		import('./UnderlayWindow.svelte')
			.catch((e) => retryImport(() => import('./UnderlayWindow.svelte'), e))
			.catch((error) => {
				console.error('reference images: the window did not load', error);
				win = null;
				underlayWindowOpen.set(false);
				underlayDropMenu.set(null);
				return null;
			});

	/** @type {ReturnType<typeof load> | null} */
	let win = $state(null);
	$effect(() => {
		if (!win && ($underlayWindowOpen || $underlayDropMenu)) win = load();
	});
</script>

{#if win}
	{#await win then m}{#if m}<m.default />{/if}{/await}
{/if}
