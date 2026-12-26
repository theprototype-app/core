import { writable, get } from 'svelte/store';
import { unzipSync, strFromU8 } from 'fflate';
import { storedList } from './storedList.js';
import { showToast, apiToast } from '../stores/appStore';
import { showConfirm } from './confirmDialog';
import { offerUndo } from './undoToast'; // 37 R25 (a leaf)
import { APP_VERSION } from './version.js';
import { fetchIndex } from './contentBase';
import {
	initModules,
	isModuleLoaded,
	loadedModulesChanged,
	disabledModules,
	registerModuleAssets,
	deactivateModule
} from './moduleSDK';
import { createModuleScope, modulePrologue, attachModuleScope, releasePrologue } from './sdk/moduleScope.js';
import { isCoreModuleId, officialEntry, officialInstallUrl, officialStatus, isOfficialSource, safeModulePath, mismatchText, unlistedText } from './moduleIntegrity.js';
import { setEngineOfficialCheck } from './behaviours/engines.js'; // 116: official engine pieces

/** an official module's download is bounded before anything is checked or kept */
const OFFICIAL_MAX_FILES = 256;
const OFFICIAL_MAX_BYTES = 128 * 1024 * 1024;
/** @typedef {import('./sdk/moduleScope.js').ModuleScope} ModuleScope */

// User-installed modules: a zip upload or a URL pointing at a folder with
// manifest.json + a SELF-CONTAINED entry module (no import statements — the
// api object carries everything, incl. api.THREE; see docs/sdk/package.md).
// Files persist in IndexedDB; enabled modules activate on boot.
// SECURITY: modules run code in your session — the UI warns on install.
// An OFFICIAL module (moduleIntegrity.js) runs only when its bytes are the copy this build was
// released with: checked before an install is stored and again whenever a stored copy starts.

/** ids of the running modules whose content passed the official check (the digest, never the id)
 * @type {import('svelte/store').Writable<string[]>} */
export const officialModuleIds = writable([]);

// 116: an official module's engine piece (a game's ball, putter, board) is reachable from scene code that came from
// elsewhere only while the module's RUNNING copy passed the check (sandbox/behaviours.js pieceKey)
setEngineOfficialCheck((id) => get(officialModuleIds).includes(id));
// the list follows what RUNS: a module that was switched off or unloaded is not in it
loadedModulesChanged.subscribe(() => officialModuleIds.update((ids) => (ids.every(isModuleLoaded) ? ids : ids.filter(isModuleLoaded))));

/** @param {string} id @param {boolean} on */
function markOfficial(id, on) {
	officialModuleIds.update((ids) => (on ? [...new Set([...ids, id])] : ids.filter((x) => x !== id)));
}

/**
 * May this record run? Returns '' for yes, else the words for the person.
 *   - an id of a built-in module is never an installed module's;
 *   - a record that came through the official path (`official`, or a source in the official
 *     repo) must BE the official module: unlisted or changed content is refused, never asked about;
 *   - any other record with an official id is the person's own copy: it runs, as not official.
 * @param {any} record @param {{official?: boolean}} [opts]
 * @returns {Promise<{refuse: string, official: boolean}>}
 */
async function moduleGate(record, opts = {}) {
	const name = String(record?.name || record?.id);
	if (isCoreModuleId(record?.id)) return { refuse: '"' + record.id + '" is the id of a built-in module. An installed module cannot use it.', official: false };
	const status = await officialStatus(record);
	const mustBeOfficial = !!opts.official || record?.official === true || isOfficialSource(String(record?.source ?? ''));
	if (mustBeOfficial && status === 'unlisted') return { refuse: unlistedText(name), official: false };
	if (mustBeOfficial && status === 'mismatch') return { refuse: mismatchText(name), official: false };
	return { refuse: '', official: status === 'official' };
}

const KEY = 'user-modules-v1';

/** @type {import('svelte/store').Writable<any[]>} [{id, name, version, description, entry, files, source, installedAt}] */
export const userModules = writable([]);

