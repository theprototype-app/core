# games-in-vr: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## VR modes: what a grip may hold, and locomotion policy
Files: `src/lib/vr/vrGrip.js:28` (`SCENERY_EXTENT`), `src/lib/locomotionPolicy.js:34` (`locomotionPolicy`), `src/lib/locomotionPolicy.js:87` (`normalizeSpawn`), `src/lib/charController.js:677` (`resolveWalk`), `src/lib/playSpawn.js:46` (`desktopSpawn`)
- `vrGrip.js` is pure and decides what a grip may hold. In Edit anything at least 4 m on an axis, or containing the viewer's head, is scenery: the grip grabs the world instead. Why: that is what keeps the Edit world grab working in game scenes.
- In Interact a grip grabs only dynamic bodies, rigidly, with no select and no undo, and never the world.
- `locomotionPolicy.js` is pure. `play.locomotion {teleport?, fly?}` absent means false in Interact and Play. Edit always flies and teleports.
- `normalizeSpawn` returns `{position, yaw[, vrOnly]}` and also reads the older first form `{pos, yaw}`.
- `charController.resolveWalk` is shared by desktop and VR: a capsule, gravity, 0.3 m autostep. The dungeon raster also clamps the rapier tier.
- `playSpawn.js` holds `desktopSpawn` and `spawnDesktopPlayer`. VR moves the rig so the feet land on the spawn, facing its yaw.

## Entering a headset session in a game
Files: `src/lib/vr/modes.js:48` (`onVRSessionStart`), `src/lib/vr/modes.js:205` (`vr-mode-label`), `src/lib/moduleWorld.js:32` (`MODULE_WORLD_ROOT`), `src/lib/helperLayer.js:75` (`helpersHiddenFor`), `tests/e2e/fakeXR.cjs:12` (`install`)
- `onVRSessionStart` puts a game in Interact. A game here is a scene with a showWhile screen, a spawn, or a `userData.play` publisher.
- Left Y toggles Edit and Interact (right B when the radial menu is on the left), with a forced haptic tick and the `vr-mode-label` wrist label.
- `moduleWorld.js` re-homes every registered module group under `module-world-root` inside the world rig, so module content follows world grabs. It uses a `scene.remove` shim. playPublishers and moduleContent scan that root.
- `helperLayer.helpersHiddenFor` hides helpers in Play or Interact (see the HELPER_LAYER gotcha).
- `tests/e2e/fakeXR.cjs` is a fake XR session that drives the real per-frame path (install/pose/button/stick/installSpace/head).
- Suites `vr-helper-eyes`, `interact-clean-view`, `vr-grips-by-mode`, `vr-walk-interact`, `vr-mode-spawn`, `module-world-root`, plus vitest vrGrip and locomotionPolicy.

## Game feel: sound, music, haptics, bursts, announcements
Files: `src/lib/gameFeel.js:20` (`gameFeelActive`), `src/lib/gameSfx.js:66` (`MAX_LIVE`), `src/lib/gameMusicPresets.js:39` (`MUSIC_PRESETS`), `src/lib/vr/haptics.js:35` (`hapticPulse`), `src/lib/effectsBurst.js:138` (`warmUp`)
- All game-feel leaves hang under one debug name, `__stores.gameKit`.
- `gameFeel.js` is the one Interact/Play predicate.
- `gameSfx.js`: 20 procedural sounds on the sfx bus with a 24-voice cap. An unknown name is a no-op.
- `gameMusic.js` plus `gameMusicPresets.js`: 7 presets on the session clock. Music is refused from Edit and stopped on leaving Interact or Play.
- Settings > Interface > Sound holds two volumes, stored through safeStorage.
- `hapticPatterns.js` plus vrControls.hapticPattern and hapticKnock. hapticPulse is silent in Edit through one funnel. A 4th `force` argument exists only for the mode tick.
- `effectsBurst.js` is a pooled 12x96 Points system at scene root, local to each peer. `warmUp` compiles the material at build. Why: otherwise the first burst of a session is lost to a shader compile.
- `gameAnnounce.js` shows through HudLayer's `#game-announce` on desktop and a head-locked banner in VR.
- Suites `game-audio`, `game-haptics`, `game-effects`.

