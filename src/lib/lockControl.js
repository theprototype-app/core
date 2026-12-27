import { get, writable } from 'svelte/store';
import { lockedObjects, objectsGroup, TControls, selectedObject, selectedObjects } from '../stores/sceneStore';
import { peers, showToast, closeSelectionInspector, showAskToast, withdrawAskToast } from '../stores/appStore';
import { selectObject, applySelectionSet, deselectObject } from './objectActions';
import { registerLockModeHooks, clearEditTimers, resetLockMode, lockOnEdit, lockMode, lostClaimsToAnnounce } from './lockMode';
import { sessionHost } from './connectionState';
import { createRequestLimiter, holdsLock, isHeld, holderOf, gatedUuids, lockGateVerdict } from './lockTrust';
import { myLocks, myClaim, dropMyLocks, heldByMe, holderNow, nameOf, lockedView, noteLinkHealed, forgetLink, lockMessage } from './lockHeld';
import { lockGeometry } from './geometries.svelte';
import { isAgentPinned, agentOfLock, unpinAgentLocks, noteRemoteAgents, forgetRemoteAgents } from './agentLocks.js';
import { agentRequested } from './agent/agentMode.js'; // a leaf (safeStorage only)
import { isAgentPeer } from './inviteStore';
import { rolesInfo } from './cloudHooks';
import { sendToPeer } from './wire/send.js';
import { armActions } from './askArm.js';

// Lock visibility + polite takeover: request control of a locked object, the
// holder gets an Approve/Deny toast; approving releases (new `unlock` message)
// and the requester auto-selects. Locks of dead connections sweep every 60s.

/** Display name for a peer id (lives in the lockHeld leaf; re-exported for every caller) */
export { nameOf };

/** Stable per-peer color (same scheme as pings/cursors) @param {string} peerId */
export function peerColor(peerId) {
	let hash = 0;
	for (let i = 0; i < (peerId ?? '').length; i++) hash = (hash * 31 + peerId.charCodeAt(i)) >>> 0;
	return `hsl(${hash % 360}, 80%, 60%)`;
}

/** @type {string | null} uuid we asked to control */
let pendingRequest = null;
/** 80a K1: the same, for the held-object banner ("Asked…") */
export const controlAsked = writable(/** @type {string | null} */ (null));

/** @param {string} uuid */
export function requestControl(uuid) {
	/** @type {any} */
	const peer = get(peers);
	if (!peer) return;
	pendingRequest = uuid;
	controlAsked.set(uuid);
	peer.send({ type: 'lockrequest', uuid: uuid, name: nameOf(peer.peer.id) });
	showToast('Asked to take control…');
}

const requestLimiter = createRequestLimiter();

/**
 * Holder side: show the Approve/Deny toast. `from` is the connection the request arrived
 * on — the asker named in the payload, and the name shown, come from it, never the payload.
 * @param {any} data @param {string} from
 */
