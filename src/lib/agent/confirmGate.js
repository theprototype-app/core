// Roadmap 85 (rule 7) — the Allow / Deny question for scene-wide look changes (policy in confirmCore.js).
// Reusable: 85-scene's environment tools call `gateScenewide` the same way.
//
//   first call           nothing changes; the host (or an admin) gets a prompt; the tool returns
//                        {needsConfirm: true, confirmId, summary}
//   call with confirmId  {pending} / an error when denied or expired / ALLOWED: the change runs HERE,
//                        inside this call, so it is one undo step, one A8 line and returns the ids
//
// Two small messages, lazily loaded by peerHandler (the hostRelay shape):
//   agentconfirmreq  asker -> host/admins  {id, tool, summary}
//   agentconfirmans  host/admin -> asker   {id, allow, error?, busy?}   the first answer from someone asked wins

import { sayRevoked, onRevoked } from '../tabRevokes.js';
import { get } from 'svelte/store';
import { peers, userdata, showToast, notificationActions, showAskToast, withdrawAskToast } from '../../stores/appStore.js';
import { armActions } from '../askArm.js';
import { rolesInfo } from '$lib/cloudHooks';
import { sessionHost } from '$lib/connectionState';
import { isAgentPeer, inviteIdOf, invites, admittedAgent, admittedInviteOf, noteAdmittedLeft } from '$lib/inviteStore';
import { writable } from 'svelte/store';
import { createTrust, TRUST_WORDS, TRUST_DURATIONS } from './trustCore.js';
import { registerDebugHook } from '$lib/debugHookRegistry.js';
import { agentRequested } from './agentMode.js';
import { connectorState } from '$lib/connector/connectorStore.js';

/** 89: the AI app whose call asks ("Claude" until the Worker names another): the call's OWN app; the tab-wide name only
 * when a connector call came without one @param {{who?: string}} caller */
const whoAsks = (caller) => caller.who || get(connectorState).who || 'Claude';
import { confirmRoute, confirmTargets, askRefusal, ASK_FULL, cleanSummary, CONFIRM_TTL_MS, CONFIRM_MAX_WAIT_S, lookKindOf, askKey, cleanWho, LOOK_KIND_WORDS, ownerOf, questionId, PROGRAM_TOOL, programSummary, programText } from './confirmCore.js';
import { peerHas } from '../wireProto.js';
/** @typedef {{connector: boolean, owner: string, who?: string}} Caller who a gated call is (confirmCore callerOf: its own options) */
import * as grants from '$lib/ai/showGrants.js';
import { levelAnswer } from '$lib/ai/trustLevel.js';
import { trustToastChoice, trustNote, answeredToast } from '$lib/ai/trustToast.js';
import { ownerPictureAsk } from '$lib/ai/referenceAsk.js'; // 110: the owner's half of a reference image's picture question
import { together3On, TOGETHER3_WORDS } from '$lib/ai/together3.js'; // owner Q6a: an invited agent's Chat question
import { sendToPeer } from '../wire/send.js';
import { whileAsking } from '../askWait.js';

/** 107b G1: how long a guest's first call waits for the host's tab to answer by itself (a host-side "This session").
 * The wait ends the moment the answer lands, so only a host with no grant (a person must answer) costs the whole of it;
 * 1 s measured too short between two throttled tabs (e2e: the host answered with no card, the reply came later). */
const QUICK_ANSWER_MS = 3000;
/** an app with a name we can store an Always for (not "An AI app", which the Worker could not name) @param {string} who */
const namedApp = (who) => !/^(an )?ai app$/i.test(String(who).trim());

/**
 * @typedef {{id: string, tool: string, askedAs?: string, summary: string, status: 'pending'|'allowed'|'denied'|'busy'|'expired'|'dismissed'|'applied', entry?: string,
 *   reason?: string, targets: Set<string>, apply: (call?: any) => Promise<any> | any, result?: any, at: number, waiters: (() => void)[],
 *   app?: string, key?: string, grant?: string, remote?: boolean, owner: string, about?: string, note?: string, spent?: boolean}} Ask `about` (110): the one
 *   thing an owner question is about (peer + reference), so its confirmId answers nothing else; `note`: its own pending words. `owner`: the identity of the call that asked (a
 *   connector call's own connection, else this tab's assistant / agent page): only a call of the same owner reads it
 */
/** this page's open questions @type {Map<string, Ask>} */
const asks = new Map();
/** whose question `id` is (undefined: no such question) @param {unknown} id @returns {string | undefined} */
export const gateQuestionOwner = (id) => asks.get(String(id))?.owner;
/** after a No to a program, its app asks for no other one this long */
const PROGRAM_PAUSE_MS = 20_000;
/** app (or, on the host, `peer:` + the asking peer) -> when the person last said No to its program @type {Map<string, number>} */
const refusedPrograms = new Map();
/** host side: the peers whose program question is open here @type {Set<string>} */
const programPeers = new Set();
/** seconds this app or peer still waits after a No @param {string} key */
const programPause = (key) => Math.ceil(((refusedPrograms.get(key) ?? 0) + PROGRAM_PAUSE_MS - Date.now()) / 1000);
/** an app by its name, so a second connection of it does not ask past a No @param {string} who @param {string} owner */
const programApp = (who, owner) => (namedApp(who) ? 'app:' + who.trim().toLowerCase() : owner);
/** host side: asker -> how many prompts of theirs are showing @type {Map<string, number>} */
const showing = new Map();

/** @type {() => boolean | {who?: string, owner?: string} | null} the connector call running now — its own context ({who,
 * owner}), or nothing (connector.js sets it; `true` = a connector call without an app name, as before) */
let connectorCall = () => false;
/** @param {() => boolean | {who?: string, owner?: string} | null} fn */
export function setConnectorCallProbe(fn) {
	connectorCall = fn;
}

/** a gated call that did not say who it is (a caller not threaded through): the running connector call's context, as
 * before. Every tool path passes its own caller; this is only the fallback @returns {Caller} */
const probeCaller = () => {
	const call = connectorCall();
	if (!call) return { connector: false, owner: ownerOf(null) };
	const c = typeof call === 'object' ? call : {};
	return { connector: true, owner: typeof c.owner === 'string' && c.owner ? c.owner : 'connector:', ...(typeof c.who === 'string' && c.who ? { who: c.who } : {}) };
};
/** 108 M2: which app a call is, for per-app pacing: the call's own caller (1.88.1: never a page-wide name), else
 * the running connector call's context, an agent page, or the in-app assistant @param {Caller} [caller] */
