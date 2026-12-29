---
paths:
  - "src/lib/physics.js"
  - "src/lib/scenePhysics.js"
  - "src/lib/simAuthority.js"
  - "src/lib/simSuccessor.js"
  - "src/lib/simAway.js"
  - "src/lib/simPace.js"
  - "src/lib/charController.js"
  - "src/lib/throwVelocity.js"
  - "src/lib/knock.js"
  - "src/lib/knockMath.js"
  - "src/lib/playInteract.js"
  - "src/lib/playSettings.js"
  - "src/lib/sim/queryWorld.js"
  - "src/lib/sim/singleFlight.js"
  - "src/lib/sim/groundHoles.js"
---
# Physics: rules

The rapier step, who steps the world, the walker's queries, knocks and throws. Spawner and colliders: `physics-objects.md`. Rapier: `physics-engine.md`.

## Step and bodies
- **Build every body through `createBodyFor`.** A copy drifts on its conventions: world-aligned start with `initialQuat` compensating, hull at origin versus primitive at AABB centre, sleep off, animated becomes kinematic. Check a change with a byte-identical `physicsDebug` comparison. (`physics.js`)
- **Start every body world-aligned.** `JointData.revolute` reads one axis in both bodies' local frames, so a rotated start launches the assembly. Hulls bake rotation into vertices, like scale.
- **Keep the fixed-timestep accumulator.** A per-frame dt clamp is slow motion when rAF is throttled.
- **Slerp kinematic targets per substep.** The end pose alone gives full velocity on substep 1 and zero after: friction drags, then brakes. (`kinematicTargetOf`)
- **Keep `setCanSleep(false)` plus movement-gated broadcasts, never `isSleeping()` gating.** A kinematic platform never wakes a sleeping body above it.
- **Compare quaternions component-wise.** `dot()` reads |q|^2 and rapier's f32 norm is about 1e-9 off unit.
- **Refresh `lastWritten` on every release of a held body.** The write-back skips a held body, so the next step reads a phantom external write and re-engages `hold: 'external'`. (`releaseHold`, `applyThrow`)
- **A physics write with no run is a silent no-op: say so, throttled, naming the node.** Warn only when nothing simulates anywhere: a non-initiator doing nothing is correct.
- **Call `physics.warmup()`, never rapier's `init()` beside it.** `init()` is not re-entrant: two overlapping calls instantiate the wasm twice and a world built between them dies. (`sim/singleFlight.js`)
- **Give a query shape `.setSolverGroups(0)`.** A collider with no body is fixed and solid: a teleported capsule depenetrates and flings what it lands in. (`charController.js`)
- **Clamp a throw by magnitude and take angular velocity from a quaternion delta.** Per-component clamping rotates the throw; Euler differencing is wrong across a wrap. (`throwVelocity.js`)

## Shared config
- **Put new shared physics settings in the `scenephysics` singleton.** A second singleton costs a dispatch case, a canApply entry, handshake work and disconnect cleanup. Every clamp sits in `normalizeScenePhysics`. (`scenePhysics.js`)
- **Defaults must write no key.** `scenePhysicsSnapshot` returns null at defaults and new blocks default off (`knock.enabled: false`), so saved scenes stay byte-identical.
- **Scan `userData.play` publishers in sorted order.** Children order is per-peer, so an unsorted scan resolves differently on two peers. (`resolvePlaySettings`)

