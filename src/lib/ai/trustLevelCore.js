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
/** the storage key of the permanent levels (1 hour and Until reload are page memory; never exported, never imported: settingsFile NEVER_EXPORT) */
export const TRUST_LEVELS_KEY = 'ai:trust-levels';
/** the badge switch (Settings > AI "Show a badge while Bypass is on"): 'off' hides it; absent = shown */
export const TRUST_BADGE_KEY = 'ai:trust-badge';

/** questions that still ask under Allow everything: removing or replacing work (clear, delete many and their plan,
 * undo and restore, opening a scene over unsaved work, files to Deleted) */
export const DESTRUCTIVE_TOOLS = /** @type {readonly string[]} */ (['files', 'history', 'scene']);
/** the Assistant's level (Settings ▸ AI ▸ AI inside the app): ONE entry, its own key (an outside app's name can never
 * reach it); never exported, never imported. {level, until, off} */
export const TRUST_ASSISTANT_KEY = 'ai:trust-assistant';

/** owner change 19 Dec (Settings ▸ AI ▸ Permissions): ONE level for every AI by default, the Assistant included:
 * {level, until, off, perApp}. `perApp: true` ("Set per connected app") = each AI reads its own entry instead
 * (TRUST_LEVELS_KEY per outside app, TRUST_ASSISTANT_KEY for the Assistant). Never exported, never imported. */
export const TRUST_GLOBAL_KEY = 'ai:trust-all';

/** the global entry, cleaned (cleanEntry) + its per-app switch (only an exact true turns it on)
 * @param {string | null | undefined} raw @param {number} now @returns {{level?: 'all' | 'bypass', until?: number, off?: string[], perApp: boolean}} */
export function readGlobalEntry(raw, now) {
	let v = null;
	try {
		v = JSON.parse(raw ?? 'null');
	} catch {}
	const perApp = !!v && typeof v === 'object' && !Array.isArray(v) && v.perApp === true;
	return { ...(cleanEntry(v, now) ?? {}), perApp };
}

/** owner 19 Dec, the folded Safety section: asks that stay on above a level, each ON by default (unknown = ON).
 *   removing  the destructive questions above; Allow everything only (Bypass skips them by its own meaning)
 *   credits   an outside AI hands a task to the person's in-app Assistant (their provider key); every level
 *   pictures  an AI sees this person's own reference pictures (they leave the device); every level. Other people's
 *             pictures are asked on their own screen and no level here reads that question
 * The Assistant has no credits row (it IS the Assistant). The master "Bypass everything" = every row off. */
export const SAFETY_ROWS = /** @type {const} */ (['removing', 'credits', 'pictures']);
export const ASSISTANT_SAFETY_ROWS = /** @type {const} */ (['removing', 'pictures']);
/** the questions each row (other than removing) keeps */
export const CREDITS_TOOLS = /** @type {readonly string[]} */ (['show.assistant']);
export const PICTURE_TOOLS = /** @type {readonly string[]} */ (['screenshot']);
/** today's every-level pair, now the credits + pictures rows' defaults (kept for the toast and the tests) */
export const ALWAYS_ASK_TOOLS = /** @type {readonly string[]} */ ([...PICTURE_TOOLS, ...CREDITS_TOOLS]);

/** plan 99 K7: an AI's tool needs an OFFICIAL module (listed in this build, its bytes checked before it runs). A level
 * may answer it: it adds no trust beyond the app's own code, so it has no Safety row (decide says 'go'). */
export const MODULE_LOAD_TOOL = 'module.load';
/** the same for a module the person switched off on this device: asked every time */
export const MODULE_ON_TOOL = 'module.on';
/** questions NO level answers, Bypass included, and no Safety row can switch off (not rows: the person cannot turn
 * them into "never ask") */
export const EVERY_LEVEL_TOOLS = /** @type {readonly string[]} */ ([MODULE_ON_TOOL, 'build_with_code']);

