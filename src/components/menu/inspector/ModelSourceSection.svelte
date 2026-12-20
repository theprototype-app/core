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
	import SliderRow from '../../ui/SliderRow.svelte';
	import { moduleObjectControls, objectControlsFor } from '$lib/moduleWorldItems.js';
	import {
		moduleHandlesOn,
		startModuleHandles,
		stopModuleHandles,
		controlsBlocked,
		commitModuleControl
	} from '$lib/moduleHandles.js';
	import { simulating } from '$lib/physics';
	import { lockedObjects } from '../../../stores/sceneStore';
	import { onDestroy } from 'svelte';

	/** @type {{ object: any, locked?: boolean }} */
	let { object, locked = false } = $props();

	const watch = $derived(object ? $watchedModels[object.uuid] : null);
	// a module's buttons for this object (api.registerObjectAction with where 'inspector' / 'both':
	// e.g. "Edit recipe" on a part the module placed); re-read when the scene changes (a rebuild)
	const moduleButtons = $derived.by(() => {
		void $sceneRevision;
		return object ? objectActionsFor($moduleObjectActions, object.uuid, 'inspector') : [];
	});
	// 99-sculpt: a module's sliders / toggles / buttons for this object (api.registerObjectControls),
	// grouped (Parametric modelling: one card per recipe step), and its viewport handles
	const controls = $derived.by(() => {
		void $sceneRevision;
		return object ? objectControlsFor($moduleObjectControls, object.uuid) : [];
	});
	const hasHandles = $derived(controls.some((c) => c.handles.length > 0));
	/** @param {import('$lib/moduleWorldItems.js').ControlRow[]} rows */
	const groupsOf = (rows) => {
		/** @type {{name: string, rows: typeof rows}[]} */ const out = [];
		for (const r of rows) {
			const last = out[out.length - 1];
			if (last && last.name === r.group) last.rows.push(r);
			else out.push({ name: r.group, rows: [r] });
		}
		return out;
	};
	// a slider previews on every move and commits once it rests (one undo step per drag)
	/** @type {ReturnType<typeof setTimeout> | null} */ let commitTimer = null;
	/** @type {null | (() => void)} */ let pendingCommit = null;
	const flush = () => {
		if (commitTimer) clearTimeout(commitTimer);
		commitTimer = null;
		const run = pendingCommit;
		pendingCommit = null;
		run?.();
	};
	// a viewer, another person's hold or a running simulation: the module's controls change nothing
	const blocked = $derived.by(() => {
		void $sceneRevision;
		void $lockedObjects;
		void $simulating;
		return controlsBlocked(object);
	});
	const off = $derived(locked || !!blocked);
	/** @type {{key: string, start: any} | null} */ let pendingStart = null;
	/** @param {any} entry @param {string} uuid @param {string} key @param {any} value @param {any} start @param {string} label */
	const commitNow = (entry, uuid, key, value, start, label) => {
		const why = controlsBlocked(object?.uuid === uuid ? object : null);
		const undo = () => entry.preview?.(uuid, key, start);
		if (why) {
			try {
				undo();
			} catch {
				/* the module's preview */
			}
			return;
		}
		void commitModuleControl(uuid, label, () => entry.commit(uuid, key, value), start === undefined ? undefined : undo);
	};
	/** @param {any} entry @param {any} row @param {any} value @param {boolean} [rest] */
	function setControl(entry, row, value, rest = false) {
		if (off) return; // a viewer (or a locked object) changes nothing, not even locally
		const uuid = object.uuid;
		const key = row.key;
		if (rest) {
			try {
				entry.preview?.(uuid, key, value);
			} catch (e) {
				console.warn('[module] control preview failed', e);
			}
			/** @type {any} */ let start = row.value;
			if (pendingStart && pendingStart.key === key) start = pendingStart.start;
			else {
				flush(); // another slider's waiting commit goes first
				pendingStart = { key, start };
			}
			if (pendingCommit && commitTimer) clearTimeout(commitTimer);
			pendingCommit = () => {
				pendingStart = null;
				commitNow(entry, uuid, key, value, start, row.label);
			};
			commitTimer = setTimeout(flush, 450);
			return;
		}
		flush();
		commitNow(entry, uuid, key, value, undefined, row.label);
	}
	// the handles belong to one object: another selection (or closing the Inspector) hides them
	$effect(() => {
		const uuid = object?.uuid;
		if ($moduleHandlesOn && $moduleHandlesOn !== uuid) stopModuleHandles();
	});
	onDestroy(() => {
		flush();
		stopModuleHandles();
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
				disabled={off}
				title={a.tooltip || a.label}
				onclick={() => runModuleCallback(a.label, a.open, object.uuid)}>{a.label}</UiButton
			>
		{/each}
	</div>
	{#if controls.length && blocked}
		<p id="model-controls-blocked" class="mt-1 text-xs text-text-muted">Not editable now: {blocked}.</p>
	{/if}
	{#each controls as c (c.entry.key)}
		<div class="model-module-controls mt-1" data-module-controls={c.entry.key}>
			{#if c.handles.length}
				<UiButton
					id="model-module-handles"
					size="sm"
					variant={$moduleHandlesOn === object.uuid ? 'primary' : 'outline'}
					icon="move"
					disabled={off}
					title="Show drag handles on the object in the viewport: drag one to change its number (Esc puts it back)"
					onclick={() => ($moduleHandlesOn === object.uuid ? stopModuleHandles() : startModuleHandles(object.uuid))}
					>{$moduleHandlesOn === object.uuid ? 'Hide handles' : 'Handles'}</UiButton
				>
			{/if}
			{#each groupsOf(c.rows) as g, gi (gi + ':' + g.name)}
				<div class="model-control-group mt-1 rounded border border-border p-1" data-group={g.name}>
					{#if g.name || g.rows.some((r) => r.kind === 'button')}
						<div class="flex flex-wrap items-center gap-1 text-xs">
							{#if g.name}<span class="min-w-0 flex-1 truncate font-medium">{g.name}</span>{/if}
							{#each g.rows.filter((r) => r.kind === 'button') as r (r.key)}
								<UiButton
									size="sm"
									variant="ghost"
									icon={r.icon || undefined}
									disabled={off}
									title={r.tooltip || r.label}
									aria-label={r.label}
									data-control-key={r.key}
									onclick={() => setControl(c.entry, r, true)}>{r.icon ? '' : r.label}</UiButton
								>
							{/each}
						</div>
					{/if}
					{#each g.rows.filter((r) => r.kind !== 'button') as r (r.key)}
						{#if r.kind === 'range'}
							<SliderRow
								label={r.label}
								value={r.value}
								min={r.min}
								max={r.max}
								step={r.step}
								id={'model-control-' + r.key.replace(/[^a-z0-9-]/gi, '-')}
								onchange={(v) => !off && setControl(c.entry, r, v, true)}
							/>
						{:else}
							<label class="flex items-center gap-1 text-xs" title={r.tooltip || r.label}>
								<input
									type="checkbox"
									class="tp-check"
									checked={!!r.value}
									disabled={off}
									data-control-key={r.key}
									onchange={(e) => setControl(c.entry, r, e.currentTarget.checked)}
								/>
								{r.label}
							</label>
						{/if}
					{/each}
				</div>
			{/each}
		</div>
	{/each}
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
