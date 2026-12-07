// roadmap 112 'Starts by rule' — THE ONE START RULE. Pure (no three, no stores): startPick feeds it the facts and
// a probe, the kit piece `starts` and the unit layer feed it numbers. It was spawnSlots.js (fix-late-joiners row 3:
// two people opening a play link at once never spawn inside each other); playSpawn's older copy of the slot rule
// (clearOfAvatars / arrivalSlot) is gone, every start goes through `startFor`.
//
// START POINTS are scene objects marked `userData.spawnPoint`: `true` (every scene before 1.98) or
// `{team?: 1..8, order?: number}`. The scene's own start (`play.spawn`, a level's or a module's runtime start) is
// the PRIMARY.
//
// THE RULES (`play.starts.rule`, or the kit's `starts.setRule`; absent = ring, which is every older scene):
//   ring    the primary, then the start points by uuid, then a ring around the first: 1.4, 2.4, 3.6 and 4.8 m,
//           8 + 8 + 8 + 12 bearings (the first straight behind the facing, then alternately either side). 40 spots
//           with one start: room for 16 players and the editors in the roster beside them.
//   slots   the start points in `order` (then uuid): the players, ranked by peer id over the WHOLE roster, take
//           one each; more players than points go round again onto the ring of the point they share.
//   random  one of the start points, by a hash of the player's id and a seed (the caller's: the round, a respawn
//           count), so a page can say where another player went without a message.
//   team    the start points of the player's team (1..teams; a player without one is dealt in by rank, so the
//           teams stay even); inside the team it is `slots`. A team without points uses the unmarked ones.
// A rule that finds no start point of its own falls back to the primary, and with neither there is no start.
//
// THE SLOT (ring, random): who is ARRIVING is the same set on every arriving peer: me, plus every roster peer not
// yet in play (a peer opening the same link, or pressing Play this same second, has told nobody it is playing). A
// host sitting in the editor counts too, so a lone joiner beside an editing host may take the first ring spot
// instead of the start itself: the price of never needing a message to agree. Ranked by peer id in that set, each
// arriving player takes its own residue class of the candidates (rank r of n: r, r + n, r + 2n ...), so two
// classes never share a spot even before either has seen the other's avatar. A lone player is {0, 1}: the start
// itself. A player joining a game already under way ranks alone too, finds the start taken by a visible avatar
// and walks on to the first free spot.
//
// THE PROBE: a spot is used only when `probe(spot)` says so (startPick: a sight line from the first start at chest
// height, then one ray down for the floor). The probe may move the spot's height onto the floor it found.

/** @typedef {{position: number[], yaw: number}} Start */
/** @typedef {'ring' | 'slots' | 'random' | 'team'} StartRule */
/** @type {StartRule[]} */
export const START_RULES = ['ring', 'slots', 'random', 'team'];
/** the most teams a scene can have */
export const MAX_TEAMS = 8;
/** how far below the world a walker falls before it is put back on its start (m; the VR walker's rule since 30b) */
export const FALL_DEPTH = -50;

/** @param {any} v @returns {v is StartRule} */
export const isStartRule = (v) => START_RULES.includes(v);

/**
 * An object's start mark: `true` (before 1.98) or `{team?, order?}`. Null = not a start point.
 * @param {any} v @returns {{team: number, order: number | null} | null} team 0 = any team
 */
export function normalizeStartMark(v) {
	if (v === true) return { team: 0, order: null };
	if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
	const team = Math.floor(Number(v.team));
	const order = v.order == null || v.order === '' ? NaN : Number(v.order);
	return { team: team >= 1 && team <= MAX_TEAMS ? team : 0, order: Number.isFinite(order) ? order : null };
}

/** what a mark is saved as: `true` while it says nothing more (so an older build reads it) @param {any} v */
export function startMarkValue(v) {
	const m = normalizeStartMark(v);
	if (!m) return undefined;
	if (!m.team && m.order == null) return true;
	return { ...(m.team ? { team: m.team } : {}), ...(m.order != null ? { order: m.order } : {}) };
}

/**
 * The scene's start settings (`play.starts`). Absent = `{rule: 'ring', teams: 2, fall: FALL_DEPTH}`: every older scene.
 * `fall: null` switches the fall respawn off.
 * @param {any} v @returns {{rule: StartRule, teams: number, fall: number | null}}
 */
export function normalizeStarts(v) {
	const teams = Math.floor(Number(v?.teams));
	const fall = v?.fall === null || v?.fall === false ? null : Number(v?.fall);
	return {
		rule: isStartRule(v?.rule) ? v.rule : 'ring',
		teams: teams >= 2 && teams <= MAX_TEAMS ? teams : 2,
		fall: fall === null ? null : Number.isFinite(fall) && fall < 0 ? Math.max(-10000, fall) : FALL_DEPTH
	};
}

/** ring radii (m) and how many bearings each carries */
export const SPAWN_RINGS = [
	[1.4, 8],
	[2.4, 8],
	[3.6, 8],
	[4.8, 12]
];

