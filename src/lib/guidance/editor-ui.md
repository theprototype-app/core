# editor-ui: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Display units for numeric fields
Files: `src/lib/units.js:119` (`displayDecimals`)
- `units` is a local leaf. There are three kinds, not two: `'length'` (internal metres), `'angle'` (internal radians: `object.rotation`, the Inspector rows) and `'angleDeg'` (internal degrees: `snapSettings.rotateDeg`, fov, the toolbox). Every field declares what it holds via DragRow's `unit` prop. Why: the app is inconsistent about angles, and collapsing the two angle kinds would be a silent 57x error at half the call sites.
- `displayDecimals` rounds with ceil, never round. Why: a unit whose magnitude is not a round power of ten may only come out finer than the field asked for (log10(0.0254) is -1.59; rounding gives whole inches, 2.5 cm steps on a row with centimetre control in metres).
- Typed input takes a suffix whatever is on display (`12cm`, `4in`, `2'`, `90deg`). Why: that is what makes one global setting enough.
- In the default units every field must stay byte-identical to the unit-less behaviour.

## Workspace and edit-session resume
Files: `src/lib/workspace.js:104` (`snapshotWorkspace`), `src/lib/editResume.js:52` (`registerEditResumeSources`)
- Covers which panels were open, the selection, and any mesh-edit/sculpt session with its element picks.
- A plain reload is a clean slate. The layout returns only on an explicit Restore, the auto-restore setting, or a file load. So it rides the saved payload (autosave + sessions + .tpscene); there is no localStorage copy and no boot-time apply.
- `snapshotWorkspace` returns null when nothing is open. Why: an ordinary save stays unchanged, and a restore never closes panels you have open ("restore less, never more").
- `editResume` imports nothing. The live modules are handed in through `registerEditResumeSources` from Scene.svelte. Why: a static import closes a cycle (sessions.js is reachable from peerHandler; faceEdit / meshEdit / objectActions are in the history-cycle family).

## Small editor leaves
Files: `src/lib/bottomDock.js:20`, `src/lib/menuFilter.js:14`, `src/lib/windowTabs.js:442` (`closeGroup`), `src/lib/cameraClip.js:87` (`orbitPrefs`), `src/lib/cameraBookmarks.js:18`, `src/lib/gridSettings.js:15`, `src/lib/cameraPip.js:17`, `src/extensions/Grid.svelte`, `src/components/menu/CameraPipWindow.svelte`
- `bottomDock`: the Flow/Explorer tabbed dock.
- `menuFilter`: the one context-menu flatten + ranking, shared by every menu including node search. Do not add a second ranking.
- Floating-window system: `windowTabs` (`closeGroup` = the tab close button closes all members) + `windowFocus` + `docking` + `dragWindow` + `searchMenuUx`. `fileWindows`: floating text/image editor windows.
- `themes`: data-theme token blocks, local-only.
- `cameraClip`: local near/far prefs. Far pairs with orbit maxDistance. Why: zooming out must not pass the far plane. It also holds `orbitPrefs` (rotate/zoom/pan speed, damping, invertY), re-applied whenever the controls remount. `sceneBounds` is the radius sweep feeding it.
- `cameraBookmarks`: unlimited named views that store the lens (fov + clip) and restore it on recall; rename / overwrite / reorder / delete. Legacy 5-slot payloads normalize at read.
- `gridSettings`: local grid look (cell size, match-snap-step, major lines, colours, fade, extent, follow, origin axes; follow modes off/lookat/camera, cell-snapped), read by `extensions/Grid.svelte`.
- `cameraPip`: the camera preview window's rect + target stores and the DOM -> gl y-flip. `CameraPipWindow.svelte` is chrome only; the inset is drawn by Outline.
- Also here, no special rules recorded: `pathCapture`, `measure`, `editorNavigation`, `lightHelpers`, `sceneAssets` (derived Scene manifest: audio/config/textures in use).

## A docked window's rect belongs to docking.js
Files: `src/lib/docking.js:49` (`docked`), `src/lib/docking.js:198` (`dockToSide`), `src/lib/dragWindow.js:268` (`node.dataset.docked` stand-down)
- In `docking.js`, `docked` is `{left: string[], right: string[]}`: the windows docked to each edge.
- A docked window's rect belongs to docking.js, so `dragWindow`'s reveal clamp and the object list's reveal clamp stand down for it, exactly as they do for a tab member.
- An edge is one column and every window docked to it is a tab of that column. The earlier shape, two stacked panels per edge with a `dockSplit:<side>` share, is retired: a stored pair restores as two tabs and `dockSplit:<side>` is no longer read. Do not write code that depends on a vertical split.

