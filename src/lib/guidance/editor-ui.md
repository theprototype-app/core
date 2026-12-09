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