/** @typedef {{removing: boolean, credits: boolean, pictures: boolean}} Safety true = that row asks */
/** every row on (the default, and what anything unreadable reads as) @returns {Safety} */
export const SAFETY_ON = () => ({ removing: true, credits: true, pictures: true });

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
		ask: 'Asks before each new kind of action.',
		all: 'Only asks before removing or replacing work.',
		bypass: 'Never asks.'
	},
	/** Bypass only (Allow everything lasts until the tab closes); 1 hour is the default */
	durations: { hour: '1 hour', session: 'Until reload', always: 'Permanent' },
	destructive: ['Clear the scene', 'Delete many things', 'Undo or restore a turn or version', 'Open a scene over unsaved work', 'Move files to Deleted'],
	safety: {
		title: 'Safety',
		summary: 'Asks that stay on above your level. Turn them off to bypass everything.',
		master: 'Bypass everything',
		masterSub: 'On: every row below is off, nothing is ever asked. Off: every row is back on.',
		rows: {
			removing: 'Ask before removing or replacing work',
			credits: 'Ask before spending my AI credits',
			pictures: 'Ask before an AI sees my reference pictures'
		},
		rowSub: {
			removing: 'Clear the scene, delete many things, undo or restore a turn or version, open a scene over unsaved work, move files to Deleted. Applies to Allow everything; Bypass skips it by its own meaning.',
			credits: 'An outside AI hands a task to your in-app Assistant, which runs on your provider key. Applies to Allow everything and Bypass.',
			pictures: 'They leave this device.'
		},
		/** the line under a question a Safety row keeps above the level */
		stillAsked: 'Still asked: Settings ▸ AI ▸ Safety.'
	},
	permissions: {
		title: 'What AI apps may do without asking',
		sub: 'How much every AI may do without asking: your Assistant and every connected AI app.',
		everyAi: 'Every AI',
		perApp: 'Set per connected app',
		perAppSub: 'Off: the level above applies to every AI, your Assistant included. On: each AI gets its own level and Safety.',
		assistantRow: 'Your Assistant'
	},
	assistant: { name: 'Assistant' },
	/** owner mock v7 + v10: the short toast after an answer to an AI question (what was chosen, for whom, how long), with a
	 * link (not after No). Allow once has none. {who} = the app's name, {action} = what was asked, {scope} = whom it covers */
	answered: {
		session: 'Allowed until you close this tab.',
		always: '{who} may always {action}.',
		everything: 'Allowed everything for {scope} until you close this tab. It still asks before removing or replacing work.',
		scopeEvery: 'every AI',
		scopeConnection: 'this connection',
		no: 'Not allowed: {action}. {who} was told no.',
		whoAssistant: 'Your Assistant',
		whoUnknown: 'The AI app',
		actionUnknown: 'this',
		link: 'Change in Settings'
	},
	/** owner mock v10: when a Bypass ends by itself (a reload ends "Until reload" with no toast) */
	ended: { hour: 'Bypass ended: the hour is up. AI apps ask again.' },
	/** owner mock v10: the line under a removing-work question while Allow everything is on ({what} = what is asked) */
	removingAsk: "{what}. Allow everything doesn't cover removing work.",
	badge: 'Bypass on',
	badgeTip: 'An AI may act without asking. Press to change it in Settings ▸ AI.',
	badgeSwitch: 'Show a badge while Bypass is on'
};

/** @param {unknown} v @returns {v is 'ask' | 'all' | 'bypass'} */
export const isLevel = (v) => typeof v === 'string' && /** @type {readonly string[]} */ (TRUST_LEVELS).includes(v);
/** @param {unknown} v @returns {v is 'session' | 'hour' | 'always'} */
export const isDuration = (v) => typeof v === 'string' && /** @type {readonly string[]} */ (TRUST_DURATIONS).includes(v);

/**
 * Does `level` answer this question by itself? @param {unknown} level
 * @param {{tool: string, destructive?: boolean}} q `destructive`: the caller marks a removal the tool name does not show
 * @param {unknown} [safety] the asker's Safety rows (absent or unreadable = every row on)
 * @returns {'go' | 'ask'}
 */
export function decide(level, q, safety) {
	if (!isLevel(level) || level === 'ask' || !q || typeof q.tool !== 'string') return 'ask';
	if (EVERY_LEVEL_TOOLS.includes(q.tool)) return 'ask';
	const row = safetyRowOf(q);
	if (!row) return 'go';
	// Bypass skips "removing" by its own meaning; credits and pictures keep asking at both levels while their row is on
	if (row === 'removing' && level === 'bypass') return 'go';
	return rowOn(safety, row) ? 'ask' : 'go';
}

/** which Safety row keeps this question (null = none) @param {{tool: string, destructive?: boolean}} q
 * @returns {'removing' | 'credits' | 'pictures' | null} */
