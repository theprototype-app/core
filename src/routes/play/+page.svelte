<script>
	// 94 SP1 — the play-only entry: /play?s=<id> (a community scene) or /play?scene=<url>.
	// Its own route node, so the editor (src/routes/+page.svelte → App.svelte) never enters its boot.
	import PlayApp from '../../PlayApp.svelte';
</script>

<svelte:head>
	<title>Play · theprototype.app</title>
	<meta name="robots" content="noindex" />
	<!-- THE LOADING SCREEN's look, in the page itself: it stands at the first paint, before any script.
	     It waits 0.3 s before it shows (a load that is over by then never flashes a screen). -->
	<style>
	/* tokens-ok-begin: the loading screen stands before the app's stylesheet and its themes are there */
	#tp-load { position: fixed; inset: 0; z-index: var(--z-chrome-top, 300); animation: tp-load-in 0s 0.3s both; display: flex; flex-direction: column; justify-content: flex-end;
		color: #f9fafb; background: #111827; padding: max(24px, env(safe-area-inset-top)) max(24px, env(safe-area-inset-right)) max(28px, env(safe-area-inset-bottom)) max(24px, env(safe-area-inset-left)); box-sizing: border-box; }
	#tp-load .pic { position: absolute; inset: 0; background-size: cover; background-position: center; }
	#tp-load .pic::after { content: ''; position: absolute; inset: 0; background: linear-gradient(to top, #111827 0%, #111827e6 22%, #11182766 55%, #11182733 100%); }
	#tp-load .box { position: relative; width: 100%; max-width: 460px; margin: 0 auto; }
	#tp-load h1 { margin: 0 0 14px; font-size: 26px; line-height: 1.15; font-weight: 650; letter-spacing: -0.01em; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
	#tp-load .bar { display: flex; gap: 4px; }
	#tp-load .bar b { flex: 1; height: 6px; border-radius: 3px; background: #ffffff26; overflow: hidden; }
	#tp-load .bar b:nth-child(2) { flex: 2; }
	#tp-load .bar b:nth-child(3) { flex: 0.6; }
	#tp-load .bar i { display: block; height: 100%; width: 0; border-radius: 3px; background: #3b82f6; transition: width 0.2s linear; }
	#tp-load .bar b.moving i { width: 40%; animation: tp-load-move 1.4s ease-in-out infinite alternate; }
	@keyframes tp-load-move { from { margin-left: 0; } to { margin-left: 60%; } }
	#tp-load .line { margin: 10px 0 0; font-size: 15px; line-height: 1.35; color: #e5e7eb; font-variant-numeric: tabular-nums; min-height: 20px; }
	#tp-load ul { margin: 6px 0 0; padding: 0 0 0 18px; font-size: 14px; line-height: 1.45; color: #d1d5db; }
	#tp-load button { margin-top: 16px; min-height: 44px; padding: 0 22px; border-radius: 10px; border: 1px solid #ffffff40; background: #ffffff14; color: #f9fafb; font: inherit; font-size: 15px; font-weight: 600; }
	#tp-load button.main { background: #2563eb; border-color: #2563eb; }
	#tp-load .bar.bad b:nth-child(2) i { background: #f59e0b; }
	@media (orientation: landscape) and (max-height: 480px) {
		#tp-load h1 { font-size: 22px; margin-bottom: 10px; }
		#tp-load .box { max-width: 520px; }
		#tp-load .end { display: flex; gap: 20px; align-items: flex-start; justify-content: space-between; }
		#tp-load .end button { margin-top: 12px; flex: none; }
	}
	@media (prefers-reduced-motion: reduce) { #tp-load .bar i { transition: none; } #tp-load .bar b.moving i { animation: none; width: 100%; opacity: 0.45; } }
	@keyframes tp-load-in { from { visibility: hidden; } to { visibility: visible; } }
	/* the wait is not motion: the app's reduced-motion rule must not cancel it */
	#tp-load { animation-delay: 0.3s !important; }
	#tp-load[hidden], #tp-load.under, #tp-load [hidden] { display: none; }
	#tp-load .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
	/* tokens-ok-end */
	</style>
</svelte:head>

<!-- the loading screen (drawn by src/lib/play/loadScreen.js; an exported game hides it) -->
<div id="tp-load">
	<div class="pic"></div>
	<div class="box">
		<h1></h1>
		<div class="bar" aria-hidden="true"><b><i></i></b><b><i></i></b><b><i></i></b></div>
		<div class="end">
			<div>
				<p class="line" aria-hidden="true">Loading</p>
				<p class="sr" role="status" aria-live="polite">Loading</p>
				<ul hidden></ul>
			</div>
			<button type="button" hidden></button>
		</div>
	</div>
</div>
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
