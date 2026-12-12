---
paths:
  - "src/lib/units.js"
  - "src/lib/numberMaths.js"
  - "src/lib/workspace.js"
  - "src/lib/editResume.js"
  - "src/lib/menuFilter.js"
  - "src/lib/windowTabs.js"
  - "src/lib/windowSize.js"
  - "src/lib/docking.js"
  - "src/lib/dragWindow.js"
  - "src/lib/windowFocus.js"
  - "src/lib/cameraClip.js"
  - "src/lib/selectThrough.js"
  - "src/lib/playInteract.js"
  - "src/lib/fpsMeter.js"
  - "src/lib/ui/ownMenu.js"
  - "src/extensions/Grid.svelte"
  - "src/components/ContextMenu*.svelte"
  - "src/components/menu/Toasts.svelte"
  - "src/components/menu/Controls.svelte"
  - "src/components/menu/Inspector.svelte"
  - "src/components/menu/dialogs/ConfirmModal.svelte"
  - "src/components/ui/DragRow.svelte"
  - "static/sw.js"
---
# Editor UI: rules

Scope: numeric fields, workspace resume, floating and docked windows, editor modes, menus, toasts and the grid.

## Numeric fields
- **Declare one of three unit kinds on every field.** `'length'` is metres, `'angle'` is radians (`object.rotation`, Inspector rows), `'angleDeg'` is degrees (snap step, fov, toolbox); collapsing the two angle kinds is a silent 57x error. (`units.js`, `DragRow.svelte`: `unit`)
- **Round display decimals with ceil, never round.** A unit that is not a power of ten may only come out finer than the field asked for. (`units.js`: `displayDecimals`)
- **Evaluate typed maths through `numberMaths`, never eval.** A relative edit on a multi-selection needs the owner's `onrelative`, else a mixed field refuses it. (`numberMaths.js`: `classifyNumberText`)

## Workspace resume
- **Keep the workspace in the saved payload only.** A plain reload is a clean slate: no localStorage copy, no boot-time apply. (`workspace.js`)
- **Return null from `snapshotWorkspace` when nothing is open.** An ordinary save stays unchanged and a restore never closes open panels.
- **Hand live modules to `editResume` through `registerEditResumeSources`, never a static import.** An import of sessions, faceEdit, meshEdit or objectActions closes an import cycle. (`editResume.js`, called from `Scene.svelte`)

## Windows
- **Leave a docked window's rect to `docking.js`.** `dragWindow`'s reveal clamp stand down for `data-docked`, as they do for a tab member. (`dragWindow.js`)
- **Treat a dock edge as one column of tabs.** Do not write code that depends on a vertical split; `dockSplit:<side>` is no longer read. (`docking.js`)
- **Keep handles inside a docked window.** Docked windows are overflow-hidden, so a handle hung past the edge takes no pointer events.
- **Let the group place a tab member.** `applyMember` stamps `data-tab-member` so `dragWindow`'s hidden-to-visible re-clamp stands down (a tab switch hides members, and one would jump to its default rect). Clear the flag on every path out of a group, or a torn-off window never reveals properly. (`windowTabs.js`)
- **Keep the last real measurement when a size reads 0.** Hidden tab members measure 0px; zero means "not on screen", not "no room".
- **Size a tab group for its worst member.** `groupFloor` takes the max of members' `minW`/`minH` (declared through `tabbable`), the tab strip and the usable floor.
- **Never write an observed box inside its own ResizeObserver callback.** A window that mounts hidden is placed one frame after it first has a box (`data-placing`). A suite reading the box on open waits for `data-placing` to go. Suite: `ro-loop-guard`. (`dragWindow.js`)
- **Rank the window stack into the z band from the top, not by clamping from the bottom.** Clamping from the bottom puts every later window on one z, so click-to-front does nothing. (`windowFocus.js`)
- **Make a floating header shed expendable pieces on a measured width and always keep close.** An overflowing header strands the window with no way out.
- **Keep the resize grip reachable.** In `clampWinSize` (load, viewport shrink) the viewport cap wins over the minimum; `clampResize` stops the corner at the viewport edge; a window that grows gets its position re-clamped; `--dw-top` caps a content-height window (`max-height: 100vh` ignores the offset). (`windowSize.js`)

