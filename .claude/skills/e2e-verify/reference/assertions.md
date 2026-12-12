# Assertions: rules

What makes a check in a `tests/e2e` suite able to fail. A check that cannot fail is not a check. More cases, each with the file that taught it, are in `.claude/rules/testing.md`.

## Can it fail

- **Prove a guard can fail.** Edit the fix out, run the suite, see the new check go red, restore. A guard never seen red is a guess. Copy files aside for this, never `git stash`.
- **When a fix replaces a heuristic, compute the old answer in the same evaluate and assert the two differ.** A flat box face gives the same quads by derivation as by stored topology, so that guard passed with the feature removed.
- **Measure the quantity the bug changes, not one that correlates with it.** "No entry is dated near now" is red on correct code; the bug produced two entries sharing one date, so the check is that they differ.
- **Size a tolerance to the bug, not to the noise.** Take the band from the failure's magnitude, then confirm a correct run sits well inside it.
- **Pin both halves of a contract.** "One undo reverts the whole drag" passes without the collapse; only the message count and a second undo that skips past the drag catch it. A key that acts only under a condition is pressed with and without the condition.
- **Flip a guard that recorded a limitation, never delete it.** The inverted check fails loudly if the limitation returns, and its measurement shows why the feature exists.
- **A deliberate change of behaviour or default makes old suites red: update the contract they encode.** Set the state the check needs explicitly (arm the op) instead of leaning on a default, and replace a stale assertion with one that still bites.
- **A red check is as often a wrong premise as a wrong fix.** Re-derive what the code should do before changing either (a sphere already ships smooth normals, so a smooth-shading check on it could never fail).

## Premises and fixtures

- **Add a premise check before any gesture that can miss.** A click that lands on chrome, a refused mode, a fixture that did not load: every later check then passes with nothing under it, most of all when the expected result is "nothing happens". Assert the gesture landed (the window moved, the object is selected).
- **Assert the first link of a repro fired, not only the last effect.** One wrong fixture field (`key: 'r'` where the node reads `code: 'KeyR'`) turns a design question into a phantom runtime bug.
- **Tell "did not fire" from "fired and did nothing".** Read the smallest state the action writes, or count the calls. When the signature is silence, add an `unhandledrejection` listener and the connection's `error` event.
- **Build a fixture from the real types, with the state the report describes.** An object literal where the code expects a class instance crashes the live path; auto-key records nothing on an object with no clip.
- **Check what earlier sections did to the fixture.** A "creates X" check fails when X exists and a toggle flips back. Assert the change, re-seed, or use an untouched fixture.
- **A "nothing is selected" control frame deselects explicitly.** Creating an object selects it, so the baseline carries the outline it is the baseline for.
- **Subscribe after the state that starts the cycle.** A store emits its current value on subscribe, so a log of "what happened during X" opens with the value from before X.
- **Take the baseline before async state arrives, and trigger no rebuild after.** A view-mode flip reloads the asset and masks a missing retry.
- **Clear the toast stack before the gesture, then scan the whole stack.** An earlier identical message satisfies the wait, and the newest toast is often not the one the click produced.

## Real paths

- **Drive the real input path when the report is about input.** `page.mouse` at `h.projectPoint`, `page.keyboard`, the real opener button. A store write or a direct call cannot catch a broken handler or a feature with no entry point. Check `h.pageErrors(peer)` after it.
- **A store-level replay runs the whole handler sequence or proves nothing.** A face click is `highlightFaceByTriangle`, `pickFaceUnit`, `autoApplyFaceOp`; skipping the first makes the last return false. Read the handler and mirror it.
- **A synthetic event does not travel the path a real one does.** Delegated handlers and panel chrome see it differently. Use real clicks (`page.mouse.click(x, y, {button: 'right'})`) and observe from a listener at window capture: keep the event object and read `defaultPrevented` after dispatch. A bubble listener never sees an event the handler stopped; assert that stop with a bubble counter that reads 0.
- **Test the flow the person described, step for step.** move, play passed while play, stop, move, play still reverted.
- **Assert that something rendered, not only that a store changed.** A component that crashed on mount is invisible to store reads; `h.finish` fails on a collected render crash. Check a feature's window still opens, and sample the DOM (`.dn-input` values over time) to prove a panel updates.
- **When a third-party widget cannot be driven and the bug is not in it, test the seam you own.** Call the exported function the widget calls.
- **A wire spy calls through.** A spy that replaces `send()` makes delivery and loss look the same: wrap it (`const orig = conn.send.bind(conn); conn.send = (m) => { record(m); return orig(m); }`), on the object the code under test sends on.

