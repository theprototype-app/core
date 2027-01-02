// Roadmap 107 (lane 107-ui-state, PERMISSIONS) — WHAT THE PERSON HAS LET EACH ASSISTANT DO ON THEIR SCREEN, as one list
// they can see and take back. A LEAF (svelte/store, safeStorage, the pure core): showTool.js keeps its answers here,
// Settings ▸ Privacy ▸ Assistant on your screen renders the list with Revoke, and ui_state reads it for the agent.
//
// The grants are show's three first-use kinds (panel / camera / code) and nothing else: the refused surfaces (sign-in,
// account, settings, consent, publishing, connected apps, payment) are not a kind, so no answer can ever grant them.
// Permissions are kept per app: every grant is (app, kind). Always = stored on THIS device (`show:grants`, app -> kinds);
// This time and No = this page, until it reloads. The in-app assistant is an app of its own ("The assistant"). Only the
// person's own buttons write a grant; no tool can.

import { writable } from 'svelte/store';
import { safeStorage, onOtherTab } from '../safeStorage';
import { sayRevoked, onRevoked } from '../tabRevokes.js';
import { grantsList } from './uiStateCore.js';
import { LOOK_GRANT_KINDS } from '../agent/confirmCore.js';
// 114: the Settings ▸ Privacy row of the `all` grant says Q1's words (one table, showCore)
export { ALLOW_ALL_WORDS } from './showCore.js';

/** show's first-use kinds (showCore.SHOW_KINDS; a unit test keeps them in step, this leaf imports neither), then 107b H1's
 * `undo` (history {press}: the person's own Undo / Redo, asked on its own question, never folded into show's), then
 * 107b P1's `play` (start and stop Play for you) and `press` (press game buttons for you), each its own question too;
 * `playcheck` (play {do: "check"}: its own question and its own Always, never covered by `play`'s);
 * 108's `read` (ui_tree: see the names and values of controls in your open panels, its own question too), then
 * 108 A1's `assistant` (give tasks to your Assistant: the connector's show {assistant}; its own question, never covered by
 * an older or a newer "Allow everything"), then 110's `prefs` (this device's own preferences: show {preference} and
 * set_quality ask it, ONE question of its own; the list of rows is prefsCore.PREFS and nothing else), then 113-consent's
 * `dialog` (show {action: "dialog"}: Save / Cancel on the app's own unsaved-changes questions), `chat` (post in the session's
 * Chat), `lock` (update_objects {lock}) and voice-to-agent's `agents` (show {say: {to}}: a task to an agent here), each its
 * own question (flag ai-together-3), then plan 99 K7's `modules` (load an OFFICIAL module a tool needs: showTool.gateOfficialModule,
 * its own question, never a module that is not official), then 114's `all`
 * ("allow everything", behind the flag ai-allow-all: show {preference, name: "all"} asks it on a card of its own; it
 * covers the ask-once rows and panel / camera / code, never the kinds above it that ask on their own; allowAll.js) */
export const GRANT_KINDS = /** @type {const} */ (['panel', 'camera', 'code', 'undo', 'play', 'press', 'playcheck', 'read', 'assistant', 'prefs', 'dialog', 'chat', 'lock', 'agents', 'modules', 'all']);
/** the kinds older builds stored as `show:allow:<kind>` (only these three ever were; a later kind is never moved over) */
const OLD_KINDS = ['panel', 'camera', 'code'];
/** 107b G1: every kind one answer can grant — the first-use kinds above, then the scene-wide look kinds (agent/confirmCore) */
export const ALL_GRANT_KINDS = /** @type {readonly string[]} */ ([...GRANT_KINDS, ...LOOK_GRANT_KINDS]);
const isKind = (/** @type {unknown} */ k) => typeof k === 'string' && ALL_GRANT_KINDS.includes(k);

/** 114: the flag's storage key ('on' = on; allowAll.js reads and writes it) */
export const ALLOW_ALL_FLAG_KEY = 'flag:ai-allow-all';
/** 114: the kinds "allow everything" stands in for (show's panel / camera / code and the preference rows): taking one of
 * them back takes "allow everything" back too, and its Settings switch reads On while it is held */
