// VR controls — the public face (34 R4 A5). The implementation is src/lib/vr/, one file per concern
// (core, pointer, panels, hooks, locomotion, haptics, input, grip, tools, radial, frame, modes, + the
// cross-concern state in state.js). This file re-exports EXACTLY the names it exported before the split,
// so every importer of ./vrControls is unchanged; a new VR feature goes in the concern file it belongs to
// (or a new one) and is listed here only if code outside src/lib/vr/ needs it.

// The ORIGINAL dependency order of vrControls.js, as side-effect imports: an ES module evaluates its
// imports in order, so these keep every dependency first-evaluated exactly when it was before the split
// (the concern files below import them again; a module is evaluated once).
import 'three';
import 'svelte/store';
import '../../stores/sceneStore';
import './vrGrip';
import '../pointGrab';
import '../moduleContent';
import './vrPanelOverlay';
import '../moduleWorld';
import '../teleportRules';
import '../dungeonPlay';
import '../playSettings';
import '../hudDocs';
import '../locomotionPolicy';
import '../charController';
import '../playReach';
import './vrRadialMenu';
import './vrPalette';
import '../gameFeel';
import '../fpsMeter';
import '../gameSettings';
import '../gameShell';
import '../comfortVignette';
import '../hapticPatterns';
import '../materialsHandler';
import '../prefabs';
import '../meshEdit';
import '../editSession';
// 102-boot-diet-2: faceEdit is a lazy chunk now; ITS dependencies keep their place in this order (34 A5:
// the late joiner's boot is sensitive to it), followed by the boot half that replaced it
import '../lockHeld';
import '../../stores/sceneStore';
import '../editSession';
import '../editSessionState';
import '../triFrame';
import '../../stores/appStore';
import '../history';
import '../meshTopology';
import '../viewPrefs';
import '../canvasRect';
import '../meshBudget';
import '../meshCommit';
import './vrGameInput'; // play-boot-room: Scene starts it when this module loads; one fetch, not two
import '../editOverlays';
import '../meshToolParams';
import '../proportional';
import '../proportionalRing';
import '../safeStorage';
import '../meshPivot';
import '../keyScope';
import '../faceEditState';
import '../meshGeoApply';
import '../meshSoup';
import '../faceEditLazy';
import '../../stores/appStore';
import '../peerApproval';
import '../history';
import '../snapping';
import '../objectActions';
import './vrKeyboard';
import '../commandsHandler.svelte';
import '../ping';
import '../lockControl';
import '../inputRuntime';
import '../flowRuntime';
import '../drawMode';
import '../voiceChat';
import '../safeStorage';
import '../helperLayer';
import './vrWindowPoses';