// Install feedback lives INLINE under the install field, not in a toast: an
// install can fail for a dozen boring reasons (404, no CORS, no manifest at the
// root, wrong format) and the user needs to READ the reason while fixing the
// URL. A toast is gone in 5s and stacks badly with retries.
/** @type {import('svelte/store').Writable<{kind: 'idle'|'busy'|'ok'|'error', text: string, detail?: string}>} */
export const installStatus = writable({ kind: 'idle', text: '' });

/** @param {'idle'|'busy'|'ok'|'error'} kind @param {string} text @param {string=} detail */
function setStatus(kind, text, detail) {
	installStatus.set({ kind, text, detail });
}
export function clearInstallStatus() {
	setStatus('idle', '');
}

/** id of the most recently installed/updated module — the manager scrolls to it
 * and flashes its card the next time the User tab is shown, and clears this.
 * @type {import('svelte/store').Writable<string | null>} */
export const lastInstalled = writable(null);

/** @param {number} bytes */
function humanSize(bytes) {
	if (bytes < 1024) return bytes + ' B';
	if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' kB';
	return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

/** "3 files, 12.4 kB" @param {Record<string, any>} files */
function describeFiles(files) {
	const list = Object.values(files ?? {});
	const total = list.reduce((sum, bytes) => sum + (bytes?.byteLength ?? bytes?.length ?? 0), 0);
	return list.length + (list.length === 1 ? ' file, ' : ' files, ') + humanSize(total);
}

/** Turn a fetch failure into something the user can act on. @param {string} url @param {any} error */
function networkHint(url, error) {
	const message = error instanceof Error ? error.message : String(error);
	if (/Failed to fetch|NetworkError|CORS/i.test(message))
		return message + '. The host must allow cross-origin requests (CORS). Check the URL opens in a browser tab.';
	return message + ', tried ' + url;
}

// every tab writes this list, so a write is a merge: what another tab installed or removed stands
const library = storedList({ key: KEY, store: userModules, channel: 'tp-user-modules' });

async function persist() {
	try {
		await library.save();
	} catch (error) {
		console.log('user modules persist failed', error);
	}
}

/** github.com browse links → raw.githubusercontent.com base @param {string} url */
export function normalizeRepoUrl(url) {
	const trimmed = url.trim().replace(/\/+$/, '').replace(/\/manifest\.json$/, '');
	const github = trimmed.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/tree\/([^/]+)\/(.+)$/);
	if (github) {
		return `https://raw.githubusercontent.com/${github[1]}/${github[2]}/${github[3]}/${github[4]}`;
	}
	return trimmed;
}

/** V5: the .tpmodule manifest format this build understands (absent = 0). */
export const MODULE_FORMAT = 1;

/** @param {any} manifest */
function validateManifest(manifest) {
	if (!manifest?.id || !manifest?.name || !manifest?.version)
		throw new Error('manifest.json needs id, name and version');
	return {
		id: String(manifest.id),
		name: String(manifest.name),
		version: String(manifest.version),
		format: Number(manifest.format) || 0,
		description: manifest.description ? String(manifest.description) : '',
		entry: manifest.entry ? String(manifest.entry) : 'module.js'
	};
}

/** V5: install-time gate — a NEWER manifest format asks before installing;
 * older/absent installs silently. @param {any} manifest */
async function confirmModuleFormat(manifest) {
	if (!(manifest.format > MODULE_FORMAT)) return true;
	return showConfirm({
		title: 'Newer module format',
		message:
			'"' + manifest.name + '" uses module format ' + manifest.format + '; this app supports format ' +
			MODULE_FORMAT + '. It may not work correctly.',
		confirmLabel: 'Install anyway'
	});
}

/** Evaluate entry source from a fresh blob URL. @param {any} source @param {ModuleScope | null} scope */
async function importBlob(source, scope) {
	const blobUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
	// the URL is what stack frames of this module's code carry — its window/document
	// listeners are attributed by it, so the scope learns it before any code runs
	scope?.setUrl(blobUrl);
	try {
		return await import(/* @vite-ignore */ blobUrl);
	} finally {
		URL.revokeObjectURL(blobUrl);
	}
}

