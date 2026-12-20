// 116 (community library): what the in-app browser and the listing view read from the provider, made safe to
// show. A LEAF (no stores, no DOM): every function is pure or takes the provider as an argument, so the units
// run it as it is.
//
// The rule here: a row is somebody else's text. Every field becomes a capped plain string (no bidi or
// zero-width control characters), a picture address is kept only when it is https, ids and kinds are matched
// against fixed patterns, and anything that does not fit is dropped rather than shown. Nothing in this file
// adds a kit: Add is the install path's own card (communityInstall.js), pressed by the person.

export const LIBRARY_KINDS = [
	{ id: 'scene', label: 'Scenes' },
	{ id: 'system', label: 'Systems' },
	{ id: 'node', label: 'Nodes' }
];
/** Recent and Featured only, until counters that are hard to game exist. The first is the default. */
export const LIBRARY_SORTS = [
	{ id: 'recent', label: 'Recent' },
	{ id: 'featured', label: 'Featured' }
];
export const REPORT_REASONS = [
	{ id: 'spam', label: 'Spam' },
	{ id: 'nsfw', label: 'Not safe for work' },
	{ id: 'stolen', label: 'Stolen' },
	{ id: 'illegal', label: 'Illegal' },
	{ id: 'malicious', label: 'Harmful code' },
	{ id: 'other', label: 'Other' }
];
export const REPORT_TEXT_MAX = 500;
const LICENSES = ['CC0-1.0', 'CC-BY-4.0', 'MIT'];
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const VERSION = /^\d{1,6}\.\d{1,6}\.\d{1,6}$/;
// bidi controls, zero-width characters, other controls: they can make a name read as something else
const HIDDEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\uFFF9-\uFFFB]/g;

/** A field as plain text: a string, control characters out, one line unless `lines`, capped.
 * @param {unknown} v @param {number} max @param {boolean} [lines] */
export function plainText(v, max, lines = false) {
	if (typeof v !== 'string') return '';
	const s = v.replace(/\r\n?/g, '\n').replace(HIDDEN, '');
	return (lines ? s : s.replace(/\s+/g, ' ')).trim().slice(0, max);
}

