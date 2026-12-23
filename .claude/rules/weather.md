---
paths:
  - "src/lib/weather/**"
  - "src/lib/cinematic/wetCover.js"
  - "src/components/menu/inspector/SceneRainSection.svelte"
  - "src/components/menu/inspector/ObjectWetRows.svelte"
  - "tests/unit/rain*.test.js"
  - "tests/unit/wet*.test.js"
  - "tests/e2e/rain-*.test.cjs"
  - "tests/e2e/agent-rain.test.cjs"
---
# Weather: rules

Rain, wet surfaces and puddles. Other weather effects add their bullets here. Water volumes and the Cinematic view have their own code.

## Data and sync
- **Never send how wet the ground is.** It is a closed form of the rain record and the session clock, so every screen and every late joiner computes the same value. (`rainMath.js` `wetAt`)
- **Pass every received record through `rainOf`, every object amount through `wetOf`.** They clamp each number, and nothing after them checks again. (`rainCore.js`)
- **Start a change from how wet it is now.** `rainPatched` writes `from` and `at`; a record without them jumps on every screen. (`rainMath.js`, `setSceneRain`)
- **Node values stay local.** Set Rain, Wetness and Wet Zone fill maps that expire when a node stops ticking, and never write the scene. (`wetSources.js`)

## Loading
- **The boot holds only `rainCore.js` and `wetGate.js`.** Everything else is the lazy `scene-effects` chunk. A new effect adds its plain-JS files to that group's test and its static importers to the allowed list. (`vite.config.ts`, `scripts/check-lazy-groups.cjs`)
- **Call the runtime through `wetGate.js`.** `wet(name, ...)` keeps the newest call while the chunk loads; `tickWetLazy` catches an error, stops the effect and rests, because a throw in a frame task stops the whole picture.

## Materials and shaders
- **Mark materials with defines, never clone or patch them.** The code sits in three's own shader chunks, so it composes with `onBeforeCompile` users and kit batches stay batches. (`wetShader.js`, `mark`)
- **Count texture slots before adding a sampler.** A program over the limit does not link and its object vanishes. (`wetFits`, `mirrorFits`, `texturesOf`)
- **Keep shader text constant.** Scene data reaches uniforms only, and only as finite, clamped numbers: a NaN pixel spreads through bloom. (`lightRain`, `writeZones`)
- **Leave the scene as it was.** `stop` removes the defines and clones and frees the targets; a new resource is freed there too. (`wetRuntime.js`)
- **Repeat patterns over 1000 s.** The shader clock wraps there, so a rate that does not divide it evenly makes the rain jump. (`WET[2]`, `rainFall.js`)

## Shelter map and puddle mirror
- **Free an instanced proxy only after swapping its `instanceMatrix`.** Its dispose also deletes the buffer it points at, which is the live mesh's. (`drawHeights`)
- **Keep broken and far-off matrices out of the map.** One stray object would move it away from everybody. (`sane`, `roofs`)
- **Restore renderer state in `finally`, and never draw a mirror inside a mirror.** (`wetMirror.js` `draw`)
- **The mirror answers one camera pose.** The shader compares the eye before it reads the picture; other cameras get the sky reflection.

## Cinematic view
- **Make only the layers that view can draw.** It swaps an unknown ShaderMaterial for one without uniforms. A new rain layer needs a twin in `wetCover.js` and a name in `fxCoverKind`, or stays out through the `plain` flag of `tickRainFall`.
- **Change the look in both shaders.** `wetShader.js` (GLSL) and `wetCover.js` (nodes) hold the same formulas. On deep relief the relief lays the water: `tpRelPool` (`reliefShader.js`) and `levelOn` are that pair, and `reliefCover.js` alone owns the nodes there.

## Levels
- **Computers get the full effect; phones and headsets the light one.** There: no mirror, rings, streaks, thrown drops or drips. (`TP_WET_LOW`, `COUNT`)

## Tests
- `rain-wetness` measures pixels, `rain-cinematic` needs a real WebGPU adapter, `agent-rain` drives it all through the agent package.
