// @ts-nocheck
// The "who decides" functions as they were before NET-09 moved them onto src/lib/elect.js, kept only as the
// reference the elect unit compares the new code with (same facts, same verdict).

export function legacyPickAuthority(facts) {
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

export function legacyPickSuccessor(facts) {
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

function safe(fn, fallback) {
	try {
		return fn();
	} catch {
		return fallback;
	}
}
