// 55 A4 — invite links, the STATEFUL half (inviteCore.js is the pure half). Store-only, like
// peerApproval.js: peerHandler, the Connect sheet, Users and the cloud API all reach it, so it
// must never import peerHandler (that closes a cycle the SSR prerender TDZ-crashes on).
//
// Two sides live here:
//   HOST   — the records (persisted on THIS device only, never sent), the token of each
//            invite minted in this tab (memory only, so the sheet can copy it again), the
//            check of every incoming dial, the grants it produced and how each peer joined.
//   JOINER — the token this tab was opened with (`#<host>&invite=<token>`), read ONCE at boot
//            or on a pasted link and consumed from the URL at once (replaceState), and the
//            dial metadata it proves with. The token itself never leaves the tab.
// Plus the agent flag: `&agent` in the boot hash, or `safeStorage.agentApi` (the 55-page
// switch for tpAgent) — what makes this page say `kind: "agent"` on its dials and roster row.
import { writable, get } from 'svelte/store';
import { safeStorage, onOtherTab } from './safeStorage.js';
import { localList } from './localList.js';
import { userdata } from '../stores/appStore';
import {
	newToken,
	makeRecord,
	checkInvite,
	reviewInviteRole,
	spendUse,
	revokeRecord,
	nameUse,
	pruneRecords,
	joinRecords,
	KEEP_AFTER_MS,
	inviteState,
	dialInvite,
	parseHashParams,
	inviteLink,
	mcpCommand,
	chatSentence,
	useLabel
} from './inviteCore.js';
// 71 AS4: the limits (pure)
import { mintVerdict, pruneMints, createJoinGate } from './inviteLimits.js';
import { sessionHost } from './connectionState.js';
import { createRosterKinds, stampRows, appliedRows } from './rosterKindCore.js';
import { wireRow } from './wire/registry.js';

const STORE_KEY = 'tp:invites';
/** 71 AS4: when each invite was minted, for the per-window limit (pruned to the window) */
const MINTS_KEY = 'tp:inviteMints';
const AGENTS_AS_GUESTS_KEY = 'connect:agentsAsGuests';

/** @typedef {import('./inviteCore.js').InviteRecord} InviteRecord */

// ---------------------------------------------------------------- the agent flag

/** @param {string} hash */
const hashSaysAgent = (hash) => {
	try {
		return parseHashParams(hash).agent;
	} catch {
		return false;
	}
};

/** read at module evaluation — before the PeerConnection constructor scrubs the hash */
let bootAgent = typeof location !== 'undefined' && hashSaysAgent(location.hash);

/** Is this page an AI agent's? (`&agent` in the link, or the 55-page `agentApi` switch) */
export function isAgentSession() {
	return bootAgent || safeStorage.getItem('agentApi') === '1' || safeStorage.getItem('agentApi') === 'true';
}

/** what this page's dials and roster row say it is @returns {'agent' | undefined} */
export const myKind = () => (isAgentSession() ? 'agent' : undefined);

/** a roster row's kind (userdata slot 6, `{kind}`) @param {any} row @returns {'agent' | 'person'} */
export const kindOfRow = (row) => (Array.isArray(row) && row[6] && row[6].kind === 'agent' ? 'agent' : 'person');

/** session list: kind comes from the host (rosterKindCore.js) */
const rosterKinds = createRosterKinds();
/** this page's own peer id, as the roster calls last gave it */
let selfId = '';
sessionHost.subscribe((id) => rosterKinds.setHost(typeof id === 'string' && id ? id.toLowerCase() : null));

/** is this peer an agent? On a page that joined a host: what the host's rows say (a peer the host has not named
 * yet counts as an agent). On the host, or with a host that sends no kind of its own: the dial's or row's own
 * claim, OR the kind of the invite it came in by @param {string} peerId */
export function isAgentPeer(peerId) {
	const id = String(peerId || '').toLowerCase();
	if (id && id === selfId) return myKind() === 'agent';
	const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((r) => Array.isArray(r) && r[0] === id);
	return rosterKinds.isAgent(id, kindOfRow(row) === 'agent' || dialKinds.get(id) === 'agent' || grants.get(id)?.kind === 'agent');
}

