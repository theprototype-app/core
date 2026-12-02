<script lang="ts">
	import { Handle, Position, type NodeProps } from '@xyflow/svelte';
	import Socket from './Socket.svelte';
	import NodeWrapper from './NodeWrapper.svelte';
	import { setNodeData } from '$lib/nodesHandler';

	// Phase 134: object-action nodes. Connect the source (right) to an Object
	// Selector; the left input drives the action. LookAt -> target (object/point),
	// Set Color -> color, Visibility -> on (boolean). Base-managed, local per peer.
	type $$Props = NodeProps;
	export let id: string;
	export let data;
	const INPUT: Record<string, string> = {
		lookat: 'target',
		setcolor: 'color',
		visibility: 'on',
		setuniform: 'value',
		constraintweight: 'weight', // 102 M7
		constrainttarget: 'target',
		walkonlegs: 'on' // 65
	};
	$: handleId = INPUT[data.type] ?? 'in';
	const DEFAULT_COLOR = '#ff4000'; // tokens-ok: the picker's starting value (user data)
</script>

<NodeWrapper type={data.type} label={data.label}>
	<Socket kind="target" nodeType={data.type} position={Position.Left} id={handleId} style="top: 30px" />
	{#if data.type === 'setuniform'}
		<!-- 102b-papercuts: a colour or a vector reaches a vec3/vec2/vec4 uniform; the number
		     still drives a float one (and fills every component of a vector one) -->
		<Socket kind="target" nodeType={data.type} position={Position.Left} id="color" style="top: 88px" />
		<Socket kind="target" nodeType={data.type} position={Position.Left} id="vector" style="top: 108px" />
	{/if}
	{#if data.type === 'walkonlegs'}
		<Socket kind="target" nodeType={data.type} position={Position.Left} id="pace" style="top: 58px" />
	{/if}
	<Socket kind="source" nodeType={data.type} position={Position.Right} />
	<div class="flex w-full flex-col gap-1">
		{#if data.type === 'lookat'}
			<p class="text-[10px] text-text-muted">faces the wired target object/point</p>
		{:else if data.type === 'setcolor'}
			<label class="flex items-center gap-2">
				<input class="nodrag nopan h-5 w-7" type="color" value={data.color ?? DEFAULT_COLOR}
					on:input={(e) => setNodeData(id, { color: e.currentTarget.value })} />
				<span class="text-[10px] text-text-muted">or wire a color</span>
			</label>
		{:else if data.type === 'setuniform'}
			<label class="flex w-full flex-col gap-0.5">
				<span class="text-[9px] text-text-muted">uniform</span>
				<input class="nodrag nopan w-full font-mono text-[10px]" type="text" placeholder="u_c1_value"
					value={data.uniform ?? ''}
					on:change={(e) => setNodeData(id, { uniform: e.currentTarget.value })} />
			</label>
			<p class="text-[9px] leading-tight text-text-faint">
				the name shown beside that param in the Shader editor
			</p>
			<span class="text-[9px] text-text-muted" title="Wire a colour here to drive a colour uniform">color</span>
			<span class="text-[9px] text-text-muted" title="Wire a Vector3 here to drive a vector uniform">vector</span>
			<!-- 105-slot-shaders: which material slot's shader (empty = every slot that has the uniform) -->
			<label class="flex w-full flex-col gap-0.5" title="A material slot's number (0 = the first), id or name; empty = every slot of the object that has this uniform">
				<span class="text-[9px] text-text-muted">slot</span>
				<input class="nodrag nopan w-full font-mono text-[10px]" type="text" placeholder="every slot"
					value={data.slot ?? ''}
					on:change={(e) => setNodeData(id, { slot: e.currentTarget.value.trim() })} />
			</label>
		{:else if data.type === 'constraintweight' || data.type === 'constrainttarget'}
			<!-- 102 M7: which of the object's constraints: its number in the Inspector's stack (or its id) -->
			<label class="flex items-center gap-2 text-[10px] text-text-muted" title="Which constraint: 1 = the first in the object's Constraints stack">
				constraint
				<input class="nodrag nopan w-12 font-mono" type="text" value={data.constraint ?? '1'}
					on:change={(e) => setNodeData(id, { constraint: e.currentTarget.value.trim() || '1' })} />
			</label>
		{:else if data.type === 'walkonlegs'}
			<!-- 65: on / off (or wire a boolean), pace (or wire a number), stepping mode; the walk is the object's own -->
			<label class="flex items-center gap-2">
				<input class="nodrag nopan" type="checkbox" checked={data.on !== false}
					on:change={(e) => setNodeData(id, { on: e.currentTarget.checked })} />
				<span>{data.on !== false ? 'walking' : 'legs at rest'}</span>
			</label>
			<label class="flex items-center gap-2 text-[10px] text-text-muted" title="Step speed: 1 = as set in the Inspector, 2 = twice as fast">
				pace
				<input class="nodrag nopan w-12 font-mono" type="number" min="0.25" max="4" step="0.25" value={data.pace ?? 1}
					on:change={(e) => setNodeData(id, { pace: Number(e.currentTarget.value) || 1 })} />
			</label>
			<label class="flex items-center gap-2 text-[10px] text-text-muted" title="By distance: a foot steps when the body has carried it a stride. Same feet for everyone: the legs take turns on the shared clock">
				stepping
				<select class="nodrag nopan text-[10px]" value={data.mode ?? ''}
					on:change={(e) => setNodeData(id, { mode: e.currentTarget.value })}>
					<option value="">as set</option>
					<option value="distance">by distance</option>
					<option value="clock">same feet for everyone</option>
				</select>
			</label>
		{:else if data.type === 'visibility'}
			<label class="flex items-center gap-2">
				<input class="nodrag nopan" type="checkbox" checked={data.on !== false}
					on:change={(e) => setNodeData(id, { on: e.currentTarget.checked })} />
				<span>{data.on !== false ? 'visible' : 'hidden'}</span>
			</label>
			<!-- 21-F2: the collectible recipe sets this. Outside play the node stands down
			     entirely, so the object renders and the object list can hide/show it by
			     hand — a plain param on the card, not a hidden rule about recipe nodes. -->
			<label class="flex items-center gap-2"
				title="Outside play mode this node leaves the object alone, so you can hide and show it by hand">
				<input class="nodrag nopan" type="checkbox" checked={!!data.whilePlaying}
					on:change={(e) => setNodeData(id, { whilePlaying: e.currentTarget.checked })} />
				<span class="text-[10px] text-text-muted">only while playing</span>
			</label>
		{/if}
	</div>
</NodeWrapper>
