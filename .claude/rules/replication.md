---
paths:
  - "src/lib/peerHandler.svelte.js"
  - "src/lib/*Sync.js"
  - "src/lib/dialBackQueue.js"
  - "src/lib/moveSmoothing.js"
  - "src/lib/assetShare.js"
  - "src/lib/meshGeoApply.js"
  - "src/lib/objectPermissions.js"
  - "src/lib/wire/stamps.js"
  - "src/lib/elect.js"
  - "src/lib/ask.js"
---
# Replication: rules

Everything a person does must reach every connected peer. These rules hold for any feature that changes shared
state. The step-by-step checklist is the `peer-feature` skill.

## Sending and receiving

- **Every mutation is: apply locally, then `$peers.send({type, ...})`.** A receiver applies WITHOUT sending again.
  Add the `type` case to the `conn.on('data')` dispatch. (`peerHandler.svelte.js`)
- **Never send on a timer after connecting.** peerjs drops messages sent before the connection is open, with no
  error. Send in the `open` callback (`sendHandshake`) or retry until `conn.open` (`sendNodes`, `sendModuleStates`).
- **`broadcast` skips a conn that is not open, and an approval dial-back can take many seconds to open.**
  Room-scoped broadcasts to a peer in `approvedDialBacks` are held in `dialBackQueue.js` and flushed (through
  `withholdFrom` again) at the end of `sendHandshake`. Do not add a second path around the queue. Suite `dialback-sync`.
- **Each domain needs a full-state reply for late joiners** (a `get<domain>` request in `sendHandshake`) **and a
  cleanup in `handleDisconnected`.**
- **Key everything by uuid.** Peers assume the same app version (catalogs, builders and modules must run the same
  code); the handshake warns on a mismatch.
- **A message for ONE peer goes through `sendToPeer(peerIdOrLink, msg)`, never a link's own `send`.** One path keeps the per-link gates and the outbound counters over every reply; `check:link-send` fails on a direct one. It throws what the link throws. (`wire/send.js`; unit `wireSend`)
- **Reply over the stable `peer.connections[peerId]`, never over the incoming conn.** The incoming one can be a stale
  duplicate from the connect dance. binarypack delivers `Uint8Array` views: slice `byteOffset..byteLength` before
  hashing. (`assetShare.js`)
- **A reply over a link that came back keeps the newest copy.** The ask carries what the asker changed and removed last (`known`); the answer leaves out objects the asker holds newer and applies its removals through the receive chain. (`editStamps.js`, `sessionHandshake.js`: `healOpts`; suite `reconnect-newest`)
- **An agent's page answers a full-state request only from its own host that proved it is back and holds nothing.** (`peerHandler.svelte.js`: `answersReturnedHost`; suite `agent-host-reload`)

## What replicates and how

- **Pick one peer from shared facts with `elect()`, never a new hand-written "lowest id".** Every peer must reach
  the same verdict with no message; the pool steps (agents, viewers, away) and the tiers are the caller's. (`elect.js`; unit `elect`)
- **A new request that waits for a peer's answer uses `createAsks()`.** An echoed id, one settle, and no answer in time
  resolves the caller's own refusal, never a hang; the caller keeps the send. (`ask.js`; unit `ask`)
- **`objectsGroup` is replicated; the scene root is local.** Helpers, the environment rig and module viewport content
  live at the scene root under fixed names, so they never enter object sync or duplicate on connect. A scene-root
  group needs `registerInteractiveGroup` to be clickable.
- **Content that cannot round-trip (skinned rigs) replicates as its original file bytes (`objectfile`).** The
  per-node exporter is lossy and `sendObject` splits children, which destroys a rig.
- **Binary assets share by content hash, push and pull** (`assetfile` / `getasset`): push once on assign, and any
  peer missing a hash pulls it. Do not dump assets in the handshake.
