// What each optional wire feature is, for whoever reads or tests the list. Nothing in the app imports it: the ids a page
// announces are wireProto.js FEATURE_IDS (a unit test keeps the two alike), these words would only ride the first load.

/**
 * THE FEATURES REGISTRY: everything optional on the wire, one row each.
 *   id       short, at most 32 characters, never reused for another meaning
 *   since    the release that first announced it
 *   what     one plain sentence
 *   without  what a sender does toward a peer that lacks it:
 *            'fallback' (send the older form), 'skip' (do not send), or
 *            'tell' (the People row says that peer must reload to get it)
 * Every row needs `without` (unit test) and one e2e row with the feature switched off (`debugFeaturesOff`).
 * @type {ReadonlyArray<{id: string, since: string, what: string, without: 'fallback' | 'skip' | 'tell'}>}
 */
export const FEATURES = Object.freeze([
	Object.freeze({ id: 'fc', since: '2.0', what: 'the fast movement channel: a second, unordered data channel for pose and cursor updates', without: 'fallback' }),
	// the answer side sends each kind exactly as its own request would (wire/registry.js STATE_PULLS, peerHandler APPLY.getstate)
	Object.freeze({ id: 'getstate', since: '2.0', what: 'one request for the current state of a scene, in place of one request per kind of state', without: 'fallback' }),
	// agent/confirmGate.js: a peer without it would ask the person about a program it cannot show, so it is not asked
	Object.freeze({ id: 'askprogram', since: '2.6', what: 'a question that shows the program an AI app wants to run', without: 'skip' }),
	// wire/handshake.js askMissed: a new guest asks its host what a third person made while it was joining
	Object.freeze({ id: 'getmissed', since: '2.10', what: 'a new guest asks its host for what others made while it was joining', without: 'skip' })
]);