export {
	initVRControls
} from './core.js';
export {
	updateHoverBox,
	registerOverlayPanel,
	panelOverlayDebug,
	beamTarget,
	reticlePose,
	withRayCamera,
	pointerHandRay
} from './pointer.js';
export {
	vrHovered,
	vrFaceCreateMode,
	vrMenuGroup,
	vrPanelGroup,
	vrPanelCursor,
	vrPanelExpanded,
	flattenPanelRows,
	vrFocusObject,
	vrPanelCursorAction,
	vrStatsGroup,
	vrChatUnread,
	raycastPanel,
	vrPaletteGroup,
	raycastPalette,
	vrPaletteLightness,
	vrPropsGroup,
	vrPropsCursor,
	PROPS_ROWS,
	cycleForceLod,
	lodReadout,
	raycastProps,
	vrEditGroup,
	raycastEdit,
	vrSnapGroup,
	raycastSnap,
	vrSettingsGroup,
	raycastSettings,
	applySnapMode,
	nudgeStep,
	propsRowAction,
	vrPrefabsGroup,
	vrPrefabsCursor,
	vrPrefabGhost,
	vrChatGroup,
	raycastChat,
	vrApproveGroup,
	raycastApprove,
	vrKeyboardGroup,
	raycastKeyboard,
	raycastPrefabs,
	cancelPrefabGhost,
	placePrefabGhost,
	registerVRWindow,
	vrWindowIds,
	windowGroupFor
} from './panels.js';
export {
	registerNavSuppressor,
	registerPanelGroupProvider,
	registerVRTriggerHooks,
	triggerClaimed,
	vrModuleTriggerStart,
	vrModuleTriggerEnd,
	vrModuleSelectSwallowed,
	registerGripDropHook,
	registerVRFrameHook,
	registerWorldGrabDivert,
	registerStickOwner,
	stickOwned,
	registerGripHooks
} from './hooks.js';
// 52 (H): light hand tracking — the precise-tool gate siblings call ("Pick up a controller")
export { controllerRequired, isTrackedHand, showHandNote } from './handInput.js';
export {
	computeMoveOffset,
	computeTeleportArc,
	teleportVerdict,
	teleportPreview,
	teleportArms,
	teleportState,
	updateTeleport,
	teleportArcPose,
	snapTurnRadians,
	turningInForce,
	SMOOTH_TURN_DPS,
	lastSmoothTurn,
	VR_WALK_SPEED,
	noteXRBaseSpace,
	vrLocomotionNow,
	vrWalkStep,
	tickVRInteractLocomotion,
	recenterView,
	vrJumpHeight,
	spawnPlayer
} from './locomotion.js';
export { seatViewer, unseatViewer, seatedOn, seatDebug } from './seat.js';
export {
	hapticPulse,
	hapticPattern,
	hapticKnock,
	hapticDebug
} from './haptics.js';
export {
	controllerIndexFor,
	handSnapshot,
	worldToContentPose,
	applyVRFrameRate,
	shouldSendHands,
	handBoneSegments,
	handModelSegments,
	PINCH_HOLD_MS,
	pinchMenuToggledAt,
	onHandPinchStart,
	onHandPinchEnd,
	onInputSourcesChange
} from './input.js';
export {
	vrGrabbedUuid,
	vrGrabbedUuids,
	worldReelStep,
	vrGripDebug,
	stretchDivergence,
	twoGripStretchActive,
	worldScale,
	resetWorldRig,
	computeWorldGrabTransform,
	containedTopLevel,
	vrFaceTrigger,
	vrVertexTrigger,
	vrVertexGrabStart,
	vrVertexGrabEnd,
	vertexTriggerActive,
	gripTargetOf,
	lastGripRefusalDebug,
	rigidGrabPose,
	grabStickAdjust
} from './grip.js';
export {
	boxSelectStart,
	selectObjectsInBox,
	boxSelectEnd,
	boxSelectActive,
	beginStretch,
	setStretch,
	nudgeStretch,
	commitStretch,
	cancelStretch,
	stretchState,
	stretchFactors,
	raycastStretchSlider,
	beginStretchSliderDrag,
	updateStretchSliderDrag,
	endStretchSliderDrag,
	stretchSliderAxis
} from './tools.js';
export {
	raycastMenu,
	noteRingPress,
	ringPressFresh,
	radialStickSelection,
	executeVRMenuAction,
	vrPingArmed,
	firePingIfArmed,
	pointerHandIndex,
	pingPointFromRay
} from './radial.js';
export {
	vrNavigationSuppressed,
	updateVRControls
} from './frame.js';
export {
	sceneIsGame,
	modeHand,
	onVRSessionStart,
	toggleVRMode,
	vrModeLabelDebug,
	requestVRPlayHere,
	vrPlayHereDebug,
	editStartDebug
} from './modes.js';
// play-diet-195: the phone AR table's per-frame placement (Scene reads it through the loaded namespace)
export { tickArTable } from '../arTable';

// play-diet-195: this module is the VR chunk; it publishes itself on load so Scene's XR handlers arm whichever
// path loaded it (vrControlsLazy.loadVRControls, the AR table entry, a lazy VR panel)
import * as vrControlsSelf from './vrControls.js';
import { vrControlsModule } from './vrControlsLazy.js';
vrControlsModule.set(vrControlsSelf);
// the VR card's wait: the scene's select handlers tell it which controller answers and when its press began
export { notePressStart, notePressEnd, answeringPress, clearPresses } from './cardArm.js';
