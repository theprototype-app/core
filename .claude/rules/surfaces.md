---
paths:
  - "src/lib/relief/**"
  - "src/lib/cinematic/reliefCover.js"
  - "src/lib/meshBake.js"
  - "src/components/menu/ReliefRows.svelte"
---
# Surfaces: rules

What gives a flat face its structure: deep relief (a height map read as real depth).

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

## Loading
- **Boot code and the Cinematic view import `reliefGate.js` only.** A static import of the runtime takes the shader into a page that has no relief. (`reliefGate.js`: `relief`, `reliefLive`)
- **Load the makers with `import('$lib/meshBake.js')`, never `relief/reliefActions.js`.** A second `import()` door makes a build file of its own, and the build has a ceiling. (`meshBake.js`)

## Making surfaces
- **Ask for permission and locks again right before the write.** Drawing takes a moment, and someone may have taken the object meanwhile. (`reliefActions.js`: `putSurface`, `allowed`)
- **Draw and encode each picture once, then share it.** Many objects, memory and undo hold the same string. (`reliefActions.js`: `putSurface`)
- **A new pattern or option goes into the `set_material` text by cutting other words.** Over the list's cap every field text of the tool is cut for agents; the error replies carry the detail. (`agent/catalog/set_look.js`; `agent/toolListing.js`: `TOOL_CAP`; `reliefActions.js`: `parseRelief`)
