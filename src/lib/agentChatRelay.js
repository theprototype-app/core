// agentchat-via-host: THE HOST FORWARDS an agent's whole message to another agent the sender has no link to
// (a star session: everyone linked to the host only). PURE (imports nothing; the unit layer runs it).
//
//   hop 1  sender -> host    the usual `agentchat` message + `relayTo: <target peer id>`
//   hop 2  host -> target    a REBUILT message, `from` = the hop-1 CONNECTION's peer id, + `relayed: true`
//
// The rules (they hold whatever a peer sends):
//   - the sender is the connection: a `from` that is not the connection's id is refused, never rewritten;
//   - both ends are agents by the host's own admission record, both linked to the host, neither muted;
//   - whole text only: nothing but id, chatId, to, text, replyTo and ownerAnswer is copied;
//   - 30 a minute per sender, 120 a minute per target; over = dropped;
//   - the receiver believes `relayed` only on its link to the host it joined (acceptRelayed).

/** forwarded messages one sender may ask for in a minute (the inbox's own AGENT_RATE_MAX) */
export const RELAY_PER_SENDER = 30;
/** forwarded messages one target gets in a minute, from every sender together */
export const RELAY_PER_TARGET = 120;
/** characters of one forwarded text (agentInboxCore's MAX_TEXT) */
export const RELAY_TEXT_MAX = 20_000;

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
	const stats = { forwarded: 0, refused: 0, /** @type {Record<string, number>} */ why: {} };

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
		for (const k of Object.keys(data)) if (!HOP1_FIELDS.has(k)) return no('field ' + k);
		if (!isId(data.id) || !isId(data.chatId)) return no('shape');
		if (typeof data.text !== 'string' || !data.text || data.text.length > RELAY_TEXT_MAX) return no('text');
		const toWord = low(data.to);
		if (toWord !== to && toWord !== 'agents') return no('to');
		if (data.replyTo !== undefined && !isId(data.replyTo)) return no('shape');
		if (data.ownerAnswer !== undefined && !ANSWERS.has(data.ownerAnswer)) return no('shape');
		if (!facts.isAgent(from) || !facts.isAgent(to)) return no('not an agent');
		if (facts.muted(from) || facts.muted(to)) return no('muted');
		if (!facts.linked(to)) return no('target not linked');
		const t = now();
		const sent = recent(bySender, from, t);
		if (sent.length >= RELAY_PER_SENDER) return no('sender rate');
		const got = recent(byTarget, to, t);
		if (got.length >= RELAY_PER_TARGET) return no('target rate');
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

	/** a peer left: its windows go @param {string} peerId */
	function forget(peerId) {
		bySender.delete(low(peerId));
		byTarget.delete(low(peerId));
	}

	return { forward, forget, stats: () => ({ forwarded: stats.forwarded, refused: stats.refused, why: { ...stats.why } }) };
}

/**
 * THE RECEIVER's rule for a hop-2 message: who it is from, or null (drop it). Believed only on the link to the
 * host this page joined, for a sender that is neither that host nor this page.
 * @param {string} connPeer the CONNECTION's peer id @param {any} data
 * @param {string | null} host the host this page joined (null on the host itself) @param {string | null} selfId
 * @returns {string | null}
 */
export function acceptRelayed(connPeer, data, host, selfId) {
	if (!data || data.relayed !== true || data.relayTo !== undefined) return null;
	const via = low(connPeer);
	if (!host || via !== low(host)) return null;
	// whole text only, as the host builds it: nothing else rides a forwarded copy
	for (const k of Object.keys(data)) if (!HOP2_FIELDS.has(k)) return null;
	if (!isId(data.from) || !isId(data.id) || !isId(data.chatId) || typeof data.text !== 'string' || !data.text) return null;
	const from = low(data.from);
	if (from === via || from === low(selfId)) return null;
	return from;
}
