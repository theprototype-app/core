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
const SHIPPED_KEY = 'codeAppShipped';
const KIT_KEY = 'codeKits';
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

/** @param {string} [key] @returns {string[]} */
function read(key = KEY) {
	try {
		const v = JSON.parse(safeStorage.getItem(key) ?? '[]');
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
		if (e.key === SHIPPED_KEY || e.key === null) shipped = new Set(read(SHIPPED_KEY));
		// a kit added in another tab is this device's kit: known here before this page's next write
		if (e.key === KIT_KEY || e.key === null) kits = readKits();
	});
}

/** starter texts the app itself ships (a new behaviour's code, a new HUD element's code): made here on every device */
const appCode = new Set();
/** code inside the scenes the app itself ships (templates, games), met on this device: the app's own content,
 * asked BEFORE the kit table, so a kit that carries a template's text cannot move it into its slot @type {Set<string>} */
let shipped = new Set(read(SHIPPED_KEY));
/** a text the app cut from another (a code node's runnable body): its source's hash. Page memory. The body has
 * the origin its source has NOW, so a kit added after the cut takes the body with it. @type {Map<string, Set<string>>} */
const derivedOf = new Map();
const DERIVED_SOURCES = 8;
const DERIVED_CAP = 4000;
/** the app's own text, on every question */
const isApp = (/** @type {string} */ h) => appCode.has(h) || shipped.has(h);
/** the installed kit a hash belongs to: its own record, else its source's (never through the app's own text) @param {string} h */
function kitFor(h) {
	const own = kits.get(h);
	if (own) return own;
	// any source that is a kit's makes the body that kit's: a second text with the same body cannot take it out
	for (const src of derivedOf.get(h) ?? []) {
		const k = !isApp(src) && kits.get(src);
		if (k) return k;
	}
	return null;
}
/** on the list or cut from a listed text, and no kit's @param {string} h */
function listedHere(h) {
	if (kitFor(h)) return false;
	if (here.has(h)) return true;
	for (const src of derivedOf.get(h) ?? []) if (isApp(src) || here.has(src)) return true;
	return false;
}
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
	const src = codeHash(source);
	if (!h || !src || h === src) return;
	// asked through its source from now on (made here, a kit's, or neither): nothing is copied, so the answer
	// follows the source when a kit is added later
	const known = (/** @type {string} */ x) => kits.has(x) || here.has(x) || isApp(x);
	let from = derivedOf.get(h);
	if (!from) {
		if (derivedOf.size >= DERIVED_CAP) {
			// room is made from bodies of unknown texts only: a flood of them never pushes out a kit's or the person's
			let gone = '';
			for (const [b, set] of derivedOf) {
				if (![...set].some(known)) {
					gone = b;
					break;
				}
			}
			if (!gone) return;
			derivedOf.delete(gone);
		}
		derivedOf.set(h, (from = new Set()));
	}
	if (from.has(src)) return;
	if (from.size >= DERIVED_SOURCES) {
		if (!known(src)) return;
		const drop = [...from].find((x) => !known(x));
		if (!drop) return;
		from.delete(drop);
	}
	from.add(src);
}

/** was this code made on this device? Empty code counts as made here (nothing runs). @param {unknown} code */
export function isMadeHere(code) {
	const h = codeHash(code);
	if (!h || trustAll || isApp(h)) return true;
	// a text an installed kit recorded is that kit's, whatever the list says (a hash listed before the Add)
	return listedHere(h);
}

/**
 * 'here' or 'foreign' for a code text about to run or be shown. A foreign answer is remembered for this
 * page, so the same text cannot be promoted by a save that changes nothing.
 * @param {unknown} code @returns {'here' | 'foreign'}
 */
export function originOf(code) {
	const h = codeHash(code);
	if (h && denied.has(h)) return 'foreign';
	if (!h || trustAll || isApp(h)) return 'here';
	// the kit table is asked BEFORE the list: a kit's text runs in the kit's slot even when its hash was
	// put on the list earlier (an AI write, a save) and the kit was added after
	if (listedHere(h)) return 'here';
	seenForeign.add(h);
	metOthers();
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
	if (!h || isApp(h)) return true;
	// a kit's text stays the kit's: saving it unchanged (or an AI copying it) never makes it the person's
	if (kitFor(h)) return false;
	if (here.has(h)) return true;
	if (seenForeign.has(h)) return false;
	if (opts.ai && aiMetOthers()) return false;
	if (opts.prev !== undefined && opts.prev !== null && codeHash(opts.prev) === h) return false; // unchanged and not on the list
	const next = [...read().filter((x) => x !== h), h].slice(-CAP);
	here = new Set(next);
	safeStorage.setItem(KEY, JSON.stringify(next));
	return true;
}

// The AI app's conversation outlives a reload of this tab, so "this tab met other people's code or text" is kept
// for the tab (sessionStorage), not only for the page. Another tab of the same browser is not covered.
const MET_KEY = 'codeAiMetOthers';
const tabStore = () => {
	try {
		return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
	} catch {
		return null;
	}
};
const readMet = () => {
	try {
		return tabStore()?.getItem(MET_KEY) === '1';
	} catch {
		return false;
	}
};
/** this tab met code by other people or handed its AI their text (library listings and readmes) */
let othersText = readMet();
function metOthers() {
	if (othersText) return;
	othersText = true;
	try {
		tabStore()?.setItem(MET_KEY, '1');
	} catch {
		// page memory only
	}
}
/** The connected AI was given text by other people on this page; its later code writes are not marked. */
export function noteOthersText() {
	metOthers();
}

