---
paths:
  - "src/lib/underlay*.js"
  - "src/components/UnderlayLayer.svelte"
  - "src/components/menu/UnderlayWindow.svelte"
  - "src/lib/ai/reference*.js"
  - "src/lib/vector/traceCore.js"
  - "src/lib/lazyOnce.js"
  - "tests/e2e/lib/reference110.cjs"
---
# Reference images: rules
Underlay rows (store, layer, window, gizmo) and how the AI reads, asks for and traces them.

## Rows and editing
- **A new row field is absent at its default.** An untouched row stays byte-identical on the wire and in IndexedDB, and an older peer's normalizer drops the field (`locked`, `flipX`, `flipY`, `gray`, `crop`). (`underlays.js`)
- **Keep the plane unpickable.** A scene click never lands on a picture, so every edit starts in the Reference images window.
- **Write the row through `updateUnderlay` and send no `move`.** The gizmo is the app's one TransformControls on a scene-root proxy (`isUnderlayProxy`); Scene routes it first in both hooks, and a shared row reaches the room as itself. (`underlayGizmo.js`)
- **Starting the gizmo puts the object selection down; any selection, Play, VR, closing the window, Lock or removal takes it off.** Scene's "no selection, no gizmo" detach waits while it is up.
- **Lock pins the pose only.** Gizmo, numeric fields, Lay flat / Stand up, size, height and calibrate are refused; flip, crop, grayscale and opacity stay editable. Sort a new field into one side.
- **Record no undo step for a reference image.** It is a working aid outside the scene's history: Esc restores a drag's start pose and Reset writes the `editSnapshot` taken when the window opened (`markUnderlayBaselines`).
- **Make a viewport pick a capture-stack entry and ask it ahead of Scene's gizmo guard.** `ref-calibrate` and `ref-trace` in `captureModes.js` give Esc and the banner for free. (`underlayCalibrateClick`, `underlayTraceClick`)
- **Find image planes by name `underlay:<id>`, never `children[0]`.** The layer group `reference-underlays` also holds `underlay-calibrate`. Suites `underlay`, `underlay-edit`; vitest `underlayEdit`.

## What the AI may see
- **Facts are free, the picture asks.** `list_scene {references: true}` answers place, size, `pixels` and `metresPerPixel`, and never a pixel. (`ai/referenceTools.js`)
- **Every reference picture passes the one gate, `referenceShotGate`, in `tpAgent`'s screenshot.** It is the only place the connector tab and the agent page share.
- **`takeScreenshot` takes the picture through `deps` only (`referencePicture`, `references`), never through `opts`.** No caller's arguments can then put a reference into a frame. (`agent/screenshot.js`)
- **A reference shot never falls back to the live canvas.** When the picture cannot be made the call answers an error, not a viewport frame.
- **Answer the picture size as sent, and take outlines in those pixels (x right, y down).** `reference: {picture: [w, h], on: {reference, size}}` is the frame every drawing tool maps back from. (`ai/referenceCore.js`)

## The picture ask
- **Ask once per reference per app; keep a Yes or Always at the press, a No for the page only.** Grants live in localStorage `reference:pictureGrants`. (`ai/referenceAsk.js`)
- **`revokeReferenceGrants(app)` takes the `app` field (for example `connector:Claude`), not an index.** `referenceGrants()` is an array of `{app, always, references}`; Settings > Privacy lists and revokes through these two.
- **Another person's shared row asks its owner, and only that peer.** `gateOwner` reuses `agentconfirmreq` / `agentconfirmans` with one additive field `ref`. (`agent/confirmGate.js`)
- **The owner's tab looks the row up among its own shared rows and words the card itself.** Nothing the asker sends is shown as the question; its memory is per asking peer and app, for the page. (`ownerPictureAsk`)
- **The asker answers `{needsConfirm, status: "pending", confirmId}` after a 3 s quick wait.** The answer is read later with `confirmId` + `wait`, so the owner's hop must stay well under that wait.
- **Route the ask through `showAskToast`.** One sticky card per question, like every ask.
- **Load a per-message lazy module with `lazyOnce`, never `import().then` per message.** On a slow page each hop outlasted `gateOwner`'s wait, a kept answer came back late and a re-ask read it as a No. The first message loads; later ones dispatch in the same task, in order. (`lazyOnce.js`, `peerHandler.svelte.js`: `confirmRelay`)

## Drawing and editing by the AI
- **Match error words in connector tests.** A connector error is an `error` frame carrying only the message (the `refused` / `denied` flags are gone); the agent package answers text with `isError`.
- **Drawing on a reference stays free: it reads the pose, no pixel.** `create_vector`, `extrude_shape` and `create_lathe` take `on`; `on.snap` is app-side and moves points only.
- **A traced fill has no stroke.** A stroke stands half outside the outline.
- **One writer per row: `edit_reference` changes only a row this tab holds.** Another person's row is refused with the values in words, and nothing goes on the wire.
- **The AI may lock a reference, never unlock it.** Only the person unlocks.
- **`assets {reference add}` reads only `explorerItems` and refuses http / data / blob URLs.** The AI cannot bring in a picture the person does not hold.
- Suites: vitest `referenceAsk110`, `referenceCore110`; e2e `agent-reference-110`, `connector-reference-110`, `connector-reference-peer-110`.

## Tracing
- **Keep `kind` not required in `create_vector`'s schema.** The kind is inferred when only `trace` is given. (`ai/vectorTools.js`)
- **`create_shape {action: "from_image"}` is a second action on create_vector's tool.** So `familyNames` is first-wins, the family brief keys its line `create_shape.from_image`, and the Worker's family map must accept the second action. (`tools/agent/src/catalog.js`, `listingBriefs.js`, `agent/toolFamilies.js`)
- **Keep `vector/traceCore.js` pure and its own lazy chunk.** It is one build file and loads only on a trace.
- **A trace reads full-detail pixels in this tab (`fullPixels`) and answers points only.** That is why it needs no picture ask.
- **The person's Trace button runs the same call (`traceForPerson`) and allows any shown row, own or shared.** A trace changes no picture; a refusal is a toast in the person's words (`personWords`) and the trace keeps waiting for a click.
- **Say the limit in the UI and the tool text: flat art and plans.** A shaded or low-contrast photo subject comes back partial or refused.
- Suites: vitest `traceCore110`; e2e `agent-trace-110`, `connector-trace-110`, `reference-trace-button-110`.
