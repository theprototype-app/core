// 36-export — the Publish / Export modal's state, and the export defaults. A LEAF (svelte/store
// + safeStorage), so the sidebar row, the modal, the settings section and the cloud plugin's
// seams can all reach it without an import cycle.
import { writable, get } from 'svelte/store';
import { safeStorage } from '../safeStorage';

/** the modal is open @type {import('svelte/store').Writable<boolean>} */
export const publishExportOpen = writable(false);
/** its tab: 'publish' | 'export' | 'settings' @type {import('svelte/store').Writable<string>} */
export const publishExportTab = writable('export');

/**
 * Open the modal on a tab. With a cloud plugin the burger row lands on Publish (the plugin's
 * flow); the OSS app has no Publish of its own and lands on Export.
 * @param {string} [tab]
 */
export function openPublishExport(tab) {
	publishExportTab.set(tab || (get(publishSlot) ? 'publish' : 'export'));
	publishExportOpen.set(true);
}

/**
 * cloudApi `mountPublish(fn)`: the plugin's Publish tab body — a `(el) => cleanup` mount fn
 * (the CloudSlot shape). Null = no plugin = the tab explains where publishing lives.
 * @type {import('svelte/store').Writable<any>}
 */
export const publishSlot = writable(null);

/**
 * cloudApi `setPublishedLink(info)`: what the plugin last published from this scene —
 * `{id, title, playUrl, pageUrl}` — so the Export tab's Embed preset can point its iframe at the
 * play link. Null until something is published (the Embed preset then asks for a URL).
 * @type {import('svelte/store').Writable<{id: string, title: string, playUrl: string, pageUrl: string} | null>}
 */
export const publishedLink = writable(null);

/* ---------------------------------------------------------------- 102b: the AI's draft ---- */

// 102b-publish (AI tier "prepare only, the person presses", claude:9 1 Dec): what a connected app typed into the
// Publish form. Text only (title, summary, tags): visibility, licence and a contest entry stay the person's, and
// so do Publish and Unpublish. Page-lived (never stored): the plugin seeds its form from it (cloudApi
// `publishDraft`), keeps any field the person typed in, and clears it after a publish.

/** the form's limits (the cloud plugin's own: title 80, summary 300, 6 tags of 24) */
export const DRAFT_LIMITS = Object.freeze({ title: 80, summary: 300, tags: 6, tag: 24 });

/** 102b-publish-2 (claude:9): bidi embeddings / overrides / isolates (U+202A-202E, U+2066-2069) and zero-width
 *  characters / marks (U+200B-200F, plus U+2060 and U+FEFF) never reach the form: a title that reads one way and
 *  says another. The cloud plugin's publishDraftCore keeps its own copy of this list. */
export const INVISIBLE_RE = /[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;

/** @param {unknown} v @param {number} max one line, no control characters */
const oneLine = (v, max) =>
	String(v ?? '')
		.replace(INVISIBLE_RE, '')
		.replace(/[\u0000-\u001f\u007f]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, max);

/** a tag the way the form slugs one @param {unknown} v */
const tagSlug = (v) =>
	String(v ?? '')
		.replace(INVISIBLE_RE, '')
		.toLowerCase()
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, DRAFT_LIMITS.tag)
		.replace(/-+$/, '');

/**
 * PURE: the fields an app sent, cleaned to what the form takes. Only the fields given come back.
 * @param {any} raw {title?, summary?, tags?}
 * @returns {{title?: string, summary?: string, tags?: string[]}}
 */
export function cleanPublishDraft(raw) {
	const a = raw && typeof raw === 'object' ? raw : {};
	/** @type {{title?: string, summary?: string, tags?: string[]}} */
	const out = {};
	if (a.title !== undefined) out.title = oneLine(a.title, DRAFT_LIMITS.title);
	if (a.summary !== undefined) {
		out.summary = String(a.summary ?? '')
			.replace(INVISIBLE_RE, '')
			.replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ')
			.trim()
			.slice(0, DRAFT_LIMITS.summary);
	}
	if (a.tags !== undefined) {
		const list = Array.isArray(a.tags) ? a.tags : String(a.tags ?? '').split(',');
		out.tags = [...new Set(list.map(tagSlug).filter(Boolean))].slice(0, DRAFT_LIMITS.tags);
	}
	return out;
}

/**
 * The draft: `{title?, summary?, tags?, by, at}` or null. `by` is the app's fixed name the form shows
 * ("Filled in by Claude"); `at` changes on every fill so the plugin re-seeds.
 * @type {import('svelte/store').Writable<{title?: string, summary?: string, tags?: string[], by: string, at: number} | null>}
 */
export const publishDraft = writable(null);

/** 102b-publish-2 (claude:9): NO ACCIDENTAL PRESS. After an app opens or fills the Publish form, presses on the
 *  Publish tab's buttons wait this long (a press already on its way must not land on Publish) */
