<script lang="ts">
	import Lazy from './shared/Lazy.svelte';
	import * as THREE from 'three';
	import { mainPixelRatio, watchContextLoss } from '$lib/render/mainRenderer.js';
	import { mainContextReleased } from '$lib/render/view.js';
	import { onMount, onDestroy } from 'svelte';
	import { qualityOverrides } from '$lib/qualityGovernor';
	import { T, useTask, useThrelte } from '@threlte/core';
	import { interactivity, OrbitControls } from '@threlte/extras';
	// the transform gizmo: the editor hands it over at boot (App.svelte); /play loads it on first need (boot-diet-190)
	import { gizmoComponent, loadGizmoComponent } from '$lib/gizmo/gizmoComponent.js';
	import { XR, Controller, Hand, useHand, useXR, toggleXRSession } from '@threlte/xr'
	import { spring } from 'svelte/motion';
	import { peers, username, userdata, specatorMode, avatarConfig, viewportMenu, objectContextMenu, viewportMenuOpener, addMenu, addMenuOpener, showToast, multiSelectMode } from '../stores/appStore';
	import { get } from 'svelte/store';
	import { vrPostEnabled } from '$lib/viewportOverrides';
	import { isLocked, editorMode, editorCam, isVRMode, vrPassthrough, globalScene, objectsGroup, showGrid, TControls, selectedObject, selectedObjects, lockedObjects, marqueeRect, worldRig, vrOverride, specators, globalCamera, globalRenderer, orbitControls, passthroughActive, sessionCompositesOverRoom, setSessionComposites, vrObjectsPanelOpen, vrPaletteOpen, vrPropsPanelOpen, vrPrefabsPanelOpen, vrChatPanelOpen, vrEditMenuOpen, vrSnapMenuOpen, vrSettingsPanelOpen, vrApprovePanelOpen, vrToolMode, viewMode, contextLost, contextLossShown, readVrOverride } from '../stores/sceneStore';
	import { startContextLossGate } from '$lib/contextLoss.js';
	import {
		selectObject,
		deselectObject,
		applySelectionSet,
		topLevelObjectOf,
		editorTargetOf,
		focusObject,
		selectSameType,
		isolateObjects,
		clearIsolation,
		isIsolated,
		flyTo,
		reseatGizmo
	} from '$lib/objectActions';
	// 78 PL32: a joiner whose camera opens inside the host's avatar steps to the side once
	import { watchJoinSideStep } from '$lib/joinSideStep';
	// 85: what a double-click does (a LOCAL pref; store-only leaf, no cycle)
	import { doubleClickAction } from '$lib/selectionPrefs';
	import { retryIfFailed } from '$lib/packRefs';
	import { noteXRSessionStarted } from '$lib/playMode';
	import { recordTransform } from '$lib/history';
	import { suspendAnimation, resumeAnimation, pumpFlowTick, preparePoseStage, runPoseStage } from '$lib/flowRuntime';
	import { holdBody, releaseBody, simulating as physicsSimulating, remoteSimulating as physicsRemoteSimulating } from '$lib/physics';
	// play-boot-room: the snap engine, the sculpt brush and the scatter editor boot with the editor only (editorToolsHold.js);
	// on /play these stand-ins answer empty, and every branch below that calls a tool waits on an editor mode /play never enters
	import { snapTool, sculptTool, scatterTool, sculptObjectStore, snapAnchorPickingStore } from '$lib/editorToolsHold';
	const sculptObject = sculptObjectStore();
	const snapAnchorPicking = snapAnchorPickingStore();
	const enterSculpt = (uuid: string) => sculptTool()?.enterSculpt(uuid);
	const beginStroke = (uuid: string) => sculptTool()?.beginStroke(uuid);
	const strokeMove = (uuid: string, x: number, z: number, dt: number, y: number) => sculptTool()?.strokeMove(uuid, x, z, dt, y);
	const sculptEndStroke = () => sculptTool()?.endStroke();
	const showCursorAt = (point: any, normal: any) => sculptTool()?.showCursorAt(point, normal);
	const hideCursor = () => sculptTool()?.hideCursor();
	const scatterSelectArmed = () => !!scatterTool()?.scatterSelectArmed();
	const scatterSelectDown = (uuid: string, event: PointerEvent) => scatterTool()?.scatterSelectDown(uuid, event);
	const scatterSelectMove = (event: PointerEvent) => scatterTool()?.scatterSelectMove(event);
	const scatterSelectUp = (uuid: string, event: PointerEvent, cam: any) => scatterTool()?.scatterSelectUp(uuid, event, cam);
	const onScatterProxyMoved = () => scatterTool()?.onScatterProxyMoved();
	const onScatterProxyDragChanged = (dragging: boolean) => scatterTool()?.onScatterProxyDragChanged(dragging);
	import { sceneHits, hitWorldNormal } from '$lib/scenePick';
	import { pickStack, chooseInStack, altCycleIndex, primaryIndex, lightPicks, withInnerLights } from '$lib/selectThrough';
	import { editorPass } from '$lib/pickPass'; // 36 F22
	import { showPickPreview, hidePickPreview, notePickCycled } from '$lib/pickCycle'; // 36 F22 / S6
	import { tickModuleProxy, selectModuleGroup, moduleGroupOf } from '$lib/moduleContent';
	import { setModuleWorldRoot } from '$lib/moduleWorld';
	import { startPlayInteract, tickPlayInteract, stopPlayInteract, carriedUuid, editorInteractActive, cursorGrabStart, cursorGrabMove, cursorGrabEnd, interactClick } from '$lib/playInteract';
	import { registerKeySessionProbe } from '$lib/shortcuts';
	import { startKnock, tickKnock, stopKnock } from '$lib/knock';
	import { tickStorm } from '$lib/storm/stormHook.js';
	import { startClap, tickClap, stopClap } from '$lib/clap'; // 31: two hands together make something
	import { tickMoveSmoothing } from '$lib/moveSmoothing';
	import { moduleInteractiveGroups, fireClickMiss, runClickHandlers } from '$lib/moduleSDK';
	import { modulePointerDown, modulePointerMove, modulePointerUp, modulePointerWanted, modulePointerCancel } from '$lib/modulePointer';
	import { updateSpatialAudio } from '$lib/voiceChat';
	import { tickAnimatedMixers } from '$lib/animatedImports';
	import { tickSim } from '$lib/sim/runtime.js'; // 36-sim: jiggle, splashes, fluid tanks
	import { tickTextPathsLazy } from '$lib/textPathTick.js'; // 64 D2: text on a path
	import { tickDecalsLazy } from '$lib/decalTick.js'; // 102 M3: decals
	import { tickWetLazy } from '$lib/weather/wetGate.js';
	import { tickSprites2dLazy } from '$lib/sprite2d/sprite2dTick.js'; // 64-2d: sprite frames, flipbooks, parallax (lazy)
	import { view2d } from '$lib/sprite2d/view2d.js'; // 64-2d: the flat 2D view stands the perspective controls down
	import { tickSplatsLazy } from '$lib/splat/splatTick.js'; // 102: Gaussian splats (Spark loads with the first one)
	import { tickArraysLazy } from '$lib/arrayTick.js'; // 102b-arrange: array copies (lazy runtime)
	import { startPackBehaviors, tickPackBehaviors } from '$lib/packBehavior';
	import { startArchParts } from '$lib/arch/archParts.js';
	import { tickAnimationPreview, captureAutoKey, playheadOf } from '$lib/animationPreview';
	import { tickSequences } from '$lib/sequenceBoot'; // boot-diet-195 (player lazy) / 48 S2: the Timeline's runs
	import { tickConstraints, holdConstraints, releaseConstraints, updateConstraintHelpers } from '$lib/rig/constraintHub.js'; // 102 M7 (the solver loads on first use)
	import { drawMode, drawTool, strokePointFromRay, endStroke, cancelStroke as cancelDraw, setDrawScene } from '$lib/drawMode';
	import { brushFingers, brushTouchHeld, holdBrushTouch } from '$lib/brushTouch';
	import { splinePlaceFromRay, splineToolActive, finishSpline } from '$lib/splineTool';
	import { flattenPicking, flattenPickClick } from '$lib/flattenActions';
	import { onLodProxyMoved, onLodProxyDragChanged } from '$lib/lodLevelEdit';
	import { underlayGizmo, underlayCalibrate, underlayTrace, underlayGizmoNow } from '$lib/underlayGizmoState'; // 81 X4; 110 row 3 trace (boot-diet-191: the gizmo loads with its window)
	// 111 deform: the lattice deformer's frame tick + its control-point proxy
	import { tickLattices } from '$lib/lattice/latticeRuntime.js';
	import { updateLatticeEdit, onLatticeProxyMoved, onLatticeProxyDragChanged } from '$lib/lattice/latticeEdit.js';
	import { splineEditObject, splineEditClick, splineEditRightClick, exitSplineEdit, beginRadiusDrag, radiusDragMove, endRadiusDrag, radiusDragActive, onSplineProxyMoved, onSplineProxyDragChanged, tickSplineEdit } from '$lib/splineEdit';
	import { capturePathClick } from '$lib/pathCapture';
	import { captureOwns } from '$lib/captureStack'; // 78 F5: the top capture owns viewport clicks
	import { tickPathObjects } from '$lib/path/pathObject.js'; // 78 F4
	import { surfaceSnap, dropToSurface } from '$lib/snapping';
	const startSnapEngine = () => snapTool()?.startSnapEngine();
	const setSnapPointer = (x: number, y: number) => snapTool()?.setSnapPointer(x, y);
	const beginSnapDrag = (uuids: string[]) => snapTool()?.beginSnapDrag(uuids);
	const endSnapDrag = () => snapTool()?.endSnapDrag();
	const maybeSnapGizmo = (object: any) => !!snapTool()?.maybeSnapGizmo(object);
	const snapAnchorClick = (raycaster: any, at: [number, number]) => snapTool()?.snapAnchorClick(raycaster, at);
	const updateSnapAnchor = () => snapTool()?.updateSnapAnchor();
	import { meshPivotPicking, meshPivotClick, tickMeshPivotMarker } from '$lib/meshPivot';
	import { tickGizmoOrientation, registerStandInHooks } from '$lib/multiTransform'; // gizmo orientation
	import { gizmoFacePicking, gizmoHold } from '$lib/gizmo/gizmoOrientation.js';
	// the orientation's actions (face click, Escape) load with the first selection, not at boot (boot-diet-190)
	import { orientationNow, warmOrientation } from '$lib/gizmo/orientationLazy.js';
	import { editingObject, enterEditMode, exitEditMode, raycastHandles, clearVertexSelection, onProxyMoved, onProxyDragChanged, tickMeshEdit, selectVerticesInRect } from '$lib/meshEdit';
	import { faceEditObject, faceEditOp, faceEditMulti, lookupEditable, faceEditSubmode, faceEditSelectedTris, knifePreview, bisectPreview, pathGesture } from '$lib/faceEditState';
	import { faceEditNow, withFaceEdit, loadFaceEdit } from '$lib/faceEditLazy';
	import { fireObjectClick } from '$lib/flowRuntime';
	import { peerScenes } from '$lib/peerScenes';
	// 37 R23/R22: presence extras on the camera stream (a walker's feet, the knocked-off idle)
	import { localFeet, localKnockedOut, tickIdle } from '$lib/avatars/avatarState';
	import { myWings } from '$lib/playViewSeam';
	// play-diet-195: vrControls is the VR chunk (vrControlsLazy); its boot halves are static
	import { initVRControls, worldToContentPose, shouldSendHands } from '$lib/vr/core.js';
	import { vrModuleTriggerStart, vrModuleTriggerEnd, vrModuleSelectSwallowed } from '$lib/vr/hooks.js';
	import { hapticKnock } from '$lib/vr/haptics.js';
	import { vrControlsModule, loadVRControls, whenVRControls } from '$lib/vr/vrControlsLazy.js';
	// 30b (vr-play): the game in your hands — hover/press haptics (P1), the sweep (P4)
	// (tickArTable: through the loaded VR controls namespace, play-diet-195)
	import { arTableActive, tickPhoneAr } from '$lib/arTableState.js';
	import { vrUiHidden } from '$lib/vr/vrUiGate.js';
	import { gameFeelActive } from '$lib/gameFeel';
	import { vrKeyboardTarget } from '$lib/vr/vrKeyboard';
	import { measureMode, measureClick, measureHoverAt } from '$lib/measure';
	import { pinsGroup, openAnnotation, showNotePins } from '$lib/annotationsHandler';
	import { setParticleRoot } from '$lib/particleRuntime';
	import WaterLayer from './water/WaterLayer.svelte';
	import { registerEditResumeSources } from '$lib/editResume';
	import { sendPing, surfaceHit } from '$lib/ping';
	import { startLightHelpers, updateLightHelpers, lightProxiesGroup } from '$lib/lightHelpers';
	import { HELPER_LAYER } from '$lib/helperLayer';
	import { startColliderHelpers, updateColliderHelpers } from '$lib/colliderViz.js';
	import { gizmoPoseStep, noGizmoPose } from '$lib/gizmo/poseGate.js';
	import { updateJointHelpers } from '$lib/jointHelpers'; // 102b joint gizmos
	import { updateAreaRingHelpers } from '$lib/areaRingHelpers'; // radius rings of the selected object
	import { startCameraHelpers, updateCameraHelpers } from '$lib/cameraHelpers';
	import { updateSectionCuts } from '$lib/sectionCuts'; // section-cut: the cut planes follow their markers
	import { updateOnionSkin } from '$lib/onionSkin';
	import { startCables, updateCables } from '$lib/audioPatch';
	import { updateTinyMarkers } from '$lib/tinyMarkers';
	import { tickAgentMarkers } from '$lib/agentPresence'; // 74 VH3
	import { cameraPreview, activeOrbit, setOrbitEnabled, handOrbitPointers } from '$lib/cameraPreview';
	import CameraPreview from './CameraPreview.svelte';
	import { startEditorNavigation, updateEditorNavigation } from '$lib/editorNavigation';
	import { flewThisHold } from '$lib/flyPrefs'; // 103 H5
	import { flyModeOn, startFlyDom } from '$lib/flyMode'; // 81 X5
	import { notePointer } from '$lib/pointerAt'; // 103 H4
	import { vrMenuOpen } from '../stores/sceneStore';
	// play-diet-195: VRMenu/VRStats/VRKeyboard/VRChatPanel/VRSettingsPanel/VRPeerApprove/TourVRPanel: play/VRPanels.svelte (lazy)
	import { playEntry } from '$lib/play/playEntry.js';
	import { dialogueView } from '$lib/dialogue/view.js'; // 92-dialogue
	import VRSelectionShell from './play/VRSelectionShell.svelte';
	// 36 U3b: the VR welcome tour's world-space panel
	// 36 A2: the headset browser's own "Enter VR" offer — decided by us, not threlte's default
	import { xrOfferMode, xrSessionHeld } from '$lib/xrOffer';
	import { entryInit, entryMode } from '$lib/xrEntry.js';
	import { awaitPicture, watchSessions } from '$lib/xrFirstPicture.js';
	import MeasureOverlay from './MeasureOverlay.svelte';
	import UnderlayLayer from './UnderlayLayer.svelte'; // 60 Q5
	import AnnotationPins from './AnnotationPins.svelte';
	import NoteMarks from './NoteMarks.svelte'; // ai-marks: the drawings notes carry
	import PingMarkers from './PingMarkers.svelte';
	import PingHighlights from './PingHighlights.svelte';
	import PathWaypoints from './PathWaypoints.svelte';
	import LockHighlights from './LockHighlights.svelte';
	import GrabIndicators from './GrabIndicators.svelte'; // SR2: who carries what (Play too)
	import Grid from '../extensions/Grid.svelte';
	import { safeStorage } from '$lib/safeStorage';
	import { myKind } from '$lib/inviteStore';
	import { eventNow } from '$lib/eventTime.js';
	import Outline from './Outline.svelte'
	import { installXrLook } from '$lib/xrLookWire.js'
	import RecordingDriver from './RecordingDriver.svelte'
	import Player from './play/Player.svelte'
	import { tickStartView } from '$lib/startView'
	import { highContrast, applyGizmoContrast } from '$lib/viewportContrast'
	import { Mesh, Vector3 } from 'three'


	let { scene, camera, renderer, dpr, dom } = useThrelte();

	// 30 P0: THE POINTER-CAPTURE THROW — ~100 errors on a Quest were one per press.
	// three 0.185's OrbitControls.onPointerDown calls `domElement.setPointerCapture` with
	// no guard (its TransformControls sibling guards exactly this), and Chromium refuses a
	// capture with InvalidStateError while the page holds a pointer lock — which is every
	// press in play, since the editor controls stay mounted there. The throw lands before
	// `_addPointer`, so it fired once per press and surfaced as "Unexpected error".
	// Two halves: the controls stand down while playing (syncOrbitForPlay, per frame), and
	// the capture itself is guarded on the element they listen on — the smaller of the two
	// ways to reach it (a subclass would mean replacing threlte's <OrbitControls> with a
	// hand-built <T is>), and it covers the camera preview's OrbitControls too, which
	// listens on the same element. It calls the PROTOTYPE method at call time rather than
	// a captured copy, so nothing else on the element is shadowed for good.
	const pointerCaptureGuard = (el: any) => {
		if (!el || typeof el.setPointerCapture !== 'function' || el.__captureGuarded) return () => {};
		el.__captureGuarded = true;
		el.setPointerCapture = function (this: any, pointerId: number) {
			if (this.ownerDocument?.pointerLockElement) return; // the lock already owns the pointer
			// 63 PG1: a framed export's first click requests the lock and presses in the same moment;
			// the lock is not granted yet and Chromium still refuses the capture (a page error there)
			try {
				return Element.prototype.setPointerCapture.call(this, pointerId);
			} catch (e: any) {
				if (e?.name !== 'InvalidStateError') throw e;
			}
		};
		return () => {
			delete el.setPointerCapture;
			delete el.__captureGuarded;
		};
	};
	onDestroy(pointerCaptureGuard(dom));
	// the first half: while playing, every OrbitControls that drives the view stands
	// down. Per FRAME rather than on the isLocked edge, because <TransformControls>
	// unmounts in play and its auto-pause CLEANUP writes `enabled = true`
	// unconditionally a tick later (the enableZoom note on the mount below) — a write on
	// the edge would be stomped. Whatever this stood down comes back when play ends.
	const orbitStoodDown = new Set<any>();
	function syncOrbitForPlay() {
		const controls: any = $activeOrbit;
		if ($isLocked === true || $flyModeOn) {
			if (controls && controls.enabled !== false) {
				controls.enabled = false;
				orbitStoodDown.add(controls);
			}
		} else if (orbitStoodDown.size) {
			for (const stood of orbitStoodDown) stood.enabled = true;
			orbitStoodDown.clear();
		}
	}

	// 81 X5: editor fly mode (Shift+F): pointer lock + mouse look + wheel speed while it is on
	let stopFlyDom: (() => void) | null = null;
	const stopFlyWatch = flyModeOn.subscribe((on) => {
		stopFlyDom?.();
		stopFlyDom = null;
		if (!on) return;
		if ($isLocked === true || $isVRMode || $specatorMode) return flyModeOn.set(false);
		stopFlyDom = startFlyDom(
			renderer.domElement,
			() => ({ camera: camera.current, controls: $activeOrbit }),
			(text) => showToast(text)
		);
	});
	onDestroy(() => {
		stopFlyWatch();
		stopFlyDom?.();
	});

	// 26-D: the quality governor's two knobs that live here. Resolution goes through
	// threlte's OWN dpr (renderer.setPixelRatio directly would be undone by threlte's resize
	// effect), and only once the governor has asked for something — at full quality this
	// never touches the dpr, so threlte keeps following devicePixelRatio as it always did.
	// The presence halving is read by the camera send below.
	let presenceSlow = false;
	let appliedDprScale = 1;
	const stopQualityWatch = qualityOverrides.subscribe((o) => {
		presenceSlow = o.presenceSlow;
		if (o.dprScale === appliedDprScale) return;
		appliedDprScale = o.dprScale;
		dpr.set(mainPixelRatio(o.dprScale)); // 101 F3: the seam's pixel-ratio hook
	});
	onDestroy(stopQualityWatch);
	onDestroy(watchJoinSideStep((eye, target) => flyTo(eye, target, 600)));

	$globalScene = scene; // console.log($globalScene)
	$globalRenderer = renderer;

	$globalScene.background = new THREE.Color(0x101010);

	$username = safeStorage.getItem('username');
	// 55 A7: slot 6 says this page is an AI agent's (`&agent` / agentApi) — peers draw no body for it
	$userdata.push(myKind() ? [$peers.peer.id, safeStorage.getItem('username'), safeStorage.getItem('avatar'), null, null, get(avatarConfig), { kind: myKind() }] : [$peers.peer.id, safeStorage.getItem('username'), safeStorage.getItem('avatar'), null, null, get(avatarConfig)]);
	$userdata = $userdata;

	$showGrid = safeStorage.getItem('showGrid') === 'false' ? false : true;
	$vrOverride = readVrOverride(); // 41b H7: a choice, or this device's default (a phone plays on its screen)
	camera.current.position.set(10.5, 7.57, 11.4);
	let fov = camera.current.fov
	// fix-film: the renderer's autoClear before an XR session forced it on (null = not forced)
	let xrAutoClearWas: boolean | null = null;
	let resetSettings = false;
	setTimeout(() => {
		// $peers.send({ type: 'userdata', userdata: $userdata });
		if(safeStorage.getItem("camx"))
		camera.current.position.x = safeStorage.getItem("camx");
		if(safeStorage.getItem("camy"))
		camera.current.position.y = safeStorage.getItem("camy");
		if(safeStorage.getItem("camz"))
		camera.current.position.z = safeStorage.getItem("camz");
	
		// console.log(camera.current.position)
		resetSettings = true;
	}, 1000);

	interactivity();
	const scale = spring(0.5);
	let rotation = 0;
	let lastCameraSendAt = 0 // 27-E: the camera stream's rate gate
	let lastCameraPosition = new THREE.Vector3();
	// P2b THE OTHER HALF OF THE SEND GATE. The camera broadcast is CHANGE-GATED, so a
	// peer who travels into our scene while we are standing still would never receive a
	// pose and would simply not see us. Whenever anybody's scene changes, invalidate the
	// change detector so the next frame re-publishes — a peer that is still elsewhere is
	// filtered out again by broadcast, so this costs one message per real arrival.
	peerScenes.subscribe(() => lastCameraPosition.set(1e9, 1e9, 1e9));
	let lastCameraQuaternion = new THREE.Quaternion();

	// --- VR presence: broadcast controller poses while in a session ---
	const handPosition = new THREE.Vector3();
	const handQuaternion = new THREE.Quaternion();
	const handEuler = new THREE.Euler();
	const lastHandPositions = [new THREE.Vector3(1e9, 0, 0), new THREE.Vector3(1e9, 0, 0)];
	let lastHandsSendAt = 0; // N5: throttle the heavier articulated-hand payload
	let lastSentJointLens = [-1, -1]; // B2.2: last-SENT representation per hand (rep-flip detector)
	// 195: camera pose reused per-frame, expressed in the shared content frame
	const camContentPos = new THREE.Vector3();
	const camContentQuat = new THREE.Quaternion();
	const camContentEuler = new THREE.Euler();
	// 37 R23/R22: the camera message's optional presence extras (`feet` from a walker; the
	// knocked-off idle flag) and the last ones SENT — a change re-publishes even standing still
	const camFeetPoint = new THREE.Vector3();
	const camFeetQuat = new THREE.Quaternion();
	let lastCameraExtras = '';

	function readControllerPose(index) {
		const controller = renderer.xr.getController(index);
		controller.getWorldPosition(handPosition);
		controller.getWorldQuaternion(handQuaternion);
		// 195: express hands in the shared content frame (worldRig-local) so a VR
		// world-grab moves them for peers; no-op when the rig is unbent
		worldToContentPose($worldRig, handPosition, handQuaternion);
		handEuler.setFromQuaternion(handQuaternion);
		// joints: [] (a controller has none) — peers branch on joints.length
		return { pos: handPosition.toArray(), rot: [handEuler.x, handEuler.y, handEuler.z], joints: /** @type {number[]} */ ([]) };
	}

	// N5: articulated hand presence. When a slot is HAND-TRACKED (not a controller),
	// broadcast the 25 WebXR joints so peers see moving fingers. The wrist rides the
	// content frame (like a controller); the joints are sent WRIST-LOCAL, so they're
	// rig-independent and peers reconstruct them under the wrist group.
	const HAND_JOINTS = [
		'wrist',
		'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
		'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip',
		'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip',
		'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip',
		'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip'
	];
	const jointPos = new THREE.Vector3();

	// The live inputSource for a controller slot: prefer the stamped handedness
	// (194/210), fall back to the positional index. In hand-tracking the 'connected'
	// stamp can be missing, so this fallback is what keeps hands from broadcasting
	// unlabeled (null) — which made desktop peers see no VR hands at all.
	function inputSourceForSlot(slot = 0) {
		const session = renderer.xr.getSession();
		if (!session) return null;
		const sources = [...session.inputSources];
		const stamped = renderer.xr.getController(slot)?.userData?.handedness;
		return (stamped && sources.find((/** @type {any} */ s) => s.handedness === stamped)) || sources[slot] || null;
	}
	function slotHandedness(slot = 0) {
		return renderer.xr.getController(slot)?.userData?.handedness || inputSourceForSlot(slot)?.handedness || null;
	}
	// threlte's tracked hand spaces, keyed by handedness — the SAME XRHand spaces it
	// renders locally, so their joints are always populated when hands are visible.
	// (Reading renderer.xr.getHand(slot) by slot index was unreliable — the tracked
	// hand isn't necessarily at that slot, so it read empty joints and fell back to
	// the controller box.)
	const leftHandStore = useHand('left');
	const rightHandStore = useHand('right');

	function readHandJoints(handedness = 'left') {
		const handSpace = /** @type {any} */ ((handedness === 'left' ? leftHandStore : rightHandStore).current)?.hand;
		const wrist = handSpace?.joints?.['wrist'];
		if (!wrist || !wrist.visible) return null; // not actively tracked
		// wrist pose -> content frame (same as a controller)
		wrist.getWorldPosition(handPosition);
		wrist.getWorldQuaternion(handQuaternion);
		worldToContentPose($worldRig, handPosition, handQuaternion);
		handEuler.setFromQuaternion(handQuaternion);
		// every joint expressed in the wrist's LOCAL frame (rig-independent)
		const joints = /** @type {number[]} */ ([]);
		for (const name of HAND_JOINTS) {
			const j = handSpace.joints[name];
			if (!j) {
				joints.push(0, 0, 0);
				continue;
			}
			j.getWorldPosition(jointPos);
			wrist.worldToLocal(jointPos);
			joints.push(jointPos.x, jointPos.y, jointPos.z);
		}
		return { pos: handPosition.toArray(), rot: [handEuler.x, handEuler.y, handEuler.z], joints };
	}

	function broadcastVRHands() {
		const session = renderer.xr.getSession();
		if (!session) return;
		// N5: fill each hand by HANDEDNESS — an actively-tracked hand contributes its
		// articulated joints; otherwise the controller slot for that handedness gives
		// the wrist/ray pose (box). Keying by handedness (not slot) is why a tracked
		// hand at either slot now reaches peers.
		let left = readHandJoints('left');
		let right = readHandJoints('right');
		for (let slot = 0; slot < 2; slot++) {
			const hd = slotHandedness(slot);
			if (hd === 'left' && !left) left = readControllerPose(slot);
			else if (hd === 'right' && !right) right = readControllerPose(slot);
		}
		const poses = [left, right];
		const hasJoints = !!(left?.joints?.length || right?.joints?.length);
		// the joints payload is heavier — throttle it to ~30/s (controllers per-frame)
		const now = Date.now();
		if (hasJoints && now - lastHandsSendAt < 33) return;
		let moved = false;
		for (let i = 0; i < 2; i++) {
			const pose = poses[i];
			if (pose && new THREE.Vector3().fromArray(pose.pos).distanceTo(lastHandPositions[i]) > 0.005) moved = true;
		}
		// B2.2: a hands<->controllers switch must ALWAYS send (the old
		// `!moved && !hasJoints` gate ate the hands->controllers message, so peers
		// kept rendering finger spheres). shouldSendHands forces it on a rep flip.
		const lens = [left?.joints?.length ?? 0, right?.joints?.length ?? 0];
		if (!shouldSendHands({ moved, hasJoints, prevLens: lastSentJointLens, lens })) return;
		// 60 Q2: a hands<->controllers switch is state (reliable); a pose of the same rep is stream
		const sameRep = !!lastSentJointLens && lastSentJointLens[0] === lens[0] && lastSentJointLens[1] === lens[1];
		lastSentJointLens = lens;
		lastHandsSendAt = now;
		for (let i = 0; i < 2; i++) {
			const pose = poses[i];
			if (pose) lastHandPositions[i].fromArray(pose.pos);
		}
		$peers.send({ type: 'vrhands', left, right, active: true }, { fast: sameRep });
	}

	useTask((delta) => {
		rotation += 0.25 * delta;
		syncOrbitForPlay(); // 30 P0: the editor camera controls stand down while playing
		// 21-B B3: play-mode grab/carry. The ray is NDC (0,0) every frame, so it
		// belongs in the frame loop rather than on a pointer event.
		tickPlayInteract(delta, camera.current);
		// 24-A A1: the knock probes (hands in VR, the camera on desktop) against every
		// dynamic body — inert unless the scene's knock block is on and a sim runs
		tickKnock(performance.now(), camera.current);
		tickStorm(camera.current); // lightning (nothing until a scene has a storm)
		tickClap(performance.now()); // 31: the clap (VR hands, inert unless an On Clap node listens)
		// 21-B: ease between a remote peer's ~10 Hz physics poses (no-op unless a
		// remote peer is simulating and something is mid-ease)
		tickMoveSmoothing();
		// PFX-C follow-up: while presenting, window.rAF is suspended — pump the
		// flow tick (animations + particle sweep + the physics postTick) from
		// threlte's XR-aware loop or everything freezes the moment VR starts
		if (renderer?.xr?.isPresenting) pumpFlowTick(performance.now());
		// 50 R1: the AR table's reticle + placement (a no-op unless one is running)
		if (renderer?.xr?.isPresenting) $vrControlsModule?.tickArTable(renderer, camera.current);
		if (renderer?.xr?.isPresenting) tickPhoneAr(renderer, camera.current); // 68 V3: Film's AR walk
		// fix-film (the AR smear): an XR frame is CLEARED every frame. postprocessing's EffectComposer
		// turns autoClear off for the desktop pipeline and nothing turned it back on while presenting;
		// a headset's opaque sky repainted every pixel and hid it, but over a camera feed (the sky
		// lifted, or drawn as a texture) Android's AR framebuffer kept the previous frame — every
		// moving thing left trails. Restored to the desktop value when the session ends.
		if (renderer?.xr?.isPresenting && !renderer.autoClear) {
			if (xrAutoClearWas === null) xrAutoClearWas = renderer.autoClear;
			renderer.autoClear = true;
		}
		// console.log(camera.current.lookAt.)
		if (camera.current.fov !== fov) {
			// console.log('fov changed')
			fov = camera.current.fov;
			$peers.send({ type: 'camerasettings', fov: fov });
			// console.log(camera.current.rotation)
		}
		if (resetSettings == true) {
			// safeStorage.setItem("camx",camera.current.position.x);
			// safeStorage.setItem("camy",camera.current.position.y);
			// safeStorage.setItem("camz",camera.current.position.z);
		}
		
		if (!$specatorMode) {
			$globalCamera = camera.current; // console.log($globalScene)
			// 195: broadcast in the shared content frame (worldRig-local) so a VR
			// world-grab repositions you for peers; no-op when the rig is unbent, so
			// desktop + normal VR stay unchanged. Detect movement in the SAME frame,
			// else a grab (which leaves camera.position untouched) never sends.
			// 37 R23: the WORLD pose. Play mode's camera lives in a group at y = 0.9 (Player.svelte),
			// so its local position put every walking player 0.9 m into the floor on every peer.
			camera.current.updateWorldMatrix(true, false);
			camera.current.matrixWorld.decompose(camContentPos, camContentQuat, camFeetPoint);
			const feetWorld = localFeet(delta * 1000);
			const camExtras: Record<string, number> = {};
			if (feetWorld !== null) {
				camFeetPoint.set(camContentPos.x, feetWorld, camContentPos.z);
				worldToContentPose($worldRig, camFeetPoint, camFeetQuat.identity());
				camExtras.feet = Math.round(camFeetPoint.y * 1000) / 1000;
			}
			tickIdle(camContentPos.toArray(), camContentQuat.toArray(), performance.now());
			if (localKnockedOut()) camExtras.knocked = 1;
			const wings = myWings(); // a gliding bird: what its wings do, for the peers' copy (flight/bird.js)
			if (wings) camExtras.wings = wings;
			worldToContentPose($worldRig, camContentPos, camContentQuat);
			const camExtrasKey = JSON.stringify(camExtras);
			// 27-E (audit H7): the camera stream is RATE-GATED now. It used to send on every
			// frame the camera moved past a threshold — in VR that threshold is 0.0001 m, so
			// at 90 Hz it is a message per frame, and at N=10 each peer both sends and
			// receives ~800 a second. The movement threshold is unchanged; this only bounds
			// HOW OFTEN, which is the `vrhands` pattern one block below. Golden rule 11: a
			// receiver eases between samples, we never raise a send rate to paper over it.
			// 26-D: the governor's last step halves it again (a receiver eases, rule 11)
			const camGapMs = ($isVRMode ? 33 : 50) * (presenceSlow ? 2 : 1);
			const nowMs = performance.now();
			if ((camContentPos.distanceTo(lastCameraPosition) > ($isVRMode ? 0.0001 : 0.01) ||
				camContentQuat.angleTo(lastCameraQuaternion) > THREE.MathUtils.degToRad(1) ||
				camExtrasKey !== lastCameraExtras) &&
				nowMs - lastCameraSendAt >= camGapMs) {
				lastCameraSendAt = nowMs;
				camContentEuler.setFromQuaternion(camContentQuat);
				// 60 Q2: a pose of the stream rides the fast channel; a change of the extras (seat,
				// feet, knocked…) is state and goes reliable, or a lost datagram could strand it
				$peers.send({ type: 'camera', position: camContentPos.toArray(), rotation: [camContentEuler.x, camContentEuler.y, camContentEuler.z], ...camExtras }, { fast: camExtrasKey === lastCameraExtras });
				lastCameraExtras = camExtrasKey;
				lastCameraPosition.copy(camContentPos);
				lastCameraQuaternion.copy(camContentQuat);
			}
		}
		if (renderer.xr.isPresenting && !arTableActive()) broadcastVRHands(); // 50 R1: a phone has no hands
		$vrControlsModule?.updateVRControls(); // also manages ray/hover visibility outside sessions
		updateSpatialAudio(camera.current, scene); // voices follow avatars (throttled)
		preparePoseStage(); // 96 R5: flow-driven parts of animated models back to base, then...
		tickAnimatedMixers(); // imported clips run on the synced clock
		tickPackBehaviors(); // 33 P2: doors/lids/levers pose from their shared state (rest in Edit)
		tickSim($objectsGroup, camera.current, renderer, performance.now()); // 36-sim (after mixers: jiggle rides the posed bones)
		tickTextPathsLazy($objectsGroup, performance.now()); // 64 D2: letters follow their carriers (and linked paths)
		tickSprites2dLazy($objectsGroup, camera.current, renderer, performance.now()); // 64-2d (frames + the parallax view camera)
		tickAnimationPreview(); // Animation window: local transform preview (not synced)
		tickLattices($objectsGroup); // 111 deform: after every clip writer above (blends, keyed forms, matrices)
		updateLatticeEdit(); // the cage follows the drawn pose
		tickSequences(); // 48 S2: shots / clips / audio / events of running sequences
		// 102 M7: constraints + IK, after every animation runtime above (mixers, clips, the sequencer's
		// keyed weights) and before physics reads the poses; a no-op when no object has constraints
		runPoseStage(); // 96 R5: ...MIXER -> SCRIPT -> CONSTRAINTS: flow effects on those parts sit on the clip's pose
		tickConstraints({ physicsRunning: $physicsSimulating || !!$physicsRemoteSimulating });
		tickDecalsLazy($objectsGroup, performance.now()); // 102 M3: decal surfaces follow their targets (after constraints pose them)
		tickWetLazy($objectsGroup); // rain and wet surfaces (after everything that poses a roof)
		tickSplatsLazy($objectsGroup, performance.now()); // 102: splat meshes follow their carriers (after anything that poses them)
		tickArraysLazy($objectsGroup, performance.now()); // 102b-arrange: every peer draws its arrays' copies (102-int-2: after constraints, decals and splats pose the originals)
		tickMeshEdit(); // vertex handles follow the object if it moves (119)
		faceEditNow()?.tickEditWireframe(); // ...and the edit wireframe stays parented to it (faceEdit)
		tickMeshPivotMarker(); // ...and the placed transform pivot's marker (meshPivot)
		tickGizmoOrientation(); // the gizmo's frame (World / Local / Face / Custom) and the chip under it
		tickSplineEdit(); // 57.3: spline handles do the same (scene-root, world space)
		tickPathObjects(scene, $objectsGroup, { playing: $isLocked === true, selected: $selectedObjects ?? [] }); // 78 F4: hide in Play, numbers, scrub ghost
		updateLightHelpers();
		updateColliderHelpers(); // CL-A A7: collider proxies follow their objects
		updateConstraintHelpers(scene, $objectsGroup, $selectedObjects ?? []); // 102 M7
		updateJointHelpers(); // 102b: joint anchors, axes and limits
		updateAreaRingHelpers(); // Proximity / On Enter Area / walk-up talk reach of the selection
		updateSnapAnchor(); // 19-B P3: the picked snap-anchor marker follows its object
		updateCameraHelpers(); // 16-P5: camera-object frustums follow their markers
		updateSectionCuts(); // section-cut: one flag read in a scene without cuts
		updateCables(); // 23-A4: patch cables follow their plugs; the routing diff runs here too
		updateOnionSkin(); // 17-E F6: ghosts at the neighbouring keys (local, off by default)
		updateTinyMarkers(); // R2: a dot to aim at when an object has no size left
		tickAgentMarkers(renderer.xr.isPresenting ? renderer.xr.getCamera() : camera.current); // 74 VH3: where an AI agent is working
		tickModuleProxy(); // 30 P3: a selected module group's proxy box follows its content
		if (!renderer.xr.isPresenting) updateEditorNavigation(delta, camera.current, $activeOrbit);
		tickStartView(); // 36 L2: last — a held camera undoes this frame's input before it is drawn
	});

	// --- undo/redo: record one history entry per gizmo drag ---
	let dragStartState = null;
	let hookedControls = null;
	$: if ($TControls && $TControls !== hookedControls) {
		hookedControls = $TControls;
		$TControls.addEventListener('dragging-changed', (event) => {
			// 16-Q5: suppress orbiting for the whole drag OURSELVES — first thing, for
			// every kind of gizmo target. threlte's TransformControls disables whatever
			// controls sit in ITS OWN context slot, and after a camera preview that slot
			// can point at an instance that no longer drives the view, so dragging an
			// object also orbited the camera ("as if I would move around with mouse").
			// Writing through `activeOrbit` is instance-proof.
			setOrbitEnabled(!event.value);
			const object = hookedControls.object;
			if (!object) return;
			// 19-B: element-snap drag lifecycle — the object-point cache lives for one
			// drag, and drag end always clears the candidate + highlight. The
			// multi-select pivot excludes EVERY member (P3: its drags snap too).
			if (!event.value) endSnapDrag();
			else if (object.userData?.isMultiPivot) beginSnapDrag([...$selectedObjects]);
			else if (!object.userData?.isVertexProxy && !object.userData?.isFaceProxy && !object.userData?.isLodLevelProxy && !object.userData?.isLatticeProxy && !object.userData?.isBisectProxy && !object.userData?.isUnderlayProxy)
				beginSnapDrag([object.uuid]);
			// 81 X4: a reference image's proxy — the row follows; no move, no undo entry
			if (object.userData?.isUnderlayProxy) {
				underlayGizmoNow()?.onUnderlayProxyDragChanged(event.value);
				return;
			}
			// vertex handles record their own history entries
			if (object.userData?.isVertexProxy) {
				onProxyDragChanged(event.value);
				return;
			}
			// face gizmo (163): begin the rigid grab on drag, commit on release
			if (object.userData?.isFaceProxy) {
				faceEditNow()?.onFaceGizmoDragChanged(event.value);
				return;
			}
			// 99 K8: the bisect plane is a helper: a drag records and sends nothing
			if (object.userData?.isBisectProxy) return;
			// 57.3: a spline control point — ONE spline undo entry per drag
			if (object.userData?.isSplineProxy) {
				onSplineProxyDragChanged(event.value);
				return;
			}
			// 51 E4: scatter instances under the gizmo — ONE terrainScatter entry per drag
			if (object.userData?.isScatterProxy) {
				onScatterProxyDragChanged(event.value);
				return;
			}
			// 33: one LOD level's offset — ONE lod write per drag, never a move
			if (object.userData?.isLodLevelProxy) {
				onLodProxyDragChanged(event.value);
				return;
			}
			// 111 deform: one control point: ONE lattice write per drag, never a move
			if (object.userData?.isLatticeProxy) {
				onLatticeProxyDragChanged(event.value);
				return;
			}
			// the multi-select pivot records per-member entries (multiTransform)
			if (object.userData?.isMultiPivot) return;
			if (event.value) {
				// animated objects: park at their base so the gizmo edits the base transform
				suspendAnimation(object.uuid);
				holdConstraints(object.uuid); // 102 M7: the gizmo edits the authored pose, not the constrained one
				// P-A: mid-sim, a grabbed dynamic body follows the gizmo kinematically
				holdBody(object.uuid);
				dragStartState = {
					uuid: object.uuid,
					pos: object.position.toArray(),
					rot: object.rotation.toArray(),
					scale: object.scale.toArray()
				};
			} else if (dragStartState && dragStartState.uuid === object.uuid) {
				resumeAnimation(object.uuid);
				releaseConstraints(object.uuid);
				releaseBody(object.uuid); // back to dynamic + throw velocity
				const after = {
					pos: object.position.toArray(),
					rot: object.rotation.toArray(),
					scale: object.scale.toArray()
				};
				const before = { pos: dragStartState.pos, rot: dragStartState.rot, scale: dragStartState.scale };
				if (JSON.stringify(before) !== JSON.stringify(after))
					recordTransform({ uuid: object.uuid, before: before, after: after });
				// 17-E A6: with auto-key armed for this object, posing it with the gizmo
				// writes keys at the playhead instead of the pose being lost.
				captureAutoKey(object.uuid, playheadOf(object.uuid));
				dragStartState = null;
			}
		});
	}

	// 132: never show the transform gizmo without a real selection — a fresh
	// reload used to leave it attached/visible at the origin with nothing to edit
	// 53 A2: the High contrast theme's gizmo — bigger, axis hues from the theme's tokens
	// a brush in hand: one finger never turns the view (brushTouch.js)
	let releaseBrush: (() => void) | null = null;
	$: brushArmed = !!$sculptObject || (!!$drawMode && $drawTool !== 'spline');
	const holdBrush = (on: boolean) => {
		if (on === !!releaseBrush) return;
		releaseBrush?.();
		releaseBrush = on ? holdBrushTouch() : null;
	};
	$: holdBrush(brushArmed);
	onDestroy(() => holdBrush(false));
	$: applyGizmoContrast($TControls, $highContrast);
	$: if ($TControls && !$editingObject && !$faceEditObject && !$splineEditObject && !$selectedObject?.uuid && !$underlayGizmo) {
		$TControls.visible = false;
		if ($TControls.object && !$TControls.object.userData?.isMultiPivot) $TControls.detach();
	}

	// --- viewport click selection (desktop) and controller ray selection (VR) ---
	const selectionRaycaster = new THREE.Raycaster();
	// 24-E2: light pick-proxies live on the helper layer (hidden from play/preview
	// cameras); this raycaster must still hit them
	selectionRaycaster.layers.enable(HELPER_LAYER);

	// 17-D3: every scene pick goes through the ONE path in $lib/scenePick, which
	// keeps the BVH trees current first and excludes the object of a live
	// edit/sculpt session — its geometry changes per frame, and its own tools keep
	// the stock raycast path. (19-B P1 lifted the body there so Explorer drops and
	// the snap engine pick exactly the same way.)
	function pickSceneObjects() {
		// R2: selection (and only selection) also gets a minimum-size hit target for
		// objects animated or scaled down to nothing — otherwise the object list is
		// the only way to reach them again.
		return sceneHits(selectionRaycaster, { tinyProxies: true });
	}

	// 30 P1: ONE dispatch, filtered by the mode the click came from — 'edit' (the editor
	// pick: only handlers that asked for Edit), 'play' (the play tap), or null (VR's
	// trigger, which has no editor mode yet and still offers every handler first)
	function runModuleClickHandlers(hit: any, mode: string | null = null) {
		return runClickHandlers(hit, mode);
	}

	// 15-O: double-click detection for "open the properties panel" — reuses the
	// existing click path instead of a separate dblclick listener. Declared at
	// COMPONENT scope: raycastSelect lives here, not in the pointer-handler block.
	let lastPick: { uuid: string | null; t: number } = { uuid: null, t: 0 };
	// 30 P2: the last plain editor click — where, when, and what it picked — so a repeat on
	// the same spot can walk DOWN the stack instead of re-picking the same object
	let lastSelectClick: { x: number; y: number; t: number; uuid: string | null } | null = null;
	// 36 F22: the last Alt+click — where, and what it took — so the next one on that spot
	// takes the next object down the stack
	let lastAltClick: { x: number; y: number; uuid: string | null } | null = null;
	let selectBehindHinted = safeStorage.getItem('hint:selectBehind') === 'true';

	// 30 P1: `mode` is where the click came from. 'edit' = the desktop editor pick, where a
	// module handler runs only if it registered for Edit (so a piano or a puzzle piece no
	// longer swallows the select) and On Click nodes do NOT fire — Interact is where the
	// scene reacts. null = VR's trigger, unchanged: every handler first, then select + pulse.
	// 41 G14: `touch` = the press was a finger, which has no Shift: a tap on an object that is
	// already selected LETS GO of it (a double-tap still does the double-click action, and in
	// Multi-select a tap toggles as Shift does). `onGizmo` = the tap landed on the seated gizmo,
	// where the only thing a still tap may do is that letting go — anything else is the gizmo's.
	function raycastSelect(
		additive = false,
		mode: string | null = null,
		click: { x: number; y: number; t: number } | null = null,
		cycle = false,
		{ touch = false, onGizmo = false, innerLights = [] }: { touch?: boolean; onGizmo?: boolean; innerLights?: any[] } = {}
	) {
		// module-owned interactive groups live at the scene root (pong, dungeon, ...)
		// 30 P3: in EDIT the nearest module-content hit that no edit handler took is
		// remembered, so a click on a board or a dungeon selects its PROXY (the object list's
		// Module content row) instead of passing through it to the floor behind
		let moduleHit: { name: string; distance: number } | null = null;
		for (const name of moduleInteractiveGroups) {
			const root = scene.getObjectByName(name);
			if (!root) continue;
			const moduleHits = selectionRaycaster.intersectObject(root, true);
			if (moduleHits.length > 0 && runModuleClickHandlers(moduleHits[0].object, mode)) return true;
			if (moduleHits.length > 0 && (!moduleHit || moduleHits[0].distance < moduleHit.distance))
				moduleHit = { name, distance: moduleHits[0].distance };
		}
		// a light inside a group is hit by its handle, in depth order with the meshes
		const hits = innerLights.length ? [...pickSceneObjects(), ...innerLights].sort((a, b) => a.distance - b.distance) : pickSceneObjects();
		// 30 P2: SELECT-THROUGH — collapse the hits into a stack of top-level targets and
		// prefer the first OPAQUE one (a 0.12-opacity wall, a flagged ceiling or a hidden
		// node no longer wins the click); a plain repeat on the same spot walks down it.
		// 36 F22: water (and, by the scene's setting, transparent surfaces and triggers) stands
		// aside too; Alt+click walks the whole stack front to back instead
		const stack = withInnerLights(pickStack(hits, editorTargetOf, editorPass()), innerLights, editorTargetOf);
		const altPick = cycle && click ? altCycleIndex(stack, click, lastAltClick) : null;
		// 41 G14: on a finger, a repeat tap on a SELECTED front object lets go of it rather than
		// walking to what is behind (on a phone the Objects list reaches that) — in most scenes
		// the floor is behind everything, so the walk would make letting go impossible
		const front = stack.length ? stack[primaryIndex(stack)] : null;
		const frontHeld = touch && !additive && !!front && $selectedObjects.includes(front.uuid);
		const choice = altPick
			? { index: altPick.index, cycled: altPick.of > 1 }
			: chooseInStack(stack, click ?? { x: -1e6, y: -1e6, t: 0 }, !additive && click && !frontHeld ? lastSelectClick : null);
		const chosen = choice.index >= 0 ? stack[choice.index] : null;
		if (onGizmo && !(chosen && $selectedObjects.includes(chosen.uuid))) return true; // the gizmo's tap
		if (mode === 'edit' && !onGizmo && !additive && !altPick && moduleHit && moduleGroupOf(moduleHit.name) && (!chosen || moduleHit.distance < chosen.hit.distance)) {
			deselectObject();
			selectModuleGroup(moduleHit.name);
			return true;
		}
		if (chosen) {
			// modules may consume the click (buttons, instruments, ...) — in Edit only the
			// ones that asked for it (an editor tool), everything else in VR
			if (runModuleClickHandlers(chosen.hit.object, mode)) return true;
			const target = chosen.target;
			if (altPick && click && target) {
				lastAltClick = { x: click.x, y: click.y, uuid: target.uuid };
				notePickCycled(target, click.x, click.y, altPick.index, altPick.of);
			} else if (click && !additive) {
				lastSelectClick = { ...click, uuid: target.uuid };
				// the first time a click lands on a stack, say how to reach what is behind
				if (stack.length > 1 && !selectBehindHinted) {
					selectBehindHinted = true;
					safeStorage.setItem('hint:selectBehind', 'true');
					showToast('Click again to select behind, or Alt+click to cycle through everything here');
				}
			}
			if (target) {
				// 15-O: a plain click SELECTS; the properties panel opens on a
				// DOUBLE-click (or via the context menu / object list / a pinned
				// panel). It used to open on EVERY single click — that is exactly
				// what the pin now controls deliberately.
				const now = click?.t ?? Date.now();
				const isDouble = !additive && !altPick && lastPick.uuid === target.uuid && now - lastPick.t < 400;
				lastPick = { uuid: target.uuid, t: now };
				// 41 G14 (above): a finger's tap on a selected object takes it out of the selection
				if (touch && !additive && !altPick && !isDouble && $selectedObjects.includes(target.uuid)) {
					const rest = $selectedObjects.filter((uuid) => uuid !== target.uuid);
					lastPick = { uuid: null, t: 0 };
					lastSelectClick = null;
					if (rest.length) applySelectionSet(rest);
					else deselectObject();
					return true;
				}
				if (onGizmo && !additive) return true; // a double-tap on the gizmo stays the gizmo's
				// shift-click toggles set membership (13)
				// 85: WHAT a double-click does is a preference now. 'properties' is
				// the default and the behaviour 15-O shipped; the other three exist
				// because a modelling session wants something else from the same
				// gesture. The SELECT happens either way — the action follows it
				// rather than replacing it.
				// 36 U9: a double-click on a RED placeholder retries its file (and only selects it)
				if (isDouble && retryIfFailed(target)) {
					selectObject(target.uuid, false, additive);
					return true;
				}
				const action = $doubleClickAction;
				selectObject(target.uuid, isDouble && action === 'properties', additive);
				if (isDouble && action === 'meshedit') void withFaceEdit((fe) => fe.enterFaceEdit(target.uuid));
				else if (isDouble && action === 'sametype') selectSameType(target.uuid);
				else if (isDouble && action === 'isolate') {
					focusObject(target.uuid);
					isolateObjects([target.uuid]);
				}
				// 134: pulse any OnClick node targeting it — not from the EDIT pick (30 P1:
				// selecting a button in the editor must not press it; Interact does that)
				if (mode !== 'edit') fireObjectClick(target.uuid);
				return true;
			}
		}
		// nothing selectable under the ray: tell whoever is holding a gesture (23-B1's
		// desktop cable) before the caller deselects. Never consumes.
		fireClickMiss();
		return false;
	}

	// 72 LK3: the scene's look in a headset (Outline is not mounted there)
	onMount(() => installXrLook(renderer, scene));
	onMount(watchSessions); // a session that shows no picture is ended
	// an accepted offer may be switched off once threlte holds its session (xrOffer.js)
	const { session: heldSession } = useXR();
	$: if ($heldSession) {
		xrSessionHeld($heldSession);
		awaitPicture($heldSession, () => renderer.info.render.frame);
	}
	// a session the browser grants over a page change: the same mode and list as every other way in
	onMount(() => {
		const xr = /** @type {any} */ (navigator).xr;
		const granted = () => {
			const mode = entryMode(get(vrPassthrough));
			toggleXRSession(mode, entryInit(mode), 'enter')?.catch(() => {});
		};
		xr?.addEventListener?.('sessiongranted', granted);
		return () => xr?.removeEventListener?.('sessiongranted', granted);
	});
	// /play: the gizmo component loads the first time it would show, unlocked with something selected (the
	// editor has it from boot); a gizmo made then takes the standing selection (reseatGizmo below)
	$: if (!$gizmoComponent && !$isLocked && !$isVRMode && $selectedObjects.length) loadGizmoComponent();
	onMount(() => {
		startLightHelpers();
		startColliderHelpers();
		startCameraHelpers();
		startCables(); // 23-A4
		startEditorNavigation();
		startSnapEngine(); // 19-B: wires the element-snap candidate marker
		// ONE plain object dragged through a Face / Custom frame rides the selection pivot: it keeps what a
		// direct drag does for it below (its constraints held for the drag, a key written when auto-key is armed)
		registerStandInHooks({
			begin: (uuid) => holdConstraints(uuid),
			end: (uuid) => {
				releaseConstraints(uuid);
				captureAutoKey(uuid, playheadOf(uuid));
			}
		});
		// #20 P5: hand editResume the LIVE session modules. It imports nothing itself
		// (a static import would close a cycle through history; a dynamic one binds a
		// SECOND instance once vite HMR-stamps the app's copy, which is exactly how the
		// first attempt saved "no session" while a session was visibly open). This
		// component already imports all five for real — the 15-D registration shape.
		const offEditResume = registerEditResumeSources({
			selection: () => get(selectedObjects) ?? [],
			exists: (uuid) => !!get(objectsGroup)?.getObjectByProperty?.('uuid', uuid),
			// all three session stores hold a UUID STRING, not an object — the first version
			// read `.uuid` off them and so captured nothing while a session was visibly open
			faceSession: () => {
				const uuid = get(faceEditObject);
				if (!uuid) return null;
				return {
					uuid,
					submode: get(faceEditSubmode) ?? 'faces',
					tris: (get(faceEditSelectedTris) ?? []).slice()
				};
			},
			vertexSession: () => {
				const uuid = get(editingObject);
				return uuid ? { uuid } : null;
			},
			sculptSession: () => {
				const uuid = get(sculptObject);
				return uuid ? { uuid } : null;
			},
			applySelection: (uuids) => applySelectionSet(uuids),
			enterFace: (uuid, submode, tris) => {
				const resume = (fe: typeof import('$lib/faceEdit')) => {
					fe.enterFaceEdit(uuid);
					// enterFaceEdit can REFUSE (the triangle cap) — a legitimate outcome on a
					// machine that is not the author's; the scene stays loaded and unedited
					if (!get(faceEditObject)) return null;
					// the submode switch refreshes BOTH overlays and re-seats the gizmo, so it
					// has to run BEFORE the picks or it wipes them
					// only 'edges' can reach here: 'vertices' returned above and 'faces' is the
					// session's own entry submode (lang="ts", so the literal has to be narrowed)
					if (submode === 'edges') fe.setFaceSubmode('edges');
					else if (tris.length) faceEditSelectedTris.set(tris);
					return submode;
				};
				const fe = faceEditNow();
				if (fe) return resume(fe);
				// 102-boot-diet-2: the face editor is a lazy chunk; a restore that comes before it
				// lands resumes the session once it does (applyEditResume's callers ignore the verdict)
				void loadFaceEdit().then(resume, () => {});
				return null;
			},
			enterVertex: (uuid) => {
				enterEditMode(uuid);
				return !!get(editingObject);
			},
			enterSculpt: (uuid) => {
				enterSculpt(uuid);
				return !!get(sculptObject);
			}
		});
		// tell peers our controllers are gone when the VR session ends
		const onSessionEnd = () => {
			$vrControlsModule?.clearPresses(); // no press is held outside VR (cardArm.js)
			if (xrAutoClearWas !== null) renderer.autoClear = xrAutoClearWas; // fix-film
			xrAutoClearWas = null;
			exitEditMode(); // leave vertex edit mode cleanly (113)
			faceEditNow()?.exitFaceEdit(); // and face edit mode (118)
			exitSplineEdit(); // and any spline session (57.4)
			$isVRMode = false; // back to the editor whichever way the session ended
			$vrControlsModule?.resetWorldRig(); // the grabbed world snaps back to 1:1 (least surprise)
			$peers?.send({ type: 'vrhands', left: null, right: null, active: false });
			import('$lib/vr/agentComfort.js').then((m) => m.stopAgentComfort()).catch(() => {}); // 85b S5
		};
		renderer.xr.addEventListener('sessionend', onSessionEnd);

		// 188: rebind on hands<->controllers / reconnect — the controller slot can
		// flip handedness, so reset per-slot input state + drop in-progress grabs
		const onSourcesChange = () => $vrControlsModule?.onInputSourcesChange();
		const onSessionStart = () => {
			renderer.xr.getSession()?.addEventListener('inputsourceschange', onSourcesChange);
			// W3: the AUTHORITATIVE half of the VR flag. playMode sets it optimistically
			// one line before the click (the VR configuration has to be armed before the
			// first XR frame) and arms a watchdog to undo that GUESS if no session ever
			// starts. This is the event that proves one did, so it cancels the watchdog
			// and asserts the flag. Asserting rather than trusting the guess is what lets
			// a session accepted AFTER the watchdog already fired still come up in VR.
			noteXRSessionStarted();
			$isVRMode = true;
			// 85b S5: agent lines as headset toasts, agent-made objects fade in
			import('$lib/vr/agentComfort.js').then((m) => m.startAgentComfort()).catch(() => {});
		};
		renderer.xr.addEventListener('sessionstart', onSessionStart);

		const element = renderer.domElement;

		// 27-G (audit M13): a lost WebGL context is SILENT. The canvas stops updating while
		// every other part of the app keeps answering, so it reads to a user as "the whole
		// thing froze" with nothing to act on. preventDefault() is load-bearing rather than
		// a formality: without it the browser never fires a restore event AT ALL, so there
		// is no way back short of a reload.
		const onContextLost = (event: any) => {
			event.preventDefault();
			// 100 C1: the Cinematic view released the context on purpose (it draws on its own canvas)
			if (mainContextReleased()) return;
			$contextLost = true;
		};
		const onContextRestored = () => {
			// three rebuilds its own GPU objects lazily, but a material compiled against the
			// dead context keeps its stale program, so force a recompile across the scene.
			$globalScene?.traverse((o: any) => {
				const list = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
				for (const m of list) if (m) m.needsUpdate = true;
			});
			$contextLost = false;
		};
		// a phone backgrounding the tab loses and restores the context routinely: the overlay
		// (and the error report) wait for a loss that outlasts the grace rule in contextLoss.js
		startContextLossGate(contextLost, contextLossShown);
		// 101 F3: the listeners attach through the renderer seam (one place for the 100 switch)
		const offContextLoss = watchContextLoss(element, onContextLost, onContextRestored);
		let downPosition = null;
		let downTime = 0;
		let strokeActive = false;
		// #20: is the marquee in progress selecting mesh ELEMENTS rather than objects?
		let elementMarquee = false;
		let sculptActive = false; // T-2 brush drag in progress
		// the sculpt / paint / scatter brush and the freehand pen on touch: one finger is theirs, two are the camera's
		const brush = brushFingers(() => {
			if (sculptActive) {
				if (scatterSelectArmed()) scatterTool()?.scatterSelectCancel();
				else sculptTool()?.cancelStroke();
			}
			if (strokeActive) cancelDraw();
			sculptActive = strokeActive = false;
			hideCursor();
		});
		let lastSculptAt = 0;
		// shift-drag box select (13). Annotated because this file is lang="ts" and the
		// #20 element-marquee branch is a second assignment site — without a type the
		// inference goes implicit-any at every one of them.
		let marqueeStart: number[] | null = null;
		let rightDown = null; // right-click TAP opens the Add/object menu (77)
		let lastSplineClick = { at: 0, x: 0, y: 0 }; // 57.2: a second click here finishes the spline
		let lastPointerXY: number[] | null = null; // last cursor position, for keyboard-opened menus

		const ndcOfEvent = (event: any) => {
			const rect = element.getBoundingClientRect();
			return new THREE.Vector2(
				((event.clientX - rect.left) / rect.width) * 2 - 1,
				-((event.clientY - rect.top) / rect.height) * 2 + 1
			);
		};
		const setRayFromEvent = (event) => {
			selectionRaycaster.setFromCamera(ndcOfEvent(event), camera.current);
		};
		// 30 P1: an Interact carry in progress (the camera controls stand down for it)
		let interactCarrying = false;
		// 41 G4: the pointer that carries — a second finger (a pinch) must not drag the carry
		let interactCarryPointer = -1;
		// the press that CAN start an Interact gesture: no editor session or tool holds it
		const interactPress = () =>
			editorInteractActive() && !$specatorMode && !$editingObject && !$faceEditObject && !$splineEditObject && !$drawMode && !$sculptObject;

		// 37 (DEVX #29): a module may OWN a press — Interact, or Edit when no editor tool or
		// session holds it (a handler that asked for 'edit'); Play's presses are playInteract's
		let modulePressOwned = false;
		// 64-vector-edit: the press that claimed it (a second finger hands both to the camera)
		let modulePress: PointerEvent | null = null;
		const modulePressMode = () => {
			if ($isLocked === true || $isVRMode || $specatorMode) return null;
			if (interactPress()) return 'interact';
			if (editorInteractActive() || $editingObject || $faceEditObject || $splineEditObject || $drawMode || $sculptObject) return null;
			return 'edit';
		};

		const onPointerDown = (event) => {
			// 64-vector-edit: a SECOND finger while a tool holds the first — the tool lets go (and undoes
			// what the first finger began) and the camera takes the pinch / two-finger pan
			if (modulePressOwned && event.pointerType === 'touch' && modulePress && event.pointerId !== modulePress.pointerId) {
				setRayFromEvent(event);
				modulePointerCancel(selectionRaycaster, event);
				modulePressOwned = false;
				handOrbitPointers([modulePress, event]);
				modulePress = null;
				downPosition = null;
				return;
			}
			if (event.button === 0) {
				const pm = modulePressMode();
				if (pm && modulePointerWanted(pm)) {
					setRayFromEvent(event);
					if (modulePointerDown(pm, selectionRaycaster, event)) {
						modulePressOwned = true;
						modulePress = event;
						setOrbitEnabled(false);
						return;
					}
				}
			}
			if (event.button === 2) {
				rightDown = [event.clientX, event.clientY, Date.now()];
				return;
			}
			if (event.button !== 0) return;
			// 57.3: a spline radius dot drags vertically for thickness — grabbed on
			// pointerdown (like the sculpt brush) so orbit pauses for the gesture
			if ($splineEditObject && !$isLocked && !$isVRMode) {
				setRayFromEvent(event);
				if (beginRadiusDrag(selectionRaycaster, event.clientY)) {
					setOrbitEnabled(false);
					return;
				}
			}
			if (brushArmed && $TControls?.dragging) return; // a second finger while the gizmo is held: the gizmo keeps the gesture
			if (brushArmed && !$isLocked && !$isVRMode && !brush.press(event)) return;
			// draw mode: dragging paints a FREEHAND stroke instead of orbiting; the
			// spline tool places its points on pointerUP instead (57.2)
			if ($drawMode && $drawTool !== 'spline' && !$isLocked && !$isVRMode && captureOwns('draw')) {
				strokeActive = true;
				brush.own(event);
				setOrbitEnabled(false);
				setRayFromEvent(event);
				strokePointFromRay(selectionRaycaster);
				return;
			}
			// T-2: sculpt mode — dragging brushes the terrain instead of orbiting
			if ($sculptObject && !$isLocked && !$isVRMode) {
				// 51 E4: the Scatter Select tool — a press picks instances / starts a box; a
				// press on a gizmo handle is the gizmo's (it sets `axis` on hover)
				if (scatterSelectArmed()) {
					if ($TControls?.axis) return;
					scatterSelectDown($sculptObject, event);
					sculptActive = true;
					brush.own(event);
					setOrbitEnabled(false);
					return;
				}
				const terrain = $objectsGroup?.getObjectByProperty('uuid', $sculptObject);
				setRayFromEvent(event);
				const hit = terrain ? selectionRaycaster.intersectObject(terrain, !terrain.isMesh)[0] : null; // 51-surface: a group host's children
				if (hit) {
					sculptActive = true;
					brush.own(event);
					lastSculptAt = performance.now();
					setOrbitEnabled(false);
					beginStroke($sculptObject);
					const local = terrain.worldToLocal(hit.point.clone());
					strokeMove($sculptObject, local.x, local.z, 0.016, local.y); // y feeds the mesh brush
				}
				return;
			}
			// 30 P1: INTERACT — a press on a dynamic body of a running sim CARRIES it along the
			// cursor (play's hold, unforked); anything else is a click-or-orbit, and never a
			// marquee (a box SELECTS, which Interact does not do)
			if (interactPress()) {
				setRayFromEvent(event);
				if (cursorGrabStart(selectionRaycaster, ndcOfEvent(event), camera.current)) {
					interactCarrying = true;
					interactCarryPointer = event.pointerId;
					setOrbitEnabled(false);
					return;
				}
				downPosition = [event.clientX, event.clientY];
				downTime = eventNow(event);
				return;
			}
			// Shift+drag = marquee select (13) — orbit pauses for the gesture
			// #20: inside a MESH SESSION the same gesture boxes ELEMENTS instead of objects.
			// A separate branch, not a loosened gate: the object marquee must never run in a
			// session and vice versa, and `elementMarquee` tells pointerup which it was.
			if (
				(event.shiftKey || event.ctrlKey || event.metaKey || $multiSelectMode) &&
				!$isLocked &&
				!$isVRMode &&
				!$specatorMode &&
				($editingObject || $faceEditObject) &&
				!$TControls?.dragging
			) {
				marqueeStart = [event.clientX, event.clientY];
				elementMarquee = true;
				setOrbitEnabled(false);
				downPosition = [event.clientX, event.clientY];
				downTime = eventNow(event);
				return;
			}
			// #20 P4: the touch Multi-select mode stands in for Shift, since a finger
			// cannot hold a modifier. Same code path, so there is exactly one marquee.
			if ((event.shiftKey || $multiSelectMode) && !$isLocked && !$isVRMode && !$specatorMode && !$editingObject && !$faceEditObject && !$splineEditObject) {
				marqueeStart = [event.clientX, event.clientY];
				setOrbitEnabled(false);
			}
			downPosition = [event.clientX, event.clientY];
			downTime = eventNow(event);
		};

		// 36 S6: while Alt is held, preview what an Alt+click would select — a box around it
		// and the "2 of 4" chip — and nothing at all otherwise. Editor Edit mode only.
		let altHeld = false;
		let lastAltPreviewAt = 0;
		const altPreviewAllowed = () =>
			$isLocked !== true && !editorInteractActive() && !$editingObject && !$faceEditObject && !$sculptObject && !$splineEditObject && !$drawMode && !$measureMode;
		const updateAltPreview = (x: number, y: number) => {
			if (!altHeld || !altPreviewAllowed() || !$objectsGroup) return hidePickPreview();
			const rect = element.getBoundingClientRect();
			if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return hidePickPreview();
			const at = document.elementFromPoint(x, y);
			if (at !== element) return hidePickPreview();
			selectionRaycaster.setFromCamera(new THREE.Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1), camera.current);
			const stack = pickStack(pickSceneObjects(), editorTargetOf, editorPass());
			const next = altCycleIndex(stack, { x, y }, lastAltClick);
			if (next.index < 0) return hidePickPreview();
			showPickPreview($globalScene, stack[next.index].target, x, y, next.index, next.of);
		};
		// while Alt is held the gizmo stands down: Alt+click SELECTS, and the gizmo of the
		// object the last Alt+click took (the water box around the fish) would otherwise sit
		// over the very spot the next Alt+click aims at and swallow it
		let gizmoParked = false;
		const parkGizmo = (park: boolean) => {
			const controls: any = $TControls;
			if (!controls) return;
			if (park && controls.enabled && !controls.dragging) {
				controls.enabled = false;
				gizmoParked = true;
			} else if (!park && gizmoParked) {
				controls.enabled = true;
				gizmoParked = false;
			}
		};
		const setAltHeld = (held: boolean) => {
			if (held === altHeld) return;
			altHeld = held;
			parkGizmo(altHeld);
			if (!altHeld) hidePickPreview();
		};
		const onAltKey = (event: KeyboardEvent) => {
			const held = event.type === 'keydown' ? event.altKey || event.key === 'Alt' : event.altKey && event.key !== 'Alt';
			if (held === altHeld) return;
			setAltHeld(held);
			if (altHeld && lastPointerXY) updateAltPreview(lastPointerXY[0], lastPointerXY[1]);
		};
		const onAltBlur = () => setAltHeld(false);
		window.addEventListener('keydown', onAltKey);
		window.addEventListener('keyup', onAltKey);
		window.addEventListener('blur', onAltBlur);
		const onPointerMove = (event) => {
			// 37: a module-owned press hears the drag, and nothing else does
			if (modulePressOwned) {
				if (modulePress && event.pointerId !== modulePress.pointerId) return; // only the owning finger
				setRayFromEvent(event);
				modulePointerMove(selectionRaycaster, event);
				return;
			}
			// 36 S6: the Alt preview follows the cursor (~30 Hz) and goes the moment Alt is let go
			if (event.altKey !== altHeld) setAltHeld(event.altKey);
			if (altHeld && !event.buttons && performance.now() - lastAltPreviewAt > 33) {
				lastAltPreviewAt = performance.now();
				updateAltPreview(event.clientX, event.clientY);
			}
			// 30 P1: an Interact carry follows the cursor
			if (interactCarrying && event.pointerId === interactCarryPointer) cursorGrabMove(ndcOfEvent(event));
			// 57.3: a radius drag owns the gesture (thickness, not the camera)
			if (radiusDragActive()) {
				radiusDragMove(event.clientY);
				return;
			}
			// remember where the cursor is so keyboard commands (Shift+A) can anchor to
			// it and spawn under it — null until the pointer has moved at least once
			lastPointerXY = [event.clientX, event.clientY];
			notePointer(event.clientX, event.clientY); // 103 H4: Move now starts from here
			// 19-B: the element-snap search is cursor-based — track the pointer while a
			// gizmo drag runs (this listener is on window, so mid-gesture moves arrive)
			if ($TControls?.dragging) setSnapPointer(event.clientX, event.clientY);
			// M9b: the knife's rubber band follows the pointer while a cut is pending
			if ($knifePreview) faceEditNow()?.knifeHover([event.clientX, event.clientY]);
			if ($bisectPreview) faceEditNow()?.bisectHover([event.clientX, event.clientY]);
			// 47 M1: where the next measure click would land (the snap marker + rubber band) — a
			// mouse that is not pressing; a finger has no hover
			if ($measureMode && captureOwns('measure') && !event.buttons && event.pointerType !== 'touch')
				measureHoverAt([event.clientX, event.clientY], event.target === element);
			if (marqueeStart) {
				$marqueeRect = {
					x0: Math.min(marqueeStart[0], event.clientX),
					y0: Math.min(marqueeStart[1], event.clientY),
					x1: Math.max(marqueeStart[0], event.clientX),
					y1: Math.max(marqueeStart[1], event.clientY)
				};
			}
			brush.track(event);
			if (brush.foreign(event) || brush.viewing()) return;
			// 51 E4: the Scatter Select tool draws a box, never a brush ring
			if ($sculptObject && scatterSelectArmed()) {
				hideCursor();
				if (sculptActive) {
					scatterSelectMove(event);
					return;
				}
			}
			// T-2: the brush cursor tracks the terrain; a held button keeps sculpting
			else if ($sculptObject) {
				const terrain = $objectsGroup?.getObjectByProperty('uuid', $sculptObject);
				setRayFromEvent(event);
				const hit = terrain ? selectionRaycaster.intersectObject(terrain, !terrain.isMesh)[0] : null; // 51-surface: a group host's children
				if (hit) {
					// mesh sculpt: orient the brush ring to the surface
					const worldNormal = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : null;
					showCursorAt(hit.point, worldNormal);
					if (sculptActive) {
						const now = performance.now();
						const dt = Math.min((now - lastSculptAt) / 1000, 0.1);
						lastSculptAt = now;
						const local = terrain.worldToLocal(hit.point.clone());
						strokeMove($sculptObject, local.x, local.z, dt, local.y);
					}
				} else hideCursor();
				if (sculptActive) return;
			}
			if (!strokeActive) return;
			setRayFromEvent(event);
			strokePointFromRay(selectionRaycaster);
		};

		const marqueePick = () => {
			// screen-project every top-level object's bounds center; inside = picked
			const rect = element.getBoundingClientRect();
			const area = $marqueeRect;
			const picked = [];
			const center = new THREE.Vector3();
			// 102b-arrange: a box skips objects on a LOCKED layer and on a layer hidden here
			const locked: Set<string> | undefined = (editorPass() as any).lockedLayers;
			for (const object of $objectsGroup?.children ?? []) {
				const layer = object.userData?.layer;
				if (layer && (locked?.has(layer) || object.visible === false)) continue;
				const box = new THREE.Box3().setFromObject(object);
				if (!isFinite(box.min.x)) continue;
				box.getCenter(center).project(camera.current);
				const sx = rect.left + ((center.x + 1) / 2) * rect.width;
				const sy = rect.top + ((1 - center.y) / 2) * rect.height;
				if (center.z < 1 && sx >= area.x0 && sx <= area.x1 && sy >= area.y0 && sy <= area.y1)
					picked.push(object.uuid);
			}
			return picked;
		};

		const onPointerUp = (event) => {
			brush.lift(event);
			if (brush.foreign(event)) return;
			if (modulePressOwned && event.button === 0) {
				if (modulePress && event.pointerId !== modulePress.pointerId) return;
				modulePressOwned = false;
				modulePress = null;
				setRayFromEvent(event);
				modulePointerUp(selectionRaycaster, event);
				setOrbitEnabled(true);
				downPosition = null;
				return;
			}
			if (interactCarrying && event.button === 0 && event.pointerId === interactCarryPointer) {
				interactCarrying = false;
				cursorGrabEnd(); // a throw (false if the carry was already cancelled)
				setOrbitEnabled(true);
				downPosition = null;
				return;
			}
			if (radiusDragActive() && event.button === 0) {
				endRadiusDrag(); // final broadcast + one undo entry
				setOrbitEnabled(true);
				downPosition = null;
				return;
			}
			// #20: an ELEMENT box — vertices, edges or faces, whichever mode is open
			if (marqueeStart && elementMarquee && event.button === 0) {
				const start = marqueeStart;
				marqueeStart = null;
				elementMarquee = false;
				setOrbitEnabled(true);
				const moved = Math.hypot(event.clientX - start[0], event.clientY - start[1]);
				$marqueeRect = null;
				if (moved > 8) {
					const box = element.getBoundingClientRect();
					// the gesture is in CLIENT pixels and the projection wants CANVAS-relative
					// ones — the canvas is not at the window origin (chrome sits above it)
					const local = {
						x1: start[0] - box.left,
						y1: start[1] - box.top,
						x2: event.clientX - box.left,
						y2: event.clientY - box.top
					};
					const size = { width: box.width, height: box.height };
					// a box ADDS: it already needs Shift/Ctrl or the Multi-select mode to start
					if ($editingObject) {
						// vertices seat their own gizmo through setAnchor
						selectVerticesInRect(local, camera.current, size, true);
					} else {
						faceEditNow()?.selectElementsInRect(local, camera.current, size, true);
						// FACES need the gizmo seated explicitly, exactly as the click path
						// does it — an edge selection re-seats itself through
						// withSelectionHistory, and attachFaceGizmo refuses in edge mode
						// anyway. Without this a boxed face selection had no gizmo, which is
						// what the user hit: it worked in vertices and not in faces.
						if ($faceEditSubmode !== 'edges') {
							if ($faceEditOp === 'move') faceEditNow()?.attachFaceGizmo();
							else faceEditNow()?.detachFaceGizmo();
						}
					}
					downPosition = null;
					return;
				}
				// too short to be a box: fall through, so a modified CLICK still toggles
			}
			if (marqueeStart && event.button === 0) {
				const start = marqueeStart;
				marqueeStart = null;
				setOrbitEnabled(true);
				const moved = Math.hypot(event.clientX - start[0], event.clientY - start[1]);
				if ($marqueeRect && moved > 8) {
					// marquee ADDS to the selection (it already needs Shift to start)
					const picked = marqueePick();
					$marqueeRect = null;
					downPosition = null;
					if (picked.length) {
						applySelectionSet([...new Set([...$selectedObjects, ...picked])]);
					}
					return;
				}
				$marqueeRect = null;
				// fall through: a stationary shift-click toggles the hit object
			}
			if (sculptActive && event.button === 0) {
				sculptActive = false;
				brush.done();
				setOrbitEnabled(true);
				if ($sculptObject && scatterSelectArmed()) scatterSelectUp($sculptObject, event, camera.current);
				else sculptEndStroke(); // flush the pending preview + ONE undoable snapshot
				return;
			}
			if (strokeActive && event.button === 0) {
				strokeActive = false;
				brush.done();
				setOrbitEnabled(true);
				endStroke();
				return;
			}
			if (event.button !== 0 || !downPosition) return;
			const moved = Math.hypot(event.clientX - downPosition[0], event.clientY - downPosition[1]);
			downPosition = null;
			// only a short, stationary click selects — dragging orbits the camera
			// 54 X4: timed by the events themselves — a slow frame between them is not a long press
			if (moved > 5 || eventNow(event) - downTime > 400) return;
			if ($isLocked || $isVRMode || $specatorMode) return;
			// 21-C3: the FLATTEN pick captures one click the same way — it is aimed at
			// another OBJECT rather than a point, so it must also sit ahead of the
			// selection path below, which would otherwise just select the terrain
			if ($flattenPicking && captureOwns('flatten')) { // 78 F5: the top capture owns the click
				setRayFromEvent(event);
				if (flattenPickClick(selectionRaycaster)) return;
			}
			// 19-B P3: snap-anchor pick mode captures ONE click (the measure shape) —
			// BEFORE the gizmo guard, because the attached gizmo's hover (axis set)
			// would swallow a pick click anywhere near the object's centre
			if ($snapAnchorPicking) {
				setRayFromEvent(event);
				snapAnchorClick(selectionRaycaster, [event.clientX, event.clientY]);
				return;
			}
			// the gizmo orientation's FACE pick captures one click too, on ANY object, ahead of the gizmo
			// guard and of the selection path (which would select the object the face is on)
			if ($gizmoFacePicking) {
				setRayFromEvent(event);
				// armed through the actions, so they are in; the fallback re-aims once they are
				const orient = orientationNow();
				if (orient) orient.gizmoFaceClick(selectionRaycaster);
				else warmOrientation().then((m) => { setRayFromEvent(event); m.gizmoFaceClick(selectionRaycaster); });
				return;
			}
			// 81 X4: calibrating a reference image's scale captures its two clicks the same way
			if ($underlayCalibrate && captureOwns('ref-calibrate')) {
				setRayFromEvent(event);
				if (underlayGizmoNow()?.underlayCalibrateClick(selectionRaycaster.ray)) return;
			}
			// 110 row 3: a reference image's Trace takes ONE click inside a shape on the picture
			if ($underlayTrace && captureOwns('ref-trace')) {
				setRayFromEvent(event);
				if (underlayGizmoNow()?.underlayTraceClick(selectionRaycaster.ray)) return;
			}
			// mesh PIVOT pick mode captures ONE click the same way — and for the same
			// reason it sits ahead of the gizmo guard: the seated mesh gizmo's hover
			// would swallow a click anywhere near the point you are aiming at
			if ($meshPivotPicking) {
				setRayFromEvent(event);
				meshPivotClick(
					lookupEditable($editingObject ?? $faceEditObject ?? ''),
					selectionRaycaster,
					[event.clientX, event.clientY]
				);
				return;
			}
			// ignore clicks on the transform gizmo (axis is set while hovering a handle) — not an
			// Alt+click, which selects through it (36 F22; the gizmo is parked while Alt is held)
			// 41 G14: a FINGER's still tap on the gizmo may still let go of the object under it —
			// a touch gizmo covers most of a small object, which is what the finger aims at
			const touchTap = event.pointerType === 'touch';
			// (an object's gizmo only — a mesh / spline session's gizmo keeps every tap)
			const onGizmo =
				!!$TControls && !$TControls.dragging && !!$TControls.axis && !event.altKey &&
				!$editingObject && !$faceEditObject && !$splineEditObject && !$measureMode && !splineToolActive();
			if ($TControls && ($TControls.dragging || ($TControls.axis && !event.altKey)) && !(touchTap && onGizmo)) return;
			// #778 follow-up: a tap the gizmo itself answered (the touch layout's knob switching the tool) is not a select
			if ($TControls && performance.now() - ($TControls.tapTakenAt ?? -1e9) < 600) return;
			if (!$objectsGroup) return;

			const rect = element.getBoundingClientRect();
			const ndc = new THREE.Vector2(
				((event.clientX - rect.left) / rect.width) * 2 - 1,
				-((event.clientY - rect.top) / rect.height) * 2 + 1
			);
			selectionRaycaster.setFromCamera(ndc, camera.current);
			// Ctrl+Alt+click pings the pointed spot for every peer (36 F22: plain Alt+click is
			// the selection cycle now — Blender/Unity's gesture for "the thing behind")
			if (event.altKey && (event.ctrlKey || event.metaKey)) {
				// mcp-diorama2 (19): a SURFACE hit — selection's tiny-object / measurement proxies sit at an object's
				// origin, so a ping near a small thing used to land on its origin instead of where you pointed
				const hit = surfaceHit(pickSceneObjects());
				const planePoint = new THREE.Vector3();
				const point = hit?.point ??
					(selectionRaycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), planePoint)
						? planePoint : null);
				if (point) sendPing(point, undefined, hit); // 85b S2: the hit = what it landed on
				return;
			}
			// 57.2: the spline tool places a control point per click; a second click
			// in the same spot (double-click) finishes, like Enter/Finish do
			if (splineToolActive() && captureOwns('draw')) {
				// two quick clicks apart are two points: counted as a double-click they ended the spline, or threw it away
				const now = Date.now(), { clientX: x, clientY: y } = event;
				const same = Math.hypot(x - lastSplineClick.x, y - lastSplineClick.y) < (touchTap ? 24 : 8);
				if (same && now - lastSplineClick.at < 400) finishSpline();
				else splinePlaceFromRay(selectionRaycaster);
				lastSplineClick = { at: now, x, y };
				return;
			}
			// 57.3: while editing a spline, clicks pick its handles (move a point /
			// insert one on a span marker) instead of selecting objects
			if ($splineEditObject && splineEditClick(selectionRaycaster, event.ctrlKey || event.shiftKey || event.metaKey || $multiSelectMode)) return; // 78 F4: additive = multi-select points
			// a Path patrol node capturing waypoints takes the click
			if (captureOwns('path') && capturePathClick(selectionRaycaster)) return;
			// measure mode captures clicks entirely
			if ($measureMode && captureOwns('measure')) {
				measureClick(selectionRaycaster, $objectsGroup, [event.clientX, event.clientY], { touch: touchTap });
				return;
			}
			// while editing a mesh, clicks pick vertex handles instead of objects;
			// ctrl/shift-click adds to the Create-face multi-selection (177)
			if ($editingObject) {
				// D2: a miss deselects all vertices (parking the gizmo, D5) — the
				// session and the object selection stay (deliberate)
				// 99 K8: Ctrl alone (or the Path toggle) adds the shortest path from the anchor
				if (!raycastHandles(selectionRaycaster, event.ctrlKey || event.shiftKey || event.metaKey || $multiSelectMode, pathGesture(event)))
					clearVertexSelection();
				return;
			}
			// face edit mode (135 desktop): a click highlights the face under it,
			// and 163 attaches the transform gizmo to it (drag = move/rotate/scale)
			if ($faceEditObject) {
				// M9b KNIFE: clicks anywhere — the cut is a SCREEN line, so it does not need to hit
				// the mesh at all (that is the point: you cut across a silhouette). The first click
				// only records; 37 R11: an ADDITIVE click (the selection's add gesture) places a
				// polyline corner, a plain one ends the cut, cuts and disarms.
				if ($faceEditOp === 'knife') {
					faceEditNow()?.knifeClick([event.clientX, event.clientY], event.ctrlKey || event.shiftKey || event.metaKey || $multiSelectMode);
					return;
				}
				// 99 K8 BISECT: two clicks draw the cut line (a screen line, like the knife's)
				if ($faceEditOp === 'bisect') {
					faceEditNow()?.bisectClick([event.clientX, event.clientY]); // armed = in a session = loaded (102-boot-diet-3)
					return;
				}
				// A8: lookupEditable also finds the scene-root collider-edit proxy
				const edited = lookupEditable($faceEditObject);
				const hit = edited ? selectionRaycaster.intersectObject(edited, false)[0] : null;
				const tri = hit && hit.faceIndex != null ? hit.faceIndex : -1;
				// M4: the EDGE sub-mode picks the nearest edge of the hit triangle
				// instead of a face unit (every click picks one, so no threshold)
				if ($faceEditSubmode === 'edges') {
					if (tri < 0 || !hit || !edited) {
						if (!(event.ctrlKey || event.shiftKey || event.metaKey || $multiSelectMode)) faceEditNow()?.clearEdgeSelection();
						return;
					}
					const local = edited.worldToLocal(hit.point.clone());
					const fe = faceEditNow();
					const edgeKey = fe?.pickEdgeAt(tri, local) ?? '';
					// 99 K8: Ctrl alone (or the Path toggle) adds the shortest edge chain from the active edge
					if (pathGesture(event) && fe?.pathSelectEdges(edgeKey)) return;
					fe?.pickEdge(edgeKey, event.ctrlKey || event.shiftKey || event.metaKey || $multiSelectMode);
					return;
				}
				// E10: ctrl/shift-click ADDS to the selection (never auto-applies); a
				// plain click REPLACES it with the unit under the cursor. The heal
				// flag is off for additive clicks — the heal would wipe the very
				// selection they are adding to.
				const additive = event.ctrlKey || event.shiftKey || event.metaKey || $multiSelectMode || $faceEditMulti;
				// 99 K8: Ctrl alone (or the Path toggle) adds the shortest path of faces from the active one
				const fePath = faceEditNow();
				if (tri >= 0 && fePath && pathGesture(event) && fePath.pathSelectFaces(tri)) {
					fePath.highlightFaceByTriangle(tri, false);
					if ($faceEditOp === 'move') fePath.attachFaceGizmo();
					else fePath.detachFaceGizmo();
					return;
				}
				faceEditNow()?.highlightFaceByTriangle(tri, !additive);
				if (tri >= 0) {
					if (additive) {
						faceEditNow()?.toggleFaceSelection(tri);
						// B1: only the armed Move op keeps a gizmo on a non-commit click
						if ($faceEditOp === 'move') faceEditNow()?.attachFaceGizmo();
						else faceEditNow()?.detachFaceGizmo();
					} else {
						faceEditNow()?.pickFaceUnit(tri);
						const committed = faceEditNow()?.autoApplyFaceOp();
						// E7: a commit re-seats the gizmo itself (on the new cap);
						// otherwise the B1 rule holds — a seated gizmo intercepts the
						// NEXT click, so only Move keeps one armed
						if (!committed) {
							if ($faceEditOp === 'move') faceEditNow()?.attachFaceGizmo();
							else faceEditNow()?.detachFaceGizmo();
						}
					}
				} else {
					faceEditNow()?.clearFaceSelection(); // D2: a miss drops the accumulated multi-pick
					faceEditNow()?.attachFaceGizmo(); // no target left -> detaches
				}
				return;
			}
			// 30 P1: INTERACT — the click plays with the scene and selects nothing (the
			// editor tools above — pings, spline/measure/path picks, mesh sessions — keep
			// their clicks in either mode; they were armed on purpose)
			if (interactPress()) {
				interactClick(selectionRaycaster);
				return;
			}
			// light pick-proxies select their light (lights have no raycastable geometry). Only a light
			// on its own takes the click here; one inside a group goes through the stack below, so the
			// first click takes the group like a click on any of its meshes
			let innerLights: any[] = [];
			if ($lightProxiesGroup && !onGizmo) {
				const handleHits = selectionRaycaster.intersectObject($lightProxiesGroup, true).filter((hit) => hit.object.visible);
				const picks = lightPicks(handleHits, (handle) => $objectsGroup?.getObjectByProperty('uuid', handle.userData.lightUuid), editorTargetOf, editorPass());
				if (picks.alone) {
					selectObject(picks.alone.uuid, true);
					return;
				}
				innerLights = picks.inner;
			}
			// note pins take priority over object selection (H3: skipped entirely
			// while pins are hidden — never rely on raycaster-vs-invisible semantics)
			if ($pinsGroup && $showNotePins && !onGizmo) {
				const pinHits = selectionRaycaster.intersectObject($pinsGroup, true);
				let pinNode = pinHits[0]?.object;
				while (pinNode && !pinNode.name?.startsWith('pin-')) pinNode = pinNode.parent;
				if (pinNode) {
					openAnnotation(pinNode.name.slice(4), 'view');
					return;
				}
			}
			// 85: a click on nothing is also the way out of an isolation — the same
			// "click the background to get back" instinct as deselecting.
			const additive = event.shiftKey || $multiSelectMode;
			hidePickPreview();
			if (!raycastSelect(additive, 'edit', { x: event.clientX, y: event.clientY, t: eventNow(event) }, event.altKey && !additive, { touch: touchTap, onGizmo: touchTap && onGizmo, innerLights }) && !additive) {
				if (isIsolated()) clearIsolation();
				deselectObject();
			}
		};

		// pointerdown on the canvas proves the gesture started in the viewport;
		// pointerup is captured on window because the canvas can lose hit-testing
		// mid-gesture (the Canvas wrapper div swallows the up event)
		element.addEventListener('pointerdown', onPointerDown);
		// window, not canvas: the Canvas wrapper swallows pointer events mid-gesture
		window.addEventListener('pointermove', onPointerMove);
		window.addEventListener('pointerup', onPointerUp);
		// 41 G4: a cancelled touch (the browser took the gesture, a call came in) lets the carry go
		// where it is — a cancel is never a throw
		const onPointerCancel = (event: PointerEvent) => {
			if (sculptActive || strokeActive) return onPointerUp(event); // the stroke ends where the touch was taken
			brush.lift(event);
			if (!interactCarrying || event.pointerId !== interactCarryPointer) return;
			interactCarrying = false;
			cursorGrabEnd(false);
			setOrbitEnabled(true);
			downPosition = null;
		};
		window.addEventListener('pointercancel', onPointerCancel);
		// right-click TAP opens the Add/object menu (77). Opening happens on the
		// contextmenu event (which trails pointerup) — opening on pointerup lets
		// that trailing event hit the fresh menu backdrop and close it instantly.
		// Shared opener for the viewport/object context menu — reused by right-click,
		// a touch long-press, and the mobile "+" HUD button (via viewportMenuOpener).
		// forceEmpty skips the object hit so "+" always opens the create menu.
		// menuX/menuY position the MENU (default to the ray coords); a HUD button
		// with no pointer location rays from screen-centre but anchors the menu to
		// itself by passing its own rect.
		const openViewportMenuAt = (clientX = 0, clientY = 0, forceEmpty = false, menuX = clientX, menuY = clientY) => {
			if ($isLocked || $isVRMode || $specatorMode || $drawMode || $editingObject || $faceEditObject || $measureMode) return;
			// 57.3: right-click deletes the control point under the cursor — and never
			// opens the object menu on top of an open session
			if ($splineEditObject) {
				setRayFromEvent({ clientX, clientY });
				splineEditRightClick(selectionRaycaster);
				return;
			}
			setRayFromEvent({ clientX, clientY });
			const hits = pickSceneObjects();
			const top = !forceEmpty && hits.length ? editorTargetOf(hits[0].object) : null;
			if (top) {
				// an object under the cursor gets its regular context menu; the
				// hit point rides along so Add note pins exactly there (87)
				$objectContextMenu = {
					x: menuX,
					y: menuY,
					uuid: top.uuid,
					point: hits[0].point.toArray(),
					// 102 M3: the surface direction + the mesh hit, for "Add decal here"
					normal: hitWorldNormal(hits[0])?.toArray() ?? null,
					hitUuid: hits[0].object.uuid,
					locked: !!$lockedObjects.find((lock) => lock[1] === top.uuid)
				};
				return;
			}
			const planePoint = new THREE.Vector3();
			const point =
				hits[0]?.point ??
				(selectionRaycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), planePoint)
					? planePoint
					: new THREE.Vector3());
			viewportMenu.set({ x: menuX, y: menuY, point: point.toArray() });
		};
		// HUD/touch entry point (mobile "+" button, no right-click available)
		viewportMenuOpener.set(openViewportMenuAt);

		// The world point under a screen position: an object hit, else the ground
		// plane, else the origin. Same resolution the right-click Add menu uses.
		const scenePointAt = (clientX: number, clientY: number) => {
			setRayFromEvent({ clientX, clientY });
			const hits = pickSceneObjects();
			if (hits[0]?.point) return hits[0].point.toArray();
			const planePoint = new THREE.Vector3();
			return selectionRaycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), planePoint)
				? planePoint.toArray()
				: [0, 0, 0];
		};

		// Shift+A entry point: anchor the Add-search popover to the cursor and spawn
		// what you pick right there. Returns false when the pointer has never moved
		// (fresh load / keyboard-only) so the caller can fall back to a centred box.
		addMenuOpener.set(() => {
			if ($isLocked || $isVRMode || $specatorMode || !lastPointerXY) return false;
			const [x, y] = lastPointerXY;
			addMenu.set({ x, y, point: scenePointAt(x, y) });
			return true;
		});

		const onContextMenu = (event) => {
			// test-health-1: heard on threlte's WRAPPER (`dom`), not the canvas. OrbitControls listens
			// there and captures the pointer on every press, right button included, so where
			// `contextmenu` fires on mousedown (Linux; Chromium headless) it is dispatched to the capture
			// element and a canvas listener never heard it — a real right-click on the viewport opened
			// nothing (fresh page: 0 menu rows; play-reentry). Canvas events still bubble here; anything
			// else inside the wrapper keeps its own menu.
			if (event.target !== element && event.target !== dom) return;
			event.preventDefault(); // the browser menu never belongs on the canvas
			const down = rightDown;
			rightDown = null;
			if (!down) return;
			// only a short stationary tap opens menus — right-DRAG keeps panning
			const moved = Math.hypot(event.clientX - down[0], event.clientY - down[1]);
			if (moved > 5 || Date.now() - down[2] > 400) return;
			// Where contextmenu fires on the PRESS (Linux, macOS) nothing is known yet: the press may
			// become a right-DRAG (orbit), or (103 H5, fly 'rmb') a hold that flies. Wait for the
			// release, which re-checks travel and time, and open nothing if a fly key moved the camera.
			// (It used to defer only in 'rmb' mode, so every right-drag opened the menu as it began.)
			if (event.buttons & 2) {
				pendingRightMenu = [event.clientX, event.clientY, down[2]];
				return;
			}
			if (flewThisHold()) return;
			openViewportMenuAt(event.clientX, event.clientY);
		};
		let pendingRightMenu: [number, number, number] | null = null;
		const onRightRelease = (event: PointerEvent) => {
			if (event.button !== 2 || !pendingRightMenu) return;
			const [x, y, at] = pendingRightMenu;
			pendingRightMenu = null;
			if (flewThisHold() || Math.hypot(event.clientX - x, event.clientY - y) > 5 || Date.now() - at > 400) return;
			openViewportMenuAt(x, y);
		};
		window.addEventListener('pointerup', onRightRelease);
		dom.addEventListener('contextmenu', onContextMenu);

		// touch long-press = right-click (touch has no contextmenu). A stationary
		// ~500ms hold opens the same menu at the touch point.
		let holdTimer = 0; // 0 = no pending long-press (setTimeout returns a number)
		let holdX = 0;
		let holdY = 0;
		const clearTouchHold = () => {
			if (holdTimer) clearTimeout(holdTimer);
			holdTimer = 0;
		};
		// inline handlers so `e` is contextually typed (TouchEvent) off element's
		// HTMLCanvasElement.addEventListener overload — a named const wouldn't be
		element.addEventListener(
			'touchstart',
			(e) => {
				if (e.touches.length !== 1) return clearTouchHold();
				holdX = e.touches[0].clientX;
				holdY = e.touches[0].clientY;
				holdTimer = setTimeout(() => {
					holdTimer = 0;
					// 64-vector-edit: a tool (or module) that owns the press keeps it — a slow pen handle
					// drag that starts with a still finger is not a long-press
					if (modulePressOwned) return;
					if (brushTouchHeld()) return; // one finger is the brush's, however long it rests
					// gizmo-handle-long-press (1.89.1 HONOR): a finger held still on a gizmo handle is the
					// HANDLE's press (the gizmo is already dragging, or names the handle under it) — a long
					// press there must not open the menu over it; empty viewport still does
					if ($TControls?.dragging || $TControls?.axis) return;
					// 1.92 C5: a hold on the gizmo's centre opens the gizmo menu instead
					if (performance.now() < gizmoHold.until) return;
					openViewportMenuAt(holdX, holdY);
				}, 500);
			},
			{ passive: true }
		);
		element.addEventListener(
			'touchmove',
			(e) => {
				if (!holdTimer) return;
				const t = e.touches[0];
				if (Math.hypot(t.clientX - holdX, t.clientY - holdY) > 10) clearTouchHold();
			},
			{ passive: true }
		);
		element.addEventListener('touchend', clearTouchHold);
		element.addEventListener('touchcancel', clearTouchHold);
		setDrawScene(scene);

		// VR: trigger press activates a quick-menu tile, otherwise selects
		// the object the controller points at
		initVRControls(renderer);
		const tempMatrix = new THREE.Matrix4();
		const xrControllers = [renderer.xr.getController(0), renderer.xr.getController(1)];
		// the join card in VR: a yes needs a fresh press (vr/cardArm.js knows which controller answers and when its press began)
		const onXRSelect = (event: any) => {
			const arm = $vrControlsModule; // vr/cardArm.js, through the VR controls (not loaded = no VR panel to answer)
			arm?.answeringPress(xrControllers.indexOf(event.target));
			try {
				onXRSelectOf(event);
			} finally {
				arm?.answeringPress(null);
			}
		};
		const onXRSelectOf = (event) => {
			// 50 R1: an AR table takes its taps from its overlay (arTable.js), never as a VR trigger
			if (arTableActive()) return;
			const vrm = $vrControlsModule; if (!vrm) return; // play-diet-195: not loaded = no VR session yet
			const controller = event.target;
			// B2.4: a pinch-HOLD that just toggled the radial also fires 'select' on
			// release — swallow that click so it doesn't immediately pick a sector
			if (Date.now() - vrm.pinchMenuToggledAt < 250) return;
			// K1: a sleeve ghost pick/place just handled this trigger — the release
			// must not fall through to raycastSelect
			if (vrModuleSelectSwallowed(xrControllers.indexOf(controller))) return; // 52-browser: per controller
			// the keyboard is modal on top of any panel (116)
			if ($vrKeyboardTarget) {
				const key = vrm.raycastKeyboard(xrControllers.indexOf(controller));
				if (key) vrm.executeVRMenuAction(key);
				return;
			}
			if ($vrApprovePanelOpen) {
				// a card that asks (join request, Approve / Deny) wins the press wherever a menu stands or whatever a
				// stick holds lit: the ray is tried on the card FIRST (its own wait and fresh-press rule: cardArm.js)
				const action = vrm.raycastApprove(xrControllers.indexOf(controller));
				if (action) {
					vrm.executeVRMenuAction(action);
					return;
				}
			}
			if ($vrMenuOpen) {
				// 31 R1: the ray's sector first, else the one a thumbstick holds highlighted
				const action = vrm.raycastMenu(xrControllers.indexOf(controller)) ?? vrm.radialStickSelection();
				if (action) {
					// a sector needs a fresh press: not one that was down while the ring changed under it
					if (vrm.ringPressFresh(xrControllers.indexOf(controller))) vrm.executeVRMenuAction(action);
					return;
				}
			}
			if ($vrObjectsPanelOpen) {
				// objects panel rows select on trigger (101)
				const action = vrm.raycastPanel(xrControllers.indexOf(controller));
				if (action) {
					vrm.executeVRMenuAction(action);
					return;
				}
			}
			// the palette paint loop owns triggers landing on it (110)
			if ($vrPaletteOpen && vrm.raycastPalette(xrControllers.indexOf(controller))) return;
			if ($vrPropsPanelOpen) {
				// properties panel controls act on trigger (112)
				const action = vrm.raycastProps(xrControllers.indexOf(controller));
				if (action) {
					vrm.executeVRMenuAction(action);
					return;
				}
			}
			if ($vrPrefabsPanelOpen) {
				// prefab cells arm the placement ghost (115)
				const action = vrm.raycastPrefabs(xrControllers.indexOf(controller));
				if (action) {
					vrm.executeVRMenuAction(action);
					return;
				}
			}
			if ($vrChatPanelOpen) {
				// chat panel controls (117): close, input row → keyboard
				const action = vrm.raycastChat(xrControllers.indexOf(controller));
				if (action) {
					vrm.executeVRMenuAction(action);
					return;
				}
			}
			if ($vrSettingsPanelOpen) {
				// VR Settings panel buttons (187)
				const action = vrm.raycastSettings(xrControllers.indexOf(controller));
				if (action) {
					vrm.executeVRMenuAction(action);
					return;
				}
			}
			if ($vrEditMenuOpen) {
				// Edit Mesh side-menu buttons win over a face-pick (137)
				const action = vrm.raycastEdit(xrControllers.indexOf(controller));
				if (action) {
					vrm.executeVRMenuAction(action);
					return;
				}
			}
			if ($vrSnapMenuOpen) {
				// Snap side-menu buttons (156)
				const action = vrm.raycastSnap(xrControllers.indexOf(controller));
				if (action) {
					vrm.executeVRMenuAction(action);
					return;
				}
			}
			// D6: an armed radial ping consumes the trigger and pings the exact
			// pointed spot (one-shot, from the FIRING controller)
			if (vrm.firePingIfArmed(xrControllers.indexOf(controller))) return;
			// an armed ghost places on trigger and stays armed (115)
			if (vrm.placePrefabGhost()) return;
			// face edit mode (122): a pending extrude/inset adjust commits on the
			// next trigger; otherwise extrude/inset START a live adjust, move/delete
			// commit immediately
			if ($faceEditObject) {
				vrm.vrFaceTrigger();
				return;
			}
			// 159: in vertex edit mode a trigger no longer EXITS the session (a
			// stray click off the object used to cancel it); exit is explicit
			// (Edit ▸ Done / ring). 160 makes the trigger drag a vertex.
			if ($editingObject) {
				vrm.vrVertexTrigger(xrControllers.indexOf(controller));
				return;
			}
			// 57.2: the spline tool places a control point per trigger; freehand
			// keeps feeding the stroke poll instead
			if (splineToolActive()) {
				tempMatrix.identity().extractRotation(controller.matrixWorld);
				selectionRaycaster.ray.origin.setFromMatrixPosition(controller.matrixWorld);
				selectionRaycaster.ray.direction.set(0, 0, -1).applyMatrix4(tempMatrix);
				splinePlaceFromRay(selectionRaycaster);
				return;
			}
			if ($drawMode) return; // VR trigger feeds the stroke poll instead
			// 214: in Box Select mode the marquee (selectstart/selectend) owns the
			// trigger — the click never falls through to a single ray pick
			if ($vrToolMode === 'box' || vrm.boxSelectActive()) return;
			if (!$objectsGroup) return;
			tempMatrix.identity().extractRotation(controller.matrixWorld);
			selectionRaycaster.ray.origin.setFromMatrixPosition(controller.matrixWorld);
			selectionRaycaster.ray.direction.set(0, 0, -1).applyMatrix4(tempMatrix);
			// 30b (C3): in Interact/Play a VR press is a CLICK — module handlers, On Click,
			// the miss — and selects nothing, ever (the desktop Interact rule); the sweep
			// already fired anything it knew was clickable and swallowed this release
			if (gameFeelActive()) {
				interactClick(selectionRaycaster);
				return;
			}
			raycastSelect();
		};
		// 182: hold-to-move a vertex — grab on trigger press, drop on release
		// (the functions no-op unless in vertex mode with the hold setting on)
		const onXRSelectStart = (event: any) => {
			$vrControlsModule?.notePressStart(xrControllers.indexOf(event.target));
			if (arTableActive()) return; // 50 R1
			const vrm = $vrControlsModule; if (!vrm) return; // play-diet-195: not loaded = no VR session yet
			const idx = xrControllers.indexOf(event.target);
			vrm.noteRingPress(idx, true);
			// K1: a module hook (sleeve ghost pick) may consume the press
			if (vrModuleTriggerStart(idx)) return;
			vrm.vrVertexGrabStart(idx); // 182: hold to move a vertex (no-op unless vertex mode)
			vrm.beginStretchSliderDrag(idx); // 193: grab a stretch slider (no-op unless stretch mode)
			vrm.boxSelectStart(idx); // 214: start a box-select marquee (no-op unless tool = box)
		};
		const onXRSelectEnd = (event: any) => {
			$vrControlsModule?.notePressEnd(xrControllers.indexOf(event?.target));
			if (arTableActive()) return; // 50 R1
			const vrm = $vrControlsModule; if (!vrm) return; // play-diet-195: not loaded = no VR session yet
			vrm.noteRingPress(xrControllers.indexOf(event?.target), false);
			// K1: a held sleeve preview places on release
			if (vrModuleTriggerEnd(xrControllers.indexOf(event?.target))) return;
			vrm.vrVertexGrabEnd();
			vrm.endStretchSliderDrag();
			vrm.boxSelectEnd(); // 214: finalize a box-select marquee (no-op unless active)
		};
		// 194: stamp handedness onto the persistent controller objects so anything
		// resolving a controller by hand (radial, menus) survives a reorder
		// the slot keeps its OWN input source: a headset can list two sources for one hand (a bare hand and a controller lying beside it)
		const onConn = (e: any) => { e.target.userData.handedness = e.data?.handedness ?? null; e.target.userData.source = e.data ?? null; };
		const onDisc = (e: any) => { e.target.userData.handedness = null; e.target.userData.source = null; };
		// 21-B B3: play mode's own input path. Registered HERE, below every `let`
		// its closure reads (runModuleClickHandlers among them) — the TDZ rule.
		startPlayInteract({ moduleHitTest: (object: any) => runModuleClickHandlers(object, 'play') });
		// 30 P1: the sessions that own the letter keys, so the I (Edit/Interact) key stands
		// down while one is open — shortcuts cannot import them (history's cycle family)
		const offKeyProbe = registerKeySessionProbe(() => !!get(sculptObject) || !!get(splineEditObject) || !!get(drawMode) || splineToolActive());
		// 24-A A1: the knock's feeds. The VR hand poses come from vrControls through
		// this seam rather than an import (knock.js stays off vrControls' 3500 lines),
		// and the two "what am I holding" reads keep a probe off its own carried object.
		// A2: the hand that hit gets a buzz — LOCAL, the same seam shape as the hand poses
		// play-diet-195: the hand poses come from the VR controls once loaded (no session = no hands)
		const vrHandSnapshot = (h: string) => $vrControlsModule?.handSnapshot(h) ?? null;
		startKnock({ hands: vrHandSnapshot, heldUuids: () => [carriedUuid(), ...($vrControlsModule?.vrGrabbedUuids() ?? [])], haptic: hapticKnock });
		startClap({ hands: vrHandSnapshot }); // 31: the same hand seam
		startPackBehaviors({ hands: vrHandSnapshot }); // 33 P2: functional pack items (the knock reads hands)
		startArchParts(); // 37 R3: parametric door leaves / window sashes on that same runtime
		// 30b: game feel in VR (a frame hook + a trigger hook through vrControls' registries).
		// play-boot-room: started when the VR controls load (they run those registries, and vrControls.js imports
		// vrGameInput, so both arrive in one fetch): a page with no headset never boots it
		let vrGameInputOff = false;
		let vrGameInput: typeof import('$lib/vr/vrGameInput') | null = null;
		whenVRControls(() =>
			import('$lib/vr/vrGameInput').then((m) => {
				if (vrGameInputOff) return;
				vrGameInput = m;
				m.startVrGameInput();
			})
		);

		xrControllers.forEach((controller) => {
			controller.addEventListener('select', onXRSelect);
			controller.addEventListener('selectstart', onXRSelectStart);
			controller.addEventListener('selectend', onXRSelectEnd);
			controller.addEventListener('connected', onConn);
			controller.addEventListener('disconnected', onDisc);
		});

		return () => {
			offEditResume(); // #20 P5
			offKeyProbe(); // 30 P1
			stopPlayInteract(); // 21-B B3 (releases any carried body with zero velocity)
			stopKnock(); // 24-A A1
			stopClap(); // 31
			vrGameInputOff = true;
			vrGameInput?.stopVrGameInput(); // 30b
			element.removeEventListener('pointerdown', onPointerDown);
			dom.removeEventListener('contextmenu', onContextMenu);
			window.removeEventListener('pointerup', onRightRelease);
			offContextLoss();
			window.removeEventListener('pointerup', onPointerUp);
			window.removeEventListener('pointercancel', onPointerCancel);
			window.removeEventListener('keydown', onAltKey);
			window.removeEventListener('keyup', onAltKey);
			window.removeEventListener('blur', onAltBlur);
			setAltHeld(false);
			hidePickPreview();
			xrControllers.forEach((controller) => {
				controller.removeEventListener('select', onXRSelect);
				controller.removeEventListener('selectstart', onXRSelectStart);
				controller.removeEventListener('selectend', onXRSelectEnd);
				controller.removeEventListener('connected', onConn);
				controller.removeEventListener('disconnected', onDisc);
			});
			renderer.xr.removeEventListener('sessionend', onSessionEnd);
			renderer.xr.removeEventListener('sessionstart', onSessionStart);
			renderer.xr.getSession()?.removeEventListener('inputsourceschange', onSourcesChange);
		};
	});

	function oncreate() { $TControls.visible = false; }
	// 1.89.1 (owner, 1 Dec): the gizmo is unmounted for Play / VR and MADE AGAIN afterwards; a new one sits on its
	// own empty group at the origin. Each new one takes the selection that still stands, or shows none.
	let seatedGizmo: any = null;
	$: if ($TControls && $TControls !== seatedGizmo) {
		seatedGizmo = $TControls;
		reseatGizmo();
	}
	// 80a K15: only a pose a DRAG moved is an edit (lib/gizmo/poseGate.js)
	let gizmoPose = noGizmoPose();
	/** true = send the pose */
	function gizmoPoseMoved(o: any): boolean {
		const step = gizmoPoseStep(gizmoPose, o, !!$TControls.dragging);
		gizmoPose = step.pose;
		return step.moved;
	}
	function onchange() {
		// vertex-edit proxy: write through to the geometry, never broadcast a move
		if ($TControls.object?.userData?.isVertexProxy) {
			$TControls.visible = true;
			onProxyMoved();
			return;
		}
		// face gizmo proxy (163): apply the rigid face transform live
		if ($TControls.object?.userData?.isFaceProxy) {
			$TControls.visible = true;
			faceEditNow()?.onFaceGizmoMoved();
			return;
		}
		// 99 K8: the bisect plane follows the gizmo; nothing is cut until Apply
		if ($TControls.object?.userData?.isBisectProxy) {
			$TControls.visible = true;
			faceEditNow()?.onBisectPlaneMoved();
			return;
		}
		// 57.3: spline control-point proxy — the move rebuilds the tube from the
		// record; the spline OBJECT itself never moves
		if ($TControls.object?.userData?.isSplineProxy) {
			$TControls.visible = true;
			onSplineProxyMoved();
			return;
		}
		// 51 E4: the selected scatter instances follow the proxy (preview; release commits)
		if ($TControls.object?.userData?.isScatterProxy) {
			$TControls.visible = true;
			onScatterProxyMoved();
			return;
		}
		// 81 X4: a reference image's proxy — the row follows (a shared row reaches the room as itself)
		if ($TControls.object?.userData?.isUnderlayProxy) {
			$TControls.visible = true;
			underlayGizmoNow()?.onUnderlayProxyMoved();
			return;
		}
		// 33: a LOD level's proxy — the level follows locally; the release commits
		if ($TControls.object?.userData?.isLodLevelProxy) {
			$TControls.visible = true;
			onLodProxyMoved();
			return;
		}
		// 111 deform: a control point's proxy: the pose follows locally; the release commits
		if ($TControls.object?.userData?.isLatticeProxy) {
			$TControls.visible = true;
			onLatticeProxyMoved();
			return;
		}
		// multi-select pivot: multiTransform drives + broadcasts the members,
		// the pivot itself is local-only (its uuid means nothing to peers)
		if ($TControls.object?.userData?.isMultiPivot) {
			$TControls.visible = true;
			$selectedObject = $selectedObject; // keep the inspector rows fresh
			return;
		}
		//This would update reactively the object properties UI
		$selectedObject = $selectedObject // Trigger reactivity
		if (typeof $TControls.object !== 'undefined')
			if (typeof $TControls.object.parent !== 'undefined')
				if (typeof $TControls.object.uuid !== 'undefined') {
					// 19-B: element snap — while a candidate is live it OVERRIDES the grid
					// steps (the gizmo quantizes first, we reposition after) and it owns Y,
					// so surface snap is skipped for that frame (they'd fight over height)
					const elementSnapped = maybeSnapGizmo($TControls.object);
					// surface snap: keep the dragged object resting on whatever is below
					// (skipped when dragging the Y axis on purpose — that's a lift)
					if (
						!elementSnapped &&
						$surfaceSnap &&
						$TControls.dragging &&
						$TControls.mode === 'translate' &&
						['X', 'Z', 'XZ', 'XYZ'].includes($TControls.axis) &&
						$objectsGroup
					) {
						dropToSurface($TControls.object, $objectsGroup);
					}
					$TControls.visible = true;
					if (!gizmoPoseMoved($TControls.object)) return;
					// 60 Q2: the gizmo drag is a stream (fast); its keyframe lands the last pose
					$peers.send({
						type: 'move',
						uuid: $TControls.object.uuid,
						pos: $TControls.object.position.toArray(),
						rot: $TControls.object.rotation.toArray(),
						scale: $TControls.object.scale.toArray()
					}, { fast: true });
				}
	}

	let playerMesh: Mesh
	let positionHasBeenSet = false
	const smoothPlayerPosX = spring(0)
	const smoothPlayerPosZ = spring(0)
	const t3 = new Vector3()
	useTask(() => {
		if (!playerMesh) return
		// console.log('test')
		playerMesh.getWorldPosition(t3)
		smoothPlayerPosX.set(t3.x, {
		hard: !positionHasBeenSet
		})
		smoothPlayerPosZ.set(t3.z, {
		hard: !positionHasBeenSet
		})
		if (!positionHasBeenSet) positionHasBeenSet = true
	})
