# Gizmo: rules

The transform gizmo: orientations, axis locks, the puck's chips and menu, and how a gizmo instance is seated.

## Module boundaries
- **Never import `orientationActions.js` from `objectActions` or `multiTransform`.** It reaches `scenePick`, which those two must not pull in. `gizmoFrames.js` is pure (three only) and `gizmoOrientation.js` is a leaf (stores plus frame maths).
- **Load the chip and `orientationActions` only through `orientationLazy.js`.** They load on the first selection; /play must never fetch them. The frame maths stays static with the gizmo. (`warmOrientation`, `orientationAction`)
- **Do not add a test hook that imports `gizmoMenu.js`.** A dynamic import splits it into its own chunk and pushes the build over its file ceiling.
- **Orientation support adds no agent tool name.** `update_objects` and `edit_shape` take an `orientation`; `ai/orientTransform.js` `applyOriented` is the agent side. Suite `agent-orientations` (needs `npm ci` in `tools/agent`).

## Orientation and the resize rule
- **There is one rule for "this element's frame".** Edit Mesh's three modes, the object-mode orientation and the agent tools all use `gizmoFrames.js`; do not derive a frame elsewhere. Normals that cancel give the owner's frame. Unit test `gizmoOrientations`; suite `gizmo-orientations`.
- **World is an unturned proxy, not a flag.** three draws Resize handles in the gizmo object's own frame whatever `space` says. World and Local on one plain object use three's `space`, enforced once per frame in `multiTransform.tickGizmoOrientation`; every attach path must land there. Every other case seats the pivot turned to the frame (`pivotFrame`, `standIn`).
- **Orientation and axis lock are per person and per session.** No storage, no scene field, no message.
- **Per-axis resize only when the frame is on every member's own axes (`framesAligned`).** Otherwise do the even resize and say `SCALE_NEEDS_DEFORM`; never fall back to the nearest own axis. The rule holds in every place: the drawn faces, three's own gizmo, the pivot maths, modalTransform's locked Resize, and `applyOriented` (which refuses with the same sentence).

## Axis locks and chips
- **A lock the person cannot see never acts.** The drawn faces and `modalTransform` `chipLocks` honour a lock only while `#gizmo-axis-chips` is on screen (`axisChipsOnScreen`). The chip clears another style's lock at once and a hidden row's lock after a short grace, never mid-drag. (`GizmoOrientChip.svelte`)
- **Draw gizmo lines as thin meshes.** A `THREE.Line` in a gizmo face is not drawn by this gizmo's render path. (`faces.js`: `lockLine`)
- **Do not replace the pixel check in `puck-axes` with a flag check.** The `visible` flag passed while the line drew blank.
- **Do not notify a store on press while the centre-hold timer runs.** A notify on press stops the timer, so the gizmo menu never opens. The hold is installed per element; a hold further out stays the handle's. (`gizmoMenu.js`: `HOLD_MS`) Suite `puck-chips-c7`.
- **A `$effect` that seats the chip must not read the `$state` it writes.** It loops.
- **The shared ContextMenu's separator is `{section: ' '}`.**
- **Moving a Settings card to another page reds `lock-settings`, `lock-search` and `settings-shell` by design.** Update their expectations in the same change.

## Seating a gizmo instance
- **Re-seat every new gizmo instance.** The gizmo is unmounted for Play and VR and made again; a new TransformControls sits on an empty group at the origin until attached. Scene calls `objectActions.reseatGizmo()` once per new instance; the attach decision is one function, `seatGizmo`, shared with `applySelectionSet`. Suite `play-gizmo-restore`.
- **A pivot re-seat is not a new selection.** `reseatPivot()` (after every origin write) keeps `pivotOnly` and a hand-placed origin; only a new selection clears them, or "Move origin" cancels at once and the drag moves the object. (`multiTransform.js`)
- **`reseatPivot()` always leaves a gizmo attached.** A zero offset clears the origin, and the object must take the gizmo back or it vanishes until reselect. End an origin drag through `commitOriginDrag()`, shared by the handler and headless tests.
- **Guard `releasePointerCapture` once per element.** `GizmoControls` remounts after every Play and selection gap, so `pointerCaptureGuard.js` tracks wrapped elements in a module WeakSet; a per-mount wrapper would stack.

## Orbiting and visibility
- **The app itself suppresses orbiting during a gizmo drag.** Scene's `dragging-changed` hook goes through `cameraPreview` `activeOrbit`: threlte's TransformControls disables the OrbitControls in its own context slot, which is a dead instance after the editor's OrbitControls remounts.
- **`dispose()` a dropped OrbitControls.** three keeps its DOM listeners and it keeps steering the camera.
- **Hide the gizmo through `getHelper()`.** The visuals live there, so `controls.visible = false` hides nothing. (`GizmoControls.svelte`)
