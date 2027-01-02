// ask-visible: a question a connected AI put to the person must be NOTICEABLE, not only a toast that may be off-screen.
// personAsk.askPerson calls announceAsk() when a card goes up; this leaf adds the three things around it and changes
// nothing about WHAT is asked, WHEN, the choices or their words:
//   (1) a short soft sound (the sfx bus, so the app's sound levels and mute apply),
//   (2) a local Chat line "Claude asks: <the same question text>" (never sent to a peer),
//   (3) hands-free only: the question is spoken, and a whole-utterance spoken yes / no presses the matching button.
// Voice never presses "Always" (only a tap does), never answers when the choices are ambiguous (two ways to say yes) or
// when more than one question is open: the tap stays the only way then. A press is the ask's own `press` (the same
// answer() a tap runs), so there is no second grant path.

import { addMessage } from '../../stores/appStore.js';
import { playPing } from '../pingAudio.js';
import { registerDebugHook } from '../debugHookRegistry.js';

/** @typedef {{label: string, value: string, cancel?: boolean}} Choice */
/** @typedef {{id: string, prompt: string, choices: Choice[], press: (value: string) => void, isOpen: () => boolean}} OpenAsk */

/** @type {Map<string, OpenAsk>} */
const open = new Map();
/** when each open ask went up (ms): a spoken answer counts only for an ask that was open before the speech began @type {Map<string, number>} */
const openedAt = new Map();
/** set by handsFree.js while hands-free listens: how to speak a text @type {{speak: (text: string) => void} | null} */
let spoken = null;
const debug = { sounds: 0, lines: 0, spoken: 0, voiceAnswers: 0, notes: 0, lastNote: '', last: /** @type {null | {id: string, text: string}} */ (null) };

/** handsFree.js: hands-free is listening (a speaker), or off (null) @param {{speak: (text: string) => void} | null} host */
export function setSpokenAskHost(host) {
	spoken = host;
}

const YES = new Set(['yes', 'yeah', 'yep', 'yup', 'ok', 'okay', 'sure', 'allow', 'allow it', 'approve', 'go ahead', 'do it', 'yes please', 'sure go ahead', 'yes go ahead', 'yes allow it', 'yes do it', 'да', 'ага', 'разрешаю', 'давай']);
const NO = new Set(['no', 'nope', 'nah', 'cancel', 'deny', 'dont', 'do not', 'no thanks', 'no thank you', 'not now', 'no cancel', 'нет', 'отмена', 'не надо']);

/** @param {string} text the whole spoken utterance @returns {'yes' | 'no' | ''} */
export function parseYesNo(text) {
	const t = String(text ?? '')
		.toLowerCase()
		.replace(/['’]/g, '')
		.replace(/[^\p{L}\p{N}\s]/gu, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	return YES.has(t) ? 'yes' : NO.has(t) ? 'no' : '';
}

/** the only choices a spoken yes may press: one call, one action. Everything else (Always, This time = this page,
 * This session, Allow everything, Bypass, timed or per-kind grants) is a tap only. An allow-list, so a new standing
 * choice never becomes voice-pressable by accident. */
const ONE_TIME = new Set(['once', 'apply']);
/** @param {Choice} c */
const isOneTime = (c) => ONE_TIME.has(c.value);

/** which choice a spoken yes / no may press ('' = none: ambiguous) @param {Choice[]} choices @param {'yes' | 'no'} word @returns {Choice | null} */
export function voiceChoice(choices, word) {
	// a no may press the cancel only when a yes could be spoken too (else the question is tap only)
	if (word === 'no' && !choices.some((c) => !c.cancel && isOneTime(c))) return null;
	const pick = word === 'no' ? choices.filter((c) => c.cancel) : choices.filter((c) => !c.cancel && isOneTime(c));
	return pick.length === 1 ? pick[0] : null;
}

/** can a spoken yes and no answer this ask at all @param {Choice[]} choices */
const voiceable = (choices) => !!voiceChoice(choices, 'yes') && !!voiceChoice(choices, 'no');

/** @param {OpenAsk} ask */
export function announceAsk(ask) {
	open.set(ask.id, ask);
	if (!openedAt.has(ask.id)) openedAt.set(ask.id, Date.now());
	for (const [id, old] of open) if (!old.isOpen()) (open.delete(id), openedAt.delete(id));
	try {
		playPing('pluck');
		debug.sounds++;
	} catch {}
	try {
		addMessage({ message: 'Claude asks: ' + ask.prompt, type: 'info', sender: 'SYSTEM' });
		debug.lines++;
	} catch {}
	debug.last = { id: ask.id, text: ask.prompt };
	if (spoken && voiceable(ask.choices)) {
		try {
			spoken.speak(ask.prompt + ' Say yes or no.');
			debug.spoken++;
		} catch {}
	}
}

/** ai-trust-toast (owner v10): a short note (an answer's toast, "Bypass ended") read out in hands-free; it opens no question,
 * so a spoken word can press nothing from it @param {string} text */
export function speakNote(text) {
	if (!spoken || !text) return;
	try {
		spoken.speak(String(text));
		debug.notes++;
		debug.lastNote = String(text);
	} catch {}
}
/** hands-free heard `text`: when it is a whole-utterance yes / no for the one open question, press it (true = it was the answer, not a message)
 * @param {string} text @param {number} [heardFrom] when the utterance began (ms, earliest estimate): an ask that went up after it is not answered */
export function answerBySpeech(text, heardFrom = Infinity) {
	if (!spoken) return false;
	const word = parseYesNo(text);
	if (!word) return false;
	const live = [...open.values()].filter((a) => a.isOpen());
	if (live.length !== 1) return false;
	if (!((openedAt.get(live[0].id) ?? Infinity) < heardFrom)) return false;
	const choice = voiceChoice(live[0].choices, word);
	if (!choice) return false;
	debug.voiceAnswers++;
	live[0].press(choice.value);
	open.delete(live[0].id);
	openedAt.delete(live[0].id);
	return true;
}

/** the suites' view */
export const askVisibleDebug = () => ({ ...debug, open: [...open.values()].filter((a) => a.isOpen()).map((a) => a.id), voice: !!spoken });
registerDebugHook('askVisible', { debug: askVisibleDebug, answerBySpeech, parseYesNo });
