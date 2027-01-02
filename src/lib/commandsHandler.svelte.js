import { parseCheckedObject, embeddedOnlyManager, checkGltf, refusal } from './loadGuard.js';
import { isObjectUuidList } from './wireValidate.js';
import { noteWireError } from './wireErrors.js';
import { wetOf } from './weather/rainCore.js';
import * as THREE from 'three';
import { notifyOn } from './notifyPrefs';
import { globalScene, objectsGroup, showGrid, TControls, lockedObjects, selectedObject, globalCamera, peerHands, pokeScene, noteVisibility, beginSceneBatch, endSceneBatch } from '../stores/sceneStore.js';
import { receiveMapSlot, receiveTexTransform, receiveRelief, receiveNormalStrength } from '$lib/materialMapReceive.js';
import { unlinkMaterial } from '$lib/materialSharing';
import { createSendTrack } from './wire/sendTrack.js';
import { gltfWriterReady, loadGltfWriter, newGltfExporter } from './gltfWriter.js'; // the writer loads when something is written
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createGeometry, createLight, createGroup, sendCreated } from '$lib/geometries.svelte'
import { lightsAnnounced, lightsArrive, lightsLeave, lightsReplace, shadowsInUse, switchShadow, switchVisible, takeLight } from '$lib/render/lightSet.js'
import { loadSoft, softNow } from '$lib/softbody/softProps.js'
import { applyMap, switchMaterialType, setMaterialParam, applyMaterials, isMultiMaterial, serializeMeshWithGroups } from '$lib/materialsHandler'
import { recordObjectPresence } from '$lib/history'
import { receiveSubdiv, receiveModifiers } from '$lib/subdivProp'
import { voicePeerDisconnected } from '$lib/voiceChat'
import { physicsPeerDisconnected, physicsShapeChanged } from '$lib/physics'
import { dropPeerCursor } from '$lib/nodesHandler'
import { dropPeerQuality } from '$lib/networkQuality'
import { dropPeerClock, forgetClockPings } from '$lib/musicClock'
import { applyRemoteDevice } from '$lib/audioDevices'
import { applyRemoteSectionCut } from '$lib/sectionCuts' // section-cut
import { sessionHost, dropPeerJoined, noteSnapshotAnswered } from '$lib/connectionState'
import { acceptedLockRows, mergeLockRows, sortLockTable, stampRestoredRows } from '$lib/lockTrust'
import { withObjectRevs, adoptObjectRevs, heldBeforeObject, dropMeshRev } from '$lib/meshGeoApply'; // Q10 part 2: mesh revision stamps ride `object`
import { lockMessage, myClaim, raceFloor } from '$lib/lockHeld'
import { sessionNow } from '$lib/sessionClock'
import { noteDeleted, stillArriving } from '$lib/lockDeleted'
import { environment, editEnvSky } from '$lib/environment'
import { hasAnimatedImport, sendAnimatedImport, setAnimationState, setClipRefs, setAnimGraph, attachToSocket, dropAllAnimatedImports, setVrmExpression } from '$lib/animatedImports'
import { dropAllAnimations } from '$lib/animationPreview'
import { parkAnimatedAtBase, setBaseVisible } from '$lib/flowRuntime'
import { stripEditOverlays } from '$lib/editOverlays'
import { vectorWireElement, rebuildVectorFromRecord } from '$lib/vector/vectorGate.js' // 64-vector (a boot leaf)
import { isPristinePackRef, stubElementOf } from '$lib/packRefs'
import { withTwins, attachTwinsFromGltf } from '$lib/ktx2Twins'
import { restoreGltfNames } from '$lib/gltfNames'
import { normalizeLodGroup } from '$lib/lodGroupCore'
import { normalizeFluid } from '$lib/sim/fluidCore.js'; // 36-sim
import { applyLatticeMessage } from '$lib/lattice/latticeActions.js'; // 111 deform
import { markLatticesDirty } from '$lib/lattice/latticeRuntime.js';
import { normalizeEmitter, normalizeInteraction } from '$lib/sim/fluidEmitterCore.js'; // 36-fb F23
import { applyFlowPathTo } from '$lib/sim/flowPathObject.js'; // 36-fb F24
import { normalizePortal, normalizeCheckpoint } from '$lib/gameLevels/objects.js'; // 93 LP1 / LP3
import { applyTextPathTo, bumpTextTurn } from '$lib/textPathObject.js'; // 64 D2
import { runSceneClearHandlers } from '$lib/moduleSDK'
import { storedVisitorBlock } from '$lib/playVisitors.js'
import { cleanTag } from '$lib/worldSound/surfaces.js'
import { privateSceneCleared } from '$lib/privateHold.js' // a leaf
import { readHiddenNodes } from '$lib/gltfTruth.js'
import { clearNotes } from '$lib/annotationsHandler'
import { isViewer, refusePart, warnViewerReadOnly, clearInboundDraftFlags } from '$lib/objectPermissions'
import { isHeldOut, peerLabel } from '$lib/peerModeration' // 55 A9
import { get, writable } from 'svelte/store'
import { addMessage, loading, loadingcount, showToast, fixLight, specatorMode } from '../stores/appStore';
import { dropWireErrors } from './wireErrors';
import { peers, userdata } from '../stores/appStore';
import { startMarkValue } from './startSettings';
import { mergeRowMeta } from '$lib/peoplePresence' // uir-people: the optional status on roster slot 6
// 27-G (audit H6): removing an object frees NOTHING on the GPU. These free what only
// the departing object was using, and never what the rest of the scene still holds.
import { disposeTree, keepSet } from '$lib/disposeTree';
import { safeStorage } from './safeStorage';
// 26-A: the backlog is a reading the Statistics panel wants and sceneBudget cannot
// reach — it REGISTERS rather than importing us, the registerDiagnosticsSection shape.
import { registerMetricSource, ingestVerdict, profileFor, AGENT_PAGE_OBJECTS } from './sceneBudget';
import { agentRequested } from './agent/agentMode.js'; // a leaf (safeStorage only)
import { globalRenderer } from '../stores/sceneStore.js';
import { yieldToEventLoop } from './sceneLoader';
// 33 (L4): the scene going away is when its modules may be left behind (a leaf)
import { noteSceneLeaving } from './sceneScope';
import { withoutScratchUserData } from './userDataKeys.js'; // fix-autosave-stamp
import { objectToJSON, losesPoints, slotLayoutOf } from './slotGroups.js'; // 105: one serializer for slot groups (+ row 6: the glTF send)
import { markConstraintsDirty } from './rig/constraintHub.js'; // 102 M7 (the solver loads on first use)
import { embedRestore } from './embedHook.js'; // embed-followups: a clear takes the scene's embed lists with it
import { lazyOnce } from './lazyOnce.js';
import { sendToPeer } from './wire/send.js';
/** 102b-embed row 16: materialVariants.js (re-exports the core's check), loaded by the first `variants` message */
const withVariantsCore = lazyOnce(() => import('$lib/materialVariants.js'));

//Access scene Store
let scene = $state();
globalScene.subscribe(value => { scene = value });

//Access objects Store
let sceneObjects = $state();
objectsGroup.subscribe(value => { sceneObjects = value });

//Access peers Store
let peer = $state();
peers.subscribe(value => { peer = value });

//Access object controls
let controls = $state();
TControls.subscribe(value => { controls = value });

//Access locked objects
let locked = $state();
lockedObjects.subscribe(value => { locked = value });

//Access selected object
let selected = $state();
selectedObject.subscribe(value => { selected = value });

//Access userdata
let users = $state();
userdata.subscribe(value => { users = value });

//Access specatorMode
let specating = $state();
specatorMode.subscribe(value => { specating = value });

//Access globalCamera
let camera = $state();
globalCamera.subscribe(value => { camera = value });



export function userData(data) {
    // 27-A (audit H1): the roster applier called .forEach on whatever arrived. A malformed
    // `userdata` threw out of the dispatcher, which had no try/catch — the A1 note below
    // records the same class of failure in `spectator`.
    if (!Array.isArray(data)) return;
    data.forEach(element => {
        if (!Array.isArray(element) || typeof element[0] !== 'string') return;
        // 55 A9: a roster written before the sender heard a kick must not re-whitelist
        // the peer it removed
        if (isHeldOut(element[0])) return;
        // a ROSTER row (the whitelist of peers in this session; entry [0] of every roster is the
        // sender's view of itself and ours of us), NEVER a host change — the session host is
        // `sessionHost`, set only to the peer that approved our request. The old wording ("received
        // new approved host") logged our own id on every roster and read as a takeover (55, 41's note).
        if (!users.some(u => u[0] === element[0])) {
            console.log('roster: added peer ' + element[0])
            users.push(element)
        }
        else
        {
            let index = users.findIndex(u => u[0] === element[0]);
            if (element[1] != '') users[index][1] = element[1];
            if (element[2] != '') users[index][2] = element[2];
            // avatar config (slot 5) from newer clients
            if (element[5]) users[index][5] = element[5];
            // 55 A7: the peer's kind (slot 6, `{kind: 'agent'}`) — self-declared presence
            // uir-people: + the optional status (Available / Busy / Away), latest-wins on its OWNER's stamp,
            // and never taken for our own row ($lib/peoplePresence)
            if (element[6] && typeof element[6] === 'object') users[index][6] = mergeRowMeta(users[index][6], element[6], { self: element[0] === get(peers)?.peer?.id });
        }

    })
    userdata.set(users);

    //Trigger reactivity for UI list of objects
    userdata.update((value) => value);
}

// A1 crash guards. Both halves of this used to assume the peer is in OUR roster and
// has an avatar mesh in OUR scene, and neither is a safe assumption: `findIndex`
// answers -1 for a peer we have no row for, and `users[-1][3]` throws out of the
// message dispatcher, which has no try/catch — so one stray message takes the whole
// connection handler down. Load-bearing the moment room gating hides a peer standing
// in another scene: their avatar is legitimately not in the scene, and their watch
// message must land harmlessly rather than crash the page.
export function spectator(data, spectator) {
    if ( spectator === 'false') {
        let index = users.findIndex(u => u[0] === data.peerId);
        if (index < 0) return;
        users[index][3] = null;
        return;
    }
    // park the avatar out of shot only if there IS one
    const avatar = scene?.getObjectByName(data.peerId);
    if (avatar) avatar.position.set(0, 1000, 0);
    let index = users.findIndex(u => u[0] === data.peerId);
    if (index < 0) return;
    users[index][3] = spectator;
}

export function cameraSettings(data) {
    // console.log('peer sent camera settings: ' + data.fov);
    if ( data.fov ) {
        let index = users.findIndex(u => u[0] === data.peerId);
        // the same guard, same reason: a peer with no roster row here is not one we
        // can be watching either, so there is nothing to record and nothing to apply
        if (index < 0) return;
        users[index][4] = data.fov;
        //update camera fov if watching peer camera
        if (specating === data.peerId)
        {
            camera.fov = data.fov;
            camera.updateProjectionMatrix();
        }
    }

}

