// Explorer downloads: who a file came from, which file types ask first, and the name written to disk.
// A LEAF (imports nothing), so the three rules are testable with no browser and no library.
//
// A Library record that arrived from another participant carries `sharedBy` ({id, name, account?}),
// written once when its bytes land and never cleared by Share / Unshare (those change `share` and
// `owner`, which say how the file is distributed NOW; `sharedBy` says where the bytes came from).

/**
 * File types that can run code when opened from disk. ONE list: the download ask reads it and nothing
 * else in the app keeps a copy.
 */
export const ACTIVE = Object.freeze([
	'html', 'htm', 'xhtml', 'svg', 'js', 'mjs', 'hta', 'exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'ps1', 'vbs',
	'lnk', 'url', 'desktop', 'app', 'command', 'sh', 'jar', 'apk', 'dmg', 'pkg'
]);

/** the longest name a download writes */
export const MAX_DOWNLOAD_NAME = 120;

// control characters (C0, DEL, C1), line and paragraph separators
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
// direction marks, embeddings, overrides and isolates: they reorder what a name LOOKS like
// ("cod\u202egnp.exe" reads "codexe.png"), plus the invisible characters that never belong in a name
const BIDI = /[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/g;
// what a file system reads as "another folder" or "another stream"
const SEPARATOR = /[\\/:]/g;
const TRAILING = /[. \u00a0]+$/;

/**
 * Text from another participant, safe to draw in one line: no control or direction characters, single
 * spaces, capped.
 * @param {any} text @param {number} [max] @returns {string}
 */
export function cleanLabel(text, max = 40) {
	const flat = String(text ?? '').replace(CONTROL, ' ').replace(BIDI, '').replace(/\s+/g, ' ').trim();
	const points = Array.from(flat);
	return points.length > max ? points.slice(0, max - 1).join('') + '\u2026' : flat;
}

/**
 * The name a download writes: no path separators, no control or direction characters, no trailing dots
 * or spaces, at most `max` characters. A long name keeps its extension (the stem is what is cut), so
 * cutting can never turn one file type into another.
 * @param {any} name @param {number} [max] @returns {string}
 */
export function cleanFileName(name, max = MAX_DOWNLOAD_NAME) {
	let out = String(name ?? '').replace(CONTROL, '').replace(BIDI, '').replace(SEPARATOR, '_').trim().replace(TRAILING, '');
	const points = Array.from(out);
	if (points.length > max) {
		const dot = points.lastIndexOf('.');
		const ext = dot > 0 && points.length - dot <= 17 ? points.slice(dot) : [];
		out = (points.slice(0, max - ext.length).join('').replace(TRAILING, '') + ext.join('')).replace(TRAILING, '');
	}
	return out || 'download';
}

/** the extension a name ends in, lower case, '' when it has none @param {any} name @returns {string} */
export function extensionOf(name) {
	const text = String(name ?? '');
	const dot = text.lastIndexOf('.');
	return dot < 0 ? '' : text.slice(dot + 1).toLowerCase();
}

/** does the name, as it would be written to disk, end in an ACTIVE type? @param {any} name @returns {boolean} */
export function isActiveName(name) {
	return ACTIVE.includes(extensionOf(cleanFileName(name)));
}

/**
 * Did this Library row come from another participant? `share: 'peer'` (and a derived remote row) is the
 * shared index saying so; `sharedBy` is the stamp written when bytes landed, which outlives an unshare.
 * @param {any} item @returns {boolean}
 */
export function fromPeer(item) {
	return !!item && (item.share === 'peer' || !!item.remoteItem || !!item.sharedBy);
}

/**
 * Who shared it: the row's owner while the file is still shared (it follows the index), else the stamp
 * from when its bytes arrived. null = our own file, or nobody was named.
 * @param {any} item @returns {{id?: string, name?: string, account?: string} | null}
 */
export function sharerOf(item) {
	if (!fromPeer(item)) return null;
	if ((item.share === 'peer' || item.remoteItem) && item.owner) return item.owner;
	return item.sharedBy ?? item.owner ?? null;
}

/** the sharer as plain text, '' when nobody was named @param {any} item @returns {string} */
export function sharerName(item) {
	const who = sharerOf(item);
	if (!who) return '';
	const id = cleanLabel(who.id, 64);
	return cleanLabel(who.account) || cleanLabel(who.name) || (id ? 'peer ' + id.slice(0, 4) : '');
}

/**
 * The stamp a landing record keeps: a small plain object, whatever the wire carried.
 * @param {any} owner the shared row's owner, when a row names the bytes
 * @param {any} [senderId] the participant the bytes came from
 * @param {any} [senderName] @returns {{id: string, name: string, account?: string} | null}
 */
export function sharerStamp(owner, senderId, senderName) {
	const from = owner && typeof owner === 'object' ? owner : null;
	const id = String(from?.id ?? senderId ?? '').slice(0, 128);
	const name = String(from?.name ?? (from ? '' : (senderName ?? ''))).slice(0, 80);
	const account = from?.account ? String(from.account).slice(0, 80) : '';
	if (!id && !name && !account) return null;
	return { id, name, ...(account ? { account } : {}) };
}

/**
 * A row from another participant that is stored as text although its name says another kind: the
 * receive rule would not accept it as that kind, so it is text here and stays text on disk.
 * @param {any} item @param {string | null | undefined} claimedKind what the NAME maps to (explorer `kindOf`)
 * @returns {boolean}
 */
export function keptAsText(item, claimedKind) {
	return fromPeer(item) && item.kind === 'text' && !!claimedKind && claimedKind !== 'text';
}

/**
 * The file name a download of this row writes. @param {any} item
 * @param {string | null | undefined} claimedKind what the NAME maps to (explorer `kindOf`) @returns {string}
 */
export function downloadName(item, claimedKind) {
	if (keptAsText(item, claimedKind)) return cleanFileName(item?.name, MAX_DOWNLOAD_NAME - 4) + '.txt';
	return cleanFileName(item?.name);
}

/**
 * Does downloading this row ask first? Only a file from another participant, and only when the name it
 * would be written under is an ACTIVE type. The person's own files never ask.
 * @param {any} item @param {string | null | undefined} claimedKind @returns {boolean}
 */
export function downloadAsks(item, claimedKind) {
	return fromPeer(item) && isActiveName(downloadName(item, claimedKind));
}

/** the question, for one file @param {any} item @returns {string} */
export function downloadQuestion(item) {
	return (sharerName(item) || 'Another participant') + ' shared this file. Files of this kind can run code when opened. Download it anyway?';
}

/**
 * The question for a selection saved as one .zip. @param {any[]} asking the rows that ask
 * @returns {string}
 */
export function downloadQuestionMany(asking) {
	if (asking.length === 1) return downloadQuestion(asking[0]);
	const names = [...new Set(asking.map((item) => sharerName(item)).filter(Boolean))];
	const who = names.length === 1 ? names[0] : 'Other participants';
	return who + ' shared ' + asking.length + ' of these files. Files of this kind can run code when opened. Download them anyway?';
}
