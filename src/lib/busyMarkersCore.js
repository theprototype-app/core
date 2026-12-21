// Plan 90 A2 / A8 / A9 / A10: THE BUSY MARKER's rules, pure (no stores, no three, no wire). busyMarkers.js wires it.
//
// An agent working on an object marks it: a look on the object, a world label ("NAME (agent) is building: OBJECT"), an
// optional progress bar and the agent's latest one-line status as a caption. Every peer sees it; it changes no scene
// data and is never saved, sent as scene content or undone.
//
// Rules (I3 read, plan 90): only the working agent's OWN connection sets it (a peer speaks for its own rows only, and
// a set from a peer replaces that peer's whole set); a SOFT hold: a person may still edit after "Edit anyway", a
// person's own lock always wins (a mark on an object a person holds is refused, never taken over); other agents are
// refused with the holder's name. Capped: PER_AGENT markers per agent, objects only, IDLE_MS without a progress call
// or MAX_MS in all ends it as "failed: timed out". Text drawn or spoken to people is ONE cleaned line of at most
// LINE_MAX characters. Progress at most one update a second; screen-reader text at most one per marker per SR_GAP_MS,
// in steps of 10 %. A failed marker blocks nobody and stays FAILED_SHOW_MS so people can read it, then goes.

export const PER_AGENT = 8;
export const IDLE_MS = 10 * 60 * 1000;
export const MAX_MS = 60 * 60 * 1000;
export const PROGRESS_GAP_MS = 1000;
export const LINE_MAX = 80;
export const SR_GAP_MS = 10 * 1000;
export const FAILED_SHOW_MS = 10 * 60 * 1000;
/** the most rows one peer's set may carry (a person's tab can run a few agents) */
export const ROWS_PER_PEER = 4 * PER_AGENT;
/** what this page remembers about a peer's row (its first-seen time, a person's Cancel) is kept until the row has been
 * gone this long: a row that leaves and comes straight back is the same row */
export const PEER_FORGET_MS = IDLE_MS;
/** at most this many remembered rows per peer; past it that peer's rows on NEW objects wait (never the remembered ones) */
export const SEEN_PER_PEER = 8 * ROWS_PER_PEER;

/** the reasons the APP knows (a fixed list); an agent's own reason is cleaned text after the app's "failed:" */
export const REASON = Object.freeze({ left: 'left', timeout: 'timeout', tooBig: 'tooBig', cancelled: 'cancelled' });

// THE WORDS people read (owner-approved, plan 90). They change here only.
export const BUSY_WORDS = Object.freeze({
	building: (/** @type {string} */ who, /** @type {string} */ obj) => who + ' (agent) is building: ' + obj,
	failed: (/** @type {string} */ reason) => 'failed: ' + reason,
	reasons: Object.freeze({ left: 'the agent left the session', timeout: 'timed out', tooBig: 'the file is too big', cancelled: 'cancelled' }),
	editAsk: (/** @type {string} */ who, /** @type {string} */ obj) => who + ' (agent) is building this: ' + obj + '. Edit anyway?',
	editAnyway: 'Edit anyway',
	leaveIt: 'Leave it',
	cancel: (/** @type {string} */ who) => "Cancel " + who + "'s work on this",
	keep: 'Keep block-out',
	retry: 'Retry',
	refusedAgent: (/** @type {string} */ obj, /** @type {string} */ who) => obj + ' is being built by ' + who + ' (agent): it can be changed when that ends',
	refusedPerson: (/** @type {string} */ obj) => obj + ' is being edited by a person: it cannot be marked busy now',
	sr: (/** @type {string} */ obj, /** @type {string} */ who, /** @type {number | null} */ pct) => obj + ': being built by ' + who + ' (agent)' + (pct === null ? '' : ', ' + pct + '%'),
	srFailed: (/** @type {string} */ obj, /** @type {string} */ who, /** @type {string} */ why) => obj + ': ' + who + ' (agent) failed: ' + why
});

/**
 * One line of text for people: first line only, no control or format characters, spaces collapsed, at most `max`.
 * Drawn as text (canvas / textContent), never markup.
 * @param {unknown} s @param {number} [max]
 */
export function cleanLine(s, max = LINE_MAX) {
	if (typeof s !== 'string') return '';
	const first = s.split(/[\r\n\u2028\u2029]/)[0];
	const t = first.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u180e\ufe00-\ufe0f]/gu, '').replace(/\s+/g, ' ').trim();
	return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

/**
 * plan 90 A10: a task's caption = the agent's NEWEST non-empty line, cleaned as cleanLine (the same rule as the
 * delegator's status {delegated}.agentSays, so every peer reads the same words). @param {unknown} text
 */
