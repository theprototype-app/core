// Roadmap 107b H1 — HISTORY AND CHANGES for an agent (a lazy chunk: assistTools loads it on the first `history`
// history / press call). The pure half is historyWords.js.
//
//   history {action: "list"}            this tab's undo list in words, newest first, each with who and when; what
//                                         Redo would bring back. Reads only.
//   history {action: "undo" | "redo", person: true}   the PERSON's own Undo / Redo (their Ctrl+Z / Ctrl+Y) pressed for them:
//     count, or to: <a step id>          linear only — always the top of the stack, in order ("undo back to here" =
//                                         every step down to and including that one). Never one old step out of order.
//   · Its own first-use question ("press your Undo and Redo"): Always / This time / No, per app, shown in the tab and
//     answered by the person only; This time = the one call that asked (the next press asks again); Settings ▸ Privacy lists it with Revoke (showGrants, kind `undo`).
//   · Refused, nothing changed, when another person has edited an object those steps touch since (an undo would write
//     old values over their work): the answer names the object and the person.
// Undo stays per tab and the author is stamped locally (history.js): nothing new is sent.

import { get } from 'svelte/store';
import { undoStack, redoSteps, undo, redo, refusalOf } from '../history';
import { historyRows, pressPlan, stepConflicts, pressBrings } from '../historyWords.js';
import { environment } from '../environment';
import { peerEditLog } from '../peerFacts.js';
import { objectsGroup } from '../../stores/sceneStore.js';
import { peers } from '../../stores/appStore.js';
import { askPerson } from './personAsk.js';
import { ownerOf } from '../agent/confirmCore.js';
import { sessionAnswers, alwaysAllowed, setAlways } from './showGrants.js';

/** the first-use kind */
export const UNDO_KIND = 'undo';

/** @param {string} uuid */
function nameOf(uuid) {
	/** @type {any} */
	const group = get(objectsGroup);
	const obj = group?.getObjectByProperty?.('uuid', uuid);
	return obj?.name ? String(obj.name) : '';
}

/** a peer's name (the roster), never an id when a name is known */
async function peerNameFn() {
	const { agentName } = await import('../agentLog.js');
	return (/** @type {string} */ id) => {
		const n = agentName(id);
		return n === 'AI agent' ? 'someone (' + String(id).slice(0, 5).toUpperCase() + ')' : n;
	};
}

/** the agent recorder's words and simulation floor (a person's tab without the connector has neither) */
async function recorderBits() {
	try {
		const r = await import('../agentLogRecorder.js');
		return { textOf: r.stepTextOf(), movesUntil: r.movesIgnoredUntil() };
	} catch {
		return { textOf: () => undefined, movesUntil: 0 };
	}
}

/** my own peer id (lowercase, the peerFacts key form) */
function myId() {
	/** @type {any} */
	const p = get(peers);
	return String(p?.peer?.id ?? '');
}

/** @param {any} args */
export async function historyList(args) {
	const { textOf } = await recorderBits();
	const rows = historyRows(get(undoStack), redoSteps(), { nameOf, textOf, limit: args?.count });
	return {
		...rows,
		undoCount: get(undoStack).length,
		redoCount: redoSteps().length,
		note:
			'Newest first. by "you" = the person at this tab. history {action: "undo"} takes back only your own calls; to press the person\'s own Undo / Redo: history {action: "undo", person: true, count} or {action: "undo", person: true, to: <id>} (undo back to that step, linear).'
	};
}

/** a trusted app name (the Worker could not name it = no Always) @param {string} by */
const trustedApp = (by) => !/^(an )?ai app$/i.test(by.trim());
/** this page's answer, per app; an app with no name of its own shows the same name as every other such app, so its
 * answer is also keyed by its own connection (as show's answers are) @param {string} by @param {string} [owner] */
const answerKey = (by, owner) => UNDO_KIND + '\n' + by + (trustedApp(by) ? '' : '\n' + ownerOf(owner));

/**
 * @param {any} args @param {{by?: string, owner?: string}} [ctx] `owner`: the call's own identity (questions it may read)
 */
export async function pressTool(args, ctx = {}) {
	const by = String(ctx.by || 'The assistant');
	const which = args?.press;
	if (which !== 'undo' && which !== 'redo') return { error: 'press: "undo" or "redo"' };
	if (args.count !== undefined && args.to !== undefined) return { error: 'give count or to, not both' };
	if (sessionAnswers.get(answerKey(by, ctx.owner)) === 'no')
		return { error: 'the person said no to letting you press their Undo and Redo in this session: ask them to press it (Ctrl+Z / Ctrl+Y)', refused: true, denied: true };
	// check first (nothing changes), so a refusal never becomes a question on the person's screen
	const checked = await planPress(which, args);
	if ('error' in checked) return checked;
	// a press that starts a storm (it flashes on every screen), rain or wind is asked each time and says so: no standing
	// yes covers it. What the question named is all the press may bring (the scene may change while it is open)
	const back = pressBrings(checked.steps, which, get(environment));
	const storm = back.length > 0;
	const run = () => doPress(which, args, back);
	if (!storm && trustedApp(by) && alwaysAllowed(UNDO_KIND, by)) return run();
	const bring = back.join(' and ');
	const words = (storm ? 'bring back ' + bring + '; ' : '') + checked.words;
	return askPerson('history', args, {
		owner: ctx.owner,
		summary: 'press your ' + (which === 'undo' ? 'Undo' : 'Redo') + ': ' + words,
		prompt: storm
			? 'Let ' + by.replace(/^An /, 'an ') + ' press your ' + (which === 'undo' ? 'Undo' : 'Redo') + '? It would bring back ' + bring + ': ' + checked.words + '.'
			: 'Let ' + by.replace(/^An /, 'an ') + ' press your Undo and Redo? Now it would ' + (which === 'undo' ? 'undo' : 'redo') + ': ' + checked.words + '.',
		choices: [
			...(trustedApp(by) && !storm ? [{ label: 'Always', value: 'always' }] : []),
			{ label: 'This time', value: 'once' },
			{ label: 'No', value: 'no', cancel: true }
		],
		apply: async (value) => {
			if (value === 'always') setAlways(UNDO_KIND, true, by);
			return run();
		}
	}).then((r) => {
		if (r?.cancelled) sessionAnswers.set(answerKey(by, ctx.owner), 'no');
		return r;
	});
}

