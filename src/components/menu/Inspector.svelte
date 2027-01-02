<script module>
	import { TEXTURE_CAP_HINT } from '$lib/textureCap.js';
	import Lazy from '../shared/Lazy.svelte';
	import { notOnServer } from '$lib/lazyParts'; // 2.0 EDIT-09: first-open panels load on first open
	import { keyText } from '$lib/keyLabel.js'; // mac-shortcut-labels: Cmd / Option on a Mac
	// 105-slots: the slot list (SlotList.svelte, shared with the UV editor) is lazy — not in the boot's static closure,
	// no modulepreload — and WARMED right after this module loads, so the Materials pane has it the moment it opens
	// (measured: an idle-time warm still lost the race on a loaded box, and the UV suites read the rows at once).
	// 102-boot-diet-3: moved here from UvEditor.svelte, which is lazy now (this module is still in the boot).
	if (typeof window !== 'undefined') setTimeout(() => import('./SlotList.svelte').catch(() => {}), 0);
</script>

<script>
	import { mapPreviewUrl } from '$lib/loadGuard.js';
	import Icon from '../ui/Icon.svelte';
	import { showConfirm } from '$lib/confirmDialog.js';
	import { roving, escapeReverts } from '$lib/keyboardNav'; // mac-keyboard-path (G5): pill rows, Escape in a field
	// Unified inspector (phase 64): one drawer serves every target — mesh, group,
	// light (from the selection) and the scene itself ($inspectorKind = 'scene').
	// Replication messages are byte-identical to the old three panels.
	import * as THREE from 'three';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import { fly } from 'svelte/transition';
	import { reducedMotion } from '$lib/motion';
	import ThemedSelect from '../ui/ThemedSelect.svelte';
	import { normalizeStarts, startsValue, MAX_TEAMS, FALL_DEPTH } from '$lib/startSettings'; // roadmap 112 (a leaf)
	import InspectorHead from './inspector/InspectorHead.svelte';
	import Section from '../ui/Section.svelte';
	import CameraHoldSetting from './scene/CameraHoldSetting.svelte';
	import SelectionPassSetting from './scene/SelectionPassSetting.svelte'; // 36 F22 / S8
	import SimOnLoadSetting from './scene/SimOnLoadSetting.svelte';
	import LevelsSection from './scene/LevelsSection.svelte'; // 93 LP0
	import FluidBudgetSetting from './scene/FluidBudgetSetting.svelte'; // 36-fb S3
	import LoadStatePanel from './LoadStatePanel.svelte';
	import SliderRow from '../ui/SliderRow.svelte';
	import { fogKindOf } from '$lib/fogModes.js';
	import SceneLodSection from './inspector/SceneLodSection.svelte'; // 46 P2
	import SceneWindSection from './inspector/SceneWindSection.svelte';
	import PropRow from '../ui/PropRow.svelte';
	import Badge from '../ui/Badge.svelte';
	import PlayStartFrom from '../play/PlayStartFrom.svelte';
	import Chips from '../ui/Chips.svelte';
	import UiButton from '../ui/Button.svelte';
	import MenuButton from './inspector/MenuButton.svelte';
	import InsToggle from './inspector/InsToggle.svelte';
	import SceneQualitySection from './inspector/SceneQualitySection.svelte'; // 42 I12
	import ArrangeSection from './inspector/ArrangeSection.svelte'; // 47 M2
	import TerrainPaintSection from './inspector/TerrainPaintSection.svelte'; // 47 T1/T2
	import ScatterSection from './inspector/ScatterSection.svelte'; // 51-surface E2: scatter on any mesh
	import { isMeshHost } from '$lib/terrainPaint';
	/** 51-surface: a mesh or a group of meshes takes scatter (the tick re-asks when children load)
	 * @param {any} o @param {any} _tick */
	const scatterHostOk = (o, _tick) => isMeshHost(o);
	import MeasureSection from './inspector/MeasureSection.svelte'; // 48 B2
	import SectionCutSection from './inspector/SectionCutSection.svelte'; // section-cut
	import ModelSourceSection from './inspector/ModelSourceSection.svelte'; // 59 T1/T2/T7a
	import { isReplaceableModel } from '$lib/modelTarget';
	import HdriSection from './scene/HdriSection.svelte'; // 37-hdri
	import BakeLightSection from './scene/BakeLightSection.svelte'; // 98 P1
	import PhysicsFloats from '../sim/PhysicsFloats.svelte'; // 36-sim I1
	import PhysicsTuningRows from '../sim/PhysicsTuningRows.svelte'; // 102b row 1
	import JointsSection from '../sim/JointsSection.svelte'; // 102b row 2
	import FluidEmitterSection from '../sim/FluidEmitterSection.svelte'; // 36-fb F23
	import FluidInteractionRow from '../sim/FluidInteractionRow.svelte'; // 36-fb F23
	import FlowPathSection from '../sim/FlowPathSection.svelte'; // 36-fb F24
	import LevelObjectSection from './inspector/LevelObjectSection.svelte'; // 93 LP1/LP3
	import TextPathSection from './inspector/TextPathSection.svelte'; // 64 D2
	import { offers2dLayer } from '$lib/sprite2d/sprite2dTick.js'; // 64-2d (the sections themselves are lazy)
	import TextOnPathButton from './TextOnPathButton.svelte'; // 64 D2
	import PathSection from './inspector/PathSection.svelte'; // 78 F4
	import FluidTankSection from '../sim/FluidTankSection.svelte'; // 36-sim U2b
	import DragRow from '../ui/DragRow.svelte';
	import FieldClip from '../ui/FieldClip.svelte'; // 43 J3
	import FieldMenuHost from '../ui/FieldMenuHost.svelte'; // 43 J3
	import { provideFieldClip, fieldClip, nativeFieldSpec } from '$lib/fieldMenu'; // 43 J3
	import SheetGrip from '../ui/SheetGrip.svelte';
	import { saveSheetH } from '$lib/ui/sheetDrag.js';
	import { phoneSheetMaxH, phoneShellActive, phoneShell } from '$lib/ui/phoneShell.js';
	import { unfoldedPhone } from '$lib/deviceClass.js'; // 103 H11 (Q6): where the Preview pill shows, View links to it
	import { openPreviewMenu } from '$lib/previewPill.js';
	import { inspectorSide, sidebarShown, sidebarTabs, memberPlacement, sceneSide, inspectorElementSide, inspectorDual } from '$lib/sidebars'; // 42 I2/I3 + uir-polish E5
	import Segmented from '../ui/Segmented.svelte';
	import ParticleMotionRows from '../fx/ParticleMotionRows.svelte';
	import ColorPicker, { ChromeVariant } from 'svelte-awesome-color-picker';
	import CustomWrapper from '$lib/ColorWrapper.svelte';
	import { sineIn } from 'svelte/easing';
	import { applyExplorerImage } from '$lib/explorerDrop';
	import MaterialMapSlots from './MaterialMapSlots.svelte';
	import { explorerDropTarget } from '$lib/explorerDropTarget.js';
	import { explorerItems, explorerFolders, inspectedFile, itemBlob, renameItem, deleteItem, updateItemBytes } from '$lib/explorer';
	import { decodeMeta } from '$lib/audioEngine';
	import { openTextEditor, openImagePreview } from '$lib/fileWindows';
	import {
		removeObjectTexture,
		setMaterialParam,
		switchMaterialType,
		recordMaterialChange,
		setObjectColor,
		setObjectsTexture,
		isMultiMaterial,
		materialAt,
		addMaterialSlot
	} from '$lib/materialsHandler';
	// 105-slots: the ONE active material slot (shared with the UV editor); the slot list itself is lazy (SlotList.svelte)
	import { activeMaterialSlot, slotIdsOf, ownMaterialsOf } from '$lib/slotDraw.js';
	import { linkedOthers, sharedCount } from '$lib/slotDraw.js'; // 105-slots LINK (the boot gate): the colour drag reaches every holder
	// 105-slots: "Select its faces" / "Assign selected faces" read the Edit Mesh face session (already in the boot)
	import { faceEditObject, faceEditSelectedTris } from '$lib/faceEditState'; // 102-int-3: the boot half (faceEdit.js is lazy, 102-boot-diet-2)
	import { recordEntry, beginHistoryBatch, endHistoryBatch, recordTransformSet, registerPendingSeal } from '$lib/history';
	import { withWireBatch, withWireBatchAsync } from '$lib/wireBatch';
	import { switchShadow, switchVisible } from '$lib/render/lightSet.js';
	import { setObjectFlag, lightStateOf, recordLightChange, sendLight, allMembers } from '$lib/multiEdit';
	import { currentHistoryGesture, withHistoryGesture } from '$lib/historyGesture';
	import { deviceOf, deviceSpec, isDeviceObject, setDeviceFor, previewDeviceParams } from '$lib/audioDevices';
	import { MUSIC_TOOLBOX_ID, musicToolboxPick, openPianoRollOn } from '$lib/musicToolbox';
	import { openModuleToolbox, moduleToolboxes } from '$lib/moduleToolboxes';
	// 30 P3: a Module content row selected in the object list (a proxy, not an object)
	import { moduleSelection } from '$lib/moduleContent';
	import { canEditObject } from '$lib/objectPermissions';
	import {
		attachMultiPivot,
		applyPivotTransform,
		setPivotOrigin,
		resetPivotOrigin,
		reseatPivot,
		pivotOnly,
		pivotPose, pivotMode, pivotParentAvailable } from '$lib/multiTransform';
	// the gizmo's orientation: per person, for the session (never saved, never sent)
	import { gizmoOrientation, gizmoFace, gizmoCustom, gizmoFacePicking, gizmoFrameTurning, gizmoScaleNote, customEuler } from '$lib/gizmo/gizmoOrientation.js';
	// the orientation row's actions load with the gizmo (orientationLazy), not at boot (boot-diet-190)
	import { orientationAction } from '$lib/gizmo/orientationLazy.js';
	const chooseOrientation = (/** @type {any} */ m) => orientationAction('chooseOrientation', m);
	const startGizmoFacePick = () => orientationAction('startGizmoFacePick');
	const cancelGizmoFacePick = () => orientationAction('cancelGizmoFacePick');
	const toggleFrameTurning = () => orientationAction('toggleFrameTurning');
	const resetCustomFrame = () => orientationAction('resetCustomFrame');
	const setCustomEuler = (/** @type {number[]} */ e) => orientationAction('setCustomEuler', e);
	// 17-D: per-object transform ORIGIN (userData.origin, a local pivot offset)
	import { originOf, originWorld, setOriginFromWorld, resetOrigin, originPreset } from '$lib/objectOrigin';
	// the HINGE point: snap the origin to the vertices picked in Edit Mesh
	import {
		editingObject,
		vertexSelectionWorldPoint,
		vertexSelectionSize,
		enterEditMode
	} from '$lib/meshEdit';
	import { bottomInset } from '$lib/bottomDock';
	import { geometryParamsOf, applyGeometry } from '$lib/geometryEdit';
	import { roundedBoxOffer } from '$lib/roundedBoxGate.js'; // 102b-papercuts
	import { nameOf } from '$lib/lockControl';
	import { geometrySpec } from '$lib/geometryParams';
	import { LIGHT_PARAMS, SHADOW_TYPES, SHADOW_SIZES, setShadowMapSize, cappedShadowSize, ownSoftness, setOwnSoftness } from '$lib/lightParams';
	import { animatedObjects, setAnimationState, restRowsOf, vrmExpressionNames } from '$lib/animatedImports';
	import CharacterSection from './inspector/CharacterSection.svelte';
	import { captureAutoKey, playheadOf, keyChannelsNow } from '$lib/animationPreview';
	import { moveObjectToGroup, selectObject, flyTo, setPickThrough, renameObject } from '$lib/objectActions';
	import { writingBasePose } from '$lib/flowRuntime'; // motion-vs-edits: typed transforms write the animation bases
	import { listPhysicsObjects, enablePhysicsOnSelection, setPhysicsFor, PHYSICS_MATERIALS } from '$lib/physics';
	import {
		sceneGravity,
		setSceneGravity,
		resetSceneGravity,
		setScenePhysics,
		scenePhysicsGround,
		scenePhysicsBounds,
		scenePhysicsDefaults,
		scenePlay,
		sceneKnock,
		DEFAULT_GRAVITY
	} from '$lib/scenePhysics';
	import { scenePost, sceneProvidesAo } from '$lib/scenePost';
	import { viewportOverrides, setRenderLayer, OVERRIDES } from '$lib/viewportOverrides';
	// D2: the shared-material notice and its way out
	import { fanTargets as fanMaterialTargets, unlinkMaterial } from '$lib/materialSharing';
	import MaterialPresetsRow from './MaterialPresetsRow.svelte'; // 37 R5
	import Cc0Credit from '../editors/Cc0Credit.svelte'; // 47-cc0: where a CC0 asset came from
	import PhotoEntry from '../photo/PhotoEntry.svelte';
	import { showColliders, colliderVizObjects, setColliderViz } from '$lib/colliderViz.js';
	import { enterColliderEdit } from '$lib/colliderEdit';
	import { inferredColliderKind } from '$lib/colliderSpec';
	import PhysicsGroupRow from './PhysicsGroupRow.svelte'; // 36 X5
	import ColliderDecomposeRow from './ColliderDecomposeRow.svelte'; // 36 X3
	// 57.5: a spline's record is editable right here — same write path the
	// viewport handles use (apply + broadcast + one 'spline' undo entry)
	import {
		splineDataOf,
		setSplineColor,
		setSplineRadiusAll,
		scaleSplineRadii,
		setSplineClosed,
		setSplineSides,
		setSplineSmoothness
	} from '$lib/splineTool';
	import { enterSplineEdit, splineEditObject, exitSplineEdit } from '$lib/splineEdit';
	import { flattenPicking } from '$lib/flattenActions';
	import { addParticlesPreset, updateObjectParticles, removeObjectParticles, burstObjectParticles } from '$lib/particleActions';
	import { PARTICLE_PRESETS } from '$lib/particlePresets';
	import { flowGraphs } from '../../stores/flowStore';
	import { showLightHelpers, lightHelperLength } from '$lib/lightHelpers';
	import { aimLight } from '$lib/lightParams';
	import { startLightAimPick, cancelLightAimPick, lightAimPicking } from '$lib/lightAim';
	import {
		cameraNear,
		cameraFar,
		setCameraNear,
		setCameraFar,
		orbitPrefs,
		setOrbitPrefs,
		resetOrbitPrefs
	} from '$lib/cameraClip';
	// 16-P4: named, lens-carrying camera bookmarks managed right here
	import {
		bookmarks,
		saveBookmark,
		recallBookmark,
		renameBookmark,
		overwriteBookmark,
		deleteBookmark,
		moveBookmark,
		SHORTCUT_SLOTS
	} from '$lib/cameraBookmarks';
	import { sceneRadius } from '$lib/sceneBounds';
	// 16-P5: camera OBJECTS (marker + userData.camera)
	import {
		isCameraObject,
		cameraSpec,
		setCameraFor,
		setCameraFromView,
		alignViewToCamera,
		captureThroughCamera,
		ASPECTS
	} from '$lib/cameraObjects';
	import { cameraPreview, startCameraPreview, stopCameraPreview } from '$lib/cameraPreview';
	import { showCameraFrustums } from '$lib/cameraHelpers';
	import {
		music,
		musicLocalVolume,
		musicMuted,
		musicBlocked,
		setMusicTrack,
		setMusicPlaying,
		setMusicVolume
	} from '$lib/sceneMusic';
	import { isProPreset, PRO_LOOKS } from '$lib/post/proPresetsCore.js';
	// 78-int PL16 + PL12: what a preset sets, what changed since, and the one-step resets
	import { PRESET_WHY, presetSets, envChanges, presetExposure } from '$lib/envPresetCore.js';
	import { envUndoable, resetEnvironmentPreset } from '$lib/envPresetActions.js';
	import { applyProPreset } from '$lib/post/proPresets.js';
	import {
		environment,
		ENVIRONMENT_PRESETS,
		setEnvironment,
		envPresets,
		peerEnvPresets,
		presetPayload,
		editEnvSky,
		previewEnvironment,
		drawnSceneShadowLevel
	} from '$lib/environment';
	import { editRigComponent, addEnvLight, updateEnvLight, removeEnvLight, convertToEnvironment, convertFromEnvironment, snapshotPreset, saveEnvPreset, deleteEnvPreset, exportEnvPreset, importEnvPreset, applyCustomPreset, resetEnvParts } from '$lib/environmentEdit.js';
	import {
		globalScene,
		objectsGroup,
		selectedObject,
		selectedObjects,
		backgroundColor,
		globalCamera,
		orbitControls,
		viewMode,
		showGrid, pokeScene, lockedObjects, sceneRevision } from '../../stores/sceneStore';
	// 80a K1: an object another peer holds shows read-only, with who and Request control
	import { myLocks, holderNow } from '$lib/lockHeld';
	// fw-mesh-features: subdivision as an object property (levels 0-3, drawn live over the cage)
	import { subdivOf, isSubdivisible, setSubdivision, applySubdivision, subdivDisplay, subdivCageOnly, SUBDIV_MAX_LEVELS } from '$lib/subdivProp';
	import { heldReadOnly } from '$lib/ui/heldReadOnly';
	import HeldBanner from './HeldBanner.svelte';
	// 16-P3: grid + snapping prefs (LOCAL, like the clip planes)
	import { gridSettings, setGrid, resetGrid, effectiveCell } from '$lib/gridSettings';
	import { snapEnabled, snapSettings, surfaceSnap, snapTargets } from '$lib/snapping';
	/** 19-B: the element snap target chips (key, label) @type {any[]} */
	const elementTargets = [
		['vertex', 'Vertex'],
		['edge', 'Edge'],
		['face', 'Face'],
		['surface', 'Surface'],
		['object', 'Object']
	];
	/** whether one element target flag is on @param {any} t @param {any} key */
	const targetOn = (t, key) => !!t[key];
	/** how many element targets are armed — the header says so, because five
	 * chips read as "some are on" long before you can tell WHICH.
	 * `$derived`, NOT `$:`: this file is RUNES mode, where a `$:` is a compile
	 * error that takes the whole panel down on mount (the documented trap — it
	 * showed up as the app never finishing boot, not as a styling problem). */
	const activeTargetCount = $derived(
		elementTargets.filter((/** @type {any} */ e) => targetOn($snapTargets, e[0])).length
	);
	/** @param {any} key */
	const toggleTarget = (key) => snapTargets.update((t) => ({ ...t, [key]: !targetOn(t, key) }));
	// 19-B P3: the transient snap anchor (picked point; local-only, never replicated)
	import {
		snapAnchor,
		snapAnchorPicking,
		startSnapAnchorPick,
		cancelSnapAnchorPick,
		clearSnapAnchor,
		saveSnapAnchorAsOrigin
	} from '$lib/snapEngine';
	import { peers, inspectorClose, inspectorKind, showToast, inspectorFilter, userdata, closeSelectionInspector } from '../../stores/appStore.js';
	import { get as getStore } from 'svelte/store'; // 102 M6: the unlink send reads the peer once
	import { bakeSlotShader, bakeDesktop, BAKE_LIMITS, MESH_BAKE_LIMITS } from '$lib/shaderBake.js'; // bake-slot-shader, bake-ao-normal
	// 78-int PL13: "changed by <peer / agent> · time" under the shared Configure Scene sections
	import { sceneSectionEdits } from '$lib/sceneEditBy.js';
	import { editLine } from '$lib/sceneEditByCore.js';
	import { safeStorage } from '$lib/safeStorage';
	import {
		isShaderDriven,
		openShaderEditor,
		detachFrom,
		shaderGraphOf,
		setShaderGraphFor,
		// P6: the look's THIRD layer, summarised where the other two live
		shaderGraphs,
		SCENE_GRAPH_KEY,
		shaderDrivenCount,
		graphKeyForSlot,
		shaderKeyParts
	} from '$lib/shaderGraph';
	// 105 T1: the picker and its leaf are lazy (boot rule) — loaded on the first press
	/** @param {any} opts */
	const pickFromExplorer = (opts) => import('$lib/explorerPick.js').then((m) => m.pickFromExplorer(opts));

	/**
	 * P6 — the material layer's COST, in the same voice as the post stack's
	 * "Effects: N, passes: M" line. Program count is what a shader-driven scene costs:
	 * `customProgramCacheKey` hashes the injected source, so N objects on ONE graph
	 * compile ONE program (measured at 22 -> 23 programs for 24 objects), and that is
	 * the number worth showing rather than the object count on its own.
	 * @param {Record<string, any>} graphs the shader documents
	 * @param {any} _poke THREE trees are not reactive; the count reads through them
	 */
	const shaderSummaryOf = (graphs, /** @type {any} */ _poke) => {
		const keys = Object.keys(graphs ?? {}).filter((key) => !key.startsWith('post:'));
		const scene = keys.includes(SCENE_GRAPH_KEY);
		const own = keys.filter((key) => key !== SCENE_GRAPH_KEY).length;
		const driven = shaderDrivenCount();
		if (!keys.length) return 'No shader materials. The scene uses each object’s own material.';
		return (
			(scene ? 'A scene default' : 'No scene default') +
			(own ? ' and ' + own + ' object' + (own === 1 ? '' : 's') + ' with their own' : '') +
			', driving ' + driven + ' object' + (driven === 1 ? '' : 's') +
			', ' + keys.length + ' program' + (keys.length === 1 ? '' : 's') + '.'
		);
	};

	// (15-L3 dropped the standalone hex textboxes under each colour picker — the
	// picker's own hex/rgb/hsv field from 15-C2 replaced them, so the validating
	// regex they needed is gone too)
	const RAD_SNAP = Math.PI / 12; // Ctrl-snap rotations to 15°

	// 43 J3: every row in Properties + Configure Scene answers copy / paste / reset
	// ($lib/fieldMenu): value-box rows, toggles and choices on their own, the rows this file
	// draws by hand through the clip specs below, and each Section as a whole.
	provideFieldClip();

	// mac-keyboard-path (G5): a PILL ROW (a set of ui-chips: presets, steps, modes) is ONE tab stop — the pill
	// that is on, else the first — and the arrows walk it in visual order (it wraps; Home / End reach the ends).
	// Enter / Space press the pill, as a click does. A row of distinct COMMANDS (Frame scene · Reset view …) stays
	// one stop per button. The same shape as Chips.svelte's own rows.
	const PILLS = { item: '.ui-chip', axis: /** @type {'both'} */ ('both'), wrap: true, selected: '.ins-chip-on' };
	// mac-keyboard-path-2: each such row is a named `role="group"` (its visible label) and a pill that is ON says so with
	// `aria-pressed` (the `ins-chip-on` class alone was invisible to a screen reader). A row of presets that APPLY
	// (a peer's environment presets) has no pressed state, so its pills carry none.

	// B3 (roadmap #13): camera lens presets. Labels use the familiar full-frame
	// focal-length vocabulary; the value set is three's VERTICAL fov in degrees
	// (vfov = 2·atan(12mm / focal)). Default camera fov is 40° (~33mm) — a natural,
	// low-distortion product-viz look, just wider than a classic 35mm.
	const LENS_PRESETS = [
		{ label: 'Wide', mm: 24, fov: 53 },
		{ label: 'Classic', mm: 35, fov: 38 },
		{ label: 'Natural', mm: 50, fov: 27 },
		{ label: 'Portrait', mm: 85, fov: 16 }
	];

	let transitionParamsRight = { x: 320, duration: 200, easing: sineIn };

	// side drawers live on the --z-chrome tier (68); chat floats on its own now.
	// bottom rises above the docked Flow/Explorer height (105) AND the Controls pill/
	// HUD footprint on narrow screens (--controls-inset) so neither covers the drawer.
	// The two are SUMMED, not max()'d: the Controls pill no longer sits on the viewport
	// bottom — it rides ABOVE the dock, occupying the band [bottom-inset .. +66px] — so
	// the taller of the two no longer clears both. The sum is identical to the old
	// max() whenever either term is 0, which is every case that existed before.
	// z sits just above the bottom HUD buttons (mic/chat/+ are at --z-chrome=30) so the
	// settings drawer is never covered by the mic on the bottom-right, but stays BELOW
	// the dock (--z-dock=35) and floating windows.
	const drawerStyle =
		'bottom: calc(var(--bottom-inset, 0px) + var(--controls-inset, 0px)); z-index: calc(var(--z-dock) - 1); height: auto';

	// Round the drawer's bottom-LEFT corner when it floats ABOVE the bottom (a docked
	// Flow/Explorer, or the narrow Controls inset, leave a gap below it). When it sits
	// flush on the viewport bottom it stays square there.
	let narrowDrawer = $state(false);
	$effect(() => {
		if (typeof window === 'undefined') return;
		const mq = window.matchMedia('(pointer: coarse), (max-width: 820px)');
		narrowDrawer = mq.matches;
		const on = () => (narrowDrawer = mq.matches);
		mq.addEventListener('change', on);
		return () => mq.removeEventListener('change', on);
	});
	const bottomRounded = $derived($bottomInset > 0 || narrowDrawer);
	// SHEET mode = the actual bottom-sheet layout (max-width:640, matching the CSS). This
	// is separate from narrowDrawer (<=820) so the 641-820 side-drawer still slides in
	// horizontally, not up.
	let sheetMode = $state(false);
	$effect(() => {
		if (typeof window === 'undefined') return;
		const mq = window.matchMedia('(max-width: 640px)');
		sheetMode = mq.matches;
		const on = () => (sheetMode = mq.matches);
		mq.addEventListener('change', on);
		return () => mq.removeEventListener('change', on);
	});
	// 41b H1: on a phone (the only width the sheet layout is used at) the Inspector and the notes
	// list are TABS of one dock, so opening one no longer closes the other ("one bottom sheet at a
	// time" was the rule while each was a sheet of its own — $lib/phoneDock).
	// SHEET = slide UP from below; side drawer = fly in from the right (horizontal).
	// 42 I3/I4: a wide screen's Inspector is a TAB of its side's column ($lib/sidebars): it takes the
	// column's place from the CSS bus, hides while another tab of the side is in front, and slides
	// only when its side was EMPTY — opening onto (or closing off) a column that stays on screen is a
	// tab change, and a tab change is instant.
	// 70 W2: `popped` = this instance lives in a pop-out window ($lib/windows/panelHost): no column, no sheet
	// uir-polish E5: `pane = 'scene'` = the SECOND instance Menu.svelte mounts while Properties and Configure Scene are
	// open in different columns ($lib/sidebars inspectorDual): it always shows Configure Scene, in Configure Scene's
	// own column; the first instance ('all') keeps every other state exactly as before.
	/** @type {{popped?: boolean, pane?: 'all' | 'scene'}} */
	let { popped = false, pane = 'all' } = $props();
	/** what this instance shows: the scene pane is always Configure Scene */
	const kind = $derived(pane === 'scene' ? 'scene' : $inspectorKind);
	const insSide = $derived(pane === 'scene' ? $sceneSide : $inspectorElementSide);
	// showhide-v8 (R2): Properties ('inspector') and Configure Scene ('scene') are two tabs over this one element —
	// E5: in the dual state each instance is ONE tab, hidden while another tab of its column is in front
	const insCovered = $derived(
		!popped &&
			!sheetMode &&
			(pane === 'scene'
				? $sidebarShown[insSide] !== 'scene'
				: $inspectorDual
					? $sidebarShown[insSide] !== 'inspector'
					: !['inspector', 'scene'].includes($sidebarShown[insSide] ?? '') && $sidebarTabs[insSide].some((k) => k === 'inspector' || k === 'scene'))
	);
	const columnShared = $derived($sidebarTabs[insSide].some((k) => k !== 'inspector' && k !== 'scene'));
	// 53 A5: instant under reduced motion
	const insTransition = $derived(
		popped
			? { duration: 0 } // 70: a pop-out window has nowhere to slide in from
			: sheetMode
			? { y: 500, duration: $reducedMotion ? 0 : 240, easing: sineIn }
			: { ...transitionParamsRight, x: insSide === 'left' ? -transitionParamsRight.x : transitionParamsRight.x, duration: columnShared || $reducedMotion ? 0 : transitionParamsRight.duration }
	);
	const insPlacement = $derived(popped ? '' : sheetMode ? drawerStyle : memberPlacement(insSide) + ' z-index: calc(var(--z-dock) - 1)');

	// On a narrow/folded screen this drawer is a bottom SHEET (see #inspector in ui.css)
	// with a top drag handle to adjust height — mirrors the scene-notes sheet. Persisted.
	let inspectorH = $state(0);
	$effect(() => {
		if (inspectorH || typeof window === 'undefined') return;
		const saved = parseInt(safeStorage.getItem('inspectorSheetH') || '');
		inspectorH = !saved || Number.isNaN(saved) ? Math.round(window.innerHeight * 0.45) : saved;
	});
	// 40 F1: the grab bar is ui/SheetGrip (sticky, swipe down to the end closes). The height
	// stays this drawer's own, under the same key.
	/** @param {number} h @param {boolean} done */
	function insResize(h, done) {
		inspectorH = Math.round(h);
		if (done) saveSheetH('inspectorSheetH', inspectorH);
	}

	// uir-polish E3: after a deselect a wider screen keeps showing the LAST object (objectActions.deselectObject).
	// When that kept object leaves the scene (a peer deletes it, an undo takes it away) the panel closes the way
	// a deselect used to, instead of editing an object nobody can see.
	$effect(() => {
		const group = $objectsGroup;
		const kept = /** @type {any} */ ($selectedObject);
		if (pane === 'scene' || $inspectorClose || $inspectorKind !== 'selection' || ($selectedObjects ?? []).length || !kept?.uuid || !group) return;
		if (group.getObjectByProperty('uuid', kept.uuid) !== kept) closeSelectionInspector();
	});

	// 80a K1 (fixes L1): the object on screen is held by ANOTHER peer -> read-only + banner. Live: it
	// follows the lock table, so the kept object (uir-polish E3) turns read-only the moment a peer takes it.
	const heldBy = $derived.by(() => {
		$lockedObjects;
		$myLocks;
		const me = /** @type {any} */ ($peers)?.peer?.id;
		const uuid = /** @type {any} */ ($selectedObject)?.uuid;
		if (pane === 'scene' || !uuid) return null;
		const h = holderNow(uuid);
		return h && h !== me ? h : null;
	});

	// C1 (roadmap #13): scene-mode physics-objects list. Recomputes on scene/graph
	// changes AND selection updates (setPhysics only pokes selectedObject).
	// H1: depends on flowGraphs so physics nodes in ANY graph document retrigger it.
	const physicsRows = $derived.by(() => {
		$objectsGroup;
		$flowGraphs;
		$selectedObject;
		// one row per object: a replicated load can hold the same object twice for a frame, and a
		// keyed list must not throw on that (each_key_duplicate)
		const seen = new Set();
		return listPhysicsObjects().filter((/** @type {any} */ r) => !seen.has(r.uuid) && seen.add(r.uuid));
	});

	// B4: which PHYSICS_MATERIALS preset the scene default matches, so the select
	// shows a name rather than two numbers. null/null means "per object".
	/** @type {Record<string, {friction: number, restitution: number}>} */
	const materialPresets = PHYSICS_MATERIALS;
	const sceneMaterialPreset = $derived.by(() => {
		const m = $scenePhysicsDefaults.material;
		if (m.friction == null && m.restitution == null) return '';
		const hit = Object.keys(materialPresets).find(
			(key) =>
				materialPresets[key].friction === m.friction &&
				materialPresets[key].restitution === m.restitution
		);
		return hit ?? 'custom';
	});

	// ---- 17-D1: property writes fan over the SELECTION SET --------------------
	// Material, colour, object-flag, shadow and physics edits apply to EVERY
	// selected object; transforms and geometry params deliberately stay on the
	// primary (one shared position would collapse the set onto a point, and
	// geometry rows are per shape type). Every write still goes through the SAME
	// per-uuid entry point as before, so the wire messages are byte-identical —
	// a set of N just wraps them in ONE history batch so undo is a single step.
	// Members a viewer may not edit (objectPermissions) are skipped.
	const insTargets = $derived.by(() => {
		$objectsGroup; // in-place userData/material edits poke this store
		const uuids = $selectedObjects ?? [];
		const group = $objectsGroup;
		const list =
			uuids.length > 1 && group
				? uuids
						.map((/** @type {string} */ uuid) => group.getObjectByProperty('uuid', uuid))
						.filter(Boolean)
				: $selectedObject?.uuid
					? [$selectedObject]
					: [];
		return list.filter((/** @type {any} */ object) => canEditObject(object));
	});
	/** 0 when a single object is being edited, else the number of targets */
	const multiCount = $derived(insTargets.length > 1 ? insTargets.length : 0);

	/**
	 * AA2 "Animate this" (the field menu of a keyable row): a key at the object's playhead with the value now, and the
	 * Animation window opens at that track. One object only (a set has no single playhead). `channels` are the
	 * Animation window's channels for the row; on a vector's axis box only that axis is keyed.
	 * @param {string[]} channels @returns {((axis?: number) => void) | null}
	 */
	function animateThis(channels) {
		if (multiCount) return null;
		return (axis) => {
			const uuid = $selectedObject?.uuid;
			if (!uuid) return;
			const pick = axis !== undefined && channels.length === 3 ? [channels[axis]] : channels;
			const trackId = keyChannelsNow(uuid, pick, playheadOf(uuid));
			if (!trackId) {
				showToast('This value cannot be animated on this object');
				return;
			}
			Promise.all([import('$lib/dockMenu'), import('$lib/panelToggles'), import('../../stores/appStore.js')]).then(
				([{ openInDock }, { togglePanel }, app]) =>
					openInDock('animation', () => {
						if (getStore(app.animationClose)) togglePanel('animation');
					})
			);
		};
	}
	/** a material row keys the FIRST material (what the Animation window drives): offered on slot 0 only @param {string[]} channels */
	const matAnimate = (channels) => (slotFor($selectedObject) === 0 ? animateThis(channels) : null);
	const XYZ_CHANNELS = {
		position: ['pos.x', 'pos.y', 'pos.z'],
		rotation: ['rot.x', 'rot.y', 'rot.z'],
		scale: ['scale.x', 'scale.y', 'scale.z']
	};
	/** 105-slots: the primary object wears a SLOT LIST (2+ materials). Then the Material section edits that object
	 * only, at its ACTIVE slot (every fan below is then exactly one slot), and says so when more is selected. */
	const primaryMulti = $derived.by(() => {
		$objectsGroup; // a slot added / removed in place
		return !isLight && !isGroup && isMultiMaterial($selectedObject) && canEditObject($selectedObject);
	});
	/** 105-slots: how many slots the primary has, and the active one clamped into them */
	const slotTotal = $derived.by(() => {
		$objectsGroup;
		return primaryMulti ? $selectedObject.material.length : 1;
	});
	const activeSlot = $derived(Math.min(Math.max(0, $activeMaterialSlot), Math.max(slotTotal - 1, 0)));
	/** targets that actually carry a single (non-array) material — or, 105-slots, the slot-list primary alone */
	const matTargets = $derived(
		primaryMulti
			? insTargets.filter((/** @type {any} */ o) => o?.uuid === $selectedObject?.uuid)
			: insTargets.filter((/** @type {any} */ o) => o?.material && !Array.isArray(o.material))
	);
	/** 105-slots: the slot a write to `object` goes to (the active slot of a slot list, else 0) @param {any} object */
	const slotFor = (object) => (isMultiMaterial(object) && object?.uuid === $selectedObject?.uuid ? activeSlot : 0);
	/** 105-slots: the material a row reads for `object` @param {any} object */
	const matOf = (object) => materialAt(object, slotFor(object)) ?? {};
	/** 105-slots: other selected objects the slot-list edits do not reach */
	const slotOthers = $derived(primaryMulti ? insTargets.length - 1 : 0);
	/** 105-slots LINK: a ONE-material object whose material is linked to other slots (a slot list shows it per row) */
	const singleShared = $derived.by(() => {
		$objectsGroup;
		const m = !primaryMulti && $selectedObject?.material && !Array.isArray($selectedObject.material) ? $selectedObject.material : null;
		return m ? sharedCount(m) - 1 : 0;
	});
	async function makeSingleUnique() {
		const uuid = $selectedObject?.uuid;
		if (!uuid) return;
		const { makeSlotUnique } = await import('$lib/materialSlots.js');
		if (makeSlotUnique(uuid, 0)) showToast('This object has its own copy of the material now');
	}
	/** 105-slots: faces picked in Edit Mesh on THIS object (what "Assign selected faces" would move) */
	const pickedFaces = $derived($faceEditObject && $faceEditObject === $selectedObject?.uuid ? $faceEditSelectedTris.length : 0);

	/** 105-slots: the Material section's own ⋯ menu — "Add material slot" on any mesh with a material */
	function materialSectionMenu() {
		const object = $selectedObject;
		if (!object?.isMesh || !object.material || !canEditObject(object)) return [];
		return [
			{
				label: 'Add material slot',
				testid: 'material-add-slot',
				action: () => {
					const index = addMaterialSlot(object.uuid);
					if (index >= 0) activeMaterialSlot.set(index);
				}
			}
		];
	}
	/** 105-slots: open Edit Mesh on the object and select the triangles of slot `index` @param {number} index */
	async function selectSlotFaces(index) {
		const uuid = $selectedObject?.uuid;
		if (!uuid) return;
		const faceEdit = await import('$lib/faceEdit');
		if (getStore(faceEdit.faceEditObject) !== uuid) faceEdit.enterFaceEdit(uuid);
		faceEdit.selectFacesOfSlot(index);
	}
	/** 105-slots: the faces picked in Edit Mesh go to slot `index` (the UV editor's assign, 99's commit path) @param {number} index */
	async function assignFacesToSlot(index) {
		const uuid = $selectedObject?.uuid;
		if (!uuid || !pickedFaces) return;
		const { assignTrisToSlot } = await import('$lib/uvEditor');
		if (assignTrisToSlot(uuid, getStore(faceEditSelectedTris), index)) {
			activeMaterialSlot.set(index);
			showToast(pickedFaces + ' face triangles now use slot ' + (index + 1));
		}
	}
	/** 105-slots: Switch material… — the popover is lazy (SlotSwitch.svelte) @type {{index: number, x: number, y: number} | null} */
	let slotSwitch = $state(null);
	/** @param {number} index @param {HTMLElement} anchor */
	function openSlotSwitch(index, anchor) {
		const r = anchor?.getBoundingClientRect?.();
		slotSwitch = { index, x: r ? r.left : 40, y: r ? r.bottom : 120 };
	}
	const matCount = $derived(matTargets.length > 1 ? matTargets.length : 0);

	// ---- 23-B4: a device's declared params, fanned over the selection ----------------
	// The same declarative params the Music toolbox renders, written through the same
	// single path (setDeviceFor), fanned with fanOn like every other Inspector write so a
	// set of N is ONE undo. Presets and the mixer stay in the toolbox: the section links
	// to it (the shader-notice seam's shape) rather than duplicating them.
	/** bumps after a local device write so the rows re-read without a store poke */
	let devTick = $state(0);
	/** selected objects that carry a device document */
	const devTargets = $derived(insTargets.filter((/** @type {any} */ o) => isDeviceObject(o)));
	/** the primary device: the selected object when it is one, else the first in the set */
	const devPrimary = $derived(
		devTargets.find((/** @type {any} */ o) => o?.uuid === $selectedObject?.uuid) ?? devTargets[0] ?? null
	);
	/** the section's rows come from the PRIMARY's spec (an unknown kind has none) */
	const devParams = $derived(devPrimary ? (deviceSpec(devPrimary.userData.device.kind)?.params ?? []) : []);
	/** the set members whose kind declares `key` - the ones a write fans to @param {string} key */
	function devTargetsFor(key) {
		return devTargets.filter((/** @type {any} */ o) =>
			(deviceSpec(o.userData?.device?.kind)?.params ?? []).some((/** @type {any} */ p) => p?.key === key)
		);
	}
	/** @param {string} key */
	function devValue(key) {
		void $objectsGroup;
		void devTick;
		return devPrimary ? deviceOf(devPrimary)?.params?.[key] : undefined;
	}
	/** do the set's members disagree on `key`? @param {string} key */
	function devMixed(key) {
		void $objectsGroup;
		void devTick;
		const list = devTargetsFor(key);
		if (list.length < 2) return false;
		const first = deviceOf(list[0])?.params?.[key];
		return list.some((/** @type {any} */ o) => deviceOf(o)?.params?.[key] !== first);
	}
	/** a range write lands on the spec's grid; a nudge smaller than one step becomes ONE
	 * step in that direction (B2's onGrid rule) @param {any} p @param {number} current @param {number} v */
	function devSnap(p, current, v) {
		const g = Number(p?.step) || 0;
		if (!(g > 0)) return v;
		let out = Math.round(v / g) * g;
		if (out === current && v !== current) out = current + Math.sign(v - current) * g;
		if (Number.isFinite(p.min)) out = Math.max(p.min, out);
		if (Number.isFinite(p.max)) out = Math.min(p.max, out);
		return Number(out.toFixed(6));
	}
	/** ONE setDeviceFor per member; N>1 collapses into one undo entry through fanOn
	 * @param {string} key @param {any} value @param {Record<string, any>|null} [befores] */
	function devWrite(key, value, befores = null) {
		fanOn(devTargetsFor(key), 'Device', (object) =>
			setDeviceFor(object.uuid, { params: { [key]: value } }, befores ? { before: befores[object.uuid] } : undefined)
		);
		devTick++;
	}
	/** a DragRow scrub is one gesture (B2's shape): previews while it runs, one exact write
	 * with each member's START document as `before` on release
	 * @type {{key: string, befores: Record<string, any>, last: any, lastSent: number}|null} */
	let devGesture = null;
	/** @param {string} key */
	function devScrubStart(key) {
		/** @type {Record<string, any>} */
		const befores = {};
		for (const o of devTargetsFor(key)) befores[o.uuid] = deviceOf(o);
		devGesture = { key, befores, last: undefined, lastSent: 0 };
	}
	/** @param {any} p @param {number} v */
	function devChange(p, v) {
		const key = p.key;
		const value = devSnap(p, Number(devValue(key) ?? p.default ?? 0), v);
		const g = devGesture;
		if (g && g.key === key) {
			g.last = value;
			const now = performance.now();
			const broadcast = now - g.lastSent >= 66;
			if (broadcast) g.lastSent = now;
			for (const o of devTargetsFor(key)) previewDeviceParams(o.uuid, { [key]: value }, { broadcast });
			devTick++;
			return;
		}
		if (value === Number(devValue(key) ?? p.default ?? 0) && !devMixed(key)) return;
		devWrite(key, value);
	}
	/** @param {string} key */
	function devScrubEnd(key) {
		const g = devGesture;
		devGesture = null;
		if (!g || g.key !== key || g.last === undefined) return;
		devWrite(key, g.last, g.befores);
	}
	/** the seam: open the toolbox scoped to the primary rather than duplicating it here */
	function openMusicToolboxOnPrimary() {
		if (devPrimary) musicToolboxPick.set(devPrimary.uuid);
		openModuleToolbox(MUSIC_TOOLBOX_ID);
	}

	// SH5: a shader-driven object's material is COMPILED from a graph. The rows below would
	// be editing the clone the compile installed, which the next recompile throws away — an
	// edit that silently vanishes — and `switchMaterialType` would replace the material
	// outright and tear the shader off. So they are hidden, the switchMaterialType
	// precedent: decline with an explanation rather than half-support it.
	// `objectsGroup` is a dependency because being shader-driven is not a store; the
	// install pokes that one, and it is the only signal this derived gets.
	/**
	 * D2 — the OTHER objects wearing this object's material.
	 *
	 * Reads through `$objectsGroup` because the id lives on `userData` and THREE trees are
	 * not reactive: without that dependency the notice would be correct exactly once.
	 * Single-object only — a multi-selection's members can each share with different
	 * things, and one sentence cannot say that honestly.
	 * @param {any} _poke
	 */
	const sharedWithOf = (/** @type {any} */ uuid, /** @type {any} */ _poke) =>
		uuid ? fanMaterialTargets(uuid) : [];
	const sharedWith = $derived(
		matTargets.length === 1 ? sharedWithOf($selectedObject?.uuid, $objectsGroup) : []
	);

	/** Give this object its own material back (the Settings copy promises this button). */
	function unlinkSharedMaterial() {
		const uuid = $selectedObject?.uuid;
		if (!uuid) return;
		const count = sharedWith.length;
		if (!unlinkMaterial(uuid)) return;
		// 102 M6 (found on the way): the unlink used to stay on this machine, so a peer kept the objects linked
		// and the next edit of this one changed both over there. An older peer ignores the parameter.
		/** @type {any} */
		const peer = getStore(peers);
		peer?.send({ type: 'objectparams', parameter: 'materialUnlink', uuid });
		showToast(
			'This object has its own material now. The other ' +
				count +
				(count === 1 ? ' object keeps' : ' objects keep') +
				' the shared one'
		);
	}

	/** 105-slot-shaders: the ACTIVE slot's id on a slot-list primary (the notice and the skip are per slot) */
	const activeSlotId = $derived.by(() => {
		$objectsGroup;
		return primaryMulti ? (slotIdsOf(ownMaterialsOf($selectedObject))[activeSlot] ?? null) : null;
	});
	/** is the part of `o` the Material rows edit drawn by a shader? (a slot list: its active slot) @param {any} o */
	const drivenHere = (o) => (activeSlotId && o?.uuid === $selectedObject?.uuid ? isShaderDriven(o.uuid, activeSlotId) : isShaderDriven(o.uuid));
	/** the document Detach removes for `o`: the active slot's driver (its own key or the object's), else the
	 * object's own; null = inherited from the scene default @param {any} o @returns {string | null} */
	const ownShaderKeyOf = (o) => {
		if (activeSlotId && o?.uuid === $selectedObject?.uuid) {
			const key = graphKeyForSlot(o.uuid, activeSlotId);
			return key && key !== SCENE_GRAPH_KEY ? key : null;
		}
		return shaderGraphOf(o.uuid) ? o.uuid : null;
	};
	const shaderDriven = $derived.by(() => {
		$objectsGroup;
		$shaderGraphs;
		return matTargets.filter((/** @type {any} */ o) => drivenHere(o));
	});
	/** the members a material write may still touch */
	const shaderFree = $derived.by(() => {
		$objectsGroup;
		$shaderGraphs;
		return matTargets.filter((/** @type {any} */ o) => !drivenHere(o));
	});
	/** 105-slot-shaders: the active slot is driven by the shader of ALL its slots (Detach then removes that one) */
	const drivenByAllSlots = $derived(!!activeSlotId && shaderDriven.length === 1 && ownShaderKeyOf(shaderDriven[0]) === $selectedObject?.uuid);
	const allShaderDriven = $derived(matTargets.length > 0 && shaderFree.length === 0);
	/**
	 * Driven members that own their graph — the only ones Detach can honestly act on.
	 * An object driven by the SCENE default has no document of its own to remove, and
	 * restoring its base material would not stick: the graph still resolves to it, so the
	 * objectsGroup reconcile re-installs the shader on the next scene change. Offering a
	 * Detach button there would be a button that undoes itself.
	 */
	const shaderOwn = $derived.by(() => {
		$objectsGroup;
		return shaderDriven.filter((/** @type {any} */ o) => !!ownShaderKeyOf(o));
	});

	/** Remove the graph these objects own, which is what actually detaches them. */
	function detachShader() {
		const own = shaderOwn;
		if (!own.length) return;
		for (const object of own) {
			// deleting the document IS the detach: compileAndApply's no-doc path restores
			// each target's own material. If a SCENE graph exists it then takes over, which
			// is the documented own -> scene -> material resolution order.
			// 105-slot-shaders: on a slot list, the ACTIVE slot's driver (its own key, or the all-slots one)
			const key = ownShaderKeyOf(object) ?? object.uuid;
			setShaderGraphFor(key, null);
			const { slot } = shaderKeyParts(key);
			if (slot) detachFrom(object, slot);
			else if (!Array.isArray(object.material)) detachFrom(object);
		}
		pokeScene();
		showToast(own.length === 1 ? 'Shader removed from this object' : 'Shader removed from ' + own.length + ' objects');
	}

	/** bake-slot-shader: Bake to texture is offered for ONE driven object (its active slot), on a desktop */
	const canBake = $derived(shaderDriven.length === 1 && matTargets.length === 1 && bakeDesktop());
	let baking = $state(false);
	/** Draw the active slot's shader into its colour texture; the shader stays until Detach. */
	async function bakeShader() {
		const object = shaderDriven[0];
		if (!object || baking) return;
		baking = true;
		try {
			const done = await bakeSlotShader(object.uuid, primaryMulti ? activeSlot : 0);
			showToast('error' in done ? done.error : 'Baked into the texture. Detach the shader to use the texture on its own.');
		} finally {
			baking = false;
		}
	}

	/** bake-ao-normal: Bake from a detailed mesh. Two meshes selected: the active one takes the other's detail as
	 * normal + AO maps (its active slot); one mesh: its own AO. A desktop only; the shader case says why in a toast. */
	const meshBake = $derived.by(() => {
		$objectsGroup;
		const target = $selectedObject;
		if (!target?.isMesh || !target.geometry?.attributes?.uv || !canEditObject(target) || !bakeDesktop()) return null;
		const meshes = insTargets.filter((/** @type {any} */ o) => o?.isMesh);
		if (meshes.length !== insTargets.length || meshes.length > 2) return null;
		const source = meshes.find((/** @type {any} */ o) => o.uuid !== target.uuid) ?? null;
		return { target, source };
	});
	let meshBaking = $state(-1);
	/** Bake (or, while one runs, cancel it). */
	async function bakeFromMesh() {
		const mb = await import('$lib/meshBake.js');
		if (meshBaking >= 0) return mb.cancelMeshBake();
		const pair = meshBake;
		if (!pair) return;
		meshBaking = 0;
		try {
			const done = await mb.bakeMeshMaps(pair.target.uuid, pair.source?.uuid ?? null, {
				slot: primaryMulti ? activeSlot : 0,
				onProgress: (share) => (meshBaking = share)
			});
			showToast(
				'error' in done
					? done.error
					: done.maps.length > 1
						? 'Baked the normal and AO maps from ' + (pair.source?.name || 'the detailed mesh') + '. You can hide it now.'
						: 'Baked the AO map.'
			);
		} finally {
			meshBaking = -1;
		}
	}

	/** Run a per-object write across `list`; N>1 collapses into ONE undo entry.
	 * @param {any[]} list @param {string} label @param {(object:any)=>void} fn */
	function fanOn(list, label, fn) {
		if (!list.length) return;
		if (list.length === 1) {
			fn(list[0]); // single-object undo + replication unchanged
			autoKeyAfterEdit(list);
			return;
		}
		beginHistoryBatch();
		try {
			// 37 R1: ONE replicated batch too — peers apply the whole set at once
			withWireBatch(() => {
				for (const object of list) fn(object);
			});
		} finally {
			endHistoryBatch(`${label} (${list.length})`);
		}
		autoKeyAfterEdit(list);
	}

	/**
	 * 17-E: with auto-key armed, an edit made HERE keys the channel it changed, the
	 * same as posing the object with the gizmo — typing a position, picking a colour
	 * or dragging opacity all become keys instead of being lost. `captureAutoKey`
	 * checks the arming itself, so this is a no-op for every other object.
	 * @param {any[]} list
	 */
	function autoKeyAfterEdit(list) {
		for (const object of list ?? []) {
			if (object?.uuid) captureAutoKey(object.uuid, playheadOf(object.uuid));
		}
	}
	// 30 P3: the module toolbox a Module content card can open (null = the module has none)
	const moduleToolbox = $derived(
		$moduleSelection ? $moduleToolboxes.find((/** @type {any} */ box) => box.moduleId === $moduleSelection.moduleId) ?? null : null
	);
	// 30 P2: every member is click-through (a mixed set reads unchecked; ticking it marks them all)
	const pickThroughAll = $derived.by(() => {
		$selectedObject;
		$objectsGroup;
		return insTargets.length > 0 && insTargets.every((/** @type {any} */ object) => object?.userData?.pick === 'through');
	});
	/** @param {string} label @param {(object:any)=>void} fn */
	function fan(label, fn) {
		fanOn(insTargets, label, fn);
	}
	/**
	 * Material-only fan: skips lights/groups in the set, and since SH5 also skips
	 * SHADER-DRIVEN members — their material is compiled from a graph, so a write here
	 * would land on a clone the next recompile discards. Skipping SILENTLY would be worse
	 * than not offering it, so the count is reported (the 17-D1 counted-note convention).
	 * @param {string} label @param {(object:any)=>void} fn
	 */
	function fanMat(label, fn) {
		const skipped = matTargets.length - shaderFree.length;
		fanOn(shaderFree, label, fn);
		if (skipped)
			showToast(
				skipped +
					(skipped === 1 ? ' object was' : ' objects were') +
					' skipped because a shader graph drives its material. Detach it, or edit the graph.'
			);
	}

	/** true when the selection disagrees on a value → the row renders a dash.
	 * @param {(object:any)=>any} read @param {any[]} [list] */
	function mixed(read, list) {
		const targets = list ?? insTargets;
		if (targets.length < 2) return false;
		const first = read(targets[0]);
		return targets.some((object) => read(object) !== first);
	}
	/** @param {(object:any)=>any} read */
	const matMixed = (read) => mixed(read, matTargets);
	/** 37 R1: a checkbox over the set reads checked only when EVERY member is (a mixed set
	 * reads unchecked + indeterminate; ticking it marks them all)
	 * @param {(object:any)=>any} read @param {any[]} [list] */
	function allOf(read, list) {
		void $objectsGroup;
		void $selectedObject;
		return allMembers(read, list ?? insTargets);
	}

	// ---- 17-D: the single object's own ORIGIN -------------------------------
	// Shown in WORLD space (where the pivot sits), stored as a local offset. 24-E1:
	// lights are IN — `originWorld` works on any Object3D and `attachMultiPivot`
	// already seats a pivot for one object with an origin, which is what lets a sun
	// orbit a point under Rotate. The geometry presets and "Pick from mesh…" stay
	// hidden for a light (nothing to measure); World 0 and the typed rows work.
	const originTarget = $derived(!multiCount && $selectedObject?.uuid ? $selectedObject : null);
	const originPos = $derived.by(() => {
		$objectsGroup;
		$selectedObject;
		$pivotPose; // a gizmo drag in origin mode moves it live
		return originTarget ? originWorld(originTarget).toArray() : [0, 0, 0];
	});
	const originSet = $derived.by(() => {
		$objectsGroup;
		return !!(originTarget && originOf(originTarget));
	});

	/** @param {'x'|'y'|'z'} axis @param {number} next */
	function setOriginAxis(axis, next) {
		if (!originTarget) return;
		const world = originPos.slice();
		world['xyz'.indexOf(axis)] = next;
		setOriginFromWorld(originTarget.uuid, new THREE.Vector3().fromArray(world));
		reseatPivot(); // the gizmo follows the origin it now has
		selectedObject.update((v) => v);
	}

	/** @param {'bottom'|'center'|'median'|'world'|'children'} kind */
	function applyOriginPreset(kind) {
		if (!originTarget) return;
		if (originPreset(originTarget.uuid, kind) === null) {
			showToast('Nothing to measure for that preset. Use World 0 or type the origin');
			return;
		}
		reseatPivot();
		selectedObject.update((v) => v);
	}

	// ---- 24-E1: "Aim at…" for directional + spot lights ----------------------
	// One-shot: lookAt writes the ROTATION (the rotate gizmo and the rotation rows aim
	// the same way); the rows show the point the light is looking at, one helper
	// length along its forward, and re-read it when the selection or pose changes.
	const aimsByRotation = $derived(!!($selectedObject?.isDirectionalLight || $selectedObject?.isSpotLight));
	const aimPoint = $derived.by(() => {
		$objectsGroup;
		const light = $selectedObject;
		if (!light?.isDirectionalLight && !light?.isSpotLight) return [0, 0, 0];
		light.updateMatrixWorld?.(true);
		const p = new THREE.Vector3();
		light.getWorldPosition(p);
		const q = new THREE.Quaternion();
		light.getWorldQuaternion(q);
		const f = new THREE.Vector3(0, 0, -1).applyQuaternion(q).multiplyScalar($lightHelperLength);
		return p.add(f).toArray().map((n) => Math.round(n * 1000) / 1000);
	});
	/** @param {number[]} point world */
	function aimAt(point) {
		const light = $selectedObject;
		if (!light) return;
		trackTransformGesture(); // one undo step per aim, through the transformSet kind
		if (!aimLight(light, point)) return;
		sendMove(light);
		selectedObject.update((v) => v);
		autoKeyAfterEdit([light]);
	}
	/** @param {number} index @param {number} value */
	function setAimAxis(index, value) {
		const point = aimPoint.slice();
		point[index] = value;
		aimAt(point);
	}
	function pickAim() {
		const light = $selectedObject;
		if (!light) return;
		if ($lightAimPicking === light.uuid) {
			cancelLightAimPick();
			return;
		}
		startLightAimPick(light.uuid, (point) => aimAt(point.toArray()));
	}
	$effect(() => {
		// a pick armed for another light (or nothing) ends with the selection
		const picking = $lightAimPicking;
		if (picking && picking !== $selectedObject?.uuid) cancelLightAimPick();
	});

	function clearOrigin() {
		if (!originTarget) return;
		resetOrigin(originTarget.uuid);
		pivotOnly.set(false);
		reseatPivot();
		selectedObject.update((v) => v);
	}

	/**
	 * The HINGE workflow, driven from HERE rather than expecting the user to know
	 * the Edit Mesh dance: "Pick from mesh…" enters vertex editing on this object,
	 * then "Set origin here" drops the origin on whatever is picked (one vertex, or
	 * the centroid of several — two verts of an edge IS the hinge case). Spin and a
	 * revolute joint then both turn about that point.
	 *
	 * The button stays visible for the whole edit session instead of gating on the
	 * selection count: a plain click selects a handle WITHOUT adding it to the
	 * multi-selection set, so a size-only gate hid the button while a vertex was
	 * visibly selected. It toasts when there is genuinely nothing picked.
	 */
	const editingThis = $derived(!!originTarget && $editingObject === originTarget.uuid);
	function pickOriginFromMesh() {
		if (!originTarget) return;
		enterEditMode(originTarget.uuid);
		showToast('Click a vertex (ctrl-click for several, e.g. both ends of a hinge edge), then press Set origin here');
	}
	function originFromSelection() {
		if (!originTarget) return;
		const point = vertexSelectionWorldPoint();
		if (!point) {
			showToast('Click a vertex first, then ctrl-click both ends of an edge to hinge on it');
			return;
		}
		setOriginFromWorld(originTarget.uuid, point);
		reseatPivot();
		selectedObject.update((v) => v);
		showToast('Origin set from the mesh. Spin and hinges now turn about it');
	}

	const isLight = $derived($selectedObject?.type?.endsWith?.('Light') ?? false);
	// 57.5: the live spline record. Derived through $objectsGroup because the
	// appliers mutate userData in place and poke THAT store (the material trap).
	const spline = $derived.by(() => {
		$objectsGroup;
		return $selectedObject ? splineDataOf($selectedObject) : null;
	});

	// ...and PRIME the module the carve buttons reach for. Both entry points (this
	// panel and the object context menu) load flattenActions dynamically to keep a static
	// edge out of history's import subtree, and a cold fetch of it plus its
	// dependency graph measured ~1.2s in dev — long enough that the first click
	// looked like it did nothing. Warming it while a road is merely SELECTED is the
	// moduleSDK primed-dynamic-import idiom, and it costs nothing when no road is.
	$effect(() => {
		if (spline) import('$lib/flattenActions').catch(() => {});
	});
	/** the shared radius when every point agrees, else null (mixed taper) */
	const splineRadius = $derived.by(() => {
		if (!spline?.points.length) return null;
		const first = spline.points[0].radius;
		return spline.points.every((/** @type {any} */ p) => Math.abs(p.radius - first) < 1e-6)
			? first
			: null;
	});
	const isGroup = $derived($selectedObject?.type === 'Group');
	// live geometry params (78): registry-driven rows; geoTick refreshes after edits
	let geoTick = $state(0);
	const geoParams = $derived.by(() => {
		geoTick;
		// 37 R3: a peer's geometry edit or an undo replaces userData.geometryParams and pokes the
		// scene — without this the rows (and which of them `show`) stayed on the old params
		$objectsGroup;
		return !isLight && !isGroup && $selectedObject ? geometryParamsOf($selectedObject) : null;
	});
	const geoSpec = $derived(geoParams ? geometrySpec(geoParams.gtype) : null);
	// 102b-papercuts: a baked rounded box the Geometry section can offer to convert (never converts by itself)
	const roundOffer = $derived.by(() => {
		geoTick;
		$objectsGroup;
		return !geoParams && !isLight && !isGroup && $selectedObject ? roundedBoxOffer($selectedObject) : null;
	});

	// 21-C1: the parametric LOCK has to notice a poke. Every meshgeo commit stamps
	// userData.faceEdited (so every sculpt stroke does), and a THREE tree is not
	// reactive — reading the flag straight off $selectedObject in the template left
	// the panel offering live parametric rows over a mesh that had just been
	// sculpted, until you deselected and reselected it. Derived through
	// $objectsGroup, which applyMeshGeo and applyVerts both poke.
	const meshEditedLock = $derived.by(() => {
		$objectsGroup;
		geoTick;
		return !!($selectedObject?.userData?.vertexEdited || $selectedObject?.userData?.faceEdited);
	});

	// 17-D1 follow-up: geometry rows fan too, but ONLY across one primitive type —
	// a Box's params mean nothing to a Sphere. Members whose mesh was edited are
	// left out: rebuilding their primitive would discard those edits.
	const geoTargets = $derived.by(() => {
		$objectsGroup;
		geoTick;
		if (!geoParams) return [];
		return insTargets.filter((/** @type {any} */ object) => {
			if (object.userData?.vertexEdited || object.userData?.faceEdited) return false;
			return geometryParamsOf(object)?.gtype === geoParams.gtype;
		});
	});
	/** shapes in the selection that the geometry rows cannot touch */
	const geoOtherTypes = $derived.by(() => {
		$objectsGroup;
		if (!geoParams || insTargets.length < 2) return [];
		const others = insTargets
			.filter((/** @type {any} */ object) => !geoTargets.includes(object))
			.map((/** @type {any} */ object) => geometryParamsOf(object)?.gtype ?? object.type);
		return [...new Set(others)];
	});

	/** do the same-type members disagree on one geometry param?
	 * @param {string} key @param {any} fallback */
	function geoMixed(key, fallback) {
		if (geoTargets.length < 2) return false;
		const read = (/** @type {any} */ object) =>
			geometryParamsOf(object)?.params?.[key] ?? fallback;
		const first = read(geoTargets[0]);
		return geoTargets.some((object) => read(object) !== first);
	}

	/** @param {string} key @param {any} value */
	function editGeometry(key, value) {
		const run = () => {
			fanOn(geoTargets.length ? geoTargets : [$selectedObject], 'Geometry', (object) =>
				applyGeometry(object.uuid, { [key]: value })
			);
			geoTick++;
		};
		if ($selectedObject.userData?.vertexEdited) {
			// 41 G16: discarding edits is a modal question, not a toast
			void showConfirm({
				title: 'Discard the vertex edits?',
				message: 'This mesh has vertex edits. Rebuilding the geometry discards them.',
				confirmLabel: 'Rebuild',
				cancelLabel: 'Keep edits'
			}).then((ok) => (ok ? run() : geoTick++));
			return;
		}
		run();
	}

	/** 21-C1: rebuild a SCULPTED terrain from its parameters, throwing the sculpt
	 * away. Confirmed first, because that is the destructive direction. It records
	 * one 'geometry' entry, and that kind carries PARAMS, not a mesh — so undo walks
	 * back past the sculpt rather than restoring it, and the sculpt is reached by
	 * redoing forward. Same as changing a param on any vertex-edited primitive; the
	 * confirm text therefore promises no one-key rescue. */
	function regenerateTerrain() {
		const uuid = $selectedObject?.uuid;
		const params = geoParams?.params;
		if (!uuid || !params) return;
		void showConfirm({
			title: 'Rebuild this terrain?',
			message: 'It is rebuilt from its parameters, so the sculpted shape is discarded.',
			confirmLabel: 'Rebuild',
			cancelLabel: 'Keep sculpt'
		}).then((ok) => {
			if (!ok) return;
			applyGeometry(uuid, { ...params });
			geoTick++;
		});
	}

	/**
	 * 15-O1: a SNAPSHOT of the selected material, not the material itself.
	 * `setMaterialParam` mutates the material IN PLACE and pokes `objectsGroup`
	 * (never `selectedObject`), and `$derived` compares with `===` — so a derived
	 * returning the same THREE material never propagated and the
	 * Roughness/Metalness/Opacity readouts kept showing the pre-drag value (the
	 * material itself did change; only the UI lagged). A fresh object per poke
	 * fixes every row at once. Object-valued fields keep their live refs, so
	 * `material.color.getHexString()` etc. still work.
	 * NOTE: a new material property rendered below must be added here too.
	 */
	const material = $derived.by(() => {
		$objectsGroup; // in-place material edits poke this store
		// 105-slots: a slot list shows its ACTIVE slot's material (it used to be null, so the section was missing)
		const m = primaryMulti
			? materialAt($selectedObject, activeSlot)
			: !isLight && !isGroup && $selectedObject?.material && !Array.isArray($selectedObject.material)
				? $selectedObject.material
				: null;
		if (!m) return null;
		return {
			ref: m,
			type: m.type,
			color: m.color,
			map: m.map,
			userData: m.userData,
			roughness: m.roughness,
			metalness: m.metalness,
			clearcoat: m.clearcoat,
			clearcoatRoughness: m.clearcoatRoughness,
			transmission: m.transmission,
			ior: m.ior,
			shininess: m.shininess,
			opacity: m.opacity,
			wireframe: m.wireframe,
			flatShading: m.flatShading,
			side: m.side,
			emissive: m.emissive,
			emissiveIntensity: m.emissiveIntensity
		};
	});

	let materials = [
		{ value: 'MeshBasicMaterial', name: 'Basic' },
		{ value: 'MeshStandardMaterial', name: 'Standard' },
		{ value: 'MeshPhysicalMaterial', name: 'Physical' },
		{ value: 'MeshPhongMaterial', name: 'Phong' },
		{ value: 'MeshLambertMaterial', name: 'Lambert' },
		{ value: 'MeshToonMaterial', name: 'Toon' },
		{ value: 'MeshMatcapMaterial', name: 'Matcap' },
		{ value: 'MeshNormalMaterial', name: 'Normal' },
		{ value: 'MeshDepthMaterial', name: 'Depth' },
		{ value: 'ShadowMaterial', name: 'Shadow' }
	];

	// Explorer image hovering the texture drop zone (96)
	let textureDropActive = $state(false);

	// Explorer file properties (107)
	const inspectedItem = $derived(
		kind === 'file' ? $explorerItems.find((item) => item.id === $inspectedFile) ?? null : null
	);
	const fileFolderPath = $derived.by(() => {
		if (!inspectedItem) return '';
		const parts = [];
		let parent = inspectedItem.folderId ?? null;
		while (parent) {
			const folder = $explorerFolders.find((f) => f.id === parent);
			if (!folder) break;
			parts.unshift(folder.name);
			parent = folder.parentId ?? null;
		}
		return 'Library' + (parts.length ? ' / ' + parts.join(' / ') : '');
	});
	let fileDetails = $state('');
	$effect(() => {
		const item = inspectedItem;
		fileDetails = '';
		if (!item) return;
		itemBlob(item.id).then(async (blob) => {
			if (!blob || inspectedItem?.id !== item.id) return;
			try {
				if (item.kind === 'image') {
					const bitmap = await createImageBitmap(blob);
					fileDetails = bitmap.width + ' × ' + bitmap.height + ' px';
				} else if (item.kind === 'text') {
					fileDetails = (await blob.text()).split('\n').length + ' lines';
				} else if (item.kind === 'audio') {
					const meta = await decodeMeta(blob);
					fileDetails = meta.duration.toFixed(2) + ' s · ' + meta.channels + ' ch';
				}
			} catch {}
		});
	});
	async function openInspectedItem() {
		const item = inspectedItem;
		if (!item) return;
		const blob = await itemBlob(item.id);
		if (!blob) return;
		if (item.kind === 'text')
			openTextEditor({ title: item.name, code: await blob.text(), onSave: (code) => updateItemBytes(item.id, code) });
		else if (item.kind === 'image') openImagePreview({ title: item.name, url: URL.createObjectURL(blob) });
	}

	// color swatches mirror the target when the selection changes
	/** @type {any} */
	let color = $state('#ffffff'); // tokens-ok: colour-picker starting value (user data)
	/** @type {any} */
	let groundColor = $state('#ffffff'); // tokens-ok: colour-picker starting value (user data)
	// fallbacks the pickers show for a value the scene has not authored yet (DATA, not chrome)
	const FOG_DEFAULT = '#ffffff'; // tokens-ok: fog colour default shown by the picker (scene data)
	const PARTICLE_START_DEFAULT = '#ffffff'; // tokens-ok: particle start colour default (emitter data)
	const PARTICLE_END_DEFAULT = '#8899aa'; // tokens-ok: particle end colour default (emitter data)
	$effect(() => {
		const obj = $selectedObject;
		if (!obj) return;
		if (obj.material?.color && !Array.isArray(obj.material))
			color = '#' + obj.material.color.getHexString();
		else if (obj.color?.getHexString) color = '#' + obj.color.getHexString();
		if (obj.groundColor?.getHexString) groundColor = '#' + obj.groundColor.getHexString();
	});

	/**
	 * 15-C follow-up: svelte-awesome-color-picker v4 calls `onInput` ONCE just from
	 * MOUNTING (its updateColor() runs out of an `$effect`, and the first pass always
	 * "changes" from its empty snapshot). A picker that merely appeared must not read
	 * as a user edit — that echo made opening Configure Scene write the environment
	 * and DETACH the preset to custom (the reported "add a box, open configure scene,
	 * the box goes light"), and made selecting a light or a mesh broadcast a colour
	 * update plus record an undo entry.
	 *
	 * So every onInput handler ignores a value equal to the one it already holds.
	 * The comparison is normalized because the picker round-trips through colord:
	 * case, a leading #, and a trailing alpha pair can all differ from THREE's
	 * getHexString.
	 * @param {any} a @param {any} b
	 */
	function sameHex(a, b) {
		/** @param {any} v */
		const norm = (v) =>
			typeof v === 'string' ? v.trim().toLowerCase().replace(/^#/, '').slice(0, 6) : '';
		const left = norm(a);
		return !!left && left === norm(b);
	}

	// one undo entry per color-drag gesture: remember where it started,
	// record 600ms after the last input. 17-D1: with a multi-selection the
	// gesture remembers EVERY target's own starting colour (they may differ) and
	// seals them into one batch, so undo restores each object's original.
	/** 105-slots: keyed `uuid:slot`, with the slot and whether the object is a slot list
	 * @type {Map<string, {uuid: string, slot: number, multi: boolean, before: string}>|null} */
	let colorGestureStart = null;
	/** @type {any} */
	let colorGestureTimer;
	/** 105-slots: every (object, slot) one colour drag writes — the targets at their slot, plus every other holder of a
	 * linked slot among them (a shared material changes everywhere it is used, live) */
	function colorTargets() {
		/** @type {{object: any, slot: number}[]} */
		const out = matTargets.map((/** @type {any} */ object) => ({ object, slot: slotFor(object) }));
		const seen = new Set(out.map((t) => t.object.uuid + ':' + t.slot));
		for (const t of [...out])
			for (const h of linkedOthers(t.object, t.slot)) {
				const key = h.object.uuid + ':' + h.index;
				if (!seen.has(key)) seen.add(key), out.push({ object: h.object, slot: h.index });
			}
		return out;
	}

	/** @param {any} hex */
	function trackColorGesture(hex) {
		if (colorGestureStart == null) {
			colorGestureStart = new Map();
			for (const t of colorTargets()) {
				const m = materialAt(t.object, t.slot);
				if (m?.color) colorGestureStart.set(t.object.uuid + ':' + t.slot, { uuid: t.object.uuid, slot: t.slot, multi: isMultiMaterial(t.object), before: '#' + m.color.getHexString() });
			}
		}
		clearTimeout(colorGestureTimer);
		colorGestureTimer = setTimeout(() => {
			const befores = colorGestureStart;
			colorGestureStart = null;
			if (!befores?.size) return;
			// 105-slots: a slot list's colour is a per-slot materialParam (never the one-material `color` entry)
			const record = (/** @type {any} */ b) =>
				b.multi ? recordMaterialChange(b.uuid, 'materialParam', 'color', b.before, hex, b.slot) : recordMaterialChange(b.uuid, 'color', null, b.before, hex);
			if (befores.size === 1) {
				record([...befores.values()][0]);
				return;
			}
			beginHistoryBatch();
			try {
				for (const b of befores.values()) record(b);
			} finally {
				endHistoryBatch(`Colour (${befores.size})`);
			}
		}, 600);
		// (auto-key for this picker is NOT wired here: the debounced commit above calls
		// recordMaterialChange, and materialsHandler keys off that single funnel — so
		// every material edit, present or future, behaves the same way.)
	}


	// ---- replication (identical messages to the retired panels) -------------
	/** @param {any} object */
	function sendMove(object) {
		if (!object?.uuid) return;
		$peers.send({
			type: 'move',
			uuid: object.uuid,
			pos: object.position.toArray(),
			rot: object.rotation.toArray(),
			scale: object.scale.toArray()
		});
	}

	/** @param {any} object */
	const poseOf = (object) => ({
		pos: object.position.toArray(),
		rot: [object.rotation.x, object.rotation.y, object.rotation.z],
		scale: object.scale.toArray()
	});

	// ONE undo entry per transform GESTURE (a scrub fires on every pixel), sealed
	// 500ms after the last change through the existing `transformSet` kind — the
	// same one a multi-gizmo drag records, so replay + replication come free.
	// Typed transforms recorded nothing at all before; with a selection they must,
	// because setting an absolute value collapses the whole set onto one plane.
	// 37 R26: the seal also carries the field's history GESTURE (one scrub, or one typing
	// session — $lib/historyGesture). Typing slower than the 500ms seal records twice, and
	// the second entry folds into the first; a NEW gesture seals the pending one first, so
	// two gestures never share an entry.
	/** @type {Map<string, any>|null} */
	let xformGestureStart = null;
	/** @type {object|null} */
	let xformGestureToken = null;
	/** @type {any} */
	let xformGestureTimer;
	function trackTransformGesture() {
		const token = currentHistoryGesture();
		if (xformGestureStart != null && token !== xformGestureToken) {
			clearTimeout(xformGestureTimer);
			sealTransformGesture();
		}
		if (xformGestureStart == null) {
			xformGestureStart = new Map();
			xformGestureToken = token;
			for (const object of insTargets) xformGestureStart.set(object.uuid, poseOf(object));
		}
		clearTimeout(xformGestureTimer);
		xformGestureTimer = setTimeout(sealTransformGesture, 500);
	}
	function sealTransformGesture() {
		const token = xformGestureToken;
		xformGestureToken = null;
		withHistoryGesture(token, () => {
			const keepOrigin = true; // a hand-placed origin survives the re-seat
			const befores = xformGestureStart;
			xformGestureStart = null;
			if (!befores?.size) return;
			/** @type {any[]} */
			const items = [];
			for (const [uuid, before] of befores) {
				const object = $objectsGroup?.getObjectByProperty('uuid', uuid);
				if (!object) continue;
				const after = poseOf(object);
				/** @param {number[]} a @param {number[]} b */
				const same = (a, b) => a.every((n, i) => n === b[i]);
				const still =
					same(before.pos, after.pos) &&
					same(before.rot, after.rot) &&
					same(before.scale, after.scale);
				if (!still) items.push({ uuid, before, after });
			}
			recordTransformSet(items);
			// the pivot's rotation/scale are per-gesture handles: re-seat so the next
			// gesture starts from a fresh frame (and the gizmo tracks the new poses)
			if (items.length > 1)
				attachMultiPivot(
					items.map((item) => item.uuid),
					keepOrigin
				);
			else if (items.length === 1 && originTarget && originSet) reseatPivot(); // 24-E3: the single-object pivot too
		});
	}

	/**
	 * A multi-selection's Transform rows drive the selection's ORIGIN (the same
	 * pivot the gizmo uses), not each object's own numbers. That is what makes
	 * them show one value per axis instead of a dash, and it means a typed value
	 * MOVES the set rigidly instead of collapsing every member onto one plane.
	 * In "Move origin" mode the rows re-point the origin and leave objects alone.
	 * A single selection keeps writing its own absolute values.
	 * @param {'position'|'rotation'|'scale'} field @param {'x'|'y'|'z'} axis @param {number} next
	 */
	function setTransform(field, axis, next) {
		if (multiCount) {
			if ($pivotOnly) {
				// origin only: local editing aid, nothing to replicate or undo
				if (field !== 'position') return;
				const pos = ($pivotPose?.pos ?? [0, 0, 0]).slice();
				pos['xyz'.indexOf(axis)] = next;
				setPivotOrigin(pos);
				return;
			}
			trackTransformGesture();
			applyPivotTransform((pivot) => {
				pivot[field][axis] = next;
			});
			selectedObject.update((v) => v);
			return;
		}
		// 24-E3: ONE object with an ORIGIN rotates/scales about it, exactly as a gizmo
		// drag does — the pivot is already seated there (attachMultiPivot's single-object
		// rule). The rows keep showing the object's own numbers, so the typed value is
		// applied as a DELTA on the pivot (a per-gesture handle that starts at identity);
		// position keeps writing the object itself (moving an object moves its origin).
		if (field !== 'position' && originTarget && originSet) {
			trackTransformGesture();
			const current = Number($selectedObject[field][axis]) || 0;
			const moved = applyPivotTransform((pivot) => {
				if (field === 'rotation') pivot.rotation[axis] += next - current;
				else pivot.scale[axis] *= current ? next / current : 1;
			});
			if (moved) {
				selectedObject.update((v) => v);
				autoKeyAfterEdit([$selectedObject]);
				return;
			}
			// no pivot seated (VR, or a gizmo-suppressed mode): fall through to the plain write
		}
		trackTransformGesture(); // capture the BEFORE pose before we write
		// motion-vs-edits: a flow effect's base (a Rotate / Motor turns ON TOP of the typed rotation) and a stopped
		// clip's base take the typed value; written straight onto the live pose the next frame put it back
		const target = $selectedObject;
		writingBasePose(target.uuid, () => {
			target[field][axis] = next;
		});
		sendMove($selectedObject);
		selectedObject.update((v) => v); // refresh rows + object list
		autoKeyAfterEdit([$selectedObject]); // a typed transform keys too (17-E)
	}

	// ---- 43 J3: the transform rows as clipboard vectors ----------------------------
	// Shown units: the length unit for position, degrees for rotation (units.js). A paste goes
	// through setTransform, so a multi-selection moves its ORIGIN rigidly exactly as typing
	// does; the 500 ms seal records it inside the paste's history gesture = one undo step.
	const XFORM_DEFAULT = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
	/** @param {'position'|'rotation'|'scale'} field @returns {number[]} */
	function xformValue(field) {
		if (multiCount) {
			const pose = $pivotPose;
			const v = field === 'position' ? pose?.pos : field === 'rotation' ? pose?.rot : pose?.scale;
			return (v ?? XFORM_DEFAULT[field]).slice(0, 3);
		}
		const value = $selectedObject?.[field];
		return value ? [value.x, value.y, value.z] : XFORM_DEFAULT[field].slice();
	}
	/** @param {'position'|'rotation'|'scale'} field */
	const xformClip = (field) => ({
		kind: 'vector',
		key: field,
		unit: field === 'position' ? 'length' : field === 'rotation' ? 'angle' : '',
		get: () => xformValue(field),
		set: (/** @type {number[]} */ next) => {
			const now = xformValue(field);
			/** @type {('x'|'y'|'z')[]} */ (['x', 'y', 'z']).forEach((axis, i) => {
				if (Number.isFinite(next[i]) && next[i] !== now[i]) setTransform(field, axis, next[i]);
			});
		},
		reset: XFORM_DEFAULT[field]
	});
	/**
	 * "Paste to all selected": each selected object takes the pasted values as its OWN
	 * (absolute) — unlike the rows, which move the set's origin. One transformSet entry.
	 * @param {Record<string, number[]>} values
	 */
	function pasteTransformToAll(values) {
		if (xformGestureStart != null) {
			clearTimeout(xformGestureTimer);
			sealTransformGesture();
		}
		/** @type {any[]} */
		const items = [];
		withWireBatch(() => {
			for (const object of insTargets) {
				const before = poseOf(object);
				if (values.position) object.position.fromArray(values.position);
				if (values.rotation) object.rotation.set(values.rotation[0], values.rotation[1], values.rotation[2]);
				if (values.scale) object.scale.fromArray(values.scale);
				sendMove(object);
				items.push({ uuid: object.uuid, before, after: poseOf(object) });
			}
		});
		recordTransformSet(items);
		if (items.length > 1)
			attachMultiPivot(
				items.map((item) => item.uuid),
				true
			);
		autoKeyAfterEdit(insTargets);
		selectedObject.update((v) => v);
	}
	/** the object's own origin, in world space (17-D) */
	const originClip = {
		kind: 'vector',
		key: 'origin',
		inSection: false,
		unit: 'length',
		get: () => originPos.slice(0, 3),
		set: (/** @type {number[]} */ next) => {
			if (!originTarget) return;
			setOriginFromWorld(originTarget.uuid, new THREE.Vector3().fromArray(next.slice(0, 3)));
			reseatPivot();
			selectedObject.update((v) => v);
		},
		reset: () => clearOrigin()
	};
	/**
	 * A colour row for the field menu: copies as #hex, a paste equal to the current colour
	 * writes nothing (the picker mount-echo rule, sameHex).
	 * @param {string} name @param {() => string} read @param {(hex: string) => void} write @param {string} [reset]
	 */
	const colorClip = (name, read, write, reset) => ({
		kind: 'color',
		name,
		get: read,
		set: (/** @type {string} */ hex) => {
			if (!sameHex(hex, read())) write(hex);
		},
		reset
	});
	const NO_EMISSION = '#000000'; // tokens-ok: a material colour (DATA) — black = no emission
	const BANNER_CHOICES = [
		{ value: 'hint', label: 'Show' },
		{ value: 'hide', label: 'Hide' },
		{ value: 'custom', label: 'Custom' }
	];
	/** @param {any} val */
	function setBannerMode(val) {
		setScenePhysics({
			play: { banner: val === 'hint' ? null : val === 'hide' ? { mode: 'hide' } : { mode: 'custom', text: $scenePlay.banner?.text ?? '' } }
		});
	}

	// ---- 37 R1: LIGHTS edit as a set too ---------------------------------------
	// Every Light row fans over the selected LIGHTS (a mixed selection's meshes are not
	// lights; a type-specific row reaches the lights that have that field). Replication is
	// the light panel's own full-object resend, one per light, in ONE wire batch; undo is
	// one `light` entry per light sealed per GESTURE (a scrub fires on every pixel), all in
	// one history batch — so a set of N lights is one undo step, like every other row.
	const lightTargets = $derived(insTargets.filter((/** @type {any} */ o) => o?.isLight));
	/** @param {(light:any)=>any} read */
	const lightMixed = (read) => mixed(read, lightTargets);
	/** @type {Map<string, any>|null} */
	let lightGestureStart = null;
	/** @type {object|null} */
	let lightGestureToken = null;
	/** @type {any} */
	let lightGestureTimer;
	/** @param {any[]} list */
	function trackLightGesture(list) {
		// 37-int-127 (R26 on R1's seal): the seal records inside the field's history gesture,
		// so typing slower than 500 ms still folds into one step; a NEW gesture seals first
		const token = currentHistoryGesture();
		if (lightGestureStart != null && token !== lightGestureToken) {
			clearTimeout(lightGestureTimer);
			sealLightGesture();
		}
		if (lightGestureStart == null) {
			lightGestureStart = new Map();
			lightGestureToken = token;
		}
		for (const light of list) if (!lightGestureStart.has(light.uuid)) lightGestureStart.set(light.uuid, { light, before: lightStateOf(light) });
		clearTimeout(lightGestureTimer);
		lightGestureTimer = setTimeout(sealLightGesture, 500);
	}
	function sealLightGesture() {
		const started = lightGestureStart;
		const token = lightGestureToken;
		lightGestureStart = null;
		lightGestureToken = null;
		if (!started?.size) return;
		const many = started.size > 1;
		withHistoryGesture(token, () => {
			if (many) beginHistoryBatch();
			try {
				for (const { light, before } of started.values()) recordLightChange(light, before);
			} finally {
				if (many) endHistoryBatch(`Lights (${started.size})`);
			}
		});
	}
	/**
	 * One Light-row write over the selected lights.
	 * @param {(light:any)=>void} fn @param {(light:any)=>boolean} [has] which lights carry the field
	 */
	function setLights(fn, has) {
		const list = has ? lightTargets.filter(has) : lightTargets;
		if (!list.length) return;
		trackLightGesture(list);
		withWireBatch(() => {
			for (const light of list) {
				fn(light);
				sendLight(light);
			}
		});
		selectedObject.update((s) => s);
		pokeScene();
	}

	/**
	 * 37 R1: an object FLAG (visible, cast/receive shadow, render order, culling) → every
	 * member of the set. Each member records its own `flags` entry (multiEdit.js — these
	 * had no undo at all before), all inside fan's ONE history batch and ONE wire batch.
	 * The checkboxes no longer `bind:` the primary: binding wrote the clicked value onto
	 * the primary before the handler could read its old one.
	 * @param {string} parameter @param {any} value
	 */
	function setFlag(parameter, value) {
		fan(parameter, (object) => setObjectFlag(object, parameter, value));
		selectedObject.update((v) => v);
	}

	// P-A: physics body params live on userData.physics (replicates free via
	// object sync / GLTF extras / sessions); flow nodes override at sim start.
	// Each edit replicates via objectparams and records a props undo entry.
	// PFX-A: particle emitter config lives on userData.particles (replicates
	// free via object sync / GLTF extras / sessions); particleActions records
	// the props undo entry and replicates each edit via objectparams.
	/** @param {any} patch */
	function setParticles(patch) {
		fan('Particles', (object) => updateObjectParticles(object.uuid, patch));
	}

	/** @param {any} patch */
	function setPhysics(patch) {
		// shared write path — replicates, records props undo, pokes the collider
		// viz and live-rebuilds mid-sim colliders (CL-A A2) for EVERY caller.
		// card G4: a FUNCTION patch is per object (a typed `+=2` on a multi-selection)
		fan('Physics', (object) => setPhysicsFor(object.uuid, typeof patch === 'function' ? patch(object) : patch));
		selectedObject.update((v) => v);
	}

	/** Material parameter → the whole selection (17-D1); card G4: a FUNCTION value is per
	 * object (a typed `+=0.1` on a multi-selection reads each member's own number)
	 * @param {string} key @param {any} value */
	function setMat(key, value) {
		fanMat(key, (object) => setMaterialParam(object.uuid, key, typeof value === 'function' ? value(object) : value, true, slotFor(object)));
	}
	/** card G4: the `onrelative` of a material row — the per-object form of setMat
	 * @param {string} key @returns {(apply: (old: number) => number) => void} */
	const matRelative = (key) => (apply) => setMat(key, (/** @type {any} */ o) => apply(Number(matOf(o)[key]) || 0));

	/**
	 * Textures fan too. The writers are async (read the file, downscale, then
	 * record + replicate), so the batch is opened here and closed after ALL of
	 * them settle — one undo puts every material's previous map back.
	 * @param {(uuid: string) => Promise<any>} apply
	 * @param {string} label
	 */
	async function fanTexture(apply, label) {
		const targets = matTargets;
		if (!targets.length) return;
		if (targets.length === 1) {
			await apply(targets[0].uuid);
		} else {
			beginHistoryBatch();
			try {
				await withWireBatchAsync(async () => {
					for (const object of targets) await apply(object.uuid);
				});
			} finally {
				endHistoryBatch(`${label} (${targets.length})`);
			}
		}
		selectedObject.update((s) => s);
		pokeScene();
	}

	/** A picked image file → every selected material, decoded once. @param {File} file */
	async function setTextureFromFile(file) {
		const uuids = matTargets.map((/** @type {any} */ object) => object.uuid);
		if (!uuids.length) return;
		if (uuids.length > 1) beginHistoryBatch();
		try {
			// 105-slots: a slot-list primary is the only target, at its active slot
			await withWireBatchAsync(() => setObjectsTexture(uuids, file, primaryMulti ? activeSlot : 0));
		} finally {
			if (uuids.length > 1) endHistoryBatch(`Texture (${uuids.length})`);
		}
		selectedObject.update((s) => s);
		pokeScene();
	}

	/** CL-A A4: which material preset matches the current values (else 'custom') @param {any} p */
	function physicsMaterialOf(p) {
		const r = p?.restitution ?? 0.3;
		const f = p?.friction ?? 0.5;
		const hit = Object.entries(PHYSICS_MATERIALS).find(
			([, m]) => Math.abs(m.restitution - r) < 0.001 && Math.abs(m.friction - f) < 0.001
		);
		return hit ? hit[0] : 'custom';
	}

	/** 49 P1: the Continuous collision pick of one object @param {any} p */
	function ccdChoiceOf(p) {
		return p?.ccd === true ? 'on' : p?.ccd === false ? 'off' : 'scene';
	}

	/** CL-A A5: toggle one freeze-axis flag @param {string} key @param {boolean} on */
	function setFreeze(key, on) {
		// 37 R1: each member keeps its OWN other axes (the primary's map used to overwrite them)
		fan('Physics', (object) => {
			const freeze = { ...(object.userData.physics?.freeze ?? {}) };
			if (on) freeze[key] = true;
			else delete freeze[key];
			setPhysicsFor(object.uuid, { freeze: Object.keys(freeze).length ? freeze : null });
		});
		selectedObject.update((v) => v);
	}

	/** 37 R1: the render-order SCRUB — previews unrecorded while it runs, then ONE sealed
	 * flags entry per member (from its own start value) 500 ms after the last step
	 * @type {Map<string, {object: any, before: any}>|null} */
	let orderGestureStart = null;
	/** @type {object|null} */
	let orderGestureToken = null;
	/** @type {any} */
	let orderGestureTimer;
	/** @param {number} value */
	function setRenderOrder(value) {
		// 37-int-127: the seal carries the field's history gesture (R26), like the transform seal
		const token = currentHistoryGesture();
		if (orderGestureStart != null && token !== orderGestureToken) {
			clearTimeout(orderGestureTimer);
			sealRenderOrder();
		}
		if (orderGestureStart == null) {
			orderGestureStart = new Map();
			orderGestureToken = token;
			for (const object of insTargets) orderGestureStart.set(object.uuid, { object, before: object.renderOrder });
		}
		withWireBatch(() => {
			for (const { object } of orderGestureStart?.values() ?? []) setObjectFlag(object, 'renderOrder', value, { record: false });
		});
		selectedObject.update((v) => v);
		clearTimeout(orderGestureTimer);
		orderGestureTimer = setTimeout(sealRenderOrder, 500);
	}
	// 37-int-127: Ctrl+Z / redo seal whatever is still pending first (history.registerPendingSeal)
	function flushInspectorSeals() {
		if (xformGestureStart != null) {
			clearTimeout(xformGestureTimer);
			sealTransformGesture();
		}
		if (lightGestureStart != null) {
			clearTimeout(lightGestureTimer);
			sealLightGesture();
		}
		if (orderGestureStart != null) {
			clearTimeout(orderGestureTimer);
			sealRenderOrder();
		}
	}
	$effect(() => registerPendingSeal(flushInspectorSeals));
	function sealRenderOrder() {
		const started = orderGestureStart;
		const token = orderGestureToken;
		orderGestureStart = null;
		orderGestureToken = null;
		if (!started?.size) return;
		const list = [...started.values()].filter((entry) => entry.before !== entry.object.renderOrder);
		withHistoryGesture(token, () =>
			fanOn(
				list.map((entry) => entry.object),
				'Render order',
				(object) => setObjectFlag(object, 'renderOrder', object.renderOrder, { before: started.get(object.uuid)?.before })
			)
		);
	}

	// ---- move to group (shared by mesh and light targets) -------------------
	let groups = $state([{ value: 'none', name: 'None' }]);
	let rerenderSelectGroup = $state(false);
	function refreshGroups() {
		groups = $selectedObject.parent.children
			.map((/** @type {any} */ item) =>
				item.type === 'Group' ? { name: item.name, value: item.uuid } : null
			)
			.filter(Boolean);
		if ($selectedObject.parent.parent.parent !== null)
			groups.push({ name: 'Level Up', value: $selectedObject.parent.parent.uuid });
		groups = groups.filter((/** @type {any} */ item) => item.value !== $selectedObject.uuid);
	}

	/** total objects in a subtree (group summary) @param {any} obj @returns {number} */
	function countTree(obj) {
		return obj.children.reduce(
			(/** @type {number} */ sum, /** @type {any} */ child) => sum + 1 + countTree(child),
			0
		);
	}

	// ---- scene target: fog --------------------------------------------------
	// 36 A5: the fog controls READ the environment (they used to keep their own 0 / 50 / white,
	// so a Near drag also sent that stale Far + colour and the fog snapped back to the slider's
	// defaults; a preset change never reached them either). Every edit is a PARTIAL patch through
	// editEnvSky, which marks a hand-set near/far as authored (`fit: false`) so applyEnvironment
	// keeps it instead of growing it to the scene's reach.

	// ---- environment v2 (70) -------------------------------------------------
	const envPayload = $derived(presetPayload($environment));
	// 78-int PL16: the preset the environment comes from (a named one, or an edited copy's basedOn) and
	// what differs from it now — a pro look counts its effects too
	const envState = $derived(
		envChanges($environment, ENVIRONMENT_PRESETS, {
			effects: ($scenePost?.effects ?? []).map((/** @type {any} */ e) => e.kind),
			look: (() => {
				const k = $environment.preset === 'custom' ? $environment.customPreset?.basedOn : $environment.preset;
				return k && PRO_LOOKS[k] ? PRO_LOOKS[k].effects.map((e) => e.kind) : null;
			})()
		})
	);
	/** the base preset's own values, for the rows' changed marks @type {any} */
	const envBase = $derived(envState.basedOn ? /** @type {any} */ (ENVIRONMENT_PRESETS)[envState.basedOn] : null);
	const envSets = $derived(envBase ? presetSets(envBase, { effects: PRO_LOOKS[envState.basedOn ?? '']?.effects.length ?? 0 }) : []);
	/** @param {unknown} a @param {unknown} b */
	const envSame = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
	/** one row back to the base preset's value, as one undo step @param {() => void} fn */
	const envRowReset = (fn) => envUndoable(fn);
	// 38 R5: the preset chips (a saved custom preset joins the row as 'custom')
	// 78-int PL15 (scene panel item 3, owner APPROVED 2026-11-08): SIX featured pills + More. The one
	// row of choices stays short; More opens IN PLACE (no popover, the same on a phone) with the rest
	// in groups. The applied preset is always on the row: one that lives under More takes the 6th slot.
	// 78-int PL13: the "changed by" clock ticks twice a minute while the panel is up
	let editClock = $state(Date.now());
	$effect(() => {
		const t = setInterval(() => (editClock = Date.now()), 30000);
		return () => clearInterval(t);
	});
	/** the line under a shared section's header ('' = none) @param {string} label */
	const sectionNote = (label) =>
		editLine($sceneSectionEdits[label], { now: Math.max(editClock, $sceneSectionEdits[label]?.at ?? 0), others: (/** @type {any} */ ($peers)?.openedPeers?.size ?? 0) > 0 || (/** @type {any[]} */ ($userdata) ?? []).length > 1 });
	const ENV_FEATURED = ['studio', 'daylight', 'sunset', 'night', 'clearsky', 'cinematic'];
	/** the pill that reads as applied: an edited copy's base preset, else the state's own key */
	const envPillValue = $derived($environment.preset === 'custom' && envState.basedOn ? envState.basedOn : $environment.preset);
	/** the preset table, indexable by a string key @type {Record<string, any>} */
	const ENV_BY_KEY = ENVIRONMENT_PRESETS;
	/** @param {string} key */
	const envOption = (key) =>
		key === 'custom'
			? { value: 'custom', label: $environment.customPreset?.label ?? 'Custom', title: 'This scene\'s own environment' }
			: {
					value: key,
					label: ENV_BY_KEY[key]?.label ?? key,
					icon: ENV_BY_KEY[key]?.pro ? 'sparkles' : undefined,
					// 78-int PL16: the applied preset, edited since, wears a dot; a press re-applies it (= Reset)
					count: key === envState.basedOn && envState.modified.length ? '•' : undefined,
					title:
						key === envState.basedOn && envState.modified.length
							? 'Modified: ' + envState.modified.join(', ') + '. Press to reset to ' + (ENV_BY_KEY[key]?.label ?? key)
							: ENV_BY_KEY[key]?.pro
								? 'Pro look: also sets tone mapping and effects'
								: undefined
				};
	const envPresetOptions = $derived.by(() => {
		const keys = ENV_FEATURED.filter((k) => ENV_BY_KEY[k]);
		// 78-int PL16: an edited copy keeps its preset's pill (with a dot); a plain custom one is "custom"
		const now = envPillValue;
		const known = now === 'custom' ? !!$environment.customPreset : !!ENV_BY_KEY[now];
		if (known && !keys.includes(now)) keys[keys.length - 1] = now;
		return keys.map(envOption);
	});
	/** the More groups: Simple · With a sky image · Pro looks (empty groups are not drawn) */
	const envMoreGroups = $derived.by(() => {
		const shown = new Set(envPresetOptions.map((o) => o.value));
		/** @type {Record<string, string[]>} */
		const by = { simple: [], sky: [], pro: [] };
		for (const [key, preset] of Object.entries(ENVIRONMENT_PRESETS)) {
			if (shown.has(key)) continue;
			by[/** @type {any} */ (preset).pro ? 'pro' : /** @type {any} */ (preset).hdri ? 'sky' : 'simple'].push(key);
		}
		return [
			{ id: 'simple', label: 'Simple', keys: by.simple },
			{ id: 'sky', label: 'With a sky image', keys: by.sky },
			{ id: 'pro', label: 'Pro looks', keys: by.pro }
		].filter((g) => g.keys.length);
	});
	const envPeerLists = $derived(Object.entries($peerEnvPresets).filter(([, list]) => list.length));
	const envMoreCount = $derived(
		envMoreGroups.reduce((n, g) => n + g.keys.length, 0) +
			($environment.customPreset && !envPresetOptions.some((o) => o.value === 'custom') ? 1 : 0) +
			$envPresets.length +
			envPeerLists.reduce((n, [, list]) => n + list.length, 0)
	);
	let envMoreOpen = $state(false);
	/** apply a preset key (a pill or a More chip): custom re-applies the scene's own, a pro look its stack
	 * @param {string} key */
	function applyEnvKey(key) {
		if (key === envState.basedOn && envState.modified.length) resetEnvironmentPreset();
		else if (key === 'custom') applyCustomPreset($environment.customPreset);
		else if (isProPreset(key)) applyProPreset(key);
		else setEnvironment(key);
	}
	/** @type {any} */
	const envFog = $derived(envPayload?.fog ?? null);
	const selectedIsSceneLight = $derived(
		!!$selectedObject?.isLight &&
			!!$objectsGroup?.getObjectByProperty?.('uuid', $selectedObject.uuid)
	);

	function savePresetPrompt() {
		const name = prompt('Preset name', $environment.customPreset?.label ?? 'My preset');
		if (name) saveEnvPreset(name).catch((/** @type {any} */ err) => showToast(err?.projectFile ? err.message : 'The preset was not saved'));
	}
	function exportCurrentPreset() {
		const payload = snapshotPreset($environment.customPreset?.label ?? envPayload.label ?? 'environment');
		const blob = new Blob([exportEnvPreset(payload)], { type: 'application/json' });
		const link = document.createElement('a');
		link.href = URL.createObjectURL(blob);
		link.download = String(payload.label).replace(/[^\w-]+/g, '_') + '.envpreset.json';
		link.click();
		URL.revokeObjectURL(link.href);
	}
	/** @param {any} event */
	async function onImportPreset(event) {
		const file = event.target.files?.[0];
		if (!file) return;
		try {
			await importEnvPreset(await file.text());
		} catch (/** @type {any} */ err) {
			showToast(err?.projectFile ? err.message : 'That file is not an environment preset');
		}
		event.target.value = '';
	}
	// 15-C: sky edits go through the ENVIRONMENT (editEnvSky detaches a live
	// custom preset). Writing scene.background / scene.fog directly was undone
	// by the next applyEnvironment() — the reason "changing the background did
	// nothing" survived even after the picker's dead handler was fixed. The env
	// commit also persists + replicates ({type:'environment'}), so peers and a
	// reload keep the color.
	/** @param {string} hex */
	function setBackground(hex) {
		if (sameHex(hex, $backgroundColor)) return; // mount echo, not an edit
		backgroundColor.set(hex);
		editEnvSky({ background: hex });
	}

	// 16-P4: framing helpers for the Camera section. Both reuse the existing flyTo
	// tween (so they're cancellable and consistent with Focus camera).
	function frameScene() {
		// pull back along the current view direction far enough to see everything
		const radius = Math.max(sceneRadius(), 2);
		/** @type {any} */
		const camera = $globalCamera;
		const fov = ((camera?.fov ?? 40) * Math.PI) / 180;
		const distance = (radius / Math.sin(fov / 2)) * 1.1;
		const direction = camera
			? new THREE.Vector3().subVectors(camera.position, new THREE.Vector3(0, 0, 0)).normalize()
			: new THREE.Vector3(-1, 1, 1).normalize();
		if (!direction.lengthSq()) direction.set(-1, 1, 1).normalize();
		flyTo(direction.multiplyScalar(distance).toArray(), [0, 0, 0]);
	}
	/**
	 * 30c: the play SPAWN from the editor view — the point the view orbits around is where
	 * the player's feet go, and the camera's heading toward it is the way they face (yaw 0
	 * looks down -Z, the fixed start's direction).
	 */
	function setSpawnFromView() {
		/** @type {any} */
		const camera = $globalCamera;
		/** @type {any} */
		const controls = $orbitControls;
		const target = controls?.target;
		if (!camera || !target) return;
		const yaw = Math.atan2(-(target.x - camera.position.x), -(target.z - camera.position.z));
		const r2 = (/** @type {number} */ v) => Math.round(v * 100) / 100;
		setScenePhysics({ play: { spawn: { position: [r2(target.x), r2(target.y), r2(target.z)], yaw: Math.round(yaw * 1000) / 1000 } } });
	}
	// 37 R24: the scene's Flying choice — Off (default: players walk; a game module may still allow
	// it) · Allowed (`play.locomotion.fly`) · Removed (`play.locomotion.noFly`, beats every module)
	const FLY_CHOICES = [
		{ value: 'off', label: 'Off', title: 'Players walk. A game module may still allow flying.' },
		{ value: 'allowed', label: 'Allowed', title: 'Players may fly: Q / E on desktop, Up / Down on touch, the VR stick along the aim' },
		{ value: 'removed', label: 'Removed', title: 'Nobody flies in this scene, even if a game module asks' }
	];
	// roadmap 112 (1.98): the scene's start rule, Configure Scene > Play (place_spawn rule / teams / fall is the AI's way)
	const START_RULE_CHOICES = [
		{ value: 'ring', label: 'Ring', title: 'Players start around the scene\'s start (the default)' },
		{ value: 'slots', label: 'Slots', title: 'One start point each, in order' },
		{ value: 'random', label: 'Random', title: 'Any start point (the same for everyone in this session)' },
		{ value: 'team', label: 'Team', title: 'The start points of the player\'s team' }
	];
	const TEAM_COUNT_CHOICES = Array.from({ length: MAX_TEAMS - 1 }, (_, i) => ({ value: String(i + 2), name: i + 2 + ' teams' }));
	/** one write of play.starts (the default writes no key) @param {Record<string, any>} change */
	function setStarts(change) {
		setScenePhysics({ play: { starts: startsValue({ ...normalizeStarts($scenePlay.starts), ...change }) } });
	}
	/** @param {any} play */
	function flyChoiceOf(play) {
		return play?.locomotion?.noFly ? 'removed' : play?.locomotion?.fly ? 'allowed' : 'off';
	}
	/** @param {string} choice */
	function setFlyChoice(choice) {
		/** @type {Record<string, any>} */
		const loco = { ...($scenePlay.locomotion ?? {}) };
		delete loco.fly;
		delete loco.noFly;
		if (choice === 'allowed') loco.fly = true;
		if (choice === 'removed') loco.noFly = true;
		const locomotion = Object.keys(loco).length ? loco : null;
		// Allowed un-pins a scene that was kept on the ground (the two used to be separate switches)
		setScenePhysics({ play: { locomotion, ...(choice === 'allowed' ? { grounded: false } : {}) } });
	}
	/** @param {any} spawn */
	function spawnText(spawn) {
		if (!spawn) return 'Default: (0, 2, 3), facing −Z';
		const deg = Math.round((((spawn.yaw * 180) / Math.PI) % 360 + 360) % 360);
		return '(' + spawn.position.map((/** @type {number} */ v) => v.toFixed(1)).join(', ') + '), facing ' + deg + '°';
	}
	/** shared look for the small bookmark row buttons */
	const bmBtn = 'ins-mini-btn'; // 38 R5: token-styled (this file's style block)
	function resetView() {
		// the editor camera's mount defaults (Scene.svelte)
		flyTo([-10, 10, 10], [0, 1.5, 0]);
	}
	/** 36 U9: the selection is a kit piece still waiting for its file. `_group` is the
	 * objectsGroup store passed so the template re-checks on every poke (a refill adds the
	 * children in place). @param {any} o @param {any} _group */
	function isLoadingStubOf(o, _group) {
		return !!(o?.uuid && o.userData?.packStub && o.userData?.packRef && !o.children?.length);
	}
</script>

<!-- flowbite-svelte 1.x turned Drawer into a native <dialog> (focus-stealing, modal
     semantics) — this persistent tool panel is a plain div reproducing the v0 drawer
     chrome (fixed inset-e-0 top-16 w-80 + fly) exactly. -->
{#if pane === 'scene' || !$inspectorClose}
<div
	style={insPlacement + '; --inspector-h: ' + inspectorH + 'px'}
	data-sidebar-side={sheetMode || popped ? null : insSide}
	data-sidebar-hidden={insCovered ? '' : null}
	transition:fly={insTransition}
	class={'tp-ui ins-shell fixed inset-e-0 top-16 z-(--z-side-panel) w-80 overflow-y-auto overflow-x-hidden touch-pan-y p-4 pt-0' + (bottomRounded ? ' ins-rounded-bl' : '')}
	use:minimalScroll={{ stickyTop: ':scope > #drawer-label' }}
	use:fieldClip={nativeFieldSpec}
	use:escapeReverts
	id={pane === 'scene' ? 'inspector-scene' : 'inspector'}
	data-inspector-pane={pane}
	data-key-scope="panel"
	role="region"
	aria-label={kind === 'scene' ? 'Configure Scene' : 'Properties'}
>
	<!-- bottom-sheet grab bar (shown only in the narrow bottom-sheet layout): STICKY, so
	     scrolling the properties never takes it away (40 F1) -->
	<SheetGrip
		class="ins-resize"
		label={kind === 'scene' ? 'Configure Scene' : 'Properties'}
		height={Math.min(inspectorH, $phoneSheetMaxH || inspectorH)}
		min={160}
		inset={16}
		onresize={insResize}
		onclose={() => inspectorClose.set(true)}
	/>
	{#if kind === 'file'}
		<!-- Explorer file properties (107) -->
		<!-- 78-int PL14: no inner header — the tab says "File" and its name is the first row -->
		{#if inspectedItem}
			<div id="file-properties" class="flex flex-col gap-3">
				<div class="flex justify-center">
					{#if inspectedItem.thumbnail}
						<img src={inspectedItem.thumbnail} alt={inspectedItem.name} class="h-24 w-24 rounded-sm border border-border-strong object-cover" />
					{:else}
						<span class="flex h-24 w-24 items-center justify-center rounded-sm border border-border-strong bg-surface-inset text-4xl text-text-muted">
							<Icon name={inspectedItem.kind === 'audio' ? 'music' : inspectedItem.kind === 'text' ? 'file-text' : 'package'} size={32} class={inspectedItem.kind === 'audio' ? 'ico-audio' : inspectedItem.kind === 'text' ? 'ico-doc' : ''} />
						</span>
					{/if}
				</div>
				<Section variant="panel" label="File">
					<div class="ui-row">
						<span class="w-16 text-text-muted">Name</span>
						<input
							id="file-name"
							class="ui-input flex-1"
							value={inspectedItem.name}
							onchange={(e) => renameItem(inspectedItem.id, e.currentTarget.value)}
						/>
					</div>
					<div class="ui-row"><span class="w-16 text-text-muted">Kind</span><span class="ui-badge-type">{inspectedItem.kind}</span></div>
					<div class="ui-row"><span class="w-16 text-text-muted">Size</span><span>{(inspectedItem.size / 1024).toFixed(1)} KB</span></div>
					<div class="ui-row"><span class="w-16 text-text-muted">Folder</span><span class="truncate">{fileFolderPath}</span></div>
					<div class="ui-row"><span class="w-16 text-text-muted">Added</span><span>{new Date(inspectedItem.createdAt).toLocaleString()}</span></div>
					<div class="ui-row">
						<span class="w-16 text-text-muted">Hash</span>
						<span class="truncate font-mono text-[length:var(--fs-badge)]" title={inspectedItem.hash}>{inspectedItem.hash.slice(0, 16)}…</span>
						<button class="ui-button-quiet" title="Copy the full hash" aria-label="Copy the full hash" onclick={() => navigator.clipboard?.writeText(inspectedItem.hash)}>⧉</button>
					</div>
					{#if fileDetails}
						<div class="ui-row"><span class="w-16 text-text-muted">Details</span><span>{fileDetails}</span></div>
					{/if}
				</Section>
				<Section variant="panel" label="Actions">
					<div class="flex flex-wrap gap-2">
						{#if inspectedItem.kind === 'text' || inspectedItem.kind === 'image'}
							<UiButton size="sm" variant="outline" onclick={() => openInspectedItem()}>
								{#if inspectedItem.kind === 'text'}<Icon name="square-pen" size={16} class="mr-1" aria-hidden="true" />{:else}<Icon name="search" size={16} class="mr-1" aria-hidden="true" />{/if}{inspectedItem.kind === 'text' ? 'Edit' : 'Preview'}
							</UiButton>
						{/if}
						<UiButton
							size="sm"
							variant="outline"
							onclick={() => {
								deleteItem(inspectedItem.id);
								inspectorClose.set(true);
							}}><Icon name="trash-2" size={16} class="ico-danger mr-1" aria-hidden="true" />Delete</UiButton
						>
					</div>
				</Section>
			</div>
		{:else}
			<p class="p-3 text-sm italic text-text-muted">The file was removed.</p>
		{/if}
	{:else if kind === 'scene'}
		<InspectorHead filter placeholder="Filter scene settings" panel="scene" {popped} />

		<div class="flex flex-col gap-3">
			<!-- 78-int PL17 (scene panel item 7, owner APPROVED 2026-11-08): TWO labelled groups instead of a
			     Shared / This device badge on each of 14 alternating sections — what everyone sees first, then
			     what only this device keeps. Environment + Scene look start open, the rest closed (remembered
			     per device by Section). Deep links and the filter key off the labels / aliases, unchanged. -->
			<h3 id="scene-group-shared" class="ins-group-label">The scene <span class="ins-group-who">· everyone sees it</span></h3>
			<Section variant="panel" help="camera/#environment-presets" label="Environment" aliases={['Background', 'Fog']} note={sectionNote('Environment')}>
				<!-- 38 R5: the presets are Chips in the one accent; a press re-applies the
				     preset even when it is already selected, exactly as the old buttons did -->
				<Chips
					id="environment-presets"
					label="Environment preset"
					options={envPresetOptions}
					value={envPillValue}
					onpress={applyEnvKey}
					onpreview={previewEnvironment}
				/>
				<!-- 78-int PL16 (scene panel item 4): what the applied preset is for and what it sets (read only;
				     editing a preset is the presets lane's file), then what changed since + Reset -->
				{#if envBase}
					<div id="env-preset-info" class="env-info" data-based-on={envState.basedOn}>
						<p id="env-preset-why" class="env-why">{PRESET_WHY[/** @type {keyof typeof PRESET_WHY} */ (envState.basedOn)] ?? ''}</p>
						<!-- on a phone the why line folds into this line's tooltip: the sky controls stay in view (PL29) -->
						<p id="env-preset-sets" title={PRESET_WHY[/** @type {keyof typeof PRESET_WHY} */ (envState.basedOn)] ?? ''}><span class="env-info-k">Sets:</span> {envSets.join(', ')}</p>
						{#if envState.modified.length}
							<p id="env-preset-modified" class="env-modified">
								<span><b>{envState.label}</b> · Modified: {envState.modified.join(', ')}</span>
								<button type="button" id="env-reset" class="env-reset-btn" title={'Back to ' + envState.label + ' as it ships (one undo step)'} onclick={() => resetEnvironmentPreset()}>
									<Icon name="rotate-ccw" size={16} aria-hidden="true" />Reset
								</button>
							</p>
						{/if}
					</div>
				{/if}
				{#if envMoreCount}
					<button
						type="button"
						id="environment-more-toggle"
						class="env-more-btn"
						aria-expanded={envMoreOpen}
						aria-controls="environment-more"
						onclick={() => (envMoreOpen = !envMoreOpen)}
					>
						More ({envMoreCount})
						<Icon name={envMoreOpen ? 'chevron-up' : 'chevron-down'} size={16} aria-hidden="true" />
					</button>
				{/if}
				{#if envMoreOpen}
					<div id="environment-more" class="env-more">
						{#each envMoreGroups as g (g.id)}
							<p class="ui-section-label">{g.label}</p>
							<Chips
								id={'environment-more-' + g.id}
								size="sm"
								label={g.label}
								options={g.keys.map(envOption)}
								value={envPillValue}
								onpress={applyEnvKey}
								onpreview={previewEnvironment}
							/>
						{/each}
						{#if $environment.customPreset && !envPresetOptions.some((o) => o.value === 'custom') && !($environment.preset === 'custom' && envState.basedOn)}
							<p class="ui-section-label">In this scene</p>
							<Chips id="environment-more-scene" size="sm" label="In this scene" options={[envOption('custom')]} value={$environment.preset} onpress={applyEnvKey} />
						{/if}
						{#if $envPresets.length}
							<p class="ui-section-label">My library</p>
							<div class="flex flex-wrap gap-1">
								{#each $envPresets as saved (saved.name)}
									<span class="ins-saved">
										<button
											class="ins-saved-apply"
											title="Apply this preset (replicates to peers)"
											onclick={() => applyCustomPreset(saved.payload)}
										>
											{saved.name}
										</button>
										<button
											class="ins-saved-del"
											aria-label="Delete saved preset {saved.name}"
											title="Delete saved preset"
											onclick={() => deleteEnvPreset(saved.name).catch((/** @type {any} */ err) => showToast(err?.projectFile ? err.message : 'The preset was not deleted'))}>✕</button>
									</span>
								{/each}
							</div>
						{/if}
						{#each envPeerLists as [peerId, list] (peerId)}
							<p class="ui-section-label">From {nameOf(peerId)}</p>
							<div class="flex flex-wrap gap-1" role="group" aria-label={`${nameOf(peerId)}'s environment presets`} use:roving={PILLS}>
								{#each list as saved (saved.name)}
									<button
										class="ui-chip"
										title="Apply this peer preset (replicates to everyone)"
										onclick={() => applyCustomPreset(saved.payload)}
									>
										{saved.name}
									</button>
								{/each}
							</div>
						{/each}
					</div>
				{/if}
				<SliderRow
					label="Exposure"
					resetValue={envBase ? presetExposure(envBase) : 1}
					resetLabel={envState.label}
					onreset={() => envRowReset(() => setEnvironment($environment.preset, envBase ? presetExposure(envBase) : 1))}
					min={0.4}
					max={2}
					step={0.05}
					value={$environment.exposure}
					onchange={(v) => setEnvironment($environment.preset, v)}
				/>
				<HdriSection />


				<p class="ui-section-label">Components</p>
				{#if envPayload.hemi}
					<SliderRow label="Sky light" min={0} max={4} step={0.05} value={envPayload.hemi.intensity}
						resetValue={envBase?.hemi ? envBase.hemi.intensity : undefined}
						resetLabel={envState.label}
						onreset={() => envRowReset(() => resetEnvParts({ hemi: { ...envPayload.hemi, intensity: envBase.hemi.intensity } }))}
						onchange={(v) => editRigComponent('hemi', { intensity: v })} />
					<PropRow label="Sky / ground" valueBox={false}
						changed={!!envBase?.hemi && (envPayload.hemi.sky !== envBase.hemi.sky || envPayload.hemi.ground !== envBase.hemi.ground)}
						resetLabel={envState.label}
						onreset={() => envRowReset(() => resetEnvParts({ hemi: { ...envPayload.hemi, sky: envBase.hemi.sky, ground: envBase.hemi.ground } }))}>
						{#snippet control()}
							<FieldClip clip={colorClip('Sky colour', () => envPayload.hemi?.sky, (hex) => editRigComponent('hemi', { sky: hex }))}>
							<input type="color" class="ins-swatch" aria-label="Sky colour" value={envPayload.hemi.sky}
								onchange={(e) => editRigComponent('hemi', { sky: e.currentTarget.value })} />
							</FieldClip>
							<FieldClip clip={colorClip('Ground colour', () => envPayload.hemi?.ground, (hex) => editRigComponent('hemi', { ground: hex }))}>
							<input type="color" class="ins-swatch" aria-label="Ground colour" value={envPayload.hemi.ground}
								onchange={(e) => editRigComponent('hemi', { ground: e.currentTarget.value })} />
							</FieldClip>
						{/snippet}
					</PropRow>
				{/if}
				{#if envPayload.sun}
					<SliderRow label="Sun" min={0} max={4} step={0.05} value={envPayload.sun.intensity}
						resetValue={envBase?.sun ? envBase.sun.intensity : undefined}
						resetLabel={envState.label}
						onreset={() => envRowReset(() => editRigComponent('sun', { intensity: envBase.sun.intensity }))}
						onchange={(v) => editRigComponent('sun', { intensity: v })} />
					<PropRow label="Sun color" valueBox={false} clip={colorClip('Sun color', () => envPayload.sun?.color, (hex) => editRigComponent('sun', { color: hex }))}
						changed={!!envBase?.sun && envPayload.sun.color !== envBase.sun.color}
						resetLabel={envState.label}
						onreset={() => envRowReset(() => editRigComponent('sun', { color: envBase.sun.color }))}>
						{#snippet control()}
							<input type="color" class="ins-swatch" aria-label="Sun colour" value={envPayload.sun.color}
								onchange={(e) => editRigComponent('sun', { color: e.currentTarget.value })} />
						{/snippet}
					</PropRow>
				{/if}

				{#each $environment.lights ?? [] as def (def.id)}
					<div class="env-light ins-card">
						<div class="ins-card-head">
							<span class="ins-card-kind">{def.kind}</span>
							<FieldClip clip={colorClip(def.kind + ' colour', () => def.color, (hex) => updateEnvLight(def.id, { color: hex }))}>
							<input type="color" class="ins-swatch" aria-label="Light colour" value={def.color}
								onchange={(e) => updateEnvLight(def.id, { color: e.currentTarget.value })} />
							</FieldClip>
							{#if def.kind === 'hemisphere'}
								<FieldClip clip={colorClip(def.kind + ' ground colour', () => def.groundColor, (hex) => updateEnvLight(def.id, { groundColor: hex }))}>
								<input type="color" class="ins-swatch" aria-label="Ground colour" value={def.groundColor}
									onchange={(e) => updateEnvLight(def.id, { groundColor: e.currentTarget.value })} />
								</FieldClip>
							{/if}
							<span class="flex-1"></span>
							<UiButton variant="ghost" size="sm" title="Convert back into a normal scene object"
								onclick={() => convertFromEnvironment(def.id)}>⇱ object</UiButton>
							<UiButton variant="icon" size="sm" icon="x" label="Remove" title="Remove"
								onclick={() => removeEnvLight(def.id)} />
						</div>
						<SliderRow label="Intensity" min={0} max={4} step={0.05} value={def.intensity}
							onchange={(v) => updateEnvLight(def.id, { intensity: v })} />
					</div>
				{/each}
				<!-- 38 R5: one "+ Light" menu instead of three buttons; the items keep the old
				     ids and actions. Save / Export / Import fold into "Presets". -->
				<div class="ins-actions">
					<MenuButton
						text="+ Light"
						full
						items={[
							{ id: 'env-add-hemisphere', label: 'Hemisphere', value: 'hemisphere' },
							{ id: 'env-add-directional', label: 'Directional', value: 'directional' },
							{ id: 'env-add-point', label: 'Point', value: 'point' }
						]}
						onselect={(item) => addEnvLight(item.value)}
					/>
					<MenuButton
						text="Presets"
						align="end"
						items={[
							{ id: 'env-save-preset', label: 'Save preset…', icon: 'save' },
							{ id: 'env-export-preset', label: 'Export', icon: 'download' },
							{ id: 'env-import-preset', label: 'Import…', icon: 'folder-input' }
						]}
						onselect={(item) =>
							item.id === 'env-save-preset'
								? savePresetPrompt()
								: item.id === 'env-export-preset'
									? exportCurrentPreset()
									: document.getElementById('env-import-file')?.click()}
					/>
					<input type="file" id="env-import-file" style="display: none" accept=".json" onchange={onImportPreset} />
				</div>
				<UiButton
					id="env-adopt"
					variant="outline"
					size="sm"
					full
					disabled={!selectedIsSceneLight}
					title={selectedIsSceneLight
						? 'Move the selected light out of the scene objects into the environment'
						: 'Select a scene light first'}
					onclick={() => convertToEnvironment($selectedObject.uuid)}
				>
					⇲ Adopt selected light into environment
				</UiButton>

				<p class="ins-note">Your own lights dim the default rig automatically.</p>
				<!-- 78-int PL17 (scene panel item 7): Background and Fog are rows of the environment, so they
				     live here now (they sat eleven sections below it). The deep links "Background" / "Fog" are
				     this section's aliases and land on these sub-headings. -->
				<p class="ui-section-label" data-anchor="Background">Background{#if envBase && (!envSame(envPayload.background, envBase.background) || !envSame(envPayload.gradient, envBase.gradient))}<button type="button" id="env-background-reset" class="env-mark" data-row-changed title={'Differs from the ' + envState.label + ' preset. Press to reset'} aria-label={'Background: differs from the ' + envState.label + ' preset. Press to reset'} onclick={() => envRowReset(() => resetEnvParts({ background: envBase.background, gradient: envBase.gradient }))}></button>{/if}</p>
				<FieldClip clip={colorClip('Background', () => $backgroundColor, (hex) => setBackground(hex))}>
				<ColorPicker
					isAlpha={false}
					isTextInput={true}
					textInputModes={['hex', 'rgb', 'hsv']}
					isDialog={false}
					components={{ ...ChromeVariant, wrapper: CustomWrapper }}
					isOpen={true}
					sliderDirection="horizontal"
					--picker-indicator-size="20px"
					--cp-bg-color="var(--surface-1)"
					--cp-border-color="var(--border)"
					--cp-input-color="var(--surface-inset)"
					--cp-text-color="var(--text)"
					--picker-height="70px"
					--picker-width="50px"
					--slider-width="10px"
					hex={$backgroundColor}
					onInput={(/** @type {any} */ c) => setBackground(c.hex)}
				/>
				</FieldClip>
				{#if envPayload.ground}
				<!-- the scene's own ground disc: how much of its outer part runs out into the sky (environment.js groundRim) -->
				<p class="ui-section-label" data-anchor="Ground">Ground</p>
				<SliderRow id="ground-fade" label="Fade into the sky (%)" min={0} max={100} step={1} decimals={0} resetValue={100} value={Math.round((envPayload.ground.fade ?? 1) * 100)}
					onchange={(v) => editRigComponent('ground', { fade: v / 100 })} />
				{/if}
				<p class="ui-section-label" data-anchor="Fog">Fog{#if envBase && !envSame(envPayload.fog, envBase.fog)}<button type="button" id="env-fog-reset" class="env-mark" data-row-changed title={'Differs from the ' + envState.label + ' preset. Press to reset'} aria-label={'Fog: differs from the ' + envState.label + ' preset. Press to reset'} onclick={() => envRowReset(() => resetEnvParts({ fog: envBase.fog }))}></button>{/if}</p>
				<FieldClip clip={colorClip('Fog color', () => envFog?.color ?? FOG_DEFAULT, (hex) => editEnvSky({ fog: { color: hex } }), FOG_DEFAULT)}>
				<ColorPicker
					isAlpha={false}
					isTextInput={true}
					textInputModes={['hex', 'rgb', 'hsv']}
					isDialog={false}
					components={{ ...ChromeVariant, wrapper: CustomWrapper }}
					isOpen={true}
					sliderDirection="horizontal"
					--picker-indicator-size="20px"
					--cp-bg-color="var(--surface-1)"
					--cp-border-color="var(--border)"
					--cp-input-color="var(--surface-inset)"
					--cp-text-color="var(--text)"
					--picker-height="70px"
					--picker-width="50px"
					--slider-width="10px"
					hex={envFog?.color ?? FOG_DEFAULT}
					onInput={(/** @type {any} */ c) => {
						if (sameHex(c.hex, envFog?.color ?? FOG_DEFAULT)) return; // mount echo, not an edit
						editEnvSky({ fog: { color: c.hex } });
					}}
				/>
				</FieldClip>
				<!-- 102b-papercuts: Linear / Distance / Height fog (Near and Far are the linear fog's rows) -->
				<!-- 102b-papercuts: a lazy chunk (the boot carries no fog-kind rows) -->
				<Lazy load={() => import('./scene/FogKindRows.svelte')} fog={envFog} />
				{#if fogKindOf(envFog) === 'linear'}
				<SliderRow id="fog-near" label="Near" min={0} max={Math.max(10, Math.ceil(envFog?.near ?? 0))} step={0.1} decimals={1} value={envFog?.near ?? 0}
					onchange={(v) => editEnvSky({ fog: { near: v } })} />
				<SliderRow id="fog-far" label="Far" min={0} max={Math.max(100, Math.ceil(envFog?.far ?? 0))} step={0.1} decimals={1} value={envFog?.far ?? 0}
					onchange={(v) => editEnvSky({ fog: { far: v } })} />
				{/if}
				<UiButton
					size="sm"
					variant="outline"
					onclick={() => editEnvSky({ fog: null })}>Remove Fog</UiButton
				>
			</Section>

			<!-- 106 S1: Lights ▸ Shadow quality (scene data, lazy row); collapsed at first like every section but Environment
				 and Scene look (78-int PL17, owner-approved) -->
			<Section variant="panel" help="camera/#lights" label="Lights" closed aliases={['Shadow quality', 'Shadows', 'Soft shadows', 'Far shadows']}><Lazy load={() => import('./inspector/SceneShadowSection.svelte')} /></Section>
			<Section variant="panel" label="Storm" closed aliases={['Lightning', 'Thunder', 'Weather']}><Lazy load={() => import('./inspector/StormSection.svelte')} /></Section>

			<!-- rain and wet surfaces: scene data on the environment state, lazy row -->
			<Section variant="panel" label="Rain and wetness" closed note={sectionNote('Rain and wetness')} aliases={['Rain', 'Wet', 'Puddles', 'Weather']}><Lazy load={() => import('./inspector/SceneRainSection.svelte')} /></Section>

			<!-- P6 — ONE STORY, not three. The post stack, the scene default material and
				 per-object shaders are three LAYERS of one authored look (the look plan's own
				 table), and reading them as unrelated sections is what made "must my peers
				 switch this on?" a question three separate times. The section says what the
				 look IS, then shows the stack; the materials half is a summary plus the way
				 in, because its editing surface is a dock tab and belongs there.
				 The LABEL changed and the deep-link name did not: `openSceneSection` matches
				 on it, so both names resolve (the 21-G1 rule — the user-visible word moves,
				 the identifier already written down does not). -->
			<Section variant="panel" help="post-processing/" label="Scene look" aliases={['Post-processing']} note={sectionNote('Scene look')}>
				<p class="mb-1 text-[length:var(--fs-badge)] text-text-muted">
					Three layers, all of them scene data that everyone sees: effects over the
					finished frame (below), a default material every object without its own
					inherits, and a material on one object. Only the right to switch a layer off
					is local. That is View ▸ Overrides, above.
				</p>
				<PhotoEntry />
				<Lazy load={import.meta.env.SSR ? notOnServer : () => import('./PostStack.svelte')} />
				<BakeLightSection /><!-- 98 P1: scene data, saved + replicated -->
				<p class="ui-section-label" data-anchor="Materials">Shader materials</p>
				<p id="scene-look-shaders" class="text-[length:var(--fs-badge)] text-text-muted">
					{shaderSummaryOf($shaderGraphs, $objectsGroup)}
				</p>
				<button
					id="scene-look-open-shader"
					class="ui-chip w-full justify-center"
					title="Open the shader editor: the scene default with nothing selected, an object's own when one is"
					onclick={() => openShaderEditor()}
				>
					Open the shader editor
				</button>
			</Section>

			<!-- 38 NOTES-38 #33: Play is its own section (it was the "Play mode" block inside Physics):
			     how the pointer acts, grab reach, flying, the simulation, the Playing banner and where
			     play starts. Same rows, same ids, same scene data (the play block). -->
			<Section variant="panel" label="Play" closed aliases={['Play mode']} inside={['Step and hit sounds']} note={sectionNote('Play')}>
				<PropRow label="Pointer" valueBox={false}>
					{#snippet control()}
					<ThemedSelect
						id="physics-play-interaction"
						class="flex-1"
						value={$scenePlay.interaction}
						items={[
							{ value: 'grab', name: 'Grab and throw' },
							{ value: 'click', name: 'Click only' },
							{ value: 'off', name: 'Look only' }
						]}
						onchange={(/** @type {any} */ val) => setScenePhysics({ play: { interaction: val } })}
					/>
					{/snippet}
				</PropRow>
				<!-- 31-towers P1: grab REACH, measured from the player's body (absent = no limit) -->
				<InsToggle
					id="physics-play-reach-on"
					checked={$scenePlay.reach != null}
					onchange={(e) => setScenePhysics({ play: { reach: e.currentTarget.checked ? 1.3 : null } })}
				>
					Limit grab reach
				</InsToggle>
				{#if $scenePlay.reach != null}
					<SliderRow
						id="physics-play-reach"
						label="Reach (m)"
						min={0.5}
						max={5}
						step={0.1}
						decimals={1}
						value={$scenePlay.reach}
						onchange={(v) => setScenePhysics({ play: { reach: v } })}
					/>
				{/if}
				<!-- 37 R24: flying in Play is OPT-IN per game (players walk unless the game allows it),
				     and a scene can remove it outright — over any module or Character Controller -->
				<PropRow label="Flying" valueBox={false} id="physics-play-flying-row"
					clip={{ kind: 'enum', options: FLY_CHOICES, get: () => flyChoiceOf($scenePlay), set: setFlyChoice, reset: 'off' }}>
					{#snippet control()}
						<Segmented
							id="physics-play-flying"
							label="Flying in Play"
							full
							options={FLY_CHOICES}
							value={flyChoiceOf($scenePlay)}
							onchange={setFlyChoice}
						/>
					{/snippet}
				</PropRow>
				<InsToggle
					id="physics-sim-on-play"
					checked={$scenePlay.simOnPlay}
					onchange={(e) => setScenePhysics({ play: { simOnPlay: e.currentTarget.checked } })}
				>
					Start the simulation when play mode opens
				</InsToggle>
				<!-- walker-feet-above-ground: walking with no Character Controller = the default walker (gravity, jump, steps);
				     on for every new scene; a scene saved before 1.96 is opened with it off (the eye-height pin) -->
				<InsToggle
					id="physics-play-walker"
					checked={$scenePlay.walker === true}
					onchange={(e) => setScenePhysics({ play: { walker: e.currentTarget.checked } })}
				>
					Walk with gravity, jumps and steps (no Character Controller needed)
				</InsToggle>
				<InsToggle
					id="physics-play-walk-stick"
					checked={$scenePlay.walkStick !== false}
					onchange={(e) => setScenePhysics({ play: { walkStick: e.currentTarget.checked } })}
				>
					Walk stick on touch screens
				</InsToggle>
				<InsToggle
					id="physics-play-world-sounds"
					checked={$scenePlay.worldSounds === true}
					onchange={(e) => setScenePhysics({ play: { worldSounds: e.currentTarget.checked } })}
				>
					Steps and hits make sounds
				</InsToggle>
				{#if $scenePlay.worldSounds === true}<Lazy load={() => import('./inspector/shapeSections.js').then((m) => ({ default: m.SceneSoundsSection }))} />{/if}
				<!-- 95 SM3: Share a moment for a PUBLISHED game's players (default off). In the editor
				     everyone in Play may share; a play link / embed / export only when this is on. -->
				<InsToggle
					id="physics-play-moments"
					checked={$scenePlay.moments === true}
					onchange={(e) => setScenePhysics({ play: { moments: e.currentTarget.checked ? true : null } })}
				>
					Players of the published game can share moments (the last 10 s)
				</InsToggle>
				<!-- 38 NOTES-38 #4 / #33: the "Playing · Press Esc to stop" banner — shown by default;
				     a game or an advanced scene hides it or says its own words (phone too: the
				     banner reads the same scene setting). A game's Menu · Esc button is not this. -->
				<PropRow label="Playing banner" valueBox={false} id="physics-play-banner-row"
					clip={{ kind: 'enum', options: BANNER_CHOICES, get: () => $scenePlay.banner?.mode ?? 'hint', set: setBannerMode, reset: 'hint' }}>
					{#snippet control()}
						<Segmented
							id="physics-play-banner"
							label="Playing banner"
							full
							options={BANNER_CHOICES}
							value={$scenePlay.banner?.mode ?? 'hint'}
							onchange={setBannerMode}
						/>
					{/snippet}
				</PropRow>
				{#if $scenePlay.banner?.mode === 'custom'}
					<PropRow label="Banner text" valueBox={false}>
						{#snippet control()}
						<input
							id="physics-play-banner-text"
							class="tp-field w-full"
							type="text"
							maxlength="80"
							placeholder="e.g. Find the three keys"
							value={$scenePlay.banner.text}
							onchange={(e) => setScenePhysics({ play: { banner: { mode: 'custom', text: e.currentTarget.value } } })}
						/>
						{/snippet}
					</PropRow>
				{/if}
				<!-- 30c: where desktop play starts — feet position + heading, shared scene data -->
				<PropRow label="Spawn point" valueBox={false}>
					{#snippet control()}
					<span id="physics-spawn-readout" class="text-[length:var(--fs-desc)] text-text-muted">{spawnText($scenePlay.spawn)}</span>
					{/snippet}
				</PropRow>
				<!-- play-start-choice: THIS DEVICE'S start choice beside the scene's (one store with the Play menu and Settings) -->
				<PropRow label="Play starts from" valueBox={false}>
					{#snippet control()}
					<span class="flex items-center gap-2">
						<PlayStartFrom id="play-start-from-scene" />
						<Badge tone="scope" text="Only you" />
					</span>
					{/snippet}
				</PropRow>
				<div class="flex flex-wrap gap-2">
					<UiButton id="physics-spawn-set" variant="outline" size="sm" title="Play starts at the point the view orbits around, facing the way the camera looks at it" onclick={setSpawnFromView}>Set to the view's focus</UiButton>
					{#if $scenePlay.spawn}
						<UiButton id="physics-spawn-clear" variant="ghost" size="sm" onclick={() => setScenePhysics({ play: { spawn: null } })}>Clear</UiButton>
					{/if}
				</div>
				<!-- roadmap 112 (1.98): the scene's START RULE (play.starts): how players are dealt onto the start points
				     (an object's right-click > Start point). One undo step a change; peers get it with the scene settings. -->
				<PropRow label="Start rule" valueBox={false} id="physics-play-starts-rule-row"
					clip={{ kind: 'enum', options: START_RULE_CHOICES, get: () => normalizeStarts($scenePlay.starts).rule, set: (/** @type {any} */ v) => setStarts({ rule: v }), reset: 'ring' }}>
					{#snippet control()}
						<Segmented
							id="physics-play-starts-rule"
							label="Start rule"
							full
							options={START_RULE_CHOICES}
							value={normalizeStarts($scenePlay.starts).rule}
							onchange={(/** @type {any} */ v) => setStarts({ rule: v })}
						/>
					{/snippet}
				</PropRow>
				{#if normalizeStarts($scenePlay.starts).rule === 'team'}
					<PropRow label="Teams" valueBox={false}>
						{#snippet control()}
						<ThemedSelect
							id="physics-play-starts-teams"
							class="flex-1"
							value={String(normalizeStarts($scenePlay.starts).teams)}
							items={TEAM_COUNT_CHOICES}
							onchange={(/** @type {any} */ v) => setStarts({ teams: Number(v) })}
						/>
						{/snippet}
					</PropRow>
				{/if}
				<InsToggle
					id="physics-play-starts-fall"
					checked={normalizeStarts($scenePlay.starts).fall != null}
					onchange={(e) => setStarts({ fall: e.currentTarget.checked ? FALL_DEPTH : null })}
				>
					A player who falls out of the world goes back to their start
				</InsToggle>
			</Section>

			<!-- 102b-arrange row 2: the scene's layers (a lazy chunk) -->
			<Section variant="panel" help="arrange/#layers" label="Layers" closed aliases={['Layer', 'Hide layer', 'Lock layer']}><Lazy load={() => import('./inspector/LayersSection.svelte')} /></Section>

			<Section variant="panel" help="levels-and-progress/#the-levels-table" label="Levels" closed aliases={['Level', 'Portals', 'Checkpoints', 'Loading screen', 'Keep across levels']} note={sectionNote('Levels')}><LevelsSection /></Section>

			<!-- 92 (GC1/GC2/GC5/GC8): title screen, pause, save slots, auto-admit (a lazy chunk) -->
			<Section variant="panel" label="Game menus" closed aliases={['Title screen', 'Start screen', 'Pause menu', 'Save slots', 'Auto-admit']}><Lazy load={() => import('./scene/GameMenusSection.svelte')} /></Section>

			<Section variant="panel" help="physics/" label="Physics" closed note={sectionNote('Physics')}>
				<!-- B4: ONE section, three labelled sub-blocks (the Snapping section's
					 internal grouping). Splitting it would break its collapse state, the
					 openSceneSection('Physics') deep link AND inspectorFilter, all three
					 of which key off the label. -->
				<p class="text-[length:var(--fs-badge)] uppercase tracking-wide text-text-faint">World</p>
				<!-- CL-A A6: shared scene gravity (replicated singleton, applies live) -->
				<SliderRow label="Gravity" min={-20} max={5} step={0.1} value={$sceneGravity} onchange={(v) => setSceneGravity(v)} />
				<FluidBudgetSetting /><!-- 36-fb S3: scene data, saved + replicated -->
				<SliderRow
					id="physics-timescale"
					label="Time scale"
					min={0.1}
					max={2}
					step={0.05}
					value={$scenePhysicsDefaults.timeScale}
					onchange={(v) => setScenePhysics({ timeScale: v })}
				/>
				{#if $scenePhysicsDefaults.timeScale > 1.5 && !$scenePhysicsDefaults.ccd}
					<p class="text-[length:var(--fs-badge)] italic text-warn-text">
						Above 1.5x bodies travel further per step. Turn Continuous collision on
						below, or fast objects can pass through thin things that move.
					</p>
				{/if}
				<div class="ui-row items-center gap-2">
					<button
						id="physics-gravity-reset"
						class="ui-chip"
						onclick={() => resetSceneGravity()}
					>
						Reset gravity ({DEFAULT_GRAVITY})
					</button>
				</div>
				<p class="text-[length:var(--fs-badge)] italic text-text-muted">
					Shared with everyone and applies to running simulations live.
				</p>

				<p class="mt-2 text-[length:var(--fs-badge)] uppercase tracking-wide text-text-faint">Ground &amp; bounds</p>
				<InsToggle
					id="physics-ground-enabled"
					checked={$scenePhysicsGround.enabled}
					onchange={(e) => setScenePhysics({ ground: { enabled: e.currentTarget.checked } })}
				>
					Ground plane
				</InsToggle>
				{#if $scenePhysicsGround.enabled}
					<DragRow
						id="physics-ground-height"
						label="Height"
						value={$scenePhysicsGround.height}
						step={0.1}
						min={-500}
						max={500}
						onchange={(/** @type {number} */ v) => setScenePhysics({ ground: { height: v } })}
					/>
					<SliderRow
						id="physics-ground-friction"
						label="Grip"
						min={0}
						max={2}
						step={0.05}
						value={$scenePhysicsGround.friction}
						onchange={(v) => setScenePhysics({ ground: { friction: v } })}
					/>
					<SliderRow
						id="physics-ground-restitution"
						label="Bounce"
						min={0}
						max={1}
						step={0.05}
						value={$scenePhysicsGround.restitution}
						onchange={(v) => setScenePhysics({ ground: { restitution: v } })}
					/>
				{:else}
					<p class="text-[length:var(--fs-badge)] italic text-text-muted">
						No floor: objects fall until they hit something you placed, then the
						out-of-bounds rule below.
					</p>
				{/if}
				<DragRow
					id="physics-bounds-limit"
					label="Out of bounds below Y"
					value={$scenePhysicsBounds.limit}
					step={1}
					min={-10000}
					max={0}
					onchange={(/** @type {number} */ v) => setScenePhysics({ bounds: { limit: v } })}
				/>
				<div class="ui-row items-center gap-2">
					<span class="w-24 shrink-0 text-xs text-text-2">Then</span>
					<ThemedSelect
						id="physics-bounds-action"
						class="flex-1"
						value={$scenePhysicsBounds.action}
						items={[
							{ value: 'respawn', name: 'Return to its start' },
							{ value: 'freeze', name: 'Freeze in place' },
							{ value: 'delete', name: 'Delete the object' }
						]}
						onchange={(/** @type {any} */ val) => setScenePhysics({ bounds: { action: val } })}
					/>
				</div>

				<p class="mt-2 text-[length:var(--fs-badge)] uppercase tracking-wide text-text-faint">Defaults (advanced)</p>
				<div class="ui-row items-center gap-2">
					<span class="w-24 shrink-0 text-xs text-text-2">Material</span>
					<ThemedSelect
						id="physics-scene-material"
						class="flex-1"
						value={sceneMaterialPreset}
						items={[
							{ value: '', name: 'Per object (rapier default)' },
							...Object.keys(PHYSICS_MATERIALS).map((key) => ({ value: key, name: key })),
							{ value: 'custom', name: 'Custom' }
						]}
						onchange={(/** @type {any} */ val) =>
							setScenePhysics({
								material:
									val === '' || val === 'custom'
										? { friction: null, restitution: null }
										: { ...materialPresets[val] }
							})}
					/>
				</div>
				<p class="text-[length:var(--fs-badge)] italic text-text-muted">
					Fills in friction and bounce for every object that does not set its own.
				</p>
				<SliderRow
					id="physics-damping-linear"
					label="Drag"
					min={0}
					max={5}
					step={0.05}
					value={$scenePhysicsDefaults.damping.linear}
					onchange={(v) => setScenePhysics({ damping: { linear: v } })}
				/>
				<SliderRow
					id="physics-damping-angular"
					label="Spin drag"
					min={0}
					max={5}
					step={0.05}
					value={$scenePhysicsDefaults.damping.angular}
					onchange={(v) => setScenePhysics({ damping: { angular: v } })}
				/>
				<InsToggle
					id="physics-ccd"
					checked={$scenePhysicsDefaults.ccd}
					onchange={(e) => setScenePhysics({ ccd: e.currentTarget.checked })}
				>
					Continuous collision (fast objects)
				</InsToggle>
				<p class="text-[length:var(--fs-badge)] italic text-text-muted">
					For fast objects against things that move; walls that stay put stop them anyway. Costs a
					little speed, and thrown objects turn it on for themselves.
				</p>
				<!-- C1: every object that gets a body at sim start; click = select -->
				{#if physicsRows.length === 0}
					<p class="text-xs text-text-muted">
						No objects have physics yet. Select an object and set its Physics mode to
						Dynamic (or wire a Mass node to an Object Selector in the node editor),
						then press ▶ / P to simulate.
					</p>
				{:else}
					<div id="physics-objects" class="flex max-h-48 flex-col gap-0.5 overflow-y-auto" use:minimalScroll>
						{#each physicsRows as row (row.uuid)}
							<button
								class={'flex items-center justify-between gap-2 rounded-sm px-2 py-1 text-left text-xs transition-colors ' +
									($selectedObject?.uuid === row.uuid
										? 'ins-chip-on'
										: '')}
								title="Click to select"
								onclick={() => selectObject(row.uuid)}
							>
								<span class="truncate">{row.name}</span>
								<!-- 36 U1: no fade on the selected row's accent fill (2.6:1 with it) -->
								<span class={'shrink-0 text-[length:var(--fs-badge)] ' + ($selectedObject?.uuid === row.uuid ? '' : 'opacity-75')}>
									{row.mode === 'dynamic'
										? 'dynamic · ' + row.mass + ' kg'
										: row.mode === 'static'
											? 'static'
											: 'collider only'}{row.flow ? ' · flow' : ''}
								</span>
							</button>
						{/each}
					</div>
				{/if}
				<button
					id="physics-enable-selection"
					class="ui-chip"
					onclick={() => enablePhysicsOnSelection()}
				>
					Enable physics on selection
				</button>
				<p class="text-[length:var(--fs-badge)] italic text-text-muted">
					Dynamic objects fall and collide while a simulation runs (▶ or P).
				</p>

				<!-- 24-A A2: the knock block (A1) — an open VR hand or a walking player hitting a
					 dynamic body. Inside the Physics section (the B4 rule: one section, labelled
					 sub-blocks), with a data-anchor so a toast can openSceneSection('Physics:Knock'). -->
				<p class="mt-2 text-[length:var(--fs-badge)] uppercase tracking-wide text-text-faint" data-anchor="Knock">Knock</p>
				<InsToggle
					id="physics-knock-enabled"
					checked={$sceneKnock.enabled}
					onchange={(e) => setScenePhysics({ knock: { enabled: e.currentTarget.checked } })}
				>
					Hands and players knock dynamic objects
				</InsToggle>
				{#if $sceneKnock.enabled}
					<SliderRow
						id="physics-knock-gain"
						label="Gain"
						min={0}
						max={5}
						step={0.05}
						value={$sceneKnock.gain}
						onchange={(v) => setScenePhysics({ knock: { gain: v } })}
					/>
					<SliderRow
						id="physics-knock-maxspeed"
						label="Max speed"
						min={0.5}
						max={20}
						step={0.5}
						decimals={1}
						value={$sceneKnock.maxSpeed}
						onchange={(v) => setScenePhysics({ knock: { maxSpeed: v } })}
					/>
					<SliderRow
						id="physics-knock-radius"
						label="Probe radius"
						min={0.02}
						max={1}
						step={0.01}
						value={$sceneKnock.radius}
						onchange={(v) => setScenePhysics({ knock: { radius: v } })}
					/>
					<SliderRow
						id="physics-knock-spin"
						label="Spin"
						min={0}
						max={2}
						step={0.05}
						value={$sceneKnock.spin}
						onchange={(v) => setScenePhysics({ knock: { spin: v } })}
					/>
				{/if}
				<p class="text-[length:var(--fs-badge)] italic text-text-muted">
					An open VR hand, or walking into an object on desktop, sends it off at the speed it
					was hit. Grip still grabs. Shared, and it needs a running simulation.
				</p>

			</Section>

			<Section variant="panel" help="audio/#scene-music" label="Music" closed note={sectionNote('Music')}>
				<p class="ui-section-label">Scene track (shared)</p>
				<!-- 38 NOTES-38 #24 (design page): the track and its Play/Stop on one row -->
				<div class="flex items-center gap-2">
				<!-- mac-keyboard-path (G5): the select had no name (axe select-name, critical): its label is the line above -->
				<select
					id="scene-music-track"
					aria-label="Scene track (shared)"
					class="ui-input min-w-0 flex-1"
					value={$music.hash ?? ''}
					onchange={(e) => {
						const hash = e.currentTarget.value || null;
						const item = $explorerItems.find((entry) => entry.hash === hash);
						setMusicTrack(hash, item?.name ?? '');
					}}
				>
					<option value="">— no music —</option>
					{#each $explorerItems.filter((item) => item.kind === 'audio') as item (item.id)}
						<option value={item.hash}>{item.name}</option>
					{/each}
					{#if $music.hash && !$explorerItems.some((item) => item.hash === $music.hash)}
						<option value={$music.hash}>{$music.name || 'shared track'} (fetching…)</option>
					{/if}
				</select>
					<button
						class="ui-chip shrink-0 {$music.playing ? 'ins-chip-on' : ''}"
						disabled={!$music.hash}
						onclick={() => setMusicPlaying(!$music.playing)}
					>
						{$music.playing ? '■ Stop' : '▶ Play'}
					</button>
				</div>
				{#if $musicBlocked && $music.playing}
					<span class="text-xs text-warn-text">click anywhere to enable audio</span>
				{/if}
				<SliderRow label="Shared volume" min={0} max={1} step={0.05} value={$music.volume} onchange={(v) => setMusicVolume(v)} />
				<p class="ui-section-label">This device</p>
				<SliderRow label="Local volume" min={0} max={1} step={0.05} value={$musicLocalVolume} onchange={(v) => musicLocalVolume.set(v)} />
				<InsToggle bind:checked={$musicMuted}>Mute music on this device</InsToggle>
				<p class="mt-1 text-xs text-text-muted">
					One background track for everyone, synced to the same moment. Volume is shared; the local trim + mute affect only you.
				</p>
			</Section>

			<!-- scene wind (replicated, saved with the sky) -->
			<SceneWindSection closed note={sectionNote('Wind')} />

			<!-- 46 P2: the scene's LOD distance (replicated) -->
			<SceneLodSection closed note={sectionNote('Level of detail')} />

			<!-- 36 F22 / S8: scene data, saved + replicated -->
			<Section variant="panel" label="Selection outline" closed aliases={['Advanced', 'Selection']} note={sectionNote('Selection outline')}><SelectionPassSetting /></Section>

			<h3 id="scene-group-device" class="ins-group-label">This device <span class="ins-group-who">· only you</span></h3>
			<!-- 42 I12 put Quality on TOP; 78-int PL17 makes it the first of This device -->
			<SceneQualitySection closed />
			<Section variant="panel" label="View" closed>
				<p class="ui-section-label">Viewport (this device)</p>
				{#if !$phoneShell && !$unfoldedPhone}
				<!-- 103 H11 (claude:9, Q6): one home per setting. Where the Preview pill shows, how this device
					 draws the scene lives in its menu, and this row points there; phones keep the chips. -->
				<button type="button" id="view-open-preview" class="mb-1 flex w-full items-center gap-2 rounded-[var(--radius-control,6px)] px-2 py-1.5 text-left hover:bg-surface-hover" title="Shaded, Shaded + AO, Wireframe and the Draw as modes live in the Preview menu (top right of the 3D view)" onclick={openPreviewMenu}>
					<Icon name="eye" size={16} aria-hidden="true" />
					<span class="flex-1">How this device draws the scene: <span class="text-accent underline">open Preview</span></span>
				</button>
				{:else}
				<div id="view-mode-switch" class="flex flex-wrap gap-1" role="group" aria-label="View mode" use:roving={PILLS}>
					{#each [['shaded', 'Shaded'], ['shaded-ao', 'Shaded + AO'], ['wireframe', 'Wireframe']] as [mode, label] (mode)}
						{@const aoTaken = mode === 'shaded-ao' && sceneProvidesAo($scenePost)}
						<button
							id={'view-mode-' + mode}
							aria-pressed={$viewMode === mode}
							class={'ui-chip ' +
								($viewMode === mode ? 'ins-chip-on' : '') +
								(aoTaken ? ' cursor-not-allowed opacity-40' : '')}
							disabled={aoTaken}
							title={aoTaken
								? 'This scene sets its own ambient occlusion, so your personal setting does not apply'
								: ''}
							onclick={() => viewMode.set(mode)}
						>
							{label}
						</button>
					{/each}
				</div>
				{/if}
				<p class="mb-1 text-xs text-text-muted">
					How YOUR viewport shades the scene. It is not shown to peers. The scene's own look
					(post-processing) renders for everyone regardless; switch it off below if you need to.
				</p>
				{#if sceneProvidesAo($scenePost)}
					<p class="mb-1 text-[length:var(--fs-badge)] text-text-muted">
						This scene sets its own ambient occlusion, so it is used instead of your personal
						setting.
					</p>
				{/if}
				<!-- B: ONE place for "the scene says X, but not on my screen". Layers 2 and 3
					 add a key here rather than each inventing their own checkbox and their own
					 "do my peers need to switch this on?" question. -->
				<p class="ui-section-label" data-anchor="Overrides">Overrides (this device)</p>
				{#each OVERRIDES as override (override.key)}
					<InsToggle
						id={'override-' + override.key}
						checked={$viewportOverrides[override.key] !== false}
						onchange={(e) => setRenderLayer(override.key, e.currentTarget.checked)}
					>
						{override.label}
					</InsToggle>
					<p class="mb-1 text-[length:var(--fs-badge)] italic text-text-muted">{override.hint}</p>
				{/each}
				<InsToggle bind:checked={$showLightHelpers}>Show light helpers</InsToggle>
				<InsToggle bind:checked={$showColliders}>Show colliders (this device)</InsToggle>
			</Section>

			<!-- 16-P4: everything about the VIEWPORT camera in one place (it used to be a
			     "Camera lens" sub-label buried in View): lens, clip planes, orbit feel,
			     framing shortcuts and the saved views. All LOCAL, never replicated —
			     except 36 L2's start-view hold, which is scene data (CameraHoldSetting). -->
			<Section variant="panel" label="Camera" closed>
				<div id="lens-presets" class="flex flex-wrap gap-1" role="group" aria-label="Lens" use:roving={PILLS}>
					{#each LENS_PRESETS as p (p.label)}
						<button
							class={'ui-chip ' +
								(Math.round($globalCamera?.fov ?? 0) === p.fov
									? 'ins-chip-on'
									: '')}
							aria-pressed={Math.round($globalCamera?.fov ?? 0) === p.fov}
							title={p.mm + 'mm equivalent · ' + p.fov + '° vertical FOV'}
							onclick={() => {
								if ($globalCamera) {
									$globalCamera.fov = p.fov;
									$globalCamera.updateProjectionMatrix();
								}
							}}
						>
							{p.label}
						</button>
					{/each}
				</div>
				<SliderRow
					label="Camera FOV"
					min={15}
					max={120}
					step={1}
					decimals={0}
					value={$globalCamera?.fov ?? 60}
					onchange={(v) => {
						$globalCamera.fov = v;
						$globalCamera.updateProjectionMatrix();
					}}
				/>
				<!-- 123: local per-device clip planes; far pairs with orbit zoom -->
				<SliderRow
					label="Near clip"
					min={0.01}
					max={2}
					step={0.01}
					decimals={2}
					value={$cameraNear}
					onchange={(v) => setCameraNear(v)}
				/>
				<!-- 78 PL21 (device lab PC-8): a PropRow like Near clip above it — the label in the label column (it sat
				     4 px right of the others) and the box in the value column (it sat in the middle one) -->
				<PropRow
					label="Far clip"
					id="camera-far"
					value={$cameraFar}
					decimals={0}
					min={10}
					step={5}
					snap={100}
					ariaLabel="Far clip"
					onchange={(v) => setCameraFar(v)}
				>
					{#snippet control()}<span class="text-[length:var(--fs-badge)] text-text-faint">grows to fit the scene</span>{/snippet}
				</PropRow>
				<p class="text-[length:var(--fs-badge)] italic text-text-muted">Clip planes are per-device (not shared).</p>
				<p class="ui-section-label">Orbit feel</p>
				<SliderRow
					label="Rotate speed"
					min={0.1}
					max={3}
					step={0.05}
					decimals={2}
					value={$orbitPrefs.rotateSpeed}
					onchange={(v) => setOrbitPrefs({ rotateSpeed: v })}
				/>
				<SliderRow
					label="Zoom speed"
					min={0.1}
					max={3}
					step={0.05}
					decimals={2}
					value={$orbitPrefs.zoomSpeed}
					onchange={(v) => setOrbitPrefs({ zoomSpeed: v })}
				/>
				<SliderRow
					label="Pan speed"
					min={0.1}
					max={3}
					step={0.05}
					decimals={2}
					value={$orbitPrefs.panSpeed}
					onchange={(v) => setOrbitPrefs({ panSpeed: v })}
				/>
				<InsToggle
					id="orbit-damping"
					checked={$orbitPrefs.damping}
					onchange={(/** @type {any} */ e) => setOrbitPrefs({ damping: e.currentTarget.checked })}
					>Smooth (damped) orbiting</InsToggle
				>
				<InsToggle
					id="orbit-invert"
					checked={$orbitPrefs.invertY}
					onchange={(/** @type {any} */ e) => setOrbitPrefs({ invertY: e.currentTarget.checked })}
					>Invert vertical orbit</InsToggle
				>
				<div class="ui-row items-center gap-2">
					<button id="camera-frame-scene" class="ui-chip" onclick={() => frameScene()}>
						Frame scene
					</button>
					<button id="camera-reset-view" class="ui-chip" onclick={() => resetView()}>
						Reset view
					</button>
					<button id="orbit-reset" class="ui-chip" onclick={() => resetOrbitPrefs()}>
						Reset feel
					</button>
				</div>
				<CameraHoldSetting /><!-- 36 L2: scene data, saved + replicated -->
				<SimOnLoadSetting /><!-- 36-fb-water F14: scene data, saved + replicated -->
				<p class="ui-section-label" data-anchor="Saved views">Saved views</p>
				<div class="ui-row items-center gap-2">
					<button id="bookmark-save" class="ui-chip" onclick={() => saveBookmark()}>
						Save current view
					</button>
					<span class="text-[length:var(--fs-badge)] text-text-faint">Shift+1..{SHORTCUT_SLOTS} recall the first {SHORTCUT_SLOTS}</span>
				</div>
				{#if $bookmarks.length === 0}
					<p class="text-xs text-text-muted">No saved views yet. Frame something you like, then Save current view.</p>
				{:else}
					<div id="bookmark-list" class="flex flex-col gap-1">
						{#each $bookmarks as bookmark, index (bookmark.id)}
							<div class="bookmark-row flex items-center gap-1">
								<span class="w-8 shrink-0 text-[length:var(--fs-badge)] text-text-faint">{index < SHORTCUT_SLOTS ? '⇧' + (index + 1) : ''}</span>
								<input
									class="ui-input min-w-0 flex-1 px-1 py-0.5 text-xs"
									aria-label="View name"
									value={bookmark.name}
									onchange={(/** @type {any} */ e) => renameBookmark(bookmark.id, e.currentTarget.value)}
								/>
								<button class={bmBtn} title="Recall this view" onclick={() => recallBookmark(index)}>
									<Icon name="eye" size={16} />
								</button>
								<button class={bmBtn} title="Overwrite with the current view" onclick={() => overwriteBookmark(bookmark.id)}>
									<Icon name="camera" size={16} />
								</button>
								<button class={bmBtn} title="Move up" aria-label="Move up" disabled={index === 0} onclick={() => moveBookmark(bookmark.id, -1)}>↑</button>
								<button
									class={bmBtn}
									title="Move down" aria-label="Move down"
									disabled={index === $bookmarks.length - 1}
									onclick={() => moveBookmark(bookmark.id, 1)}>↓</button
								>
								<button class="{bmBtn} text-warn-text" title="Delete this view" onclick={() => deleteBookmark(bookmark.id)}>
									<Icon name="trash-2" size={16} />
								</button>
							</div>
						{/each}
					</div>
					<p class="text-[length:var(--fs-badge)] italic text-text-muted">
						Each view stores its lens (FOV + clip planes) and restores it on recall.
					</p>
				{/if}
			</Section>

			<!-- 16-P3: grid + snapping are LOCAL view prefs (like the clip planes and
			     the render mode above) — peers each get their own. -->
			<Section variant="panel" help="camera/#the-grid" label="Grid" closed>
				<InsToggle
					id="grid-show"
					checked={!!$showGrid}
					onchange={() => {
						showGrid.update((v) => !v);
						if (safeStorage.getItem('showGrid')) safeStorage.removeItem('showGrid');
						else safeStorage.setItem('showGrid', 'false');
					}}>Show grid</InsToggle
				>
				<InsToggle
					id="grid-match-snap"
					checked={$gridSettings.matchSnapStep}
					onchange={(/** @type {any} */ e) => setGrid({ matchSnapStep: e.currentTarget.checked })}
				>
					Match snapping step ({$snapSettings.translate})
				</InsToggle>
				<SliderRow
					label="Cell size"
					min={0.05}
					max={10}
					step={0.05}
					decimals={2}
					value={effectiveCell($gridSettings, $snapSettings.translate)}
					onchange={(v) => setGrid({ cellSize: v, matchSnapStep: false })}
				/>
				<SliderRow
					label="Major every"
					min={2}
					max={20}
					step={1}
					decimals={0}
					value={$gridSettings.sectionEvery}
					onchange={(v) => setGrid({ sectionEvery: Math.round(v) })}
				/>
				<div class="ui-row items-center gap-2">
					<span class="w-20 shrink-0 text-xs text-text-muted">Colours</span>
					<!-- plain swatches: the full picker is overkill for two grid lines,
					     and v4 pickers must never take bind:hex (15-C) -->
					<input
						id="grid-cell-color"
						type="color"
						class="h-6 w-10 rounded-sm bg-transparent"
						aria-label="Grid cell colour"
						value={$gridSettings.cellColor}
						oninput={(/** @type {any} */ e) => setGrid({ cellColor: e.currentTarget.value })}
					/>
					<input
						id="grid-section-color"
						type="color"
						class="h-6 w-10 rounded-sm bg-transparent"
						aria-label="Grid major-line colour"
						value={$gridSettings.sectionColor}
						oninput={(/** @type {any} */ e) => setGrid({ sectionColor: e.currentTarget.value })}
					/>
					<span class="text-[length:var(--fs-badge)] text-text-faint">cell · major</span>
				</div>
				<div class="ui-row items-center gap-1" role="group" aria-label="Grid fade" use:roving={PILLS}>
					<span class="w-20 shrink-0 text-xs text-text-muted">Fade</span>
					{#each [['auto', 'Auto'], ['fixed', 'Fixed']] as [mode, label]}
						<button
							class={'ui-chip ' +
								($gridSettings.fadeMode === mode
									? 'ins-chip-on'
									: '')}
							aria-pressed={$gridSettings.fadeMode === mode}
							title={mode === 'auto' ? 'Fade scales with the camera distance' : 'A fixed fade radius'}
							onclick={() => setGrid({ fadeMode: mode })}>{label}</button
						>
					{/each}
				</div>
				{#if $gridSettings.fadeMode === 'fixed'}
					<SliderRow
						label="Fade radius"
						min={20}
						max={5000}
						step={10}
						decimals={0}
						value={$gridSettings.fadeDistance}
						onchange={(v) => setGrid({ fadeDistance: v })}
					/>
				{/if}
				<SliderRow
					label="Fade edge"
					min={0}
					max={4}
					step={0.1}
					decimals={1}
					value={$gridSettings.fadeStrength}
					onchange={(v) => setGrid({ fadeStrength: v })}
				/>
				<InsToggle
					id="grid-infinite"
					checked={$gridSettings.infinite}
					onchange={(/** @type {any} */ e) => setGrid({ infinite: e.currentTarget.checked })}
					>Infinite grid</InsToggle
				>
				{#if !$gridSettings.infinite}
					<SliderRow
						label="Extent"
						min={10}
						max={1000}
						step={10}
						decimals={0}
						value={$gridSettings.size}
						onchange={(v) => setGrid({ size: v })}
					/>
				{/if}
				<!-- 16-Q2: three-way follow. The old checkbox tracked your POSITION, which
				     is not what "follow the camera" should mean while you're looking
				     somewhere else; Look-at centres the grid under your gaze. -->
				<div id="grid-follow" class="ui-row items-center gap-1" role="group" aria-label="Grid follows" use:roving={PILLS}>
					<span class="w-20 shrink-0 text-xs text-text-muted">Follow</span>
					{#each [['off', 'Off'], ['lookat', 'Look-at'], ['camera', 'Camera']] as [mode, label]}
						<button
							class={'ui-chip ' +
								($gridSettings.follow === mode
									? 'ins-chip-on'
									: '')}
							aria-pressed={$gridSettings.follow === mode}
							title={mode === 'lookat'
								? 'Centre the grid under what you are looking at (horizontal only)'
								: mode === 'camera'
									? 'Centre the grid under the camera itself'
									: 'Keep the grid at the world origin'}
							onclick={() => setGrid({ follow: mode })}>{label}</button
						>
					{/each}
				</div>
				<InsToggle
					id="grid-axes"
					checked={$gridSettings.showAxes}
					onchange={(/** @type {any} */ e) => setGrid({ showAxes: e.currentTarget.checked })}
					>Show origin axes</InsToggle
				>
				<div class="ui-row items-center gap-2">
					<button id="grid-reset" class="ui-chip" onclick={() => resetGrid()}>
						Reset grid
					</button>
					<span class="text-[length:var(--fs-badge)] italic text-text-muted">Per-device (not shared).</span>
				</div>
			</Section>

			<Section variant="panel" help="snapping/" label="Snapping" closed>
				<InsToggle
					id="snap-enabled"
					checked={$snapEnabled}
					onchange={(/** @type {any} */ e) => snapEnabled.set(e.currentTarget.checked)}
					>Snap transforms to a grid</InsToggle
				>
				<div class="snap-row">
					<span class="text-xs text-text-muted">Position</span>
					<div class="snap-chips" role="group" aria-label="Position snap step" use:roving={PILLS}>
					{#each [0.1, 0.25, 0.5, 1] as step}
						<button
							class={'ui-chip ' +
								($snapSettings.translate === step
									? 'ins-chip-on'
									: '')}
							aria-pressed={$snapSettings.translate === step}
							onclick={() => snapSettings.update((s) => ({ ...s, translate: step }))}>{step}</button
						>
					{/each}
					</div>
					<div class="snap-field">
						<DragRow
							id="snap-translate"
							value={$snapSettings.translate}
							unit="length"
							decimals={2}
							min={0.01}
							step={0.005}
							snap={0.1}
							ariaLabel="translate snap step"
							onchange={(v) => snapSettings.update((s) => ({ ...s, translate: v || s.translate }))}
						/>
					</div>
				</div>
				<div class="snap-row">
					<span class="text-xs text-text-muted">Rotation</span>
					<div class="snap-chips" role="group" aria-label="Rotation snap step" use:roving={PILLS}>
					{#each [5, 15, 45, 90] as step}
						<button
							class={'ui-chip ' +
								($snapSettings.rotateDeg === step
									? 'ins-chip-on'
									: '')}
							aria-pressed={$snapSettings.rotateDeg === step}
							onclick={() => snapSettings.update((s) => ({ ...s, rotateDeg: step }))}>{step}°</button
						>
					{/each}
					</div>
					<div class="snap-field">
						<DragRow
							id="snap-rotate"
							value={$snapSettings.rotateDeg}
							unit="angleDeg"
							decimals={1}
							min={0.1}
							step={0.2}
							snap={5}
							ariaLabel="rotateDeg snap step"
							onchange={(v) => snapSettings.update((s) => ({ ...s, rotateDeg: v || s.rotateDeg }))}
						/>
					</div>
				</div>
				<div class="snap-row">
					<span class="text-xs text-text-muted">Scale</span>
					<div class="snap-chips" role="group" aria-label="Scale snap step" use:roving={PILLS}>
					{#each [0.05, 0.1, 0.25] as step}
						<button
							class={'ui-chip ' +
								($snapSettings.scale === step
									? 'ins-chip-on'
									: '')}
							aria-pressed={$snapSettings.scale === step}
							onclick={() => snapSettings.update((s) => ({ ...s, scale: step }))}>{step}</button
						>
					{/each}
					</div>
					<div class="snap-field">
						<DragRow
							id="snap-scale"
							value={$snapSettings.scale}
							decimals={2}
							min={0.01}
							step={0.005}
							snap={0.05}
							ariaLabel="scale snap step"
							onchange={(v) => snapSettings.update((s) => ({ ...s, scale: v || s.scale }))}
						/>
					</div>
				</div>
				<InsToggle
					id="snap-surface"
					checked={$surfaceSnap}
					onchange={(/** @type {any} */ e) => surfaceSnap.set(e.currentTarget.checked)}
					>Rest dragged objects on the surface below</InsToggle
				>
				<!-- 19-B: element snap targets. Same three-column grid as the steps
				     above (label | chips | number), so every control in the section
				     lines up on the same two edges. -->
				<div class="snap-group">
					<span class="ui-section-label">Snap to elements</span>
					<span class="snap-group-hint">beats the grid steps</span>
				</div>
				<!-- five peer toggles are a chip CLOUD, not presets: right-aligning them
				     in the numeric grid stranded the fifth chip alone against the right
				     edge. Own line, left-aligned, wrapping naturally. -->
				<div class="snap-sub">
					<span class="text-xs text-text-muted">Targets</span>
					<span class="snap-sub-hint">
						{activeTargetCount === 0 ? 'none, so element snap is idle' : `${activeTargetCount} on`}
					</span>
				</div>
				<div class="snap-cloud" role="group" aria-label="Snap to" use:roving={PILLS}>
					{#each elementTargets as target}
						<button
							id={'snap-target-' + target[0]}
							class={'ui-chip ' +
								(targetOn($snapTargets, target[0])
									? 'ins-chip-on'
									: '')}
							aria-pressed={targetOn($snapTargets, target[0])}
							onclick={() => toggleTarget(target[0])}
							>{target[1]}</button
						>
					{/each}
				</div>
				<div class="snap-row">
					<span class="text-xs text-text-muted">Radius</span>
					<div class="snap-chips" role="group" aria-label="Snap radius" use:roving={PILLS}>
						{#each [15, 25, 40] as preset}
							<button
								class={'ui-chip ' +
									($snapTargets.radiusPx === preset
										? 'ins-chip-on'
										: '')}
								aria-pressed={$snapTargets.radiusPx === preset}
								onclick={() => snapTargets.update((t) => ({ ...t, radiusPx: preset }))}
								>{preset}</button
							>
						{/each}
					</div>
					<div class="snap-field">
						<DragRow
							id="snap-radius"
							value={$snapTargets.radiusPx}
							decimals={0}
							min={5}
							max={60}
							step={1}
							ariaLabel="element snap radius (screen px)"
							onchange={(v) =>
								snapTargets.update((t) => ({
									...t,
									radiusPx: Math.min(60, Math.max(5, Math.round(v) || 25))
								}))}
						/>
					</div>
				</div>
				<!-- 19-B P4: align to the candidate normal (face/surface targets only) -->
				<InsToggle
					id="snap-align-normal"
					checked={$snapTargets.alignNormal}
					onchange={(/** @type {any} */ e) =>
						snapTargets.update((t) => ({ ...t, alignNormal: e.currentTarget.checked }))}
					>Rotate to the surface (align to normal)</InsToggle
				>
				<!-- Auto/Pivot are the MODE (two chips, so the numeric grid fits them);
				     picking is an ACTION that arms the next viewport click, so it gets a
				     full-width button of its own rather than a third, much wider chip -->
				<div class="snap-row">
					<span class="text-xs text-text-muted">Snap origin</span>
					<div class="snap-chips" role="group" aria-label="Snap origin" use:roving={PILLS}>
						<button
							id="snap-anchor-auto"
							class={'ui-chip ' +
								($snapTargets.anchorMode === 'auto' && $snapAnchor.mode !== 'picked'
									? 'ins-chip-on'
									: '')}
							aria-pressed={$snapTargets.anchorMode === 'auto' && $snapAnchor.mode !== 'picked'}
							title="Snap from the nearest point on the object's bounding box"
							onclick={() => {
								clearSnapAnchor();
								snapTargets.update((t) => ({ ...t, anchorMode: 'auto' }));
							}}>Auto</button
						>
						<button
							id="snap-anchor-pivot"
							class={'ui-chip ' +
								($snapTargets.anchorMode === 'pivot' && $snapAnchor.mode !== 'picked'
									? 'ins-chip-on'
									: '')}
							aria-pressed={$snapTargets.anchorMode === 'pivot' && $snapAnchor.mode !== 'picked'}
							title="Snap from the object's own origin"
							onclick={() => {
								clearSnapAnchor();
								snapTargets.update((t) => ({ ...t, anchorMode: 'pivot' }));
							}}>Pivot</button
						>
					</div>
				</div>
				<!-- ARMED is a state the VIEWPORT is in, not a selection: it changes what
				     the next click does, so it takes its own colour instead of the accent
				     every other active control uses. -->
				<button
					id="snap-anchor-pick"
					class={'snap-action ' + ($snapAnchorPicking ? 'snap-action-armed' : '')}
					aria-pressed={$snapAnchorPicking}
					title="Click a point on the selected object to snap from"
					onclick={() => ($snapAnchorPicking ? cancelSnapAnchorPick() : startSnapAnchorPick())}
				>
					<span aria-hidden="true">⌖</span>
					{$snapAnchorPicking ? 'Click a point on the object…' : 'Pick a point on the object'}
				</button>
				<!-- the anchor's STATE lives on its own line: crammed in beside the mode
				     chips it wrapped them onto a second row the moment it appeared -->
				{#if $snapAnchorPicking}
					<div class="snap-status snap-status-armed">
						<span class="snap-status-text">Selecting…</span>
						<!-- the button above already says what to do; this line carries what
						     it cannot — the way out that isn't a click -->
						<span class="snap-status-hint">Esc cancels</span>
						<button
							id="snap-anchor-cancel"
							class="ui-chip"
							aria-label="cancel picking the snap origin"
							title="Cancel (Esc)"
							onclick={() => cancelSnapAnchorPick()}>✕</button
						>
					</div>
				{:else if $snapAnchor.mode === 'picked'}
					<div class="snap-status snap-status-picked">
						<span class="snap-status-text">Picked ✓</span>
						<button
							id="snap-anchor-save-origin"
							class="ui-chip"
							title="Keep this point for good: it becomes the object's own origin. It is shared with peers, undoable, and survives selecting something else"
							onclick={() => saveSnapAnchorAsOrigin()}>Save as object origin</button
						>
						<button
							id="snap-anchor-clear"
							class="ui-chip"
							aria-label="clear the picked snap origin"
							title="Forget this point"
							onclick={() => clearSnapAnchor()}>✕</button
						>
					</div>
				{/if}
				<p class="text-[length:var(--fs-badge)] italic text-text-muted">
					A picked origin is local and lasts until you select something else. Save it to keep it.
				</p>
				<p class="text-[length:var(--fs-badge)] italic text-text-muted">
					Snapping is per-device; the same steps drive the viewport menu.
				</p>
			</Section>
		</div>
	{:else if $moduleSelection && !$selectedObjects.length}
		<!-- 30 P3: a Module content row (a PROXY, not an object): whose it is, and where it
		     is edited — never transform rows the module would overwrite on its next rebuild -->
		<InspectorHead badge="Module content" panel="properties" {popped} />
		<div id="module-content-card" class="mt-2 flex flex-col gap-2 rounded-sm border border-border p-2 text-xs text-text-2">
			<p class="text-sm font-semibold text-text">{$moduleSelection.label}</p>
			<p>Made by the <strong>{$moduleSelection.moduleName}</strong> module. Edit it with its toolbox or nodes.</p>
			{#if moduleToolbox}
				<button type="button" class="ui-button self-start" onclick={() => openModuleToolbox(moduleToolbox.id)}>Open {moduleToolbox.title}</button>
			{/if}
		</div>
	{:else if $selectedObject?.name !== undefined}
		<!-- 38 NOTES-38 #24 (design page): the header names WHAT is inspected — the object's own
		     name beside its kind badge; a set keeps the generic title -->
		<InspectorHead
			badge={multiCount ? `${multiCount} objects` : $selectedObject.type}
			filter
			placeholder={multiCount ? `${multiCount} objects` : $selectedObject.name || $selectedObject.type || 'Object'}
			panel="properties"
			{popped}
		/>

		{#if heldBy}
			<HeldBanner uuid={$selectedObject.uuid} holder={heldBy} />
		{/if}
		<div class="flex flex-col gap-3" class:ins-held={!!heldBy} use:heldReadOnly={!!heldBy}>
			{#if multiCount}
				<!-- 17-D1 follow-up: the panel edits the whole SET, so say so — and drop
				     the single-object identity fields entirely rather than let the
				     last-clicked object's name and id read like the target. Renaming or
				     re-grouping one member of a selection is what clicking that one
				     object is for. -->
				<div id="selection-multi-banner" class="ins-banner">
					<p class="text-xs font-semibold ins-accent-text">Editing {multiCount} objects</p>
					<p class="text-[length:var(--fs-badge)] text-text-muted">Every value below applies to all of them.</p>
				</div>
			{/if}
			{#if !multiCount}
			<div class="flex flex-col gap-1">
				<input
					id="name"
					title="Name"
					aria-label="Name"
					type="text"
					class="ui-input w-full"
					value={$selectedObject.name}
					onchange={(e) => {
						// 107b H1: one undo step, replicated (renameObject records it; an empty name keeps the old one)
						const name = e.currentTarget.value;
						if (!name) e.currentTarget.value = $selectedObject.name;
						else if ($objectsGroup?.getObjectByProperty('uuid', $selectedObject.uuid)) {
							renameObject($selectedObject.uuid, name);
							e.currentTarget.value = $selectedObject.name; // a refused name goes back
						}
						else {
							// not a scene object (no undo step for it): the old direct write
							$selectedObject.name = name;
							pokeScene();
							$peers?.send({ type: 'name', name, uuid: $selectedObject.uuid });
						}
						selectedObject.update((v) => v);
					}}
				/>
				<!-- 38 R11: the flowbite hover Tooltip "Name" is the input's own title now -->
<p id="uuid" class="truncate px-1 text-[length:var(--fs-badge)] text-text-faint" title={$selectedObject.uuid}>
					{$selectedObject.uuid}
				</p>
				<!-- 47-cc0: a CC0 download names where it came from (a placed Poly Haven model) -->
				<Cc0Credit id="inspector-cc0-source" source={$selectedObject?.userData?.source} />
				<div onclick={refreshGroups} role="presentation">
					{#key rerenderSelectGroup}
						<ThemedSelect
							id="select-group"
						clip={false}
							items={groups}
							placeholder="Move to group"
							onchange={(/** @type {any} */ val) => {
								const selected = groups.find((item) => item.value === val);
								moveObjectToGroup(
									$selectedObject.uuid,
									selected?.name === 'Level Up' ? 'up' : val
								);
								pokeScene();
								rerenderSelectGroup = !rerenderSelectGroup;
							}}
						/>
					{/key}
				</div>
			</div>
			{/if}

			<!-- 102 M3: a decal's look is its own section, first (where a model's source sits) -->
			{#if !multiCount && $selectedObject.userData?.decal}
				<!-- a lazy chunk: the boot never pays for decals -->
				<Lazy load={() => import('./inspector/DecalSection.svelte')} object={$selectedObject} />
			{/if}
			{#if !multiCount && isReplaceableModel($selectedObject) && !$selectedObject.userData?.decal}
				<!-- 59 T1/T2/T7a: Replace model… / Edit in Blender… / the watched file -->
				<ModelSourceSection object={$selectedObject} locked={!canEditObject($selectedObject)} />
			{/if}

						{#if $animatedObjects[$selectedObject.uuid]?.clips?.length}
				{@const anim = $animatedObjects[$selectedObject.uuid]}
				<Section variant="panel" label="Animation">
					<div id="animation-controls">
						<ThemedSelect
							class="mb-1"
							value={anim.clip}
							items={anim.clips.map((clip) => ({ value: clip, name: clip }))}
							onchange={(/** @type {any} */ val) =>
								setAnimationState($selectedObject.uuid, { clip: val })}
						/>
						<div class="flex items-center gap-2">
							<UiButton
								variant="secondary"
								size="sm"
								onclick={() => setAnimationState($selectedObject.uuid, { playing: !anim.playing })}
							>
								{anim.playing ? '❚❚ Pause' : '▶ Play'}
							</UiButton>
							<span class="text-xs text-text-muted">speed {anim.speed.toFixed(1)}×</span>
							<input
								type="range"
								class="flex-1 accent-accent"
								min="0.1"
								max="3"
								step="0.1"
								value={anim.speed}
								oninput={(e) => setAnimationState($selectedObject.uuid, { speed: +e.currentTarget.value })}
							/>
						</div>
						<p class="pt-1 text-[length:var(--fs-badge)] italic text-text-muted">
							Clips run on the synced clock, so peers see the same pose.
						</p>
					</div>
				</Section>
			{/if}
			<!-- 57: a rigged model's humanoid map, applied clips, licence -->
			{#if ($animatedObjects[$selectedObject.uuid] && restRowsOf($selectedObject.uuid).length) || ($sceneRevision >= 0 && vrmExpressionNames($selectedObject.uuid).length)}
				<CharacterSection object={$selectedObject} />
			{/if}
			<!-- 102 M7: constraints + IK on any object or bone (lazy: its own chunk) -->
			{#if $selectedObject?.uuid && !multiCount && !$selectedObject.userData?.isHelper}
				<Lazy load={() => import('./inspector/ConstraintsSection.svelte')} object={$selectedObject} />
			{/if}

			<!-- 16-P5: a camera OBJECT is a marker mesh carrying userData.camera. All
			     writes go through setCameraFor (props history + objectparams +
			     viz/preview poke) — the setPhysicsFor precedent. -->
			{#if isCameraObject($selectedObject)}
				{@const cam = cameraSpec($selectedObject)}
				<Section variant="panel" label="Camera">
					<div class="ui-row items-center gap-1" role="group" aria-label="Camera kind" use:roving={PILLS}>
						<span class="w-20 shrink-0 text-xs text-text-muted">Kind</span>
						{#each [['perspective', 'Perspective'], ['orthographic', 'Orthographic']] as [kind, label]}
							<button
								class={'ui-chip ' + (cam.kind === kind ? 'ins-chip-on' : '')}
								aria-pressed={cam.kind === kind}
								onclick={() => setCameraFor($selectedObject.uuid, { kind })}>{label}</button
							>
						{/each}
					</div>
					{#if cam.kind === 'perspective'}
						<SliderRow
							label="FOV"
							min={10}
							max={140}
							step={1}
							decimals={0}
							value={cam.fov}
							onchange={(v) => setCameraFor($selectedObject.uuid, { fov: v })}
						/>
						<!-- 2.11: its own angle for a player holding a phone upright in Play; 0 = the same -->
						<SliderRow
							label="Upright FOV"
							min={0}
							max={140}
							step={1}
							decimals={0}
							value={cam.uprightFov}
							onchange={(v) => setCameraFor($selectedObject.uuid, { uprightFov: v })}
						/>
					{:else}
						<SliderRow
							label="Size"
							min={0.5}
							max={50}
							step={0.5}
							decimals={1}
							value={cam.orthoSize}
							onchange={(v) => setCameraFor($selectedObject.uuid, { orthoSize: v })}
						/>
					{/if}
					<SliderRow
						label="Near"
						min={0.01}
						max={5}
						step={0.01}
						decimals={2}
						value={cam.near}
						onchange={(v) => setCameraFor($selectedObject.uuid, { near: v })}
					/>
					<div class="ui-row items-center gap-2">
						<span class="w-20 shrink-0 text-xs text-text-muted">Far</span>
						<div class="w-24 shrink-0">
							<DragRow
								id="camera-object-far"
								value={cam.far}
								decimals={0}
								min={1}
								step={5}
								snap={50}
								ariaLabel="Far plane"
								onchange={(v) => setCameraFor($selectedObject.uuid, { far: v || cam.far })}
							/>
						</div>
					</div>
					<div class="ui-row items-center gap-1" role="group" aria-label="Framing" use:roving={PILLS}>
						<span class="w-20 shrink-0 text-xs text-text-muted">Framing</span>
						{#each ASPECTS as aspect}
							<button
								class={'ui-chip ' + (cam.aspect === aspect ? 'ins-chip-on' : '')}
								aria-pressed={cam.aspect === aspect}
								onclick={() => setCameraFor($selectedObject.uuid, { aspect })}>{aspect}</button
							>
						{/each}
					</div>
					<InsToggle
						id="camera-guide"
						checked={cam.guide}
						onchange={(/** @type {any} */ e) => setCameraFor($selectedObject.uuid, { guide: e.currentTarget.checked })}
						>Letterbox guide while previewing</InsToggle
					>
					<div class="ui-row flex-wrap items-center gap-2">
						<button
							id="camera-preview"
							class={'ui-chip ' +
								($cameraPreview?.uuid === $selectedObject.uuid
									? 'ins-chip-on'
									: '')}
							title="Render the scene through this camera (exit from the banner)"
							onclick={() =>
								$cameraPreview?.uuid === $selectedObject.uuid
									? stopCameraPreview()
									: startCameraPreview($selectedObject.uuid)}
							>{$cameraPreview?.uuid === $selectedObject.uuid ? 'Previewing' : 'Preview'}</button
						>
						<button
							id="camera-film"
							class="ui-chip"
							title="Film mode: look through this camera full screen, move it with the phone (or the mouse) and record shots into the Timeline"
							onclick={() => import('$lib/film/filmState').then((m) => m.openFilm($selectedObject.uuid))}>Film</button
						>
						<button
							id="camera-from-view"
							class="ui-chip"
							title="Move this camera to your current viewpoint (and take its FOV)"
							onclick={() => setCameraFromView($selectedObject.uuid)}>Set from view</button
						>
						<button
							id="camera-align-view"
							class="ui-chip"
							title="Fly YOUR view to look through this camera (stays your camera)"
							onclick={() => alignViewToCamera($selectedObject.uuid)}>Align view</button
						>
					</div>
					<!-- 16-Q4: Capture is a SHOT, not a view change — its own row, with an icon -->
					<div class="ui-row items-center gap-2">
						<button
							id="camera-capture"
							class="ui-chip inline-flex items-center gap-1"
							title="Render one frame through this camera and download it as a PNG"
							onclick={() => captureThroughCamera($selectedObject.uuid)}
						>
							<Icon name="camera" size={16} />Capture
						</button>
						<span class="text-[length:var(--fs-badge)] text-text-faint">saves a PNG at the framing aspect</span>
					</div>
					<InsToggle
						id="camera-pip"
						checked={cam.pip !== false}
						onchange={(/** @type {any} */ e) => setCameraFor($selectedObject.uuid, { pip: e.currentTarget.checked })}
						>Preview window while selected</InsToggle
					>
					<InsToggle
						id="camera-frustums"
						checked={$showCameraFrustums}
						onchange={(/** @type {any} */ e) => showCameraFrustums.set(e.currentTarget.checked)}
						>Show camera frustums (this device)</InsToggle
					>
					<p class="text-[length:var(--fs-badge)] italic text-text-muted">
						The camera itself is shared; previewing and the frustum lines are yours alone.
					</p>
				</Section>
				<!-- 77 L1: the camera's film look (DOF, focus target, letterbox) -->
				<!-- boot-diet-195: lazy, fetched the first time the Inspector shows a camera (one file, no CSS of its own) -->
				<Lazy load={() => import('./inspector/FilmLookSection.svelte')} object={$selectedObject} />
			{/if}
			<!-- 36 U9: a kit piece still loading — its file, its progress, Retry / Replace / Remove -->
			{#if !multiCount && isLoadingStubOf($selectedObject, $objectsGroup)}
				<Section variant="panel" label="Loading">
					<LoadStatePanel object={$selectedObject} />
				</Section>
			{/if}
			<!-- 38 NOTES-38 #24 (design page): a transform is shared, and its section says so -->
			<Section variant="panel" label="Transform" badge="Shared" clip={{ count: () => insTargets.length, pasteAll: pasteTransformToAll }}>
				{#if multiCount}
					<!-- 17-D1 follow-up: for a SET these rows drive the selection's origin
					     (the gizmo's pivot), so every axis has one real value instead of a
					     dash, and typing moves the group rigidly. -->
					<div class="mb-1 flex items-center justify-between gap-2">
						<span class="text-[length:var(--fs-badge)] text-text-muted">
							{$pivotOnly ? 'Moving the origin only' : `Moves all ${multiCount} together`}
						</span>
						<div class="flex items-center gap-1">
							<UiButton
								id="origin-mode"
								size="sm"
								variant={$pivotOnly ? 'primary' : 'outline'}
								onclick={() => pivotOnly.update((v) => !v)}
							>
								{$pivotOnly ? 'Done' : 'Move origin'}
							</UiButton>
							<UiButton id="origin-reset" size="sm" variant="outline" onclick={() => resetPivotOrigin()}>
								Centre
							</UiButton>
						</div>
					</div>
					<!-- 24-E3: the PIVOT POINT of the set — Blender's list minus the 3D cursor
					     (the snap anchor plays that role). A hand-placed origin overrides any mode. -->
					<div class="mb-1 grid grid-cols-[3.2rem_1fr] items-center gap-1">
						<span class="text-[length:var(--fs-badge)] text-text-muted">Pivot</span>
						<ThemedSelect
							id="pivot-mode"
							items={[
								{ value: 'median', name: 'Median point' },
								{ value: 'active', name: 'Active object' },
								{ value: 'parent', name: pivotParentAvailable() ? 'Parent origin' : 'Parent origin (no common parent)' },
								{ value: 'individual', name: 'Individual origins' }
							]}
							bind:value={$pivotMode} />
					</div>
				{/if}
				<!-- 38 R5: the transform rows are PropRows — a fixed label column and the three
				     axis fields as its control; every field is the same DragRow as before -->
				<div class="ins-transform">
					<PropRow label={multiCount ? 'Origin' : 'Position'} valueBox={false} clip={xformClip('position')} animate={animateThis(XYZ_CHANNELS.position)}>
					{#snippet control()}
					<div id="inspector-position" class="ins-axes">
						<DragRow label="X" accent="ins-axis-x" step={0.02} unit="length"
							value={multiCount ? ($pivotPose?.pos?.[0] ?? 0) : $selectedObject.position.x}
							onchange={(v) => setTransform('position', 'x', v)} />
						<DragRow label="Y" accent="ins-axis-y" step={0.02} unit="length"
							value={multiCount ? ($pivotPose?.pos?.[1] ?? 0) : $selectedObject.position.y}
							onchange={(v) => setTransform('position', 'y', v)} />
						<DragRow label="Z" accent="ins-axis-z" step={0.02} unit="length"
							value={multiCount ? ($pivotPose?.pos?.[2] ?? 0) : $selectedObject.position.z}
							onchange={(v) => setTransform('position', 'z', v)} />
					</div>
					{/snippet}
					</PropRow>
					{#if !isLight && !$pivotOnly}
						<PropRow label="Rotation" valueBox={false} clip={xformClip('rotation')} animate={animateThis(XYZ_CHANNELS.rotation)}>
						{#snippet control()}
						<div id="inspector-rotation" class="ins-axes">
							<DragRow label="X" accent="ins-axis-x" step={0.01} snap={RAD_SNAP} unit="angle"
								value={multiCount ? ($pivotPose?.rot?.[0] ?? 0) : $selectedObject.rotation.x}
								onchange={(v) => setTransform('rotation', 'x', v)} />
							<DragRow label="Y" accent="ins-axis-y" step={0.01} snap={RAD_SNAP} unit="angle"
								value={multiCount ? ($pivotPose?.rot?.[1] ?? 0) : $selectedObject.rotation.y}
								onchange={(v) => setTransform('rotation', 'y', v)} />
							<DragRow label="Z" accent="ins-axis-z" step={0.01} snap={RAD_SNAP} unit="angle"
								value={multiCount ? ($pivotPose?.rot?.[2] ?? 0) : $selectedObject.rotation.z}
								onchange={(v) => setTransform('rotation', 'z', v)} />
						</div>
						{/snippet}
						</PropRow>
						<PropRow label="Scale" valueBox={false} clip={xformClip('scale')} animate={animateThis(XYZ_CHANNELS.scale)}>
						{#snippet control()}
						<div id="inspector-scale" class="ins-axes">
							<DragRow label="X" accent="ins-axis-x" step={0.01} snap={0.1}
								value={multiCount ? ($pivotPose?.scale?.[0] ?? 1) : $selectedObject.scale.x}
								onchange={(v) => setTransform('scale', 'x', v)} />
							<DragRow label="Y" accent="ins-axis-y" step={0.01} snap={0.1}
								value={multiCount ? ($pivotPose?.scale?.[1] ?? 1) : $selectedObject.scale.y}
								onchange={(v) => setTransform('scale', 'y', v)} />
							<DragRow label="Z" accent="ins-axis-z" step={0.01} snap={0.1}
								value={multiCount ? ($pivotPose?.scale?.[2] ?? 1) : $selectedObject.scale.z}
								onchange={(v) => setTransform('scale', 'z', v)} />
						</div>
						{/snippet}
						</PropRow>
					{/if}
				</div>
				<!-- THE GIZMO'S ORIENTATION: which axes the handles draw and drag on. This person's, for the
				     session; the typed rows above keep meaning what they mean (only the handles turn). -->
				<div id="gizmo-orientation" class="mt-1 rounded-sm border border-border p-1.5">
					<div class="mb-1 flex items-center justify-between gap-2">
						<span id="gizmo-orientation-label" class="text-[length:var(--fs-badge)] text-text-2">Gizmo orientation</span>
						<span class="text-[length:var(--fs-badge)] text-text-faint">Only you, this session</span>
					</div>
					<Segmented
						id="gizmo-orient"
						labelledby="gizmo-orientation-label"
						full
						options={[
							{ value: 'world', label: 'World', title: 'The world axes' },
							{ value: 'local', label: 'Local', title: multiCount ? 'The axes of the object selected last' : "The object's own axes" },
							{ value: 'face', label: 'Face', title: 'The frame of a face you pick, on this or another object' },
							{ value: 'custom', label: 'Custom', title: 'A frame you turn yourself, without moving anything' }
						]}
						value={$gizmoOrientation}
						onchange={(v) => chooseOrientation(/** @type {any} */ (v))} />
					{#if $gizmoOrientation === 'face'}
						<div class="mt-1 flex items-center justify-between gap-2">
							<span id="gizmo-face-name" class="min-w-0 truncate text-[length:var(--fs-badge)] text-text-muted">
								{$gizmoFacePicking ? 'Click a face on any object…' : $gizmoFace ? 'A face of ' + $gizmoFace.name : 'No face picked yet: the world axes'}
							</span>
							<UiButton
								id="gizmo-face-pick"
								size="sm"
								variant={$gizmoFacePicking ? 'primary' : 'outline'}
								onclick={() => ($gizmoFacePicking ? cancelGizmoFacePick() : startGizmoFacePick())}
							>
								{$gizmoFacePicking ? 'Cancel' : $gizmoFace ? 'Pick another' : 'Pick a face'}
							</UiButton>
						</div>
					{:else if $gizmoOrientation === 'custom'}
						{@const frameAngles = customEuler($gizmoCustom)}
						<div class="ins-transform mt-1">
							<PropRow label="Frame" valueBox={false}>
							{#snippet control()}
							<div id="gizmo-custom-angles" class="ins-axes">
								<DragRow label="X" accent="ins-axis-x" step={0.01} snap={RAD_SNAP} unit="angle" value={frameAngles[0]}
									onchange={(v) => setCustomEuler([v, frameAngles[1], frameAngles[2]])} />
								<DragRow label="Y" accent="ins-axis-y" step={0.01} snap={RAD_SNAP} unit="angle" value={frameAngles[1]}
									onchange={(v) => setCustomEuler([frameAngles[0], v, frameAngles[2]])} />
								<DragRow label="Z" accent="ins-axis-z" step={0.01} snap={RAD_SNAP} unit="angle" value={frameAngles[2]}
									onchange={(v) => setCustomEuler([frameAngles[0], frameAngles[1], v])} />
							</div>
							{/snippet}
							</PropRow>
						</div>
						<div class="mt-1 flex flex-wrap items-center gap-1">
							<UiButton id="gizmo-frame-turn" size="sm" variant={$gizmoFrameTurning ? 'primary' : 'outline'} onclick={() => toggleFrameTurning()}>
								{$gizmoFrameTurning ? 'Done' : 'Turn the gizmo'}
							</UiButton>
							<UiButton id="gizmo-frame-reset" size="sm" variant="outline" onclick={() => resetCustomFrame()}>Reset</UiButton>
							{#if $gizmoFrameTurning}
								<span class="text-[length:var(--fs-badge)] ins-accent-text">Drag a ring: the gizmo turns, nothing moves.</span>
							{/if}
						</div>
					{/if}
					{#if $gizmoScaleNote}
						<p id="gizmo-scale-note" class="mt-1 text-[length:var(--fs-badge)] text-text-muted">
							Only the even resize is offered in this frame. {$gizmoScaleNote}. Local puts the resize handles on the object's own axes.
						</p>
					{/if}
					<p class="mt-1 text-[length:var(--fs-badge)] text-text-faint">Only the handles turn. The typed values above keep their meaning.</p>
				</div>
				{#if originTarget}
					<!-- 17-D: this object's OWN origin (userData.origin). Moving it does not
					     move the mesh — it moves the point rotate/scale happen around, which
					     is what makes hinges, lids and wheels possible. Saved per object, so
					     switching selections brings each one's origin back. -->
					<div id="object-origin" class="mt-1 rounded-sm border border-border p-1.5">
						<div class="mb-1 flex items-center justify-between gap-2">
							<span class="text-[length:var(--fs-badge)] text-text-2">
								Origin {originSet ? '' : '(default)'}
							</span>
							<div class="flex items-center gap-1">
								<UiButton
									id="origin-mode-single"
									size="sm"
									variant={$pivotOnly ? 'primary' : 'outline'}
									onclick={() => {
										pivotOnly.update((v) => !v);
										reseatPivot(); // the gizmo has to exist to drag the origin
									}}
								>
									{$pivotOnly ? 'Done' : 'Move origin'}
								</UiButton>
								<UiButton id="origin-clear" size="sm" variant="outline" onclick={clearOrigin}>
									Reset
								</UiButton>
							</div>
						</div>
						<div class="ins-transform">
							<PropRow label="World" valueBox={false} clip={originClip}>
							{#snippet control()}
							<div id="inspector-origin" class="ins-axes">
								<DragRow label="X" accent="ins-axis-x" step={0.02} unit="length" value={originPos[0]}
									onchange={(v) => setOriginAxis('x', v)} />
								<DragRow label="Y" accent="ins-axis-y" step={0.02} unit="length" value={originPos[1]}
									onchange={(v) => setOriginAxis('y', v)} />
								<DragRow label="Z" accent="ins-axis-z" step={0.02} unit="length" value={originPos[2]}
									onchange={(v) => setOriginAxis('z', v)} />
							</div>
							{/snippet}
							</PropRow>
						</div>
						<div class="mt-1 flex flex-wrap gap-1">
							{#if !isLight}
								<!-- 24-E1: a light has no geometry to measure — World 0 and the rows are its presets -->
								<UiButton id="origin-bottom" size="sm" variant="outline" onclick={() => applyOriginPreset('bottom')}>
									Bottom
								</UiButton>
								<UiButton id="origin-center" size="sm" variant="outline" onclick={() => applyOriginPreset('center')}>
									Centre
								</UiButton>
								<UiButton id="origin-median" size="sm" variant="outline" onclick={() => applyOriginPreset('median')}>
									Median
								</UiButton>
							{/if}
							<UiButton id="origin-world" size="sm" variant="outline" onclick={() => applyOriginPreset('world')}>
								World 0
							</UiButton>
							{#if isGroup}
								<UiButton id="origin-children" size="sm" variant="outline" onclick={() => applyOriginPreset('children')}>
									Children
								</UiButton>
							{/if}
							{#if isLight}
								<span class="self-center text-[length:var(--fs-badge)] text-text-faint">A light with an origin orbits it under Rotate.</span>
							{:else if editingThis}
								<UiButton id="origin-hinge" size="sm" variant="primary" onclick={originFromSelection}>
									Set origin here{$vertexSelectionSize > 1 ? ` (${$vertexSelectionSize} verts)` : ''}
								</UiButton>
							{:else}
								<UiButton id="origin-pick" size="sm" variant="outline" onclick={pickOriginFromMesh}>
									Pick from mesh…
								</UiButton>
							{/if}
						</div>
						{#if editingThis}
							<p class="mt-1 text-[length:var(--fs-badge)] ins-accent-text">
								Click a vertex, then {keyText('ctrl')}-click both ends of an edge to hinge on it, then press Set
								origin here.
							</p>
						{/if}
						<p class="mt-1 text-[length:var(--fs-badge)] text-text-faint">
							{#if $pivotOnly}
								Drag the gizmo (or type above) to place the origin. The mesh stays put. Grid and
								surface snapping apply. Press Done to transform around it.
							{:else}
								Bottom puts the pivot on the footprint so the object sits on the ground. Spin and
								Orbit flow nodes turn around this point. That is how you hinge a door.
							{/if}
						</p>
					</div>
				{/if}
				<p class="text-[length:var(--fs-badge)] text-text-faint">
					{#if multiCount && $pivotOnly}
						Re-place the origin, then press Done to rotate or scale the selection around it. The
						origin is a local editing aid. Peers keep their own.
					{:else if multiCount}
						Rotation and scale are per-gesture handles: they turn the whole set around the origin,
						then reset for the next move.
					{:else}
						Drag to scrub. Shift is fine, {keyText('Ctrl')} snap, click to type.
					{/if}
				</p>
			</Section>

			<!-- 47 M2: align / distribute / drop to ground over the set (its own file) -->
			{#if multiCount}
				<ArrangeSection count={multiCount} />
			{/if}

			<!-- 102b-arrange row 2: Tidy (layer, select similar, rename many, randomise) — a lazy chunk -->
			{#if $selectedObjects?.length}
				<Lazy load={() => import('./inspector/TidySection.svelte')} />
			{/if}

			{#if !isLight}
				<Section variant="panel" label="Object" clip={{ count: () => insTargets.length, fans: true }}>
					<PropRow label="Render order" labelFor="inspector-render-order" valueBox={false}>
					{#snippet control()}
						<div class="ins-axes ins-solo">
							<DragRow
								id="inspector-render-order"
								value={$selectedObject.renderOrder}
								mixed={mixed((o) => o.renderOrder)}
								decimals={0}
								step={0.2}
								snap={5}
								ariaLabel="Render order"
								onchange={(v) => setRenderOrder(Math.round(v) || 0)}
							/>
						</div>
					{/snippet}
					</PropRow>
					<InsToggle
						id="inspector-frustum-culled"
						checked={allOf((o) => o.frustumCulled)}
						indeterminate={mixed((o) => o.frustumCulled)}
						onchange={(/** @type {any} */ e) => setFlag('frustumCulled', e.target.checked)}
					>
						Frustum culled
					</InsToggle>
					<p class="text-[length:var(--fs-badge)] text-text-faint">Higher render order draws later (over other objects). Disable culling for objects that vanish at screen edges.</p>
					<!-- 30 P2: a wall, a ceiling or a glass case can stand aside for the editor's
					     click — it picks the next opaque thing behind (click again to cycle back) -->
					<InsToggle
						id="inspector-pick-through"
						checked={pickThroughAll}
						indeterminate={mixed((o) => o.userData?.pick === 'through')}
						onchange={(/** @type {any} */ e) => {
							const on = e.target.checked;
							fan('Click-through', (/** @type {any} */ object) => setPickThrough(object.uuid, on));
							selectedObject.update((v) => v);
						}}
					>
						Click-through in the viewport
					</InsToggle>
				</Section>
			{/if}

			{#if !isLight && !multiCount && $selectedObject?.uuid}
				<!-- 33 (K6): the object's LOD GROUP — levels, transitions, Force LOD, edit a level -->
				<Section variant="panel" help="lod/" label="LOD">
					<Lazy load={import.meta.env.SSR ? notOnServer : () => import('./LodGroupPanel.svelte')} uuid={$selectedObject.uuid} />
				</Section>
			{/if}

			{#if !isLight && !multiCount && $selectedObject?.uuid}
				<!-- 36-water: make any object water (a tank, a pool, an ocean) or a bubble emitter -->
				<Section variant="panel" label="Water">
					<Lazy load={import.meta.env.SSR ? notOnServer : () => import('../water/WaterPanel.svelte')} uuid={$selectedObject.uuid} />
				</Section>
			{/if}

			{#if !isLight && !multiCount && scatterHostOk($selectedObject, $objectsGroup)}
				<!-- 51-surface E2: "Add scatter" on ANY mesh, right after the Water section's Add bubble /
				     pour emitter rows; instances live in the object's own frame (a Terrain keeps its
				     Scatter section beside Terrain paint) -->
				<ScatterSection object={$selectedObject} />
			{/if}

			{#if !isLight && !multiCount && $selectedObject?.uuid && $selectedObject?.isObject3D && !$selectedObject.userData?.decal && !$selectedObject.userData?.splat}
				<!-- 102b-arrange row 1: Array (102-int-2: not on a decal or splat carrier, which has no mesh of its own) (a lazy chunk — nothing here is paid at boot) -->
				<Lazy load={() => import('./inspector/ArraySection.svelte')} object={$selectedObject} />
			{/if}

			{#if !isLight && !multiCount && $selectedObject?.uuid && $selectedObject?.isObject3D && !$selectedObject.userData?.decal && !$selectedObject.userData?.splat}
				<!-- 111 deform-ui: Deform (a lattice of control points, presets, forms; lazy, nothing paid at boot) -->
				<Lazy load={() => import('./inspector/shapeSections.js').then((m) => ({ default: m.DeformSection }))} object={$selectedObject} />
			{/if}

			{#if devPrimary}
				<Section variant="panel" label="Device">
					<!-- 23-B4: the device's declared params, fanned over the selection; presets and
						 the mixer live in the Music toolbox, which the link below opens on the primary -->
					{#if devTargets.length > 1}
						<p id="device-multi-note" class="text-[length:var(--fs-badge)] italic text-text-muted">
							Applies to {devTargets.length} selected devices.
						</p>
					{/if}
					<p class="text-[length:var(--fs-badge)] uppercase tracking-wide text-text-faint">
						{deviceSpec(devPrimary.userData.device.kind)?.label ?? devPrimary.userData.device.kind}
					</p>
					{#if !devParams.length}
						<p class="text-[length:var(--fs-badge)] italic text-text-muted">This device has no settings.</p>
					{/if}
					{#each devParams as p (p.key)}
						{#if p.kind === 'select'}
							<div class="ui-row items-center gap-2">
								<span class="w-24 shrink-0 text-xs text-text-muted">{p.label ?? p.key}</span>
								<ThemedSelect
									id={'device-param-' + p.key}
									items={[...(devMixed(p.key) ? [{ value: '', name: '—' }] : []), ...(p.options ?? []).map((/** @type {any} */ opt) => ({ value: String(opt.value), name: String(opt.label ?? opt.value) }))]}
									value={devMixed(p.key) ? '' : String(devValue(p.key) ?? p.default ?? '')}
									onchange={(/** @type {any} */ v) => { if (v !== '') devWrite(p.key, v); }}
								/>
							</div>
						{:else if p.kind === 'toggle'}
							<InsToggle
								id={'device-param-' + p.key}
								checked={!!devValue(p.key)}
								onchange={(/** @type {any} */ e) => devWrite(p.key, e.target.checked)}
							>
								{p.label ?? p.key}{devMixed(p.key) ? ' (mixed)' : ''}
							</InsToggle>
						{:else}
							<DragRow
								id={'device-param-' + p.key}
								label={p.label ?? p.key}
								value={Number(devValue(p.key) ?? p.default ?? 0)}
								min={p.min}
								max={p.max}
								scale={p.scale}
								step={(Number(p.max ?? 1) - Number(p.min ?? 0)) / 240}
								snap={p.step ?? 0.01}
								decimals={p.step && p.step >= 1 ? 0 : 2}
								mixed={devMixed(p.key)}
								onchange={(/** @type {number} */ v) => devChange(p, v)}
								onscrubstart={() => devScrubStart(p.key)}
								onscrubend={() => devScrubEnd(p.key)}
							/>
						{/if}
					{/each}
					<div class="ui-row items-center gap-2">
						<button id="device-open-toolbox" class="ui-button-quiet" onclick={() => openMusicToolboxOnPrimary()}>
							Open in Music toolbox
						</button>
						{#if typeof deviceSpec(devPrimary.userData.device.kind)?.onNote === 'function'}
							<!-- 75 MU2: a device that plays notes can play a clip -->
							<button id="device-open-pianoroll" class="ui-button-quiet" onclick={() => openPianoRollOn(devPrimary.uuid)}>
								Piano roll
							</button>
						{/if}
					</div>
					<p class="text-[length:var(--fs-badge)] text-text-faint">Presets and the mixer live in the Music toolbox.</p>
				</Section>
			{/if}

			{#if geoParams && geoSpec}
				<Section variant="panel" label="Geometry">
					<p class="px-1 text-[length:var(--fs-badge)] uppercase tracking-wider text-text-faint">
						{geoParams.gtype}{geoTargets.length > 1 ? ` · ${geoTargets.length} objects` : ''}
					</p>
					{#if geoOtherTypes.length}
						<p id="geometry-mixed-note" class="rounded-sm bg-surface-inset px-2 py-1 text-[length:var(--fs-badge)] text-text-2">
							Only the {geoTargets.length} {geoParams.gtype} object{geoTargets.length === 1 ? '' : 's'}
							in this selection change: {geoOtherTypes.join(', ')}
							{geoOtherTypes.length === 1 ? 'has' : 'have'} different parameters.
						</p>
					{/if}
					{#if meshEditedLock}
						<!-- 164: once the mesh is edited, the parametric controls are LOCKED
						     (changing one rebuilds the primitive + discards the edits) -->
						<p id="geometry-locked" class="rounded-sm bg-surface-inset px-2 py-1 text-[length:var(--fs-badge)] text-warn-text">
							Mesh edited. Geometry parameters are locked (changing them would rebuild the shape and discard your edits).
						</p>
						{#if $selectedObject.userData?.terrain}
							<!-- 21-C1: the sculpt handoff is a ONE-WAY DOOR, and a one-way door needs a
							     handle on the far side. A sculpt stroke commits meshgeo, which stamps
							     faceEdited and locks these rows on purpose — silently discarding a sculpt
							     because someone nudged the seed is the bug that lock prevents. So the way
							     back is ASKED FOR (the switchMaterialType REFUSES precedent), and it is
							     one undoable geometry rebuild. -->
							<UiButton
								id="terrain-regenerate"
								size="sm"
								variant="outline"
								onclick={() => regenerateTerrain()}>Regenerate (discards the sculpt)</UiButton
							>
						{/if}
					{:else}
						{#snippet geoSlider(/** @type {any} */ spec, /** @type {string | undefined} */ rowId)}
							<SliderRow
								id={rowId}
								label={spec.label}
								min={spec.min ?? 0}
								max={spec.max ?? 10}
								step={spec.kind === 'int' ? 1 : spec.step ?? 0.05}
								decimals={spec.kind === 'int' ? 0 : 2}
								value={Number(geoParams.params[spec.key] ?? spec.def)}
								mixed={geoMixed(spec.key, spec.def)}
								onchange={(v) => editGeometry(spec.key, spec.kind === 'int' ? Math.round(v) : v)}
							/>
						{/snippet}
						<div id="inspector-geometry" class="flex flex-col gap-1">
							<!-- 37 R3: a row whose `show` says it does not apply (a door width on a wall
							     with no doors) is hidden, not disabled -->
							{#each geoSpec.params.filter((p) => !p.show || p.show(geoParams.params)) as spec (spec.key)}
								{#if spec.kind === 'bool'}
									<InsToggle
										checked={!!geoParams.params[spec.key]}
										onchange={(/** @type {any} */ e) => editGeometry(spec.key, e.target.checked)}
									>
										{spec.label}
									</InsToggle>
								{:else if spec.kind === 'choice'}
									<!-- 21-C1: a param whose value is one of a NAMED set (a terrain's edge
									     profile). Chips rather than a ThemedSelect: three short words fit, and
									     a select cannot shrink below its longest option. -->
									<div class="ui-row items-center gap-2">
										<span class="w-20 shrink-0 text-xs text-text-muted">{spec.label}</span>
										<div class="flex flex-wrap gap-1" role="group" aria-label={spec.label} use:roving={PILLS}>
											{#each spec.options ?? [] as option (option)}
												<button
													id={`geo-choice-${spec.key}-${option}`}
													class={'ui-chip ' +
														(String(geoParams.params[spec.key] ?? spec.def) === option
															? 'ins-chip-on'
															: '')}
													aria-pressed={String(geoParams.params[spec.key] ?? spec.def) === option}
													onclick={() => editGeometry(spec.key, option)}>{option}</button
												>
											{/each}
										</div>
									</div>
								{:else if spec.optional}
									<!-- 102b-papercuts: an optional row (a Box's corner radius) carries its own id and tooltip -->
									<div title={spec.title ?? spec.label}>{@render geoSlider(spec, 'geo-' + spec.key)}</div>
								{:else}
									{@render geoSlider(spec, undefined)}
								{/if}
							{/each}
							{#if geoParams.gtype === 'Vector' && !multiCount}
								<!-- 64-extrude: the text object's Bake, for a shape (the menu's Shape ▸ Bake to mesh… too) -->
								<UiButton
									id="vector-bake"
									size="sm"
									variant="outline"
									onclick={() => import('$lib/vector/vectorActions.js').then((m) => m.confirmBakeVector($selectedObject.uuid))}>Bake to mesh…</UiButton
								>
							{/if}
						</div>
					{/if}
				</Section>
			{:else if roundOffer && !multiCount}
				<!-- 102b-papercuts: a BAKED rounded box (a mesh of vertices that is exactly one) is OFFERED as a Box
				     with a corner radius. Never automatic: the shape stays the same, the file gets smaller and the
				     Geometry rows come back. One undo step. -->
				<Lazy load={() => import('./RoundedBoxOffer.svelte')} offer={roundOffer} uuid={$selectedObject.uuid} onconverted={() => geoTick++} />
			{/if}

			{#if $sceneRevision >= 0 && !multiCount && isSubdivisible($selectedObject) && !$selectedObject.userData?.sprite && !$selectedObject.userData?.splat && !$selectedObject.userData?.terrain}
				{@const sd = subdivOf($selectedObject)}
				{@const shown = $subdivDisplay[$selectedObject.uuid]}
				<!-- fw-mesh-features stage 1: Subdivision is a PROPERTY (the geometry stays the cage); Apply makes it real
				     geometry in one undo step. The words say when this device draws a lower level than the stored one. -->
				<Section variant="panel" label="Subdivision" aliases={['Subdivide', 'Smooth surface', 'Catmull-Clark']}>
					<div class="ui-row items-center gap-2">
						<span class="w-20 shrink-0 text-xs text-text-muted">Levels</span>
						<div id="subdiv-levels" class="flex flex-wrap gap-1" role="group" aria-label="Subdivision levels" use:roving={PILLS}>
							{#each Array.from({ length: SUBDIV_MAX_LEVELS + 1 }, (_, i) => i) as lv (lv)}
								<button
									id={`subdiv-level-${lv}`}
									class={'ui-chip ' + ((sd?.levels ?? 0) === lv ? 'ins-chip-on' : '')}
									aria-pressed={(sd?.levels ?? 0) === lv}
									title={lv === 0 ? 'Off: the cage only' : `Draw the smooth surface ${lv} level${lv === 1 ? '' : 's'} deep`}
									onclick={() => setSubdivision($selectedObject.uuid, lv ? { levels: lv, uv: sd?.uv ?? 'linear' } : null)}>{lv === 0 ? 'Off' : lv}</button
								>
							{/each}
						</div>
					</div>
					{#if sd}
						<InsToggle
							id="subdiv-uv-smooth"
							checked={sd.uv === 'smooth'}
							onchange={(/** @type {any} */ e) => setSubdivision($selectedObject.uuid, { levels: sd.levels, uv: e.target.checked ? 'smooth' : 'linear' })}
						>
							Smooth UVs
						</InsToggle>
						<InsToggle
							id="subdiv-cage-only"
							checked={$subdivCageOnly}
							title="While editing this mesh, draw the cage instead of the smooth surface (this device only)"
							onchange={(/** @type {any} */ e) => subdivCageOnly.set(!!e.target.checked)}
						>
							Cage only while editing
						</InsToggle>
						{#if shown && shown.shown < shown.levels}
							<p id="subdiv-held" class="rounded-sm bg-surface-inset px-2 py-1 text-[length:var(--fs-badge)] text-warn-text">
								{shown.why ? shown.why.charAt(0).toUpperCase() + shown.why.slice(1) : `Showing level ${shown.shown} on this device`}
							</p>
						{/if}
						<UiButton
							id="subdiv-apply"
							size="sm"
							variant="outline"
							title="Make the smooth surface real geometry (one undo step)"
							onclick={async () => {
								const r = await applySubdivision($selectedObject.uuid);
								if (!r.ok) showToast(r.error);
							}}>Apply</UiButton
						>
					{/if}
				</Section>
				<!-- modifier-stack (1.96): Mirror / Bevel / Solidify, a lazy chunk -->
				<Lazy load={() => import('./inspector/ModifiersSection.svelte')} object={$selectedObject} />
			{/if}

			{#if geoParams?.gtype === 'Vector' && !meshEditedLock && !multiCount}
				<!-- 64-vector: a vector shape's colours and Edit points (its numeric rows are the Geometry section's); a lazy chunk -->
				<Lazy load={() => import('./inspector/VectorSection.svelte')} object={$selectedObject} />
			{/if}

			{#if $selectedObject?.userData?.terrain && !multiCount}
				<!-- 47 T1/T2: terrain paint layers + scatter sets -->
				<TerrainPaintSection object={$selectedObject} />
			{/if}

			{#if $selectedObject?.userData?.sectionCut && !multiCount}
				<!-- section-cut: On / Flip side / players may slide it -->
				<SectionCutSection object={$selectedObject} />
			{/if}

			{#if $selectedObject?.userData?.measure?.points && !multiCount}
				<!-- 48 B2: a measurement item's numbers + Edit points -->
				<MeasureSection object={$selectedObject} />
			{/if}

			{#if insTargets.length}
				<!-- 102b-flows: the tags an Object Selector set to By tag finds (union over a multi-select) -->
				<Lazy load={() => import('./inspector/TagsSection.svelte')} objects={insTargets} />
			{/if}

			{#if isGroup}
				<Section variant="panel" label="Group">
					<p class="px-1 text-xs text-text-muted">
						{$selectedObject.children.length} direct child{$selectedObject.children.length === 1 ? '' : 'ren'},
						{countTree($selectedObject)} object{countTree($selectedObject) === 1 ? '' : 's'} in total.
					</p>
				</Section>
			{/if}

			{#if isLight}
				<Section variant="panel" label="Light" clip={{ count: () => lightTargets.length, fans: true }}>
					{#if lightTargets.length > 1}
						<p id="light-multi-note" class="text-[length:var(--fs-badge)] italic text-text-muted">
							Applies to {lightTargets.length} selected lights{lightMixed((l) => l.color?.getHex?.()) ? '. Their colours differ, and picking one sets all' : ''}.
						</p>
					{/if}
					<FieldClip clip={colorClip('Color', () => color, (hex) => { color = hex; setLights((light) => light.color.set(hex), (light) => !!light.color); })}>
					<ColorPicker
						isAlpha={false}
						isTextInput={true}
						textInputModes={['hex', 'rgb', 'hsv']}
						isDialog={false}
						components={{ ...ChromeVariant, wrapper: CustomWrapper }}
						isOpen={true}
						sliderDirection="horizontal"
						--picker-indicator-size="20px"
						--cp-bg-color="var(--surface-1)"
						--cp-border-color="var(--border)"
						--cp-input-color="var(--surface-inset)"
						--cp-text-color="var(--text)"
						--picker-height="70px"
						--picker-width="50px"
						--slider-width="10px"
						hex={color}
						onInput={(/** @type {any} */ c) => {
							if (sameHex(c.hex, color)) return; // mount echo, not an edit
							color = c.hex;
							setLights((light) => light.color.set(c.hex), (light) => !!light.color);
						}}
					/>
					</FieldClip>
					{#if $selectedObject.type === 'HemisphereLight'}
						<p class="ui-section-label">Ground color</p>
						<FieldClip clip={colorClip('Ground color', () => groundColor, (hex) => { groundColor = hex; setLights((light) => light.groundColor.set(hex), (light) => !!light.groundColor); })}>
						<ColorPicker
							isAlpha={false}
							isTextInput={true}
							textInputModes={['hex', 'rgb', 'hsv']}
							isDialog={false}
							components={{ ...ChromeVariant, wrapper: CustomWrapper }}
							isOpen={true}
							sliderDirection="horizontal"
							--picker-indicator-size="20px"
							--cp-bg-color="var(--surface-1)"
							--cp-border-color="var(--border)"
							--cp-input-color="var(--surface-inset)"
							--cp-text-color="var(--text)"
							--picker-height="70px"
							--picker-width="50px"
							--slider-width="10px"
							hex={groundColor}
							onInput={(/** @type {any} */ c) => {
								if (sameHex(c.hex, groundColor)) return; // mount echo, not an edit
								groundColor = c.hex;
								setLights((light) => light.groundColor.set(c.hex), (light) => !!light.groundColor);
							}}
						/>
						</FieldClip>
					{/if}
					<PropRow label="Intensity" valueBox={false}>
					{#snippet control()}
						<div id="inspector-intensity" class="ins-axes ins-solo">
							<DragRow step={0.02} min={0} snap={0.5} ariaLabel="Intensity" animate={animateThis(['light.intensity'])}
								value={$selectedObject.intensity}
								mixed={lightMixed((l) => l.intensity)}
								onchange={(v) => setLights((light) => (light.intensity = v))}
								onrelative={(f) => setLights((light) => (light.intensity = f(light.intensity)))} />
						</div>
					{/snippet}
					</PropRow>
					{#each LIGHT_PARAMS[$selectedObject.type] ?? [] as spec (spec.key)}
						<SliderRow
							label={spec.label}
							min={spec.min ?? 0}
							max={spec.max ?? 10}
							step={spec.step ?? 0.05}
							value={Number($selectedObject[spec.key] ?? 0)}
							mixed={mixed((l) => l[spec.key], lightTargets.filter((l) => typeof l[spec.key] === 'number'))}
							onchange={(v) => setLights((light) => (light[spec.key] = v), (light) => typeof light[spec.key] === 'number')}
							onrelative={(f) => setLights((light) => (light[spec.key] = f(light[spec.key])), (light) => typeof light[spec.key] === 'number')} />
					{/each}

					{#if aimsByRotation}
						<!-- 24-E1: rotation drives direction; this is a one-shot lookAt that WRITES
						     the rotation (replicates as the ordinary `move`). A directional light
						     has no point and no distance under this model — the rows are the
						     point one helper length along its forward. -->
						<div class="flex items-center justify-between gap-2">
							<p class="ui-section-label">Aim at</p>
							<UiButton
								id="light-aim-pick"
								size="sm"
								variant={$lightAimPicking === $selectedObject.uuid ? 'primary' : 'outline'}
								title="Click a surface in the viewport to aim the light at it"
								onclick={pickAim}>
								{$lightAimPicking === $selectedObject.uuid ? 'Picking… (Esc)' : 'Pick in viewport'}
							</UiButton>
						</div>
						<div id="inspector-light-aim" class="ins-axes">
							{#each ['X', 'Y', 'Z'] as axis, index (axis)}
								<DragRow
									label={axis}
									accent={['ins-axis-x', 'ins-axis-y', 'ins-axis-z'][index]}
									step={0.05}
									unit="length"
									value={aimPoint[index]}
									onchange={(v) => setAimAxis(index, v)} />
							{/each}
						</div>
						<p class="text-[length:var(--fs-badge)] text-text-faint">
							Rotating the light (gizmo or the rotation rows) aims it too. Shadows follow.
							{#if $selectedObject.isDirectionalLight}
								A directional light has a direction, not a distance. The helper's line length is Settings ▸ Scene.
							{/if}
						</p>
					{/if}

					{#if SHADOW_TYPES.includes($selectedObject.type)}
						<p class="ui-section-label">Shadow</p>
						<InsToggle
							id="light-cast-shadow"
							checked={allOf((l) => l.castShadow, lightTargets)}
							indeterminate={lightMixed((l) => !!l.castShadow)}
							onchange={(/** @type {any} */ e) => {
								const on = e.currentTarget.checked;
								setLights((light) => switchShadow(light, on), (light) => !!light.shadow);
							}}
						>
							Cast Shadow
						</InsToggle>
						<div class="ui-row">
							<span class="w-20 shrink-0 text-xs text-text-muted">Map size</span>
							<ThemedSelect
								class="flex-1"
								items={SHADOW_SIZES.map((size) => ({ value: size, name: size + ' px' }))}
								value={$selectedObject.userData.shadowMapSize ?? $selectedObject.shadow.mapSize.x}
								mixed={lightMixed((l) => l.userData.shadowMapSize ?? l.shadow?.mapSize?.x)}
								onchange={(/** @type {any} */ val) => setLights((light) => setShadowMapSize(light, +val), (light) => !!light.shadow)}
							/>
						</div>
						{#if cappedShadowSize($selectedObject.userData.shadowMapSize ?? $selectedObject.shadow.mapSize.x) < ($selectedObject.userData.shadowMapSize ?? $selectedObject.shadow.mapSize.x)}
							<p class="text-[length:var(--fs-badge)] italic text-text-muted">Capped by Settings ▸ Shadow quality on this machine.</p>
						{/if}
						<SliderRow label="Bias" min={-0.01} max={0.01} step={0.0005} decimals={4}
							value={$selectedObject.shadow.bias}
							mixed={lightMixed((l) => l.shadow?.bias)}
							onchange={(v) => setLights((light) => (light.shadow.bias = v), (light) => !!light.shadow)} />
						<SliderRow label="Softness" min={0} max={10} step={0.1} decimals={1}
							value={ownSoftness($selectedObject.shadow)}
							mixed={lightMixed((l) => ownSoftness(l.shadow))}
							onchange={(v) => setLights((light) => setOwnSoftness(light.shadow, v), (light) => !!light.shadow)} />
						{#if $environment.shadowLevel && ['soft', 'far'].includes(drawnSceneShadowLevel())}
							<p id="light-softness-note" class="text-[length:var(--fs-badge)] italic text-text-muted">Shows on Basic. Soft and Far set their own softness.</p>
						{/if}
					{/if}
					<InsToggle
						id="light-visible"
						checked={allOf((l) => l.visible, lightTargets)}
						indeterminate={lightMixed((l) => l.visible)}
						onchange={(/** @type {any} */ e) => {
							const on = e.currentTarget.checked;
							setLights((light) => switchVisible(light, on));
						}}
					>
						Visible
					</InsToggle>
					{#if $selectedObject.type === 'RectAreaLight'}
						<p class="text-[length:var(--fs-badge)] italic text-text-muted">
							Rect area lights only affect Standard/Physical materials and cast no shadows.
						</p>
					{/if}
				</Section>
			{/if}

			<!-- 64 D2: a text's carrier draws nothing — its look is the Text section's -->
			<!-- 102 M3: nor does a decal's — its look is the Decal section's -->
			<!-- 102: a splat's material is its invisible hit box -->
			{#if material && !$selectedObject.userData?.textPath && !$selectedObject.userData?.decal && !$selectedObject.userData?.splat}
				<Section variant="panel" label="Material" clip={{ count: () => matTargets.length, fans: true }} menu={materialSectionMenu}>
					<!-- 105-slots: a SLOT LIST on top when the object has 2+ slots; every row below edits the ACTIVE slot -->
					{#if primaryMulti}
						{#if slotOthers}
							<p id="material-slot-note" class="text-[length:var(--fs-badge)] italic text-text-muted">
								Edits the active slot of this object only. The other {slotOthers} selected
								{slotOthers === 1 ? 'object is' : 'objects are'} not changed.
							</p>
						{/if}
						<Lazy load={() => import('./SlotList.svelte')} object={$selectedObject} idPrefix="ins-slot" onswitch={openSlotSwitch} onselectfaces={selectSlotFaces} onassign={assignFacesToSlot} canAssign={pickedFaces > 0} />
						{#if slotSwitch}
							<Lazy load={() => import('./SlotSwitch.svelte')} object={$selectedObject} index={slotSwitch.index} x={slotSwitch.x} y={slotSwitch.y} onclose={() => (slotSwitch = null)} />
						{/if}
					{/if}
					{#if matCount}
						<p id="material-multi-note" class="text-[length:var(--fs-badge)] italic text-text-muted">
							Applies to {matCount} selected objects.
						</p>
					{/if}
					<InsToggle
						id="inspector-visible"
						checked={allOf((o) => o.visible)}
						indeterminate={mixed((o) => o.visible)}
						onchange={(/** @type {any} */ e) => setFlag('visible', e.currentTarget.checked)}
					>
						Visible
					</InsToggle>

					<!-- SH5: a shader graph OWNS this material, so say so and offer the two things
					     that make sense here. The editors below are hidden rather than disabled:
					     they would write to the clone the compile installed, and the next
					     recompile would throw the edit away. -->
					{#if shaderDriven.length}
						<div id="material-shader-note" class="shader-driven">
							<p class="shader-driven-text">
								{allShaderDriven
									? shaderDriven.length > 1
										? `A shader graph drives all ${shaderDriven.length} selected materials.`
										: activeSlotId
											? drivenByAllSlots
												? 'The shader of all slots drives this slot.'
												: 'A shader graph drives this slot.'
											: 'A shader graph drives this material.'
									: `A shader graph drives ${shaderDriven.length} of ${matTargets.length} selected materials, so edits below skip those.`}
							</p>
							<div class="shader-driven-actions">
								<button
									id="material-open-shader"
									class="ui-button-quiet"
									onclick={() => openShaderEditor()}
								>
									Open in Shader editor
								</button>
								{#if canBake}
									<button
										id="material-bake-shader"
										class="ui-button-quiet"
										disabled={baking}
										title={'Draw this shader into the texture, so the look stays after Detach. ' + BAKE_LIMITS}
										onclick={bakeShader}
									>
										{baking ? 'Baking…' : 'Bake to texture'}
									</button>
								{/if}
								{#if shaderOwn.length}
									<button
										id="material-detach-shader"
										class="ui-button-quiet"
										title={activeSlotId
											? drivenByAllSlots
												? 'Remove the shader of all slots and put every slot back on its own material'
												: 'Remove this slot’s shader and put it back on its own material'
											: 'Remove the graph and put these objects back on their own material'}
										onclick={detachShader}
									>
										{drivenByAllSlots ? 'Detach all slots' : 'Detach'}
									</button>
								{:else}
									<!-- driven by the SCENE default: there is no per-object graph to
									     remove, and restoring the base would not stick -->
									<span class="shader-driven-text">Inherited from the scene shader.</span>
								{/if}
							</div>
						</div>
					{/if}
					{#if meshBake}
						<div id="material-bake-mesh-row" class="shader-driven-actions">
							<button
								id="material-bake-mesh"
								class="ui-button-quiet"
								title={(meshBake.source
									? 'Bake the detail of ' + (meshBake.source.name || 'the other selected mesh') + ' into this object\'s normal and AO maps. '
									: 'Bake this object\'s ambient occlusion into its AO map. Select a detailed mesh too to bake its normals. ') + MESH_BAKE_LIMITS}
								onclick={bakeFromMesh}
							>
								{meshBaking >= 0
									? 'Baking ' + Math.round(meshBaking * 100) + ' % (click to cancel)'
									: meshBake.source
										? 'Bake detail from ' + (meshBake.source.name || 'selected mesh')
										: 'Bake AO'}
							</button>
						</div>
					{/if}

					<!-- D2: a SHARED material is one material on several objects, so an edit below
					     changes all of them — for everyone. Said here rather than left to be
					     discovered, and with the way out beside it (the `shader-driven` notice's
					     shape, one concern over). -->
					{#if singleShared}
						<div id="material-slot-shared-note" class="shader-driven">
							<p class="shader-driven-text">
								This material is shared with {singleShared} other slot{singleShared === 1 ? '' : 's'}. Editing it here
								changes {singleShared === 1 ? 'that one' : 'them'} too, for everyone.
							</p>
							<div class="shader-driven-actions">
								<button id="material-make-unique" class="ui-button-quiet" title="Give this object its own copy of the material" onclick={makeSingleUnique}>
									Make unique
								</button>
							</div>
						</div>
					{/if}
					{#if sharedWith.length}
						<div id="material-shared-note" class="shader-driven">
							<p class="shader-driven-text">
								This material is shared with {sharedWith.length}
								other object{sharedWith.length === 1 ? '' : 's'}. Editing it here changes
								{sharedWith.length === 1 ? 'that one' : 'them'} too, for everyone.
							</p>
							<div class="shader-driven-actions">
								<button
									id="material-unlink"
									class="ui-button-quiet"
									title="Give this object its own copy of the material and stop sharing"
									onclick={unlinkSharedMaterial}
								>
									Unlink
								</button>
							</div>
						</div>
					{/if}

					{#if !allShaderDriven}
					<MaterialPresetsRow {material} count={matCount} fan={fanMat} primaryUuid={$selectedObject?.uuid ?? ''} slot={primaryMulti ? activeSlot : 0} />
					<Cc0Credit id="inspector-cc0-material" source={material?.userData?.cc0Source} />
					<ThemedSelect
						id="select-material"
						items={materials}
						value={material.type}
						mixed={matMixed((o) => matOf(o).type)}
						onchange={(/** @type {any} */ val) => {
							// switches type but keeps color/texture/opacity, locally and on peers
							fanMat('Material type', (object) => switchMaterialType(object.uuid, val, true, slotFor(object)));
							selectedObject.update((s) => s);
						}}
					/>

					{#if material.color && material.type !== 'MeshNormalMaterial'}
						{#if matMixed((o) => matOf(o).color?.getHex?.())}
							<!-- 37 R1: the picker can only show ONE colour; say the set differs -->
							<p id="material-color-mixed" class="text-[10px] italic text-text-muted">
								Colour (mixed): picking one sets all {matCount}.
							</p>
						{/if}
						<FieldClip clip={{ ...colorClip('Color', () => color, (hex) => { color = hex; fanMat('Colour', (object) => setObjectColor(object.uuid, hex, true, slotFor(object))); }), animate: matAnimate(['color.r', 'color.g', 'color.b']) }}>
						<ColorPicker
							isAlpha={false}
							isTextInput={true}
							textInputModes={['hex', 'rgb', 'hsv']}
							isDialog={false}
							components={{ ...ChromeVariant, wrapper: CustomWrapper }}
							isOpen={true}
							sliderDirection="horizontal"
							--picker-indicator-size="20px"
							--cp-bg-color="var(--surface-1)"
							--cp-border-color="var(--border)"
							--cp-input-color="var(--surface-inset)"
							--cp-text-color="var(--text)"
							--picker-height="70px"
							--picker-width="50px"
							--slider-width="10px"
							hex={color}
							onInput={(/** @type {any} */ c) => {
								if (sameHex(c.hex, color)) return; // mount echo, not an edit
								// live drag: ONE debounced undo entry per gesture (setObjectColor
								// would record on every frame), then apply + replicate. 17-D1:
								// the apply fans over the selection; the gesture (opened here)
								// remembers each target's own before-colour.
								color = c.hex;
								trackColorGesture(c.hex);
								// 37 R1: the whole set's colour leaves as ONE replicated batch
								withWireBatch(() => {
									// 105-slots: the targets at their slot + every holder of a linked slot (colorTargets)
									for (const { object, slot } of colorTargets()) {
										const m = materialAt(object, slot);
										if (!m?.color) continue;
										m.color.set(c.hex);
										m.needsUpdate = true;
										// a slot's colour is a per-slot materialParam (the `color` receiver assumes one material)
										if (isMultiMaterial(object)) {
											$peers.send({ type: 'objectparams', parameter: 'materialParam', uuid: object.uuid, key: 'color', value: c.hex, ...(slot ? { slot } : {}) });
										} else $peers.send({ type: 'color', uuid: object.uuid, color: c.hex });
									}
								});
								pokeScene();
							}}
						/>
						</FieldClip>
					{/if}

					<!-- materials supporting textures initialize map to null; ShadowMaterial has no map at all -->
					{#if typeof material.map !== 'undefined'}
						<p class="ui-section-label">
							Texture{matCount ? ` (applies to all ${matCount})` : ''}
						</p>
						<!-- svelte-ignore a11y_no_static_element_interactions -->
						<div
							id="texture-drop"
							class="rounded-sm border border-dashed {textureDropActive ? 'ins-drop-on' : 'border-transparent'}"
							use:explorerDropTarget={{
								ondrop: (payload) => fanTexture((uuid) => applyExplorerImage(uuid, payload, primaryMulti ? activeSlot : 0), 'Texture'),
								onhover: (on) => (textureDropActive = on)
							}}
						>
						<input
							type="file"
							id="texture-file"
							accept="image/png, image/jpeg, image/webp, image/heic, image/heif, .heic, .heif"
							style="display: none"
							onchange={(e) => {
								const file = e.currentTarget.files?.[0];
								if (file) setTextureFromFile(file);
								e.currentTarget.value = '';
							}}
						/>
						<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
							{#if mapPreviewUrl(material)}
								<img
									src={mapPreviewUrl(material)}
									alt="texture"
									class="h-10 w-10 cursor-pointer rounded-sm border border-border-strong object-cover"
									role="presentation"
									onclick={() => document.getElementById('texture-file')?.click()}
								/>
								<!-- 40-image (F13): edit the texture's image; saving it re-textures every
								     material made from it, for every peer -->
								<UiButton
									id="texture-edit"
									size="sm"
									variant="outline"
									icon="square-pen"
									title="Edit this texture in the Image editor: crop, rotate, resize, adjust"
									onclick={() => {
										const uuid = matTargets[0]?.uuid;
										if (uuid) import('$lib/image/imageEditor').then((m) => m.editMaterialTexture(uuid, primaryMulti ? activeSlot : 0));
									}}>Edit</UiButton
								>
								<UiButton
									size="sm"
									variant="outline"
									onclick={() =>
										fanTexture(async (uuid) => removeObjectTexture(uuid, primaryMulti ? activeSlot : 0), 'Remove texture')}
										>Remove</UiButton
								>
							{:else}
								<UiButton
									size="sm"
									variant="outline"
									onclick={() => document.getElementById('texture-file')?.click()}
								>
									Set texture...
								</UiButton>
							{/if}
							<!-- 105 T1: the shared Explorer picker beside upload, stored like an upload -->
							<UiButton
								id="texture-explorer"
								size="sm"
								variant="icon"
								icon="folder-open"
								title="Pick the colour map from the Explorer (or drop an Explorer image here)"
								label="Pick the colour map from the Explorer"
								onclick={async () => {
									const item = await pickFromExplorer({ title: 'Pick the colour map', hint: TEXTURE_CAP_HINT });
									if (item) await fanTexture((uuid) => applyExplorerImage(uuid, { id: item.id }, primaryMulti ? activeSlot : 0), 'Texture');
								}}
							/>
							<!-- 105-noise: fill / modulate the colour texture with generated noise (lazy) -->
							<UiButton id="texture-noise" variant="icon" size="sm" icon="wand-sparkles" label="Fill the texture with noise"
								title="Fill or blend the texture with noise (Perlin, Simplex, cells, value) in the Image editor"
								onclick={() => import('$lib/image/noiseFill').then((m) => m.fillSlotWithNoise({ uuids: matTargets.map((o) => o.uuid), key: 'map', slot: primaryMulti ? activeSlot : 0 }))} />
						</div>
						</div>
					{/if}

					<!-- 72 LK1: normal, roughness, metalness, emissive, AO + tiling / offset / rotation -->
					<MaterialMapSlots {material} targets={shaderFree} {matMixed} materialSlot={primaryMulti ? activeSlot : 0} refresh={() => selectedObject.update((s) => s)} />

					{#if (material.type === 'MeshStandardMaterial' || material.type === 'MeshPhysicalMaterial') && $selectedObject?.uuid}
						<Lazy load={() => import('./inspector/ObjectWetRows.svelte')} uuid={$selectedObject.uuid} />
					{/if}

					{#if material.type === 'MeshStandardMaterial' || material.type === 'MeshPhysicalMaterial'}
						<SliderRow label="Roughness" animate={matAnimate(['roughness'])} resetValue={1} min={0} max={1} step={0.05} value={material.roughness}
							mixed={matMixed((o) => matOf(o).roughness)}
							onchange={(v) => setMat('roughness', v)} onrelative={matRelative('roughness')} />
						<SliderRow label="Metalness" animate={matAnimate(['metalness'])} resetValue={0} min={0} max={1} step={0.05} value={material.metalness}
							mixed={matMixed((o) => matOf(o).metalness)}
							onchange={(v) => setMat('metalness', v)} onrelative={matRelative('metalness')} />
					{/if}
					{#if material.type === 'MeshPhysicalMaterial'}
						<SliderRow label="Clearcoat" resetValue={0} min={0} max={1} step={0.05} value={material.clearcoat}
							mixed={matMixed((o) => matOf(o).clearcoat)}
							onchange={(v) => setMat('clearcoat', v)} onrelative={matRelative('clearcoat')} />
						<SliderRow label="Clearcoat rough" resetValue={0} min={0} max={1} step={0.05} value={material.clearcoatRoughness}
							mixed={matMixed((o) => matOf(o).clearcoatRoughness)}
							onchange={(v) => setMat('clearcoatRoughness', v)} onrelative={matRelative('clearcoatRoughness')} />
						<SliderRow label="Transmission" resetValue={0} min={0} max={1} step={0.05} value={material.transmission}
							mixed={matMixed((o) => matOf(o).transmission)}
							onchange={(v) => setMat('transmission', v)} onrelative={matRelative('transmission')} />
						<SliderRow label="IOR" resetValue={1.5} min={1} max={2.333} step={0.01} decimals={2} value={material.ior}
							mixed={matMixed((o) => matOf(o).ior)}
							onchange={(v) => setMat('ior', v)} onrelative={matRelative('ior')} />
					{/if}
					{#if material.type === 'MeshPhongMaterial'}
						<SliderRow label="Shininess" resetValue={30} min={0} max={100} step={1} decimals={0} value={material.shininess}
							mixed={matMixed((o) => matOf(o).shininess)}
							onchange={(v) => setMat('shininess', v)} onrelative={matRelative('shininess')} />
					{/if}
					{#if material.type === 'MeshNormalMaterial' || material.type === 'MeshDepthMaterial'}
						<p class="text-[length:var(--fs-badge)] italic text-text-muted">
							This material type derives its look from geometry, so it has no color or surface parameters.
						</p>
					{/if}
					{#if typeof material.opacity !== 'undefined' && material.type !== 'ShadowMaterial'}
						<SliderRow label="Opacity" animate={matAnimate(['opacity'])} resetValue={1} min={0} max={1} step={0.05} value={material.opacity}
							mixed={matMixed((o) => matOf(o).opacity)}
							onchange={(v) =>
								fanMat('Opacity', (object) => {
									setMaterialParam(object.uuid, 'transparent', v < 1, true, slotFor(object));
									setMaterialParam(object.uuid, 'opacity', v, true, slotFor(object));
								})} />
					{/if}
					{#if typeof material.wireframe !== 'undefined'}
						<InsToggle
							id="inspector-wireframe"
							checked={allOf((o) => matOf(o).wireframe, matTargets)}
							indeterminate={matMixed((o) => !!matOf(o).wireframe)}
							onchange={(/** @type {any} */ e) => setMat('wireframe', e.target.checked)}
						>
							Wireframe
						</InsToggle>
					{/if}
					{#if 'flatShading' in material}
						<InsToggle
							id="inspector-flat-shading"
							checked={allOf((o) => matOf(o).flatShading, matTargets)}
							indeterminate={matMixed((o) => !!matOf(o).flatShading)}
							onchange={(/** @type {any} */ e) => setMat('flatShading', e.target.checked)}
						>
							Flat shading
						</InsToggle>
					{/if}
					{#if typeof material.side !== 'undefined'}
						<div class="ui-row items-center gap-2">
							<span class="w-20 shrink-0 text-xs text-text-muted">Side</span>
							<ThemedSelect
								class="flex-1"
								items={[
									{ value: 0, name: 'Front' },
									{ value: 1, name: 'Back' },
									{ value: 2, name: 'Double' }
								]}
								value={material.side}
								mixed={matMixed((o) => matOf(o).side)}
								onchange={(/** @type {any} */ v) => setMat('side', +v)}
							/>
						</div>
					{/if}
					<!-- EMISSION. One block, one name: this used to be "Emissive"/"Emissive
					     int." here and a second "Glow" pair higher up, which is two controls
					     for the same two properties. `Emission` with Color and Strength is
					     what Blender and Unity both call it, and the animation channel uses
					     the same word. Strength MULTIPLIES the colour, so black means no
					     emission however high it goes — hence the note. -->
					{#if material.emissive}
						<p class="ui-section-label">Emission</p>
						<SliderRow label="Strength" animate={matAnimate(['emissive'])} resetValue={1} min={0} max={5} step={0.05} value={material.emissiveIntensity ?? 1}
							mixed={matMixed((o) => matOf(o).emissiveIntensity)}
							onchange={(v) => setMat('emissiveIntensity', v)} />
						<FieldClip clip={colorClip('Emission color', () => '#' + material.emissive.getHexString(), (hex) => setMat('emissive', hex), NO_EMISSION)}>
												<div id="inspector-emissive" class="ui-row items-center gap-2">
							<span class="w-20 shrink-0 text-xs text-text-muted">Color</span>
							<input
								type="color"
								id="emissive-color"
								aria-label="Emission colour"
								class="h-6 w-8 cursor-pointer rounded-sm border border-border-strong bg-transparent"
								value={'#' + material.emissive.getHexString()}
								oninput={(/** @type {any} */ e) => setMat('emissive', e.currentTarget.value)}
							/>
							<span class="text-[length:var(--fs-badge)] italic text-text-muted">{matMixed((o) => matOf(o).emissive?.getHex?.()) ? '(mixed) · ' : ''}black = no glow</span>
						</div>
						</FieldClip>
					{/if}

					{/if}

					<!-- OUTSIDE the shader guard: cast/receive are OBJECT flags, not material
					     properties, so they stay editable on a shader-driven object -->
					<p class="ui-section-label">Shadow</p>
					<div class="flex gap-4 px-1">
						<InsToggle
							id="inspector-cast-shadow"
							checked={allOf((o) => o.castShadow)}
							indeterminate={mixed((o) => !!o.castShadow)}
							onchange={(/** @type {any} */ e) => setFlag('castShadow', e.currentTarget.checked)}
						>
							Cast
						</InsToggle>
						<InsToggle
							id="inspector-receive-shadow"
							checked={allOf((o) => o.receiveShadow)}
							indeterminate={mixed((o) => !!o.receiveShadow)}
							onchange={(/** @type {any} */ e) => setFlag('receiveShadow', e.currentTarget.checked)}
						>
							Receive
						</InsToggle>
					</div>
				</Section>
			{/if}

			{#if !$selectedObject.isLight && !$selectedObject.userData?.splat}<Lazy load={() => import('./inspector/MaterialVariantsSection.svelte')} object={$selectedObject} />{/if}<!-- 102b-embed row 16 -->
			{#if $selectedObject.userData?.fluid}<FluidTankSection object={$selectedObject} />{/if}<!-- 36-sim U2b -->
			{#if $selectedObject.userData?.fluidEmitter}<FluidEmitterSection object={$selectedObject} />{/if}<!-- 36-fb F23 -->
			{#if $selectedObject.userData?.flowPath}<FlowPathSection object={$selectedObject} />{/if}<!-- 36-fb F24 -->
			{#if $selectedObject.userData?.portal || $selectedObject.userData?.checkpoint}<LevelObjectSection object={$selectedObject} />{/if}<!-- 93 LP1/LP3 -->
			{#if $selectedObject.userData?.textPath}<TextPathSection object={$selectedObject} />{/if}<!-- 64 D2 -->
			{#if $selectedObject.isMesh && $selectedObject.userData?.sprite}<Lazy load={() => import('../sprite2d/SpriteSection.svelte')} object={$selectedObject} />{/if}<!-- 64-2d: lazy -->
			{#if $sceneRevision >= 0 && offers2dLayer($selectedObject)}<Lazy load={() => import('../sprite2d/Layer2dSection.svelte')} object={$selectedObject} />{/if}<!-- 64-2d: lazy -->
			{#if $selectedObject.isMesh && !$selectedObject.isSkinnedMesh && !$selectedObject.userData?.sprite && !$selectedObject.userData?.splat}<Lazy load={() => import('./inspector/shapeSections.js').then((m) => ({ default: m.SoftSection }))} object={$selectedObject} />{/if}<!-- cloth and ropes: lazy -->
			{#if $selectedObject.parent === $objectsGroup && !$selectedObject.isLight && !$selectedObject.userData?.sprite && !$selectedObject.userData?.splat && !$selectedObject.userData?.cloth && !$selectedObject.userData?.rope}<Lazy load={() => import('./inspector/shapeSections.js').then((m) => ({ default: m.BreakSection }))} object={$selectedObject} />{/if}<!-- breaking: lazy -->
			{#if !$selectedObject.isLight && !$selectedObject.isCamera && !$selectedObject.userData?.splat}<Lazy load={() => import('./inspector/shapeSections.js').then((m) => ({ default: m.SurfaceSection }))} object={$selectedObject} />{/if}<!-- world sounds: lazy -->
			{#if $selectedObject.userData?.splat}<Lazy load={() => import('./inspector/SplatSection.svelte')} object={$selectedObject} />{/if}<!-- 102: a lazy chunk (off the boot path) -->
			{#if !$selectedObject.isLight && !$selectedObject.userData?.splat}
				<Section variant="panel" help="physics/#giving-an-object-physics" label="Physics" clip={{ count: () => insTargets.length, fans: true }}>
					{#if multiCount}
						<p id="physics-multi-note" class="text-[length:var(--fs-badge)] italic text-text-muted">
							Applies to {multiCount} selected objects.
						</p>
					{/if}
					<div class="ui-row items-center gap-2">
						<span class="w-20 shrink-0 text-xs text-text-muted">Body</span>
						<ThemedSelect
							id="physics-mode"
							items={[
								{ value: 'auto', name: 'Auto (scenery)' },
								{ value: 'static', name: 'Static' },
								{ value: 'dynamic', name: 'Dynamic' }
							]}
							value={$selectedObject.userData.physics?.mode ?? 'auto'}
							mixed={mixed((o) => o.userData.physics?.mode ?? 'auto')}
							onchange={(/** @type {any} */ v) => setPhysics({ mode: v })}
						/>
					</div>
					{#if ($selectedObject.userData.physics?.mode ?? 'auto') === 'dynamic'}
						<SliderRow label="Mass" resetValue={1} min={0.1} max={100} step={0.1} value={$selectedObject.userData.physics?.mass ?? 1}
							mixed={mixed((o) => o.userData.physics?.mass ?? 1)}
							onchange={(v) => setPhysics({ mass: v })}
							onrelative={(f) => setPhysics((/** @type {any} */ o) => ({ mass: f(o.userData.physics?.mass ?? 1) }))} />
					{/if}
					<div class="ui-row items-center gap-2">
						<span class="w-20 shrink-0 text-xs text-text-muted">Material</span>
						<ThemedSelect
							id="physics-material"
							items={[
								{ value: 'custom', name: 'Custom' },
								{ value: 'ice', name: 'Ice' },
								{ value: 'rubber', name: 'Rubber' },
								{ value: 'wood', name: 'Wood' },
								{ value: 'metal', name: 'Metal' }
							]}
							value={physicsMaterialOf($selectedObject.userData.physics)}
							mixed={mixed((o) => physicsMaterialOf(o.userData.physics))}
							onchange={(/** @type {any} */ v) => {
								const m = PHYSICS_MATERIALS[v];
								if (m) setPhysics({ restitution: m.restitution, friction: m.friction });
							}}
						/>
					</div>
					<SliderRow label="Bounciness" resetValue={0.3} min={0} max={1} step={0.05} value={$selectedObject.userData.physics?.restitution ?? 0.3}
						mixed={mixed((o) => o.userData.physics?.restitution ?? 0.3)}
						onchange={(v) => setPhysics({ restitution: v })} />
					<SliderRow label="Friction" resetValue={0.5} min={0} max={2} step={0.05} value={$selectedObject.userData.physics?.friction ?? 0.5}
						mixed={mixed((o) => o.userData.physics?.friction ?? 0.5)}
						onchange={(v) => setPhysics({ friction: v })} />
					<div class="ui-row items-center gap-2">
						<span class="w-20 shrink-0 text-xs text-text-muted">Collider</span>
						<ThemedSelect
							id="physics-collider"
							items={[
								{ value: 'box', name: 'Box' },
								{ value: 'sphere', name: 'Sphere' },
								{ value: 'capsule', name: 'Capsule' },
								{ value: 'cylinder', name: 'Cylinder' },
									{ value: 'cone', name: 'Cone' },
								{ value: 'hull', name: 'Convex hull' },
								// a group: every part its own shape (Box = one box around the whole group)
								...($selectedObject.children?.length ? [{ value: 'compound', name: 'Per part' }] : []),
								// 36 X2: exact trimesh — static/kinematic only, so a dynamic body is not offered it
								...(($selectedObject.userData.physics?.mode ?? 'auto') !== 'dynamic'
									? [{ value: 'trimesh', name: 'Exact mesh (static)' }]
									: []),
							{ value: 'custom', name: 'Custom (edit…)' }
							]}
							value={$selectedObject.userData.physics?.collider ?? inferredColliderKind($selectedObject) ?? 'box'}
							mixed={mixed((o) => o.userData.physics?.collider ?? inferredColliderKind(o) ?? 'box')}
							onchange={(/** @type {any} */ v) => {
							// A8: picking Custom opens the edit session; Done writes the verts
							if (v === 'custom') enterColliderEdit($selectedObject.uuid);
							else setPhysics({ collider: v });
						}}
						/>
					</div>
					{#if ($selectedObject.userData.physics?.collider ?? 'box') === 'custom'}
						<button
							id="physics-edit-collider"
							class="ui-chip"
							onclick={() => enterColliderEdit($selectedObject.uuid)}
						>
							Edit collider…
						</button>
					{/if}
					{#if $selectedObject.isMesh || $selectedObject.children?.length}<ColliderDecomposeRow uuid={$selectedObject.uuid} />{/if}
					<!-- CL-A A3: sensor = trigger volume; overlaps fire On Enter / On Exit -->
					<InsToggle
						id="physics-sensor"
						checked={allOf((o) => o.userData.physics?.sensor)}
						indeterminate={mixed((o) => !!o.userData.physics?.sensor)}
						onchange={(/** @type {any} */ e) => setPhysics({ sensor: e.currentTarget.checked || null })}
						>Sensor: no collision, fires On Enter / On Exit</InsToggle
					>
					<PhysicsGroupRow physics={$selectedObject.userData.physics} water={$selectedObject.userData.water} onchange={setPhysics} />
					{#if ($selectedObject.userData.physics?.mode ?? 'auto') === 'dynamic'}
						<!-- CL-A A5: freeze axes (dynamic bodies only) -->
						<div id="physics-freeze-rot" class="ui-row items-center gap-2 text-xs text-text-2">
							<span class="w-20 shrink-0 text-text-muted">Lock rotation</span>
							{#each [['rx', 'X'], ['ry', 'Y'], ['rz', 'Z']] as [key, label] (key)}
								<InsToggle
									checked={allOf((o) => o.userData.physics?.freeze?.[key])}
									indeterminate={mixed((o) => !!o.userData.physics?.freeze?.[key])}
									onchange={(/** @type {any} */ e) => setFreeze(key, e.currentTarget.checked)}
									>{label}</InsToggle
								>
							{/each}
						</div>
						<div id="physics-freeze-pos" class="ui-row items-center gap-2 text-xs text-text-2">
							<span class="w-20 shrink-0 text-text-muted">Lock position</span>
							{#each [['px', 'X'], ['py', 'Y'], ['pz', 'Z']] as [key, label] (key)}
								<InsToggle
									checked={allOf((o) => o.userData.physics?.freeze?.[key])}
									indeterminate={mixed((o) => !!o.userData.physics?.freeze?.[key])}
									onchange={(/** @type {any} */ e) => setFreeze(key, e.currentTarget.checked)}
									>{label}</InsToggle
								>
							{/each}
						</div>
						<!-- 49 P1: per-body continuous collision; Scene default = no key saved -->
						<div class="ui-row items-center gap-2">
							<span class="w-20 shrink-0 text-xs text-text-muted" title="Continuous collision detection: a fast body cannot pass through thin things that move, at a small cost per step. Walls that stay put stop it either way">Continuous collision</span>
							<ThemedSelect
								id="physics-object-ccd"
								items={[
									{ value: 'scene', name: `Scene default (${$scenePhysicsDefaults.ccd ? 'on' : 'off'})` },
									{ value: 'on', name: 'On' },
									{ value: 'off', name: 'Off' }
								]}
								value={ccdChoiceOf($selectedObject.userData.physics)}
								mixed={mixed((o) => ccdChoiceOf(o.userData.physics))}
								onchange={(/** @type {any} */ v) => setPhysics({ ccd: v === 'on' ? true : v === 'off' ? false : null })}
							/>
						</div>
						<PhysicsTuningRows object={$selectedObject} {setPhysics} {mixed} /><!-- 102b row 1 -->
						<PhysicsFloats object={$selectedObject} {setPhysics} /><!-- 36-sim I1 -->
					{/if}
					<FluidInteractionRow targets={insTargets} /><!-- 36-fb F23 -->
					<JointsSection targets={insTargets.map((/** @type {any} */ o) => o.uuid)} /><!-- 102b row 2 -->
					<!-- CL-A A7: per-object collider preview (local, this device) -->
					<InsToggle
						id="physics-show-collider"
						checked={$colliderVizObjects.has($selectedObject.uuid)}
						onchange={(/** @type {any} */ e) => setColliderViz($selectedObject.uuid, e.currentTarget.checked)}
						>Show collider (this device)</InsToggle
					>
					<p class="mt-1 text-xs text-text-muted">
						Dynamic bodies fall and collide when a simulation runs; flow Mass/Bounciness/Friction nodes override these.
					</p>
				</Section>

				<!-- 78 F4: a PATH object (a spline record with a path block) has its own section -->
				{#if spline?.path}<PathSection object={$selectedObject} />{/if}
				<!-- 57.5: SPLINE — the record is the source of truth, so these rows edit
				     it and let every peer rebuild the tube (never the geometry directly) -->
				{#if spline && !spline.path}
					<Section variant="panel" label="Spline">
						<p class="px-1 text-[length:var(--fs-badge)] uppercase tracking-wider text-text-faint">
							{spline.points.length} control points
						</p>
						<div class="ui-row items-center gap-2">
							<span class="w-20 shrink-0 text-xs text-text-muted">Color</span>
							<input
								id="spline-color"
								type="color"
								class="h-6 w-8 cursor-pointer rounded-sm border border-border-strong bg-transparent"
								aria-label="Spline color"
								value={spline.color}
								onchange={(/** @type {any} */ e) => setSplineColor($selectedObject.uuid, e.currentTarget.value)}
							/>
						</div>
						<SliderRow
							id="spline-thickness"
							label="Thickness"
							min={0.005}
							max={1}
							step={0.005}
							decimals={3}
							value={splineRadius ?? spline.points[0].radius}
							onchange={(v) => setSplineRadiusAll($selectedObject.uuid, v)}
						/>
						{#if splineRadius === null}
							<div class="ui-row items-center gap-2">
								<span class="flex-1 text-[length:var(--fs-badge)] text-warn-text"
									>Points have different radii. Thickness flattens them.</span
								>
								<UiButton size="sm" variant="outline" onclick={() => scaleSplineRadii($selectedObject.uuid, 1.25)}
									>Thicker</UiButton
								>
								<UiButton size="sm" variant="outline" onclick={() => scaleSplineRadii($selectedObject.uuid, 0.8)}
									>Thinner</UiButton
								>
							</div>
						{/if}
						<SliderRow
							id="spline-sides-row"
							label="Sides"
							min={3}
							max={32}
							step={1}
							decimals={0}
							value={spline.radialSegments}
							onchange={(v) => setSplineSides($selectedObject.uuid, Math.round(v))}
						/>
						<SliderRow
							id="spline-smoothness"
							label="Smoothness"
							min={2}
							max={48}
							step={1}
							decimals={0}
							value={spline.segmentsPerSpan}
							onchange={(v) => setSplineSmoothness($selectedObject.uuid, Math.round(v))}
						/>
						<InsToggle
							checked={spline.closed}
							onchange={(/** @type {any} */ e) => setSplineClosed($selectedObject.uuid, e.target.checked)}
						>
							Closed loop
						</InsToggle>
						<UiButton
							id="spline-edit-open"
							size="sm"
							variant="outline"
							onclick={() =>
								$splineEditObject === $selectedObject.uuid ? exitSplineEdit() : enterSplineEdit($selectedObject.uuid)}
						>
							{$splineEditObject === $selectedObject.uuid ? 'Close spline editor' : 'Edit control points'}
						</UiButton>
						<TextOnPathButton object={$selectedObject} /><!-- 64 D2 -->
						<p class="text-[length:var(--fs-badge)] text-text-faint">
							Per-point thickness lives on the handles. Open the editor and drag the amber dot above a point.
						</p>
						<!-- the same two directions the context menu offers, and the same
						     interaction: press, then click the partner in the viewport. A
						     list of terrain NAMES was the first version and it does not
						     survive a scene with a ring of tiles. -->
						<span class="px-1 text-[length:var(--fs-badge)] uppercase tracking-wider text-text-faint">Flatten</span>
						<div class="flex flex-wrap gap-1">
							<UiButton
								id="spline-carve-pick"
								size="sm"
								variant="outline"
								onclick={() =>
									import('$lib/flattenActions').then((m) =>
										m.startFlattenPick('carve', $selectedObject.uuid)
									)}
							>
								Terrain to this…
							</UiButton>
							<UiButton
								id="spline-drape-pick"
								size="sm"
								variant="outline"
								onclick={() =>
									import('$lib/flattenActions').then((m) =>
										m.startFlattenPick('drape', $selectedObject.uuid)
									)}
							>
								This onto a surface…
							</UiButton>
						</div>
						<p class="text-[length:var(--fs-badge)] text-text-faint">
							{#if $flattenPicking}
								Click the {$flattenPicking.kind === 'carve' ? 'terrain' : 'surface'} in the viewport. Esc cancels.
							{:else}
								Either level a strip of ground under this spline, or drop this spline onto a surface and
								leave the surface alone. One undo step each.
							{/if}
						</p>
					</Section>
				{/if}

				<!-- PFX-A: particle emitter — config on userData.particles, every edit
				     replicates + records a props undo entry (setParticles).
				     17-D1 follow-up: this section stays SINGLE-object. An emitter is a
				     whole config (preset, rates, colours, sprite), and the members of a
				     selection rarely share one — fanning a preset write would silently
				     overwrite emitters that were tuned individually, with no way to see
				     what was lost. The right-click menu already offers counted
				     Particles ▸ Add / Burst / Remove for a whole selection, which are
				     the operations that are safe to apply blind. -->
				{#if multiCount}
					<Section variant="panel" label="Particles">
						<p id="particles-multi-note" class="text-[length:var(--fs-badge)] text-text-muted">
							{multiCount} objects selected. An emitter is edited one object at a time so tuned
							configs are not overwritten. Right-click the selection for Particles ▸ Add, Burst or
							Remove across all {multiCount}.
						</p>
					</Section>
				{:else}
				<Section variant="panel" label="Particles">
					{#if !$selectedObject.userData.particles}
						<div class="ui-row items-center gap-2">
							<span class="w-20 shrink-0 text-xs text-text-muted">Emitter</span>
							<ThemedSelect
								id="particles-add"
						clip={false}
								items={[
									{ value: 'none', name: 'Add emitter…' },
									...PARTICLE_PRESETS.map((p) => ({ value: p.key, name: p.name }))
								]}
								value={'none'}
								onchange={(/** @type {any} */ v) => {
									if (v !== 'none') addParticlesPreset($selectedObject.uuid, v);
								}}
							/>
						</div>
					{:else}
						{@const p = $selectedObject.userData.particles}
						<div class="ui-row items-center gap-2">
							<span class="w-20 shrink-0 text-xs text-text-muted">Preset</span>
							<ThemedSelect
								id="particles-preset"
								items={PARTICLE_PRESETS.map((item) => ({ value: item.key, name: item.name }))}
								value={p.preset ?? 'sparkles'}
								onchange={(/** @type {any} */ v) => addParticlesPreset($selectedObject.uuid, v)}
							/>
						</div>
						<div class="ui-row items-center gap-2">
							<span class="w-20 shrink-0 text-xs text-text-muted">Emission</span>
							<ThemedSelect
								id="particles-mode"
								items={[
									{ value: 'continuous', name: 'Continuous' },
									{ value: 'burst', name: 'Burst (triggered)' },
									{ value: 'impact', name: 'On impact (physics)' }
								]}
								value={p.mode ?? 'continuous'}
								onchange={(/** @type {any} */ v) => setParticles({ mode: v })}
							/>
						</div>
						{#if (p.mode ?? 'continuous') === 'impact'}
							<p class="text-xs text-text-muted">
								Fires when a physics simulation lands this object on the ground or another object (needs a Dynamic body + a running sim).
							</p>
						{/if}
						{#if (p.mode ?? 'continuous') !== 'continuous'}
							<div class="ui-row items-center gap-2">
								<UiButton size="sm" variant="outline" onclick={() => burstObjectParticles($selectedObject.uuid)}>
									<Icon name="sparkles" size={16} class="mr-1" aria-hidden="true" />Burst now
								</UiButton>
								<span class="text-xs text-text-muted">fires for every peer</span>
							</div>
						{/if}
						<SliderRow label="Count" resetValue={80} min={1} max={500} step={1} value={p.count ?? 80}
							onchange={(v) => setParticles({ count: v })} />
						<SliderRow label="Lifetime" resetValue={1.5} min={0.1} max={6} step={0.1} value={p.lifetime ?? 1.5}
							onchange={(v) => setParticles({ lifetime: v })} />
						<SliderRow label="Speed" resetValue={1} min={0} max={8} step={0.1} value={p.speed ?? 1}
							onchange={(v) => setParticles({ speed: v })} />
						<SliderRow label="Gravity" resetValue={0} min={-10} max={10} step={0.1} value={p.gravity ?? 0}
							onchange={(v) => setParticles({ gravity: v })} />
						<SliderRow id="particles-wind-follow" label="Follow wind" resetValue={0} min={0} max={1} step={0.05} value={p.windFollow ?? 0}
							onchange={(v) => setParticles({ windFollow: v })} />
						{#if p.shape === 'box'}
							<!-- 36 B3: a weather area (rain / snow) -->
							<SliderRow label="Area width" resetValue={8} min={0.5} max={60} step={0.5} value={p.area?.[0] ?? 8}
								onchange={(v) => setParticles({ area: [v, p.area?.[1] ?? 8] })} />
							<SliderRow label="Area depth" resetValue={8} min={0.5} max={60} step={0.5} value={p.area?.[1] ?? 8}
								onchange={(v) => setParticles({ area: [p.area?.[0] ?? 8, v] })} />
							<SliderRow label="Wind X" resetValue={0} min={-10} max={10} step={0.05} value={p.wind?.[0] ?? 0}
								onchange={(v) => setParticles({ wind: [v, 0, p.wind?.[2] ?? 0] })} />
							<SliderRow label="Wind Z" resetValue={0} min={-10} max={10} step={0.05} value={p.wind?.[2] ?? 0}
								onchange={(v) => setParticles({ wind: [p.wind?.[0] ?? 0, 0, v] })} />
							<SliderRow label="Ground below" resetValue={0} min={0} max={40} step={0.1} value={p.fall ?? 0}
								onchange={(v) => setParticles({ fall: v })} />
							<div class="ui-row items-center gap-2">
								<span class="w-20 shrink-0 text-xs text-text-muted">On landing</span>
								<ThemedSelect
									id="particles-ground"
									items={[
										{ value: 'splash', name: 'Splash (rain)' },
										{ value: 'settle', name: 'Settle (snow)' },
										{ value: 'none', name: 'Fall through' }
									]}
									value={p.ground ?? 'none'}
									onchange={(/** @type {any} */ v) => setParticles({ ground: v })}
								/>
							</div>
						{/if}
						<SliderRow label="Turbulence" resetValue={0.2} min={0} max={1} step={0.05} value={p.turbulence ?? 0.2}
							onchange={(v) => setParticles({ turbulence: v })} />
						<SliderRow label="Size start" resetValue={0.1} min={0.01} max={1} step={0.01} value={p.sizeStart ?? 0.1}
							onchange={(v) => setParticles({ sizeStart: v })} />
						<SliderRow label="Size end" resetValue={0.03} min={0} max={1} step={0.01} value={p.sizeEnd ?? 0.03}
							onchange={(v) => setParticles({ sizeEnd: v })} />
						<SliderRow label="Opacity" resetValue={0.9} min={0} max={1} step={0.05} value={p.opacity ?? 0.9}
							onchange={(v) => setParticles({ opacity: v })} />
						<div class="ui-row items-center gap-2">
							<span class="w-20 shrink-0 text-xs text-text-muted" title="Where particles spawn, relative to the object center (local axes)">Emit from</span>
							{#each ['x', 'y', 'z'] as axis, i}
								<div class="w-14 shrink-0">
									<DragRow
										value={(p.offset ?? [0, 0, 0])[i] ?? 0}
										decimals={2}
										step={0.01}
										snap={0.1}
										ariaLabel={'Emit offset ' + axis}
										onchange={(v) => {
											const off = [...(p.offset ?? [0, 0, 0])];
											off[i] = v;
											setParticles({ offset: off });
										}}
									/>
								</div>
							{/each}
						</div>
						<div class="ui-row items-center gap-2">
							<span class="w-20 shrink-0 text-xs text-text-muted">Color</span>
							<input
								type="color"
								aria-label="Particle start color"
								class="h-6 w-8 cursor-pointer rounded-sm border border-border-strong bg-transparent"
								value={p.colorStart ?? PARTICLE_START_DEFAULT}
								oninput={(/** @type {any} */ e) => setParticles({ colorStart: e.currentTarget.value })}
							/>
							<span class="text-xs text-text-muted">→</span>
							<input
								type="color"
								aria-label="Particle end color"
								class="h-6 w-8 cursor-pointer rounded-sm border border-border-strong bg-transparent"
								value={p.colorEnd ?? PARTICLE_END_DEFAULT}
								oninput={(/** @type {any} */ e) => setParticles({ colorEnd: e.currentTarget.value })}
							/>
						</div>
						<div class="ui-row items-center gap-2">
							<span class="w-20 shrink-0 text-xs text-text-muted">Sprite</span>
							<ThemedSelect
								id="particles-sprite"
								items={[
									{ value: 'dot', name: 'Soft dot' },
									{ value: 'streak', name: 'Spark streak' },
									{ value: 'puff', name: 'Smoke puff' },
									{ value: 'star', name: 'Star' },
									{ value: 'square', name: 'Confetti' }
								]}
								value={p.sprite ?? 'dot'}
								onchange={(/** @type {any} */ v) => setParticles({ sprite: v })}
							/>
						</div>
						<div class="ui-row items-center gap-2">
							<span class="w-20 shrink-0 text-xs text-text-muted">Blending</span>
							<ThemedSelect
								id="particles-blending"
								items={[
									{ value: 'additive', name: 'Additive (glow)' },
									{ value: 'normal', name: 'Normal' }
								]}
								value={p.blending ?? 'additive'}
								onchange={(/** @type {any} */ v) => setParticles({ blending: v })}
							/>
						</div>
						<div class="ui-row items-center gap-2">
							<span class="w-20 shrink-0 text-xs text-text-muted">Space</span>
							<ThemedSelect
								id="particles-space"
								items={[
									{ value: 'local', name: 'Local (rides object)' },
									{ value: 'world', name: 'World (trails behind)' }
								]}
								value={p.space ?? 'local'}
								onchange={(/** @type {any} */ v) => setParticles({ space: v })}
							/>
						</div>
						<ParticleMotionRows {p} set={setParticles} />
						<div class="ui-row items-center gap-2">
							<UiButton size="sm" variant="warn-text" onclick={() => removeObjectParticles($selectedObject.uuid)}>
								Remove emitter
							</UiButton>
						</div>
					{/if}
				</Section>
				{/if}
			{/if}
		</div>
	{/if}
</div>
{/if}

<!-- 43 J3: the one copy / paste / reset menu every row and section here opens -->
<FieldMenuHost />

<style>
	/* 38 R5: the Inspector is a migrated surface — `.tp-ui` gives its whole body the SPEC
	   tokens (one blue accent, the surface-2 panel, the UI sans); the chrome is the panel
	   window's (WindowChrome in InspectorHead) */
	.ins-shell {
		background: var(--surface-2);
		color: var(--text);
		border: 1px solid var(--border);
		border-right: 0;
		border-top-left-radius: var(--radius-window);
		box-shadow: var(--shadow-window);
	}
	/* 43 K2: the panel is never wider than its column (a sidebar goes down to 250px): it cannot scroll
	   sideways (overflow-x-hidden + touch-pan-y on the shell), and a label + chips / toggles row WRAPS
	   onto a second line instead of running off the edge (Grid ▸ Follow, Physics ▸ Lock rotation …) */
	.ins-shell :global(.ui-row) {
		flex-wrap: wrap;
	}
	.ins-rounded-bl {
		border-bottom-left-radius: var(--radius-window);
	}
	/* 42 I3: in a sidebar column the tab header sits on top (square join), and a LEFT column mirrors
	   the edges; a full-height column runs flush to the bottom edge */
	.ins-shell[data-sidebar-side] {
		border-top-left-radius: 0;
		border-top: 0;
	}
	.ins-shell[data-sidebar-side='left'] {
		border-left: 0;
		border-right: 1px solid var(--border);
	}
	.ins-shell[data-sidebar-side='left'].ins-rounded-bl {
		border-bottom-left-radius: 0;
		border-bottom-right-radius: var(--radius-window);
	}
	:global(:root.sb-full-left) .ins-shell[data-sidebar-side='left'],
	:global(:root.sb-full-right) .ins-shell[data-sidebar-side='right'] {
		border-bottom-left-radius: 0;
		border-bottom-right-radius: 0;
	}
	.ins-shell {
		padding-inline: 14px;
	}
	/* sub-headings inside a section ("Saved presets", "Shadow") in the section-header
	   type, one step smaller; still `.ui-section-label` for the filter and deep links */
	.ins-shell :global(p.ui-section-label) {
		margin: 8px 0 0;
		padding: 0;
		font-size: var(--fs-badge);
		font-weight: 600;
		letter-spacing: var(--tracking-section);
		color: var(--text-faint);
	}
	/* 78-int PL16: the read-only "what this preset sets" block and the Modified / Reset line */
	.env-info {
		display: flex;
		flex-direction: column;
		gap: 2px;
		font-size: var(--fs-badge);
		line-height: 1.35;
		color: var(--text-muted);
	}
	@media (max-width: 640px) {
		.env-why {
			display: none;
		}
	}
	.env-info-k {
		font-weight: 600;
		color: var(--text-2);
	}
	.env-modified {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 4px 8px;
		color: var(--text-2);
	}
	.env-reset-btn {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 1px 8px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-input);
		font-size: var(--fs-badge);
		color: var(--text);
		background: transparent;
	}
	.env-reset-btn:hover {
		background: var(--surface-hover);
	}
	/* 78-int PL12: the changed mark on a sub-heading (Background, Fog) — PropRow's dot, same size */
	.env-mark {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 16px;
		height: 16px;
		margin: -3px 0 -3px 2px;
		padding: 0;
		vertical-align: middle;
		border: 0;
		border-radius: 50%;
		background: transparent;
		cursor: pointer;
	}
	.env-mark::before {
		content: '';
		width: 6px;
		height: 6px;
		border-radius: 50%;
		background: var(--accent);
	}
	/* 78-int PL15: More opens the rest of the presets in place, under the six pills */
	.env-more-btn {
		align-self: flex-start;
		display: inline-flex;
		align-items: center;
		gap: 4px;
		margin-top: -2px;
		padding: 2px 6px;
		border-radius: var(--radius-input);
		font-size: var(--fs-badge);
		font-weight: 600;
		color: var(--accent-text);
		background: transparent;
	}
	.env-more-btn:hover {
		background: var(--surface-hover);
	}
	.env-more {
		display: flex;
		flex-direction: column;
		gap: 6px;
		padding: 6px 8px 8px;
		border: 1px solid var(--border);
		border-radius: var(--radius-input);
		background: var(--surface-1);
	}
	/* 78-int PL17: the two group labels of Configure Scene (The scene / This device) */
	.ins-group-label {
		margin: 6px 0 -4px;
		font-size: var(--fs-badge);
		font-weight: 700;
		letter-spacing: var(--tracking-section);
		text-transform: uppercase;
		color: var(--text-2);
	}
	.ins-group-label:first-child {
		margin-top: 0;
	}
	.ins-group-who {
		font-weight: 500;
		text-transform: none;
		letter-spacing: normal;
		color: var(--text-muted);
	}
	/* the panel's legacy controls, drawn in the kit's look through the tokens (their markup,
	   ids and handlers unchanged): choice chips with ONE accent for the selected state
	   (orange stays for Play/live only), quiet buttons as small outline buttons, inset inputs */
	/* heights follow the density tokens (NOTES-38 #19: Compact reaches the Inspector) */
	.ins-shell :global(.ui-chip) {
		display: inline-flex;
		align-items: center;
		min-height: calc(var(--control-h-sm) - 6px);
		padding: 0 10px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-pill);
		background: transparent;
		color: var(--text-2);
		font-size: var(--fs-section);
		font-weight: 500;
		letter-spacing: 0;
		text-transform: none;
		cursor: pointer;
	}
	.ins-shell :global(.ui-chip:hover:not(:disabled):not(.ins-chip-on)) {
		background: var(--surface-hover);
		color: var(--text);
	}
	.ins-shell :global(.ui-chip.ins-chip-on) {
		border-color: var(--accent);
		background: var(--accent-soft);
		color: var(--accent-soft-text);
	}
	.ins-shell :global(.ui-chip:disabled) {
		opacity: 0.45;
		cursor: not-allowed;
	}
	.ins-shell :global(.ui-button-quiet),
	.ins-shell :global(.ins-mini-btn) {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		min-height: calc(var(--control-h-sm) - 6px);
		padding: 0 8px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-input);
		background: transparent;
		color: var(--text-2);
		font-size: var(--fs-section);
		cursor: pointer;
	}
	.ins-shell :global(.ui-button-quiet:hover:not(:disabled)),
	.ins-shell :global(.ins-mini-btn:hover:not(:disabled)) {
		background: var(--surface-hover);
		color: var(--text);
	}
	.ins-shell :global(.ins-mini-btn:disabled) {
		opacity: 0.4;
	}
	.ins-shell :global(.ui-input) {
		min-height: calc(var(--control-h-sm) - 2px);
		border: 1px solid var(--border-input);
		border-radius: var(--radius-input);
		background: var(--surface-inset);
		color: var(--text);
		font-size: var(--fs-desc);
	}
	.ins-shell :global(.ui-input:focus) {
		border-color: var(--accent);
		box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 22%, transparent);
		outline: none;
	}
	.ins-shell :global(.ui-row) {
		color: var(--text-2);
	}
	/* colour swatches (a native colour input, drawn as a 28px tile) */
	.ins-shell :global(.ins-swatch) {
		width: calc(var(--control-h-sm) - 4px);
		height: calc(var(--control-h-sm) - 4px);
		padding: 0;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-input);
		background: transparent;
		cursor: pointer;
	}
	.ins-shell :global(.ins-swatch::-webkit-color-swatch-wrapper) {
		padding: 2px;
	}
	.ins-shell :global(.ins-swatch::-webkit-color-swatch) {
		border: 0;
		border-radius: 4px;
	}
	.ins-actions {
		display: flex;
		gap: 8px;
		margin-top: 6px;
	}
	.ins-note {
		margin: 2px 0 0;
		font-size: var(--fs-badge);
		line-height: 1.45;
		color: var(--text-faint);
	}
	.ins-card {
		display: flex;
		flex-direction: column;
		gap: 2px;
		padding: 6px 8px;
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		background: var(--surface-inset);
	}
	.ins-card-head {
		display: flex;
		align-items: center;
		gap: 6px;
	}
	.ins-card-kind {
		font-size: var(--fs-badge);
		font-weight: 600;
		letter-spacing: var(--tracking-section);
		text-transform: uppercase;
		color: var(--text-faint);
	}
	.ins-saved {
		display: inline-flex;
		align-items: center;
		overflow: hidden;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-pill);
	}
	.ins-saved-apply,
	.ins-saved-del {
		min-height: calc(var(--control-h-sm) - 6px);
		padding: 0 6px 0 10px;
		background: transparent;
		color: var(--text-2);
		font-size: var(--fs-section);
		cursor: pointer;
	}
	.ins-saved-del {
		padding: 0 8px;
		color: var(--text-faint);
	}
	.ins-saved-apply:hover,
	.ins-saved-del:hover {
		background: var(--surface-hover);
		color: var(--text);
	}
	.ins-shell :global(.ins-banner) {
		padding: 6px 8px;
		border: 1px solid var(--accent);
		border-radius: var(--radius-input);
		background: var(--accent-soft);
	}
	/* 80a K1: held by another peer: the controls read as disabled; values stay live and readable */
	.ins-shell :global(.ins-held) {
		margin-top: 8px;
	}
	.ins-shell :global([data-held-ro] [aria-disabled='true']:not(.sec-panel-head)) {
		opacity: 0.55;
		cursor: not-allowed;
	}
	.ins-shell :global(.ins-accent-text) {
		color: var(--accent-soft-text);
	}
	.ins-shell :global(.ins-drop-on) {
		border-color: var(--accent) !important;
		background: var(--accent-soft);
	}
	/* transform rows: a narrower label column so three axis fields fit the panel */
	.ins-transform {
		display: flex;
		flex-direction: column;
		--prop-label-w: 56px;
	}
	/* axis fields (and a lone value box) drawn like PropRow's value box: the inset well,
	   the input border, mono numbers — DragRow restyled from outside, behaviour untouched */
	.ins-shell :global(.ins-axes) {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 4px;
		flex: 1;
		min-width: 0;
		--field: var(--surface-inset);
		--border: var(--border-input);
		--color-primary-400: var(--accent);
		--color-primary-500: var(--accent);
	}
	.ins-shell :global(.ins-axes.ins-solo) {
		grid-template-columns: 64px;
		justify-content: end;
	}
	.ins-shell :global(.ins-axes .dn-wrap) {
		box-sizing: border-box;
		min-height: calc(var(--control-h-sm) - 4px);
		gap: 3px;
		padding-inline: 4px;
		border-radius: var(--radius-input);
	}
	.ins-shell :global(.ins-axes .dn-wrap:not(.dn-focus):not(.dn-scrub):hover) {
		border-color: var(--border-strong);
	}
	.ins-shell :global(.ins-axes .dn-input) {
		font-family: var(--font-ui-mono);
		font-size: var(--fs-badge);
		color: var(--text);
	}
	.ins-shell :global(.ins-axis-x) {
		color: var(--axis-x);
	}
	.ins-shell :global(.ins-axis-y) {
		color: var(--axis-y);
	}
	.ins-shell :global(.ins-axis-z) {
		color: var(--axis-z);
	}
	@media (max-width: 639.98px) {
		/* 16px labels on a phone: a wider label column so "Position" never breaks */
		.ins-transform {
			--prop-label-w: 76px;
		}
		.ins-shell :global(.ins-axes .dn-input) {
			font-size: var(--fs-input);
		}
	}
	/* 16-Q6: the three snapping rows line up — label | chips | field in ONE grid, so
	   the numeric boxes share an edge no matter how many preset chips a row has */
	.snap-row {
		display: grid;
		grid-template-columns: 4.25rem minmax(0, 1fr) 3.75rem;
		align-items: center;
		gap: 0.25rem;
	}
	.snap-chips {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 0.25rem;
	}
	.snap-field {
		width: 3.75rem;
	}
	/* the preset chips must fit on ONE line in a 320px panel — the shared ui-chip
	   padding + uppercase tracking pushed the fourth one onto a second row */
	.snap-chips button {
		padding-inline: 0.3rem;
		letter-spacing: 0;
	}
	/* 19-B: a label line for a control that owns its own full width (the target
	   cloud) — same type scale as a .snap-row label, with the state on the right */
	.snap-sub {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem;
	}
	.snap-sub-hint {
		font-size: 10px;
		font-style: italic;
		/* 36 U1: theme ink (2.5:1 on the light theme's white drawer) */
		color: var(--text-muted);
	}
	/* five PEER toggles, not presets: right-aligning them in the numeric grid
	   stranded the fifth chip on a line of its own against the right edge */
	.snap-cloud {
		display: flex;
		flex-wrap: wrap;
		gap: 0.25rem;
	}
	.snap-cloud button {
		padding-inline: 0.3rem;
		letter-spacing: 0;
	}
	/* the pick ACTION: full width, so the armed state is unmissable and the long
	   label never has to compete with the mode chips for room */
	.snap-action {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 0.35rem;
		width: 100%;
		padding: 0.3rem 0.5rem;
		border-radius: 0.375rem;
		border: 1px dashed var(--border-strong);
		background: color-mix(in srgb, var(--surface-hover) 45%, transparent);
		color: var(--text-2);
		font-size: 11px;
	}
	.snap-action:hover {
		background: var(--surface-hover);
		color: var(--text);
	}
	.snap-action-armed,
	.snap-action-armed:hover {
		background: var(--accent-fill);
		border-style: solid;
		border-color: var(--accent);
		color: var(--on-accent);
	}
	.snap-group {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem;
		margin-top: 0.35rem;
		padding-top: 0.4rem;
		border-top: 1px solid var(--border);
	}
	.snap-group-hint {
		font-size: 10px;
		font-style: italic;
		color: var(--text-muted);
	}
	.snap-status {
		display: flex;
		align-items: center;
		gap: 0.4rem;
		padding: 0.3rem 0.45rem;
		border-radius: 0.375rem;
		border: 1px solid transparent;
	}
	.snap-status-text {
		font-size: 11px;
		font-weight: 600;
	}
	.snap-status-hint {
		flex: 1;
		min-width: 0;
		font-size: 10px;
		font-style: italic;
		color: var(--text-muted);
	}
	.snap-status-armed {
		background: color-mix(in srgb, var(--accent) 14%, transparent);
		border-color: color-mix(in srgb, var(--accent) 45%, transparent);
	}
	.snap-status-armed .snap-status-text {
		color: var(--accent-text);
	}
	.snap-status-picked {
		background: color-mix(in srgb, var(--ink-good) 12%, transparent);
		border-color: color-mix(in srgb, var(--ink-good) 35%, transparent);
	}
	.snap-status-picked .snap-status-text {
		color: var(--ink-good);
		margin-right: auto;
	}

	/* SH5: the shader-driven notice. Purple echoes the shader editor's Utility accent, and
	   it reads as informative rather than as an error. */
	.shader-driven {
		display: flex;
		flex-direction: column;
		gap: 5px;
		margin: 2px 0;
		padding: 6px 7px;
		border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent);
		border-radius: 5px;
		background: color-mix(in srgb, var(--accent) 10%, transparent);
	}
	.shader-driven-text {
		font-size: 10px;
		line-height: 1.35;
		color: var(--accent-text);
	}
	.shader-driven-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 5px;
	}
	.shader-driven-actions button {
		font-size: 10px;
		padding: 2px 7px;
	}
</style>
