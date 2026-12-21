// 116 (community library): WHICH CODE WAS MADE ON THIS DEVICE. Trust is decided here, on the receiving
// device, never by a tag that travels with the code. The list holds hashes of code text (Script and code
// nodes, library entries, behaviours, HUD code) that this person wrote or saved in this browser, or that
// their own connected AI wrote here. Code whose hash is not on the list is FOREIGN, wherever it came from
// (a kit, a peer's edit, an opened file, a play link) and whatever `from` tag it carries: it runs with the
// foreign verdicts of capabilities.js and its own budget.
//
// The list is per device: never synced, never saved into a scene, never packed into a kit. Its model is the
// scene panels' "mine" list (scenePanels.js), which keeps its own key and its own Allow.
//
// WHAT PUTS A HASH ON THE LIST: a local save of text the person (or their own AI) changed. Saving foreign
// text unchanged does not: a kit's code stays foreign after Add, and a copy stays foreign until it is
// edited and saved.

import { safeStorage } from '../safeStorage';
import { sha256HexSync } from '../inviteCore.js';

const KEY = 'codeMadeHere';
/** newest kept; an evicted hash only makes old code of the person's own run with the foreign budget */
const CAP = 4000;
const HASH_CHARS = 32;

/** the text a hash is over: LF, no BOM, no trailing blank lines @param {unknown} code */
const canonical = (code) =>
	String(code ?? '')
		.replace(/^\uFEFF/, '')
		.replace(/\r\n?/g, '\n')
		.replace(/\s+$/, '');

/** @type {Map<string, string>} text -> hash, for the texts this page has seen (a compile asks every time) */
const memo = new Map();
const MEMO_CAP = 2000;

/** the list hash of a code text ('' for empty code: nothing would run) @param {unknown} code */
export function codeHash(code) {
	const text = typeof code === 'string' ? code : String(code ?? '');
	const hit = memo.get(text);
	if (hit !== undefined) return hit;
	const canon = canonical(text);
	const h = canon ? 'c' + sha256HexSync(canon).slice(0, HASH_CHARS) : '';
	if (memo.size >= MEMO_CAP) memo.clear();
	memo.set(text, h);
	return h;
}

const HASH = /^c[0-9a-f]{32}$/;

/** @returns {string[]} */
function read() {
	try {
		const v = JSON.parse(safeStorage.getItem(KEY) ?? '[]');
		return Array.isArray(v) ? v.filter((h) => typeof h === 'string' && HASH.test(h)).slice(-CAP) : [];
	} catch {
		return [];
	}
}

/** @type {Set<string>} */
let here = new Set(read());
/** hashes this page ran or showed as foreign: text that was foreign cannot be marked by saving it again @type {Set<string>} */
const seenForeign = new Set();

if (typeof window !== 'undefined') {
	// another tab of the same browser saved code: its list is this device's list
	window.addEventListener('storage', (e) => {
		if (e.key === KEY || e.key === null) here = new Set(read());
	});
}

/** starter texts the app itself ships (a new behaviour's code, a new HUD element's code): made here on every device */
const appCode = new Set();
/** unit tests of the guests that predate the list: every text counts as made here (madeHereDebug.trustAll) */
let trustAll = false;

/** The app's own starter text, registered by the module that ships it. @param {string} code */
export function registerAppCode(code) {
	const h = codeHash(code);
	if (h) appCode.add(h);
}

/**
 * A text the app derives from another (a code node's runnable body cut from its module text) has the
 * origin of its source: made here only when the source is. Page memory, never stored.
 * @param {string} derived @param {string} source
 */
export function deriveOrigin(derived, source) {
	const h = codeHash(derived);
	if (h && isMadeHere(source)) appCode.add(h);
}

/** was this code made on this device? Empty code counts as made here (nothing runs). @param {unknown} code */
export function isMadeHere(code) {
	const h = codeHash(code);
	return !h || trustAll || here.has(h) || appCode.has(h);
}

/**
 * 'here' or 'foreign' for a code text about to run or be shown. A foreign answer is remembered for this
 * page, so the same text cannot be promoted by a save that changes nothing.
 * @param {unknown} code @returns {'here' | 'foreign'}
 */
export function originOf(code) {
	const h = codeHash(code);
	if (!h || trustAll || here.has(h) || appCode.has(h)) return 'here';
	seenForeign.add(h);
	return 'foreign';
}

/**
 * A LOCAL write: the person saved this text in an editor here, or their own AI wrote it here. Never call
 * this from a peer message, a file or scene load, an import or a kit install.
 *
 * `prev` is the text the write replaces (when there is one). The hash goes on the list unless the text is
 * foreign text saved unchanged: the same as `prev` when `prev` was not made here, or a text this page
 * already met as foreign.
 * @param {unknown} code @param {{prev?: unknown}} [opts] @returns {boolean} true when the code now counts as made here
 */
export function markMadeHere(code, opts = {}) {
	const h = codeHash(code);
	if (!h) return true;
	if (here.has(h)) return true;
	if (seenForeign.has(h)) return false;
	if (opts.prev !== undefined && opts.prev !== null && codeHash(opts.prev) === h) return false; // unchanged and not on the list
	const next = [...read().filter((x) => x !== h), h].slice(-CAP);
	here = new Set(next);
	safeStorage.setItem(KEY, JSON.stringify(next));
	return true;
}

/**
 * A scene the app itself ships (a template or game from the app's own index, never a community or
 * gallery scene, a play link or a file): every `code` text inside counts as made here, as the app's
 * own content. Walks plain data only, depth and count capped. @param {unknown} payload @returns {number} texts marked
 */
export function markAppShipped(payload) {
	/** @type {string[]} */
	const found = [];
	/** @param {unknown} v @param {number} depth */
	const walk = (v, depth) => {
		if (!v || typeof v !== 'object' || depth > 12 || found.length >= 2000) return;
		if (Array.isArray(v)) {
			for (const x of v) walk(x, depth + 1);
			return;
		}
		for (const [k, x] of Object.entries(v)) {
			if (k === 'code' && typeof x === 'string') found.push(x);
			else walk(x, depth + 1);
		}
	};
	walk(payload, 0);
	const fresh = found.map((c) => codeHash(c)).filter((h) => h && !here.has(h));
	if (!fresh.length) return 0;
	for (const h of fresh) seenForeign.delete(h);
	const added = new Set(fresh);
	const next = [...read().filter((x) => !added.has(x)), ...added].slice(-CAP);
	here = new Set(next);
	safeStorage.setItem(KEY, JSON.stringify(next));
	return added.size;
}

/** tests and the debug facade only */
export const madeHereDebug = {
	KEY,
	CAP,
	list: () => [...here],
	/** @param {boolean} on */
	trustAll(on) {
		trustAll = on === true;
	},
	seenForeign: () => [...seenForeign],
	/** forget everything (this page and the stored list) */
	reset() {
		here = new Set();
		trustAll = false;
		seenForeign.clear();
		memo.clear();
		safeStorage.removeItem(KEY);
	},
	/** re-read the stored list, as a new page would */
	reload() {
		here = new Set(read());
		seenForeign.clear();
	}
};
