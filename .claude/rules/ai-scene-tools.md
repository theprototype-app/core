---
paths:
  - "src/lib/ai/tools.js"
  - "src/lib/ai/hudTools.js"
  - "src/lib/ai/sceneSetupTools.js"
  - "src/lib/ai/sceneSetupHistory.js"
  - "src/lib/ai/worldTools.js"
  - "src/lib/ai/runtimeTools.js"
  - "src/lib/ai/archKinds.js"
  - "src/lib/ai/propPaths/**/*.js"
  - "src/lib/ai/historyTool.js"
  - "src/lib/historyWords.js"
  - "src/lib/ai/changedProbe.js"
  - "src/lib/agent/narrowAnswer.js"
  - "src/lib/ai/relateCore.js"
  - "src/lib/ai/probeTools.js"
  - "src/lib/ai/sceneSince.js"
  - "src/lib/ai/sceneFilter.js"
  - "src/lib/loft/sceneCheckCore.js"
  - "src/lib/agent/screenshot.js"
  - "src/lib/agent/screenshotCore.js"
  - "src/lib/agent/sheetCore.js"
  - "src/lib/agent/sheetShot.js"
  - "src/lib/agent/toolFamilies.js"
  - "src/lib/agent/toolMarks.js"
---
# AI scene tools: rules

The AI tools that read and edit a scene: setup tools, property paths, history, the `changed` block, re-reads, probe, screenshot, scene check.

## Registering a tool
- **A new read tool joins four sets by hand.** `READ_ONLY_TOOLS` (agentCore), `READ_ONLY` (agentLogSummary), `VIEWER_SAFE_TOOLS` (viewerGate) and `NO_CHANGED` (changedProbe); a miss makes a read ask, log or measure like an edit. Unit `changedProbe110` holds `NO_CHANGED` to `READ_ONLY_TOOLS`.
- **Map every tool in `FAMILY_ACTIONS` and mark it in `TOOL_AUDIENCE`.** The generator writes both into the catalog, which the agent package reads. (`toolFamilies.js`, `toolMarks.js`)
- **Regenerate `tools/agent/catalog.json` with `npm run catalog:agent`, never hand-merge it.** The catalog test reads the committed file.
- **playtest stays agent-page only.** It is marked `agent page` in `TOOL_AUDIENCE` and excluded on the connector side (`EXCLUDED_TOOLS`); keep both in step.
- **The tool listing is on a byte budget: new schema fields carry no description, and no edit tool says to screenshot after a change.** The words go in the tool's full text; a field two tools share uses identical lines so it is listed once. An edit is checked by its `changed` block. Unit `dataEyes2110`, e2e `agent-data-eyes-110`.
- **Keep `archKinds.js` a leaf with no imports.** e2e `agent-arrange-110`.
- **Scene-wide writes ask first.** set_sky, set_light and a `"scene"` path update go through `confirmGate.gateScenewide` / `gateSceneUpdate`; a restore with people present asks the host.

## Property paths (`src/lib/ai/propPaths/`)
- **The paths are a fixed table, never a free walk.** A path not in an area's own field list does not exist, so no Settings, account or device preference is reachable. Unit `propPathsRefusedWalk` walks every path and pins the area ids: add a new area there, and a field naming settings, account, consent, publishing or payment must be `readOnly`.
- **Every write calls the Inspector's own setter.** It sends the same message as the hand edit, so an older peer applies it. One `write` per area per update.
- **Out of range is refused with the range, never clamped; each bad path is refused alone and the rest apply.** (`core.js`)
- **Keep `core.js` pure and `index.js` a lazy chunk.** tools.js imports the dispatcher on the first describe or set.
- **Binding a script file by path is refused; only `file: null` (unbind) writes.** A bind pushes the Library file to every peer, and sharing a file stays the person's action. (`areas/script.js`)
- **`gateSceneUpdate` runs in `update_objects` before `updateOne` and is the only host ask for a scene update.** (`areas/sceneGate.js`)
- **A scene physics undo restores only the top-level keys that step changed.** A peer's later edit of another key survives. (`setScenePhysicsKeys`)
- **Join a clause added to update_objects' property-path sentence with "; ".** The listing diet splits sentences at ". " and then drops the path sentence from the listing. (`tools/agent/src/listingDiet.js`)
- **`notesLayers` rides the propPaths chunk (re-exported from `index.js`); call `loadNoteHistory()` before a tool writes a note.** Its own dynamic import adds a build file; without the load the note has no undo handler.
- Suites: unit `propPaths`, `sceneFieldsCore`; e2e `connector-prop-paths`, `connector-props-scene` (its old-peer section needs `OLD_APP_URL`).

