// AI TRUST LEVEL, THE STATE: the level each connected AI app has in this tab (Ask / Allow everything / Bypass) and for how
// long. A LEAF (svelte/store, safeStorage, trustLevelCore). The pure rules are trustLevelCore.js.
//
// Who may set a level: only the person, through the toast's "Allow everything" button (this session) and the Settings ▸ AI
// card. No tool, wire message, scene or settings file writes it: `setTrustLevel` is imported by those two places only
// (unit guard trustLevel.test.js), and TRUST_LEVELS_KEY is in settingsFile's NEVER_EXPORT.
//
// Owner change 19 Dec (Settings ▸ AI ▸ Permissions): by default ONE level + Safety for every AI (TRUST_GLOBAL_KEY), the
// Assistant included; "Set per connected app" switches every AI to its own entry (below). Per-app entries are kept while
// the switch is off (they come back when it is turned on) but answer nothing.
//
// Which calls it answers: a connector call in this person's own tab (owner `connector:<connection>`), by the app that call
// carries, with that app's Safety rows. Owner 19 Dec: the person's OWN in-app Assistant (owner SELF_OWNER, a page that is
// not an agent page) has ONE level of its own (Settings ▸ AI ▸ AI inside the app), never per provider or model, with its
// own Safety rows (no credits row). Invited agents, agent pages and questions relayed to a host or another person are
// never any level's: they never reach levelAnswer with one of these owners.

import { writable, get } from 'svelte/store';
import { safeStorage, onOtherTab } from '../safeStorage';
import { sayRevoked, onRevoked } from '../tabRevokes.js';
import { agentRequested } from '../agent/agentMode.js';
import { SELF_OWNER } from '../agent/confirmCore.js';
import {
	TRUST_LEVELS_KEY,
	TRUST_BADGE_KEY,
	TRUST_ASSISTANT_KEY,
	TRUST_GLOBAL_KEY,
	SAFETY_ROWS,
	ASSISTANT_SAFETY_ROWS,
	SAFETY_ON,
	decide,
	onceValue,
	readEntries,
	readAssistantEntry,
	readGlobalEntry,
	readSafety,
	safetyRowOf,
	untilFor,
	isLevel,
	isDuration
} from './trustLevelCore.js';

/** the in-app Assistant's owner (a call that names no connector owner) */
const ASSISTANT_OWNER = SELF_OWNER;

/** an app with a name we may keep a level for beyond this page ("An AI app" is every unnamed app) @param {string} app */
export const namedTrustApp = (app) => !!app && !/^(an )?ai app$/i.test(String(app).trim());

/** this page's "This session" levels: app (or app\nconnection for an unnamed app) -> level */
const sessionLevels = new Map();
// owner mock v7 (19 Dec): only a PERMANENT level is stored. "Until reload" and "1 hour" live in page memory: a reload
// ends them. A memory level is {level, until}: until -1 = until reload, else its end (ms). Allow everything is this
// session only (any duration asked for it is taken as this session).
/** @typedef {{level: 'all' | 'bypass', until: number}} MemLevel */
/** a memory level that is still on, else null @param {MemLevel | null | undefined} e */
const live = (e) => (e && (e.until === -1 || e.until > clock()) ? e : null);
/** what a level set now for `duration` becomes: stored (until 0) or memory @param {string} level @param {string} duration */
const plan = (level, duration) => untilFor(level === 'all' ? 'session' : duration, clock());

/** @typedef {{app: string, level: 'all' | 'bypass', until: number, session: boolean}} TrustRow `until`: 0 permanent, -1 this session */
/** what Settings and the badge show; bumped on every change and when a stored level runs out
 * @type {import('svelte/store').Writable<TrustRow[]>} */
export const trustLevels = writable([]);

/** the clock (tests move it) */
let clock = () => Date.now();

/** @param {string} app @param {string} [connection] */
const sessionKey = (app, connection) => (namedTrustApp(app) ? String(app) : String(app) + '\n' + String(connection ?? ''));

/** @param {string} key */
function rawOf(key) {
	try {
		return safeStorage.getItem(key);
	} catch {
		return null;
	}
}
/** write only what is new: writing back what was just read could undo another tab's change @param {string} key @param {string} text */
const keep = (key, text) => void (rawOf(key) === text || safeStorage.setItem(key, text));
/** every stored app entry, cleaned: {level?, until?, off?} */
const stored = () => readEntries(rawOf(TRUST_LEVELS_KEY), clock());

