<script>
	// 94 SP1 — the play-only entry: /play?s=<id> (a community scene) or /play?scene=<url>.
	// Its own route node, so the editor (src/routes/+page.svelte → App.svelte) never enters its boot.
	import PlayApp from '../../PlayApp.svelte';
	import { browser } from '$app/environment';
	import { LOAD_SHELL } from '$lib/play/loadShell.js';

	// only the built page writes the loading screen; in the browser it is already there. One space,
	// not '': an empty value makes the hydration step over one node only and the page is drawn anew.
	const loadShell = browser ? ' ' : LOAD_SHELL;
</script>

<svelte:head>
	<title>Play · theprototype.app</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<!-- the loading screen (src/lib/play/loadShell.js; drawn by src/lib/play/loadScreen.js). The page
     as built holds it; the script keeps what stands there and carries no second copy. -->
<!-- svelte-ignore hydration_html_changed -->
{@html loadShell}
<div class="play-root">
	<PlayApp />
</div>

<style>
	:global(body, html) {
		margin: 0;
		overflow: hidden;
	}
	.play-root {
		position: absolute;
		height: 100%;
		width: 100%;
	}
</style>