export const PUBLISH_PRESS_HOLD_MS = 1500;

/** until when (epoch ms) the Publish tab's buttons take no press; 0 = none. Set by show {action: 'publish'} */
export const publishPressHold = writable(0);

/**
 * PURE: what PublishExportModal's guard around the plugin's Publish tab does with one event.
 * 'block' = swallow it (preventDefault + stopPropagation); 'refocus' = move the focus off the button; '' = let it be.
 * While held, no button there takes a press or the focus; while an app's draft is in the form, Enter in a one-line
 * field never submits (a textarea's Enter is a new line).
 * Button rules run in the capture phase (before the button's own handler); the Enter rule only in the bubble phase,
 * after the field's own handler (the tag field's Enter adds a tag).
 * @param {{type: string, key?: string, tag: string, inputType?: string, isButton: boolean, bubble?: boolean}} ev
 * @param {{held: boolean, appDraft: boolean}} st
 * @returns {'block' | 'refocus' | ''}
 */
export function publishGuard(ev, st) {
	if (st.held && ev.isButton && !ev.bubble) {
		if (ev.type === 'click' || ev.type === 'pointerdown' || ev.type === 'mousedown') return 'block';
		if (ev.type === 'keydown' && (ev.key === 'Enter' || ev.key === ' ')) return 'block';
		if (ev.type === 'focusin') return 'refocus';
	}
	if (ev.bubble && (st.held || st.appDraft) && ev.type === 'keydown' && ev.key === 'Enter' && ev.tag === 'INPUT' && !/^(button|submit|checkbox|radio)$/i.test(ev.inputType ?? '')) return 'block';
	return '';
}

/* ---------------------------------------------------------------- the defaults ---- */

const PREFS_KEY = 'export:prefs';

/** @typedef {{preset: string, startFullscreen: boolean, showFps: boolean, quality: string,
 *   vrButton: boolean, useCdnForPacks: boolean, thumbnail: boolean, viewportW: number,
 *   viewportH: number, embedUrl: string, mobile: boolean}} ExportPrefs
 * 63: `mobile` — the game is made for phones too (itch.io's "Mobile friendly"; the checks then ask
 * for touch controls) */

/** @type {ExportPrefs} */
export const DEFAULT_EXPORT_PREFS = Object.freeze({
	preset: 'itch',
	startFullscreen: false,
	showFps: false,
	quality: 'auto',
	vrButton: true,
	useCdnForPacks: false,
	thumbnail: true,
	viewportW: 960,
	viewportH: 600,
	embedUrl: '',
	mobile: false
});

const QUALITIES = ['auto', 'low', 'medium', 'high'];
const PRESETS = ['itch', 'crazygames', 'static', 'embed'];

/** Typed, clamped prefs from whatever was stored (unknown keys dropped). PURE. @param {any} raw @returns {ExportPrefs} */
export function coerceExportPrefs(raw) {
	const r = raw && typeof raw === 'object' ? raw : {};
	const d = DEFAULT_EXPORT_PREFS;
	/** @param {any} v @param {number} lo @param {number} hi @param {number} def */
	const int = (v, lo, hi, def) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : def);
	/** @param {any} v @param {boolean} def */
	const bool = (v, def) => (typeof v === 'boolean' ? v : def);
	return {
		preset: PRESETS.includes(r.preset) ? r.preset : d.preset,
		startFullscreen: bool(r.startFullscreen, d.startFullscreen),
		showFps: bool(r.showFps, d.showFps),
		quality: QUALITIES.includes(r.quality) ? r.quality : d.quality,
		vrButton: bool(r.vrButton, d.vrButton),
		useCdnForPacks: bool(r.useCdnForPacks, d.useCdnForPacks),
		thumbnail: bool(r.thumbnail, d.thumbnail),
		viewportW: int(r.viewportW, 200, 4096, d.viewportW),
		viewportH: int(r.viewportH, 200, 4096, d.viewportH),
		embedUrl: typeof r.embedUrl === 'string' ? r.embedUrl.slice(0, 500) : d.embedUrl,
		mobile: bool(r.mobile, d.mobile)
	};
}

function readPrefs() {
	try {
		return coerceExportPrefs(JSON.parse(safeStorage.getItem(PREFS_KEY) || 'null'));
	} catch {
		return coerceExportPrefs(null);
	}
}

/** the export defaults, persisted per device @type {import('svelte/store').Writable<ExportPrefs>} */
export const exportPrefs = writable(readPrefs());

/** @param {Partial<ExportPrefs>} patch */
export function setExportPrefs(patch) {
	const next = coerceExportPrefs({ ...get(exportPrefs), ...patch });
	exportPrefs.set(next);
	safeStorage.setItem(PREFS_KEY, JSON.stringify(next));
}
