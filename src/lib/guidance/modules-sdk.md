# modules-sdk: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## One source: MODULES.md
Files: `MODULES.md`, `scripts/sync-llms.cjs`, `static/llms-full.txt`
- `MODULES.md` is the one hand-written description of the module api: what each member is and how a module uses it.
- This file holds only rules for changing the SDK in core. It does not restate the api.
- `static/llms-full.txt` is generated from `MODULES.md` by `npm run sync-llms`. Never edit it by hand.
- The docs site page `module-sdk` mirrors `MODULES.md`.
- A new or changed api member is documented in `MODULES.md` in the same PR, and nowhere else by hand.
- The module SDK is implemented: extend it, do not fork it.

## Module SDK and installs
Files: `src/lib/moduleSDK.js`, `src/lib/userModules.js`
- `moduleSDK` is the module API. `userModules` handles zip / URL installs.

## Module node IO
Files: `src/lib/moduleNodeIO.js:21` (`moduleValueNodes`), `:24` (`moduleValueTypes`), `:29` (`moduleNodeInputs`), `src/lib/flowSockets.js:65` (`outputType`)
- `moduleNodeIO` imports nothing. Why: flowSockets, flowRuntime and moduleSDK all read it, and an edge from it to any of them closes a cycle back into `history`.
- It holds `moduleValueNodes` / `moduleValueTypes` / `moduleNodeInputs`, which let a module node output a value, fire a trigger and learn its own id. Without it module nodes are effect sinks only.
- `flowSockets.outputType` must not answer `'effect'` for an unknown (module) type. Why: an effect output may only reach an effect input, so a module value could be wired to nothing.
- An undeclared named input must not type as `'number'`. Why: that refuses an Object Selector (object -> number is not a coercion).
- The evaluator contract is the script-node one: a pure function of (data, time). Why: values are never sent, every peer derives them.

## Module toolboxes and cloudMount
Files: `src/lib/moduleToolboxes.js:44` (`openToolboxes`), `:123` (`buildToolboxItems`), `src/lib/cloudMount.js:17` (`cloudMount`), `src/lib/sdk/ui.js:63` (`registerToolbox`), `:20` (`registerMenu`)
- The api itself is described in `MODULES.md`, 'Toolboxes: a real UI surface (A5)'.
- `moduleToolboxes` and `cloudMount` are store-only leaves. `registerToolbox` puts a module toolbox on the shared `ToolboxWindow`.
- `cloudMount` is the `(el) => cleanup` action extracted from CloudSlot.svelte, core's shape for hosting UI it does not own. The module's plain DOM inherits dragWindow persistence, focusStack, the <=640px bottom sheet and the whole `.tbx-*` contract.
- `openToolboxes` holds open / closed state for sessionless toolboxes. MeshEditPopup / SculptToolbar are rendered by a consumer's own `{#if}` over state their session stores own, and are deliberately not moved onto it.
- `buildToolboxItems(list, open, surface)` is the one builder the sidebar's Modules section and the viewport menu share (the `buildObjectMenuItems` precedent). Keep the filter there, not in Sidebar's markup.
- An absent `sidebar` option means listed in the burger menu. Why: existing modules stay unchanged, and a row there is a standing claim on the app's own chrome.
- `openToolbox` must also dismiss the Modules manager, the one chrome that can cover a toolbox.

## Where the docs live
Files: `MODULES.md:1` (`# Writing modules`), `.gitignore:43` (`/docs/`)
- SDK authoring docs live on the public docs site (theprototype-docs: module-sdk.md and module-package.md). `MODULES.md` is committed in this repo.
- All planning docs live in the private cloud repo (`theprototype-app/cloud`, folder `plans/core/`, checked out locally at `../cloud` beside this checkout). Do not commit planning docs here.
- This repo's `/docs` is gitignored scratch space, with pointer READMEs inside.

## Script API: a member this build lacks is one typed error
Files: `src/lib/sandbox/scripts.js:602` (`missing`), `src/lib/scriptRuntime.js:108` (`API_NEWER`), `tests/unit/scriptApiNewer.test.js:1`
- The guest api's `missing(k)` throws `ScriptApiMissing`.
- `scriptRuntime` turns that into `API_NEWER` ("needs a newer version of the app"), not "not a function".
- `'name' in api` stays false, so a script can test `api.version` (now 3) or membership.
- Suite: vitest `scriptApiNewer`.

## An installed user module never updates itself
Files: `src/lib/moduleRequirements.js:110` (`classifyRequirements`), `tests/e2e/module-update-on-load.test.cjs`
- A scene asking for a newer module version than installed gets an Update offer in the load prompt (`classifyRequirements().outdated`, suite module-update-on-load).
- When a device report contradicts the tests, ask which module version the device ran before bisecting. Why: a device kept an old module across app versions and its old bug read as a new regression.

