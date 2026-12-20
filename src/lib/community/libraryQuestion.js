// Plan 116 (lane clib-ai): the open library question, as a leaf store (svelte/store only), so the card in the app
// chrome (LibraryQuestion.svelte) does not pull the tool code into boot. libraryAi.js writes it; nothing else may.
import { writable } from 'svelte/store';

/**
 * The question on the person's screen, or null.
 * `press(yes, event)` is the ONLY way it is answered: it takes the button's own event and refuses one the browser
 * did not make from a real press, and any press before the buttons armed.
 * @type {import('svelte/store').Writable<null | {id: string, title: string, body: string, session: string, notNow: string, armMs: number, press: (yes: boolean, event: Event) => void}>}
 */
export const libraryQuestion = writable(null);

/**
 * The apps that may search the community library on this page, as the Settings rows show them (libraryAi.js writes
 * the list with its words; empty until an app was allowed).
 * @type {import('svelte/store').Writable<{key: string, app: string, label: string, desc: string}[]>}
 */
export const libraryGrantRows = writable([]);

/** @type {null | ((key?: string) => void)} */
let revoker = null;
/** libraryAi.js hands in its Revoke @param {(key?: string) => void} fn */
export function setLibraryRevoker(fn) {
	revoker = fn;
}
/** the person's Revoke (one row, or every row with no key): that app asks again @param {string} [key] */
export function revokeLibraryGrant(key) {
	revoker?.(key);
}