/** Import a record's entry file as a module object and validate its shape.
 * A fresh blob URL per call, so re-imports always evaluate fresh code (A2).
 * 34 R6: evaluated inside a lifecycle SCOPE (sdk/moduleScope.js) — its bare timer names are
 * the module's tracked ones and its window/document listeners are recorded — so unloading
 * the module stops them. The scope is adopted when initModules registers the module, and
 * disposed here if the import is discarded.
 * @param {Record<string, any>} files @param {string} entry @param {string} [id] */
async function importModuleObject(files, entry, id) {
	const entryBytes = files[entry];
	if (!entryBytes) throw new Error('entry file "' + entry + '" missing');
	const scope = id ? createModuleScope(id) : null;
	try {
		let imported = null;
		if (scope) {
			// the prologue goes ON line 1 (no newline), so every line number is unchanged
			const source = modulePrologue(scope.nonce) + strFromU8(entryBytes);
			try {
				imported = await importBlob(source, scope);
			} catch (error) {
				// a module that declares `setTimeout` (or a sibling) itself cannot take the
				// prologue: run it as written, its timers untracked
				if (!(error instanceof SyntaxError)) throw error;
				console.log('module ' + id + ': evaluated without the timer prologue', String(error));
			}
		}
		if (!imported) imported = await importBlob(entryBytes, scope);
		const mod = imported.default;
		if (!mod?.id || typeof mod.register !== 'function')
			throw new Error('entry must default-export { id, name, version, register }');
		// 116: the id is read ONCE and pinned as plain data: a getter could answer the record's id to the callers'
		// check and another (a built-in module's) when the module registers and lends engine pieces under it
		const firstId = mod.id;
		Object.defineProperty(mod, 'id', { value: firstId, writable: false, configurable: false, enumerable: true });
		if (scope) attachModuleScope(mod, scope);
		return mod;
	} catch (error) {
		scope?.dispose();
		throw error;
	} finally {
		if (scope) releasePrologue(scope);
	}
}

/** Expose a record's packaged files as blob urls for api.assetUrl('assets/...')
 * @param {any} record */
function registerRecordAssets(record) {
	/** @type {Record<string, string>} */
	const assets = {};
	Object.entries(record.files).forEach(([path, bytes]) => {
		if (path === record.entry || path === 'manifest.json') return;
		assets[path] = URL.createObjectURL(new Blob([bytes]));
	});
	registerModuleAssets(record.id, assets);
}

/** starts in flight, by id @type {Map<string, Promise<boolean>>} */
const starting = new Map();

/** Register one stored record with the SDK. One start per id at a time: a second record of the
 * same id waits, finds the id running and is not started (so it is never marked official on the
 * strength of the first one's check).
 * @param {any} record @param {{pageOnly?: boolean}} [opts] pageOnly: a failed start is not remembered
 * @returns {Promise<boolean>} */
export function activateUserModule(record, opts = {}) {
	const id = String(record?.id);
	const run = (starting.get(id) ?? Promise.resolve(false)).catch(() => false).then(() => startUserModule(record, opts));
	starting.set(id, run);
	const clear = () => {
		if (starting.get(id) === run) starting.delete(id);
	};
	run.then(clear, clear);
	return run;
}

