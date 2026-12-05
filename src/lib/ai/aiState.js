// 2.0-int (boot size): the assistant's STORES and its two entry points, as a leaf. The chat window, the
// quick-prompt pill and Welcome read these on the editor boot; the orchestrator (assistant.js) and the
// whole agent tool set behind it (ai/tools, lookTools, flowTools, ~150 KB gz) load on the first prompt.
// assistant.js re-exports these same stores, so both import paths see one conversation.
import { writable } from 'svelte/store';
import { registerAssistantState } from '../connector/connectorStore.js';

/**
 * @typedef {{role: 'user'|'assistant'|'tool-status'|'error'|'summary', content: string, streaming?: boolean, images?: {url: string, name: string}[]}} UiMessage
 */

/** @type {import('svelte/store').Writable<UiMessage[]>} */
export const aiMessages = writable([]);
export const aiBusy = writable(false);
/** Transient status while a run is in flight (reasoning models emit thinking tokens
 * for a long time before any content — without this the window looks frozen). */
export const aiStatus = writable('');

/** @type {Promise<typeof import('./assistant.js')> | null} */
let loading = null;
/** @type {typeof import('./assistant.js') | null} */
let loaded = null;
const load = () =>
	(loading ??= import('./assistant.js').then((m) => (loaded = m)).catch((e) => {
		loading = null;
		throw e;
	}));

// fw-voice-replies: SPOKEN REPLIES. ttsPlayback.js (the AI window's and the VR panel's code) registers its queue here;
// until it has loaded both calls do nothing, so the reply streams (assistant.js, agentChat.js) can call them from
// the boot path without pulling any speech code in.
/** @type {{feed: (id: string, fullText: string, final?: boolean) => void, stop: () => void} | null} */
let speech = null;
/** @param {{feed: (id: string, fullText: string, final?: boolean) => void, stop: () => void} | null} s */
export const registerReplySpeech = (s) => void (speech = s);
export const replySpeech = {
	/** a reply as it streams: the full text so far, then once more with `final` @param {string} id @param {string} fullText @param {boolean} [final] */
	feed: (id, fullText, final = false) => speech?.feed(id, fullText, final),
	/** the person spoke, typed or pressed Stop: cut the voice now */
	stop: () => speech?.stop()
};

/** Send a prompt (loads the assistant on first use). @param {string} text @param {any[]} [images] */
export async function runPrompt(text, images = []) {
	replySpeech.stop(); // a new message from the person ends the voice of the last answer
	const m = await load();
	return m.runPrompt(text, images);
}

/** 108 A1: the Stop of a run an outside app handed over (connector/handover.js), while one goes; null otherwise */
/** @type {(() => void) | null} */
let handedStop = null;
/** @param {(() => void) | null} stop */
export function setHandedRun(stop) {
	handedStop = stop;
}

/** Cancel the in-flight run (a handed-over one too). Nothing else to cancel before the assistant has loaded. */
export function stopAi() {
	replySpeech.stop();
	handedStop?.();
	loaded?.stopAi();
}

// 108 A1: the connector's hand-over reads these through the connector leaf (see registerAssistantState)
registerAssistantState({ aiBusy, aiStatus, setHandedRun });
