<script>
	import { nodeDesignerOpen } from '../../stores/flowStore';
	import { get } from 'svelte/store';
	import { findNodeAnyGraph } from '../../stores/flowStore';
	import { setNodeData } from '$lib/nodesHandler';
	import { pruneScriptEdges } from '$lib/scriptSockets';
	import { ensureCodeNodes } from '$lib/nodes/library/libraryState.js';
	import ModalDialog from '../ui/ModalDialog.svelte';
	import CodeEditor from './CodeEditor.svelte';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';

	// NODE-06: the form of ONE custom node. A custom node is a code node whose node({...}) module
	// keeps its `controls`; Save writes that module back to the node (an ordinary replicated node
	// edit, one undo step). Opened with { nodeId } to edit, or { create: (name, code) => void } for a new one.

	let name = '';
	let params = [];
	let code = '';
	let editingId = null;
	// the module was rewritten by hand: its form is gone, the code editor is its editor
	let byHand = false;
	// the code editor is keyed on this, so a form that arrives late (the lazy chunk) shows
	let ready = 0;

	// (re)seed the form whenever the modal opens on another node (or on a new one)
	let seededFor = null;
	$: if ($nodeDesignerOpen && $nodeDesignerOpen !== seededFor) {
		seededFor = $nodeDesignerOpen;
		const def = $nodeDesignerOpen;
		byHand = false;
		if (def.nodeId) {
			editingId = def.nodeId;
			const node = findNodeAnyGraph((n) => n.id === def.nodeId)?.node;
			const text = node?.data?.code ?? '';
			name = node?.data?.label ?? 'My node';
			params = [];
			code = '';
			ensureCodeNodes().then((m) => {
				if (seededFor !== def) return;
				const parts = m.customModuleParts(text);
				if (!parts) return void (byHand = true);
				name = node?.data?.label || parts.name;
				params = parts.params.map((p) => ({ ...p, options: p.options ? [...p.options] : undefined }));
				code = parts.code;
				ready += 1;
			});
		} else {
			editingId = null;
			name = 'My node';
			params = [{ key: 'speed', kind: 'range', min: 0, max: 10, step: 0.1 }];
			code =
				'// object, base ({pos, rot, scale, visible}), data, time\n' +
				'// node controls arrive in data (data.speed here)\n' +
				'object.rotation.y = base.rot[1] + time * (data.speed ?? 1);\n';
		}
	}
	$: if (!$nodeDesignerOpen) seededFor = null;

	function addParam() {
		params = [...params, { key: 'param' + (params.length + 1), kind: 'range', min: 0, max: 10, step: 0.1 }];
	}

	function removeParam(index) {
		params = params.filter((_, i) => i !== index);
	}

	async function save() {
		if (!name.trim() || byHand) return;
		const target = $nodeDesignerOpen;
		const m = await ensureCodeNodes();
		const text = m.customModuleText({
			name: name.trim(),
			params: params
				.filter((p) => p.key.trim())
				.map((p) =>
					p.kind === 'select'
						? { key: p.key.trim(), kind: 'select', options: (p.optionsText ?? (p.options ?? []).join(',')).split(',').map((s) => s.trim()).filter(Boolean) }
						: { key: p.key.trim(), kind: 'range', min: +p.min || 0, max: +p.max || 10, step: +p.step || 0.1 }
				),
			code: code
		});
		if (target?.nodeId) {
			const found = findNodeAnyGraph((n) => n.id === target.nodeId);
			if (!found) return void nodeDesignerOpen.set(null); // deleted meanwhile (a peer, an undo)
			setNodeData(target.nodeId, { code: text, label: name.trim() }, found.graphId);
			// a wire into a control this save removed (or made a select) goes, on every peer
			pruneScriptEdges(target.nodeId, found.graphId, { ...found.node.data, code: text, label: name.trim() });
		}
		else target?.create?.(name.trim(), text);
		nodeDesignerOpen.set(null);
	}
</script>

<ModalDialog open={!!$nodeDesignerOpen} modal width="md" title={editingId ? 'Edit custom node' : 'New custom node'} oncancel={() => nodeDesignerOpen.set(null)}>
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
			{#key ready}
				<CodeEditor value={code} onChange={(c) => (code = c)} />
			{/key}
		</div>

		<div class="flex items-center justify-between gap-2">
			<span class="designer-note text-xs text-ink-warn">{byHand ? 'This node was rewritten in the code editor. Edit it there.' : ''}</span>
			<button class="designer-save rounded-sm bg-accent-fill px-3 py-1 text-on-accent hover:brightness-110 disabled:opacity-50" disabled={byHand} on:click={save}>Save</button>
		</div>
	</div>
</ModalDialog>
