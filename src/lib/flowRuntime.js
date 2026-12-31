import { writeUniformSlot } from './uniformWrite.js';
import * as THREE from 'three';
import { normalizeLattice, formOffsets } from './lattice/latticeCore.js'; // 111 deform: Set form
import { blendLatticeTo } from './lattice/latticeRuntime.js';
// `{v}` labels for the HUD — 'Gems: {v}' needs no string node and no string socket type
import { beatAtWall, wallAtBeat, runAnchor, onBeatGrid, lastGridBeat, nextGridBeat, euclidSpec, lastEuclidBeat, nextEuclidBeat, snapBeat } from './musicPatterns.js'; // sound-nodes-a: a leaf
import { gameValueOf, gameValueMax } from './gameValues.js';
import { cameraShake, screenFlash, hitPause } from './gameFeelFx.js'; // 102b-hud row 19 // 102b-hud: the Game Value node's published source
import { filmSeconds } from './filmClock.js';
import { sessionNow, onSessionClockJump } from './sessionClock'; // 25-E: the synced clock is the SESSION's
import { elapsedNow } from './scriptElapsed.js';
import { autostartElapsed, wiredElapsed } from './hudTimerClock.js'; // 92-correct row 1: a leaf
import { setScriptElapsed, setScriptPlaying, restoreScriptBones, setScriptBoneStage } from './sandbox/scripts.js'; // 96 R2: bones a script posed go back each tick
import { foreignFrame, onForeignPaused, resumeForeign, setSceneLookup } from './sandbox/engine.js';
import { get } from 'svelte/store';
import { phaseBegin, phaseEnd, PHASE_INPUT, PHASE_FLOW, PHASE_MODULES, PHASE_PHYSICS } from './perf/perfMarks.js'; // 34 PF: an import-free leaf
import { flowGraphs, mutedFlowObjects, syncedAnimations, flowValues, flowValuesWanted, onFlowValuesRead, scriptErrors, flowTriggers, SCENE_GRAPH, startGraphMirror, allNodes, allEdges, flowPaused, runtimeGraph, orphanGraphIds } from '../stores/flowStore';
// 21-F2: `isLocked` is the LOCAL play substate the recipe gate reads — see gamePlayActive
import { objectsGroup, isLocked, sceneRevision, globalScene, noteVisibility, isVRMode } from '../stores/sceneStore';
import { peers, showToast, showInfoToast, dismissToastById} from '../stores/appStore';
import { animationTypes, findNodeSpec } from './nodeCatalog';
import { num, bool } from './nodes/coerce.js'; // NODE-13: the built-ins' value rules, one copy
import { nodeEvalOf, nodeTickOf, nodeFireOf, nodeHudStateOf, nodeTriggerOf, nodeDriveOf, corePairTicks, coreTypesFlagged, coreTriggerTypes, coreDriveTypes, nodeScheduleOf, coreScheduledTypes, coreFireTypes } from './nodes/index.js'; // 2.0 N1: evalNodeBody dispatches through the definitions
// 21-E7.6: hudKinds is a leaf (it reads only moduleHudKinds, itself svelte/store-only)
import { isIndexValuedKind } from './hudKinds';
import { moduleEffects, moduleFrameTasks } from './moduleSDK';
import { moduleValueNodes, moduleNodeInputs, evalModuleValueNode } from './moduleNodeIO';
import { runScript, runScriptValue, runPlayerScript, reportScriptProblems, clearScriptError, setScriptSceneName } from './scriptRuntime';
import { builtinCodeActive, mergePlayerResult } from './builtinCode.js'; // 36-fb-code (F5): a leaf
import { scriptInputs, scriptOutputs, isScriptValue, coerceInput, SCRIPT_API_VERSION, codeNode, codeNodeArgs, callNative, harvestOutputs, SCRIPT_HELPERS } from './scriptIO'; // 34 D3: a leaf
import { updateSounds } from './soundRuntime';
import { noteHudPress } from './play/hudKeys.js'; // a leaf
import { colliderSpecOf } from './colliderSpec'; // B6: pure THREE leaf
import { impactStrengthFor } from './impactSpeed'; // fix-batch-1 #14: a leaf
import { surfaceOf } from './worldSound/surfaces.js'; // a leaf
import { hearSteps } from './worldSound/door.js';
import { updateParticles } from './particleRuntime';
// 36-sim: jiggle's park (a leaf over three + flowStore; closes no cycle)
import { startObjectFlowWatcher } from './objectFlow';
import { parkEditOverlays } from './editOverlays';
// A3: hudDocs is a LEAF (svelte/store only), so a static edge to it closes no cycle
import {
	hudRuntime,
	hudDocs,
	showHudScreen,
	visibleScreen,
	hudScreenOverride,
	hudElementShown, // 102b-hud
	hudDocOf,
	hudDocKeyFor,
	resolveScreen,
	hudValueOf,
	setHudValue,
	registerHudRowsReset
} from './hudDocs';
// 21-D6: gameState is a LEAF for exactly this reason — history imports THIS module, so a
// gameState that imported history would close the cycle.
import {
	gameState,
	setGameState,
	setGameVar,
	applyGameVarOp,
	gameVar,
	gameElapsed,
	commitGameState,
	roundUnderway,
	roundCutoff,
	resetGame
} from './gameState';
// 21-G4: peerVars is a LEAF too (svelte stores + the store-only appStore), so the same
// argument applies — a static edge closes nothing.
import {
	setPeerVar,
	myPeerVar,
	peerVarOf,
	peerVarSum,
	peerVarMax,
	leaderboardText
} from './peerVars';
// 21-E6: charController is a LEAF for the same reason gameState is (svelte stores,
// THREE, and two store-only modules), so a static edge closes nothing. It reaches
// physics itself through its own primed dynamic import.
import {
	charControl,
	playMoveSpeed,
	setCharControl,
	setPlayMoveSpeed,
	DEFAULT_FLY_SPEED,
	localPlayerBody
} from './charController';
import { playViewSettings } from './playViewSettings.js'; // 92-input GC4 (a leaf)
import { screenShape, setScreenVR } from './screenShape'; // 2.11: a leaf
import { flightRead, glideFields } from './flight/flightSettings.js'; // a leaf (playViewSeam here would close the history cycle)
import { gameFeelActive } from './gameFeel'; // 78 F10: a leaf (sceneStore + svelte/store)
import { scenePhysicsState_ } from './scenePhysics'; // gaps-hud-play: the title screen rule (already in boot)
// 78 F2/F3/F8: the pure halves of On Hover, Hover Animate and Toggle Animation (a leaf)
import { hoverEnvelope, ringLength, OVER_WINDOW, doorApply, doorPoseAt, poseIndexOf } from './hoverCore.js';
import { playGameSound, isGameSound } from './gameSfx';
import { bodyDistance } from './playReach.js'; // 78 F10: Proximity to the player's body (a leaf)
// 27-B: recovery paths report through the diagnostics ring instead of console.log,
// so a user can hand over what happened (hardening audit H4). A zero-import leaf.
import { log } from './diagnostics';
// 48 D1: the node graph debugger — its stores (a leaf) and its pure rules (an import-free leaf)
import { dbg, installFlowDebug, setDebugPaused, debugStatus, debugValues, debugOpen } from './flowDebug.js';
import { breakpointReach, breakpointHit, chooseStep, enqueue, formatValue, formatPulse, watchKey } from './flowDebugCore.js';
import { outputHandleType, outputType } from './flowSockets';
import { safeStorage } from './safeStorage';
// 30 P4: the device-local store Store Value / Stored Value read and write (a leaf)
import { sceneValueKey, sceneReadKey, readStored, writeStored } from './gameStorage';
import { sendToPage, pageEventValues } from './embedHook.js';
import { runPlayLook } from './playLookHook.js'; // tpenv-v1
import { runStorm, stormMoment } from './storm/stormHook.js';
import { relief } from './relief/reliefGate.js';
import { wet } from './weather/wetGate.js';
import { lazyOnce } from './lazyOnce.js';
// 102b-embed row 16: Set Variant's LOCAL switch lives in the LAZY materialVariants chunk (off both boots)
const withVariants = lazyOnce(() => import('./materialVariants.js'));
// 30b (core-games): the game-feel nodes' runtime half (announce/sound/burst/haptic/music)
import { runGameFeelAction, updateGameMusicNodes, primeGameFeelActions, runVibrate, vibrateHere, feelVibration } from './gameFeelActions';
// 34 R2 (T3): the game kit — its action nodes act on the stamp edge here, its document ticks here
import { KIT_ACTION_TYPES, runKitNodeAction, installKitNodes } from './kit/nodes.js';
import { kartConfig } from './kartDrive.js'; // a leaf: drive mode's settings in range
import { tickKit, onChaseMoved, primeKitRuntime, kitAuthorityId, kit } from './kit/runtime.js';
/** 34 R3: behaviours/app.js, set when it loads (behaviours/load.js; 102-boot-diet) @type {any} */
let behavioursRef = null;
import { onBehavioursLoad, loadBehaviours, hasBehaviourNode } from './behaviours/load.js'; // 102-boot-diet (a leaf)
import { reserveEngineNames } from './behaviours/engines.js'; // 102-boot-diet: on the boot already (sdk/kit)
// 31 (Stars Room): a scene's own settings rows (31-game-shell's leaf), and the pointing switch
import { registerGameSetting, gameSettingValue } from './gameSettings';
import { setPointGrabEnabled } from './pointGrab';
import { spawnedFromOf, transientObjects } from './transientObjects';
import { instanceKey, extraCopyList, extraCopyFrom, onCopiesChanged } from './copyRegistry.js'; // 92-correct row 2: a leaf (the instancing, copyGraphs.js, loads with the first copy) // 31: a copy answers to its template (a leaf)
import { pathCaptureNode } from './pathCaptureState'; // fix-batch-2: a leaf
import { animateInEditor, EDITOR_MOTION_TYPES } from './editorMotion'; // 78 F6: a leaf
import { createFlowTickIndex } from './flowTickIndex.js'; // a leaf
import { publishLiveStates, liveStatesWanted } from './nodeLiveState'; // 78 F7: a leaf
import { noteCheck, lastCheck, whyCardLine, whySentence, WHY_TYPES } from './triggerWhy.js'; // 78 F26: a leaf
import { applyPatrolOnPath, pathPreviewHeld } from './path/pathRuntime.js'; // 78 F4: a three leaf
import { applyRotor, applyFlowFloat, turntableAsRotor } from './sim/motionNodes.js'; // 36-fb F25/F24 (a three leaf)
// 85 N1/N2/N4: Oscillate, the tweens and the light nodes (three leaves over a pure core)
import { onGameRestart } from './gameShell'; // a leaf
import { stampOnEffectClock } from './motion/tweenCore.js';
/** @typedef {import('./motion/tweenCore.js').PauseSpan} PauseSpan */
import { applyOscillate, applyTween, tweenPosition, noteTweenRead, tickTweenNodes } from './motion/tweenNodes.js';
import { applyLightSwitch, applyLightIntensity, applyLightCycle, applyLightFlicker, pruneLightNodes } from './motion/lightNodes.js';
import { applyHighlight, applyPress, prunePressNodes } from './motion/pressNodes.js'; // 85 I2
import { isHovered } from './hoverState.js'; // 85 I2
import { openEvent } from './motion/tweenCore.js';
// 85 N5: Wind Sway + Flowing Water (vertex deformers + map scroll, a three leaf)
import { softNow } from './softbody/softProps.js'; // cloth and ropes
import { needWind, windRt } from './wind/windField.js'; // the sway / water / wind runtime, lazy
// 85 N3: Ambient Animal (a three leaf over motionNodes' Wander) + where the players are (stores only)
import { applyAmbientAnimal, ambientRead, tickAmbientNodes } from './motion/ambientNodes.js';
import { playerPositions } from './motion/players.js';
// 40 F15: general-purpose motion (a three leaf + its pure core)
import {
	applyFollowPath,
	applyWander,
	applyOrientVelocity,
	applyBodyWave,
	pruneBodyWaves,
	tickMotionNodes,
	motionOf, // 96 R2: api.motion()
	MOTION_PHASE
} from './motion/motionNodes.js';
// 37 (R6): variadic math/gate + the Switcher multiplexer (a leaf, no imports)
import { rigGoal, rigStep, validVec } from './cameraRig.js'; // 37 (R8): a three leaf
import { sprite2dRuntime, loadSprite2dRuntime, onSprite2dRuntime } from './sprite2d/sprite2dTick.js'; // 64-2d: a boot leaf (the runtime chunk stays lazy)
import { runPoseParks, runLookParks, outermostPark } from './parkHooks.js'; // 68: extra parks (prop tracks), a leaf
import { INPUT_LETTERS, socketCount, opFolds, foldMath, foldGate, switcherItems, switcherHandle, switcherIndexOf, switcherRadioIndex } from './variadicNodes.js';
import { blendSpeedWeights, smoothWeights, clipForSlot } from './tpanim/blendSpeed.js'; // 57 M3 (a leaf)
import { newTracker, trackPose } from './avatars/locomotion.js'; // 57 M3: a stream-safe speed (a leaf)
import { setConstraintOverride, setServoCommand, servoStatus, servoOwners } from './rig/constraintHub.js'; // 102 M7 (the solver loads on first use); 65-servo
import { isManySelector, resolveTargets, selectorKey, selectorCoreNow, loadSelectorCore } from './selectorPick.js'; // 102b-flows (a leaf; the resolver is lazy)
import { sendToPeer } from './wire/send.js';

// 116: a foreign runtime that ran over its frame budget too often is paused; the person may resume it
onForeignPaused(({ key, name, text }) => {
	showToast(name + ' was ' + text + '.', [{ label: 'Resume', action: () => void resumeForeign(key) }], { play: true });
});


// H3: inputRuntime is reached via a PRIMED dynamic import (the moduleSDK
// pattern) — a static edge would close the TDZ cycle history -> flowRuntime ->
// inputRuntime -> shortcuts -> history (inputRuntime pulls shortcuts for
// registerShortcut, and shortcuts' subtree reaches peerHandler -> flowGraphs,
// whose module body registers a history kind while history is mid-init).
/** @type {any} */ let inputRuntimeRef = null;

// 17-E A5: same treatment for animationPreview (the Play Animation node drives
// authored clips) — it registers the 'anim' history kind in its own module body,
// so a static edge here would close history -> flowRuntime -> animationPreview ->
// history and TDZ-crash the SSR prerender.
/** @type {any} */ let animRef = null;
// 48 S2: the sequence player (Play Sequence) — primed for the same reason: it imports
// animationPreview and this module statically
/** @type {any} */ let seqRef = null;
/** @type {any} */ let physicsRef = null;
/** @type {any} */ let playSettingsRef = null; // 78 F11 (primed: playSettings reaches module code)
/** @type {any} */ let jointsRef = null;
/** @type {any} */ let spawnerRef = null;
/** B6: which On Rest nodes have already fired for the current rest episode
 * @type {Map<string, boolean>} */
const restFired = new Map();
/** B6: rising-edge map for the physics ACTION nodes (a pulse is high ~0.3 s, so
 * an action must run once per pulse, not once per frame) @type {Map<string, boolean>} */
const physicsActionEdge = new Map();
/** test-health-1: the trigger STAMP each physics action last saw. A pulse is high for 0.3 s, so a
 * frame longer than that (below ~3.3 fps: two pages on software GL, a slow phone) can step over the
 * whole pulse and the rising VALUE never shows — the trigger stamp still changed, and that is the
 * event. @type {Map<string, number|null>} */
const physicsActionStamp = new Map();

// --- 21-E6 follow-up: THE STALE-STAMP GUARD, shared by every trigger-edge family ----
//
// The trigger log is keyed by NODE ID and outlives the node, so a node that appears while
// an old stamp is still in the log ADOPTS it and acts once on creation. Wire an On Click
// that was pulsed a minute ago into a fresh Set Game State and the game starts the moment
// the edge connects; the same wiring into a fresh Impulse throws the box.
//
// The three families expressed their edge three different ways — the game nodes compare
// STAMPS, the physics nodes a rising VALUE, the character nodes stamps per HANDLE — so
// each carried the flaw with a different exposure (a stamp from any time in the past for
// the game family, only a live ~0.3s pulse for the physics one). ONE MAP AND ONE RULE for
// all three, because they ask the identical question and three copies is how a rule
// drifts apart. Node ids are `crypto.randomUUID()`, so one map cannot collide across
// families, and one prune against the whole node list beats three per-family prunes.
/** action node id -> the synced second we FIRST saw it @type {Map<string, number>} */
const actionSeenAt = new Map();

// --- DEVX #18: THE HISTORY EPOCH — "a stamp that arrived as HISTORY is not a pulse" ----
//
// The trigger log now has a handshake reply (`triggerSync.js`), so a late joiner receives
// every pulse that happened before it arrived. That is the whole point for the READ side —
// a latch reads SET, a Once reads spent, a Counter reads its value — and it must be
// completely inert on the ACT side: replaying that history would travel to another level,
// restart the round, spawn a crate and flip somebody's HUD screen the moment they connect.
//
// WHY THIS IS NOT ALREADY COVERED BY `actionSeenAt`. It very nearly is: a joiner's action
// node takes its cutoff on its first tick, which is after every historical stamp, so the
// guarded families refuse them for free. The hole is a peer that LOADED the scene and sat
// in the editor before dialling — its nodes were first seen at load time, so a pulse the
// host made in between is NEWER than the cutoff and would act. One number closes it, for
// every family at once: the moment history arrived. Anything older than that was somebody
// else's pulse, witnessed before we were in the room.
//
// It is ZERO unless a restore actually happens, so a host — and every solo session — is
// byte-identical to before this existed. An UNSYNCED runtime gets no protection here for
// the reason `roundCutoffFor` states: it runs on performance.now(), which has no relation
// to a peer's stamps, so no comparison between the two means anything (already true of
// every `nodetrigger` such a peer receives).
let triggerHistoryAt = 0;

/**
 * Called by `triggerSync` once a restored log has been merged in. Forward-only: two
 * replies (we dialled two peers) must not walk the epoch backwards.
 */
export function markTriggerHistory() {
	triggerHistoryAt = Math.max(triggerHistoryAt, cutoffOf(syncedNow()));
}

/**
 * Is this stamp part of the history that arrived on the wire, rather than a pulse this
 * peer witnessed? Used by the stamp-EDGE consumers; the pulse-VALUE consumers need
 * nothing, because a historical stamp produces a pulse of 0 and they never see an edge.
 * @param {number|null|undefined} stamp @returns {boolean}
 */
function historicTrigger(stamp) {
	return typeof stamp === 'number' && triggerHistoryAt > 0 && cutoffOf(stamp) < triggerHistoryAt;
}

/** test/debug view of the epoch, on the trigger clock (0 = none). */
export function triggerHistoryEpoch() {
	return triggerHistoryAt && stampOfCutoff(triggerHistoryAt);
}

/**
 * THE TRIGGER CLOCK STARTS AT 0 AGAIN AT MIDNIGHT UTC, so a cutoff that is kept (the epoch, a node's first sight) is a
 * session TIME in ms, never a stamp: compared as stamps, every pulse after midnight read as older than the node.
 * @param {number} stamp @returns {number}
 */
function cutoffOf(stamp) {
	return synced ? sessionMsOfStamp(stamp) : stamp * 1000;
}
/** @param {number} ms @returns {number} */
function stampOfCutoff(ms) {
	return synced ? toSyncedStamp(ms) : ms / 1000;
}

/** how far ahead of this peer's clock a real stamp may be (another peer's clock, a clock not corrected yet) */
const STAMP_AHEAD_S = 120;
/**
 * Did stamp `a` happen after stamp `b`? Both are in the past, so one that lies ahead of now is from before midnight.
 * @param {number} a @param {number} b @returns {boolean}
 */
function stampAfter(a, b) {
	if (!synced) return a > b;
	const ahead = logicNow() + STAMP_AHEAD_S;
	const aYesterday = a > ahead,
		bYesterday = b > ahead;
	return aYesterday === bYesterday ? a > b : bYesterday;
}

// 25-E: THE CUTOFFS FOLLOW THE CLOCK. The epoch above and every `actionSeenAt` entry are
// SESSION times recorded as local cutoffs, and a joiner records most of them during its
// handshake — before its clock has been corrected onto the host's. A -90 s correction
// would then leave every one of them 90 s in the future, so every live pulse would be
// refused as older than the node acting on it. Shift them by the jump instead. A callback
// registration, not a subscribe, so nothing here runs at module eval.
onSessionClockJump((deltaMs) => {
	if (triggerHistoryAt) triggerHistoryAt += deltaMs;
	for (const [id, seen] of actionSeenAt) actionSeenAt.set(id, seen + deltaMs);
});

/**
 * Register an action node's first-seen moment. Called for EVERY action node on EVERY
 * tick, whether or not a stamp exists — the cutoff has to be set by mere PRESENCE. The
 * first version keyed it on "have we recorded a stamp yet" instead, which swallowed the
 * genuine first pulse of a node whose source had never fired: the common case, and it
 * broke Possess Object outright.
 * @param {any} node @param {number} time
 */
function seeActionNode(node, time) {
	if (!actionSeenAt.has(node.id)) actionSeenAt.set(node.id, cutoffOf(time));
}

/**
 * Should this trigger stamp be REFUSED as older than the node that would act on it?
 * A null stamp is never stale — there is nothing to refuse, and a boolean wired into a
 * `trigger` handle produces a live pulse with no log entry at all.
 * @param {any} node @param {number|null|undefined} stamp @returns {boolean}
 */
function staleTrigger(node, stamp) {
	if (stamp === null || stamp === undefined) return false;
	// DEVX #18: folded in HERE rather than added at each call site, so every family that
	// already asks this question inherits it — the same argument that gave the three
	// families one map instead of three.
	if (historicTrigger(stamp)) return true;
	const seenAt = actionSeenAt.get(node.id);
	return seenAt !== undefined && cutoffOf(stamp) < seenAt;
}

/**
 * 21-G4: DOES THIS EVENT NODE'S PULSE GO ON THE WIRE?
 *
 * A `perPlayer` event node's pulse stays in THIS peer's trigger log, and that ONE bit is
 * the whole per-player mechanism. Everything downstream is then per-peer for free: the
 * Latch holds only MY collect, `whilePlaying` hides the object only for ME, `perRound`
 * still reads MY local stamps against the SHARED round, and a `scope: 'player'`
 * Set Variable banks into MY own row. No per-peer attribution on a shared trigger log,
 * no second event channel, no new message type — the absence of one message.
 *
 * ONE helper for every `fire*` site rather than a flag threaded through each, because
 * three copies of a rule is how a rule drifts (the `actionSeenAt` argument, one section up).
 *
 * THE CAVEAT, and it is real: the sensor/impact/rest events are detected ONLY by the
 * physics INITIATOR, so a `perPlayer` node of those types pulses only on that peer. That
 * is honest — the initiator is the only peer that witnessed the event — but it means
 * `perPlayer` is meaningful on the events every peer raises for itself (a click, a HUD
 * press, a key) and close to meaningless on the ones one peer raises for everybody. The
 * recipe only ever stamps On Click.
 * @param {any} node @returns {boolean}
 */
function replicatesPulse(node) {
	return !node?.data?.perPlayer;
}

/**
 * R3a: THE TRIGGER-LOG READ HANDED TO MODULE NODES — the node's OWN log entry (not what
 * is wired into it: that is `triggerStampFor`), already folded through the round rules,
 * so a module never reimplements latch/perRound semantics (decision 18). `stamp` is the
 * round-aware pulse identity (null = never fired, or retired by `perRound` against the
 * replicated round — `freshStamp` reads `node.data.perRound`, which the module's node
 * carries like the recipe chain's Latch does). `age` is seconds since it, corrected for
 * the trigger clock's midnight wrap — what a respawn countdown compares against.
 * @param {any} node @param {any} ctx @returns {{stamp: number, age: number} | null}
 */
function moduleTriggerInfo(node, ctx) {
	const raw = ctx?.triggers?.[node.id]?.lastT;
	const stamp = typeof raw === 'number' ? freshStamp(node, raw) : null;
	if (stamp === null) return null;
	let age = logicNow() - stamp;
	if (age < 0) age += 86400; // the trigger clock wraps at midnight (the 43200 rule)
	return { stamp, age };
}

/**
 * R3a: the same read for the SDK (`api.flow.triggerStamp`) — the manager toolbox and a
 * module's own count node poll it. Null when the node does not exist, never fired, or
 * its stamp is retired by a round bump.
 * @param {string} id @returns {{stamp: number, age: number} | null}
 */
export function nodeTriggerStamp(id) {
	const node = nodeById(nodes, id);
	if (!node) return null;
	return moduleTriggerInfo(node, { triggers: get(flowTriggers) });
}

// --- 21-F2: THE TWO RECIPE RULES, and they are deliberately separate ----------------
//
// A collectible is an ordinary graph, so both rules are OPT-IN PER NODE through a param
// the recipe stamps and the card shows (`whilePlaying` on Visibility, `perRound` on
// Latch and Once). Nothing here can surprise a hand-built chain in a graph that has
// never heard of a game, which is the whole reason they are params and not behaviour.

/**
 * MAY A RECIPE-DRIVEN EFFECT ACT RIGHT NOW? Two halves, both load-bearing.
 *
 * LOCAL (`isLocked === true`) is the reported bug: a collected object stayed invisible
 * after Esc and could not be un-hidden from the object list, because the Visibility
 * effect re-applies every frame and wins forever. Leaving play has to hand the object
 * straight back to its owner, whatever the rest of the room is still doing — a peer's
 * own Esc changes nothing SHARED. `isLocked` is THREE-state (null = editor, true =
 * playing, false = just exited, settled back to null by Controls), hence `=== true`.
 *
 * SHARED (`roundUnderway`) is the other half: outside a round nobody is playing, so the
 * scene shows what it was AUTHORED as and manual visibility wins there too. This is
 * 21-D5's rule one domain over — the HUD is not painted in the viewport while you are
 * authoring it.
 *
 * The consequence worth stating out loud: a peer sitting in the EDITOR while others play
 * keeps seeing the gems. That is the same decision, not a side effect — objects vanishing
 * out of a scene you are editing, with no way to get them back, is the reported bug wearing
 * a different hat.
 */
export function gamePlayActive() {
	return get(isLocked) === true && roundUnderway();
}

/** where a script's `elapsed` counts from outside a round (scriptElapsed.js) */
const elapsedAnchor = {};

/** The game singleton keeps EPOCH MS; the trigger log keeps seconds-of-the-day
 * (`syncedNow`). @param {number} ms */
function toSyncedStamp(ms) {
	return (ms % 86400000) / 1000;
}

/**
 * The round cutoff that applies to THIS node's stamp, or null when nothing here can be
 * stale (not round-scoped, no stamp, or an unsynced runtime). The cutoff itself is
 * `roundCutoff()` in gameState — replicated, so every peer including a late joiner
 * computes the same answer with nothing sent.
 * @param {any} node @param {number|null|undefined} stamp @returns {number|null}
 */
function roundCutoffFor(node, stamp) {
	if (typeof stamp !== 'number' || !node?.data?.perRound) return null;
	// an UNSYNCED runtime runs on performance.now(), which has no relation to the
	// singleton's epoch stamps — there is nothing to compare, so nothing is stale
	if (!synced) return null;
	return roundCutoff();
}

/** Did a FINITE cutoff — a real round start — retire this stamp?
 * @param {any} node @param {number|null|undefined} stamp @param {number|null} cutoff */
function retiredByRound(node, stamp, cutoff) {
	if (cutoff === null || cutoff === Infinity || typeof stamp !== 'number') return false;
	const start = toSyncedStamp(cutoff);
	// the trigger clock WRAPS at midnight, so a stamp that looks more than twelve hours
	// old is really the far side of the wrap (the modular-comparison guard)
	return stamp < start && start - stamp < 43200;
}

/**
 * THE PULL RULE: should a round-scoped READ treat this stamp as never having happened?
 * `Infinity` (menu / over — we are not in a round at all) counts as stale here, which is
 * the "latches read un-collected on return to menu" half of the reset rule.
 * @param {any} node @param {number|null|undefined} stamp @returns {boolean}
 */
function roundStale(node, stamp) {
	if (playRetired(node, stamp)) return true;
	const cutoff = roundCutoffFor(node, stamp);
	if (cutoff === null) return false;
	if (cutoff === Infinity) return true;
	return retiredByRound(node, stamp, cutoff);
}

/**
 * THE PUSH RULE, for the state-mutating branches of `applyNodeTrigger` ONLY: has a NEW
 * ROUND retired this stamp? A FINITE cutoff means re-arm/reset is right — a round bump
 * un-collects everything. `Infinity` deliberately does NOT count: while the shell sits
 * in menu/over a spent Once stays SPENT and toggle parity stays PUT, because "not in a
 * round" is a statement about how stamps READ, not a licence to mutate. Reading Infinity
 * as stale here meant every menu click RE-ARMED a spent `perRound` Once — a fresh
 * `lastT`, a fresh stamp edge, and the downstream Set Variable banked on every click,
 * unboundedly (the "shell used, back at menu, player clicks a gem N times → variable
 * += N" bug, and the collectibles-v2 flake).
 * @param {any} node @param {number|null|undefined} stamp @returns {boolean}
 */
function roundRetired(node, stamp) {
	if (playRetired(node, stamp)) return true;
	const cutoff = roundCutoffFor(node, stamp);
	return retiredByRound(node, stamp, cutoff);
}

// gaps-play-3: RESET EACH PLAY. A Latch / Once / Light Switch with `perPlay` (the default for new ones) and no
// `perRound` reads a stamp from before the session's current Play began, or from before the last Restart
// (gameState's `restartAt`), as never having happened,
// so a lamp switched on in the last Play starts the next one off. The cutoff is the moment THIS
// peer saw the session's Play begin (anyone here went from editor to playing): peers connected at
// the time see the same edge within their latency, and a late joiner arrives with an empty trigger
// log anyway. Null until the first such edge (a page that opens in Play resets nothing).
/** the trigger-clock stamp of the session's current Play start @type {number | null} */
let playRunCutoff = null;

/** Has the session's current Play retired this stamp for a `perPlay` node?
 * @param {any} node @param {number|null|undefined} stamp @returns {boolean} */
function playRetired(node, stamp) {
	const game = get(gameState);
	// a plain new Play leaves a node set to BOTH "each round" and "each Play" alone, rounds or not: what it
	// collected goes back together with the score, and a new Play does not touch the score
	if (retiredByPlay(node, stamp, playRunCutoff)) return true;
	// Restart / a full reset puts everything back. In a game that never had a round there is no "each round"
	// to do it for a node set to both, so the restart moment does
	const noRounds = roundCutoff() === null;
	return !!game.restartAt && synced && retiredByPlay(node, stamp, toSyncedStamp(game.restartAt), noRounds);
}

/** the pure half (exported for the units) @param {any} node @param {any} stamp @param {number|null} cutoff
 * @param {boolean} [noRounds] the cutoff is a Restart in a game without rounds: it puts a node set to both back too */
export function retiredByPlay(node, stamp, cutoff, noRounds = false) {
	if (cutoff === null || typeof stamp !== 'number' || !node?.data?.perPlay || (node.data.perRound && !noRounds)) return false;
	// the trigger clock wraps at midnight: a stamp more than twelve hours "older" is the far side
	return stamp < cutoff && cutoff - stamp < 43200;
}

/** `stamp` unless a round bump has retired it. @param {any} node @param {number|null} stamp */
function freshStamp(node, stamp) {
	return roundStale(node, stamp) ? null : stamp;
}

/** Forget nodes that no longer exist, so a node id that comes back takes a NEW cutoff —
 * which is what makes the refusal hold for an undo that restores a deleted node. Skipped
 * on an EMPTY node list: that is the graph mirror mid-swap rather than a deletion, and
 * wiping every cutoff there would refuse the next live pulse for no reason. */
function pruneActionSeenAt() {
	if (!actionSeenAt.size || !nodes.length) return;
	for (const id of [...actionSeenAt.keys()]) if (!nodeById(nodes, id)) actionSeenAt.delete(id);
}

/** @type {any} */ let shaderRef = null;
// 23-B3: the audio devices and the musical clock, PRIMED — both reach history
/** @type {any} */ let audioDevicesRef = null;
/** sound-nodes-a: the music clock, PRIMED (its static edge into history is the TDZ hazard) @type {any} */ let musicClockRef = null;
/** L-C: reached by PRIMED dynamic import, never statically — scenePost imports
 * history, and history imports THIS module, so a static edge closes the cycle that
 * TDZ-crashes the SSR prerender. @type {any} */
let postRef = null;
/** primed too, only to READ which camera is active — lookThroughCamera keeps its own
 * per-call import and its success-only latch, which must not be disturbed. @type {any} */
let previewRef = null;
/** 21-F4: levels.js, PRIMED — it imports sessions.js, which sits beside the
 * history-family serializers, so a static edge from here would close the TDZ cycle.
 * @type {any} */
let levelsRef = null;
/** 21-F4: gamePresence, primed for symmetry with the rule above (it is store-only
 * today, but it reaches peerHandler's collaborators through appStore and the primed
 * shape is what every optional runtime dependency here uses). @type {any} */
let presenceRef = null;
/** the Set Look explain-once flag: a node that cannot take effect says so ONCE, not
 * on every keypress (the physics-not-running toast precedent above) */
let lookSilentToasted = false;
/** @type {any} */ let animImportsRef = null;
/** 21-E6: possess.js, primed. It imports history (recordTransform) AND this module
 * (suspendAnimation), so a static edge closes the cycle twice over. @type {any} */
let possessRef = null;

// Runs the node graph: applies colorpicker->objectselector colors on graph changes
// and drives animation/effect nodes with a requestAnimationFrame loop.
// Lives outside the Flow drawer so animations keep running when it is closed.

let started = false;

// 31-perf P1: ID INDEXES over the tick's node/edge arrays. Every consumer node resolved its
// named inputs by scanning EVERY edge and, per wired edge, EVERY node (`resolveInputs`,
// evalNode's `input()`), so a tick cost O(consumers x edges x nodes) — the second-biggest
// CPU line in Football after the render itself. The arrays are rebuilt only when a graph
// changes (the flowGraphs subscriber below), so an index keyed on the ARRAY is built once
// per graph edit; the length check is a guard against an array somebody pushed onto.
/** @type {WeakMap<any[], {n: number, map: Map<string, any>}>} */
const nodeIndex = new WeakMap();
/** @type {WeakMap<any[], {n: number, map: Map<string, any[]>}>} */
const edgeIndex = new WeakMap();
/** @param {any[]} list @param {string} id */
function nodeById(list, id) {
	let entry = nodeIndex.get(list);
	if (!entry || entry.n !== list.length) {
		const map = new Map();
		for (const n of list) if (n && !map.has(n.id)) map.set(n.id, n);
		entry = { n: list.length, map };
		nodeIndex.set(list, entry);
	}
	const hit = entry.map.get(id);
	// an id changed in place (never done, but cheap to refuse): fall back to the scan
	return hit && hit.id === id ? hit : list.find((n) => n.id === id);
}
/** The edges INTO `id`, in array order. @param {any[]} list @param {string} id @returns {any[]} */
function edgesInto(list, id) {
	let entry = edgeIndex.get(list);
	if (!entry || entry.n !== list.length) {
		/** @type {Map<string, any[]>} */
		const map = new Map();
		for (const e of list) {
			if (!e) continue;
			const bucket = map.get(e.target);
			if (bucket) bucket.push(e);
			else map.set(e.target, [e]);
		}
		entry = { n: list.length, map };
		edgeIndex.set(list, entry);
	}
	return entry.map.get(id) ?? NO_EDGES;
}
/** @type {any[]} */
const NO_EDGES = [];
/** the per-frame passes' node and wire lists (flowTickIndex.js says what may be in one) */
const tickIndex = createFlowTickIndex(nodeById, SCENE_GRAPH);
/** the lists of the graph as it is now: a rebuilt graph is a new array, so it starts them afresh */
const idx = () => tickIndex.at(nodes, edges);

/** @type {any[]} */ let nodes = [];
/** @type {any[]} */ let edges = [];
/** @type {any} */ let sceneObjects = null;
/** 55 (1.48.1, Q1): OBJECT graphs whose owner is not in the scene — DORMANT. A deleted object's flow stays in
 * flowGraphs on purpose (undoing the delete finds it intact; the savers prune it), but its nodes kept evaluating on
 * every peer. flowStore.orphanGraphIds (the savers' own rule); recomputed when the graphs change and
 * when the scene does (an undo brings the object back and its flow runs again). @type {Set<string>} */
let dormant = new Set();

/** what the runtime evaluates: every graph but the dormant ones, minus muted/editor-only nodes */
function rebuildRuntimeGraph() {
	dormant = orphanGraphIds();
	if (!dormant.size) {
		({ nodes, edges } = runtimeGraph(allNodes(), allEdges()));
	} else {
		const live = allNodes().filter((n) => !dormant.has(n.__graph));
		const ids = new Set(live.map((n) => n.id));
		({ nodes, edges } = runtimeGraph(live, allEdges().filter((e) => ids.has(e.source) && ids.has(e.target))));
	}
	addCopyInstances();
	for (const id of contactHits.keys()) if (!nodeById(nodes, id)) contactHits.delete(id);
	// 102b-flows: a graph with a tag / group / name selector fetches the resolver chunk now, not on first use
	if (!selectorCoreNow() && nodes.some((n) => n.type === 'objectselector' && isManySelector(n.data))) void loadSelectorCore();
	if (nodes.some((n) => n.type === 'setvariant')) withVariants(() => {}); // primes its lazy chunk
}

/** 92-correct row 2: the copies that run an instance of their template's flow, and the key of that set */
let copyInstanceKey = '';
/** @returns {{uuid: string, from: string}[]} */
function spawnedCopies() {
	/** @type {{uuid: string, from: string}[]} */
	const out = [];
	for (const object of transientObjects(sceneObjects ?? undefined)) {
		const from = object.userData?.spawnedFrom;
		if (typeof from === 'string' && from) out.push({ uuid: object.uuid, from });
	}
	for (const c of extraCopyList()) out.push(c); // kit entities (copyGraphs.registerCopy)
	return out;
}
/** the object graphs a copy could instance (every live, non-scene graph) */
function instanceableGraphs() {
	return new Set(nodes.filter((n) => n.__graph && n.__graph !== SCENE_GRAPH && !n.__instanceOf).map((n) => n.__graph));
}
/** 92-correct row 2: copyGraphs.js once a scene holds a copy whose template has a flow @type {any} */
let copyGraphsRef = null;
let copyGraphsLoading = false;
/** 92-correct row 2: append each spawned copy's instance of its template's object graph (copyGraphs.js) */
function addCopyInstances() {
	const copies = spawnedCopies();
	copyInstanceKey = instanceKey(copies, instanceableGraphs());
	if (!copyInstanceKey) return;
	if (!copyGraphsRef) {
		// lazy: a scene with no spawned copies never pays for the instancing; the first copy's frame
		// waits one import, then the runtime rebuilds with it
		if (!copyGraphsLoading) {
			copyGraphsLoading = true;
			import('./copyGraphs.js')
				.then((m) => {
					copyGraphsRef = m;
					rebuildRuntimeGraph();
				})
				.catch((error) => console.warn('copy instances failed to load', error))
				.finally(() => (copyGraphsLoading = false));
		}
		return;
	}
	const extra = copyGraphsRef.instanceGraphs(copies, nodes, edges);
	if (!extra.nodes.length) return;
	nodes = [...nodes, ...extra.nodes];
	edges = [...edges, ...extra.edges];
}

/** the debug hook / e2e: what the runtime evaluates right now, and which object graphs sleep */
export function runtimeGraphDebug() {
	return { nodeIds: nodes.map((n) => n.id), dormant: [...dormant] };
}

/** @param {Set<string>} a @param {Set<string>} b */
const sameSet = (a, b) => a.size === b.size && [...a].every((x) => b.has(x));
/** @type {string[]} */ let muted = [];
let synced = true;
let lastValuesAt = 0;

// objectUuid -> captured base transform, restored when its animations are removed
const baseState = new Map();
// animated objects whose animation is paused while the user drags them
const suspended = new Set();
/** fix-batch-2: the Path patrol node placing waypoints (paused while it does) @type {string | null} */
let capturingPathNode = null;
pathCaptureNode.subscribe((id) => (capturingPathNode = id));
/** 78 F6: the viewer's "Animate in editor" switch (off = motion nodes rest outside Play) */
let editorMotionOn = true;
animateInEditor.subscribe((on) => (editorMotionOn = on));

/**
 * 24-A A4: the effects a SUSPENDED object still gets.
 *
 * Suspension means "somebody else owns this object's POSE right now" — a gizmo drag, a
 * possess ride, an animation scrub, or (physics.trackBody) a dynamic body for the whole
 * run: "dynamic wins over an animation". Skipping the object's WHOLE effect list was too
 * broad, because these four write no pose at all: a colour, a shader uniform, a device
 * param, a note. Measured in the Stars Room, where every star is a dynamic body with a
 * Set Color node: the star painted once in the frames before the sim's bodies existed and
 * then STUCK there for the rest of the round — the latch flipped, the wired colour
 * resolved (proven: resolveInputs returned the lit colour under both clocks), and nothing
 * repainted; changing the node's dialled colour live did nothing either, which is what
 * says the node was not applying rather than resolving wrong. The stuck paint survives
 * because `restoreBase` carries pose + visibility and never material state.
 *
 * Deliberately NOT here: `visibility` (base-managed — restoreBase re-asserts it, and the
 * restore is exactly what a suspended object must not get), module effects, scripts and
 * custom nodes (all of them may write a pose).
 */
// 36-fb F25: a rotor on a DYNAMIC body during a run drives it with torque (no pose write)
// 85 N4: the light nodes write intensity / colour only
/** 65-servo: effects that only steer the constraint runtime (no pose, no flow base) */
const CONSTRAINT_EFFECTS = new Set(coreTypesFlagged('constraintEffect')); // NODE-20: the sets are the definitions' flags
const POSE_FREE_EFFECTS = new Set(coreTypesFlagged('poseFree'));

/** @param {any} object */
function captureBase(object) {
	return {
		pos: object.position.toArray(),
		rot: [object.rotation.x, object.rotation.y, object.rotation.z],
		scale: object.scale.toArray(),
		visible: object.visible
	};
}

// 17-D: the per-object transform ORIGIN, read straight off userData. Importing
// objectOrigin here would close flowRuntime -> objectOrigin -> history ->
// flowRuntime and TDZ-crash the SSR prerender (the documented cycle family around
// history.js), and the data is a plain 3-array anyway.
const AXIS_VECTORS = {
	x: new THREE.Vector3(1, 0, 0),
	y: new THREE.Vector3(0, 1, 0),
	z: new THREE.Vector3(0, 0, 1)
};
const pivotVec = new THREE.Vector3();
const offsetVec = new THREE.Vector3();
const scaleVec = new THREE.Vector3();
const eulerTmp = new THREE.Euler();
const spinQuat = new THREE.Quaternion();

/** @param {any} object @returns {number[]|null} */
function originOffsetOf(object) {
	const origin = object?.userData?.origin;
	if (!Array.isArray(origin) || origin.length !== 3) return null;
	return origin.some((n) => n !== 0) ? origin : null;
}

/** The origin in the PARENT frame, derived from the BASE pose so the result stays
 * a pure function of base + time. Exported for headless coverage (the
 * computeMoveOffset pattern). @param {any} object @param {any} base */
export function originPivotOf(object, base) {
	const local = originOffsetOf(object) ?? [0, 0, 0];
	offsetVec
		.fromArray(local)
		.multiply(scaleVec.fromArray(base.scale))
		.applyEuler(eulerTmp.set(base.rot[0], base.rot[1], base.rot[2]));
	return pivotVec.fromArray(base.pos).add(offsetVec);
}

/**
 * mcp-fix: the angle a Spin adds to the base pose, wrapped to one turn. Time is the shared clock, so an unwrapped angle
 * grows with the age of the session (24313 rad read back from a list_scene) and loses float precision. A pure function
 * of (time, speed), so every peer still agrees, and a whole turn is the same pose. Exported for headless coverage.
 * @param {number} time @param {number} speed
 */
export function spinAngle(time, speed) {
	return (time * speed) % (Math.PI * 2);
}

/** Where the body lands when it turns `angle` about `pivot` from its base pose —
 * the spin-about-origin math, exported so a test asserts THIS and not THREE.
 * @param {number[]} basePos @param {any} pivot @param {'x'|'y'|'z'} axis @param {number} angle
 * @returns {number[]} */
export function spinPositionAbout(basePos, pivot, axis, angle) {
	spinQuat.setFromAxisAngle(AXIS_VECTORS[axis] ?? AXIS_VECTORS.y, angle);
	return new THREE.Vector3()
		.fromArray(basePos)
		.sub(pivot)
		.applyQuaternion(spinQuat)
		.add(pivot)
		.toArray();
}

// 17-E A5: rising-edge memory for Play Animation, keyed by node id — the trigger
// pulse stays high for ~0.3s and must act ONCE, not every frame it is high.
/** @type {Map<string, boolean>} */
const playAnimEdge = new Map();

/**
 * Start/stop an authored clip (or an imported one) from a flow event.
 *
 * The node applies the action LOCALLY and does NOT broadcast: the trigger stamp
 * that woke it already replicated (`nodetrigger`), so every peer runs this same
 * branch from the same shared timestamp and derives the same playback. Sending
 * here as well would fire the transport twice and let the two copies disagree
 * about who started it.
 * @param {{node: any, uuid: string, key?: string}[]} pairs @param {any} ctx
 */
function updatePlayAnim(pairs, ctx) {
	const seen = new Set();
	for (const { node, uuid, key } of pairs) {
		// 102b-flows: a set member's pair carries its own key (node|uuid); a plain pair keys by node
		const ek = key ?? node.id;
		seen.add(ek);
		const data = node.data ?? {};
		const high = !!data.trigger;
		const was = playAnimEdge.get(ek) ?? false;
		playAnimEdge.set(ek, high);
		if (!high || was) continue; // act on the rising edge only
		const clip = typeof data.clip === 'string' ? data.clip.trim() : '';
		const action = data.action ?? 'toggle';
		const speed = Number(data.speed) || 1;
		// Stamp playback with the TRIGGER's shared timestamp, not this peer's
		// arrival time: the nodetrigger message reaches each peer at a different
		// moment, so reading the clock here would leave every door a message
		// latency out of phase.
		const at = triggerStampFor(node.id, ctx) ?? logicNow();

		// 64-2d: a sprite's FLIPBOOK clip — local on every peer from the same stamp, like the rest
		// (an empty clip field on a sprite means its autoplay / first clip). The sprite chunk is
		// loaded whenever the scene holds a sprite (sprite2dTick), so a null ref means no sprite.
		const spriteRef = sprite2dRuntime();
		const spriteObject = spriteRef ? sceneObjects?.getObjectByProperty('uuid', uuid) : null;
		const spriteClip = spriteObject ? clip || spriteRef.defaultSpriteClip(spriteObject) : '';
		if (spriteClip && spriteRef.hasSpriteClip(spriteObject, spriteClip)) {
			spriteRef.playSpriteClip(spriteObject, spriteClip, { action, at, speed });
			continue;
		}
		// an imported clip NAME funnels to the mixer path, which is already
		// replicated — one node drives both animation systems
		const imported = animImportsRef?.clipInfo?.(uuid) ?? [];
		if (clip && imported.some((/** @type {any} */ c) => c.name === clip)) {
			const state = animImportsRef.animationState?.(uuid);
			const playing = !!state?.playing && state?.clip === clip;
			const next = action === 'stop' ? false : action === 'toggle' ? !playing : true;
			// 57 M3: stamped with the trigger, and a CROSSFADE from whatever plays when asked for
			const fade = Math.min(Math.max(Number(data.crossfade) || 0, 0), 5);
			animImportsRef.setAnimationState(uuid, { clip, playing: next, speed, at, ...(fade > 0 ? { fade } : {}) });
			continue;
		}
		if (!animRef) continue;
		const clipId = clip ? animRef.clipIdByName?.(uuid, clip) : undefined;
		/** @type {any} */
		const t = animRef.transportOf?.(uuid) ?? { playing: false, reverse: false, duration: 0, position: 0 };
		const opts = { speed, at, replicate: false };
		if (action === 'stop') {
			animRef.stop(uuid, { replicate: false });
		} else if (action === 'restart') {
			animRef.play(uuid, clipId, { ...opts, from: 0, reverse: false });
		} else if (action === 'toggle') {
			// A door PLAYS BACKWARDS to shut instead of needing a second clip. Mid
			// swing, toggling reverses from where it stands; fully open, it closes;
			// otherwise it opens.
			const atEnd = t.duration > 0 && t.position >= t.duration - 1e-3;
			const reverse = t.playing ? !t.reverse : atEnd;
			const from = reverse ? Math.max(t.duration - t.position, 0) : atEnd ? 0 : t.position;
			animRef.play(uuid, clipId, { ...opts, from, reverse });
		} else {
			const atEnd = t.duration > 0 && t.position >= t.duration - 1e-3;
			animRef.play(uuid, clipId, { ...opts, from: atEnd ? 0 : t.position, reverse: false });
		}
	}
	// forget nodes that no longer exist, so a rebuilt node starts fresh
	for (const id of [...playAnimEdge.keys()]) if (!seen.has(id)) playAnimEdge.delete(id);
}

// 57 M4: rising-edge memory for Set Expression (the playAnimEdge shape)
/** @type {Map<string, boolean>} */
const setExpressionEdge = new Map();

/**
 * Set a VRM expression from a flow event. LOCAL on every peer (the trigger stamp replicated),
 * never broadcast — `setVrmExpression(…, false)` — the updatePlayAnim reasoning.
 * @param {{node: any, uuid: string, key?: string}[]} pairs
 */
function updateSetExpression(pairs) {
	const seen = new Set();
	for (const { node, uuid, key } of pairs) {
		const ek = key ?? node.id; // 102b-flows: one slot per set member
		seen.add(ek);
		const data = node.data ?? {};
		const high = !!data.trigger;
		const was = setExpressionEdge.get(ek) ?? false;
		setExpressionEdge.set(ek, high);
		if (!high || was) continue;
		const name = typeof data.expression === 'string' ? data.expression.trim() : '';
		const weight = Number(data.weight);
		if (name) animImportsRef?.setVrmExpression?.(uuid, name, Number.isFinite(weight) ? weight : 1, false);
	}
	for (const id of [...setExpressionEdge.keys()]) if (!seen.has(id)) setExpressionEdge.delete(id);
}

/** 57 M3: per Blend by Speed node + model, the eased weights and when they were last eased
 * @type {Map<string, {w: Record<string, number>, t: number}>} */
const blendState = new Map();
/** 57 M3: per model, its own horizontal speed from its pose — fed every frame on EVERY peer (the
 * peer moving it and the ones receiving ~10 Hz moves alike; the avatars' tracker differentiates per
 * SAMPLE and low-passes, so a move stream does not read as a stutter) @type {Map<string, any>} */
const blendTrackers = new Map();
const _bsPos = new THREE.Vector3();

/** @param {any} sceneObjects @param {string} uuid @param {number} t */
function ownSpeed(sceneObjects, uuid, t) {
	const obj = sceneObjects?.getObjectByProperty?.('uuid', uuid);
	if (!obj) return 0;
	obj.getWorldPosition(_bsPos);
	let tr = blendTrackers.get(uuid);
	if (!tr) blendTrackers.set(uuid, (tr = newTracker()));
	trackPose(tr, [_bsPos.x, _bsPos.y, _bsPos.z], t);
	return Math.hypot(tr.vel[0], tr.vel[2]);
}

/**
 * 57 M3: BLEND BY SPEED. Every frame, on EVERY peer and with no message of its own: the speed (the
 * wired input, else the model's own speed — the Velocity node's reading, which every peer derives
 * from the replicated transform) picks idle / walk / run weights, eased over `crossfade` seconds,
 * and feeds them to the model's mixer as a local pose driver (animatedImports.setPoseDriver).
 * @param {{node: any, uuid: string, wired: boolean}[]} pairs @param {any} ctx @param {number} time @param {any} sceneObjects
 */
function updateBlendSpeed(pairs, ctx, time, sceneObjects) {
	const seen = new Set();
	for (const { node, uuid, wired } of pairs) {
		if (!animImportsRef?.setPoseDriver) return;
		const key = node.id + '|' + uuid;
		seen.add(key);
		const d = node.data ?? {};
		const names = (animImportsRef.clipInfo?.(uuid) ?? []).map((/** @type {any} */ c) => c.name);
		if (!names.length) continue;
		const clips = {
			idle: clipForSlot(names, 'idle', d.idle),
			walk: clipForSlot(names, 'walk', d.walk),
			run: clipForSlot(names, 'run', d.run)
		};
		const speed = wired ? Number(d.speed) || 0 : ownSpeed(sceneObjects, uuid, performance.now() / 1000);
		const { weights, rates } = blendSpeedWeights(speed, {
			walkSpeed: Number(d.walkSpeed) || 1.4,
			runSpeed: Number(d.runSpeed) || 3.5,
			idle: !!clips.idle,
			walk: !!clips.walk,
			run: !!clips.run
		});
		const prev = blendState.get(key);
		const eased = smoothWeights(prev?.w ?? weights, weights, prev ? time - prev.t : 0, Number(d.crossfade ?? 0.25));
		blendState.set(key, { w: eased, t: time });
		/** @type {Record<string, number>} */
		const byClip = {};
		/** @type {Record<string, number>} */
		const rateByClip = {};
		for (const slot of /** @type {const} */ (['idle', 'walk', 'run'])) {
			const clip = clips[slot];
			if (!clip) continue;
			byClip[clip] = (byClip[clip] ?? 0) + (eased[slot] ?? 0);
			rateByClip[clip] = rates[slot];
		}
		animImportsRef.setPoseDriver(uuid, byClip, rateByClip);
	}
	for (const key of [...blendState.keys()]) if (!seen.has(key)) blendState.delete(key);
	const live = new Set(pairs.map((p) => p.uuid));
	for (const uuid of [...blendTrackers.keys()]) if (!live.has(uuid)) blendTrackers.delete(uuid);
}

/** 57 M11: the Animation states runtime, primed the first time a graph names one of its nodes
 * @type {any} */
let animGraphRef = null;
let animGraphPriming = false;
function primeAnimGraph() {
	if (animGraphPriming) return;
	animGraphPriming = true;
	import('./tpanim/animGraphRuntime.js').then((m) => {
		animGraphRef = m;
		m.onAnimStateEnter(fireAnimState);
	});
}

/** 57 M11: Set Animation Parameter's rising-edge memory @type {Map<string, boolean>} */
const animParamEdge = new Map();

/**
 * 57 M11: SET ANIMATION PARAMETER. With its trigger wired it sets on the rising edge, stamped
 * with the trigger's shared time; unwired it holds the value every frame. LOCAL on every peer:
 * the graph and the trigger stamp replicate, so each peer sets the same parameter itself.
 * @param {{node: any, uuid: string, triggered: boolean}[]} pairs @param {any} ctx
 */
function updateAnimParams(pairs, ctx) {
	if (!animGraphRef) return primeAnimGraph();
	const seen = new Set();
	for (const { node, uuid, triggered } of pairs) {
		const d = node.data ?? {};
		const name = String(d.name ?? '').trim();
		if (!name) continue;
		const key = node.id + '|' + uuid;
		seen.add(key);
		const value = typeof d.value === 'boolean' ? d.value : Number(d.value) || 0;
		if (triggered) {
			const high = !!d.trigger;
			const was = animParamEdge.get(key) ?? false;
			animParamEdge.set(key, high);
			if (!high || was) continue;
			const at = triggerStampFor(node.id, ctx) ?? logicNow();
			if (d.mode === 'trigger') animGraphRef.fireAnimTrigger(uuid, name, { replicate: false, at });
			else animGraphRef.setAnimParam(uuid, name, value, { replicate: false, at });
		} else if (d.mode !== 'trigger') animGraphRef.setAnimParam(uuid, name, value, { replicate: false, at: logicNow() });
	}
	for (const key of [...animParamEdge.keys()]) if (!seen.has(key)) animParamEdge.delete(key);
}

/** 57 M12: Attach to Socket's rising-edge memory @type {Map<string, boolean>} */
const attachEdge = new Map();

/**
 * 57 M12: ATTACH TO SOCKET — on the trigger's rising edge, the `item` object follows the model's
 * named node (or lets go). LOCAL on every peer, like Play Animation: the graph and the trigger
 * stamp replicate, so each peer makes the same attach itself (no message, no undo entry).
 * @param {{node: any, uuid: string, key?: string}[]} pairs
 */
function updateAttachSockets(pairs) {
	const seen = new Set();
	for (const { node, uuid } of pairs) {
		const key = node.id + '|' + uuid;
		seen.add(key);
		const d = node.data ?? {};
		const high = !!d.trigger;
		const was = attachEdge.get(key) ?? false;
		attachEdge.set(key, high);
		if (!high || was || !animImportsRef?.attachToSocket) continue;
		const item = typeof d.item === 'string' && d.item !== '-None-' ? d.item : null;
		if (!item) continue;
		if ((d.action ?? 'attach') === 'detach') animImportsRef.attachToSocket(item, null, null, { replicate: false, record: false });
		else if (d.socket) animImportsRef.attachToSocket(item, uuid, String(d.socket), { snap: d.snap !== false, replicate: false, record: false });
	}
	for (const key of [...attachEdge.keys()]) if (!seen.has(key)) attachEdge.delete(key);
}

/**
 * 57 M11: a model's Animation states machine just ENTERED a state — pulse every On Animation State
 * node aimed at it whose state matches (by name or id; empty = any). LOCAL on every peer, the
 * animmarker reasoning: each peer runs the same machine from the same inputs.
 * @param {string} uuid @param {string} id @param {string} name
 */
function fireAnimState(uuid, id, name) {
	idx().ofType('onanimstate').forEach((node) => {
		const wanted = String(node.data?.state ?? '').trim().toLowerCase();
		if (wanted && wanted !== String(name).toLowerCase() && wanted !== String(id).toLowerCase()) return;
		if (!reachesObjectSelector(node.id, uuid) && implicitOwnerOf(node) !== uuid) return;
		noteFired(node, uuid); // 102-int-3: Fired Object says which member of a set changed state (every peer derives it)
		applyNodeTrigger(node.id, syncedNow(), false);
	});
}

/**
 * B6: the physics ACTION nodes (Impulse, Set Velocity, Joint). Modelled on
 * updatePlayAnim: the same pair collection, the same resolveInputs, and the same
 * RISING-EDGE map so a 0.3 s pulse acts once.
 *
 * THE NETCODE IS FREE, and that is the design. An event trigger already
 * replicates as a shared `nodetrigger` stamp, so every peer runs the same rising
 * edge from the same synced timestamp — and applyImpulse / setBodyVelocity are
 * already initiator-gated. NO new message type for any of these.
 * @param {{node: any, uuid: string, key?: string}[]} pairs @param {any} ctx @param {number} time
 */
function updatePhysicsActions(pairs, ctx, time) {
	const seen = new Set();
	for (const { node, uuid, key } of pairs) {
		const ek = key ?? node.id; // 102b-flows: one rising edge per set member
		seen.add(ek);
		// register the cutoff before ANY `continue` below, so a node that is skipped this
		// tick (no target yet) still gets one — a node can also appear in `pairs` twice,
		// and seeActionNode is idempotent
		seeActionNode(node, time);
		const data = node.data ?? {};
		const high = !!data.trigger;
		const target = typeof data.target === 'string' && data.target !== '-None-' ? data.target : uuid;
		// resolve the target BEFORE touching the edge state. One node can appear in
		// the pair list twice (an Object Selector edge AND an implicit owner), and a
		// pair with no target that consumed the rising edge would leave the real one
		// looking like a repeat — the trigger fires, the edge is spent, nothing moves.
		const fire = nodeFireOf(node.type); // NODE-01 part D: what the action does lives on its definition (families/physics.js)
		if (!target && !fire?.whole?.(data)) continue; // `whole`: it acts on the scene, no object needed
		const was = physicsActionEdge.get(ek) ?? false;
		physicsActionEdge.set(ek, high);
		const stamp = triggerStampFor(node.id, ctx);
		const lastStamp = physicsActionStamp.get(ek);
		physicsActionStamp.set(ek, stamp);
		// a NEW stamp is a rising edge even when the pulse it made fell between two ticks; first sight
		// (no last stamp) is not — that is a pulse from before this node, and staleTrigger has it
		const freshStamp = typeof stamp === 'number' && lastStamp !== undefined && stamp !== lastStamp;
		const continuous = !!fire?.continuous?.(data);
		if (!continuous && !((high && !was) || freshStamp)) continue;
		if (continuous && !high) continue;
		// ...and the pulse that made us high may PREDATE this node. This family reads a
		// rising VALUE rather than a stamp, so its exposure was only the ~0.3s a pulse
		// stays high — narrower than the game family's, and the same bug: a fresh Impulse
		// wired to an On Click pressed a moment ago threw the box on connect. The stamp
		// behind the pulse is what answers it. A pulse with NO stamp (a Toggle wired into
		// `trigger`) is never refused, and a continuous Set Velocity keeps running,
		// because after its first tick every live stamp is newer than the cutoff.
		if (staleTrigger(node, stamp)) continue;
		// a physics action in a scene that is not simulating is a no-op, and used to
		// be a SILENT one — the graph is right, the key fires, nothing moves
		// initiator-gated by design, so a NON-initiator doing nothing here is correct
		// and silent; only warn when nothing is simulating anywhere
		const simRunning =
			!!physicsRef?.isInitiator?.() ||
			!!(physicsRef?.remoteSimulating && get(physicsRef.remoteSimulating));
		if (!simRunning) {
			warnNoSimulation(node.type);
			continue;
		}
		fireNode(fire, node, data, stamp ?? 0, time, ctx, target);
	}
	for (const id of [...physicsActionEdge.keys()]) if (!seen.has(id)) physicsActionEdge.delete(id);
	for (const id of [...physicsActionStamp.keys()]) if (!seen.has(id)) physicsActionStamp.delete(id);
}

let lastNoSimWarn = 0;
/** The physics writes are all initiator-gated, so a correct graph in a stopped
 * scene does nothing at all. Say so, once every few seconds, naming the node.
 * @param {string} type */
function warnNoSimulation(type) {
	const now = Date.now();
	if (now - lastNoSimWarn < 5000) return;
	lastNoSimWarn = now;
	const label = findNodeSpec(type)?.label ?? 'Impulse'; // NODE-01 part D: the palette's name (Impulse, Set Velocity, Joint, Spawn)
	showToast(label + ' fired, but no simulation is running. Press P (or the play button) to start physics');
}

/**
 * 102 M3: WHERE an On Impact node's last contact touched (world point, the hit surface's normal,
 * the other body) — initiator-local, which is the peer that stamps. @type {Map<string, {point: number[], normal: number[], other: string}>}
 */
const contactPlaces = new Map();
/** 102 M3: the stamp a Stamp Decal node last acted on @type {Map<string, number>} */
const decalStampActed = new Map();

/** B7: the stamp a spawn node last acted on (the setgamestate shape, not the physics
 * family's rising VALUE — a spawn must fire once per pulse whatever a held key does to
 * the level) @type {Map<string, number>} */
const spawnActed = new Map();

// --- 31 (Stars Room S2/S3): the clap, the pointing switch, a scene's own settings -------
/**
 * WHERE a trigger happened, for the few triggers that have a place (the clap). Runtime state
 * keyed by node id: a local fire writes it with `byMe`, a received nodetrigger's `at` writes
 * it without. @type {Map<string, {at: number[], byMe: boolean}>}
 */
const triggerPoints = new Map();

/**
 * 36 X6: WHICH body the last contact of an On Impact / On Enter / On Exit node was with
 * (a uuid, '' = the ground). Runtime state beside the log like triggerPoints: the
 * initiator writes it as it fires, a received nodetrigger's `other` writes it on every
 * other peer, so the node's `other` output agrees everywhere. @type {Map<string, string>}
 */
const contactOthers = new Map();
/** world sounds: the strength (m/s) and the surface of the newest hit or step of a node; its sender's word, like `other`
 * @type {Map<string, {strength: number, surface: string}>} */
const contactHits = new Map();

/** test/debug view: the other body of a contact node's last pulse @param {string} nodeId */
export function contactOtherOf(nodeId) {
	return contactOthers.has(nodeId) ? contactOthers.get(nodeId) : null;
}

/** 78: test/debug view — a node's value NOW, evaluated with a live context (the suites read a
 * Proximity this way). @param {string} nodeId @param {string} [handle] a named output */
export function nodeValueOf(nodeId, handle) {
	const node = nodeById(nodes, nodeId);
	if (!node) return null;
	const time = synced ? (sessionNow() % 86400000) / 1000 : performance.now() / 1000;
	// 78: `handle` reads one named output of a handle-map node (Toggle Animation's pose)
	return unwrapHandle(evalNode(node, nodes, edges, time, new Set(), runtimeCtx()), handle ? { sourceHandle: handle } : {});
}

/**
 * 36 X6: a contact node's `filter` (an object wired into it) — fire only when the
 * other body is that object, or a transient COPY of it (the reachesObjectSelector rule).
 * No filter wired = every contact passes. @param {any} data resolved inputs @param {string} other
 */
function contactPasses(data, other) {
	// 78 F10: `who` — anything (the default: objects AND the player), only the player, or only
	// objects. The player arrives as other = 'player' (physics' PLAYER_OTHER).
	const who = data?.who;
	if (who === 'player' && other !== 'player') return false;
	if (who === 'objects' && other === 'player') return false;
	const filter = data?.filter;
	if (typeof filter !== 'string' || filter === '' || filter === '-None-') return true;
	return other === filter || (!!other && spawnedFromOf(other) === filter);
}

/** @param {string} uuid */
function isSensorObject(uuid) {
	return !!sceneObjects?.getObjectByProperty('uuid', uuid)?.userData?.physics?.sensor;
}

/**
 * 2.0-n3b: does an On Enter / On Exit with NO sensor of its own hear this contact? Only a scene-graph node
 * whose output reaches no Object Selector at all (one that could never fire before, so no working graph
 * changes), and only once per pair: physics reports a body pair in BOTH directions, so the direction whose
 * first party is the sensor counts (both sensors: the lower uuid). The player arrives as (sensor, 'player').
 * @param {any} node @param {string} uuid @param {string} other
 */
function sensorUnscoped(node, uuid, other) {
	if (node.__graph && node.__graph !== SCENE_GRAPH) return false;
	if (reachesAnyObjectSelector(node.id)) return false;
	if (!isSensorObject(uuid)) return false;
	return other === 'player' || !isSensorObject(other) || uuid < other;
}

/** @param {string} startId */
const reachesAnyObjectSelector = (startId) => idx().selectorsPast(startId).length > 0;

/** 2.0-n3b: contactPasses for a node with no sensor of its own — the filter may name EITHER party (the sensor
 * that was entered, or what entered it) @param {any} data @param {string} uuid @param {string} other */
function contactPassesEither(data, uuid, other) {
	const filter = data?.filter;
	if (typeof filter === 'string' && filter !== '' && filter !== '-None-' && (filter === uuid || spawnedFromOf(uuid) === filter))
		return contactPasses({ ...data, filter: '' }, other);
	return contactPasses(data, other);
}

/** 36 X6: pulse a contact node and carry the other body with the stamp.
 * @param {any} node @param {string} other @param {string} [uuid] @param {{strength: number, surface: string} | null} [hit] */
function fireContact(node, other, uuid = '', hit = null) {
	const t = syncedNow();
	contactOthers.set(node.id, other);
	if (hit) contactHits.set(node.id, hit); // world sounds: how hard, and on what
	const share = replicatesPulse(node);
	noteFired(node, uuid); // 102b-flows: which watched object (a set member) the contact was on
	const fresh = freshFired;
	const obj = fresh && fresh.id === node.id ? fresh.uuid : null;
	applyNodeTrigger(node.id, t, false);
	if (share) {
		/** @type {any} */
		const peer = get(peers);
		if (peer) peer.send({ type: 'nodetrigger', id: node.id, t, other, ...(obj ? { obj } : {}), ...(hit ? { hit: [hit.strength, hit.surface] } : {}) });
	}
}

/** a Game Setting node's row id (`setting`), trimmed; '' = not configured @param {any} d */
function settingIdOf(d) {
	return typeof d?.setting === 'string' ? d.setting.trim() : '';
}

/** node id -> the row it registered: a signature (re-register only on an edit) + off()
 * @type {Map<string, {sig: string, off: (() => void) | null}>} */
const settingRegistrations = new Map();
/** the node array the registrations were last reconciled against @type {any[] | null} */
let settingNodesSeen = null;

/**
 * THE GAME SETTING NODE'S DECLARATION: each node in the scene is one row in the game's
 * settings (31-game-shell's panel, desktop and VR), registered with the node as its owner and
 * dropped when the node leaves the graph. Reconciled only when the graph changes (the node
 * array is replaced on every edit), so an ordinary frame does nothing here.
 */
function updateGameSettingNodes() {
	if (nodes === settingNodesSeen) return;
	settingNodesSeen = nodes;
	const seen = new Set();
	for (const node of nodes) {
		if (node.type !== 'gamesetting') continue;
		seen.add(node.id);
		const d = node.data ?? {};
		const kind = d.kind === 'range' || d.kind === 'choice' ? d.kind : 'toggle';
		const row = {
			id: settingIdOf(d),
			label: String(d.title ?? d.setting ?? ''),
			type: kind,
			default: kind === 'toggle' ? d.value !== false && d.value !== 0 : d.value,
			...(kind === 'range' ? { min: num(d.min ?? 0), max: num(d.max ?? 1), step: num(d.step ?? 0.1) } : {}),
			...(kind === 'choice'
				? { options: String(d.options ?? '').split(',').map((o) => o.trim()).filter(Boolean) }
				: {})
		};
		const sig = JSON.stringify(row);
		const held = settingRegistrations.get(node.id);
		if (held && held.sig === sig) continue;
		held?.off?.();
		settingRegistrations.set(node.id, { sig, off: row.id ? registerGameSetting(row, 'node:' + node.id) : null });
	}
	for (const [id, held] of settingRegistrations) {
		if (seen.has(id)) continue;
		held.off?.();
		settingRegistrations.delete(id);
	}
}

// --- 78 F12: a Collect pickup node with "Collect on touch" registers its pickup for touch ---------
/** node id -> {sig, id, off} @type {Map<string, {sig: string, id: string, off: () => void}>} */
const touchRegistrations = new Map();
let touchNodesSeen = /** @type {any[] | null} */ (null);
let touchCheckedAt = 0;

/**
 * 78 F12: TOUCH-COLLECT WITHOUT CODE. kit.pickups takes a pickup a player walks over only when it
 * is REGISTERED (kit.pickups.register — code, in a behaviour's on.load), so a scene built from
 * nodes alone never collected a gem by walking. A Collect pickup node with "Collect on touch" on
 * (the default) registers its pickup here — the object wired into `pickup`, else the object whose
 * graph holds the node (the kit's implicit-owner rule) — with the node's score and respawn. Every
 * peer runs the same graph, so every peer registers the same pickups (the register contract), and
 * each peer's touch then asks only for its own player (kit runtime's touchPickups). Reconciled
 * when the graph changes, and re-checked each second so a kit reset (a scene clear) re-registers.
 * @param {number} time @param {any} ctx
 */
function updateTouchPickupNodes(time, ctx) {
	const now = performance.now();
	if (nodes === touchNodesSeen && now - touchCheckedAt < 1000) return;
	touchNodesSeen = nodes;
	touchCheckedAt = now;
	const pickups = kit.impls.pickups?.extra;
	if (!pickups?.register) return;
	const live = new Set(pickups.ids());
	const seen = new Set();
	for (const node of nodes) {
		if (node.type !== 'kit-pickups-collect') continue;
		const d = resolveInputs(node, nodes, edges, time, ctx);
		// gaps-logic-nodes: a goal pickup is registered even with touch off (the registry is where "goal" lives)
		const goal = d.goal === true || d.goal === 1 || d.goal === 'true';
		const touch = !(d.touch === false || d.touch === 0 || d.touch === 'false');
		if (!touch && !goal) continue;
		const wired = typeof d.pickup === 'string' && d.pickup && d.pickup !== '-None-' ? d.pickup : null;
		const owner = node.__graph && node.__graph !== SCENE_GRAPH ? node.__graph : null;
		const id = wired ?? owner;
		if (!id) continue;
		seen.add(node.id);
		const score = Number.isFinite(Number(d.score)) ? Number(d.score) : 1;
		const respawn = Math.max(0, Number(d.respawn) || 0);
		const sig = id + '|' + score + '|' + respawn + (goal ? '|goal' : '') + (touch ? '' : '|wire');
		const held = touchRegistrations.get(node.id);
		if (held && held.sig === sig && live.has(id)) continue;
		held?.off();
		touchRegistrations.set(node.id, { sig, id, off: pickups.register({ id, score, respawn, ...(goal ? { goal: true } : {}), ...(touch ? {} : { touch: false }) }) });
	}
	for (const [nodeId, held] of touchRegistrations) {
		if (seen.has(nodeId)) continue;
		held.off();
		touchRegistrations.delete(nodeId);
	}
}

// --- gaps G2: Race gate nodes register their gates; a Start race node sets the rules ---------------
/** node id -> {sig, id, off} @type {Map<string, {sig: string, id: string, off: () => void}>} */
const raceRegistrations = new Map();
let raceNodesSeen = /** @type {any[] | null} */ (null);
let raceCheckedAt = 0;

/**
 * kit.race knows a gate only once it is REGISTERED, the same on every peer. Every Race gate node
 * registers its gate here: the object wired into `gate`, else the object whose graph holds the node,
 * with the node's order, radius and "Pass on touch". A Start race node in the scene sets the laps
 * and "Finish wins" whether or not anything is wired into it. Same cadence as the pickups above.
 * @param {number} time @param {any} ctx
 */
function updateRaceNodes(time, ctx) {
	const now = performance.now();
	if (nodes === raceNodesSeen && now - raceCheckedAt < 1000) return;
	raceNodesSeen = nodes;
	raceCheckedAt = now;
	const race = kit.impls.race?.extra;
	if (!race?.register) return;
	const live = new Set(race.ids());
	const seen = new Set();
	const on = (/** @type {any} */ v) => !(v === false || v === 0 || v === 'false');
	for (const node of nodes) {
		if (node.type === 'kit-race-start') {
			const d = resolveInputs(node, nodes, edges, time, ctx);
			race.configure({ laps: d.laps ?? 1, win: d.win === true || d.win === 1 || d.win === 'true' });
			continue;
		}
		if (node.type !== 'kit-race-gate') continue;
		const d = resolveInputs(node, nodes, edges, time, ctx);
		const wired = typeof d.gate === 'string' && d.gate && d.gate !== '-None-' ? d.gate : null;
		const id = wired ?? (node.__graph && node.__graph !== SCENE_GRAPH ? node.__graph : null);
		if (!id) continue;
		seen.add(node.id);
		const def = { id, order: Number(d.order) || 1, radius: Number(d.radius) || 3, touch: on(d.touch), respawn: on(d.respawn) };
		const sig = [def.id, def.order, def.radius, def.touch, def.respawn].join('|');
		const held = raceRegistrations.get(node.id);
		if (held && held.sig === sig && live.has(id)) continue;
		held?.off();
		raceRegistrations.set(node.id, { sig, id, off: race.register(def) });
	}
	for (const [nodeId, held] of raceRegistrations) {
		if (seen.has(nodeId)) continue;
		held.off();
		raceRegistrations.delete(nodeId);
	}
}

// --- the Chase wall node hands its settings to kit.chase, the same on every peer ---------------------
let chaseNodesSeen = /** @type {any[] | null} */ (null);
let chaseCheckedAt = 0;
let chaseSig = '';

/** The first Chase wall node of the scene, wired or not (a Start race node's rule). @param {number} time @param {any} ctx */
function updateChaseNodes(time, ctx) {
	const now = performance.now();
	if (nodes === chaseNodesSeen && now - chaseCheckedAt < 1000) return;
	chaseNodesSeen = nodes;
	chaseCheckedAt = now;
	const chase = kit.impls.chase?.extra;
	const node = idx().ofType('kit-chase-start')[0];
	const d = node ? resolveInputs(node, nodes, edges, time, ctx) : null;
	const owner = node?.__graph && node.__graph !== SCENE_GRAPH ? node.__graph : null;
	const config = d && { path: typeof d.path === 'string' && d.path && d.path !== '-None-' ? d.path : owner, kind: d.kind, speed: d.speed, start: d.start, near: d.near, far: d.far, back: d.back, wind: d.wind, mercy: d.mercy, chase: d.chase };
	const sig = JSON.stringify(config);
	if (!chase || sig === chaseSig) return;
	chaseSig = sig;
	chase.configure(config);
}

/** what the last tick moved: uuid -> effect nodes @type {Map<string, any[]>} */
let lastActive = new Map();
/** a Move To whose place is the chase front's, also by way of other nodes @param {any} anim */
function followsFront(anim) {
	if (anim.type !== 'moveto') return false;
	const seen = new Set([anim.id]);
	for (const id of seen) for (const e of edgesInto(edges, id)) {
		if (id === anim.id && e.targetHandle !== 'to') continue;
		if (nodeById(nodes, e.source)?.type === 'kit-chase-front') return true;
		seen.add(e.source);
	}
	return false;
}
/** The front was set back between two ticks (a crash): what it carries goes with it before the next picture. */
function followFront() {
	if (viewTriggers !== null) return;
	const ctx = runtimeCtx(), objectOf = objectFinder(1);
	const time = effectTime(synced ? (sessionNow() % 86400000) / 1000 : performance.now() / 1000);
	for (const [uuid, anims] of lastActive) {
		const object = objectOf(uuid), base = baseState.get(uuid);
		if (!object || !base || suspended.has(uuid) || !anims.some(followsFront)) continue;
		restoreBase(object, base);
		for (const anim of anims) applyAnimation(object, base, anim, time, ctx);
		object.updateMatrixWorld(true);
	}
}

/**
 * 2.0-n3b (G27): the Visibility effects "Hide when collected" adds — one per Collect node with `hide: true`
 * and a pickup (wired, else the graph's owner), `on` = the kit's "is it there to take". Synthetic nodes:
 * no edges lead into them, so applyAnimation reads `data` as it stands.
 * @param {number} time @param {any} ctx @returns {{uuid: string, anim: any}[]}
 */
function pickupHideEffects(time, ctx) {
	const available = kit.impls.pickups?.available;
	if (!available) return [];
	const out = [];
	for (const node of idx().ofType('kit-pickups-collect')) {
		if (node.type !== 'kit-pickups-collect' || node.data?.hide !== true) continue;
		const d = resolveInputs(node, nodes, edges, time, ctx);
		const wired = typeof d.pickup === 'string' && d.pickup && d.pickup !== '-None-' ? d.pickup : null;
		const uuid = wired ?? (node.__graph && node.__graph !== SCENE_GRAPH ? node.__graph : null);
		if (!uuid) continue;
		out.push({ uuid, anim: { id: node.id + '#hide', type: 'visibility', data: { on: !!available(uuid) } } });
	}
	return out;
}

/**
 * THE POINT GRAB NODE: while any one reads `enabled` false, a player cannot pick objects up by
 * pointing at them (the VR grip ray, the desktop carry) — only a hand touching them moves them.
 * A DECLARATION evaluated per frame (the Game Music shape); no node = pointing allowed.
 * @param {number} time @param {any} ctx
 */
function updatePointGrabNodes(time, ctx) {
	let enabled = true;
	for (const node of idx().ofType('pointgrab')) {
		if (node.type !== 'pointgrab') continue;
		const data = resolveInputs(node, nodes, edges, time, ctx);
		if (data.enabled === false || data.enabled === 0) enabled = false;
	}
	setPointGrabEnabled(enabled);
}

/**
 * 85 I1: the Grabbable node that makes `uuid` carryable without a simulation — wired to it through an
 * Object Selector, named as its direct target, or unwired inside its own graph — as its data, or null.
 * playInteract asks this on a press and per frame for the reticle. @param {string} uuid
 */
export function kinematicGrab(uuid) {
	if (!uuid || muted.includes(uuid)) return null;
	for (const node of idx().ofType('grabbable')) {
		const t = node.data?.target;
		if ((typeof t === 'string' && t === uuid) || implicitOwnerOf(node) === uuid || reachesObjectSelector(node.id, uuid)) return node.data ?? {};
	}
	return null;
}

/**
 * THE CLAP landed on THIS peer (clap.js, from the local hands). Every enabled On Clap node
 * pulses: `who: me` stays on this machine (a buzz in your own hands), `anyone` replicates as
 * an ordinary nodetrigger that also carries the point, so every peer's burst and the
 * initiator's spawner agree on where. `point` is in the objects group's frame.
 * @param {number[]} point @returns {number} how many nodes fired
 */
export function fireClap(point) {
	if (!Array.isArray(point) || point.length < 3 || !point.every((v) => Number.isFinite(v))) return 0;
	const at = [point[0], point[1], point[2]];
	const ctx = runtimeCtx();
	const t = syncedNow();
	let fired = 0;
	for (const node of nodes) {
		if (node.type !== 'onclap') continue;
		const data = resolveInputs(node, nodes, edges, t, ctx);
		if (data.enabled === false || data.enabled === 0) continue;
		triggerPoints.set(node.id, { at, byMe: true });
		const share = (data.who ?? 'anyone') !== 'me' && replicatesPulse(node);
		applyNodeTrigger(node.id, t, false);
		if (share) {
			/** @type {any} */
			const peer = get(peers);
			if (peer) peer.send({ type: 'nodetrigger', id: node.id, t, at });
		}
		fired++;
	}
	return fired;
}

/** test/debug view: where a node's last trigger happened @param {string} nodeId */
export function triggerPointOf(nodeId) {
	const info = triggerPoints.get(nodeId);
	return info ? { at: [...info.at], byMe: info.byMe } : null;
}

/** Does any graph listen for a clap right now (an On Clap node that is not switched off)?
 * clap.js asks before it spends a frame on hands. */
export function clapWanted() {
	const ctx = runtimeCtx();
	const t = syncedNow();
	return idx().ofType('onclap').some((node) => {
		const data = resolveInputs(node, nodes, edges, t, ctx);
		return !(data.enabled === false || data.enabled === 0);
	});
}

/** the On Clap node's own gesture options (the first enabled node's; defaults otherwise) */
export function clapOptions() {
	const node = nodes.find((n) => n.type === 'onclap');
	const d = node?.data ?? {};
	return { distance: d.distance, holdMs: Number(d.hold ?? 0.25) * 1000, cooldownMs: Number(d.cooldown ?? 1) * 1000 };
}

/**
 * B7: the TEMPLATE a spawn node copies. Same precedence as every other action node — an
 * explicit input, then an Object Selector this node feeds, then the owner of an object
 * graph — with `source` as the key instead of `target`, because for a spawner the wired
 * object is what gets COPIED rather than what gets written to.
 * @param {any} node @param {any} data
 */
function spawnTemplateOf(node, data) {
	if (typeof data?.source === 'string' && data.source && data.source !== '-None-') return data.source;
	return charTargetOf(node, {}); // {} skips its explicit-target branch; selector -> owner
}

/**
 * B7: the Spawn node. Acts on the trigger's STAMP EDGE and sits inside the actionSeenAt
 * family — a fresh Spawn node adopting a stale On Click stamp would drop crates on the
 * graph the moment a peer connected, the documented 21-E trap.
 *
 * Every peer runs this branch from the same replicated stamp, and `spawnFrom` then does
 * nothing on all but the stepping peer (see the file header there). One writer, one
 * `duplicate` broadcast, no new message type.
 * @param {number} time @param {any} ctx
 */
function updateSpawnNodes(time, ctx) {
	for (const node of idx().ofType('spawn')) {
		if (node.type !== 'spawn') continue;
		seeActionNode(node, time);
		const stamp = triggerStampFor(node.id, ctx);
		if (stamp === null) continue;
		if (spawnActed.get(node.id) === stamp) continue;
		spawnActed.set(node.id, stamp); // CONSUMED first, then refused (the setgamestate note)
		if (staleTrigger(node, stamp)) continue;
		const data = resolveInputs(node, nodes, edges, time, ctx);
		const template = spawnTemplateOf(node, data);
		if (!template) continue;
		// a spawn with no simulation would make an INERT object — the exact failure B7
		// exists to remove — so refuse and say why, on the physics-action terms
		const simRunning =
			!!physicsRef?.isInitiator?.() ||
			!!(physicsRef?.remoteSimulating && get(physicsRef.remoteSimulating));
		if (!simRunning) {
			warnNoSimulation('spawn');
			continue;
		}
		spawnerRef?.spawnFromNode?.(node.id, template, data);
	}
	// forget nodes that no longer exist, so a rebuilt node starts fresh
	for (const id of [...spawnActed.keys()]) if (!nodeById(nodes, id)) spawnActed.delete(id);
}

/** what a node whose runtime half is lazy needs from here (softbody/tearNodes.js) */
export const flowActs = {
	nodes: () => nodes,
	inputsOf: (/** @type {any} */ node, /** @type {any} */ ctx) => resolveInputs(node, nodes, edges, syncedNow(), ctx),
	isOn: (/** @type {any} */ node, /** @type {string} */ uuid) => reachesObjectSelector(node.id, uuid) || implicitOwnerOf(node) === uuid,
	pulse: (/** @type {any} */ node, /** @type {string} */ uuid) => (noteFired(node, uuid), applyNodeTrigger(node.id, syncedNow(), replicatesPulse(node))),
	runtimeCtx, syncedNow, seeActionNode, triggerStampFor, staleTrigger, charTargetOf
};

/**
 * 102 M3: the Stamp Decal node. Acts on the trigger's stamp edge (the spawn shape); while a run is
 * stepped by ANOTHER peer that peer stamps and this one waits for its `decalstamp`. With no run
 * (an On Click mark) the peer whose node fires stamps and sends; the mark's id (node + stamp)
 * makes a second copy of the same mark a no-op everywhere.
 * @param {number} time @param {any} ctx
 */
function updateDecalStampNodes(time, ctx) {
	for (const node of idx().ofType('decalstamp')) {
		if (node.type !== 'decalstamp') continue;
		seeActionNode(node, time);
		const stamp = triggerStampFor(node.id, ctx);
		if (stamp === null) continue;
		if (decalStampActed.get(node.id) === stamp) continue;
		decalStampActed.set(node.id, stamp);
		if (staleTrigger(node, stamp)) continue;
		const initiator = !!physicsRef?.isInitiator?.();
		const remote = !!(physicsRef?.remoteSimulating && get(physicsRef.remoteSimulating));
		if (remote && !initiator) continue;
		const data = resolveInputs(node, nodes, edges, time, ctx);
		// the last contact of what is wired into its trigger, as it is NOW (the rest is lazy)
		const contact = edgesInto(edges, node.id).filter((/** @type {any} */ e) => !e.targetHandle || e.targetHandle === 'trigger').map((/** @type {any} */ e) => contactPlaces.get(e.source)).find(Boolean);
		const owner = implicitOwnerOf(node);
		import('./decalStamp.js')
			.then((m) => m.stampDecalNode(node.id + ':' + stamp.toFixed(3), data, contact, owner))
			.catch((err) => console.log('decal stamp failed', err));
	}
	for (const id of [...decalStampActed.keys()]) if (!nodeById(nodes, id)) decalStampActed.delete(id);
}

/** a wired vector3 wins over the node's own dialled fallback.
 * @param {any} wired @param {any[]} dialled */
function vectorFrom(wired, dialled) {
	if (Array.isArray(wired)) return [num(wired[0]), num(wired[1]), num(wired[2])];
	return [num(dialled[0] ?? 0), num(dialled[1] ?? 0), num(dialled[2] ?? 0)];
}

/** LOCAL space -> world, by the object's own rotation (the angvelWorld pattern).
 * @param {string} uuid @param {number[]} vector */
function toWorldVector(uuid, vector) {
	const object = sceneObjects?.getObjectByProperty('uuid', uuid);
	if (!object) return vector;
	const v = new THREE.Vector3(vector[0], vector[1], vector[2]).applyQuaternion(object.quaternion);
	return [v.x, v.y, v.z];
}

// --- A3: the HUD runtime -----------------------------------------------------
// THROTTLED to ~10Hz and written ONLY ON CHANGE. `flowValues` throttles to 150ms for
// exactly this reason: a per-frame store write re-renders the whole layer 60 times a
// second, and the layer is real DOM.
let lastHudAt = 0;
/** the last map we published, so an unchanged frame writes nothing @type {string} */
let lastHudJson = '';
/** screen ids we have already acted on, keyed by node — a `show` must fire on the
 * trigger's EDGE, not on every frame while the pulse is alive @type {Map<string, number>} */
const hudScreenActed = new Map();


/** Rows pushed into a list element, keyed by element id.
 * @type {Map<string, any[]>} */
const hudListRows = new Map();

/** the most rows one element may hold — a leaderboard, not a log file */
const HUD_ROW_LIMIT = 64;

/** Push rows into a HUD List element. A list is an element WRITTEN INTO, never a value
 * that flows — the socket system has no arrays. Call it on EVERY peer from replicated
 * state (a module's own registerStateSync), never on one and hope.
 * @param {string} elementId @param {any[]} rows */
export function setHudRows(elementId, rows) {
	hudListRows.set(String(elementId), Array.isArray(rows) ? rows.slice(0, HUD_ROW_LIMIT) : []);
}

/**
 * 21-E7.1: the row store's three OPS, which is what the `hudrows` node drives and what
 * `api.hud.rows` writes through.
 *
 * GOLDEN RULE 8, and it is the whole reason this needs NO message of its own: the rows a
 * peer holds are DERIVED. `append` runs on the trigger's replicated STAMP EDGE and the row
 * it appends is resolved from the replicated graph, so every peer sees the same sequence of
 * edges carrying the same values and accumulates the same list — the Counter argument, one
 * domain over. (And the same caveat: a peer who joined after an append never saw that edge,
 * so it starts from the authored rows. A leaderboard that must survive a late join should be
 * rebuilt with `set` from replicated state, which is what a module's registerStateSync is
 * for.)
 * @param {string} elementId @param {'set'|'append'|'clear'} op @param {any} row
 */
function pushHudRows(elementId, op, row) {
	const key = String(elementId);
	if (op === 'clear') {
		hudListRows.set(key, []);
		return;
	}
	const text = row === undefined || row === null ? '' : String(row);
	if (op === 'append') {
		const held = hudListRows.get(key) ?? [];
		hudListRows.set(key, [...held, text].slice(-HUD_ROW_LIMIT));
		return;
	}
	hudListRows.set(key, [text]);
}

/** Forget an element's pushed rows entirely, so the AUTHORED rows show again. What a
 * module's teardown calls (`api.hud.rows` journals this), and what a scene restore wants:
 * pushed rows are play-time state. @param {string} [elementId] */
export function clearHudRows(elementId) {
	if (elementId === undefined) hudListRows.clear();
	else hudListRows.delete(String(elementId));
}

/** test/debug read @param {string} elementId */
export function hudRowsOf(elementId) {
	return [...(hudListRows.get(String(elementId)) ?? [])];
}

/** 21-E7.6: the last stamp a HUD trigger aimed at each element, so an element can react to
 * being POKED rather than to a value. `damageflash` is the reason it exists — a tint that
 * spikes and fades needs an EDGE, and every HUD trigger already has one — but nothing about
 * it is flash-specific, so a future kind gets it free. Never replicated: the stamps come
 * from the replicated trigger, so each peer computes its own identical copy.
 * @type {Map<string, number>} */
const hudPulses = new Map();

/** @param {string} elementId @param {number} stamp */
function pulseHudElement(elementId, stamp) {
	const key = String(elementId ?? '').trim();
	if (key) hudPulses.set(key, stamp);
}

/** 21-E7.2: a LIVE option list for an element, when a node is feeding one. Written by the
 * collection pass below and read by `hudinput`'s `index` and by the renderer, so all three
 * agree on what "option 2" means the moment the list changes.
 * @type {Map<string, string>} */
const hudOptionLists = new Map();

/** The options an element currently offers: a node's wired list if there is one, else the
 * element's own authored field. @param {string} elementId @param {any} el @returns {string[]} */
export function hudOptionsOf(elementId, el) {
	const source = hudOptionLists.get(String(elementId)) ?? el?.options ?? '';
	return String(source)
		.split(',')
		.map((/** @type {string} */ o) => o.trim())
		.filter(Boolean);
}

/** `now` comes from runTick: it is a LOCAL const there, not module scope.
 * @param {number} time @param {any} ctx @param {number} now */
function updateHudRuntime(time, ctx, now) {
	// the screen nodes act on a trigger EDGE, so they are checked every frame; only the
	// published value map is throttled
	const hudNodes = idx().where('hud', (type) => String(type ?? '').startsWith('hud'));
	// 21-E7.1: rows and pulses are element state that no NODE has to exist for —
	// `api.hud.rows` writes rows with nothing wired at all, and the early return used to
	// throw them away before they could ever be published.
	if (!hudNodes.length && !hudListRows.size && !hudPulses.size) {
		if (lastHudJson !== '') {
			lastHudJson = '';
			hudRuntime.set({});
		}
		return;
	}

	// NODE-01: Show / hide / toggle a screen (the `fire` of hudscreen, families/hud.js). LOCAL on every peer.
	fireHistoric('hudscreen', hudScreenActed, time, ctx);
	for (const id of [...hudScreenActed.keys()])
		if (!nodeById(nodes, id)) hudScreenActed.delete(id);
	// 102b-hud (row 14, DEVX #26): show / hide ONE element. A trigger acts on its stamp edge (the
	// hudscreen rule above, per peer like a screen); a wired `visible` input follows the value.
	for (const node of hudNodes) {
		if (node.type !== 'hudvisible') continue;
		const element = String(node.data?.element ?? '').trim();
		if (!element) continue;
		if (edgesInto(edges, node.id).some((/** @type {any} */ e) => e.targetHandle === 'visible')) {
			const data = resolveInputs(node, nodes, edges, time, ctx);
			hudElementShown.set(element, num(data.visible) > 0);
			continue;
		}
		const stamp = triggerStampFor(node.id, ctx);
		if (stamp === null || hudScreenActed.get(node.id) === stamp) continue;
		hudScreenActed.set(node.id, stamp);
		if (historicTrigger(stamp)) continue;
		// NODE-01: the trigger half lives on the definition; it reads the node's own data (no input resolve here)
		fireNode(nodeFireOf('hudvisible'), node, node.data ?? {}, stamp, time, ctx);
	}

	if (now - lastHudAt < 100) return; // ~10Hz
	lastHudAt = now;
	/** @type {Record<string, any>} */
	const next = {};
	for (const node of hudNodes) {
		if (node.type === 'hudscreen') continue;
		const data = resolveInputs(node, nodes, edges, time, ctx);
		const element = String(data.element ?? '').trim();
		if (!element) continue;
		// NODE-01: what the node says on its element lives on its definition (`hudState`, families/hud.js);
		// hudbutton, hudvisible, hudrows and the rest say nothing here
		const say = nodeHudStateOf(node.type);
		if (!say) continue;
		hudLocals.data = data;
		hudLocals.element = element;
		hudLocals.prev = next[element];
		hudLocals.time = time;
		hudLocals.ctx = ctx;
		const entry = say(node, hudLocals, RT);
		if (entry !== undefined) next[element] = entry;
		// hudbutton contributes no runtime value — its label is authored on the element
	}
	// rows pushed in with no `hudlist` node naming them (`api.hud.rows`, or a HUD Rows node
	// on its own). The node path above wins where both exist: its own `rows` param is the cap
	// the author set on that node.
	for (const [element, rows] of hudListRows) {
		if (next[element]?.rows !== undefined) continue;
		const cap = Math.max(1, num(findHudElement(element)?.rows) || 8);
		next[element] = { ...(next[element] ?? {}), rows: rows.slice(0, cap) };
	}
	// and the pulse stamps, merged onto whatever else the element says
	for (const [element, stamp] of hudPulses) next[element] = { ...(next[element] ?? {}), pulse: stamp };
	// 102b-hud: a hidden element (Show / Hide Element), merged the same way
	for (const [element, shown] of hudElementShown) if (!shown) next[element] = { ...(next[element] ?? {}), hidden: true };
	for (const element of [...hudOptionLists.keys()])
		if (!hudNodes.some((/** @type {any} */ n) => n.type === 'hudset' && String(n.data?.element ?? '') === element))
			hudOptionLists.delete(element);
	const json = JSON.stringify(next);
	if (json === lastHudJson) return; // ON CHANGE ONLY
	lastHudJson = json;
	hudRuntime.set(next);
}

/** 102b-hud: recent trigger stamps made on THIS peer (not received) @type {Set<number>} */
const localStamps = new Set();
/** 102b-hud (row 19): the game-feel presentation actions (camerashake, screenflash, hitpause: their `fire`) @param {string} type @param {any} data */
function runGameFeelFx(type, data) {
	if (type === 'camerashake') cameraShake({ strength: num(data.strength), seconds: num(data.seconds), frequency: num(data.frequency) });
	else if (type === 'screenflash') screenFlash({ color: String(data.color ?? ''), seconds: num(data.seconds), strength: num(data.strength) });
	else if (type === 'hitpause') hitPause(num(data.ms));
	// 103 (H6): the default vibration that goes with it, on the same device (off: the node's `vibrate`)
	const feel = feelVibration(type, data);
	if (feel) vibrateHere(feel.spec, feel.scale === undefined ? {} : { scale: feel.scale });
}
/** 103 (H6): is a pulse AIMED at this device's player? The peer whose event made the stamp when it is
 * known (2.0-n3b's origins), else whether this peer made the stamp itself.
 * @param {string} nodeId @param {number} stamp @param {any} ctx */
function aimedHere(nodeId, stamp, ctx) {
	const origin = stampOrigin(nodeId, stamp, ctx);
	if (origin) return origin === String(/** @type {any} */ (get(peers))?.peer?.id ?? '');
	return localStamps.has(stamp);
}
/** 102b-hud: a HUD Button node id -> the element its last press came from (its `value` handle)
 * @type {Map<string, string>} */
const hudButtonPressed = new Map();

/** 92-correct row 1: node id -> where its autostart / wired clock counts from (hudTimerClock.js)
 * @type {Map<string, any>} */
const hudTimerAnchors = new Map();

/** Seconds left on a HUD Timer. A WIRED timer derives from the shared trigger stamp of its
 * `start`, so every peer reads the same number with no clock and no message of its own (the
 * looping sound's phase reasoning); 92-correct: a pause stops it. An `autostart` timer with
 * nothing wired counts from the ROUND when the game shell is in use (the shared `startedAt`, so
 * a late joiner reads the host's number) and from this peer's Play press otherwise — never from
 * the editor (it used to count from when this peer first saw the node, so it had run down before
 * anyone pressed Play: the 2.0-eval2 round-timer task, 0/10).
 * @param {any} node @param {any} data @param {number} time @param {any} ctx */
function hudTimerRemaining(node, data, time, ctx) {
	const duration = Math.max(0, num(data.duration));
	// fix-batch-1 (docs-1 Q1): the card's socket is `start` (flowSockets types it), and only an
	// unnamed / `trigger` wire counted — a Start wired by hand was ignored
	const stamp = triggerStampFor(node.id, ctx, 'start');
	let anchor = hudTimerAnchors.get(node.id);
	if (!anchor) hudTimerAnchors.set(node.id, (anchor = {}));
	if (stamp === null) {
		if (data.autostart === false) return duration;
		const ran = autostartElapsed({ game: viewGame(), nowMs: sessionNow(), playing: get(isLocked) === true, effNow: effectTime(time) }, anchor);
		return Math.max(0, duration - ran);
	}
	const ran = wiredElapsed({ time, stamp, paused: time - effectTime(time) }, anchor);
	// a synced stamp can sit AHEAD of `time` by a frame; clamp both ends
	return Math.max(0, Math.min(duration, duration - ran));
}

// --- 21-D6: the game shell's ACTION half -------------------------------------
// Every action here fires on the trigger's STAMP EDGE, never per frame: while a pulse is
// alive the trigger reads the same time, so acting every frame would re-enter `playing`
// (and re-stamp startedAt) sixty times a second.
/** node id -> the stamp we last acted on @type {Map<string, number>} */
const gameActed = new Map();
/** 21-F4: each allplayers gate's last derived answer, for the rising edge.
 * @type {Map<string, boolean>} */
const allplayersWas = new Map();
/** 2.11: the screen shape last seen (screenShape.js holds one object per shape) @type {any} */
let lastScreenShape = null;
/** the game state we last SAW, so `ongamestate` can detect a transition @type {string} */
let lastGameState = '';
/** the camera a `gamestart`/`setcamera` node last pointed us at, so we do not re-enter it
 * every frame @type {string} */
let cameraShown = '';

/** Look through a camera object LOCALLY. Replicating this is deliberately not done: the
 * house rule is that a peer's graph must never move another peer's viewpoint, so every
 * peer acts on the REPLICATED state/trigger itself and the views converge.
 * Reached through a dynamic import — cameraPreview pulls in scene/UI modules that must
 * not enter this module's static subtree. @param {string} uuid */
function lookThroughCamera(uuid) {
	// a Play since the last look took the view for the player's own camera: ask again
	const inPlay = get(isLocked) === true;
	if (inPlay && !cameraAskedInPlay) cameraShown = '';
	cameraAskedInPlay = inPlay;
	if (!uuid || cameraShown === uuid) return;
	import('./cameraPreview')
		// THE LATCH IS SET ON SUCCESS, NEVER ON INTENT. startCameraPreview builds a real
		// camera FROM the marker object and REFUSES (false) when it cannot find one — which
		// is the normal case for a LATE JOINER, whose game state arrives before the scene
		// does. Stamping the uuid up front made that failure permanent: the transition
		// consumed the only attempt, and syncGameCameraNow — the one-shot that exists
		// precisely for a peer that witnessed no transition — then early-returned on its own
		// latch and the joiner sat in the editor view for the rest of the game.
		.then((m) => {
			if (!m.startCameraPreview(uuid)) return;
			cameraShown = uuid;
			if (get(isLocked) === true) leaveCameraAfterPlay(uuid);
		})
		.catch(() => {});
}

/** the camera the game put this player behind during Play ('' = none) @type {string} */
let playCamera = '';
/** the last look was asked for during a Play that still runs */
let cameraAskedInPlay = false;
/** @type {(() => void) | null} */
let playCameraWatch = null;
/** Play over = the game's camera is given back. Left open, the preview stayed mounted while the editor camera
 * drew, and the next Play kept the player's own camera: asking for the same preview again mounted nothing.
 * @param {string} uuid */
function leaveCameraAfterPlay(uuid) {
	playCamera = uuid;
	if (playCameraWatch) return;
	playCameraWatch = isLocked.subscribe((v) => {
		if (v === true) return;
		cameraAskedInPlay = false;
		if (!playCamera) return;
		const held = playCamera;
		playCamera = '';
		cameraShown = '';
		import('./cameraPreview').then((m) => get(m.cameraPreview)?.uuid === held && m.stopCameraPreview()).catch(() => {});
	});
}

/** 21-D4: a graph MOVING a control (a Reset button, a difficulty the host sets).
 * On the trigger STAMP EDGE, never per frame: a live pulse reads the same time, so a
 * per-frame write would fight the player's own pointer at 60Hz - the hudscreen rule.
 * @param {number} time @param {any} ctx */
function updateHudSetNodes(time, ctx) {
	fireHistoric('hudset', hudSetActed, time, ctx);
	for (const id of [...hudSetActed.keys()])
		if (!nodeById(nodes, id)) hudSetActed.delete(id);
}

/** @type {Map<string, number>} */
const hudRowsActed = new Map();

/**
 * 21-E7.1: THE `hudrows` NODE — set / append / clear a list element's rows on a trigger
 * edge, with the row itself coming from a wired value (a variable, a counter, a module
 * value node, a peer name).
 *
 * On the STAMP EDGE, never per frame: `append` on a live pulse would add the same row sixty
 * times a second, which is the hudscreen/hudset rule and here it is the difference between
 * a leaderboard and a memory leak.
 *
 * NO NEW MESSAGE TYPE. See `pushHudRows` for the derivation argument.
 * @param {number} time @param {any} ctx
 */
function updateHudRowsNodes(time, ctx) {
	fireHistoric('hudrows', hudRowsActed, time, ctx);
	for (const id of [...hudRowsActed.keys()])
		if (!nodeById(nodes, id)) hudRowsActed.delete(id);
}

/** the rows each Leaderboard node last wrote, so an unchanged board writes nothing
 * @type {Map<string, string>} */
const boardWrote = new Map();

/**
 * 21-G4: THE `leaderboard` NODE — a HUD List whose rows are DERIVED, not pushed.
 *
 * Every other writer for a list is EDGE-driven (`hudrows` on a trigger stamp,
 * `api.hud.rows` from a module) because appending per frame is how you build a memory
 * leak. A scoreboard is the opposite shape: it has no events of its own, it is a pure
 * function of state that is ALREADY replicated (each peer's own row + the `userdata`
 * roster), and it must be right for a late joiner who witnessed no edges at all — which
 * is precisely the caveat `pushHudRows` documents about its own append model.
 *
 * So it runs every tick and writes ON CHANGE, which is the `hudRuntime` throttle rule
 * one module over: the layer is real DOM. Nothing is sent — every peer derives the same
 * list from the same numbers, golden rule 8.
 * @param {number} time @param {any} ctx
 */
function updateLeaderboardNodes(time, ctx) {
	for (const node of idx().ofType('leaderboard')) {
		if (node.type !== 'leaderboard') continue;
		const data = resolveInputs(node, nodes, edges, time, ctx);
		const element = String(data.element ?? '').trim();
		if (!element) continue;
		const rows = leaderboardText(String(data.variable ?? '').trim(), {
			order: data.order === 'asc' ? 'asc' : 'desc',
			format: String(data.format ?? '{name}: {v}'),
			decimals: num(data.decimals ?? 0),
			limit: num(data.limit ?? 10)
		});
		const json = JSON.stringify(rows);
		if (boardWrote.get(node.id) === json) continue;
		boardWrote.set(node.id, json);
		setHudRows(element, rows);
	}
	for (const id of [...boardWrote.keys()])
		if (!nodeById(nodes, id)) boardWrote.delete(id);
}

/** @type {Map<string, number>} */
const hudSetActed = new Map();

/** 30 P4: a Store Value / Stored Value key in THIS scene's namespace
 * (1.96: `tp:sid:<scene id>:<key>`; a scene with no id keeps `tp:scene:<name or 'untitled'>:<key>`).
 * The id is the open scene's manifest id, so two same-name scenes stay apart and a rename keeps them. @param {string} key */
function storedKey(key) {
	return sceneValueKey(valueScope(), key);
}

/** 1.96 values-by-scene-id: the open scene's {name, id} (levels' currentSceneValueScope);
 * no id = the old name namespace */
function valueScope() {
	try {
		if (levelsRef?.currentSceneValueScope) return levelsRef.currentSceneValueScope();
		return { name: levelsRef ? get(levelsRef.currentLevel)?.name ?? null : null, id: null };
	} catch {
		return { name: null, id: null };
	}
}

/** 1.96 values-by-scene-id: the key a Stored Value READS — the id key, or for one release
 * the old name key this scene owns (gameStorage.sceneReadKey). @param {string} key */
function storedReadKey(key) {
	return sceneReadKey(valueScope(), key);
}

/** 30 P4: the Store Value write. `set` keeps whatever arrived (a number or text); `max`,
 * `min` and `add` are numeric against what this device already holds, and an unchanged
 * best writes nothing. @param {any} data */
function storeValue(data) {
	const key = String(data.key ?? '').trim();
	if (!key) return;
	const full = storedKey(key);
	const mode = data.mode ?? 'set';
	if (mode === 'set') {
		const v = typeof data.value === 'string' ? data.value : num(data.value ?? 0);
		writeStored(full, v);
		sendToPage('value', key, v); // 102b-embed: a PUBLIC value is heard by the embedding page (no-op elsewhere)
		return;
	}
	const value = num(data.value ?? 0);
	const held = Number(readStored(storedReadKey(key), undefined));
	const has = Number.isFinite(held);
	const next =
		mode === 'max' ? (has ? Math.max(held, value) : value)
		: mode === 'min' ? (has ? Math.min(held, value) : value)
		: mode === 'add' ? (has ? held : 0) + value
		: value;
	if (!has || next !== held) {
		writeStored(full, next);
		sendToPage('value', key, next);
	}
}

/** 102b-embed: the embed handler's set-value — the page writes a PUBLIC stored value (the
 * handler already checked name, value and the public list), and hears the change back.
 * @param {string} key @param {number | string} value */
export function setPageValue(key, value) {
	writeStored(storedKey(key), value);
	sendToPage('value', key, value);
}

/** 102b-embed: the embed handler's fire-event — pulse every On Page Event node with this name,
 * LOCALLY (only this tab's page fired it). @param {string} name @param {any} value
 * @returns {number} how many nodes pulsed */
export function firePageEvent(name, value) {
	let fired = 0;
	for (const node of nodes) {
		if (node.type !== 'onpageevent' || String(node.data?.name ?? '').trim() !== name) continue;
		pageEventValues.set(node.id, value ?? 0);
		applyNodeTrigger(node.id, syncedNow(), false);
		fired++;
	}
	return fired;
}

/** The element behind an id, across every HUD document. An input's OPTIONS and its
 * `shared` flag live on the element, and a node names only the id. @param {string} id */
function findHudElement(id) {
	const all = get(hudDocs);
	for (const doc of Object.values(all ?? {}))
		for (const screen of doc?.screens ?? []) {
			const hit = screen.elements.find((/** @type {any} */ el) => el.id === id);
			if (hit) return hit;
		}
	return null;
}

/** 102b-hud: the screen an element sits on, or null @param {string} id */
function screenOfHudElement(id) {
	const all = get(hudDocs);
	for (const doc of Object.values(all ?? {}))
		for (const screen of doc?.screens ?? []) if (screen.elements.some((/** @type {any} */ el) => el.id === id)) return screen;
	return null;
}

/** 102b-hud: what a HUD Button node's `value` handle reads — its element's value, or (any button
 * on a screen) the last pressed button's @param {any} node */
function hudButtonValue(node) {
	const named = String(node?.data?.element ?? '').trim();
	const id = named || hudButtonPressed.get(node?.id) || '';
	const v = id ? findHudElement(id)?.value : undefined;
	return v === undefined || v === null ? '' : v;
}

/** @param {number} time @param {any} ctx */
/** 21-E3: is the game PAUSED right now? One reader, because four places act on it
 * (the effect clock, physics, the transition pass, the suite). */
// the flow-effect clock while paused: `pauseFrozeAt` marks the freeze, and on
// resume the span joins `pauseOffset`, which is SUBTRACTED from the time every
// EFFECT evaluates at - a spinning cube holds still and resumes where it froze
// instead of jumping the gap. Value/HUD/game nodes keep the real clock.
/** @type {number|null} */
let pauseFrozeAt = null;
let pauseOffset = 0;

/** the clock EFFECTS evaluate at @param {number} time */
function effectTime(time) {
	return (pauseFrozeAt !== null ? pauseFrozeAt : filmSeconds(time, synced)) - pauseOffset; // a film's own clock while one is made
}
/** the pauses so far, oldest first; a restarted offset (a new clock) drops them @type {PauseSpan[]} */
let pauseSpans = [];
/** a trigger's stamp on the effect clock: a move started after a pause starts at once, not a pause later
 * @param {number|null} stamp @returns {number|null} */
function effectStamp(stamp) {
	return typeof stamp === 'number' ? stampOnEffectClock(stamp, pauseSpans, pauseFrozeAt) : stamp;
}

/** 36 (U10): `<node>|<input>` -> the stamp a behaviour input last acted on @type {Map<string, number>} */
const behaviourActed = new Map();
/** 36 (U10): what the input pass did (the debug hook / suites) */
export const behaviourInputStats = { offered: 0, stale: 0, refused: 0, held: 0, last: /** @type {any} */ (null) };

/** NODE-01 part A: the key-like sources (`trigger.key`): a held re-stamp of one is one press */
const HELD_SOURCE_TYPES = new Set(coreTriggerTypes('key'));

/**
 * 2.0-n3b: is `stamp` on a behaviour input the held-key re-stamp of the press already delivered at
 * `prev`? Only for an input fed by Key Press / Gamepad Button nodes (not 'up' — it never re-stamps),
 * when the new stamp lands inside the source's pulse window. Every peer sees the same stamps, so the
 * verdict is the same everywhere. A second press inside one pulse (0.3 s) reads as the same press.
 * PURE: `sources` = the nodes wired into that input.
 * @param {any[]} sources @param {number} prev @param {number} stamp
 */
export function heldRestamp(sources, prev, stamp) {
	if (!sources.length) return false;
	let pulse = Infinity;
	for (const src of sources) {
		if (!src || !HELD_SOURCE_TYPES.has(src.type)) return false; // NODE-01 part A: `trigger.key` (families/triggers.js)
		if ((src.data?.edge ?? 'down') === 'up') return false;
		pulse = Math.min(pulse, Number(src.data?.pulse ?? 0.3) || 0.3);
	}
	const dt = stamp - prev;
	return dt > 0 && dt < pulse;
}

/** 2.0-int: Key Press / Gamepad Button node id -> the stamp of its newest HELD re-stamp (local or
 * received with `held: 1`) @type {Map<string, number>} */
const heldStamps = new Map();

/**
 * 2.0-int: is `stamp` a held-key re-stamp made by one of `sources` (a Key Press / Gamepad Button
 * node)? Marked at the source, so true only for a re-stamp, never for a press.
 * @param {any[]} sources @param {number} stamp
 */
export function isHeldStamp(sources, stamp) {
	for (const src of sources) if (src && heldStamps.get(src.id) === stamp) return true;
	return false;
}

/** the nodes wired into one input of `node` @param {any} node @param {string} handle */
function sourcesInto(node, handle) {
	return edgesInto(edges, node.id)
		.filter((/** @type {any} */ e) => e.targetHandle === handle)
		.map((/** @type {any} */ e) => nodes.find((/** @type {any} */ n) => n.id === e.source));
}

/**
 * 36 (U10): a trigger wired into a behaviour node's INPUT socket runs that input's handler — on a
 * FRESH stamp edge only, inside the actionSeenAt family (a stamp older than the node, or one that
 * arrived as history, is consumed and refused), so a press seen by every peer is offered once per
 * peer and the behaviour runtime runs it on the authority alone.
 * @param {number} time @param {any} ctx
 */
function updateBehaviourInputs(time, ctx) {
	if (!behavioursRef) return;
	const live = new Set();
	for (const node of idx().ofType('behaviour')) {
		if (node.type !== 'behaviour') continue;
		/** @type {Set<string>} */
		const handles = new Set();
		for (const edge of edgesInto(edges, node.id)) if (edge.targetHandle) handles.add(edge.targetHandle);
		if (!handles.size) continue;
		seeActionNode(node, time);
		for (const handle of handles) {
			const key = node.id + '|' + handle;
			live.add(key);
			const stamp = handleStamp(node, handle, ctx);
			const prev = behaviourActed.get(key);
			if (stamp === null || prev === stamp) continue;
			behaviourActed.set(key, stamp);
			// 2.0-n3b: a HELD key re-stamps its Key Press node ~3/s (that is how it reads 1 while held),
			// and each re-stamp is a new stamp — so `keypress P -> behaviour.pressed` ran on.pressed twice
			// for a press longer than ~0.2 s and a toggle (pause, resume) cancelled itself. A stamp that
			// lands while the previous one from the same key is still alive is the SAME press.
			// 2.0-int: the dt rule alone fails on slow frames — the re-stamp runs per FRAME once
			// 0.66 of the pulse has passed, so under ~10 fps (headless, a loaded phone or Quest) two
			// re-stamps land more than a pulse apart and the toggle ran twice. A re-stamp is MARKED
			// at its source (heldStamps, and `held: 1` on the wire), so it is never a new press,
			// whatever the gap; the dt rule stays as the fallback for stamps from older peers.
			const sources = sourcesInto(node, handle);
			if (isHeldStamp(sources, stamp) || (prev !== undefined && heldRestamp(sources, prev, stamp))) {
				behaviourInputStats.held = (behaviourInputStats.held ?? 0) + 1;
				continue;
			}
			if (staleTrigger(node, stamp)) {
				behaviourInputStats.stale++;
				behaviourInputStats.last = { key, stamp, seenAt: stampOfCutoff(actionSeenAt.get(node.id) ?? NaN), history: triggerHistoryEpoch(), verdict: 'stale' };
				continue;
			}
			behaviourInputStats.offered++;
			// 2.0-n3b step 1: the handler hears WHO fired it ({by}: a peer id, '' when unknown) — per-person
			// results (a coin for the toucher, a score for the scorer) without guessing
			const ok = behavioursRef.behaviourInput?.(node.id, handle, stamp, { by: stampOrigin(node.id, stamp, ctx, handle) });
			if (!ok) behaviourInputStats.refused++;
			behaviourInputStats.last = { key, stamp, seenAt: stampOfCutoff(actionSeenAt.get(node.id) ?? NaN), verdict: ok ? 'offered' : 'no such input' };
		}
	}
	for (const key of [...behaviourActed.keys()]) if (!live.has(key)) behaviourActed.delete(key);
}

// --- 48 D1: THE PAUSED VIEW'S SHARED WRITES ------------------------------------------------
//
// Set Game State and a `shared` Set Variable are written by EVERY peer from the same replicated
// stamp (latest-wins, idempotent because everyone computes the same value at the same moment). A
// debugger that pauses and later steps an old event is the extreme late peer: its `add` would land
// on a value the others already incremented — a guaranteed double count for everybody — and a
// stepped `playing` would drag a finished round back. So while the debugger holds a pause WITH
// OTHER PLAYERS CONNECTED, those two writes go to this overlay instead (the paused view and the
// watch list read it); the other players' own games make the real write. Alone, there is nobody
// else to make it, so the overlay is null and every write goes through. A stamp only THIS peer
// saw (a perPlayer press) is nobody else's to write, so it writes through even when sandboxed.
// `game` is a SNAPSHOT of the singleton taken at the pause, so the paused view does not watch the
// other players' writes arrive either — it is the game as it stood, plus the steps you took.
/** @type {null | {game: any, localStamps: Set<number>}} */
let sharedOverlay = null;

/** the game singleton as the current tick should read it @returns {any} */
function viewGame() {
	return sharedOverlay ? sharedOverlay.game : get(gameState);
}

/** gameVar, through the paused view's snapshot @param {string} name @param {any} fallback */
function viewGameVar(name, fallback) {
	if (!sharedOverlay) return gameVar(name, fallback);
	const v = sharedOverlay.game.vars?.[name];
	return v === undefined ? fallback : v;
}

/** Does a shared write acting on `stamp` stay in the overlay? @param {number} stamp */
function sandboxedWrite(stamp) {
	return !!sharedOverlay && inDebugTick && !sharedOverlay.localStamps.has(stamp);
}

/**
 * fix-agenttest 10: a SHARED Set Variable's write goes to ONE peer, the kit's authority (the same
 * peer kit actions and behaviours already settle on). The authority applies it; anyone else sends
 * it there — including the player of a perPlayer pulse, whose stamp nobody else sees — and the
 * authority's rid window makes the N copies of one event a single write. No authority reachable
 * (alone, or its conn not open yet): apply here.
 * @param {{rid: string, name: string, op: string, value: number | string}} req (102b-hud: op text carries words)
 */
function shareGameVarOp(req) {
	/** @type {any} */
	const peer = get(peers);
	const me = peer?.peer?.id ?? null;
	const authority = kitAuthorityId();
	const conn = me && authority && authority !== me ? peer?.connections?.[authority] : null;
	if (conn?.open) {
		try {
			sendToPeer(conn, { type: 'gamevarop', ...req });
			return;
		} catch {
			/* the conn just closed: apply here */
		}
	}
	applyGameVarOp(req);
}

/** 2.0-n3b: nodeId -> the peer that made its newest stamp @type {Map<string, {t: number, peer: string}>} */
const triggerOrigins = new Map();

/** 2.0-n3b: the peer behind the stamp a node acts on ('' = not known: a derived pulse, or history)
 * @param {string} nodeId @param {number} stamp @param {any} ctx @param {string} [handle] the input (default: the trigger) */
function stampOrigin(nodeId, stamp, ctx, handle = 'trigger') {
	for (const edge of edgesInto(edges, nodeId)) {
		if (handle === 'trigger' ? edge.targetHandle && edge.targetHandle !== 'trigger' : (edge.targetHandle ?? null) !== handle) continue;
		if (stampOfSource(edge, ctx, new Set()) !== stamp) continue;
		const key = nodeById(nodes, edge.source)?.type === 'behaviour' && edge.sourceHandle ? edge.source + '#' + edge.sourceHandle : edge.source;
		const o = triggerOrigins.get(key);
		if (o && o.t === stamp && o.peer) return o.peer;
	}
	return '';
}

/**
 * ONE write of a game variable (Set Variable, a Dialogue choice). `scope: 'player'` writes MY OWN
 * peervars row (numbers only: text is refused there, the card says so); anything else is the shared
 * game variable, written by the AUTHORITY once per `rid` (fix-agenttest 10, gameState.applyGameVarOp).
 * @param {string} name @param {string} op @param {any} v @param {any} scope @param {string} rid @param {number} stamp
 */
function writeGameVar(name, op, v, scope, rid, stamp) {
	if (scope === 'player') {
		const held = num(myPeerVar(name, 0));
		if (op !== 'text') setPeerVar(name, op === 'toggle' ? (held ? 0 : 1) : op === 'add' ? held + num(v) : op === 'subtract' ? held - num(v) : num(v));
		return;
	}
	const current = num(viewGameVar(name, 0));
	const value = op === 'text' ? v : op === 'toggle' ? (current ? 0 : 1) : op === 'add' ? current + num(v) : op === 'subtract' ? current - num(v) : v;
	// 48 D1: the paused view's copy first (the watch list reads it), the shared one unless sandboxed
	if (sharedOverlay) sharedOverlay.game = { ...sharedOverlay.game, vars: { ...sharedOverlay.game.vars, [name]: value } };
	if (!sandboxedWrite(stamp)) shareGameVarOp({ rid, name, op, value: v });
}

// 92-dialogue (GC6): the Dialogue node's runtime is a LAZY chunk (dialogue/runtime.js), loaded the first
// time one is in the world; this is only the seam it reads the graph through. Per person, nothing sent.
/** @type {any} */ let dialogueRef = null;
let dialogueLoading = false;
/** @type {any} */ let dialogueSeam = null;
/** @param {number} time @param {any} ctx */
function updateDialogueNodes(time, ctx) {
	const list = idx().ofType('dialogue');
	if (!dialogueRef) {
		if (list.length && !dialogueLoading) {
			dialogueLoading = true;
			import('./dialogue/runtime.js').then((m) => (dialogueRef = m), () => (dialogueLoading = false));
		}
		return;
	}
	dialogueSeam ??= {
		stamp: (/** @type {any} */ n, /** @type {any} */ c) => triggerStampFor(n.id, c),
		stopStamp: (/** @type {any} */ n, /** @type {any} */ c) => handleStamp(n, 'stop', c),
		live: (/** @type {any} */ n, /** @type {number} */ t, /** @type {any} */ c) =>
			edgesInto(edges, n.id).some((/** @type {any} */ e) => {
				const src = (!e.targetHandle || e.targetHandle === 'trigger') && nodeById(nodes, e.source);
				const v = src ? unwrapHandle(evalNode(src, nodes, edges, t, new Set(), c), e) : 0;
				return v === true || (typeof v === 'number' && v > 0);
			}),
		seen: seeActionNode,
		stale: staleTrigger,
		mine: (/** @type {any} */ n, /** @type {number} */ s, /** @type {any} */ c) => localStamps.has(s) || stampOrigin(n.id, s, c) === RT.myPeerId(),
		fire: (/** @type {any} */ n) => applyNodeTrigger(n.id, syncedNow(), replicatesPulse(n)),
		setVar: (/** @type {string} */ name, /** @type {string} */ op, /** @type {any} */ v, /** @type {string} */ scope, /** @type {string} */ rid) => writeGameVar(name, op, v, scope, rid, syncedNow()),
		getVar: (/** @type {string} */ name) => viewGameVar(name, undefined) ?? myPeerVar(name, undefined),
		active: gameFeelActive,
		anchor: (/** @type {any} */ n) => {
			const owner = n.__graph && n.__graph !== 'scene' ? sceneObjects?.getObjectByProperty('uuid', n.__graph) : null;
			if (!owner) return null;
			const box = new THREE.Box3().setFromObject(owner);
			return box.isEmpty() ? owner.getWorldPosition(new THREE.Vector3()).toArray() : [(box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2];
		}
	};
	dialogueRef.tickDialogues(list, dialogueSeam, time, ctx);
}

/** does a node of this type act on a trigger in updateGameNodes? @param {any} type */
const isGameAct = (type) => nodeFireOf(type)?.gate === 'seen' || type === 'playseq' || KIT_ACTION_TYPES.has(type);
/** @param {number} time @param {any} ctx */
function updateGameNodes(time, ctx) {
	const game = viewGame(); // 48 D1: the paused view's own state while it holds a sandbox

	// 1. the ACTIONS, on a fresh trigger stamp only
	for (const node of idx().where('gameAct', isGameAct)) {
		const type = node.type;
		// NODE-01: a Game-family action fires through its definition (`fire`, families/game.js); the gate
		// below (seen, consumed, stale) and the node order stay here, so every peer acts on the same edge
		const fire = nodeFireOf(type);
		if (!isGameAct(type)) continue;
		seeActionNode(node, time);
		const stamp = triggerStampFor(node.id, ctx);
		if (stamp === null) continue;
		if (gameActed.get(node.id) === stamp) continue;
		gameActed.set(node.id, stamp);
		// CONSUMED first, then refused: a stamp older than the node is not a pulse this
		// node witnessed, and recording it keeps the refusal from being re-tested every
		// frame for as long as that stamp is the newest one. Without this, wiring a
		// previously-pressed On Click into a fresh Set Game State STARTED THE GAME on
		// connect. A binding built by hudActions is unaffected: it creates its press node
		// and its action node together, so the first press comes after both cutoffs.
		if (staleTrigger(node, stamp)) continue;
		const data = resolveInputs(node, nodes, edges, time, ctx);
		if (fire?.gate === 'seen') fireNode(fire, node, data, stamp, time, ctx);
		else if (KIT_ACTION_TYPES.has(type)) {
			// 34 R2: a kit action. EVERY peer that sees the stamp asks the kit with an id derived
			// from it (node + stamp), so the authority applies one press once however many peers
			// saw it — and a perPlayer pulse, seen only by its player, still reaches it
			// 2.0-n3b: + the peer whose event it was, so "collect" credits the toucher, not the authority
			runKitNodeAction(type, data, node.id, stamp, node.__graph && node.__graph !== SCENE_GRAPH ? node.__graph : null, stampOrigin(node.id, stamp, ctx));
		} else if (type === 'playseq') {
			// 48 S2: PLAY SEQUENCE — inside the actionSeenAt family above (a fresh node adopting
			// an old stamp must not start a cutscene on connect). EVERY peer runs the sequence
			// itself from the replicated stamp, so shots, clips, sounds and events line up
			// with no message of their own (the playanim / setcamera reasoning).
			const ref = typeof data.sequence === 'string' ? data.sequence : '';
			if (ref && seqRef) seqRef.runSequenceAction(ref, String(data.action ?? 'play'), stamp);
		}
	}
	for (const id of [...gameActed.keys()])
		if (!nodeById(nodes, id)) gameActed.delete(id);

	// 1a. 30b (core-games): Game Music is a DECLARATION (present = wanted), read per frame
	updateGameMusicNodes(idx().ofType('gamemusic'), (/** @type {any} */ node) => resolveInputs(node, nodes, edges, time, ctx), game.state);

	// 1b. 21-F4 ALLPLAYERS — the group-travel gate. Each peer evaluates the wired
	// condition for ITSELF (my answer about my player), publishes the verdict through
	// the presence channel ON CHANGE, and derives "everyone in play says yes" from the
	// same replicated map every other peer holds — so the node fires LOCALLY on the
	// rising edge (the ongamestate pattern: replicate false, every peer reaches the
	// same edge itself). Editor peers are spectators and do not count; nobody playing
	// means nobody is ready.
	if (presenceRef) {
		/** @type {Set<string>} */ const liveGates = new Set();
		for (const node of idx().ofType('allplayers')) {
			if (node.type !== 'allplayers') continue;
			liveGates.add(node.id);
			const data = resolveInputs(node, nodes, edges, time, ctx);
			const mine = !!data.condition;
			presenceRef.publishPlayCondition(node.id, mine);
			const all = presenceRef.allPlayersSatisfied(node.id, mine);
			const was = allplayersWas.get(node.id) === true;
			allplayersWas.set(node.id, all);
			if (all && !was) applyNodeTrigger(node.id, logicNow(), false);
		}
		presenceRef.sweepPlayConditions(liveGates);
		for (const id of [...allplayersWas.keys()]) if (!liveGates.has(id)) allplayersWas.delete(id);
	}

	// 1c. 2.11 On Screen Shape: this player's own screen changed. LOCAL (replicate false); the first look is not a change
	setScreenVR(get(isVRMode) === true);
	const shaped = screenShape();
	if (lastScreenShape && shaped !== lastScreenShape)
		for (const node of idx().ofType('onscreenshape')) if (node.type === 'onscreenshape') applyNodeTrigger(node.id, logicNow(), false);
	lastScreenShape = shaped;

	// 2. the TRANSITION: pulse On Game State, and let Game Start pick the camera. Both
	// are LOCAL reactions to REPLICATED state, which is why neither sends anything.
	// 21-E3: PAUSE PAUSES. Physics holds through its own simPaused (the SimControls
	// path - idempotent, so a manual pause is not fought); the flow EFFECT clock
	// freezes through pauseOffset below; flow/HUD/game nodes keep ticking so menus
	// stay alive. Every peer runs this from the same replicated state, so nothing
	// about the pause is sent beyond the state itself.
	if (game.state !== lastGameState) {
		const pausedNow = game.state === 'paused';
		const pausedBefore = lastGameState === 'paused';
		if (pausedNow !== pausedBefore) {
			// 48 D1: a sandboxed state is the paused view's alone — it must not pause the real physics
			if (!(sharedOverlay && inDebugTick)) import('./physics').then((m) => m.pauseSimulation?.(pausedNow)).catch(() => {});
			if (pausedNow) pauseFrozeAt = time;
			else if (pauseFrozeAt !== null) {
				pauseOffset += time - pauseFrozeAt;
				pauseSpans = [...pauseSpans, { from: pauseFrozeAt, to: time }];
				pauseFrozeAt = null;
			}
		}
		const from = lastGameState;
		lastGameState = game.state;
		for (const node of idx().ofType('ongamestate')) {
			if (node.type !== 'ongamestate') continue;
			const wanted = String(node.data?.state ?? 'playing');
			const edge = node.data?.edge ?? 'enter';
			const hit = edge === 'exit' ? from === wanted : game.state === wanted;
			// replicate: false — every peer reaches this transition itself from the
			// already-replicated state, so a broadcast would count the pulse N times
			if (hit) applyNodeTrigger(node.id, logicNow(), false);
		}
		if (from && game.state !== 'playing') cameraShown = '';
		for (const node of idx().ofType('gamestart')) {
			if (node.type !== 'gamestart') continue;
			if (game.state !== String(node.data?.state ?? 'playing')) continue;
			const data = resolveInputs(node, nodes, edges, time, ctx);
			const uuid = typeof data.camera === 'string' ? data.camera : '';
			if (uuid) lookThroughCamera(uuid);
		}
	}
}

/** 78 F13: what On Play start / stop last saw — `me` (this peer plays) and `session` (anyone in
 * this session plays); null until the first tick, which takes the state without pulsing (arriving
 * in a session that already plays is not "Play began") */
const playEdgeSeen = { me: /** @type {boolean | null} */ (null), session: /** @type {boolean | null} */ (null) };

/**
 * 78 F13: ON PLAY START / ON PLAY STOP. Pressing Play changed no game state, so "reset the score
 * when Play begins" had no event to hang on (Game Start, now Start camera, never pulsed). Each peer
 * derives both edges itself: `me` from its own play store, `session` from the replicated play
 * presence (gamePresence.anyonePlaying) — so the pulse is LOCAL (replicate: false, the ongamestate
 * rule: every peer reaches the transition itself and a broadcast would count it N times).
 * @param {any} _time @param {any} _ctx
 */
function updatePlayEdgeNodes(_time, _ctx) {
	const me = get(isLocked) === true;
	const session = me || !!presenceRef?.anyonePlaying?.();
	freshRunEdges(me, session);
	/** @type {[('me' | 'session'), boolean][]} */
	const now = [
		['me', me],
		['session', session]
	];
	for (const [who, on] of now) {
		const before = playEdgeSeen[who];
		playEdgeSeen[who] = on;
		if (before === null || before === on) continue;
		const type = on ? 'onplaystart' : 'onplaystop';
		for (const node of idx().ofType(type)) {
			if ((node.data?.who === 'me' ? 'me' : 'session') !== who) continue;
			applyNodeTrigger(node.id, logicNow(), false);
		}
	}
}

/**
 * The game was put back to its start: every On Restart node fires once. From a menu (screen, headset, Users panel) only
 * the peer that restarted runs this (a refused one never gets here), so the stamp is SENT, the On Click rule. From Set
 * Game State's full reset EVERY peer runs it with the event's own stamp: nothing to send, and an On Restart that led to
 * that reset already carries the stamp, so the pair cannot go round in circles.
 * @param {number} [stamp] the event's stamp, when every peer sees it
 */
export function fireRestart(stamp) {
	const shared = typeof stamp === 'number';
	for (const node of idx().ofType('onrestart')) {
		if (node.type !== 'onrestart' || (shared && get(flowTriggers)[node.id]?.lastT === stamp)) continue;
		applyNodeTrigger(node.id, shared ? stamp : syncedNow(), !shared);
	}
}

// --- gaps-hud-play (G1): A FRESH RUN EACH PLAY -------------------------------------------------
// Plain Play changed no game state, so a scene with no Start button or round node never reached
// `playing`: a HUD screen shown while playing stayed hidden, and the kit's pickups and score kept what
// the last Play left (a second Play opened at 5 / 5 with the gems gone). Now, in a scene with a
// "playing" HUD screen or kit pickup / score nodes, the person who starts the session's Play starts a
// run: the game goes to `playing` (a fresh core round, no undo step, so `perRound` Latch / Once nodes
// reset as in any round) and the kit's pickups and score reset. The last one out of Play puts the game
// back on the menu. A scene that drives its own game (a menu screen, a title screen, a Set Game State
// or round node, a behaviour that starts rounds) is left exactly as it was. A Latch without "reset
// each round" keeps its state, as it does across any round (21-F2).
const DRIVES_GAME_CODE = /\bround\.(start|restart)\b|\bgame\.set\b|setGameState|autoReset/;
/** the graph the two answers below were computed for */
let freshRunGraph = /** @type {any[] | null} */ (null);
let graphDrivesGame = false;
let graphWantsRun = false;
/** THIS peer started the run: the game state before it, to put back when Play ends @type {{round: number} | null} */
let freshRunStarted = null;
let freshSessionSeen = /** @type {boolean | null} */ (null);

/** should this scene get a fresh run on Play? (exported for the units and the playtest answer) @returns {boolean} */
export function sceneWantsFreshRun() {
	if (nodes !== freshRunGraph) {
		freshRunGraph = nodes;
		graphDrivesGame = nodes.some(
			(n) =>
				n.type === 'setgamestate' ||
				String(n.type).startsWith('kit-round-') ||
				String(n.type).startsWith('kit-levels-') ||
				((n.type === 'behaviour' || n.type === 'script') && DRIVES_GAME_CODE.test(JSON.stringify(n.data ?? {})))
		);
		graphWantsRun = nodes.some((n) => String(n.type).startsWith('kit-pickups-') || String(n.type).startsWith('kit-score-'));
	}
	if (graphDrivesGame) return false;
	const title = /** @type {any} */ (get(scenePhysicsState_))?.play?.menus?.title;
	if (title && typeof title === 'object' && title.on !== false) return false;
	let playingScreen = false;
	for (const doc of Object.values(get(hudDocs) ?? {}))
		for (const screen of /** @type {any} */ (doc)?.screens ?? []) {
			if (screen?.showWhile === 'menu') return false;
			if (screen?.showWhile === 'playing') playingScreen = true;
		}
	return graphWantsRun || playingScreen;
}

/** @param {boolean} me this peer plays @param {boolean} session anyone here plays */
function freshRunEdges(me, session) {
	const before = freshSessionSeen;
	freshSessionSeen = session;
	if (before === false && session) playRunCutoff = logicNow();
	const game = get(gameState);
	if (before === false && session && me && (game.state === 'menu' || game.state === 'over') && sceneWantsFreshRun()) {
		freshRunStarted = { round: game.round ?? 0 };
		setGameState('playing', { noHistory: true });
		kit.impls.pickups?.resetPickups?.();
		kit.impls.score?.reset?.();
	} else if (before === true && !session && freshRunStarted) {
		const back = freshRunStarted;
		freshRunStarted = null;
		const now = get(gameState);
		if (now.state === 'playing' || now.state === 'paused') commitGameState({ state: 'menu', startedAt: 0, pausedAt: 0, pausedMs: 0, outcome: '', round: back.round }, { noHistory: true });
	}
}

/** test view @returns {{started: boolean, wants: boolean}} */
export function freshRunState() {
	return { started: !!freshRunStarted, wants: sceneWantsFreshRun() };
}

/** gaps-logic-nodes: each On Enter Area's last reading and, for `once`, the stamp its log entry held when this
 * Play began (a different stamp since = it fired, here or on another device). LOCAL, rebuilt from the graph.
 * @type {Map<string, {inside: boolean, base: number | null | undefined}>} */
const areaSeen = new Map();

/**
 * gaps-logic-nodes: ON ENTER AREA. Proximity's reading (the node's own data, read as a Proximity) turned true
 * = one pulse. `to: player` is THIS device's player, so the device that walked in stamps the node and the
 * pulse is shared like a click (perPlayer keeps it local); `to: object` is a pure reading of replicated
 * poses, so every device sees the same edge and nothing is sent (the Delay rule). The first reading of an
 * object pair only seeds; a player who starts Play inside the area does fire (that IS walking in).
 * `once` = the first time in each Play. Costs one loop over the nodes while no such node exists.
 * @param {number} time @param {any} ctx
 */
function updateAreaNodes(time, ctx) {
	const playing = gameFeelActive();
	let any = false;
	for (const node of idx().ofType('onarea')) {
		if (node.type !== 'onarea') continue;
		any = true;
		const player = (node.data?.to ?? 'player') === 'player';
		const inside = !!evalNodeBody({ ...node, type: 'proximity', data: { ...node.data, to: player ? 'player' : 'object' } }, nodes, edges, time, new Set(), ctx);
		const entry = ctx?.triggers?.[node.id];
		const stamp = typeof entry?.lastT === 'number' ? entry.lastT : null;
		const seen = areaSeen.get(node.id);
		if (!seen) {
			areaSeen.set(node.id, { inside: player ? false : inside, base: playing ? stamp : undefined });
			if (!player || !inside) continue;
		}
		const state = /** @type {{inside: boolean, base: number | null | undefined}} */ (areaSeen.get(node.id));
		if (!playing) state.base = undefined;
		else if (state.base === undefined) state.base = stamp;
		const was = state.inside;
		state.inside = inside;
		if (was || !inside) continue;
		const once = node.data?.once === true || node.data?.once === 1 || node.data?.once === 'true';
		if (once && playing && stamp !== state.base) continue;
		applyNodeTrigger(node.id, syncedNow(), player ? replicatesPulse(node) : false);
	}
	if (!any && !areaSeen.size) return;
	for (const id of [...areaSeen.keys()]) if (!nodeById(nodes, id)) areaSeen.delete(id);
}

/** A late joiner arrives with the state ALREADY set, so there is no transition to react
 * to — this is the one-shot catch-up the `gamestart` node needs to work for them too.
 * Called once the graph and the game state have both landed. */
export function syncGameCameraNow() {
	const game = get(gameState);
	for (const node of nodes) {
		if (node.type !== 'gamestart') continue;
		if (game.state !== String(node.data?.state ?? 'playing')) continue;
		const uuid = typeof node.data?.camera === 'string' ? node.data.camera : '';
		if (uuid) lookThroughCamera(uuid);
	}
	lastGameState = game.state;
}

// --- 21-E6: the character controller as nodes ---------------------------------
// Play mode shipped ONE movement model, hardcoded in PointerLockControls: fly, WASD,
// scroll for speed. A game could not have a walker, could not jump and could not read
// or write its own speed. These five nodes expose it — and the parity contract is the
// whole design: with NO charcontroller node anywhere, `charControl` stays null and
// PointerLockControls runs the code it always ran, untouched.
//
// NOTHING HERE GOES ON THE WIRE, and each node has its own reason.
//   charcontroller  the DOCUMENT already replicated, so every peer declares the same
//                   controller from the same graph. The controller then drives THAT
//                   peer's own camera, which is per-peer by nature.
//   possessnode     possess() is reached from a replicated trigger STAMP, and its own
//                   movement already broadcasts plain `move`s — the K-D contract.
//   camerafollow    LOCAL, and deliberately so: the setcamera house rule. A peer's
//                   graph must never move another peer's camera, so each one reacts to
//                   the shared trigger itself and the views converge with no message.
//   movespeed       a local speed override; the trigger that wrote it replicated.
//   moveinput       every peer reads its OWN keys (see the value case).

/** stamp-edge memory for the character ACTION nodes, keyed `nodeId|handle` — one per
 * handle, because Possess Object's trigger and release are independent edges on the
 * same node @type {Map<string, number>} */
const charActed = new Map();
/** the several-controllers warning is explained ONCE, not once a frame */
let charMultipleWarned = false;
/** NODE-01 part A: one ActLocals object, refilled per action node (a `trigger.act` reads it and never keeps it) @type {import('./nodes/registry.js').ActLocals} */
const actLocals = { data: null, fired: () => false, time: 0, ctx: null };

/**
 * The object a character action acts on: an explicit `target` input first, then an
 * Object Selector this node feeds, then the owner of an object graph (H1's implicit
 * rule). Same precedence as the physics actions.
 * @param {any} node @param {any} data @returns {string | null}
 */
function charTargetOf(node, data) {
	if (typeof data?.target === 'string' && data.target && data.target !== '-None-') return data.target;
	for (const edge of edges) {
		if (edge.source !== node.id) continue;
		const uuid = targetUuidOf(edge);
		if (uuid) return uuid;
	}
	return implicitOwnerOf(node);
}

/**
 * 36-fb-code (F5): run the Character Controller's "Player" code and fold its answer over the
 * card's settings. `input` is THIS peer's keys (moveinput's axes + jump/sprint/crouch).
 * @template {Record<string, any>} T @param {any} node @param {T} settings @param {number} time @returns {T}
 */
function playerCodeSettings(node, settings, time) {
	const codes = inputRuntimeRef ? inputRuntimeRef.getInput().codes : new Set();
	const input = {
		x: (codes.has('KeyD') ? 1 : 0) - (codes.has('KeyA') ? 1 : 0),
		z: (codes.has('KeyW') ? 1 : 0) - (codes.has('KeyS') ? 1 : 0),
		jump: codes.has('Space'),
		sprint: codes.has('ShiftLeft') || codes.has('ShiftRight'),
		crouch: codes.has('ControlLeft') || codes.has('ControlRight')
	};
	const returned = runPlayerScript(node.id, String(node.data?.code ?? ''), { ...settings }, input, time);
	const merged = mergePlayerResult(settings, returned);
	reportScriptProblems(node.id, merged.problems);
	return /** @type {T} */ (merged.settings);
}

/** 78-int (1.64) held the F11 default walker back (on rapier's character controller it rested 1-3 cm off the floor and
 * at times under it). walker-feet-above-ground (1.96): the walker's feet now stand on the ground (charController's rest
 * gap) and the default walker is ON for a scene whose `play.walker` is set — every new scene; a scene saved before
 * keeps 1.63's eye-height pin (scenePhysics NEW_SCENE_PHYSICS) */
/** 78 F11: the default walker's settings — a standing person, the built-in speed */
const DEFAULT_WALKER = Object.freeze({ mode: /** @type {'walk'} */ ('walk'), speed: DEFAULT_FLY_SPEED, jumpHeight: 1.1, gravity: true });
/** the play camera's base group height (Player.svelte): play.eyeHeight is LOCAL to it */
const PLAY_BASE_Y = 0.9;

/**
 * 78 F11: WALK MODE WITHOUT A CHARACTER CONTROLLER NODE GETS ONE. While THIS peer plays on its own
 * physics world (the run it steps — an all-static level starts one on Play) and the scene walks
 * (flying is off, the 37 R24 default), the player is the walker — gravity, a jump, standing on
 * boxes and climbing steps — instead of the eye-height pin that stood on the flat ground plane.
 * Everything else keeps the old path byte-for-byte: no world here (a joiner, the editor), a
 * scene that flies, a module that publishes its own play contract (the dungeon walks its raster).
 * `sourceNodeId: 'default'` marks it. @returns {any}
 */
function defaultWalker() {
	if (get(isLocked) !== true || !playSettingsRef || !physicsRef?.isInitiator?.()) return null;
	/** @type {any} */
	const scene = get(globalScene);
	if (!scene) return null;
	try {
		if (playSettingsRef.playPublishers(scene).length) return null;
		const play = playSettingsRef.resolvePlaySettings(scene);
		if (!play.grounded || !play.walker) return null;
		const eye = Number(play.eyeHeight);
		return { ...DEFAULT_WALKER, eyeHeight: (Number.isFinite(eye) ? eye : 0.8) + PLAY_BASE_Y, sourceNodeId: 'default' };
	} catch {
		return null;
	}
}

/** @param {number} time @param {any} ctx */
function updateCharNodes(time, ctx) {
	// 1. THE DECLARATION. charcontroller is not an action and has no trigger: it is
	// simply PRESENT, so it is read every tick and written only on change (setCharControl
	// owns that comparison — a per-tick store write would be 60 notifications a second
	// to a threlte task and a subscribed component).
	const declarations = idx().ofType('charcontroller');
	if (!declarations.length) {
		// 78 F11: walking with no controller node gets the DEFAULT walker (see defaultWalker)
		setCharControl(defaultWalker());
		charMultipleWarned = false;
	} else {
		// which one wins has to be DECIDED THE SAME WAY ON EVERY PEER or two players get
		// different movement from one scene. Node order inside a graph document is the
		// order the author created them (and the order `nodecreate` replicated them), so
		// the LAST one is the newest; sorting by graph id first makes the cross-graph case
		// deterministic too, since Object.keys order is per-peer insertion order.
		// Array.sort is stable, so within one graph the authored order survives.
		const sorted = [...declarations].sort((/** @type {any} */ a, /** @type {any} */ b) =>
			String(a.__graph ?? '').localeCompare(String(b.__graph ?? ''))
		);
		const winner = sorted[sorted.length - 1];
		if (declarations.length > 1 && !charMultipleWarned) {
			charMultipleWarned = true;
			showToast(
				declarations.length +
					' Character Controller nodes are in this scene. The last one wins. Delete the others.'
			);
		}
		const d = resolveInputs(winner, nodes, edges, time, ctx);
		/** @type {{mode: 'fly' | 'walk', speed: number, jumpHeight: number, eyeHeight: number, gravity: boolean}} */
		let settings = {
			// drive (the kart) is a walker that steers: every "is it walking" reader stays true for it
			mode: d.mode === 'walk' || d.mode === 'drive' ? 'walk' : 'fly',
			speed: num(d.speed ?? DEFAULT_FLY_SPEED),
			jumpHeight: num(d.jumpHeight ?? 1.2),
			eyeHeight: num(d.eyeHeight ?? 1.7),
			gravity: d.gravity !== false
		};
		// 36-fb-code (F5): the Player's own code, when the author saved some. It runs on EVERY
		// peer for THAT peer's own keys (the controller drives each peer's own camera, so the
		// keys are local by nature — the moveinput rule). No code = the 21-E6 path, untouched.
		if (builtinCodeActive(winner)) settings = playerCodeSettings(winner, settings, time);
		else clearScriptError(winner.id);
		// 92-input GC4: the camera this controller asks for (null = first person, every scene before it)
		const view = playViewSettings(d);
		const drive = d.mode === 'drive' && settings.mode === 'walk' ? kartConfig(d) : null;
		// glide (a bird) is a flier with its own rules (lib/flight, lazy): VR and older readers see a flier
		const glide = d.mode === 'glide' && settings.mode === 'fly' ? glideFields(d) : null;
		// the object the player looks like while it glides (flight/bird.js draws a copy of it)
		const bird = glide && charTargetOf(winner, d);
		if (bird) glide.target = bird;
		setCharControl({ ...settings, sourceNodeId: winner.id, ...(drive ? { drive } : {}), ...(glide ? { glide } : {}), ...(view ? { view } : {}) });
	}

	// 2. THE ACTIONS, each on a fresh stamp for its OWN handle
	/**
	 * Did THIS handle just receive a fresh pulse? Per handle, because Possess Object's
	 * trigger and release are independent edges on one node.
	 *
	 * A stamp that PREDATES the node is refused through the SHARED `staleTrigger` rule at
	 * the top of this file — the same one the game and physics action families use, since
	 * all three ask the identical question. Measured here first: swapping a Possess graph
	 * for a Camera Follow graph started the chase cam before anything was pressed.
	 * @param {any} node @param {string} handle @returns {boolean}
	 */
	const fired = (node, handle) => {
		const stamp = handleStamp(node, handle, ctx);
		if (stamp === null) return false;
		const key = node.id + '|' + handle;
		if (charActed.get(key) === stamp) return false;
		charActed.set(key, stamp);
		return !staleTrigger(node, stamp);
	};
	const seen = new Set();
	/** @type {any} */ let actNode = null;
	const firedHere = (/** @type {string} */ handle) => fired(actNode, handle);
	for (const node of idx().where('charAct', (type) => !!nodeTriggerOf(type)?.act)) {
		// NODE-01 part A: an action node's turn lives on its definition (`trigger.act`, families/character.js)
		const act = nodeTriggerOf(node.type)?.act;
		if (!act) continue;
		seen.add(node.id);
		seeActionNode(node, time);
		actLocals.data = resolveInputs(node, nodes, edges, time, ctx);
		actNode = node;
		actLocals.fired = firedHere;
		actLocals.time = time;
		actLocals.ctx = ctx;
		act(node, actLocals, RT);
	}
	// forget nodes that no longer exist, so a rebuilt node starts fresh — and takes a
	// NEW first-seen cutoff with it, which is what makes the refusal above hold for a
	// node id that comes back
	for (const key of [...charActed.keys()])
		if (!seen.has(key.slice(0, key.lastIndexOf('|')))) charActed.delete(key);
}

// --- 21-E4: the logic nodes' shared derivation --------------------------------
// Latch / Delay / Sequence / Once turn pulses into state and into other pulses.
// TWO OF THEM ARE PURE: a Delay's or a Sequence step's moment is `input stamp +
// offset`, which every peer computes from the ONE replicated stamp on its own
// clock - so nothing is scheduled, nothing is stored and nothing new goes on the
// wire. The other two keep a scrap of state a stamp cannot express (a Latch
// toggle's PARITY, a Once's FIRST stamp) and take the counter precedent instead:
// maintained in applyNodeTrigger, which every peer runs from the same stamp.

/** node types whose output stamp is DERIVED rather than logged (NODE-01 part D: `schedule` on the definition) @type {string[]} */
const SCHEDULED_TYPES = coreScheduledTypes();
/** sound-nodes-a: scheduled nodes whose moment comes off the shared transport grid, not a trigger (`schedule.beat`) */
const BEAT_SOURCE_TYPES = coreScheduledTypes(true);
/** the one unnamed output handle of a scheduled node without step handles */
const ONE_HANDLE = [null];
/** a scheduled node's output handles: its own steps (Sequence), else the one unnamed output @param {string} type */
const scheduleHandles = (type) => nodeScheduleOf(type)?.steps ?? ONE_HANDLE;

/**
 * The effective stamp behind one edge's SOURCE: a derived fire time for a
 * scheduled node, the plain trigger log for everything else. `seen` cuts a chain
 * that loops back on itself (Delay -> Delay -> Delay is legal and useful).
 * @param {any} edge @param {any} ctx @param {Set<string>} seen @returns {number|null}
 */
function stampOfSource(edge, ctx, seen) {
	const source = nodeById(nodes, edge.source);
	if (source && SCHEDULED_TYPES.includes(source.type))
		return scheduledFireAt(source, edge.sourceHandle, ctx, seen);
	// 36 (U10): a NAMED event output keeps its own log entry, `<node>#<output>` (a behaviour's
	// `this.emit('holeSunk')`) — several events on one node, each its own stamp
	if (edge.sourceHandle && source?.type === 'behaviour') return ctx?.triggers?.[edge.source + '#' + edge.sourceHandle]?.lastT ?? null;
	// 102b-papercuts: a Script node's EVENT output is its own entry too (updateScriptEvents)
	if (edge.sourceHandle && source?.type === 'script') return ctx?.triggers?.[edge.source + '#' + edge.sourceHandle]?.lastT ?? null;
	// 78 F3: a Toggle Animation's opened / closed are its own entries too (derived on every peer)
	if (source?.type === 'toggleanim') return edge.sourceHandle === 'opened' || edge.sourceHandle === 'closed' ? (ctx?.triggers?.[edge.source + '#' + edge.sourceHandle]?.lastT ?? null) : null;
	return ctx?.triggers?.[edge.source]?.lastT ?? null;
}

/**
 * The newest stamp arriving on ONE NAMED input handle. `set`/`reset`/`toggle`/
 * `cancel` each need their own answer, which is why this sits beside
 * triggerStampFor - that one deliberately folds every trigger-ish handle into a
 * single number.
 * @param {any} node @param {string} handle @param {any} ctx @param {Set<string>} [seen]
 * @returns {number|null}
 */
function handleStamp(node, handle, ctx, seen = new Set()) {
	if (!ctx?.triggers || !node) return null;
	let newest = null;
	// 33 G1: the indexed edges INTO the node — a scan of every edge per call was the Stars
	// Room's top app frame on a phone profile (24 latches x 3 handles x ~700 edges a tick)
	for (const edge of edgesInto(edges, node.id)) {
		if ((edge.targetHandle ?? null) !== handle) continue;
		const stamp = stampOfSource(edge, ctx, seen);
		if (typeof stamp === 'number' && (newest === null || stampAfter(stamp, newest))) newest = stamp;
	}
	return newest;
}

/**
 * When a scheduled node's output pulse FIRES - and null until that moment has
 * actually passed.
 *
 * The second half is load-bearing rather than a nicety. Every consumer of an
 * event acts on a STAMP EDGE (`gameActed.get(id) === stamp`), comparing stamps
 * and not times, so handing out `stamp + seconds` up front would make a Delay
 * fire its consumer INSTANTLY and look delayed only on the card.
 * @param {any} node @param {string|null|undefined} handle @param {any} ctx @param {Set<string>} [seen]
 * @returns {number|null}
 */
function scheduledFireAt(node, handle, ctx, seen = new Set()) {
	if (!node || seen.has(node.id)) return null;
	seen.add(node.id);
	const at = scheduledMoment(node, handle, ctx, seen);
	seen.delete(node.id);
	return at !== null && at <= logicNow() ? at : null;
}

/** @param {any} node @param {string|null|undefined} handle @param {any} ctx @param {Set<string>} seen */
function scheduledMoment(node, handle, ctx, seen) {
	if (BEAT_SOURCE_TYPES.includes(node.type)) return beatSourceMoment(node, logicNow(), 0);
	const inT = handleStamp(node, 'trigger', ctx, seen);
	if (inT === null) return null;
	// NODE-01 part D: the moment off the trigger's stamp lives on the definition (`schedule.at`, families/logic.js)
	return nodeScheduleOf(node.type)?.at?.(node, handle, inT, ctx, seen, RT) ?? null;
}

/** The 0/1 window of an event moment - the onclick pulse formula, over a stamp
 * that may be derived. @param {number|null} at @param {number} time @param {number} pulse */
function pulseAt(at, time, pulse) {
	if (at === null) return 0;
	const dt = time - at;
	return dt >= 0 && dt < pulse ? 1 : 0;
}

// ---- sound-nodes-a: the transport grid as stamps ------------------------------------------------
// On Beat and Euclidean Rhythm are SCHEDULED nodes with no trigger: their moment is the newest beat
// of their grid, read off the shared transport document (bpm, startedAt) and the synced clock, so
// every peer derives the same stamp and nothing is sent. A stamp is seconds into the UTC day (the
// tick clock); its wall time is the day base plus the stamp, the Note Trigger dating rule.

/** the current UTC day's base, wall ms */
function dayBaseMs() {
	return Math.floor(sessionNow() / 86400000) * 86400000;
}

/** A flow stamp's wall time, ms. @param {number} stamp */
function stampWall(stamp) {
	return dayBaseMs() + stamp * 1000;
}

/** the transport document, or null before the music clock loaded */
function transportDoc() {
	return musicClockRef ? get(musicClockRef.transport) : null;
}

/**
 * A beat source's moment as a stamp. `ahead` 0: the newest grid beat at or before `nowT` (null
 * before the first, while stopped, or when that beat belongs to the run before a tempo change).
 * `ahead` > 0 (seconds): the NEXT grid beat, if it falls inside that window; Note Trigger hands it
 * to the audio clock early, which is what makes the note land on the beat to the sample. Unsynced
 * graphs (a local clock) have no shared grid and answer null.
 * @param {any} node @param {number} nowT @param {number} ahead
 */
function beatSourceMoment(node, nowT, ahead) {
	if (!synced) return null;
	// the storm has its own schedule, off the same clock and never sent (On Lightning)
	if (nodeScheduleOf(node.type)?.beat === 'storm') {
		const at = stormMoment(node.data ?? {}, dayBaseMs() / 1000 + nowT, ahead);
		return at === null ? null : at - dayBaseMs() / 1000;
	}
	const state = transportDoc();
	if (!state?.playing) return null;
	const base = dayBaseMs();
	const nowWall = base + nowT * 1000;
	const beat = beatAtWall(state, nowWall);
	if (beat === null) return null;
	const d = node.data ?? {};
	const euclidean = nodeScheduleOf(node.type)?.beat === 'euclid'; // NODE-01 part D: Euclid's hits, else On Beat's grid
	const b = ahead > 0
		? euclidean ? nextEuclidBeat(beat, euclidSpec(d)) : nextGridBeat(beat, onBeatGrid(d))
		: euclidean ? lastEuclidBeat(beat, euclidSpec(d)) : lastGridBeat(beat, onBeatGrid(d));
	if (b === null) return null;
	const wall = wallAtBeat(state, b);
	if (ahead > 0 ? wall <= nowWall || wall > nowWall + ahead * 1000 : wall > nowWall) return null;
	if (wall < runAnchor(state) - 0.5) return null;
	return (wall - base) / 1000;
}

/** The next beat-source stamp wired into a node's `trigger`, inside `ahead` seconds of now (the
 * soonest, with several fanned in), or null. @param {string} nodeId @param {number} ahead */
function upcomingBeatStamp(nodeId, ahead) {
	let soonest = null;
	for (const edge of edgesInto(edges, nodeId)) {
		if (edge.targetHandle && edge.targetHandle !== 'trigger') continue;
		const source = nodeById(nodes, edge.source);
		if (!source || !BEAT_SOURCE_TYPES.includes(source.type)) continue;
		const at = beatSourceMoment(source, logicNow(), ahead);
		if (at !== null && (soonest === null || at < soonest)) soonest = at;
	}
	return soonest;
}

/** Note Trigger's snap: the stamp moved forward to the next grid point of `snap` ('1/16', '1/8',
 * 'beat', 'bar'), or unchanged when off, stopped or unsynced. @param {number} stamp @param {string} snap */
function snapStamp(stamp, snap) {
	const state = transportDoc();
	if (!synced || !state?.playing || !snap || snap === 'off') return stamp;
	const base = dayBaseMs();
	const beat = beatAtWall(state, base + stamp * 1000);
	if (beat === null || beat < 0) return stamp;
	return (wallAtBeat(state, snapBeat(beat, snap)) - base) / 1000;
}

/** The transport beat at a flow time (0 while stopped): the pattern nodes step on it.
 * @param {number} time */
function transportBeatAt(time) {
	const state = transportDoc();
	if (!state?.playing) return 0;
	const beat = beatAtWall(state, synced ? stampWall(time) : sessionNow());
	return beat === null ? 0 : Math.max(0, beat);
}

/** One wired input's value at another moment (a note read at its own beat, not at this frame);
 * undefined when the handle is not wired. @param {string} nodeId @param {string} handle
 * @param {number} time @param {any} ctx */
function inputAt(nodeId, handle, time, ctx) {
	const edge = edgesInto(edges, nodeId).find((e) => e.targetHandle === handle);
	if (!edge) return undefined;
	const source = nodeById(nodes, edge.source);
	if (!source) return undefined;
	return unwrapHandle(evalNode(source, nodes, edges, time, new Set([nodeId]), ctx), edge);
}

/** derived moments already pushed, keyed `nodeId|handle` (48 D1: the paused view dedupes in its
 * own copy, handed to updateDerivedPulses, so a moment the view steps through is never deduped live)
 * @type {Map<string, number>} */
const scheduledFired = new Map();

/** A Once's moment is the stamp applyNodeTrigger FROZE on it - null while it is
 * still armed, or after a rearm deleted the entry. @param {any} node @param {any} ctx */
function onceMoment(node, ctx) {
	const entry = ctx?.triggers?.[node.id];
	if (!entry || entry.count !== 1 || typeof entry.lastT !== 'number') return null;
	// 21-F2: a round bump retires the moment exactly like a rearm does, so the derived
	// push is re-armed rather than deduped against last round's fire. This is the PULL
	// rule (Infinity counts as stale) even though it FEEDS the push half, and on purpose:
	// it derives "does this Once have a live moment", and the dedupe map below is LOCAL —
	// a late joiner's `scheduledFired` starts empty, so answering with a stale-round stamp
	// under Infinity would fire the Once's downstream push once on arrival in menu, a
	// desync. Null is fail-safe: a moment withheld in menu simply never fires
	// (updateDerivedPulses deletes the dedupe key and does nothing, tick after tick), and
	// a new round's finite cutoff re-arms it through applyNodeTrigger's own branch.
	return roundStale(node, entry.lastT) ? null : entry.lastT;
}

/**
 * 21-E4: hand a Delay's / a Sequence step's / a Once's own moment to the PUSH half
 * of the event system.
 *
 * The consumers of an event fall into two camps, and this is the seam between
 * them. Some PULL - triggerStampFor, and any value input reading the pulse - and a
 * derived moment reaches those for free. The rest are PUSH: a Counter's count, a
 * Latch's toggle parity and a Once's freeze all happen INSIDE applyNodeTrigger,
 * because none of them is derivable from a log that keeps one stamp per node.
 * Leaving the derivation to the pullers alone makes `delay -> counter` and
 * `once -> counter` - both obvious things to author - SILENT no-ops, which is the
 * worst outcome on offer. (Both were: the suite caught the Once half, because
 * applyNodeTrigger walks the edges of the node that FIRED and a Once firing is a
 * side effect of its own trigger's walk, not a walk of its own.)
 *
 * `replicate: false` is the whole determinism story: every peer computes the same
 * moment from the same already-replicated input stamp, so broadcasting it would
 * count the pulse once per peer (the animfinished / ongamestate precedent). The
 * map is local, holds one number per handle and is rebuilt from the graph, so a
 * late joiner needs nothing out of it.
 * @param {any} ctx @param {Map<string, number>} [fired] the dedupe map (the paused view passes its own)
 */
function updateDerivedPulses(ctx, fired = scheduledFired) {
	for (const node of idx().where('derived', (type) => type === 'once' || SCHEDULED_TYPES.includes(type))) {
		const scheduled = SCHEDULED_TYPES.includes(node.type);
		if (!scheduled && node.type !== 'once') continue;
		const handles = scheduleHandles(node.type);
		for (const handle of handles) {
			const key = node.id + '|' + (handle ?? '');
			const at = scheduled ? scheduledFireAt(node, handle, ctx) : onceMoment(node, ctx);
			// a cancel, a rearm, or a trigger that has not come round again retires the
			// moment - so firing later happens afresh instead of being deduped forever
			if (at === null) {
				fired.delete(key);
				continue;
			}
			if (fired.get(key) === at) continue;
			fired.set(key, at);
			// DEVX #18: THE ONE PLACE A RESTORED LOG COULD DESYNC THE NUMBERS. This map is
			// LOCAL and starts empty, so a joiner holding restored history derives every
			// past moment as brand new and PUSHES it — bumping a downstream Counter that
			// already carries that bump in its own restored entry, and flipping a Latch's
			// parity. Seeding the dedupe key (above) and refusing to push is exactly "we
			// consider this already fired", which on the host it was.
			//
			// A moment still in the FUTURE is deliberately not refused: a Delay that was
			// pending when we joined completes for us too, which is the behaviour a peer
			// arriving mid-respawn should see.
			if (historicTrigger(at)) continue;
			applyNodeTrigger(node.id, at, false, handle);
		}
	}
	for (const key of [...fired.keys()])
		if (!nodeById(nodes, key.slice(0, key.lastIndexOf('|'))))
			fired.delete(key);
}

/** 102b-papercuts: the last truthiness of each Script event output, keyed `<node>#<output>`. LOCAL:
 * every peer runs the same pure code against the same replicated inputs and clock. @type {Map<string, boolean>} */
const scriptEventLevels = new Map();

/** a code node's resolved output list -> its event outputs (the resolver keeps one list per text and never edits it)
 * @type {WeakMap<any[], any[]>} */
const eventOutputs = new WeakMap();
const isEventOutput = (/** @type {any} */ o) => o.type === 'event';
/** @param {any} data a Script node's data @returns {any[]} */
function eventOutputsOf(data) {
	const cn = codeNode(data);
	if (!cn) return scriptOutputs(data).filter(isEventOutput); // declared on the data, which may be edited in place
	if (cn.kind !== 'value') return NO_EDGES;
	let events = eventOutputs.get(cn.outputs);
	if (!events) eventOutputs.set(cn.outputs, (events = cn.outputs.filter(isEventOutput)));
	return events;
}

/** how long after an input pulse a script event still takes that pulse's stamp (a slow tick, a late peer) */
const SCRIPT_EVENT_ADOPT_S = 2;

/**
 * gaps-logic-nodes: WHEN a script event output fired. Each peer finds the edge on its own tick, so the tick
 * time differs from peer to peer, and a shared Set Variable "add" behind it (its request id is node + stamp)
 * counted once per peer. When a pulse on one of the node's inputs caused the edge (Objectives' last step,
 * a pickup's take), the event takes that pulse's stamp: a replicated number, the same everywhere (the Delay
 * rule: a derived stamp). Only a stamp newer than this output's last one and at most a moment old is
 * taken; an edge that came from a value or from the clock keeps the tick time, as before.
 * @param {any} node @param {string} key @param {number} time @param {any} ctx @returns {number}
 */
function scriptEventMoment(node, key, time, ctx) {
	if (!ctx?.triggers) return time;
	let newest = null;
	for (const edge of edgesInto(edges, node.id)) {
		const stamp = stampOfSource(edge, ctx, new Set());
		if (typeof stamp === 'number' && (newest === null || stampAfter(stamp, newest))) newest = stamp;
	}
	if (newest === null || newest > time || time - newest > SCRIPT_EVENT_ADOPT_S) return time;
	const last = ctx.triggers[key]?.lastT;
	return typeof last === 'number' && newest <= last ? time : newest;
}

/**
 * 102b-papercuts (scout row 18, "a script cannot fire an event"): a Script node with an output of
 * type `event` fires it when the value its code returns for that output turns true. The pulse is
 * stamped as `<node>#<output>` (the behaviour emit shape, so stampOfSource and the PUSH walk in
 * nextTriggerLog already know it) with `replicate: false` — the Delay / Once rule: the code is a
 * pure function of replicated inputs and the synced clock, so each peer sees the same edge and a
 * broadcast would count it once per peer. The FIRST reading only seeds (a joiner, or a load, must
 * not fire an event that is merely already true). Costs nothing while no script declares one.
 * @param {number} time @param {any} ctx
 */
function updateScriptEvents(time, ctx) {
	let any = false;
	for (const node of idx().ofType('script')) {
		// a library instance declares its outputs in the module text, not on its data (TEMP-24: std/timer `done`)
		if (node.type !== 'script' || !(Array.isArray(node.data?.outputs) || typeof node.data?.use === 'string' || typeof node.data?.code === 'string')) continue;
		const events = eventOutputsOf(node.data);
		if (!events.length) continue;
		any = true;
		const value = /** @type {any} */ (evalNode(node, nodes, edges, time, new Set(), ctx));
		const handles = value && typeof value === 'object' ? value.__handles : null;
		for (const o of events) {
			const key = node.id + '#' + o.name;
			const level = !!handles?.[o.name];
			const prev = scriptEventLevels.get(key);
			scriptEventLevels.set(key, level);
			if (prev === false && level) applyNodeTrigger(key, scriptEventMoment(node, key, time, ctx), false);
		}
	}
	if (!any && !scriptEventLevels.size) return;
	for (const key of [...scriptEventLevels.keys()]) {
		const id = key.slice(0, key.indexOf('#'));
		if (!nodeById(nodes, id)) scriptEventLevels.delete(key);
	}
}

/** The shared timestamp of whatever event is wired into this node's `trigger`
 * (the newest, with several sources fanned in). `alias` = a second handle name that counts as
 * the trigger (HUD Timer's `start`). @param {string} nodeId @param {any} ctx @param {string} [alias] */
function triggerStampFor(nodeId, ctx, alias = '') {
	if (!ctx?.triggers) return null;
	let newest = null;
	for (const edge of edgesInto(edges, nodeId)) {
		if (edge.targetHandle && edge.targetHandle !== 'trigger' && edge.targetHandle !== alias) continue;
		// 21-E4: a Delay/Sequence source has NO entry in the trigger log - its stamp is
		// derived - so reading the log directly here left those nodes unable to drive
		// anything that acts on a trigger edge (hudscreen, setgamestate, playanim).
		const stamp = stampOfSource(edge, ctx, new Set());
		if (typeof stamp === 'number' && (newest === null || stampAfter(stamp, newest))) newest = stamp;
	}
	return newest;
}

/** mac-ui-leads-1: each effect-driven object's visibility at the END of the last tick (uuid -> bool).
 * An effect rewrites `visible` every frame (restore, then apply), so only a change between two tick
 * ENDS is a real flip; that, and only that, tells the object list (noteVisibility). @type {Map<string, boolean>} */
const shownLastTick = new Map();
/** @param {string} uuid @param {boolean} shown */
function noteShown(uuid, shown) {
	const prev = shownLastTick.get(uuid);
	shownLastTick.set(uuid, shown);
	// first sighting: the list drew the object as it was before the effect took it; only a hide is news
	if (prev === undefined ? shown === false : prev !== shown) noteVisibility();
}

/** @param {any} object @param {any} base */
function restoreBase(object, base) {
	object.position.fromArray(base.pos);
	object.rotation.set(base.rot[0], base.rot[1], base.rot[2]);
	object.scale.fromArray(base.scale);
	object.visible = base.visible;
	// serializers (toJSON/GLTFExporter) read object.matrix directly — without
	// this they'd bake the matrix the last RENDER composed, not the base (88)
	object.updateMatrix();
}

// Resolve which scene object a node graph edge targets:
// animation/color source -> objectselector node with a selected scene object
/** @param {any} edge */
function targetUuidOf(edge) {
	const target = nodeById(nodes, edge.target);
	if (target?.type !== 'objectselector') return null;
	// 102b-flows: a many-target selector answers a ONE-object question with its first member
	// (a character action, a single-object consumer); the effect pairs fan out via targetUuidsOf
	if (isManySelector(target.data)) return selectorTargets(target)[0] ?? null;
	const selected = target.data?.selected;
	if (!selected || selected === '-None-') return null;
	// per-object mute from the object list context menu
	if (muted.includes(selected)) return null;
	return selected;
}

// ---- 102b-flows: ONE FLOW, MANY OBJECTS ---------------------------------------------------------
// An Object Selector may pick a SET (by tag, group or name pattern — selectorCore.js). An effect
// wired into it acts on every member (targetUuidsOf, used by every pair collection below); a
// trigger wired into it fires for any member (selectorHas, inside reachesObjectSelector) and
// records WHICH member fired (noteFired), for the Fired Object node and the selector's own value.
// A selector without `pick` takes none of these paths: one test of `data.pick` and the old code.

/** @type {readonly string[]} */
const NO_TARGETS = Object.freeze([]);
/** bumped once per runTick: a set is resolved at most once per tick per question */
let selectorEpoch = 0;
/** selectorKey -> the resolved set @type {Map<string, {epoch: number, at: number, list: string[], set: Set<string>}>} */
const selectorMemo = new Map();

/** a many-target selector's set, memoised per tick (and for 250 ms between ticks) @param {any} selector */
function manyTargetsOf(selector) {
	const key = selectorKey(selector.data);
	const at = performance.now();
	let hit = selectorMemo.get(key);
	if (!hit || hit.epoch !== selectorEpoch || at - hit.at > 250) {
		// null = the resolver chunk is still loading: an empty set for now, and not memoised
		const list = resolveTargets(selector.data, sceneObjects);
		if (!list) return { list: /** @type {string[]} */ ([]), set: new Set() };
		if (selectorMemo.size > 256) selectorMemo.clear();
		hit = { epoch: selectorEpoch, at, list, set: new Set(list) };
		selectorMemo.set(key, hit);
	}
	return hit;
}

/** every object a selector names (muted ones left out): one for a plain selector @param {any} selector @returns {readonly string[]} */
function selectorTargets(selector) {
	if (selector?.type !== 'objectselector') return NO_TARGETS;
	if (!isManySelector(selector.data)) {
		const s = selector.data?.selected;
		return s && s !== '-None-' && !muted.includes(s) ? [s] : NO_TARGETS;
	}
	const { list } = manyTargetsOf(selector);
	return muted.length ? list.filter((u) => !muted.includes(u)) : list;
}

/** the objects an edge into an Object Selector targets (the fan-out of targetUuidOf) @param {any} edge @returns {readonly string[]} */
function targetUuidsOf(edge) {
	const target = nodeById(nodes, edge.target);
	if (target?.type !== 'objectselector') return NO_TARGETS;
	if (!isManySelector(target.data)) {
		const one = targetUuidOf(edge);
		return one ? [one] : NO_TARGETS;
	}
	return selectorTargets(target);
}

/** does this selector name `uuid`? (a plain one: exactly its `selected`, the old test) @param {any} selector @param {string} uuid */
function selectorHas(selector, uuid) {
	if (!isManySelector(selector?.data)) return selector?.data?.selected === uuid;
	return manyTargetsOf(selector).set.has(uuid);
}

/** sensor node id -> the watched object that fired it last @type {Map<string, string>} */
const firedObjects = new Map();
/** many-target selector id -> the member that fired a trigger into it last @type {Map<string, string>} */
const selectorFiredBy = new Map();
/** the fire being made right now, so applyNodeTrigger / fireContact carry it on the wire */
let freshFired = /** @type {{id: string, uuid: string} | null} */ (null);

/** the many-target selectors a trigger reaches (walking forward, as reachesObjectSelector does) @param {string} startId @returns {string[]} */
function manySelectorsReached(startId) {
	return idx().selectorsPast(startId).filter((s) => isManySelector(s.data)).map((s) => s.id);
}

/** is anything listening for WHICH object fired this trigger? (else nothing is recorded or sent) @param {string} nodeId */
function firedWanted(nodeId) {
	for (const edge of idx().wiresOut(nodeId)) if (nodeById(nodes, edge.target)?.type === 'firedobject') return true;
	return manySelectorsReached(nodeId).length > 0;
}

/** record which watched object fired `nodeId` (a local fire or a received `obj`) @param {string} nodeId @param {string} uuid */
function recordFired(nodeId, uuid) {
	firedObjects.set(nodeId, uuid);
	for (const id of manySelectorsReached(nodeId)) selectorFiredBy.set(id, uuid);
}

/** a sensor is about to fire for `uuid`: remember it when someone asks, and mark it for the wire @param {any} node @param {string} uuid */
function noteFired(node, uuid) {
	freshFired = null;
	if (typeof uuid !== 'string' || !uuid || !firedWanted(node.id)) return;
	recordFired(node.id, uuid);
	freshFired = { id: node.id, uuid };
}

/** the object that fired a trigger node last (the Fired Object node; debug / tests) @param {string} nodeId */
export function firedObjectOf(nodeId) {
	return firedObjects.get(nodeId) ?? null;
}

/**
 * 102b-flows: the action pairs ONE edge into an Object Selector makes. The inputs resolve once per
 * edge (not once per member), and only when there is a target — exactly as before for a plain
 * selector, whose pair keeps its old shape. A set's members each carry `key` = node|uuid, so the
 * rising-edge maps hold one slot per member and every member acts on the same pulse.
 * @param {any[]} out @param {any} edge @param {any} source @param {() => any} data @param {Record<string, any>} [extra]
 */
function pushSelectorPairs(out, edge, source, data, extra) {
	const uuids = targetUuidsOf(edge);
	if (!uuids.length) return;
	const node = { ...source, data: data() };
	if (!isManySelector(nodeById(nodes, edge.target)?.data)) {
		out.push(extra ? { node, uuid: uuids[0], ...extra } : { node, uuid: uuids[0] });
		return;
	}
	for (const uuid of uuids) out.push({ node, uuid, key: source.id + '|' + uuid, ...extra });
}

/** 85b R10: the effect nodes that may name their object directly (`data.target`, an object uuid) — a
 * button drives a door with no Object Selector chain. Absent / '' = the old rules, byte-identical. */
export const DIRECT_TARGET_TYPES = new Set(coreTypesFlagged('directTarget')); // 85 N1-N5, I1-I3 join
/** @param {any} node @returns {string | null} */
function directTargetOf(node) {
	if (!DIRECT_TARGET_TYPES.has(node?.type)) return null;
	const t = node.data?.target;
	if (typeof t !== 'string' || !t || t === '-None-' || muted.includes(t)) return null;
	return t;
}

// H1: inside an OBJECT graph, an effect/source node that is NOT wired into any
// objectselector implicitly targets the graph's owner object. Explicit selector
// wiring always wins (lets an object graph drive other objects too).
/** @param {any} node @returns {string | null} the owner uuid or null */
function implicitOwnerOf(node) {
	// 85b R10: a Set Color / Visibility / Spin naming its own target drives THAT object, not the owner
	if (directTargetOf(node)) return null;
	const graph = node.__graph;
	if (!graph || graph === SCENE_GRAPH) return null;
	if (muted.includes(graph)) return null;
	if (node.__instanceFrom && muted.includes(node.__instanceFrom)) return null; // 92-correct: a muted template mutes its copies
	return idx().wiredToSelector().has(node.id) ? null : graph;
}

/**
 * 102b-papercuts (scout row 18): an EFFECT node with nothing to act on — a scene-graph node (an object graph
 * targets its owner) with no target of its own and no wire into an Object Selector that picks an object. Read
 * only for the card line (4 Hz, the one graph the node editor shows), so it may walk the edges.
 * @param {any} node @returns {boolean}
 */
function effectActsOnNothing(node) {
	if (!node || node.data?.muted) return false;
	const effect = animationTypes.includes(node.type) || !!moduleEffects[node.type] || (node.type === 'script' && !isScriptValue(node.data));
	if (!effect) return false;
	if (node.__graph && node.__graph !== SCENE_GRAPH) return false; // the owner is its object
	if (directTargetOf(node)) return false;
	return !edges.some((/** @type {any} */ e) => e.source === node.id && targetUuidOf(e));
}

function applyColors() {
	if (!sceneObjects) return;
	edges.forEach((edge) => {
		const source = nodeById(nodes, edge.source);
		if (!source) return;
		for (const uuid of targetUuidsOf(edge)) applyColorTo(source, uuid); // 102b-flows: every member of a set
	});
}

/** @param {any} source @param {string} uuid */
function applyColorTo(source, uuid) {
	// NODE-01 part A: a value source's direct apply lives on its definition (`drive`, families/input.js)
	const drive = nodeDriveOf(source.type);
	if (!drive) return;
	const object = sceneObjects.getObjectByProperty('uuid', uuid);
	if (!object) return;
	drive(source, object, baseState.get(uuid), RT);
}

/** Do the edges currently animate this object? @param {string} uuid */
export function isAnimatedTarget(uuid) {
	return baseState.has(uuid);
}

/**
 * Pause the animation of an object while the user drags it: the object is
 * put back at its logical base so the gizmo edits the base transform.
 * @param {string} uuid
 */
export function suspendAnimation(uuid) {
	if (!baseState.has(uuid) || suspended.has(uuid)) return;
	const object = sceneObjects?.getObjectByProperty('uuid', uuid);
	if (object) restoreBase(object, baseState.get(uuid));
	suspended.add(uuid);
}

/**
 * 107b-props: a hand-set VISIBILITY of an object a flow effect drives (an Inspector toggle, a set by path, a peer's
 * objectparams 'visible'): the base the effect restores every frame takes the new value, so the next tick does not
 * put it back. Only `visible`: re-capturing the whole base here would bake a frame of the animation into it.
 * @param {string} uuid @param {boolean} visible
 */
export function setBaseVisible(uuid, visible) {
	const base = baseState.get(uuid);
	if (base) base.visible = !!visible;
}

/** Resume after a drag: the object's current transform becomes the new base @param {string} uuid */
export function resumeAnimation(uuid) {
	if (!suspended.has(uuid)) return;
	suspended.delete(uuid);
	const object = sceneObjects?.getObjectByProperty('uuid', uuid);
	if (object && baseState.has(uuid)) baseState.set(uuid, captureBase(object));
}

/**
 * Park every animated object at its base pose while a serializer reads the
 * scene (peer full sync, GLTF save, autosave, session snapshot) — otherwise
 * the receiver/save bakes a mid-swing pose as its animation base and absolute
 * poses differ between peers by a constant offset (phase 88).
 * Returns an idempotent restore function; objects a gizmo drag already
 * suspended are left alone.
 */
export function parkAnimatedAtBase() {
	const poses = parkPosesAtBase();
	const rest = sharedPark();
	return Object.assign(
		() => {
			poses();
			rest();
		},
		{ poses }
	);
}

/** The pose half alone, for a reader of ONE object that takes its look as it is (an undo step, a prefab): everything
 * that moves by itself stands at its authored place until the returned function is called. */
export function parkPosesAtBase() {
	const flow = sharedPosePark();
	const clips = runPoseParks(); // the clips, the Timeline, constraints and swinging bones: they name what they hold (heldPoseNodes)
	return () => {
		flow(); // first: it takes the object as it stands for the new base
		clips();
	};
}

/** the objects the pose park holds right now @type {string[]} */
let posedUuids = [];

/** The objects `parkAnimatedAtBase` holds at their base pose. A reader that has copied those poses lets go of them
 * early with `restore.poses()`: an export takes many frames, and for all of them the moving things stood still at
 * their authored place, in the picture and for the physics (a platform jumped there and back under a player).
 * @returns {any[]} */
export function parkedPoseObjects() {
	return posedUuids.map((uuid) => sceneObjects?.getObjectByProperty('uuid', uuid)).filter(Boolean);
}

// its own depth: a save that starts after an early release parks the poses again
const sharedPosePark = outermostPark(() => {
	const parked = [...baseState.keys()].filter((uuid) => !suspended.has(uuid));
	const stood = parked.map((uuid) => {
		const object = sceneObjects?.getObjectByProperty('uuid', uuid);
		return object && baseState.has(uuid) ? { object, pose: captureBase(object) } : null;
	});
	parked.forEach(suspendAnimation);
	posedUuids = parked;
	return () => {
		posedUuids = [];
		parked.forEach(resumeAnimation);
		// back where they stood until the next tick poses them: a frame drawn before it showed everything at rest, in a
		// film too (the tick and the drawing are two loops)
		for (const s of stood) if (s?.object.parent) restoreBase(s.object, s.pose);
	};
});

// fix-autosave-stamp-2: outermost-only (parkHooks.outermostPark) — see there for why
const sharedPark = outermostPark(() => {
	// the mesh-edit WIREFRAME, which is a CHILD of the edited object and so
	// sits inside the tree every one of these serializers reads. A save taken with
	// a session open wrote it into the file as a permanent, un-updatable wireframe
	// (see editOverlays.js). Same reasoning as the pose parks above: one ritual, and
	// every serializer that already calls in here is covered.
	const unpark2 = parkEditOverlays(sceneObjects);
	// ...and any SHADER-DRIVEN material, which no save path can carry: GLTF drops a
	// custom shader outright and toJSON would write our injected material as if it
	// were the object's own. Same one-ritual reasoning as the parks above.
	const unpark3 = shaderRef?.parkShaderMaterials?.() ?? null;
	// 68: the sequencer's property tracks (and any later runtime) through one registry
	const unpark5 = runLookParks();
	return () => {
		unpark2();
		unpark3?.();
		unpark5();
	};
});

/** a step moved the object by hand: a stopped clip's stored pose goes with it (animationPreview.followHand) @param {string} uuid */
export const noteHandMove = (uuid) => handFollower?.(uuid);
/** @type {((uuid: string) => void) | null} */
let handFollower = null;
/** @param {(uuid: string) => void} fn */
export function registerHandFollower(fn) {
	handFollower = fn;
}

/**
 * An external move (remote peer, undo, align-to-ground) just wrote the intended
 * transform directly to the object — adopt it as the new animation base instead
 * of overwriting it on the next tick.
 * @param {string} uuid
 */
export function notifyExternalMove(uuid) {
	noteHandMove(uuid);
	if (!baseState.has(uuid) || suspended.has(uuid)) return;
	const object = sceneObjects?.getObjectByProperty('uuid', uuid);
	// `visible` stays the base's: a node that hides the object now is no wish of whoever moved it (setBaseVisible is)
	if (object) baseState.set(uuid, { ...captureBase(object), visible: baseState.get(uuid).visible });
}

/**
 * mcp-fix: the authored pose under a running animation, for a reader that must not mistake a frame of the animation for
 * what was built (list_scene). Null when nothing animates it, or when somebody else owns the pose (a drag, a ride, a
 * dynamic body: then the live pose IS the truth). A clip's base comes second: a flow effect's base is what is restored.
 * @param {string} uuid @returns {{pos: number[], rot: number[], scale: number[], visible?: boolean} | null}
 */
export function animatedBaseOf(uuid) {
	if (suspended.has(uuid)) return null;
	return baseState.get(uuid) ?? animRef?.authoredBaseOf?.(uuid) ?? null;
}

/** 111 deform-motion: objects a Set form node moved this run; leaving Play puts each back to its authored shape @type {Set<string>} */
const formedThisRun = new Set();
/** @type {(() => void) | null} */
let formResetWatch = null;

/** @param {string} uuid */
function formedInPlay(uuid) {
	formedThisRun.add(uuid);
	if (formResetWatch) return;
	let was = get(isLocked) === true;
	formResetWatch = isLocked.subscribe((v) => {
		const playing = v === true;
		if (playing === was) return;
		was = playing;
		if (!playing) resetPlayForms();
	});
}

/** 111 deform-motion: the drawn shape of every object Set form moved goes back to its stored block at once. */
function resetPlayForms() {
	for (const uuid of formedThisRun) {
		const target = sceneObjects?.getObjectByProperty('uuid', uuid);
		const lat = target?.userData?.lattice ? normalizeLattice(target.userData.lattice) : null;
		if (target && lat) blendLatticeTo(target, lat.p, 0);
	}
	formedThisRun.clear();
}

/**
 * mcp-fix: run a write that names only SOME of an object's transform with the object at its base pose, so the fields it
 * does not name keep their authored values. Adopting the live pose instead bakes a frame of the animation into the base
 * (a rotation-only update of a bouncing box froze the bounce's height into it, for every peer).
 * @param {string} uuid @param {() => void} write
 */
export function writingBasePose(uuid, write) {
	const object = sceneObjects?.getObjectByProperty('uuid', uuid);
	/** @type {any} */ let before = null;
	// motion-vs-edits (B): a STOPPED clip's base takes the fields this write changed (animationPreview.adoptEditedPose);
	// `before` is read right before the write (after a flow park), so a frame of a flow effect is no change
	const adopt = () => {
		if (!object || !before || !animRef?.adoptEditedPose) return;
		const after = captureBase(object);
		const moved = (/** @type {number[]} */ a, /** @type {number[]} */ b) => a.some((v, i) => Math.abs(v - b[i]) > 1e-9);
		animRef.adoptEditedPose(uuid, { pos: moved(before.pos, after.pos), rot: moved(before.rot, after.rot), scale: moved(before.scale, after.scale) });
	};
	if (!baseState.has(uuid) || suspended.has(uuid)) {
		before = object ? captureBase(object) : null;
		write();
		notifyExternalMove(uuid);
		adopt();
		return;
	}
	suspendAnimation(uuid);
	try {
		before = object ? captureBase(object) : null;
		write();
		adopt();
	} finally {
		resumeAnimation(uuid);
	}
}

// --- Phase 133: value + logic nodes ------------------------------------------

// node types that produce an OUTPUT value (not a scene effect)
export const valueTypes = [
	'animfinished',
	'jointreached', // 65-servo: a servo finished its move
	'number', 'vector3', 'toggle', 'random', 'time', 'math', 'compare', 'gate',
	'loop', 'timer', 'distance', 'proximity', 'onclick', 'counter', // 134
	'maprange', 'select', // 4.6
	'flowinput', 'flowoutput', 'objectflow', // H5: object-flow composition
	'keypress', // H3: keyboard trigger
	'gamepadbutton', // 21-E5: pad trigger — the keypress model verbatim
	'gamepadaxis', // 21-E5: a stick, read LOCALLY (never streamed)
	'onimpact', // PFX-C: physics impact trigger
	'onstep', // world sounds: a foot came down
	'ontear', // a cloth tore: a handle map, __default pulse + torn
	'onbreak', // a thing broke: a handle map, __default pulse + broken, place
	'ongrab', // 30b (core-games): a player picked it up
	'onhit', // 24-A A2: the knock's trigger — a handle map: __default pulse + speed/byMe
	'onclap', // 31: two hands brought together — a handle map: __default pulse + point/byMe
	'gamesetting', // 31: a scene's own settings row, read on this device
	'onenter', 'onexit', // CL-C: sensor overlap triggers
	'onhover', // 78 F2: a pointer, a tap or a laser over the object (the On Click window)
	'toggleanim', // 78 F3: isOpen / moving / pose / opened / closed beside its effect output
	'velocity', // CL-C: live speed readout (m/s)
	'measure', // B6: an object's top / bottom / height / y / speed
	'animstate', // 17-E F3: the readable half of animfinished
	'animmarker', // 17-E F5: the playhead crossed a named point in a clip
	'onanimstate', // 57 M11: an Animation states machine entered a state
	'hudtimer', // A3: the remaining seconds, derived from the shared trigger stamp
	'hudbutton', // A3: an event source, pulsed by fireHudButton
	'hudinput', // 21-D4: the HUD as a SOURCE - what the player set on a slider/toggle/etc
	// 21-D6 the game shell
	'ongamestate', 'getvariable', 'gametime',
	'screenshape', 'onscreenshape', // 2.11: this player's own screen
	'onplaystart', 'onplaystop', // 78 F13: Play began / ended (session or me)
	'onrestart', // the menu's Restart
	'onarea', // gaps-logic-nodes: came within a radius (the Proximity reading, as an event)
	'storedvalue', // 30 P4: what Store Value saved on this device
	'onpageevent', // 102b-embed: the embedding page fired a public event (a handle map: __default pulse + value)
	'gamevalue', // 102b-hud: a game value as words (a handle map: __default text + value/max)
	// 24-A A4: `peervariable` was MISSING here since 21-G4, and the omission was silent in
	// every direction that is easy to look at — it has an OUTPUT type in flowSockets, an
	// evaluator case below, and the editor draws its source handle — but `resolveInputs`
	// only accepts a source listed HERE, so a Player Variable wired into anything delivered
	// NOTHING and the consumer quietly kept its own dialled value. Found authoring the Stars
	// Room, whose two `peervariable -> hudtext` readouts (the shape CLAUDE.md prescribes)
	// both rendered 0 while the leaderboard beside them, which reads peerVars directly
	// rather than through a wire, read 1.
	'peervariable',
	// 21-F3's `collectcount` MOVED to the collectible module (R3a) — the chain walk was
	// the one reader that knew the recipe's shape, and the module owns that shape now
	// 21-E4: the logic a game LOOP is made of. Sequence's value is a handle MAP,
	// like objectflow's - unwrapHandle resolves it per reading edge.
	'latch', 'delay', 'sequence', 'once',
	// 21-E6: the readable halves of the character controller. moveinput's value is a
	// handle MAP, like sequence's — unwrapHandle resolves it per reading edge.
	'movespeed', 'moveinput'
];

// --- H5: object flows embedded in the scene graph -----------------------------
// The SCENE graph feeds values INTO an object flow through its declared Flow
// Input nodes (per-tick injection, same tick) and reads its Flow Output values
// back (computed at the END of a tick, consumed by the scene on the NEXT tick —
// one frame of latency, documented in the plan).
/** @type {Record<string, Record<string, any>>} graphId -> {inputName: value} */
let graphInputs = {};
/** @type {Record<string, Record<string, any>>} graphId -> {outputName: value} */
let graphOutputs = {};

/** Unwrap a multi-output node's handle map by the edge's sourceHandle.
 * @param {any} value @param {any} edge */
function unwrapHandle(value, edge) {
	if (value && typeof value === 'object' && value.__handles)
		// 24-A A2: `__default` is what the UNNAMED output handle reads — On Hit keeps its
		// pulse on the ordinary right-edge dot (so it wires like On Click into an Object
		// Selector or a Counter) and carries speed/byMe as named handles beside it. Every
		// earlier handle-map producer omits it, so an unnamed edge there still reads undefined.
		return edge?.sourceHandle ? value.__handles[edge.sourceHandle] : value.__default;
	return value;
}

/**
 * 37 (R6): the values on a variadic node's WIRED extra sockets (c..h, up to its count), in socket
 * order. An unwired extra has no manual value, so it is skipped rather than read as a zero (a zero
 * would poison mul/min/and).
 * @param {any} node @param {any[]} allEdges @param {(handle: string, fallback: any) => any} input
 */
function variadicExtras(node, allEdges, input) {
	const wired = new Set(edgesInto(allEdges, node.id).map((e) => e.targetHandle));
	/** @type {any[]} */
	const out = [];
	for (const handle of INPUT_LETTERS.slice(2, socketCount(node.data))) {
		if (!wired.has(handle)) continue;
		const v = input(handle, undefined);
		if (v !== undefined) out.push(v);
	}
	return out;
}

/** Typed zero for a Flow Input with nothing injected. @param {string} vtype */
function typedFallback(vtype) {
	if (vtype === 'boolean') return false;
	if (vtype === 'vector3') return [0, 0, 0];
	if (vtype === 'color') return '#ffffff';
	return 0;
}
// existing input sources that also expose a value on their output handle
// (4.4: switcher outputs its selected index)
/** NODE-01 part A: the value sources wired straight to an object (`drive`), plus the selector itself */
const sourceValueTypes = [...coreDriveTypes(), 'objectselector'];
/** both lists, for the test every wire of every resolve makes */
const VALUE_SOURCES = new Set([...valueTypes, ...sourceValueTypes]);

/** djb2 hash of a string -> uint32 (Random seed) @param {string} str */
function hashString(str) {
	let hash = 5381;
	for (let i = 0; i < str.length; i++) hash = ((hash * 33) ^ str.charCodeAt(i)) >>> 0;
	return hash >>> 0;
}
/** seeded PRNG (mulberry32) -> [0,1) @param {number} seed */
function mulberry32(seed) {
	let t = (seed + 0x6d2b79f5) >>> 0;
	t = Math.imul(t ^ (t >>> 15), t | 1);
	t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
	return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
/** 4.1: a wired "point" — an object uuid (looked up) OR a vector3 literal array.
 * @param {any} v @param {any} ctx @returns {any} THREE.Vector3 | null */
function pointOf(v, ctx) {
	if (Array.isArray(v) && v.length >= 3) return new THREE.Vector3(num(v[0]), num(v[1]), num(v[2]));
	if (ctx && typeof v === 'string') return ctx.pos(v);
	return null;
}

// --- 34 D3: script node v2 -----------------------------------------------------
/** per node: the tick time + data its value was computed for @type {Map<string, {time: number, data: any, value: any}>} */
const scriptValueMemo = new Map();

/** LIB-01: a node({...}) node that may not run (its library entry is missing, changed or pinned
 * to another text; its own module does not parse) says why on its card. True = do not run it.
 * @param {string} nodeId @param {any} data */
function codeNodeRefused(nodeId, data) {
	const cn = codeNode(data);
	if (!cn || cn.ok) return false;
	if (!cn.pending) reportScriptProblems(nodeId, [cn.reason]);
	return true;
}

/** LIB-01 (b): one pull of a node({...}) VALUE node. Native when the instance's pinned hash is in
 * the app's table (nodes/library/nativeTable.js), else the sandbox guest. Same coercion and
 * harvest either way.
 * @param {string} nodeId @param {import('./scriptIO').CodeNode} cn @param {Record<string, any>} byId
 * @param {number} time @param {import('./scriptIO').ScriptSocket[]} outputs @param {any} ctx */
function runCodeNodeValue(nodeId, cn, byId, time, outputs, ctx) {
	if (!cn.ok) {
		if (!cn.pending) reportScriptProblems(nodeId, [cn.reason]);
		return undefined;
	}
	const args = codeNodeArgs(cn, byId);
	if (!cn.native) return runScriptValue(nodeId, cn.body, args, time, outputs, scriptApi(nodeId, cn.body, 'value', ctx));
	try {
		// LIB-02: callNative passes values the way the guest boundary does, so both paths read the same
		const harvested = harvestOutputs(callNative(cn, args, { time, api: scriptApi(nodeId, '', 'value', ctx), ...SCRIPT_HELPERS }), outputs);
		clearScriptError(nodeId);
		return harvested.value;
	} catch (error) {
		reportScriptProblems(nodeId, [String(/** @type {any} */ (error)?.message ?? error)]);
		return undefined;
	}
}

/**
 * A declared input's value as the script sees it. An OBJECT socket carries a uuid on the
 * wire; the script gets a read-only VIEW instead — {uuid, name, position} — so a reach rule
 * reads `inputs.piece.position` rather than reaching into the scene (which the lint forbids
 * and which a value script has no handle on anyway).
 * @param {{name: string, type: string}} socket @param {any} raw @param {any} ctx
 */
function scriptInputValue(socket, raw, ctx) {
	if (socket.type !== 'object') return coerceInput(socket.type, raw);
	const uuid = typeof raw === 'string' ? raw : null;
	if (!uuid) return null;
	const object = sceneObjects?.getObjectByProperty('uuid', uuid);
	const p = ctx?.pos?.(uuid);
	return Object.freeze({
		uuid,
		name: object?.name ?? '',
		position: p ? [p.x, p.y, p.z] : [0, 0, 0]
	});
}

// --- 36 (plan 56.3): the script API ---------------------------------------------
// What a Script node may ask the world, as the 4th thing beside inputs/time/helpers:
//   api.object(uuidOrName) -> {uuid, name, position} | null      read-only view
//   api.raycast(from, dir, max?) -> {uuid, name, point, distance} | null
//   api.keys() -> ['KeyW', …]   THIS DEVICE's held keys (effect scripts only — see below)
//   api.spawn('/create cube …') -> boolean   a replicated create (effect scripts only)
// The first two are reads of replicated world state, so a VALUE script may use them and
// stay a function every peer computes alike. keys() is LOCAL INPUT: two peers hold
// different keys, so a script that reads it diverges by construction — fine for the
// local-authority patterns (a paddle that only its owner drives and whose pose then
// replicates), wrong for anything everyone must agree on; a value script gets a refusal.
// spawn() would run on EVERY peer (every peer runs every effect script), so it acts on
// the session's AUTHORITY peer only (the kit's rule) and its create replicates through
// the ordinary `create` message; it is rate-limited per node and capped, because a script
// that spawns "every frame" is the obvious first thing to write.
const SCRIPT_SPAWN_GAP_MS = 250;
const SCRIPT_SPAWN_MAX = 50;
/** node id -> spawn budget (re-armed by a code edit) @type {Map<string, {code: string, last: number, count: number}>} */
const scriptSpawns = new Map();
/** debug: how many creates each script node issued on THIS peer @returns {Record<string, number>} */
export function scriptSpawnStats() {
	return Object.fromEntries([...scriptSpawns].map(([id, b]) => [id, b.count]));
}
/** one raycaster for every script call (no per-frame allocation) */
const scriptRay = new THREE.Raycaster();

/** @param {any} v @returns {any} THREE.Vector3 | null */
function vec3Of(v) {
	if (Array.isArray(v) && v.length >= 3) return new THREE.Vector3(num(v[0]), num(v[1]), num(v[2]));
	if (v && typeof v === 'object' && 'x' in v) return new THREE.Vector3(num(v.x), num(v.y), num(v.z));
	return null;
}

/** the top-level scene object a hit mesh belongs to @param {any} object */
function sceneObjectOf(object) {
	let o = object;
	while (o && o.parent && o.parent !== sceneObjects) o = o.parent;
	return o && o.parent === sceneObjects ? o : null;
}

/** @param {any} object */
function objectView(object) {
	if (!object) return null;
	const p = object.getWorldPosition(new THREE.Vector3());
	return Object.freeze({ uuid: object.uuid, name: object.name ?? '', position: [p.x, p.y, p.z] });
}

const DOWN = new THREE.Vector3(0, -1, 0);
/**
 * 96 R2: the ground under a point: the first visible surface on a ray straight down from 2 m above it,
 * past the object named `ignore` (a foot must not stand on its own leg) and past any skinned model
 * (a character is not ground).
 * @param {any} at THREE.Vector3 @param {string} ignore @param {any} max how far below the point to look (m)
 */
function groundUnder(at, ignore, max) {
	scriptRay.set(new THREE.Vector3(at.x, at.y + 2, at.z), DOWN);
	scriptRay.far = 2 + (Math.max(0, num(max)) || 20);
	const hits = scriptRay.intersectObjects(ignore ? sceneObjects.children.filter((/** @type {any} */ c) => c.uuid !== ignore) : sceneObjects.children, true);
	for (const hit of hits) {
		if (!hit.object.visible || hit.object.userData?.helper || /** @type {any} */ (hit.object).isSkinnedMesh) continue;
		const owner = sceneObjectOf(hit.object);
		if (!owner) continue;
		const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
		if (n.y < 0) n.negate();
		return Object.freeze({ height: hit.point.y, point: [hit.point.x, hit.point.y, hit.point.z], normal: [n.x, n.y, n.z], uuid: owner.uuid, name: owner.name ?? '' });
	}
	return null;
}
/** how many points one api.ground call may ask about */
const GROUND_MAX_POINTS = 64;

/**
 * The api object a script gets. Built per call (cheap: four closures) so a value script
 * and an effect script of the same node cannot share a refusal by accident.
 * 2.0-n3c: `self()` (this node's id) and `stamp(input)` (the newest trigger stamp, in synced seconds, on
 * one of this node's inputs; null = never) are reads of REPLICATED state, so a value script may use
 * them: a converted Random seeds itself from both, exactly as the built-in does.
 * 96 R2 (version 3): `ground` is a read of the scene like raycast; `motion` reads how the script's own object
 * moves (motionNodes.motionOf: `distance` is the mover's shared travel when it publishes one, so peers agree).
 * The bones themselves (bone / bones / ik) live in the sandbox guest (sandbox/guestRig.js + scripts.js).
 * @param {string} nodeId @param {string} code @param {'effect' | 'value'} kind @param {any} [ctx] the tick's ctx (stamp reads its log)
 * @param {number} [time] the effect clock this call runs at (motion's clock)
 */
export function scriptApi(nodeId, code, kind, ctx = null, time = NaN) {
	return Object.freeze({
		version: SCRIPT_API_VERSION, // 2.0-n3c: probe `(api.version ?? 1) >= 2` for self / stamp
		self() {
			return Object.freeze({ id: nodeId });
		},
		stamp(/** @type {any} */ input) {
			const node = nodeById(nodes, nodeId);
			return node ? handleStamp(node, String(input ?? ''), ctx) : null;
		},
		object(/** @type {any} */ ref) {
			if (!sceneObjects || ref === undefined || ref === null) return null;
			const key = typeof ref === 'object' ? ref.uuid : String(ref);
			const object = sceneObjects.getObjectByProperty('uuid', key) ?? sceneObjects.getObjectByName(key);
			return objectView(object ?? null);
		},
		raycast(/** @type {any} */ from, /** @type {any} */ dir, max = 100) {
			const o = vec3Of(from);
			const d = vec3Of(dir);
			if (!sceneObjects || !o || !d || d.lengthSq() === 0) return null;
			scriptRay.set(o, d.normalize());
			scriptRay.far = Math.max(0, num(max)) || 100;
			const hits = scriptRay.intersectObjects(sceneObjects.children, true);
			for (const hit of hits) {
				if (!hit.object.visible || hit.object.userData?.helper) continue;
				const owner = sceneObjectOf(hit.object);
				if (!owner) continue;
				return Object.freeze({
					uuid: owner.uuid,
					name: owner.name ?? '',
					point: [hit.point.x, hit.point.y, hit.point.z],
					distance: hit.distance
				});
			}
			return null;
		},
		// 96 R2: one point -> {height, point, normal, uuid, name} | null; a list of points -> a list, in one call
		ground(/** @type {any} */ point, /** @type {any} */ ignore, max = 20) {
			if (!sceneObjects) return null;
			const skip = typeof ignore === 'string' ? ignore : '';
			if (Array.isArray(point) && (Array.isArray(point[0]) || (point[0] && typeof point[0] === 'object')))
				return point.slice(0, GROUND_MAX_POINTS).map((/** @type {any} */ p) => {
					const v = vec3Of(p);
					return v ? groundUnder(v, skip, max) : null;
				});
			const at = vec3Of(point);
			return at ? groundUnder(at, skip, max) : null;
		},
		// 96 R2: how the script's object is moving, whatever moves it (a Follow Path, physics, the script)
		motion(/** @type {any} */ uuid) {
			const object = typeof uuid === 'string' && uuid && sceneObjects ? sceneObjects.getObjectByProperty('uuid', uuid) : null;
			if (!object) return null;
			return Object.freeze(motionOf('script|' + nodeId + '|' + uuid, object, Number.isFinite(time) ? time : effectTime(syncedNow())));
		},
		keys() {
			if (kind === 'value')
				throw new Error('api.keys() is this device\'s input. Read it in a script without outputs (an effect), never in a value every peer must agree on');
			return inputRuntimeRef ? [...inputRuntimeRef.getInput().codes] : [];
		},
		spawn(/** @type {any} */ command) {
			if (kind === 'value') throw new Error('api.spawn() changes the scene. Use it in a script without outputs (an effect)');
			const cmd = String(command ?? '');
			if (!/^\/create\s/.test(cmd)) throw new Error("api.spawn() takes a '/create …' command");
			/** @type {any} */
			const peer = get(peers);
			const me = peer?.peer?.id ?? null;
			if (me && kitAuthorityId() !== me) return false; // the authority spawns; we receive its create
			let budget = scriptSpawns.get(nodeId);
			if (!budget || budget.code !== code) {
				budget = { code, last: -Infinity, count: 0 };
				scriptSpawns.set(nodeId, budget);
			}
			const now = performance.now();
			if (budget.count >= SCRIPT_SPAWN_MAX || now - budget.last < SCRIPT_SPAWN_GAP_MS) return false;
			budget.last = now;
			budget.count++;
			// commandsHandler imports history, which imports this module: a static edge closes the
			// TDZ cycle that crashes the SSR prerender (the documented family)
			void import('./commandsHandler.svelte').then((m) => m.sceneCommand(cmd));
			return true;
		}
	});
}

// --- 21-F3's collectible chain walk (edgeIndex / collectibleLatches / collectibleStats /
// collectibleCountsFor) MOVED to the collectible module in R3a: it was the one core
// reader that knew the recipe's chain shape, and the module owns that shape now. The
// module re-derives it over api.flow.nodes()/edges() + api.flow.nodeValue() (a Latch is
// a value node, so its round-aware state is already in flowValues).

/**
 * Evaluate a node's OUTPUT value as a PURE function of the graph + synced time.
 * Deterministic across peers: Random is seeded by node id, Time reads the
 * shared clock. Cycle-guarded via `seen`.
 * `ctx` (optional) gives scene-reading nodes (Distance/Proximity) + event nodes
 * (OnClick/Counter) their world state: { pos(uuid), triggers }.
 * @param {any} node @param {any[]} allNodes @param {any[]} allEdges @param {number} time @param {Set<string>} seen @param {any} ctx
 * @returns {number | boolean | number[] | string | undefined}
 */
export function evalNode(node, allNodes, allEdges, time, seen = new Set(), ctx = null) {
	// 4.1: PATH-based cycle guard. The old global `seen` meant a source feeding
	// TWO inputs of one node evaluated once — the second input read undefined and
	// fell back (math a+b wired from one number returned a + fallback). Deleting
	// on exit lets siblings re-evaluate; true cycles are still cut on the path.
	if (!node) return undefined;
	if (seen.has(node.id)) {
		if (ctx && typeof ctx.cuts === 'number') ctx.cuts++;
		return undefined;
	}
	// 36 (plan 56.1): ONE evaluation per node per tick. Pulling was exponential in fan-in
	// — every consumer of every handle re-ran its whole upstream, so a chain of diamonds
	// (a Math reading one source twice, five deep) evaluated the source 2^5 times a frame,
	// and the card readouts did it all again. The memo lives on the tick's ctx (a fresh
	// Map per runtimeCtx), keyed by node id and checked against the time and the graph
	// arrays it was computed for: a Timer evaluates its source at `time - delay` through
	// the same ctx, and an object flow is evaluated over other arrays.
	// A value computed while a CYCLE was cut below it is NOT kept: it depends on which
	// node the walk entered the loop from, so caching it would make the answer depend on
	// evaluation ORDER — today's per-path answer is kept instead, and it stays a pure
	// function of the graph, as every peer needs.
	const memo = ctx?.memo;
	if (memo) {
		const hit = memo.get(node.id);
		if (hit && hit.time === time && hit.nodes === allNodes && hit.edges === allEdges) return hit.value;
	}
	if (ctx && typeof ctx.evals === 'number') ctx.evals++; // what actually RAN (the debug stat)
	const cutsBefore = memo ? ctx.cuts : 0;
	seen.add(node.id);
	const value = evalNodeBody(node, allNodes, allEdges, time, seen, ctx);
	seen.delete(node.id);
	if (memo && ctx.cuts === cutsBefore) memo.set(node.id, { time, nodes: allNodes, edges: allEdges, value });
	return value;
}

/** @param {any} node @param {any[]} allNodes @param {any[]} allEdges @param {number} time @param {Set<any>} seen @param {any} ctx */
function evalNodeBody(node, allNodes, allEdges, time, seen, ctx) {
	const d = node.data || {};
	/** a named input handle's value, falling back to a manual param @param {string} handle @param {any} fallback */
	const input = (handle, fallback) => {
		const edge = edgesInto(allEdges, node.id).find((e) => e.targetHandle === handle);
		if (edge) {
			const value = unwrapHandle(
				evalNode(nodeById(allNodes, edge.source), allNodes, allEdges, time, seen, ctx),
				edge
			);
			if (value !== undefined) return value;
		}
		return fallback;
	};
	// 2.0 N1: a core node's value comes from its DEFINITION (src/lib/nodes/families/<group>.js) —
	// the old switch's case bodies, unchanged, handed these same locals and the helpers in RT.
	const ev = nodeEvalOf(node.type);
	if (ev) return ev(node, { d, input, time, ctx, allNodes, allEdges, seen }, RT);
	// A1: a module VALUE node. Pure function of (data, time) — the script-node
	// rule — so every peer computes the same value from the replicated node data
	// and the shared clock, and nothing is sent. The PATH-based `seen` guard in
	// evalNode already covers cycles through it.
	if (!moduleValueNodes[node.type]) return undefined;
	// resolve the module's DECLARED inputs the way a core node resolves its own,
	// so data.<handle> is the wired value when wired and the node's param when not
	const data = { ...d };
	const declared = moduleNodeInputs[node.type];
	if (declared)
		for (const handle of Object.keys(declared)) data[handle] = input(handle, d[handle]);
	// R3a: `trigger` mirrors the module-effect ctx — a value node can read its own
	// round-aware pulse (a module collectcount reads its siblings through the SDK,
	// its own state through this)
	return evalModuleValueNode(node.type, data, time, {
		id: node.id,
		trigger: moduleTriggerInfo(node, ctx),
		graphId: node.__graph ?? SCENE_GRAPH
	});
}

/**
 * A consumer node's effective data: its own params, with any value/logic node
 * wired to a named INPUT handle overriding that key (133). Unconnected handles
 * keep the node's own param.
 * @param {any} node @param {any[]} allNodes @param {any[]} allEdges @param {number} time @param {any} ctx
 */
export function resolveInputs(node, allNodes, allEdges, time, ctx = null) {
	const data = { ...(node.data || {}) };
	const into = edgesInto(allEdges, node.id);
	/** 48 D2: handle -> the source type + handle its value came from; tracked only when 2+ wires come in
	 * (the common single-wire node pays nothing) @type {Map<string, [string, string|null|undefined]> | null} */
	const held = into.length > 1 ? new Map() : null;
	for (const edge of into) {
		if (!edge.targetHandle) continue;
		const source = nodeById(allNodes, edge.source);
		if (!source) continue;
		// A1: a module value node is a third kind of source — without this a module
		// value could never reach a consumer's named input, only a card readout
		if (
			!VALUE_SOURCES.has(source.type) &&
			!moduleValueNodes[source.type] &&
			!(source.type === 'script' && isScriptValue(source.data)) && // 34 D3
			source.type !== 'behaviour' // 36 (U10): a behaviour's state outputs
		)
			continue;
		const value = unwrapHandle(evalNode(source, allNodes, allEdges, time, new Set(), ctx), edge);
		if (value === undefined) continue;
		// 48 D2 (DEVX #22, the fan-in half): two EVENT wires into one input OR their pulses. The
		// last edge used to win even while it read 0, so a press on the first of two HUD Buttons
		// wired into a module's `press` never arrived — why Football and Dungeon Realms carried a
		// duplicate Match / Menu Button node per HUD button. One wire reads exactly as before.
		const handle = edge.targetHandle;
		const prior = held?.get(handle);
		const prev = data[handle];
		data[handle] =
			prior && typeof prev === 'number' && typeof value === 'number' && outputHandleType(prior[0], prior[1]) === 'event' && outputHandleType(source.type, edge.sourceHandle) === 'event'
				? Math.max(prev, value)
				: value;
		held?.set(handle, [source.type, edge.sourceHandle]);
	}
	return data;
}

/** Scene/event context handed to evalNode each tick (134); 48 D1: over the paused view's log
 * while the debugger holds a pause. @param {Record<string, any>} [triggers] @returns {any} */
function runtimeCtx(triggers = get(flowTriggers)) {
	return {
		pos: (/** @type {string} */ uuid) => {
			const object = sceneObjects?.getObjectByProperty('uuid', uuid);
			return object ? object.getWorldPosition(new THREE.Vector3()) : null;
		},
		triggers,
		speed: (/** @type {string} */ uuid) => speedOf(uuid),
		// 36 (56.1): the per-tick value memo (see evalNode) + its counters
		/** @type {Map<string, {time: number, nodes: any[], edges: any[], value: any}>} */
		memo: new Map(),
		cuts: 0,
		evals: 0
	};
}

/** 36 (56.1): last tick's value-graph stats, for the debug hook — evaluations actually run
 * (memo misses) against the nodes in the graph. @type {{evals: number, nodes: number, cuts: number}} */
let valueStats = { evals: 0, nodes: 0, cuts: 0 };
/** @returns {{evals: number, nodes: number, cuts: number}} */
export function flowValueStats() {
	return { ...valueStats };
}

// --- CL-C C3: LOCAL per-object speed feed (velocity node) --------------------
// NOT replicated: the initiator feeds exact per-step write-back poses, peers
// feed the ~10Hz incoming move stream — so the value is approximate off the
// stepping peer (documented on the node card). Stale entries read as 0.
/** @type {Map<string, {x: number, y: number, z: number, t: number, speed: number}>} */
const objectSpeeds = new Map();

/** Feed one observed pose (physics write-back / incoming move applier).
 * @param {string} uuid @param {number} x @param {number} y @param {number} z */
export function noteObjectPose(uuid, x, y, z) {
	const now = performance.now();
	const prev = objectSpeeds.get(uuid);
	if (!prev) {
		objectSpeeds.set(uuid, { x, y, z, t: now, speed: 0 });
		return;
	}
	const dt = (now - prev.t) / 1000;
	if (dt < 0.005) return; // sub-step duplicate
	prev.speed = Math.hypot(x - prev.x, y - prev.y, z - prev.z) / dt;
	prev.x = x;
	prev.y = y;
	prev.z = z;
	prev.t = now;
}

/** Current speed estimate (m/s), 0 when nothing moves / no feed. @param {string} uuid */
export function speedOf(uuid) {
	const entry = objectSpeeds.get(uuid);
	if (!entry) return 0;
	if (performance.now() - entry.t > 400) return 0; // feed went quiet = at rest
	return entry.speed;
}

/** Synced seconds — same formula as the tick clock. */
function syncedNow() {
	return synced ? (sessionNow() % 86400000) / 1000 : performance.now() / 1000;
}

/** 48 D1: the clock the GRAPH reads inside a tick (a Delay's moment, a module node's age, a derived
 * pulse's stamp) — the debugger's frozen clock during a debug tick, the synced one otherwise.
 * Events still stamp with syncedNow(): an input pressed while paused is a real, replicated event. */
let logicClock = /** @type {number|null} */ (null);
function logicNow() {
	return logicClock ?? syncedNow();
}

/**
 * Apply an event trigger (134): stamp the source node's pulse time and bump any
 * Counter wired from it, all keyed by the SHARED synced time so peers agree.
 *
 * 21-E4: `sourceHandle` narrows the edge walk to ONE of a multi-output source's
 * handles - which Sequence needs and nothing else does, its four steps being four
 * separate events on one node id. Absent (the default) walks every outgoing edge,
 * so every existing caller is byte-unchanged.
 * @param {string} nodeId @param {number} t @param {boolean} replicate
 * @param {string|null} [sourceHandle]
 * @param {any} [at] 31: where it happened ([x, y, z], objects-group frame), for a received clap
 * @param {any} [other] 36 X6: a contact's other body @param {boolean} [received] @param {string|null} [from] the sender
 * @param {boolean} [held] 2.0-int: a held-key re-stamp (never a new press for a behaviour input)
 */
export function applyNodeTrigger(nodeId, t, replicate = true, sourceHandle = null, at = null, other = undefined, received = false, from = null, held = false, obj = undefined) {
	// 102b-flows: WHICH watched object fired (a received `obj`, or this peer's own fire via noteFired)
	if (received && typeof obj === 'string' && obj && typeof nodeId === 'string') recordFired(nodeId, obj);
	const firedObj = !received && freshFired && freshFired.id === nodeId ? freshFired.uuid : null;
	if (!received) freshFired = null;
	// 2.0-int: a held-key re-stamp is marked so a behaviour input never reads it as a new press
	if (held && typeof nodeId === 'string') heldStamps.set(nodeId, t);
	// 36 X6: a contact's other body, received with the stamp (see contactOthers)
	if (typeof other === 'string') contactOthers.set(nodeId, other);
	// 2.0-n3b: WHO made this stamp — this peer for a local fire, the sender for a received one — so a
	// kit action it drives acts for that person (a coin walked into by B is B's coin)
	triggerOrigins.set(nodeId, { t, peer: received ? String(from ?? '') : String(/** @type {any} */ (get(peers))?.peer?.id ?? '') });
	// 36 (U10): `<node>#<output>` is a named output's own log entry; the PUSH consumers (a Counter,
	// a Latch, a Once wired to that output) are found through the node's edges from that handle
	const hash = typeof nodeId === 'string' ? nodeId.indexOf('#') : -1;
	const walkId = hash > 0 ? nodeId.slice(0, hash) : nodeId;
	const walkHandle = hash > 0 ? nodeId.slice(hash + 1) : sourceHandle;
	// 102b-hud: the stamps THIS peer made (a per-player Camera Shake / Flash / Hit Pause acts on them only)
	if (!received && typeof t === 'number') {
		localStamps.add(t);
		const oldest = localStamps.values().next().value;
		if (localStamps.size > 256 && oldest !== undefined) localStamps.delete(oldest);
	}
	// 102b-hud: a screen-mode HUD Button's press names its element
	if (typeof walkHandle === 'string' && walkHandle.startsWith('press:')) hudButtonPressed.set(walkId, walkHandle.slice(6));
	// 31: a trigger may carry WHERE it happened (the clap's meeting point). Kept beside the
	// log rather than in it, so the log's shape, its merge and its late-joiner reply are
	// untouched — history fires nothing, so a joiner needs no point. A local fire records
	// the point itself (fireClap), which is why only a received one lands here.
	if (Array.isArray(at) && at.length === 3 && at.every((v) => Number.isFinite(v)))
		triggerPoints.set(nodeId, { at: [at[0], at[1], at[2]], byMe: false });
	// 48 D1: the debugger sees every event first — ONE property test when it is idle
	if (dbg.armed && debugIntercept(nodeId, t, replicate, received, walkId, walkHandle)) return;
	flowTriggers.update((map) => nextTriggerLog(map, nodeId, t, walkId, walkHandle));
	if (replicate) {
		/** @type {any} */
		const peer = get(peers);
		/** @type {any} */
		const msg = held ? { type: 'nodetrigger', id: nodeId, t, held: 1 } : { type: 'nodetrigger', id: nodeId, t };
		if (firedObj) msg.obj = firedObj; // 102b-flows: additive, only when something listens for it
		if (peer) peer.send(msg);
	}
}

/**
 * The trigger log after one event: the source's stamp, plus the PUSH state of every stateful
 * node wired from it. 48 D1: a pure function of the log it is handed (it used to live inside
 * applyNodeTrigger's store update), so the debugger's paused view folds a queued event into ITS
 * copy of the log through exactly the code the live log uses.
 * @param {Record<string, {count: number, lastT: number}>} map @param {string} nodeId @param {number} t
 * @param {string} walkId @param {string|null} walkHandle @param {string[]} [touched] collects the ids whose entry changed
 */
function nextTriggerLog(map, nodeId, t, walkId, walkHandle, touched) {
	const next = { ...map };
	next[nodeId] = { count: next[nodeId]?.count ?? 0, lastT: t };
	// 21-E4: the counting a stamp cannot express happens HERE, for every stateful
	// node and not just Counter - which is the counter precedent stated properly:
	// this function runs on every peer from the SAME replicated stamp, so the
	// derived state agrees without being sent. What it costs is a late joiner,
	// whose trigger log starts empty; each case below says what that means for it.
	idx().wiresOut(walkId).forEach((edge) => {
		if (walkHandle !== null && (edge.sourceHandle ?? null) !== walkHandle) return;
		const target = nodeById(nodes, edge.target);
		if (!target) return;
		const handle = edge.targetHandle ?? null;
		if (TOGGLE_TWEEN_TYPES.has(target.type)) {
			// 85 N2/N4: a tween's / a light switch's `toggle` is the Latch's toggle — parity counted
			// here (a stamp cannot carry it), cleared by trigger / back, which re-base it
			if (handle === 'toggle') {
				const held = next[target.id];
				next[target.id] = { count: (roundRetired(target, held?.lastT) ? 0 : (held?.count ?? 0)) + 1, lastT: t };
			} else if (handle === 'trigger' || handle === 'back') next[target.id] = { count: 0, lastT: t };
		} else if (nodeTriggerOf(target.type)?.push) {
			// NODE-01: the push state lives on the target's definition (`trigger.push`: Random, Counter, Latch, Once);
			// an entry = the new log entry, null = delete it (Once's rearm), undefined = leave the log as it is
			const entry = /** @type {any} */ (nodeTriggerOf(target.type)).push(handle, t, next[target.id], target, RT);
			if (entry === null) delete next[target.id];
			else if (entry) next[target.id] = entry;
		}
	});
	if (touched) for (const id in next) if (next[id] !== map[id]) touched.push(id);
	if (touched) for (const id in map) if (!(id in next)) touched.push(id);
	return next;
}

/** Does a downstream Object Selector targeting `uuid` sit anywhere past `startId`?
 * Follows outgoing edges through intermediate nodes (flowTickIndex.selectorsPast: On Click -> Particles ->
 * Object Selector; walked once per graph), so a trigger wired THROUGH an effect node still fires on the
 * click of the object that effect targets. @param {string} startId @param {string} uuid */
function reachesObjectSelector(startId, uuid) {
	// 31 (Stars Room S4): a spawned COPY answers to its template's selectors — a Spawn's
	// copies are the template's kind of thing, so a graph written for it (an On Hit that
	// counts, a chime) reaches every copy with no node per copy. Only for transient copies.
	let from = spawnedFromOf(uuid) ?? extraCopyFrom(uuid);
	// 92-correct row 2: a node in the template's OWN flow reaches the copy through the copy's instance
	// of it (copyGraphs.js) — matching here too would run the template's chain for a copy's event
	if (from && nodeById(nodes, startId)?.__graph === from) from = null;
	// 102b-flows: or a member of its set
	for (const s of idx().selectorsPast(startId)) if (selectorHas(s, uuid) || (from && selectorHas(s, from))) return true;
	return false;
}

/** A user clicked an object — pulse any OnClick node targeting it (134). @param {string} uuid */
/**
 * A clip on `uuid` just finished — pulse every Animation Finished node aimed at it.
 * LOCAL on purpose: every peer's runtime ends the same once-clip at the same elapsed
 * time, so each fires its own pulse and no message is needed (the same reasoning as
 * the once-clip end itself). animationPreview calls this from its tick.
 * @param {string} uuid
 */
export function fireAnimFinished(/** @type {string} */ uuid) {
	idx().ofType('animfinished').forEach((node) => {
		if (!reachesObjectSelector(node.id, uuid) && implicitOwnerOf(node) !== uuid) return;
		noteFired(node, uuid); // 102b-flows: local on every peer, like the pulse
		applyNodeTrigger(node.id, syncedNow(), false);
	});
}

/**
 * F5: the playhead on `uuid` just CROSSED the marker called `name` — pulse every
 * Animation Marker node aimed at it. A node with an empty `name` takes any marker,
 * so one node can drive "something happens at each beat".
 *
 * LOCAL for the same reason as animfinished: every peer's runtime travels the same
 * clip interval from the same synced stamp, so each detects the crossing itself.
 * @param {string} uuid @param {string} name
 */
export function fireAnimMarker(uuid, name) {
	idx().ofType('animmarker').forEach((node) => {
		const wanted = String(node.data?.name ?? '').trim();
		if (wanted && wanted.toLowerCase() !== String(name).trim().toLowerCase()) return;
		if (!reachesObjectSelector(node.id, uuid) && implicitOwnerOf(node) !== uuid) return;
		noteFired(node, uuid); // 102b-flows
		applyNodeTrigger(node.id, syncedNow(), false);
	});
}

/**
 * 48 S2: a running sequence's playhead crossed an EVENT item called `name` (or reached its
 * end: `end`) — pulse every On Sequence Event node listening for it. `sequence` empty =
 * any sequence, `event` empty = any event. LOCAL on every peer, like animmarker: each
 * peer runs the same sequence from the same replicated stamp and crosses the item itself.
 * @param {string} seqId @param {string} seqName @param {string} name
 */
export function fireSequenceEvent(seqId, seqName, name) {
	const want = String(name ?? '').trim().toLowerCase();
	let fired = 0;
	// 48-int (D1 x S2): a sequence plays on the LIVE clock (the player is a frame task, not the
	// graph), so what it fires is a live event — even when a debugger Step started it from inside
	// the paused view's tick (playSequence ticks its first frame synchronously). Inside that tick
	// the debugger would read the pulse as one the view derived, keep it in the view's copy of the
	// log alone, and Resume would drop it. Out of the view for the call, it queues for the next
	// Step and the live log takes it, as an animation marker's does.
	const fromView = inDebugTick;
	if (fromView) toLive();
	try {
		nodes.forEach((node) => {
			if (node.type !== 'onseqevent') return;
			const seq = String(node.data?.sequence ?? '').trim();
			if (seq && seq !== seqId && seq.toLowerCase() !== String(seqName).trim().toLowerCase()) return;
			const ev = String(node.data?.event ?? '').trim().toLowerCase();
			if (ev && ev !== want) return;
			applyNodeTrigger(node.id, syncedNow(), false);
			fired++;
		});
	} finally {
		if (fromView) toView();
	}
	return fired;
}

/**
 * 78 F4: a walker on a Path object ARRIVED at a point carrying an `event` — pulse every On Path
 * Event node listening for it (`path` empty = any path, `event` empty = any event). LOCAL on
 * every peer, like fireSequenceEvent: each peer walks the same schedule and stamps the SAME
 * arrival moment (`at`, on the trigger clock), so the pulse agrees without a message.
 * @param {string} pathUuid @param {string} name @param {number} at
 */
function firePathEvent(pathUuid, name, at) {
	const want = String(name ?? '').trim().toLowerCase();
	let fired = 0;
	nodes.forEach((node) => {
		if (node.type !== 'onpathevent') return;
		const path = String(node.data?.path ?? '').trim();
		if (path && path !== '-None-' && path !== pathUuid) return;
		const ev = String(node.data?.event ?? '').trim().toLowerCase();
		if (ev && ev !== want) return;
		applyNodeTrigger(node.id, at, false);
		fired++;
	});
	return fired;
}

/**
 * A1: a module fired one of its own EVENT nodes. `fireObjectClick`'s body with the
 * target filter swapped for a caller-supplied match, ending in the same replicated
 * applyNodeTrigger — a module event is a real event on ONE peer, not a derivation,
 * so it replicates exactly like a click and every peer computes the identical pulse
 * from the shared stamp.
 * R3a: `opts.replicate === false` keeps the pulse in THIS peer's log — the per-player
 * collectible's local pulse, stated by the CALLER because a module's node spells its
 * scope its own way (`scope: 'player'`) and `replicatesPulse` only knows `perPlayer`.
 * Absent, the node's own `perPlayer` flag decides, exactly as before.
 * @param {string} type the module's node type
 * @param {(data: any, id: string) => boolean} [match] which instances fire (all when absent)
 * @param {{replicate?: boolean}} [opts]
 * @returns {number} how many nodes were pulsed
 */
export function fireModuleTrigger(type, match, opts) {
	let fired = 0;
	nodes.forEach((node) => {
		if (node.type !== type) return;
		if (typeof match === 'function' && !match(node.data ?? {}, node.id)) return;
		applyNodeTrigger(node.id, syncedNow(), opts?.replicate === false ? false : replicatesPulse(node));
		fired++;
	});
	return fired;
}

/** NODE-01 part A: the event sources an object click / a player grab pulses, from their definitions (`trigger.on`) */
const CLICK_SOURCE_TYPES = new Set(coreTriggerTypes('on', 'click'));
const GRAB_SOURCE_TYPES = new Set(coreTriggerTypes('on', 'grab'));
const isClickSource = (/** @type {any} */ type) => CLICK_SOURCE_TYPES.has(type);
const isGrabSource = (/** @type {any} */ type) => GRAB_SOURCE_TYPES.has(type);

/** @param {string} uuid */
export function fireObjectClick(uuid) {
	let fired = 0; // 30b: how many On Click nodes this reached (additive return)
	// 85 I3: local click listeners (a Sit Spot sits THIS player down) — a leaf flowRuntime may not import
	for (const hook of clickHooks) {
		try {
			if (hook(uuid)) fired++;
		} catch (error) {
			console.warn('click hook:', error);
		}
	}
	idx().where('click', isClickSource).forEach((node) => { // NODE-01 part A: `trigger.on: 'click'` (families/triggers.js)
		// H1: an unwired OnClick inside the clicked object's own graph also fires
		if (reachesObjectSelector(node.id, uuid) || implicitOwnerOf(node) === uuid) {
			if (nodeTriggerOf(node.type)?.check) noteCheck(node.id, { who: objectNameOf(uuid) ?? 'an object', fired: true }); // 78 F26
			noteFired(node, uuid); // 102b-flows
			// 21-G4: a perPlayer On Click keeps its pulse LOCAL — that one bit is the
			// whole per-player collectible (see replicatesPulse)
			applyNodeTrigger(node.id, syncedNow(), replicatesPulse(node));
			fired++;
		}
	});
	return fired;
}

/**
 * 30b (core-games): a PLAYER picked `uuid` up — the desktop play/interact carry
 * (playInteract.beginGrab) or a VR Interact grip. Pulses every On Grab node wired to the
 * object (or unwired inside its own graph), exactly as fireObjectClick does for a click; the
 * stamp replicates (unless the node is perPlayer), so every peer hears the crate lift.
 * Returns how many nodes it reached. @param {string} uuid @returns {number}
 */
export function fireObjectGrab(uuid) {
	let fired = 0;
	idx().where('grab', isGrabSource).forEach((node) => { // NODE-01 part A: `trigger.on: 'grab'`
		if (reachesObjectSelector(node.id, uuid) || implicitOwnerOf(node) === uuid) {
			noteFired(node, uuid); // 102b-flows
			applyNodeTrigger(node.id, syncedNow(), replicatesPulse(node));
			fired++;
		}
	});
	return fired;
}

// ---- 78 F2: ON HOVER ---------------------------------------------------------------------------
//
// A pointer over the object (Interact, or Play's crosshair), a phone TAP (tap = hover) or a VR
// laser — sampled by hoverInput.js at <= 15 Hz on the objects some On Hover node watches, with a
// 120 ms hysteresis. Each edge is a STAMP: replicated for `who: anyone` (every peer's graph sees
// it — the bell swings everywhere), kept on this peer for `who: me`. Nothing is streamed.

/** node id -> the last time it fired (its cooldown) @type {Map<string, number>} */
const hoverFiredAt = new Map();
/** @type {{nodes: any, edges: any, set: Set<string>, epoch: number}} */
let hoverTargetCache = { nodes: null, edges: null, set: new Set(), epoch: -1 };
let hoverInputStarted = false;

/** the objects some On Hover node watches (its owner, or the Object Selectors it reaches) @returns {Set<string>} */
export function hoverTargetUuids() {
	if (hoverTargetCache.nodes === nodes && hoverTargetCache.edges === edges && (hoverTargetCache.epoch === -1 || hoverTargetCache.epoch === selectorEpoch))
		return hoverTargetCache.set;
	/** @type {Set<string>} */
	const set = new Set();
	let dyn = false;
	for (const node of nodes) {
		// 78-int (85 Q2 / Q7): an unwired Highlight glows under THIS person's pointer — the same
		// sampler watches its object, and publishes what the mouse / tap is over into hoverState
		const highlight = node.type === 'highlight' && !edgesInto(edges, node.id).some((e) => e.targetHandle === 'on');
		if (node.type !== 'onhover' && !highlight) continue;
		const owner = implicitOwnerOf(node);
		if (owner) set.add(owner);
		// every Object Selector the node reaches (directly or through a Hover Animate)
		for (const target of idx().selectorsPast(node.id)) {
			if (isManySelector(target.data)) dyn = true; // 102b-flows: a set follows the scene, so this cache lasts one tick
			for (const u of selectorTargets(target)) set.add(u);
		}
	}
	hoverTargetCache = { nodes, edges, set, epoch: dyn ? selectorEpoch : -1 };
	if (set.size && !hoverInputStarted) {
		hoverInputStarted = true;
		// primed: hoverInput imports this module (the vrGameInput shape)
		import('./hoverInput.js').then((m) => m.ensureHoverInput()).catch((error) => console.warn('hover input failed to start', error));
	}
	return set;
}

/**
 * The watched object a ray meets first — the nearest VISIBLE hit in the scene (a wall in front
 * hides the bell), climbed to the object an On Hover node watches. The pointer, the tap and the
 * VR laser all resolve through this. @param {any} ray a THREE.Raycaster @returns {string | null}
 */
export function hoverTargetAlong(ray) {
	const watched = hoverTargetUuids();
	if (!watched.size || !sceneObjects) return null;
	let hits = [];
	try {
		hits = ray.intersectObject(sceneObjects, true);
	} catch {
		return null;
	}
	for (const hit of hits) {
		let visible = true;
		for (let o = hit.object; o && o !== sceneObjects; o = o.parent) if (o.visible === false) visible = false;
		if (!visible || hit.object?.userData?.helper || hit.object?.isLine || hit.object?.isPoints) continue;
		for (let o = hit.object; o && o !== sceneObjects; o = o.parent) if (watched.has(o.uuid)) return o.uuid;
		return null; // something else is in front
	}
	return null;
}

/**
 * A hover edge on `uuid`: 'enter' (the pointer arrived), 'leave' (it went, after the
 * hysteresis), 'over' (the re-stamp while it stays). Pulses the On Hover nodes watching it whose
 * `on` matches; `who: me` keeps the pulse on this peer. Returns how many fired.
 * @param {string} uuid @param {'enter'|'leave'|'over'} phase @returns {number}
 */
export function fireObjectHover(uuid, phase) {
	let fired = 0;
	const now = syncedNow();
	const ctx = runtimeCtx();
	for (const node of idx().ofType('onhover')) {
		const on = node.data?.on ?? 'enter';
		const wants = phase === 'enter' ? on === 'enter' || on === 'over' : phase === 'over' ? on === 'over' : on === 'leave';
		if (!wants) continue;
		if (!(reachesObjectSelector(node.id, uuid) || implicitOwnerOf(node) === uuid)) continue;
		const data = resolveInputs(node, nodes, edges, now, ctx);
		const who = (objectNameOf(uuid) ?? 'an object') + ' · ' + phase;
		if (data.enabled === false || data.enabled === 0) {
			noteCheck(node.id, { who, reason: 'disabled' }); // 78 F26
			continue;
		}
		const cooldown = phase === 'over' ? 0 : num(data.cooldown ?? 0);
		const last = hoverFiredAt.get(node.id);
		if (cooldown > 0 && typeof last === 'number' && now - last >= 0 && now - last < cooldown) {
			noteCheck(node.id, { who, reason: 'cooldown' }); // 78 F26
			continue;
		}
		if (phase !== 'over' || !lastCheck(node.id)?.fired) noteCheck(node.id, { who, fired: true });
		hoverFiredAt.set(node.id, now);
		noteFired(node, uuid); // 102b-flows
		applyNodeTrigger(node.id, now, (data.who ?? 'anyone') === 'me' ? false : replicatesPulse(node));
		fired++;
	}
	return fired;
}

// ---- 78 F26: WHY DID THIS NOT FIRE? -----------------------------------------------------------
//
// The checks themselves are written where each trigger decides (fireSensorEdge, fireObjectHover,
// fireObjectClick, the kit's pickup refusals below); this is the STANDING half — what stops the
// node right now on this device, from facts only the runtime holds. triggerWhy.js words both.

/** the objects a trigger node watches: its graph's owner and every Object Selector it reaches @param {any} node @returns {string[]} */
function watchedObjectsOf(node) {
	/** @type {Set<string>} */
	const set = new Set();
	const owner = implicitOwnerOf(node);
	if (owner) set.add(owner);
	for (const target of idx().selectorsPast(node.id)) {
		if (isManySelector(target.data)) for (const u of selectorTargets(target)) set.add(u); // 102b-flows
		else {
			const sel = target.data?.selected;
			if (sel && sel !== '-None-') set.add(sel);
		}
	}
	return [...set];
}

/** the kit refusals already turned into checks @type {WeakSet<object>} */
const refusalsSeen = new WeakSet();

/**
 * What stops `node` from firing on this device right now, or null.
 * @param {any} node @param {number} time @param {any} ctx @returns {import('./triggerWhy.js').WhyReason | null}
 */
function standingWhy(node, time, ctx) {
	const playing = gameFeelActive();
	if (node.type === 'timer') return edgesInto(edges, node.id).some((e) => e.targetHandle === 'a') ? null : 'nothing-wired';
	if (node.type === 'kit-pickups-collect') {
		// a refusal the kit heard for a pickup becomes this node's check (the reason travels with it)
		for (const r of kit.refusals ?? []) {
			if (refusalsSeen.has(r) || r.piece !== 'pickups') continue;
			refusalsSeen.add(r);
			noteCheck(node.id, { who: r.from ? 'a player' : '', reason: 'refused', detail: r.reason });
		}
		const d = resolveInputs(node, nodes, edges, time, ctx);
		const touch = !(d.touch === false || d.touch === 0 || d.touch === 'false');
		if (!touch && !edgesInto(edges, node.id).length) return 'touch-off';
		return touch && !playing ? 'edit' : null;
	}
	const watched = watchedObjectsOf(node);
	if (!watched.length) return 'no-target';
	if (watched.every((u) => muted.includes(u))) return 'muted';
	if (node.type === 'onclick') return playing ? null : 'edit';
	if (node.type === 'onhover') {
		if (!playing) return 'edit';
		const d = resolveInputs(node, nodes, edges, time, ctx);
		return d.enabled === false || d.enabled === 0 ? 'disabled' : null;
	}
	if (node.type === 'onenter' || node.type === 'onexit') {
		const who = node.data?.who ?? 'any';
		const initiator = !!physicsRef?.isInitiator?.();
		const remote = !!(physicsRef?.remoteSimulating && get(physicsRef.remoteSimulating));
		const sensorOn = watched.some((u) => !!sceneObjects?.getObjectByProperty('uuid', u)?.userData?.physics?.sensor);
		if (who === 'player') {
			if (!playing) return 'edit';
			return sensorOn ? null : 'no-sensor';
		}
		if (who === 'any' && playing && sensorOn) return null; // the player can set it off
		if (!initiator && !remote) return 'no-sim';
		if (!initiator) return 'authority';
	}
	return null;
}

/**
 * 78 F26 (the card, the debugger and the suites): what one trigger node says about itself.
 * @param {string} nodeId
 */
export function triggerWhyOf(nodeId) {
	const node = nodeById(nodes, nodeId);
	if (!node || !WHY_TYPES.has(node.type)) return null;
	const time = syncedNow();
	const standing = standingWhy(node, time, runtimeCtx());
	const check = lastCheck(node.id);
	return { type: node.type, check, standing, card: whyCardLine(check, standing), sentence: whySentence(check, standing) };
}

// ---- 78 F2: HOVER ANIMATE ---------------------------------------------------------------------

/** node id -> the trigger stamps it has seen (synced seconds) and the swing's last samples
 * @type {Map<string, {stamps: number[], last: number | null, prev: number[], hold: number, sounded: number}>} */
const hoverStamps = new Map();

/** how long one stamp of this node's trigger stays high (an "over" hover holds) @param {string} nodeId */
function triggerHoldOf(nodeId) {
	let hold = 0.3;
	for (const edge of edgesInto(edges, nodeId)) {
		if (edge.targetHandle && edge.targetHandle !== 'trigger') continue;
		const source = nodeById(nodes, edge.source);
		if (!source) continue;
		const h = source.type === 'onhover' && source.data?.on === 'over' ? Math.max(OVER_WINDOW, num(source.data?.pulse ?? 0.3)) : num(source.data?.pulse ?? 0.3);
		hold = Math.max(hold, h || 0.3);
	}
	return hold;
}

/** this node's stamp history, advanced to now @param {any} anim @param {any} ctx @param {number} time */
function hoverRowFor(anim, ctx, time) {
	const stamp = triggerStampFor(anim.id, ctx);
	let row = hoverStamps.get(anim.id);
	if (!row) {
		row = { stamps: [], last: stamp, prev: [0, 0], hold: triggerHoldOf(anim.id), sounded: -Infinity };
		hoverStamps.set(anim.id, row);
		// a swing still ringing when we first see the node (a late joiner) shows its tail
		if (typeof stamp === 'number' && time - stamp >= 0 && time - stamp < ringLength(num(anim.data?.damping ?? 1.2))) row.stamps.push(stamp);
		return row;
	}
	row.hold = triggerHoldOf(anim.id);
	if (typeof stamp === 'number' && stamp !== row.last) {
		row.last = stamp;
		row.stamps.push(stamp);
		if (row.stamps.length > 64) row.stamps.splice(0, row.stamps.length - 64);
	}
	return row;
}

/** the swing's parameters, resolved @param {any} data */
function hoverParams(data) {
	return { mode: data.mode ?? 'energy', freq: num(data.freq ?? 1.2) || 1.2, damping: num(data.damping ?? 1.2), inoutSeconds: num(data.seconds ?? 0.25) || 0.25 };
}

/**
 * 78 F2 test seam: the swing a Hover Animate node computes at `t` (synced seconds), or — with
 * `t` null — `since` seconds after its newest trigger stamp. Equal on every peer that holds the
 * same stamps (the release proof's "pose equality at a fixed t").
 * @param {string} nodeId @param {number | null} t @param {number} [since]
 */
export function hoverAnimateDebug(nodeId, t, since = 0.2) {
	const row = hoverStamps.get(nodeId);
	const node = nodeById(nodes, nodeId);
	if (!row || !node) return null;
	const at = typeof t === 'number' ? t : (row.stamps[row.stamps.length - 1] ?? NaN) + since;
	const env = hoverEnvelope(hoverParams(node.data ?? {}), row.stamps, row.hold, at);
	return { t: at, env, angle: (env * num(node.data?.amount ?? 20) * Math.PI) / 180, stamps: row.stamps.length };
}

/** @param {any} object @param {any} base @param {any} anim @param {any} data @param {number} time @param {any} ctx */
function applyHoverAnimate(object, base, anim, data, time, ctx) {
	const row = hoverRowFor(anim, ctx, time);
	if (!row.stamps.length) return;
	const p = hoverParams(data);
	const env = hoverEnvelope(p, row.stamps, row.hold, time);
	const amount = num(data.amount ?? 20);
	const style = data.style ?? 'swing';
	const axis = data.axis === 'x' || data.axis === 'y' ? data.axis : 'z';
	if (style === 'pop') {
		const f = 1 + (p.mode === 'inout' ? env : Math.abs(env)) * (amount / 100);
		object.scale.set(base.scale[0] * f, base.scale[1] * f, base.scale[2] * f);
	} else if (style === 'wobble') {
		const env2 = hoverEnvelope(p, row.stamps, row.hold, time - 0.25 / p.freq);
		const k = ((amount * Math.PI) / 180) * 0.6;
		object.rotation.x += env * k;
		object.rotation.z += env2 * k;
	} else {
		const angle = (env * amount * Math.PI) / 180;
		if (originOffsetOf(object)) {
			originPivotOf(object, base);
			object.rotation[axis] += angle;
			object.position.fromArray(spinPositionAbout(base.pos, pivotVec, axis, angle));
		} else object.rotation[axis] += angle;
	}
	// a sound on each new swing, or at the swing's extremes (LOCAL, from the same pose everywhere)
	const sound = String(data.soundName ?? 'ring');
	if (data.sound && data.sound !== 'none' && isGameSound(sound)) {
		const at = object.getWorldPosition(new THREE.Vector3()).toArray();
		const newest = row.stamps[row.stamps.length - 1];
		if (data.sound === 'start') {
			if (newest > row.sounded && time - newest < 0.5) {
				row.sounded = newest;
				playGameSound(sound, at);
			}
		} else if (data.sound === 'extremes') {
			const [a, b] = row.prev;
			if (Math.abs(b) > 0.3 && ((b > a && b > env) || (b < a && b < env)) && time - row.sounded > 0.15) {
				row.sounded = time;
				playGameSound(sound, at);
			}
		}
	}
	row.prev = [row.prev[1], env];
}

// ---- 78 F3 / F8: TOGGLE ANIMATION (Open / Close, named poses) -------------------------------------
//
// The door's state is DERIVED from the replicated stamps on its inputs (toggle / open / close /
// go to), each applied at its own stamp, so every peer that saw the same presses stands the door
// in the same place. The SETTLED pose is also written into the node (`state`, by the host only)
// so a late joiner and a reload start where the room is, without replaying anything.

/** @type {Map<string, {st: any, seen: Record<string, number | null>, arrived: number | null, moving: boolean, adopted: string}>} */
const doors = new Map();
/** @type {any} */ let connectionRef = null;

/** the poses a Toggle Animation moves between: its captured ones, else closed = the base pose and
 * open = a quarter turn about Y (a door works before anyone captures anything) @param {any} data @param {any} base */
function doorPosesOf(data, base, relative = false) {
	const list = Array.isArray(data.poses) ? data.poses.filter((/** @type {any} */ p) => p && Array.isArray(p.p) && Array.isArray(p.r)) : [];
	if (list.length >= 2) {
		const named = list.map((/** @type {any} */ p, /** @type {number} */ i) => ({ name: String(p.name ?? (i === 0 ? 'closed' : 'pose ' + i)), p: p.p, r: p.r, s: Array.isArray(p.s) ? p.s : base.scale }));
		if (!relative) return named;
		// 141.9892: one captured list drives a whole SET, so each member moves by pose k's OFFSET
		// from pose 0, from its own base (the default poses' rule: the base plus a quarter turn)
		const [z] = named;
		const at = (/** @type {number[]} */ b, /** @type {(v: number, i: number) => number} */ f) => [0, 1, 2].map((i) => f(b[i], i));
		return named.map((/** @type {any} */ q) => ({
			name: q.name,
			p: at(base.pos, (v, i) => v + num(q.p[i]) - num(z.p[i])),
			r: at(base.rot, (v, i) => v + num(q.r[i]) - num(z.r[i])),
			s: at(base.scale, (v, i) => (num(z.s[i]) ? v * (num(q.s[i]) / num(z.s[i])) : v))
		}));
	}
	const closed = { name: 'closed', p: [...base.pos], r: [...base.rot], s: [...base.scale] };
	return [closed, { name: 'open', p: [...base.pos], r: [base.rot[0], base.rot[1] + Math.PI / 2, base.rot[2]], s: [...base.scale] }];
}

/** 141.9892: does `anim` reach `uuid` through a tag / group / name selector (selectorHas, the 102b-flows test)? @param {any} anim @param {string} uuid */
function viaManySelector(anim, uuid) {
	for (const edge of idx().wiresOut(anim.id)) {
		const sel = nodeById(nodes, edge.target);
		if (sel?.type === 'objectselector' && isManySelector(sel.data) && selectorHas(sel, uuid)) return true;
	}
	return false;
}

/** @param {any} object @param {any} base @param {any} anim @param {any} data @param {number} time @param {any} ctx */
function applyToggleAnim(object, base, anim, data, time, ctx) {
	const poses = doorPosesOf(data, base, viaManySelector(anim, object.uuid));
	const stamps = {
		toggle: triggerStampFor(anim.id, ctx),
		open: handleStamp(anim, 'open', ctx),
		close: handleStamp(anim, 'close', ctx),
		goto: handleStamp(anim, 'goto', ctx)
	};
	const opts = { duration: num(data.duration ?? 0.6), interrupt: data.interrupt ?? 'reverse', ease: data.ease ?? 'smooth' };
	let door = doors.get(anim.id);
	if (!door) {
		// FIRST SIGHT: the saved state, never a replay of old presses (the actionSeenAt rule)
		const at = Math.max(0, poseIndexOf(poses, data.state));
		// at rest since now: Auto close counts from this moment
		door = { st: { from: null, fromPose: null, to: at, start: time, end: time }, seen: { ...stamps }, arrived: null, moving: false, adopted: String(data.state ?? '') };
		doors.set(anim.id, door);
		seeActionNode(anim, time);
	}
	// midnight passed under a door (the clock starts at 0 again): its last move is from yesterday
	if (synced && door.st.end - time > 43200) {
		if (door.arrived !== null && door.arrived === door.st.end) door.arrived -= 86400;
		door.st = { ...door.st, start: door.st.start - 86400, end: door.st.end - 86400 };
	}
	/** @type {{kind: any, t: number, pose?: any}[]} */
	const events = [];
	for (const [kind, t] of Object.entries(stamps)) {
		if (typeof t === 'number' && t !== door.seen[kind]) {
			// a LATE JOINER's restored trigger log is history (the door already stands where the
			// host saved it): it moves nothing and pulses nothing — the shared staleTrigger rule
			const fresh = !staleTrigger(anim, t);
			if (fresh && (door.seen[kind] === null || stampAfter(t, /** @type {number} */ (door.seen[kind])))) events.push({ kind, t, ...(kind === 'goto' ? { pose: data.pose } : {}) });
			door.seen[kind] = t;
		}
	}
	// the host's saved state changed under a door at rest (it arrived after our first sight, or
	// a reload/undo wrote it): stand there, silently
	const savedState = String(data.state ?? '');
	if (savedState !== door.adopted) {
		door.adopted = savedState;
		const at = poseIndexOf(poses, savedState);
		if (at >= 0 && !events.length && !door.moving && at !== door.st.to)
			door.st = { from: null, fromPose: null, to: at, start: time, end: time };
	}
	const enabled = !(data.enabled === false || data.enabled === 0);
	const autoClose = num(data.autoClose ?? 0);
	const autoBefore = (/** @type {number} */ t) => {
		if (autoClose > 0 && door.st.to !== 0 && door.st.end + autoClose <= t) door.st = doorApply(door.st, { kind: 'auto', t: door.st.end + autoClose }, poses, opts);
	};
	events.sort((a, b) => a.t - b.t);
	for (const ev of events) {
		autoBefore(ev.t);
		if (!enabled) continue;
		const before = door.st;
		door.st = doorApply(door.st, ev, poses, opts);
		if (door.st !== before && time - ev.t < 1) {
			const sound = String(door.st.to === 0 ? data.closeSound ?? 'none' : data.openSound ?? 'none');
			if (isGameSound(sound)) playGameSound(sound, object.getWorldPosition(new THREE.Vector3()).toArray());
		}
	}
	autoBefore(time);
	const at = doorPoseAt(door.st, poses, time, opts.ease);
	door.moving = at.moving;
	object.position.fromArray(at.pose.p);
	object.rotation.set(at.pose.r[0], at.pose.r[1], at.pose.r[2]);
	object.scale.fromArray(at.pose.s);
	// ARRIVAL: opened / closed pulse on every peer at the same stamp (the move's end)
	if (!at.moving && door.st.from !== null && door.arrived !== door.st.end) {
		door.arrived = door.st.end;
		applyNodeTrigger(anim.id + (door.st.to === 0 ? '#closed' : '#opened'), door.st.end, false);
		// the host writes the settled pose into the node: saved, and what a late joiner starts at
		const name = poses[door.st.to]?.name ?? '';
		if (connectionRef && get(connectionRef.sessionHost) === null && name && data.state !== name)
			import('./nodesHandler').then((m) => m.setNodeData(anim.id, { state: name }, anim.__graph ?? SCENE_GRAPH)).catch(() => {});
	}
}

/** 78 F3 test seam: a door's state @param {string} nodeId */
export function toggleAnimDebug(nodeId) {
	const door = doors.get(nodeId);
	return door ? { to: door.st.to, from: door.st.from, start: door.st.start, end: door.st.end, moving: door.moving } : null;
}

/** 30b (vr-play): would a click on `uuid` reach an On Click node? The same two rules
 * fireObjectClick fires by — the VR hover tap and the sweep ask it before touching
 * anything. @param {string} uuid @returns {boolean} */
export function objectHasOnClick(uuid) {
	return idx().where('click', isClickSource).some(
		(node) => reachesObjectSelector(node.id, uuid) || implicitOwnerOf(node) === uuid
	) || !!sitSpotFor(uuid); // 85 I3: a seat takes the click too
}

/** 85 I3: local click listeners, run by fireObjectClick before the On Click nodes @type {Set<(uuid: string) => boolean>} */
const clickHooks = new Set();
/** @param {(uuid: string) => boolean} fn returns true when it handled the click @returns {() => void} */
export function registerClickHook(fn) {
	clickHooks.add(fn);
	return () => clickHooks.delete(fn);
}

/** 85 I3: the Sit Spot node on `uuid` (its data), or null — the kinematicGrab shape @param {string} uuid */
export function sitSpotFor(uuid) {
	if (!uuid || muted.includes(uuid)) return null;
	for (const node of idx().ofType('sitspot')) {
		const t = node.data?.target;
		if ((typeof t === 'string' && t === uuid) || implicitOwnerOf(node) === uuid || reachesObjectSelector(node.id, uuid)) return node.data ?? {};
	}
	return null;
}

/** 85 I2: does a hover-driven Highlight node (its `on` unwired) light `uuid` up? The VR laser
 * treats such an object as something to point at. @param {string} uuid @returns {boolean} */
export function objectHasHoverHighlight(uuid) {
	return nodes.some(
		(node) =>
			node.type === 'highlight' &&
			!edgesInto(edges, node.id).some((/** @type {any} */ e) => e.targetHandle === 'on') &&
			(node.data?.target === uuid || reachesObjectSelector(node.id, uuid) || implicitOwnerOf(node) === uuid)
	);
}

/** is there an On Impact node at all (physics looks closer at a ground contact only then, or with world sounds on) */
export const hasImpactNodes = () => idx().ofType('onimpact').length > 0;

/**
 * PFX-C: the physics INITIATOR detected a ground/object impact — pulse any On
 * Impact node targeting the object whose min-strength gate passes. The trigger
 * stamp replicates (nodetrigger), so every peer computes the identical pulse.
 * 36 X6: `otherUuid` = the body it hit ('' = the ground) — gated by the node's
 * `filter` input and carried to every peer for its `other` output.
 * fix-batch-1 #14: physics registers TWO channels per contact and each node reads the one
 * its `direction` names — 'any' the closing speed along the contact normal (a wall, a
 * target), 'down' the landing speed (the only rule up to 1.43, and what a node saved
 * before the option keeps). null = that channel did not count this contact.
 * @param {string} uuid @param {number | null} down downward speed at contact (m/s)
 * @param {string=} otherUuid @param {number | null=} speed closing speed along the normal
 *   (m/s; omitted = `down`, a caller that only knows one number)
 * @param {{point: number[], normal: number[]} | null=} contact 102 M3: where it touched (initiator-local)
 * @param {string=} under for the ground (`otherUuid` ''): a thing lying level with it, whose surface was met
 */
export function fireObjectImpact(uuid, down, otherUuid = '', speed = down, contact = null, under = '') {
	const ctx = runtimeCtx();
	idx().ofType('onimpact').forEach((node) => {
		const data = resolveInputs(node, nodes, edges, syncedNow(), ctx);
		const strength = impactStrengthFor(data.direction, down, speed ?? null);
		if (strength === null || strength < num(data.minStrength ?? 0)) return;
		if (!contactPasses(data, otherUuid)) return;
		if (reachesObjectSelector(node.id, uuid) || implicitOwnerOf(node) === uuid) {
			// 102 M3: where it touched, for a Stamp Decal behind this node (initiator-local)
			if (contact) contactPlaces.set(node.id, { point: contact.point, normal: contact.normal, other: otherUuid });
			const met = otherUuid || under;
			const object = met ? sceneObjects?.getObjectByProperty('uuid', met) : null;
			fireContact(node, otherUuid, uuid, { strength: Math.round(strength * 100) / 100, surface: surfaceOf(object, sceneObjects) || 'stone' });
		}
	});
}

/** the received half of a contact's `hit` (wireValidate checked its shape) @param {string} id @param {any} hit */
export function noteContactHit(id, hit) {
	if (Array.isArray(hit) && nodeById(nodes, id)) contactHits.set(id, { strength: hit[0], surface: hit[1] });
}

/** world sounds: somebody's foot came down. A player's step is told by that player's own device, a character's by the device that
 * decides for the scene; everybody gets the stamp. @param {{surface: string, kind: string, speed: number, who: string}} s */
function fireStep(s) {
	const player = s.who === 'player';
	if (!player && (s.who.startsWith('player:') || !stepsDecidedHere())) return;
	const hit = { strength: Math.round(s.speed * 100) / 100, surface: s.surface };
	for (const node of nodes) {
		if (node.type !== 'onstep' || (node.data?.who === 'object') === player) continue;
		if (!player && !reachesObjectSelector(node.id, s.who) && implicitOwnerOf(node) !== s.who) continue;
		fireContact(node, player ? 'player' : '', player ? '' : s.who, hit);
	}
}
function stepsDecidedHere() {
	const me = /** @type {any} */ (get(peers))?.peer?.id;
	const who = kitAuthorityId();
	return !me || !who || who === me;
}
hearSteps(fireStep, () => nodes.some((/** @type {any} */ n) => n.type === 'onstep'));

/**
 * 24-A A2: the last hit each On Hit node ACCEPTED — its value outputs. Runtime state
 * keyed by node id (a late joiner reads 0 until the next knock; the trigger log it is
 * handed carries the stamps, not the speeds).
 * @type {Map<string, {speed: number, byMe: boolean, at: number}>}
 */
const hitInfo = new Map();

/**
 * A hit's wall-clock `at` (ms — the sender's Date.now, monotonic per sender) as a trigger
 * stamp in the tick clock's seconds: the fold syncedNow applies to Date.now, so every peer
 * derives ONE stamp from one message. Off the synced clock there is no peer to agree
 * with and the tick clock is performance-based, so the local clock is used instead.
 * @param {number} atMs
 */
function stampFromWallClock(atMs) {
	return synced && Number.isFinite(atMs) ? (atMs % 86400000) / 1000 : syncedNow();
}

/**
 * 24-A A2: a body was KNOCKED (knock.js — this peer's own probe, or a peer's `hit`
 * message being applied) — pulse every On Hit node targeting it whose `minSpeed` and
 * `who` gates pass. Unlike fireObjectImpact this runs on EVERY peer from the SAME
 * message, so the stamp is derived from the message's `at` and NOT replicated: a
 * nodetrigger on top would stamp every peer twice. `who` is read against `by` per peer,
 * which is how `me` reaches a setvariable scope:'player' without a second writer.
 * @param {{uuid: string, by?: string, at: number, speed: number}} hit
 * @param {boolean} local true on the peer whose probe hit
 * @returns {number} nodes pulsed
 */
export function fireObjectHit(hit, local) {
	if (!hit || typeof hit.uuid !== 'string') return 0;
	const me = /** @type {any} */ (get(peers))?.peer?.id ?? '';
	const byMe = !!local || (!!hit.by && hit.by === me);
	const ctx = runtimeCtx();
	const stamp = stampFromWallClock(hit.at);
	const speed = Number.isFinite(hit.speed) ? hit.speed : 0;
	let fired = 0;
	idx().ofType('onhit').forEach((node) => {
		if (!(reachesObjectSelector(node.id, hit.uuid) || implicitOwnerOf(node) === hit.uuid)) return;
		const data = resolveInputs(node, nodes, edges, syncedNow(), ctx);
		if (speed < num(data.minSpeed ?? 0)) return;
		const who = data.who ?? 'anyone';
		if (who === 'me' && !byMe) return;
		if (who === 'others' && byMe) return;
		hitInfo.set(node.id, { speed, byMe, at: hit.at });
		noteFired(node, hit.uuid); // 102b-flows: every peer applies the same hit, so each records it
		applyNodeTrigger(node.id, stamp, false);
		fired++;
	});
	return fired;
}

/**
 * B6: the physics INITIATOR reports how long a dynamic body has been still
 * (0 = it is moving). Same shape as fireObjectImpact: initiator-detected,
 * dispatched as a REPLICATED trigger stamp, so every peer's On Rest node pulses
 * from one shared timestamp. Deliberately not rapier's isSleeping() — sleep is
 * off by design.
 *
 * The per-node threshold is applied HERE rather than in physics, because
 * `seconds` belongs to the node: physics reports the fact, the graph decides
 * what counts as settled.
 * @param {string} uuid @param {number} resting seconds
 */
export function fireObjectRest(uuid, resting) {
	const ctx = runtimeCtx();
	idx().ofType('onrest').forEach((node) => {
		if (!(reachesObjectSelector(node.id, uuid) || implicitOwnerOf(node) === uuid)) return;
		const key = node.id + '|' + uuid;
		if (resting <= 0) {
			restFired.delete(key); // moving again — re-arm
			return;
		}
		if (restFired.get(key)) return;
		const data = resolveInputs(node, nodes, edges, syncedNow(), ctx);
		if (resting < num(data.seconds ?? 0.5)) return;
		restFired.set(key, true);
		noteFired(node, uuid); // 102b-flows
		applyNodeTrigger(node.id, syncedNow(), replicatesPulse(node));
	});
}

/**
 * A3/A2: a HUD button was pressed on THIS peer — pulse the `hudbutton` node bound to
 * that element id. REPLICATED, like fireObjectClick: a press is a real event on one
 * peer, not a derivation, so the stamp travels on the existing `nodetrigger` message
 * and every peer then computes the identical pulse. The pulse formula is the one
 * onclick/keypress use, so event->number coercion, Counter fan-in and triggerStampFor
 * all work on it unchanged — and this batch adds NO new runtime message type.
 * @param {string} elementId @returns {number} how many nodes were pulsed
 */
export function fireHudButton(elementId) {
	let fired = 0;
	// 21-E7.6: the press POKES the element as well as pulsing its nodes, so a damage flash
	// (or any future kind that reacts to an edge) works off a button with nothing wired.
	pulseHudElement(elementId, syncedNow());
	noteHudPress(elementId); // the walking keys go back to the player
	const el = findHudElement(elementId);
	// 102b-hud (row 14): the button's own click sound, for the one who pressed it (LOCAL: the
	// press replicates, the feedback is the presser's). `none` / absent = silent, as before.
	const sound = String(el?.sound ?? 'none');
	if (sound !== 'none' && el?.enabled !== false && isGameSound(sound)) playGameSound(sound);
	/** the screen the element sits on, for a node in "any button on this screen" mode */
	const screen = elementId ? screenOfHudElement(elementId) : null;
	nodes.forEach((node) => {
		if (node.type !== 'hudbutton') return;
		const named = String(node.data?.element ?? '').trim();
		const onScreen = String(node.data?.screen ?? '').trim();
		const matches = named
			? named === String(elementId)
			: !!onScreen && !!screen && (screen.id === onScreen || screen.name === onScreen) && el?.kind === 'button';
		if (!matches) return;
		const t = syncedNow();
		// 102b-hud: WHICH button rides a named log entry (`<node>#press:<element>`), so the press
		// replicates on the existing nodetrigger path and every peer's `value` handle agrees
		if (!named) applyNodeTrigger(node.id + '#press:' + elementId, t, replicatesPulse(node));
		applyNodeTrigger(node.id, t, replicatesPulse(node));
		fired++;
	});
	return fired;
}

/**
 * CL-A A3: the physics INITIATOR saw a sensor pair start/stop intersecting —
 * pulse the matching On Enter / On Exit nodes targeting `uuid`. Physics fires
 * this once per DIRECTION of the pair (uuid/otherUuid swapped), so matching
 * only on `uuid` covers both sides without double-pulsing. Same replicated-
 * stamp semantics as onimpact; no-op while no such nodes exist (CL-C adds
 * the node types). @param {string} type @param {string} uuid @param {string} otherUuid
 */
function fireSensorEdge(type, uuid, otherUuid) {
	const ctx = runtimeCtx();
	idx().ofType(type).forEach((node) => {
		const scoped = reachesObjectSelector(node.id, uuid) || implicitOwnerOf(node) === uuid;
		// 2.0-n3b (N3a health-respawn): a SCENE-graph On Enter whose output reaches no Object Selector has no
		// sensor of its own and could never fire. It listens to every sensor now; a wired filter narrows it to
		// the contacts that object is part of (`Spikes -> On Enter.filter` = "something entered Spikes").
		const free = !scoped && sensorUnscoped(node, uuid, otherUuid ?? '');
		if (!scoped && !free) return;
		// 36 X6: the filter input gates on the other body; the other rides the stamp
		const data = resolveInputs(node, nodes, edges, syncedNow(), ctx);
		const other = otherUuid ?? '';
		const who = other === 'player' ? 'the player' : (objectNameOf(other) ?? 'an object');
		if (!(free ? contactPassesEither(data, uuid, other) : contactPasses(data, other))) {
			// 78 F26: say which rule refused it
			noteCheck(node.id, { who, reason: data?.who === 'player' && other !== 'player' ? 'not-player' : data?.who === 'objects' && other === 'player' ? 'not-objects' : 'filter' });
			return;
		}
		noteCheck(node.id, { who, fired: true });
		fireContact(node, other, uuid);
	});
}

/** Something entered a sensor (or a sensor entered something). @param {string} uuid @param {string} otherUuid */
export function fireObjectEnter(uuid, otherUuid) {
	fireSensorEdge('onenter', uuid, otherUuid);
}

/** A sensor overlap ended. @param {string} uuid @param {string} otherUuid */
export function fireObjectExit(uuid, otherUuid) {
	fireSensorEdge('onexit', uuid, otherUuid);
}

/**
 * play-viewer-plays: what THIS peer's graph says about a PLAYER touching node `nodeId` — its type, whether
 * its pulse is per player, and the sensors it hears a player on (fireSensorEdge's own rules: scoped by a
 * selector or its owner, or unscoped in the scene graph; then `who` and the filter), each with its world
 * box. `obj` named = that sensor or none. Null = no such node. Reads only; fires nothing.
 * @param {string} nodeId @param {string | null} obj
 * @returns {{type: string, perPlayer: boolean, sensors: {uuid: string, min: number[], max: number[]}[]} | null}
 */
export function playerContactFacts(nodeId, obj) {
	const node = nodeById(nodes, nodeId);
	if (!node) return null;
	const type = String(node.type);
	const facts = { type, perPlayer: !replicatesPulse(node), sensors: /** @type {{uuid: string, min: number[], max: number[]}[]} */ ([]) };
	if ((type !== 'onenter' && type !== 'onexit') || !sceneObjects) return facts;
	/** @type {any[]} */
	const candidates = [];
	if (obj) {
		const object = sceneObjects.getObjectByProperty('uuid', obj);
		if (object?.userData?.physics?.sensor) candidates.push(object);
	} else {
		// traverse() cannot stop: walk by hand (same pre-order) and stop at the 64 cap (claude:9 SHOULD)
		/** @type {any[]} */
		const stack = [sceneObjects];
		while (stack.length && candidates.length < 64) {
			const object = stack.pop();
			if (object.userData?.physics?.sensor) candidates.push(object);
			const kids = object.children;
			for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
		}
	}
	if (!candidates.length) return facts;
	const data = resolveInputs(node, nodes, edges, syncedNow(), runtimeCtx());
	const box = new THREE.Box3();
	for (const object of candidates) {
		const uuid = String(object.uuid);
		const scoped = reachesObjectSelector(node.id, uuid) || implicitOwnerOf(node) === uuid;
		const free = !scoped && sensorUnscoped(node, uuid, 'player');
		if (!scoped && !free) continue;
		if (!(free ? contactPassesEither(data, uuid, 'player') : contactPasses(data, 'player'))) continue;
		box.setFromObject(object);
		if (box.isEmpty()) continue;
		facts.sensors.push({ uuid, min: box.min.toArray(), max: box.max.toArray() });
	}
	return facts;
}

/** play-viewer-plays: seconds since a trigger stamp on THIS peer's clock (the day wrap corrected); null while
 * the clock is not the session's (two peers' stamps are then not comparable) @param {number} t */
export function triggerStampAge(t) {
	if (!synced || !Number.isFinite(t)) return null;
	let age = syncedNow() - t;
	if (age > 43200) age -= 86400;
	else if (age < -43200) age += 86400;
	return age;
}

/**
 * 85 N1/N2 (debug + the two-peer suites): the pose ONE effect node gives `uuid` at shared time
 * `time`, computed on a detached copy from the object's base — so two peers asked about the same
 * moment answer for the same moment, whatever frame each happens to be drawing.
 * @param {string} nodeId @param {string} uuid @param {number} [time] (default: now)
 */
export function effectPoseAt(nodeId, uuid, time) {
	if (typeof time !== 'number') time = effectClockNow();
	const anim = nodeById(nodes, nodeId);
	const object = sceneObjects?.getObjectByProperty('uuid', uuid);
	if (!anim || !object || !['oscillate', 'moveto', 'rotateto', 'scaleto', 'ambientanimal', 'pressbutton'].includes(anim.type)) return null;
	const base = baseState.get(uuid) ?? captureBase(object);
	const probe = object.clone(false);
	probe.uuid = object.uuid + '#probe';
	// parented WITHOUT joining the children list: the parent frame is what Move To's world goal
	// needs, and an add() would fire the scene's child-added listeners for a throwaway
	probe.parent = object.parent;
	try {
		restoreBase(probe, base);
		applyAnimation(probe, base, anim, time, runtimeCtx());
		return { pos: probe.position.toArray(), rot: [probe.rotation.x, probe.rotation.y, probe.rotation.z], scale: probe.scale.toArray() };
	} finally {
		probe.parent = null;
	}
}

/** 85 (debug + suites): the shared clock effects read right now — the trigger stamps' domain */
export function effectClockNow() {
	return effectTime(syncedNow());
}

/** 85 N2/N4: the nodes whose `toggle` keeps a Latch-style parity in applyNodeTrigger @type {Set<string>} */
const TOGGLE_TWEEN_TYPES = new Set(coreTypesFlagged('toggleTween'));
/** 85 N4: the light (node, object) keys driven this tick — the rest hand their lights back @type {Set<string>} */
let liveLights = new Set();
/** 85 N3: the players' positions, read once per tick by the first animal that needs them @type {number[][] | null} */
let tickPlayers = null;
/** gaps-kits: the scene's Mannequins, re-listed every IDLE_SWAY_RESCAN ticks (a walk of the scene is not per frame) */
let idleSwayList = /** @type {any[]} */ ([]);
let idleSwayScan = 0;
const IDLE_SWAY_RESCAN = 60;
/** a breathing sway: shader-only, so physics, picking and the network keep the rest pose */
const IDLE_SWAY = Object.freeze({ mode: 'plant', anchor: 'bottom', strength: 0.04, frequency: 0.25, gust: 0, flutter: 0, wavelength: 1 });
/** @param {number} time */
function tickIdleSway(time) {
	if (idleSwayScan-- <= 0) {
		idleSwayScan = IDLE_SWAY_RESCAN;
		idleSwayList = [];
		sceneObjects?.traverse?.((/** @type {any} */ o) => {
			if (o.isMesh && o.userData?.geometryParams?.gtype === 'Mannequin') idleSwayList.push(o);
		});
	}
	for (const o of idleSwayList) {
		if (!o.parent || o.userData?.geometryParams?.gtype !== 'Mannequin' || o.userData.geometryParams.params?.sway === false) continue;
		const key = 'idle|' + o.uuid;
		liveSway.add(key);
		// each figure on its own phase (from its uuid), so a crowd does not breathe as one
		const phase = (parseInt(o.uuid.slice(0, 4), 16) || 0) / 6553.6;
		windNow()?.applyWindSway(o, { ...IDLE_SWAY, direction: (phase * 36) % 360 }, time + phase, { key });
	}
}

/** the wind runtime, fetched when a node first asks */
const windNow = () => windRt ?? void needWind();

/** 85 N5: the Wind Sway / Flowing Water (node, object) keys driven this tick @type {Set<string>} */
let liveSway = new Set();
/** 85 I2: the Highlight (node, object) keys driven this tick @type {Set<string>} */
let liveHighlights = new Set();
/** 85 N4: a Light Switch's wired `on` boolean, per (node, object), per peer @type {Map<string, any>} */
const lightOpens = new Map();

/**
 * 85 N2/N4: what a tween / light switch reads off the graph — the newest trigger / back stamps
 * (replicated), the toggle's stamp and the DIRECTION its parity gives (the Latch rule: the base
 * is whichever of trigger / back is newer, each odd flip after it inverts it), and which inputs
 * are wired at all.
 * `restDir` = where it stands before any trigger / back (a tween at rest = 0; a Light Switch that
 * starts on = 1, so its first toggle switches it OFF).
 * @param {any} node @param {any} ctx @param {0 | 1} [restDir]
 */
function tweenStamps(node, ctx, restDir = 0) {
	const into = edgesInto(edges, node.id);
	const wired = (/** @type {string} */ h) => into.some((/** @type {any} */ e) => e.targetHandle === h);
	const trigger = freshStamp(node, handleStamp(node, 'trigger', ctx));
	const back = freshStamp(node, handleStamp(node, 'back', ctx));
	const own = ctx?.triggers?.[node.id];
	const flips = roundStale(node, own?.lastT) ? 0 : (own?.count ?? 0);
	const toggleT = flips > 0 ? handleStamp(node, 'toggle', ctx) : null;
	const baseDir = trigger === null && back === null ? restDir : trigger !== null && trigger >= (back ?? -Infinity) ? 1 : 0;
	const toggleDir = flips % 2 === 1 ? 1 - baseDir : baseDir;
	const openWired = wired('open');
	const onWired = wired('on');
	return {
		trigger: effectStamp(trigger),
		back: effectStamp(back),
		toggle: effectStamp(toggleT),
		// tweenEvents reads an ODD count as "to the goal"
		toggleCount: toggleDir === 1 ? 1 : 2,
		openWired,
		onWired,
		amountWired: wired('amount'),
		anyWired: wired('trigger') || wired('back') || wired('toggle') || openWired || onWired
	};
}

// --- 65-servo: Set Joint Target / Joint Reached Target -------------------------------------------

/**
 * The servo a node names: its number in the object's stack (1 = the first constraint), its id, or
 * empty = the first servo. @param {any} list @param {any} pick
 */
function pickServo(list, pick) {
	if (!Array.isArray(list)) return null;
	const want = String(pick ?? '').trim();
	const n = Number(want);
	const c = !want ? list.find((/** @type {any} */ x) => x?.kind === 'servo') : Number.isInteger(n) && n >= 1 ? list[n - 1] : list.find((/** @type {any} */ x) => x?.id === want);
	return c && c.kind === 'servo' && typeof c.id === 'string' ? c : null;
}

/** a trigger stamp (synced seconds of the session day) as session ms, the same number on every peer @param {number} stamp */
function sessionMsOfStamp(stamp) {
	const now = sessionNow();
	if (!synced) return Math.round(now - (syncedNow() - stamp) * 1000);
	let at = Math.floor(now / 86400000) * 86400000 + stamp * 1000;
	if (at - now > 43200000) at -= 86400000;
	else if (now - at > 43200000) at += 86400000;
	return Math.round(at);
}

/** (node|object) -> the command a Set Joint Target holds: its goal, speed and start @type {Map<string, {stamp: number | null, value: number, speed: number | undefined, at: number}>} */
const jointLatches = new Map();

/**
 * What a Set Joint Target commands this frame. A wired trigger latches the value at its newest stamp
 * (the move starts AT the stamp, so peers agree to the frame); never pulsed = no command (the servo
 * keeps its own goal). Unwired, a changed value starts a move when this peer sees it.
 * @param {any} anim @param {string} uuid @param {any} data @param {any} ctx
 */
function jointCommand(anim, uuid, data, ctx) {
	const value = Number(data.value);
	if (!Number.isFinite(value)) return null;
	const speed = Number(data.speed) > 0 ? Number(data.speed) : undefined;
	const key = anim.id + '|' + uuid;
	let held = jointLatches.get(key);
	if (edgesInto(edges, anim.id).some((/** @type {any} */ e) => e.targetHandle === 'trigger')) {
		const stamp = freshStamp(anim, handleStamp(anim, 'trigger', ctx));
		if (stamp === null) return null;
		if (!held || held.stamp !== stamp) jointLatches.set(key, (held = { stamp, value, speed, at: sessionMsOfStamp(stamp) }));
	} else if (!held || held.stamp !== null || Math.abs(held.value - value) > 1e-9 || held.speed !== speed) {
		jointLatches.set(key, (held = { stamp: null, value, speed, at: Math.round(sessionNow()) }));
	}
	return { value: held.value, at: held.at, ...(held.speed ? { speed: held.speed } : {}) };
}

/** (node|object|servo) -> the arrival we last saw (fired or seeded) @type {Map<string, number>} */
const jointArrivals = new Map();

/**
 * Joint Reached Target: a pulse when a servo's move ends, stamped with its ARRIVAL time (every peer
 * derives the same one). First sight seeds a move that already ended, so a load or a join fires
 * nothing for history.
 */
function updateJointReached() {
	const reach = idx().ofType('jointreached');
	if (!reach.length) {
		if (jointArrivals.size) jointArrivals.clear();
		if (jointLatches.size) for (const key of [...jointLatches.keys()]) if (!nodeById(nodes, key.split('|')[0])) jointLatches.delete(key);
		return;
	}
	const servos = servoOwners();
	if (!servos.length) return;
	const now = sessionNow();
	for (const node of reach) {
		const pick = String(node.data?.constraint ?? '').trim();
		const owner = implicitOwnerOf(node);
		for (const { uuid, id, index } of servos) {
			if (pick && pick !== id && Number(pick) !== index + 1) continue;
			if (owner !== uuid && !reachesObjectSelector(node.id, uuid)) continue;
			const st = servoStatus(uuid, id, now);
			if (!st) continue;
			const key = node.id + '|' + uuid + '|' + id;
			const seen = jointArrivals.get(key);
			if (seen === undefined) {
				jointArrivals.set(key, st.moving ? -Infinity : st.arrive);
				continue;
			}
			if (st.moving || st.arrive <= seen) continue;
			jointArrivals.set(key, st.arrive);
			noteFired(node, uuid);
			applyNodeTrigger(node.id, stampFromWallClock(st.arrive), false);
		}
	}
}

// ---- 96 R5: THE POSE STAGE — one fixed order for a part of an animated model ------------------
// The flow tick is its own requestAnimationFrame loop (and in XR it is pumped BEFORE the mixers),
// so a Script / Spin / Move on a bone used to land before or after the clip depending on which rAF
// callback the browser ran first: the mixer overwrote it, or it overwrote the clip and the
// constraints solved on the wrong pose. Parts are staged instead, and Scene's frame task runs
//   preparePoseStage() -> tickAnimatedMixers() -> ... -> runPoseStage() -> tickConstraints()
// i.e. MIXER -> SCRIPT -> CONSTRAINTS, every frame, on desktop and in XR alike. The effect's `base`
// is the pose the mixer just wrote (so a script ADDS to the clip); channels the clip does not key
// go back to the part's own base first, so an offset never accumulates frame on frame.

//
// 96 union (#764 meets #766): A SCRIPT THAT POSES BONES IS STAGED TOO. A Script on the MODEL itself that
// uses the bones api (api.bone / bones / ik, script api 3) ran in the flow tick: the mixer then overwrote
// every bone a moving clip keys (measured on the union: the script's turn was in 0 of 540 renders), and
// whether constraints saw it depended on which rAF callback ran first. Such a script (`poses: true`) runs
// HERE instead, the model's other effects (a Follow Path, a Move) stay in the flow tick, so one frame is
//   flow tick: the object's own pose   then, in Scene's task:
//   MIXER -> SCRIPT (parts, bone scripts) -> GAIT (tickGait, the first thing tickConstraints does) -> CONSTRAINTS.
// Its `base` is the object's flow base as before; the object is put back on the pose the flow tick left
// (`live`) before a second run with no tick between, so a relative write never adds up.

/** a v2 Script whose code calls the bones api: `.bone(`, `.bones(` or `.ik(` on anything (a liberal read: a
 * script staged for nothing still runs right; one that hides the call keeps #764's flow-tick behaviour) */
const BONES_API = /\.\s*(?:bone|bones|ik)\s*\(/;
/** code -> does it pose bones (a handful of scripts; cleared when it grows) @type {Map<string, boolean>} */
const bonesApiUse = new Map();
/** @param {any} anim */
function posesBones(anim) {
	const code = anim.type === 'script' && Array.isArray(anim.data?.inputs) ? anim.data.code : null;
	if (typeof code !== 'string' || !code) return false;
	let uses = bonesApiUse.get(code);
	if (uses === undefined) {
		if (bonesApiUse.size > 256) bonesApiUse.clear();
		bonesApiUse.set(code, (uses = BONES_API.test(code)));
	}
	return uses;
}

/** uuid -> what the last flow tick asked of a staged part, or of a model's bone scripts (`poses`)
 * @type {Map<string, {object: any, base: any, anims: any[], time: number, ctx: any, poses?: boolean, live?: any}>} */
let poseStage = new Map();

/** Before the mixers: staged parts back to their base (what the clip does not key stays put). */
export function preparePoseStage() {
	restoreScriptBones(true); // bones a staged script posed last frame; one that is staged no more has let go
	if (!poseStage.size) return;
	for (const entry of poseStage.values()) {
		if (entry.poses || !entry.object.parent) continue;
		restoreBase(entry.object, entry.base);
		animImportsRef?.forceMixerWrite?.(entry.object); // 96 union-2 (R5.6): a repeated mixed value would not be written
	}
}

/** After every animation runtime, before constraints: the staged effects, on the clip's pose. */
export function runPoseStage() {
	if (!poseStage.size) return;
	setScriptBoneStage(true);
	try {
		for (const entry of poseStage.values()) {
			if (!entry.object.parent) continue;
			if (entry.poses) {
				if (entry.live) restoreBase(entry.object, entry.live);
				else entry.live = captureBase(entry.object);
				for (const anim of entry.anims) applyAnimation(entry.object, entry.base, anim, entry.time, entry.ctx);
				continue;
			}
			const live = captureBase(entry.object);
			for (const anim of entry.anims) applyAnimation(entry.object, live, anim, entry.time, entry.ctx);
		}
	} finally {
		setScriptBoneStage(false);
	}
}

/** test/debug view: the staged part uuids @returns {string[]} */
export function poseStageDebug() {
	return [...poseStage.keys()];
}

/** NODE-01: the locals applyAnimation hands a definition's `tick`, reused @type {import('./nodes/registry.js').TickLocals} */
const tickLocals = { object: null, base: null, data: null, time: 0, ctx: null };
/** NODE-01 part D: the physics ACTIONS (`fire.gate: 'physics'`): updatePhysicsActions takes their rising edge */
const PHYSICS_ACTION_TYPES = new Set(coreFireTypes('physics'));
/** NODE-01: the locals an action loop hands a definition's `fire.run`, reused @type {import('./nodes/registry.js').FireLocals} */
const fireLocals = { data: null, stamp: 0, time: 0, ctx: null, target: undefined };
/** NODE-01: the locals the HUD publish hands a definition's `hudState`, reused @type {import('./nodes/registry.js').HudStateLocals} */
const hudLocals = { data: null, element: '', prev: undefined, time: 0, ctx: null };

/** NODE-01: run one action node's `fire` with this fire's locals @param {import('./nodes/registry.js').NodeFire | undefined} fire the node's definition slot @param {any} node @param {any} data @param {number} stamp @param {number} time @param {any} ctx @param {string} [target] a physics action's resolved target */
function fireNode(fire, node, data, stamp, time, ctx, target) {
	if (!fire) return;
	// one locals object, refilled per call: a run reads it and never keeps it
	fireLocals.data = data;
	fireLocals.stamp = stamp;
	fireLocals.time = time;
	fireLocals.ctx = ctx;
	fireLocals.target = target;
	fire.run(node, fireLocals, RT);
}

/**
 * NODE-01: the `historic` gate of one HUD action type, in node order. Only on a NEW stamp: while a pulse is
 * alive the trigger reads the same time, and re-acting every frame would make `toggle` flicker at 60 Hz (and
 * `append` add a row a frame). CONSUMED first, then refused (DEVX #18): history must not replay a press on
 * arrival (a joiner moved to the last asked screen, a control re-written, a duplicate leaderboard row); this
 * family carries no `actionSeenAt` cutoff, so the epoch is checked on its own.
 * @param {string} type @param {Map<string, number>} acted @param {number} time @param {any} ctx
 */
function fireHistoric(type, acted, time, ctx) {
	const fire = nodeFireOf(type);
	for (const node of idx().ofType(type)) {
		if (node.type !== type) continue;
		const stamp = triggerStampFor(node.id, ctx);
		if (stamp === null) continue;
		if (acted.get(node.id) === stamp) continue;
		acted.set(node.id, stamp);
		if (historicTrigger(stamp)) continue;
		fireNode(fire, node, resolveInputs(node, nodes, edges, time, ctx), stamp, time, ctx);
	}
}
/** NODE-01: the core types with a keyed runtime (sound, particle), palette order */
const PAIR_TICKS = corePairTicks();

/**
 * NODE-01: the live (node, object) pairs of one keyed-runtime type this frame: every wired Object
 * Selector's objects, plus the graph owner of an unwired node in an object graph (H1).
 * `stamp` = each pair carries the node's wired event STAMP as `trigger` (21-E4: sound plays one shot
 * per NEW stamp; the pulse's 0/1 value is high ~0.3 s, eighteen frames of the same sound).
 * Inputs resolve here (133), so the keyed runtimes never read the graph.
 * `keyed: false` (the animation players): a set member's pair keeps the node's id, and `extra` adds its fields.
 * @param {string} type @param {import('./nodes/registry.js').NodePairTick} pairTick @param {number} time @param {any} ctx
 * @returns {{node: any, uuid: string, trigger?: number|null}[]}
 */
function tickPairsOf(type, pairTick, time, ctx) {
	const stamp = pairTick.stamp;
	/** @type {{node: any, uuid: string, trigger?: number|null}[]} */
	const pairs = [];
	const wires = idx().wiresFrom(type, (t) => t === type);
	const own = idx().ofType(type);
	if (pairTick.keyed === false) {
		const extra = pairTick.extra;
		wires.forEach((edge) => {
			const source = nodeById(nodes, edge.source);
			if (source?.type !== type) return;
			pushSelectorPairs(pairs, edge, source, () => resolveInputs(source, nodes, edges, time, ctx), extra ? extra(source, RT) : undefined);
		});
		own.forEach((node) => {
			if (node.type !== type) return;
			const uuid = implicitOwnerOf(node);
			if (!uuid) return;
			const pair = { node: { ...node, data: resolveInputs(node, nodes, edges, time, ctx) }, uuid };
			pairs.push(extra ? { ...pair, ...extra(node, RT) } : pair);
		});
		return pairs;
	}
	wires.forEach((edge) => {
		const source = nodeById(nodes, edge.source);
		if (source?.type !== type) return;
		/** @type {any[]} */
		const made = [];
		pushSelectorPairs(made, edge, source, () => resolveInputs(source, nodes, edges, time, ctx), stamp ? { trigger: triggerStampFor(source.id, ctx) } : undefined);
		// 102b-flows: a runtime keys its voice / emitter by node.id: a set member's copy gets its own
		for (const pair of made)
			pairs.push(pair.key ? (stamp ? { node: { ...pair.node, id: pair.key }, uuid: pair.uuid, trigger: pair.trigger } : { node: { ...pair.node, id: pair.key }, uuid: pair.uuid }) : pair);
	});
	own.forEach((node) => {
		if (node.type !== type) return;
		// gaps-play-3: a Particles / Sound naming its object (`target`) runs there from any graph, so a
		// button's click drives the smoke in another object with no selector chain
		const uuid = directTargetOf(node) ?? implicitOwnerOf(node);
		if (!uuid) return;
		const data = resolveInputs(node, nodes, edges, time, ctx);
		pairs.push(stamp ? { node: { ...node, data }, uuid, trigger: triggerStampFor(node.id, ctx) } : { node: { ...node, data }, uuid });
	});
	return pairs;
}

/**
 * 85 N3: an Ambient Animal with `clips` drives Blend by Speed from its own speed (0 resting, 1 walking,
 * 2.5 fleeing): idle / walk / run on a model that has them. NODE-01: Blend by Speed's run adds these.
 * @param {any[]} blendPairs
 */
function pushAmbientClips(blendPairs) {
	const ambientClips = (/** @type {any} */ node, /** @type {string} */ uuid) => {
		const read = ambientRead(node.id + '|' + uuid);
		if (!read) return;
		blendPairs.push({ node: { id: node.id + '#clips', data: { walkSpeed: 1, runSpeed: 2.5, crossfade: 0.3, speed: read.speed } }, uuid, wired: true });
	};
	idx().wiresFrom('ambientanimal', (type) => type === 'ambientanimal').forEach((edge) => {
		const source = nodeById(nodes, edge.source);
		if (source?.type !== 'ambientanimal' || source.data?.clips === false) return;
		for (const uuid of targetUuidsOf(edge)) ambientClips(source, uuid);
	});
	idx().ofType('ambientanimal').forEach((node) => {
		if (node.type !== 'ambientanimal' || node.data?.clips === false) return;
		const uuid = directTargetOf(node) ?? implicitOwnerOf(node);
		if (uuid) ambientClips(node, uuid);
	});
}

/** 57 M11: an On Animation State node loads the state-machine runtime (NODE-01: Set Animation Parameter's run asks) */
function primeOnAnimState() {
	if (!animGraphRef && idx().ofType('onanimstate').length) primeAnimGraph();
}

/**
 * NODE-01: Rotor / Turntable's apply with the runtime's state (a suspended body, the physics, the origin pivot)
 * @param {any} object @param {any} base @param {any} data @param {number} time @param {string} key
 */
function rotorTick(object, base, data, time, key) {
	applyRotor(object, base, data, time, {
		suspended: suspended.has(object.uuid),
		physics: physicsRef,
		pivot: originOffsetOf(object) ? originPivotOf(object, base).clone() : null,
		key,
		now: performance.now()
	});
}

/** @param {any} object @param {any} base @param {any} anim @param {number} time @param {any} ctx */
function applyAnimation(object, base, anim, time, ctx) {
	const data = resolveInputs(anim, nodes, edges, time, ctx);
	if (anim.type === 'script') {
		// 34 D3: declared inputs = a v2 effect — `inputs` beside `data`, linted
		const declared = scriptInputs(data);
		const cn = codeNode(data);
		if (cn) {
			// LIB-01: a node({...}) effect; a value node, a pending or a refused one runs nothing here
			if (codeNodeRefused(anim.id, data) || cn.kind !== 'effect') return;
			/** @type {Record<string, any>} */
			const byId = {};
			for (const socket of cn.inputs) byId[socket.name] = scriptInputValue(socket, data[socket.name] ?? socket.value, ctx);
			runScript(anim.id, cn.body, object, base, data, time, codeNodeArgs(cn, byId), scriptApi(anim.id, cn.body, 'effect', ctx, time));
		} else if (!declared) runScript(anim.id, data.code ?? '', object, base, data, time);
		else {
			/** @type {Record<string, any>} */
			const inputs = {};
			for (const socket of declared)
				inputs[socket.name] = scriptInputValue(socket, data[socket.name] ?? socket.value, ctx);
			runScript(anim.id, data.code ?? '', object, base, data, time, inputs, scriptApi(anim.id, data.code ?? '', 'effect', ctx, time));
		}
		return;
	}
	if (moduleEffects[anim.type]) {
		try {
			// A1: the 5th arg is ADDITIVE — every shipped module takes four params and
			// stays byte-unchanged; a new one can learn its own node id and graph, which
			// is what lets one module host several instances of the same node type.
			// R3a: `trigger` is the node's OWN round-aware log entry ({stamp, age} | null)
			// — the collectible module's latch read, computed HERE so no module ever
			// reimplements perRound (moduleTriggerInfo says why).
			moduleEffects[anim.type](object, base, data, time, {
				id: anim.id,
				graphId: anim.__graph ?? SCENE_GRAPH,
				trigger: moduleTriggerInfo(anim, ctx)
			});
		} catch (error) {
			noteFrameFailure('module effect ' + anim.type, error);
		}
		return;
	}
	// NODE-01: a core effect whose apply lives on its definition (`tick`, families/<group>.js)
	const tick = nodeTickOf(anim.type);
	if (tick) {
		// one locals object, refilled per call: a tick reads it and never keeps it (no per-call allocation)
		tickLocals.object = object;
		tickLocals.base = base;
		tickLocals.data = data;
		tickLocals.time = time;
		tickLocals.ctx = ctx;
		tick(anim, tickLocals, RT);
		return;
	}
}

// --- 37 (R8): Camera Rig — a camera OBJECT follows / looks at a target ------------------------
/**
 * 64-2d: Camera Follow 2D on one camera object (the maths lives in the lazy sprite chunk); a non-camera
 * target is told once per node (NODE-01: the definition's `tick` calls this)
 * @param {any} object @param {any} anim @param {any} data
 */
function applyFollow2d(object, anim, data) {
	if (!object?.userData?.camera) {
		if (!cameraRigWarned.has(anim.id)) {
			cameraRigWarned.add(anim.id);
			showToast('Camera Follow 2D moves camera objects only. Wire it into an Object Selector that picks a camera.');
		}
	} else {
		const runtime = sprite2dRuntime();
		if (runtime) runtime.applyFollow2d(object, anim.id, data, sceneObjects);
		else void loadSprite2dRuntime();
	}
}
/** the smoothed world pose per node+camera, so damping carries across frames (the base restore
 * each frame would otherwise reset it) @type {Map<string, {pos: THREE.Vector3, quat: THREE.Quaternion, t: number}>} */
const cameraRigState = new Map();
/** nodes already told they are wired to something that is not a camera @type {Set<string>} */
const cameraRigWarned = new Set();
/** 55 (1.48.1): when the last such notice showed — two rigs (or a deleted object's leftover one) warning in the same
 * moment are ONE notice, not a stack of identical toasts */
let cameraRigWarnedAt = 0;
const _rigQ = new THREE.Quaternion();

/**
 * Move a camera MARKER toward the rig's goal. LOCAL per peer and never sent: every peer runs the
 * same replicated graph against the same replicated target pose, so the markers converge with no
 * message (the setcolor/lookat rule). Only an object carrying `userData.camera` moves — never the
 * editor camera (not in the objects group at all) and never anything else.
 * @param {any} object @param {any} anim @param {any} data
 */
function applyCameraRig(object, anim, data) {
	if (!object?.userData?.camera) {
		if (!cameraRigWarned.has(anim.id)) {
			cameraRigWarned.add(anim.id);
			const now = Date.now();
			if (now - cameraRigWarnedAt > 5000) {
				const what = object?.name ? ' ("' + String(object.name).slice(0, 40) + '" is not one)' : '';
				showToast('Camera Rig moves camera objects only' + what + '. Wire it into an Object Selector that picks a camera.');
			}
			cameraRigWarnedAt = now;
		}
		return;
	}
	/** @type {THREE.Vector3 | null} */
	let targetPos = null;
	/** @type {THREE.Quaternion | undefined} */
	let targetQuat;
	const vec = validVec(data.target);
	if (vec) targetPos = new THREE.Vector3().fromArray(vec);
	else if (typeof data.target === 'string' && data.target && data.target !== object.uuid) {
		const other = sceneObjects?.getObjectByProperty('uuid', data.target);
		if (other) {
			other.updateWorldMatrix(true, false);
			targetPos = other.getWorldPosition(new THREE.Vector3());
			targetQuat = other.getWorldQuaternion(new THREE.Quaternion());
		}
	}
	if (!targetPos) return; // nothing to follow: the camera keeps its authored pose
	const key = anim.id + '|' + object.uuid;
	const now = performance.now() / 1000;
	// the restore loop has just put the marker back at its AUTHORED pose: that is what lookat keeps
	// as its position and follow keeps as its orientation
	object.updateWorldMatrix(true, false);
	const base = { pos: object.getWorldPosition(new THREE.Vector3()), quat: object.getWorldQuaternion(new THREE.Quaternion()) };
	let state = cameraRigState.get(key);
	if (!state) {
		state = { pos: base.pos.clone(), quat: base.quat.clone(), t: now };
		cameraRigState.set(key, state);
	}
	const offset = validVec(data.offset) ?? [num(data.ox ?? 0), num(data.oy ?? 2), num(data.oz ?? 5)];
	const goal = rigGoal(base, { pos: targetPos, quat: targetQuat }, { mode: data.mode, space: data.space, offset, aim: num(data.aim ?? 0) });
	const next = rigStep(state, goal, num(data.damping ?? 0.25), now - state.t);
	state.pos.copy(next.pos);
	state.quat.copy(next.quat);
	state.t = now;
	// world -> the marker's parent frame
	const parent = object.parent;
	if (parent) {
		parent.updateWorldMatrix(true, false);
		object.position.copy(parent.worldToLocal(next.pos.clone()));
		object.quaternion.copy(parent.getWorldQuaternion(_rigQ).invert().multiply(next.quat));
	} else {
		object.position.copy(next.pos);
		object.quaternion.copy(next.quat);
	}
}

/** 37 (R8): forget rig state for nodes/objects that are gone (called from the effect restore). */
function pruneCameraRigs(/** @type {Map<string, any>} */ active) {
	for (const key of cameraRigState.keys()) {
		const [id, uuid] = key.split('|');
		if (!(active.get(uuid) ?? []).some((/** @type {any} */ a) => a.id === id && a.type === 'camerarig')) cameraRigState.delete(key);
	}
	// 64-2d: the same for Camera Follow 2D
	sprite2dRuntime()?.pruneFollow2d((/** @type {string} */ id, /** @type {string} */ uuid) => (active.get(uuid) ?? []).some((/** @type {any} */ a) => a.id === id && a.type === 'follow2d'));
}

/**
 * Walk the waypoint polyline at constant speed (arc-length parameterized),
 * looping or ping-ponging, facing along the path. Waypoints are absolute
 * world points, so the object's base position is ignored while patrolling.
 * @param {any} object @param {any} data @param {number} time
 */
function applyPathPatrol(object, data, time) {
	const points = data.points ?? [];
	if (points.length < 2) return;
	const speed = data.speed ?? 1;
	const loop = (data.mode ?? 'loop') === 'loop';

	// segment lengths (loop closes the polyline)
	const segments = [];
	let total = 0;
	const count = loop ? points.length : points.length - 1;
	for (let i = 0; i < count; i++) {
		const a = points[i];
		const b = points[(i + 1) % points.length];
		const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
		segments.push({ a, b, length });
		total += length;
	}
	if (total <= 0) return;

	let distance;
	let reverse = false;
	if (loop) {
		distance = (time * speed) % total;
	} else {
		const cycle = (time * speed) % (2 * total);
		reverse = cycle > total;
		distance = reverse ? 2 * total - cycle : cycle;
	}
	for (const segment of segments) {
		if (distance > segment.length) {
			distance -= segment.length;
			continue;
		}
		const t = segment.length > 0 ? distance / segment.length : 0;
		const { a, b } = segment;
		object.position.set(
			a[0] + (b[0] - a[0]) * t,
			a[1] + (b[1] - a[1]) * t,
			a[2] + (b[2] - a[2]) * t
		);
		object.rotation.y = reverse
			? Math.atan2(a[0] - b[0], a[2] - b[2])
			: Math.atan2(b[0] - a[0], b[2] - a[2]);
		return;
	}
}

// PFX-C follow-up: the loop body, split from its scheduler. window.rAF is
// SUSPENDED during an immersive WebXR session (the browser only services
// session.requestAnimationFrame), which froze every flow animation AND physics
// (the postTick) the moment a headset went on. Scene.svelte pumps this from
// threlte's task loop (setAnimationLoop — XR-aware) while presenting; the
// timestamp guard makes a double delivery (both loops in one frame) a no-op.
// --- 48 D1: THE NODE GRAPH DEBUGGER ----------------------------------------------------------
//
// Values here are a pure function of (graph, time, trigger log) and an event is a stamp in the
// log, so a pause is two frozen inputs: the clock (`viewTime`) and a COPY of the log
// (`viewTriggers`). The live log keeps taking every event — yours and other players' — exactly as
// before, and each one also QUEUES here; Step folds the next one into the copy through
// `nextTriggerLog`, the function the live log uses, or moves the clock to the next Delay /
// Sequence moment. Resume drops the copy: the live log already holds everything, so the local
// view simply rejoins the game, which never stopped for anybody else.
//
// What runs where during a pause (QUESTIONS-48-debugger Q2): the GRAPH (effects, HUD, game nodes,
// sounds) runs over the paused view; module frame tasks, the kit, behaviour timers and physics
// stay on the live clock; and with other players connected, the work they depend on — physics
// actions, spawns, behaviour inputs — stays live too, while the shared writes go to the overlay.
//
// Zero cost when idle: the tick and applyNodeTrigger test `dbg.armed` and nothing else.

/** the paused view's copy of the log, null while running @type {null | Record<string, {count: number, lastT: number}>} */
let viewTriggers = null;
/** the debug clock (synced seconds-of-the-day, like every stamp) */
let viewTime = 0;
/** true while the tick evaluates the paused view (derived pulses then belong to the view) */
let inDebugTick = false;
/** events that arrived during the pause, in arrival order @type {{nodeId: string, t: number, walkId: string, walkHandle: string|null}[]} */
let debugQueue = [];
let debugDropped = 0;
/** the paused view's own derived-moment dedupe @type {Map<string, number>} */
let viewScheduled = new Map();
/** what a sandboxed pause restores on Resume @type {null | {lastGameState: string, pauseFrozeAt: number|null, pauseOffset: number, pauseSpans: PauseSpan[]}} */
let pauseSaved = null;
/** where the view stands @type {null | {nodeId: string|null, why: 'breakpoint'|'step'|'moment'|'pause', bp: string|null}} */
let debugAt = null;
/** the last LIVE tick's time while armed (a scheduled moment between two ticks is a hit) @type {number|null} */
let lastLiveTime = null;
/** Step was pressed with nothing queued: the next event is stepped as it arrives */
let stepWaiting = false;
let debugSteps = 0;
let debugPublishedAt = 0;
let debugDirty = false;
let debugStatusJson = '';
/** @type {{version: number, edges: any[] | null, reach: Map<string, {handle: string|null, bp: string}[]>}} */
let debugReach = { version: -1, edges: null, reach: new Map() };

function reachNow() {
	if (debugReach.version !== dbg.version || debugReach.edges !== edges)
		debugReach = { version: dbg.version, edges, reach: breakpointReach(dbg.breakpoints, edges) };
	return debugReach.reach;
}

/** step out of the paused view for work on the live clock, and back (only while paused) */
function toLive() {
	inDebugTick = false;
	logicClock = null;
}
function toView() {
	inDebugTick = true;
	logicClock = viewTime;
}

/** the live clock if the last armed tick is recent, else now — the frame the user is looking at */
function shownTime() {
	const now = syncedNow();
	return lastLiveTime !== null && Math.abs(now - lastLiveTime) < 0.5 ? lastLiveTime : now;
}

/**
 * Does this event reach a breakpoint? Either directly (the node that fired, or an edge out of it on
 * the firing handle) or through the PUSH state it moves: a Counter / Latch / Once the event bumps is
 * an event for whatever reads it.
 * @param {string} nodeId @param {number} t @param {string} walkId @param {string|null} walkHandle @returns {string|null}
 */
function eventHitsBreakpoint(nodeId, t, walkId, walkHandle) {
	if (!dbg.breakpoints.size) return null;
	const reach = reachNow();
	const direct = breakpointHit(dbg.breakpoints, reach, walkId, walkHandle);
	if (direct) return direct;
	/** @type {string[]} */
	const touched = [];
	nextTriggerLog(get(flowTriggers), nodeId, t, walkId, walkHandle, touched);
	for (const id of touched) {
		if (id === nodeId) continue;
		const hash = id.indexOf('#');
		const bp = hash > 0 ? breakpointHit(dbg.breakpoints, reach, id.slice(0, hash), id.slice(hash + 1)) : breakpointHit(dbg.breakpoints, reach, id, null);
		if (bp) return bp;
	}
	return null;
}

/**
 * applyNodeTrigger's debugger half. True = the event belongs to the paused view alone (a pulse
 * the view's own tick derived) and must not reach the live log.
 * @param {string} nodeId @param {number} t @param {boolean} replicate @param {boolean} received
 * @param {string} walkId @param {string|null} walkHandle
 */
function debugIntercept(nodeId, t, replicate, received, walkId, walkHandle) {
	const localOnly = !replicate && !received;
	if (viewTriggers) {
		// a Delay moment, an On Game State, an All Players the VIEW's tick derived: the live log
		// derives its own when it resumes (and the live dedupe map never saw this one)
		if (inDebugTick && localOnly) {
			viewTriggers = nextTriggerLog(viewTriggers, nodeId, t, walkId, walkHandle);
			return true;
		}
		if (sharedOverlay && localOnly) sharedOverlay.localStamps.add(t);
		debugDropped += enqueue(debugQueue, { nodeId, t, walkId, walkHandle });
		debugDirty = true;
		return false;
	}
	const bp = eventHitsBreakpoint(nodeId, t, walkId, walkHandle);
	if (!bp) return false;
	// the copy is taken BEFORE the live log takes this event, so the breakpoint node has not
	// seen it yet: paused AT the node, and the first Step is this event
	enterDebugPause('breakpoint', walkId, bp);
	if (sharedOverlay && localOnly) sharedOverlay.localStamps.add(t);
	debugQueue.push({ nodeId, t, walkId, walkHandle });
	return false;
}

/** @param {'breakpoint'|'step'|'moment'|'pause'} why @param {string|null} nodeId @param {string|null} bp @param {number} [at] */
function enterDebugPause(why, nodeId, bp, at = shownTime()) {
	viewTriggers = get(flowTriggers);
	viewTime = at;
	viewScheduled = new Map(scheduledFired);
	debugQueue = [];
	debugDropped = 0;
	stepWaiting = false;
	debugSteps = 0;
	/** @type {any} */
	const peer = get(peers);
	const others = (peer?.openedPeers?.size ?? 0) > 0;
	sharedOverlay = others ? { game: { ...get(gameState), vars: { ...get(gameState).vars } }, localStamps: new Set() } : null;
	pauseSaved = { lastGameState, pauseFrozeAt, pauseOffset, pauseSpans };
	debugAt = { nodeId, why, bp };
	setDebugPaused(true);
	debugDirty = true;
}

function resumeDebug() {
	if (!viewTriggers) return;
	if (sharedOverlay) {
		// the other players' games made the shared write for every stamp they saw. Mark the stamp
		// each of those nodes would act on as handled, or Resume replays it as a very late peer —
		// the double count the overlay exists to prevent, one frame later.
		const live = { triggers: get(flowTriggers) };
		for (const node of nodes) {
			if (node.type !== 'setgamestate' && !(node.type === 'setvariable' && node.data?.scope !== 'player')) continue;
			const stamp = triggerStampFor(node.id, live);
			if (stamp !== null && !sharedOverlay.localStamps.has(stamp)) gameActed.set(node.id, stamp);
		}
		if (pauseSaved) ({ lastGameState, pauseFrozeAt, pauseOffset, pauseSpans } = pauseSaved);
	}
	viewTriggers = null;
	viewScheduled = new Map();
	sharedOverlay = null;
	pauseSaved = null;
	debugQueue = [];
	debugAt = null;
	stepWaiting = false;
	lastLiveTime = null;
	setDebugPaused(false);
	debugDirty = true;
	// said NOW, not on the next publish: with nothing left armed there is no next publish, and a
	// stale 'paused' would free the pointer the next time Play starts (HudLayer reads it)
	debugStatusJson = '';
	debugStatus.update((st) => ({ ...st, mode: dbg.armed ? 'running' : 'off', at: null, queued: 0, dropped: 0, next: '', waiting: false, sandboxed: false }));
}

/** the earliest Delay / Sequence moment after the debug clock, in the paused view @returns {null | {at: number, nodeId: string}} */
function nextViewMoment() {
	const vctx = { triggers: viewTriggers };
	const clock = logicClock;
	logicClock = viewTime;
	/** @type {null | {at: number, nodeId: string}} */
	let best = null;
	for (const node of nodes) {
		if (!SCHEDULED_TYPES.includes(node.type)) continue;
		for (const handle of scheduleHandles(node.type)) {
			const at = scheduledMoment(node, handle, vctx, new Set([node.id]));
			if (at !== null && at > viewTime + 1e-6 && (!best || at < best.at)) best = { at, nodeId: node.id };
		}
	}
	logicClock = clock;
	return best;
}

function debugStep() {
	const moment = nextViewMoment();
	const choice = chooseStep(debugQueue, moment ? moment.at : null);
	if (choice.kind === 'wait') {
		stepWaiting = true;
		debugDirty = true;
		return;
	}
	stepWaiting = false;
	debugSteps++;
	if (choice.kind === 'moment' && moment) {
		viewTime = moment.at;
		debugAt = { nodeId: moment.nodeId, why: 'moment', bp: dbg.breakpoints.has(moment.nodeId) ? moment.nodeId : null };
	} else {
		const ev = /** @type {{nodeId: string, t: number, walkId: string, walkHandle: string|null}} */ (debugQueue.shift());
		viewTriggers = nextTriggerLog(/** @type {any} */ (viewTriggers), ev.nodeId, ev.t, ev.walkId, ev.walkHandle);
		viewTime = Math.max(viewTime, ev.t);
		debugAt = { nodeId: ev.walkId, why: 'step', bp: breakpointHit(dbg.breakpoints, reachNow(), ev.walkId, ev.walkHandle) };
	}
	debugDirty = true;
}

/**
 * A Delay / Sequence moment that passed between two live ticks on an edge into a breakpoint (or on
 * a breakpoint that IS a Delay). Pulled consumers see a moment the frame it passes, before its push
 * reaches applyNodeTrigger, so this check runs ahead of the tick.
 * @param {number} from @param {number} to @returns {null | {bp: string, source: string}}
 */
function scheduledBreakpointHit(from, to) {
	const live = { triggers: get(flowTriggers) };
	for (const bp of dbg.breakpoints) {
		const node = nodeById(nodes, bp);
		if (!node) continue;
		/** @type {[any, string|null][]} */
		const sources = [];
		if (SCHEDULED_TYPES.includes(node.type)) for (const handle of scheduleHandles(node.type)) sources.push([node, handle]);
		for (const edge of edgesInto(edges, bp)) {
			const source = nodeById(nodes, edge.source);
			if (source && SCHEDULED_TYPES.includes(source.type)) sources.push([source, edge.sourceHandle ?? null]);
		}
		for (const [source, handle] of sources) {
			const at = scheduledMoment(source, handle, live, new Set([source.id]));
			if (at !== null && at > from && at <= to) return { bp, source: source.id };
		}
	}
	return null;
}

/** Consume the panel's request and run the step / pause / breakpoint checks for this tick. @param {number} liveTime */
function debugTickBegin(liveTime) {
	const req = dbg.request;
	dbg.request = null;
	if (viewTriggers) {
		if (req === 'resume') resumeDebug();
		else if (req === 'step' || (stepWaiting && debugQueue.length)) debugStep();
	} else if (req === 'pause') enterDebugPause('pause', null, null);
	else if (lastLiveTime !== null && liveTime - lastLiveTime > 0 && liveTime - lastLiveTime < 0.5) {
		const hit = scheduledBreakpointHit(lastLiveTime, liveTime);
		// the view stands on the last frame shown, so the moment has not passed in it yet
		if (hit) enterDebugPause('breakpoint', hit.source, hit.bp, lastLiveTime);
	}
	if (!viewTriggers) lastLiveTime = liveTime;
}

/** 102b-flows: the debugger's line for a set — null for every node that touches no many-target selector @param {any} node */
function debugSetText(node) {
	const name = (/** @type {string} */ u) => objectNameOf(u);
	const core = selectorCoreNow();
	/** @param {string[]} list */
	const say = (list) => (core ? core.describeSet(list, name, 6) : list.length + ' objects');
	if (node.type === 'objectselector') return isManySelector(node.data) ? 'Resolves to ' + say([...selectorTargets(node)]) : null;
	const sels = manySelectorsReached(node.id);
	if (!sels.length) return null;
	/** @type {Set<string>} */
	const all = new Set();
	for (const id of sels) for (const u of selectorTargets(nodeById(nodes, id))) all.add(u);
	const fired = firedObjects.get(node.id);
	return 'Acts on ' + say([...all]) + (fired ? ' · fired last for ' + (objectNameOf(fired) ?? 'an object') : '');
}

/** a node's name as the panel shows it @param {any} node */
function debugLabel(node) {
	if (!node) return '?';
	const label = typeof node.data?.label === 'string' && node.data.label.trim() ? node.data.label.trim() : '';
	return label || findNodeSpec(node.type)?.label || node.type;
}

/** @param {string} v */
function objectNameOf(v) {
	if (!/^[0-9a-f-]{36}$/i.test(v)) return null;
	return sceneObjects?.getObjectByProperty('uuid', v)?.name || null;
}

/** One wire's reading at the view's clock. @param {any} edge @param {any} source @param {number} time @param {any} ctx */
function wireReading(edge, source, time, ctx) {
	if (!source) return { kind: /** @type {'event'|'value'} */ ('value'), text: '—', high: false };
	if (outputHandleType(source.type, edge.sourceHandle) === 'event') {
		const pulse = formatPulse(stampOfSource(edge, ctx, new Set()), time, num(source.data?.pulse ?? 0.3));
		return { kind: /** @type {'event'|'value'} */ ('event'), text: pulse.text, high: pulse.high };
	}
	const v = unwrapHandle(evalNode(source, nodes, edges, time, new Set(), ctx), edge);
	return { kind: /** @type {'event'|'value'} */ ('value'), text: formatValue(v, objectNameOf), high: false };
}

/** What the panel shows: status always, values while it is open. @param {number} time @param {any} ctx @param {number} now */
function publishDebug(time, ctx, now) {
	const paused = !!viewTriggers;
	if (!debugDirty && now - debugPublishedAt < (paused ? 500 : 150)) return;
	debugPublishedAt = now;
	debugDirty = false;
	const head = debugQueue[0];
	// the BREAKPOINT names the stop (the event's source is the node that fired into it)
	const atId = debugAt?.bp ?? debugAt?.nodeId ?? null;
	const atNode = atId ? nodeById(nodes, atId) : null;
	const status = {
		mode: /** @type {'off'|'running'|'paused'} */ (paused ? 'paused' : 'running'),
		playing: dbg.playing,
		xr: dbg.xr,
		at: debugAt ? { nodeId: debugAt.nodeId, label: atNode ? debugLabel(atNode) : debugAt.why === 'pause' ? 'Paused' : '?', why: debugAt.why, bp: debugAt.bp } : null,
		queued: debugQueue.length,
		dropped: debugDropped,
		next: head ? debugLabel(nodeById(nodes, head.walkId)) : '',
		waiting: stepWaiting,
		sandboxed: !!sharedOverlay,
		steps: debugSteps
	};
	const json = JSON.stringify(status);
	if (json !== debugStatusJson) {
		debugStatusJson = json;
		debugStatus.set(status);
	}
	// a hit opens the panel (a pause nobody can see is a frozen game)
	if (paused && !dbg.open) debugOpen.set(true);
	if (!dbg.open) return;
	const focusId = dbg.focus ?? debugAt?.bp ?? debugAt?.nodeId ?? [...dbg.breakpoints][0] ?? null;
	const focus = focusId ? nodeById(nodes, focusId) : null;
	/** @type {any[]} */
	const inputs = [];
	/** @type {any[]} */
	const outputs = [];
	if (focus) {
		for (const edge of edgesInto(edges, focus.id)) {
			const source = nodeById(nodes, edge.source);
			const r = wireReading(edge, source, time, ctx);
			inputs.push({ edgeId: edge.id, nodeId: edge.source, label: debugLabel(source), handle: edge.targetHandle ?? '', ...r });
		}
		for (const edge of edges) {
			if (edge.source !== focus.id) continue;
			const r = wireReading(edge, focus, time, ctx);
			outputs.push({ edgeId: edge.id, nodeId: edge.target, label: debugLabel(nodeById(nodes, edge.target)), handle: edge.targetHandle ?? '', ...r });
		}
	}
	const watches = dbg.watches.map((w) => {
		const key = watchKey(w);
		if (w.kind === 'var') return { key, label: w.key, text: formatValue(viewGameVar(w.key, undefined)), missing: false };
		if (w.kind === 'player') return { key, label: w.key + ' (mine)', text: formatValue(myPeerVar(w.key, undefined)), missing: false };
		const node = nodeById(nodes, w.key);
		if (!node) return { key, label: w.key.slice(0, 8), text: 'not in this scene', missing: true };
		const label = debugLabel(node) + (w.handle ? '.' + w.handle : '');
		if (outputHandleType(node.type, w.handle) === 'event') {
			const entry = ctx.triggers?.[w.key];
			const pulse = formatPulse(entry?.lastT ?? null, time, num(node.data?.pulse ?? 0.3));
			return { key, label, text: pulse.text, missing: false };
		}
		const v = evalNode(node, nodes, edges, time, new Set(), ctx);
		return { key, label, text: formatValue(w.handle ? unwrapHandle(v, { sourceHandle: w.handle }) : v, objectNameOf), missing: false };
	});
	const eventless = !!focus && outputType(focus.type) !== 'event' && !SCHEDULED_TYPES.includes(focus.type) && !inputs.some((r) => r.kind === 'event');
	// 78 F26: a trigger node says when it was last checked and what blocks it
	const why = focus && WHY_TYPES.has(focus.type) ? whySentence(lastCheck(focus.id), standingWhy(focus, time, ctx)) : null;
	// 102b-flows: a many-target selector says what it resolves to; a node wired into one, what it acts on
	const set = focus ? debugSetText(focus) : null;
	debugValues.set({ focus: focus ? { id: focus.id, label: debugLabel(focus), type: focus.type, eventless, why, ...(set ? { set } : {}) } : null, inputs, outputs, watches });
}

/** test/debug view of the runtime half */
export function flowDebugRuntime() {
	return {
		paused: !!viewTriggers,
		viewTime,
		queued: debugQueue.map((e) => ({ ...e })),
		at: debugAt,
		sandboxed: !!sharedOverlay,
		overlay: sharedOverlay ? { state: sharedOverlay.game.state, vars: { ...sharedOverlay.game.vars } } : null,
		viewTriggers: viewTriggers ? { ...viewTriggers } : null,
		steps: debugSteps,
		waiting: stepWaiting
	};
}

/**
 * The live readout: the value of every node that gives one, for the cards, the ⓘ panel and a module's `nodeValue`.
 * @param {number} time @param {any} ctx @param {any[]} nodes @param {any[]} edges @returns {Record<string, any>}
 */
function readoutOf(time, ctx, nodes, edges) {
	/** @type {Record<string, any>} */
	const values = {};
	/** @type {Map<string, boolean>} */
	const reads = new Map();
	for (const node of nodes) {
		let read = reads.get(node.type);
		if (read === undefined) {
			read =
				// H5: objectflow returns a handle MAP, not a scalar — no card readout
				// A1: a module value node gets the same on-card live readout for free
				((valueTypes.includes(node.type) || !!moduleValueNodes[node.type]) && node.type !== 'objectflow') ||
				// 36 (U10): a behaviour's state outputs (the ⓘ panel's wired rows read them)
				node.type === 'behaviour' ||
				// 37 (R6): the multiplexer card shows what its `value` output carries
				node.type === 'switcher';
			reads.set(node.type, read);
		}
		// 34 D3: a value script's card shows its outputs (a handle map, read per name)
		if (read || (node.type === 'script' && isScriptValue(node.data))) values[node.id] = evalNode(node, nodes, edges, time, new Set(), ctx);
	}
	return values;
}

/**
 * Does running this node do more than give its value? A module's value node is the module's own code; a Script
 * reports its errors on its card and in Play; a Timer runs what is wired into it at another time. The app's own
 * nodes and the library functions it runs natively only read (a library node that holds an error still runs, so a
 * mended one clears it). @param {any} node @param {Record<string, any>} errors
 */
function readoutRuns(node, errors) {
	if (node.type === 'timer' || moduleValueNodes[node.type]) return true;
	if (node.type !== 'script' || !isScriptValue(node.data)) return false;
	const cn = codeNode(node.data);
	return !cn?.ok || !cn.native || !!errors[node.id];
}

/** the readout nobody asked for yet, as of the tick it was due @type {{ time: number, ctx: any, nodes: any[], edges: any[] } | null} */
let readoutOwed = null;
onFlowValuesRead(() => {
	const owed = readoutOwed;
	if (!owed) return;
	readoutOwed = null;
	try {
		flowValues.set(readoutOf(owed.time, owed.ctx, owed.nodes, owed.edges));
	} catch (error) {
		noteFrameFailure('live readout', error);
	}
});

let lastRunAt = -1000;
/** 27-C: per-frame failures are rate-limited per KIND — first three, then one per 300.
 * A throwing frame task is the loudest thing in the app otherwise, and the noise is what
 * costs you the first failure. @type {Record<string, number>} */
const frameFailCounts = {};

/** @param {string} kind @param {unknown} error */
function noteFrameFailure(kind, error) {
	const n = (frameFailCounts[kind] = (frameFailCounts[kind] ?? 0) + 1);
	if (n <= 3 || n % 300 === 0) log('warn', 'flow', kind + ' failed (' + n + ')', String(error));
}

/**
 * The effect pass's object lookup: the scene is walked once, not once per driven object. A hit is taken only while it
 * still hangs in the scene under that uuid (an effect may take an object out); anything else asks the scene itself.
 * @param {number} many how many objects are driven @returns {(uuid: string) => any}
 */
function objectFinder(many) {
	const search = (/** @type {string} */ uuid) => sceneObjects?.getObjectByProperty('uuid', uuid);
	if (many < 8) return search;
	/** @type {Map<string, any>} */
	const found = new Map();
	sceneObjects.traverse((/** @type {any} */ o) => {
		if (!found.has(o.uuid)) found.set(o.uuid, o); // the first one wins, as in the search
	});
	return (uuid) => {
		const hit = found.get(uuid);
		if (hit?.uuid === uuid) for (let o = hit; o; o = o.parent) if (o === sceneObjects) return hit;
		return search(uuid);
	};
}

/** a type that can act on an object (the module registry fills later, so this is asked again every tick); a
 * Script is one until its data says it gives a value @param {any} type */
const isEffectType = (type) => type === 'script' || animationTypes.includes(type) || !!moduleEffects[type];
/** @param {any} type */
const namesTarget = (type) => DIRECT_TARGET_TYPES.has(type);
/** @param {any} type */
const isPhysicsAction = (type) => PHYSICS_ACTION_TYPES.has(type);

/** @param {number} now */
function runTick(now) {
	poseStage = new Map(); // 96 R5: refilled by this tick's effect pass
	if (failTicksRemaining > 0) {
		failTicksRemaining--;
		throw new Error('forced tick failure (test hook)');
	}
	if (now - lastRunAt < 3) return;
	lastRunAt = now;
	idx().verify();
	selectorEpoch++; // 102b-flows: many-target selector sets re-resolve once this tick
	// wall clock (wrapped daily to keep float noise low) -> same phase on every peer
	// 21-E5: POLL THE GAMEPAD FIRST, ahead of runtimeCtx(). There is no event for a
	// stick, so a pad must be polled — and doing it HERE rather than from a loop of
	// inputRuntime's own is deliberate: a second requestAnimationFrame is a second
	// callback queue, and whichever ran first would decide whether this frame's press
	// reached this frame's graph. Doing it before runtimeCtx() means an edge published
	// now lands in THIS tick's trigger snapshot, exactly as a keydown arriving between
	// frames would. (It also rides pumpFlowTick, so a pad works in a headset for free.)
	phaseBegin(PHASE_INPUT); // 34 PF: CPU phases (one boolean test unless a detailed recording runs)
	inputRuntimeRef?.pollGamepads();
	phaseEnd(PHASE_INPUT);
	phaseBegin(PHASE_FLOW);
	const liveTime = synced ? (sessionNow() % 86400000) / 1000 : now / 1000;
	// 48 D1: the debugger. Idle = this one property test. Leaving Play (or entering a headset)
	// while paused rejoins the live game.
	if (dbg.armed) debugTickBegin(liveTime);
	else if (viewTriggers) resumeDebug();
	const paused = viewTriggers !== null;
	// paused: the GRAPH evaluates over the frozen clock and the copy of the log
	const time = paused ? viewTime : liveTime;
	// 15+16: a script's `elapsed`; a debugger pause holds it with the rest of the graph
	const inPlay = get(isLocked) === true;
	if (!paused) setScriptElapsed(elapsedNow({ round: viewGame().startedAt ? gameElapsed() : null, playing: inPlay, now: now / 1000 }, elapsedAnchor));
	// 116: code not made here: the Play-only rows read this, and each foreign runtime's frame budget closes here
	setScriptPlaying(inPlay);
	foreignFrame();
	const ctx = runtimeCtx(viewTriggers ?? undefined); // 134: scene + trigger state for the evaluators
	if (paused) toView();
	// what other players depend on stays LIVE through a pause that holds a sandbox (they are connected)
	const ownLive = paused && !!sharedOverlay;
	const ownTime = ownLive ? liveTime : time;
	const ownCtx = ownLive ? runtimeCtx() : ctx;

	// collect active animations per scene object
	// H5: inject the scene graph's wired values into each embedded object flow
	// BEFORE effects run, so Flow Inputs read this tick's scene values
	/** @type {Record<string, Record<string, any>>} */
	const nextInputs = {};
	idx().ofType('objectflow').forEach((embed) => {
		const target = embed.data?.flowUuid;
		if (!target) return;
		const bucket = nextInputs[target] ?? (nextInputs[target] = {});
		edgesInto(edges, embed.id).forEach((e) => {
			if (!e.targetHandle) return;
			const src = nodeById(nodes, e.source);
			if (!src) return;
			const v = unwrapHandle(evalNode(src, nodes, edges, time, new Set(), ctx), e);
			if (v !== undefined) bucket[e.targetHandle] = v;
		});
	});
	graphInputs = nextInputs;

	const active = new Map(); // uuid -> anim nodes
	// 21-F2: read the gate ONCE per tick, not once per node
	const playActive = gamePlayActive();
	// 78 F6: "Animate in editor" off — every MOTION node stands down outside Play mode the same way,
	// so its object rests at its authored pose (and comes back to the shared clock when it is on)
	const motionRests = !editorMotionOn && get(isLocked) !== true;
	/**
	 * 21-F2: a Visibility node the recipe marked `whilePlaying` STANDS DOWN outside play.
	 * Dropping it out of `active` (rather than skipping its apply) is the whole fix: the
	 * restore loop below then hands the object back to its base and FORGETS it, so nothing
	 * writes `object.visible` again and the object list can hide and show it normally. A
	 * gate inside applyAnimation would have left restoreBase re-asserting the base every
	 * frame, which is the same bug with one more step.
	 *
	 * R3a GENERALIZED it from the Visibility node to ANY effect node: the param
	 * is opt-in per node and only the recipe ever stamped it, so every existing graph is
	 * byte-identical — and a MODULE effect that hides an object (the collectible module)
	 * gets the restore-loop hand-back for free instead of reimplementing it wrong.
	 * @param {any} node
	 */
	const dormant = (node) => (!!node.data?.whilePlaying && !playActive) || (motionRests && EDITOR_MOTION_TYPES.has(node.type));
	/** @param {any} node */
	const isEffectNode = (node) =>
		(animationTypes.includes(node.type) ||
			!!moduleEffects[node.type] ||
			(node.type === 'script' && !isScriptValue(node.data))) && // 34 D3: outputs = a value
		!dormant(node);
	if (sceneObjects) {
		// the nodes that may be an effect with somewhere to go. What their DATA says (dormant, a script's
		// outputs, the target, a muted object) is asked below, every frame
		const candidates = idx().effects(isEffectType, namesTarget);
		candidates.edges.forEach((edge) => {
			const source = nodeById(nodes, edge.source);
			if (!source || !isEffectNode(source)) return;
			// 102b-flows: a many-target selector fans the effect out over its whole set
			for (const uuid of targetUuidsOf(edge)) {
				if (!active.has(uuid)) active.set(uuid, []);
				active.get(uuid).push(source);
			}
		});
		// 2.0-n3b (G27): a Collect with "Hide when collected" hides its pickup while it is taken — a Visibility
		// effect fed by "Pickup available?", so the restore loop hands the object back outside play and when
		// the node goes. Only an explicit `hide: true` (a saved node without the key keeps showing).
		if (playActive) for (const hide of pickupHideEffects(time, ctx)) {
			if (!active.has(hide.uuid)) active.set(hide.uuid, []);
			active.get(hide.uuid).push(hide.anim);
		}
		// H1: object-graph effects with no explicit selector target their owner
		candidates.nodes.forEach((node) => {
			if (!isEffectNode(node)) return;
			const uuid = directTargetOf(node) ?? implicitOwnerOf(node); // 85b R10: a named target first
			if (!uuid) return;
			if (!active.has(uuid)) active.set(uuid, []);
			if (!active.get(uuid).includes(node)) active.get(uuid).push(node);
		});
	}

	pruneCameraRigs(active); // 37 (R8): a rig that stopped starts from the camera's pose next time
	// 96 R2: every bone a script posed last tick goes back first; a script that still runs poses it again below,
	// one that stopped, was deleted, is paused or failed has let go of it (96 union: only what a script posed
	// from THIS tick; the pose stage takes its own back, see preparePoseStage)
	restoreScriptBones(false);
	const objectOf = objectFinder(active.size);
	// restore objects whose animations were disconnected/deleted
	baseState.forEach((base, uuid) => {
		if (!active.has(uuid)) {
			const object = objectOf(uuid);
			if (object) restoreBase(object, base);
			if (object && shownLastTick.has(uuid)) noteShown(uuid, object.visible);
			shownLastTick.delete(uuid);
			baseState.delete(uuid);
		}
	});

	/** 40 F15: the Body Wave (node, object) keys still driven this tick @type {Set<string>} */
	const liveWaves = new Set();
	lastActive = active;
	active.forEach((anims, uuid) => {
		const object = objectOf(uuid);
		if (!object) {
			baseState.delete(uuid);
			shownLastTick.delete(uuid);
			return;
		}
		// somebody else owns the POSE (a drag, a ride, a dynamic body for the run) — so no
		// base restore and no pose effects, but the writers that touch no pose still run
		if (suspended.has(uuid)) {
			anims.forEach((/** @type {any} */ anim) => {
				if (POSE_FREE_EFFECTS.has(anim.type))
					applyAnimation(object, baseState.get(uuid) ?? captureBase(object), anim, effectTime(time), ctx);
			});
			return;
		}
		// 65-servo: an object driven ONLY by constraint effects (Set Constraint Weight / Target, Set Joint
		// Target) gets no flow base: those write no pose, and the constraint runtime keeps the authored pose
		// itself. A flow base captured while the object stood posed would be put back by every park, so a
		// save or a GLTF export carried the constrained pose as authored.
		if (anims.every((/** @type {any} */ a) => CONSTRAINT_EFFECTS.has(a.type))) {
			if (baseState.has(uuid)) {
				restoreBase(object, /** @type {any} */ (baseState.get(uuid)));
				baseState.delete(uuid);
			}
			anims.forEach((/** @type {any} */ anim) => applyAnimation(object, null, anim, effectTime(time), ctx));
			return;
		}
		if (!baseState.has(uuid)) baseState.set(uuid, captureBase(object));
		const base = baseState.get(uuid);
		// 96 R5: a PART of an animated model (a bone, a named node) is posed in the POSE STAGE —
		// mixer -> these effects -> constraints, from Scene's frame task — so nothing here writes it
		const staged = !!animImportsRef?.animatedPartRoot?.(object);
		// reset to base, then let each animation add its offset
		if (!staged) restoreBase(object, base);
		// 21-E3: EFFECTS evaluate on the pause-folded clock, so a paused world holds its
		// pose and resumes where it froze instead of jumping the gap. Sounds/particles
		// take the same clock below; value/HUD/game nodes keep the real one.
		// 40 F15: the motion FOLLOWERS (Orient to Velocity, Body Wave) read what the movers
		// wrote this frame, so they apply last whatever order the graph lists them in (a stable
		// sort — every graph without them keeps its order byte-for-byte)
		const ordered = anims.some((/** @type {any} */ a) => MOTION_PHASE[a.type])
			? [...anims].sort((/** @type {any} */ a, /** @type {any} */ b) => (MOTION_PHASE[a.type] ?? 0) - (MOTION_PHASE[b.type] ?? 0))
			: anims;
		if (staged) {
			for (const anim of ordered) if (anim.type === 'bodywave') liveWaves.add(anim.id + '|' + object.uuid);
			poseStage.set(uuid, { object, base, anims: ordered, time: effectTime(time), ctx });
			return;
		}
		// 96 union: a Script that poses this model's bones runs in the pose stage (after the mixers)
		const posing = ordered.some(posesBones) ? ordered.filter(posesBones) : null;
		ordered.forEach((/** @type {any} */ anim) => {
			if (anim.type === 'bodywave') liveWaves.add(anim.id + '|' + object.uuid);
			if (posing && posing.includes(anim)) return;
			applyAnimation(object, base, anim, effectTime(time), ctx);
		});
		if (posing) poseStage.set(uuid, { object, base, anims: posing, time: effectTime(time), ctx, poses: true });
		noteShown(uuid, object.visible !== false);
	});
	// 40 F15: a Body Wave whose node or object went away puts its original materials back
	pruneBodyWaves(liveWaves);
	tickMotionNodes();
	// 85 N4: lights no node drives any more get their authored values back
	pruneLightNodes(liveLights);
	for (const k of [...lightOpens.keys()]) if (!liveLights.has(k)) lightOpens.delete(k);
	liveLights = new Set();
	// gaps-kits: a Mannequin with Idle sway on breathes (the Wind Sway deformer, gentle and windless)
	tickIdleSway(effectTime(time));
	softNow()?.settleSoftNodes(effectTime(time));
	// 85 N5: + a sway / water node that went away puts the original material back
	windRt?.tickWind(idx().ofType('setwind'), (/** @type {any} */ n) => resolveInputs(n, nodes, edges, time, ctx), effectTime(time), liveSway);
	liveSway = new Set();
	// 85 I2: a highlight that went away puts the authored glow back
	prunePressNodes(liveHighlights);
	liveHighlights = new Set();
	tickTweenNodes();
	tickAmbientNodes();
	tickPlayers = null;

	// NODE-01: the nodes with their own keyed runtime (`tickPairs` on the definition): sound and particles,
	// then (order 1) the animation players, in palette order; each gets this frame's live (node, object) pairs
	for (const [type, pairTick] of PAIR_TICKS) pairTick.run(tickPairsOf(type, pairTick, time, ctx), time, RT, ctx);

	// B6: physics ACTIONS, collected exactly like the animation pairs. Called
	// here — after the flow poses, before the physics post-tick hook — so an
	// impulse fired this frame integrates this frame.
	/** @type {{node: any, uuid: string}[]} */
	const physicsPairs = [];
	// 48 D1: physics actions + spawns belong to the physics INITIATOR, possibly this peer — with
	// other players connected they keep running live through a debugger pause (ownTime/ownCtx)
	if (ownLive) toLive();
	idx().wiresFrom('physics', isPhysicsAction).forEach((edge) => {
		const source = nodeById(nodes, edge.source);
		if (!source || !PHYSICS_ACTION_TYPES.has(source.type)) return;
		pushSelectorPairs(physicsPairs, edge, source, () => resolveInputs(source, nodes, edges, ownTime, ownCtx));
	});
	idx().where('physics', isPhysicsAction).forEach((node) => {
		if (!PHYSICS_ACTION_TYPES.has(node.type)) return;
		const uuid = implicitOwnerOf(node);
		const data = resolveInputs(node, nodes, edges, ownTime, ownCtx);
		// an explicit `target` input is a valid owner too, so a scene-graph node
		// needs no Object Selector edge at all
		if (uuid || typeof data.target === 'string' || nodeFireOf(node.type)?.whole?.(data))
			physicsPairs.push({ node: { ...node, data }, uuid: uuid ?? '' });
	});
	updatePhysicsActions(physicsPairs, ownCtx, ownTime);
	// B7: the spawner, immediately after the physics actions and for the same reason —
	// this runs before the physics post-tick hook, so a body created this frame is
	// stepped this frame instead of hanging for one.
	updateSpawnNodes(ownTime, ownCtx);
	updateDecalStampNodes(ownTime, ownCtx); // 102 M3
	if (ownLive) toView();
	// 31: a scene's own settings rows (only when the graph changed) and the pointing switch
	updateGameSettingNodes();
	updatePointGrabNodes(time, ctx);

	// A3: ONE HUD collection pass, on the sound/particle/playanim shape. What every
	// element SAYS is computed here from the already-replicated graph, which is why the
	// runtime half needs no message of its own (golden rule 8, deterministic).
	updateHudRuntime(time, ctx, now);
	// 21-D6: the game shell. Runs BEFORE the HUD pass would matter next frame, and reads
	// the same replicated trigger stamps, so every peer takes the same decisions.
	updateGameNodes(time, ctx);
	updatePlayEdgeNodes(time, ctx); // 78 F13: On Play start / stop
	if (!paused) updateAreaNodes(time, ctx); // gaps-logic-nodes: On Enter Area
	if (!paused) updateJointReached(); // 65-servo: a servo finished its move (derived on every peer)
	updateDialogueNodes(time, ctx); // 92-dialogue GC6 (lazy)
	hoverTargetUuids(); // 78 F2: cached on the graph; starts the hover input the first time one is watched
	// 48 D1: the kit and the behaviours keep their own (live) clocks through a debugger pause, and
	// behaviour inputs run on the authority — live with other players connected (ownCtx)
	if (paused) toLive();
	// 34 R2: the kit's authority turns due moments into changes; everyone re-sends what was
	// never acknowledged (after the game nodes, so a press this frame is already asked)
	updateTouchPickupNodes(time, ctx); // 78 F12: before the touch check tickKit runs
	updateRaceNodes(time, ctx); // gaps G2: the same, for race gates
	updateChaseNodes(time, ctx);
	tickKit();
	if (paused && !ownLive) toView();
	// 36 (U10): triggers wired INTO a behaviour's declared inputs run its handlers (authority)
	updateBehaviourInputs(ownTime, ownCtx);
	if (paused) toLive();
	// 34 R3 (D1): behaviours after the kit — the authority's due timers, every handler's state flush
	behavioursRef?.tickBehaviours();
	if (paused) toView();
	// 21-E6: the character controller, beside the game shell and for the same reason —
	// it reads the already-replicated graph and the same trigger stamps, so every peer
	// declares the same controller and reacts to the same pulses with no message.
	updateCharNodes(time, ctx);
	updateHudSetNodes(time, ctx);
	updateHudRowsNodes(time, ctx);
	// 21-G4: ...and the DERIVED list, after the edge-driven one — a scoreboard owns its
	// element outright, so it must have the last word on the rows in it.
	updateLeaderboardNodes(time, ctx);
	// 21-E4: Delay / Sequence / Once moments reach the PUSH consumers (Counter, a
	// Latch toggle, another Once). `ctx.triggers` is this tick's snapshot, so those see
	// the bump on the NEXT tick - one frame, the same latency every derived reaction
	// in this file has.
	updateDerivedPulses(ctx, paused ? viewScheduled : scheduledFired);
	// 102b-papercuts: a Script node's event outputs (never while the debugger holds a pause)
	if (!paused) updateScriptEvents(time, ctx);
	// ONE prune for the shared stale-stamp cutoffs, after every family has had its turn
	// to register this tick's nodes (physics runs first, then game, then character)
	pruneActionSeenAt();

	// live value/logic readouts (133): recompute ~6/s and publish for the cards
	if (now - lastValuesAt > 150) {
		lastValuesAt = now;
		readoutOwed = null;
		if (dbg.armed || flowValuesWanted()) flowValues.set(readoutOf(time, ctx, nodes, edges));
		else {
			// nobody reads it (Play, an export, the node editor closed): keep what it takes to answer a read, and
			// run only the code whose run is itself seen (an author's script reports its errors)
			readoutOwed = { time, ctx, nodes, edges };
			const errors = get(scriptErrors);
			for (const node of nodes) if (readoutRuns(node, errors)) evalNode(node, nodes, edges, time, new Set(), ctx);
		}
	}

	// H3: while a Key Press node's key is HELD locally, re-stamp its trigger
	// before the pulse expires so the output stays 1 (bounded re-broadcast,
	// ~3/s per held node)
	{
		// 21-E5: pad buttons re-stamp on the SAME rule and through the same code — a held
		// button is a held key as far as a graph is concerned. The two devices are read from
		// separate sets, so a Key Press node can never be kept high by a pad, nor the reverse.
		const held = inputRuntimeRef ? inputRuntimeRef.getInput().codes : new Set();
		const padHeld = inputRuntimeRef ? inputRuntimeRef.getGamepadButtons() : new Set();
		// 48 D1: a held key is a REAL input — it re-stamps on the live clock, and its stamps queue
		if (paused && (held.size || padHeld.size)) toLive();
		if (held.size || padHeld.size) {
			const trigs = get(flowTriggers);
			idx().where('key', (type) => !!nodeTriggerOf(type)?.key).forEach((node) => {
				const device = nodeTriggerOf(node.type)?.key; // NODE-01 part A (families/triggers.js)
				if (!device) return;
				const isPad = device === 'gamepad';
				if (!(isPad ? padHeld.has(node.data?.button) : held.has(node.data?.code))) return;
				// 21-E3: an 'up' node must stay silent while the key is held - its moment
				// is the release.
				if ((node.data?.edge ?? 'down') === 'up') return;
				const pulse = node.data?.pulse ?? 0.3;
				const last = trigs[node.id]?.lastT ?? -Infinity;
				if (liveTime - last > pulse * 0.66) applyNodeTrigger(node.id, syncedNow(), replicatesPulse(node), null, null, undefined, false, null, true);
			});
		}
		if (paused) toView();
	}

	// H5: harvest every object flow's declared outputs for the NEXT tick's
	// embedded Object Flow reads (one-frame latency by design)
	/** @type {Record<string, Record<string, any>>} */
	const nextOutputs = {};
	idx().ofType('flowoutput').forEach((node) => {
		if (!node.__graph || node.__graph === SCENE_GRAPH) return;
		const name = node.data?.name ?? 'out';
		(nextOutputs[node.__graph] ??= {})[name] = evalNode(node, nodes, edges, time, new Set(), ctx);
	});
	graphOutputs = nextOutputs;
	valueStats = { evals: ctx.evals, nodes: nodes.length, cuts: ctx.cuts };
	// 48 D1: what the Debugger panel shows (status, the focused node's wires, the watch list)
	if (dbg.armed) publishDebug(time, ctx, now);
	// 78 F7: the live line under each card of the graph the node editor shows (~4 Hz, only while shown)
	if (liveStatesWanted())
		publishLiveStates({
			nodes,
			now,
			time,
			motionTime: effectTime(time),
			motionRests: !editorMotionOn && get(isLocked) !== true,
			capturing: capturingPathNode,
			value: (node) => evalNode(node, nodes, edges, time, new Set(), ctx),
			pulseAt: (id) => ctx.triggers?.[id]?.lastT ?? null,
			// 78 F26: the trigger nodes' "why not" line
			why: (node) => (WHY_TYPES.has(node.type) ? whyCardLine(lastCheck(node.id), standingWhy(node, time, ctx)) : null),
			inert: effectActsOnNothing // 102b-papercuts
		});
	if (paused) toLive();
	phaseEnd(PHASE_FLOW);

	phaseBegin(PHASE_MODULES);
	moduleFrameTasks.forEach((task) => {
		try {
			task(liveTime); // 48 D1: modules are not graph logic — they keep the live clock through a pause
		} catch (error) {
			// 27-C: a module task that throws EVERY frame wrote 60 lines a second into the
			// ring, which evicts the context around the first failure — the only line that
			// says what broke. First three, then one per 300.
			noteFrameFailure('module frame task', error);
		}
	});
	phaseEnd(PHASE_MODULES);

	// P-A: physics steps AFTER the animation pass in the SAME frame, so the
	// order is deterministic: flow poses objects -> physics reads kinematic
	// targets -> world.step() -> physics writes dynamic results. One slot (a
	// dedicated hook, not a moduleFrameTask: those have no removal or ordering
	// guarantee); physics sets it on sim start and clears it on stop.
	if (postTick) {
		phaseBegin(PHASE_PHYSICS);
		try {
			postTick(now);
		} catch (error) {
			noteFrameFailure('post-tick hook', error);
		}
		phaseEnd(PHASE_PHYSICS);
	}
	// 78 F10: THIS peer's player against the scene's sensors — after the step, so a moving sensor
	// is tested where it is now. Only while this peer plays and some On Enter / On Exit exists.
	tickPlayerSensorNodes();
}

/** the node array the sensor-node check last ran on, and its answer */
let sensorNodesSeen = /** @type {any[] | null} */ (null);
let sensorNodesLive = false;
let playerSensorsRan = false;
/** 78 F10: run (or stand down) the local player's sensor probe */
function tickPlayerSensorNodes() {
	if (nodes !== sensorNodesSeen) {
		sensorNodesSeen = nodes;
		sensorNodesLive = nodes.some((/** @type {any} */ n) => n.type === 'onenter' || n.type === 'onexit');
	}
	if (sensorNodesLive && gameFeelActive() && physicsRef?.tickPlayerSensors) {
		try {
			physicsRef.tickPlayerSensors(localPlayerBody());
			playerSensorsRan = true;
		} catch (error) {
			noteFrameFailure('player sensors', error);
		}
	} else if (playerSensorsRan) {
		playerSensorsRan = false;
		physicsRef?.resetPlayerSensors?.();
	}
}

// 27-C (audit top-10 #3): ONE THROW USED TO END EVERY ANIMATION AND EVERY PHYSICS STEP
// FOR THE SESSION. `tick` called `runTick` and then re-armed the frame, so an exception
// escaped before `requestAnimationFrame` ran and nothing ever scheduled another frame —
// no error surfaced, the scene simply stopped moving. The frame is re-armed in a
// `finally`, which is the whole fix; the counter below is what stops a permanently
// broken graph burning a core at 60Hz with nobody watching.
const TICK_FAIL_LIMIT = 120; // ~2s of failing frames at 60Hz
let tickFails = 0;
/** TEST-ONLY: force the next N ticks to throw. There is no organic way in — every real
 * path into runTick (module tasks, the post-tick hook, scripts) is individually caught,
 * which IS this phase — so the threshold and the re-arm would otherwise be unprovable. */
let failTicksRemaining = 0;

/**
 * 27-D: a completed tick is what makes a restored snapshot TRUSTWORTHY. `autosave` arms
 * `restoreArmed` before it applies one; if that flag is still set at the next boot, the
 * restore never reached a clean frame, so the next boot offers the prompt with a warning
 * instead of auto-restoring the same scene into the same crash.
 *
 * Written straight to localStorage rather than through `autosave`: the import edge runs
 * autosave -> flowRuntime, and reversing it would close a cycle into the history family.
 * The `armed` latch keeps this to ONE write, not one per frame.
 */
let armedCleared = false;
function clearRestoreArmed() {
	if (armedCleared || typeof localStorage === 'undefined') return;
	armedCleared = true;
	try {
		safeStorage.removeItem('restoreArmed');
	} catch {
		/* private mode, quota, a browser refusing site data — nothing to do */
	}
}

/** Shared by the desktop scheduler and the XR pump — both must survive a throw.
 * @param {number} now */
function safeRunTick(now) {
	try {
		runTick(now);
		tickFails = 0;
		clearRestoreArmed();
		return true;
	} catch (error) {
		// 48 D1: a throw mid-tick must not leave the next event thinking it is inside the paused view
		toLive();
		tickFails++;
		// first three, then one per 300: a per-frame log is 60 lines a second, which
		// buries the very first failure — the one that says what broke.
		if (tickFails <= 3 || tickFails % 300 === 0)
			log('error', 'flow', 'tick failed (' + tickFails + ' in a row)', String(error));
		if (tickFails >= TICK_FAIL_LIMIT && !get(flowPaused).paused) {
			flowPaused.set({ paused: true, reason: String(error) });
			showInfoToast(
				'flow-paused',
				'Flow runtime paused after repeated errors. Your scene is intact; fix the node and resume.',
				[{ label: 'Resume', action: () => resumeFlowRuntime() }],
				undefined,
				undefined,
				{ play: 'triangle-alert' } // mac-play-notices: a script error that stopped the game, seen in Play
			);
		}
		return false;
	}
}

/** Clear the paused state and start ticking again (the Resume button, and 27-D's
 * safe-mode exit). Idempotent. */
/** TEST-ONLY, see failTicksRemaining. @param {number} n */
export function failTicksForTest(n) {
	failTicksRemaining = Math.max(0, Number(n) || 0);
}

export function resumeFlowRuntime() {
	tickFails = 0;
	flowPaused.set({ paused: false, reason: '' });
	dismissToastById('flow-paused');
}

/** the desktop scheduler (suspended by the browser while in immersive XR) */
/** @param {number} now */
function tick(now) {
	try {
		if (!get(flowPaused).paused) safeRunTick(now);
	} finally {
		// ALWAYS re-arm. A frame loop that can stop being scheduled is a frame loop that
		// ends the session's animation on the first bad node.
		requestAnimationFrame(tick);
	}
}

/** XR-side pump: Scene.svelte calls this from threlte's task loop while
 * presenting, so flow + physics keep running in the headset. @param {number} now */
export function pumpFlowTick(now) {
	if (get(flowPaused).paused) return;
	safeRunTick(now);
}

/** @type {((now: number) => void) | null} */
let postTick = null;

/** Install/clear the single post-tick hook (physics). @param {((now: number) => void) | null} fn */
export function setPostTick(fn) {
	postTick = fn;
}

export function startFlowRuntime() {
	if (started || typeof window === 'undefined') return;
	started = true;
	onChaseMoved(followFront);

	// H1: the runtime sees EVERY graph (scene + per-object documents) as one
	// combined node/edge set; nodes carry a runtime-only __graph tag used for
	// implicit-owner targeting. The mirror keeps the editor view in sync.
	startGraphMirror();
	startObjectFlowWatcher(); // H5: embed-socket pruning on interface changes
	installFlowDebug(); // 48 D1: the debugger's stores -> its runtime view
	// 21-E7.1: let a scene load clear the pushed rows. Registered HERE rather than at
	// module scope, because a module-level call that a store subscriber could reach is the
	// documented TDZ trap - and this is exactly where every other one-time wiring lives.
	registerHudRowsReset(clearHudRows);
	onGameRestart(() => fireRestart());
	// H3: LOCAL key presses pulse matching Key Press nodes — applyNodeTrigger
	// REPLICATES the stamp (button-module pattern), so every peer computes the
	// same pulse from the shared timestamp. Text fields are already filtered by
	// inputRuntime; held keys re-pulse from the tick below.
	import('./inputRuntime').then((m) => {
		inputRuntimeRef = m;
		// 21-E1.8: inputRuntime calls its listeners POSITIONALLY — `fn(kind, code)` — and
		// this read them off one event OBJECT, so `event.type` was undefined on every press
		// and the handler returned before it could pulse anything. The only thing that ever
		// fired a Key Press node was the held-key re-stamp in the tick below (~3/s), so a
		// first press was up to ~200ms late and a short TAP could be missed entirely.
		// (The DEVX #8 family: a subscriber whose signature drifted from its publisher.)
		m.onInput((/** @type {'down'|'up'} */ kind, /** @type {string} */ code) => {
			// 21-E3: a node fires on ITS edge. down|held stamp on press (held keeps its
			// level through the re-stamp below); up stamps on release - the missing
			// falling edge, and the other half of hold-to-show.
			nodes.forEach((node) => {
				// 21-E5: ONE routing rule, two devices. A pad button node matches on `data.button`
				// against a 'Gamepad*' code and a Key Press node on `data.code` against a
				// KeyboardEvent code, so neither can ever be fired by the other's hardware — that
				// is the whole reason pad codes are namespaced and share this channel.
				const device = nodeTriggerOf(node.type)?.key; // NODE-01 part A: `trigger.key` (families/triggers.js)
				const matches = device === 'keyboard' ? node.data?.code === code : device === 'gamepad' && node.data?.button === code;
				if (!matches) return;
				const edge = node.data?.edge ?? 'down';
				const fires = kind === 'up' ? edge === 'up' : edge !== 'up';
				if (fires) applyNodeTrigger(node.id, syncedNow(), replicatesPulse(node));
			});
		});
	});
	// primed for the Play Animation node (see the TDZ note at the top)
	import('./animationPreview').then((m) => (animRef = m));
	import('./sequencePlayer').then((m) => (seqRef = m)); // 48 S2: Play Sequence
	// B6: physics + joints are reached through PRIMED dynamic imports. A static
	// edge from here closes history -> flowRuntime -> physics -> history, and
	// joints.js calls registerHistoryKind in its module BODY, so it may never be
	// reachable from history's own import subtree.
	import('./physics').then((m) => (physicsRef = m));
	import('./playSettings').then((m) => (playSettingsRef = m)); // 78 F11: the default walker
	import('./joints').then((m) => (jointsRef = m));
	// B7: the spawner reaches objectActions AND physics, both of which reach history, so
	// a static edge from here would close history -> flowRuntime -> spawner -> history
	import('./spawner').then((m) => (spawnerRef = m));
	// SH4: a compiled shader material must never reach a serializer — primed, like
	// animationPreview, so flowRuntime keeps no static edge into it
	import('./shaderGraph').then((m) => (shaderRef = m));
	import('./audioDevices').then((m) => (audioDevicesRef = m)); // 23-B3
	import('./musicClock').then((m) => (musicClockRef = m)); // sound-nodes-a: On Beat and the pattern nodes read the transport
	import('./scenePost').then((m) => (postRef = m));
	import('./cameraPreview').then((m) => (previewRef = m));
	import('./animatedImports').then((m) => (animImportsRef = m));
	// 64-2d: flipbook events + ends pulse the Animation Marker / Animation Finished nodes (once the
	// sprite chunk loads — it loads only for a scene that holds a sprite)
	onSprite2dRuntime((m) => m.setSpriteEventSink({ marker: fireAnimMarker, finished: fireAnimFinished }));
	// 21-E6: possess, for the Possess Object / Camera Follow nodes (see the TDZ note
	// beside its ref above)
	import('./possess').then((m) => (possessRef = m));
	// 21-F4: the travel node's loader + the allplayers verdict channel
	import('./levels').then((m) => {
		levelsRef = m;
		setScriptSceneName(() => String(get(m.currentLevel)?.name ?? '')); // mac-play-notices-2: a script error's source line
	});
	// 24-A A2: the knock's hit feed drives On Hit. PRIMED for the same reason as physics:
	// knock.js imports physics, which imports this module.
	import('./knock').then((m) => m.registerHitListener((hit, local) => fireObjectHit(hit, local)));
	import('./gamePresence').then((m) => (presenceRef = m));
	import('./connectionState').then((m) => (connectionRef = m)); // 78 F3: the host saves a door's state
	primeGameFeelActions(); // 30b: effectsBurst + vrControls, primed (see gameFeelActions)
	primeKitRuntime(); // 34 R2: physics (the initiator) + flowRuntime (the event pulse), primed
	installKitNodes(); // 34 R2: the kit nodes' outputs and named inputs, declared once
	// 34 R2 (kit-entities): draw the kit's entities, give the movers the scene (primed: three + stores)
	import('./kit/entityApp.js').then((m) => m.startKitEntities()).catch(() => {});
	// 34 R3 (D1): behaviour nodes load + tick (primed: the module loader reaches the SDK).
	// 102-boot-diet: app.js (and its analyzer, acorn) loads when a graph first holds a behaviour node,
	// a `bhv` message arrives or the AI layer loads (behaviours/load.js); this is what runs once it is in
	// a module's engine piece may not shadow a kit piece: reserved at start, as startBehaviours did when it
	// ran at every boot (it still re-reserves the same names when behaviours load)
	reserveEngineNames(kit.specs().map((/** @type {any} */ s) => s.piece));
	onBehavioursLoad((m) => {
		behavioursRef = m;
		// 36 (U10): `this.emit(name)` = a replicated pulse on the node's output `name`
		m.setBehaviourEmitter?.((/** @type {string} */ id, /** @type {string} */ name) => applyNodeTrigger(id + '#' + name, syncedNow(), true));
		m.startBehaviours();
	});
	flowGraphs.subscribe(() => {
		// 102-boot-diet: the graph watch is the scene loader's moment (a load, a joiner's node sync, a node
		// added by hand), so the behaviours chunk is fetched while the rest of the scene is still arriving
		if (!behavioursRef && hasBehaviourNode(allNodes())) loadBehaviours();
		if (allNodes().some((n) => n.type === 'setwind')) needWind(); // nothing it drives would ask
		// 36 U11: muted nodes and the editor-only kinds (group, note) are not evaluated; 55 Q1: nor dormant graphs
		rebuildRuntimeGraph();
		applyColors();
	});
	objectsGroup.subscribe((value) => {
		sceneObjects = value;
		// 116: a kit's code reaches its own placed group: engine.inKitScope looks objects up here
		setSceneLookup(value ? (uuid) => value.getObjectByProperty?.('uuid', uuid) ?? null : null);
		rebuildRuntimeGraph();
	});
	// 92-correct row 2: a kit entity drawn or gone changes the copy instances
	onCopiesChanged(() => {
		if (instanceKey(spawnedCopies(), instanceableGraphs()) !== copyInstanceKey) rebuildRuntimeGraph();
	});
	// 55 Q1: an object added or removed (a delete, its undo, a joiner's objects landing after its graphs)
	sceneRevision.subscribe(() => {
		// 92-correct row 2: a copy spawned or removed changes the instances, not the dormant set
		if (!sceneObjects || (sameSet(orphanGraphIds(), dormant) && instanceKey(spawnedCopies(), instanceableGraphs()) === copyInstanceKey)) return;
		rebuildRuntimeGraph();
		applyColors();
	});
	mutedFlowObjects.subscribe((value) => {
		muted = value;
		applyColors();
	});
	syncedAnimations.subscribe((value) => {
		synced = value;
		if (typeof localStorage !== 'undefined') safeStorage.setItem('syncedAnimations', String(value));
	});

	requestAnimationFrame(tick);
}

/**
 * 2.0 N1 — the helpers a node definition's `eval` reaches (`rt.<name>`), so the family files stay
 * leaves and the case bodies moved verbatim. Built at the END of the module: several of these are
 * consts declared below evalNodeBody, and the six reassigned `let`s are getters (a copy would go stale).
 * @typedef {typeof RT} FlowRuntimeHelpers the type a definition's `eval` sees as `rt`
 */
const RT = {
	DEFAULT_FLY_SPEED,
	// NODE-01: what the Animation family's `tickPairs` reach (the animation players)
	animParamEdge,
	attachEdge,
	blendTrackers,
	logicNow,
	primeOnAnimState,
	pushAmbientClips,
	setExpressionEdge,
	updateAnimParams,
	updateAttachSockets,
	updateBlendSpeed,
	updatePlayAnim,
	updateSetExpression,
	// NODE-01: what the Animation family's `tick` reaches
	applyAmbientAnimal,
	applyBodyWave,
	applyFlowFloat,
	applyFollowPath,
	applyHoverAnimate,
	applyOrientVelocity,
	applyOscillate,
	applyPathPatrol,
	applyPatrolOnPath,
	applyToggleAnim,
	applyTween,
	applyWander,
	firePathEvent,
	isLocked,
	jointCommand,
	/** @param {string} key a Wind Sway / Flowing Water (node, object) key driven this frame */
	noteLiveSway: (key) => liveSway.add(key),
	softNow,
	windNow,
	flightNow: () => flightRead.now(),
	noteTweenRead,
	originOffsetOf,
	originPivotOf,
	pathPreviewHeld,
	pickServo,
	rotorTick,
	roundCutoff,
	setServoCommand,
	spinAngle,
	spinPositionAbout,
	/** the players' positions, read once per tick by the first animal that needs them */
	tickPlayers: () => {
		if (!tickPlayers) tickPlayers = playerPositions();
		return tickPlayers;
	},
	toSyncedStamp,
	turntableAsRotor,
	tweenPosition,
	get capturingPathNode() {
		return capturingPathNode;
	},
	get pauseOffset() {
		return pauseOffset;
	},
	get synced() {
		return synced;
	},
	// NODE-01 part D: what the Logic family's effect `tick`s reach
	lookAtScratch: new THREE.Vector3(),
	setConstraintOverride,
	writeUniformSlot,
	/** the shader module (lazy, null until it lands): Set Shader Uniform writes through it */
	get shaderRef() {
		return shaderRef;
	},
	// NODE-01: what the Effects family's `tick` / `tickPairs` reach
	applyHighlight,
	applyLightCycle,
	applyLightFlicker,
	applyLightIntensity,
	applyLightSwitch,
	applyPress,
	effectTime,
	effectStamp,
	isHovered,
	lightOpens,
	/** @param {string} key a light (node, object) key driven this frame */
	noteLiveLight: (key) => liveLights.add(key),
	/** @param {string} key a Highlight (node, object) key driven this frame */
	noteLiveHighlight: (key) => liveHighlights.add(key),
	openEvent,
	triggerStampFor,
	tweenStamps,
	updateParticles,
	updateSounds,
	// NODE-01: what the Game family's `fire` / `tick` reach
	aimedHere,
	applyCameraRig,
	applyFollow2d,
	blendLatticeTo,
	fireRestart,
	formOffsets,
	formedInPlay,
	localStamps,
	lookThroughCamera,
	normalizeLattice,
	resetGame,
	runGameFeelAction,
	runGameFeelFx,
	runPlayLook,
	/** Lightning / Set Storm @param {any} node @param {any} data @param {number} stamp */
	runStorm: (node, data, stamp) => runStorm(node.type, { data, id: node.id, at: stampWall(stamp) / 1000 }),
	relief,
	/** Set Rain: the trigger's stamp (flow clock, s) as session time, so every screen starts the same soak
	 * @param {any} level @param {any} seconds @param {number} stamp @param {number} time */
	runPlayRain: (level, seconds, stamp, time) => wet('runPlayRain', level, seconds, sessionNow() - Math.max(0, time - stamp) * 1000),
	wet,
	runVibrate,
	sandboxedWrite,
	sendToPage,
	setGameState,
	/** Set Look's "nothing looks through that camera" toast (the caller shows it once a session) */
	toastLookSilent: () =>
		showToast('Set Look changed a camera look, but nothing is looking through that camera. Turn on "look through it too", or use a Set Active Camera node.'),
	storeValue,
	withVariants,
	writeGameVar,
	// NODE-01: what the HUD family's `fire` / `hudState` reach
	hudDocKeyFor,
	hudDocOf,
	hudElementShown,
	hudListRows,
	hudOptionLists,
	pulseHudElement,
	pushHudRows,
	resolveScreen,
	setHudValue,
	showHudScreen,
	visibleScreen,
	/** the debugger's sandboxed game overlay (48 D1), null when none */
	get sharedOverlay() {
		return sharedOverlay;
	},
	get levelsRef() {
		return levelsRef;
	},
	get postRef() {
		return postRef;
	},
	get previewRef() {
		return previewRef;
	},
	/** Set Look's "nothing looks through that camera" toast, once per session */
	get lookSilentToasted() {
		return lookSilentToasted;
	},
	set lookSilentToasted(v) {
		lookSilentToasted = v;
	},
	OVER_WINDOW,
	roundRetired, // NODE-01 part D: Latch / Once push (21-F2 perRound)
	vectorFrom, // NODE-01 part D: Impulse / Set Velocity read a wired vector, else the dials
	toWorldVector, // NODE-01 part D: Impulse in local space
	/** NODE-01 part D: physics.js, PRIMED (null until the import lands); the physics actions write through it */
	get physicsRef() {
		return physicsRef;
	},
	/** NODE-01 part D: joints.js, PRIMED; Joint creates through it (one undo entry, one message) */
	get jointsRef() {
		return jointsRef;
	},
	bodyDistance,
	bool,
	charControl,
	colliderSpecOf,
	contactOthers,
	contactHits,
	doors,
	edgesInto,
	evalNode,
	findHudElement,
	foldGate,
	foldMath,
	freshStamp,
	gameElapsed,
	gameFeelActive,
	gameValueMax, // 102b-hud
	hudButtonValue, // 102b-hud
	gameValueOf, // 102b-hud
	/** 102b-hud: a kit value node's reading, for Game Value @param {string} type @param {any} data */
	kitValue: (type, data) => kit.evalNodeValue(type, data),
	gameSettingValue,
	get,
	handleStamp,
	stampAfter,
	hashString,
	hitInfo,
	firedObjectOf, // 102b-flows
	selectorFiredBy, // 102b-flows
	selectorTargets, // 102b-flows
	isManySelector, // 102b-flows
	hudOptionsOf,
	hudTimerRemaining,
	hudValueOf,
	implicitOwnerOf,
	isIndexValuedKind,
	localPlayerBody,
	mulberry32,
	myPeerVar,
	/** 92-correct row 3: this peer's id, for a Game Value read `for: me` */
	myPeerId: () => /** @type {any} */ (get(peers))?.peer?.id ?? '',
	nodeById,
	num,
	opFolds,
	peerVarMax,
	peerVarOf,
	peerVarSum,
	playMoveSpeed,
	pointOf,
	pulseAt,
	readStored,
	roundStale,
	runScriptValue,
	scheduledFireAt,
	scriptApi,
	scriptInputValue,
	codeNode,
	codeNodeRefused,
	runCodeNodeValue,
	scriptInputs,
	scriptOutputs,
	scriptValueMemo,
	settingIdOf,
	socketCount,
	storedKey,
	storedReadKey,
	switcherHandle,
	switcherIndexOf,
	switcherItems,
	switcherRadioIndex,
	THREE, // NODE-01 part A: Switcher's drive builds its shape (the families stay import-free leaves)
	charTargetOf, // NODE-01 part A: the Character actions' target
	setPlayMoveSpeed, // NODE-01 part A: Move Speed's `set`
	sessionNow, // NODE-01 music: Note Trigger dates a note by its stamp
	stampWall, // sound-nodes-a: a stamp's wall time (a note's `at`)
	upcomingBeatStamp, // sound-nodes-a: the look-ahead that puts a note on the beat
	snapStamp, // sound-nodes-a: Note Trigger's snap
	transportBeatAt, // sound-nodes-a: the pattern nodes' step clock
	inputAt, // sound-nodes-a: a wired input read at the note's own moment
	triggerPoints,
	typedFallback,
	variadicExtras,
	viewGame,
	viewGameVar,
	/** NODE-01 music: the audio devices, PRIMED (null until the import lands) */
	get audioDevicesRef() {
		return audioDevicesRef;
	},
	get animRef() {
		return animRef;
	},
	get behavioursRef() {
		return behavioursRef;
	},
	get graphInputs() {
		return graphInputs;
	},
	get graphOutputs() {
		return graphOutputs;
	},
	get inputRuntimeRef() {
		return inputRuntimeRef;
	},
	/** NODE-01 part A: possess.js, PRIMED (null until the import lands); the Character actions drive it */
	get possessRef() {
		return possessRef;
	},
	get sceneObjects() {
		return sceneObjects;
	},
	/** NODE-01: the live edges (a tick's wiring reads; reassigned on every rebuild) */
	get edges() {
		return edges;
	}
};
