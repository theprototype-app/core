import Peer from 'peerjs';
import { peerSerializers, setFrameRefusalHandler } from './peerCodec.js';
import { backoffDelay } from '$lib/netBackoff';
import { sceneCommand, lockRestore, checkLocks, createObject, sendObjects, healObjectTo, noteLoadFailed, deleteObject, colorObject, createLoader, userData, handleDisconnected, spectator, cameraSettings, objectParameters, applyClearScene, ROSTER_GRACE_MS, quietLeaveOnce } from './commandsHandler.svelte';
import { gateCreationBroadcast, gateDraftsOutbound, gateDraftsInbound, isViewer } from './objectPermissions';
import { scrubOutbound } from './userDataKeys.js'; // fix-autosave-stamp: a leaf
import { createGroup, changeName, moveGeometry, moveCamera } from '$lib/geometries.svelte';
import { applySeed } from '$lib/sessionSeedSync.js';
import { markLatticesDirty } from '$lib/lattice/latticeMark.js'; // 111 deform
import { sendNodes, applyNodesSnapshot, applyNodeSync, noteLibraryDigest, healLibraryFrom, myLibraryDigest, noteNodesSnapshot, noteNodesAsked, noteNodesAskFrom, noteNodeSyncHandshake, forgetNodeSyncPeer, createFlowNode, moveFlowNode, updateFlowNodeData, deleteFlowNodes, createFlowEdge, deleteFlowEdges, applyFlowCursor } from '$lib/nodesHandler';
import { preloadSandboxFor } from '$lib/sandbox/preload.js';
import { applyGraphCreate, applyGraphDelete } from '$lib/flowGraphs';
import { applyNodeTrigger } from '$lib/flowRuntime';
import { applyBurst } from '$lib/particleRuntime';
import { applyRemoteDuplicate } from '$lib/objectActions';
import { applyVerts } from '$lib/meshEdit';
import { receivePeerMeshGeo, meshNewerNotice, meshRevHooks, clearMeshRevs } from '$lib/meshGeoApply';
import { sceneLoad } from '$lib/sceneLoader';
import { noteEditMessage, knownForAsk, clearEditStamps, markHealRemoval, isHealRemoval, goneAt } from '$lib/editStamps'; // reconnect keeps the newest copy
import { partsFromWire } from '$lib/meshPartsBase.js'; // 110-named-parts
// UV3 texture paint: live stroke segments load uvEditor on the first message (boot-diet-191; it registers
// no history kind at module eval, so loading it late changes nothing else).
import { applySplineEdit } from '$lib/splineTool';
import { initVoiceChat, attachVoiceToPeer, voicePeerConnected, releaseMic } from '$lib/voiceChat';
import { resolvePeerOptions, describePeerServer, peerServerStatus, parseInviteHash, decodeInviteServer, applyInviteServerOverride, inviteServerOverride } from '$lib/peerServer';
import { admitRate, applyRateNotice, noteSentEdit, chargeHealRemoval } from '$lib/peerRateGate';
import { sendPacer } from '$lib/peerRateLimit';
import { admitPlayGuest, playGuestPose, playGuestLeave } from '$lib/playGuest';
import { hideMyIp, applyHideMyIp, whenRelayReady, relayDialWait, RELAY_DIAL_FAILED } from '$lib/hideMyIp';
// 27-B/27-G integration: the RECOVERY story belongs in the copyable bundle, not in a
// console nobody reads. diagnostics.js is a zero-dependency leaf, so this closes no cycle.
import { log } from '$lib/diagnostics';
// 25-F: the join result (peerApproval is store-only, so a static edge closes no cycle)
import { isRefusal, noteSnapshotAsked } from '$lib/connectionState';
import { applyJoinRefusal, cancelOutboundRequest } from '$lib/peerApproval';
// 101 F1/F4: the session protocol number + capabilities, and the per-peer inbound budget (both leaves)
import { WIRE_PROTO, protoOf, protoVerdict, myFeatures, setPeerFeatures, dropPeerFeatures, prunePeerFeatures, peerFeaturesForTest, peerHas, refuseMessage, isRefuseMessage, noteOlderPeer, clearOlderPeer, staleNotice, olderPeers, resetWireProto, setWireProtoForTest } from '$lib/wireProto';
import { createInboundBudget, approxSize } from '$lib/wireBudget';
import { reloadToUpdate } from '$lib/updateCheck';
// 55 A4: invite links — the host's check and the joiner's proof (store-only, no cycle)
// 55 A7/A8: the agent action log + where an agent looked (store-only)
import { applyAgentLog, applyAgentUndo, applyAgentView, dropAgentView, sendAgentLogTo } from '$lib/agentLog';
import { applyAgentChatMessage, sendAgentChatBacklogTo, agentChatPeerGone, agentMutedPeer, forwardAgentChat, relayedSender, relayRefused, chatRelayPeerGone } from '$lib/agentChat'; // 56 C1
import { receiveConnectorMute, sendConnectorMutesTo } from '$lib/connectorMute.js'; // 113-final Q6b
import { receivedChatAuthor } from '$lib/chatTokens'; // fable-read-193: a marked Chat line is tied to its connection
import { pauseToastText } from '$lib/inviteLimits';
import { resumeInviteJoins, resetInviteJoinGate } from '$lib/inviteStore';
import { ownRowLook } from '$lib/rosterKindCore.js';
import { captureInviteHash, verifyInviteDial, joinerInviteMeta, dialingWithInvite, myKind, noteDialKind, noteJoinedVia, agentsAsGuests, isAgentSession, isAgentPeer, peerFacts, rosterRowsIn, rosterRowsOut, resetRosterKinds } from '$lib/inviteStore';
import { applyKick, isBlocked, isHeldOut, resetModeration, blockReplay, requireApproval, peerLabel } from '$lib/peerModeration'; // 55 A9, 71 AS3
import { notePeerFacts, notePeerActivity, dropPeerFacts, myDevice } from '$lib/peerFacts'; // 55 A9
import { sessionHost, pendingConnectDecision, markPeerJoined, resetSession, signalingRetry, noteSignalingRetry, clearSignalingRetry, noteApprovalStarted, clearApprovalStarted, approvalStartedAt, APPROVAL_WINDOW_MS, MAX_PENDING_APPROVALS, HARD_PEER_CAP, roomIsFull } from '$lib/connectionState';
import { canApply, getAuthProvider, dispatchCloudMessage, rolesInfo, rolesPending, isFloorMessage, holdUntilRoles } from '$lib/cloudHooks';
// 27-A (audit H1): shape validation + per-peer failure counters. Both are LEAVES, so the
// dispatcher can reject a malformed message before any applier sees it.
import { validateWireMessage, objectParameterRefusalText, CHAT_TEXT_MAX } from '$lib/wireValidate';
import { isPlainMessage } from '$lib/wireShape';
import { acceptedRosterRows, acceptedMeshIds, acceptsGoneReport, asSendersOwn, acceptedChatLines } from '$lib/rosterTrust';
import { noteRosterRows, confirmRosterRows, shareableRosterRows } from '$lib/rosterOrigin'; // 80a R1
import { holdForWireBatch, withWireBatch, wireBatchOpen, afterWireBatch, createdNote } from '$lib/wireBatch';
// 60 Q2: the fast movement channel (an unordered, unreliable second channel for pose streams)
import { tapAgentEdit } from '$lib/agentPresence';
import { createFastLinks, createStaleFilter, createKeyframer, stampPose, poseKey, fastChannelEnabled, setPoseTap, tapPose } from '$lib/fastChannel';
import { registerDebugHook } from '$lib/debugHookRegistry.js';
import { lazyOnce } from '$lib/lazyOnce.js'; // 1.92: the confirm relay, kept once loaded (a leaf)
import { routePerfLive, perfLivePeerGone } from '$lib/perf/liveWire.js'; // 34 PF: the live perf stream (an import-free leaf)
import { noteWireError, noteWireDrop } from '$lib/wireErrors';
// a frame the data-channel codec refused (peerCodec) is counted like any other failing message
setFrameRefusalHandler((peerId, reason) => noteWireError(peerId, 'frame', reason));
import { composeAdmitNotice, shortPeer } from '$lib/admitNotice';
import { ICE_DROP_GRACE_MS, LINK_POLL_MS, strikesNeeded, quietPeerError, unavailablePeerId, consentCounters, linkSilence, keepPeerId, silenceCloseAllowed, meshHosts, signalingHold, SIGNALING_RECHECK_MS } from '$lib/peerDrop';
import { takeRejoin, rememberRejoin, settleRejoin, takeHostRejoin, rememberHostRejoin, REJOIN_WINDOW_MS, REJOIN_DIAL_MS } from '$lib/rejoin'; // fix-agenttest 6
import { createRelinks, RELINK_MS, HOST_OPEN_MS } from '$lib/rejoinLinks'; // a returning link proves itself
import { PROOF_TYPES } from '$lib/rejoinProof';
import { createDialBackQueue } from '$lib/dialBackQueue'; // scatter-sync: room edits held for an opening approval dial-back
import { noteWire } from '$lib/sceneBudget';
import { applyAnnotation, applyAnnotationsSnapshot, sendAnnotations } from '$lib/annotationsHandler';
import { applyPing } from '$lib/ping';
import { applyAssetFile, applyAssetThumb, applyAssetStart, applyAssetChunk, applyAssetMissing, setPushGate, setThumbRule } from '$lib/assetShare';
import { applyRemoteCameraPreview, clearPeerPreview, sendCameraPreviewState } from '$lib/cameraPreview';
// 21-F3: play-mode PRESENCE, the campreview shape — a tiny per-peer message, a reply
// riding the getmodulestate request, and a drop on disconnect (golden rule 3).
import { applyRemotePlayMode, dropPeerPlayMode, sendPlayModeState, peerPlayModes, myPlayMode } from '$lib/gamePresence';
// P2: watch adopts the watched peer's LOOK STATE — the campreview shape, one row per peer
import { applyRemoteLookState, dropPeerLook, sendLookState } from '$lib/lookPresence';
import { applyRemoteFilmPose, dropPeerFilm } from '$lib/film/filmPresence'; // 68 V7
// P2b: which SCENE each peer is standing in — the gamePresence shape exactly
import { applyRemotePeerScene, dropPeerScene, sendMySceneState, peerScenes, myScene, mySceneWire, amPrivate, holdsPrivate, HELD_WHILE_PRIVATE, privacySplit, elsewhereThan, sceneOfPeer, ROOM_SCOPED, canApplyByRoom, sameRoomOrUnknown, myRoomLabel, roomLabelOf } from '$lib/peerScenes';
// 21-G2: the project manifest — a latest-wins singleton like environment/scenephysics
import { applyRemoteManifest, sendProjectManifest } from '$lib/projectManifest';
// 21-G4: PEER-OWNED variables. The same three obligations as the mode above (dispatch,
// late-joiner reply, drop on disconnect) and a DIFFERENT lifetime on purpose — a row
// survives its owner leaving PLAY and is dropped only when they leave the SESSION.
import { applyRemotePeerVars, dropPeerVars, sendPeerVarsState } from '$lib/peerVars';
import { ensureGameModules, registerGameModulesAnnounce } from './gameModules';
import { applyModuleMessage, moduleVersions, checkModuleVersions, checkPeerAppVersion, sendModuleStates, applyModuleStates } from '$lib/moduleSDK';
import { APP_VERSION, COMMIT_SHA } from '$lib/version.js';
import { applyLockRequest, applyUnlock, applyLockDenied, applyRemoteLock, applyLockReject, yieldLostLocks, gateLockedEdit, dropPeerLockState, healLinkLocks, startLockLifecycle, releaseEditLock } from '$lib/lockControl';
import { applyLockMode, lockModeMessage, registerLockModeHooks, claimForEdit } from '$lib/lockMode'; // 80a K15
import { applySceneFilesScope, sceneFilesScopeMessage, startSceneFilesScope, sceneFilesScope } from '$lib/sceneFilesScope';
import { touchAgentLock } from '$lib/agentLocks.js'; // 113-consent row 6
import { myLockRows, touchMyLock, noteHeard, nameOf, busyHooks } from '$lib/lockHeld'; // 80a K3 / K6 (+ nameOf: 108 M3's old-peer toast; busyHooks: plan 90 A2)
import { isLoftObject } from '$lib/vector/vectorGate.js'; // 108 M3 (a boot leaf)
import { gatedUuid, gatedUuids, addressedUuids, namedUuids } from '$lib/lockTrust';
import { applyDrawLive, applyDrawEnd } from '$lib/drawMode';
import { applySimulate, applySimVote, applySimHandoff, physicsExternalMove, noteRunPose, yieldOrphanedRun, simEpoch, applyThrow, applyHit, simulating, simPaused, remoteSimulating } from '$lib/physics';
import { noteRemoteMove } from '$lib/moveSmoothing';
import { noteRemoteHold } from '$lib/remoteHolds'; // SR2: the grab indicator
import { noteRemoteHit, endKnockPrediction } from '$lib/knock';
import { applyJointCreate, applyJointDelete, applyJointsSnapshot, sendJoints } from '$lib/joints';
import { applyAnimData, applyAnimPlay, applyAnimationsSnapshot, sendAnimations } from '$lib/animationPreview';
import { applyHandModel, handModelState, dropPeerHandModel } from '$lib/handModels';
import { applyRemoteEnvironment, environmentState, envPresetsState, applyRemoteEnvPresets, dropPeerEnvPresets, environment as environmentStore } from '$lib/environment';
import { materialPresetsState, applyRemoteMaterialPresets, dropPeerMaterialPresets, answerMaterialPresetRequest, applyMaterialPresetPart } from '$lib/materialPresets'; // 37 R5, 48 F2
import { applyRemoteMusic, musicState, music as musicStore } from '$lib/sceneMusic';
import { applyRemoteSoundEdits, soundEditsState } from '$lib/soundEdits'; // 102b-sound
import { applyRemoteScenePanels, scenePanelsState } from '$lib/scenePanels.js'; // 67 S2
import { applyRemoteScenePhysics, scenePhysicsState, scenePhysicsState_ } from '$lib/scenePhysics';
// CO1: where the physical room's origin sits in content coords. The scenephysics
// shape — one latest-wins singleton + a getroomanchor reply. The per-device ALIGNMENT
// that composes with it is deliberately not on the wire at all.
import { applyRoomAnchorRemote, sendRoomAnchor } from '$lib/colocation';
// CO5: which physical ROOM a peer is in, if any — the playmode shape (a tiny per-peer
// message, a reply riding getmodulestate, a drop at every disconnect site). Everything it
// drives is LOCAL receive-side filtering; nobody stops broadcasting because of it.
import { applyRemoteColocation, dropPeerColocation, sendColocationState } from '$lib/colocationPresence';
import { applyRemoteScenePost, scenePostStates, sendScenePost, scenePost as scenePostStore } from '$lib/scenePost';
// 78-int PL13: "changed by <peer / agent> · time" under the shared Configure Scene sections
import { trackSceneStore, noteLocalSceneEdit, noteRemoteSceneEdit } from '$lib/sceneEditBy.js';
import { applyRemoteSceneBake, sceneBakeState, sendSceneBake } from '$lib/sceneBake'; // 98 P1
import { applyLiveCaption, dropPeerLiveCaption, sendLiveState } from '$lib/liveCaptions'; // 77 C3
// 23-A2: the musical transport (a latest-wins singleton like scenephysics) and the
// peer clock-offset estimate it carries alongside
import { applyRemoteTransport, transportState } from '$lib/musicClock';
// 25-E: the clock round trip is the SESSION's now, not the music line's (sessionClock.js)
import { answerClockPing, applyClockPong, startClockSync } from '$lib/clockSync';
import { sessionNow } from '$lib/sessionClock';
import { applyRemoteDeviceNote } from '$lib/audioDevices';
// 23-A4: the patch (cables between device ports), a latest-wins singleton
import { applyRemotePatch, patchState } from '$lib/audioPatch';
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
import { applyRemoteGameState, gameStatePayload } from '$lib/gameSync';
import { applyGameVarOp } from '$lib/gameState';
// 60 Q5: shared reference images (a leaf: stores + idb)
import { applyRemoteUnderlay, applyRemoteUnderlayDelete, sendUnderlays, dropPeerUnderlays } from '$lib/underlays';
// 48 S2: sequences (Timeline) — scene data, latest-wins per sequence (sequenceSync.js)
import { applyRemoteSequence, applyRemoteSequenceDelete, applyRemoteSequences, sendSequences } from '$lib/sequenceBoot'; // boot-diet-195: in order behind one load
// 50 Y1/Y2: shared text in the Code tab (Yjs, loaded lazily with the editor)
import { applyRemoteYText, applyRemoteYAwareness, answerYText } from '$lib/sharedText';
// 56 C10/C8: the scene's AI chats (.tpchat) + the pictures kept from them (store-only leaf)
import { applyRemoteTpchat, applyRemoteTpchatDelete, applyRemoteTpchats, applyRemoteChatRefs, sendTpchats } from '$lib/chat/tpchatStore.js';
// 34 R2 (T3): the game kit's document + requests (kit/runtime.js; a leaf-side module)
import { receiveKitMessage, kitPayload } from '$lib/kit/runtime.js';
import { kitEntityPayloads } from '$lib/kit/entityApp.js'; // 34 R2 (kit-entities)
// 34 R3 (D1): behaviours' replicated documents (behaviours/app.js, through the load leaf: 102-boot-diet,
// app.js and the analyzer load when a scene has a behaviour or a `bhv` message arrives, not at boot)
import { receiveBehaviourMessage, behaviourPayloads } from '$lib/behaviours/load.js';
import { applyRemoteTriggers, sendTriggers } from '$lib/triggerSync';
import { applySessionProposal, applySessionAnswer, noteSceneClearedBy, deferUntilShareChoice, localSceneCount, gateHolds, registerWorldStatePush, connectDecisionApplies, noteHandshakeDeferred, applyAskKnown } from '$lib/sessions';
import { applyRemoteGeometry } from '$lib/geometryEdit';
import { applyObjectFile, dropAnimatedImport } from '$lib/animatedImports';
import { applyRemoteBehavior } from '$lib/packBehavior';
import { sendArchBehaviorStates } from '$lib/arch/archParts.js';
import { lockedObjects, selectedObject, peerHands, objectsGroup, pokeScene, isVRMode } from '../stores/sceneStore';
import { addMessage, peers, userdata, pendingApprovals, waitingForApproval, showToast, showLastingToast, pushNotification, chatHistory, mergeChatHistory, agentPanelsLive } from '../stores/appStore';
// 41 G21: the signaling link's ups and downs are a STATE on the Connect pill's dot, never toasts
import { GIVE_UP_ATTEMPTS } from '$lib/connectionStatus';
import { get } from 'svelte/store';
import { exportMode } from './export/exportBoot.js';
import { botFrame } from './testPlayers/botFrame.js'; // 61 G3
import * as testSeams from './testPlayers/seams.js'; // 61 G3: peerWrap / botAdmit (the runner sets them)

/** 55: the full-state requests an AGENT page leaves unanswered — every one whose reply is scene content
 * (see the dispatch gate). Not getasset/getproject/getchat/getmodulestate: bytes, the manifest,
 * chat and module versions are not a world, and a getasset answer is how a scene's files reach the room. */
export const AGENT_UNANSWERED = wireSet('agentAnswers', false);
import { wireSet, STATE_PULLS } from './wire/registry.js';
import { sendToPeer, sendStats, setPrivateProbe } from './wire/send.js';

/**
 * 36-export: the Peer an exported game holds — the same shape the rest of the app reads
 * (`id`, `open`, `connections`, `on`/`connect`/`call`/`destroy`…) with nothing behind it.
 * It never opens and never dials, so the app runs exactly as it does with signaling down.
 * @param {string} id @returns {any}
 */
export function offlinePeer(id) {
	const peer = {
		id,
		open: false,
		disconnected: true,
		destroyed: false,
		connections: {},
		on() {
			return peer;
		},
		off() {
			return peer;
		},
		once() {
			return peer;
		},
		removeAllListeners() {
			return peer;
		},
		connect() {
			return undefined;
		},
		call() {
			return undefined;
		},
		reconnect() {},
		disconnect() {},
		destroy() {
			peer.destroyed = true;
		},
		listAllPeers(/** @type {any} */ cb) {
			if (typeof cb === 'function') cb([]);
		}
	};
	return peer;
}

export function createPeer() {
	return 'xxxxx'.replace(/[xy]/g, function (c) {
		var r = (Math.random() * 16) | 0,
			v = c == 'x' ? r : (r & 0x3) | 0x8;
		return v.toString(16);
	});
}

// B5: how long a freshly dialed conn may sit un-open before a re-entrant
// connectToPeer is allowed to close-and-redial it. WebRTC negotiation takes
// seconds (2-3s even on localhost, more over TURN), and the two ends fire
// 'open' at DIFFERENT times — the stress run caught a peer killing a conn the
// remote had already adopted as its send channel. Killing young conns is how
// mesh formation shredded itself above ~5 peers.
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
// a pushed scene file goes only to peers in our scene (assetShare asks this per peer and per slice)
setPushGate(sameRoomOrUnknown, [peerScenes, sceneFilesScope]);
// through sessionVolumesNow: the leave / close paths unmount via sessionVolumesMod, so a module first loaded by a
// message must land there too (else leaving a session keeps the guest's volume mounted)
const sessionVolumesLazy = lazyOnce(() => sessionVolumesNow());
const agentPanelsLazy = lazyOnce(() => import('$lib/agentPanels.js'));
const DIAL_GRACE_MS = 10000;
/** test-health-1: what the reconnect window's FINAL verdict gives a dial still negotiating (either
 * direction). Longer than DIAL_GRACE_MS on purpose: a redial after a 5 s drop starts late (when the
 * signaling link returns) and measured ~12 s to open on a loaded box — the 10 s grace tore it down a
 * second before it opened (net-drop HARD). A teardown is the expensive mistake here. */
