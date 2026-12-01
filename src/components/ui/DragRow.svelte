<script>
	import { keyLabel } from '$lib/keyLabel.js'; // mac-shortcut-labels: Cmd / Option on a Mac
	import {
		lengthUnit,
		angleUnit,
		factorFor,
		labelFor,
		displayDecimals,
		parseValue
	} from '$lib/units';
	import { autoFieldScope, fieldClip, nameNear } from '$lib/fieldMenu';
	import { withHistoryGesture } from '$lib/historyGesture';
	import { feelValue, wholeDetents } from '$lib/uiHaptics'; // 103 (H13): touch feedback on a scrub
	import { leftByKeyboard } from '$lib/keyboardNav'; // 53 A3: a field left by Enter/Esc keeps Tab navigating

	// THE numeric field (phase 64.2, rebuilt in 16-Q3). One control everywhere:
	// transform rows, the boxes beside sliders, and the loose number inputs that
	// used to be plain <input type="number">.
	//
	//   drag horizontally  scrub the value (Shift = fine, Ctrl = snap to `snap`)
	//   click              caret, type freely — updates apply LIVE, no Enter needed
	//   ArrowUp / Down     +/- one MINOR unit (0.01 at 2 decimals), Ctrl x10,
	//                      Shift x100; integer fields (decimals 0) step by 1/10/100
	//   Esc                back to the value you started with, then blur
	//
	// 37 R26: each scrub, and each typing session (focus -> Enter / Esc / blur, arrows
	// included), is ONE history gesture ($lib/historyGesture): whatever the consumer records
	// while it runs folds into one undo step, and an Esc that lands back where it started
	// leaves none.
	// It stays a real <input> the whole time (no button/typing mode swap): the caret
	// is always available, ids keep working for tests and labels, and touch gets the
	// numeric keypad via inputmode. type="text" on purpose — the native number
	// spinner would fight our own arrow-key steps.
	// 19-A: `onscrubstart` fires when a drag-scrub actually BEGINS — the 3px dead
	// zone crossed, so a plain click never fires it — and `onscrubend` when that
	// scrub's pointer is released. Typed input and arrow steps do NOT fire either
	// (there is no gesture to bracket); consumers that need those debounce
	// `onchange` instead.
	// #20 P2: `nodrag` puts the class xyflow looks for on the WRAPPER. Its drag filter
	// tests `.nodrag, .nodrag *`, so one class on the wrapper covers the input inside.
	// WHEN IT MATTERS is narrower than it looks, and worth knowing before anyone
	// "simplifies" it away: `onPointerDown` below calls `preventDefault()` only
	// `if (!focused)`, which is already enough to keep xyflow off a drag that starts on
	// a COLD field. The class earns its place on the SECOND drag — the field now has
	// focus, nothing is prevented, and without it the node card moves instead
	// (measured: the card jumped from (60,40) to (125,50) while the value scrubbed).
	// node-drag-fields section 7 is that case; a suite that only drags a cold field
	// passes with the class removed.
	/** @type {{label?: string, value?: number, step?: number, snap?: number, decimals?: number, min?: number, max?: number, accent?: string, id?: string, title?: string, ariaLabel?: string, mixed?: boolean, disabled?: boolean, nodrag?: boolean, unit?: 'length'|'angle'|'angleDeg'|'', onchange?: (next: number) => void, onscrubstart?: () => void, onscrubend?: () => void, detents?: number[]}} */
	let {
		label = '',
		value = 0,
		step = 0.01, // units per pixel of horizontal drag
		snap = 0.5, // Ctrl rounds a DRAG to multiples of this
		decimals = 2,
		min = -Infinity,
		max = Infinity,
		accent = '', // text color class for the label (axis colors)
		id = undefined,
		title = '',
		ariaLabel = '',
		// 17-D1: the selection disagrees on this value — show a dash instead of one
		// member's number. Editing still commits a real value (to the whole set),
		// and `value` stays the primary's so scrubs/arrow steps have an origin.
		mixed = false,
		// 19-A P3: a row whose parameter does not apply right now (the loop-cut
		// position at cuts > 1). The value still SHOWS and the title says why —
		// no scrub, no typing, no arrow steps. Default off: ~40 call sites untouched.
		disabled = false,
		nodrag = false,
		// #20 P3: what this field HOLDS - 'length' (metres), 'angle' (radians) or
		// 'angleDeg' (degrees). Opts it into display units + typed suffixes; absent = a
		// plain number. See $lib/units.js for why the two angle kinds are both needed.
		unit = '',
		onchange = () => {},
		onscrubstart = () => {},
		onscrubend = () => {},
		// 103 (H13): values a scrub stops on with a firmer pulse (the row's default); 0 and, on a
		// fractional field, every whole number (in the DISPLAYED unit) are detents already
		detents = []
	} = $props();

	/** @param {number} n */
	const clamp = (n) => Math.min(max, Math.max(min, n));

	// ---- #20 P3 units ---------------------------------------------------------
	// `unit` opts a field into the display units. Everything below
	// keeps working in the INTERNAL unit — `value`, `step`, `min`, `max` and every
	// commit — and only the DISPLAYED number and the typed text cross the boundary.
	// A field with no `unit` takes the identity path, which is what leaves ~40 existing
	// call sites byte-identical.
	const uKind = $derived(
		unit === 'length' || unit === 'angle' || unit === 'angleDeg' ? unit : null
	);
	const uName = $derived(uKind === 'length' ? $lengthUnit : uKind ? $angleUnit : '');
	/** internal units per ONE display unit (1 when unitless) */
	const uFactor = $derived(uKind ? factorFor(uKind, uName) : 1);
	/** decimals to SHOW: a field wanting mm precision in metres wants 0 in mm */
	const dispDecimals = $derived(uKind ? displayDecimals(decimals, uKind, uName) : decimals);
	const uLabel = $derived(uKind ? labelFor(uKind, uName) : '');

	/** internal -> the string in the box */
	/** @param {number} n */
	const fmt = (n) => (Number(n ?? 0) / uFactor).toFixed(dispDecimals);
	/** round an internal value to the precision the box can actually show */
	/** @param {number} n */
	const quantize = (n) => Number(Number((n ?? 0) / uFactor).toFixed(dispDecimals)) * uFactor;
	/**
	 * one minor unit for the keyboard, in INTERNAL units: 0.01 at 2 decimals, 1 for
	 * integers — but measured against what is DISPLAYED, so one press moves the last
	 * visible digit whatever the unit (otherwise ArrowUp in mm does nothing visible)
	 */
	const minorStep = $derived(
		(dispDecimals > 0 ? Number(Math.pow(10, -dispDecimals).toFixed(dispDecimals)) : 1) * uFactor
	);

	let focused = $state(false);
	let typed = $state('');
	let scrubbing = $state(false);
	/** @type {any} */
	let inputEl = $state(null);
	let entryValue = 0;
	let startValue = 0;
	let startX = 0;
	/** the history gesture the next commit belongs to (37 R26); null = none open
	 * @type {object|null} */
	let gesture = null;
	/** true while Esc blurs the field, so the blur's `change` cannot re-commit the typed text */
	let reverting = false;

	// while typing show exactly what was typed; otherwise render the live value
	// (or an em-dash when the selection holds several different values)
	const display = $derived(focused ? typed : mixed ? '—' : fmt(value));

	/** @param {number} next */
	function commit(next) {
		if (!Number.isFinite(next)) return;
		withHistoryGesture(gesture, () => onchange(clamp(next)));
	}

	/** @param {any} event */
	function onInput(event) {
		typed = event.currentTarget.value;
		// P3: on a unit field the text may carry its OWN suffix — `12cm` in a metres
		// field is 0.12 — so parsing goes through units.js, which falls back to "the
		// unit on display" for a bare number. Unitless fields keep parseFloat exactly.
		const next = uKind ? parseValue(typed, uKind, uName) : parseFloat(typed);
		// LIVE: every keystroke that parses applies immediately (16-Q3 — it used to
		// wait for Enter, so arrow keys inside the box looked like they did nothing)
		if (Number.isFinite(next)) {
			commit(next);
			liveText = typed;
		}
	}

	/** 37 R1: the text the last LIVE commit applied. Enter blurs, and the blur fires the
	 * native `change` with that same text — re-committing it applied a selection's typed
	 * rotation TWICE (90° → 180°: the multi rows drive a per-gesture pivot handle). A change
	 * that repeats it is skipped; any other change (autofill, a spinner) still commits.
	 * 37 R26: while Esc reverts, the blur's `change` carries stale text — ignored too. */
	let liveText = '';
	/** @param {any} event */
	function onChange(event) {
		if (reverting || event.currentTarget.value === liveText) return;
		onInput(event);
	}

	/**
	 * Keydown AND the pointer trio as DIRECT listeners rather than Svelte's
	 * delegated `onkeydown`/`onpointerdown` attributes. Delegated handlers only run
	 * once the event reaches the app root, and the panels this field lives in stop
	 * both on the way up (the drawer's own drag/resize wiring swallows pointerdown,
	 * the flowbite dialog handles Escape): Esc-to-revert did nothing, and a drag
	 * started with no origin recorded, so the very first movement jumped the value
	 * by the pointer's absolute X. Listening on the element itself sidesteps all of
	 * that. @param {any} node
	 */
	function keys(node) {
		node.addEventListener('keydown', onKeydown);
		return { destroy: () => node.removeEventListener('keydown', onKeydown) };
	}

	/** The pointer trio rides the WRAPPER, so a scrub can start anywhere on the
	 *  field — including the axis label, which is where a hand naturally lands (the
	 *  old single-button control had no such gap). @param {any} node */
	function drag(node) {
		node.addEventListener('pointerdown', onPointerDown);
		node.addEventListener('pointermove', onPointerMove);
		node.addEventListener('pointerup', onPointerUp);
		return {
			destroy: () => {
				node.removeEventListener('pointerdown', onPointerDown);
				node.removeEventListener('pointermove', onPointerMove);
				node.removeEventListener('pointerup', onPointerUp);
			}
		};
	}

	/** @param {any} event */
	function onKeydown(event) {
		const up = event.key === 'ArrowUp';
		const down = event.key === 'ArrowDown';
		if (up || down) {
			// Ctrl = x10, Shift = x100; left/right stay with the caret
			const factor = event.shiftKey ? 100 : event.ctrlKey || event.metaKey ? 10 : 1;
			const delta = minorStep * factor * (up ? 1 : -1);
			const next = clamp(Number((Number(value) + delta).toFixed(6)));
			typed = fmt(next);
			commit(next);
			event.preventDefault(); // never let the browser scroll or re-step
			return;
		}
		if (event.key === 'Escape') {
			commit(entryValue);
			typed = fmt(entryValue);
			// 37 R26 (Q1): the blur below fires the browser's `change` with the TYPED text still
			// in the box (the reset of the text lands a render later), and that re-committed
			// the typed value — so Esc reverted arrow steps and not typing. Put the text back
			// now and ignore that one `change`.
			if (inputEl) inputEl.value = typed;
			reverting = true;
			try {
				inputEl?.blur();
			} finally {
				reverting = false;
			}
			leftByKeyboard();
			event.preventDefault();
			event.stopPropagation();
		} else if (event.key === 'Enter') {
			inputEl?.blur();
			leftByKeyboard();
		}
	}

	/** @param {any} event */
	function onFocus(event) {
		focused = true;
		liveText = '';
		gesture = {}; // a typing session
		entryValue = Number(value) || 0;
		typed = fmt(value);
		// select all so typing REPLACES, the usual expectation for a value field
		const target = event.currentTarget;
		requestAnimationFrame(() => target?.select?.());
	}

	function onBlur() {
		focused = false;
		scrubbing = false;
		gesture = null;
	}

	/** @param {any} event */
	function onPointerDown(event) {
		if (disabled) return;
		if (event.button !== 0) return;
		startValue = Number(value) || 0;
		startX = event.clientX;
		felt = null;
		scrubbing = false;
		// 16-Q6: block the default so a scrub never places or drags the CARET (you could
		// watch it skate left and right through the digits). Focus is granted on release
		// instead — see onPointerUp — which is also what makes click-to-type work.
		if (!focused) event.preventDefault();
	}

	/** @param {any} event */
	function onPointerMove(event) {
		if (disabled) return;
		if (event.buttons !== 1) return;
		const dx = event.clientX - startX;
		if (!scrubbing) {
			if (Math.abs(dx) < 3) return; // dead zone keeps a click a click
			scrubbing = true;
			event.currentTarget.setPointerCapture?.(event.pointerId);
			gesture = {}; // a scrub is its own step, even on a field you were typing in
			withHistoryGesture(gesture, onscrubstart);
		}
		// dragging must not smear a text selection across the field
		document.getSelection?.()?.removeAllRanges?.();
		let next = startValue + dx * step * (event.shiftKey ? 0.1 : 1);
		if (event.ctrlKey || event.metaKey) next = Math.round(next / snap) * snap;
		// 16-Q5: quantize to the field's own precision. A raw scrub produced values
		// like 0.7999999999999999, which then leaked into menus and saved settings —
		// what you SEE is what gets stored.
		// quantize to what the box can SHOW, which on a unit field is the display
		// precision converted back — otherwise a metres field displayed in mm rounds
		// the scrub to whole millimetres' worth of metres and stutters
		next = quantize(clamp(next));
		feelScrub(next);
		typed = fmt(next);
		commit(next);
	}

	/** the value the last scrub feedback measured from @type {number | null} */
	let felt = null;
	/** 103 (H13): tick / detent / limit for one scrub step, measured in the displayed unit @param {number} next */
	function feelScrub(next) {
		const prev = felt ?? startValue;
		felt = next;
		const a = prev / uFactor;
		const b = next / uFactor;
		const marks = [0, ...detents.map((d) => d / uFactor), ...(dispDecimals > 0 ? wholeDetents(a, b) : [])];
		feelValue(a, b, { min: min / uFactor, max: max / uFactor, detents: marks });
	}

	/** @param {any} event */
	function onPointerUp(event) {
		if (disabled) return;
		// read the flag BEFORE anything clears it — both branches below do, and a
		// blur racing the release would too (onBlur resets it as well)
		const wasScrubbing = scrubbing;
		scrubbing = false;
		if (wasScrubbing) {
			event.currentTarget.releasePointerCapture?.(event.pointerId);
			withHistoryGesture(gesture, onscrubend);
			// typing after a scrub on a focused field is the next step
			gesture = focused ? {} : null;
			return;
		}
		// a click that did not scrub = "let me type it" (anywhere on the field)
		inputEl?.focus();
	}

	// 43 J3: a value box standing on its own inside the Inspector (not inside a row that
	// answers for it) is a clipboard field — copy / paste / reset ($lib/fieldMenu). Inert
	// anywhere else, and nothing about scrubbing or typing changes.
	const clipScope = autoFieldScope();
	/** @type {HTMLElement|null} */
	let wrapEl = $state(null);
	/** @returns {any} */
	function clipSpec() {
		if (!clipScope) return null;
		return {
			kind: 'number',
			name: ariaLabel || label || title || nameNear(wrapEl) || 'Value',
			get: () => value,
			// straight to onchange: commit() would swap the paste's history gesture for this field's
			set: (/** @type {number} */ next) => Number.isFinite(next) && onchange(clamp(next)),
			unit,
			min,
			max,
			disabled
		};
	}
	$effect(() => clipScope?.section?.add(clipSpec));
