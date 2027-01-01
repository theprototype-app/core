// WHERE A HAND PANEL STANDS: on the menu hand, or standing in front of the person. The pure half, a LEAF (no
// stores, no three): the one rule every hand panel asks through vrRadialMenu's handMenuPose.
// A panel on a hand needs the OTHER hand to point at it. With one hand or controller only, it stands in front
// of the person instead, upright, and stays there (it follows neither head nor hand).

/** one hand alone for this long counts as one-handed; a shorter loss of tracking moves nothing */
export const LONE_MS = 2000;
/** panels asked for again within this many frames are the same opening (a ring that turns into its panel).
 * Frames, not time: a session that is hidden for a while (the headset's own menu) must not move a panel. */
export const EPISODE_FRAMES = 3;
/** in front: this far from the eyes and this much under them (the asset browser's pinned place) */
export const FRONT_M = 0.65;
export const FRONT_DROP_M = 0.15;
/** in front a panel is this much larger, so it reads as it does beside the hand */
export const FRONT_SCALE = 1.45;
/** a panel with this lift over the ring's place stands at the front height; others keep their distance to it
 * (a keyboard under its panel) */
export const FRONT_LIFT_REF = 0.1;

/** @typedef {'auto' | 'hand' | 'front'} MenuPlace */

/** @param {unknown} v @returns {MenuPlace} */
export const menuPlaceOf = (v) => (v === 'hand' || v === 'front' ? v : 'auto');

let frameNo = 0;
let lone = { cand: /** @type {string | null} */ (null), since: 0, hand: /** @type {string | null} */ (null) };
let episode = { front: false, last: -Infinity, at: -Infinity, anchor: /** @type {any} */ (null) };

/**
 * Each frame: which hands are tracked now. One hand alone for LONE_MS becomes the lone hand; two hands, or
 * none, end it at once.
 * @param {number} now ms @param {string[]} tracked handedness of every tracked hand or controller
 * @returns {string | null} the lone hand
 */
export function noteTracked(now, tracked) {
	frameNo++;
	const only = tracked.length === 1 ? tracked[0] : null;
	if (only !== lone.cand) lone = { cand: only, since: now, hand: null };
	if (only && now - lone.since >= LONE_MS) lone.hand = only;
	return lone.hand;
}

/** the one tracked hand (alone for LONE_MS), or null @returns {'left' | 'right' | null} */
export function loneHand() {
	return lone.hand === 'left' || lone.hand === 'right' ? lone.hand : null;
}

/**
 * Should a panel that opens now stand in front?
 * @param {MenuPlace} pref @param {boolean} oneHandedPref the One-handed setting is on
 */
export function wantsFront(pref, oneHandedPref) {
	if (pref === 'front') return true;
	if (pref === 'hand') return false;
	return oneHandedPref || !!lone.hand;
}

/**
 * A panel asks for its place. An opening keeps its place: one that began on the hand moves in front ONCE when
 * the other hand is lost, one that stands in front stays when the second hand comes back (nothing jumps; the
 * next opening is on the hand again).
 * @param {number} now ms @param {boolean} want wantsFront() now
 * @returns {{front: boolean, anchor: any, set: (anchor: any) => void}}
 */
export function askPlace(now, want) {
	if (frameNo - episode.last > EPISODE_FRAMES) episode = { front: want, last: frameNo, at: now, anchor: null };
	else if (want && !episode.front) episode = { front: true, last: frameNo, at: now, anchor: null };
	episode.last = frameNo;
	const e = episode;
	return { front: e.front, anchor: e.anchor, set: (anchor) => ((e.anchor = anchor), (e.at = now)) };
}

/** when the panels on show took their place in front (ms), or -Infinity while they ride the hand */
export function frontSince() {
	return episode.front && episode.anchor ? episode.at : -Infinity;
}

/** tests: forget everything */
export function resetMenuPlace() {
	frameNo = 0;
	lone = { cand: null, since: 0, hand: null };
	episode = { front: false, last: -Infinity, at: -Infinity, anchor: null };
}

/** what the suites read */
export function menuPlaceDebug() {
	return { lone: lone.hand, cand: lone.cand, front: episode.front, placed: !!episode.anchor };
}
