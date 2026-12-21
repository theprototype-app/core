// 67 S2: SCENE PANELS, the store (a LEAF: svelte/store + the pure core). The scene's own tool windows
// live here: `{list, changedAt}`, a latest-wins scene SINGLETON like soundEdits (the whole list rides one
// `scenepanels` message, room-scoped, editors only by the wire registry's default floor). Which panels are
// OPEN is a fact about this screen (openScenePanels), never saved and never sent.
//
// Editing (undo kind `scenepanels`, script runs, .tppanel files) is scenePanelRun.js, loaded with the panel
// window; boot only saves, restores and receives.
import { writable, get } from 'svelte/store';
import { sessionNow } from './sessionClock';
import { peers, showToast } from '../stores/appStore';
import { scenePanelHash } from './scenePanelHash.js';

// THE SPEC CORE IS NOT IN THE BOOT: agentPanelCore.js (the normalizer) is ~25 KB the play page must not carry.
// A scene load or a room message with panels loads it first (in order: one queue); the panel window's chunk
// registers it at once, so the editing half (setScenePanels) is synchronous.
/** @type {null | {normalizeScenePanels: (l: any) => any[], SPEC_VERSION: number}} */
let core = null;
/** the panel chunk has the core statically @param {any} c */
export function registerScenePanelCore(c) {
	core = c;
}
// through the panel layer's existing lazy entry (its chunk registers the core as it loads): a new import()
// target would be a build file of its own
const loadCore = async () => {
	if (!core) await import('./agentPanels.js');
	if (!core) throw new Error('scene panel core did not register');
	return core;
};
/** received / restored lists apply in arrival order @type {Promise<any>} */
let queue = Promise.resolve();
/** a list being normalized right now (a save in that gap keeps it, not the empty one) @type {any[] | null} */
let pending = null;
/** @param {() => any} fn */
const inOrder = (fn) => (queue = queue.then(fn, fn));
import { safeStorage } from './safeStorage';

/** @type {import('svelte/store').Writable<{list: any[], changedAt: number}>} */
export const scenePanels = writable({ list: [], changedAt: 0 });
/** ids of the scene panels this screen shows (local) @type {import('svelte/store').Writable<string[]>} */
export const openScenePanels = writable([]);
/** the Scene panels list window is up (local) */
export const scenePanelsListOpen = writable(false);

/** how far ahead of this device's session clock a room stamp may be and still be kept as sent */
const STAMP_AHEAD_MS = 10_000;
let lastStamp = 0;
function stamp() {
	// this device's own stamps are read the way a room stamp is: one left far ahead (made before the session clock
	// was set) counts as now, so it neither freezes this device nor is sent on
	lastStamp = Math.max(sessionNow(), roomStamp(lastStamp) + 1, heldStamp() + 1);
	return lastStamp;
}
/**
 * The stamp of the list this device holds. One left far ahead of the session clock (made before the clock was set,
 * then the clock stepped back) is rewritten once to a fixed stamp a little in the past: read as "now" on every
 * compare it would beat each honest edit from the room for as long as this device made no edit of its own.
 */
function heldStamp() {
	const held = get(scenePanels);
	const now = sessionNow();
	const at = roomStamp(held.changedAt, now);
	if (at === held.changedAt) return at;
	const fixed = Math.max(0, now - STAMP_AHEAD_MS);
	scenePanels.set({ ...held, changedAt: fixed });
	return fixed;
}

/** drop open ids whose panel is gone @param {any[]} list */
function pruneOpen(list) {
	const ids = new Set(list.map((p) => p.id));
	const open = get(openScenePanels);
	if (open.some((id) => !ids.has(id))) openScenePanels.set(open.filter((id) => ids.has(id)));
}

/**
 * Replace the list, locally and (unless silent) to the room. The list is normalized again here: whatever
 * called, only valid panels are stored.
 * @param {any[]} list @param {{silent?: boolean}} [opts]
 */
export function setScenePanels(list, opts = {}) {
	if (!core) throw new Error('scene panel core not loaded');
	const state = { list: core.normalizeScenePanels(list), changedAt: stamp() };
	scenePanels.set(state);
	pruneOpen(state.list);
	if (opts.silent) return;
	/** @type {any} */
	const peer = get(peers);
	if (peer) peer.send({ type: 'scenepanels', ...state });
}

/**
 * A room message's stamp as this device keeps it. A stamp far ahead of the session clock (or not a finite number)
 * would win against every later edit, the next `+ 1` included: it counts as now, so the next edit anywhere is newer.
 * @param {unknown} raw @param {number} [now]
 */
export function roomStamp(raw, now = sessionNow()) {
	const at = Number(raw) || 0;
	return Number.isFinite(at) && at <= now + STAMP_AHEAD_MS ? at : now;
}

/** the wire: newest list wins (the sender's role was gated before this) @param {any} data @param {string} [by] the sender's name */
export function applyRemoteScenePanels(data, by = '') {
	const at = roomStamp(data?.changedAt);
	const raw = Array.isArray(data?.list) ? data.list : [];
	if (!raw.length && !get(scenePanels).list.length) {
		if (at > heldStamp()) scenePanels.set({ list: [], changedAt: at });
		return queue;
	}
	return inOrder(async () => {
		const c = await loadCore();
		if (at <= heldStamp()) return;
		const list = c.normalizeScenePanels(raw);
		scenePanels.set({ list, changedAt: at });
		scenePanelsChangedBy.set(String(by).slice(0, 60));
		pruneOpen(list);
	});
}

