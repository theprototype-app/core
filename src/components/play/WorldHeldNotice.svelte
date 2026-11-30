<script>
	// mac-play-stop-walls — THE PLAYER IS HELD, AND SAYS WHY. When the app stops the world by itself during Play (the
	// slow-step watchdog, a step that threw), the walker / flier / VR walker are held in place (charController
	// .worldHold), because the level's walls were that world's colliders. Every toast lives inside #editor-chrome,
	// which is hidden while playing, so the "Physics stopped" toast never reached a player: this card is the Play
	// half of it, and it stays up for exactly as long as the hold. Resume = the button (touch, or a free pointer in a
	// game menu) or P (the editor's physics key; shortcuts stand down in Play, so the card listens for it itself,
	// and only while it is up). Leaving Play frees the hold too. Not in a headset (DOM is invisible there).
	import Icon from '../ui/Icon.svelte';
	import { isLocked, isVRMode } from '../../stores/sceneStore';
	import { worldHold } from '$lib/charController';

	const shown = $derived($isLocked === true && !$isVRMode && !!$worldHold);
	const why = $derived(
		$worldHold?.reason === 'error' ? 'a physics step failed' : 'the simulation was too slow for this device'
	);

	function resume() {
		import('$lib/physics').then((m) => m.toggleSimulation()).catch(() => {});
	}

	/** @param {KeyboardEvent} event */
	function onKey(event) {
		if (!shown || event.code !== 'KeyP' || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
		const t = /** @type {any} */ (event.target);
		if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || ''))) return;
		event.preventDefault();
		resume();
	}
</script>

<svelte:window onkeydown={onKey} />

{#if shown}
	<div id="world-held-notice" data-play-chrome class="tp-ui hud-glass world-held" role="alert">
		<Icon name="pause" size={16} aria-hidden="true" />
		<span class="wh-text">Physics stopped: {why}. You are held in place, so no wall lets you through.</span>
		<button id="world-held-resume" type="button" class="wh-resume" onclick={resume}>Resume <kbd>P</kbd></button>
	</div>
{/if}

<style>
	.world-held {
		position: fixed;
		top: calc(max(12px, env(safe-area-inset-top)) + var(--hud-row-h) + 8px);
		left: 50%;
		transform: translateX(-50%);
		z-index: var(--z-hud);
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 8px 8px 12px;
		border-radius: var(--radius-window);
		color: var(--text-2);
		font-size: var(--fs-desc);
		max-width: calc(100vw - 32px);
		pointer-events: none;
	}
	.wh-text {
		min-width: 0;
	}
	.wh-resume {
		pointer-events: auto;
		flex: none;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 4px 10px;
		border: 0;
		border-radius: var(--radius-window);
		background: var(--accent);
		color: var(--on-accent);
		font: inherit;
		cursor: pointer;
	}
	.wh-resume:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.wh-resume kbd {
		padding: 0 4px;
		border: 1px solid currentColor;
		border-radius: 4px;
		font: 500 11px var(--font-ui-mono);
	}
</style>
