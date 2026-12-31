<script>
	// The hair toolbox's body: colour hair by hand. What it offers, its order and its first settings are in hairToolsLayout.js; the brush
	// itself is hairBrush.js, in hand as long as this is on screen.
	import { onMount, untrack } from 'svelte';
	import Segmented from '../../ui/Segmented.svelte';
	import Slider from '../../ui/Slider.svelte';
	import Toggle from '../../ui/Toggle.svelte';
	import Button from '../../ui/Button.svelte';
	import { get } from 'svelte/store';
	import { objectsGroup, selectedObjects } from '../../../stores/sceneStore';
	import { deselectObject, selectObject } from '$lib/objectActions';
	import { brushPinchZoom } from '$lib/brushTouch.js';
	import { attachHairBrush, hairBrush, hairColour } from '$lib/hair/hairBrush.js';
	import { colourHair, highlightWidth, mapOn } from '$lib/hair/hairMapActions.js';
	import { hairLooks, SHEET, suits, wearLook } from '$lib/hair/hairLooks.js';
	import { reducedMotion } from '$lib/motion.js';
	import { WIDTHS } from '$lib/hair/hairMap.js';
	import { colours, goesThrough } from '$lib/hair/hairPick.js';
	import { DOTS, LIGHTS, LOOKS, SIZES, START, TOOLS, TURN, WHERE, WIDE } from '$lib/hair/hairToolsLayout.js';

	/** @type {{ uuid: string, looks?: boolean, onclose: () => void }} */
	let { uuid, looks = false, onclose } = $props();
	/** the ready looks are shown, no brush is in hand: a drag turns the view */
	let ready = $state(untrack(() => looks));
	/** @type {import('$lib/hair/hairLooks.js').HairLook[] | null} */
	let list = $state(null);
	/** the look that was put on here, until something else changes the colours @type {{ id: string, map: any } | null} */
	let worn = $state(null);
	$effect(() => {
		if (ready && !list?.length) void hairLooks().then((l) => (list = l));
	});
	/** @param {import('$lib/hair/hairLooks.js').HairLook} look */
	const wear = (look) => wearLook(uuid, look) && (worn = { id: look.id, map: /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid)?.userData?.hair?.map });
	// from the face to one side, back and to the other, slower towards each end: at an even speed the head snapped round there
	const SWING = Array.from({ length: 121 }, (_, i) => ({ backgroundPositionX: `${(Math.round(((SHEET.turns - 1) / 2) * (1 + Math.sin((i * Math.PI) / 60))) / (SHEET.turns - 1)) * 100}%`, easing: 'steps(1, end)' }));
	/** the small picture: its row of the sheet, the head turning there and back; still where motion is unwanted @param {HTMLElement} el @param {boolean} still */
	const turning = (el, still) => {
		/** @type {Animation | null} */
		let run = null;
		const update = (/** @type {boolean} */ still) => {
			run?.cancel();
			run = still ? null : el.animate(SWING, { duration: 5600, iterations: Infinity });
		};
		update(still);
		return { update, destroy: () => run?.cancel() };
	};
	const hair = $derived(/** @type {any} */ ($objectsGroup)?.getObjectByProperty('uuid', uuid)?.userData?.hair);
	const tool = $derived(TOOLS.find((t) => t.value === $hairBrush.tool) ?? TOOLS[0]);
	/** which of the two or three colours a tap on the palette changes */
	let well = $state(0);
	const now = $derived(Math.min(well, $hairBrush.many - 1));
	/** @param {Partial<import('$lib/hair/hairPick.js').HairBrush>} patch */
	const set = (patch) => hairBrush.update((b) => ({ ...b, ...patch }));
	/** @param {string} c */
	const colour = (c) => set({ colours: $hairBrush.colours.map((x, i) => (i === now ? c : x)) });
	const blends = $derived(colours(tool.value) && $hairBrush.many > 1);
	const own = $derived(hair ? hairColour(/** @type {any} */ ($objectsGroup)?.getObjectByProperty('uuid', uuid)) : '#000000'); // tokens-ok: a colour to compare with, never painted
	const through = $derived(goesThrough($hairBrush, own));
	/** the highlights' width is the head's, not the brush's */
	const width = $derived(hair?.map && tool.value === 'lights' ? WIDTHS[mapOn(uuid)?.wide ?? 1] : 'medium');
	const sliders = $derived([
		{ id: 'hair-brush-size', label: 'Size', ...SIZES, at: $hairBrush.sizes[tool.value], first: tool.size, on: (/** @type {number} */ v) => set({ sizes: { ...$hairBrush.sizes, [tool.value]: v } }) },
		...(tool.value === 'strand' ? [] : tool.value === 'lights'
			? [{ id: 'hair-brush-share', label: 'How many', min: 5, max: 100, at: $hairBrush.share, first: START.share, on: (/** @type {number} */ v) => set({ share: v }) }]
			: [{ id: 'hair-brush-strength', label: 'Strength', min: 10, max: 100, at: $hairBrush.strength, first: START.strength, on: (/** @type {number} */ v) => set({ strength: v }) }]),
		...(blends ? [{ id: 'hair-brush-turn', label: 'Colours change at', ...TURN, at: $hairBrush.turn, first: START.turn, on: (/** @type {number} */ v) => set({ turn: v }) }] : [])
	]);
	onMount(() => {
		// the gizmo and the outline lie right over the hair: gone while the brush is in hand
		deselectObject();
		return () => {
			if (hair && !get(selectedObjects).length) selectObject(uuid);
		};
	});
	$effect(() => (ready ? undefined : attachHairBrush(uuid)));
	// the hair, or the object, is gone (somebody else may have taken it away)
	$effect(() => {
		if (!hair) onclose();
	});
