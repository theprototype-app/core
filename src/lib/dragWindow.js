// Floating-window svelte action (phase 68): drag by any `.move-handle` child,
// stay inside the viewport, persist the position per `key` in localStorage.
// Windows sit on the --z-window tier; the caller sets size and z-index.

import { clampWinSize, clampResize, bottomReserve, registerSizeReset, registerSizePresets, presetRect, nextPreset, TOP_CHROME, topChromeFloor } from './windowSize';
import { safeStorage } from './safeStorage';
import { isHeaderDrag, startWindowDragGuard } from './windowGrip';
import { bodyDrag } from './windowBodyDrag';
import { onLayoutRestore } from './uiLayoutsCore';
import { scaledPx } from './uiScale'; // 53 A1: a window's minimum size follows the UI scale
import { isForeign } from './windows/winEnv.js';
import { get } from 'svelte/store';
import { snapToEdges, layoutLocked, snapRectToEdges } from './windowPrefs.js'; // showhide-v8 §6 Windows ▸ switches

// 169: live reset registry — every draggable window (this action + the object
// list's own dragMe) registers a reset fn so Settings can rescue windows stuck
// off-screen without a reload.
/** @type {Set<() => void>} */
const resetters = new Set();

/** Register a live reset callback; returns an unregister fn. @param {() => void} fn */
export function registerWindowReset(fn) {
	resetters.add(fn);
	return () => resetters.delete(fn);
}

// 21-I3: the same "snap it fully back on-screen" the IntersectionObserver below performs
// on a hidden -> visible transition, exposed by KEY for a window that never went hidden.
// The reveal rule only fires on that transition, so asking an ALREADY-OPEN window to come
// back does nothing — which is exactly the case a repeat "3D preview" click is: the window
// is open, possibly shoved off-screen or behind the panel, and re-setting its target moves
// nothing. Reusing the action's own `clamp(true)` keeps one copy of that geometry.
/** @type {Map<string, () => void>} */
const revealers = new Map();

/** Pull a live window fully back on-screen. @param {string} key @returns {boolean} was it live */
export function revealWindow(key) {
	const fn = revealers.get(key);
	if (!fn) return false;
	try {
		fn();
	} catch {}
	return true;
}

/** Clear every persisted floating-window position + re-lay live windows (169).
 *  W1 folded `controlsLayout` in: a toolbar customized into a corner — collapsed, or
 *  with its buttons hidden — is only reachable again through a right-click menu, and
 *  iOS Safari fires no `contextmenu`. This is the app's existing "put my chrome back"
 *  button, so it is the honest hatch rather than a second one. */
export function resetWindowLayout() {
	if (typeof localStorage !== 'undefined') {
		for (const key of safeStorage.keys())
			if (key.startsWith('win:')) safeStorage.removeItem(key);
		['objectListRect', 'explorerWinW', 'explorerWinH', 'explorerHeight', 'explorerTreeW', 'uvWinW', 'uvWinH', 'controlsLayout'].forEach((k) =>
			safeStorage.removeItem(k)
		);
	}
	resetters.forEach((fn) => {
		try {
			fn();
		} catch {}
	});
}

/**
 * 78 PL4/PL39: the FREE area a window may open in — between the open sidebar columns (sidebars.js
 * publishes `--sb-free-left/-right`, 0px with no column), under the top chrome and above the bottom
 * chrome (the Controls band, and the centred toolbar when it sits in the bottom half).
 * @returns {{left: number, right: number, top: number, bottom: number}}
 */
export function freeArea() {
	if (typeof window === 'undefined' || typeof document === 'undefined') return { left: 0, right: 0, top: 0, bottom: 0 };
	let fl = 0;
	let fr = 0;
	try {
		const cs = getComputedStyle(document.documentElement);
		fl = parseFloat(cs.getPropertyValue('--sb-free-left')) || 0;
		fr = parseFloat(cs.getPropertyValue('--sb-free-right')) || 0;
	} catch {}
	// 80a-int: the touch tools STACKED into a column on the left edge (no room for their row beside the logo) are left
	// chrome drawn above every window, like the toolbar is bottom chrome — a window opening under them lost its edge
	const tt = document.querySelector('#touch-tools.tt-stacked')?.getBoundingClientRect();
	const ttRight = tt && tt.width > 0 && tt.height > 0 && tt.left < window.innerWidth / 3 ? Math.round(tt.right) + 4 : 0;
	const left = Math.max(0, fl, ttRight);
	const right = Math.max(left + 120, window.innerWidth - Math.max(0, fr));
	const top = topChromeFloor(left, right - left, TOP_CHROME.map((sel) => document.querySelector(sel)?.getBoundingClientRect() ?? null));
	let bottom = window.innerHeight - bottomReserve({ dock: false });
	const pill = document.getElementById('controls-pill')?.getBoundingClientRect();
	if (pill && pill.height > 0 && pill.top > window.innerHeight / 2) bottom = Math.min(bottom, Math.round(pill.top) - 4);
	return { left, right, top, bottom: Math.max(top + 120, bottom) };
}

