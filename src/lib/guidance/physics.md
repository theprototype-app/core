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

## A walk that starts inside something solid is lifted out
Files: `src/lib/charController.js:532` (`START_LIFT`), `tests/unit/walkerStartLift.test.js`
- A walk start (capsule not where it was left) inside something solid is lifted out up to 0.3 m (`START_LIFT`, the autostep height) by a downward shape cast. Taller is a wall and is left to the controller. The per-frame walk never runs the check.

## A level or downward walker move that rose is capped
Files: `src/lib/charController.js:518` (`capRise`), `src/lib/charController.js:443` (`surfaceUnder`), `tests/unit/walkerUpkick.test.js`, `tests/e2e/walker-step-off.test.cjs`
- A move asked level or down (`wantY <= 0`) that rose is capped by `capRise` at where the capsule rests on the ground under its end (a ray, `surfaceUnder`). Why: rapier's controller kicks the capsule up 3 to 12 cm on large cuboid floors (the 1000 m slab, a Box floor from about 50 m); trimesh does not.
- No cap on a step up, a moving body, water, a push or no ground found. A capped move that ends on the floor is `grounded`. Vitest `walkerUpkick`; e2e `walker-step-off`.

## The character controller collides with sensors unless told not to
Files: `src/lib/charController.js:419` (`EXCLUDE_SENSORS`), `src/lib/behaviorCore.js:234` (`MIN_SLAB`), `tests/e2e/walker-sensors.test.cjs`
- Rapier's KinematicCharacterController collides with sensors unless the query passes `EXCLUDE_SENSORS`. Why: the walker treated every grass patch, flower bed, rug and trim as a wall. Suite walker-sensors.
- A frame box minus a low leaf leaves a wall over a garden gate: the passage runs to the frame top and slivers under 2 cm are dropped (behaviorCore).

## Rapier's capsule queries misread the 1000 m ground slab
Files: `src/lib/sim/groundHoles.js:18` (`GROUND_HALF`), `src/lib/charController.js:677` (`resolveWalk`), `tests/e2e/walker-step-off.test.cjs`
- Against the ground slab (GROUND_HALF 500; size matters, thickness does not) a 0.3 m capsule down-cast lands on its top 42 of 51 times, and an overlap 14 cm deep reads false. The step-down snap sank the walker 14 cm off a platform edge and the plain move 6 to 8 cm.
- `resolveWalk` judges each sub-step's end with a ray (exact at any size) and redoes a snap / stands the feet back on the surface. Any other capsule query against the ground is still exposed.

## A world that stops during Play takes every wall with it
Files: `src/lib/physics.js:2975` (`maybeHandOff`), `:1996` (`announceSelfStop`), `src/lib/simPace.js:114` (`nextFrameEma`), `src/lib/overloadGuard.js:77` (`createSlowStepWatch`), `src/lib/charController.js` (`worldHold`), `src/components/play/PlayNotices.svelte:40` (`world-held`)
- A level's walls are colliders of the world this peer steps: any stop mid-Play lets the player walk through them.
- No handoff away from an initiator in Play at all (`maybeHandOff`); the built-in flier collides there too, not only the walker.
- A stall is not slowness: the frame meter skips a lone delta over 500 ms (`simPace.nextFrameEma`); the slow-step watchdog counts a step's own compute and resets after an idle gap over 500 ms measured outside the step (`createSlowStepWatch`). A frame-gap rule would blind it to scenes whose steps are the slow part.
- A stop the app makes during Play ('too slow', 'error') holds the player (`charController.worldHold`): resolveWalk returns no step, collideRigStep takes the fly step back, look still works, no VR snap. Resume or leaving Play frees it; after Resume the walker and the flier wait for the new world's first step.
- Not held: the race yield and a scene replace (the world is elsewhere; a hold could never end).
- A new automatic stop during Play goes through `announceSelfStop`.
- Every toast is invisible in Play: `<Toasts />` lives inside `#editor-chrome`, which Play (and an embed, a play link, the play entry) hides. The hold's Play half is the `world-held` notice of `PlayNotices` (up as long as the hold, Resume button + P, since shortcuts stand down in Play). Anything a player must read needs a Play-visible surface.

