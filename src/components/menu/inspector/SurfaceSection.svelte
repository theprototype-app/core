<script>
	// Inspector, Surface: what steps on this thing and hits with it sound like (userData.surface, worldSound/surfaceSet.js:
	// replicated, one undo step a change). A lazy section.
	import Section from '../../ui/Section.svelte';
	import ThemedSelect from '../../ui/ThemedSelect.svelte';
	import { sceneRevision, objectsGroup, selectedObjects } from '../../../stores/sceneStore';
	import { scenePlay } from '$lib/scenePhysics';
	import { SURFACE_TYPES, ownSoundOf, surfaceOf, tagOf } from '$lib/worldSound/surfaces.js';
	import { pickFromExplorer } from '$lib/explorerPick.js';
	import { setOwnSound, setSurface } from '$lib/worldSound/surfaceSet.js';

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
	const file = $derived($sceneRevision >= 0 ? ownSoundOf(object?.userData?.surface) : '');
	const fileName = $derived(file && $sceneRevision >= 0 ? object.userData.surface.sound.name || 'sound' : '');
	async function pickOwn() {
		const uuids = $selectedObjects?.length > 1 ? $selectedObjects : [object.uuid];
		const item = await pickFromExplorer({ title: 'Pick a sound for steps and hits', accept: ['audio'], hint: 'Up to 1 MB and 10 seconds. The first 1.5 seconds are played.' });
		if (item?.hash) for (const uuid of uuids) setOwnSound(uuid, item);
	}
	const play = (/** @type {'walk' | 'hit'} */ kind) => void import('$lib/worldSound/runtime.js').then((m) => m.preview(object, kind));
</script>

<Section variant="panel" label="Surface" closed={!tag && !file} aliases={['sound', 'footsteps', 'steps', 'hits', 'impact', 'grass', 'gravel', 'wood', 'stone', 'metal', 'water', 'silent', 'mute']}>
	<div class="ui-row items-center gap-2">
		<span class="w-20 shrink-0 text-xs text-text-muted">Sounds like</span>
		<ThemedSelect id="surface-type" {items} value={tag || 'auto'} onchange={set} />
	</div>
	<div class="ui-row items-center gap-2">
		<span class="w-20 shrink-0 text-xs text-text-muted">Own sound</span>
		<button id="surface-own" class="ui-chip min-w-0 truncate" title={fileName || 'Pick a sound from the Explorer'} onclick={pickOwn}>{fileName || 'Pick…'}</button>
		{#if file}<button id="surface-own-off" class="ui-chip" onclick={() => ($selectedObjects?.length > 1 ? $selectedObjects : [object.uuid]).forEach((/** @type {string} */ u) => setOwnSound(u, null))}>Remove</button>{/if}
	</div>
	<div class="ui-row items-center gap-2">
		<button id="surface-try-steps" class="ui-chip" disabled={heard === 'silent'} onclick={() => play('walk')}>Try steps</button>
		<button id="surface-try-hit" class="ui-chip" disabled={heard === 'silent'} onclick={() => play('hit')}>Try a hit</button>
	</div>
	{#if $scenePlay.worldSounds !== true}<p id="surface-off-note" class="text-[length:var(--fs-badge)] italic text-text-muted">This scene has its step and hit sounds off (Configure Scene, Play).</p>{/if}
</Section>
