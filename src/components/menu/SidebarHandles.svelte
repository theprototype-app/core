<script lang="ts">
	import { keyLabel } from '$lib/keyLabel.js'; // mac-shortcut-labels: Cmd / Option on a Mac
	// showhide-v8 (owner 2026-11-09, "Handle icons") — THE VIEWPORT SIDEBAR HANDLES ($lib/sidebarHandles): one slim
	// tab per screen edge that opens / closes that side's column. The glyph is the "Notch" (the screen edge with a
	// bump toward where the column comes from), hugging the screen edge on BOTH sides (the right one mirrored).
	//
	//   - slim to look at (12 px, 16 on hover), a bigger hit area on touch (44 px, the Properties value-field rule)
	//   - dim at rest, full opacity on hover / focus (Settings, or the menu's "Dim at rest")
	//   - never over the logo or the profile button: it sits BELOW the top chrome on its edge, measured live (the
	//     unfolded N6 drops that chrome under the Connect bar, so a fixed top would land on it) AND below the profile
	//     menu's bottom edge, open or not (1.64, owner: the profile click used to move them), plus the offset the
	//     person dragged it to along the edge (saved per side)
	//   - never on the bottom dock: drawn clamped above the dock's top, the saved offset untouched (1.64); when the
	//     band above the dock is too short to hold it, it goes BEHIND the dock, never on top (uir-polish A1)
	//   - the saved spot is a fraction of the free height too, so a taller / shorter window moves it in proportion (A2)
	//   - a press toggles the column; a press that TRAVELS up / down moves the handle; right-click / long-press = its
	//     menu (Hide handles · Move up / down · Reset position · Dim at rest)
	//   - drawn only while its column is CLOSED, on every layout (80a-fix4-ui O2, owner 2026-11-20; touch used to keep
	//     it on an open column's inner edge): an open column hides from the hide button in its tab strip
	import { onMount } from 'svelte';
	import ContextMenu from '../ContextMenu.svelte';
	import { SIDES, sidebarVisible, sidebarWidth, sidebarsWide } from '$lib/sidebars';
	import {
		sidebarHandleShown,
		sidebarHandleY,
		sidebarHandleFrac,
		handleOffset,
		sidebarHandlesDim,
		sidebarHandlesMode,
		setSidebarHandleY,
		resetSidebarHandleY,
		pressSidebarHandle,
		hideSidebarHandles,
		profileMenuBottom,
		noteProfileMenuBottom,
		MENU_BELOW_TRIGGER
	} from '$lib/sidebarHandles';
	import { bottomInset } from '$lib/bottomDock.js';
	import { coarsePointer } from '$lib/deviceClass.js';
	import { loading as inboundLoading } from '../../stores/appStore';
	import { bindingOf } from '$lib/shortcuts';
	import { offerUndo } from '$lib/undoToast';

	type Side = 'left' | 'right';

	/** the bottom of the top chrome (logo, touch tools, the top-right group, the profile) above each handle, px */
	let chromeBottom = $state<Record<Side, number>>({ left: 64, right: 64 });
	/** the handle's visual height (px) */
	const TAB_H = 44;
	const GAP = 8;
	const SLOP = 6;

	/** the x band a handle occupies on its edge (the column's inner edge when it is open on touch) */
	function edgeX(side: Side) {
		const open = $sidebarVisible[side];
		const w = open ? $sidebarWidth[side] : 0;
		return side === 'left' ? w : window.innerWidth - w;
	}

	/** not top chrome: the columns' own parts, and anything that opens OVER the chrome (the profile menu, a context
	 *  menu, a dialog) — measured, the profile menu's rows pushed the right handle down and its cover hid the
	 *  chrome from the left one, so a click on the profile moved both handles */
	const NOT_CHROME =
		'.sbh, .sb-strip, #inspector, [data-docked], [data-sidebar-side], .sb-empty, [data-pd-host], #avatar-dropdown, [popover], [role=menu], [role=tooltip], [role=dialog], dialog';
	/** what a handle must sit below: buttons of the top chrome within reach of its edge (not the columns' own) */
	function measure(side: Side) {
		const x0 = edgeX(side);
		const xs = side === 'left' ? [x0 + 6, x0 + 24, x0 + 48] : [x0 - 6, x0 - 24, x0 - 48];
		let b = 0;
		for (const x of xs)
			for (let y = 4; y <= 220; y += 8) {
				// every layer at the point, not only the top one: an open menu or its cover must not hide the
				// chrome under it (the handle would jump up to the fallback and back when it closes)
				for (const el of document.elementsFromPoint(x, y) as HTMLElement[]) {
					if (el.closest(NOT_CHROME)) continue;
					const hit = el.closest('button, a, [role=button], #avatar-trigger, .hud-cell') as HTMLElement | null;
					if (!hit) continue;
					const r = hit.getBoundingClientRect();
					if (r.top <= 160) b = Math.max(b, r.bottom); // a viewport button lower down is not top chrome
					break;
				}
			}
		return Math.round(b || 56);
	}
	/** the profile menu's bottom edge while it is open on a desktop layout (a phone sheet is not up there) */
	function measureMenu() {
		const dd = document.getElementById('avatar-dropdown');
		if (!dd) return;
		const r = dd.getBoundingClientRect();
		if (r.width > 0 && r.height > 0 && r.top < 160) noteProfileMenuBottom(r.bottom);
	}
	/** the floor under the top chrome both handles rest at: the chrome on that edge, and the profile menu's bottom
	 *  (remembered; before the menu has opened here, its measured height below the profile button) */
	function floorOf(side: Side) {
		let menu = $profileMenuBottom;
		if (!menu) {
			const av = document.getElementById('avatar-trigger')?.getBoundingClientRect();
			menu = av && av.height ? Math.round(av.top) + MENU_BELOW_TRIGGER : 0;
		}
		return Math.max(chromeBottom[side], menu);
	}
	function remeasure() {
		if (!$sidebarsWide) return;
		measureMenu();
		const next = { left: measure('left'), right: measure('right') };
		if (next.left !== chromeBottom.left || next.right !== chromeBottom.right) chromeBottom = next;
	}
	// drawn only once mounted: the page is prerendered, and where a handle goes is a question for this screen
	let mounted = $state(false);
	/** the window's height, as state: a resize re-places the handles (A2) */
	let vh = $state(typeof window !== 'undefined' ? window.innerHeight : 800);
	onMount(() => {
		mounted = true;
		remeasure();
		// ljs-row1-load: the poll hit-tests ~170 points (80-110 ms a poll at CPU x4 with a long object list): not while a
		// peer's scene is still arriving, when nothing in the top chrome moves and the main thread is the joiner's
		const t = setInterval(() => {
			if (!$inboundLoading.length) remeasure();
		}, 1000);
		const onResize = () => {
			// a spot saved in px only (an older release, a layout): record it as a fraction of the height it was
			// placed in, before that height changes, so it moves in proportion from now on
			if (window.innerHeight !== vh)
				for (const side of SIDES)
					if ($sidebarHandleFrac[side] == null && $sidebarHandleY[side] > 0) setSidebarHandleY(side, $sidebarHandleY[side], true, rangeOf(side));
			vh = window.innerHeight;
			remeasure();
		};
		window.addEventListener('resize', onResize);
		return () => {
			clearInterval(t);
			window.removeEventListener('resize', onResize);
		};
	});
	$effect(() => {
		void $sidebarVisible;
		void $sidebarWidth;
		requestAnimationFrame(remeasure);
	});

	/** the handle's box height (the hit area: taller on touch) */
	const boxH = () => ($coarsePointer ? 56 : 44);
	/**
	 * Where a handle is drawn: its saved spot (the floor + the offset the person dragged it to), clamped into the
	 * free band between the floor and the bottom dock's top. THE CLAMP IS A RENDERING, never a write: the saved offset
	 * stays the person's intent, so the handle slides up with the dock when the spot is under it and goes back when
	 * the dock closes. A band too short to hold it puts it at the band's top.
	 */
	/** the lowest top the handle may have with no dock (the bottom margin keeps it off the bottom chrome) */
	const lowest = (side: Side) => Math.max(floorOf(side) + GAP, vh - TAB_H - 96);
	/** the free height the saved spot is a fraction of: the floor down to the lowest top (A2) */
	const rangeOf = (side: Side) => Math.max(1, lowest(side) - (floorOf(side) + GAP));
	/** A1: the dock covers the whole band the handle could move into: it is drawn BEHIND the dock */
	function under(side: Side) {
		return $bottomInset > 0 && vh - $bottomInset - GAP - boxH() < floorOf(side) + GAP;
	}
	function clampTop(side: Side, want: number) {
		const base = floorOf(side) + GAP;
		let max = lowest(side);
		// no room above the dock: keep the saved spot (behind the dock, see under()), never pushed onto it
		if ($bottomInset > 0 && !under(side)) max = Math.max(base, Math.min(max, vh - $bottomInset - GAP - boxH()));
		return Math.max(base, Math.min(max, want));
	}
	function topOf(side: Side) {
		return clampTop(side, floorOf(side) + GAP + handleOffset($sidebarHandleY[side], $sidebarHandleFrac[side], rangeOf(side)));
	}
	/** save a drawn top as the person's spot (px and the fraction of the free height) */
	function saveTop(side: Side, top: number) {
		setSidebarHandleY(side, top - (floorOf(side) + GAP), true, rangeOf(side));
	}
	/** a drag moves the handle from where it is DRAWN (the dock may be holding it above its saved spot) */
	function dragTop(side: Side, dy: number) {
		return clampTop(side, (moving?.from ?? topOf(side)) + dy);
	}

	// ---- press / drag along the edge ----
	let press: { side: Side; y0: number; id: number; base: number } | null = null;
	let moving = $state<{ side: Side; dy: number; from: number } | null>(null);
	let suppress = false;
	function onDown(e: PointerEvent, side: Side) {
		if (e.button !== 0) return;
		suppress = false;
		press = { side, y0: e.clientY, id: e.pointerId, base: $sidebarHandleY[side] };
		(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
	}
	function onMove(e: PointerEvent) {
		if (!press || e.pointerId !== press.id) return;
		const dy = e.clientY - press.y0;
		if (!moving && Math.abs(dy) < SLOP) return;
		moving = { side: press.side, dy, from: moving?.from ?? topOf(press.side) };
	}
	function onUp(e: PointerEvent) {
		if (!press || e.pointerId !== press.id) return;
		const p = press;
		press = null;
		if (moving) {
			saveTop(p.side, dragTop(p.side, moving.dy));
			moving = null;
			suppress = true;
		}
	}
	function onCancel() {
		press = null;
		moving = null;
	}
	function onClick(side: Side) {
		if (suppress) {
			suppress = false;
			return;
		}
		if (moveMode === side) return;
		pressSidebarHandle(side);
	}

	// ---- keyboard move mode (the menu's "Move up / down"): arrows move it, Enter / Esc end ----
	let moveMode = $state<Side | null>(null);
	function onKey(e: KeyboardEvent, side: Side) {
		if (moveMode !== side) return;
		if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
			e.preventDefault();
			const step = e.shiftKey ? 48 : 8;
			// from where it is DRAWN (the dock may be holding it up), and saved within the band, like a drag
			saveTop(side, clampTop(side, topOf(side) + (e.key === 'ArrowUp' ? -step : step)));
		} else if (e.key === 'Enter' || e.key === 'Escape' || e.key === ' ') {
			e.preventDefault();
			e.stopPropagation();
			moveMode = null;
		}
	}

	// ---- the menu ----
	let menu = $state<{ x: number; y: number; side: Side } | null>(null);
	function onMenu(e: MouseEvent, side: Side) {
		e.preventDefault();
		onCancel();
		menu = { x: e.clientX, y: e.clientY, side };
	}
	function menuItems(side: Side) {
		return [
			{
				label: 'Hide handles',
				icon: 'eye-off',
				tooltip: 'Turn the sidebar handles off on this device — Settings ▸ Interface ▸ Show viewport sidebar handles brings them back',
				action: () => {
					const was = hideSidebarHandles();
					offerUndo({ id: 'sidebar-handles', text: 'Sidebar handles hidden (Settings ▸ Interface brings them back)', undo: () => sidebarHandlesMode.set(was) });
				}
			},
			{
				label: 'Move up / down',
				icon: 'move-vertical',
				tooltip: 'Drag the handle along the edge — or use the arrow keys now, Enter when done. The place is remembered for this side',
				action: () => {
					moveMode = side;
					requestAnimationFrame(() => (document.getElementById(`sidebar-handle-${side}`) as HTMLElement | null)?.focus());
				}
			},
			{
				label: 'Reset position',
				icon: 'rotate-ccw',
				tooltip: 'Back under the top buttons',
				disabled: !$sidebarHandleY[side],
				action: () => resetSidebarHandleY(side)
			},
			{
				label: 'Dim at rest',
				icon: 'sun-dim',
				checked: $sidebarHandlesDim,
				tooltip: 'Faint until you point at it or focus it',
				action: () => sidebarHandlesDim.update((v) => !v)
			}
		];
	}

	function keyOf(side: Side) {
		return keyLabel(bindingOf(side === 'left' ? 'panels.sidebar-left' : 'panels.sidebar-right') ?? '');
	}
	function titleOf(side: Side) {
		const open = $sidebarVisible[side];
		const key = keyOf(side);
		return `${open ? 'Hide' : 'Show'} the ${side} sidebar${key ? ' (' + key + ')' : ''} — drag up or down to move this handle; right-click or long-press for more`;
	}