## A guest's walls are a query world of its own
Files: `src/lib/sim/queryWorld.js`, `src/lib/physics.js:3565` (`playerWorldRuntime`), `:3452` (`physicsRuntime`)
- `world` exists only on the stepping peer. The walker, the built-in flier and a pack door's moving leaf ask `physics.playerWorldRuntime()`, never `physicsRuntime()` (which stays "the world this peer steps" for every authority reader). Why: a non-stepping peer in Play fell to the 'plane' tier and walked through every wall.
- It answers the stepping world, else, while a peer steps, a query world (`sim/queryWorld.js`) built from this peer's own scene with startSimulation's collider specs: every top-level object (sensors and water left out), the bodies the other peer simulates and flow-animated platforms as kinematic copies of their replicated poses, the ground slabs, the scatter.
- Stepped for queries only (no gravity, no dynamic, no events); rescanned every 250 ms or on a graph / revision / lock change (a row is rebuilt, and its spec measured, only when its key moved); freed when this peer steps, when the run stops, or 2 s after the last ask.
- A stepping peer that leaves leaves its walls (the query world stays until Play ends); a run that stops takes them. Nothing on the wire, no save, the owner unchanged.
- Touch judging is per player (sensors, kit pickups, checkpoints/portals): the player's owner decides. The host never sees a guest's capsule (the query world has no event queue), so nothing fires twice.
- A unit mock of `$lib/physics` for the walker must export `playerWorldRuntime`: vitest throws on a missing mock export and the walker's catch reads "no world".
- Cost at 368 colliders: about 0.7 ms a frame (step 0.09, scan 0.6 avg / 7 ms max every 250 ms), 393 KB of world state beside the host's 410 KB.
- `sim/queryWorld.js` is imported statically: a lazy import mints a chunk and the 900-file ceiling is exact.

