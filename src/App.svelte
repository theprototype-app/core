<script>
	import { safeStorage } from '$lib/safeStorage';
	// 36-fb-water F14: three JSON round-trip fixes (transmissive materials came back black)
	import '$lib/threeFixes.js';
	// 49 J4: 3D labels (troika) read their font data from this deployment, not a CDN
	import '$lib/troikaFonts.js';
  // 34 R4 (A2): the debug hook's table. A STATIC import on purpose (the module has no static
  // deps, only lazy loaders): the install must start synchronously in onMount, before the first
  // frames' blocking shader links. A dynamic import here queued it behind them (a third e2e page
  // took 34 s instead of 8 s to publish __stores).
  // editor-boot-room: the debug hook table (~300 lazy loaders, ~20 KB gz) loads only when a test page asks for it (PlayApp's shape)
  import { prefetchFaceEdit } from '$lib/faceEditLazy'
  // 102-boot-diet-2: the file preview window (+ the Image editor face it hosts) is a lazy chunk, loaded once
  /** @type {any} */
  let FilePreviewWin = null
  /** @type {Promise<any> | null} */
  let previewWinLoading = null
  function loadPreviewWin() {
    previewWinLoading ??= (import.meta.env.SSR ? notOnServer() : loadPart(() => import('./components/editors/FilePreviewWindow.svelte'))).then(
      (m) => (FilePreviewWin = m.default),
      (e) => {
        previewWinLoading = null
        console.warn('[preview] could not load the preview window', e)
      }
    )
    return previewWinLoading
  }
  $: if ($previewWindows.length && !FilePreviewWin) loadPreviewWin()
  // 55 A2: `window.tpAgent` — only `&agent` / safeStorage.agentApi turn it on. A LEAF statically
  // (it must read the hash before the dial consumes it); the API itself is a dynamic import.
  import { agentRequested } from '$lib/agent/agentMode'
  import '$lib/busyMarkers.js' // plan 90 A2: registers the busy markers' wire + select hooks (editor only: /play never loads it)
  import '$lib/heldModels.js' // undo of a model too large for a step's JSON (editor only: /play never loads it)
  import { onMount } from 'svelte'
  // phone-polish item 2: the on-screen keyboard as --kb-inset / --kb-top (dialogs with a field read them)
  import { installKeyboardInset } from '$lib/ui/keyboardInset.js'
  // phone-polish: small controls get an invisible 44 px tap area on touch screens (no new look)
  import { installHitSlop } from '$lib/ui/hitSlop.js'
  // 101 F3: the main renderer is made by the renderer seam; a start that fails gets one more try
  import MainCanvas from './components/MainCanvas.svelte'
  import Scene from './components/Scene.svelte'
  import Menu from './components/Menu.svelte'
  // 53 A3: the skip link, Esc out of the viewport, F6 between regions
  import KeyboardNav from './components/KeyboardNav.svelte'
  import Lazy from './components/shared/Lazy.svelte' // 2.0 EDIT-06: every part that loads on first need
  import { sculptObject } from '$lib/terrainSculpt' // 2.0 EDIT-09: the sculpt toolbox loads the first time a sculpt starts
  import '$lib/editorTools' // play-boot-room: snap, sculpt and scatter boot with the editor only (editorToolsHold.js)
  import { loadConfirmModal, loadGameShellMenu, notOnServer } from '$lib/lazyParts'
  import { loadCommandPalette, loadModulesManager, loadUnderlayWindow } from '$lib/lazyPartsEditor'
  import { confirmDialog, resolveConfirm } from '$lib/confirmDialog'
  // loose-scenes fix (bug 2a): importing something you already have. Importing this
  // module is ALSO what registers explorer.js's duplicate-resolver seam, which is why
  // the whole feature turns on here rather than inside the leaf.
  import ImportDuplicatesModal from './components/menu/dialogs/ImportDuplicatesModal.svelte'
  // R22 round 13 P2: the storage breakdown. Mounted here beside the other panel modals
  // and OUTSIDE the {#if !$isLocked} block is deliberately NOT wanted - it is an editor
  // panel, so it sits with ConfirmModal where every entry point can reach it.
  import StorageModal from './components/menu/dialogs/StorageModal.svelte'
  import ReplaceModelModal from './components/menu/dialogs/ReplaceModelModal.svelte'
  // 59 T2; 102-boot-diet-3: the Edit-in-Blender card loads when something opens it (the store stays in the boot)
  import { editInBlenderCard } from '$lib/editInBlenderState'
  // 57: Animations / Download… / the Skeleton view — a tiny host, the dialogs load on open
  import CharacterDialogs from './components/characters/CharacterDialogs.svelte'
  import PlaceholderTooltip from './components/menu/PlaceholderTooltip.svelte'
  import Flow from './components/Flow.svelte'
  import { startFlowCodeRedirect } from '$lib/flowCodeRedirect.js'
  import Explorer from './components/editors/Explorer.svelte'
  // 102-boot-diet-3: the five bottom-dock editors (Animation, UV, Shader, HUD, Timeline) load on first open and then
  // stay mounted ($lib/lazyPanels.js); LazyDockWindow is their light placeholder
  import LazyDockWindow from './components/editors/LazyDockWindow.svelte'
  import { animationClose, uvEditorClose, shaderEditorClose, hudEditorClose, timelineClose } from './stores/appStore'
  import TextEditorWindow from './components/editors/TextEditorWindow.svelte'
  import { previewWindows } from './lib/fileWindows'
  import ModelPreviewWindow from './components/editors/ModelPreviewWindow.svelte'
  import DungeonMinimap from './components/play/DungeonMinimap.svelte'
  // 26-A: the desktop Statistics window + the sampler that feeds it and the status-line
  // budget meter. `renderer.info` had exactly one reader before this (the VR plate).
  import StatsOverlay from './components/menu/StatsOverlay.svelte'
  import ProblemReport from './components/menu/ProblemReport.svelte' // 37 R20
  import { startSceneMetrics, budgetSummary } from './lib/sceneBudget'
  import { startPerfRecorder } from './lib/perf/recorder'
  import { startDetailedProbe } from './lib/perf/detailed'
  import { startPerfLive } from './lib/perf/live'
  import { startPerfBeacon } from './lib/perf/beacon'
  import { startErrorReports } from './lib/errorReports'
  import { startStaleModuleWatch } from './lib/staleModules'
  import { startLod } from './lib/lod'
  import { startLodGroups } from './lib/lodGroup'
  import { startKitInstancing } from './lib/kitInstancing'
  import PlayReticle from './components/play/PlayReticle.svelte'
  import PlayNotices from './components/play/PlayNotices.svelte' // mac-play-notices (was mac-play-stop-walls' WorldHeldNotice)
  import PlayBanner from './components/play/PlayBanner.svelte'
  import MomentHost from './components/moment/MomentHost.svelte' // 95 SM1/SM2: Share a moment (buffer + preview load lazily)
  import { commandPaletteOpen, modulesOpen } from './stores/appStore'
  import TouchPlayControls from './components/play/TouchPlayControls.svelte'
  import DrawToolbar from './components/menu/toolbars/DrawToolbar.svelte'
  import { vectorTool, vectorEditObject } from '$lib/vector/vectorGate.js' // 64-vector (boot leaf)
  import '$lib/vector/vectorKeys.js' // 64-vector / 102-boot-diet-4: Alt+V + the order keys + the extrude watch; vectorBoot.js (VR rows, pen / point keys) loads on first use
  import SplineToolbar from './components/menu/toolbars/SplineToolbar.svelte'
  import MeasureToolbar from './components/menu/toolbars/MeasureToolbar.svelte' // 47 M1
  import PathCaptureToolbar from './components/menu/toolbars/PathCaptureToolbar.svelte' // fix-batch-2
  import { view2d } from './lib/sprite2d/view2d.js' // 64-2d D6
  import CaptureBanner from './components/menu/CaptureBanner.svelte' // 78 F5
  import TourChip from './components/menu/TourChip.svelte' // 113-consent Q2 (flag ai-together-3)
  import { startCaptureModes } from '$lib/captureModes' // 78 F5: the viewport capture stack
  import { underlayDropMenu, underlayWindowOpen } from '$lib/underlays'
  import ModuleToolboxLayer from './components/ui/ModuleToolboxLayer.svelte'
  // 48 D1: the node graph debugger's panel (loaded the first time it opens)
  import { debugOpen } from '$lib/flowDebug.js'
  import { isLocked, editorMode } from './stores/sceneStore'
  import { shellMenu } from '$lib/gameShell'
  import { titleScreen } from '$lib/gameMenus'
  // 29-E: `?embed=1` — the editor windows and the dock inset stand down for the page's
  // life; a corner link and a ▶ button are the only chrome an embed draws
  import { embedMode, embedSceneId } from './lib/playMode'
  import { noKeepRunning } from '$lib/sandbox/engine.js'
  // 116 moderation: an embed, a play link on the play origin and an exported game never offer Keep running
  $: if ($embedMode) noKeepRunning()
  import EmbedChrome from './components/play/EmbedChrome.svelte'
  import MadeWithBadge from './components/play/MadeWithBadge.svelte'
  // 36-export: the Publish / Export modal (core owns the shell + Export tab; a cloud plugin mounts
  // Publish into it) and the exported game's boot (inert on every normal page load)
  import { publishExportOpen } from '$lib/export/exportStores.js'
  import { simplifyDialog } from '$lib/makerDialogs.js'
  import { export3dDialog } from '$lib/makerDialogs.js'
  // 47-cc0: the free CC0 asset browser (lazy, like the export modal)
  import { assetBrowserOpen } from '$lib/cc0/assetBrowserState.js'
  import { recordingOpen, recordingState } from '$lib/recording/recordingStores.js'
  import { filmOpen } from '$lib/film/filmState.js'
  import { photoOpen } from '$lib/photo/photoOpen.js' // 98 P2: Photo mode, mounted only while open
  import { exportMode } from '$lib/export/exportBoot.js'
  import { startExportRuntime } from '$lib/export/exportRuntime.js'
  import { objectsGroup, globalRenderer } from './stores/sceneStore'
  import { startFlowRuntime, resumeFlowRuntime } from '$lib/flowRuntime'
  // 27-G: the one overlay that must sit above everything, because nothing else on
  // screen is usable while the graphics context is gone.
  import ContextLostOverlay from './components/ContextLostOverlay.svelte'
  // 54i c: no WebGL 2 context at boot → this screen instead of the <Canvas> (and one report)
  import NoWebGLScreen from './components/NoWebGLScreen.svelte'
  import { probeWebGL2, reportNoWebGL } from '$lib/webglSupport.js'
  import { installChunkReload, loadPart, setReloadGuard } from '$lib/chunkReload.js'
  import { installTouchSlider } from '$lib/touchSlider.js'
  // 26-G: the frame-freeze half of Stage 4 (the context-loss half is the overlay above)
  import RenderPausedOverlay from './components/RenderPausedOverlay.svelte'
  import './lib/overloadGuard'
  import './lib/textSelection' // 36 U6: chrome text is not selectable; viewport drags never select
  // 27-D: safe mode pauses the runtime BEFORE it is started, so a scene whose scripts
  // hang on load can still be opened and edited.
  import { flowPaused } from './stores/flowStore'
  import { startNodeSync } from '$lib/nodesHandler'
  import { startLockSweep } from '$lib/lockControl'
  import { loadUserModules } from '$lib/userModules'
  import { startEnvironment } from '$lib/environment'
  import { startSceneMusic } from '$lib/sceneMusic'
  import { startSceneBounds } from '$lib/sceneBounds'
  import { startShortcuts } from '$lib/shortcuts'
  import '$lib/editorDoorParts.js' // boot-room-3: before any key or the Add menu: the window code and tool registry they call
  import { startSnapping } from '$lib/snapping'
  import { startMultiTransform } from '$lib/multiTransform'
  import { startLightParams } from '$lib/lightParams'
  import { startShadowBudget } from '$lib/shadowBudget'
  import { startShadowDefaults } from '$lib/shadowDefaults'
  import { startPackRefs } from '$lib/packRefs'
  import { startLoadGate } from '$lib/play/loadGate.js'
  import { startViewMode } from '$lib/viewMode'
  import { startInputRuntime } from '$lib/inputRuntime'
  // 21-E2.4: right-drag a HUD element in the viewport. Installed here rather than from
  // HudLayer because it is a window-CAPTURE gesture that must exist whether or not the
  // layer is currently mounted — the `startInputRuntime` shape, idempotent.
  import { startHudViewportDrag } from '$lib/hudViewportDrag'
  import { startPossess } from '$lib/possess'
  import { startHandModels } from '$lib/handModels'
  import { startAutosave, isDirty } from '$lib/autosave'
  import { startSceneAssets } from '$lib/sceneAssets'
  import { startNetworkQuality } from '$lib/networkQuality'
  import { startAudioDevices } from './lib/audioDevices'
