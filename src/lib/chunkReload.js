// 54i (fix-batch-3 aa) — A LAZY CHUNK THAT WILL NOT LOAD.
//
// A tab left open across a redeploy asks for hashed chunks the new deployment no longer serves
// (Cloudflare Pages answers only the ACTIVE deployment's files: an old chunk name is a 404), and a
// phone on a bad network can drop one fetch. Before, the import just rejected: a button did
// nothing, a panel never opened, and nothing said why ("Failed to fetch dynamically imported
// module …/chunks/cm70kyiT.js" ×3 from an Android tab pressing Connect Claude).
//
// Now: vite's preload helper hands a failed lazy import to `retryImport` ONCE (the splice is
// scripts/import-retry.cjs); if the second try fails too — or any chunk failure reaches
// `vite:preloadError` / an unhandled rejection — ONE sticky "A new version is ready – Reload"
// toast. Never an automatic reload, so there is no reload loop; error reports file every chunk
// failure under one signature (errorReportCore CHUNK_LOAD_RE).
import { showInfoToast, showToastById, dismissToastById, pushNotification } from '../stores/appStore.js';
import { CHUNK_LOAD_RE } from './errorReportCore.js';

/** how long to wait before the one retry (a dropped fetch on a phone usually recovers this fast) */
export const RETRY_MS = 400;

/** the suites' view */
/** @type {{retries:number,recovered:number,failed:number,notices:number,autoReloads?:number,autoSkip?:string}} */
export const chunkReloadDebug = { retries: 0, recovered: 0, failed: 0, notices: 0 };

/** a browser's "this code chunk could not be fetched", in any engine's words @param {any} err */
export function isChunkLoadError(err) {
	const message = typeof err === 'string' ? err : String(err?.message ?? '');
	return CHUNK_LOAD_RE.test(message);
}

/**
 * Retry a failed lazy import once. Anything that is not a chunk failure (a module that threw
 * while evaluating) is passed straight on.
 * @template T @param {() => Promise<T>} load @param {any} err @returns {Promise<T>}
 */
export async function retryImport(load, err) {
	if (!isChunkLoadError(err)) throw err;
	chunkReloadDebug.retries++;
	await new Promise((r) => setTimeout(r, RETRY_MS));
	try {
		const mod = await load();
		chunkReloadDebug.recovered++;
		return mod;
	} catch (again) {
		chunkReloadDebug.failed++;
		if (isChunkLoadError(again)) noteStaleCode();
		throw again;
	}
}

let noticed = false;

/** 80a-fix4-ui aa: the update check's "New version X available" card carries this id. One deploy is ONE reload
 * prompt: the stale-code notice takes that card's place (it is sticky and says why something did not open), and an
 * update check that lands after the notice shows nothing more (`reloadPromptShown`). */
export const UPDATE_TOAST_ID = 'update-available';

/** 110: the stale-code notice's own card id (a STICKY card: it stays until the person presses Reload or ✕) */
export const STALE_TOAST_ID = 'stale-code';

/** has this page already asked for a reload (the stale-code notice)? */
export function reloadPromptShown() {
	return noticed;
}

/** 102-boot-diet-3: how many background prefetches are in flight (their chunk failures stay silent) */
let quiet = 0;

/**
 * Run a BACKGROUND load whose chunk failure must say nothing (the idle prefetch of the dock editors): the person did
 * not ask for it, and the real open retries and speaks if the chunk is still missing.
 * @template T @param {() => Promise<T>} load @returns {Promise<T>}
 */
export function quietly(load) {
	quiet++;
	return load().finally(() => quiet--);
}

/** 1.99.1 (T99-5): sessionStorage key: the automatic reload happens at most once per tab session (no reload loop) */
export const AUTO_RELOAD_KEY = 'tp-stale-auto-reload';

/** @type {(() => boolean) | null} */
let dirtyProbe = null;

/** App.svelte hands in "is a change waiting to be saved?" (autosave's isDirty); without it nothing reloads by itself */
export function setReloadGuard(/** @type {() => boolean} */ isDirty) {
	dirtyProbe = isDirty;
}

/** the suites' view of why no automatic reload happened */
function skip(/** @type {string} */ why) {
	chunkReloadDebug.autoSkip = why;
	return false;
}

/** reload by itself ONCE per session, only when nothing is unsaved; true = the reload was started @param {() => void} [reload] */
export function tryAutoReload(reload = () => location.reload()) {
	try {
		if (!dirtyProbe || dirtyProbe()) return skip(dirtyProbe ? 'dirty' : 'no-guard');
		const store = globalThis.sessionStorage;
		if (!store || store.getItem(AUTO_RELOAD_KEY)) return skip('already');
		store.setItem(AUTO_RELOAD_KEY, '1');
	} catch {
		return skip('storage'); // storage blocked: no guard against a loop, so keep the toast
	}
	chunkReloadDebug.autoReloads = (chunkReloadDebug.autoReloads || 0) + 1;
	reload();
	return true;
}

/** A load a person waits for failed: say so even while a silent load is in flight (`quiet` counts for the whole page, so
 * a background download of the same moment swallowed this notice for good). @param {any} err */
export function noteLostPart(err) {
	if (isChunkLoadError(err)) noteStaleCode(true);
}

