# scene-load: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## A scene load may take time, it may not take the window
Files: `src/lib/sceneLoader.js:83` (`slice`), `src/lib/sceneLoader.js:131` (`schedule`), `src/lib/sceneLoader.js:26` (`SLICE_MS`), `scripts/scene-load-trace.cjs`, `tests/e2e/scene-load.test.cjs`
- `src/lib/sceneLoader.js` is a leaf: it imports svelte/store only.
- Every task of a Restore, a session load or a template open stays under 200 ms. Suite `scene-load` asserts it.
- The trap this replaced, measured on a CPU x6 phone with scripts/scene-load-trace.cjs: Restore of Castle Courtyard was one 89 s task, because `applyRestore` re-serialized every child with `toJSON()` for the wire (textures as PNG data URLs), solo or not, on a 51 MB full-geometry snapshot. Forest's snapshot was over the 50 MB cap, so it had no crash recovery at all. A template open froze 2 s (525 ms tasks). Do not serialize for the wire when nobody receives it.
- `slice(job)` is a cooperative yield for a loop: a 10 ms budget, and it throws `LoadCancelled` between two objects.
- `schedule(fn)` gives the same budget to queued sync work.
- Both run on one shared clock. Why: a loop that awaits one scheduled item at a time starts a fresh pump per item through microtasks, and with a per-run budget the whole loop was one task (an 881 ms warm-up).

## The one load job, its bar, supersede and cancel
Files: `src/lib/sceneLoader.js:38` (`sceneLoad`), `src/lib/sceneLoader.js:405` (`isLive`), `src/lib/sceneLoader.js:419` (`onCancel`), `src/components/menu/SceneLoadBar.svelte:70` (`#scene-load-bar`), `src/lib/sessions.js:1574` (`applySession`)
- `sceneLoad` is the one job: `{name, verb, total, done, phase: preparing|reading|objects|models, cancellable, interrupted}`.
- `menu/SceneLoadBar.svelte` draws it in the toast stack's first slot, after 250 ms, with a CSS entrance. Why: a svelte `fly` reads getComputedStyle, which is a whole-document layout mid-load.
- The bar exposes `#scene-load-bar` with data-done / total / phase, and `#scene-load-cancel`.
- A new load supersedes the running one. There are no hooks for this: every await in `applySession` and `applyRestore` re-checks `isLive(job)`, and any new await there must do the same.
- Cancel (also during `models`) runs the load's `onCancel`. For sessions: a replicated clear plus a toast naming the Backup. For restore: a clear plus a re-offer.
- A load that interrupts another one mid-build writes no "Backup before".

## The order of a load (sessions and autosave)
Files: `src/lib/sceneLoader.js:176` (`holdFrames`), `src/lib/sceneLoader.js:235` (`warmComposer`), `src/lib/sceneLoader.js:197` (`nextFrames`), `src/lib/sceneLoader.js:210` (`WARM_WAIT_MS`), `src/lib/packRefs.js:533` (`warmPrograms`)
- The order is: clear, environment, `holdFrames()` + `warmPrograms(scene)`, post stack + `warmComposer()`, release + `nextFrames(2)`, hold, the sliced build, `warmPrograms(objectsGroup)`, release.
- `holdFrames()` makes Outline skip its render and is bounded to 2 s.
- `warmPrograms(scene)` comes right after the environment. Why: the fog / light change re-keys every existing program.
- `warmComposer()` is registered by Outline: it compiles every pass's fullscreen scene against the target it draws into.
- Warm-ups are awaited at most `WARM_WAIT_MS` (through `within`). Why: software GL links in hundreds of ms, and a load must never wait on the driver.
- "Session loaded" waits for the kit models.

## Program warm-up, refills and placeholders
Files: `src/lib/packRefs.js:533` (`warmPrograms`), `src/lib/packRefs.js:588` (`getUniforms` per slice), `src/lib/packRefs.js:500` (`warmTemplate`), `src/lib/packRefs.js:764` (`packRef.box`), `src/lib/placeholders.js:39` (`kit-placeholders`)
- `packRefs.warmPrograms` compiles in batches of throwaway twins that share each mesh's geometry and material. Why: `compile` walks the whole scene for lights per call, so compiling per mesh was quadratic.
- It compiles canvas and render-target variants. Why: three keys a program by tone mapping + output colour space.
- It then triggers each program's first use (`getUniforms`), one per slice. Why: without KHR_parallel_shader_compile that read waits for the link, and it was the cost left in the first frames.
- `warmTemplate` is initTexture per slice plus warmPrograms.
- Refills attach through `schedule`, and refills poke at most every 200 ms.
- `packRef.box` (root-frame bounds, an additive field) is drawn as one scene-root InstancedMesh of grey `kit-placeholders` while a piece is on its way.