export const ALL_COVERED_KINDS = /** @type {readonly string[]} */ (['panel', 'camera', 'code', 'prefs']);

/** the device's Always grants: {app: kind[]} */
export const GRANTS_KEY = 'show:grants';
/** the per-kind keys older builds wrote (`show:allow:<kind>`), read once into GRANTS_KEY as Claude's */
const OLD_KEY = (/** @type {string} */ kind) => 'show:allow:' + kind;
/** the app those grants were given to */
export const OLD_GRANTS_APP = 'Claude';
/** most apps one device remembers */
const MAX_APPS = 20;

/** bumps on every change, so a list on screen re-reads */
export const grantsVersion = writable(0);
const bump = () => grantsVersion.update((n) => n + 1);

/** an app name as a key: what the line says, trimmed @param {unknown} app */
const appKey = (app) =>
	String(app ?? '')
		.trim()
		.slice(0, 40);

/** @returns {Record<string, string[]>} */
function readStore() {
	/** @type {Record<string, string[]>} */
	let store = {};
	try {
		const raw = safeStorage.getItem(GRANTS_KEY);
		const v = raw ? JSON.parse(raw) : {};
		if (v && typeof v === 'object' && !Array.isArray(v))
			for (const [app, kinds] of Object.entries(v)) {
				const k = Array.isArray(kinds) ? kinds.filter(isKind) : [];
				if (appKey(app) && k.length) store[appKey(app)] = [...new Set(k)];
			}
	} catch {
		store = {};
	}
	// the old per-kind keys: each Always becomes Claude's, and the key goes
	let moved = false;
	for (const kind of OLD_KINDS) {
		let old = null;
		try {
			old = safeStorage.getItem(OLD_KEY(kind));
		} catch {}
		if (old === null || old === undefined) continue;
		if (old === 'always')
			store[OLD_GRANTS_APP] = [...new Set([...(store[OLD_GRANTS_APP] ?? []), kind])];
		try {
			safeStorage.removeItem(OLD_KEY(kind));
		} catch {}
		moved = true;
	}
	if (moved) writeStore(store);
	return store;
}

/** @param {Record<string, string[]>} store */
function writeStore(store) {
	const kept = Object.fromEntries(
		Object.entries(store)
			.filter(([, k]) => k.length)
			.slice(-MAX_APPS)
	);
	try {
		if (Object.keys(kept).length) safeStorage.setItem(GRANTS_KEY, JSON.stringify(kept));
		else safeStorage.removeItem(GRANTS_KEY);
	} catch {}
}

/** this page's answers, `kind\napp` -> 'session' (This time) | 'no' — a Map that tells the list when it changes */
class AnswerMap extends Map {
	/** @param {string} k @param {string} v */
	set(k, v) {
		super.set(k, v);
		bump();
		return this;
	}
	/** @param {string} k */
	delete(k) {
		const had = super.delete(k);
		if (had) bump();
		return had;
	}
	clear() {
		super.clear();
		bump();
	}
}

/** @type {Map<string, string>} */
export const sessionAnswers = new AnswerMap();

/** is this kind stored as Always for this app on this device @param {string} kind @param {string} app */
export function alwaysAllowed(kind, app) {
	const k = appKey(app);
	return !!k && (readStore()[k] ?? []).includes(kind);
}

/** @param {string} kind @param {boolean} on @param {string} app */
export function setAlways(kind, on, app) {
	const k = appKey(app);
	if (!k || !isKind(kind)) return;
	const store = readStore();
	const had = store[k] ?? [];
	store[k] = on ? [...new Set([...had, kind])] : had.filter((x) => x !== kind);
	if (!store[k].length) delete store[k];
	writeStore(store);
	bump();
}

/** is this kind allowed for the rest of this page ("This session" / "This time"); `connection`: the asking call's own
 * connection, given for an app with no name of its own (each such app has its own answer)
 * @param {string} kind @param {string} app @param {string} [connection] */
export function sessionAllowed(kind, app, connection) {
	return sessionAnswers.get(kind + '\n' + appKey(app) + (connection ? '\n' + connection : '')) === 'session';
}