export function lastLineOf(text) {
	if (typeof text !== 'string') return '';
	const lines = text.split(/[\r\n\u2028\u2029]/).map((l) => cleanLine(l)).filter(Boolean);
	return lines.at(-1) ?? '';
}

/** a progress value: a number 0..1, or null @param {unknown} p */
export function cleanProgress(p) {
	return typeof p === 'number' && Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : null;
}

/**
 * @typedef {{uuid: string, by: string, label: string, progress: number | null, status: string, failed: string,
 *   at: number, touched: number, progressAt: number, taskId?: string}} Marker
 *   failed: '' while working, else the reason text (an app reason's words or the agent's cleaned reason)
 */

/** a fresh table: our own markers, and each peer's set by the connection it came on */
export function createBusyTable() {
	return {
		/** @type {Map<string, Marker>} */ mine: new Map(),
		/** @type {Map<string, Map<string, Marker>>} */ remote: new Map(),
		/** a peer's markers hidden here (key peer + '\n' + uuid). sticky = a person cancelled it while it was working, or it
		 * ran past MAX_MS here: hidden until the row has been gone PEER_FORGET_MS. Not sticky = a dismissed FAILED row:
		 * hidden until that peer drops it or works on the object again. until = the cap's own end (0 = none): the row then
		 * starts a new MAX_MS @type {Map<string, {sticky: boolean, until: number}>} */
		hushed: new Map(),
		/** each peer row this page has seen (same key): `at` = first seen (the MAX_MS cap counts from it), `here` = in the
		 * peer's newest set, `last` = when it was last there @type {Map<string, {at: number, last: number, here: boolean}>} */
		seen: new Map()
	};
}
/** @typedef {ReturnType<typeof createBusyTable>} BusyTable */

/** a WORKING marker on `uuid`, ours first, with the peer it belongs to ('' = ours) @param {BusyTable} t @param {string} uuid */
export function workingMarker(t, uuid) {
	const m = t.mine.get(uuid);
	if (m && !m.failed) return { peer: '', m };
	for (const [peer, set] of t.remote) {
		const r = set.get(uuid);
		if (r && !r.failed) return { peer, m: r };
	}
	return null;
}

/** any marker on `uuid` (working first, then failed) @param {BusyTable} t @param {string} uuid */
export function anyMarker(t, uuid) {
	const w = workingMarker(t, uuid);
	if (w) return w;
	const m = t.mine.get(uuid);
	if (m) return { peer: '', m };
	for (const [peer, set] of t.remote) if (set.has(uuid)) return { peer, m: /** @type {Marker} */ (set.get(uuid)) };
	return null;
}

/** our working markers held by `by` @param {BusyTable} t @param {string} by */
export const markersOf = (t, by) => [...t.mine.values()].filter((m) => m.by === by && !m.failed);

/**
 * Mark `uuid` busy for agent `by` (or update its own marker: label, progress, status; renews the timeout).
 * @param {BusyTable} t @param {string} uuid
 * @param {{by: string, label?: unknown, progress?: unknown, status?: unknown, taskId?: string}} what
 * @param {{now: number, objName: string, personHolds: boolean}} ctx personHolds = a PERSON's lock is on the object
 * @returns {{ok: true, changed: boolean, progressDue: boolean} | {ok: false, error: string}}
 */
export function markBusy(t, uuid, what, ctx) {
	const by = cleanLine(what.by, 64) || 'The assistant';
	if (typeof uuid !== 'string' || !uuid || uuid === 'scene' || uuid.includes(':')) return { ok: false, error: 'only objects can be marked busy (not the scene, layers or notes)' };
	const other = workingMarker(t, uuid);
	if (other && (other.peer !== '' || other.m.by !== by)) return { ok: false, error: BUSY_WORDS.refusedAgent(ctx.objName, other.m.by) };
	if (ctx.personHolds) return { ok: false, error: BUSY_WORDS.refusedPerson(ctx.objName) };
	const had = t.mine.get(uuid);
	const own = had && !had.failed && had.by === by ? had : null;
	if (!own && markersOf(t, by).length >= PER_AGENT) return { ok: false, error: 'at most ' + PER_AGENT + ' busy markers per agent: clear some first (busy: false)' };
	const label = what.label === undefined ? own?.label ?? '' : cleanLine(what.label);
	const status = what.status === undefined ? own?.status ?? '' : cleanLine(what.status);
	let progress = own?.progress ?? null;
	let progressDue = false;
	if (what.progress !== undefined) {
		const p = cleanProgress(what.progress);
		// at most one progress update a second per marker: a faster one is kept for the next send, not sent now
		progressDue = !own || ctx.now - own.progressAt >= PROGRESS_GAP_MS;
		progress = p;
	}
	const m = /** @type {Marker} */ ({
		uuid,
		by,
		label,
		progress,
		status,
		failed: '',
		at: own?.at ?? ctx.now,
		touched: ctx.now,
		progressAt: progressDue ? ctx.now : own?.progressAt ?? ctx.now,
		...(what.taskId ?? own?.taskId ? { taskId: what.taskId ?? own?.taskId } : {})
	});
	const changed = !own || own.label !== label || own.status !== status || (progressDue && own.progress !== progress);
	t.mine.set(uuid, m);
	return { ok: true, changed: changed || !own, progressDue };
}