export function applyLockRequest(data, from) {
	/** @type {any} */
	const peer = get(peers);
	if (!peer || !from) return;
	// our own locks are not in the store (it holds remote locks): lockHeld has them, and the
	// request is ours to answer only while our claim is the one that holds (80a K3)
	if (!heldByMe(data.uuid)) return;
	if (!requestLimiter.allow(from, data.uuid, Date.now())) return;
	const objectName = get(objectsGroup)?.getObjectByProperty('uuid', data.uuid)?.name ?? 'object';
	// 113-consent row 6 (Q7): the host can always unlock an agent's lock: their ask is the answer (the sender is the
	// connection, never a payload field)
	const agent = agentOfLock(data.uuid);
	if (agent && from === get(sessionHost)) {
		releaseLock(data.uuid);
		showToast(nameOf(from) + ' (host) unlocked "' + objectName + '" from ' + agent);
		return;
	}
	// decision-toasts-sweep: the asker waits (controlAsked) until this answer comes, so the card is sticky, one per
	// asker and object; it used to close after 15 s and leave the asker waiting with nobody able to answer
	const id = lockAskId(from, data.uuid);
	const ask = { uuid: data.uuid, from };
	lockAsks.set(id, ask);
	showAskToast(id, nameOf(from) + ' asks to control "' + objectName + '"', armActions([
		{ label: 'Approve', action: () => (lockAsks.delete(id), releaseLock(data.uuid)) },
		{
			label: 'Deny',
			action: () => (lockAsks.delete(id), peer.send({ type: 'lockdenied', uuid: data.uuid, to: from }))
		}
	]), () => lockAsks.delete(id), { play: 'hand', offer: 'take-control' }); // 1.90 mac-play-notices: a player in Play sees the ask
	// decision-toasts-sweep-2 (claude:9): on an agent page the agent answers for its own lock (offer kind take-control,
	// read only by an agent page's tpAgent); a person who may edit is never stranded behind it: unanswered for
	// AGENT_LOCK_ASK_MS, the lock is released to them (a person outranks an agent's lock)
	if (agentRequested() && personMayEdit(from)) {
		setTimeout(() => {
			// this ask's own timer: a later ask from the same asker reuses the card id, not this wait
			if (lockAsks.get(id) !== ask || !heldByMe(data.uuid)) return;
			lockAsks.delete(id);
			withdrawAskToast(id);
			releaseLock(data.uuid);
		}, AGENT_LOCK_ASK_MS);
	}
	watchLockAsks();
}

/** how long an agent page has to answer a person's take-control ask before the lock goes to them */
export const AGENT_LOCK_ASK_MS = 60_000;
/** the asker is a person (not an agent page) whose role may edit (no roles plugin = everyone edits) @param {string} from */
function personMayEdit(from) {
	if (isAgentPeer(from)) return false;
	/** @type {any} */
	const roles = get(rolesInfo);
	let role = null;
	try {
		role = typeof roles?.roleOf === 'function' ? (roles.roleOf(from) ?? null) : null;
	} catch {}
	return role !== 'viewer';
}

/** the take-control asks open here: card id -> what it asks @type {Map<string, {uuid: string, from: string}>} */
const lockAsks = new Map();
/** @param {string} from @param {string} uuid */
export const lockAskId = (from, uuid) => 'lock-ask:' + from + ':' + uuid;
/** Withdraw every open ask the predicate names (the lock is no longer ours, or the asker left).
 * @param {(a: {uuid: string, from: string}) => boolean} which */
function withdrawLockAsks(which) {
	for (const [id, a] of [...lockAsks]) {
		if (!which(a)) continue;
		lockAsks.delete(id);
		withdrawAskToast(id);
	}
}
let lockAskWatch = false;
/** an ask is moot once we no longer hold its object, whichever way the lock went (release, idle let-go, reject) */
function watchLockAsks() {
	if (lockAskWatch) return;
	lockAskWatch = true;
	myLocks.subscribe(() => {
		if (lockAsks.size) withdrawLockAsks((a) => !heldByMe(a.uuid));
	});
}

/** Give up our own lock on an object and tell everyone @param {string} uuid */
export function releaseLock(uuid) {
	/** @type {any} */
	const peer = get(peers);
	unpinAgentLocks([uuid]); // 113-consent row 6: Release / Approve / the host end an agent's lock too
	if (!peer) return;
	if (get(selectedObject)?.uuid === uuid) {
		get(TControls)?.detach();
		closeSelectionInspector();
	}
	lockedObjects.update((locks) => locks.filter((l) => !(l[0] === peer.peer.id && l[1] === uuid)));
	dropMyLocks([uuid]);
	peer.send({ type: 'unlock', uuid: uuid });
}

/** 113-consent row 6: send this tab's whole lock set (an agent took some) */
export function sendMyLocks() {
	/** @type {any} */
	const peer = get(peers);
	if (!peer?.peer?.id) return;
	const held = [...get(myLocks).keys()];
	const msg = lockMessage(held, peer.peer.id);
	if (msg.uuid) peer.send(msg);
}

