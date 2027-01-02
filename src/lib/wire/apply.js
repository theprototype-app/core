/**
 * 2.0 NET-14: the receive side's appliers (the `APPLY` table), moved out of peerHandler.svelte.js as one block.
 * peerHandler's `dispatch` calls the one for `data.type` after every gate has passed; nothing here checks who
 * may send what. This module never imports peerHandler: the PeerConnection comes in as `self`.
 */
import { loadSoft } from '../softbody/softProps.js';
import { busyHooks, heardBeforeHeal } from '$lib/lockHeld'; // plan 90 A2
import { sessionNow } from '$lib/sessionClock';
import { stampsClearedAt, editedAt, KNOWN_SENT } from '$lib/editStamps'; // an agent's drop-time edits
import { sendObjects, lockRestore, userData, spectator, cameraSettings, createObject, objectParameters, applyClearScene, deleteObject, dropQueuedObject, colorObject, createLoader, handleDisconnected, partOfTooBig } from '../commandsHandler.svelte';
import { createGroup, changeName, moveGeometry, moveCamera } from '$lib/geometries.svelte';
import { applySeed } from '$lib/sessionSeedSync.js';
import { markLatticesDirty } from '$lib/lattice/latticeMark.js'; // 111 deform
import { noteNodesAskFrom, applyNodesSnapshot, healLibraryFrom, noteNodesSnapshot, applyNodeSync, createFlowNode, moveFlowNode, updateFlowNodeData, deleteFlowNodes, createFlowEdge, deleteFlowEdges, applyFlowCursor, noteLibraryDigest } from '$lib/nodesHandler';
import { preloadSandboxFor, noteArrivedMessage, noteArrivedPanels } from '$lib/sandbox/preload.js';
import { applyGraphCreate, applyGraphDelete } from '$lib/flowGraphs';
import { applyNodeTrigger, noteContactHit } from '$lib/flowRuntime';
import { applyBurst } from '$lib/particleRuntime';
import { applyRemoteDuplicate } from '$lib/objectActions';
import { applyVerts } from '$lib/meshEdit';
import { meshNewerNotice, receivePeerMeshGeo } from '$lib/meshGeoApply';
import { partsFromWire } from '$lib/meshPartsBase.js'; // 110-named-parts
import { applySplineEdit } from '$lib/splineTool';
import { applyRateNotice } from '$lib/peerRateGate';
import { playGuestPose, playGuestLeave } from '$lib/playGuest';
import { log } from '$lib/diagnostics';
import { isRefusal } from '$lib/connectionState';
import { applyJoinRefusal } from '$lib/peerApproval';
import { peerHas } from '$lib/wireProto';
import { applyAgentLog, applyAgentUndo, applyAgentView } from '$lib/agentLog';
import { agentMutedPeer, forwardAgentChat, relayRefused, relayedSender, applyAgentChatMessage } from '$lib/agentChat';
import { receiveConnectorMute } from '$lib/connectorMute.js';
import { receivedChatAuthor } from '$lib/chatTokens'; // fable-read-193: a marked Chat line is tied to its connection
import { ownRowLook } from '$lib/rosterKindCore.js';
import { isAgentPeer, isAgentSession, rosterRowsIn, rosterRowsOut } from '$lib/inviteStore';
import { isHeldOut, applyKick } from '$lib/peerModeration';
import { notePeerFacts } from '$lib/peerFacts';
import { roomIsFull, sessionHost, clearApprovalStarted } from '$lib/connectionState';
import { dispatchCloudMessage, canApply } from '$lib/cloudHooks';
import { validateWireMessage, objectParameterRefusalText } from '$lib/wireValidate';
import { isBatchItem } from '$lib/wireBatch';
import { boundStamps } from './stamps.js';
import { acceptedMeshIds, acceptedChatLines, acceptedRosterRows, acceptsGoneReport } from '$lib/rosterTrust';
import { shareableRosterRows, noteRosterRows } from '$lib/rosterOrigin';
import { lazyOnce } from '$lib/lazyOnce.js'; // 1.92: the confirm relay, kept once loaded (a leaf)
import { routePerfLive } from '$lib/perf/liveWire.js';
import { noteWireError } from '$lib/wireErrors';
import { applyAnnotation, applyAnnotationsSnapshot, sendAnnotations } from '$lib/annotationsHandler';
import { applyPing } from '$lib/ping';
import { applyAssetFile, applyAssetMissing, applyAssetStart, applyAssetChunk, applyAssetThumb } from '$lib/assetShare';
import { sendCameraPreviewState, applyRemoteCameraPreview } from '$lib/cameraPreview';
import { dropPeerPlayMode, sendPlayModeState, applyRemotePlayMode } from '$lib/gamePresence';
import { sendLookState, applyRemoteLookState } from '$lib/lookPresence';
import { applyRemoteFilmPose } from '$lib/film/filmPresence';
import { sameRoomOrUnknown, privacySplit, roomLabelOf, sceneOfPeer, peerScenes, myRoomLabel, myScene, dropPeerScene, sendMySceneState, applyRemotePeerScene } from '$lib/peerScenes';
import { applyRemoteManifest, sendProjectManifest } from '$lib/projectManifest';
import { dropPeerVars, sendPeerVarsState, applyRemotePeerVars } from '$lib/peerVars';
import { ensureGameModules } from '../gameModules';
import { applyModuleMessage, checkModuleVersions, checkPeerAppVersion, sendModuleStates, applyModuleStates } from '$lib/moduleSDK';
import { applyLockRequest, applyUnlock, applyLockDenied, applyRemoteLock, applyLockReject, yieldLostLocks } from '$lib/lockControl';
import { applyLockMode } from '$lib/lockMode';
import { applySceneFilesScope } from '$lib/sceneFilesScope';
import { applyDrawLive, applyDrawEnd } from '$lib/drawMode';
import { physicsExternalMove, noteRunPose, applyThrow, applyHit, applySimulate, applySimVote, applySimHandoff } from '$lib/physics';
import { noteRemoteMove } from '$lib/moveSmoothing';
import { noteRemoteHold } from '$lib/remoteHolds'; // SR2: the grab indicator
import { noteRemoteHit, endKnockPrediction } from '$lib/knock';
import { applyJointCreate, applyJointDelete, applyJointsSnapshot, sendJoints } from '$lib/joints';
import { applyAnimData, applyAnimPlay, applyAnimationsSnapshot, sendAnimations } from '$lib/animationPreview';
import { applyHandModel, dropPeerHandModel } from '$lib/handModels';
import { applyRemoteEnvironment, applyRemoteEnvPresets, dropPeerEnvPresets } from '$lib/environment';
import { applyRemoteMaterialPresets, answerMaterialPresetRequest, applyMaterialPresetPart, dropPeerMaterialPresets } from '$lib/materialPresets';
import { applyRemoteMusic } from '$lib/sceneMusic';
import { applyRemoteSoundEdits } from '$lib/soundEdits';
import { applyRemoteScenePanels } from '$lib/scenePanels.js'; // 67 S2
import { applyRemoteScenePhysics, scenePhysicsState_ } from '$lib/scenePhysics';
import { openJoinedView } from '$lib/startView';
import { applyRoomAnchorRemote, sendRoomAnchor } from '$lib/colocation';
import { dropPeerColocation, sendColocationState, applyRemoteColocation } from '$lib/colocationPresence';
import { applyRemoteScenePost, sendScenePost } from '$lib/scenePost';
import { noteRemoteSceneEdit } from '$lib/sceneEditBy.js';
import { applyRemoteSceneBake, sendSceneBake } from '$lib/sceneBake';
import { dropPeerLiveCaption, sendLiveState, applyLiveCaption } from '$lib/liveCaptions';
import { applyRemoteTransport } from '$lib/musicClock';
import { answerClockPing, applyClockPong } from '$lib/clockSync';
import { applyRemoteDeviceNote } from '$lib/audioDevices';
import { applyRemotePatch } from '$lib/audioPatch';
import { applyRemoteShaderGraph, applyRemoteShaderGraphDelete, applyRemoteShaderGraphs, sendShaderGraphs } from '$lib/shaderSync';
import {
	applyRemoteHud,
	applyRemoteHudDelete,
	applyRemoteHuds,
	sendHuds,
	applyRemoteHudValue,
	applyRemoteHudValues,
	sendHudValues
} from '$lib/hudSync';
import { applyRemoteGameState } from '$lib/gameSync';
import { applyGameVarOp } from '$lib/gameState';
import { applyRemoteUnderlay, applyRemoteUnderlayDelete, sendUnderlays } from '$lib/underlays';
import { applyRemoteSequence, applyRemoteSequenceDelete, applyRemoteSequences, sendSequences } from '$lib/sequenceBoot'; // boot-diet-195: in order behind one load
import { applyRemoteYText, applyRemoteYAwareness, answerYText } from '$lib/sharedText';
import { applyRemoteTpchat, applyRemoteTpchatDelete, applyRemoteTpchats, applyRemoteChatRefs, sendTpchats } from '$lib/chat/tpchatStore.js';
import { receiveKitMessage } from '$lib/kit/runtime.js';
import { receiveBehaviourMessage } from '$lib/behaviours/load.js';
import { applyRemoteTriggers, sendTriggers } from '$lib/triggerSync';
import { applySessionProposal, applySessionAnswer, deferUntilShareChoice, localSceneCount, noteSceneClearedBy, sendMissed, noteGuestToldByHost } from '$lib/sessions';
import { applyRemoteGeometry } from '$lib/geometryEdit';
import { applyObjectFile, dropAnimatedImport, forgetArriving, hangOnModel } from '$lib/animatedImports';
import { applyRemoteBehavior } from '$lib/packBehavior';
import { sendArchBehaviorStates } from '$lib/arch/archParts.js';
import { objectsGroup, pokeScene, peerHands } from '../../stores/sceneStore';
import { addMessage, chatHistory, mergeChatHistory, userdata, waitingForApproval, pendingApprovals, noteCommunityArrival } from '../../stores/appStore';
import { get } from 'svelte/store';
import { STATE_PULLS } from './registry.js';
import { sendToPeer } from './send.js';
import { askMissed } from './handshake.js';