/**
 * 2.0 NET-18: WHAT A PEER IS, in one place. The pages of a session are people's and agents'; every branch that
 * treats an agent differently asks here, so the rules read as a list:
 *   an agent's page never steps the world, never takes it over, never writes a version (mayBeAuthority);
 *   an agent's page never answers a pull whose registry row says `agentAnswers: false` (answersPull);
 *   "the agents among us" counts this page too when it is one (agentsAmong).
 */
export const peerFacts = Object.freeze({
	/** is this peer an agent? (what the host's rows say; isAgentPeer above) @param {string} peerId */
	isAgent: (peerId) => isAgentPeer(peerId),
	/** is THIS page an agent's? */
	selfIsAgent: () => isAgentSession(),
	/** may this page step the simulation, take the world over, or write the scene's versions? */
	mayBeAuthority: () => !isAgentSession(),
	/** does this page answer a pull of this type? @param {unknown} type */
	answersPull: (type) => !(isAgentSession() && wireRow(type)?.agentAnswers === false),
	/** the agents among these peers, plus this page when it is one @param {string[]} ids @param {string | null} [self] */
	agentsAmong: (ids, self) => {
		const agents = ids.filter((id) => isAgentPeer(id));
		if (self && isAgentSession()) agents.push(self);
		return agents;
	},
	/** the people (not agents) among these peers @param {string[]} ids */
	peopleAmong: (ids) => ids.filter((id) => !isAgentPeer(id))
});

/**
 * A roster arrived: note what a peer that speaks for the session says each peer is, and give the rows back with
 * the kind this page holds (a row's own `kind` counts only where no host decides it).
 * @param {any[]} rows the rows accepted from `from`
 * @param {{from: string, self: string, speaks: boolean, approved: boolean}} ctx
 */
export function rosterRowsIn(rows, { from, self, speaks, approved }) {
	selfId = String(self || '').toLowerCase();
	if (speaks) rosterKinds.note(String(from || '').toLowerCase(), rows, { approved });
	return appliedRows(rows, {
		self: selfId,
		selfKind: myKind() === 'agent' ? 'agent' : 'person',
		kindOf: (id, declared) => (rosterKinds.isAgent(id.toLowerCase(), declared || grants.get(id.toLowerCase())?.kind === 'agent') ? 'agent' : 'person')
	});
}

/** the rows this page sends: each with the kind this page holds for it @param {any[]} rows @param {string} [self] */
export function rosterRowsOut(rows, self) {
	if (self) selfId = String(self).toLowerCase();
	return stampRows(rows, { stamp: myKind() !== 'agent', kindOf: (id) => (isAgentPeer(id) ? 'agent' : 'person') });
}

/** leaving the session forgets what its host said */
export function resetRosterKinds() {
	rosterKinds.reset();
	rosterKinds.setHost(/** @type {any} */ (get(sessionHost)) || null);
}

/** test seam */
export const rosterKindsForTest = rosterKinds;

/** the kind each dial declared, kept so a card and a roster row agree before userdata lands @type {Map<string, string>} */
const dialKinds = new Map();

// ---------------------------------------------------------------- the sheet

/** the invite sheet: which tab is open, null = closed (Connect ▸ Invite and Users ▸ New… open
 * 'person'; Settings ▸ Agents ▸ Set up opens 'agent') @type {import('svelte/store').Writable<null | 'agent' | 'person'>} */
export const inviteSheet = writable(/** @type {null | 'agent' | 'person'} */ (null));

// ---------------------------------------------------------------- settings

/** "Let AI agents join as guests" — default OFF: an agent dial gets the approval card even
 * when the room admits guests automatically (owner, 2026-10-22). */
export const agentsAsGuests = writable(safeStorage.getItem(AGENTS_AS_GUESTS_KEY) === 'true');
agentsAsGuests.subscribe((v) => {
	const text = v ? 'true' : 'false';
	if (safeStorage.getItem(AGENTS_AS_GUESTS_KEY) !== text) safeStorage.setItem(AGENTS_AS_GUESTS_KEY, text);
});
onOtherTab([AGENTS_AS_GUESTS_KEY], () => agentsAsGuests.set(safeStorage.getItem(AGENTS_AS_GUESTS_KEY) === 'true'));

