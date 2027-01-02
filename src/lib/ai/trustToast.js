// AI TRUST LEVEL ON THE QUESTION: the "Allow everything" button every own-tab question from a connected AI app carries,
// the answer toast right after it, and the note a level-answered call returns. A LEAF beside trustLevel.js.
//
// Owner's shape: "Allow everything" takes effect at once (no second question): this app, this session, then the open
// question is answered as allowed once. Then the short answer toast (answeredToast), as after every answer.

import { showToastById, settingsOpen, settingsSection, settingsSearchSeed } from '../../stores/appStore.js';
import { TRUST_WORDS, onceValue, safetyRowOf, rowOn, fillWords, EVERY_LEVEL_TOOLS } from './trustLevelCore.js';
import { speakNote } from './askVisible.js';
import { allowEverythingFromToast, trustAppOf, heldTrustLevel, trustSafetyOf, trustSafetyFold, perAppOn, namedTrustApp, onBypassEnded, globalStoredOn } from './trustLevel.js';

/** Settings ▸ AI (Permissions is its first section); `safety`: with the Safety fold open @param {boolean} [safety] */
export function openTrustSettings(safety) {
	if (safety) trustSafetyFold.set(true);
	settingsSection.set(/** @type {any} */ ('ai'));
	settingsSearchSeed.set('');
	settingsOpen.set(/** @type {any} */ (true));
}

/** the toast and, in hands-free, the same words spoken (a note only: voice can press nothing here)
 * @param {string} text @param {boolean} link "Change in Settings" */
function note(text, link) {
	// a toast that cannot show never stands in the way of the answer itself
	try {
		showToastById('ai-trust-answered', text, link ? [{ label: TRUST_WORDS.answered.link, action: () => openTrustSettings(true) }] : []);
	} catch {}
	speakNote(text);
}

/** who asked, in the toast's words @param {string | undefined} owner @param {string | undefined} app */
export function askerWords(owner, app) {
	const w = TRUST_WORDS.answered;
	if (typeof owner !== 'string' || !owner.startsWith('connector:')) return w.whoAssistant;
	const name = app || trustAppOf(owner);
	return name && namedTrustApp(name) ? name : w.whoUnknown;
}

/** owner mock v7 + v10: the short toast after an answer to an AI question in this tab: what was chosen, for whom, how
 * long, and "Change in Settings" (Permissions, Safety open; not after No). Allow once has none. Never names the badge.
 * @param {{label: string, value: string, cancel?: boolean}} choice
 * @param {{everything?: boolean, app?: string, owner?: string, action?: string}} [how] `action`: what was asked (the ask's summary) */
export function answeredToast(choice, how) {
	const w = TRUST_WORDS.answered;
	const who = askerWords(how?.owner, how?.app);
	const action = String(how?.action ?? '').trim() || w.actionUnknown;
	if (how?.everything) {
		const app = how.app || trustAppOf(String(how.owner ?? ''));
		const scope = !perAppOn() ? w.scopeEvery : app && namedTrustApp(app) ? app : w.scopeConnection;
		return note(fillWords(w.everything, { scope }), true);
	}
	if (choice?.cancel) return note(fillWords(w.no, { action, who }), false);
	if (choice?.value === 'always') return note(fillWords(w.always, { action, who }), true);
	// "This session" (a standing grant until the tab closes); This time / Allow once: no toast (owner v10)
	if (choice?.label === 'This session') return note(w.session, true);
}

// owner mock v10: a Bypass that runs out by itself says so (a reload ends "Until reload" quietly)
onBypassEnded(() => note(TRUST_WORDS.ended.hour, true));

/**
 * The "Allow everything" button for this question, or null (not a connector call, a question a Safety row keeps, no allowing
 * choice, an unknown app). @param {string} owner @param {string} tool @param {{value: string, cancel?: boolean}[] | undefined} choices
 * @param {(value: string) => void} answer presses the question's own allowing choice @param {string} [who] the app, when the asker knows it
 * @param {boolean} [destructive] the question removes or replaces work (the asker's own mark, beside the tool name)
 * @returns {{label: string, action: () => void} | null}
 */
export function trustToastChoice(owner, tool, choices, answer, who, destructive) {
	if (typeof owner !== 'string' || !owner.startsWith('connector:')) return null;
	// a question no level answers has no button that sets a level and answers it in one press
	if (EVERY_LEVEL_TOOLS.includes(tool)) return null;
	const value = choices ? onceValue(choices) : 'once';
	const app = who || trustAppOf(owner);
	if (!value || !app) return null;
	const row = safetyRowOf({ tool, destructive: destructive === true });
	// a removing-work question: Allow everything never covers it, so the button is not offered at any level (Ask too)
	if (row === 'removing') return null;
	// a question the credits or pictures Safety row keeps at every level: Allow everything would not cover it
	if ((row === 'credits' || row === 'pictures') && rowOn(trustSafetyOf(app), row)) return null;
	// one level for every AI held as a stored permanent level, which an unnamed app does not read: the press would set
	// this session's Allow everything for every AI and so end that stored level; the question keeps its own choices
	if (!perAppOn() && !namedTrustApp(app) && globalStoredOn()) return null;
	// already on Allow everything (a removal still asks): the button would change nothing
	if (heldTrustLevel(owner, app) !== 'ask') return null;
	return {
		label: TRUST_WORDS.everything,
		// owner mock v7: no suggestion toast after it; the answer toast says what was set and for how long
		action: () => {
			allowEverythingFromToast(owner, app);
			answer(value);
			answeredToast({ label: TRUST_WORDS.everything, value }, { everything: true, app, owner });
		}
	};
}

/** what a level-answered call returns: its result, saying which level answered @param {any} result @param {string} level */
export function trustNote(result, level) {
	const allowedBy = level === 'bypass' ? 'Bypass' : 'Allow everything';
	return result && typeof result === 'object' && !Array.isArray(result) ? { ...result, allowedBy } : result;
}
