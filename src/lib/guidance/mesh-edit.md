# mesh-edit: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Vertex mode (meshEdit)
Files: `src/lib/meshEdit.js:435` (`tickMeshEdit`), `:1673` (`liveTwins`), `:267` (`selectAllVerts`)
- `meshEdit` is vertex editing, including the VR handle drag.
- `tickMeshEdit` re-poses the world-space handles when the object moves. Why: the handles are scene-root children and do not follow the object for free.
- Weld merges the ctrl-multi-selection to its centroid as one `meshgeo` undo entry. Why: a `'verts'` entry cannot hold per-handle befores.

## Face edit core: ops, gizmo, proxies
Files: `src/lib/faceEdit.js:125` (`registerEditProxy`), `:126` (`lookupEditable`), `:6365` (`applyGeometrySnapshot`)
- `faceEdit` is the topology core: coplanar and adjacent triangles form logical faces. Ops: extrude, inset, move, delete (all with outward-wound stitching), subdivide, flip, bridge.
- Bridge works on two multi-selected faces: ordered boundary loops, an equal-count gate, outward-wound walls. It pairs the loops by angle around their centres in one basis perpendicular to the tunnel axis. Why: the old closest-vertex anchor plus direction vote was tie-sensitive between aligned caps, and a one-step rotation gives a skewed tunnel.
- The move gizmo seats only while Move is the armed op. Why: a seated gizmo intercepted the next click and rigid-moved the face instead of applying the armed inset.
- The armed op defaults to `'move'`. Why: auto-apply commits the armed op on a plain click, so extrude-by-default turned every face click into an extrusion.
- `registerEditProxy` / `lookupEditable` let the edit tools run on a scene-root proxy (collider editing). Replicated edit messages for a proxy no-op on peers.
- `meshgeo` carries full-geometry snapshots. VR has rigid face-grab, live extrude adjust and user-editable caps.
- A closed region has no border, so extrude degenerates to a translate: refuse it with an explanation. That is also what Shell / Object granularity means for extrude.

## Edit wireframe and overlays
Files: `src/lib/faceEdit.js:849` (`buildEditWireframe`), `:804` (`editWireGeometry`), `:726` (`internalEdgeKeys`), `src/lib/faceEditState.js:120` (`meshEditWireframe`), `:145` (`meshEditTriWire`), `:138` (`meshEditOutline`)
- One shared edit wireframe overlay (`buildEditWireframe` / `editWireGeometry`) behind the `meshEditWireframe` local pref, honored by both vertex and face modes and rebuilt on every geometry swap.
- It draws the quad structure by default and hides every edge internal to a face (`internalEdgeKeys`). `meshEditTriWire` ("Show triangulation") shows the raw mesh. Why: diagonals are triangulation artifacts that `pickEdgeAt` skips and dissolve refuses.
- Selection and hover are separate overlay meshes (`face-edit-overlay` / `face-edit-hover`). Why: one shared tint made a just-deselected face look selected while the cursor rested on it.
- The object selection outline is suppressed while editing (`meshEditOutline`, default off). Why: it is a postprocessing pass composited after the scene, so no renderOrder or depthTest on the overlays can beat it.

## Stored face topology
Files: `src/lib/meshTopology.js:95` (`readStoredFaces`), `:204` (`carryFaces`), `:49` (`facesValidFor`), `src/lib/meshTopologyEdit.js:37` (`composeFaces`), `:70` (`appendOrigin`), `:83` (`appendedQuads`), `src/lib/faceEdit.js:5566` (`currentPartition`), `:5501` (`survivorOrigin`)
- The mesh is a triangle soup, but the face topology is stored: a partition of triangle indices lives on `geometry.userData.__topo` as `{counts, tris}`. Derivation (`pairQuads`) is only the fallback for a mesh nobody has edited yet.
- Read it with `readStoredFaces`, and inside faceEdit through `currentPartition()` (stored, else derived). Never re-derive where a partition might exist.
- Order of trust on every geometry swap: authored (the operator describes its own output) -> carried (`carryFaces`, kept only when the triangle count still matches exactly) -> derived once and stored.
- Why it is stored: rotating an extruded band 4 degrees leaves each wall quad's two triangles about 9 degrees apart, which no coplanarity threshold can tell from a real crease, so a derived partition lost every wall quad and the loop tools declined. `mesh-loop-hardening` 3b asserts 8/8 wall quads survive.
- Operators author through `composeFaces(oldFaces, origin, authored)`: authored faces win, unclaimed triangles rejoin their ancestor's face, brand-new ones become singletons. `appendOrigin` / `appendedQuads` cover append-only ops (`pushQuad` emits consecutive pairs), `survivorOrigin` covers ops that drop triangles and reindex.
- A face may hold more than two triangles: dissolve stores its fan as one n-gon.
- Still true of the soup: an extrusion wall is coplanar and adjacent with the flat side beneath it, so `groupFaces` merges them (Face granularity cannot isolate the band, which is why Quad exists). A quad's internal diagonal is a triangulation artifact, not an edge of the model.
- A missing or invalid partition re-derives: never a wrong result.

