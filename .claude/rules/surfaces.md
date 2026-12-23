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
  - "src/lib/relief/**"
  - "src/lib/cinematic/reliefCover.js"
  - "src/components/menu/ReliefRows.svelte"
---
# Finer surfaces: rules

Baked detail and contact shading, fine relief (a normal map), deep relief (a height map read as real depth), paint by rule, cloth that settles. Material slots and sharing: `materials.md`; the AI tool rules: `ai-mesh-tools.md`.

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

## Deep relief: state
- **The state is `userData.relief` (`shadow`, `cut`) plus the plain material fields.** The height is `bumpMap` (white = high) and the depth in metres is `bumpScale`, so save, undo and the wire carry them as any map or number. Do not add a second depth field. (`materialParamRules.js`: `normalizeRelief`; `materialMapTextures.js`: `applyRelief`)
- **Decode a height map lossless.** A lossy one shows its blocks as steps once it is walked. (`materialsHandler.js`: `decodeTextureFile`, third argument)
- **What makes two looks differ includes relief.** A merge by look, a kit batch or a cache that ignores `userData.relief` and `bumpScale` drops the depth of one of them. (`convertToMesh.js`: `lookKeyOf`; `kitInstancingCore.js`: `materialSignature`)

## Deep relief: drawing
- **The runtime only sets shader defines, never a clone or `onBeforeCompile`.** That is why it works together with terrain paint, shader graphs and bakes. A clone starts with fresh defines, so look for ours, do not remember them. (`reliefRuntime.js`: `scanRelief`)
- **Read a map at its own UV through `tpTex` with the original derivatives.** The shift jumps where one stone hides another, and implicit derivatives draw a line of blurred pixels there. (`reliefShader.js`: `READERS`, `PARS`)
- **A driven depth is swapped in for the draw call and put back after it.** A save, an undo or a peer must never meet the driven number. (`reliefRuntime.js`: `noteDepth`)
- **The Cinematic view has its own walk; change both.** It is TSL and does not read three's shader chunks. Each material needs its own program key, or a second wall wears the first one's pictures. (`cinematic/reliefCover.js`: `ownKey`)
- **On a phone or headset, save texture reads, not steps.** The walk is cheap there and every other read of a map is not, so the low level shares or drops reads. (`reliefGate.js`: `RELIEF_LEVELS`; `TP_RELIEF_LITE`)
- **Rain ends the walk; it is not painted on the ground.** `tpRelAt` never answers lower than `tpRelWater`, so the water's flat surface, its slope and its shade follow by themselves. Change the level in one place. (`reliefShader.js`: `tpRelPool`; `weather/wetShader.js` reads it)

## Deep relief: loading
- **Boot code and the Cinematic view import `reliefGate.js` only.** A static import of the runtime takes the shader into a page that has no relief. (`reliefGate.js`: `relief`, `reliefLive`)
- **Load the makers with `import('$lib/meshBake.js')`, never `relief/reliefActions.js`.** A second `import()` door makes a build file of its own, and the build has a ceiling. (`meshBake.js`)

## Making surfaces
- **Ask for permission and locks again right before the write.** Drawing takes a moment, and someone may have taken the object meanwhile. (`reliefActions.js`: `putSurface`, `allowed`)
- **Draw and encode each picture once, then share it.** Many objects, memory and undo hold the same string. (`reliefActions.js`: `putSurface`)
- **A new pattern or option goes into the `set_material` text by cutting other words.** Over the list's cap every field text of the tool is cut for agents; the error replies carry the detail. (`agent/catalog/set_look.js`; `agent/toolListing.js`: `TOOL_CAP`; `reliefActions.js`: `parseRelief`)
