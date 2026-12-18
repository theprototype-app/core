<script>
	// The one true slider row: label · range · number. One-way flow: render
	// from `value`, report through `onchange(next)` (replication stays at the
	// call site). Phase 64 layers the infinite-drag input on the label.
	//
	// 16-Q3: the trailing box is the shared DragRow field now — drag to scrub, type
	// with live updates, arrow keys stepping by one minor unit (Ctrl ×10, Shift
	// ×100). It used to be a plain <input type="number"> that only committed on
	// Enter/blur, which made its arrows look broken.
	//
	// 38 R5: drawn as the redesign's PropRow (label | slider | value box, fixed label
	// column, labels wrap) — every caller is an Inspector row. The value box is the SAME
	// DragRow with the SAME arguments as before (step, snap = step x 10, decimals,
	// min/max, mixed, id, ariaLabel), so scrubbing, modifiers, typing and clamping are
	// unchanged (SPEC §0).
	import PropRow from './PropRow.svelte';

	/** @type {{label?: string, value?: number, min?: number, max?: number, step?: number, decimals?: number, id?: string, mixed?: boolean, onchange?: (next: number) => void, onrelative?: ((apply: (old: number) => number) => void) | null, resetValue?: number, clipKey?: string, animate?: ((axis?: number) => void) | null, resetLabel?: string, onreset?: (() => void) | null}} */
	let {
		label = '',
		value = 0,
		min = 0,
		max = 1,
		step = 0.01,
		decimals = 2,
		id = undefined,
		// 17-D1: pass-through so a multi-selection with differing values shows a
		// dash in the box (the range thumb still sits on the primary's value)
		mixed = false,
		onchange = () => {},
		// card G4: `+=2` / `*=1.5` applied per member of a multi-selection (DragRow's prop)
		onrelative = null,
		// 43 J3: the default the field menu's Reset puts back, and the row's name in a copied section
		resetValue = undefined,
		clipKey = undefined,
		// AA2: the field menu's "Animate this"
		animate = null,
		// 78-int PL12: the changed mark names a preset / takes its own reset path
		resetLabel = '',
		onreset = null
	} = $props();
</script>

<PropRow
	{label}
	slider
	{id}
	{value}
	{decimals}
	{min}
	{max}
	{mixed}
	{step}
	snap={step * 10}
	ariaLabel={label}
	{resetValue}
	{resetLabel}
	{onreset}
	{clipKey}
	{animate}
	onchange={(next) => onchange(next)}
	{onrelative}
/>
