/**
 * 2.0 NET-14: the handshake, moved out of peerHandler.svelte.js as one block: what a link says when it opens
 * (`sendHandshake`), the asks (`requestFullState`), where we are (`sendMyScene`) and the late-join push list
 * (`WORLD_PUSH`, `pushWorldState`). Functions of `(self, conn, ...)`; the class keeps thin methods of the same
 * names (`peers.sendHandshake` / `requestFullState`), and the calls in here go through those methods.
 * This module never imports peerHandler: the PeerConnection comes in as `self`.
 */
import { softNow } from '../softbody/softProps.js';
import { noteNodesAsked, noteNodeSyncHandshake, myLibraryDigest } from '$lib/nodesHandler';
import { voicePeerConnected } from '$lib/voiceChat';
import { noteSnapshotAsked } from '$lib/connectionState';
import { peerHas, myFeatures, WIRE_PROTO } from '$lib/wireProto';
import { sendAgentLogTo } from '$lib/agentLog';
import { sendAgentChatBacklogTo } from '$lib/agentChat';
import { sendConnectorMutesTo } from '$lib/connectorMute.js'; // 113-final Q6b
import { myKind, rosterRowsOut, isAgentSession, inviteIdOf, isAgentPeer } from '$lib/inviteStore';
import { isHeldOut, blockReplay } from '$lib/peerModeration';
import { myDevice } from '$lib/peerFacts';
import { sessionHost } from '$lib/connectionState';
import { shareableRosterRows } from '$lib/rosterOrigin';
import { fastChannelEnabled } from '$lib/fastChannel';
import { meshHosts } from '$lib/peerDrop';
import { mySceneWire, holdsPrivate, HELD_WHILE_PRIVATE, myScene, privacySplit, sameRoomOrUnknown } from '$lib/peerScenes';
import { moduleVersions } from '$lib/moduleSDK';
import { APP_VERSION, COMMIT_SHA } from '$lib/version.js';
import { healLinkLocks } from '$lib/lockControl';
import { lockModeMessage } from '$lib/lockMode';
import { sceneFilesScopeMessage } from '$lib/sceneFilesScope';
import { myLockRows, busyHooks, heardBeforeHeal, holderNow } from '$lib/lockHeld'; // busyHooks: plan 90 A2
import { rowsOfLiving } from '$lib/lockDeleted';
import { yieldOrphanedRun, simulating, simPaused, simEpoch } from '$lib/physics';
import { handModelState } from '$lib/handModels';
import { envPresetsState, environmentState, environment } from '$lib/environment';
import { materialPresetsState } from '$lib/materialPresets';
import { musicState, music } from '$lib/sceneMusic';
import { soundEditsState, soundEdits } from '$lib/soundEdits'; // 102b-sound
import { scenePanelsState, scenePanels } from '$lib/scenePanels.js'; // 67 S2
import { scenePhysicsState, scenePhysicsState_ } from '$lib/scenePhysics';
import { scenePostStates, postStacks } from '$lib/scenePost';
import { sceneBakeState } from '$lib/sceneBake'; // 98 P1
import { transportState, transport } from '$lib/musicClock';
import { startClockSync } from '$lib/clockSync';
import { sessionNow } from '$lib/sessionClock';
import { patchState, patch } from '$lib/audioPatch';
import { gameStatePayload } from '$lib/gameSync';
import { gameState } from '$lib/gameState';
import { kitPayload } from '$lib/kit/runtime.js';
import { kitEntityPayloads } from '$lib/kit/entityApp.js'; // 34 R2 (kit-entities)
import { behaviourPayloads } from '$lib/behaviours/load.js';
import { localSceneCount, connectDecisionApplies, noteHandshakeDeferred, registerWorldStatePush } from '$lib/sessions';
import { isVRMode, lockedObjects, objectsGroup } from '../../stores/sceneStore';
import { knownForAsk, stampsClearedAt, ownChangeAt, MISSED_TOLD_MS } from '$lib/editStamps'; // reconnect keeps the newest copy
import { userdata, waitingForApproval, peers, loading } from '../../stores/appStore';
import { get } from 'svelte/store';
import { STATE_PULLS } from './registry.js';
import { sendToPeer } from './send.js';
import { sessionVolumesNow, agentPanelsLazy } from './apply.js';

/** @typedef {import('../peerHandler.svelte.js').PeerConnection} PeerConnection (a type only: no import at run time) */
/** does this page hold an object under this id? (as peerHandler's) @param {string} uuid */
const holdsObject = (uuid) => !!get(objectsGroup)?.getObjectByProperty('uuid', uuid);

/** the held locks and the roster rows, as peerHandler mirrors them @type {any} */
let locked;
lockedObjects.subscribe(value => { locked = value });
/** @type {any} */
let users;
userdata.subscribe(value => { users = value });