export function sceneCommand(command) {
    if (command.startsWith('/')) {
        console.log('Executing command: ' + command);
        if (command.startsWith('/clear')) {
            if (command.split(' ')[1] == 'all')
            {
                // 15-J: viewer send-gate — peers drop a viewer's clearscene (cloud
                // capability gate), so clearing locally would only desync this client.
                if (isViewer()) { warnViewerReadOnly('View-only. Ask an editor to clear the scene.'); return; }
                clearSceneLocal({ shared: true });
                peer.send({type: 'clearscene', peerId: peer.peer.id});
            } else {
                let object = sceneObjects.getObjectByProperty('uuid', command.split(' ')[1])
                if (refusePart(object)) return;
                if (object != null) {
                    // the undo entry is a toJSON SNAPSHOT (history.captureObjectSnapshot),
                    // not a live reference, so freeing the buffers here cannot strand it
                    recordObjectPresence('delete', object);
                    noteDeleted(object);
                    const keep = keepSet(sceneRoot(), object);
                    for (const shadow of lightsLeave(object)) keep.add(shadow); // drawn dark until the programs without them are there
                    // parent-aware so nested objects are removed too
                    (object.parent ?? sceneObjects).remove(object);
                    disposeTree(object, { keep });
                }
                peer.send({type: 'delete', uuid: command.split(' ')[1], peerId: peer.peer.id});
            }
        }
        else if (command.startsWith('/grid')) {
            if (command.split(' ')[1] == 'on')
            {
                showGrid.set(true);
                safeStorage.removeItem('showGrid')
            }
            else if (command.split(' ')[1] == 'off')
            {
                showGrid.set(false);
                safeStorage.setItem('showGrid', false);
            }
        }
        else if (command.startsWith('/create')) {
                // the first cloth or rope waits for its code: created later without this, it would reach nobody and have no undo
                if (/^\/create (Cloth|Rope)\b/i.test(command) && !softNow()) return void loadSoft().then(() => sceneCommand(command), () => {});
                let uuid = createGeometry(command);
                console.log(uuid + ' created');
                if(uuid != null) {
                sendCreated(uuid);
                recordObjectPresence('create', sceneObjects.getObjectByProperty('uuid', uuid));
                }
                if (uuid != null) peer.send(lockMessage([uuid], peer.peer.id));

                // the environment rig lights every preset except Classic —
                // only nag about missing lights in Classic
                if (get(environment).preset === 'classic') {
                    fixLight.set(true);
                    sceneObjects.traverse((object) => {
                        if (object.isLight) {
                            fixLight.set(false);
                        }
                        });
                }
        }
        else if (command.startsWith('/light')) {
                let uuid = createLight(command);
                console.log(uuid + ' created');
                if(uuid != null) {
                sendCreated(uuid);
                recordObjectPresence('create', sceneObjects.getObjectByProperty('uuid', uuid));
                }
                if (uuid != null) peer.send(lockMessage([uuid], peer.peer.id));
        }
        else if (command.startsWith('/group')) {
                let uuid = createGroup(command);
                console.log(uuid + ' created');
                if(uuid != null) {
                sendCreated(uuid);
                recordObjectPresence('create', sceneObjects.getObjectByProperty('uuid', uuid));
                }
                if (uuid != null) peer.send(lockMessage([uuid], peer.peer.id));
        }
        else if (command.startsWith('/transform')) {
            const regex = /(\translate|\.rotate|\.scale)/i;
		    if (!regex.test(command.split(' ')[1]))
            controls.setMode( command.split(' ')[1])
            else
            console.log('Invalid command: ' + command);
        }
        else if (command.startsWith('/select')) {
            let uuid = command.split(' ')[1]
            if(sceneObjects.getObjectByProperty( 'uuid' , uuid) != null) {
                console.log(locked.filter(lockedUuid => lockedUuid[1] === uuid));
                if(locked.length != 0){
                    console.log(locked)
                    if(!locked.filter(lockedUuid => lockedUuid[1] === uuid)) {
                        controls.attach(sceneObjects.getObjectByProperty( 'uuid' , uuid));
                        peer.send(lockMessage([command.split(' ')[1]], peer.peer.id));
                    } else {
                        console.log('Object ' + uuid + ' already locked by ' + locked.find(lockedUuid => lockedUuid[1] === uuid)[0]);
                    }
                } else {
                    controls.attach(sceneObjects.getObjectByProperty( 'uuid' , uuid));
                    peer.send(lockMessage([command.split(' ')[1]], peer.peer.id));
                }
            }
            else
            console.log('Object uuid not found: ' + command.split(' ')[1]);
        }
        else if (command.startsWith('/list')) {
            addMessage({message: "List of objects:", type: '', sender: 'SYSTEM'});
            sceneObjects.children.forEach((mesh, index) => {
                addMessage({message: 'name: \"' + mesh.name + '\" uuid: ' + mesh.uuid, type: 'info', sender: index})
            }
        );
        }
    }
    //Trigger reactivity for UI list of objects
    pokeScene();
}

/**
 * Full local scene wipe (both the local /clear all and the clearscene message):
 * objects, module viewport content, annotations, locks and byte registries.
 */
/** The scene ROOT for keep-set purposes. Scene-root helpers share resources with real
 * meshes on purpose (an onion-skin ghost shares its source mesh's geometry), so a keep
 * set computed over the replicated group alone would free things still being drawn. */
function sceneRoot() {
    return scene ?? sceneObjects;
}

/** @param {{shared?: boolean}} [opts] `shared`: the room clears together (a replicated
 * `/clear all` or a peer's `clearscene`); absent = only this peer's world is replaced (a
 * travel, a non-replicated load), which must not outrank the room's live game state (78 F16) */
export function clearSceneLocal(opts = {}) {
    // 33 (L4): what the scene uses is read BEFORE anything is wiped — those are the
    // modules a replacement may leave behind (sceneScope)
    noteSceneLeaving();
    controls?.detach();
    // 26-B: anything still parked in the ingest queue belongs to the scene being wiped
    dropIngestQueue();
    clearLoadingBatch();
    // 27-G: `clear()` drops the references and frees nothing, so a session that opens and
    // clears several scenes pays for every one of them until the context dies.
    const doomed = sceneObjects ? [...sceneObjects.children] : [];
    if (doomed.length) {
        const keep = keepSet(sceneRoot(), doomed);
        for (const child of doomed) {
            noteDeleted(child, true);
            disposeTree(child, { keep });
        }
    }
    sceneObjects?.clear();
    privateSceneCleared(); // a private open that stopped half way: its objects are gone now
    runSceneClearHandlers({ shared: !!opts.shared }); // modules remove their scene-root content
    clearNotes();
    lockedObjects.set([]);
    // the embed lists (public events / values, allowed pages) belong to the scene being wiped:
    // without this a Clear, or a peer's clearscene, left them to be saved with the next scene.
    // A load restores its own key right after this clear; Undo of a Clear re-applies its
    // snapshot (applySession), which carries the key, so both get theirs back.
    embedRestore(null);
    // animated-import bytes/mixers are per-object — all gone now
    dropAllAnimatedImports();
    // authored clips were the one registry a wipe used to leak (dropAnimation had
    // no call site at all before 17-E)
    dropAllAnimations();
    pokeScene();
}

/** A peer wiped the shared scene @param {string} peerId */
export function applyClearScene(peerId) {
    clearSceneLocal({ shared: true });
    showToast(peerId + ' cleared the scene');
}

/**
 * A peer's lock table (handshake / room arrival). `from` is the connection it arrived on:
 * the session host's rows may name anyone, any other sender's only itself, and a sender
 * that may not lock adds nothing (`acceptedLockRows`). Rows already held are not repeated.
 * @param {any} lockeditems @param {string} from @param {boolean} fromHost @param {boolean} mayLock
 */
export function lockRestore(lockeditems, from, fromHost, mayLock) {
    // 27-A: same trust, same fix — a non-array here threw inside the handshake.
    if (!Array.isArray(lockeditems)) return;
    const accepted = acceptedLockRows(lockeditems, { from, selfId: peer?.peer?.id, fromHost, mayLock });
    // 80a K3: the same stamp rule as a `lock` set (geometries.lockGeometry)
    const now = sessionNow();
    const rows = stampRestoredRows(accepted, locked, myClaim, now, { from, fromHost, floor: raceFloor(from, now) });
    // 80a K6: the sender's own rows are its whole held set (sendHandshake sends myLockRows), like a `lock`
    // set: what it let go of while a link was down goes, what it still holds keeps the stamp stored before
    const rest = locked.filter((/** @type {any} */ l) => l[0] !== from);
    if (!rows.length && rest.length === locked.length) return;
    locked = sortLockTable(mergeLockRows(rest, rows, { replace: !!fromHost }));
    lockedObjects.set(locked);
}

/** peers whose next teardown says nothing (a host that is reloading has its own notice) @type {Set<string>} */
const quietLeaves = new Set();
/** The next `handleDisconnected` of `peerId` shows no "disconnected" toast. @param {string} peerId */
export function quietLeaveOnce(peerId) {
    quietLeaves.add(peerId);
}

export function handleDisconnected(peerId) {
    console.log(peerId + ' disconnected');
    // Full per-peer teardown, idempotent so it's safe to run from both the
    // conn-close path AND a relayed 'disconnected' message. Toast only while the
    // peer is still known, so relayed duplicates don't stack toasts (172).
    delete rosterFirstSeen[peerId];
    const known = users.some((/** @type {any} */ u) => u[0] === peerId);
    const quiet = quietLeaves.delete(peerId);
    // the NAME the roster knows them by, not the raw id (78 PL34)
    if (known && !quiet && notifyOn('peerLeft')) showToast(peerLabel(peerId) + ' disconnected', undefined, { play: 'wifi-off' }); // profile-notify: Settings ▸ Interface ▸ Notifications
    users = users.filter(u => u[0] !== peerId);
    // 107b G1: what the host let this guest's assistant do for the session goes with them
    import('$lib/ai/showGrants.js').then((m) => m.dropGuest(peerId)).catch(() => {});
    // settings-map-114: so does what the host's trust book holds for it
    import('$lib/agent/confirmGate.js').then((m) => m.trustPeerLeft(peerId)).catch(() => {});
    userdata.set(users);
    userdata.update((value) => value);
    // release every remote lock this peer held, keyed by peer id (the checkLocks
    // uuid-based loop mis-handled this and could strand or wrongly drop locks)
    locked = locked.filter((/** @type {any} */ l) => l[0] !== peerId);
    lockedObjects.set(locked);
    // drop their VR hand markers
    peerHands.update((map) => {
        const next = { ...map };
        delete next[peerId];
        return next;
    });
    dropPeerCursor(peerId);
    dropPeerQuality(peerId); // N3: drop the peer's network-quality telemetry
    dropWireErrors(peerId); // 27-A: and its wire-failure counters (golden rule 3)
    dropPeerClock(peerId); // 23-A2: and their clock-offset samples
    forgetClockPings(peerId);
    // CN: host bookkeeping — the host leaving means we're no longer "joined"
    if (get(sessionHost) === peerId) sessionHost.set(null);
    dropPeerJoined(peerId);
    voicePeerDisconnected(peerId);
    physicsPeerDisconnected(peerId);
    // 26-B (audit M2): the objects they were sending are never coming. Clearing the
    // batch here is what stops "Receiving objects: 3/40" living forever on screen, and
    // it drops the parked queue so a half-sent scene does not trickle in afterwards.
    if (loadingSender === peerId) {
        const left = /** @type {string[]} */ (get(loading)).length;
        clearLoadingBatch();
        if (left) showToast('The scene transfer stopped. ' + peerId + ' left.');
    }
}

// Local age-out for roster entries that never grew a connection (a peer that
// vanished between the roster broadcast and our dial). First sighted -> pruned
// after ROSTER_GRACE_MS with no conn. LOCAL only, and long enough that mesh
// formation (roster runs ahead of the dials) never trips it.
export const ROSTER_GRACE_MS = 30000;
/** @type {Record<string, number>} */
let rosterFirstSeen = {};

export function checkLocks(data) {

    // Roster reaper, 500ms after a connection closes anywhere. This used to
    // BROADCAST {type:'disconnected'} for every roster entry it had no conn to —
    // but "I never dialed X" is not "X is gone": during mesh formation the
    // roster (broadcast at approval) runs ahead of the dials, and the relay
    // evicted LIVE peers from every other peer in the session (B5). Witnessed
    // drops now relay from finalizeDisconnect after the reconnect window;
    // entries nobody ever reached just age out locally.
    setTimeout(() => {

    users.forEach((/** @type {any} */ user) => {
        const id = user[0];
        if (id === peer.peer.id) return; // ignore current peerId
        if (peer.openedPeers.has(id)) { delete rosterFirstSeen[id]; return; } // live
        if (peer.connections[id] || peer.reconnecting?.has(id)) return; // dial or heal in flight
        const seen = rosterFirstSeen[id] ?? (rosterFirstSeen[id] = Date.now());
        if (Date.now() - seen < ROSTER_GRACE_MS) return;
        delete rosterFirstSeen[id];
        console.log('pruning roster entry ' + id + ' - no connection ever materialized');
        users = users.filter((/** @type {any} */ u) => u[0] !== id);
        userdata.set(users);
        userdata.update((value) => value);
    });

        }, 500)


    // Release the locks of peers that are actually gone (B5).
    //
    // This used peerjs's RAW map, `peer.peer.connections[id]` — an ARRAY of every
    // connection ever made to that id — and treated `length <= 1` as "not
    // connected anymore". A healthy peer holds exactly ONE DataConnection, so that
    // matched every LIVE peer: any disconnect anywhere released every remote lock
    // in the session (seen in the N=5 stress run, where a survivor logged
    // "Peer <host> is not connected anymore. Releasing..." about the connected
    // host). `connections[id].open` is the liveness signal PeerConnection actually
    // maintains — the same test lockControl.startLockSweep already used.
    //
    // Rebuilt as ONE filter instead of a reassign-inside-forEach: the old loop
    // iterated a stale snapshot while `locked` was replaced under it, and matched
    // by UUID (dropping any peer's lock on that uuid) rather than by holder.
    const before = locked.length;
    locked = locked.filter((/** @type {any} */ objectLock) => {
        const holder = objectLock[0];
        if (holder === peer.peer.id) return true; // our own lock is ours to release
        const conn = peer.connections[holder];
        if (conn && conn.open) return true;
        // mid-blip: the holder's conn dropped but the reconnect window is still
        // running — their lock survives until finalizeDisconnect decides (B5)
        if (peer.reconnecting?.has(holder)) return true;
        console.log('Peer ' + holder + ' is not connected anymore. Releasing...' + objectLock[1]);
        return false;
    });
    if (locked.length !== before) lockedObjects.set(locked);
}

