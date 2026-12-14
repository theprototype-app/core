import { writable, get } from 'svelte/store';
import { safeStorage } from './safeStorage';
// 25-E: the session clock is a sibling leaf; re-exported here because this is where peer
// code already looks for "what session am I in", and resetSession must reset it too
import { resetSessionClock } from './sessionClock';
export { sessionNow, sessionClock, sessionClockDebug } from './sessionClock';

/**
 * Session-connection state (roadmap #14 CN). STORE-ONLY module (svelte/store only)
 * so peerHandler, commandsHandler and UI can all import it without closing a module
 * cycle — the peerApproval.js precedent.
 *
 * "Host" = the peer whose session we JOINED: set when our outbound connection
 * request gets approved (their side opens a connection back to us and our
 * waitingForApproval entry flips to 'approved'). Stays null when WE are the one
 * approving others — null while connected means "you are hosting".
 */

/** @type {import('svelte/store').Writable<string|null>} */
export const sessionHost = writable(null);

/** @type {import('svelte/store').Writable<Record<string, number>>} peerId -> joined-at ms */
export const peerJoinedAt = writable({});

/** every peer id this tab has had an open link to (a departed one too, the newest 256): a reply to a look-only
 * connection names none of them, and the tab's own log lines still carry the ids of people who have left */
const met = new Set();
/** @returns {string[]} */
export function metPeerIds() {
	return [...met];
}

/** Record when a peer's connection actually OPENED (first time only). @param {string} peerId */
export function markPeerJoined(peerId) {
	if (peerId) {
		met.delete(peerId);
		met.add(peerId);
		if (met.size > 256) met.delete(met.values().next().value);
	}
	const map = get(peerJoinedAt);
	if (map[peerId]) return;
	peerJoinedAt.set({ ...map, [peerId]: Date.now() });
}

/** Forget a departed peer. @param {string} peerId */
export function dropPeerJoined(peerId) {
	const map = get(peerJoinedAt);
	if (!(peerId in map)) return;
	const next = { ...map };
	delete next[peerId];
	peerJoinedAt.set(next);
}

/**
 * 27-F: the signaling link's retry state, for the Connect pill's chip (audit H2).
 * A STORE rather than a toast per attempt: an unbounded retry toasting each time is
 * spam, while a chip is a state you can look at. peerHandler already imports this
 * leaf, so surfacing it costs no new module edge.
 * 38 R8 (NOTES-38 #16): `since` = when this outage began (Date.now() of the first attempt),
 * so the pill can say "Reconnecting · 2 min"; the attempt count moves to Connect ▸ Info.
 * @type {import('svelte/store').Writable<{retrying: boolean, attempt: number, since?: number}>}
 */
export const signalingRetry = writable({ retrying: false, attempt: 0 });

/** @param {number} attempt */
export function noteSignalingRetry(attempt) {
	const prev = get(signalingRetry);
	signalingRetry.set({ retrying: true, attempt, since: prev.retrying && prev.since ? prev.since : Date.now() });
}

/** "12 s", "2 min", "1 h 5 min" — how long an outage has lasted (38 R8, NOTES-38 #16)
 *  @param {number} ms */
export function formatElapsed(ms) {
	const s = Math.max(0, Math.floor(ms / 1000));
	if (s < 60) return s + ' s';
	const m = Math.floor(s / 60);
	if (m < 60) return m + ' min';
	return Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : '');
}

/** The link is back (or we gave the peer up) — clear the chip. */
export function clearSignalingRetry() {
	const now = get(signalingRetry);
	if (!now.retrying && now.attempt === 0) return;
	signalingRetry.set({ retrying: false, attempt: 0 });
}

/**
 * 27-E (roadmap 25) — HOW LONG AN APPROVAL MAY HANG, on BOTH sides of it.
 *
 * Today it hangs forever: a joiner sits on "Requesting AB12" with no countdown and no
 * end, and a host who walked away collects cards without bound. 90 s is a human act — the
 * host may be in a headset, on another tab, or mid-gesture — while past about two minutes
 * the joiner has stopped watching and a dial-back lands in a tab that has moved on. ONE
 * constant, so the pill's countdown and the card's age can never disagree.
 */
export const APPROVAL_WINDOW_MS = 90_000;

/** Beyond this many cards the oldest EXPIRED ones are dropped first, then the oldest
 * pending — bounding the array `handleConnection` pushes into (audit H3). */
export const MAX_PENDING_APPROVALS = 12;

/**
 * 27-E — SESSION SIZE. The mesh is FULL: every peer holds N-1 data connections and, with
 * voice on, N-1 media connections, and every mutation fans out N-1 times. 10 is the
 * tested target; 8 is the default because the costs that bite first (voice encoders,
 * presence streams) are per-peer and land hardest on the slowest device in the room.
 * SOFT warns and still approves; HARD refuses, because past it the session degrades for
 * everyone rather than only for the person who just joined.
 */
