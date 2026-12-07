// phone-host-handoff: THE STEPPING PEER WENT AWAY WITHOUT LEAVING.
//
// Only one peer steps a run. When that peer is a phone and its player switches apps, the tab is hidden: the browser
// stops its frames (so its steps) and may freeze the page outright, but its links stay UP, so nobody's reconnect
// window ever runs out and the successor rule (simSuccessor) never fires: the game stood still for everyone.
//
// Three rules, all pure functions of facts a peer already holds (a LEAF that imports NOTHING):
//   1. THE AWAY HANDOFF (`pickAwayTarget`). The stepper, in its `visibilitychange` / `pagehide` / `freeze` handler,
//      hands the world to a spectator through the 78 F25 path (`simhandoff`, settling moves, stop: one ordered
//      connection). The target comes from the FRESH frame-time votes: a hidden tab, an agent page and a viewer never
//      vote, so a voter is visible and allowed by construction. A DESKTOP first (it is rarely the next to be
//      backgrounded), then the fastest frame, then the lowest id.
//   2. THE SILENT STEPPER (`stepperSilent`). A page frozen before its handler ran sends nothing. A stepper says
//      "I stepped" every vote round (`simulate` + `beat`, sent only when a step really ran); a spectator that heard
//      a beat from this stepper and then nothing for SILENT_MS, with the link still open, treats it as gone and runs
//      the ordinary succession. Never judged by a peer that is itself hidden or whose own timer just stalled, and
//      never against a stepper that never beat (an older build). host-away-cards: a PAUSED stepper is judged too: it
//      beats every round on its timer, and a page frozen before its handler ran stops those beats like any other.
//      paused-handoff-edges: a page that is HIDDEN (not frozen) before its handler ran keeps those timer beats going
//      (only Chromium's intensive throttling, after 5 min hidden, spaces them past SILENT_MS). So a stepper whose
//      `linkaway` said hidden SILENT_MS ago is judged silent too, beats or not: it is away, its frames are stopped.
//   3. THE EPOCH (`epochVerdict`, `nextEpoch`). Every start of stepping carries a counter one above the highest this
//      peer has seen. A woken page still believes it steps: the HIGHER epoch keeps the world, whatever the ids, so
//      the old stepper yields to its successor instead of rewinding the game; equal or absent epochs fall back to
//      the lower-id rule (simAuthority), which is the genuine simultaneous-start race. And a page that wakes holds
//      its first steps a moment (`resumeHoldMs`) so the successor's claim, queued while it slept, lands first.

/** a stepper is silent after this long without a beat or a body move (hidden-tab timers still fire every 1 s) */
export const SILENT_MS = 5000;
/** a step counts for the beat if it ended within this (the vote round is 1.5 s) */
export const BEAT_STEP_MS = 2500;
/** a page whose steps stopped this long was away (hidden, frozen, suspended) */
export const AWAY_GAP_MS = 3000;
/** ...and holds its steps this long after waking, so queued claims are read before it moves anything */
export const RESUME_HOLD_MS = 1500;
/** a judge whose own round timer was this late was stalled itself: it skips the round */
export const JUDGE_LATE_MS = 4000;
const VOTE_FRESH_MS = 6000; // simPace.VOTE_STALE_MS (kept equal by a unit row; this leaf imports nothing)

/**
 * What kind of device this page runs on, for the vote ("a desktop first").
 * @param {{ua?: string | null, coarse?: boolean, xr?: boolean}} d
 * @returns {'desktop' | 'phone' | 'vr'}
 */
export function deviceOf(d) {
	const ua = String(d?.ua ?? '');
	if (d?.xr === true || /OculusBrowser|Quest|Pico|VisionOS/i.test(ua)) return 'vr';
	if (/Mobi|Android|iPhone|iPad|iPod/i.test(ua) || d?.coarse === true) return 'phone';
	return 'desktop';
}

/**
 * Who takes the world when the stepper's page goes away.
 * @param {{peerId: string, frameMs: number, at: number, dev?: string}[]} votes
 * @param {number} now
 * @param {{open?: Iterable<string> | null, exclude?: Iterable<string> | null}} [opts] `open` = the links that are up
 * @returns {string | null}
 */
export function pickAwayTarget(votes, now, opts = {}) {
	const open = opts.open ? new Set([...opts.open].map(String)) : null;
	const exclude = new Set([...(opts.exclude ?? [])].map(String));
	let best = null;
	for (const v of votes ?? []) {
		if (!v || typeof v.peerId !== 'string' || !v.peerId) continue;
		if (!(v.frameMs > 0) || !(now - v.at <= VOTE_FRESH_MS)) continue;
		if (exclude.has(v.peerId) || (open && !open.has(v.peerId))) continue;
		if (!best || rank(v) < rank(best) || (rank(v) === rank(best) && (v.frameMs < best.frameMs || (v.frameMs === best.frameMs && v.peerId < best.peerId)))) best = v;
	}
	return best ? best.peerId : null;
}

