---
paths:
  - "src/lib/sceneLoader.js"
  - "src/lib/gltfLoader.js"
  - "src/lib/sceneScope.js"
  - "src/lib/sceneSwitch.js"
  - "src/lib/exportView.js"
  - "src/lib/placeholders.js"
  - "src/components/menu/SceneLoadBar.svelte"
  - "tests/e2e/scene-load.test.cjs"
  - "tests/e2e/scene-switch*.test.cjs"
  - "tests/e2e/sceneSwitchShared.cjs"
---
# Scene load: rules
Loads that take time (session load, Restore, template open) and which modules count across a scene switch.

## A load may take time, not the window
- **Keep every task of a load under 200 ms.** Loops yield through `slice(job)` and queued sync work through `schedule(fn)`. Suite `scene-load` asserts it. (`sceneLoader.js`)
- **Keep `slice` and `schedule` on one shared clock.** A loop that awaits one scheduled item at a time starts a fresh pump per item through microtasks, so with a per-run budget the whole loop is one task.
- **Keep `sceneLoader.js` a leaf (svelte/store only).** Sessions, autosave, packs, the governor and the bar all import it.
- **Do not serialize for the wire when nobody receives it.** `toJSON()` per child (textures as PNG data URLs) made one Restore a single task of over a minute. The restore sends a wire copy only when a peer is open, and stubs for pristine kit pieces. (`autosave.js`: `applyRestore`)
- **Re-check `isLive(job)` after every await in `applySession` and `applyRestore`.** A new load supersedes the running one and there are no hooks for it; `slice` throws `LoadCancelled` between two objects.
- **Animate the load bar with CSS, never a svelte `fly`.** A JS transition reads getComputedStyle on mount, a whole-document layout mid-load. (`SceneLoadBar.svelte`)
- **New background work stands down while a load runs.** `qualityGovernor` ignores frames (its resize was a long task) and the debounced autosave waits; `saveNow` does not. (`sceneLoading`)

## Order and warm-up
- **Keep the order: clear, environment, `holdFrames()` + `warmPrograms(scene)`, post stack + `warmComposer()`, release + `nextFrames(2)`, hold, the sliced build, `warmPrograms(objectsGroup)`, release.** The fog and light change after the environment re-keys every existing program, so the first warm-up comes right after it.
- **Await a warm-up at most `WARM_WAIT_MS` (through `within`), and keep `holdFrames` bounded.** Software GL links in hundreds of ms; a load must never wait on the driver.
- **Keep `warmPrograms` batched, both-variant and first-use.** It compiles throwaway twins in batches (`compile` walks the scene for lights per call, so per mesh is quadratic), compiles canvas and render-target variants (three keys a program by tone mapping and output colour space), then triggers `getUniforms` one program per slice (without parallel shader compile that read waits for the link). (`packRefs.js`)
- **Attach kit refills through `schedule`.** A refill is sync work inside a load and needs the shared budget.

## Autosave and snapshots
- **Write pristine kit pieces as stubs through `packStubPatches` on a read-only `exportView`.** Never hollow or park pieces in the live tree for an export: a frame can draw the hollow scene during the async encode. (`autosave.js`)
- **Do not cache the pristine fingerprint.** A version-keyed cache read an in-place vertex move as pristine and the edit was lost on reload. Suite `pack-refs`.
- **Stamp and restore uuids on any GLTF round trip.** GLTFLoader mints new uuids and orphans uuid-keyed data (object flows, annotations); autosave stamps `userData.__uuid` at export and `restoreSnapshot` re-assigns before adding or broadcasting. `sessions.js` needs none (toJSON / ObjectLoader keep uuids).
- **Give an autosave test at least one real object.** `saveSnapshot` refuses an empty snapshot, so `isDirty()` never settles on an empty scene.
- **Wait for the state, never for the first side effect of a load.** `applySession` empties the objects before it replaces the HUD and the play block, so a check the instant the objects are gone reads the old scene (`isGame`).

## Module scope across a scene switch
- **Keep `sceneScope.js` a leaf.** Game shell, settings, music and the SDK all ask it. `sceneSwitch.js` is not a leaf; boot starts it with `startSceneSwitch`. Vitest `sceneScope`.
- **Keep `noteSceneLeaving` the first line of `clearSceneLocal`.** It records the modules the scene used before the clear removes the evidence. (`commandsHandler.svelte.js`)
- **Judge scope in both arrival paths.** A local load judges at the end of `applySession` (`sceneArrived`, then `settleScope(declared)`); a peer's replacement (clear + objects + nodes, no `applySession` here) is judged by the debounced recompute while anything is pending.
- **"Used" is the payload's declared `modules` united with `moduleRequirements()`.** A fresh install in a blank scene stays in scope, because nothing left it behind.
- **Scope anything a module registers by owner, through `ownerInScope(owner)`.** A left-behind owner's levels, help, setting rows, music, runtime spawn and `playPublishers` stop counting and come back with its scene, with no re-registration. The core owner is `''`. (`gameShell.js`, `gameSettings.js`: `gameSettingRows`, `gameMusic.js`: `playGameMusic`, `playSettings.js`)
- **A core module's `onSceneClear` unregisters what it registered.** Resetting only its own active flag leaves its levels in the next game's menu.
- **A module stands its own drawing down with `api.inScene()`.** That is the one thing core cannot scope. (`sdk/scene.js`)
- **Add a module-held resource to the teardown journal.** A module's track (`api.music`) or follow camera must not outlive its unload.

## Opening a scene
- **Fire the `run()` that `prepareSceneSwitch(payload)` returns only when the load really applies.** That is `requestLoadPayload` when solo, or the proposal's `beforeApply`; firing earlier unloads modules for a load that peers may refuse. Cancel aborts the open.
- **Ask only about loaded user modules the leaving scene uses and the incoming one does not need.** A tool no scene uses, and every core module, is never asked about.
- **Explorer Open passes `{askModules: true, freshGame: true}` to `travelToLevel`.** It uses the file's own game state; the carried game state stays for the travel node and Go-to. (`levels.js`)
- **Keep a scene-switch suite to at most 5 opens.** An open into a non-empty world takes tens of seconds (backup stash plus load). The suites share `sceneSwitchShared.cjs` and use real scene files.
- **Parse a model through `gltfLoader.js` (`parseGltf`), not a bare `new GLTFLoader`.** It is the one place that wires Draco, Meshopt and the lazy KTX2 transcoder. The bare `embeddedOnlyManager` loaders (autosave, explorer, hand models, peer objects) parse trusted embedded buffers only; a new loader that may meet compressed files goes through `parseGltf`.
