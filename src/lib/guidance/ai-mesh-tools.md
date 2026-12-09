# ai-mesh-tools: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## UV editing by tool: `uv_islands` and `transform_uv`
Files: `src/lib/ai/uvToolsCore.js:31` (`islandsOf`), `src/lib/ai/lookTools.js:2374` (`uvIslandsTool`), `src/lib/ai/lookTools.js:2392` (`transformUvTool`), `src/lib/uvEditor.js:208` (`uvEditable`), `src/lib/uvEditor.js:1613` (`uvCommit`)
- UV editing by tool is two set_look actions and a screenshot view. It adds no new message, no new history kind, no save-format change and no new build file.
- `uv_islands` (a read, `set_look {action: "uv_islands"}`) answers one object's islands on a slot in counts and bounds, never the coordinates. The core is the pure `ai/uvToolsCore.js`.
- Islands are keyed in UV space at the UV editor's own 1e-5 weld and numbered by first triangle. Why: the numbers are stable across a commit because applyMeshGeo keeps the triangle order.
- Per island: triangles, bounds, centre, area, `mirrored`, `outside0to1`, `overlapsItself`. At most 20 islands a page (`more` / `nextFrom`).
- Overlap is measured on a 256 x 256 raster over the UVs' view, and is not measured past 60k triangles.
- A raster cell centre that lies on an edge counts for neither side. Why: otherwise two islands that only touch read as overlapping.
- `cannotEdit` in the answer is uvEditable's reason.
- `transform_uv` (`set_look {action: "uv_transform"}`) takes move / degrees / scale / flip / pivot for `faces` (set_uv's grammar), for `islands` by number, or for the whole slot.
- `transform_uv` numbers are in UV-view numbers; the description says the image on the faces goes the other way.
- `transform_uv` edits the triangle soup like set_uv {faces}. Why: an indexed face's corners are shared with neighbours the pick does not include.
- It commits through `uvEditor.uvCommit`: one meshgeo message that a 1.84 peer applies, and one undo entry.
- `uvEditable` refuses a mesh too large to sync before anything is read or written.
- Suite: vitest `uv108`.

## The UV picture: `screenshot {view: "uv"}`
Files: `src/lib/ai/lookTools.js:2459` (`uvPicture`), `src/lib/agent/screenshot.js:450` (`takeScreenshot`), `src/lib/agent/tpAgent.js:759` (`takeScreenshot(o, { uvPicture, lastChange })`), `tests/e2e/connector-uv-108.test.cjs:1`
- `screenshot {view: "uv", uuid, uv: {slot, show: texture | grid}}` is drawn by `lookTools.uvPicture`.
- The picture is the slot's image (the paint canvas first, then the map's image) with each island filled in its own colour and its number.
- A cross-origin image falls back to the labelled grid A-H / 1-8, and the answer says so.
- It is drawn on a canvas of its own, never the renderer, the tab or a panel. The answer is `uv` facts, with no camera.
- Chunk trap: `uvPicture` is handed to `takeScreenshot` by tpAgent, which holds lookTools through tools.js. Do not import it from screenshot.js. Why: a dynamic import in screenshot.js split lookTools out of the 505 KB tool chunk (901 build files), because chat attachments load screenshot.js without the tools.
- The agent package never falls back to the live canvas for view uv.
- Suite: e2e `connector-uv-108` (A is a connector, B a peer, `OLD_APP_URL` is a built v1.84.0 peer).
- The proof rows of that suite: a turned island has the same coordinates on B, on the 1.84 peer and after A's reload; a 180k-triangle mesh is refused and unchanged; the picture is square at the asked size with none of a magenta sheet laid over the tab.

