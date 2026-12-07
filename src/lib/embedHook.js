// 102b-embed (row 11) — THE BOOT HALF of the embed settings: what the scene load, the save and the
// flow runtime need, and nothing else, so neither boot carries the settings themselves. The rest
// (the store, the checks, the AI's prepare / the person's Confirm) is embedSettings.js, a lazy chunk:
// a scene whose file has an `embed` key loads it at once; the editor's Publish > Embed loads it too.
// A scene with no `embed` key never loads it, and the play entry then installs no listener.

/** the Store Value node's key param (families/game.js `maxLength: 60`; embedApi.test locks the pair) */
export const EMBED_NAME_MAX = 60;

/** @typedef {{ embedSnapshot: () => any, embedRestore: (payload: any) => void, embedPages: () => {live: string[], waiting: string[]} }} EmbedBody */
/** embedSettings.js attaches this when it loads @type {EmbedBody | null} */
let body = null;
/** the loaded scene's `embed` key as the file had it; the play entry shows it as its author published it (`trusted`),
 * everywhere else embedSettings.js holds back a page this device never allowed */
let raw = /** @type {any} */ (null);
let trusted = false;
/** @type {((key: any) => void) | null} the play entry's: hears each restored key at once */
let watcher = null;

/** @param {EmbedBody} b */
export const attachEmbedBody = (b) => (body = b);
export const loadedEmbedKey = () => raw;
export const embedFileTrusted = () => trusted;
export function trustEmbedFile() {
	trusted = true;
	if (body && raw) body.embedRestore(raw); // a scene that landed before the play entry started
}
/** what the scene file carries: null (no field) when nothing is set; until the chunk is here (a moment after a load) the file's own key, its page list only if trusted */
export const embedSnapshot = () => (body ? body.embedSnapshot() : raw && typeof raw == 'object' ? (trusted ? raw : { ...raw, origins: undefined }) : null);
/** the page list as the Publish check reads it: `live` = published, `waiting` = for the person's Confirm */
export function embedPages() {
	if (body) return body.embedPages();
	const list = Array.isArray(raw?.origins) ? raw.origins.filter((/** @type {any} */ o) => typeof o === 'string') : [];
	return trusted ? { live: list, waiting: [] } : { live: [], waiting: list };
}
/** @param {(key: any) => void} fn */
export function watchEmbedKey(fn) {
	watcher = fn;
	fn(raw);
}
/** a load replaces everything: an absent key = nothing public (the A6 "absent = default" rule) @param {any} payload */
export function embedRestore(payload) {
	raw = payload ?? null;
	watcher?.(raw);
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
