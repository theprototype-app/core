// agentchat-via-host: THE HOST FORWARDS an agent's whole message to another agent the sender has no link to
// (a star session: everyone linked to the host only). PURE (imports nothing; the unit layer runs it).
//
//   hop 1  sender -> host    the usual `agentchat` message + `relayTo: <target peer id>`
//   hop 2  host -> target    a REBUILT message, `from` = the hop-1 CONNECTION's peer id, + `relayed: true`
//
// The rules (they hold whatever a peer sends):
//   - the sender is the connection: a `from` that is not the connection's id is refused, never rewritten;
//   - both ends are agents by the host's own admission record, both linked to the host, neither muted;
//   - both ends announced the `af` capability on their own link to the host: a page that did not is never sent a copy;
//   - whole text only: nothing but id, chatId, to, text, replyTo and ownerAnswer is copied;
//   - 30 a minute per sender, 120 a minute per target; over = dropped; a window ends with time, not with a link;
//   - the receiver believes `relayed` only on an agent page, on its link to the host it joined, when that host
//     announced `af`, and for a sender its session list marks as an agent (acceptRelayed).

/** forwarded messages one sender may ask for in a minute (the inbox's own AGENT_RATE_MAX) */
export const RELAY_PER_SENDER = 30;
/** forwarded messages one target gets in a minute, from every sender together */
export const RELAY_PER_TARGET = 120;
/** characters of one forwarded text (agentInboxCore's MAX_TEXT) */
export const RELAY_TEXT_MAX = 20_000;
/** peers with a live rate window, per side; a new one over this is refused until a window ends */
export const RELAY_WINDOWS_MAX = 256;

const ID = /^[A-Za-z0-9_.:-]{1,64}$/;
const ANSWERS = new Set(['allowed', 'denied', 'unasked']);
/** every field a hop-1 message may carry (`name` is read by nobody: the receiver takes the session list's) */
const HOP1_FIELDS = new Set(['type', 'id', 'chatId', 'from', 'to', 'text', 'replyTo', 'ownerAnswer', 'name', 'relayTo']);

/** every field a hop-2 message carries */
const HOP2_FIELDS = new Set(['type', 'id', 'chatId', 'from', 'to', 'text', 'replyTo', 'ownerAnswer', 'relayed']);

/** @param {unknown} v */
const isId = (v) => typeof v === 'string' && ID.test(v);
/** @param {unknown} v */
const low = (v) => String(v ?? '').toLowerCase();

/**
 * @typedef {object} RelayFacts what the HOST knows, asked per message
 * @property {() => boolean} hosting this page hosts the session
 * @property {() => string | null} selfId
 * @property {(id: string) => boolean} isAgent by the host's admission record
 * @property {(id: string) => boolean} linked an open link from the host to that peer
 * @property {(id: string) => boolean} muted host Mute in the agent chat, or a muted connector
 * @property {(id: string) => boolean} announced that peer announced the `af` capability on its link to the host
 */

/**
 * The host's forwarder. `forward` decides and builds; the caller sends `msg` on `to`'s link.
 * @param {RelayFacts} facts @param {() => number} [now]
 */
export function createChatRelay(facts, now = Date.now) {
	/** @type {Map<string, number[]>} */
	const bySender = new Map();
	/** @type {Map<string, number[]>} */
	const byTarget = new Map();
	/** @type {{forwarded: number, refused: number, why: Record<string, number>}} */
	const stats = { forwarded: 0, refused: 0, why: {} };

	/** @param {string} why @returns {{ok: false, why: string}} */
	function no(why) {
		stats.refused++;
		stats.why[why] = (stats.why[why] ?? 0) + 1;
		return { ok: false, why };
	}

	/** @param {Map<string, number[]>} map @param {string} key @param {number} t */
	const recent = (map, key, t) => (map.get(key) ?? []).filter((x) => t - x < 60_000);

	/**
	 * A hop-1 message (`relayTo` present) from the connection `fromPeer`.
	 * @param {string} fromPeer the CONNECTION's peer id @param {any} data
	 * @returns {{ok: true, to: string, msg: any} | {ok: false, why: string}}
	 */
	function forward(fromPeer, data) {
		if (!facts.hosting()) return no('not the host');
		if (!data || typeof data !== 'object') return no('shape');
		const from = low(fromPeer);
		const to = low(data.relayTo);
		const me = low(facts.selfId());
		if (!isId(from) || !isId(data.relayTo)) return no('shape');
		if (data.from !== undefined && low(data.from) !== from) return no('forged from');
		if (to === from || to === me) return no('target');
		// one fixed word: the refusal counts are keyed by it, never by a name a peer wrote
		for (const k of Object.keys(data)) if (!HOP1_FIELDS.has(k)) return no('field');
		if (!isId(data.id) || !isId(data.chatId)) return no('shape');
		if (typeof data.text !== 'string' || !data.text || data.text.length > RELAY_TEXT_MAX) return no('text');
		const toWord = low(data.to);
		if (toWord !== to && toWord !== 'agents') return no('to');
		if (data.replyTo !== undefined && !isId(data.replyTo)) return no('shape');
		if (data.ownerAnswer !== undefined && !ANSWERS.has(data.ownerAnswer)) return no('shape');
		if (!facts.isAgent(from) || !facts.isAgent(to)) return no('not an agent');
		if (facts.muted(from) || facts.muted(to)) return no('muted');
		if (!facts.linked(to)) return no('target not linked');
		// only between pages that announced it (asked of the host's own record of each link; absent = no)
		if (facts.announced?.(from) !== true) return no('sender older');
		if (facts.announced?.(to) !== true) return no('target older');
		const t = now();
		const sent = recent(bySender, from, t);
		if (sent.length >= RELAY_PER_SENDER) return no('sender rate');
		const got = recent(byTarget, to, t);
		if (got.length >= RELAY_PER_TARGET) return no('target rate');
		if ((!bySender.has(from) && !room(bySender, t)) || (!byTarget.has(to) && !room(byTarget, t))) return no('busy');
		sent.push(t);
		got.push(t);
		bySender.set(from, sent);
		byTarget.set(to, got);
		/** @type {any} */
		const msg = { type: 'agentchat', id: data.id, chatId: data.chatId, from, to: toWord, text: data.text, relayed: true };
		if (data.replyTo !== undefined) msg.replyTo = data.replyTo;
		if (data.ownerAnswer !== undefined) msg.ownerAnswer = data.ownerAnswer;
		stats.forwarded++;
		return { ok: true, to, msg };
	}

	/** drop the windows that have ended; true = there is room for one more peer @param {Map<string, number[]>} map @param {number} t */
	function room(map, t) {
		if (map.size < RELAY_WINDOWS_MAX) return true;
		for (const key of [...map.keys()]) if (!recent(map, key, t).length) map.delete(key);
		return map.size < RELAY_WINDOWS_MAX;
	}

	/**
	 * A peer left. Its windows STAY until they end with time: a peer that comes back inside the minute is still
	 * counted. Only the ended ones are dropped here.
	 * @param {string} _peerId
	 */
	function forget(_peerId) {
		const t = now();
		for (const map of [bySender, byTarget]) for (const key of [...map.keys()]) if (!recent(map, key, t).length) map.delete(key);
	}

	return { forward, forget, stats: () => ({ forwarded: stats.forwarded, refused: stats.refused, why: { ...stats.why } }) };
}

