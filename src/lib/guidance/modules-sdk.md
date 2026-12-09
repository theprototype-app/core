# modules-sdk: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Module SDK and installs
Files: `src/lib/moduleSDK.js`, `src/lib/userModules.js`
- `moduleSDK` is the module API. `userModules` handles zip / URL installs.

## Module node IO
Files: `src/lib/moduleNodeIO.js:21` (`moduleValueNodes`), `:24` (`moduleValueTypes`), `:29` (`moduleNodeInputs`), `src/lib/flowSockets.js:65` (`outputType`)
- `moduleNodeIO` imports nothing. Why: flowSockets, flowRuntime and moduleSDK all read it, and an edge from it to any of them closes a cycle back into `history`.
- It holds `moduleValueNodes` / `moduleValueTypes` / `moduleNodeInputs`, which let a module node output a value, fire a trigger and learn its own id (module state -> core HUD). Without it module nodes are effect sinks only.
- `flowSockets.outputType` must not answer `'effect'` for an unknown (module) type. Why: an effect output may only reach an effect input, so a module value could be wired to nothing.
- An undeclared named input must not type as `'number'`. Why: that refuses an Object Selector (object -> number is not a coercion).
- The evaluator contract is the script-node one: a pure function of (data, time). Why: values are never sent, every peer derives them.

