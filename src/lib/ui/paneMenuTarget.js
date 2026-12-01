// mac-pane-menu-rows (PaneHandle O2 card, mac-triage-repair-c): WHO OWNS A RIGHT-CLICK IN A PANE'S TOP BAND.
//
// An open pane's handle is not drawn, so its menu (Hide / Switch sidebar side / Lock sidebars) moved to a right-click
// or long press on the pane's top 44 px. That listener is a DIRECT one on the pane, so it runs BEFORE Svelte 5's
// delegated handlers (`oncontextmenu={...}` on a row is delegated to the app root): a `defaultPrevented` guard can
// never see a row's own preventDefault, and the pane menu replaced the row's menu (an Explorer tree row, a pack row,
// a Deleted row near the top of the tree). The decision is made from the event's TARGET PATH instead: walking from
// the target up to the pane, the first element that owns a context menu of its own wins; a text field keeps the
// browser's; an element marked `data-pane-strip` (a header that defers to the pane menu) or the pane itself means
// the pane menu. A LEAF: no imports, so the walk is testable with no browser.

/** how far below the pane's top edge a right-click still means the pane (its header / tab strip) */
export const PANE_BAND = 44;

const TYPING = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';

/**
 * Does this element answer `contextmenu` itself? A Svelte 5 delegated handler lives under the element's
 * `Symbol('events')` map (svelte/internal events.js `delegated`); `oncontextmenu` set as a DOM property and the
 * explicit `data-own-menu` marker count too. A DIRECT listener on a descendant needs no detection: it runs before
 * the pane's own listener, so its preventDefault is already visible as `defaultPrevented`.
 * @param {any} el
 */
export function ownsContextMenu(el) {
	if (!el || el.nodeType !== 1) return false;
	if (typeof el.oncontextmenu === 'function') return true;
	if (el.dataset && el.dataset.ownMenu !== undefined) return true;
	for (const s of Object.getOwnPropertySymbols(el)) {
		if (s.description === 'events' && el[s] && typeof el[s].contextmenu === 'function') return true;
	}
	return false;
}

/**
 * The walk, pure. `path` is target-first (Event.composedPath order). Returns 'pane' when the pane menu should open,
 * 'own' when an element under the pointer has its own menu, 'typing' for a text field (the browser's menu).
 * @param {any[]} path @param {any} pane
 * @param {{ owns?: (el: any) => boolean, typing?: (el: any) => boolean, strip?: (el: any) => boolean }} [is]
 * @returns {'pane' | 'own' | 'typing' | 'outside'}
 */
export function paneMenuVerdict(path, pane, is = {}) {
	const owns = is.owns ?? ownsContextMenu;
	const typing = is.typing ?? ((el) => typeof el.matches === 'function' && el.matches(TYPING));
	const strip = is.strip ?? ((el) => !!el.dataset && el.dataset.paneStrip !== undefined);
	for (const el of path) {
		if (el === pane) return 'pane';
		if (!el || el.nodeType !== 1) continue;
		if (typing(el)) return 'typing';
		if (strip(el)) return 'pane';
		if (owns(el)) return 'own';
	}
	return 'outside';
}

/**
 * The whole rule for PaneHandle: in the band, nothing under the pointer handles it, nobody before us prevented it.
 * @param {MouseEvent} e @param {HTMLElement} pane
 */
export function paneMenuApplies(e, pane) {
	if (e.defaultPrevented) return false;
	if (e.clientY - pane.getBoundingClientRect().top > PANE_BAND) return false;
	let path = typeof e.composedPath === 'function' ? e.composedPath() : [];
	if (!path.length) for (let n = /** @type {any} */ (e.target); n; n = n.parentNode) path.push(n);
	return paneMenuVerdict(path, pane) === 'pane';
}
