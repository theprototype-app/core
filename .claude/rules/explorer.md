---
paths:
  - "src/components/editors/Explorer.svelte"
  - "src/lib/explorer.js"
  - "src/lib/explorerView.js"
  - "src/lib/sharedLibrary.js"
  - "src/lib/filePreview.js"
  - "src/lib/fileWindows.js"
  - "src/components/editors/FilePreviewWindow.svelte"
  - "src/components/editors/ModelPreview*.svelte"
  - "src/components/editors/AudioPlayer.svelte"
  - "src/components/editors/AnimationPlayer.svelte"
  - "src/lib/saveAs.js"
  - "src/lib/prefabs.js"
  - "src/lib/packs.js"
  - "src/lib/modelReplace.js"
  - "src/lib/modelClips.js"
  - "src/lib/modelDrop.js"
---
# Explorer: rules

The Explorer grid and list, the bin, the file preview window, save as, prefabs, packs and model replace. What replicates is in `library.md`.

## Grid and list
- **Apply sort and filters in `gridEntries` only.** Shift-ranges, arrow keys, select-all, the marquee and the published `previewSiblings` all read their order from that one array; a second derivation drifts. (suites `explorer-views`, `explorer-columns`)
- **Sort folders first, and break ties by name then id regardless of direction.** An unbroken tie keeps derivation order, which two peers cannot agree on. (`explorerView.js`: `sortEntries`)
- **View mode, columns, widths and order are local (never replicate, save or undo), and a column added later must show by default.** Order and widths append unmentioned columns, and `explorer:columnsSeen` tells "added later" from "hidden on purpose". (`explorerView.js`)
- **Any new way to draw an item carries `.explorer-card` / `.explorer-folder-card`.** They match no CSS, but the `#explorer-grid` handlers use them to tell card from background; without them a row is deselected, starts a marquee and gets the background menu. (`Explorer.svelte`: `gridBackgroundClick`)
- **Keep list rows inline in `Explorer.svelte`, calling the functions the card calls.** A row component would need about thirty props and the two would drift.
- **Keep the trailing auto-width spacer cell, and `data-col` on body cells.** With `table-layout: fixed` any surplus is shared across sized columns, which silently undoes a resize drag.
- **Reorder headers with a pointer gesture, not HTML5 drag and drop.** Cards already use it and a header dragstart looks like a card to every drop target.
- **`dropInto` moves the payload's `items`, not only `payload.id`.** `dragPayloadFor` attaches the multi-selection; when a payload grows a field, grep its other consumers.
- **A record is kind `svg` only while its bytes are the sanitiser's output; never import `svgItem` statically from `explorer.js`.** See `src/lib/svg/CLAUDE.md`.

## The bin
- **Delete only through `deleteItemsToBin` / `deleteFolderToBin`.** They write the log rows, the tombstone and the applied mark in one publish; without those a peer set to always share claims the rows and the folder comes back. `explorer.deleteFolder` destroys and is for clear-the-library callers only. (suite `deleted-folders`)
- **Patch the record first, then hide it.** `patchRecord` writes `explorerItems` only, so hide-then-patch is a silent no-op that leaves the hidden copy marked `peer`. (`sharedLibrary.js`: `deleteSharedItem`)
- **A delete moves bytes to the hidden shelf; emptying the bin reclaims bytes, never the log.** Restore works from each peer's own disk, and `manifest.deleted` is everyone's record.
- **Log row contract: every row has `folderId` and `path`; a folder row is `hash: 'folder:' + id, kind: 'folder'`.** Same key, cap and latest-wins array; add nothing else to the wire.
- **Do not make the log private to hide `localOnly` rows.** A local file's name reaching peers on deletion is a known cost; a private log strands this machine's bin when a peer's document wins.
- **Keep `buildDeletedTree` pure, with the folders passed in.** A `get()` inside it registers no dependency. `'deletedlog'` is an alias that sets a view flag; do not add a parallel navigable namespace.
- **`partitionDeleted` counts a folder row with no item rows as in the bin.** Without that clause empty folders reappear in the bin on every start.
- **`purgeDeletedFolder` and "Clear the log" drop only spent rows.** A folder that held something keeps its row so its files can be listed. `emptyDeletedLog` is the destructive one.
- **Restore recreates folders under the same ids, and a `localOnly` row restores local.** Same ids keep every peer's `folderId` valid; restoring as `mine` would share a private deletion. (`ensureRestoreTarget`)
- **A peer row is a restore only if the hash is held hidden, with `share: 'no'`, and its deletion is in `appliedDeletes`.** With fewer conditions a hidden old scene version surfaces because a peer shared the same bytes. (`applySharedIndex`)
- **Apply folder rows after the item rows of the same document.** A folder with something local left stays, marked `share: 'no', wasShared: true`; the always-share sweep and the ancestor cascade must skip it, or it republishes with a stamp that beats the tombstone.

