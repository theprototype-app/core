// Roadmap 104 (C1 / C3) — A QUESTION ON THE PERSON'S OWN SCREEN, with the person's own buttons.
//
// The agent acts for the person whose tab this is (the connector, the in-app assistant). Some of
// what it may do for them needs their say first: a folder with files in it going to Deleted, a
// delete with the bin switched off (gone for good), opening another scene over unsaved work. The
// shape is the confirm gate's (agent/confirmGate.js gateScenewide), with the buttons the question
// needs rather than Allow / Deny:
//
//   first call           nothing changes; a card in THIS tab asks; the tool answers
//                        {needsConfirm: true, confirmId, summary, choices, note}
//   call with confirmId  (+ wait seconds) {pending again} / the CHOSEN branch runs HERE, inside the
//                        call, at most once, and its answer is returned; a refusing button answers
//                        {cancelled: true}; nobody answering in CONFIRM_TTL_MS = expired
//
// Never relayed to a peer, never applied without the press. Only this page's memory holds the
// questions (a reload forgets them, and the agent then simply asks again).

import { showAskToast, withdrawAskToast } from '../../stores/appStore.js';
import { armActions } from '../askArm.js';
import { askKey, callerOf, ownerOf, questionId } from '../agent/confirmCore.js';
import { announceAsk } from './askVisible.js';
import { whileAsking } from '../askWait.js';
import { levelAnswer, stillAskedBySafety, trustAppOf } from './trustLevel.js';
import { TRUST_WORDS, safetyRowOf, fillWords } from './trustLevelCore.js';
import { trustToastChoice, trustNote, answeredToast } from './trustToast.js';

/** how long a question stays answerable, ms */
export const ASK_TTL_MS = 2 * 60 * 1000;
/** the longest a call may wait for the press, s */
export const ASK_MAX_WAIT_S = 60;

/**
 * @typedef {{label: string, value: string, cancel?: boolean}} Choice
 * @typedef {{id: string, tool: string, summary: string, choices: Choice[], everything?: () => void, status: 'pending'|'answered'|'expired'|'applied',
 *   value?: string, apply: (value: string) => Promise<any> | any, result?: any, at: number, waiters: (() => void)[], toastId: string, key?: string,
 *   onAnswer?: (value: string) => void, owner: string, drop?: () => void, quiet?: boolean, app?: string}} Ask `owner`: the identity of the call that asked (a connector call's own connection, else this tab's
 *   assistant): only a call of the same owner reads the answer
 */

/** @type {Map<string, Ask>} */
const asks = new Map();
/** whose question `id` is (undefined: no such question) @param {unknown} id @returns {string | undefined} */
export const personQuestionOwner = (id) => asks.get(String(id))?.owner;
/** 108 A1: is this question still open on the person's screen (past its life = no) @param {unknown} id */
export function personQuestionOpen(id) {
	const ask = asks.get(String(id));
	return !!ask && statusOf(ask) === 'pending';
}

/** 114 row (4): the prepare cards' ids and their owners (prepareCard.js notes each; its answer is read by that owner only) */
const preparedOwners = new Map();
/** prepareCard.js: a prepared change's id is this owner's question @param {string} id @param {string} owner */
export function notePrepared(id, owner) {
	if (preparedOwners.size > 200) preparedOwners.clear();
	preparedOwners.set(String(id), owner);
}

/**
 * The refusal for a confirmId that is not the calling call's own question (another app's, or one never asked), else
 * null: checked where a call comes in, before a standing answer of the caller's own could run the change without
 * reading the question. Only a call that says who it is (callerOf) is checked; an agent page keeps its tools' checks.
 * @param {string} name @param {any} args @param {{owner?: unknown, by?: unknown, person?: unknown}} [opts]
 * @returns {Promise<{error: string} | null>}
 */
export async function foreignConfirm(name, args, opts) {
	const id = args && typeof args === 'object' ? args.confirmId : undefined;
	if (id === undefined || id === null || id === '') return null;
	const me = callerOf(opts);
	if (!me) return null;
	const { gateQuestionOwner } = await import('../agent/confirmGate.js');
	if ((gateQuestionOwner(id) ?? personQuestionOwner(id) ?? preparedOwners.get(String(id))) === me.owner) return null;
	return { error: 'no question "' + String(id).slice(0, 40) + '" is open for ' + name + ': call again without confirmId to ask again' };
}
/** the suites' view */
const debug = { asked: 0, answered: 0, applied: 0, byLevel: 0, last: /** @type {null | {tool: string, value?: string}} */ (null) };

