// 71 TR7 — the rate limits, wired: the setting (per device, default Normal), the check peerHandler makes right
// after the capability gate, and the two notices. The session host is exempt: it owns the room, and what it
// sends on a join is what everyone came for. Rules: peerRateLimit.js.
import { writable, get } from 'svelte/store';
import { safeStorage } from './safeStorage';
import { createRateLimiter, RATE_PRESETS, DEFAULT_RATE_PRESET } from './peerRateLimit';
import { showToast } from '../stores/appStore';
import { sessionHost } from './connectionState';
import { canModerate, peerLabel, removePeer } from './peerModeration';
import { wireSet } from './wire/registry.js';

const KEY = 'connect:rateLimits';
const NOTICE_MS = 30000;
const STAT_TYPES = wireSet('stat');

const stored = safeStorage.getItem(KEY);
/** @type {import('svelte/store').Writable<string>} */
export const peerRateLimits = writable(stored && stored in RATE_PRESETS ? stored : DEFAULT_RATE_PRESET);
peerRateLimits.subscribe((v) => safeStorage.setItem(KEY, v));

const limiter = createRateLimiter();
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
	const over = limiter.take(peerId, type, preset, msg);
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
			conn.send({ type: 'ratelimited', kind: over });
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