/**
 * 113-consent row 6: an agent's locks end (lock: false, 10 minutes idle, it disconnected, Revoke). An object the person
 * has selected stays held as theirs; the rest are let go for everyone.
 * @param {string[]} uuids @param {string} [by] only that agent's @returns {string[]} the ones let go
 */
export function releaseAgentLocks(uuids, by) {
	const freed = unpinAgentLocks(uuids, by);
	const keep = new Set(lockOnEdit() ? [] : get(selectedObjects));
	/** @type {any} */
	const peer = get(peers);
	const drop = freed.filter((u) => !keep.has(u) && get(myLocks).has(u));
	dropMyLocks(drop);
	if (peer?.peer?.id) for (const uuid of drop) peer.send({ type: 'unlock', uuid });
	return freed;
}

/**
 * A peer let go of an object. Only the SENDER's own row is released, and our pending
 * request treats it as the answer only when the sender was the one holding it (or nobody
 * holds it any more) — a third peer's `unlock` must not hand us an object someone holds.
 * @param {any} data @param {string} from
 */
export function applyUnlock(data, from) {
	if (!from) return;
	let held = false;
	let stillHeld = false;
	lockedObjects.update((locks) => {
		held = holdsLock(locks, from, data.uuid);
		const next = locks.filter((l) => !(l[0] === from && l[1] === data.uuid));
		stillHeld = isHeld(next, data.uuid);
		return next;
	});
	// 80a K15: in "Lock only while editing" a VIEW of an object whose holder stopped editing becomes
	// a selection again, so the gizmo is there for the next edit
	if (held && !stillHeld && lockOnEdit() && get(lockedView) === data.uuid && pendingRequest !== data.uuid) {
		selectObject(data.uuid);
	}
	if (pendingRequest === data.uuid && (held || !stillHeld)) {
		const uuid = pendingRequest;
		pendingRequest = null;
		controlAsked.set(null);
		selectObject(/** @type {string} */ (uuid), true); // grabs the lock for us + opens properties
		showToast('You now control the object');
	}
}

/** Only the holder can deny @param {any} data @param {string} from */
export function applyLockDenied(data, from) {
	/** @type {any} */
	const peer = get(peers);
	if (data.to !== peer?.peer?.id) return;
	if (!holdsLock(get(lockedObjects), from, data.uuid)) return;
	if (pendingRequest === data.uuid) (pendingRequest = null), controlAsked.set(null);
	showToast('Control request denied');
}

let sweepStarted = false;

/** Drop locks whose peer connection is gone (safety net beyond checkLocks) */
export function startLockSweep() {
	if (sweepStarted || typeof window === 'undefined') return;
	sweepStarted = true;
	setInterval(() => {
		/** @type {any} */
		const peer = get(peers);
		if (!peer) return;
		lockedObjects.update((locks) =>
			locks.filter((l) => {
				if (l[0] === peer.peer.id) return true;
				const conn = peer.connections[l[0]];
				// test-health-1: mid-blip the holder's conn is down but the reconnect window still runs —
				// their lock survives until finalizeDisconnect decides (the rule checkLocks keeps, B5).
				// Without it a sweep landing inside a drop released a live peer's locks (net-drop HARD).
				return !!(conn && conn.open) || !!peer.reconnecting?.has(l[0]);
			})
		);
	}, 60000);
}

// ---------------------------------------------------------------------------------------------
// 80a K3: a peer's lock set, two peers taking one object at once, and the receiving-side gate.

/** an object's display name @param {string} uuid */
function objectName(uuid) {
	return get(objectsGroup)?.getObjectByProperty('uuid', uuid)?.name || 'object';
}

/**
 * A peer's `lock` set arrived (from = the connection). Its rows are stored with their stamps; any
 * object we claimed that the peer took FIRST (earlier stamp, then the lower id: every peer works
 * out the same answer) is let go here: out of our selection, and a word to say why.
 * @param {any} data @param {string} from
 */
