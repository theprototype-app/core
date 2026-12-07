<script>
	// 21-B B3: the play-mode crosshair. A 4px dot that grows into a ring over
	// something you could pick up, and shows the carry distance while you hold
	// it. Presentation only — every decision it renders was already made in
	// playInteract.js.
	import { isLocked, isVRMode } from '../../stores/sceneStore';
	import { playInteractState } from '$lib/playInteract';
	import { playCursorFree } from '$lib/playCursor';
	import { safeStorage } from '$lib/safeStorage';
	import { touchPrefs } from '$lib/touchActions'; // play-hud-options: "Show the centre dot" (this device)

	// the scroll hint is worth exactly one showing, so it is a LOCAL pref and
	// never touches the wire
	let hintSeen = $state(
		typeof localStorage !== 'undefined' && safeStorage.getItem('playCarryHintSeen') === 'true'
	);

	const reticle = $derived($playInteractState);
	// 30 P3: a free-cursor game aims with the real cursor, so there is no crosshair to draw.
	// $playInteractState is the dependency that re-reads it (it moves on every aim change,
	// and playCursorFree reads its stores through get()).
	const visible = $derived($isLocked && !$isVRMode && reticle.mode !== 'off' && !playCursorFree());
	const carrying = $derived(reticle.mode === 'carrying');
	// play-hud-options: the person's own choice hides the dot and its ring; the words under it (distance, too far,
	// held by) still show, because they say why a press did nothing
	const dot = $derived($touchPrefs.showDot);

	$effect(() => {
		if (!carrying || hintSeen) return;
		hintSeen = true;
		try {
			safeStorage.setItem('playCarryHintSeen', 'true');
		} catch {}
	});
</script>

{#if visible}
	<div class="reticle-wrap" aria-hidden="true">
		{#if dot}<div
			id="play-reticle"
			class="reticle"
			class:aiming={reticle.mode === 'aiming'}
			class:toofar={reticle.mode === 'toofar'}
			class:carrying
		></div>{/if}
		{#if carrying}
			<div class="reticle-note">
				{reticle.distance.toFixed(1)} m
				{#if !hintSeen}<span class="hint">· scroll to push / pull</span>{/if}
			</div>
		{:else if reticle.mode === 'toofar'}
			<!-- 31-towers P1: the scene limits grab reach — say why the press will do nothing -->
			<!-- 34 R2: or a game's kit.rules veto, which names its own reason -->
			<div id="play-reticle-toofar" class="reticle-note">{reticle.reason ?? 'Too far — get closer'}</div>
		{:else if reticle.blocked}
			<div class="reticle-note">held by {reticle.blocked}</div>
		{/if}
	</div>
{/if}

<style>
	.reticle-wrap {
		position: fixed;
		inset: 0;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 0.75rem;
		pointer-events: none;
		z-index: var(--z-canvas-overlay);
	}
	.reticle {
		width: 4px;
		height: 4px;
		border-radius: 9999px;
		background: var(--text);
		box-shadow: 0 0 2px color-mix(in srgb, var(--bg-app) 90%, transparent);
		transition:
			width 90ms ease,
			height 90ms ease,
			border-color 90ms ease;
	}
	.reticle.aiming,
	.reticle.carrying {
		width: 16px;
		height: 16px;
		background: transparent;
		border: 2px solid var(--icon-accent);
	}
	.reticle.carrying {
		border-color: var(--text);
	}
	/* 31-towers P1: grabbable, but out of reach — a smaller, dashed, warm ring */
	.reticle.toofar {
		width: 12px;
		height: 12px;
		background: transparent;
		border: 2px dashed var(--icon-warning);
		opacity: 0.85;
	}
	.reticle-note {
		font-size: 11px;
		color: var(--text);
		text-shadow: 0 1px 2px color-mix(in srgb, var(--bg-app) 90%, transparent);
	}
	.hint {
		opacity: 0.75;
	}
</style>
