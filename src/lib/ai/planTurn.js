// Roadmap 102b (scout row 12) — PLAN FIRST, AND A WHOLE TURN IS ONE UNDO. The stateful half (planCore.js is the pure one).
//
//   history {action: "plan", plan: {request, add, change, hide, delete, clear, shots}}
//        a card in THIS tab reads the plan as one sentence: OK / Change / No (personAsk: never relayed, never applied
//        without the press). The answer comes back the confirmGate way: {needsConfirm, confirmId} then a call with
//        {confirmId, wait}. delete / hide are uuids: the card shows the scene's own names and counts for them.
//   OK   opens a TURN for this caller: a named checkpoint "Before: <request>" (the recorder's own, so it takes back only
//        this caller's calls and a second peer's edits stay), and the press for the removals the plan LISTS: those
//        objects, each once, clear once, for PLAN_COVER_MS.
//   history {action: "undo"} (no count, a turn open) takes back the whole turn: the checkpoint's restore, all or nothing (with other
//        people here the host is asked first, as for any restore).
//
// The tier rule (roadmap 110, claude:9): an agent removes at most PLAN_DELETE_N objects on its own word between two
// presses of the person. Removed = deleted (delete_objects, with everything inside each object) or taken out of view
// (update_objects: hidden, shrunk to nothing, moved far away); the count adds up over this caller's calls. Past it, and
// for clear_scene, the call asks on its own card unless an OK'd plan lists those objects. On an agent page the press is
// the HOST's alone. Feature unused = nothing changes for any other call.

import { get } from 'svelte/store';
import { askPerson } from './personAsk.js';
import { ownerOf } from '../agent/confirmCore.js';
import { normalizePlan, planSentence, planSummary, turnName, pressNeeded, deleteUuids, treeCount, outOfSight, PLAN_DELETE_N, PLAN_COVER_MS, PLAN_NAMES_MAX } from '../agent/planCore.js';
import { objectsGroup } from '../../stores/sceneStore';
import { agentRequested } from '../agent/agentMode.js';
import { sessionHost } from '../connectionState';
import { sayTool } from '../agent/toolFamilies.js'; // result-hints-profile

/** a turn can be taken back whole for this long after its OK (its press for removals ends sooner: PLAN_COVER_MS) */
export const TURN_TTL_MS = 30 * 60 * 1000;

/**
 * owner -> the open turn. `del` / `hide`: the listed objects the OK still covers (each leaves the set when used);
 * `clear`: the one clear it covers.
 * `sizes`: how many objects each listed one held when the person said OK (the card's count): one that has GROWN since
 * (others moved inside it) is no longer what they agreed to.
 * @type {Map<string, {plan: import('../agent/planCore.js').Plan, name: string, del: Set<string>, hide: Set<string>, sizes: Map<string, number>, clear: boolean, at: number, sentence: string}>}
 */
const turns = new Map();
/** the confirmIds plan questions gave (a confirmId call to history reads the plan's answer only for these) @type {Set<string>} */
const planAsks = new Set();
/** the confirmIds the removal cards gave (another question of the same tool, e.g. a "scene" row's, is not ours) @type {Set<string>} */
const pressAsks = new Set();
/** owner -> objects removed on the agent's own word since the person last pressed @type {Map<string, number>} */
const gone = new Map();
const debug = { planned: 0, ok: 0, change: 0, no: 0, gated: 0, covered: 0, relayGranted: 0 };
/**
 * #870 x #866 (decided by claude:2, 7 Dec): on an agent page a relayed removal the owner allowed once on #870's card
 * ("<agent> was asked by <asker> to delete 300 objects", Allow once / No) is that call's press: #866's card does not ask
 * again. ONLY when the one who allowed is the one pressGate asks now (the session's host); any other grant (a peer that
 * is not the host, a host that changed since) leaves #866's card to the host. One use, short-lived, and only for what
 * the card counted: a call that removes MORE now asks again.
 * call key -> {by: the peer who allowed, at, total: the objects the card counted}
 * @type {Map<string, {by: string, at: number, total: number}>}
 */
