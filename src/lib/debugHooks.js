// The debug hook — the table behind `window.__tp.test.v1` (the test facade; called `__stores` in the
// notes below, and published under that name on `window` until 1.98), how e2e suites (and a curious
// developer) reach the app's singletons. Opt-in: App.svelte installs it only when safeStorage holds `debugStores`.
//
// 34 R4 (A2): ONE ROW PER HOOK, its name and its loader on the same line. This replaced App.svelte's
// three POSITIONAL tails (a Promise.all import list, a destructured parameter list and the
// `window.__stores` object literal) that every lane edited and every merge could silently shift —
// a missing binding bound each later module to its neighbour's name with no error anywhere. A row
// cannot shift: add `['name', () => import('./x')]` anywhere in the list (order does not matter;
// names must be unique — the debug-hooks suite checks). `'*'` SPREADS a module's exports straight
// onto `__stores` (the three stores, as before); every named row is applied after them, so a named
// hook wins a clash exactly as it did in the old object literal.
//
// The loaders stay DYNAMIC on purpose: this table must never pull ~200 modules into the boot graph
// of a session that did not ask for the hook. Code that already holds an object can publish it with
// `registerDebugHook(name, obj)` (before or after the install) instead of adding a row.

// 94 SP1: the runtime registry lives in a leaf (the play entry imports it without this table)
import { safeStorage } from './safeStorage';
import { attachDebugHookTable, registeredDebugHooks as registered, registerDebugHook } from './debugHookRegistry.js';
export { registerDebugHook };

