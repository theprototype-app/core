<script>
	// THE ORIENTATION CONTROL ON THE GIZMO ITSELF: a small chip beside the gizmo that names the frame the
	// handles are in (World / Local / Face / Custom) and opens the same choices the Inspector's Transform
	// block has. It follows the gizmo ($gizmoChipAt: the gizmo's centre and its handles' reach, written by
	// multiTransform's tick only when it moved), stands down while a handle is dragged, and is a 44 px target
	// on a touch screen. It sits just past the handles, BELOW the gizmo when that spot shows the viewport and
	// otherwise above, right or left of it: on a phone the selection strip and the auto-quality notice take
	// the band under the gizmo, and a chip under them could not be pressed. No free side = no chip (the
	// Inspector's block is the same control).
	// PER PERSON, SESSION ONLY: see $lib/gizmo/gizmoOrientation.js.
	import Icon from '../ui/Icon.svelte';
	import ContextMenu from '../ContextMenu.svelte';
	// THE PUCK'S AXIS CHIPS (owner pick 2 Dec 2026, V1): with the puck (style C) a row of 44 px chips
	// X Y Z | XY YZ XZ sits beside the orientation chip. A picked chip holds the puck's drags to that axis or
	// plane in the orientation in force (faces.js lockHit) and draws a long line through the object for an
	// axis; the same chip again = free, which is the default. Seated like the chip: next to it, on a spot
	// that shows the viewport, else not drawn.
	import { gizmoOrientation, gizmoChipAt, gizmoFacePicking, gizmoFrameTurning, gizmoAxisLock, AXIS_LOCKS, ORIENTATION_LABEL, gizmoReadoutOn } from '$lib/gizmo/gizmoOrientation.js';
	import { chipDock } from '$lib/gizmo/chipDock.js';
	import { activeGizmoStyle, gizmoChips } from '$lib/gizmo/gizmoPrefs.js';
	import { coarsePointer } from '$lib/inputDevice.js';
	import { get } from 'svelte/store';
	import { TControls, transformMode } from '../../stores/sceneStore';
	import { orientationRows, gizmoMenuRows, axisMenuRows, gizmoMenuAt, gizmoAxisField, applyAxisField, installGizmoHold } from '$lib/gizmo/gizmoMenu.js';

	/** @type {{x: number, y: number, items: any[]} | null} */
	let menu = $state(null);

	/** [dx, dy] of each side, in the order they are tried */
	const SIDES = /** @type {const} */ ([
		['below', 0, 1],
		['above', 0, -1],
		['right', 1, 0],
		['left', -1, 0]
	]);
	/** half the chip's own size on that axis, so its near edge clears the handles */
	const HALF = { x: 40, y: 22 };
	/** @type {{x: number, y: number} | null} where the chip's centre goes */
	let spot = $state(null);
	let side = 'below';
	let pickedAt = 0;

	/** @param {{x: number, y: number, reach: number}} at @param {string} name */
	function centreFor(at, name) {
		const s = SIDES.find((row) => row[0] === name) ?? SIDES[0];
		return { x: at.x + s[1] * (at.reach + HALF.x), y: at.y + s[2] * (at.reach + HALF.y) };
	}
	/** the first side whose spot shows the viewport (nothing of the app's chrome over it) @param {{x: number, y: number, reach: number}} at */
	function freeSide(at) {
		for (const [name] of SIDES) {
			const c = centreFor(at, name);
			if (c.x < HALF.x + 4 || c.x > window.innerWidth - HALF.x - 4 || c.y < HALF.y + 4 || c.y > window.innerHeight - HALF.y - 4) continue;
			const top = document.elementFromPoint(c.x, c.y);
			if (!top || top.tagName === 'CANVAS' || top.closest('#gizmo-orient-chip')) return name;
		}
		return null;
	}
	/** the axis row: 6 chips of 44 px and the gap between the axes and the planes; its centre */
	const ROW = { w: 6 * 44 + 10, h: 44 };
	/** @type {{x: number, y: number} | null} */
	let rowSpot = $state(null);
	/** is the row's band on the viewport (nothing of the app's chrome over its ends or middle)? @param {{x: number, y: number}} c */
	function rowFree(c) {
		if (c.y < ROW.h / 2 + 4 || c.y > window.innerHeight - ROW.h / 2 - 4) return false;
		for (const dx of [-ROW.w / 2 + 22, 0, ROW.w / 2 - 22]) {
			const top = document.elementFromPoint(c.x + dx, c.y);
			if (top && top.tagName !== 'CANVAS' && !top.closest('#gizmo-axis-chips')) return false;
		}
		return true;
	}
	// 1.92 C7 (owner pictures 5 + addendum 3): the chips mode of the style in force. 'off' = no chip (a non-World frame
	// keeps a tiny tag by the gizmo's centre); 'compact' = one pill that reads the state, a tap on its lock half opens the
	// full row in place, a pick or a tap outside folds it; 'open' = the full row always
	const chipsMode = $derived($gizmoChips);
	let unfolded = $state(false);
	const rowWanted = $derived(chipsMode === 'open' || (chipsMode === 'compact' && unfolded));
	/** on a coarse pointer the chips sit on ONE fixed line above the bottom bar (chipDock), never on the object */
	const coarse = coarsePointer();
	/** the dock's centre (coarse pointer): one fixed line, slid sideways off the gizmo; asked again with the layout
	 * @type {{x: number, y: number, aside: string} | null} */
	let dock = null;
	/** the compact pill's whole width, as last measured whole @type {number} */
	let wideW = 200;
	/** r5: the gizmo is on the dock line and only the lock half fits beside it (a phone): the orientation half stands
	 * down (the open row brings it back, over the gizmo's reach) */
	let narrow = $state(false);
	/** the same, read by the seat (the effect that seats must not read `narrow`, it writes it) */
	let isNarrow = false;
	/** where the row sits from the chip (px down; 0 = no row). A plain mirror: the effect that seats the chip
	 * writes `rowSpot` and must not also read it */
	let rowDy = 0;
	/** next to the chip: further out on its own side (below / above), else under or over it
	 * @param {{x: number, y: number} | null} chip @param {boolean} ask read the layout for a free spot now */
	function seatRow(chip, ask) {
		if (!chip || !rowWanted) {
			rowDy = 0;
			rowSpot = null;
			return;
		}
		const x = Math.min(Math.max(chip.x, ROW.w / 2 + 4), window.innerWidth - ROW.w / 2 - 4);
		if (ask || !rowDy) {
			const gap = HALF.y + ROW.h / 2 + 2;
			rowDy = 0;
			for (const dy of side === 'above' ? [-gap, gap] : [gap, -gap])
				if (rowFree({ x, y: chip.y + dy })) {
					rowDy = dy;
					break;
				}
		}
		rowSpot = rowDy ? { x, y: chip.y + rowDy } : null;
	}
	// 1.91 (owner report 2 Dec, B2; claude:9): a lock the person cannot SEE never acts. A style change clears it at once
	// (1.92: whatever the style; each style has its own chips mode), and so does 'off'; a lock that stays unseen (no
	// free side, the gizmo off screen, Play, no selection) clears after a short grace, so the hide during a handle
	// drag and a one-frame reseat keep it. Seen = the open row, or the compact pill (it reads 'Local · Z')
	const lockShown = $derived(!!rowSpot || (!!spot && chipsMode === 'compact'));
	let lastStyle = get(activeGizmoStyle);
	$effect(() => {
		const style = $activeGizmoStyle;
		if (style === lastStyle) return;
		lastStyle = style;
		unfolded = false;
		if (get(gizmoAxisLock)) gizmoAxisLock.set(null);
	});
	$effect(() => {
		if (chipsMode === 'off' && $gizmoAxisLock) gizmoAxisLock.set(null);
	});
	$effect(() => {
		if (lockShown || !$gizmoAxisLock) return;
		/** @type {any} */
		let timer;
		const check = () => {
			if (lockShown || !get(gizmoAxisLock)) return;
			// a gizmo menu open beside the gizmo can take the chips' side: nothing drags meanwhile, and the menu shows the lock
			if (/** @type {any} */ (get(TControls))?.dragging || get(gizmoReadoutOn) || get(gizmoMenuAt)) timer = setTimeout(check, 300);
			else gizmoAxisLock.set(null);
		};
		timer = setTimeout(check, 400);
		return () => clearTimeout(timer);
	});
	/** @param {string} axis */
	function pickAxis(axis) {
		gizmoAxisLock.set($gizmoAxisLock === axis ? null : /** @type {any} */ (axis));
		unfolded = false; // compact: a pick folds the row back into the pill
	}
	// compact: a tap anywhere outside the open row and the pill folds it back
	$effect(() => {
		if (!unfolded) return;
		/** @param {PointerEvent} e */
		const away = (e) => {
			const t = /** @type {Element | null} */ (e.target);
			if (!t?.closest?.('#gizmo-axis-chips, #gizmo-chip-pill')) unfolded = false;
		};
		document.addEventListener('pointerdown', away, true);
		return () => document.removeEventListener('pointerdown', away, true);
	});
	/** is the chip seated? A plain mirror of `spot`: the effect below writes `spot` and must not also read it */
	let seated = false;
	/** @param {{x: number, y: number} | null} next */
	function put(next) {
		seated = !!next;
		spot = next;
		seatRow(next, rowAsk);
	}
	let rowAsk = false;
	/** @param {{x: number, y: number, reach: number} | null} at @param {boolean} ask read the layout for a free side now */
	function seat(at, ask) {
		if (!at || chipsMode === 'off') {
			if (seated) put(null);
			return;
		}
		if (coarse) {
			// the dock: the pill alone (44 px), or the orientation chip over the row (2 x 44 px)
			const open = rowWanted;
			// the pill's own width (it reads 'Local · Axis' or longer), else a budget
			// (measured while whole: the narrow pill is the lock half alone)
			if (!open && !isNarrow) wideW = Math.ceil(document.getElementById('gizmo-chip-pill')?.getBoundingClientRect().width || wideW);
			if (ask || dock == null || !seated) dock = chipDock(open ? ROW.w : wideW, open ? 92 : 44, at, { narrow: open ? 0 : 44 });
			isNarrow = !open && dock?.aside === 'narrow';
			narrow = isNarrow; // a write only (an equal value notifies nothing)
			if (dock != null) {
				const { x, y: dockY } = dock;
				seated = true;
				spot = { x, y: open ? dockY - 23 : dockY };
				rowSpot = open ? { x, y: dockY + 23 } : null;
				return;
			}
			// no free line, nor a spot beside or over the gizmo (a panel over the screen's foot): beside the gizmo, as with a mouse, so a lock
			// stays on screen (a lock not on screen is cleared)
		}
		rowAsk = ask || !seated;
		if (ask || !seated) {
			pickedAt = performance.now();
			const free = freeSide(at);
			if (!free) {
				if (seated) put(null);
				return;
			}
			side = free;
		}
		put(centreFor(at, side));
	}
	// the chip follows the gizmo every frame it moves; which side is free is asked a few times a second (it
	// reads layout), and again on a slow timer for chrome that arrives while the gizmo stands still (a toast)
	$effect(() => {
		void rowWanted;
		seat($gizmoChipAt, performance.now() - pickedAt > 250);
	});
	$effect(() => {
		const timer = setInterval(() => seat($gizmoChipAt, true), 700);
		return () => clearInterval(timer);
	});
	/** the lock as the pill shows it @param {string | null} lock */
	const lockTint = (lock) => (lock && lock.length === 1 ? lock.toLowerCase() : '');

	// 1.92 C3: on the puck, Resize goes along the object's own axes whatever the orientation, and the chip says so
	const resizeLocal = $derived($activeGizmoStyle === 'C' && $transformMode === 'scale' && $gizmoOrientation === 'world');
	const label = $derived(resizeLocal ? 'Local (resize)' : (/** @type {Record<string, string>} */ (ORIENTATION_LABEL)[$gizmoOrientation] ?? 'World'));
	const armed = $derived($gizmoFacePicking || $gizmoFrameTurning);

	/** C6: the orientation menu's rows: the same rows as the gizmo menu's Orientation section (gizmoMenu.js) */
	function items() {
		return [{ section: 'Gizmo orientation' }, ...orientationRows({ link: true, resizeLocal })];
	}
	// C5: the gizmo menu (a hold on the gizmo's centre, or 'Gizmo menu…' above) opens here, beside the gizmo
	$effect(() => {
		const at = $gizmoMenuAt;
		// gizmo-hold-axis: a hold on one axis handle opens that axis's menu, its last row the whole gizmo menu
		if (at) menu = { x: at.x, y: at.y, items: at.axis && at.mode ? axisMenuRows(at.mode, at.axis) : gizmoMenuRows() };
	});
	/** the axis field: focus once it is drawn, Enter applies (one undo step), Esc or leaving it cancels @param {HTMLInputElement} el */
	function axisFieldMount(el) {
		el.focus();
		el.select();
	}
	/** @param {KeyboardEvent} e */
	function axisFieldKey(e) {
		e.stopPropagation(); // the viewport's shortcuts (G, R, S, Delete) stay out of the field
		if (e.key === 'Enter') {
			e.preventDefault();
			applyAxisField(/** @type {HTMLInputElement} */ (e.currentTarget).value);
		} else if (e.key === 'Escape') {
			e.preventDefault();
			gizmoAxisField.set(null);
		}
	}
	// keyed on the element alone: the controls' store notifies on every press, and a re-run's cleanup would stop the hold
	const holdDom = $derived(/** @type {any} */ ($TControls)?.domElement ?? null);
	$effect(() => {
		const dom = holdDom;
		if (dom) return installGizmoHold(dom);
	});

	/** @param {MouseEvent} e */
	function open(e) {
		const r = /** @type {HTMLElement} */ (e.currentTarget).getBoundingClientRect();
		menu = { x: r.left, y: r.bottom + 4, items: items() };
	}
