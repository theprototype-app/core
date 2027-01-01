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
/** a panel in front is carried with the play space (teleport, stick walk, snap turn). Walked further from it
 * than this, or with it behind the person for BEHIND_MS, it takes its place in front once more. */
export const STRAY_M = 1.5;
export const BEHIND_MS = 3000;

/** @typedef {'auto' | 'hand' | 'front'} MenuPlace */

/** @param {unknown} v @returns {MenuPlace} */
export const menuPlaceOf = (v) => (v === 'hand' || v === 'front' ? v : 'auto');

let frameNo = 0;
let lone = { cand: /** @type {string | null} */ (null), since: 0, hand: /** @type {string | null} */ (null) };
let episode = { front: false, last: -Infinity, anchor: /** @type {any} */ (null), pointer: /** @type {string | null} */ (null), behindSince: /** @type {number | null} */ (null) };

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

/** the hand that points alone: the one tracked hand (alone for LONE_MS), and after the second hand came back
 * still that hand for as long as the panel it was pointing at stands in front @returns {'left' | 'right' | null} */
export function loneHand() {
	const hand = lone.hand ?? (frontStands() ? episode.pointer : null);
	return hand === 'left' || hand === 'right' ? hand : null;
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
 * @param {boolean} want wantsFront() now
 * @returns {{front: boolean, anchor: any, set: (anchor: any) => void}}
 */
export function askPlace(want) {
	if (frameNo - episode.last > EPISODE_FRAMES) episode = { front: want, last: frameNo, anchor: null, pointer: lone.hand, behindSince: null };
	else if (want && !episode.front) episode = { front: true, last: frameNo, anchor: null, pointer: lone.hand, behindSince: null };
	episode.last = frameNo;
	const e = episode;
	return { front: e.front, anchor: e.anchor, set: (anchor) => ((e.anchor = anchor), (e.behindSince = null), placeNo++) };
}

/** how many times a panel took a place in front (a press that began before the last one is not a fresh press) */
let placeNo = 0;
export const placeCount = () => placeNo;

/** does a panel stand in front of the person right now? */
export function frontStands() {
	return episode.front && !!episode.anchor && frameNo - episode.last <= EPISODE_FRAMES;
}

/**
 * Has the person left the panel in front: walked further than STRAY_M from it, or had it behind them for
 * BEHIND_MS? Then it takes its place in front once more.
 * @param {number} now ms @param {number} dist metres on the floor from the eyes to the panel @param {boolean} behind
 */
export function strayed(now, dist, behind) {
	if (dist > STRAY_M) return true;
	if (!behind) return (episode.behindSince = null), false;
	episode.behindSince ??= now;
	return now - episode.behindSince >= BEHIND_MS;
}

/** tests: forget everything */
export function resetMenuPlace() {
	frameNo = 0;
	lone = { cand: null, since: 0, hand: null };
	episode = { front: false, last: -Infinity, anchor: null, pointer: null, behindSince: null };
}

/** what the suites read */
export function menuPlaceDebug() {
	return { lone: lone.hand, cand: lone.cand, front: episode.front, placed: !!episode.anchor, pointer: loneHand() };
}