export function applyRemoteLock(data, from) {
	if (!from) return;
	lockGeometry(data.uuid, from, data.uuids, data.ats);
	noteRemoteAgents(from, data.agents); // 113-consent row 6: which of its objects an agent in that tab holds
	yieldLostLocks(from);
}

/**
 * A lost claim outside the selection is told to the peers with an `unlock` (lockMode.lostClaimsToAnnounce):
 * no lock set of ours will say it, and the row would hold the object once the winner lets go.
 * @param {string[]} lost @param {string[]} selection
 */
function announceLostClaims(lost, selection) {
	/** @type {any} */
	const peer = get(peers);
	const self = peer?.peer?.id;
	if (!self) return;
	for (const uuid of lostClaimsToAnnounce(lost, selection)) {
		lockedObjects.update((locks) => (locks.some((l) => l[0] === self && l[1] === uuid) ? locks.filter((l) => !(l[0] === self && l[1] === uuid)) : locks));
		peer.send({ type: 'unlock', uuid });
	}
}

/**
 * Our claims that lost to another peer's: drop them, take them out of the selection and say who
 * has them. `by` names the peer whose message decided it (for the toast).
 * @param {string} [by]
 */
export function yieldLostLocks(by) {
	/** @type {any} */
	const peer = get(peers);
	const self = peer?.peer?.id;
	if (!self) return;
	const table = get(lockedObjects);
	/** @type {string[]} */
	const lost = [];
	for (const [uuid, at] of get(myLocks)) {
		const holder = holderOf(table, uuid, { self, at });
		if (holder && holder !== self) lost.push(uuid);
	}
	if (!lost.length) return;
	dropMyLocks(lost);
	const current = get(selectedObjects);
	announceLostClaims(lost, current);
	if (current.some((u) => lost.includes(u))) applySelectionSet(current.filter((u) => !lost.includes(u)));
	const who = holderOf(table, lost[0]) ?? by ?? '';
	showToast(nameOf(who) + ' took "' + objectName(lost[0]) + '" first');
}

/** @type {Map<string, {replays: (() => void)[], timer: any}>} from + '\n' + uuid -> edits waiting */
const parked = new Map();
/** how long an edit from a peer that is taking an object over may wait for the hand-over */
export const LOCK_PARK_MS = 1500;
const PARK_MAX = 240;
/** objects with edits waiting for a hand-over, all peers together */
const PARKED_MAX = 512;

/** @param {string} from @param {string} uuid @param {() => void} replay */
function park(from, uuid, replay) {
	const key = from + '\n' + uuid;
	let entry = parked.get(key);
	if (!entry) {
		if (parked.size >= PARKED_MAX) return; // a hand-over waits for a few objects, not thousands
		entry = { replays: [], timer: setTimeout(() => parked.delete(key), LOCK_PARK_MS) };
		parked.set(key, entry);
	}
	if (entry.replays.length < PARK_MAX) entry.replays.push(replay);
}

// every change of the table (a lock, an unlock, a peer gone, the sweep) may finish a hand-over;
// the flush runs after the message that changed it, never inside its applier
let flushQueued = false;
lockedObjects.subscribe(() => {
	if (!parked.size || flushQueued) return;
	flushQueued = true;
	queueMicrotask(() => {
		flushQueued = false;
		flushParked();
	});
});

/** Apply, in order, the parked edits of every peer that now holds its object. */
export function flushParked() {
	if (!parked.size) return;
	/** @type {Map<string, any[]>} the table by object, once per flush */
	const byUuid = new Map();
	for (const l of get(lockedObjects) ?? []) {
		if (!Array.isArray(l)) continue;
		const rows = byUuid.get(l[1]);
		if (rows) rows.push(l);
		else byUuid.set(l[1], [l]);
	}
	for (const [key, entry] of [...parked]) {
		const [from, uuid] = key.split('\n');
		const holder = holderOf(byUuid.get(uuid) ?? [], uuid, myClaim(uuid));
		if (holder && holder !== from) continue;
		parked.delete(key);
		clearTimeout(entry.timer);
		for (const replay of entry.replays) {
			try {
				replay();
			} catch {
				/* one bad edit must not strand the rest */
			}
		}
	}
}

