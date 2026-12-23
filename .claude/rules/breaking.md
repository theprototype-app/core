---
paths:
  - "src/lib/breaking/**"
  - "src/components/menu/inspector/BreakSection.svelte"
  - "src/lib/ai/propPaths/areas/breakable.js"
  - "src/lib/rig/weightsWorker.js"
  - "tests/unit/break*.test.js"
  - "tests/unit/fractureCore.test.js"
  - "tests/e2e/breaking*.test.cjs"
---
# Breakable things: rules

A thing with `userData.breakable` comes apart when it is hit hard enough while the scene runs. The physics step and who owns it: `physics.md`. The wire: `replication.md`.

## Who decides, what is shared
- **One peer decides which pieces are out; everybody else takes its list.** That peer steps the physics (`decides()` in `softbody/tearRuntime.js`), runs `strike` and sends `breakhit` with piece numbers. A receiver never works a hit out for itself, or two people get different holes. (`breakRuntime.js`: `blow`, `applyBreakHit`)
- **How the pieces fly is each device's own; which are out is not.** Rubble has its own small physics world. The scene and people push rubble, rubble never pushes them, so no other code may read where a piece lies on this device. (`rubble.js`)
- **The rubble world steps with plain `world.step`.** `simWorld` and `stepWorld` (`physics-engine.md`) keep the shared bodies the same after a rapier upgrade; rubble shares nothing, and its sizes were chosen by eye with the plain step.
- **A break of one thing by another's rubble goes through the deciding peer too.** (`landed`, the `chain` setting)
- **The same mesh, settings and seed must give the same piece numbers on every device.** In the cutting use `random(seed)`, never `Math.random` (dust and sounds may), and let `low` (phone, headset) make faces plainer but never change the pieces. (`fractureCore.js`, `cutUp.js`; unit `breakRubble`)
- **Glass is cut from its first hit, so its pieces exist only after that hit.** Everything that needs pieces must cope with none yet: the pane opens at once and the blows wait in `it.blows`. (`ready`, `blow`)
- **Check every field of a received hit in `hitOf`, and keep only what it returns.** It takes each piece once and drops the rest. The sender runs its own hit through it as well, so nobody holds a hit the others refused. (`breakCore.js`; units `breakWire`, `breakLimits`)
- **Keep the limits where they are applied:** `MAX_PIECES`, `MAX_TRIANGLES`, `MAX_HITS`, `MAX_THINGS`, `RESETS`, `MENDS`, `HEAVY`. They hold whatever the settings, a graph or a message ask for.

## A run leaves nothing behind
- **Never write to the authored meshes, their materials or the saved settings during a run.** While a thing is broken its own meshes are left out by layer mask between the scene's `onBeforeRender` and `onAfterRender`, and one extra mesh is drawn. Hiding with `visible` would leak into saves and to peers. (`onBefore`, `onAfter`, `dress`)
- **Stop makes everything whole again, and there is no undo entry for a break.** Only `setBreakable` records undo: one entry and one `objectparams` message a change. The Inspector and the AI both write through it. (`breakSet.js`)
- **A late joiner gets the full list through `breakPayloads`.** It may arrive before the scene: such hits wait in `early`. (`wire/handshake.js`: 'broken things')

## Colliders and contacts
- **A broken thing's colliders come from `standing`, and every change ends in `settleShape`.** It gives the shape a new `rev` and calls `physicsShapeChanged`; without that the hole stays solid. `spec` returning null means nothing stands: the body is switched off, not removed. (`softbody/softLoad.js`, `physics.js`)
- **Do not break anything while `physics.js` reports contacts.** Colliders cannot change during the step: `met` only notes the contact, `stepped` acts on it after. (`breakContact.js`)
- **A thing whose physics is dynamic breaks all at once; piece by piece needs static.** The Inspector says so and offers the switch. (`contact`: `all`, `BreakSection.svelte`)
- **Only a thing at the top of the scene breaks, never a part of a group.** `whyNot` says what cannot (bones, no solid mesh, too many triangles); ask it, do not repeat its tests.
- **A breakable thing is left out of kit instancing.** An instance has no mesh of its own to leave out of the picture. (`kitInstancingCore.js`)

## What stands and what falls
- **After every hit ask `weak`, not only `unheld`.** `unheld` finds what no longer reaches its hold; `weak` also brings down pieces that hang on by a corner and all that stands on a thin neck. Without it slabs balance on slivers. (`breakCore.js`: `HANGS`, `NECK`)
- **A loose piece may be frozen to save bodies only when it lies on something.** `lies` and `rests` check that, and `drop` lets it fall again when its hold goes. Slow is not enough: a piece at the top of its way is slow too, and would hang in the air. (`rubble.js`: `picture`, `room`)
- **Rubble keeps to `BUDGET`** (bodies, shapes and steps a second, by device). Past it, resting pieces become drawn only, the oldest first.

## Drawing and loading
- **All pieces of a thing are one mesh.** Standing pieces keep their numbers and only loose ones are written each frame, so a big wall costs one mesh, not one a piece. (`breakDraw.js`)
- **Cut in the worker, through `piecesOf`.** A big wall takes seconds. `cutKey` must hold everything that changes the pieces, or an edited thing breaks into its old shape. The worker file also makes rig weights: keep both jobs working. (`breakPieces.js`, `rig/weightsWorker.js`)
- **Nothing here is boot code.** Boot files reach it through `softNow()` and `loadSoft()` (`softbody/softProps.js`), the rest through `breakNow()` and `loadBreaking()`. A new static import from outside fails `check-lazy-groups.cjs`. (`softbody/softLoad.js`)
- **Dust, crumbs and sounds are built in code from the hit, on each device.** No files, no messages. (`breakCrash.js`)

## Checks
- `breaking` (two people and a late joiner), `breaking-edit` (Inspector, AI, menu), `breaking-views` (pixels); units `breakCore`, `breakRubble`, `breakLimits`, `breakWire`, `breakAi`, `fractureCore`.
