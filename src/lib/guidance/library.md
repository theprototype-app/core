# library: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Shared library: what replicates
Files: `src/lib/sharedLibrary.js`, `src/lib/projectManifest.js:688` (`publishSharedIndex`), `src/lib/projectFile.js:86` (`PROJECT_FORMAT`), `src/lib/projectFile.js:959` (`remapSharedIndex`)
- The live manifest carries the shared library as `folders[{id,name,parentId}]` + `items[{hash,name,kind,folderId}]` (the `.tp` format 2 shape). Both keys are omitted when empty (the `labels` precedent), so a project that shares nothing is byte-identical to one without the feature.
- Only the shared subset travels. Why: a private file name must never leave the machine, and a document that replicates whole on every edit must not grow with a library nobody shared.
- `PROJECT_FORMAT` is 3. The zip is unchanged; the gate exists because an older reader spreads the new manifest keys through and republishes folder ids its own import remapped away (`remapSharedIndex` on open).
- The flag lives on the local record, not in the document: `share?: mine|peer|no` (absent = local, which is the whole migration), plus `owner` and `wasShared`.
- Naming: `imported` is provenance, `share` is distribution. They are orthogonal.
- Two identities: an item is its content hash; a shared folder id is network identity. An adopting peer creates the folder under that exact uuid, so every `folderId` resolves everywhere with no remapping. A `.tp` import does remap, because a file must not collide with the library it lands in.
- Placement cascades: sharing a folder publishes its ancestors, so every peer rebuilds the same tree. Do not clamp instead. Why: clamping made a shared folder look as though its contents had not arrived (they had, one level up). The accepted cost: an ancestor's name travels, as placement only.
- Plan and as-built notes: cloud `plans/core/roadmap-22-shared-library-sessions.md` sections 5-8.

## Shared index: one writer per row, tombstones, delete
Files: `src/lib/projectManifest.js:688` (`publishSharedIndex`), `src/lib/sharedLibrary.js:468` (`unshareAuthority`), `src/lib/sharedLibrary.js:581` (`recycleBinEnabled`)
- The shared index is a whole-document, latest-wins singleton with several authors. Two peers pressing Share in the same millisecond each build a document lacking the other's row.
- The rule is one writer per row, and the writer is whoever holds the file (the peerVars rule), not per-row stamps. A publish carries every foreign row verbatim, so it can never delete somebody else's file; unshare is therefore authoritative; a document missing a row of ours makes us re-publish.
- This terminates because `publishSharedIndex` is idempotent on content. The debounce is batching, not what stops a storm. So `at` must be stable for an unchanged row.
- Tombstones (`manifest.removed`) exist only because anyone may unshare: otherwise the publisher reconcile would resurrect anybody else's removal forever.
- Tombstones are self-pruning: a row whose stamp is newer has been re-shared, so its tombstone is spent. There is no lifetime policy.
- `unshareAuthority` keeps the owner-only rule as a local setting. The wire enforces nothing either way.
- Delete is not unshare. `manifest.deleted` is the log (what, who, when, thumbnail; capped at 200). Each peer moves its copy to the hidden shelf and does not destroy bytes, so Restore works from your own disk.
- Restore must also lift the tombstone. Why: otherwise the row it republishes is filtered straight out.
- `recycleBinEnabled`, `keepRecycleBin` and `deleteWithoutConfirm` are local prefs. Emptying the bin reclaims bytes only, never the log.

