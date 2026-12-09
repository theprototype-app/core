# reference-images: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Reference image rows: fields, crop and flip
Files: `src/lib/underlays.js:311` (`updateUnderlay`), `src/lib/underlays.js:131` (`underlayHeight`), `src/lib/underlays.js:368` (`textureWindow`), `src/lib/underlayEdit.js:24` (`cropPatch`), `src/components/UnderlayLayer.svelte:63` (`underlay:<id>` plane name)
- The files: `underlays.js` is the store and wire leaf, `UnderlayLayer.svelte` draws, `menu/UnderlayWindow.svelte` is the Reference images window, `underlayEdit.js` is pure maths (with vitest), `underlayGizmo.js` is the gizmo.
- The plane stays unpickable, so every edit starts in the Reference images window.
- New row fields are absent at their default: `locked`, `flipX`, `flipY`, `gray`, `crop: [l, t, r, b]` (insets, each side < 1, with a 5 % window kept per axis). Why: an untouched row stays byte-identical on the wire and in IndexedDB, and an older peer's normalizer drops the fields.
- `width` is the visible width: `underlayHeight` folds the crop in.
- `cropPatch` keeps the full image's size and moves the centre, so a crop leaves the picture where it lies (mirrored on a flipped row).
- Crop and flip are one texture window (`textureWindow`): a flip is a negative repeat from the window's far edge.
- Grayscale is one uniform on the plane's own program, with no recompile.
- Suites `underlay` and `underlay-edit`.

## Reference image gizmo, calibrate and lock
Files: `src/lib/underlayGizmo.js:90` (`startUnderlayGizmo`), `src/lib/underlayGizmo.js:289` (`underlayCalibrateClick`), `src/components/Scene.svelte:546` (`isUnderlayProxy`), `src/lib/underlayEdit.js:50` (`headingOfPlane`), `src/components/Scene.svelte:1335` (`snapAnchorPicking`)
- The gizmo is the app's one TransformControls on a scene-root proxy (`isUnderlayProxy`, the lodLevelEdit shape). Scene routes it first in both hooks and sends no `move`.
- The row is written through `updateUnderlay`: locally, or the shared row reaches the room as itself.
- Starting the gizmo puts the object selection down. Any selection, Play, VR, the window closing, Lock or removal takes the gizmo off. Scene's "no selection, no gizmo" detach waits while it is up.
- Scale keeps the aspect: the dragged axis sets the factor, and the proxy resets to scale 1 after each drag.
- Lay flat and Stand up keep the heading (`headingOfPlane`).
- Calibrate: two viewport clicks hit the picture's plane. Scene asks `underlayCalibrateClick` ahead of its gizmo guard (the snapAnchorPicking shape), the window asks the real length, and the picture scales by real / measured about the first point.
- Lock pins the pose only: gizmo, numeric fields, Lay flat / Stand up, size, height, calibrate. Flip, crop, grayscale and opacity stay editable.

## Reference images have no undo: Esc and Reset instead
Files: `src/lib/underlayGizmo.js:225` (`cancelUnderlayDrag`), `src/lib/underlayGizmo.js:247` (`markUnderlayBaselines`), `src/lib/underlayEdit.js:129` (`editSnapshot`), `src/lib/captureModes.js:91` (`ref-calibrate`), `src/components/UnderlayLayer.svelte:119` (`underlay-calibrate`)
- No undo by design. Why: a reference image is a working aid outside the scene's history. No step is recorded and Undo leaves it alone.
- Esc during a gizmo drag ends it via three's `pointerUp(null)` and writes the drag's start pose. The capture keydown listener lives only while dragging.
- Calibrating is a capture-stack entry `ref-calibrate` (captureModes.js), so Esc or the banner cancels it. Esc in the length field cancels too.
- A row's Reset writes the `editSnapshot` (place, size, opacity, flip, crop, gray) taken when the window opened (`markUnderlayBaselines`). Rows added later reset to how they were when they came.
- While calibrating, the layer draws the points, the line and its length in group `underlay-calibrate` inside `reference-underlays`. Find the image planes by name `underlay:<id>`, not by `children[0]`.

