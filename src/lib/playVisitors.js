// What VISITORS of a game may do besides touching things (a visitor = a view-only person playing in somebody's session).
//
//   play.visitors           {v: 1, mode: 'marked', reach?, wait?}: the game's rule. ABSENT = touch only.
//   userData.visitorClick   {v: 1, reach?, wait?, count?: 'all', once?: true}: this thing may be clicked. ABSENT = it may not.
//
// CLOSED is the answer to everything missing, unreadable or unknown, for the WHOLE block: one field this version does not
// know, one value it cannot read or that is out of range, or another version number, and the thing (the game) is closed.
// Dropping the part and going by the rest would open more than the maker wrote.
//
//   STORED  what the scene holds and sends: the block as it was written (`storedVisitorBlock`: only its size and shape
//           are checked, the same for a file and a message), so an older app that saves keeps a newer app's rule.
//   JUDGED  what it means here: `cleanVisitors` / `cleanVisitorClick`. Whoever acts on a rule reads it through these.
//
// A LEAF: imports one leaf.

import { smallBlock } from './smallBlock.js';

/** the version of both blocks. A new field or a new meaning = a new number */
export const VISITOR_RULE_V = 1;
export const VISITOR_MODES = Object.freeze(['touch', 'marked']);
/** metres from the visitor's body: [least, most, usual] */
export const VISITOR_REACH = Object.freeze([0.5, 20, 3]);
/** seconds between two clicks: [least, most, usual] */
export const VISITOR_WAIT = Object.freeze([0.2, 600, 0.5]);
/** whom the wait counts for: each visitor alone, or everyone together */
export const VISITOR_COUNTS = Object.freeze(['each', 'all']);

/** small enough to keep: a plain object of a few settings (a file and a message alike) @param {any} raw @returns {boolean} */
export const fitsVisitorBlock = (raw) => raw != null && smallBlock(raw);
/** a block as it is kept: a copy of what was written, or null when it is no block or too large @param {any} raw @returns {any} */
export const storedVisitorBlock = (raw) => (fitsVisitorBlock(raw) ? JSON.parse(JSON.stringify(raw)) : null);

/** @param {readonly number[]} range */
const within = ([min, max]) => (/** @type {any} */ v) => typeof v === 'number' && v >= min && v <= max;
/** @type {Record<string, (v: any) => boolean>} */
const SHARED = { v: (v) => v === VISITOR_RULE_V, reach: within(VISITOR_REACH), wait: within(VISITOR_WAIT) };
/** @type {Record<string, (v: any) => boolean>} */
const GAME = { ...SHARED, mode: (v) => VISITOR_MODES.includes(v) };
/** @type {Record<string, (v: any) => boolean>} */
const THING = { ...SHARED, count: (v) => VISITOR_COUNTS.includes(v), once: (v) => typeof v === 'boolean' };
/** every field known and readable, and of this version @param {any} raw @param {Record<string, (v: any) => boolean>} table */
const readable = (raw, table) => fitsVisitorBlock(raw) && Object.hasOwn(raw, 'v') && Object.keys(raw).every((k) => Object.hasOwn(table, k) && table[k](raw[k]));

/**
 * The game's rule as this version judges it; null = touch only. Reach and wait outlive a switch back to touch only.
 * @param {any} raw @returns {{v: number, mode: string, reach: number, wait: number} | null}
 */
export function cleanVisitors(raw) {
	if (!readable(raw, GAME)) return null;
	const { mode = 'touch', reach = VISITOR_REACH[2], wait = VISITOR_WAIT[2] } = raw;
	return mode === 'touch' && reach === VISITOR_REACH[2] && wait === VISITOR_WAIT[2] ? null : { v: VISITOR_RULE_V, mode, reach, wait };
}

/** the game's rule with every value filled in @param {any} play the scene's play block @returns {{v: number, mode: string, reach: number, wait: number}} */
export const visitorsOf = (play) => cleanVisitors(play?.visitors) ?? { v: VISITOR_RULE_V, mode: 'touch', reach: VISITOR_REACH[2], wait: VISITOR_WAIT[2] };

/** the game's rule as it is stored: tidy when this version can read it, else as it was written @param {any} raw @returns {any} */
export const storedVisitors = (raw) => (readable(raw, GAME) ? cleanVisitors(raw) : storedVisitorBlock(raw));
/** is there a rule here that this version cannot read? It is closed, and only the person takes it away @param {any} raw @returns {boolean} */
export const unreadableVisitors = (raw) => fitsVisitorBlock(raw) && !readable(raw, GAME);
/** the same of a thing's mark @param {any} raw @returns {boolean} */
export const unreadableVisitorClick = (raw) => fitsVisitorBlock(raw) && !readable(raw, THING);

/**
 * A thing's mark as this version judges it; null = no mark. `{v: 1}` = marked, everything as the game says.
 * @param {any} raw @returns {{v: number, reach?: number, wait?: number, count?: 'all', once?: true} | null}
 */
export function cleanVisitorClick(raw) {
	if (!readable(raw, THING)) return null;
	return {
		v: VISITOR_RULE_V,
		...(raw.reach === undefined ? {} : { reach: raw.reach }),
		...(raw.wait === undefined ? {} : { wait: raw.wait }),
		...(raw.count === 'all' ? { count: /** @type {const} */ ('all') } : {}),
		...(raw.once === true ? { once: /** @type {const} */ (true) } : {})
	};
}
