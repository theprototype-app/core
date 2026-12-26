// 110 reference-trace (row 1) -- THE PICTURE GATE. Tier: "Ask once (per reference), per app".
//
// A reference image's FACTS (list_scene {references: true}) are free. Its PICTURE leaves the device only after the
// yes of the person who holds it, for THAT reference and THAT app, shared or not. Both ways the picture can go out
// pass through gateReferencePicture, and nothing else hands it over:
//   screenshot {reference: id}      the picture alone (grid, overlay)
//   screenshot {references: true}   the ordinary frame WITH the reference images drawn in it
//
// Who is asked is decided by whose ROW it is, never by the kind of page:
//   my row, a person's tab (a connector app, the assistant)   a card in THIS tab: Yes / Always for my references / No
//   my row, an agent page                                    allowed: its own picture, nobody at its screen
//   another person's row (shared with the session)           its OWNER is asked, in the owner's own tab: the asker's
//                                                            half is confirmGate.gateOwner, the owner's half is
//                                                            ownerPictureAsk below (Yes / All my shared references
//                                                            (this session) / No, remembered for this page only: a
//                                                            guest's id lasts one session)
//
// Yes = this reference for this app, kept on this device (localStorage) until taken back. Always = every reference
// I own, for this app. No = kept for this page: the app is not asked again and again. The facts never ask.
//
// The answers live HERE and not in showGrants.js: that store's kinds are a closed list other features pin. Settings ▸
// Privacy ▸ Assistant on your screen lists them per app with Revoke, and its Revoke all takes them too
// (AssistantViewSettings: referenceGrants / revokeReferenceGrants / referenceGrantsVersion). Tier NEVER for that
// list: no tool reads, lists or revokes it (the Settings ids are ui_tree's refused set, and no connector path imports it).
// Imports nothing of confirmGate (which imports THIS module for the owner's half): who the call is comes in as `who`.

import { get, writable } from 'svelte/store';
import { safeStorage, onOtherTab } from '../safeStorage';
import { sayRevoked, onRevoked } from '../tabRevokes.js';
import { userdata, showAskToast } from '../../stores/appStore.js';
import { underlays } from '../underlays';
import { askPerson } from './personAsk.js';
import { registerDebugHook } from '../debugHookRegistry.js';
import { sayCall } from '../agent/toolFamilies.js'; // result-hints-profile
import { armActions } from '../askArm.js';

export const REFERENCE_GRANTS_KEY = 'reference:pictureGrants';
/** how many apps, and how many references an app, the kept answers hold (the oldest go first) */
const MAX_APPS = 20;
const MAX_REFS = 200;
/** how many names a card lists before "and N more" */
const CARD_NAMES = 5;

/** @typedef {{always?: true, refs: string[]}} AppGrant */

/** bumped on every change to the kept answers: the Settings list re-reads on it */
export const referenceGrantsVersion = writable(0);

/** @returns {Record<string, AppGrant>} */
function readStore() {
	/** @type {Record<string, AppGrant>} */
	const store = {};
	try {
		const raw = safeStorage.getItem(REFERENCE_GRANTS_KEY);
		const v = raw ? JSON.parse(raw) : null;
		if (v && typeof v === 'object' && !Array.isArray(v))
			for (const [app, g] of Object.entries(v)) {
				if (!app || !g || typeof g !== 'object') continue;
				const refs = Array.isArray(/** @type {any} */ (g).refs) ? /** @type {any} */ (g).refs.filter((/** @type {unknown} */ r) => typeof r === 'string' && r).slice(-MAX_REFS) : [];
				const always = /** @type {any} */ (g).always === true;
				if (always || refs.length) store[app.slice(0, 80)] = { ...(always ? { always: /** @type {true} */ (true) } : {}), refs: [...new Set(refs)] };
			}
	} catch {
		return {};
	}
	return store;
}

