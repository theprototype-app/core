// @ts-check
// 102-boot-diet-4 — THE OBJECT MENU LOADS ON FIRST USE. objectMenu.js (the right-click menu of an object and the
// viewport menu's "Selected" submenu, ~8.7 KB gz) left the editor's boot; its chunk also carries the vector rows
// (vector/vectorBoot.js, the `object-menu` codeSplitting group in vite.config.ts: one lazy file, export count kept).
//
// THE CONTRACT: objectMenu.js is the same module with the same exports (the `objectMenu` debug hook and the e2e
// suites import it as before). Boot code reaches it here:
//   loadObjectMenu()   the load, once (again after a failure: the stale-chunk rule, nothing latches);
//   objectMenuNow()    the module or null;
//   objectMenuReady    a store, true once it is in: a menu ASKED FOR before that (right-click, Shift+F10 / the Menu
//                      key, the viewport menu's Selected row) opens when the chunk lands -- the request stays in
//                      `objectContextMenu` meanwhile, so the first right-click is never dropped.
// The editor prefetches it after its load event + idle (panelPrefetch.js), so a first right-click is normally
// instant. A load that fails closes the request (the global chunk notice says "Reload").
import { writable } from 'svelte/store';
import { registerDebugHook } from './debugHookRegistry.js';

/** @type {typeof import('./objectMenu') | null} */
let mod = null;
/** @type {Promise<typeof import('./objectMenu')> | null} */
let pending = null;

/** true once loadObjectMenu has the module. objectMenu.js imports nothing from here on purpose: a back-edge gives this
 * module a boot signature of its own (a new chunk file; the export is at its 900-file ceiling) */
export const objectMenuReady = writable(false);

/** @returns {Promise<typeof import('./objectMenu')>} */
export function loadObjectMenu() {
	if (mod) return Promise.resolve(mod);
	pending ??= import('./objectMenu').then(
		(m) => {
			mod = m;
			objectMenuReady.set(true);
			return m;
		},
		(err) => {
			pending = null;
			console.warn('[objectMenu] could not load the object menu', err);
			throw err;
		}
	);
	return pending;
}

/** the loaded module, or null */
export function objectMenuNow() {
	return mod;
}

// the suites' handle (`__stores.objectMenuLazy`); the debug hook preloads through it unless `debugFirstUse` = 'cold'
registerDebugHook('objectMenuLazy', { loadObjectMenu, objectMenuNow, objectMenuReady });
