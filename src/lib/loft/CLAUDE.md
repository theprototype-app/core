# src/lib/loft: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Loft core: one boundary and how the kernel builds
Files: `src/lib/loft/loftCore.js:188` (`cleanLoft`), `src/lib/loft/loftCore.js:635` (`buildLoftKernel`), `src/lib/loft/loftCore.js:286` (`orderSections`), `src/lib/loft/loftCore.js:44` (`MAX_TRIANGLES`), `src/lib/loft/loftMesh.js:34` (`buildLoftGeometry`)
- `src/lib/loft/` `loftCore` is pure and uses the existing mesh kernel. Do not add a second kernel.
- `cleanLoft` is the one boundary for every record. Its caps: 128 points a ring, 256 path points, 16 sections, 1024 sweep rings, 32 loft rows. It lowers the samples until `loftBudget` fits MAX_TRIANGLES (200k), so a wire record can never build more.
- `buildLoftKernel`, sweep: rotation-minimising frames by double reflection. A closed path spreads the frame mismatch over the loop and turns its twist in whole turns. A straight-line path's corners are mitred (the profile stretched across the bend, max 4x).
- `buildLoftKernel`, loft: every section is resampled to one count and one winding, and the start index is lined up by shape around each centre. Why: otherwise a rotated copy corkscrews. Between sections it runs straight or Catmull-Rom.
- The result is one outward skin: quads + kernel n-gon caps, smooth-by-angle normals off the grid, uvs.
- `orderSections`: the two farthest sections are the ends; the order goes upward when the line climbs.
- `loftMesh` builds the BufferGeometry (with `__topo`, so Edit Mesh opens quads) and the Inspector rows.
- Editor entries: Shape > Sweep along path (`spline`) and Loft through sections (`layers`), one undo step each.
- Suite: vitest `loft108`.

## The loft is a record, built by the vector core chunk
Files: `src/lib/vector/vectorGate.js:141` (`LOFT_SPEC`), `src/lib/geometryParams.js:242` (`Loft`), `src/lib/loft/loftActions.js:36` (`vectorCore()`), `src/lib/vector/vectorGate.js:95` (`rebuildable`), `src/lib/vector/vectorCore.js`
- The shape is a record: gtype `Loft` in GEOMETRY_PARAMS through `vectorGate.LOFT_SPEC`, built by the vector core chunk (`vectorCore.js` re-exports the loft code).
- Never import loftCore or loftMesh from a second chunk. Why: `loftActions` (inside the vectorActions chunk) did once, rollup split them into a shared chunk, and the build had 901 export files.
- `loftActions` reaches the core through `vectorCore()` and repeats three caps as plain numbers; suite `loft108` pins them to the core's values.
- The record is self-contained: outlines and path are copied in the group's frame at creation, and the source objects stay in the scene.
- `rebuildable`, heal and `vectorWireElement` cover both record kinds (vector and loft).

## Lofts with old peers, and history
Files: `src/lib/loft/loftActions.js:40` (`OLD_PEER_TRIANGLES`), `src/lib/peerHandler.svelte.js:2347` (`loftFallback`), `src/lib/history.js:903` (`applyPresence`), `src/lib/history.js:930` (`vectorWireElement`)
- Old peers know vectors but not lofts. The caps flag for lofts is `lf`.
- Creation is sent as toJSON with its triangles (a heavy one goes without, and new peers rebuild it) plus the record, which old peers ignore.
- A param edit is the `geometry` message (old peers cannot build `Loft` and drop it) plus the mesh as `meshgeo` marked `loftFallback` to peers without `lf`. Why its own marker: the oldest vector build drops `vectorFallback`.
- When an old peer edits the mesh, the receivers drop the record on purpose (a plain mesh for everyone) and show a toast.
- Over `OLD_PEER_TRIANGLES` (MAX_SNAPSHOT / 9 = 166,666) with an old peer present, create and edit refuse.
- Old peers recompute normals on a fallback mesh, so it looks flat there. This is the known look difference, not a bug.
- History: a heavy record shape's create / delete step keeps its record, not its triangles. Why: the 5 MB snapshot limit made a 36k-triangle loft impossible to undo. `applyPresence` rebuilds it and re-sends the mesh to old peers.
- Suite: e2e `connector-loft-108` (two tabs + OLD_APP_URL, drawing paused).

## Agent tools: create_loft and the shape check in words
Files: `src/lib/agent/toolFamilies.js:13` (`create_shape`), `src/lib/ai/geometryTools.js:263` (`setLoftOne`), `src/lib/loft/shapeChecks.js:180` (`checkBuild`), `src/lib/ai/changedProbe.js:24` (`check_shapes`)
- `create_shape {loft}` is `create_loft`: mode sweep | loft; outlines by vector-shape uuid or by numbers; the path is a vector shape, a Path, a tube, or world points.
- Loft edits go through `edit_shape {params}` (set_geometry's `setLoftOne`).
- `edit_shape {check}` is `check_shapes`, a read. It runs `shapeChecks.checkBuild`.
- `checkBuild` findings: floating (box contacts within 1 cm, down to y 0 or a terrain; it says above what); inside (box >= 90% inside + the centre inside the mesh by ray parity, or under the floor); open edges / holes / pieces (welded at 0.1 mm); scale against the median other object and against a person.
- The check answers names and counts, 10 per finding, with a `note` that names are data.
- Create and loft edits answer with the check's result.

## A heavy shape or loft keeps its record in the undo step
Files: none named in the source (loft and vector shape create / delete undo)
- A heavy vector shape or loft keeps its record in its create / delete undo step, not its triangles. Why: a 36k-triangle loft passed the 5 MB snapshot limit and could not be undone.