## Editor mode: Edit and Interact
Files: `src/stores/sceneStore.js:53` (`editorMode`), `src/lib/objectActions.js:350` (`setEditorMode`), `src/components/menu/Controls.svelte:1222` (`editor-mode-toggle`), `src/lib/shortcuts.js:1269` (`registerKeySessionProbe`), `src/lib/sdk/scene.js:167` (`editorMode`)
- `sceneStore.editorMode` is 'edit' or 'interact'. It is local: never replicated, never saved. It is written through `objectActions.setEditorMode`.
- The toggle is the `mode` cell at the right end of the default Controls bar (`#editor-mode-toggle`, a `<button aria-pressed>`). It is placed by loadLayout's own append rule for a default added later, which keeps the play well's slot.
- Key I toggles the mode through the shortcut registry. It stands down in text fields, in mesh sessions and in any session a module reports through the `shortcuts.registerKeySessionProbe` seam (sculpt, spline and draw use it).
- Edit always selects.
- `api.editorMode()` is the module-side read of the store.

## Interact: play's hands without play's lock
Files: `src/lib/playInteract.js:214` (`editorInteractActive`), `src/lib/playInteract.js:234` (`cursorGrabStart`), `src/lib/playInteract.js:301` (`interactClick`), `src/lib/sdk/registries.js:78` (`runClickHandlers`), `src/lib/sdk/scene.js:77` (`registerClickHandler`)
- Interact goes through `playInteract.editorInteractActive`, `cursorGrabStart`, `cursorGrabMove` and `cursorGrabEnd`: a press on a dynamic body of a running simulation carries it along the cursor ray with the exact hold play uses. `grab.cursor` picks the cursor ray, otherwise the play aim is used.
- `interactClick(ray)` runs in this order: module groups, then the first opaque hit offered to 'interact' handlers, then its On Click, then the miss. It never selects anything.
- `moduleSDK.runClickHandlers(object, mode)` is the one dispatch for click handlers.
- `registerClickHandler(fn, {modes})` defaults to `['interact','play']`, so a game piece does not eat editor clicks. An editor tool passes `{modes:['edit']}`.
- VR's trigger has no editor mode: it still offers every handler first.

## Pointer capture must not throw under a pointer lock
Files: `src/components/Scene.svelte:171` (`setPointerCapture` guard), `src/components/Scene.svelte:195` (`syncOrbitForPlay`), `tests/e2e/pointer-capture-play.test.cjs:1`
- three 0.185's OrbitControls calls `setPointerCapture` unguarded, and the editor controls stay mounted in play. Under a pointer lock that throws an InvalidStateError per press (about 100 in one Quest session, then "Something went wrong" on exit).
- The editor OrbitControls stand down per frame while `isLocked === true` and are restored after.
- The capture is guarded on the controls' element while a pointer lock exists.
- Suite `pointer-capture-play` covers this.

## Select-through and the click stack
Files: `src/lib/selectThrough.js:162` (`pickStack`), `src/lib/selectThrough.js:189` (`primaryIndex`), `src/lib/objectActions.js:1177` (`setPickThrough`), `src/components/menu/Inspector.svelte:4170` (`inspector-pick-through`), `src/lib/commandsHandler.svelte.js:911` (`'pick'`)
- `selectThrough.js` is a pure leaf with vitest coverage.
- `pickStack(hits, topLevelOf)` plus `primaryIndex`: the pick prefers the first opaque top-level target.
- A target is see-through when `userData.pick === 'through'`, when its effective opacity is below 0.25, or when it is a hidden node.
- A plain repeat click within 4 px cycles down the stack and wraps, but only after the 400 ms double-click window and within 1500 ms. Why: inside 400 ms the click is the configurable double-click action, and a cycle there would kill open-properties wherever anything sits behind the cursor.
- A one-time hint "Click again to select behind" is shown.
- Inspector > Object "Click-through in the viewport" (`#inspector-pick-through`) calls `objectActions.setPickThrough`: props undo plus an `objectParameters` message with parameter 'pick', received in commandsHandler.
- Interact's click uses the same stack.

