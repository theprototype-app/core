<script lang="ts">
	// AA4: the read-only VR curves panel's lifetime ($lib/vr/vrCurves.js). No markup: the panel is one
	// canvas-textured plane the module adds to the scene while it is open in a session; this component only
	// mounts its frame hook and the radial entry (Selected ▸ Curves), and undoes them on unmount.
	import { onMount } from 'svelte'
	import { mountVRCurves } from '$lib/vr/vrCurves.js'

	onMount(() => mountVRCurves())
</script>
