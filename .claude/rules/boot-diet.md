---
paths:
  - "src/lib/*Lazy.js"
  - "src/lib/gizmo/orientationLazy.js"
  - "src/lib/gizmo/gizmoComponent.js"
  - "src/components/**/*Lazy*.svelte"
  - "src/lib/lazyPanels.js"
  - "src/lib/panelPrefetch.js"
  - "src/lib/chunkReload.js"
  - "src/lib/faceEditState.js"
  - "src/lib/editorTools*.js"
  - "src/lib/meshGeoApply.js"
  - "src/lib/meshSoup.js"
  - "src/lib/objectMenu.js"
  - "src/lib/vector/vectorBoot.js"
  - "src/lib/vector/vectorKeys.js"
  - "src/lib/vector/vectorGate.js"
  - "src/lib/debugHookRegistry.js"
  - "src/lib/playGuestGate.js"
  - "scripts/boot-size.cjs"
  - "scripts/boot-chunk-groups.cjs"
  - "scripts/check-lazy-groups.cjs"
  - "scripts/export-manifest.cjs"
  - "perf/boot-budget.json"
  - "vite.config.ts"
---
# Boot diet: rules

What must stay a lazy chunk, what the boot may not import, and how first-use UI behaves while its chunk loads.

## Budgets and guards
- **Run `node scripts/boot-size.cjs --check` after a build.** It holds `maxJsGzBytes` per page (play, editor) from `perf/boot-budget.json`. Read the numbers there; a raise goes in the same change with a reason in `history`.
- **`boot-size.cjs` misses what the boot loads with `import()`.** `node scripts/boot-frame.cjs --check` counts it (`maxStartLazyGzBytes`). Never group what the start fetches (`waterActions`).
- **The build has a file ceiling.** `scripts/export-manifest.cjs` (postbuild) fails above `MAX_BUILD_FILES`, because exported games copy the build and stores cap a zip's file count. A new chunk file is a cost: check the count before adding an `import()` or a second importer of a lazy module.
- **A lazy group holds only modules nothing imports statically.** In `vite.config.ts` a `codeSplitting` group with `priority: 50` is lazy; one static import of any member loads the whole group early. `node scripts/check-lazy-groups.cjs` fails a group in a boot set, or a static importer that is not in its `ALLOWED` doors, and names the file.
- **An `import()` of a boot module from a lazy module that /play can also reach gives the boot module a chunk of its own.** So does a static back-edge from a lazy module to its boot loader. Publish through `registerDebugHook` in the leaf `debugHookRegistry.js`, not through `debugHooks.js`.
- **`useKtx2`'s phantom edge is cut in two places.** Keep vite `treeshake.moduleSideEffects` and `PHANTOM_EDGES` in `scripts/boot-chunk-groups.cjs` in step.

## Never import these statically from boot code
- **`faceEdit.js`.** Reach it through `faceEditLazy.js`: `withFaceEdit(fn)` (synchronous once loaded) for entries and commits, `faceEditNow()?.` for code that only matters inside a session. (suite `face-edit-on-demand`, unit `faceEditLazy`)
- **`AnimationWindow`, `UvEditor`, `ShaderEditor`, `HudEditor`, `TimelineEditor`, `MeshEditPopup`.** They load through the `lazyPanels.js` registry and mount through `LazyDockWindow.svelte`. (suite `dock-on-demand`)
- **`objectMenu.js` and `vector/vectorBoot.js`.** `objectMenu.js` is the only importer of `vectorBoot.js`: a second importer makes it a chunk of its own. Boot uses `objectMenuLazy.js` and `vector/vectorKeys.js`. (suite `menu-on-demand`)
- **n8ao, the FBX parser, `FilePreviewWindow`, `flattenActions`, `playGuestGate.js`.** n8ao goes through `postEffects.loadN8ao` (suite `ao-on-demand`); the others are `import()` at the point of use.
- **`snapEngine`, `terrainSculpt`, `scatterEdit` and `vr/vrGameInput` stay off the play boot.** Boot code reads the tools through `editorToolsHold.js` (each adopts itself; `editorTools.js` boots them in the editor); Scene starts VR game input when the VR controls load. (suite `play-entry`)
- **Not lazy on purpose:** `exportView` (no await may sit before the view), `playHere.js` (`registerEditorStart`), `GizmoControls` (static through `gizmo/gizmoComponent.js` so the first gizmo press never waits) and the drag-time frame maths.

