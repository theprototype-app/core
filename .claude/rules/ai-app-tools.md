---
paths:
  - "src/lib/ai/playTool.js"
  - "src/lib/ai/playToolCore.js"
  - "src/lib/ai/showLayout.js"
  - "src/lib/ai/showView.js"
  - "src/lib/inspectorSections.js"
  - "src/lib/ai/perfRecordTool.js"
  - "src/lib/ai/perfRecordCore.js"
  - "src/lib/ai/filesCore.js"
  - "src/lib/ai/sceneTool.js"
  - "src/lib/ai/personToolNames.js"
  - "src/lib/ai/uiTree*.js"
  - "src/lib/ai/uiStateTool.js"
  - "src/lib/ai/toolCallText.js"
  - "src/lib/connector/handover*.js"
  - "src/components/menu/chat/ChatAssistant.svelte"
  - "tools/agent/src/listingDiet.js"
---
# AI app tools: rules

Person tools that drive the app itself: Play and test input, layouts, performance, files, the interface tree, the hand-over to the person's Assistant.

## Person tools in general
- **List every scene-writing person tool in `personToolEdits`.** Person tools are `extraTools` with no history batch and no action-log observer, so their scene entry reads as the person's own edit and blocks `history` of the call before. Listed calls run in a batch under `executeAiTool`. (`personToolNames.js`; `tpAgent.js`: `personSceneEdit`)
- **List every read in `personToolReads`.** An unlisted action counts as an edit.
- **Say who started a state.** Stop and status answer `startedBy` (the app's name or `person`); an agent stops a person's Play or recording only when asked. Keep the tool description and its listing brief in step. (`playTool.js`, `perfRecordTool.js`)
- **Add no build file for a new tool module.** The build sits at the `MAX_BUILD_FILES` ceiling: re-export it from the lazy entry its caller already imports (playTool from `showTool.js`, perfRecordTool and uiTree from `uiStateTool.js`), never a dynamic import of its own. A codeSplitting group never names a boot module. (`scripts/check-lazy-groups.cjs`)
- **Keep agent-only helpers out of boot modules.** Put the helper in its lazy caller, not beside its store. Never re-export `agentLogSummary.js` from `agentLogCore.js`: the core is on both boots.
- **Keep the listing inside `LISTING_BUDGET`; cut text, do not raise it.** (`listingDiet.js`; `tools/agent/test/catalog.test.mjs`)
- **Join a clause inside a listed sentence with "; ".** The listing diet splits at ". " before a capital or a quote, and a split can drop the tail sentence from the listing. (`listingDiet.js`)

## Play and test input
- **Play by tool is this tab only and flat.** `requestPlay({flat: true})` / `playHere({flat: true})`: never VR or AR, never a headless agent page, never another peer (peers hear only the ordinary `playmode` presence). (`playTool.js`: `playModeTool`)
- **Keep the refusals.** In a headset, while the person types or drags (`busyReason`), while recording, Film or a sequence plays.
- **Stop puts the view back.** The tool snapshots camera, orbit target and selection at start and restores them after `exitPlay` (`viewBack`). (e2e `connector-play-107b`)
- **A press is a real player event.** It needs Play and goes through `fireHudButton` / `fireObjectClick` / `setHudValue(id, v, {shared})`, replicated triggers that count for everyone. Never write HUD state directly. (`playTool.js`: `pressGameTool`)
- **Refuse what a player could not press.** A text field, a disabled element, an element off the player's screen (`activeHudKeys` + `visibleScreen`), an object name that is not unique.

## Layouts and panels
- **Plan `arrange` before running it.** A bad name changes nothing, and a run-time refusal puts the earlier steps back. (`showLayout.js`: `arrangeAction`)
- **Capture before every layout change.** Back re-applies `captureLayout` (never stored) with `applyLayoutRecord`; focus mode and the minimized dock are not in the record and are restored separately. (e2e `connector-layout-107b`)
- **Ask before a layout apply closes unsaved Code tabs** (`askPerson('show-layout')`). (e2e `connector-show-panels`)
- **Popout and full screen need the person's click.** `window.open` / `requestFullscreen` refuse a non-gesture call: show a line with a button and answer `asked: true`.
- **Collapse an Inspector section through its header's `toggle`.** The stored `inspector:sec:<label>` key stays the person's; `scopeOf` keeps only sections inside `[data-inspector-pane]`, never Settings. (`inspectorSections.js`)

## Performance
- **A recording is a fact about one device.** `perfRecordTool.js` reaches `perf/recorder.js` and the IndexedDB rows only and never names `liveSink` / `liveWire` / `watchPeer`; vitest `perf107b` greps the module for them.
- **Count the person's notes, never quote them.** `during` is filtered to a safe token.
- **`keep` stores with `share: 'no'`.** Otherwise the `always` sweep shares the file.
- **Read slow frames with `slowFrameCount()`.** The report's `frames` parameter shadows the module ring. (`sceneBudget.js`)

## Files and scene versions
- **Refuse a find regex with a nested repeat.** It runs in the person's tab. (`filesCore.js`: `findQueryProblem`)
- **Restore always asks, and with others present it is the room proposal.** A local version load does not hold with a peer in the room: the re-sync brings the peer's objects back. Viewers and guests are refused. (`sceneTool.js`: `requestLoadPayload`; e2e `connector-files-107b`)

## Interface tree and show point
- **Read only under `ROOTS`.** Toasts (every consent card), modals and the top bar are never under a root; inside one, a dialog, toast, hidden or refused subtree is skipped whole. (`uiTree.js`: `readTree`)
- **Keep `refusedText` / `refusedEl` equal to show's refused names plus the ways to them** (sign-in, Settings > AI, `connect-claude-*` / `settings-*` ids). Secrets read "(hidden)"; code editor text is never read. (`uiTreeCore.js`)
- **Close the dock before a suite reads a sidebar panel.** A free-space rule hides the column, so it reads empty. (e2e `connector-ui-tree-108`)
- **`show {action: "point"}` takes only ids a read on this page issued**, re-checked at point time. No press, focus or scroll; refused under a modal and when Guide marks is off (`setPointGate`).
- **Keep the ring a `pointer-events: none` DOM overlay at `--z-chrome-top`, outside the canvas.** No recording or export then holds it.

## Hand-over to the person's Assistant
- **Never import aiState from hand-over code, statically or dynamically.** Either edge splits it out of its boot chunk; aiState registers its stores in `connectorStore`. `handoverCore.js` imports nothing. (`handover.js`)
- **No escalation.** Every tool call of the run goes through `dispatcher.innerCall` with the hand-over's own connection, so questions and refusals are the app's. Pin nothing tab-wide.
- **No loops.** `INNER_LEFT_OUT` tools are never offered and are refused if named.
- **One undo step, one run at a time.** The run holds one batch; tpAgent's per-call batches stand down while `holdsBatch()` is true. `start()` stays synchronous up to the provider call. Busy: the app's non-read calls during a run, and a hand-over while `aiBusy`.
- **Key a run, its reply and `reply: true` by connection.** Two unnamed apps share one name.
- **The run is a fresh transcript.** Never the person's chat. A provider failure says only its HTTP status.
- **No start while the tab is hidden.** The line with Stop is the consent surface. "This time" is never stored (a run spends credits); a "No" holds for the page, recorded at the press (`personAsk`: `onAnswer`); Undo shows only while the run's step tops the history. (e2e `connector-assistant-108`)

## Chat field and local models
- **Disable the assistant's field only for an agent chat.** A focused input that becomes disabled drops focus to `<body>` and typed keys reach the viewport; `submit()` / `runPrompt` refuse a second send instead. (`ChatAssistant.svelte`; e2e `ai-chat-focus`)
- **Never treat `delta.reasoning` / `reasoning_content` as content.** It feeds only the "Thinking" line. Calls a mismatched server parser left in text are recovered in `toolCallText.js`. (`client.js`: `turnUnusable`)
