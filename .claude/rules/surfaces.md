---
paths:
  - "src/lib/meshBake.js"
  - "src/lib/meshBakeCore.js"
  - "src/lib/meshBake.worker.js"
  - "src/lib/reliefCore.js"
  - "src/lib/drapeCore.js"
  - "src/lib/meshPaint.js"
  - "src/lib/meshPaintCore.js"
  - "src/lib/ai/lookTools.js"
---
# Finer surfaces: rules

Baked detail and contact shading, fine relief, paint by rule, cloth that settles. Material slots and sharing: `materials.md`; the AI tool rules: `ai-mesh-tools.md`.

## Where the work runs
- **Keep the maths in the `*Core.js` files, in plain arrays, and the scene in `meshBake.js`.** The worker and the unit tests run the same functions with no page. (units `meshBakeCore`, `reliefCore`, `drapeCore`)
- **Send heavy work through one worker job with an end (`oneJob`, `JOB_MS`).** The AI's call has its own time limit; a job that outlives it would write into the scene after the answer said it failed.
- **Check again after the wait, right before the write.** The object can be gone, held by somebody or reshaped, or the person can be a viewer by then. (`lookTools.js`: `writeRefusal`, the position attribute kept as `stamp`; the `refused` argument of `addRelief`)
- **Cap what stands around the object as well as the object.** A small prop in a heavy scene pulls in every neighbour's triangles. (`NEAR_MAX_TRIS`, `CONTACT_MAX_TRIS`)
- **Never let a grid cell shrink with the paint width alone.** A hair-thin width on long edges fills millions of cells; the floor is a 64th of the object. (`meshPaint.js`: `segmentGrid`)

## What is written
- **One call is one undo step, through the ordinary commit.** Shading and paint go out as vertex colours, relief as a map slot, cloth as one mesh edit, so peers, saves and undo need nothing new. (`asOneStep`, `commitMeshGeoSnapshot`)
- **A result too large to send is refused before it is shown.** Otherwise this device keeps a look that nobody else has. (`VERTEX_AO_MAX_TRIS`)
- **Parts that share a material get vertex colours together or not at all.** Once the material reads vertex colours, a wearer without any is drawn black; a part too coarse to shade gets white ones. (`shadeVerticesTool`)
- **Keep the fourth value of a vertex colour.** The wire carries red, green and blue only, so the receiver keeps the alpha its own mesh has. (`meshGeoApply.js`)

## Traps
- **Store a normal map's green inverted when the texture is not flipped and the mesh has no tangents.** The app shows such a map with a negative `normalScale.y`; without the inversion bumps read as dents. (`invertGreen`; `reliefNormals`, `bakeMeshMaps`)
- **Shading and paint in vertex colours are only as fine as the mesh.** Measure `coarseShare` and say so: a plain box would turn grey all over instead of dark at its foot.
- **Size relief in metres from the texture's own repeat, and tile it.** `reliefPlan` fits whole features into one repeat; a fixed pixel size changes scale from object to object.