export function callerApp(caller) {
	const c = caller ?? probeCaller();
	return c.connector ? 'connector:' + (c.who || c.owner || '') : agentRequested() ? 'agent' : 'assistant';
}

/** @param {string} peerId @param {any} msg @returns {boolean} */
function sendTo(peerId, msg) {
	/** @type {any} */
	const peer = get(peers);
	const conn = peer?.connections?.[peerId];
	if (!conn || !conn.open) return false;
	try {
		sendToPeer(conn, msg);
		return true;
	} catch {
		return false;
	}
}

/** @param {string} peerId */
function nameOf(peerId) {
	const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((u) => Array.isArray(u) && u[0] === peerId);
	return row?.[1] ? String(row[1]) : String(peerId).toUpperCase();
}

/** a decision card's name for a peer: its chosen name, or its id when it has none @param {string} peerId */
export function cardName(peerId) {
	const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((u) => Array.isArray(u) && u[0] === peerId);
	return row?.[1] ? String(row[1]) : String(peerId).toUpperCase();
}

/** a decision card's muted second line for a named peer: its short id, since names are self-chosen and two peers
 * may share one ('' for a peer with no name: its id is the name already) @param {string} peerId */
export function cardCode(peerId) {
	const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((u) => Array.isArray(u) && u[0] === peerId);
	return row?.[1] ? String(peerId).slice(0, 6).toUpperCase() : '';
}

/** the row's status, after expiry @param {Ask} ask */
function statusOf(ask) {
	if (ask.status !== 'pending') return ask.status;
	// 1.92.1 (4): a question asked in THIS tab waits for the person: its buttons stay in the notification history until
	// one is pressed, so it is open until then, or until the history is cleared without a press (dismissed). It used to
	// expire after CONFIRM_TTL_MS while its card could still be answered, and a late Allow did nothing
	if (ask.entry) {
		if (!(ask.entry in get(notificationActions))) settle(ask, 'dismissed');
		return ask.status;
	}
	if (Date.now() - ask.at > CONFIRM_TTL_MS) settle(ask, 'expired');
	return ask.status;
}

/** 1.92.1 (4): seconds left before a question with a life of its own (a host's or a reference owner's answer)
 * expires; undefined = it waits until answered or dismissed @param {Ask} ask @param {number} now */
const expiresIn = (ask, now) => (ask.entry ? undefined : Math.max(0, Math.round((ask.at + CONFIRM_TTL_MS - now) / 1000)));

/** @param {Ask} ask @param {Ask['status']} status @param {string} [reason] */
function settle(ask, status, reason) {
	if (ask.status !== 'pending') return;
	ask.status = status;
	if (status === 'denied' && ask.tool === PROGRAM_TOOL) refusedPrograms.set(ask.app ?? ask.owner, Date.now());
	if (reason) ask.reason = reason;
	for (const wake of ask.waiters.splice(0)) wake();
}

/** the names a set_sky question goes by when it carries more than the sky, and that part in words */
const OWN_QUESTION = /** @type {Record<string, string>} */ Object.assign(Object.create(null), { set_wind: 'wind', set_rain: 'rain', set_storm: 'a storm' }); // no prototype: a peer names the tool

/** @param {string} tool */
const whyAsked = (tool) =>
	OWN_QUESTION[tool] ? 'a call that carries ' + OWN_QUESTION[tool] + ' is asked on its own, by design: This session or Always given for the sky does not cover it, only the person\'s Allow everything does (sky, fog or exposure without it go in a call of their own)' : tool === 'history' ? 'going back to a checkpoint undoes work other people can see' : tool === PROGRAM_TOOL ? 'this runs a program you wrote' : 'this changes the whole scene\'s look';

/** what a call answers while nothing has run @param {Ask} ask */
function pendingResult(ask) {
	if (ask.note) return { needsConfirm: true, status: 'pending', confirmId: ask.id, summary: ask.summary, note: ask.note + ' Call this tool again with the same arguments plus {"confirmId": "' + ask.id + '", "wait": 30} to get the answer.' };
	if (!ask.remote && ask.id.startsWith('c'))
		return {
			needsConfirm: true,
			status: 'pending',
			confirmId: ask.id,
			summary: ask.summary,
			note:
				'WAITING FOR THE PERSON. Nothing has changed yet: ' + whyAsked(ask.askedAs ?? ask.tool) + ', so the person was asked on their own screen' +
				(lookKindOf(ask.askedAs ?? ask.tool) ? ' (Allow / This session / Always / Deny)' : ' (Allow / Deny)') +
				'. Call this tool again with {"confirmId": "' +
				ask.id +
				'", "wait": 30} to get the answer: it applies the moment they allow it.'
		};
	return {
		needsConfirm: true,
		status: 'pending',
		confirmId: ask.id,
		summary: ask.summary,
		note:
			'WAITING FOR THE PERSON. Nothing has changed yet: ' +
			whyAsked(ask.askedAs ?? ask.tool) +
			', so the host was asked (Allow / Deny). Call this tool again with {"confirmId": "' +
			ask.id +
			'", "wait": 30} to get the answer: it applies the moment they press Allow.'
	};
}

/**
 * mcp-diorama2 (item 17) — the words a prompt opens with: a checkpoint restore is not a look change
 * @param {string} tool @param {string} summary
 */
export function askLine(tool, summary) {
	return tool === 'history' || tool === PROGRAM_TOOL ? ' wants to ' + summary : ' wants to change the whole scene: ' + summary + (OWN_QUESTION[tool] ? ' (an Always for the sky does not cover ' + OWN_QUESTION[tool] + ')' : '');
}

/** team-demo-fixes: the owner's card, short and plain: "Blender was asked by Builder to clear the whole scene."
 * @param {string} agent @param {string} asker @param {string} summary */
export function relayLine(agent, asker, summary) {
	return agent + ' was asked by ' + (asker || 'another agent') + ' to ' + summary + '. If you say No, it is not done.';
}

/** an allowed call's own result, saying so (an error from the change itself stays an error) @param {any} result @param {any} [extra] */
function withStatus(result, extra = {}) {
	if (!result || typeof result !== 'object' || Array.isArray(result)) return result;
	return { ...result, ...extra, status: 'allowed' };
}

