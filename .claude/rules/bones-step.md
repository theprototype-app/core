---
paths:
  - "src/lib/rig/bonesBuild.js"
  - "src/lib/rig/bonesCopies.js"
  - "src/lib/rig/bonesCore.js"
  - "src/lib/rig/bodyJob.js"
  - "src/lib/rig/bodyWeights.js"
  - "src/lib/rig/bendMend.js"
  - "src/lib/rig/headStiff.js"
  - "src/lib/rig/jointRings.js"
  - "src/lib/rig/shortBend.js"
  - "src/lib/rig/bodyShape.js"
  - "src/lib/rig/guessPoints.js"
  - "src/lib/rig/guessFor.js"
  - "src/lib/rig/mouthCut.js"
  - "src/lib/rig/holes.js"
  - "src/lib/rig/fourLegs.js"
  - "src/lib/rig/weightsWorker.js"
---
# Bones step: rules

- **Whole-body weights run in the weights worker, never on the page.** A dense animal takes seconds; the page would stand still. The worker is ended after `LONGEST_BODY`.
- **One body at a time, no queue.** A call that waited its turn would change the scene after its answer.
- **Check size before the job and again after the cut, numbers inside it.** `bodyTooBig` bounds memory, which ending the worker by time does not; `bodyJob` refuses a point that is not a number.
- **Only `areaOf` lets a caller's area in.** `wins`, `tube`, `still` and `radius` come from the four-leg preset alone (`extra`), never from a tool call.
- **After the wait, compare `stampOf` again.** It holds every attribute, not the look: `withLookNow` takes the materials as they are after the wait, because an effect may change a colour every frame. Somebody may have edited the object meanwhile, and the swap would throw their edit away.
- **Horns, teeth and claws are a rule of the weights, never of one animal.** Small loose pieces ride stiff on the skin under them (`bodyWeights`).
- **The jaw's FIRST limit is the plane under the mouth line.** `bodyJob` marks it, and the cut's own word (`lip`) then decides beside the line; a plane alone gets points on the line wrong.
- **The known holes in a posed skin may only get fewer.** `rigHoles.test.js` holds the made-up bodies to `rigHoles.baseline.json` in CI; run the real animals through `scripts/rig-holes-ratchet.cjs` after any change to the weights or the cut, and never raise a number.
