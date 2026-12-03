// Which questions an agent page may answer. A LEAF: imports nothing.
//
// Agents answer only the offers meant for them; other questions stay with a person.
//
// A toast with buttons is a question. An agent may press a button only when the toast was raised
// with an explicit `offer` kind from this table AND from the origin the table names. Everything
// else (a toast with no kind, a kind this build does not know, a kind from the wrong origin) is
// listed for the agent as `answerable: false` and has no button it can press.
//
// A NEW action toast is therefore not answerable by default. To make one answerable it needs a row
// here, the `offer` option at its call site, and its row in tests/unit/actionToastSites.test.js.

/**
 * kind -> who may raise it. `core` = the app's own code (a toast with no API source);
 * `plugin` = the hosted site's plugin through its `api.toast`. A module or a scene script never can.
 * @type {Readonly<Record<string, 'core' | 'plugin'>>}
 */
export const AGENT_OFFER_KINDS = Object.freeze({
	/** a role offered TO this page by an admin of the session */
	'role-offer': 'plugin',
	/** share or stash this page's own scene when it meets a session */
	'scene-share': 'core',
	/** a peer proposes to load a session into the scene this page is in */
	'session-load': 'core',
	/** a peer asks to take control of an object this page holds the lock on (the agent answers for its own lock;
	 * unanswered for 60 s, a person who may edit gets it: lockControl.applyLockRequest) */
	'take-control': 'core'
});

/** The sentence an agent reads when it tries to answer a question that is not its own. */
export const PERSON_ONLY_OFFER = 'This question is for a person. An agent cannot answer it; it stays in the app until someone there does.';

/**
 * The offer kind of a toast row when an agent may answer it, else null.
 * @param {any} entry a toastStore row
 * @returns {string | null}
 */
export function answerableOfferKind(entry) {
	if (!entry || typeof entry !== 'object') return null;
	const kind = entry.offer;
	if (typeof kind !== 'string' || !Object.prototype.hasOwnProperty.call(AGENT_OFFER_KINDS, kind)) return null;
	const origin = entry.source == null ? 'core' : entry.source && entry.source.kind === 'plugin' ? 'plugin' : null;
	return origin !== null && AGENT_OFFER_KINDS[kind] === origin ? kind : null;
}

/**
 * What an API caller (a module, the plugin, a scene script) may put on its toast as `offer`:
 * only the plugin, and only a kind the table gives to the plugin.
 * @param {any} source the API source record @param {any} offer what the caller passed
 * @returns {string | undefined}
 */
export function apiOfferKind(source, offer) {
	if (typeof offer !== 'string' || !source || source.kind !== 'plugin') return undefined;
	return Object.prototype.hasOwnProperty.call(AGENT_OFFER_KINDS, offer) && AGENT_OFFER_KINDS[offer] === 'plugin' ? offer : undefined;
}
