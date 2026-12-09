# scene-settings: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Scene post stack documents
Files: `src/lib/scenePost.js:126` (`normalizeScenePost`), `:253` (`composeLook`), `:197` (`lookOverride`), `:470` (`beginLookGesture`)
- The post stack is keyed `'scene' | cameraUuid` (the flowGraphs / shaderGraphs / hudDocs shape). A look attaches to a camera by being keyed to its uuid, the same way a HUD attaches.
- A document is `{enabled, effects:[{id,kind,enabled,params}], changedAt}` with one `normalizeScenePost` at every store boundary (the `scenePhysics` precedent).
- `scenePost` survives as a read-only derived view of the scene document (about 20 readers). Every mutator takes the key last with a default, so older call sites are untouched.
- `composeLook` appends a camera document to the scene's, with the camera's effects running after. Why: a grade on the hero camera should grade the finished house look. `mode: 'replace'` is for the camera that is deliberately not the house look.
- `mode` lives on the document so it replicates, saves and undoes with it.
- `lookOverride` is a separate per-peer runtime store (`hudScreenOverride`'s shape) written by the `setlook` node. A game must never flip `enabled` inside an authored document. Why: a runtime state becomes authored state that the next edit broadcasts.
- The active camera comes from `cameraPreview.uuid`, the same source HudLayer uses.
- `beginLookGesture` / `endLookGesture` collapse a DragRow scrub into one `'look'` history entry and one message.
- `scenePost` is a deliberate leaf (stores only, no third-party imports). Why: the planner is testable with no GL context, and peerHandler / sessions / autosave can reach it.

## Post effect registry and planner
Files: `src/lib/scenePost.js:64` (`registerPostEffect`), `:338` (`planPostStack`), `:42` (`isPass`), `src/lib/postEffects.js:278` (`retarget`), `:154` (`applyLocal`)
- Effects register through the `registerPostEffect` kind registry. `planPostStack` is pure.
- `isPass` is part of the registry contract. Why: it makes the merge grouping computable before anything is instantiated. Consecutive `Effect`s fold into one `EffectPass`, a `Pass` (N8AO) breaks the run, and an unknown kind contributes no shader so the effects either side of it still merge.
- An unknown kind is preserved verbatim through the editor and back onto the wire (the `normalizeAnnotation` rule) and skipped at plan time. Why: skipping is a rendering decision, deleting would silently remove a newer peer's work.
- `postEffects` is the compiler plus the 12 built-ins. It owns the postprocessing / n8ao imports so `scenePost` stays a leaf.
- AO's `quality` / `halfRes` default to `'auto'` = follow this viewer's shadowQuality, so a scene that pins neither behaves as before.
- HiDPI sizing and N8AO's private camera reference are registry hooks (`resize` / `retarget` / `applyLocal`), not special cases in the component.
- The LUT is an Explorer asset addressed by content hash, riding `assetfile` / `getasset`.

## Look visibility and view modes
Files: `src/lib/scenePost.js:320` (`sceneProvidesAo`), `src/lib/viewMode.js:91` (`postSupported`), `src/lib/viewportOverrides.js:10`
- A scene's authored look is scene data and renders for everyone by default, like the environment preset, fog and music. Only the right to switch it off here is local.
- Never gate an authored look behind a local mode or a "user has chosen" latch. Why: the author had to tell each peer individually, and the `viewModeChosen` latch (set by touching any view chip) excluded that person from every future scene.
- The personal Shaded+AO chip yields to a look that sets its own AO (`sceneProvidesAo`); the chip disables and shows the reason. Why: two AO passes double every contact shadow. When personal AO does apply it runs first: it is shading, not grading.
- `viewMode` is local: Shaded / Shaded+AO / Wireframe. Wireframe = `scene.overrideMaterial`, never per-material. There is no `custom` mode: a stored `custom` reads as `shaded`.
- `postSupported` is the AO capability gate generalised to every fullscreen pass.
- `viewportOverrides` is one keyed map for "the scene says X, but not on my screen". Add a key there, not a new concept, for the next local override. `shaders` is already declared and unread.

## Environment and scene music
Files: `src/lib/environment.js:8` (`passthroughActive`), `src/lib/sceneMusic.js:13`
- `environment`: presets plus a scene-root rig, latest-wins sync, and `passthroughActive` as a local sky lift. The sun casts with a scene-fit frustum, and there is an env-shadow-catcher ShadowMaterial disc.
- `sceneMusic`: one shared background track as a latest-wins `music` singleton, not piggybacked on environment. Loop offset uses the synced clock. Volume / mute are a local overlay.

## Film look modules
Files: `src/lib/filmLookCore.js:25` (`lensOf`), `src/lib/post/filmLookMath.js:7` (`dofFromLens`), `src/lib/filmLook.js:19` (`setLookCamera`), `src/lib/lookProps.js:170` (`registerLookProps`), `src/lib/focusPick.js:15` (`focusPickArm`)
- `filmLookCore.js` is a leaf with `lensOf`; the per-frame maths `dofFromLens`, `easeFocus`, `matteBars` and `framingAspect` live in `src/lib/post/filmLookMath.js`.
- `easeFocus` eases a focus pull in diopters.
- `filmLook.js` decides which camera's look is on screen: Outline calls `setLookCamera(throughCamera)` and `setRenderCamera`.
- `desiredFocus` returns the focus target's point as view-axis depth.
- `lookProps.js` is a leaf: `LOOK_PROPS` in the propTracks PropDef shape; `registerLookProps(PROPS)` is the one line propTracks needs.
- `focusPick.js` + `FocusPickOverlay.svelte` are tap to focus; on a phone it minimizes the dock while armed. The Inspector part is `inspector/FilmLookSection.svelte`.
- Suites: vitest `filmLook`; e2e `film-look` (two peers, shots, toolbox folded and unfolded), `film-look-iwer`.

## The lens is camera data, the effects are the camera's look document
Files: `src/lib/cameraObjects.js:80` (`setCameraFor`), `src/lib/post/filmLookFrame.js:151` (`applyLiveLook`), `src/lib/post/filmLookFrame.js:123` (`def.live`), `src/lib/postEffects.js:755` (`applyLiveLook`)
- The lens is camera data on `userData.camera`: `focus`, `aperture`, `focusTarget`, `focusPoint` (in the target's local frame), `focusPull`. Write it through `setCameraFor`.
- The effects are entries in the camera's own look document: `dof` (the same kind and params as the video export's depth of field, a superset) and `letterbox`.
- `letterbox` is a matte rendered into the frame and cut from the camera framing, not the canvas.
- Because they live in the camera's document, the effects show only through that camera, and switching shots switches them.
- A posed `look.<kind>.<param>` is a local live override (`postEffects` `def.live` setters, `applyLiveLook` per frame, matched by entry id to the camera document's entry). Never write it into the replicated document.
- `get` reads the authored value through the resolver postEffects installs, so a propPlayback base/restore leaves no override.
- None of it runs in XR, because the composer does not; suite `film-look-iwer` proves it.

## A flat ground disc ends in a band, not a horizon
Files: `src/lib/environment.js`
- Past the arena a solid ground reads as an olive strip under a plain sky. Close the fog in past the play space (Towers: near 16, far 75) so the ground fades into the sky's own haze colour.

## A sender that hand-lists fields drops the next one
Files: `src/lib/scenePost.js:609` (`scenePostState`)
- `scenePostState` spreads the document, as every `normalize*` does. Why: listing `{enabled, effects, changedAt}` kept a camera document's `mode` local, so the peer composed when the author chose `replace`.

## A warm-up counts frames, not composer frames
Files: `src/components/Outline.svelte:347` (`postWarm`), `src/lib/scenePost.js:297` (`effectivePostStack`)
- `postWarm` flips after N frames, composed or not. Why: the composer is skipped when there is nothing to composite, so no composer frame came, `postWarm` never flipped and `effectivePostStack` stayed empty: a deadlock. Signature: a stack that can never compile a pass in one mode.

## `renderer.toneMapping` never reaches a composed frame
Files: `src/components/Outline.svelte:178`, `src/lib/environment.js:433` (`registerToneMappingOwner`)
- three applies tone mapping only when the render target is the canvas or an XR target (WebGLPrograms: `if (currentRenderTarget === null || isXRRenderTarget)`). The EffectComposer renders into a target, so while post runs `renderer.toneMapping` and `toneMappingExposure` change 0 pixels, and a ToneMapping effect does not grade twice. Only WebXR and the camera PiP inset render straight to the canvas.
- The stand-down is `stackTonemaps && !renderer.xr.isPresenting`. Why: post is skipped in a headset, so standing down there leaves no tone mapping at all.
- environment.js learns the owner through a seam (`registerToneMappingOwner`), never an import. Why: environment reaching scenePost, history, flowRuntime TDZ-crashes the SSR prerender.

## An asset that arrives later needs a watch, not a rebuild
Files: `src/lib/postEffects.js:471` (`loadLutInto`)
- `loadLutInto` subscribes to `explorerItems` until the hash appears and unsubscribes on dispose. Why: a LUT is pulled by content hash and arriving bytes do not change the stack, so nothing recompiles and the peer grades through the neutral identity LUT for good while its stack, Explorer and pass count look correct.
- Test trap: take the baseline before the state arrives and do not touch the view mode after. Why: flipping the mode rebuilds and loads the file anyway, so the check passed with the watch removed.

## `LookupTexture.from` needs a real `<img>`
Files: `src/lib/postEffects.js:437`
- `LookupTexture.from` tests `image instanceof Image`. Its strip-unfolding path needs a real `<img>` from a blob URL; a canvas or an ImageBitmap silently takes the raw-data branch and comes out wrong.
