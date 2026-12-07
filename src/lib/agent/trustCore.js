// settings-map-114 (lane trust-duration) — TRUST LEVEL PER AGENT / PER INVITE, WITH A DURATION. The policy, pure.
//
// What it decides: when the HOST's tab answers an invited agent's question (confirmGate.handleConfirmRelay) with a yes
// and no card. Nothing else. The book lives in the host's tab only; the asker sends no trust field and none is read.
//
//   level     ask (default, and where everything ends) · kind (one look kind) · all (the tools of TRUST_ALL_TOOLS)
//   duration  task (quiet for TASK_IDLE_MS, or TASK_MAX_MS, or the host's Stop) · hour · session
//   scope     agent (the peer id the host's connection table gives) · invite (the id in the host's admission record)
//
// A per-agent grant, while it stands, is the answer for that agent. When one ends (time, Stop, Revoke) that agent is
// PINNED at ask until it leaves or the host grants again: the invite's level does not come back for it.
// FAIL CLOSED: no record, no invite id, a dead invite, a tool outside the tables, an unknown level / duration, a time
// that is not a finite number, a wall clock seen to go backwards = ask.
// Never covered, by any level: undo_last (undo, a plan, a mass delete ride it), the relay question, the Chat question,
// a reference image's picture. They never reach `allows` with a covered tool name, and the tables do not list them.

import { LOOK_GRANT_KINDS, LOOK_KIND_WORDS, lookKindOf, LOOK_KIND_OF_TOOL } from './confirmCore.js';

export const TRUST_LEVELS = /** @type {const} */ (['ask', 'kind', 'all']);
export const TRUST_DURATIONS = /** @type {const} */ (['task', 'hour', 'session']);
/** a task grant ends after this long with no question from its agent */
export const TASK_IDLE_MS = 2 * 60 * 1000;
/** a task grant never lasts longer than this */
export const TASK_MAX_MS = 15 * 60 * 1000;
export const HOUR_MS = 60 * 60 * 1000;
/** a wall clock this far behind a grant's start has gone backwards: the grant ends */
export const CLOCK_BACK_MS = 5000;
/** the lines the log keeps (this page only) */
export const TRUST_LOG_MAX = 50;

/** what `all` covers: the look-kind tools and the scene-wide shader / scene-row tools. A FIXED table of the host's own. */
export const TRUST_ALL_TOOLS = /** @type {readonly string[]} */ (Object.freeze([...Object.keys(LOOK_KIND_OF_TOOL), 'create_shader', 'edit_shader', 'shader_code', 'update_objects']));

export const TRUST_WORDS = Object.freeze({
	ask: 'Ask every time',
	all: 'every look and shader change',
	durations: /** @type {Record<string, string>} */ ({ task: 'this task', hour: '1 hour', session: 'this session' }),
	ends: /** @type {Record<string, string>} */ ({ time: 'the time is over', quiet: 'the task went quiet', stop: 'Stop', revoked: 'you took it back', left: 'it left', clock: 'the clock changed', invite: 'the invite ended' })
});

/**
 * @typedef {{level: 'kind' | 'all', kind: string, duration: 'task' | 'hour' | 'session', at: number, mono: number, last: number, lastMono: number}} TrustGrant
 * @typedef {{now: () => number, mono: () => number, isAgent: (peerId: string) => boolean, inviteOf: (peerId: string) => string | null,
 *   inviteLive: (inviteId: string) => boolean, connected?: (peerId: string) => boolean, nameOf?: (peerId: string) => string, inviteName?: (inviteId: string) => string, onChange?: () => void}} TrustFacts
 */

const lc = (/** @type {unknown} */ id) => (typeof id === 'string' ? id.toLowerCase() : '');
const fin = (/** @type {unknown} */ n) => typeof n === 'number' && Number.isFinite(n);

/** what a grant covers, in the card's words @param {{level: string, kind: string}} g */
export const trustWhat = (g) => (g.level === 'all' ? TRUST_WORDS.all : (LOOK_KIND_WORDS[g.kind] ?? g.kind));