/** 26-B (audit M2): who announced the batch we are receiving, so their teardown can
 * clear it. LOCAL — nothing about this crosses the wire. */
/** @type {string | null} */
let loadingSender = null;
/** @type {any} */
let loadingStallTimer = null;
/** The progress bar sticks at "3/40" forever when the sender leaves mid-send or a parse
 * rejects. Nothing cleared it: the only writer was the Toasts effect, which removes a
 * uuid when its object APPEARS, and an object that never arrives never appears. */
const LOADING_STALL_MS = 60000;
let loadingStallMs = LOADING_STALL_MS;
/** TEST-ONLY: shorten the stall so "silence, not duration" is provable in seconds.
 * @param {number} [ms] omit to restore the real value */
export function setLoadingStallMsForTest(ms) {
    loadingStallMs = Number.isFinite(ms) && /** @type {number} */ (ms) > 0 ? /** @type {number} */ (ms) : LOADING_STALL_MS;
}

// 26-E: THE STALL IS SILENCE, NOT DURATION. The timer was armed once, at the announcement,
// and never again — so any transfer that simply took longer than a minute was declared
// dead while it was still arriving. The stress rig measured exactly that: a joiner
// receiving 3,000 boxes on a real GPU was still landing ~10 objects a second at 63s when
// the bar cleared and the toast said "1085 objects never arrived"; all 3,000 arrived by
// 180s. Every uuid that lands now re-arms it (the `loading` subscription below), so the
// 60s is measured from the LAST sign of life, which is what M2 meant by a stall.
function armLoadingStall() {
    clearTimeout(loadingStallTimer);
    loadingStallTimer = setTimeout(() => {
        const left = /** @type {string[]} */ (get(loading));
        if (!left.length) return;
        console.log('Receiving objects: giving up on ' + left.length + ' that never arrived');
        clearLoadingBatch();
        showToast(left.length + ' object' + (left.length === 1 ? '' : 's') + ' never arrived.');
    }, loadingStallMs);
}

// 26-E (roadmap 26 section 3, "handshake time-to-synced"): how long the last RECEIVED
// batch took, from its `loading` announcement to the last object landing. The receive
// side is where the cost is felt, and it is the one moment both ends of the interval
// are known locally — no clock is compared across peers. LOCAL, never sent.
/** @type {number} */
let loadingStartedAt = 0;
/** @type {number} */
let loadingAnnounced = 0;
/** uuids still outstanding when the batch was CLOSED rather than finished (a stall, a
 * departed sender, a cleared scene) — so a batch that never finished cannot report a
 * sync time as though it had. */
let loadingLeftAtClear = 0;
/** @type {{ms: number, objects: number, complete: boolean, at: number} | null} */
let lastSync = null;
/** The last batch that ENDED (finished or closed), or null before one has run. */
export function lastSyncStats() {
    return lastSync;
}
// Both ends of a batch pass through the store: `tickOffArrived` empties it as the
// last object appears, and `clearLoadingBatch` empties it on every other way out.
// Subscribing here sees both without touching either writer.
/** outstanding count at the last notification, so only PROGRESS re-arms the stall */
let loadingLastLeft = 0;
// fix-late-joiners row 1 — ONE SCENE BATCH FOR THE WHOLE ANNOUNCED TRANSFER. A join's objects come one wire
// message at a time, so the drainer emptied its queue every few objects, and each drain's END closed the scene
// batch with an immediate full poke: the object list and every tree consumer re-rendered every few objects
// (measured: svelte's flushes 6.1 s of a 15 s join, the drain's endSceneBatch 1.2 s more). The batch is held
// from the `loading` announcement until the last announced uuid is here (or the batch is closed by a stall,
// a cancel, a departed sender: every one of them empties `loading`), so pokes stay paced the whole way.
let announcedBatchOpen = false;
function holdAnnouncedBatch() {
    if (announcedBatchOpen) return;
    announcedBatchOpen = true;
    beginSceneBatch();
}
function releaseAnnouncedBatch() {
    if (!announcedBatchOpen) return;
    announcedBatchOpen = false;
    endSceneBatch();
}
loading.subscribe((/** @type {any} */ left) => {
    const count = Array.isArray(left) ? left.length : 0;
    if (!count) releaseAnnouncedBatch();
    // progress on an open batch: re-arm — but only a timer that is running, never one the
    // ingest fork parked on purpose while its question is open
    if (loadingStartedAt && count > 0 && count < loadingLastLeft && loadingStallTimer) armLoadingStall();
    loadingLastLeft = count;
    if (!loadingStartedAt || count) return;
    lastSync = {
        ms: Math.round(performance.now() - loadingStartedAt),
        objects: loadingAnnounced,
        complete: loadingLeftAtClear === 0,
        at: Date.now()
    };
    loadingStartedAt = 0;
    loadingLeftAtClear = 0;
});
// only a batch that FINISHED has a sync time; a closed one says null rather than a
// number that would read as a fast join
registerMetricSource('syncMs', () => (lastSync?.complete ? lastSync.ms : null));
registerMetricSource('syncObjects', () => (lastSync?.complete ? lastSync.objects : null));

/**
 * AN ANNOUNCED OBJECT THAT IS HERE IS TICKED OFF. In this file, not in a component: the play page has no Toasts.svelte
 * (where this was), so a guest's batch there ended only with the 60 s stall and a pressed Play waited that long.
 * 26-B (audit M6): ONE traversal, then set lookups, never a tree walk per outstanding uuid.
 */
function tickOffArrived() {
    const outstanding = /** @type {string[]} */ (get(loading));
    if (!sceneObjects || !outstanding.length) return;
    /** @type {Set<string>} */
    const present = new Set();
    sceneObjects.traverse((/** @type {any} */ o) => present.add(o.uuid));
    const left = outstanding.filter((uuid) => !present.has(uuid));
    if (left.length !== outstanding.length) loading.set(left);
}
objectsGroup.subscribe(tickOffArrived);

/** Close the batch: the bar goes away, the stall timer disarms. Idempotent. */
export function clearLoadingBatch() {
    if (loadingStartedAt) loadingLeftAtClear = /** @type {string[]} */ (get(loading)).length;
    clearTimeout(loadingStallTimer);
    loadingStallTimer = null;
    loadingSender = null;
    loading.set([]);
}

/** Count a uuid as ARRIVED even though no object exists for it — a parse that rejected,
 * or an object the sender dropped. Without this the bar waits out the full stall.
 * @param {string[] | string} uuids */
export function noteLoadFailed(uuids) {
    const gone = new Set(Array.isArray(uuids) ? uuids : [uuids]);
    const left = /** @type {string[]} */ (get(loading)).filter((u) => !gone.has(u));
    loading.set(left);
    if (!left.length) clearLoadingBatch();
}

/** @param {number} count @param {string[]} uuids @param {string} [senderId] */
export async function createLoader(count, uuids, senderId) {
    if (senderId) noteSnapshotAnswered(senderId);
    // console.log("create loader for " + count + " objects: " + uuids);
    loading.set(Array.isArray(uuids) ? uuids : []);
    lightsAnnounced(Number(count) || 0, sceneObjects);
    loadingcount.set(count);
    loadingSender = senderId ?? null;
    // an empty announcement opens nothing to finish, so it starts no clock
    loadingStartedAt = Array.isArray(uuids) && uuids.length ? performance.now() : 0;
    if (loadingStartedAt) holdAnnouncedBatch();
    loadingAnnounced = Number(count) || 0;
    // 26-C: THE ONE MOMENT the size is known and nothing has been applied. Past it a
    // 4,000-object scene is simply happening to you.
    const verdict = ingestVerdict(liveObjectCount(), count, profileFor(get(globalRenderer)));
    // an AI's own page has nobody to press the card: everything loads there, or past its own ceiling nothing does
    // and its status says so
    const agent = agentRequested();
    if (agent && refuseTooBig(verdict.incoming, Array.isArray(uuids) ? uuids : [])) {
        clearLoadingBatch();
        return;
    }
    if (verdict.gate && !agent) {
        ingestHeld = true;
        ingestGate.set({
            count: verdict.incoming,
            allowed: verdict.allowed,
            total: verdict.total,
            limit: verdict.limit,
            sender: loadingSender
        });
        // the stall timer must NOT run while the question is open — the objects are
        // parked, not missing, and clearing the bar under an open fork would be a lie
        clearTimeout(loadingStallTimer);
        loadingStallTimer = null;
        return;
    }
    armLoadingStall();
    tickOffArrived(); // some may be here already (a rejoin)
}

export async function colorObject(uuid, color, near, far) {
    // 36 A5: the sky is ENVIRONMENT state. Writing scene.background / scene.fog here was undone
    // by the next applyEnvironment() (the 15-C trap, receive side); landing it in the environment
    // makes it stick. A receiver: applied locally, never sent on.
    if (uuid == 'background') {
        editEnvSky({ background: color }, { replicate: false });
    } else if (uuid == 'fog') {
        editEnvSky(near != null && far != null ? { fog: { color, near, far } } : { fog: null }, { replicate: false });
    } else {
        let mesh = sceneObjects.getObjectByProperty('uuid', uuid);
        if (mesh) mesh.material.color.set(color);
        // 59 T1: the receiving side of setObjectColor's override stamp
        if (mesh?.material?.userData) mesh.material.userData.tpEdited = true;
    }
}

