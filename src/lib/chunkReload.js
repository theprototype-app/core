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
import { showInfoToast, dismissToastById, pushNotification } from '../stores/appStore.js';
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

/** say so ONCE per page; a clean scene reloads once by itself, otherwise the person decides when to reload */
export function noteStaleCode() {
	if (noticed || quiet) return;
	// no network: a missing file says nothing about a new version, and a reload now would lose the page
	if (globalThis.navigator?.onLine === false) return;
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
	// an import vite did not wrap, or a caller that let it go unhandled
	window.addEventListener('unhandledrejection', (event) => {
		if (isChunkLoadError(/** @type {any} */ (event).reason)) noteStaleCode();
	});
}
