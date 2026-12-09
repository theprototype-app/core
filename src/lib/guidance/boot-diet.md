# boot-diet: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## faceEdit is a lazy chunk
Files: `src/lib/faceEditLazy.js:57` (`withFaceEdit`), `src/lib/faceEditLazy.js:47` (`faceEditNow`), `src/lib/faceEditState.js:91` (`editHooks.faceSessionSwap`), `src/lib/meshGeoApply.js:430` (`applyMeshGeo`), `src/lib/meshSoup.js:48` (`readTriangles`)
- No boot module may import `faceEdit.js` statically. Why: it is about 30 KB gz and it left both boots.
- The boot half is three files. `faceEditState.js`: the stores and local prefs with one subscriber each (order: persist -> faceEdit's `prefHooks` reaction -> meshEdit's listeners), the meshEdit / terrainSculpt / colliderEdit registries in `editHooks`, and `lookupEditable` / `triangleCount` / `editCapToast`. `meshGeoApply.js`: `applyMeshGeo` + helpers. `meshSoup.js`: `readTriangles` / `trisTo*` / `shellsOfTris` / `stretchPositions`.
- A peer's or an undo's `meshgeo` applies synchronously and in order (that is why `applyMeshGeo` is in boot); the open-session step is `editHooks.faceSessionSwap`.
- faceEdit re-exports all of the boot half (same instances).
- Boot code reaches the rest through `faceEditLazy.js`: `withFaceEdit(fn)` (synchronous once loaded) for entries and commits, `faceEditNow()?.` for code that only matters inside a session.
- Invariant: an open edit session implies faceEdit is loaded. `enterEditMode` / `enterColliderEdit` / `carveTerrainAlong` load, then re-call themselves. faceEdit adopts itself into the loader at its own eval, so a session opened by the debug hook or an agent tool is seen by the viewport.
- Prefetch points: the editor at idle (App onMount), any page on entering VR, a sculpt or stretch tool on start.
- vrControls' evaluation-order list names faceEdit's dependencies instead of faceEdit.
- Bisect's first half rides the faceEdit chunk: stores in `faceEditState`, `faceEditNow()?.bisectClick` like the knife.
- Suite `face-edit-on-demand`, unit `faceEditLazy`.

## Other code that left the boot
Files: `src/lib/postEffects.js:47` (`loadN8ao`), `scripts/boot-chunk-groups.cjs` (`PHANTOM_EDGES`)
- n8ao loads through `postEffects.loadN8ao` / `n8aoReady`; Outline starts it during the post warm-up when the warmed stack holds AO. Suite `ao-on-demand`.
- FilePreviewWindow is an App `{#await import()}` per preview.
- The FBX parser is an `await import` at every parse.
- `useKtx2`'s phantom edge is cut by vite `treeshake.moduleSideEffects` + `PHANTOM_EDGES` in `boot-chunk-groups.cjs`.
- Settings > AI is a lazy page (loads when Settings opens).

