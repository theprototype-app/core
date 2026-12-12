# Lattice: rules

The non-destructive lattice deformer: the `userData.lattice` block, its GPU and CPU halves, Apply, and editing.

## Block and modules
- **One formula is written four times: change all four together.** CPU, compiled-in GLSL and uniform-driven GLSL in `latticeCore.js`, and TSL in `cinematic/fxCover.js`. Unit tests `latticeCore`, `latticeProduct`; suite `lattice-core`.
- **Keep `latticeCore.js` pure and `latticeMark.js` import-free.** History, autosave and the appliers raise the dirty flag, so any import there risks a cycle.
- **Lattice writes add no message type.** Every write in `latticeActions.js` is one `props` undo entry and the existing `objectParameters` message with `parameter: 'lattice' | 'latticePt' | 'latticeForm'`. Inspector buttons and the agent's deform tools call the same writes. Suites `lattice-peers`, `agent-lattice`.
- **The pose is not the block.** `lattice.p` is what a person authored (saved, sent); the pose is what is drawn (a blend toward a form, a clip's `lat.*` channels). A scrub must never reach a save.
- **Any new path that adds a lattice calls `markLatticesDirty`.** `tickLattices` rescans before the frame only when the flag is raised or an object joins or leaves the root; the 30-frame scan is a safety net, and `latticeRuntimeForTest.lazy` shows in a suite when it was what caught a lattice.

## What follows the drawn shape
- **Order: stored mesh, then modifiers, then subdivision, then lattice.** The lattice bends what is drawn, last.
- **Every pass must carry the deform.** Lit pass through `vertexDeform`'s one material clone per mesh (slot by slot for several slots); shadows through `customDepthMaterial` / `customDistanceMaterial`; array copies and the subdivision's derived surface take the owner's shadow materials and per-draw hooks. (`latticeRuntime.js`, `arrayRuntime.js`, `subdivView.js`: `beforeRender`)
- **Override passes use `LATTICE_GLSL_ANY`, with per-mesh uniforms set in `onBeforeRender` followed by `renderer.state.useProgram(null)`.** `scene.overrideMaterial` draws all objects with one material, and three uploads uniforms only when the material or program changes between two draws. `onAfterRender` puts "no lattice" back the same way.
- **Write deformed bounds to the mesh's own `boundingBox` / `boundingSphere`, never the geometry's.** three's frustum test and `Box3.setFromObject` read the mesh's first, and the geometry is shared. While a pose moves the box may only be too large (`offsetRange`).
- **Never cull the derived subdivision surface while the cage is bent.** The cage's bounds are not the surface's. Picking and boxes stay the cage's, bent; the surface never raycasts. Suite `lattice-subdiv`.
- **Colliders do not follow until Apply.**

## Apply
- **Apply is one undo step and one wire batch.** The block is removed first, then every mesh goes through `faceEdit` `commitMesh` (`meshgeo`), all inside one history batch.
- **`meshgeo` `normals` is optional.** Absent or the wrong length means the receiver recomputes, as older builds do; keep that fallback and keep the field in history on both sides. An un-deformed Apply must change no byte. Tangents and a second uv set are not carried. Unit test `meshNormalsCarry`.
- **Refuse Apply in words through `latticeRefusal(uuid)`.** Cases: an animated model (its save is the original file), an instanced or batched mesh, a block from a newer version, and while a linked peer lacks the `lat` capability. That peer would take the baked mesh and keep the block, so its save would be bent twice.
- **Applying a lattice under a live subdivision or modifier is close, not identical.** The bake goes into the cage and the derived surface is recomputed from it; do not assert equality.

## Block versions
- **Never rewrite a block `latticeIsNewer` flags.** `normalizeLattice` returns null for it; every writer leaves the block as it came and nothing draws it. A version 1 block has no `v`, and unknown fields in a readable block ride along. Suite `lattice-old-peer` (needs `OLD_APP_URL`).

## Editing
- **Form names are stored lower-case (`formName`), and a rename does not rename timeline keys that name the form.** (`latticeActions.js`: `renameLatticeForm`) Unit test `latticeForms`.
- **While the gizmo stands on a control point its handles take a press before the dots; while it stands on the object, the dot wins.** The object's handles can sit exactly on a fresh lattice's dots, and a hover-set `controls.axis` would make a 2 x 2 x 2 cage unpickable. (`latticeEdit.js`: `latticeDotAt`)
- **Keep finger hit sizes: 22 px dot radius for a finger, 10 for a mouse, and the puck's ground disc gives a finger the whole on-screen slack (`rimPx`).** A ground disc seen from low is a few px tall. Suite `deform-ui` measures whole hit regions.
- **On the lattice proxy (`isLatticeProxy`) `gizmo/faces.js` shows move handles only, whatever the tool.**
- **Compare shapes, not vertices, after undoing an Apply.** A mesh edit's undo restores triangles, not a primitive's shared vertices.
- **A REC capture of a dragged point changes only that point.** `captureLatticeKeys` keys at the playhead in one history batch; a playing frame must not be baked into the other points. `resetPlayForms` snaps Set-form objects back to their block when play ends. Suite `agent-deform-motion`.
