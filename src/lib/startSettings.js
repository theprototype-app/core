// roadmap 112 'Starts by rule' — the SMALL half of the start rule: what a start mark and the scene's start settings
// are. A leaf (imports nothing) so the boot modules (scenePhysics, playSettings, playStart) can read it; the rule
// itself is startRule.js, in the lazy spawn chunk.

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

/** has a walker with its feet at `feetY` fallen out of the world? (`fall` null = the scene switched it off)
 * @param {number} feetY @param {number | null} fall */
export const fellOut = (feetY, fall) => fall != null && Number.isFinite(feetY) && feetY < fall;

/**
 * What `play.starts` is saved as after a change: null while it is the default (ring, 2 teams, -50 m), so a scene
 * that only looked at the rows saves no `starts` key. The Configure Scene > Play rows and place_spawn write it.
 * @param {any} v @returns {{rule: StartRule, teams: number, fall: number | null} | null}
 */
export function startsValue(v) {
	const s = normalizeStarts(v);
	return s.rule === 'ring' && s.teams === 2 && s.fall === FALL_DEPTH ? null : s;
}

// THE SESSION'S START SEED (the random rule): every page starts with one of its own; a joiner takes the host's,
// which rides the scene settings message as `play.starts.seed` (scenePhysics: never kept in the scene state, never
// saved). So every page in a session agrees where a player's first random start is.
const SEED_WORD = /^[0-9a-z]{1,16}$/;
let startSeed_ = Math.random().toString(36).slice(2, 10) || 'seed';
/** this session's start seed */
export const startSeed = () => startSeed_;
/** take the host's seed (a well-formed word only) @param {any} v @returns {boolean} taken */
export function adoptStartSeed(v) {
	if (typeof v !== 'string' || !SEED_WORD.test(v)) return false;
	startSeed_ = v;
	return true;
}
