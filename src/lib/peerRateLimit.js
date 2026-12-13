// 71 TR7 — PER-PEER EDIT AND CHAT RATE LIMITS, the pure half (a token bucket per peer per kind). A peer that
// floods a session with new objects or chat is dropped on every receiver before anything is applied.
//
// WHAT COUNTS: discrete things a person does. NOT the streams (a pose, a drag, a live stroke: they replace
// themselves, so a flood harms nothing and limiting them only stutters), and NOT full state (`object`,
// `objectfile`, `nodes` and the other replies: a join legitimately pours thousands of them at once).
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

/**
 * @param {any} type @param {any} [msg] the message, when the type alone cannot tell
 * @returns {'edit'|'chat'|null}
 */
export function rateKind(type, msg) {
	// a photo request asks for a render: counted like a chat line (one person sends a few a minute)
	if (CHAT_TYPES.has(type)) return 'chat';
	// a `group` carrying a pose is a scene transfer's group (full state, one per Group of a shared or joined
	// scene, like `object`); a person's grouping edit carries `command` / `group` and no pose
	// protocol 2: a thing just made here (geometries.sendCreated) says so with `made`: one edit, whatever it carries.
	// A peer that leaves the flag out is counted as before protocol 2: not at all (full state never was).
	if ((type === 'object' || type === 'group') && msg?.made === true) return 'edit';
	if (type === 'group' && Array.isArray(msg?.pos)) return null;
	// 102-int-3: a `nodes` that REPLACES object flows (give a flow / update all copies, up to 64 graphs a message)
	// is an edit, one token a message — not a full-state reply
	if (type === 'nodes' && Array.isArray(msg?.replaceGraphs)) return 'edit';
	return EDIT_TYPES.has(type) ? 'edit' : null;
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
	const refill = () => {
		const t = now();
		tokens = Math.min(burst, tokens + ((t - at) / 1000) * perSec);
		at = t;
	};
	return {
		/** count one outgoing message (an envelope is counted by its items, each passing here) @param {any} msg */
		note(msg) {
			if (!msg || msg.type === 'batch' || rateKind(msg.type, msg) !== 'edit') return;
			refill();
			// never below empty: a receiver refuses past its limit WITHOUT spending, so its bucket is never in debt, and
			// a copy that was would hold the next build for as long as the flood was large (one wait is at most burst / perSec)
			tokens = Math.max(0, tokens - 1);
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
