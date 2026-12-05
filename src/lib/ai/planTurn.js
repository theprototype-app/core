// Roadmap 102b (scout row 12) — PLAN FIRST, AND A WHOLE TURN IS ONE UNDO. The stateful half (planCore.js is the pure one).
//
//   undo_last {plan: {request, add, change, delete, clear, shots}}
//        a card in THIS tab reads the plan as one sentence: OK / Change / No (personAsk: never relayed, never applied
//        without the press). The answer comes back the confirmGate way: {needsConfirm, confirmId} then a call with
//        {confirmId, wait}.
//   OK   opens a TURN for this caller: a named checkpoint "Before: <request>" (the recorder's own, so it takes back only
//        this caller's calls and a second peer's edits stay), and the plan's delete budget / clear.
//   undo_last (no count, a turn open) takes back the whole turn: the checkpoint's restore, all or nothing.
//
// The tier rule (roadmap 110, claude:9): clear_scene and a delete_objects of more than PLAN_DELETE_N objects never run on
// the AI's own `confirm: true`. An OK'd plan that lists them is the person's press; without one the call asks on its own
// card (Delete / Cancel). Feature unused = nothing changes for any other call.

import { get } from 'svelte/store';
import { askPerson } from './personAsk.js';
import { ownerOf } from '../agent/confirmCore.js';
import { normalizePlan, planSentence, turnName, pressNeeded, planCovers, PLAN_DELETE_N } from '../agent/planCore.js';
import { objectsGroup } from '../../stores/sceneStore';
import { agentRequested } from '../agent/agentMode.js';
import { sessionHost } from '../connectionState';

/** a turn lives at most this long after its OK (a forgotten turn never lends its OK to a later delete) */
export const TURN_TTL_MS = 30 * 60 * 1000;

/** owner -> the open turn @type {Map<string, {plan: import('../agent/planCore.js').Plan, name: string, deleteLeft: number, at: number, sentence: string}>} */
const turns = new Map();
/** the confirmIds plan questions gave (a confirmId call to undo_last reads the plan's answer only for these) @type {Set<string>} */
const planAsks = new Set();
const debug = { planned: 0, ok: 0, change: 0, no: 0, gated: 0, covered: 0 };

/** @param {string | undefined} owner */
function turnOf(owner) {
	const t = turns.get(ownerOf(owner));
	if (t && Date.now() - t.at > TURN_TTL_MS) {
		turns.delete(ownerOf(owner));
		return null;
	}
	return t ?? null;
}

/** the open turn's name for this caller, or '' @param {string | undefined} owner */
export function openTurnName(owner) {
	return turnOf(owner)?.name ?? '';
}

/** is this undo_last call a plan's (a new plan, or reading a plan question's answer)? @param {any} args */
export function isPlanCall(args) {
	if (!args || typeof args !== 'object') return false;
	if (args.plan !== undefined) return true;
	return args.confirmId !== undefined && planAsks.has(String(args.confirmId));
}

/**
 * The person's press, wherever the person is. In their own tab (the connector, the in-app assistant): a card here with
 * the question's own buttons (personAsk). On an agent page the person is the HOST: the confirm gate's relay
 * (agentconfirmreq, Allow / Deny, an older host reads it as before); no host = nobody to press, refused.
 * @param {string} tool @param {any} args @param {{summary: string, prompt: string, choices: any[], apply: (v: string) => any, onAnswer?: (v: string) => void}} q
 * @param {{by?: string, owner?: string}} [opts]
 */
async function askThePerson(tool, args, q, opts) {
	if (!agentRequested()) return askPerson(tool, args, { ...q, owner: opts?.owner });
	if (!get(sessionHost)) return { error: 'nobody can press OK here: this agent page is not in anyone\'s session. Nothing changed.' };
	const [{ gateScenewide }, { callerOf }] = await Promise.all([import('../agent/confirmGate.js'), import('../agent/confirmCore.js')]);
	return gateScenewide('undo_last', args, { summary: q.summary, apply: () => q.apply('ok') }, callerOf(opts) ?? undefined);
}

/** the app's name on the card @param {{by?: string}} [opts] */
const whoOf = (opts) => String(opts?.by || 'The assistant').slice(0, 40);

/**
 * undo_last {plan}: show the plan on the person's screen, or read their answer.
 * @param {any} args @param {{by?: string, owner?: string}} [opts]
 */
