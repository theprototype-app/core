// 102b-embed (row 11) — THE SCENE'S EMBED SETTINGS: who may talk to an embedded copy of this
// scene, and what they may touch. A LAZY chunk (svelte/store + embedHook.js): the load, the save
// and the flow runtime reach it through embedHook.js (the boot half); the editor's Publish > Embed,
// the AI's scene area and the play entry's handler (src/lib/play/embedApi.js) read it here.
//
// Saved in the scene file as an ADDITIVE `embed` key, and only when something is set:
//   embed: { origins: string[], events: string[], values: string[] }
//     origins  the parent pages (exact origins, `https://shop.example`) that may send messages;
//              set by the author at publish. EMPTY = today's one-way behaviour: no listener at all
//     events   the game events the scene declares PUBLIC: a page may fire one (an On Page Event
//              node with that name pulses) and hears every Send to Page node that names one
//     values   the stored values (Store Value keys) a page may set and listen to
// Old builds skip the key; a file without it is a scene with nothing public.
//
// AI tiers (owner, 1 Dec): `events` / `values` are scene building (Free). `origins` is "prepare
// only": the AI writes `pendingOrigins` (never saved, never live) and the PERSON presses Confirm in
// the publish dialog, which is the only caller of confirmPendingOrigins().
import { writable, get } from 'svelte/store';
import { EMBED_NAME_MAX, attachEmbedBody, loadedEmbedKey, embedFileTrusted } from './embedHook.js';
import { safeStorage } from './safeStorage';

export { EMBED_NAME_MAX };
/** the Set Variable node's text param (`maxLength: 200`): the longest words a page may store */
export const EMBED_TEXT_MAX = 200;
export const EMBED_ORIGINS_MAX = 8;
export const EMBED_NAMES_MAX = 32;

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _.\-]*$/;

/** a public event or value name: trimmed, 1..60 plain characters; '' when it is not one
 * @param {unknown} v */
export function cleanEmbedName(v) {
	if (typeof v !== 'string') return '';
	const s = v.trim();
	return s.length > 0 && s.length <= EMBED_NAME_MAX && NAME_RE.test(s) ? s : '';
}

/** an allowed parent origin: an EXACT origin (scheme + host [+ port], no path, no wildcard),
 * https — or http on localhost for a local test page. '' when it is not one. @param {unknown} v */
export function cleanEmbedOrigin(v) {
	if (typeof v !== 'string') return '';
	const s = v.trim().replace(/\/$/, '');
	if (!s || s.includes('*')) return '';
	let u;
	try {
		u = new URL(s);
	} catch {
		return '';
	}
	if (u.origin !== s) return ''; // a path, a query, credentials or a default port written out
	if (u.protocol === 'https:') return s;
	if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) return s;
	return '';
}

/** @param {unknown} list @param {(v: unknown) => string} clean @param {number} max */
function cleanList(list, clean, max) {
	if (!Array.isArray(list)) return [];
	/** @type {string[]} */
	const out = [];
	for (const v of list) {
		const s = clean(v);
		if (s && !out.includes(s)) out.push(s);
		if (out.length >= max) break;
	}
	return out;
}

/** @typedef {{ origins: string[], events: string[], values: string[] }} EmbedSettings */

/** @param {any} raw @returns {EmbedSettings} */
export function normalizeEmbedSettings(raw) {
	return {
		origins: cleanList(raw?.origins, cleanEmbedOrigin, EMBED_ORIGINS_MAX),
		events: cleanList(raw?.events, cleanEmbedName, EMBED_NAMES_MAX),
		values: cleanList(raw?.values, cleanEmbedName, EMBED_NAMES_MAX)
	};
}

