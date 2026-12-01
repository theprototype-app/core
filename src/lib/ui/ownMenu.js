// mac-pane-menu-rows-2 (claude:9 ruling on core #749): A ROW OR CONTROL THAT OWNS A MENU SAYS SO ITSELF.
//
// An open pane's top band (PaneHandle, $lib/ui/paneMenuTarget) opens the pane menu on a right-click or long press,
// unless something under the pointer has a menu of its own. That is decided from one public mark,
// `data-own-menu`, never from framework internals. This action is the ONLY way a row under a PaneHandle pane gets
// its menu, so the menu cannot exist without the mark:
//
//   use:ownMenu={(e) => rowMenu(e, row)}                          a right-click (and Android's long-press contextmenu)
//   use:ownMenu={{ menu: (e) => rowMenu(e, row), hold: (x, y) => rowMenu(holdEvent(x, y), row) }}
//                                                                 plus a touch hold ($lib/ui/touchHold) that opens it
//   use:ownMenu={{ menu, hold: null }}                            touchHold's suppression only (no hold menu)
//
// The contextmenu listener is a DIRECT one on the element, so it runs before the pane's own listener (which sits on
// an ancestor); a Svelte `oncontextmenu={...}` is delegated to the app root and runs after it. The guard
// tests/unit/ownMenuGuard.test.js fails on an `oncontextmenu=` or a hold menu written without this action in the
// components a PaneHandle pane renders.

import { touchHold } from './touchHold.js';

/**
 * @typedef {(e: MouseEvent) => void} MenuFn
 * @typedef {{ menu?: MenuFn, hold?: ((x: number, y: number) => void) | null }} OwnMenuOpts
 * @typedef {MenuFn | OwnMenuOpts | null | undefined} OwnMenuArg
 */

/** @param {OwnMenuArg} arg @returns {OwnMenuOpts} */
const norm = (arg) => (typeof arg === 'function' ? { menu: arg } : (arg ?? {}));

/**
 * @param {HTMLElement | SVGElement} node  (an animation key is an SVG circle)
 * @param {OwnMenuArg} arg
 */
export function ownMenu(node, arg) {
	let opts = norm(arg);
	node.dataset.ownMenu = '';
	const onMenu = (/** @type {Event} */ e) => opts.menu?.(/** @type {MouseEvent} */ (e));
	node.addEventListener('contextmenu', onMenu);
	// a touch hold is wired when the first argument asks for one (`hold` present, even null: suppression only)
	const held =
		'hold' in opts
			? touchHold(/** @type {HTMLElement} */ (node), { onhold: opts.hold ?? undefined })
			: null;
	return {
		/** @param {OwnMenuArg} next */
		update(next) {
			opts = norm(next);
			held?.update({ onhold: opts.hold ?? undefined });
		},
		destroy() {
			node.removeEventListener('contextmenu', onMenu);
			held?.destroy();
			delete node.dataset.ownMenu;
		}
	};
}
