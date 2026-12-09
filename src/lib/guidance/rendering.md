# rendering: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## `TubeGeometry` handed a 2D `Shape` builds every vertex as NaN
Files: none (general rule)
- Sweep a closed `CatmullRomCurve3` through the shape's `getSpacedPoints` instead. Why: TubeGeometry's Frenet frames come from Vector2 tangents.
- The tell: `Box3.setFromObject` (`setFromObject`) on a module group returns NaN bounds. Then "Frame it" flies the camera into NaN and the audio listener throws every frame.

## A rAF timestamp can precede the call that scheduled it
Files: `src/lib/objectActions.js:1671` (`flyTo`)
- A rAF timestamp is the frame's start. A tween computing `(now - started) / duration` gets a negative elapsed on its first frame, and with a 0 ms duration that is Infinity/NaN (`objectActions.flyTo(..., 0)` parked the camera there for a frame). Clamp t to [0, 1].
- A test reproduces it by stamping the first frame 20 ms before the call.

## Every renderer and render target comes from `src/lib/render/`
Files: `src/lib/render/mainRenderer.js:41` (`createMainRenderer`), `src/lib/render/renderTargets.js:25` (`createRenderTarget`), `src/lib/render/offscreen.js:101` (`renderOffscreen`), `src/lib/render/index.js:20` (`disposeRenderer`), `scripts/check-render-seam.cjs`
- CI `check-render-seam` enforces it. `createMainRenderer` goes to threlte `<Canvas createRenderer>` (threlte 8.6.1's defaults verbatim), with `MAIN_SHADOW_MAP` on both Canvas lines.
- Hooks: `setToneMapping` / `setExposure` / `mainPixelRatio` / `watchContextLoss`. `createRenderTarget` replaces `new WebGLRenderTarget`.
- `readPixels` returns a promise: the read happens at the call, the await only hands it back. `readPixelsSync` only where a caller cannot wait (photoRender's cubeUvToEquirect).
- Thumbnails and live previews borrow one shared off-screen renderer: `renderOffscreen` one-shot, `acquireOffscreen` + `blitOffscreen` for a live preview, which copies into its own 2D canvas (a preview canvas has no WebGL context).
- A borrower gets a fresh renderer's state. Never call `dispose()` on a borrowed one.
- `disposeRenderer()` releases what the seam made. `recycleMainRenderer()` loses and restores the main context on purpose (the renderer switch path).

## Gate a material override on `node.material`, not on isMesh/isLine/isPoints
Files: `src/lib/onionSkin.js:83`
- `node.material = x` gated on isMesh/isLine/isPoints misses Sprites, which keep the real material, so that part of a ghost or clone draws at full strength.

## The first render after installing a material builds its program
Files: none (general rule)
- A pixel probe renders twice (or discards a warm-up sample). Why: one render reads the pre-injection picture, intermittently.

## AO is a fullscreen pass and mobile GPUs mis-compile it
Files: `src/stores/sceneStore.js:206` (`defaultViewMode`), `src/components/Outline.svelte:330`
- `viewMode` defaults to `shaded-ao`; `defaultViewMode()` starts coarse-pointer devices in `shaded`. Why: the Chromium-151 gate in Outline.svelte rests on desktop ANGLE/D3D11 evidence; on Android the composer still stops presenting.
- Symptom: a viewport stuck on a stale frame while orbiting, nothing in the console, cured by Shaded.

## A DOM overlay that must agree with a threlte frame may not own a `requestAnimationFrame`
Files: `src/components/RecordingDriver.svelte:14` (a `renderStage` user)
- Project inside the scheduler, `useTask(fn, { stage: renderStage })` from `useScheduler()` (runs after the main stage), and publish a store the DOM renders from. Why: OrbitControls calls `controls.update()` in a main-stage task; a private rAF may run first and project last frame's camera (overlay trails by one frame).
- Tell-tale: entering and leaving VR "fixes" it, because XR swaps to `renderer.setAnimationLoop` and threlte re-registers its rAF, flipping the order.

## `OrbitControls.update()` re-derives the camera position from its spherical state
Files: `src/lib/objectActions.js:1671` (`flyTo`), `src/stores/sceneStore.js:104` (`cameraClaim`)
- A direct `camera.position.set(...)` is reverted next frame. Use `objectActions.flyTo` (it bumps `cameraClaim`, the camera-handover signal in sceneStore) or write both camera and `controls.target`.
- A test never asserts the numbers it asked for: park, read the pose, compare with that.
- Continuous camera drivers translate both ends. Why: deviation-watching cannot tell a user pan from someone else grabbing the view.

## `depthWrite: false` loses the postprocessing passes
Files: `src/components/Outline.svelte`
- The outline and N8AO effects read the depth buffer, so the AO and selection edges of whatever sits behind such a sprite are painted across its face.

## Shared THREE temp vectors corrupt values across helper calls
Files: none (general rule)
- Clone before reuse.

## BVH picking: trees must be built `{ indirect: true }`
Files: `src/lib/bvhPicking.js:74` (`ensureBoundsTrees`), `src/components/Scene.svelte:636` (`pickSceneObjects`)
- `Mesh.prototype.raycast` is three-mesh-bvh's version: it uses a bounds tree when one exists, else three's original code. `src/lib/bvhPicking.js` (called from Scene's one `pickSceneObjects()`) decides which geometries get one.
- Build `{ indirect: true }`. Why: the default build reorders the index buffer and renumbers triangles, and `faceIndex` is how mesh tools address them. Symptom: same hit point and distance, different faceIndex.
- A tree is stamped with the position attribute and its `version` (needsUpdate bumps it), so in-place sculpt/vertex edits invalidate it; whole-geometry swaps are safe (applyMeshGeo builds a new BufferGeometry).
- The live edit/sculpt target never carries a tree; meshes under 1000 triangles are left alone.
- A ray on a shared vertex (UV sphere seam, axis-aligned equator ray) may go to either touching triangle, so jitter parity fans off the symmetry axes.

## An inset viewport is a scissor on the same renderer
Files: `src/lib/pipViews.js:114`, `src/lib/cameraPip.js:120` (`glRect`)
- The camera PiP is `setScissorTest(true)` + `setScissor` + `setViewport` on the same renderer after the composer pass. Why: a second WebGL context duplicates every texture and geometry.
- gl clears respect the scissor box. gl y counts from the bottom (`glRect`). Restore the full viewport afterwards.

## lookAt faces +Z for meshes, -Z for cameras and lights
Files: `src/components/CameraPreview.svelte`
- `Object3D.lookAt` aims a camera marker backwards. Markers, their frustum viz and the preview camera use the camera convention (-Z forward); aim through Set-from-view or the gizmo.
- Looking through a marker is standing inside its body mesh: the preview hides it locally and restores `visible` on exit, never replicated.

## setHSL works in linear space
Files: none (general rule)
- Pass `THREE.SRGBColorSpace` to `setHSL()`. Why: otherwise lightness 0.5 round-trips to `#bcbcbc`.
- Canvas ImageData palettes: write bytes straight from the sRGB hex. Why: going through `Color` re-linearizes and darkens.
