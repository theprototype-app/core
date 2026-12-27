/**
 * 2.0 NET-14: the receive pipeline, moved out of peerHandler.svelte.js (the `handleData` closure) as ONE block,
 * unedited: the order of the checks in here is security. Per link: bytes and budget (inboundBudget), shape,
 * the returning-link proof, the protocol gate, then `dispatch` with its gates in their order, and the applier
 * for the type (wire/apply.js). This module never imports peerHandler: the PeerConnection comes in as `self`.
 */
import { gateDraftsInbound } from '../objectPermissions';
import { admitRate, chargeHealRemoval } from '$lib/peerRateGate';
import { noteEditMessage, isHealRemoval, stampsClearedAt } from '$lib/editStamps'; // reconnect keeps the newest copy
import { sessionNow } from '$lib/sessionClock';
import { sessionHost } from '$lib/connectionState';
import { admitPlayGuest } from '$lib/playGuest';
import { peerFacts } from '$lib/inviteStore';
import { notePeerActivity } from '$lib/peerFacts';
import { rolesPending, isFloorMessage, holdUntilRoles, canApply } from '$lib/cloudHooks';
import { validateWireMessage, objectParameterRefusalText } from '$lib/wireValidate';
import { isPlainMessage } from '$lib/wireShape';
import { asSendersOwn } from '$lib/rosterTrust';
import { tapAgentEdit } from '$lib/agentPresence';
import { tapPose } from '$lib/fastChannel';
import { noteWireError } from '$lib/wireErrors';
import { noteWire } from '$lib/sceneBudget';
import { peerPlayModes } from '$lib/gamePresence';
import { canApplyByRoom, ROOM_SCOPED, sameRoomOrUnknown } from '$lib/peerScenes';
import { gateLockedEdit } from '$lib/lockControl';
import { missedRefused, missedStale } from './handshake.js';
import { noteHeard, noteLinkOpened, heardBeforeHeal } from '$lib/lockHeld';
import { addressedUuids, gatedUuids, namedUuids } from '$lib/lockTrust';
import { viewerHeldWorld, VIEWER_WORLD_TEXT } from '$lib/viewerHeldWorld';
import { showToast } from '../../stores/appStore';
import { simulating, remoteSimulating } from '$lib/physics';
import { gateHolds, applyAskKnown, pushOwnChanged } from '$lib/sessions';
import { objectsGroup } from '../../stores/sceneStore';
import { get } from 'svelte/store';
import { APPLY } from './apply.js';
import { boundStamps } from './stamps.js';

/** @typedef {import('../peerHandler.svelte.js').PeerConnection} PeerConnection (a type only: no import at run time) */
/** does this page hold an object under this id? (as peerHandler's) @param {string} uuid */
const holdsObject = (uuid) => !!get(objectsGroup)?.getObjectByProperty('uuid', uuid);
/** an agent's page: the heal (its `since`) whose ask back from its host was answered; its own host only
 * @type {Map<string, number>} */
const healPushes = new Map();


/**
 * The inbound chain of one link. Returns its `receive(data, via, bytes)`: the link's `data` handler, and what the
 * fast channel on the same RTCPeerConnection calls (`conn.__tpReceive`).
 * @param {PeerConnection} self @param {any} conn
 * @returns {(data: any, via?: 'fast' | 'reliable', bytes?: number) => void}
 */