/** @param {Ask} ask @param {string} value */
function answer(ask, value) {
	// a press counts only while the question is open (past its life it is no answer, whatever a late timer has done)
	if (statusOf(ask) !== 'pending') return;
	ask.status = 'answered';
	ask.value = value;
	// 114: a question on a card of its own takes its card down at the press
	ask.drop?.();
	// 108 A1: the asker hears the press itself (a No that holds whether or not the app reads the answer)
	try {
		ask.onAnswer?.(value);
	} catch {}
	debug.answered++;
	debug.last = { tool: ask.tool, value };
	// owner mock v7: a short toast says what was chosen and for how long (Allow everything says its own)
	if (!ask.quiet) {
		const choice = ask.choices.find((c) => c.value === value);
		if (choice) answeredToast(choice, { owner: ask.owner, app: ask.app, action: ask.summary });
	}
	for (const wake of ask.waiters.splice(0)) wake();
}

/** @param {Ask} ask */
function statusOf(ask) {
	if (ask.status === 'pending' && Date.now() - ask.at > ASK_TTL_MS) {
		ask.status = 'expired';
		if (ask.drop) ask.drop();
		else withdrawAskToast(ask.toastId);
	}
	return ask.status;
}

/** take an open question down unanswered (its asker can no longer read an answer): it reads as expired @param {unknown} id */
export function withdrawPersonQuestion(id) {
	const ask = asks.get(String(id));
	if (!ask || ask.status !== 'pending') return false;
	ask.status = 'expired';
	if (ask.drop) ask.drop();
	else withdrawAskToast(ask.toastId);
	for (const wake of ask.waiters.splice(0)) wake();
	return true;
}

/** @param {Ask} ask @param {number} seconds */
function waitFor(ask, seconds) {
	if (ask.status !== 'pending' || seconds <= 0) return Promise.resolve();
	return whileAsking(() => new Promise((resolve) => {
		const timer = setTimeout(resolve, seconds * 1000);
		ask.waiters.push(() => {
			clearTimeout(timer);
			resolve(undefined);
		});
	}), ask.owner);
}

/** @param {Ask} ask */
function pending(ask) {
	return {
		needsConfirm: true,
		// ask-visible: the same shape agentInboxCore answers with: the person has been asked, nothing has changed
		pending: true,
		asked: true,
		status: 'pending',
		confirmId: ask.id,
		summary: ask.summary,
		choices: ask.choices.map((c) => c.label),
		note:
			'Waiting for the person on screen. Nothing has changed yet: the person was asked on their own screen (' +
			ask.choices.map((c) => c.label).join(' / ') +
			'). Call this tool again with the same arguments plus {"confirmId": "' +
			ask.id +
			'", "wait": 30} to get their answer.'
	};
}

/**
 * Ask, or read the answer of an earlier ask.
 * @param {string} tool the tool name (a confirmId only answers the tool that asked)
 * @param {any} args the call's arguments (`confirmId`, `wait` are read here)
 * @param {{summary: string, prompt: string, choices: Choice[], apply: (value: string, how?: {byLevel: string}) => Promise<any> | any, onAnswer?: (value: string, how?: {byLevel: string}) => void, owner?: string, destructive?: boolean,
 *   sub?: string, who?: string, pressOnly?: boolean, present?: (id: string, prompt: string, choices: {label: string, action: () => void}[]) => () => void}} q
 *   `apply` runs once, with the chosen value, for a non-cancel choice; `onAnswer` (optional) hears every press, when it is made.
 *   When the asker's level answers (no card), both get a second argument `{byLevel}`: keep no page answer then.
 *   `owner`: the asking call's own identity (its connection for a connector call; absent = this tab's own assistant): a
 *   confirmId is read only by its owner, and another owner's is refused in the words of an id that does not exist.
 *   `present` (114): the question goes on a card of its own instead of a toast (toasts can be hidden); it returns
 *   what takes the card down (at the press or at the question's end of life). `pressOnly`: prepare only (a file
 *   leaves the app, something is published): no level answers it and it has no Allow everything, the press is the person's. `sub`: one plain-text line under the
 *   question (never markup)
 * @returns {Promise<any>}
 */