/** does this grant cover this tool (the TOOL's own kind, from this tab's table) @param {{level: string, kind: string}} g @param {unknown} tool */
export function grantCovers(g, tool) {
	if (typeof tool !== 'string') return false;
	if (g.level === 'all') return TRUST_ALL_TOOLS.includes(tool);
	if (g.level === 'kind') return !!g.kind && lookKindOf(tool) === g.kind;
	return false;
}

/**
 * Why a grant is over at this instant, or '' while it stands. Anything unreadable is over.
 * @param {TrustGrant} g @param {number} now @param {number} mono @returns {string} a key of TRUST_WORDS.ends
 */
export function grantEnded(g, now, mono) {
	if (!g || ![g.at, g.mono, g.last, g.lastMono, now, mono].every(fin)) return 'clock';
	if (!TRUST_DURATIONS.includes(/** @type {any} */ (g.duration))) return 'time';
	if (now < g.at - CLOCK_BACK_MS || mono < g.mono) return 'clock';
	if (g.duration === 'session') return '';
	const ttl = g.duration === 'hour' ? HOUR_MS : TASK_MAX_MS;
	if (now - g.at >= ttl || mono - g.mono >= ttl) return 'time';
	if (g.duration === 'task' && (now - g.last >= TASK_IDLE_MS || mono - g.lastMono >= TASK_IDLE_MS)) return 'quiet';
	return '';
}

/** seconds a grant has left (undefined: no clock ends it) @param {TrustGrant} g @param {number} now @param {number} mono */
export function grantLeftS(g, now, mono) {
	if (g.duration === 'session') return undefined;
	const ttl = g.duration === 'hour' ? HOUR_MS : TASK_MAX_MS;
	let left = Math.min(ttl - (now - g.at), ttl - (mono - g.mono));
	if (g.duration === 'task') left = Math.min(left, TASK_IDLE_MS - (now - g.last), TASK_IDLE_MS - (mono - g.lastMono));
	return Math.max(0, Math.round(left / 1000));
}

/**
 * The host's book. One per page (confirmGate holds it); tests make their own with their own clocks.
 * @param {TrustFacts} facts
 */
