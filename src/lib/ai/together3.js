// 113-consent (roadmap 113 group 3) — the flag `ai-together-3` and THE ONE TABLE of words the person reads.
// A LEAF (safeStorage only): showCore, showTool, the Chat say, the locks and the History menu all read here.
//
// Every group-3 row (Tour prompt, the app's dialogs, close one code tab, session Chat say, per-agent locks, per-peer undo)
// is built behind the flag and OFF by default: with it off, nothing new asks, nothing new is listed, and the old words
// stay. The owner approved each item on 4 Dec; the exact WORDS below are the master's proposals (roadmap 113 Q2-Q8),
// verbatim, and wait for his OK. When he edits words, change ONLY this table; then flip FLAG_DEFAULT.

import { writable } from 'svelte/store';
import { safeStorage } from '../safeStorage';

export const FLAG = 'ai-together-3';
/** this device's switch (tests and the preview build turn it on): '1' = on, '0' = off, absent = FLAG_DEFAULT */
export const FLAG_KEY = 'tp:flag:' + FLAG;
/** off until claude:2 relays the owner's OK on the exact words */
export const FLAG_DEFAULT = false;

/** @type {boolean | null} a unit test's override */
let forced = null;

/** is group 3 on in this tab */
export function together3On() {
	if (forced !== null) return forced;
	try {
		const v = safeStorage.getItem(FLAG_KEY);
		if (v === '1') return true;
		if (v === '0') return false;
	} catch {}
	return FLAG_DEFAULT;
}

/** unit tests only: force the flag (null = read the device again) @param {boolean | null} on */
export function setTogether3ForTest(on) {
	forced = on;
}

/** an agent's name inside a sentence: "an AI app" mid-sentence, as the other questions say it @param {unknown} who */
const nm = (who) => String(who || 'The assistant').replace(/^An /, 'an ');

/** Roadmap 113 Q2-Q8, verbatim. Each entry is the exact sentence (or a function filling the master's <slots>). */
export const TOGETHER3_WORDS = Object.freeze({
	// Q2: the Tour prompt (on screen, not a toast; no Always) and its chip
	tourPrompt: (/** @type {unknown} */ who) => 'Let ' + nm(who) + ' show you things faster for 10 minutes? Tour mode: about one step a second. Stop any time.',
	tourYes: '10 minutes',
	tourNo: 'No',
	/** the chip; "Stop" is its button @param {number} min */
	tourChip: (min) => 'Tour mode · ' + min + ' min · ',
	tourStop: 'Stop',
	// Q3: the server's refusal (cloud worker-mcp keeps the same sentence)
	serverCap: (/** @type {number} */ s) => 'Too many screen actions from this connection: wait ' + s + ' s',
	// Q4: the app's Save changes questions (kind `dialog`); Discard asks each time
	dialog: "answer the app's Save changes questions for you (Save or Cancel)",
	discardPrompt: (/** @type {unknown} */ who, /** @type {string} */ file) => 'Let ' + nm(who) + ' discard your changes to ' + file + '? They cannot be got back.',
	// a sign-in / consent / permission dialog in run {action: "ui"}: no title, no text, no buttons
	dialogHidden: 'a question only you can answer',
	// Q5: the code kind, widened
	code: 'open and close code tabs for you',
	// Q6: the session Chat (kind `chat`)
	chat: "post in this session's Chat",
	chatTail: (/** @type {unknown} */ who) => ' Everyone here sees its messages, marked as from ' + nm(who) + ' (agent).',
	// Q7: per-agent locks (kind `lock`)
	lock: 'lock the objects it is working on',
	lockTail: ' Nobody else can change a locked object until it unlocks; you and the host can always unlock it.',
	// Q8: per-peer undo (the person's own button)
	undoMenu: (/** @type {unknown} */ who) => 'Undo ' + nm(who) + "'s steps",
	undoConfirm: (/** @type {unknown} */ who, /** @type {number} */ n, /** @type {number} */ k) =>
		'Undo ' + nm(who) + "'s last " + n + ' steps? Changes others made stay.' + (k > 0 ? ' ' + k + ' steps cannot be undone because someone changed those objects since.' : ''),
	undoYes: 'Undo',
	undoNo: 'Cancel'
});

/** Q2 / Q3 / Q6 / Q7 numbers (the master's), one place */
export const TOUR_MS = 10 * 60_000;
/** any agent asks for Tour mode at most once per this long */
export const TOUR_ASK_GAP_MS = 10 * 60_000;
export const SERVER_SHOW_PER_MIN = 120;
export const CHAT_PER_MIN = 6;
export const LOCKS_PER_AGENT = 50;
export const LOCK_IDLE_MS = 10 * 60_000;

// ---------------------------------------------------------------- Q0-Q2: Tour mode, the pure half (showTool asks and shows)

/**
 * Tour mode for ONE agent at a time: asked on screen only when the agent asks (show {action: "pace", pace: "tour"}), the
 * person's "10 minutes" turns it on for that agent; it ends on Stop, at the time, or when that agent disconnects. After No
 * that agent cannot ask again on this page; any agent asks at most once per TOUR_ASK_GAP_MS.
 * @param {() => number} now
 */
export function createTour(now = () => Date.now()) {
	/** @type {{by: string, until: number} | null} */
	let on = null;
	let askedAt = -Infinity;
	/** @type {Set<string>} */
	const declined = new Set();
	const live = () => {
		if (on && now() >= on.until) on = null;
		return on;
	};
	return {
		/** the agent's Tour, or null @param {string} by */
		of: (by) => (live()?.by === by ? on : null),
		/** whoever has it, or null */
		current: () => live(),
		/** may `by` ask now: '' = yes, else why not (and `retryAfterMs` when a wait helps) @param {string} by */
		mayAsk(by) {
			if (declined.has(by)) return { why: 'the person said No to Tour mode on this page: keep the pace you have' };
			const t = live();
			if (t && t.by !== by) return { why: 'another agent has Tour mode now', retryAfterMs: t.until - now() };
			const wait = askedAt + TOUR_ASK_GAP_MS - now();
			if (wait > 0) return { why: 'Tour mode was asked for less than 10 minutes ago', retryAfterMs: wait };
			return { why: '' };
		},
		/** the question goes up @param {string} _by */
		asked(_by) {
			askedAt = now();
		},
		/** the person pressed "10 minutes" @param {string} by */
		accept(by) {
			on = { by, until: now() + TOUR_MS };
			return on.until;
		},
		/** the person pressed No (or let it go) @param {string} by */
		decline(by) {
			declined.add(by);
		},
		/** Stop, or that agent left @param {string} [by] only this agent's @returns {boolean} it was on */
		stop(by) {
			const t = live();
			if (!t || (by !== undefined && t.by !== by)) return false;
			on = null;
			return true;
		},
		reset() {
			on = null;
			askedAt = -Infinity;
			declined.clear();
		}
	};
}

/** what the chip shows: {by, until} while an agent has Tour mode, else null (showTool writes it, TourChip reads it)
 * @type {import('svelte/store').Writable<{by: string, until: number} | null>} */
export const tourChip = writable(null);
/** the chip's Stop (showTool sets it) @type {{stop: () => void}} */
export const tourStopper = { stop: () => {} };