## AI and reference images: facts are free, the picture asks
Files: `src/lib/ai/referenceTools.js:3` (`referenceShotGate`), `src/lib/agent/tpAgent.js:760` (`referenceShotGate` call), `src/lib/agent/screenshot.js:441` (`referencePicture` dep), `src/lib/ai/referenceCore.js:37` (`metresPerPixel`), `src/lib/connector/dispatcher.js`
- The files: `ai/referenceCore.js` is the pure pixel frame; `ai/referenceTools.js` holds facts, picture, overlay, placement and `edit_reference`; `ai/referenceAsk.js` is the picture gate. Hooks sit in `agent/tpAgent.js`, `agent/screenshot.js`, `agent/confirmGate.js gateOwner`, `connector/dispatcher.js`, `vectorTools.js`, `geometryTools.js`, and in the agent package `mcpTools.js` / `mcpServer.js` / `browserEngine.js` (under `tools/agent/src/`).
- `list_scene {references: true}` answers the narrow shape with place, size, `pixels` and `metresPerPixel`, and never a pixel.
- `screenshot {reference: id | {id, size, grid, overlay, mask}}` (the picture alone) and `screenshot {references: true}` (references in the frame) pass one gate, `referenceShotGate`, in `tpAgent`'s screenshot. Why: it is the only place the connector tab and the agent page share.
- `takeScreenshot` takes the picture through `deps` only (`referencePicture`, `references`), never through `opts`. Why: no caller's arguments can then put a reference into a frame.
- A reference shot answers `reference: {picture: [w, h] AS SENT, on: {reference, size}}`, and an outline is given in those pixels (x right, y down).
- A reference shot never falls back to the live canvas.

## The picture ask and its grants
Files: `src/lib/ai/referenceAsk.js:35` (`REFERENCE_GRANTS_KEY`), `src/lib/ai/referenceAsk.js:176` (`referenceGrants`), `src/lib/ai/referenceAsk.js:181` (`revokeReferenceGrants`), `src/lib/agent/confirmGate.js:364` (`gateOwner`), `src/components/menu/settings/AssistantViewSettings.svelte`
- The ask happens once per reference per app.
- The person's own row in a connector tab: a card with Yes / Always for my references / No. The answer is kept in localStorage `reference:pictureGrants` at the press. A No is kept for the page only.
- `referenceGrants()` is an array of `{app, always, references}`. `revokeReferenceGrants(app)` takes the `app` field (for example `connector:Claude`), not an index.
- The person's own row on an agent page is allowed without an ask.
- Another person's shared row asks its owner: `gateOwner` reuses `agentconfirmreq` / `agentconfirmans` with one additive field `ref`, sent to that peer only.
- The owner's tab (`ownerPictureAsk`) looks the row up among its own shared rows and words the card itself: Yes / All my shared references (this session) / No. Its memory is per asking peer and app, for the page.
- The asker's call answers `{needsConfirm, status: "pending", confirmId, note}` after a 3 s quick wait and reads the answer with `confirmId` + `wait`.
- The reference ask goes through `showAskToast` like every ask (one sticky card per question); words and buttons stay unchanged.
- Settings > Privacy (`AssistantViewSettings`) lists the kept picture answers per app, using `referenceGrants()` / `revokeReferenceGrants(app?)`. Revoke all clears the screen grants and the picture answers.

