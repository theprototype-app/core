---
paths:
  - "src/lib/sim/rapierRuntime.js"
  - "src/lib/physics.js"
  - "src/lib/charController.js"
  - "tests/unit/rapier021.test.js"
---
# Physics engine: rules

What the app puts around rapier so bodies feel the same after an upgrade. The step, bodies and authority: `physics.md`.

- **Only `sim/rapierRuntime.js` imports the rapier package; everything else uses the RAPIER object `physics.warmup()` gives.** It is one lazy chunk: a helper that needs rapier goes in this file, so the Play boot and the build's file count stay as they are.
- **Keep the SIMD package.** The plain build emulates four-wide maths and is about twice as slow in a pile.
- **Make the simulated world with `simWorld`.** Rapier looks for contacts 2 cm ahead by default: a ball that rolls into a wall creeps back from it, and near misses count as hits. (`CONTACT_REACH`)
- **Step it with `stepWorld`, never `world.step`.** Rapier caps the turn per step, so a small ball that rolls fast is braked; `stepWorld` splits only a step with such a spin, moves kinematic bodies in the same parts, and drains contacts after each part. (`TURN_PER_STEP`)
- **Never leave soft CCD on.** Rapier does not sweep two CCD bodies against each other, so `stepWorld` looks ahead while one is in another's way; always on, it brakes balls at ramps and walls. (`meetsCcd`)
- **What a moved (kinematic) body reaches must be awake before the touch.** Rapier finds a contact with a sleeping body a step late: a thin putter goes through a resting ball. `stepWorld` wakes what lies in its way. (`wakeAhead`)
- **Call `freshContacts` for every moving body after the step.** Rapier reuses contacts of a pair that hardly moved, and a body slides off a turning platform. (`FRESH_CONTACTS`)
- **Never set the `FILTER_INTERSECTION_PAIRS` hook.** With no hook object rapier refuses every such pair, and triggers fall silent.
- **Move the walker with `sweepStep`.** Rapier's controller sometimes stops on flat ground; the helper asks again on the level and still holds at walls. (`STALL_SHARE`)
- **A rapier upgrade starts with `rapier021.test.js`.** Each workaround has a premise test on bare rapier: when a premise goes red, that workaround can go. Then compare small fast balls, ramps, walls and turning platforms with the old version; big bodies on flat ground hide the differences.