/** @param {Record<string, AppGrant>} store */
function writeStore(store) {
	const kept = Object.fromEntries(
		Object.entries(store)
			.filter(([, g]) => g.always || g.refs.length)
			.slice(-MAX_APPS)
	);
	try {
		if (Object.keys(kept).length) safeStorage.setItem(REFERENCE_GRANTS_KEY, JSON.stringify(kept));
		else safeStorage.removeItem(REFERENCE_GRANTS_KEY);
	} catch {}
	referenceGrantsVersion.update((v) => v + 1);
}

/** this page's own memory: a yes that is not kept on the device (an app without a name; another person's reference,
 * whose owner said yes), app -> row keys @type {Map<string, Set<string>>} */
const pageYes = new Map();
/** this page's No answers, `app \n row key` @type {Set<string>} */
const pageNo = new Set();
/** the suites' view */
const debug = { asked: 0, allowed: 0, refused: 0, ownerAsked: 0 };

/** a row's key in the answers: my row is its id; another person's is theirs, by their connection @param {any} u */
export const rowKey = (u) => (u?.owner ? String(u.owner) + '/' : '') + String(u?.id ?? '');

/** an app whose answer can be kept on this device: one with a name (never "An AI app", which the service could not
 * name, and never a connection without one) @param {string} app @param {{who?: string} | undefined} caller */
const namedApp = (app, caller) => (app.startsWith('connector:') ? !!caller?.who && !/^(an )?ai app$/i.test(String(caller.who).trim()) : true);

/** the app in a card's words @param {string} app @param {{who?: string} | undefined} caller */
function appLabel(app, caller) {
	if (app === 'assistant') return 'the assistant';
	if (app === 'agent') return 'the AI agent';
	const who = String(caller?.who ?? '')
		.replace(/[\u0000-\u001f\u007f]+/g, ' ')
		.trim()
		.slice(0, 40);
	return who || 'an AI app';
}

/**
 * THE RULE, pure: may this app have this reference's picture now?
 *   allow      hand it over
 *   ask-here   the row is this person's: a card in this tab
 *   ask-owner  the row is another person's: only they can say yes, in their own tab
 *   refused    this person said No on this page
 * @param {{mine: boolean, agentPage: boolean, always: boolean, granted: boolean, saidNo: boolean}} f
 *   `always`: this app has Always for my references; `granted`: a kept or remembered yes for this row and this app
 * @returns {'allow' | 'ask-here' | 'ask-owner' | 'refused'}
 */
export function pictureVerdict(f) {
	if (!f.mine) return f.granted ? 'allow' : 'ask-owner';
	if (f.agentPage) return 'allow';
	if (f.always || f.granted) return 'allow';
	if (f.saidNo) return 'refused';
	return 'ask-here';
}

/** @param {string} app @param {any} u @returns {ReturnType<typeof pictureVerdict>} */
function verdictFor(app, u) {
	const key = rowKey(u);
	const mine = !u.owner;
	const kept = mine ? readStore()[app] : undefined;
	return pictureVerdict({
		mine,
		agentPage: app === 'agent',
		always: kept?.always === true,
		granted: !!kept?.refs.includes(key) || !!pageYes.get(app)?.has(key),
		saidNo: pageNo.has(app + '\n' + key)
	});
}

/** remember a yes: on the device for a named app and my own rows, else for this page
 * @param {string} app @param {string[]} keys @param {boolean} keep */
function allow(app, keys, keep) {
	debug.allowed += keys.length;
	for (const key of keys) pageNo.delete(app + '\n' + key);
	if (!keep) {
		const set = pageYes.get(app) ?? new Set();
		for (const key of keys) set.add(key);
		pageYes.set(app, set);
		return;
	}
	const store = readStore();
	const old = store[app] ?? { refs: [] };
	delete store[app]; // re-added last: the newest app is the last to be dropped
	store[app] = { ...old, refs: [...new Set([...old.refs, ...keys])].slice(-MAX_REFS) };
	writeStore(store);
}

