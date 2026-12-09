<script>
	import { nodeDesignerOpen } from '../../stores/flowStore';
	import { saveNodeDef, deleteNodeDef, findNodeDef } from '$lib/customNodes';
	import ModalDialog from '../ui/ModalDialog.svelte';
	import CodeEditor from './CodeEditor.svelte';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';

	// Modal for creating/editing a custom node definition. Saving replicates
	// the def to every peer; existing instances re-render and re-run live.

	let name = '';
	let params = [];
	let code = '';
	let editingId = null;

	// (re)seed the form whenever the modal opens with a different def
	let seededFor = null;
	$: if ($nodeDesignerOpen && $nodeDesignerOpen !== seededFor) {
		seededFor = $nodeDesignerOpen;
		const def = $nodeDesignerOpen;
		if (def === 'new') {
			editingId = null;
			name = 'My node';
			params = [{ key: 'speed', kind: 'range', min: 0, max: 10, step: 0.1 }];
			code =
				'// object, base ({pos, rot, scale, visible}), data, time\n' +
				'// node controls arrive in data (data.speed here)\n' +
				'object.rotation.y = base.rot[1] + time * (data.speed ?? 1);\n';
		} else {
			editingId = def.id;
			name = def.name;
			params = (def.params ?? []).map((p) => ({ ...p, options: p.options ? [...p.options] : undefined }));
			code = def.code ?? '';
		}
	}
	$: if (!$nodeDesignerOpen) seededFor = null;

	function addParam() {
		params = [...params, { key: 'param' + (params.length + 1), kind: 'range', min: 0, max: 10, step: 0.1 }];
	}

	function removeParam(index) {
		params = params.filter((_, i) => i !== index);
	}

	function save() {
		if (!name.trim()) return;
		saveNodeDef({
			id: editingId ?? crypto.randomUUID(),
			name: name.trim(),
			params: params
				.filter((p) => p.key.trim())
				.map((p) =>
					p.kind === 'select'
						? { key: p.key.trim(), kind: 'select', options: (p.optionsText ?? (p.options ?? []).join(',')).split(',').map((s) => s.trim()).filter(Boolean) }
						: { key: p.key.trim(), kind: 'range', min: +p.min || 0, max: +p.max || 10, step: +p.step || 0.1 }
				),
			code: code,
			// FORM-23: an edit keeps the definition's version (a module may have shipped v2)
			...(editingId && findNodeDef(editingId)?.v ? { v: findNodeDef(editingId).v } : {})
		});
		nodeDesignerOpen.set(null);
	}

	function remove() {
		if (editingId) deleteNodeDef(editingId);
		nodeDesignerOpen.set(null);
	}
</script>

<ModalDialog open={!!$nodeDesignerOpen} modal width="md" title={editingId ? 'Edit node definition' : 'New custom node'} oncancel={() => nodeDesignerOpen.set(null)}>
	<div class="flex h-[70vh] flex-col gap-2 text-text">
		<label class="flex items-center gap-2 text-sm">
			Name
			<input class="flex-1 rounded-sm bg-surface-inset px-2 py-1" bind:value={name} placeholder="Wobble" />
		</label>

		<div class="text-sm">
			<div class="mb-1 flex items-center justify-between">
				<span>Controls</span>
				<button class="rounded-sm bg-surface-active px-2 text-xs hover:bg-border-strong" on:click={addParam}>+ add</button>
			</div>
			<div class="flex max-h-40 flex-col gap-1 overflow-y-auto" use:minimalScroll>
				{#each params as param, index}
					<div class="flex items-center gap-1 text-xs">
						<input class="w-24 rounded-sm bg-surface-inset px-1 py-0.5" bind:value={param.key} placeholder="key" aria-label="Parameter key" />
						<select class="rounded-sm bg-surface-inset px-1 py-0.5" bind:value={param.kind} aria-label="Parameter type">
							<option value="range">range</option>
							<option value="select">select</option>
						</select>
						{#if param.kind === 'range'}
							<input class="w-14 rounded-sm bg-surface-inset px-1 py-0.5" type="number" bind:value={param.min} placeholder="min" aria-label="Minimum" />
							<input class="w-14 rounded-sm bg-surface-inset px-1 py-0.5" type="number" bind:value={param.max} placeholder="max" aria-label="Maximum" />
							<input class="w-14 rounded-sm bg-surface-inset px-1 py-0.5" type="number" bind:value={param.step} placeholder="step" aria-label="Step" />
						{:else}
							<input
								class="flex-1 rounded-sm bg-surface-inset px-1 py-0.5"
								value={param.optionsText ?? (param.options ?? []).join(',')}
								on:input={(e) => (param.optionsText = e.currentTarget.value)}
								placeholder="red,green,blue"
								aria-label="Options, comma separated"
							/>
						{/if}
						<button class="rounded-sm bg-surface-active px-1 hover:bg-border-strong" title="Remove parameter" aria-label="Remove parameter" on:click={() => removeParam(index)}>✕</button>
					</div>
				{/each}
			</div>
		</div>

		<span class="text-sm">Code (object, base, data, time; controls arrive in data)</span>
		<div class="min-h-0 flex-1">
			<CodeEditor value={code} onChange={(c) => (code = c)} />
		</div>

		<div class="flex justify-between">
			{#if editingId}
				<button class="rounded-sm bg-danger px-3 py-1 text-on-danger" on:click={remove}>Delete definition</button>
			{:else}
				<span></span>
			{/if}
			<button class="rounded-sm bg-accent-fill px-3 py-1 text-on-accent hover:brightness-110" on:click={save}>Save for everyone</button>
		</div>
	</div>
</ModalDialog>
