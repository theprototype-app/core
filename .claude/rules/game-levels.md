---
paths:
  - "src/lib/levels.js"
  - "src/lib/projectManifest.js"
  - "src/lib/projectFile.js"
  - "src/lib/gameLevels/*.js"
  - "src/lib/kit/levels.spec.js"
  - "src/lib/ai/levelsTools.js"
  - "src/components/menu/scene/LevelsSection.svelte"
  - "scripts/templates/two-levels.cjs"
---
# Game levels: rules

Scene assets, travel between scenes, the project manifest and `.tp` file, the Levels table, portals, checkpoints, saves and the loading screen.

## Scene assets and travel
- **Discover scenes by kind, never by folder.** `levelItems()` takes every item of kind `scene` wherever it lives, so the `Scenes` folder renames, moves and deletes freely; `SCENES_FOLDER` only premakes it on the first save. (`levels.js`)
- **Do not rename the `level` spelling in code or data.** The exports (`saveSceneAsLevel`, `newLevel`, `travelToLevel`, `levelItems`, `currentLevel`) and the travel node's keys `level` / `levelName` are in saved graphs and on the wire: a rename is a migration. User-visible copy says "scene".
- **Travel is a local, silent scene replace.** The replicated trigger is the netcode; if the load also replicated, N peers would broadcast the same scene at each other. Travel calls `applySession` with no backup stash, nothing sent, the file's `game` excluded, and re-asserts the live game state after the load. (`levels.js`: `travelToLevel`, `sessions.js`: `applySession`)
- **Keep `applySession`'s option defaults byte-identical.** Every other caller relies on them.
- **The `travel` node fires on the stamp edge inside the `actionSeenAt` family.** A fresh node adopting a stale stamp would load a scene on connect. (`flowRuntime.js`)
- **`flowRuntime` reaches `levels.js` by primed import only.** `levels.js` imports sessions, which is history-family.
- **Group travel (`allplayers`) is derived, not sent.** Each player's verdict rides the `playmode` presence message; every peer fires locally on the rising edge of "everyone in play says yes". Editor peers do not count, and nobody playing is not ready. (`nodes/families/game.js`)
- **Do not add a `getgame` pull to the arrival re-sync.** `travelToLevel` re-asserts the carried state through `gameStateRestore`, which re-stamps now on purpose, so the room's reply is always older and refused. Before adding any puller for latest-wins state, check who re-stamps.
- **A missing scene hash is pulled and watched until the bytes land.** Travel must not fail on a peer that does not hold the file yet (`assetfile` / `getasset`).
- **Resolve a project scene with `travelToScene(name)` at fire time.** The manifest pointer is the same on every peer; a local folder order is not. Project scenes (latest) and library files (frozen hash) are two different promises and stay two groups on the travel card.

## Project manifest and scene versions
- **The manifest is the one mutable thing in a project.** Latest-wins on a monotonic stamp, one normalize that preserves unknown fields, idb-persisted so a solo project survives reload. (`projectManifest.js`)
- **History is append-only.** Restore re-appends the old hash; pruning (`keepableHashes`: the newest plus pinned) removes local bytes, never history entries.
- **Editors publish, viewers never; the travel-away auto-publish is host-only (`sessionHost === null`).** A `.tpscene` embeds a fresh uuid, createdAt and thumbnail per save, so N peers saving the same content would mint N ghost hashes.
- **Gate the auto-publish on `sceneSignature`, never the zip hash.** The signature is the meaningful payload fields in fixed order without volatiles or the game field; the zip hash cannot tell idle from edited. (`levels.js`)
- **The signature compares content only: `stripStamps` drops `changedAt` / `startedAt` from the small keyed blocks.** Their restore re-stamps on purpose, so comparing stamps makes an idle hop mint a ghost version and the open-scene guard offer to save nothing.
- **`stripStamps` leaves `objects` and `animated` alone.** They are the megabytes, and a module's `userData` may hold such a key as content.
- **Version keeping is named-only.** An unnamed scene is not opted in.

## Project file (.tp)
- **`projectFile.js` is the only writer of `.tp`, from the live stores.** Format: `project.json` (`PROJECT_FORMAT`, version-gated with a dialog) plus `scenes/<hash>.tpscene` plus assets.
- **A pruned hash stays in history and is counted, never silently dropped.**
- **Import furnishes the library and the manifest and loads nothing.**

## Levels table
- **There is one Levels table per game, on `scenePhysics.levels`.** `syncKitLevels` defines `kit.levels` from it on every peer, so the Kit nodes, portals and the agent's `game_setup {levels}` read one list. (`gameLevels/table.js`, `gameLevels/runtime.js`)
- **An empty `keep` list carries everything.** That is the behaviour of games made before the table; `registerTravelCarry` is the seam that carries only the keep list. (`levels.js`, `gameLevels/keep.js`)
- **Go to level and Next level move everyone; a portal moves only its walker.** (`gameLevels/travel.js`: `hopTo`, `solo`)
- **The agent's level tools sit behind the existing `game_setup`.** Do not add tool names; each call is one history batch. (`ai/levelsTools.js`)
- **`levels-export` needs the built app.** It skips without `export-manifest.json`. Other guards: units `levels*`, e2e `levels-progress`.

## Portals, checkpoints, saves
- **Portal and Checkpoint records live in `userData.portal` / `userData.checkpoint`.** They replicate as `objectParameters` and undo as `props`. (`gameLevels/objects.js`)
- **A `show: false` portal is hidden in Play only.** It is a local visibility flip restored by a park hook, never saved. A checkpoint's `show` is its reached message, not pad visibility. (`gameLevels/play.js`)
- **Checkpoints are per player and local.** Arrival through a portal counts as one, noted before the transition opens. Back to checkpoint and New game are kit actions marked `local: true`: no authority op. (`gameLevels/checkpoints.js`, `kit/levels.spec.js`)
- **Saves are written only in an export, but measured in the editor too.** The cap sentence (`saveProblem`) must show in Configure Scene. Key `tp:levels-save:<gameId>`; tests persist through `checkpointsForTest({persist})`.
- **`upgradeSave` drops removed levels and vars the game no longer keeps.** A changed game must not strand an old save; the player goes to the first level. (`gameLevels/save.js`)

## Loading screen
- **Subscribe to `sceneLoad`, do not only poll it.** A fast build finishes inside one poll and the bar reads 0 then 1. (`gameLevels/loading.js`)
- **`packTracker` remembers parsed files.** `loadStates` forgets a file once parsed, which would move the bar backwards.
- **A preload-ready scene skips the screen; an export boots on the author's screen (`coverFirstLoad`).**