const VERDICT_GRACE_MS = 20000;
// 27-F: the SIGNALING schedule — 800ms doubling to a 8s ceiling, forever, +/-25% so a
// room full of tabs does not return in lockstep. Separate from the per-peer conn
// backoff below, which is bounded on purpose (a peer really can be gone).
const RETRY_BACKOFF = { base: 800, cap: 8000, max: Infinity, jitter: 0.25 };
// restoreConnection's own retry cadence (pre-existing 4s) — also used to spot
// a restore dial that is already in flight so parallel calls don't stack.
const RESTORE_RETRY_MS = 4000;
/** the waits before each dial to a host whose page is reloading (its boot measured 11-26 s); the
 * window (REJOIN_WINDOW_MS) ends the wait whatever is left @type {number[]} */
const HOST_BACK_WAITS = [5000, 5000, 8000, 10000, 15000, 20000, 25000];
/** how much longer each later dial to a reloading host may take to open than the one before it */
const HOST_DIAL_STEP_MS = 15000;
/** how long after its host proved it is back an agent's page waits for that host's first, empty-handed ask (answersReturnedHost) */
const HOST_RETURN_MS = 60000;
/** how long after that first answer the rest of the same ask is still answered */
const HOST_RETURN_ANSWER_MS = 10000;
/** a scene load that reaches its apply puts another scene on screen: what was known about each object's last change is
 * about the old one (a click still fetching, which may yet be declined or fail, has changed nothing) */
let stampsLoadId = 0;
sceneLoad.subscribe((job) => {
	if (!job || job.id === stampsLoadId || job.phase === 'fetching') return;
	stampsLoadId = job.id;
	clearEditStamps();
});
/** does this page hold an object under this id? @param {string} uuid */
const holdsObject = (uuid) => !!get(objectsGroup)?.getObjectByProperty('uuid', uuid);

//Access locked objects
let locked = $state();
lockedObjects.subscribe(value => { locked = value });

//Access selected object
let selected = $state();
selectedObject.subscribe(value => { selected = value });

//Access userData
let users = $state();
userdata.subscribe(value => { users = value });

/** people-opens-late: the host's roster re-share waits this long, so a peer's name + avatar + rename burst is one message */
const ROSTER_RESHARE_MS = 120;
/** people-opens-late: and never sooner than this after the last one (a rename loop stays one message a second) */
const ROSTER_RESHARE_GAP_MS = 1000;
/** how long an invite notice waits for the joiner's roster name before it says "A guest" */
const ADMIT_NAME_WAIT_MS = 2500;
/**
 * The name an admission notice uses (uir-int D4): the joiner's roster name once their row carries one,
 * else "An AI agent" / "A guest" after ADMIT_NAME_WAIT_MS.
 * @param {string} peerId @param {any} cloudMeta @returns {Promise<string>}
 */
function admittedName(peerId, cloudMeta) {
	const rowOf = () => (/** @type {any[]} */ (get(userdata)) ?? []).find((/** @type {any} */ u) => Array.isArray(u) && u[0] === peerId);
	const named = () => String(rowOf()?.[1] ?? '').trim();
	const fallback = () => (rowOf()?.[6]?.kind === 'agent' || cloudMeta?.kind === 'agent' ? 'An AI agent' : 'A guest');
	return new Promise((resolve) => {
		if (named()) return resolve(named());
		/** @type {() => void} */
		let stop = () => {};
		const t = setTimeout(() => { stop(); resolve(fallback()); }, ADMIT_NAME_WAIT_MS);
		stop = userdata.subscribe(() => {
			const n = named();
			if (!n) return;
			clearTimeout(t);
			queueMicrotask(() => stop());
			resolve(n);
		});
	});
}
trackSceneStore('environment', environmentStore);
trackSceneStore('scenepost', scenePostStore);
trackSceneStore('scenephysics', scenePhysicsState_);
trackSceneStore('music', musicStore);
/** 78-int PL13: who a scene-singleton edit came from @param {any} data @param {string} peerId */
function noteSceneEditFrom(data, peerId) {
	const row = (users ?? []).find((/** @type {any} */ r) => Array.isArray(r) && r[0] === peerId);
	noteRemoteSceneEdit(data, { peerName: (row && row[1]) || peerId, peerIsAgent: isAgentPeer(peerId) });
}


/** P2b: the only messages `broadcast` will withhold from a peer in another scene.
 * Pure presence, re-sent continuously, useless to somebody in a different world. */
const STREAM_TYPES = wireSet('stream');

/**
 * 25-F: what every dial carries. `jr: 1` says this build understands a join RESULT, which
 * is what lets a host send a refusal without an older joiner mistaking the refusal dial
 * for an approval (see `JOIN_RESULTS` in connectionState). `result` is set only by the
 * host's approve dial-back.
 * 29: `cloud` is a plugin's dial data (peerApproval.boundCloudMeta), never on a result dial.
 * @param {string} [result] @param {any} [cloud] @param {any} [extra] 55 A4: {invite, kind, invited}
 * @returns {{metadata: Record<string, any>}}
 */
function dialOptions(result, cloud, extra) {
	/** @type {Record<string, any>} */
	const metadata = result ? { jr: 1, joinresult: result } : { jr: 1 };
	// every dial says which session protocol it speaks and its optional features: read by the far
	// side BEFORE any data flows (an absent `proto` is protocol 1: a 1.x build, refused)
	metadata.proto = WIRE_PROTO;
	metadata.features = myFeatures({ fc: fastChannelEnabled() });
	// 101 F1: a refusal dial for a protocol mismatch carries the refuser's own protocol
	if (extra?.refuse && result) metadata.refuse = extra.refuse;
	// 29 (rooms access): a cloud plugin's own dial data — a knock's name, a room-code
	// proof — rides the join dial so the host's auth hook reads it BEFORE any data flows
	// (an unapproved conn is closed at once). Absent = the dial is byte-identical.
	if (cloud !== undefined && !result) metadata.cloud = cloud;
	// 55 A4: an invite proof (bound to both peer ids — never the token) and `kind: "agent"`
	// ride the join dial the same way; an approval dial-back says the role an invite carried.
	// Absent = byte-identical again.
	if (extra?.invite && !result) metadata.invite = extra.invite;
	if (extra?.kind && !result) metadata.kind = extra.kind;
	if (extra?.invited && result === 'approved') metadata.invited = extra.invited;
	// 71 AS4: why an invite dial was refused ('invite-paused' | 'invite-slow'), additive — an older
	// joiner reads the plain 'denied'
	if (extra?.why && result === 'denied') metadata.why = String(extra.why).slice(0, 24);
	if (extra?.rj === 1 && !result) metadata.rj = 1;
	return { metadata };
}



/** How long a refusal dial may hang before it is closed regardless. The answer is in its
 * metadata, which the joiner has at its `connection` event — the conn never needs to
 * open, and a joiner that closes it at once is the normal case. */
const REFUSAL_DIAL_MS = 15000;
/** 101: AUTOMATIC refusal dials are bounded per pool (see mayRefusalDial); a person's own Reject/Full never is.
 * `auto` = answers the app gives by itself (blocked, removed, a plugin's deny, a full room, a protocol refusal to a
 * peer we asked or know); `stranger` = a protocol refusal to a dial nobody asked for. */
const REFUSAL_POOLS = { auto: { perSec: 5, inFlight: 20 }, stranger: { perSec: 2, inFlight: 5 } };
/** 101: the least time between two automatic refusal dials to one peer */
const REFUSAL_PEER_GAP_MS = 1000;
/** 101 F1: proto/caps entries kept for peers with no open link */
const PEER_PROTO_KEEP = 256;
/** 101 F1: bytes held on a link whose protocol is not known yet (a newer build only) */
const HELD_BYTES = 16 * 1024 * 1024;

/**
 * 27-E: keep the pending queue bounded, dropping the EXPIRED first and only then the
 * oldest still-live request. A missed request is worse than a stale card, so nothing is
 * dropped while there is room — this only decides who goes when there is not.
 * @param {any[]} approvals @returns {any[]}
 */
function boundApprovals(approvals) {
	if (approvals.length <= MAX_PENDING_APPROVALS) return approvals;
	const started = get(approvalStartedAt);
	const age = (/** @type {any} */ a) => Date.now() - (started[a.peerId] ?? 0);
	const expired = approvals.filter((a) => age(a) > APPROVAL_WINDOW_MS).sort((a, b) => age(b) - age(a));
	const live = approvals.filter((a) => age(a) <= APPROVAL_WINDOW_MS).sort((a, b) => age(b) - age(a));
	const drop = new Set();
	for (const a of [...expired, ...live]) {
		if (approvals.length - drop.size <= MAX_PENDING_APPROVALS) break;
		drop.add(a.peerId);
	}
	for (const peerId of drop) clearApprovalStarted(peerId);
	return approvals.filter((a) => !drop.has(a.peerId));
}


/** 56 C13: the session-volume module, loaded the first time a host greets a guest or a `vol*`
 * message arrives — never part of the boot graph. @type {Promise<any> | null} */
let sessionVolumesMod = null;
function sessionVolumesNow() {
	return (sessionVolumesMod ??= import('$lib/sessionVolumes.js'));
}
// a picture pushed on share follows the rule its bytes follow (assetShare.sendAssetThumb)
setThumbRule(() => sessionVolumesNow().then((m) => m.thumbMayGo));

/** 85b S5: an agent peer made this object — in a headset it fades in (agentComfort checks the headset) @param {string} uuid */
function agentMadeObject(uuid) {
	import('$lib/vr/agentComfort.js').then((m) => m.agentObjectArrived(uuid)).catch(() => {});
}

/**
 * 2.0 NET-01: THE APPLIERS, one per registered type (the rows and their gates are in wire/registry.js; the
 * shape tests in wireValidate.js). `dispatch` in `handleData` calls the one for `data.type` after every gate has
 * passed. `self` is the PeerConnection, `conn` the link the message came on, `dispatch` puts a message back
 * through the whole chain (a batch's items). In registry order; tests/unit/wireRegistry.test.js fails when a row
 * has no applier here or an applier has no row.
 * @type {Record<string, (self: PeerConnection, conn: any, data: any, dispatch: (data: any) => void) => void>}
 */