// ---------------------------------------------------------------- host: records

/** every invite this device minted that Users still lists. One list for every tab of this browser (localList.js): a
 * revoke or a removal in one tab holds in all of them, and `sync()` looks at what is stored before a dial is judged
 * @type {import('svelte/store').Writable<InviteRecord[]> & {sync: () => void}} */
export const invites = localList({ key: STORE_KEY, join: joinRecords, clean: pruneRecords, keepGoneMs: 3 * KEEP_AFTER_MS, onRemote: () => notify() });

/** tokens minted in THIS tab, so the sheet can copy a link again (never persisted) @type {Map<string, string>} */
const tokens = new Map();

/** listeners for any invite change (the cloud roles plugin re-evaluates grants) @type {Set<() => void>} */
const changeListeners = new Set();
const notify = () => {
	for (const fn of changeListeners) {
		try {
			fn();
		} catch (e) {
			console.error('invite listener threw', e);
		}
	}
};
/** @param {() => void} fn @returns {() => void} */
export function onInvitesChange(fn) {
	changeListeners.add(fn);
	return () => changeListeners.delete(fn);
}

/** @param {(list: InviteRecord[]) => InviteRecord[]} fn */
function updateRecords(fn) {
	invites.update(fn);
	notify();
}

/**
 * The hand-over strings for an invite. `base` is the page the link opens.
 * @param {string} hostId @param {string} token @param {'person'|'agent'} kind @param {string} [srvTail] @param {string} [base]
 */
export function handover(hostId, token, kind, srvTail = '', base) {
	const at = base ?? (typeof location !== 'undefined' ? location.origin + location.pathname : 'https://theprototype.app/');
	const link = inviteLink(at, hostId, token, kind, srvTail);
	return { link, mcp: mcpCommand(link), sentence: chatSentence(link, kind) };
}

/**
 * Mint an invite. The token goes into the link and this tab's memory; the device keeps the
 * KEY (a hash of it) and the rules.
 * @param {{ hostId: string, kind?: 'person'|'agent', role?: 'view'|'edit', expiry?: string, maxUses?: number, srvTail?: string, now?: number }} opts
 */
export function createInvite(opts) {
	const now = opts.now ?? Date.now();
	// 71 AS4: refused past 20 live invites or 10 minted in 10 minutes — `refused` says why, and
	// nothing is minted (no record, no token)
	const verdict = mayCreateInvite(now);
	if (!verdict.ok) return { refused: verdict, record: null, link: '', mcp: '', sentence: '' };
	const token = newToken();
	const record = makeRecord(token, opts, now);
	tokens.set(record.id, token);
	writeMints([...readMints(), now]);
	updateRecords((list) => [...list, record]);
	return { refused: null, record, ...handover(opts.hostId, token, record.kind, opts.srvTail) };
}

/** the mint log, pruned on the REAL clock: a caller's back-dated `now` must never drop the recent mints
 * (it did: minting at an earlier `now` rewrote the log without everything after it) @returns {number[]} */
function readMints() {
	try {
		return pruneMints(JSON.parse(safeStorage.getItem(MINTS_KEY) || '[]'), Date.now());
	} catch {
		return [];
	}
}
/** @param {number[]} list */
function writeMints(list) {
	try {
		safeStorage.setItem(MINTS_KEY, JSON.stringify(list));
	} catch {
		/* safeStorage already degrades per key */
	}
}

/** 71 AS4: may this device mint one more invite now? (the sheet asks before it offers Create) @param {number} [now] */
export function mayCreateInvite(now = Date.now()) {
	invites.sync();
	return mintVerdict(get(invites), readMints(), now);
}

/** the token of an invite minted in this tab (null after a reload) @param {string} id */
export const tokenOf = (id) => tokens.get(id) ?? null;

/** @param {string} id */
export function revokeInvite(id) {
	setTakeJobs(id, false);
	updateRecords((list) => list.map((r) => (r.id === id ? revokeRecord(r) : r)));
}

