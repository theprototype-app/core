<script lang="ts">
	import { Handle, Position, type NodeProps } from '@xyflow/svelte';
	import Socket from './Socket.svelte';
	import NodeWrapper from './NodeWrapper.svelte';
	import { setNodeData } from '$lib/nodesHandler';
	import { findNodeSpec } from '$lib/nodeCatalog';
	import { nodeDocsReady, nodeNoteOrLoad } from '$lib/nodeDocsLazy.js';
	import { flowEdges, flowValues } from '../../../stores/flowStore';
	import { moduleInputHandles } from '$lib/moduleNodeIO';
	import { moduleNodeGroups } from '$lib/moduleSDK';
	import { activeGraphId, SCENE_GRAPH } from '../../../stores/flowStore';
	import { objectsGroup, sceneRevision } from '../../../stores/sceneStore';
	import { normalizeLattice } from '$lib/lattice/latticeCore.js';

	type $$Props = NodeProps;
	export let id: string;
	export let data: any;

	// 111 deform-motion: a `form` param picks one of the target's saved forms (the wired / named object, else the
	// graph's owner); 'rest' is always there, and a value no longer on the object stays listed so it is not lost
	const formsOf = (d: any, graph: string, group: any, _rev: number): string[] => {
		const uuid = typeof d.object === 'string' && d.object ? d.object : graph && graph !== SCENE_GRAPH ? graph : '';
		const o = uuid && group ? group.getObjectByProperty('uuid', uuid) : null;
		const lat = o?.userData?.lattice ? normalizeLattice(o.userData.lattice) : null;
		const names = ['rest', ...Object.keys(lat?.forms ?? {})];
		const now = String(d.form ?? 'rest');
		return names.includes(now) ? names : [...names, now];
	};
	$: formChoices = formsOf(data, $activeGraphId, $objectsGroup, $sceneRevision);
	// Controls are described by the catalog spec for this node type
	$: spec = findNodeSpec(data.type);
	$: note = spec?.note ?? nodeNoteOrLoad(data.type, $nodeDocsReady);
	// One-way flow: render from data, write through setNodeData (replicates to peers)

	// A1: range params keep their sockets exactly where they were; a module's
	// declared inputs follow. Without a socket a declared input is unwirable.
	// $moduleNodeGroups is read purely as a DEPENDENCY: moduleInputHandles is a
	// plain object lookup, so a module installed AFTER this card mounted would
	// otherwise never grow its sockets (the non-reactive-registry family).
	$: rangeKeys = (spec?.params ?? []).filter((pr: any) => pr.kind === 'range').map((pr: any) => pr.key);
	// `_groups` is the dependency, not an argument: the registry is a plain object,
	// so the store read is the only thing that can re-run this.
	const declaredHandles = (type: string, _groups: any[]): string[] => moduleInputHandles(type);
	$: targetHandles = [
		...rangeKeys,
		...declaredHandles(data.type, $moduleNodeGroups).filter((h: string) => !rangeKeys.includes(h))
	];

	// A WIRED param shows the incoming live value instead of its slider — the
	// manual value is overridden anyway (resolveInputs). Free to render: the
	// runtime already publishes every value node's output into flowValues ~6/s
	// for the card readouts, so this is a lookup, not a new evaluation.
	$: wiredSource = (key: string) =>
		($flowEdges as any[]).find((e) => e.target === id && e.targetHandle === key)?.source ?? null;
	// 37 (R6): the live value ON THAT WIRE — a handle-map source (the Switcher multiplexer, a
	// Sequence) is read through the edge's own source handle, the runtime's unwrapHandle rule
	$: wiredLive = (key: string, values: Record<string, any>) => {
		const e = ($flowEdges as any[]).find((x) => x.target === id && x.targetHandle === key);
		const v = e ? values[e.source] : undefined;
		if (v && typeof v === 'object' && v.__handles && (e.sourceHandle || '__default' in v)) return e.sourceHandle ? v.__handles[e.sourceHandle] : v.__default;
		return v;
	};
	// 92-input GC4: a param may show only for some values of another (`showIf: {camera: ['third']}`) — a WIRED
	// one always shows, so its edge never loses its handle — and an unset one reads its default from
	// `defaultsBy` (the view's own default, the number in force) before the plain `defaults`
	$: shown = (param: any, d: any) =>
		!param.showIf ||
		!!wiredSource(param.key) ||
		Object.entries(param.showIf).every(([k, vals]: [string, any]) => (vals as string[]).includes(String(d[k] ?? spec?.defaults?.[k])))
	$: dflt = (key: string, d: any) => {
		for (const [k, table] of Object.entries(spec?.defaultsBy ?? {}) as [string, any][]) {
			const v = table?.[String(d[k] ?? spec?.defaults?.[k])]?.[key]
			if (v !== undefined) return v
		}
		return spec?.defaults?.[key]
	}
	function fmt(v: any) {
		if (v === undefined || v === null) return '…';
		if (typeof v === 'number') return (+v).toFixed(2);
		if (Array.isArray(v)) return v.map((n) => (+n).toFixed(1)).join(', ');
		// 21-E4: a multi-output source (Sequence, the objectflow shape) publishes a
		// HANDLE MAP — name whichever handles are live, or String() renders the
		// unmistakable "[object Object]" into the wired-value readout
		if (typeof v === 'object' && v.__handles)
			return (
				Object.keys(v.__handles)
					.filter((k) => v.__handles[k])
					.join(' ') || '—'
			);
		return String(v);
	}
