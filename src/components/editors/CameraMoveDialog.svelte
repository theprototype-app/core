<script lang="ts">
	// CAMERA MOVE: how long, which easing, how far round, then one press on the move. It makes the shot at the
	// Timeline's playhead ($lib/cameraMoveRun.js) and closes. Mounted only while open (TimelineEditor), so the
	// geometry and the key tools stay out of the editor's own file.
	import ModalDialog from '../ui/ModalDialog.svelte';
	import Button from '../ui/Button.svelte';
	import Segmented from '../ui/Segmented.svelte';
	import SettingRow from '../ui/SettingRow.svelte';
	import SliderRow from '../ui/SliderRow.svelte';
	import { addCameraMove, moveSubjects } from '$lib/cameraMoveRun.js';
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

	async function make(move: string) {
		if (busy) return;
		busy = true;
		try {
			const made = await addCameraMove({ move, duration: length, ease, angle, t: playhead });
			if (!made) return;
			ondone(made.end);
			open = false;
		} finally {
			busy = false;
		}
	}
</script>

<ModalDialog title="Camera move" bind:open width="sm">
	<div id="camera-move" class="cm">
		<p class="cm-hint">Frames {about}, from the side you see now. The shot goes in at the playhead.</p>
		<SliderRow label="Length (s)" id="camera-move-length" value={length} min={0.5} max={30} step={0.5} decimals={1} onchange={(v) => (length = v)} />
		<SliderRow label="Orbit angle (°)" id="camera-move-angle" value={angle} min={-360} max={360} step={15} decimals={0} onchange={(v) => (angle = v)} />
		<SettingRow label="Easing" wide stack>
			<Segmented id="camera-move-ease" label="Easing" options={EASES} bind:value={ease} full />
		</SettingRow>
		<div class="cm-moves" role="group" aria-label="Camera moves">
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
	</div>
</ModalDialog>

<style>
	.cm {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
	}
	.cm-hint {
		margin: 0;
		color: var(--text-muted);
		font-size: var(--fs-desc);
	}
	.cm-moves {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
		gap: var(--space-2);
	}
</style>