/** *Revoke all invites* in Users: every invite still usable stops working */
export function revokeAllInvites() {
	const now = Date.now();
	takeJobsInvites.set(new Set());
	updateRecords((list) => list.map((r) => (inviteState(r, now) === 'active' || inviteState(r, now) === 'used' ? revokeRecord(r, now) : r)));
}

/** drop an ended invite from the list @param {string} id */
export function forgetInvite(id) {
	tokens.delete(id);
	setTakeJobs(id, false);
	updateRecords((list) => list.filter((r) => r.id !== id));
}

/** the invites Users lists, newest first, with a state and "used by" labels */
export function listInvites(list = get(invites), now = Date.now()) {
	return [...list]
		.sort((a, b) => b.createdAt - a.createdAt)
		.map((r) => ({ ...r, state: inviteState(r, now), usedBy: r.uses.map(useLabel), canCopy: tokens.has(r.id) }));
}

// ---------------------------------------------------------------- host: checking dials

/** @typedef {{ inviteId: string, role: 'view'|'edit', kind: string, meta: any, at: number, byAgentInvite?: boolean, left?: boolean }} InviteGrant */
/** peers admitted by invite this session @type {Map<string, InviteGrant>} */
const grants = new Map();
/** how each peer got in: 'invite' | 'approval' | 'guest' (55-people's profile card) @type {Map<string, string>} */
const joinedHow = new Map();

/** @param {string} peerId @param {'invite'|'approval'|'guest'} how */
export function noteJoinedVia(peerId, how) {
	const id = String(peerId || '').toLowerCase();
	if (!id) return;
	// an invite is the more specific fact: a manual approve after it does not overwrite it
	if (joinedHow.get(id) === 'invite' && how !== 'invite') return;
	joinedHow.set(id, how);
}
/** @param {string} peerId @returns {string | undefined} */
export const joinedVia = (peerId) => joinedHow.get(String(peerId || '').toLowerCase());

/**
 * THE HOST'S CHECK of one incoming dial (peerHandler's handleConnection). Spends a use on
 * success, remembers the grant, and NEVER logs the proof.
 * @param {string} peerId the dialer as the signaling server named it
 * @param {any} meta the dial's `invite` metadata (untrusted)
 * @param {string} hostId our own peer id
 * @param {{ kind?: string, name?: string }} [who]
 * @returns {{ ok: true, role: 'view'|'edit', kind: string, again: boolean, inviteId: string } | { ok: false, reason: string, failed?: boolean, justPaused?: boolean, inWindow?: number }}
 * 71 AS4: `reason` may also be 'paused' (invite joins are paused) or 'slow' (re-joining too fast);
 * `failed` = the proof itself did not check out (counted in the collapsed row)
 */
export function verifyInviteDial(peerId, meta, hostId, who = {}) {
	const id = String(peerId || '').toLowerCase();
	if (who.kind === 'agent') dialKinds.set(id, 'agent');
	invites.sync(); // the list as it is now, in every tab
	const res = checkInvite(get(invites), meta, id, hostId);
	// 71 AS4: a failed proof goes to the collapsed row (never a card). A bad proof for an invite this host
	// holds is COUNTED: past the limit invite joins pause, and failed dials meanwhile hear 'paused'. A dial
	// naming no invite we hold (anyone who knows the session id can send one) shows in the row but never
	// counts, and a VALID proof is never paused.
	if (!res.ok) {
		const rec = /** @type {any} */ (res).record;
		const f = joinGate.fail(id, res.reason, { kind: who.kind, counted: !!rec, link: rec ? { id: rec.id, kind: rec.kind, uses: rec.uses.length, max: rec.maxUses } : undefined });
		// 1.92.1: what Review needs to let this dial in with its invite's role (host memory only, never shown)
		failedDials.delete(id);
		failedDials.set(id, { meta, inviteId: rec?.id ?? null, kind: who.kind === 'agent' ? 'agent' : 'person', at: Date.now() });
		while (failedDials.size > 64) failedDials.delete(failedDials.keys().next().value ?? '');
		publishFailed();
		return { ok: false, reason: f.paused && !f.justPaused && rec ? 'paused' : res.reason, failed: true, justPaused: f.justPaused, inWindow: f.inWindow };
	}
	const { record, again } = res;
	// 71 AS4: one invite letting the same peer back in again and again is slowed
	if (again && !joinGate.rejoin(record.id, id).ok) return { ok: false, reason: 'slow' };
	// the kind is the RECORD's (this host minted it) or the dial's own claim to be an agent; a dial that
	// leaves the claim out cannot turn an agent invite into a person
	const kind = record.kind === 'agent' || who.kind === 'agent' ? 'agent' : 'person';
	if (kind === 'agent') dialKinds.set(id, 'agent');
	if (!again) updateRecords((list) => list.map((r) => (r.id === record.id ? spendUse(r, id, { name: who.name, kind }) : r)));
	grants.set(id, { inviteId: record.id, role: record.role, kind, meta, at: Date.now(), byAgentInvite: record.kind === 'agent' });
	noteJoinedVia(id, 'invite');
	if (again) notify();
	return { ok: true, role: record.role, kind: record.kind, again, inviteId: record.id };
}