// 2.0 NET-11: ONE APPLIER PER OBJECT PARAMETER. The kinds are the rows of OBJECT_PARAMS (wire/registry.js);
// each has its shape test in wireValidate.js PARAM_SHAPES. tests/unit/objectParams.test.js fails when a row
// lacks either. The bodies are the branches of the former chain, unchanged.
/** @type {Record<string, (data: any, from: string) => any>} */
const PARAM_APPLY = {
    visible(data) {
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) switchVisible(mesh, data.visible);
        setBaseVisible(data.uuid, data.visible); // 107b-props: a flow-driven object keeps it (the effect restores its base each tick)
        noteVisibility(); // mac-ui-leads-1: the object list's hidden marker (no poke on this path)
    },
    material(data) {
        // carries over color/map/opacity from the previous material
        // 105-slots: `slot` (additive) = one entry of a slot list; absent = slot 0 = as before
        switchMaterialType(data.uuid, data.material, false, data.slot ?? 0);
    },
    materials(data, from) {
        // UV4: the whole slot list + geometry groups. Both halves must arrive
        // together — an array material with no groups renders nothing.
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) applyMaterials(mesh, data.payload, false, from);
    },
    map(data) {
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        // UV2: `slot` addresses one material of an ARRAY. Absent (an older peer,
        // or any single-material object) means slot 0 = today's behaviour.
        // 40-image: `source` (additive) = the library image the texture was made from
        if (mesh) applyMap(mesh, data.map, data.slot ?? 0, typeof data.source === 'string' ? data.source : null);
    },
    materialParam(data) {
        setMaterialParam(data.uuid, data.key, data.value, false, data.slot ?? 0); // 105-slots: `slot` additive
    },
    materialUnlink(data) {
        // 102 M6: "this object only" on a shared material — this object gets its own copy here too
        unlinkMaterial(data.uuid);
    },
    mapSlot(data) {
        receiveMapSlot(data); // 72 LK1: normal, roughness, metalness, emissive, AO
    },
    texTransform(data) {
        receiveTexTransform(data);
    },
    relief(data) {
        receiveRelief(data);
    },
    normalStrength(data) {
        receiveNormalStrength(data);
    },
    animation(data) {
        // 57 M3: the stamp + crossfade ride along when the sender has them (absent = an older peer)
        /** @type {any} */
        const next = { clip: data.clip, playing: data.playing, speed: data.speed };
        if (Number.isFinite(data.at)) next.at = data.at;
        if (typeof data.from === 'string' && Number(data.fade) > 0) Object.assign(next, { from: data.from, fromSpeed: Number(data.fromSpeed) || data.speed, fade: Math.min(5, Number(data.fade)) });
        else if (Number.isFinite(data.at)) Object.assign(next, { from: undefined, fade: undefined });
        setAnimationState(data.uuid, next, false);
    },
    async character(data) {
        // 57 M2: a character's humanoid map fixes + applied clips; each peer retargets for itself
        const { receiveHumanoid } = await import('$lib/humanoid/humanoidRig.js');
        receiveHumanoid(data);
    },
    expression(data) {
        // 57 M4: a VRM expression weight (the face of a character)
        setVrmExpression(data.uuid, data.name, data.weight, false);
    },
    clipRefs(data) {
        // 57 M1: the clip assets a model plays (bytes pulled by hash, bound per peer)
        setClipRefs(data.uuid, data.clipRefs, { replicate: false, record: false, ...(typeof data.clipsOff === 'boolean' ? { clipsOff: data.clipsOff } : {}) });
    },
    animGraph(data) {
        // 57 M11: a model's Animation states graph (normalized on apply; null = removed)
        setAnimGraph(data.uuid, data.animGraph, { replicate: false, record: false });
    },
    attachTo(data) {
        // 57 M12: an object follows a model's socket (or no longer does)
        attachToSocket(data.uuid, null, null, { spec: data.attachTo ?? null, replicate: false, record: false });
    },
    animParam(data) {
        // 57 M11: a synced Animation states parameter (latest-wins by its stamp)
        import('$lib/tpanim/animGraphRuntime.js').then((m) => m.setAnimParam(data.uuid, data.name, data.value, { replicate: false, at: data.at }));
    },
    castShadow(data) {
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh?.isLight) switchShadow(mesh, data.castShadow);
        else if (mesh) mesh.castShadow = data.castShadow;
    },
    receiveShadow(data) {
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) mesh.receiveShadow = data.receiveShadow;
    },
    async shading(data) {
        // M6: smooth/flat shading choice. Deterministic — the receiver derives
        // the normals from the SAME positions, so nothing but the flag travels.
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh?.geometry) {
            mesh.userData.shading = data.shading;
            const geometry = mesh.geometry;
            if (data.shading === 'smooth') {
                // DYNAMIC import: a static commandsHandler -> faceEdit edge would
                // be a new arc into the history.js cycle family (CLAUDE.md)
                const { smoothWeldedNormals } = await import('$lib/meshGeoApply');
                // 111 deform-core-2: a meshgeo that landed while the import loaded (Apply sends the flag and the mesh in
                // one batch) built its own normals with the flag already set, or carried them: leave that geometry alone
                if (mesh.geometry === geometry) smoothWeldedNormals(geometry);
            } else mesh.geometry.computeVertexNormals();
            mesh.geometry.attributes.normal.needsUpdate = true;
            pokeScene();
        }
    },
    subdiv(data) {
        // fw-mesh-features: subdivision is a property; every peer derives the surface from cage + levels
        receiveSubdiv(data);
    },
    modifiers(data) {
        // modifier-stack: the stack is a property too; every peer evaluates it over its own copy of the mesh
        receiveModifiers(data);
    },
    physics(data) {
        // P-A: userData.physics is the source of truth for the Inspector-set
        // body params (mode/mass/restitution/friction/collider); null = cleared
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            if (data.physics) mesh.userData.physics = data.physics;
            else delete mesh.userData.physics;
            pokeScene(); // collider viz re-syncs
            physicsShapeChanged(data.uuid); // CL-A A2: live mid-sim rebuild
        }
    },
    constraints(data) {
        // 102 M7: an object's constraint stack, normalized at the boundary; every peer
        // evaluates it locally from the synced targets (no pose travels)
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            // stored as validated (wireValidate: <= 16 plain objects with an id); the runtime and the
            // Inspector normalize on read, so the boot path carries no solver code
            const list = Array.isArray(data.constraints) ? data.constraints.slice(0, 16).map((/** @type {any} */ c) => ({ ...c })) : [];
            if (list.length) mesh.userData.constraints = list;
            else delete mesh.userData.constraints;
            markConstraintsDirty();
            pokeScene();
        }
    },
    lattice(data) {
        // 111 deform: the block, one dragged point, a form change (normalized in latticeActions)
        let object = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (object) applyLatticeMessage(object, data);
    },
    latticePt: (data, from) => PARAM_APPLY.lattice(data, from),
    latticeForm: (data, from) => PARAM_APPLY.lattice(data, from),
    fluid(data) {
        // 36-sim U2b: a fluid tank's settings (the particles are each peer's own).
        // Normalized here — the one boundary a peer's bytes go through.
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            if (data.fluid) mesh.userData.fluid = normalizeFluid(data.fluid);
            else delete mesh.userData.fluid;
            pokeScene();
        }
    },
    sprite(data) {
        // 64-2d: a sprite's settings / a 2D layer's parallax. Stored as sent (the sender compacted
        // it; the lazy runtime normalizes on read and derives frames + parallax per peer) — only
        // the shape is checked here, so the boot carries no sprite code.
        let object = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (object) {
            const key = data.parameter;
            const value = data[key];
            if (value && typeof value === 'object' && !Array.isArray(value)) object.userData[key] = value;
            else delete object.userData[key];
            pokeScene();
        }
    },
    layer2d: (data, from) => PARAM_APPLY.sprite(data, from),
    // cloth and ropes: stored as sent, normalized where they are read (softbody/)
    cloth: (data, from) => PARAM_APPLY.sprite(data, from),
    rope: (data, from) => PARAM_APPLY.sprite(data, from),
    breakable: (data, from) => PARAM_APPLY.sprite(data, from),
    // what visitors may click: kept as it was said (a newer app's too), judged where it is read
    visitorClick(data, from) {
        PARAM_APPLY.sprite({ ...data, visitorClick: storedVisitorBlock(data.visitorClick) }, from);
    },
    // world sounds: only what this version knows of the tag is kept
    surface(data, from) {
        PARAM_APPLY.sprite({ ...data, surface: cleanTag(data.surface) }, from);
    },
    fluidEmitter(data) {
        // 36-fb F23: a Fluid emitter's settings, normalized at the boundary (the particles stay local)
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            if (data.fluidEmitter) mesh.userData.fluidEmitter = normalizeEmitter(data.fluidEmitter);
            else delete mesh.userData.fluidEmitter;
            pokeScene();
        }
    },
    flowPath(data) {
        // 36-fb F24: a flow path's record; every peer rebuilds the same ribbon from it
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            if (data.flowPath) applyFlowPathTo(mesh, data.flowPath);
            else delete mesh.userData.flowPath;
            pokeScene();
        }
    },
    portal(data) {
        // 93 LP1 / LP3: a portal's / checkpoint's record, normalized at the boundary
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            const key = data.parameter;
            const value = data[key];
            if (value) mesh.userData[key] = key === 'portal' ? normalizePortal(value) : normalizeCheckpoint(value);
            else delete mesh.userData[key];
            pokeScene();
        }
    },
    checkpoint: (data, from) => PARAM_APPLY.portal(data, from),
    textPath(data) {
        // 64 D2: text on a path's record, normalized at the boundary; every peer lays it out
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            // fix-bake: each message is a new TURN of the record, taken in arrival order — a record after a
            // bake (the writer's undo) cancels a bake still building here
            const turn = bumpTextTurn(data.uuid);
            if (data.textPath) applyTextPathTo(mesh, data.textPath);
            // 64-text TX5: Bake — this peer bakes its own build of the record (the mesh never travels)
            // (fix-batch-4 G5: the bake probe notes every arrival, before the bake's own steps)
            else if (data.bake === true && mesh.userData.textPath)
                void import('$lib/textPathEdit.js').then((m) => {
                    m.bakeNote(data.uuid, 'arrived', { turn });
                    return m.applyRemoteBake(mesh, turn);
                });
            else delete mesh.userData.textPath;
            pokeScene();
        }
    },
    decal(data) {
        // 102 M3: a decal's record, normalized at the boundary; every peer rebuilds the surface
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh && mesh.userData?.decal && data.decal) {
            // a lazy chunk (the boot never loads decals); one module promise keeps messages in order
            void import('$lib/decalObject.js').then((m) => {
                m.applyDecalTo(mesh, data.decal);
                pokeScene();
            });
        }
    },
    splat(data) {
        // 102: a Gaussian splat's record (crop, opacity, the file); the proxy box follows it and every
        // peer's runtime redraws from it
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            // the record only (wireValidate checked its shape): the splat runtime normalizes it and rebuilds
            // the proxy box on its next frame, so none of the splat code rides the boot
            if (data.splat) mesh.userData.splat = { ...data.splat };
            else delete mesh.userData.splat;
            pokeScene();
        }
    },
    layer(data) {
        // 102b-arrange: which layer an object is on (an id from the scene's layer table) or null
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            if (typeof data.layer === 'string' && data.layer) mesh.userData.layer = data.layer;
            else delete mesh.userData.layer;
            pokeScene();
        }
    },
    array(data) {
        // 102b-arrange: an array record (wireValidate checked the shape; the runtime normalizes on
        // read) or null = the array is gone. Every peer draws the copies itself.
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            if (data.array) mesh.userData.array = JSON.parse(JSON.stringify(data.array));
            else delete mesh.userData.array;
            pokeScene();
        }
    },
    fluidInteraction(data) {
        // 36-fb F23: how a mesh meets particle fluid (absent = auto)
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            const v = normalizeInteraction(data.fluidInteraction);
            if (data.fluidInteraction && v !== 'auto') mesh.userData.fluidInteraction = v;
            else delete mesh.userData.fluidInteraction;
            pokeScene();
        }
    },
    tags(data) {
        // 102b-flows: an object's tags (what a tag-picking Object Selector finds). null = none.
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            // the validator bounded the list; keep its non-empty strings (selectorPick.normalizeTags' rule, inline:
            // the wire handler stays off the selector chunk)
            const clean = Array.isArray(data.tags) ? data.tags.map((/** @type {any} */ t) => String(t).trim()).filter(Boolean).slice(0, 16) : [];
            if (clean.length) mesh.userData.tags = clean;
            else delete mesh.userData.tags;
            pokeScene();
        }
    },
    variants(data) {
        // 102b-embed row 16: an object's material variants (names + looks). null = none. wireValidate
        // checked the shape; THE check (materialVariantsCore.normalizeVariants: names, caps, every
        // payload through materialVariantsCore's check) runs here before anything is written, a list it
        // refuses is dropped. It comes with the lazy materialVariants chunk (off both boots); messages keep
        // their order (one promise).
        withVariantsCore((core) => core.setVariantsMessage(sceneObjects, data.uuid, data.variants) && pokeScene());
    },
    flowFrom(data) {
        // 102b-flows: which object's flow this one received a copy of (the "update all" family). null = none.
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            if (typeof data.flowFrom === 'string' && data.flowFrom) mesh.userData.flowFrom = data.flowFrom;
            else delete mesh.userData.flowFrom;
            pokeScene();
        }
    },
    pick(data) {
        // 30 P2: click-through in the viewport. null = cleared (the default).
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            if (data.pick === 'through') mesh.userData.pick = 'through';
            else delete mesh.userData.pick;
            pokeScene();
        }
    },
    lod(data) {
        // 33: the object's LOD GROUP block. null = removed (back to the pack's implicit
        // group / auto LOD). Normalized here — the one boundary every writer goes through.
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            const next = normalizeLodGroup(data.lod);
            if (next) mesh.userData.lod = next;
            else delete mesh.userData.lod;
            pokeScene();
        }
    },
    spawnPoint(data) {
        // roadmap 112: the start mark (true | {team, order}; null = not a start point), normalized here
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            const next = startMarkValue(data.spawnPoint);
            if (next) mesh.userData.spawnPoint = next;
            else delete mesh.userData.spawnPoint;
            pokeScene();
        }
    },
    origin(data) {
        // 17-D: userData.origin is the per-object transform ORIGIN — a local-space
        // pivot offset the tools transform around. null = the object's own zero.
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            if (data.origin) mesh.userData.origin = data.origin;
            else delete mesh.userData.origin;
            pokeScene();
            physicsShapeChanged(data.uuid); // the body/collider pose follows the pivot
        }
    },
    particles(data) {
        // PFX-A: userData.particles is the emitter config (Inspector/menus set
        // it); the particle runtime sweeps it per tick. null = removed
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            if (data.particles) mesh.userData.particles = data.particles;
            else delete mesh.userData.particles;
            pokeScene();
        }
    },
    water(data) {
        // 36-water: userData.water is a water volume (W1), userData.bubbles a standalone
        // bubble emitter; the water renderer re-scans on the poke. null = removed
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            const value = data[data.parameter];
            if (value && typeof value === 'object') mesh.userData[data.parameter] = value;
            else delete mesh.userData[data.parameter];
            pokeScene();
        }
    },
    bubbles: (data, from) => PARAM_APPLY.water(data, from),
    pour: (data, from) => PARAM_APPLY.water(data, from),
    // an object's own wetness (weather/rainCore.js wetOf clamps it here and at every read)
    wet(data, from) {
        PARAM_APPLY.water({ ...data, wet: wetOf(data.wet) }, from);
    },
    // a hair look: clamped at every read (hair/hairCore.js hairOf)
    hair: (data, from) => PARAM_APPLY.water(data, from),
    // fur and grass: clamped at every read (fur/furCore.js furOf)
    fur: (data, from) => PARAM_APPLY.water(data, from),
    device(data) {
        // 23-A3: userData.device is a device object's whole configuration ({kind,
        // params}); the runtime rebuilds its WebAudio subgraph from it. null = removed.
        applyRemoteDevice(data);
    },
    camera(data) {
        // 16-P5: userData.camera holds a camera OBJECT's lens + framing settings
        // (the marker is a normal mesh; the preview camera and the frustum viz are
        // built from this at the scene root). null = cleared.
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) {
            if (data.camera) mesh.userData.camera = data.camera;
            else delete mesh.userData.camera;
            pokeScene(); // frustum viz + preview re-read
        }
    },
    sectionCut(data) {
        // section-cut: userData.sectionCut holds a cut's {on, flip, visitors}; the runtime re-reads on the poke
        applyRemoteSectionCut(data);
    },
    async terrainSplat(data) {
        // 47 T1/T2: terrain paint (splat bytes / layers) + scatter instances. DYNAMIC: the
        // runtime pulls three-heavy rendering code a plain session never needs
        const { applyRemoteTerrainParam } = await import('$lib/terrainSurface');
        await applyRemoteTerrainParam(data);
    },
    terrainLayers: (data, from) => PARAM_APPLY.terrainSplat(data, from),
    terrainScatter: (data, from) => PARAM_APPLY.terrainSplat(data, from),
    async measure(data) {
        // 48 B2: a measurement item's points (the record only; every peer redraws from it).
        // DYNAMIC: measureItems registers a history kind
        const { applyRemoteMeasure } = await import('$lib/measureItems');
        applyRemoteMeasure(data);
    },
    renderOrder(data) {
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) mesh.renderOrder = data.renderOrder;
    },
    frustumCulled(data) {
        let mesh = sceneObjects.getObjectByProperty('uuid', data.uuid);
        if (mesh) mesh.frustumCulled = data.frustumCulled;
    },
};

