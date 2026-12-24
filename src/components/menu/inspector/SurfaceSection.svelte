<script>
	// Inspector, Surface: what steps on this thing and hits with it sound like (userData.surface, worldSound/surfaceSet.js:
	// replicated, one undo step a change). A lazy section.
	import Section from '../../ui/Section.svelte';
	import ThemedSelect from '../../ui/ThemedSelect.svelte';
	import { sceneRevision, objectsGroup, selectedObjects } from '../../../stores/sceneStore';
	import { scenePlay } from '$lib/scenePhysics';
	import { SURFACE_TYPES, surfaceOf, tagOf } from '$lib/worldSound/surfaces.js';
	import { setSurface } from '$lib/worldSound/surfaceSet.js';

	/** @type {{object: any}} */
	let { object } = $props();
	const tag = $derived($sceneRevision >= 0 ? tagOf(object?.userData?.surface) : '');
	const heard = $derived($sceneRevision >= 0 ? surfaceOf(object, $objectsGroup) : '');
	const word = (/** @type {string} */ s) => s[0].toUpperCase() + s.slice(1);
	const items = $derived([{ value: 'auto', name: heard && !tag ? 'Auto (' + heard + ')' : 'Auto' }, ...SURFACE_TYPES.map((value) => ({ value, name: word(value) }))]);
	function set(/** @type {string} */ type) {
		const all = $selectedObjects?.length > 1 ? $selectedObjects : [object.uuid];
		for (const uuid of all) setSurface(uuid, type);
	}
	const play = (/** @type {'walk' | 'hit'} */ kind) => void import('$lib/worldSound/runtime.js').then((m) => m.preview(object, kind));
</script>

<Section variant="panel" label="Surface" closed={!tag} aliases={['sound', 'footsteps', 'steps', 'hits', 'impact', 'grass', 'gravel', 'wood', 'stone', 'metal', 'water', 'silent', 'mute']}>
	<div class="ui-row items-center gap-2">
		<span class="w-20 shrink-0 text-xs text-text-muted">Sounds like</span>
		<ThemedSelect id="surface-type" {items} value={tag || 'auto'} onchange={set} />
	</div>
	<div class="ui-row items-center gap-2">
		<button id="surface-try-steps" class="ui-chip" disabled={heard === 'silent'} onclick={() => play('walk')}>Try steps</button>
		<button id="surface-try-hit" class="ui-chip" disabled={heard === 'silent'} onclick={() => play('hit')}>Try a hit</button>
	</div>
	{#if $scenePlay.worldSounds !== true}<p id="surface-off-note" class="text-[length:var(--fs-badge)] italic text-text-muted">This scene has its step and hit sounds off (Configure Scene, Play).</p>{/if}
</Section>
