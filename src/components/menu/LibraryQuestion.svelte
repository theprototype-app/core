<script>
	// Plan 116 (lane clib-ai): "Let <app> search the community library?" A card of its own in the app chrome, above
	// the HUD and every window. It is NOT a person question of the usual kind: no level, no "Allow everything", no
	// stored grant and no spoken answer reaches it, and it is no ui_tree node (data-tree-skip), so an agent never reads
	// or presses it. The buttons arm a moment after the card shows, and the press hands its own event on: a click a
	// script made is dropped (libraryAi.js checks isTrusted again). There is no Always.
	import { libraryQuestion } from '../../lib/connector/connectorStore.js';

	let armed = $state(false);
	$effect(() => {
		const q = $libraryQuestion;
		armed = false;
		if (!q) return;
		const t = setTimeout(() => (armed = true), q.armMs);
		return () => clearTimeout(t);
	});

	/** @param {boolean} yes @param {Event} event */
	function press(yes, event) {
		if (!armed || !event.isTrusted) return;
		$libraryQuestion?.press(yes, event);
	}
</script>

{#if $libraryQuestion}
	<div id="library-question" class="lq-card tp-ui" role="alertdialog" aria-labelledby="library-question-title" aria-describedby="library-question-body" data-tree-skip>
		<p id="library-question-title" class="lq-title">{$libraryQuestion.title}</p>
		<p id="library-question-body" class="lq-body">{$libraryQuestion.body}</p>
		<div class="lq-row">
			<button id="library-question-not-now" type="button" class="lq-btn" aria-disabled={!armed} onclick={(e) => press(false, e)}>{$libraryQuestion.notNow}</button>
			<button id="library-question-session" type="button" class="lq-btn lq-primary" aria-disabled={!armed} onclick={(e) => press(true, e)}>{$libraryQuestion.session}</button>
		</div>
	</div>
{/if}

<style>
	.lq-card {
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
	.lq-title {
		margin: 0 0 var(--space-2);
		font-weight: 600;
		line-height: 1.4;
	}
	.lq-body {
		margin: 0 0 var(--space-3);
		line-height: 1.4;
	}
	.lq-row {
		display: flex;
		gap: var(--space-2);
		justify-content: flex-end;
		flex-wrap: wrap;
	}
	.lq-btn {
		padding: 6px 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius-button);
		background: var(--surface-2);
		color: var(--text);
		cursor: pointer;
	}
	.lq-btn[aria-disabled='true'] {
		opacity: 0.6;
	}
	.lq-primary {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--color-on-accent);
	}
</style>
