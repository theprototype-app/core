// 113-consent (roadmap 113 group 3) — the flag `ai-together-3` and THE ONE TABLE of words the person reads.
// A LEAF (safeStorage only): showCore, showTool, the Chat say, the locks and the History menu all read here.
//
// Every group-3 row (Tour prompt, the app's dialogs, close one code tab, session Chat say, per-agent locks, per-peer undo)
// is built behind the flag (ON by default since 6 Dec, FLAG_DEFAULT; '0' on a device turns it off): with it off, nothing
// new asks, nothing new is listed, and the old words stay. The owner approved each item on 4 Dec and the exact WORDS below (the master's roadmap 113 Q2-Q8, verbatim) on
// 6 Dec, with Q2 (the on-screen card), Q6a (an invited agent asks its inviter), Q6b (a display-only "Mute AI lines") and
// Q8 (Undo in Agent activity; k = 0 leaves the second sentence out) as built. Words change ONLY in this table.

import { writable } from 'svelte/store';
import { safeStorage } from '../safeStorage.js';

export const FLAG = 'ai-together-3';
/** this device's switch (tests and the preview build turn it on): '1' = on, '0' = off, absent = FLAG_DEFAULT */
export const FLAG_KEY = 'tp:flag:' + FLAG;
/** on since the owner's OK on the exact words (6 Dec); '0' on a device still turns it off */
export const FLAG_DEFAULT = true;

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
	// a sign-in / consent / permission dialog in inspect {action: "ui"}: no title, no text, no buttons
	dialogHidden: 'a question only you can answer',
	// Q5: the code kind, widened
	code: 'open and close code tabs for you',
	// Q6: the session Chat (kind `chat`)
	chat: "post in this session's Chat",
	chatTail: (/** @type {unknown} */ who) => ' Everyone here sees its messages, marked as from ' + nm(who) + ' (agent).',
	// voice-to-agent (owner 18 Dec, words his to OK): show {say: {to}} gives a task to an agent here (kind `agents`)
	agents: 'give tasks to the agents in this session',
	agentsTail: ' Each task goes from your tab, marked as coming from your AI app, and the agents may change the scene.',
	// team demo R9: a task that reads as removing work or moving the person's screen is asked every time (This time / No)
	agentsRiskyPrompt: (/** @type {unknown} */ who, /** @type {'remove' | 'screen'} */ kind) =>
		'Let ' + nm(who) + ' pass this on to an agent? It reads as a request to ' + (kind === 'remove' ? 'remove or undo work' : 'change what is on your screen') + '.',
	agentsRiskySummary: (/** @type {'remove' | 'screen'} */ kind) => 'pass on a request to ' + (kind === 'remove' ? 'remove or undo work' : 'change what is on your screen'),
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

// ---------------------------------------------------------------- row 3: the app's open modal dialogs (Q4)

/** a dialog the agent never reads: sign-in, account, consent, permission (and the other never-tier surfaces) */
const PRIVATE_DIALOG = /\b(sign[ -]?in|sign[ -]?up|log[ -]?in|password|account|consent|permission|allow|privacy|payment|pay|connected apps?|publish|share)\b/i;
/** at most this many dialogs, and this much text each, in one answer */
const DIALOGS_MAX = 8;
const DIALOG_TEXT_MAX = 300;

/** @param {Element} el */
const shown = (el) => {
	const h = /** @type {HTMLElement} */ (el);
	if (h.hidden || h.closest?.('[hidden], [aria-hidden="true"]')) return false;
	return h.isConnected !== false;
};

/**
 * The modal dialogs open in this tab now, oldest first: {id, kind, title, text, buttons} for the app's own; a sign-in /
 * consent / permission one only as {kind: "private", title: "a question only you can answer"} (no text, no buttons).
 * Any other dialog: {kind: "other", title} only (no text, no buttons).
 * @param {Document | null | undefined} doc
 */
