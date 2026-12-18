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
/** set by handsFree.js while hands-free listens: how to speak a text @type {{speak: (text: string) => void} | null} */
let spoken = null;
const debug = { sounds: 0, lines: 0, spoken: 0, voiceAnswers: 0, last: /** @type {null | {id: string, text: string}} */ (null) };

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

/** @param {Choice} c is it a standing grant (Always, Allow everything, Bypass): a tap only, never by voice */
const isAlways = (c) => /always|everything|bypass|trust/i.test(c.value + ' ' + c.label);

/** which choice a spoken yes / no may press ('' = none: ambiguous) @param {Choice[]} choices @param {'yes' | 'no'} word @returns {Choice | null} */
export function voiceChoice(choices, word) {
	const pick = word === 'no' ? choices.filter((c) => c.cancel) : choices.filter((c) => !c.cancel && !isAlways(c));
	return pick.length === 1 ? pick[0] : null;
}

/** can a spoken yes and no answer this ask at all @param {Choice[]} choices */
const voiceable = (choices) => !!voiceChoice(choices, 'yes') && !!voiceChoice(choices, 'no');

/** @param {OpenAsk} ask */
export function announceAsk(ask) {
	open.set(ask.id, ask);
	for (const [id, old] of open) if (!old.isOpen()) open.delete(id);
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

/** hands-free heard `text`: when it is a whole-utterance yes / no for the one open question, press it (true = it was the answer, not a message) @param {string} text */
export function answerBySpeech(text) {
	if (!spoken) return false;
	const word = parseYesNo(text);
	if (!word) return false;
	const live = [...open.values()].filter((a) => a.isOpen());
	if (live.length !== 1) return false;
	const choice = voiceChoice(live[0].choices, word);
	if (!choice) return false;
	debug.voiceAnswers++;
	live[0].press(choice.value);
	open.delete(live[0].id);
	return true;
}

/** the suites' view */
export const askVisibleDebug = () => ({ ...debug, open: [...open.values()].filter((a) => a.isOpen()).map((a) => a.id), voice: !!spoken });
registerDebugHook('askVisible', { debug: askVisibleDebug, answerBySpeech, parseYesNo });