/**
 * What a press would take, checked: the steps (top first) and their words, or why not.
 * @param {'undo'|'redo'} which @param {any} args
 * @returns {Promise<{steps: any[], words: string, rows: any[]} | {error: string, [k: string]: any}>}
 */
async function planPress(which, args) {
	const stack = which === 'undo' ? get(undoStack) : redoSteps();
	const plan = pressPlan(stack, args);
	if ('error' in plan) return { error: plan.error, ...(stack.length ? {} : { nothing: true }) };
	const { textOf, movesUntil } = await recorderBits();
	const peerName = await peerNameFn();
	const conflicts = stepConflicts(plan.steps, peerEditLog(), {
		nameOf,
		peerName,
		ignoreMovesUntil: movesUntil,
		me: myId(),
		sinceOf: which === 'redo' ? (s) => Math.max(Number(s?.at) || 0, Number(s?.undoneAt) || 0) : undefined
	});
	if (conflicts.length) {
		const parts = conflicts.slice(0, 3).map((c) => (c.name || 'an object') + ' (' + c.by + ' ' + c.what + ' it)');
		return {
			error:
				'not ' + (which === 'undo' ? 'undone' : 'redone') + ': someone changed these since, and it would overwrite their work: ' + parts.join(', ') +
				(conflicts.length > 3 ? ' and ' + (conflicts.length - 3) + ' more' : '') + '. Nothing was changed.',
			refused: true,
			conflicts
		};
	}
	const rows = historyRows(plan.steps.slice().reverse(), [], { nameOf, textOf, limit: plan.steps.length }).undo;
	const words = rows.map((r) => r.what + (r.by === 'you' ? '' : ' (' + r.by + ')')).slice(0, 4).join('; ') + (rows.length > 4 ? '; and ' + (rows.length - 4) + ' more' : '');
	return { steps: plan.steps, words, rows };
}

/** press it, step by step, re-checking each time that the step is still on top @param {'undo'|'redo'} which @param {any} args
 * @param {string[]} [asked] the weather the question said it would bring back */
async function doPress(which, args, asked = []) {
	const checked = await planPress(which, args);
	if ('error' in checked) return checked;
	const more = pressBrings(checked.steps, which, get(environment)).filter((w) => !asked.includes(w));
	if (more.length) return { error: 'not ' + (which === 'undo' ? 'undone' : 'redone') + ': the scene changed since the person was asked, and it would now bring back ' + more.join(' and ') + '. Nothing was changed; call again so they are asked about that', refused: true };
	const done = [];
	/** @type {string | undefined} */
	let refused;
	for (let i = 0; i < checked.steps.length; i++) {
		const step = checked.steps[i];
		const stack = which === 'undo' ? get(undoStack) : redoSteps();
		if (stack[stack.length - 1] !== step) break; // the stack moved under the call: stop here, linear
		if (which === 'undo') undo();
		else redo();
		const after = which === 'undo' ? get(undoStack) : redoSteps();
		if (after.includes(step)) break; // it would not go (an Edit Mesh session's barrier): stop
		// Q10: the step was refused with words (a peer changed that mesh since) and left the stack: say them, do not count it
		refused = refusalOf(step) ?? refused;
		if (!(which === 'undo' ? redoSteps() : get(undoStack)).includes(step)) break;
		done.push(checked.rows[i]);
	}
	if (!done.length && refused) return { error: refused + '. Nothing was changed; that step is gone from the history.', stale: true };
	if (!done.length) return { error: 'that could not be ' + (which === 'undo' ? 'undone' : 'redone') + ' right now (an Edit Mesh session is open?). Nothing was changed.' };
	return {
		[which === 'undo' ? 'undone' : 'redone']: done.map((r) => ({ id: r.id, what: r.what, by: r.by })),
		count: done.length,
		...(done.length < checked.steps.length || refused ? { note: (done.length < checked.steps.length ? 'Only ' + done.length + ' of ' + checked.steps.length + ' went. ' : '') + (refused ?? '') } : {}),
		undoCount: get(undoStack).length,
		redoCount: redoSteps().length
	};
}
