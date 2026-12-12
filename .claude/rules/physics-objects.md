---
paths:
  - "src/lib/spawner.js"
  - "src/lib/transientObjects.js"
  - "src/lib/colliderSpec.js"
  - "src/lib/colliderEdit.js"
  - "src/lib/colliderHelpers.js"
---
# Physics objects: rules

Objects made during a run (spawner, transient copies) and collider shapes. The step and authority: `physics.md`.

## Spawner and transient objects
- **Give an object created during a run its body with `physicsAddBody`.** `startSimulation` walks `group.children` once, so a later object is inert. (`spawner.js`; e2e `flow-spawner`)
- **Enforce spawn caps in the spawner, never trust node params.** A trigger edge is not a rate limit: a held key re-stamps several times a second. (`SPAWN_MAX_ALIVE_DEFAULT`, `SPAWN_HARD_CEILING`, `SPAWN_MAX_PER_FIRE`, `SPAWN_MIN_INTERVAL_MS`)
- **The initiator spawns; peers receive the ordinary `duplicate` with an additive field.** Do not add a message type.
- **Route every path per-object state travels on through `transientObjects.js`.** Wire, sessions, autosave and undo (nothing recorded) are decided there in one place. (`markTransient`)
- **Leave transient copies out of autosave with the read-only `exportView`, never by hiding them.** The GLTF export has no per-child filter, and a hide leans on `onlyVisible`. (`autosave.js`)
- **Sweep transients before `stopSimulation` reads `beforeStates`.** Otherwise the copies land in the undo entry and broadcast a `move` for an object that no longer exists. (`removeTransientObjects`)

## Colliders
- **Build every collider shape from `colliderSpec.js`.** The viz, the guest's query world and the SDK's `colliderGeometry` read the same spec; a second builder drifts from what is drawn.
- **After a write to `userData.physics`, call `physicsShapeChanged(uuid)`, locally and in the remote `objectParameters` applier.** Shapes swap mid-run with no restart, so joints and velocity survive; without the call the running world keeps the old shape. (e2e `collider-live`)
- **Give a decoration group an explicit custom collider, or none.** Every top-level object becomes a fixed body, and a group's default collider is the box of all its children: one invisible wall around the whole set.
- **Keep custom collider data under `CUSTOM_MAX_FLOATS`.** Verts and pieces ride `userData.physics` on the wire and in saves.
