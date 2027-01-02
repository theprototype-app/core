// WHICH MODULES ARE OFFICIAL, BY CONTENT. A LEAF (contentBase + the table only).
//
// The build carries a table of the official modules it was released with
// (`moduleIntegrity.json`, written by scripts/module-integrity.cjs from one commit of the
// modules repo): id -> {name, version, path, sha256}. An official module is fetched from that
// commit and runs only when its bytes give the table's digest. The check runs when the module
// is installed AND every time a stored copy is started, because the store can be rewritten.
//
// Official is decided by the digest alone: never by an id, a name, the gallery list, the URL
// or a manifest field. A copy that does not match is not official, whatever it says it is.
import { contentBase } from './contentBase';
import table from './moduleIntegrity.json';

/** @typedef {{name: string, version: string, path: string, sha256: string}} OfficialEntry */

/** id -> what this build expects @type {Record<string, OfficialEntry>} */
export const OFFICIAL_MODULES = /** @type {any} */ (table).modules ?? {};

/** The modules built into the app (src/modules). An installed module may not take one of these
 * ids: the one that registers first would run in the other's name. Unit `moduleIntegrity`
 * holds this list to `bootModules` + `GAME_MODULE_IDS`. */
export const CORE_MODULE_IDS = ['hello', 'button', 'pong', 'vrsleeve', 'towers', 'escape', 'marble', 'minigolf', 'skyrun', 'targettoss', 'race'];

/** @param {unknown} id */
export const isCoreModuleId = (id) => typeof id === 'string' && CORE_MODULE_IDS.includes(id);

/** @param {unknown} id @returns {OfficialEntry | null} */
export function officialEntry(id) {
	if (typeof id !== 'string') return null;
	// DEV SERVER ONLY: a test page lists stand-in official modules here (tests/e2e helpers.cjs
	// listOfficialModule). `import.meta.env.DEV` is false in a build, so the branch and the name
	// are not in one (unit `moduleIntegrity` holds the guard): a release trusts its table alone.
	if (import.meta.env.DEV) {
		const extra = /** @type {any} */ (globalThis).__TP_DEV_OFFICIAL__;
		if (extra && Object.prototype.hasOwnProperty.call(extra, id)) return extra[id];
	}
	return Object.prototype.hasOwnProperty.call(OFFICIAL_MODULES, id) ? OFFICIAL_MODULES[id] : null;
}

const CDN_REPO = 'https://cdn.jsdelivr.net/gh/theprototype-app/modules@';

/** Where official modules are fetched from: the table's commit (an immutable ref), or the
 * build's own modules base when it sets one. The digest is checked either way. */
export const OFFICIAL_BASE = contentBase(import.meta.env.VITE_MODULES_BASE, CDN_REPO + /** @type {any} */ (table).commit);

/** The folder an official module installs from, '' when this build does not list the id.
 * The path comes from the build's table, never from the gallery list. @param {unknown} id */
export function officialInstallUrl(id) {
	const entry = officialEntry(id);
	return entry ? OFFICIAL_BASE + '/' + entry.path : '';
}

/** true when a URL points into the official modules repo (any ref) or the build's modules base:
 * an install from there is an official install and must pass the check. @param {string} url */
export function isOfficialSource(url) {
	const text = String(url ?? '').trim();
	if (!text) return false;
	// compare case-blind: host names are, and a path that differs only by case must not slip past
	const base = OFFICIAL_BASE.toLowerCase();
	const lower = text.toLowerCase();
	if (lower === base || lower.startsWith(base + '/')) return true;
	// the repo by any of its addresses: the CDN (any ref, any jsDelivr host) and GitHub itself
	try {
		const u = new URL(text);
		const host = u.hostname.toLowerCase();
		let path = u.pathname;
		try {
			path = decodeURIComponent(path);
		} catch {
			/* a broken escape: match the raw path */
		}
		path = path.toLowerCase();
		if (host === 'jsdelivr.net' || host.endsWith('.jsdelivr.net')) return /^\/gh\/theprototype-app\/modules(@|\/|$)/.test(path);
		if (host === 'github.com' || host === 'raw.githubusercontent.com' || host === 'raw.github.com') return /^\/theprototype-app\/modules(\/|$)/.test(path);
		// the repo's own pages host, and any mirror that keeps the owner/repo pair in its path
		if (host === 'theprototype-app.github.io') return /^\/modules(\/|$)/.test(path);
		if (/(^|\/)theprototype-app\/modules(@|\/|$)/.test(path)) return true;
	} catch {
		/* not a URL ('zip', 'export'): not an official source */
	}
	return false;
}

