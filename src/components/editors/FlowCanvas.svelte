<script lang="ts">
	// nodes-panel-lazy: the Node editor's canvas (Nodes.svelte + the behaviour view, each in its own Svelte Flow
	// provider). Flow.svelte loads this file the first time the panel shows (at once when a scene starts with the
	// panel open), so @xyflow and d3 are not in the editor's boot. The flow data (stores, nodesHandler, the AI's flow
	// tools) never needs it: only the drawing does.
	import { SvelteFlowProvider } from '@xyflow/svelte';
	import Nodes from './Nodes.svelte';
	import BehaviourView from './behaviours/BehaviourView.svelte';

	let { paletteOpen = $bindable() }: { paletteOpen?: boolean } = $props();
</script>

<SvelteFlowProvider>
	<Nodes bind:paletteOpen />
</SvelteFlowProvider>
<!-- 34 R3 (D2): a behaviour's derived live view covers the graph while open -->
<SvelteFlowProvider>
	<BehaviourView />
</SvelteFlowProvider>
