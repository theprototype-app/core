<script lang="ts">
	// Build In: the generic card plus Preview, which plays it here without a trigger (this device only)
	import type { NodeProps } from '@xyflow/svelte';
	import AnimationNode from './AnimationNode.svelte';

	type $$Props = NodeProps;
	const preview = () => import('$lib/buildIn').then((m) => m.previewBuildIn($$props.id));
</script>

<AnimationNode {...$$props as $$Props}>
	<button class="build-in-preview nodrag nopan self-start rounded-sm bg-surface-inset px-2 py-0.5 text-[10px] text-text" title="Show it now, only on this device" on:click={preview}>Preview</button>
</AnimationNode>
