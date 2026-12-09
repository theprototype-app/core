# ai-scene-tools: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Four tool modules for the game around a scene
Files: `src/lib/ai/hudTools.js:33` (`HUD_TOOL_NAMES`), `src/lib/ai/sceneSetupTools.js:24` (`SCENE_SETUP_TOOL_NAMES`), `src/lib/ai/worldTools.js:42` (`WORLD_TOOL_NAMES`), `src/lib/ai/runtimeTools.js:41` (`RUNTIME_TOOL_NAMES`)
- Four tool modules live in `lib/ai/`. Each exports `*_TOOL_NAMES` / `*_READ_TOOLS` / `*_AI_TOOLS` / `*_PROMPT` and one dispatcher that `tools.js` calls.
- `hudTools` holds create_hud, edit_hud, list_hud and hud_panel. The first screen added to an empty hud doc is the doc's only and active screen: no stray `main`.
- `sceneSetupTools`: set_sky, set_light and get_environment write one `environment` undo kind and are scene-wide, so they go through `confirmGate.gateScenewide`.
- place_spawn and set_play_camera write the `sceneplay` history kind.
- `startView` on scenePhysics is the opening view that a save writes as the payload camera. Autosave keeps the live view.
- set_play_camera: the old rule is that only `mode: "first"` exists and third, orbit and fixed answer `unavailable` with the node route. The schema now also lists third, side and top; a mode that cannot be applied still answers `unavailable` with the node route.
- `worldTools` holds assets search, place and prefab, terrain, scatter, water, particles, place_sound, set_music, patterns by name and update_mesh.
- A sound URL goes through `checkTextureUrl` and `readHttpsBytes` (lookTools), then an audio byte sniff and a decode, before it reaches the library.
- The `music` history kind registers lazily on the first set_music.
- `runtimeTools` holds inspect_runtime, validate_scene, logs and playtest.
- playtest runs only on an agent page. It is `connectorExcluded` in core and in `EXCLUDED_TOOLS` in the Worker; keep both.
- Undo checkpoints are on `undo_last`. A restore with people present asks the host.
- Agent contract 1.7.0 adds `status.logs`.
- Release proof: e2e `agent-level-proof`; eval set `tests/agent-eval`.

## Adding a read tool or a connector action
Files: `src/lib/agent/agentCore.js:23` (`READ_ONLY_TOOLS`), `src/lib/agentLogSummary.js:7` (`READ_ONLY`), `src/lib/ai/viewerGate.js:11` (`VIEWER_SAFE_TOOLS`), `src/lib/agent/toolFamilies.js:12` (`FAMILY_ACTIONS`), `src/lib/agent/toolMarks.js:13` (`TOOL_AUDIENCE`)
- Every new read must join three sets by hand: agentCore READ_ONLY_TOOLS, the agent log's READ_ONLY (named agentLogCore in old notes) and viewerGate VIEWER_SAFE_TOOLS.
- `src/lib/agent/toolFamilies.js` FAMILY_ACTIONS maps each tool to a connector family. It is the one table: the generator writes it into catalog.json and the package's CONNECTOR_FAMILIES reads it there.
- A tool's audience and permission tier are in `src/lib/agent/toolMarks.js`, generated as catalog `audience` / `permission`.
- Families of these modules: `hud`, `game_setup`, `effects`, `run`; set_look sky, light and environment; assets search, place and prefab.
- Regenerate `tools/agent/catalog.json` with `npm run catalog:agent`. Never hand-merge it.

## Pings and placement params
Files: `src/lib/pingCore.js:8` (`PING_LOG_TTL`), `src/lib/pingLog.js:15` (ping record), `src/lib/ai/placement.js:1` (placement params)
- Pings (`pingCore` / `pingLog`) carry an object-local `on`, are logged for 2 min and are throttled at 250 ms both ways.
- The sender of a ping is `conn.peer`.
- Placement params (`at`, `align`, `snap`, `face_user`) live in `ai/placement.js`.