/** a peer left: its parked edits go with it @param {string} peerId */
export function dropPeerLockState(peerId) {
	withdrawLockAsks((a) => a.from === peerId); // the asker left: nobody waits on the answer
	forgetLink(peerId);
	forgetRemoteAgents(peerId);
	for (const [key, entry] of parked) if (key.startsWith(peerId + '\n')) (clearTimeout(entry.timer), parked.delete(key));
	for (const key of rejectAt.keys()) if (key.startsWith(peerId + '\n')) rejectAt.delete(key);
	for (const [key, t] of healTimers) if (key.startsWith(peerId + '\n')) (clearTimeout(t), healTimers.delete(key));
	for (const key of healAt.keys()) if (key.startsWith(peerId + '\n')) healAt.delete(key);
	healBudget.delete(peerId);
}

/** @type {Map<string, number>} from + uuid -> when we last told that peer no */
const rejectAt = new Map();
/** @type {Map<string, any>} from + uuid -> the pending heal */
const healTimers = new Map();
/** one `lockreject` per peer and object in this window; the heal goes this long after the last refused edit */
export const LOCK_REJECT_GAP_MS = 500;
export const LOCK_HEAL_MS = 300;
/** at most one heal per peer (and object) in this window */
export const LOCK_HEAL_GAP_MS = 1000;
/** @type {Map<string, number>} heal key -> when it last went */
const healAt = new Map();
/** object heals per peer in one LOCK_HEAL_GAP_MS (each one sends a whole object); more wait for the next window */
export const LOCK_HEAL_PEER_MAX = 16;
/** the objects those heals may carry in one window (a heal of a group sends everything inside it) */
export const LOCK_HEAL_PEER_NODES = 256;
/** @type {Map<string, {start: number, n: number, nodes: number}>} peer -> object heals in the current window */
const healBudget = new Map();

/** how many objects a heal of `uuid` sends (it and everything inside it; 1 when it is not here) @param {string} uuid */
function subtreeSize(uuid) {
	const root = get(objectsGroup)?.getObjectByProperty?.('uuid', uuid);
	let n = 0;
	root?.traverse?.(() => void n++);
	return Math.max(1, n);
}

/**
 * THE RECEIVING-SIDE GATE (80a K3). An edit of an object somebody else holds is not applied. When
 * WE hold it we answer: `lockreject` (so the sender lets go of it) and, once its stream stops, the
 * object as it is here (`heal`), which undoes the edit on the sender. A third peer's object is the
 * holder's to answer for; an edit from a peer whose claim is still waiting for a hand-over is held
 * a moment (`park`) and applied once that peer holds the object.
 * @param {string} from the connection it came on
 * @param {any} data the message
 * @param {{runtime: boolean, replay: () => void, heal: (peerId: string, uuid: string, flow: boolean) => void, conn?: any, answer?: (uuids: string[]) => boolean}} hooks
 *   `conn` = the connection the edit came on (the answer goes back on it); `answer`: is this refused replace the answer
 *   to an ask of ours (given the objects that are held)? Then it is dropped without a word
 * @returns {boolean} true = apply it
 */