</script>

{#each SIDES as side (side)}
	{#if mounted && $sidebarHandleShown[side]}
		{@const open = $sidebarVisible[side]}
		{@const top = moving?.side === side ? dragTop(side, moving.dy) : topOf(side)}
		<button
			type="button"
			id="sidebar-handle-{side}"
			class="sbh tp-ui"
			class:sbh-left={side === 'left'}
			class:sbh-right={side === 'right'}
			class:sbh-dim={$sidebarHandlesDim}
			class:sbh-touch={$coarsePointer}
			class:sbh-moving={moving?.side === side || moveMode === side}
			class:sbh-open={open}
			class:sbh-under={under(side)}
			data-under={under(side) ? '' : undefined}
			data-side={side}
			aria-pressed={open}
			aria-label="{open ? 'Hide' : 'Show'} the {side} sidebar"
			title={titleOf(side)}
			style="top: {top}px; {side === 'left' ? `left: ${open ? $sidebarWidth.left : 0}px` : `right: ${open ? $sidebarWidth.right : 0}px`}"
			onpointerdown={(e) => onDown(e, side)}
			onpointermove={onMove}
			onpointerup={onUp}
			onpointercancel={onCancel}
			onlostpointercapture={onCancel}
			oncontextmenu={(e) => onMenu(e, side)}
			onclick={() => onClick(side)}
			onkeydown={(e) => onKey(e, side)}
			onblur={() => moveMode === side && (moveMode = null)}
		>
			<span class="sbh-tab" aria-hidden="true">
				<!-- the Notch (handle-icons g3), drawn for the LEFT edge; the right handle mirrors it -->
				<svg viewBox="0 0 24 48" width="12" height="24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"
					><path d="M8 4v13l7 7-7 7v13" /></svg
				>
			</span>
		</button>
	{/if}
{/each}

{#if menu}
	<ContextMenu x={menu.x} y={menu.y} items={menuItems(menu.side)} sizeKey="sidebarhandle" onclose={() => (menu = null)} />
{/if}

<style>
	/* the BUTTON is the hit area (transparent); the TAB inside is what is drawn, against the edge */
	.sbh {
		position: fixed;
		z-index: var(--z-dock);
		width: 20px;
		height: 44px;
		padding: 0;
		margin: 0;
		border: 0;
		background: transparent;
		display: flex;
		align-items: center;
		cursor: pointer;
		touch-action: none;
		-webkit-tap-highlight-color: transparent;
		/* slides with the bottom dock's top (the clamp above); a drag follows the finger with none */
		transition: top 0.2s ease;
	}
	.sbh-moving {
		transition: none;
	}
	/* A1: the dock covers every place the handle could go: it waits BEHIND the dock (never painted on it) */
	.sbh-under {
		z-index: calc(var(--z-dock) - 1);
	}
	@media (prefers-reduced-motion: reduce) {
		.sbh {
			transition: none;
		}
	}
	.sbh-left {
		justify-content: flex-start;
	}
	.sbh-right {
		justify-content: flex-end;
	}
	/* touch: the slim tab keeps a 44 px square to press (the Properties value-field rule) */
	.sbh-touch {
		width: 44px;
		height: 56px;
	}
	.sbh-tab {
		width: 12px;
		height: 44px;
		display: grid;
		place-items: center;
		color: var(--text-2);
		background: var(--surface-2);
		box-shadow:
			0 0 0 1px var(--border),
			var(--shadow-knob);
		transition:
			width 0.12s ease,
			opacity 0.12s ease,
			color 0.12s ease;
		overflow: hidden;
	}
	.sbh-left .sbh-tab {
		border-radius: 0 7px 7px 0;
		justify-items: start;
	}
	.sbh-right .sbh-tab {
		border-radius: 7px 0 0 7px;
		justify-items: end;
	}
	/* the glyph hugs the SCREEN edge on both sides: the left one is drawn for the left edge, the right one mirrored */
	.sbh-left .sbh-tab svg {
		margin-left: -2px;
	}
	.sbh-right .sbh-tab svg {
		margin-right: -2px;
		transform: scaleX(-1);
	}
	/* an open column (touch): the bump points back into the column */
	.sbh-open.sbh-left .sbh-tab svg {
		transform: scaleX(-1);
	}
	.sbh-open.sbh-right .sbh-tab svg {
		transform: none;
	}
	.sbh-dim .sbh-tab {
		opacity: 0.55;
	}
	.sbh:hover .sbh-tab,
	.sbh:focus-visible .sbh-tab,
	.sbh-moving .sbh-tab {
		opacity: 1;
		width: 16px;
		color: var(--text);
		background: var(--surface-3);
	}
	.sbh:active .sbh-tab,
	.sbh[aria-pressed='true']:hover .sbh-tab {
		color: var(--accent-text, var(--text));
	}
	.sbh:focus-visible {
		outline: none;
	}
	.sbh:focus-visible .sbh-tab {
		box-shadow:
			0 0 0 2px var(--focus-ring, var(--accent)),
			var(--shadow-knob);
	}
	.sbh-moving .sbh-tab {
		box-shadow:
			0 0 0 2px var(--accent),
			var(--shadow-knob);
	}
	@media (prefers-reduced-motion: reduce) {
		.sbh-tab {
			transition: none;
		}
	}
</style>