## Dock editors load on first open, then stay
Files: `src/lib/lazyPanels.js:39` (`loadPanel`), `src/components/editors/LazyDockWindow.svelte`, `src/lib/sequences.js:52` (`keepActiveSequence`), `src/lib/panelPrefetch.js:28`, `src/lib/chunkReload.js:72` (`quietly`)
- No boot module may import AnimationWindow / UvEditor / ShaderEditor / HudEditor / TimelineEditor / MeshEditPopup statically. Why: about 120 KB gz left the editor boot.
- `lazyPanels.js` is the registry: key -> loader, the `lazyPanels` store of loaded components, `loadPanel`. A failure never latches.
- App mounts each dock window through `LazyDockWindow.svelte`. Closed and never opened: renders nothing. Opened and loading: a placeholder. Loaded: the body, mounted for good, closed or open.
- Placeholder shape. Docked: `setDockOccupant` at `$dockHeight` + DockTabs + title/icon, so the dock neither collapses nor jumps. Floating: the stored rect/size and `data-lazy-panel`, never the body's DOM id.
- Never unmount a loaded body on close. Why: the bodies run close-time effects (the UV checker off, the Timeline's preview stop + scrub release, auto-key disarm on a selection change) and hold view state.
- A new close-time duty in one of these bodies is fine. A duty that must run while the window was never opened belongs in a lib starter. Existing ones: the active-sequence fallback is `sequences.keepActiveSequence(gate)` (called from App, gated `!isLocked && !embedMode` as the Timeline was); the SlotList warm-up is Inspector's module script.
- Test pages: the debugStores hook loads every lazy panel before `__stores` publishes (suites open and act at once). `localStorage.debugLazyPanels = 'cold'` keeps the real path.
- Idle prefetch: `panelPrefetch.js` (lazy, from Menu's idle callback) imports the five bodies' modules after the page's load event + idle, one at a time, mounting nothing. Editor only (not embed or play), not on Save-Data / 2g / slow-2g.
- A prefetch failure is silent through `chunkReload.quietly`. Why: a background load must never raise "A new version is ready".
- `localStorage.debugPanelPrefetch = 'off'` is the cold-measurement seam.
- Suite `dock-on-demand` (built app: chunks, play never fetches, the prefetch, 3G first open; click / key / Ctrl+K / `show` cold).

## Object menu and vector rows load on first use
Files: `src/lib/objectMenuLazy.js:28` (`loadObjectMenu`), `src/lib/objectMenu.js`, `src/lib/vector/vectorBoot.js`, `src/lib/vector/vectorKeys.js`, `src/lib/vector/vectorGate.js:60` (`vectorCoreLoaded`), `src/lib/debugHookRegistry.js`
- No boot module may import `objectMenu.js` or `vector/vectorBoot.js` statically.
- They ride one lazy file: `objectMenu.js` imports `vectorBoot.js` and nothing else may. Why: a second importer makes it a chunk of its own, and the export sits at its 900-file ceiling.
- Do not try to fix chunking here with a codeSplitting group. Why: `includeDependenciesRecursively` dragged boot code onto both pages, and per-group `false` is refused under strict entry signatures.
- Boot half `objectMenuLazy.js`: `loadObjectMenu` / `objectMenuNow` / `objectMenuReady`. Controls keeps the request in `objectContextMenu` and renders when ready, so a first right-click or Shift+F10 waits and is never dropped. ViewportMenu's Selected row shows a disabled Loading row and fills in. A failed load drops the request.
- Boot half `vector/vectorKeys.js`: the rows that act (Alt+V and the four order keys, so Ctrl+K lists them on its first open), the extrude watch, and the load triggers: first vector shape in the scene (via vectorGate's `vectorCoreLoaded`), a shape or text selected, the tool or a point edit, VR, Settings or the ? sheet.
- Until the pen / point rows land, vectorTool / vectorEdit answer a press to each row's default key.
- The idle prefetch fetches the object menu first (`PREFETCH_FIRST`).
- Trap: an `import()` of a boot module from a lazy module that /play can also reach (`debugHooks.js`), or a static back-edge from the lazy module to its boot loader, gives the boot module a signature of its own, which is a new chunk file. Publish through `debugHookRegistry` instead.
- `vectorGate.js` stays in both boots. Why: the check (`cleanVector`) is already in the lazy vectorCore chunk and vectorGate is the hold: an empty stand-in, the record healed when the chunk lands; a failed load keeps refusing.
- Test pages preload the menu; `localStorage.debugFirstUse = 'cold'` keeps the real path.
- Suite `menu-on-demand` (built app; two peers with the check's chunk throttled, a built 1.84 peer via `OLD_APP_URL`).
- flattenActions is reached by a dynamic import from objectMenu (see src/lib/guidance/scene-objects.md, "Flatten: terrain carve and spline drape").

## UI that loads on first use must answer when its chunk is held or fails
Files: `src/lib/chunkReload.js:34` (`retryImport`), `src/lib/confirmDialog.js:37` (`resolveConfirm`), `src/lib/touchActions.js:663` (`closeTouchLayoutEditor`), `src/lib/playGuestGate.js`, `src/lib/diagnostics.js:363` (`toastsUncaught`), `scripts/check-lazy-groups.cjs:29` (`ALLOWED`)
- Lazy at first use: the gizmo orientation chip + `orientationActions` (`gizmo/orientationLazy.js`, first selection), the command palette (`CommandPaletteLazy.svelte`), the confirm dialog (`ConfirmModalLazy.svelte`), the touch layout editor (`TouchPlayControls`), the Modules manager (`ModulesManagerLazy.svelte`, mounts when first open). GizmoControls stays static via `gizmo/gizmoComponent.js`, so the first gizmo press never waits.
- Each rule runs after `chunkReload.retryImport`. C1: a failed confirm chunk answers the pending question false (`resolveConfirm(false)`) and clears the load.
- C2: while the palette is open and not mounted, a window capture keydown takes every key (Escape closes, the rest is dropped) and a failed load sets `commandPaletteOpen` false (the manager: the same). Why: with the chunk held, Delete removed the selection.
- C3: a failed layout editor chunk calls `closeTouchLayoutEditor()`.
- `playGuestGate.js` loads when this peer enters Play with a policy installed (`cloudHooks.playGuestPolicyInstalled`, or the policy arrives during Play), never on a message. Not loaded = dropped (no queue, no default allow); a failed load stays closed until the next Play; a Stop during the load means it never opens.
- Not lazy on purpose: `exportView` (no await before the view), `playHere.js` (`registerEditorStart`), the drag-time frame maths.
- Boot lines: `maxJsGzBytes` per page (play, editor) in `perf/boot-budget.json`, held by `node scripts/boot-size.cjs --check` after a build. Read the numbers there; a raise goes in the same PR with a reason in `history`.
- Tests hold or fail a chunk with CDP `Fetch`, not `page.route`. Suites: e2e `lazy-ui-held`, `gizmo-orientations` B0; vitest `playGuestLoad`.
- Stale deploy: `chunkReload.noteStaleCode` uses `showInfoToast('stale-code', ...)`, a sticky card outside the 3-card cap, once per page, never an automatic reload. `diagnostics.toastsUncaught` gives a chunk-load failure (`CHUNK_LOAD_RE`) no error card; the error report still files it.
- A lazy group (vite.config `priority: 50`) holds only modules nothing imports statically: one static import loads the whole group early. `node scripts/check-lazy-groups.cjs` (CI, after boot-size) fails on a group in a boot set or imported statically by a file not in its `ALLOWED` doors, and names the file.

## Prime a dynamically imported module before the first click
Files: `src/components/menu/Inspector.svelte`
- Both carve entry points import `flattenActions` on demand (no static edge into history's subtree); the Inspector primes the import while a road is selected (the moduleSDK idiom). Why: a cold fetch measured ~1.2s in dev, which looks like a dead button and lets a 900ms test wait pass with nothing run.
