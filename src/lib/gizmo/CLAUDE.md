# src/lib/gizmo: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Gizmo orientation modules and the one frame rule
Files: `src/lib/gizmo/gizmoFrames.js:62` (`frameFromNormal`), `src/lib/gizmo/gizmoOrientation.js:37` (`gizmoOrientation`), `src/lib/gizmo/orientationActions.js:36` (`chooseOrientation`), `src/components/menu/GizmoOrientChip.svelte:67`, `src/lib/ai/orientTransform.js:123` (`applyOriented`)
- `src/lib/gizmo/gizmoFrames.js` is pure (three only). `gizmoOrientation.js` is a leaf: stores plus the frame maths. `orientationActions.js` is what the UI calls. `components/menu/GizmoOrientChip.svelte` is the chip and `ai/orientTransform.js` the agent side.
- `orientationActions.js` reaches scenePick, so never import it from objectActions or multiTransform.
- There is one rule for "this element's frame", used by Edit Mesh's three modes, the object-mode orientation and the agent tools.
- Face: Z is the normal; X / Y are seeded from the owner's axis least aligned with it and turned about the normal to the pick's longest border edge.
- Edge: X runs along it; Z is the mean normal of the faces that share it.
- Vertex: Z is the corner-angle weighted mean normal; X / Y are the owner's axes laid into the plane.
- Normals that cancel give the owner's frame.

## Object-mode orientation, the pivot seat and the resize rule
Files: `src/lib/multiTransform.js:663` (`tickGizmoOrientation`), `src/lib/multiTransform.js:68` (`pivotFrame`), `src/lib/multiTransform.js:72` (`standIn`), `src/lib/gizmo/gizmoOrientation.js:179` (`framesAligned`), `src/lib/gizmo/gizmoOrientation.js:34` (`SCALE_NEEDS_DEFORM`)
- World is an unturned proxy, not a flag. Why: three draws Resize handles in the gizmo object's own frame whatever `space` says.
- `gizmoOrientation` is world | local | face | custom, per person and session only: no storage, no scene field, no message.
- World / Local on one plain object are three's own `space`, enforced once per frame in `multiTransform.tickGizmoOrientation`. Every attach path lands there.
- Every other case seats the selection pivot turned to the frame (`pivotFrame`). One plain object under Face / Custom rides the pivot as a `standIn`; Scene registers what a direct drag does for it (constraints held, auto-key).
- Typed values keep their meaning: the panel's rows read the pivot's turn since the seat, and `applyPivotTransform` writes a turned seat through an unturned stand-in.
- The resize rule: per-axis resize only when the frame is on every member's own axes (`framesAligned`); otherwise the even resize and `SCALE_NEEDS_DEFORM`. Never fall back to the nearest own axis.
- The resize rule holds in every place: the drawn faces, three's own gizmo, the pivot maths, modalTransform's locked Resize, and `applyOriented` for an app.

## A lock the person cannot see never acts
Files: `src/lib/modalTransform.js:307` (`chipLocks`), `src/lib/gizmo/gizmoControls.js:86` (`axisChipsOnScreen` check), `src/components/menu/GizmoOrientChip.svelte:67` (`#gizmo-axis-chips`)
- A press-and-drag from the Move / Rotate / Resize button (and the phone strip) starts with the puck's chip lock: `modalTransform` `chipLocks()` seeds `st.locks`.
- The drawn faces honour the lock only while `#gizmo-axis-chips` is on screen.
- GizmoOrientChip clears a lock that belongs to another style at once, and a hidden row's lock after a short grace, never mid-drag.

