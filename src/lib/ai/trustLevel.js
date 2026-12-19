// AI TRUST LEVEL, THE STATE: the level each connected AI app has in this tab (Ask / Allow everything / Bypass) and for how
// long. A LEAF (svelte/store, safeStorage, trustLevelCore). The pure rules are trustLevelCore.js.
//
// Who may set a level: only the person, through the toast's "Allow everything" button (this session) and the Settings ▸ AI
// card. No tool, wire message, scene or settings file writes it: `setTrustLevel` is imported by those two places only
// (unit guard trustLevel.test.js), and TRUST_LEVELS_KEY is in settingsFile's NEVER_EXPORT.
//
// Which calls it answers: a connector call in this person's own tab (owner `connector:<connection>`), by the app that call
// carries. The in-app assistant, invited agents and questions relayed to a host are not this level's.

import { writable, get } from 'svelte/store';
import { safeStorage } from '../safeStorage';
import { TRUST_LEVELS_KEY, TRUST_BADGE_KEY, decide, onceValue, readLevels, untilFor, isLevel, isDuration } from './trustLevelCore.js';

/** an app with a name we may keep a level for beyond this page ("An AI app" is every unnamed app) @param {string} app */
export const namedTrustApp = (app) => !!app && !/^(an )?ai app$/i.test(String(app).trim());

/** this page's "This session" levels: app (or app\nconnection for an unnamed app) -> level */
const sessionLevels = new Map();

/** @typedef {{app: string, level: 'all' | 'bypass', until: number, session: boolean}} TrustRow `until`: 0 permanent, -1 this session */
/** what Settings and the badge show; bumped on every change and when a stored level runs out
 * @type {import('svelte/store').Writable<TrustRow[]>} */
export const trustLevels = writable([]);

/** the clock (tests move it) */
let clock = () => Date.now();

/** @param {string} app @param {string} [connection] */
const sessionKey = (app, connection) => (namedTrustApp(app) ? String(app) : String(app) + '\n' + String(connection ?? ''));

function stored() {
	let raw = null;
	try {
		raw = safeStorage.getItem(TRUST_LEVELS_KEY);
	} catch {}
	return readLevels(raw, clock());
}

/** @param {Record<string, {level: string, until: number}>} all */
function writeStored(all) {
	try {
		if (Object.keys(all).length) safeStorage.setItem(TRUST_LEVELS_KEY, JSON.stringify(all));
		else safeStorage.removeItem(TRUST_LEVELS_KEY);
	} catch {}
}

/** @type {ReturnType<typeof setTimeout> | null} */
let expiryTimer = null;
/** rebuild the rows; wake again when the next stored level runs out */
function bump() {
	const all = stored();
	// a stored level that ran out (or did not read) is dropped, not only ignored
	let raw = null;
	try {
		raw = safeStorage.getItem(TRUST_LEVELS_KEY);
	} catch {}
	if (raw !== null && raw !== JSON.stringify(all)) writeStored(all);
	/** @type {TrustRow[]} */
	const rows = [];
	for (const [k, level] of sessionLevels) rows.push({ app: k.split('\n')[0], level, until: -1, session: true });
	for (const [app, e] of Object.entries(all)) if (!sessionLevels.has(app)) rows.push({ app, level: e.level, until: e.until, session: false });
	trustLevels.set(rows);
	if (expiryTimer) clearTimeout(expiryTimer);
	expiryTimer = null;
	const next = Math.min(...Object.values(all).map((e) => (e.until > 0 ? e.until : Infinity)));
	if (Number.isFinite(next)) expiryTimer = setTimeout(bump, Math.min(2 ** 31 - 1, Math.max(250, next - clock() + 50)));
}

/**
 * The level of `app` now (a session level wins over a stored one). Fails closed: 'ask'.
 * @param {string} app @param {string} [connection] the call's own connection (an unnamed app's level is per connection)
 * @returns {'ask' | 'all' | 'bypass'}
 */
export function trustLevelOf(app, connection) {
	if (!app) return 'ask';
	const s = sessionLevels.get(sessionKey(app, connection));
	if (isLevel(s)) return s;
	if (!namedTrustApp(app)) return 'ask';
	const e = stored()[app];
	return e ? e.level : 'ask';
}

/**
 * THE PERSON'S PRESS ONLY (toast button, Settings ▸ AI). Set `app`'s level for `duration`; 'ask' clears it.
 * An unnamed app gets this session only. @param {string} app @param {string} level @param {string} duration @param {string} [connection]
 */
export function setTrustLevel(app, level, duration, connection) {
	if (!app || !isLevel(level) || !isDuration(duration)) return false;
	const key = sessionKey(app, connection);
	sessionLevels.delete(key);
	const all = stored();
	if (namedTrustApp(app)) delete all[app];
	if (level !== 'ask') {
		const until = namedTrustApp(app) ? untilFor(duration, clock()) : -1;
		if (until === -1) sessionLevels.set(key, level);
		else all[app] = { level, until };
	}
	writeStored(all);
	bump();
	return true;
}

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
/** the connection part of a connector owner @param {string} owner */
const connectionOf = (owner) => String(owner).slice('connector:'.length);

/**
 * May this question be answered by the asking app's level, and with which answer? null = put the question.
 * @param {string} owner the call's own identity (only `connector:` owners have a level)
 * @param {{tool: string, destructive?: boolean, choices?: {value: string, cancel?: boolean}[], who?: string}} q
 * `who`: the app's name when the asker knows it (confirmGate); else the resolver's
 * @returns {{value: string, level: 'all' | 'bypass', app: string} | null}
 */
export function levelAnswer(owner, q) {
	if (typeof owner !== 'string' || !owner.startsWith('connector:')) return null;
	let app = '';
	try {
		app = String(q.who || appResolver(owner) || '');
	} catch {}
	if (!app) return null;
	const level = trustLevelOf(app, connectionOf(owner));
	if (level === 'ask' || decide(level, q) !== 'go') return null;
	const value = q.choices ? onceValue(q.choices) : 'once';
	return value ? { value, level, app } : null;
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
	setTrustLevel(app, 'all', 'session', connectionOf(owner));
	return app;
}

/** tests: forget this page's levels, the stored ones and the clock @param {() => number} [now] */
export function trustLevelResetForTest(now) {
	sessionLevels.clear();
	clock = now ?? (() => Date.now());
	writeStored({});
	bump();
}
/** the suites' view */
export function trustLevelDebug() {
	return { rows: get(trustLevels), badge: get(trustBadgeShown) };
}
bump();
