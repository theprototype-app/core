---
paths:
  - "src/lib/meshTopology*.js"
  - "src/lib/meshParts*.js"
  - "src/lib/meshCommit*.js"
  - "src/lib/meshGeoApply.js"
  - "src/lib/meshSoup.js"
  - "src/lib/meshBudget.js"
  - "src/lib/faceEdit.js"
---
# Mesh topology: rules

Stored face partitions, per-triangle tags, named parts and the one commit path of mesh geometry. Peer-wide byte and snapshot rules are in `replication.md`; the kernel is in `src/lib/meshKernel/CLAUDE.md`.

## Stored face partition (`geometry.userData.__topo`)
- **Never re-derive faces where a partition might exist.** Read `readStoredFaces`, or `currentPartition()` inside faceEdit (stored, else derived). A rotated extrusion band leaves a quad's two triangles degrees apart, which no coplanarity threshold can tell from a real crease, so derivation loses wall quads and the loop tools decline. Suite `mesh-loop-hardening`. (`meshTopology.js`, `faceEdit.js`)
- **On every geometry swap trust in this order: authored, carried, derived once and stored.** `carryFaces` keeps a partition only when the triangle count matches exactly; a missing or invalid partition re-derives, so the result is never wrong, only less informed. (`meshTopology.js`: `carryFaces`, `facesValidFor`)
- **An operator that changes triangles describes its own output through `composeFaces(oldFaces, origin, authored)`.** Authored faces win, unclaimed triangles rejoin their ancestor's face, new ones become singletons. Use `appendOrigin` / `appendedQuads` for append-only ops and `survivorOrigin` for ops that drop triangles and reindex. (`meshTopologyEdit.js`, `faceEdit.js`)
- **Route every per-geometry channel through the carry at every `applyGeometrySnapshot` / `applyMeshGeo` site, the live preview included.** `liveGeometryUpdate` builds a fresh BufferGeometry when the layout changes, so state that skips the carry is gone before the commit can see it. (`faceEdit.js`: `carryOrDeriveFaces`)
- **Do not assume a face is one or two triangles.** Dissolve stores its fan as one n-gon. A face's internal diagonals are triangulation artifacts, not edges of the model: picks, wireframes and slides must skip them.
- **Keep `pairQuads` deterministic** (greedy best-first by squareness, index tie-breaks). Derivation is the fallback for every unedited mesh and must give the same quads every time. (`meshTopology.js`)
- **Keep `meshTopology.js` a pure unit that imports only the import-free `meshBudget.js`.** It sits outside the history import cycle; derivation that needs operators stays in faceEdit.
- **A multi-slot mesh loses `__topo` through GLTF, a single-material mesh keeps it.** The exporter splits per material group and the copies fail `facesValidFor`; the toJSON multiMaterial sidecar keeps the partition instead. Unit `meshKernelGltfTopo.test.js`.

## Per-triangle tags (`mi`, `uv`)
- **Every op that clones, maps or splits tris must carry the tags on the tri array.** `mi` is the material slot and `uv` the per-corner coords (`withSlot`); a dropped tag silently resets materials or mapping. (`meshSoup.js`, `faceEdit.js`)
- **Keep `trisToGroups` / `trisToUVs` returning null for the single-material / untextured case.** That case must stay byte-identical on the wire and in history.
- **Author UVs for new geometry, never copy or drop them.** An extrude wall's far corners that reuse the base uv collapse the v range into one smeared texel line: advance in uv space by world distance times the base edge's uv-per-world-unit. Rebuilding from positions alone destroys a textured mesh's mapping. (`meshGeoApply.js`: `applyMeshGeo`, `preserveUVs`)

## Named parts (`geometry.userData.__parts`)
- **Parts are a bitmask per triangle (`{names, bits}`, at most `MAX_PARTS`), carried like `__topo`.** Same triangle count keeps them, otherwise `carryParts` leaves `{names, lost: true}` and the mesh summary must say so. (`meshPartsBase.js`)
- **Every mesh commit goes through `commitMesh` while a part fold is live.** For one op the bits ride the slot tag as folded groups (`beginPartFold`, `foldedGroupsOf`) and `commitMesh` unfolds before apply, send and record; a path that bypasses it leaks folded group numbers into the mesh, the wire and history. (`meshParts.js`, `faceEdit.js`: `commitMesh`, `heldOpMesh`)
- **An operator that keeps `mi` keeps parts for free; a soup-only operator still reports lost.** Every triangle folds (bits 0 too), so an output triangle below `FOLD_STRIDE` has no ancestor and no part. The edit_mesh tool text must not claim that Edit Mesh's own tools mark parts lost.
- **Key any cache of the held op mesh by the `__parts` object too.** A rename or forget changes what the folded tags mean.
- **Peers get parts only through meshgeo `partNames` / `partBits`.** `__parts` is a kept userData key for saves and exports, but `scrubOutbound` drops it from the object-JSON wire. Open no new wire path for parts without a security review. (`userDataKeys.js`: `WIRE_DROPPED_KEYS`)

## One commit, one sender
- **Build and send `meshgeo` only through `meshCommit.js` (`meshGeoMessage` / `sendMeshGeo`), and commit only through `faceEdit.commitMesh`.** It is snapshot, apply, broadcast, record in one place for session ops, the UV editor, adjust and live mirror; a second builder breaks the byte-identical wire. Suite `mesh-commit-two-tree`.
- **Outside a face session use `commitMeshGeoTriple`, not `commitMeshGeoSnapshot`, when the triangle count can change.** The snapshot commit is positions-only, so groups, uvs and stored topology are lost. (`faceEdit.js`)
- **Call `toNonIndexed()` before committing an indexed geometry.** `applyMeshGeo` builds a triangle soup with no index, so indexed positions (not divisible by 3) shatter the mesh. The expanded count then matches the old index count, the case `preserveUVs` handles. (`terrainSculpt.js`: `enterSculpt`)
- **Treat every attribute index from before a `meshgeo` commit as stale.** The mesh is rebuilt index-expanded in triangle order, so re-find selections, handle maps and test fixtures by position. For the same reason apply a whole-geometry commit locally as well as broadcasting it, or the sender's next `verts` indices address a layout the peer no longer holds. (`meshEdit.js`: `commitFalloffSnapshot`)
- **Compute normals through `normalPlan` / `applyNormalPlan` on both the local edit and `applyMeshGeo`.** Peers and undo must produce the same bytes; untouched corners stay byte-identical. (`triFrame.js`, `meshGeoApply.js`)
- **Remember that `applyMeshGeo` stamps `faceEdited`.** Any tool that commits through it (a terrain carve, a sculpt) locks the object's parametric rows: a later Regenerate discards the edit.