</script>

<NodeWrapper type={data.type} label={data.label}>
	<Socket kind="source" nodeType={data.type} position={Position.Right} />
	<!-- 133: a value input handle per numeric param (Number/Math/... drive it)
	     A1: plus one per input a MODULE declared that has no range param of its own
	     (an event trigger, an object target) — appended AFTER the range sockets so
	     every existing node's handle positions are byte-unchanged.
	     21-B B6: a spec that declares `inputs` opts out of the whole pixel-offset
	     scheme and renders LABELLED ROWS below instead — two stacks of absolutely
	     positioned handles on one card stop agreeing with the rows they name. -->
	{#if !spec?.inputs}
		{#each targetHandles as handle, i}
			<Socket kind="target" nodeType={data.type} position={Position.Left} id={handle} style={`top: ${34 + i * 38}px`} />
		{/each}
	{/if}
	<div class="flex w-full flex-col gap-1">
		<!-- B6: NAMED sockets declared by the catalog spec (trigger, force, target…)
		     as LABELLED ROWS, the ObjectFlowNode pattern: the handle sits in a
		     relative wrapper whose `-mx-3 px-3` cancels the card padding, so the dot
		     lands ON the card edge, centred on its own label. A bare dot at a
		     computed offset said nothing about what to wire into it, and two stacks
		     of absolute handles on one card stopped lining up with their rows. -->
		{#each spec?.inputs ?? [] as key (key)}
			<div class="relative -mx-3 flex h-5 items-center px-3">
				<Socket kind="target" nodeType={data.type} position={Position.Left} id={key} style="top: 50%;" />
				<span class="max-w-full truncate text-[10px] text-text-2" title={key}>
					{spec?.inputLabels?.[key] ?? key}
				</span>
			</div>
		{/each}
		{#if spec?.params}
			{#each spec.params as param}
				{#if shown(param, data)}
				<label class="relative flex flex-col" class:-mx-3={!!spec?.inputs} class:px-3={!!spec?.inputs}>
					{#if spec?.inputs && param.kind === 'range'}
						<!-- the row owns its handle here, so it cannot drift from its label -->
						<Socket kind="target" nodeType={data.type} position={Position.Left} id={param.key} style="top: 10px;" />
					{/if}
					<span class="flex justify-between">
						<span title={param.key}>{param.label ?? param.key}</span>
						{#if param.kind === 'range' && !wiredSource(param.key)}
							<span>{data[param.key] ?? dflt(param.key, data)}</span>
						{/if}
					</span>
					{#if param.kind === 'range' && wiredSource(param.key)}
						<!-- wired: the incoming value drives this param — show it live -->
						<span class="wired-value rounded-sm bg-surface-inset px-1.5 py-0.5 font-mono text-[11px] text-accent-text" title="Driven by the wired input">
							◈ {fmt(wiredLive(param.key, $flowValues))}
						</span>
					{:else if param.kind === 'range'}
						<input
							class="nodrag nopan accent-accent"
							type="range"
							min={param.min}
							max={param.max}
							step={param.step}
							value={data[param.key] ?? dflt(param.key, data)}
							on:input={(e) => setNodeData(id, { [param.key]: +e.currentTarget.value })}
						/>
					{:else if param.kind === 'toggle'}
						<!-- CL-C: boolean param (checkbox) -->
						<span class="nodrag nopan flex items-center gap-1.5">
							<input
								type="checkbox"
								checked={!!(data[param.key] ?? dflt(param.key, data))}
								on:change={(e) => setNodeData(id, { [param.key]: e.currentTarget.checked })}
							/>
						</span>
					{:else if param.kind === 'text'}
						<!-- A1: free text. `change` (commit/blur), NOT `input` — setNodeData
						     replicates the whole node, so per-keystroke = one message each. -->
						<input
							class="nodrag nopan w-full rounded-sm bg-surface-inset px-1.5 py-0.5 font-mono text-[11px]"
							type="text"
							placeholder={param.placeholder ?? ''}
							maxlength={param.maxLength ?? null}
							value={data[param.key] ?? dflt(param.key, data) ?? ''}
							on:change={(e) => setNodeData(id, { [param.key]: e.currentTarget.value })}
						/>
					{:else if param.kind === 'code'}
						<!-- 92-dialogue: several lines of text (a Dialogue script), committed on change like text -->
						<textarea
							class="nodrag nopan nowheel w-full rounded-sm bg-surface-inset px-1.5 py-0.5 font-mono text-[11px]"
							rows="6"
							spellcheck="false"
							value={data[param.key] ?? spec.defaults[param.key] ?? ''}
							on:change={(e) => setNodeData(id, { [param.key]: e.currentTarget.value })}
						></textarea>
					{:else if param.kind === 'form'}
						<select
							class="nodrag nopan"
							aria-label="Form"
							title={formChoices.length > 1 ? 'One of the object\'s saved forms (Inspector > Deform)' : 'The object has no saved forms yet: save one in Inspector > Deform'}
							value={data[param.key] ?? dflt(param.key, data)}
							on:change={(e) => setNodeData(id, { [param.key]: e.currentTarget.value })}
						>
							{#each formChoices as option}
								<option value={option}>{option}</option>
							{/each}
						</select>
					{:else if param.kind === 'select'}
						<select
							class="nodrag nopan"
							value={data[param.key] ?? dflt(param.key, data)}
							on:change={(e) => setNodeData(id, { [param.key]: e.currentTarget.value })}
						>
							{#each param.options as option}
								<option value={option}>{option}</option>
							{/each}
						</select>
					{:else if param.kind === 'number'}
						<!-- 102b-hud: a plain number (Game Value's max), committed on change like text -->
						<input
							class="nodrag nopan w-full rounded-sm bg-surface-inset px-1.5 py-0.5 font-mono text-[11px]"
							type="number"
							min={param.min ?? null}
							max={param.max ?? null}
							step={param.step ?? 'any'}
							value={data[param.key] ?? dflt(param.key, data) ?? 0}
							on:change={(e) => setNodeData(id, { [param.key]: +e.currentTarget.value })}
						/>
					{:else if param.kind === 'color'}
						<!-- 102b-hud: Screen Flash's colour -->
						<input
							class="nodrag nopan h-6 w-full cursor-pointer rounded-sm bg-surface-inset"
							type="color"
							value={data[param.key] ?? dflt(param.key, data)}
							on:change={(e) => setNodeData(id, { [param.key]: e.currentTarget.value })}
						/>
					{/if}
				</label>
				{/if}
			{/each}
		{/if}
		{#if note}
			<!-- B7: the one line a socket label cannot carry. Same purpose (and look) as
			     HudNode's hand-rolled per-peer notice, but declared in the catalog so a
			     node does not need a card of its own just to say its one important thing. -->
			<span class="node-note">{note}</span>
		{/if}
	</div>
</NodeWrapper>

<style>
	.node-note {
		margin-top: 2px;
		font-size: 9px;
		line-height: 1.25;
		color: var(--text-muted);
	}
</style>