## Module content in the object list
Files: `src/lib/moduleContent.js:26` (`LIST_CAP`), `src/lib/moduleContent.js:179` (`Box3Helper` proxy), `src/components/menu/ModuleContent.svelte:1`, `src/lib/sdk/scene.js:134` (`registerListedGroup`), `src/components/menu/Inspector.svelte:3583` (`module-content-card`)
- `moduleContent.js` is a leaf. `ModuleContent.svelte` sits under the scene tree.
- There is one read-only row per module scene-root group. A group is registered through `registerInteractiveGroup` or `registerSystemGroup` and its name is humanised ('untangle-module' becomes 'Untangle module'), or it is named by `api.registerListedGroup(name, {label, icon})`.
- Children are listed to depth 2, capped at 200, with a "+N more" line.
- Each row has a local hide eye, a menu (Frame it / Open <toolbox> / Hide in viewport) and an Inspector card (`#module-content-card`).
- Clicking a row selects a proxy: a scene-root `Box3Helper` on the helper layer, never in objectsGroup (golden rule 5 holds).
- An Edit viewport click on module content selects its proxy too.

## The module pointer ray
Files: `src/lib/sdk/player.js:82` (`pointerRay`), `src/lib/sdk/pointer.js:49` (`pointerRayNow`), `src/lib/playCursor.js:48` (`playCursorSetting`)
- `api.pointerRay()` returns the crosshair ray while `isLocked === true`, a pointer lock is held and the menu substate is not active.
- Otherwise it returns the mouse ray. That includes a free-cursor game, which is decided by `playCursor.playCursorSetting()`: the one leaf both sides read.

## Default Controls bar
Files: `src/components/menu/Controls.svelte:1155` (`DEFAULT_ORDER`)
- The default Controls bar is Move / Rotate / Scale, Interact, Play, list, nodes, Explorer, Animation.
- An untouched stored default migrates to the new default; a customised bar wins.
- The Interact toggle's ring is keyboard-only (`focus-visible`), and the well halves answer `*:hover`.

## Edit mode in a game scene: parked bodies and VR scenery
Files: `src/lib/physics.js:1745` (`editParking`), `src/lib/physics.js:1764` (`releaseParkedBodies`), `src/lib/vr/grip.js:816` (selected scenery held in Edit)
- In Edit inside a game scene, a gizmo release parks a dynamic body (physics hold `'edit'`). It is released at rest on leaving Edit.
- In VR, a selected wall or floor is grip-held in Edit. Unselected scenery still moves the world.

## FPS and draw calls meter
Files: `src/lib/fpsMeter.js:26` (`perfStatsShown`), `src/components/menu/settings/InterfaceSettings.svelte:360` (`#show-perf-stats`), `src/components/hud/FpsCounter.svelte:7` (thresholds), `src/lib/vr/vrPerfStrip.js:9` (thresholds), `src/lib/fpsMeter.js:139` (`noteExternalFrame`)
- Settings > Interface > "FPS and draw calls" is `fpsMeter.perfStatsShown`, toggle `#show-perf-stats`.
- There is one desktop `FpsCounter` and a head-locked `vrPerfStrip.js` in VR. Keep it one meter with one implementation.
- Draw calls turn amber above 120 and red above 150.
- XR frames feed the draw-call sampler through `sceneBudget.noteExternalFrame`. Why: the window rAF stops in a headset.

## A window that mounts hidden is placed one frame after it first has a box
Files: `src/lib/dragWindow.js:390` (`data-placing`), `tests/e2e/ro-loop-guard.test.cjs`
- An observed box is never written inside its own ResizeObserver callback. Why: dragWindow resolved the default place inside the delivery of the first visible frame, and on a short screen the placing capped the height: "ResizeObserver loop completed with undelivered notifications".
- The window is transparent for that frame (inline opacity + `data-placing`, both gone once placed). A suite that reads such a window's box in the frame it opens waits for `data-placing` to go. Suite: ro-loop-guard "owner" group.

## Number fields do maths
Files: `src/lib/numberMaths.js:189` (`classifyNumberText`), `src/components/ui/DragRow.svelte:27` (`onrelative`)
- In DragRow a plain number still applies live. Text that `classifyNumberText` calls maths waits for Enter/blur and is evaluated by `$lib/numberMaths`, never eval.
- A relative edit (`+=`) on a multi-selection needs the owner's `onrelative`; without it a mixed field refuses it.

## The editor grid draws at y = 0
Files: `src/lib/environment.js:365` (ground disc at -0.01)
- Put a floor's top a hair above 0. Why: a floor whose top is exactly 0 z-fights the grid.
- The custom sky's ground disc sits at -0.01, under the grid. The grid is hidden in Play.

