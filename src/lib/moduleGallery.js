import { writable } from 'svelte/store';
import { contentBase, fetchIndex, onContentStale } from './contentBase';
import { officialEntry, officialInstallUrl } from './moduleIntegrity.js';

// 17-A3: the module gallery — a Browse tab in ModulesManager listing the
// community modules repo (github.com/theprototype-app/modules) off its
// index.json. PACKS_BASE precedent: off-bundle jsDelivr CDN, fetched on tab
// open, quiet empty state on failure (never a blocking error). Installing
// goes through the existing installUrl with the entry's source folder, so the
// record keeps a real URL — Update and the A2 dev reload work unchanged.

/** Off-bundle base for the community modules repo. 1.27 (21-C risk 6): pinned to the
 * moving tag `format-2` — the scenes/packs rule — instead of `@main`, so a modules merge
 * no longer reaches production before its release: every modules release retags it
 * (`git tag -f format-2 && git push -f origin format-2`, then purge — RELEASING.md). Not
 * semver-looking on purpose (jsDelivr resolves a version ONCE). Module CODE is still
 * versioned by each manifest, and installs snapshot the fetched bytes. */
export const MODULES_BASE = contentBase(import.meta.env.VITE_MODULES_BASE, 'https://cdn.jsdelivr.net/gh/theprototype-app/modules@format-2');

/** normalized gallery entries @type {import('svelte/store').Writable<any[]>} */
export const galleryModules = writable([]);
/** 'idle' | 'loading' | 'ready' | 'error' — error renders as a quiet empty
 * state @type {import('svelte/store').Writable<string>} */
export const galleryState = writable('idle');

/** The categories the Browse filter offers. A row may carry another one — it is kept
 * and simply groups under itself. Declared ABOVE its use: a module-level const read
 * during eval is the TDZ family this codebase has been bitten by. */
export const MODULE_CATEGORIES = ['game', 'tool', 'example'];

/** C5.1: what a gallery row may declare. `category`/`tags`/`template` were DROPPED
 * here, so a module could not say it is a game or which scene goes with it.
 *
 * These are GALLERY metadata, deliberately not manifest.json fields: the two schemas
 * are already separate, and pack.cjs validates the manifest a player installs while
 * this describes how the module is presented in Browse.
 * @param {any} entry */
function normalizeEntry(entry) {
	if (!entry?.id || !entry?.name) return null;
	const category = String(entry.category ?? '');
	// the version a row offers is the one this build installs (its own table), not the list's:
	// the list moves with the modules repo, the install does not
	const official = officialEntry(String(entry.id));
	return {
		id: String(entry.id),
		name: String(entry.name),
		version: official ? official.version : String(entry.version ?? ''),
		description: String(entry.description ?? ''),
		author: String(entry.author ?? ''),
		source: entry.source ? String(entry.source) : '',
		zip: entry.zip ? String(entry.zip) : '',
		// 'tool' is the default, so every existing row keeps working unchanged; an
		// UNKNOWN category is preserved verbatim rather than coerced (the
		// normalizeAnnotation rule — a newer repo's value must survive our reader)
		category: MODULE_CATEGORIES.includes(category) ? category : category || 'tool',
		tags: Array.isArray(entry.tags) ? entry.tags.filter(Boolean).map(String) : [],
		// the scenes-repo path of the game scene that goes with this module, so the
		// Browse card can point at it (e.g. 'games/dungeon-realms')
		template: entry.template ? String(entry.template) : ''
	};
}



let loaded = false;
// 1.19.1: an app update drops the memo, so Browse re-fetches in a tab that outlived a deploy
onContentStale(() => {
	loaded = false;
});
/** Fetch + normalize the gallery index (once per session; force re-fetches).
 * @param {boolean=} force */
export async function loadModuleGallery(force = false) {
	if (loaded && !force) return;
	galleryState.set('loading');
	try {
		const response = await fetchIndex(`${MODULES_BASE}/index.json`);
		if (!response.ok) throw new Error('index.json ' + response.status);
		const list = await response.json();
		galleryModules.set((Array.isArray(list) ? list : []).map(normalizeEntry).filter(Boolean));
		galleryState.set('ready');
		loaded = true;
	} catch (error) {
		console.log('module gallery unavailable', error);
		galleryModules.set([]);
		galleryState.set('error');
	}
}

/** The URL installUrl pulls an entry from: the official copy this build lists for the id
 * (moduleIntegrity.js). A row the build does not list has no install: its address is still
 * inside the official repo, so installUrl refuses it with words instead of running it.
 * @param {any} entry */
export function galleryInstallUrl(entry) {
	return officialInstallUrl(entry?.id) || (entry?.id ? `${MODULES_BASE}/unlisted/${encodeURIComponent(String(entry.id))}` : '');
}

/** true when `a` is a newer dotted version than `b` @param {string} a @param {string} b */
export function versionNewer(a, b) {
	const pa = String(a ?? '').split('.').map((n) => parseInt(n, 10) || 0);
	const pb = String(b ?? '').split('.').map((n) => parseInt(n, 10) || 0);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
	}
	return false;
}