export function createReceiver(self, conn) {
	// The dispatch chain itself, called from the guarded handler below. Naming it is
	// what lets a try/catch wrap 440 lines without re-indenting any of them.
	let firstHeard = true;
	const dispatch = (/** @type {any} */ data) => {
		// every gate below compares `type` as a string: a message put back through the chain (a batch's item, a held
		// message) is read by the same rule as one that arrived alone
		if (!data || typeof data.type !== 'string') {
			noteWireError(conn.peer, 'shape', 'type');
			return;
		}
		// 80a K6: when we last heard this peer (a heal dates its lost claims no further back; lockHeld.raceFloor);
		// the first message over this link keeps when it was heard before it (the drop's start, for a heal)
		if (data?.type !== 'relink') {
			if (firstHeard) noteLinkOpened(conn.peer);
			firstHeard = false;
			noteHeard(conn.peer);
		}
		// a removal a heal's ask stands for runs now or not at all: held for later it would land after the
		// object was sent back to the asker
		const healRemoval = isHealRemoval(data);
		// A build with roles, before its plugin has spoken: nobody can say yet what this peer may
		// do. The message waits (in order) and comes back through this whole chain, gate included.
		if (data && rolesPending() && !isFloorMessage(data.type)) {
			if (healRemoval) return;
			const kept = holdUntilRoles(conn.peer, data, () => {
				if (conn.open === false) return;
				try {
					dispatch(data);
				} catch (error) {
					noteWireError(conn.peer, data.type, error);
				}
			});
			if (!kept) noteWireError(conn.peer, 'held-over:' + data.type);
			return;
		}
		// M1a (open-core): the ONE receive-side capability gate. Default allows
		// everything (byte-identical OSS behavior); a cloud plugin's provider
		// drops disallowed message types from a peer (e.g. a viewer's mutations).
		if (data && !canApply(conn.peer, data.type)) {
			// a hosting page back without the scene, and a view-only peer's copy of it dropped here: say so once
			// (cheap checks first: a view-only peer can send many refused messages)
			if (!get(sessionHost) && heldObjects() === 0 && viewerHeldWorld({ peerId: conn.peer, hosting: true, held: 0, makes: madeIn(data), now: Date.now() }))
				showToast(VIEWER_WORLD_TEXT);
			// play-viewer-plays: while WE are in Play, a play guest's refused pickup / zone message gets ONE
			// second look against our own world (playGuestGate.js). What comes back is a REBUILT message
			// (allow-listed fields only) and every gate below still runs on it; nothing = dropped, as before.
			const refused = data;
			data = admitPlayGuest(conn.peer, refused, () => {
				if (conn.open !== false) dispatch(refused);
			});
			if (!data) return;
		}
		// a peer speaks for itself: presence and chat are read as the sender's own (rosterTrust.js)
		data = asSendersOwn(data, conn.peer);
		// 71 TR7: per-peer edit and chat limits (peerRateLimit.js)
		if (data && !(healRemoval ? chargeHealRemoval(conn.peer) : admitRate(conn, data.type, data))) return;
		// A2: the ROOM gate. A message describing the content of a scene is not
		// applied when its sender is demonstrably standing in a different one.
		//
		// The SEND side (`broadcast`) already withholds these, so in a mesh of
		// current builds this is the backstop rather than the mechanism - and a
		// backstop is exactly what a destructive message deserves: a `clearscene`
		// from an older peer, or from one whose row we have not yet seen move,
		// would otherwise wipe a world its author is not looking at.
		//
		// Conservative by construction (`canApplyByRoom` -> `elsewhereThan`): an
		// absent row, or an empty scene on either side, APPLIES. That is today's
		// behaviour byte for byte.
		if (data && !canApplyByRoom(conn.peer, data.type)) return;
		// 80a D1: our drafts are ours: nothing a peer sends edits, replaces, moves or unflags one
		data = gateDraftsInbound(data);
		if (!data) return;
		// R22 round 32: THE SHARE-OR-STASH ASK IS SYMMETRIC NOW. It only ever gated
		// what we SEND, so while our own question sat on screen the other side could
		// answer Share (or arrive with a latched verdict) and pour its world into ours
		// — the merge happening before the person was asked to consent to it. A peer
		// queued behind our gate is withheld exactly as `canApplyByRoom` withholds a
		// peer standing elsewhere. Nothing is lost: answering re-requests full state
		// from every queued sender (`resolveGate`), and Stay means it never lands.
		//
		// The get* REQUESTS are not in ROOM_SCOPED, deliberately — they are the gate's
		// own queue mechanism, and dropping them would strand both sides in silence.
		if (data && ROOM_SCOPED.has(data.type) && gateHolds(conn.peer)) return;
		// 55 (41's P0 on preview-55): AN AGENT PAGE IS NEVER A SOURCE OF WORLD. It works in the host's
		// scene and takes the host's scene; it answers no full-state request, so a host walking into a
		// new or another scene cannot be handed the agent's old world (the reported silent merge: the
		// host opened an empty scene, the agent followed and answered its re-sync with 8 old objects and
		// their flows). Its live edits still broadcast as they happen; requests are just unanswered —
		// the Stay shape, which every requester already handles (a later joiner gets the host's reply).
		// ...with one exception: its own host, back from a reload and holding nothing (answersReturnedHost)
		// ...and its own host asking back by id what it changed itself while the link was away (`want`, pushOwnChanged):
		// that is answered with those objects only, never with the rest of its world
		if (data?.type === 'getobjects' && Array.isArray(data.want) && !peerFacts.answersPull(data.type)) {
			const since = heardBeforeHeal(conn.peer);
			// one ask back per heal (a repeat walks nothing and sends nothing)
			if (get(sessionHost) === conn.peer && since !== null && stampsClearedAt() <= since && healPushes.get(conn.peer) !== since && sameRoomOrUnknown(conn.peer)) {
				healPushes.clear();
				healPushes.set(conn.peer, since);
				pushOwnChanged(conn.peer, data.want, since);
			}
			return;
		}
		if (data && !peerFacts.answersPull(data.type) && !self.answersReturnedHost(conn.peer, data)) {
			// it sends nothing back, and still takes what its own host removed while the link was away
			if (data.type === 'getobjects' && data.known && get(sessionHost) === conn.peer)
				applyAskKnown(conn.peer, { known: { g: data.known.g }, remove: self.healRemover(conn, dispatch) });
			return;
		}
		// 80a K3: THE LOCK GATE. An edit of an object somebody else holds is not applied here;
		// when we hold it the sender is told and gets the object back as it is (lockControl).
		// A running world moves things, so `move` passes while a simulation runs or the sender plays.
		// The objects group is the scene's own container, never an object a message edits, makes or replaces
		// (the appliers find objects by id from it, itself included): such a message is refused and counted.
		const ownGroup = get(objectsGroup)?.uuid;
		if (data && ownGroup && addressedUuids(data).includes(ownGroup)) {
			noteWireError(conn.peer, 'refused:' + data.type, 'names the objects group');
			return;
		}
		// the answer to our ask about an object we changed or removed ourselves since we asked: ours is the newer one
		if (data?.missed === true && data.override === true && missedStale(self, conn.peer, namedUuids(data))) return;
		// A message that REPLACES objects (`override`) is an edit of every object it names (gatedUuids).
		if (data && gatedUuids(data).length && !gateLockedEdit(conn.peer, data, {
			runtime: get(simulating) || !!get(remoteSimulating) || !!(/** @type {any} */ (get(peerPlayModes)))[conn.peer],
			replay: () => {
				if (conn.open === false || healRemoval) return;
				try {
					dispatch(data);
				} catch (error) {
					noteWireError(conn.peer, data.type, error);
				}
			},
			heal: (peerId, uuid, flow) => self.healLockedEdit(peerId, uuid, flow, conn),
			conn,
			answer: (uuids) => missedRefused(self, conn.peer, uuids)
		})) return;
		// a page back from a reload restores its older copy and sends what it does not hold: an object removed
		// here since then is not taken back, and its removal is said again (staleRecreate)
		if (self.staleRecreate(conn.peer, data)) return;
		// past every gate: when each object last changed here (editStamps.js); a plain create of an object we hold is not applied
		// (nor an edit of one we do not hold); the moves of a running world are not somebody's change
		noteEditMessage(data, sessionNow(), {
			from: conn.peer,
			holds: holdsObject,
			running: get(simulating) || !!get(remoteSimulating) || !!(/** @type {any} */ (get(peerPlayModes)))[conn.peer]
		});
		// 55 A9: who did what, for the peer menu's "Show their recent changes" (LOCAL,
		// past every gate — only what was actually applied here is recorded)
		notePeerActivity(conn.peer, data);
		// 74 VH3: an applied edit from an AI agent moves its presence marker (nothing new on the wire)
		tapAgentEdit(conn.peer, data);
		// console.log(data);
		// 2.0 NET-01: one applier per registered type (APPLY, in wire/apply.js; the rows are in wire/registry.js)
		const apply = Object.prototype.hasOwnProperty.call(APPLY, data.type) ? APPLY[data.type] : null;
		if (apply) apply(self, conn, data, dispatch);
		else {
			// 27-A (audit M11): THE RAW-STRING BRANCH IS GONE. It routed a peer's
			// string straight into sceneCommand, where '/clear all' wipes the scene
			// AND re-broadcasts it — a receiver re-broadcasting is golden rule 1
			// inverted. Nothing sends raw strings (sendMessage runs slash commands
			// locally), so an unreachable branch was standing armed. What is here now
			// is the counter that says a peer sent something this build cannot apply,
			// which is how version skew becomes visible instead of silent.
			noteWireError(conn.peer, 'unknown:' + data.type);
		}
	};

	// 101: everything past the head — the shape table, the stale-pose filter, the dispatch. A
	// message held by the protocol gate (`protoGate`) re-enters HERE once its link is agreed.
	const proceed = (/** @type {any} */ data, /** @type {'fast' | 'reliable'} */ via) => {
		// 26-A (roadmap 26 section 3, audit H7): WHICH STREAM IS CHATTY. Counted per
		// type here and in `broadcast`; local only, never replicated, and the byte
		// figure is a 1-in-16 sample so the measurement cannot become the cost.
		noteWire('in', data);
		// …then the shape its own type implies, so an applier cannot throw halfway
		// through applying half a message. A type absent from the table is ALLOWED,
		// which is what keeps a newer peer's messages working.
		if (!validateWireMessage(data)) {
			noteWireError(conn.peer, 'invalid:' + data.type, objectParameterRefusalText(data)); // NET-11: which parameter, which fields
			return;
		}
		// 60 Q2: a pose older than the newest one applied from this sender is stale — an
		// unordered datagram overtaken by the next one, or a streamed move that lost the race
		// to the committed (reliable, newer) move that ended the drag
		if (!self.staleFilter.accept(conn.peer, data)) return;
		// a latest-wins stamp from past the window is read as now, so it cannot hold the record against later edits
		boundStamps(data);
		tapPose(conn.peer, data, via);
		self.appliedFrom.set(conn.peer, (self.appliedFrom.get(conn.peer) ?? 0) + 1); // 101: what reached dispatch
		try {
			dispatch(data);
		} catch (error) {
			// One bad message must not take this connection's handler down with it.
			noteWireError(conn.peer, data.type, error);
		}
	};

	// 60 Q2: ONE receive path for both channels — the reliable conn and the fast channel
	// opened on its RTCPeerConnection (`openFastChannel` reads it off the conn)
	const receive = (/** @type {any} */ data, /** @type {'fast' | 'reliable'} */ via = 'reliable', /** @type {number} */ bytes = 0) => {
		// 101 F4: the bytes count first (the fast channel's own text length; the reliable channel
		// is metered off its data channel), whatever the message turns out to be.
		if (bytes) self.inboundBudget.noteBytes(conn.peer, bytes);
		// 27-A (audit H1): SHAPE FIRST, before any gate reads `data.type`. A null, a
		// string or a number used to fall through the whole chain to
		// `data.startsWith(...)` and throw out of the handler, where peerjs swallowed
		// it and nothing counted it. canApply stays the first POLICY gate; this is
		// only "is this a message at all".
		if (!data || typeof data !== 'object') {
			noteWireError(conn.peer, 'shape', typeof data);
			return;
		}
		// plain data all the way down (wireShape.js), before anything reads a field of it
		if (!isPlainMessage(data)) {
			noteWireError(conn.peer, 'shape', 'plain');
			return;
		}
		// 101 F4: the per-person budget — every message from here on counts against its sender's
		// per-second budget; over it, the message is dropped and counted (and the person told
		// once), and the link stays up
		if (!self.inboundBudget.admit(conn.peer, data)) return;
		// every gate below compares `type` as a string, and a Set lookup and `==` disagree on anything else
		if (typeof data.type !== 'string') {
			noteWireError(conn.peer, 'shape', 'type');
			return;
		}
		// a link whose far side failed to prove itself is closing: nothing more from it counts
		if (conn.__rjRefused) return;
		// a returning link proves itself first: the exchange is read here, and while it runs
		// everything else from that peer waits (in order) for the answer, or is dropped with it
		if (self.rj.gate(conn, data, () => {
			if (conn.open === false) return;
			if (self.protoGate(conn, data, via, proceed)) proceed(data, via);
		})) return;
		// 101 F1: the protocol gate — nothing from a link on another protocol reaches anything below
		if (!self.protoGate(conn, data, via, proceed)) return;
		proceed(data, via);
	};
	return receive;
}

/** objects this page holds in the shared scene (not its local-only helpers) */
const heldObjects = () => (get(objectsGroup)?.children ?? []).filter((/** @type {any} */ o) => !o.userData?.__localOnly).length;
/** @param {any} data @returns {number} how many objects a message makes (a batch: its items) */
const madeIn = (data) =>
	data?.type === 'batch' && Array.isArray(data.items) ? data.items.reduce((/** @type {number} */ n, /** @type {any} */ i) => n + namedUuids(i).length, 0) : namedUuids(data).length;