/** the kinds this build applies, in table order (the unit test compares them with the registry) */
export const appliedObjectParams = () => Object.keys(PARAM_APPLY);

/** @param {any} data @param {string} [from] the sending peer */
export async function objectParameters(data, from = 'peer') {
    const apply = Object.hasOwn(PARAM_APPLY, data.parameter) ? PARAM_APPLY[data.parameter] : null;
    if (apply) await apply(data, from);
}

export async function deleteObject(uuid) {
    let object = sceneObjects.getObjectByProperty('uuid', uuid)
    if (!object) return;
    noteDeleted(object);
    object.traverse?.((/** @type {any} */ o) => dropMeshRev(o.uuid)); // Q10 part 2: a stamp ends with its mesh
    const keep = keepSet(sceneRoot(), object);
    for (const shadow of lightsLeave(object)) keep.add(shadow);
    object.parent?.remove(object);
    if(selected?.uuid == uuid) controls.detach();
    sceneObjects.remove(sceneObjects.getObjectByProperty('uuid', uuid));
    disposeTree(object, { keep });
    //Trigger reactivity for UI list of objects on remote
    pokeScene();
}


/**
 * R22 round 32 — WHAT `override` MEANS, in both paths.
 *
 * The default is DEDUPE BY UUID: an object we already hold is left exactly as it is, which
 * is what makes a re-sent handshake harmless. It is also why a re-sync could never HEAL
 * anything — the arrival re-sync added the objects the traveller was missing and left every
 * shared uuid pinned to whatever pose the .tpscene was saved with, so two peers stood in
 * one room looking at two worlds and nothing on the wire could ever close the gap.
 *
 * `override` says "replace the one you have with this one". Two senders predate this and
 * both aim it at a target they know exists (Inspector's light resend, environment's preset
 * light); the third is the arrival heal, which aims it at a whole scene and therefore MUST
 * tolerate a uuid we do not hold — an override for an unknown object is just a create.
 * @param {any} object @param {string[]|null} uuid @param {boolean} [override]
 * @param {string} [groupuuid] @param {number[]} [pos] @param {number[]} [rot] @param {number[]} [scale]
 * @param {string} [from] the sending peer (counts what the load check changed)
 */
export async function createObject(object, uuid, override, groupuuid, pos, rot, scale, from) {
    return enqueueIngest([object, uuid, override, groupuuid, pos, rot, scale, from]);
}

// ---------------------------------------------------------------------------
// 26-B (roadmap 26 Stage 0) — TIME-SLICED INGEST.
//
// The dispatcher calls `createObject` once per incoming `object` message and never
// awaits it, so a 1,000-object handshake used to start 1,000 overlapping parses in the
// same task: `GLTFLoader.parse` is main-thread by design, so the tab had no frame to
// give anyone until the last one finished. Ordering was also only accidental — two
// parses that resolved out of order could attach a child before its group existed.
//
// The queue fixes both with one mechanism. Objects are applied STRICTLY IN THE ORDER
// RECEIVED, and the drainer yields to the event loop every SLICE_MS of work, so input,
// rendering and the poke flush all get a turn while a big scene lands. A batch is open
// for the whole drain, which is what puts `pokeScene` into its one-per-frame mode.
//
// A task is the yield, not a microtask: a microtask chain never returns to the browser, so
// it would slice the work without ever letting a frame run. 54-net: and not setTimeout(0) —
// a throttled page stretches every chained timeout to ~1 s (measured: 10 in 10.9 s on a busy
// e2e box), so the full-state reply after a heal landed one object per second and an edit
// made during the drop showed up after the check had given up. sceneLoader's yield has neither.
// ---------------------------------------------------------------------------

/** How long the drainer may hold the thread before yielding. 8ms leaves half a 60Hz
 * frame for everything else. */
const INGEST_SLICE_MS = 8;

/** @type {{args: any[], resolve: (v?: any) => void, reject: (e: any) => void}[]} */
let ingestQueue = [];
stillArriving.add(() => ingestQueue.length > 0);
let ingestDraining = false;
/** Bumped by every clear (dropIngestQueue). An object whose glTF parse was already running when the scene
 * was cleared is off the queue, so dropping the queue cannot reach it: it compares this after each await and
 * lands nothing when a clear came in between (card clear-all-stray-box, suite clear-ingest-race). */
let ingestEpoch = 0;
/** The job the drainer is applying now (off the queue): a removal that comes in while its file is read marks it.
 * @type {{args: any[], dropped?: boolean} | null} */
let ingestLanding = null;

// ---------------------------------------------------------------------------
// 26-C (roadmap 26 Stage 2) — THE INGEST GATE.
//
// A scene arriving over the wire announces itself first (`{type:'loading', count,
// uuids}`) and only then sends the objects, so there is exactly one moment where the
// size is known and nothing has been applied yet. Past that moment a 4,000-object scene
// is simply happening to you.
//
// The queue built in 26-B is already the parking mechanism: HOLDING it parks every
// object that arrives, parsed or not, with no second code path and nothing to unwind.
// The fork is three-way because a stream is divisible — half a room's scenery is a
// usable scene, and the alternative to "load the first N" is all-or-nothing on somebody
// else's content.
//
// LOCAL ONLY. Nothing here is sent: the peer is not told we declined, because that is a
// fact about THIS device's budget and there is nothing for them to do about it. They
// see us with fewer objects, which is what actually happened.
// ---------------------------------------------------------------------------

/** The open question, or null. Toasts.svelte MIRRORS this into one sticky card (the
 * `restoreAvailable` idiom) rather than this module importing the UI. */
/** @type {import('svelte/store').Writable<{count: number, allowed: number, total: number, limit: number, sender: string | null} | null>} */
export const ingestGate = writable(null);

let ingestHeld = false;
/** An AI's own page only: the arrivals that went past its ceiling. What is new in them is dropped as it comes.
 * @type {{count: number, uuids: Set<string>}[]} */
let tooBig = [];
/** how many objects stood here when the last of them was refused */
let tooBigHere = 0;
/** What an AI's page says of what it did not load, or null. */
export function sceneTooBig() {
    if (!tooBig.length) return null;
    const more = tooBig.reduce((n, a) => n + a.count, 0);
    return { here: tooBigHere, more, total: tooBigHere + more, limit: AGENT_PAGE_OBJECTS };
}
/** Is this arrival past the ceiling? A rejoin announces the whole scene again, so what stands here already is neither
 * counted twice nor dropped. What was refused before and is announced again is judged again.
 * @param {number} count @param {string[]} uuids */
function refuseTooBig(count, uuids) {
    const again = new Set(uuids);
    tooBig = tooBig.filter((a) => ![...a.uuids].some((u) => again.has(u)));
    const fresh = new Set(uuids);
    let here = 0;
    sceneObjects?.traverse?.((/** @type {any} */ o) => {
        if (o === sceneObjects) return;
        here++;
        fresh.delete(o.uuid);
    });
    const more = Math.max(0, count - (again.size - fresh.size));
    if (!more || here + more <= AGENT_PAGE_OBJECTS) return false;
    tooBig.push({ count: more, uuids: fresh });
    tooBigHere = here;
    return true;
}
/** Does an incoming object or group belong to the arrival that was not loaded, by itself or by its group?
 * @param {any} uuid one, or the list a message carries @param {any} [parent] */
export function partOfTooBig(uuid, parent) {
    if (!tooBig.length) return false;
    const own = Array.isArray(uuid) ? uuid : [uuid];
    const arrival = tooBig.find((a) => [...own, parent].some((u) => a.uuids.has(u)));
    if (!arrival) return false;
    for (const u of own) if (u) arrival.uuids.add(u); // what sits under it goes the same way
    return true;
}
/** How many more objects this drain may apply before dropping the rest. Infinity = no
 * cap, which is every path that never met a gate. */
let ingestCap = Infinity;

/** How many objects the scene already holds — the walk the verdict is measured against. */
function liveObjectCount() {
    let n = 0;
    sceneObjects?.traverse?.((/** @type {any} */ o) => {
        if (o !== sceneObjects) n++;
    });
    return n;
}

/**
 * Answer the fork. 'all' releases everything, 'some' applies up to the budget and drops
 * the rest, 'cancel' drops the lot.
 * @param {'all'|'some'|'cancel'} answer
 */
export function resolveIngestGate(answer) {
    const open = get(ingestGate);
    if (!open) return 0;
    ingestGate.set(null);
    ingestHeld = false;
    if (answer === 'cancel') {
        const dropped = dropIngestQueue();
        clearLoadingBatch();
        showToast('Cancelled. ' + open.count + ' objects were not loaded.');
        return dropped;
    }
    ingestCap = answer === 'some' ? open.allowed : Infinity;
    // the stall timer was parked while the question was open; the transfer resumes now
    armLoadingStall();
    if (!ingestDraining && ingestQueue.length) {
        ingestDraining = true;
        beginSceneBatch();
        void drainIngest();
    }
    if (answer === 'some')
        showToast('Loading the first ' + open.allowed + ' of ' + open.count + ' objects.');
    return ingestQueue.length;
}

/** Is a fork open? Read by the suite. */
export function ingestGateOpen() {
    return ingestHeld;
}

/** @param {any[]} args */
function enqueueIngest(args) {
    if (tooBig.length && partOfTooBig(args[1] ?? args[0]?.element?.object?.uuid, args[3])) return Promise.resolve(undefined);
    return new Promise((resolve, reject) => {
        ingestQueue.push({ args, resolve, reject });
        if (!ingestDraining) {
            ingestDraining = true;
            beginSceneBatch();
            void drainIngest();
        } else if (!ingestHeld) {
            // ljs-row1-load: a job that arrives while the drainer AWAITS a parse starts its own parse now. The look-ahead
            // ran only when a job was taken, so glTF objects arriving one message at a time behind a glTF head (a late
            // join's textured meshes: every one after the plain ones) waited for the head to land, then parsed eight
            // at a time: they landed in steps, each a full parse behind the last.
            lookAheadIngest();
        }
    });
}

