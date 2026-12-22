<script lang="ts">
	// The name of a saved camera move: the Save dialog's field and the rename field in the Camera move dialog.
	// Its keys are direct listeners: Enter commits, Escape goes back, and nothing typed reaches the editor's shortcuts.
	import { MOVE_NAME_MAX } from '$lib/cameraMoveFile.js';

	let {
		id,
		value = $bindable(''),
		label,
		error = '',
		onenter,
		onescape = undefined
	}: { id: string; value?: string; label: string; error?: string; onenter: () => void; onescape?: () => void } = $props();

	function keys(node: HTMLInputElement) {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				onenter();
			} else if (e.key === 'Escape') {
				// with nothing to go back to, Escape closes the dialog as everywhere
				if (!onescape) return;
				e.preventDefault();
				onescape();
			} else if (e.key === 'Tab') return;
			e.stopPropagation();
		};
		node.addEventListener('keydown', onKey);
		node.focus();
		node.select();
		return { destroy: () => node.removeEventListener('keydown', onKey) };
	}
</script>

<div class="mn">
	<input
		{id}
		class="ui-input mn-input"
		maxlength={MOVE_NAME_MAX}
		autocomplete="off"
		spellcheck="false"
		aria-label={label}
		aria-invalid={!!error}
		aria-describedby={error ? id + '-error' : undefined}
		bind:value
		use:keys
	/>
	{#if error}<p class="mn-error" id="{id}-error" role="alert">{error}</p>{/if}
</div>

<style>
	.mn {
		flex: 1 1 auto;
		min-width: 0;
	}
	.mn-input {
		box-sizing: border-box;
		width: 100%;
		height: var(--control-h);
	}
	.mn-error {
		margin: var(--space-1) 0 0;
		color: var(--warn-text);
		font-size: var(--fs-desc);
	}
</style>