/** @param {Record<string, {level?: string, until?: number, off?: string[]}>} all */
function writeStored(all) {
	try {
		if (Object.keys(all).length) keep(TRUST_LEVELS_KEY, JSON.stringify(all));
		else safeStorage.removeItem(TRUST_LEVELS_KEY);
	} catch {}
}

/** each named app's Safety rows that are OFF (Settings ▸ AI ▸ Safety); an app not listed has every row on
 * @type {import('svelte/store').Writable<Record<string, string[]>>} */
export const trustSafety = writable({});

/** @typedef {{level: 'ask' | 'all' | 'bypass', until: number, session: boolean, off: string[]}} AssistantTrust */
/** the Assistant's level ('ask' = none), its time (0 permanent, -1 this session) and its Safety rows that are off
 * @type {import('svelte/store').Writable<AssistantTrust>} */
export const assistantTrust = writable({ level: 'ask', until: -1, session: false, off: [] });
/** the Assistant's level in page memory (until reload, or 1 hour) */
let assistantSession = /** @type {MemLevel | null} */ (null);
const storedAssistant = () => readAssistantEntry(rawOf(TRUST_ASSISTANT_KEY), clock());
/** @param {{level?: string, until?: number, off?: string[]} | null} e */
function writeAssistant(e) {
	try {
		if (e && (e.level || e.off?.length)) keep(TRUST_ASSISTANT_KEY, JSON.stringify(e));
		else safeStorage.removeItem(TRUST_ASSISTANT_KEY);
	} catch {}
}

/** @typedef {{level: 'ask' | 'all' | 'bypass', until: number, session: boolean, off: string[], perApp: boolean}} GlobalTrust */
/** the one level for every AI (Permissions), its Safety rows that are off, and the "Set per connected app" switch
 * @type {import('svelte/store').Writable<GlobalTrust>} */
export const globalTrust = writable({ level: 'ask', until: -1, session: false, off: [], perApp: false });
/** the one level in page memory (until reload, or 1 hour) */
let globalSession = /** @type {MemLevel | null} */ (null);
const storedGlobal = () => readGlobalEntry(rawOf(TRUST_GLOBAL_KEY), clock());
/** @param {{level?: string, until?: number, off?: string[], perApp?: boolean}} e */
function writeGlobal(e) {
	/** @type {any} */
	const out = {};
	if (e.level) Object.assign(out, { level: e.level, until: e.until });
	if (e.off?.length) out.off = e.off;
	if (e.perApp === true) out.perApp = true;
	try {
		if (Object.keys(out).length) keep(TRUST_GLOBAL_KEY, JSON.stringify(out));
		else safeStorage.removeItem(TRUST_GLOBAL_KEY);
	} catch {}
}
/** does each AI read its own entry ("Set per connected app")? off (the default, and anything unreadable) = the one level */
export const perAppOn = () => storedGlobal().perApp === true;