export const SOFT_PEER_CAP_DEFAULT = 8;
export const HARD_PEER_CAP = 16;

/**
 * How many people are in the session, counting YOURSELF.
 *
 * `openedPeers` is the set of peers whose data channel is actually open. `userdata` is
 * the WHITELIST, and it is written at DIAL time — so it counts everyone who was ever
 * invited, including people who never arrived and people who have since left. Counting
 * it means a host who dialled sixteen names refuses every approval while sitting alone.
 * That trap is documented in this repo and this batch walked straight into it in four
 * places, which is why the arithmetic now lives here and nowhere else.
 *
 * Pure and peer-SHAPED rather than a derived store, so every caller can pass whatever it
 * already holds: the store value in a component, or `this` inside PeerConnection.
 * @param {{ openedPeers?: { size?: number } } | null | undefined} peers
 */
export function sessionSize(peers) {
	return (peers?.openedPeers?.size ?? 0) + 1;
}

/** True when one more person would take the mesh past what it can carry (audit L7).
 * @param {{ openedPeers?: { size?: number } } | null | undefined} peers */
export function roomIsFull(peers) {
	return sessionSize(peers) >= HARD_PEER_CAP;
}

function readSoftCap() {
	if (typeof localStorage === 'undefined') return SOFT_PEER_CAP_DEFAULT;
	const raw = Number(safeStorage.getItem('connect:softPeerCap'));
	return Number.isFinite(raw) && raw >= 2 && raw <= HARD_PEER_CAP ? raw : SOFT_PEER_CAP_DEFAULT;
}

/** LOCAL, like every other connection preference. @type {import('svelte/store').Writable<number>} */
export const softPeerCap = writable(readSoftCap());
softPeerCap.subscribe((v) => {
	if (typeof localStorage !== 'undefined') safeStorage.setItem('connect:softPeerCap', String(v));
});

/**
 * When each pending request started, keyed by peer id — the ONE clock the joiner's
 * countdown and the host's card age both read. A map rather than a field on the request
 * rows, because those rows are plain arrays and objects that several modules already write.
 * @type {import('svelte/store').Writable<Record<string, number>>}
 */
export const approvalStartedAt = writable({});

/** @param {string} peerId */
export function noteApprovalStarted(peerId) {
	approvalStartedAt.update((m) => (m[peerId] ? m : { ...m, [peerId]: Date.now() }));
}

/** @param {string} peerId */
export function clearApprovalStarted(peerId) {
	approvalStartedAt.update((m) => {
		if (!(peerId in m)) return m;
		const next = { ...m };
		delete next[peerId];
		return next;
	});
}

/** Milliseconds left in a request's window, 0 once it has expired.
 * Takes `undefined` because callers look the stamp up in `approvalStartedAt` BY PEER ID
 * and a miss is ordinary — an absent stamp reads as expired, which is the safe direction.
 * @param {number | undefined} startedAt */
export function approvalRemaining(startedAt) {
	return Math.max(0, APPROVAL_WINDOW_MS - (Date.now() - (startedAt || 0)));
}

/**
 * 25-F — A REAL "NO". Until this, an incoming connection from the host WAS the approval
 * signal, and a refusal had no channel at all: the host closes a stranger's conn before
 * it opens, so a Reject left the joiner on "Requesting" for the full 90 s window and then
 * told it the host "did not answer" — which is false, and a full room said the same.
 *
 * The answer rides the CONNECTION METADATA of a short dial from the host, so it arrives
 * at the joiner's `connection` event through the signaling server with no ICE at all —
 * a pair of peers that could never open a data channel still hears "declined".
 *
 *   joiner dials with `{jr: 1}`       "I understand a join result" (an older joiner sends
 *                                     nothing, and is never sent a refusal dial, because
 *                                     it would read ANY incoming conn from the host as
 *                                     approval — the whole reason the capability exists)
 *   host dials `{joinresult: R}`      R = 'approved' on the approve dial-back (and a
 *                                     `joinresult` data message first in its handshake),
 *                                     'denied' / 'full' on a refusal dial that is never
 *                                     added to the mesh and closes itself
 *
 * Absent means the old behaviour on both sides: an incoming conn from a peer we are
 * waiting on is an approval.
 */
export const JOIN_RESULTS = /** @type {const} */ (['approved', 'denied', 'full', 'removed']);
// 55 A9: 'removed' — the joiner was removed from this session and blocked from it (a re-dial
// of a blocked peer is answered with it by whichever peer it reaches).

/** @param {any} v @returns {v is 'denied' | 'full' | 'removed'} */
export function isRefusal(v) {
	return v === 'denied' || v === 'full' || v === 'removed';
}

