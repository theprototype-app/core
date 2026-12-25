// What VISITORS of a game may do besides touching things (a visitor = a view-only person playing in somebody's session).
//
//   play.visitors           {mode: 'marked', reach, wait}: the game's rule. ABSENT = touch only.
//   userData.visitorClick   {reach?, wait?, count?: 'all', once?: true}: this thing may be clicked. ABSENT = it may not.
//
// CLOSED is the answer to everything missing, unreadable or unknown: an old scene, a new scene, a mode of a newer
// version. A mark does nothing while the game says touch only. Whoever reads a mark reads it through cleanVisitorClick
// (a file or a peer can hold anything).
//
// A LEAF: imports nothing.

export const VISITOR_MODES = Object.freeze(['touch', 'marked']);
/** metres from the visitor's body: [least, most, usual] */
export const VISITOR_REACH = Object.freeze([0.5, 20, 3]);
/** seconds between two clicks: [least, most, usual] */
export const VISITOR_WAIT = Object.freeze([0.2, 600, 0.5]);
/** whom the wait counts for: each visitor alone, or everyone together */
export const VISITOR_COUNTS = Object.freeze(['each', 'all']);

/** @param {any} v @returns {v is Record<string, any>} */
const isBlock = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
/** a number inside its range, or undefined for anything that is not a number @param {any} v @param {readonly number[]} range */
const inRange = (v, [min, max]) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined);

/**
 * The game's rule as it is stored; null = touch only, nothing to store. Reach and wait outlive a switch back to touch only.
 * @param {any} raw @returns {{mode: string, reach: number, wait: number} | null}
 */
export function cleanVisitors(raw) {
	if (!isBlock(raw)) return null;
	const mode = raw.mode === 'marked' ? 'marked' : 'touch';
	const reach = inRange(raw.reach, VISITOR_REACH) ?? VISITOR_REACH[2];
	const wait = inRange(raw.wait, VISITOR_WAIT) ?? VISITOR_WAIT[2];
	return mode === 'touch' && reach === VISITOR_REACH[2] && wait === VISITOR_WAIT[2] ? null : { mode, reach, wait };
}

/** the game's rule with every value filled in @param {any} play the scene's play block @returns {{mode: string, reach: number, wait: number}} */
export const visitorsOf = (play) => cleanVisitors(play?.visitors) ?? { mode: 'touch', reach: VISITOR_REACH[2], wait: VISITOR_WAIT[2] };

/**
 * A thing's mark as it is stored; null = no mark. `{}` = marked, everything as the game says.
 * @param {any} raw @returns {{reach?: number, wait?: number, count?: 'all', once?: true} | null}
 */
export function cleanVisitorClick(raw) {
	if (!isBlock(raw)) return null;
	const reach = inRange(raw.reach, VISITOR_REACH);
	const wait = inRange(raw.wait, VISITOR_WAIT);
	return {
		...(reach === undefined ? {} : { reach }),
		...(wait === undefined ? {} : { wait }),
		...(raw.count === 'all' ? { count: /** @type {const} */ ('all') } : {}),
		...(raw.once === true ? { once: /** @type {const} */ (true) } : {})
	};
}