// ---------------------------------------------------------------- host: 71 AS4 join gate

const joinGate = createJoinGate();
/** 1.92.1: the last failed invite dials, peer -> the dial's own invite metadata (for Review's Let in)
 * @type {Map<string, { meta: any, inviteId: string | null, kind: string, at: number }>} */
const failedDials = new Map();

/**
 * 1.92.1 (owner, 4 Dec): the host lets a failed invite dial in from Review. When the dial's
 * proof checks out for a link that was only used up (`reviewInviteRole`), it comes in with THAT
 * link's role, never more: one more use is spent on the link (marked `review`), and the grant
 * is the one a working invite gives, so the cloud roles check (which re-verifies the proof and
 * looks for the peer in `uses`) reads it as an invite join. Otherwise null: a plain approval.
 * @param {string} peerId @param {string} hostId our own peer id
 * @returns {'edit' | 'view' | null}
 */
export function grantFromReview(peerId, hostId) {
	const id = String(peerId || '').toLowerCase();
	const dial = failedDials.get(id);
	if (!dial || !dial.inviteId) return null;
	invites.sync();
	const record = get(invites).find((r) => r.id === dial.inviteId);
	const role = reviewInviteRole(record, dial.meta, id, hostId, dial.at);
	if (!role || !record) return null;
	failedDials.delete(id);
	const kind = record.kind === 'agent' || dial.kind === 'agent' ? 'agent' : 'person';
	if (kind === 'agent') dialKinds.set(id, 'agent');
	updateRecords((list) => list.map((r) => (r.id === record.id ? spendUse(r, id, { kind, review: true }) : r)));
	grants.set(id, { inviteId: record.id, role, kind, meta: dial.meta, at: dial.at, byAgentInvite: record.kind === 'agent' });
	noteJoinedVia(id, 'invite');
	return role;
}
/** the collapsed "N failed invite joins" row (Toasts, the Connect drawer, the VR panel)
 * @type {import('svelte/store').Writable<import('./inviteLimits.js').FailedSummary>} */
export const failedInviteJoins = writable(joinGate.summary());
const publishFailed = () => failedInviteJoins.set(joinGate.summary());
/** are invite joins paused right now? */
export const inviteJoinsPaused = () => joinGate.paused();
/** the host's "Resume now" on the pause toast */
export function resumeInviteJoins() {
	joinGate.resume();
	publishFailed();
}
/** Dismiss on the collapsed row (a running pause stays) */
export function dismissFailedInviteJoins() {
	failedDials.clear();
	joinGate.dismiss();
	publishFailed();
}
/** one row approved or dismissed from Review @param {string} peerId */
export function forgetFailedInviteJoin(peerId) {
	failedDials.delete(String(peerId || '').toLowerCase());
	joinGate.forget(peerId);
	publishFailed();
}
/** leaving the session forgets its counters */
export function resetInviteJoinGate() {
	failedDials.clear();
	joinGate.reset();
	publishFailed();
}

