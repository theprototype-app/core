// 71 TR7 — PER-PEER EDIT AND CHAT RATE LIMITS, the pure half (a token bucket per peer per kind). A peer that
// floods a session with new objects or chat is dropped on every receiver before anything is applied.
//
// WHAT COUNTS: discrete things a person does. NOT the streams (a pose, a drag, a live stroke: they replace
// themselves, so a flood harms nothing and limiting them only stutters), and NOT full state the receiver
// expects (`objectfile`, `nodes` and the other replies; an `object` / `group` of a transfer the receiver knows
// about: a join legitimately pours thousands of them at once). Every other new object is one edit: the RECEIVER
// decides which it is (createTransferBook below), never a flag the sender sets.
// `normal` sits far above what people and agents do: 600 at once covers a pasted scene or a big agent batch.

import { wireSet } from './wire/registry.js';

/** @typedef {{burst: number, perSec: number}} Bucket */
/** @type {Record<string, {edit: Bucket, chat: Bucket} | null>} */
export const RATE_PRESETS = {
	off: null,
	normal: { edit: { burst: 600, perSec: 120 }, chat: { burst: 12, perSec: 1 } },
	strict: { edit: { burst: 120, perSec: 20 }, chat: { burst: 4, perSec: 1 / 3 } }
};
export const DEFAULT_RATE_PRESET = 'normal';

// `graphcreate` is not here: its pair on an undo is a `nodes` message (full state, not counted), and a
// refused create whose `nodes` then lands on a deleted graph's tombstone kept the graph away for a minute.
const EDIT_TYPES = wireSet('rate', 'edit');
const CHAT_TYPES = wireSet('rate', 'chat');

/** an `object`, or a `group` that carries a pose (a Group's record; a grouping edit carries `command` / `group` and no pose)
 * @param {any} type @param {any} [msg] */
export const isCreation = (type, msg) => type === 'object' || (type === 'group' && Array.isArray(msg?.pos));

/** the uuid a creation names (an object's record, a glTF's `uuids`, a group's own), or null @param {any} msg @returns {string | null} */
export function createdUuid(msg) {
	const u = msg?.type === 'group' ? msg.uuid : (msg?.element?.object?.uuid ?? (Array.isArray(msg?.uuids) ? msg.uuids[0] : undefined) ?? msg?.element?.uuid);
	return typeof u === 'string' ? u : null;
}

/**
 * @param {any} type @param {any} [msg] the message, when the type alone cannot tell
 * @param {boolean} [expected] the receiver knows this creation as part of a transfer (createTransferBook.covers)
 * @returns {'edit'|'chat'|null}
 */
export function rateKind(type, msg, expected = false) {
	// a photo request asks for a render: counted like a chat line (one person sends a few a minute)
	if (CHAT_TYPES.has(type)) return 'chat';
	// protocol 2: a thing just made here (geometries.sendCreated) says so with `made`: one edit, whatever it carries.
	if ((type === 'object' || type === 'group') && msg?.made === true) return 'edit';
	// every other new object is one edit too, unless the receiver expects it: a transfer it asked for, one that was
	// announced, a scene load it accepted, the answer to its own refused edit. The flag above is not what decides.
	if (isCreation(type, msg)) return expected ? null : 'edit';
	// 102-int-3: a `nodes` that REPLACES object flows (give a flow / update all copies, up to 64 graphs a message)
	// is an edit, one token a message — not a full-state reply
	if (type === 'nodes' && Array.isArray(msg?.replaceGraphs)) return 'edit';
	return EDIT_TYPES.has(type) ? 'edit' : null;
}

/** how long an announced or accepted transfer stays open */
export const TRANSFER_MS = 600000;
/** the most uuids one peer's open transfers hold */
export const TRANSFER_MAX = 100000;
/** new objects an accepted scene load may bring (one message per top-level object) */
export const LOAD_FREE = 20000;
/** how long the Undo of a peer's Clear may put objects back uncounted (the Undo is offered for a few seconds) */
export const UNDO_CLEAR_MS = 60000;