/** 107b G1: the words an answer uses for a standing grant @param {string | undefined} grant */
function grantNote(grant) {
	if (grant === 'session') return { allowedFor: 'this session', note: 'Allowed without a question: the person allowed this kind of change for this session (Settings ▸ Privacy lists it, with Revoke).' };
	if (grant === 'always') return { allowedFor: 'always', note: 'Allowed without a question: the person allowed this kind of change Always on this device (Settings ▸ Privacy lists it, with Revoke).' };
	if (grant === 'host-session') return { allowedFor: 'this session', note: 'The host allowed this kind of change for this session.' };
	// settings-map-114: the host's answer named how long its yes stands (words only: the host decides every call)
	if (grant === 'host-task' || grant === 'host-hour') return { allowedFor: TRUST_WORDS.durations[grant.slice(5)], note: 'The host allowed this without a question for ' + TRUST_WORDS.durations[grant.slice(5)] + '; after that it asks again.' };
	return {};
}

/** 107b G1: an open question for the same call (same tool, same arguments) of the same owner, so a lost confirmId asks
 * nothing twice @param {string} key @param {string} owner */
function openAskFor(key, owner) {
	for (const ask of asks.values()) if (ask.key === key && ask.owner === owner && statusOf(ask) === 'pending') return ask;
	return null;
}

/**
 * 107b G1: the questions this tab has open for the caller's own calls (status lists them, so a lost confirmId is found
 * again); another owner's are never listed @param {string} [owner] the asking call's own identity
 * @returns {{confirmId: string, tool: string, summary: string, waitingFor: string, askedSecondsAgo: number, expiresInSeconds?: number}[]}
 */
