<script lang="ts">
	// SAVE AS MY MOVE: one camera shot of the Timeline kept under a name, for the Camera move dialog's My moves.
	// The shot is read once, as the dialog opens ($lib/cameraMoveLibrary.js). A shot that holds no move says why.
	import ModalDialog from '../ui/ModalDialog.svelte';
	import Button from '../ui/Button.svelte';
	import MoveNameField from './MoveNameField.svelte';
	import { readShot, saveMove, freeMoveName } from '$lib/cameraMoveLibrary.js';

	let { sequence, item, onclose }: { sequence: string; item: string; onclose: () => void } = $props();

	let open = $state(true);
	let name = $state(freeMoveName('My move'));
	let error = $state('');
	let busy = $state(false);
	// svelte-ignore state_referenced_locally (the dialog is mounted for one shot)
	const shot = readShot(sequence, item);

	$effect(() => {
		if (!open) onclose();
	});

	async function save() {
		if (busy || 'error' in shot) return;
		busy = true;
		try {
			const r = await saveMove(shot.move, name);
			error = r.reason ?? '';
			if (r.ok) open = false;
		} finally {
			busy = false;
		}
	}
</script>

<ModalDialog title="Save as my move" bind:open width="sm">
	<div id="save-move" class="sm">
		{#if 'error' in shot}
			<p class="sm-hint" id="save-move-problem">{shot.error}</p>
			<div class="sm-actions"><Button id="save-move-close" text="Close" onclick={() => (open = false)} /></div>
		{:else}
			<p class="sm-hint" id="save-move-about">
				{shot.picked
					? `The move is kept around ${shot.about}, which you selected, and will fit the size of any object you use it on.`
					: `The move is kept around ${shot.about}, which the camera looks at. To use another object, select it before you save.`}
			</p>
			<MoveNameField id="save-move-name" label="Name of the move" bind:value={name} {error} onenter={save} />
			<div class="sm-actions">
				<Button variant="ghost" text="Cancel" onclick={() => (open = false)} />
				<Button id="save-move-save" variant="primary" text="Save" disabled={busy} onclick={save} />
			</div>
		{/if}
	</div>
</ModalDialog>

<style>
	.sm {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.sm-hint {
		margin: 0;
		color: var(--text-muted);
		font-size: var(--fs-desc);
	}
	.sm-actions {
		display: flex;
		justify-content: flex-end;
		gap: var(--space-2);
	}
</style>
