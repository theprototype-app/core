<script>
	// THE LOADING LINE. One slim line at the top says what loads and how far it is, in real numbers:
	// "Downloading 12 of 43 MB", "Loading objects 34 of 120", "Getting the picture ready", and at the
	// end the objects that never came. The same numbers as the play page's loading screen (one store,
	// $lib/play/loadHold.js), for a scene opened in the editor, a guest's objects as the host sends
	// them, and Play started from the editor before all is there (so it is mounted OUTSIDE
	// #editor-chrome, which Play hides).
	//
	// NON-MODAL by design: the view and every tool stay usable, and opening another scene simply
	// supersedes this load (no Cancel button, 36 S5). It appears only after a short delay so a scene
	// that loads at once does not flash a line.
	import { sceneLoad } from '$lib/sceneLoader';
	import { loadView } from '$lib/play/loadHold.js';
	import { failedRows, spokenLine } from '$lib/play/loadProgress.js';
	// 93 LP2: a game's own loading screen covers the hop: this line stands down under it
	import { levelLoading } from '$lib/gameLevels/loading.js';
	import { isLocked } from '../../stores/sceneStore';

	// the line keeps its own grace (as before the play screen, which waits 0.3 s)
	const SHOW_AFTER_MS = 250;

	let visible = $state(false);
	/** @type {any} */
	let timer = null;

	$effect(() => {
		if (!$loadView) {
			clearTimeout(timer);
			timer = null;
			visible = false;
		} else if (!timer) timer = setTimeout(() => (visible = true), SHOW_AFTER_MS);
	});

	const view = $derived($loadView);
	// before the first number: what is being opened ("Loading Castle", "Restoring your last session")
	const line = $derived(
		!view
			? ''
			: view.step === 'boot' && $sceneLoad
				? ($sceneLoad.verb ?? 'Loading') + ' ' + $sceneLoad.name
				: view.step === 'done'
					? view.line + ': ' + failedRows(view.failed).join(', ')
					: view.step === 'objects' && $sceneLoad?.verb && $sceneLoad.verb !== 'Loading'
						? // a restore says what it is: "Restoring your last session 34 of 120"
							$sceneLoad.verb + ' ' + $sceneLoad.name + ' ' + view.done + ' of ' + view.total
						: view.line || 'Loading'
	);
</script>

{#if visible && view && !$levelLoading.active}
	<!-- a CSS entrance, not svelte's `fly`: a JS transition reads getComputedStyle on mount, which
	     forces a whole-document layout in the middle of a load (measured inside its longest task) -->
	<div
		id="scene-load-bar"
		class="scene-load tp-ui"
		class:playing={$isLocked === true}
		data-done={$sceneLoad?.done ?? view.done}
		data-total={$sceneLoad?.total ?? view.total}
		data-phase={$sceneLoad?.phase ?? view.step}
		data-step={view.step}
		data-name={$sceneLoad?.name ?? ''}
	>
		<span class="scene-load-parts" class:bad={view.step === 'done'} aria-hidden="true">
			{#each view.parts as part, i (i)}
				<b class:moving={part === 'moving'}><i style:width={part === 'moving' ? null : part * 100 + '%'}></i></b>
			{/each}
		</span>
		<span class="scene-load-text" aria-hidden="true">{line}</span>
		<span class="scene-load-spoken" role="status" aria-live="polite">{view.step === 'done' ? line : spokenLine(view)}</span>
	</div>
{/if}

<style>
	.scene-load {
		position: fixed;
		z-index: var(--z-chrome-top);
		top: calc(env(safe-area-inset-top, 0px) + 54px);
		left: 50%;
		transform: translateX(-50%);
		display: flex;
		align-items: center;
		gap: 8px;
		max-width: min(520px, 94vw);
		padding: 4px 12px;
		border-radius: 999px;
		background: var(--surface-1);
		border: 1px solid var(--border);
		box-shadow: var(--shadow-window);
		pointer-events: none;
		animation: scene-load-in 0.16s ease-out;
	}
	.scene-load.playing {
		top: calc(env(safe-area-inset-top, 0px) + 8px);
	}
	.scene-load-parts {
		flex: none;
		display: flex;
		gap: 2px;
		width: 72px;
	}
	.scene-load-parts b {
		flex: 1;
		height: 4px;
		border-radius: 2px;
		background: var(--surface-inset);
		overflow: hidden;
	}
	.scene-load-parts b:nth-child(2) {
		flex: 2;
	}
	.scene-load-parts b:nth-child(3) {
		flex: 0.6;
	}
	.scene-load-parts i {
		display: block;
		height: 100%;
		width: 0;
		border-radius: 2px;
		background: var(--accent);
		transition: width 0.15s linear;
	}
	.scene-load-parts b.moving i {
		width: 40%;
		animation: scene-load-move 1.4s ease-in-out infinite alternate;
	}
	.scene-load-parts.bad b:nth-child(2) i {
		background: var(--icon-warning);
	}
	.scene-load-text {
		min-width: 0;
		font-size: 12.5px;
		line-height: 1.5;
		font-weight: 600;
		color: var(--text);
		font-variant-numeric: tabular-nums;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.scene-load-spoken {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	@keyframes scene-load-in {
		from {
			opacity: 0;
		}
	}
	@keyframes scene-load-move {
		from {
			margin-left: 0;
		}
		to {
			margin-left: 60%;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.scene-load {
			animation: none;
		}
		.scene-load-parts i {
			transition: none;
		}
		.scene-load-parts b.moving i {
			animation: none;
			width: 100%;
			opacity: 0.45;
		}
	}
</style>
