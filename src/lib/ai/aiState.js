// 2.0-int (boot size): the assistant's STORES and its two entry points, as a leaf. The chat window, the
// quick-prompt pill and Welcome read these on the editor boot; the orchestrator (assistant.js) and the
// whole agent tool set behind it (ai/tools, lookTools, flowTools, ~150 KB gz) load on the first prompt.
// assistant.js re-exports these same stores, so both import paths see one conversation.
import { writable, get } from 'svelte/store';
import { safeStorage } from '../safeStorage';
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

// fw-voice-replies: SPOKEN REPLIES, the part the boot path holds: the "Speak replies" switch (this device, key aiSpeak),
// the two stores the buttons read, and `replySpeech`, which the reply streams (assistant.js, agentChat.js) call. No
// speech code is behind any of it here. The engines, their config (tts.js) and the queue (ttsPlayback.js) ride the
// assistant's lazy chunk: `loadSpeech()` is the ONE way to them (a static import from anywhere else would put them on
// a page's boot, or make them a build file of their own). The queue registers itself when it has loaded and takes
// what streamed in meanwhile.
const SPEAK_KEY = 'aiSpeak';
const speakOn = writable(
	(() => {
		try {
			return safeStorage.getItem(SPEAK_KEY) === '1';
		} catch {
			return false;
		}
	})()
);
/** is a reply being spoken right now (written by the queue) */
export const speaking = writable(false);
/** why the last sentence stayed silent, in words for the switch's hint ('' = nothing to say) */
export const ttsHint = writable('');
/** @typedef {{feed: (id: string, fullText: string, final?: boolean) => void, stop: () => void}} ReplySpeech */
/** @type {ReplySpeech | null} */
let speech = null;
/** the newest text of each reply that streamed while the queue was loading @type {Map<string, {text: string, final: boolean}>} */
const pendingSpeech = new Map();
/** the engines' config and the queue: {tts, ttsPlayback} @returns {Promise<typeof import('./assistant.js').speech>} */
export const loadSpeech = () => load().then((m) => m.speech);
/** @param {ReplySpeech} s */
export function registerReplySpeech(s) {
	speech = s;
	for (const [id, p] of pendingSpeech) s.feed(id, p.text, p.final);
	pendingSpeech.clear();
}
export const replySpeech = {
	/** a reply as it streams: the full text so far, then once more with `final` @param {string} id @param {string} fullText @param {boolean} [final] */
	feed(id, fullText, final = false) {
		if (speech) return speech.feed(id, fullText, final);
		if (!get(speakOn)) return;
		if (pendingSpeech.size < 8 || pendingSpeech.has(id)) pendingSpeech.set(id, { text: fullText, final });
		void loadSpeech().catch(() => {});
	},
	/** the person spoke, typed or pressed Stop: cut the voice now */
	stop() {
		pendingSpeech.clear();
		speech?.stop();
	}
};
/** the "Speak replies" switch. On fetches the queue (on the press, so the first reply is not kept waiting); off cuts the voice */
export const speakReplies = {
	subscribe: speakOn.subscribe,
	/** @param {boolean} on */
	set(on) {
		const next = on === true;
		speakOn.set(next);
		try {
			safeStorage.setItem(SPEAK_KEY, next ? '1' : '0');
		} catch {}
		if (next) void loadSpeech().catch(() => {});
		else replySpeech.stop();
	}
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