## Topology through live preview and saves
Files: `src/lib/faceEdit.js:6731` (`liveGeometryUpdate`), `tests/unit/meshKernelGltfTopo.test.js`
- Topology must survive the live preview (`liveGeometryUpdate`), or the commit has nothing to carry. A grab and a same-layout scrub write in place into a session-private geometry, so the stored partition stays. A layout change still swaps geometry, with the carry.
- GLTF autosave carries `__topo` for a single-material mesh: GLTFExporter writes `geometry.userData` as the primitive's `extras`, GLTFLoader reads them back, triangle order is kept (`meshKernelGltfTopo.test.js`).
- A multi-slot mesh is split into per-group primitives whose copies fail `facesValidFor` and are dropped. Its toJSON multiMaterial sidecar keeps the partition.

## Operators that emit new polygons
Files: `src/lib/faceEdit.js:4344` (`fanLoop`), `:4378` (`fanBest`), `src/lib/meshBooleanCore.js:541` (`repairTJunctions`)
- Fan a new polygon in the order of a boundary loop the source triangles already wound (`fanLoop` / `fanBest`). Never test each triangle against an averaged normal. Why: on a non-planar ring (a dissolved box corner, a bulged bevel chain) the per-triangle test flips one triangle and the seam ends up wound twice the same way.
- Pick the fan start by quality (`fanBest`): no spoke may duplicate a surviving edge, and no zero-area slivers from collinear corners. Why: a box-corner hexagon's far corners are joined by the neighbours' diagonals, so a spoke there is a four-face edge.
- The watertight gate is two numbers: 0 welded edges used other than twice, and 0 directed edges walked twice the same way.
- CSG output (three-bvh-csg, `meshBooleanCore`) is full of T-junctions (closed to the eye, cracked to every welded-key tool), so `repairTJunctions` runs on every result.

## Knife
Files: `src/lib/faceEdit.js:3304` (`knifeCutCore`)
- The knife is a polyline and `knifeCutCore` is pure. Every corner on the mesh is inserted as a vertex first (per welded edge when it sits on one), then each segment is a straight cut on the previous result.
- A cut ending at an inserted vertex leaves through one crossing and the one-crossing fan lands on that vertex. Why it matters: no per-triangle cut graph is needed.

## Live symmetry
Files: `src/lib/meshToolParams.js:127` (`liveSymmetry`), `src/lib/faceEdit.js:3608` (`recordOp`), `:3720` (`mirrorAdjustResult`), `:3554` (`editSide`), `:3457` (`mirrorTrisCore`), `:2691` (`commitMeshGeoTriple`)
- `meshToolParams.liveSymmetry` is local and not persisted.
- It hooks the operator boundary, never `applyGeometrySnapshot` / `applyMeshGeo`. Why: those are restore paths (undo, remote).
- One-shot ops record through `recordOp`: the mirror runs on a microtask after the op's own selection code, then `entry.after` is rewritten, so there is one undo entry.
- The adjust engine mirrors the pure result (`mirrorAdjustResult`, side fixed per adjust). Vertex-mode ops pass `op=true` to `commitMeshGeoTriple` / Snapshot.
- A vertex drag moves each vertex's mirror twin live (meshEdit `liveTwins`). Plane vertices are pinned to the plane.
- The source side is the side the edit changed (`editSide`). `symKeep` only breaks a tie.
- `mirrorTrisCore` is the shared pure half of Symmetrize.

## Per-triangle tags: slot and UV
Files: `src/lib/faceEdit.js:167` (`withSlot`, `trisToGroups`)
- Per-triangle tags ride as properties on the tri array (`withSlot`): `mi` = material slot, `uv` = per-corner texture coords.
- Every op that clones, maps or splits tris must carry them.
- `trisToGroups` / `trisToUVs` return null for the single-material / untextured case. Why: that case stays byte-identical.

