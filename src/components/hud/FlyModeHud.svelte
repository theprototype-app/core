<script>
	// 81 X5: the small chip while editor fly mode is on (Shift+F). LOCAL chrome, pointer-events none.
	import { noEsc } from '$lib/keyLabel.js';
	import { flyModeOn, flySpeed } from '$lib/flyMode';
</script>

{#if $flyModeOn}
	<div id="fly-mode-hud" class="fly" role="status" aria-live="off">
		<strong>Fly</strong>
		<span id="fly-mode-speed">{$flySpeed.toFixed($flySpeed < 10 ? 2 : 1)}x</span>
		<span class="hint">{noEsc('wheel: speed. Enter or click: keep view. Esc: cancel')}</span>
	</div>
{/if}

<style>
	.fly {
		position: fixed;
		left: 50%;
		bottom: 72px;
		transform: translateX(-50%);
		z-index: calc(var(--z-hud) + 1);
		display: flex;
		gap: 10px;
		align-items: baseline;
		padding: 6px 12px;
		border-radius: 8px;
		background: color-mix(in srgb, var(--bg-app) 72%, transparent);
		color: var(--ink-good);
		font: 600 12px/1.25 ui-monospace, SFMono-Regular, Menlo, monospace;
		pointer-events: none;
	}
	.hint {
		color: var(--text-2);
		font-weight: 500;
		font-size: 11px;
	}
</style>