/** the words for an app reason, or the agent's cleaned reason @param {string} reason */
export function reasonText(reason) {
	const fixed = /** @type {Record<string, string>} */ (BUSY_WORDS.reasons)[reason];
	return fixed ?? (cleanLine(reason, LINE_MAX - 8) || BUSY_WORDS.reasons.cancelled);
}

/**
 * End our markers. done = they go; a reason = they turn into a FAILED marker ("failed: <reason>"), which blocks nobody.
 * @param {BusyTable} t @param {(m: Marker) => boolean} which @param {{reason?: string, now: number}} how
 * @returns {string[]} the uuids that changed
 */
export function endMarkers(t, which, how) {
	/** @type {string[]} */
	const out = [];
	for (const [u, m] of t.mine) {
		if (!which(m)) continue;
		if (!how.reason) t.mine.delete(u);
		else if (m.failed) continue;
		else t.mine.set(u, { ...m, failed: reasonText(how.reason), touched: how.now });
		out.push(u);
	}
	return out;
}

/**
 * The clock: working markers idle IDLE_MS or older than MAX_MS fail as timed out; failed ones shown FAILED_SHOW_MS go.
 * @param {BusyTable} t @param {number} now @returns {string[]} the uuids that changed
 */
export function sweepMarkers(t, now) {
	const timedOut = endMarkers(t, (m) => !m.failed && (now - m.touched >= IDLE_MS || now - m.at >= MAX_MS), { reason: REASON.timeout, now });
	const gone = [...t.mine].filter(([, m]) => m.failed && now - m.touched >= FAILED_SHOW_MS).map(([u]) => u);
	for (const u of gone) t.mine.delete(u);
	return [...timedOut, ...gone];
}

/** our set as the wire carries it: [uuid, by, label, progress (-1 = none), status, failed, taskId ('' = none)].
 * The task id lets the DELEGATOR's tab offer Retry (only that tab holds the task's text); it grants nothing.
 * @param {BusyTable} t */
export function wireRows(t) {
	return [...t.mine.values()].slice(0, ROWS_PER_PEER).map((m) => [m.uuid, m.by, m.label, m.progress ?? -1, m.status, m.failed, m.taskId ?? '']);
}

/** a peer's `busy` rows, checked: wrong shapes are dropped, text cleaned again, at most ROWS_PER_PEER @param {unknown} rows */
export function acceptRows(rows) {
	if (!Array.isArray(rows)) return null;
	/** @type {Map<string, Marker>} */
	const out = new Map();
	for (const r of rows.slice(0, ROWS_PER_PEER)) {
		if (!Array.isArray(r) || r.length !== 7) continue;
		const [u, by, label, p, status, failed, task] = r;
		if (typeof task !== 'string' || task.length > 64) continue;
		if (typeof u !== 'string' || !u || u.length > 64 || u.includes(':') || u === 'scene') continue;
		if (typeof by !== 'string' || typeof label !== 'string' || typeof status !== 'string' || typeof failed !== 'string' || typeof p !== 'number') continue;
		out.set(u, { uuid: u, by: cleanLine(by, 64) || 'An agent', label: cleanLine(label), progress: p < 0 ? null : cleanProgress(p), status: cleanLine(status), failed: cleanLine(failed), at: 0, touched: 0, progressAt: 0, ...(task ? { taskId: task } : {}) });
	}
	return out;
}

/**
 * A peer's whole set arrived on ITS connection (`from`): it replaces what we had from that peer, nothing else.
 * @param {BusyTable} t @param {string} from @param {unknown} rows @returns {boolean} accepted
 */