export function gateLockedEdit(from, data, { runtime, replay, heal, conn: via, answer }) {
	const uuids = gatedUuids(data);
	if (!uuids.length) return true;
	/** @type {any} */
	const peer = get(peers);
	const table = get(lockedObjects);
	// a message that replaces several objects is applied only when every one of them may be edited
	const verdicts = uuids.map((uuid) => lockGateVerdict({ data, from, selfId: peer?.peer?.id, table, mine: myClaim(uuid), runtime, uuid }));
	const held = verdicts.filter((v) => v !== 'apply').length;
	if (!held) return true;
	// A replace we ASKED for (what we missed while joining, marked `missed` by the page we asked) is no edit of the sender's: no `lockreject` (it made no
	// change of its own) and no copy of ours back (ours is the OLDER one, and the sender would take it). The asker
	// asks for it again once the object is free.
	if (data.override === true && data.missed === true && answer?.(uuids.filter((_, i) => verdicts[i] === 'reject' || verdicts[i] === 'drop'))) return false;
	for (let i = 0; i < uuids.length; i++) {
	const uuid = uuids[i];
	const verdict = verdicts[i];
	// a hand-over still on its way is waited for only when it is all that holds the message back
	if (verdict === 'park' && held === 1) park(from, uuid, replay);
	else if (verdict === 'reject') {
		const key = from + '\n' + uuid;
		const now = Date.now();
		const conn = via?.open ? via : peer?.connections?.[from];
		if (conn?.open && now - (rejectAt.get(key) ?? -Infinity) >= LOCK_REJECT_GAP_MS) {
			rejectAt.set(key, now);
			sendToPeer(conn, { type: 'lockreject', uuid, edit: data.type });
		}
		// a flow heal sends the flow documents, so one per peer; an object heal one per peer and object.
		// Each goes LOCK_HEAL_MS after the last refused edit, and at most once per LOCK_HEAL_GAP_MS.
		const flow = LOCK_FLOW_TYPES.has(data.type);
		const hkey = flow ? from + '\n#flow' : key;
		clearTimeout(healTimers.get(hkey));
		const schedule = (/** @type {number} */ delay) =>
			healTimers.set(
				hkey,
				setTimeout(() => {
					const wait = LOCK_HEAL_GAP_MS - (Date.now() - (healAt.get(hkey) ?? -Infinity));
					if (wait > 0) return void schedule(wait);
					if (!flow) {
						const t = Date.now();
						const size = subtreeSize(uuid);
						const b = healBudget.get(from);
						if (!b || t - b.start >= LOCK_HEAL_GAP_MS) healBudget.set(from, { start: t, n: 1, nodes: size });
						else if (b.n >= LOCK_HEAL_PEER_MAX || b.nodes + size > LOCK_HEAL_PEER_NODES)
							return void schedule(LOCK_HEAL_GAP_MS - (t - b.start));
						else (b.n++, (b.nodes += size));
					}
					healTimers.delete(hkey);
					healAt.set(hkey, Date.now());
					heal(from, uuid, flow);
				}, delay)
			);
		schedule(LOCK_HEAL_MS);
	}
	}
	return false;
}

/** flow edits: their heal is the flow documents, not the object */
const LOCK_FLOW_TYPES = new Set(['graphcreate', 'graphdelete', 'nodecreate', 'nodemove', 'nodedata', 'nodedelete', 'edgecreate', 'edgedelete']);

/** @type {Map<string, number>} uuid -> last "your change was undone" toast */
const rejectToastAt = new Map();

/**
 * Our edit was refused. Only the peer that HOLDS the object may say so (a `lockreject` from anybody
 * else does nothing); we let go of it, and the object as the holder has it is on its way.
 * @param {any} data @param {string} from
 */
export function applyLockReject(data, from) {
	if (!from || typeof data?.uuid !== 'string') return;
	// counting OUR claim too: in a crossed race both sides reject the other's first edit, and only
	// the one whose claim really wins may make us let go
	if (holderOf(get(lockedObjects), data.uuid, myClaim(data.uuid)) !== from) return;
	const mine = !!myClaim(data.uuid);
	if (mine) dropMyLocks([data.uuid]);
	const current = get(selectedObjects);
	if (mine) announceLostClaims([data.uuid], current);
	if (current.includes(data.uuid)) applySelectionSet(current.filter((u) => u !== data.uuid));
	const now = Date.now();
	if (now - (rejectToastAt.get(data.uuid) ?? -Infinity) < 3000) return;
	rejectToastAt.set(data.uuid, now);
	showToast(nameOf(from) + ' is editing "' + objectName(data.uuid) + '", so your change was not kept');
}

