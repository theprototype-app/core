# physics: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Spawner and transient objects
Files: `src/lib/spawner.js:35` (`SPAWN_MAX_ALIVE_DEFAULT`), `src/lib/transientObjects.js:44` (`markTransient`), `src/lib/physics.js:1104` (`createBodyFor`), `src/lib/physics.js:1207` (`physicsAddBody`)
- `startSimulation` walks `group.children` once, so an object created during a run is inert unless it gets a body mid-sim. The spawner does that through `createBodyFor`.
- `createBodyFor` is shared with `physicsAddBody`. Never make a second copy. Why: the block encodes four conventions a copy would drift on: world-aligned starts with `initialQuat` compensating, hull-at-origin versus primitive-at-AABB-centre, sleep-off, and animated-becomes-kinematic. Check any change with a byte-identical `physicsDebug` parity comparison.
- `transientObjects` is the leaf holding `userData.transient` and, in one place, all four paths per-object state travels on: the wire (an additive field on the existing `duplicate`), sessions, autosave and undo (nothing recorded).
- Autosave leaves spawner copies out through a read-only `exportView` (see src/lib/guidance/export.md, 'Read-only export view'). Why: the GLTF export has no per-child filter, and hiding the copies instead would lean on `onlyVisible`.
- The transient sweep runs before `stopSimulation`'s beforeStates loop. Why: otherwise the copies land in the transformSet undo entry and broadcast a `move` for an object that no longer exists.
- Caps are enforced in the spawner and never trusted to node params: per-node maxAlive 32 (`SPAWN_MAX_ALIVE_DEFAULT`), a global 200 across every spawner (`SPAWN_HARD_CEILING`), 20 per fire (`SPAWN_MAX_PER_FIRE`), and a 100 ms floor under the authored interval (`SPAWN_MIN_INTERVAL_MS`). Why: a trigger edge is not a rate limit; a held key re-stamps several times a second.
- The `spawn` node acts on the stamp edge inside the `actionSeenAt` family.
- The initiator spawns and peers receive the ordinary `duplicate`. There is no new message type.
- Suite: e2e `flow-spawner`.

## Physics step and bodies
Files: `src/lib/physics.js:1705` (`holdBody`), `:1639` (`kinematicTargetOf`), `src/components/menu/SimControls.svelte`
- Rapier steps as a flowRuntime post-tick hook: flow poses -> kinematic targets -> step -> write-back.
- Fixed-timestep accumulator: 1/60, at most 8 substeps. Why: sim time tracks real time under throttled rAF.
- Flow-animated objects are kinematic bodies with slerp-interpolated substep targets.
- Dynamic bodies have sleep off and movement-gated broadcasts.
- Drag and throw go through `holdBody` / `releaseBody`.
- External writes are detected by write-back deviation and give a 250 ms kinematic hold.
- Hull colliders are opt-in via `userData.physics`. UI: the Inspector Physics section, the `SimControls` HUD and the `P` key.
- The velocity node reads the local `objectSpeeds` feed (`src/lib/flowRuntime.js:3961`): near-exact per step on the initiator, about 10 Hz move deltas on peers.
- `moveSmoothing.js` is receiver-side interpolation of a remote physics stream.

