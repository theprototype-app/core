# packs: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Pack references: a pristine piece travels as a stub
Files: `src/lib/packRefs.js:90` (`packRefOf`), `src/lib/packRefs.js:1209` (`startPackRefs`), `src/lib/history.js:826` (`registerReferenceSnapshot`)
- Four asset packs live on the packs repo's `main`: architecture-kit, nature-kit, props-kit, scifi-kit. `tools/meshy` spends the generation credits through one ledger.
- A piece placed from a pack carries `userData.packRef = {pack, item, path, hash, kids}` (`src/lib/packRefs.js`).
- A pristine piece travels and saves as a stub. Pristine is judged by a fingerprint over the descendants' geometry, materials and an 8x8 texture sample. The root transform is free.
- Every peer and every loader refills a stub from the pack url: fetched and parsed once per piece, textures shared. Why: one WallStone is 7.9 MB as toJSON and 555 B as a stub.
- The four paths: save and wire use stubs, autosave GLTF keeps the full tree, and undo keeps the stub through `history.registerReferenceSnapshot`.
- The undo snapshot hook is registered from `startPackRefs` by a dynamic import. Restore needs nothing extra: the stub scan refills it.
- A scene load ends a running simulation first.
- Suites `pack-refs`, `pack-undo`.

## Walkable level templates built from packs
Files: `scripts/level-templates.cjs:5` (`kit` type), `scripts/author-templates.cjs:1`, `tests/e2e/level-templates.test.cjs:1`
- The three walkable General templates come from `scripts/level-templates.cjs` through author-templates' `kit` object type, with `seed: false`.
- Suite `level-templates`. `LIVE=1` runs it against a build's own feed and the pack CDN.

## Functional pack items: the behavior spec and triggers
Files: `src/lib/behaviorCore.js:46` (`normalizeBehavior`), `src/lib/behaviorCore.js:21` (`PROXIMITY_RADIUS`), `src/lib/behaviorCore.js:23` (`KNOCK_SPEED`), `src/lib/packBehavior.js:197` (`triggerBehavior`), `src/lib/sdk/behavior.js:18` (`api.behavior`)
- `behaviorCore.js` is pure (with vitest); `packBehavior.js` is the runtime.
- Nothing autoplays: an animated import registers with its clip selected and not playing. The first play schedules the action.
- A pack row, or a GLB's `scene.extras.behavior` (the row wins), may carry `behavior {type: door|toggle|oneshot|loop, clip, closeClip?, trigger: click|proximity|knock, autoplay, sound?, collider?}`.
- The item shows its rest pose in Edit. Triggers work in Interact and Play only, through moduleSDK's one click dispatch (desktop click, Play tap, VR laser and poke).
- Proximity is 1.5 m. A knock is a VR hand moving at 0.6 m/s or faster.
- `loop` + `autoplay` means ambient, and it runs in Interact and Play only.
- There are five game sounds: door, gate, slide, lever, lid.
- The Explorer shows a play badge on such items. The Animation panel previews locally (not replicated).
- Modules use `api.behavior {list, state, trigger}`.

## Functional pack items: state on the wire and colliders
Files: `src/lib/packBehavior.js:208` (`behavior` send), `src/lib/wireValidate.js:493` (`behavior` row), `src/lib/peerScenes.js:621` (ROOM_SCOPED `behavior`), `src/lib/animatedImports.js:190` (`behaviorState` on `objectfile`), `src/lib/behaviorCore.js:214` (`frameSlabs`)
- State is the `behavior` message `{uuid, on, at (sessionNow), from, n}`: latest-wins, ROOM_SCOPED, with a wireValidate shape. Every peer derives the pose from the stamp.
- A late joiner gets `behaviorState` on its `objectfile`.
- Behavior state is runtime only: never saved, never undone.
- The frame becomes custom slab colliders with the doorway cut out. Each moving node gets a following kinematic box while a sim runs.
- A sim's "simulate the selection" fallback skips functional items.

## animRef: an animated pack file is saved by reference
Files: `src/lib/animatedImports.js:1614` (`animRefOf`), `src/lib/animatedImports.js:1399` (`animRef` restore)
- An animated import that is a pack file saves `animRef {pack, item, path}` instead of 0.5-1.4 MB of base64.
- Restore fetches it once per url.
- An older core loads such a door as nothing.

## Kit instancing
Files: `src/lib/kitInstancing.js:403` (`registerBatchPass` call), `src/lib/kitInstancingCore.js:12` (`CELL_METRES`), `src/lib/kitInstancingCore.js:91` (`ineligible`), `src/lib/packRefs.js:931` (`kitMeshSource`), `src/lib/kitInstancing.js:46` (`kitInstancingEnabled`)
- `kitInstancing.js` (runtime) + pure `kitInstancingCore.js`: every pristine copy of a pack piece draws as one InstancedMesh per template mesh.
- It is render-time only, through lod.js `registerBatchPass`, which runs after the LOD swaps. The tree, picking, physics and serializers are untouched.
- packRefs records which template mesh each copy cloned (`kitMeshSource`).
- Excluded copies: selected, hidden, transparent, recoloured or edited.
- Members are frustum-culled one by one, in 128 m columns.
- It is a local pref, Settings > Performance "Draw repeated kit pieces together", default on.
- Measured gain: the Tavern went from 394 to about 135 draw calls in the headset analogue.

## Level templates and their perf scripts
Files: `scripts/perf-levels.cjs`, `scripts/level-views.cjs`, `scripts/level-templates.cjs`, `scripts/templates/architecture-shell-greybox.cjs:8` (`remote: false`)
- `scripts/perf-levels.cjs` and `level-views.cjs` measure the General-tab levels per viewpoint.
- The levels live in `scripts/templates/<slug>.cjs` and are listed by `scripts/level-templates.cjs`. There are six: Castle, Forest, Tavern, Wizard's Tower, Market Square and the kit Architecture shell.
- The Architecture shell's greybox stays the offline seed through the author-templates `remote: false` def field.

## A level with no dynamic body starts no simulation
Files: `tests/unit/levelTemplates.test.js`
- A level with no dynamic body starts no simulation, so its walker collides with nothing. Every kit level ships a crate or a barrel for that reason (levelTemplates unit test).

## Known, not fixed: nested imports and moves during the placeholder
Files: none named in the source
- A nested import (a Group with children) doubles its offset on peers: the receiver parents it under the import root and adds the root position again per level. Kits ship flat to stay clear.
- A `move` landing while the peer still shows the loading placeholder is lost.