## Answer shapes, drawing on a reference and edit_reference
Files: `src/lib/ai/vectorTools.js:75` (`create_vector` schema, no required `kind`), `src/lib/ai/geometryTools.js`, `src/lib/ai/referenceTools.js:29` (`REFERENCE_TOOL_NAMES`), `src/lib/agent/toolFamilies.js:41` (`assets` family)
- Answer shapes differ by path. A connector error is an `error` frame carrying only the message: the `refused` / `denied` flags are gone, so tests match the words. The agent package answers an error as text with `isError`.
- Drawing is free (it reads the pose, no pixel): `create_vector {kind: "path", on, vertices, holes}` and `extrude_shape {on, points, holes, depth}`.
- A traced fill has no stroke. Why: a stroke stands half outside the outline.
- `extrude_shape` on a reference puts the back face on the plane.
- Both tools answer `on`, `changed` and `check` (the overlay call).
- `holes` also works on a plain closed path, in metres.
- `create_lathe {on: {reference, axis, size, snap}}` makes a side view at its real size.
- `on.snap` on create_vector / extrude_shape / create_lathe is app-side and moves points only.
- One writer per row: `edit_reference` (the connector lists it as `assets {action: "reference"}`: set in degrees, calibrate, level) changes only a row this tab holds. Another person's row is refused with the values in words, and nothing goes on the wire.
- The AI may lock a reference, never unlock it.
- `assets {reference add}` reads only `explorerItems` and refuses http / data / blob URLs.
- Suites: vitest `referenceAsk110`, `referenceCore110`; e2e `agent-reference-110` (through the MCP bridge), `connector-reference-110`, `connector-reference-peer-110`; shared helper `tests/e2e/lib/reference110.cjs`.

## Tracing a reference image's edge
Files: `src/lib/vector/traceCore.js`, `src/lib/ai/referenceTools.js:423` (`fullPixels`), `tools/agent/src/catalog.js:483` (`familyNames`), `tools/agent/src/listingBriefs.js:56` (`create_shape.from_image`), `src/lib/agent/toolFamilies.js:13` (`create_shape` family)
- `create_vector {kind: "trace", on, trace: {at, select: colour | figure, tolerance, simplify, minWidth, all, fillHoles}}`. The kind is inferred when only `trace` is given, and create_vector's schema does not mark `kind` required.
- The connector's `create_shape {action: "from_image"}` is a second action of create_vector on one tool. So `familyNames` is first-wins, the family brief keys its line `create_shape.from_image`, and the Worker's family map must accept the second action.
- `vector/traceCore.js` is pure and its own lazy chunk (+1 build file).
- It does a flood select from one pixel by colour distance to the seed or to the backdrop, and gives rings with holes (64 a shape). `minWidth` opens away thin lines touching the thing (door swings, dimension lines). Simplify is in picture pixels.
- It reads the picture at full detail in this tab (`fullPixels`, shared with snap) and answers points only: tier Free.
- Limit, stated in the UI and the tool text: flat art and plans. A shaded, low-contrast or clear subject in a photo comes back partial or refused (a bottle photo scored IoU 0.38), so photos are drawn by hand or by the AI's eye.
- Suites: vitest `traceCore110`; e2e `agent-trace-110`, `connector-trace-110`.

## The person's Trace button
Files: `src/lib/underlayGizmo.js:372` (`underlayTraceClick`), `src/lib/ai/referenceTools.js:496` (`traceForPerson`), `src/lib/ai/referenceTools.js:514` (`personWords`), `src/lib/captureModes.js:106` (`ref-trace`), `src/components/menu/UnderlayWindow.svelte:364` ("Leave out thin lines")
- In the Reference images window, `Trace...` is on any shown row, the person's own or shared. Why: a trace changes no picture.
- The flow: the `underlayTrace` store + capture `ref-trace` (Esc cancels), then Scene's click, then `underlayTraceClick` (ray, plane, `traceForPerson`).
- `traceForPerson` is the same create_vector call at the AI's 1024 picture. The result is named "Trace of <image>" and is one undo.
- "Leave out thin lines" means minWidth 8.
- A refusal is a toast in the person's words (`personWords`), and the trace keeps waiting for another click.
- Suite e2e `reference-trace-button-110` (plan fixture `addPlan` in reference110.cjs).

## Per-message lazy modules must use lazyOnce
Files: `src/lib/lazyOnce.js:14` (`lazyOnce`), `src/lib/peerHandler.svelte.js:239` (`confirmRelay`), `src/lib/agent/confirmGate.js:364` (`gateOwner`)
- The trap: peerHandler loaded confirmGate.js with `import().then` on every agentconfirmreq / agentconfirmans. On a slow page each hop took 5 s, longer than gateOwner's 3 s wait, so a kept answer came back late and a re-ask read it as a No.
- `src/lib/lazyOnce.js` is a leaf: the first message loads the module, later ones dispatch in the same task, and order is kept.
- Use `lazyOnce` for any per-message lazy module.