## Colliders from colliderSpec
Files: `src/lib/colliderSpec.js:17`, `src/lib/physics.js:729` (`rebuildColliders`), `:765` (`physicsShapeChanged`), `:680` (`liveParamsJson`), `:274` (`PHYSICS_MATERIALS`), `src/lib/colliderEdit.js:27`, `src/lib/colliderHelpers.js:19` (`showColliders`)
- Every collider shape is built from `colliderSpec.js`, the one source of truth shared with the viz, relative to the current body pose.
- Because of that, `rebuildColliders` / `physicsShapeChanged` swap shapes mid-sim: no restart, joints and velocity survive.
- `liveParamsJson` covers collider / sensor / freeze / material / mass. Both the Inspector `setPhysics` and the remote `objectParameters` applier must poke it.
- Sensors are trigger volumes (pass-through). Pairs are collected in both directions and deduped per frame, then fire `fireObjectEnter` / `fireObjectExit` replicated stamps.
- `PHYSICS_MATERIALS` presets: ice, rubber, wood, metal. Freeze axes use `setEnabledRotations` / `setEnabledTranslations`.
- Custom colliders are compound: one convexHull per shell, with verts + pieces stored on `userData.physics` (1200-float cap).
- They are authored by `colliderEdit.js`, which runs the real Edit Mesh tool on a scene-root proxy (see src/lib/guidance/mesh-edit.md, "Face edit core: ops, gizmo, proxies").
- The collider node overrides the Inspector pick: shape `'object'` hulls the wired source object, plus sensor and scale.
- `colliderHelpers` draws scene-root wireframe proxies from the same spec: green, amber for sensors. `showColliders` is a local pref plus a per-object union. It follows per frame from Scene's useTask and is hidden in wireframe view mode.

## Scene physics singleton
Files: `src/lib/scenePhysics.js:157` (`normalizeScenePhysics`), `:342` (`setScenePhysics`), `:400` (`scenePhysicsSnapshot`)
- `scenePhysics.js` is the whole shared physics config: `{gravity, ground{enabled,height,friction,restitution}, bounds{limit,action}, material, damping, ccd, timeScale, play{interaction,grounded,simOnPlay}}`.
- It is a latest-wins `scenephysics` singleton (the sceneMusic shape), applied at world create and live.
- The play block lives here with the message `type` unchanged, not in a second singleton. Why: no new dispatch case, canApply entry, handshake work or handleDisconnected cleanup.
- `normalizeScenePhysics` is the one boundary and holds every clamp.
- `setScenePhysics` merges nested blocks and stamps monotonically. Why: a gesture writes several times per millisecond.
- `scenePhysicsSnapshot` / `scenePhysicsRestore` return null at defaults, so a default scene writes no key (sessions.js uses them).

## Throw velocity
Files: `src/lib/throwVelocity.js:74` (`velocityFromSamples`), `:57` (`clampThrow`)
- `throwVelocity.js` imports THREE only. It is shared by the gizmo release, play mode and the `throw` applier.
- Angular velocity comes from a quaternion delta. Why: Euler differencing is wrong across a wrap and wrong in general (YXZ couples the axes).
- Clamp by magnitude, never per component. Why: per-component clamping rotates the throw (4.6 degrees off on a skewed vector).

## Dual simulators: the lower peer id keeps the world
Files: `src/lib/simAuthority.js:55` (`simulateVerdict`), `src/lib/physics.js:2806` (`applySimulate`), `:2636` (`stopSimulation`), `:1732` (`maybeSimOnPlay`), `:104` (`remoteSimulating`), `tests/unit/simAuthority.test.js`
- `simAuthority.js` imports nothing. `simulateVerdict` ends a dual-simulator race as one pure function of four facts (are we simulating, our id, their id, who we thought was stepping the world) -> `keep | yield | adopt | clear | ignore`.
- The lower peer id keeps the world. Both sides compute it from data they already hold, so no round trip and no new message decides it.
- It is the same tie-break the football module's `isAuthority()` falls back to with no sim running, so core's winner and a module's fallback authority are one peer by construction. Keep them the same.
- `applySimulate` is the only place the rule can live. Why: a peer cannot know it is racing until the other side's message lands (which is what `maybeSimOnPlay`'s guard is still waiting for).
- `ignore` keeps a spectator honest: told about two simulators it keeps the lower id, and a stop from a peer it was not watching must not blank `remoteSimulating`. Why: that store arms the knock probes and play-mode grab.
- Yielding is `stopSimulation({yielded: true})`. Quiet alone is not enough (see the physics gotcha on yielding).
- `keep` also answers with our own start. Why: redundant in an ordinary race where the two starts cross, but it is the only thing that reaches a peer that never heard ours (one that travelled in after the run began: the push rides `sendHandshake` and is not repeated on arrival).
- The rule is additive: a message with no `peerId` takes the old path verbatim.