## Asset bytes: chunk protocol and caps
Files: `src/lib/assetShare.js:40` (`MAX_SHARED_BYTES`), `src/lib/assetShare.js:301` (`assetmissing`)
- `assetShare` has a chunk protocol: `assetstart` / `assetchunk`. It is not for throughput (peerjs already chunks internally and a 12 MB message goes through intact). It buys per-file progress (peerjs' own chunking is invisible) and an integrity check on reassembly (the single-shot path could store a truncated file and serve it on).
- `MAX_SHARED_BYTES` is 25 MB, the Explorer's own import cap.
- Chunking adds three surfaces to maintain: backpressure (pace on `bufferedAmount`), partial state (a stalled transfer is reaped) and ordering.
- `assetmissing` is the negative reply.
- There are two caps, not one: requests are unlimited (a request is about 40 bytes) and the cap sits on the sender's outgoing bytes. Why: capping requests let three dead hashes starve every real download behind them.

## Transfer ledger
Files: `src/lib/transferLedger.js:48` (`transfers`), `src/lib/transferLedger.js:216` (`indicatorState`), `src/components/editors/TransferLog.svelte`
- `transferLedger` is a leaf (stores and arithmetic, no protocol), so the aggregate maths is testable with no peer and no bytes.
- The summary is batch-scoped. Why: counting every row makes the fiftieth download read 98% before moving a byte.
- `byBytes` says which kind of percentage you are reading.
- `indicatorState` is the four-state sync convention (offline / idle / active / failed). Offline must not look like an error.

## Mounted project volumes
Files: `src/lib/mountedVolumes.js:71` (`mountedVolumes`), `src/lib/mountedVolumes.js:585` (`saveVolume`), `src/lib/sessions.js:685` (`writeSessionLibrary`), `src/components/editors/Explorer.svelte:3243` (`placeStillThere`), `src/lib/fileHandler.svelte.js:1434` (`openScenePayload`)
- `mountedVolumes.js` is a leaf (svelte/store + idb + toast; `sessions` by dynamic import). `explorer.js` must never import it.
- Mounted volumes are saved projects browsed as roots of their own above Library. The store is `[{id, sessionId, name, folders, items, dirty, rev, at, missing?}]`, persisted under one idb key so mounts and their buffered edits survive a reload.
- The namespace `'vol:<id>[:<folderId>]'` is threaded through one derived scope in `Explorer.svelte`. Never sprinkle `startsWith` checks.
- Volumes are local by construction: they live outside `explorerItems`, so `publishSharedIndex`, `itemByHash` and prefab refs keep their invariants (asserted by the suites).
- Edits are buffered: rename, move, delete and copy-in set `dirty`. `saveVolume` rewrites the session record's `payload.library` via `writeSessionLibrary` and compares `rev`, so an edit made during the save stays dirty.
- Copy out is the ordinary `addItemFromBytes` (hash-deduped). A whole folder cannot cross the boundary.
- Dirty unmount navigates you to the volume and offers Save and unmount (primary, takes Enter: a deliberate inversion of the strip's destructive-primary rule) / Discard / Cancel, then returns you unless you navigated meanwhile.
- `placeStillThere` decides "is this key still a place" by shape: a uuid is a library folder, anything else a pseudo-root.
- A mounted scene opens into the viewport through fileHandler's `openScenePayload` (the loose-.tpscene path as one exported flow: guard first, unsaved-but-saveable identity, no name suffix). Why no suffix: the name is the key a later save files under. Other kinds still ask to be copied into the Library.
- Entry points: `#explorer-mounts` (add row pinned at the top, own scroller), `.session-mount` beside Open in the Sessions manager, and the picker's `Import project (.tp)...`, which imports and mounts through `importProjectAsSession`.
- Disk-folder mounting would be a later provider behind the same namespace. Why not yet: `showDirectoryPicker` is Chromium-only and cannot be driven by Playwright; project mounts live in idb.
- Suites: e2e `explorer-mounts`, `explorer-mounts-edit`.

## Storage usage and reclaim
Files: `src/lib/storageUsage.js:357` (`scanStorage`), `src/lib/storageUsage.js:804` (`reclaimRow`), `src/lib/storageUsage.js:264` (`safeGet`), `src/components/menu/dialogs/StorageModal.svelte`, `src/lib/sharedLibrary.js:625` (`deletedLogEnabled`)
- `storageUsage.js` is a leaf. The app has one flat idb store, so the scan is `idbKeys()` plus prefix classification: `explorer:blob:*` splits by shelf (Library files / Hidden versions / recycle-bin membership via `deletedLog`), `session:*` by `payload.library` (scenes / projects).
- The scan never reads blobs: `item.size` mirrors `blob.size`. Why: reading them pulled 25 MB per file into memory to learn a number already in the index.
- Every idb read is bounded (`safeGet`). Why: `idb.js` settles only on the request's own onsuccess/onerror, so an aborted transaction leaves a promise pending forever. The real fix (settling on the transaction's onabort too) is still owed in `src/lib/idb.js`.
- Reclaim goes through each owning module's own deleter, never a raw `idbDelete`.
- `explorer:index`, `project:manifest` and any hash in `keepableHashes()` are refused by the leaf, with the reason rendered. The tick in the UI is a courtesy; `reclaimRow` is the rule.
- Selection reconciles against rows across a rescan, never against a clock.
- Three entry points: the header chip, the Explorer background menu, Settings > Explorer.
- `deletedLogEnabled` (local, default on) gates the Deleted log: a Bin|Log `tp-seg` toggle inside the Deleted view. The bin holds what it can restore; the log holds the record.
- Off hides the log and never clears it. Why: `manifest.deleted` replicates whole, so a local pref that pruned it would delete other people's record and strand restorable bytes.
- Suite: e2e `explorer-storage`.

## Who shared a file, and the download question
Files: `src/lib/shareDownload.js:97` (`sharerName`), `src/lib/shareDownload.js:46` (`cleanFileName`), `src/lib/shareDownload.js:12` (`ACTIVE`), `src/lib/assetShare.js:111` (`landBytes`), `src/lib/sessionVolumes.js:594` (`copySessionItems`), `src/components/editors/Explorer.svelte:3203` (`askInExplorer`)
- `shareDownload.js` is a leaf that imports nothing.
- A Library record whose bytes came from another participant keeps a local `sharedBy {id, name}`: the peer the bytes actually came from. It is stamped in `assetShare.landBytes` from the transport sender, never from the row's `owner`. Why: `owner` is only what the shared index claims, and any participant can write it.
- `sessionVolumes.copySessionItems` stamps the host. A Duplicate carries the stamp (an unstamped peer row copies as an unnamed stamp).
- `sharedBy` is never in the shared index (rows are built field by field).
- `owner` could not hold this: every unshare clears `owner`, and `wasShared` is also set on our own file.
- The Explorer shows "shared here by <name>" on the card and the list row, and "Shared here by <name>" in the item menu. `sharerName(item, roster, myId)` returns the roster's current name for the stamp's peer, else the stamp's name, else `peer <id4>`; never the reader's own name; cleaned and capped at 40.
- A row with no bytes here yet names nobody ("another participant").
- Downloading such a file whose cleaned name ends in a type on `ACTIVE` (the one list) asks in the Explorer's own strip (`askInExplorer`; `focusNo` starts the keyboard on Cancel), once per `<id>:<hash>` per page. A selection saved as one .zip asks one question. Your own files never ask.
- A record stored as text under another kind's name reads "kept as text" and downloads with `.txt` added (`keptAsText`, decided from the record so the row and the download agree).
- Every name handed to the browser goes through `cleanFileName`: separators and `:` become `_`; control, direction and zero-width characters are removed; no trailing dots or spaces; 120 characters, keeping the extension.
- AI: `files` list rows carry `sharedBy` (the same name, a read). The download question stays the person's, in the tab.
- Test trap: the browser cleans a suggested file name itself, so assert the anchor's `download` value too.
- Suites: vitest `shareDownload`, e2e `share-download` (two peers).

## SVG items (pointer)
- A library record is kind `svg` only while its bytes are the sanitiser's output; never import `svgItem` from `explorer.js`. See src/lib/svg/CLAUDE.md, 'SVG allow-list sanitiser'.

## Explorer view: mode, columns, sort
Files: `src/lib/explorerView.js:34` (`LIBRARY_COLUMNS`), `src/lib/explorerView.js:489` (`sortEntries`), `src/lib/explorerView.js:168` (`explorerColumns`), `src/components/editors/Explorer.svelte:2199` (`gridEntries`)
- `explorerView.js` is a leaf (stores and arithmetic) that imports nothing from the Explorer. It covers thumbnails or a sortable list, plus the bin's grouping.
- The column model is data (`LIBRARY_COLUMNS` / `DELETED_COLUMNS`, `columnsFor`) and `sortEntries` is a pure comparator, so both are testable with no browser (the `transferLedger` / `hudArrange` shape).
- Everything here is local: a view mode is a fact about this screen, so it never replicates, saves or undoes.
- The mode is global; columns and sort are per view. Why global: one segmented control in the header must not appear to do nothing when you walk into another folder.
- Columns cannot be shared between views. The bin owns two the library has no value for (deleted by, deleted at). A bin row has no size (the log records what a file was, not how big, and after a purge the number can never be derived) and its "added" date is its deleted date.
- `explorerColumns` stores the visible keys, so a column added later shows by default and is not suppressed by every saved set.
- Sort rule 1: folders first whatever the sort. Why: a folder is a place, a file is a thing; interleaving by size makes a tree unnavigable.
- Sort rule 2: a tie falls back to name then id, independent of direction. Why: `Array.sort` is stable, so an unbroken tie keeps whatever order the derivation produced, which two peers looking at one project cannot agree on.
- The sort is applied in `gridEntries`, the one array that Shift-ranges, the arrow keys, Ctrl+A/I and the marquee all read their order from. Why: sorting only where rows are drawn leaves a Shift-range picking cards from two rows away. Thumbnails mode keeps its existing order.
- The list rows live in `Explorer.svelte`, deliberately not a component. Why: a card and a row share nine handlers, six helpers and the inline-rename snippet; a component would need thirty props and the two would drift. Every row interaction is the function the card calls.
- The list is a `<table>`, so the head and every row agree on their widths.
- Plan: cloud `plans/core/roadmap-22-shared-library-sessions.md` section 10.
- Suites: e2e `explorer-views`, `explorer-columns`.

## Explorer bin grouping and the segmented control
Files: `src/lib/explorerView.js:516` (`groupByDeleter`), `src/styles/ui.utilities.css:85` (`tp-seg`)
- `groupByDeleter` renders as collapsible sections, not navigable folders. Why: a bin is read by comparing who threw what away, and a folder you must walk into and out of makes that harder. Nothing is minted (the cards' own no-CRUD rule).
- "Deleted by me" comes first. An unattributed row (empty peer id) gets its own section and sorts last.
- `tp-seg` / `tp-seg-btn` in `ui.utilities.css` are the app's shared segmented control. ToolboxWindow's `.tbx-seg` is styled by the shell it lives in and cannot be reused.
- The armed half is driven by `aria-pressed`, so the styling and the accessibility tree cannot disagree.

## Explorer list header: widths, order, resize
Files: `src/lib/explorerView.js:284` (`explorerColumnWidths`), `src/lib/explorerView.js:296` (`explorerColumnOrder`), `src/lib/explorerView.js:312` (`orderColumns`), `src/lib/explorerView.js:407` (`toggleColumn`)
- `explorerColumnWidths` and `explorerColumnOrder` are both local and both per view. Why: a width keyed by column name is meaningless across two different column sets.
- Order is a key array, and an unmentioned column keeps its own index (append, not hide: the same rule as the visible set, and what decides the fate of a column added in a later release).
- `orderColumns` pins the name column first, by decision. Why: the name cell is also the row's drag handle, its inline-rename target and where its status dot lives, so it is the row's identity and not one of its facts.
- `toggleColumn`'s canonical re-sort is only about membership; `orderColumns` decides what is drawn.
- Keep the trailing auto-width spacer cell. Why: `table-layout: fixed` shares any surplus across every column that declares a width, so a drag is silently undone the moment it leaves room over (without the spacer a 72px column rendered 129px and its neighbour moved).
- The table's `min-width` is the column sum, which is what makes `.ex-list` (never the page) scroll sideways.
- Body cells carry `data-col`, so a reader can skip the spacer by construction.
- A header press sorts; a press that travels reorders (one control, two gestures, the rule the mesh and UV editors keep). The click that ends a drag is suppressed.
- Reorder is a pointer gesture, not HTML5 DnD. Why: the Explorer already uses DnD for cards, and a header dragstart would look like one to every drop target.
- The resize grip is 7px on the boundary. Double-click forgets the width and does not store the default, so a later default change still reaches it.
- The header menu shows "Reset widths and order" only when there is something to reset.

## Delete goes through the bin
Files: `src/lib/sharedLibrary.js:1218` (`deleteItemsToBin`), `src/lib/sharedLibrary.js:1257` (`deleteFolderToBin`), `src/lib/sharedLibrary.js:1131` (`deleteSharedItem`)
- Delete has one path, the bin's: `deleteItemsToBin` / `deleteFolderToBin` write a log row per file and per folder, the tombstone and the applied mark in one publish. Why: a delete with no tombstone and no log row lets a peer on `shareNewFiles: always` claim the rows as `mine` and republish, so the folder comes back.
- `explorer.deleteFolder` (the destroyer) is for `clearLibrary`-class callers only. `removeFolderRecords` is the records-only half for a bin move and a peer's applier.
- Log wire shape: every row carries `folderId` (parent at deletion time; absent = an old row) and `path` (ancestor names, display fallback when the folder is gone from library and log). A folder row is `hash: 'folder:' + id, kind: 'folder'` (the `'prefab:'` precedent), its `folderId` is its parent. Same key, cap and latest-wins array; nothing else on the wire.
- `patchRecord` writes `explorerItems` only: patch first, then hide (`deleteSharedItem` and the applier). Why: hide-then-patch is a silent no-op that leaves the hidden copy marked `peer`.
- `deleteSharedItem` calls `noteApplied` for its own hash; it does not wait for a sweep.
- Known and left: `localOnly` rows travel in `manifest.deleted`, so a local file's name reaches peers on deletion (a private log would strand this machine's bin when a peer's document wins). Hidden old versions of a deleted-for-everyone scene stay on the shelf.
- Suite `deleted-folders` (two peers): with `always` armed on the peer, 3.5 s after a folder delete the deleter has no folder, no visible file, an empty index and nothing being pulled.

## The bin is a tree
Files: `src/lib/sharedLibrary.js:1474` (`buildDeletedTree`), `src/lib/sharedLibrary.js:1625` (`partitionDeleted`), `src/lib/sharedLibrary.js:1373` (`clearDeletedRecords`), `src/lib/explorerView.js`, `src/components/editors/Explorer.svelte`
- `buildDeletedTree` is pure and takes `$explorerFolders` as an argument (the get()-registers-nothing rule).
- A node is a deleted folder (a log row: restorable, may be empty) or a ghost (still in the Library but deleted rows point at it: a place, not restorable).
- Resolution: log row -> live folder -> unresolvable; an unresolvable ancestor ends the chain at the root.
- `activeFolder` is `'deleted:<id>'` inside the tree; cards are `deletedfolder:<id>`. `'deletedlog'` is an alias: it turns `explorerBinShowSpent` on and lands in `'deleted'`. Why: the log is a view flag; a navigable log would need a parallel `deletedlog:<id>` namespace.
- Local prefs: `explorerBinLayout` (tree | plain), `explorerBinShowSpent`. No Bin|Log strip: `#deleted-log-toggle` sits at the right end of the breadcrumb and is also a checked menu entry (so a hidden breadcrumb hides no way in). "Plain list without folders" is a checked toggle beside "Show cleaned-up files".
- `DELETED_COLUMNS` has `location`. `explorer:columnsSeen` makes a column added later show by default (visible keys cannot tell "added later" from "hidden on purpose").
- `partitionDeleted`: a folder row is in the bin when a held item is under it or it has no item rows at all. Why: without the second clause empty-on-load leaves a bin of empty folders every start.
- "Clear the log" runs `clearDeletedRecords`: only rows spent here go (item rows with no bytes on either shelf, folder rows whose files are all gone). `emptyDeletedLog` is the destructive "Empty Deleted".
- `purgeDeletedFolder` reclaims bytes under a node and drops only folder rows with no item rows. Why: a folder that held something keeps its row so its files can be listed.
- Wording: spent rows read "Cleaned up on this device" (the record is this machine's). The share-ask box reads "Apply to all my files, now and from now on" (`always` reaches files still local too).

## Restoring from the bin
Files: `src/lib/sharedLibrary.js:1715` (`ensureRestoreTarget`), `src/lib/sharedLibrary.js:1875` (`restoreDeletedFolder`)
- Restore puts things back where they were (`ensureRestoreTarget`): use the live folder; else recreate the log's folder rows upward under the same ids, `mine` unless `localOnly`, rows consumed, tombstones lifted; else the root. Why same ids: network identity, every peer's `folderId` resolves with no remapping.
- A `localOnly` row restores local, never `mine`. Why: that shared a private deletion.
- `restoreDeletedFolder` takes the node, its folder rows and every held item under it. Spent rows stay in the log, pointing at the now-live folders (shown under ghosts).
- Drag restore: a bin item or a real deleted folder node dropped on a Library folder card, a tree folder row or the Library root restores there (`restoreDeletedItem(hash, {into})` / `restoreDeletedFolder(id, {into})`). A ghost is not draggable.

## Peer side of a delete or restore
Files: `src/lib/sharedLibrary.js:2016` (`applySharedIndex`)
- Rule 1b: a live row for a hash we hold hidden with `share: 'no'` whose deletion is in `appliedDeletes` is a restore: un-hide, then the ordinary adoption. All three conditions are needed. Why: a hidden old scene version must not surface because a peer shared the same bytes.
- Rule 2: folder rows apply after the item rows of the same document (`appliedDeletes` key `'folder:' + id`). Nothing visible left in the subtree: the folder records go (no blob touched, hidden items keep `folderId`). Something left (a local file the deleter could not see): the folder stays, marked `share: 'no', wasShared: true`.
- The `always` sweep skips such a folder and `projection()`'s ancestor cascade stops at it. Why: carrying it as an ancestor republishes it with a fresh stamp that beats the tombstone. `shareFolder` and a restore into it lift the mark.

## Library first contact and the share ask
Files: `src/lib/sharedLibrary.js:512` (`shareNewFiles`), `src/lib/sharedLibrary.js:997` (`resolveShareAsk`)
- Auto-download runs on connect: `manifestInUse` counts the whole document including tombstones; the peer-rise edge pulls unconditionally; `requestAsset` records only an ask that actually left. It holds behind `pendingConnectDecision` (see rooms.md, "The connect decision").
- `shareNewFiles: 'ask'|'always'|'never'` (default `ask`) supersedes `autoShareAll`; `always` is the old on, and the migration reads the old key.
- The ask is a store (`pendingShareAsk` + `resolveShareAsk`), rendered by Explorer as a second `#explorer-confirm`-style strip with the File-settings deep link. Why: a callback is null exactly when the Explorer is closed.
- Keep-local writes nothing (never the `'no'` veto). Scenes never arm the strip (`manifest.scenes` + consent own them). The connect batch asks the host too.
- The offer toast keeps only the unsaved-scene warning and missing-files-when-autoDownload-off.

## File preview: the walk and its sibling list
Files: `src/lib/filePreview.js:99` (`previewWalk`), `src/components/editors/FilePreviewWindow.svelte`, `src/components/editors/Explorer.svelte:90`
- The window previews an image, audio, 3D or a folder, with arrows walking the folder the Explorer shows. The leaf holds the walk (`previewWalk` / `stepPreview` / `previewPosition` / `previewFaceOf`) and the overlay prefs; the window is chrome.
- The sibling list is published, not derived: Explorer publishes `previewSiblings` off `gridEntries` (the one array the grid is built from). Why: order depends on filters, search, view mode and sort; a second derivation drifts.
- The walk holds folders plus previewable files and clamps at the ends (a wrapping arrow looks dead). A text file or `.tpscene` has no face, so stepping skips it.
- Enter walks the Explorer into a folder, Backspace back out; wait for the republish, never a fixed delay (an 80 ms guess read empty and closed the window).
- Identifiers stay: store `imagePreviewTarget`, DOM id `#image-preview-window` (four suites and every caller). Only the component file was renamed.

## File preview: windows, opacity, passthrough
Files: `src/lib/fileWindows.js:46` (`previewWindows`), `src/components/editors/FilePreviewWindow.svelte`
- `previewWindows` is the truth; `imagePreviewTarget` is a settable custom store over the newest entry. `previewMultiWindow` (local, off) decides whether a second open replaces or adds.
- The same source raises, never duplicates (`previewRaise`); a new window cascades (else all land on one saved rect).
- The first window keeps the DOM id and the `imagePreviewWin` dragWindow key; the rest are `-<n>` and `:<n>`; each carries `data-preview-id`.
- Passthrough stands the panel down, not the body; the header, settings pane and resize grip opt back in (a click-through header cannot be closed).
- `previewOpacity` and `previewPassthrough` are separate settings.
- Opacity goes on the content, with panel and body backgrounds transparent, so header and cog keep their strength (see the ancestor-opacity gotcha). It is locked for sounds and folders, disabled with the reason.
- The cog overlays the body (absolute); `input.tp-check` throughout.
- Header order: walk / filename / zoom / cog / close; walk anchored left, its counter must not move; the zoom trio sheds first. Panning survives a zoom-out. See the header-overflow and stranding gotchas.
- "Typing" means a text input, textarea or contenteditable only; a range, checkbox or button must not silence the window's shortcuts. Exception: a focused range owns the arrows.

## File preview: the 3D face
Files: `src/components/editors/ModelPreview.svelte`, `src/components/editors/ModelPreviewWindow.svelte`
- A library object double-clicks into the preview window. `ModelPreviewWindow` remains for the prefab shelf only (a prefab is not a library file and has no folder walk).
- `previewShowStats` shows tris/verts/meshes; `previewAutoRotate` drives `autoSpin` and is the default a preview seeds from; live state is per window (`spinning`). The cog still reaches the open window.
- `previewSuspended` also stands down the Properties inline preview for an object shown here (two contexts on one asset hang).
- A press that does not travel (4 px slop) toggles the turntable; one that travels rotates. A drag only pauses the spin; it resumes on release.
- Navigation: left orbits, middle or Shift+left pans (scaled by distance), wheel dollies (clamped), double-click goes home. The drag is pointer-captured, no inertia.
- The corner row holds one reading: mesh facts when statistics are on, else the gesture line (statistics default off), and the gesture line persists. Both sit at the very bottom under the animation transport, and both, like the transport, stand down below full opacity.

## File preview: audio and animation transports
Files: `src/components/editors/AudioPlayer.svelte`, `src/components/editors/AnimationPlayer.svelte`, `src/lib/filePreview.js`
- `AudioPlayer.svelte` is an `<audio>` element, not a Web Audio graph (an `AudioBufferSourceNode` must decode the whole file to know its length). Slim and wide at any window height. It is a component because Properties uses it too. `routeOutput` is the named seam for the `sfx` bus.
- Space plays through a direct capture listener (panel chrome swallows delegated handlers).
- `parseObjectFile` keeps glTF clips by hanging them on the object, as FBXLoader does. Why: it is the one parse path for the Explorer, thumbnails and previews.
- The mixer lives in `ModelPreview` beside its render loop; `AnimationPlayer.svelte` is presentation with three callbacks out. Prefs and helpers: `previewAutoPlay`, `previewFps`, `frameCount`, `frameAt`.
- Pause is `action.paused`, never "stop updating the mixer" (that jumps the pose on resume).
- Frames are derived from the animation editor's `animationFps` (clips are keyed in seconds) and the UI names the rate. Stepping wraps.
- Share the transport stylesheet (`tp-tr-*` in `ui.utilities.css`); never copy it.
- A step pauses the animation transport but not the audio one (holding "." is fast-forward). Nothing plays backwards.
- Keys: Space plays; `,` / `.` step (a frame, or a second); `R` this window's turntable; `I` shared statistics; audio adds up/down for five seconds (deliberately not volume), Home/End, 0-9, M/L.

## Save as, and what a prefab is made of
Files: `src/lib/saveAs.js:55` (`SAVE_AS_FORMATS`), `src/lib/sessions.js:422` (`buildSelectionPayload`), `src/lib/fileHandler.svelte.js:329` (`gltfBytesFor`), `src/lib/prefabs.js:182` (`buildPrefabElement`)
- A prefab record may carry a `format` and the file's own `bytes`; the ObjectLoader snapshot is the default. Why: the no-conversion rule (3D objects placed in their existing format, .tpscene as .tpscene).
- The bytes ride beside the snapshot, never instead. Why: thumbnail, Properties 3D preview, facts block, VR sleeve, drop-at-the-cursor and undo all read `element`. `instantiatePrefab` stays synchronous for every format.
- `SAVE_AS_FORMATS` is the catalog as data; the object menu's "Save as" submenu renders from it. Each tooltip says what the format keeps and what it drops.
- `sessions.buildSelectionPayload` is the .tpscene of a subtree: objects, their clips, flow graphs, shader graphs, and joints with both ends in the set. Not the world (sky, look, gravity, music, HUD, game).
- Keep it separate from `buildSessionPayload`. Why: that is the hot path for "has this scene changed" (sceneSignature); an `only` flag there risks a wrong verdict.
- `fileHandler.gltfBytesFor` is the export ritual returned as bytes.
- A .tpscene prefab's documents follow the objects asynchronously, keyed by the parse's uuid map; hence `keepUuids` on `buildPrefabElement` (three's `clone()` mints new uuids).

## Window chrome: header order and z band
Files: `src/lib/windowFocus.js:2`, `src/lib/windowTabs.js:244` (`groupFloor`)
- The Explorer header reads filter -> view -> transfers (the first two change what the grid shows).
- Every floating header (Explorer, preview, object list) sheds expendable pieces on a measured width and keeps the way out.
- `windowFocus` spends its five-slot z band (40..44, under the hud at 45) on the top of the stack, not clamping: recent windows stay strictly ordered, deep ones share.
- `windowTabs.groupFloor` takes the worst case across a group's members.

## Explorer, prefabs and asset share
Files: `src/lib/explorer.js`, `src/lib/prefabs.js:27`, `src/lib/explorerDrop.js:45`, `src/lib/assetShare.js:336`, `src/components/editors/ModelPreview.svelte`, `src/components/editors/ModelPreviewWindow.svelte`
- `prefabs` is a local IndexedDB library.
- `explorer` is the local asset library: an IndexedDB index plus per-item blobs, content hashes and thumbnails. `explorerDrop` handles drag-out placement and texturing.
- `assetShare`: `assetfile` / `getasset` push and pull by hash, landing in the 'Shared' folder.
- `ModelPreview` / `ModelPreviewWindow` are a standalone three.js preview canvas and popup behind the `enable3dPreview` setting (`src/stores/appStore.js:511`).

## Explorer packs
Files: `src/lib/packs.js:33` (`PACKS_BASE`), `:448` (`createPack`), `:480` (`addToPack`), `:129` (`renamePack`), `:257` (`loadPackItems`), `:40` (`openPackItems`), `:338` (`packByName`), `PACKS.md`
- Packs are `libraryList` defaults plus `manifest.json` .zip imports, normalized. The library is local: only placed objects replicate. `PACKS_BASE` is the off-bundle CDN const. `PACKS.md` is the committed format.
- A user-made pack (`createPack` / `addToPack` / `removeFromPack`) is an "imported" pack with no zip behind it: same record, same shelf, same menu. Do not add a fourth pack kind. It starts empty and grows by drag.
- The name is the identity (`packByName`, itemCache, the installed-list dedupe, the thumb-cache prefix, `activeFolder`'s `pack:<name>`). So `renamePack` writes only the title, and `createPack` mints a `user-<slug>` name that cannot collide (the typed name is the title).
- A pack item is a reference to a library record, as an imported pack's are: nothing is copied and no bytes move.
- A duplicate id is refused. A dropped folder means its whole subtree. A default pack refuses adds. Why: its contents live on a CDN this machine does not own.
- `addToPack` re-runs `loadPackItems` when the pack being filled is the one on screen. Why: `openPackItems` is a separate store from the registry, and without the reload the grid does not grow until you navigate away.

## Explorer item download and pack rename
Files: `src/lib/packs.js:129` (`renamePack`), `src/lib/packs.js:111` (`packTitles`)
- An Explorer item's menu has Download for every library kind (`Download (.tpscene)` for a scene), through fileHandler's anchor + objectURL path. It is excluded for pack-view cards. Why: they have no stored blob.
- A pack card in the Packs grid routes to the pack menu. Why: item CRUD on it would act on an id that does not exist.
- `packs.renamePack` writes the display title only. `name` is the identity for packByName / itemCache / the installed-list dedupe / the thumb-cache prefix / `activeFolder`'s `pack:<name>` / the default-row shadowing, so never rename it.
- The title goes through a local `packTitles` override map applied in `loadPacks`. Why: a default pack's title is rebuilt from the index on every load, so an in-list edit would silently revert on reload.
- A library folder beside a pack row (for example Audio Essentials) always renamed; a "cannot rename" report there means the pack row.
- Scene assets are found by kind, not by folder: see src/lib/guidance/game.md, "Scene assets and travel between scenes".
- Suite: `scene-folders`.

## Session zip and .tpscene
Files: `src/lib/sessions.js:993` (`exportSessionZip`), `src/lib/sessions.js:1103` (`restoreLibraryBlobs`), `src/lib/autosave.js`, `src/lib/idb.js`
- `sessions` does .zip export/import bundling scene assets via fflate. The same bundle is the first-class `.tpscene` format: `exportSessionZip` takes `{assets, packs, flow}` include-opts and adds a `packs/` section; `fileHandler` saves and loads it. Sidebar Files = [GLTF | Scene | cog].
- Never put a Blob through `JSON.stringify(payload)`. Why: a project's `library.items[].blob` stringifies to `{}`, so every download of a project entry silently arrived with its files gone. The blobs are real zip entries under `library/` and `session.json` carries an index.
- `restoreLibraryBlobs` is the read half and must stay wired into both `readSessionZip` and `importSessionZip`.
- Downloads from the manager are `.tpscene` (the format this app reopens); `.json` is kept. There is deliberately no `.tp` from here. Why: that is projectFile's format, written from the live stores, and a second writer of one format is what that file's own comments warn against.
- `autosave` + `idb` are the local persistence leaves. Workspace layout rides the saved payload (see src/lib/guidance/editor-ui.md, "Workspace and edit-session resume").

## Session manager as a file browser
Files: `src/lib/sessions.js:1275` (`sessionLibraryTree`), `src/lib/sessions.js:1331` (`importSessionFiles`), `src/lib/sessions.js:1239` (`sessionFileList`), `src/lib/sessions.js:422` (`buildSelectionPayload`), `src/lib/sessions.js:156` (`viewportThumbnail`), `src/lib/sessions.js:595` (`restoreSessionLibrary`)
- `sessionLibraryTree` lays out the saved `library.folders` as indented rows (the structure was always saved, just not drawn).
- `importSessionFiles` brings chosen files and whole folders into the current library, merging by path. `restoreSessionLibrary` recreates saved ids instead. Why the difference: restore puts a library back; taking two files out of somebody's project is a merge into a library that already exists.
- `buildSelectionPayload` builds a .tpscene of a subtree (see saveAs).
- `sessionFileList` / `sessionFilePayload`: the manager's picker has two levels: the files in a saved entry, then the objects inside whichever is a scene. A scene-only entry lists the one file it is, not an empty list. A texture is offered but refuses with the reason.
- Saved library rows carry their `thumbnail` (copy it; it is on the record).
- `viewportThumbnail` is the primary picture path: a fresh frame on the live renderer, read from its canvas. The offscreen render is kept as the VR fallback. See the thumbnail gotcha for why.

## Replace a model from a file
Files: `src/lib/modelReplace.js:250` (`installVersion`), `src/lib/modelReplace.js:56` (`MODEL_BOUND`), `src/lib/modelClips.js:36` (`clipKeepPlan`), `src/lib/modelSanity.js:53` (`sanityIssues`), `src/lib/modelDrop.js:9` (auto-match on `extras.theprototype.uuid`)
- `lib/modelReplace.js` is lazy. Its order: parse, then the keep plans, then the sanity check (`modelSanity`), then `installVersion` swaps the tree at the live uuid, then one `modelreplace` history entry holding both versions.
- Undo, redo and the replace itself all share `installVersion`.
- Embedded clips kept by bone name are written into the new GLB's bytes (`modelClips.clipKeepPlan` + `glbEdit`, .glb only).
- `.tpanim` refs stay refs (`clipRefKeepPlan`), belong to the version (a dropped one returns with the undo), and never reach the bytes.
- `liveClips` reads `record.embedded`, not `record.actions`. Why: `record.actions` also holds the asset actions.
- `MODEL_BOUND` is the userData that belongs to the file; everything else stays with the object.
- Wire: `delete {replacing: true}`, then `objectfile` (animated) or `sendObjects` (static).
- `modelDrop.js`: a file carrying `extras.theprototype.uuid` (the app's own Edit in Blender export) asks "Update <name>?" wherever it is dropped; a drop on the selected object asks Replace / Add.
- Suites: vitest `modelReplace`; e2e `model-replace`.

## A mount save clears dirty only if nothing moved underneath
Files: `src/lib/mountedVolumes.js:605` (save, `rev` check), `src/lib/mountedVolumes.js:431` (`rev` bump)
- Volumes carry a `rev`; the save captures it and clears `dirty` only when it is unchanged (the held-body `lastWritten` rule). Why: a save is several awaits long, so an edit made during it is not in the bytes written.

## A gate must not disable the gesture that undoes its own state
Files: `src/components/editors/FilePreviewWindow.svelte:476` (image pan)
- Do not gate image panning on `zoom > 1`. Why: pan to a corner, zoom out, and the only gesture that recentres is off. In general, if the excluded state is reachable from a permitted one, the gate must survive the trip.

## Frame to seconds to frame is not the identity
Files: `src/lib/filePreview.js:291` (`frameAt`)
- `frameAt` floors with a `1e-6` epsilon. Why: `n / fps` then `t * fps` loses a frame (`123 / 30` is 4.1, `4.1 * 30` is 122.99999999999999), which wedges a stepper that computes its successor from the readout.
- A fixture shorter than the first failing case proves nothing: 60 frames end before index 123.

## Scene thumbnails come from the live renderer
Files: `src/lib/sessions.js:156` (`viewportThumbnail`), `src/lib/sessions.js:185` (`renderSceneThumbnail`)
- `viewportThumbnail` is primary: a fresh frame on the live renderer, read from its canvas (works without `preserveDrawingBuffer` because the render is fresh), as the cloud room thumbnails do.
- `renderSceneThumbnail` is the VR fallback only. Why: it needs a second WebGL context (capped) and `new ObjectLoader().parse(group.toJSON())` throws on e.g. a `WireframeGeometry` (as `editOverlays` adds); the catch returns `null` and the card silently shows a generic icon.

## A drag payload can carry more than the drop reads
Files: `src/components/editors/Explorer.svelte:6180` (`dragPayloadFor`), `src/components/editors/Explorer.svelte:3739` (`dropInto`)
- `dropInto` moves the payload's `items`, not only `payload.id`. Why: `dragPayloadFor` attaches the multi-selection as `items`. When a payload grows a field, grep its other consumers.

## A class with no CSS can be load-bearing
Files: `src/components/editors/Explorer.svelte:7383` (card markers), `src/components/editors/Explorer.svelte:6832` (`gridBackgroundClick`)
- `.explorer-card` / `.explorer-folder-card` match no stylesheet; three `#explorer-grid` handlers use `closest('.explorer-card, …')` to tell card from background. A new way to draw an item carries them. Why: a bare `<tr>` was selected then deselected by `gridBackgroundClick`, started a marquee and got the background menu.
- Grep a class before calling it decoration.

## An owner stamp can be empty
Files: `src/lib/sharedLibrary.js:155` (`meAsOwner`), `src/components/editors/Explorer.svelte:754`
- An unattributed row is its own case: not mine, not theirs. Why: `meAsOwner` stamps `peer.id`, empty before the mesh assigns one, and the `'peer ' + id.slice(0,4)` fallback rendered "Deleted by peer".

## Progress percentages are batch-scoped
Files: `src/lib/transferLedger.js`
- Aggregate over the current batch, not every ledger row. Why: else item fifty reads 50/51 before a byte moves.

## A name-based migration must be writer-only
Files: `src/lib/levels.js:454` (`foldSceneVersions`), `src/lib/projectManifest.js:584` (`adoptSceneVersions`)
- Fold or adopt duplicate scene cards by name only on the writer. Why: a matching filename proves nothing across two machines.
- Adopting on a joiner files its unrelated `Arena.tpscene` into the host's history and broadcasts it. Folding on a joiner hides the only copy it holds (measured: zero cards left). Local data may never disappear because a remote document reused a name.

## A gate on bytes must also gate what the document claims
Files: `src/lib/projectFile.js:184`
- When the `.tp` "scene version history" switch leaves old versions' bytes out, trim the embedded manifest too. Why: otherwise every row the recipient opens says "Not held", a dead pointer.

## addItemFromBytes time-boxes its thumbnail
Files: `src/lib/explorer.js:901` (`addItemFromBytes`)
- The decorative thumbnail is a Promise.race of 4 s. Why: a wedged GLB parse silently blocked storing shared bytes.