async function drainIngest() {
    try {
        while (ingestQueue.length && !ingestHeld) {
            const started = performance.now();
            while (ingestQueue.length && performance.now() - started < INGEST_SLICE_MS) {
                const job = ingestQueue.shift();
                if (!job) break;
                if (ingestCap <= 0) {
                    // over the budget the user agreed to: the object is DROPPED, and its
                    // uuid is counted as arrived so the progress bar does not wait out
                    // the full stall for something that is never coming
                    const uuid = job.args[1];
                    noteLoadFailed(Array.isArray(uuid) ? uuid : []);
                    job.resolve(undefined);
                    continue;
                }
                /** @param {any} error */
                const failed = (error) => {
                    // a parse that rejects is still an ARRIVAL as far as the progress bar
                    // is concerned, or the batch waits out the full 60s stall
                    console.log('Failed to create an incoming object: ' + error);
                    const uuid = job.args[1];
                    noteLoadFailed(Array.isArray(uuid) ? uuid : [job.args[0]?.element?.object?.uuid].filter(Boolean));
                    // a refusal is counted and told once by the check; it is not a failure to raise
                    if (/** @type {any} */ (error)?.loadCheck) job.resolve(undefined);
                    else job.reject(error);
                };
                try {
                    lookAheadIngest();
                    ingestLanding = job;
                    const [a0, a1, a2, a3, a4, a5, a6, a7] = job.args;
                    // Q10 part 2: the stamps of the geometry this message puts here (a peer's message only); a mesh that
                    // is here before a handshake is not replaced by it, so it keeps its own stamp (or none)
                    const fromPeer = typeof a7 === 'string' && a7 !== 'peer';
                    const had = fromPeer ? heldBeforeObject(a0, !!a2) : null;
                    const landing = applyCreateObject(a0, a1, a2, a3, a4, a5, a6, a7, /** @type {any} */ (job).parsed);
                    // Protocol 2 (NET-10): an object that travels as JSON is in the scene when the call returns (only a
                    // glTF parse and a slots rejoin wait). Not waiting for it keeps the drain in the message's own task,
                    // so the rename, the grouping and the pose that follow a just made object in the same envelope find
                    // it here (waiting one tick dropped them: an agent's build kept its default names, ungrouped).
                    if (a1 == null && !a0?.slots && !Number.isFinite(ingestCap)) {
                        landing.then((made) => {
                            if (fromPeer) adoptObjectRevs(a0, !!a2, a7, had);
                            job.resolve(made);
                        }, failed);
                        continue;
                    }
                    const made = await landing;
                    if (fromPeer) adoptObjectRevs(a0, !!a2, a7, had);
                    job.resolve(made);
                    if (Number.isFinite(ingestCap)) ingestCap--;
                } catch (error) {
                    failed(error);
                }
            }
            if (ingestQueue.length && !ingestHeld) await yieldToEventLoop();
        }
    } finally {
        ingestDraining = false;
        ingestLanding = null;
        endSceneBatch();
        if (!ingestQueue.length) ingestCap = Infinity;
    }
}

/** A peer wiped the scene, or we did: whatever is still parked is about to be wrong.
 * (Roadmap 26 section 5 — "the ingest queue drops on clear".) */
export function dropIngestQueue() {
    ingestEpoch++; // the object being read now belongs to the wiped scene too
    ingestHeld = false;
    tooBig = [];
    ingestCap = Infinity;
    ingestGate.set(null);
    if (!ingestQueue.length) return 0;
    const dropped = ingestQueue.length;
    for (const job of ingestQueue) job.resolve(undefined);
    ingestQueue = [];
    return dropped;
}

/**
 * A peer removed `uuid`: what is still parked for it, or for a place inside it, is not made any more (it would come
 * back on this page only). Call it BEFORE the object leaves the scene: the groups inside it are read from there.
 * @param {string} uuid @returns {number} how many were dropped
 */
export function dropQueuedObject(uuid) {
    if (!uuid || (!ingestQueue.length && !ingestLanding)) return 0;
    /** @type {Set<string>} */
    const gone = new Set([uuid]);
    sceneObjects?.getObjectByProperty('uuid', uuid)?.traverse?.((/** @type {any} */ o) => gone.add(o.uuid));
    /** @type {string[]} */
    const dropped = [];
    const idsOf = (/** @type {{args: any[]}} */ job) => (Array.isArray(job.args[1]) ? job.args[1] : [job.args[0]?.element?.object?.uuid]);
    const goes = (/** @type {{args: any[]}} */ job) => gone.has(idsOf(job)[0]) || gone.has(job.args[3]);
    ingestQueue = ingestQueue.filter((job) => {
        if (!goes(job)) return true;
        dropped.push(...idsOf(job).filter(Boolean));
        job.resolve(undefined);
        return false;
    });
    // the one whose file is being read is off the queue already: it lands nothing when the read is done
    if (ingestLanding && !ingestLanding.dropped && goes(ingestLanding)) {
        ingestLanding.dropped = true;
        dropped.push(...idsOf(ingestLanding).filter(Boolean));
    }
    // counted as arrived, or the progress bar waits for something that is never coming
    if (dropped.length) noteLoadFailed(dropped);
    return dropped.length;
}

// fix-late-joiners row 1 — LOOK AHEAD. A glTF parse is mostly waiting (a data-URI fetch per buffer, then the
// loader's own promise chain), and the drainer applied objects strictly one after another, so each glTF object
// cost several tasks of nothing; at a joiner's fps that was seconds per object. The next few glTF jobs start
// their parse while the current one is applied. ORDER IS UNCHANGED: a job is still applied only after every
// job before it, and a parse touches no scene state. Not while the ingest gate holds the queue (the user may
// say no), and never past the cap the user agreed to.
const INGEST_LOOKAHEAD = 8;

/** checked, then parsed by three's loader (embedded data only) @param {any} object @param {string} from */
function parseIncomingGltf(object, from) {
    if (!checkGltf(object.element, from, 'object')) return Promise.reject(refusal('object'));
    const loader = readHiddenNodes(new GLTFLoader(embeddedOnlyManager(from, 'object')));
    return new Promise((resolve, reject) => {
        loader.parse(object.element, '', (gltf) => resolve(gltf), (error) => reject(error));
    });
}

/** start the parse of the next few glTF jobs (their promise rides the job) */
function lookAheadIngest() {
    const n = Math.min(INGEST_LOOKAHEAD, ingestQueue.length, Number.isFinite(ingestCap) ? Math.max(0, ingestCap) : Infinity);
    for (let k = 0; k < n; k++) {
        const job = /** @type {any} */ (ingestQueue[k]);
        if (job.parsed || job.args[1] == null || !isObjectUuidList(job.args[1])) continue;
        job.parsed = parseIncomingGltf(job.args[0], job.args[7] ?? 'peer');
        job.parsed.catch(() => {}); // a rejection is reported when the job is applied, not here
    }
}

/** How many objects are parked. Read by the suite and the 26-A meter. */
export function ingestBacklog() {
    return ingestQueue.length;
}
registerMetricSource('ingestBacklog', ingestBacklog);
// fix-late-joiners row 1: the objects a peer ANNOUNCED (`loading`) that have not arrived yet. A late join's
// objects come one wire message (one task) at a time, so the parked queue stays short (measured: <= 18 of
// 500) while the batch is far from done — the ingest draw rule must see the announcement, not only the queue.
registerMetricSource('loadingLeft', () => /** @type {string[]} */ (get(loading)).length);

/** An `object` the applier will not apply: one wireErrors row, and the refusal the ingest queue resolves.
 * @param {string} from @param {string} why */
function refusedObject(from, why) {
    noteWireError(from || '?', 'refused:object', why);
    return refusal('object');
}

/**
 * @param {any} object @param {string[]|null} uuid @param {boolean} [override]
 * @param {string} [groupuuid] @param {number[]} [pos] @param {number[]} [rot] @param {number[]} [scale]
 * @param {string} [from] @param {Promise<any>} [parsed] the glTF already being parsed (the drainer's look-ahead)
 */
async function applyCreateObject(object, uuid, override, groupuuid, pos, rot, scale, from = 'peer', parsed = undefined) {
    if (uuid == null) {
    // checked before three's loader sees it (loadGuardCore.js); a refusal throws into the
    // ingest queue's failure path like any other object that cannot be built
    let mesh = parseCheckedObject(object.element, from, 'object');
    // an incoming object can only carry a STALE edit wireframe (a peer on an
    // older build, or a scene saved with a session open) — never a live one
    stripEditOverlays(mesh);
    // 64-vector: a heavy vector shape travels as its record only; its triangles are rebuilt here
    rebuildVectorFromRecord(mesh);
    clearInboundDraftFlags(mesh);
    // the objects group itself is never an object to replace or to double
    if (mesh.uuid === sceneObjects.uuid) throw refusedObject(from, 'names the objects group');
    markLatticesDirty(); // 111 deform: an arriving object may carry a lattice, bent on the first frame it is drawn
    let existing = override ? sceneObjects.getObjectByProperty('uuid', mesh.uuid) : null;
    // a replace stays under the parent it has, guest-gap: ...or goes under the parent the sender names, when we hold that
    // one (it was grouped while we were joining). An id we do not hold may be the sender's top level or a group we lack:
    // it stays where it is. The sender's top level is said in a word (`top`).
    const named = !existing ? null : object.top === true ? sceneObjects : groupuuid ? sceneObjects.getObjectByProperty('uuid', groupuuid) : null;
    const place = named && (named === sceneObjects ? object.top === true : !existing.getObjectByProperty('uuid', named.uuid)) ? named : (existing?.parent ?? sceneObjects);
    const hadChildren = existing && takeLight(existing, mesh);
    if (hadChildren) {
        // a light that changed on the other side: written into the one that is here, no new set of lights
        if (place !== existing.parent) place.add(existing); // (its pose under that parent came with it)
        for (const child of hadChildren) {
            const keep = keepSet(sceneRoot(), child);
            for (const shadow of shadowsInUse(child)) keep.add(shadow);
            disposeTree(child, { keep });
        }
    } else if (existing) {
        // replace IN PLACE (under `place`). The gizmo has to let go first or it
        // keeps steering an object that is no longer in the scene (deleteObject's rule).
        if (controls?.object?.uuid === existing.uuid) controls.detach();
        const shadows = lightsReplace(existing, mesh); // a prefab update: its lights stay the lights they are
        existing.parent?.remove(existing);
        place.add(mesh)
        // AFTER the replacement is in the scene: anything the two share is then in the
        // keep set and survives, which a dispose before the add would have freed.
        const keep = keepSet(sceneRoot(), existing);
        for (const shadow of shadows) keep.add(shadow);
        disposeTree(existing, { keep });
    } else if (sceneObjects.getObjectByProperty('uuid', mesh.uuid) == null) {
        // …and an override for something we never had falls through to here. It used to
        // read `overrideObject.parent` unconditionally and THROW on null.
        let group = sceneObjects.getObjectByProperty('uuid', groupuuid)
        // light-add-freeze: a light another person or their AI just made, or brought back with an undo or redo (alone or in
        // an object), is held out of the drawing here too until its programs exist. Not one of an announced scene
        lightsArrive(mesh, object.made === true);
        if (group) group.add(mesh)
        else sceneObjects.add(mesh);
    }
    } else {
        // console.log("Adding GLTF object " + uuid)
        // a glTF made by the sender's exporter embeds everything it needs: a uri that is not a data
        // URL (or an absurd size) refuses the object, and the loader cannot fetch either way
        // the id list is checked HERE as well as at the wire check: node i takes uuid[i], so a list that is not
        // one id string per node (or that names the objects group itself) refuses the object; nothing is added
        if (!isObjectUuidList(uuid)) throw refusedObject(from, 'id list');
        if (uuid.includes(sceneObjects.uuid)) throw refusedObject(from, 'names the objects group');
        // fix-late-joiners: parsed ahead by the drainer when it could (parseIncomingGltf), applied here in order
        const epoch = ingestEpoch;
        const landing = ingestLanding;
        const result = await (parsed ?? parseIncomingGltf(object, from));
        // a clear (or its own removal) came in while this was read: it belongs to the wiped scene, nothing lands
        if (epoch !== ingestEpoch || landing?.dropped) return undefined;
        if (result.scene.children.length > uuid.length) throw refusedObject(from, 'more nodes than ids');
        // 46: a texture the sender drew from a KTX2 twin arrives with the twin beside its
        // plain image (KHR_texture_basisu + fallback): re-form the twin here
        void attachTwinsFromGltf(result, object.element);
        // fix-late-joiners: the loader sanitized every name ("Gate zone" -> "Gate_zone"); the JSON has the real one
        restoreGltfNames(result, object.element);
        const hiddenOnSender = object?.visible === false;
        // fix-late-joiners row 6: one primitive per slot group came back as a Group of meshes: fold it into one mesh
        if (object?.slots && result.scene.children.length === 1) {
            const node = result.scene.children[0];
            const { rejoinSlotPrimitives } = await import('./slotRejoin.js'); // lazy: only a `slots` message pays
            if (epoch !== ingestEpoch || landing?.dropped) return undefined;
            const whole = rejoinSlotPrimitives(node, object.slots);
            if (whole) {
                result.scene.remove(node);
                result.scene.add(whole);
            }
        }
        result.scene.uuid = uuid
        result.scene.children.forEach((object, index) => {
          let mesh = object.clone()
          clearInboundDraftFlags(mesh);
          if (hiddenOnSender) mesh.visible = false;
          mesh.uuid = uuid[index]
          object.uuid = uuid[index]
          const existing = sceneObjects.getObjectByProperty('uuid', mesh.uuid)
          if (existing) {
              // NEVER a second copy of one uuid. The old shape added conditionally and
              // then ran the `groupuuid` block unconditionally (the indentation lies —
              // there are no braces), so an override ADDED the fresh mesh beside the old
              // one, and even a plain re-send attached a duplicate into the group.
              if (!override) return;
              if (controls?.object?.uuid === existing.uuid) controls.detach();
              const shadows = lightsReplace(existing, mesh);
              const keepExisting = keepSet(sceneRoot(), existing);
              for (const shadow of shadows) keepExisting.add(shadow);
              existing.parent?.remove(existing);
              disposeTree(existing, { keep: keepExisting });
          }
          if (!existing) lightsArrive(mesh);
          sceneObjects.add(mesh)
          markLatticesDirty(); // 111 deform
            if (groupuuid){
                let group = sceneObjects.getObjectByProperty('uuid', groupuuid)
                if (group) group.attach(mesh)
                // if (group.parent.parent.parent !== null) {
                // mesh.position.set(0, 0, 0);
                // mesh.rotation.set(0, 0, 0);
                // mesh.scale.set(1, 1, 1);
                // } else {
                if(pos && rot && scale) {
                    mesh.position.set(pos[0], pos[1], pos[2]);
                    mesh.rotation.set(rot[0], rot[1], rot[2]);
                    mesh.scale.set(scale[0], scale[1], scale[2]);
                }
            } else if (pos && rot && scale) {
                // A TOP-LEVEL mesh takes the pose IN NUMBERS. 36-sim B2: the sender parks
                // animated objects at their base and captures pos/rot/scale synchronously
                // (88), but GLTFExporter.parse is ASYNC — it reads the node transform AFTER
                // the park was restored, so under load the BYTES carried a mid-swing pose and
                // the joiner baked it as its animation base (measured: a Bounce base 0.235 m
                // off). The numbers are the parked pose; the bytes are whenever the exporter
                // got to it. (This used to apply only to an override heal.)
                mesh.position.set(pos[0], pos[1], pos[2]);
                mesh.rotation.set(rot[0], rot[1], rot[2]);
                mesh.scale.set(scale[0], scale[1], scale[2]);
            }
        });
    }
    //Trigger reactivity for UI list of objects
    pokeScene();
}

