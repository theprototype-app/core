// A PERSON'S OWN MENU STYLE, the state everyone reads: which files are offered, which is drawn. Small and store-only, so
// the selector (Settings, editor boot) and the drawer (the tablet's lazy chunk) share it without loading the Explorer.
// The watcher that fills it is myStyles.js, loaded on the first need.
import { writable } from 'svelte/store';

/** the person's own style files, checked: what the selector lists
 * @type {import('svelte/store').Writable<{id: string, name: string, ok: boolean, title?: string, problem?: string}[]>} */
export const myStyleFiles = writable([]);
/** the chosen file as it is drawn now (myStylesCore.js: Active), or null @type {import('svelte/store').Writable<import('./myStylesCore.js').Active | null>} */
export const myStyleActive = writable(null);
/** a file is chosen but is not on the list now (or the list is not read yet): Round is drawn, the choice is kept */
export const myStyleAway = writable(true);

/** @type {Promise<any> | null} */ let started = null;
/** start the watcher once (it loads the Explorer): when the selector is shown, or a file is the chosen style */
export function ensureMyStyles() {
	started ??= import('./myStyles.js').then((m) => m.startMyStyles()).catch(() => (started = null));
	return started;
}
