<script>
	// The hair toolbox's body: colour hair by hand. What it offers, its order and its first settings are in hairToolsLayout.js; the brush
	// itself is hairBrush.js, in hand as long as this is on screen.
	import { onMount } from 'svelte';
	import Segmented from '../../ui/Segmented.svelte';
	import Slider from '../../ui/Slider.svelte';
	import Toggle from '../../ui/Toggle.svelte';
	import Button from '../../ui/Button.svelte';
	import { get } from 'svelte/store';
	import { objectsGroup, selectedObjects } from '../../../stores/sceneStore';
	import { deselectObject, selectObject } from '$lib/objectActions';
	import { brushPinchZoom } from '$lib/brushTouch.js';
	import { attachHairBrush, hairBrush } from '$lib/hair/hairBrush.js';
	import { colourHair } from '$lib/hair/hairMapActions.js';
	import { DOTS, SIZES, START, TOOLS, WHERE } from '$lib/hair/hairToolsLayout.js';

	/** @type {{ uuid: string, onclose: () => void }} */
	let { uuid, onclose } = $props();
	const hair = $derived(/** @type {any} */ ($objectsGroup)?.getObjectByProperty('uuid', uuid)?.userData?.hair);
	const tool = $derived(TOOLS.find((t) => t.value === $hairBrush.tool) ?? TOOLS[0]);
	/** which of the two or three colours a tap on the palette changes */
	let well = $state(0);
	const now = $derived(Math.min(well, $hairBrush.many - 1));
	/** @param {Partial<import('$lib/hair/hairPick.js').HairBrush>} patch */
	const set = (patch) => hairBrush.update((b) => ({ ...b, ...patch }));
	/** @param {string} c */
	const colour = (c) => set({ colours: $hairBrush.colours.map((x, i) => (i === now ? c : x)) });
	const sliders = $derived([
		{ id: 'hair-brush-size', label: 'Size', ...SIZES, at: $hairBrush.sizes[tool.value], first: tool.size, on: (/** @type {number} */ v) => set({ sizes: { ...$hairBrush.sizes, [tool.value]: v } }) },
		{ id: 'hair-brush-strength', label: 'Strength', min: 10, max: 100, at: $hairBrush.strength, first: START.strength, on: (/** @type {number} */ v) => set({ strength: v }) }
	]);
	onMount(() => {
		const off = attachHairBrush(uuid);
		// the gizmo and the outline lie right over the hair: gone while the brush is in hand
		deselectObject();
		return () => {
			off();
			if (hair && !get(selectedObjects).length) selectObject(uuid);
		};
	});
	// the hair, or the object, is gone (somebody else may have taken it away)
	$effect(() => {
		if (!hair) onclose();
	});
</script>

<div id="hair-tools" class="flex flex-col gap-2">
	<div class="flex flex-wrap items-center gap-2">
		<Segmented id="hair-tool" label="Hair tool" options={TOOLS.map(({ value, label, hint }) => ({ value, label, title: hint }))} value={tool.value} onchange={(/** @type {string} */ v) => set({ tool: v })} />
		{#if tool.value === 'colour'}
			<Segmented id="hair-many" label="Colours from root to tip" options={['1', '2', '3'].map((v) => ({ value: v, label: v }))} value={String($hairBrush.many)} onchange={(/** @type {string} */ v) => set({ many: +v })} />
			{#each $hairBrush.many > 1 ? $hairBrush.colours.slice(0, $hairBrush.many) : [] as c, i (i)}
				<button type="button" class={'h-7 w-7 rounded-sm border-2 ' + (i === now ? 'border-accent' : 'border-border-strong')} style:background={c} aria-pressed={i === now} aria-label={`Colour ${i + 1} from the root, ${c}`} onclick={() => (well = i)}></button>
			{/each}
			<input type="color" id="hair-any" class="h-7 w-9 cursor-pointer rounded-sm border border-border-strong bg-transparent" aria-label="Any colour" title="Any colour" value={$hairBrush.colours[now]} oninput={(e) => colour(e.currentTarget.value)} />
		{/if}
	</div>
	{#if tool.value === 'colour'}
		<div id="hair-dots" class="flex flex-wrap gap-1.5" role="group" aria-label="Palette">
			{#each DOTS as c (c)}
				<button type="button" class={'h-6 w-6 rounded-full border-2 ' + (c === $hairBrush.colours[now] ? 'border-accent' : 'border-border-strong')} style:background={c} aria-label={'Colour ' + c} aria-pressed={c === $hairBrush.colours[now]} onclick={() => colour(c)}></button>
			{/each}
		</div>
	{/if}
	{#if tool.value === 'colour' && $hairBrush.many > 1}
		<p class="text-xs text-text-muted">Two or three colours run from root to tip, on the whole hair.</p>
	{:else}
		<Segmented id="hair-where" label="Which part of the hair" options={WHERE} value={$hairBrush.where} onchange={(/** @type {string} */ v) => set({ where: v })} />
	{/if}
	<div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-2">
		{#each sliders as { id, label, min, max, at, first, on } (id)}
			<label class="flex min-w-0 flex-1 items-center gap-2" for={id}>{label}<Slider {id} {label} {min} {max} step={1} width="110px" value={at} defaultValue={first} onchange={on} /></label>
		{/each}
	</div>
	<div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-2">
		<span class="flex items-center gap-2"><Toggle id="hair-mirror" label="Both sides" checked={$hairBrush.mirror} onchange={(/** @type {boolean} */ v) => set({ mirror: v })} />Both sides</span>
		<span class="flex items-center gap-2"><Toggle id="hair-pinch-zoom" label="Two-finger zoom" checked={$brushPinchZoom} onchange={(/** @type {boolean} */ v) => brushPinchZoom.set(v)} />Two-finger zoom</span>
		{#if hair?.map}<Button id="hair-all-off" size="sm" onclick={() => colourHair(uuid, null)}>Take all off</Button>{/if}
	</div>
</div>