</script>

{#if spot}
	<div id="gizmo-chip-pill" class="gizmo-chip-pill" style:left={spot.x + 'px'} style:top={spot.y + 'px'} data-chips={chipsMode} data-narrow={narrow && chipsMode === 'compact' && !rowSpot ? '1' : undefined}>
		{#if !(narrow && chipsMode === 'compact' && !rowSpot)}
		<button
			type="button"
			id="gizmo-orient-chip"
			class="gizmo-orient-chip"
			class:gizmo-orient-armed={armed}
			aria-haspopup="menu"
			aria-expanded={!!menu}
			aria-label={'Gizmo orientation: ' + label}
			title={'Gizmo orientation: ' + label}
			data-orientation={$gizmoOrientation}
			onclick={open}
		>
			<span class="gizmo-orient-face">
				<Icon name="move-3d" size={16} aria-hidden="true" />
				<span>{$gizmoFacePicking ? 'Pick a face' : $gizmoFrameTurning ? 'Turning' : label}</span>
			</span>
		</button>
		{/if}
		{#if chipsMode === 'compact' && !rowSpot}
			<button
				type="button"
				id="gizmo-lock-pill"
				class="gizmo-orient-chip"
				aria-expanded="false"
				aria-label={$gizmoAxisLock ? 'Axis lock ' + $gizmoAxisLock + ': show the axis chips' : 'No axis lock: show the axis chips'}
				title={$gizmoAxisLock ? 'Held to ' + $gizmoAxisLock + ' (tap for the axis chips)' : 'Hold to an axis'}
				data-lock={$gizmoAxisLock ?? ''}
				onclick={() => (unfolded = true)}
			>
				<span class="gizmo-orient-face gizmo-lock-face">
					{#if $gizmoAxisLock}<span class="gizmo-axis-letter" data-tint={lockTint($gizmoAxisLock)}>{$gizmoAxisLock}</span>{:else}Axis{/if}
				</span>
			</button>
		{/if}
	</div>
{/if}
{#if spot && rowSpot}
	<div id="gizmo-axis-chips" class="gizmo-axis-row" role="toolbar" aria-label="Hold the gizmo to an axis" style:left={rowSpot.x + 'px'} style:top={rowSpot.y + 'px'}>
		{#each AXIS_LOCKS as axis (axis)}
			<button
				type="button"
				class="gizmo-axis-chip"
				class:gizmo-axis-plane={axis.length === 2}
				data-axis={axis}
				aria-pressed={$gizmoAxisLock === axis}
				title={$gizmoAxisLock === axis ? 'Free drag again' : axis.length === 1 ? 'Hold to the ' + axis + ' axis' : 'Hold to the ' + axis + ' plane'}
				onclick={() => pickAxis(axis)}
			>
				<span class="gizmo-axis-face" data-tint={axis.toLowerCase()}>{axis}</span>
			</button>
		{/each}
	</div>
{/if}
{#if chipsMode === 'off' && $gizmoChipAt && $gizmoOrientation !== 'world'}
	<!-- 1.92 C7: chips off, a frame that is not World is never invisible: a tiny muted tag by the gizmo's centre -->
	<span id="gizmo-frame-tag" class="gizmo-frame-tag" style:left={$gizmoChipAt.x + 'px'} style:top={$gizmoChipAt.y + 18 + 'px'}>{label}</span>
{/if}
{#if $gizmoAxisField}
	{@const f = $gizmoAxisField}
	<div id="gizmo-axis-field" class="gizmo-axis-field" style:left={f.x + 'px'} style:top={f.y + 'px'} data-axis={f.axis} data-mode={f.mode}>
		<label>
			<span class="gizmo-axis-letter" data-tint={f.axis.toLowerCase()}>{f.axis}</span>
			<input
				use:axisFieldMount
				type="text"
				inputmode="decimal"
				enterkeyhint="done"
				aria-label={'Type the ' + f.axis + (f.mode === 'rotate' ? ' rotation in degrees' : f.mode === 'scale' ? ' scale factor' : ' position') + ', Enter to apply, Esc to cancel'}
				value={f.value}
				onkeydown={axisFieldKey}
				onblur={() => gizmoAxisField.set(null)}
			/>
			<span class="gizmo-axis-unit">{f.mode === 'rotate' ? '°' : f.mode === 'scale' ? '×' : 'm'}</span>
		</label>
	</div>
{/if}
{#if menu}
	<ContextMenu x={menu.x} y={menu.y} items={menu.items} fitSheet onclose={() => ((menu = null), gizmoMenuAt.set(null))} />
{/if}

<style>
	/* gizmo-hold-axis: the 'Type X value…' field, at the held handle */
	.gizmo-axis-field {
		position: fixed;
		z-index: var(--z-portal);
		background: var(--surface-2);
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		padding: var(--space-1) var(--space-2);
		box-shadow: var(--shadow-window);
	}
	.gizmo-axis-field label {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
	}
	.gizmo-axis-field input {
		width: 7em;
		height: var(--control-h);
		background: var(--surface-1);
		color: var(--text);
		border: 1px solid var(--border);
		border-radius: var(--radius-input);
		padding: 0 var(--space-1);
		font-variant-numeric: tabular-nums;
	}
	.gizmo-axis-unit {
		color: var(--text-muted);
	}
	/* the BUTTON is the hit target (44 px on a coarse pointer); the pill inside is what is drawn */
	/* 1.92 C7: the pill (orientation half + lock half) is the positioned box; its buttons are the targets */
	.gizmo-chip-pill {
		position: fixed;
		z-index: var(--z-canvas-overlay);
		transform: translate(-50%, -50%);
		display: inline-flex;
		align-items: center;
	}
	.gizmo-lock-face {
		font-weight: 600;
	}
	.gizmo-axis-letter[data-tint='x'] {
		color: var(--axis-x);
	}
	.gizmo-axis-letter[data-tint='y'] {
		color: var(--axis-y);
	}
	.gizmo-axis-letter[data-tint='z'] {
		color: var(--axis-z);
	}
	.gizmo-frame-tag {
		position: fixed;
		z-index: var(--z-canvas-overlay);
		transform: translate(-50%, 0);
		pointer-events: none;
		padding: 0 6px;
		border-radius: var(--radius-pill, 999px);
		background: var(--surface-2);
		color: var(--text-2);
		font-size: var(--fs-badge, 11px);
		opacity: 0.8;
		white-space: nowrap;
	}
	.gizmo-orient-chip {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 28px;
		min-height: 28px;
		padding: 2px;
		border: 0;
		background: transparent;
		cursor: pointer;
		touch-action: manipulation;
	}
	.gizmo-orient-face {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 8px;
		border-radius: var(--radius-pill, 999px);
		border: 1px solid var(--border);
		background: var(--surface-2);
		color: var(--text-2);
		font-size: var(--fs-badge, 11px);
		line-height: 1.6;
		white-space: nowrap;
		opacity: 0.86;
	}
	.gizmo-orient-chip:hover .gizmo-orient-face,
	.gizmo-orient-chip:focus-visible .gizmo-orient-face {
		opacity: 1;
		color: var(--text);
	}
	.gizmo-orient-chip:focus-visible {
		outline: none;
	}
	.gizmo-orient-chip:focus-visible .gizmo-orient-face {
		outline: 2px solid var(--focus-ring, var(--accent));
		outline-offset: 1px;
	}
	.gizmo-orient-armed .gizmo-orient-face {
		border-color: var(--accent);
		color: var(--text);
		opacity: 1;
	}
	/* the axis row: each BUTTON is a 44 px target on every pointer (the owner's pick), the pill inside is drawn */
	.gizmo-axis-row {
		position: fixed;
		z-index: var(--z-canvas-overlay);
		transform: translate(-50%, -50%);
		display: flex;
		align-items: center;
	}
	.gizmo-axis-chip {
		width: 44px;
		height: 44px;
		padding: 0;
		border: 0;
		background: transparent;
		cursor: pointer;
		touch-action: manipulation;
		display: inline-flex;
		align-items: center;
		justify-content: center;
	}
	.gizmo-axis-chip:nth-child(4) {
		margin-left: 10px;
	}
	.gizmo-axis-face {
		min-width: 34px;
		height: 28px;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		border-radius: var(--radius-pill, 999px);
		border: 1px solid var(--border);
		background: var(--surface-2);
		color: var(--text-2);
		font-size: var(--fs-badge, 11px);
		font-weight: 600;
		opacity: 0.86;
	}
	.gizmo-axis-face[data-tint='x'] {
		color: var(--axis-x);
	}
	.gizmo-axis-face[data-tint='y'] {
		color: var(--axis-y);
	}
	.gizmo-axis-face[data-tint='z'] {
		color: var(--axis-z);
	}
	.gizmo-axis-chip:hover .gizmo-axis-face {
		opacity: 1;
	}
	.gizmo-axis-chip[aria-pressed='true'] .gizmo-axis-face {
		border-color: var(--accent);
		background: var(--surface-3, var(--surface-2));
		color: var(--text);
		opacity: 1;
		box-shadow: inset 0 0 0 1px var(--accent);
	}
	.gizmo-axis-chip[aria-pressed='true'] .gizmo-axis-face[data-tint='x'] {
		border-color: var(--axis-x);
		box-shadow: inset 0 0 0 1px var(--axis-x);
	}
	.gizmo-axis-chip[aria-pressed='true'] .gizmo-axis-face[data-tint='y'] {
		border-color: var(--axis-y);
		box-shadow: inset 0 0 0 1px var(--axis-y);
	}
	.gizmo-axis-chip[aria-pressed='true'] .gizmo-axis-face[data-tint='z'] {
		border-color: var(--axis-z);
		box-shadow: inset 0 0 0 1px var(--axis-z);
	}
	.gizmo-axis-chip:focus-visible {
		outline: none;
	}
	.gizmo-axis-chip:focus-visible .gizmo-axis-face {
		outline: 2px solid var(--focus-ring, var(--accent));
		outline-offset: 1px;
	}
	@media (pointer: coarse) {
		.gizmo-orient-chip {
			min-width: 44px;
			min-height: 44px;
		}
	}
</style>