## faceEdit split
- **`applyMeshGeo` stays in boot.** A peer's or an undo's `meshgeo` applies synchronously and in order, so `meshGeoApply.js`, `meshSoup.js` and `faceEditState.js` (stores, prefs, the `editHooks` registries) are the boot half; `faceEdit.js` re-exports them as the same instances. The open-session step is `editHooks.faceSessionSwap`.
- **An open edit session implies faceEdit is loaded.** Entry points (`enterEditMode`, `enterColliderEdit`, `carveTerrainAlong`) load, then re-call themselves; faceEdit adopts itself into the loader at its own eval, so a session opened by a debug hook or an agent tool is seen too.
- **Keep the subscriber order in `faceEditState.js`.** One subscriber per pref store: persist, then faceEdit's `prefHooks` reaction, then meshEdit's listeners.
- **New tools that live in the faceEdit chunk keep their stores in `faceEditState.js`.** Boot code calls them as `faceEditNow()?.fn`, as the knife and bisect do.

## Dock editors
- **Never unmount a loaded dock body on close.** The bodies run close-time effects (UV checker off, Timeline preview stop, auto-key disarm) and hold view state. Closed and never opened renders nothing; loading renders a placeholder.
- **The placeholder keeps the dock's shape and never the body's DOM id.** Docked it claims the dock height and tabs so nothing jumps; floating it uses the stored rect and `data-lazy-panel`.
- **A duty that must run while the window was never opened belongs in a lib starter.** Close-time duties may stay in the body. (`sequences.js`: `keepActiveSequence`, called from App)
- **A load failure never latches.** `loadPanel` can be retried; the same holds for `loadObjectMenu`.
- **A background prefetch fails silently through `chunkReload.quietly`.** It must never raise the "new version is ready" card. `panelPrefetch.js` runs in the editor only, after load and idle, one module at a time, and not on Save-Data or 2g.

## First-use UI while its chunk is held or fails
- **A request made before the chunk lands waits and is never dropped.** Controls keeps the object-menu request and renders when ready; a failed load drops the request.
- **A failed confirm chunk answers the pending question false.** `resolveConfirm(false)` after `chunkReload.retryImport`, and clear the load. (`confirmDialog.js`)
- **While the command palette is open and not mounted, a window capture keydown takes every key.** Escape closes, the rest is dropped; otherwise Delete removes the selection. A failed load sets `commandPaletteOpen` false (the Modules manager does the same).
- **A failed touch layout editor chunk calls `closeTouchLayoutEditor()`.** (`touchActions.js`)
- **`playGuestGate.js` not loaded means dropped.** It loads when this peer enters Play with a policy installed, never on a message: no queue, no default allow; a failed load stays closed until the next Play.
- **`vectorGate.js` stays in both boots.** It holds vector records with an empty stand-in until the lazy check lands and heals them; a failed load keeps refusing.
- **A stale deploy reloads once, only when nothing is unsaved (1.99.1, T99-5).** `chunkReload.noteStaleCode` reloads the tab ONCE per session (sessionStorage `tp-stale-auto-reload`) only when autosave `isDirty()` is false (App.svelte `setReloadGuard`; no guard wired = never reloads); with unsaved changes it shows one sticky card per page. Debug: `chunkReloadDebug.autoReloads` / `autoSkip`. A suite that expects "the page never reloads by itself" sets sessionStorage `tp-stale-auto-reload=1` first. `diagnostics.toastsUncaught` gives a chunk-load failure (`CHUNK_LOAD_RE`) no error card.
- **Prime a dynamic import before the first click.** A cold fetch looks like a dead button and lets a short test wait pass with nothing run (the Inspector primes `flattenActions` while a road is selected).

## Testing
- **Test pages preload lazy code; opt out to test the real path.** `localStorage.debugLazyPanels = 'cold'`, `debugFirstUse = 'cold'`, `debugPanelPrefetch = 'off'`.
- **Hold or fail a chunk with CDP `Fetch`, not `page.route`.** (suites `lazy-ui-held`, `gizmo-orientations`; unit `playGuestLoad`)