</script>

<div id="hair-tools" class="flex flex-col gap-2">
	<div class="flex flex-wrap items-center gap-2">
		<!-- one row, also on a phone: it slides sideways, a second row pushed the looks out of sight -->
		<div class="tp-noscrollbar max-w-full overflow-x-auto"><Segmented id="hair-tool" style="flex-wrap:nowrap;max-width:none" label="Hair tool" options={[LOOKS, ...TOOLS].map(({ value, label, hint }) => ({ value, label, title: hint }))} value={ready ? LOOKS.value : tool.value} onchange={(/** @type {string} */ v) => ((ready = v === LOOKS.value), ready || set({ tool: v }))} /></div>
		{#if !ready && colours(tool.value)}
			<Segmented id="hair-many" label="Colours from root to tip" options={['1', '2', '3'].map((v) => ({ value: v, label: v }))} value={String($hairBrush.many)} onchange={(/** @type {string} */ v) => set({ many: +v })} />
			{#each $hairBrush.many > 1 ? $hairBrush.colours.slice(0, $hairBrush.many) : [] as c, i (i)}
				<button type="button" class={'h-7 w-7 rounded-sm border-2 ' + (i === now ? 'border-accent' : 'border-border-strong')} style:background={c} aria-pressed={i === now} aria-label={`Colour ${i + 1} from the root, ${c}`} onclick={() => (well = i)}></button>
			{/each}
			<input type="color" id="hair-any" class="h-7 w-9 cursor-pointer rounded-sm border border-border-strong bg-transparent" aria-label="Any colour" title="Any colour" value={$hairBrush.colours[now]} oninput={(e) => colour(e.currentTarget.value)} />
		{/if}
	</div>
	{#if ready}
		<!-- a phone has room for one row: it scrolls sideways, and the head stays in sight above it -->
		<div id="hair-looks" class="tp-noscrollbar grid gap-1.5 max-sm:flex max-sm:overflow-x-auto max-sm:pb-1" style="grid-template-columns:repeat(auto-fill,minmax(72px,1fr))" role="group" aria-label="Colour looks">
			{#each (list ?? []).filter((l) => suits(l, hair)) as look (look.id)}
				<button type="button" data-look={look.id} class={'flex flex-col items-center gap-0.5 max-sm:w-20 max-sm:shrink-0 rounded-sm border-2 p-0.5 text-center text-xs text-text-2 ' + (worn?.id === look.id && worn.map === hair?.map ? 'border-accent' : 'border-border-strong')} aria-pressed={worn?.id === look.id && worn.map === hair?.map} onclick={() => wear(look)}>
					<span use:turning={$reducedMotion} class="block aspect-square w-full rounded-sm" aria-hidden="true" style:background-image={`url(${SHEET.url})`} style:background-size={`${SHEET.turns * 100}% auto`} style:background-position={`${$reducedMotion ? (100 * 8) / (SHEET.turns - 1) : 0}% ${(100 * look.row) / Math.max(1, (list?.length ?? 1) - 1)}%`}></span>
					{look.label}
				</button>
			{/each}
		</div>
		{#if list && !list.length}<p class="text-xs text-text-muted">The looks could not be loaded. Close this and try again.</p>{/if}
	{:else if colours(tool.value)}
		<div id="hair-dots" class="flex flex-wrap gap-1.5" role="group" aria-label="Palette">
			{#each DOTS as c (c)}
				<button type="button" class={'h-6 w-6 rounded-full border-2 ' + (c === $hairBrush.colours[now] ? 'border-accent' : 'border-border-strong')} style:background={c} aria-label={'Colour ' + c} aria-pressed={c === $hairBrush.colours[now]} onclick={() => colour(c)}></button>
			{/each}
		</div>
	{/if}
	{#if ready}
		<p class="text-xs text-text-muted">A look takes the place of all colours by hand. Undo brings them back.</p>
	{:else if tool.value === 'lights'}
		<div class="flex flex-wrap items-center gap-2">
			<Segmented id="hair-lights-from" label="Where highlights start" options={LIGHTS} value={$hairBrush.from} onchange={(/** @type {string} */ v) => set({ from: v })} />
			{#if hair?.map}<Segmented id="hair-lights-width" label="How wide each highlight is, on the whole head" options={WIDE} value={width} onchange={(/** @type {string} */ v) => highlightWidth(uuid, v)} />{/if}
		</div>
	{:else if tool.value === 'strand'}
		<p class="text-xs text-text-muted">Each press colours one strand, from root to tip.</p>
	{:else if tool.value === 'inner'}
		<p class="text-xs text-text-muted">Only hair that lies under the rest takes the colour. It shows when the hair moves.</p>
	{:else if tool.value === 'colour' && $hairBrush.many > 1}
		<p class="text-xs text-text-muted">Two or three colours run from root to tip, on the whole hair.</p>
	{:else}
		<Segmented id="hair-where" label="Which part of the hair" options={WHERE} value={$hairBrush.where} onchange={(/** @type {string} */ v) => set({ where: v })} />
	{/if}
	{#if !ready}
	<div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-2">
		{#each sliders as { id, label, min, max, at, first, on } (id)}
			<label class="flex min-w-0 flex-1 items-center gap-2" for={id}>{label}<Slider {id} {label} {min} {max} step={1} width="110px" value={at} defaultValue={first} onchange={on} /></label>
		{/each}
	</div>
	{/if}
	<div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-2">
		{#if !ready}
		<span class="flex items-center gap-2"><Toggle id="hair-mirror" label="Both sides" checked={$hairBrush.mirror} onchange={(/** @type {boolean} */ v) => set({ mirror: v })} />Both sides</span>
		{#if tool.value === 'colour' || tool.value === 'lights'}
			<!-- what is suggested for the colour in hand stays a suggestion: only the other choice is kept -->
			<span class="flex items-center gap-2" title="Also colours the hair that hangs under what you see. On by itself for a colour lighter than the hair."><Toggle id="hair-through" label="Paint through all layers" checked={through} onchange={(/** @type {boolean} */ v) => set({ through: v === goesThrough($hairBrush, own, null) ? null : v })} />Paint through all layers</span>
		{/if}
		<span class="flex items-center gap-2"><Toggle id="hair-pinch-zoom" label="Two-finger zoom" checked={$brushPinchZoom} onchange={(/** @type {boolean} */ v) => brushPinchZoom.set(v)} />Two-finger zoom</span>
		{/if}
		{#if hair?.map}<Button id="hair-all-off" size="sm" onclick={() => colourHair(uuid, null)}>Take all off</Button>{/if}
	</div>
</div>