## edit_mesh selection by words and the edges mode
Files: `src/lib/ai/meshWordsCore.js:60` (`meshTopo`), `src/lib/ai/meshWordsCore.js:304` (`parseSelectWords`), `src/lib/ai/meshWordsCore.js:471` (`pickByWords`), `src/lib/ai/geometryTools.js:789` (`FACE_OPS`), `src/lib/faceEdit.js:747` (`edgeKeyOf`)
- Mesh words add no tool name, no message, no history kind and no build file: everything goes through `edit_mesh` (`edit_shape {mesh}`) only.
- `select.mode: "edges"` is a third mode. A `select.mode` that does not exist is an error. Why: an unknown mode was once read as faces, so "edges" ran a face bevel.
- An edge is its welded key pair (faceEdit `edgeKey`), numbered in order of first use over the partition's faces. A face's inner diagonals are not edges.
- `ai/meshWordsCore.js` is a pure core (it imports meshSelectCore and the narrow answer only): `meshTopo` (faces, welded vertices, real edges and who touches whom, `faceEdges` in ring order), `parseSelectWords` + `pickByWords`, `describePick`, `parseTransform` / `transformPoints`.
- A select is evaluated in one order, always: the filters are ANDed together (indices, normal, box, slot, all, `world {box}`, `island`, `like`, `newLoop`), then `linked`, then `loop` / `ring`, then `border`, `grow`, `shrink`, `invert`.
- In edges mode `normal` / `slot` / `island` mean "the edges of those faces", and a box wants both ends of the edge inside.
- `border` is the rim of the faces the pick covers (every edge picked). A pick that covers no face, or no pick at all, gives the mesh's own open border. A direction word (`border: "top"`, and `loop` / `ring: "top"` in edges mode) gives the rim of the faces facing that way.
- A face `loop` on a lone quad is ambiguous (two loops): one is taken and the answer says so. `loop: "x"` names the axis the loop goes around.
- An edge loop stops at a pole exactly like the session's loop does. A 16-sided cylinder's rim breaks at every other vertex because the cap is kites: the rim is reached with `border`, not with `loop`.
- Carry is `{mode, tris | keys}`: an op with no select goes on with the previous op's faces, edges or vertices when that fits its mode.
- `agent/narrowAnswer.js` is owned by the data-eyes work; mesh words import it and keep no stub of their own.
- The new schema fields carry no descriptions; their words live in the fine tool's text. Why: the listing grew 587 B against an allowance of 600.
- Suites: vitest `meshWords110` (22 tests); e2e `agent-mesh-words-110` (three requests through the MCP bridge, one call each, read back on the host).