/** A picture address a listing may show: https, read through new URL(), no sign-in part. @param {unknown} v */
export function pictureUrl(v) {
	if (typeof v !== 'string' || v.length > 2000 || !/^https:\/\//i.test(v)) return '';
	try {
		const u = new URL(v);
		return u.protocol === 'https:' && u.hostname && !u.username && !u.password ? u.href : '';
	} catch {
		return '';
	}
}

/** @param {unknown} v */
const idOf = (v) => (typeof v === 'string' && ID.test(v) ? v : '');
/** @param {unknown} v */
const versionOf = (v) => (typeof v === 'string' && VERSION.test(v) ? v : '');
/** @param {unknown} v */
const licenseOf = (v) => (typeof v === 'string' && LICENSES.includes(v) ? v : '');
/** @param {unknown} v */
const handleOf = (v) => (typeof v === 'string' && /^[a-z0-9][a-z0-9_-]{0,39}$/i.test(v.replace(/^@/, '')) ? v.replace(/^@/, '') : '');
/** @param {unknown} v */
const tagsOf = (v) =>
	(Array.isArray(v) ? v : [])
		.map((t) => plainText(t, 24))
		.filter(Boolean)
		.slice(0, 6);
/** @param {unknown} v @returns {string} a day like 2026-11-03, or '' */
const dayOf = (v) => {
	const m = typeof v === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(v) : null;
	return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
};
/** @param {unknown} v */
const countOf = (v) => (Array.isArray(v) ? v.length : Number.isFinite(v) && Number(v) > 0 ? Math.min(Math.floor(Number(v)), 1e9) : 0);

/**
 * One search row -> a card, or null when it has no usable id, kind or name.
 * @param {any} raw
 */
export function libraryRow(raw) {
	if (!raw || typeof raw !== 'object') return null;
	const id = idOf(raw.id);
	const kind = LIBRARY_KINDS.some((k) => k.id === raw.kind) ? String(raw.kind) : '';
	const title = plainText(raw.title, 80);
	if (!id || !kind || !title) return null;
	return {
		id,
		kind,
		title,
		summary: plainText(raw.summary, 200),
		handle: handleOf(raw.handle),
		tags: tagsOf(raw.tags),
		thumb: pictureUrl(raw.thumb),
		license: licenseOf(raw.license),
		version: versionOf(raw.version),
		featured: raw.featured === true,
		official: raw.official === true
	};
}

/**
 * What is inside a version, from its manifest. Counts only; the install path recomputes them from the files
 * before its card, so this line is for reading, never a promise.
 * @param {any} manifest
 */
export function kitContents(manifest) {
	const c = manifest && typeof manifest === 'object' && manifest.contents && typeof manifest.contents === 'object' ? manifest.contents : {};
	const assets = Array.isArray(c.assets) ? c.assets : [];
	const mods = manifest?.needs && Array.isArray(manifest.needs.modules) ? manifest.needs.modules : [];
	return {
		nodes: countOf(c.nodes),
		panels: countOf(c.panels),
		objects: countOf(c.objects),
		assets: assets.length,
		bytes: assets.reduce((/** @type {number} */ n, /** @type {any} */ a) => n + (Number.isFinite(a?.bytes) && a.bytes > 0 ? a.bytes : 0), 0),
		needs: mods
			.map((/** @type {any} */ m) => ({ id: plainText(m?.id, 60), version: versionOf(m?.version) }))
			.filter((/** @type {any} */ m) => /^[a-z0-9][a-z0-9-]*$/.test(m.id))
			.slice(0, 20)
	};
}

/** @param {number} n */
export function sizeWords(n) {
	if (!(n > 0)) return '';
	if (n < 1024) return `${n} B`;
	if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
	return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

/** "4 code nodes, 2 panels with code, 12 objects, 3 files (2.1 MB)" (the install card's words), or ''.
 * @param {ReturnType<typeof kitContents>} c */
export function insideWords(c) {
	/** @param {number} n @param {string} one @param {string} many */
	const part = (n, one, many) => (n ? `${n} ${n === 1 ? one : many}` : '');
	const size = sizeWords(c.bytes);
	return [
		part(c.nodes, 'code node', 'code nodes'),
		part(c.panels, 'panel with code', 'panels with code'),
		part(c.objects, 'object', 'objects'),
		c.assets ? part(c.assets, 'file', 'files') + (size ? ` (${size})` : '') : ''
	]
		.filter(Boolean)
		.join(', ');
}

/** One version row of a listing, or null. @param {any} raw */
export function libraryVersion(raw) {
	if (!raw || typeof raw !== 'object') return null;
	const id = idOf(raw.id);
	const version = versionOf(raw.version);
	if (!id || !version) return null;
	return {
		id,
		version,
		day: dayOf(raw.created),
		license: licenseOf(raw.license),
		changes: plainText(raw.changes, 500, true),
		readme: typeof raw.readme === 'string' ? raw.readme.replace(HIDDEN, '').slice(0, 20000) : '',
		contents: kitContents(raw.manifest),
		yanked: raw.yanked === true
	};
}

/** Newest first by number (never by string: 1.10.0 is after 1.9.0). @param {string} a @param {string} b */
export function compareVersions(a, b) {
	const x = a.split('.').map(Number);
	const y = b.split('.').map(Number);
	for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (y[i] || 0) - (x[i] || 0);
	return 0;
}

/** A listing (provider.get) -> what the view shows, or null. @param {any} raw */
export function libraryListing(raw) {
	const row = libraryRow(raw);
	if (!row) return null;
	return {
		...row,
		joined: dayOf(raw.joined).slice(0, 7), // year and month, as the install card says it
		shots: (Array.isArray(raw.shots) ? raw.shots : []).map(pictureUrl).filter(Boolean).slice(0, 6),
		hold: raw.hold === true // under review: it can be read, not added
	};
}

/** What a reader can do with a kit of this kind, in button order. @param {string} kind */
export function kitActions(kind) {
	if (kind === 'node') return [{ as: 'mine', label: 'Add to My nodes' }, { as: 'scene', label: 'Add to scene' }];
	if (kind === 'system') return [{ as: 'scene', label: 'Add to scene' }, { as: 'open', label: 'Open' }];
	if (kind === 'scene') return [{ as: 'open', label: 'Open' }];
	return [];
}

/**
 * Ask the provider for one page of kits. Never throws: an error reads as {items: [], error: true}.
 * @param {any} provider @param {{q?: string, kind?: string, sort?: string, page?: number}} opts
 */
export async function searchLibrary(provider, opts = {}) {
	const kind = LIBRARY_KINDS.some((k) => k.id === opts.kind) ? opts.kind : '';
	const sort = LIBRARY_SORTS.some((s) => s.id === opts.sort) ? opts.sort : LIBRARY_SORTS[0].id;
	const page = Number.isInteger(opts.page) && Number(opts.page) > 0 ? Math.min(Number(opts.page), 500) : 1;
	const q = plainText(opts.q, 60).toLowerCase();
	try {
		const answer = await provider.search({ q, kind, sort, page });
		const rows = Array.isArray(answer) ? answer : Array.isArray(answer?.items) ? answer.items : [];
		const items = rows
			.slice(0, 60)
			.map(libraryRow)
			// the chip is a promise to the person: a row of another kind is not shown under it
			.filter((/** @type {any} */ r) => r && (!kind || r.kind === kind));
		return { items, more: !Array.isArray(answer) && answer?.more === true, error: false };
	} catch (e) {
		console.warn('library search failed:', e);
		return { items: [], more: false, error: true };
	}
}

/**
 * One listing with its versions (newest first; yanked ones stay readable, last). Never throws.
 * @param {any} provider @param {string} itemId
 */
export async function readListing(provider, itemId) {
	const id = idOf(itemId);
	if (!id) return { listing: null, versions: [], error: false };
	try {
		const [rawItem, rawVersions] = await Promise.all([provider.get(id), provider.versions(id)]);
		const listing = libraryListing(rawItem);
		// the answer must be the listing that was asked for
		if (!listing || listing.id !== id) return { listing: null, versions: [], error: false };
		const versions = (Array.isArray(rawVersions) ? rawVersions : [])
			.slice(0, 200)
			.map(libraryVersion)
			.filter(Boolean)
			.sort((/** @type {any} */ a, /** @type {any} */ b) => Number(a.yanked) - Number(b.yanked) || compareVersions(a.version, b.version));
		return { listing, versions, error: false };
	} catch (e) {
		console.warn('library listing failed:', e);
		return { listing: null, versions: [], error: true };
	}
}

/**
 * Send a report. The reason must be one of the list; the text is optional, plain and capped.
 * @param {any} provider @param {string} itemId @param {string} reason @param {string} text
 * @returns {Promise<{ok: boolean, text: string}>}
 */
export async function reportKit(provider, itemId, reason, text) {
	const id = idOf(itemId);
	if (!id || !REPORT_REASONS.some((r) => r.id === reason)) return { ok: false, text: 'Choose a reason first.' };
	if (typeof provider?.report !== 'function') return { ok: false, text: 'Reports are not available here.' };
	try {
		const answer = await provider.report(id, reason, plainText(text, REPORT_TEXT_MAX, true));
		if (answer && answer.ok === false) return { ok: false, text: plainText(answer.error, 160) || 'The report was not sent. Try again.' };
		return { ok: true, text: 'Report sent. Thank you.' };
	} catch (e) {
		console.warn('library report failed:', e);
		return { ok: false, text: 'The report was not sent. Try again.' };
	}
}