/** 85 rule 7 / 110: the confirm relay (agentconfirmreq / agentconfirmans), loaded at its first message and kept */
const confirmRelay = lazyOnce(() => import('$lib/agent/confirmGate.js'));
// uv-peer-latency: a remote's uvpaint stroke, likewise (a re-import per segment cost 1.2-2.0 s on a busy peer: lazyOnce.js)
const uvEditorLazy = lazyOnce(() => import('$lib/uvEditor'));
// meshpaint-lazyonce: every other message kind that loads a module per message, likewise (kept once loaded, same task per message)
const meshPaintLazy = lazyOnce(() => import('$lib/meshPaint'));
const decalStampLazy = lazyOnce(() => import('$lib/decalStamp.js'));
const agentInboxLazy = lazyOnce(() => import('$lib/agent/agentInbox.js'));
const photoModeLazy = lazyOnce(() => import('$lib/photo/photoMode.js'));
const scenePrivacyLazy = lazyOnce(() => import('$lib/scenePrivacy'));
const hostRelayLazy = lazyOnce(() => import('$lib/agent/hostRelay.js'));
const levelsLazy = lazyOnce(() => import('$lib/levels'));
// through sessionVolumesNow: the leave / close paths unmount via sessionVolumesMod, so a module first loaded by a
// message must land there too (else leaving a session keeps the guest's volume mounted)
const sessionVolumesLazy = lazyOnce(() => sessionVolumesNow());
export const agentPanelsLazy = lazyOnce(() => import('$lib/agentPanels.js'));

/** the roster rows, as peerHandler mirrors them @type {any} */
let users;
userdata.subscribe(value => { users = value });

/** 78-int PL13: who a scene-singleton edit came from @param {any} data @param {string} peerId */
function noteSceneEditFrom(data, peerId) {
	const row = (users ?? []).find((/** @type {any} */ r) => Array.isArray(r) && r[0] === peerId);
	noteRemoteSceneEdit(data, { peerName: (row && row[1]) || peerId, peerIsAgent: isAgentPeer(peerId) });
}

/** 56 C13: the session-volume module, loaded the first time a host greets a guest or a `vol*`
 * message arrives — never part of the boot graph. @type {Promise<any> | null} */
export let sessionVolumesMod = null;
export function sessionVolumesNow() {
	return (sessionVolumesMod ??= import('$lib/sessionVolumes.js'));
}

/** 85b S5: an agent peer made this object — in a headset it fades in (agentComfort checks the headset) @param {string} uuid */
function agentMadeObject(uuid) {
	import('$lib/vr/agentComfort.js').then((m) => m.agentObjectArrived(uuid)).catch(() => {});
}

/** @typedef {import('../peerHandler.svelte.js').PeerConnection} PeerConnection (a type only: no import at run time) */

/** how long a host waits for its agent's newer copies it asked back before it sends its own of the rest */
const AGENT_WANT_WAIT_MS = 8000;

/**
 * Of the objects asked back from an agent's page, those that did not come back (nothing heard of them since the ask)
 * get our copy, replacing the agent's: the two pages then hold the same.
 * @param {any} conn @param {string[]} asked @param {number} askedAt session time of the ask
 */
function sendOursIfNotBack(conn, asked, askedAt) {
	if (conn.open === false) return;
	const roots = (get(objectsGroup)?.children ?? []).map((/** @type {any} */ o) => String(o.uuid));
	const held = new Set(roots);
	const missing = new Set(asked.filter((uuid) => held.has(uuid) && !((editedAt(uuid) ?? -Infinity) >= askedAt)));
	if (missing.size) sendObjects(conn.peer, undefined, { override: true, skipUuids: new Set(roots.filter((/** @type {string} */ uuid) => !missing.has(uuid))) });
}

/**
 * An agent's page's heal ask is heard only with positive proof that it is about the scene on screen here: the link to
 * it came back a moment ago, no other scene was put on screen here since this page last heard it before the drop, and
 * both stand in the same room.
 * @param {string} peerId
 */
function agentHealProof(peerId) {
	const heard = heardBeforeHeal(peerId);
	return heard !== null && stampsClearedAt() <= heard && sameRoomOrUnknown(peerId);
}

/**
 * 2.0 NET-01: THE APPLIERS, one per registered type (the rows and their gates are in wire/registry.js; the
 * shape tests in wireValidate.js). `dispatch` in `handleData` calls the one for `data.type` after every gate has
 * passed. `self` is the PeerConnection, `conn` the link the message came on, `dispatch` puts a message back
 * through the whole chain (a batch's items). In registry order; tests/unit/wireRegistry.test.js fails when a row
 * has no applier here or an applier has no row.
 * @type {Record<string, (self: PeerConnection, conn: any, data: any, dispatch: (data: any) => void) => void>}
 */