/** @type {ReturnType<typeof setTimeout> | null} */
let expiryTimer = null;
/** owner mock v10: who hears that a timed Bypass ran out (trustToast.js: the "Bypass ended" toast) @type {Set<() => void>} */
const endedListeners = new Set();
/** @param {() => void} fn @returns {() => void} */
export function onBypassEnded(fn) {
	endedListeners.add(fn);
	return () => endedListeners.delete(fn);
}
/** tests: run the expiry check now (the clock may have moved) */
export const trustLevelTickForTest = () => bump();
/** rebuild the rows; wake again when the next stored level runs out */
function bump() {
	// owner mock v10: a timed Bypass (1 hour) in memory that ran out is dropped here and said once ("Bypass ended")
	const over = (/** @type {MemLevel | null} */ e) => !!e && e.level === 'bypass' && e.until > 0 && e.until <= clock();
	let ended = false;
	for (const [k, e] of sessionLevels) if (over(e)) (sessionLevels.delete(k), (ended = true));
	if (over(assistantSession)) (assistantSession = null), (ended = true);
	if (over(globalSession)) (globalSession = null), (ended = true);
	if (ended)
		for (const fn of endedListeners)
			try {
				fn();
			} catch {}
	const all = stored();
	// a stored level that ran out (or did not read) is dropped, not only ignored; Safety rows stay
	const raw = rawOf(TRUST_LEVELS_KEY);
	if (raw !== null && raw !== JSON.stringify(all)) writeStored(all);
	const mine = storedAssistant();
	const rawA = rawOf(TRUST_ASSISTANT_KEY);
	if (rawA !== null && rawA !== JSON.stringify(mine)) writeAssistant(mine);
	const one = storedGlobal();
	const rawG = rawOf(TRUST_GLOBAL_KEY);
	// a level that ran out (or a bad part) is dropped from storage; the rows and the switch stay
	if (rawG !== null) writeGlobal(one);
	globalTrust.set(
		live(globalSession)
			? { level: /** @type {MemLevel} */ (globalSession).level, until: /** @type {MemLevel} */ (globalSession).until, session: true, off: one.off ?? [], perApp: one.perApp }
			: { level: one.level ?? 'ask', until: one.until ?? -1, session: false, off: one.off ?? [], perApp: one.perApp }
	);
	/** @type {TrustRow[]} */
	const rows = [];
	for (const [k, e] of sessionLevels) if (live(e)) rows.push({ app: k.split('\n')[0], level: e.level, until: e.until, session: true });
	for (const [app, e] of Object.entries(all)) if (e.level && !live(sessionLevels.get(app))) rows.push({ app, level: e.level, until: /** @type {number} */ (e.until), session: false });
	trustLevels.set(rows);
	/** @type {Record<string, string[]>} */
	const off = {};
	for (const [app, e] of Object.entries(all)) if (e.off?.length) off[app] = e.off;
	trustSafety.set(off);
	assistantTrust.set(
		live(assistantSession)
			? { level: /** @type {MemLevel} */ (assistantSession).level, until: /** @type {MemLevel} */ (assistantSession).until, session: true, off: mine?.off ?? [] }
			: { level: mine?.level ?? 'ask', until: mine?.until ?? -1, session: false, off: mine?.off ?? [] }
	);
	if (expiryTimer) clearTimeout(expiryTimer);
	expiryTimer = null;
	const ends = [...Object.values(all), ...(mine ? [mine] : []), one, ...sessionLevels.values(), ...(assistantSession ? [assistantSession] : []), ...(globalSession ? [globalSession] : [])].map((e) => (e.until && e.until > 0 ? e.until : Infinity));
	const next = Math.min(...ends);
	if (Number.isFinite(next)) expiryTimer = setTimeout(bump, Math.min(2 ** 31 - 1, Math.max(250, next - clock() + 50)));
}

/**
 * The level of `app` now (a session level wins over a stored one). Fails closed: 'ask'.
 * @param {string} app @param {string} [connection] the call's own connection (an unnamed app's level is per connection)
 * @returns {'ask' | 'all' | 'bypass'}
 */
export function trustLevelOf(app, connection) {
	if (!app) return 'ask';
	// one level for every AI: an unnamed app ("An AI app") reads only a level of this page (Until reload, 1 hour, Allow
	// everything), never the stored permanent one, as it never keeps a level of its own beyond this page
	if (!perAppOn()) return namedTrustApp(app) ? globalLevelOf() : (live(globalSession)?.level ?? 'ask');
	const s = live(sessionLevels.get(sessionKey(app, connection)));
	if (s) return s.level;
	if (!namedTrustApp(app)) return 'ask';
	return stored()[app]?.level ?? 'ask';
}

/** `app`'s Safety rows (every row on for an unnamed app, or anything unreadable) @param {string} app
 * @returns {import('./trustLevelCore.js').Safety} */
export function trustSafetyOf(app) {
	if (!perAppOn()) return globalSafetyOf();
	if (!namedTrustApp(app)) return SAFETY_ON();
	return readSafety(stored()[app]?.off);
}

/**
 * THE PERSON'S PRESS ONLY (toast button, Settings ▸ AI). Set `app`'s level for `duration`; 'ask' clears it.
 * An unnamed app gets this session only. @param {string} app @param {string} level @param {string} duration @param {string} [connection]
 */
export function setTrustLevel(app, level, duration, connection) {
	if (!app || !isLevel(level) || !isDuration(duration)) return false;
	const key = sessionKey(app, connection);
	const before = trustLevelOf(app, connection);
	sessionLevels.delete(key);
	const all = stored();
	// the level part goes; the app's Safety rows stay as the person set them
	const off = namedTrustApp(app) ? all[app]?.off : undefined;
	if (namedTrustApp(app)) delete all[app];
	if (level !== 'ask') {
		const until = namedTrustApp(app) ? plan(level, duration) : -1;
		if (until !== 0) sessionLevels.set(key, { level, until });
		else all[app] = { level, until };
	}
	if (off?.length) all[app] = { ...(all[app] ?? {}), off };
	writeStored(all);
	bump();
	sayLowered({ key }, level, before);
	return true;
}