## History and undo
- **History stamps (`id`, `at`, `by`, `undoneAt`) are local only.** Only top-level steps get them; nothing goes on the wire and Undo stays per tab. (`history.js`: `recordEntry`)
- **A press of the person's Undo is linear only.** Steps come off the top in order; `doPress` plans again and checks each step is still on top and really left the stack. (`historyTool.js`)
- **A step whose objects another peer changed since is refused before the question is shown, and nothing changes.** `stepConflicts` compares the `peerFacts` log with the step's `at` (redo: the later of `at` and `undoneAt`). Unit `history107b`, e2e `connector-history-107b`.
- **Hand edits of the environment and scene physics seal into one step after the last write.** `handSeal` skips while history applies and stands down while a batch is open, because the tool's own step covers it. A module that records its own step takes the pending hand part under it (`onHistoryRecord`).
- **One history kind, one handler.** `registerHistoryKind` keeps the last registration, so two modules naming one kind swap undo behaviour by load order: path writes of the scene use `scenepaths`, hand edits keep `scenephysics`. A module whose body registers a kind stays out of history's import subtree (load it lazily).
- **The Inspector's name field goes through `renameObject`.** A raw write plus a `name` send leaves no undo step. (`objectActions.js`)

## The narrow answer and `changed`
- **`narrowAnswer.js` is the one shared file for narrow answers and imports nothing.** Every tool that answers `{count, summary, items, more, next}` imports it; keep no second form or stub.
- **A tool does not measure its own change.** `runAiTool` wraps `dispatchAiTool` with `beginChanged` / `endChanged`; in `mergeChanged` a tool's own counts and box win (edit_mesh counts faces, a snapshot counts triangles). Unit `narrowAnswer110`, `changedProbe110`.
- **The probe never costs a call its answer.** It stays in try / catch on both sides; a question (`needsConfirm`) gets no block, a failed call gets one only when something changed.
- **Read an object under a running flow at its authored pose.** Otherwise every call reports a spinner as moved. Call `updateMatrixWorld()` on the group before the first read.
- **A real undo forgets the kept calls it took back.** `history {action: "undo", preview: true}` and `screenshot {compare: "undo"}` both read those kept snapshots (`lastChange`).

## Reads: list_scene, probe, check
- **`list_scene {since}` never errors on a forgotten or foreign token.** It answers the whole scene with a `note`. A repeated identical read is noted (`repeat`), never refused. Unit `sceneSince`, e2e `agent-list-since`.
- **`sceneFilter` stays pure: tools.js `nearObject` resolves the object and hands it `near.box` and `near.self`.** A `near` that is neither form is refused, not ignored.
- **In `relateCore`, overlap is the separating axis test on the turned boxes, and an unedited round primitive is read by its true outline.** World boxes make a lamp beside a turned wall overlap. Unit `probeRelate110`.
- **check_shapes answers `fix` per finding and `fixAll` for the list, each one update_objects call.** Do not reuse `fix` for the whole list. Unit `sceneCheck110`, e2e `agent-scene-check-110`.

## Screenshot
- **`screenshot.js` imports no tool module, static or dynamic.** tpAgent hands it `uvPicture` and `lastChange`; an import there splits the tool chunk (chat attachments load screenshot.js without the tools) and adds build files.
- **Screenshot options have two callers that change together.** The connector's `dispatcher.js` schema and the agent package's `mcpServer.js`. Unit `shotFallbacks110`.
- **A look or a strip is drawn cell by cell through `takeScreenshot`.** Never render a cell another way: the clean frame, the VR stop and the untouched view come from there. What may be asked for is bounded in `sheetCore.js`; neither takes a reference image. Unit `screenshotSheet`, e2e `agent-look-strip`.
- **A blind look's answer holds nothing that tells the candidates apart.** No name, uuid or framing: only the letters and the code. (`sheetShot.js`)
- **`screenshot {words: true}` sends no picture out of the tab.** Both callers return text only.
