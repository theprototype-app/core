<script lang="ts">
	// CAMERA MOVE: how long, which easing, how far round, then one press on the move. It makes the shot at the
	// Timeline's playhead ($lib/cameraMoveRun.js) and closes. MY MOVES are the person's own, saved from a shot
	// ($lib/cameraMoveLibrary.js): a saved move has its own path and timing, so the angle and the easing sit with the
	// ready moves they belong to and only the length is shared. Mounted only while open (TimelineEditor), so the
	// geometry and the key tools stay out of the editor's own file.
	import ModalDialog from '../ui/ModalDialog.svelte';
	import Button from '../ui/Button.svelte';
	import Segmented from '../ui/Segmented.svelte';
	import SettingRow from '../ui/SettingRow.svelte';
	import SliderRow from '../ui/SliderRow.svelte';
	import { onMount, tick } from 'svelte';
	import MoveNameField from './MoveNameField.svelte';
	import { addCameraMove, addSavedMove, moveSubjects } from '$lib/cameraMoveRun.js';
	import { movesIn, loadMove, renameMove, deleteMove } from '$lib/cameraMoveLibrary.js';
	import { explorerItems, loadExplorer } from '$lib/explorer';
	import { showToast } from '../../stores/appStore';
	import { selectedObjects, objectsGroup } from '../../stores/sceneStore';

	let { playhead = 0, onclose, ondone }: { playhead?: number; onclose: () => void; ondone: (end: number) => void } = $props();

	const MOVES = [
		{ move: 'push in', id: 'push-in', name: 'Push in', title: 'Move towards it' },
		{ move: 'pull out', id: 'pull-back', name: 'Pull back', title: 'Move away from it' },
		{ move: 'orbit', id: 'orbit', name: 'Orbit', title: 'Circle around it' },
		{ move: 'rise up', id: 'rise-up', name: 'Rise up', title: 'Go up and keep looking at it' },
		{ move: 'follow', id: 'follow', name: 'Follow', title: 'Travel with it' }
	];
	const EASES = [
		{ value: 'ease-in-out', label: 'Smooth' },
		{ value: 'linear', label: 'Linear' },
		{ value: 'ease-in', label: 'Ease in' },
		{ value: 'ease-out', label: 'Ease out' }
	];

	let open = $state(true);
	let length = $state(5);
	let ease = $state('ease-in-out');
	let angle = $state(360);
	let busy = $state(false);

	const picked = $derived.by(() => {
		void $selectedObjects;
		void $objectsGroup;
		return moveSubjects().picked;
	});
	const about = $derived(picked.length > 1 ? picked.length + ' selected objects' : picked.length ? picked[0].name || 'the selected object' : 'the whole scene');

	$effect(() => {
		if (!open) onclose();
	});

	const mine = $derived(movesIn($explorerItems as any[]));
	/** the move whose name is being typed over */
	let renaming = $state<{ id: string; name: string; error: string } | null>(null);
	onMount(() => void loadExplorer());

	function commitRename() {
		if (!renaming) return;
		const r = renameMove(renaming.id, renaming.name);
		if (r.reason) renaming.error = r.reason;
		else endRename();
	}
	function endRename() {
		renaming = null;
		void keepFocus();
	}

	let body = $state<HTMLElement>();
	/** the button that was pressed is gone with its row: focus stays in the dialog, so Escape and Tab still work */
	async function keepFocus() {
		await tick();
		if (body && !body.contains(document.activeElement)) body.focus({ preventScroll: true });
	}
	// deleted here, by a peer or from the Explorer
	$effect(() => {
		void mine.length;
		if (document.activeElement === document.body) void keepFocus();
	});

	async function add(what: () => Promise<{ end: number } | null>) {
		if (busy) return;
		busy = true;
		try {
			const made = await what();
			if (!made) return;
			ondone(made.end);
			open = false;
		} finally {
			busy = false;
			// a button that was off while it worked has lost the focus
			void keepFocus();
		}
	}
	const make = (move: string) => add(() => addCameraMove({ move, duration: length, ease, angle, t: playhead }));
	const makeMine = (m: { id: string; name: string }) =>
		add(async () => {
			const r = await loadMove(m.id);
			if ('move' in r) return addSavedMove({ name: m.name, move: r.move, duration: length, t: playhead });
			showToast(r.error);
			return null;
		});
