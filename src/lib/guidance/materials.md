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

## Material sharing: two objects, one material, by id
Files: `src/lib/materialSharing.js:217` (`startMaterialSharing`), `src/lib/materialsHandler.js:789` (type swap hands the instance to sharers)
- `src/lib/materialSharing.js` lets two objects hold one material, matched by id. The id is scene data.
- The id survives every carrier (wire, autosave, sessions, undo, GLTF rebuild). Why: `startMaterialSharing()` re-unifies by id whenever the scene changes.
- The sender fans out the per-object messages a receiver already understands, so the wire is byte-unchanged. No capability-gate entry and no older-peer handling is needed; do not add a new message for sharing.
- `materialsHandler`'s material-type swap is the one op that replaces the instance instead of writing into it, so it must hand the new instance to the sharers too.

## The type-switch undo entry
Files: `src/lib/materialsHandler.js:871` (`typeSwitchEntry`), `src/lib/materialsHandler.js:913` (`typeSwitchPayload`), `src/lib/history.js:24` (`SNAPSHOT_LIMIT`)
- The type-switch undo entry carries the whole material before and after (`typeSwitchEntry`: rest + images + `mapDataUrls` + userData urls).
- While the entry is under `history.SNAPSHOT_LIMIT` (5 MB) it is a plain payload.
- Over the limit the image data is held by reference (TextureSource plus url strings, never dropped), and undo / redo re-serializes it through `typeSwitchPayload`.
- The `materials` message has the same shape either way.

## Material map slots
Files: `src/lib/materialMaps.js:246` (`setObjectsMapSet`), `src/lib/materialMapTextures.js:301` (`mapSlotFilled`), `src/lib/materialParamRules.js:112` (`MAP_SLOTS`), `src/components/menu/MaterialMapSlots.svelte`
- `lib/materialMaps.js` holds the `materialmaps` history kind, the write paths and the receivers. `setObjectsMapSet` is the one seam a generator such as PBRnxt fills.
- `lib/materialMapTextures.js` holds apply, the per-material transform and the thumbs; `materialParamRules.js` holds `MAP_SLOTS` and `guessMapSlot`; `MaterialMapSlots.svelte` is the Inspector part.
- A map is an inline png, jpeg or webp only, never a URL.
- `guessMapSlot`: the last naming word in a file name wins.
- A map's URL lives in a WeakMap, not in `userData`. Why: GLTF extras would double the image.
- A texture transform is clone-on-write per material. Why: three shares one texture across slots.
- A slot set is newest-wins by token. Why: decode is async, and a slower older pick must not land last.
- Remove goes through `mapSlotFilled`, so it beats a load in flight.
- Setting a value map lifts `metalness` / `roughness` / `emissive` in the same undo step. Why: a map times 0 draws nothing.
- Suites: vitest `materialParamRules`; e2e `material-map-slots`.

## Look animation in a GLB export
Files: `src/lib/gltfLookPointers.js:44` (`pointerTracksFor`), `src/lib/gltfLookExport.js:162` (`withLookAnimation`), `src/lib/gltfLookExport.js:50` (`LookPointerPlugin`), `src/lib/fileHandler.svelte.js:180` (`bakedForExporter`)
- `lib/gltfLookPointers.js` is pure (`pointerTracksFor`, `dropFlatSamples`); `lib/gltfLookExport.js` holds `LookPointerPlugin` and `withLookAnimation`.
- Samples come from `evaluateClip`. The export writes `KHR_animation_pointer` for material, `KHR_node_visibility`, light and the `camera.fov` channel, and camera markers become real glTF cameras.
- GLTFExporter's material cache keys are `uuid`, `uuid:true` and `uuid:false`: read all three.
- The Quest/web preset passes `lookAnimation:false` with a note.
- GLTFLoader ignores pointers, so look animation does not come back on re-import.
- `bakedForExporter`: GLTFExporter wants animations per root. Why: without it a several-object export lost all authored movement silently.
- Suites: vitest `gltfLookPointers`; e2e `look-animation-export`.