## At Play entry the world is not there yet
Files: `src/lib/charController.js:1001` (`collideRigStep`), `src/lib/physics.js:294` (`warmup`), `src/lib/sim/singleFlight.js`
- sim-on-play builds the world after Play opens (imports, rapier, the build): 2.5 s solo, 5 s at N=6, over 10 s on a slow device. A new world answers no scene query until it has stepped.
- The flier (`collideRigStep`) and the walker both wait for a world that is 'coming' until it has stepped (the flier in a walk level also for sim-on-play's verdict). A fly scene with no world coming flies at once. Why: with no wait a player walked out of the level through walls that did not exist yet.
- The caps are a 30 s net for a promise that never settles; a start that is refused or fails already answers 'none'. A guest's wait (the query world) settles too: no query world once rapier is in answers 'none'.
- A suite that measures walls waits for the world first. One that measures Play entry delays rapier (`page.route(/rapier3d/)`), not the box's load.
- Rapier's `init()` is not re-entrant: two overlapping calls instantiate the wasm twice and a world built between them dies on the second ("unreachable", "memory access out of bounds" from its finalizers, a walker on the 'plane'). `physics.warmup()` is single-flight (`sim/singleFlight.js`): call it, never `RAPIER.init()` beside it.

## A run whose stepper left is taken over, not abandoned
Files: `src/lib/physics.js:3154` (`physicsPeerDisconnected`), `:3239` (`armSuccession`), `:3275` (`yieldOrphanedRun`), `:3434` (`successionDebug`), `src/lib/simSuccessor.js:51` (`pickSuccessor`), `:94` (`takeOverVerdict`), `src/lib/peerDrop.js:134` (`signalingHold`)
- Only the initiator steps. `physicsPeerDisconnected` of the stepper (its goodbye, or the reconnect window run out) arms `armSuccession`. Without it peers only clear `remoteSimulating` and the bodies freeze; the automatic handoff only moves a run away from a present initiator.
- Every remaining peer runs `simSuccessor.pickSuccessor` on what it holds: players in Play (own isLocked + `peerPlayModes`), no agent page, no viewer under a roles map (the cloud gate drops a viewer's `simulate`/`move`), never itself while its own signalling is down; an admin first, else the lowest id (the race rule's tie-break, so two starts end in the same winner). Not `sessionHost`: null on the host, the host's id elsewhere = two picks.
- The pick starts through the handoff path (`startSimulation({handoff})`) with the poses the move stream left and a velocity per body from the stream's last two poses (`noteRunPose`, fed from peerHandler's `move` branch; a stopped body is at rest).
- It announces with the ordinary `simulate` (+ `handoff: true`, no toast) and repeats at 3/8/16/30 s, for a peer that still watches the old stepper and would `ignore` a higher-id claim.
- 30 s hold against an automatic handoff away. `takeOverVerdict` refuses while any stepper is known here. Receivers keep `simulateVerdict` as it was.
- Returning peer: one that kept stepping its own run while its signalling was down finalizes nobody meanwhile (`peerDrop.signalingHold` holds its window up to 60 s). It gives the run up in `sendHandshake` before the `simulate` push (`yieldOrphanedRun`, the quiet yield) when the outage was its own (it finalized the run's last peer within `ORPHAN_SIGNAL_MS` of a signalling loss, or the heal of a link down >= 10 s) and adopts the room's run; nobody stepping 5 s later re-runs the pick. Why: the lower id would take the world back.
- After an outage longer than the window nobody relinks by themselves: the player reconnects. When both sides hold work the room's side is asked share-or-stash (an editor toast) and withholds the game's moves from the returning player until answered (sessions.gateHolds). Card: unseen while that player is in Play.
- The notice ("The game's host left. <name> now runs it.") is `showToast(..., { play: 'users' })`, only after a gap > 3 s (`stepperSeenAt`, refreshed by each pace round while the link is up); a goodbye is silent.
- Debug: `physics.successionDebug()`, `physics.maybeTakeOverSimulation()` (the refusal). Suite `play-sim-successor`.

## A stepper whose page went away hands the world over, and a silent one is replaced
Files: `src/lib/simAway.js`, `src/lib/physics.js:3041` (`hostAway`), `:3072` (`deposeSilentStepper`), `:2806` (`applySimulate`), `:3086` (`applySimVote`), `src/lib/simSuccessor.js:118` (`olderResumesPaused`), `src/lib/kit/authority.js:49` (`pickAuthority`)
- `simAway.js` is a leaf that imports nothing. A hidden tab (a phone host switching apps) runs no frames, so no steps, but its links stay up, so the leave-path succession never fires.
- Away handoff: in its `visibilitychange` (hidden) / `pagehide` / `freeze` handler the stepper hands the world over (`hostAway`, then `handOffTo`: `simhandoff`, settling moves, stop, one ordered connection) to `pickAwayTarget` of the fresh votes: a desktop first (`simvote.dev`, `deviceOf`), then the fastest frame, then the lowest id. A hidden page does not vote. It ignores the in-Play, carry and successor-hold guards of `maybeHandOff`.
- A paused run moves too, still paused: `simhandoff.paused`, then `startSimulation({handoff: {paused}})` starts paused and says so on its `simulate`. Only to a voter that sent `simvote.takesPaused` (`awayVotes`; an older build would run it), else it stays.
- `applySimVote` keeps `dev` (`readDev`); dropped, "a desktop first" never applies.
- Silent stepper: every vote round the stepper sends `simulate` + `beat: true` only if a step ran in the last `BEAT_STEP_MS` (a hidden tab's timers still fire). A spectator that heard a beat from this stepper, link open, then no beat and no body move for `SILENT_MS` (5 s) runs `deposeSilentStepper`, then the ordinary `armSuccession`. A paused stepper beats on its timer, is judged the same way, and its run moves paused.
- A stepper whose `linkaway` said hidden more than `SILENT_MS` ago is silent too, beats or not (`stepperSilent({awaySince})`).
- Never judged: a stepper that never beat (an older build); nor by a hidden page or one whose own round timer was late. A beat from the watched stepper is not a claim (`applySimulate` returns early).
- Epoch (`startEpoch`): a run that moves house (away handoff, succession: `startSimulation({handoff})`) sends `epoch` = one above the highest seen. A person's own Play sends the highest seen (at least 1), so a forced second Play beside a live run stays equal and the lower id decides. `simEpoch()` rides the handshake pushes.
- In `applySimulate` the higher epoch keeps the world, over the lower-id verdict, for both steppers and a spectator; equal or absent epochs leave `simulateVerdict` as it was.
- A page back from more than `AWAY_GAP_MS` without a step holds its steps `RESUME_HOLD_MS` (`resumeHoldMs`, in `step`), so it reads the successor's queued claim before sending a stale move; then it yields quietly and adopts. No take-back.
- Kit and module authority follow the physics stepper. With no run on, an away page stands aside as kit authority: `pickAuthority` takes `away` (ids whose last `linkaway` said hidden, `peerHandler.awayPeers`, plus this page while hidden), dropped from the admin, incumbent and smallest-id tiers (everyone away = the old rule; the initiator tier is not judged). A page sends `linkaway` hidden on `freeze` and its state on `resume`. No take-back unless nobody wrote the kit doc meanwhile.
- A paused run stays paused by every path: `physicsPeerDisconnected` arms the succession with the paused flag, and `pickSuccessor({paused})` prefers a page that keeps it paused (`pausedTakers`: every page notes each broadcast vote's `takesPaused`; this page counts).
- An older build starts it running, so it is the pick only when it starts anyway (`olderStarts`: the stepper left, the older page arms by its own rule and would win a race on the lower id) or nobody else can. Then `resumes: true` and adopting peers say "... now runs it on an older version of the app, so the game is running again" (always; `successionDebug().resumedByOlder`). A silent / away stepper is never judged by an older build, so the first taker in the same order takes it.
- Frozen case: the older page still believes the frozen stepper; when its link ends it starts the run running with no epoch, beside the taker's paused run. No epoch = the lower id decides (`epochVerdict` null). That flip cannot be refused, so it is said: `applySimulate` asks `simSuccessor.olderResumesPaused` before the yield stops this run, and `noteSuccessor(..., olderResumed)` shows "The game was paused. ... running again" in place of the race toast and "is simulating physics" (counted in `resumedByOlder`; unit pausedFrozenLeave).
- Debug: `successionDebug().away`. Suites: play-sim-successor-away (visibility emulated, frames held) and -frozen (JS stopped by CDP's `Debugger.pause`; `Page.setWebLifecycleState` does not freeze a page with live peer links), each with and without the handler; paused cases `awaypaused`, `frozenpaused`, `frozensilentpaused`, `awaysilentpaused`, leave suite `leavepaused`; kit authority `awaykit`, `frozenkit`.

## A collider with no body is fixed and solid
Files: `src/lib/charController.js:409` (`setSolverGroups(0)`)
- A query shape takes `.setSolverGroups(0)`. Why: the character controller's capsule was `world.createCollider(capsule)`, teleported with the camera each frame: it depenetrated whatever it was moved into and stood as an invisible pillar. Once collideRigStep drove it in every desktop Play + sim session, a crate was flung 8 m.

## Every top-level object in objectsGroup becomes a fixed physics body
Files: `src/lib/colliderSpec.js`
- A decoration group's default collider is the box of all its children. Give such a group an explicit custom collider (or none). Why: a stadium's `Arena` group was one invisible wall around the pitch.

## Two play presses inside the sim start-up window start two simulators
Files: `src/lib/simAuthority.js:55` (`simulateVerdict`), `src/lib/playMode.js:325` (`maybeSimOnPlay`), `src/lib/physics.js:2636` (`stopSimulation`)
- `playMode.maybeSimOnPlay` guards on `simulating || remoteSimulating`. Both stay false on both peers until the other side's `simulate` arrives, a window of `warmup()` plus all of `startSimulation`, so presses a second apart both pass. Same for a late joiner already simulating when the handshake `simulate` push lands (both sides push).
- The rule is on the receive side (`simAuthority.js`): the lower peer id keeps the world. Why: two authorities each broadcast `move` at 30 Hz, each stream reads as an external write on the other, and every dynamic body sits under a `hold: 'external'` refreshed before its 250 ms timeout. Bodies snap back and `applyThrow` is eaten.
- Yielding must be clean: `stopSimulation({yielded: true})` withholds the settling `move` per body (it would pin the winner's copies once more) and the transformSet undo entry (a layout nobody saw). The winner drops the holds the loser's stream claimed instead of waiting out the timeout.
- A suite asserts the outcome (a goal scores). Why: "the expected peer is simulating" reads true while both are.

## Every release of a held body refreshes `lastWritten`
Files: `src/lib/physics.js:1668` (`releaseHold`), `src/lib/physics.js:1847` (`applyThrow`)
- `releaseHold` and `applyThrow` refresh `lastWritten`. Why: the write-back skips a held body, so `lastWritten` is the pose at the grab. Without the refresh the next step reads a phantom external write and re-engages `hold:'external'` one frame after the release. A pose written from a message is what the deviation detector catches.

## A physics write with no simulation running is a silent no-op
Files: `src/lib/physics.js`, `src/lib/flowRuntime.js:1094` (the toast)
- Everything in physics.js is gated on `get(simulating)`, so a correctly wired graph in a stopped scene does nothing. Say so, throttled, naming the node.
- Warn only when nothing is simulating anywhere. Why: a non-initiator doing nothing is correct and stays quiet.

## Rapier traps: quaternions, sleep, substeps, timestep, revolute axis
Files: `src/lib/physics.js:1123` (`setCanSleep`), `src/lib/physics.js:131` (`accumulator`), `src/lib/physics.js:544` (`JointData.revolute`)
- Compare quaternions component-wise. Why: `dot()` reads |q|^2 and rapier's f32 norm is about 1e-9 off unit.
- Dynamics run `setCanSleep(false)` + movement-gated broadcasts, not `isSleeping()` gating. Why: a kinematic platform never wakes a sleeping body above it.
- Slerp kinematic targets per substep. Why: the end pose alone gives full velocity on substep 1 and zero after; friction drags then brakes.
- Sim speed comes from a fixed-timestep accumulator. Why: a per-frame dt clamp is slow motion when rAF is throttled.
- `JointData.revolute(a1, a2, axis)` reads one axis in both bodies' local frames: every body starts world-aligned (identity rotation, initialQuat compensates), or the solver launches the assembly. Hull colliders bake rotation into vertices, like scale.
