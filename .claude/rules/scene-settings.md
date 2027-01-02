---
paths:
  - "src/lib/scenePost.js"
  - "src/lib/postEffects.js"
  - "src/lib/viewMode.js"
  - "src/lib/viewportOverrides.js"
  - "src/lib/environment.js"
  - "src/lib/sceneMusic.js"
  - "src/lib/filmLook*.js"
  - "src/lib/lookProps.js"
  - "src/lib/post/filmLook*.js"
  - "src/components/Outline.svelte"
---
# Scene settings: rules

The scene look (post stack documents, effect registry, planner), view mode and local overrides, tone mapping, environment, scene music, the film look.

## Look documents
- **Normalize at every store boundary with `normalizeScenePost`, and spread the document when sending.** A sender that hand-lists fields drops the next one: listing `{enabled, effects, changedAt}` kept a camera document's `mode` local, so the peer composed when the author chose `replace`. (`scenePost.js`: `scenePostState`)
- **Preserve an unknown effect kind verbatim through the editor and back onto the wire; skip it only at plan time.** Skipping is a rendering decision; deleting silently removes a newer peer's work. (`scenePost.js`: `normalizeScenePost`, `planPostStack`)
- **A game never flips `enabled` inside an authored document.** Runtime state goes to the per-peer `lookOverride` store (the `setlook` node); written into the document it becomes authored state that the next edit broadcasts. (`scenePost.js`)
- **Documents are keyed `'scene' | cameraUuid`; `mode` lives on the document.** A camera's effects run after the scene's (a grade on one camera grades the finished look) unless `mode: 'replace'`; on the document it replicates, saves and undoes with it. (`scenePost.js`: `composeLook`)
- **Wrap a slider scrub in `beginLookGesture` / `endLookGesture`.** One scrub is one `'look'` history entry and one message. (`scenePost.js`)

## Registry and planner
- **`scenePost` imports no three, postprocessing or n8ao.** The planner stays testable with no GL context and reachable from sync and save code; `postEffects` owns those imports. (`scenePost.js`, `postEffects.js`)
- **Every registered kind declares `isPass`.** It makes merge grouping computable before anything is instantiated: consecutive Effects fold into one EffectPass, a Pass breaks the run, an unknown kind contributes nothing so its neighbours still merge. (`scenePost.js`: `registerPostEffect`)
- **Per-kind special handling goes in registry hooks (`resize`, `retarget`, `applyLocal`, `live`), not in the component.** HiDPI sizing and N8AO's private camera reference already work this way. (`postEffects.js`)
- **AO `quality` / `halfRes` default to `'auto'`.** Auto follows this viewer's device setting, so a scene that pins neither behaves the same on every device class. (`postEffects.js`)
- **An asset that arrives later needs a watch, not a rebuild.** A LUT is pulled by content hash and arriving bytes do not change the stack, so nothing recompiles: `loadLutInto` subscribes to `explorerItems` until the hash appears and unsubscribes on dispose. Without it the peer grades through the identity LUT for good while everything looks correct. (`postEffects.js`)
- **Testing a late asset: take the baseline before it arrives and do not touch the view mode after.** Flipping the mode rebuilds and loads the file anyway, so the check passes with the watch removed.
- **Give `LookupTexture.from` a real `<img>` from a blob URL.** It tests `image instanceof Image`; a canvas or ImageBitmap silently takes the raw-data branch and comes out wrong. (`postEffects.js`)

## Visibility, view mode and local overrides
- **Never gate an authored look behind a local mode or a "user has chosen" latch.** The look is scene data and renders for everyone by default, like environment, fog and music; only the right to switch it off here is local.
- **Personal AO yields to a look that sets its own AO.** Two AO passes double every contact shadow; the chip disables and says why. When personal AO applies it runs first: it is shading, not grading. (`scenePost.js`: `sceneProvidesAo`)
- **`viewMode` is local; Wireframe is `scene.overrideMaterial`, never a per-material sweep.** A per-material change would replicate. A stored `custom` mode reads as `shaded`. (`viewMode.js`)
- **The next "scene says X, but not on my screen" is a key in `viewportOverrides`, not a new concept.** (`viewportOverrides.js`: `OVERRIDES`, `renderLayer`)
- **The post warm-up counts frames, composed or not.** The composer is skipped when there is nothing to composite, so counting composer frames deadlocks: `postWarm` never flips and the effective stack stays empty. (`Outline.svelte`: `postWarm`; `scenePost.js`: `effectivePostStack`)

## Tone mapping and environment
- **`renderer.toneMapping` never reaches a composed frame.** three applies it only when rendering to the canvas or an XR target; the composer renders into a target, so while post runs the renderer setting changes no pixels. Only WebXR and the camera inset render straight to the canvas.
- **The renderer stands down only as `stackTonemaps && !renderer.xr.isPresenting`.** Post is skipped in a headset, so standing down there leaves no tone mapping at all. (`Outline.svelte`)
- **`environment.js` learns the tone mapping owner through `registerToneMappingOwner`, never an import.** Importing scenePost pulls history and flowRuntime and TDZ-crashes the SSR prerender. (`environment.js`)
- **Scene music is its own latest-wins `music` singleton, not part of environment.** Environment state round-trips through preset export/import and music must not leak into it. Volume and mute are local. (`sceneMusic.js`)
- **A flat ground disc ends in a band, not a horizon.** Close the fog in past the play space so the ground fades into the sky's haze colour.

## Film look
- **The lens is camera data on `userData.camera`; write it through `setCameraFor`.** The effects (`dof`, `letterbox`) are entries in that camera's own look document, so they show only through that camera. (`cameraObjects.js`, `filmLookCore.js`: `lensOf`)
- **A posed `look.<kind>.<param>` is a local live override, never written into the replicated document.** It is applied per frame by entry id; `get` reads the authored value, so a playback base/restore leaves no override. (`post/filmLookFrame.js`: `applyLiveLook`; `lookProps.js`)
- **`letterbox` is a matte cut from the camera framing, not the canvas.** (`post/filmLookMath.js`: `matteBars`, `framingAspect`)
- **None of the film look runs in XR.** The composer does not run there. Suites: unit `filmLook`; e2e `film-look`, `film-look-iwer`.