/**
 * A1: WHERE WE ARE, and in the handshake it goes out AHEAD of everything else. Until
 * A1 the only thing that taught a joiner the host's scene name was the `atscene`
 * riding the `getmodulestate` reply — which lands AFTER the handshake has already
 * decided what to do with the objects, so every scene-aware read during the one
 * moment that matters saw no evidence at all. PeerJS conns are ordered and reliable,
 * so sending it first means the receiver's row for us is fresh before ANY handshake
 * decision is taken on the far side.
 *
 * Both-unnamed stays byte-identical: an empty scene gates nothing (the
 * only-on-evidence rule), and `sendMySceneState` still answers getmodulestate — that
 * is the path for a peer on an older build, and the unconditional-reply contract that
 * module documents.
 * @param {PeerConnection} self @param {any} conn
 */
export function sendMyScene(self, conn) {
	// R22 round 35: `mySceneWire` is the ONE builder of this row — while we are editing a
	// scene privately it answers `{scene:'', hash:'', private:true}`, so the very first
	// message of a handshake is where the name stops. Reading `myScene()` here (which is
	// the SCREEN's answer, name and all) would leak it to every peer that ever connects.
	sendToPeer(conn, { type: 'atscene', ...mySceneWire(), at: sessionNow() });
}

/**
 * A2: THE FULL-STATE BURST, factored out of `sendHandshake` so that ARRIVING in a
 * room can ask for exactly what opening a connection asks for. It has to be the same
 * burst, not a subset: the room gate withholds every ROOM_SCOPED family while a peer
 * is away, so a traveller owes itself all of them on arrival, and a hand-picked list
 * would silently rot the day a domain is added (the `scenePostState` lesson - a field
 * that hand-lists what it sends drops the next field somebody adds).
 *
 * ORDER IS PRESERVED VERBATIM from the handshake, and one line of it is load-bearing:
 * `gettriggers` AHEAD of `getnodes` (DEVX #18), so a node lands in a COMPLETE trigger
 * history rather than history landing on a node that has already been ticking. Core
 * does not need it - the epoch and the merge are order-independent - but a CONSUMER
 * with a first-sight rule of its own (the collectible module seeds each node's stamp
 * without counting) is racy in the other order and correct in this one.
 *
 * `atscene` LEADS, for the same reason it leads the handshake: the peer we are asking
 * has to know we are in its room before it decides whether to answer - its reply side
 * is gated by `sameRoomOrUnknown`, so an unrefreshed row would have it withhold the
 * very state we just travelled to get.
 *
 * THERE IS NO `getgame` HERE, and it was tried. The handshake covers the game by a
 * PUSH, so a pull looked like the obvious completion of the burst - and it is
 * MEASURABLY INERT for the only caller there is. `travelToLevel` re-asserts the
 * traveller's CARRIED game state through `gameStateRestore`, which stamps
 * `Date.now()` on purpose (21-F4 fork 3, campaign semantics: your progress comes
 * with you), so the arriving state is always the newest and the room's reply always
 * loses latest-wins. Measured: the traveller read `{state:'menu'}` beside a room
 * sitting at `'playing'`, and that is fork 3 working, not a gap. The room's game
 * converges the ordinary way - the NEXT transition broadcasts, and the traveller is
 * in the room to receive it (scene-isolation section 5 asserts both halves).
 * ARRIVING is the one field this burst adds to the handshake's. Without it the
 * re-sync pops a share-or-stash prompt on everybody already in the room: a traveller
 * asks for objects while HOLDING objects (the scene file it just loaded), which is
 * the exact shape `deferUntilShareChoice` reads as two worlds merging. It is not one
 * - what the traveller holds is that room's OWN scene - so the flag says so and the
 * receiver answers instead of asking. Additive: absent means false, so the handshake
 * is byte-identical and an older peer simply asks the question it always asked.
 * `known` (a link that came back: a heal, or a page that reloaded): the ask says what this page changed and removed
 * last, so the answer keeps the newest copy of each object (editStamps.js).
 * @param {PeerConnection} self @param {any} conn @param {{arriving?: boolean, known?: boolean}} [opts]
 */
export function requestFullState(self, conn, opts = {}) {
	self.sendMyScene(conn)
	// an agent's page says to its own host only what it changed ITSELF since it last heard the host before the drop:
	// the host leaves those out of its reply and asks for them back (`want`, sessionHandshake.pushOwnChanged)
	// (a link that did not drop, e.g. a host back from a reload: nothing, as before)
	const agent = myKind() === 'agent';
	const heard = agent && get(sessionHost) === conn.peer ? heardBeforeHeal(conn.peer) : null;
	// ...and only about the scene it held then (none put on screen here since)
	const since = heard !== null && stampsClearedAt() <= heard ? heard : null;
	const known = opts.known && (!agent || since !== null) ? knownForAsk(conn.peer, holdsObject, agent ? { ownSince: since } : {}) : undefined;
	// this peer's page reloaded (hostProven) and may have restored an older copy: its flow must not replace ours
	const keepOurs = !!self.sawReturn?.has(conn.peer);
	sendToPeer(conn, {type: 'getobjects', count: localSceneCount(), ...(opts.arriving ? { arriving: true } : {}), ...(known ? { known } : {})})
	noteSnapshotAsked(conn.peer)
	if (get(sessionHost) === conn.peer) noteSceneGiver(conn.peer) // the page our scene comes from (askMissed)
	// the `getstate` FEATURE: toward a peer whose link has it, ONE ask stands for every request below, answered
	// in the same order. A link whose features are not heard yet (our own dial, before its `modules`) has no
	// feature, so a first handshake we dial sends the requests one by one, as every link did before.
	if (peerHas(conn.peer, 'getstate') && myFeatures().includes('getstate')) {
		sendToPeer(conn, {type: 'getstate', ask: noteNodesAsked(conn.peer, { keepOurs })})
		noteNodeSyncHandshake(conn.peer)
		return
	}
	// NET-05: the same requests, one by one, from the same list a `getstate` stands for (wire/registry.js
	// STATE_PULLS: its order is the order here, `gettriggers` ahead of `getnodes`). `getroomanchor` is a REQUEST
	// rather than a push (CO1): a scene that never colocated answers nothing at all.
	for (const type of STATE_PULLS) {
		if (type !== 'getnodes') {
			sendToPeer(conn, {type})
			continue
		}
		// a reply never reverts a data write we make after this ask; `ask` = the id the reply echoes (ggp-reply-mark)
		sendToPeer(conn, {type: 'getnodes', ask: noteNodesAsked(conn.peer, { keepOurs })})
		noteNodeSyncHandshake(conn.peer) // 54i row g: a deferred ask re-arms the nodesync join window
	}
}

