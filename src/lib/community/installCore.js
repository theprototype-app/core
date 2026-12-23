// Plan 116: the pure half of the community install path (no DOM, no stores, no app imports beyond the bundle core).
// What the card says, which version a press means, whether verified files match their published record, the
// display-only `from` tag, the words a receiving peer makes for itself, and the gate for an AI's proposals.
// communityInstall.js does the fetching and the writing; everything it decides is decided here, so a unit can see it.

import { summarize, isCommunityLib } from './bundleCore.js';
import { pieceKey } from '../nodes/library/libraryState.js';

export const APP = 'ThePrototype';
/** most community kits one scene runs (plan: "at most 8 such runtimes per page") */
export const MAX_KITS = 8;
/** an AI may propose at most this many kits per window, and never one the person said Not now to in this session */
export const PROPOSALS_MAX = 3;
export const PROPOSALS_WINDOW_MS = 10 * 60 * 1000;
/** the card's buttons answer only after this long on screen */
export const ARM_MS = 600;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const DIGEST = /^sha256-[A-Za-z0-9_-]{43}$/;
const HANDLE = /^[A-Za-z0-9_-]{1,40}$/;
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

/** the refusal codes (also the proposal seam's `{refused: CODE}`) and their words */
export const REFUSALS = Object.freeze({
	mismatch: `This kit does not match its published version, so it was not added.`,
	removed: `This kit was removed from the community library.`,
	newer: `This kit needs a newer version of ${APP}.`,
	modules: `This kit has parts ${APP} does not run (modules by other people).`,
	full: `This scene already runs ${MAX_KITS} community kits. Remove one to add another.`,
	viewer: `Viewers cannot add kits to this scene.`,
	unavailable: `The community library is not available right now. Try again later.`,
	review: `This kit is being reviewed and cannot be added yet.`,
	later: `This way of adding a kit is not available yet.`
});
/** the codes the AI seam may hear (no kit text ever goes back through it) */
export const SEAM_CODES = Object.freeze(['mismatch', 'removed', 'newer', 'modules', 'full']);
/** @param {string} code */
export const refusalText = (code) => (Object.hasOwn(REFUSALS, code) ? REFUSALS[/** @type {keyof typeof REFUSALS} */ (code)] : REFUSALS.mismatch);
/** what the AI seam may say for a code: one of SEAM_CODES, anything else reads as mismatch @param {string} code */
export const seamCode = (code) => (SEAM_CODES.includes(code) ? code : 'mismatch');

