---
paths:
  - "src/lib/render/**"
  - "src/lib/bvhPicking.js"
  - "src/lib/pipViews.js"
  - "src/lib/cameraPip.js"
  - "src/lib/cameraPreview.js"
  - "src/components/CameraPreview.svelte"
  - "src/lib/onionSkin.js"
  - "src/components/Outline.svelte"
---
# Rendering: rules

three.js and renderer traps: the renderer seam, post passes and depth, cameras, inset viewports, raycast and BVH picking, colour.

## The renderer seam
- **Every renderer, render target and `compileAsync` call comes from `src/lib/render/`.** CI `check-render-seam` fails a `new WebGLRenderer`, `new WebGLRenderTarget` or `.compileAsync(` anywhere else; use `createMainRenderer`, `createRenderTarget`, `renderOffscreen`, `acquireOffscreen`. Suite `render-seam`.
- **Never call `dispose()` on a borrowed off-screen renderer.** Thumbnails and live previews share one renderer; a borrower gets fresh state and gives it back. `disposeRenderer()` releases what the seam made. (`render/offscreen.js`, `render/index.js`)
- **A live preview blits into its own 2D canvas.** A preview canvas has no WebGL context of its own; a second context would duplicate GPU resources. (`render/offscreen.js`: `acquireOffscreen`, `blitOffscreen`)
- **`readPixels` reads at the call; the await only hands the result back.** Use `readPixelsSync` only where the caller cannot wait. (`render/renderTargets.js`)

## Passes, depth and materials
- **Keep `depthWrite: true` on anything that must sit in front of post.** The outline and AO effects read the depth buffer, so with `depthWrite: false` the AO and selection edges of whatever is behind are painted across its face. (`onionSkin.js`, `Outline.svelte`)
- **Gate a material override on `node.material`, not on isMesh/isLine/isPoints.** A type list misses Sprites, which keep the real material and draw at full strength in a ghost or clone. (`onionSkin.js`)
- **A pixel probe renders twice after installing a material.** The first render builds the program, so one render intermittently reads the pre-injection picture.
- **AO is a fullscreen pass that some GPUs mis-compile: keep it behind the capability gate and off by default on coarse-pointer devices.** The symptom is a viewport stuck on a stale frame while orbiting, with nothing in the console, cured by Shaded. (`sceneStore.js`: `defaultViewMode`; `viewMode.js`: `postSupported`)
- **An inset viewport is a scissor on the same renderer, drawn after the composer pass.** A second WebGL context duplicates every texture and geometry. gl clears respect the scissor box and gl y counts from the bottom (`glRect`); restore the full viewport afterwards. (`pipViews.js`, `cameraPip.js`)

## Cameras and frames
- **Never move the camera with a bare `camera.position.set(...)`.** `OrbitControls.update()` re-derives the position from its spherical state and reverts it next frame. Use `objectActions.flyTo` (it bumps `cameraClaim`) or write both camera and `controls.target`; a continuous camera driver translates both ends.
- **A camera test compares against the pose it reads back after parking, not the numbers it asked for.**
- **Clamp tween progress to [0, 1].** A rAF timestamp is the frame's start and can precede the call that scheduled it: elapsed is negative on the first frame, and with a 0 ms duration that is NaN. (`objectActions.js`: `flyTo`)
- **A DOM overlay that must agree with a threlte frame does not own a `requestAnimationFrame`.** Project in a scheduler task on a stage after the main stage and publish a store the DOM renders from; a private rAF may run before OrbitControls' main-stage update and trail by one frame. Tell-tale: entering and leaving VR "fixes" it. (`RecordingDriver.svelte` shows the stage pattern)
- **`lookAt` faces +Z for meshes, -Z for cameras and lights.** `Object3D.lookAt` aims a camera marker backwards; markers, their frustum and the preview camera use the camera convention, aimed through Set-from-view or the gizmo.
- **Looking through a marker hides its body mesh locally and restores `visible` on exit.** The viewer stands inside the mesh; the flag is never replicated. (`cameraPreview.js`)

## Picking
- **Build bounds trees `{ indirect: true }`.** The default build reorders the index buffer and renumbers triangles, and `faceIndex` is how mesh tools address them. Symptom: same hit point and distance, different faceIndex. (`bvhPicking.js`: `ensureBoundsTrees`)
- **A tree is valid only for the position attribute and `version` it was stamped with.** In-place sculpt or vertex edits must bump `needsUpdate`; the live edit target never carries a tree. (`bvhPicking.js`)
- **A ray through a shared vertex may hit either touching triangle.** Parity tests jitter rays off symmetry axes and seams.

## three.js traps
- **Do not hand `TubeGeometry` a 2D `Shape`.** Frenet frames from Vector2 tangents make every vertex NaN; sweep a closed `CatmullRomCurve3` through the shape's `getSpacedPoints`. The tell: `Box3.setFromObject` returns NaN bounds, then framing flies the camera into NaN.
- **Clone shared THREE temp vectors before keeping a value across helper calls.**
- **Pass `THREE.SRGBColorSpace` to `setHSL()`.** It works in linear space, so lightness 0.5 otherwise round-trips to `#bcbcbc`. For canvas ImageData palettes write bytes straight from the sRGB hex; going through `Color` re-linearizes and darkens.
