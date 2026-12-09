# export: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Read-only export view
Files: `src/lib/exportView.js:25` (`exportView`), `src/lib/packRefs.js:855` (`packStubPatches`), `src/lib/fileHandler.svelte.js:193` (`draftsLeftOut`), `src/lib/fileHandler.svelte.js:329` (`gltfBytesFor`), `src/lib/saveAs.js:150` (`saveSelectionAs`)
- No temporary scene state across an async export. Use `exportView(root, {skip, patch})` instead of detaching or splicing the live tree.
- `exportView.js` is a leaf that imports nothing. It returns a read-only view for a serialiser: each node on the path to a change is `Object.create(live)` with its own `children` (a stub also has its own `userData`); the rest reads through to the live object.
- GLTFExporter, `traverse` and `clone` read `children` as an array only, so the bytes equal those of a parked tree and the live tree is never written.
- Never `.add` to a view node.
- No await before the view is built. `exportView` stays a static import.
- Autosave passes spawner copies as `skip` and pristine kit roots as `packRefs.packStubPatches` (which returns the stub userData).
- Removed, do not bring back: `transientObjects.parkTransientObjects`, `packRefs.parkPackPieces`, `packRefs.parkedRoots`.
- File exports leave drafts out of a view (`fileHandler` `draftsLeftOut`). `gltfBytesFor {dropLocal}` is `excludeLocal` without the note. `saveAs.saveSelectionAs` holds no lift across awaits.
- No AI tool change comes with this.
- Suites: vitest `autosaveParks` (holds the real exporter open mid-walk); e2e `autosave-object-flows`, `pack-refs`, `drafts-leak`, `drafts-gate`.

## Nested parks and park hooks
Files: `src/lib/parkHooks.js:28` (`outermostPark`), `src/lib/parkHooks.js:49` (`runParkHooks`), `src/lib/flowRuntime.js:3371` (`parkAnimatedAtBase`), `src/lib/cinematic/cinematicView.js:96` (`createSwapper`)
- `parkAnimatedAtBase` and `runParkHooks` go through `outermostPark`: the first holder parks and the last one out restores.
- A nested holder sees what was parked when the outer one began. A park hook is never re-entered.
- Mode-length looks are park hooks: Isolate (`objectActions`), the camera preview marker (`cameraPreview`), recording's marker layers (`helperLayer`), and cinematic stand-in materials (`cinematicView`; `createSwapper` is exported for the test). Register any new mode-length look the same way so an export never sees it.

## Pointers
- The edit wireframe is parked through `parkAnimatedAtBase` and stripped at every object-parse site: see src/lib/guidance/mesh-edit.md, "Edit wireframe never reaches a save". A new serializer must perform the `parkAnimatedAtBase` ritual or it will write the wireframe into the file.