export const APPLY = {
	cloud(self, conn, data, dispatch) {
		// open-core (M1): the cloud plugin's own replicated channel
		dispatchCloudMessage(conn.peer, data.payload);
	},
	batch(self, conn, data, dispatch) {
		// 37 R1: ONE multi-object edit (wireBatch.js). Every item goes back through
		// the WHOLE chain — the shape table, canApply, the room and share-or-stash
		// gates — exactly as if it had arrived alone, so an envelope can never carry
		// what its items could not. Envelopes do not nest.
		for (const item of data.items) {
			if (!isBatchItem(item)) {
				noteWireError(conn.peer, 'shape', 'batch-item');
				continue;
			}
			if (!validateWireMessage(item)) {
				noteWireError(conn.peer, 'invalid:' + item.type, objectParameterRefusalText(item)); // NET-11: which parameter, which fields
				continue;
			}
			if (!self.staleFilter.accept(conn.peer, item)) continue; // 60 Q2, as for a bare message
			boundStamps(item); // a latest-wins stamp from past the window is read as now, as for a bare message
			try {
				dispatch(item);
			} catch (error) {
				noteWireError(conn.peer, item.type, error);
			}
		}
	},
	getstate(self, conn, data, dispatch) {
		// the `getstate` FEATURE: ONE ask for the kinds of state in STATE_PULLS. Like a batch, each kind goes back
		// through the WHOLE chain as the request it stands for (roles, room, privacy, share-or-stash, the agent
		// rule), so this ask can never be answered with what the separate requests would not have got.
		// In order and in one task: the replies leave in the order the separate requests were answered.
		for (const type of STATE_PULLS) {
			const item = type === 'getnodes' ? { type, ask: data.ask } : { type };
			try {
				dispatch(item);
			} catch (error) {
				noteWireError(conn.peer, type, error);
			}
		}
	},
	hosts(self, conn, data, dispatch) {
		console.log('Connecting to received hosts');
		// our host joined that peer: it speaks for the session we are now part of
		if (data.joined === true && self.rosterTrustFor(conn.peer).speaksForSession) data.hosts.forEach((/** @type {any} */ id) => { if (typeof id === 'string' && id !== self.peer.id) (self.approvedBy.add(id), self.joinedVia.set(id, conn.peer)); });
		acceptedMeshIds(data.hosts, self.rosterTrustFor(conn.peer)).forEach( id =>
		{
			if (id === self.peer.id) return;
			// 27-E (audit L7): a joiner must not fill the mesh past the cap the
			// approving side is enforcing, or the room grows by the back door.
			// Counted off the OPEN connections, never `userdata` — that roster is
			// the whitelist, written at dial time, so it counts people who were
			// invited and never arrived.
			if (roomIsFull(self)) return;
			// 55 A9: never fill the mesh back in with a peer just removed / blocked
			// (a `hosts` list from a peer that had not heard the kick yet);
			// F-5: nor with someone this host removed from an automatic admission
			if (isHeldOut(id) || self.removedPeers.has(id)) return;
			// mesh fill: connect, but DON'T request full state — the scene
			// is one shared state and we already pull it from the peer we
			// joined. Requesting it from everyone made a joiner download
			// N-1 copies of the same scene (measured 3x at N=4), and the
			// mirror-image requests hit every existing peer too (B5).
			self.connectToPeer(id, false);
		}
		);
	},
	ratelimited(self, conn, data, dispatch) {
		applyRateNotice(data); // 71 TR7: a receiver dropped some of ours
	},
	chat(self, conn, data, dispatch) {
		// a chat line (the sender's own store calls it 'sent', this side 'received')
		// 113-consent row 5: `agent` marks a line an agent posted (it only LOWERS trust, so it is believed); a muted
		// agent peer's line is not shown; an agent page hands lines that @mention it to its inbox (wait_for_message)
		// fable-read-193: the mark is cleaned, and a marked line is from the peer whose connection carried it
		const { sender, agent } = receivedChatAuthor(conn.peer, data);
		if (!(agent && agentMutedPeer(conn.peer))) {
			addMessage({message: data.message, type: 'received', sender, id: data.id, at: data.at, ...(agent ? { agent } : {})});
			if (isAgentSession()) agentInboxLazy((m) => m.receiveChatLine(conn.peer, data));
		}
	},
	getchat(self, conn, data, dispatch) {
		// 37 R15: a joiner's chat history. MESH-WIDE like chat itself (never room-gated)
		// and answered over the stable channel; empty history = no reply at all.
		const history = chatHistory();
		const back = self.connections[conn.peer] ?? conn;
		if (history.length && back?.open) sendToPeer(back, {type: 'chathistory', messages: history});
	},
	chathistory(self, conn, data, dispatch) {
		// it carries other peers' lines: all of them from the peer that speaks for the session,
		// only its own from anybody else
		mergeChatHistory(acceptedChatLines(data.messages, self.rosterTrustFor(conn.peer)));
	},
	info(self, conn, data, dispatch) {
		addMessage({message: data.message, type: data.type, sender: data.sender});
	},
	group(self, conn, data, dispatch) {
		if (partOfTooBig(data.uuid, data.groupparent)) return; // an AI's page does not load this scene
		// `override` (R22 round 32) rides an ARRIVAL HEAL only — see sendObject
		// protocol 2 (NET-10): a group arrives as its record (name, parent, pose), never as a command
		createGroup(undefined, data.uuid, data.group, data.name, data.groupparent, data.pos, data.rot, data.scale, data.override);
		if (data.group && data.uuid) hangOnModel(data.uuid); // an older version puts an object inside a model
		// 23-C1 fix: the late-joiner group message may carry userData (a device's
		// document rides there); merge it onto the group just made
		// fix-late-joiners: a HIDDEN group (a prefab original parked out of sight) arrives hidden — additive,
		// absent for every visible group, so an older sender's message is read as before
		if (data.visible === false && data.uuid) {
			const made = get(objectsGroup)?.getObjectByProperty('uuid', data.uuid);
			if (made) made.visible = false;
		}
		if (data.userData && typeof data.userData === 'object' && data.uuid) {
			const made = get(objectsGroup)?.getObjectByProperty('uuid', data.uuid);
			if (made) {
				const { __localOnly, ...rows } = data.userData; // whether it is a draft is ours to say
				made.userData = { ...made.userData, ...rows };
				if (rows.lattice) markLatticesDirty(); // 111 deform: a group's lattice bends its members as they land
				pokeScene();
			}
		}
	},
	name(self, conn, data, dispatch) {
		changeName(data.uuid, data.name);
	},
	move(self, conn, data, dispatch) {
		// the pose BEFORE the write, so a remote physics stream can be eased
		// across rather than stepped through (moveSmoothing; ~10 Hz on the wire
		// looked like 10 fps on the watching peer)
		// 24-A A1: authority has spoken for this body, so a knock prediction of
		// ours ends HERE — before the pose below is captured, so the ease starts
		// from where the prediction left the object, not from where the hit found it
		endKnockPrediction(data.uuid);
		const movedObject = get(objectsGroup)?.getObjectByProperty('uuid', data.uuid);
		const movedFrom = movedObject
			? { pos: movedObject.position.clone(), quat: movedObject.quaternion.clone() }
			: null;
		moveGeometry(data.uuid, data.pos, data.rot, data.scale);
		if (movedFrom) noteRemoteMove(data.uuid, movedObject, movedFrom);
		// SR2: a carrier marks its stream `held` (the speaker is the connection, never the payload)
		noteRemoteHold(data.uuid, conn.peer, data.held === true, performance.now());
		// P-A: mid-sim, a peer's move stream on a dynamic body becomes a
		// kinematic hold (drops back to dynamic after 250ms of silence).
		// B5: the sending peer is the CLAIM, so two carry streams cannot
		// fight over one crate.
		physicsExternalMove(data.uuid, conn.peer);
		noteRunPose(data.uuid, data.pos, data.rot, conn.peer); // mac-play-sim-successor: a take-over's velocities
	},
	throw(self, conn, data, dispatch) {
		// B5: a peer's EXACT release. Initiator-only, never re-broadcast —
		// the flight itself replicates through the existing move stream.
		applyThrow(data);
		noteRemoteHold(data.uuid, conn.peer, false, performance.now()); // SR2: let go, the indicator goes
	},
	hit(self, conn, data, dispatch) {
		// 24-A A1: a peer's hand (or head) KNOCKED a body — the throw's sibling.
		// The initiator puts the velocity into the body (clamped again, never
		// re-broadcast: the flight rides the move stream); EVERY peer logs it,
		// stamped with the connection's peer, never the payload's. CONTENT, so it
		// is gateable by canApply like `throw` and ROOM_SCOPED like `move`.
		applyHit(data);
		noteRemoteHit(data, conn.peer);
	},
	simulate(self, conn, data, dispatch) {
		applySimulate(data);
	},
	simvote(self, conn, data, dispatch) {
		applySimVote(data, conn.peer); // 78 F25: the connection's peer, never the payload's
	},
	simhandoff(self, conn, data, dispatch) {
		applySimHandoff(data, conn.peer);
	},
	jointcreate(self, conn, data, dispatch) {
		applyJointCreate(data);
	},
	jointdelete(self, conn, data, dispatch) {
		applyJointDelete(data);
	},
	joints(self, conn, data, dispatch) {
		applyJointsSnapshot(data.joints);
	},
	getjoints(self, conn, data, dispatch) {
		// A2: a full-state REPLY is scene CONTENT, so it goes only to somebody in
		// our room. The REQUEST above stays ungated (asking is never the harm) -
		// the same line `canApply`'s ALWAYS_ALLOWED floor draws.
		if (sameRoomOrUnknown(conn.peer)) sendJoints(data.sender);
	},
	animdata(self, conn, data, dispatch) {
		// 17-E: authored keyframes, latest-wins per object
		applyAnimData(data);
	},
	animplay(self, conn, data, dispatch) {
		// transport only — the pose comes from evaluating the keys on the
		// synced clock, never off the wire
		applyAnimPlay(data);
	},
	animations(self, conn, data, dispatch) {
		applyAnimationsSnapshot(data);
	},
	getanim(self, conn, data, dispatch) {
		if (sameRoomOrUnknown(conn.peer)) sendAnimations(data.sender);
		// 37 R3: procedural doors have no objectfile to carry their open/shut state
		if (sameRoomOrUnknown(conn.peer)) sendArchBehaviorStates(conn);
	},
	handmodel(self, conn, data, dispatch) {
		applyHandModel(data);
	},
	environment(self, conn, data, dispatch) {
		applyRemoteEnvironment(data);
		noteSceneEditFrom(data, conn.peer);
	},
	music(self, conn, data, dispatch) {
		applyRemoteMusic(data);
		noteSceneEditFrom(data, conn.peer);
	},
	soundedits(self, conn, data, dispatch) {
		applyRemoteSoundEdits(data); // 102b-sound: a scene's trims and fades
	},
	scenepanels(self, conn, data, dispatch) {
		const row = (users ?? []).find((/** @type {any} */ r) => Array.isArray(r) && r[0] === conn.peer);
		noteArrivedPanels(data);
		applyRemoteScenePanels(data, (row && row[1]) || ''); // 67 S2: the scene's tool panels (editors only: the registry's floor)
		noteSceneEditFrom(data, conn.peer);
	},
	scenephysics(self, conn, data, dispatch) {
		applyRemoteScenePhysics(data);
		openJoinedView(get(scenePhysicsState_).startView, conn.peer); // a guest's page opens on the scene's view (what this page holds now: checked, newest)
		noteSceneEditFrom(data, conn.peer);
	},
	roomanchor(self, conn, data, dispatch) {
		// CO1: the room anchor, latest-wins on `at`. Applying it never re-poses
		// the rig here — a peer that is not colocated has no alignment to
		// compose it with, and one that is re-composes on its own next apply.
		applyRoomAnchorRemote(data);
	},
	getroomanchor(self, conn, data, dispatch) {
		sendRoomAnchor(data.sender);
	},
	manifest(self, conn, data, dispatch) {
		// 21-G2: the project manifest, latest-wins on changedAt
		applyRemoteManifest(data);
	},
	getproject(self, conn, data, dispatch) {
		sendProjectManifest(data.sender);
	},
	scenepost(self, conn, data, dispatch) {
		// L1/L2: the authored post stack, latest-wins on changedAt. An effect
		// KIND we don't know is kept and skipped at render time, never dropped.
		applyRemoteScenePost(data);
		noteSceneEditFrom(data, conn.peer);
	},
	getscenepost(self, conn, data, dispatch) {
		if (sameRoomOrUnknown(conn.peer)) sendScenePost(data.sender);
	},
	scenebake(self, conn, data, dispatch) {
		// 98 P1: the baked-light record (two content hashes + where each object sits
		// in the atlas), latest-wins on changedAt; the pixels pull through getasset
		applyRemoteSceneBake(data);
	},
	getscenebake(self, conn, data, dispatch) {
		if (sameRoomOrUnknown(conn.peer)) sendSceneBake(data.sender);
	},
	transport(self, conn, data, dispatch) {
		// 23-A2: the musical transport, latest-wins on changedAt (the scenephysics
		// shape). Every peer then derives the beat LOCALLY from the shared startedAt.
		applyRemoteTransport(data);
	},
	kick(self, conn, data, dispatch) {
		// 55 A9: remove (and block / allow back) a peer. The SENDER is checked
		// receive-side (session host, or an admin under roles); every entitled
		// receiver closes its own connection to that peer — see peerModeration.
		const verdict = applyKick(data, conn.peer, self);
		if (verdict === 'ignore') log('warn', 'net', 'kick ignored', { from: conn.peer, peer: data?.peer });
	},
	joinresult(self, conn, data, dispatch) {
		// 25-F: the answer to our join request as a MESSAGE. A refusal normally
		// arrives as dial metadata and never reaches here; this path is the same
		// answer from a sender that has an open conn to say it on. 'approved' needs
		// nothing — the conn it arrived on already approved us (handleConnection).
		if (isRefusal(data.result)) applyJoinRefusal(conn.peer, data.result);
	},
	clockping(self, conn, data, dispatch) {
		// 23-A2: the peer clock-offset round trip. Answered over the stable OUTGOING
		// conn to the sender (golden rule 9), this conn only as the fallback. 25-E:
		// the pong now also says which clock WE keep, so a joiner of a joiner
		// inherits the session's time (clockSync.js).
		answerClockPing(data, conn);
	},
	clockpong(self, conn, data, dispatch) {
		applyClockPong(data);
	},
	patch(self, conn, data, dispatch) {
		// 23-A4: the routing document, latest-wins on changedAt. Orphan cables ride
		// along and simply do not route until their object exists here.
		applyRemotePatch(data);
	},
	devicenote(self, conn, data, dispatch) {
		// 23-A3: a note on a device object, stamped on the sender's wall clock and
		// synthesized HERE (the deterministic-events model, golden rule 8)
		applyRemoteDeviceNote(data);
	},
	shadergraph(self, conn, data, dispatch) {
		applyRemoteShaderGraph(data);
	},
	shadergraphdelete(self, conn, data, dispatch) {
		applyRemoteShaderGraphDelete(data);
	},
	shadergraphs(self, conn, data, dispatch) {
		applyRemoteShaderGraphs(data);
	},
	getshadergraphs(self, conn, data, dispatch) {
		if (sameRoomOrUnknown(conn.peer)) sendShaderGraphs(data.sender);
	},
	hud(self, conn, data, dispatch) {
		noteArrivedMessage(data);
		// A2: the authored HUD document, latest-wins on changedAt. An element KIND
		// we don't know is kept and skipped at render, never dropped. The RUNTIME
		// half is derived from the replicated flow graph and never sent.
		applyRemoteHud(data);
	},
	huddelete(self, conn, data, dispatch) {
		applyRemoteHudDelete(data);
	},
	huds(self, conn, data, dispatch) {
		preloadSandboxFor(data);
		applyRemoteHuds(data);
	},
	gethuds(self, conn, data, dispatch) {
		if (sameRoomOrUnknown(conn.peer)) sendHuds(data.sender);
	},
	seq(self, conn, data, dispatch) {
		// 48 S2: one authored sequence, latest-wins on changedAt. Playback sends
		// nothing: every peer plays from the replicated trigger stamp itself.
		applyRemoteSequence(data);
	},
	seqdelete(self, conn, data, dispatch) {
		applyRemoteSequenceDelete(data);
	},
	seqs(self, conn, data, dispatch) {
		applyRemoteSequences(data);
	},
	getseqs(self, conn, data, dispatch) {
		if (sameRoomOrUnknown(conn.peer)) sendSequences(data.sender);
	},
	ytext(self, conn, data, dispatch) {
		// 50 Y1: a shared code/text buffer's update (or a `none` answer) — applied only to a
		// document this peer holds open; the Y.Doc is session state, never saved
		applyRemoteYText(data, conn.peer);
	},
	ytextaw(self, conn, data, dispatch) {
		applyRemoteYAwareness(data);
	},
	getytext(self, conn, data, dispatch) {
		// answered across rooms too, with `none`, so the asker stops waiting at once
		answerYText(data, conn.peer, sameRoomOrUnknown(conn.peer));
	},
	photoreq(self, conn, data, dispatch) {
		// 98 P2: Photo mode's hand-off (a Quest / phone asks a PC to path-trace its view); lazy
		photoModeLazy((m) => m.onPhotoMessage(data, conn.peer));
	},
	photores(self, conn, data, dispatch) {
		APPLY.photoreq(self, conn, data, dispatch);
	},
	photostop(self, conn, data, dispatch) {
		APPLY.photoreq(self, conn, data, dispatch);
	},
	tpchat(self, conn, data, dispatch) {
		// 56 C10: one chat, whole-doc latest-wins on changedAt (one writer per session)
		applyRemoteTpchat(data);
	},
	tpchatdel(self, conn, data, dispatch) {
		applyRemoteTpchatDelete(data);
	},
	tpchats(self, conn, data, dispatch) {
		applyRemoteTpchats(data);
	},
	gettpchats(self, conn, data, dispatch) {
		if (sameRoomOrUnknown(conn.peer)) sendTpchats(data.sender);
	},
	tprefs(self, conn, data, dispatch) {
		applyRemoteChatRefs(data.refs); // 56 C8: the scene's kept chat pictures
	},
	hudvalue(self, conn, data, dispatch) {
		// 21-D4: a SHARED input's value - the one runtime HUD message, because what a
		// player dragged is the only HUD state a peer cannot derive for itself.
		// Latest-wins per element on a monotonic stamp.
		applyRemoteHudValue(data);
	},
	hudvalues(self, conn, data, dispatch) {
		applyRemoteHudValues(data);
	},
	gethudvalues(self, conn, data, dispatch) {
		if (sameRoomOrUnknown(conn.peer)) sendHudValues(data.sender);
	},
	game(self, conn, data, dispatch) {
		// 21-D6: the game state, a latest-wins singleton like scenephysics/music.
		// Every peer then reacts LOCALLY (screens, the start camera) - the camera
		// itself is never on the wire.
		applyRemoteGameState(data);
	},
	gamevarop(self, conn, data, dispatch) {
		// fix-agenttest 10: a shared Set Variable's event, sent to us as the authority;
		// applied once per rid, and the write replicates as `game`
		applyGameVarOp(data);
	},
	underlay(self, conn, data, dispatch) {
		// 60 Q5: a peer's shared reference image (owner = this conn, never a field)
		applyRemoteUnderlay(data, conn.peer);
	},
	underlaydelete(self, conn, data, dispatch) {
		applyRemoteUnderlayDelete(data, conn.peer);
	},
	getunderlays(self, conn, data, dispatch) {
		if (sameRoomOrUnknown(conn.peer)) sendUnderlays(conn.peer);
	},
	kit(self, conn, data, dispatch) {
		// 34 R2: the kit document (authority-written, latest-wins) and a request
		// to the authority; the shapes were checked by wireValidate
		receiveKitMessage(data, conn.peer);
	},
	kitreq(self, conn, data, dispatch) {
		APPLY.kit(self, conn, data, dispatch);
	},
	bhv(self, conn, data, dispatch) {
		// 34 R3 (D1): a behaviour's document (authority-written, latest-wins; behaviours/app.js)
		receiveBehaviourMessage(data)
	},
	kitentity(self, conn, data, dispatch) {
		// 34 R2 (kit-entities): the kit's entities (authority-written; the applier
		// refuses any other sender) and a joiner's ask for the whole set
		receiveKitMessage(data, conn.peer);
	},
	getkitentities(self, conn, data, dispatch) {
		APPLY.kitentity(self, conn, data, dispatch);
	},
	envpresets(self, conn, data, dispatch) {
		applyRemoteEnvPresets(data);
	},
	matpresets(self, conn, data, dispatch) {
		applyRemoteMaterialPresets(data); // 37 R5: a person's material library
	},
	getmatpreset(self, conn, data, dispatch) {
		answerMaterialPresetRequest(data, conn.peer); // 48 F2: a peer pulls one of my big presets
	},
	matpresetpart(self, conn, data, dispatch) {
		applyMaterialPresetPart(data); // 48 F2: one part of a big preset
	},
	geometry(self, conn, data, dispatch) {
		applyRemoteGeometry(data);
	},
	sessionproposal(self, conn, data, dispatch) {
		applySessionProposal(data, conn.peer); // 141.186: the link, never the payload's own `from`
	},
	sessionanswer(self, conn, data, dispatch) {
		applySessionAnswer(data, conn.peer);
	},
	drawlive(self, conn, data, dispatch) {
		applyDrawLive(data);
	},
	drawend(self, conn, data, dispatch) {
		applyDrawEnd(data);
	},
	lockrequest(self, conn, data, dispatch) {
		// lock messages act for the CONNECTION (`conn.peer`); the payload's peerId /
		// from stay on the wire for older peers and are not read (lockTrust.js)
		applyLockRequest(data, conn.peer);
	},
	unlock(self, conn, data, dispatch) {
		applyUnlock(data, conn.peer);
	},
	lockdenied(self, conn, data, dispatch) {
		applyLockDenied(data, conn.peer);
	},
	lock(self, conn, data, dispatch) {
		// 80a K3: stamped rows; a claim of ours this peer took first is let go
		applyRemoteLock(data, conn.peer);
	},
	meshnewer(self, conn, data, dispatch) {
		// Q10 part 2: a peer dropped a mesh commit of ours as stale and says what it holds
		meshNewerNotice(conn.peer, data);
	},
	lockreject(self, conn, data, dispatch) {
		// 80a K3: the holder refused an edit of ours (only the holder may say so)
		applyLockReject(data, conn.peer);
	},
	lockmode(self, conn, data, dispatch) {
		// 80a K15: the room's lock mode, from the host (or an admin) only
		applyLockMode(data, conn.peer);
	},
	scenefiles(self, conn, data, dispatch) {
		// the room's "Files added to a scene:", from the host (or an admin) only
		applySceneFilesScope(data, conn.peer);
	},
	locked(self, conn, data, dispatch) {
		// the host forwards the room's table; anyone else speaks for its own rows,
		// and only if it may take locks at all (`locked` is on the canApply floor)
		lockRestore(data.lockeditems, conn.peer, get(sessionHost) === conn.peer, canApply(conn.peer, 'lock'));
		yieldLostLocks(conn.peer);
	},
	userdata(self, conn, data, dispatch) {
		// F-5: the roster applier UNIONS, so a third peer still linked to someone this host
		// removed would put them straight back in Users — a removed peer stays out of ours
		const rosterTrust = self.rosterTrustFor(conn.peer);
		const rows = rosterRowsIn(acceptedRosterRows(data.userdata, rosterTrust), {
			from: conn.peer,
			self: self.peer.id,
			speaks: rosterTrust.speaksForSession,
			approved: get(sessionHost) === conn.peer || self.approvedBy.has(conn.peer)
		});
		const before = new Set(/** @type {any[]} */ (get(userdata)).map((u) => u[0]));
		const taken = self.removedPeers.size ? rows.filter((/** @type {any} */ e) => !self.removedPeers.has(e?.[0])) : rows;
		// our host names a guest who is not linked to us yet: if the host leaves while that guest is still joining, it
		// asks us what it missed (sessionHandshake.js sendMissed)
		if (get(sessionHost) === conn.peer) for (const e of taken) if (typeof e?.[0] === 'string' && e[0] !== self.peer.id && !self.openedPeers.has(e[0])) noteGuestToldByHost(e[0]);
		// agentchat-via-host: was this peer listed as an agent before its own row said so?
		// (the kind this page holds for the peer: the same record its roster rows are stamped with)
		const kindBefore = isAgentPeer(conn.peer);
		const lookBefore = ownRowLook(get(userdata), conn.peer);
		userData(taken);
		// people-opens-late: THE HOST passes a peer's own new name or avatar on to everyone else at once. The roster
		// the host sent at the approval had the newcomer's row without a name (it names itself when its link opens),
		// and the earlier members heard the name only over their own mesh link to it: 4-9 s of a nameless "Guest"
		// row in People. Same rows the host shares at the approval; coalesced, so a burst is one message.
		if (!get(sessionHost) && ownRowLook(get(userdata), conn.peer) !== lookBefore) self.reshareRosterSoon(conn.peer);
		// agentchat-via-host: THE HOST re-shares the list when a peer's kind first shows (its own row, after the
		// approval's row went out without it): a peer that joined earlier and has no link to the newcomer hears
		// of the kind from nobody else, and would not know the newcomer is an agent it can reach through the host
		// once per peer: a row that goes back and forth is not re-shared again (bounded, oldest dropped)
		if (!get(sessionHost) && !kindBefore && !self.kindReshared.has(conn.peer) && isAgentPeer(conn.peer)) {
			self.kindReshared.add(conn.peer);
			if (self.kindReshared.size > 256) self.kindReshared.delete(/** @type {string} */ (self.kindReshared.values().next().value));
			self.broadcast({ type: 'userdata', userdata: rosterRowsOut(shareableRosterRows(get(userdata), get(waitingForApproval)), self.peer.id) });
		}
		// 80a R1: roster changes are tied to the connection that made them
		noteRosterRows(conn.peer, taken, before, self.askingOnly(conn.peer));
		// a mesh dial that beat this roster left a card; the roster answers it
		if (self.rosterTrustFor(conn.peer).speaksForSession) {
			const named = /** @type {any[]} */ (get(userdata));
			const cards = /** @type {any[]} */ (get(pendingApprovals));
			const open = cards.filter((a) => a.status === 'retry' || !named.some((u) => u[0] === a.peerId));
			if (open.length !== cards.length) {
				for (const a of cards) if (!open.includes(a)) clearApprovalStarted(a.peerId);
				pendingApprovals.set(/** @type {any} */ (open));
			}
		}
	},
	spectator(self, conn, data, dispatch) {
		spectator(data, data.watching);
	},
	camerasettings(self, conn, data, dispatch) {
		cameraSettings(data, data.vrmode);
	},
	camera(self, conn, data, dispatch) {
		moveCamera(data);
		playGuestPose(conn.peer); // play-viewer-plays: a contact that waited for this pose
	},
	sceneaccess(self, conn, data, dispatch) {
		// R22 round 35: "may I see your private scene?" / "yes" / "no". DELIBERATELY
		// NOT ROOM_SCOPED — see the note in peerScenes' MESH-WIDE list: a private
		// peer is elsewhere from everybody by construction, so a scoped request
		// could never reach the one person able to answer it.
		//
		// DYNAMIC, the `sceneadopt` precedent one case below: scenePrivacy sits on
		// top of levels.js, and this dispatcher has never had a static edge into
		// that subtree.
		scenePrivacyLazy((m) => m.applySceneAccess(conn.peer, data));
	},
	getobjects(self, conn, data, dispatch) {
		// share-or-stash (50): the reply may wait for the user's choice.
		// A1: the request carries CONTEXT now — not just how much they hold, but
		// which scene they are standing in and whether they are the peer we joined.
		// Their `atscene` row is already fresh: it is the first thing a handshake
		// sends, and this conn delivers in order.
		// A3: …and WHERE WE ARE, which the decision table is written in. It is
		// passed rather than read, because sessions.js may not import peerScenes
		// statically (peerScenes -> levels -> sessions closes the cycle) and the
		// gate has to decide SYNCHRONOUSLY - it either replies or queues, and a
		// dynamic import is a tick too late for either.
		//
		// R22 round 35: the two full-state requests that do NOT go through
		// `sameRoomOrUnknown` — they go through the share-or-stash table instead,
		// which is written in scene NAMES and reads a private peer's empty one as
		// the session's unnamed world. A privacy split is decided here, before the
		// table, and it withholds SILENTLY: it is the same shape as the table's own
		// row 2, and there is nothing for either side to be asked about.
		if (privacySplit(conn.peer)) return;
		//
		// R22 ROUND 36 (rooms): THE TABLE IS HANDED ROOMS, NOT NAMES. Its `split`
		// test was `elsewhereThan`'s rule spelled out locally, so it inherited the
		// same hole — a peer in the session's unnamed world beside a peer in a named
		// one read as ONE room, which is the report. `myRoomLabel`/`roomLabelOf`
		// resolve both sides through the host; the NAMES ride along as `mineName`/
		// `theirName` because two of the table's readers need the name and not the
		// room (the connect decision asks "has THIS scene ever been saved", and Bring
		// travels to a scene, which the unnamed room is not).
		deferUntilShareChoice('objects', data.sender, {
			otherCount: data.count ?? 0,
			theirScene: roomLabelOf(conn.peer),
			theirName: sceneOfPeer(conn.peer),
			theirHash: get(peerScenes)[conn.peer]?.hash ?? '',
			fromHost: get(sessionHost) === conn.peer,
			mineScene: myRoomLabel(),
			mineName: myScene()?.scene ?? '',
			arriving: !!data.arriving,
			back: self.cameBack.has(conn.peer),
			// reconnect keeps the newest copy: what the asker changed and removed last, and whether this page saw it go
			// away and prove itself back (its page reloaded, so its copy is the older one; taken by the reply it shapes).
			// A removal it made later than our last change goes through the whole chain as the `delete` it stands for.
			// An agent's page says only what it changed itself during a drop, and is heard only with positive proof that
			// it is the same scene (agentHealProof): else its ask is the plain ask it was before
			known: isAgentPeer(conn.peer) && !agentHealProof(conn.peer) ? undefined : data.known,
			theyReloaded: () => self.sawReturn.delete(conn.peer),
			remove: self.healRemover(conn, dispatch),
			// an agent's page back from a short drop holds newer copies of these: ask them back (pushOwnChanged), and
			// give it ours of any that did not come back (both pages end the same). Not an agent: no ask back.
			want: isAgentPeer(conn.peer)
				? (/** @type {string[]} */ uuids) => {
						if (!agentHealProof(conn.peer)) return false;
						const asked = uuids.slice(0, KNOWN_SENT);
						const askedAt = sessionNow();
						sendToPeer(conn, { type: 'getobjects', count: get(objectsGroup)?.children.length ?? 0, want: asked });
						setTimeout(() => sendOursIfNotBack(conn, asked, askedAt), AGENT_WANT_WAIT_MS);
						return true;
					}
				: undefined
		});
	},
	getmissed(self, conn, data, dispatch) {
		// (asked now, and again at every turn while the ask waits in line)
		const ok = () => !privacySplit(conn.peer) && sameRoomOrUnknown(conn.peer);
		if (ok()) sendMissed(self.connections[conn.peer] ?? conn, data.from, data.known, data.again, ok); // (the link we keep for them, not the one it came in on)
	},
	objectfile(self, conn, data, dispatch) {
		if (partOfTooBig(data.uuid, data.groupuuid)) return; // as with group
		applyObjectFile(data, { inbound: true });
	},
	behavior(self, conn, data, dispatch) {
		noteArrivedMessage(data);
		// 33 P2: a functional pack item was triggered (a door, a lid, a lever).
		// Latest-wins on the sessionNow stamp; every peer derives the pose itself.
		applyRemoteBehavior(data);
	},
	object(self, conn, data, dispatch) {
		// code in an arriving object (its graph, behaviours) is met here, before anything compiles
		noteArrivedMessage(data);
		// 85b S5: what an agent's page just made fades in, in a headset (a heal or a copy we already hold does not)
		const fresh = isAgentPeer(conn.peer) && !data.override && data.uuids == null ? data.element?.object?.uuid : null;
		const news = typeof fresh === 'string' && !get(objectsGroup)?.getObjectByProperty('uuid', fresh);
		// 116: a community kit a peer just added (its group carries the display-only `from` tag). This device makes the
		// toast's words itself, from the library, after the object landed; a heal or a copy we already hold says nothing.
		const kitRoot = data.element?.object;
		const kitTag = !data.override && kitRoot && Object.hasOwn(kitRoot, 'userData') && kitRoot.userData && Object.hasOwn(kitRoot.userData, 'from') ? kitRoot.userData.from : null;
		const kitNew = !!kitTag && typeof kitRoot.uuid === 'string' && !get(objectsGroup)?.getObjectByProperty('uuid', kitRoot.uuid);
		const made = createObject(data, data.uuids, data.override, data.groupuuid, data.pos, data.rot, data.scale, conn.peer);
		if (news) void made.then(() => agentMadeObject(fresh), () => {});
		if (kitNew) void made.then(() => noteCommunityArrival(conn.peer, kitTag), () => {});
	},
	objectparams(self, conn, data, dispatch) {
		noteArrivedMessage(data);
		objectParameters(data, conn.peer);
	},
	duplicate(self, conn, data, dispatch) {
		// B7: `transient` is additive — absent for every ordinary duplicate.
		// D2: so is `shareMaterial` — absent means the copy gets its own material,
		// which is what every peer before this build did unconditionally.
		applyRemoteDuplicate(data.sourceUuid, data.uuids, data.name, data.pos, data.transient, data.shareMaterial);
	},
	clearscene(self, conn, data, dispatch) {
		const held = localSceneCount(); // what this peer may put back uncounted (its Undo of the clear)
		applyClearScene(conn.peer);
		noteSceneClearedBy(conn.peer, held); // 141.186: a proposal's load arrived, its accept is settled
	},
	delete(self, conn, data, dispatch) {
		dropQueuedObject(data.uuid); // made and removed while a big load is still landing
		deleteObject(data.uuid);
		forgetArriving(data.uuid); // its file may still be being read
		// 59 T1: a model REPLACED in place — the add that follows reuses this uuid, so the
		// animated record (bytes, mixer) of the old one must go now, or this peer would
		// save and serve the old file under it. Additive: absent on every other delete.
		if (data.replacing) dropAnimatedImport(data.uuid);
	},
	color(self, conn, data, dispatch) {
		colorObject(data.uuid, data.color, data.near, data.far);
	},
	loading(self, conn, data, dispatch) {
		// 26-B (audit M2): WHO announced it, so their teardown can clear the batch. Local
		// only — the message is unchanged, so an older peer is unaffected.
		createLoader(data.count, data.uuids, conn.peer);
	},
	disconnected(self, conn, data, dispatch) {
		if (data.peerId === conn.peer) {
			// the peer says goodbye ITSELF (leaveSession / tab close): tear
			// down now — the close that follows is often never signaled (the
			// P-A finding), and marking it graceful stops the transient-drop
			// reconnect from redialing someone who left on purpose (B5)
			self.gracefulLeft.add(data.peerId);
			// fix-agenttest 6: a tab that unloaded may reload and come back on this id — and must
			// prove it with the secret it holds (a guest of ours), or be proven (our host)
			const reloading = data.unload === true && self.openedPeers.has(data.peerId);
			const ourHost = get(sessionHost) === data.peerId;
			if (reloading && !ourHost) self.rj.unloaded(data.peerId);
			else if (!reloading) self.rj.forget(data.peerId);
			if (reloading && ourHost && self.rj.hostSecret(data.peerId)) self.waitForHost(data.peerId);
			if (self.openedPeers.has(data.peerId)) self.finalizeDisconnect(data.peerId, false);
		} else if (self.connections[data.peerId] || self.reconnecting.has(data.peerId)) {
			// a relayed rumor about a peer we have FIRST-HAND state on — our
			// own conn (or reconnect window) decides, a third party doesn't.
			// Honoring these evicted live peers meshwide during formation (B5).
		} else if (!acceptsGoneReport(data.peerId, self.rosterTrustFor(conn.peer))) {
			// only the session host speaks for peers we have no link to; a row nobody
			// reaches still ages out locally: the reaper stamps it now and prunes it once
			// the grace has passed with no link (it never touches a peer we reach)
			self.sweepRosterLater();
		} else {
			self.cameBack.delete(data.peerId);
			handleDisconnected(data.peerId);
			dropPeerPlayMode(data.peerId); // 21-F3
			playGuestLeave(data.peerId);
			dropPeerScene(data.peerId); // P2b
			dropPeerVars(data.peerId); // 21-G4
			dropPeerColocation(data.peerId); // CO5
			dropPeerLiveCaption(data.peerId); // 77 C3
			dropPeerEnvPresets(data.peerId);
			dropPeerMaterialPresets(data.peerId);
			dropPeerHandModel(data.peerId);
		}
	},
	getnodes(self, conn, data, dispatch) {
		if (privacySplit(conn.peer)) return; // R22 round 35, as `getobjects` above
		noteNodesAskFrom(data.sender, data.ask); // ggp-reply-mark: the reply echoes the ask's id
		deferUntilShareChoice('nodes', data.sender, {
			// R22 round 36 (rooms): resolved rooms, as `getobjects` above
			theirScene: roomLabelOf(conn.peer),
			theirName: sceneOfPeer(conn.peer),
			theirHash: get(peerScenes)[conn.peer]?.hash ?? '',
			fromHost: get(sessionHost) === conn.peer,
			mineScene: myRoomLabel(),
			mineName: myScene()?.scene ?? '',
			back: self.cameBack.has(conn.peer)
		});
	},
	nodes(self, conn, data, dispatch) {
		preloadSandboxFor(data); // 69: a joiner's scene with code starts the engine before its first tick
		applyNodesSnapshot(data.graphs, data.replaceGraphs, conn.peer, data.re, data.nodeLibrary);
		healLibraryFrom(conn.peer); // LIB-01: the handshake's digest still differs and a node needs it: pull once more
		noteNodesSnapshot(conn.peer); // fix-agenttest 5: the handshake's graphs are here
	},
	nodesync(self, conn, data, dispatch) {
		noteArrivedMessage(data);
		applyNodeSync(data);
	},
	graphcreate(self, conn, data, dispatch) {
		applyGraphCreate(data.uuid);
	},
	graphdelete(self, conn, data, dispatch) {
		applyGraphDelete(data.uuid);
	},
	nodecreate(self, conn, data, dispatch) {
		// a node sent switched off never compiles: its text is still met as arrived
		noteArrivedMessage(data);
		createFlowNode(data.node, data.graphId);
	},
	nodemove(self, conn, data, dispatch) {
		moveFlowNode(data.id, data.position, data.graphId);
	},
	nodedata(self, conn, data, dispatch) {
		noteArrivedMessage(data);
		updateFlowNodeData(data.id, data.data, data.graphId);
	},
	nodedelete(self, conn, data, dispatch) {
		deleteFlowNodes(data.ids, data.graphId);
	},
	edgecreate(self, conn, data, dispatch) {
		createFlowEdge(data.edge, data.graphId);
	},
	edgedelete(self, conn, data, dispatch) {
		deleteFlowEdges(data.ids, data.graphId);
	},
	nodetrigger(self, conn, data, dispatch) {
			noteContactHit(data.id, data.hit); // world sounds: how hard, and on what
			applyNodeTrigger(data.id, data.t, false, null, data.at ?? null, data.other, true, conn.peer, data.held === 1, data.obj); // 102b-flows: + which object fired. 2.0-int: + a held re-stamp. 2.0-n3b: + who sent it. 134: shared-timestamp pulse (31: + where, for a clap; 36 X6: + the contact's other body)
	},
	gettriggers(self, conn, data, dispatch) {
			// DEVX #18: the trigger LOG for a late joiner. Deliberately NOT behind
			// share-or-stash like getobjects/getnodes: there is nothing here for a
			// user to choose about — the log is runtime state, not their authored
			// work — and the payload prunes to live nodes, so after a stash we
			// answer with nothing at all.
			if (sameRoomOrUnknown(conn.peer)) sendTriggers(data.sender);
	},
	seed(self, conn, data, dispatch) {
		applySeed(data, conn); // LIB-01 (c): the session seed code nodes roll from
	},
	triggers(self, conn, data, dispatch) {
			// merged per node (newer stamp wins), and the merge marks the history
			// epoch so nothing in it can be ACTED on — see triggerSync
			applyRemoteTriggers(data);
	},
	decalstamp(self, conn, data, dispatch) {
			// 102 M3: a mark the stepping peer stamped — every peer draws the same one
			decalStampLazy((m) => m.applyRemoteDecalStamp(data));
	},
	clothtear(self, conn, data, dispatch) {
			// where cloth tore in this run: the deciding peer says it, everybody cuts the same place
			loadSoft().then((s) => s.applyClothTear(data, conn.peer));
	},
	breakhit(self, conn, data, dispatch) {
			// which pieces of a thing are out in this run: the deciding peer says it
			loadSoft().then((s) => s.applyBreakHit(data, conn.peer));
	},
	particleburst(self, conn, data, dispatch) {
			// PFX-A: shared-timestamp burst — every peer seeds the identical
			// particle burst from t (no re-broadcast)
			applyBurst(data.uuid, data.t);
	},
	flowcursor(self, conn, data, dispatch) {
		applyFlowCursor(data);
	},
	ping(self, conn, data, dispatch) {
		applyPing(data, conn.peer); // 85b S2: the sender is the connection
	},
	assetfile(self, conn, data, dispatch) {
		// shared Explorer bytes (97) — dedup by content hash
		applyAssetFile(data, conn.peer);
	},
	assetmissing(self, conn, data, dispatch) {
		// R22-R8: "I do not have that hash." When every peer has said so the pull is
		// resolved immediately instead of waiting out a timeout.
		applyAssetMissing(conn.peer, data);
	},
	assetstart(self, conn, data, dispatch) {
		// R22-R8: a sliced transfer is announced, then its slices arrive. Chunking is
		// what makes per-file progress and an integrity check possible — peerjs chunks
		// internally but tells us nothing about it.
		applyAssetStart(data, conn.peer);
	},
	assetchunk(self, conn, data, dispatch) {
		applyAssetChunk(data);
	},
	assetthumb(self, conn, data, dispatch) {
		// R22: the PICTURE of a hash, not the file — so a shared file a peer has not
		// downloaded still shows a thumbnail on its card
		applyAssetThumb(data);
	},
	getasset(self, conn, data, dispatch) {
		// a peer is missing a hash we may hold — answer over our
		// stable outgoing connection to them.
		// R22: `thumb` is an ADDITIVE flag asking for the thumbnail INSTEAD of the
		// bytes; an older peer never sets it and is unaffected.
		// The current share settings decide per request (sessionVolumes.answerAssetAsk).
		const from = conn.peer;
		sessionVolumesLazy((m) => m.answerAssetAsk(from, data));
	},
	module(self, conn, data, dispatch) {
		applyModuleMessage(data);
	},
	volidx(self, conn, data, dispatch) {
		// 56 C13: the host's files as a read-only Explorer volume — lazy, like the mesh relay
		const from = conn.peer;
		sessionVolumesLazy((m) => m.handleVolumeMessage(from, data));
	},
	volthumbs(self, conn, data, dispatch) {
		APPLY.volidx(self, conn, data, dispatch);
	},
	volget(self, conn, data, dispatch) {
		APPLY.volidx(self, conn, data, dispatch);
	},
	volsave(self, conn, data, dispatch) {
		APPLY.volidx(self, conn, data, dispatch);
	},
	volsaveack(self, conn, data, dispatch) {
		APPLY.volidx(self, conn, data, dispatch);
	},
	volcancel(self, conn, data, dispatch) {
		APPLY.volidx(self, conn, data, dispatch);
	},
	volresolve(self, conn, data, dispatch) {
		APPLY.volidx(self, conn, data, dispatch);
	},
	volhash(self, conn, data, dispatch) {
		APPLY.volidx(self, conn, data, dispatch);
	},
	meshgenask(self, conn, data, dispatch) {
		// 55 A6 + NET-19: what an agent asks the host to do for it (a mesh on the host's provider, the simulation):
		// ONE relay module, lazy, so a session with no agent never loads it
		const from = conn.peer;
		hostRelayLazy((m) => m.handleHostRelay(from, data));
	},
	meshgenstate(self, conn, data, dispatch) {
		APPLY.meshgenask(self, conn, data, dispatch);
	},
	meshgenreq(self, conn, data, dispatch) {
		APPLY.meshgenask(self, conn, data, dispatch);
	},
	meshgenack(self, conn, data, dispatch) {
		APPLY.meshgenask(self, conn, data, dispatch);
	},
	agentsimreq(self, conn, data, dispatch) {
		// 55 (41's physics research): an agent's control_simulation runs on the HOST — a headless
		// page stepping the world slowed the whole session's physics 4-6x (the same relay module)
		APPLY.meshgenask(self, conn, data, dispatch);
	},
	agentsimack(self, conn, data, dispatch) {
		APPLY.agentsimreq(self, conn, data, dispatch);
	},
	agentconfirmreq(self, conn, data, dispatch) {
		// 85 rule 7: Allow / Deny for a scene-wide look change — lazy, like the two above
		const from = conn.peer;
		// 1.92: kept once loaded, so a kept answer goes back in the same task (lazyOnce.js says why)
		confirmRelay((m) => m.handleConfirmRelay(from, data));
	},
	agentconfirmans(self, conn, data, dispatch) {
		APPLY.agentconfirmreq(self, conn, data, dispatch);
	},
	modules(self, conn, data, dispatch) {
		askMissed(self, conn); // their link works now
		noteLibraryDigest(conn.peer, data.libraryDigest); // LIB-01: additive; an older peer omits it
		// the `fc` FEATURE (wireProto.FEATURES): they can take a fast channel, so open ours on THIS
		// conn and say so down it (`fastchan`), so both ends pick the same RTCPeerConnection
		if (peerHas(conn.peer, 'fc') && self.openFastChannel(conn)) sendToPeer(conn, { type: 'fastchan', v: 1 });
		// 2.0 TEMP-19: a core game module the peer runs loads here first (no false "you do not have it")
		ensureGameModules(Array.isArray(data.versions) ? data.versions.map((/** @type {any} */ v) => v?.id) : []).then(
			() => checkModuleVersions(data.versions, conn.peer), // 55 T6: + who, for tpAgent.missingModules
			() => checkModuleVersions(data.versions, conn.peer)
		);
		checkPeerAppVersion(data.appVersion);
		notePeerFacts(conn.peer, { appVersion: data.appVersion, device: data.dev }); // 55 A9: the profile card
	},
	relink(self, conn, data, dispatch) {
		self.adoptRelink(conn);
	},
	linkaway(self, conn, data, dispatch) {
		// fix-agenttest 4: their page went hidden / came back (see peerDrop.AWAY_GRACE_MS)
		if (data.hidden === true) self.awayPeers.set(conn.peer, Date.now());
		else self.awayPeers.delete(conn.peer);
	},
	fastchan(self, conn, data, dispatch) {
		// 60 Q2: the other end opened its fast channel on this conn's RTCPeerConnection
		self.openFastChannel(conn);
	},
	getmodulestate(self, conn, data, dispatch) {
		sendModuleStates(data.sender);
		sendCameraPreviewState(); // 16-P5: ride the same late-joiner request
		sendLookState(); // P2: ...and how we are looking at the scene (view mode, look switches)
		sendPlayModeState(); // 21-F3: ...and so does play-mode presence
		sendMySceneState(); // P2b: ...and where we are standing
		sendPeerVarsState(); // 21-G4: ...and our own per-player row, if we hold one
		sendColocationState(); // CO5: ...and our physical room, if we are in one
		sendLiveState(); // 77 C3: ...and whether our voice may be captioned / we transcribe
	},
	peervars(self, conn, data, dispatch) {
		// 21-G4: ONE peer's OWN numbers, whole-map latest-wins. Owner-only writer,
		// so this applier can never be the thing that clobbers somebody's score.
		applyRemotePeerVars(data);
	},
	colocated(self, conn, data, dispatch) {
		// CO5: presence only — "X is in physical room K". ADDITIVE: sent only on a
		// CHANGE and only when there IS a room, so an absent peer (or one on an
		// older build that never sends it) reads as not colocated, which is what it
		// is. Applying it hides nothing by itself — the renderers and the voice
		// chain compare K against OUR OWN key, so a remote peer holding two
		// colocated rows still sees and hears both of them.
		applyRemoteColocation(data);
	},
	livecap(self, conn, data, dispatch) {
		// 77 C3: live subtitles — a speaker's consent row (from THAT peer's own conn) or
		// a caption line relayed by the session's transcriber; `conn.peer` is the sender
		applyLiveCaption(data, conn.peer);
	},
	playmode(self, conn, data, dispatch) {
		// 21-F3: presence only — "X is in play mode". ADDITIVE: the message goes out
		// only while PLAYING, so an absent peer (or one on an older build that never
		// sends it) reads as an editor, which is what it is.
		applyRemotePlayMode(data);
	},
	atscene(self, conn, data, dispatch) {
		// P2b: which scene a peer is in. Latest-wins per SENDER, and only that
		// sender ever writes its own row, so the map cannot race.
		applyRemotePeerScene(data);
	},
	sceneadopt(self, conn, data, dispatch) {
		// R22 round 34: a peer SAVED the unnamed world we are all standing in, so
		// the world has a name now and everybody in it takes it. ROOM_SCOPED, so
		// both gates above have already had their say (elsewhere, and queued
		// behind our own open ask); the applier adds the unnamed-only rule and
		// repeats the room test for an older sender that does not gate on send.
		//
		// DYNAMIC, and the only dynamic import in this dispatcher: levels.js pulls
		// the whole sessions/explorer subtree in behind it and nothing here has
		// ever had a static edge into it. The module is already resolved in
		// practice (App.svelte's debug hook imports it at boot), and a message
		// that arrives before it is not one anybody is waiting on.
		levelsLazy((m) => m.applyRemoteSceneAdopt(data));
	},
	modulestate(self, conn, data, dispatch) {
		applyModuleStates(data.states);
	},
	campreview(self, conn, data, dispatch) {
		// 16-P5: presence only — "X is previewing camera Y" (peers may join it)
		applyRemoteCameraPreview(data);
	},
	filmpose(self, conn, data, dispatch) {
		// 68 V7: presence only — a phone filming through a camera (posed locally, never saved)
		applyRemoteFilmPose(data);
	},
	lookstate(self, conn, data, dispatch) {
		// P2: presence only — how X is LOOKING at the scene, so a watcher renders
		// X's chain rather than its own. ADDITIVE: an older build never sends it.
		applyRemoteLookState(data);
	},
	annotation(self, conn, data, dispatch) {
		applyAnnotation(data);
	},
	annotations(self, conn, data, dispatch) {
		applyAnnotationsSnapshot(data.annotations, conn);
	},
	getannotations(self, conn, data, dispatch) {
		if (sameRoomOrUnknown(conn.peer)) sendAnnotations(data.sender);
	},
	verts(self, conn, data, dispatch) {
		applyVerts(data.uuid, data.indices, data.position);
	},
	meshgeo(self, conn, data, dispatch) {
		receivePeerMeshGeo(conn.peer, data, data.uuid, data.positions, data.groups, data.uvs, data.faceCounts, data.faceTris, data.colors, partsFromWire(data.partNames, data.partBits) ?? undefined, data.edges, data.normals);
	},
	uvpaint(self, conn, data, dispatch) {
		// boot-diet-191: a remote's UV-paint stroke loads the UV editor on its first message (one load, so the
		// stroke's messages apply in the order they came)
		const kind = data.type;
		// a failed load is a wire error (claude:9 on #822): a peer whose strokes never land shows in diagnostics
		// uv-peer-latency: kept once loaded, so a segment draws in the task it arrived in (lazyOnce.js)
		uvEditorLazy((m) => (kind == 'uvpaint' ? m.applyUvPaint(data) : m.applyUvPaintEnd(data)), (e) => noteWireError(conn.peer, 'lazy:' + kind, e));
	},
	uvpaintend(self, conn, data, dispatch) {
		APPLY.uvpaint(self, conn, data, dispatch);
	},
	meshpaint(self, conn, data, dispatch) {
		// 102 M6: a live mesh-paint stroke (a lazy chunk). meshpaint-lazyonce: kept once loaded, so a segment draws in the
		// task it arrived in (a per-message import().then waited 1+ s on a busy page); a failed load is a wire error
		const kind = data.type;
		meshPaintLazy((m) => (kind == 'meshpaint' ? m.applyMeshPaint(data) : m.applyMeshPaintEnd(data)), (e) => noteWireError(conn.peer, 'lazy:' + kind, e));
	},
	meshpaintend(self, conn, data, dispatch) {
		APPLY.meshpaint(self, conn, data, dispatch);
	},
	splineedit(self, conn, data, dispatch) {
		// 57.3: only the RECORD travels — the receiver rebuilds the tube
		applySplineEdit(data.uuid, data.spline);
	},
	perflive(self, conn, data, dispatch) {
		// 34 PF (profiler-xr): a peer's live perf stream, or a request to stream ours.
		// LOCAL presence-like data: never re-broadcast, never saved, never undone.
		routePerfLive(conn.peer, data);
	},
	agentlog(self, conn, data, dispatch) {
		applyAgentLog(conn.peer, data); // 55 A8: one agent tool call (or the handshake's recent N)
	},
	agentundo(self, conn, data, dispatch) {
		applyAgentUndo(conn.peer, data); // 55 A8: an editor's per-line Undo, to the agent that holds it
	},
	agentview(self, conn, data, dispatch) {
		applyAgentView(conn.peer, data); // 55 A7: where the agent's last screenshot looked
	},
	connectormute(self, conn, data, dispatch) {
		receiveConnectorMute(conn.peer, data); // 113-final Q6b: only the host's / an admin's is believed
	},
	agentchat(self, conn, data, dispatch) {
		// 56: ONE branch for both halves — the window's reducer (56-chat: a request / streamed reply / Stop /
		// status, or the backlog) and, on an AGENT page, its inbox that holds the message for the bridge (56-bridge)
		// agentchat-via-host: `relayTo` = an agent asks the HOST to pass its message to an agent it has no link to
		// (forwarded on that link only, never applied here; any other page drops it). `relayed` = that copy: believed
		// only on the link to the host we joined, then handled as a message from the sender the host stamped.
		// `refused` = the host could not pass one of ours on: the inbox's alone, never the window's
		if (data.relayTo !== undefined) forwardAgentChat(conn.peer, data);
		else if (data.refused !== undefined) {
			if (relayRefused(conn.peer, data)) agentInboxLazy((m) => m.receiveRefusal(data.id));
		} else {
			const from = data.relayed === undefined ? conn.peer : relayedSender(conn.peer, data);
			if (from) {
				applyAgentChatMessage(from, data);
				if (isAgentSession()) agentInboxLazy((m) => m.receiveAgentChat(from, data));
			}
		}
	},
	agentpanel(self, conn, data, dispatch) {
		// 67: agent panels — a person's page draws the copies an agent sent it; an AGENT page is the
		// authority for its own panels (events, Share, reopen). Both halves load on first use.
		const from = conn.peer;
		agentPanelsLazy((m) => m.applyAgentPanelMessage(from, data));
		if (isAgentSession()) agentPanelsLazy((m) => m.receivePanelMessage(from, data));
	},
	busy(self, conn, data, dispatch) {
		busyHooks.apply?.(conn.peer, data); // plan 90 A2: that page's own markers (or a Cancel of one of ours)
	},
	vrhands(self, conn, data, dispatch) {
		peerHands.update((map) => ({
			...map,
			[data.peerId]: { left: data.left, right: data.right, active: data.active !== false, ts: Date.now() }
		}));
	}
};