## Module toolboxes and cloudMount
Files: `src/lib/moduleToolboxes.js:44` (`openToolboxes`), `:123` (`buildToolboxItems`), `src/lib/cloudMount.js:17` (`cloudMount`), `src/lib/sdk/ui.js:63` (`registerToolbox`), `:20` (`registerMenu`)
- `moduleToolboxes` and `cloudMount` are store-only leaves. `api.registerToolbox` puts a module toolbox on the shared `ToolboxWindow`.
- `cloudMount` is the `(el) => cleanup` action extracted from CloudSlot.svelte, core's shape for hosting UI it does not own. A module writes plain DOM and inherits dragWindow persistence, focusStack, the <=640px bottom sheet and the whole `.tbx-*` contract.
- `openToolboxes` holds open / closed state for sessionless toolboxes. MeshEditPopup / SculptToolbar are rendered by a consumer's own `{#if}` over state their session stores own, and are deliberately not moved onto it.
- `buildToolboxItems(list, open, surface)` is the one builder the sidebar's Modules section and the viewport menu share (the `buildObjectMenuItems` precedent). Keep the filter there, not in Sidebar's markup.
- `sidebar: false` keeps a toolbox's viewport-menu row and drops the permanent burger-menu one (for a toolbox that belongs to a workflow, such as the collectible manager). Why: the burger menu is the app's own chrome and a row there is a standing claim on it. Absent = listed, so existing modules are unchanged.
- A toolbox is local, and hidden in Play mode unless it passes `playMode: true`.
- `api.openToolbox` / `closeToolbox` / `toggleToolbox` take the id `registerToolbox` returns.
- `openToolbox` also dismisses the Modules manager, the one chrome that can cover a toolbox. Pair it with `registerMenu`, which renders a button on the module's own card.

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
- `api.flow.setNodeData` records one `flownodes` op:'data' entry (moduleId-attributed, before-values structuredClone'd); `setNodesData` one across graphs. Why: 60 `nodedata` messages (7.1 ms) left zero undo entries and Ctrl+Z undid the nodes' creation.
- The wire stays per-node `nodedata`. Data undo replays in reverse (a batch may write a node twice). A key absent before undoes to `{key: undefined}`: nodedata cannot delete keys.

## A module effect node pins its target's pose; two clocks
Files: `src/lib/gameState.js:226` (`roundCutoff`)
- The runtime re-seats an effect target's base every frame. An object that must move (a walking enemy) is named through a `target` object input on a value node.
- `api.game.roundCutoff()`/`startedAt` are session ms; `api.now()` and trigger stamps are seconds of day. `nodeValue` republishes at about 6 Hz.

## A spawned copy is a transient clone with no flow nodes
Files: `src/lib/sdk/flow.js:1`, `src/lib/flowRuntime.js:567`
- Its uuid is minted by the initiator, it lives only while the sim runs, and a `nodetrigger` carries only `{id, t}`: per-copy state (health) cannot ride the trigger log. Enemies with state are pre-placed.
- A module can author and pulse core's `spawn` node via `api.flow.addNodes` + `fireNodeTrigger`.

## Where the module API lives: one file per namespace
Files: `src/lib/sdk/index.js:48` (`SDK_TABLE`), `src/lib/sdk/context.js:9` (`onDispose`), `src/lib/sdk/registries.js`, `src/lib/sdk/refs.js:7` (`export let` refs), `src/lib/moduleSDK.js:66` (`unloadModule`)
- The module SDK is implemented: extend it, do not fork it.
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
- The world api lets modules build shared content without reaching into app internals.
- Replicated: `create(cmd, {at})` -> Promise<uuid[]> (the replicated `/create`), `moveObject(uuid, {pos,rot,scale})`, `physics.set(uuid, patch)` (setPhysicsFor), `physics.createJoint(kind, a, b, axis, motor)`, `fireObjectClick(uuid)` (a replicated nodetrigger).
- Reads: `physics.running()`, `isPlaying()`, `peerIds()`.
- Deliberately local: `flyTo(pos, lookAt)`, `playSound(sound, pos)`, `followCam(uuid)` / `stopFollowCam()`. Why: a peer's module must never move your camera.
- VR: `isVR()`, `vrHand('left'|'right')`, `haptic(intensity, ms, hand?)`, `possess(uuid, {camera:'first', eyeHeight, mouseLook})` and the `possessModes` capability probe.
- All of these are reached through primed dynamic imports (addObjects, joints, objectActions, pingAudio alongside inputRuntime, physics, possess, vrControls). Why: a static edge closes a cycle into history.

## Core game modules and loaded models
Files: `src/modules/`, `src/lib/charController.js:174` (`addWalkCarry`), `src/lib/sdk/models.js`, `src/lib/modelLoader.js:372` (`releaseModelsOf`), `src/lib/gltfLoader.js`, `src/lib/lodGroup.js:286` (`addLodRoot`)
- Five core game modules live in `src/modules/{escape,marble,minigolf,skyrun,targettoss}`. They follow the Towers pattern: core modules, dormant without their scene's marker, with templates in `scripts/templates/<slug>.cjs`.
- Moving platforms carry the walker through the `charController.addWalkCarry` seam.
- `api.loadModel(url, opts)` (`sdk/models.js` -> `modelLoader.js`) returns a handle (see MODULES.md).
- `gltfLoader.js` is the one loader: never `new GLTFLoader()` elsewhere.
- lodGroup `addLodRoot` / `removeLodRoot` draws a `userData.lod` block outside objectsGroup; `packLodGroupFor(url, rowKey)` is the pack path; teardown is `releaseModelsOf(moduleId)`.

## The base api surface
Files: `src/lib/sdk/nodes.js`, `src/lib/sdk/scene.js`, `src/lib/sdk/net.js`, `src/lib/sdk/ui.js`, `src/lib/sdk/input.js`, `src/lib/sdk/physics.js`
- Registrations: registerNodeGroup (with custom components), registerEffect (base-managed, per frame), registerPrimitive (replicated `/create`), registerClickHandler (desktop and VR), registerInteractiveGroup (scene-root click targets), registerFrameTask, registerStateSync (the late-joiner handshake), registerMenu (manager card buttons), registerVRMenuEntry.
- Messages: send / onMessage, namespaced `{type:'module', moduleId}`.
- Values: scene, objectsGroup, peerId, toast, now, THREE, assetUrl, selectedUuid.
- Input: registerBindings (listed in Settings > Shortcuts), `input()` per-frame snapshot `{codes, axes, vrButtons}`, onInput down / up events, claimInput / releaseInput (`'keys'` or `'locomotion'` pause the host's own consumers).
- Physics: `api.physics.{isInitiator, applyImpulse, setJointMotor, joints()}`. Mutations are initiator-only: forward inputs with `api.send` and let the stepping peer apply them. The car module is the worked recipe (pong's paddle pattern).
- possess / releasePossess: a tank-controls drive plus a follow camera. Possessing is selecting.
- A module kind that must agree across peers derives from the replicated object name, never from locally set userData (essentials and car do this).
- Script nodes run arbitrary replicated code deterministically (a pure function of object / base / data / time). Never stream their outputs.

## Code-editable nodes, value nodes and pulses
Files: `src/lib/sdk/nodes.js:113` (`registerNodeDefs`), `src/lib/sdk/nodes.js:93` (`registerValueNode`), `src/lib/sdk/pointer.js:49` (`pointerRayNow`), `src/lib/sdk/ui.js:63` (`registerToolbox`)
- `registerNodeDefs(defs)` ships code-editable nodes: each `{key, name, params, code}` lands in the replicated customNodeDefs store as `mod-<moduleId>-<key>` and is editable in the NodeDesigner. Seeding is absent-only, so user edits survive reloads.
- `registerValueNode(type, fn, {vtype, inputs})` is a node that outputs a value, so module state can drive core nodes (a score into HUD Text, a level into Map Range).
- `fn` must be a pure function of (data, time, {id, graphId}), the script-node rule. Why: values are never sent, every peer evaluates the node itself, and reading unreplicated local state desyncs every downstream consumer with no error anywhere.
- `fireNodeTrigger(type, match?)` pulses your own event nodes and is replicated like `fireObjectClick`. Call it on one peer, or a Counter counts it once per peer.
- `fireNodeTrigger(type, match, {replicate:false})` is the per-player local pulse. The caller states it. Why: a module spells its scope its own way and `replicatesPulse` only knows `perPlayer`.
- `registerEffect` has an additive 5th argument `{id, graphId}` (a four-parameter effect is byte-unchanged) and an optional `{inputs}`. Declare your node's typed named inputs. Why: otherwise every handle reads as `'number'`, which refuses an Object Selector wire and renders no target socket at all.
- `registerToolbox({id, title, mount, playMode?, shortcut?})` is a real UI surface over ToolboxWindow (see "Module toolboxes and cloudMount" above).
- `NodeParam.kind` also takes `'text'`, which writes on commit (change / blur) and never on `input`. Why: a node edit replicates the whole node.

## pointerRay, the free cursor and click handler modes
Files: `src/lib/sdk/player.js:82` (`pointerRay`), `src/lib/sdk/pointer.js:49` (`pointerRayNow`), `src/lib/sdk/pointerSeam.js`, `src/lib/sdk/input.js`
- `pointerRay()` returns a world-space THREE.Raycaster for wherever the user points: desktop mouse NDC, or the VR pointer hand via `vrControls.pointerHandRay` (handedness resolved). It is a fresh instance per call and null before the first pointer event.
- In play under a pointer lock it is the crosshair ray; in a free-cursor game it is the cursor's ray. A board, puzzle or instrument module asks for the free cursor by publishing `userData.play.cursor = 'free'` on its scene-root group.
- The drag recipe: click to pick, follow `pointerRay()` in a frame task, click to drop.
- `api.registerClickHandler(fn, {modes})`: `modes` is a subset of `['edit','interact','play']`, and absent means `['interact','play']`. A game piece is quiet in Edit (an Edit click selects it); an editor tool passes `{modes:['edit']}`. Every module in the modules repo declares it.
- VR's trigger has no editor mode and still offers every handler.
- Click handlers get `{source: 'click' | 'sweep', mode}`; `registerClickHandler(fn, {sweep: false})` opts out of the VR sweep.
- `api.editorMode()` -> 'edit' | 'interact' is local and read-only. A module whose own pointer listeners run outside core's click routing (untangle's window-capture drag) stands down while it reads 'edit' and nothing is playing, so an Edit click selects its content.
- `api.registerListedGroup(name, {label, icon?})` names a scene-root group's row in the object list's Module content section. Groups registered as interactive or system are listed anyway, humanised. Listing does not make a group pickable: register it as interactive for that.

## The game seams: framework stays in core, mechanics leave
Files: `src/lib/sdk/game.js`, `src/lib/sdk/peerVars.js:13` (`setMine`), `src/lib/sdk/flow.js`, `src/lib/sdk/hud.js`, `src/lib/moduleHudKinds.js`
- The line: a Game-category node stays core if it is shell (state, round, time, variables, per-player rows) and becomes a module if it encodes a mechanic's shape. Collectibles is a module; core's job is seams. `collectcount` was the one node in that group that knew a content shape, and it is gone.
- `api.game.{roundCutoff, roundUnderway, playActive, getVar, setVar}`: the round reads that perRound content gates on, plus the shared game variable.
- `api.peerVars.{setMine, mine, all}`: peer-owned rows with one writer per row by construction. This api only ever writes your row. Why: that is what makes per-player counting immune to the shared-add race.
- `api.playerPosition()` is the viewer camera as [x,y,z] (a touch trigger's self-proximity read, no sim involved).
- `api.selectObject` / `selectedUuids` work on the set, never the sticky primary.
- `api.flow.{nodes, edges, nodeValue, triggerStamp, setNodeData, addNodes}`: graph reads are deterministic because the graph is replicated. Treat them as replicated state (the value-node rule).
- `nodeValue` is how a module reads a core Latch's round-aware state. Do not reimplement it.
- `addNodes` is the recipe path verbatim: nodecreate / edgecreate per item, one `flownodes` undo entry, canonical handle-qualified edge ids.
- `api.hud.registerDebugLine(fn)` and `registerAction(entry)` (the debug pill's line and a hudActions catalog entry) are both held in the `moduleHudKinds` leaf. Why: hudActions reaches the history family and moduleSDK may not import it. moduleSDK writes the leaf, hudActions reads it (the moduleToolboxes rule).
- Module effect and value ctx carry `trigger: {stamp, age} | null`: the node's own trigger-log entry already folded through the round rules in core (`moduleTriggerInfo` / `freshStamp`). A module stamps `perRound` on its node data and never does round arithmetic.
- `whilePlaying` works on any effect node, not only the Visibility node. A module that hides an object inherits the restore-loop hand-back (manual visibility wins outside play). Do not reimplement it.

## Flow reads, change seams and node-data writes
Files: `src/lib/sdk/flow.js:14` (`freeRegion`), `src/lib/sdk/flow.js:202` (`setNodesData`), `src/lib/flowLayout.js`, `src/lib/coalesce.js`
- `api.flow.nodes(type?)` snapshots carry `x` / `y`. `api.flow.freeRegion({w?,h?,graphId?})` answers where a built block lands (`{x,y,w,h}`, the `flowLayout` leaf, the same rule `hudActions.addBinding` uses).
- `api.flow.onChange(fn)`, `api.game.onChange(fn)` and `api.peerVars.onChange(fn)` return `off()`, fire one call per frame (the `coalesce` leaf) and are torn down with the module. `flow` also fires on a node firing. A manager listens instead of polling (the collectible module keeps a feature-detected fallback for 1.14).
- `api.flow.setNodeData(id, patch)` is one undo step attributed to the module (`flownodes` op:'data', before-values cloned; items may carry their own `graphId`).
- `api.flow.setNodesData([{id, patch}])` is one step across graphs and returns the count written. The wire stays one `nodedata` per node; undo replays in reverse.
- There is no batched wire type. Why: nothing carries multi-node data and undo correctness was the ask (measured: 60 nodes = 4.8 ms sync, 60 messages, all delivered).
- `api.spawn` does not exist. A module authors core's `spawn` node through `addNodes` and pulses it.
- Inter-module seam pattern (Dungeon Kit -> Dungeon Realms): share the scene. `userData.play` (data) plus a function record (`userData.kit`: generate / showFloor / clear / setMarkers / setGrounded) sit on the Kit's persistent scene-root group, never serialized, with no new SDK surface. A rule module renders what it plays with in its own group, and the generator publishes no markers itself.
- Known gaps: `api.teleportPlayer` is not there (a play-mode respawn cannot move the rig, and `flyTo` moves the editor camera), play-mode menus as module DOM, a live trigger count (`nodeValue` is about 6 Hz), and two clocks on the api.

## Storage, spawn, sound, haptics and announcements
Files: `src/lib/sdk/storage.js:25` (`tp:mod` key), `src/lib/sdk/player.js:54` (`setSpawn`), `src/lib/sdk/sound.js:73` (`announce`), `src/lib/sdk/feel.js:66` (`hapticPattern`)
- `api.storage.get(key, fallback)` / `set(key, value) -> bool` / `remove(key)` / `keys()` / `clear()` / `bytes()`: JSON under `tp:mod:<moduleId>:<key>`, 256 KB per module, local, never replicated. Feature-detect it; a fallback for 1.16 writes the same key through localStorage (untangle's progress does).
- `api.setSpawn([x, y, z], yaw, {teleport?})`: y is the feet, yaw is three's rotation.y, and it is a checkpoint unless `teleport`. A module's spawn overrides the scene's `play.spawn`. `api.respawnPlayer()` goes with it.
- `api.playSound(name, pos?)` knows 20 procedural names (click pop whoosh success fail hit kick shoot laser explosion coin levelup goal whistle cheer step ring sparkle hurt portal). An unknown name is a no-op.
- `api.music.play(preset, {volume?})` / `stop()` / `current()` / `presets()` (arcade ambient dungeon stadium space puzzle studio). It is refused from Edit and stops on leaving Interact / Play. `api.music.stop()` only stops your own track.
- `api.hapticPattern(name, hand?)` (tap bump hit success fail rumble heartbeat). Every haptic is silent in Edit.
- `api.effects.burst([x, y, z], {kind?, color?, count?})` (sparkle confetti smoke sparks) is local.
- `api.announce(text, {sub?, ms?, color?})`.
- Feature-detect every one of these (`api.x?.()`).
- A scene's play block may say `play.locomotion {teleport?, fly?}` and `play.spawn {position, yaw, vrOnly?}`.

## Game shell pages, quality, LOD and the scene a module was left in
Files: `src/lib/sdk/game.js:106` (`addSetting`), `src/lib/sdk/quality.js:18` (`onChange`), `src/lib/sdk/view.js:51` (`vrPanel`), `src/lib/sdk/models.js`
- `api.game.levels({list:[{id,label,locked?,stars?}], current, onPick(id)})` is re-callable. The shell draws the picker on desktop and on the VR board.
- `api.game.addSetting({id, label, type:'toggle'|'choice'|'range', options?, min?, max?, default, onChange?})` and `api.game.setting(id)`: rows in the per-game Settings page, persisted per game id.
- `api.game.setHelp(text)` fills How to play. `api.game.onRestart(fn)` runs after the shell's reset.
- `api.quality {level (getter, 0 best), max, labels, vr, onChange(fn) -> off}`: cut effects at a higher level.
- `api.lod(object, {ratios, distances, minTriangles})` -> `{meshes, ready, remove}`.
- `api.vrPanel(group)` draws a module's VR menu over the scene like core's panels.
- `api.inScene()` is false once a scene switch left this module behind (the person kept it loaded, the open scene does not use it). Stand your own drawing and listening down (Waves' gun). Core already scopes your levels, help, settings, Restart, music, spawn and play contract.
- `api.locomotion = {boundedTeleport, worldGrab}` is a capability probe.
- A scene's play block may say `play.locomotion.worldGrab`, `play.bounds {min, max}` and `play.reach` (metres). Feature-detect all.

## User modules and the modules repo
Files: `MODULES.md`, `src/lib/userModules.js`
- User modules (zip / URL via the manager) must be self-contained: no imports. The guide is `MODULES.md` plus the public docs site (module-sdk.md / module-package.md).
- Optional and community modules live in the separate `theprototype-app/modules` monorepo (a sibling checkout): one folder per module plus a zip recipe.
- `flow-toolkit` there is the registerNodeDefs reference.
- `untangle` there is the game test flight: seed-deterministic solvable puzzles, a pointerRay drag, throttled drag previews with an authoritative move, and a lockstep win / level advance with no win message (same positions give the same result on every peer).