/** when a guest asks what it missed (ms after a link works): at once, and for parts that were still on their way to the host */
const MISSED_ASKS = [0, 4000, 20000];
/** how far back an ask says what this page holds newer (the host answers no further back: sessionHandshake.js MISSED_MS) */
const MISSED_KNOWN_MS = 180000;
/** who it was asked about already, "host person". Once per person, not per link: a link that comes back heals by itself
 * (requestFullState), and the host would count everything that heal brought it as that person's work @type {Set<string>} */
const missedAsked = new Set();

/**
 * Our link to a third person works (their first `modules`): ask the page that gave us the scene, our host, what they
 * made or changed before it did (sendMissed). Each ask says what we hold newer (`known`: our own changes and what we
 * heard from others; an older host does not read it). An ask waits while our own scene is still landing, and they go
 * on when the host role moves to somebody else in between: the page that answered us is the one that knows since when.
 * No host known yet: looked at again for a while. The page that gave us the scene has LEFT (before this, or between
 * two asks): one person who is still there is asked in its place (missedStandIn).
 * @param {any} self @param {any} conn the link to that person @param {number} [tries]
 */
export function askMissed(self, conn, tries = 0) {
	const led = get(sessionHost);
	const host = led || missedStandIn(self, conn.peer);
	if (missedAsked.has(host + ' ' + conn.peer)) return;
	if (!host) return void (tries < 20 && setTimeout(() => conn.open !== false && askMissed(self, conn, tries + 1), 1000));
	// a host from before 2.10.1 does not know the ask (it would count it as a failing message): not asked
	// (our host's own work reaches us over its link; a page asked in the host's place may be the one we ask about)
	// (an assistant's page names the next host itself: when that is the person asked about and the first host is gone, they are asked)
	const first = !sceneGiver || sceneGiver.id === host || !!self.connections?.[sceneGiver.id]?.open;
	if ((led && host === conn.peer && first) || !peerHas(host, 'getmissed')) return;
	if (missedAsked.size >= 512) missedAsked.clear();
	missedAsked.add(host + ' ' + conn.peer);
	const ask = (/** @type {number} */ waited) => {
		const to = self.connections[host]?.open ? host : missedStandIn(self, conn.peer);
		const link = self.connections[to];
		if (conn.open === false || !to || !link?.open) return;
		if (/** @type {any[]} */ (get(loading) ?? []).length && waited < 30) return void setTimeout(() => ask(waited + 1), 1000);
		const e = knownForAsk(to, holdsObject)?.e?.filter(([, at]) => at > sessionNow() - MISSED_KNOWN_MS);
		noteMissedAsk(to, conn.peer);
		sendToPeer(link, { type: 'getmissed', from: conn.peer, ...(e?.length ? { known: { e } } : {}) });
	};
	for (const ms of MISSED_ASKS) setTimeout(() => ask(0), ms);
}

/** the page that gave us our scene (our host when we asked for it), and when we asked (ms) @type {{id: string, at: number} | null} */
let sceneGiver = null;
/** @param {string} peerId @param {number} [now] */
export function noteSceneGiver(peerId, now = Date.now()) {
	sceneGiver = { id: peerId, at: now };
}

/**
 * THE PAGE THAT GAVE US OUR SCENE HAS LEFT while we were still joining: nobody there can say any more what a third
 * person made in the gap. Somebody who was in the session before us still holds it, so ONE of them is asked in its
 * place: a person (an assistant's page answers no ask) whose page knows the ask, the lowest id, and the person we ask
 * about only when nobody else is there (then about their own work). That page answers only a guest its host told it
 * about (sessionHandshake.js sendMissed), so nobody is asked long after our join, and nobody when we joined nobody.
 * Nobody who stands in another scene or keeps theirs private: that page would not answer.
 * @param {any} self @param {string} person whose work we ask about @param {{agent?: (id: string) => boolean, here?: (id: string) => boolean}} [o] for tests
 * @returns {string} '' = nobody
 */
