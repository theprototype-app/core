# game: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Game shell state and camera policy
Files: `src/lib/gameState.js:55` (`gameState`), `src/lib/gameSync.js:32`, `src/lib/flowRuntime.js:2629` (`syncGameCameraNow`), `src/components/editors/nodes/GameCameraNode.svelte`
- `gameState.js` is the game shell on the `scenePost` template: a replicated latest-wins singleton `{state, outcome, round, startedAt, vars}` with a monotonic stamp.
- Snapshot/restore returns null while pristine, so an ordinary save is byte-unchanged.
- The `game` history kind reads its direction by identity. `gameSync` carries `game` / `getgame`.
- Camera policy: replicate the data, decide locally. The press already replicates, so every peer calls `startCameraPreview` itself; views converge with no new message and nobody's viewpoint is forced.
- `syncGameCameraNow` is the one-shot a late joiner needs. Why: a late joiner witnesses no transition.
- HUD screens, values and actions that bind to the shell: see src/lib/guidance/hud.md.

## Menu input mode during play
Files: `src/stores/sceneStore.js:43` (`playPointerFree`), `src/components/hud/HudLayer.svelte:18`, `src/components/play/PointerLockControls.svelte:456`, `src/lib/inputRuntime.js:74` (`inputClaims`)
- `playPointerFree` is a substate of `isLocked === true` with one writer: HudLayer (any visible screen with `input: 'menu'` while playing).
- PointerLockControls releases the lock without the exit path (the held-branch returns early on pointerFree).
- The camera follows `$isLocked` through one `$effect`. Why: the old two camera.set calls lived in onPointerlockChange, which never fires on a menu-substate exit.
- moveState zeroes on menu-open and the keydown listener is gated. Why: the claim gates the task, not the listener, so a held W resumed the instant a menu closed.
- `onMouseMove` keeps the `pointerLockElement !== domElement` ownership gate.
- Esc exits play even with a menu open. Why: Esc is not an activation-triggering event, so an Esc-driven re-lock can be refused. Games author a Resume button.
- `inputClaims` are refcounted (counts; the contract is byte-identical).

## Pause is a shared game rule
Files: `src/lib/gameState.js:176` (`gameElapsed`), `src/lib/gameState.js:42` (`pausedMs`)
- Pause is shared. A local per-peer pause deliberately does not exist. Why: the world is a shared simulation.
- Physics pauses via simPaused. Flow effects pause via a pause-folded `effectTime`: a spin holds still and resumes with no jump.
- Flow, HUD and game nodes keep ticking so menus work.
- `gameElapsed` excludes banked and live pause spans, carried in the replicated singleton (`pausedAt` / `pausedMs`).

## Gamepad input
Files: `src/lib/gamepadPrefs.js:36` (`GAMEPAD_BUTTONS`), `src/lib/nodes/families/triggers.js:151` (`gamepadbutton`), `src/lib/flowRuntime.js:6206`
- Polling rides runTick (and works in VR via `pumpFlowTick`).
- `gamepadPrefs.js` is a leaf: button/axis tables plus a rescaled deadzone. Preferences are in Settings > Input.
- `gamepadbutton` / `gamepadaxis` nodes follow the keypress model. An axis is a local value: peers read 0.
- The default left-move / right-look mapping sits behind the same claims and pointerFree gates as keyboard and mouse.

## Character controller parity contract
Files: `src/lib/charController.js:21` (`charControl`), `src/lib/charController.js:623` (`tickWalker`), `src/lib/nodes/families/character.js:20`
- `charController.js` is a leaf. `charControl` null = no controller = the built-in behaviour byte-identical (the parity contract, asserted at 0.0%).
- Walk mode hands Y to `tickWalker` with three-tier ground resolution: the rapier KinematicCharacterController capsule when a sim runs (never a scene collider), then the dungeon raster, then the ground plane.
- Jump is edge-triggered in the leaf.
- Nodes: charcontroller / possessnode / camerafollow / movespeed / moveinput.
- The wheel writes through `playMoveSpeed` while a controller is active, so graphs can read and set speed.