## Play mode interaction and settings
Files: `src/lib/playInteract.js:548`, `src/lib/playSettings.js:101` (`resolvePlaySettings`), `src/lib/hudMinimap.js:27` (`playMarkers`), `src/components/play/PlayReticle.svelte`
- `playInteract.js` is play mode's own input path, deliberately not a lift of Scene's pick. Why: the editor's select branch is a short stationary click, its `$isLocked` bails guard six editor modes, and play mode's ray is NDC (0,0) every frame.
- The hold is a smoothed kinematic target. Why: `kinematicTargetOf` plus the slerped substep feed are already the other half of that spring, so smoothing the target costs no rapier surface and makes mass legible.
- A tap under 180 ms fires `fireObjectClick`.
- `resolvePlaySettings(scene)` is the shared play block overridden field by field by scene-root `userData.play` publishers, in a deterministically sorted scan. Why: children order is per-peer, so an unsorted scan resolves differently on two peers.
- `grounded` is honored in PointerLockControls. `playMarkers` generalises the minimap's two hardcoded object names.
- `PlayReticle.svelte` is the crosshair, presentation only.

## Joints
Files: `src/lib/joints.js:55` (`sceneJoints`)
- Joints are replicated `sceneJoints` defs: weld, and revolute with motor.
- Anchors are object-local and converted to body-local at sim start. They anchor on the object's origin (`userData.origin`).
- Wire: `jointcreate` / `jointdelete` plus a `getjoints` handshake. Undo: the `'joint'` history kind. Deleting an object cascades on the sender side. Sessions persist joints.

## A hand knocks a body: the pure maths
Files: `src/lib/knockMath.js:94` (`contactOf`), `src/lib/knockMath.js:127` (`knockResponse`), `src/lib/knockMath.js:151` (`cooldownStep`), `src/lib/knockMath.js:30` (`PROBE_WINDOW_MS`)
- `knockMath` is the pure leaf of `src/lib/knock.js` + `knockMath.js`: it imports only THREE and `throwVelocity`. Keep stores, scene and wire out of it.
- The probe ring holds 6 samples over 100 ms.
- `contactOf` tests a sphere against a bounding sphere; `approach` is the closing speed along the normal.
- `knockResponse` computes `v' = v_body + n * approach * gain` with an infinite-mass hand. Spin comes from the tangential slip. Why: a sphere contact is central, so `r × Δv` is zero by construction.
- `cooldownStep` is the per-probe, per-body cooldown.

## Knock runtime, wire message and prediction
Files: `src/lib/knock.js:345` (`type: 'hit'` send), `src/lib/physics.js:1901` (`applyHit`), `src/lib/peerHandler.svelte.js:1734` (`hit` receive), `src/lib/scenePhysics.js:51` (`knock` block), `src/lib/sessionClock.js:174` (`sessionNow`)
- `knock.js` is the runtime. VR hands arrive through a seam that `Scene.svelte` passes in; knock.js never imports vrControls.
- The desktop camera is a 0.35 m head probe. Both probes are carried into the objects group's frame.
- The hitter broadcasts `{type:'hit'}`, whoever it is. The initiator applies it with `physics.applyHit`, the sibling of the throw: `clampThrow` plus the scene's `maxSpeed`, and CCD over 5 m/s.
- A non-initiator predicts locally behind `knock.predict` and withdraws the prediction after 400 ms.
- `hit` is content: gateable and room-scoped. Its `by` is stamped from the connection, never trusted from the sender.
- The `at` of a `hit` is `sessionNow()`. Why: it is folded into the trigger log beside every other stamp, so it has to be on the session clock, not the sender's raw clock.
- `scenePhysics` carries the nested `knock` block with `enabled:false`. Why: that default is what keeps every saved scene byte-identical.