## Arrange tools
Files: `src/lib/ai/geometryTools.js:2192` (`alignObjectsTool`), `src/lib/ai/archKinds.js:7` (`ARCH_KINDS`), `src/lib/ai/tools.js:744` (`rotationDeg` check), `tools/agent/src/messages.js:1` (legacy wire toolset)
- `align_objects {along, side, gap, spread, drop}` makes a row along a wall's uuid or a {from, to} line at any angle.
- `create_objects` takes 12 architecture kinds by name; they live in `ai/archKinds.js`, which is a leaf.
- `duplicate {array}` makes a live array.
- `update_objects rotationDeg` takes degrees. Degrees in the radians field are refused.
- Trap: `tools/agent/src/messages.js` (the legacy wire toolset) does not know the architecture names.
- Suite: e2e `agent-arrange-110`.

## Property paths: describe an object, set by path
Files: `src/lib/ai/propPaths/core.js:276` (`planWrites`), `src/lib/ai/propPaths/core.js:169` (`checkValue`), `src/lib/ai/propPaths/index.js:73` (`describeTarget`), `src/lib/ai/propPaths/areas/index.js:1` (area imports), `src/lib/ai/tools.js:1049` (lazy import)
- `list_scene {describe: uuid | name | "scene" | "joint:<id>", paths?}` answers every field of the target's Inspector areas as `{path, label, type, value, min, max, step, unit, options, nullable, readOnly, note}`.
- `update_objects {updates: [{uuid, set: {"light.angle": 30, "physics.lock.rx": true}}]}` writes them. A nested `{light: {angle: 30}}` is the same.
- `set` sits beside the old fields, so one call can move and set, in one undo step.
- In `src/lib/ai/propPaths/`, `core.js` is pure: the grammar, `checkValue`, `planWrites`, `readBack`, and the registry keyed `<target>:<id>`, so the scene's `physics` and an object's are two areas.
- `index.js` is the dispatcher, a lazy chunk that tools.js imports on the first describe or set.
- Target resolution: an object by uuid or exact name, "scene" gives null, "joint:<id>" gives the JointDef, and `registerTarget` overrides.
- The dispatcher makes one `write(target, patch keyed by field key, {kind})` per area.
- An error that starts with a path takes that path out of the answer's `set`. Other keys an area returns join the row.
- A `scenewide` area goes through `gateScenewide('update_objects', entry, ...)`, with confirmId and wait on the entry or copied from the top level.
- `areas/*.js` plus `areas/index.js` hold the areas, one import line per area. Why: that file is the merge surface.
- It is a fixed table, never a free walk. A path not in an area's own field list does not exist: no Settings, account or this-device preference is reachable.
- Every write is the Inspector's own setter. Why: it sends the same message as the hand edit, so an older peer applies it.
- Out of range is refused with the range, never clamped. Each bad path is refused alone while the rest apply.
- The answer's `set` is read back through the same fields.
- `describe` also answers `elsewhere` (geometry points to set_geometry, material to get_material, and so on).
- Suites: vitest `propPaths`; e2e `connector-prop-paths` (two tabs, one row per field: read, write, the peer sees it, undo_last, both back).
- Eval rows: crate-slide, soft-lamp-shadow, untag-ball, door-physics, click-through-door. The `run.mjs` matcher has `set` (a regex over the call's set paths) and `describe`.
- e2e on the Mac slot: Chromium needs `--disable-features=WebRtcHideLocalIpsWithMdns` (mDNS host candidates never resolve there) and a PEER_CONFIG server. The E2E_CHROMIUM_EXTRA_ARGS hook passes the flag; suites never hard-code it.

## Property paths: the object areas
Files: `src/lib/ai/propPaths/areas/object.js:1`, `src/lib/ai/propPaths/areas/light.js:6` (`recordLightChange`), `src/lib/ai/propPaths/areas/physics.js:1`, `src/lib/ai/propPaths/areas/decal.js:64` (`setDecalFor`), `src/lib/ai/propPaths/areas/script.js:1`
- `object`: name, visible, cast/receiveShadow (a group means every mesh inside), renderOrder, frustumCulled, clickThrough.
- `light`: LIGHT_PARAMS ranges, angle in degrees, shadow.mapSize, bias and softness. The write is lightStateOf, then sendLight, then recordLightChange.
- `physics`: one setPhysicsFor per update. lock.* merge into `freeze`. ccd is scene, on or off. Trimesh on a dynamic body is refused. A custom collider stays the person's drawing.
- `decal`: setDecalFor plus setDecalSize. The image is given by library name or hash and is pushed like the picker does.
- `tags`: list, tags.add, tags.remove.
- `layer`: by name; a new name makes the layer.
- `script`: an object's Script and behaviour nodes are read-only, and `<id>.file: null` unbinds. Binding is refused. Why: it pushes the Library file to every peer, and sharing a file stays the person's action.

## Property paths: the scene, joints and cameras
Files: `src/lib/ai/propPaths/areas/scene.js:35` (`play.moments`), `src/lib/ai/propPaths/areas/sceneFieldsCore.js:48` (field tables), `src/lib/ai/propPaths/areas/sceneGate.js:20` (`gateSceneUpdate`), `src/lib/ai/propPaths/areas/scenePhysicsHistory.js:38` (`scenepaths` kind), `src/lib/ai/tools.js:1657` (gate before `updateOne`)
- Reserved target `"scene"` has the areas `world` (Configure Scene > Physics) and `play` (its Play rows), in `areas/scene.js`.
- Reserved target `"joint:<id>"` has the area `joint`: axis, limits, motor, spring rest, stiffness and damping, rope length, contacts. Radians for a hinge, metres for a slider.
- A camera object's lens is the area `camera`: fov, orthoSize, near, far, aspect, guide, pip, and `fromView`.
- `joints` on an object is a list of read-only pointers.
- The pure tables are `areas/sceneFieldsCore.js`.
- A "scene" update asks first, like the sky. `areas/sceneGate.js gateSceneUpdate` runs in tools.js `update_objects` before `updateOne`, and it is the only host ask. A re-call is `{uuid: "scene", confirmId, wait}`.
- A scene write gets a lazy undo kind in `areas/scenePhysicsHistory.js` that restores only the touched keys, never someone else's later change. Old notes call it `scenephysics`; the code registers it as `scenepaths`, because `scenephysics` is the hand-edit kind and registerHistoryKind keeps only the last handler.
- `create_objects {kind: "camera"}` makes a camera; `delete_objects {uuids: ["joint:<id>"]}` deletes a joint.
- `play.moments` (about the published game) is listed read-only and is never written.
- Suites: vitest `sceneFieldsCore`; e2e `connector-props-scene` (section 5 is a v1.84.0 peer and needs `OLD_APP_URL`).

## History stamps and the one sentence builder
Files: `src/lib/history.js:626` (`recordEntry`), `src/lib/history.js:587` (`authorOfLabel`), `src/lib/historyWords.js:103` (`describeStep`), `src/lib/ai/historyTool.js:150` (`doPress`), `src/lib/ai/sceneSetupHistory.js:91` (`handSeal`)
- The parts: `history.js` stamps, `historyWords.js` is pure, `ai/historyTool.js` is lazy, `ai/sceneSetupHistory.js` holds the hand seals.
- Every top-level undo step gets `id` ('h' + n), `at` and `by` in `recordEntry`. Batch members and folded entries never get them.
- `by` comes from `authorOfLabel`: a batch label "X: ..." gives X, "AI..." gives the assistant, anything else gives 'you'.
- An undone step gets `undoneAt`.
- All of this is local only: nothing new on the wire, and Undo stays per tab.
- `describeStep` is the one sentence builder ("moved Crate", "renamed Box to Door", "changed the scene physics (gravity)").

## undo_last: preview, history and pressing the person's Undo
Files: `src/lib/ai/historyTool.js:26` (`UNDO_KIND`), `src/lib/historyWords.js:206` (`stepConflicts`), `src/lib/ai/showGrants.js:29` (`GRANT_KINDS`), `src/components/menu/settings/AssistantViewSettings.svelte:64` ("Press my Undo and Redo")
- `undo_last` has four more arguments and there is no new tool: `preview` (what Claude's own undo would take back, nothing changes), `history` (the person's stack in words, newest first, with ids), `press: undo|redo` with `count`, or `to: <id>` (undo back to here).
- A press is the person's own Ctrl+Z, so it is its own first-use kind `'undo'` (showGrants GRANT_KINDS; Settings > Privacy row "Press my Undo and Redo"). `show`'s combined question never grants it.
- Linear only: steps come off the top in order, never one old step out of order.
- The conflict rule (`stepConflicts`): a step whose objects another peer changed since is refused before the question is shown, naming the object and who ("Crate (Ana moved it)"), and nothing changes.
- The conflict check reads the `peerFacts` activity log and compares its `at` with the step's `at`. Redo uses max(at, undoneAt).
- `doPress` plans again and checks that each step is still on top and actually left the stack.
- Suites: unit `history107b`, e2e `connector-history-107b` (two tabs; the proof row is that Undo over Ana's later move is refused and changes nothing).

## wait_for_edit says who changed what
Files: `src/lib/agent/agentCore.js:482` (`changesSince`), `src/lib/historyWords.js:234` (`changesSince`), `src/lib/peerFacts.js:61` (`name: 'renamed'`)
- `wait_for_edit {since}` answers at once with `changes` [{by, what, object}] when something changed since.
- A woken wait carries `by` / `what` / `changes` (`agentCore.changesSince`). This agent's own steps are left out.
- `peerFacts` logs a `name` message as 'renamed'.

## Hand edits of the environment and scene physics get one step
Files: `src/lib/ai/sceneSetupHistory.js:80` (`HAND_SEAL_MS`), `src/lib/environment.js:603` (`watchEnvironmentWrites`), `src/lib/history.js:605` (`onHistoryRecord`), `src/lib/ai/sceneSetupHistory.js:17` (`setScenePhysicsKeys`), `src/lib/objectActions.js:1214` (`renameObject`)
- `watchEnvironmentWrites` / `watchScenePhysicsWrites` fire on every local replicated write.
- `handSeal` keeps the before-state and seals 400 ms after the last write, so a slider scrub is one step.
- `handSeal` skips while history applies and stands down while a batch is open. Why: a tool's own step covers it.
- When a module that records its own step records (environment and look recorders, sceneplay, simonload, levels, layertable), the pending hand part is recorded under it (`onHistoryRecord`).
- A physics step restores only the top-level keys it changed (`setScenePhysicsKeys`, no nested merge). Why: a peer's edit of another key survives.
- The Inspector's name field goes through `renameObject` (a props step), not a raw write plus a `name` send.

## Data first: the narrow answer and the `changed` block (one shared file)
Files: `src/lib/agent/narrowAnswer.js:60` (`narrowAnswer`), `src/lib/agent/narrowAnswer.js:280` (`changedFrom`), `src/lib/agent/narrowAnswer.js:323` (`changedBlock`), `src/lib/agent/narrowAnswer.js:361` (`mergeChanged`), `src/lib/agent/narrowAnswer.js:34` (`CHANGED_WHAT`)
- The AI checks its work in numbers and takes a picture only when the look matters. This adds no new tool name, message, history kind or build file.
- `src/lib/agent/narrowAnswer.js` is the one shared file for these answers: it is pure and imports nothing, and every tool that answers in the narrow shape imports it.
- `narrowAnswer(rows, {from | next, limit, summary, item, items})` gives `{count, summary, items, more, next}`: 20 items by default, at most 100. `items: false` gives the summary alone (the unfiltered question on a big thing).
- The `changed` block has three builders: `changedFrom(before, after, {hints, otherwise})` from two snapshots, `changedBlock({objects, counts, bounds})` for a tool's own block, and `mergeChanged(own, measured)`.
- In `mergeChanged` the tool's counts and box win over the measured ones. Why: edit_mesh counts faces, a snapshot counts triangles.
- `mergeChanged` keeps a tool's own `changed` record that is not an object list (duplicate {array}: `array`, `copiesDrawn`) beside the dispatcher's measured block.
- Shape of the block: `{say, objects [{uuid, name, what, bounds {before, after}, size, position, turnedDeg, counts, color, renamed, parent}], counts, bounds, added, removed, more}`, with 10 objects and then `more`.
- Boxes are world `{min, max}` in metres; list_scene's `[[min], [max]]` form is read too. `what` is a value from `CHANGED_WHAT`.
- Suite: vitest `narrowAnswer110`.

## The dispatcher measures `changed`, not each tool
Files: `src/lib/ai/changedProbe.js:21` (`NO_CHANGED`), `src/lib/ai/changedProbe.js:343` (`lastChange`), `src/lib/ai/tools.js:1512` (`runAiTool`), `src/lib/ai/tools.js:1556` (`dispatchAiTool`), `src/lib/agent/agentCore.js:23` (`READ_ONLY_TOOLS`)
- The measuring lives in `ai/changedProbe.js`; in tools.js `runAiTool` wraps the switch, which is `dispatchAiTool`. A tool does not measure its own change.
- `beginChanged` snapshots every object the arguments name (any string that is a uuid or an exact name, to depth 5) and the scene's uuid set.
- `endChanged` reads them again, plus the new trees (one row per new root), the gone trees (read off the detached object: its last world matrix stands) and the objects the answer names.
- A snapshot is world pose, world box and a sum over the vertex positions (plus the index order), so a moved vertex with the same counts and box still reads as "reshaped".
- Over 200k vertices or past 64 objects the snapshot falls back to the cached box and the geometry's version.
- `NO_CHANGED` lists the read tools; a unit test holds it to agentCore's `READ_ONLY_TOOLS`.
- An object under a running flow is read at its authored pose (`animatedBaseOf`, the same rule as list_scene). Why: otherwise every call "moved" a spinner.
- Call `group.updateMatrixWorld()` before the first read. Why: an object deleted before it was ever drawn has a stale world matrix.
- An answer of `updated: [{uuid, ok}]` with no visible difference is reported as "edited" (the `otherwise` option), never silence.
- A failed call gets a block only when something did change. A question (`needsConfirm`) gets none.
- The probe is in try / catch on both sides: it never costs a call its answer.
- `undo_last {preview}` carries `changed {preview: true, say: "if undone: ..."}`, built from the kept sides of that caller's last 32 calls. The calls are matched to `wouldUndo` by tool name, newest first, and the block is left out when they do not line up.
- A real undo forgets the kept calls it took back.
- Suite: vitest `changedProbe110`.

## `probe {relate}` and `probe {measure}`
Files: `src/lib/ai/relateCore.js:343` (`relateScene`), `src/lib/ai/relateCore.js:398` (`measureScene`), `src/lib/ai/relateCore.js:115` (`namedPoint`), `src/lib/ai/probeTools.js:116` (`relate` branch)
- `ai/relateCore.js` is pure three; probeTools hands it the group and the ground.
- A thing is a uuid or name, a point, a named point such as `"uuid:top"` or `"uuid:bottom-front-left"` (words: center, top, bottom, front, back, left, right, origin), or `"ground"` (only as relate's last thing).
- An object stands for its box: its own turned box for the direction words and `gapInB`, its world box for `gap`.
- A round primitive (Cylinder, Cone, Capsule, Sphere, Torus, Circle, Ring, still unedited) is read by its true outline. Why: by its box corner a lamp beside a turned wall reads as overlapping.
- Overlap is the separating axis test on the turned boxes. Why: the world boxes of a turned wall and a lamp beside it do overlap.
- Front is the object's own +Z and right is its own +X ("your right as you face its front", the same as edit_mesh's `DIRECTION_WORDS`); top is the own axis nearest to up.
- `side` names the own axis, so a model that faces another way can still be read.
- Up, on and under are the world's, not the object's.
- More than two things: each is related to the last one, plus the row they make (straight, even, spacing, `angleToB`, `sameGap`), in the narrow shape.
- `measure` with two things gives distance / delta / pitch / yaw (two objects also give gap, clearance, `turnDeg`); with three it gives the angle at the middle one; with one object it gives its size and named points.
- Suite: vitest `probeRelate110`.

## `edit_mesh {summary: true}` and narrow `ops: []` previews
Files: `src/lib/ai/meshFactsCore.js:43` (`meshFacts`), `src/lib/ai/geometryTools.js:1545` (`editMeshTool`), `src/lib/ai/geometryTools.js:1390` (`meshFacts` call)
- `edit_mesh {summary: true}` comes from `ai/meshFactsCore.js`, a pure core over faceEdit's `facePartitionOf`. It answers in the narrow shape with no items.
- The summary holds: counts, quads / triangles / n-gons, size, area, faces by direction, closed edge loops and face rings as named sets (with where each lies), open borders, loose vertices, sharp edges, pieces, symmetry, parts by slot name, shading, and primitive or hand-edited.
- A loose vertex is a border vertex inside another border edge: the face beside it was not cut.
- Symmetry checks vertices and face centres. Why: a box without its top is not symmetric top to bottom.
- An edge is a border of a face, never a triangle diagonal.
- The hook in `editMeshTool` is three lines on purpose: keep it that small, the function is shared with other work.
- edit_mesh `ops: []` previews are narrow: `faces` and `vertices` are each a `narrowAnswer` object (`{items, count, ...}`: count, summary, 20 items, limit up to 100, `from`; `next` / `more`), not arrays. A caller that reads them as arrays breaks.
- The faces summary is triangles, `facing` per axis direction, the box of the centres, and `slots` on a slot list. The vertices summary is the box.
- `PREVIEW_MAX` and `truncated` no longer exist: do not bring them back.
- `from` / `limit` are the same two listed fields the mesh selection words use (identical lines, so the listing union lists them once); the `picked` summary rides beside.
- One owner for the preview shape: do not give it a second form elsewhere.
- Suite: vitest `meshFacts110`.

## Screenshot picture fallbacks: wireframe, ortho, dims, selection, only
Files: `src/lib/agent/screenshotCore.js:343` (`planExtras`), `src/lib/agent/screenshot.js:450` (`takeScreenshot`), `src/lib/agent/screenshot.js:300` (`hideHelpers`), `src/lib/connector/dispatcher.js:81` (`shading`), `tools/agent/src/mcpServer.js:398` (screenshot options)
- `screenshot {shading: "wireframe", projection: "ortho", dims, selection, only}` is planned by `screenshotCore.planExtras` and drawn in screenshot.js.
- Wireframe sets `scene.overrideMaterial` for the one frame (the viewMode rule), with the shadow catcher hidden.
- Ortho is an OrthographicCamera at the same pose, as wide at the target as the lens was.
- dims and selection are drawn on the finished 2D canvas and also answered as data (`lastShot.dims`, `.selection`).
- selection is this tab's `selectedObjects`, plus what other people hold (`lockedObjects`), plus the Edit Mesh pick overlays (`hideHelpers {keep}`).
- only uses `isolate()`, which hides the rest of objectsGroup for the frame.
- Two callers pass the options and both must be updated together: the connector's `dispatcher.js` (its own schema) and the agent package's `mcpServer.js`.
- `create_objects {kind: "measurement", points}` makes the Measure tool's own kept item (`measureItems.createMeasurement`, loaded lazily like decals).
- Suite: vitest `shotFallbacks110`.

## Screenshot `compare: "undo"` and `words: true`
Files: `src/lib/ai/changedProbe.js:343` (`lastChange`), `src/lib/agent/tpAgent.js:759` (`takeScreenshot(o, { uvPicture, lastChange })`), `src/lib/agent/screenshotCore.js:365` (`frameSpot`), `tools/agent/src/mcpServer.js:398` (words branch)
- `screenshot {compare: "undo"}` shows the newest call any AI made in this tab that undo_last would take back: `changedProbe.lastChange` reads the kept `changed` snapshots, newest by `at`, and an undo forgets it.
- Each changed object's world box is drawn dashed amber for before and green for now. The frame is set on those boxes (view focus, margin 1.6) unless a subject is given. `lastShot.compare` answers the boxes.
- `lastChange` is handed to the screenshot by tpAgent (the same way as the UV picture), so screenshot.js imports nothing new. Why: a dynamic import there split a chunk (+1 build file).
- `screenshot {words: true}` sends no picture out of the tab: the connector dispatcher and the bridge's mcpServer return text only.
- `words.rows` holds name, uuid, share %, where (`frameSpot`: top left to centre), distance, biggest first, 12 rows at most.
- The frame is still rendered for words (the camera plan is shared); only the bytes stay home.

## Tool listing budget and the data-first wording
Files: `tools/agent/src/mcpServer.js:43` (bridge instructions), `tests/e2e/agent-data-eyes-110.test.cjs:1`, `tests/e2e/agent-data-eyes-2-110.test.cjs:1`
- The listing is on a byte budget: the data-first fields cost +594 B against an allowance of 600, and the follow-up rows cost -2 B (they may add none).
- Listed fields carry no text; the full description carries it (what_can_you_do).
- The line "Take a screenshot after each change" is off every edit tool. The one data-first line on `screenshot` names `changed`.
- The local bridge's instructions do not say "use screenshot to look at the result": an edit is checked by the answer's changed block, and a picture is taken when the look matters.
- `status()` carries `dataNote` when a person's selection or ping names an object, as where_are_users does.
- Suites: vitest `dataEyes2110`; e2e `agent-data-eyes-110` (requests 3, 4, 7 and "10 cm taller" through the agent package, each question one data call) and `agent-data-eyes-2-110`.

## A re-read of the scene costs what changed: `list_scene {since}`
Files: `src/lib/ai/sceneSince.js:86` (`sinceAnswer`), `src/lib/ai/sceneSince.js:75` (`keepRead`), `src/lib/ai/sceneSince.js:147` (`noteRepeat`), `src/lib/ai/tools.js:1404` (`SINCE_CAP`)
- `ai/sceneSince.js` is a leaf module; tools.js `list_scene` and `runAiTool` call it. Why it exists: local agents call list_scene again after every step, after a context compaction and sometimes in a loop.
- The plain list_scene answer carries `since`, a token per caller (`opts.owner ?? opts.by`). The last 3 reads are kept, and an unchanged scene keeps its token.
- `list_scene {since}` answers `{added, changed, removed [{uuid, name}], count, since}`, or `{unchanged: 'nothing changed since that read', since, count}`.
- Added and changed rows are whole, written as the plain read writes them, and read uncapped up to `SINCE_CAP` 2000.
- A forgotten token, or another caller's token, answers the whole scene with a `note`, never an error.
- `since` together with a filter or a page is an error.
- The dispatcher notes an identical list_scene call whose answer is identical (`repeat: 'same answer as your identical read N calls ago: ...'`, where N counts this caller's tool calls). It never refuses one.
- This is an existing tool with a new field (tier free); the listing cost is +98 B.
- Suites: vitest `sceneSince`; e2e `agent-list-since` (through the agent package).

## `list_scene {near}` around an object
Files: `src/lib/ai/tools.js:437` (`nearObject`), `src/lib/ai/sceneFilter.js:48` (`near.box`)
- `list_scene {near: {object, radius (default 0.5), by}}` lists what is around an object (uuid or exact name), measured by the gap between world boxes.
- `by` defaults to `touches` in this form; origin / inside keep their meaning.
- The object itself, its parts and its parents are left out, and every row carries `gap` in metres.
- `sceneFilter` takes the resolved box (`near.box` + `near.self`); tools.js `nearObject` resolves it. Why: the predicate stays pure.
- A `near` that is neither form is refused. Do not ignore it silently.

## `check_shapes`: what looks wrong, worst first
Files: `src/lib/ai/loftTools.js:65` (`check_shapes`), `src/lib/loft/sceneCheckCore.js:109` (`rankScene`), `tests/unit/sceneCheck110.test.js:1`
- `check_shapes {rank, limit, from}` (connector form: `edit_shape {action: "check", rank}`) runs a pure sceneCheck core.
- Findings are floating, sunk, intersecting (mesh-confirmed) and off-scale, on world AABBs. A turned object reads bigger, and an open plane never confirms an overlap.
- One repair per thing per pass.
- Each finding has a `fix` and the answer has `fixAll` (the field once named `fix` for the whole list is `fixAll`); each is one update_objects call.
- No uuids means the whole scene, with camera markers left out.
- Suite: e2e `agent-scene-check-110`.

## Small AI tool rules (vector shapes, flows, waiting, radians)
Files: `src/lib/ai/geometryTools.js:201` (`fill2`), `src/lib/ai/geometryTools.js:2332` (boolean on vector shapes), `src/lib/ai/flowTools.js:324` (edges-only call), `src/lib/ai/tools.js:640` (radians warning), `src/lib/agent/agentCore.js:259` (own last edit)
- Closed vector paths draw no stroke by default.
- set_geometry takes fill / fill2 / stroke.
- boolean_objects on two vector shapes is a Shape op.
- create_flow_nodes takes an edges-only call.
- wait_for_edit ignores the agent's own last edit.
- A radians field past a full turn warns.
- Suite: e2e `agent-defects-110`.

## `status().peers[]` carries each person's selection and last ping
Files: `src/lib/agent/contract.js:113` (`selectionMore`, `lastPing`), `src/lib/agent/agentCore.js:455`, `tests/e2e/agent-context-110.test.cjs`
- `status().peers[]` gives per person `selection` (at most 20 + `selectionMore`) and `lastPing` {id, at, secondsAgo, position, object}. It is read-only from the lock table and the ping log: no wire change.
- Limit (open ruling): in "Lock while selected" the person's selection is their lock, so an agent's edit of "these five" is skipped until they let go. Suite: e2e `agent-context-110`.