export function missedStandIn(self, person, o = {}) {
	const giver = sceneGiver;
	if (!giver || self.connections?.[giver.id]?.open || Date.now() - giver.at > MISSED_TOLD_MS) return '';
	const agent = o.agent ?? isAgentPeer;
	const here = o.here ?? ((/** @type {string} */ id) => !privacySplit(id) && sameRoomOrUnknown(id));
	const me = String(self.peer?.id ?? '');
	const ids = Object.keys(self.connections ?? {})
		.filter((id) => id !== me && id !== giver.id && self.connections[id]?.open && !agent(id) && peerHas(id, 'getmissed') && here(id))
		.sort();
	return ids.find((id) => id !== person) ?? ids[0] ?? '';
}

/** how long after an ask a replace from the asked page is taken for its answer (a big model takes a while to leave) */
export const MISSED_ANSWER_MS = 20000;
/** how long a refused answer waits for its objects to be let go, and how many objects one ask names again */
export const MISSED_AGAIN_WAIT_MS = 120000;
export const MISSED_AGAIN_IDS = 64;
/** how many refused objects are remembered (they go in asks of MISSED_AGAIN_IDS, a little apart) */
export const MISSED_AGAIN_KEPT = 512;
/** the last ask, and the session time of the oldest ask an answer may still belong to
 * @type {{host: string, person: string, at: number, since: number} | null} */
let missedAsk = null;
/** @param {string} host @param {string} person @param {boolean} [fresh] an ask for refused objects: its answer is read from now on @param {number} [now] */
function noteMissedAsk(host, person, fresh = false, now = Date.now()) {
	const open = !fresh && missedAsk && missedAsk.host === host && now - missedAsk.at <= MISSED_ANSWER_MS;
	missedAsk = { host, person, at: now, since: open && missedAsk ? missedAsk.since : sessionNow() };
}
/** @typedef {{host: string, person: string, ids: Set<string>, since: number, timer: any}} MissedAgain */
/** refused answers that wait to be asked for again @type {MissedAgain | null} */
let missedAgain = null;

/**
 * The lock gate refused a replace (wire/receive.js): somebody, we or a third person, took hold of an object between
 * our ask and the answer. When it is the answer to an ask of ours (from the page we asked, shortly after), the gate
 * drops it without a `lockreject` and without sending our older copy back, and we ask for these objects once more
 * (`again`) when nobody holds them any longer: the host counted them as sent. Only a replace the host marked as its
 * answer comes here (`missed`): an edit of its own is refused aloud as ever.
 * @param {any} self @param {string} from who sent the replace @param {string[]} uuids the held objects in it
 * @param {{now?: number, held?: (uuid: string) => boolean}} [o] for tests
 * @returns {boolean} true = it was an answer
 */
export function missedRefused(self, from, uuids, o = {}) {
	const now = o.now ?? Date.now();
	if (!uuids.length || !missedAsk || missedAsk.host !== from || now - missedAsk.at > MISSED_ANSWER_MS) return false;
	if (missedAgain?.host !== from) {
		clearInterval(missedAgain?.timer);
		/** @type {MissedAgain} */
		const mine = { host: from, person: missedAsk.person, ids: new Set(), since: now, timer: null };
		missedAgain = mine;
		mine.timer = setInterval(() => missedAgainTick(self, mine, o), 1000);
	}
	for (const id of uuids) if (missedAgain.ids.size < MISSED_AGAIN_KEPT) missedAgain.ids.add(id);
	return true;
}

/** @param {any} self @param {MissedAgain} a @param {{now?: number, held?: (uuid: string) => boolean}} o */
function missedAgainTick(self, a, o) {
	const link = self.connections?.[a.host];
	const late = Date.now() - a.since > MISSED_AGAIN_WAIT_MS;
	const held = o.held ?? ((/** @type {string} */ id) => !!holderNow(id));
	if (!late && link?.open && [...a.ids].some(held)) return;
	clearInterval(a.timer);
	if (missedAgain === a) missedAgain = null;
	if (late || !link?.open) return;
	const ids = [...a.ids];
	const ask = (/** @type {number} */ i) => {
		const to = self.connections?.[a.host];
		if (!to?.open) return;
		const e = knownForAsk(a.host, holdsObject)?.e?.filter(([, at]) => at > sessionNow() - MISSED_KNOWN_MS);
		noteMissedAsk(a.host, a.person, true);
		sendToPeer(to, { type: 'getmissed', from: a.person, again: ids.slice(i, i + MISSED_AGAIN_IDS), ...(e?.length ? { known: { e } } : {}) });
	};
	ask(0);
	// the host answers one such ask a second
	for (let i = MISSED_AGAIN_IDS; i < ids.length; i += MISSED_AGAIN_IDS) setTimeout(() => ask(i), (i / MISSED_AGAIN_IDS) * 1100);
}

/**
 * An answer (`missed`) about an object WE changed or removed since we asked: the host's copy was read before that
 * reached it, so ours is the newer one and the answer is dropped (wire/receive.js). Asked for again, which brings the
 * host's copy with our change in it.
 * @param {any} self @param {string} from @param {string[]} uuids the objects the answer names
 * @param {{now?: number, changedAt?: (uuid: string) => number}} [o] for tests
 * @returns {boolean} true = drop it
 */