// ── PAGES ALLOWED ON THIS DEVICE. A page is live in the editor only when the person allowed it here
// (Add or Confirm in Publish > Settings). A scene file that arrives with other pages (a remix, an
// import, a scene a session offered) shows them as waiting: not live, not saved, until Confirm.
// Device-local, never in a scene file, never on the wire. The play entry is the exception
// (embedHook.trustEmbedFile): it shows the scene as its author published it.
const ALLOWED_HERE_KEY = 'tp:embedPagesAllowedHere';
const ALLOWED_HERE_MAX = 64;
/** @returns {string[]} */
function allowedHere() {
	try {
		return cleanList(JSON.parse(safeStorage.getItem(ALLOWED_HERE_KEY) ?? '[]'), cleanEmbedOrigin, ALLOWED_HERE_MAX);
	} catch {
		return [];
	}
}
/** @param {string[]} list */
function rememberAllowed(list) {
	if (!list.length) return;
	const next = [...new Set([...list, ...allowedHere()])].slice(0, ALLOWED_HERE_MAX);
	try {
		safeStorage.setItem(ALLOWED_HERE_KEY, JSON.stringify(next));
	} catch {
		/* storage off: every page asks again next time */
	}
}
/** a loaded key, split into what applies now and the file's page list when part of it waits
 * @param {any} raw @returns {{ settings: EmbedSettings, waiting: string[] }} */
function admitLoaded(raw) {
	const settings = normalizeEmbedSettings(raw);
	if (embedFileTrusted() || !settings.origins.length) return { settings, waiting: [] };
	const mine = allowedHere();
	const known = settings.origins.filter((o) => mine.includes(o));
	if (known.length === settings.origins.length) return { settings, waiting: [] };
	return { settings: { ...settings, origins: known }, waiting: settings.origins };
}

const first = admitLoaded(loadedEmbedKey());
/** @type {import('svelte/store').Writable<EmbedSettings>} */
export const embedSettings = writable(first.settings);
/** origins prepared (by the AI, or by a scene file from elsewhere) that the person has not
 * confirmed: never saved, never live */
export const pendingOrigins = writable(first.waiting);
/** who prepared them, for the dialog's wording @type {import('svelte/store').Writable<'ai' | 'file'>} */
export const pendingSource = writable(first.waiting.length ? 'file' : 'ai');

/** an edit of the public lists. The page list is NOT written here, whatever the patch holds:
 * allowOrigins (the person's) and a load are its only writers
 * @param {Partial<EmbedSettings>} patch */
export function setEmbedSettings(patch) {
	const s = get(embedSettings);
	embedSettings.set(normalizeEmbedSettings({ origins: s.origins, events: patch.events ?? s.events, values: patch.values ?? s.values }));
}

/** the PERSON's write of the page list (the dialog's Add / Remove / Confirm, nothing else):
 * the list as given, remembered as allowed on this device @param {unknown} list */
export function allowOrigins(list) {
	const origins = cleanList(list, cleanEmbedOrigin, EMBED_ORIGINS_MAX);
	rememberAllowed(origins);
	embedSettings.set({ ...get(embedSettings), origins });
}

/** what the scene file carries: null (no field) when nothing is set */
export function embedSnapshot() {
	const s = get(embedSettings);
	return s.origins.length || s.events.length || s.values.length ? { ...s } : null;
}

/** a load replaces everything: an absent key = nothing public (the A6 "absent = default" rule)
 * @param {any} payload */
export function embedRestore(payload) {
	const { settings, waiting } = admitLoaded(payload);
	embedSettings.set(settings);
	pendingOrigins.set(waiting);
	pendingSource.set(waiting.length ? 'file' : 'ai');
}

/** the AI's half of the origin allow-list: it prepares, it never applies @param {unknown} list */
export function prepareOrigins(list) {
	const next = cleanList(list, cleanEmbedOrigin, EMBED_ORIGINS_MAX);
	pendingOrigins.set(next);
	pendingSource.set('ai');
	return next;
}

/** the PERSON's half: the publish dialog's Confirm button, and nothing else */
export function confirmPendingOrigins() {
	const next = get(pendingOrigins);
	allowOrigins(next);
	pendingOrigins.set([]);
	pendingSource.set('ai');
}

/** the page list for the Publish check (embedHook.embedPages) */
export function embedPages() {
	return { live: [...get(embedSettings).origins], waiting: [...get(pendingOrigins)] };
}

// the boot half (embedHook.js) routes the load and the save here from now on
attachEmbedBody({ embedSnapshot, embedRestore, embedPages });