export function openQuestions(owner) {
	const now = Date.now();
	const me = ownerOf(owner);
	return [...asks.values()]
		.filter((a) => a.owner === me && statusOf(a) === 'pending')
		.map((a) => {
			const left = expiresIn(a, now);
			return { confirmId: a.id, tool: a.tool, summary: a.summary, waitingFor: a.id.startsWith('r') ? 'the person who holds the reference image' : a.remote ? 'the host' : 'the person', askedSecondsAgo: Math.round((now - a.at) / 1000), ...(left !== undefined ? { expiresInSeconds: left } : {}) };
		});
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

/** a prompt in THIS tab @param {string} text @param {(allow: boolean) => void} answer @param {string} [no] the refusing button
 * @param {{label: string, action: () => void}[]} [more] buttons between Allow and the refusing one (107b G1)
 * @param {string} [sub] a second line under the text (1.93: the asking agent's card code)
 * @param {string} [yes] the allowing button (team-demo-fixes: 'Allow once')
 * @param {string} [holds] who waits on this card (agent-status-rows: the Activity tab's "waiting for you" row)
 * @param {string} [program] build_with_code: the program the question is about, shown on the card and in the bell's list */
function promptHere(text, answer, no = 'Deny', more = [], sub = '', yes = 'Allow', holds = '', program = '') {
	// the toast's buttons answer after a short wait and only to a real press (askArm.js)
	return showToast(
		text,
		armActions([
			{ label: yes, action: () => answer(true), ...(program ? { program: programText(program) } : {}) },
			...more,
			{ label: no, action: () => answer(false) }
		]),
		{ keep: true, sub, holds }
	);
}

/**
 * Run a scene-wide change through the question.
 * @param {string} tool @param {any} args the call's args (`confirmId`, `wait` are read here)
 * @param {{summary: string, apply: (call?: any) => Promise<any> | any, call?: any, program?: string, name?: string}} change `apply` runs at most once,
 *   given the `call` of the call that runs it (which is not the one that asked); `program` + `name`: PROGRAM_TOOL's
 * @param {Caller} [caller] who asks: the call's OWN identity (its tool options), so a connector call running beside it
 *   never lends its app, grants or questions to it (absent = the running connector call, as before)
 * @param {{hostOnly?: boolean, askAs?: string}} [only] `hostOnly` (roadmap 102b) = when the question is relayed, the host alone is asked (not the admins);
 *   `askAs` = the name the question goes by when this call does more than the tool's standing answers were given for
 *   (set_sky with a wind): a name with no look kind asks on every call, so an old Always never covers it
 * @returns {Promise<any>} the tool's result
 */
export async function gateScenewide(tool, args, change, caller, only) {
	const me = caller ?? probeCaller();
	const owner = me.owner;
	if (args?.confirmId !== undefined) {
		const ask = asks.get(String(args.confirmId));
		// another owner's question reads exactly as one that does not exist
		if (!ask || ask.tool !== tool || ask.owner !== owner) return { error: 'no question "' + String(args.confirmId).slice(0, 40) + '" is open for ' + tool };
		const wait = Number(args.wait);
		if (Number.isFinite(wait)) await waitFor(ask, Math.min(CONFIRM_MAX_WAIT_S, wait));
		const status = statusOf(ask);
		if (status === 'pending') return pendingResult(ask);
		if (status === 'denied') return { error: (ask.id.startsWith('d') ? 'the person said no' : ask.id.startsWith('r') ? 'the person who holds it did not allow it' : 'the host said no') + (ask.reason ? ': ' + ask.reason : '') + (ask.id.startsWith('r') ? ': no picture was sent' : ': nothing changed'), status: 'denied', denied: true };
		// not a No: the asked tab never showed it, because earlier questions are still open there
		if (status === 'busy') return { error: 'this question was not shown, because earlier questions are still open: nobody said no and nothing changed. First get their answers: call the tool of each one in openQuestions with its confirmId and {"wait": 30}, or tell the person they are waiting. You cannot take a question back: it ends when they answer it, or 10 minutes after it was asked. Then call again without confirmId', status: 'busy', busy: true, openQuestions: openQuestions(owner) };
		if (status === 'expired') return { error: 'nobody answered in time: nothing changed; call again without confirmId to ask again', status: 'expired', expired: true };
		if (status === 'dismissed') return { error: 'the person dismissed the question without answering: nothing changed; call again without confirmId to ask again', status: 'dismissed', dismissed: true };
		if (status === 'applied') return withStatus(ask.result, { alreadyApplied: true });
		ask.status = 'applied';
		ask.result = await ask.apply(change.call);
		return withStatus(ask.result, ask.grant ? { allowedFor: grantNote(ask.grant).allowedFor } : {});
	}
	/** @type {any} */
	const roles = get(rolesInfo);
	const host = get(sessionHost);
	let route = confirmRoute({ agentPage: agentRequested(), connector: me.connector, host, amAdmin: roles?.amAdmin === true });
	// a connected app's program runs on THIS person's computer, whoever hosts the session: they are the one to ask
	if (tool === PROGRAM_TOOL && me.connector && !agentRequested()) route = 'local';
	if (tool === PROGRAM_TOOL) {
		if (route === 'apply') return { error: 'nobody here can be asked, and a program runs only after a person said yes: nothing was run. Join a session whose host is a person', refused: true };
		if (route === 'ask' && host && !peerHas(host, 'askprogram')) return { error: 'the host\'s app is too old to show the program in its question: nothing was run. They can reload to update', refused: true };
	}
	if (route === 'apply') return change.apply();
	const asked = only?.askAs ?? tool;
	const kind = lookKindOf(asked);
	const who = whoAsks(me);
	// apps with no name of their own all show one name: such an app's This session is its own connection's
	const conn = namedApp(who) ? undefined : owner;
	// 107b G1: a standing grant from the person at this screen (This session / Always) answers without a card
	if (route === 'local' && kind) {
		const grant = grants.sessionAllowed(kind, who, conn) ? 'session' : namedApp(who) && grants.alwaysAllowed(kind, who) ? 'always' : '';
		if (grant) return withStatus(await change.apply(), grantNote(grant));
	}
	// ai-trust-toast: the asking app's level (Settings ▸ AI) answers a question in the person's own tab by itself
	if (route === 'local') {
		const byLevel = levelAnswer(owner, { tool: asked, who });
		if (byLevel) return trustNote(await change.apply(), byLevel.level);
	}
	// 107b G1: the same call while its question is open gets that question back, not a second card
	const key = askKey(asked, args) + '\n' + route + '\n' + who;
	const already = openAskFor(key, owner);
	if (already) return { ...pendingResult(already), reused: true };
	const app = programApp(who, owner);
	if (tool === PROGRAM_TOOL) {
		// one program question at a time for each app, and a pause after a No
		const open = [...asks.values()].find((a) => a.tool === tool && a.app === app && statusOf(a) === 'pending');
		if (open) return { error: 'your question about another program is still open' + (open.owner === owner ? ' (confirmId "' + open.id + '")' : '') + ': wait for its answer first', busy: true };
		const left = programPause(app);
		if (left > 0) return { error: 'the person said no to your last program: ask what they want changed, or wait ' + left + ' s', refused: true };
		// what is answered and read keeps its program no longer
		for (const [id, a] of asks) if (a.tool === tool && a.owner === owner && a.status !== 'allowed') asks.delete(id);
	}
	/** @type {Ask} */
	const ask = {
		id: questionId('c'),
		owner,
		app,
		tool,
		...(asked !== tool ? { askedAs: asked } : {}),
		summary: cleanSummary(change.summary),
		status: 'pending',
		targets: new Set(),
		apply: change.apply,
		at: Date.now(),
		waiters: [],
		key
	};
	if (route === 'local') {
		asks.set(ask.id, ask);
		// 107b G1: only the person's own buttons grant; a grant is the kind of THIS tool, never a refused surface
		/** @type {{label: string, action: () => void}[]} */
		const more = kind
			? [
					{ label: 'This session', action: () => { grants.allowForSession(kind, who, conn); ask.grant = 'session'; settle(ask, 'allowed'); answeredToast({ label: 'This session', value: 'session' }, { owner, app: who, action: ask.summary }); } },
					...(namedApp(who) ? [{ label: 'Always', action: () => { grants.setAlways(kind, true, who); ask.grant = 'always'; settle(ask, 'allowed'); answeredToast({ label: 'Always', value: 'always' }, { owner, app: who, action: ask.summary }); } }] : [])
				]
			: [];
		// ai-trust-toast: "Allow everything" (this app, this session, then this question allowed)
		const everything = trustToastChoice(owner, asked, undefined, () => settle(ask, 'allowed'), who);
		if (everything) more.push(everything);
		// owner mock v7: every answer gets the short answer toast (Allow everything shows its own)
		const entry = promptHere(
			who + askLine(asked, ask.summary),
			(allow) => {
				settle(ask, allow ? 'allowed' : 'denied');
				// owner v10: Allow (once) has no answer toast; Deny says what was not allowed
				if (!allow) answeredToast({ label: 'Deny', value: 'no', cancel: true }, { owner, app: who, action: ask.summary });
			},
			'Deny',
			more,
			'',
			'Allow',
			who.trim() || 'Your AI app',
			change.program
		);
		// 1.92.1 (4): the history entry holding its buttons is what keeps it open (no entry = the old 10-minute life)
		if (typeof entry === 'string' && entry) ask.entry = entry;
		return pendingResult(ask);
	}
	/** @type {any} */
	const peer = get(peers);
	const open = Object.keys(peer?.connections ?? {}).filter((id) => peer.connections[id]?.open);
	const targets = confirmTargets({
		host,
		me: String(peer?.peer?.id ?? ''),
		open,
		roleOf: typeof roles?.roleOf === 'function' ? (/** @type {string} */ id) => roles.roleOf(id) : undefined,
		isAgent: (id) => isAgentPeer(id),
		hostOnly: only?.hostOnly === true
	});
	// 107b G1: `kind` + `who` are additive (an older host reads tool + summary, as before)
	const asker = me.connector ? who : agentRequested() ? 'agent' : 'assistant';
	const msg = { type: 'agentconfirmreq', id: ask.id, tool: asked, summary: tool === PROGRAM_TOOL ? change.name || 'Built object' : ask.summary, ...(kind ? { kind, who: asker } : {}), ...(tool === PROGRAM_TOOL ? { program: change.program } : {}) };
	const reached = targets.filter((id) => sendTo(id, msg));
	if (!reached.length) return { error: 'the host is not connected, so nobody can allow this: nothing changed' };
	ask.targets = new Set(reached);
	ask.remote = true;
	asks.set(ask.id, ask);
	// a host that allowed this kind for the session answers at once: the answer is read in this same call, exactly as
	// a confirmId call reads it (allowed = applied here, a refusal says so)
	if (kind) await waitFor(ask, QUICK_ANSWER_MS / 1000);
	if (statusOf(ask) !== 'pending') {
		const r = await gateScenewide(tool, { confirmId: ask.id }, change, me);
		return ask.grant && r && typeof r === 'object' && !Array.isArray(r) && !r.error ? { ...r, ...grantNote(ask.grant) } : r;
	}
	return pendingResult(ask);
}

/**
 * 110 reference-trace — ask ONE peer: the person who holds a reference image, whether this app may see its picture.
 * The relay is gateScenewide's own (agentconfirmreq / agentconfirmans, the same confirmId protocol), with one additive
 * field, `ref` (the reference's id), and one target: its owner, never the host or the admins. The owner's tab looks the
 * row up among its OWN shared rows and words the card itself (handleConfirmRelay -> referenceAsk.ownerPictureAsk); a
 * build before 110 reads no `ref` and shows "<name> wants to change the whole scene: <summary>" with Allow / Deny, so
 * the summary says what is asked in words that read right there too.
 * @param {string} tool @param {any} args the call's args (`confirmId`, `wait` are read here)
 * @param {{summary: string, apply: () => Promise<any> | any}} change `apply` runs at most once, after the owner's yes
 * @param {Caller | undefined} caller who asks (the call's own identity)
 * @param {{peer: string, ref: string}} to the owner's peer id and the reference's id
 * @returns {Promise<any>}
 */
export async function gateOwner(tool, args, change, caller, to) {
	const me = caller ?? probeCaller();
	const about = String(to.peer) + '\n' + String(to.ref);
	if (args?.confirmId !== undefined && args?.confirmId !== null && args?.confirmId !== '') {
		// a question about ANOTHER reference (or no owner question at all) answers nothing here
		const old = asks.get(String(args.confirmId));
		if (!old || old.about !== about) return { error: 'no question "' + String(args.confirmId).slice(0, 40) + '" is open for ' + tool };
		return gateScenewide(tool, args, change, me);
	}
	const asker = me.connector ? whoAsks(me) : agentRequested() ? 'agent' : 'assistant';
	const key = String(tool) + '\nowner\n' + about + '\n' + asker;
	const already = openAskFor(key, me.owner);
	if (already) return { ...pendingResult(already), reused: true };
	/** @type {Ask} */
	const ask = {
		id: questionId('r'),
		owner: me.owner,
		tool,
		summary: cleanSummary(change.summary),
		status: 'pending',
		targets: new Set([to.peer]),
		apply: change.apply,
		at: Date.now(),
		waiters: [],
		key,
		about,
		remote: true,
		note: 'No picture was sent: the reference image is ' + nameOf(to.peer) + '\'s, so they were asked on their own screen (Yes / All my shared references / No).'
	};
	if (!sendTo(to.peer, { type: 'agentconfirmreq', id: ask.id, tool, summary: ask.summary, who: asker, ref: String(to.ref) })) return { error: 'the person who holds this reference image is not connected, so nobody can allow it: no picture was sent' };
	asks.set(ask.id, ask);
	// an owner who already said yes to this app answers at once, with no card: read it in this same call
	await waitFor(ask, QUICK_ANSWER_MS / 1000);
	if (statusOf(ask) !== 'pending') return gateScenewide(tool, { confirmId: ask.id }, change, me);
	return pendingResult(ask);
}

// ---------------------------------------------------------------- owner Q6a (6 Dec): an invited agent's session Chat
// An agent page (a bridge) asks the person who invited it whether it may post in this session's Chat. Invites are
// minted and checked in the host's tab, so that is where the question goes: one `agentconfirmreq` with the additive
// field `own: "chat"`; the host's tab words the card itself (TOGETHER3_WORDS, never the asker's text) and answers with
// the usual `agentconfirmans`. One answer lasts for this page's session; a No is not asked again here.

/** the agent page's one Chat question @type {string} */
let chatAskId = '';

/** the answer so far, without asking: 'allowed' | 'denied' | 'pending' | 'none' */
export function inviterChatState() {
	const ask = chatAskId ? asks.get(chatAskId) : null;
	const st = ask ? statusOf(ask) : 'none';
	return st === 'allowed' || st === 'applied' ? 'allowed' : st === 'denied' || st === 'pending' ? st : 'none';
}

/**
 * The answer, asking the inviter when nobody has yet (or the last question expired unanswered).
 * @param {string} name this agent's name (the host's tab shows the name it knows, not this one)
 * @returns {'allowed' | 'denied' | 'pending' | 'none'} none = no host to ask (not in a session, or the link is down)
 */
export function inviterChatAnswer(name) {
	const st = inviterChatState();
	if (st !== 'none') return st;
	const host = get(sessionHost);
	if (!host || !together3On()) return 'none';
	/** @type {Ask} */
	const ask = { id: questionId('q'), owner: 'agent', tool: 'show.say', summary: TOGETHER3_WORDS.chat, status: 'pending', targets: new Set([host]), apply: () => null, at: Date.now(), waiters: [], remote: true };
	if (!sendTo(host, { type: 'agentconfirmreq', id: ask.id, tool: 'show.say', summary: ask.summary, own: 'chat', who: cleanWho(name) })) return 'none';
	asks.set(ask.id, ask);
	chatAskId = ask.id;
	return 'pending';
}

/** unit tests: forget the page's Chat question (and, host side, who was told No) */
export function resetInviterChatForTest() {
	chatAskId = '';
	chatRefused.clear();
}

/**
 * fable-read-193: host side, the agents this tab said No to (peer id, and the name the host knows them by: a reloaded
 * agent comes back under a new id). The agent's own page forgets a No on reload, so the host's tab keeps it: no second
 * card for the rest of this tab's life.
 * @type {Set<string>}
 */
const chatRefused = new Set();
const refusedKeys = (/** @type {string} */ from) => ['id:' + String(from).toLowerCase(), 'name:' + String(nameOf(from) ?? '').toLowerCase().replace(/\s+/g, '')];

/**
 * The host's half: the card "Let <agent> post in this session's Chat? ..." with Allow / No. Only from an agent peer, only
 * in the host's own tab, only with the flag on, one card per agent at a time.
 * @param {string} from @param {string} id
 */
function inviterChatQuestion(from, id) {
	const no = (/** @type {string} */ error) => sendTo(from, { type: 'agentconfirmans', id, allow: false, error });
	if (!together3On()) return no('to: "chat" is not available in this session yet');
	if (!isAgentPeer(from)) return no('only an invited agent asks this');
	if (get(sessionHost) !== null) return no('ask the host: the person who invited you answers this');
	// fable-read-193: a No is kept here, in the host's tab (the agent's page forgets it on reload)
	if (refusedKeys(from).some((k) => chatRefused.has(k))) return no('the person who invited you said No: Chat stays off for you in this session');
	// not shown is not a No (the count is shared with this agent's other cards): `busy`, so its page asks again later
	if ((showing.get(from) ?? 0) >= 1) return void sendTo(from, { type: 'agentconfirmans', id, allow: false, busy: true, error: 'a question from you is already waiting for an answer' });
	showing.set(from, (showing.get(from) ?? 0) + 1);
	const cardId = 'agent-chat-ask:' + from;
	let answered = false;
	const answer = (/** @type {boolean} */ allow) => {
		if (answered) return;
		answered = true;
		showing.set(from, Math.max(0, (showing.get(from) ?? 1) - 1));
		if (!allow) refusedKeys(from).forEach((k) => chatRefused.add(k));
		sendTo(from, { type: 'agentconfirmans', id, allow });
	};
	// fable-read-193: the question is the agent's for CONFIRM_TTL_MS; after that the card goes too (a late Allow would
	// answer nothing, and the agent's next reply would put up a second card beside it)
	setTimeout(() => {
		if (answered) return;
		answered = true;
		showing.set(from, Math.max(0, (showing.get(from) ?? 1) - 1));
		withdrawAskToast(cardId);
	}, CONFIRM_TTL_MS);
	const name = nameOf(from);
	// a sticky ask card (one per agent, never an agent offer: only the person answers it)
	showAskToast(cardId, 'Let ' + name + ' ' + TOGETHER3_WORDS.chat + '?' + TOGETHER3_WORDS.chatTail(name), armActions([
		{ label: 'Allow', action: () => answer(true) },
		{ label: 'No', action: () => answer(false) }
	]), undefined, { holds: name });
}

/** a relayed question that ended without an Allow answers a repeat of the same call: for an hour, the newest 256 */
const RELAY_KEEP_MS = 60 * 60_000;
const RELAY_KEEP = 256;
/** @param {number} now */
function sweepRelayAsks(now) {
	const over = [...asks.values()].filter((a) => a.owner === 'relay' && statusOf(a) !== 'pending' && a.status !== 'allowed');
	over.forEach((a, i) => {
		if (now - a.at > RELAY_KEEP_MS || i < over.length - RELAY_KEEP) asks.delete(a.id);
	});
}

/**
 * team-demo-fixes (Team demo 3 step 9) — THIS agent page was asked by another agent (or a person's AI app) to do
 * something destructive: ask the agent's owner — the person who let it in, the session's host — on their screen,
 * Allow once / No, before it runs. One question per request and call (a repeat call waits on the same one). The
 * relay is gateScenewide's (agentconfirmreq / agentconfirmans) with one additive field, `relay: {asker}`; a host
 * before this build reads "<agent> wants to change the whole scene: <summary>" with Allow / Deny, still a question.
 * @param {{tool: string, summary: string, asker: string, requestId: string, call?: string, waitS?: number}} r `call`: the one call the
 *   question is about (tool + arguments): another call in the same request is a new question
 * @returns {Promise<{status: string, ownerName?: string, confirmId?: string, by?: string}>} 'nobody' = the owner is not connected (or
 *   this page hosts: there is nobody to ask) · else the question's status
 */
export async function askRelayOwner(r) {
	sweepRelayAsks(Date.now());
	const host = get(sessionHost);
	// fable-read-870: no host to ask (this agent page hosts the session): nobody can answer, so it is a No, never a silent yes
	if (!host) return { status: 'nobody', ownerName: 'my owner' };
	const ownerName = nameOf(host);
	const key = 'relay\n' + r.requestId + '\n' + (r.call ?? r.tool + '\n' + r.summary);
	let ask = [...asks.values()].find((a) => a.key === key);
	// an Allow once nobody collected in time answers nothing later (a request id can come again)
	if (ask && ask.status === 'allowed' && Date.now() - ask.at > CONFIRM_TTL_MS) {
		asks.delete(ask.id);
		ask = undefined;
	}
	if (!ask) {
		/** @type {Ask} */
		const fresh = { id: questionId('x'), owner: 'relay', tool: r.tool, summary: cleanSummary(r.summary), status: 'pending', targets: new Set([host]), apply: () => null, at: Date.now(), waiters: [], key, remote: true };
		if (!sendTo(host, { type: 'agentconfirmreq', id: fresh.id, tool: r.tool, summary: fresh.summary, who: 'agent', relay: { asker: cleanWho(r.asker) } })) return { status: 'nobody', ownerName };
		asks.set(fresh.id, fresh);
		ask = fresh;
	}
	await waitFor(ask, Math.min(CONFIRM_MAX_WAIT_S, r.waitS ?? CONFIRM_MAX_WAIT_S));
	// an allowed question is over: the same call made again is asked again, and one Allow once is one call (a
	// second waiter on the same question asks anew)
	if (statusOf(ask) === 'allowed') {
		asks.delete(ask.id);
		if (ask.spent) return askRelayOwner(r);
		ask.spent = true;
	}
	// #870 x #866: who answered (only a target answers: the host asked), so the press it stands for can be checked
	return { status: statusOf(ask), ownerName, confirmId: ask.id, by: [...ask.targets][0] };
}

/**
 * Dispatch one message (peerHandler, lazily). Never throws.
 * @param {string} from @param {any} data
 */
export function handleConfirmRelay(from, data) {
	try {
		if (data.type === 'agentconfirmans') {
			const ask = asks.get(String(data.id));
			if (!ask || !ask.targets.has(from)) return; // only someone we asked answers
			// a tab that could not show it has no say: the others asked still answer
			if (data.allow !== true && data.busy === true && ask.targets.size > 1) {
				ask.targets.delete(from);
				return;
			}
			if (data.allow === true && (data.grant === 'session' || data.grant === 'task' || data.grant === 'hour') && ask.status === 'pending') ask.grant = 'host-' + data.grant;
			settle(ask, data.allow === true ? 'allowed' : data.busy === true ? 'busy' : 'denied', typeof data.error === 'string' ? data.error.slice(0, 200) : undefined);
			return;
		}
		if (data.type !== 'agentconfirmreq') return;
		const id = String(data.id ?? '');
		/** @type {any} */
		const roles = get(rolesInfo);
		const role = typeof roles?.roleOf === 'function' ? (roles.roleOf(from) ?? null) : null;
		// owner Q6a: an invited agent's Chat question (words of this tab's own)
		if (data.own !== undefined && data.own !== null) {
			if (data.own === 'chat') inviterChatQuestion(from, id);
			else sendTo(from, { type: 'agentconfirmans', id, allow: false, error: 'that question cannot be asked here' });
			return;
		}
		// 110 reference-trace: a question that names a reference image (`ref`) asks to SEE this person's own picture, not
		// to change the scene. It is answered by the holder alone, whatever the asker's role (a view-only peer may ask to
		// see), from this tab's own record of the row; the cap on open questions and the summary check stay
		if (data.ref !== undefined && data.ref !== null) {
			const no = askRefusal({ role: null, pending: showing.get(from) ?? 0, summary: data.summary });
			if (no) {
				sendTo(from, { type: 'agentconfirmans', id, allow: false, error: no, ...(no === ASK_FULL ? { busy: true } : {}) });
				return;
			}
			let done = false;
			let card = false;
			const release = () => {
				if (card) showing.set(from, Math.max(0, (showing.get(from) ?? 1) - 1));
				card = false;
			};
			card = ownerPictureAsk({ from, fromName: cardName(from), fromCode: cardCode(from), who: cleanWho(data.who), ref: data.ref }, (allow, error) => {
				if (done) return;
				done = true;
				release();
				sendTo(from, { type: 'agentconfirmans', id, allow, ...(error ? { error } : {}) });
			});
			if (card && !done) {
				showing.set(from, (showing.get(from) ?? 0) + 1);
				// a question nobody answers must not hold the asker's slot for ever (and is no yes)
				setTimeout(() => {
					if (done) return;
					done = true;
					release();
				}, CONFIRM_TTL_MS);
			}
			return;
		}
		// team-demo-fixes: an agent page asks its owner (this tab, the host) before a destructive call another agent or an
		// AI app asked of it. Only an agent asks this; Allow once / No, never a standing grant
		if (data.relay && typeof data.relay === 'object') {
			const no = !isAgentPeer(from) ? 'only an agent asks this' : askRefusal({ role: null, pending: showing.get(from) ?? 0, summary: data.summary });
			if (no) {
				sendTo(from, { type: 'agentconfirmans', id, allow: false, error: no, ...(no === ASK_FULL ? { busy: true } : {}) });
				return;
			}
			showing.set(from, (showing.get(from) ?? 0) + 1);
			let done = false;
			const reply = (/** @type {boolean} */ allow) => {
				if (done) return;
				done = true;
				showing.set(from, Math.max(0, (showing.get(from) ?? 1) - 1));
				sendTo(from, { type: 'agentconfirmans', id, allow });
			};
			setTimeout(() => {
				if (done) return;
				done = true;
				showing.set(from, Math.max(0, (showing.get(from) ?? 1) - 1));
			}, CONFIRM_TTL_MS);
			promptHere(relayLine(nameOf(from), cleanWho(data.relay.asker), cleanSummary(data.summary)), reply, 'No', [], '', 'Allow once', nameOf(from));
			return;
		}
		const refusal = askRefusal({ role, pending: showing.get(from) ?? 0, summary: data.summary });
		if (refusal) {
			sendTo(from, { type: 'agentconfirmans', id, allow: false, error: refusal, ...(refusal === ASK_FULL ? { busy: true } : {}) });
			return;
		}
		// 107b G1: the kind is the TOOL's (a peer's `kind` field is never trusted on its own)
		const kind = lookKindOf(data.tool);
		if (kind && typeof data.kind === 'string' && data.kind !== kind) {
			sendTo(from, { type: 'agentconfirmans', id, allow: false, error: 'that question did not match its tool' });
			return;
		}
		// settings-map-114: THE TRUST GATE. This tab's own book (trustCore), read with the peer id this tab's connection
		// table gives and the tool's name against this tab's tables: a yes with no card while a grant of the host's
		// stands. Nothing in `data` is read as trust. (The relay, Chat and reference questions returned above.)
		const trusted = get(sessionHost) === null && admittedAgent(from) ? trust.allows(from, data.tool) : null;
		if (trusted) {
			sendTo(from, { type: 'agentconfirmans', id, allow: true, grant: trusted.duration, ...(trusted.leftS !== undefined ? { until: trusted.leftS } : {}) });
			return;
		}
		// the host's own "This session" for this guest and kind: answered by this tab, no card
		if (kind && grants.guestAllowed(kind, from)) {
			sendTo(from, { type: 'agentconfirmans', id, allow: true, grant: 'session' });
			return;
		}
		// a program: the person reads it on the card, whose words are this tab's own; the message's `summary` is the model's name
		const asksProgram = data.tool === PROGRAM_TOOL;
		if (asksProgram && (typeof data.program !== 'string' || !data.program.trim() || agentRequested())) {
			sendTo(from, { type: 'agentconfirmans', id, allow: false, error: agentRequested() ? 'the host is an AI app, and only a person can allow a program' : 'the question came without its program' });
			return;
		}
		if (asksProgram) {
			// the asking page keeps these two rules itself; a changed one does not
			const left = programPause('peer:' + from);
			if (left > 0 || programPeers.has(from)) {
				sendTo(from, { type: 'agentconfirmans', id, allow: false, error: left > 0 ? 'the host said no to the last program: wait ' + left + ' s' : 'a question about another program is still open', ...(left > 0 ? {} : { busy: true }) });
				return;
			}
			programPeers.add(from);
		}
		showing.set(from, (showing.get(from) ?? 0) + 1);
		let answered = false;
		const answer = (/** @type {boolean} */ allow, /** @type {boolean | 'task' | 'hour'} */ session = false) => {
			if (answered) return;
			answered = true;
			if (asksProgram) programPeers.delete(from);
			if (asksProgram && !allow) refusedPrograms.set('peer:' + from, Date.now());
			showing.set(from, Math.max(0, (showing.get(from) ?? 1) - 1));
			sendTo(from, { type: 'agentconfirmans', id, allow, ...(session ? { grant: session === true ? 'session' : session } : {}) });
		};
		// settings-map-114: an invited agent's look question, in the host's own tab, can be allowed for a while: This
		// task / 1 hour (the trust book; each ends in asking again). The wide level and the invite scope are set only
		// in the AI window's Activity tab, never from a card an agent can make appear
		const timed = kind && get(sessionHost) === null && admittedAgent(from);
		const forA = (/** @type {'task' | 'hour'} */ duration) => ({
			label: duration === 'task' ? 'This task' : '1 hour',
			action: () => {
				// a press the book refuses is still this one yes, never a standing one
				answer(true, trust.grant('agent', from, { level: 'kind', kind: String(kind), duration }) ? duration : false);
			}
		});
		// a question nobody answers must not hold the asker's slot for ever
		setTimeout(() => {
			if (answered) return;
			answered = true;
			if (asksProgram) programPeers.delete(from);
			showing.set(from, Math.max(0, (showing.get(from) ?? 1) - 1));
		}, CONFIRM_TTL_MS);
		// "Ana's Claude", "Ana's assistant": the line the host's Settings ▸ Privacy shows for this grant
		const label = nameOf(from) + '\'s ' + cleanWho(data.who);
		/** @type {{label: string, action: () => void}[]} */
		const more = kind
			? [
					...(timed ? [forA('task'), forA('hour')] : []),
					{
						label: 'This session',
						action: () => {
							grants.grantGuest(kind, from, label);
							if (timed) trust.note(from, 'allowed ' + (LOOK_KIND_WORDS[kind] ?? kind) + ' without asking, for this session');
							answer(true, true);
						}
					}
				]
			: [];
		promptHere(cardName(from) + askLine(String(data.tool ?? ''), asksProgram ? programSummary(data.program, data.summary) : cleanSummary(data.summary)), answer, 'Deny', more, cardCode(from), 'Allow', cardName(from), asksProgram ? data.program : '');
	} catch (e) {
		console.warn('confirm relay', e);
	}
}

// ---------------------------------------------------------------- settings-map-114: the host's trust book
// THE GATE is `trust.allows` in handleConfirmRelay above; THE EXPIRY is trustCore.grantEnded, run by `sweep` on every
// read and by the timer below (so the Activity row and the log move without a question). The book is this page's
// memory only: nothing is stored, a reload is ask for everyone. Only the functions below write it, and each refuses
// outside the host's own tab; the controls that call them are `data-tree-skip` (no agent reads or presses them).

/** bumps when the book changes (the Activity tab reads it) */
export const trustVersion = writable(0);
/** @param {string} inviteId is this invite still one of this tab's own, not revoked and not expired */
function inviteLive(inviteId) {
	const r = get(invites).find((x) => x.id === inviteId);
	return !!r && !r.revoked && Date.now() < r.expiresAt;
}
const trust = createTrust({
	now: () => Date.now(),
	mono: () => performance.now(),
	// who is an agent, and by which invite: this tab's own admission row for the peer's current connection
	isAgent: (id) => admittedAgent(id),
	inviteOf: (id) => admittedInviteOf(id),
	inviteLive,
	connected: (id) => !!(/** @type {any} */ (get(peers))?.connections?.[id]?.open),
	nameOf: (id) => nameOf(id),
	inviteName: (id) => {
		const r = /** @type {any} */ (get(invites).find((x) => x.id === id));
		return r?.label ? '"' + String(r.label).slice(0, 30) + '"' : 'made ' + new Date(r?.createdAt ?? Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	},
	onChange: () => {
		trustVersion.update((n) => n + 1);
		trustTimer();
	}
});
/** @type {ReturnType<typeof setInterval> | null} */
let trustTick = null;
/** while anything stands (or is pinned), look every 5 s for what ended */
function trustTimer() {
	const live = trust.size() + trust.pinnedCount() > 0;
	if (live && !trustTick)
		trustTick = setInterval(() => {
			trust.sweep();
			trustVersion.update((n) => n + 1); // the time left moves on the row
			trustTimer();
		}, 5000);
	else if (!live && trustTick) {
		clearInterval(trustTick);
		trustTick = null;
	}
}
const iHost = () => get(sessionHost) === null && !agentRequested();

/**
 * The person's own choice in the Activity tab (host's tab only). `invite` = every agent the same invite admitted.
 * @param {string} peerId the agent's row @param {{level: string, kind?: string, duration: string, invite?: boolean}} what
 * @returns {boolean} false = nothing was granted
 */
export function trustGrant(peerId, what) {
	if (!iHost() || !admittedAgent(peerId)) return false;
	if (!what?.invite) return trust.grant('agent', peerId, what);
	const inviteId = admittedInviteOf(peerId);
	return !!inviteId && trust.grant('invite', inviteId, what, peerId);
}
/** Revoke, at once: this agent's own grants (the card's "This session" answers too), and with `invite` its invite's
 * @param {string} peerId @param {{invite?: boolean}} [what] */
export function trustRevoke(peerId, what) {
	if (!iHost()) return false;
	const had = grants.showGrants().some((g) => g.guest === peerId);
	grants.dropGuest(peerId);
	if (had) trust.note(peerId, 'back to asking (' + TRUST_WORDS.ends.revoked + ')');
	trust.revoke('agent', peerId);
	const inviteId = what?.invite ? inviteIdOf(peerId) : null;
	if (inviteId) trust.revoke('invite', inviteId);
	return true;
}
/** Settings ▸ Privacy ▸ Revoke all */
/**
 * A peer's teardown ran (commandsHandler.handleDisconnected): its own grants and its pin go now, not at the book's
 * next look, and its admission row stops counting. That teardown also runs for a relayed 'disconnected' message, so
 * a peer whose connection this tab still holds open is left as it is.
 * @param {string} peerId
 */
export function trustPeerLeft(peerId) {
	const id = String(peerId || '').toLowerCase();
	if (!id || /** @type {any} */ (get(peers))?.connections?.[id]?.open) return;
	trust.peerLeft(id);
	noteAdmittedLeft(id);
}
export function trustRevokeAll() {
	trust.revokeAll();
	sayRevoked('trust-book');
}
onRevoked('trust-book', () => trust.revokeAll());
/** the host pressed Stop for this agent ('agents' = Stop all): its task grants end @param {string} agentId */
export function trustStopped(agentId) {
	return trust.stopped(agentId);
}
/** one agent's row: what stands for it, in words, with the time left @param {string} peerId */
export function trustView(peerId) {
	const v = trust.view(peerId);
	// the card's own "This session" answers (showGrants' guest rows) stand beside the book's
	const session = grants.showGrants().filter((g) => g.guest === peerId).map((g) => String(g.what));
	const text = session.length ? (v.agent.length || !v.invite.length ? (v.agent.length ? v.text + '; ' : 'Without asking: ') + session.map((w) => w + ', this session').join('; ') : v.text) : v.text;
	return { ...v, session, text, standing: v.agent.length + session.length > 0, host: iHost(), eligible: admittedAgent(peerId) };
}
/** the log, newest first */
export const trustLog = () => trust.log();
export { TRUST_DURATIONS };
/** unit tests */
export function resetTrustForTest() {
	trust.revokeAll();
	for (const id of Object.keys(/** @type {any} */ (get(peers))?.connections ?? {})) trust.peerLeft(id);
}

registerDebugHook('confirmGate', {
	trust: (/** @type {string} */ peerId) => trustView(peerId),
	trustLog,
	asks: () => [...asks.values()].map((a) => ({ id: a.id, tool: a.tool, summary: a.summary, status: a.status, grant: a.grant ?? null })),
	openQuestions,
	kindWords: () => ({ ...LOOK_KIND_WORDS })
});