/** how far an arriving player keeps from another player's avatar root (m) */
export const SPAWN_CLEARANCE = 1.0;

/**
 * The ring spots around a start (see the header), its facing kept. @param {Start} first
 * @returns {{position: number[], yaw: number, ring: boolean}[]}
 */
export function ringAround(first) {
	/** @type {{position: number[], yaw: number, ring: boolean}[]} */
	const out = [];
	const [x, y, z] = first.position;
	const yaw = Number.isFinite(first.yaw) ? first.yaw : 0;
	for (const [radius, count] of SPAWN_RINGS) {
		const step = (Math.PI * 2) / count;
		for (let i = 0; i < count; i++) {
			// i = 0 is behind the facing (+Z rotated by yaw), then alternately either side of it
			const turn = (i % 2 ? 1 : -1) * Math.ceil(i / 2) * step;
			const a = yaw + turn;
			out.push({ position: [x + Math.sin(a) * radius, y, z + Math.cos(a) * radius], yaw, ring: true });
		}
	}
	return out;
}

/**
 * Every candidate of the RING rule, in order. Spawns are `{position: [x, y, z], yaw}` with y the FEET.
 * @param {{position: number[], yaw: number} | null} primary the spawn in force
 * @param {{position: number[], yaw: number, id?: string}[]} [points] objects marked as spawn points
 * @returns {{position: number[], yaw: number, ring: boolean}[]}
 */
export function spawnCandidates(primary, points = []) {
	const marked = points
		.filter((p) => p && Array.isArray(p.position) && p.position.length === 3 && p.position.every(Number.isFinite))
		.slice()
		.sort((a, b) => String(a.id ?? '').localeCompare(String(b.id ?? '')));
	const first = primary ?? marked[0] ?? null;
	if (!first) return [];
	/** @type {{position: number[], yaw: number, ring: boolean}[]} */
	const out = [];
	const seen = new Set();
	for (const p of [primary, ...marked]) {
		if (!p) continue;
		const key = p.position.map((v) => v.toFixed(3)).join(',');
		if (seen.has(key)) continue;
		seen.add(key);
		out.push({ position: [p.position[0], p.position[1], p.position[2]], yaw: Number.isFinite(p.yaw) ? p.yaw : 0, ring: false });
	}
	out.push(...ringAround(first));
	return out;
}

/**
 * This player's place among the players arriving now (see the header).
 * @param {string} me @param {string[]} roster every peer id in the session (may include me)
 * @param {(id: string) => boolean} arriving could that peer be arriving too? (playSpawn: anyone not in play)
 * @returns {{rank: number, of: number}}
 */
export function arrivingSlot(me, roster, arriving) {
	if (typeof me !== 'string' || !me) return { rank: 0, of: 1 };
	const set = [...new Set([me, ...(roster ?? []).filter((id) => typeof id === 'string' && id && id !== me && arriving(id))])].sort();
	return { rank: Math.max(0, set.indexOf(me)), of: set.length };
}

/**
 * Pick the spot: this slot's own residue class first, then any spot, each one clear of every avatar and passed by
 * the probe; else the first candidate (never nothing — a spawn has to land somewhere).
 * @param {{position: number[], yaw: number}[]} candidates
 * @param {{rank: number, of: number}} slot
 * @param {number[][]} avatars other players' avatar roots [x, y, z] (feet or head: only x/z and a loose y count)
 * @param {(spot: {position: number[], yaw: number}) => ({position: number[], yaw: number} | null)} [probe]
 * @param {number} [clearance]
 * @returns {{spot: {position: number[], yaw: number} | null, index: number}}
 */
export function pickSpawn(candidates, slot, avatars = [], probe = (s) => s, clearance = SPAWN_CLEARANCE) {
	if (!candidates.length) return { spot: null, index: -1 };
	// horizontal distance: an avatar root may be its head (1.7 m up) or its feet, and either stands on this spot
	const clear = (/** @type {number[]} */ p) => avatars.every((a) => Math.hypot(a[0] - p[0], a[2] - p[2]) >= clearance);
	const of = Math.max(1, Math.floor(slot?.of ?? 1));
	const rank = Math.min(of - 1, Math.max(0, Math.floor(slot?.rank ?? 0)));
	const tried = new Set();
	/** @param {number} k */
	const attempt = (k) => {
		if (tried.has(k)) return null;
		tried.add(k);
		const c = candidates[k];
		if (!clear(c.position)) return null;
		const probed = probe(c);
		return probed && clear(probed.position) ? probed : null;
	};
	for (let k = rank; k < candidates.length; k += of) {
		const s = attempt(k);
		if (s) return { spot: s, index: k };
	}
	for (let k = 0; k < candidates.length; k++) {
		const s = attempt(k);
		if (s) return { spot: s, index: k };
	}
	return { spot: candidates[0], index: 0 };
}