export function missedStale(self, from, uuids, o = {}) {
	const now = o.now ?? Date.now();
	const ask = missedAsk;
	if (!ask || ask.host !== from || now - ask.at > MISSED_ANSWER_MS) return false;
	const stale = uuids.filter((id) => (o.changedAt ?? ownChangeAt)(id) >= ask.since);
	return stale.length > 0 && missedRefused(self, from, stale, { now });
}

/** we left the session (and tests): forget the asks, and who gave us the scene */
export function resetMissedAsks() {
	clearInterval(missedAgain?.timer);
	missedAgain = missedAsk = sceneGiver = null;
	missedAsked.clear();
}

// Send the initial handshake (locks, known hosts, whitelist, object/node sync requests).
// Must only be called once the connection is open — messages sent earlier are dropped by peerjs.
/** @param {PeerConnection} self @param {any} conn @param {string} peerId @param {boolean} getobjects @param {string} id
 * @param {{heal?: boolean}} [opts] heal: this conn REPLACES one that dropped (the reconnect window) */
export function sendHandshake(self, conn, peerId, getobjects, id, opts = {}) {
	// 80a K6: a healed link keeps what both sides hold; this handshake's `locked` re-sends ours, and claims
	// made while it was down are compared by their real stamps for a short while (lockControl.healLinkLocks)
	if (opts.heal) healLinkLocks(peerId);
	noteNodeSyncHandshake(peerId) // 54i row g: the nodesync join window runs from the link, not a later first nodesync
	// 25-F: an approval dial-back SAYS it is one, ahead of everything else (the roadmap's
	// "first message"). The metadata already carried it; this is the same answer for a
	// peer that reads messages rather than metadata, and it is idempotent on a joiner
	// that has already moved on.
	if (self.approvedDialBacks.delete(peerId)) sendToPeer(conn, { type: 'joinresult', result: 'approved' });
	// THE HOST GREETS AN ADMITTED GUEST WITH A SECRET OF ITS OWN, over this link and no other: what it
	// proves itself with if it (or we) reload. A fresh one after every relink (it was taken by the dial).
	if (!get(sessionHost) && !self.hostAway && myKind() !== 'agent' && !self.rj.hasIssued(peerId)
		&& /** @type {any[]} */ (get(userdata)).some((/** @type {any} */ u) => u[0] === peerId)) {
		self.rj.issue(peerId, conn, self.invitedRoles.get(peerId), inviteIdOf(peerId));
	}
	// 60-int: a HEAL says so before anything that is answered. Our end of the old link is
	// closed (F-3's silence close, or a drop), but theirs may still read `open` — a close
	// never crosses a dead link — and they would keep sending, and answering this very
	// handshake, into it (net-drop on the deployed preview: one direction's edits lost)
	if (opts.heal || self.reconnecting.has(peerId)) sendToPeer(conn, { type: 'relink' });
	// a conn opened to them — whatever goodbye they once sent is history
	self.gracefulLeft.delete(peerId);
	// fix-agenttest 5: only the peers we are LINKED to now (peerDrop.meshHosts) — a closed conn
	// waiting out its reconnect window is still a key here, and a joiner told about it
	// dialled a departed peer (peer-unavailable)
	let hosts = meshHosts(id, peerId, self.connections, self.reconnecting);
	console.log("sending to " + peerId + "  remote " + hosts)
	// 80a K3 (L5): every object we hold, each with its stamp, not just the primary selection
	let locks = rowsOfLiving([...locked, ...myLockRows()]);
	// A1: WHERE WE ARE, ahead of everything else — the reasoning lives on
	// `sendMyScene`, which A2 shares with the arrival re-sync for the same reason.
	self.sendMyScene(conn);
	// 25-E: the clock round trip goes out SECOND — ahead of every full-state request —
	// so on an ordered conn the host's first pong lands before its content does, and a
	// grossly wrong joiner clock is corrected before the history it would mis-stamp
	// arrives (flowRuntime shifts its cutoffs for whatever still lands first).
	startClockSync(peerId);
	// R22 round 35: `locked` is ROOM_SCOPED and this is a DIRECT send, so the broadcast
	// gate never sees it — a private peer would hand a stranger the uuids it is holding in
	// a scene that stranger cannot see. Our own table is stale while private anyway (every
	// incoming lock is dropped by the room gate), so forwarding it would be wrong twice.
	// `hostsPrivate` is read once here and reused by the content hold further down.
	const hostsPrivate = holdsPrivate();
	if (!hostsPrivate) sendToPeer(conn, {type: 'locked', lockeditems: locks})
	// 80a K15: the host tells a joiner the room's lock mode (nothing while it was never changed)
	const lockModeMsg = get(sessionHost) === null ? lockModeMessage() : null;
	if (lockModeMsg) sendToPeer(conn, lockModeMsg)
	// ...and where files added to a scene go (nothing while it was never changed)
	const sceneFilesMsg = get(sessionHost) === null ? sceneFilesScopeMessage() : null;
	if (sceneFilesMsg) sendToPeer(conn, sceneFilesMsg)
	sendToPeer(conn, {type: 'hosts', hosts: hosts})
	sendToPeer(conn, {type: 'userdata', userdata: rosterRowsOut(shareableRosterRows(users.filter((/** @type {any} */ u) => !isHeldOut(u[0])), get(waitingForApproval)), self.peer.id)})
	// 80a R1
	self.announceJoinedHost(get(sessionHost), conn);
	// 55 A8: the newest agent log lines, so a late joiner's AI window shows what was built
	if (!(hostsPrivate && HELD_WHILE_PRIVATE.has('agentlog'))) sendAgentLogTo(conn);
	sendAgentChatBacklogTo(conn); // 56 C1: the agent chats so far
	sendConnectorMutesTo(conn); // 113-final Q6b: whose connector lines the host hid
	busyHooks.sendTo?.(conn); // plan 90 A2: our busy markers (a late joiner sees them)
	// 56 C13: a HOST hands every guest its session volume (rows + thumbnails, no bytes)
	if (!get(sessionHost)) sessionVolumesNow().then((m) => m.volumePeerOpened(peerId, conn)).catch(() => {});
	// 67: an agent page hands a (re)connected person their panels back, and its declared tools
	if (isAgentSession()) agentPanelsLazy((m) => m.panelsPeerOpened(peerId, conn));
	// 55 A9: a moderator hands its block list on, so a blocked re-dial is refused by
	// whichever peer it reaches — including one that joined after the block
	for (const k of blockReplay()) sendToPeer(conn, k);
	// V3: app version rides the modules handshake — old peers ignore the extras,
	// old senders omit them (checkPeerAppVersion is silent on absence)
	// 101 F1: `proto` + `caps` are additive too (the same two the dial metadata carries)
	sendToPeer(conn, {type: 'modules', versions: moduleVersions(), appVersion: APP_VERSION, sha: COMMIT_SHA, dev: myDevice(get(isVRMode)), proto: WIRE_PROTO, ...(hostsPrivate ? {} : { libraryDigest: myLibraryDigest() }), features: myFeatures({ fc: fastChannelEnabled() })}) // 55 A9: `dev` is additive
	// 37 R15: the chat so far. Chat is MESH-WIDE (not a room's content), so this goes out
	// whatever the connect decision / privacy hold below decides about the scene.
	sendToPeer(conn, {type: 'getchat'})
	// R22 round 33 — NOTHING MOVES UNTIL THE DECISION, INCLUDING WHAT WE ASK FOR.
	//
	// When this handshake is the one that will put the connect decision on screen (we
	// joined THEM, our scene has never been saved, and we are holding work), the CONTENT
	// half of it waits. Two different leaks, one condition:
	//
	//   · the scene SINGLETONS describe a world that is about to be saved-and-left or
	//     dismissed, and they are latest-wins — a joiner's fresher `changedAt` would
	//     CLOBBER the host's sky, gravity and game with the look of a world nobody in
	//     the room ever agreed to receive. Identity is not content, so `handmodel` and
	//     the preset library still go.
	//   · `requestFullState` is an INVITATION for a world to arrive.
	//     The share-or-stash gate can drop what a peer sends unasked, but the honest
	//     thing is not to ask until there is a decision behind the asking.
	//
	// The request is DEFERRED, never cancelled: whatever ends the decision issues it
	// (`askDeferredState` in sessions.js), by which time we hold a saved-and-cleared
	// scene or nothing at all — so the request goes out with count 0 and the host's own
	// row-1/row-5 fast path answers it without a question of its own.
	//
	// THE DEGENERATE EDGE, and it is safe: a host that never sends `getobjects` opens no
	// gate here, so no decision is ever put and nothing is exchanged in either direction.
	// Only a build that would not have asked us anything can reach it.
	//
	// R22 ROUND 35 — AND THE SAME WITHHOLDING FOR A PRIVATE SCENE, for a different
	// reason. These singletons are ROOM_SCOPED types sent straight down the conn, so
	// `broadcast`'s gate never sees them: a peer connecting while we edit privately would
	// receive our private scene's sky, gravity, music, look and game state. The request
	// half goes with it — asking for a world every gate will make us drop is bytes for
	// nothing. It is NOT `noteHandshakeDeferred`, which promises a request at the end of a
	// DECISION: there is no decision here, and the ask comes back the moment we share or
	// rejoin (both end in a full-state re-sync of their own).
	const secret = hostsPrivate;
	// test-health-1: the connect decision is a FIRST-CONTACT question; a healed conn is the same
	// session coming back, so it never holds (it deferred our state for a decision nobody asked:
	// net-drop HARD healed, open both ways, and no edit crossed)
	// …and neither does a link that came back through the reconnect check: what both sides hold is this session's scene
	const holdContent = secret || (getobjects && !opts.heal && !self.cameBack.has(peerId) && connectDecisionApplies(get(sessionHost) === peerId, myScene()?.scene ?? ''));
	if (holdContent && !secret) noteHandshakeDeferred(peerId);
	// JOINING: the first contact with the host whose session we join. Its world is the one that counts: ours is not
	// stated here at all (a sky we looked at, a game a scene load reset, would replace the running ones for everybody);
	// with work of ours it goes with the objects the person agreed to share (pushWorldState), and with none it yields.
	const joining = get(sessionHost) === peerId && !opts.heal && !self.cameBack.has(peerId);
	if (joining) {
		const empty = localSceneCount() === 0;
		joiningHosts.set(peerId, empty);
		if (empty) yieldWorld();
	} else joiningHosts.delete(peerId);
	// NET-05: the scene singletons, from the one list (WORLD_PUSH, below): sky, music, sound edits,
	// scene panels, physics, tempo, routing, the looks, the bake. Withheld together: a joiner's fresher `changedAt` would
	// otherwise clobber the host's (23-A2/A4 for tempo and routing)
	if (!holdContent && !joining) pushWorldRows(conn, (row) => !row.late)
	sendToPeer(conn, handModelState())
	sendToPeer(conn, envPresetsState())
	sendToPeer(conn, materialPresetsState())
	// test-health-1: a HEALED conn re-syncs as `arriving` — what each side holds is the same room's
	// scene, so it is not two worlds merging: without the flag the far side asked share-or-stash
	// and its gate DROPPED everything we sent (net-reconnect / net-drop: open both ways, edits lost)
	if (getobjects && !holdContent) self.requestFullState(conn, opts.heal ? { arriving: true, known: true } : self.cameBack.has(peerId) ? { known: true } : {})
	// NET-05: the documents that follow the asks, from the same list: the game, the kit document (34 R2: its
	// events are NOT sent, history fires nothing), the kit's entity set from every peer that holds one, and
	// every behaviour document this peer holds (34 R3 D1: a joiner takes the newer)
	if (!holdContent && !joining) pushWorldRows(conn, (row) => !!row.late)
	// 24-A A2: WHETHER A SIM IS RUNNING HERE, for a late joiner. `simulate` went out at
	// start/stop only, so a peer joining mid-run kept `remoteSimulating` null and neither
	// the knock probes nor play-mode grab armed until the sim restarted (A1's finding;
	// football's late joiner mid-match is the case). The start message's own shape, so
	// an older joiner applies it exactly as it applies the live one, and held with the
	// singletons — a running sim is content about THIS room.
	// mac-play-sim-successor: a run we kept stepping alone while offline gives way BEFORE it could be pushed here
	// (the room kept its game running meanwhile; the push from their side makes us adopt it)
	yieldOrphanedRun({ downMs: opts?.heal ? Date.now() - (self.windowOpenedAt.get(peerId) ?? Date.now()) : 0 })
	if (!holdContent && !joining && get(simulating))
		sendToPeer(conn, { type: 'simulate', running: true, paused: get(simPaused), epoch: simEpoch() })
	// module state is the one PER-PEER payload in the get* family (each peer
	// answers with its OWN states — e.g. campreview presence), so it can't be
	// deduped down to the host like the shared-scene requests above (B5)
	sendToPeer(conn, {type: 'getmodulestate'})
	// 21-G2: the project manifest (scene histories + asset list) for late joiners
	sendToPeer(conn, {type: 'getproject'})
	// join them into the voice mesh if our mic is live
	voicePeerConnected(peerId);
	// scatter-sync: what we said while this approved joiner's conn was still opening, in
	// order, re-gated NOW (their room row may have arrived since). After the handshake, so
	// the joiner already knows where we stand; the full-state reply after it is add-only.
	for (const payload of self.dialBackQueue.take(peerId)) {
		if (!conn.open) break;
		if (self.withholdFrom(peerId, payload)) continue;
		self.sendTo(peerId, conn, payload);
	}
}