/** A path a module may list: relative, forward slashes, no `.` or `..` segment, no control
 * character. The same rule as scripts/module-integrity.cjs. @param {unknown} p */
export function safeModulePath(p) {
	if (typeof p !== 'string' || !p || p.length > 512) return false;
	// no escape, query or fragment either: a fetch would resolve them to another address
	if (/[\u0000-\u001f\\%?#]/.test(p) || p.startsWith('/')) return false;
	return p.split('/').every((seg) => seg && seg !== '.' && seg !== '..');
}

/** @param {Uint8Array | ArrayBuffer} bytes @returns {Promise<string>} lower-case hex */
async function sha256Hex(bytes) {
	const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	// a copy: digest wants a plain ArrayBuffer view, and a stored record's bytes may be a subarray
	const hash = await crypto.subtle.digest('SHA-256', view.slice());
	return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * The digest of a module's files: sha256 over `path\nsha256(bytes)\n` lines, sorted by path, of
 * manifest.json, the entry and every file the manifest lists. '' when the set is not exactly
 * that: no manifest bytes, a listed file missing, an unsafe path, or a file the manifest does
 * not list (an unlisted file would ride along unchecked).
 * @param {Record<string, Uint8Array>} files @returns {Promise<string>}
 */
export async function moduleDigest(files) {
	try {
		const manifestBytes = files?.['manifest.json'];
		if (!manifestBytes) return '';
		const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes));
		const entry = manifest?.entry ? String(manifest.entry) : 'module.js';
		const listed = Array.isArray(manifest?.files) ? manifest.files.map(String) : [];
		const paths = [...new Set(['manifest.json', entry, ...listed])].sort();
		const have = Object.keys(files);
		if (have.length !== paths.length || have.some((p) => !paths.includes(p))) return '';
		let text = '';
		for (const p of paths) {
			// bytes only: another array type hashes by element value and runs by its buffer
			if (!safeModulePath(p) || !(files[p] instanceof Uint8Array)) return '';
			text += p + '\n' + (await sha256Hex(files[p])) + '\n';
		}
		return await sha256Hex(new TextEncoder().encode(text));
	} catch {
		return '';
	}
}

/**
 * Is this record (what an install stores: {id, version, entry, files}) the official module of
 * its id?  'official' = the bytes are this build's copy AND the record runs what they say;
 * 'mismatch' = the id is an official one but the content is not this build's; 'unlisted' = not
 * an official id.
 * @param {any} record @returns {Promise<'official' | 'mismatch' | 'unlisted'>}
 */
export async function officialStatus(record) {
	const want = officialEntry(record?.id);
	if (!want) return 'unlisted';
	const digest = await moduleDigest(record?.files);
	if (!digest || digest !== want.sha256) return 'mismatch';
	// the record's own fields are what gets run (record.entry is imported): they must be the
	// checked manifest's, or a record could carry official bytes and start another file
	try {
		const manifest = JSON.parse(new TextDecoder().decode(record.files['manifest.json']));
		const entry = manifest.entry ? String(manifest.entry) : 'module.js';
		if (String(manifest.id) !== record.id || record.entry !== entry || String(record.version) !== String(manifest.version)) return 'mismatch';
	} catch {
		return 'mismatch';
	}
	return 'official';
}

/** What a person reads when an official module fails the check. @param {string} name */
export const mismatchText = (name) => name + ' was not loaded: the download did not match this app version. Try again, or update the app.';

/** What a person reads when the build has no official module of that name. @param {string} name */
export const unlistedText = (name) => name + ' is not one of this app version\'s official modules. It may need a newer app version.';

/** What a tool caller (the connected AI) reads for the same refusal. @param {string} name */
export const mismatchToolText = (name) => name + ' did not match this app version\u2019s copy and was not loaded.';
