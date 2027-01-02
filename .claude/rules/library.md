---
paths:
  - "src/lib/sharedLibrary.js"
  - "src/lib/projectManifest.js"
  - "src/lib/projectFile.js"
  - "src/lib/assetShare.js"
  - "src/lib/transferLedger.js"
  - "src/components/editors/TransferLog.svelte"
  - "src/lib/shareDownload.js"
  - "src/lib/mountedVolumes.js"
  - "src/lib/sessionVolumes.js"
  - "src/lib/storageUsage.js"
  - "src/components/menu/dialogs/StorageModal.svelte"
  - "src/lib/sessions.js"
---
# Library: rules

The shared library (what replicates and who writes it), asset transfers, mounted project volumes, storage reclaim and saved-session files. The bin and the Explorer UI are in `explorer.md`.

## What replicates
- **Publish only the shared subset, and omit `folders` / `items` when empty.** A private file name must never leave the machine, and the manifest replicates whole on every edit. (`projectManifest.js`: `publishSharedIndex`)
- **Keep the share flag on the local record, never in the document.** `share` is `mine|peer|no` and absent means local; `imported` is provenance and is orthogonal to it. (`sharedLibrary.js`)
- **Adopt a shared folder under its exact id; remap ids only on a `.tp` import.** A shared folder id is network identity, so every peer's `folderId` resolves with no remapping, while an imported file must not collide with the library it lands in. (`projectFile.js`: `remapSharedIndex`)
- **Sharing a folder publishes its ancestors. Do not clamp to the root instead.** Clamping makes a shared folder look empty on peers (its contents arrive one level up). (`sharedLibrary.js`: `projection`)
- **Raise `PROJECT_FORMAT` when the manifest gains keys.** An older reader spreads unknown keys through and republishes folder ids its own import remapped away. (`projectFile.js`)
- **When a `.tp` export leaves out old scene versions' bytes, trim the embedded manifest too.** Otherwise every such row opens as "Not held", a dead pointer. (`projectFile.js`)

## Shared index: writers, tombstones, stamps
- **One writer per row: whoever holds the file.** The index is a latest-wins whole document with several authors, so a publish carries every foreign row verbatim and re-publishes when a row of ours is missing; it can never delete somebody else's file. (`publishSharedIndex`)
- **Keep `publishSharedIndex` idempotent on content, with a stable `at` for an unchanged row.** That is what ends a re-publish storm between peers; the debounce is only batching.
- **Keep tombstones (`manifest.removed`) and lift one on restore or re-share.** Without them the publisher reconcile resurrects anyone's removal forever; a restore that leaves the tombstone has its row filtered straight out. A row with a newer stamp spends its tombstone, so there is no lifetime policy to add.
- **Treat `unshareAuthority` and every bin or log pref as local.** The wire enforces nothing either way. A local pref must only hide `manifest.deleted`, never prune it: the log replicates whole, so pruning deletes other people's record and strands restorable bytes. (`sharedLibrary.js`: `deletedLogEnabled`)
- **Stamp `sharedBy` from the transport sender, never from the row's `owner`, and never put it in the index.** `owner` is only what the document claims and any participant can write it; it is also cleared by every unshare. (`assetShare.js`: `landBytes`; suites `shareDownload` unit, `share-download` e2e)
- **Handle an empty owner id as its own case: not mine, not theirs.** `meAsOwner` stamps `peer.id`, which is empty before the mesh assigns one, and a name fallback renders "Deleted by peer". (`sharedLibrary.js`)
- **Fold or adopt scene cards by name only on the writer.** A matching file name proves nothing across two machines: on a joiner it files an unrelated scene into the host's history or hides the only copy held. (`levels.js`: `foldSceneVersions`; `projectManifest.js`: `adoptSceneVersions`)
- **Keep the share ask a store, not a callback.** A callback is null exactly when the Explorer is closed. Keep-local writes nothing (never the `'no'` veto), and scenes never arm it. (`sharedLibrary.js`: `pendingShareAsk`, `resolveShareAsk`)
- **Hold auto-download behind `pendingConnectDecision`.** Nothing is pulled before the person has answered the connect question.

## Bytes and transfers
- **Keep the chunk protocol (`assetstart` / `assetchunk`).** It is not for throughput: it gives per-file progress and an integrity check on reassembly, so a truncated file is never stored and served on. Changes must keep backpressure on `bufferedAmount`, reaping of stalled transfers, and ordering. (`assetShare.js`)
- **Cap the sender's outgoing bytes, never the number of requests.** A request cap lets a few dead hashes starve every real download behind them; `assetmissing` is the negative reply. (`assetShare.js`)
- **Keep the thumbnail in `addItemFromBytes` time-boxed.** It is decorative, and a wedged model parse otherwise silently blocks storing shared bytes. (`explorer.js`)
- **Keep `transferLedger.js` a leaf, and aggregate over the current batch.** Counting every ledger row makes the fiftieth download read 98% before a byte moves; `byBytes` says which kind of percentage it is. Offline must not look like an error. (`indicatorState`)
- **Pass every file name handed to the browser through `cleanFileName`.** Peer-supplied names can carry separators, control and direction characters. In tests assert the anchor's `download` value, because the browser cleans a suggested name itself. (`shareDownload.js`, a leaf with no imports)
- **Ask before downloading a peer's file whose type is on `ACTIVE`, and keep that the only list.** Your own files never ask; the question stays with the person, not the AI. (`shareDownload.js`)

## Mounted volumes
- **`explorer.js` must never import `mountedVolumes.js`.** Volumes live outside `explorerItems` by construction, so `publishSharedIndex`, hash lookup and prefab refs keep their invariants and nothing mounted is ever shared. (suites `explorer-mounts`, `explorer-mounts-edit`)
- **Thread the `vol:<id>[:<folderId>]` namespace through the one derived scope in `Explorer.svelte`.** Scattered prefix checks drift apart.
- **Clear `dirty` after a save only when `rev` is unchanged.** A save is several awaits long, so an edit made during it is not in the bytes written. (`mountedVolumes.js`: `saveVolume`)
- **Open a mounted scene with no name suffix.** The name is the key a later save files under. (`fileHandler.svelte.js`: `openScenePayload`)

## Storage reclaim
- **The scan never reads blobs.** `item.size` mirrors `blob.size`; reading pulls up to 25 MB per file into memory for a number already in the index. (`storageUsage.js`: `scanStorage`)
- **Bound every idb read in the scan.** A misbehaving store must yield an unmeasured row, not a hung panel. (`safeGet`)
- **Reclaim through each owning module's own deleter, and enforce refusals in `reclaimRow`.** `explorer:index`, `project:manifest` and any hash in `keepableHashes()` are structure; the UI tick is only a courtesy. (suite `explorer-storage`)

## Saved-session files
- **Never put a Blob through `JSON.stringify`.** `library.items[].blob` stringifies to `{}`, so a project download silently loses its files. Blobs are zip entries under `library/`, and `restoreLibraryBlobs` must stay wired into both `readSessionZip` and `importSessionZip`. (`sessions.js`)
- **Do not write `.tp` from the session manager.** That format belongs to `projectFile.js`, written from the live stores; a second writer of one format drifts.
- **`importSessionFiles` merges by path; `restoreSessionLibrary` recreates saved ids.** Restore puts a library back; taking files out of a saved project is a merge into a library that already exists.
- **Take scene thumbnails from the live renderer.** `renderSceneThumbnail` is the VR fallback only: it needs a second WebGL context and its clone throws on helper geometry, which silently yields a generic icon. (`sessions.js`: `viewportThumbnail`)