/** the start points in play order: `order` first (lowest first), then uuid @template {{id?: string, order?: number | null}} T @param {T[]} points @returns {T[]} */
export function orderPoints(points) {
	return points.slice().sort((a, b) => {
		const ao = a.order ?? null;
		const bo = b.order ?? null;
		if (ao !== bo) return ao == null ? 1 : bo == null ? -1 : ao - bo;
		return String(a.id ?? '').localeCompare(String(b.id ?? ''));
	});
}

/** this player's place in the WHOLE roster, by peer id (stable while nobody joins or leaves)
 * @param {string} me @param {string[]} roster @returns {{rank: number, of: number}} */
export function rosterSlot(me, roster) {
	return arrivingSlot(me, roster, () => true);
}

/** the team a player without one is dealt: by rank in the roster, so the teams stay even
 * @param {string} me @param {string[]} roster @param {number} teams @returns {number} 1..teams */
export function autoTeam(me, roster, teams) {
	return (rosterSlot(me, roster).rank % Math.max(1, Math.floor(teams) || 1)) + 1;
}

/** a small stable hash (FNV-1a) @param {string} text @returns {number} */
export function startHash(text) {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return h >>> 0;
}

/**
 * WHERE A PLAYER STARTS, by the rule (see the header). The one entry: desktop Play, VR, a respawn and the kit all
 * come through here.
 * @param {{
 *   rule?: StartRule, primary: Start | null,
 *   points?: {position: number[], yaw: number, id?: string, team?: number, order?: number | null}[],
 *   me?: string | null, roster?: string[], arriving?: (id: string) => boolean,
 *   team?: number, teams?: number, teamOf?: (id: string) => number, seed?: string | number,
 *   avatars?: number[][], probe?: (origin: Start) => (spot: any) => any, clearance?: number
 * }} facts `roster` = the OTHER players (me may be in it); `team` / `teamOf` 0 = not on a team yet;
 *   `probe` is built per first start (the ring's centre)
 * @returns {{spot: Start | null, index: number, rule: StartRule, team: number, slot: {rank: number, of: number}, candidates: number}}
 */
export function startFor(facts) {
	const rule = isStartRule(facts.rule) ? facts.rule : 'ring';
	const me = typeof facts.me === 'string' && facts.me ? facts.me : '';
	const roster = (facts.roster ?? []).filter((id) => typeof id === 'string' && id && id !== me);
	const arriving = facts.arriving ?? (() => true);
	const valid = (facts.points ?? []).filter((p) => p && Array.isArray(p.position) && p.position.length === 3 && p.position.every(Number.isFinite));
	const primary = facts.primary ?? null;
	let team = 0;
	/** @type {{position: number[], yaw: number, ring?: boolean}[]} */
	let candidates;
	/** @type {{rank: number, of: number}} */
	let slot;
	if (rule === 'ring') {
		candidates = spawnCandidates(primary, valid);
		slot = me ? arrivingSlot(me, roster, arriving) : { rank: 0, of: 1 };
	} else {
		let points = orderPoints(valid);
		let mates = roster;
		if (rule === 'team') {
			const teams = Math.min(MAX_TEAMS, Math.max(1, Math.floor(facts.teams ?? 2) || 2));
			const all = me ? [me, ...roster] : roster;
			/** @param {string} id @param {number} own */
			const teamIs = (id, own) => (own >= 1 && own <= teams ? own : autoTeam(id, all, teams));
			team = teamIs(me, Math.floor(facts.team ?? 0));
			mates = roster.filter((id) => teamIs(id, Math.floor(facts.teamOf?.(id) ?? 0)) === team);
			const own = points.filter((p) => p.team === team);
			const open = points.filter((p) => !p.team);
			points = own.length ? own : open.length ? open : [];
		}
		const starts = points.length ? points : primary ? [primary] : [];
		if (!starts.length) return { spot: null, index: -1, rule, team, slot: { rank: 0, of: 1 }, candidates: 0 };
		let at = 0;
		if (rule === 'random') {
			at = startHash(`${facts.seed ?? ''}|${me}`) % starts.length;
			slot = me ? arrivingSlot(me, roster, arriving) : { rank: 0, of: 1 };
		} else {
			const place = me ? rosterSlot(me, mates) : { rank: 0, of: 1 };
			at = place.rank % starts.length;
			// the players sharing this point (one lap of the points apart) take a ring spot each
			slot = { rank: Math.floor(place.rank / starts.length), of: Math.ceil(place.of / starts.length) };
		}
		const first = starts[at];
		candidates = [{ position: first.position.slice(0, 3), yaw: Number.isFinite(first.yaw) ? first.yaw : 0, ring: false }, ...ringAround(first)];
	}
	if (!candidates.length) return { spot: null, index: -1, rule, team, slot, candidates: 0 };
	const picked = pickSpawn(candidates, slot, facts.avatars ?? [], facts.probe ? facts.probe(candidates[0]) : undefined, facts.clearance);
	return { spot: picked.spot, index: picked.index, rule, team, slot, candidates: candidates.length };
}