## A module counting on a stamp edge needs a first-sight rule
Files: `src/lib/flowRuntime.js:206` (`actionSeenAt`)
- Record when the node was first seen and treat older stamps as history (`actionSeenAt`'s rule, module-side). Why: a joiner seeds while the trigger log is empty; history lands later and the sweep banks a point per already-collected object.

## Do not document an API that does not exist
Files: `src/lib/sdk/ui.js:63` (`registerToolbox`)
- Before a JSDoc promise about a returned handle, grep for its consumer. Why: `registerToolbox` returned an id "to open/close it with" that nothing could open; `api.hud.rows` and moduleSDK's sidebar Modules section were promised the same way.

## A module's node-data write is one undo entry
Files: `src/lib/sdk/flow.js:202` (`setNodesData`)
- `api.flow.setNodeData` records one `flownodes` op:'data' entry (moduleId-attributed, before-values structuredClone'd, items may carry their own `graphId`); `setNodesData` one across graphs. Why: 60 `nodedata` messages (7.1 ms) left zero undo entries and Ctrl+Z undid the nodes' creation.
- The wire stays per-node `nodedata`. Data undo replays in reverse (a batch may write a node twice). A key absent before undoes to `{key: undefined}`: nodedata cannot delete keys.
- There is no batched wire type. Why: nothing carries multi-node data and undo correctness was the ask (measured: 60 nodes = 4.8 ms sync, 60 messages, all delivered).

## A module effect node pins its target's pose; two clocks
Files: `src/lib/gameState.js:226` (`roundCutoff`)
- The runtime re-seats an effect target's base every frame. An object that must move (a walking enemy) is named through a `target` object input on a value node.
- The two clocks (session ms against seconds of day) are described in `MODULES.md`, 'The game shell, per-player rows, and the graph (R3a)'. Do not add a third.

## A spawned copy is a transient clone with no flow nodes
Files: `src/lib/sdk/flow.js:1`, `src/lib/flowRuntime.js:567`
- Its uuid is minted by the initiator, it lives only while the sim runs, and a `nodetrigger` carries only `{id, t}`: per-copy state (health) cannot ride the trigger log.
- `api.spawn` does not exist, by design. A module authors core's `spawn` node (`MODULES.md`, 'The game shell, per-player rows, and the graph (R3a)').

## Where the module API lives: one file per namespace
Files: `src/lib/sdk/index.js:48` (`SDK_TABLE`), `src/lib/sdk/context.js:9` (`onDispose`), `src/lib/sdk/registries.js`, `src/lib/sdk/refs.js:7` (`export let` refs), `src/lib/moduleSDK.js:66` (`unloadModule`)
- `sdk/index.js`'s `SDK_TABLE` assembles a module's `register(api)` object from one file per namespace or method group (nodes, scene, player, net, ui, input, physics, feel, world, sound, view, flow, viewer, game, storage, behavior, quality, peerVars, possess, core, backends, audio, post, hud).
- Each slice is `sdkX(ctx) => ({...members})` over the per-module context (`sdk/context.js`: moduleId, name, `onDispose`, the shared bits).
- A new namespace is a new file plus one table row, never another block in a shared file.
- Shared state: `sdk/registries.js` holds the registries the host consumes and the teardown journal. `sdk/refs.js` holds the primed dynamic-import refs as live `export let`s; assign them only there.
- `moduleSDK.js` keeps the lifecycle (init / deactivate / enable) and the peer plumbing, and re-exports every name, so importers never change.
- Slices merge by property descriptor. Why: a getter such as `possessModes` must stay live.
- `src/modules/<id>/module.js` default-exports `{id, name, version, description, register(api)}`.

## Every register call records its disposal: the one lifecycle registry
Files: `src/lib/sdk/lifecycle.js`, `src/lib/sdk/context.js:9` (`onDispose`), `src/lib/sdk/own.js:107` (`onUnload`), `src/lib/sdk/moduleScope.js`, `tests/fixtures/sdkLifecycleFixtures.js`
- Every `register*` records its disposal in the same edit. There is one lifecycle registry (`sdk/lifecycle.js`, keyed by module id).
- A slice journals through `ctx.onDispose(undo, kind, {key?})`, which returns `release()`; a `key` makes a re-registration replace its entry. Or it uses `ctx.owned(kind, off)`: an `off` that also drops the entry.
- `unloadModule(id)` (also `deactivateModule`) replays the journal newest first. Core and user modules unload and reload live.
- Async registrations journal synchronously. Why: a disposer recorded inside an `import().then` lands in the next journal when an unload comes first.
- Every member declares `sdkX.surface = {member: 'registers'|'action'|'content'|'read'|'value'}`. A `registers` member needs a fixture in `tests/fixtures/sdkLifecycleFixtures.js`, or vitest `moduleLifecycle` fails. e2e `module-lifecycle` runs the browser-only fixtures plus the 3x leak test.
- `api.onUnload` / `timers` / `listen` / `own` are in `sdk/own.js`.
- Installed (zip / URL) modules get bare timers and window / document listeners tracked by `sdk/moduleScope.js` (a line-1 prologue plus stack attribution, adopted at registration).
- A core subsystem acting for a module uses `trackModuleResource(moduleId, kind, undo)`.

## The world api: replicated calls and deliberately local ones
Files: `src/lib/sdk/world.js`, `src/lib/sdk/physics.js`, `src/lib/sdk/view.js`, `src/lib/sdk/possess.js`, `src/lib/sdk/refs.js`
- The api itself is described in `MODULES.md`, 'Building in the shared scene (17-A)', 'Possess (K-D)' and 'Misc'.
- Camera and sound members (`flyTo`, `playSound`, `followCam`) stay local. Why: a peer's module must never move your camera.
- All world members are reached through primed dynamic imports (addObjects, joints, objectActions, pingAudio alongside inputRuntime, physics, possess, vrControls). Why: a static edge closes a cycle into history.

## Core game modules and loaded models
Files: `src/modules/`, `src/lib/charController.js:174` (`addWalkCarry`), `src/lib/sdk/models.js`, `src/lib/modelLoader.js:372` (`releaseModelsOf`), `src/lib/gltfLoader.js`, `src/lib/lodGroup.js:286` (`addLodRoot`)
- Five core game modules live in `src/modules/{escape,marble,minigolf,skyrun,targettoss}`. They follow the Towers pattern: core modules, dormant without their scene's marker, with templates in `scripts/templates/<slug>.cjs`.
- Moving platforms carry the walker through the `charController.addWalkCarry` seam.
- `api.loadModel` is `sdk/models.js` -> `modelLoader.js` (`MODULES.md`, 'Models: `api.loadModel` (1.20, roadmap 34 R7)').
- `gltfLoader.js` is the one loader: never `new GLTFLoader()` elsewhere.
- lodGroup `addLodRoot` / `removeLodRoot` draws a `userData.lod` block outside objectsGroup; `packLodGroupFor(url, rowKey)` is the pack path; teardown is `releaseModelsOf(moduleId)`.

## The base api surface
Files: `src/lib/sdk/nodes.js`, `src/lib/sdk/scene.js`, `src/lib/sdk/net.js`, `src/lib/sdk/ui.js`, `src/lib/sdk/input.js`, `src/lib/sdk/physics.js`
- The api itself is described in `MODULES.md`, 'API reference (v1)'.
- Physics mutations stay initiator-only: a module forwards inputs with `api.send` and the stepping peer applies them.
- Script nodes run arbitrary replicated code deterministically (a pure function of object / base / data / time). Never stream their outputs.

## Code-editable nodes, value nodes and pulses
Files: `src/lib/sdk/nodes.js:113` (`registerNodeDefs`), `src/lib/sdk/nodes.js:93` (`registerValueNode`), `src/lib/sdk/pointer.js:49` (`pointerRayNow`), `src/lib/sdk/ui.js:63` (`registerToolbox`)
- The api itself is described in `MODULES.md`, 'Flow nodes', 'Value nodes: your state into core nodes' and 'Firing your own events'.
- `registerNodeDefs` seeding stays absent-only in the replicated customNodeDefs store. Why: user edits must survive reloads.
- The local pulse is stated by the caller (`{replicate:false}`). Why: a module spells its scope its own way and `replicatesPulse` only knows `perPlayer`.
- The 5th `registerEffect` argument stays additive: a four-parameter effect is byte-unchanged.
- A `'text'` `NodeParam.kind` writes on commit (change / blur) and never on `input`. Why: a node edit replicates the whole node.

## pointerRay, the free cursor and click handler modes
Files: `src/lib/sdk/player.js:82` (`pointerRay`), `src/lib/sdk/pointer.js:49` (`pointerRayNow`), `src/lib/sdk/pointerSeam.js`, `src/lib/sdk/input.js`
- The api itself is described in `MODULES.md`, 'Pointer ray (190)', 'Free-cursor games (1.17)' and 'Interaction'.
- The VR ray comes from `vrControls.pointerHandRay` (handedness resolved). `pointerRay()` hands out a fresh instance per call.
- Absent `modes` on `registerClickHandler` means `['interact','play']`. Every module in the modules repo declares it.
- VR's trigger has no editor mode and still offers every handler.
- Listing a group (`registerListedGroup`) does not make it pickable. Groups registered as interactive or system are listed anyway, humanised.

## The game seams: framework stays in core, mechanics leave
Files: `src/lib/sdk/game.js`, `src/lib/sdk/peerVars.js:13` (`setMine`), `src/lib/sdk/flow.js`, `src/lib/sdk/hud.js`, `src/lib/moduleHudKinds.js`
- The api itself is described in `MODULES.md`, 'The game shell, per-player rows, and the graph (R3a)'.
- The line: a Game-category node stays core if it is shell (state, round, time, variables, per-player rows) and becomes a module if it encodes a mechanic's shape. Collectibles is a module; core's job is seams. `collectcount` was the one node in that group that knew a content shape, and it is gone.
- `api.peerVars` only ever writes the caller's row. Why: one writer per row is what makes per-player counting immune to the shared-add race.
- Selection members work on the set, never the sticky primary.
- `nodeValue` is how a module reads a core Latch's round-aware state. Do not reimplement it.
- `addNodes` is the recipe path verbatim: nodecreate / edgecreate per item, one `flownodes` undo entry, canonical handle-qualified edge ids.
- `registerDebugLine` and `registerAction` are both held in the `moduleHudKinds` leaf. Why: hudActions reaches the history family and moduleSDK may not import it. moduleSDK writes the leaf, hudActions reads it (the moduleToolboxes rule).
- The `trigger` on a module effect and value ctx is folded through the round rules in core (`moduleTriggerInfo` / `freshStamp`). A module stamps `perRound` and never does round arithmetic.
- `whilePlaying` works on any effect node, not only the Visibility node, with the restore-loop hand-back (manual visibility wins outside play). Do not reimplement it.

## Flow reads, change seams and node-data writes
Files: `src/lib/sdk/flow.js:14` (`freeRegion`), `src/lib/sdk/flow.js:202` (`setNodesData`), `src/lib/flowLayout.js`, `src/lib/coalesce.js`
- The api itself is described in `MODULES.md`, 'The game shell, per-player rows, and the graph (R3a)'.
- `api.flow.freeRegion` is the `flowLayout` leaf, the same rule `hudActions.addBinding` uses. Keep one copy.
- Every `onChange` (`flow`, `game`, `peerVars`) fires one call per frame through the `coalesce` leaf and is torn down with the module.
- Inter-module seam pattern (Dungeon Kit -> Dungeon Realms): share the scene. `userData.play` (data) plus a function record (`userData.kit`: generate / showFloor / clear / setMarkers / setGrounded) sit on the Kit's persistent scene-root group, never serialized, with no new SDK surface. A rule module renders what it plays with in its own group, and the generator publishes no markers itself.
- Known gaps: `api.teleportPlayer` is not there (a play-mode respawn cannot move the rig, and `flyTo` moves the editor camera), play-mode menus as module DOM, a live trigger count (`nodeValue` is about 6 Hz), and two clocks on the api.

## Storage, spawn, sound, haptics and announcements
Files: `src/lib/sdk/storage.js:25` (`tp:mod` key), `src/lib/sdk/player.js:54` (`setSpawn`), `src/lib/sdk/sound.js:73` (`announce`), `src/lib/sdk/feel.js:66` (`hapticPattern`)
- The api itself is described in `MODULES.md`, 'Storage (1.17)' and 'Game feel: sound, music, haptics, effects, banners (1.17, roadmap 30b)'.
- Storage stays JSON under `tp:mod:<moduleId>:<key>`. Why: modules that fall back to localStorage on an older core write the same key.

## Game shell pages, quality, LOD and the scene a module was left in
Files: `src/lib/sdk/game.js:106` (`addSetting`), `src/lib/sdk/quality.js:18` (`onChange`), `src/lib/sdk/view.js:51` (`vrPanel`), `src/lib/sdk/models.js`
- The api itself is described in `MODULES.md`, 'The game shell: pause menu, levels, per-game settings (1.18, roadmap 31 K3)', 'Performance: quality level, LOD, budgets (1.18, roadmap 31)' and 'Moving around in a game: locomotion, bounds, VR panels (1.18, roadmap 31)'.
- When a scene switch leaves a module behind, core scopes its levels, help, settings, Restart, music, spawn and play contract. `api.inScene()` covers only the module's own drawing and listening.

## User modules and the modules repo
Files: `MODULES.md`, `src/lib/userModules.js`
- User modules (zip / URL via the manager) must be self-contained: no imports.
- Optional and community modules live in the separate `theprototype-app/modules` monorepo (a sibling checkout): one folder per module plus a zip recipe.
- `flow-toolkit` there is the registerNodeDefs reference.
- `untangle` there is the game test flight: seed-deterministic solvable puzzles, a pointerRay drag, throttled drag previews with an authoritative move, and a lockstep win / level advance with no win message (same positions give the same result on every peer).
