<script lang="ts">
	import { keyLabel } from '$lib/keyLabel.js'; // mac-shortcut-labels: Cmd / Option on a Mac
	import Icon from '../ui/Icon.svelte';
	// Floating professional code editor (107): Explorer text files and the
	// custom-node definition editor share this window. Ctrl+S saves; the title
	// carries a dirty dot. Esc / ✕ close, prompting to save unsaved edits via an
	// in-window dialog (219). Closing calls the opener's onClose (218 refocus).
	import { textEditorTarget } from '$lib/fileWindows';
	import { dragWindow } from '$lib/dragWindow';
	import { focusStack } from '$lib/windowFocus';
	import CodeEditor from './CodeEditor.svelte';
	import { keyOf } from '$lib/keyOf';

	let code = $state('');
	let dirty = $state(false);
	let showSavePrompt = $state(false);
	let openedFor: any = null;

	$effect(() => {
		const target = $textEditorTarget;
		if (target && target !== openedFor) {
			openedFor = target;
			code = target.code;
			dirty = false;
			showSavePrompt = false;
		}
	});

	// 56 C13: a file shown READ-ONLY (a session volume's) has no Save and cannot get dirty
	const readOnly = $derived(!!($textEditorTarget as any)?.readOnly);
	function save() {
		if (readOnly) return;
		$textEditorTarget?.onSave?.(code);
		dirty = false;
	}
	function close() {
		showSavePrompt = false;
		$textEditorTarget?.onClose?.(); // 218: let the opener (Explorer) refocus
		textEditorTarget.set(null);
		openedFor = null;
	}
	// close, but ask first if there are unsaved edits (219)
	function requestClose() {
		if (dirty) showSavePrompt = true;
		else close();
	}
	function onKeydown(e: KeyboardEvent) {
		if ((e.ctrlKey || e.metaKey) && !e.shiftKey && keyOf(e) === 'S') {
			e.preventDefault();
			save();
		} else if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			if (showSavePrompt) showSavePrompt = false; // Esc cancels the prompt
			else requestClose();
		}
	}
</script>

{#if $textEditorTarget}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		id="text-editor-window"
		class="ui-panel tp-ui tp-window fixed flex flex-col overflow-hidden"
		use:dragWindow={{ key: 'textEditorWin', defaultRect: { left: 220, top: 110 }, resizable: true, minW: 360, minH: 240 }}
		use:focusStack
		style="z-index: var(--z-window); width: 620px; height: 440px"
		onkeydown={onKeydown}
	>
		<div class="ui-panel-header move-handle shrink-0 cursor-move select-none py-1.5">
			<span><Icon name="square-pen" size={16} class="mr-1" aria-hidden="true" />{$textEditorTarget.title}{dirty ? ' ●' : ''}</span>
			<span class="flex-1"></span>
			{#if readOnly}<span id="text-editor-readonly" class="text-xs text-text-muted">Read-only</span>{:else}
			<button
				id="text-editor-save"
				class="ui-button-quiet {dirty ? 'tp-dirty' : ''}"
				title={keyLabel('Save (Ctrl+S)')}
				onclick={save}><Icon name="save" size={16} class="mr-1" aria-hidden="true" />Save</button
			>{/if}
			<button class="ui-button-quiet" title="Close" aria-label="Close" onclick={requestClose}><Icon name="x" size={16} /></button>
		</div>
		<div class="min-h-0 flex-1 p-1.5">
			<CodeEditor
				value={code}
				{readOnly}
				onChange={(c) => {
					code = c;
					dirty = true;
				}}
			/>
		</div>

		<!-- 219: in-window unsaved-changes dialog (was a toast) -->
		{#if showSavePrompt}
			<!-- 113-consent: the app's own unsaved-changes question (inspect ui lists it, show dialog answers it) -->
			<div class="absolute inset-0 z-10 flex items-center justify-center bg-scrim" role="alertdialog" aria-modal="true" aria-labelledby="text-editor-save-title" data-ai-dialog="unsaved" data-file={$textEditorTarget.title}>
				<div class="ui-panel w-72 rounded-lg p-4 text-sm shadow-2xl">
					<p id="text-editor-save-title" class="mb-3 font-semibold text-text">Save changes to {$textEditorTarget.title}?</p>
					<p class="mb-4 text-xs text-text-muted">Your edits will be lost if you don't save them.</p>
					<div class="flex justify-end gap-2">
						<button
							id="text-editor-cancel"
							data-choice="cancel"
							class="ui-button-quiet"
							onclick={() => (showSavePrompt = false)}>Cancel</button
						>
						<button id="text-editor-discard" data-choice="discard" class="ui-button-quiet text-warn-text" onclick={close}
							>Don't save</button
						>
						<button
							id="text-editor-savenclose"
							data-choice="save"
							class="ui-button-quiet bg-accent-fill text-on-accent"
							onclick={() => {
								save();
								close();
							}}>Save</button
						>
					</div>
				</div>
			</div>
		{/if}
	</div>
{/if}