// ---------------------------------------------------------------------------------------------
// 80a K6: letting go on purpose (Release, idle expiry), and a connection that comes back.

/**
 * Let go of `uuids`: out of the selection (which re-sends our lock set) and an `unlock` for any we
 * hold outside it (an Edit Mesh session, a view).
 * @param {string[]} uuids
 */
export function letGoOf(uuids) {
	const drop = new Set(uuids);
	if (!drop.size) return;
	const current = get(selectedObjects);
	const rest = current.filter((u) => !drop.has(u));
	if (rest.length !== current.length) {
		if (rest.length) applySelectionSet(rest);
		else deselectObject();
	}
	for (const u of drop) if (get(myLocks).has(u)) releaseLock(u);
}

/**
 * A dropped connection to `peerId` came back (fix4-net's heal paths all end in sendHandshake with
 * `heal`). Both sides keep what they hold: the heal handshake re-sends each side's set (`locked`
 * carries myLockRows), which replaces the other side's stored set (commandsHandler.lockRestore)
 * and keeps the stamps already stored for what it held before the drop. A claim either side made
 * while the link was down may, for a short while, be dated back to the last message heard over it (lockHeld.raceFloor), so
 * both sides compare the same stamps and agree on one holder; the loser yields (yieldLostLocks).
 * @param {string} peerId
 */
export function healLinkLocks(peerId) {
	noteLinkHealed(peerId);
}

/**
 * 80a K15: an edit lock's 3 s are up: let go, and keep the selection (no gizmo detach, no panel close).
 * @param {string} uuid
 */
export function releaseEditLock(uuid) {
	if (isAgentPinned(uuid)) return; // 113-consent row 6: an agent's lock outlives the person's edit window
	/** @type {any} */
	const peer = get(peers);
	dropMyLocks([uuid]);
	if (peer?.peer?.id) peer.send({ type: 'unlock', uuid });
}

/**
 * 80a K15: the room's mode changed. To "only while editing": let go of every selection lock (keep
 * the selection). Back to "while selected": take what is selected.
 * @param {'select' | 'edit'} mode
 */
function lockModeChanged(mode) {
	clearEditTimers();
	if (mode === 'edit') {
		for (const u of [...get(myLocks).keys()]) releaseEditLock(u);
	} else {
		const sel = get(selectedObjects);
		if (sel.length) applySelectionSet(sel);
	}
	// a reset (we left, a new host) says nothing; a change somebody made does
	if (get(lockMode).at) showToast(mode === 'edit' ? 'This room locks an object only while someone is editing it' : 'This room locks an object while someone has it selected');
}

let idleStarted = false;
/** start the idle expiry once (peerHandler's constructor) */
export function startLockLifecycle() {
	if (idleStarted) return;
	idleStarted = true;
	registerLockModeHooks({ changed: lockModeChanged });
	// a different host (or none: we left) means a different room: its mode comes with its handshake
	let lastHost = /** @type {any} */ (undefined);
	sessionHost.subscribe((hostId) => {
		if (lastHost !== undefined && hostId !== lastHost) resetLockMode();
		lastHost = hostId;
	});
	// 80a-int: the idle expiry is a lazy chunk (off the play boot: a shared play link holds nothing
	// for minutes). Its first check is 15 s out and it subscribes to myLocks on start, so nothing held
	// before the chunk lands is missed.
	void import('./lockIdle').then(({ startLockIdle }) =>
		startLockIdle({
			say: (text, actions) => showToast(text, actions),
			letGo: letGoOf,
			nameOf: objectName,
			alone: () => {
				/** @type {any} */
				const p = get(peers);
				return !Object.values(p?.connections ?? {}).some((c) => /** @type {any} */ (c)?.open);
			}
		})
	);
}