## Named parts
Files: `src/lib/meshParts.js:201` (`beginPartFold`), `:141` (`foldedGroupsOf`), `:153` (`unfoldWith`), `src/lib/meshPartsBase.js:116` (`carryParts`), `:22` (`MAX_PARTS`), `:26` (`FOLD_STRIDE`), `src/lib/meshCommit.js:5` (`commitMesh`), `src/lib/faceEdit.js:5952` (`heldOpMesh`), `src/lib/userDataKeys.js:111` (`scrubOutbound`)
- Named parts are a third per-triangle tag that is not on the tri array: `geometry.userData.__parts = {names, bits}`, a bitmask per triangle, at most 24 parts, beside `__topo`. A face can be in several parts and a part costs no draw. `meshParts.js` is pure.
- Carried like `__topo` on every swap (`carryParts`): same triangle count = kept, else `{names, lost: true}`, which the mesh summary says.
- History sides carry `parts`. The wire carries `partNames` + `partBits` (Int32 raw bytes), read off the object in `broadcastMeshGeo`.
- Through operators the bits ride the slot tag: edit_mesh folds them into the groups (`slot + 1024 * (combo + 1)`, `beginPartFold`) for one op, and `commitMesh` unfolds before apply / send / record. So any operator that keeps `mi` keeps parts for free.
- A new commit path that bypasses `commitMesh` while a fold is live would leak folded groups.
- Edit Mesh's own tools carry parts the same way, one level down: `heldOpMesh` builds the op mesh from `foldedGroupsOf(geometry)`, so the bits ride the kernel's `fMat` (a wall, ring or grid cell takes the material of the face it grew from, its ancestor). `commitMesh` (`unfoldWith`, with the live parts' names), the adjust preview, its cancel button and its undo side take them out again.
- The combo table is one per page and every triangle folds (bits 0 too). So an output triangle below the stride has no ancestor (no part), and an output with no folded triangle at all is the only case where the swap's carry still says lost.
- The held op mesh is keyed by the `__parts` object too. Why: a rename or forget changes what the tags mean.
- A soup-only operator still says lost. The edit_mesh tool text must not claim that Edit Mesh's own tools mark parts lost.
- Mixed versions: an older peer ignores `partNames` / `partBits`, and its own re-broadcast of that mesh drops them.
- Saves vs wire: `__parts` is in the kept userData keys beside `__topo`, so saves and exports keep it. But `scrubOutbound` drops it from the object-JSON wire: peers get parts only through meshgeo `partNames` / `partBits`.
- No new wire path for parts without a security read.

## Granularity, quads and loops
Files: `src/lib/meshTopology.js:6` (`pairQuads`), `src/lib/faceEdit.js:1270` (`buildQuadTopology`), `:1664` (`commitLoopCut`), `:1611` (`loopCutRing`), `src/lib/meshOps/subdivide.js:210` (`subdivideFaceUnits`)
- Granularity is Quad (default) / Face / Triangle / Shell / Object. Legacy `'polygon'` migrates to `'triangle'`, not quad.
- `pairQuads` pairs coplanar co-facing neighbours whose quad is convex, greedy best-first by squareness with index tie-breaks. It must stay deterministic.
- Loop select, grow / shrink, all / invert / linked use `buildQuadTopology`: each quad's 4 edges in ring order plus an edge -> quads map. A quad lies on two loops, so a repeat press cycles the axis.
- `commitLoopCut` is the ring walk with direction. Flanking quads keep their full edge (a T-junction, the same tradeoff `subdivideFaceTris` documents).
- Loop cut derives its ring from the selection (`loopCutRing`: whichever of the anchor's two loops overlaps the pick more), not from `loopAxis`. Why: `loopAxis` belongs to Loop select's press-again cycling and leaked across objects. Loop cut leaves the new band selected.
- Subdivide is quad-aware (`subdivideFaceUnits`, 2x2 per paired quad). Why: the triangle 4-way split gave a quad 8 triangles with no grid pairing, `pairQuads` matched the kites, and the pinwheel made every loop tool undefined afterwards.

## Edge sub-mode, edge loop vs ring
Files: `src/lib/faceEditState.js:190` (`faceEditSubmode`), `src/lib/faceEdit.js:2258` (`pickEdgeAt`), `:3773` (`dissolveEdges`), `:2354` (`edgeLoopChain`), `:2384` (`edgeLoopKeys`), `:1879` (`setFaceSubmode`), `:1769` (`stashSelections`), `:5862` (`refreshFaceOverlay`)
- Edges are a sub-mode of the face session (`faceEditSubmode`), not a third session kind. Lifecycle, undo barrier, wireframe and VR entry are inherited.
- An edge is its canonical welded key pair. `pickEdgeAt` takes the nearest edge and skips quad diagonals.
- `dissolveEdges` merges the two quads either side and fan-triangulates their boundary from a corner that is not an endpoint. Why: the edge cannot reappear.
- Edge loop (`edgeLoopChain`) and edge ring (`edgeLoopKeys`) are different commands. Loop is the chain walk: continue to the edge sharing no face with the current one, which exists only at a valence-4 vertex, so it stops at poles. Ring is the parallel rungs a face loop crosses.
- On a bare cube every vertex is a pole, so Loop = the picked edge and Ring = the band. On a subdivided face Ring is the inner grid edges. Do not conflate them.
- Switch sub-mode only through `setFaceSubmode`: stash / restore, both overlay refreshes, and the gizmo. Why: the face tint and a seated face gizmo used to ride into edge mode, where the gizmo silently dragged the quads picked beforehand. `refreshFaceOverlay` has a submode guard for the same reason, mirroring its edge twin.
- `stashSelections` / `restoreSelection` keep a per-mode pick across mode switches, invalidated by a geometry signature.

## Selection commands, picks and session cancel
Files: `src/lib/faceEdit.js:2151` (`selectAllEdges`), `:5029` (`cancelEditSession`), `:5691` (`sealEditHistorySession`), `:1944` (`withSelectionHistory`), `:147` (`faceEditHoverTri`), `src/lib/history.js:626` (`recordEntry`), `:746` (`endHistorySession`)
- Selection commands plus Ctrl+A / Ctrl+I exist in all three modes (`selectAllEdges` / `selectAllVerts` and their inverts). Keys 1/2/3 switch element mode inside a session. Outside one they stay the gizmo transform modes.
- `cancelEditSession` reverts the whole session from an entry-time snapshot. `sealEditHistorySession('discard')` only drops undo entries and leaves the geometry edited.
- Every op that rebuilds the geometry must clear its picks before `applyGeometrySnapshot` (which rebuilds the overlay from them) and must clear `faceEditHoverTri` too. Why: desktop has no pointermove path, so the hover holds the pre-op triangle forever ("loop cut selects random triangles").
- Picks record a `'selection'` history kind via `withSelectionHistory`. The exported commands are thin wrappers over `*Inner` bodies.
- `'selection'` is the one history kind that never broadcasts. It is session-scoped (`endHistorySession` filters it out), and `recordEntry`'s `LIMIT` trim evicts the oldest selection first, so clicks can never push a geometry step off the stack.
- An op's own tidy-up (weld or create-face clearing the pick it consumed) calls the `*Inner` body. Why: otherwise its entry sits on top of the op's meshgeo and Ctrl+Z undoes the housekeeping.

## Cleanup ops
Files: `src/lib/faceEdit.js:5057` (`recalculateNormals`), `:5110` (`mergeByDistance`), `:5232` (`setShadingSmooth`)
- `recalculateNormals` works by signed volume per shell.
- `mergeByDistance` builds greedy distance clusters through the kernel's SpatialHash: a pair across a cell wall merges, and the result is deterministic.
- `setShadingSmooth` writes `userData.shading`, replicates as just the flag, and is re-applied by `applyMeshGeo`.

## Mesh edit desktop UI
Files: `src/components/menu/MeshEditPopup.svelte`, `src/components/ui/ToolboxWindow.svelte`
- The desktop UI is `MeshEditPopup` on the shared `ToolboxWindow` shell (key `meshToolbox`).
- Shortcuts: E/I/G/S/B/F/X/C/L, Ctrl + / - / A / I, and W in vertices.

## Mesh pivot (local gizmo pivot)
Files: `src/lib/meshPivot.js:84` (`registerMeshPivotListener`), `src/lib/meshEdit.js:686` (`gizmoSeatLocal`), `:1619` (`applyPivotTransform`)
- `meshPivot` is a leaf: it imports THREE, two stores and the `proportional` leaf, and nothing from meshEdit / faceEdit (which import it).
- It is the mesh editor's custom transform pivot: where the gizmo sits and what rotate / scale turn around, in all three element modes.
- It is a local per-object pref in localStorage, stored in object-local coords so it rides the object's own transform. It is deliberately not `userData.origin`. Why: that one is replicated and drives joints, flow Spin / Orbit and the export bake.
- Three ways to place it: from the selection centre (reuses the `proportionalAnchor` providers), a pick mode (the `snapAnchorPicking` shape), and an armed move mode where the gizmo carries the pivot (the `pivotOnly` shape).
- In move mode the divert is the first statement of both gizmo hook pairs, ahead of `proxyGesture` / `beginFaceGrab`. Why: an armed drag never opens a gesture it must unwind. It writes no geometry, no history, no wire.
- The marker previews during a drag without writing the store. Why: a write notifies the re-seat listeners and the proxy would fight the pointer.
- `registerMeshPivotListener` is the seam both element modes re-seat through.
- Pick and Move are mutually exclusive and both answer Escape through the event verdict (three handlers).
- Vertex gizmo: `gizmoSeatLocal` = pivot -> multi-selection centroid -> single handle (not the last-clicked handle). `setAnchor` must not hardwire `setMode('translate')`. Why: that is what kept rotate / scale out of vertex mode.
- `applyPivotTransform` mirrors applyFaceGrab's frame conjugation, absolute from a `proxyGesture` drag-start snapshot.
- Snapping needs no code here: `snapping.apply()` writes the increments on the shared TControls the mesh proxy attaches to, so element drags obey it. The toolbox only surfaces `snapEnabled` / `snapSettings`.

## Terrain and mesh sculpt
Files: `src/lib/terrainSculpt.js:376` (`rebuildSculptCaches`), `:50` (`sculptMode`), `src/components/menu/toolbars/SculptToolbar.svelte`
- The brush (raise / lower / smooth / flatten) writes over the meshgeo channel, with one snapshot and one undo per stroke.
- The brush finds its vertices through the kernel's SpatialHash, never a linear scan: terrain hashes its columns' x/z, mesh mode hashes per stroke with a drift pad.
- Terrain welds by quantized (x,z) columns. The cache is rebuilt in the applyMeshGeo hook (`rebuildSculptCaches`) and guarded by position-attribute identity. Why: a same-tick brush after a remote or undo swap must never hit a stale cache.
- Mesh mode (`sculptMode`) runs the same brush on any mesh: weld by full xyz, displacement along averaged normals, flatten = hit tangent plane, smooth = Laplacian relax, 45k-float entry cap, cursor ring hugs the surface.
- `SculptToolbar` is a floating dragWindow toolbar.

## Edit wireframe never reaches a save
Files: `src/lib/editOverlays.js:74`
- `editOverlays` imports nothing. It parks and strips the edit wireframe, which is a LineSegments child of the edited mesh and therefore inside the serialized tree. Why: a save taken mid-session wrote it into the file as a permanent, un-updatable wireframe that accumulated on every round trip.
- Park hooks into `parkAnimatedAtBase` (the one ritual every serializer performs). Strip runs at every object-parse site in (sessions, autosave, peer create, history) plus both clone paths.
- Detach without disposing. Why: `clone()` shares geometry and material.

## Stored face partitions (meshTopology)
Files: `src/lib/meshTopology.js:204` (`carryFaces`), `src/lib/meshTopologyEdit.js:37` (`composeFaces`)
- `meshTopology` owns stored face partitions: the storage location, the validity invariant, the CSR raw-byte wire packing and `carryFaces`. Operators author through the composition helpers `composeFaces` / `appendOrigin` / `appendedQuads` / `survivorOrigin`.
- `meshTopology` imports nothing, deliberately. Why: it stays a pure unit outside the history-cycle family; derivation stays in faceEdit where the operators live. The full contract is in the faceEdit entry.

## One commit, one sender (meshCommit)
Files: `src/lib/meshCommit.js:70` (`meshGeoMessage`), `src/lib/meshCommit.js:146` (`compactMeshState`), `src/lib/faceEdit.js:6506` (`commitMesh`)
- `meshCommit.js` (pure) is the only `meshgeo` builder (`meshGeoMessage` / `sendMeshGeo`). The wire is byte-identical across trees; suite `mesh-commit-two-tree` proves it.
- `compactMeshState` defines what history keeps: Float32 positions/uvs and the partition packed as Int32, so `entryBytes` counts what is held.
- `faceEdit.commitMesh(c)` = snapshot -> apply (`'session'` | `'object'`) -> broadcast -> record (`'op'` | `'entry'` | `false`). It is the one path every mesh commit takes: session ops, `commitMeshGeoTriple`/`commitMeshGeoSnapshot`, the UV editor, adjust, live mirror.
- History counts a typed array shared by several steps once (`meshBudget.historyBytes`); `meshCommit.shareIds` shares equal ID channels.

## One edit session (editSessionState)
Files: `src/lib/editSessionState.js:17` (`session`), `src/lib/editSession.js:35`, `src/lib/meshSession.js`, `src/lib/meshSession.worker.js`
- `editSessionState.js` (a leaf) holds the session, replacing module globals: `session.face` (`FS` in faceEdit: object, frame, faces, quadPartner, overlay(s), grab, adjust, proxy) and `session.vertex` (`VS` in meshEdit: object, handles, handleMesh, overlay, proxy, selectedHandle, selection, proxyGesture).
- The shared part (uuid, entry, edited, kernel, ID selection) opens and closes in `editSession.js` at the edit enter/leave moments.
- Entry is lossless: the entry geometry is kept by reference, and a leave with nothing edited re-emits it, never the welded kernel.
- The kernel is built after entry in `meshSession.worker.js` (through lazy `meshSession.js`) and is skipped above the commit ceiling.
- Stashed picks are stored as IDs (faces, vertices, edges = vertex-ID pairs).
- Bevel, extrude/inset/move, bridge/fill/solidify, merge/dissolve/delete, subdivide and symmetrize run on the session's op mesh: `heldOpMesh` -> `sessionKernelCommit` / `objectKernelCommit`, IDs carried. There is no separate adapter module any more.

## Session geometry view and live edits (triFrame)
Files: `src/lib/triFrame.js:259` (`normalPlan`), `src/lib/faceEdit.js:6792` (`ensureLiveGeometry`), `src/lib/bvhPicking.js:74` (`ensureBoundsTrees`)
- `triFrame.js` (a leaf, THREE only) is the session's view of its geometry. `FS.frame` is the position attribute itself (zero-copy when plain non-indexed Float32), a slot per triangle, uvs, and an integer weld on the `keyOf` grid.
- Every reader (faces, quads, shells, borders, loops, picks, overlays) runs on the frame. The soup-shaped exports (`groupFaces`, `boundaryEdges`, ...) wrap it. `FS.workingTris` no longer exists; do not reintroduce a soup.
- A grab writes its corners into a session-private copy (`ensureLiveGeometry`), never into the entry geometry. Why: a clone may share the entry geometry. A cancel puts the original object back.
- Normals go through `normalPlan` / `applyNormalPlan`: flat corners -> face normal, smoothing groups -> summed normal, untouched corners byte-identical. `applyMeshGeo` applies the same plan for a move. Why: peers and undo must match.
- During a live edit the quad wire is updated in place (`fromCorners`) and the pick BVH is refitted (`ensureBoundsTrees(root, skip, live)`).
- The adjust engine's kernel ops return a flat `state` (soup is lazy); a scrub with an unchanged layout writes in place.
- The edit wire reuses `FS.frame` + the derived `FS.quadPartner` while the stamp from `rebuildFaces` still matches (same frame, same position attribute and version: `wireReuse`). Why: a commit then welds and pairs the mesh once, not twice.
- Suite: `mesh-live-edit`.

## Pointers
- The kernel itself: see `src/lib/meshKernel/CLAUDE.md`.
- faceEdit is a lazy chunk and has boot halves (`faceEditState.js`, `meshGeoApply.js`, `meshSoup.js`, `faceEditLazy.js`): see src/lib/guidance/boot-diet.md, "faceEdit is a lazy chunk".
- UV writes are geometry edits through `meshgeo`: see src/lib/guidance/uv-editor.md.

## A proportional drag ends in one whole-geometry commit
Files: `src/lib/meshEdit.js:1836` (`commitFalloffSnapshot`), `src/lib/meshGeoApply.js:430` (`applyMeshGeo`), `src/lib/multiTransform.js:326` (`applyPivotTransform`)
- In `meshEdit.js` a proportional drag ends in one whole-geometry `meshgeo` commit (`commitFalloffSnapshot`).
- That commit is applied locally as well as broadcast. Why: `applyMeshGeo` rebuilds the receiver index-expanded while a `/create Plane` is indexed, so both sides must swap together or the sender's next `verts` indices address a layout the peer no longer holds.
- The selection is re-found by position after the swap, not by index.
- `applyPivotTransform` covers the falloff for rotate and scale by slerping the rotation and lerping the scale toward identity per vertex.

## A new selection path re-runs what the click path does afterwards
Files: `src/lib/faceEdit.js:7542` (`attachFaceGizmo`), `src/lib/meshEdit.js:232` (`setAnchor`)
- `attachFaceGizmo` is called explicitly from the click handler; vertices get their gizmo free from `setAnchor`. Why: box-selected faces had no gizmo while vertices had one.

## `edgeKey` takes two welded vertex keys, not two positions
Files: `src/lib/faceEdit.js:748` (`edgeKey` idiom), `src/lib/faceEdit.js:2258` (`pickEdgeAt`), `src/lib/faceEdit.js:2329` (`realEdgeMap`)
- Call `edgeKey(keyOf(...), keyOf(...))`, the `pickEdgeAt` idiom. Why: keys built from positions match nothing in `realEdgeMap`, so an edge box-select returned zero while the face one worked.

## `faceEditObject`, `editingObject` and `sculptObject` hold a uuid string
Files: `src/lib/faceEditState.js:165`, `src/lib/meshEdit.js:84`, `src/lib/terrainSculpt.js:46`
- Not an object: reading `.uuid` off them captures no session while one is open. Tests make the same mistake.

## One cap can hide another: `vrFaceCap` gates `enterFaceEdit`
Files: `src/lib/faceEditState.js:35` (`vrFaceCap`), `src/lib/faceEdit.js:5620` (`enterFaceEdit`)
- `vrFaceCap` (default `VR_FACE_CAP` = 2500 triangles in `src/lib/faceEditState.js`; Settings, VR) is the tighter gate; raising the commit ceiling does not make a dense GLB face-editable.
- A suite must check the session opened. Why: on a 19k-triangle sphere it did not, and "no preview was streamed" passed vacuously.

## Screen gesture to geometry: weld per edge, correct for perspective
Files: `src/lib/meshOps/knife.js:28` (`perspectiveParam`)
- Compute crossings per welded edge, not per triangle plane. Why: non-coplanar neighbours get different points, a crack on every crease.
- Convert a screen-space edge parameter with view-space depth (`u = t*w0 / (w1 + t*(w0 - w1))`), or the split drifts toward the camera.

## Splitting a triangle: walk the boundary to pair the remaining polygon
Files: `src/lib/meshOps/knife.js:469`
- Round corner -> other0 -> other1, a cut leaving at q and re-entering at p leaves the polygon q, other0, other1, p. Why: another pairing covers a different quad; the halves overlap, non-manifold.
- Split a triangle with only one crossing too, or its neighbour meets a T-junction.

## Symmetrize clips straddling triangles and flips the mirrored winding
Files: `src/lib/meshOps/subdivide.js:507` (`symmetrize`)
- Clip against the plane (Sutherland-Hodgman) and pin each crossing onto it so shared edges weld. Why: classifying by centroid left 8 odd edges on a plain box.
- A reflection flips handedness: winding copied verbatim is inside out.

## Vertex and edge bevels remove the corner per logical face
Files: `src/lib/meshOps/bevel.js:992` (`bevelEdges`), `src/lib/meshOps/bevel.js:114`
- A face bevel is inset plus push, watertight for free. A vertex or edge bevel must remove the corner and give each face its offset points, or the mesh cracks (12 non-manifold edges on a box).
- Per logical face: the boundary names the two real edges at the corner, offsets are keyed by edge so both faces land on the same point, and the face is re-fanned.
- A multi-segment edge bevel makes the strip side a chain: the endpoint face needs every point (else 2 odd edges per extra segment).
- Clamp the width per edge to 0.45 of its length, or two bevels cross.

## `commitMeshGeoSnapshot` is positions-only
Files: `src/lib/faceEdit.js:6641` (`commitMeshGeoSnapshot`), `src/lib/faceEdit.js:2691` (`commitMeshGeoTriple`)
- Outside a face session use `commitMeshGeoTriple` (it carries the stored topology). Why: a triangle-count change loses groups and uvs through the snapshot commit.

## Session-indexed helpers return nothing outside a face session
Files: `src/lib/faceEdit.js:1245` (`quadRingKeys`), `src/lib/faceEdit.js:739` (`internalEdgeSet`)
- `quadRingKeys(a, b)` takes triangle indices and reads the session's `workingTris`. For "which edges are real" without a session use `internalEdgeSet(geometry)`/`edgeKeyOf(a, b)`.
- `diagonalEdgeKeys` reads the shared edge off the two triangles. Why: on `quadRingKeys` it was empty with no session, so the vertex-mode wireframe was raw triangles and vertex slide offered diagonals.
- A check against a raw `WireframeGeometry` asserts the bug.

## A constrained gizmo drag re-seats the proxy when it ends
Files: `src/lib/meshEdit.js:744` (`setAnchor`)
- Call `setAnchor(selectedHandle)` at drag end (vertex slide, any constrained transform). Why: the proxy stays where the pointer left it, and the next gesture reads that offset as its delta.

## Vertex handles are screen-space sized through instance matrices
Files: `src/lib/meshEdit.js:144` (`vertexHandleAdaptive`), `src/lib/meshEdit.js:435` (`tickMeshEdit`)
- Each dot covers about 9 CSS pixels via a camera-distance scale in its instance matrix (`vertexHandleAdaptive`, default on). `vertexHandleScale` multiplies the pixel size, or the world size in `fixed` mode (1.2% of the object diagonal).
- Size goes in the matrices, not the geometry (baked in, the multiplier cancelled out).
- `tickMeshEdit` watches the camera as well as the object.
- The pixel figure is a diameter, the sphere parameter a radius.

## Gizmo prefs belong to the session, not to one element mode
Files: `src/lib/faceEditState.js:210` (`faceGizmoSpace`, `meshGizmoEnabled`), `src/lib/faceEdit.js:7542` (`attachFaceGizmo`)
- All three element modes honour `meshGizmoEnabled` + `faceGizmoSpace`: `attachFaceGizmo` gates on both, meshEdit's `setAnchor` reads them through `registerGizmoPrefListener`.
- A control shown in one mode only must be a decision, not an accident of where its markup sits.

## Bridge walls face inward through one shell, outward between two
Files: `src/lib/faceEdit.js:614` (`bridgeFaces`)
- `bridgeFaces` picks the winding with a shell test. Why: caps deleted from one shell make a hole whose inner surface is seen; two shells make an exterior tube.
- Test trap: a unit cube's full top and bottom is the degenerate case (8 odd edges). Inset both caps first.

## `highlightFaceByTriangle` clears a selection it finds stale
Files: `src/lib/faceEdit.js:5769` (`highlightFaceByTriangle`)
- `healStale` (default true) empties the selection when the picked unit is not a subset of it. Pass `false` after `faceEditSelectedTris.set(...)`. Why: granularity can resolve a bigger unit (an inset cap plus its coplanar ring is 10 triangles).

## Per-geometry state needs the carry at every swap site
Files: `src/lib/faceEdit.js:5520` (`carryOrDeriveFaces`), `src/lib/faceEdit.js:6731` (`liveGeometryUpdate`)
- Route any per-geometry channel through `carryOrDeriveFaces` at all (about 13) `applyGeometrySnapshot`/`applyMeshGeo` sites. Why: `liveGeometryUpdate` builds a fresh BufferGeometry when the layout changes, so the state is gone before the commit's carry runs.

## An auto-applying tool defaults to a non-destructive armed op
Files: `src/lib/faceEditState.js:174` (`faceAutoApply`), `src/lib/faceEditState.js:170` (`faceEditOp`)
- When a plain click commits the armed op (`faceAutoApply`), default to Move and keep destructive ops one key away. Why: with `extrude` armed, every selection click extruded the face.

## The op target in the mesh and face tools is `opTargetFace()`
Files: `src/lib/faceEdit.js:5401` (`opTargetFace`), `src/lib/faceEdit.js:6937` (`beginFaceGrab`), `src/lib/faceEdit.js:7542` (`attachFaceGizmo`)
- Never `faces[faceEditHighlight]`: it is one coplanar group, so Face/Triangle/Shell/Object granularity and the Multi set are silently ignored (a Shell pick dragged only the surface under the cursor).
- `beginFaceGrab` accepts a synthesized target carrying its own `triIndices`; `attachFaceGizmo` stashes it. Why: on a gizmo handle the live hover no longer describes the pick.
- Do not expand a pick to whole logical faces (`bridgeFaces` did): split the actual selection into connected components (`componentsOfTris`).

## Mesh ops must survive a closed region and a multi-shell pick
Files: `src/lib/faceEdit.js:410` (`edgeOutward`), `src/lib/faceEdit.js:467` (`insetFace`)
- Refuse and explain an extrude of a closed selection (Select-all/Shell/Object). Why: no boundary edges, so walls degenerate and the object just slides along the averaged normal.
- A multi-shell selection arrives as one synthetic face whose centroid sits in the gap, so no op may reason from a face centroid. Derive wall directions locally (`edgeOutward`: edge cross the owning triangle's normal) and shrink per connected component (`insetFace`), never from the union.

## New geometry needs its UVs authored, not copied
Files: `src/lib/meshGeoApply.js:430` (`applyMeshGeo`), `src/lib/meshGeoApply.js:82` (`preserveUVs`)
- `applyMeshGeo` carries `uv`; rebuilding from positions alone destroys a textured mesh's mapping.
- An extrude wall's far corners must not reuse the base corner's uv (the v range collapses and one texel line smears). Advance in uv space by world distance times the base edge's uv-per-world-unit, so the aspect ratio holds.
- `preserveUVs` reads through the previous index when the new count matches `index.count`. Why: weld, entering sculpt and create-face snapshot index-expanded positions.

## The meshgeo channel carries a triangle soup: go non-indexed first
Files: `src/lib/meshGeoApply.js:430` (`applyMeshGeo`), `src/lib/terrainSculpt.js:395` (`enterSculpt`)
- `applyMeshGeo` builds a BufferGeometry with no index, so call `toNonIndexed()` before committing through it, as `enterSculpt` does. Why: a Terrain's 625 indexed positions are not divisible by 3 and the mesh shattered.
- The expanded count then matches the previous index count, the case `preserveUVs` handles, so uvs survive.

## "Nothing moved" has two causes: report which
Files: `src/lib/terrainCarve.js:106` (`carveAlongSpline`)
- `carveAlongSpline` returns the count of vertices it reached (tagged on the array, the `withSlot` idiom); the caller picks the message. Why: no terrain under the road and an already flat bed look identical by movement.

## `toJSON` always writes the vertex buffer: parametric does not shrink a scene file
Files: `src/lib/meshGeoApply.js:430` (`applyMeshGeo`)
- A 48-segment terrain tile in a `.tpscene` (a zip): parametric is 330.6 KB raw / 116.5 KB zipped; carved is 142.5 KB raw / 32.9 KB zipped (3.5x smaller). Why: `applyMeshGeo` rebuilds from Float32 positions, which stringify shorter and compress better.
- For a few-KB template ship no geometry: `{geometryParams, spline}` is 220 bytes zipped per tile (2.1 KB for ten) and a node re-runs `/create Terrain` + `applyGeometry` + the carve at load (all pure functions of those numbers).

## A carve is a mesh edit, so it locks the parametric rows
Files: `src/lib/meshGeoApply.js:430` (`applyMeshGeo`)
- `applyMeshGeo` stamps `faceEdited`: after carving, the seed cannot be nudged without Regenerate discarding the carve.

## meshEdit has two vertex-selection notions
Files: `src/lib/meshEdit.js:559` (`vertexSelectionWorldPoint`), `src/lib/editSessionState.js:82` (`selectedHandle`)
- The `vertexSelection` set (ctrl-click, `vertexSelectionSize`) and the anchored `selectedHandle` of a plain click. Do not gate UI on the size store alone (it hid the origin's hinge button): `vertexSelectionWorldPoint()` falls back to the anchor. Prefer "always offered, toast when nothing is picked".

## An attribute index from before a meshgeo commit is stale
Files: none (general rule)
- A `meshgeo` commit rebuilds the mesh index-expanded (81 entries become 384, triangle order). Re-find fixtures and handle maps by position.