## Measurement

- **Measure the part that moves, in one unit, inside a tight band, from a start state that forces the change.** A whole-mesh sum, min, max or count hides a local loss: capture the touched face's triangle indices and read those corners back (`mesh-grab-uv`). Compare before and after in the same unit (columns against vertices reads as divergence).
- **When an op changes the mesh representation, compare something representation-free.** The height field, or the canonical soup `trisToPositions(readTriangles(...))`. A fresh primitive is indexed, a replayed or edited mesh is a soup.
- **Rebuilt geometry: assert the triangles.** Count divisible by 3, no edge longer than the lattice it came from, and watertight (every edge shared by exactly two triangles). An unchanged vertex count was the symptom of a shattered mesh.
- **A fresh `BoxGeometry` is indexed.** 8 positions, not 24; count with `geo.index ? geo.index.count : geo.attributes.position.count` and read corners through `geo.index.getX`. After `convertToMesh`, `applyMeshGeo` or a face op the geometry is non-indexed.
- **A layout check needs a tight band and a forcing start.** "The label is below the sticky header" is true when nothing scrolled: expand every section, scroll to the bottom, then demand `0 <= gap <= 40` (`panel-deeplinks`).
- **Isolate a regression with an A/B of the same gesture, and assert the gesture did its job.** A drag that missed the gizmo passes "did not rotate the view" vacuously (`gizmo-orbit-leak`).
- **Match the metric to the gesture.** In OrbitControls a left-drag rotates (compare `quaternion`) and a right-drag pans (compare `camera.position`).
- **Never assert the camera pose you asked for.** `OrbitControls.update()` re-derives the position; park the camera, read the pose, compare against that.
- **Assert the shape after a round trip, not the look.** A material array returns from GLTF as a Group of single-material children that renders the same pixels: check `type`, child count, slot count, uuid (`uv-slots-persist`). A reload test answers the restore offer itself: `h.answerRestore(peer, 'restore')`.
- **Assert the computed style, not the class string.** Scoped CSS beats a utility class, so a button can carry `bg-primary-600` and render transparent. `innerText` reflects `text-transform`: compare case-insensitively or read `textContent`.
- **Calibrate render-count checks.** Each mesh draws once per pass (shadow plus colour): toggle `visible` across two `renderer.render` calls and derive the multiplier from a known state; read `renderer.info.render.triangles` after `reset()`.

## Pixels

- **Use `h.grabFrame`, `h.centeredClip`, `h.frameDelta`, `h.framePixelsOffColor`.** They decode the screenshot in the page so only metrics cross the bridge.
- **Assert the changed-pixel count, not a mean, with a threshold per effect.** A mean is blind to a thin outline; a count alone misreads a small strong band (ambient occlusion), so keep both there.
- **Never `locator('canvas')` or `waitForSelector('canvas')`.** A hidden canvas (`DungeonMinimap`) renders before the scene's and the wait times out; `grabFrame` takes its rect from the renderer's `domElement`. Wait on the facade instead.
- **A colour metric needs a chrome-free `centeredClip`.** The Connect bar and HUD are composited into an element screenshot. A world point behind the camera makes the clip fall back to the viewport centre.
- **Compare colours on the same object, never against "the base".** Each object's colour derives from its uuid (`palette.js`); neutralise it at setup.
- **Render twice after installing a material before sampling.** The first render builds the program and shows the old picture.
- **Read a WebGL canvas with a screenshot.** `drawImage` from it is blank without `preserveDrawingBuffer`.