/**
 * Sends all objects in the scene to the given peer.
 * @param {string} peerId - The ID of the peer to send the objects to.
 * @param {any} [element] - subtree to send (the null-peerId group path); absent = the whole scene
 * @param {{override?: boolean, groupparent?: string, skipUuids?: Set<string>}} [opts] - R22 round 32: `override` marks this send as an
 *   ARRIVAL HEAL, so the receiver REPLACES the objects it already holds instead of
 *   deduping them away. Set by exactly one caller (the `arriving` row of
 *   `deferUntilShareChoice`); absent everywhere else, and when absent every message this
 *   walk emits is byte-identical to what it always sent. 59 T1: `groupparent` (the
 *   null-peerId group path only) names the root's parent, so a model replaced inside a
 *   group lands back inside it on every peer; absent = the scene root, as always.
 * @returns {Promise<boolean>} true once everything was handed to the wire (the meshes leave after a wait and an
 *   export each, see wire/sendTrack.js), false when the send was given up. Nothing is sent differently for it.
 */
export function sendObjects(peerId, element, opts = {}) {
    let groupid;
    const track = createSendTrack();
    if (peerId === null && isPristinePackRef(element)) {
        // 30c: a placed KIT PIECE reaches every peer as its stub; each refills it from
        // the pack (no GLTF of a 1 MB piece per placement — see packRefs.js)
        peer.send(withObjectRevs({ type: 'object', element: stubElementOf(element), groupuuid: element.parent?.uuid, ...(opts.override ? { override: true } : {}) }));
        track.close();
        return track.done;
    }
    if (peerId === null && element?.isMesh && element.userData?.splat) {
        // 102: a placed SPLAT carrier is ONE mesh, not an import root — the root path below sends a
        // 'group' (the record without the mesh) and then only its children, so a peer got an empty node
        peer.send(withObjectRevs({ type: 'object', element: objectToJSON(element), groupuuid: element.parent?.uuid, pos: element.position.toArray(), rot: element.rotation.toArray(), scale: element.scale.toArray(), ...(opts.override ? { override: true } : {}) }));
        track.close();
        return track.done;
    }
    if (peerId === null) {
        groupid = element.uuid;
        // 59 T1: `groupparent` (additive) — a replaced model keeps its parent on every peer
        peer.send({type: 'group', name: element.name, uuid: element.uuid, groupparent: opts.groupparent ?? null,
            pos: element.position.toArray(),
            rot: element.rotation.toArray(),
            scale: element.scale.toArray(),
            // 26-F: the ROOT of a placed import is sent by THIS message, which carried no
            // userData — so a stamp on an imported model's root (its `reduced` report, an
            // AI mesh's `aiGen` provenance) never reached a peer, while the same stamp on a
            // nested group did (sendObject's 23-C1 branch). Same additive field, same
            // receiver merge; absent when there is nothing to carry.
            ...(element.userData && Object.keys(element.userData).length ? { userData: element.userData } : {}),
            ...(element.visible === false ? { visible: false } : {}),
            ...(opts.override ? { override: true } : {})
        });
    }

    // 26-B (audit M1): the uuid list is built PER CALL. It used to be a module-level
    // array that `countObjects` PUSHED onto and only the timer emptied, so two
    // approvals 400ms apart both counted into it: the second joiner was told to expect
    // the first joiner's objects too and its progress bar read "12/40" forever, while
    // `count` itself was the RUNNING TOTAL rather than this send's.
    const uuidList = /** @type {string[]} */ ([]);
    // `skipUuids` (a reply over a link that came back): top-level objects the asker holds a newer copy of
    const count = countObjects(element, uuidList, element ? undefined : opts.skipUuids);
    console.log("Sending " + count + " objects to " + peerId);

    // Wait 500ms to ensure the connection is established before sending the objects
    // fix-late-joiners row 1: …unless it already is (the handshake's getobjects arrived ON it): then a task's
    // wait is enough — the 500 ms was a flat half second of every late join
    const openNow = peerId !== null && !!peer?.connections?.[peerId]?.open;
    setTimeout(() => {
        // …and RESOLVE THE CONNECTION HERE, not 500ms ago. `peer.connections[peerId]`
        // is undefined while the dial is still in flight and closed when the joiner
        // gave up in between; both used to throw INSIDE A TIMER, where nothing catches
        // it — the handshake reply simply vanished with an uncaught TypeError.
        const conn = peerId === null ? peer : peer?.connections?.[peerId];
        if (!conn || (peerId !== null && !conn.open)) {
            console.log('Not sending ' + count + ' objects to ' + peerId + ': the connection is gone');
            track.drop();
            return;
        }
        // …and the SUBTREE too (wild-assets): an import replaced, undone or cleared inside
        // these 500ms is DETACHED by now, and the walk below reads `parent.parent.parent` —
        // the same uncaught TypeError inside a timer. Whatever removed it already sent its own
        // delete (or the replacement's sync), so there is nothing left to send.
        if (element && !inSceneObjects(element)) {
            console.log('Not sending ' + count + ' objects: "' + (element.name || element.uuid) + '" left the scene');
            track.drop();
            return;
        }
        // Send amount of objects to be sent and their uuids
        sendToPeer(conn, {type: 'loading', count: count, uuids: uuidList});
        // park animated objects at their base pose so the receiver captures the
        // TRUE animation base, not a mid-swing pose (88). The walk below reads
        // every transform synchronously, so restore right after.
        const restore = parkAnimatedAtBase();
        try {
            // late-joiner-longtask: send what the `loading` line above announced, i.e. what we held when we were
            // ASKED, not what we hold now. An empty joiner asked by its host used to wait out this timer while the
            // host's scene landed and then serialise it all straight back (up to ~480 toJSON + msgpack in one task,
            // 150-250 ms on the joiner at CPU x4, the late-joiner-scale row-1 long task), under a `loading 0` header.
            // Whatever arrived or was made since travels on its own message.
            sendObject(conn, element, groupid, { ...opts, onlyUuids: new Set(uuidList), track });
        } finally {
            restore();
            track.close();
        }
    }, openNow ? 0 : 500);
    return track.done;
}

/** is `element` still under objectsGroup (not detached by a delete, an undo or a clear)? @param {any} element */
function inSceneObjects(element) {
    for (let o = element; o; o = o.parent) if (o === sceneObjects) return true;
    return false;
}

/**
 * Should this leaf mesh be sent as toJSON instead of GLTF? Only a MATERIAL ARRAY
 * needs it (GLTF loses the array — see the branch that uses this).
 *
 * Size is the catch: toJSON writes geometry attributes and the index as PLAIN NUMBER ARRAYS,
 * about 9 bytes a number on the wire, where the GLTF path packs them as binary. So above the cap
 * the mesh goes by GLTF with its slot layout beside it. (Until mesh-msg-chunks the sender's packer
 * also made one nested call per element and overflowed the call stack on a long array, under this
 * cap too since the index is not counted here; peerCodec's FlatPacker walks arrays in a loop now.)
 * @param {any} element
 */
function multiMaterialSyncable(element) {
    if (!isMultiMaterial(element)) return false;
    const position = element.geometry?.attributes?.position;
    // 45000 floats, and this one does NOT follow the raised meshBudget ceiling:
    // that ceiling was raised because RAW BYTES ride the wire fine (12 MB measured),
    // while this path sends toJSON's PLAIN NUMBER ARRAYS (bigger on the wire, slower to read).
    if (position && position.count * 3 > 45000) {
        // fix-late-joiners row 6: it goes by glTF, and its slot LAYOUT rides beside it (slotGroups.slotLayoutOf):
        // the joiner folds the per-slot primitives back into this mesh, so nothing is lost and nothing is said
        return false;
    }
    return true;
}

/**
 * fix-late-joiners row 1 — A PRIMITIVE TRAVELS AS ITS RECIPE. Every app-made box, sphere or cylinder used to
 * go through GLTFExporter (async, base64 buffers) and arrive through GLTFLoader (a parse with a data-URI
 * fetch per buffer, several tasks each), one object per drain step: a 500-object scene took 26 s to land on
 * a late joiner at CPU x4, and the joiner got a plain BufferGeometry back instead of the parametric one.
 * A pristine parametric geometry is a few numbers in toJSON and ObjectLoader builds it synchronously; every
 * receiver already reads that shape (lights, parents and convert-to-mesh use it), so the wire stays as it is.
 * PRISTINE is the whole condition: toJSON writes a parametric geometry as its PARAMETERS ONLY, so any
 * in-place edit (a vertex drag, a sculpt) would be lost — every attribute must be unmodified (version 0)
 * and no edit flag set. Textured materials keep the GLTF path (its KTX2 twins, its image packing).
 * @param {any} element
 */
export function primitiveSyncable(element) {
    if (!element?.isMesh || element.type !== 'Mesh') return false;
    const geometry = element.geometry;
    if (!geometry || geometry.type === 'BufferGeometry' || !geometry.parameters) return false;
    if (element.userData?.vertexEdited || element.userData?.faceEdited || geometry.userData?.__topo) return false;
    if (Object.keys(geometry.morphAttributes ?? {}).length) return false;
    for (const attribute of Object.values(geometry.attributes ?? {})) if (/** @type {any} */ (attribute).version !== 0) return false;
    // the points themselves: a copy of an edited shape starts its versions at 0 again
    if (losesPoints(element)) return false;
    const material = element.material;
    if (!material || Array.isArray(material)) return false;
    for (const value of Object.values(material)) if (/** @type {any} */ (value)?.isTexture) return false;
    return true;
}

/**
 * 80a K3: one object, as it is here, to one peer as an arrival heal (`override`: the receiver
 * replaces its copy in place). The answer to an edit the lock gate refused. Its subtree goes too.
 * @param {any} conn @param {string} uuid @returns {boolean} sent
 */
export const healObjectTo = (conn, uuid) => healObjectsTo(conn, [uuid]);