/**
 * host-away-followups: the votes a PAUSED run may go to. A paused run moves house paused, and only a build that says it
 * starts a handed-over run paused (`takesPaused` on its vote) gets one: an older build would start it running.
 * @template {{takesPaused?: boolean}} V @param {V[]} votes @param {boolean} paused @returns {V[]}
 */
export function awayVotes(votes, paused) {
	return paused ? (votes ?? []).filter((v) => v?.takesPaused === true) : [...(votes ?? [])];
}

/** a vote's device kind as the wire carries it (anything else is an older or a foreign build: none)
 * @param {unknown} dev @returns {'desktop' | 'phone' | 'vr' | undefined} */
export function readDev(dev) {
	return dev === 'desktop' || dev === 'phone' || dev === 'vr' ? dev : undefined;
}

/** @param {{dev?: string}} v */
function rank(v) {
	return v.dev === 'desktop' || v.dev === undefined ? 0 : 1; // an older build sends no `dev`: it is not put last
}

/**
 * Is the stepper we watch silent (its page frozen or its frames stopped) although its link is up?
 * @param {{now: number, heardAt: number, beats: number, linkOpen: boolean, selfHidden?: boolean,
 *   roundLateMs?: number, awaySince?: number}} s `heardAt` = its last beat or body move; `beats` = how many beats
 *   it ever sent; `awaySince` = when its `linkaway` said hidden (0 or absent = it is visible)
 * @returns {boolean}
 */
export function stepperSilent(s) {
	if (!s || !s.linkOpen || s.selfHidden === true) return false;
	if (!(s.beats > 0) || !(s.heardAt > 0)) return false; // an older build never beats: never judged
	// host-away-cards: a PAUSED run is judged like a running one. It steps nothing, but its stepper beats every round on
	// its timer (all beating builds do, paused or not), so a frozen paused page goes quiet the same way.
	if ((s.roundLateMs ?? 0) > JUDGE_LATE_MS) return false; // we were the one stalled
	if ((s.awaySince ?? 0) > 0 && s.now - /** @type {number} */ (s.awaySince) > SILENT_MS) return true; // paused-handoff-edges
	return s.now - s.heardAt > SILENT_MS;
}

/** the epoch a start of stepping carries: one above the highest this peer has seen @param {number} seen */
export function nextEpoch(seen) {
	return (Number.isFinite(seen) && seen > 0 ? Math.floor(seen) : 0) + 1;
}

/**
 * The epoch a start carries. A run that MOVES house (an away handoff, a succession) is one above the highest seen, so
 * it outranks the page it left. A person's own Play does NOT outrank a run already in the room: it carries the
 * highest epoch seen (at least 1), so two presses that race stay equal and the lower-id rule decides as before.
 * @param {number} seen @param {boolean} moved
 */
export function startEpoch(seen, moved) {
	return moved ? nextEpoch(seen) : Math.max(1, nextEpoch(seen) - 1);
}

/** @param {unknown} e @returns {number | null} a wire epoch, or null (absent: an older build) */
export function readEpoch(e) {
	return typeof e === 'number' && Number.isFinite(e) && e > 0 && e < 2 ** 40 ? Math.floor(e) : null;
}

/**
 * Two claims on one world: the HIGHER epoch keeps it. `null` = the epochs cannot decide (equal, or one side is an
 * older build): the caller falls back to simAuthority's lower-id rule.
 * @param {number | null | undefined} mine the epoch of the claim we hold (our own run's, or the stepper's we watch)
 * @param {number | null | undefined} theirs the incoming claim's
 * @returns {'theirs' | 'mine' | null}
 */
export function epochVerdict(mine, theirs) {
	const a = readEpoch(mine);
	const b = readEpoch(theirs);
	if (a === null || b === null || a === b) return null;
	return b > a ? 'theirs' : 'mine';
}

/**
 * A step is about to run after `idleMs` without one: how long the stepper holds first (0 = step now). Alone in the
 * room there is nobody to have taken the run, so no hold.
 * @param {number} idleMs @param {boolean} hasPeers @returns {number}
 */
export function resumeHoldMs(idleMs, hasPeers) {
	return hasPeers && idleMs > AWAY_GAP_MS ? RESUME_HOLD_MS : 0;
}