- **Pick ONE sync model per feature and never mix them.** Deterministic: seed and params plus the synced clock
  (effects, scripts, sound loops); the determinism is the netcode. Authoritative: one peer simulates and broadcasts
  (physics).
- **A new latest-wins record gets a row in `LATEST_WINS`.** The receive chain reads a stamp more than 10 s past
  our session clock as now, so one message cannot outrank every later edit. (`wire/stamps.js`; unit `wireStamps`)
- **A keyed document family (`x` / `xdelete` / `xs` / `getxs`) uses `createDocSync`, a scene singleton uses
  `createSingletonSync`.** Each keeps its message names; the family picks its key field, its receive rule (`equalWins`)
  and, with its own merge, its appliers. (`docSync.js`, `singletonSync.js`; units `docSync`, `singletonSync`)
- **Singleton shared state (the environment) is latest-wins on a `changedAt` stamp.** A symmetric pull needs a fixed
  direction (lower count pulls, peer id breaks the tie), or two drifted peers swap for ever.
- **Serializers call `parkAnimatedAtBase()` first** (send objects, save, autosave, sessions), or a receiver bakes a
  mid-swing pose as the animation base. `restoreBase` calls `updateMatrix()` because serializers read the matrix
  the last render composed. (`animationPreview.js`)
- **Viewer object permissions go through `objectPermissions.js`,** which is inert unless a plugin publishes
  `rolesInfo`. A viewer's creation is marked `__localOnly` and not sent until Share. Enforce on the send side
  (`gateCreationBroadcast`) AND on receive (`canApply`): never trust a viewer's bytes.

## Mesh geometry on the wire

- **A topology edit sends the FULL geometry (`meshgeo`); the receiver swaps it whole and rebuilds any live
  edit-session caches** (face groups, the weld map). A stale cache after an undo or a remote swap corrupts the next
  edit. (`meshGeoApply.js`: `applyMeshGeo`)
- **A live gesture streams throttled previews and commits ONE final snapshot and ONE undo entry.**
- **Big numeric payloads travel as raw bytes** (`new Float32Array(arr).buffer`), never as plain number arrays.
  binarypack recurses per element, a large array overflows the stack, and `broadcast`'s catch swallows the error,
  so the message never leaves. `toFloats` accepts a plain array, an `ArrayBuffer` or a typed-array view.
- **Extra per-vertex channels ride the same message as OPTIONAL fields** (`groups`, `uvs`, the face topology
  `faceCounts` / `faceTris`). Absent means "carry the previous attribute over" (topology: "re-derive"), so an older
  peer ignores the field. A swap that changes the vertex count must recompute groups and uvs, or a multi-material
  mesh renders nothing. A topology that does not fit the incoming mesh is dropped, never trusted (`applyFacesWire`).
- **In a history entry the extra channels live INSIDE the state object** next to `positions`:
  `endHistorySession` builds one entry from `first.before` and `last.after` and would drop a sibling field.
- **`trisToGroups` returns null when every triangle is slot 0.** A before-snapshot that must restore the all-slot-0
  layout writes the groups explicitly (`assignTrisToSlot`), or the undo carries the current groups over.
- **A rigid transform of triangles re-wraps through `withSlot`** (`cloneTris` is the idiom): `mi` and `uv` hang off
  the triangle array and `Array.prototype.map` drops them.

## Streams

- **A ~10 Hz stream is smooth on the sender and stepped on every receiver. Fix it on the receiver**
  (`moveSmoothing.js`), never by raising the send rate. Gate on what is observed (moves arriving as a stream), not on
  a flag a late joiner never gets. A jump over 3 m snaps. A per-object timer lands the exact target because the
  frame loop can stall. Interpolation may change WHEN a pose is reached, never WHICH.
- **An ease starts from the running ease, not from the last drawn pose,** or a slow-drawing watcher rewinds every
  move to a stale pose. Suite `remote-bodies-1fps`.