const RANK = /** @type {Record<string, number>} */ ({ ask: 0, all: 1, bypass: 2 });
/** the person lowered a level here: no other tab keeps a higher one in its page memory
 * @param {{key?: string, one?: 'global' | 'assistant'}} of @param {string} level @param {string} before */
function sayLowered(of, level, before) {
	if (level === 'ask' || RANK[level] < RANK[before]) sayRevoked('level', { ...of, level });
}
/** every level goes, stored or in page memory; Safety rows and the per-app switch stay as the person set them */
function endLevels() {
	globalSession = assistantSession = null;
	sessionLevels.clear();
	/** @type {Record<string, {off?: string[]}>} */
	const rows = {};
	for (const [app, e] of Object.entries(stored())) if (e.off?.length) rows[app] = { off: e.off };
	writeStored(rows);
	writeAssistant({ off: storedAssistant()?.off });
	const { off, perApp } = storedGlobal();
	writeGlobal({ off, perApp });
	bump();
}
/** THE PERSON'S PRESS ONLY (Permissions): every AI is back at Ask, in every open tab of this browser */
export function askInEveryTab() {
	endLevels();
	sayRevoked('level', { every: true });
}
onRevoked('level', (what) => {
	if (what?.every === true) return endLevels();
	const over = (/** @type {MemLevel | null | undefined} */ e) => !!e && RANK[e.level] > (RANK[what?.level] ?? 0);
	if (what?.one === 'global' && over(globalSession)) globalSession = null;
	if (what?.one === 'assistant' && over(assistantSession)) assistantSession = null;
	if (typeof what?.key === 'string' && over(sessionLevels.get(what.key))) sessionLevels.delete(what.key);
	bump();
});
onOtherTab([TRUST_LEVELS_KEY, TRUST_ASSISTANT_KEY, TRUST_GLOBAL_KEY], () => bump());

/**
 * THE PERSON'S PRESS ONLY (Settings ▸ AI ▸ Safety). One Safety row of `app` on or off; `row` 'all' = the master switch
 * "Bypass everything" (on = every row off; off = every row back on). Named apps only (an unnamed app keeps every row on).
 * @param {string} app @param {string} row a SAFETY_ROWS name or 'all' @param {boolean} asks true = the row asks
 */
export function setTrustSafety(app, row, asks) {
	if (!namedTrustApp(app) || (row !== 'all' && !(/** @type {readonly string[]} */ (SAFETY_ROWS).includes(row)))) return false;
	const all = stored();
	const now = new Set(all[app]?.off ?? []);
	for (const r of row === 'all' ? SAFETY_ROWS : [row]) asks ? now.delete(r) : now.add(r);
	const e = { ...(all[app] ?? {}) };
	if (now.size) e.off = SAFETY_ROWS.filter((r) => now.has(r));
	else delete e.off;
	if (e.level || e.off) all[app] = e;
	else delete all[app];
	writeStored(all);
	bump();
	return true;
}

// ---------------------------------------------------------------- the in-app Assistant's own level (owner 19 Dec)

/** the Assistant's level now (fails closed: 'ask') @returns {'ask' | 'all' | 'bypass'} */
export function assistantLevelOf() {
	if (!perAppOn()) return globalLevelOf();
	if (live(assistantSession)) return /** @type {MemLevel} */ (assistantSession).level;
	return storedAssistant()?.level ?? 'ask';
}
/** the Assistant's Safety rows (no credits row: that question is never the Assistant's own) */
export function assistantSafetyOf() {
	const s = perAppOn() ? readSafety(storedAssistant()?.off, ASSISTANT_SAFETY_ROWS) : globalSafetyOf();
	return { ...s, credits: true };
}

// ---------------------------------------------------------------- the one level for every AI (Permissions, the default)

/** the one level now (fails closed: 'ask') @returns {'ask' | 'all' | 'bypass'} */
export function globalLevelOf() {
	if (live(globalSession)) return /** @type {MemLevel} */ (globalSession).level;
	return storedGlobal().level ?? 'ask';
}
/** is the one level a stored permanent one now (no page level over it)? An unnamed app does not read it (trustLevelOf) */
export const globalStoredOn = () => !live(globalSession) && !!storedGlobal().level;
/** the one level's Safety rows */
export const globalSafetyOf = () => readSafety(storedGlobal().off);

