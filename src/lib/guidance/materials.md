# materials: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Material slots in materialsHandler
Files: `src/lib/materialsHandler.js:80` (`materialsOf`), `:92` (`materialAt`), `:452` (`applyMap`), `:293` (`setObjectMaterials`), `:350` (`addMaterialSlot`), `:194` (`applyMaterials`), `:21` (`copyTextureParams`), `:738` (`switchMaterialType`)
- `materialsHandler` owns textures, params and color, and all of it is slot-aware: read materials through `materialsOf` / `materialAt`, never `object.material` directly.
- `applyMap`, `setObjectsTexture`, `removeObjectTexture` and `recordMaterialChange` take an optional `slot`, and the `map` message carries `slot` only when it is non-zero. Why: older peers are unaffected by a single-material edit.
- The `materials` message (`setObjectMaterials` / `addMaterialSlot` / `applyMaterials`) carries the slot array and `geometry.groups` together. Why: three renders slot N by walking the groups, and an array material with no groups draws nothing.
- `copyTextureParams` preserves sampler state across a map swap.
- `switchMaterialType` refuses a multi-slot object. Why: switching would collapse the slot array.
- Per-triangle slot tags (`mi`) inside the mesh editor: see src/lib/guidance/mesh-edit.md, "Per-triangle tags: slot and UV".