export function openDialogs(doc) {
	if (!doc?.querySelectorAll) return [];
	/** @type {any[]} */
	const out = [];
	const els = [...doc.querySelectorAll('[role="dialog"], [role="alertdialog"], dialog[open], [aria-modal="true"]')];
	for (const el of new Set(els)) {
		if (!shown(el) || out.length >= DIALOGS_MAX) continue;
		const text = String(/** @type {HTMLElement} */ (el).innerText ?? el.textContent ?? '').replace(/\s+/g, ' ').trim();
		const label = el.getAttribute('aria-labelledby');
		const title = String((label && doc.getElementById(label)?.textContent) || el.getAttribute('aria-label') || '').trim();
		const mark = el.getAttribute('data-ai-dialog') ?? '';
		if (mark === 'private' || (mark !== 'unsaved' && (PRIVATE_DIALOG.test(text) || PRIVATE_DIALOG.test(title) || el.querySelector('input[type="password"]')))) {
			out.push({ kind: 'private', title: TOGETHER3_WORDS.dialogHidden });
			continue;
		}
		// fable-read-193 (the security read, 6 Dec): what is READ is an allow-list, as what is pressed is. Only the app's own
		// Save changes question (the one Q4 lets an agent answer) gives its text and buttons; any other dialog is named by
		// its title alone. The word list above is a second net, not the rule: a dialog nobody thought to mark (a join
		// approval, Import, Checkpoints, Storage) would otherwise be read here with no `read` question asked.
		if (mark !== 'unsaved') {
			out.push({ kind: 'other', title: title.slice(0, 120) });
			continue;
		}
		const buttons = [...el.querySelectorAll('button')].map((b) => String(b.textContent ?? '').trim()).filter(Boolean).slice(0, 8);
		out.push({
			kind: 'unsaved',
			title: title.slice(0, 120),
			file: String(el.getAttribute('data-file') ?? ''),
			choices: ['save', 'cancel', 'discard'],
			text: text.slice(0, DIALOG_TEXT_MAX),
			buttons
		});
	}
	return out;
}

/**
 * The app's own unsaved-changes dialog to answer: the one for `file`, else the newest. Never any other dialog.
 * @param {Document | null | undefined} doc @param {string} [file]
 * @returns {{el: Element, file: string} | null}
 */
export function unsavedDialog(doc, file) {
	if (!doc?.querySelectorAll) return null;
	const all = [...doc.querySelectorAll('[data-ai-dialog="unsaved"]')].filter(shown);
	// a window's close question names every unsaved file ("a.md, b.js"): one of them finds it too
	const names = (/** @type {Element} */ el) => String(el.getAttribute('data-file') ?? '').split(', ');
	const hit = file ? (all.find((el) => el.getAttribute('data-file') === file) ?? all.find((el) => names(el).includes(file))) : all[all.length - 1];
	return hit ? { el: hit, file: String(hit.getAttribute('data-file') ?? '') } : null;
}

// team demo R9 — does a task for another agent READ as removing work, or as moving the person's screen? A net of plain
// English words on the sending side, so the person sees such a task before it leaves (asked every time, never stored).
// It is NOT the gate: whatever the words, the agent's own page asks its owner before a call that removes or replaces
// work (agentInboxCore.gate), and this side only ever adds a question.
const REMOVE_WORDS =
	/\b(delet(?:e|es|ed|ing|ion)|remov(?:e|es|ed|ing)|eras(?:e|es|ed|ing)|wip(?:e|es|ed|ing)|destroy(?:s|ed|ing)?|clear(?:s|ed)?\s+(?:the|this|that|my|our|all|every\w*|out|up|it|away|them)|empt(?:y|ies|ied)\s+(?:the|this|my|our)|get\s+rid\s+of|start\s+over|from\s+scratch|undo(?:es|ing)?|undid|revert(?:s|ed|ing)?|roll\s*back|reset(?:s|ting)?|overwrit(?:e|es|ten|ing)|discard(?:s|ed|ing)?|new\s+scene)\b/i;
const SCREEN_WORDS =
	/\b(show\s+(?:me|us|him|her|them)|open(?:s|ed|ing)?\s+(?:up\s+)?(?:the|a|an|my|our|their)\b|bring\s+up|pop\s+up|take\s+(?:me|us)\s+to|switch\s+(?:to|my|the)|(?:move|turn|point|rotate)\s+(?:my|our|the|their)\s+(?:view|camera|screen)|full\s*screen|(?:press|click|tap)(?:es|ed|ing)?\s+(?:the|on|a|my)\b|sign\s*(?:in|out)|log\s*(?:in|out)|(?:un)?publish\w*|settings|permission\w*|payment\w*|account)\b/i;
/** @param {unknown} text @returns {'remove' | 'screen' | null} */
export function riskyTask(text) {
	// letters split by spaces, dots or dashes ("d e l e t e") read as the word; other marks fold to spaces
	const flat = String(text ?? '').normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, '');
	const joined = flat.replace(/\b(?:[A-Za-z][ .\-_*]){3,}[A-Za-z]\b/g, (m) => m.replace(/[ .\-_*]/g, ''));
	for (const t of [flat, joined]) {
		if (REMOVE_WORDS.test(t)) return 'remove';
	}
	for (const t of [flat, joined]) {
		if (SCREEN_WORDS.test(t)) return 'screen';
	}
	return null;
}
