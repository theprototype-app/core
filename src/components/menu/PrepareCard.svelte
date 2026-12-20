<script>
	// Roadmap 114 (lane 114-settings-map, row 4) — "<agent name> prepared a change: <row> from <old> to <new>. Apply it?"
	// A card of its own on the person's screen (flag ai-prepare-card; prepareCard.js puts it up). Not a toast: "Toasts in
	// drawer only" and an open drawer hide toasts. Only the person's press answers it: it is no ui_tree node
	// (data-tree-skip), so an agent never reads or presses Apply. The words are prefsCore.PREPARE_WORDS (master Q2).
	import { preparedCard } from '../../stores/appStore';
	// a card may ask for a short pause before its Apply counts (`armMs`, the remove-from-My-nodes card): a click already on
	// its way when the card appears does not remove anything
	let shownId = '';
	let shownAt = 0;
	$: if (($preparedCard?.id ?? '') !== shownId) {
		shownId = $preparedCard?.id ?? '';
		shownAt = Date.now();
	}
	function apply() {
		const card = $preparedCard;
		if (!card || Date.now() - shownAt < (Number(card.armMs) || 0)) return;
		card.press(true);
	}
</script>

{#if $preparedCard}
	<div id="prepare-card" class="pc-card tp-ui" role="alertdialog" aria-labelledby="prepare-card-text" data-tree-skip>
		<p id="prepare-card-text" class="pc-text">{$preparedCard.text}</p>
		<div class="pc-row">
			<button id="prepare-card-not-now" type="button" class="pc-btn" onclick={() => $preparedCard?.press(false)}>{$preparedCard.notNow}</button>
			<button id="prepare-card-apply" type="button" class="pc-btn pc-primary" onclick={apply}>{$preparedCard.apply}</button>
		</div>
	</div>
{/if}

<style>
	.pc-card {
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
	.pc-text {
		margin: 0 0 var(--space-3);
		line-height: 1.4;
	}
	.pc-row {
		display: flex;
		gap: var(--space-2);
		justify-content: flex-end;
		flex-wrap: wrap;
	}
	.pc-btn {
		padding: 6px 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius-button);
		background: var(--surface-2);
		color: var(--text);
		cursor: pointer;
	}
	.pc-primary {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--color-on-accent);
	}
</style>