/**
 * The last refusal this joiner received, for the Connect pill: `{peerId, result, at}`, or
 * null. Cleared by the next dial, by dismissing it, and by leaving the session.
 * @type {import('svelte/store').Writable<{peerId: string, result: 'denied' | 'full' | 'removed', at: number} | null>}
 */
export const joinRefusal = writable(null);

/** @param {string} peerId @param {'denied' | 'full' | 'removed'} result */
export function noteJoinRefusal(peerId, result) {
	joinRefusal.set({ peerId, result, at: Date.now() });
}

export function clearJoinRefusal() {
	if (get(joinRefusal)) joinRefusal.set(null);
}

/** Full reset — leaving the session / cancelling out. */
export function resetSession() {
	sessionHost.set(null);
	peerJoinedAt.set({});
	approvalStartedAt.set({}); // 27-E: no request survives leaving the session
	resetSessionClock(); // 25-E: our own clock is the only one left
	joinRefusal.set(null); // 25-F
}

/**
 * R22 round 33 — THE CONNECT DECISION, WHILE IT IS OPEN.
 *
 * `{peerId}` from the moment the host approves us and we are asked what to do with the
 * work we are holding, until that question is truly answered — which INCLUDES the
 * Explorer naming interlude behind "Save scene & connect", because a scene half-named is
 * a decision half-made. Null the rest of the time.
 *
 * It lives here rather than in `sessions.js` for the reason this module exists at all: it
 * is read from the far side of the app (`sharedLibrary` holds its automatic downloads
 * while it is set — "it should not share or download any changes unless I choose") and a
 * store-only leaf is importable from anywhere without closing a cycle.
 * @type {import('svelte/store').Writable<{peerId: string} | null>}
 */
export const pendingConnectDecision = writable(null);

/**
 * R22 round 33 — THE OLD MERGE, KEPT AS AN OPT-IN.
 *
 * Two people both standing in UNTITLED scenes holding unmerged objects is a state with no
 * use, so connecting from one now asks the question that has an answer — save this scene,
 * or dismiss it — rather than the one that does not: merge two worlds neither of which has
 * a name. Turning this ON restores the classic Share / Stash ask verbatim.
 *
 * LOCAL and per-device, like every other preference about how this machine behaves: the
 * wire enforces nothing either way, and the round-30/31/32 gates are untouched by it —
 * they are the enforcement layer, and this only chooses which question is put.
 *
 * Default FALSE. It sits beside `sessionHost` because that is the fact it modifies the
 * handling of: the decision only ever applies to the peer whose session we joined.
 * @type {import('svelte/store').Writable<boolean>}
 */
export const mergeOnConnect = writable(readMergeOnConnect());

/** localStorage can throw (SSR, a locked-down profile) — an unreadable pref is the
 * default, never a crash. The `readFlag` idiom from sharedLibrary. */
function readMergeOnConnect() {
	try {
		return safeStorage.getItem('connect:mergeOnConnect') === 'true';
	} catch {
		return false;
	}
}

// Declared BELOW everything it reads (the module-level-subscribe rule) — though this
// callback only ever reads its own argument, so it is safe wherever it sits.
mergeOnConnect.subscribe((v) => {
	try {
		safeStorage.setItem('connect:mergeOnConnect', String(v));
	} catch {}
});

/** 55 (agent-mcp): full-state requests sent and not yet ANSWERED — peer id -> when asked. Between a join and
 * the sender's `loading` announcement (its sendObjects waits 500 ms, more on a busy host) there is no batch
 * yet, so an agent's status read "not loading" and its first tool call ran on an empty scene. LOCAL.
 * @type {Map<string, number>} */
const snapshotAsked = new Map();
/** how long an unanswered request counts (a host that withholds — share-or-stash, a private scene — never answers) */
export const SNAPSHOT_ASK_MS = 20000;
/** @param {string} peerId we just asked this peer for its objects */
export function noteSnapshotAsked(peerId) {
	if (peerId) snapshotAsked.set(peerId, Date.now());
}
/** @param {string} peerId @returns {boolean} we asked THIS peer for its objects and its answer has not begun */
export function snapshotAskedOf(peerId) {
	const at = snapshotAsked.get(peerId);
	return at !== undefined && Date.now() - at <= SNAPSHOT_ASK_MS;
}
/** @returns {boolean} a full-state request is still waiting for its first answer */
export function snapshotPending() {
	const now = Date.now();
	for (const [id, at] of snapshotAsked) if (now - at > SNAPSHOT_ASK_MS) snapshotAsked.delete(id);
	return snapshotAsked.size > 0;
}

/** @param {string} peerId this peer announced its batch (createLoader) */
export function noteSnapshotAnswered(peerId) {
	snapshotAsked.delete(peerId);
}