export function createTrust(facts) {
	/** agent peer id -> its grants @type {Map<string, TrustGrant[]>} */
	const agents = new Map();
	/** invite id -> its grants @type {Map<string, TrustGrant[]>} */
	const invitesHeld = new Map();
	/** agents pinned at ask @type {Set<string>} */
	const pinned = new Set();
	/** @type {{at: number, text: string}[]} */
	const log = [];

	const changed = () => {
		try {
			facts.onChange?.();
		} catch {}
	};
	const say = (/** @type {string} */ text) => {
		log.unshift({ at: facts.now(), text });
		log.length = Math.min(log.length, TRUST_LOG_MAX);
	};
	const agentName = (/** @type {string} */ id) => String(facts.nameOf?.(id) ?? id.toUpperCase()).slice(0, 60);
	const inviteLabel = (/** @type {string} */ id) => 'Every agent on the invite ' + String(facts.inviteName?.(id) ?? id).slice(0, 40);
	const subject = (/** @type {'agent' | 'invite'} */ scope, /** @type {string} */ id) => (scope === 'agent' ? agentName(id) : inviteLabel(id));

	/** drop what is over, with its line; a per-agent end pins */
	function sweep() {
		const now = facts.now();
		const mono = facts.mono();
		let any = false;
		// an agent that is gone (the host's own connection table): its grants and its pin go with it
		if (facts.connected) {
			for (const id of [...agents.keys(), ...pinned]) {
				if (safe(() => /** @type {any} */ (facts).connected(id))) continue;
				if (agents.delete(id)) say(agentName(id) + ': back to asking (' + TRUST_WORDS.ends.left + ')');
				pinned.delete(id);
				any = true;
			}
		}
		for (const [scope, book] of /** @type {const} */ ([['agent', agents], ['invite', invitesHeld]])) {
			for (const [id, list] of [...book]) {
				const dead = scope === 'invite' && !safe(() => facts.inviteLive(id));
				const keep = [];
				for (const g of list) {
					const why = dead ? 'invite' : grantEnded(g, now, mono);
					if (!why) keep.push(g);
					else {
						any = true;
						if (scope === 'agent') pinned.add(id);
						say(subject(scope, id) + ': back to asking for ' + trustWhat(g) + ' (' + TRUST_WORDS.ends[why] + ')');
					}
				}
				if (keep.length) book.set(id, keep);
				else book.delete(id);
			}
		}
		if (any) changed();
		return any;
	}
	/** @template T @param {() => T} fn @returns {T | false} */
	function safe(fn) {
		try {
			return fn();
		} catch {
			return false;
		}
	}

	/**
	 * The person's press. Returns false (and grants nothing) for anything it does not know.
	 * @param {'agent' | 'invite'} scope @param {string} id a peer id / an invite id
	 * @param {{level: string, kind?: string, duration: string}} what
	 * @param {string} [fromRow] an invite grant only: the agent whose row the person pressed it on. That one agent's pin
	 *   is lifted (the press on its own row is the host granting again, for it); no other agent's pin is touched
	 */
	function grant(scope, id, what, fromRow) {
		const key = scope === 'agent' ? lc(id) : typeof id === 'string' ? id : '';
		if (!key || (scope !== 'agent' && scope !== 'invite')) return false;
		if (what?.level !== 'kind' && what?.level !== 'all') return false;
		if (!TRUST_DURATIONS.includes(/** @type {any} */ (what.duration))) return false;
		const kind = what.level === 'kind' ? String(what.kind ?? '') : '';
		if (what.level === 'kind' && !LOOK_GRANT_KINDS.includes(/** @type {any} */ (kind))) return false;
		// a task is one agent's work: an invite has no task
		if (scope === 'invite' && what.duration === 'task') return false;
		if (scope === 'agent' && !safe(() => facts.isAgent(key))) return false;
		if (scope === 'invite' && !safe(() => facts.inviteLive(key))) return false;
		const now = facts.now();
		const mono = facts.mono();
		if (!fin(now) || !fin(mono)) return false;
		sweep();
		const book = scope === 'agent' ? agents : invitesHeld;
		/** @type {TrustGrant} */
		const g = { level: what.level, kind, duration: /** @type {any} */ (what.duration), at: now, mono, last: now, lastMono: mono };
		// one grant per (level, kind): the new press replaces the old one, it never adds time to it silently
		book.set(key, [...(book.get(key) ?? []).filter((o) => !(o.level === g.level && o.kind === g.kind)), g]);
		if (scope === 'agent') pinned.delete(key);
		else if (typeof fromRow === 'string' && safe(() => facts.isAgent(lc(fromRow))) && safe(() => facts.inviteOf(lc(fromRow))) === key) pinned.delete(lc(fromRow));
		say(subject(scope, key) + ': allowed ' + trustWhat(g) + ' without asking, for ' + TRUST_WORDS.durations[g.duration]);
		changed();
		return true;
	}

	/**
	 * Is this agent's question answered yes with no card? Reads only this book and the host's own facts.
	 * @param {string} peerId the asker, as the host's connection names it @param {unknown} tool
	 * @returns {{scope: 'agent' | 'invite', level: string, duration: string, leftS?: number} | null}
	 */
	function allows(peerId, tool) {
		const id = lc(peerId);
		if (!id || typeof tool !== 'string' || !safe(() => facts.isAgent(id))) return null;
		sweep();
		const now = facts.now();
		const mono = facts.mono();
		if (!fin(now) || !fin(mono)) return null;
		const mine = agents.get(id);
		if (mine?.length) {
			// a question from the agent is what keeps its task alive (any question: the task is its work, not one tool)
			for (const g of mine)
				if (g.duration === 'task') {
					g.last = now;
					g.lastMono = mono;
				}
			const g = mine.find((o) => grantCovers(o, tool));
			return g ? { scope: 'agent', level: g.level, duration: g.duration, leftS: grantLeftS(g, now, mono) } : null;
		}
		if (pinned.has(id)) return null;
		const inviteId = safe(() => facts.inviteOf(id));
		if (!inviteId || typeof inviteId !== 'string' || !safe(() => facts.inviteLive(inviteId))) return null;
		const g = (invitesHeld.get(inviteId) ?? []).find((o) => grantCovers(o, tool));
		return g ? { scope: 'invite', level: g.level, duration: g.duration, leftS: grantLeftS(g, now, mono) } : null;
	}

	/** take it back, at once @param {'agent' | 'invite'} scope @param {string} id @param {string} [why] a key of TRUST_WORDS.ends */
	function revoke(scope, id, why = 'revoked') {
		const key = scope === 'agent' ? lc(id) : String(id ?? '');
		const book = scope === 'agent' ? agents : invitesHeld;
		const had = book.get(key) ?? [];
		book.delete(key);
		if (scope === 'agent' && key && why !== 'left') pinned.add(key);
		if (had.length) say(subject(scope, key) + ': back to asking (' + (TRUST_WORDS.ends[why] ?? TRUST_WORDS.ends.revoked) + ')');
		if (had.length || scope === 'agent') changed();
		return had.length > 0;
	}

	/** everything, at once (Settings ▸ Privacy ▸ Revoke all) */
	function revokeAll() {
		for (const id of [...agents.keys()]) revoke('agent', id);
		for (const id of [...invitesHeld.keys()]) revoke('invite', id);
	}

	/** the host pressed Stop for this agent ('agents' = Stop all): its task grants end @param {string} peerId */
	function stopped(peerId) {
		const all = peerId === 'agents';
		const id = lc(peerId);
		let any = false;
		for (const [key, list] of [...agents]) {
			if (!all && key !== id) continue;
			const keep = list.filter((g) => g.duration !== 'task');
			if (keep.length === list.length) continue;
			any = true;
			pinned.add(key);
			if (keep.length) agents.set(key, keep);
			else agents.delete(key);
			say(agentName(key) + ': back to asking (' + TRUST_WORDS.ends.stop + ')');
		}
		if (any) changed();
		return any;
	}

	/** the agent left: its grants and its pin go (a new id is a new agent; the invite's level is the invite's) @param {string} peerId */
	function peerLeft(peerId) {
		const id = lc(peerId);
		if (!id) return;
		const had = agents.has(id);
		if (had) revoke('agent', id, 'left');
		if (pinned.delete(id) && !had) changed();
	}

	/**
	 * What the owner's row shows for one agent.
	 * @param {string} peerId
	 * @returns {{agent: {level: string, kind: string, what: string, duration: string, leftS?: number}[], invite: {level: string, kind: string, what: string, duration: string, leftS?: number}[], inviteId: string | null, pinned: boolean, text: string}}
	 */
	function view(peerId) {
		const id = lc(peerId);
		sweep();
		const now = facts.now();
		const mono = facts.mono();
		const show = (/** @type {TrustGrant[]} */ list) => list.map((g) => ({ level: g.level, kind: g.kind, what: trustWhat(g), duration: g.duration, leftS: grantLeftS(g, now, mono) }));
		const inviteId = safe(() => facts.inviteOf(id)) || null;
		const agent = show(agents.get(id) ?? []);
		const isPinned = pinned.has(id);
		const invite = inviteId && !agent.length && !isPinned && safe(() => facts.inviteLive(inviteId)) ? show(invitesHeld.get(inviteId) ?? []) : [];
		const line = (/** @type {{what: string, duration: string, leftS?: number}} */ r) => r.what + ', ' + TRUST_WORDS.durations[r.duration] + (r.leftS !== undefined ? ' (' + leftWords(r.leftS) + ' left)' : '');
		const text = agent.length ? 'Without asking: ' + agent.map(line).join('; ') : invite.length ? 'Without asking (its invite): ' + invite.map(line).join('; ') : TRUST_WORDS.ask;
		return { agent, invite, inviteId, pinned: isPinned, text };
	}

	/** a line the gate writes itself (the card's own "This session", kept where it always was) @param {string} peerId @param {string} text */
	function note(peerId, text) {
		say(agentName(lc(peerId)) + ': ' + String(text).slice(0, 160));
		changed();
	}

	return { grant, allows, revoke, revokeAll, stopped, peerLeft, view, sweep, note, pinnedCount: () => pinned.size, log: () => log.map((l) => ({ ...l })), size: () => agents.size + invitesHeld.size };
}

/** "42 s" / "12 min" @param {number} s */
export function leftWords(s) {
	return s < 90 ? Math.max(0, Math.round(s)) + ' s' : Math.round(s / 60) + ' min';
}