## VR game input, the game panel and the sweep
Files: `src/lib/vr/vrGameInput.js:79` (`clickTargetOf`), `src/lib/vr/vrGamePanel.js:82` (`STAGE_W`), `src/lib/vr/vrHudPrefs.js:13` (`vr:gameStrip`), `src/lib/sdk/registries.js:78` (`runClickHandlers`), `src/lib/playInteract.js:301` (`interactClick`)
- `vrGameInput.js` gives hover tap and press bump, and is the one "clickable" resolver.
- `vrGamePanel.js`: a menu-type screen is drawn on a canvas board 1.2 m ahead with lazy yaw follow. A screen is menu-type when its input is 'menu', when it has an enabled control, or when its showWhile is menu, paused or over.
- Every other screen's lines ride the left-wrist card and an optional head strip (`vr:gameStrip`).
- Hold-and-sweep: the tip fires the nearest touching clickable once, and the laser does while held. The click ctx is `{source, mode}`. A handler registered with `{sweep:false}` opts out.
- Scene's VR trigger fallthrough in Interact and Play is `interactClick`, never a select.
- Suites `vr-game-panel`, `vr-sweep`.

## Game feel flow nodes
Files: `src/lib/gameFeelActions.js:39` (`GAME_FEEL_ACTIONS`), `src/lib/flowRuntime.js:206` (`actionSeenAt`)
- `gameFeelActions.js` holds the Announce, Game Sound, Effect Burst, Controller Buzz, Game Music and On Grab flow nodes.
- They run locally on every peer from the replicated stamp, inside the actionSeenAt family.
- Music is a declaration.
- Suite `game-feel-nodes`.

## Teleport rules and world grab in Interact
Files: `src/lib/teleportRules.js:27` (`TELEPORT_RECENTRE`), `src/lib/vr/locomotion.js:217` (`teleportVerdict`), `src/lib/playSettings.js:113` (`boundsOwner`), `src/lib/locomotionPolicy.js:34` (`locomotionPolicy`), `src/lib/sdk/world.js:19` (`locomotion`)
- `teleportRules.js` is a pure leaf with vitest coverage. vrControls exposes `teleportVerdict(from, to, normalY)`.
- In Interact a teleport lands only on a walkable surface (normal y >= 0.7).
- It must land inside `play.bounds` (`{min, max}`). A publisher's bounds are in its own frame (`boundsOwner`). Without bounds, the content box shrunk by 0.3 m is used.
- On a dungeon raster it must land on a floor cell.
- No collider or mesh may sit in the 1.1 m line. A dynamic body or a transient copy never refuses. Why: the Stars Room's floating stars.
- A red arc means refused, and release does nothing.
- `play.locomotion.worldGrab` gives Interact and Play the Edit world gestures when a grip starts on no grabbable (`locomotionPolicy(...).worldGestures`).
- Modules probe the feature through `api.locomotion`.

## VR panels draw over the scene
Files: `src/lib/vr/vrPanelOverlay.js:24` (`PANEL_ORDER`), `src/lib/vr/vrPanelOverlay.js:26` (`BEAM_ORDER`), `src/lib/sdk/view.js:51` (`vrPanel`), `src/lib/vr/vrGameInput.js:98` (`clickTargetAlong`)
- `vrPanelOverlay.js` is a leaf. Every VR panel joins the transparent list at PANEL_ORDER 5000 behind one sentinel whose onBeforeRender clears depth. Panels draw over the scene yet still depth-test among themselves.
- The beam and reticle take BEAM_ORDER 5010 while they end on a panel.
- `userData.vrOverlay = false` opts a panel out. `api.vrPanel(group)` registers module menus.
- The laser is normal-blended with a solid hit dot, and the board fills its hovered button.
- Module content ends the beam: vrGameInput resolves meshes under module-world-root.
- The radial menu lights the sector under the stick and the trigger picks it.

