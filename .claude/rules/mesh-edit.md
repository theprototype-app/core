---
paths:
  - "src/lib/faceEdit.js"
  - "src/lib/faceEditState.js"
  - "src/lib/meshEdit.js"
  - "src/lib/editSession*.js"
  - "src/lib/editOverlays.js"
  - "src/lib/triFrame*.js"
  - "src/lib/meshSession*.js"
  - "src/lib/meshPivot.js"
  - "src/lib/meshToolParams.js"
  - "src/lib/meshOps/*.js"
  - "src/lib/meshBooleanCore.js"
  - "src/lib/terrainSculpt.js"
  - "src/components/menu/MeshEditPopup.svelte"
  - "src/components/menu/MeshToolOptions.svelte"
---
# Mesh edit: rules

The Edit Mesh session, its operators, selection, gizmo, pivot and sculpt. Stored topology, parts and the commit path are in `mesh-topology.md`.

## Session
- **`faceEditObject`, `editingObject` and `sculptObject` hold a uuid string, not an object.** Reading `.uuid` off them yields nothing.
- **A suite must assert the session opened.** `vrFaceCap` gates `enterFaceEdit` more tightly than the commit ceiling, so on a dense mesh "nothing was streamed" passes vacuously. (`faceEditState.js`: `VR_FACE_CAP`)
- **Never write into the entry geometry.** A clone may share it, and a leave with nothing edited re-emits it by reference, not the welded kernel. A grab writes into the session-private copy. Suite `mesh-live-edit`. (`faceEdit.js`: `ensureLiveGeometry`; `editSession.js`)
- **Read session geometry through `FS.frame`; do not reintroduce a Vector3 triangle soup.** (`triFrame.js`)
- **Session-indexed helpers return nothing outside a face session.** `quadRingKeys` reads the session; for "which edges are real" on any geometry use `internalEdgeSet(geometry)` / `edgeKeyOf`. (`faceEdit.js`)
- **Call `edgeKey(keyOf(a), keyOf(b))` with welded vertex keys, never positions.** Position keys match nothing in `realEdgeMap`. (`faceEdit.js`: `pickEdgeAt`)
- **Edges are a sub-mode of the face session; switch only through `setFaceSubmode`.** It stashes and restores picks, refreshes both overlays and reseats the gizmo; otherwise a seated face gizmo drags the previously picked quads in edge mode. (`faceEdit.js`)
- **`cancelEditSession` reverts the geometry; `sealEditHistorySession('discard')` only drops undo entries** and leaves the mesh edited.
- **Edits on a scene-root proxy (collider editing) must no-op on peers.** They never learn its uuid. (`faceEdit.js`: `registerEditProxy`, `lookupEditable`)
- **Park and strip the edit wireframe at every serializer and object-parse site, and detach it without disposing.** It is a child of the edited mesh, so a mid-session save bakes it in; `clone()` shares its geometry and material. (`editOverlays.js`, import-free)

## Selection and history
- **Every op that rebuilds the geometry clears its picks and `faceEditHoverTri` before `applyGeometrySnapshot`.** The overlay is rebuilt from them, and desktop has no pointermove to refresh a stale hover. (`faceEdit.js`)
- **Picks record through `withSelectionHistory`; an op's own tidy-up calls the `*Inner` body.** Otherwise a selection entry sits above the op's meshgeo and Ctrl+Z undoes housekeeping. The `'selection'` kind never broadcasts and is session-scoped. (`faceEdit.js`, `history.js`)
- **The op target is `opTargetFace()`, never `faces[faceEditHighlight]`.** The latter is one coplanar group and ignores granularity and the Multi set. Split a pick with `componentsOfTris`; do not expand it to whole logical faces. (`faceEdit.js`)
- **Pass `healStale = false` to `highlightFaceByTriangle` after setting `faceEditSelectedTris` yourself.** By default it empties a selection the picked unit is not a subset of.
- **A new selection path calls `attachFaceGizmo` itself.** Only the click handler does; vertices get theirs from `setAnchor`. (`faceEdit.js`, `meshEdit.js`)
- **Vertex mode has two selections: the ctrl-click set and the anchored `selectedHandle`.** Do not gate UI on `vertexSelectionSize` alone: use `vertexSelectionWorldPoint()`. (`meshEdit.js`)
- **Edge loop and edge ring are different commands.** Loop (`edgeLoopChain`) walks through valence-4 vertices and stops at poles; ring (`edgeLoopKeys`) is the rungs a face loop crosses.
- **Loop cut takes its ring from the selection (`loopCutRing`), not `loopAxis`.** `loopAxis` is Loop select's press-again state and leaks across objects.

