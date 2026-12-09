# src/lib/lattice: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Lattice block and module map
Files: `src/lib/lattice/latticeCore.js:77` (`normalizeLattice`), `src/lib/lattice/latticeRuntime.js:383` (`tickLattices`), `src/lib/lattice/latticeActions.js`, `src/lib/lattice/latticeEdit.js`, `src/lib/lattice/latticeMark.js:9` (`markLatticesDirty`), `src/lib/ai/latticeTools.js`, `src/lib/vertexDeform.js:107` (`addDeformer`)
- The lattice deformer is non-destructive. `userData.lattice` is `{n: [nx, ny, nz] 2..5, mode: 'tri' | 'bez', order?: 'pre' | 'post', box: {min, size}, p: [3 offsets per point], forms?: {name: offsets}, form?}`. On any object it bends every mesh under it (a built shape, the members of a group, the parts of a model).
- Each control point stores an offset from its rest place, so an untouched lattice is all zeros.
- `latticeCore` is the maths, a pure leaf. One formula is written four times: for the CPU, as compiled-in GLSL, as uniform-driven GLSL, and as TSL in `src/lib/cinematic/fxCover.js`. Change all four together.
- `latticeRuntime` is the GPU half, on `vertexDeform`'s one material clone per mesh. A mesh with several material slots is cloned slot by slot (`addDeformer(..., {slots: true})`), and a deformer's `variant(material)` gives a lit and an unlit slot their own code.
- `latticeActions` holds the write paths: one `props` undo entry and the existing `objectParameters` message with `parameter: 'lattice' | 'latticePt' | 'latticeForm'`. There is no new message type.
- `latticeEdit` is the cage and the gizmo on one point.
- `ai/latticeTools` provides `deform_shape` / `shape_form` (the connector's `edit_shape {action: 'deform' | 'form'}`).
- `latticeMark` is the dirty flag, a leaf with no imports, so history, autosave and the appliers can raise it. Keep it import-free.
- The pose is not the block. `lattice.p` is what a person authored (saved, sent). The pose is what is drawn (`p`, a blend on its way to a form, a clip's `lat.<i>.<axis>` / `lat.form.<name>` channels). A scrub must never reach a save.
- Suites: e2e `lattice-core`, `lattice-peers`, `agent-lattice`, `lattice-old-peer` (needs `OLD_APP_URL`); vitest `latticeCore`, `latticeProduct`.

## What follows the drawn shape
Files: `src/lib/lattice/latticeCore.js:457` (`LATTICE_GLSL_ANY`), `src/lib/lattice/latticeCore.js:126` (`offsetRange`), `src/lib/lattice/latticeRuntime.js`, `src/lib/arrayRuntime.js`
- The lit pass follows. The shadow passes follow: `customDepthMaterial` / `customDistanceMaterial` carry the block.
- Every override pass follows (the Wireframe view, a draw-as mode, the selection outline's mask). `scene.overrideMaterial` draws all objects with one material, so that material gets `LATTICE_GLSL_ANY` once (counts and mode as uniforms, `lovOn` = 0 for a plain object).
- Each deformed mesh hands the override material its own lattice in `onBeforeRender`, then drops the bound program (`renderer.state.useProgram(null)`). `onAfterRender` puts "no lattice" back the same way. Why: three uploads a material's uniforms only when the material or the program changes between two draws.
- Picking is an instance `raycast` on a CPU copy cached per pose.
- Bounds are the mesh's own `mesh.boundingBox` / `mesh.boundingSphere`. Why: three's frustum test and `Box3.setFromObject` read them before the geometry's, so culling, Frame and fly-to follow while the shared geometry's bounds stay untouched.
- While a pose moves the box is the cheap one that can only be too large (the geometry's box grown by `offsetRange`); after 12 frames at rest it is the exact one. `mesh.getVertexPosition` deforms too, so a precise box follows.
- Array copies (`arrayRuntime`) take the object's shadow materials and hooks.
- Colliders do not follow until Apply.

## Order with modifiers and subdivision
Files: `src/lib/subdivView.js` (`beforeRender`)
- Order: stored mesh -> modifiers -> subdivision -> lattice. The lattice bends what is drawn, last.
- A subdivided or modified object draws a derived surface in place of its cage (`subdivView.js`). That surface takes the cage's material (the lattice's clone) and, in `subdivView.beforeRender`, its shadow materials and per-draw hooks too.
- The derived surface is never culled while the cage is bent. Why: the cage's own bounds are not the surface's.
- Picking and boxes stay the cage's, bent. The surface never raycasts.
- Apply subdivision / Apply modifiers under a live lattice keep the shape. Apply of the lattice bakes the stored mesh (the cage), and a live subdivision or modifier is then recomputed from the bent cage: close, not identical.
- Suite: e2e `lattice-subdiv`.

## Deformed on the first frame
Files: `src/lib/lattice/latticeRuntime.js:383` (`tickLattices`), `src/lib/lattice/latticeRuntime.js:62` (`latticeRuntimeForTest`)
- `tickLattices` runs before the frame is drawn. It rescans when `markLatticesDirty` was raised (the object and group appliers, history's restore, autosave, an animated import) or when an object joined or left the root (`childadded` / `childremoved`).
- Each live owner's mesh count is compared every frame. Why: a model's parts land after its root.
- The 30-frame scan is only the safety net. `latticeRuntimeForTest.lazy` shows in a suite when it was what caught a lattice. Any new path that adds a lattice must call `markLatticesDirty`.

## Apply: one undo step, normals carried, refusals
Files: `src/lib/lattice/latticeActions.js:52` (`latticeRefusal`), `src/lib/faceEdit.js:6506` (`commitMesh`), `src/lib/lattice/latticeCore.js:322` (`deformPoints`)
- Apply is one undo step: every mesh is committed through `commitMesh` (`meshgeo`: the same uuid on every peer, so it replicates, saves and undoes as a mesh edit), the block is removed first, all inside one history batch and one wire batch.
- The commit carries normals. `meshgeo` has an optional `normals` field (raw Float32, one per vertex). Absent or the wrong length means the receiver recomputes, as every mesh edit and every older build does. The field is kept in history on both sides.
- So Apply keeps the source's hard and smooth edges, bent by the Jacobian (`deformPoints`); an undo restores the source normals; a corner the lattice does not move keeps its position and normal bytes (an un-deformed Apply changes no byte).
- A mesh that was drawn smooth is still marked `shading: 'smooth'` for a peer that recomputes.
- Not carried: tangents and a second uv set (a normal-mapped import with its own tangents is shaded from derivatives after Apply).
- Apply is refused in words (`latticeRefusal(uuid)`: a toast for a person, the `error` for the AI) for: an animated model (its save is the original file), an instanced or batched mesh, a block made with a newer version, and while a peer without the `lat` capability is linked.
- Why the last one: that peer would take the baked mesh and keep the block, so a scene saved there would be bent twice here. The refusal ends "Apply when everyone is on this version, or keep it as a live deform."
- Proof: spike shapes 2.3 / 4.3 (under 0.2 % of the pixels outside the deformed region change at Apply), 4.5 (un-deformed Apply gives identical frame bytes), `lattice-peers` W.1-W.3 (the field on the wire, kept bit for bit, absent = recomputed), vitest `meshNormalsCarry`.

## Block versions
Files: `src/lib/lattice/latticeCore.js:42` (`latticeIsNewer`), `src/lib/lattice/latticeCore.js:77` (`normalizeLattice`)
- A block has no `v` while it is version 1.
- `latticeIsNewer` (a higher `v`, an unknown mode or order, more than 5 points on an axis) means made with a newer version: `normalizeLattice` returns null, every writer leaves the block as it came, nothing draws it, and one toast says so.
- Unknown fields inside a readable block ride along (up to 2,000 characters).
- An older build keeps the block through open and save, for an animated model too (`userDataFields`).

## The Deform section
Files: `src/components/menu/inspector/DeformSection.svelte`, `src/lib/lattice/latticeActions.js:226` (`renameLatticeForm`), `src/lib/lattice/latticeCore.js:58` (`formName`), `src/components/menu/Users.svelte:1594` (`#peers-older-deform`)
- `DeformSection.svelte` is a lazy chunk after Array. Every button is one of `latticeActions`' writes, so each is one undo step and matches the AI's `edit_shape {action: 'deform' | 'form'}` (`shape_form` has op `rename` with field `to`).
- Local to the section: the preset last pressed, amount, axis, seconds, easing. The lit chip, the note and a half-typed name are dropped when another object is shown; amount and axis stay (they are the person's choices).
- A form's name is stored lower-case (`formName`). `renameLatticeForm` keeps the list's order and does not rename timeline keys that name the form.
- Reset = apply "rest" in 0 s.
- The People list's `#peers-older-deform` line counts linked peers without the `lat` capability while the scene holds a lattice.
- Vitest: `latticeForms`.

## Control points on the gizmo
Files: `src/lib/lattice/latticeEdit.js:171` (`latticeDotAt`), `src/lib/gizmo/faces.js:276` (`rimPx`)
- `latticeEdit` puts the gizmo on a scene-root proxy (`isLatticeProxy`). On it `gizmo/faces.js` shows move handles only, whatever the tool, and the box style (D) falls back to its inner face.
- Who takes a press on a dot: while the gizmo stands on a point, its handles do (the gizmo is asked first; a finger has no hover). While it still stands on the object, the dot does. Why: the object's own handles can sit on the dots (style D's corner and face handles are a fresh lattice's corners and face centres), and with `controls.axis` set by the hover no point of a 2 x 2 x 2 cage could be picked with a mouse.
- Finger sizes: a dot is 22 px of radius for a finger, 10 for a mouse (`latticeDotAt`, nearest wins, so dots closer than 44 px share).
- The puck's ground disc on a point counts its reach past the rim on screen and gives a finger the whole slack (`rimPx`). Why: a ground disc seen from low is a few px tall. An object's disc keeps the reach counted in its own plane.
- Suite `deform-ui` measures each handle's whole hit region (longest run across and up-and-down) at 353x681, 718x587 and 770x837 by emulation.
- A mesh edit's undo restores triangles, not a primitive's shared vertices, so the suite's Apply-undo row compares the shape.

## Lattice motion (animation channels)
Files: `src/lib/lattice/latticeCore.js:571` (`latticeRowChannels`), `src/lib/animationPreview.js:2298` (`captureLatticeKeys`), `src/lib/flowRuntime.js:3450` (`resetPlayForms`)
- The Animation window offers `latticeRowChannels`: a weight row per saved form, and X / Y / Z rows for the picked point and the moved ones (at most 8 points). A fresh form row blends 0 -> 1; a fresh point row moves 0.25 m.
- REC armed plus a control point let go of = `captureLatticeKeys` (keys at the playhead, also while the clip plays) and that one point in the block, in one history batch. Only the dragged point changes. Why: a playing frame must not be baked into the other points.
- `key_object {space}`: `'absolute'` (default) moves the object to its first position key in the same undo step, because a replay is `stands + (key - first key)`; `'relative'` adds where it stands. `changed {space, moved}` echoes it.
- Set form: the form is a `kind: 'form'` param (AnimationNode lists the target's forms). `resetPlayForms` snaps every object a Set form moved back to its block when `isLocked` leaves true.
- Suite: e2e `agent-deform-motion`.