## ConfirmModal restores focus after the next surface mounts
Files: `src/components/menu/dialogs/ConfirmModal.svelte`
- After answering the modal (e.g. showChoice) and before arming an input, wait for the modal's own button to leave the DOM, never a timer. Why: focus is restored after the input mounts and keystrokes go to the restored target; 300ms passed idle and failed under load.

## A grouped window is placed by its group, and dragWindow is told
Files: `src/lib/windowTabs.js:67` (`applyMember`), `src/lib/windowTabs.js:99` (`applyGroups`), `src/lib/dragWindow.js:470` (reveal re-clamp)
- `applyMember` stamps `data-tab-member` and `dragWindow`'s reveal stands down for it. Why: dragWindow re-clamps from the window's own rect on hidden to visible, and a tab switch is that (`display: none` members), so the member jumped to its `defaultRect`; `applyGroups` then re-derived the group rect from it and moved the strip.
- windowTabs clears the flag on every path out of a group. Why: else a torn-off window never reveals properly again.
- In checks compare the strip to the window it sits on, not the member to itself.

## Zero is not a width
Files: `src/lib/windowTabs.js:67` (`applyMember`)
- A layout reacting to its own measured size keeps the last real measurement when it reads 0. Why: tab members hidden with `display: none` measure 0px and trip every threshold; zero means "not on screen", not "no room".

## A tab group's minimum is the worst case across its members
Files: `src/lib/windowTabs.js:244` (`groupFloor`), `src/lib/windowTabs.js:492` (`tabbable`)
- Members declare `minW`/`minH` through `tabbable`; `groupFloor` takes the max of those, of what the tab strip needs, and of the usable-window floor. Why: a size that suits the visible member can wreck the one behind (the node editor declares 460x320; a flat 260 broke it).

## ContextMenu checked is bold plus a tinted pill, never a tick
Files: `src/components/ContextMenuItems.svelte:280` (`ctx-checked`)
- `ContextMenu` documents `checked?`; `ContextMenuItems` renders bold plus a tinted pill, so assert computed style, not a glyph. Why: the accent is salmon and tinted text would sit beside `danger` red.
- Rows are `[role=menuitem]` divs; a `button` selector returns [].

## Toasts are one system
Files: `src/stores/appStore.js:919` (`showToast`), `src/stores/appStore.js:1041` (`showInfoToast`), `src/components/menu/Toasts.svelte:466`
- `showToast(msg, actions?)` is transient (5s/15s). `showInfoToast(id, text, actions?, onDismiss?)` is a sticky teal info prompt: never auto-dismissed, never folded by the "+N more" cap, removed via `dismissToastById(id)`. Restore-session, first-run notice and share-or-stash are state-mirrored `$effect`s in Toasts.svelte.
- Both z-tiers live in one `.toasts-stack` wrapper, centred by auto margins. Why: a transform would trap the children's z-index and break approvals-above-modals.
- Connection requests are `.tp-toast--req` cards capped at 3 + a fold line. "Watching X" is a mode banner pinned as the stack's first child, not a toast.
- `anyModalOpen` (appStore, derived) gates shortcuts.js, editorNavigation and inputRuntime behind the non-modal dialogs.

## A decision somebody waits on uses `showAskToast`, never a timed action toast
Files: `src/stores/appStore.js:1095` (`showAskToast`), `src/stores/appStore.js:1124` (`withdrawAskToast`), `tests/unit/decisionToasts.test.js`
- Use `showAskToast(id, text, actions, onDismiss, opts)`. Why: a plain action toast closes after 15 s from under the finger.
- One sticky card per ask id (a second call replaces it), marked `ask: true` so `tpAgent` never offers it to an agent, closed only by the answer or `withdrawAskToast(id)`. Its buttons also live on the notification bell entry (`askEntries`) until answered.
- `tests/unit/decisionToasts.test.js` scans every timed toast with buttons and fails an ask on one.

## Toast action buttons are 44x44 on a coarse pointer
Files: `src/components/menu/Toasts.svelte`
- Every toast action button, ask cards included.