/** @param {any} record @param {{pageOnly?: boolean}} opts */
async function startUserModule(record, opts) {
	if (isModuleLoaded(record.id)) return true;
	// checked at EVERY start, not only at install: an official copy whose stored bytes were changed
	// is not started. (A record rewritten into "the person's own copy" runs as one: not official.)
	const gate = await moduleGate(record).catch(() => ({ refuse: mismatchText(String(record?.name || record?.id)), official: false }));
	if (gate.refuse) {
		console.log('user module ' + record?.id + ' refused: ' + gate.refuse);
		showToast(gate.refuse, undefined, { play: 'triangle-alert' });
		return false;
	}
	if (isModuleLoaded(record.id)) return true; // a second start finished while this one was checking
	try {
		const mod = await importModuleObject(record.files, record.entry, record.id);
		if (mod.id !== record.id) throw new Error('manifest id and module id differ');
		registerRecordAssets(record);
		initModules([mod]);
		markOfficial(record.id, gate.official && isModuleLoaded(record.id));
		return isModuleLoaded(record.id);
	} catch (error) {
		console.log('user module ' + record.id + ' failed', error);
		// mac-play-notices-2: the words after the colon are the module's (what it threw): in Play it is the module's notice
		apiToast({ kind: 'module', name: String(record.name ?? record.id) })('Module "' + record.name + '" failed to load: ' + error.message, undefined, { play: true });
		// (a page-only start leaves nothing behind on this device, a switched-off entry included)
		if (!opts.pageOnly) disabledModules.update((list) => [...new Set([...list, record.id])]);
		return false;
	}
}

/** Store a record (unless `pageOnly`: run for this page, nothing kept) and start it. The caller
 * has passed it through `moduleGate`.
 * @param {any} record @param {{pageOnly?: boolean}} [opts] */
async function storeAndActivate(record, opts = {}) {
	if (!opts.pageOnly) {
		userModules.update((list) => [...list.filter((m) => m.id !== record.id), record]);
		lastInstalled.set(record.id); // the manager points at it from the User tab
		await persist();
		// installing implies wanting it on
		disabledModules.update((list) => list.filter((id) => id !== record.id));
	}
	if (isModuleLoaded(record.id)) {
		// A2: live-swap — evaluate the new entry FIRST, only then tear down
		try {
			const mod = await importModuleObject(record.files, record.entry, record.id);
			if (mod.id !== record.id) throw new Error('manifest id and module id differ');
			deactivateModule(record.id);
			registerRecordAssets(record);
			initModules([mod]);
			markOfficial(record.id, record.official === true && isModuleLoaded(record.id));
			showToast('"' + record.name + '" updated');
			return isModuleLoaded(record.id);
		} catch (error) {
			console.log('module live update failed', error);
			const message = error instanceof Error ? error.message : String(error);
			showToast(
				'"' + record.name + '" stored, but the new code failed to run (' + message +
				'). The previous version keeps running until a reload'
			);
			return true;
		}
	}
	return activateUserModule(record, { pageOnly: !!opts.pageOnly });
}

/**
 * 36-export: run a module an EXPORTED game carries (`assets/modules/<id>.zip`, written by the
 * exporter from this device's installed record) — activated for this page only: no store, no
 * persist, no install UI. An exported game is a player's page on somebody else's site, and its
 * origin (an itch.io CDN host) is shared with every other game served there.
 * @param {ArrayBuffer | Uint8Array} bytes @returns {Promise<boolean>} true when it registered
 */
