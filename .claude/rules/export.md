---
paths:
  - "src/lib/exportView.js"
  - "src/lib/parkHooks.js"
  - "src/lib/saveAs.js"
  - "src/lib/fileHandler.svelte.js"
---
# Export: rules

How a serializer reads the scene without changing it: the read-only export view and park hooks.

## Read-only export view
- **Hold no temporary scene state across an async export.** Use `exportView(root, {skip, patch})` instead of detaching, splicing or swapping `userData` on the live tree: a write landing in that window is lost on restore. The same holds for `saveAs.saveSelectionAs` and for leaving drafts out of a file export. Do not bring back park-and-restore helpers for transient objects or pack pieces. (`exportView.js`) Unit test `autosaveParks`; suites `autosave-object-flows`, `pack-refs`, `drafts-leak`.
- **Build the view before the first await, and keep `exportView` a static import.** Never `.add` to a view node: it is `Object.create(live)` with its own `children`, and everything else reads through to the live object.
- **Autosave passes spawner copies as `skip` and pristine kit roots as `packRefs.packStubPatches`.** A new export path that forgets either writes play-time copies or megabytes of kit geometry into the file.

## Park hooks
- **Park through `outermostPark`.** `parkAnimatedAtBase` and `runParkHooks` nest: the first holder parks, the last one out restores, and a hook is never re-entered. A hand-rolled park inside another restores too early. (`parkHooks.js`)
- **Register every mode-length look as a park hook.** Isolate, the camera preview marker, recording's marker layers and cinematic stand-in materials do; a new one that does not ends up in exports. (`parkHooks.js`: `registerParkHook`)
- **Register a park that moves nodes with `registerPosePark`, and name the nodes on its restore.** Autosave copies those poses into its view (`exportView.js`: `freezeHeld`) and lets go before the export's first await; a pose held by `registerParkHook` freezes, or is overwritten by its own tick and saved mid-motion. Unit test `autosaveParks`.
- **A new serializer performs the `parkAnimatedAtBase` ritual.** Otherwise it writes animated poses and the edit wireframe into the file.