</script>

<T.PerspectiveCamera makeDefault position={[-10, 10, 10]} fov={40} far={5000} bind:ref={$editorCam}>
	<!-- 16-P5: while previewing a camera OBJECT, that camera owns the controls — these
	     unmount so its own `makeDefault` camera really becomes the render camera.
	     16-Q5: the instance being replaced is DISPOSED on the way out
	     (startCameraPreview / releasePreviewOrbit), because an OrbitControls that is
	     merely dropped keeps its DOM listeners and goes on orbiting whatever camera
	     threlte points it at — the zombie behind "the gizmo drags rotate my view". -->
	<!-- ...and the WHEEL goes back to play mode while playing. Mounted, these keep their
	     wheel listener, and three's onMouseWheel calls preventDefault() the moment it is
	     past its guards — so the editor camera silently ATE the scroll and
	     PointerLockControls' onScroll, which stands down on `defaultPrevented` by the
	     twin-claimant convention, could never change the fly speed. Measured: 20 notches
	     up then 40 down moved a held-W travel not at all.
	     THE GUARD IS `enableZoom`, NOT `enabled`, and that is not a style choice.
	     onMouseWheel reads `enabled === false || enableZoom === false` and returns AHEAD
	     of the preventDefault, so either would hand the wheel back — but `enabled` is a
	     flag <TransformControls> owns: its auto-pause observer's CLEANUP does an
	     unconditional `orbitControls.enabled = true`, and it re-runs on selection
	     changes, so a `false` from here is stomped within the tick (traced: our write,
	     then a `true` from execute_effect_teardown). It never touches `enableZoom`.
	     isLocked is three-state: null editor / true playing / false just exited.
	     DAMPING IS OFF IN A HEADSET: with it on, threlte updates these every frame, and each
	     update turns the shared camera to the page's orbit point until three sets the head pose
	     again as it draws. A panel that read the camera in between (the talk) opened 90 degrees
	     to the side. -->
	{#if !$specatorMode && !$cameraPreview && !($view2d.on && $isLocked !== true)}
		<OrbitControls bind:ref={$orbitControls} enableZoom={$isLocked !== true && !$flyModeOn} enableDamping={!$isVRMode} autoRotateSpeed={0.5} target.y={1.5} />
	{/if}
</T.PerspectiveCamera>

<!-- <T.DirectionalLight position={[0, 10, 10]} castShadow />

<T.Mesh
	rotation.y={rotation}
	position.y={1}
	scale={$scale}
	on:pointerenter={() => scale.set(1.5)}
	on:pointerleave={() => scale.set(1)}
	castShadow
>
	<T.BoxGeometry args={[1, 2, 1]} />
	<T.MeshStandardMaterial color="lightblue" />
</T.Mesh> -->

<!-- <T.Mesh rotation.x={-Math.PI / 2} receiveShadow>
	<T.CircleGeometry args={[4, 40]} />
	<T.MeshStandardMaterial color="white" />
</T.Mesh> -->

<!-- world rig (71): everything a VR world-grab should move/scale lives here;
     its transform is LOCAL-only (identity on desktop, reset on VR exit) -->
<T.Group bind:ref={$worldRig} name="world-grab-rig">
	<T.Group bind:ref={$objectsGroup} name="sceneObjects" />

	<!-- 60 Q5: reference images — under the world rig (a VR world grab carries them), never in
	     sceneObjects (never picked, synced, saved or exported) -->
	<UnderlayLayer />

	<CameraPreview />
	{#if $view2d.on}<Lazy load={() => import('./sprite2d/Editor2dView.svelte')} />{/if}<!-- 64-2d: the local flat 2D view (lazy) -->

	<!-- CO4: no virtual ground in AR — the grid stands down over passthrough
	     (LOCAL: showGrid itself is untouched, so it returns on session end) -->
	<Grid showGrid={$showGrid && $viewMode !== 'wireframe' && !$passthroughActive} />

	<MeasureOverlay />

	<AnnotationPins />
	<NoteMarks />

	<PingMarkers />
	<PingHighlights />
	<PathWaypoints />
	<LockHighlights />
	<GrabIndicators />

	<!-- PFX-A: particle Points live here at the scene root (never inside
	     sceneObjects — they'd leak into GLTF sync). oncreate passes the ref
	     DIRECTLY (the { ref } destructure trap, N1). -->
	<T.Group name="particle-root" oncreate={(ref: any) => setParticleRoot(ref)} />
	<!-- 36-water: water surfaces/bodies/bubbles (scene root, local) + the render hooks -->
	<WaterLayer />

	<!-- 30b P5: module viewport content (registered scene-root groups) is re-homed here so
	     the VR world gestures carry it too — Untangle's dots spin with the world. Not in
	     sceneObjects: nothing under it is serialised or sent (golden rule 5). -->
	<T.Group name="module-world-root" oncreate={(ref: any) => setModuleWorldRoot(ref)} />
</T.Group>

{#if !$isLocked && !$isVRMode}
{#if $gizmoComponent}
{@const GizmoControls = $gizmoComponent}
<GizmoControls bind:controls={$TControls} {onchange} {oncreate} />
{/if}
{/if}

<!-- 21-A A8: the composer renders in PLAY mode too. A game's authored look is
     scene data, and until now entering play mode threw it away along with the
     outlines — the component was inside the editor-only block above. It keeps
     its own VR branch (direct render), and stands the selection/lock outlines
     down while playing. -->
{#if !$isVRMode || $vrPostEnabled}
<Outline />
{/if}
<!-- 36-share: the turntable/flythrough recorder's pose + capture stages -->
<RecordingDriver />

<Player
bind:playerMesh
position={[0, 2, 3]}
/>

<!-- fix-film: every in-headset UI stands down while Film is open (any session — the gyro view, a
     headset, the phone's AR walk): Film's own DOM controls are the whole UI, and a head-locked panel
     would be filmed (on a phone's AR framebuffer it smeared across every frame) -->
{#if !$vrUiHidden}
{#if $vrControlsModule}<Lazy load={() => import('./play/VRPanels.svelte')} part="menu" />{/if}
<!-- 94 SP1: the editor's VR panels load when they open, never with a play link's boot. Each one's
     markup sat entirely inside its own open store already, and none has script side effects, so
     mounting it on open is the same panel. -->
{#if $vrObjectsPanelOpen}<Lazy load={() => import('./play/VRObjectsPanel.svelte')} />{/if}
{#if $vrPaletteOpen}<Lazy load={() => import('./play/VRColorPalette.svelte')} />{/if}
{#if $vrPropsPanelOpen}<Lazy load={() => import('./play/VRPropertiesPanel.svelte')} />{/if}
{#if $vrPrefabsPanelOpen}<Lazy load={() => import('./play/VRPrefabsPanel.svelte')} />{/if}
{#if $vrControlsModule}<Lazy load={() => import('./play/VRPanels.svelte')} part="panels" />{/if}
<!-- 94 SP1 (94-routes Q2 F2): the VR AI panel is an editing tool — a lazy chunk in the editor (it still
     mounts at boot: it registers the VR menu's AI entry) and absent from the play entry, whose boot it
     filled with the whole AI stack (providers, speech-to-text) -->
{#if !playEntry && $vrControlsModule}<Lazy load={() => import('./play/VRAiPanel.svelte')} />{/if}
{#if $vrEditMenuOpen}<Lazy load={() => import('./play/VREditMenu.svelte')} />{/if}
{#if $vrSnapMenuOpen}<Lazy load={() => import('./play/VRSnapMenu.svelte')} />{/if}
<!-- 92-dialogue (GC6): an open talk in a headset is a world-locked panel (lazy) -->
{#if $isVRMode && $dialogueView}<Lazy load={() => import('./play/VRDialoguePanel.svelte')} />{/if}
{#if $vrControlsModule}<Lazy load={() => import('./play/VRPanels.svelte')} part="keyboard" />{/if}
<VRSelectionShell />
<!-- the wrist Asset Browser (52) and the logic panel (74 VH1) only add radial entries + their
     planes inside an XR session, so they mount with the session -->
{#if $isVRMode}
	<Lazy load={() => import('./play/VRAssetBrowser.svelte')} />
	<Lazy load={() => import('./play/VRLogicPanel.svelte')} />
	<Lazy load={() => import('./play/VRCurvesPanel.svelte')} />
{/if}
{/if}

<XR
	offerSession={$xrOfferMode}
	enterGrantedSession={false}
	onsessionstart={() => {
		// play-diet-195: a session the Enter button did not start (a browser-offered one, a test emulator) may
		// begin before the VR controls are loaded: the session-start half below then runs when they arrive
		const vrNow = $vrControlsModule;
		if (!vrNow) {
			loadVRControls().then(
				(vrm) => {
					if (!renderer.xr.isPresenting) return;
					vrm.applyVRFrameRate();
					if (!arTableActive()) vrm.onVRSessionStart();
				},
				() => {
					// fable-read-958: the chunk would not load (offline, or a deploy replaced it; chunkReload has put its
					// sticky Reload card on the page). A headset session without the controls has no rays, no menu and
					// no in-app way out, so leave it: the person is back on the page, where the card is. A phone AR
					// session keeps its own on-screen Exit.
					if (renderer.xr.isPresenting && !arTableActive()) renderer.xr.getSession()?.end().catch(() => {});
				}
			);
		}
		// passthrough (90): AR sessions blend with the room — drop the local sky
		const session = renderer.xr.getSession();
		// (fix-film: through roomLook — Film's walk may keep the scene's own sky over the room)
		setSessionComposites(sessionCompositesOverRoom(session));
		// B2.1: request the preferred refresh rate (auto = highest supported) —
		// without this the Quest stays at its 90Hz default
		vrNow?.applyVRFrameRate();
		// 30b P4: remember the untouched reference space (the walker's floor), and a
		// GAME lands in Interact on its spawn — not an AR table, which is placed first (50 R1)
		if (vrNow && !arTableActive()) vrNow.onVRSessionStart();
	}}
	onsessionend={() => setSessionComposites(false)}
>
	<Controller left />
	<Controller right />
	<!-- B2.4: pinch-HOLD on the menu hand toggles the radial (hands have no B/Y) -->
	<Hand left onpinchstart={() => $vrControlsModule?.onHandPinchStart('left')} onpinchend={() => $vrControlsModule?.onHandPinchEnd('left')} />
	<Hand right onpinchstart={() => $vrControlsModule?.onHandPinchStart('right')} onpinchend={() => $vrControlsModule?.onHandPinchEnd('right')} />
</XR>