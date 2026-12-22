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
	if (h && isDenied(source)) denied.add(h);
	if (h && isMadeHere(source)) appCode.add(h);
	// a kit's runnable body is that kit's code too (page memory: the source's record is the stored one)
	const kit = h ? kitOfCode(source) : null;
	if (kit && !kits.has(h)) kits.set(h, kit);
}

/** was this code made on this device? Empty code counts as made here (nothing runs). @param {unknown} code */
export function isMadeHere(code) {
	const h = codeHash(code);
	if (!h || trustAll || appCode.has(h)) return true;
	// a text an installed kit recorded is that kit's, whatever the list says (a hash listed before the Add)
	return !kits.has(h) && here.has(h);
}

/**
 * 'here' or 'foreign' for a code text about to run or be shown. A foreign answer is remembered for this
 * page, so the same text cannot be promoted by a save that changes nothing.
 * @param {unknown} code @returns {'here' | 'foreign'}
 */
export function originOf(code) {
	const h = codeHash(code);
	if (h && denied.has(h)) return 'foreign';
	if (!h || trustAll || appCode.has(h)) return 'here';
	// the kit table is asked BEFORE the list: a kit's text runs in the kit's slot even when its hash was
	// put on the list earlier (an AI write, a save) and the kit was added after
	if (!kits.has(h) && here.has(h)) return 'here';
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
 *
 * `ai`: the write is the connected AI's, not the person's hands. An AI can be led by text it read, so its
 * writes are marked only on a page that has met no code or library text by other people: otherwise a
 * changed copy of their code would become the person's own. Unmarked code still runs, with the foreign
 * verdicts; the person makes it theirs by editing and saving it in the editor.
 * @param {unknown} code @param {{prev?: unknown, ai?: boolean}} [opts] @returns {boolean} true when the code now counts as made here
 */
export function markMadeHere(code, opts = {}) {
	const h = codeHash(code);
	if (!h) return true;
	// a kit's text stays the kit's: saving it unchanged (or an AI copying it) never makes it the person's
	if (kits.has(h)) return false;
	if (here.has(h)) return true;
	if (seenForeign.has(h)) return false;
	if (opts.ai && (othersText || seenForeign.size > 0)) return false;
	if (opts.prev !== undefined && opts.prev !== null && codeHash(opts.prev) === h) return false; // unchanged and not on the list
	const next = [...read().filter((x) => x !== h), h].slice(-CAP);
	here = new Set(next);
	safeStorage.setItem(KEY, JSON.stringify(next));
	return true;
}

/** this page handed its AI text by other people (library listings and readmes): page memory */
let othersText = false;
/** The connected AI was given text by other people on this page; its later code writes are not marked. */
export function noteOthersText() {
	othersText = true;
}

/**
 * Code that arrived on this page (a scene opened or joined, a peer's snapshot), before any of it runs: every
 * text not made here is remembered as foreign, so a text that never compiles (a node switched off) cannot be
 * promoted by sending it back unchanged, and an AI write after it is not marked. @param {unknown[]} texts
 */
export function noteArrivedCode(texts) {
	for (const t of Array.isArray(texts) ? texts.slice(0, 2000) : []) if (typeof t === 'string') originOf(t);
}

/** every `code` text inside plain data (depth and count capped) @param {unknown} payload @returns {string[]} */
export function codeTextsIn(payload) {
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
	return found;
}

/**
 * A scene the app itself ships (a template or game from the app's own index, never a community or
 * gallery scene, a play link or a file): every `code` text inside counts as made here, as the app's
 * own content. Walks plain data only, depth and count capped. @param {unknown} payload @returns {number} texts marked
 */
export function markAppShipped(payload) {
	const found = codeTextsIn(payload);
	const fresh = found.map((c) => codeHash(c)).filter((h) => h && !here.has(h));
	if (!fresh.length) return 0;
	for (const h of fresh) seenForeign.delete(h);
	const added = new Set(fresh);
	const next = [...read().filter((x) => !added.has(x)), ...added].slice(-CAP);
	here = new Set(next);
	safeStorage.setItem(KEY, JSON.stringify(next));
	return added.size;
}

// ---- kit code: which installed kit a foreign text belongs to (its own runtime, storage and reach) ----
// Recorded on THIS device when the person presses Add on a kit's card (communityInstall), from the
// hashes of the texts that were checked against the kit's digest. Never from a tag: a `from` tag travels
// with any code and decides nothing. Code met elsewhere (a peer, a file) with the same text is the same
// text, so it shares that kit's slot; code with no record runs in the shared 'elsewhere' slot.
const KIT_KEY = 'codeKits';
const KIT_CAP = 4000;
/** code texts one kit may record: the install refuses a kit with more, so none of its code runs unrecorded */
export const KIT_TEXTS = 400;
const ITEM = /^[A-Za-z0-9_-]{1,64}$/;

/** @returns {Map<string, {item: string, name: string}>} */
function readKits() {
	/** @type {Map<string, {item: string, name: string}>} */
	const out = new Map();
	try {
		const v = JSON.parse(safeStorage.getItem(KIT_KEY) ?? '[]');
		if (!Array.isArray(v)) return out;
		for (const row of v.slice(-KIT_CAP)) {
			if (!Array.isArray(row) || typeof row[0] !== 'string' || !HASH.test(row[0]) || typeof row[1] !== 'string' || !ITEM.test(row[1])) continue;
			out.set(row[0], { item: row[1], name: String(row[2] ?? '').slice(0, 60) });
		}
	} catch {
		// a broken record = no kit keys: the code runs in the shared foreign slot
	}
	return out;
}
let kits = readKits();

/**
 * The person pressed Add on a kit: its checked code texts belong to that kit on this device. Never call
 * this from a peer message, a file or scene load. @param {unknown[]} texts @param {string} item @param {string} name
 * @returns {number} texts recorded
 */
export function noteKitCode(texts, item, name) {
	if (typeof item !== 'string' || !item) return 0;
	// an id outside the plain shape still gets its own slot (by its hash); its group then matches no tag, so
	// that kit's code reaches nothing: closed, never the shared slot's scene-wide reach
	if (!ITEM.test(item)) item = 'x' + sha256HexSync(item).slice(0, 24);
	const label = String(name ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 60);
	let n = 0;
	for (const t of (Array.isArray(texts) ? texts : []).slice(0, KIT_TEXTS)) {
		const h = codeHash(t);
		if (!h) continue;
		// the first kit to bring a text keeps it: a later kit shipping the same text never moves it (or its
		// storage) into its own slot
		const had = kits.get(h);
		if (had && had.item !== item) continue;
		kits.set(h, { item, name: label });
		n++;
	}
	if (!n) return 0;
	// eviction takes whole kits, the least recently added first, never single texts of a kit
	const order = [...new Set([...kits.values()].map((k) => k.item).filter((i) => i !== item)), item];
	while (kits.size > KIT_CAP && order.length > 1) {
		const gone = order.shift();
		for (const [h, k] of [...kits]) if (k.item === gone) kits.delete(h);
	}
	const rows = [...kits].map(([h, k]) => [h, k.item, k.name]);
	safeStorage.setItem(KIT_KEY, JSON.stringify(rows));
	return n;
}

/** the installed kit a code text belongs to on this device, else null @param {unknown} code */
export function kitOfCode(code) {
	const h = codeHash(code);
	return (h && kits.get(h)) || null;
}

/**
 * The foreign slot a code text runs in: its kit's own ('kit:<item>') when this device installed it, else
 * the shared one. @param {unknown} code @returns {{key: string, name: string, item: string | null}}
 */
export function foreignKeyOf(code) {
	const kit = kitOfCode(code);
	// 116 moderation: removed code that is no installed kit's runs (never, until Keep running) in its own slot
	if (!kit && isDenied(code)) return { key: 'removed', name: 'Removed code', item: null };
	return kit ? { key: 'kit:' + kit.item, name: kit.name || 'A community kit', item: kit.item } : { key: 'elsewhere', name: '', item: null };
}

/** 116 moderation (SR M9): code the community library took down, by list hash (page memory) @type {Set<string>} */
const denied = new Set();
/** @param {Iterable<unknown>} codes */
export function denyCodes(codes) {
	for (const c of codes) {
		const h = codeHash(c);
		if (h) denied.add(h);
	}
}
/** @param {unknown} code */
export const isDenied = (code) => {
	const h = codeHash(code);
	return !!h && denied.has(h);
};
/** Keep running (editor only) */
export const clearDenied = () => denied.clear();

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
		othersText = false;
		denied.clear();
		memo.clear();
		safeStorage.removeItem(KEY);
		kits = new Map();
		safeStorage.removeItem(KIT_KEY);
	},
	/** re-read the stored list, as a new page would */
	reload() {
		here = new Set(read());
		kits = readKits();
		seenForeign.clear();
		othersText = false;
	}
};
