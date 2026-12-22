// THE SESSION PROTOCOL NUMBER, the FEATURES list, and what a link does when two ends disagree.
//
// Every dial carries `proto` (an integer) and `features` (a sorted array of short ids) in its
// metadata, and the `modules` handshake message carries the same two fields. Two ends with the
// same number behave the same; two ends with different numbers never exchange scene data: the
// LOWER one is told to reload, the HIGHER one shows the other as "needs to reload". A build that
// sends no `proto` speaks protocol 1 (every 1.x release), so it is refused like any other 1.
//
// PROTOCOL 2 (2.0) is the one wire break: every 1.x capability flag is plain behaviour now, with
// no fallback toward a peer that lacks it, because no such peer can hold a link.
//
// WIRE_PROTO goes up only when a release changes something BOTH ends must understand. Anything
// optional is a FEATURE instead: one row in FEATURES below, an id in the list. A new form of a
// feature gets a new id (`x2`), never a changed meaning. An id this build does not know is kept
// in that link's set and otherwise ignored: no error, no refusal, no notice.
//
// A LEAF (svelte/store + safeStorage only), so peerHandler, the People list and tests can all
// import it without closing a module cycle.
import { writable, get } from 'svelte/store';
import { safeStorage } from './safeStorage';

/** what a peer that says nothing speaks (a 1.x build) */
export const PROTO_ABSENT = 1;

/** the protocol of this release */
const RELEASE_PROTO = 2;

/** test hook: `localStorage.debugWireProto = '1'` (honoured only beside `debugStores`) makes this page speak another
 * protocol from boot, so the refusal path can be proven both ways */
function bootProto() {
	try {
		if (!safeStorage.getItem('debugStores')) return RELEASE_PROTO;
		const raw = Number(safeStorage.getItem('debugWireProto'));
		return Number.isInteger(raw) && raw >= 1 && raw <= 1000 ? raw : RELEASE_PROTO;
	} catch {
		return RELEASE_PROTO;
	}
}

/** The protocol this build speaks. A live binding: importers read the current value. */
export let WIRE_PROTO = bootProto();

/** Test hook only (debugHooks): speak another protocol on links made FROM NOW ON — links already
 * agreed keep their verdict. @param {number} n */
export function setWireProtoForTest(n) {
	if (Number.isInteger(n) && n >= 1 && n <= 1000) WIRE_PROTO = n;
	return WIRE_PROTO;
}

/**
 * The protocol a peer said, as a number. Absent = PROTO_ABSENT; anything that is not a positive
 * integer is NaN, which compares unequal to everything — on doubt, the link is refused.
 * @param {unknown} v @returns {number}
 */
export function protoOf(v) {
	if (v === undefined || v === null) return PROTO_ABSENT;
	return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 1000 ? v : NaN;
}

/**
 * The verdict for a link: 'ok' (same protocol), 'stale' (theirs is higher: WE must reload) or
 * 'older' (theirs is lower or unreadable: THEY must reload). @param {number} theirs @param {number} [mine]
 * @returns {'ok' | 'stale' | 'older'}
 */
export function protoVerdict(theirs, mine = WIRE_PROTO) {
	if (theirs === mine) return 'ok';
	return theirs > mine ? 'stale' : 'older';
}

/**
 * THE FEATURES REGISTRY: everything optional on the wire, one row each.
 *   id       short, at most 32 characters, never reused for another meaning
 *   since    the release that first announced it
 *   what     one plain sentence
 *   without  what a sender does toward a peer that lacks it:
 *            'fallback' (send the older form), 'skip' (do not send), or
 *            'tell' (the People row says that peer must reload to get it)
 * Every row needs `without` (unit test) and one e2e row with the feature switched off (`debugFeaturesOff`).
 * @type {ReadonlyArray<{id: string, since: string, what: string, without: 'fallback' | 'skip' | 'tell'}>}
 */
export const FEATURES = Object.freeze([
	Object.freeze({ id: 'fc', since: '2.0', what: 'the fast movement channel: a second, unordered data channel for pose and cursor updates', without: 'fallback' }),
	// the answer side sends each kind exactly as its own request would (wire/registry.js STATE_PULLS, peerHandler APPLY.getstate)
	Object.freeze({ id: 'getstate', since: '2.0', what: 'one request for the current state of a scene, in place of one request per kind of state', without: 'fallback' }),
	// agent/confirmGate.js: a peer without it would ask the person about a program it cannot show, so it is not asked
	Object.freeze({ id: 'askprogram', since: '2.6', what: 'a question that shows the program an AI app wants to run', without: 'skip' })
]);