## Pointer capture guard, default style, lazy loading and gotchas
Files: `src/lib/gizmo/pointerCaptureGuard.js:11` (`guardReleaseCapture`), `src/components/GizmoControls.svelte:17`, `src/lib/gizmo/gizmoPrefs.js:37` (`GIZMO_STYLE_DEFAULT`), `src/lib/gizmo/orientationLazy.js:13` (`warmOrientation`), `src/lib/gizmo/orientationLazy.js:31` (`orientationAction`)
- GizmoControls guards the canvas's `releasePointerCapture` (Stop while carrying by the touch Grab threw) through `gizmo/pointerCaptureGuard.js`.
- The guard wraps an element once, tracked in a module WeakSet. Why: the component remounts after every Play and selection gap, so a per-mount wrapper would stack.
- The default gizmo style is B on every device (`gizmoPrefs`: no 'auto', no pointer-kind store). No gizmo is drawn in VR.
- A `$effect` that seats the chip must not read the `$state` it writes.
- The shared ContextMenu's separator is `{section: ' '}`.
- A Settings card that moves pages reds lock-settings, lock-search and settings-shell by design.
- The chip and `orientationActions` load on the first selection through `gizmo/orientationLazy.js` (`warmOrientation`, `orientationAction`); /play never fetches them. The frame maths stays static with the gizmo.

## Agent tools and suites for orientations
Files: `src/lib/ai/orientTransform.js:123` (`applyOriented`), `src/lib/ai/orientTransform.js:188` (`'normal'` orientation), `tests/e2e/gizmo-orientations.test.cjs`, `tests/e2e/agent-orientations.test.cjs`, `tests/unit/gizmoOrientations.test.js`
- `update_objects` takes move / turn / resize with `orientation` "world" | "local" | `{face: {object, normal, point}}`.
- `edit_shape {action: mesh}`'s vertex move takes "local" | "world" | "normal" | a face.
- A per-axis resize off the object's own axes is refused with the Inspector's sentence.
- Orientation support adds no new tool name. Keep it that way.
- Suites: e2e `gizmo-orientations` (B0 is the first press after the first selection), `gizmo-touch-default` (hit sizes on three phone viewports), `agent-orientations` (a real MCP stdio client; needs `npm ci` in tools/agent), vitest `gizmoOrientations`.

## The puck's axis chips
Files: `src/lib/gizmo/faces.js:402` (`lockHit`), `src/lib/gizmo/faces.js:446` (`lockLine`), `src/lib/gizmo/gizmoControls.js:91` (`axisLock`), `src/lib/gizmo/gizmoOrientation.js:56` (`gizmoAxisLock`), `src/lib/gizmo/gizmoOrientation.js:58` (`AXIS_LOCKS`)
- The pieces: `src/lib/gizmo/faces.js` (`lockHit`, `lockLine`), `gizmoControls.js` (`tc.axisLock`), `gizmoOrientation.js` (`gizmoAxisLock`, `AXIS_LOCKS`), `GizmoOrientChip.svelte` (`#gizmo-axis-chips`).
- With the puck (gizmo style C) a row of six 44 px chips sits next to the orientation chip: X Y Z, a gap, XY YZ XZ.
- The row follows the same seating rule as the chip: only on a side that shows the viewport. When the chip has no free side neither shows, and the Inspector's Transform block then has the orientation but no axis lock.
- A picked chip holds the puck's drags to that axis or plane in the orientation in force (World / Local / Face / Custom): the disc and the lift move along it, the ring turns about it (for a plane, about its normal), the knob resizes along it.
- When the frame is not on the object's own axes the knob stays the even resize and says why (the resize rule).
- An axis pick draws a long line in the axis colour through the object; a plane draws none.
- Picking the same chip again gives free drag, the default.
- The axis lock is per person and session only, like the orientation.
- Trap: a `THREE.Line` in a gizmo face is not drawn by this gizmo's render path (measured blank on both slot kinds). Draw lines as thin meshes, like every handle.
- A suite's `visible` flag passed with the blank line, so puck-axes row .2b reads screenshot pixels. Do not replace a pixel check with a flag check.
- No agent tool change: `update_objects` with orientation already reaches the transform.
- Suites: e2e `puck-axes` (folded and unfolded with real CDP touch, and desktop), `gizmo-handle-long-press`, `gizmo-styles-103`.

