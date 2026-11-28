// Who is watching this device's performance, and who asked for a detailed recording: the state the
// live perf source keeps for the notices (the desktop card, the headset pill and its card). A LEAF
// (svelte/store only), so the VR import family can read it without importing the perf modules.
import { writable } from 'svelte/store';

/**
 * @type {import('svelte/store').Writable<{
 *   watchers: {peerId: string, name: string, mode: 'light' | 'detailed'}[],
 *   asks: {peerId: string, name: string}[]
 * }>}
 */
export const perfWatch = writable({ watchers: [], asks: [] });

/** @type {{stopAll: () => void, answer: (peerId: string, yes: boolean) => void}} */
const actions = { stopAll: () => {}, answer: () => {} };

/** the live source registers what Stop / Allow / Decline do @param {Partial<typeof actions>} a */
export function registerPerfWatchActions(a) {
	Object.assign(actions, a);
}

/** stop every watcher (the notice's Stop) */
export function stopPerfWatchers() {
	actions.stopAll();
}

/** answer a detailed-recording ask @param {string} peerId @param {boolean} yes */
export function answerPerfAsk(peerId, yes) {
	actions.answer(peerId, yes);
}