## Gizmo and pivot
- **The armed op defaults to Move, and the move gizmo seats only while Move is armed.** Auto-apply commits the armed op on a plain click, and a seated gizmo intercepts the click meant for another op. (`faceEditState.js`: `faceEditOp`, `faceAutoApply`)
- **Call `setAnchor(selectedHandle)` when a constrained vertex drag ends, and never hardwire `setMode('translate')` in it.** The proxy stays where the pointer left it and the next gesture reads that offset as its delta; forcing translate keeps rotate and scale out of vertex mode. (`meshEdit.js`)
- **Size vertex handles in their instance matrices, and let `tickMeshEdit` watch camera and object.** Handles are scene-root children in world space; size baked into the geometry cancels the multiplier. (`meshEdit.js`)
- **`meshPivot.js` is a leaf (nothing from meshEdit / faceEdit) and is not `userData.origin`.** The pivot is a local per-object pref in object-local coords; `userData.origin` is replicated and drives joints, flow and export.
- **In pivot move mode the divert is the first statement of both gizmo hook pairs, and a drag previews without writing the store.** An armed drag must open no gesture, geometry, history or wire; a store write notifies the re-seat listeners and the proxy fights the pointer. (`meshPivot.js`: `registerMeshPivotListener`)

## Operators
- **Fan a new polygon in the order of a boundary loop the source triangles wound (`fanLoop`), starting where `fanBest` says.** A per-triangle test against an averaged normal flips one triangle on a non-planar ring; a spoke must not duplicate a surviving edge or make a sliver. Watertight means zero welded edges used other than twice and zero directed edges walked twice the same way. (`meshOps/rebuild.js`, `meshOps/bevel.js`)
- **Refuse, with words, to extrude a closed selection.** With no border it only slides the object.
- **No op reasons from a face centroid or the union.** A multi-shell pick is one synthetic face whose centroid sits in the gap: derive directions per edge (`edgeOutward`) and shrink per connected component (`insetFace`).
- **Bridge picks its winding by a shell test:** inward through one shell, outward between two. In tests inset a cube's caps first: full top and bottom is degenerate. (`faceEdit.js`: `bridgeFaces`)
- **Compute cut crossings per welded edge and convert the screen parameter with view depth.** Per-triangle-plane crossings crack every crease; an uncorrected parameter drifts toward the camera. (`meshOps/knife.js`: `perspectiveParam`)
- **When splitting a triangle, pair the rest by walking its boundary, and split one-crossing triangles too.** Another pairing overlaps (non-manifold); an unsplit neighbour leaves a T-junction. (`meshOps/knife.js`)
- **Symmetrize clips straddling triangles, pins crossings onto the plane, and flips the mirrored winding.** Classifying by centroid leaves open edges; a reflection copied verbatim is inside out. (`meshOps/subdivide.js`)
- **Vertex and edge bevels remove the corner per logical face,** with offsets keyed by edge so both faces share a point, every chain point given to the endpoint face, and width clamped to 0.45 of the edge. (`meshOps/bevel.js`)
- **Run `repairTJunctions` on every CSG result.** It looks closed but is cracked to every welded-key tool. (`meshBooleanCore.js`)
- **Live symmetry hooks the operator boundary (`recordOp`), never `applyGeometrySnapshot` / `applyMeshGeo`.** Those are restore paths (undo, remote); the mirror rewrites `entry.after` so the op stays one undo entry. (`faceEdit.js`)

## Sculpt
- **Rebuild the sculpt cache in the `applyMeshGeo` hook and guard it by position-attribute identity.** A same-tick brush after a remote or undo swap must not hit a stale cache. (`terrainSculpt.js`: `rebuildSculptCaches`)
