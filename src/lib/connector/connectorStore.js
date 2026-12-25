// Roadmap 86 B1/B2 — what the UI knows about the Claude connector, as a LEAF (svelte/store + cloudHooks):
// 89: `who` = the AI app on the other end (appName.js: the Worker's trusted name, "Claude" until a Worker says otherwise).
// the AI window's button, the top-bar chip and Settings ▸ Account ▸ Connected apps read it without loading the
// connector itself, which is a dynamic import (connector.js) pulled in only by a Connect Claude press.

import { writable, derived } from 'svelte/store';
import { connectorProvider } from '../cloudHooks.js';
import { sayRevoked } from '../tabRevokes.js';

/**
 * @typedef {{phase: 'idle'|'pairing'|'connecting'|'connected'|'reconnecting'|'closed'|'error', reason: string, message: string,
 *   connections: {id: string, client: string, app?: string, scopes: string[], lastUsed: number}[], retryAt: number, who: string,
 *   hidden: boolean, throttled: boolean, busy: number, elsewhere?: boolean, lastCall: {tool: string, at: number, ok: boolean} | null}} ConnectorView
 */

/** @type {ConnectorView} */
export const CONNECTOR_IDLE = {
	phase: 'idle',
	reason: '',
	message: '',
	connections: [],
	retryAt: 0,
	who: 'Claude',
	hidden: false,
	throttled: false,
	busy: 0,
	elsewhere: false,
	lastCall: null
};

/** @type {import('svelte/store').Writable<ConnectorView>} */
export const connectorState = writable(CONNECTOR_IDLE);

/** a signed-in cloud build installed the connector's account half — the OSS build never shows the button */
export const connectorAvailable = derived(connectorProvider, (p) => !!p);

/** is `s.who` a name the Worker gave (a grant exists), not the idle default or the unnamed 'AI app'? @param {ConnectorView} s */
function appKnown(s) {
	if (!s.who || s.who === 'AI app') return false;
	return s.who !== 'Claude' || (Array.isArray(s.connections) && s.connections.length > 0);
}

/** the words for one phase, for the chip and the window (one place, so the two never disagree) @param {ConnectorView} s */
export function connectorLine(s) {
	switch (s.phase) {
		case 'pairing':
		case 'connecting':
			// the app's name only when a grant names it: the idle view's 'Claude' is a default, not a fact, and the
			// unnamed 'AI app' says nothing, so both read as this tab
			return appKnown(s) ? 'Connecting ' + s.who + '…' : 'Connecting this tab…';
		case 'connected':
			return (s.who || 'Claude') + ' connected · this tab';
		case 'reconnecting':
			return (s.who || 'Claude') + ' reconnecting…';
		default:
			return '';
	}
}

/** ai-window-wording S1 (claude:9 read): the rest of 'On in this tab · …': the app only when a grant names it, never the
 *  default 'Claude' before one (exact words) @param {ConnectorView} s */
export function onRest(s) {
	return appKnown(s) ? s.who + ' is connected' : 'waiting for your AI app';
}

/** ai-window-wording: the AI builds in another tab of this account: it was on there when this tab tried (`elsewhere`),
 *  or it moved there from here (the relay's 'replaced' close). Either way [Use this tab] brings it here.
 *  @param {ConnectorView} s @returns {'' | 'other' | 'moved'} */
export function awayOf(s) {
	if (s.phase === 'closed' && s.reason === 'replaced') return 'moved';
	if (s.elsewhere && (s.phase === 'idle' || s.phase === 'closed')) return 'other';
	return '';
}

/** the words for awayOf, lead + rest (exact, owner ruling 2 Dec) */
export const AWAY_WORDS = Object.freeze({
	moved: ['Moved to another tab.', 'This tab is off now.'],
	other: ['On in another tab.', 'The AI builds there.']
});

/** awayOf as one sentence ('' when the AI is not in another tab) @param {ConnectorView} s */
export function awayWords(s) {
	const a = awayOf(s);
	return a ? AWAY_WORDS[a].join(' ') : '';
}

/** the AI building switch turned on; `take` = [Use this tab]: move it here from the tab that holds it @param {boolean} [take] */
export async function connectClaude(take = false) {
	const m = await import('./connector.js');
	m.connect(take === true);
}

/** the kill switch: stops every in-flight call and forgets the link */
export async function disconnectClaude() {
	const m = await import('./connector.js');
	m.disconnect();
}

/**
 * 108 A1: the person's Assistant state, REGISTERED here by ai/aiState.js at boot. The connector chunk must not import
 * aiState (statically or by import()): either edge changes aiState's boot-chunk signature and splits it into a file
 * of its own, and the export WATCH sits at 900/900. This leaf is already shared by both, so the bridge costs no file.
 * @typedef {{aiBusy: import('svelte/store').Writable<boolean>, aiStatus: import('svelte/store').Writable<string>, setHandedRun: (stop: (() => void) | null) => void}} AssistantState
 */
/** @type {AssistantState | null} */
let assistantState = null;
/** @param {AssistantState} s */
export function registerAssistantState(s) {
	assistantState = s;
}
/** the registered Assistant state, or null on a page without the Assistant @returns {AssistantState | null} */
export const assistantStateOf = () => assistantState;

/** Plan 116 (kept out of appStore: the play page never loads it): the open library question ("Let <app> search the community library?"), or null. community/libraryAi.js
 * writes it and nothing else may; LibraryQuestion renders it. `press(yes, event)` is the ONLY way it is answered: it
 * takes the button's own event and drops one that is not a real press, and any press before the buttons armed.
 * @type {import('svelte/store').Writable<null | {id: string, title: string, body: string, session: string, notNow: string, armMs: number, press: (yes: boolean, event: Event) => void}>} */
export const libraryQuestion = writable(null);

/** Plan 116: the apps that may search the community library on this page, as the Settings rows show them
 * (libraryAi.js writes the list with its words; empty until an app was allowed)
 * @type {import('svelte/store').Writable<{key: string, app: string, label: string, desc: string}[]>} */
export const libraryGrantRows = writable([]);

/** @type {null | ((key?: string) => void)} */
let libraryRevoker = null;
/** libraryAi.js hands in its Revoke, once: a later call changes nothing @param {(key?: string) => void} fn */
export function setLibraryRevoker(fn) {
	if (!libraryRevoker && typeof fn === 'function') libraryRevoker = fn;
}
/** the person's Revoke (one row, or every row with no key): that app asks again @param {string} [key] */
export function revokeLibraryGrant(key) {
	libraryRevoker?.(key);
	sayRevoked('library', { key }); // said here: libraryAi.js may not be loaded in this tab
}