/**
 * @param {any} node
 * @param {{key: string, defaultRect?: {left?: number, top?: number, right?: number, bottom?: number},
 *   resizable?: boolean, axis?: 'x'|'xy', minW?: number, minH?: number,
 *   inert?: (() => boolean) | null, keyScope?: string | null, clearStep?: number}} options
 *   `resizable` (15-B7) adds a bottom-right grabber and persists {w,h} in the
 *   SAME `win:<key>` record — opt-in, so windows that own their sizing (Flow,
 *   Explorer, the object list) are untouched.
 *   `axis: 'x'` (M0 toolbox) makes the grip WIDTH-only: height stays `auto` so
 *   the window hugs its content while the grid inside reflows to the width —
 *   the Photoshop tool-palette idiom. Only `w` is persisted; the cursor becomes
 *   ew-resize. Default 'xy' keeps every existing consumer byte-identical.
 *   `inert: () => boolean` (18-C3) suspends the action while the consumer is
 *   rendering as something else — the toolbox becomes a full-width bottom SHEET
 *   on a phone, and a sheet pinned to left:0 would otherwise be clamped and
 *   SAVED as position 0, losing the desktop placement on the way back.
 *   `keyScope` (36 F2) is the keyboard scope the window takes when pressed (keyScope.js):
 *   'panel' by default — a tool window owns the keys, so W no longer flies the camera
 *   behind it; 'keep' for a toolbar that leaves the keys where they were. A marked editor
 *   pane inside the window keeps its own scope (the nearest mark wins).
 *   `clearStep` (mac-ui-leads-1, claude:9 ruling 1 Dec 2026) keeps a CASCADE under the clear-the-toolbar move:
 *   windows of one stack all compute the same cleared top, so they collapsed onto one line and a later
 *   header covered an earlier window's cog (R22 round 12's 28 px y cascade, preview-animation 14). The
 *   cleared top applies first; this window then sits `clearStep` px below it (the preview stack passes
 *   index * 28). The body that now reaches over the toolbar is drawn shorter by clearOfToolbar. Default 0.
 */
