// 71 TR7 — the rate limits, wired: the setting (per device, default Normal), the check peerHandler makes right
// after the capability gate, and the two notices. The session host is exempt: it owns the room, and what it
// sends on a join is what everyone came for. Rules: peerRateLimit.js.
import { writable, get } from 'svelte/store';
import { safeStorage } from './safeStorage';
import { createRateLimiter, createTransferBook, createdUuid, isCreation, rateKind, RATE_PRESETS, DEFAULT_RATE_PRESET } from './peerRateLimit';
import { showToast } from '../stores/appStore';
import { sessionHost, snapshotAskedOf } from './connectionState';
import { canModerate, peerLabel, removePeer } from './peerModeration';
import { wireSet } from './wire/registry.js';
import { sendToPeer } from './wire/send.js';

const KEY = 'connect:rateLimits';
const NOTICE_MS = 30000;
const STAT_TYPES = wireSet('stat');
const LOCK_TYPES = wireSet('lock', 'uuid');
const HEAL_MS = 10000;
/** the most new objects one sent edit's answer may bring free (the copy and what sits under it) */
const HEAL_FREE = 64;

const stored = safeStorage.getItem(KEY);
/** @type {import('svelte/store').Writable<string>} */
export const peerRateLimits = writable(stored && stored in RATE_PRESETS ? stored : DEFAULT_RATE_PRESET);
peerRateLimits.subscribe((v) => safeStorage.setItem(KEY, v));

const limiter = createRateLimiter();
// the transfers this device expects, per peer (peerRateLimit.createTransferBook)
const book = createTransferBook();
/** uuids this device just sent an edit about: uuid -> when, and how many free objects its answer may still bring.
 * A peer that holds the object answers a refused edit with its own copy (`override`), which is the answer to our
 * message, not a new object of its making.
 * @typedef {{t: number, left: number}} SentEdit
 * @type {Map<string, SentEdit>} */
const sentEdits = new Map();
/** what such an answer brought under the copy: child uuid -> the edit it answers. A child never gets a time or a
 * count of its own, so the answer ends with the edit's window and count. @type {Map<string, SentEdit>} */
const healed = new Map();
/** @template V @param {Map<string, V>} map @param {string} key @param {V} value */
function remember(map, key, value) {
	map.delete(key);
	if (map.size >= 256) map.delete(/** @type {string} */ (map.keys().next().value));
	map.set(key, value);
}

/** PeerConnection.broadcast: an edit of ours that names an object went out @param {any} payload */
export function noteSentEdit(payload) {
	const uuid = payload?.uuid;
	if (typeof uuid !== 'string' || !LOCK_TYPES.has(payload.type)) return;
	remember(sentEdits, uuid, { t: Date.now(), left: HEAL_FREE });
}

/** The scene load this device accepted from that peer has begun (its `clearscene` arrived): up to LOAD_FREE new
 * objects. With `count`: the peer cleared the scene on its own, and may put that many back (its Undo of the clear).
 * @param {string} peerId @param {number} [count] */
export function noteLoadAccepted(peerId, count) {
	if (peerId) book.load(peerId, count);
}

/** @param {any} msg the answer to an edit of ours: an `override` copy of the object we named, and what sits under it */
function answersOurEdit(msg) {
	if (msg?.override !== true) return false;
	const uuid = createdUuid(msg);
	if (typeof uuid !== 'string') return false;
	const parent = msg.type === 'group' ? msg.groupparent : msg.groupuuid;
	const own = sentEdits.get(uuid);
	const edit = own ?? (typeof parent === 'string' ? (sentEdits.get(parent) ?? healed.get(parent)) : undefined);
	// bounded by the edit we sent: its window and its count, never extended by what the answer brings
	if (!edit || Date.now() - edit.t > HEAL_MS || edit.left <= 0) return false;
	edit.left--;
	// a healed Group brings its children: each is then known as the parent of the next level, under the same edit
	if (!own) remember(healed, uuid, edit);
	return true;
}

/**
 * What this message costs its sender. A new object the receiver expects (its own request, an announced transfer,
 * an accepted scene load, the answer to its own edit) costs nothing; every other one is an edit.
 * @param {string} peerId @param {any} type @param {any} msg @returns {'edit'|'chat'|null}
 */
function kindFor(peerId, type, msg) {
	if (type === 'loading') {
		// the answer to our own `getobjects` is free; a transfer nobody asked for is one edit, however much it lists
		return snapshotAskedOf(peerId) ? null : 'edit';
	}
	if (!isCreation(type, msg) || msg?.made === true) return rateKind(type, msg);
	return rateKind(type, msg, book.covers(peerId, msg) || answersOurEdit(msg));
}
/** @type {Map<string, number>} */
const told = new Map();