export async function askPerson(tool, args, q) {
	const owner = ownerOf(q.owner);
	// the asking app's name when the asker knows it (a hand-over runs outside the relayed-call list the resolver reads)
	const who = typeof q.who === 'string' && q.who ? q.who : undefined;
	if (args?.confirmId !== undefined && args?.confirmId !== null && args?.confirmId !== '') {
		const ask = asks.get(String(args.confirmId));
		if (!ask || ask.tool !== tool || ask.owner !== owner) return { error: 'no question "' + String(args.confirmId).slice(0, 40) + '" is open for ' + tool + ': call again without confirmId to ask again' };
		const wait = Number(args.wait);
		if (Number.isFinite(wait)) await waitFor(ask, Math.max(0, Math.min(ASK_MAX_WAIT_S, wait)));
		const status = statusOf(ask);
		if (status === 'pending') return pending(ask);
		if (status === 'expired') return { error: 'nobody answered in time: nothing changed. Call again without confirmId to ask again.', status: 'expired', expired: true };
		if (status === 'applied') return { ...(ask.result ?? {}), alreadyApplied: true };
		const choice = ask.choices.find((c) => c.value === ask.value);
		ask.status = 'applied';
		if (!choice || choice.cancel) {
			ask.result = { cancelled: true, status: 'cancelled', answer: choice?.label ?? 'Cancel', note: 'The person chose "' + (choice?.label ?? 'Cancel') + '": nothing changed.' };
			return ask.result;
		}
		debug.applied++;
		const result = await ask.apply(String(ask.value));
		ask.result = result && typeof result === 'object' && !Array.isArray(result) ? { ...result, answer: choice.label } : result;
		return ask.result;
	}
	// 107b G1: the same call (same tool, same arguments, same question) while it is still open gets that question back,
	// so a lost confirmId never puts a second card on the person's screen; other arguments are a new question
	const key = askKey(tool, args) + '\n' + String(q.summary ?? '') + '\n' + String(q.prompt ?? '');
	for (const old of asks.values()) if (old.key === key && old.owner === owner && statusOf(old) === 'pending') return { ...pending(old), reused: true };
	// ai-trust-toast: the asking app's level (Settings ▸ AI) answers by itself when it covers this question (never a card's
	// question of its own: those grant); the answer is the question's narrowest allowing choice, never Always
	if (!q.present && !q.pressOnly) {
		const byLevel = levelAnswer(owner, { tool, destructive: q.destructive, choices: q.choices, who });
		if (byLevel) {
			debug.byLevel++;
			// the level's answer lasts as long as the level: `byLevel` tells apply and onAnswer to keep no page answer of
			// their own (a "This time" grant written now would outlive a level that ends or is lowered)
			const mark = { byLevel: byLevel.level };
			// onAnswer hears this answer as it hears a press (a tour starts there); it never stands in the way of apply
			try {
				q.onAnswer?.(byLevel.value, mark);
			} catch {}
			return trustNote(await q.apply(byLevel.value, mark), byLevel.level);
		}
	}
	/** @type {Ask} */
	const ask = {
		key,
		id: questionId('p'),
		tool,
		owner,
		summary: String(q.summary ?? '').slice(0, 200),
		choices: q.choices,
		status: 'pending',
		apply: q.apply,
		...(q.onAnswer ? { onAnswer: q.onAnswer } : {}),
		at: Date.now(),
		waiters: [],
		toastId: ''
	};
	ask.toastId = 'person-ask-' + ask.id;
	// the app's name while its call is in flight (the answer toast names it after the call has ended)
	ask.app = who || trustAppOf(owner);
	asks.set(ask.id, ask);
	// forget answered questions after their life: the map stays small in a long session
	for (const [id, old] of asks) if (Date.now() - old.at > ASK_TTL_MS * 2) asks.delete(id);
	debug.asked++;
	// decision-toasts-sweep: the connector waits on this answer for up to ASK_TTL_MS (2 min), so the card is sticky (one
	// per ask id) and stays until the press or the ask's own end of life; it used to close after 15 s
	const buttons = q.choices.map((c) => ({ label: c.label, action: () => answer(ask, c.value) }));
	// ai-trust-toast: "Allow everything" (this app, this session, then this question as allowed once)
	const everything = q.present || q.pressOnly
		? null
		: trustToastChoice(
				owner,
				tool,
				q.choices,
				(value) => {
					ask.quiet = true;
					answer(ask, value);
				},
				who,
				q.destructive
			);
	if (everything) {
		buttons.splice(Math.max(0, buttons.length - 1), 0, everything);
		ask.everything = everything.action;
	}
	if (q.present) ask.drop = q.present(ask.toastId, q.prompt, buttons);
	// voice-to-agent (c): `sub` is a plain-text line under the question (the toast and the history render it as text);
	// owner 19 Dec: a question a Safety row keeps above the asker's level says where that row is
	else {
		// owner mock v10: a removing-work question under Allow everything says so in its own words (no Allow everything button)
		const row = q.pressOnly ? null : stillAskedBySafety(owner, { tool, destructive: q.destructive, who }) ? safetyRowOf({ tool, destructive: q.destructive }) : null;
		const what = String(q.summary ?? '').trim();
		const still = !row ? '' : row === 'removing' ? fillWords(TRUST_WORDS.removingAsk, { what: what ? what[0].toUpperCase() + what.slice(1) : q.prompt }) : TRUST_WORDS.safety.stillAsked;
		showAskToast(ask.toastId, q.prompt, armActions(buttons), undefined, { holds: 'Your AI app', sub: [q.sub, still].filter(Boolean).join(' ') || undefined });
	}
	setTimeout(() => statusOf(ask), ASK_TTL_MS + 50);
	// ask-visible: a soft sound, a Chat line, and (hands-free) the question spoken; what is asked is untouched
	announceAsk({ id: ask.id, prompt: String(q.prompt ?? q.summary ?? ''), choices: q.choices, press: (value) => answer(ask, value), isOpen: () => statusOf(ask) === 'pending' });
	return pending(ask);
}

