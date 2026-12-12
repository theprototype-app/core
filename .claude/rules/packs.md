---
paths:
  - "src/lib/packRefs.js"
  - "src/lib/packBehavior.js"
  - "src/lib/behaviorCore.js"
  - "src/lib/sdk/behavior.js"
  - "src/lib/kitInstancing*.js"
  - "scripts/level-templates.cjs"
---
# Packs: rules

Asset pack pieces (stubs, functional items, kit instancing) and the kit level templates built from them.

## Pack references
- **A pristine pack piece saves, autosaves and travels as a stub, never as its tree.** One wall piece is megabytes as `toJSON` and a few hundred bytes as `userData.packRef`; every peer and loader refills the stub from the pack url. A new serializer or wire path must write the stub too; the root transform is free and does not make a piece non-pristine. (`packRefs.js`: `packRefOf`, `packStubPatches`) Suite `pack-refs`.
- **Undo keeps the stub through `history.registerReferenceSnapshot`, registered from `startPackRefs` by a dynamic import.** A static import would pull packRefs into history's import tree; restore needs nothing extra because the stub scan refills. Suite `pack-undo`.

## Functional items (doors, toggles, loops)
- **Nothing autoplays in Edit.** An animated import registers with its clip selected and not playing, the item shows its rest pose, and triggers (and `loop` + `autoplay` ambience) run in Interact and Play only.
- **Route every trigger through the module SDK's one click dispatch.** Desktop click, Play tap, VR laser and poke all arrive there; a second listener misses some of them. (`packBehavior.js`: `triggerBehavior`)
- **Behavior state is runtime only: never saved, never undone.** It is the `behavior` message `{uuid, on, at, from, n}`: latest-wins, room scoped, with a `wireValidate` shape; every peer derives the pose from the session-clock stamp, and a late joiner gets `behaviorState` on its `objectfile`. Do not send poses.
- **A simulation's "simulate the selection" fallback skips functional items.** Their colliders are custom frame slabs with kinematic followers on the moving nodes. (`behaviorCore.js`: `frameSlabs`)
- **An animated pack file saves `animRef {pack, item, path}`, not base64.** Restore fetches once per url. A build that does not know `animRef` loads such an item as nothing, so do not change the field's shape. (`animatedImports.js`: `animRefOf`)

## Kit instancing
- **Instancing is render-time only.** It runs through `lod.js` `registerBatchPass`, after the LOD swaps; the tree, picking, physics and serializers must stay untouched, and only pristine, unselected, opaque copies take part. (`kitInstancing.js`; `kitInstancingCore.js`: `ineligible`)

## Levels
- **Every kit level ships at least one dynamic body (a crate or a barrel).** A level with no dynamic body starts no simulation, so its walker collides with nothing. Unit test `levelTemplates`.
- **Ship kits flat.** A nested import (a Group with children) doubles its offset on peers: the receiver parents it under the import root and adds the root position again per level. Known, not fixed.
- **Do not rely on a `move` reaching a peer that still shows the loading placeholder.** It is lost. Known, not fixed.
