---
paths:
  - "src/lib/sandbox/buildCodeCore.js"
  - "src/lib/sandbox/buildCodeRun.js"
  - "src/lib/sandbox/buildCode.worker.js"
  - "src/lib/sandbox/buildSurfaces.js"
  - "src/lib/sandbox/guestBuild.js"
  - "src/lib/ai/buildWithCode.js"
---
# Build with code: rules

`build_with_code`: a connected app's program runs in the guest engine inside a worker and becomes one model. The question itself: `ai-consent.md`.

## The question
- **Every run is asked, with Allow and Deny only.** No Always and no trust level answers it; the program is somebody else's code. (`trustLevelCore.js`: `EVERY_LEVEL_TOOLS`)
- **A call with `confirmId` runs the program the person read, whatever else it sends.** Otherwise an app could ask with one program and run another. (`buildWithCodeTool`)
- **Refuse the in-app assistant.** It acts in the person's own tab without a question, so it would run a program unasked. (`opts.person`)

## The guest and the host
- **Treat everything that comes back as chosen by an attacker.** A program can replace any helper, so a check in `guestBuild.js` is only a better error message; `validateBuild` checks every number, index, count and size again.
- **A new helper that needs heavy maths only marks its part; the host does the work on checked data.** The guest is slow and untrusted. Add the field to `validateBuild`, refuse unknown keys in the guest, and test both. (`wear`, `drape`, `shade`, `relief`; `buildSurfaces.js`; unit `buildCodeSurfaces`)
- **The guest gets no host function.** The ops table is empty, and `shutWorker` removes the network and storage names from the worker once the engine is in.
- **The longer deadline exists in the worker only.** On a page the 250 ms per guest call stand, or a program freezes the tab. (`engine.js`: `setWorkerDeadline`)

## Limits
- **Never raise `BUILD_LIMITS`, `BUILD_RUN_MS` or `BUILD_KILL_MS` to make a program fit.** They are what bounds a hostile one; say in the error what cost the most.
- **The worker's end bounds time, not memory.** Host work after the guest needs its own cap before it allocates: a grid cell has a floor, a loop checks the shared `end`. (`SURFACE_MS`)
- **What a finishing step adds counts too.** Relief images go against the texture and pixel limits, split vertices are counted again after the normals. (`reliefs`, `assembleBuild`)
- **A finishing step that runs out of time is left out and said in `surfaces`; the object still comes.**

## The result
- **Give the GLB to the ordinary import path.** Its checks, one undo step, saving and sync then hold for a program's model as for any file. (`importShapeTool`)
- **Do not import `buildSurfaces.js` from page code.** It brings three's ray tests and the solvers; the worker loads it only when a program asks. (`runBuildProgram`)
- **Split sides, never a flat quad's diagonal, in `refine`.** Cutting diagonals multiplies the triangles of a bevel's thin strips. Both sides of a seam must split alike, or the surface cracks.
