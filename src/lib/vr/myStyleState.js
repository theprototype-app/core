// A PERSON'S OWN MENU STYLE, the state everyone reads: which files are offered, which is drawn. Small and store-only, so
// the selector (Settings, editor boot) and the drawer (the tablet's lazy chunk) share it without loading the Explorer.
// The watcher that fills it is myStyles.js, loaded on the first need.
import { writable } from 'svelte/store';
import { vrMenuStyle, vrMyStyle, vrModuleStyle } from './prefs.js';
import { myIdOf, modOf } from './myStylesCore.js';

/** the person's own style files, checked: what the selector lists
 * @type {import('svelte/store').Writable<{id: string, name: string, ok: boolean, title?: string, problem?: string}[]>} */
export const myStyleFiles = writable([]);
/** the chosen file as it is drawn now (myStylesCore.js: Active), or null @type {import('svelte/store').Writable<import('./myStylesCore.js').Active | null>} */
export const myStyleActive = writable(null);
/** a file is chosen but is not on the list now (or the list is not read yet): Round is drawn, the choice is kept */
export const myStyleAway = writable(true);
/** the styles loaded modules bring (provides.vrMenuStyles), checked; moduleStyles.js fills it
 * @type {import('svelte/store').Writable<{moduleId: string, n: number, module: string, style: any}[]>} */
export const moduleStyles = writable([]);

/**
 * THE ONE WRITER OF THE CHOICE. Called only from a press of the person: the Menu style row's `set`, or "Try it" on a
 * module's offer. `value` is 'round', 'tablet', `my:<file id>` or `mod:<module id>:<n>`; a file or a module style always
 * draws on the tablet. Whether the value may be chosen (is it offered?) is the caller's test.
 * @param {string} value
 */
export function pickStyle(value) {
	const file = myIdOf(value);
	const mod = modOf(value) ? value : '';
	vrMyStyle.set(file);
	vrModuleStyle.set(mod);
	vrMenuStyle.set(file || mod ? 'tablet' : value === 'tablet' ? 'tablet' : 'round');
}

/** @type {Promise<any> | null} */ let started = null;
/** start the watcher once (it loads the Explorer): when the selector is shown, or a file is the chosen style */
export function ensureMyStyles() {
	started ??= import('./myStyles.js').then((m) => m.startMyStyles()).catch(() => (started = null));
	return started;
}
