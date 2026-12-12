---
paths:
  - "src/lib/peerScenes.js"
  - "src/lib/sessions.js"
  - "src/lib/levels.js"
  - "src/lib/projectManifest.js"
  - "src/lib/sceneOpenGuard.js"
  - "src/lib/scenePrivacy.js"
  - "src/lib/sceneRename.js"
  - "src/lib/sessionSize.js"
  - "src/lib/proposalAccept.js"
  - "src/components/menu/Users.svelte"
---
# Rooms: rules

Which scene a peer stands in, what crosses between scenes of one session, and what a connect, a save or a rename may publish.

## Words and room resolution
- **Use the locked vocabulary.** A session is the mesh (one per invite link) and owns the project; a scene is a tag on a peer; "room" in user and plugin surface is the PocketBase discovery record only. Rename no PB field to match.
- **Resolve a peer's room only through `roomOf` / `roomCtx`, and always pass `host` (`$sessionHost`, null = we host).** Private equals nothing, unnamed resolves to the host's room, an absent row is no evidence and gates nothing. A second resolver makes popover, Explorer badge and gates disagree. (`peerScenes.js`: `elsewhereThan`, `roomsOfSession`, `peersAtScene`; suites `scene-rooms-truth`, `scene-rooms-matrix`, `session-scenes`)
- **Keep the two unnamed sentinels apart.** `UNNAMED_ROOM` is a display label; `UNNAMED_ROOM_TOKEN` is the share-or-stash table's value, and `sessions.js` keeps its own copy (import cycle). `asRoom` must not trim the token, and adoption and `askConnectDecision` take the name, never the label, or a joiner adopts a scene literally named "unnamed".

## The room gate
- **A new message that carries scene content goes into `ROOM_SCOPED`.** It is enforced on send (`broadcast`), on receive (`canApplyByRoom`, the backstop against a foreign `clearscene`) and on full-state replies (`sameRoomOrUnknown`). Keep all three.
- **Never gate `atscene`, and keep get* requests, chat, presence, `peervars`, the manifest, asset transfer, `nodedefs` and `sceneaccess` mesh-wide.** `atscene` is the gate's own evidence (on the `ALWAYS_ALLOWED` floor in `cloudHooks.js`), requests are gated on the reply, the library is cross-room by design, and `sceneaccess` crosses because it carries no name and no content.
- **While our share-or-stash ask is open, hold both directions for the queued peer.** `gateHolds(peerId)` drops its inbound `ROOM_SCOPED` content and withholds ours; streams keep flowing. Answering refetches from every queued sender in `resolveGate` without `arriving`. (`sessions.js`)
- **Count same-room conns only in `requestLoadSession`.** A gated `sessionproposal` never answers and hangs the proposer.

## Travel and re-sync
- **Send `atscene` first in `requestFullState`.** Conns are ordered, so the row is fresh before the peer decides anything.
- **Do not wire the travel re-sync to `currentLevel.subscribe`.** Adoption also writes it, and there the host already sent everything. `travelToLevel` re-requests explicitly.
- **The travel re-sync's `getobjects` carries `arriving: true`; nothing else may.** It skips the merge question between peers already in one room. Without it every walk-in pops share-or-stash on the whole room; on a gate refetch it would walk past the other side's open ask.
- **Replies to an `arriving` request carry `override: true` and appliers replace in place.** Appliers dedupe by uuid, so a traveller with a stale file would keep its poses. Override updates pose and name; it never re-parents, re-parses or adds a duplicate.
- **Scene singletons (`environment`, `music`, `scenephysics`, `scenepost`, `game`) are push-only.** A consented objects reply re-states them through `registerWorldStatePush`; sessions may not import those modules.