/** THE PERSON'S PRESS ONLY (Permissions, or a toast's "Allow everything" while one level covers every AI)
 * @param {string} level @param {string} duration */
export function setGlobalLevel(level, duration) {
	if (!isLevel(level) || !isDuration(duration)) return false;
	const e = storedGlobal();
	const before = globalLevelOf();
	globalSession = null;
	/** @type {{level?: string, until?: number, off?: string[], perApp?: boolean}} */
	const next = { off: e.off, perApp: e.perApp };
	if (level !== 'ask') {
		const until = plan(level, duration);
		if (until !== 0) globalSession = { level, until };
		else Object.assign(next, { level, until });
	}
	writeGlobal(next);
	bump();
	sayLowered({ one: 'global' }, level, before);
	return true;
}
/** THE PERSON'S PRESS ONLY: one Safety row of the one level, or 'all' (the master) @param {string} row @param {boolean} asks */
export function setGlobalSafety(row, asks) {
	if (row !== 'all' && !(/** @type {readonly string[]} */ (SAFETY_ROWS).includes(row))) return false;
	const e = storedGlobal();
	const now = new Set(e.off ?? []);
	for (const r of row === 'all' ? SAFETY_ROWS : [row]) asks ? now.delete(r) : now.add(r);
	writeGlobal({ ...e, off: SAFETY_ROWS.filter((r) => now.has(r)) });
	bump();
	return true;
}
/** THE PERSON'S PRESS ONLY: "Set per connected app" @param {boolean} on */
export function setPerApp(on) {
	writeGlobal({ ...storedGlobal(), perApp: on === true });
	bump();
	return true;
}

/** THE PERSON'S PRESS ONLY (Settings ▸ AI ▸ AI inside the app). @param {string} level @param {string} duration */
export function setAssistantLevel(level, duration) {
	if (!isLevel(level) || !isDuration(duration)) return false;
	const e = storedAssistant() ?? {};
	const off = e.off;
	const before = assistantLevelOf();
	assistantSession = null;
	/** @type {{level?: string, until?: number, off?: string[]}} */
	const next = off?.length ? { off } : {};
	if (level !== 'ask') {
		const until = plan(level, duration);
		if (until !== 0) assistantSession = { level, until };
		else Object.assign(next, { level, until });
	}
	writeAssistant(next);
	bump();
	sayLowered({ one: 'assistant' }, level, before);
	return true;
}

/** THE PERSON'S PRESS ONLY: one of the Assistant's Safety rows, or 'all' (the master) @param {string} row @param {boolean} asks */
export function setAssistantSafety(row, asks) {
	if (row !== 'all' && !(/** @type {readonly string[]} */ (ASSISTANT_SAFETY_ROWS).includes(row))) return false;
	const e = { ...(storedAssistant() ?? {}) };
	const now = new Set(e.off ?? []);
	for (const r of row === 'all' ? ASSISTANT_SAFETY_ROWS : [row]) asks ? now.delete(r) : now.add(r);
	if (now.size) e.off = ASSISTANT_SAFETY_ROWS.filter((r) => now.has(r));
	else delete e.off;
	writeAssistant(e);
	bump();
	return true;
}

/** owner mock v7: "Change in Settings" on the answer toast opens Permissions with the Safety fold open */
export const trustSafetyFold = writable(false);

/** the badge switch (Settings ▸ AI): shown unless turned off */
export const trustBadgeShown = writable(readBadge());
function readBadge() {
	try {
		return safeStorage.getItem(TRUST_BADGE_KEY) !== 'off';
	} catch {
		return true;
	}
}
/** @param {boolean} on */
export function setTrustBadgeShown(on) {
	try {
		if (on) safeStorage.removeItem(TRUST_BADGE_KEY);
		else safeStorage.setItem(TRUST_BADGE_KEY, 'off');
	} catch {}
	trustBadgeShown.set(!!on);
}

// ---------------------------------------------------------------- the ask points (personAsk, confirmGate local route)