const relayGrants = new Map();
export const RELAY_GRANT_MS = 2 * 60 * 1000;
/** @param {string} tool @param {any} args */
const grantKey = (tool, args) => {
	try {
		return tool + '\n' + JSON.stringify(args ?? {});
	} catch {
		return null;
	}
};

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

/** is this history call a plan's (a new plan, or reading a plan question's answer)? @param {any} args */
export function isPlanCall(args) {
	if (!args || typeof args !== 'object') return false;
	if (args.plan !== undefined) return true;
	return args.confirmId !== undefined && planAsks.has(String(args.confirmId));
}

/**
 * The person's press, wherever the person is. In their own tab (the connector, the in-app assistant): a card here with
 * the question's own buttons (personAsk). On an agent page the person is the HOST: the confirm gate's relay
 * (agentconfirmreq, Allow / Deny, an older host reads it as before), sent to the host ONLY; no host = nobody to press,
 * refused.
 * @param {string} tool @param {any} args @param {{summary: string, prompt: string, choices: any[], apply: (v: string) => any, onAnswer?: (v: string) => void, destructive?: boolean}} q
 * @param {{by?: string, owner?: string}} [opts]
 */
async function askThePerson(tool, args, q, opts) {
	if (!agentRequested()) return askPerson(tool, args, { ...q, owner: opts?.owner });
	if (!get(sessionHost)) return { error: 'nobody can press OK here: this agent page is not in anyone\'s session. Nothing changed.' };
	const [{ gateScenewide }, { callerOf }] = await Promise.all([import('../agent/confirmGate.js'), import('../agent/confirmCore.js')]);
	// the host alone: an admin guest is not the person whose scene this is
	return gateScenewide('history', args, { summary: q.summary, apply: () => q.apply('ok') }, callerOf(opts) ?? undefined, { hostOnly: true });
}

/** the app's name on the card @param {{by?: string}} [opts] */
const whoOf = (opts) => String(opts?.by || 'The assistant').slice(0, 40);

/**
 * history {plan}: show the plan on the person's screen, or read their answer.
 * @param {any} args @param {{by?: string, owner?: string}} [opts]
 */
export async function planTool(args, opts) {
	const owner = opts?.owner;
	const reading = args.confirmId !== undefined && planAsks.has(String(args.confirmId));
	const plan = reading ? null : normalizePlan(args.plan, { lookup: lookupObject, objects: sceneCount() });
	if (plan && 'error' in plan) return { error: plan.error };
	const sentence = plan ? planSentence(plan, whoOf(opts)) : '';
	if (plan) debug.planned++;
	const r = await askThePerson('history', reading ? { confirmId: args.confirmId, wait: args.wait } : { plan: args.plan }, {
		// the host's relayed card reads "<app> wants to <summary>", cut at 160 characters: what goes stands first
		summary: plan ? planSummary(plan) : '',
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
			const sizes = new Map([...plan.delete.uuids, ...plan.hide.uuids].map((u) => [u, lookupObject(u)?.count ?? 0]));
			turns.set(ownerOf(owner), { plan, name, del: new Set(plan.delete.uuids), hide: new Set(plan.hide.uuids), sizes, clear: plan.clear, at: Date.now(), sentence });
			// the OK is the press for what the plan LISTS, nothing more: what this caller already removed on its own
			// word still counts (else an OK for "add one tree" would hand it ten more removals)
			return {
				ok: true,
				status: 'ok',
				turn: name,
				plan: sentence,
				note: 'The person said OK. Go ahead. ' + sayTool('history') + ' {action: "undo"} (no count) now takes back this whole turn' + (plan.clear || plan.delete.count || plan.hide.count ? '; what this plan lists to delete or hide needs no second press for ' + PLAN_COVER_MS / 60000 + ' minutes' : '') + '.'
			};
		}
	}, opts);
	if (r && typeof r.confirmId === 'string') planAsks.add(r.confirmId);
	return r && typeof r === 'object' && r.needsConfirm ? { ...r, plan: sentence || undefined, say: sentence || undefined } : r;
}

