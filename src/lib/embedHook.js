// 102b-embed (row 11) — THE BOOT HALF of the embed settings: what the scene load, the save and the
// flow runtime need, and nothing else, so neither boot carries the settings themselves. The rest
// (the store, the checks, the AI's prepare / the person's Confirm) is embedSettings.js, a lazy chunk:
// a scene whose file has an `embed` key loads it at once; the editor's Publish > Embed loads it too.
// A scene with no `embed` key never loads it, and the play entry then installs no listener.

/** the Store Value node's key param (families/game.js `maxLength: 60`; embedApi.test locks the pair) */
export const EMBED_NAME_MAX = 60;

/** @typedef {{ embedSnapshot: () => any, embedRestore: (payload: any) => void, embedPages: () => {live: string[], waiting: string[]} }} EmbedBody */
/** @type {EmbedBody | null} */
let body = null;
/** the loaded scene's `embed` key as the file had it (embedSettings.js checks it when it loads) */
let raw = /** @type {any} */ (null);

/** embedSettings.js calls this once, when it loads (whoever imported it) @param {EmbedBody} b */
export function attachEmbedBody(b) {
	body = b;
}
/** the key a load restored, for embedSettings.js's first value */
export function loadedEmbedKey() {
	return raw;
}
/** The play entry shows a scene as its author published it, so the file's page list applies there
 * as written. Everywhere else (the editor) embedSettings.js holds back a page this device never allowed. */
let fileTrusted = false;
export function trustEmbedFile() {
	if (fileTrusted) return;
	fileTrusted = true;
	if (body && raw) body.embedRestore(raw); // a scene that landed before the play entry started
}
export function embedFileTrusted() {
	return fileTrusted;
}
/** what the scene file carries: null (no field) when nothing is set */
export function embedSnapshot() {
	if (body) return body.embedSnapshot();
	// only between a load and the chunk's arrival: the page list waits for the chunk's check
	if (!raw || typeof raw !== 'object') return null;
	if (fileTrusted) return raw;
	const rest = { ...raw };
	delete rest.origins;
	return rest;
}

/** the page list as the Publish check reads it: `live` = the pages the scene will publish,
 * `waiting` = pages that wait for the person's Confirm (a loaded file's, or the AI's prepared ones)
 * @returns {{live: string[], waiting: string[]}} */
export function embedPages() {
	if (body) return body.embedPages();
	// only between a load and the chunk's arrival: the chunk's check has not run yet
	const list = Array.isArray(raw?.origins) ? raw.origins.filter((/** @type {any} */ o) => typeof o === 'string') : [];
	return fileTrusted ? { live: list, waiting: [] } : { live: [], waiting: list };
}

/** @type {((key: any) => void) | null} the play entry's: hears each restored key at once */
let keyWatcher = null;
/** @param {(key: any) => void} fn */
export function watchEmbedKey(fn) {
	keyWatcher = fn;
	fn(raw);
}

/** a load replaces everything: an absent key = nothing public (the A6 "absent = default" rule) @param {any} payload */
export function embedRestore(payload) {
	raw = payload ?? null;
	keyWatcher?.(raw);
	if (body) body.embedRestore(raw);
	else if (raw) void import('./embedSettings.js');
}

// ── the outbound seam: the flow runtime's Send to Page and Store Value reach the page through
// whatever the play entry's handler registered; in the editor nothing is registered (no-op)
/** @typedef {((op: 'event' | 'value', name: string, value: any) => void) | null} PageSender */
/** @type {PageSender} */
let pageSender = null;
/** @param {PageSender} fn */
export function setPageSender(fn) {
	pageSender = fn;
}
/** @param {'event' | 'value'} op @param {string} name @param {any} value */
export function sendToPage(op, name, value) {
	if (pageSender) pageSender(op, name, value);
}

/** the value the page sent with the last fire-event, per On Page Event node id (local, never
 * sent: the pulse itself is local too — only THIS tab's page fired it) */
export const pageEventValues = new Map();