/** say so ONCE per page; a clean scene reloads once by itself, otherwise the person decides when to reload
 * @param {boolean} [asked] a person waits for this file (noteLostPart) */
export function noteStaleCode(asked = false) {
	if (noticed || (quiet && !asked)) return;
	// no network: a missing file says nothing about a new version, and a reload now would lose the page
	if (offline()) return noteOffline();
	if (comingBack) return;
	if (tryAutoReload()) {
		noticed = true;
		return;
	}
	noticed = true;
	chunkReloadDebug.notices++;
	dismissToastById(UPDATE_TOAST_ID);
	// 110: a sticky card, not a 15 s action toast: on the deployed (cloud) build the notice timed out before the person
	// got to it (gone 4 of 5 runs), or left under the Reload press so the press did nothing. Sticky cards also sit
	// outside the transient stack's 3-card cap, so later toasts cannot push it out of sight.
	const text = 'A new version is ready – Reload to keep working.';
	// play-reload-card: Play hides every toast, so the card is mirrored into PlayNotices too (sticky, one per session)
	showInfoToast(STALE_TOAST_ID, text, [{ label: 'Reload', action: () => location.reload() }], undefined, false, { play: 'refresh-cw' });
	pushNotification(text, 'info');
}

let installed = false;

// offline-parts (2.11.0): A PART FIRST OPENED WHILE THE NETWORK IS OFF. Its file cannot come now, which is no fault and no
// new version: one short note, and the part loads by itself when the network is back. Only for parts a person SEES
// (loadPart: Lazy.svelte and the few hand-made loaders). Any other import() still fails at once, so a caller with its own
// way out (a save, an export without one extra) never waits for a network; a failure nobody catches is said, not thrown.
export const OFFLINE_TOAST_ID = 'offline-part';
export const OFFLINE_OPENS_LATER = 'You are offline. This opens by itself when the network is back.';
export const OFFLINE_TRY_AGAIN = 'You are offline, so this could not load. Try again when the network is back.';
/** a network that just came back may not carry yet: the pauses before the next tries */
const BACK_MS = [1000, 3000, 6000];

const offline = () => globalThis.navigator?.onLine === false;
/** has this time offline been said already? (a background job that asks every minute must not nag) */
let said = false;
/** parts asking again after a time offline: their misses are not a new version yet */
let comingBack = 0;

/** @param {string} text */
function sayOffline(text) {
	said = true;
	showToastById(OFFLINE_TOAST_ID, text, undefined, { play: 'wifi-off' });
}

/** the general note, a moment later: a part that waits says its own words instead */
function noteOffline() {
	setTimeout(() => {
		if (!said && offline()) sayOffline(OFFLINE_TRY_AGAIN);
	}, 50);
}

/**
 * Load a part of the app that shows on screen. While offline a lost file is waited for: resolves once the network is back.
 * Online, or when the part itself throws, the failure is the caller's as before.
 * @template T @param {() => Promise<T>} load
 * @param {{silent?: boolean, onwait?: () => void}} [opts] `silent`: nobody asked for it, no note; `onwait`: it waits now
 * @returns {Promise<T>}
 */
export async function loadPart(load, { silent = false, onwait } = {}) {
	const ask = () => (silent ? quietly(load) : load());
	try {
		return await ask();
	} catch (err) {
		if (!isChunkLoadError(err) || !offline()) {
			if (!silent) noteLostPart(err);
			throw err;
		}
	}
	onwait?.();
	if (!silent) sayOffline(OFFLINE_OPENS_LATER);
	comingBack++;
	let gone = false;
	try {
		for (let tries = 0; ; ) {
			if (offline()) {
				await new Promise((r) => window.addEventListener('online', r, { once: true }));
				tries = 0;
			}
			try {
				const part = await ask();
				if (!silent) dismissToastById(OFFLINE_TOAST_ID);
				return part;
			} catch (err) {
				if (!isChunkLoadError(err)) throw err;
				if (offline()) continue;
				if (tries >= BACK_MS.length) {
					gone = !silent;
					throw err;
				}
				await new Promise((r) => setTimeout(r, BACK_MS[tries++]));
			}
		}
	} finally {
		comingBack--;
		if (gone) noteStaleCode(true);
	}
}

/** Install the retry seam + the two listeners. Idempotent; App.svelte calls it first thing. */
export function installChunkReload() {
	if (installed || typeof window === 'undefined') return;
	installed = true;
	/** @type {any} */ (globalThis).__tpImportRetry = retryImport;
	// stale-tab-500: the app is up, so static/boot-prefs.js stops covering the page for a failed chunk. A card it
	// already showed was for a chunk the boot could do without (a primed lazy load): this notice takes its place.
	/** @type {any} */ (globalThis).__tpAppUp = true;
	const bootCard = globalThis.document?.getElementById('stale-boot');
	if (bootCard) {
		bootCard.remove();
		noteStaleCode();
	}
	// after the retry failed (or a CSS preload failed): vite still throws to the caller
	window.addEventListener('vite:preloadError', () => noteStaleCode());
	window.addEventListener('online', () => (said = false));
	// an import vite did not wrap, or a caller that let it go unhandled
	window.addEventListener('unhandledrejection', (event) => {
		if (!isChunkLoadError(/** @type {any} */ (event).reason)) return;
		if (offline()) event.preventDefault(); // no page error (errorReports skips it too)
		noteStaleCode();
	});
}
