<script>
	// 94 SP1: the node-editor card loads with the node editor, never with a play boot — the card
	// imports @xyflow/svelte, which a player never needs. Same props, passed through.
	import Lazy from '../../components/shared/Lazy.svelte';
	let props = $props();
</script>

<Lazy load={() => import('./ButtonTriggerNode.svelte')} {props} />