/**
 * Several objects (at any depth), as they are here, to one peer as arrival heals. Never announced (no `loading`
 * line): the receiver holds most of them, and its size question and its bar count what is announced as new.
 * @param {any} conn @param {string[]} uuids @param {{missed?: boolean}} [opts] `missed`: marked as the answer to the receiver's ask
 * @returns {boolean} sent
 */
export function healObjectsTo(conn, uuids, opts = {}) {
    const targets = uuids.map((uuid) => sceneObjects?.getObjectByProperty('uuid', uuid)).filter(Boolean);
    if (!targets.length || !conn?.open) return false;
    // the same ritual as every serializer: animated objects at their base pose while we read them
    const restore = parkAnimatedAtBase();
    try {
        for (const target of targets) sendObject(conn, { children: [target] }, target.parent && target.parent !== sceneObjects ? target.parent.uuid : undefined, { override: true, ...opts });
    } finally {
        restore();
    }
    return true;
}

/**
 * @param {any} conn @param {any} element @param {string|undefined} groupuuid
 * @param {{override?: boolean, missed?: boolean, onlyUuids?: Set<string>, track?: ReturnType<typeof createSendTrack>}} [opts] see `sendObjects` — threaded through EVERY
 *   recursive call, because a subtree of an arrival heal is still an arrival heal. `onlyUuids`: send only the
 *   top-level children named (what a handshake reply announced); absent = every child.
 */
export function sendObject(conn, element, groupuuid, opts = {}) {
    // spread into every outgoing message: present only for an arrival heal, so an
    // ordinary handshake reply stays byte-identical (the `labels`-when-empty precedent)
    // `missed`: the answer to a guest's ask for what it missed (sessionHandshake.js sendMissed), which its lock gate may drop
    const heal = opts.override ? { override: true, ...(opts.missed ? { missed: true } : {}) } : {};
    // a replace of an object at the top level says so (`top`): the id of our objects group means nothing to the receiver
    const topOf = (/** @type {any} */ el) => (opts.override && el.parent === sceneObjects ? { top: true } : {});
    // `onlyUuids` picks among the TOP-LEVEL children only: the walk recurses into a mesh's children, which
    // countObjects never lists, so a filter below the top would drop them
    const below = opts.onlyUuids ? { ...opts, onlyUuids: undefined } : opts;
    let objects = [];
    let test = new THREE.Vector3();
    if (typeof element !== 'undefined') {
        objects = element.children;
    } else {
        objects = sceneObjects.children;
    }
    // Iterate over all objects in the scene
    objects.forEach(element => {
        let vectorElement; // 64-vector: a vector shape's wire element (vectorGate.js)
        // viewer perms: never sync a viewer's local-only objects to a peer
        if (element.userData && element.userData.__localOnly) return;
        if (opts.onlyUuids && !opts.onlyUuids.has(element.uuid)) return;
        if (isPristinePackRef(element)) {
            // 30c: a pristine KIT PIECE travels as a stub (one small message) and the
            // receiver refills it from its pack — packRefs.js carries the measurement (one
            // wall is 7.9 MB as toJSON). ObjectLoader path: the element's matrix is LOCAL,
            // and the receiver adds it under `groupuuid`.
            sendToPeer(conn, withObjectRevs({
                type: 'object',
                element: stubElementOf(element),
                groupuuid: element.parent?.uuid,
                ...heal,
                ...topOf(element)
            }));
            return;
        }
        if (hasAnimatedImport(element.uuid)) {
            // rigs travel as their original file bytes, one message
            sendAnimatedImport(conn, element, opts);
        } else if (element.type == "Group") {
            if (element.parent.parent.parent !== null) {
                groupuuid = element.parent.uuid
                // console.log("group uuid: " + groupuuid);
            }
            // under a parent the receiver sets the numbers as the group's LOCAL pose (createGroup), so that is what goes
            if (groupuuid) test.copy(element.position);
            else element.getWorldPosition(test);
            sendToPeer(conn, {
                type: 'group',
                name: element.name,
                uuid: element.uuid,
                groupparent: groupuuid,
                pos: test.toArray(),
                rot: element.rotation.toArray(),
                scale: element.scale.toArray(),
                // 23-C1 fix: a Group can CARRY data (a device whose mesh() is a Group keeps
                // its whole document in userData.device) — additive, absent on the /group
                // command path and ignored by an older receiver
                ...(element.userData && Object.keys(element.userData).length ? { userData: element.userData } : {}),
                // fix-late-joiners: a hidden group stays hidden on the joiner (additive; absent when visible)
                ...(element.visible === false ? { visible: false } : {}),
                ...heal
            });
            // the 4th argument used to be a stray `groupuuid` that the 3-parameter
            // signature silently dropped — it is `opts` now, which is what a recursion
            // into a subtree of an arrival heal has to carry
            sendObject(conn, element, element.uuid, below);
        } else if (element.type.endsWith('Light') || element.userData?.measure) {
            // (48 B2: a measurement item is an empty node with its record in userData — toJSON
            // carries it exactly, where the GLTF exporter would hand the receiver a bare node)
            element.getWorldPosition(test);
            groupuuid = element.parent.uuid
            // Send each object as a JSON object
            sendToPeer(conn, withObjectRevs({
                type: 'object',
                element: objectToJSON(element),
                groupuuid: groupuuid,
                pos: test.toArray(),
                rot: element.rotation.toArray(),
                scale: element.scale.toArray(),
                ...heal,
                ...topOf(element)
            }));
        } else if (element.children.length > 0) {
            //send only this object without children
            //then use send objects to send children
            element.getWorldPosition(test);
            groupuuid = element.parent.uuid
            // Send each object as a JSON object
            let elementClone = element.clone();
            elementClone.uuid = element.uuid;
            elementClone.children = [];
            sendToPeer(conn, withObjectRevs({
                type: 'object',
                element: objectToJSON(elementClone),
                groupuuid: groupuuid,
                pos: test.toArray(),
                rot: element.rotation.toArray(),
                scale: element.scale.toArray(),
                ...heal,
                ...topOf(element)
            }));
            sendObject(conn, element, element.uuid, below);
        } else if (element.userData?.textPath || element.userData?.decal || element.userData?.splat) {
            // 102: a SPLAT carrier too — a box proxy + its record; toJSON keeps the proxy's draw-nothing flags
            // 64 TX1: a TEXT carrier travels as its RECORD — toJSON read NOW, while the park hook holds
            // the placeholder (~3 KB). The GLTF branch below exported it in a later callback, after the
            // park was restored: the solid's [face, side] array split into a GROUP of primitives and a
            // late joiner got a Group the text runtime never picks up (measured: type Group, no text)
            sendToPeer(conn, withObjectRevs({
                type: 'object',
                element: objectToJSON(element),
                groupuuid: groupuuid,
                pos: element.position.toArray(),
                rot: element.rotation.toArray(),
                scale: element.scale.toArray(),
                ...heal,
                ...topOf(element)
            }));
        } else if ((vectorElement = vectorWireElement(element))) {
            // 64-vector: a vector shape is its RECORD — toJSON, without its triangles when they are
            // heavy (the receiver rebuilds them), where the GLTF route ships every vertex as base64
            sendToPeer(conn, withObjectRevs({
                type: 'object',
                element: vectorElement,
                groupuuid: groupuuid,
                pos: element.position.toArray(),
                rot: element.rotation.toArray(),
                scale: element.scale.toArray(),
                ...heal,
                ...topOf(element)
            }));
        } else if (multiMaterialSyncable(element)) {
            // A MATERIAL ARRAY cannot survive the GLTF round trip: the exporter
            // splits geometry.groups into one primitive per material and the loader
            // reassembles that as a GROUP of single-material child meshes, so the
            // receiver ends up with a Group (0 slots, 0 groups, fresh child uuids)
            // instead of the mesh — measured in tests/e2e/object-sync. toJSON +
            // ObjectLoader DOES round-trip arrays, geometry.groups and data-URL
            // textures, which is why lights, parent meshes, convert-to-mesh, prefabs
            // and sessions all already use it (see objectActions' note on the rule).
            sendToPeer(conn, withObjectRevs({
                type: 'object',
                element: serializeMeshWithGroups(element),
                groupuuid: groupuuid,
                pos: element.position.toArray(),
                rot: element.rotation.toArray(),
                scale: element.scale.toArray(),
                ...heal,
                ...topOf(element)
            }));
        } else if (primitiveSyncable(element)) {
            // fix-late-joiners row 1: a pristine primitive as its recipe (see primitiveSyncable); the
            // ObjectLoader path keeps name, visibility, userData and the parametric geometry exactly
            sendToPeer(conn, withObjectRevs({
                type: 'object',
                element: objectToJSON(element),
                groupuuid: groupuuid,
                pos: element.position.toArray(),
                rot: element.rotation.toArray(),
                scale: element.scale.toArray(),
                ...heal,
                ...topOf(element)
            }));
        } else if (!gltfWriterReady()) {
            // diet-2110: the first model of a session waits for the writer. It is read again then, parked again: the writer
            // reads the subtree at parse, and by that time the caller has let the moving objects go
            // (the wait for the writer is a part of the send too: whoever waits for the mesh waits through it, wire/sendTrack.js)
            const track = opts.track;
            track?.begin();
            void loadGltfWriter().then((writer) => {
                if (!inSceneObjects(element)) return;
                if (!writer) return void showToast('Could not share "' + (element.name || element.type) + '" with peers');
                const restore = parkAnimatedAtBase();
                try {
                    sendObject(conn, { children: [element] }, groupuuid, { override: opts.override, track });
                } finally {
                    restore();
                }
            }).finally(() => track?.end());
        } else {
            // capture the transform NOW (synchronously, while animated objects
            // are parked at their base) — the exporter callback fires later (88)
            const pos = element.position.toArray();
            const rot = element.rotation.toArray();
            const scale = element.scale.toArray();
            // fix-late-joiners: glTF has no visibility, so a HIDDEN object (a spawner's template, a trigger zone,
            // a hidden original) reached every late joiner VISIBLE. Read now, while the flow runtime is parked at
            // its base, so this is the authored state; additive, absent for a visible object.
            const hidden = element.visible === false;
            // fix-late-joiners row 6: a multi-slot mesh too big for toJSON — its slots, for the joiner to rejoin
            const slots = slotLayoutOf(element);
            // 46: KTX2 twins ride the wire beside the plain image (ktx2Twins.js)
            const exporter = withoutScratchUserData(withTwins(newGltfExporter())); // fix-autosave-stamp
            // the caller of sendObjects may wait for this mesh to be on the wire (wire/sendTrack.js)
            const track = opts.track;
            track?.begin();
            exporter.parse(
                element,
                function (result) {
                    try {
                        sendToPeer(conn, withObjectRevs({
                            type: 'object',
                            element: result,
                            uuids: [element.uuid],
                            groupuuid: groupuuid,
                            pos: pos,
                            rot: rot,
                            scale: scale,
                            ...(hidden ? { visible: false } : {}),
                            ...(slots ? { slots } : {}),
                            ...heal
                        }));
                    } finally {
                        track?.end();
                    }
                },
                function (error) {
                    track?.end();
                    // an export failure used to be invisible: nothing was sent and
                    // nothing said so, leaving a hole in the receiver's scene
                    console.log(error);
                    showToast('Could not share "' + (element.name || element.type) + '" with peers');
                },
                // OPTIONS ARE THE FOURTH ARGUMENT OF parse(), not the constructor. three's
                // GLTFExporter constructor takes none, so `new GLTFExporter({...})` silently
                // discarded them — which is why the long-standing `{outputEncoding: 'json'}`
                // here never did anything either.
                //
                // onlyVisible: FALSE matters because three DEFAULTS IT TO TRUE, so any object
                // hidden locally is omitted from the export and the peer never receives it at
                // all — a local hide becomes a DELETE for every late joiner. Found through the
                // camera preview, which hides the marker it is looking through: a peer joining
                // mid-game then had no such camera and could not follow the game to it
                // (measured: the box arrived, the previewed camera did not). A hidden object
                // must replicate; the receiver simply shows it.
                { onlyVisible: false }
            );
        }
    })

}

/** @param {any} element @param {string[]} sink the CALLER's uuid list (audit M1) @param {Set<string>} [skip] top-level objects left out */
function countObjects(element, sink, skip) {
    let objects = [];
    if (typeof element !== 'undefined') {
        objects = element.children;
    } else {
        objects = sceneObjects.children;
    }
    objects.forEach(element => {
        if (skip?.has(element.uuid)) return;
        // 30c: a kit-piece stub is ONE message; its children are refilled, never sent
        if (element.type == "Group" && !hasAnimatedImport(element.uuid) && !isPristinePackRef(element)) {
            countObjects(element, sink);
        }
        sink.push(element.uuid)
    })
    return sink.length;
}
