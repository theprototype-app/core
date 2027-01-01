---
paths:
  - "src/lib/vr/vrGrip.js"
  - "src/lib/vr/vrGameInput.js"
  - "src/lib/vr/vrGamePanel.js"
  - "src/lib/vr/vrPanelOverlay.js"
  - "src/lib/vr/modes.js"
  - "src/lib/locomotionPolicy.js"
  - "src/lib/teleportRules.js"
  - "src/lib/playSpawn.js"
  - "src/lib/moduleWorld.js"
  - "src/lib/helperLayer.js"
  - "src/lib/gameFeel*.js"
  - "src/lib/gameSfx.js"
  - "src/lib/gameMusic*.js"
  - "src/lib/gameAnnounce.js"
  - "src/lib/hapticPatterns.js"
  - "src/lib/effectsBurst.js"
  - "src/lib/qualityGovernor*.js"
  - "src/lib/sceneBudget.js"
  - "src/lib/lod.js"
  - "src/lib/perf/*.js"
  - "scripts/perf-games.cjs"
  - "tests/e2e/vrEyes.cjs"
---
# Games in VR: rules

How a game behaves in a headset (modes, grips, teleport, panels, game feel) and the quality and performance rules that came with it.

## Modes, grips and locomotion
- **A headset session in a game starts in Interact.** A game here is a scene with a `showWhile` screen, a spawn, or a `userData.play` publisher. (`vr/modes.js`: `onVRSessionStart`)
- **In Edit, anything at least `SCENERY_EXTENT` on an axis, or containing the viewer's head, is scenery: the grip grabs the world.** That keeps the Edit world grab working in game scenes. In Interact a grip holds only dynamic bodies, rigidly, with no select and no undo, and never the world. Units `vrGrip`; suite `vr-grips-by-mode`. (`vr/vrGrip.js`)
- **`play.locomotion` absent means no teleport and no fly in Interact and Play.** Edit always has both; `worldGrab` opts Interact into the Edit world gestures when a grip starts on no grabbable. (`locomotionPolicy.js`)
- **`normalizeSpawn` must keep reading the older `{pos, yaw}` form.** Saved scenes carry it.
- **Desktop and VR share `charController.resolveWalk`.** Do not fork the walk per device; the dungeon raster also clamps the rapier tier.
- **A teleport in Interact goes through `teleportVerdict`.** It lands only on a walkable surface, inside `play.bounds` (a publisher's bounds are in its own frame: `boundsOwner`), on a floor cell on a dungeon raster, with nothing static in the line. A dynamic body or a transient copy never refuses (floating collectibles). Unit `teleportRules`. (`teleportRules.js`, `vr/locomotion.js`)
- **Keep a game's VR grabs per hand.** With one slot a second hand's grab overwrites the first and freezes its object. (`vr/grip.js`)
- **Right A jumps only when the Character Controller sets `jumpHeight`; otherwise A stays push-to-talk.** `pttByA` records which it was at press, so a switch mid-hold cannot strand the mic. (`vr/frame.js`, `vr/locomotion.js`: `vrJumpHeight`)
- **Out-of-reach grips are refused in `gripTargetOf` and buzz `fail`.** The reach rule is the same as desktop Play. Suite `play-reach-jump`.
- **Module groups live under `module-world-root` inside the world rig.** Module content then follows world grabs; scans for play publishers and module content must read that root, not the scene root. Suite `module-world-root`. (`moduleWorld.js`)

## Input and panels
- **Core draws no DOM HUD in a headset.** A Start button that exists only in the DOM leaves the round unstarted; menu-type screens are drawn by `vrGamePanel.js`, other screens ride the wrist card. A module may add its own board.
- **A game's title opens on the board in a headset.** Interact is Play there; the page is the lazy `vr/vrTitle.js`. When it cannot load, or nothing draws it (AR table, Film), the game starts without it: never leave a player behind a title nobody draws. Suites `vr-title-iwer`, `game-menus-92-vr`. (`gameMenusRuntime.js`: `openTitleInVR`)
- **`vrGameInput.js` is the one "clickable" resolver.** Hover, press and hold-and-sweep all use it; a handler registered with `{sweep: false}` opts out of sweeps. Suite `vr-sweep`. (`sdk/registries.js`: `runClickHandlers`)
- **The VR trigger fallthrough in Interact and Play is `interactClick`, never a select.** (`playInteract.js`)
- **Every VR panel registers with `vrPanelOverlay.js`.** Panels join the transparent list at `PANEL_ORDER` behind one depth-clearing sentinel, so they draw over the scene yet depth-test among themselves; the beam takes `BEAM_ORDER` while it ends on a panel. `userData.vrOverlay = false` opts out; modules use `api.vrPanel(group)`.
- **Keep board `SCALE` and `WRIST_RES` at 2.** Below that a canvas panel has under one texel per headset pixel and text goes soft. (`vr/vrGamePanel.js`)
- **`XR_FRAMEBUFFER_SCALE` stays 1: never lower a headset's eye buffer.** A lower scale softens every panel's text. Suite `vr-panel-sharpness`. (`qualityGovernorCore.js`)
- **`HELPER_LAYER` must never be 1 or 2.** three's WebXRManager gives the left eye layer 1 and the right eye layer 2, so helpers there draw into one eye. Suite `vr-helper-eyes`. (`helperLayer.js`)

## Game feel
- **Use `gameFeelActive()` as the one Interact-or-Play predicate.** (`gameFeel.js`)
- **Game feel nodes run locally on every peer from the replicated stamp, inside the `actionSeenAt` family.** Never replicate the sound, burst or buzz itself. Suite `game-feel-nodes`. (`gameFeelActions.js`)
- **Music is refused from Edit and stops on leaving Interact or Play; haptics are silent in Edit through one funnel.** The `force` argument of `hapticPulse` exists only for the mode tick. Suites `game-audio`, `game-haptics`. (`vr/haptics.js`)
- **Keep `effectsBurst.warmUp` at build.** Otherwise the first burst of a session is lost to a shader compile. Bursts are local to each peer. Suite `game-effects`.
- **Pair an additive burst with a normal-blended one.** Additive alone vanishes against a bright sky.
- **Do not show a banner at a round's end.** It doubles the results panel.
- **Particle emitters count per node-target pair.** One particle node wired to 24 selectors is 24 emitters against `MAX_EMITTERS`; pool one emitter on an anchor moved to the object just hit. (`particleRuntime.js`)

## Quality and performance
- **A game quality pin outranks the headset's entry floor.** No floor while pinned; going back to Auto re-takes it. (`qualityGovernor.js`: `applyGameQuality`)
- **Phones start at `PHONE_START_LEVEL`, judged heavy like headsets.** The report profile is `phone` on a phone, not `vr` for any coarse pointer, and a frame time equal to the display refresh is unjudged. Unit `sceneBudgetPhone`; suite `quality-phone`. (`sceneBudget.js`)
- **Auto LOD swaps geometry at render time only.** The tree and every serializer must only ever see the source geometry. (`lod.js`)
- **The perf budget gate judges counts only, never frame ms.** (`scripts/perf-games.cjs --check`, `perf/budgets.json`)
- **The off-screen eye target must not be multisampled.** MSAA reads back as zeros. (`tests/e2e/vrEyes.cjs`)
- **The perf hot path writes typed arrays only, and `perfMarks.js` stays import-free.** Detailed captures hook the render callbacks and must restore them exactly. (`src/lib/perf/`)
- **`perflive` is presence-like local data.** Direct sends to watchers only: never re-broadcast, saved or undone.

## Export and UI notes
- **Export needs the built app.** The builder reads `build/export-manifest.json`, written postbuild, so a dev server cannot export; output paths are relative only. (`export/exportBuilder.js`)
- **The "Made with" badge is drawn by the runtime, never by page HTML, and lifts above any `[data-hud-avoid]` rect.** (`play/hudAvoid.js`)
- **Regenerate `moduleVersions.json` with `node scripts/module-versions.cjs` at every release.** It is the stale-module table.
- **A Settings section in its own file puts its `data-keywords` on its root element.** Settings search reads the keywords of ancestors only. (`settingsSearch.js`)
- **New UI colours are theme tokens.** Suites `profiler-themes` and `theme-text-sweep` check contrast.