/** who sent the newest list from the room (a display name; '' = this device or unknown), for the "changed by" line */
export const scenePanelsChangedBy = writable('');

/** the handshake push */
export function scenePanelsState() {
	return { type: 'scenepanels', ...get(scenePanels) };
}

/** SAVE data: null when the scene has no panels (the field is then absent) */
export function scenePanelsSnapshot() {
	const list = pending ?? get(scenePanels).list;
	return list.length ? list.map((p) => ({ ...p })) : null;
}

/**
 * Restore from a save: a scene load replaces the world, so an absent field clears the panels (and closes
 * every open one).
 * @param {any} payload @param {boolean} [replicate]
 */
export function scenePanelsRestore(payload, replicate = false) {
	openScenePanels.set([]);
	const list = Array.isArray(payload) ? payload : [];
	if (!list.length && !get(scenePanels).list.length && !pending) return queue; // the common case: no core needed
	pending = list;
	const stamped = stamp(); // a room message newer than this load still wins
	return inOrder(async () => {
		const c = await loadCore();
		if (pending === list) pending = null;
		if (heldStamp() > stamped) return;
		setScenePanels(list, { silent: !replicate });
		// the every-release rule: a panel this version cannot read is named, not silently gone
		if (list.some((p) => Number(p?.spec?.v) > c.SPEC_VERSION))
			showToast('A scene panel in this scene was made with a newer version of theprototype.app and is not shown here. Reload to update.');
	});
}

/** a scene panel by id @param {string} id */
export const scenePanelById = (id) => get(scenePanels).list.find((p) => p.id === id) ?? null;

// ---- S5 (R1): WHICH PANELS ARE MINE, on this device only -----------------------------------------------------
// A panel's script runs only when the hash of its layout + script is in this device's list. It gets there when
// this person made or edited it here, their own AI made it here, or they pressed Allow. Never synced, never in
// the scene or the wire: a host cannot allow for a joiner and nothing in a file can mark itself trusted. Any
// change made elsewhere is a new hash, so the panel is held again.
const MINE_KEY = 'scenePanelsMine';
const MINE_CAP = 200;
function readMine() {
	try {
		const v = JSON.parse(safeStorage.getItem(MINE_KEY) ?? '[]');
		return Array.isArray(v) ? v.filter((h) => typeof h === 'string').slice(-MINE_CAP) : [];
	} catch {
		return [];
	}
}
/** the hashes this device trusts @type {import('svelte/store').Writable<string[]>} */
export const scenePanelsMine = writable(readMine());
/** change the list from what storage holds NOW (another tab may have revoked or added since this page read it)
 * @param {(list: string[]) => string[]} change */
function writeMine(change) {
	const next = change(readMine()).slice(-MINE_CAP);
	scenePanelsMine.set(next);
	safeStorage.setItem(MINE_KEY, JSON.stringify(next));
}
// a Revoke or Allow in another tab reaches this one at once
if (typeof window !== 'undefined') window.addEventListener('storage', (e) => (e.key === MINE_KEY || e.key === null) && scenePanelsMine.set(readMine()));
// An entry is the bare hash when this person (or their own AI) MADE the panel here, 'a:' + hash when they pressed
// Allow. Both may run; only a panel made here shows text boxes (owner 20 Dec: no text boxes in panels from someone
// else in 2.4.0), and Settings lists the allowed ones for Revoke.
const ALLOWED = 'a:';
/** this person made it here or their own AI made it here @param {any} panel */
export function markScenePanelMine(panel) {
	const h = scenePanelHash(panel);
	writeMine((mine) => [...mine.filter((x) => x !== h && x !== ALLOWED + h), h]);
}
/** this person pressed Allow (R4 C1) @param {any} panel */
export function markScenePanelAllowed(panel) {
	const h = scenePanelHash(panel);
	writeMine((mine) => (mine.includes(h) ? mine : [...mine.filter((x) => x !== ALLOWED + h), ALLOWED + h]));
}
/** may this panel's script run on this device? @param {any} panel @param {string[]} [mine] */
export function isScenePanelMine(panel, mine = get(scenePanelsMine)) {
	if (!panel) return false;
	const h = scenePanelHash(panel);
	return mine.includes(h) || mine.includes(ALLOWED + h);
}
/** made here (not only allowed) @param {any} panel @param {string[]} [mine] */
export function isScenePanelMade(panel, mine = get(scenePanelsMine)) {
	return !!panel && mine.includes(scenePanelHash(panel));
}
/** the hashes this person allowed (Settings ▸ Panels you allowed) @param {string[]} [mine] */
export const allowedScenePanelHashes = (mine = get(scenePanelsMine)) => mine.filter((x) => x.startsWith(ALLOWED)).map((x) => x.slice(ALLOWED.length));
/** Revoke one allowed hash, or every allowed one with no argument (panels made here stay) @param {string} [hash] */
export function forgetScenePanelsMine(hash) {
	writeMine((mine) => mine.filter((x) => (hash ? x !== ALLOWED + hash : !x.startsWith(ALLOWED))));
}
