# nav: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Navigation lives in the modules repo; core holds only seams
Files: `src/lib/sdk/gameWorld.js:31` (`colliderGeometry`), `src/lib/sdk/gameWorldColliders.js:77` (`colliderGeometry`), `src/lib/sdk/flow.js:323` (`removeNodes`), `src/lib/kit/runtime.js:177` (`kitIsAuthority`), `src/lib/moduleWorldItems.js:24` (`ENEMY_ACTION_KEY`)
- The navmesh, the crowd and the guard brain are the modules repo's `navigation` module (recast-navigation-js WASM in a lazy blob worker). Only a scene with nav nodes downloads it. Do not move any of it into core.
- Core holds only the seams, in one SDK slice `sdk/gameWorld.js`.
- `api.colliderGeometry({maxTriangles, signatureOnly, exclude})` returns static colliders and terrain as world triangles from `colliderSpec`, moving solids as `moving` boxes, and a signature for a debounced rebake.
- `api.paths.of/list/create` wrap `pathOf` and `createPath`. Patrol reads the Path object only, so editing the path changes the patrol.
- `api.players()` is the camera plus every open peer's avatar.
- `api.isAuthority()` is `kitIsAuthority` in kit/runtime.js; `api.isExport()` says an exported game.
- `api.registerViewToggle` adds View-menu rows (local state the module keeps); `api.registerObjectAction` adds object-menu rows plus a UI-less `apply`.
- `sdk/flow.js` has `removeNodes(ids, graphId)`, and `addNodes` creates a missing object graph.
- `moduleWorldItems.js` is the leaf store both menus read.

## Enemy entry points and stepping
Files: `src/lib/npcEntry.js:15` (`NAV_MODULE_ID`), `src/lib/ai/npcTools.js:10` (`NPC_TOOL_NAMES`)
- `npcEntry.js`: "Make this an enemy..." (object menu, Physics & effects) is listed even with the module absent. It offers the gallery install, then opens the module's sheet.
- `ai/npcTools.js`: `game_setup {npc}` goes to `set_npc`, which calls the module's `applyEnemy` (the sheet's own recipe), so the agent and the person build the same guard.
- The module picks its stepper itself: the lowest-id peer in Play, via heartbeats.
- Every peer eases between ~10 Hz snapshots inside the NPC's effect, so the authored pose stays home.