/**
 * NET-05: THE LATE-JOIN PUSH LIST. The scene documents a peer STATES when a link opens (`sendHandshake`: join,
 * room arrival, heal) and repeats with a consented objects reply (`pushWorldState`), in the order they go out.
 * One list, so the two cannot drift: a new scene document is one row here.
 *
 * `late`: the handshake sends the row AFTER its asks (`requestFullState`), the others before.
 * `handshakeOnly`: the objects reply leaves the row out (tempo and routing, as it always did).
 * `msgs`: what to send now; empty when the document has never been written (sound edits, the bake).
 * `simulate` is not a row: each of the two callers has its own condition for it.
 * @type {ReadonlyArray<{name: string, late?: boolean, handshakeOnly?: boolean, msgs: () => Iterable<any>}>}
 */
const WORLD_PUSH = Object.freeze([
	{ name: 'environment', msgs: () => [environmentState()] },
	{ name: 'music', msgs: () => [musicState()] },
	// 102b-sound: only once a sound was ever edited
	{ name: 'sound edits', msgs: () => (soundEditsState().changedAt ? [soundEditsState()] : []) },
	// 67 S2: the scene panels, only once a panel was ever made
	{ name: 'scene panels', msgs: () => (scenePanelsState().changedAt ? [scenePanelsState()] : []) },
	{ name: 'physics', msgs: () => [scenePhysicsState()] },
	{ name: 'transport', handshakeOnly: true, msgs: () => [transportState()] },
	{ name: 'patch', handshakeOnly: true, msgs: () => [patchState()] },
	// L-C: one per post DOCUMENT, the scene look and any camera looks
	{ name: 'looks', msgs: () => scenePostStates() },
	// 98 P1: the bake, only once this scene has ever had one (an unbaked scene says nothing)
	{ name: 'bake', msgs: () => (sceneBakeState().changedAt ? [sceneBakeState()] : []) },
	{ name: 'game', late: true, msgs: () => [gameStatePayload()] },
	{ name: 'kit', late: true, msgs: () => [kitPayload()] },
	{ name: 'kit entities', late: true, msgs: () => kitEntityPayloads() },
	{ name: 'behaviours', late: true, msgs: () => behaviourPayloads() },
	// cloth torn in the run that is on
	{ name: 'torn cloth', late: true, msgs: () => softNow()?.clothTearPayloads() ?? [] },
	{ name: 'broken things', late: true, msgs: () => softNow()?.breakNow()?.breakPayloads() ?? [] }
]);

