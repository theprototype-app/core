// AI TRUST LEVEL ON THE QUESTION: the "Allow everything" button every own-tab question from a connected AI app carries,
// the suggestion toast right after it, and the note a level-answered call returns. A LEAF beside trustLevel.js.
//
// Owner's shape: "Allow everything" takes effect at once (no second question): this app, this session, then the open
// question is answered as allowed once. Then the short answer toast (answeredToast), as after every answer.

import { showToastById, settingsOpen, settingsSection, settingsSearchSeed } from '../../stores/appStore.js';
import { TRUST_WORDS, onceValue, safetyRowOf, rowOn } from './trustLevelCore.js';
import { allowEverythingFromToast, trustAppOf, heldTrustLevel, trustSafetyOf, trustSafetyFold } from './trustLevel.js';

/** Settings ▸ AI (Permissions is its first section); `safety`: with the Safety fold open @param {boolean} [safety] */
export function openTrustSettings(safety) {
	if (safety) trustSafetyFold.set(true);
	settingsSection.set(/** @type {any} */ ('ai'));
	settingsSearchSeed.set('');
	settingsOpen.set(/** @type {any} */ (true));
}

/** owner mock v7: the short toast after ANY answer to an AI question in this tab: what was chosen, how long it lasts,
 * and "Change in Settings" (Permissions, Safety open). Never names the badge.
 * @param {{label: string, value: string, cancel?: boolean}} choice @param {{everything?: boolean, app?: string}} [how] */
export function answeredToast(choice, how) {
	const w = TRUST_WORDS.answered;
	const text = how?.everything ? w.everything : choice?.cancel ? w.no : choice?.value === 'always' ? w.always : choice?.value === 'session' ? w.session : w.once;
	// a toast that cannot show never stands in the way of the answer itself
	try {
		showToastById('ai-trust-answered', text, [{ label: w.link, action: () => openTrustSettings(true) }]);
	} catch {}
}

/**
 * The "Allow everything" button for this question, or null (not a connector call, a question a Safety row keeps, no allowing
 * choice, an unknown app). @param {string} owner @param {string} tool @param {{value: string, cancel?: boolean}[] | undefined} choices
 * @param {(value: string) => void} answer presses the question's own allowing choice @param {string} [who] the app, when the asker knows it
 * @returns {{label: string, action: () => void} | null}
 */
export function trustToastChoice(owner, tool, choices, answer, who) {
	if (typeof owner !== 'string' || !owner.startsWith('connector:')) return null;
	const value = choices ? onceValue(choices) : 'once';
	const app = who || trustAppOf(owner);
	if (!value || !app) return null;
	// a question the credits or pictures Safety row keeps at every level: Allow everything would not cover it
	const row = safetyRowOf({ tool });
	if ((row === 'credits' || row === 'pictures') && rowOn(trustSafetyOf(app), row)) return null;
	// already on Allow everything (a removal still asks): the button would change nothing
	if (heldTrustLevel(owner, app) !== 'ask') return null;
	return {
		label: TRUST_WORDS.everything,
		// owner mock v7: no suggestion toast after it; the answer toast says what was set and for how long
		action: () => {
			allowEverythingFromToast(owner, app);
			answer(value);
			answeredToast({ label: TRUST_WORDS.everything, value }, { everything: true, app });
		}
	};
}

/** what a level-answered call returns: its result, saying which level answered @param {any} result @param {string} level */
export function trustNote(result, level) {
	const allowedBy = level === 'bypass' ? 'Bypass' : 'Allow everything';
	return result && typeof result === 'object' && !Array.isArray(result) ? { ...result, allowedBy } : result;
}