/**
 * history with no count while a turn is open: the whole turn. It goes back the way ANY checkpoint does (`restore` is
 * the checkpoint tool's own restore: with other people here the host is asked first), never by a shorter road.
 * @param {any} args the call's own (`confirmId` / `wait` read the host's answer)
 * @param {{owner?: string} | undefined} opts
 * @param {(args: {restore: string, confirmId?: any, wait?: any}) => Promise<any>} restore
 * @returns {Promise<any | null>} null = no turn
 */
export async function undoTurn(args, opts, restore) {
	const t = turnOf(opts?.owner);
	if (!t) return null;
	const r = await restore({ restore: t.name, ...(args?.confirmId !== undefined ? { confirmId: args.confirmId, wait: args.wait } : {}) });
	// taken back: the turn is over, and so is its press
	if (r && typeof r === 'object' && !r.error && !r.needsConfirm) turns.delete(ownerOf(opts?.owner));
	return r && typeof r === 'object' ? { ...r, turn: t.name } : r;
}

/** top-level objects in the scene now */
function sceneCount() {
	/** @type {any} */
	const g = get(objectsGroup);
	return g ? g.children.length : 0;
}

/** @param {string} uuid @returns {any} the scene's object, or null */
function objectOf(uuid) {
	/** @type {any} */
	const g = get(objectsGroup);
	const o = g && typeof g.getObjectByProperty === 'function' ? g.getObjectByProperty('uuid', uuid) : null;
	return o && o !== g ? o : null;
}

/** the scene's own name and count for a uuid (the plan card's words) @param {string} uuid */
function lookupObject(uuid) {
	const o = objectOf(uuid);
	return o ? { name: String(o.name || o.type || 'object'), count: treeCount(o) } : null;
}

/** @typedef {{uuid: string, name: string, count: number}} Root */

/** drop a root that sits inside another listed one (it is counted there) @param {any[]} objects @returns {Root[]} */
function roots(objects) {
	const set = new Set(objects);
	return objects
		.filter((o) => {
			for (let p = o.parent; p; p = p.parent) if (set.has(p)) return false;
			return true;
		})
		.map((o) => ({ uuid: String(o.uuid), name: String(o.name || o.type || 'object'), count: treeCount(o) }));
}

/**
 * What a call would remove, read from the SCENE (never from the call's own words).
 * @param {string} tool @param {any} args @returns {{kind: 'clear' | 'delete' | 'hide', roots: Root[], how?: string} | null}
 */
function effectOf(tool, args) {
	if (tool === 'clear_scene') {
		const n = sceneCount();
		return n ? { kind: 'clear', roots: [{ uuid: '', name: '', count: n }] } : null;
	}
	if (tool === 'delete_objects') {
		const found = roots(deleteUuids(args).map(objectOf).filter(Boolean));
		return found.length ? { kind: 'delete', roots: found } : null;
	}
	if (tool === 'update_objects') {
		/** @type {Map<any, string>} */
		const out = new Map();
		for (const u of Array.isArray(args?.updates) ? args.updates : []) {
			const o = typeof u?.uuid === 'string' ? objectOf(u.uuid) : null;
			if (!o) continue;
			const how = outOfSight(u, { visible: o.visible !== false, scale: o.scale ? [o.scale.x, o.scale.y, o.scale.z] : [1, 1, 1], position: o.position ? [o.position.x, o.position.y, o.position.z] : [0, 0, 0] });
			if (how) out.set(o, how);
		}
		const hows = new Set(out.values());
		return out.size ? { kind: 'hide', roots: roots([...out.keys()]), how: hows.size === 1 && hows.has('hidden') ? '' : 'moved far away or shrunk to nothing' } : null;
	}
	return null;
}

/**
 * #870's card names the size: what a relayed removal would take away, counted like #866's card (what is inside each
 * counts). '' = nothing to count (the card keeps its plain words).
 * @param {string} tool @param {any} args
 */
export function relayRemoveWords(tool, args) {
	const fx = tool === 'clear_scene' || tool === 'delete_objects' ? effectOf(tool, args) : null;
	if (!fx) return '';
	const n = fx.roots.reduce((sum, r) => sum + r.count, 0);
	const objects = n + ' object' + (n === 1 ? '' : 's');
	return fx.kind === 'clear' ? 'clear the whole scene (' + objects + ')' : 'delete ' + objects;
}

