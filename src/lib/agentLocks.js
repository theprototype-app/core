// 113-consent row 6 (Q7, flag ai-together-3): per-agent object locks. A LEAF (the group-3 numbers only).
//
// An agent working in THIS tab (the connector, or the in-app assistant) locks objects with update_objects {lock: true}.
// Its locks ride this tab's own lock set (lockHeld.lockMessage keeps them in every `lock` message, so the person's own
// selection never drops them) and the message names the agent per object (`agents`, uuid -> name), so other tabs say
// who holds it (lockNote). At most LOCKS_PER_AGENT per agent; each lock ends when the agent disconnects, after
// LOCK_IDLE_MS without an edit to that object, when the person selects the object (they take it), or when the host asks
// for it (lockControl.applyLockRequest). The person's own 5-minute "Still editing?" check leaves these alone.
import { LOCKS_PER_AGENT, LOCK_IDLE_MS } from './ai/together3.js';

/** @type {Map<string, {by: string, touched: number}>} uuid -> the agent holding it in this tab, last edit (Date.now) */
const pinned = new Map();
/** @type {Map<string, Map<string, string>>} peer id -> (uuid -> agent name), other tabs' agent locks */
const remote = new Map();

/** the agent name a tool call runs as (personTools' byOf) @param {any} opts */
export const agentByOf = (opts) => (opts?.by && opts.by !== 'AI assistant' ? (opts.by === 'AI app' ? 'An AI app' : String(opts.by)) : 'The assistant');

/** every object an agent in this tab holds */
export const agentPinned = () => [...pinned.keys()];
/** is `uuid` held by an agent in this tab @param {string} uuid */
export const isAgentPinned = (uuid) => pinned.has(uuid);
/** the agent in this tab holding `uuid`, or null @param {string} uuid */
export const agentOfLock = (uuid) => pinned.get(uuid)?.by ?? null;
/** the objects `by` holds @param {string} by */
export const locksOf = (by) => [...pinned].filter(([, v]) => v.by === by).map(([u]) => u);
/** the agents holding locks in this tab */
export const lockingAgents = () => [...new Set([...pinned.values()].map((v) => v.by))];

/**
 * `by` holds `uuid` from now on. '' = held; else why not.
 * @param {string} uuid @param {string} by @param {number} [now]
 */
export function pinAgentLock(uuid, by, now = Date.now()) {
	const had = pinned.get(uuid);
	if (had && had.by !== by) return 'locked by ' + had.by + ' (agent)';
	if (!had && locksOf(by).length >= LOCKS_PER_AGENT) return 'at most ' + LOCKS_PER_AGENT + ' locks per agent: let some go first (update_objects {lock: false})';
	pinned.set(uuid, { by, touched: now });
	return '';
}

/** let go of these (null = all; `by` = only that agent's) @param {string[] | null} uuids @param {string} [by] @returns {string[]} the ones let go */
export function unpinAgentLocks(uuids, by) {
	/** @type {string[]} */
	const out = [];
	for (const u of uuids ?? [...pinned.keys()]) {
		const p = pinned.get(u);
		if (p && (by === undefined || p.by === by)) (pinned.delete(u), out.push(u));
	}
	return out;
}

/** an edit of `uuid` went out from this tab: its agent lock's 10 minutes start again @param {string} uuid @param {number} [now] */
export function touchAgentLock(uuid, now = Date.now()) {
	const p = pinned.get(uuid);
	if (p) p.touched = now;
}

/** agent locks with no edit for LOCK_IDLE_MS @param {number} [now] @param {number} [idleMs] */
export function idleAgentLocks(now = Date.now(), idleMs = LOCK_IDLE_MS) {
	return [...pinned].filter(([, v]) => now - v.touched >= idleMs).map(([u]) => u);
}

/** the `agents` field of our `lock` message (uuid -> agent name), or undefined @param {string[]} uuids */
export function agentsField(uuids) {
	/** @type {Record<string, string>} */
	const o = {};
	for (const u of uuids) {
		const p = pinned.get(u);
		if (p) o[u] = p.by.slice(0, 64);
	}
	return Object.keys(o).length ? o : undefined;
}

/** a peer's `lock` set arrived: its agent names replace what we knew @param {string} peerId @param {any} agents */
export function noteRemoteAgents(peerId, agents) {
	if (!agents || typeof agents !== 'object' || Array.isArray(agents)) return void remote.delete(peerId);
	/** @type {Map<string, string>} */
	const m = new Map();
	for (const [u, n] of Object.entries(agents)) if (typeof n === 'string' && n) m.set(u, n.slice(0, 64));
	if (m.size) remote.set(peerId, m);
	else remote.delete(peerId);
}

/** the agent holding `uuid` for `peerId`, or '' @param {string} peerId @param {string} uuid */
export const remoteAgentOf = (peerId, uuid) => remote.get(peerId)?.get(uuid) ?? '';

/** that peer left @param {string} peerId */
export function forgetRemoteAgents(peerId) {
	remote.delete(peerId);
}

export function resetAgentLocksForTest() {
	pinned.clear();
	remote.clear();
}