## The game shell: one pause menu in every game
Files: `src/lib/gameShell.js:65` (`openShellMenu`), `src/lib/gameSettings.js:143` (`tp:game:<id>:shell`), `src/lib/gameShellWire.js:32` (`startGameShell`), `src/components/hud/GameShellMenu.svelte:221` (`game-shell-menu`), `src/lib/qualityGovernor.js:415` (`applyGameQuality`)
- The parts: `gameShell.js` (state and actions), `gameSettings.js` (leaf: per-game rows persisted via safeStorage `tp:game:<id>:shell`), `gameShellWire.js` (buses, haptics, turning, quality), `shellPanelDraw.js` (the VR pages), `fpsMeter.js`, `comfortVignette.js`.
- There is one pause menu in every game. Desktop: Escape or the corner Menu (`#game-shell-menu`, `[data-shell-item]`, `[data-shell-setting]`, `#game-fps-counter`). VR: the board footer and left X.
- The shell is local: it replicates nothing and never pauses the shared world.
- Escape in a game opens the menu. Leaving Play from a game is the menu's Back to editor. Suites that pressed Escape to leave a game had to move to it.
- `qualityGovernor.applyGameQuality` pins High at level 0, Medium at 3, Low at 7. A pin outranks the headset's entry floor: no floor while pinned, and going back to Auto in a session re-takes it.

## Auto LOD and the quality governor in XR
Files: `src/lib/lod.js:136` (`registerLodPass`), `src/lib/lodCore.js:26` (`minTriangles`), `src/lib/qualityGovernorCore.js:113` (`xrThresholds`), `src/lib/sdk/storage.js:55` (`lod`), `src/lib/sdk/quality.js:22` (`quality`)
- `lod.js` plus `lodCore.js`: auto LOD for loaded meshes of 3000 triangles or more, as a render-time geometry swap in scene.onBeforeRender/onAfterRender.
- The tree and every serializer only ever see the source geometry.
- The meshoptimizer levels are built once per asset in the decimation worker. Modules use `api.lod`.
- The governor runs in XR off the session's own rAF (`xrThresholds(hz)`). The entry floor is level 1, which is shadows off. A framebuffer scale change applies at the next entry.
- Modules read `api.quality {level, max, labels, vr, onChange}`.

## Performance table, budget gate and headset eye shots
Files: `scripts/perf-games.cjs:315` (`--check`), `perf/budgets.json:1`, `scripts/scene-lint.cjs:1`, `tests/e2e/vrEyes.cjs:82` (`samples: 0`), `scripts/eye-shots.cjs:1`
- `scripts/perf-games.cjs` produces the Performance-protocol table for the seven games. Options: `--vr`, `--only`, PERF_SCENES_DIR/REF, PERF_MODULES_DIR. Run it under `e2e-slot --exclusive`.
- `perf-games.cjs --check` is the budget gate (perf/README.md). `perf/budgets.json` holds the Quest budgets plus a dated, owned allow-list.
- The gate judges counts only. Frame ms is never gated.
- CI runs it in perf-budget.yml, and release.yml has `needs: budget`.
- `scripts/scene-lint.cjs` is run by author-templates (`--no-lint` skips it) and by the CI scene-lint job.
- `tests/e2e/vrEyes.cjs` plus `scripts/eye-shots.cjs` render both headset eyes off-screen. The eye target must not be multisampled. Why: MSAA reads back as zeros.

## The perf recorder and profiler
Files: `src/lib/perf/perfMarks.js:24` (`perfMark`), `src/lib/perf/tpprof.js:80` (`validateTpprof`), `src/lib/perf/beacon.js:51` (`VITE_PERF_REPORTS_URL`), `src/lib/wireValidate.js:641` (`perflive`), `scripts/module-versions.cjs:1`
- `src/lib/perf/` holds recorder, perfTrack, perfMarks, detailed, tpprof, beacon, moment, liveWire/liveSource/liveSink and profilerModel/profilerView.
- The hot path writes typed arrays only.
- Markers and context providers go through the import-free `perfMarks.js` leaf (`perfMark(kind, detail)`).
- Detailed captures hook onBeforeRender/onAfterRender/onBeforeShadow and must restore them exactly.
- The profile format is `perf/tpprof.schema.json` plus `validateTpprof`.
- The beacon exists only with `VITE_PERF_REPORTS_URL` (preview and production env).
- `perflive` is presence-like local data: direct sends to watchers, never re-broadcast, saved or undone. It has a wireValidate row.
- `moduleVersions.json` is the stale-module table. Regenerate it with `node scripts/module-versions.cjs` at every release.