</script>

<div class="dn-wrap" class:nodrag class:nopan={nodrag} class:dn-scrub={scrubbing} class:dn-focus={focused} class:dn-disabled={disabled} use:drag bind:this={wrapEl} use:fieldClip={clipSpec}>
	{#if label}
		<span class={'dn-label ' + accent}>{label}</span>
	{/if}
	<input
		bind:this={inputEl}
		{id}
		type="text"
		inputmode="decimal"
		autocomplete="off"
		spellcheck="false"
		class="dn-input tabular-nums"
		aria-label={ariaLabel || label || 'value'}
		title={title ||
			(uKind
				? keyLabel(`Drag to scrub · type to set (a suffix wins: 12cm, 4in, 90deg) · ↑↓ steps (Ctrl ×10, Shift ×100) · Esc reverts`)
				: keyLabel('Drag to scrub · type to set · ↑↓ steps (Ctrl ×10, Shift ×100) · Esc reverts'))}
		value={display}
		{disabled}
		use:keys
		oninput={onInput}
		onchange={onChange}
		onfocus={onFocus}
		onblur={onBlur}
	/>
	<!-- P3: the unit on display, so a number is never ambiguous. Shown only on fields
	     that opted in, which is why no existing row grows any chrome. -->
	{#if uLabel}
		<span class="dn-unit" aria-hidden="true">{uLabel}</span>
	{/if}
</div>

<style>
	.dn-wrap {
		display: flex;
		align-items: center;
		gap: 4px;
		min-width: 0;
		flex: 1 1 auto;
		border-radius: 3px;
		/* 36 U1: the well follows the theme and states its own ink — the label used to INHERIT, which read black
		   (1.8:1) wherever a panel set a background and no colour (Configure Scene ▸
		   Physics ▸ Height). An accent class on the label still wins over the inherited ink. */
		border: 1px solid var(--border-input);
		background: var(--surface-inset);
		color: var(--text-2);
		padding: 1px 6px;
	}
	.dn-wrap:hover {
		border-color: var(--border-strong);
	}
	.dn-wrap.dn-focus {
		border-color: var(--accent);
	}
	.dn-wrap.dn-scrub {
		border-color: var(--accent-text);
		/* 16-Q6: a scrub must not smear a selection or show a caret */
		user-select: none;
	}
	.dn-wrap.dn-scrub .dn-input {
		user-select: none;
		caret-color: transparent;
	}
	.dn-label {
		flex: 0 0 auto;
		font-size: 0.75rem;
		font-weight: 600;
		user-select: none;
	}
	/* the unit on display: quiet, never competing with the number it annotates */
	.dn-unit {
		flex: 0 0 auto;
		font-size: 0.625rem;
		line-height: 1;
		color: var(--text-faint);
		user-select: none;
		pointer-events: none;
	}
	.dn-input {
		min-width: 0;
		flex: 1 1 auto;
		width: 100%;
		border: 0;
		background: transparent;
		padding: 1px 0;
		font-size: 0.75rem;
		line-height: 1.15rem;
		text-align: right;
		color: var(--text);
		/* the field IS the drag handle when you are not typing */
		cursor: ew-resize;
		touch-action: none;
	}
	.dn-wrap.dn-focus .dn-input {
		cursor: text;
	}
	.dn-wrap.dn-disabled {
		opacity: 0.45;
	}
	.dn-wrap.dn-disabled .dn-input {
		cursor: default;
	}
	/* the app's global input ring would double up on the wrapper's border */
	.dn-input:focus {
		outline: none !important;
		box-shadow: none !important;
	}
</style>
