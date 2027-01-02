# The replicated-feature checklist: shapes to copy

Reference for the `peer-feature` skill. Grep the bold rule or the symbol; do not read the whole file.
The base rules (apply then send, late joiners, raw bytes, scene root, stamps) are in
`.claude/rules/replication.md` and are not repeated here.

## Late joiners and record shapes (step 4)

- **One message type per singleton.** Music does not ride on `environment`: environment state round
  trips through preset export and import and would leak the track into presets.
- **A replicated list of small definitions copies the annotations pattern** (joints): create and
  delete messages, a full-list handshake reply, a delete cascade on the sender, and a presence-style
  history kind.
- **A per-peer identity choice (avatar photo, hand model) broadcasts a content hash**; receivers pull
  the bytes through `assetShare.js` (`handModels.js`).
- **Growing an existing record needs no new message and no handshake change.** Keep the message
  carrying the whole object, run one `normalize*()` at every store boundary (local set, remote apply,
  snapshot, autosave restore), and make editors spread the base record so a field a newer peer added
  survives a save by an older one.
- **Authorship is replicated data; "me" is a local view of it.** Never store "me". "Did I write
  this?" needs a stable per-device key: peer ids are re-issued on reconnect and nicknames change.
- **A keyed document is a solved shape: copy `shaderGraph.js` plus `shaderSync.js`** (`flowGraphs`,
  `animations`, `hudDocs` are the same). The data module is a leaf (svelte/store only) with
  `normalize*` at every boundary, one write path, and register seams for broadcast and history. A
  second module holds the wire and the history kind; its body calls `registerHistoryKind`, so nothing
  in history's import subtree may reach it.
- **Key a document `'scene' | objectUuid` from the start.** Adding a key later is a migration.
- **The stamp is monotonic per key (`max(Date.now(), prev + 1)`) and the receiver refuses only a
  strictly older document.** A drag writes several times in one millisecond, and on an ordered
  channel an equal stamp arrived later.
- **Split the authored document from its derived runtime half and replicate only the first.** A HUD
  document says where things are; what each element says is computed from the replicated flow graph,
  so the feature adds no runtime message type. What only the viewer feels (which HUD screen is up) is
  a third, local store, and the UI must say it is per peer.

## Scene and serializers (step 5)

- **Four paths carry per-object state and share no serializer:** peer object sync (GLTF for leaf
  meshes, toJSON for lights, parents and multi-material), autosave (one GLTF export of the group),
  sessions and `.tpscene` (toJSON), and undo (per-kind snapshots). Ask which of the four keep a new
  field.
- **What GLTF cannot round trip rides beside the autosave snapshot and replaces its GLTF twin on
  restore,** keyed by the `__uuid` stamp (`animated` for rigs, `multiMaterial` for slot arrays). The
  failure is quiet: a material array comes back as a Group of single-material children with
  identical pixels, so only a per-object shape assertion catches it.
- **A material array cannot cross GLTF: use `serializeMeshWithGroups`.** It flattens a parametric
  geometry first, because ObjectLoader re-runs the generator and drops custom groups.
- **State with two halves travels in one message.** Material slots are `object.material` plus
  `geometry.groups`; an array material without groups draws nothing, so `materials` carries both.
- **Derived state that becomes stored data needs all four paths.** Stored face topology
  (`meshTopology.js`) is the worked example: raw buffers on `meshgeo`, the partition inside the
  history state object, `geometry.userData` for toJSON. Losing it in GLTF autosave is fine only
  because absent means re-derive: an optional channel's absence must give a less capable result,
  never a wrong one, and a payload that does not fit its mesh is dropped (`applyFacesWire`).
- **Check every geometry-swap site, not only the commit.** A live gesture rebuilds the geometry per
  frame (`liveGeometryUpdate`), so a channel that survives only commits is gone before the commit.
- **A geometry receiver rebuilds any live edit-session caches** (face groups, the sculpt weld map).

## Presence and locks (step 6)

- **Presence state is the lightest shape:** one message on change, a `Record<peerId, value>` store,
  cleanup on disconnect, and a ride on an existing handshake reply for late joiners
  (`sendCameraPreviewState`). No history: presence is not scene content.
- **A selection lock needs an explicit release.** A `lock` message only replaces the sender's set
  (`lockGeometry` ignores an empty list), so dropping a selection sends one `unlock` per released
  uuid (`broadcastSelectionRelease`), or peers keep the object locked forever.

## Undo (step 7)

- **`recordEntry` is muted while history applies,** so a replay cannot re-record. Object presence
  uses `recordObjectPresence`, batches use `recordTransformSet`.
- **The applier learns the direction by identity:** `applyState` passes `entry.before` or
  `entry.after` as `state`, so test `state === entry.before`. A flag that does not exist is always
  falsy: undo works and redo silently restores `before`. Every new kind's suite undoes and redoes.
- **An entry whose replay re-broadcasts hashed content stores serialized copies**
  (`serializeNode`, `serializeEdge`), never live editor objects: runtime-only fields change the hash
  peers use for drift detection (`flownodes` kind).
- **A geometry op that changes the triangle count carries groups, uvs and topology itself.**
  `commitMeshGeoSnapshot` is positions only; use `commitMeshGeoTriple(uuid, before, after)`, or
  `applyGeometrySnapshot` with `withFaces` inside a face session.
- **One gesture is one undo entry.** A `verts` entry holds one position for all its indices, so
  moving many handles by different amounts records a `meshgeo` snapshot. An op that runs another op
  inherits its history: decide entry folding before wiring it.

## Streams and flow graphs

- **Throttle a continuous stream (10 to 20 per second) and send one final unthrottled message on
  gesture end** (`move`, `verts`, `drawlive`). Temporary visuals for other peers expire when stale.
- **Role and room state belongs to the cloud plugin and travels on the `{type:'cloud', payload}`
  seam** (`sendCloud`, `onCloudMessage`), never a new core type.
- **Flow graphs are per-object documents** keyed `'scene' | objectUuid`; `flowNodes` and `flowEdges`
  are only the active graph's editor view. Tag node messages with `graphId` and route appliers
  through `updateGraph(graphId, fn)`; read the world through `allNodes()` or `findNodeAnyGraph`,
  never `get(flowNodes)`.
- **Applier-side prunes run the same on every peer from converged state and are never broadcast**
  (`pruneCustomNodeEdges`, `pruneObjectFlowEdges`).
- **Local input enters a graph only as replicated trigger stamps** (the `keypress` node; held keys
  re-stamp).