/** @type {[string, () => Promise<any>][]} */
export const DEBUG_HOOKS = [
	['*', () => import('../stores/sceneStore')],
	['*', () => import('../stores/appStore')],
	['*', () => import('../stores/flowStore')],
	// 102 M7: constraints + IK (the runtime's state + the write path)
	['constraints', () => import('./rig/constraintRuntime.js')],
	['constraintEdit', () => import('./rig/constraintEdit.js')],
	// 34 R2: the game kit (kit, kitDebug, kitAuthorityId)
	['kit', () => import('./kit/runtime.js')],
	// 55: the pure authority pick, so a suite can re-run it on a page's live facts
	['kitAuthority', () => import('./kit/authority.js')],
	// 34 R2 (kit-entities): entities drawn / world / api (kitEntitiesDebug, kitEntitiesApi, entityOfObject)
	['kitEntities', () => import('./kit/entityApp.js')],
	// 34 R3 (D1/D2): behaviours (runtime, behaviourStatus, behavioursDebug)
	// 102-boot-diet: app.js's exports, and a test page's behaviours START as they did at boot before the
	// lane (app.js now loads on demand: behaviours/load.js)
	['behaviours', () => import('./behaviours/debugHook.js')],
	// 69: the sandbox engine (sandboxReady / loadSandbox / sandboxLoadError) — probes on built apps
	['sandbox', () => import('./sandbox/engine.js')],
	['madeHere', () => import('./sandbox/madeHere.js')],
	['meshEdit', () => import('./meshEdit')],
	['perf', () => import('./perf/recorder')],
	['perfDetailed', () => import('./perf/detailed')],
	['perfBeacon', () => import('./perf/beacon')],
	['errorReports', () => import('./errorReports')],
	// 54i aa: the lazy-chunk retry + new-version notice (chunkReloadDebug)
	['chunkReload', () => import('./chunkReload.js')],
	['hideMyIp', () => import('./hideMyIp')],
	['peerRateGate', () => import('./peerRateGate')],
	['playGuest', () => import('./playGuest')],
	['staleModules', () => import('./staleModules')],
	['perfMoment', () => import('./perf/moment')],
	// 95 SM1-SM3: Share a moment — the stores (setting, status, open); the buffer itself publishes
	// `momentBuffer` through registerDebugHook when the first Play loads it
	['momentStores', () => import('./moment/momentStores.js')],
	['problemReport', () => import('./problemReport')],
	// 104 D1: Scan my room (scanMyRoom, readRoom, applyRoom, roomScanDebug.last())
	['roomScan', () => import('./vr/roomScan.js')],
	['profilerView', () => import('./perf/profilerView')],
	['profilerModel', () => import('./perf/profilerModel.js')],
	['vrRecIndicator', () => import('./vr/vrRecIndicator')],
	// 36 U3b/I5: the tour engine (tours, activeTour, toursDebug) + the built-in tours
	['tours', () => import('./tours/index.js')],
	['toursBuiltin', () => import('./tours/builtin.js')],
	// 76 FW1: the first-win quest (start / choose / debug) + its local state
	['firstWin', () => import('./onboarding/firstWin.js')],
	['onboardState', () => import('./onboarding/onboardState.js')],
	['funnel', () => import('./onboarding/funnel.js')],
	// 39: drag to place — the preview setting, the measured dims, the pack downloads, the ghost
	['placementPrefs', () => import('./placementPrefs.js')],
	// uir-people: the optional status (Available / Busy / Away) and its roster merge
	['peoplePresence', () => import('./peoplePresence.js')],
	['placementDims', () => import('./placementDims.js')],
	['packCache', () => import('./packCache.js')],
	// 60 Q6: the local asset cache (OPFS) — index, stats, clear, persist
	['assetCache', () => import('./assetCache.js')],
	['placeGhost', () => import('./placeGhost.js')],
	['vrPlace', () => import('./vr/placeRay.js')],
	['vrAssetBrowser', () => import('./vr/assetBrowser.js')],
	// 74 VH1: the logic graph as a VR panel · VH3: the agent presence marker
	['vrLogic', () => import('./vr/logicPanel.js')],
	['agentPresence', () => import('./agentPresence.js')],
	['vrHands', () => import('./vr/handInput.js')],
	['tourVR', () => import('./tours/vrPanel.js')],
	// 67: agent panels on a person's page + the headset board
	// 67: agentPanelsVR resolves to agentPanels.js, which re-exports the VR board (one lazy chunk)
	['agentPanels', () => import('./agentPanels.js')],
	['agentPanelsVR', () => import('./agentPanels.js')],
	// 67 S2: the scene's own panels (store: boot leaf); the runner rides agentPanels.js (scenePanelsDebug)
	['scenePanels', () => import('./scenePanels.js')],
	// 36-share (B13): the recorder + its stores
	// light-add-freeze: how each added light was let into the pictures (lightArrivalDebug)
	['lightArrival', () => import('./render/lightArrival.js')],
	['recording', () => import('./recording/recorder.js')],
	['recordingStores', () => import('./recording/recordingStores.js')],
	['webmDuration', () => import('./recording/webmDuration.js')],
	// 65 M4/M7: the frame-exact export (startExport, cancelExport, exportDebug, exportCaps)
	['videoExport', () => import('./recording/offlineRender.js')],
	// 36 A2: the offerSession decision (xrOfferMode, xrOfferEnabled, xrOfferDebug)
	['xrOffer', () => import('./xrOffer')],
	// 36-avatars: rigged avatars (avatarsDebug, avatarInstances, avatarIkPeers, avatarPreview) + assets/catalog
	['avatars', () => import('./avatars/avatarState.js')],
	['avatarAssets', () => import('./avatars/assets.js')],
	['avatarCatalog', () => import('./avatars/catalog.js')],
	// 57: characters — humanoid maps + applied clips, provenance / licence flags, the dialogs' open state
	['humanoidRig', () => import('./humanoid/humanoidRig.js')],
	['provenance', () => import('./provenance.js')],
	['characterUi', () => import('./characterUi.js')],
	// (characterLooks -- 41 G9's presets / Custom / Surprise me -- publishes from MenuModals.svelte: editor-boot-room)
	['perfLiveSource', () => import('./perf/liveSource')],
	['perfLiveSink', () => import('./perf/liveSink')],
	['perfLiveWire', () => import('./perf/liveWire')],
	['vrControls', () => import('./vr/vrControls')],
	['autosave', () => import('./autosave')],
	// 60 Q4: files shared into the app / opened from the OS (lastLaunch, receiveLaunchFiles, readShareInbox)
	['launchInbox', () => import('./launchInbox.js')],
	// 36 B14: named checkpoints / the version timeline (checkpoints, checkpointsDebug, saveCheckpoint…)
	['checkpoints', () => import('./checkpoints')],
	['voiceChat', () => import('./voiceChat')],
	['audioEngine', () => import('./audioEngine')],
	['musicClock', () => import('./musicClock')],
	['audioDevices', () => import('./audioDevices')],
	['audioPatch', () => import('./audioPatch')],
	['vrPatch', () => import('./vr/vrPatch')],
	['musicToolbox', () => import('./musicToolbox')],
	// 75 MU1: Web MIDI input (midiState, handleMidiMessage, parseMidi, midiDebug…)
	['midiInput', () => import('./midiInput')],
	// 75 MU2: the piano roll (rollFor, setRoll, pianoRollPick, notesStartingAt, pianoRollDebug…)
	['pianoRoll', () => import('./pianoRoll')],
	['micCapture', () => import('./micCapture')],
	['annotationsHandler', () => import('./annotationsHandler')],
	['noteHistory', () => import('./noteHistory')],
	['flowRuntime', () => import('./flowRuntime')],
	// 78 F27: the starter recipes (door, walk-up door, bell, guard)
	['starterRecipes', () => import('./starterRecipes.js')],
	['gameAnnounce', () => import('./gameAnnounce')],
	// 48 D1: the node graph debugger (stores + requests; the runtime half is flowRuntime.flowDebugRuntime)
	['flowDebug', () => import('./flowDebug.js')],
	['history', () => import('./history')],
	['historyGesture', () => import('./historyGesture')],
	['materialsHandler', () => import('./materialsHandler')],
	['materialMaps', () => import('./materialMaps')],
	['reliefRuntime', () => import('./relief/reliefRuntime.js')],
	['reliefActions', () => import('./meshBake.js')],
	// 105-slots: slotsOf, removeSlot / moveSlot / renameSlot / duplicateSlot / setSlotOff / replaceSlotMaterial
	['materialSlots', () => import('./materialSlots.js')],
	['slotDraw', () => import('./slotDraw.js')],
	['slotDrawLayer', () => import('./slotDrawLayer.js')],
	['materialMapTextures', () => import('./materialMapTextures.js')],
	// 37 R5: material presets (materialPresets, peerMaterialPresets, applyMaterialPreset, materialPresetsDebug…)
	['materialPresets', () => import('./materialPresets')],
	// 40 F16: the look tier (materialTiersDebug, pinMaterialTier, applyMaterialTiers)
	['materialTiers', () => import('./materialTiers.js')],
	// 40 F15: the motion nodes (motionNodesDebug, resetMotionNodes)
	['motionNodes', () => import('./motion/motionNodes.js')],
	// 96 R2: the bones a script holds posed (suite: a stopped script returns them to rest)
	['scriptBones', () => import('./sandbox/scripts.js')],
	// 85 N1/N2/N4: the swing / tween / light nodes (tweenNodesDebug, lightNodesDebug) + the pure core
	['tweenNodes', () => import('./motion/tweenNodes.js')],
	['lightNodes', () => import('./motion/lightNodes.js')],
	['tweenCore', () => import('./motion/tweenCore.js')],
	// 85 N5: Wind Sway + Flowing Water
	['swayNodes', () => import('./motion/swayNodes.js')],
	// scene wind: the live field and the scattered plants in it
	['windField', () => import('./wind/windField.js')],
	['scatterWind', () => import('./wind/scatterWind.js')],
	// cloth and ropes: the settings' write path (loadSoft() gives the runtime)
	['softProps', () => import('./softbody/softProps.js')],
	// 85 N3: Ambient Animal
	['ambientNodes', () => import('./motion/ambientNodes.js')],
	// 85 I1: a Grabbable's return glides (suites read grabReturnDebug)
	['grabReturn', () => import('./grabReturn.js')],
	// 85 I2: Highlight + Press Button, and what this device points at
	['pressNodes', () => import('./motion/pressNodes.js')],
	['hoverState', () => import('./hoverState.js')],
	// 85 I3: Sit Spot
	['sitSpot', () => import('./sitSpot.js')],
	['objectActions', () => import('./objectActions')],
	['commandsHandler', () => import('./commandsHandler.svelte')],
	['moduleSDK', () => import('./moduleSDK')],
	['moduleLifecycle', () => import('./sdk/lifecycleEnv.js')],
	['drawMode', () => import('./drawMode')],
	['pathCapture', () => import('./pathCapture')],
	// 78: the capture stack (F5), Animate in editor (F6), live card states (F7), the flow lint (F24)
	['captureStack', () => import('./captureStack')],
	['editorMotion', () => import('./editorMotion')],
	['nodeLiveState', () => import('./nodeLiveState')],
	['flowLint', () => import('./flowLint.js')],
	['lockControl', () => import('./lockControl')],
	['lockHeld', () => import('./lockHeld')],
	['lockIdle', () => import('./lockIdle')],
	['lockMode', () => import('./lockMode')],
	['rosterOrigin', () => import('./rosterOrigin')],
	['sessionClock', () => import('./sessionClock')],
	['prefabs', () => import('./prefabs')],
	['prefabLinks', () => import('./prefabLinks')],
	['prefabSync', () => import('./prefabSync')],
	['prefabLibrary', () => import('./prefabLibrary')],
	['physics', () => import('./physics')],
	// 78 F2: the hover sampler's view (hoverInputDebug)
	['hoverInput', () => import('./hoverInput')],
	// 36-sim: buoyancy/jiggle/fluid/splash state
	['sim', () => import('./sim/debug.js')],
	// 49-fluid W2: the GPU fluid switch + verdict (gpuFluidDebug, remeasureGpuFluid, loseGpuDeviceForTest)
	['fluidGpu', () => import('./sim/fluidGpuHost.js')],
	// 36-fb-water S8: the undoable "Start simulation on load"
	['simOnLoad', () => import('./sim/simOnLoadHistory.js')],
	['joints', () => import('./joints')],
	['possess', () => import('./possess')],
	['handModels', () => import('./handModels')],
	['terrainSculpt', () => import('./terrainSculpt')],
	// 47 T1/T2: terrain paint + scatter (the brushes / undo / wire) and the look (shader, instances)
	['terrainPaint', () => import('./terrainPaint')],
	['terrainSurface', () => import('./terrainSurface')],
	['terrainPaintCore', () => import('./terrainPaintCore')],
	// 51 E4/E5: editing scatter instances (tools, selection, gizmo) and its pure half
	['scatterEdit', () => import('./scatterEdit')],
	['scatterEditCore', () => import('./scatterEditCore')],
	['scatterConvert', () => import('./scatterConvert')],
	['scatterColliders', () => import('./scatterColliders')],
	['terrainScatterCore', () => import('./terrainScatterCore')],
	// 51 E1: the scatter source catalog (pack items, prefabs + objects as their look)
	['scatterSources', () => import('./scatterSources')],
	['scatterThin', () => import('./scatterThin')],
	['userModules', () => import('./userModules')],
	['environment', () => import('./environmentEdit.js')],
	['storm', () => import('./storm/stormRuntime.js')],
	// 37-hdri: the HDRI layer (hdriDebug, installHdriLayer) + its leaf stores (skyEnv, envToneMapping, hdriStatus) + the pure core
	['hdri', () => import('./hdri/hdriRuntime.js')],
	['hdriStores', () => import('./hdri/skyEnv.js')],
	['hdriCore', () => import('./hdri/hdriCore.js')],
	['hdriPrefs', () => import('./hdri/hdriPrefs.js')],
	['hdriSky', () => import('./hdri/skyFetch.js')],
	['sceneMusic', () => import('./sceneMusic')],
	['animatedImports', () => import('./animatedImports')],
	// 57 M1: .tpanim clip assets (format, binder, humanoid map)
	['tpanim', () => import('./tpanim/format.js')],
	['clipAssets', () => import('./tpanim/clipAssets.js')],
	['motionKit', () => import('./tpanim/motionKit.js')],
	['humanoidMap', () => import('./tpanim/humanoidMap.js')],
	// 57 M3/M8/M11: clip edits + ops, the Animation states graph + runtime
	['clipEdit', () => import('./tpanim/clipEdit.js')],
	['clipOps', () => import('./tpanim/clipOps.js')],
	// 96 R7: bake a script's poses to a clip; the clip download (Object > Download)
	['scriptBake', () => import('./tpanim/scriptBake.js')],
	['characterDownload', () => import('./download/characterDownload.js')],
	['animGraph', () => import('./tpanim/animGraph.js')],
	['animGraphRuntime', () => import('./tpanim/animGraphRuntime.js')],
	['fileHandler', () => import('./fileHandler.svelte')],
	['fileWindows', () => import('./fileWindows')],
	['imageEditor', () => import('./image/imageEditor')],
	['imageOps', () => import('./image/imageOps')],
	['imageVersions', () => import('./image/imageVersions')],
	// 105-noise: the noise generator, its worker pool and the slot fill (image-noise suite)
	['noiseCore', () => import('./image/noiseRun')],
	['noiseRun', () => import('./image/noiseRun')],
	['noiseFill', () => import('./image/noiseFill')],
	['sceneBounds', () => import('./sceneBounds')],
	['cameraClip', () => import('./cameraClip')],
	['ping', () => import('./ping')],
	['sessions', () => import('./sessions')],
	['geometryEdit', () => import('./geometryEdit')],
	['lightParams', () => import('./lightParams')],
	// mac-shadow-cubes: the shadow-map scheduler's counters and its A/B switch (shadow-updates suite, perf-shadows.cjs)
	['shadowUpdates', () => import('./render/shadowUpdates.js')],
	// 107b-int-3: the connector dispatcher's read-scope call list + its look-only scrub (connector-read-ids-107b)
	['connectorDispatcher', () => import('./connector/dispatcher.js')],
	// 46-media R1: the budgeted shadow (claims, fit state) — the perf gate reads shadowsKeptInXR
	['shadowClaims', () => import('./shadowClaims')],
	['shadowBudget', () => import('./shadowBudget')],
	// 46-media H1: HEIC import (heicDebug: was the decoder ever started, how many photos it made)
	['heic', () => import('./heic.js')],
	['shadowDefaults', () => import('./shadowDefaults')],
	['palette', () => import('./palette')],
	['viewModeCtl', () => import('./viewMode')],
	['inputRuntime', () => import('./inputRuntime')],
	['shortcutsRegistry', () => import('./shortcuts')],
	// 2.0 train 1: the lock suites load the lazy game modules (TEMP-19) before they take inventory
	['gameModules', () => import('./gameModules')],
	// 103 H4/H5/H10: the fly prefs and the start-at-once engine (modalTransformState)
	['flyPrefs', () => import('./flyPrefs')],
	['modalTransform', () => import('./modalTransform')],
	// 103 H7: the gizmo styles (prefs, the row 8 cycle) and the faces' test seam (describeFace)
	['gizmoPrefs', () => import('./gizmo/gizmoPrefs')],
	['gizmoFaces', () => import('./gizmo/faces')],
	['gizmoHide', () => import('./gizmo/gizmoHide')],
	// gizmo orientation (World / Local / Face / Custom): the stores and the actions the Inspector and the chip call
	['gizmoOrientation', () => import('./gizmo/gizmoOrientationHook.js')],
	['orientationActions', () => import('./gizmo/orientationActions.js')],
	['keyScope', () => import('./keyScope')],
	// 36 F3/F4: the window-chrome rules (isHeaderDrag, windowDragActive)
	['windowGrip', () => import('./windowGrip')],
	['windowBodyDrag', () => import('./windowBodyDrag')],
	['windowMenu', () => import('./windowMenu')],
	['windowFocus', () => import('./windowFocus')],
	['nodeGroups', () => import('./nodeGroups')],
	['nodeEditorActions', () => import('./nodeEditorActions')],
	['themes', () => import('./themes')],
	// 53 A1 / A5: the UI scale + reduced-motion settings
	['uiScale', () => import('./uiScale')],
	['settingsReset', () => import('./settings/resetCategory')],
	['motion', () => import('./motion')],
	['captionsPref', () => import('./captionsPref')],
	// 77 C1/C2: the caption bus + subtitles, the engine registry, the (lazy) caption jobs + file formats
	['captions', () => import('./captions')],
	['captionEngines', () => import('./captionEngines')],
	['captionJobs', () => import('./captionJobs')],
	['subtitleFormat', () => import('./subtitleFormat')],
	['captionBurn', () => import('./captionBurn')],
	['liveCaptions', () => import('./liveCaptions')],
	['liveCaptionCapture', () => import('./liveCaptionCapture')],
	['phoneShell', () => import('./ui/phoneShell.js')],
	// 42 I5: the phone bar list (phoneBar / setBar) and More's three chrome switches
	['phoneBar', () => import('./ui/phoneBar.js')],
	['phonePrefs', () => import('./ui/phonePrefs.js')],
	// 42 I8/I9: the top-right / touch slots (toolbar-slots-42)
	['toolbarSlots', () => import('./toolbarSlots')],
	['textSelection', () => import('./textSelection')],
	['vrRadialMenu', () => import('./vr/vrRadialMenu')],
	['menuList', () => import('./vr/menuList.js')],
	['vrBindings', () => import('./vr/bindings.js')],
	['cardArm', () => import('./vr/cardArm.js')],
	['vrSettingsSchema', () => import('./vr/settingsSchema.js')],
	['vrMyStyleState', () => import('./vr/myStyleState.js')],
	['vrDollhouse', () => import('./vr/dollhouse.js')],
	['vrWorldSnap', () => import('./vr/worldSnap.js')],
	['vrSculpt', () => import('./vr/sculpt.js')],
	// 52 V1/V2: VR measure (the laser tool + its leaf) and the build-tool radial entries (Arrange's runArrange)
	['vrMeasure', () => import('./vr/measure.js')],
	['vrMeasureCore', () => import('./vr/vrMeasureCore')],
	['vrBuildRings', () => import('./vr/buildRings.js')],
	['align', () => import('./align')],
	['vrTourTargets', () => import('./vr/tourTargets.js')],
	['vrPrefs', () => import('./vr/prefs.js')],
	// 53 (A7): recenter + the lift / recenter counts
	['vrLocomotion', () => import('./vr/locomotion.js')],
	['vrPalette', () => import('./vr/vrPalette')],
	['vrWindowPoses', () => import('./vr/vrWindowPoses')],
	['vrKeyboard', () => import('./vr/vrKeyboard')],
	['vrAiPanel', () => import('./vr/aiPanel.js')],
	['aiStt', () => import('./ai/stt.js')],
	['sttCapture', () => import('./ai/sttCapture.js')],
	// fw-voice-replies: spoken replies have no hook of their own (a hook's import() would make them a build file): the
	// engines and the queue are aiAssistant.speech.tts / .ttsPlayback, the switch and its stores aiAssistant.speech.state.*
	// (no ['aiState', import()] row: it would cost the boot a namespace object for a module that is bundled statically)
	['faceEdit', () => import('./faceEdit')],
	['meshToolParams', () => import('./meshToolParams')],
	['avatarModel', () => import('./avatarModel')],
	['explorer', () => import('./explorer')],
	// 47-cc0: the CC0 asset browser — import paths + jobs, the window's leaf stores, the pure core
	['cc0', () => import('./cc0/cc0Import.js')],
	['cc0State', () => import('./cc0/assetBrowserState.js')],
	['cc0Core', () => import('./cc0/cc0Core.js')],
	['cc0Fetch', () => import('./cc0/cc0Fetch.js')],
	['bottomDock', () => import('./bottomDock')],
	['dockMenu', () => import('./dockMenu')],
	['phoneDock', () => import('./phoneDock')],
	// 42 I6/I14: the hosted dock tabs, focus mode
	['dockHost', () => import('./dockHost')],
	['focusMode', () => import('./focusMode')],
	['explorerDrop', () => import('./explorerDrop')],
	['flyMode', () => import('./flyMode')],
	// 105 T1: the Explorer drop target (desktop drag + touch long-press drop) and the shared Explorer picker
	['explorerDropTarget', () => import('./explorerDropTarget.js')],
	['explorerPick', () => import('./explorerPick.js')],
	['assetShare', () => import('./assetShare')],
	['soundRuntime', () => import('./soundRuntime')],
	// world sounds: the eager door (worldSoundsNow() is the loaded half) + the surface write
	['worldSound', () => import('./worldSound/door.js')],
	// 102b-sound: a scene's sound trims / fades (soundEdits, setSoundEdit, editedBuffer)
	['soundEdits', () => import('./soundEdits')],
	['dungeonPlay', () => import('./dungeonPlay')],
	['modelLoader', () => import('./modelLoader')],
	['sceneAssets', () => import('./sceneAssets')],
	['THREE', () => import('three')],
	['GLTFExporterModule', () => import('three/addons/exporters/GLTFExporter.js')],
	['snapping', () => import('./snapping')],
	['flowSockets', () => import('./flowSockets')],
	['networkQuality', () => import('./networkQuality')],
	['packs', () => import('./packs')],
	['customNodes', () => import('./customNodes')],
	['convertToCode', () => import('./convertToCode')],
	['nodeVersions', () => import('./nodes/nodeVersions')],
	['formatUpgrades', () => import('./format/upgrades.js')],
	['sceneFields', () => import('./format/sceneFields.js')],
	['nodesHandler', () => import('./nodesHandler')],
	['nodeLibrary', () => import('./nodes/library/libraryState.js')],
	['nativeTable', () => import('./nodes/library/codeNodes.js')],
	['nodeCatalog', () => import('./nodeCatalog')],
	['objectMenu', () => import('./objectMenu')],
	['animationPreview', () => import('./animationPreview')],
	['aiProviders', () => import('./ai/providers')],
	['aiTools', () => import('./ai/tools')],
	// 2.0 N1/N2: the node definition registry and the code generator (flow-code-view suite)
	['nodeRegistry', () => import('./nodes/index.js')],
	['flowCode', () => import('./nodes/flowCodeView.js')],
	['aiAssistant', () => import('./ai/assistant')],
	['meshProviders', () => import('./ai/meshProviders')],
	['toolStatus', () => import('./tools/toolStatus.js')],
	['toolLinks', () => import('./tools/toolLinks.js')],
	['meshJobs', () => import('./ai/meshJobs')],
	['flowGraphsCtl', () => import('./flowGraphs')],
	['aiFlowTools', () => import('./ai/flowTools')],
	// 37 (R6): socket add/remove + the switcher type
	['variadic', () => import('./variadicEdit.js')],
	// 36 F10: where the node editor opens (saved views, the setting)
	['flowView', () => import('./flowView')],
	['objectFlow', () => import('./objectFlow')],
	['peerServer', () => import('./peerServer')],
	['cloudHooks', () => import('./cloudHooks')],
	['cloudPlugin', () => import('./cloudPlugin')],
	// 102 M4: anonymous play statistics (the tracker's view + a flush as a hide would do)
	['playStats', () => import('./play/playStats')],
	['connectionState', () => import('./connectionState')],
	['peerApproval', () => import('./peerApproval')],
	['inviteStore', () => import('./inviteStore')],
	['agentLog', () => import('./agentLog')],
	// mesh-undo-agents: heldSteps (what the log's lines keep)
	['agentLogRecorder', () => import('./agentLogRecorder.js')],
	// 56 C1: the agent chat window; `tpchatStore` = the same module as `tpchats` below (56-chat's suites read it by this name)
	['agentChat', () => import('./agentChat')],
	['tpchatStore', () => import('./chat/tpchatStore.js')],
	// uir-chat: the one Chat window's tab routing + the chats this device keeps
	['chatWindow', () => import('./chat/chatWindow.js')],
	['chatSaves', () => import('./chat/chatSaves.js')],
	// 86: the Claude connector's UI state (a leaf — the connector itself stays a lazy chunk)
	['connectorStore', () => import('./connector/connectorStore.js')],
	['peerModeration', () => import('./peerModeration')],
	['peerHide', () => import('./peerHide')],
	['peerFacts', () => import('./peerFacts')],
	['particleRuntime', () => import('./particleRuntime')],
	['particleActions', () => import('./particleActions')],
	['particlePresets', () => import('./particlePresets')],
	['waterVolumes', () => import('./water/volumes.js')],
	['waterRuntime', () => import('./water/waterRuntime.js')],
	['waterPresets', () => import('./water/presets.js')],
	['waterActions', () => import('./water/waterActions.js')],
	['waterPrefs', () => import('./water/waterPrefs.js')],
	['waterSdk', () => import('./sdk/index.js')],
	['waterVrPanels', () => import('./vr/panels.js')],
	['version', () => import('./version')],
	['whatsNew', () => import('./whatsNew')],
	['confirmDialog', () => import('./confirmDialog')],
	['scenePhysics', () => import('./scenePhysics')],
	['playInteract', () => import('./playInteract')],
	// 37: the module pointer seam (DEVX #29)
	['modulePointer', () => import('./modulePointer.js')],
	['moveSmoothing', () => import('./moveSmoothing')],
	['knock', () => import('./knock')],
	['playSettings', () => import('./playSettings')],
	['colliderSpec', () => import('./colliderSpec')],
	['colliderHelpers', () => import('./colliderHelpers')],
	['jointHelpers', () => import('./jointHelpers')],
	['areaRingHelpers', () => import('./areaRingHelpers')],
	['colliderDecompose', () => import('./colliderDecompose')],
	['colliderEdit', () => import('./colliderEdit')],
	['editSession', () => import('./editSession')],
	['trackpadNav', () => import('./trackpadNav')],
	['vrSleeve', () => import('./vr/vrSleeve')],
	['gridSettings', () => import('./gridSettings')],
	['viewPrefs', () => import('./viewPrefs')],
	['frameVisible', () => import('./frameVisible')],
	['cameraBookmarks', () => import('./cameraBookmarks')],
	['cameraObjects', () => import('./cameraObjects')],
	// section-cut (already in the boot graph: Scene imports it)
	['sectionCuts', () => import('./sectionCuts')],
	['cameraHelpers', () => import('./cameraHelpers')],
	['onionSkin', () => import('./onionSkin')],
	['cameraPreview', () => import('./cameraPreview')],
	['addObjects', () => import('./addObjects')],
	['cameraPip', () => import('./cameraPip')],
	// 43 K5: the shared PiP renderer + the maximized dock's viewport PiP
	['pipViews', () => import('./pipViews')],
	['viewportPip', () => import('./viewportPip')],
	['inputDevice', () => import('./inputDevice')],
	['sceneTemplates', () => import('./sceneTemplates')],
	// 100 C1: the Cinematic view (state; `cinematicView()` returns the lazy half's debug/e2e surface)
	['cinematicState', () => import('./cinematic/cinematicState.js')],
	['bvhPicking', () => import('./bvhPicking')],
	['multiTransform', () => import('./multiTransform')],
	['objectOrigin', () => import('./objectOrigin')],
	['moduleGallery', () => import('./moduleGallery')],
	['moduleInstallJobs', () => import('./moduleInstallJobs')],
	['uvEditor', () => import('./uvEditor')],
	// 102 M6: paint on meshes (the lazy painter + its prefs leaf)
	['meshPaint', () => import('./meshPaint')],
	['meshPaintPrefs', () => import('./meshPaintPrefs')],
	// 103 H2: pen / finger rule
	['penInput', () => import('./penInput')],
	['brushTouch', () => import('./brushTouch.js')],
	['uvUnwrap', () => import('./uvUnwrap')],
	['meshTopology', () => import('./meshTopology')],
	['meshBoolean', () => import('./meshBoolean')],
	['meshSession', () => import('./meshSession.js')],
	['subdivProp', () => import('./subdivProp')],
	['meshBudget', () => import('./meshBudget')],
	['proportional', () => import('./proportional')],
	['proportionalRing', () => import('./proportionalRing')],
	['scenePick', () => import('./scenePick')],
	['snapEngine', () => import('./snapEngine')],
	// 47 M1/M2: the measure tool (chains, pins, snap pref) and its pure arithmetic
	['measure', () => import('./measure')],
	['measureCore', () => import('./measureCore')],
	['measureItems', () => import('./measureItems')],
	['meshPivot', () => import('./meshPivot')],
	['selectionPrefs', () => import('./selectionPrefs')],
	['editOverlays', () => import('./editOverlays')],
	['objectPermissions', () => import('./objectPermissions')],
	['scenePost', () => import('./scenePost')],
	// 98 P1: the bake record + job, the runner and the apply side (each loads only when asked)
	['sceneBake', () => import('./sceneBake')],
	['bakeRunner', () => import('./bake/bakeRunner.js')],
	['bakeApply', () => import('./bake/bakeApply.js')],
	['postEffects', () => import('./postEffects')],
	['proPresets', () => import('./post/proPresets.js')],
	['finishCore', () => import('./post/finishCore.js')],
	['finishEffects', () => import('./post/finishEffects.js')],
	// 106: shadow quality (the pure table + the lazy Soft / Far half)
	['shadowLevelParams', () => import('./shadows/shadowLevelParams.js')],
	['shadowLevels', () => import('./shadows/shadowLevels.js')],
	['wetRuntime', () => import('./weather/wetRuntime.js')],
	['wetActions', () => import('./weather/wetActions.js')],
	['hairRuntime', () => import('./hair/hairRuntime.js')],
	['hairActions', () => import('./hair/hairActions.js')],
	['hairCore', () => import('./hair/hairCore.js')],
	['furRuntime', () => import('./fur/furRuntime.js')],
	['furActions', () => import('./fur/furActions.js')],
	['furCore', () => import('./fur/furCore.js')],
	// 106 S2b: the Contact shadows cost meter
	['contactCost', () => import('./shadows/contactCost.js')],
	['contactShadows', () => import('./shadows/contactShadows.js')],
	['traaPass', () => import('./post/traaPass.js')],
	['xrLook', () => import('./xrLook.js')],
	['xrLookCore', () => import('./xrLookCore.js')],
	// 77 L1: the film look (lens, focus pull, matte, live look props, tap-to-focus)
	['filmLook', () => import('./filmLook')],
	// boot-diet-195: filmLookCore's lazy per-frame half (matteBars, dofFromLens, ...) is its own hook (one import per row)
	['filmLookCore', () => import('./filmLookCore')],
	['filmLookMath', () => import('./post/filmLookMath')],
	['lookProps', () => import('./lookProps')],
	['focusPick', () => import('./focusPick')],
	['viewportOverrides', () => import('./viewportOverrides')],
	['postprocessing', () => import('postprocessing')],
	['shaderBackends', () => import('./shaderBackends')],
	['shaderGraph', () => import('./shaderGraph')],
	['shaderBake', () => import('./shaderBake.js')],
	['shaderCodeGuard', () => import('./shaderCodeGuard')],
	['shaderCodeReach', () => import('./shaderCodeReach.js')],
	['shaderSync', () => import('./shaderSync')],
	['shaderTextures', () => import('./shaderTextures')],
	['shaderCatalog', () => import('./shaderCatalog')],
	['units', () => import('./units')],
	['fieldMenu', () => import('./fieldMenu')],
	['postBackends', () => import('./postBackends')],
	['workspace', () => import('./workspace')],
	['uiLayouts', () => import('./uiLayouts')],
	['undoToast', () => import('./undoToast')],
	['docking', () => import('./docking')],
	['sidebars', () => import('./sidebars')],
	['sidebarHandles', () => import('./sidebarHandles')],
	['windowPrefs', () => import('./windowPrefs.js')],
	['deviceClass', () => import('./deviceClass.js')],
	['paneLocks', () => import('./ui/paneLocks.js')],
	// dock-fixes: the hosted windows' toggle tree + the Panels button (item 3 / item 8 suites)
	['panelToggles', () => import('./panelToggles')],
	['panelsButton', () => import('./panelsButton')],
	// 43 J9: dismissible tips (the phone More sheet's drag how-to) + Reset tips
	['tips', () => import('./tips')],
	// 43: the layout reloaders (a suite swaps the stored toolbar without reloading the page)
	['uiLayoutsCore', () => import('./uiLayoutsCore')],
	['editResume', () => import('./editResume')],
	['moduleRequirements', () => import('./moduleRequirements')],
	['hudDocs', () => import('./hudDocs')],
	['hudSync', () => import('./hudSync')],
	// 48 S1/S2: the Timeline — data, sync, player
	['sequences', () => import('./sequences')],
	// 56 C10: the scene's chats (.tpchat store + format)
	['tpchats', () => import('./chat/tpchatStore.js')],
	['tpchatCore', () => import('./chat/tpchatCore.js')],
	// 56 C8: the composer's picture pipeline (prepareImage, lastPrepare, composerPending) + its pure half
	['chatAttach', () => import('./chat/attachments.js')],
	['chatAttachCore', () => import('./chat/attachCore.js')],
	// 2.0 AGEN-17: the one import tool (importAssetTool; the model path importShapeTool)
	['importShape', () => import('./ai/importShape.js')],
	// 66 S4b: the file importer + its pure half + the scene cards
	['importFile', () => import('./ai/importFile.js')],
	['importFileCore', () => import('./ai/importFileCore.js')],
	['imageCards', () => import('./ai/imageCards.js')],
	// 56: fflate for the suites that look INSIDE an exported .tpscene / .tp (the app's own copy)
	['fflate', () => import('fflate')],
	['sequenceSync', () => import('./sequenceSync')],
	['sequencePlayer', () => import('./sequencePlayer')],
	// 68 V1: Film mode's leaf store (openFilm/closeFilm); the runtime registers `filmMode` itself when it loads (lazy)
	['filmState', () => import('./film/filmState')],
	// 68 V7: who is filming (presence) + the prop-playback ledger a presence pose sits in
	['filmPresence', () => import('./film/filmPresence')],
	['propPlayback', () => import('./propPlayback')],
	// 77: the cut's import path and in-page test clips (cutState() rides sequencePlayer)
	['cutImport', () => import('./cut/clipImport.js')],
	['cutTestClips', () => import('./cut/testClips.js')],
	['cutCore', () => import('./cutCore')],
	['idb', () => import('./idb')],
	['hudKinds', () => import('./hudKinds')],
	['hudImages', () => import('./hudImages')],
	['gameState', () => import('./gameState')],
	['gameSync', () => import('./gameSync')],
	['hudActions', () => import('./hudActions')],
	['moduleNodeIO', () => import('./moduleNodeIO')],
	['moduleToolboxes', () => import('./moduleToolboxes')],
	// 64 D1/D3: vector shapes (gate, record, path math, mesh, actions, tools, booleans, SVG)
	['vectorGate', () => import('./vector/vectorGate.js')],
	['vectorRecord', () => import('./vector/vectorRecord.js')],
	['vectorPath', () => import('./vector/vectorPath.js')],
	['vectorActions', () => import('./vector/vectorActions.js')],
	['vectorTool', () => import('./vector/vectorTool.js')],
	['vectorEdit', () => import('./vector/vectorEdit.js')],
	['vectorBoolean', () => import('./vector/vectorBoolean.js')],
	['vectorSvg', () => import('./vector/vectorSvg.js')],
	['vectorOps', () => import('./vector/vectorOps.js')],
	['vectorSvgActions', () => import('./vector/vectorSvgActions.js')],
	['vectorVR', () => import('./vector/vectorVR.js')],
	['vectorCurveActions', () => import('./vector/vectorCurveActions.js')],
	// 64-vector-edit (D5): snapping, arranging / layer order
	['vectorSnap', () => import('./vector/vectorSnap.js')],
	['vectorArrange', () => import('./vector/vectorArrange.js')],
	// 64-extrude: the extrude arrow (extrudeDebug / setDepth) + the mesh builder's debug (vectorMeshDebug)
	['vectorExtrude', () => import('./vector/vectorExtrude.js')],
	['vectorMesh', () => import('./vector/vectorMesh.js')],
	['splineTube', () => import('./splineTube')],
	['splineTool', () => import('./splineTool')],
	['splineEdit', () => import('./splineEdit')],
	['terrainCarve', () => import('./terrainCarve')],
	['flattenActions', () => import('./flattenActions')],
	['hudViewportDrag', () => import('./hudViewportDrag')],
	['gamepadPrefs', () => import('./gamepadPrefs')],
	['charController', () => import('./charController')],
	// 92-input GC4: the play views (playViewDebug / playViewKind / PLAY_VIEW_DEFAULTS)
	['playView', () => import('./playViewSeam.js')],
	// 92-input GC3: the pad bridge (padActionsDebug) + the device prompts follow (activeInput)
	['padActions', () => import('./padActions.js')],
	['hudRichText', () => import('./hudRichText')],
	['moduleHudKinds', () => import('./moduleHudKinds')],
	['hudMinimap', () => import('./hudMinimap')],
	['hudArrange', () => import('./hudArrange')],
	['gamePresence', () => import('./gamePresence')],
	['levels', () => import('./levels')],
	// 93: levels and progress (the table runtime, portals / checkpoints at play time, travel, loading, saves)
	['levelsPlay', () => import('./gameLevels/play.js')],
	['levelsTravel', () => import('./gameLevels/travel.js')],
	['levelsCheckpoints', () => import('./gameLevels/checkpoints.js')],
	['levelsLoading', () => import('./gameLevels/loading.js')],
	// 63 PG3: the level-change cover the portal adapter reads
	['levelTransition', () => import('./gameLevels/transition.js')],
	['levelsSave', () => import('./gameLevels/save.js')],
	['peerVars', () => import('./peerVars')],
	['projectManifest', () => import('./projectManifest')],
	['projectFile', () => import('./projectFile')],
	['transientObjects', () => import('./transientObjects')],
	['spawner', () => import('./spawner')],
	['triggerSync', () => import('./triggerSync')],
	['saveName', () => import('./saveName')],
	['sceneIdentity', () => import('./sceneIdentity')],
	['importDuplicates', () => import('./importDuplicates')],
	['peerScenes', () => import('./peerScenes')],
	['sharedLibrary', () => import('./sharedLibrary')],
	// 104 C1-C3: the person's tools (files counters, the in-tab questions)
	['filesTool', () => import('./ai/filesTool.js')],
	['personAsk', () => import('./ai/personAsk.js')],
	['trustLevel', () => import('./ai/trustLevel.js')],
	// 113-final Q6b: the host's "Mute AI lines" list (e2e connector-together3-113)
	['connectorMute', () => import('./connectorMute.js')],
	// 107b L1: the Inspector's sections by name (show panel {section})
	['inspectorSections', () => import('./inspectorSections.js')],
	['showTool', () => import('./ai/showTool.js')],
	['guideMarks', () => import('./ai/guideMarks.js')],
	// 107-ui-state: ui_state / scene_stats and the first-use grants list
	['uiStateTool', () => import('./ai/uiStateTool.js')],
	['showGrants', () => import('./ai/showGrants.js')],
	// 102-boot-diet-3: the lazy editor panels (dock-on-demand)
	['lazyPanels', () => import('./lazyPanels.js')],
	['sceneTool', () => import('./ai/sceneTool.js')],
	['transferLedger', () => import('./transferLedger')],
	['explorerView', () => import('./explorerView')],
	['filePreview', () => import('./filePreview')],
	['saveAs', () => import('./saveAs')],
	['windowTabs', () => import('./windowTabs')],
	['chromeButtons', () => import('./chromeButtons')],
	['handMenuPose', () => import('./vr/handMenuPose.js')],
	['menuPlace', () => import('./vr/menuPlaceCore.js')],
	['colocation', () => import('./colocation')],
	['colocationCalibrate', () => import('./colocationCalibrate')],
	['colocationPresence', () => import('./colocationPresence')],
	['xrAnchors', () => import('./xrAnchors')],
	['colocationAnchors', () => import('./colocationAnchors')],
	['colocationNudge', () => import('./colocationNudge')],
	['mountedVolumes', () => import('./mountedVolumes')],
	// 56 C13: the session volume (sessionVolumes) and the host-side save (hostSave, C12 wraps it)
	['sessionVolumes', () => import('./sessionVolumes')],
	['hostSave', () => import('./hostSave')],
	['storageUsage', () => import('./storageUsage')],
	['scenePrivacy', () => import('./scenePrivacy')],
	['touchControls', () => import('./touchControls')],
	['touchActions', () => import('./touchActions')],
	// 102b-play: wakeLock, infoPoints
	['wakeLock', () => import('./wakeLock.js')],
	['infoPoints', () => import('./infoPoints.js')],
	// 103 (H13): the editor's touch feedback (uiHapticsDebug, prefs, the fake-clock / fake-input seams)
	['uiHaptics', () => import('./uiHaptics')],
	['touchSpec', () => import('./touchSpec')],
	['playMode', () => import('./playMode')],
	// phone-polish: Android Back closes the top surface
	['backStack', () => import('./backStack.js')],
	// phone-polish: invisible tap areas (A/B: setHitSlopEnabled)
	['hitSlop', () => import('./ui/hitSlop.js')],
	['arTable', () => import('./arTable')],
	// 60 Q1: Play here
	['playHere', () => import('./playHere')],
	// play-start-choice: this device's "Play starts from" + the Start at picks
	['playStart', () => import('./playStart')],
	// 61 G3: Test with players — the runner (startTest / stopTest / testPlayersDebug) and the leaf (startTestPlayers)
	['testPlayers', () => import('./testPlayers/host.js')],
	['testPlayersUi', () => import('./testPlayers/testPlayers.js')],
	// 60 Q5: reference image underlays
	['underlays', () => import('./underlays')],
	['underlayPose', () => import('./underlayPose')],
	// 81 X4: the reference image's gizmo / calibrate and its maths
	['underlayGizmo', () => import('./underlayGizmo')],
	['underlayEdit', () => import('./underlayEdit')],
	// 36-export: the export builder, its stores, the export boot + runtime state
	['exportBuilder', () => import('./export/exportBuilder.js')],
	['exportStores', () => import('./export/exportStores.js')],
	// 102b-embed: the embed settings (origins / events / values, pendingOrigins)
	['embedSettings', () => import('./embedSettings.js')],
	// 63-publish: the publish check's data door (scene {action: "save"}, cloudApi.publishCheck)
	['publishCheckData', () => import('./export/publishCheckData.js')],
	// 63: the pure export core (EXPORT_ALLOWED_HOSTS, the preset limits) + the export check rules
	['exportCore', () => import('./export/exportCore.js')],
	['exportChecks', () => import('./export/exportChecks.js')],
	// 63 PG3: the CrazyGames adapter's state (status, environment, the SDK calls in order)
	['portalCrazyGames', () => import('./export/portals/crazygames.js')],
	// 41b: the burger's Project actions setting + Save options (H14), the settings-row fit (H12)
	['projectActions', () => import('./projectActions.js')],
	['saveOptions', () => import('./saveOptions.js')],
	// 42 I1: sticky panel headers
	['rowFit', () => import('./ui/rowFit.js')],
	['exportBoot', () => import('./export/exportBoot.js')],
	['exportRuntime', () => import('./export/exportRuntime.js')],
	// 36-community (C4): the open scene's permanent game id
	['gameIdentity', () => import('./gameIdentity.js')],
	['gameSettings', () => import('./gameSettings')],
	['objectListNav', () => import('./objectListNav')],
	['inviteLinks', () => import('./inviteLinks')],
	['helperLayer', () => import('./helperLayer')],
	['explorerClipboard', () => import('./explorerClipboard')],
	['lookPresence', () => import('./lookPresence')],
	['postGraphs', () => import('./postGraphs')],
	['postGraphPresets', () => import('./postGraphPresets')],
	['materialSharing', () => import('./materialSharing')],
	['diagnostics', () => import('./diagnostics')],
	['wireValidate', () => import('./wireValidate')],
	['wireErrors', () => import('./wireErrors')],
	// the load check in front of three's generic loaders (totals + reset for the suites)
	['loadGuard', () => import('./loadGuard.js')],
	['safeStorage', () => import('./safeStorage')],
	['sceneBudget', () => import('./sceneBudget')],
	// 46 B1/B2: the budget chip + Statistics ▸ Budget (budgetTarget, sceneCost, sampleBudget, openBudget, TARGETS)
	['budgetMeter', () => import('./budgetMeter')],
	['budgetMeterCore', () => import('./budgetMeterCore')],
	// 103 H11: the Preview pill — Draw as (+ its lazy renderer's drawAsDebug), Judge for, the drawer store
	['drawAs', () => import('./drawAs.js')],
	['drawAsRender', () => import('./drawAsRender.js')],
	['judgeFor', () => import('./judgeFor.js')],
	// (previewPill publishes from Menu.svelte through the registry: an import() of it here split a boot module into
	// a file of its own -- editor-boot-room)
	['overloadGuard', () => import('./overloadGuard')],
	['qualityGovernor', () => import('./qualityGovernor')],
	['importBudget', () => import('./importBudget')],
	['importGate', () => import('./importGate')],
	['decimate', () => import('./decimate')],
	['playCursor', () => import('./playCursor')],
	['gameStorage', () => import('./gameStorage')],
	// 30b (vr-play): the game-feel leaves under ONE name
	['gameKit', () => import('./gameKit')],
	// 92 (GC1/GC2/GC5/GC8): the game's menus, its save slots, the title screen, late joiners during Play
	['gameMenusKit', () => import('./gameMenusKit.js')],
	['moduleWorld', () => import('./moduleWorld')],
	['playSpawn', () => import('./playSpawn')],
	// the loading screen: the hold, what it shows, and the logic's pause
	['loadHold', () => import('./play/loadHold.js')],
	['flowStore', () => import('../stores/flowStore')],
	// 78 PL32: the joiner's side step (lastJoinSideStep) + the near-avatar fade maths
	['joinSideStep', () => import('./joinSideStep.js')],
	['nearAvatars', () => import('./nearAvatars.js')],
	// 78 PL34: the join name ask + guest names
	['guestName', () => import('./guestName.js')],
	['packRefs', () => import('./packRefs')],
	// 36 U9: per-file load states + the placeholder renderer
	['loadStates', () => import('./loadStates')],
	['placeholders', () => import('./placeholders')],
	['replaceModel', () => import('./replaceModel')],
	// 59 T1/T2/T7: Replace from file, Edit in Blender, the drop router, the file watch
	['modelReplace', () => import('./modelReplace')],
	['sdkModels', () => import('./sdk/models.js')],
	// 102 M1/M2: Simplify (scene half + pure core) and Export for 3D print / AR (writers, dialogs)
	['meshSimplify', () => import('./meshSimplify')],
	['meshSimplifyAction', () => import('./meshSimplifyAction')],
	['print3dCore', () => import('./export3d/print3dCore')],
	['export3dAction', () => import('./export3d/export3dAction')],
	['makerDialogs', () => import('./makerDialogs')],
	['editInBlender', () => import('./editInBlender')],
	['modelDrop', () => import('./modelDrop')],
	['modelWatch', () => import('./modelWatch')],
	['glbEdit', () => import('./glbEdit')],
	['modelClips', () => import('./modelClips')],
	['lod', () => import('./lod')],
	['gltfOptimize', () => import('./gltfOptimize.js')],
	['gltfLoader', () => import('./gltfLoader.js')],
	['gltfLookBake', () => import('./gltfLookBake.js')],
	['ktx2Twins', () => import('./ktx2Twins.js')],
	['importOptimize', () => import('./importOptimize.js')],
	['lodGroup', () => import('./lodGroup')],
	['lodGroupCore', () => import('./lodGroupCore')],
	// 40 F14: the substitutes a fallback group draws
	['lodTrees', () => import('./lodTrees.js')],
	['lodGroupActions', () => import('./lodGroupActions')],
	// 64-2d: sprites, flipbooks, 2D layers (spriteStatus / sprite2dDebug / setSpriteFor / the pure core / the lazy tick)
	['sprite2d', () => import('./sprite2d/spriteRuntime.js')],
	['sprite2dActions', () => import('./sprite2d/spriteActions.js')],
	['sprite2dCore', () => import('./sprite2d/spriteCore.js')],
	['sprite2dTick', () => import('./sprite2d/sprite2dTick.js')],
	['view2d', () => import('./sprite2d/view2d.js')],
	['lodLevelEdit', () => import('./lodLevelEdit')],
	['latticeCore', () => import('./lattice/latticeCore.js')],
	['latticeRuntime', () => import('./lattice/latticeRuntime.js')],
	['latticeActions', () => import('./lattice/latticeActions.js')],
	['latticeEdit', () => import('./lattice/latticeEdit.js')],
	['packBehavior', () => import('./packBehavior')],
	// 37 R3: parametric architecture parts (archPartsDebug, reconcileArchParts)
	['arch', () => import('./arch/archParts.js')],
	['sceneLoader', () => import('./sceneLoader')],
	['pickCycle', () => import('./pickCycle')],
	['a11yAnnounce', () => import('./a11y/announce')],
	['pickPass', () => import('./pickPass')],
	['selectThrough', () => import('./selectThrough')],
	['vrGameInput', () => import('./vr/vrGameInput')],
	// 36 L2: the scene start view + the camera hold (startViewDebug, releaseHold, backToStartView)
	['startView', () => import('./startView')],
	['sceneSwitch', () => import('./sceneSwitch')],
	['sceneScope', () => import('./sceneScope')],
	['kitInstancing', () => import('./kitInstancing')],
	['scriptSockets', () => import('./scriptSockets')],
	['scriptLint', () => import('./scriptLint')],
	// LIB-01 (c): the session seed scene code rolls from (sessionSeedState, forgetSessionSeed)
	['sessionSeed', () => import('./sessionSeed')],
	['codeWorkspace', () => import('./codeWorkspace')],
	// 50 Y1/Y2: the shared code/text buffers
	['sharedText', () => import('./sharedText')],
	// 50-window (C1): the code workspace in its own browser window
	['codePopout', () => import('./codePopout')],
	// 70 W2-W5: pop-out windows (the live layout + the window host)
	['panelPlaces', () => import('./windows/panelPlaces.js')],
	['panelHost', () => import('./windows/panelHost.js')],
	['panelLayout', () => import('./windows/panelLayout.js')],
	['codeSidebars', () => import('./codeSidebars')],
	// 70 W1: files and folders from the Code tab (create / rename / move / delete, their undo)
	['codeFiles', () => import('./codeFiles')],
	['scriptAssets', () => import('./scriptAssets')],
	['codeTabs', () => import('./codeTabs')],
	['aiExtensions', () => import('./ai/aiExtensions')],
	['graphText', () => import('./graphText')],
	// 36 (G1): code <-> node (openCode seam, module source, fork) + the Main graph migration
	['codeOpen', () => import('./codeOpen')],
	['mainGraph', () => import('./mainGraph.js')],
	// 36 (U10, games-graphs): engine pieces, the behaviour runtime, authored-group sockets
	['engines', () => import('./behaviours/engines.js')],
	['groupReconcile', () => import('./groupReconcile.js')],
	// 64 D2: text on a path (textPathDebug, setLetterOverrides)
	['textPath', () => import('./textPathRuntime.js')],
	['textPathEdit', () => import('./textPathEdit.js')],
	// 102 M3: decals (decalDebug, placeDecalOn, setDecalFor)
	['decal', () => import('./decalRuntime.js')],
	['decalTick', () => import('./decalTick.js')],
	['decalEdit', () => import('./decalEdit.js')],
	// 102: Gaussian splats (splatTick.splatDebug reads the runtime without loading Spark)
	['splatTick', () => import('./splat/splatTick.js')],
	['splatCore', () => import('./splat/splatCore.js')],
	['splatEdit', () => import('./splat/splatEdit.js')],
	['splatImport', () => import('./splat/splatImport.js')],
	// 102b-arrange: arrays (runtime debug + actions), tidy, vertex snap
	['arrayRuntime', () => import('./arrayRuntime.js')],
	['arrayActions', () => import('./arrayActions.js')],
	['tidyActions', () => import('./tidyActions.js')],
	['layersRuntime', () => import('./layersRuntime.js')],
	// 64-text: fonts (bundled + Library + Google), the solid build, the export licence walk
	['textFonts', () => import('./textFonts.js')],
	['text3dBuild', () => import('./text3dBuild.js')],
	['sceneLicences', () => import('./sceneLicences.js')],
	// 78 F4: the Path object (pathOf = the F9 read API, the actions, the agent tool)
	['pathRuntime', () => import('./path/pathRuntime.js')],
	['pathActions', () => import('./path/pathActions.js')],
	['pathObject', () => import('./path/pathObject.js')],
	['pathState', () => import('./path/pathState.js')],
	['pathTools', () => import('./ai/pathTools.js')],
	// 101 F3: the renderer seam (disposeRenderer, recycleMainRenderer, seamState, the factories)
	['renderSeam', () => import('./render/index.js')],
	// 92-dialogue (GC6): the open talk (dialogueView), the runtime's actions, the script reader, the agent tool
	['dialogueView', () => import('./dialogue/view.js')],
	['dialogue', () => import('./dialogue/runtime.js')],
	['dialogueScript', () => import('./dialogue/script.js')],
	['dialogueTools', () => import('./ai/dialogueTools.js')]
];

