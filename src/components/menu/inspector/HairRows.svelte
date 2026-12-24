<script>
	// Inspector, an object's hair look (userData.hair: saved, sent, undone). Rides ObjectWetRows' lazy file.
	import Chips from '../../ui/Chips.svelte';
	import Segmented from '../../ui/Segmented.svelte';
	import SliderRow from '../../ui/SliderRow.svelte';
	import PropRow from '../../ui/PropRow.svelte';
	import { objectsGroup } from '../../../stores/sceneStore';
	import { setObjectHair } from '$lib/hair/hairActions.js';
	import { hairOf, hairPresetOf, HAIR_DEFAULTS, HAIR_PRESETS, HAIR_STYLES, hairStyleOf, strandsLine } from '$lib/hair/hairCore.js';

	/** @type {{ uuid: string }} */
	let { uuid } = $props();
	/** @param {any} group @param {string} id */
	const read = (group, id) => group?.getObjectByProperty('uuid', id)?.userData?.hair;
	const raw = $derived(read($objectsGroup, uuid));
	const hair = $derived(hairOf(raw));
	/** @param {any} from @param {string} key @returns {number} */
	const num = (from, key) => from[key];
	/** how many heads this screen grows strands on (hairRuntime.js, loaded where there is hair) @type {any} */
	let here = $state(null);
	const long = $derived((hair?.length ?? 0) > 0);
	$effect(() => {
		if (!long) return;
		let stop = () => {};
		let gone = false;
		import('$lib/hair/hairRuntime.js').then((m) => !gone && (stop = m.strandsHere.subscribe((v) => (here = v))), () => {});
		return () => ((gone = true), stop());
	});
	const limit = $derived(long && here ? strandsLine(here, uuid) : '');
	const looks = [{ value: 'none', label: 'None' }, ...HAIR_PRESETS.map(({ value, label }) => ({ value, label }))];
	const grows = [
		{ value: 'down', label: 'Down' },
		{ value: 'u', label: 'Across the texture' },
		{ value: 'v', label: 'Down the texture' }
	];
	/** @type {[string, string][]} */
	const sliders = [
		['shine', 'Shine'],
		['spread', 'Highlight width'],
		['shift', 'Highlights apart'],
		['variation', 'Strand variation'],
		['soft', 'Light through hair'],
		['clump', 'Clumps when wet']
	];
	/** @type {[string, string][]} */
	const cut = [
		['density', 'Thickness'],
		['curl', 'Curl'],
		['hold', 'Hold'],
		['volume', 'Volume'],
		['cover', 'Grows down to'],
		['sway', 'Moves in the wind']
	];
	const combs = [
		{ value: 'down', label: 'Down' },
		{ value: 'back', label: 'Back' },
		{ value: 'parted', label: 'Parted' }
	];
	const BROWN = '#4a2c17'; // tokens-ok: a hair colour default (data, not UI)
	const WHITE = '#ffffff'; // tokens-ok: a highlight colour default (data, not UI)
</script>

<Chips label="Hair look" options={looks} value={hairPresetOf(raw)} onpress={(/** @type {string} */ v) => setObjectHair(uuid, v === 'none' ? null : { preset: v })} />
<Chips label="Long hair" options={HAIR_STYLES.map(({ value, label }) => ({ value, label }))} value={hairStyleOf(raw)} onpress={(/** @type {string} */ v) => setObjectHair(uuid, { style: v })} />
{#if hair && hair.length > 0}
	{#if limit}<p id="hair-strands-here" class="px-1 pb-1 text-xs text-text-muted">{limit}.</p>{/if}
	<SliderRow id="hair-length" label="Length" max={4} resetValue={1} value={hair.length} onchange={(v) => setObjectHair(uuid, { length: v }, { gesture: true })} />
	{#each cut as [key, label] (key)}
		<SliderRow id={'hair-' + key} {label} resetValue={num(HAIR_DEFAULTS, key)} value={num(hair, key)} onchange={(v) => setObjectHair(uuid, { [key]: v }, { gesture: true })} />
	{/each}
	<PropRow label="Combed">
		{#snippet control()}
		<Segmented id="hair-comb" label="Hair combed" options={combs} value={hair.comb} onchange={(/** @type {string} */ v) => setObjectHair(uuid, { comb: v })} />
		{/snippet}
	</PropRow>
{/if}
{#if hair}
	<PropRow label="Hair colour" changed={!!hair.color} onreset={() => setObjectHair(uuid, { color: null })} resetLabel="Use the object's own colour">
		{#snippet control()}
		<input type="color" id="hair-color" class="h-6 w-8 cursor-pointer rounded-sm border border-border-strong bg-transparent" aria-label="Hair colour" value={hair.color ?? BROWN} oninput={(e) => setObjectHair(uuid, { color: e.currentTarget.value }, { gesture: true })} />
		{/snippet}
	</PropRow>
	{#each sliders as [key, label] (key)}
		<SliderRow id={'hair-' + key} {label} resetValue={num(HAIR_DEFAULTS, key)} value={num(hair, key)} onchange={(v) => setObjectHair(uuid, { [key]: v }, { gesture: true })} />
	{/each}
	<SliderRow id="hair-strands" label="Strands across" min={8} max={2000} step={1} decimals={0} resetValue={HAIR_DEFAULTS.strands} value={hair.strands} onchange={(v) => setObjectHair(uuid, { strands: v }, { gesture: true })} />
	<PropRow label="Second highlight">
		{#snippet control()}
		<input type="color" id="hair-tint" class="h-6 w-8 cursor-pointer rounded-sm border border-border-strong bg-transparent" aria-label="Second highlight colour" value={hair.tint ?? WHITE} oninput={(e) => setObjectHair(uuid, { tint: e.currentTarget.value }, { gesture: true })} />
		{/snippet}
	</PropRow>
	<PropRow label="Grows">
		{#snippet control()}
		<Segmented id="hair-along" label="Hair grows" options={grows} value={hair.along} onchange={(/** @type {string} */ v) => setObjectHair(uuid, { along: v })} />
		{/snippet}
	</PropRow>
{/if}