import { registerVRPatch } from './lib/vr/vrPatch'
import { startMusicToolbox } from './lib/musicToolbox'
  import { startWhatsNew } from '$lib/whatsNew'
  import { startUpdateCheck } from '$lib/updateCheck'
  // 27-B: the diagnostics ring buffer + global error capture (hardening audit H4)
  import { startDiagnostics, registerDiagnosticsSection } from '$lib/diagnostics'
  // 27-H: whether localStorage is working, and what has fallen back to memory
  import { storageDebug } from '$lib/safeStorage'
  // 27-A: the wire-failure counters contribute their own diagnostics section
  import { startWireErrors } from '$lib/wireErrors'
  import { startTrackpadNav } from '$lib/trackpadNav'
  import { startInviteLinks } from '$lib/inviteLinks'
  import { isAgentSession } from '$lib/inviteStore' // 55 A8
  import { startHelperLayer, helpersInPlay } from '$lib/helperLayer'
  import { startCloudPlugin } from '$lib/cloudPlugin'
  import { startShaderGraphs } from '$lib/shaderGraph'
  import { startTerrainSurface } from '$lib/terrainSurface'
  import { startMaterialSharing } from '$lib/materialSharing'
  import { startMaterialTiers } from '$lib/materialTiers.js'
  import { startShaderSync } from '$lib/shaderSync'
  import { startHudSync } from '$lib/hudSync'
  import { startSequenceSync } from '$lib/sequenceBoot' // 48 S2 (boot-diet-195: sync loads with the first sequence)
  import { startSequencePlayer } from '$lib/sequenceBoot' // boot-diet-195: the player loads with the first sequence
  import { startHudImages } from '$lib/hudImages'
  import { startGameSync } from '$lib/gameSync'
  import { startGamePresence } from '$lib/gamePresence'
  import { startColocationCalibration } from '$lib/colocationCalibrate'
  import { startColocationPresence } from '$lib/colocationPresence'
  import { startLiveCaptions } from '$lib/liveCaptions' // 77 C3
  import { startColocationAnchors } from '$lib/colocationAnchors'
  import { startColocationNudge } from '$lib/colocationNudge'
  import ColocationBadge from './components/menu/ColocationBadge.svelte'
  import { loadProjectManifest } from '$lib/projectManifest'
  import { startSharedLibrary } from '$lib/sharedLibrary'
  import { startSceneIdentity } from '$lib/sceneIdentity'
  import GameChip from './components/hud/GameChip.svelte'
  import AutoQualityNotice from './components/AutoQualityNotice.svelte' // 40 F12 (was SimplifiedWaterNotice)
  import ShortcutSheet from './components/menu/ShortcutSheet.svelte' // 36 I3
  import HudLayer from './components/hud/HudLayer.svelte'
  import LevelTransition from './components/hud/LevelTransition.svelte' // 93 LP1/LP2
  import ARTableOverlay from './components/play/ARTableOverlay.svelte' // 50 R1
  import PickCycleHint from './components/menu/PickCycleHint.svelte' // 36 F22 / S6 / S12
  import LiveRegions from './components/ui/LiveRegions.svelte' // 53-reader: toasts, errors, selection read aloud
  // 31 K3: the game shell — the pause menu + its wiring
  // 92-int (claude:9 boot ruling): loaded the first time Play / Interact / the menu / a title wants it
  import CaptionOverlay from './components/play/CaptionOverlay.svelte' // 53 (A6): captions over a game
  import { sectionCutRows } from '$lib/sectionCuts' // section-cut: the Play slider mounts only while a cut is open to players
  import PlayerColorFilter from './components/play/PlayerColorFilter.svelte' // 53 (A6): the colour-blind filter
  import FpsCounter from './components/hud/FpsCounter.svelte'
  import FlyModeHud from './components/hud/FlyModeHud.svelte' // 81 X5
  import { startGameShell } from '$lib/gameShellWire'
  // 33 (L2-L4): keep/unload modules on a scene switch, and the scope a kept module lives in
  import { startSceneSwitch } from '$lib/sceneSwitch'
  import { importFile, load } from '$lib/fileHandler.svelte'
  import { showToast, showInfoToast } from './stores/appStore'
  // 34 PF: the Profiler dock tab, loaded the first time it opens (it is closed by default)
  import { profilerClose } from './stores/appStore'
  // 36-code: the code workspace (plan 75), loaded the first time a tab opens
  import { codeWorkspaceClose } from './stores/appStore'
  import { agentPanelsLive } from './stores/appStore' // 67: agent panels (the layer is lazy)
  import { openScenePanels, scenePanelsListOpen } from '$lib/scenePanels.js' // 67 S2: scene panels share that layer
  import { startCodeWorkspace } from '$lib/codeWorkspace'
  // 70 W2-W5: pop-out windows — where each panel lives, the window host, the main window's drop zones + restore bar
  import { panelAway } from '$lib/windows/panelPlaces.js'
  import { startPanelHost } from '$lib/windows/panelHost.js'
  import WindowsOverlay from './components/windows/WindowsOverlay.svelte'
  import { peers, userdata } from './stores/appStore'
  import { get, derived } from 'svelte/store'
  import { keepActiveSequence } from '$lib/sequences'
  import { deviceClass, browserSaysMobile } from '$lib/deviceClass.js'
  import { worthProbing } from '$lib/cinematic/cinematicOffer.js'
  import { initModules, disabledModules } from '$lib/moduleSDK'
  import { bootModules } from './modules/boot.js'
  import PlaceDragOverlay from './components/menu/PlaceDragOverlay.svelte'
  // W9: the pref that decides whether the bottom dock RESIZES the viewport (default)
  // or overlays it. A local view preference — see the .viewport style below.
  // the transform gizmo, static in the editor boot: a press right after boot never waits (boot-diet-190);
  // Scene mounts it from this holder, /play loads it lazily
  import GizmoControls from './components/GizmoControls.svelte'
  import { gizmoComponent } from '$lib/gizmo/gizmoComponent.js'
  gizmoComponent.set(GizmoControls)
  import { viewPrefs } from '$lib/viewPrefs'

  // before children mount: node components/effects must exist when the
  // flow editor and runtime first look them up. Not under the Node prerender: a module's
  // register() may need a browser, and its "failed to load" toast would be baked into
  // index.html for every visitor (check-prerender-toasts.cjs holds the built page to that)
  if (typeof window !== 'undefined') initModules(bootModules.filter((mod) => !get(disabledModules).includes(mod.id)))

  // 54i c: asked BEFORE the markup mounts — three throws inside <Canvas> without a context, which
  // took the whole page down. The prerender (no document) answers yes.
  const webglOk = probeWebGL2()
  // 54i aa: one retry for a lazy chunk that failed to load, then "A new version is ready – Reload".
  // Before the markup too: the {#await import()} panels below start loading as it mounts.
  setReloadGuard(isDirty)
  installChunkReload()
  onMount(() => installTouchSlider()) // one touch rule for every slider (tap on release, sideways drags, vertical scrolls)

  // node graph animations keep running even when the flow drawer is closed
  onMount(() => {
    startFlowCodeRedirect() // showhide-v8 §4: the old Flow code tab opens Code's flow code tab
    // 102b-play: the screen stays awake while playing, filming, recording or watching a hand-off,
    // and a colour dropper sits beside colour fields — both only where the browser has the API
    if (typeof navigator !== 'undefined' && 'wakeLock' in navigator) void import('$lib/wakeLockWiring.js').then((m) => m.startAppWakeLock({ filming: true }))
    if (typeof window !== 'undefined' && 'EyeDropper' in window) void import('$lib/ui/eyeDropper.js').then((m) => m.startEyeDropper())
    // showhide-v8 §6: Windows ▸ Remember layout per scene (both modules lazily: neither belongs on the boot path)
    void Promise.all([import('$lib/uiLayouts'), import('$lib/levels')]).then(([u, l]) => u.startSceneLayouts(l.currentLevel))
    // 27-B: FIRST, so a failure during the rest of this boot is already recorded.
    startDiagnostics()
    startWireErrors()
    // settings-export-import (1.96): the Undo import backup lives 7 days at most (settingsFile.js BACKUP_DAYS; its text starts with the date)
    try { const b = safeStorage.getItem('settings:importBackup'); if (b !== null && !(Date.now() - Date.parse((/^\{"created":"([^"]+)"/.exec(b.slice(0, 80)) || [])[1]) < 7 * 864e5)) safeStorage.removeItem('settings:importBackup') } catch { /* no storage */ }
    // settings-export-import (1.96): the tab that just imported (or undid) settings says so, with Undo import — the module loads only then
    try { if (sessionStorage.getItem('tp:settingsImported') || sessionStorage.getItem('tp:settingsUndone')) void import('$lib/settings/settingsImportNotice.js').then((m) => m.noticeAfterReload()) } catch { /* sandboxed: no notice */ }
    // 48 O1: anonymous error + crash reports (default on, Settings ▸ Privacy; inert without VITE_ERROR_REPORTS_URL)
    startErrorReports()
    // 102 M4: anonymous play statistics, only for a page opened on a published scene (?s=<id>) — lazy, sent by the cloud plugin
    if (embedSceneId) void import('./lib/play/playStats').then((m) => m.startPlayStats(embedSceneId))
    if (!webglOk) reportNoWebGL()
    // 26-A: one rAF loop, ~2 samples a second. Started here rather than inside Scene so
    // it keeps measuring while the canvas is remounting — which is exactly when a
    // report about the app freezing tends to be written.
    startSceneMetrics()
    // 100 C1: is the Cinematic view offered here (a strong desktop on Chrome's WebGPU path)? Asked after the
    // first load has had its turn; a device that left it on comes back to it (the probe mounts the lazy switch).
    // Phones, tablets and headsets stop at worthProbing and download nothing (100-int).
    if (webglOk) setTimeout(() => {
      if (!worthProbing({ desktop: get(deviceClass) === 'desktop' && !browserSaysMobile(), userAgent: navigator.userAgent, gpu: !!(/** @type {any} */ (navigator)).gpu })) return
      void import('$lib/cinematic/cinematicState.js').then((m) => m.probeCinematic().then((ok) => { if (ok && get(m.cinematicPrefs).on) void m.setCinematic(true, false) }))
    }, 4000)
    // 78 F5: the viewport capture stack (one Esc owner, installed before any tool arms)
    startCaptureModes()
    // 34 PF/R1: the always-on light ring (moments, beacon windows) + user recordings
    startPerfRecorder()
    startDetailedProbe()
    // 34 PF (profiler-xr): stream this device's frames to a peer that asks (and watch theirs)
    startPerfLive()
    // 34 R1: performance reports (opt-in; inert without VITE_PERF_REPORTS_URL)
    startPerfBeacon()
    installKeyboardInset()
    installHitSlop()
    // 34 R1: an installed module older than this build expects -> toast + a Modules row
    startStaleModuleWatch()
    // 31-perf P2: automatic levels of detail (a render-time swap; see lod.js)
    startLod()
    // 33: per-object LOD GROUPS (userData.lod / a pack item's `lods`) ride the same render pass
    startLodGroups()
    // 33-scenes: pristine copies of one kit piece draw as ONE instanced call (kitInstancing.js)
    startKitInstancing()
    // …and the numbers ride the bundle, so a report carries them (audit H4 + roadmap
    // 26 section 3's last row).
    registerDiagnosticsSection('scene-budget', () => budgetSummary())
    // The bundle reads its context through registered sections, which is what keeps
    // diagnostics.js a leaf: it never imports a store, the root component does.
    registerDiagnosticsSection('session', () => {
      /** @type {any} */ const peer = get(peers)
      /** @type {any} */ const group = get(objectsGroup)
      /** @type {any} */ const renderer = get(globalRenderer)
      let objects = 0
      let meshes = 0
      group?.traverse?.((/** @type {any} */ o) => {
        if (o === group) return
        objects++
        if (o.isMesh) meshes++
      })
      return {
        peerId: peer?.peer?.id ?? null,
        openConns: peer ? Object.keys(peer.connections ?? {}).length : 0,
        roster: (get(userdata) ?? []).length,
        objects,
        meshes,
        render: renderer?.info
          ? {
              calls: renderer.info.render.calls,
              triangles: renderer.info.render.triangles,
              geometries: renderer.info.memory.geometries,
              textures: renderer.info.memory.textures
            }
          : null
      }
    })
    // 27-H (audit M4): is persistence actually working? `degraded` means settings are
    // applying but not surviving a reload — invisible from the outside, and the first
    // thing worth knowing when somebody reports that their preferences keep resetting.
    registerDiagnosticsSection('storage', () => storageDebug())
    if (agentRequested()) import('$lib/agent/tpAgent').then((m) => m.installTpAgent()).catch((e) => console.error('tpAgent install failed', e))
    // 15-N: register the PWA service worker (a no-cache passthrough — see
    // static/sw.js) so mobile browsers offer "Install app". Dev is skipped: a
    // SW in front of vite's HMR only causes confusion.
    // 36-export: an export ships NO service worker (and has no sw.js to register)
    if ('serviceWorker' in navigator && import.meta.env.PROD && !exportMode)
      navigator.serviceWorker.register('/sw.js').catch(() => {})
    // 27-D (audit C1): SAFE MODE. A scene whose scripts hang on load cannot be repaired,
    // because the editor never gets a frame to repair it in. Opening the same URL with
    // `#safe` starts with the flow runtime PAUSED: the graph loads, the node can be
    // edited or deleted, and Resume (or a reload without the hash) starts it again.
    //
    // The hash is the whole mechanism, deliberately. A HELD key cannot be read at boot —
    // there is no synchronous API for modifier state, only events — so a Shift check here
    // would look like a second way in while being one the first frame could never honour.
    if (typeof location !== 'undefined' && /(^|[#&])safe\b/i.test(location.hash)) {
      flowPaused.set({ paused: true, reason: 'safe mode' })
      showInfoToast(
        'safe-mode',
        'Safe mode: the flow runtime is paused, so scripts are not running. Fix the node, then press Resume.',
        [{ label: 'Resume', action: () => resumeFlowRuntime() }]
      )
    }
    startFlowRuntime()
    startNodeSync()
    startLockSweep()
    startMultiTransform()
    startLightParams()
    startShadowBudget()
    startShadowDefaults()
    startPackRefs()
    startLoadGate() // the loading line's one store (play/loadGate.js)
    startViewMode()
    startInputRuntime()
    startHudViewportDrag()
    startPossess()
    startHandModels()
    loadUserModules()
    startEnvironment()
    // tpenv-v1: the project's looks file (global.tpenv) after boot, lazily (it reads the Explorer library)
    setTimeout(() => import('$lib/tpenvProject.js').then((m) => m.startProjectTpenv()).catch((err) => console.warn('[tpenv] project looks unavailable', err)), 0)
    startSceneMusic()
    startSceneBounds()
    startShortcuts()
    startSnapping()
    // 92 (GC1): an EXPORTED game keeps its progress in its save slots / the levels save, never in the editor's
    // autosave — whose "Restore previous session?" (a true modal) covered the title screen on every return visit:
    // the export's world is empty at boot (its scene loads after), so autosave always found something to offer
    if (!exportMode) startAutosave()
    // 60 Q4: files shared into the app (share_target → sw.js inbox) or opened from the OS
    // (file_handlers → launchQueue); they wait for the restore question (launchInbox.js)
    if (!exportMode) import('$lib/launchInbox').then((m) => m.startLaunchInbox()).catch(() => {})
    startSceneAssets()
    void import('$lib/chat/tpchatStore.js').then((m) => m.startTpchats()) // 56 C10: Scene ▸ chats / references
    void import('$lib/ai/imageCards.js').then((m) => m.startImageCards()) // 66 S4b: imported cards face the camera; Scene ▸ generated
    startCodeWorkspace() // 36-code: scriptEditorOpen -> a workspace tab, file follow
    void startPanelHost() // 70 W5: follow the pop-out layout, bring the saved one back
    startNetworkQuality()
    startAudioDevices() // 23-A3: the device reconcile off objectsGroup
    registerVRPatch() // 23-B1: plugs, cables and knobs in VR
    startMusicToolbox() // 23-B2: the Music toolbox, through the module toolbox registry
    // RW: first visit -> welcome overlay; a new version -> logo dot + one toast
    startWhatsNew()
    // V8: poll the deployed version.json — one reload toast per session (prod only)
    startUpdateCheck()
    // open-core (M1): load a configured cloud plugin (no-op in the OSS build)
    startCloudPlugin()
    // 36-export: an exported game loads its bundled scene + modules and starts playing
    if (exportMode) startExportRuntime()
    // QW: trackpad two-finger pan + pinch page-zoom guards (desktop + mobile)
    startTrackpadNav()
    // 24-D1: an invite link pasted into the open tab (hashchange → dial / ask)
    startInviteLinks()
    // 55 A8: an AI agent's page logs its own tool calls for every peer's AI window — loaded only
    // there (dynamic), so nobody else's boot carries it
    if (isAgentSession()) import('$lib/agentLogRecorder').then((m) => m.startAgentRecorder()).catch(() => {})
    // 24-E2: the editor camera renders the helper layer outside Play (debug toggle in Play)
    startHelperLayer()
    // shader graphs: the compile/target wiring + the replication and history seams
    startShaderGraphs()
    // 47 T1/T2: painted terrains (splat shader) + scatter instances, derived from userData
    startTerrainSurface()
    // D2: re-unifies shared materials by id whenever the scene changes — every carrier
    // (GLTF, a peer's per-object messages, undo) rebuilds materials, and the id survives
    // where the instance does not
    startMaterialSharing()
    // 40 F16: draw physical materials at this device's look tier (transmission / thin film)
    startMaterialTiers()
    startShaderSync()
    startHudSync()
    startSequenceSync()
    startSequencePlayer()
    keepActiveSequence(derived([isLocked, embedMode], ([l, e]) => !l && !e)) // 102-boot-diet-3: was the Timeline's rule
    startHudImages()
    startGameSync()
    // 21-F3: publish our play mode when it changes, and watch for an abandoned round
    startGamePresence()
    startGameShell()
    startSceneSwitch()
    // CO2: the colocation calibration ritual — VR radial entries, trigger hooks,
    // markers, locomotion suppression and the colocated world-grab divert
    startColocationCalibration()
    // CO5: publish which physical ROOM we are in when it changes, so a co-present peer
    // can stop rendering our avatar and stop playing our voice (their side, locally)
    startColocationPresence()
    startLiveCaptions()
    // CO3: persist a calibration as an XRAnchor per room; restore it on the next XR
    // session (zero ritual) and follow the anchor's refined pose while presenting
    startColocationAnchors()
    startColocationNudge()
    // 21-G2: the local project (scene histories + asset list) survives a reload
    // 21-G7: and once it is in, fold every scene's older versions onto the hidden shelf —
    // the migration for a library built before G7 (which minted a card per save) and the
    // one-visible-item invariant for every project that arrives afterwards
    loadProjectManifest().then(() => import('$lib/levels').then((m) => m.foldSceneVersions()))
    // 21-G9: the window title says where you are — "Scene* - Project - theprototype".
    // The dirty asterisk rides autosave's own change signal, throttled: the check
    // serializes the whole scene, so it may never run per keystroke (see the module).
    startSceneIdentity()
    // R22-R1: the shared Explorer index — adopt what peers published, reconcile ours
    startSharedLibrary()
    // #20 P5: deliberately NOTHING to start here. A plain reload comes up in the DEFAULT
    // state — all windows closed — and the layout is restored only by an explicit
    // Restore, by the auto-restore setting, or by loading a file, because it rides the
    // saved payload rather than localStorage.
    // 102-boot-diet-2: the mesh editor's face / edge half is a lazy chunk; fetch it once the editor is idle so
    // the first double-click into Edit Mesh is not a download
    prefetchFaceEdit()
    // ...and the preview window, so the first double-click on a file opens at once
    const idle = /** @type {any} */ (window).requestIdleCallback
    if (typeof idle === 'function') idle(() => loadPreviewWin(), { timeout: 6000 })
    else setTimeout(loadPreviewWin, 3000)
    // store access for automated tests, opt-in via localStorage
    if (safeStorage.getItem('debugStores')) {
      // 34 R4 (A2): one row per hook in $lib/debugHooks.js (no positional tails here any more)
      import('$lib/debugHooks').then((m) => m.installDebugHooks(), (e) => console.error('[debugStores] the debug hook could not load', e))
    }
  })

  // drop 3d files anywhere on the viewport to import them
  function handleDrop(event) {
    // panels with their own drag&drop handle theirs (flow palette, Explorer)
    if (event.target?.closest && (event.target.closest('#flow-list') || event.target.closest('#explorer-list') || event.target.closest('#explorer-window'))) return
    // 39: a drag-to-place bridge drop (placeDrag over a non-viewport element) never places —
    // releasing anywhere but the viewport is a cancel, and over the viewport placeDrag spawns itself
    if (event.dataTransfer?.types?.includes('application/x-tp-place-bridge')) return
    // Explorer cards dropped on the viewport place/texture at the point (96)
    const explorerPayload = event.dataTransfer?.getData('application/x-explorer-item')
    if (explorerPayload) {
      import('./lib/explorerDrop').then((m) => m.dropExplorerItem(JSON.parse(explorerPayload), event.clientX, event.clientY))
      return
    }
    routeDroppedFiles([...(event.dataTransfer?.files ?? [])], event.clientX, event.clientY)
  }

  // plan 81: Ctrl/Cmd+V of a picture or file over the 3D view / Explorer = the same as dropping it there
  /** @param {ClipboardEvent} event */
  function handlePaste(event) {
    // a window that took the paste for itself (chat attach, Generate, a field menu) already handled it
    if (event.defaultPrevented) return
    // the clipboard is only readable inside the event: take the files out now
    let files = Array.from(event.clipboardData?.files ?? [])
    if (!files.length) files = /** @type {File[]} */ (Array.from(event.clipboardData?.items ?? []).map((i) => (i.kind === 'file' ? i.getAsFile() : null)).filter(Boolean))
    if (!files.length) return
    // a paste into a text field (the chat box has its own) stays the field's
    const el = document.activeElement
    if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || /** @type {HTMLElement} */ (el).isContentEditable)) return
    event.preventDefault()
    pasteFiles(files)
  }
  // the Add menu's Paste row (phones, Quest) sends its files here too (a window event, so no prop threading)
  onMount(() => {
    const onPasteFiles = (/** @type {any} */ e) => pasteFiles(e.detail)
    window.addEventListener('tp-paste-files', onPasteFiles)
    return () => window.removeEventListener('tp-paste-files', onPasteFiles)
  })
  /** @param {File[]} files */
  function pasteFiles(files) {
    void import('$lib/clipboardPaste').then((m) => m.routePastedFiles(files, routeDroppedFiles))
  }

  // the viewport drop router: a drop and a paste both end here
  /** @param {File[]} files @param {number} [clientX] @param {number} [clientY] */
  function routeDroppedFiles(files, clientX = window.innerWidth / 2, clientY = window.innerHeight / 2) {
    if (files.length === 0) return
    /** @type {string[]} */
    const skipped = []
    const modelExt = /\.(glb|gltf|obj|stl|fbx|vrm)$/
    // 17-D2: a .mtl / texture dropped ALONGSIDE a model is its companion, not
    // an unsupported file — importFile pairs them up.
    const companionExt = /\.(mtl|png|jpe?g|webp|bmp|gif)$/i
    const companions = files.filter((file) => companionExt.test(file.name))
    // 57 M1: animation clip files go to the Explorer (converted to .tpanim) and onto the rig under the cursor
    const clipExt = /\.(tpanim|vrma|bvh)$/i
    const clipFiles = files.filter((file) => clipExt.test(file.name))
    if (clipFiles.length) import('./lib/explorerDrop').then((m) => m.dropClipFiles(clipFiles, clientX, clientY))
    // 60 Q5: a drop of nothing but images is not a model's companions — they used to be
    // dropped silently. Ask what they are for: a reference image to build over, or the Explorer.
    const imageExt = /\.(png|jpe?g|webp|bmp|gif)$/i
    if (files.every((file) => imageExt.test(file.name))) {
      underlayDropMenu.set({ x: clientX, y: clientY, files })
      return
    }
    // 59 T1/T7b: ONE model file may be a new version of an object (its own export back from a tool,
    // or dropped onto the selected object) — modelDrop asks; several are always new objects
    const models = files.filter((file) => modelExt.test(file.name.toLowerCase()))
    // 102: Gaussian splats (.ply / .spz / .splat) go to the Explorer through the splat gate, then into the scene
    const splatExt = /\.(ply|spz|splat)$/i
    const splatFiles = files.filter((file) => splatExt.test(file.name))
    if (splatFiles.length)
      Promise.all([import('./lib/splat/splatImport.js'), import('./lib/explorerDrop')]).then(([s, d]) => s.importSplatFiles(splatFiles, d.dropTarget(clientX, clientY).point))
    files.forEach((file) => {
      const name = file.name.toLowerCase()
      if (clipFiles.includes(file) || splatFiles.includes(file)) return
      if (modelExt.test(name) && models.length === 1) import('./lib/modelDrop').then((m) => m.dropModelFile(file, { companions, clientX, clientY }))
      else if (modelExt.test(name)) importFile(file, file.name.replace(modelExt, ''), undefined, undefined, companions)
      else if (name.endsWith('.json')) load(file)
      // 64-vector: an SVG becomes vector shapes on the surface under the drop (a lazy chunk; the file is untrusted)
      else if (name.endsWith('.svg')) import('./lib/vector/vectorSvgActions.js').then((m) => m.importSvgFile(file, clientX, clientY))
      else if (!companions.includes(file)) skipped.push(file.name)
    })
    if (skipped.length > 0)
      showToast('Unsupported: ' + skipped.join(', ') + '. Supported formats: .glb, .gltf, .obj, .stl, .fbx (models), .ply, .spz, .splat (Gaussian splats), .svg (vector shapes), .json (scene)')
  }
</script>

<svelte:window on:dragover|preventDefault on:drop|preventDefault={handleDrop} on:paste={handlePaste} />
<!-- 53 A3: FIRST in the document, so it is the first thing Tab reaches -->
<KeyboardNav />

{#if !$isLocked && !$embedMode}
<!-- 70 W2: a panel in a pop-out window is unmounted here (one panel, one place); it remounts in its
     own last dock / float mode when it comes back -->
{#if !$panelAway.flow}<Flow />{/if}
{#if !$panelAway.animation}<LazyDockWindow key="animation" closed={$animationClose} />{/if}
{#if !$panelAway.uv}<LazyDockWindow key="uv" closed={$uvEditorClose} />{/if}
{#if !$panelAway.shader}<LazyDockWindow key="shader" closed={$shaderEditorClose} />{/if}
{#if !$panelAway.hud}<LazyDockWindow key="hud" closed={$hudEditorClose} />{/if}
{#if !$panelAway.timeline}<LazyDockWindow key="timeline" closed={$timelineClose} />{/if}
{#if !$panelAway.explorer}<Explorer />{/if}
{#if !$profilerClose && !$panelAway.profiler}
<Lazy load={() => import('./components/editors/Profiler.svelte')} />
{/if}
{#if !$codeWorkspaceClose && !$panelAway.code}
<Lazy load={() => import('./components/editors/CodeWorkspace.svelte')} />
{/if}
<TextEditorWindow />
<!-- 40-image (F13): the Image editor; renders nothing until an image is opened in it -->
<!-- R22 round 12: ONE INSTANCE PER OPEN PREVIEW. With the multi-window pref off the list
     never holds more than one, so this renders exactly what it always did. -->
<!-- 102-boot-diet-2: the component loads ONCE (idle prefetch, or the first preview) and every window then mounts
     synchronously, as with the static import — ~15 KB gz the editor no longer boots with -->
{#if FilePreviewWin}
{#each $previewWindows as w, i (w.id)}
  <svelte:component this={FilePreviewWin} winId={w.id} index={i} />
{/each}
{/if}
<ModelPreviewWindow />
{/if}
<Menu />
<PlaceDragOverlay />
<WindowsOverlay />
<!-- 29-E + 36-export: the player's chrome on a play link / embed / exported game (start card,
     fullscreen, the open-in-app link) and the runtime-drawn "Made with ThePrototype" badge -->
<EmbedChrome />
<MadeWithBadge />
{#if $isLocked && $helpersInPlay}
  <!-- 24-E2: helpers are rendering inside Play on purpose — say so, so a screenshot
       cannot be mistaken for the game (the SimControls chip corner) -->
  <div id="helpers-debug-chip" class="pointer-events-none fixed right-4 top-16 rounded-sm bg-amber-500/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-black" style="z-index: var(--z-hud)">DEBUG · helpers</div>
{/if}
<!-- the confirm dialog, on the first question; a load that fails answers the asker false (the cancel path) -->
<Lazy load={loadConfirmModal} when={!!$confirmDialog} keep close={() => resolveConfirm(false)} />
<ContextLostOverlay />
<RenderPausedOverlay />
<ImportDuplicatesModal />
<StorageModal />
<!-- 36 U9: Replace model… for a loading/failed placeholder, and the hover tooltip over one -->
<ReplaceModelModal />
{#if $editInBlenderCard}<Lazy load={() => import('./components/menu/EditInBlenderCard.svelte')} />{/if}
<PlaceholderTooltip />
<CharacterDialogs />
<DrawToolbar />
<!-- 64-vector: the shapes toolbar, a lazy chunk mounted only while the draw tool or Edit points is on -->
{#if $vectorTool || $vectorEditObject}<Lazy load={() => import('./components/menu/toolbars/VectorToolbar.svelte')} />{/if}
{#if $sculptObject}<Lazy load={import.meta.env.SSR ? notOnServer : () => import('./components/menu/toolbars/SculptToolbar.svelte')} />{/if}
<SplineToolbar />
<MeasureToolbar />
<PathCaptureToolbar />
<!-- 64-2d D6: the 2D toolbar, while the flat 2D view is on (a lazy chunk; nothing at boot but the store) -->
{#if $view2d.on && !$isLocked && !$embedMode}<Lazy load={() => import('./components/sprite2d/Toolbar2d.svelte')} />{/if}
<CaptureBanner />
<TourChip />
<!-- 60 Q5: Reference images (+ the image-drop "Use as reference" menu) -->
<!-- Reference images: the window on its first open or on an image drop's "Use as reference" -->
<Lazy
  load={loadUnderlayWindow}
  when={$underlayWindowOpen || !!$underlayDropMenu}
  keep
  close={() => (underlayWindowOpen.set(false), underlayDropMenu.set(null))}
/>
<!-- A5: module toolboxes. OUTSIDE the {#if !$isLocked} block — a toolbox that opted
     into playMode has to survive Play mode, and the layer decides per box. -->
<ModuleToolboxLayer />
<!-- 48 D1: the Debugger panel. OUTSIDE the {#if !$isLocked} block — Play is where it works -->
{#if $debugOpen && !$embedMode && !$panelAway.debugger}
<Lazy load={() => import('./components/editors/FlowDebugger.svelte')} />
{/if}
<!-- the Modules manager restores the side panels when it sees modulesOpen false, so it is first mounted OPEN -->
<Lazy load={loadModulesManager} when={$modulesOpen} keep openOnly hold close={() => modulesOpen.set(false)} />
<!-- 36-export: loaded and mounted only while open (the Profiler idiom) — a closed modal costs
     the boot nothing and the editor runs exactly as before until somebody asks to export -->
<!-- 102 M1: Simplify — the lazy-modal idiom: mounted (and its simplifier loaded) only while open -->
{#if $simplifyDialog}
<Lazy load={() => import('./components/menu/dialogs/SimplifyDialog.svelte')} />
{/if}
<!-- 102 M2: Export for 3D print / AR — same idiom (writers, zip and USDZExporter load with it) -->
{#if $export3dDialog}
<Lazy load={() => import('./components/menu/dialogs/Export3dDialog.svelte')} />
{/if}
{#if $publishExportOpen}
<Lazy load={import.meta.env.SSR ? notOnServer : () => import('./components/menu/dialogs/PublishExportModal.svelte')} />
{/if}
<!-- 36-share: Tools ▸ Recording — mounted while open or while a recording runs (its progress bar) -->
{#if $recordingOpen || $recordingState.status !== 'idle'}
<Lazy load={import.meta.env.SSR ? notOnServer : () => import('./components/menu/dialogs/RecordingDialog.svelte')} />
{/if}
<!-- 98 P2: Photo mode (a path-traced still) — loaded only while open; the tracer is a further chunk -->
{#if $photoOpen && !$embedMode}
<Lazy load={import.meta.env.SSR ? notOnServer : () => import('./components/photo/PhotoDialog.svelte')} />
{/if}
<!-- 68 V1: Film mode (the phone as a scene camera's viewfinder) — loaded only while open -->
{#if $filmOpen && !$embedMode}
<Lazy load={import.meta.env.SSR ? notOnServer : () => import('./components/film/FilmMode.svelte')} />
{/if}
<DungeonMinimap />
<StatsOverlay />
<ProblemReport />
<!-- 67: agent panels — loaded the first time an agent opens one, so the boot carries none of it -->
{#if ($agentPanelsLive > 0 || $openScenePanels.length > 0 || $scenePanelsListOpen) && !$embedMode}
<Lazy load={() => import('$lib/agentPanels.js')} pick="AgentPanelsView" />
{/if}
<!-- 47-cc0: the Asset Browser — loaded the first time it opens, so the boot carries none of it -->
{#if $assetBrowserOpen}
<Lazy load={import.meta.env.SSR ? notOnServer : () => import('./components/editors/AssetBrowser.svelte')} />
{/if}
<PlayReticle />
<!-- 38 R8 (NOTES-38 #4): "Playing · Press Esc to stop" — scene-configurable, play-only -->
<PlayBanner />
<MomentHost />
<!-- W4: the touch play controls (virtual stick, look drag, exit). Beside PlayReticle
     and outside the {#if !$isLocked} block for the same reason: they exist ONLY while
     playing, which is exactly where that block draws nothing. -->
<TouchPlayControls />
<!-- CO2: the colocated badge — outside the isLocked gate, colocation survives play mode -->
<ColocationBadge />
<!-- A2: the HUD renders in PLAY mode, so it sits outside the {#if !$isLocked} block
     above (a game HUD that dies when you press play is no HUD at all). --z-hud, no
     new tier: it beats the camera PiP and loses to modal/toast/menu. -->
<HudLayer />
<!-- mac-play-notices: what a PLAYER must read (toasts hide in Play): one notice at a time, top centre under the
     banner — after HudLayer, so at the same --z-hud it draws over a game's HUD text, never over its buttons -->
<PlayNotices />
<!-- 93: the level-change cover, the game's loading screen, the checkpoint flash (LOCAL) -->
<LevelTransition />
<!-- 50 R1: the AR table's dom-overlay root (rendered always, hidden until a phone asks for AR) -->
<ARTableOverlay />
<PickCycleHint />
<!-- 53-reader (A4): the polite + assertive live regions — outside every gate, so a toast hidden
     from the viewport and a selection made in any mode are still read aloud -->
<LiveRegions />
<!-- 30 P1: the game chip — "Game · <state>" + ▶ Test play. Beside HudLayer because it is the
     editor's stand-in for a game's screens, which HudLayer no longer draws outside Play.
     Editor-only (it hides itself in Play, in VR and in embed mode). -->
<GameChip />
<AutoQualityNotice />
<ShortcutSheet />
<!-- 38 R8 (NOTES-38 #14): Ctrl+K -->
<!-- the command palette (and its list, its ranking, the Settings search index) on the first Ctrl+K -->
<Lazy load={loadCommandPalette} when={$commandPaletteOpen} keep hold close={() => commandPaletteOpen.set(false)} />
<!-- 31 K3: the pause menu every game shares (Esc / the corner Menu button) -->
<!-- the pause menu (its pages, the corner Menu button, the join card, the title over editor Play), the moment a
     game can want it, so the first Escape finds it loaded -->
<Lazy
  load={loadGameShellMenu}
  when={$isLocked === true || $editorMode === 'interact' || $shellMenu.open || $titleScreen.open}
  keep
/>
<CaptionOverlay />
<!-- section-cut: players slide the cuts their author left open (local view only) -->
<Lazy load={() => import('./components/play/SectionCutSlider.svelte')} when={($isLocked === true || $editorMode === 'interact') && $sectionCutRows.some((r) => r.on && r.visitors)} />
<PlayerColorFilter />
<FpsCounter />
<FlyModeHud />

<!-- W9: THE VIEWPORT IS A LAYOUT REGION.
     threlte's Canvas fills its parent (`width/height: 100%`) and sizes the renderer
     from a ResizeObserver on that parent, so shrinking this wrapper is the whole
     mechanism: the drawing buffer, the camera aspect, the composer and N8AO all
     follow from threlte's own resize task, once per frame.
     `bottom` is the open dock's height, which is what makes the dock a REGION (the
     DCC behaviour: the canvas ends where the panel begins) instead of an overlay
     drawn on top of a full-window canvas. No `z-index` — a stacking context here
     would trap the PiP frame and the framing guide; the dock's --z-dock (35)
     already sits above the canvas at the default 0. No `transition` either: each
     step reallocates the composer's render targets, so animating the inset turns one
     realloc into one per frame. -->
<!-- 53 A3: #viewport is the skip link's target; it takes focus only when the keyboard asks
     (keyboardNav.focusViewport lends it a tabindex), so a mouse press still focuses <body> -->
<div id="viewport" role="region" aria-label="3D viewport" class="viewport" class:viewport-inset={$viewPrefs.dockPushesViewport && !$embedMode}>
  {#if webglOk}
  <MainCanvas>
    <Scene />
  </MainCanvas>
  {/if}
</div>
{#if !webglOk}<NoWebGLScreen />{/if}

<style>
  .viewport {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    bottom: 0;
  }
  /* the pref OFF keeps the pre-W9 behaviour: a full-window canvas the dock covers */
  /* 53 A3: the keyboard is in the 3D view — an inset ring (the canvas fills the box) */
  .viewport:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: calc(-1 * var(--focus-ring-width));
  }
  .viewport-inset {
    bottom: var(--bottom-inset, 0px);
  }
</style>