## Scene assets and travel between scenes
Files: `src/lib/levels.js:1227` (`travelToLevel`), `src/lib/levels.js:346` (`levelItems`), `src/lib/levels.js:122` (`SCENES_FOLDER`), `src/lib/sessions.js:1574` (`applySession`), `src/lib/nodes/families/game.js:211` (`travel`)
- A scene asset is an ordinary content-hashed .tpscene in the Explorer.
- `levelItems()` discovers by kind (every item of kind 'scene', wherever it lives) with no folder filter. The folder renames, moves and deletes freely, a scene in any folder counts, and a PNG inside `Scenes` is not a travel destination. An old `Levels` folder keeps working.
- `SCENES_FOLDER` / `ensureScenesFolder` only premake the `Scenes` folder on the first save.
- Do not rename the `level` spelling in exports (saveSceneAsLevel / newLevel / travelToLevel / levelItems / currentLevel) or the travel node's data keys `level` / `levelName`. Why: they are in saved graphs and on the wire, so a rename is a migration. User-visible copy says "scene" everywhere (Explorer's Save scene... / New scene... / Open here, the node card, the debug pill).
- `saveSceneAsLevel` strips the workspace. `newLevel` captures nothing.
- `travelToLevel` is a local silent scene replace. Why: the replicated trigger is the netcode; otherwise N peers broadcast the same scene at each other.
- `applySession` takes `{backup, replicate, game, workspace}` opts (every default byte-identical). Travel uses: no backup stash per hop, nothing sent, the file's `game` excluded and the live game state re-asserted after the load (campaign semantics).
- Collectible latches are per-scene for free, because the latch nodes live in the scene's own graph.
- A missing hash pulls via assetfile/getasset and watches until the bytes land (the LUT rule).
- flowRuntime reaches `levels.js` by primed import only. Why: sessions is history-family.
- The `travel` node acts on the stamp edge inside the `actionSeenAt` family (`src/lib/flowRuntime.js:206`). Why: a fresh node adopting a stale stamp would load a scene on connect. A double-fire is self-limiting: the load replaces the graph containing the firing node.
- `allplayers` is the group-travel gate: each player answers the wired condition for themselves; the verdict rides the `playmode` presence message additively (latest-wins per peer, dropped with the mode); every peer derives "everyone in play says yes" from the same replicated map and fires locally on the rising edge (the ongamestate pattern). Editor peers are spectators and do not count. Nobody playing is not ready.
- Cross-scene presence belongs to the rooms layer, not here.

## Play presence and game reset
Files: `src/lib/gamePresence.js:103` (`playmode`), `src/lib/gamePresence.js:258` (`lastPlayingAt`), `src/lib/gamePresence.js:317` (`canResetGame`), `src/lib/playMode.js:28` (`checkPlay`)
- `gamePresence.js` has the campreview shape, not the userdata roster (which is a whole-array whitelist).
- `playmode` is sent only while playing (absent = editor, so older peers are unaffected). The late-joiner reply rides `getmodulestate`. Presence drops at all three disconnect sites.
- The abandon watch makes "the game resets only when everyone has left play" real: it arms per round only once a real player was witnessed, keeps one forward-only `lastPlayingAt`, and only the host writes (`sessionHost === null`).
- `canResetGame` = admins under `rolesInfo`, else the host or anyone alone (inert without a plugin).
- Rejoin: a play press inside the 2 s exit cooldown is queued and replayed through `checkPlay`, never silently eaten.

## Round-scoped primitives for collectibles
Files: `src/lib/gameState.js:226` (`roundCutoff`), `src/lib/gameState.js:203` (`roundUnderway`), `src/lib/flowRuntime.js:4016` (`applyNodeTrigger`), `src/lib/flowRuntime.js:299`
- The collectible recipe, the `collectcount` node and its chain walk, `collectibleCountsFor`, the hudActions "showleft" entry and the debug pill's counts line live in the collectible module, not core (`gameRecipes` / `recipeDialog` / CollectibleDialog are gone from core). Core keeps the primitives: `perRound` / `whilePlaying`, `roundCutoff`'s two rules, `replicatesPulse`, `peerVars`.
- The 7-node chain survives as a test fixture (`helpers.makeCollectibleChains`) so the primitives stay covered.
- `whilePlaying` on a Visibility node: the node is dropped from the effect set outside `isLocked === true && roundUnderway()`, so the restore loop hands the object back and forgets it. Why: manual visibility must win (collect, Esc, object stayed invisible).
- `perRound` on Latch/Once derives from `roundCutoff()`: null = shell unused; the round's `startedAt` while playing or paused; Infinity in menu or over.
- The cutoff has a pull rule and a push rule: reads honour Infinity (a latch reads un-collected in menu), but `applyNodeTrigger`'s re-arm and parity-zero act on a finite cutoff only.
- Respawn is built into the graph: a Delay off the click -> latch.reset + once.rearm. Never source the Delay from the Once. Why: rearm deletes the entry a Once-sourced Delay re-derives its moment from.
- Recipe shape: onclick -> latch -> not -> visibility plus a setvariable add. A group applies to every child mesh. One `flownodes` entry per object or per group.
- Recipes are injected by `Nodes.svelte` into the node editor's pane menu under their own `Recipes` section rule (the module's `recipeMenuItems()`), never into `nodeCatalog`. Why: the palette renders that list as draggable node cards, and a recipe is an action.
- A recipe acts on the `selectedObjects` set, never `selectionUuids()`. Why: the sticky-primary fallback would offer the recipe over an empty viewport.
- `#flow-empty-state` (`src/components/editors/Nodes.svelte:2272`) forwards `oncontextmenu` to the pane menu. Why: the editor's scope follows the selection, so selecting an object puts the editor on its empty flow, whose overlay covered the pane. An explanation is not a modal, and `addNode` creates the object's flow implicitly.
- Do not add a `Game` submenu to the object menu. Why: this project is not only for games (the Road-menu ruling).
- The docs-site walkthrough is `build-a-game.md`.

