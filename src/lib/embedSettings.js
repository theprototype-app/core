// 102b-embed (row 11) — THE SCENE'S EMBED SETTINGS: who may talk to an embedded copy of this
// scene, and what they may touch. A LAZY chunk (svelte/store + embedHook.js): the load, the save
// and the flow runtime reach it through embedHook.js (the boot half); the editor's Publish > Embed,
// the AI's scene area, the play entry and its handler (src/lib/play/embedApi.js) read it here.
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
import { EMBED_NAME_MAX, attachEmbedBody, loadedEmbedKey, setPageSender } from './embedHook.js';
import { createEmbedHandler } from './play/embedApi.js';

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

/** @type {import('svelte/store').Writable<EmbedSettings>} */
export const embedSettings = writable(normalizeEmbedSettings(loadedEmbedKey()));
/** origins the AI prepared and the person has not confirmed: never saved, never live */
export const pendingOrigins = writable(/** @type {string[]} */ ([]));

/** replace (a load) or merge (an edit) @param {Partial<EmbedSettings>} patch */
export function setEmbedSettings(patch) {
	embedSettings.set(normalizeEmbedSettings({ ...get(embedSettings), ...patch }));
}

/** what the scene file carries: null (no field) when nothing is set */
export function embedSnapshot() {
	const s = get(embedSettings);
	return s.origins.length || s.events.length || s.values.length ? { ...s } : null;
}

/** a load replaces everything: an absent key = nothing public (the A6 "absent = default" rule)
 * @param {any} payload */
export function embedRestore(payload) {
	embedSettings.set(normalizeEmbedSettings(payload));
	pendingOrigins.set([]);
}

/** the AI's half of the origin allow-list: it prepares, it never applies @param {unknown} list */
export function prepareOrigins(list) {
	const next = cleanList(list, cleanEmbedOrigin, EMBED_ORIGINS_MAX);
	pendingOrigins.set(next);
	return next;
}

/** the PERSON's half: the publish dialog's Confirm button, and nothing else */
export function confirmPendingOrigins() {
	const next = get(pendingOrigins);
	setEmbedSettings({ origins: next });
	pendingOrigins.set([]);
}

// the boot half (embedHook.js) routes the load and the save here from now on
attachEmbedBody({ embedSnapshot, embedRestore });

let installed = false;
/**
 * The play entry's half (playBoot.installEmbedApi loads this chunk only for a framed scene whose file
 * lists a page): the handler (play/embedApi.js, the four guards) listens while the CHECKED list names
 * an allowed origin; none = no listener. Then the messages that waited for this chunk go through it.
 * @param {MessageEvent[]} early @param {{ setValue: (name: string, value: number | string) => void, fireEvent: (name: string, value: any) => void }} deps
 */
export function installEmbedPage(early, deps) {
	if (installed) return;
	installed = true;
	const handler = createEmbedHandler({ settings: () => get(embedSettings), parent: () => window.parent, ...deps });
	const onMessage = (/** @type {MessageEvent} */ ev) => handler.onMessage(ev);
	let on = false;
	embedSettings.subscribe((s) => {
		const want = s.origins.length > 0;
		if (want === on) return;
		on = want;
		if (on) {
			window.addEventListener('message', onMessage);
			setPageSender(handler.notify);
		} else {
			window.removeEventListener('message', onMessage);
			setPageSender(null);
		}
	});
	for (const ev of early.splice(0)) handler.onMessage(ev);
}