/** has this tab met code or library text by other people? What its AI writes from then on is not marked. */
export const aiMetOthers = () => othersText || seenForeign.size > 0;

/**
 * Code that arrived on this page (a scene opened or joined, a peer's snapshot), before any of it runs: every
 * text not made here is remembered as foreign, so a text that never compiles (a node switched off) cannot be
 * promoted by sending it back unchanged, and an AI write after it is not marked. @param {unknown[]} texts
 */
export function noteArrivedCode(texts) {
	for (const t of Array.isArray(texts) ? texts.slice(0, ARRIVED_TEXTS) : []) if (typeof t === 'string') originOf(t);
}

/** an arriving scene is walked further than a kit may hold: padding in front cannot keep a later text from being met */
export const ARRIVED_TEXTS = 20000;
/** how deep and how many: the depth is the kit bundle check's own limit, so a checked kit never reaches it */
const WALK_DEPTH = 200;
const WALK_TEXTS = 2000;
/**
 * Every non-empty `code` text inside plain data. Empty texts are not counted (they run nothing and must not
 * use up the count). `capped` says the walk stopped early (too deep, too many): the list is then NOT the
 * whole of the data's code, and a caller that records or shows "all the code" must refuse.
 * A `code` that is a list or an object is read as the runtimes read it, as String(code),
 * and sets `capped` too: no honest data holds one, so a recording caller refuses it.
 * @param {unknown} payload @param {number} [max] @returns {{texts: string[], capped: boolean}}
 */
export function codeTextsOf(payload, max = WALK_TEXTS) {
	/** @type {string[]} */
	const texts = [];
	let capped = false;
	/** @param {unknown} v @param {number} depth */
	const walk = (v, depth) => {
		if (!v || typeof v !== 'object' || capped) return;
		// number data (geometry, samples) holds no text
		if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return;
		if (depth > WALK_DEPTH) return void (capped = true);
		if (Array.isArray(v)) {
			if (typeof v[0] === 'number' && typeof v[v.length - 1] === 'number' && v.every((x) => typeof x !== 'object' || x === null)) return;
			for (const x of v) walk(x, depth + 1);
			return;
		}
		for (const [k, x] of Object.entries(v)) {
			if (k === 'code' && x !== null && x !== undefined) {
				let text = '';
				if (typeof x === 'string') text = x;
				else if (typeof x !== 'object') continue; // a number or a flag is no script
				else {
					// the runtimes run String(code): what they would run is what is taken
					try {
						text = String(x);
					} catch {
						text = '';
					}
					capped = true;
				}
				if (!text.trim()) continue;
				if (texts.length >= max) return void (capped = true);
				texts.push(text);
			} else walk(x, depth + 1);
		}
	};
	walk(payload, 0);
	return { texts, capped };
}
/** every non-empty `code` text inside plain data (depth and count capped: codeTextsOf says when) @param {unknown} payload @returns {string[]} */
export const codeTextsIn = (payload) => codeTextsOf(payload).texts;

/**
 * A scene the app itself ships (a template or game from the app's own index, never a community or
 * gallery scene, a play link or a file): every `code` text inside counts as made here, as the app's
 * own content. Walks plain data only, depth and count capped. @param {unknown} payload @returns {number} texts marked
 */
export function markAppShipped(payload) {
	const found = codeTextsIn(payload);
	const fresh = found.map((c) => codeHash(c)).filter((h) => h && !shipped.has(h));
	if (!fresh.length) return 0;
	for (const h of fresh) seenForeign.delete(h);
	const added = new Set(fresh);
	const next = [...read(SHIPPED_KEY).filter((x) => !added.has(x)), ...added].slice(-CAP);
	shipped = new Set(next);
	safeStorage.setItem(SHIPPED_KEY, JSON.stringify(next));
	return added.size;
}

// ---- kit code: which installed kit a foreign text belongs to (its own runtime, storage and reach) ----
// Recorded on THIS device when the person presses Add on a kit's card (communityInstall), from the
// hashes of the texts that were checked against the kit's digest. Never from a tag: a `from` tag travels
// with any code and decides nothing. Code met elsewhere (a peer, a file) with the same text is the same
// text, so it shares that kit's slot; code with no record runs in the shared 'elsewhere' slot.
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
	// another tab may have added a kit since this page read the table: its rows are kept
	for (const [h, k] of readKits()) if (!kits.has(h)) kits.set(h, k);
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
	// a text cut from a kit's text (a code node's runnable body) is that kit's code too
	return (h && kitFor(h)) || null;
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
		try {
			tabStore()?.removeItem(MET_KEY);
		} catch {}
		denied.clear();
		memo.clear();
		safeStorage.removeItem(KEY);
		kits = new Map();
		safeStorage.removeItem(KIT_KEY);
		shipped = new Set();
		safeStorage.removeItem(SHIPPED_KEY);
		derivedOf.clear();
	},
	/** re-read the stored list, as a new page would */
	reload() {
		here = new Set(read());
		shipped = new Set(read(SHIPPED_KEY));
		kits = readKits();
		derivedOf.clear();
		seenForeign.clear();
		othersText = readMet();
	}
};
