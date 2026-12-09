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

## Embed mode: the ?embed=1 boot flag
Files: `src/lib/playMode.js:129` (`embedMode`), `src/lib/playMode.js:131` (`embedSceneId`), `src/lib/playMode.js:136` (`embedOpenUrl`), `src/components/Menu.svelte:152` (`#editor-chrome`), `src/components/play/EmbedChrome.svelte:94` (`#embed-open-link`)
- `playMode.js` exports `embedMode`, `embedSceneId` and `embedOpenUrl()`. They come from the additive `?embed=1` boot flag.
- The flag is read once at module evaluation. Why: that is before the cloud plugin clears the query. Do not read it later.
- Menu's chrome wrapper is `#editor-chrome`, hidden on `$isLocked || $embedMode`.
- App.svelte gates the editor windows on `!$embedMode` and drops the dock inset.
- An embed draws the two things it owns: `#embed-open-link` ("Open in theprototype.app", opens a new tab) and `#embed-play` (a play button shown while not playing, so an Esc inside the frame has a way back in).
- With the flag absent the app behaves exactly as without the feature.
- The community Worker's `/e/<id>` frames the app at `/?s=<id>&play=1&embed=1`. There is no separate viewer build; do not add one.
- Suite `embed-boot` (20 checks).

## What makes a scene a game, and the game chip
Files: `src/lib/hudDocs.js:98` (`isGameHud`), `src/lib/hudDocs.js:106` (`hudIsGame`), `src/components/hud/GameChip.svelte:27` (`game-chip`), `src/lib/gamePresence.js:380` (`testPlay`), `src/components/hud/HudLayer.svelte:474`
- `hudDocs.isGameHud(docs)` / `hudIsGame`: a scene is a game when any HUD doc holds a screen with `showWhile` set. A wiring from `hudbutton` to `setgamestate` alone does not count. Why: nothing masquerades as a game without a state-bound screen, and it keeps hudDocs a leaf.
- Outside Play `HudLayer` hides a game's screens. The HUD editor's preview eye shows them inert and fully click-through. Why: a preview is a picture of the menu, and this stops HUD menus eating editor clicks.
- `GameChip.svelte` is mounted in App.svelte beside HudLayer, with ids `#game-chip`, `#game-chip-preview` and `#game-chip-test`. It shows the word Game, a middle dot and the current state.
- Test play is `gamePresence.testPlay()`: reset to the menu, enter Play, the Start screen in front. The play button's right-click row "Test play (start from the menu)" does the same.

## The abandon watch
Files: `src/lib/gamePresence.js:49` (`ABANDON_MS`)
- The abandon reset has a host-only writer.
- Every non-menu state is a round.
- Solo, leaving resets immediately. With peers the 10 s window stands.
- Ticks are edge-driven.
- Leaving a game clears this peer's screen overrides.

## Free-cursor games
Files: `src/lib/playCursor.js:69` (`playAimNdc`), `src/lib/playCursor.js:54` (`playCursorFree`), `src/lib/playSettings.js:101` (`resolvePlaySettings`), `src/extensions/Grid.svelte:84` (`editor-grid`), `src/lib/helperLayer.js:48` (`helpersInPlay`)
- `playCursor.js` is a leaf on sceneStore, playSettings and canvasRect. It is the one answer to "where does the player aim": `playAimNdc()` (the cursor in free-cursor play, the crosshair (0,0) otherwise), `playCursorFree()`, `cursorClient()`, `playCursorSetting()`.
- The setting is `scenePhysics.play.cursor: 'free'`. It is omitted at the 'locked' default, so saves stay byte-identical.
- A module can publish `userData.play.cursor = 'free'` on its scene-root group instead. resolvePlaySettings merges it field by field.
- When the cursor is free: PLC never asks for a pointer lock, PlayReticle hides, and playInteract aims and carries along the cursor ray.
- In free-cursor play playInteract takes only viewport presses. A HUD button, a toast and the close button are not world gestures.
- The editor grid hides in Play (`extensions/Grid.svelte`, mesh named `editor-grid`). `helpersInPlay` keeps it visible.

