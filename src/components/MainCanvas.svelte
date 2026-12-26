<script>
	// the main view's <Canvas>, for the editor and for Play: a start that fails is tried once more on a new canvas
	// (lib/render/startAgain.js)
	import { onDestroy } from 'svelte';
	import { Canvas } from '@threlte/core';
	import { createMainRenderer, MAIN_SHADOW_MAP } from '$lib/render/mainRenderer.js';
	import { startAgain } from '$lib/render/startAgain.js';

	/** @type {{ children?: import('svelte').Snippet }} */
	let { children } = $props();
	const start = startAgain((canvas) => createMainRenderer(canvas));
	onDestroy(start.stop);
</script>

<svelte:boundary onerror={start.onerror}>
	<Canvas shadows={MAIN_SHADOW_MAP} createRenderer={start.create}>
		{@render children?.()}
	</Canvas>
</svelte:boundary>
