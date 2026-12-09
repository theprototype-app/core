# src/lib/shadows: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Shadow quality is scene data, capped per device
Files: `src/lib/shadows/shadowLevelCore.js:46` (`TIER_SHADOW_CAP`), `src/lib/shadows/shadowLevelCore.js:24` (`shadowLevelOf`), `src/lib/environment.js:973` (`shadowTier`), `src/lib/lightParams.js:41` (`shadowQuality`), `src/lib/ai/sceneSetupTools.js:154` (`shadowQuality` read)
- The code is in `src/lib/shadows/`. Configure Scene > Lights > Shadow quality is Off, Basic, Soft or Far, stored as `environment.shadowLevel`, so it saves, syncs, undoes and snapshots with the sky.
- Absent means Basic. The setter and `set_light {shadowQuality}` store `basic` as absent. Why: an old scene and an old release must read Basic.
- Every device draws the level capped by its tier, `shadowLevelCore.TIER_SHADOW_CAP` (measured): pc Far, phone Soft, Quest Basic until a preview measures it.
- The tier is `environment.shadowTier`: XR presenting, headset UA, or coarse pointer.
- The row says "This device draws <cap>".
- Quality > Shadow detail (the per-device map cap, `shadowQuality`) caps further, and the governor's shadows-off under load is untouched.
- An XR session start or end re-applies the cap.
- Boot carries only `shadowLevelCore`, inlined into environment's chunk (boot +39 B play, -78 B editor against the release before it).
- `shadowLevels.js` (with `contactShadows.js` and `shadowLevelParams.js`) loads the first time a scene's drawn level is Soft or Far.
- Going back to Basic restores every original: Basic after Far equals plain Basic, asserted in pixels.

## Soft and Far levels
Files: `src/lib/shadows/shadowLevelParams.js:66` (`kernelRadiusFor`), `src/lib/shadows/shadowLevels.js:173` (`keepWorldBias`), `src/lib/shadows/shadowLevelParams.js:110` (`cinematicShadowLevel`), `src/lib/shadows/shadowLevels.js:10` (`LightShadow.toJSON` guard)
- Soft is PCF radius 3 on the rig sun and on authored lights, capped to 6 cm of world blur on an ortho map (`kernelRadiusFor`). A perspective map keeps the radius. Why: the rig sun's map spans the fitted scene, 12 cm texels at 240 m, where radius 3 washed a small box's shadow out.
- An authored shadow's radius is serialized, so `LightShadow.toJSON` is guarded to write the authored radius, not the Soft one.
- Far turns the rig sun alone into three r186's `SunLightShadow`: two cascades in one atlas, the `isSunLight` flag, reach 300 m.
- Reach must exceed the wanted distance: three draws no sun shadow past the last cascade and fades its last 10 %, so 200 m needs more than 200.
- three's bias is in depth units and a cascade's depth spans about 500 m, so `keepWorldBias` re-scales it each update to a fixed 2 cm world bias.
- Do not use Basic's bias times the fitted sun depth. Why: Far refits the rig sun to r=120, which made that 9.6 cm and lifted a 1 m box's shadow off its base. A 5 mm to 5 cm sweep showed no acne at 1/20/200 m.
- Under Far, authored lights draw Soft's kernel. Why: swapping an authored shadow would put a SunLightShadow on the wire.
- The Cinematic view draws Far as Soft (`cinematicShadowLevel`). Why: WebGPU picks a light's shadow node by class.

## Contact shadows and suites
Files: `src/lib/shadows/shadowLevelParams.js:15` (`TIER_CONTACT`), `src/lib/shadows/shadowLevels.js:298` (`contactForTest`), `src/lib/lightParams.js:95` (`contactShadowsWanted`), `src/lib/shadows/contactShadows.js:16` (`CONTACT_KIND`), `tests/e2e/shadow-frames-106.cjs`
- Contact shadows are a local post entry: `lightParams.contactShadowsWanted` makes Outline prepend it. It is never in a look document.
- They run only on tiers in `TIER_CONTACT`, which is none today. Why: on the Deck's iGPU it doubled frames over 20 ms.
- `shadowLevels.contactForTest(true)` forces it for suites and for the frames driver's CONTACT=1.
- The march starts off the surface's depth-rebuilt normal and skips surfaces turned from the sun.
- Suites: unit `shadowLevel106`; e2e `shadow-sync-106`, `shadow-levels-106`, `shadow-identity-106` (release gate against BASE_URL).
- Frames driver `shadow-frames-106.cjs` with its page half `shadow-s0-106.page.js` (also evaluated on the HONOR phone over raw CDP).