## File preview
- **Keep the store `imagePreviewTarget`, id `#image-preview-window` and drag key `imagePreviewWin` on the first window.** Suites and callers depend on them; later windows get `-<n>` / `:<n>`. `previewWindows` is the truth. (`fileWindows.js`; suite `file-preview`)
- **After walking into or out of a folder, wait for the republished sibling list, never a fixed delay.** A guessed delay reads an empty list and closes the window.
- **Passthrough stands down the panel; header, settings pane and resize grip opt back in.** A click-through header cannot be closed.
- **Put opacity on the content, with panel and body backgrounds transparent.** Ancestor opacity would fade the header and cog too.
- **"Typing" means a text input, textarea or contenteditable.** A range, checkbox or button must not silence the window's shortcuts (a focused range owns only the arrows).
- **Do not gate image panning on `zoom > 1`.** Pan to a corner, zoom out, and the only gesture that recentres is off. A gate must not disable the gesture that undoes its own state.
- **Never show the same asset in two 3D contexts.** The inline Properties preview stands down while a window shows it (`previewSuspended`); two contexts on one tree hang.
- **Pause with `action.paused`, never by not updating the mixer.** That jumps the pose on resume. (`ModelPreview.svelte`)
- **Keep the epsilon floor in `frameAt`.** Frame to seconds to frame loses one (`123 / 30 * 30` is 122.99...), which wedges a stepper; a fixture shorter than 124 frames proves nothing. (`filePreview.js`)
- **`AudioPlayer` stays an `<audio>` element.** A Web Audio source must decode the whole file to know its length. Share the `tp-tr-*` transport styles; never copy them.

## Save as, prefabs, packs, replace
- **A prefab's file `bytes` ride beside the `element` snapshot, never instead.** Thumbnail, previews, VR sleeve, drop and undo read `element`, and `instantiatePrefab` stays synchronous. Pass `keepUuids` when documents follow by uuid map (`clone()` mints new ones). (`prefabs.js`: `buildPrefabElement`)
- **Keep `buildSelectionPayload` separate from `buildSessionPayload`.** The latter is the hot path for "has this scene changed"; an `only` flag there risks a wrong verdict. (`sessions.js`)
- **A pack's `name` is its identity; rename only the title.** Caches, dedupe and `pack:<name>` key on it. Titles go through `packTitles`, because a default pack's title is rebuilt on every load. (`packs.js`: `renamePack`; suite `scene-folders`)
- **A user-made pack is an imported pack with no zip; add no fourth kind.** Its items are references, a default pack refuses adds, and `addToPack` must reload `openPackItems` when that pack is on screen.
- **Replace, undo and redo all go through `installVersion`.** `liveClips` reads `record.embedded` (`record.actions` also holds asset actions), and `.tpanim` refs never reach the file bytes. (`modelReplace.js`; suites `modelReplace` unit, `model-replace` e2e)
