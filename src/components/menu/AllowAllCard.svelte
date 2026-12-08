<script>
	// Roadmap 114 (lane 114-allow-all) — THE "ALLOW EVERYTHING" QUESTION, a card of its own on the person's screen.
	// Not a toast: "Toasts in drawer only" and an open drawer hide toasts, and this question must be seen where it is
	// asked. Only the person's press answers it (the buttons call personAsk's answer); it is no ui_tree node
	// (data-tree-skip: an agent never reads or presses a consent question). The words are allowAll.ALLOW_ALL_WORDS (Q1).
	import { allowAllCard } from '../../stores/appStore';
</script>

{#if $allowAllCard}
	<div id="allow-all-card" class="aa-card tp-ui" role="alertdialog" aria-labelledby="allow-all-text" data-tree-skip>
		<p id="allow-all-text" class="aa-text">{$allowAllCard.prompt}</p>
		<div class="aa-row">
			{#each $allowAllCard.choices as c, i (c.label)}
				<button id={'allow-all-' + c.label.toLowerCase().replace(/\s+/g, '-')} type="button" class="aa-btn" class:aa-primary={i === 0} onclick={c.press}>{c.label}</button>
			{/each}
		</div>
	</div>
{/if}

<style>
	.aa-card {
		position: fixed;
		top: calc(56px + 8px);
		left: 50%;
		transform: translateX(-50%);
		width: min(440px, calc(100vw - 16px));
		padding: var(--space-3);
		border: 1px solid var(--border);
		border-radius: var(--radius-window);
		background: var(--surface-1);
		box-shadow: var(--shadow-window);
		color: var(--text);
		z-index: var(--z-toast);
		pointer-events: auto;
	}
	.aa-text {
		margin: 0 0 var(--space-3);
		line-height: 1.4;
	}
	.aa-row {
		display: flex;
		gap: var(--space-2);
		justify-content: flex-end;
		flex-wrap: wrap;
	}
	.aa-btn {
		padding: 6px 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius-button);
		background: var(--surface-2);
		color: var(--text);
		cursor: pointer;
	}
	.aa-primary {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--color-on-accent);
	}
	/* phones: a touch target is at least 44 x 44 (layout only) */
	@media (pointer: coarse) {
		.aa-btn { min-height: 44px; min-width: 44px; }
	}
</style>
