// AI TRUST LEVEL, THE PURE PART: what a level per connected AI app answers by itself, and how a stored level is read.
// Imports nothing, so the unit layer drives every row. The stateful half (storage, the toast's buttons, Settings) is
// trustLevel.js. Fails closed: anything unknown, unreadable or past its time reads as "ask".
//
// Levels: ask (today: every question is put), all ("Allow everything": every question in the person's own tab except
// the destructive ones), bypass (every question in the person's own tab, destructive too). A level only answers a
// question that would otherwise be put on this screen: the never tier is refused before any question and stays refused;
// questions to the host or another person, invited agents and prepare-only cards are not this level's.

export const TRUST_LEVELS = /** @type {const} */ (['ask', 'all', 'bypass']);
export const TRUST_DURATIONS = /** @type {const} */ (['session', 'hour', 'always']);
export const TRUST_HOUR_MS = 60 * 60 * 1000;
/** the storage key of the 1 hour and permanent levels (never exported, never imported: settingsFile NEVER_EXPORT) */
export const TRUST_LEVELS_KEY = 'ai:trust-levels';
/** the badge switch (Settings > AI "Show a badge while Bypass is on"): 'off' hides it; absent = shown */
export const TRUST_BADGE_KEY = 'ai:trust-badge';

/** questions that still ask under Allow everything: removing or replacing work (clear, delete many and their plan,
 * undo and restore, opening a scene over unsaved work, files to Deleted) */
export const DESTRUCTIVE_TOOLS = /** @type {readonly string[]} */ (['files', 'history', 'scene']);
/** questions that ask at every level: other people's pictures, the person's own AI provider (cost) */
export const ALWAYS_ASK_TOOLS = /** @type {readonly string[]} */ (['screenshot', 'show.assistant']);

/** the answers a level may give for the person, narrowest first; a question with none of them is put as today */
export const ONCE_VALUES = /** @type {readonly string[]} */ (['once', 'one', 'session', 'yes', 'ok', 'apply', 'tour', 'send', 'restore', 'delete', 'save']);

/** the words the person reads (owner wording review: one table) */
export const TRUST_WORDS = {
	once: 'Allow once',
	always: 'Always for this action',
	everything: 'Allow everything',
	no: 'No',
	levels: { ask: 'Ask', all: 'Allow everything', bypass: 'Bypass' },
	levelSub: {
		ask: 'Asks before each new kind of action, as before.',
		all: 'Asks nothing, except before it removes or replaces work.',
		bypass: 'Asks nothing, removing or replacing work too.'
	},
	durations: { session: 'This session', hour: '1 hour', always: 'Permanent' },
	destructive: ['Clear the scene', 'Delete many things', 'Undo or restore a turn or version', 'Open a scene over unsaved work', 'Move files to Deleted'],
	alwaysAsk: ['Pictures of other people’s references', 'Hand a task to your own Assistant'],
	/** @param {string} app */
	badge: (app) => app + ': bypass',
	badgeTip: 'Asks nothing, removing or replacing work too. Press to change it in Settings ▸ AI.',
	/** @param {string} app */
	suggest: (app) =>
		app + ' can now act without asking, except before it removes or replaces work, until this tab closes. You can also set Bypass in Settings ▸ AI: it asks nothing, removing or replacing work too, for 1 hour or permanently.',
	badgeSwitch: 'Show a badge while Bypass is on'
};

/** @param {unknown} v @returns {v is 'ask' | 'all' | 'bypass'} */
export const isLevel = (v) => typeof v === 'string' && /** @type {readonly string[]} */ (TRUST_LEVELS).includes(v);
/** @param {unknown} v @returns {v is 'session' | 'hour' | 'always'} */
export const isDuration = (v) => typeof v === 'string' && /** @type {readonly string[]} */ (TRUST_DURATIONS).includes(v);

/**
 * Does `level` answer this question by itself? @param {unknown} level
 * @param {{tool: string, destructive?: boolean}} q `destructive`: the caller marks a removal the tool name does not show
 * @returns {'go' | 'ask'}
 */
export function decide(level, q) {
	if (!isLevel(level) || level === 'ask' || !q || typeof q.tool !== 'string') return 'ask';
	if (ALWAYS_ASK_TOOLS.includes(q.tool)) return 'ask';
	if (level === 'bypass') return 'go';
	return q.destructive === true || DESTRUCTIVE_TOOLS.includes(q.tool) ? 'ask' : 'go';
}

/** the answer a level gives for the person: the narrowest allowing choice, never Always, never a cancel; none = ask
 * @param {{value: string, cancel?: boolean}[] | undefined} choices @returns {string | null} */
export function onceValue(choices) {
	if (!Array.isArray(choices)) return null;
	const open = choices.filter((c) => c && !c.cancel && typeof c.value === 'string' && c.value !== 'always');
	for (const v of ONCE_VALUES) if (open.some((c) => c.value === v)) return v;
	return null;
}

/**
 * The stored levels, cleaned: an entry with an unknown level, a bad time or past its time is left out.
 * @param {string | null | undefined} raw @param {number} now
 * @returns {Record<string, {level: 'all' | 'bypass', until: number}>} `until` 0 = permanent
 */
export function readLevels(raw, now) {
	/** @type {Record<string, {level: 'all' | 'bypass', until: number}>} */
	const out = {};
	if (!Number.isFinite(now)) return out;
	let v;
	try {
		v = JSON.parse(raw ?? '{}');
	} catch {
		return out;
	}
	if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
	for (const [app, e] of Object.entries(v)) {
		if (!app || !e || typeof e !== 'object') continue;
		const level = /** @type {any} */ (e).level;
		const until = /** @type {any} */ (e).until;
		if (level !== 'all' && level !== 'bypass') continue;
		if (typeof until !== 'number' || !Number.isFinite(until) || until < 0) continue;
		if (until !== 0 && until <= now) continue;
		out[app] = { level, until };
	}
	return out;
}

/** when a level set now for `duration` ends (0 = permanent, -1 = this page only) @param {string} duration @param {number} now */
export function untilFor(duration, now) {
	if (duration === 'always') return 0;
	if (duration === 'hour') return now + TRUST_HOUR_MS;
	return -1;
}

/** seconds left (null = permanent or this session) @param {number} until @param {number} now */
export const secondsLeft = (until, now) => (until > 0 ? Math.max(0, Math.round((until - now) / 1000)) : null);