## Export, touch actions, loading states and theme tokens
Files: `src/lib/export/exportBuilder.js:246` (`buildExport`), `scripts/export-manifest.cjs:1`, `src/lib/play/hudAvoid.js:11` (`HUD_AVOID_SELECTOR`), `src/lib/touchActions.js:47` (`BUILTIN_ACTIONS`), `src/lib/settingsSearch.js:89` (`registerSettingsKeywords`)
- `src/lib/export/` is one builder for the itch.io, static host and embed presets. It emits `{index.html, assets/..., scene.tpscene, play.js}` with relative paths only.
- The builder reads `build/export-manifest.json`, written postbuild by `scripts/export-manifest.cjs`. So a dev server cannot export.
- `scripts/check-export.cjs` is the itch-shape validator.
- The "Made with ThePrototype" badge is drawn by the runtime (`MadeWithBadge.svelte`), never by page HTML. It lifts above any `[data-hud-avoid]` rect (`src/lib/play/hudAvoid.js`).
- `touchActions.js` is a leaf: catalog, presets, layouts and textures via safeStorage, press edges. `api.input.actions(list, opts) -> off` is lifecycle-tracked. Touch buttons come from the game's input actions.
- `loadStates.js` holds the per-URL load phase, bytes and error plus the Loading settings. `placeholders.js` draws with two instanced calls and is allocation-free.
- `replaceModel.js` swaps a pack item in place: delete plus object in one batch, same uuid.
- Settings search (`$lib/settingsSearch`) reads row text, group, section and the `data-keywords` of any ancestor. A section in its own file puts its `keywords` on its root element.
- New UI colours are theme tokens (`--ink-bad/--ink-warn/--ink-good`, `--accent-fill/--on-accent`), checked by the e2e contrast suites `profiler-themes` and `theme-text-sweep`.
- The phone quality governor judges against the measured refresh rate and holds while the scene is trivially light (`qualityGovernorPhone` unit test).

## Stars Room nodes: clap, point grab, game setting
Files: `src/lib/clapGesture.js:21` (`CLAP_DEFAULTS`), `src/lib/clap.js:62` (`tickClap`), `src/lib/transientObjects.js:62` (`spawnedFromOf`), `src/lib/pointGrab.js:21` (`pointGrabAllowed`), `src/lib/nodes/families/game.js:560` (`gamesetting`)
- `clapGesture.js` is pure. `clap.js` drives the On Clap node. A spawned copy answers to its template through `transientObjects.spawnedFromOf`.
- `pointGrab.js`: the Point Grab node gates the VR grip ray and the desktop carry. Touch still holds.
- The Game Setting flow node belongs to this group.

## The problem report judges the device like the Statistics window
Files: `src/lib/sceneBudget.js:1053` (`budgetSummary`), `src/lib/sceneBudget.js:975` (`agentBudgetReport`), `tests/unit/sceneBudgetPhone.test.js`, `tests/e2e/quality-phone.test.cjs`
- `sceneBudget.budgetSummary()` feeds the report's `scene-budget` section and the diagnostics bundle. The profile is `phone` on a phone, not `vr` for any coarse pointer.
- A frame time that is the display's refresh is unjudged: the row keeps its value and a `display` line says why (`agentBudgetReport`'s rule). Unit sceneBudgetPhone, e2e quality-phone.

## A headset's eye buffer is never lowered
Files: `src/lib/qualityGovernorCore.js:217` (`XR_FRAMEBUFFER_SCALE`), `tests/e2e/vr-panel-sharpness.test.cjs`
- `XR_FRAMEBUFFER_SCALE = 1`. Why: a 0.85 to 0.5 framebuffer scale handed to three for the next session made every panel's text soft while the panel textures were unchanged.
- Suite vr-panel-sharpness measures the board's text edge energy at the scale the next entry gets.

## HELPER_LAYER must never be 1 or 2
Files: `src/lib/helperLayer.js:43` (`HELPER_LAYER`)
- HELPER_LAYER is 30. Why: three's WebXRManager gives the left eye layer 1 and the right eye layer 2, so helpers on layer 1 drew into one eye in a headset.

## An additive burst vanishes against a bright sky; no banner at a round's end
Files: none (general rule)
- Pair an additive burst with a normal-blended one. Why: additive alone vanishes against a bright sky.
- Do not show a banner at a round's end. Why: it doubles the results panel, which carries the words.

## A module on a Quest cannot rely on the DOM HUD
Files: `src/lib/vr/vrGamePanel.js`
- Core draws no DOM HUD in a headset, so a Start button that only exists there leaves the round unstarted. vrGamePanel is core's answer; a module may still add its own board.
