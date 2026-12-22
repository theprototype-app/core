<script>
	// Inspector, Breakable: userData.breakable of a thing that stands on its own (breaking/breakSet.js: replicated, one undo
	// step a change). A lazy section.
	import Section from '../../ui/Section.svelte';
	import SliderRow from '../../ui/SliderRow.svelte';
	import Chips from '../../ui/Chips.svelte';
	import ThemedSelect from '../../ui/ThemedSelect.svelte';
	import Button from '../../ui/Button.svelte';
	import InsToggle from './InsToggle.svelte';
	import { sceneRevision } from '../../../stores/sceneStore';
	import { setPhysicsFor } from '$lib/physics';
	import { setBreakable, breakableOf, breakNotes, whyNot, BREAK_PRESETS } from '$lib/breaking/index.js';

	/** @type {{object: any}} */
	let { object } = $props();
	const cfg = $derived($sceneRevision >= 0 ? breakableOf(object?.userData?.breakable) : null);
	const why = $derived($sceneRevision >= 0 ? whyNot(object) || $breakNotes[object?.uuid] : '');
	const moves = $derived($sceneRevision >= 0 && object?.userData?.physics?.mode === 'dynamic');
	const presets = Object.keys(BREAK_PRESETS).map((k) => ({ value: k, label: k[0].toUpperCase() + k.slice(1), id: 'break-as-' + k }));
	/** what a preset says about how it breaks (not how long the pieces stay or how loud it is) */
	const kind = $derived(cfg && (Object.entries(BREAK_PRESETS).find(([, p]) => ['pattern', 'strength', 'hold', 'inside'].every((k) => /** @type {any} */ (p)[k] === /** @type {any} */ (cfg)[k]))?.[0] ?? ''));
	const HOLDS = [
		{ value: 'bottom', name: 'Its bottom' },
		{ value: 'edges', name: 'All its edges' },
		{ value: 'back', name: 'Its back' },
		{ value: 'none', name: 'Nothing (it breaks whole)' }
	];
	const INSIDES = [
		{ value: 'auto', name: 'Raw material' },
		{ value: 'same', name: 'The same as outside' },
		{ value: 'color', name: 'A color' }
	];
	const GRAINS = [
		{ value: 'auto', name: 'Along the longest side' },
		{ value: 'x', name: 'X' },
		{ value: 'y', name: 'Y' },
		{ value: 'z', name: 'Z' }
	];
	const WHY = { none: 'There is no solid mesh here to break.', skinned: 'A figure with bones cannot break.', hard: 'This mesh could not be cut into pieces. A simpler one may.', big: 'This mesh has too many triangles to break. Simplify it first.' };
	const set = (/** @type {any} */ patch) => setBreakable(object.uuid, patch);
	const color = $derived(cfg?.inside.startsWith('#') ? cfg.inside : '#b8b0a4'); // tokens-ok: a picker's starting colour
</script>

{#snippet pick(/** @type {string} */ id, /** @type {string} */ label, /** @type {any[]} */ items, /** @type {string} */ value, /** @type {(v: any) => void} */ onchange)}
	<div class="ui-row items-center gap-2">
		<span class="w-20 shrink-0 text-xs text-text-muted">{label}</span>
		<ThemedSelect {id} {items} {value} {onchange} />
	</div>
{/snippet}

<Section variant="panel" label="Breakable" closed={!cfg} aliases={['break', 'shatter', 'fracture', 'smash', 'destroy', 'debris', 'glass', 'brick', 'rubble', 'crack']}>
	<InsToggle id="break-on" checked={!!cfg} disabled={!cfg && !!why} onchange={(/** @type {any} */ e) => set(e.currentTarget.checked ? {} : null)}>Breaks when hit hard enough</InsToggle>
	{#if cfg}
		<Chips id="break-as" label="Breaks like" options={presets} value={kind || null} onpress={(/** @type {string} */ k) => set(BREAK_PRESETS[k])} />
		<SliderRow id="break-strength" label="Strength" min={0} max={1} step={0.01} value={cfg.strength} onchange={(strength) => set({ strength })} />
		<SliderRow id="break-pieces" label="Pieces" min={4} max={200} step={1} decimals={0} value={cfg.pieces} onchange={(pieces) => set({ pieces })} />
		{@render pick('break-hold', 'Held by', HOLDS, cfg.hold, (hold) => set({ hold }))}
		{@render pick('break-inside', 'Inside', INSIDES, cfg.inside.startsWith('#') ? 'color' : cfg.inside, (v) => set({ inside: v === 'color' ? color : v }))}
		{#if cfg.inside.startsWith('#')}<label class="ui-row items-center gap-2 text-xs text-text-muted"><span class="w-20 shrink-0">Inside color</span><input id="break-color" type="color" class="h-6 w-8 cursor-pointer rounded-sm border border-border-strong bg-transparent" value={color} onchange={(e) => set({ inside: e.currentTarget.value })} /></label>{/if}
		{#if cfg.pattern === 'wood'}{@render pick('break-grain', 'Grain', GRAINS, cfg.grain, (grain) => set({ grain }))}{/if}
		<SliderRow id="break-debris" label="Pieces stay (s)" min={1} max={120} step={1} decimals={0} value={cfg.debris} onchange={(debris) => set({ debris })} />
		<SliderRow id="break-dust" label="Dust" min={0} max={1} step={0.05} value={cfg.dust} onchange={(dust) => set({ dust })} />
		<SliderRow id="break-sound" label="Sound" min={0} max={1} step={0.05} value={cfg.sound} onchange={(sound) => set({ sound })} />
		<SliderRow id="break-seed" label="Variation" min={0} max={99} step={1} decimals={0} value={cfg.seed} onchange={(seed) => set({ seed })} />
		<InsToggle id="break-chain" checked={cfg.chain} onchange={(/** @type {any} */ e) => set({ chain: e.currentTarget.checked })}>Falling pieces break other things</InsToggle>
		<p class="text-[length:var(--fs-badge)] italic text-text-muted">It breaks while the game runs, in the same place for everyone. When the run stops it is whole again.</p>
	{/if}
	{#if cfg && moves && cfg.hold !== 'none'}
		<div id="break-moves" class="ui-row items-center gap-2 text-xs text-text-2">
			<span class="flex-1">It can move, so a hit breaks all of it at once. A wall that stands still breaks piece by piece.</span>
			<Button id="break-static" onclick={() => setPhysicsFor(object.uuid, { mode: 'static' })}>Make it stand still</Button>
		</div>
	{/if}
	{#if why}<p id="break-note" class="text-xs text-text-2">{/** @type {any} */ (WHY)[why]}</p>{/if}
</Section>