## The service worker caches nothing; `dragWindow` `resizable` and `axis`
Files: `static/sw.js`, `src/App.svelte:353`, `src/lib/dragWindow.js:120` (`dragWindow`)
- `static/sw.js` is a deliberate no-cache passthrough (install prompt without stale-build risk; `version.json` polling stays the update path). Never add caching without wiring skipWaiting to the version poll. Registered in App.svelte onMount, PROD only.
- `dragWindow` has opt-in `resizable` (persists `{w,h}` in the same `win:<key>` record) and `axis: 'x'|'xy'` (default 'xy'). `'x'` is a width-only grip that persists just `w` and leaves height `auto`, so a toolbox reflows its grid instead of growing a scrollbar.

## Grid follow snaps by the section period
Files: `src/extensions/Grid.svelte:75`
- Snap grid/pattern follow by `cell × sectionEvery`, not one cell. Why: a cell step hops every thick line one cell per step.

## Configure Scene deep links use `openSceneSection`, never `showSidebar`
Files: `src/stores/appStore.js:304` (`openSceneSection`), `src/components/ui/Section.svelte:167`
- `openSceneSection('Grid')`, or `'Camera:Saved views'` for a `data-anchor` sub-heading. `showSidebar` toggles and closes an open panel.
- Section.svelte scrolls the container with the sticky header height as offset (plain `scrollIntoView` tucks the label under it): measure, scroll, re-measure, correct with an instant scroll. Why: a `smooth` scroll is cancelled by the expanding section's reflow.
- Find the scroller by real scrollability (computed overflow + scrollHeight), not class names.

## A window bigger than the screen can never be shrunk again
Files: `src/lib/windowSize.js:101` (`clampWinSize`), `src/lib/windowSize.js:118` (`clampResize`), `src/components/ui/ToolboxWindow.svelte:185` (`--dw-top`)
- The bottom-right grip is the only resize control, so it must stay reachable. Why: off screen, `document.elementFromPoint` returns nothing there (toolbox grip at y=830 on a 720px viewport).
- `clampWinSize` (load and viewport shrink): position-independent, the viewport cap wins over the minimum (`Math.max(minW, ...)` last can end wider than the screen), top chrome subtracted (no window under the Connect bar).
- `clampResize` (while dragging): the corner stops at the viewport edge. Why: the OS rule; it also stops the window jumping from under the cursor.
- A window that grows gets its position re-clamped (ResizeObserver). Why: consumers apply their height after dragWindow has clamped.
- `--dw-top` caps a content-height window against the space below it (`max-height: 100vh` ignores the offset).
- Double-click on any grip resets the size, keeps the position.

## A context menu resizes while open, so place() re-runs
Files: `src/components/ContextMenu.svelte:380` (`place`)
- `place()` re-runs on size changes (ResizeObserver, guarded against the maxHeight write looping). Why: the filter row and match list grow an open menu off the bottom edge.

## The Inspector edits the selection set
Files: `src/components/menu/Inspector.svelte:840` (`fanOn`), `src/lib/materialsHandler.js:560` (`setObjectsTexture`), `src/components/ui/DragRow.svelte:55` (`mixed`)
- Material, colour, object-flag, shadow, particle and physics writes fan through `fanOn()` over the same per-uuid entry points (wire byte-identical); N>1 sits in one `beginHistoryBatch`, so one undo restores each object's value. Disagreeing rows show a dash (`mixed` on DragRow/SliderRow).
- Not fanned: name, uuid, group (hidden for a set), particles (use the counted context-menu ops), geometry beyond one primitive type.
- Transform rows of a multi-selection drive the selection origin (pivot). Why: an absolute value collapsed the set onto one plane.
- Textures fan through `setObjectsTexture(uuids, file)`, decoding once. Why: re-reading one `File` per object fails on the third `createImageBitmap`.

## A handle past a docked window's edge is clipped
Files: `src/lib/dragWindow.js`
- Docked windows are `overflow-hidden`: a handle hung past the edge takes no pointer events. The divider sits inside the top panel; the width grip works because half of its 6px is inside.

## A row with its own menu under a PaneHandle pane uses use:ownMenu
Files: `src/lib/ui/ownMenu.js:33` (`ownMenu`), `tests/unit/ownMenuGuard.test.js`
- Use `use:ownMenu` (`$lib/ui/ownMenu.js`). Why: the pane's top band opens the pane menu on right-click or long press unless the target carries `data-own-menu`, which only this action sets. Its `contextmenu` listener is direct and runs before the pane's; a Svelte `oncontextmenu=` is delegated and runs after.
- `{menu, hold}` adds a `touchHold` menu. `tests/unit/ownMenuGuard.test.js` fails an `oncontextmenu=` or hold menu without it under a `PaneHandle`.
