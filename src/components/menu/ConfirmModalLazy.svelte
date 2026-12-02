<script>
	// boot-diet-190 — THE CONFIRM DIALOG ON FIRST ASK (editor and /play). The dialog is fetched the first
	// time a question is asked and stays mounted after; on /play that also keeps ModalDialog and
	// WindowChrome out of the boot. ConfirmModal opens from the pending question, so mounting it with one
	// already pending shows that question as before (the asker awaits its answer either way).
	import { confirmDialog } from '$lib/confirmDialog';
	import { retryImport } from '$lib/chunkReload';

	const load = () => import('./ConfirmModal.svelte').catch((e) => retryImport(() => import('./ConfirmModal.svelte'), e));
	/** @param {any} error */
	const failed = (error) => (console.error('confirm dialog: it did not load', error), '');

	/** @type {ReturnType<typeof load> | null} */
	let dialog = $state(null);
	$effect(() => {
		if (!dialog && $confirmDialog) dialog = load();
	});
</script>

{#if dialog}
	{#await dialog then m}<m.default />{:catch error}{failed(error)}{/await}
{/if}