## Project manifest and scene history
Files: `src/lib/projectManifest.js:518` (`manifest`), `src/lib/projectManifest.js:791` (`staleSceneHash`), `src/lib/projectManifest.js:821` (`keepableHashes`), `src/lib/levels.js:193` (`sceneSignature`)
- `projectManifest.js` is a leaf (stores + idb + isViewer/peers) and the one mutable thing in a project: `{scenes: {name -> {history[], pinned[]}}, assets[], changedAt}`, latest-wins on a monotonic stamp, one normalize (unknown fields preserved).
- Wire: the `manifest` message plus a `getproject` handshake reply. It is idb-persisted so a solo project survives reload.
- History is append-only. Restore-previous re-appends (the pointer moves back, nothing is destroyed).
- `staleSceneHash` drives the Explorer's amber update dot.
- `keepableHashes` = newest 10 plus pinned. Pruning removes local bytes, never history.
- Editors publish, viewers never (inert without a plugin).
- Travel-away auto-publishes the departing scene (the fix for the disappearing-object bug), writer-only (`sessionHost === null`). Why: a .tpscene embeds a fresh uuid / createdAt / thumbnail per save, so N peers saving identical content would mint N ghost hashes.
- The auto-publish is signature-gated: `sceneSignature` = the meaningful payload fields in fixed order, with volatiles and the game field excluded. Why: the zip hash cannot tell idle from edited.

## Project scene versions and travel
Files: `src/lib/levels.js:276` (`stripStamps`), `src/lib/levels.js:997` (`travelToScene`)
- The scene signature that decides "did anything change" must compare content only. `stripStamps` drops `changedAt`/`startedAt` from the small keyed blocks (environment, physics, music, look, HUD) before stringifying. Why: each of those blocks is a latest-wins singleton whose restore re-stamps `changedAt` on purpose, so comparing the stamp made an idle hop mint a ghost version and the Explorer's open-scene guard offered to save work that did not exist (see the gotcha on this).
- `stripStamps` leaves `objects`/`animated` alone. Why: the cost rule (they are the megabytes), and a module's `userData` is the one place such a key could legitimately be content.
- Version keeping is named-only: an unnamed scene is not opted in.
- `travelToScene(name)` resolves the manifest pointer at fire time. Why: that is deterministic across peers, which no local folder order is.
- The travel card lists project scenes (latest) and library files (frozen hash) as two optgroups. Why: they make two different promises.

## Project file (.tp)
Files: `src/lib/projectFile.js:86` (`PROJECT_FORMAT`)
- A `.tp` is `project.json` (`PROJECT_FORMAT`, version-gated with a dialog) + `scenes/<hash>.tpscene` (kept versions) + assets. Why a dialog: an import is one person at a file dialog, unlike travel.
- A pruned hash stays in history and is counted, never silently dropped.
- Import furnishes the library and the manifest and loads nothing.
- projectFile is the only writer of `.tp`, written from the live stores (see library.md, "Session zip and .tpscene").

## Peer-owned variables and per-player chains
Files: `src/lib/peerVars.js:130` (`peervars` send), `src/lib/flowRuntime.js:315` (`replicatesPulse`)
- `peerVars.js` is a leaf. Wire: `peervars {peerId, vars, at}`, whole-map, owner-only writer, monotonic per-sender stamp, included in the `getmodulestate` reply. Why owner-only: one writer per row is immune to the setvariable-add race by construction.
- A row is dropped only on disconnect; it survives its owner's Esc. Why a separate message: that is a different lifetime from playmode.
- There is no automatic round reset. Why: vars already outlive rounds; a game authors `On Game State -> Set Variable scope:player set 0`, each peer zeroing its own row.
- `perPlayer` chains: one helper (`replicatesPulse`) gates every fire* site, so a marked click stays in this peer's log and latch/visibility/count are per-peer for free (the gem hides only for its collector).
- `setvariable` carries `scope: shared|player`. The `peervariable` node reads mine/sum/max/peer; the `leaderboard` sink node gives derived rows, roster names and a deterministic id tie-break. hudActions has the `writes` role.

## Dungeon play
Files: `src/lib/dungeonPlay.js:24` (`dungeonData`)
- `dungeonPlay` builds raster collision and spawns from the dungeon module's `userData.play` contract.