/** remember a dial's declared kind without an invite (the plain-link card) @param {string} peerId @param {any} kind */
export function noteDialKind(peerId, kind) {
	if (kind === 'agent') dialKinds.set(String(peerId || '').toLowerCase(), 'agent');
}

/**
 * What the cloud plugin's roles check reads, HOST-SIDE: the dial's own invite metadata and a
 * snapshot of the record it named (with the key — the plugin re-verifies the proof itself,
 * the roomAccess pattern). Null when this peer did not come in by an invite this session.
 * @param {string} peerId
 * `at` = when the dial arrived (the cloud judges the expiry then, never later).
 * @returns {{ meta: any, record: InviteRecord, role: string, at: number } | null}
 */
export function inviteGrantFor(peerId) {
	const g = grants.get(String(peerId || '').toLowerCase());
	if (!g) return null;
	const record = get(invites).find((r) => r.id === g.inviteId);
	if (!record) return null;
	return { meta: g.meta, record: JSON.parse(JSON.stringify(record)), role: record.role, at: g.at };
}

/** a peer left: its grant goes (a re-dial proves again) — the use stays spent @param {string} peerId */
export function dropInviteGrant(peerId) {
	grants.delete(String(peerId || '').toLowerCase());
}

/**
 * settings-map-114: did THIS host let this peer in by an AGENT invite, on its current connection? Reads only the
 * admission row this tab wrote when the proof checked out (the invite record's own kind): no roster row, no kind a
 * dial declares. A row whose peer has left since (`noteAdmittedLeft`) is no longer current; the next checked dial
 * writes a new one. The trust book (agent/confirmGate) asks this, nothing else does.
 * @param {string} peerId
 */
export function admittedAgent(peerId) {
	const g = grants.get(String(peerId || '').toLowerCase());
	return !!g && g.byAgentInvite === true && !g.left;
}

/** the agent invite of `admittedAgent`, or null @param {string} peerId @returns {string | null} */
export function admittedInviteOf(peerId) {
	return admittedAgent(peerId) ? (grants.get(String(peerId || '').toLowerCase())?.inviteId ?? null) : null;
}

// ---------------------------------------------------------------- host: take jobs (plan 90 A6)

/**
 * plan 90 A6 (sec A6.1): the agent invites whose agent may take tasks from THIS tab's AI apps without the `agents`
 * question: the host's own pre-answer, kept in this tab's page memory only (never saved, never in a link, a token or a
 * wire message, so no agent can set or read it). A reload forgets it; revoking or forgetting the invite ends it.
 * @type {import('svelte/store').Writable<Set<string>>}
 */
export const takeJobsInvites = writable(new Set());
/** the switch's words */
export const TAKE_JOBS_WORDS = {
	label: 'Let my AI apps give this agent tasks without asking me',
	help: 'This session only. Each task may swap the model of the one object it names, once; every new task is a new swap. I am still asked before anything else is removed or replaced.',
	stop: 'Ask again',
	stopTip: 'Your AI apps ask you again before they give this agent a task'
};
/** an invite the switch may be on for: an agent invite with Edit (sec D5: none for View), not revoked @param {any} r */
const takesJobsKind = (r) => !!r && r.kind === 'agent' && r.role === 'edit' && inviteState(r, Date.now()) !== 'revoked';
/** may this invite carry the switch? @param {string} inviteId */
export const takeJobsOffered = (inviteId) => takesJobsKind(get(invites).find((r) => r.id === inviteId));
/** the person's own press (the switch on the invite sheet) @param {string} inviteId @param {boolean} on */
export function setTakeJobs(inviteId, on) {
	const id = String(inviteId || '');
	const had = get(takeJobsInvites);
	if (!on && !had.has(id)) return;
	if (on && !takeJobsOffered(id)) return;
	const next = new Set(had);
	if (on) next.add(id);
	else next.delete(id);
	takeJobsInvites.set(next);
}
/**
 * plan 90 A6: does this agent take tasks without asking? Only an agent this tab admitted by an Edit invite with the
 * switch on (another tab holds no admission rows, so the switch never answers another person's question).
 * @param {string} peerId
 */
