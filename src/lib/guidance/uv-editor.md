# uv-editor: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## UV edits are geometry edits (uvEditor core)
Files: `src/lib/uvEditor.js:139` (`uvTargetOf`), `src/lib/uvEditor.js:222` (`UV_WIRE_LIMIT`), `src/lib/uvEditor.js:270` (`uvIslandsOf`)
- There is no standalone uv channel. Every UV write reuses faceEdit's exported `readTriangles` / `trisToPositions` / `trisToGroups` / `trisToUVs` / `applyMeshGeo`, the existing `meshgeo` message and the triple-aware `'meshgeo'` history kind. Add no new wire type and no new history kind for UV work.
- `beginUvDrag` / `endUvDrag` are snapshot-diff, not delta. Why: any in-place rewrite of `geometry.attributes.uv` between them replicates and undoes for free (seam unwrap and island ops rely on it).
- Three separate gates: `uvViewable` gates the canvas; `uvEditable` (the 45k-float snapshot cap) gates only UV dragging; `UV_WIRE_LIMIT` hides the wire on dense meshes. A model over the cap still shows its texture and still paints. Why: painting writes a texture and never touches geometry.
- `uvTargetOf` answers "which object": the selection set (never the sticky `selectedObject`), an active Edit Mesh session counts, and a Group resolves to its textured child mesh (`meshWithUvs`).
- `uvFaceFilter` / `selectedFaceTris` scope the view and the weld to the Edit Mesh pick. This is required. Why: a primitive's faces share UV space (a default BoxGeometry has 24 uv entries but only four distinct coords, so an unscoped weld drags all six sides).
- `assignTrisToSlot` writes `tri.mi` and commits a meshgeo triple.
- `uvIslandsOf` is a union-find over quantised (u,v): the `shellsOfTris` shape but keyed in UV space. Why: an island is by definition connected in 3D and separate in UV space, so position-welding would merge every island of a seamed mesh.
- Island tools: `uvBounds`, `transformUvCluster` (absolute rotate/scale/flip about a pivot), `fitUvToSquare`, `expandToIslands`. `unwrapObject` runs a backend and can be scoped to the Edit Mesh pick, rewriting only those faces.

## UV paint, textures and the checker
Files: `src/lib/uvEditor.js:1221` (`beginPaintStroke`)
- `beginPaintStroke` is async (it awaits the canvas seed). Strokes stream as throttled `uvpaint` / `uvpaintend`; the finished canvas commits through the existing `map` path, so persistence and undo are free.
- `canvasY(entry, v)` maps v per the texture's `flipY`.
- `textureInfo` / `resizeSlotTexture` commit through the replicated map path, aspect preserved.
- `uvCheckerOn` / `applyUvChecker` is a local-only UV test grid via `scene.overrideMaterial`, never per-material. Why: object sync and autosave both serialize `material.map` and would bake the grid into someone's scene.

