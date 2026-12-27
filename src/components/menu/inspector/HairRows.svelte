<script>
	// Inspector, an object's hair look (userData.hair: saved, sent, undone). Rides ObjectWetRows' lazy file.
	import Chips from '../../ui/Chips.svelte';
	import Segmented from '../../ui/Segmented.svelte';
	import SliderRow from '../../ui/SliderRow.svelte';
	import PropRow from '../../ui/PropRow.svelte';
	import ThemedSelect from '../../ui/ThemedSelect.svelte';
	import Button from '../../ui/Button.svelte';
	import { objectsGroup } from '../../../stores/sceneStore';
	import { hairColours, setObjectHair } from '$lib/hair/hairActions.js';
	import { hairOf, hairPresetOf, HAIR_DEFAULTS, HAIR_PRESETS, HAIR_STYLES, hairStyleOf, strandsLine, THINGS_MOST } from '$lib/hair/hairCore.js';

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
		['cover', 'Grows down to']
	];
	const combs = [
		{ value: 'down', label: 'Down' },
		{ value: 'back', label: 'Back' },
		{ value: 'parted', label: 'Parted' }
	];
	/** calm .. wild, a clear face .. locks that wrap over the head @type {[string, string][]} */
	const blows = [
		['sway', 'Moves in the wind'],
		['over', 'Hair over the face and head'],
		['soaked', 'Wet hair, tidy to soaked'],
		['spring', 'Spring of curls']
	];
	const collides = [
		{ value: 'off', label: 'Off' },
		{ value: 'body', label: 'Body only' },
		{ value: 'chosen', label: 'Body + chosen' }
	];
	/** the objects of the scene it can lie on, and the names of those chosen; one that is gone keeps its place and can be taken out */
	const objects = $derived.by(() => {
		/** @type {{ value: string, name: string }[]} */
		const out = [];
		if (hair?.collide === 'chosen')
			for (const o of $objectsGroup?.children ?? []) if (o.uuid !== uuid && !o.userData?.isHelper && !o.userData?.transient && !o.userData?.__localOnly) out.push({ value: o.uuid, name: typeof o.name === 'string' && o.name ? o.name : String(o.type) });
		return out.sort((a, b) => a.name.localeCompare(b.name));
	});
	const free = $derived(objects.filter((o) => !hair?.things.includes(o.value)).slice(0, 500));
	/** colours by hand: a part by its name here, a brush in the toolbox (both load when they are asked for) */
	const parts = [['all', 'All of it'], ['roots', 'Roots'], ['regrowth', 'Grown-out roots'], ['tips', 'Tips'], ['inside', 'Inside'], ['left', 'Left side'], ['right', 'Right side'], ['front', 'Front']].map(([value, name]) => ({ value, name }));
	let region = $state('tips');
	let paint = $state('#e6397c'); // tokens-ok: a hair colour default (data, not UI)
	const colourPart = async (/** @type {'map' | 'glitter'} */ field) => void (await hairColours()).colourHair(uuid, [{ region, colour: paint }], { field });
	const allOff = async (/** @type {'map' | 'glitter'} */ field) => void (await hairColours()).colourHair(uuid, null, { field });
	/** @param {boolean} looks at the ready looks, else with a brush in hand */
	const tools = async (looks) => (await import('$lib/hair/hairToolbox.js')).openHairToolbox(uuid, looks);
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
	{#each blows as [key, label] (key)}
		<SliderRow id={'hair-' + key} {label} resetValue={num(HAIR_DEFAULTS, key)} value={num(hair, key)} onchange={(v) => setObjectHair(uuid, { [key]: v }, { gesture: true })} />
	{/each}
	<PropRow label="Hair collides with" changed={hair.collide !== HAIR_DEFAULTS.collide} onreset={() => setObjectHair(uuid, { collide: HAIR_DEFAULTS.collide })} resetLabel="Body only">
		{#snippet control()}
		<Segmented id="hair-collide" label="Hair collides with" options={collides} value={hair.collide} onchange={(/** @type {string} */ v) => setObjectHair(uuid, { collide: v })} />
		{/snippet}
	</PropRow>
	{#if hair.collide === 'chosen'}
		{#each hair.things as id (id)}
			<PropRow label={objects.find((o) => o.value === id)?.name ?? 'No longer in the scene'}>
				{#snippet control()}
				<Button size="sm" onclick={() => setObjectHair(uuid, { things: hair.things.filter((x) => x !== id) })}>Remove</Button>
				{/snippet}
			</PropRow>
		{/each}
		{#if hair.things.length < THINGS_MOST}
			<ThemedSelect class="w-full" id="hair-thing" items={[{ value: '', name: 'Add an object' }, ...free]} value="" clip={false} title={`Long hair also lies on this object, up to ${THINGS_MOST}`} onchange={(/** @type {string} */ v) => v && setObjectHair(uuid, { things: [...hair.things, v] })} />
		{/if}
	{/if}
{/if}
{#if hair}
	<PropRow label="Hair colour" changed={!!hair.color} onreset={() => setObjectHair(uuid, { color: null })} resetLabel="Use the object's own colour">
		{#snippet control()}
		<input type="color" id="hair-color" class="h-6 w-8 cursor-pointer rounded-sm border border-border-strong bg-transparent" aria-label="Hair colour" value={hair.color ?? BROWN} oninput={(e) => setObjectHair(uuid, { color: e.currentTarget.value }, { gesture: true })} />
		{/snippet}
	</PropRow>
	<PropRow label="Colour a part">
		{#snippet control()}
		<ThemedSelect id="hair-part" items={parts} value={region} clip={false} title="Which part of the hair" onchange={(/** @type {string} */ v) => (region = v)} />
		<input type="color" id="hair-part-color" class="h-6 w-8 cursor-pointer rounded-sm border border-border-strong bg-transparent" aria-label="Colour for that part" bind:value={paint} />
		<Button id="hair-part-go" size="sm" onclick={() => colourPart('map')}>Colour</Button>
		<Button id="hair-part-glitter" size="sm" title="Lay glitter in that colour on that part" onclick={() => colourPart('glitter')}>Glitter</Button>
		{/snippet}
	</PropRow>
	<div class="flex flex-wrap gap-1 px-1 pb-1">
		<Button id="hair-looks-open" size="sm" onclick={() => tools(true)}>Colour looks</Button>
		<Button id="hair-by-hand" size="sm" onclick={() => tools(false)}>Colour by hand</Button>
		{#if hair.map}<Button id="hair-colours-off" size="sm" onclick={() => allOff('map')}>Take all colours off</Button>{/if}
		{#if hair.glitter}<Button id="hair-glitter-all-off" size="sm" onclick={() => allOff('glitter')}>Take all glitter off</Button>{/if}
	</div>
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