/** hosts we are joining and have not answered yet -> did our world yield already (once: the host's own state arrives
 * before its ask) @type {Map<string, boolean>} */
const joiningHosts = new Map();

/** Our page holds nothing of its own and joins a session: what its sky, game, gravity and the rest say counts as older
 * than anything the host says, its untouched defaults (stamp 0) included. */
function yieldWorld() {
	for (const store of /** @type {any[]} */ ([environment, music, scenePhysicsState_, transport, patch]))
		store.update((/** @type {any} */ v) => ({ ...v, changedAt: -1 }));
	// a host that never made one of these says nothing about it, so ours go (what it has comes with its answer)
	postStacks.set({});
	soundEdits.set({ edits: {}, changedAt: 0 });
	scenePanels.set({ list: [], changedAt: 0 });
	gameState.update((/** @type {any} */ v) => ({ ...v, changedAt: -1, varsAt: {} }));
}

/** Send the rows of WORLD_PUSH that `pick` keeps, in list order, down one link.
 * @param {any} conn @param {(row: {late?: boolean, handshakeOnly?: boolean}) => boolean} pick */
function pushWorldRows(conn, pick) {
	for (const row of WORLD_PUSH) {
		if (!pick(row)) continue;
		for (const msg of row.msgs()) sendToPeer(conn, msg);
	}
}