## Absolute UV transforms for live gestures
Files: `src/lib/uvEditor.js:431` (`applyUvSnapshot`)
- Live gestures use `uvSnapshotOf` + `applyUvSnapshot`: an idempotent move/rotate/scale of a snapshot about an explicit pivot. Do not call `transformUvCluster` per pointermove. Why: it reads the current values, so repeated calls multiply, and its default pivot is the live bounds centre, which drifts as the cluster it measures scales.
- `snapUvToPixels` snaps to texture pixels.
- `nearestUvInDirection` drives keyboard selection growth. Why: UV space has no linear order, so a direction is the only traversal.
- `uvIndicesAt` re-derives a selection by coordinate after a commit. Why: `applyMeshGeo` rebuilds index-expanded and renumbers every uv index (a box's 24 entries become 36), so a selection captured before it addresses different corners. Harmless for one drag, a torn cluster once the keyboard commits per keypress.

## modalGrab: the shared confirm/cancel gesture
Files: `src/lib/modalGrab.js:73` (`createGesture`)
- `createGesture({snapshot, start, apply, revert, end, onActive})` -> `{begin, move, refresh, finish, cancel, active, isModal, ctx}`. It is the confirm/cancel half of a drag, shared by the animation timeline and the UV editor.
- It owns the origin (in client coords), the snapshot, the window listeners and the commit-or-revert contract. The consumer owns all of the maths.
- `begin` with no event is a keyboard gesture: no listeners, apply once, finish. Why: that is how a nudge becomes one undo entry through the drag's path.
- `start` may set `ctx.pivot` and may abort by returning false (`beginUvDrag` can refuse).
- A modal grab listens in capture phase. Why: the committing click must not start the next gesture.

## UvEditor.svelte keys and gestures
Files: `src/components/editors/UvEditor.svelte:2297` (`#uv-canvas-wrap`), `src/lib/bottomDock.js:20` (`FLOW_FAMILY`)
- The dock tab is `'uv'` in `FLOW_FAMILY`. The 2D zoom/pan is hand-rolled (nothing reusable exists).
- Move/Rotate/Scale arm on 1/2/3 (words in the topbar). A left drag, a modal grab (middle-press a selected point; middle elsewhere still pans) and the arrows all go through `modalGrab`.
- The arrows apply whatever is armed about the current origin: one texture pixel, one degree, or 1% (Ctrl x10, Shift x100). Scale is per axis (left/right in U, up/down in V, Alt for uniform) and the shrink is the reciprocal so a press pair round-trips. One undo entry per press.
- `Ctrl+Space` is keyboard vertex picking, a mode: the first press enters and drops a cursor without touching the selection, later presses toggle the cursor's cluster in/out, the arrows walk the cursor while it is on, Esc leaves and keeps the picks, a second Esc clears. One key for entering and selecting, matching the timeline's Ctrl+Space.
- The cursor draws as a bigger transparent box and is re-derived by coordinate across a commit, like the selection.
- Other keys: `Ctrl+Shift+arrow` grows the selection directionally; `Ctrl+A` / `Ctrl+I` / `L` / `Esc`. Delete is swallowed. Why: unhandled, it deletes the object.
- Keys are claimed in capture phase on `#uv-canvas-wrap` (tabindex="-1", focused on every press) with stopPropagation. Why: 1/2/3 are taken twice over (the gizmo transform modes and, whenever a mesh session is open, MeshEditPopup's element modes), and `anyModalOpen` does not cover this editor.
- Right-click opens the shared ContextMenu. Both the keydown and the contextmenu listener are direct. Why: svelte delegates them and panel chrome swallows delegated handlers.
- The transform origin is placeable (button / menu) and draggable, snapping onto a uv point unless Alt is held. It is local: never replicated or saved.

## uvUnwrap is a backend registry
Files: `src/lib/uvUnwrap.js:33` (`registerUnwrapBackend`)
- `unwrap(faces, options) -> {uvs, islands}` with `registerUnwrapBackend(key, label, fn)`. Why a registry: a hot-loadable module can add a heavier automatic unwrapper (xatlas/LSCM) or replace a built-in without the core carrying the wasm.
- Built-ins: box / planar / cylindrical / spherical projections + a shelf packer. All pure, deterministic and scene-free.
- A backend maps triangles to UVs and the caller commits. Why: that makes backends testable by property (inside 0..1, aspect preserved, islands do not overlap) instead of by pinning floats.
- `normalizeAspect` never stretches per axis. Why: that shears the texture.
- `unwrapSeam` shifts triangles that straddle the u wrap. Why: otherwise one face smears across the whole map.

## Viewing UVs and editing UVs have separate gates
Files: `src/lib/uvEditor.js:196` (`uvViewable`)
- `uvViewable` vs `uvEditable`; the UI says which refuses. Why: the meshgeo snapshot cap is for geometry commits, not viewing or painting, yet it gated the whole canvas and every real model is over it.
