---
paths:
  - "src/lib/sdk/gameWorld.js"
  - "src/lib/sdk/gameWorldColliders.js"
  - "src/lib/npcEntry.js"
  - "src/lib/ai/npcTools.js"
  - "src/lib/moduleWorldItems.js"
---
# Navigation: rules

Core's seams for the navigation module (navmesh, crowd, guard brain), which lives in the modules repo.

## Seams only
- **Do not move navmesh, crowd or guard code into core.** The module loads its WASM in a lazy worker, so only a scene with nav nodes downloads it.
- **Add what the module needs to the one SDK slice `sdk/gameWorld.js`.** Collider triangles come from `colliderSpec` through `colliderGeometry`, so the navmesh matches the physics.
- **Patrol reads the Path object through `api.paths`, never a copied point list.** Editing the path must change the patrol. (`path/pathRuntime.js`: `pathOf`)
- **`api.isAuthority()` is the kit authority.** A module that picks its own stepper must agree with it (lowest id in Play).

## Enemy entry points
- **Keep "Make this an enemy..." listed with the module absent.** It offers the gallery install, then opens the module's sheet. (`npcEntry.js`)
- **`set_npc` calls the module's registered `apply`, the sheet's own recipe.** The agent and the person must build the same guard. (`ai/npcTools.js`)