/**
 * The owner pressed Allow once on #870's card for this call: `by` = the peer who answered (askRelayOwner asks the
 * session's host only). @param {string} tool @param {any} args @param {string} by
 */
export function grantRelayPress(tool, args, by) {
	const k = grantKey(tool, args);
	if (!k || !by) return;
	const total = effectOf(tool, args)?.roots.reduce((sum, r) => sum + r.count, 0) ?? 0;
	relayGrants.set(k, { by, at: Date.now(), total });
}

/** a grant this press may use (taken: one use) @param {string} tool @param {any} args @param {number} total */
function takeRelayGrant(tool, args, total) {
	const k = grantKey(tool, args);
	const g = k ? relayGrants.get(k) : undefined;
	if (!k || !g) return false;
	relayGrants.delete(k);
	if (Date.now() - g.at > RELAY_GRANT_MS) return false;
	// the guard: only the one pressGate would ask now; a grant from anyone else is not the host's press
	if (!agentRequested() || g.by !== get(sessionHost)) return false;
	return total <= g.total;
}

/** "3 objects (Roof, Door and 1 more)" @param {Root[]} list */
function rootWords(list) {
	const n = list.reduce((sum, r) => sum + r.count, 0);
	const names = list.map((r) => r.name).filter(Boolean).slice(0, PLAN_NAMES_MAX);
	const more = n - names.length;
	return n + ' object' + (n === 1 ? '' : 's') + (names.length ? ' (' + names.join(', ') + (more > 0 ? ' and ' + more + ' more' : '') + ')' : '');
}

/**
 * clear_scene, delete_objects and an update_objects that takes objects out of view: the person's press first, once this
 * caller's own word has removed PLAN_DELETE_N. null = run it now (within what its own word may remove, or an OK'd plan
 * lists these objects); else the answer to return (a card was shown; `run` is applied at the press, inside the confirmId
 * call, with the arguments the card was shown for).
 * @param {string} tool @param {any} args @param {{by?: string, owner?: string} | undefined} opts @param {() => Promise<any>} run
 * @param {any} [seen] the same call as the tool will READ it (update_objects: body units turned into metres); default `args`
 * @returns {Promise<any | null>}
 */
