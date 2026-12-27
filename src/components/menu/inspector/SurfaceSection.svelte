<script>
	// Inspector, Surface: what steps on this thing and hits with it sound like (userData.surface, worldSound/surfaceSet.js:
	// replicated, one undo step a change). A lazy section; every selected thing takes the change.
	import Section from '../../ui/Section.svelte';
	import SliderRow from '../../ui/SliderRow.svelte';
	import ThemedSelect from '../../ui/ThemedSelect.svelte';
	import InsToggle from './InsToggle.svelte';
	import { sceneRevision, objectsGroup, selectedObjects } from '../../../stores/sceneStore';
	import { scenePlay } from '$lib/scenePhysics';
	import { SURFACE_TYPES, TUNES, cleanTag, surfaceOf, tuningOf, versionOf, versionsOf } from '$lib/worldSound/surfaces.js';
	import { pickFromExplorer } from '$lib/explorerPick.js';
	import { setSurface } from '$lib/worldSound/surfaceSet.js';

	/** @type {{object: any}} */
	let { object } = $props();
	const tag = $derived($sceneRevision >= 0 ? (cleanTag(object?.userData?.surface) ?? {}) : {});
	const heard = $derived($sceneRevision >= 0 ? surfaceOf(object, $objectsGroup) : '');
	const word = (/** @type {string} */ s) => s[0].toUpperCase() + s.slice(1);
	const items = $derived([{ value: 'auto', name: heard && !tag.type ? 'Auto (' + heard + ')' : 'Auto' }, ...SURFACE_TYPES.map((value) => ({ value, name: word(value) }))]);
	/** what the thing plays when it has no version of its own */
	const usual = $derived(versionOf(heard || 'stone', $sceneRevision >= 0 && object?.parent ? tuningOf(object.parent, $objectsGroup).version : '', $scenePlay.soundSet));
	const versions = $derived([{ value: '', name: 'As the scene (' + usual + ')' }, ...versionsOf(heard || 'stone').map((value) => ({ value, name: word(value) }))]);
	/** it has bones or legs of its own, so it may walk */
	const mayWalk = $derived.by(() => {
		if ($sceneRevision < 0) return false;
		let found = tag.walks === false;
		object?.traverse?.((/** @type {any} */ o) => (found ||= !!o.isSkinnedMesh || !!o.userData?.constraints));
		return found;
	});
	const targets = () => ($selectedObjects?.length > 1 ? $selectedObjects : [object.uuid]);
	const set = (/** @type {Parameters<typeof setSurface>[1]} */ patch) => setSurface(targets(), patch);
	const OWN = /** @type {const} */ ([
		{ key: 'steps', label: 'Own steps', title: 'Pick a sound for steps on it' },
		{ key: 'hits', label: 'Own hits', title: 'Pick a sound for hits with it' }
	]);
	async function pickOwn(/** @type {'steps' | 'hits'} */ key, /** @type {string} */ title) {
		const uuids = targets();
		const item = await pickFromExplorer({ title, accept: ['audio'], hint: 'Up to 1 MB and 10 seconds. The first 1.5 seconds are played.' });
		if (item?.hash) setSurface(uuids, { [key]: { hash: item.hash, name: item.name } });
	}
	const SLIDERS = /** @type {const} */ ([
		{ key: 'volume', label: 'Loudness', step: 0.05, decimals: 2 },
		{ key: 'pitch', label: 'Pitch (half tones)', step: 0.5, decimals: 1 },
		{ key: 'soft', label: 'Softness', step: 0.05, decimals: 2 }
	]);
	const play = (/** @type {'walk' | 'hit'} */ kind) => void import('$lib/worldSound/runtime.js').then((m) => m.preview(object, kind));
</script>

<Section variant="panel" label="Surface" closed={!Object.keys(tag).length} aliases={['sound', 'footsteps', 'steps', 'hits', 'impact', 'loudness', 'pitch', 'softness', 'grass', 'gravel', 'wood', 'stone', 'metal', 'water', 'sand', 'snow', 'dirt', 'glass', 'fabric', 'carpet', 'rubber', 'silent', 'mute']}>
	<div class="ui-row items-center gap-2">
		<span class="w-20 shrink-0 text-xs text-text-muted">Sounds like</span>
		<ThemedSelect id="surface-type" {items} value={tag.type ?? 'auto'} onchange={(/** @type {string} */ v) => set({ type: v })} />
	</div>
	{#if heard !== 'silent'}
		{#if versions.length > 2}<div class="ui-row items-center gap-2">
			<span class="w-20 shrink-0 text-xs text-text-muted">Version</span>
			<ThemedSelect id="surface-version" items={versions} value={tag.version ?? ''} onchange={(/** @type {string} */ v) => set({ version: v || null })} />
		</div>{/if}
		{#each OWN as { key, label, title } (key)}
			<div class="ui-row items-center gap-2">
				<span class="w-20 shrink-0 text-xs text-text-muted">{label}</span>
				<button id="surface-own-{key}" class="ui-chip min-w-0 truncate" title={tag[key]?.name || title} onclick={() => pickOwn(key, title)}>{tag[key] ? tag[key].name || 'sound' : 'Pick…'}</button>
				{#if tag[key]}<button id="surface-own-{key}-off" class="ui-chip" aria-label="Remove {label.toLowerCase()}" onclick={() => set({ [key]: null })}>Remove</button>{/if}
			</div>
		{/each}
		{#each SLIDERS as { key, label, step, decimals } (key)}
			<SliderRow id="surface-{key}" {label} min={TUNES[key][0]} max={TUNES[key][1]} {step} {decimals} value={tag[key] ?? TUNES[key][2]} resetValue={TUNES[key][2]} onchange={(v) => set({ [key]: v })} />
		{/each}
		<div class="ui-row items-center gap-2">
			<button id="surface-try-steps" class="ui-chip" onclick={() => play('walk')}>Try steps</button>
			<button id="surface-try-hit" class="ui-chip" onclick={() => play('hit')}>Try a hit</button>
		</div>
	{/if}
	{#if mayWalk}<InsToggle id="surface-walks" checked={tag.walks !== false} onchange={(/** @type {any} */ e) => set({ walks: e.currentTarget.checked ? null : false })}>Its own steps are heard</InsToggle>{/if}
	{#if $scenePlay.worldSounds !== true}<p id="surface-off-note" class="text-[length:var(--fs-badge)] italic text-text-muted">This scene has its step and hit sounds off (Configure Scene, Play).</p>{/if}
</Section>