/** boot-diet-191: rows `debugFirstUse` = 'cold' leaves unloaded, so their real first use runs (tests/e2e/first-use-191) */
const COLD_191 = new Set(['underlayGizmo', 'underlayEdit', 'underlayPose', 'uvEditor', 'recording', 'videoExport', 'swayNodes', 'scatterWind']);

/** Load every row and publish the 101 F5 facade `window.__tp.test.v1` over the table (the facade
 * forwards to this same live object, so a later registerDebugHook shows on it; the `window.__stores`
 * alias went in 1.98).
 * @param {{play?: boolean}} [opts] play = the player page (PlayApp): it has no dock editors to preload
 * @returns {Promise<Record<string, any>>} */
export function installDebugHooks(opts = {}) {
	// 101 F5: the facade module loads WITH the rows (lazy: the boot graph never carries it)
	// 99 K4: + the kernel operators' lazy chunk, so a test's synchronous operator call finds them loaded
	// 102-boot-diet-3: + the lazy editor panels (lazyPanels.js)
	// 102-boot-diet-4: `debugFirstUse` = 'cold' leaves the object menu and the lazy vector modules unloaded (a row answers
	// null), so a suite drives their REAL first use on a test page with peers connected (tests/e2e/menu-on-demand)
	const cold = safeStorage.getItem('debugFirstUse') === 'cold';
	const seqCold = safeStorage.getItem('debugSeqCold') === 'cold'; // chunk-fail-e2e: the sequence file is NOT preloaded (its real first load)
	/** @param {string} name */
	// boot-diet-191: + the modules that load on first use since 1.91 (tests/e2e/first-use-191)
	const skipCold = (name) => (seqCold && (name === 'sequenceSync' || name === 'sequencePlayer')) || cold && (name === 'objectMenu' || COLD_191.has(name) || (/^vector/.test(name) && name !== 'vectorGate'));
	// terrainSculpt first: it and scatterEdit import each other, and on a dev server scatterEdit entered first runs before it is ready
	return import('./terrainSculpt').then(() => Promise.all([
		// chunk-fail-e2e (`debugSeqCold`): the sequence file is BLOCKED there, and since 2.8.0 other rows share it
		// (cutCore imports sequenceEval): a row that cannot load is left null instead of taking the whole table down
		Promise.all(DEBUG_HOOKS.map(([name, load]) => (skipCold(name) ? null : seqCold ? load().catch(() => null) : load()))),
		import('./testFacade.js'),
		import('./editSession').then((m) => m.loadKernelOps()),
		// 102-boot-diet-3: the lazy editor panels (dock windows, mesh toolbox), so a suite that opens one and acts at once finds it
		// mounted -- unless the page asked for the real cold path (`debugLazyPanels` = 'cold': tests/e2e/dock-on-demand)
		// 107-int-2: never on /play (play-entry: "a dev /play fetches no editor module" holds on test pages too)
		opts.play || safeStorage.getItem('debugLazyPanels') === 'cold'
			? null
			: import('./lazyPanels.js').then((m) => m.loadAllPanels()),
		// 102-boot-diet-4: the object menu (+ the vector rows riding its chunk) through its loader, so a suite that sets
		// objectContextMenu and reads the menu at once finds it rendered (`debugFirstUse` = 'cold': the real first use)
		// (through the registry: an import() of a boot module from here gives it a boot group of its own, a new file)
		opts.play || cold ? null : registered.objectMenuLazy?.loadObjectMenu?.(),
		// editor-boot-room: the Sessions / Templates / Character / Generate windows (Menu.svelte's lazy MenuModals), so a
		// suite that opens one and acts at once finds it mounted (`debugLazyPanels` = 'cold': the real first open)
		opts.play || safeStorage.getItem('debugLazyPanels') === 'cold' ? null : registered.menuModalsLazy?.load?.().catch(() => null),
		// nodes-panel-lazy: the Node editor's canvas (Flow.svelte's lazy FlowCanvas), so a suite that opens the panel and
		// reads the graph's DOM at once finds it (`debugLazyPanels` = 'cold': the real first open)
		opts.play || safeStorage.getItem('debugLazyPanels') === 'cold' ? null : registered.flowCanvasLazy?.load?.().catch(() => null)
	])).then(([mods, facade]) => {
		/** @type {Record<string, any>} */
		const stores = {};
		DEBUG_HOOKS.forEach(([name], i) => {
			if (name === '*') Object.assign(stores, mods[i]);
		});
		DEBUG_HOOKS.forEach(([name], i) => {
			if (name !== '*') stores[name] = mods[i];
		});
		Object.assign(stores, registered);
		attachDebugHookTable(stores);
		facade.installTestFacade(stores);
		return stores;
	});
}