/**
 * R22 round 33 — WHAT A CONSENTED OBJECTS REPLY OWES BESIDE THE OBJECTS.
 *
 * The five scene singletons below are PUSHED by `sendHandshake` and never requested:
 * only `scenepost` has a `get*` of its own. So anything the share-or-stash gate DROPS
 * from them (round 32 holds both directions) is gone for good — `resolveGate`'s refetch
 * can ask for objects, nodes, annotations, joints, anim, huds and shader graphs, and has
 * nothing to ask for the sky, the music, the gravity or the game. The peer who answers
 * the question is left in the stock studio look while the room has a sunset, until
 * somebody happens to touch a slider.
 *
 * Sending them with the reply closes that: an objects reply is "here is my world", and
 * the world's look is part of it. Every one is latest-wins on its own stamp, so an
 * ordinary ungated reply just repeats what the handshake said a moment before.
 *
 * Straight down the peer's own conn, the way `sendObjects` answers — never `broadcast`,
 * which would state our look at the whole mesh because one peer asked.
 *
 * Registered rather than imported: `sessions.js` is in the history family and may not
 * reach environment/scenePost/gameSync statically (the `registerToneMappingOwner`
 * shape). Declared as a function statement, so the registration below is safe wherever
 * it sits in this file. @param {string} peerId
 */
export function pushWorldState(peerId) {
	/** @type {any} */
	const peer = get(peers);
	const conn = peer?.connections?.[peerId];
	if (!conn?.open) return;
	// joining with nothing of ours (an empty page, or the work was stashed or dismissed): the host's world is the world
	const yielded = joiningHosts.get(peerId);
	joiningHosts.delete(peerId);
	if (yielded !== undefined && localSceneCount() === 0) {
		if (!yielded) yieldWorld();
		return;
	}
	// NET-05: the handshake's own rows in the handshake's order, minus the two it alone sends (tempo, routing)
	pushWorldRows(conn, (row) => !row.handshakeOnly);
	// mac-play-sim-successor-3: A RUNNING WORLD IS PART OF THE WORLD. The handshake's `simulate` push is ROOM content,
	// so a peer whose own share-or-stash question (or round 33's connect decision) held us DROPPED it, and nothing else
	// re-states a run: it got our world and our moves, believed nobody steps, and on Play started a second world (the
	// 29-F race). Every release ends in an objects reply from us to that peer (our own gate's resolveGate, or our
	// answer to its refetch / deferred ask), so the peer that really steps re-states it here, to that peer only, in
	// the handshake's own shape. An ordinary reply repeats the handshake's push a moment later: the verdict adopts the
	// same stepper again (no successor note, no pose reset) and the identical toast collapses.
	if (get(simulating) && peer.peer?.id)
		sendToPeer(conn, { type: 'simulate', running: true, paused: get(simPaused), epoch: simEpoch() });
}
registerWorldStatePush(pushWorldState);