## Gizmo chips pill, the lock ruling the puck, and the centre hold menu
Files: `src/lib/gizmo/gizmoPrefs.js:87` (`gizmoChips`), `src/lib/gizmo/gizmoMenu.js:86` (`gizmoMenuRows`), `src/lib/gizmo/gizmoMenu.js:127` (`HOLD_MS`), `src/components/menu/GizmoOrientChip.svelte:304` (`fitSheet`), `src/components/ContextMenu.svelte:90` (`fitSheet`)
- The puck's chip row is one compact pill (orientation + axis lock); a tap opens the chips.
- Setting `gizmoChips` (Settings > Controls > Gizmo "Show axis and orientation chips": Off / Compact / Always open) is kept per style. Styles with axis handles start Off, the Puck starts Compact.
- World / Local are also in the Move / Rotate / Resize buttons' menu.
- An axis lock rules the puck: the lift arrow and the ring follow it, ruled-out handles are dimmed and inert, and the drag readout says what really happens (above the bottom bar on touch, under the gizmo with a mouse).
- A centre hold (500 ms, 8 px slop) opens the gizmo menu (`gizmo/gizmoMenu.js`: Show chips, Orientation, Lock, Gizmo style, Handle size, Snap, Reset rotation / scale, Gizmo settings...).
- The centre hold is installed per element, and a hold further out stays the handle's.
- Trap: a store notify on press stopped the hold timer. Do not notify a store on press while the timer runs.
- The orientation pill's menu ends with "Gizmo menu...". `ContextMenu` has an opt-in `fitSheet`.
- Do not add a gizmoMenu test hook. Why: one split gizmoMenu.js into its own chunk; without it the export manifest is back to 885.
- Suite: e2e `puck-chips-c7`.

## A new gizmo instance is re-seated
Files: `src/lib/objectActions.js:249` (`reseatGizmo`), `src/lib/objectActions.js:209` (`seatGizmo`), `src/lib/objectActions.js:268` (`applySelectionSet`), `src/lib/playMode.js:181` (`exitPlay`), `tests/e2e/play-gizmo-restore.test.cjs`
- The transform gizmo is unmounted for Play and for VR and made again afterwards. A new TransformControls sits on an empty group at the origin until something attaches it.
- `objectActions.reseatGizmo()` seats it on the selection that still stands (tool and pivot too) or detaches it. It is the attach decision of `applySelectionSet`, one function: `seatGizmo`. Scene calls it once per new instance.
- The agent's play/stop goes through the same `playMode.exitPlay()`. Suite: play-gizmo-restore.

## The app itself disables orbiting during a gizmo drag
Files: `src/components/Scene.svelte:528` (`dragging-changed`), `src/lib/cameraPreview.js` (`activeOrbit`), `src/components/GizmoControls.svelte:179` (`getHelper()`)
- Scene's `dragging-changed` hook suppresses orbiting through `activeOrbit`. Why: threlte's `<TransformControls>` disables OrbitControls against its own context slot; when the editor's OrbitControls remounts (camera preview), the suppression points at a dead instance and a drag also orbits.
- dispose() a dropped OrbitControls. Why: three keeps its DOM listeners and it keeps steering the camera.
- Gizmo visuals live in `getHelper()`, so `controls.visible = false` hides nothing.

## A gizmo re-seat is not a new selection and always leaves a gizmo
Files: `src/lib/multiTransform.js:305` (`reseatPivot`), `src/lib/multiTransform.js:259` (`commitOriginDrag`)
- `reseatPivot()` (after every origin write) keeps `pivotOnly` and a hand-placed origin; only a new selection clears them. Why: resetting cancelled "Move origin" at once and the drag moved the object.
- It always leaves a gizmo attached. Why: a zero offset (Centre on a centred primitive, Reset) clears the origin, and the object must take the gizmo back or it vanishes until reselect.
- Drag end is `commitOriginDrag()`, shared by the handler and headless tests.