const APPLY = {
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
			if (!item || typeof item !== 'object' || item.type === 'batch') {
				noteWireError(conn.peer, 'shape', 'batch-item');
				continue;
			}
			if (!validateWireMessage(item)) {
				noteWireError(conn.peer, 'invalid:' + item.type, objectParameterRefusalText(item)); // NET-11: which parameter, which fields
				continue;
			}
			if (!self.staleFilter.accept(conn.peer, item)) continue; // 60 Q2, as for a bare message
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
		// `override` (R22 round 32) rides an ARRIVAL HEAL only — see sendObject
		// protocol 2 (NET-10): a group arrives as its record (name, parent, pose), never as a command
		createGroup(undefined, data.uuid, data.group, data.name, data.groupparent, data.pos, data.rot, data.scale, data.override);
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
		applyRemoteScenePanels(data, (row && row[1]) || ''); // 67 S2: the scene's tool panels (editors only: the registry's floor)
		noteSceneEditFrom(data, conn.peer);
	},
	scenephysics(self, conn, data, dispatch) {
		applyRemoteScenePhysics(data);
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
			known: data.known,
			theyReloaded: () => self.sawReturn.delete(conn.peer),
			remove: self.healRemover(conn, dispatch)
		});
	},
	objectfile(self, conn, data, dispatch) {
		applyObjectFile(data, { inbound: true });
	},
	behavior(self, conn, data, dispatch) {
		// 33 P2: a functional pack item was triggered (a door, a lid, a lever).
		// Latest-wins on the sessionNow stamp; every peer derives the pose itself.
		applyRemoteBehavior(data);
	},
	object(self, conn, data, dispatch) {
		// 85b S5: what an agent's page just made fades in, in a headset (a heal or a copy we already hold does not)
		const fresh = isAgentPeer(conn.peer) && !data.override && data.uuids == null ? data.element?.object?.uuid : null;
		const news = typeof fresh === 'string' && !get(objectsGroup)?.getObjectByProperty('uuid', fresh);
		const made = createObject(data, data.uuids, data.override, data.groupuuid, data.pos, data.rot, data.scale, conn.peer);
		if (news) void made.then(() => agentMadeObject(fresh), () => {});
	},
	objectparams(self, conn, data, dispatch) {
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
		deleteObject(data.uuid);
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
		applyNodeSync(data);
	},
	graphcreate(self, conn, data, dispatch) {
		applyGraphCreate(data.uuid);
	},
	graphdelete(self, conn, data, dispatch) {
		applyGraphDelete(data.uuid);
	},
	nodecreate(self, conn, data, dispatch) {
		createFlowNode(data.node, data.graphId);
	},
	nodemove(self, conn, data, dispatch) {
		moveFlowNode(data.id, data.position, data.graphId);
	},
	nodedata(self, conn, data, dispatch) {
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
		applyAnnotationsSnapshot(data.annotations);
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

export class PeerConnection {
	constructor(id, updateIdFn) {
		this.updateIdFn = updateIdFn;
		startLockLifecycle(); // 80a K6: idle expiry of what we hold (idempotent)
		registerLockModeHooks({ send: (data) => this.send(data) }); // 80a K15
		startSceneFilesScope((data) => this.send(data));
		// fix-agenttest 6: a reload while joined comes back on the SAME id and dials the host
		// (rejoin.js). A RETURNING LINK PROVES ITSELF (rejoinLinks.js): the host admits it again
		// without a card only when it answers the challenge with the secret the host gave it, and
		// a returning guest sends nothing until the host has answered too. A host that reloads
		// comes back on its own id with its guests' secrets (`tp:hostrejoin`), and they dial it.
		const rejoin = takeRejoin();
		const hostBack = rejoin ? null : takeHostRejoin();
		/** @type {string | null} */
		this.rejoinHost = rejoin?.host ?? null;
		/** retired: a returning id alone no longer re-admits anybody (kept for older test seams) @type {Map<string, number>} */
		this.unloadedPeers = new Map();
		this.rj = createRelinks({
			myId: () => this.peer?.id ?? this.myId,
			// a secret is taken only from the host that admitted us, over its own link
			acceptSecretFrom: (peerId) => !!peerId && get(sessionHost) === peerId
		});
		if (rejoin?.s) this.rj.setHostSecret(rejoin.host, rejoin.s);
		if (hostBack) this.rj.restoreReturning(hostBack.guests, hostBack.at);
		// a roles plugin that takes someone's role away (to none) takes their way back with it
		rolesInfo.subscribe((/** @type {any} */ info) => {
			if (!info || typeof info.roleOf !== 'function') return;
			for (const id of this.rj.holders()) {
				let role;
				try { role = info.roleOf(id); } catch (e) { role = undefined; }
				if (role === 'none') this.rj.forget(id);
			}
		});
		/** a host we wait for while its page reloads: {id, at, tries, timer} @type {any} */
		this.hostAway = null;
		/** @type {ReturnType<typeof setTimeout> | null} the roster sweep a refused goodbye report schedules (one at a time) */
		this.goneReportSweep = null;
		this.goneReportAgain = false;
		/** @type {Set<string>} peers that approved a request of ours: they speak for a session we asked into */
		this.approvedBy = new Set();
		/** @type {Map<string, string>} 80a R1 */
		this.joinedVia = new Map();
		this.myId = rejoin?.id ?? hostBack?.id ?? id;
		this.reconnectAttempts = 0;
		this.hasOpened = false;   // the signaling link has opened at least once
		this.didFallback = false; // we've already switched to the public cloud
		this.idRetries = 0;       // fresh-id attempts after an id collision (B5)
		this.serverErrorAt = 0;   // 24-D2: last signaling-level error (switchServer fails fast)
		// 44 L2: the servers THIS id has opened on (a key per server). An "ID is taken" there is our
		// own registration the server has not let go of yet — wait it out on the same id; anywhere
		// else it is somebody else's, take a fresh one. `hasOpened` cannot say this: a runtime
		// switch resets it, and the way BACK to the previous server then minted a new id.
		/** @type {Set<string>} */
		this.registeredOn = new Set();
		this.serverKey = '';
		this.freshIds = 0;        // fresh ids minted after a collision (bounded, like idRetries)
		this.switchSeq = 0;       // 44 L2: a newer switchServer supersedes an older one's ticks
		/** 44 L2: every pending reconnect/recreate timer — a rebuild cancels them all, since each
		 * was scheduled for a peer that no longer exists @type {Set<ReturnType<typeof setTimeout>>} */
		this.recreateTimers = new Set();

		/** @type {Record<string, any>} outgoing DataConnections, keyed by peer id */
		this.connections = {};
		// Q10 part 2: what the mesh revision check needs from the links (meshGeoApply.meshRevHooks)
		meshRevHooks.newer = (to, uuid, rev) => {
			const conn = this.connections[to];
			if (conn?.open) sendToPeer(conn, { type: 'meshnewer', uuid, rev: rev.n, by: rev.by });
		};
		meshRevHooks.heal = (to, uuid) => this.healLockedEdit(to, uuid, false);
		/** @type {Set<string>} peers whose conn actually opened — so a conn that
		 * closes without ever opening (a failed connect) doesn't fire a spurious
		 * 'disconnected' teardown; the error handler already messaged the user */
		this.openedPeers = new Set();
		/** @type {Map<string, number>} peerId -> retry attempt while we redial a
		 * peer whose OPEN conn dropped without a goodbye. Teardown (and its
		 * toast) waits until the backoff exhausts; checkLocks keeps the peer's
		 * locks and roster entry alive for the window (B5, 172 deferred item 1) */
		this.reconnecting = new Map();
		// test-health-1: inbound dials from a peer in the reconnect window, while they negotiate
		// (the higher id only ever heals through one) — scheduleReconnect's final verdict waits
		// for them as it waits for its own dial
		/** @type {Map<string, any>} */
		this.inboundDials = new Map();
		/** @type {Set<string>} peers that ANNOUNCED they were leaving (the
		 * `disconnected` self-message) — their close is expected, don't redial */
		this.gracefulLeft = new Set();
		/** @type {Set<string>} peers whose link came back through the reconnect check (their reload or ours): the
		 * same session, so the first-contact question about merging two worlds is never put for them */
		this.cameBack = new Set();
		/** @type {Map<string, {at: number, until: number, empty: boolean | null}>} an agent's page: its host proved it is back from a reload (answersReturnedHost) */
		this.hostReturned = new Map();
		/** @type {Set<string>} peers this page saw go away and prove themselves back; taken by their first objects ask */
		this.sawReturn = new Set();
		/** @type {Map<string, number>} when (session time) each peer proved itself back from a reload (staleRecreate) */
		this.returnedAt = new Map();
		/** F-3: when a peer last left or dropped (or we left) — peer-level errors right after
		 * one are its symptoms, not news (peerDrop.quietPeerError) */
		this.lastLeaveAt = 0;
		/** F-3: peerId -> "not on the signaling server" answers while we redial them
		 * @type {Map<string, number>} */
		this.unavailableStrikes = new Map();
		/** F-3: peers whose link WE closed for ICE silence — one "not on the server" answer
		 * then ends the wait (peerDrop.strikesNeeded) @type {Set<string>} */
		this.silentDrops = new Set();
		/** fix-agenttest 4: peerId -> Date.now() of its `linkaway {hidden: true}` @type {Map<string, number>} */
		this.awayPeers = new Map();
		/** 54-net: when each peer's reconnect window opened, and when OUR signaling link last
		 * (re)opened — a window does not run out while nobody could redial (peerDrop.signalingHold)
		 * @type {Map<string, number>} */
		this.windowOpenedAt = new Map();
		this.signalingBackAt = 0;
		/** F-5: peers the host removed from an automatic admission — their re-dials are
		 * refused for the rest of this tab's session, guests setting or not @type {Set<string>} */
		this.removedPeers = new Set();
		/** agentchat-via-host: the peers whose agent kind this host already re-shared (once per peer) @type {Set<string>} */
		this.kindReshared = new Set();
		/** people-opens-late: the pending coalesced roster re-share (reshareRosterSoon) @type {ReturnType<typeof setTimeout> | null} */
		this.rosterReshareTimer = null;
		/** people-opens-late: when the last re-share went out (ms) */
		this.rosterReshareAt = 0;
		/** @type {Set<string>} peers we mean to exchange FULL STATE with — the
		 * host we're joining (requestConnect) or a joiner we approved. Mesh-fill
		 * dials (the `hosts` flow) don't request state, and an adopted inbound
		 * conn requests it only when it stands in for one of these (B5) */
		this.wantsStateFrom = new Set();
		/** 25-F: peers whose NEXT dial is an approval dial-back, so its handshake opens with
		 * `joinresult: approved` @type {Set<string>} */
		this.approvedDialBacks = new Set();
		/** scatter-sync: room broadcasts HELD for a peer whose approval dial-back has not opened
		 * yet, flushed after its handshake (dialBackQueue.js says why) */
		this.dialBackQueue = createDialBackQueue();
		/** @type {string[]} wire-info-batch: kinds created inside the open wire batch, for its one note */
		this.createdKinds = [];
		/** @type {Map<string, any>} 29 (rooms access): a cloud plugin's dial data per peer we
		 * are joining — read by every join dial and its restore re-dials (dialOptions) */
		this.dialCloud = new Map();
		/** 55 A4: joiners we admitted by invite → the role it carried (said on the dial-back) @type {Map<string, string>} */
		this.invitedRoles = new Map();
		/** 25-F: peers a refusal dial is out to — their `peer-unavailable` is not news @type {Set<string>} */
		this.refusalDials = new Set();
		/** 101: refusal dials still open, per peer @type {Map<string, {conn: any, pool: string, finish: () => void}>} */
		this.refusalInFlight = new Map();
		/** 101: when each peer last got an automatic refusal dial @type {Map<string, number>} */
		this.refusalLastAt = new Map();
		/** 101: automatic refusal dial times per pool, last second @type {Record<string, number[]>} */
		this.refusalTimes = {};
		// 101 F1: what each peer said about its protocol (dial metadata, else its `modules`), the peers a
		// mismatch refused (-> their protocol; never redialled by mesh fill or the reconnect window, and
		// cleared by a later dial on our protocol or by a Connect you press), and per-peer counts of the
		// messages actually dispatched (what the e2e reads as "0 applied on the refused side")
		/** @type {Map<string, number>} */
		this.peerProto = new Map();
		/** @type {Map<string, number>} */
		this.protoRefused = new Map();
		/** @type {Map<string, number>} */
		this.appliedFrom = new Map();
		// 101 F4: the per-peer inbound budget (messages/s, bytes/s, the `object` size cap)
		this.inboundBudget = createInboundBudget({ onDrop: (peerId, reason) => noteWireDrop(peerId, reason) });
		// NET-12: the direct-send counters (wire/send.js), and which direct sends `withholdFrom`'s private lines name
		setPrivateProbe((msg) => (ROOM_SCOPED.has(msg?.type) || HELD_WHILE_PRIVATE.has(msg?.type)) && holdsPrivate());
		registerDebugHook('wireSend', { stats: sendStats });
		registerDebugHook('wireProto', {
			proto: () => WIRE_PROTO,
			setProto: setWireProtoForTest,
			refused: () => Object.fromEntries(this.protoRefused),
			peerProto: () => Object.fromEntries(this.peerProto),
			peerFeatures: peerFeaturesForTest,
			applied: (/** @type {string} */ peerId) => this.appliedFrom.get(peerId) ?? 0,
			olderPeers,
			staleNotice,
			budget: this.inboundBudget,
			approxSize,
			withWireBatch // the flood suite's 500-object batch goes through the real envelope
		});
		// 60 Q2: the fast movement channel (fastChannel.js). `fastLinks` = one unreliable channel per
		// peer that advertised `fc: 1`; `staleFilter` drops a pose older than the newest applied from
		// its sender; `keyframer` re-sends a stream's last pose reliably once the stream goes quiet.
		this.fastLinks = createFastLinks();
		this.staleFilter = createStaleFilter();
		this.keyframer = createKeyframer((payload, peerIds) => this.sendReliableTo(payload, peerIds));
		registerDebugHook('fastChannel', {
			links: this.fastLinks,
			stale: this.staleFilter,
			keyframes: this.keyframer,
			enabled: fastChannelEnabled,
			isOpen: (/** @type {string} */ peerId) => this.fastLinks.isOpen(peerId),
			setPoseTap
		});

		// 55 A4: an invite link's `&invite=<token>` is read HERE, first, and consumed from the
		// URL at once (replaceState) — the token lives in inviteStore's memory, never in history.
		if (typeof location !== 'undefined' && location.hash) captureInviteHash(location.hash);

		// CN-3: an invite link can name the signaling world (#A1B2C~srv=…). 69 T8: it is
		// never switched to SILENTLY any more — a signaling server sees every peer's address
		// and relays how they connect, and a link is something anybody can send. A link that
		// names a server takes the hash whole (no auto-dial on our own server) and, once the
		// app is up, asks with the host named (inviteLinks.confirmInviteServer — the same
		// question a link pasted into a running tab gets). A link without one keeps the
		// auto-connect flow on the bare id.
		if (typeof location !== 'undefined' && location.hash.includes('~')) {
			const { peerId: hashPeer, srv } = parseInviteHash(location.hash);
			const ov = srv ? decodeInviteServer(srv) : null;
			if (ov && hashPeer) {
				location.hash = '';
				const self = this;
				setTimeout(() => {
					import('./inviteLinks.js').then((m) => m.confirmInviteServer(self, hashPeer.toLowerCase(), ov)).catch(() => {});
				}, 0);
			} else location.hash = hashPeer ? '#' + hashPeer : '';
		}

		// A non-production hostname (localhost etc.) means the local dev signaling
		// server; production consults the peer-server Settings (default self-hosted
		// with public fallback / user's custom server / public cloud).
		const isLocalDev = !/(\.io|\.app)$/i.test(location.hostname);

		const createPeerForMode = (/** @type {boolean} */ forcePublic) => {
			const { options, canFallback } = resolvePeerOptions({ isLocalDev, forcePublic });
			this.canFallback = canFallback;
			this.serverKey = options?.host ? `${options.host}:${options.port ?? ''}${options.path ?? ''}` : 'public';
			// Publish the resolved server for the Connect indicator (I5); carry the
			// fallback flag once we've switched to the public cloud.
			peerServerStatus.set({ ...describePeerServer({ isLocalDev, forcePublic }), didFallback: this.didFallback });
			// 36-export: an exported game is single-player and opens NO signaling socket — a stub
			// Peer that never opens (`connect()` answers undefined, which every dial site already
			// guards, the signaling-down rule), so `$peers.peer.id` and every send stay valid
			// net-drop-1: the id stays readable through a signaling drop (peerDrop.keepPeerId)
			// every link reads and writes through this app's own data-channel codec (peerCodec), whatever codec a
			// dial asks for; the server options are unchanged
			// 61 G3: a bot frame holds the local test link's Peer (offline until localLink.js has loaded)
			this.peer = exportMode
				? /** @type {Peer} */ (offlinePeer(this.myId))
				: botFrame
					? /** @type {Peer} */ (this.botPeerFactory ? this.botPeerFactory(this.myId) : offlinePeer(this.myId))
					: keepPeerId(new Peer(this.myId, { ...(options ?? {}), serializers: peerSerializers() }), this.myId);
			if (testSeams.peerWrap && !exportMode && !botFrame) testSeams.peerWrap(this.peer);
			// 71 TR4: on the live Peer, so every rebuild (fallback, server switch) keeps it
			applyHideMyIp(this.peer);
		};

		// 27-F (audit H2): THE recreate ritual, in one place. Four callers had their own
		// copy of destroy -> createPeerForMode -> attachVoiceToPeer -> wire (the public
		// fallback, the runtime switchServer, the id-collision retry) and the fourth —
		// a peer whose link CLOSED — did not exist at all, which is why a closed peer
		// stayed dead: `reconnect()` cannot revive a spent Peer object.
		// 44 L2: a REPLACED peer is retired before it is destroyed, so the 'disconnected'/'close'
		// its destroy emits — and anything it emits later — is ignored by its own handlers (they
		// used to act on `this.peer`, i.e. on the rebuild that replaced it). Every timer scheduled
		// for an older peer is cancelled for the same reason: a burst of failures on a dead server
		// left 0.8-8 s timers that destroyed the way-back peer before it could open.
		/** @type {WeakSet<any>} */
		const retired = new WeakSet();
		const later = (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
			const t = setTimeout(() => {
				this.recreateTimers.delete(t);
				fn();
			}, ms);
			this.recreateTimers.add(t);
		};
		const cancelTimers = () => {
			for (const t of this.recreateTimers) clearTimeout(t);
			this.recreateTimers.clear();
		};
		// 44 L2: a rebuilt link that neither opens nor fails — no 'open', no 'error', no 'close' —
		// had nothing left to retry it (invite-link-live §7 sat 45 s+ at open/disconnected/destroyed
		// all false). Give a rebuilt peer the length of a switch to open, then rebuild it again on
		// the capped schedule. Rebuilds only: the boot peer keeps its old behaviour.
		const OPEN_WATCH_MS = 10000;
		let watchAttempt = 0;
		const watchOpen = (/** @type {any} */ p) => {
			if (exportMode) return;
			const wait = Math.max(OPEN_WATCH_MS, backoffDelay(++watchAttempt, RETRY_BACKOFF) ?? 8000);
			later(() => {
				if (p !== this.peer || retired.has(p) || p.open || p.destroyed || p.disconnected) return;
				log('warn', 'net', 'signaling link never opened, rebuilding', { id: p.id, after: wait });
				recreatePeer(this.didFallback);
			}, wait);
		};
		const recreatePeer = (/** @type {boolean} */ forcePublic) => {
			cancelTimers();
			const old = this.peer;
			if (old) retired.add(old);
			// test-health-1: rebuilding the SIGNALING link must not cut the PEER links. destroy() closes
			// every DataConnection the old Peer owns (peerjs _cleanup), and an open DataConnection needs
			// no server — so a reconnect that stalled (watchOpen, 10 s after a wifi drop) used to end
			// every live conn with it and push them all into the reconnect window. disconnect() drops the
			// server socket only ("does not close any active connections"); the old Peer is retired, so
			// none of its handlers act again. Nothing open to keep -> destroy, as before.
			const keepLinks = !!old && !old.destroyed && Object.values(this.connections).some((/** @type {any} */ c) => c?.open);
			try { if (keepLinks) old.disconnect(); else old.destroy(); } catch (e) { /* already gone */ }
			// …but only the OPEN links survive: a conn still negotiating needed the old socket for its
			// answer and candidates and can never finish now — close it exactly as destroy() did, so its
			// close runs the usual paths (reconnect window / mesh restore) instead of wedging
			if (keepLinks)
				for (const c of Object.values(this.connections))
					if (c && !(/** @type {any} */ (c).open)) try { /** @type {any} */ (c).close(); } catch (e) { /* never opened */ }
			createPeerForMode(!!forcePublic);
			attachVoiceToPeer(this); // rebind the incoming-call handler to the new peer
			wire();
			watchOpen(this.peer);
		};

		// The pinned self-hosted server never opened -> rebuild against the public
		// PeerJS cloud and re-wire. Default mode only; custom/public never fall back.
		const fallbackToPublic = () => {
			this.didFallback = true;
			this.canFallback = false;
			// 41 G21: a status the user did not ask about — the notification centre, not a toast
			// (the chevron's warn dot already says it while it lasts)
			pushNotification('Your peer server is unreachable. Switched to the public PeerJS server.');
			recreatePeer(true);
		};

		// 24-D2: switch the signaling server at RUNTIME — fallbackToPublic generalised.
		// `override` is an invite pin ({forcePublic} | {custom:{host,port,path,secure}})
		// or null for "whatever Settings says" (the Apply button). Session-only, never
		// persisted (CN-3). A live mesh is LEFT first (never switch under one); the id
		// is kept (ids are per-server registrations, so the invite link the user copied
		// a minute ago still works if they come back). Resolves true once the new link
		// opens; on a server that never opens the previous override is restored AND the
		// peer is rebuilt on it, so the user is back where they were — a link-pinned
		// server must never fall back to public (CN-3), and "staying disconnected" on a
		// dead server would leave them with a reconnect loop and no way back but reload.
		const SWITCH_TIMEOUT_MS = 8000;
		/** @param {any} override @returns {Promise<boolean>} */
		this.switchServer = (override) => {
			const target = override || null;
			const label = target?.forcePublic
				? 'the public PeerJS cloud'
				: target?.custom?.host
					? target.custom.host + (target.custom.port && Number(target.custom.port) !== 443 ? ':' + target.custom.port : '')
					: 'the configured peer server';
			if (Object.keys(this.connections).length || this.openedPeers.size) this.leaveSession();
			const previous = inviteServerOverride();
			const rebuild = (/** @type {any} */ ov) => {
				applyInviteServerOverride(ov);
				this.didFallback = false;
				this.hasOpened = false;
				this.idRetries = 0;
				this.freshIds = 0;
				this.reconnectAttempts = 0;
				this.serverErrorAt = 0;
				recreatePeer(!!ov?.forcePublic);
			};
			const seq = ++this.switchSeq;
			watchAttempt = 0;
			rebuild(target);
			const pinned = !!(target && (target.forcePublic || target.custom?.host));
			return new Promise((resolve) => {
				const startedAt = Date.now();
				const tick = () => {
					// 44 L2: another switch started since — its own ticks own the outcome now
					if (seq !== this.switchSeq) {
						resolve(false);
						return;
					}
					if (this.peer?.open) {
						peers.update((value) => value);
						resolve(true);
						return;
					}
					// a network error with no fallback in play, or the clock: give up
					const failed = (this.serverErrorAt > startedAt && !this.canFallback) || Date.now() - startedAt > SWITCH_TIMEOUT_MS;
					if (!failed) {
						setTimeout(tick, 200);
						return;
					}
					if (pinned) {
						rebuild(previous);
						showToast('Could not reach ' + label + '. Back on your previous peer server.');
					} else {
						showToast('Could not reach ' + label + '. Check Settings ▸ Connection, or reload.');
					}
					peers.update((value) => value);
					resolve(false);
				};
				setTimeout(tick, 200);
			});
		};

		// 41 G21: a drop and its retries are the Connect dot's job (yellow, pulsing); past
		// GIVE_UP_ATTEMPTS the dot turns red and ONE notification-centre entry says so — once per
		// outage, never a toast (a phone tab switch drops the socket, and it used to say so three times)
		this.signalingNotified = false;
		const signalingDown = (/** @type {number} */ attempt) => {
			noteSignalingRetry(attempt);
			if (attempt >= GIVE_UP_ATTEMPTS && !this.signalingNotified) {
				this.signalingNotified = true;
				pushNotification("Can't reach the peer server. Still retrying. Peers you are connected to are unaffected; check your connection or Settings ▸ Connection.");
			}
		};

		const wire = () => {
		// 44 L2: THIS peer — every handler below acts on it, and only while it is the live one
		const p = this.peer;
		const live = () => p === this.peer && !retired.has(p);
		p.on('open', (id) => {
			if (!live()) return;
			console.log(id);
			this.hasOpened = true;
			this.registeredOn.add(this.serverKey);
			watchAttempt = 0;
			// 41 G21: no "Reconnected" toast — the dot turning back says it
			clearSignalingRetry();
			this.signalingNotified = false;
			peers.update((value) => value); // the dot reads peer.open: tick the store
			this.reconnectAttempts = 0; // a fresh/re-established server link resets the backoff
			this.signalingBackAt = Date.now();
			// test-health-1: the window's dials while the server was unreachable never left
			// (`peer.connect` is undefined with the link down) — redial NOW, not on the next
			// backoff tick, which can be the verdict-only one (a 5 s wifi drop: no dial until 7.5 s)
			// A dial still un-open at this moment was made while the link was down — its offer never
			// reached the server, yet it holds the slot until its DIAL_GRACE expires, and after a 5 s
			// drop that is past the window's last dial (net-drop HARD: the session tore down with one
			// such dial "negotiating" for 15 s). Replace it (delete first, so onConnClose ignores the
			// close of a conn we no longer hold).
			for (const peerId of this.reconnecting.keys()) {
				const stale = this.connections[peerId];
				if (stale && !stale.open) {
					delete this.connections[peerId];
					try { stale.close(); } catch (e) { /* never opened */ }
				}
				this.reconnectDial(peerId);
			}
			if (this.updateIdFn) this.updateIdFn(id);
			// fix-agenttest 6: the session this tab was in before its reload, dialled like an invite
			const rejoinHost = this.rejoinHost;
			this.rejoinHost = null;
			if (rejoinHost) later(() => settleRejoin('failed'), REJOIN_DIAL_MS);
			if (!rejoinHost && !window.location.hash.slice(1)) return;
			// a returning guest that holds its host's secret PROVES its way back (relinkHost); one with
			// no secret (an older host gave none) dials as it always has
			if (rejoinHost && this.rj.hostSecret(rejoinHost)) {
				// 71 TR4: with Hide my IP on, the boot dial waits for the relay credential like any first dial
				if (get(hideMyIp)) whenRelayReady(p).then(() => this.relinkHost(rejoinHost, 'reload'));
				else this.relinkHost(rejoinHost, 'reload');
				return;
			}
			// 55: `#<id>&agent…` — the id is everything before the first `&` (parseInviteHash)
			let connect = rejoinHost ?? parseInviteHash(window.location.hash).peerId.toLocaleLowerCase()
			if (!connect) return;
			// Whitelist connection by adding to userdata
			let data = [connect, '', '']
			users.push(data);
			userdata.set(users);
			userdata.update((value) => value);
			// // Add peer to pending approvals
			let waiting = get(waitingForApproval);
			waiting.push([connect, 'pending']);
			waitingForApproval.set(waiting);
			waitingForApproval.update((value) => value);
			// // Initiate connection request to peer and await approval
			// 71 TR4: with Hide my IP on, this first dial waits for the plugin's relay credential
			if (get(hideMyIp)) whenRelayReady(p).then(() => this.connectToPeer(connect, true));
			else this.connectToPeer(connect, true);
			// 55: the invite key in the hash is consumed whatever was dialled (a rejoin leaves an empty hash alone)
			if (!rejoinHost || window.location.hash.slice(1)) window.location.hash = '';
		});

		// 27-F: a closed Peer is SPENT — `reconnect()` does nothing for it, which is why
		// this used to be a dead end with only a page reload out of it. Rebuild on the
		// SAME id (an id is a per-server registration, so the invite link a user copied
		// a minute ago still works when the link comes back).
		p.on('close', () => {
			if (!live()) return;
			log('error', 'net', 'signaling server closed');
			this.reconnectAttempts++;
			const delay = backoffDelay(this.reconnectAttempts, RETRY_BACKOFF) ?? 8000;
			signalingDown(this.reconnectAttempts);
			later(() => { if (live() && !p.open) recreatePeer(this.didFallback); }, delay);
		});

		// 27-F (audit H2): THE RETRY NEVER GIVES UP. It used to stop after five attempts
		// (~20 s) and tell the user to reload — but a reload drops every live
		// DataConnection AND the invite id, while the thing that failed is usually a lid
		// closing, a phone locking or a wifi hop. What protects the server is the CAPPED
		// interval (plus jitter, so N tabs dropped by one hop do not return in lockstep);
		// the attempt COUNT protected nobody. One toast on the way in, a CHIP for the
		// live state — an unbounded retry that toasts per attempt is spam.
		this.reconnectAttempts = 0;
		p.on('disconnected', () => {
			if (!live()) return;
			log('warn', 'net', 'signaling server disconnected');
			if (p.destroyed) return;
			this.reconnectAttempts++;
			const delay = backoffDelay(this.reconnectAttempts, RETRY_BACKOFF) ?? 8000;
			signalingDown(this.reconnectAttempts);
			later(() => {
				if (!live() || p.destroyed || !p.disconnected) return;
				p.reconnect();
				watchOpen(p); // a reconnect can stall exactly like a rebuild
			}, delay);
		});
		p.on('error', (err) => {
			if (!live()) return;
			log('error', 'net', 'peer error', { type: err?.type, error: String(err) });
			// Pinned self-hosted server never opened -> retry on the public cloud
			// (default mode only; custom/public keep canFallback false).
			if (!this.hasOpened && this.canFallback && !this.didFallback &&
				['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
				fallbackToPublic();
				return;
			}
			// 24-D2: a runtime switch waiting on `open` reads this to fail fast
			if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) this.serverErrorAt = Date.now();
			// B5: session ids are 5 hex chars = 20 bits, so a birthday collision is
			// likely well before a million concurrent sessions (~1k live ids gives a
			// ~40% chance of one). The id is generated fresh on every page load and
			// never persisted, so nothing is pinned to it before the link opens —
			// take a new one instead of making the user reload. Lengthening the id
			// was assumed to be a compat break; it isn't, but it also isn't needed.
			// 27-F: the SAME collision, met on a REBUILD. The branch below only covers the
			// first open, so a peer rebuilt after a close — while the server still holds the
			// old registration for a moment — fell through to "please reload", which is the
			// dead end this phase exists to remove. Wait out the registration and rebuild.
			// 44 L2: "ours" is decided by the SERVER this id opened on, not by `hasOpened` (see
			// registeredOn). Once the waits are spent, a fresh id beats "please reload".
			// fix-agenttest 6: so is the id a rejoin brought back from before the reload
			const ownHeld = this.registeredOn.has(this.serverKey) || !!this.rejoinHost || this.rj.hasReturning();
			if (err.type === 'unavailable-id' && ownHeld && this.idRetries < 3) {
				this.idRetries++;
				const wait = backoffDelay(this.idRetries, RETRY_BACKOFF) ?? 8000;
				log('warn', 'net', 'id still held by the old registration, rebuilding', { wait });
				noteSignalingRetry(this.idRetries);
				later(() => { if (live() && !p.open) recreatePeer(this.didFallback); }, wait);
				return;
			}
			if (err.type === 'unavailable-id' && this.freshIds < 3) {
				this.freshIds++;
				this.idRetries++;
				this.registeredOn.clear(); // a fresh id is registered nowhere yet
				this.myId = createPeer();
				if (this.rejoinHost) { this.rejoinHost = null; settleRejoin('failed'); } // the host would not know a new id
				log('warn', 'net', 'session id collided, retrying', { id: this.myId });
				recreatePeer(this.didFallback);
				return;
			}
			if (err.type === 'peer-unavailable') {
				// 27-E: end the request this names. The pill used to sit on "Requesting"
				// beside this very toast, and the optimistic whitelist row never went away.
				const id = unavailablePeerId(err.message);
				// a relink to a host that is not (yet) back on the server: the waiting dials try again later
				if (id && this.rj.claiming(id)) {
					this.rj.cancel(id);
					const stale = this.connections[id];
					if (stale && !stale.open) {
						delete this.connections[id];
						try { stale.close(); } catch (e) { /* never opened */ }
					}
					if (this.hostAway?.id === id) {
						this.nextHostDial();
						return;
					}
					this.rj.forget(id);
					userdata.set(/** @type {any} */ (get(userdata)).filter((/** @type {any} */ u) => u[0] !== id));
				}
				settleRejoin('failed'); // fix-agenttest 6: the only dial a pending rejoin has is to its host
				// 25-F: a refusal to somebody who already gave up and left is not news
				if (id && this.refusalDials.has(id)) return;
				// F-3: a REDIAL of a peer that dropped — the server no longer holds them. Not
				// news either; a few answers in a row mean they are gone, so stop waiting.
				if (id && this.reconnecting.has(id)) {
					this.noteUnavailable(id);
					return;
				}
				if (id) import('$lib/peerApproval').then((m) => m.abandonOutboundRequest(id)).catch(() => {});
				showToast('Peer is unreachable. Check the ID and ask them to stay online.');
			} else if (err.type === 'unavailable-id') {
				showToast('Your session ID is already in use. Please reload the page.', undefined, { play: 'wifi-off' });
			} else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
				// 41 G21: no toast — a link that was up retries through 'disconnected'/'close' (the
				// dot pulses); one that NEVER opened has nothing else to say it, so it is failed
				if (!this.hasOpened) signalingDown(Math.max(GIVE_UP_ATTEMPTS, get(signalingRetry).attempt || 0));
			} else if (quietPeerError(err.type, { lastLeaveAt: this.lastLeaveAt, reconnecting: this.reconnecting.size, now: Date.now() })) {
				// F-3: the tail of a leave or a drop (late candidates for a closed link) — the
				// leave itself is what the user hears about
				log('info', 'net', 'peer error during a leave, not shown', { type: err.type });
			} else {
				showToast('Connection error: ' + err.type, undefined, { play: 'wifi-off' });
			}
		});

		p.on('connection', handleConnection.bind(this));
		};

		/** 61 G3: set once localLink.js has loaded in a bot frame @type {((id: string) => any) | null} */
		this.botPeerFactory = null;
		createPeerForMode(false);
		// 71 TR4: the Settings switch reaches the Peer at once; later connections use it
		hideMyIp.subscribe((on) => applyHideMyIp(this.peer, on));
		initVoiceChat(this);
		wire();
		// 61 G3: a bot frame swaps its offline boot Peer for the local link's once the transport is here;
		// the rebuilt Peer opens when the hub accepts its id, and the invite hash dials the host as usual
		if (botFrame && !exportMode) {
			const bot = botFrame;
			Promise.all([import('./testPlayers/localLink.js'), import('./testPlayers/bot.js')])
				.then(([m, b]) => {
					this.botPeerFactory = (/** @type {string} */ id) => m.createBotPeer(id, { test: bot.test });
					recreatePeer(false);
					b.startBot(bot);
				})
				.catch((e) => log('error', 'net', 'test-player link failed to load', { error: String(e) }));
		}

		// Courtesy goodbye on tab close / refresh (best-effort). Without it,
		// peers treat the close as a transient drop and spend the whole backoff
		// window redialing — and if the leaver's page is still open (leaveSession
		// keeps the peer registration so the invite id stays valid), every redial
		// would land there as a fresh approval request.
		if (typeof window !== 'undefined') {
			window.addEventListener('pagehide', () => {
				// fix-agenttest 6: joined as a guest → remember the session for a reload (rejoin.js);
				// `unload` tells the host this goodbye may come back on the same id
				const host = get(sessionHost);
				const joined = host && this.openedPeers.has(host) ? host : null;
				rememberRejoin(this.peer?.id, joined, Date.now(), joined ? this.rj.hostSecret(joined) : null);
				// hosting: our id and the secret of every guest still linked, so they can come back to us
				rememberHostRejoin(this.peer?.id, host ? {} : this.rj.hostRecord(this.openedPeers));
				try { this.broadcast({ type: 'disconnected', peerId: this.peer.id, unload: true }); } catch (e) { /* going down anyway */ }
			});
			// 27-F: the two events that mean "there is a point in trying NOW" — a wifi hop
			// ends as `online`, a lid or a phone lock ends as `visible`. Both RESET the
			// schedule: the wait is there to be kind to a server that is down, not to a
			// link that has just come back.
			const retryNow = () => {
				if (!this.peer || this.peer.open) return;
				this.reconnectAttempts = 0;
				if (this.peer.destroyed) recreatePeer(this.didFallback);
				else if (this.peer.disconnected) this.peer.reconnect();
			};
			window.addEventListener('online', retryNow);
			document.addEventListener('visibilitychange', () => {
				// fix-agenttest 4: tell the peers BEFORE the tab is throttled, so they hold the link
				try { this.broadcast({ type: 'linkaway', hidden: document.hidden }); } catch (e) { /* no peers yet */ }
				if (!document.hidden) retryNow();
			});
			// host-away-followups: a FROZEN page (the browser stops its JS; a phone after an app switch) is away too, and
			// says so on its way down (the kit authority stands aside on it); `resume` says where it stands now
			document.addEventListener('freeze', () => {
				try { this.broadcast({ type: 'linkaway', hidden: true }); } catch (e) { /* no peers yet */ }
			});
			document.addEventListener('resume', () => {
				try { this.broadcast({ type: 'linkaway', hidden: document.hidden }); } catch (e) { /* no peers yet */ }
			});
		}

		// Wire the message dispatcher onto a connection. Historically only INBOUND
		// conns listened for data; with the adopted-inbound channel (see below) a
		// peer may send back over OUR outgoing conn, so those wire it too (P-A).
		this.wireData = handleData.bind(this);

		/** @this {any} @param {any} conn */
		function handleConnection(conn) {

			// 101 F1: A PROTOCOL REFUSAL DIAL — the far side speaks another session protocol and said so
			// in the metadata of a short dial (no data channel ever opens on a refused link). Read FIRST:
			// it also carries `joinresult: 'denied'`, which is what a build before this one understands.
			const refuseMeta = conn?.metadata?.refuse;
			if (refuseMeta && typeof refuseMeta === 'object') {
				const said = { type: 'refuse', reason: refuseMeta.reason, need: refuseMeta.need };
				// only an answer to a link WE asked for counts (a join request or a dial of ours); anything else is noise
				if (isRefuseMessage(said) && said.need !== WIRE_PROTO && this.protoAsked(conn.peer)) this.refuseProto(conn.peer, said.need, null, { told: true });
				else noteWireDrop(conn.peer, 'proto', 'refuse-dial');
				try { conn.close(); } catch {}
				return;
			}

			// 25-F: A REFUSAL DIAL. Its metadata IS the answer, so it is read here, before
			// anything below can treat an incoming conn from the host as the approval it
			// used to mean. Never whitelisted, never adopted, never wired — closed at once.
			if (isRefusal(conn?.metadata?.joinresult)) {
				const ended = applyJoinRefusal(conn.peer, conn.metadata.joinresult, conn.metadata.why);
				log('info', 'net', 'join refused', { peer: conn.peer, result: conn.metadata.joinresult, ended });
				try { conn.close(); } catch {}
				return;
			}

			// 101 F1: THE PROTOCOL CHECK, before anything below can whitelist, card or wire this conn.
			// Same protocol = everything below exactly as before. Different (or unreadable) = refused
			// here: the dialer hears it through a refusal dial (`jr` dials) and no data channel opens.
			// The host decides for a joiner; a mesh-fill dial meets the same rule at every peer.
			const theirProto = protoOf(conn?.metadata?.proto);
			if (protoVerdict(theirProto) !== 'ok') {
				log('info', 'net', 'protocol mismatch, refused', { peer: conn.peer, theirs: theirProto, mine: WIRE_PROTO });
				const hears = !!conn?.metadata?.jr;
				try { conn.close(); } catch {}
				// a blocked peer is refused as blocked (below), and a protocol that is not a number is closed quietly
				if (isBlocked(conn.peer)) {
					if (hears) this.sendJoinResult(conn.peer, 'removed', undefined, 'auto');
					return;
				}
				if (!Number.isInteger(theirProto)) {
					noteWireDrop(conn.peer, 'proto', 'dial');
					return;
				}
				this.refuseProto(conn.peer, theirProto, null, { dial: hears, unasked: !this.protoAsked(conn.peer) });
				return;
			}
			/** @type {any} */ (conn).__proto = theirProto;
			/** @type {any} */ (conn).__protoOk = true;
			this.peerProto.set(conn.peer, theirProto);
			setPeerFeatures(conn.peer, conn?.metadata?.features);
			this.prunePeerProto();
			// a peer we refused is back on our protocol (it reloaded): the refusal is history
			if (this.protoRefused.delete(conn.peer)) clearOlderPeer(conn.peer);

			// 55 A9: a peer REMOVED AND BLOCKED from this session. Refused before anything
			// below can whitelist it (an auth provider's auto-admit included), and told so when
			// its dial can hear a join result — "You were removed from this session".
			if (isBlocked(conn.peer)) {
				log('info', 'net', 'blocked peer refused', { peer: conn.peer });
				if (conn?.metadata?.jr) this.sendJoinResult(conn.peer, 'removed', undefined, 'auto');
				try { conn.close(); } catch {}
				return;
			}

			// our host's id while its page is away: between our own dials nothing on that id is let in (a
			// link from it is only taken while one of our dials is proving itself, and that link proves too)
			if (this.hostAway?.id === conn.peer && !this.rj.pending(conn.peer)) {
				/** @type {any} */ (conn).__rjRefused = true;
				try { conn.close(); } catch (e) { /* not open yet */ }
				return;
			}

			// A DIAL THAT SAYS IT COMES BACK (a guest after its reload, or after ours) is let in again
			// without a card ONLY once it has proven it holds the secret we gave it, on this link, before
			// anything crosses it either way. The secret is taken once; a dial that cannot prove it is a
			// stranger and goes the ordinary way below, with nothing different for it to read.
			if (!conn.__rjDone) {
				/** @type {any} */ (conn).__rjDone = true;
				if (conn?.metadata?.rj === 1 && !get(sessionHost)) this.rj.supersede(conn.peer);
				const back = conn?.metadata?.rj === 1 && !get(sessionHost) && myKind() !== 'agent' && !this.removedPeers.has(conn.peer)
					? this.rj.takeReturning(conn.peer)
					: null;
				if (conn?.metadata?.rj === 1) log('info', 'net', 'a dial says it comes back', { peer: conn.peer, held: !!back, hosting: !get(sessionHost) });
				if (back && !roomIsFull(this) && !isHeldOut(conn.peer)) {
					const again = () => handleConnection.call(this, conn);
					this.rj.begin(conn.peer, 'host', back.s, {
						onOk: () => {
							this.rj.putBack(conn.peer, false); // proven: spent (a fresh one is issued on the greeting)
							/** @type {any} */ (conn).__rjOk = back;
							again();
						},
						onFail: () => {
							this.rj.putBack(conn.peer);
							if (conn.open === false) {
								// never opened (or gone): nothing more is read from it
								/** @type {any} */ (conn).__rjRefused = true;
								try { conn.close(); } catch (e) { /* not open */ }
								return;
							}
							again();
						}
					}, HOST_OPEN_MS);
					conn.on('open', () => this.rj.opened(conn, () => {}));
					conn.on('close', () => this.rj.closed(conn));
					this.wireData(conn);
					if (conn.open) this.rj.opened(conn, () => {});
					return;
				}
			}

			// Update approval status on expected connections
			let waiting = get(waitingForApproval);
			waiting.forEach(element => {
				if(element[0] === conn.peer) {
					// 27-E (audit M10): the row is REMOVED on approval, not mutated in place
					// with a discarded filter — the old shape grew one dead row per join for
					// the tab's lifetime, and mutating a store's array in place is how the
					// next reader gets a value nobody published.
					clearApprovalStarted(conn.peer);
					waitingForApproval.set(get(waitingForApproval).filter((/** @type {any} */ w) => w[0] !== conn.peer));
					element[1] = 'approved';

					// CN: OUR outbound request was approved — that peer is the session
					// host (first approval wins; null while hosting ourselves).
					if (!get(sessionHost)) sessionHost.set(conn.peer);
					this.approvedBy.add(conn.peer);
					confirmRosterRows(conn.peer); // 80a R1
					// Our own guests ask that peer too, and it decides: it approved us, not them.
					this.announceJoinedHost(conn.peer, undefined, conn);
					settleRejoin('joined'); // fix-agenttest 6: no-op unless this was the reload's dial

					// Show approved toast message
					// 55 A4: an invite's dial-back says the role it carried — no approval happened
					const invited = conn?.metadata?.invited;
					// the host's roster name when its row is here, the short id only as the fallback
					const hostLabel = (/** @type {any[]} */ (get(userdata)) ?? []).find((/** @type {any} */ u) => Array.isArray(u) && u[0] === element[0])?.[1]?.toString().trim() || String(element[0]).slice(0, 6).toUpperCase();
					if (invited || dialingWithInvite(conn.peer)) {
						showToast('Joined ' + hostLabel + "'s session by invite" + (invited === 'edit' ? '. You can edit.' : invited === 'view' ? '. View-only.' : '.'));
					} else
					// with roles active (cloud), joiners default to view-only — say so + link docs
					if (get(rolesInfo)) {
						showToast(hostLabel + ' approved your request. You joined with view-only access. An admin can grant edit access.', [{ label: 'Read more', action: () => { try { window.open('https://docs.theprototype.app', '_blank'); } catch {} } }]);
					} else {
						showToast(hostLabel + ' has approved your connection request.');
					}
					// waitingForApproval.set(waiting);
					// waitingForApproval.update((value) => value);
				}
			})
			//Trigger reactivity to hide connnection request toast
			waitingForApproval.update((value) => value);

			// This block prevents unauthorized peers from accessing data
			const users = get(userdata);
			let found = users.some(element => element[0] === conn.peer);

			// M1b (open-core): a cloud auth provider may pre-approve a known /
			// authenticated peer, skipping the manual Approve. Default — no provider
			// — keeps the whitelist + approval flow byte-identical.
			/** 29: the approval card's plugin label ("Ada wants to join Amber Mesa") */
			let knockLabel = '';
			// 55 A4: what the dial says it is — self-declared, so it decides intent and what the
			// host SEES (the robot on the card), never what anybody may do
			let dialKind = conn?.metadata?.kind === 'agent' ? 'agent' : undefined;
			if (dialKind) noteDialKind(conn.peer, dialKind);
			// 55 owner finding 1(a): an AGENT page is never anybody's host — nothing auto-admits through it
			// (no invite check, no plugin admit). A mesh dial that beat the roster takes the ordinary card
			// path and is let in when the host's roster names it, as on any page.
			const agentPage = myKind() === 'agent';
			if (!found) {
				const auth = agentPage ? null : getAuthProvider();
				try {
					// 55 A4: AN INVITE FIRST. The proof is checked here, by the one peer holding the
					// key, before any plugin is asked: a valid one admits with the role the link
					// carries (the cloud roles plugin grants it from `inviteGrantFor`); an invalid one
					// is NEVER auto-admitted — the normal card, saying why, and the host decides.
					const inviteMeta = conn?.metadata?.invite;
					/** @type {any} */
					let invite = null;
					if (inviteMeta !== undefined && !agentPage) {
						invite = verifyInviteDial(conn.peer, inviteMeta, this.peer.id, { kind: dialKind });
						log('info', 'net', 'invite dial', { peer: conn.peer, ok: invite.ok, reason: invite.ok ? undefined : invite.reason });
					}
					// a peer that came in by an AGENT invite is an agent whatever its dial says: the invite
					// record is this host's own, the dial's kind is only the dialer's claim
					if (!dialKind && isAgentPeer(conn.peer)) dialKind = 'agent';
					// 29 (rooms access): a provider with `decide(peerId, cloudMeta)` answers
					// 'admit' | 'deny' | {label} (knock). 'deny' refuses with no card — told to a
					// joiner that can hear it. Without `decide`, `authorize` as before.
					const cloudMeta = conn?.metadata?.cloud ?? null;
					// F-5: someone the host removed stays out (the setting would just let them back,
					// and so would an invite: a removal outranks the link they arrived with)
					if (this.removedPeers.has(conn.peer)) {
						if (conn?.metadata?.jr) this.sendJoinResult(conn.peer, 'denied', undefined, 'auto');
						conn.close();
						return;
					}
					// fix-agenttest 6: a guest that came back (its reload, or ours) and PROVED it on this link
					// (the relink above) — re-admitted as the auto-approve below does, no new card, with the
					// role an invite gave it
					const proven = /** @type {any} */ (conn).__rjOk;
					/** @type {any} */ (conn).__rjOk = undefined;
					if (proven && !roomIsFull(this) && !isHeldOut(conn.peer)) {
						found = true;
						this.cameBack.add(conn.peer);
						if (proven.role) this.invitedRoles.set(conn.peer, proven.role);
						const roster = /** @type {any[]} */ (get(userdata));
						if (!roster.some((/** @type {any} */ e) => e[0] === conn.peer))
							// 55 A7: an agent's row keeps saying so (slot 6), so no avatar is built
							userdata.set(/** @type {any} */ ([...roster, dialKind ? [conn.peer, '', '', null, null, null, { kind: dialKind }] : [conn.peer, '', '']]));
						// the HOST answers as an approval (roster + dial-back); a fellow guest just takes the
						// mesh link, as it would with the host's roster already in hand
						if (!get(sessionHost)) {
							this.send({ type: 'userdata', userdata: get(userdata) });
							this.approveDialBack(conn.peer);
						}
						log('info', 'net', 'a guest proved it is back, re-admitted', { peer: conn.peer });
					}
					// 61 G3: a bot this tab started, over its local link — admitted with no card and no toast
					const testBot = !found && !!testSeams.botAdmit?.(conn);
					// 71 AS4: an invite that did not check out is NEVER a card any more — it is counted in the
					// collapsed "N failed invite joins" row (the 12-card cap is for real requests). Paused or
					// re-joining too fast: the joiner is told why. The joiner of a failed proof keeps waiting,
					// and the host may still let them in from the row's Review.
					if (!found && !testBot && invite && !invite.ok) {
						const hears = !!conn?.metadata?.jr;
						if (invite.reason === 'paused' || invite.reason === 'slow') {
							if (hears) this.sendJoinResult(conn.peer, 'denied', { why: 'invite-' + invite.reason }, 'auto');
						}
						if (invite.justPaused) showToast(pauseToastText(invite.inWindow), [{ label: 'Resume now', action: resumeInviteJoins }]);
						conn.close();
						return;
					}
					const verdict = found
						? undefined
						: testBot
							? 'admit'
						: invite
							? invite.ok ? 'admit' : { label: knockLabel }
							: auth && typeof auth.decide === 'function' ? auth.decide(conn.peer, cloudMeta, { kind: dialKind }) : undefined;
					if (verdict === 'deny') {
						if (conn?.metadata?.jr) this.sendJoinResult(conn.peer, 'denied', undefined, 'auto');
						conn.close();
						return;
					}
					if (verdict && typeof verdict === 'object' && verdict.label) knockLabel = String(verdict.label).slice(0, 120);
					let authorized =
						!found &&
						(verdict !== undefined
							? verdict === 'admit'
							: !!auth && typeof auth.authorize === 'function' && auth.authorize(conn.peer));
					// 55 A4: AGENTS NEVER RIDE THE GUEST AUTO-ADMIT. A plugin's admit (guests join
					// automatically, a room code) becomes the card for a dial that says it is an agent,
					// unless the host ticked "Let AI agents join as guests". Only an invite skips it.
					if (authorized && !invite && dialKind === 'agent' && !get(agentsAsGuests)) {
						authorized = false;
						knockLabel = knockLabel || 'An AI agent wants to join (guests join automatically, but AI agents ask first)';
					}
					// 71 AS3: "Require approval to join" (this session) — nothing joins by itself, a working invite
					// included: the card, saying why. A bot this tab started is the tab's own and still admits.
					if (authorized && !testBot && get(requireApproval)) {
						authorized = false;
						knockLabel = invite?.ok ? 'Has a working invite link. You asked to approve everyone who joins' : knockLabel || 'You asked to approve everyone who joins';
					}
					if (authorized) {
						// the OSS build has no roles: an invite simply admits, and everyone edits
						if (invite?.ok) this.invitedRoles.set(conn.peer, get(rolesInfo) ? invite.role : 'edit');
						noteJoinedVia(conn.peer, invite?.ok ? 'invite' : 'guest');
					}
					if (authorized && roomIsFull(this) && conn?.metadata?.jr) {
						// 25-F: a plugin would let them in, but the mesh cannot take one more —
						// say so rather than auto-approving past the hard cap
						this.sendJoinResult(conn.peer, 'full', undefined, 'auto');
						conn.close();
						return;
					} else if (authorized) {
						found = true;
						// AUTO-APPROVE == the manual Approve: whitelist the peer, broadcast the
						// roster, and DIAL BACK. The joiner only leaves its "waiting for
						// approval" state on an INCOMING connection from us, so without the
						// dial-back it waits forever (the autoaccept join bug).
						const roster = /** @type {any[]} */ (get(userdata));
						if (!roster.some((/** @type {any} */ e) => e[0] === conn.peer)) {
							// 55 A7: an agent's row says so from the start (slot 6), so no avatar is built
							roster.push(dialKind ? [conn.peer, '', '', null, null, null, { kind: dialKind }] : [conn.peer, '', '']);
							userdata.set(roster);
						}
						get(peers).send({ type: 'userdata', userdata: get(userdata) });
						this.approveDialBack(conn.peer);
						if (!testBot) this.announceAutoAdmit(conn.peer, auth, cloudMeta, invite?.ok ? invite.role : undefined);
					}
				} catch (e) {
					console.error('cloud auth provider threw:', e);
				}
			}

			if (!found) {
				// If peer is not found, add it to the pending approvals
				var approvals = get(pendingApprovals);
				// 25-F: remember whether this dial can HEAR a refusal (see denyPeer). A re-dial
				// refreshes the answer on the card that is already there.
				const hearsNo = !!conn?.metadata?.jr;
				const known = approvals.find(toast => toast.peerId === conn.peer);
				if (known && (known.hearsNo !== hearsNo || (knockLabel && known.label !== knockLabel) || (dialKind && known.kind !== dialKind))) {
					pendingApprovals.set(/** @type {any} */ (approvals.map((/** @type {any} */ a) => (a.peerId === conn.peer ? { ...a, hearsNo, ...(knockLabel ? { label: knockLabel } : {}), ...(dialKind ? { kind: dialKind } : {}) } : a))));
				}
				if (!known) {
					// 55 A4: the card carries the dial's kind (the robot badge)
					/** @type {any} */
					const card = knockLabel ? { peerId: conn.peer, hearsNo, label: knockLabel } : { peerId: conn.peer, hearsNo };
					if (dialKind) card.kind = dialKind;
					approvals.push(card);
					// 27-E: stamp the SAME clock the joiner's countdown uses, so the card's
					// age and their pill agree; and BOUND the queue — a host who walked away
					// used to collect a card per dial with nothing dropping them (audit H3).
					noteApprovalStarted(conn.peer);
					pendingApprovals.set(boundApprovals(approvals));
					log('info', 'net', 'a join request is waiting for an answer', { peer: conn.peer, inRoster: /** @type {any[]} */ (get(userdata)).some((/** @type {any} */ u) => u[0] === conn.peer), linked: !!this.connections[conn.peer]?.open, back: conn?.metadata?.rj === 1 });
				}
				conn.close();
			}

			// test-health-1: an inbound redial from a peer we are waiting for is a heal in progress
			if (this.reconnecting.has(conn.peer)) {
				/** @type {any} */ (conn).__dialedAt = Date.now();
				this.inboundDials.set(conn.peer, conn);
			}

			// ADOPT an open inbound conn as our send channel when our outgoing one
			// is dead (P-A find): the host closes the joiner's original conn before
			// approving, the close is often never signaled, and the fresh reopen can
			// wedge mid-ICE — leaving the JOINER unable to send ANYTHING to the host.
			// DataConnections are bidirectional, and this one is provably alive.
			conn.on('close', () => this.rj.closed(conn));
			const adoptOpen = () => this.rj.opened(conn, () => {
				if (conn.open === false) return;
				const existing = this.connections[conn.peer];
				if (existing?.open) return; // stable outgoing conn stays preferred
				log('warn', 'net', 'adopting inbound connection as the send channel', { peer: conn.peer });
				if (existing) { try { existing.close(); } catch {} }
				this.connections[conn.peer] = conn;
				conn.on('close', () => this.onConnClose(conn.peer, conn));
				this.openedPeers.add(conn.peer);
				markPeerJoined(conn.peer);
				peers.update((value) => value);
				// the adopted conn stands in for OUR dead outgoing dial, so it asks
				// for full state only when that dial would have: a join/approve
				// relationship, or a reconnect resyncing what the blip dropped. A
				// mesh-fill adoption asking a JOINER for its objects was pure
				// duplication — and could pop a bogus share-or-stash prompt (B5).
				const healing = this.reconnecting.has(conn.peer);
				const wantState = this.wantsStateFrom.has(conn.peer) || healing;
				this.sendHandshake(conn, conn.peer, wantState, this.peer.id, { heal: healing });
			});
			// a relinked dial is admitted only once it proved itself, by which time it is already open
			if (conn.open) adoptOpen();
			else conn.on('open', adoptOpen);

			this.wireData(conn);
		}

		/** @this {any} @param {any} conn */
		function handleData(conn) {
			// one dispatcher per conn: a relink wires its link before it is admitted, and the admission
			// that follows must not wire it twice
			if (conn.__tpWired) return;
			conn.__tpWired = true;
			// 27-A: a conn reports its OWN failures now. eventemitter3 swallows an 'error'
			// nobody listens for, so a send to a half-open conn and a failed negotiation were
			// both invisible. This is the one function every creation site already calls —
			// the four dials and the adopted inbound conn — so one listener pair covers all.
			conn.on('error', (/** @type {any} */ err) => noteWireError(conn.peer, 'conn-error', err?.type ?? err));
			// 80a D1: THE per-connection half of the draft gate. Handshake replies and direct answers call
			// `conn.send` without passing `broadcast`; this one function sees every conn, so nothing that
			// names a draft reaches any of them whichever path sent it.
			if (!conn.__tpDraftGate && typeof conn.send === 'function') {
				conn.__tpDraftGate = true;
				const rawSend = conn.send.bind(conn);
				conn.send = (/** @type {any} */ data, /** @type {any[]} */ ...rest) => {
					// a link still proving itself carries the exchange and nothing else
					if (this.rj.pending(conn.peer) && !PROOF_TYPES.has(data?.type)) return;
					const out = gateDraftsOutbound(data);
					if (out === null) return;
					// fix-autosave-stamp: an object element never carries runtime scratch `__` keys
					// (userDataKeys.js) — the belt under every `element: x.toJSON()` send, broadcast or reply
					return rawSend(scrubOutbound(out), ...rest);
				};
			}
			// F-3: a peer that died without closing its channel (a killed process, a crashed tab)
			// leaves the conn "open" — a ghost in Users. Two watches close it ourselves, and the
			// close runs the ordinary reconnect window, which redials a live peer and drops a gone
			// one: ICE held `disconnected` past the grace (ICE took ~15 s to say so in the crash
			// probe), and the selected pair's consent checks going unanswered (peerDrop.linkSilence).
			/** @type {ReturnType<typeof setTimeout> | null} */
			let iceDropTimer = null;
			/** @type {ReturnType<typeof setInterval> | null} */
			let silenceTimer = null;
			const closeSilent = (/** @type {string} */ why) => {
				if (!conn.open) return;
				// fix-agenttest 4: a peer that told us its page went hidden (a phone in the background)
				// keeps its link through the grace; the poll comes back and closes it after that
				if (!silenceCloseAllowed(this.awayPeers.get(conn.peer), Date.now())) return;
				log('warn', 'net', 'link silent, closing it so the peer is redialled or dropped', { peer: conn.peer, why });
				this.silentDrops.add(conn.peer);
				try { conn.close(); } catch (e) { /* already dead */ }
			};
			conn.on('iceStateChanged', (/** @type {any} */ state) => {
				if (state === 'failed' || state === 'closed') noteWireError(conn.peer, 'ice-' + state);
				if (state === 'disconnected') {
					if (iceDropTimer) clearTimeout(iceDropTimer);
					iceDropTimer = setTimeout(() => {
						iceDropTimer = null;
						if (conn.peerConnection?.iceConnectionState === 'disconnected') closeSilent('ice-disconnected');
					}, ICE_DROP_GRACE_MS);
				} else if (iceDropTimer) {
					clearTimeout(iceDropTimer);
					iceDropTimer = null;
				}
			});
			const watchSilence = () => {
				if (silenceTimer) return;
				/** @type {any} */
				let seen = null;
				silenceTimer = setInterval(async () => {
					const pc = conn.peerConnection;
					if (!conn.open || !pc || typeof pc.getStats !== 'function') return;
					try {
						const verdict = linkSilence(seen, consentCounters(await pc.getStats()), Date.now());
						seen = verdict.state;
						if (verdict.silent) closeSilent('consent-unanswered');
					} catch (e) { /* stats unavailable: the ICE watch still stands */ }
				}, LINK_POLL_MS);
			};
			if (conn.open) watchSilence();
			conn.on('open', watchSilence);
			// 101 F4: the wire bytes of the reliable channel, every chunk, for the per-peer bytes budget.
			// A listener BESIDE peerjs's own (it decodes; this only counts). peerjs also wires any LATER
			// in-band channel the far side opens on the same connection into this conn's `data`, so every
			// channel announced on the RTCPeerConnection is metered too (the fast channel is negotiated:
			// it never fires `datachannel` and is metered by its own receive).
			/** @type {WeakSet<any>} */
			const metered = new WeakSet();
			const meterChannel = (/** @type {any} */ dc) => {
				if (!dc || metered.has(dc) || typeof dc.addEventListener !== 'function') return;
				metered.add(dc);
				dc.addEventListener('message', (/** @type {MessageEvent} */ e) => {
					const d = /** @type {any} */ (e.data);
					this.inboundBudget.noteBytes(conn.peer, typeof d === 'string' ? d.length : (d?.byteLength ?? d?.size ?? 0));
				});
			};
			const meterBytes = () => {
				meterChannel(conn.dataChannel);
				const pc = conn.peerConnection;
				if (pc && !conn.__tpMetered && typeof pc.addEventListener === 'function') {
					conn.__tpMetered = true;
					pc.addEventListener('datachannel', (/** @type {RTCDataChannelEvent} */ e) => meterChannel(e.channel));
				}
			};
			// now (an outgoing conn already has its channel and RTCPeerConnection) and again on open
			meterBytes();
			conn.on('open', meterBytes);
			conn.on('close', () => {
				if (iceDropTimer) clearTimeout(iceDropTimer);
				if (silenceTimer) clearInterval(silenceTimer);
				silenceTimer = null;
			});
			// The dispatch chain itself, called from the guarded handler below. Naming it is
			// what lets a try/catch wrap 440 lines without re-indenting any of them.
			const dispatch = (/** @type {any} */ data) => {
				// 80a K6: when we last heard this peer (a heal dates its lost claims no further back; lockHeld.raceFloor)
				if (data?.type !== 'relink') noteHeard(conn.peer);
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
				if (data && !peerFacts.answersPull(data.type) && !this.answersReturnedHost(conn.peer, data)) {
					// it sends nothing back, and still takes what its own host removed while the link was away
					if (data.type === 'getobjects' && data.known && get(sessionHost) === conn.peer)
						applyAskKnown(conn.peer, { known: { g: data.known.g }, remove: this.healRemover(conn, dispatch) });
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
					heal: (peerId, uuid, flow) => this.healLockedEdit(peerId, uuid, flow, conn),
					conn
				})) return;
				// a page back from a reload restores its older copy and sends what it does not hold: an object removed
				// here since then is not taken back, and its removal is said again (staleRecreate)
				if (this.staleRecreate(conn.peer, data)) return;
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
				// 2.0 NET-01: one applier per registered type (APPLY, above the class; the rows are in wire/registry.js)
				const apply = Object.prototype.hasOwnProperty.call(APPLY, data.type) ? APPLY[data.type] : null;
				if (apply) apply(this, conn, data, dispatch);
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
				if (!this.staleFilter.accept(conn.peer, data)) return;
				tapPose(conn.peer, data, via);
				this.appliedFrom.set(conn.peer, (this.appliedFrom.get(conn.peer) ?? 0) + 1); // 101: what reached dispatch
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
				if (bytes) this.inboundBudget.noteBytes(conn.peer, bytes);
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
				if (!this.inboundBudget.admit(conn.peer, data)) return;
				// every gate below compares `type` as a string, and a Set lookup and `==` disagree on anything else
				if (typeof data.type !== 'string') {
					noteWireError(conn.peer, 'shape', 'type');
					return;
				}
				// a link whose far side failed to prove itself is closing: nothing more from it counts
				if (conn.__rjRefused) return;
				// a returning link proves itself first: the exchange is read here, and while it runs
				// everything else from that peer waits (in order) for the answer, or is dropped with it
				if (this.rj.gate(conn, data, () => {
					if (conn.open === false) return;
					if (this.protoGate(conn, data, via, proceed)) proceed(data, via);
				})) return;
				// 101 F1: the protocol gate — nothing from a link on another protocol reaches anything below
				if (!this.protoGate(conn, data, via, proceed)) return;
				proceed(data, via);
			};
			conn.__tpReceive = receive;
			conn.on('data', (/** @type {any} */ data) => receive(data));
		}
	}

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
	 * @param {any} conn
	 */
	sendMyScene(conn) {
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
	 * @param {any} conn @param {{arriving?: boolean, known?: boolean}} [opts]
	 */
	requestFullState(conn, opts = {}) {
		this.sendMyScene(conn)
		// an agent's page says nothing: it is never a source of world, so its host's copies replace its own as before
		const known = opts.known && myKind() !== 'agent' ? knownForAsk(conn.peer, holdsObject) : undefined;
		sendToPeer(conn, {type: 'getobjects', count: localSceneCount(), ...(opts.arriving ? { arriving: true } : {}), ...(known ? { known } : {})})
		noteSnapshotAsked(conn.peer)
		// the `getstate` FEATURE: toward a peer whose link has it, ONE ask stands for every request below, answered
		// in the same order. A link whose features are not heard yet (our own dial, before its `modules`) has no
		// feature, so a first handshake we dial sends the requests one by one, as every link did before.
		if (peerHas(conn.peer, 'getstate') && myFeatures().includes('getstate')) {
			sendToPeer(conn, {type: 'getstate', ask: noteNodesAsked(conn.peer)})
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
			sendToPeer(conn, {type: 'getnodes', ask: noteNodesAsked(conn.peer)})
			noteNodeSyncHandshake(conn.peer) // 54i row g: a deferred ask re-arms the nodesync join window
		}
	}

	// Send the initial handshake (locks, known hosts, whitelist, object/node sync requests).
	// Must only be called once the connection is open — messages sent earlier are dropped by peerjs.
	/** @param {any} conn @param {string} peerId @param {boolean} getobjects @param {string} id
	 * @param {{heal?: boolean}} [opts] heal: this conn REPLACES one that dropped (the reconnect window) */
	sendHandshake(conn, peerId, getobjects, id, opts = {}) {
		// 80a K6: a healed link keeps what both sides hold; this handshake's `locked` re-sends ours, and claims
		// made while it was down are compared by their real stamps for a short while (lockControl.healLinkLocks)
		if (opts.heal) healLinkLocks(peerId);
		noteNodeSyncHandshake(peerId) // 54i row g: the nodesync join window runs from the link, not a later first nodesync
		// 25-F: an approval dial-back SAYS it is one, ahead of everything else (the roadmap's
		// "first message"). The metadata already carried it; this is the same answer for a
		// peer that reads messages rather than metadata, and it is idempotent on a joiner
		// that has already moved on.
		if (this.approvedDialBacks.delete(peerId)) sendToPeer(conn, { type: 'joinresult', result: 'approved' });
		// THE HOST GREETS AN ADMITTED GUEST WITH A SECRET OF ITS OWN, over this link and no other: what it
		// proves itself with if it (or we) reload. A fresh one after every relink (it was taken by the dial).
		if (!get(sessionHost) && !this.hostAway && myKind() !== 'agent' && !this.rj.hasIssued(peerId)
			&& /** @type {any[]} */ (get(userdata)).some((/** @type {any} */ u) => u[0] === peerId)) {
			this.rj.issue(peerId, conn, this.invitedRoles.get(peerId));
		}
		// 60-int: a HEAL says so before anything that is answered. Our end of the old link is
		// closed (F-3's silence close, or a drop), but theirs may still read `open` — a close
		// never crosses a dead link — and they would keep sending, and answering this very
		// handshake, into it (net-drop on the deployed preview: one direction's edits lost)
		if (opts.heal || this.reconnecting.has(peerId)) sendToPeer(conn, { type: 'relink' });
		// a conn opened to them — whatever goodbye they once sent is history
		this.gracefulLeft.delete(peerId);
		// fix-agenttest 5: only the peers we are LINKED to now (peerDrop.meshHosts) — a closed conn
		// waiting out its reconnect window is still a key here, and a joiner told about it
		// dialled a departed peer (peer-unavailable)
		let hosts = meshHosts(id, peerId, this.connections, this.reconnecting);
		console.log("sending to " + peerId + "  remote " + hosts)
		// 80a K3 (L5): every object we hold, each with its stamp, not just the primary selection
		let locks = [...locked, ...myLockRows()];
		// A1: WHERE WE ARE, ahead of everything else — the reasoning lives on
		// `sendMyScene`, which A2 shares with the arrival re-sync for the same reason.
		this.sendMyScene(conn);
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
		const hostsPrivate = amPrivate();
		if (!hostsPrivate) sendToPeer(conn, {type: 'locked', lockeditems: locks})
		// 80a K15: the host tells a joiner the room's lock mode (nothing while it was never changed)
		const lockModeMsg = get(sessionHost) === null ? lockModeMessage() : null;
		if (lockModeMsg) sendToPeer(conn, lockModeMsg)
		// ...and where files added to a scene go (nothing while it was never changed)
		const sceneFilesMsg = get(sessionHost) === null ? sceneFilesScopeMessage() : null;
		if (sceneFilesMsg) sendToPeer(conn, sceneFilesMsg)
		sendToPeer(conn, {type: 'hosts', hosts: hosts})
		sendToPeer(conn, {type: 'userdata', userdata: rosterRowsOut(shareableRosterRows(users.filter((/** @type {any} */ u) => !isHeldOut(u[0])), get(waitingForApproval)), this.peer.id)})
		// 80a R1
		this.announceJoinedHost(get(sessionHost), conn);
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
		const holdContent = secret || (getobjects && !opts.heal && !this.cameBack.has(peerId) && connectDecisionApplies(get(sessionHost) === peerId, myScene()?.scene ?? ''));
		if (holdContent && !secret) noteHandshakeDeferred(peerId);
		// NET-05: the scene singletons, from the one list (WORLD_PUSH, bottom of this file): sky, music, sound edits,
		// scene panels, physics, tempo, routing, the looks, the bake. Withheld together: a joiner's fresher `changedAt` would
		// otherwise clobber the host's (23-A2/A4 for tempo and routing)
		if (!holdContent) pushWorldRows(conn, (row) => !row.late)
		sendToPeer(conn, handModelState())
		sendToPeer(conn, envPresetsState())
		sendToPeer(conn, materialPresetsState())
		// test-health-1: a HEALED conn re-syncs as `arriving` — what each side holds is the same room's
		// scene, so it is not two worlds merging: without the flag the far side asked share-or-stash
		// and its gate DROPPED everything we sent (net-reconnect / net-drop: open both ways, edits lost)
		if (getobjects && !holdContent) this.requestFullState(conn, opts.heal ? { arriving: true, known: true } : this.cameBack.has(peerId) ? { known: true } : {})
		// NET-05: the documents that follow the asks, from the same list: the game, the kit document (34 R2: its
		// events are NOT sent, history fires nothing), the kit's entity set from every peer that holds one, and
		// every behaviour document this peer holds (34 R3 D1: a joiner takes the newer)
		if (!holdContent) pushWorldRows(conn, (row) => !!row.late)
		// 24-A A2: WHETHER A SIM IS RUNNING HERE, for a late joiner. `simulate` went out at
		// start/stop only, so a peer joining mid-run kept `remoteSimulating` null and neither
		// the knock probes nor play-mode grab armed until the sim restarted (A1's finding;
		// football's late joiner mid-match is the case). The start message's own shape, so
		// an older joiner applies it exactly as it applies the live one, and held with the
		// singletons — a running sim is content about THIS room.
		// mac-play-sim-successor: a run we kept stepping alone while offline gives way BEFORE it could be pushed here
		// (the room kept its game running meanwhile; the push from their side makes us adopt it)
		yieldOrphanedRun({ downMs: opts?.heal ? Date.now() - (this.windowOpenedAt.get(peerId) ?? Date.now()) : 0 })
		if (!holdContent && get(simulating))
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
		for (const payload of this.dialBackQueue.take(peerId)) {
			if (!conn.open) break;
			if (this.withholdFrom(peerId, payload)) continue;
			this.sendTo(peerId, conn, payload);
		}
	}

	/**
	 * 25-F: approve and dial back, marking the dial as the approval so the joiner is told
	 * rather than left to infer it. @param {string} peerId
	 */
	approveDialBack(peerId) {
		this.approvedDialBacks.add(peerId);
		this.connectToPeer(peerId, true);
	}

	/**
	 * 55 A4: what a dial to `peerId` carries besides `jr`/`cloud` — our invite proof when the
	 * invite names that peer, `kind: "agent"` when this page is an agent's, and on an approval
	 * dial-back the role the joiner's invite carried. @param {string} peerId
	 */
	dialExtra(peerId) {
		const myId = this.peer?.id || '';
		return {
			invite: joinerInviteMeta(myId, peerId),
			kind: myKind(),
			invited: this.invitedRoles?.get(peerId),
			// a returning guest says so: the host then asks it to prove it (never the secret itself)
			rj: this.rj?.claiming(peerId) ? 1 : undefined
		};
	}

	/**
	 * 101 F1: THE PROTOCOL GATE at the receive pipeline head. Returns true when the message may go on.
	 * A link is AGREED once (its dial metadata, else this peer's dial on another conn, else the first
	 * `modules` on it) and latched; a `modules` that contradicts the agreement refuses the link.
	 * While a link is unknown its messages are HELD, in order, until `modules` says: then they all go
	 * on, or none do. A `refuse` message is read here and never dispatched.
	 * @param {any} conn @param {any} data @param {'fast' | 'reliable'} via
	 * @param {(data: any, via: 'fast' | 'reliable') => void} proceed @returns {boolean}
	 */
	protoGate(conn, data, via, proceed) {
		if (data.type === 'refuse') {
			// a link already agreed on our protocol cannot be refused for it — that would contradict its own dial
			if (isRefuseMessage(data) && data.need !== WIRE_PROTO && !conn.__protoOk) this.refuseProto(conn.peer, data.need, conn, { told: true });
			else noteWireDrop(conn.peer, 'proto', 'refuse');
			return false;
		}
		if (conn.__protoOk) {
			if (data.type !== 'modules') return true;
			const said = protoOf(data.proto);
			if (said !== conn.__proto) {
				this.refuseProto(conn.peer, said, conn);
				return false;
			}
			setPeerFeatures(conn.peer, data.features);
			return true;
		}
		if (conn.__protoRefused) {
			noteWireDrop(conn.peer, 'proto', data.type);
			return false;
		}
		let theirs = data.type === 'modules' ? protoOf(data.proto) : this.peerProto.get(conn.peer);
		if (theirs === undefined) {
			const held = (conn.__protoHeld ??= []);
			const room = HELD_BYTES - (conn.__protoHeldBytes ?? 0);
			const size = room > 0 ? approxSize(data, room) : Infinity;
			if (held.length < 4096 && size <= room) {
				held.push([data, via]);
				conn.__protoHeldBytes = (conn.__protoHeldBytes ?? 0) + size;
			} else noteWireDrop(conn.peer, 'proto', 'hold-overflow');
			return false;
		}
		if (protoVerdict(theirs) !== 'ok') {
			this.refuseProto(conn.peer, theirs, conn);
			return false;
		}
		conn.__proto = theirs;
		conn.__protoOk = true;
		this.peerProto.set(conn.peer, theirs);
		if (data.type === 'modules') setPeerFeatures(conn.peer, data.features);
		const held = conn.__protoHeld;
		conn.__protoHeld = null;
		conn.__protoHeldBytes = 0;
		if (held) for (const [d, v] of held) proceed(d, v);
		return true;
	}

	/**
	 * 101 F1: refuse every link to `peerId` because it speaks protocol `theirs`. Tells them (a refusal
	 * dial when they dialled us and can hear one, a `refuse` message on any open link) unless THEY told
	 * US, closes the links without a reconnect window, and shows this side's half of the verdict.
	 * @param {string} peerId @param {number} theirs @param {any} conn the link it was found on, if any
	 * @param {{told?: boolean, dial?: boolean, unasked?: boolean}} [opts] `unasked` = a dial from a peer we neither asked to
	 * join nor are linked to: its claim is shown, never latched (anyone who knows an id can dial it)
	 */
	refuseProto(peerId, theirs, conn, opts = {}) {
		const first = this.protoRefused.get(peerId) !== theirs;
		this.protoRefused.set(peerId, theirs);
		this.prunePeerProto();
		if (conn) {
			conn.__protoRefused = true;
			conn.__protoOk = false;
			const held = conn.__protoHeld;
			conn.__protoHeld = null;
			if (held) for (const [d] of held) noteWireDrop(peerId, 'proto', d?.type);
		}
		const links = [...new Set([conn, this.connections[peerId], this.inboundDials.get(peerId)])].filter(Boolean);
		if (!opts.told) {
			if (opts.dial) this.sendJoinResult(peerId, 'denied', { refuse: { reason: 'proto', need: WIRE_PROTO } }, opts.unasked ? 'stranger' : 'auto');
			for (const c of links) {
				if (!c.open) continue;
				try { sendToPeer(c, refuseMessage()); } catch { /* already going */ }
			}
		}
		// a moment for the refusal to leave before the link it rides on closes
		const closeAll = () => { for (const c of links) { try { c.close(); } catch { /* gone */ } } };
		if (opts.told) closeAll();
		else setTimeout(closeAll, 500);
		if (first) this.applyProtoVerdict(peerId, protoVerdict(theirs), theirs, !!opts.unasked);
	}

	/**
	 * 101 F1: whether a protocol claim from `peerId` answers something WE did — a join request still
	 * waiting, or a link of ours to them (dialled or open). A dial from anyone else is a stranger's.
	 * @param {string} peerId @returns {boolean}
	 */
	protoAsked(peerId) {
		if (this.openedPeers.has(peerId) || this.connections[peerId]) return true;
		return /** @type {any[]} */ (get(waitingForApproval)).some((w) => w[0] === peerId && w[1] === 'pending');
	}

	/**
	 * 101: an automatic refusal dial costs a peer connection for up to REFUSAL_DIAL_MS, so each pool is bounded
	 * (a rate and a number in flight) and one peer gets at most one automatic dial per REFUSAL_PEER_GAP_MS.
	 * A person's own answer (`user`) is never refused here.
	 * @param {string} peerId @param {'user' | 'auto' | 'stranger'} pool @returns {boolean}
	 */
	mayRefusalDial(peerId, pool) {
		if (pool === 'user') return true;
		const now = Date.now();
		const lastAt = this.refusalLastAt;
		if (now - (lastAt.get(peerId) ?? 0) < REFUSAL_PEER_GAP_MS) return false;
		const limit = REFUSAL_POOLS[pool];
		const times = this.refusalTimes;
		times[pool] = (times[pool] ?? []).filter((t) => now - t < 1000);
		let inFlight = 0;
		for (const f of this.refusalInFlight.values()) if (f.pool === pool) inFlight++;
		if (times[pool].length >= limit.perSec || inFlight >= limit.inFlight) return false;
		times[pool].push(now);
		lastAt.set(peerId, now);
		if (lastAt.size > PEER_PROTO_KEEP) for (const [id, t] of lastAt) if (now - t > REFUSAL_PEER_GAP_MS) lastAt.delete(id);
		return true;
	}

	/**
	 * 101 F1: per-peer protocol records (proto, caps, refusals) are kept to PEER_PROTO_KEEP entries each:
	 * past that the OLDEST go first, never a peer with a link open or in flight (ours or theirs).
	 */
	prunePeerProto() {
		const live = (/** @type {string} */ id) => this.openedPeers.has(id) || !!this.connections[id] || this.inboundDials.has(id);
		for (const map of [this.peerProto, this.protoRefused]) {
			if (map.size <= PEER_PROTO_KEEP) continue;
			for (const id of [...map.keys()]) {
				if (map.size <= PEER_PROTO_KEEP) break;
				if (!live(id)) map.delete(id);
			}
		}
		prunePeerFeatures(PEER_PROTO_KEEP, live);
	}

	/**
	 * 101 F1: what this side shows. The LOWER protocol is told to reload (once per page, with the update
	 * toast's own Reload); the HIGHER lists the other in People as needing to reload. A request we were
	 * waiting on ends either way — and a joiner whose HOST is the older one has no People row for it,
	 * so it gets the same line as a toast.
	 * A stranger's dial (`unasked`) cannot latch the notice: it gets the same line as a plain toast,
	 * at most once a minute, so a real notice later still shows.
	 * @param {string} peerId @param {'ok' | 'stale' | 'older'} verdict @param {number} theirs @param {boolean} [unasked]
	 */
	applyProtoVerdict(peerId, verdict, theirs, unasked = false) {
		if (verdict === 'ok') return;
		log('info', 'net', 'protocol refusal', { peer: peerId, verdict, theirs, mine: WIRE_PROTO });
		const waiting = /** @type {any[]} */ (get(waitingForApproval)).some((w) => w[0] === peerId && w[1] === 'pending');
		const row = (/** @type {any[]} */ (get(userdata)) ?? []).find((u) => Array.isArray(u) && u[0] === peerId);
		const name = String(row?.[1] ?? '').trim() || shortPeer(peerId);
		if (waiting) cancelOutboundRequest(peerId);
		if (verdict === 'stale') {
			if (get(staleNotice)) return;
			if (unasked) {
				const now = Date.now();
				if (now - (this.unaskedStaleAt ?? 0) < 60000) return;
				this.unaskedStaleAt = now;
				showToast('This session uses a newer version. Reload to update.', [{ label: 'Reload', action: reloadToUpdate }]);
				return;
			}
			staleNotice.set({ peerId, theirs, at: Date.now() });
			showLastingToast('This session uses a newer version. Reload to update.', [{ label: 'Reload', action: reloadToUpdate }]);
		} else {
			noteOlderPeer(peerId, name, theirs);
			if (waiting) showToast(name + ' needs to reload (older version).');
		}
	}

	/**
	 * 25-F: tell a would-be joiner "no" (or "full"). A short dial whose METADATA is the
	 * answer — delivered through signaling with the offer, so it arrives even where a data
	 * channel could never open — never added to `connections`, never wired, closed by the
	 * joiner at once and by us after REFUSAL_DIAL_MS whatever happens. Callers only send
	 * this to a dial that advertised `jr` (see denyPeer). 55 A9: 'removed' answers a blocked
	 * peer's re-dial. @param {string} peerId
	 * @param {'denied' | 'full' | 'removed'} result @param {{refuse?: {reason: string, need: number}}} [extra] 101 F1:
	 * a protocol refusal rides the same dial (`joinresult: 'denied'` is what an older build reads)
	 * @param {'user' | 'auto' | 'stranger'} [pool] 101: who is answering — a person's own click (`user`, the default:
	 * never limited), the app by itself (`auto`), or a protocol refusal to a stranger's dial (`stranger`); see mayRefusalDial
	 * @returns {boolean} whether a dial went out
	 */
	sendJoinResult(peerId, result, extra, pool = 'user') {
		if (!isRefusal(result) || !this.peer?.open || !this.mayRefusalDial(peerId, pool)) return false;
		// the newest answer to a peer replaces one still in flight (a quick re-dial hears the new verdict)
		this.refusalInFlight.get(peerId)?.finish();
		const conn = this.peer.connect(peerId, dialOptions(result, undefined, extra));
		if (!conn) return false;
		this.refusalDials.add(peerId);
		let done = false;
		const finish = () => {
			if (done) return;
			done = true;
			if (this.refusalInFlight.get(peerId)?.conn === conn) this.refusalInFlight.delete(peerId);
			try { conn.close(); } catch {}
			// keep the quiet-unavailable mark a little longer: the error can trail the close
			setTimeout(() => { if (!this.refusalInFlight.has(peerId)) this.refusalDials.delete(peerId); }, 5000);
		};
		this.refusalInFlight.set(peerId, { conn, pool, finish });
		conn.on?.('close', finish);
		conn.on?.('error', finish);
		conn.on?.('open', () => setTimeout(finish, 1000));
		setTimeout(finish, REFUSAL_DIAL_MS);
		log('info', 'net', 'join result sent', { peer: peerId, result });
		return true;
	}

	/**
	 * 71 TR4: a relay-only dial that cannot get through fails without any error of its own (with no
	 * candidates ICE just waits), so say why instead of leaving "Requesting" up.
	 * @param {any} conn @param {string} peerId
	 */
	watchRelayDial(conn, peerId) {
		const wait = relayDialWait(this.peer);
		if (wait == null) return;
		setTimeout(() => {
			if (conn.open || this.connections[peerId] !== conn) return;
			log('warn', 'net', 'relay-only dial did not open', { peer: peerId, wait });
			showToast(RELAY_DIAL_FAILED);
		}, wait);
	}

	connectToPeer(peerId, getobjects = true, id = this.peer.id) {
		// 101 F1: a peer refused for its protocol is never redialled by mesh fill; a join you ask for
		// (or an approval dial-back) tries again, and its far side checks again
		if (this.protoRefused.has(peerId)) {
			if (!getobjects) return;
			this.protoRefused.delete(peerId);
			clearOlderPeer(peerId);
		}
		// remember the intent: if this dial dies and an adopted inbound conn takes
		// its place, the adoption still owes them the full-state requests (B5)
		if (getobjects) this.wantsStateFrom.add(peerId);
		if (!this.connections[peerId]) {
			console.log("Connecting to " + peerId);
            // 25-F: an approval dial-back says so in its metadata; every dial says it can
            // hear a join result
            const conn = this.peer.connect(peerId, dialOptions(this.approvedDialBacks.has(peerId) ? 'approved' : undefined, this.dialCloud?.get(peerId), this.dialExtra(peerId)));
            // peer.connect returns undefined when the signaling link is down
            // (disconnected peer) — bail instead of throwing on conn.on below (CN)
            if (!conn) {
                log('error', 'net', 'connect failed: signaling link is down', { peer: peerId });
                showToast('Cannot reach the signaling server - the connection request was not sent.');
                return;
            }
            /** @type {any} */ (conn).__dialedAt = Date.now();
            this.connections[peerId] = conn;
			this.watchRelayDial(conn, peerId);

			conn.on('close', () => this.onConnClose(peerId, conn));

            conn.on('close', () => this.rj.closed(conn));
            conn.on('open', () => this.rj.opened(conn, () => {
				if (conn.open === false) return;
				console.log('Connection to ' + peerId + ' established');
				this.openedPeers.add(peerId);
				markPeerJoined(peerId);
				//Trigger reactivity for UI list of objects
				peers.update((value) => value);
				this.sendHandshake(conn, peerId, getobjects, id);
			}));
			// the remote may adopt THIS conn as their send channel (bidirectional)
			this.wireData(conn);
        } else {
			if (this.connections[peerId].peer == peerId) {
				console.log(`Peer ${peerId} is already connected or has a pending request. Connection status: ${this.connections[peerId].open}`)
				if(!this.connections[peerId].open) {
					this.restoreWhenStale(peerId, getobjects, id);
				}

			}

		}
    }

	// B5: a conn that hasn't opened yet is NOT broken — it's negotiating. During
	// mesh formation every `hosts` message re-enters connectToPeer for every
	// known peer, and the old immediate restoreConnection closed conns that were
	// milliseconds from opening (the remote often had ALREADY adopted the inbound
	// half). The close then cascaded: the remote ran a full teardown, dropped us
	// from its whitelist, and every redial after that was refused as a stranger —
	// two live peers permanently deaf to each other, with a stray approval prompt.
	// So: young conn -> leave it alone and re-check once the grace expires; only
	// a genuinely stale conn is closed and redialed.
	/** @param {string} peerId @param {boolean} getobjects @param {string} id */
	restoreWhenStale(peerId, getobjects, id) {
		const conn = this.connections[peerId];
		if (!conn || conn.open) return;
		const age = Date.now() - (conn.__dialedAt ?? 0);
		if (age >= DIAL_GRACE_MS) {
			this.restoreConnection(peerId, getobjects, id, 0);
			return;
		}
		if (conn.__staleCheck) return; // one deferred check per conn is plenty
		conn.__staleCheck = true;
		setTimeout(() => {
			// same conn, still never opened -> now it's genuinely wedged
			if (this.connections[peerId] !== conn || conn.open) return;
			this.restoreConnection(peerId, getobjects, id, 0);
		}, DIAL_GRACE_MS - age);
	}

	// Post-approval reopen of OUR outgoing conn to a host. The host closed our
	// original conn before approving, and real WebRTC often never signals that
	// close — the first fresh connect can wedge on the stale negotiation state
	// and silently never open. RETRY with a bounded backoff until one opens
	// (same fix the headless agent's peerBridge needed, roadmap #10) — without
	// this the JOINING peer can never send anything to the host.
	/** @param {string} peerId @param {boolean} getobjects @param {string} id @param {number} attempt */
	restoreConnection(peerId, getobjects, id, attempt) {
		if (this.connections[peerId]?.open) return; // an adopted inbound conn already covers this peer
		// a restore dial from a parallel caller is already in flight — let it
		// finish its own 4s cycle instead of resetting the negotiation (B5)
		const inFlight = this.connections[peerId];
		if (inFlight && Date.now() - (inFlight.__dialedAt ?? 0) < RESTORE_RETRY_MS && attempt === 0) return;
		log('warn', 'net', 'restoring connection', { peer: peerId, attempt: (attempt || 0) + 1 });
		// drop the stale never-opened conn FIRST — left in peerjs's per-peer
		// bookkeeping it can wedge the fresh negotiation (offer never starts)
		const stale = this.connections[peerId];
		if (stale && !stale.open) {
			try { stale.close(); } catch {}
			delete this.connections[peerId];
		}
		const conn = this.peer.connect(peerId, dialOptions(undefined, this.dialCloud?.get(peerId), this.dialExtra(peerId)));
		if (!conn) {
			log('error', 'net', 'restore failed: signaling link is down', { peer: peerId });
			return;
		}
		/** @type {any} */ (conn).__dialedAt = Date.now();
		this.connections[peerId] = conn;
		conn.on('close', () => this.onConnClose(peerId, conn));
		conn.on('close', () => this.rj.closed(conn));
		conn.on('open', () => this.rj.opened(conn, () => {
			if (conn.open === false) return;
			log('info', 'net', 'connection restored', { peer: peerId });
			this.openedPeers.add(peerId);
			markPeerJoined(peerId);
			peers.update((value) => value);
			this.sendHandshake(conn, peerId, getobjects, id);
		}));
		this.wireData(conn);
		setTimeout(() => {
			// still ours, still never opened -> replace the stale conn and retry
			if (this.connections[peerId] !== conn || conn.open) return;
			if (attempt >= 4) {
				log('error', 'net', 'restore gave up', { peer: peerId, attempts: attempt + 1 });
				return;
			}
			try { conn.close(); } catch {}
			delete this.connections[peerId];
			this.restoreConnection(peerId, getobjects, id, attempt + 1);
		}, 4000);
	}

	// A peer's outgoing connection dropped. If the peer never said goodbye this
	// is usually a transient blip (ICE restart, wifi hop, laptop lid) — try to
	// get them back on a bounded backoff BEFORE tearing anything down, so their
	// locks / avatar / roster entry survive a wobble (B5, 172 deferred item 1).
	// Announced leaves (the `disconnected` self-message from leaveSession /
	// pagehide) skip the retries and tear down at once.
	/** @param {string} peerId @param {any} conn */
	onConnClose(peerId, conn) {
		// ignore a close from a stale conn we've already replaced or removed
		if (this.connections[peerId] !== conn) return;
		console.log('connection to ' + peerId + ' closed');
		this.dropKnocksVia(peerId); // 80a R1
		delete this.connections[peerId];
		peers.update((value) => value);
		// 101 F1: a link closed by a protocol refusal is over — no reconnect window, no redial
		if (this.protoRefused.has(peerId)) {
			if (this.openedPeers.has(peerId)) this.finalizeDisconnect(peerId, false);
			else checkLocks();
			return;
		}
		// a conn that never opened was a failed connect, not a live peer dropping
		// (peer.on('error') already told the user) — just re-check locks and bail
		if (!this.openedPeers.has(peerId)) {
			checkLocks();
			return;
		}
		this.lastLeaveAt = Date.now();
		if (this.gracefulLeft.delete(peerId)) {
			this.finalizeDisconnect(peerId, false);
			return;
		}
		log('warn', 'net', 'connection dropped without a goodbye, trying to get them back', { peer: peerId });
		this.windowOpenedAt.set(peerId, Date.now());
		this.scheduleReconnect(peerId, 1);
	}

	// Bounded reconnect window for a peer whose open conn dropped ungracefully:
	// checks at 500/1000/2000/4000/8000ms (netBackoff, ~15s window), silent — the
	// disconnect toast belongs to the teardown, which only runs once the window
	// exhausts. Only the LOWER peer id dials; the higher id keeps the window open
	// and waits to adopt the inbound conn — a blip fires close on BOTH ends at
	// once, and two simultaneous redials are WebRTC glare (mutual offers), which
	// wedges peerjs's negotiation and made mutual healing fail outright (B5).
	// A successful reopen re-runs the full handshake, so anything missed during
	// the blip resyncs (the appliers are uuid-keyed and idempotent — the same
	// resync every adoption already does).
	/** @param {string} peerId @param {number} attempt */
	scheduleReconnect(peerId, attempt) {
		// 101 F1: refused while the window ran — it ends here, without a redial
		if (this.protoRefused.has(peerId)) {
			this.reconnecting.delete(peerId);
			if (this.openedPeers.has(peerId)) this.finalizeDisconnect(peerId, false);
			return;
		}
		const delay = backoffDelay(attempt, { base: 500, max: 5 });
		if (delay === null) {
			this.reconnectVerdict(peerId, attempt);
			return;
		}
		this.reconnecting.set(peerId, attempt);
		setTimeout(() => {
			if (this.reconnecting.get(peerId) !== attempt) return; // superseded or cancelled
			if (!this.openedPeers.has(peerId)) { this.reconnecting.delete(peerId); return; } // torn down elsewhere
			const existing = this.connections[peerId];
			if (existing?.open) { this.reconnecting.delete(peerId); this.inboundDials.delete(peerId); return; } // healed (redial or adopted inbound)
			this.clearWedgedDial(peerId);
			// dial (lower id only), unless this is the verdict-only final check —
			// a dial started now would be torn down before it could ever open
			const lastCheck = backoffDelay(attempt + 1, { base: 500, max: 5 }) === null;
			if (!lastCheck) this.reconnectDial(peerId);
			this.scheduleReconnect(peerId, attempt + 1);
		}, delay);
	}

	/** a dial un-open past the dial grace is genuinely wedged — clear it. Anything younger is
	 * just negotiating (measured 6-9s on a loaded headless box; closing it early poisons the
	 * NEXT negotiation too — the same lesson as the mesh-formation grace).
	 * @param {string} peerId @param {number} [grace] */
	clearWedgedDial(peerId, grace = DIAL_GRACE_MS) {
		const existing = this.connections[peerId];
		if (existing && !existing.open && Date.now() - (existing.__dialedAt ?? 0) >= grace) {
			try { existing.close(); } catch (e) { /* wedged */ }
			delete this.connections[peerId];
		}
	}

	/** 54-net: how long a reconnect window must still wait on OUR signaling link (0 = none):
	 * nobody can redial while it is down, and on a loaded box it came back ~25 s after a 5 s
	 * drop — the window ran out first and both sides tore down a session whose redial was
	 * already negotiating (deployed net-drop QUIET). peerDrop.signalingHold has the rule.
	 * @param {string} peerId */
	signalingHoldMs(peerId) {
		return signalingHold({
			openedAt: this.windowOpenedAt.get(peerId) ?? 0,
			linkUp: !!this.peer?.open,
			backAt: this.signalingBackAt,
			now: Date.now(),
			grace: VERDICT_GRACE_MS
		});
	}

	/** The reconnect window's FINAL verdict, under the window's last token.
	 * @param {string} peerId @param {number} attempt */
	reconnectVerdict(peerId, attempt) {
		// 54-net: held on our signaling link — keep redialling meanwhile (lower id only), since
		// the window's own dial ticks are over. A dial gets the VERDICT's grace here, not the
		// window's: a redial after a late return negotiated >10 s on a loaded box, and clearing it
		// at 10 s restarted the negotiation forever (x1-fix1)
		const hold = this.signalingHoldMs(peerId);
		if (hold > 0) {
			this.reconnecting.set(peerId, attempt);
			setTimeout(() => {
				if (this.reconnecting.get(peerId) !== attempt) return; // healed, superseded or left
				if (!this.openedPeers.has(peerId)) { this.reconnecting.delete(peerId); return; }
				if (this.connections[peerId]?.open) { this.reconnecting.delete(peerId); this.inboundDials.delete(peerId); return; }
				this.clearWedgedDial(peerId, VERDICT_GRACE_MS);
				this.reconnectDial(peerId);
				this.reconnectVerdict(peerId, attempt);
			}, Math.min(hold, SIGNALING_RECHECK_MS));
			return;
		}
		// test-health-1: the verdict waits out a dial that is still negotiating, either way
		// round (6-12 s measured on a loaded box, VERDICT_GRACE_MS). After a 5 s drop the
		// first dial that can leave goes out at ~5-7.5 s, so tearing down at 15.5 s killed
		// heals in flight: "disconnected" toasts and a dead session (net-drop HARD).
		const inFlight = [this.connections[peerId], this.inboundDials.get(peerId)]
			.filter((c) => c && !c.open)
			.map((c) => VERDICT_GRACE_MS - (Date.now() - (c.__dialedAt ?? 0)))
			.filter((left) => left > 0);
		if (inFlight.length) {
			this.reconnecting.set(peerId, attempt); // still in the window, under a fresh token
			setTimeout(() => {
				if (this.reconnecting.get(peerId) !== attempt) return; // healed, superseded or left
				if (this.connections[peerId]?.open) { this.reconnecting.delete(peerId); this.inboundDials.delete(peerId); return; }
				this.reconnecting.delete(peerId);
				this.finalizeDisconnect(peerId, true);
			}, Math.max(...inFlight));
			return;
		}
		this.reconnecting.delete(peerId);
		this.finalizeDisconnect(peerId, true);
	}

	// F-5: an AUTOMATIC admission is never silent. A toast AND a notification-history entry
	// that keeps its buttons: Turn off (when the provider offers it — e.g. "Allow guests to
	// join automatically") and Remove. The provider says why; without one, a generic line.
	// 55 owner finding 4: an INVITE admission is the invite's notice, never the provider's
	// ("joined as a guest (view-only)" for an Edit invite, with a Turn off that is not why).
	// uir-int (device-lab-4 D4, 78 PL34): the notice names the person — their roster name ("Guest 2", or the
	// one they typed) — never a peer id. The name rides their userdata row, which lands a moment AFTER the
	// admission, so an invite notice waits for it (ADMIT_NAME_WAIT_MS at most), then says "A guest" /
	// "An AI agent".
	/** @param {string} peerId @param {any} auth @param {any} cloudMeta @param {string} [invitedRole] */
	announceAutoAdmit(peerId, auth, cloudMeta, invitedRole) {
		if (!invitedRole) return this.showAutoAdmit(peerId, auth, cloudMeta, null);
		const canEdit = invitedRole === 'edit' || !get(rolesInfo);
		void admittedName(peerId, cloudMeta).then((who) =>
			this.showAutoAdmit(peerId, auth, cloudMeta, { text: who + ' joined with your invite (' + (canEdit ? 'can edit' : 'view-only') + ').' })
		);
	}

	/** @param {string} peerId @param {any} auth @param {any} cloudMeta @param {any} invited the invite's own notice, or null */
	showAutoAdmit(peerId, auth, cloudMeta, invited) {
		let provided = invited;
		if (!provided) try {
			provided = typeof auth?.admitNotice === 'function' ? auth.admitNotice(peerId, cloudMeta) : null;
		} catch (e) {
			console.error('cloud auth provider admitNotice threw:', e);
		}
		const notice = composeAdmitNotice(peerId, provided);
		/** @type {{label: string, action: () => void}[]} */
		const actions = [];
		if (notice.turnOff) {
			const turnOff = notice.turnOff;
			actions.push({ label: notice.turnOffLabel, action: () => { try { turnOff(); } catch (e) { console.error('turnOff threw:', e); } } });
		}
		actions.push({ label: 'Remove', action: () => this.removeAdmittedPeer(peerId) });
		log('info', 'net', 'peer admitted automatically', { peer: peerId });
		showLastingToast(notice.text, actions);
	}

	// F-5: Remove from the auto-admit notice. Local to this host: drop them from the roster,
	// close our link, and refuse their re-dials for the rest of the session. (The mesh-wide
	// kick with a block list is roadmap 55 A9; this is the host's own door.)
	/** @param {string} peerId */
	removeAdmittedPeer(peerId) {
		this.rj.forget(peerId); // its secret first: nothing it holds lets it back
		this.removedPeers.add(peerId);
		this.gracefulLeft.add(peerId); // their close is expected — no redial
		const roster = /** @type {any[]} */ (get(userdata)).filter((/** @type {any} */ e) => e[0] !== peerId);
		userdata.set(roster);
		if (this.openedPeers.has(peerId)) this.finalizeDisconnect(peerId, true);
		else {
			const conn = this.connections[peerId];
			delete this.connections[peerId];
			try { conn?.close(); } catch (e) { /* never opened */ }
		}
		this.broadcast({ type: 'userdata', userdata: rosterRowsOut(shareableRosterRows(get(userdata), get(waitingForApproval)), this.peer.id) });
		showToast(shortPeer(peerId) + ' was removed. They cannot rejoin while this tab stays open.');
	}

	// F-3: the signaling server answered "no such peer" to a redial. The dial it named
	// stays un-open (peerjs does not close it), so clear it — the next check redials at
	// once instead of waiting out the dial grace — and after a few answers in a row stop
	// waiting: the peer is gone, not blipping.
	/** @param {string} peerId */
	noteUnavailable(peerId) {
		const strikes = (this.unavailableStrikes.get(peerId) ?? 0) + 1;
		this.unavailableStrikes.set(peerId, strikes);
		const dead = this.connections[peerId];
		if (dead && !dead.open) {
			delete this.connections[peerId];
			try { dead.close(); } catch (e) { /* never opened */ }
		}
		log('info', 'net', 'redial: peer not on the server', { peer: peerId, strikes });
		// 54-net: not while held on our own signaling link — a peer that dropped off the server
		// with us may simply not be back on it yet; the window's verdict decides after the hold
		if (strikes >= strikesNeeded(this.silentDrops.has(peerId)) && !this.signalingHoldMs(peerId)) this.finalizeDisconnect(peerId, true);
	}

	/**
	 * 60-int: the far end says the link we send on is closed at THEIR end (`relink`, the first
	 * thing a healed handshake sends). A drop is not always seen by both sides: F-3 closes a link
	 * whose ICE sat `disconnected` past its grace on one end while the other end's ICE came back,
	 * and that close never crosses the dead link — so our conn still reads `open`, the inbound
	 * heal was refused as "the stable outgoing conn stays preferred", and every edit and every
	 * full-state reply went into a conn nobody reads. Adopt the conn the relink came on, close
	 * the stale one (already replaced, so its close is ignored) and re-sync both ways.
	 * Only when our conn still reads open: a side that saw the drop itself has none to replace,
	 * and its ordinary heal adoption already ran.
	 * @param {any} conn
	 */
	adoptRelink(conn) {
		const peerId = conn.peer;
		const stale = this.connections[peerId];
		if (!stale || stale === conn || !stale.open || !conn.open) return;
		log('warn', 'net', 'relink: the peer closed our old link, this conn replaces it', { peer: peerId });
		this.connections[peerId] = conn;
		conn.on('close', () => this.onConnClose(peerId, conn));
		this.fastLinks.close(peerId);
		try { stale.close(); } catch (e) { /* already dead */ }
		this.openedPeers.add(peerId);
		peers.update((value) => value);
		// what we sent while the link was dead never arrived, and what they answered went to it (our locks stay
		// held and go out again, as on every heal)
		this.sendHandshake(conn, peerId, true, this.peer.id, { heal: true });
	}

	/** One reconnect-window dial: the lower id only, and never over a dial already in flight.
	 * Called from the window's timers and when the signaling link comes back.
	 * @param {string} peerId */
	reconnectDial(peerId) {
		// a Peer off the signaling server cannot dial (its id still reads, keepPeerId): the `open` handler redials
		if (this.connections[peerId] || this.peer.disconnected || !(this.peer.id < peerId)) return;
		const conn = this.peer.connect(peerId, dialOptions(undefined, undefined, this.dialExtra(peerId))); // 55: dialExtra = the agent's kind
		if (!conn) return; // the signaling link is down: the next tick (or its return) redials
		/** @type {any} */ (conn).__dialedAt = Date.now();
		this.connections[peerId] = conn;
		conn.on('close', () => this.onConnClose(peerId, conn));
		conn.on('close', () => this.rj.closed(conn));
		conn.on('open', () => this.rj.opened(conn, () => {
			if (conn.open === false) return;
			log('info', 'net', 'reconnected', { peer: peerId });
			this.reconnecting.delete(peerId);
			this.inboundDials.delete(peerId);
			this.unavailableStrikes.delete(peerId);
			this.silentDrops.delete(peerId);
			this.awayPeers.delete(peerId);
			peers.update((value) => value);
			this.sendHandshake(conn, peerId, true, this.peer.id, { heal: true });
		}));
		this.wireData(conn);
	}

	// The peer is really gone: full per-peer teardown (self-heal — a relayed
	// 'disconnected' never reaches the last peer in a 2-peer session, so voice
	// nodes / VR hands / flow cursors / env presets used to leak, 172). With
	// `relay` we ALSO tell the mesh: peers without a direct conn to them (partial
	// mesh) have no close of their own to witness — receivers with first-hand
	// state ignore it. checkLocks releases the peer's object locks.
	/** @param {string} peerId @param {boolean} relay */
	finalizeDisconnect(peerId, relay) {
		this.approvedBy.delete(peerId);
		this.reconnecting.delete(peerId);
		this.unavailableStrikes.delete(peerId);
		this.silentDrops.delete(peerId);
		this.awayPeers.delete(peerId);
		forgetNodeSyncPeer(peerId);
		this.lastLeaveAt = Date.now();
		this.inboundDials.delete(peerId);
		this.peerProto.delete(peerId); // 101 F1: a later link says its protocol again
		dropPeerFeatures(peerId);
		this.inboundBudget.forget(peerId); // 101 F4
		const conn = this.connections[peerId];
		if (conn) {
			delete this.connections[peerId];
			try { conn.close(); } catch (e) { /* already dead */ }
		}
		this.openedPeers.delete(peerId);
		this.dropFastPeer(peerId); // 60 Q2
		dropPeerLockState(peerId); // 80a K6: its parked edits and heal pacing
		busyHooks.gone?.(peerId); // plan 90 A8: its busy markers stay here as failed: the agent left
		this.cameBack.delete(peerId);
		this.hostReturned.delete(peerId);
		this.sawReturn.delete(peerId);
		this.returnedAt.delete(peerId);
		handleDisconnected(peerId);
		clearPeerPreview(peerId); // 16-P5
		perfLivePeerGone(peerId); // 34 PF
		dropPeerLook(peerId); // P2
		dropPeerFilm(peerId); // 68 V7
		dropPeerPlayMode(peerId); // 21-F3
		playGuestLeave(peerId);
		dropPeerScene(peerId); // P2b
		dropPeerVars(peerId); // 21-G4
		dropPeerColocation(peerId); // CO5
		dropPeerLiveCaption(peerId); // 77 C3
		dropPeerEnvPresets(peerId);
		dropPeerMaterialPresets(peerId);
		dropPeerHandModel(peerId);
		dropAgentView(peerId); // 55 A7
		agentChatPeerGone(peerId); // 56: an agent that left is away
		chatRelayPeerGone(peerId);
		// 67: its panels stay up read-only, "waiting for <agent>" (only loaded once a panel was shown)
		if (get(agentPanelsLive) > 0) agentPanelsLazy((m) => m.agentPanelPeerGone(peerId));
		dropPeerFacts(peerId); // 55 A9
		dropPeerUnderlays(peerId); // 60 Q5
		sessionVolumesMod?.then((m) => m.dropSessionVolume(peerId)).catch(() => {}); // 56 C13: its volume unmounts
		if (relay) this.broadcast({ type: 'disconnected', peerId });
		checkLocks();
		peers.update((value) => value);
	}

	// CN (roadmap #14): leave the WHOLE session — close every peer connection and
	// run the full per-peer teardown, keep the local scene. Teardown is EXPLICIT
	// (not via close events): real WebRTC closes are often never signaled (the P-A
	// finding), and each conn is deleted from `connections` BEFORE close() so the
	// onConnClose stale-guard no-ops any late events. The signaling registration is
	// KEPT (no peer.destroy()) so our invite id stays valid; remote peers self-heal
	// via their own onConnClose + checkLocks sweep.
	leaveSession() {
		clearMeshRevs(); // Q10 part 2: the stamps are the session's
		clearEditStamps();
		// tell everyone we're leaving ON PURPOSE — otherwise their transient-drop
		// reconnect redials our still-registered peer id and every attempt lands
		// here as a fresh approval request
		this.broadcast({ type: 'disconnected', peerId: this.peer.id });
		this.lastLeaveAt = Date.now(); // F-3: the closes below make peer-level noise
		this.unavailableStrikes.clear();
		this.silentDrops.clear();
		this.awayPeers.clear();
		forgetNodeSyncPeer();
		dropPeerUnderlays(null); // 60 Q5: every peer's shared reference images go with the session
		this.reconnecting.clear(); // pending retry timers see a cleared map and no-op
		this.inboundDials.clear();
		this.gracefulLeft.clear();
		this.wantsStateFrom.clear();
		// 101 F1: protocol marks belong to the session they were made in
		this.peerProto.clear();
		this.protoRefused.clear();
		resetWireProto();
		// 60 Q2: every fast channel, sequence and owed keyframe goes with the session
		this.fastLinks.closeAll();
		this.staleFilter.clear();
		this.keyframer.clear();
		this.dialBackQueue.clear();
		// 55 A9: ALSO every peer still counted open whose conn already closed — one inside its
		// reconnect window (onConnClose deletes the conn and keeps it in `openedPeers` while the
		// backoff runs). Leaving then used to keep them: the pill read "connected" to nobody.
		for (const peerId of new Set([...Object.keys(this.connections), ...this.openedPeers])) {
			const conn = this.connections[peerId];
			delete this.connections[peerId];
			try { conn?.close(); } catch {}
			this.cameBack.delete(peerId);
			this.hostReturned.delete(peerId);
			this.sawReturn.delete(peerId);
			this.returnedAt.delete(peerId);
			if (this.openedPeers.has(peerId)) {
				this.openedPeers.delete(peerId);
				handleDisconnected(peerId);
				clearPeerPreview(peerId); // 16-P5
				perfLivePeerGone(peerId); // 34 PF
				dropPeerLook(peerId); // P2
				dropPeerFilm(peerId); // 68 V7
				dropPeerPlayMode(peerId); // 21-F3
				playGuestLeave(peerId);
				dropPeerScene(peerId); // P2b
				dropPeerVars(peerId); // 21-G4
				dropPeerColocation(peerId); // CO5
				dropPeerLiveCaption(peerId); // 77 C3
				dropPeerEnvPresets(peerId);
				dropPeerMaterialPresets(peerId);
				dropPeerHandModel(peerId);
			}
		}
		// roster -> self only (entry [0] is SELF); both approval queues cleared
		userdata.set(get(userdata).filter(u => u[0] === this.peer.id));
		waitingForApproval.set([]);
		pendingApprovals.set([]);
		this.approvedBy.clear();
		resetRosterKinds();
		this.unloadedPeers.clear();
		// every relink secret and proof goes with the session (and a host we were waiting for)
		this.rj.reset();
		if (this.hostAway) clearTimeout(this.hostAway.timer);
		this.hostAway = null;
		// 27-H (audit M9): leaving a session must hand the microphone back. Nothing here
		// touched voice, so the tab's recording indicator stayed on and the device stayed
		// claimed after you left — for the life of the page.
		releaseMic();
		resetSession();
		resetModeration(); // 55 A9: a block list belongs to the session it was made in
		resetInviteJoinGate(); // 71 AS4: so do the invite-join counters
		sessionVolumesMod?.then((m) => m.dropAllSessionVolumes()).catch(() => {}); // 56 C13: leaving unmounts every session volume
		checkLocks();
		peers.update((value) => value);
	}

	/**
	 * people-opens-late: the host re-shares its roster shortly (one message per ROSTER_RESHARE_MS, however many rows
	 * changed), when a peer's own row brought a new name or avatar. Only when someone besides that peer is linked:
	 * the peer itself already holds its own row. @param {string} fromPeer
	 */
	reshareRosterSoon(fromPeer) {
		if (this.rosterReshareTimer || this.askingOnly(fromPeer)) return;
		const others = [...(this.openedPeers ?? [])].some((id) => id !== fromPeer);
		if (!others) return;
		// at most one re-share a second, however often peers join or rename: one timer for the session plus a 1 s gap
		// (userdata has no rate kind of its own, so this cap is the only bound on how often the host resends the roster)
		const wait = Math.max(ROSTER_RESHARE_MS, (this.rosterReshareAt ?? 0) + ROSTER_RESHARE_GAP_MS - Date.now());
		this.rosterReshareTimer = setTimeout(() => {
			this.rosterReshareTimer = null;
			this.rosterReshareAt = Date.now();
			if (get(sessionHost) || !this.openedPeers?.size) return;
			this.broadcast({ type: 'userdata', userdata: rosterRowsOut(shareableRosterRows(get(userdata).filter((/** @type {any} */ u) => !isHeldOut(u[0])), get(waitingForApproval)), this.peer.id) });
		}, wait);
	}

	// Broadcast to every OPEN outgoing connection. Guards conn.open (peerjs
	// silently drops pre-open sends) and isolates each send so one dead/half-open
	// conn can't throw mid-loop and starve the rest of the mesh (172).
	/**
	 * @param {any} payload
	 * @param {{fast?: boolean}} [opts] 60 Q2: `fast` = a latest-wins pose of a STREAM (a drag, a held
	 * object, a physics body, the avatar) that may ride the unreliable fast channel to peers that
	 * have one. Only pose types honour it (`poseKey`); everything else is reliable whatever it says.
	 */
	broadcast(payload, opts) {
		// 80a D1: a message about a draft never leaves (objectPermissions.gateDraftsOutbound) — judged
		// here, ahead of the batch hold and the fast channel, and again per connection in `handleData`
		payload = gateDraftsOutbound(payload);
		if (payload === null) return;
		// 60 Q2: every pose carries its sequence number — batched, fast or reliable alike
		stampPose(payload);
		// build-one-call: the sender's copy of every receiver's edit bucket for us (peerRateLimit.sendPacer)
		sendPacer.note(payload);
		noteSentEdit(payload);
		// when each object last changed here (editStamps.js); the moves of a running world are not somebody's change
		noteEditMessage(payload, sessionNow(), { live: holdsObject, running: get(simulating) || !!get(remoteSimulating) || myPlayMode() === 'playing' });
		// 37 R1: inside a multi-object edit, room content is HELD and leaves as one envelope
		// when the edit closes (wireBatch.js); anything else flushes the held edit first
		if (holdForWireBatch(payload, ROOM_SCOPED.has(payload?.type), (out) => this.broadcast(out))) return;
		noteWire('out', payload);
		// TWO REASONS TO WITHHOLD, and they are different arguments about the same peer.
		//
		// P2b, BANDWIDTH: pose streams (`camera`, `vrhands`) are bytes nobody in another
		// scene can use - Player.svelte refuses to draw that avatar and Watch refuses to
		// follow it - and they are re-derived continuously, so the worst a skip costs is
		// one stale frame, covered by Scene.svelte's re-publish.
		//
		// A2, CORRECTNESS: `ROOM_SCOPED` is scene CONTENT, and an edit made in one scene
		// must not land in another. THE OLD COMMENT HERE ARGUED THE OPPOSITE - that
		// skipping scene state "would desync a peer who travels back", so the allowlist
		// had to stay deliberately tiny. That argument was correct and is now ANSWERED:
		// arriving in a room re-asks for full state (`resyncRoomPeers` ->
		// `requestFullState`, the same burst a fresh conn sends), so what was withheld
		// while a peer was away is delivered the moment it is back. Without that half
		// this gate WOULD be a staleness regression - they ship together, and the next
		// reader must not re-shrink this set on the strength of the sentence it replaced.
		//
		// The room test is only-on-evidence (`elsewhereThan`): an absent row or an empty
		// scene on either side sends, exactly as before.
		//
		// R22 round 32, THE THIRD REASON: a peer queued behind our own share-or-stash ask.
		// An edit we make while the merge question is open must not pre-empt its answer —
		// the whole point of the ask is that our work reaches them when we say so. Nothing
		// is lost, because the Share reply is a FULL sync of everything we hold. Only
		// ROOM_SCOPED is withheld: STREAM_TYPES keep flowing, since presence is how the
		// person deciding can see who they are deciding about.
		//
		// R22 ROUND 35, THE FOURTH: WE are editing a scene privately. The three tests above
		// all read the OTHER peer's row, and none of them can see this one — while private our
		// own name is a secret we are keeping, so `mine` is the empty string and an empty
		// `mine` gates NOTHING by the only-on-evidence rule. That is precisely the hole a
		// private scene would fall through: every edit would reach a room that cannot see the
		// scene it is being made in. ROOM_SCOPED only, exactly as the gate above: the pose
		// STREAMS keep flowing (private is not offline, and the far side draws nothing anyway
		// — its own `elsewhereThan` reads our private row as elsewhere).
		const roomScoped = ROOM_SCOPED.has(payload?.type);
		// 60 Q2: which peers took it unreliably (they are owed the trailing keyframe)
		const key = poseKey(payload);
		const fast = !!opts?.fast && key !== null && fastChannelEnabled();
		/** @type {string | null} */
		let text = null;
		/** @type {string[]} */
		const fastPeers = [];
		Object.keys(this.connections).forEach(peerId => {
			const conn = this.connections[peerId];
			if (!conn) return;
			if (!conn.open) {
				// scatter-sync: an APPROVED joiner whose dial-back is still opening gets this after
				// its handshake instead of never (dialBackQueue.js). Room content only — streams
				// are re-derived every frame, and the rest has handshake replies of its own.
				if (roomScoped && this.approvedDialBacks.has(peerId)) this.dialBackQueue.hold(peerId, payload);
				return;
			}
			if (this.withholdFrom(peerId, payload)) return;
			if (fast && this.fastLinks.isOpen(peerId)) {
				if (text === null) {
					try {
						text = JSON.stringify(payload);
					} catch {
						text = '';
					}
				}
				if (text && this.fastLinks.trySend(peerId, text)) {
					fastPeers.push(peerId);
					return;
				}
			}
			this.sendTo(peerId, conn, payload);
		});
		if (key !== null) {
			if (fastPeers.length) this.keyframer.noteFast(key, payload, fastPeers);
			else this.keyframer.noteReliable(key);
		}
	}

	/**
	 * The per-peer half of `broadcast`'s gate (the reasons are written above it), shared with
	 * the dial-back flush and the 60 Q2 trailing keyframe, so a message sent later is judged by
	 * the same rules when it finally goes.
	 * @param {string} peerId @param {any} payload @returns {boolean} true = do not send
	 */
	withholdFrom(peerId, payload) {
		const roomScoped = ROOM_SCOPED.has(payload?.type);
		const gated = STREAM_TYPES.has(payload?.type) || roomScoped;
		if (roomScoped && holdsPrivate()) return true;
		if (HELD_WHILE_PRIVATE.has(payload?.type) && holdsPrivate()) return true;
		// R22 round 36 (rooms): THE HOST, because the unnamed world is a room with an
		// identity now and only the host's row can say which. `null` is a real answer here
		// (we are hosting, so the unnamed room is OURS) — it is OMITTING the argument that
		// would ask round 35's question, which is why it is passed unconditionally.
		if (gated && elsewhereThan(get(peerScenes), myScene()?.scene ?? '', peerId, get(sessionHost))) return true;
		if (roomScoped && gateHolds(peerId)) return true;
		return false;
	}

	/** @param {string} peerId @param {any} conn @param {any} payload */
	sendTo(peerId, conn, payload) {
		try {
			sendToPeer(conn, payload, { counted: false });
		} catch (err) {
			log('error', 'net', 'send failed', { peer: peerId, error: String(err) });
		}
	}

	/**
	 * 60 Q2: the trailing keyframe — a stream's LAST pose, re-sent on the reliable conn to the peers
	 * that got it unreliably, with its original `ps` (a duplicate where the datagram arrived).
	 * Re-checks the gates `broadcast` applies: the peer may have walked into another scene since.
	 * @param {any} payload @param {string[]} peerIds
	 */
	sendReliableTo(payload, peerIds) {
		for (const peerId of peerIds) {
			const conn = this.connections[peerId];
			if (!conn || !conn.open) continue;
			if (this.withholdFrom(peerId, payload)) continue;
			this.sendTo(peerId, conn, payload);
		}
	}

	/**
	 * 60 Q2: open the fast channel to `conn.peer` on `conn`'s RTCPeerConnection (idempotent).
	 * Answers true when it created or already had one there; false when this device has the
	 * channel switched off or the conn exposes no RTCPeerConnection (the reliable path carries on).
	 * @param {any} conn @returns {boolean}
	 */
	openFastChannel(conn) {
		if (!fastChannelEnabled() || !conn?.peer || typeof conn.__tpReceive !== 'function') return false;
		return this.fastLinks.open(conn.peer, conn, conn.__tpReceive);
	}

	/** 60 Q2: forget a peer's fast channel, its sequence numbers and its owed keyframes @param {string} peerId */
	dropFastPeer(peerId) {
		this.fastLinks.close(peerId);
		this.staleFilter.dropPeer(peerId);
		this.keyframer.dropPeer(peerId);
	}

	/** @param {string} message @param {string} [type] @param {{agent?: string}} [mark] 113-consent row 5: a line an agent posted */
	sendMessage(message, type, mark) {
		if(message.startsWith('/')) {
			sceneCommand(message);
		} else {
			// peers take a chat line of at most CHAT_TEXT_MAX characters (wireValidate)
			message = message.slice(0, CHAT_TEXT_MAX);
			if(type === undefined) type = 'sent';
			// 37 R15: a stable id (the history merge keys on it) and the sender's clock
			const at = Date.now();
			const id = this.peer.id + '-' + at.toString(36) + '-' + Math.random().toString(36).slice(2, 7);
			const agent = typeof mark?.agent === 'string' && mark.agent ? mark.agent.slice(0, 64) : undefined;
			addMessage({message: message, type: type, sender: this.peer.id, id, at, ...(agent ? { agent } : {})});
			// on the wire a chat line is `chat` (`info` stays `info`)
			this.broadcast({message: message, type: type === 'sent' ? 'chat' : type, id, at, ...(agent ? { agent } : {})});
		}
	}

	/** @param {any} data @param {{fast?: boolean}} [opts] 60 Q2: see `broadcast` */
	send(data, opts) {
		// viewer perms: a viewer's object CREATIONS never leave this machine — mark
		// them local-only + warn, and skip the broadcast (peers drop them anyway).
		if (gateCreationBroadcast(data)) return;
		// 80a R1: roster changes are tied to the connection that made them
		if (data?.type === 'userdata' && Array.isArray(data.userdata)) data = { ...data, userdata: rosterRowsOut(shareableRosterRows(data.userdata, get(waitingForApproval)), this.peer?.id) };
		// 80a K6: an edit we send of an object we hold is activity (the idle expiry counts from it)
		for (const item of data?.type === 'batch' && Array.isArray(data.items) ? data.items : [data]) {
			const u = item && gatedUuid(item);
			if (!u) continue;
			// 80a K15 "Lock only while editing": the first edit takes the object, its lock going out first
			const claim = claimForEdit(u, releaseEditLock);
			if (claim) this.broadcast(claim);
			touchMyLock(u);
			touchAgentLock(u); // 113-consent row 6: an edit restarts an agent lock's 10 minutes
		}
		// 78-int PL13: a live scene-singleton edit says it is one (`by`, additive; older peers ignore it)
		const by = noteLocalSceneEdit(data);
		if (by) data.by = by;
		// protocol 2: a thing just made here goes as itself (geometries.sendCreated, `made`); its chat note names the
		// kind from what it is (a light and a group never had a note)
		const madeObject = data.type === 'object' && data.made === true ? data.element?.object : null;
		if (madeObject && !/Light$/.test(String(madeObject.type))) {
			const kind = String(madeObject.userData?.geometryParams?.gtype ?? data.element?.geometries?.[0]?.type ?? madeObject.type).replace(/Geometry$/, '');
			// wire-info-batch: inside a batch (an AI build, a paste, an array) the notes wait and leave as ONE
			// line after the envelope (wireBatch.afterWireBatch): one note per object flushed the envelope per object
			if (wireBatchOpen()) {
				if (!this.createdKinds.length) afterWireBatch(() => {
					const note = createdNote(this.createdKinds.splice(0));
					if (note) this.sendMessage(note, 'info');
				});
				this.createdKinds.push(kind);
			} else this.sendMessage('created a ' + kind, 'info');
		}
		this.broadcast(data, opts);
	}

	/**
	 * A refused goodbye report leaves the row to the local reaper (checkLocks): one pass now stamps it, one
	 * after the grace prunes it if still nothing reaches it. One sweep at a time; a report during it earns
	 * one more.
	 */
	sweepRosterLater() {
		if (this.goneReportSweep) {
			this.goneReportAgain = true;
			return;
		}
		checkLocks();
		this.goneReportSweep = setTimeout(() => {
			this.goneReportSweep = null;
			checkLocks();
			if (this.goneReportAgain) {
				this.goneReportAgain = false;
				this.sweepRosterLater();
			}
		}, ROSTER_GRACE_MS + 1000);
	}

	/**
	 * 80a K3: the answer to an edit we refused (we hold the object): the object as it is here, sent
	 * to the peer that edited it, as an arrival heal (`override`), which replaces its copy in place.
	 * A flow edit is answered with the flow documents. Nothing when the object is gone here.
	 * @param {string} peerId @param {string} uuid @param {boolean} flow @param {any} [via] the connection the edit came on
	 */
	healLockedEdit(peerId, uuid, flow, via) {
		const conn = via?.open ? via : this.connections[peerId];
		if (!conn?.open) return;
		if (flow) {
			sendNodes(peerId);
			return;
		}
		healObjectTo(conn, uuid);
	}

	/**
	 * 80a R1: is a request of ours to `from` still open?
	 * @param {string} from
	 */
	askingOnly(from) {
		if (get(sessionHost) === from || this.approvedBy.has(from)) return false;
		return get(waitingForApproval).some((/** @type {any} */ w) => w[0] === from && w[1] === 'pending');
	}

	/**
	 * A RETURNING GUEST DIALS ITS HOST AND PROVES ITSELF — after its own reload (`reload`) or while the
	 * host reloads (`away`). Nothing but the exchange crosses the link until the host has answered too;
	 * the host's id is whitelisted so its dial-back links, and its messages wait behind the gate.
	 * @param {string} hostId @param {'reload' | 'away'} why @returns {boolean} dialled
	 */
	relinkHost(hostId, why) {
		const secret = this.rj.hostSecret(hostId);
		if (!secret || !this.peer || this.peer.disconnected) return false;
		const roster = /** @type {any[]} */ (get(userdata));
		if (!roster.some((/** @type {any} */ u) => u[0] === hostId)) userdata.set(/** @type {any} */ ([...roster, [hostId, '', '']]));
		const stale = this.connections[hostId];
		if (stale && !stale.open) {
			delete this.connections[hostId];
			try { stale.close(); } catch (e) { /* never opened */ }
		}
		// a dial the server did not refuse may still open (a host page still booting answers late); a refusal comes back at once
		const away = this.hostAway?.id === hostId ? this.hostAway : null;
		// a dial that left before the host's page was registered again can be lost by the server without a word, so no
		// single dial may hold the window: the first gets RELINK_MS to open, each later one 15 s more (a host page that is
		// slow to boot), never past the window's end (5 s at the least)
		const opens = away ? Math.max(5000, Math.min(away.at + REJOIN_WINDOW_MS - Date.now(), RELINK_MS + HOST_DIAL_STEP_MS * Math.max(0, away.tries - 1))) : RELINK_MS;
		this.rj.begin(hostId, 'guest', secret, {
			onOk: () => this.hostProven(hostId, why),
			onFail: (reason) => {
				// a dial that never opened is not a failed check (the host may still be booting): while
				// it is away, drop that dial and try the next one; anything that DID open and failed stops
				// …and one that opened but heard nothing back is a page too busy to answer yet: the same, never a failed check
				// …and so is one whose host proved itself but never put its own question ('unasked': we sent nothing)
				const quiet = reason === 'unreached' || reason === 'silent' || reason === 'unasked';
				if (quiet && this.hostAway?.id === hostId) {
					this.dropHostLinks(hostId);
					this.nextHostDial();
					return;
				}
				this.hostNotProven(hostId, quiet ? 'gone' : 'proof');
			}
		}, opens);
		this.connectToPeer(hostId, true);
		return true;
	}

	/**
	 * AN AGENT'S PAGE ANSWERS ITS HOST THAT CAME BACK EMPTY. An agent's page is never a source of world, so it answers
	 * no full-state request. One case is left with nobody to answer at all: the host's page reloaded while only agent
	 * pages were connected, and came back holding nothing. Then the session's scene exists on the agent's page alone,
	 * and the host never got it back. So after the host PROVED it is back on this link (the secret it gave this page),
	 * a first `getobjects` that says it holds 0 objects is answered, and the requests of that same ask: until the last
	 * of them (the last of STATE_PULLS) or HOST_RETURN_ANSWER_MS after the first answer, whichever is first. A repeat
	 * of the empty-handed ask inside that time is answered too; an ask from a host that holds anything (it restored,
	 * or opened a scene) is not, as before, and ends it.
	 * @param {string} peerId @param {any} data a request an agent's page leaves unanswered
	 */
	answersReturnedHost(peerId, data) {
		const row = this.hostReturned.get(peerId);
		if (!row) return false;
		const now = Date.now();
		if (get(sessionHost) !== peerId || now - row.at > HOST_RETURN_MS || now > row.until) {
			this.hostReturned.delete(peerId);
			return false;
		}
		if (data.type === 'getobjects') {
			if ((data.count ?? 0) !== 0) {
				this.hostReturned.delete(peerId);
				return false;
			}
			if (row.empty === null) {
				row.empty = true;
				row.until = now + HOST_RETURN_ANSWER_MS;
			}
		}
		if (!row.empty) return false;
		if (data.type === STATE_PULLS[STATE_PULLS.length - 1]) this.hostReturned.delete(peerId);
		return true;
	}

	/**
	 * A PAGE THAT CAME BACK FROM A RELOAD SENDS ITS OLDER COPY. Restoring its last session, it adds every saved object
	 * it does not hold and sends each as a plain create. One that was removed in the session since that copy was
	 * written would come back on every page. So from a peer that PROVED itself back (the reconnect secret), a plain
	 * create of an object this page knows was removed BEFORE that return is not applied, and the removal is said
	 * again, as the ordinary `delete` of this page (the far side's roles and locks judge it as ever). Saying it stamps
	 * the removal anew, later than the return, so it is said once; and what that peer removes and makes again after
	 * its return (its own Undo) is applied as ever. So is a create that says it is new work (`made`) or replaces
	 * (`override`, `replace`); a view-only page takes everything as ever.
	 * @param {string} peerId @param {any} data
	 */
	staleRecreate(peerId, data) {
		const returned = this.returnedAt.get(peerId);
		if (returned === undefined) return false;
		if (data?.type !== 'object' || data.made === true || data.override === true || data.replace === true) return false;
		const ids = namedUuids(data);
		if (ids.length !== 1) return false;
		const removed = goneAt(ids[0]);
		if (removed === undefined || removed >= returned || isViewer() || holdsObject(ids[0])) return false;
		noteLoadFailed(ids[0]); // an announced object that will not arrive: the progress does not wait for it
		this.broadcast({ type: 'delete', uuid: ids[0], peerId: this.peer?.id });
		return true;
	}

	/**
	 * A removal a heal's ask stands for, as the `delete` from that peer it is: through the whole receive chain, marked
	 * so that a gate that would keep it for later drops it instead (editStamps.markHealRemoval).
	 * @param {any} conn @param {(data: any) => void} dispatch
	 * @returns {(uuid: string, at?: number) => void} `at`: when the asker removed it (never later than now)
	 */
	healRemover(conn, dispatch) {
		return (uuid, at) => dispatch(markHealRemoval({ type: 'delete', uuid, peerId: conn.peer }, Math.min(at ?? Infinity, sessionNow())));
	}

	/** The host answered: we are in its session again. @param {string} hostId @param {'reload' | 'away'} why */
	hostProven(hostId, why) {
		const name = this.hostAway?.id === hostId ? this.hostAway.name : null;
		if (this.hostAway?.id === hostId) {
			clearTimeout(this.hostAway.timer);
			this.hostAway = null;
		}
		if (!get(sessionHost)) sessionHost.set(hostId);
		this.approvedBy.add(hostId);
		this.cameBack.add(hostId);
		if (why === 'away') {
			this.hostReturned.set(hostId, { at: Date.now(), until: Infinity, empty: null });
			this.sawReturn.add(hostId);
			this.returnedAt.set(hostId, sessionNow());
		}
		confirmRosterRows(hostId); // 80a R1
		this.announceJoinedHost(hostId, undefined, this.connections[hostId]);
		settleRejoin('joined');
		log('info', 'net', 'the host proved it is back, linked again', { peer: hostId });
		if (why === 'away') showToast('Linked again with ' + (name || peerLabel(hostId)) + '.', undefined, { play: 'wifi' });
	}

	/**
	 * The id we dialled could not show it is our host (or never came back): stop, drop every link to it,
	 * and say so. No retry against an id that failed the proof. @param {string} hostId @param {'proof' | 'gone'} reason
	 */
	hostNotProven(hostId, reason) {
		if (this.hostAway?.id === hostId) {
			clearTimeout(this.hostAway.timer);
			this.hostAway = null;
		}
		this.rj.forget(hostId);
		this.dropHostLinks(hostId);
		this.openedPeers.delete(hostId);
		userdata.set(/** @type {any} */ (get(userdata)).filter((/** @type {any} */ u) => u[0] !== hostId));
		waitingForApproval.set(/** @type {any} */ (get(waitingForApproval)).filter((/** @type {any} */ w) => w[0] !== hostId));
		settleRejoin('failed');
		peers.update((value) => value);
		log('warn', 'net', reason === 'proof' ? 'the host could not be verified, not linked' : 'the host did not come back', { peer: hostId });
		showToast(reason === 'proof' ? 'Could not verify the host. Join again with the invite.' : 'The host has not come back. Join again with the invite.', undefined, { play: 'wifi-off' });
	}

	/** Close every link to `hostId` (ours and its) and mark them so nothing more is read from them. @param {string} hostId */
	dropHostLinks(hostId) {
		const mine = this.connections[hostId];
		delete this.connections[hostId];
		/** @type {any[]} */
		const links = [mine, ...(/** @type {any} */ (this.peer)?.connections?.[hostId] ?? [])];
		for (const c of links) {
			if (!c) continue;
			c.__rjRefused = true;
			try { c.close(); } catch (e) { /* already closed */ }
		}
	}

	/** Our host said its page is going away and may come back: wait for it, then dial it a few times. @param {string} hostId */
	waitForHost(hostId) {
		if (this.hostAway) clearTimeout(this.hostAway.timer);
		quietLeaveOnce(hostId); // its own notice below, not "<name> disconnected"
		// its name as we know it now: its roster row may be gone by the time it is back
		this.hostAway = { id: hostId, at: Date.now(), tries: 0, timer: null, name: peerLabel(hostId) };
		showToast(this.hostAway.name + ' (the host) is reloading. You will be linked again when it is back.', undefined, { play: 'wifi-off' });
		this.nextHostDial();
	}

	/** One more dial to a reloading host after the next wait, or the end of the window. */
	nextHostDial() {
		const away = this.hostAway;
		if (!away) return;
		clearTimeout(away.timer);
		const wait = HOST_BACK_WAITS[Math.min(away.tries, HOST_BACK_WAITS.length - 1)];
		away.timer = setTimeout(() => {
			if (this.hostAway !== away) return;
			if (Date.now() - away.at > REJOIN_WINDOW_MS || away.tries >= HOST_BACK_WAITS.length) {
				this.hostNotProven(away.id, 'gone');
				return;
			}
			away.tries++;
			if (!this.relinkHost(away.id, 'away')) this.nextHostDial();
		}, wait);
	}

	/**
	 * 80a R1: the session we joined, to our guests (or one link).
	 * @param {string | null} hostId @param {any} [conn] @param {any} [hostLink] the host's link, when it may not be open yet
	 */
	announceJoinedHost(hostId, conn, hostLink) {
		if (!hostId) return;
		const go = () => {
			if (get(sessionHost) !== hostId && !this.approvedBy.has(hostId)) return;
			const cur = this.connections[hostId];
			if (!cur?.open && !hostLink?.open) {
				// approved before its link opened (the dial-back): say it once that link is up. The dial-back, not
				// whatever sits under the host's id now — that can still be our own request, which never opens
				const link = hostLink ?? cur;
				if (link && typeof link.once === 'function' && !link.__tpAnnounceWait) {
					link.__tpAnnounceWait = true;
					link.once('open', () => setTimeout(() => {
						link.__tpAnnounceWait = false;
						go();
					}, 0));
				}
				return;
			}
			const msg = { type: 'hosts', hosts: [hostId], joined: true };
			if (conn) {
				if (conn.peer !== hostId && conn.open) sendToPeer(conn, msg);
			} else if ([...this.openedPeers].some((/** @type {string} */ id) => id !== hostId)) this.broadcast(msg);
		};
		if (!get(pendingConnectDecision)) return go();
		/** @type {(() => void) | null} */ let stop = null;
		stop = pendingConnectDecision.subscribe((pending) => {
			if (pending) return;
			queueMicrotask(() => {
				stop?.();
				go();
			});
		});
	}

	/**
	 * 80a R1: roster changes are tied to the connection that made them.
	 * @param {string} peerId
	 */
	dropKnocksVia(peerId) {
		for (const [hostId, via] of [...this.joinedVia]) {
			if (via !== peerId) continue;
			this.joinedVia.delete(hostId);
			if (get(sessionHost) === hostId || this.connections[hostId]?.open) continue;
			this.approvedBy.delete(hostId);
			if (get(waitingForApproval).some((/** @type {any} */ w) => w[0] === hostId)) cancelOutboundRequest(hostId);
			else {
				const knock = this.connections[hostId];
				if (knock && !knock.open) {
					delete this.connections[hostId];
					try { knock.close(); } catch { /* never opened */ }
				}
			}
		}
	}

	/**
	 * What decides whether this sender may name new peers, change other peers' rows or say they have
	 * gone (rosterTrust.js): the host we joined, a peer that approved us, or one we are still asking.
	 * @param {string} from
	 */
	rosterTrustFor(from) {
		const roster = /** @type {any[]} */ (get(userdata));
		return {
			from,
			speaksForSession:
				get(sessionHost) === from || this.approvedBy.has(from) || get(waitingForApproval).some((/** @type {any} */ w) => w[0] === from),
			known: (/** @type {string} */ id) => roster.some((u) => u[0] === id)
		};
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
	{ name: 'behaviours', late: true, msgs: () => behaviourPayloads() }
]);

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
function pushWorldState(peerId) {
	/** @type {any} */
	const peer = get(peers);
	const conn = peer?.connections?.[peerId];
	if (!conn?.open) return;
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
// 2.0 TEMP-19: a game module that loads after the handshake (a game opened while peers are in) is announced again, in
// the handshake's own shape minus `fc` (the fast channel is already agreed); a peer that has it does nothing
registerGameModulesAnnounce(() => {
	/** @type {any} */
	const peer = get(peers);
	for (const conn of Object.values(peer?.connections ?? {})) {
		if (!(/** @type {any} */ (conn)?.open)) continue;
		try {
			sendToPeer(conn, { type: 'modules', versions: moduleVersions(), appVersion: APP_VERSION, sha: COMMIT_SHA, dev: myDevice(get(isVRMode)), proto: WIRE_PROTO, features: myFeatures({ fc: fastChannelEnabled() }) });
		} catch {}
	}
});
