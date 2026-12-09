<script>
	// boot-diet-190 — THE CONFIRM DIALOG ON FIRST ASK (editor and /play). The dialog is fetched the first
	// time a question is asked and stays mounted after; on /play that also keeps ModalDialog and
	// WindowChrome out of the boot. ConfirmModal opens from the pending question, so mounting it with one
	// already pending shows that question as before (the asker awaits its answer either way).
	import { confirmDialog, resolveConfirm } from '$lib/confirmDialog';
	import { retryImport } from '$lib/chunkReload';

	// boot-diet-190-fix C1: a chunk that fails after the retry must not leave the question dangling: the asker
	// gets false (the cancel path, nothing done) and the next question tries the load again.
	const load = () =>
		import('./ConfirmModal.svelte')
			.catch((e) => retryImport(() => import('./ConfirmModal.svelte'), e))
			.catch((error) => {
				console.error('confirm dialog: it did not load', error);
				dialog = null;
				resolveConfirm(false);
				return null;
			});

	/** @type {ReturnType<typeof load> | null} */
	let dialog = $state(null);
	$effect(() => {
		if (!dialog && $confirmDialog) dialog = load();
	});
</script>

{#if dialog}
	{#await dialog then m}{#if m}<m.default />{/if}{/await}
{/if}
