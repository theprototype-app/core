// Roadmap 114 (lane 114-allow-all) — "ALLOW EVERYTHING": ONE QUESTION FOR THE ASK-ONCE ROWS AND SHOW'S KINDS.
// A LEAF (svelte/store, safeStorage, prefsCore): showTool asks it (show {action: "preference", preference: {name: "all"}}), the card
// on the person's screen (AllowAllCard.svelte) renders it, Settings ▸ Privacy lists the grant with Revoke.
//
// Behind the flag `ai-allow-all` (off by default): off = "all" is no preference and nothing here is asked or read.
// The grant is the `all` kind of showGrants (This session = this page's answers; Always = this app on this device).
// Only the person's press on the card writes it, at the press (Settings lists it from then on); no tool argument can.
// One card at a time: while one is up, another app's question waits. Switching a covered kind off in Settings ends it.
//
// It covers: the ask-once rows of prefsCore.PREFS (`askOnceRows`) and show's panel / camera / code kinds. It never
// covers: prepare rows (Apply stays the person's), never rows, the pace preset and camera speed (never rows), the
// questions of their own (undo, play, press, read, assistant, and 113's dialog, chat and lock questions), and an agent's
// own rows (its display name, raising its pace: each asks on its own). Every change still leaves its line with Back.
//
// THE WORDS ARE MASTER Q1, VERBATIM (roadmap 114, QUESTIONS for the owner): one table, ALLOW_ALL_WORDS; the owner's
// answers to Q1's two open points are ALLOW_ALL_OPEN (5 Dec).

import { safeStorage } from '../safeStorage';
import { allowAllCard } from '../../stores/appStore.js';
import { PREFS } from './prefsCore.js';

/** the grant kind (showGrants.GRANT_KINDS lists it) */
export const ALL_KIND = 'all';
/** show's own kinds the grant covers (showCore.SHOW_KINDS; a unit test keeps them in step) */
export const ALL_SHOW_KINDS = /** @type {const} */ (['panel', 'camera', 'code']);

// ---------------------------------------------------------------- the flag

/** the flag's storage key: 'on' turns it on (dev, tests); absent = off (showGrants holds it: Settings reads it there) */
import { ALLOW_ALL_FLAG_KEY } from './showGrants.js';
export { ALLOW_ALL_FLAG_KEY };
/** is the flag on on this device */
export function allowAllOn() {
	try {
		return safeStorage.getItem(ALLOW_ALL_FLAG_KEY) === 'on';
	} catch {
		return false;
	}
}
/** dev / tests: the flag on or off @param {boolean} on */
export function setAllowAllFlag(on) {
	try {
		if (on) safeStorage.setItem(ALLOW_ALL_FLAG_KEY, 'on');
		else safeStorage.removeItem(ALLOW_ALL_FLAG_KEY);
	} catch {}
}

// ---------------------------------------------------------------- the words (master Q1, verbatim): showCore.ALLOW_ALL_WORDS
// (they live in showCore, the module of show's words, so Settings ▸ Privacy reads them through showGrants' chunk)

import { ALLOW_ALL_WORDS, ALLOW_ALL_OPEN } from './showCore.js';
export { ALLOW_ALL_WORDS, ALLOW_ALL_OPEN };

// ---------------------------------------------------------------- what it covers

/** the rows the grant covers: prefsCore rows of the ask-once tier (a row with no tier is ask-once: 110's rows all are) */
export const askOnceRows = () => PREFS.filter((p) => (/** @type {any} */ (p).tier ?? 'ask') === 'ask');
/** the groups the question names, in table order */
export const allowAllGroups = () => [...new Set(askOnceRows().map((r) => String(r.group)))].map((g) => g.charAt(0).toUpperCase() + g.slice(1));

/** the rows each Always covered when it was given: {app: rowName[]} on this device */
export const ALL_ROWS_KEY = 'show:all-rows';
/** this page's This session rows, per app */
const sessionRows = new Map();

/** @returns {Record<string, string[]>} */
function readRows() {
	try {
		const v = JSON.parse(safeStorage.getItem(ALL_ROWS_KEY) ?? '{}');
		return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
	} catch {
		return {};
	}
}

/** the person pressed This session or Always: keep the rows the question covered @param {string} app @param {boolean} always */
export function noteAllRows(app, always) {
	const rows = askOnceRows().map((r) => r.name);
	if (!always) {
		sessionRows.set(app, rows);
		return;
	}
	const all = readRows();
	all[app] = rows;
	try {
		safeStorage.setItem(ALL_ROWS_KEY, JSON.stringify(all));
	} catch {}
}

/**
 * Does the grant (held as `answer`) cover this row? A row that is not ask-once never; a row added after the grant only
 * when the owner says later rows are covered. @param {string} app @param {string} row @param {'session' | 'always'} answer
 */
export function allCoversRow(app, row, answer) {
	if (!askOnceRows().some((r) => r.name === row)) return false;
	if (!ALLOW_ALL_OPEN.laterRowsAskOnce) return true;
	const had = answer === 'session' ? sessionRows.get(app) : readRows()[app];
	return Array.isArray(had) && had.includes(row);
}

/** tests: forget this page's rows */
export function allowAllResetForTest() {
	sessionRows.clear();
	allowAllCard.set(null);
}

// ---------------------------------------------------------------- the card (not a toast: toasts can be hidden)

/** the open question on the person's screen, or null (the store lives in appStore so the card's boot cost is the store only) */
export { allowAllCard };

/** personAsk's `present`: put the card up; returns what takes it down @param {string} id @param {string} prompt @param {{label: string, action: () => void}[]} choices */
export function presentAllowAll(id, prompt, choices) {
	allowAllCard.set({ id, prompt, choices: choices.map((c) => ({ label: c.label, press: c.action })) });
	return () => allowAllCard.update((c) => (c && c.id === id ? null : c));
}