## Local game storage
Files: `src/lib/gameStorage.js:40` (`MODULE_STORAGE_CAP`), `src/lib/sdk/storage.js:33` (`storage`), `src/lib/nodes/families/game.js:283` (`storevalue`), `src/lib/nodes/families/game.js:299` (`storedvalue`), `src/lib/hudActions.js:121` (`savebest`)
- `gameStorage.js` is a leaf on safeStorage with vitest coverage.
- `api.storage` offers get, set, remove, keys, clear and bytes. Values are JSON under the key `tp:mod:<moduleId>:<key>`, capped at 256 KB per module.
- Module storage is local: never replicated, never saved into a scene. It survives disabling or removing the module. `clear()` is the reset.
- The flow nodes Store Value (op set/max/min/add, on its trigger's stamp edge) and Stored Value read `tp:scene:<scene name or 'untitled'>:<key>`.
- A Games-tab load leaves the scene unnamed, so every template must use a game-specific key (`towers-best`, `stars-best`, `jam-best-bpm`). Why: otherwise two games' best scores collide under 'untitled'.
- The hudActions entry "Save best score" is an additive `via` on the press role.

## Console hygiene
Files: `src/lib/render/mainRenderer.js:31` (`MAIN_SHADOW_MAP`), `src/lib/shallowHistory.js:29` (`pushShallow`), `src/lib/playMode.js:231` (`playMarkerState`), `src/lib/physics.js:318` (rapier warning filter), `tests/e2e/helpers.cjs:413` (`page.__console`)
- The main canvas uses PCF shadows, `<Canvas shadows={PCFShadowMap}>`. Why: PCFSoft is deprecated in three 0.18x and warns.
- The play back-marker is a SvelteKit shallow entry: `shallowHistory.js` (`goto('', {shallow})`) plus `playMarkerState()`.
- rapier-compat's own init warning is filtered for that one call only, by exact prefix, and console.warn is restored in `finally`. Why: the call is inside the frozen dependency.
- helpers.cjs `page.__console` captures every console message from before the first navigation. Suite `console-hygiene` reads it.

## Grab reach limit
Files: `src/lib/playReach.js:72` (`carryLimit`), `src/lib/playInteract.js:86` (`playInteractState`), `src/lib/vr/grip.js:781` (`gripTargetOf`), `src/lib/vr/grip.js:873` (`lastGripRefusalDebug`), `src/components/menu/Inspector.svelte:2537` (Limit grab reach)
- `playReach.js` is a pure leaf with vitest coverage.
- `play.reach` (metres, omitted when absent) limits Interact and Play grabs to that distance from the player's body. The body is the segment from feet to eye, never the eye alone. Why: a crate at the feet is 1.7 m from the eye.
- Desktop Play: `playInteractState.mode = 'toofar'` (the crosshair says "Too far, get closer"), the press carries nothing, and a carry is held inside the reach by `carryLimit`.
- The editor's Interact cursor carry has no body and is not limited.
- VR: `gripTargetOf` refuses an out-of-reach body (`lastGripRefusalDebug`) and the grip buzzes `fail`.
- The setting is "Limit grab reach" in the Play section of Configure Scene (alias "Play mode", formerly a block inside Physics).
- Suite `play-reach-jump` covers reach and the VR jump.

## Jump in VR
Files: `src/lib/vr/locomotion.js:790` (`vrJumpHeight`), `src/lib/vr/frame.js:329` (`pttByA`), `src/lib/nodes/families/character.js:22` (`jumpHeight`)
- The Character Controller node's `jumpHeight` jumps on right A while walking in Interact (`vrJumpHeight()`).
- Otherwise A stays push-to-talk. `pttByA` exists so a switch mid-hold cannot strand the mic.
- Desktop walk mode always jumps on Space.
- The capsule stands on dynamic pieces through a query shape: it never shoves them.

## The Towers core module
Files: `src/modules/towers/module.js:645` (`towerswobble`), `src/modules/towers/module.js:56` (`FRESH_PRESS`), `src/modules/towers/levels.js:21` (`SHAPES`), `scripts/templates/towers.cjs:76` (`block`)
- `src/modules/towers/` is a core module, following the pong precedent: it may reach core internals through primed dynamic imports. `api.spawn` still does not exist.
- The module is dormant unless the scene holds the `Towers game` marker.
- `levels.js` is the pure leaf: 12 levels, stars (win, par pieces, par time), unlock (a star on the level before), the rack layout, the tower measure, the judge, the gust schedule and the outline cells.
- `module.js` has one authority: the physics initiator, else the lowest peer id. Only the authority deals pieces (as transient duplicates of templates parked on a vault under the floor), judges about 10 times per second, pushes gusts and writes the `tw*` game variables.
- Every peer derives the rest locally: the HUD words through the `towersinfo` value node wired into HUD Text's format, the moments, and saving stars via `api.storage`.
- HUD presses carry no presser. So every peer watches the hudbutton stamps and only the authority acts. First sight of a stamp is history, and an `age` above 2.5 s is a joiner's history: neither is a fresh press.
- Unlocks read the authority's progress.
- `towerswobble` is a module effect, so the plate is a kinematic body.
- A module effect's `base` is `{pos, rot: [x,y,z], scale}` as arrays, not THREE objects. Reading `base.rotation` throws every frame into noteFrameFailure, silently.
- The shell's `api.game.levels`, `setHelp` and `onRestart` are feature-detected.
- The template def is the arena, the templates, the HUD and a small graph. `block` (Wedge/Arch/Corner/Stairs) and `thumb.dress` (card-only objects) are author-kit fields.
- Suites `play-reach-jump`, `towers-levels`, `game-towers`.

## A join request is answerable in Play in any scene
Files: `src/lib/gameShell.js:228` (`shellJoinsOnly`), `src/lib/gameShell.js:215` (`shellMenuAvailable`), `src/lib/gameShell.js:187` (`shellJoinCards`), `src/lib/gameShell.js:451` (`shellMenuItems`), `src/lib/playJoins.js:93` (`admitFromPlay`)
- In a scene that is not a game `shellMenuAvailable()` is false. Without more, Escape (or losing the pointer lock) ends Play and the in-game card's "Esc to answer" opens nothing. That is the trap this rule closes.
- Desktop Play (`isLocked`, not VR, no game menu) with a join card waiting for this peer as host (`shellJoinCards()`) offers the pause menu in `GameShellMenu.svelte` as a short one: `shellMenuItems` gives Resume, Join requests (n), Back to editor.
- `shellJoinsOnly()` stays true while the menu is open. Why: answering the last card must not strand the pointer.
- Admit and Decline are the existing Join requests page (`admitFromPlay` / `declineFromPlay`). The answer stays the person's press. Admit means viewer under the cloud roles.
- No role, wire or consent rule changes here. VR keeps its own approve card. A joiner never gets the menu. With nobody waiting Escape leaves Play. Game scenes are unchanged.
- AI: no. Answering a join request is a consent answer, in the never tier.
- Trap for tests: the Toasts card is hidden in Play by design, so an in-Play reach row reads the Join requests page, not the toast.
- Suites: e2e `play-join-answer-reachable` (cloud plugin loaded, optional in battery.json until measured on a runner), neighbours `play-mode-menu`, `game-menus-92-join`, `game-menus-92`, `game-shell`, and vitest `gameMenus`.

## Game modules in VR and on phones
Files: `src/lib/vr/vrGamePanel.js:293` (`footerLayout`), `src/lib/vr/vrGamePanel.js:95` (`SCALE`), `src/lib/qualityGovernorCore.js:194` (`PHONE_START_LEVEL`), `src/lib/inputRuntime.js:92` (`claimInput`), `src/lib/gameSettings.js:183` (`onLevels`)
- A game keeps per-hand VR `grabs[]`. Why: with one slot a second hand's grab overwrote it and froze the first block.
- `footerLayout` and `fitLabel` keep the VR board footer inside a 720-px board.
- `PHONE_START_LEVEL` is 4. Why: phones are judged heavy like headsets.
- Board `SCALE` is 2 and `WRIST_RES` is 2, so every canvas panel has at least 1 texel per Quest pixel.
- `api.claimInput('sticks')` claims both sticks. With it comes the world-pan stick reel (`worldReelStep` in `src/lib/vr/grip.js`): stick Y pushes or pulls a one-grip world, as Edit does an object.
- `addSetting({onLevels: true})` draws a choice as tabs on the VR Levels page, which lists every level.

## The Levels table and travel
Files: `src/lib/gameLevels/table.js:68` (`normalizeLevelsTable`), `src/lib/gameLevels/runtime.js:27` (`syncKitLevels`), `src/lib/gameLevels/travel.js:104` (`hopTo`), `src/lib/levels.js:1199` (`registerTravelCarry`)
- There is one Levels table per game, on the scene-settings singleton (`scenePhysics.levels`), normalized in `gameLevels/table.js`.
- Table shape: rows `{id,name,scene?,spawn?,goal?}`, `unlock`, `keep` and `loading`.
- `keep` lists score / inventory / health / `var:<name>`. An empty `keep` means everything carries (the behaviour before the table existed).
- `gameLevels/runtime.js syncKitLevels` defines `kit.levels` from the table on every peer, so the Kit: Levels nodes, the portals and the agent's `game_setup {levels}` read one list.
- `travel.js` is the hop: `hopTo` loads the scene under `withLoadingScreen`, then goes to the start object.
- `registerTravelCarry` (in `src/lib/levels.js`) is the seam that carries only the keep list.
- Go to level / Next level move everyone. A portal moves only its walker (`solo`; the `selected` listeners stay put).
- Agent: `ai/levelsTools.js` (`set_levels/set_portal/set_checkpoint/set_loading`, one history batch per call) sits behind the connector's existing `game_setup`. Do not add tool names.
- Template: `scripts/templates/two-levels.cjs`.
- Suites: units `levels*`; e2e `levels-progress` (two peers + one player; the cold hop runs at 6x CPU so the bar has steps) and `levels-export` (built app only: serve-build + `E2E_PC=`; it skips without export-manifest.json).

## Portals, checkpoints and saves
Files: `src/lib/gameLevels/play.js:58` (`show: false` portal), `src/lib/gameLevels/objects.js:148` (`userData.portal`), `src/lib/gameLevels/checkpoints.js:202` (`checkpointsForTest`), `src/lib/gameLevels/save.js:38` (`upgradeSave`), `src/lib/kit/levels.spec.js:22` (`local: true`)
- Portal and Checkpoint object kinds carry `userData.portal` / `userData.checkpoint` records. They replicate as `objectParameters` and undo as `props`.
- `play.js` scans them twice a second while `gameFeelActive()` (locked, or `editorMode === 'interact'`), and preloads a portal's scene when the player is near (`preload.js`).
- A `show:false` portal is hidden in Play only: a local visibility flip restored by a park hook, never saved.
- A checkpoint's `show` is its reached message, not pad visibility.
- Checkpoints (`checkpoints.js`) are per player and local. The arrival through a portal counts as one, noted before the transition opens.
- Back to checkpoint / New game are kit actions marked `local: true` in spec.js: no authority op, and the kitTable invariant skips them.
- Saves (`save.js`): key `tp:levels-save:<gameId>`, version 1, 256 KB cap. `upgradeSave` drops removed levels (the player goes to the first level) and vars the game no longer keeps.
- Saves are written only in an export (`exportMode`; test seam `checkpointsForTest({persist})`), but measured in the editor too, so the cap sentence (`saveProblem`) shows in Configure Scene > Levels.

## Level loading screen
Files: `src/lib/gameLevels/loading.js:30` (`SHOW_AFTER_MS`), `src/lib/gameLevels/loading.js:70` (`packTracker`), `src/lib/gameLevels/loading.js:192` (`coverFirstLoad`), `src/lib/gameLevels/loadingConfig.js`
- `loading.js` plus the leaf `loadingConfig.js`: five presets, a 150 ms show delay, a 400 ms minimum.
- Progress comes from the preload bytes, every `sceneLoad` publish and `packTracker`.
- `sceneLoad` is subscribed, not only polled. Why: a fast build finished inside one 100 ms poll and the bar read 0 then 1.
- `packTracker` remembers parsed files. Why: loadStates forgets a parsed file.
- A scene that is preload-ready skips the screen.
- An export boots on the author's screen (`coverFirstLoad`).

## A touch test reads the walk's path, not its end position
Files: `src/lib/walkPath.js:37` (`noteWalk`), `src/lib/walkPath.js:51` (`walkReader`), `src/lib/walkPath.js:74` (`pathBodyDistance`), `src/lib/walkPath.js:92` (`pathPoints`), `src/lib/walkPath.js:114` (`sweptShapeHit`), `src/lib/dungeonPlay.js:68` (`slideMove`), `tests/unit/walkSweep.test.js`
- The walk is per second with a 1 s frame cap, so one long frame moves the player 6 m (12 m sprinting). A test that asks only "is the body in it now?" never touches a 0.5 m gem, a 0.9 m portal door or a finish-line sensor between two frame positions.
- The walk notes its own move (`walkPath.noteWalk`, after its collision: PointerLockControls' walk + fly steps, the VR stick walk). Each touch reader keeps its own cursor (`walkReader()`): kit pickups (`pathBodyDistance`), checkpoints/portals (`pathPoints`), player sensors (`sweptShapeHit`, rapier's shape cast; walked through = On Enter then On Exit).
- A teleport is not a walk move, so it crosses nothing. A new per-frame proximity test reads a walkReader too.
- `slideMove` sub-steps (the raster can only answer per point). The rapier walls need nothing: the character controller already sweeps.

## A toast a player must see passes `{ play: '<icon>' }`
Files: `src/stores/appStore.js:919` (`showToast`), `:959` (`apiToast`), `:973` (`apiToastLine`), `:827` (`API_TOAST_PER_SOURCE`), `src/lib/play/playNotices.js:143` (`apiShape`), `:40` (`PLAY_API_QUEUE`), `src/components/play/PlayNotices.svelte`
- Entry points: `showToast(msg, actions, {play})`, `showLastingToast`, `showToastById`, `showInfoToast`'s 6th arg, the cloud API's `toast`, the game shell's `seams.toast`. The toast, its timer and the notification history are unchanged.
- The words are also queued in `lib/play/playNotices.js` (a svelte/store leaf) and drawn by `PlayNotices.svelte` (App and PlayApp, after HudLayer at --z-hud): one at a time, transients ahead of stickies, at most 3 waiting, the toast's own lifetimes (5 s / 15 s / sticky until `dismissToastById`). A press or the close also removes the editor's row. A Play stint's transients drop on entering / leaving Play.
- The set is a decision pinned by `tests/unit/playNotices`: connection lost / back / host gone, removed, a held world, a failed game save / load / level read, a script or module error that stopped the game, a peer's question that blocks play. Never an editor hint, an offer or an update note.
- The card drops below `[data-hud-avoid]`, `#play-join-card` and every HUD control (`dropBelow`), and carries `data-play-chrome` so a top-anchored HUD moves below it.
- It is static on purpose (+1.8 KB gz on the play boot): a lazy chunk is two more build files at the 900-file ceiling. No debugHooks row either: an `import()` of a module that is already boot code changes its grouping signature (boot-chunk-groups.cjs), +2 files and +0.9 KB on both pages.
- HudLayer's capture key listener leaves a focused `#play-notice` button alone (Enter / Space press it). Not in VR (DOM).
- An API notice is never the app's own card: a module's / the cloud plugin's `api.toast`, a scene script's error and an installed module's load failure carry someone else's words, so they go through `appStore.apiToast(source)`, never `showToast`.
- Editor: the toast row carries the source as a line above the words with the kind's icon and every button the caller passed, plain (the drawer's Toasts tab and the history entry name it too). One source keeps at most `API_TOAST_PER_SOURCE` (3) rows; older ones stay in the history. A Script node's error is one live line per node (`apiToastLine`, updated in place with its history entry). Suite `editor-notices-api`, unit `apiToasts`.
- Play: the line is queued with `source` = the registered name (the module's `name`, `setPluginInfo`'s, the scene's `currentLevel.name` via `setScriptSceneName`), which rides a module-private Symbol so no caller can forge it.
- The queue (`apiShape`) gives it a visible source line, the kind's icon, at most one plain button (label <= 20) plus the close, no key, never sticky, an `api:` key (it cannot replace an app line by speaking the same words), behind every app notice, at most 3 queued (`PLAY_API_QUEUE`; drops counted in one console line a second).
- A new third-party entry point hands out `apiToast`; `tests/unit/playNotices` pins the four. Suite `play-notices-api`. A `{ play: '<icon>' }` core call site carries only the app's own words.

## Play's start goes through playStart and playHere
Files: `src/lib/playStart.js:124` (`ordinaryStart`), `src/lib/playStart.js:111` (`isStartPointObject`), `src/lib/playHere.js:182` (`playFrom`), `src/lib/playHere.js:116` (`startPoints`), `src/lib/playMode.js:405` (`requestPlay`), `src/lib/playMode.js:401` (`registerEditorStart`), `src/lib/charController.js:959` (`setPlayFloorProbe`), `src/lib/charController.js:976` (`pinFloorAt`)
- Play's start is `playStart.ordinaryStart` (pure) + `playHere.playFrom(here|look|point)`, hooked into `playMode.requestPlay` via `registerEditorStart` (`opts.asIs` skips it). Gates: embedMode, a joined session, isVRMode, fly scenes.
- A round sets the charController floor probe (`setPlayFloorProbe`) so the built-in walk's pin (`pinFloorAt`, with or without a world) and a walk Character Controller stand on the probed mesh floor.
- Start points come only through `playHere.startPoints()` / `playStart.isStartPointObject`.

## A perRound latch reads un-set the instant the round ends
Files: `src/lib/flowRuntime.js:299` (`perRound`)
- A Round-over screen must read stored values: Store Value `max` + a `set` 0 on round start. Why `max`: a sensor re-firing after the round writes 0.

## Particle emitters are counted per pair
Files: none named in the source
- One particle node wired to 24 selectors is 24 of the scene's 8 emitters. Pool one emitter on an anchor a Script node moves onto the object just hit.

## Desktop Play spawns at Scene.svelte's fixed Player position
Files: `src/components/Scene.svelte:2166` (`<Player position={[0, 2, 3]}>`)
- Outside a dungeon desktop Play spawns at `<Player position={[0, 2, 3]}>`, whatever the def's `view` says. Keep that eye line clear.

## A pulled gameState always loses to the traveller's carried state
Files: `src/lib/levels.js:1227` (`travelToLevel`), `src/lib/gameState.js:386` (`gameStateRestore`)
- Do not add a getgame to the arrival re-sync: it is inert. Why: travelToLevel re-asserts the carried state through gameStateRestore, which re-stamps Date.now() on purpose, so the room's reply is always older and refused. The room's next transition reaches the traveller.
- When adding a puller for latest-wins state, check who re-stamps.

## A per-camera feature does nothing until that camera is active
Files: `src/lib/cameraPreview.js:25` (`cameraPreview`), `src/lib/nodes/families/game.js:89` (`setcamera`)
- A camera's look composes only while `cameraPreview.uuid` is that camera. In play mode it is null unless a `setcamera` node put the player there.
- A node that targets a per-camera or per-viewpoint document says so on the card. Why: a switch already on and a target not active are both silent no-ops, and look like a dead wire.

## A latch that guards an idempotent call is set on success, never on intent
Files: `src/lib/cameraPreview.js:238` (`startCameraPreview`), `src/lib/flowRuntime.js:2629` (`syncGameCameraNow`)
- `startCameraPreview` builds a camera from the marker object and refuses when there is none, the normal case for a late joiner (state arrives before the scene). With the uuid stamped up front the failure was permanent: `syncGameCameraNow`, the one-shot for a peer that saw no transition, returned early on its own latch, and the joiner stayed in the editor view while every store read looked correct.

## `isLocked` is a three-state store
Files: `src/stores/sceneStore.js:32` (`isLocked`), `src/components/menu/Controls.svelte`
- `null` = editor, ready to play. `true` = playing. `false` = just exited, which Controls' own effect turns back to `null` with a 2s `allowPlay` cooldown.
- "Not playing" is `!== true`. Why: `=== false` reads the transient value and fails a moment later.

## The dungeon module's userData.play contract
Files: `src/lib/dungeonPlay.js:2`
- The dungeon module publishes grid, rooms and floorValue on its group's `userData.play`; `dungeonPlay.js` consumes it. Keep it stable.
