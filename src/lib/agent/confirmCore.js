// Roadmap 85 (rule 7) — ASK BEFORE CHANGING THE WHOLE SCENE'S LOOK, the pure half (imports nothing).
//
// A scene-wide look change (post stack, scene-default shader, and later the environment tools of
// 85-scene) changes what the OWNER made, so an agent asks first. This is a courtesy between people who
// already share a scene, NOT a security boundary: an editor's page can send the same messages by hand,
// and every receiver treats them as it treats any editor's. What it buys is that an agent acting on a
// sentence nobody re-read does not repaint somebody's scene unasked.

/** how long a question stays open (ms) */
export const CONFIRM_TTL_MS = 10 * 60 * 1000;
/** how long one call may wait for the answer (seconds) */
export const CONFIRM_MAX_WAIT_S = 60;
/** open questions one asker may hold on a host */
export const CONFIRM_MAX_PENDING = 3;
/** askRefusal's words past that limit: no card was shown, so it is no answer of a person's */
export const ASK_FULL = 'too many questions are already waiting for an answer';
/** longest one-line summary a prompt shows */
export const CONFIRM_SUMMARY_MAX = 160;

/**
 * Who decides this call. An agent's page and the connector act on someone else's sentence, so they ask;
 * the in-app assistant in a tab that owns the scene is the person using their own panel.
 * @param {{agentPage: boolean, connector: boolean, host: string | null, amAdmin: boolean}} facts
 *   `host`: the peer that approved us (null = this tab hosts, or is alone)
 * @returns {'apply' | 'local' | 'ask'} apply now · a prompt in this tab · ask the host and the admins
 */
export function confirmRoute(facts) {
	if (facts.agentPage) return facts.host ? 'ask' : 'apply'; // an agent page with no host has no owner to ask
	if (facts.host && !facts.amAdmin) return 'ask';
	return facts.connector ? 'local' : 'apply';
}

/**
 * Whom to ask: the host and every admin, never the asker or another agent.
 * `hostOnly` (102b: a plan, a mass delete): the host alone, whatever anyone's role.
 * @param {{host: string | null, me: string, open: string[], roleOf?: (id: string) => any, isAgent?: (id: string) => boolean, hostOnly?: boolean}} facts
 * @returns {string[]}
 */
export function confirmTargets(facts) {
	const out = new Set();
	const open = new Set(facts.open);
	if (facts.host && open.has(facts.host) && facts.host !== facts.me) out.add(facts.host);
	if (facts.hostOnly) return [...out];
	for (const id of facts.open) {
		if (id === facts.me || facts.isAgent?.(id)) continue;
		if (facts.roleOf?.(id) === 'admin') out.add(id);
	}
	return [...out];
}

/**
 * The asked peer's verdict on showing a prompt at all.
 * @param {{role: string | null, pending: number, summary: any}} facts
 * @returns {string | null} the refusal, or null to show it
 */
export function askRefusal(facts) {
	if (facts.role === 'viewer') return 'view-only peers cannot change the look of this scene';
	if (facts.pending >= CONFIRM_MAX_PENDING) return ASK_FULL;
	if (typeof facts.summary !== 'string' || !facts.summary.trim()) return 'no summary to show';
	return null;
}

/** one line, capped, no control characters (it lands in a toast) @param {any} text */
export function cleanSummary(text) {
	const line = String(text ?? '')
		.replace(/[\u0000-\u001f\u007f]+/g, ' ')
		.trim();
	return line.length > CONFIRM_SUMMARY_MAX ? line.slice(0, CONFIRM_SUMMARY_MAX - 1) + '…' : line;
}

// ---------------------------------------------------------------- build_with_code: a question about a program
// Asked on EVERY run, wherever it comes from, and only where the person can read the program itself: no route applies it
// without a question, no grant or trust level answers it.

/** the tool whose question shows a program */
export const PROGRAM_TOOL = 'build_with_code';

/** characters that draw nothing, or turn the text around them */
export const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cs}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2800\u3164\uffa0\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/gu;

/** what the question says; made on the screen that shows it, from the program it shows (a peer's own words are only the
 * model's name) @param {string} code @param {unknown} name */