export async function pressGate(tool, args, opts, run, seen = args) {
	const key = ownerOf(opts?.owner);
	const asked = args?.confirmId !== undefined && args?.confirmId !== null && args?.confirmId !== '';
	if (asked && pressAsks.has(String(args.confirmId)))
		return askThePerson(tool, { confirmId: args.confirmId, wait: args.wait }, { summary: '', prompt: '', choices: [], apply: () => ({ error: 'that question is gone: call again without confirmId' }) }, opts);
	// a confirmId that is not ours: update_objects has a second question (a "scene" row's own, read by the tool), so
	// the call goes on, but THROUGH this gate: an unknown confirmId is never a way round the press
	if (asked && tool !== 'update_objects') return { error: 'no question "' + String(args.confirmId).slice(0, 40) + '" is open for ' + tool + ': call again without confirmId to ask again' };
	const fx = effectOf(tool, seen);
	if (!fx) return null;
	const t = turnOf(opts?.owner);
	const cover = t && Date.now() - t.at <= PLAN_COVER_MS ? t : null;
	const listed = fx.kind === 'clear' ? null : fx.kind === 'delete' ? cover?.del : cover?.hide;
	// a plan that lists an object to delete also covers hiding it (the lesser of the two)
	// ...and only as the person saw it: a listed object that holds more now than at the OK is not covered
	const asSeen = (/** @type {Root} */ r) => r.count <= (cover?.sizes.get(r.uuid) ?? 0);
	const open = fx.kind === 'clear' ? (cover?.clear ? [] : fx.roots) : fx.roots.filter((r) => !((listed?.has(r.uuid) || (fx.kind === 'hide' && cover?.del.has(r.uuid))) && asSeen(r)));
	const use = () => {
		if (!cover) return;
		if (fx.kind === 'clear') cover.clear = false;
		else if (fx.kind === 'delete') for (const r of fx.roots) cover.del.delete(r.uuid);
		else for (const r of fx.roots) cover.hide.delete(r.uuid);
	};
	const n = open.reduce((sum, r) => sum + r.count, 0);
	const before = gone.get(key) ?? 0;
	if (!pressNeeded(tool, n, before)) {
		if (open.length < fx.roots.length || (fx.kind === 'clear' && !n)) debug.covered++;
		use();
		if (n) gone.set(key, before + n);
		return null;
	}
	const total = fx.roots.reduce((sum, r) => sum + r.count, 0); // what the card says goes
	// #870 x #866: the host already pressed Allow once for this relayed call (its card named the size)
	if (!asked && takeRelayGrant(tool, seen, total)) {
		debug.relayGranted++;
		gone.set(key, 0);
		use();
		return null;
	}
	debug.gated++;
	const verb = fx.kind === 'hide' ? 'hide' : 'delete';
	const what = fx.kind === 'clear' ? 'clear the scene (' + n + ' object' + (n === 1 ? '' : 's') + ')' : verb + ' ' + rootWords(fx.roots) + (fx.how ? ': ' + fx.how : '');
	// asked as a NEW question (a confirmId that is not ours is not this card's)
	const r = await askThePerson(tool, asked ? { ...args, confirmId: undefined, wait: undefined } : args, {
		summary: what + (before ? ', after ' + before + ' already removed' : ''),
		// ai-trust-toast: a removal past the count still asks under "Allow everything" (Bypass answers it)
		destructive: true,
		prompt: whoOf(opts) + ' wants to ' + what + '.' + (before ? ' It has already removed ' + before + '.' : '') + ' Only you can allow this.',
		choices: [
			{ label: fx.kind === 'clear' ? 'Clear' : fx.kind === 'hide' ? 'Hide' : 'Delete', value: 'yes' },
			{ label: 'Cancel', value: 'cancel', cancel: true }
		],
		apply: () => {
			// the press is for what the card said: if the call would remove MORE now (objects moved inside a listed one
			// while the card was open), nothing runs and the person is asked again
			const now = effectOf(tool, seen)?.roots.reduce((sum, r) => sum + r.count, 0) ?? 0;
			if (now > total) return { error: 'the scene changed while the person was asked (' + total + ' object' + (total === 1 ? '' : 's') + ' then, ' + now + ' now): nothing changed. Call again without confirmId to ask again.' };
			// the person pressed: this call runs, and the count of what went on the agent's own word starts again
			gone.set(key, 0);
			use();
			return run();
		}
	}, opts);
	if (r && typeof r.confirmId === 'string') pressAsks.add(r.confirmId);
	return r;
}

/** the words the tool descriptions use */
/**
 * 67 S3: an AI's press of a scene panel button would remove n objects (counted by effect, the runner's count). Within
 * what this caller's own word may still remove: counted, true. Past it: false, nothing counted (the person presses
 * it themselves). An OK'd plan does not cover a press: its uuids were never shown for one.
 * @param {string | undefined} owner @param {number} n
 */
export function spendPanelRemoval(owner, n) {
	const key = ownerOf(owner);
	const before = gone.get(key) ?? 0;
	if (pressNeeded('delete_objects', n, before)) return false;
	if (n > 0) gone.set(key, before + n);
	return true;
}

export const PLAN_RULE_WORDS =
	'Removing more than ' + PLAN_DELETE_N + ' objects in all (delete, hide, scale 0, move far away; what is inside each counts), and clear_scene, ask the person first (on an agent page, the host)';
/** the same, for the tools that ask (how to read the answer is in the needsConfirm answer itself, and in history's text) */
export const PRESS_WORDS = 'the person is asked first (on an agent page, the host)';

/** unit / e2e */
export function planTurnDebug() {
	return { ...debug, turns: [...turns].map(([owner, t]) => ({ owner, name: t.name, deleteLeft: t.del.size, hideLeft: t.hide.size, clear: t.clear })), gone: Object.fromEntries(gone) };
}
export function planTurnResetForTest() {
	turns.clear();
	planAsks.clear();
	pressAsks.clear();
	gone.clear();
	relayGrants.clear();
	for (const k of Object.keys(debug)) /** @type {any} */ (debug)[k] = 0;
}