/** which app a connector call is: connector.js registers it (the running call's own app) @type {(owner: string) => string} */
let appResolver = () => '';
/** connector.js: @param {(owner: string) => string} fn */
export function setTrustAppResolver(fn) {
	appResolver = typeof fn === 'function' ? fn : () => '';
}
/** is an outside app's call running in this tab now? connector.js registers it. While one runs, the Assistant's level
 * answers nothing (fail closed: a connector path that lost its owner reads as SELF_OWNER and must never borrow the
 * Assistant's level) @type {() => boolean} */
let connectorBusy = () => false;
/** connector.js: @param {() => boolean} fn */
export function setTrustConnectorBusy(fn) {
	connectorBusy = typeof fn === 'function' ? fn : () => false;
}
/** the connection part of a connector owner @param {string} owner */
const connectionOf = (owner) => String(owner).slice('connector:'.length);

/**
 * Whose level and Safety rows a question's owner reads: a connector call's app, or the person's own Assistant (owner
 * SELF_OWNER on a page that is not an agent page). Anyone else: none. @param {string} owner @param {string} [who]
 * @returns {{app: string, level: 'ask' | 'all' | 'bypass', safety: import('./trustLevelCore.js').Safety} | null}
 */
function askerOf(owner, who) {
	if (owner === ASSISTANT_OWNER) {
		let busy = true;
		try {
			busy = agentRequested() || connectorBusy() === true;
		} catch {}
		if (busy) return null;
		return { app: 'assistant', level: assistantLevelOf(), safety: assistantSafetyOf() };
	}
	if (typeof owner !== 'string' || !owner.startsWith('connector:')) return null;
	let app = '';
	try {
		app = String(who || appResolver(owner) || '');
	} catch {}
	if (!app) return null;
	return { app, level: trustLevelOf(app, connectionOf(owner)), safety: trustSafetyOf(app) };
}

/**
 * May this question be answered by the asking app's level, and with which answer? null = put the question.
 * @param {string} owner the call's own identity (`connector:` owners: the app's level; SELF_OWNER: the Assistant's)
 * @param {{tool: string, destructive?: boolean, choices?: {value: string, cancel?: boolean}[], who?: string}} q
 * `who`: the app's name when the asker knows it (confirmGate); else the resolver's
 * @returns {{value: string, level: 'all' | 'bypass', app: string} | null}
 */
export function levelAnswer(owner, q) {
	const a = askerOf(owner, q?.who);
	if (!a || a.level === 'ask' || decide(a.level, q, a.safety) !== 'go') return null;
	const value = q.choices ? onceValue(q.choices) : 'once';
	return value ? { value, level: a.level, app: a.app } : null;
}

/** Is this question put only because a Safety row keeps it above the asker's level (the toast's "Still asked" line)?
 * @param {string} owner @param {{tool: string, destructive?: boolean, who?: string}} q */
export function stillAskedBySafety(owner, q) {
	const a = askerOf(owner, q?.who);
	return !!a && a.level !== 'ask' && !!safetyRowOf(q) && decide(a.level, q, a.safety) === 'ask';
}

/** the app a connector owner is now ('' = unknown) @param {string} owner */
/** the level the app running with this owner holds now (the toast offers no Allow everything to an app that holds one)
 * @param {string} owner @param {string} app */
export function heldTrustLevel(owner, app) {
	return trustLevelOf(app, connectionOf(owner));
}

/** @param {any} owner the running call's owner (connector call context) */
export function trustAppOf(owner) {
	try {
		return typeof owner === 'string' && owner.startsWith('connector:') ? String(appResolver(owner) || '') : '';
	} catch {
		return '';
	}
}

/** "Allow everything" on a toast: this app, this session (no second question) @param {string} owner @param {string} [who] */
export function allowEverythingFromToast(owner, who) {
	const app = who || trustAppOf(owner);
	if (!app) return '';
	// one level for every AI (the default): the press sets that one level, this session
	if (!perAppOn()) setGlobalLevel('all', 'session');
	else setTrustLevel(app, 'all', 'session', connectionOf(owner));
	return app;
}

/** tests: forget this page's levels, the stored ones and the clock @param {() => number} [now] */
export function trustLevelResetForTest(now) {
	sessionLevels.clear();
	assistantSession = null;
	globalSession = null;
	clock = now ?? (() => Date.now());
	writeStored({});
	writeAssistant(null);
	writeGlobal({});
	bump();
}
/** the suites' view */
export function trustLevelDebug() {
	return { rows: get(trustLevels), badge: get(trustBadgeShown), safety: get(trustSafety), assistant: get(assistantTrust), global: get(globalTrust) };
}
bump();