/** one line of plain text: no control, bidi or zero-width characters, spaces folded, capped @param {any} v @param {number} max */
export function plain(v, max) {
	if (typeof v !== 'string') return '';
	return v.replace(HIDDEN, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

const own = (/** @type {any} */ o, /** @type {string} */ k) => o !== null && typeof o === 'object' && Object.hasOwn(o, k);
const str = (/** @type {any} */ o, /** @type {string} */ k) => (own(o, k) && typeof o[k] === 'string' ? o[k] : '');

/** x.y.z compare @param {string} a @param {string} b */
export function compareVersions(a, b) {
	const pa = String(a).split('.').map(Number);
	const pb = String(b).split('.').map(Number);
	for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0) ? -1 : 1;
	return 0;
}

/**
 * What a press asks for, checked before anything is fetched. The browser hands ids only, fixed at the press.
 * @param {any} ask @returns {{ok: true, item: string, version: string, versionId: string, as: 'scene' | 'mine' | 'open'} | {ok: false}}
 */
export function readAsk(ask) {
	const item = str(ask, 'item');
	const version = str(ask, 'version');
	const versionId = str(ask, 'versionId');
	const as = str(ask, 'as') || 'scene';
	if (!ID.test(item) || !VERSION.test(version) || (versionId && !ID.test(versionId))) return { ok: false };
	if (as !== 'scene' && as !== 'mine' && as !== 'open') return { ok: false };
	return { ok: true, item, version, versionId, as };
}

/** which press fits a kind ('mine' only for a node kit, 'open' only for a scene kit, 'scene' for node and system) */
export function asFits(/** @type {string} */ as, /** @type {string} */ kind) {
	if (as === 'open') return kind === 'scene';
	if (as === 'mine') return kind === 'node';
	return kind === 'node' || kind === 'system';
}

/**
 * The version record the press names, from the provider's own list (never from the caller): the number AND, when the
 * browser sent one, the record id must match; a withdrawn version is not added.
 * @param {any[]} versions @param {{version: string, versionId?: string}} want
 * @returns {{ok: true, record: any} | {ok: false, code: 'removed' | 'mismatch'}}
 */
export function pickVersion(versions, want) {
	const list = Array.isArray(versions) ? versions : [];
	const record = list.find((v) => str(v, 'version') === want.version && (!want.versionId || str(v, 'id') === want.versionId));
	if (!record) return { ok: false, code: 'removed' };
	if (own(record, 'yanked') && record.yanked) return { ok: false, code: 'removed' };
	if (!ID.test(str(record, 'id'))) return { ok: false, code: 'mismatch' };
	return { ok: true, record };
}

/** every hash a deny-list may name for this kit: the digest and each piece @param {any} manifest @param {string} digest */
export function pieceHashes(manifest, digest) {
	const c = own(manifest, 'contents') ? manifest.contents : {};
	const list = (/** @type {any} */ v) => (Array.isArray(v) ? v : []);
	return [digest, ...list(c.nodes).map((n) => str(n, 'hash')), ...list(c.panels).map((p) => str(p, 'hash')), ...list(c.assets).map((a) => str(a, 'hash'))].filter(Boolean);
}

/**
 * Does a deny-list name this kit (its version digest or any piece)? Both sides go through pieceKey, so a list in the
 * server's form (hex) and the manifest's stamps (`sha256-<base64url>`) meet in one form.
 * @param {any} manifest @param {string} digest @param {Iterable<unknown> | null | undefined} denied
 */
export function namedByDenyList(manifest, digest, denied) {
	const deny = new Set();
	for (const h of denied ?? []) {
		const k = pieceKey(h);
		if (k) deny.add(k);
	}
	return deny.size > 0 && pieceHashes(manifest, digest).some((h) => deny.has(pieceKey(h)));
}

/**
 * THE CHECK between verified files and their published record. Each argument is what the install path computed from
 * the bytes it fetched itself; `listing` and `record` are the provider's. The kit's own bundle.json is believed only
 * where it agrees with the record.
 * @param {{listing: any, record: any, read: any, digest: string, validation: any, denied?: Iterable<string>, appVersion?: string}} p
 * @returns {{ok: true, manifest: any} | {ok: false, code: string, why: string}}
 */
export function checkKit({ listing, record, read, digest, validation, denied = [], appVersion = '' }) {
	const no = (/** @type {string} */ code, /** @type {string} */ why) => ({ ok: /** @type {false} */ (false), code, why });
	if (!read || read.ok !== true) return no('mismatch', 'read');
	const want = str(record, 'digest');
	if (!DIGEST.test(want) || digest !== want) return no('mismatch', 'digest');
	if (!validation || validation.ok !== true || !validation.manifest) {
		const rules = (Array.isArray(validation?.problems) ? validation.problems : []).map((/** @type {any} */ p) => String(p?.rule ?? ''));
		if (rules.includes('manifest.format')) return no('newer', 'format');
		if (rules.includes('manifest.modules')) return no('modules', 'modules');
		return no('mismatch', 'validate:' + rules.slice(0, 3).join(','));
	}
	const m = validation.manifest;
	if (m.item !== str(listing, 'id') || m.item !== (str(record, 'item') || m.item)) return no('mismatch', 'item');
	const owner = str(record, 'owner') || str(listing, 'owner');
	if (!owner || m.owner !== owner) return no('mismatch', 'owner');
	if (m.version !== str(record, 'version')) return no('mismatch', 'version');
	if (m.kind !== str(listing, 'kind')) return no('mismatch', 'kind');
	if (Array.isArray(m.modules) && m.modules.length) return no('modules', 'modules');
	if (appVersion && VERSION.test(appVersion) && /^\d+\.\d+\.\d+$/.test(m.appVersion) && compareVersions(m.appVersion, appVersion) > 0) return no('newer', 'appVersion');
	if (namedByDenyList(m, digest, denied)) return no('removed', 'denied');
	for (const n of Array.isArray(m.contents?.nodes) ? m.contents.nodes : []) if (!isCommunityLib(n.lib)) return no('mismatch', 'lib');
	return { ok: true, manifest: m };
}

/** "2.1 MB" / "340 KB" @param {number} n */
export function sizeWords(n) {
	if (!(n > 0)) return '0 KB';
	if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + ' KB';
	return (Math.round((n / (1024 * 1024)) * 10) / 10).toFixed(1).replace(/\.0$/, '') + ' MB';
}
const count = (/** @type {number} */ n, /** @type {string} */ one, /** @type {string} */ many) => (n === 1 ? '1 ' + one : n + ' ' + many);

/** "Nov 2026" from an ISO date, '' when it is not one @param {any} v */
export function monthWords(v) {
	const d = typeof v === 'string' ? new Date(v) : null;
	if (!d || Number.isNaN(d.getTime())) return '';
	return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()] + ' ' + d.getUTCFullYear();
}