/** 107b G1: "This session" for a look kind (the person's own button only); `connection` as in sessionAllowed
 * @param {string} kind @param {string} app @param {string} [connection] */
export function allowForSession(kind, app, connection) {
	const k = appKey(app);
	if (!k || !isKind(kind)) return;
	sessionAnswers.set(kind + '\n' + k + (connection ? '\n' + connection : ''), 'session');
}

// ---------------------------------------------------------------- 107b G1: what the HOST let a guest's assistant do
// A guest's look question comes to the host (agent/confirmGate). "This session" on the host's card is kept HERE, keyed
// (kind, the guest's peer id): never Always (a peer id lasts one session), gone when that guest leaves or this page
// reloads, listed in Settings ▸ Privacy with Revoke like every other grant.

/** `kind\npeerId` -> the line Settings shows ("Ana's Claude") @type {Map<string, string>} */
const guestGrants = new Map();

/** @param {string} kind @param {string} peerId @param {string} label */
export function grantGuest(kind, peerId, label) {
	if (!isKind(kind) || !peerId) return;
	guestGrants.set(kind + '\n' + peerId, appKey(label) || 'A guest');
	bump();
}

/** @param {string} kind @param {string} peerId */
export function guestAllowed(kind, peerId) {
	return !!peerId && guestGrants.has(kind + '\n' + peerId);
}

/** a guest left: their grants go @param {string} peerId */
export function dropGuest(peerId) {
	let gone = false;
	for (const key of [...guestGrants.keys()])
		if (key.split('\n')[1] === peerId) {
			guestGrants.delete(key);
			gone = true;
		}
	if (gone) bump();
}

/** the list, for the person's Settings rows and the agent's ui_state */
export function showGrants() {
	/** @type {{kind: string, what: string, answer: 'always'|'this time'|'no', app: string, guest?: string}[]} */
	const list = grantsList([...ALL_GRANT_KINDS], readStore(), sessionAnswers.entries());
	for (const [key, app] of guestGrants) {
		const [kind, peerId] = key.split('\n');
		const row = grantsList([kind], {}, [[kind + '\n' + app, 'session']])[0];
		if (row) list.push({ ...row, guest: peerId });
	}
	return list;
}

/**
 * 114: is this kind allowed for this app through "allow everything" (Always or This session; only with the flag on)?
 * The Settings switch of a covered kind reads On then, so switching it off is what ends it. @param {string} kind @param {string} app
 */
export function heldByAll(kind, app) {
	const k = appKey(app);
	if (!k || !ALL_COVERED_KINDS.includes(kind)) return false;
	try {
		if (safeStorage.getItem(ALLOW_ALL_FLAG_KEY) !== 'on') return false;
	} catch {
		return false;
	}
	if (alwaysAllowed('all', k)) return true;
	for (const [key, value] of sessionAnswers) {
		const [kind2, a] = key.split('\n');
		if (kind2 === 'all' && a === k && value === 'session') return true;
	}
	return false;
}

/**
 * Take a grant back: this app's Always and This time for the kind (every app's when `app` is left out). A No stays a No.
 * 114: taking back a kind "allow everything" covers takes "allow everything" back as well (the person switched that
 * kind off: nothing may go on doing it without asking); the other kinds it covered ask again.
 * @param {string} kind @param {string} [app]
 */
export function revokeGrant(kind, app) {
	if (ALL_COVERED_KINDS.includes(kind)) revokeGrant('all', app);
	const store = readStore();
	for (const a of Object.keys(store)) if (!app || a === appKey(app)) setAlways(kind, false, a);
	endHere(kind, app);
	sayRevoked('grant', { kind, app });
}

/** this page's own part of a grant ends @param {string} kind @param {string} [app] */
function endHere(kind, app) {
	for (const [key, value] of [...sessionAnswers]) {
		const [k, a] = key.split('\n');
		if (k === kind && value === 'session' && (!app || a === appKey(app)))
			sessionAnswers.delete(key);
	}
	for (const [key, label] of [...guestGrants]) if (key.split('\n')[0] === kind && (!app || label === appKey(app))) guestGrants.delete(key);
	bump();
}

