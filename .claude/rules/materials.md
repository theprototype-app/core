---
paths:
  - "src/lib/material*.js"
  - "src/lib/gltfLook*.js"
  - "src/components/menu/MaterialMapSlots.svelte"
---
# Materials: rules

Material slots, sharing, map slots, the type switch and its undo entry, texture swaps, look animation in a GLB export.

## Slots and the wire
- **Read materials through `materialsOf` / `materialAt`, never `object.material`.** An object may hold a slot array, and every texture, param and colour path is slot-aware. (`materialsHandler.js`)
- **Send `slot` only when it is non-zero.** A single-material edit then stays readable by older peers. (`materialsHandler.js`: `applyMap`, `recordMaterialChange`)
- **The `materials` message carries the slot array and `geometry.groups` together.** three renders slot N by walking the groups; an array material with no groups draws nothing. (`materialsHandler.js`: `setObjectMaterials`, `applyMaterials`)
- **Autosave carries slot arrays beside the GLTF.** GLTF returns a material array as a Group of single-material meshes (pixel-identical but slotless), so `multiMaterial` replaces its GLTF twin on restore, keyed by the `__uuid` stamp. (`autosave.js`: `restoreMultiMaterial`)
- **New per-object material state: check the wire, autosave, sessions and undo.** They share no serializer.

## Sharing and the type switch
- **Do not add a message for material sharing.** Two objects hold one material matched by an id that is scene data; the sender fans out the per-object messages receivers already understand, and `startMaterialSharing` re-unifies by id whenever the scene changes. The id must survive every carrier (wire, autosave, sessions, undo, GLTF rebuild). (`materialSharing.js`)
- **The type switch hands the new instance to the sharers.** It is the one op that replaces the material instead of writing into it, so it alone would silently break a share. (`materialsHandler.js`: `switchMaterialType`)
- **The type-switch undo entry never drops image data.** Under `SNAPSHOT_LIMIT` it is a plain payload; over it the images are held by reference and undo/redo re-serializes them, so the `materials` message has the same shape either way. (`materialsHandler.js`: `typeSwitchEntry`, `typeSwitchPayload`; `history.js`)
- **A hook on `recordMaterialChange` reads state in a `queueMicrotask`.** Callers disagree on order: `setMaterialParam` records before mutating, the colour picker mutates first and records at the end of its gesture. A synchronous read is right half the time; suspect this for anything that observes a funnel. (`materialsHandler.js`)

## Texture swaps
- **Replace a map through `copyTextureParams`, capturing the old map before `dispose()`.** Keeping only `colorSpace` flips `flipY` (glTF false, CanvasTexture/TextureLoader true: a permanent mirror once exported), turns Repeat wrap into ClampToEdge, and drops the texture transform, `channel`, anisotropy and filters. (`materialMapTextures.js`)
- **UV-to-pixel mapping branches on `flipY`.** With `flipY = false`, canvas y = v*h, not (1-v)*h. (`uvEditor.js`: `canvasY`)

## Map slots
- **Fill map slots through `setObjectsMapSet`.** It is the one seam for a generator, and it carries the `materialmaps` history kind. (`materialMaps.js`)
- **A map is an inline png, jpeg or webp data URL, never a remote URL.** (`materialParamRules.js`)
- **Keep a map's URL in the WeakMap, not in `userData`.** GLTF extras would write the image a second time. (`materialMapTextures.js`)
- **A texture transform is clone-on-write per material.** three shares one texture across slots, so an edit on a texture the material does not own takes a clone first. (`materialMapTextures.js`)
- **A slot set is newest-wins by token, and Remove goes through `mapSlotFilled`.** Decode is async: a slower older pick must not land last, and a remove must beat a load in flight. (`materialMapTextures.js`)
- **Setting a value map lifts `metalness` / `roughness` / `emissive` in the same undo step.** A map multiplies the value, so a map times 0 draws nothing. (`materialMaps.js`)
- Suites: unit `materialParamRules`; e2e `material-map-slots`.

## Look animation in a GLB export
- **Read all three GLTFExporter material cache keys.** They are `uuid`, `uuid:true` and `uuid:false`. (`gltfLookExport.js`)
- **Pass animations per root to GLTFExporter.** Without `bakedForExporter` a several-object export loses all authored movement silently. (`fileHandler.svelte.js`)
- **Look animation does not come back on re-import.** GLTFLoader ignores `KHR_animation_pointer`; do not build a round trip on it.
- Suites: unit `gltfLookPointers`; e2e `look-animation-export`.
