---
paths:
  - "src/lib/ai/geometryTools.js"
  - "src/lib/ai/meshWordsCore.js"
  - "src/lib/ai/meshSelectCore.js"
  - "src/lib/ai/meshFactsCore.js"
  - "src/lib/ai/uvToolsCore.js"
  - "src/lib/ai/editPlayer.js"
  - "src/lib/ai/uiStateCore.js"
  - "src/lib/meshOps/chainBevel.js"
  - "src/lib/captureHold.js"
---
# AI mesh tools: rules

edit_mesh (selection by words, edge ops, loop cut, transform, the person's session, play), the mesh summary, and UV editing by tool.

## Shape of the feature
- **Mesh and UV work adds no tool name, wire message, history kind or build file.** Everything rides `edit_mesh`, `set_look` actions and a screenshot view, so older peers apply the result as an ordinary mesh edit.
- **An AI mesh op and the toolbox op produce the same mesh.** Run the toolbox's own cores (`bevelEdgeRunsCore`, `dissolveEdgeRegions`, the kernel loop cut), never a second implementation. e2e `mesh-kernel-fixes-110`.
- **New schema fields carry no description; `along` and `pivot` are declared once and shared by shear and transform.** The listing is on a byte budget; the words live in the tool's full text.
- **Keep `meshWordsCore`, `meshFactsCore` and `uvToolsCore` pure cores.** They import only other cores and `agent/narrowAnswer.js`, and keep no narrow-answer stub of their own. Unit `meshWords110`, `meshFacts110`, `uv108`.

## Selection and answers
- **An unknown `select.mode` is an error.** Read as faces by default, "edges" would run a face bevel.
- **An edge is a welded key pair on a face's border, never a triangle diagonal; half a quad is not a face.** This holds for selection, the summary, soft-move distance along edges and the person's pick. (`faceEdit.js`: `edgeKeyOf`)
- **A select is evaluated in one fixed order.** Filters ANDed (indices, normal, box, slot, all, world box, island, like, newLoop), then linked, then loop / ring, then border, grow, shrink, invert. (`meshWordsCore.js`: `pickByWords`)
- **An edge loop stops at a pole exactly like the session's loop.** A cylinder rim whose cap is kites breaks at every other vertex: the rim is reached with `border`, not `loop`.
- **edit_mesh `ops: []` previews answer `faces` and `vertices` as narrow objects, not arrays.** One owner for the preview shape; do not bring back a capped array with `truncated`.
- **Keep the `summary: true` hook in `editMeshTool` a few lines.** The function is shared.
- **Mesh symmetry checks vertices and face centres.** A box without its top is not symmetric top to bottom. (`meshFactsCore.js`)
- **The person's pick reaches `show {action: "panels"}` (screen.editing) by registration (`uiStateViews.editing`), never by import.** A dynamic import of geometryTools or meshWordsCore from the lazy panels read splits chunks, and a static import from personTools breaks unit suites that load it without the scene mocks. e2e `connector-ui-state`.

## Edge ops
- **A bevel of a connected run of edges goes through `bevelEdgeChains`, lone edges through the kernel bevel first.** The kernel `bevelEdges` works one edge at a time and does only every other edge of a run. Unit `meshChainBevel110`.
- **The chain bevel profile is a quadratic that stays inside the corner, never a sine bulge.** A sine bulge leaves the corner at high profile. (`chainBevel.js`)
- **Edge `delete` removes the whole faces along the edges, as the toolbox's Delete does.** Do not bring half-quad deletes back. e2e `mesh-edge-vertex-ops`, `mesh-kernel-ops-b`.
- **edit_mesh inset does not use `insetDistanceToFraction`.** It under-insets squares; bevel still uses it.
- **Edge ops with no session pass the before partition explicitly.** Kernel ops go through `objectKernelCommit`, the soup cores through `commitMeshGeoTriple`. (`faceEdit.js`: `edgeOpOnObject`)
- **A loop cut slices along the ring, with every quad counted from the low end of the axis.** Slicing each ring quad across the walk never closes a loop around a box; a mixed side means a placed cut does not meet itself. (`faceEdit.js`: `loopCutAlong`)
- **`transform` applies scale, then rotate about the pivot, then offset, then along the normals, and changes positions only.** (`commitMeshGeoSnapshot`)
- **`shading {smooth}` is not its own undo step.** `setShadingSmooth` records no undo, like the person's button; do not add a separate smooth / flat op.
- **Every `edit_shape {mesh}` op runs through `meshOpOnObject`.** The toolbox's kernel commit, one undo step per call, all or nothing. (`faceEdit.js`)
- **Boolean and convert open a history batch only when none is open, and tools call the toast-free, selection-free twins.** A nested `beginHistoryBatch` flushes the caller's batch; `booleanObjectsResult` and `convertToMesh(uuids, {select: false})` leave the person's selection alone. (`meshBoolean.js`, `objectActions.js`)

## The person's Edit Mesh session
- **Only the connector's person tab and the in-app assistant may run `session`.** The scene tools carry `personTab: true` from tpAgent down to the tool; only edit_mesh reads it.
- **`sessionRefusal` refuses with nothing changed.** In Play, in a headset, while watching someone's view, mid-drag, mid box-select, or with Edit Mesh open on another object. e2e `agent-mesh-session-110`.
- **A session the AI closes gets its own agent log line.** That is how history owns the sealed Done step. (`agentLogSummary.js`)
- **There is no ask on open and no history refusal for a step that holds the person's own edits.** Do not document or assume either.

## Play (`editPlayer.js`) and captures
- **With `play` the ops run exactly as without it.** The real mesh is the end shape at once (saved, synced, one undo step); the motion is a tween geometry swapped in only between the scene's `onBeforeRender` and `onAfterRender`, so a save, raycast, peer or undo mid-play sees the real mesh.
- **A swap of the real geometry ends the play.** Frames whose vertex count differs from the end shape cannot tween: the play starts at the last such frame.
- **Read an indexed primitive's start frame through `toNonIndexed`.** Its first edit turns it into a soup in that order.
- **Peers get the end shape only.** The play belongs to the tab that runs the call, and the answer says where (`play.where`). Unit `liveEdits110`, e2e `agent-live-edits-110`.
- **Every capture path takes the capture hold around its synchronous render.** The player skips the tween swap while it is held, so thumbnails, the AI screenshot and room heartbeats draw the saved shape. Share-a-moment does not take it: it records what the person saw. (`captureHold.js`: `holdCapture`, `asCapture`)
- **`captureHold.js` stays a leaf with no imports.**

## UV by tool (`uvToolsCore.js`, `lookTools.js`)
- **`uv_islands` answers counts and bounds, never coordinates.** Islands are keyed at the UV editor's own weld and numbered by first triangle, so numbers are stable across a commit (the triangle order is kept).
- **A raster cell centre on an edge counts for neither island.** Otherwise two islands that only touch read as overlapping.
- **`transform_uv` edits the triangle soup, like set_uv on faces.** An indexed face's corners are shared with neighbours the pick does not include.
- **UV edits commit through `uvEditor.uvCommit`, after `uvEditable`.** One meshgeo message an older peer applies and one undo entry; a mesh too large to sync is refused before anything is read or written. e2e `connector-uv-108` (needs `OLD_APP_URL`).
- **The UV picture is drawn on a canvas of its own, never the renderer or the tab.** A cross-origin image falls back to the labelled grid and the answer says so; the agent package never falls back to the live canvas. `uvPicture` is handed to the screenshot by tpAgent, never imported there.