export function safetyRowOf(q) {
	if (!q || typeof q.tool !== 'string') return null;
	if (CREDITS_TOOLS.includes(q.tool)) return 'credits';
	if (PICTURE_TOOLS.includes(q.tool)) return 'pictures';
	return q.destructive === true || DESTRUCTIVE_TOOLS.includes(q.tool) ? 'removing' : null;
}

/** is `row` on (asks)? Fails closed: only an explicit false turns a row off @param {unknown} safety @param {string} row */
export const rowOn = (safety, row) => !(safety && typeof safety === 'object' && /** @type {any} */ (safety)[row] === false);

/** the stored `off` list read as rows; anything but an array of known rows reads as every row on
 * @param {unknown} off @param {readonly string[]} [rows] @returns {Safety} */
export function readSafety(off, rows = SAFETY_ROWS) {
	const out = SAFETY_ON();
	if (!Array.isArray(off)) return out;
	for (const r of rows) if (off.includes(r)) /** @type {any} */ (out)[r] = false;
	return out;
}
/** the rows to store: the known ones that are off @param {Safety} safety @param {readonly string[]} [rows] */
export const offRows = (safety, rows = SAFETY_ROWS) => rows.filter((r) => !rowOn(safety, r));
/** the master switch reads on when every row of the list is off @param {Safety} safety @param {readonly string[]} [rows] */
export const bypassEverything = (safety, rows = SAFETY_ROWS) => rows.every((r) => !rowOn(safety, r));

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
	for (const [app, e] of Object.entries(readEntries(raw, now))) if (e.level) out[app] = { level: e.level, until: /** @type {number} */ (e.until) };
	return out;
}

/** one stored level entry, cleaned: its level part (dropped when unknown, unreadable or past its time) and its Safety
 * rows that are off (dropped when not a known row) @param {unknown} e @param {number} now @param {readonly string[]} rows
 * @returns {{level?: 'all' | 'bypass', until?: number, off?: string[]} | null} null = nothing left */
export function cleanEntry(e, now, rows = SAFETY_ROWS) {
	if (!e || typeof e !== 'object' || Array.isArray(e) || !Number.isFinite(now)) return null;
	const level = /** @type {any} */ (e).level;
	const until = /** @type {any} */ (e).until;
	/** @type {{level?: 'all' | 'bypass', until?: number, off?: string[]}} */
	const out = {};
	// owner mock v7: only a permanent Bypass is ever stored (Allow everything is this session; 1 hour and Until reload are
	// page memory), so anything else in storage is not read
	if (level === 'bypass' && until === 0) {
		out.level = level;
		out.until = until;
	}
	const off = /** @type {any} */ (e).off;
	if (Array.isArray(off)) {
		const known = rows.filter((r) => off.includes(r));
		if (known.length) out.off = known;
	}
	return out.level || out.off ? out : null;
}

/**
 * Every stored entry, cleaned (cleanEntry): the level part and the Safety rows that are off.
 * @param {string | null | undefined} raw @param {number} now
 * @returns {Record<string, {level?: 'all' | 'bypass', until?: number, off?: string[]}>}
 */
export function readEntries(raw, now) {
	/** @type {Record<string, {level?: 'all' | 'bypass', until?: number, off?: string[]}>} */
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
		if (!app) continue;
		const c = cleanEntry(e, now);
		if (c) out[app] = c;
	}
	return out;
}

/** the Assistant's one stored entry (TRUST_ASSISTANT_KEY), cleaned; no credits row @param {string | null | undefined} raw @param {number} now */
export function readAssistantEntry(raw, now) {
	try {
		return cleanEntry(JSON.parse(raw ?? 'null'), now, ASSISTANT_SAFETY_ROWS);
	} catch {
		return null;
	}
}

/** when a level set now for `duration` ends (0 = permanent, -1 = this page only) @param {string} duration @param {number} now */
export function untilFor(duration, now) {
	if (duration === 'always') return 0;
	if (duration === 'hour') return now + TRUST_HOUR_MS;
	return -1;
}

/** seconds left (null = permanent or this session) @param {number} until @param {number} now */
export const secondsLeft = (until, now) => (until > 0 ? Math.max(0, Math.round((until - now) / 1000)) : null);

/** fill a TRUST_WORDS template ({who}, {action}, {scope}, {what}) @param {string} t @param {Record<string, string>} v */
export const fillWords = (t, v) => String(t).replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m));