## Who steps the world
- **Two simulators are settled on receive, in `applySimulate`: the lower peer id keeps the world.** `maybeSimOnPlay`'s guard stays false on both peers until the other `simulate` lands. Two authorities read each other's `move` as external writes: bodies snap back. (`simulateVerdict`; unit `simAuthority`)
- **A start that hears another peer's start while the engine loads gives way.** Begun late it takes the run back, also after a stop. (`startSimulation`: `startsHeard`)
- **Keep that tie-break equal to the kit and module authority fallback.** Core's winner and a module's authority must be one peer. (`kit/authority.js`: `pickAuthority`)
- **Yield with `stopSimulation({yielded: true})`.** It withholds the settling `move` per body (it would pin the winner's copies) and the undo entry (a layout nobody saw).
- **`ignore` must not blank `remoteSimulating`.** That store arms knock probes and the play-mode grab.
- **A message with no `peerId`, `epoch` or beat takes the old path.** Older builds send none, and a stepper that never beat is never judged silent.
- **A run that moves house sends a higher `epoch`, and the higher epoch beats the lower id.** A person's own Play sends the highest seen, so a forced second Play stays equal and the id decides. (`startEpoch`)
- **A successor is `pickSuccessor` on local facts, never `sessionHost`.** `sessionHost` is null on the host and its id elsewhere: two picks. Never an agent page, a viewer, or a page whose signalling is down. (`simSuccessor.js`; suites `play-sim-successor-*`)
- **A hidden tab runs no frames but keeps its links, so the leave path never fires.** The stepper hands over in its `visibilitychange` / `pagehide` / `freeze` handler; a stepper silent for `SILENT_MS` is deposed. (`hostAway`, `deposeSilentStepper`)
- **A paused run stays paused on every path.** Hand it only to a voter that sent `takesPaused`: an older build would start it running.
- **A page back from a long gap holds its steps, then yields and adopts.** A stale `move` would fight the successor. No take-back. (`resumeHoldMs`)
- **`simAuthority.js`, `simSuccessor.js` and `simAway.js` import nothing but the `elect.js` leaf.** Their verdict tables are vitest units.
- **Assert the outcome in a race suite (a goal scores).** "The expected peer is simulating" reads true while both are.

## Walls in Play
- **A level's walls are colliders of the world this peer steps.** Any stop mid-Play lets the player through, so nothing hands off away from an initiator in Play. (`maybeHandOff`)
- **A new automatic stop during Play goes through `announceSelfStop`.** It holds the player (`worldHold`) until Resume or leaving Play. Not held: a race yield or scene replace (the hold could never end).
- **A stall is not slowness.** The frame meter skips a lone delta over 500 ms; the slow-step watchdog counts a step's own compute, never frame gaps. (`simPace.js`: `nextFrameEma`; `overloadGuard.js`: `createSlowStepWatch`)
- **Anything a player must read needs a Play-visible surface.** Toasts live in `#editor-chrome`, which Play hides. Use `PlayNotices` or `showToast(..., {play})`.
- **Player queries ask `playerWorldRuntime()`, never `physicsRuntime()`.** `world` exists only on the stepping peer; a guest gets a query world built from its own scene. (unit `queryWorld`)
- **Touch judging is per player: the player's owner decides.** The host never sees a guest's capsule, so nothing fires twice.
- **A unit mock of `$lib/physics` for the walker exports `playerWorldRuntime`.** Vitest throws on a missing export and the walker's catch reads "no world".
- **Import `sim/queryWorld.js` statically.** A lazy import mints a chunk and the build's file ceiling is exact.
- **Walker and flier wait for a world that is coming until it has stepped.** A new world answers no query before its first step. A suite that measures walls waits for the world first. (`collideRigStep`; e2e `play-entry`)

## Walker queries
- **Pass `EXCLUDE_SENSORS` to character-controller queries.** Rapier's controller collides with sensors: every rug and grass patch is a wall. (e2e `walker-sensors`)
- **Judge the ground with a ray, never a capsule query.** Against the 1000 m slab a capsule down-cast or overlap misreads by up to 14 cm; size matters, thickness does not. (`resolveWalk`, `surfaceUnder`; e2e `walker-step-off`)
- **Keep `capRise` on level and downward moves only.** Rapier kicks the capsule up 3 to 12 cm on large cuboid floors. No cap on a step up, a moving body, water or a push. (unit `walkerUpkick`)

## Knock
- **`knockMath.js` imports only THREE and `./throwVelocity.js`, with the `.js`.** `knock-physics` loads it straight into node.
- **`knock.js` never imports vrControls.** VR hands arrive through a seam `Scene.svelte` passes in.
- **A `hit` carries `at: sessionNow()` and its `by` is stamped from the connection.** It lands in the trigger log beside every other stamp; a sender's `by` is never trusted.
