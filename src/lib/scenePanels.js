// 67 S2 — SCENE PANELS, the store (a LEAF: svelte/store + the pure core). The scene's own tool windows
// live here: `{list, changedAt}`, a latest-wins scene SINGLETON like soundEdits (the whole list rides one
// `scenepanels` message, room-scoped, editors only by the wire registry's default floor). Which panels are
// OPEN is a fact about this screen (openScenePanels), never saved and never sent.
//
// Editing (undo kind `scenepanels`, script runs, .tppanel files) is scenePanelRun.js, loaded with the panel
// window; boot only saves, restores and receives.
import { writable, get } from 'svelte/store';
import { sessionNow } from './sessionClock';
import { peers, showToast } from '../stores/appStore';
import { normalizeScenePanels, SPEC_VERSION, scenePanelHash } from './agentPanelCore.js';
import { safeStorage } from './safeStorage';

/** @type {import('svelte/store').Writable<{list: any[], changedAt: number}>} */
export const scenePanels = writable({ list: [], changedAt: 0 });
/** ids of the scene panels this screen shows (local) @type {import('svelte/store').Writable<string[]>} */
export const openScenePanels = writable([]);
/** the Scene panels list window is up (local) */
export const scenePanelsListOpen = writable(false);

let lastStamp = 0;
function stamp() {
	lastStamp = Math.max(sessionNow(), lastStamp + 1, get(scenePanels).changedAt + 1);
	return lastStamp;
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
	const state = { list: normalizeScenePanels(list), changedAt: stamp() };
	scenePanels.set(state);
	pruneOpen(state.list);
	if (opts.silent) return;
	/** @type {any} */
	const peer = get(peers);
	if (peer) peer.send({ type: 'scenepanels', ...state });
}

/** the wire: newest list wins (the sender's role was gated before this) @param {any} data */
export function applyRemoteScenePanels(data) {
	const at = Number(data?.changedAt) || 0;
	if (at <= get(scenePanels).changedAt) return;
	const list = normalizeScenePanels(data.list);
	scenePanels.set({ list, changedAt: at });
	pruneOpen(list);
}

/** the handshake push */
export function scenePanelsState() {
	return { type: 'scenepanels', ...get(scenePanels) };
}

/** SAVE data: null when the scene has no panels (the field is then absent) */
export function scenePanelsSnapshot() {
	const list = get(scenePanels).list;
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
	setScenePanels(list, { silent: !replicate });
	// the every-release rule: a panel this version cannot read is named, not silently gone
	if (list.some((p) => Number(p?.spec?.v) > SPEC_VERSION))
		showToast('A scene panel in this scene was made with a newer version of theprototype.app and is not shown here. Reload to update.');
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
/** @param {string[]} list */
function writeMine(list) {
	const next = list.slice(-MINE_CAP);
	scenePanelsMine.set(next);
	safeStorage.setItem(MINE_KEY, JSON.stringify(next));
}
/** this person made it here, their AI made it here, or they pressed Allow @param {any} panel */
export function markScenePanelMine(panel) {
	const h = scenePanelHash(panel);
	writeMine([...get(scenePanelsMine).filter((x) => x !== h), h]);
}
/** may this panel's script run on this device? @param {any} panel @param {string[]} [mine] */
export function isScenePanelMine(panel, mine = get(scenePanelsMine)) {
	return !!panel && mine.includes(scenePanelHash(panel));
}
/** Revoke (one hash, or all with no argument) @param {string} [hash] */
export function forgetScenePanelsMine(hash) {
	writeMine(hash ? get(scenePanelsMine).filter((x) => x !== hash) : []);
}