/**
 * THE RECEIVER'S BOOK OF TRANSFERS IT EXPECTS, per peer. A new object counts as an edit unless it is in here:
 *  - announced: the peer's `loading` line listed its uuid (a shared or imported scene, the answer to our
 *    `getobjects`, a replaced model). What sits under a listed object (a mesh's own children, which the list never
 *    names) rides with it, up to four per listed uuid, plus 64 once per open transfer.
 *  - load: a scene load we accepted from this peer (it sends one object per top-level entry, no list).
 * An announcement nobody asked for costs its sender one edit (peerRateGate.admitRate).
 * @param {() => number} [now]
 */
export function createTransferBook(now = Date.now) {
	/** @type {Map<string, {pending: Set<string>, members: Set<string>, kids: number, based: boolean, loose: number, looseUntil: number, until: number}>} */
	const open = new Map();
	const rowOf = (/** @type {string} */ peerId) => {
		const row = open.get(peerId);
		if (row && now() > row.until) open.delete(peerId);
		return open.get(peerId) ?? null;
	};
	const fresh = (/** @type {string} */ peerId) => {
		let row = rowOf(peerId);
		if (!row) {
			// a peer id is whatever a dialler says: forget the oldest rather than grow without bound
			if (open.size >= 64) open.delete(/** @type {string} */ (open.keys().next().value));
			row = { pending: new Set(), members: new Set(), kids: 0, based: false, loose: 0, looseUntil: 0, until: 0 };
			open.set(peerId, row);
		}
		row.until = now() + TRANSFER_MS;
		return row;
	};
	return {
		/** this peer announced a transfer @param {string} peerId @param {any} uuids */
		announce(peerId, uuids) {
			const list = Array.isArray(uuids) ? uuids : [];
			if (!list.length) return;
			const row = fresh(peerId);
			let added = 0;
			for (const u of list) {
				if (row.pending.size + row.members.size >= TRANSFER_MAX) break;
				if (typeof u === 'string' && !row.pending.has(u)) {
					row.pending.add(u);
					added++;
				}
			}
			// the 64 loose places come once per open transfer, not once per announcement
			row.kids = Math.min(TRANSFER_MAX, row.kids + 4 * added + (row.based ? 0 : 64));
			row.based = true;
		},
		/** we accepted a scene load from this peer, and it began @param {string} peerId @param {number} [count] */
		load(peerId, count) {
			const row = fresh(peerId);
			row.loose = Math.max(row.loose, Math.min(LOAD_FREE, Math.max(0, Number(count ?? LOAD_FREE) || 0)));
			// an accepted load stays open as long as a transfer; the Undo of a Clear (a count) only briefly
			row.looseUntil = Math.max(row.looseUntil, now() + (count === undefined ? TRANSFER_MS : UNDO_CLEAR_MS));
		},
		/** Is this creation part of a transfer we expect from this peer? Spends its place when it is.
		 * @param {string} peerId @param {any} msg @returns {boolean} */
		covers(peerId, msg) {
			const row = rowOf(peerId);
			if (!row) return false;
			const uuid = createdUuid(msg);
			if (uuid && row.pending.delete(uuid)) {
				row.members.add(uuid);
				return true;
			}
			const parent = msg?.type === 'group' ? msg.groupparent : msg?.groupuuid;
			if (uuid && typeof parent === 'string' && row.kids > 0 && row.members.has(parent) && !row.members.has(uuid)) {
				row.kids--;
				row.members.add(uuid);
				return true;
			}
			if (!uuid && row.pending.size) {
				// a record with no readable uuid takes one announced place
				row.pending.delete(/** @type {string} */ (row.pending.values().next().value));
				return true;
			}
			if (row.loose > 0 && now() <= row.looseUntil) {
				row.loose--;
				return true;
			}
			return false;
		},
		/** @param {string} peerId */
		forget(peerId) {
			open.delete(peerId);
		}
	};
}

