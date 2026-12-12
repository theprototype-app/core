# Loft: rules

Sweep and loft shapes: the pure core, the record, peers that do not know lofts, and the shape check.

## Core
- **Use the existing mesh kernel; add no second kernel.** `loftCore` is pure and builds on `src/lib/meshKernel/`.
- **Pass every record through `cleanLoft`.** It is the one boundary: it applies the point, section and ring caps and lowers the samples until `loftBudget` fits `MAX_TRIANGLES`, so a wire record can never build more. (`loftCore.js`)
- **Resample every loft section to one count and one winding, with the start index lined up by shape.** Otherwise a rotated copy corkscrews. (`loftCore.js`: `buildLoftKernel`)
- **Build the geometry with `__topo`.** Edit Mesh then opens quads. (`loftMesh.js`: `buildLoftGeometry`)

## The record and its chunk
- **Never import `loftCore` or `loftMesh` from a second chunk.** They ship inside the vector core chunk (`src/lib/vector/vectorCore.js` re-exports them); a static import elsewhere makes rollup split a shared chunk and the build passes its file ceiling. `loftActions` reaches the core through `vectorCore()` and repeats three caps as plain numbers, which unit `loft108` pins to the core's values.
- **Keep the record self-contained.** Outlines and path are copied in the group's frame at creation; the source objects stay in the scene. (`src/lib/vector/vectorGate.js`: `LOFT_SPEC`)
- **`rebuildable`, heal and `vectorWireElement` must cover both record kinds (vector and loft).** (`vectorGate.js`)

## Old peers and history
- **Gate loft wire behaviour on the `lf` caps flag.** Old peers know vectors but not lofts. Creation is sent as toJSON with its triangles plus the record (old peers ignore the record; a heavy one goes without triangles and new peers rebuild it).
- **Send a param edit as the `geometry` message plus the mesh as `meshgeo` marked `loftFallback` to peers without `lf`.** It needs its own marker because the oldest vector build drops `vectorFallback`. (`src/lib/peerHandler.svelte.js`)
- **When an old peer edits the mesh, receivers drop the record on purpose.** Everyone gets a plain mesh, with a toast.
- **Refuse create and edit over `OLD_PEER_TRIANGLES` while an old peer is present.** The fallback mesh would pass the snapshot limit. (`loftActions.js`)
- **A flat look on old peers is expected.** They recompute normals on a fallback mesh.
- **A heavy record shape (vector or loft) keeps its record, not its triangles, in its create / delete undo step.** Triangles pass the snapshot size limit and the step could not be undone; `applyPresence` rebuilds the shape and sends the mesh to old peers again. (`src/lib/history.js`)
- Suite: e2e `connector-loft-108`.

## Agent tools
- **Loft tools ride the shape families.** `create_shape {loft}` is `create_loft`, edits go through `edit_shape {params}` (`setLoftOne`), and `edit_shape {check}` is `check_shapes`, a read that runs `shapeChecks.checkBuild`. (`src/lib/agent/toolFamilies.js`; `src/lib/ai/geometryTools.js`)
- **The check answers names and counts with a `note` that names are data.** At most 10 per finding; create and loft edits answer with the check's result. (`shapeChecks.js`: `checkBuild`)
