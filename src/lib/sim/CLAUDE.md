# src/lib/sim: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## One per-frame entry
Files: `src/lib/sim/runtime.js:21` (`tickSim`)
- This folder holds buoyancy, jiggle and fluid tanks. `tickSim` is the one per-frame entry (a single Scene `useTask` line). Do not add a second per-frame hook.

## Buoyancy
Files: `src/lib/sim/buoyancy.js`, `src/lib/sim/waterQuery.js:63`, `src/lib/sim/splashWatch.js:31` (`tickSplashes`), `src/lib/physics.js:990` (`createCollidersFor`), `src/lib/physics.js:2061` (`stepInner`)
- `buoyancy.js` is a leaf. It uses per-collider sample grids in the body frame, built in `createCollidersFor` together with the colliders, treated as vertical slabs.
- The force is applied at each sample (this gives the righting torque for free), drag pulls toward the water flow, and heave is damped 4x.
- It is applied per substep in physics `stepInner`, on the initiator only (the authority).
- Density is its own knob: `userData.physics.floats`, default 500 kg/m3. Why: scene masses are authored for feel, so mass/volume would float a 1 kg crate like a bubble. The force is scaled by mass so the draft is mass-independent.
- `waterQuery.js` is the one adapter to the water volumes: one `waterVolumes.list()` per frame (the water query otherwise walks the scene) and it probes the slab's bottom (the water query answers null above the surface).
- Water objects with no physics are not fixed colliders.
- `splashWatch.js` makes ripples from poses on every peer, with no message.

## Jiggle
Files: `src/lib/sim/jiggleCore.js`, `src/lib/sim/jiggleRuntime.js:63`, `src/lib/flowRuntime.js:3371` (`parkAnimatedAtBase`)
- `jiggleCore` is the leaf, `jiggleRuntime` the scene half. The model is a spring in the object's accelerating frame.
- It is drawn as a per-object vertex displacement and as bone springs. Each jiggling mesh gets a material clone. Why: three re-uploads material uniforms only when the material changes between draws.
- Jiggle never writes the transform, so it works on physics bodies and VR grabs. Bones are parked through `parkAnimatedAtBase`.
- The source of truth is the `jiggle` nodes, not animationTypes (the `particle` precedent).

## Fluid
Files: `src/lib/sim/fluidCore.js`, `src/lib/sim/fluid.worker.js`, `src/lib/sim/fluidRender.js`, `src/lib/sim/fluidRuntime.js`
- `fluidCore` is the PBF leaf and runs in `fluid.worker.js`; `fluidRender` draws screen-space fluid or points; `fluidRuntime` ties them to the scene.
- `userData.fluid` replicates (objectParameters `'fluid'`, a `props` undo). The particles are each peer's own and never travel.
- The screen-space fluid passes run inside the composite's `onBeforeRender` once per frame per camera. Why: the desktop pipeline renders the scene about 4 times.
- The push on dynamic bodies is capped by the buoyancy model. Why: the raw water-mass reaction launched a 0.5 kg ball 25 m.