</script>

<ModalDialog title="Camera move" bind:open width="sm">
	<div id="camera-move" class="cm" bind:this={body} tabindex="-1">
		<p class="cm-hint">Frames {about}, from the side you see now. The shot goes in at the playhead.</p>
		<SliderRow label="Length (s)" id="camera-move-length" value={length} min={0.5} max={30} step={0.5} decimals={1} onchange={(v) => (length = v)} />
		<h3 class="cm-title">Ready moves</h3>
		<SliderRow label="Orbit angle (°)" id="camera-move-angle" value={angle} min={-360} max={360} step={15} decimals={0} onchange={(v) => (angle = v)} />
		<SettingRow label="Easing" wide stack>
			<Segmented id="camera-move-ease" label="Easing" options={EASES} bind:value={ease} full />
		</SettingRow>
		<div class="cm-moves" role="group" aria-label="Ready moves">
			{#each MOVES as m (m.id)}
				<Button
					id="camera-move-{m.id}"
					text={m.name}
					title={m.move === 'follow' && !picked.length ? 'Select an object to follow' : m.title}
					disabled={busy || (m.move === 'follow' && !picked.length)}
					onclick={() => make(m.move)}
				/>
			{/each}
		</div>
		<h3 class="cm-title">My moves</h3>
		{#if mine.length}
			<p class="cm-hint">These keep their own path and easing. Only the length above changes them.</p>
			<ul class="cm-mine" id="camera-move-mine">
				{#each mine as m (m.id)}
					<li class="cm-row" data-move={m.name}>
						{#if renaming?.id === m.id}
							<MoveNameField id="camera-move-rename" label="New name for {m.name}" bind:value={renaming.name} error={renaming.error} onenter={commitRename} onescape={endRename} />
							<Button variant="icon" icon="check" label="Save the name" title="Save the name" onclick={commitRename} />
							<Button variant="icon" icon="x" label="Keep the old name" title="Keep the old name" onclick={endRename} />
						{:else}
							<div class="cm-use"><Button full title={m.name} disabled={busy} data-use={m.name} onclick={() => makeMine(m)}><span class="cm-name">{m.name}</span></Button></div>
							<Button variant="icon" icon="pencil" label="Rename {m.name}" title="Rename" onclick={() => (renaming = { id: m.id, name: m.name, error: '' })} />
							<Button variant="icon" icon="trash-2" label="Delete {m.name}" title="Delete" onclick={() => deleteMove(m.id, m.name)} />
						{/if}
					</li>
				{/each}
			</ul>
		{:else}
			<p class="cm-hint" id="camera-move-none">Animate a camera on the Timeline, pick its shot and press Save as my move. It shows up here.</p>
		{/if}
	</div>
</ModalDialog>

<style>
	.cm {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.cm:focus {
		outline: none;
	}
	.cm-hint {
		margin: 0;
		color: var(--text-muted);
		font-size: var(--fs-desc);
	}
	.cm-title {
		margin: var(--space-1) 0 0;
		color: var(--text);
		font-size: var(--fs-body);
		font-weight: 600;
	}
	.cm-mine {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.cm-row {
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}
	.cm-row > :global(button) {
		flex: none;
		min-width: var(--icon-button);
	}
	.cm-use {
		flex: 1 1 auto;
		min-width: 0;
	}
	.cm-name {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		line-height: 1.4;
	}
	.cm-moves {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
		gap: var(--space-2);
	}
</style>