export const FEATURES_MAX = 64;
export const FEATURE_ID_MAX = 32;

/**
 * The features this build announces on a link, sorted. `fc` is on only where the fast channel is enabled; every
 * other row is always on.
 * @param {{fc?: boolean}} [opts] @returns {string[]}
 */
export function myFeatures(opts = {}) {
	const on = new Set(FEATURES.map((f) => f.id));
	if (!opts.fc) on.delete('fc');
	// test seam: `localStorage.debugFeaturesOff = 'fc'` dials as a build without that feature
	try {
		for (const id of String(globalThis.localStorage?.getItem('debugFeaturesOff') ?? '').split(',')) if (id) on.delete(id);
	} catch {
		/* storage blocked: every feature stays */
	}
	return [...on].sort();
}

/**
 * A peer's features as a set of ids. Anything that is not an array of strings counts as an empty list;
 * at most FEATURES_MAX ids of FEATURE_ID_MAX characters are kept. Unknown ids are KEPT (and read by nobody).
 * @param {unknown} v @returns {Set<string>}
 */
export function featuresOf(v) {
	/** @type {Set<string>} */
	const out = new Set();
	if (!Array.isArray(v) || !v.every((id) => typeof id === 'string')) return out;
	for (const id of v.slice(0, FEATURES_MAX)) if (id.length >= 1 && id.length <= FEATURE_ID_MAX) out.add(id);
	return out;
}

/** each link's set, by peer id. LOCAL, never replicated. @type {Map<string, Set<string>>} */
const linkFeatures = new Map();

/** A link said its features (dial metadata, then `modules`, which is the one that counts). @param {string} peerId @param {unknown} v */
export function setPeerFeatures(peerId, v) {
	linkFeatures.set(peerId, featuresOf(v));
}

/** THE ONLY READER: does that peer's link have the feature? @param {string} peerId @param {string} id @returns {boolean} */
export function peerHas(peerId, id) {
	return linkFeatures.get(peerId)?.has(id) === true;
}

/** @param {string} peerId */
export function dropPeerFeatures(peerId) {
	linkFeatures.delete(peerId);
}

/** Keep at most `keep` sets: the oldest go first, never a live link's. @param {number} keep @param {(peerId: string) => boolean} live */
export function prunePeerFeatures(keep, live) {
	for (const id of [...linkFeatures.keys()]) {
		if (linkFeatures.size <= keep) break;
		if (!live(id)) linkFeatures.delete(id);
	}
}

/** test hook (debugHooks): every link's list, sorted @returns {Record<string, string[]>} */
export function peerFeaturesForTest() {
	/** @type {Record<string, string[]>} */
	const out = {};
	for (const [id, set] of linkFeatures) out[id] = [...set].sort();
	return out;
}

/** The refusal message: `need` is the refuser's own protocol. @returns {{type: 'refuse', reason: 'proto', need: number}} */
export function refuseMessage() {
	return { type: 'refuse', reason: 'proto', need: WIRE_PROTO };
}

/** @param {any} data @returns {boolean} a well-formed `refuse` */
export function isRefuseMessage(data) {
	return !!data && data.type === 'refuse' && data.reason === 'proto' && Number.isInteger(data.need) && data.need >= 1;
}

/**
 * Peers on an OLDER protocol that this page refused — the People list's "needs to reload" rows.
 * Newest first, bounded. LOCAL, never replicated.
 * @type {import('svelte/store').Writable<{peerId: string, name: string, theirs: number, at: number}[]>}
 */
export const olderPeers = writable([]);

/** @param {string} peerId @param {string} name @param {number} theirs */
export function noteOlderPeer(peerId, name, theirs) {
	const rest = get(olderPeers).filter((r) => r.peerId !== peerId);
	olderPeers.set([{ peerId, name, theirs, at: Date.now() }, ...rest].slice(0, 8));
}

/** A peer came back on our protocol, or left for good. @param {string} peerId */
export function clearOlderPeer(peerId) {
	const rows = get(olderPeers);
	if (rows.some((r) => r.peerId === peerId)) olderPeers.set(rows.filter((r) => r.peerId !== peerId));
}

/** Set once this page has been told to reload (the notice shows once per page). */
export const staleNotice = writable(/** @type {{peerId: string, theirs: number, at: number} | null} */ (null));

/** Leaving the session: nothing here outlives it. */
export function resetWireProto() {
	olderPeers.set([]);
	linkFeatures.clear();
}
