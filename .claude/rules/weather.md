---
paths:
  - "src/lib/wind/**"
  - "src/lib/motion/sway*.js"
  - "src/components/menu/inspector/SceneWindSection.svelte"
  - "tests/unit/wind*.test.js"
  - "tests/e2e/scene-wind.test.cjs"
---
# Weather: rules
Scene effects of the sky and the air, the same for everyone in the scene.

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