## Editor modes and picking
- **Write `editorMode` only through `objectActions.setEditorMode`.** It is local: never replicated, never saved. (`sceneStore.js`)
- **Report a key-owning session through `shortcuts.registerKeySessionProbe`.** Key I (mode toggle) stands down only in text fields, mesh sessions and sessions reported there.
- **Dispatch click handlers through `moduleSDK.runClickHandlers(object, mode)` only.** `registerClickHandler` defaults to `['interact','play']` so a game piece does not eat editor clicks; an editor tool passes `{modes:['edit']}`. `interactClick` never selects. (`sdk/registries.js`, `playInteract.js`)
- **Guard `setPointerCapture` while a pointer lock exists.** OrbitControls calls it unguarded and stays mounted in play, so each press throws InvalidStateError; the editor controls also stand down while locked. Suite: `pointer-capture-play`. (`Scene.svelte`: `syncOrbitForPlay`)
- **Cycle the click stack only after the double-click window.** A repeat click within 4 px cycles down after 400 ms and within 1500 ms; inside 400 ms it is the double-click action. (`selectThrough.js`: `pickStack`)
- **Fan Inspector writes over the selection with `fanOn()`.** It runs the per-uuid entry points in one `beginHistoryBatch`, so one undo restores each object. Transform rows of a set drive the selection pivot (an absolute value collapses the set onto a plane). Textures go through `setObjectsTexture(uuids, file)`, decoding once. (`Inspector.svelte`, `materialsHandler.js`)

## Menus
- **Use `menuFilter` for every menu filter and ranking.** Node search shares it; do not add a second ranking.
- **Assert a checked menu row by computed style.** Checked is bold plus a tinted pill, never a tick, and rows are `[role=menuitem]` divs, not buttons. (`ContextMenuItems.svelte`: `ctx-checked`)
- **Give a row with its own menu under a PaneHandle pane `use:ownMenu`.** Only that action sets `data-own-menu`, and its direct listener runs before the pane's; a Svelte `oncontextmenu=` is delegated and runs after. Guard: `tests/unit/ownMenuGuard.test.js`. (`ui/ownMenu.js`)
- **Deep-link Configure Scene with `openSceneSection`, never `showSidebar`.** `showSidebar` toggles and closes an open panel. (`appStore.js`)

## Toasts and dialogs
- **Centre `.toasts-stack` with auto margins, never a transform.** A transform traps the children's z-index and breaks approvals above modals. (`Toasts.svelte`)
- **Use `showAskToast` for a decision somebody waits on.** A timed action toast closes from under the finger. One sticky card per ask id, closed only by the answer or `withdrawAskToast(id)`. Every toast action button is 44x44 on a coarse pointer. Guard: `tests/unit/decisionToasts.test.js`. (`appStore.js`)
- **Gate new global key or navigation handlers on `anyModalOpen`.** Dialogs are non-modal, so shortcuts, editorNavigation and inputRuntime read it. (`appStore.js`)
- **After answering ConfirmModal, wait for its button to leave the DOM, never a timer.** Focus is restored after the next surface mounts, so keystrokes go to the restored target.

## Grid, camera, meter, service worker
- **Put a floor's top a hair above 0.** The editor grid draws at y = 0 and z-fights it. (`environment.js`)
- **Snap grid follow by `cell * sectionEvery`.** A one-cell step hops every thick line. (`Grid.svelte`)
- **Pair the far clip with orbit `maxDistance`.** Zooming out must not pass the far plane. (`cameraClip.js`)
- **Keep one FPS and draw-call meter implementation.** XR frames feed the sampler through `sceneBudget.noteExternalFrame` because the window rAF stops in a headset. (`fpsMeter.js`)
- **Never add caching to `static/sw.js` without wiring skipWaiting to the version poll.** It is a deliberate no-cache passthrough; `version.json` polling is the update path.