/** @param {string} app */
function allowAlways(app) {
	const store = readStore();
	const old = store[app] ?? { refs: [] };
	delete store[app];
	store[app] = { ...old, always: true };
	writeStore(store);
}

/** another person's reference: their yes, remembered for this page only (their own tab keeps the answer)
 * @param {string} app @param {any} u */
export function noteOwnerYes(app, u) {
	allow(app, [rowKey(u)], false);
}

/** an app's kept key in a person's words: `connector:Claude` -> Claude @param {string} app */
export const grantAppName = (app) => (app === 'assistant' ? 'The assistant' : app === 'agent' ? 'The AI agent' : app.replace(/^connector:/, '') || 'An AI app');

/** what this device keeps, for a list the person can read and take back: one row an app */
export function referenceGrants() {
	return Object.entries(readStore()).map(([app, g]) => ({ app, always: g.always === true, references: [...g.refs] }));
}

/** take the kept answers back: one app's, or all of them (this page's own memory goes with them) @param {string} [app] */
export function revokeReferenceGrants(app) {
	const store = app === undefined ? {} : readStore();
	if (app !== undefined) delete store[app];
	writeStore(store);
	for (const k of [...pageNo]) if (app === undefined || k.startsWith(app + '\n')) pageNo.delete(k);
	endPageYes(app);
	sayRevoked('reference', { app });
}
/** @param {string} [app] */
function endPageYes(app) {
	if (app === undefined) pageYes.clear();
	else pageYes.delete(app);
}
onRevoked('reference', (what) => endPageYes(what?.app));
onOtherTab([REFERENCE_GRANTS_KEY], () => referenceGrantsVersion.update((v) => v + 1));

/** who holds a row, for an answer's words @param {any} u */
function ownerName(u) {
	const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((r) => Array.isArray(r) && r[0] === u.owner);
	return row?.[1] ? String(row[1]).slice(0, 40) : 'another person in the session';
}