export function dragWindow(node, { key, defaultRect = {}, resizable = false, axis = 'xy', minW = 260, minH = 180, inert = null, keyScope = 'panel', clearStep = 0 }) {
	// 70 W2: a panel in a pop-out window ($lib/windows/panelHost) is laid out by its window, not here
	if (isForeign(node)) return { destroy() {} };
	/** @type {any} */
	let rect = null;
	try {
		rect = JSON.parse(safeStorage.getItem('win:' + key) ?? 'null');
	} catch {
		rect = null;
	}
	rect = rect ?? { ...defaultRect };

	node.style.position = 'fixed';
	if (keyScope && !node.hasAttribute?.('data-key-scope')) node.setAttribute?.('data-key-scope', keyScope);
	// 36 F3: a right press mid-drag never opens the browser menu (one guard for every window)
	startWindowDragGuard();

	/** 18-C3: is the consumer currently rendering as something this action must
	 * not touch (a bottom sheet)? A predicate, so it tracks without an update(). */
	function suspended() {
		try {
			return !!inert?.();
		} catch {
			return false;
		}
	}

	// min px of the window kept on-screen while DRAGGING — you can shove a window mostly
	// off the left/right (to get it out of the way) but a grabbable strip always stays,
	// and its top (the drag header) never goes above the top edge, so it's never lost.
	// `reveal`/init clamp it FULLY back on-screen.
	const KEEP = 52;

	/** 24-B3: what must stay reachable at the bottom is the HEADER, not a strip. A
	 * 52px strip measured against the raw viewport was exactly what the Controls pill
	 * covered, so a toolbox dragged low kept "52px on-screen" and lost its header
	 * under the HUD (user-reported). The header is measured live (`.move-handle`),
	 * with the strip as the fallback for a window that drags by its whole body.
	 *
	 * NEVER capped by the node's own height (`Math.min(KEEP, h)` was the old strip's
	 * rule): a toolbox caps its height against the space below its top (`--dw-top`
	 * max-height), so as it is dragged down the NODE shrinks to a few pixels while
	 * the header keeps rendering at its full height — measured 2px node / 28px header
	 * at the bottom edge — and a keep derived from the node let the header slide
	 * clean off. The header's own height is the honest number; the strip fallback
	 * keeps the min. */
	function keepHeader() {
		const handle = node.querySelector?.('.move-handle');
		const hh = handle ? handle.offsetHeight : 0;
		return hh > 0 ? hh + 4 : Math.min(KEEP, node.offsetHeight || 0);
	}

	/** dock-fixes UI-5: false while the window is being dragged (the toolbar rules apply at rest only) */
	let atRest = true;
	/** @param {boolean} full  true = keep the whole window on-screen; false = allow partial off
	 *  @param {boolean} [loose] 41 G7 — WHILE DRAGGING only the viewport bounds the window:
	 *  it may pass over the dock, the drawers and the bottom chrome like the Objects window
	 *  (the bottom-chrome clamp used to stop it mid-drag, and since the drag summed movement
	 *  deltas the window then stayed behind the cursor for the rest of the gesture). The
	 *  bottom chrome applies again on release, so a header never stays under the HUD. */
	function clamp(full, loose = false) {
		const w = node.offsetWidth || 0;
		const h = node.offsetHeight || 0;
		const keepX = full ? w : Math.min(KEEP, w);
		const header = keepHeader();
		const keepY = full ? Math.max(h, header) : header;
		rect.left = Math.min(Math.max(keepX - w, rect.left), Math.max(keepX - w, window.innerWidth - keepX));
		// keep the window from sliding BEHIND the top chrome (the Connect bar/pill, the notes /
		// notifications / people cluster, the profile circle — all drawn above the window tier) —
		// only when they actually overlap horizontally. 54i: ONE rule for every window (76 FW-AI
		// cleared only the profile circle, only for the AI window)
		const minTop =
			typeof document !== 'undefined'
				? topChromeFloor(rect.left, w, TOP_CHROME.map((sel) => document.querySelector(sel)?.getBoundingClientRect() ?? null))
				: 0;
		// 24-B3: the bottom is chrome too. The band (`--controls-inset` on coarse/narrow
		// viewports, the dock when it pushes the viewport, browser overlays via
		// visualViewport) applies to every window; the centred Controls pill on a wide
		// desktop is tested as a RECT, the symmetric of the Connect pill above, so a window
		// can still be parked in a bottom corner beside it. Only a pill in the bottom half
		// counts — a toolbar the user customized to the top is the Connect case, not this.
		let maxTop = window.innerHeight - (loose ? 0 : bottomReserve({ dock: false })) - keepY;
		const pill = !loose && typeof document !== 'undefined' ? document.getElementById('controls-pill') : null;
		/** dock-fixes UI-5: the whole window clears the toolbar at rest when there is room above it */
		let clearTop = Infinity;
		if (pill) {
			const r = pill.getBoundingClientRect();
			if (r.height > 0 && r.top > window.innerHeight / 2 && rect.left < r.right && rect.left + w > r.left) {
				maxTop = Math.min(maxTop, Math.round(r.top) - 4 - header);
				// mac-ui-leads-1: a stacked window keeps its cascade step below the cleared top (`clearStep`)
				if (atRest && !rect.overToolbar) clearTop = Math.round(r.top) - 8 - h + clearStep;
			}
		}
		// top never above minTop (the drag header stays reachable), never so low that the
		// header goes under the bottom chrome
		rect.top = Math.min(Math.max(minTop, rect.top), Math.max(minTop, maxTop));
		// dock-fixes UI-5 (HONOR, the floating Statistics): a window whose body would cover the toolbar moves UP to clear
		// it when the room above allows; one that cannot (taller than that room) is drawn shorter instead (apply)
		// …unless it was left partly off the bottom on purpose (item 2: a window may hang off the bottom edge)
		if (rect.top > clearTop && clearTop >= minTop && rect.top + h <= window.innerHeight) rect.top = clearTop;
	}

	/** clamp a persisted size into the current viewport (B7).
	 * 18-B: the viewport cap WINS over `minW`/`minH` — the old `Math.max(minW, …)`
	 * put the minimum last, so on a viewport narrower than the minimum the window
	 * came out wider than the screen, which is the state that strands the grip. */
	function clampSize() {
		const fit = clampWinSize(rect.w ?? 0, rect.h ?? 0, { minW: scaledPx(minW), minH: scaledPx(minH), margin: 16 });
		if (typeof rect.w === 'number') rect.w = fit.w;
		if (typeof rect.h === 'number') rect.h = fit.h;
	}

	// dock-fixes UI-5 (HONOR 718x587): the clamp kept the HEADER above the toolbar, and the body still covered the
	// whole toolbar (Play, Objects, Explorer). At rest, a window over the toolbar is DRAWN shorter, so it ends above
	// it; the saved size is untouched, so it is its full height again once moved off the toolbar. Not mid-drag (the
	// window would breathe under the pointer) and never under its own minimum (then the window wins, as before).
	/** @param {number} h */
	function clearOfToolbar(h) {
		if (!atRest || rect.overToolbar || typeof rect.top !== 'number' || typeof rect.left !== 'number' || typeof document === 'undefined') return h;
		const pill = document.getElementById('controls-pill');
		const r = pill?.getBoundingClientRect();
		const w = typeof rect.w === 'number' ? rect.w : node.offsetWidth || 0;
		if (!r || !r.height || r.top <= window.innerHeight / 2 || rect.left >= r.right || rect.left + w <= r.left || rect.top >= r.top) return h;
		// item 2: a window left hanging off the bottom edge on purpose keeps its height. 78 PL6 (UI-5, HONOR 718x587):
		// only a SAVED height can say so — a window whose height follows its content (the AI window's welcome) measured
		// its natural height from scrollHeight, a long welcome is taller than the screen below its top, and so it read as
		// "hanging off on purpose" and covered the whole toolbar. A content window dragged low on purpose is the
		// `overToolbar` case (noteOverToolbar), which returned above.
		if (typeof rect.h === 'number' && rect.top + rect.h > window.innerHeight + 1) return h;
		const room = Math.floor(r.top - 8 - rect.top);
		return room >= scaledPx(minH) ? Math.min(h, room) : h;
	}
	/** dock-fixes: the user's own move/resize ended with the window over the toolbar — that is deliberate (a window
	 *  resized down over the dock, dropped onto it: window-over-dock / window-place-free), so the UI-5 rule leaves it
	 *  alone until a later gesture ends off the toolbar or the size is reset. Persisted with the rect. */
	function noteOverToolbar() {
		if (typeof document === 'undefined') return;
		const r = document.getElementById('controls-pill')?.getBoundingClientRect();
		const b = node.getBoundingClientRect();
		const over = !!r && r.height > 0 && r.top > window.innerHeight / 2 && b.left < r.right && b.right > r.left && b.bottom > r.top + 1;
		if (over) rect.overToolbar = true;
		else delete rect.overToolbar;
	}
	/** 78 PL4 (PC-14): a window that OPENS — from its defaults, or revealed again — never sits under an open
	 *  sidebar column: it moves sideways into the free area between the columns when it fits there, else to the
	 *  free area's left edge. A display decision like the reveal clamp (never saved), and a no-op with no column
	 *  open, so a window parked by hand keeps its spot until a column takes that room. */
	function fitFree() {
		if (typeof document === 'undefined' || node.dataset.tabMember || node.dataset.docked || rect.overColumn || typeof rect.left !== 'number') return;
		// 80a-int: a width cap this function set is lifted before measuring, so the window gets its own width back
		if (node.dataset.freeCap) {
			node.style.maxWidth = '';
			delete node.dataset.freeCap;
		}
		const w = node.offsetWidth || 0;
		if (!w) return;
		const a = freeArea();
		if (a.left <= 0 && a.right >= window.innerWidth) return;
		if (rect.left >= a.left && rect.left + w <= a.right) return;
		const lo = a.left + 8;
		const hi = a.right - 8;
		// 80a-int: a resizable window whose width follows its content (no saved width — the floating Statistics on the
		// HONOR beside the stacked touch tools) is drawn narrower to fit the free area, never saved: the max-height cap's
		// rule turned sideways. A window with a width of its own keeps it and goes to the free area's left edge.
		if (hi - lo < w && resizable && typeof rect.w !== 'number' && hi - lo >= scaledPx(minW)) {
			node.style.maxWidth = hi - lo + 'px';
			node.dataset.freeCap = '1';
			rect.left = lo;
			return;
		}
		rect.left = hi - lo >= w ? Math.min(Math.max(lo, rect.left), hi - w) : Math.max(0, Math.min(lo, window.innerWidth - w));
	}

	/** the window's box reaches into an open sidebar column */
	function overlapsColumn() {
		const a = freeArea();
		const b = node.getBoundingClientRect();
		return (a.left > 0 && b.left < a.left) || (a.right < window.innerWidth && b.right > a.right);
	}

	function apply() {
		if (suspended()) return;
		if (resizable) {
			clampSize();
			if (typeof rect.w === 'number') node.style.width = rect.w + 'px';
			// 80a-int: a width of its own (the grip) replaces fitFree's display cap, or the grip could not widen it
			if (typeof rect.w === 'number' && node.dataset.freeCap) {
				node.style.maxWidth = '';
				delete node.dataset.freeCap;
			}
			if (axis !== 'x' && typeof rect.h === 'number') node.style.height = clearOfToolbar(rect.h) + 'px';
		}
		// a window whose height follows its content (no saved height — the Statistics window, HONOR) is capped by a
		// max-height instead; only a cap this module set is ever lifted again
		if (axis !== 'x' && typeof rect.h !== 'number') {
			const cap = clearOfToolbar(Infinity);
			if (cap !== Infinity) {
				node.style.maxHeight = cap + 'px';
				node.dataset.toolbarCap = '1';
			} else if (node.dataset.toolbarCap) {
				node.style.maxHeight = '';
				delete node.dataset.toolbarCap;
			}
		} else if (node.dataset.toolbarCap) {
			// 98-int: the window has a saved height now (the grip took the capped one as its baseline) — the height path
			// above clears the toolbar from here on, and a cap left behind stopped the grip growing it (file-preview §7)
			node.style.maxHeight = '';
			delete node.dataset.toolbarCap;
		}
		if (typeof rect.left !== 'number' || typeof rect.top !== 'number') return;
		node.style.left = rect.left + 'px';
		node.style.top = rect.top + 'px';
		// 18-B: publish the offset so a window whose HEIGHT is content-driven (the
		// toolbox: axis 'x', height auto) can cap itself against the space actually
		// below it. A plain `max-height: 100vh` ignores the offset, which is how a
		// toolbox pinned under the Connect bar still hung its grip off the bottom.
		node.style.setProperty('--dw-top', rect.top + 'px');
	}

	function save() {
		if (suspended()) return;
		/** @type {any} */
		const payload = { left: rect.left, top: rect.top };
		if (resizable && typeof rect.w === 'number') {
			payload.w = rect.w;
			if (axis !== 'x') payload.h = rect.h;
		}
		if (rect.overToolbar) payload.overToolbar = true;
		if (rect.preset) payload.preset = rect.preset;
		if (rect.overColumn) payload.overColumn = true;
		safeStorage.setItem('win:' + key, JSON.stringify(payload));
	}

	// right/bottom-anchored defaults need the rendered size — resolve on the
	// first frame the window is actually visible (it may mount display:none)
	function resolveDefaults() {
		if (typeof rect.left === 'number' && typeof rect.top === 'number') {
			if (awaiting) stopAwaiting();
			return true;
		}
		if (!node.offsetWidth) return false;
		rect.left =
			typeof rect.right === 'number' ? window.innerWidth - node.offsetWidth - rect.right : rect.left ?? 60;
		rect.top =
			typeof rect.bottom === 'number' ? window.innerHeight - node.offsetHeight - rect.bottom : rect.top ?? 60;
		delete rect.right;
		delete rect.bottom;
		fitFree();
		clamp(true);
		apply();
		stopAwaiting();
		return true;
	}
	// 1.89.1 (owner report, 1 Dec 2026: "ResizeObserver loop completed with undelivered notifications" x3). A window
	// that mounts hidden (the Chat) has its box on the first frame it shows, and the defaults used to be resolved
	// right there, inside the ResizeObserver delivery of that frame: resolveDefaults() -> apply() caps the window's
	// own height where the screen is short (a 634 px high phone: 458 -> 442 px). The callback resized the box it
	// was called for, the size watch below (the same box) could not be told in that delivery, and Chromium raised
	// the error, once per window's first opening. The house rule (ContextMenu 54i, TouchTools 44-int): an observed
	// box is never written inside its own callback, so the defaults are resolved on the NEXT frame. The window
	// would be painted once where the page flow leaves it before that, so it is transparent until it is placed;
	// only an opacity this module set is lifted again.
	let awaitFrame = 0;
	/** @type {ResizeObserver | null} */
	let awaiting = null;
	function stopAwaiting() {
		if (awaitFrame) cancelAnimationFrame(awaitFrame);
		awaitFrame = 0;
		awaiting?.disconnect();
		awaiting = null;
		if (node.dataset.placing) {
			node.style.opacity = '';
			delete node.dataset.placing;
		}
	}
	/** the defaults now, or on the frame after the window first has a box */
	function resolveWhenShown() {
		if (resolveDefaults()) return true;
		if (awaiting || typeof ResizeObserver === 'undefined') return false;
		if (!node.style.opacity) {
			node.style.opacity = '0';
			node.dataset.placing = '1';
		}
		awaiting = new ResizeObserver(() => {
			if (awaitFrame || !node.offsetWidth) return;
			awaitFrame = requestAnimationFrame(() => {
				awaitFrame = 0;
				resolveDefaults(); // a window hidden again within the frame keeps waiting
			});
		});
		awaiting.observe(node);
		return false;
	}
	// hidden at mount = resolveWhenShown waits for the first visible frame
	if (resolveWhenShown()) {
		fitFree();
		clamp(true);
		apply();
	}
	if (rect.preset) node.dataset.sizePreset = rect.preset;

	// 18-B: a window that GROWS must be pulled back on-screen. The consumers that
	// own their own sizing (Explorer, UV, Animation, Flow) apply their height after
	// this action has already clamped the position, so the initial clamp measured a
	// window that was still small — the result was a correctly-sized window whose
	// bottom-right grip sat below the viewport, i.e. unreachable, which is the very
	// state this batch exists to prevent. Watching the node's box catches it
	// whatever sets the size, and re-clamping is a no-op when it already fits.
	let lastBox = '';
	const sizeWatch =
		typeof ResizeObserver !== 'undefined'
			? new ResizeObserver(() => {
					if (typeof rect.left !== 'number' || dragging) return;
					// 40 F10: a TAB MEMBER is placed by its group (windowTabs.applyMember), and a tab
					// switch is a 0x0 -> WxH box change — so this re-clamp from the window's OWN rect
					// threw the revealed member back to where it last floated while the group's tab
					// strip stayed put ("the group header breaks after grouping or switching tabs;
					// a drag recovers it" — the drag re-applies the group rect). The reveal and the
					// layout-restore paths already stand down for a member; this one did not.
					if (node.dataset.tabMember || node.dataset.docked) return;
					const box = node.offsetWidth + 'x' + node.offsetHeight;
					if (box === lastBox) return;
					lastBox = box;
					const before = rect.left + ',' + rect.top;
					clamp(true);
					if (before !== rect.left + ',' + rect.top) apply();
				})
			: null;
	sizeWatch?.observe(node);

	// Reveal: when the window goes from hidden back to visible ("called again"), snap it
	// FULLY on-screen so a window that was shoved partly off doesn't reappear off-screen.
	// It deliberately does NOT `save()`: a reveal is a DISPLAY decision, and persisting
	// it rewrote the user's parked spot with whatever the current viewport allowed —
	// a window taller than the space below its top came back permanently moved up, and
	// the original position was gone even after the viewport grew again. The drag/resize
	// handlers are the only things that write the stored rect.
	let wasVisible = false;
	const io =
		typeof IntersectionObserver !== 'undefined'
			? new IntersectionObserver((entries) => {
					const vis = entries.some((e) => e.isIntersecting);
					// R22 ROUND 29: NOT IF SOMETHING ELSE PLACES THIS WINDOW. A tab-group member
					// is positioned by its group, and a tab switch is a hidden -> visible
					// transition — so this rule, which re-clamps from the window's OWN stored
					// rect, threw the revealed member back to wherever it last floated and left
					// the tab strip standing on the group rect without it. See `applyMember`.
					// 81.4: a side-DOCKED window is in exactly the same position — docking.js
					// owns its rect, and a reveal (reopening it after a reload) would throw
					// it back to wherever it last floated, half out of its column.
					if (vis && !wasVisible && !node.dataset.tabMember && !node.dataset.docked && typeof rect.left === 'number') {
						fitFree();
						clamp(true);
						apply();
					}
					wasVisible = vis;
				})
			: null;
	io?.observe(node);

	// 169: reset this window to its default spot (Settings rescue)
	function resetToDefault() {
		try {
			safeStorage.removeItem('win:' + key);
		} catch {}
		rect = { ...defaultRect };
		if (resizable) {
			// drop a persisted size too — back to the CSS default
			node.style.removeProperty('width');
			node.style.removeProperty('height');
		}
		if (typeof rect.left === 'number' && typeof rect.top === 'number') {
			clamp(true);
			apply();
		} else {
			resolveDefaults();
		}
	}
	const unregisterReset = registerWindowReset(resetToDefault);

	// 37 R14: a named workspace layout was applied — RE-READ the stored rect (the layout
	// just wrote it, or removed it so the default applies). A tab member / side-docked
	// window is placed by its owner, so only its stored rect is refreshed.
	const unregisterReload = onLayoutRestore(() => {
		/** @type {any} */
		let stored = null;
		try {
			stored = JSON.parse(safeStorage.getItem('win:' + key) ?? 'null');
		} catch {}
		rect = stored ?? { ...defaultRect };
		if (resizable && !(stored && typeof stored.w === 'number')) {
			node.style.removeProperty('width');
			node.style.removeProperty('height');
		}
		if (node.dataset?.tabMember || node.dataset?.docked) return;
		if (typeof rect.left === 'number' && typeof rect.top === 'number') {
			clamp(true);
			apply();
		} else {
			// hidden right now (a class-hidden window): resolved on the frame after it first shows
			resolveWhenShown();
		}
	});

	// 21-I3: the keyed reveal (see revealWindow above). Deliberately does NOT save() —
	// same reasoning as the IntersectionObserver reveal: bringing a window back is a
	// DISPLAY decision, and persisting it would overwrite the user's parked spot.
	const reveal = () => {
		if (typeof rect.left !== 'number' || typeof rect.top !== 'number') {
			resolveDefaults();
			return;
		}
		fitFree();
		clamp(true);
		apply();
	};
	revealers.set(key, reveal);

	let dragging = false;
	// 41 G6/G7: where in the window the pointer grabbed it. The window is placed at
	// pointer - grab on every move, so it stays under the finger/cursor whatever a clamp
	// did on the way (summing `movementX` let every clamped px become permanent drift, and
	// touch movement is coalesced per frame anyway).
	let grabX = 0;
	let grabY = 0;
	let dragId = -1;
	// 78 PL39: a double tap / double click on the header cycles the size presets (resizable windows)
	const presetsOn = resizable && axis !== 'x';
	let press = { x: 0, y: 0, t: 0 };
	/** @type {{x: number, y: number, t: number} | null} */
	let lastTap = null;

	/** @param {any} e */
	function down(e) {
		if (suspended()) return;
		if (get(layoutLocked)) return; // showhide-v8 §6: Lock layout — no accidental drag
		// 36 F4: header controls stay clickable — a TAB in the header too (windowGrip.js)
		if (e.button !== 0 || !isHeaderDrag(e.target)) return;
		dragging = true;
		atRest = false;
		dragId = e.pointerId;
		// the node is the truth (a tab group or an ungroup may have placed it since)
		const box = node.getBoundingClientRect();
		rect.left = box.left;
		rect.top = box.top;
		grabX = e.clientX - box.left;
		grabY = e.clientY - box.top;
		press = { x: e.clientX, y: e.clientY, t: performance.now() };
		node.setPointerCapture?.(e.pointerId);
		e.preventDefault();
	}

	/** @param {any} e */
	function move(e) {
		if (!dragging || e.pointerId !== dragId) return;
		rect.left = e.clientX - grabX;
		rect.top = e.clientY - grabY;
		clamp(false, true); // partial off-screen allowed, and over the dock/bottom chrome
		if (get(snapToEdges)) {
			// showhide-v8 §6: Snap to edges — a magnet while dragging; the rest clamp in up() still lifts the header
			// out from under the bottom chrome, so a bottom snap never hides it
			const at = snapRectToEdges(rect.left, rect.top, node.offsetWidth, node.offsetHeight, window.innerWidth, window.innerHeight);
			rect.left = at.left;
			rect.top = at.top;
		}
		apply();
	}

	/** @param {any} e */
	function up(e) {
		if (!dragging || e.pointerId !== dragId) return;
		dragging = false;
		atRest = true;
		node.releasePointerCapture?.(e.pointerId);
		const now = performance.now();
		const still = Math.hypot(e.clientX - press.x, e.clientY - press.y) < 6 && now - press.t < 400;
		// a window MOVED by hand is on no preset any more (its size is kept)
		if (!still) {
			delete rect.preset;
			delete node.dataset.sizePreset;
			// 78 PL4: a window placed over a sidebar column ON PURPOSE (the 45 N7 Ctrl/Cmd drop) stays there when it
			// opens again; any other drop forgets that
			if ((e.ctrlKey || e.metaKey) && overlapsColumn()) rect.overColumn = true;
			else delete rect.overColumn;
		}
		noteOverToolbar();
		clamp(false); // at rest the header comes out from under the bottom chrome
		apply();
		save();
		if (!still) {
			lastTap = null;
			return;
		}
		if (presetsOn && lastTap && now - lastTap.t < 450 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
			lastTap = null;
			applyPreset(nextPreset(rect.preset));
			return;
		}
		lastTap = { x: e.clientX, y: e.clientY, t: now };
	}

	/** 78 PL39: size the window to a preset inside the free area, and remember it (the `win:<key>` record)
	 * @param {import('./windowSize').SizePreset} name */
	function applyPreset(name) {
		if (!presetsOn || suspended() || node.dataset.tabMember || node.dataset.docked) return;
		const box = node.getBoundingClientRect();
		const r = presetRect(name, freeArea(), { left: box.left, top: box.top, w: box.width, h: box.height }, { minW: scaledPx(minW), minH: scaledPx(minH) });
		rect.left = r.left;
		rect.top = r.top;
		rect.w = r.w;
		rect.h = r.h;
		rect.preset = name;
		delete rect.overToolbar;
		delete rect.overColumn;
		node.dataset.sizePreset = name;
		apply();
		save();
	}
	/** @param {any} e */
	function cancel(e) {
		if (!dragging || e.pointerId !== dragId) return;
		up(e);
	}

	node.addEventListener('pointerdown', down);
	node.addEventListener('pointermove', move);
	node.addEventListener('pointerup', up);
	node.addEventListener('pointercancel', cancel);
	// 44 M1: an ungrouped floating window also moves by a press-and-drag on its body (windowBodyDrag
	// hands the gesture to the header above once it travels)
	const body = bodyDrag(node, { enabled: () => !suspended() && !get(layoutLocked) });

	// --- B7: opt-in resize grabber (bottom-right), Flow's corner-resize feel ---
	/** @type {any} */
	let grabber = null;
	if (resizable && typeof document !== 'undefined') {
		grabber = document.createElement('div');
		grabber.className = 'dw-resize';
		grabber.title = 'Drag to resize · double-click to reset size';
		// built in JS (no markup change needed in every consumer); the diagonal
		// hint is drawn with a gradient so it needs no icon import
		grabber.style.cssText =
			'position:absolute;right:0;bottom:0;width:16px;height:16px;' +
			'cursor:' + (axis === 'x' ? 'ew-resize' : 'se-resize') + ';' +
			'touch-action:none;z-index:2;background:linear-gradient(135deg,transparent 45%,' +
			'rgb(255 255 255 / 0.35) 45%,rgb(255 255 255 / 0.35) 55%,transparent 55%);';
		node.appendChild(grabber);

		let sizing = false;
		/** @param {any} e */
		const gdown = (e) => {
			if (get(layoutLocked)) {
				// showhide-v8 §6: Lock layout — the corner does not resize (and still never starts a drag)
				e.preventDefault();
				e.stopPropagation();
				return;
			}
			sizing = true;
			atRest = false;
			delete rect.preset; // 78 PL39: a size dragged by hand is on no preset
			delete node.dataset.sizePreset;
			// take the CURRENT rendered size as the baseline (the window may still be
			// on its CSS default size, with nothing persisted yet)
			rect.w = node.offsetWidth;
			if (axis !== 'x') rect.h = node.offsetHeight;
			grabber.setPointerCapture?.(e.pointerId);
			e.preventDefault();
			e.stopPropagation(); // never start a drag from the corner
		};
		/** @param {any} e */
		const gmove = (e) => {
			if (!sizing) return;
			// 18-B: the corner stops at the viewport edge (the OS window rule), so the
			// grip can never be dragged out of reach — the whole reason a window used
			// to become unshrinkable.
			const wanted = {
				w: (rect.w ?? node.offsetWidth) + e.movementX,
				h: (rect.h ?? node.offsetHeight) + e.movementY
			};
			const fit = clampResize(wanted.w, wanted.h, rect.left ?? node.offsetLeft, rect.top ?? node.offsetTop, {
				minW: scaledPx(minW),
				minH: scaledPx(minH),
				margin: 16
			});
			rect.w = fit.w;
			if (axis !== 'x') rect.h = fit.h;
			apply();
		};
		/** @param {any} e */
		const gup = (e) => {
			if (!sizing) return;
			sizing = false;
			atRest = true;
			grabber.releasePointerCapture?.(e.pointerId);
			noteOverToolbar();
			clamp(false);
			apply();
			save();
		};
		grabber.addEventListener('pointerdown', gdown);
		grabber.addEventListener('pointermove', gmove);
		grabber.addEventListener('pointerup', gup);
		// 18-B: the escape hatch for a size that is already wrong — double-click the
		// grip to go back to the CSS default. Size only: the window stays where the
		// user put it (resetToDefault, the Settings rescue, moves it as well).
		grabber.addEventListener('dblclick', (/** @type {any} */ e) => {
			e.preventDefault();
			e.stopPropagation();
			resetSize();
		});
	}

	// 44 M3: the header menu's "Reset size" is this grip's double-click
	const unregisterSize = resizable ? registerSizeReset(node, () => resetSize()) : null;
	// 78 PL39: the header menu's Size ▸ Small / Half / Full
	const unregisterPresets = presetsOn ? registerSizePresets(node, (name) => applyPreset(name)) : null;

	/** Drop the persisted size, keeping the position (18-B). */
	function resetSize() {
		delete rect.w;
		delete rect.h;
		delete rect.overToolbar;
		delete rect.preset;
		delete node.dataset.sizePreset;
		node.style.removeProperty('width');
		node.style.removeProperty('height');
		clamp(true);
		apply();
		save();
	}

	// a shrinking viewport must not strand a window at a size that no longer fits —
	// 24-B3: nor at a POSITION whose header is now under the bottom chrome. The
	// visual viewport (browser overlays on SteamOS / mobile) is watched as well as the
	// layout one. `clamp(false)` on purpose: the header must stay reachable, but a
	// window the user parked partly off the side is not yanked back by a resize (a
	// display decision, never saved — the reveal rule's reasoning).
	const onWindowResize = () => {
		if (suspended() || typeof rect.left !== 'number' || typeof rect.top !== 'number') return;
		// 40 F10: a tab member is placed by its group (see the size watch above)
		if (node.dataset.tabMember || node.dataset.docked) return;
		if (resizable) clampSize();
		const before = rect.left + ',' + rect.top;
		clamp(false);
		if (resizable || before !== rect.left + ',' + rect.top) apply();
	};
	window.addEventListener('resize', onWindowResize);
	const vv = typeof window !== 'undefined' ? window.visualViewport : null;
	vv?.addEventListener?.('resize', onWindowResize);
	vv?.addEventListener?.('scroll', onWindowResize);

	return {
		destroy() {
			unregisterReset();
			unregisterReload();
			unregisterSize?.();
			unregisterPresets?.();
			// only if it is still OURS — a remount can register the new node before the old
			// one tears down, and deleting blindly would strand the live window
			if (revealers.get(key) === reveal) revealers.delete(key);
			io?.disconnect();
			stopAwaiting();
			sizeWatch?.disconnect();
			window.removeEventListener('resize', onWindowResize);
			vv?.removeEventListener?.('resize', onWindowResize);
			vv?.removeEventListener?.('scroll', onWindowResize);
			grabber?.remove();
			body.destroy();
			node.removeEventListener('pointerdown', down);
			node.removeEventListener('pointermove', move);
			node.removeEventListener('pointerup', up);
			node.removeEventListener('pointercancel', cancel);
		}
	};
}