/**
 * THE CARD, built only from the server record and the verified files (the manifest validateBundle returned, whose
 * contents are recomputed from the files). Nothing an AI call supplies reaches it except `by`, which the caller
 * fixes to a known app name. The kit's name is a separate field: the component shows it in its own box.
 * @param {{listing: any, record: any, manifest: any, as: string, by?: string, update?: string, scripts?: number, moduleName?: (id: string) => string}} p
 */
export function cardModel({ listing, record, manifest, as, by = '', update = '', scripts = 0, moduleName = (id) => id }) {
	const name = plain(str(listing, 'title'), 80) || plain(manifest?.name, 80) || 'this kit';
	const handle = HANDLE.test(str(listing, 'handle')) ? str(listing, 'handle') : '';
	const joined = monthWords(str(listing, 'joined'));
	const version = str(record, 'version');
	const license = plain(str(record, 'license'), 20) || plain(manifest?.license, 20);
	const s = summarize(manifest);
	const parts = [];
	if (s.nodes) parts.push(count(s.nodes, 'code node', 'code nodes'));
	if (s.panels) parts.push(count(s.panels, 'panel with code', 'panels with code'));
	if (Number.isInteger(scripts) && scripts > 0) parts.push(count(scripts, 'script', 'scripts'));
	if (s.objects) parts.push(count(s.objects, 'object', 'objects'));
	if (s.assets) parts.push(count(s.assets, 'file', 'files') + ' (' + sizeWords(s.bytes) + ')');
	const needs = s.needs.map((r) => plain(moduleName(r.id), 60) + ' (official module)');
	const ask =
		update && as === 'scene'
			? { before: 'Update ', after: ' to ' + version + '?' }
			: as === 'mine'
				? { before: 'Add ', after: ' to My nodes?' }
				: as === 'open'
					? { before: 'Open ', after: ' as a new scene?' }
					: { before: 'Add ', after: ' to this scene?' };
	return {
		name,
		ask,
		proposed: by ? plain(by, 40) + ' suggests adding "' + name + '" to this scene.' : '',
		byline:
			(handle ? 'By @' + handle + (joined ? ' (joined ' + joined + ')' : '') + ', ' : '') +
			'version ' + version + (license ? ', licence ' + license : '') + '. From the community library: ' + APP + ' has not checked it.',
		inside: 'Inside: ' + (parts.length ? parts.join(', ') : 'nothing') + '.' + (needs.length ? ' Needs: ' + needs.join(', ') + '.' : ''),
		sandbox: 'Its code runs in the sandbox. It cannot read your files, your account or the network.',
		changed: update ? plain(update, 200) : ''
	};
}

