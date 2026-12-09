# rooms: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## The unnamed world is a room
Files: `src/lib/peerScenes.js:383` (`elsewhereThan(map, mine, peerId, host)`), `src/lib/peerScenes.js:345` (`roomCtx`), `src/lib/peerScenes.js:285` (`UNNAMED_ROOM_TOKEN`)
- Room resolution (`roomOf` / `roomCtx`): private -> `PRIVATE_SCENE` (equals nothing); named S -> S; unnamed -> the host's room (the host's named scene when known, our own when we host, else `''`); absent row -> `null`, no evidence, allow. Why: otherwise a named room and an unnamed one read as one room and every edit crosses after Share scene.
- `host` is `$sessionHost` (null = we host). Omitting it gives the old only-on-evidence semantics; no caller should.
- Two sentinels, asserted different: `UNNAMED_ROOM = '(the session)'` for the popover (which shows Join: `joinSessionWorld()` = `rejoinSession({world: true})`), and `UNNAMED_ROOM_TOKEN = ' unnamed'` for the share-or-stash table (written in names; it reads `''` as no evidence in three places).
- `sessions.js` keeps its own copy of the token (cycle). `asRoom` trims everything but the token. Why: a plain `.trim()` minted a scene named "unnamed" that a joiner adopted.
- Row 1's adoption and `askConnectDecision` take the name, never the label.
- `roomsOfSession` and the popover's untitled bucket both resolve through `roomCtx`.
- An unnamed joiner with work resolves into the host's room: not a split, still takes the connect decision (`scene-isolation` section 2). Row 4 folds into rows 2/3 only for the unnamed-host case.
- Suites: `scene-rooms-truth` (one page, the resolver's truth table), `scene-rooms-matrix` (two peers, transitions T3/T5/T8/T9/T10/T11/T14); `private-scene` section 4 asserts one Go to.

## Rooms are content partitions
Files: `src/lib/peerScenes.js:618` (`ROOM_SCOPED`), `src/lib/peerScenes.js:680` (`canApplyByRoom`), `src/lib/peerScenes.js:695` (`sameRoomOrUnknown`)
- `ROOM_SCOPED` is a mutable Set of 67 message types: object lifecycle and geometry including `clearscene`, flow documents and runtime, every scene singleton, locks, session proposals, `sceneadopt`.
- Enforced on three sides: send (peerHandler's broadcast gate = `STREAM_TYPES` union `ROOM_SCOPED`, withheld from peers demonstrably elsewhere), receive (`canApplyByRoom` right after the capability gate; backstop against older builds and a foreign `clearscene`), reply (nine full-state replies answer `sameRoomOrUnknown` only).
- Mesh-wide: chat, all presence, peervars, the manifest and all asset transfer (the library is cross-room by design: travel pulls destination-scene bytes from peers in other rooms), nodedefs, roomanchor, the module channel (SDK `roomScoped` opt-in is a follow-up), and every get* request (rooms are enforced on the reply).
- Never gate `atscene`: it is the gate's own evidence, and it sits on cloudHooks' `ALWAYS_ALLOWED` floor for that reason.
- Only-on-evidence: an absent row gates nothing.

## Re-sync on travel and arrival
Files: `src/lib/peerHandler.svelte.js:2558` (`requestFullState`), `src/lib/sessions.js:2172` (`registerWorldStatePush`)
- `requestFullState(conn)` is the handshake burst: `atscene` first (conns are ordered, so the row is fresh before any decision), `gettriggers` ahead of `getnodes`.
- `travelToLevel` ends by re-requesting full state from every peer in the destination room, so travel-back converges on the live room, not the file.
- Do not wire the re-sync to `currentLevel.subscribe`: adoption also writes it, and there the host already sent everything.
- Locks re-push own rows only, when a row transitions into my scene (`lockRestore` concats without dedupe).
- `requestLoadSession` counts same-room conns only, or a gated `sessionproposal` hangs the proposer.
- The re-sync's `getobjects` carries `arriving: true` (additive), or every walk-in pops share-or-stash on the whole room.
- No `getgame` in the re-sync: the traveller's carried state is re-stamped at `Date.now()`, so the room's reply always loses (see `requestFullState`'s JSDoc).
- The reply to an `arriving` request carries `override: true` on every group/object/objectfile message (conditional spread; ordinary replies byte-identical) and appliers replace in place. Why: appliers dedupe by uuid, so a traveller with a stale .tpscene kept the file's poses.
- Replace in place: `createObject` in both paths (gizmo detach first, tolerant of a missing target; the GLTF path must not add a duplicate), `createGroup` (dedupe unconditional; override updates name and pose, never re-parents), `applyObjectFile` (transform/name/anim only, never a re-parse).
- The standing-verdict short-circuit forwards the flag for an arriving request (a verdict decides whether we answer, not how).
- Deletions do not converge (the reply is not authoritative about absence; follow-up). Nodes need nothing: `mergeGraphSnapshot` updates in place.
- `environment` / `music` / `scenephysics` / `scenepost` / `game` are push-only (no get*). `replyTo('objects')` runs the registered `pushWorldState` seam (peerHandler registers via `registerWorldStatePush`; sessions may not reach those modules), so every consented objects reply re-states them, idempotent on their stamps.

## The share-or-stash ask holds both directions
Files: `src/lib/sessions.js:2219` (`gateHolds`)
- `gateHolds(peerId)` marks a peer queued behind our open ask. peerHandler drops its `ROOM_SCOPED` content (right after `canApplyByRoom`) and `broadcast` withholds `ROOM_SCOPED` payloads to it; `STREAM_TYPES` keep flowing. Why: otherwise whoever answers first pours its scene into the other side mid-question.
- Answering refetches full state from every queued sender in `resolveGate`, without `arriving` (that would walk past the other side's open ask).
- Rows 3/4 pass `refetch:false` (`joinRoom` ends in `resyncRoomPeers`); rows 4/5 are unnamed, so this is their only refetch; Stay refetches nothing.
- The rows-4/5 ask copy says the scene is unsaved and nothing moves either way until answered.
- The invite auto-dial stays unguarded (a fresh tab is empty at dial time); this gate covers the dial-to-approval edit window (`requestConnect`'s JSDoc).

## The connect contract (five-row table)
Files: `src/lib/sessions.js:2406` (`deferUntilShareChoice`), `src/lib/levels.js:1415` (`adoptSceneIdentity`)
- An empty joiner adopts the host's scene identity and receives, no ask.
- `adoptSceneIdentity` takes the name and nothing else, as fileHandler's loose-scene shape `{hash:'', name, unsaved:true}`. Why: a hash in `currentLevel` means "the bytes I loaded" to every reader (the host's hash broke "Open here"). Adoption is not consent.
- A host asked by a peer in a different named room withholds silently.
- A joiner with work joining a different named room gets Bring / Stash & join / Stay in mine. Stay sends nothing, not even `loading:0` (that would claim a sync completed).
- Unnamed-with-work gets two options (no Stay). Same scene = classic behaviour.
- The once-per-session latch is a per-room verdict map.

## The connect decision
Files: `src/lib/sessions.js:2758` (`askConnectDecision`), `src/lib/connectionState.js:251` (`pendingConnectDecision`), `src/lib/connectionState.js:269` (`mergeOnConnect`)
- No dial-time ask: `requestConnect` dials immediately; pill and invite link are one path.
- At approval, rows 4/5 with `fromHost` + unnamed + work raise a blocking modal (`askConnectDecision`); row 5 only when the far side also holds work. The `!otherCount` fast path sits above the branch, so a scratch world brought to an empty friend still auto-shares.
- Save scene & connect: Explorer inline naming with `consent:false` (saving in order to leave is not publish consent), then sweep, then `currentLevel` -> null (row 5) or `joinRoom` (row 4).
- Dismiss changes: the stash machinery, backup named "Dismissed before joining".
- Disconnect: Esc, backdrop and the labelled cancel all mean it (the copy says so); it sends nothing. An abandoned naming re-offers all three as a sticky toast.
- Nothing moves until decided: `sendHandshake` withholds the joiner's scene singletons (fresher stamps would clobber the host's world) and defers `requestFullState` + `getnodedefs` (`deferredHandshakes`, delete-on-read via `askDeferredState` at every gate exit; afterwards the request goes out with count 0 and the host's fast path answers unasked). sharedLibrary's auto-download holds behind `pendingConnectDecision`.
- `mergeOnConnect` (`connect:mergeOnConnect`, default false, Settings beside the sharing prefs) restores the classic Share/Stash toast. The rows and gates beneath stay either way (backstop against older builds and bypasses).
- Known: the host's handshake singletons land before the joiner's gate opens, so Disconnect leaves the host's look applied locally (needs a `sendHandshake` reorder).

## A save names the room (`sceneadopt`)
Files: `src/lib/levels.js:604` (`saveSceneAsLevel`), `src/lib/levels.js:1537` (`applyRemoteSceneAdopt`)
- `saveSceneAsLevel` broadcasts `sceneadopt` `{name, hash}` when a consented save names a previously unnamed world with a roommate present. Never for re-saves, `newLevel` or `consent:false` saves (a save made to leave must not rename anybody's world).
- Announce `sceneadopt` before `currentLevel.set` publishes the new row. Why: once the saver's row moves it is elsewhere from every room-mate, so the send gate withholds the name and receivers drop it (suite `scene-adopt`).
- Receivers see manifest -> `sceneadopt` -> `atscene` on one ordered conn. `applyRemoteSceneAdopt`'s late re-check (two dynamic imports after the dispatcher's synchronous gate, when that `atscene` has landed) accepts a sender standing in the scene it just announced.
- `sceneadopt` is in `ROOM_SCOPED` (`atscene` reports an identity, this confers one), so elsewhere and gate-held peers never adopt.
- The applier (levels, beside `adoptSceneIdentity`) takes it only when our scene is unnamed (also the idempotence guard; an `unsaved` loose scene has a name) plus `sameRoomOrUnknown` as the older-build backstop. Name-only, not consent.
- The save toast gains a "shared with this session." suffix on any consented save with a roommate.

## Private scenes
Files: `src/lib/scenePrivacy.js:70` (`askScenePrivacy`), `src/lib/peerScenes.js:100` (`mySceneWire`), `src/lib/levels.js:1582` (`sharePrivateScene`), `src/lib/projectManifest.js:1241` (`sceneNameShared`)
- Opening an unshared local scene with peers connected asks Share with the session / Edit privately / Cancel (`askScenePrivacy`). The travel node never asks.
- `sceneNameShared` decides and also reads the shared index: a `.tpscene` that rode `manifest.items` opens as a room with no ask; the ask is for a file that never left the machine.
- Private = `private: true` on `currentLevel`. Every later writer clears it; the one exception: a save of the private scene itself preserves it (the open-guard's "Save and open" must not publish).
- `mySceneWire()` is the one `atscene` builder. Private publishes `{scene:'', hash:'', private:true}`: name and hash never leave the machine; the flag is the positive evidence an empty row lacks.
- `elsewhereThan` answers the `PRIVATE_SCENE` sentinel with no `mine` needed; `privacySplit` covers the case that we are private. `sameRoomOrUnknown` folds privacy in, covering `canApplyByRoom`, the nine full-state replies and `sceneadopt`.
- `broadcast` withholds `ROOM_SCOPED` when self is private; streams and chat keep flowing. `sendHandshake` withholds singletons, the full-state ask and the direct `locked` send.
- `getobjects` / `getnodes` are withheld on `privacySplit` before the share-or-stash table (written in names, it would read a private empty row as the shared world).
- `outboundManifest` drops `privateScenes` in both branches (a host publishes whole, so the host branch is what keeps the promise).
- `sceneaccess` (`request|grant|deny`) is deliberately mesh-wide: it crosses the divide carrying no name and no content. The private peer's sticky ask says sharing shares with everyone.
- `sharePrivateScene` is the one exit: lift the mark, consent, publish the real row, push the manifest (the send-back only fires on an arriving document).
- The grant card's Go to reuses the guarded `travelToPeerScene` (sceneOpenGuard).
- Rejoin: guarded; travel to the session's named room when one exists, else clear + null + publish `''` + `requestFullState` from every reachable peer (the row-1 shape).
- Follow-ups: approve-while-private UX; private mode does not survive a reload; `sceneaccess` is off the `ALWAYS_ALLOWED` floor.

## Session size gate and backups
Files: `src/lib/sessionSize.js:4` (`MAX_SESSION_BYTES`), `src/lib/sessionSize.js:16` (`sessionTooLarge`)
- `sessionSize.js` (a leaf) owns `MAX_SESSION_BYTES` (50 MB) and `sessionTooLarge(payload)`; a stringify that throws past the string limit counts as too large.
- `persistSession` returns null + `TOO_LARGE_TOAST` instead of throwing.
- Dismiss / Stash never sweep without a written backup: `stashAndJoin`, `applySessionNow` (`backupBeforeLoad`; `backedUp` skips a second one), `restoreCheckpoint` and `guardSceneReplace` stop before the clear when the backup came back null. Suite `session-too-large`.

## Session proposals carry a pid
Files: `src/lib/proposalAccept.js:136` (`proposalStoppedByPeer`), `src/lib/proposalAccept.js:41` (`newPid`), `src/lib/proposalAccept.js:35` (`cleanName`)
- `proposalAccept.js` is a leaf. The proposer's `sessionproposal` has an additive `pid` (`newPid()`); answers and the stop echo it.
- A `stopped` answer is honoured only over the link of the peer this device accepted from and for the open pid (`proposalStoppedByPeer`). A stop without a pid is never honoured. A build without pids sends none.
- Show a peer-sent name through `cleanName()`: control and bidi characters removed, 80 code points, `'scene'` if empty.
- A stopped load deletes this device's unused accept backup; an applied one keeps it.

## The peers popup and Go to
Files: `src/components/menu/Users.svelte:1293` (`peer-goto`), `src/lib/peerScenes.js:515` (`roomsOfSession`)
- Connected (N) includes you (header and trigger badge). A `tp-seg` All|Rooms switcher (`peers:view`, flat default); one `peerRow` snippet for both views.
- Grouped view uses `roomsOfSession`; "Untitled scene" and "Scene unknown" buckets come last and keep Watch enabled (only-on-evidence).
- "Go to" has class `peer-goto`, never `peer-watch` (two suites count that class), and replaces Watch exactly when `elsewhereThan` says elsewhere.
- Go to: guard -> hash-first `travelToLevel(row.hash)` (the exact world they stand in; the manifest pointer can be newer) -> 15 s race toast at the call site, never inside `resolveLevelItem`.
- The "In a private scene" group is last: no Watch (a control that can never work is dropped; disabled-with-the-reason is for one that will work again), no Go to, a Request access button. While you are private, a strip under the Connected header offers Share with session + Rejoin session.

## The unsaved-changes guard
Files: `src/lib/sceneOpenGuard.js:61` (`guardSceneReplace`), `src/lib/sceneOpenGuard.js:141` (`travelToPeerScene`)
- `guardSceneReplace` is the one unsaved-changes guard, shared by Explorer's `openSceneItem` and Go to.
- It is not in `levels.js` (sceneIdentity imports levels: cycle).
- The travel node is deliberately unguarded (replicated gameplay has nobody at a dialog).

## The manifest: union merge and scoped send
Files: `src/lib/projectManifest.js:1048` (`mergeManifests`), `src/lib/projectManifest.js:1315` (`outboundManifest`)
- Receive is a union merge (`mergeManifests`, pure). Per-scene histories by hash: a prefix takes the longer; diverged splices the loser's novel hashes before the newer side's pointer (the `adoptSceneVersions` precedent).
- A scene only one side has is carried whole (the wipe protection).
- A clash (both sides novel) raises one modal per connect. The host toasts when a remote merge moves a pointer.
- Merge runs even on an older incoming stamp (reconnect). The union commit is stamped above both sides.
- Send-back only when the scoped doc has something the sender lacks (content-idempotent, so it terminates).
- Send is scoped for a joiner (`outboundManifest` at all three senders): scenes filtered to `sessionSceneNames` union `openedScenes`; the private project name is withheld unless renamed this session.
- Consent is recorded in `saveSceneAsLevel` / `publishCurrentIfChanged` / `travelToLevel`, before the write that publishes, and by a .tp open. Adoption is not consent.
- The local store and idb keep the full manifest; scoping lives at the send boundary only.

## Who keeps the world when two peers simulate
Files: `src/lib/simAuthority.js:55` (`simulateVerdict`)
- When two peers both start the physics sim, the lower peer id keeps the world. See src/lib/guidance/physics.md, "Dual simulators: the lower peer id keeps the world".

## The vocabulary: session, scene, room
Files: `src/lib/peerScenes.js:320` (`roomOf`)
- The vocabulary is locked.
- A **session** is the mesh, one per invite link. It owns the project: its library, manifest, scenes and who is where.
- A **scene** is where a peer currently is inside the session. It is a tag on the peer, not a second connection.
- A **room** is the PocketBase discovery record only.
- New core and plugin surface uses these words. No PB field was renamed, so do not rename one to match.

## Scene rename: the renames record and folding
Files: `src/lib/sceneRename.js:141` (`foldRenamedScenes`), `src/lib/sceneRename.js:63` (`resolveSceneName`), `src/lib/sceneRename.js:182` (`rewriteTravelNodes`)
- `src/lib/sceneRename.js` is a leaf that imports nothing. Keep it that way.
- `manifest.renames = {from:{to,at}}` is what lets a rename survive the union merge. Why: the wipe protection would otherwise resurrect the old key from any stale document.
- `foldRenamedScenes` folds a scene under a renamed key into where the name points, by lineage (a shared hash). A fresh scene that reuses an old name stays, and spends the record.
- `resolveSceneName` is transitive, with a cycle limit.
- `rewriteTravelNodes` patches by-name (`sceneName`) and by-hash (`levelName`) Travel nodes and is idempotent.

## Scene rename: applying it to graphs, travel and the library
Files: `src/lib/levels.js:908` (`applySceneRenames`), `src/lib/levels.js:959` (`renameScene`), `src/lib/levels.js:997` (`travelToScene`), `src/lib/levels.js:1227` (`travelToLevel`), `src/lib/explorer.js:1146` (`renameItemsWhere`)
- Graphs in files on disk are not rewritten on a rename. Why: that would mint a version of every referencing scene.
- The live graphs are rewritten on every peer locally from the replicated record (`levels.applySceneRenames`). It is deterministic and nothing is sent.
- `travelToScene` resolves a stale name at fire time.
- `travelToLevel` names an arrived scene by `sceneOfHash` first. Why: a renamed scene's file keeps the old name inside.
- The applier re-stamps the open scene's signature after a rewrite. Why: otherwise the dirty check honestly reads "differs from the saved version".
- A module-level `projectManifest.subscribe` in levels.js sits last in the file (the TDZ rule) and applies renames in a microtask. Why: the applier renames library records and the shared-library sweep writes the manifest back.
- `explorer.renameItemsWhere(hashes, from, to)` renames on both shelves, by hash and by name.
- `levels.renameScene(from, to)` handles a project scene (replicated) and a loose scene (file + open name) differently.
- `duplicateScene(item, name, {folderId})` takes `folderId` as an additive option. A pasted scene mints a scene copy under the copy name; the per-kind rule stays for every other kind.
- Suites `scene-rename` (46 checks, two peers), `scene-duplicate` (29), vitest `sceneRename`.

## Per-scene roster and the Explorer presence badge
Files: `src/lib/peerScenes.js:486` (`peersAtScene`), `src/lib/peerScenes.js:345` (`roomCtx`), `src/components/editors/Explorer.svelte:7513` (`.explorer-here`), `src/lib/sceneOpenGuard.js:141` (`travelToPeerScene`)
- `peerScenes.peersAtScene(map, scene, mine, host)` is the per-scene session roster, the local peer included.
- It goes through the same `roomOf`/`roomCtx` the popover uses, so card and popover cannot disagree. Do not compute the roster another way.
- Explorer scene cards carry a presence badge in both views: `.explorer-here`, `data-here=<count>`, and a coloured dot per person.
- "Join <peer>" menu entries appear on held cards and on not-on-this-device cards, and route through `travelToPeerScene` (the guarded Go-to path).
- The invite link carries no scene hint. Why: the link is the session; where the host stands is presence.
- Suite `session-scenes` (36 checks, three peers).

## A guard must not save into a store the guarded action wipes
Files: `src/lib/sceneOpenGuard.js:61` (`guardSceneReplace`), `src/lib/sceneOpenGuard.js:45` (`sceneAtRisk`)
- A project Open replaces the whole library, so `guardSceneReplace`'s Save option (which writes into that library) is a lie there. Fold the unsaved fact into the Open's own confirm and point at Save project, which survives (a session is its own idb record).
- Use `sceneAtRisk()` as the predicate, never `$sceneDirty`. Why: the store is throttled 2s and misses the unnamed-with-content case.

## Record consent before the write that publishes it
Files: `src/lib/projectManifest.js:1281` (`noteSceneOpened`), `src/lib/projectManifest.js:542` (`publishSceneVersion`), `src/lib/projectManifest.js:508` (`commitManifest`)
- Call `noteSceneOpened` before `publishSceneVersion`/`commitManifest`. Why: that write is the broadcast, so a later note scopes out the version it meant to release and nothing sends until the next manifest write.
- General: when a filter reads a set and the publish is synchronous with the act, write the set first.

## A hash in currentLevel means "these are the bytes I loaded"
Files: `src/lib/levels.js:778` (`publishCurrentIfChanged`), `src/lib/fileHandler.svelte.js` (loose-scene shape)
- A joiner adopting the host's scene identity stores the name only in `currentLevel` (fileHandler's loose-scene shape), never the host's hash. Why: readers take the hash as loaded bytes ("Open here" refuses by hash, `publishCurrentIfChanged` places versions beside it), so the remote-scene card said "already in it" and the bytes were never fetched.
- `unsaved` is a fact about this machine; no arriving document settles it.

## A re-sync request is not a join: getobjects carries arriving
Files: `src/lib/peerHandler.svelte.js:2560` (`requestFullState`), `src/lib/peerScenes.js:731` (travel re-sync)
- The travel re-sync's getobjects carries `arriving: true` (additive; absent = false). It only skips the merge question between peers already in one room and records no verdict. Why: a traveller holds the scene it just loaded, which reads as two worlds merging and popped share-or-stash on the whole room.

## A content signature must strip replication stamps
Files: `src/lib/levels.js:193` (`sceneSignature`), `src/lib/levels.js:276` (`stripStamps`)
- `sceneSignature` drops each block's `changedAt` via `stripStamps`; fix on the reading side, never the restores. Why: every singleton restore (environment, scenePhysics, sceneMusic, scenePost, hudDocs, shaderGraph) re-stamps `Date.now()` on purpose so the local write wins: `{preset:"sunset",…,changedAt:1787721934690}` returns with only the stamp changed.
- Symptoms with the stamp in: the open-scene guard offers to save nothing, and `publishCurrentIfChanged` mints a version per idle hop.
- Suspect any hash or diff over stamped state: a stamp says when, a signature asks what.
