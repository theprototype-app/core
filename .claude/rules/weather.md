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
  - "src/lib/wind/**"
  - "src/lib/storm/**"
  - "src/lib/environmentEdit.js"
  - "src/components/menu/inspector/StormSection.svelte"
  - "tests/unit/storm*.test.js"
  - "tests/e2e/storm.test.cjs"
  - "src/lib/motion/sway*.js"
  - "src/components/menu/inspector/SceneWindSection.svelte"
  - "tests/unit/wind*.test.js"
  - "tests/e2e/scene-wind.test.cjs"
---
# Weather: rules

Rain, wet surfaces and puddles; wind; storm. Other weather effects add their bullets here. Water volumes and the Cinematic view have their own code.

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
- **Change the look in both shaders.** `wetShader.js` (GLSL) and `wetCover.js` (nodes) hold the same formulas.

## Levels
- **Computers get the full effect; phones and headsets the light one.** There: no mirror, rings, streaks, thrown drops or drips. (`TP_WET_LOW`, `COUNT`)

## Wind
- **The wind is a pure function of the shared clock, `environment.wind`, and the Wind Zone / Set Wind node data; never send a gust.** Two peers and a late joiner then stand in the same air with no message. A device's own clock, `Math.random` or a remembered press breaks that. (`wind/windCore.js`: `windVector`; `wind/windRuntime.js`: `tickWind`)
- **Read every wind that comes in through `windOf`, and every zone through `zoneOf`.** Wire, file, undo and AI tool share the one normalizer, so a bad number never reaches a shader; a zone at no finite place is dropped, not clamped. (`wind/windOf.js`, `wind/windCore.js`)
- **A missing wind field means the thing does not follow the wind.** Old scenes stay as they were. What a NEW object gets goes in the node definition's `fresh`, or in `plantWind` for a scattered set, never in `defaults`: defaults also fill in saved nodes. (`nodes/registry.js`: `freshData`; `wind/windPresets.js`: `plantWind`)
- **A Set Wind node drives over the authored wind and never writes into it.** Written in, it would be saved and sent as if a person had set it. (`wind/windField.js`: `driveWind`)
- **Import `windField.js`, never `windRuntime.js`.** `windField` is the leaf every page holds; the runtime is lazy, so call it through `windRt?.` and ask for it with `needWind()`. A static import puts the wind into the Play boot. New wind code goes into the same lazy group. (`vite.config.ts`: `first-use`; `npm run check:lazy-groups`)
- **Keep a gust's frequency at whole cycles per day.** The shared clock wraps at UTC midnight, and any other rate jumps there. (`wind/windCore.js`: `GUST_RATES`)
- **Send a shader the gust's wrapped phases, not the time.** A 32-bit float cannot hold the seconds of a day times a frequency. (`wind/windCore.js`: `gustPhases`)
- **Particles integrate the gust over their own age, and the steady wind is eased.** Drift is speed times age, so a new speed applied at once throws every live particle. (`wind/windCore.js`: `carriedSeconds`; `wind/windRuntime.js`: `applyBlow`)
- **A sway, scatter or particle shader change is made twice: the GLSL and its TSL twin in `cinematic/fxCover.js`.** The Cinematic view draws the twin, so one side alone looks right in one view only. Bump the deformer's `key` when its GLSL changes.
- **In the Cinematic view, a covered material needs its own program key, and per-mesh data a reference node.** The renderer shares one build between equal keys, with the first object's uniforms or matrices: flags took the washing's settings and scattered trees vanished. (`cinematic/fxCover.js`: `coverDeform`, `scatterwind`)
- **Setting the wind asks under its own name.** A standing yes to `set_sky` was given before it could change the wind, so the call passes `askAs: 'set_wind'`. (`ai/sceneSetupTools.js`: `setSkyTool`)

## Storm
- **A strike is computed, never sent.** Every screen works it out from the scene's storm and the session clock. Keep `stormCore.js` pure: no `Math.random`, `Date` or device setting. A Lightning node strikes from its trigger's shared stamp. (`stormRuntime.js` `strikeFromNode`)
- **Read a storm only through `stormOf`.** It clamps every field from saves, peers and the AI. (`stormState.js`)
- **Anything that flashes much of the view asks `flashGuard.allow` first.** Two flashes in any second is a photosensitivity limit for all sources together: no setting, node or tool may lift it. Reduced flashing means a slow swell, not a dimmer flash.
- **The boot holds only `stormHook.js` and `stormState.js`.** Named styles live in `stormPresets.js`; a static import of the runtime puts it in Play's boot.
- **A storm from the AI asks as `set_storm`.** An Always for `set_sky` was given before it could flash on every screen. (`ai/sceneSetupTools.js`)
- **Environment edits the player never makes go in `environmentEdit.js`.** Nothing Play can reach may import it.

## Tests
- `rain-wetness` measures pixels, `rain-cinematic` needs a real WebGPU adapter, `agent-rain` drives it all through the agent package.
- `scene-wind` has two people and a late joiner in one wind; `cinematic-fx` draws two deformers of one kind.
