# Sim: rules

Buoyancy, jiggle and fluid tanks.

## Entry
- **Add no second per-frame hook.** `tickSim` is the one per-frame entry, called from one Scene task. (`runtime.js`: `tickSim`)

## Buoyancy
- **Apply buoyancy per substep in physics `stepInner`, on the initiator only.** The initiator is the authority. Sample grids are built in `createCollidersFor` together with the colliders. (`buoyancy.js`; `src/lib/physics.js`)
- **Keep density its own knob: `userData.physics.floats`.** Scene masses are authored for feel, so mass / volume would float a 1 kg crate like a bubble; the force is scaled by mass so the draft does not depend on mass.
- **Reach water volumes only through `waterQuery.js`.** It lists the volumes once per frame (the raw water query walks the scene) and probes the slab's bottom (the query answers null above the surface).
- **Make splashes from poses on every peer, with no message.** (`splashWatch.js`: `tickSplashes`)

## Jiggle
- **Jiggle never writes the transform.** It is a vertex displacement and bone springs, so it works on physics bodies and VR grabs; bones are parked through `parkAnimatedAtBase`. (`jiggleRuntime.js`; `src/lib/flowRuntime.js`)
- **Give each jiggling mesh its own material clone.** three re-uploads material uniforms only when the material changes between draws.
- **The `jiggle` nodes are the source of truth, not animationTypes.**

## Fluid
- **Replicate `userData.fluid`, never the particles.** Particles are each peer's own. (`fluidRuntime.js`)
- **Run the screen-space fluid passes once per frame per camera, inside the composite's `onBeforeRender`.** The desktop pipeline renders the scene several times a frame. (`fluidRender.js`)
- **Cap the fluid's push on dynamic bodies by the buoyancy model.** The raw water-mass reaction launches light bodies.
