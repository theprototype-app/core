# ai-app-tools: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Flow node hand actions by tool
Files: `src/lib/ai/flowTools.js:639` (structural ops), `src/lib/ai/flowEditCore.js:112` (`cardSize`), `src/lib/graphLayout.js:279` (`layeredLayout`), `src/lib/nodeGroups.js:344` (`makeGroup`), `src/lib/lockHeld.js:129` (`flowHolderOf`)
- The node editors' hand actions add no new message and no new history kind: every write is what the editor's own commit* functions write (nodecreate / nodedelete / edgedelete / nodedata / nodemove plus the matching `flownodes` entry), and the call's batch makes one call one undo step that an older peer (1.87) applies.
- `update_flow_nodes` `disconnect` takes the wire in the graph text's own words (`"a.out -> b.in"`) or an edge id. No handle means every wire from a to b; `out` / `in` match an edge with no handle (the default socket).
- `move` takes {id, x, y | dx, dy | near}.
- `tidy` runs graphLayout.layeredLayout headless on the top level. A wire into a group's member counts as a wire into the group's card. Sizes are what xyflow measured into the graph when it did, else `cardSize`'s estimate, so a tidy with the editor closed is close to the editor's, not pixel-equal.
- `group {ids, label}` is nodeGroups.makeGroup plus the parent's `children` rewrite, for members of one level only. `ungroup` leaves the members where they are.
- Data `muted` / `collapsed` is accepted on any node; do not drop it when it is not already set.
- The structural ops (disconnect, move, tidy, group, ungroup) refuse while another person holds the flow (`flowHolderOf`, the editor's rule). Updates and remove keep their behaviour without that check.
- A note is `create_flow_nodes` type `note` {text, title, color, frame: [ids]}.
- `list_scene {flow, positions}` adds {id: [x, y]} for the page's cards.
- The pure half is `ai/flowEditCore.js`. Suites: vitest `flowEditCore`; e2e `connector-nodes-107b` (two tabs, drawing paused).

## Shader graph edits and the flow debugger by tool
Files: `src/lib/ai/flowEditCore.js:227` (`applyGraphEdits`), `src/lib/ai/lookTools.js:1482` (edit_shader edits), `src/lib/shaderGraph.js:287` (`setShaderGraphFor`), `src/lib/ai/flowTools.js:1202` (`flowDebugTool`)
- `edit_shader` disconnect / move / tidy go through the pure `flowEditCore.applyGraphEdits` on the document, then the usual compile check and write; a shader graph is written through `setShaderGraphFor`.
- `get_material {positions}` answers the shader cards' positions.
- The debugger is the person tool `flow_debug` (connector `run {action: "debug"}`) over flowDebug's seams. It is local by design: this tab's breakpoints and watches, never node data, never sent.
- flow_debug steps / resumes / pauses only while the person's own Play runs, never starts Play, and asks nothing.
- `do: status` is a read (`personToolReads`).

## HUD edits by tool: duplicate, arrange, select_hud
Files: `src/lib/ai/hudTools.js:216` (arrange), `src/lib/ai/hudTools.js:404` (`selectHudTool`), `src/lib/ai/hudToolsCore.js:290` (`planArrange`), `src/lib/hudDocs.js:81` (`hudEditorFocus`), `src/lib/ai/showTool.js:1294` (`gateShowKind`)
- A HUD write goes through hudDocs' write path in one gesture.
- `list_hud` gives each element's set style keys.
- `edit_hud` `duplicate` takes dx / dy on screen (default just under itself); a panel brings its rows.
- `edit_hud` `arrange` runs the editor's ops in absolute 1280-wide stage rects and writes back through each element's own anchor (hudToolsCore `planArrange`).
- The person tool `select_hud` (connector `hud {action: "select"}`) opens or raises the HUD Editor under show's panel kind (`gateShowKind`) and sets `hudEditorFocus {elements}`, which the editor's effect picks up.
- Pure halves: hudToolsCore's `styleOf` / `hudFrame` / `planDuplicate` / `planArrange`. Suite: vitest `hudNodes107b`.

## Play by tool: play_mode
Files: `src/lib/ai/playTool.js:135` (`playModeTool`), `src/lib/ai/showTool.js:36` (re-export of playTool), `src/lib/playMode.js:405` (`requestPlay`), `src/lib/playHere.js:213` (`playHere`), `scripts/export-manifest.cjs:35` (`MAX_BUILD_FILES`)
- Connector `run {play, press}` sits over two person tools, for the person's own tab only and never a headless agent page: `play_mode {do: start|stop|status, here}` and `press_game {hud, value} | {click}`.
- They live in `ai/playTool.js`, re-exported from `showTool.js` so it rides that lazy chunk; the pure half is `ai/playToolCore.js`. Why: the build sits at the `MAX_BUILD_FILES` 900 ceiling, so no new build file.
- There are two first-use kinds, `play` ("start and stop Play for you") and `press` ("press game buttons for you"). Each has its own question and its own Settings > Privacy row with Revoke, is never in `show`'s combined question, and is never covered by an older "Allow everything" (`{app: kind[]}` bytes, the undo rule).
- Play is this tab's only: `requestPlay({flat: true})` / `playHere({flat: true})`. A tool start is never VR / AR. Without a user gesture the pointer lock is refused and Play still runs; the person clicks to look.
- Peers only hear the ordinary `playmode` presence. Never start or steer Play on another peer.
- Refused: in a headset (`inVR` / headset UA), while the person types or drags (`busyReason`), while recording / Film / a sequence plays.
- Pacing: 6 / min for play and 30 / min for press.
- Stop puts the view back: the tool snapshots the editor camera, orbit target and selection at start and restores them after `exitPlay` if anything moved (`viewBack: true`).
- Stopping a hand-started Play is allowed under the play grant.

## Test input by tool: press_game
Files: `src/lib/ai/playTool.js:249` (`pressGameTool`), `src/lib/flowRuntime.js:4948` (`fireHudButton`), `src/lib/hudDocs.js:187` (`setHudValue`), `src/lib/hudDocs.js:401` (`activeHudKeys`), `src/lib/ai/runtimeCore.js:510` (`firedBetween`)
- A press is a real player event: it needs the tab in Play (the HUD is inert in the editor) and goes through the game's own paths.
- Buttons and object clicks go through `fireHudButton` / `fireObjectClick`, which are replicated triggers, so the press counts for everyone.
- Values go through `setHudValue(id, v, {shared})`: a slider (clamped and snapped), a toggle (flips, then pulses), a dropdown (option text) and tabs (index).
- Refused: a text field, a disabled element, an element not on the screen the player sees (`activeHudKeys(cam)` + `visibleScreen`), an object name that is not unique.
- The answer carries `fired`, the nodes whose trigger stamp moved within 300 ms (`flowTriggers` before vs after, `firedBetween`), and `game {before, after}`.
- Grab / walk is not part of press_game: it is a later card (a test player that is not the person).
- Suites: vitest `play107b`; e2e `connector-play-107b` (two tabs, drawing paused). Its proof rows: a tool press fires the same nodes as a hand press, and Stop leaves the editor view exactly where it was.

## Layouts and docking by tool: show arrange, layout, maximize, popout
Files: `src/lib/ai/showLayout.js:212` (`arrangeAction`), `src/lib/ai/showLayout.js:32` (`layoutNotNow`), `src/lib/uiLayouts.js:79` (`captureLayout`), `src/lib/uiLayouts.js:167` (`applyLayoutRecord`), `src/lib/ai/showTool.js:659` (`show-layout` question)
- The layout actions of `show` live in `ai/showLayout.js` (lazy) and `inspectorSections.js` (a leaf), on top of the one-panel moves.
- `arrange {moves}` takes to / close / split / unsplit / group / ungroup / size, at most 12 moves. It is planned first so a bad name changes nothing, then run in order through panels.js and the app's own seams; a run-time refusal puts the steps before it back.
- Layout `list` is a read (personToolReads); `delete` and `fullscreen` are the other layout actions.
- Panel `maximize` works on a floating window: a window with size presets takes Size > Full; a dock-family editor has none, so it goes into the dock and takes the dock's Maximize.
- The before-record: every layout change keeps `uiLayouts.captureLayout` (never stored) and Back re-applies it with `applyLayoutRecord`, so Back restores the exact layout (dock tabs, splits, sides, widths, groups), plus focus mode and the minimized dock, which the record does not carry.
- Proof row: a layout apply while Code holds unsaved tabs asks the person first (`askPerson('show-layout')`, Apply / Cancel). The text survives either way: the buffers live in `codeTabs`, closing the window only unmounts.
- Refused (`layoutNotNow`): a headset, the person dragging a window (`windowDragActive` / `bodyDragActive`), Windows > Lock layout. On a phone, arrange does open and close only.
- `popout` and full screen need the person's click, because `window.open` / `requestFullscreen` refuse a call that is not a gesture: show puts up a line with the person's own button and answers `asked: true`.
- A window that is not `tabbable` (Free assets, Preview) cannot join a group, and the answer says so.
- Suites: unit `layout107b`; e2e `connector-layout-107b` (one page). Suite `connector-show-panels` section 8 answers the apply question.

## Inspector sections and filter by tool
Files: `src/lib/inspectorSections.js:23` (`scopeOf`), `src/components/ui/Section.svelte:94` (`inspector:sec:` key), `src/components/menu/Inspector.svelte:2109` (`data-inspector-pane`)
- `show` takes Inspector / Configure Scene `section` + `filter`.
- `Section.svelte` registers every non-card collapsible section; `scopeOf` keeps only those drawn inside `[data-inspector-pane]`, never Settings.
- A section's collapse goes through the header's own `toggle`, so the stored `inspector:sec:<label>` key stays the person's.

## Mesh ops by tool: edit_shape {mesh}
Files: `src/lib/faceEdit.js:9261` (`meshOpOnObject`), `src/lib/faceEdit.js:9086` (`objectKernelCommit`), `src/lib/faceEdit.js:2691` (`commitMeshGeoTriple`), `src/lib/faceEdit.js:1322` (`faceLoopRingIn`), `src/lib/ai/geometryTools.js:1248` (mesh op call)
- These small asks add no new message, no new history kind and no new build file.
- `edit_shape {mesh}` ops on the picked faces: loop_cut {cuts, amount = one cut's place, across}, bridge {cuts, twist, invert}, solidify {distance}.
- Whole-mesh ops (no select): symmetrize {axis, keep: + | -}, merge {distance}, recalc_normals, triangulate, quads.
- All go through `faceEdit.meshOpOnObject`: the toolbox's kernel ops through `objectKernelCommit` / `commitMeshGeoTriple` (meshgeo), one undo step per call, all or nothing.
- The loop walk takes a frame (`quadTopologyOf` / `faceLoopRingIn`); the session's `faceLoopRing` is a wrapper over it.
- Smooth / flat shading is not an op. Why: `setShadingSmooth` records no undo. update_objects materialParams flatShading does it.

## Align, boolean and convert by tool
Files: `src/lib/align.js:122` (`alignSelection`), `src/lib/meshBoolean.js:86` (`booleanObjectsResult`), `src/lib/objectActions.js:1484` (`convertToMesh`), `src/lib/history.js:224` (`historyBatchOpen`)
- `edit_shape {align}` is align_objects (align.js alignSelection / distributeSelection); `to` means line up with that object, which stays where it is.
- `{boolean}` is boolean_objects through `meshBoolean.booleanObjectsResult`, the toast-free twin.
- `{convert}` is convert_to_mesh through `convertToMesh(uuids, {select: false, report, refuse})`: the person's selection is left alone.
- Both booleanObjects and convertToMesh open their own batch only when none is open (`historyBatchOpen`). Why: a nested beginHistoryBatch flushes the caller's batch.
- Suite: vitest `small107bObjects`.

## Notes and layers by tool
Files: `src/lib/ai/notesLayers.js:83` (`addNote`), `src/lib/ai/propPaths/index.js:15` (re-export of notesLayers), `src/lib/annotationsHandler.js:310` (`loadNoteHistory`), `src/lib/ai/tools.js:2066` (list_scene listing)
- Notes and layers live in `ai/notesLayers.js`, re-exported by propPaths/index.js so it rides that chunk.
- Notes: `list_scene {notes}`, `update_objects {uuid: <object>, note}`, `{uuid: "note:<id>", note, name, reply}`, `delete_objects ["note:<id>"]`.
- A tool note has author "Claude for <person>" and authorKey '', so the person's own tab shows it as the assistant's.
- `annotationsHandler.loadNoteHistory()` loads the undo kind before a tool write. Why: the primed import is browser-only and async.
- The listing tells the assistant to keep one "Open tasks" note.
- Layers: plain list_scene lists the table; `{uuid: "layer:<name>", name, color, locked}` makes the layer when new (tidyActions writers, `layertable` undo); `delete_objects ["layer:<name>"]` deletes it. There is no host question, because by hand any peer edits the table.
- Tags are edited with the property paths `tags.add` / `tags.remove`.
- Listing trap: the listing diet splits sentences at ". " followed by a capital or a quote, so a clause added inside update_objects' property-path sentence must join it with "; " or the path sentence is dropped from the listing.
- Suites: vitest `small107b`; e2e `connector-small-107b` (two tabs, drawing paused).

## View by tool: show camera and show view
Files: `src/lib/ai/showView.js:48` (`relativeView`), `src/lib/ai/showView.js:231` (`viewAction`), `src/lib/ai/sceneSetupCore.js:397` (`openingView`)
- The view actions live in `ai/showView.js`, statically in show's chunk. They act on this device only, and every part is under show's camera kind.
- `show {action: "camera", note | savedView ("start" = the start view) | move {closer, turn, tilt, orbit, pan}}`; the move maths is the pure `relativeView`.
- `show {action: "view"}` answers the state list (a read), or takes name + save | delete, shading, grid, snap, layers {"<name>": false} (hidden here). Everything is checked first and the whole call is one Back.
- `game_setup {play_camera, openingView: "here"}` sets the start view from the person's view.
- Suite: vitest `small107bView`.

## Performance recordings by tool: perf_recording
Files: `src/lib/ai/perfRecordTool.js:311` (`perfRecording`), `src/lib/ai/uiStateTool.js:670` (re-export of perfRecordTool), `src/lib/ai/perfRecordCore.js:61` (`profileOfMeta`), `src/lib/perf/recorder.js:102` (`perfState`), `src/lib/explorer.js:211` (`perf` kind)
- Connector `run {record}` is the person tool `perf_recording` in `ai/perfRecordTool.js`, re-exported from `uiStateTool.js` so it rides that lazy chunk; the pure half is `ai/perfRecordCore.js`. Why: the build is at the `MAX_BUILD_FILES` 900 ceiling.
- Actions: `start {mode detailed (default, 1-60 s, default 10) | light, name, wait (seconds, at most 30)}`, `stop`, `status`, `list` (Profiler rows plus `.tpprof` Library files), `read {recording}`, `compare {a, b}` (default the newest two, a = older), `rename`, `keep`.
- A recording is a fact about one device: the tool reaches `perf/recorder.js` and the IndexedDB rows only, never `liveSink` / `liveWire` / `watchPeer`, and nothing it does is sent. A unit test strips comments and greps the module for those names.
- There is no new first-use kind: start shows a line with Stop (`perf-record-line`, dismissed by a `perfState` subscription however the recording ends).
- Start is refused while the person's own recording runs; stop answers `startedBy: you | person`.
- Reads (personToolReads) are status / list / read / compare.
- `read` answers in words: fps and frame time judged by the limits of the device it was recorded on (`profileOfMeta`: xr / headset UA = vr, phone UA = phone, else desktop; `budgetFor('frameP95')`), and stalls (frames over 100 ms, the worst three with when and `during`, filtered to a safe token).
- From a detailed recording `read` also gives the slowest objects, materials, shadow casters, transparent overdraw and CPU phases (profilerModel `rankings` / `selectionDetails`).
- Notes are counted, never quoted. Why: they are the person's text.
- `keep` is `addItemFromBytes` of the encoded `.tpprof` at the Library root with `share: 'no'`, so the `always` sweep never shares it.
- The Explorer has the `perf` kind (`EXTENSIONS.perf = ['tpprof']`, gauge icon, "Performance recordings"); opening one decodes it into the Profiler.
- Suites: vitest `perf107b`; e2e `connector-perf-107b` (one page; the proof row: two named recordings survive a reload and compare).

## set_quality levels and the status scene budget
Files: `src/lib/ai/lookTools.js:2040` (`setQualityTool`), `src/lib/qualityGovernor.js:287` (`pinQuality`), `src/lib/qualityGovernor.js:305` (`keepFullQuality`), `src/lib/agent/agentCore.js:426` (`sceneBudget`), `src/lib/sceneBudget.js:375` (`slowFrameCount`)
- `set_quality` takes `low`, `hold` (`pinQuality`, the chip) and `full` (`keepFullQuality`, this page session), all behind the same `gateQuality` Allow / Keep card (`src/lib/ai/lookTools.js`; the older name `gateDevice` is gone) with Undo.
- `restore` undoes them through `unpinQuality` / `endKeepFullQuality`.
- `status.sceneBudget` carries `fps`, `memory {jsHeapMB, geometries}` and `stalls {slowFrames, of, overMs, longTasksPerMin, longestTaskMs}`, each only when non-empty.
- `slowFrameCount()` reads the module ring. Why: the report's `frames` parameter shadows the module's own.
- Suite: vitest `perfQuality107b`.

## Files by tool: preview, find, save
Files: `src/lib/ai/showMore.js:269` (`previewAction`), `src/lib/fileWindows.js:180` (`requestPreview`), `src/lib/codeWorkspace.js:783` (`findSources`), `src/lib/ai/filesCore.js:60` (`findQueryProblem`), `src/lib/codeWorkspace.js:491` (`saveCodeTab`)
- These are actions on the person tools and on `prefab`: no new tool, no wire message, no save-format change, no new first-use kind.
- `show {action: "preview", path | id, state: next | previous}` (showMore.js) rides the panel kind and goes through the Preview window's own `show(entry)` / `step(delta)` via `fileWindows.requestPreview`.
- A preview request names its window, and a window mounting after the request still takes it once (`n`).
- The walk is `previewSiblings` in the Explorer's order and clamps; the Explorer lands on the file's folder first.
- Preview never pins the Preview tab (it opens a window of its own when none is open) and is refused while an image edit is unsaved.
- `files {action: "find"}` is the Code tab's Find in files (`findSources` + `codeFind`): open tabs' unsaved text first, every code node, the Library's .js, and module sources with `match: ["modules"]`. It is a read.
- A regex with a nested repeat is refused (`filesCore.findQueryProblem`). Why: it runs in the person's tab.
- `files {action: "save"}` is the person's own Ctrl+S (`saveCodeTab`) on their dirty tabs; stale / read-only / unparsable tabs stay unsaved with the reason.
- Suite: vitest `files107b`.

## files replace and the person-tool undo trap
Files: `src/lib/modelReplace.js:411` (`replaceModelFromFile`), `src/lib/replaceModel.js:43` (`replaceWithPackItem`), `src/lib/ai/personToolNames.js:63` (`personToolEdits`), `src/lib/agent/tpAgent.js:571` (`personSceneEdit`), `src/lib/ai/tools.js:1370` (`executeAiTool`)
- `files {action: "replace", object, path | id | asset, fix}` is the Inspector's Replace model (`replaceModelFromFile`): same uuid, one `modelreplace` entry, sanity fixes applied unless `fix: false`.
- `pack:` on a pack piece or a placeholder is the dialog's card (`replaceWithPackItem`). A placeholder with a Library model gives a new object, and the answer says so.
- The undo trap: the connector's person tools are `extraTools` in agentCore, with no history batch and no action-log observer. A scene entry written by a person tool therefore reads as "the person at this tab changed it" and blocks undo_last of the call before.
- `personToolEdits(name, args)` (personToolNames.js, today only files replace) makes tpAgent run such a call in a batch under `executeAiTool` (person: true). Any person tool that writes a scene entry must be listed there.

## Scene versions by tool
Files: `src/lib/ai/sceneTool.js:471` (`sceneTool`), `src/lib/ai/filesCore.js:450` (`sceneVersionRows`), `src/lib/ai/filesCore.js:484` (`resolveVersionId`), `src/lib/sessions.js:1983` (`requestLoadPayload`), `src/lib/levels.js:1130` (`duplicateScene`)
- `scene {versions | label | pin | restore | rename | duplicate}` lives in sceneTool.js; the pure rows are `filesCore.sceneVersionRows` / `resolveVersionId`.
- Versions cover saved versions (the manifest: labels and pins replicate) and this device's checkpoints (`checkpoint:<id>`).
- label with no version is Save version... on the open scene.
- Restore always asks the person. Alone it is the hand's restore; with others in the scene it is the room proposal (`requestLoadPayload`; a saved version's pointer moves in `afterApply`).
- Why the proposal: a local version load with a peer in the same room does not hold, the travel's re-sync brings the peer's live objects back (measured).
- Viewers and guests are refused (the switch rule).
- rename is files' scene rename (Travel nodes follow); duplicate is `duplicateScene` and does not open the copy.
- Suite: e2e `connector-files-107b` (two tabs, drawing paused; the proof row: a restore with B connected is the proposal on both and applies when B accepts).

## Prefab library by tool
Files: `src/lib/ai/worldTools.js:495` (`prefabLibraryTool`)
- `prefab {mode: list | tags | move | rename | update}` (worldTools.js) are the Prefabs view's writers and are local.
- update from objects gives the person the toast Undo: it is a library edit, never history.
- `instances: update | reset` is the one scene edit among them.

## The interface as a read-only tree: ui_tree
Files: `src/lib/ai/uiTreeCore.js:244` (`stableId`), `src/lib/ai/uiTree.js:47` (`ROOTS`), `src/lib/ai/uiTree.js:370` (`readTree`), `src/lib/ai/uiTreeTools.js:8` (`UI_TREE_AI_TOOLS`), `src/lib/ai/uiStateTool.js:674` (re-export of uiTree)
- `ai/uiTreeCore.js` is the pure leaf over panelsCore; `ai/uiTree.js` is the DOM half and rides the uiStateTool chunk through a re-export, with no lazy file of its own.
- The tools are listed as person tools `ui_tree` / `point_at` (`ai/uiTreeTools.js`, the connector's `run {tree, point}`).
- uiTreeCore holds roles, names and state words; `isSecret` gives the value "(hidden)".
- `refusedText` / `refusedEl` are show's exact names plus the ways to a refused surface ("Sign in to connect", "Settings > AI", app ids like `connect-claude-*` / `settings-*`); `profiler-settings` stays readable.
- `data: true` marks rows / list lines / model rows / typed values.
- `stableId`: an app id is kept as `<panel>#<id>`, else the id is `<panel>.<hash of role, name, nth>`.
- Limits: `capNodes` caps at 200 nodes, then `more: n`; `outlineOf` gives 12 per panel. `diffNodes` + `TreeTokens` serve `since`; `ringRect` / `shownIn` serve the ring.
- It reads only under `ROOTS` (one selector list per registry panel). Toasts (every consent card), modals and the top bar are never under a root.
- Inside a root, a dialog, toast, hidden or refused subtree is skipped whole (a refused container's id takes its children).
- Flow / Shader editors answer graph nodes, and the Timeline answers tracks, as model rows (`<panel>@<model id>`). Any other canvas is "drawn, not readable".
- A code editor's text is never read (files {read} is the way).
- Reads go under `READ_KIND = 'read'` through `setReadGate`.
- Trap: a free-space rule hides a sidebar column while the dock is open, so a sidebar panel reads empty (nothing drawn). That is honest, but a suite must close the dock first.
- Suites: unit `uiTree108`; e2e `connector-ui-tree-108`.

## point_at: a ring on a control, no press
Files: `src/lib/ai/uiTree.js:601` (`pointAt`), `src/lib/ai/uiTree.js:350` (`setPointGate`), `src/lib/ai/uiTree.js:572` (`--z-chrome-top`), `src/lib/ai/uiTreeCore.js:417` (`ringRect`)
- point_at takes only ids a read on this page issued (a made-up id is refused), and re-checks them at point time.
- It does no press, focus or scroll: a scrolled-out control answers `scrolledOut`.
- An open panel that is not in front is brought forward, with focus restored.
- It is refused under a modal (`aria-modal`), the render-paused overlay excepted.
- The ring is a `pointer-events: none` DOM overlay at `--z-chrome-top` (under popovers, modals and toasts), outside the 3D canvas. Why: no recording or export then holds it.
- point_at asks nothing and refuses through `setPointGate` when the app's Guide marks switch is off.

## Listing budget for the agent tool catalog
Files: `tools/agent/src/listingDiet.js:34` (`LISTING_BUDGET`), `tools/agent/test/catalog.test.mjs:302` (`LISTING_BUDGET`), `tests/agent-eval/tokens.mjs`
- `LISTING_BUDGET` is 116,000 B today (after the listing diet, with no new tool name; agent contract 1.20.0). It stood at 125 KB earlier, raised once for the second half of the property-path work.
- The hard ceiling is 135 KB / 55k measured tokens (`tests/agent-eval/tokens.mjs`). Past it, a third tier is built as its own piece of work; the budget is never raised again.
- Measured before the diet: 37 tools, 122,156 B / 49,533 tokens (agent contract 1.16.0, then 1.17.0).

## Property-path areas and the refused set
Files: `tests/unit/propPathsRefusedWalk.test.js`, `src/lib/ai/propPaths/areas/index.js`, `src/lib/ai/propPaths/areas/scene.js:35` (`play.moments`)
- `tests/unit/propPathsRefusedWalk.test.js` walks every path of the property-path table on real targets and pins the area ids. A new area under `propPaths/areas/` must be added there.
- A field naming the refused set (settings, account, consent, publishing, connected apps, payment) must be `readOnly` and pinned in that test. Today only `play.moments` is such a field.

## One history kind, one handler
Files: `src/lib/history.js:30` (`registerHistoryKind`), `src/lib/ai/propPaths/areas/scenePhysicsHistory.js:38` (`scenepaths`), `src/lib/historyWords.js:120` (`scenephysics`)
- `registerHistoryKind` keeps the last registration. Two modules naming one kind silently swap undo behaviour by load order, so every kind has exactly one handler.
- The property-path scene writes use kind `scenepaths`; the hand edits of scene physics keep `scenephysics`.

## Agent-only helpers stay off the boot; lazy modules join a chunk
Files: `src/lib/ai/timelineRun.js:458` (`writeClip`), `src/lib/ai/sceneSetupHistory.js:17` (`setScenePhysicsKeys`), `src/lib/agentLogCore.js:16` (summary note), `vite.config.ts:417` (`node-editor-tools`), `scripts/check-lazy-groups.cjs:36` (`node-editor-tools`)
- An agent-only helper goes in its lazy caller, never in a boot module beside its store (`writeClip` in timelineRun, `setScenePhysicsKeys` in sceneSetupHistory).
- `agentLogSummary.js` must never be re-exported from `agentLogCore.js`. Why: agentLog.js puts the core on both boots, and the summarizer belongs to the recorder (about 3.7 KB gz).
- A new lazy module joins its parent's chunk (a static import inside it, or a re-export from the one lazy entry the caller already imports) unless it is big enough to earn a file. Why: the build sits at the 900 export file ceiling (899 of 900 when this was written).
- The export file count stays at 900 without a raise. Two lazy leaves used together go in one codeSplitting group below every boot group when neither has a lazy parent to ride: `node-editor-tools` = graphLayout + convertToCode, priority 50, with `includeDependenciesRecursively` on as kit requires.
- A codeSplitting group never names a boot module.

## Person tool answers say who started the state and what a fan-out touched
Files: `src/lib/ai/playTool.js:123` (`startedBy`), `src/lib/ai/lookTools.js:655` (`objectsChanged`)
- A person tool's answer says who started the state: `play_mode` status and stop answer `startedBy` (the app's name, or `'person'` for a Play pressed by hand).
- An agent stops a person's Play only when asked. The tool description and its listing brief say so; keep both in step.
- A fan-out write counts what it touched: `set_material {from}` answers `objectsChanged` (this object + the duplicates sharing its material + linked slot holders) and says "N objects changed in all."

## Hand a task to the person's own Assistant: tool and wiring
Files: `src/lib/connector/handoverCore.js:35` (`INNER_LEFT_OUT`), `src/lib/connector/handover.js:135` (`start`), `src/lib/connector/dispatcher.js:106` (`CONNECTOR_SCHEMAS`), `src/lib/connector/connectorStore.js:107` (`registerAssistantState`), `tools/agent/src/mcpTools.js`
- Connector `run {action: "assistant", task}` is the dispatcher's own tool `assistant_task`. It is answered like join_session and never appears in the in-app Assistant's list. `connectorOnlyTools()` holds its text and `CONNECTOR_SCHEMAS` its schema.
- The pure half is `connector/handoverCore.js`, which imports nothing: limits, pace, the words, `INNER_LEFT_OUT`, `replyOf`, `assistantStatus`.
- The runtime is `connector/handover.js` in the connector chunk. It reaches showGrants, personAsk and `ai/client.js` by dynamic import, so it makes no new chunk.
- Never import aiState from the hand-over code, statically or dynamically. Why: either edge split aiState out of its boot chunk (901 of 900 files). aiState registers its stores in `connectorStore` instead.
- Local only: no new wire message and no mark on another peer. A peer-visible busy mark is an open item.
- `status.assistant {available, busy, providerSet: yes|no}` reports the state; `what_can_you_do` carries `handOver` (when to hand over and when to act directly).
- Suites: vitest `handover108`; e2e `connector-assistant-108` (one tab, a stubbed provider via page.route, holds in a page fetch wrapper).

## Hand-over run: no escalation, no loops, one undo step, one at a time
Files: `src/lib/connector/dispatcher.js:505` (`innerCall`), `src/lib/connector/handover.js:89` (`holdsBatch`), `src/lib/agent/tpAgent.js:574` (`holdsBatch`), `src/lib/connector/connector.js:144` (`createConnectorAgent`), `src/lib/ai/aiState.js:18` (`aiBusy`)
- The run is a fresh transcript (system prompt + a preamble saying the task is from "<app>", not the person) on the person's own provider (`activeAiConfig`), through `runChat` with the Assistant's 12-step limit. It is never the person's chat and is never added to it.
- No escalation: every tool call of the run goes through `dispatcher.innerCall` (blocked list, schema, scope, then the same `deps.agent.exec`).
- Each inner call carries the hand-over frame's own connection (`exec(tool, args, {connection})`, the per-call app), so grant questions and refusals are the app's, never "The assistant"'s.
- Nothing is pinned tab-wide: another app's call during the run stays that app's.
- No loops: the tools in `INNER_LEFT_OUT` (assistant_task, status, screenshot, wait_for_edit, join_session, where_are_users, what_can_you_do) are never offered to the run and are refused if named.
- One undo step: the run holds one history batch. tpAgent's per-call batches stand down while `holdsBatch()` is true (connector agent deps + personSceneEdit).
- One at a time: `start()` is synchronous up to the provider call. A second hand-over waits up to 90 s, then answers busy.
- While a run goes, the app's own non-read calls are refused `busy`. A hand-over while the person's own prompt runs (`aiBusy`) is refused busy.
- A call waits 90 s for the reply (the Worker gives a call 120 s), then answers `running`. `reply: true` waits again.
- A run, its kept reply and `reply: true` are keyed by the connection. Why: two unnamed apps are both "AI app".
- Limits: 2000 characters per task, 6 hand-overs per 10 min. Viewer, look-only and no-provider are refused with the reason. A provider failure says only its HTTP status.

## Hand-over consent and the line the person sees
Files: `src/lib/ai/showGrants.js:29` (`GRANT_KINDS`), `src/lib/ai/personAsk.js:81` (`onAnswer`), `src/lib/connector/handover.js:51` (`handover-line`), `src/lib/ai/aiState.js:94` (`setHandedRun`)
- Consent is the first-use kind `assistant` (in GRANT_KINDS; Privacy row "Give tasks to my Assistant", with Revoke), keyed by app + kind.
- The `assistant` kind is never part of show's combined question and is never covered by an older "Allow everything" (the same rule as the undo kind).
- "An AI app" (an unnamed app) gets no Always choice.
- "This time" covers this one hand-over only and is never stored. Why: a hand-over spends the person's credits.
- A "No" holds for the page. It is recorded at the press through personAsk's `onAnswer`, so an app that never reads the answer cannot re-ask. Later asks from that app are refused with no card.
- There is one open hand-over question per app, and the question's owner is the asking connection.
- No hand-over starts while the tab is hidden (code `hidden`). Why: the line with Stop is the consent surface under Always. A run already going goes on, and its closing line is a sticky card that stays until closed.
- While a run goes, the sticky toast `handover-line` shows the app, the first 120 characters of the task and Stop. Stop is `aiState.setHandedRun` stop, which the chat window's Stop also calls.
- The closing line offers Undo only while the run's step is still on top of the history.

## The assistant's text field stays enabled while it works
Files: `src/components/menu/chat/ChatAssistant.svelte:170` (`submit`, `runPrompt`), `tests/e2e/ai-chat-focus.test.cjs`
- ChatAssistant sets `disabled` on the field only for an agent chat. Why: a focused input that becomes disabled drops focus to `<body>`, so typed keys went to the viewport for a whole run (and for a connector `assistant_task` handover, which also sets aiBusy).
- `submit()` and `runPrompt` refuse a second send while busy: Enter keeps the text, the button still shows busy. Consent and permission focus rules are unchanged. Suite: ai-chat-focus.

## Local models: a mismatched tool-call parser loses or invents calls
Files: `src/lib/ai/toolCallText.js:129`, `src/lib/ai/client.js:441` (`turnUnusable`), `src/lib/ai/tools.js:1281` (`repairToolCall`)
- Worked case: vLLM 0.26 + Qwen3.5 with `--tool-call-parser hermes` (Qwen emits `<function=X><parameter=k>` XML, hermes expects JSON; server fix `qwen3_xml`). Unstreamed, the call arrives as content (`<tool_call><function=NAME><parameter=K>…`) with no `tool_calls`. Streamed, one `tool_calls` delta has an invented name ("Cube", "campfire_flame") and empty arguments, or nothing. Symptom: "Applied N action(s)", empty viewport.
- `ai/toolCallText.js` recovers calls from text and holds streamed markup out of the transcript; `turnUnusable` retries unstreamed and sets a session `brokenStreaming` flag; each provider has a `stream`/`temperature` setting; `repairToolCall` fixes alias and case, and maps an invented name with object-spec args to create_objects.
- `delta.reasoning`/`reasoning_content` is never chat content or transcript: it only feeds the `aiStatus` "Thinking" line.