## The autosave writes pristine kit pieces as stubs
Files: `src/lib/packRefs.js:855` (`packStubPatches`), `src/lib/exportView.js:25` (`exportView`), `src/lib/autosave.js:231` (`exportView` with `packStubPatches`), `src/lib/autosave.js:691` (`applyRestore`)
- The autosave writes pristine kit pieces as stubs, through `packRefs.packStubPatches` on a read-only `exportView`. Nothing is parked in the live tree.
- The earlier mechanism is removed and must not come back: `parkPackPieces` hollowed the live pieces for the GLTF export and put them back on the exporter's `afterParse` hook (once the tree was read, before the async encode let a frame draw a hollow castle), with `parkedRoots` keeping a scan from refilling one mid-export.
- The pristine fingerprint is not cached. Why: a version-keyed cache read an in-place vertex move as pristine, and suite pack-refs caught an edit lost on reload.
- The restore sends a wire copy only when a peer is open, and sends stubs for pristine pieces.

## Other things that yield to a load
Files: `src/components/menu/Controls.svelte:531` (`ROWS_FIRST`), `src/lib/qualityGovernor.js:195` (`sceneLoading()`), `src/lib/autosave.js:905` (`saveNow`)
- The object list's plain tree mounts in chunks (Controls.svelte: 40 rows first, then 16 per frame).
- `qualityGovernor` ignores frames while a load runs. Why: its setPixelRatio then setSize was a 432 ms task.
- The debounced autosave waits out a load. `saveNow` does not.

## Module scope across a scene switch
Files: `src/lib/sceneScope.js:68` (`noteSceneLeaving`), `src/lib/sceneScope.js:94` (`settleScope`), `src/lib/sceneSwitch.js:256` (`sceneArrived`), `src/lib/commandsHandler.svelte.js:315` (`clearSceneLocal`), `src/lib/moduleRequirements.js:78` (`moduleRequirements`)
- A module is a scene script more than an editor plugin, so a scene switch is about the modules the scene came with.
- `sceneScope.js` is a leaf. Keep it one.
- `noteSceneLeaving` is the first line of `clearSceneLocal`: it records the modules the scene used when it was cleared. Modules the leaving scene used and the next scene does not use are left behind (`leftBehindModules`, `ownerInScope(owner)`).
- Scope is judged at the end of applySession (`sceneArrived` then `settleScope(declared)`). For a peer's replacement (clear + objects + nodes, no applySession on this peer) it is judged by a debounced recompute on flowGraphs / objectsGroup / moduleNodeGroups while anything is pending.
- "Used" means the payload's declared `modules` united with moduleRequirements(), which sceneSwitch registers through `registerSceneUsage`.
- A fresh install in a blank scene is in scope (nothing left it behind). Why: this keeps every existing suite and flow byte-unchanged.
- Vitest `sceneScope` covers the leaf.