export function programSummary(code, name) {
	const lines = code.split('\n').length;
	const called = cleanSummary(name).replace(UNSEEN, '').replace(/["'`\u201c\u201d\u2018\u2019<>]/g, '').slice(0, 40).trim();
	return 'run a program it wrote (' + lines + (lines === 1 ? ' line' : ' lines') + ')' + (called ? ' to build "' + called + '"' : '');
}

/** the program as the person reads it: a character that draws nothing, or turns the text around, is written out,
 * and empty space long enough to push code out of sight is counted instead @param {string} code */
export const programText = (code) =>
	code
		.replace(/\r\n?/g, '\n')
		.replace(UNSEEN, (c) => (c === '\n' || c === '\t' ? c : '\\u{' + /** @type {number} */ (c.codePointAt(0)).toString(16) + '}'))
		.replace(/\n(?:[^\S\n]*\n){4,}/g, (s) => '\n\u2026 ' + (s.split('\n').length - 2) + ' empty lines \u2026\n')
		.replace(/[^\S\n]{60,}/g, (s) => ' \u2026 ' + s.length + ' spaces \u2026 ');

// ---------------------------------------------------------------- 107b G1: a session-long Allow for the look kinds
//
// The scene-wide look calls that ask on every call (sky, light, post, bake, preset) may be allowed for the rest of the
// page ("This session") or, for a named app, Always on this device. The kind comes from the TOOL, never from a field a
// caller or a peer sends, and it is never one of the refused surfaces (sign-in, account, settings, consent, publishing,
// connected apps, payment): those are not kinds at all, so no answer can grant them.

/** the look kinds one answer can cover, in the order Settings lists them */
export const LOOK_GRANT_KINDS = /** @type {const} */ (['sky', 'light', 'post', 'bake', 'preset']);

/** tool -> its look kind (tools not here keep asking on every call) */
export const LOOK_KIND_OF_TOOL = /** @type {Record<string, string>} */ ({
	set_sky: 'sky',
	set_light: 'light',
	set_post: 'post',
	create_post_graph: 'post',
	bake_light: 'bake',
	set_look_preset: 'preset'
});

/** what each kind lets an app do, as the card and Settings ▸ Privacy say it */
export const LOOK_KIND_WORDS = /** @type {Record<string, string>} */ ({
	sky: 'change the sky, fog and exposure',
	light: 'change the scene lights',
	post: 'change the post effects',
	bake: 'bake the lighting',
	preset: 'apply a look preset'
});

/** the look kind of one tool, or null @param {unknown} tool */
export function lookKindOf(tool) {
	const k = typeof tool === 'string' && Object.prototype.hasOwnProperty.call(LOOK_KIND_OF_TOOL, tool) ? LOOK_KIND_OF_TOOL[tool] : null;
	return k && LOOK_GRANT_KINDS.includes(/** @type {any} */ (k)) ? k : null;
}

/** the owner of the questions asked by this tab's own assistant and agent pages (their fixed identity); a connector
 * call's questions are owned by its connection ("connector:<grant id>", connector.js) */
export const SELF_OWNER = 'self';
/** who owns a question: the asking call's own identity, never a value read later @param {unknown} owner */
export const ownerOf = (owner) => (typeof owner === 'string' && owner ? owner : SELF_OWNER);

/**
 * Who a tool call is, from ITS OWN options (never from what else is running): a connector call carries its owner
 * ("connector:<grant id>") and its app (`by`); the person's own assistant says so (`person: true`). Options that say
 * neither (a path that rebuilt or dropped them) are undefined, so the gate falls back to what it did before (the
 * running connector call) — never taken for the person's own assistant, whose changes may apply without a question.
 * @param {{owner?: unknown, by?: unknown, person?: unknown} | null | undefined} opts
 * @returns {{connector: boolean, owner: string, who?: string} | undefined}
 */
export function callerOf(opts) {
	if (!opts || typeof opts !== 'object') return undefined;
	if (!(typeof opts.owner === 'string' && opts.owner) && opts.person !== true) return undefined;
	const owner = ownerOf(opts?.owner);
	const connector = owner.startsWith('connector:');
	return { connector, owner, ...(connector && typeof opts?.by === 'string' && opts.by ? { who: opts.by } : {}) };
}

/**
 * A question id nobody can guess: the prefix (its kind: c / d / p) and 128 random bits.
 * @param {string} prefix
 */
export function questionId(prefix) {
	const b = new Uint8Array(16);
	globalThis.crypto.getRandomValues(b);
	return prefix + Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** the args that make two calls "the same call": everything but the answer plumbing, keys sorted @param {string} tool @param {any} args */
export function askKey(tool, args) {
	/** @param {any} v @returns {any} */
	const norm = (v) =>
		Array.isArray(v)
			? v.map(norm)
			: v && typeof v === 'object'
				? Object.fromEntries(
						Object.keys(v)
							.sort()
							.map((k) => [k, norm(v[k])])
					)
				: v;
	const { confirmId: _c, wait: _w, ...rest } = args && typeof args === 'object' ? args : {};
	let text = '';
	try {
		text = JSON.stringify(norm(rest));
	} catch {
		text = String(Math.random()); // unserialisable: never equal to anything
	}
	return String(tool) + '\n' + text;
}

/** a peer's app name for a card, one short line @param {unknown} who */
export function cleanWho(who) {
	const s = String(who ?? '')
		.replace(/[\u0000-\u001f\u007f]+/g, ' ')
		.trim()
		.slice(0, 40);
	return s || 'their assistant';
}