const nameOf = (/** @type {any} */ u) =>
	'"' +
	String(u?.name ?? u?.id ?? '')
		.replace(/[\u0000-\u001f\u007f"]+/g, ' ')
		.trim()
		.slice(0, 40) +
	'"';

/** @param {any[]} rows */
function namesOf(rows) {
	const shown = rows.slice(0, CARD_NAMES).map(nameOf).join(', ');
	return rows.length > CARD_NAMES ? shown + ' and ' + (rows.length - CARD_NAMES) + ' more' : shown;
}

/** the line an owner reads, on this build and (as "wants to change the whole scene: ...") on one before it
 * @param {string} label @param {any[]} rows */
export const pictureSummary = (label, rows) => 'show ' + label + ' the reference image' + (rows.length === 1 ? '' : 's') + ' ' + namesOf(rows) + ' (the picture goes to that AI app)';

const noText = (/** @type {string} */ label, /** @type {any} */ u) =>
	'the person said no to showing ' + label + ' the reference image ' + nameOf(u) + ' in this session: work from its facts (' + sayCall('list_scene', ' {references: true}') + ') or ask them to describe it';

/**
 * The gate. `rows` are the references whose PICTURE the call would hand over (the rows this page holds, already
 * resolved); `all` = screenshot {references: true}, where a reference that may not be shown is LEFT OUT of the frame
 * and named in `notShown`, and only this person's own are asked for (in one card).
 * @param {any} args the screenshot call's own arguments (`confirmId`, `wait` are read here)
 * @param {{rows: any[], all?: boolean}} want
 * @param {{app: string, caller?: {connector: boolean, owner: string, who?: string}}} who the call's own identity:
 *   `app` = confirmGate.callerApp (`connector:<name>` | `agent` | `assistant`), `caller` = confirmCore.callerOf
 * @param {{askOwner?: (args: any, u: any, ctx: {app: string, label: string, caller: any}) => Promise<any>}} [deps]
 *   `askOwner` relays the question to the row's owner (confirmGate.gateOwner): `{allowed: true}` or the answer to give
 * @returns {Promise<{ok: true, ids: string[], notShown: {id: string, name: string, why: string}[]} | {answer: any}>}
 */
export async function gateReferencePicture(args, want, who, deps = {}) {
	const caller = who.caller;
	const app = who.app;
	const label = appLabel(app, caller);
	const rows = want.rows ?? [];
	const sort = () => {
		/** @type {Record<ReturnType<typeof pictureVerdict>, any[]>} */
		const by = { allow: [], 'ask-here': [], 'ask-owner': [], refused: [] };
		for (const u of rows) by[verdictFor(app, u)].push(u);
		return by;
	};
	let by = sort();
	const done = () => ({
		ok: /** @type {true} */ (true),
		ids: by.allow.map((u) => String(u.id)),
		notShown: [
			...by.refused.map((u) => ({ id: String(u.id), name: String(u.name ?? ''), why: 'the person said no in this session' })),
			...by['ask-owner'].map((u) => ({ id: String(u.id), name: String(u.name ?? ''), why: 'held by ' + ownerName(u) + ': screenshot {reference: "' + u.id + '"} asks them' })),
			...by['ask-here'].map((u) => ({ id: String(u.id), name: String(u.name ?? ''), why: 'not asked yet' }))
		]
	});
	if (!want.all) {
		const u = rows[0];
		if (!u) return { answer: { error: 'no such reference image' } };
		if (by.refused.length) {
			debug.refused++;
			return { answer: { error: noText(label, u), refused: true, denied: true } };
		}
		if (by['ask-owner'].length) {
			if (!deps.askOwner) return { answer: { error: 'the reference image ' + nameOf(u) + ' is held by ' + ownerName(u) + ': only they can show it to an AI app, from their own tab', refused: true } };
			const r = await deps.askOwner(args, u, { app, label, caller });
			if (r?.allowed !== true) return { answer: r };
			noteOwnerYes(app, u);
			by = sort();
		}
	}
	const mineToAsk = by['ask-here'];
	if (!mineToAsk.length) return done();
	const keep = namedApp(app, caller);
	const keys = mineToAsk.map(rowKey);
	const many = mineToAsk.length > 1;
	const q = {
		summary: pictureSummary(label, mineToAsk),
		prompt: 'Let ' + label + ' see your reference image' + (many ? 's' : '') + ' ' + namesOf(mineToAsk) + '? ' + (many ? 'The pictures leave' : 'The picture leaves') + ' this device.',
		choices: [{ label: 'Yes', value: 'yes' }, ...(keep ? [{ label: 'Always for my references', value: 'always' }] : []), { label: 'No', value: 'no', cancel: true }],
		apply: () => ({ allowed: true }),
		// the answer is kept at the PRESS, whether or not the app comes back to read it
		onAnswer: (/** @type {string} */ value, /** @type {{byLevel?: string} | undefined} */ how) => {
			// the asker's level answered (Safety: pictures row off): this call only, nothing kept for the page
			if (how?.byLevel) return;
			if (value === 'yes') allow(app, keys, keep);
			else if (value === 'always' && keep) {
				allowAlways(app);
				debug.allowed += keys.length;
			} else for (const key of keys) pageNo.add(app + '\n' + key);
		},
		owner: /** @type {string | undefined} */ (caller?.owner)
	};
	// the question is about WHICH references, not about the frame: another size or angle is the same question
	const about = { references: [...keys].sort() };
	const hasId = args?.confirmId !== undefined && args?.confirmId !== null && args?.confirmId !== '';
	if (!hasId) debug.asked++;
	// the owner is named AT the call too (unit askOwnerStatic reads the call's own text)
	const r = await askPerson('screenshot', { ...about, ...(hasId ? { confirmId: args.confirmId, wait: args.wait } : {}) }, { ...q, owner: caller?.owner });
	if (r?.allowed !== true) return { answer: r };
	// the asker's level said yes (no card, nothing kept): these pictures go in this call only
	if (r.allowedBy && !hasId) {
		by.allow.push(...mineToAsk);
		by['ask-here'] = [];
		return done();
	}
	// a yes: it was kept at the press. Read the rule again rather than trust the id, which may be an older question's
	by = sort();
	if (!by['ask-here'].length) return done();
	debug.asked++;
	return { answer: await askPerson('screenshot', about, { ...q, owner: caller?.owner }) };
}

// ---------------------------------------------------------------- the OWNER's half: a peer's AI app asks to see mine

/** what this page answered a guest's app: `peer \n app` -> the references it may see (`all` = every shared one)
 * @type {Map<string, {all: boolean, refs: Set<string>, no: Set<string>}>} */
const guests = new Map();
const MAX_GUESTS = 50;

/**
 * A peer's AI app asks to see a reference image THIS person holds (the relay's owner side, confirmGate.handleConfirmRelay).
 * The row is looked up HERE, among this person's own rows that are shared with the session: the card names the image by
 * this tab's own record, never by a word the asker sent, and a row that is not this person's or not shared is refused
 * in one sentence (which of the two is not said). The answer is this page's memory, per asking peer and app.
 * @param {{from: string, fromName: string, fromCode?: string, who: string, ref: unknown}} q `who`: the asker's app in its own words;
 *   `fromCode`: the asker's short id, the card's muted second line
 *   ("Claude", "agent", "assistant"), already cleaned for a card
 * @param {(allow: boolean, error?: string) => void} answer
 * @returns {boolean} true = a card is on the screen (the caller counts it against the asker's open questions)
 */
export function ownerPictureAsk(q, answer) {
	const ref = typeof q.ref === 'string' ? q.ref : '';
	const u = ref ? get(underlays).find((r) => !(/** @type {any} */ (r).owner) && r.id === ref && r.shared === true) : null;
	if (!u) {
		answer(false, 'that reference image is not shared with the session');
		return false;
	}
	const key = q.from + '\n' + q.who;
	let g = guests.get(key);
	if (g && (g.all || g.refs.has(ref))) {
		answer(true);
		return false;
	}
	if (g?.no.has(ref)) {
		answer(false, 'they said no earlier in this session');
		return false;
	}
	if (!g) {
		if (guests.size >= MAX_GUESTS) guests.delete(guests.keys().next().value ?? '');
		g = { all: false, refs: new Set(), no: new Set() };
		guests.set(key, g);
	}
	const mem = g;
	const asker = q.who === 'agent' ? q.fromName : q.fromName + '\'s ' + q.who;
	debug.ownerAsked++;
	// 1.92 int: an ask goes through showAskToast (#776 sweep): one sticky card per question, its buttons kept on the history entry
	showAskToast(
		'reference-ask-' + key + '\n' + ref,
		asker + ' wants to see your reference image ' + nameOf(u) + '. The picture goes from here to that AI app.',
		armActions([
			{ label: 'Yes', action: () => { mem.refs.add(ref); answer(true); } },
			{ label: 'All my shared references (this session)', action: () => { mem.all = true; answer(true); } },
			{ label: 'No', action: () => { mem.no.add(ref); answer(false, 'they said no'); } }
		]),
		undefined,
		{ sub: q.fromCode ?? '', holds: asker }
	);
	return true;
}

/** the suites' view (and their reset) @param {{reset?: boolean}} [o] */
export function referenceAskDebug(o) {
	if (o?.reset) {
		pageYes.clear();
		pageNo.clear();
		guests.clear();
		debug.asked = debug.allowed = debug.refused = debug.ownerAsked = 0;
	}
	return { ...debug, kept: referenceGrants(), pageYes: [...pageYes].map(([app, set]) => ({ app, references: [...set] })), pageNo: [...pageNo], guests: [...guests].map(([k, g]) => ({ key: k, all: g.all, references: [...g.refs], no: [...g.no] })) };
}

registerDebugHook('referenceAsk', { state: referenceAskDebug, grants: referenceGrants, revoke: revokeReferenceGrants });