/**
 * Is `confirmId` a question this page really asked for `tool` (open or answered, not yet past its life)? The pacing
 * of files / scene steps aside only for the call that reads an answer, never for any confirmId an app makes up (or
 * another owner's). @param {string} tool @param {unknown} confirmId @param {string} [owner] the reading call's own identity
 */
export function askKnown(tool, confirmId, owner) {
	if (confirmId === undefined || confirmId === null || confirmId === '') return false;
	const ask = asks.get(String(confirmId));
	return !!ask && ask.tool === tool && ask.owner === ownerOf(owner) && statusOf(ask) !== 'expired';
}

/** e2e / unit: press a choice of the newest open question (the debug hook) @param {string} label */
export function answerNewestAsk(label) {
	const open = [...asks.values()].filter((a) => a.status === 'pending');
	const ask = open[open.length - 1];
	if (!ask) return false;
	if (ask.everything && label === 'Allow everything') {
		ask.everything();
		return ask.status === 'answered';
	}
	const c = ask.choices.find((x) => x.label === label || x.value === label);
	if (!c) return false;
	answer(ask, c.value);
	return ask.status === 'answered';
}

/** 107b G1: the questions open on this screen that the caller asked (status lists them with confirmGate's): another
 * owner's are never listed @param {string} [owner] the asking call's own identity */
export function openPersonQuestions(owner) {
	const now = Date.now();
	const me = ownerOf(owner);
	return [...asks.values()]
		.filter((a) => a.owner === me && statusOf(a) === 'pending')
		// 1.92.1 (4): this card has a life of its own (ASK_TTL_MS, then it is withdrawn): the answer says how much is left
		.map((a) => ({ confirmId: a.id, tool: a.tool, summary: a.summary, waitingFor: 'the person', askedSecondsAgo: Math.round((now - a.at) / 1000), expiresInSeconds: Math.max(0, Math.round((a.at + ASK_TTL_MS - now) / 1000)) }));
}

/** the suites' view */
export function personAskDebug() {
	return { ...debug, open: [...asks.values()].filter((a) => a.status === 'pending').map((a) => ({ id: a.id, tool: a.tool, summary: a.summary, choices: a.choices.map((c) => c.label) })) };
}