// one Revoke for every open tab, "This session" included; the stored answers are read fresh, the list looks again
onRevoked('grant', (what) => typeof what?.kind === 'string' && endHere(what.kind, what.app));

/** take every grant back */
export function revokeAllGrants() {
	for (const kind of ALL_GRANT_KINDS) revokeGrant(kind);
}

// ---------------------------------------------------------------- 108: the Guide marks switch, per app
// claude:9 ruling (29 Nov): guide marks and the show {point} ring ask NO question (a picture in the person's own tab that takes
// no clicks), but each app has a switch, "Guide marks", ON by default: off = marks and show {point} refuse and say so. An
// app's first marks (or ring) on this device show a one-time toast naming the switch. NOT a grant: kept apart from
// GRANTS_KEY, so no answer, "Allow everything" or "Revoke all" touches it; only the person's own switch writes it.

/** {app: {seen?: true, off?: true}} on this device */
export const MARKS_KEY = 'show:marks';

/** @returns {Record<string, {seen?: boolean, off?: boolean}>} */
function readMarks() {
	/** @type {Record<string, {seen?: boolean, off?: boolean}>} */
	const out = {};
	try {
		const raw = safeStorage.getItem(MARKS_KEY);
		const v = raw ? JSON.parse(raw) : {};
		if (v && typeof v === 'object' && !Array.isArray(v))
			for (const [app, row] of Object.entries(v)) {
				const k = appKey(app);
				if (!k || !row || typeof row !== 'object') continue;
				out[k] = { ...(row.seen === true ? { seen: true } : {}), ...(row.off === true ? { off: true } : {}) };
			}
	} catch {}
	return out;
}

/** @param {Record<string, {seen?: boolean, off?: boolean}>} rows */
function writeMarks(rows) {
	const kept = Object.fromEntries(Object.entries(rows).slice(-MAX_APPS));
	try {
		if (Object.keys(kept).length) safeStorage.setItem(MARKS_KEY, JSON.stringify(kept));
		else safeStorage.removeItem(MARKS_KEY);
	} catch {}
}

/** may this app draw guide marks and show {point} rings here (the switch; on unless the person turned it off) @param {string} app */
export function marksEnabled(app) {
	const k = appKey(app);
	return !!k && !readMarks()[k]?.off;
}

/** the person's own switch @param {string} app @param {boolean} on */
export function setMarksEnabled(app, on) {
	const k = appKey(app);
	if (!k) return;
	const rows = readMarks();
	const row = { ...(rows[k] ?? {}) };
	if (on) delete row.off;
	else row.off = true;
	rows[k] = row;
	writeMarks(rows);
	bump();
}

/** an app drew its first marks or ring here: true the first time only (the caller shows the toast once) @param {string} app */
export function firstMarks(app) {
	const k = appKey(app);
	if (!k) return false;
	const rows = readMarks();
	if (rows[k]?.seen) return false;
	rows[k] = { ...(rows[k] ?? {}), seen: true };
	writeMarks(rows);
	bump();
	return true;
}

/** the apps the switch list shows: Claude first, then every app that drew marks or was switched here */
export function marksApps() {
	const rows = readMarks();
	return [OLD_GRANTS_APP, ...Object.keys(rows).filter((a) => a !== OLD_GRANTS_APP)].map((app) => ({ app, on: !rows[app]?.off }));
}

/** the one-time toast's words @param {string} app */
export const marksToastText = (app) => (appKey(app) || 'The assistant') + ' can draw guide marks. Turn off in Settings ▸ Privacy.';

/** why marks are refused for this app, or null @param {string} app */
export function marksOffReason(app) {
	return marksEnabled(app)
		? null
		: 'the person turned Guide marks off for ' + (appKey(app) || 'this app') + ' in Settings ▸ Privacy: nothing is drawn on their screen. Describe where to look instead';
}

// another tab changed what is stored: the lists here look again
onOtherTab([GRANTS_KEY, MARKS_KEY, ALLOW_ALL_FLAG_KEY], bump);