export async function planTool(args, opts) {
	const owner = opts?.owner;
	const reading = args.confirmId !== undefined && planAsks.has(String(args.confirmId));
	const plan = reading ? null : normalizePlan(args.plan);
	if (plan && 'error' in plan) return { error: plan.error };
	const sentence = plan ? planSentence(plan, whoOf(opts)) : '';
	if (plan) debug.planned++;
	const r = await askThePerson('undo_last', reading ? { confirmId: args.confirmId, wait: args.wait } : { plan: args.plan }, {
		// the host's relayed card reads "<app> wants to <summary>"
		summary: plan ? sentence.replace(/^.*? plans, for (".*?"), to /, 'do this for $1: ') : '',
		prompt: sentence,
		choices: [
			{ label: 'OK', value: 'ok' },
			{ label: 'Change', value: 'change' },
			{ label: 'No', value: 'no', cancel: true }
		],
		onAnswer: (v) => {
			if (v === 'ok') debug.ok++;
			else if (v === 'change') debug.change++;
			else debug.no++;
		},
		apply: async (value) => {
			if (value === 'change') return { change: true, status: 'change', note: 'The person wants the plan changed: ask them what to change, then send the new plan. Nothing changed.' };
			if (!plan) return { error: 'that plan is gone: send it again' };
			const name = turnName(plan);
			const { saveCheckpoint, recordingThisCall } = await import('$lib/agentLogRecorder.js');
			// the in-app assistant has no recorder: its turn is already one undo step per prompt
			if (recordingThisCall(owner)) await saveCheckpoint(name, owner);
			turns.set(ownerOf(owner), { plan, name, deleteLeft: plan.delete.count, at: Date.now(), sentence });
			return {
				ok: true,
				status: 'ok',
				turn: name,
				plan: sentence,
				note: 'The person said OK. Go ahead. undo_last (no count) now takes back this whole turn' + (plan.clear || plan.delete.count ? '; the deletes in this plan need no second press' : '') + '.'
			};
		}
	}, opts);
	if (r && typeof r.confirmId === 'string') planAsks.add(r.confirmId);
	return r && typeof r === 'object' && r.needsConfirm ? { ...r, plan: sentence || undefined, say: sentence || undefined } : r;
}

/** undo_last with no count while a turn is open: the whole turn @param {{owner?: string}} [opts] @returns {Promise<any | null>} null = no turn */
export async function undoTurn(opts) {
	const t = turnOf(opts?.owner);
	if (!t) return null;
	const recorder = await import('$lib/agentLogRecorder.js');
	if (!recorder.recordingThisCall(opts?.owner)) return null;
	const r = await recorder.restoreCheckpoint(t.name, opts?.owner);
	if (!r?.error) turns.delete(ownerOf(opts?.owner));
	return { ...r, turn: t.name };
}

/** top-level objects in the scene now */
function sceneCount() {
	/** @type {any} */
	const g = get(objectsGroup);
	return g ? g.children.length : 0;
}

/**
 * clear_scene / a big delete_objects: the person's press first. null = run it now (nothing to ask, or an OK'd plan
 * covers it); else the answer to return (a card was shown; `run` is applied at the press, inside the confirmId call).
 * @param {string} tool @param {any} args @param {{by?: string, owner?: string} | undefined} opts @param {() => Promise<any>} run
 * @returns {Promise<any | null>}
 */
export async function pressGate(tool, args, opts, run) {
	const reading = args?.confirmId !== undefined && args?.confirmId !== null && args?.confirmId !== '';
	if (!reading) {
		const n = pressNeeded(tool, args, sceneCount());
		if (!n) return null;
		const t = turnOf(opts?.owner);
		const c = planCovers(t, tool, n);
		if (t && c.covered) {
			t.deleteLeft = c.deleteLeft;
			debug.covered++;
			return null;
		}
		debug.gated++;
	}
	const n = tool === 'clear_scene' ? sceneCount() : pressNeeded(tool, args, 0);
	const what = tool === 'clear_scene' ? 'clear the scene (' + n + ' object' + (n === 1 ? '' : 's') + ')' : 'delete ' + n + ' objects';
	return askThePerson(tool, args, {
		summary: what,
		prompt: whoOf(opts) + ' wants to ' + what + '. Only you can allow a delete this big.',
		choices: [
			{ label: tool === 'clear_scene' ? 'Clear' : 'Delete', value: 'yes' },
			{ label: 'Cancel', value: 'cancel', cancel: true }
		],
		apply: () => run()
	}, opts);
}

/** the words the tool descriptions use */
export const PLAN_RULE_WORDS = 'clear_scene, and delete_objects of more than ' + PLAN_DELETE_N + ' objects, run only after the person\'s press in the tab';

/** unit / e2e */
export function planTurnDebug() {
	return { ...debug, turns: [...turns].map(([owner, t]) => ({ owner, name: t.name, deleteLeft: t.deleteLeft })) };
}
export function planTurnResetForTest() {
	turns.clear();
	planAsks.clear();
	for (const k of Object.keys(debug)) /** @type {any} */ (debug)[k] = 0;
}
