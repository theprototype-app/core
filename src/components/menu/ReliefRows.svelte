<script>
	// Inspector > Material > Maps, under the Height row: deep relief (relief/). The surfaces and their drawing load when these rows show.
	import SliderRow from '../ui/SliderRow.svelte';
	import Toggle from '../ui/Toggle.svelte';
	import UiButton from '../ui/Button.svelte';
	import ThemedSelect from '../ui/ThemedSelect.svelte';
	import { showToast } from '../../stores/appStore';
	import { setMaterialParam } from '$lib/materialsHandler';
	import { setRelief } from '$lib/materialMaps';
	import { normalizeRelief } from '$lib/materialParamRules.js';
	import { takesRelief } from '$lib/materialMapTextures.js';
	import { onMount } from 'svelte';

	/** `fan` = the map rows' own: one write per object as one undo step
	 * @type {{ material: any, uuids: string[], filled: boolean, materialSlot?: number, fan: (label: string, write: (uuid: string) => void) => void, refresh: () => void }} */
	let { material, uuids, filled, materialSlot = 0, fan, refresh } = $props();

	const relief = $derived(normalizeRelief(material?.ref?.userData?.relief));
	const depth = $derived((material?.ref?.bumpScale ?? 0) * 100);
	const actions = () => import('$lib/relief/reliefActions.js');
	/** @type {{value: string, name: string}[]} */
	let items = $state([]);
	onMount(() => void actions().then((m) => (items = m.PATTERN_NAMES.map((value) => ({ value, name: m.PATTERNS[value].label }))), (e) => console.log('deep relief', e)));
	let busy = $state(false);

	/** @param {() => Promise<string | null | undefined>} work answers what went wrong */
	async function run(work) {
		if (busy) return;
		busy = true;
		try {
			const problem = await work();
			if (problem) showToast(problem[0].toUpperCase() + problem.slice(1));
		} catch (e) {
			console.log('deep relief', e);
			showToast('The surface could not be made');
		} finally {
			busy = false;
			refresh();
		}
	}
	/** @param {string} name */
	const surface = (name) => run(async () => {
			const { done, skipped } = await (await actions()).putSurface(uuids, name, { slot: materialSlot, seed: 1 + Math.floor(Math.random() * 9999) });
			return skipped[0]?.reason ?? (done.some((d) => d.note) ? 'The pattern stretches on some sides. To even it out: UV editor, Unwrap, Box, then choose the surface again' : null);
		});
	/** @param {'normal' | 'color'} from */
	const make = (from) =>
		run(async () => (await (await actions()).heightFrom(uuids, from, { slot: materialSlot })).skipped[0]?.reason);
</script>

<div id="relief-rows" class="flex flex-col gap-1">
	<div class="flex items-center justify-between gap-2">
		<span class="text-xs text-text-muted">{busy ? 'Making the surface...' : 'Ready surface'}</span>
		<ThemedSelect id="relief-surface" {items} value={undefined} placeholder="Choose..." disabled={busy || !items.length} clip={false} title="Colour, height and shine that belong together, sized in real metres" onchange={surface} />
	</div>
	{#if material?.ref?.normalMap || material?.ref?.map}
		<div class="flex flex-wrap items-center gap-2">
			<span class="text-xs text-text-muted">Make height from</span>
			{#if material?.ref?.normalMap}<UiButton id="relief-from-normal" size="sm" variant="outline" disabled={busy} title="Exact: the normal map holds the slopes" onclick={() => make('normal')}>Normal map</UiButton>{/if}
			{#if material?.ref?.map}<UiButton id="relief-from-color" size="sm" variant="outline" disabled={busy} title="A guess: light parts high, dark parts deep" onclick={() => make('color')}>Picture</UiButton>{/if}
		</div>
	{/if}
	{#if filled && takesRelief(material?.ref)}
		<div class="flex items-center justify-between gap-2">
			<span class="text-xs text-text-muted">Deep relief</span>
			<Toggle id="relief-on" label="Deep relief" title="Real depth: parts hide and shade each other" checked={!!relief} onchange={(/** @type {boolean} */ on) => fan('Deep relief', (uuid) => setRelief(uuid, on ? {} : null, materialSlot))} />
		</div>
		<SliderRow id="relief-depth" label="Depth (cm)" min={0} max={20} step={0.1} resetValue={3} value={depth} onchange={(/** @type {number} */ v) => fan('Depth', (uuid) => setMaterialParam(uuid, 'bumpScale', v / 100, true, materialSlot))} />
		{#if relief}
			<div class="flex items-center justify-between gap-2">
				<span class="text-xs text-text-muted">Shades itself</span>
				<Toggle id="relief-shadow" label="Shades itself" checked={relief.shadow} onchange={(/** @type {boolean} */ shadow) => fan('Deep relief', (uuid) => setRelief(uuid, { shadow }, materialSlot))} />
			</div>
			<div class="flex items-center justify-between gap-2">
				<span class="text-xs text-text-muted">Cut the edges</span>
				<Toggle id="relief-cut" label="Cut the edges" title="The outline follows the stones. For flat faces whose picture fits the face" checked={relief.cut} onchange={(/** @type {boolean} */ cut) => fan('Deep relief', (uuid) => setRelief(uuid, { cut }, materialSlot))} />
			</div>
		{/if}
	{/if}
</div>