## What a left-behind module owner loses
Files: `src/lib/gameShell.js:254` (`ownerInScope` on level registrations), `src/lib/gameSettings.js:273` (`gameSettingRows`), `src/lib/gameMusic.js:157` (`playGameMusic`), `src/lib/playSettings.js:61` (`playPublishers`), `src/lib/sdk/scene.js:156` (`inScene`)
- What a left-behind owner registered stops counting and comes back with its scene, with no re-registration.
- gameShell levels and help are kept per owner; the newest in-scope registration shows. Restart hooks carry an owner.
- gameSettings rows: `allRows` holds every row, `gameSettingRows` holds the in-scope ones.
- `gameMusic` tracks are owned: `playGameMusic(preset, opts, owner)`. A left-behind owner's track stops and it cannot start one. `stopGameMusic(owner)` stops only that owner's track. The core owner is '' (flow nodes and the shell).
- The runtime spawn and `playPublishers` are scoped too: a kept module's group `userData.play` (Untangle's free cursor and world grab) does not override the next game.
- `api.inScene()` lets a module stand down its own drawing (Waves' gun). Why: that is the one thing core cannot scope.
- Teardown journal covers `api.music` (a module's track must not outlive its unload) and `api.followCam`.
- Core Towers' onSceneClear unregisters its levels and help. Resetting `wasActive` only is the trap: its twelve levels stayed in the next game's menu.

## The keep-or-unload ask when opening a scene
Files: `src/lib/sceneSwitch.js:142` (`prepareSceneSwitch`), `src/lib/sceneSwitch.js:51` (`modulesOnOpen`), `src/lib/sceneSwitch.js:272` (`startSceneSwitch`), `src/lib/sessions.js:1983` (`requestLoadPayload`), `src/lib/levels.js:1227` (`travelToLevel`)
- `sceneSwitch.js` is not a leaf; boot starts it with `startSceneSwitch`.
- The setting `modulesOnOpen` (key `scenes:modulesOnOpen`) is ask (default) / keep / unload, shown in Settings > Scene as `#modules-on-open`.
- `prepareSceneSwitch(payload)` shows the ask `#confirm-keep-modules`. It lists loaded user modules that the scene being left uses and the incoming one does not need. A tool no scene uses, and every core module, is never asked about.
- The ask has Unload (primary), Keep and "Remember my choice". Cancel aborts the open.
- `prepareSceneSwitch` returns a `run()` that the caller fires when the load really applies: `requestLoadPayload` when solo, or the proposal's `beforeApply`.
- Unload means `deactivateModule` + `disabledModules` (persisted) + a toast with a [Modules] button.
- The "This scene uses modules" prompt's Enable is live: `enableRequired` re-activates the user record or the core module.
- The Explorer's Open calls `travelToLevel(hash, '', {askModules: true, freshGame: true})`: it shows the ask and uses the file's own game state instead of the carried game state. The carry stays for the travel node and Go-to.

## Clear scene and Blank template
Files: `src/lib/sceneTemplates.js:498` (`confirmClearScene`), `src/lib/sceneSwitch.js:246` (`clearSceneEverything`), `src/lib/confirmDialog.js:88` (`showChoiceEx`), `src/components/menu/Sidebar.svelte:451` (`#clear-scene`), `src/lib/sessions.js:491` (`emptySessionPayload`)
- Clear scene (`sceneTemplates.confirmClearScene`, Sidebar `#clear-scene`) is one modal, `#confirm-clear-scene`: "Clear objects" is primary, with one box "Also reset the game setup and unload its modules". The box is off by default and on when there are no objects.
- Ticking the box relabels the primary to "Clear everything", which runs `sceneSwitch.clearSceneEverything`: unload the scene's modules, then `applySession(emptySessionPayload, {backup:false, workspace:false, quiet:true})`. That is replicated: flow, HUD, game state, play block, music and sky/look reset for everyone.
- An objects-only clear toasts "Still here: ..." with a [Clear those too] button.
- The Templates Blank card is `confirmClearScene({blank: true})` (`#confirm-blank-scene`) and is always the full reset.
- `confirmDialog.showChoiceEx` takes choices + `items` + one `checkbox` + a per-choice `checkedLabel`, and resolves `{value, checked}`.

## Scene-switch suites and their timing
Files: `tests/e2e/sceneSwitchShared.cjs`, `tests/e2e/scene-switch.test.cjs`, `tests/unit/sceneScope.test.js`
- Suites `scene-switch`, `scene-switch-keep` (`-keep`), `scene-switch-clear` (`-clear`) and `scene-switch-games` (`-games`) share `sceneSwitchShared.cjs` and use real .tpscene files and zips.
- An open into a non-empty world takes 35-50 s on the shared box (the backup stash + the load; the same on a pristine tree). Keep a suite to at most 5 opens.

## A sliced load changes what "right after" means
Files: `src/lib/sessions.js:1574` (`applySession`)
- `applySession` empties the objects before it replaces the HUD and the play block, so a check that reads `isGame` the instant the objects are gone reads the old scene. Wait for the state, never for the first observable side effect.

## `saveSnapshot` refuses to write an empty snapshot
Files: `src/lib/autosave.js:276` (`saveSnapshot`), `src/lib/autosave.js:922` (`isDirty`)
- A scene with no objects and no nodes never produces a snapshot, so `isDirty()` never settles. An autosave test needs at least one real object as its premise.

## Any GLTF round trip must stamp and restore uuids
Files: `src/lib/autosave.js:234`, `src/lib/autosave.js:879` (`restoreSnapshot`)
- GLTFLoader mints new uuids on parse, orphaning uuid-keyed data (object flows, annotations). autosave stamps `userData.__uuid` at export and restoreSnapshot re-assigns before adding or re-broadcasting. Any new GLTF round trip needs the same. sessions.js does not (toJSON/ObjectLoader keeps uuids).