## edit_mesh edge ops: chain bevel, dissolve, delete, and the same-mesh rule
Files: `src/lib/meshOps/chainBevel.js:163` (`bevelEdgeChains`), `src/lib/faceEdit.js:3007` (`bevelEdgeRunsCore`), `src/lib/faceEdit.js:9544` (`edgeOpOnObject`), `src/lib/meshOps/bevel.js:992` (`bevelEdges`), `src/lib/faceEdit.js:9086` (`objectKernelCommit`)
- An AI mesh op and the toolbox op must produce the same mesh. Suite `mesh-kernel-fixes-110` asserts it.
- The kernel edge bevel (`bevelEdges`, one edge at a time, endpoints removed) does only every other edge of a connected run: 2 of a box top's 4, 8 of a rim's 16. A bevel of a connected run of edges therefore goes through `meshOps/chainBevel.js` `bevelEdgeChains`.
- `bevelEdgeChains` is a lazy chunk that takes a soup + partition in and gives one out, with every face authored. It plans each chain vertex once from its fan of faces: a side with one face gets the mitered corner inside it; a side with more faces slides along each unpicked edge; a chain end slides along the first and last unpicked edge (one face between takes the strip's whole end; more faces keep the vertex and a triangle closes it; none means the strip tapers).
- Lone edges go to the kernel bevel first (its commit derives the partition), then the chains.
- Branches (3 or more picked edges at one vertex) and borders are counted and said in the answer.
- The bevel profile is bevel.js's amount (profile x width at the middle) drawn as a quadratic that stays inside the corner. Do not use a sine bulge. Why: it leaves the corner (profile 1 with 8 segments stood 5 mm outside a 1 m box).
- `faceEdit.edgeOpOnObject` runs bevel / dissolve / slide / extrude / subdivide / fill with no session: kernel ops go through `objectKernelCommit`, the two soup cores through `commitMeshGeoTriple` with the before partition passed explicitly.
- edit_mesh edge bevel and dissolve run the toolbox's own cores: `faceEdit.bevelEdgeRunsCore` and the kernel's `dissolveEdgeRegions`.
- Edge `delete` in edit_mesh removes the whole faces along the edges, and the toolbox's Delete does the same. Tests that asserted a half-quad delete were changed for this (suite `mesh-edge-vertex-ops` 12 to 8, suite `mesh-kernel-ops-b` edelete); do not bring half quads back.
- edit_mesh inset does not use `faceEdit.insetDistanceToFraction` (it under-insets squares); bevel still does, which is an open item.
- edit_mesh `shading {smooth}` is not its own undo step, like the person's button.
- Suite: vitest `meshChainBevel110` (8 tests).

## edit_mesh loop cut, transform and shear
Files: `src/lib/faceEdit.js:9422` (`loopCutAlong`), `src/lib/ai/meshWordsCore.js:912` (`parseTransform`), `src/lib/faceEdit.js:6641` (`commitMeshGeoSnapshot`), `src/lib/ai/geometryTools.js:790` (`VERTEX_OPS`), `src/components/menu/MeshEditPopup.svelte:42` (`shearAxis`)
- The toolbox's Loop cut slices along the ring and closes the loop, or says why it cannot. The trap to avoid: slicing each ring quad across the walk never closes a loop around a box.
- `loop_cut {around: x|y|z}` and `{through: edge}` (`loopCutAlong`) cut along the ring with the same kernel operator as the toolbox, handed each quad's side edges, with every quad counted from the same side (the low end of the axis) so a placed cut meets itself. No select means the whole mesh.
- The loops a loop cut makes are kept for the rest of the call: `select {mode: "edges", newLoop: n}` picks them.
- `transform` works in every mode and applies in this order: scale, then rotate {axis, angle in degrees} about the pivot (centre of the picked vertices, the origin, or a point), then offset, then along the normals. It changes positions only (`commitMeshGeoSnapshot`).
- `op: 'shear'` is in FACE_OPS and VERTEX_OPS (geometryTools.js) and in the toolbox (MeshEditPopup / MeshToolOptions: move axis, along axis, amount). It works in the gizmo's frame, about the gizmo's point.
- `along` and `pivot` are declared once in the op schema and shared by shear and transform (for transform, `along` is normals | x | y | z). Do not declare them a second time.

## edit_mesh answers and the person's own pick in ui_state
Files: `src/lib/ai/geometryTools.js:2088` (`meshEditingView`), `src/lib/ai/uiStateCore.js:230` (`uiStateViews`), `src/lib/faceEdit.js:9522` (`vertexSessionPick`), `src/lib/ai/meshWordsCore.js:846` (`describePick`)
- A preview with a wordy select or an edges select answers `picked` alone: {count, summary, items 20..100, more, next}, bounds in local and world space, area / length, and `loops` with `closed`.
- An old-style select keeps its lists and gains `picked` without rows.
- Every edit answers `changed`: objects, counts and world bounds before and after.
- While a mesh is open in Edit Mesh, `ui_state.editing {object, mode, tool (faces mode), picked, counts}` reports the person's own pick. `geometryTools.meshEditingView` turns the session's triangles, edge keys and vertex points into edit_mesh's own numbers so the pick can be named in the next call. Half a quad is not a face.
- `meshEditingView` reads the stores through faceEdit's re-exports and the vertex session through the hooks meshEdit already registers (`faceEdit.vertexSessionPick`).
- The view reaches ui_state by registration (`uiStateCore.uiStateViews.editing`), never by import. Why: a dynamic import of geometryTools or meshWordsCore from the lazy uiStateTool split chunks (+1 / +2 build files, measured), and a static import of geometryTools from personTools broke every unit suite that loads personTools without the scene mocks.
- Suite: e2e `connector-ui-state` case 2b covers `editing`.

## edit_mesh inside the person's own Edit Mesh session
Files: `src/lib/ai/geometryTools.js:1432` (`sessionRefusal`), `src/lib/agent/tpAgent.js:516` (`personTab`), `src/lib/agentLogSummary.js:347` (agentLogSummary)
- `edit_mesh {session: open | keep | close}` and `select {picked: true}` run the edit in the person's own Edit Mesh.
- The connector's scene tools carry `personTab: true` (tpAgent optsFor, then agentRun, then executeAiTool). Only edit_mesh reads it.
- `geometryTools.sessionRefusal` refuses, with nothing changed, in Play, in a headset, while watching someone's view, mid-drag, mid box-select, or with Edit Mesh open on another object.
- A session the AI closes gets its own agentLogSummary line, so undo_last owns the sealed Done step.
- There is no ask on open, and no undo_last refusal for a step that holds the person's own edits. That follow-up work was reverted; do not document either as shipped.
- Suite: e2e `agent-mesh-session-110`.

## edit_mesh soft move (falloff)
Files: `src/lib/ai/meshWordsCore.js:999` (`parseFalloff`), `src/lib/ai/meshWordsCore.js:1011` (`falloffWeight`), `src/lib/ai/meshWordsCore.js:1037` (`softWeights`), `src/lib/proportional.js:33` (`falloffWeight`)
- Live edits add no tool name, no message and no history kind: `edit_mesh` gains `ops[].falloff` on `transform` and a top-level `play`.
- The soft move is pure code in `meshWordsCore` (`parseFalloff`/`falloffWeight`/`softWeights`). A falloff is a radius in object-local metres or `{radius, curve, connected}`.
- The default curve is the smoothstep of the person's own proportional edit (`proportional.falloffWeight`).
- Distance is straight-line, found through a grid of the picked vertices (cell = radius). `connected` uses Dijkstra along the real edges; a quad's diagonal is not an edge, so a grid's diagonal neighbour is two edges away.
- The soft vertices turn about the pick's pivot and go `w` of the way (a lerp of the full transform). The op answers `soft: n`.

## edit_mesh play: an edit that shows over time
Files: `src/lib/ai/editPlayer.js:108` (`playTimeline`), `src/lib/ai/editPlayer.js:124` (`controlPlayState`), `src/lib/ai/editPlayer.js:31` (`PLAY_MAX_AT_ONCE`), `src/lib/ai/editPlayer.js:421` (`#edit-play-bar`), `src/lib/ai/geometryTools.js:1972` (`playAnswer`)
- With `play` (`src/lib/ai/editPlayer.js`) the ops run exactly as without it, so the real mesh is the end shape at once: saved, synced and undoable.
- A played call opens its own history batch when none is open, labelled `AI: edit_mesh (played)` (the agent paths already batch per call), and a wire batch (one envelope).
- The tab shows the motion from frames (positions + normals) taken before the first op and after each op. A scene `onBeforeRender`/`onAfterRender` pair (chained like lod.js) swaps a tween geometry in only while the renderer draws, so a save, a raycast, a peer or an undo mid-play sees the real mesh.
- A swap of the real geometry (undo, a peer, another edit) ends the play on the next tick.
- Frames whose vertex count is not the end shape's cannot tween: the play starts at the last such frame (an extrude shows at once, the moves after it play).
- An indexed primitive's start frame is read through `toNonIndexed`. Why: its first edit turns it into a soup in that order.
- The timeline is pure (`playTimeline`/`advancePlay`/`controlPlayState`/`frameOf`, eased per step). Control words: `pause resume slower faster step skip replay stop`, speed x0.125 to x8.
- The person's bar `#edit-play-bar` (Pause/Play, Slower, Faster, Step, Skip; button ids `#edit-play-<word>`) is plain DOM on the guideMarks chip tokens. Its buttons are 44 px on touch.
- The play belongs to the tab that runs the call. The connector runs in the person's tab, so they see it. The local agent package runs in its own page, and the answer says `play.where`. Peers get the end shape only; peers watching a play would need a presentational wire item and is an open item.
- Limits: 4 plays at once, 200,000 vertices, 32 kept frames. A play jumps to the end when the tab is hidden or quality sheds. A resting play ends after 5 min.
- Suites: unit `liveEdits110`; e2e `agent-live-edits-110`.

## Captures hold the play: captureHold
Files: `src/lib/captureHold.js:11` (`holdCapture`), `src/lib/cleanView.js:57` (`withCleanView`), `src/lib/cloudPlugin.js:433` (`captureThumbnail`), `src/lib/agent/screenshot.js`, `src/lib/ai/editPlayer.js:231` (`frameOf`)
- `src/lib/captureHold.js` is a leaf with no imports; keep it that way.
- `withCleanView` (scene thumbnail), the AI screenshot (plain and post-effects paths) and `cloudApi.captureThumbnail` (room heartbeats + publish) hold it around their synchronous render.
- editPlayer's onBeforeRender skips the tween swap while the hold is taken, so a capture mid-play draws the real mesh, which is the end shape.
- Share-a-moment does not take the hold: it records what the person saw.
- A new capture path must take the hold.
