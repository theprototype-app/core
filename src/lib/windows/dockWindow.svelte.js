// 2.0 EDIT-05 — ONE DOCK-WINDOW SCAFFOLD. The nine views that live in the bottom dock OR float as a window
// (flow, explorer, timeline, uv, hud, code, shader, animation, profiler) each carried a copy of this: the
// docked / floating mode and its stored flag, the floating size (stored, fitted to the screen), the answer to a
// named workspace layout, the dock-mode arm (the tab strip's Undock / Dock and drag-a-tab-out), the dock
// occupancy report, the top-edge dock resize and the corner window resize. A view now DECLARES it:
//   const win = createDockWindow({ key: 'shader', popped, size: { w: 720, h: 480 }, min: { minW: 380, minH: 280 },
//                                  coarseDocks: true, open: () => !$shaderEditorClose, show: () => shaderEditorClose.set(false) });
// and reads win.docked / win.winW / win.effW ... (getters over $state: read them in markup or a $derived).
// Call it ONCE, while the component initialises (it registers effects). The markup stays the view's own.
// Stored keys are unchanged: `<key>Docked`, `<key>WinW`, `<key>WinH` (uiLayoutsCore.storedPanelLayout reads them).
import { untrack } from 'svelte';
import { fromStore, get } from 'svelte/store';
import { mobileUndockAllowed } from '../../stores/appStore.js';
import { setDockOccupant, dockShownKeys, dockHeight, dockModeArm, forgetDockTab, activateDock } from '../bottomDock';
import { resizeGroup, tabGroups } from '../windowTabs';
import { clampWinSize, clampResize, anchorOf } from '../windowSize';
import { onLayoutRestore, storedPanelLayout } from '../uiLayoutsCore';
import { safeStorage } from '../safeStorage';

/** the shared dock's height: never under 200 px, never over 80 % of the screen
 * @param {number} h */
const clampDockH = (h) => Math.min(Math.max(h || 320, 200), Math.round(window.innerHeight * 0.8));

/**
 * @param {{
 *   key: string,
 *   popped?: boolean,
 *   size: { w: number, h: number },
 *   min: { minW: number, minH: number },
 *   clamp?: 'fit' | 'fixed',
 *   coarseDocks?: boolean,
 *   capH?: number,
 *   poppedFloats?: boolean,
 *   open: () => boolean,
 *   show: () => void
 * }} o
 * - `popped`: this instance lives in a pop-out window (70 W2): it is no dock tab, answers no arm and no layout.
 * - `size` / `min`: the floating window's default size and its smallest.
 * - `clamp`: 'fit' (default) keeps the window on the screen at load, on a layout and while resizing
 *   (windowSize clampWinSize / clampResize); 'fixed' is the Code and Profiler rule: the stored size as it is,
 *   a resize held between `min` and the screen.
 * - `coarseDocks`: on a touch screen the view stays docked unless Settings > Allow undocking is on.
 * - `capH`: the Node editor's extra rule, a floating height of at most this share of the screen height.
 * - `poppedFloats` (default true): a popped instance draws its floating layout; false = the view has a layout
 *   of its own for a pop-out (Code).
 * - `open()`: the view is open (read stores with `$` inside it; it is called in an effect). `show()`: open it.
 */