/** @param {() => number} [now] */
export function createRateLimiter(now = Date.now) {
	/** @type {Map<string, Record<string, {tokens: number, at: number}>>} */
	const peers = new Map();
	return {
		/**
		 * May this message through? Spends one token when it may.
		 * @param {string} peerId @param {any} type @param {string} preset @param {any} [msg]
		 * @returns {'ok'|'edit'|'chat'} 'ok', or the kind that ran out
		 */
		take(peerId, type, preset, msg) {
			const limits = RATE_PRESETS[preset];
			const kind = limits ? rateKind(type, msg) : null;
			return this.takeKind(peerId, kind, preset);
		},
		/**
		 * Spend one token of a NAMED bucket (a caller that counts something the type table does not).
		 * @param {string} peerId @param {'edit'|'chat'|null} kind @param {string} preset
		 * @returns {'ok'|'edit'|'chat'}
		 */
		takeKind(peerId, kind, preset) {
			const limits = RATE_PRESETS[preset];
			if (!limits || !kind || !limits[kind]) return 'ok';
			const { burst, perSec } = limits[kind];
			let row = peers.get(peerId);
			if (!row) {
				// a peer id is whatever a dialler says: forget the oldest rather than grow without bound
				if (peers.size >= 512) peers.delete(/** @type {string} */ (peers.keys().next().value));
				row = {};
				peers.set(peerId, row);
			}
			const t = now();
			const b = row[kind] ?? (row[kind] = { tokens: burst, at: t });
			b.tokens = Math.min(burst, b.tokens + ((t - b.at) / 1000) * perSec);
			b.at = t;
			if (b.tokens < 1) return kind;
			b.tokens -= 1;
			return 'ok';
		}
	};
}

/**
 * build-one-call: THE SENDER'S COPY OF ITS OWN BUCKET. Every receiver keeps one `edit` bucket for this sender,
 * filled only by what this sender sends, so the sender can keep the same count (at the Normal numbers: it cannot
 * know a receiver's preset) and wait for the refill BEFORE a burst would be refused. A build of 200 objects sends
 * ~700 edits in a second; past Normal's burst of 600 a receiver silently dropped the tail. Strict receivers still
 * refuse what their own setting refuses (and say so). Nothing new on the wire.
 * @param {() => number} [now]
 */
export function createSendPacer(now = Date.now) {
	const { burst, perSec } = /** @type {{edit: Bucket}} */ (RATE_PRESETS.normal).edit;
	let tokens = burst;
	let at = now();
	// our own announced transfers and accepted loads, as every receiver books them
	const book = createTransferBook(now);
	const refill = () => {
		const t = now();
		tokens = Math.min(burst, tokens + ((t - at) / 1000) * perSec);
		at = t;
	};
	return {
		/** count one outgoing message (an envelope is counted by its items, each passing here) @param {any} msg */
		note(msg) {
			if (!msg || msg.type === 'batch') return;
			// an announcement nobody asked for is one edit at every receiver; what it lists is not
			const announced = msg.type === 'loading';
			if (announced) book.announce('me', msg.uuids);
			else if (rateKind(msg.type, msg, isCreation(msg.type, msg) && msg.made !== true && book.covers('me', msg)) !== 'edit') return;
			refill();
			// never below empty: a receiver refuses past its limit WITHOUT spending, so its bucket is never in debt, and
			// a copy that was would hold the next build for as long as the flood was large (one wait is at most burst / perSec)
			tokens = Math.max(0, tokens - 1);
		},
		/** the scene load the peers accepted starts now: its objects are not counted by them */
		loadStarts() {
			book.load('me');
		},
		/** how long to wait before `edits` more fit (0 = now); asking for more than the burst waits for a full bucket
		 * @param {number} edits @returns {number} ms */
		waitMs(edits) {
			refill();
			const want = Math.min(burst, edits);
			return tokens >= want ? 0 : Math.ceil(((want - tokens) / perSec) * 1000);
		}
	};
}

/** the app's one sender pacer (PeerConnection.broadcast notes every payload) */
export const sendPacer = createSendPacer();