/** once per 30 s per key @param {string} key */
function sayNow(key) {
	const t = Date.now();
	if (t - (told.get(key) ?? -Infinity) < NOTICE_MS) return false;
	if (told.size > 512) told.clear();
	told.set(key, t);
	return true;
}

/**
 * The receive gate. False = drop it: this peer is over its limit.
 * @param {any} conn @param {any} type @param {any} [msg] @returns {boolean}
 */
export function admitRate(conn, type, msg) {
	const peerId = conn.peer;
	if (get(sessionHost) === peerId) {
		stats.exempt++;
		return true;
	}
	const preset = get(peerRateLimits);
	const kind = kindFor(peerId, type, msg);
	const over = limiter.takeKind(peerId, kind, preset);
	// an announcement that was refused opens nothing (what it listed is counted object by object) and closes
	// nothing that was open
	if (type === 'loading' && over === 'ok') book.announce(peerId, msg?.uuids);
	stats.last = { peerId, type, preset };
	// only the few types the seam reports: the type is whatever a peer sent (never a key on a plain object)
	const row = typeof type === 'string' && STAT_TYPES.has(type) && (stats.byType[type] ??= { ok: 0, refused: 0, first: Date.now(), last: 0 });
	if (row) row.last = Date.now();
	if (over === 'ok') {
		stats.ok++;
		if (row) row.ok++;
		return true;
	}
	stats.refused++;
	if (row) row.refused++;
	if (sayNow(peerId + '|' + over)) {
		const what = over === 'chat' ? 'chat messages' : 'edits';
		showToast(`${peerLabel(peerId)} is sending too many ${what}, so some were ignored.`, canModerate() ? [{ label: 'Remove', action: () => removePeer(peerId) }] : undefined);
		try {
			sendToPeer(conn, { type: 'ratelimited', kind: over });
		} catch {
			/* a link going down has nothing to say it on */
		}
	}
	return false;
}

/**
 * A play guest's message (playGuestGate.js) spends one token of that peer's `edit` bucket: the bucket a
 * viewer never uses otherwise, so no limit changes. SILENT on purpose: no toast and no `ratelimited`
 * notice, because the sender is playing, not editing. False = over the bucket, drop it.
 * FLOOR: a preset with no edit bucket (`off`) still charges a play guest at the NORMAL numbers: each
 * admitted look walks the scene, so a viewer's flood is never free. Editors and the presets are unchanged.
 * @param {string} peerId @returns {boolean}
 */
export function chargePlayGuest(peerId) {
	const preset = get(peerRateLimits);
	const charged = RATE_PRESETS[preset]?.edit ? preset : DEFAULT_RATE_PRESET;
	const ok = limiter.takeKind(peerId, 'edit', charged) === 'ok';
	if (ok) stats.playGuest.ok++;
	else stats.playGuest.refused++;
	return ok;
}

/**
 * A removal a heal's ask stands for (editStamps.js): charged to the asker's edit bucket like the `delete` it is,
 * without the notice a flooding sender gets (it sent one ask). Over the limit it is refused, and the object stays.
 * @param {string} peerId
 */
export function chargeHealRemoval(peerId) {
	if (get(sessionHost) === peerId) return true;
	const preset = get(peerRateLimits);
	return limiter.takeKind(peerId, 'edit', RATE_PRESETS[preset]?.edit ? preset : DEFAULT_RATE_PRESET) === 'ok';
}

/** what the gate decided since the page loaded — a test seam (the suite reads it to tell "the gate refused"
 * from "the gate was never asked") */
/** @type {{ok: number, refused: number, exempt: number, last: any, playGuest: {ok: number, refused: number}, byType: Record<string, {ok: number, refused: number, first: number, last: number}>}} */
const stats = { ok: 0, refused: 0, exempt: 0, last: null, playGuest: { ok: 0, refused: 0 }, byType: Object.create(null) };
export const rateGateStats = () => ({ ...stats, playGuest: { ...stats.playGuest }, byType: { ...stats.byType } });

/** the receiver told us @param {any} data */
export function applyRateNotice(data) {
	const kind = data?.kind === 'chat' ? 'chat' : 'edit';
	if (!sayNow('me|' + kind)) return;
	showToast(`You are sending ${kind === 'chat' ? 'messages' : 'edits'} very fast, so some did not reach everyone. Slow down for a moment.`);
}