export function createDockWindow(o) {
	const { key, size, min, clamp = 'fit', coarseDocks = false, capH = 0, poppedFloats = true } = o;
	const popped = !!o.popped;
	const groups = fromStore(tabGroups);
	const shown = fromStore(dockShownKeys);
	const arm = fromStore(dockModeArm);
	const height = fromStore(dockHeight);

	let docked = $state(true);
	let winW = $state(size.w);
	let winH = $state(size.h);
	let resizing = $state(false);
	let winResizing = $state(false);

	/** a size that fits this screen (18-B: a size saved on a bigger screen must not come back oversized)
	 * @param {number} w @param {number} h */
	function fit(w, h) {
		if (clamp === 'fixed' || typeof window === 'undefined') return { w, h };
		const f = clampWinSize(w, h, min);
		return { w: f.w, h: capH ? Math.min(f.h, Math.round(window.innerHeight * capH)) : f.h };
	}
	const staysDocked = () =>
		coarseDocks &&
		typeof window !== 'undefined' &&
		!!window.matchMedia?.('(pointer: coarse)').matches &&
		!get(mobileUndockAllowed);
	/** the stored mode and size: at mount, and again when a named workspace layout is applied (37 R14: the view
	 * stays mounted while closed, so nothing else would re-read them) */
	function readStored() {
		const stored = storedPanelLayout(safeStorage.getItem, key, size.w, size.h);
		docked = stored.docked || staysDocked();
		const f = fit(stored.w, stored.h);
		winW = f.w;
		winH = f.h;
	}
	if (typeof localStorage !== 'undefined') readStored();
	if (popped && poppedFloats) docked = false;
	$effect(() => (popped ? undefined : onLayoutRestore(readStored)));

	/** @param {boolean} v */
	function setDocked(v) {
		docked = v;
		safeStorage.setItem(key + 'Docked', String(v));
		if (v) activateDock(key); // re-docking makes it the visible tab
		else forgetDockTab(key); // an undock gives up its slot, so re-docking is a fresh add at the end of the strip
	}

	// W5: the shared dock-mode arm. The tab strip's menu and its drag-a-tab-out both ask through it; the mode is
	// read from storage once at mount, so writing that flag from outside is inert and setDocked has to run.
	// Cleared as it is acted on. The main window's instance answers, never a popped one.
	$effect(() => {
		if (popped) return;
		const a = arm.current;
		if (!a || a.key !== key) return;
		dockModeArm.set(null);
		untrack(() => {
			if (a.docked !== docked) setDocked(a.docked);
			o.show();
		});
	});

	const myGroup = $derived(groups.current.find((/** @type {any} */ g) => g.members.includes(key)) ?? null);
	const effW = $derived(myGroup ? myGroup.rect.width : winW);
	const effH = $derived(myGroup ? myGroup.rect.height : winH);

	// dock presence: a floating view is open and is NOT a dock tab (reporting it leaves a phantom in the strip)
	$effect(() => {
		if (popped) return;
		setDockOccupant(key, o.open() && docked, height.current);
		return () => setDockOccupant(key, false);
	});
	// W2: a minimized dock renders nothing while every tab stays open
	const dockVisible = $derived(shown.current.includes(key));

	// the top edge sizes the shared dock, the corner sizes this window
	/** @param {any} e */
	function startResize(e) {
		resizing = true;
		e.currentTarget.setPointerCapture(e.pointerId);
		e.preventDefault();
	}
	/** @param {any} e */
	function doResize(e) {
		if (resizing) dockHeight.update((/** @type {number} */ h) => clampDockH(h - e.movementY));
	}
	/** @param {any} e */
	function endResize(e) {
		if (!resizing) return;
		resizing = false;
		e.currentTarget.releasePointerCapture?.(e.pointerId);
	}
	/** @param {any} e */
	function startWinResize(e) {
		winResizing = true;
		e.currentTarget.setPointerCapture(e.pointerId);
		e.preventDefault();
		e.stopPropagation();
	}
	/** @param {any} e */
	function doWinResize(e) {
		if (!winResizing) return;
		const w = (myGroup ? myGroup.rect.width : winW) + e.movementX;
		const h = (myGroup ? myGroup.rect.height : winH) + e.movementY;
		if (clamp === 'fixed') {
			winW = Math.min(Math.max(min.minW, w), window.innerWidth - 8);
			winH = Math.min(Math.max(min.minH, h), window.innerHeight);
		} else {
			const at = anchorOf(e.currentTarget.parentElement);
			const f = clampResize(w, h, at.left, at.top, min);
			winW = f.w;
			winH = f.h;
		}
		resizeGroup(key, winW, winH);
	}
	/** @param {any} e */
	function endWinResize(e) {
		if (!winResizing) return;
		winResizing = false;
		e.currentTarget.releasePointerCapture?.(e.pointerId);
		saveWinSize();
	}
	function saveWinSize() {
		safeStorage.setItem(key + 'WinW', String(winW));
		safeStorage.setItem(key + 'WinH', String(winH));
	}
	/** back to the default size (the corner grip's double-click) */
	function resetWinSize() {
		const f = clampWinSize(size.w, size.h, min);
		winW = f.w;
		winH = f.h;
		resizeGroup(key, winW, winH);
		saveWinSize();
	}
	/** 18-B: a window bigger than the screen can never be shrunk again, so a view re-fits on every viewport
	 * change (`<svelte:window onresize={win.fitToViewport} />`) and not only at load */
	function fitToViewport() {
		const f = fit(winW, winH);
		if (f.w === winW && f.h === winH) return;
		winW = f.w;
		winH = f.h;
		resizeGroup(key, winW, winH);
	}

	return {
		get docked() {
			return docked;
		},
		get winW() {
			return winW;
		},
		get winH() {
			return winH;
		},
		get myGroup() {
			return myGroup;
		},
		get effW() {
			return effW;
		},
		get effH() {
			return effH;
		},
		get dockVisible() {
			return dockVisible;
		},
		get resizing() {
			return resizing;
		},
		get winResizing() {
			return winResizing;
		},
		setDocked,
		startResize,
		doResize,
		endResize,
		startWinResize,
		doWinResize,
		endWinResize,
		saveWinSize,
		resetWinSize,
		fitToViewport
	};
}