export function takesJobs(peerId) {
	const id = admittedInviteOf(peerId);
	if (!id || !get(takeJobsInvites).has(id) || !takeJobsOffered(id)) return false;
	// "this agent": only the FIRST agent the invite let in, never a later one on the same link
	let first = '';
	let at = Infinity;
	for (const [pid, g] of grants) if (g.inviteId === id && g.byAgentInvite && g.at < at) [first, at] = [pid, g.at];
	return first === String(peerId || '').toLowerCase();
}

/** this peer's connection ended: its admission row stops counting for `admittedAgent` (the row itself stays, for the
 * roles check and the Users row) @param {string} peerId */
export function noteAdmittedLeft(peerId) {
	const g = grants.get(String(peerId || '').toLowerCase());
	if (g) g.left = true;
}

/** Does this invite still stand for the people who came in by it: listed, not revoked, not expired (all uses spent
 * still stands). @param {string} id @param {number} [now] */
export function inviteStillGood(id, now = Date.now()) {
	invites.sync(); // a relink asks this: the list as it is now
	const record = get(invites).find((r) => r.id === id);
	if (!record) return false;
	const state = inviteState(record, now);
	return state === 'active' || state === 'used';
}

/** the invite a peer came in by (for Users: "Revoke invite" on its row) @param {string} peerId */
export function inviteIdOf(peerId) {
	return grants.get(String(peerId || '').toLowerCase())?.inviteId ?? null;
}

// fill "used by <name>" in when a joiner's profile name arrives
userdata.subscribe((rows) => {
	if (!Array.isArray(rows) || !get(invites).length) return;
	const named = (/** @type {InviteRecord} */ r) => rows.reduce((out, row) => (Array.isArray(row) && row[1] ? nameUse(out, row[0], row[1]) : out), r);
	// `update` looks at the stored list first and tells the listeners what it finds there
	if (get(invites).some((r) => named(r) !== r)) invites.update((list) => list.map(named));
});

// ---------------------------------------------------------------- joiner

/** the invite this tab was opened with: the host it is for and the token @type {{ host: string, token: string } | null} */
let joinInvite = null;

/**
 * Read an invite out of a hash (boot or a pasted link) and CONSUME it: the token is kept in
 * memory and the URL keeps everything but `invite=…` (replaceState — no history entry ever
 * holds it). Returns what it found.
 * @param {string} hash
 * @returns {{ peerId: string, agent: boolean, invite: boolean }}
 */
export function captureInviteHash(hash) {
	const p = parseHashParams(hash);
	if (p.agent) bootAgent = true;
	if (p.invite && p.peerId) joinInvite = { host: p.peerId.toLowerCase(), token: p.invite };
	if (/(^|&)invite=/i.test(String(hash || '').replace(/^#/, ''))) scrubInviteFromUrl();
	return { peerId: p.peerId, agent: p.agent, invite: !!p.invite };
}

/** the URL minus `&invite=…` (every other param stays for its own reader) */
function scrubInviteFromUrl() {
	if (typeof location === 'undefined' || typeof history === 'undefined') return;
	const h = location.hash.replace(/&invite=[^&~]*/i, '');
	try {
		history.replaceState(history.state, '', location.pathname + location.search + (h && h !== '#' ? h : ''));
	} catch {
		/* a sandboxed frame: the hash stays, the token still only lives in this tab */
	}
}

/**
 * What our dial to `hostId` carries, as `metadata.invite` — only for the host the invite
 * names. @param {string} myId @param {string} hostId
 */
export function joinerInviteMeta(myId, hostId) {
	if (!joinInvite || !myId || joinInvite.host !== String(hostId || '').toLowerCase()) return undefined;
	return dialInvite(joinInvite.token, String(myId).toLowerCase(), joinInvite.host) ?? undefined;
}

/** is our dial to this host an invite? (the join toast says so) @param {string} hostId */
export const dialingWithInvite = (hostId) => !!joinInvite && joinInvite.host === String(hostId || '').toLowerCase();

/** forget the joiner's invite (a removal ends it — peerModeration; also a test seam) */
export function clearJoinInvite() {
	joinInvite = null;
}