export function applyPeerRows(t, from, rows, now = 0) {
	if (!from) return false;
	const set = acceptRows(rows);
	if (!set) return false;
	const pre = from + '\n';
	// what we remember of this peer's rows: one that left the set starts its PEER_FORGET_MS wait; one gone that long is forgotten
	let known = 0;
	for (const [k, s] of t.seen) {
		const own = k.startsWith(pre);
		if (own && s.here && !set.has(k.slice(pre.length))) ((s.here = false), (s.last = now));
		if (!s.here && now - s.last >= PEER_FORGET_MS) t.seen.delete(k);
		else if (own) known++;
	}
	for (const [k, h] of t.hushed) {
		if (!k.startsWith(pre)) continue;
		const r = set.get(k.slice(pre.length));
		const s = t.seen.get(k);
		if (h.until && now >= h.until) {
			// the cap's hush is over: what the peer sends now counts as first seen now
			t.hushed.delete(k);
			if (s) s.at = now;
		} else if (h.sticky ? !s : !r || !r.failed) t.hushed.delete(k);
	}
	for (const [u, m] of set) {
		const k = pre + u;
		let s = t.seen.get(k);
		if (!s) {
			// a peer that rotates through objects does not push its remembered rows out: its new ones wait
			if (known >= SEEN_PER_PEER) {
				set.delete(u);
				continue;
			}
			t.seen.set(k, (s = { at: now, last: now, here: true }));
			known++;
		}
		s.here = true;
		s.last = now;
		if (t.hushed.has(k)) {
			set.delete(u);
			continue;
		}
		// the receiver's own clock: first seen here, kept across the peer's resends and a drop + re-send (its `at` is never trusted)
		m.at = s.at;
		m.touched = now;
	}
	if (set.size) t.remote.set(from, set);
	else t.remote.delete(from);
	return true;
}

/**
 * Hide one peer marker here (a person's Cancel / Keep block-out, the MAX_MS cap). A sticky one stays hidden across a
 * drop and re-send (see `hushed`); `sticky` unset = by the row as it is now (working = sticky).
 * @param {BusyTable} t @param {string} peer @param {string} uuid @param {boolean} [sticky] @param {number} [until] the cap's end
 */
export function hushPeerMarker(t, peer, uuid, sticky, until = 0) {
	const set = t.remote.get(peer);
	const k = peer + '\n' + uuid;
	const had = t.hushed.get(k);
	// a person's hush is never weakened by a later one: it stays sticky and keeps no end
	t.hushed.set(k, { sticky: (sticky ?? !set?.get(uuid)?.failed) || !!had?.sticky, until: had && !had.until ? 0 : until });
	set?.delete(uuid);
	if (set && !set.size) t.remote.delete(peer);
}

/** a peer's WORKING marker seen here for MAX_MS stops blocking for PEER_FORGET_MS, whatever the peer keeps sending; then
 * it may start a new MAX_MS (the same share of the time a peer gets by dropping the row for that long) @param {BusyTable} t @param {number} now @returns {string[]} */
export function capPeerMarkers(t, now) {
	/** @type {string[]} */
	const out = [];
	for (const [peer, set] of [...t.remote])
		for (const [u, m] of [...set]) if (!m.failed && m.at && now - m.at >= MAX_MS) (hushPeerMarker(t, peer, u, true, now + PEER_FORGET_MS), out.push(u));
	return out;
}

/** that peer left: its markers go with it (each peer shows its own "left" only for the delegator's task). What we
 * remember of its rows waits PEER_FORGET_MS from `now` (a peer back under the same id is the same peer)
 * @param {BusyTable} t @param {string} peer @param {number} [now] */
export function forgetPeer(t, peer, now = 0) {
	const had = t.remote.get(peer);
	t.remote.delete(peer);
	for (const [k, s] of t.seen) if (k.startsWith(peer + '\n') && s.here) ((s.here = false), (s.last = now));
	return had ? [...had.keys()] : [];
}

/** the world label's lines: title, caption (status or failed), progress (null = none) @param {Marker} m @param {string} objName */
export function labelLines(m, objName) {
	const title = BUSY_WORDS.building(m.by, objName) + (m.label ? ' · ' + m.label : '');
	const caption = m.failed ? BUSY_WORDS.failed(m.failed) : m.status;
	return { title: cleanLine(title, LINE_MAX * 2), caption: cleanLine(caption), progress: m.failed ? null : m.progress };
}

/**
 * The screen-reader text for a marker, and whether it may be said now: a new marker, a failure, or progress moving
 * to another 10 % step, at most once per SR_GAP_MS per marker (a failure is said at once).
 * @param {Marker} m @param {string} objName @param {{text: string, at: number, step: number} | undefined} last @param {number} now
 */
export function srAnnouncement(m, objName, last, now) {
	const step = m.progress === null ? -1 : Math.floor(m.progress * 10);
	const text = m.failed ? BUSY_WORDS.srFailed(objName, m.by, m.failed) : BUSY_WORDS.sr(objName, m.by, step < 0 ? null : step * 10);
	if (last && last.text === text) return null;
	if (last && !m.failed && now - last.at < SR_GAP_MS) return null;
	return { text: cleanLine(text, LINE_MAX * 2), at: now, step };
}
