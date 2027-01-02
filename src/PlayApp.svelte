<script>
  // 94 SP1 — THE PLAY ENTRY'S ROOT (`/play`, src/routes/play). The editor's App.svelte minus every
  // editor surface: no Menu (sidebar, pill, panels, toasts), no node / shader / HUD / UV / animation /
  // timeline editors, no Explorer, Inspector, AI window, settings, toolbars or modals that only
  // editing opens. What stays is the player: the viewport (<Scene>, the SAME component the editor
  // plays in), the play HUD, touch controls, the game shell, the player's chrome (EmbedChrome), the
  // peer layer and the runtime starters below — each one the editor's own function, started in the
  // editor's order, so a game plays through one code path in both pages (no fork of the runtime).
  //
  // RULE for this file: a STATIC import here is paid by every shared play link before its first
  // frame (perf/boot-budget.json holds it, `node scripts/boot-size.cjs --check`). Anything a game
  // only sometimes needs is an `import()` at the point of use.
  // fix-play-link: the app's stylesheet (tokens, fonts, the shared kit). The play entry never loaded
  // it, so every kit surface here — the modules ask, the confirm dialog, the start card's tokens —
  // rendered in the browser's default serif with no colours (device lab, Quest 3 + folded N6)
  import './app.css';
  import { safeStorage } from '$lib/safeStorage';
  import '$lib/threeFixes.js';
  import '$lib/troikaFonts.js';
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  // 101 F3: the main renderer comes from the renderer seam (see App.svelte)
  import MainCanvas from './components/MainCanvas.svelte';
  import Scene from './components/Scene.svelte';
  import Lazy from './components/shared/Lazy.svelte'; // 2.0 EDIT-06: every part that loads on first need
  import { loadConfirmModal, loadGameShellMenu, loadSceneLoadBar } from '$lib/lazyParts';
  import { loadHeld } from '$lib/play/loadHold.js';
  import { sceneLoad } from '$lib/sceneLoader';
  import { sessionHost } from '$lib/connectionState';
  import { confirmDialog, resolveConfirm } from '$lib/confirmDialog';
  import ContextLostOverlay from './components/ContextLostOverlay.svelte';
  import NoWebGLScreen from './components/NoWebGLScreen.svelte';
  import RenderPausedOverlay from './components/RenderPausedOverlay.svelte';
  import EmbedChrome from './components/play/EmbedChrome.svelte';
  import XrButtons from './components/play/XrButtons.svelte';
  import MadeWithBadge from './components/play/MadeWithBadge.svelte';
  import PlayReticle from './components/play/PlayReticle.svelte';
  import PlayBanner from './components/play/PlayBanner.svelte';
  import MomentHost from './components/moment/MomentHost.svelte'; // 95 SM1/SM2: Share a moment (buffer + preview load lazily)
  import TouchPlayControls from './components/play/TouchPlayControls.svelte';
  import DungeonMinimap from './components/play/DungeonMinimap.svelte';
  import HudLayer from './components/hud/HudLayer.svelte';
  import PlayNotices from './components/play/PlayNotices.svelte'; // mac-play-notices: what a player must read (no toasts here)
  import LevelTransition from './components/hud/LevelTransition.svelte'; // 93 LP1/LP2
  import { isLocked, editorMode } from './stores/sceneStore';
  import { shellMenu } from '$lib/gameShell';
  import { titleScreen } from '$lib/gameMenus';
  import CaptionOverlay from './components/play/CaptionOverlay.svelte';
  import { sectionCutRows } from '$lib/sectionCuts'; // section-cut: the Play slider mounts only while a cut is open to players
  import PlayerColorFilter from './components/play/PlayerColorFilter.svelte';
  import FpsCounter from './components/hud/FpsCounter.svelte';
  import AutoQualityNotice from './components/AutoQualityNotice.svelte';
  import LiveRegions from './components/ui/LiveRegions.svelte';
  import { probeWebGL2, reportNoWebGL } from '$lib/webglSupport.js';
  import { installChunkReload } from '$lib/chunkReload.js';
  import { installTouchSlider } from '$lib/touchSlider.js';
  import './lib/overloadGuard';
  import './lib/textSelection';
  import { flowPaused } from './stores/flowStore';
  import { initModules, disabledModules } from '$lib/moduleSDK';
  import { bootModules } from './modules/boot.js';
  import { startDiagnostics } from '$lib/diagnostics';
  import { startWireErrors } from '$lib/wireErrors';
  import { startErrorReports } from '$lib/errorReports';
  import { embedSceneId } from '$lib/playMode';
  // 63 PG1: an exported game (play.js beside index.html) boots THIS entry, never the editor's
  import { exportMode } from '$lib/export/exportBoot.js';
  import { startSceneMetrics } from './lib/sceneBudget';
  import { startPerfRecorder } from './lib/perf/recorder';
  import { startPerfBeacon } from './lib/perf/beacon';
  import { startLod } from './lib/lod';
  import { startLodGroups } from './lib/lodGroup';
  import { startKitInstancing } from './lib/kitInstancing';
  import { startFlowRuntime } from '$lib/flowRuntime';
  import { startNodeSync } from '$lib/nodesHandler';
  import { startLightParams } from '$lib/lightParams';
  import { startShadowBudget } from '$lib/shadowBudget';
  import { startShadowDefaults } from '$lib/shadowDefaults';
  import { startPackRefs } from '$lib/packRefs';
  import { startViewMode } from '$lib/viewMode';
  import { startInputRuntime } from '$lib/inputRuntime';
  import { startPossess } from '$lib/possess';
  import { startHandModels } from '$lib/handModels';
  import { startEnvironment } from '$lib/environment';
  import { startSceneMusic } from '$lib/sceneMusic';
  import { startSceneBounds } from '$lib/sceneBounds';
  import { startSceneAssets } from '$lib/sceneAssets';
  import { startNetworkQuality } from '$lib/networkQuality';
  import { startAudioDevices } from './lib/audioDevices';
  import { startCloudPlugin } from '$lib/cloudPlugin';
  import { startTrackpadNav } from '$lib/trackpadNav';
  import { startInviteLinks } from '$lib/inviteLinks';
  import { startHelperLayer } from '$lib/helperLayer';
  import { startShaderGraphs } from '$lib/shaderGraph';
  import { startTerrainSurface } from '$lib/terrainSurface';
  import { startMaterialSharing } from '$lib/materialSharing';
  import { startMaterialTiers } from '$lib/materialTiers.js';
  import { startShaderSync } from '$lib/shaderSync';
  import { startHudSync } from '$lib/hudSync';
  import { startSequenceSync } from '$lib/sequenceBoot'; // boot-diet-195: sync loads with the first sequence
  import { startSequencePlayer } from '$lib/sequenceBoot'; // boot-diet-195: the player loads with the first sequence
  import { startHudImages } from '$lib/hudImages';
  import { startGameSync } from '$lib/gameSync';
  import { startGamePresence } from '$lib/gamePresence';
  import { startGameShell } from '$lib/gameShellWire';
  import { startPlayEntry } from '$lib/play/playBoot.js';
  import { notePinFilter } from '$lib/annotationsHandler';
  // the peer layer: the editor's Connect bar creates it on mount, before the Canvas mounts <Scene>
  // (whose self row and camera sends need a peer id); the play entry has no Connect bar, so it
  // creates the same PeerConnection here, during its own init. An invite hash is read by the
  // constructor exactly as in the app (94-routes A4).
  import { createPeer, PeerConnection } from '$lib/peerHandler.svelte';
  import { peers, waitingForApproval } from './stores/appStore';
  import { noKeepRunning } from '$lib/sandbox/engine.js';
  // 116 moderation: a play page never offers Keep running for code the community library removed
  noKeepRunning();

  // before children mount: node components / effects must exist when the runtime first looks them up.
  // Not under the Node prerender (see App.svelte): no module load is attempted there
  if (typeof window !== 'undefined') initModules(bootModules.filter((mod) => !get(disabledModules).includes(mod.id)));

  if (typeof window !== 'undefined' && !get(peers)) peers.set(new PeerConnection(createPeer(), () => {}));

  const webglOk = probeWebGL2();
  installChunkReload();
  onMount(() => installTouchSlider());

  onMount(() => {
    startDiagnostics();
    startWireErrors();
    startErrorReports();
    // 102 M4: anonymous play statistics for the published scene (?s=<id>) — lazy, sent by the cloud plugin
    if (embedSceneId) void import('$lib/play/playStats').then((m) => m.startPlayStats(embedSceneId));
    if (!webglOk) reportNoWebGL();
    startSceneMetrics();
    startPerfRecorder();
    startPerfBeacon();
    startLod();
    startLodGroups();
    startKitInstancing();
    // 27-D safe mode: `#safe` starts the flow runtime paused (a hanging script cannot lock the page)
    if (typeof location !== 'undefined' && /(^|[#&])safe\b/i.test(location.hash)) flowPaused.set({ paused: true, reason: 'safe mode' });
    startFlowRuntime();
    startNodeSync();
    startLightParams();
    startShadowBudget();
    startShadowDefaults();
    startPackRefs();
    startViewMode();
    startInputRuntime();
    startPossess();
    startHandModels();
    startEnvironment();
    startSceneMusic();
    startSceneBounds();
    startSceneAssets();
    startNetworkQuality();
    startAudioDevices();
    // fix-play-link: the modules this player installed come back at boot, as in the editor — the
    // play entry never restored them, so "This scene uses modules" asked on every visit. Before the
    // plugin, whose `?s=` load runs the ask (and the ask waits for this restore)
    import('$lib/userModules').then((m) => m.loadUserModules());
    startCloudPlugin();
    startTrackpadNav();
    startInviteLinks();
    startHelperLayer();
    startShaderGraphs();
    startTerrainSurface();
    startMaterialSharing();
    startMaterialTiers();
    startShaderSync();
    startHudSync();
    startSequenceSync();
    startSequencePlayer();
    startHudImages();
    startGameSync();
    startGamePresence();
    startGameShell();
    // `?scene=<url>`, `window.tpPlay`, the frame's postMessage events (src/lib/play/playBoot.js)
    startPlayEntry();
    // 63 PG1: the exported game's own boot (its modules, scene.tpscene, defaults, play) — lazy, so a
    // shared play link pays nothing for it
    if (exportMode) void import('$lib/export/exportRuntime.js').then((m) => m.startExportRuntime());
    // 102b-play: the play app pins only notes shown to visitors (a review note is not for players)
    notePinFilter.set((/** @type {any} */ n) => n?.visitors === true);
    // 102b-play: the screen stays awake while playing or watching (lazy, only where Wake Lock exists)
    if ('wakeLock' in navigator) void import('$lib/wakeLockWiring.js').then((m) => m.startAppWakeLock());
    // the hook table is ~300 lazy loaders: a play link pays for it only when a test asks
    if (safeStorage.getItem('debugStores')) import('$lib/debugHooks').then((m) => m.installDebugHooks({ play: true }));
  });
</script>

<EmbedChrome />
<XrButtons />
<MadeWithBadge />
<!-- the confirm dialog, on the first question; a load that fails answers the asker false (the cancel path) -->
<Lazy load={loadConfirmModal} when={!!$confirmDialog} keep close={() => resolveConfirm(false)} />
<ContextLostOverlay />
<RenderPausedOverlay />
<DungeonMinimap />
<PlayReticle />
<PlayBanner />
<MomentHost />
<TouchPlayControls />
<HudLayer />
<PlayNotices />
<!-- 93: the level-change cover, the game's loading screen, the checkpoint flash (LOCAL) -->
<LevelTransition />
<!-- a link that only joins a session has no scene file: the loading screen ends at once (the host may still have to let the
     player in), and the host's objects come after it. They show as the editor's loading line. Only for them: what a scene
     file still loads far away after the start stays quiet, as before (loadScreen.js). Fetched while the player waits to
     be let in: once the objects come, the page is too busy to fetch and mount it in time -->
<Lazy load={loadSceneLoadBar} when={!$loadHeld && !$sceneLoad && (!!$sessionHost || $waitingForApproval.length > 0)} />
<LiveRegions />
<AutoQualityNotice />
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

<div id="viewport" role="region" aria-label="3D viewport" class="viewport">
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
    inset: 0;
  }
  .viewport:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: calc(-1 * var(--focus-ring-width));
  }
</style>
