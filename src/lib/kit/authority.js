// 34 R2 (T3) — WHO DECIDES a kit change: ONE authority peer (proposal §4.4, fork F2).
//
// A pure LEAF (imports nothing), so every peer — and every fake peer in the logic sim
// (tests/unit/sim) — answers the question from the same facts with the same function. Two
// peers must never both believe they are the authority for long, and when the authority
// leaves, the next one must be obvious to everybody without a message:
//
//   1. the SESSION HOST (the peer the room was joined through), while it is still here
//   2. else the PHYSICS INITIATOR (the stepping peer — the one that knows speeds and holds;
//      the spawner's "the INITIATOR spawns and everybody else receives" rule)
//   3. else the INCUMBENT — the peer that wrote the kit document last (`doc.by`), while it is still here.
//      Every peer holding the document agrees on it (a joiner gets it with the snapshot), so a
//      person with a smaller id joining mid-round no longer takes the round over (55, 1.48.1)
//   4. else the SMALLEST peer id among me and the peers I see (the roles module's fallback,
//      and 31-towers' "else the lowest peer id")
//
// A peer with no id yet (offline, before the signalling server answered) is alone, so it
// is its own authority — a single-player game never waits for a network.
//
// 55 (41's gem test): AN AI AGENT'S PAGE IS NEVER THE AUTHORITY while a person is present — the
// rule "an agent page is nobody's host" applied to the kit. Agent ids (`agents`, self-declared on
// the roster, which every peer holds) are dropped from every tier; a session of agents only
// still has an authority (the smallest of them), so a page alone with another agent never stalls.

// mcp-diorama2 (20): A VIEW-ONLY GUEST IS NEVER THE AUTHORITY while an editor is here, and the HOST comes first. Under
// the cloud roles every peer drops a viewer's kit / behaviour / simulation messages at the capability gate, so a viewer
// that won the smallest-id tier decided for nobody and the round stalled. `roleOf` reads the roles map every peer
// holds (the same answer everywhere): viewers leave the eligible set, then an ADMIN (the host, or whoever the host
// handed the room to) is tier 0, after the physics initiator (201-football-live: the authority follows the run). No roles (open source, no plugin) = no viewers = the rule as it was.

// host-away-followups: A PAGE THAT IS AWAY STANDS ASIDE. A phone whose player switched apps keeps its links up but its
// page is hidden (no frames, so no kit tick) or frozen: as the authority it decided for nobody and the round stood still.
// `away` = the ids whose last `linkaway` said hidden (every peer hears the same broadcast; a page counts itself while it
// is hidden). They leave the eligible set for the admin, incumbent and smallest-id tiers, as agents do (a room where
// everyone is away keeps the rule as it was). The physics INITIATOR tier is not judged here: a stepper that goes away
// hands its run over itself (simAway), and the authority follows the run.

/**
 * @param {{me?: string | null, peers?: (string | null | undefined)[], host?: string | null,
 *   initiator?: string | null, incumbent?: string | null, agents?: (string | null | undefined)[],
 *   roleOf?: ((id: string) => string | null | undefined) | null, away?: (string | null | undefined)[]}} facts
 *   `me` this peer's id · `peers` the ids it is connected to · `host` the session host as this
 *   peer knows it · `initiator` the peer stepping the physics (this peer's id when it is)
 *   · `incumbent` the peer that wrote the kit document last ('' / null before any write)
 *   · `agents` the AI agents' ids among them (this peer's own too when it is one)
 *   · `away` the ids whose page is hidden or frozen (this peer's own too while it is)
 * @returns {string | null} the authority's id (null only when nobody has an id: then `me` decides)
 */
export function pickAuthority(facts) {
	const me = facts?.me ? String(facts.me) : null;
	const present = new Set((facts?.peers ?? []).filter(Boolean).map(String));
	if (me) present.add(me);
	const agents = new Set((facts?.agents ?? []).filter(Boolean).map(String));
	const people = [...present].filter((id) => !agents.has(id));
	let eligible = new Set(people.length ? people : present);
	const roleOf = typeof facts?.roleOf === 'function' ? facts.roleOf : null;
	const role = (/** @type {string} */ id) => {
		try {
			return roleOf ? roleOf(id) ?? null : null;
		} catch {
			return null;
		}
	};
	if (roleOf) {
		const editors = [...eligible].filter((id) => role(id) !== 'viewer');
		if (editors.length) eligible = new Set(editors);
	}
	const away = new Set((facts?.away ?? []).filter(Boolean).map(String));
	const here = [...eligible].filter((id) => !away.has(id));
	const standing = here.length ? new Set(here) : eligible;
	// 201-football-live: the peer stepping the physics decides BEFORE the admin. A module's own authority is
	// `api.physics.isInitiator()` while a run is live, so an admin tier above it split the room in two: the
	// behaviour ran on the admin, the module refused its call there (not the stepper), and no goal ever counted.
	const initiator = facts?.initiator ? String(facts.initiator) : null;
	if (initiator && eligible.has(initiator)) return initiator;
	if (roleOf) {
		const admins = [...standing].filter((id) => role(id) === 'admin').sort();
		if (admins.length) return admins[0];
	}
	const host = facts?.host ? String(facts.host) : null;
	if (host && standing.has(host)) return host;
	const incumbent = facts?.incumbent ? String(facts.incumbent) : null;
	if (incumbent && standing.has(incumbent)) return incumbent;
	const ids = [...standing].sort();
	return ids[0] ?? null;
}

/** Is `facts.me` the authority? A peer with no id is (it is alone). @param {Parameters<typeof pickAuthority>[0]} facts */
export function isAuthorityFor(facts) {
	if (!facts?.me) return true;
	return pickAuthority(facts) === String(facts.me);
}