export async function activateModuleZip(bytes) {
	const entries = unzipSync(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
	const manifestBytes = entries['manifest.json'];
	if (!manifestBytes) throw new Error('no manifest.json in the bundled module');
	const manifest = validateManifest(JSON.parse(strFromU8(manifestBytes)));
	/** @type {Record<string, Uint8Array>} */
	const files = {};
	Object.entries(entries).forEach(([path, data]) => {
		if (!path.endsWith('/')) files[path] = data;
	});
	return activateUserModule({ ...manifest, files, source: 'export', installedAt: Date.now(), appVersion: APP_VERSION });
}

/** Install from a .zip file @param {File} file */
export async function installZip(file) {
	try {
		setStatus('busy', 'Reading ' + file.name + '…');
		const entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
		const manifestBytes = entries['manifest.json'];
		if (!manifestBytes)
			throw new Error(
				'no manifest.json at the zip root. Zip the CONTENTS of the module folder, not the folder itself'
			);
		const manifest = validateManifest(JSON.parse(strFromU8(manifestBytes)));
		if (!(await confirmModuleFormat(manifest))) {
			clearInstallStatus();
			return false;
		}
		/** @type {Record<string, Uint8Array>} */
		const files = {};
		Object.entries(entries).forEach(([path, bytes]) => {
			if (!path.endsWith('/')) files[path] = bytes;
		});
		const previous = get(userModules).find((m) => m.id === manifest.id);
		/** @type {any} */
		const record = { ...manifest, files, source: 'zip', installedAt: Date.now(), appVersion: APP_VERSION };
		const gate = await moduleGate(record);
		if (gate.refuse) throw new Error(gate.refuse);
		record.official = gate.official;
		const ok = await storeAndActivate(record);
		if (ok)
			setStatus(
				'ok',
				(previous ? 'Updated ' : 'Installed ') + manifest.name + ' v' + manifest.version +
					(previous && previous.version !== manifest.version ? ' (was v' + previous.version + ')' : ''),
				describeFiles(files) + ' · from ' + file.name
			);
		else setStatus('error', 'Install failed', 'The module was stored but did not register. See the console.');
		return ok;
	} catch (error) {
		console.log('zip install failed', error);
		const message = error instanceof Error ? error.message : String(error);
		setStatus('error', 'Could not install ' + file.name, message);
		return false;
	}
}

/** the files a manifest lists (entry aside) @param {any} raw @returns {any[]} */
const list0 = (raw) => (Array.isArray(raw?.files) ? raw.files : []);

/** Install from a URL serving manifest.json (+ listed files)
 * @param {string} url
 * @param {{onStatus?: (kind: 'idle'|'busy'|'ok'|'error', text: string, detail?: string) => void, official?: boolean, id?: string, pageOnly?: boolean}} [opts]
 *   `onStatus`: where progress and the outcome go (default: the shared `installStatus` line);
 *   `official` (+ `id`): an official install, refused unless the bytes are this build's copy of
 *   that id (a URL inside the official repo is treated the same without the flag);
 *   `pageOnly`: run it for this page only, nothing stored
 *
 * 1.19.1: the manifest AND its files are revalidated (`no-cache`). A Browse install reads
 * `modules@format-2/<id>/` (`@main` before 1.27), a moving ref jsDelivr lets the browser keep for 7 days, and the
 * files change IN PLACE between versions — a cached manifest installed last week's
 * version, a cached entry under a fresh manifest a mix of two. */
export async function installUrl(url, opts = {}) {
	// 41b H9: a Browse install reports to ITS card (moduleInstallJobs), never the one shared
	// status line — several installs run at once and each must say how it ended
	const report = opts.onStatus ?? setStatus;
	const base = normalizeRepoUrl(url);
	const official = !!opts.official || isOfficialSource(base);
	// an official install of an id this build does not list: refused before anything is fetched
	if (opts.official && opts.id && !officialEntry(opts.id)) {
		report('error', 'Could not install ' + opts.id, unlistedText(opts.id));
		return false;
	}
	try {
		report('busy', 'Fetching manifest.json…', base);
		let manifestResponse;
		try {
			manifestResponse = await fetchIndex(base + '/manifest.json');
		} catch (error) {
			throw new Error(networkHint(base + '/manifest.json', error));
		}
		if (!manifestResponse.ok)
			throw new Error(
				'manifest.json returned ' + manifestResponse.status + ' ' + manifestResponse.statusText +
					'. The URL must be the FOLDER holding manifest.json (not the file, not the repo root)'
			);
		const manifestBytes = new Uint8Array(await manifestResponse.arrayBuffer());
		const rawManifest = JSON.parse(strFromU8(manifestBytes));
		const manifest = validateManifest(rawManifest);
		if (official) {
			// before any question or further download: the manifest must name the module and the
			// version this build lists (the digest decides in the end; this stops early)
			const want = officialEntry(opts.id ?? manifest.id);
			if (!want) throw new Error(unlistedText(manifest.name));
			if ((opts.id && manifest.id !== opts.id) || manifest.version !== want.version) throw new Error(mismatchText(want.name));
			if (list0(rawManifest).length > OFFICIAL_MAX_FILES) throw new Error(mismatchText(want.name));
		}
		// the format question is for a module somebody chose; an official one is this build's own
		if (!official && !(await confirmModuleFormat(manifest))) {
			report('idle', '');
			return false;
		}
		const list = Array.isArray(rawManifest.files) && rawManifest.files.length > 0
			? [...new Set([manifest.entry, ...rawManifest.files.map(String)])]
			: [manifest.entry];
		// an official install fetches only plain paths inside its folder
		if (official && !list.every(safeModulePath)) throw new Error(mismatchText(manifest.name));
		/** @type {Record<string, Uint8Array>} */
		const files = {};
		// the manifest's own bytes are kept for an official id: the check at every start needs them
		if (official || officialEntry(manifest.id)) files['manifest.json'] = manifestBytes;
		let total = manifestBytes.byteLength;
		for (const path of list) {
			if (path === 'manifest.json') continue;
			report('busy', 'Downloading ' + path + '…', manifest.name + ' v' + manifest.version);
			let response;
			try {
				response = await fetch(base + '/' + path, { cache: 'no-cache' });
			} catch (error) {
				throw new Error(networkHint(base + '/' + path, error));
			}
			if (!response.ok)
				throw new Error(path + ' returned ' + response.status + ' ' + response.statusText);
			files[path] = new Uint8Array(await response.arrayBuffer());
			total += files[path].byteLength;
			if (official && total > OFFICIAL_MAX_BYTES) throw new Error(mismatchText(manifest.name));
		}
		const previous = get(userModules).find((m) => m.id === manifest.id);
		/** @type {any} */
		const record = { ...manifest, files, source: base, installedAt: Date.now(), appVersion: APP_VERSION };
		// BEFORE anything is stored or run
		const gate = await moduleGate(record, { official });
		if (gate.refuse) throw new Error(gate.refuse);
		record.official = gate.official;
		const ok = await storeAndActivate(record, { pageOnly: !!opts.pageOnly });
		if (ok)
			report(
				'ok',
				(previous ? 'Updated ' : 'Installed ') + manifest.name + ' v' + manifest.version +
					(previous && previous.version !== manifest.version ? ' (was v' + previous.version + ')' : ''),
				describeFiles(files) + ' · from ' + base
			);
		else report('error', 'Install failed', 'The module was stored but did not register. See the console.');
		return ok;
	} catch (error) {
		console.log('url install failed', error);
		const message = error instanceof Error ? error.message : String(error);
		report('error', 'Could not install from that URL', message);
		return false;
	}
}

/**
 * Install the official module `id`: from the commit this build was released with, and only when
 * the bytes are that copy. The one path for every install the person did not type a URL for
 * (Browse, a scene's modules, the update offer, a player page, the agent page).
 * @param {string} id
 * @param {{onStatus?: (kind: 'idle'|'busy'|'ok'|'error', text: string, detail?: string) => void, pageOnly?: boolean}} [opts]
 * @returns {Promise<boolean>}
 */
export async function installOfficial(id, opts = {}) {
	return installUrl(officialInstallUrl(id), { ...opts, official: true, id });
}

/** Re-fetch a URL-installed module @param {any} record */
export async function updateUserModule(record) {
	if (record.source === 'zip') {
		showToast('Zip modules update by uploading a new zip');
		return;
	}
	// an official copy updates to this build's copy, never from the address it once came from
	if (record.official === true || isOfficialSource(String(record.source ?? ''))) return void (await installOfficial(record.id));
	await installUrl(record.source);
}

// --- A2: dev-mode live reload -------------------------------------------------
// Reload from URL = fetch fresh files (cache-busted), evaluate the NEW entry
// FIRST, then deactivateModule (the moduleSDK teardown journal) and re-register
// — no page reload. A parse/shape error keeps the OLD instance running. A
// version bump re-triggers the peer {id,version} mismatch toast: correct, the
// dev peer genuinely differs.

/** ids auto-polling their dev URL (session-only — not persisted)
 * @type {import('svelte/store').Writable<string[]>} */
export const devPolling = writable([]);
/** @type {Record<string, any>} id -> poll interval handle */
const devPollTimers = {};

/** The URL a dev reload pulls from: the record's devUrl, else where it was
 * installed from (zip installs have no URL until one is set). @param {any} record */
export function devSourceOf(record) {
	return record?.devUrl || (record?.source !== 'zip' ? record?.source : '') || '';
}

/** Persist a dev URL on an installed record @param {string} id @param {string} url */
export async function setDevUrl(id, url) {
	userModules.update((list) => list.map((m) => (m.id === id ? { ...m, devUrl: url.trim() } : m)));
	await persist();
}

/** Fetch fresh code from the record's dev URL and swap it in live.
 * @param {any} record @returns {Promise<boolean>} */
export async function reloadUserModule(record) {
	const current = get(userModules).find((m) => m.id === record.id) ?? record;
	const url = devSourceOf(current);
	if (!url) {
		showToast('Set a dev URL first (zip modules have no source URL)');
		return false;
	}
	try {
		const base = normalizeRepoUrl(url);
		// a dev reload swaps code with no check: never from the official repo
		if (isOfficialSource(base)) throw new Error('official modules update from Modules, not by a dev reload');
		const bust = '?t=' + Date.now();
		const manifestResponse = await fetch(base + '/manifest.json' + bust, { cache: 'no-store' });
		if (!manifestResponse.ok)
			throw new Error('manifest.json not reachable (' + manifestResponse.status + ')');
		const rawManifest = await manifestResponse.json();
		const manifest = validateManifest(rawManifest);
		if (manifest.id !== current.id)
			throw new Error('dev URL serves module "' + manifest.id + '", not "' + current.id + '"');
		const list = Array.isArray(rawManifest.files) && rawManifest.files.length > 0
			? [...new Set([manifest.entry, ...rawManifest.files])]
			: [manifest.entry];
		/** @type {Record<string, Uint8Array>} */
		const files = {};
		for (const path of list) {
			const response = await fetch(base + '/' + path + bust, { cache: 'no-store' });
			if (!response.ok) throw new Error(path + ' not reachable');
			files[path] = new Uint8Array(await response.arrayBuffer());
		}
		// evaluate BEFORE teardown — any error above leaves the old instance running
		const mod = await importModuleObject(files, manifest.entry, current.id);
		if (mod.id !== current.id) throw new Error('manifest id and module id differ');
		deactivateModule(current.id);
		// what a dev reload brings is the person's own copy from here on
		// (its source becomes where it now comes from: an official address would demand the check at the next start)
		const updated = { ...current, ...manifest, files, official: false, source: isOfficialSource(String(current.source ?? '')) ? base : current.source, updatedAt: Date.now(), appVersion: APP_VERSION };
		registerRecordAssets(updated);
		initModules([mod]);
		markOfficial(current.id, false);
		userModules.update((records) => records.map((m) => (m.id === current.id ? updated : m)));
		await persist();
		showToast('Module "' + manifest.name + '" reloaded (v' + manifest.version + ')');
		return isModuleLoaded(current.id);
	} catch (error) {
		console.log('module dev reload failed', error);
		const message = error instanceof Error ? error.message : String(error);
		showToast('Reload failed: ' + message + '. The previous version keeps running');
		return false;
	}
}

/** @param {Uint8Array=} a @param {Uint8Array=} b */
function sameBytes(a, b) {
	if (!a || !b || a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

/** Auto-poll the dev URL (~2s cache-busted GET of the entry file) and reload
 * when the served bytes differ from the installed ones. Session-only.
 * @param {any} record @param {boolean} on */
export function setDevPoll(record, on) {
	clearInterval(devPollTimers[record.id]);
	delete devPollTimers[record.id];
	devPolling.update((ids) =>
		on ? [...new Set([...ids, record.id])] : ids.filter((id) => id !== record.id)
	);
	if (!on) return;
	/** @type {Uint8Array | null} a served body that already FAILED to reload — don't retry it every tick */
	let lastFailed = null;
	let busy = false;
	devPollTimers[record.id] = setInterval(async () => {
		if (busy) return;
		busy = true;
		try {
			const current = get(userModules).find((m) => m.id === record.id);
			const url = devSourceOf(current);
			if (!current || !url) return;
			const base = normalizeRepoUrl(url);
			const entry = current.entry ?? 'module.js';
			const response = await fetch(base + '/' + entry + '?t=' + Date.now(), { cache: 'no-store' });
			if (!response.ok) return;
			const served = new Uint8Array(await response.arrayBuffer());
			if (sameBytes(served, current.files?.[entry])) return;
			if (lastFailed && sameBytes(served, lastFailed)) return;
			lastFailed = (await reloadUserModule(current)) ? null : served;
		} catch {
			// dev server away — keep polling quietly
		} finally {
			busy = false;
		}
	}, 2000);
}

/**
 * Remove an installed module. 37 R25: it goes at once and a toast offers Undo for ~8 s —
 * the record (its files, dev URL, position in the list) is held by the offer and put back
 * as it was, running again if it was running. Local to this device, like the install.
 * @param {string} id
 */
export async function removeUserModule(id) {
	const list = get(userModules);
	const at = list.findIndex((m) => m.id === id);
	const record = list[at];
	const polling = !!record && get(devPolling).includes(id);
	if (record) setDevPoll(record, false);
	userModules.update((all) => all.filter((m) => m.id !== id));
	await persist();
	const wasLoaded = !!record && isModuleLoaded(id);
	if (wasLoaded) deactivateModule(id);
	markOfficial(id, false);
	if (!record) return;
	offerUndo({
		id: 'remove-module',
		text: '"' + record.name + '" removed.',
		done: '"' + record.name + '" is back',
		undo: async () => {
			userModules.update((all) => {
				if (all.some((m) => m.id === id)) return all; // reinstalled meanwhile
				const next = [...all];
				next.splice(Math.min(at, next.length), 0, record);
				return next;
			});
			await persist();
			if (polling) setDevPoll(record, true);
			if (wasLoaded && !get(disabledModules).includes(id)) return activateUserModule(record);
			return true;
		}
	});
}

/** the boot restore in flight (null until `loadUserModules` first runs) @type {Promise<void> | null} */
let bootRestore = null;

/** fix-play-link: settles once the boot restore has activated the stored modules (at once when no
 * restore was started). The scene-modules ask waits on it, or a module this player installed last
 * visit reads as "Not installed" because the ask ran before the restore finished.
 * @returns {Promise<void>} */
export function userModulesRestored() {
	return bootRestore ?? Promise.resolve();
}

/** Boot: load stored records and activate the enabled ones */
export function loadUserModules() {
	bootRestore ??= restoreUserModules();
	return bootRestore;
}

async function restoreUserModules() {
	if (typeof indexedDB === 'undefined') return;
	try {
		await library.load();
		const stored = get(userModules);
		const disabled = get(disabledModules);
		for (const record of stored) {
			if (disabled.includes(record.id)) continue;
			// a stored official copy that is not THIS build's copy (stored by an older app version,
			// stored before the check existed, or changed on disk): fetch this build's copy once in
			// its place. When that fails, the start below refuses the stored one in words.
			const officialPath = record?.official === true || isOfficialSource(String(record?.source ?? ''));
			if (officialPath && officialEntry(record?.id) && !isCoreModuleId(record.id) && (await officialStatus(record).catch(() => 'mismatch')) !== 'official') {
				await installOfficial(record.id, { onStatus: () => {} }).catch(() => false);
				// replaced in the store: the fresh copy was started (or said why not) by the install
				// (by its date: another tab's write makes a new row object of the same copy)
				const now = get(userModules).find((m) => m.id === record.id);
				if (!now || now.installedAt !== record.installedAt) continue;
			}
			await activateUserModule(record);
		}
	} catch (error) {
		console.log('user modules load failed', error);
	}
}
