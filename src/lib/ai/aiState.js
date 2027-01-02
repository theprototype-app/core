// 2.0-int (boot size): the assistant's STORES and its two entry points, as a leaf. The chat window, the
// quick-prompt pill and Welcome read these on the editor boot; the orchestrator (assistant.js) and the
// whole agent tool set behind it (ai/tools, lookTools, flowTools, ~150 KB gz) load on the first prompt.
// assistant.js re-exports these same stores, so both import paths see one conversation.
import { writable, get } from 'svelte/store';
import { safeStorage } from '../safeStorage';
import { registerAssistantState } from '../connector/connectorStore.js';

/**
 * @typedef {{role: 'user'|'assistant'|'tool-status'|'error'|'summary'|'stopped', content: string, streaming?: boolean, images?: {url: string, name: string}[], stats?: import('./chatWaitCore.js').ReplyStats, statsMore?: boolean, action?: 'models'}} UiMessage
 *   197-chat-wait: `stopped` = the line Stop leaves (what was kept); `stats` rides EVERY reply, error and stop line of a prompt and its
 *   last row (statsMore = a later row of the same prompt carries them too: the always-on line prints once);
 *   `action` 'models' = an error that offers "Choose a model"
 */

/** @type {import('svelte/store').Writable<UiMessage[]>} */
export const aiMessages = writable([]);
export const aiBusy = writable(false);
/** Transient status while a run is in flight (reasoning models emit thinking tokens
 * for a long time before any content — without this the window looks frozen). */
export const aiStatus = writable('');
/** 197-chat-wait: the running request has sent nothing for 30 s — the window offers Keep waiting / Stop / Switch model */
export const aiQuiet = writable(false);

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
// a page's boot, or make them a build file of their own). KEEP THIS SMALL: every byte here is on the play page's boot.
const speakOn = writable(safeStorage.getItem('aiSpeak') === '1');
/** is a reply being spoken right now (written by the queue) */
export const speaking = writable(false);
/** why the last sentence stayed silent, in words for the switch's hint ('' = nothing to say) */
export const ttsHint = writable('');
/** the engines' config and the queue: {tts, ttsPlayback} @returns {Promise<typeof import('./assistant.js').speech>} */
export const loadSpeech = () => load().then((m) => m.speech);
/** counts the stops: text fed before a stop is never spoken after it, however late the queue loads */
let stops = 0;
export const replySpeech = {
	/** a reply as it streams: the full text so far, then once more with `final` (in order: one promise chain) @param {string} id @param {string} fullText @param {boolean} [final] */
	feed(id, fullText, final = false) {
		const n = stops;
		if (get(speakOn)) void loadSpeech().then((s) => n === stops && s.ttsPlayback.feedReply(id, fullText, final), () => {});
	},
	/** the person spoke, typed or pressed Stop: cut the voice now */
	stop() {
		stops++;
		loaded?.speech.ttsPlayback.stopSpeaking();
	}
};
// 197-chat-wait: "Reply details" — the line under each reply (provider and model, tokens, times, tool calls) shown
// always; off, a tap on the small i shows it. This device, key aiReplyStats.
const statsOn = writable(safeStorage.getItem('aiReplyStats') === '1');
export const replyStats = {
	subscribe: statsOn.subscribe,
	/** @param {boolean} on */
	set(on) {
		statsOn.set(on === true);
		safeStorage.setItem('aiReplyStats', on === true ? '1' : '0');
	}
};
/** the "Speak replies" switch. On fetches the queue (on the press, so the first reply is not kept waiting); off cuts the voice */
export const speakReplies = {
	subscribe: speakOn.subscribe,
	/** @param {boolean} on */
	set(on) {
		speakOn.set(on === true);
		safeStorage.setItem('aiSpeak', on === true ? '1' : '0');
		if (on === true) void loadSpeech().catch(() => {});
		else replySpeech.stop();
	}
};

/** Send a prompt (loads the assistant on first use). @param {string} text @param {any[]} [images] */
export async function runPrompt(text, images = []) {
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
/** 197-chat-wait: "Keep waiting" — the running request's silence count starts again */
/** 197-chat-actions: Resend / Retry (assistant.js resendFrom) @param {number} index
 * @param {{text?: string, images?: any[]}} [change] */
export async function resendFrom(index, change) {
	const m = await load();
	return m.resendFrom(index, change);
}
/** 1.99: Undo of a Retry / Resend / Edit & resend (assistant.js undoResend) */
export async function undoResend() {
	const m = await load();
	return m.undoResend();
}
/** 197-chat-actions: the sent message behind a row (assistant.js sentMessage) @param {number} index */
export async function sentMessage(index) {
	const m = await load();
	return m.sentMessage(index);
}
export function keepWaitingAi() {
	loaded?.keepWaitingAi();
}
export function stopAi() {
	handedStop?.();
	loaded?.stopAi();
}

// 108 A1: the connector's hand-over reads these through the connector leaf (see registerAssistantState)
registerAssistantState({ aiBusy, aiStatus, setHandedRun });
