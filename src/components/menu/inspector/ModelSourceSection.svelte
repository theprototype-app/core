<script>
	// 59 T1/T2/T7a — Inspector ▸ Model: replace this object's model from a file, take it to Blender
	// (or any glTF tool) and back, and — while a saved file is watched — say so with its toggle.
	// The rows only START things: the replace / export / watch live in their modules, reached by a
	// dynamic import so none of it is in the boot graph.
	import Section from '../../ui/Section.svelte';
	import UiButton from '../../ui/Button.svelte';
	import { watchedModels } from '$lib/modelWatch';
	import { moduleObjectActions, objectActionsFor, runModuleCallback } from '$lib/moduleWorldItems.js';
	import { sceneRevision } from '../../../stores/sceneStore';

	/** @type {{ object: any, locked?: boolean }} */
	let { object, locked = false } = $props();

	const watch = $derived(object ? $watchedModels[object.uuid] : null);
	// a module's buttons for this object (api.registerObjectAction with where 'inspector' / 'both':
	// e.g. "Edit recipe" on a part the module placed); re-read when the scene changes (a rebuild)
	const moduleButtons = $derived.by(() => {
		void $sceneRevision;
		return object ? objectActionsFor($moduleObjectActions, object.uuid, 'inspector') : [];
	});
</script>

<Section variant="panel" label="Model" aliases={['Replace model', 'Edit in Blender', 'Reimport', 'Reload']}>
	<div id="model-source-section" class="flex flex-wrap gap-1">
		<UiButton
			id="model-source-replace"
			size="sm"
			variant="outline"
			icon="folder-input"
			disabled={locked}
			title="Pick a model file. This object keeps its place, name, links, flows, physics and behaviours (one undo)"
			onclick={() => import('$lib/modelReplace').then((m) => m.pickReplacementFile(object.uuid))}>Replace model…</UiButton
		>
		<UiButton
			id="model-source-blender"
			size="sm"
			variant="outline"
			icon="external-link"
			title="Download it as a .glb to edit in Blender (or any glTF tool), then drop the exported file back"
			onclick={() => import('$lib/editInBlender').then((m) => m.editInBlender(object.uuid))}>Edit in Blender…</UiButton
		>
		{#each moduleButtons as a (a.key)}
			<UiButton
				id={'model-module-' + a.key.replace(/[^a-z0-9-]/gi, '-')}
				size="sm"
				variant="outline"
				icon={a.icon || 'box'}
				disabled={locked}
				title={a.tooltip || a.label}
				onclick={() => runModuleCallback(a.label, a.open, object.uuid)}>{a.label}</UiButton
			>
		{/each}
	</div>
	{#if watch}
		<div id="model-source-watch" class="mt-1 flex flex-wrap items-center gap-2 text-xs">
			<span class="min-w-0 truncate text-text-muted" title={watch.fileName}>Watching <b>{watch.fileName}</b></span>
			<label class="flex items-center gap-1">
				<input
					id="model-source-auto"
					type="checkbox"
					class="tp-check"
					checked={watch.auto}
					onchange={(e) => {
						const on = e.currentTarget.checked;
						import('$lib/modelWatch').then((m) => m.setAutoReload(object.uuid, on));
					}}
				/>
				Reload automatically
			</label>
			<UiButton
				id="model-source-unwatch"
				size="sm"
				variant="ghost"
				onclick={() => import('$lib/modelWatch').then((m) => m.stopWatching(object.uuid))}>Stop</UiButton
			>
		</div>
	{/if}
</Section>