## Connect
- **Nothing moves until the connect decision is made.** `sendHandshake` withholds the joiner's scene singletons and defers `requestFullState` and `getnodedefs` (`deferredHandshakes`, released by `askDeferredState` at every gate exit); the library auto-download waits on `pendingConnectDecision`. A new handshake push must respect the same hold.
- **Adoption is not consent and stores the name only.** `adoptSceneIdentity` writes `{hash:'', name, unsaved:true}`. A hash in `currentLevel` means "the bytes I loaded" to every reader, so a host's hash there breaks Open here and version placement.
- **Stay and Disconnect send nothing,** not even `loading:0` (that claims a sync completed). A different named room that asks a host is withheld silently.
- **Saving in order to leave passes `consent:false`.** It must not publish the scene or rename anybody's world.
- **Never sweep the scene without a written backup.** `stashAndJoin`, `applySessionNow`, `restoreCheckpoint` and `guardSceneReplace` stop before the clear when the backup returns null; `persistSession` returns null over `MAX_SESSION_BYTES` instead of throwing. (suite `session-too-large`)

## Session proposals
- **Honour a `stopped` answer only from the peer this device accepted from and for the open `pid`.** A stop without a pid is never honoured. (`proposalAccept.js`: `proposalStoppedByPeer`; unit `proposalAccept`, `proposalStopped`)
- **Show any peer-sent name through `cleanName()`.** It strips control and bidi characters and bounds the length.

## Naming and private scenes
- **Broadcast `sceneadopt` before `currentLevel.set`.** Once the saver's row moves it is elsewhere to every room-mate and the gates drop the name. Send it only for a consented save that names an unnamed world. (`levels.js`: `saveSceneAsLevel`; suite `scene-adopt`)
- **Apply `sceneadopt` only when our scene is unnamed and the sender is in our room.** It is name-only and not consent. (`applyRemoteSceneAdopt`)
- **`mySceneWire()` is the only `atscene` builder.** A private scene publishes `{scene:'', hash:'', private:true}`: its name and hash never leave the machine.
- **Every writer of `currentLevel` clears `private`, except a save of the private scene itself.** `sharePrivateScene` is the one exit.
- **A private peer sends no `ROOM_SCOPED` content, no handshake singletons, no full-state ask, and `outboundManifest` drops `privateScenes` in both branches.** Check `privacySplit` before the share-or-stash table, which would read a private empty row as the shared world. (suite `private-scene`)

## Manifest
- **Record consent before the write that publishes.** Call `noteSceneOpened` before `publishSceneVersion` / `commitManifest`: that write is the broadcast, so a later note scopes out the version it meant to release.
- **Scope the manifest at the send boundary only (`outboundManifest`, every sender).** The local store and idb keep the full document.
- **Receive is a union merge that carries one-sided scenes whole and runs even on an older stamp.** Send back only when the scoped doc has something the sender lacks, or two peers echo forever. (`mergeManifests`)
- **A rename lives in `manifest.renames`.** Without the record the wipe protection resurrects the old key from any stale document. `sceneRename.js` stays a leaf with no imports. (suite `scene-rename`, unit `sceneRename`)
- **Rewrite live graphs locally on every peer from the record; send nothing and do not rewrite files.** Then re-stamp the open scene's signature, or the dirty check reads "differs". (`levels.js`: `applySceneRenames`)

## Guards and signatures
- **`guardSceneReplace` is the one unsaved-changes guard; use `sceneAtRisk()`, never `$sceneDirty`.** The store is throttled and misses the unnamed-with-content case. The Travel node stays unguarded (replicated gameplay has nobody at a dialog).
- **A guard must not offer a save into a store the guarded action wipes.** A project Open replaces the library: fold the unsaved fact into the Open's own confirm.
- **`sceneSignature` strips `changedAt` (`stripStamps`); fix on the reading side.** Singleton restores re-stamp on purpose, so a stamped signature reports a change after every load and mints a version per idle hop.
- **"Go to" has class `peer-goto`, never `peer-watch` (suites count it),** and travels hash-first through the guarded `travelToPeerScene`.
