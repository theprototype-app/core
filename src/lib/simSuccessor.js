// mac-play-sim-successor: WHO TAKES THE WORLD OVER when the peer stepping it has gone.
//
// Only one peer steps a run (the initiator). Before this, when it left (closed its tab, lost its network, reloaded)
// every other peer only recorded that nobody steps any more, and the dynamic bodies froze where they were for
// everyone still playing. Now ONE remaining player takes the run over from the state it already holds.
//
// THE RULE, from facts every peer already has (no message decides it):
//   eligible = the peers still here (me + my open links), minus the one that left, minus AI agents' pages
//              (an agent never steps: 55), minus VIEWERS when a roles map is published (the cloud's capability
//              gate drops a viewer's `simulate` / `move`, so a viewer's run would reach nobody), and only those
//              IN PLAY (my own `isLocked`, everyone else's `playmode` presence; a room of editors has no game
//              to keep running)
//   pick     = an ADMIN first (the host, or whoever the host handed the room to; lowest id among them), else the
//              LOWEST peer id — the 29-F tie-break, so when two peers
//              disagree for a moment (one has not seen a `playmode` yet) and both start, the race rule they then
//              apply to each other picks the same peer this would have. Not `sessionHost`: it is null ON the host
//              and the host's id everywhere else, so it would elect two peers by construction.
//   minus AWAY  (host-away-cards) the pages whose last `linkaway` said hidden or frozen (this peer's own too while it is
//              hidden), as the frame-time vote does (a hidden page never votes): an away page steps nothing, so a run
//              handed to it stands still. Every peer hears the same broadcast, so the pick stays the same everywhere.
//              A room where every player is away keeps them (the run then resumes when one comes back).
//   a PAUSED run (paused-handoff-edges) goes to a page that keeps it paused: `pausedTakers` are the pages whose vote
//              said so (takesPaused, every page hears every vote) and me. When the pick above is not one of them (an
//              older build, which starts a run handed over paused RUNNING):
//              - `olderStarts` (the stepper LEFT: an older build arms its own succession, by the rule without this
//                line) -> that pick stands, with `resumes`: a second start here would be a race the older page wins
//                (no epoch, the lower id), so the room gets one flip fewer; the others say the game runs again;
//              - else (the stepper was judged silent or away: an older build never judges a paused stepper, so it would
//                never start) -> the first taker in the same order; with no taker, that pick with `resumes` (the
//                newer peers pass it over after two missed waits; the run then waits for its stepper's link to end,
//                and the older page's own leave path starts it running).
//   and never ME while my own signalling is down (`selfOffline`): a peer that is itself offline does not own the
//              room's game — in a two-peer room the offline one would otherwise elect itself and then be the one
//              that has to give the run up when it is back.
// A peer never takes a run over from a peer that is still here: `takeOverVerdict` refuses while we see a stepper
// at all (ours or another's), and the caller only asks once the stepper's link was finalized (the existing
// reconnect window, or its own goodbye). Nothing here changes who is BELIEVED: a take-over is an ordinary
// `simulate` start, judged by every receiver with the unchanged `simulateVerdict`.
//
// A LEAF that imports NOTHING (the simAuthority / kit authority shape), so the table is a vitest unit.

/**
 * @param {{me?: string | null, peers?: (string | null | undefined)[], gone?: string | null,
 *   playing?: ((id: string) => boolean) | null, agents?: (string | null | undefined)[],
 *   roleOf?: ((id: string) => string | null | undefined) | null, selfOffline?: boolean,
 *   away?: (string | null | undefined)[], paused?: boolean, pausedTakers?: (string | null | undefined)[],
 *   olderStarts?: boolean}} facts
 * @returns {{pick: string | null, eligible: string[], why: 'ok' | 'nobody-playing' | 'viewers-only' | 'no-id',
 *   resumes?: boolean}} `resumes` = the pick is an older build and will start a paused run running
 */
export function pickSuccessor(facts) {
	const me = facts?.me ? String(facts.me) : null;
	if (!me) return { pick: null, eligible: [], why: 'no-id' };
	const gone = facts?.gone ? String(facts.gone) : null;
	const present = new Set((facts?.peers ?? []).filter(Boolean).map(String));
	if (facts?.selfOffline !== true) present.add(me);
	else present.delete(me);
	if (gone) present.delete(gone);
	const agents = new Set((facts?.agents ?? []).filter(Boolean).map(String));
	const playing = typeof facts?.playing === 'function' ? facts.playing : () => true;
	const inPlay = [...present].filter((id) => !agents.has(id) && safe(() => playing(id), false) === true);
	if (!inPlay.length) return { pick: null, eligible: [], why: 'nobody-playing' };
	const roleOf = typeof facts?.roleOf === 'function' ? facts.roleOf : null;
	const role = (/** @type {string} */ id) => (roleOf ? safe(() => roleOf(id) ?? null, null) : null);
	const allowed = roleOf ? inPlay.filter((id) => role(id) !== 'viewer') : inPlay;
	if (!allowed.length) return { pick: null, eligible: [], why: 'viewers-only' };
	const away = new Set((facts?.away ?? []).filter(Boolean).map(String));
	const here = allowed.filter((id) => !away.has(id));
	const eligible = here.length ? here : allowed;
	eligible.sort();
	const first = (/** @type {string[]} */ ids) => ids.find((id) => role(id) === 'admin') ?? ids[0] ?? null;
	const pick = first(eligible);
	if (facts?.paused !== true || !pick) return { pick, eligible, why: 'ok' };
	const takers = new Set((facts?.pausedTakers ?? []).filter(Boolean).map(String));
	if (takers.has(pick)) return { pick, eligible, why: 'ok' };
	if (facts?.olderStarts !== true) {
		const taker = first(eligible.filter((id) => takers.has(id)));
		if (taker) return { pick: taker, eligible, why: 'ok' };
	}
	return { pick, eligible, why: 'ok', resumes: true };
}

/**
 * What THIS peer does about a run whose stepper `gone` has left.
 * - `start`   — we are the pick and nobody steps: take the run over
 * - `wait`    — another peer is the pick: it starts, we adopt its `simulate` as usual
 * - `present` — somebody steps already (we do, or we believe a peer does): refused, nothing to take over
 * - `pause`   — players remain but none may step (viewers only): the game pauses, and says so
 * - `none`    — nobody is in Play (a room of editors): the run simply ended with its stepper
 * @param {{simulating: boolean, remote: string | null | undefined, me: string | null | undefined,
 *   pick: string | null, why: string}} s
 * @returns {'start' | 'wait' | 'present' | 'pause' | 'none'}
 */
export function takeOverVerdict(s) {
	if (s?.simulating || (typeof s?.remote === 'string' && s.remote)) return 'present';
	if (!s?.pick) return s?.why === 'viewers-only' ? 'pause' : 'none';
	return s.pick === s.me ? 'start' : 'wait';
}

/** @template T @param {() => T} fn @param {T} fallback @returns {T} */
function safe(fn, fallback) {
	try {
		return fn();
	} catch {
		return fallback;
	}
}
