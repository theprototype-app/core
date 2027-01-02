# Shadows: rules

Scene shadow levels (Off, Basic, Soft, Far), contact shadows, and when shadow maps redraw.

## The level is scene data, capped per device
- **Store Basic as absent.** `environment.shadowLevel` saves, syncs, undoes and snapshots with the sky; the setter and `set_light {shadowQuality}` write `basic` as no field, so an old scene and an old release read Basic. (`src/lib/environment.js`; `shadowLevelCore.js`: `shadowLevelOf`)
- **Draw the level capped by the device tier, and re-apply the cap when an XR session starts or ends.** The table is `TIER_SHADOW_CAP`; the tier is `environment.shadowTier`. The per-device Shadow detail cap and the governor's shadows-off under load cap further and are separate. (`shadowLevelCore.js`)
- **Boot carries only `shadowLevelCore`.** `shadowLevels.js`, `contactShadows.js` and `shadowLevelParams.js` load the first time a drawn level needs them; do not import them from boot code.
- **Going back to Basic restores every original.** Basic after Far equals plain Basic, asserted in pixels (e2e `shadow-identity-106`).

## Soft and Far
- **Cap Soft's kernel on an ortho map to a fixed world blur.** `kernelRadiusFor` does it; a perspective map keeps the radius. The rig sun's map spans the fitted scene, where a fixed texel radius washes a small box's shadow out. (`shadowLevelParams.js`)
- **Never serialize a level's shadow values.** An authored shadow's radius is saved, so `LightShadow.toJSON` and `LightShadow.copy` are guarded to give the authored radius (`shadow.authoredRadius`), not Soft's. Read and write the person's own value with `ownSoftness` / `setOwnSoftness` (`lightParams.js`), never `shadow.radius`. (`shadowLevels.js`)
- **Far swaps only the rig sun to a `SunLightShadow`; authored lights draw Soft's kernel.** Swapping an authored shadow would put a SunLightShadow on the wire.
- **Set Far's reach beyond the wanted distance.** three draws no sun shadow past the last cascade and fades its last 10 percent.
- **Keep Far's bias fixed in world units with `keepWorldBias`.** three's bias is in depth units and a cascade's depth span changes with the fit; Basic's bias times the fitted sun depth lifts a small box's shadow off its base. (`shadowLevels.js`)
- **The Cinematic view draws Far as Soft.** WebGPU picks a light's shadow node by class. (`shadowLevelParams.js`: `cinematicShadowLevel`)
- **Whoever swaps `light.shadow` restores the own shadow's `mapSize`.** three's WebGLLights caches uniforms by light id and keeps `shadow.mapSize` by reference; the sun branch then multiplies the atlas extents into it. (`shadowLevels.js`: `mapSizeBack`)

## Contact shadows
- **Contact shadows are a local post entry, never part of a look document.** `lightParams.contactShadowsWanted` makes Outline prepend it. (`src/lib/lightParams.js`)
- **Decide where they draw only in `contactShadowsOn`.** Auto follows `TIER_CONTACT` (no tier today: the pass costs too many frames on weak GPUs); the device switch may be On only on `CONTACT_ON_TIERS`. (`shadowLevelParams.js`)
- **Force them in suites with `shadowLevels.contactForTest(true)`.**
- Suites: unit `shadowLevel106`; e2e `shadow-sync-106`, `shadow-levels-106`, `shadow-identity-106`; frames driver `tests/e2e/shadow-frames-106.cjs` with its page half `shadow-s0-106.page.js`.

## Maps redraw only on change
- **Call `markShadowsDirty(reason)` for a whole-world change, and whenever code changes casters and renders again synchronously in the same task.** Casters are checked only on the first shadow pass of a frame (a frame is one task, closed by a microtask); lights on every pass. (`src/lib/render/shadowUpdates.js`)
- **Do not compare scene state per pass.** The editor draws the scene several times a frame, the later passes with every object hidden, so a per-pass compare reads those as changes.
- **Compare instanced casters by content with the same `MATRIX_EPS` as plain casters.** Kit batches hold resting physics bodies.
- Debug: `setShadowUpdatesEnabled(false)` is three's every-frame redraw; `shadowUpdateWhy()` says why a map redrew. Suite: e2e `shadow-updates`.