/**
 * Whether a page HOSTS its session: it has an id and joined nobody. "No host recorded" alone does not say so: that
 * is also true on a page whose own join request is still waiting and on one whose host is away. A page that was
 * approved by anyone, that waits for its host to come back, or that has a request of its own out, is not a host.
 * @param {{host: string | null, selfId: string | null, approvedBy: number, hostAway: boolean, asking: boolean}} f
 *   host = the host this page joined; approvedBy = how many peers approved this page; asking = a join request of
 *   this page's own is waiting on a link
 * @returns {boolean}
 */
export function hostsSession(f) {
	return !!f && f.host === null && !!f.selfId && f.approvedBy === 0 && f.hostAway === false && f.asking === false;
}

/**
 * THE RECEIVER's rule for a hop-2 message: who it is from, or null (drop it). Believed only on an AGENT page, on
 * the link to the host this page joined, when that host announced `af`, for a sender this page's session list
 * marks as an agent and that is neither that host nor this page; addressed to this page or to "agents".
 * @param {string} connPeer the CONNECTION's peer id @param {any} data
 * @param {string | null} host the host this page joined (null on the host itself) @param {string | null} selfId
 * @param {{agentPage: boolean, hostAnnounced: boolean, listed: (id: string) => boolean}} [scope] this page's own facts (absent = drop)
 * @returns {string | null}
 */
export function acceptRelayed(connPeer, data, host, selfId, scope) {
	if (!data || data.relayed !== true || data.relayTo !== undefined) return null;
	if (!scope || scope.agentPage !== true || scope.hostAnnounced !== true) return null;
	const via = low(connPeer);
	if (!host || via !== low(host)) return null;
	// whole text only, as the host builds it: nothing else rides a forwarded copy
	for (const k of Object.keys(data)) if (!HOP2_FIELDS.has(k)) return null;
	if (!isId(data.from) || !isId(data.id) || !isId(data.chatId) || typeof data.text !== 'string' || !data.text) return null;
	if (data.text.length > RELAY_TEXT_MAX) return null;
	if (data.replyTo !== undefined && !isId(data.replyTo)) return null;
	if (data.ownerAnswer !== undefined && !ANSWERS.has(data.ownerAnswer)) return null;
	const from = low(data.from);
	const me = low(selfId);
	if (!me || from === via || from === me) return null;
	const to = low(data.to);
	if (to !== me && to !== 'agents') return null;
	if (scope.listed(from) !== true) return null;
	return from;
}

/**
 * The WIRE shape of a message that carries `relayTo` or `relayed` (wireValidate asks this before any handler runs):
 * only the fields of that hop, ids as ids, a whole text within the cap, never both marks.
 * @param {any} d @returns {boolean}
 */
export function relayShapeOk(d) {
	if (!d || typeof d !== 'object') return false;
	const hop1 = d.relayTo !== undefined;
	const hop2 = d.relayed !== undefined;
	if (hop1 === hop2) return false;
	const fields = hop1 ? HOP1_FIELDS : HOP2_FIELDS;
	for (const k of Object.keys(d)) if (!fields.has(k)) return false;
	if (hop1 ? !isId(d.relayTo) : d.relayed !== true) return false;
	if (hop1 ? d.from !== undefined && !isId(d.from) : !isId(d.from)) return false;
	if (!isId(d.id) || !isId(d.chatId) || !isId(d.to)) return false;
	if (typeof d.text !== 'string' || !d.text || d.text.length > RELAY_TEXT_MAX) return false;
	if (d.replyTo !== undefined && !isId(d.replyTo)) return false;
	if (d.ownerAnswer !== undefined && !ANSWERS.has(d.ownerAnswer)) return false;
	if (hop1 && d.name !== undefined && (typeof d.name !== 'string' || d.name.length > 64)) return false;
	return true;
}
