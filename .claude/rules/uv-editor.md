---
paths:
  - "src/lib/uvEditor.js"
  - "src/lib/uvUnwrap.js"
  - "src/lib/modalGrab.js"
  - "src/lib/ai/uvToolsCore.js"
  - "src/components/editors/UvEditor.svelte"
---
# UV editor: rules

UV editing, UV paint, unwrap backends and the shared modal grab gesture. The mesh commit path is in `mesh-topology.md`.

## UV edits are geometry edits
- **Add no wire type and no history kind for UV work.** There is no uv channel: every UV write goes through faceEdit's `readTriangles` / `trisToUVs` / `commitMesh`, the `meshgeo` message and the `'meshgeo'` history kind. (`uvEditor.js`)
- **Keep `beginUvDrag` / `endUvDrag` snapshot-diff, not delta.** Any in-place rewrite of `geometry.attributes.uv` between them then replicates and undoes for free; seam unwrap and island ops rely on it.
- **Keep the three gates separate, and let the UI say which one refuses.** `uvViewable` gates the canvas, `uvEditable` (the geometry snapshot cap) gates only UV dragging, `UV_WIRE_LIMIT` hides the wire on dense meshes. Painting writes a texture and never touches geometry, so a model over the cap must still show and paint.
- **Resolve the target with `uvTargetOf`, from the selection set.** `selectedObject` is sticky after a deselect; an Edit Mesh session counts, and a Group resolves to its textured child (`meshWithUvs`).
- **Scope the view and the weld to the Edit Mesh pick (`uvFaceFilter`, `selectedFaceTris`).** A primitive's faces share UV space (a default box has four distinct coords), so an unscoped weld drags every side.
- **Find islands in UV space (`uvIslandsOf`), never by position weld.** An island is connected in 3D and separate in UV, so welding by position merges every island of a seamed mesh.
- **Re-derive a UV selection or cursor by coordinate after every commit (`uvIndicesAt`).** `applyMeshGeo` rebuilds index-expanded and renumbers every uv index, so a captured selection addresses other corners and tears a cluster once the keyboard commits per keypress.

## Live gestures and `modalGrab`
- **Drive live gestures with `uvSnapshotOf` + `applyUvSnapshot`, not `transformUvCluster` per pointermove.** The snapshot transform is idempotent about an explicit pivot; `transformUvCluster` reads current values, so repeated calls multiply and its default pivot (the live bounds centre) drifts.
- **`modalGrab` owns the origin, the snapshot, the window listeners and commit-or-revert; the consumer owns the maths.** It is shared with other editors, so put no UV or timeline logic in it. (`modalGrab.js`: `createGesture`)
- **Route keyboard nudges through `begin` with no event.** It applies once and finishes with no listeners, so a nudge is one undo entry through the drag's own path. `start` may set `ctx.pivot` and may abort by returning false.
- **Keep the modal listeners in capture phase.** The click that commits must not start the next gesture.

## Keys and input in `UvEditor.svelte`
- **Claim keys in capture phase on `#uv-canvas-wrap` with stopPropagation.** 1/2/3 are also the gizmo transform modes and, in a mesh session, the element modes, and `anyModalOpen` does not cover this editor.
- **Swallow Delete and Backspace.** Unhandled, they delete the viewport selection.
- **Attach the keydown and contextmenu listeners directly.** Svelte delegates them and the panel chrome swallows delegated handlers.
- **Keep the transform origin local.** It is never replicated or saved.
- **Make a scale nudge's shrink the reciprocal of its grow.** A press pair must round-trip.

## Paint and the checker
- **Await `beginPaintStroke`.** It is async (it awaits the canvas seed). The finished canvas commits through the existing replicated `map` path, which gives persistence and undo; add no second path. (`uvEditor.js`)
- **Map v through `canvasY(entry, v)`.** The row depends on the texture's `flipY`.
- **Show the UV checker through `scene.overrideMaterial`, never per material.** Object sync and autosave serialize `material.map` and would bake the grid into the scene. (`uvEditor.js`: `applyUvChecker`)

## Unwrap backends (`uvUnwrap.js`)
- **A backend only maps triangles to UVs (`unwrap(faces, options)` returns `{uvs, islands}`); the caller commits.** Backends stay pure, deterministic and scene-free, so they are tested by property (inside 0..1, aspect kept, no island overlap) and not by pinned floats.
- **Add or replace unwrappers through `registerUnwrapBackend`, not in the core.** A hot-loadable module can bring a heavy unwrapper without the core carrying its wasm.
- **`normalizeAspect` never stretches per axis.** That shears the texture.
- **Keep `unwrapSeam` shifting triangles that straddle the u wrap.** Otherwise one face smears across the whole map.