/**
 * Every `code` text inside a kit's part or scene data (scripts in object graphs, behaviours, HUD code), as rows
 * for the card's code view. The same walk as the one that records a kit's code at Add (madeHere.codeTextsOf:
 * the bundle check's depth, 2000 texts, empty texts not counted), so what runs is what the card lists. Empty
 * texts and texts in `skip` (already listed) are left out. `flag.capped` is set when the walk stopped early:
 * the rows are then not all of the kit's code and the caller refuses the kit.
 * @param {string} file @param {unknown} payload @param {Set<string>} [skip] @param {{capped?: boolean}} [flag]
 * @returns {{file: string, text: string}[]}
 */
export function innerCode(file, payload, skip = new Set(), flag = {}) {
	/** @type {{file: string, text: string}[]} */
	const out = [];
	let found = 0;
	const label = (/** @type {any} */ v) => {
		for (const k of ['name', 'label', 'title', 'type']) if (own(v, k) && typeof v[k] === 'string' && plain(v[k], 40)) return plain(v[k], 40);
		return '';
	};
	/** @param {unknown} v @param {number} depth @param {string} near */
	const walk = (v, depth, near) => {
		if (!v || typeof v !== 'object' || flag.capped) return;
		if (depth > 200) return void (flag.capped = true);
		if (Array.isArray(v)) {
			for (const x of v) walk(x, depth + 1, near);
			return;
		}
		const here = label(v) || near;
		for (const [k, x] of Object.entries(v)) {
			if (k === 'code' && x !== null && x !== undefined) {
				// a `code` that is not text would still be run as String(code): such a kit is refused
				if (typeof x === 'object') return void (flag.capped = true);
				if (typeof x !== 'string') continue;
				if (!x.trim()) continue;
				if (found >= 2000) return void (flag.capped = true);
				found++;
				if (skip.has(x)) continue;
				skip.add(x);
				// the label is the kit's own text: quoted, so it cannot read as the app's words
				out.push({ file: file + ': script ' + (out.length + 1) + (here ? ' (named "' + here.replace(/"/g, '') + '")' : ''), text: x });
			} else walk(x, depth + 1, here);
		}
	};
	walk(payload, 0, '');
	return out;
}

/** the display-only tag every piece of an added kit carries. It decides nothing. @param {any} listing @param {any} record @param {string} digest */
export function fromTag(listing, record, digest) {
	return {
		item: str(listing, 'id'),
		version: str(record, 'version'),
		digest,
		handle: HANDLE.test(str(listing, 'handle')) ? str(listing, 'handle') : '',
		name: plain(str(listing, 'title'), 80)
	};
}

/** a `from` tag read back from a save or a peer: shape-checked, own properties only, capped; null when not one @param {any} v */
export function readFrom(v) {
	if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
	const item = str(v, 'item');
	const version = str(v, 'version');
	if (!ID.test(item) || !VERSION.test(version)) return null;
	const digest = DIGEST.test(str(v, 'digest')) ? str(v, 'digest') : '';
	const handle = HANDLE.test(str(v, 'handle')) ? str(v, 'handle') : '';
	return { item, version, digest, handle, name: plain(str(v, 'name'), 80) };
}

/** "From the community: Door system by @alice 1.2.0" @param {any} from */
export function sceneLine(from) {
	const f = readFrom(from);
	if (!f) return '';
	return 'From the community: ' + (f.name || 'a kit') + (f.handle ? ' by @' + f.handle : '') + ' ' + f.version;
}

/**
 * The toast a receiving peer shows, made HERE from what this device could verify (the listing it fetched itself and a
 * version whose digest equals the tag's). The sender's words are never used: unverified = "code by someone else".
 * @param {string} who the sender's name as this device knows it @param {{name: string, handle: string} | null} verified
 */
export function peerToast(who, verified) {
	const name = plain(who, 40) || 'Someone';
	if (!verified || !verified.name) return name + ' added code by someone else (community).';
	return name + ' added ' + plain(verified.name, 80) + (HANDLE.test(verified.handle) ? ' by @' + verified.handle : '') + ' (community).';
}

/**
 * Verify a peer's tag against the provider's own rows: the listing must exist and a version with that number must
 * carry that digest. @param {any} from @param {any} listing @param {any[]} versions
 * @returns {{name: string, handle: string} | null}
 */
export function verifyFrom(from, listing, versions) {
	const f = readFrom(from);
	if (!f || !f.digest || str(listing, 'id') !== f.item) return null;
	const v = (Array.isArray(versions) ? versions : []).find((r) => str(r, 'version') === f.version);
	if (!v || str(v, 'digest') !== f.digest) return null;
	return { name: plain(str(listing, 'title'), 80), handle: HANDLE.test(str(listing, 'handle')) ? str(listing, 'handle') : '' };
}

/** `#kit=<itemId>@<version>` -> {item, version}; anything else null @param {string} hash */
export function parseKitLink(hash) {
	const m = /^#?kit=([A-Za-z0-9_-]{1,64})(?:@((?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})\.(?:0|[1-9]\d{0,5})))?$/.exec(String(hash ?? ''));
	return m ? { item: m[1], version: m[2] ?? '' } : null;
}

/** the community kits a scene already runs: distinct `from.item` of its top-level objects @param {any[]} tags */
export function kitsRunning(tags) {
	const items = new Set();
	for (const t of tags) {
		const f = readFrom(t);
		if (f) items.add(f.item);
	}
	return items;
}

/**
 * The AI proposal gate (one per page): at most PROPOSALS_MAX in any PROPOSALS_WINDOW_MS, and an item the person said
 * Not now to is never proposed again in this session. @param {() => number} [now]
 */
export function proposalGate(now = () => Date.now()) {
	/** @type {number[]} */
	let times = [];
	const declined = new Set();
	return {
		/** @param {string} item @returns {'' | 'declined' | 'busy'} '' = may propose */
		check(item) {
			if (declined.has(item)) return 'declined';
			const t = now();
			times = times.filter((x) => t - x < PROPOSALS_WINDOW_MS);
			if (times.length >= PROPOSALS_MAX) return 'busy';
			return '';
		},
		/** @param {string} item */
		took(item) {
			void item;
			times.push(now());
		},
		/** @param {string} item */
		declined(item) {
			declined.add(item);
		}
	};
}

/** node library entries for a kit: key `<by-lib>@<version>`, the code's own text, its hash; null on any mismatch
 * @param {any} manifest @param {Map<string, Uint8Array>} files @param {(code: string) => string} hashOf @param {any} from */
export function nodeEntries(manifest, files, hashOf, from) {
	/** @type {Record<string, any>} */
	const out = {};
	const dec = new TextDecoder('utf-8', { fatal: true });
	for (const n of Array.isArray(manifest?.contents?.nodes) ? manifest.contents.nodes : []) {
		const name = String(n.lib).split('/')[1] ?? '';
		const bytes = files.get(`nodes/${name}@${n.version}.js`);
		if (!bytes || !isCommunityLib(n.lib)) return null;
		let code;
		try {
			code = dec.decode(bytes);
		} catch {
			return null;
		}
		const hash = hashOf(code);
		if (hash !== n.hash) return null;
		out[`${n.lib}@${n.version}`] = { code, hash, from };
	}
	return out;
}
