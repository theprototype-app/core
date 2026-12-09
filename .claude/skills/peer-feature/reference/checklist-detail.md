# The replicated-feature checklist, in full

Reference for the `peer-feature` skill: read the part you need (grep the bold rule or the symbol), not the whole file. Older notes say `window.__stores` and the App.svelte hook: read that as the test facade `window.__tp.test.v1` and one row in `src/lib/debugHooks.js`.

## Checklist for a new replicated feature

1. **State** in a store (`src/stores/*`) or module-level writable; uuid/id-keyed,
   plain-serializable (peerjs binarypack: ArrayBuffers OK — raw-bytes syncs like
   `objectfile` ride on this; no class instances/functions). **Large numeric payloads
   MUST go as raw bytes**: a plain array of ~40k numbers makes binarypack recurse to
   "Maximum call stack size exceeded" — and `broadcast()`'s try/catch swallows it, so
   the send silently vanishes. Send `new Float32Array(arr).buffer` and normalize
   array/ArrayBuffer/typed-view on receive (meshgeo is the reference).
2. **Local mutation function** applies + broadcasts:
   `get(peers)?.send({ type: 'mything', ... })` (pattern: `annotationsHandler`).
3. **Receive case** in `peerHandler.svelte.js` `conn.on('data')` — applier does NOT
   re-broadcast.
4. **Late joiners**: `getmything` request in `sendHandshake()` + a full-state reply
   that retries until `conn.open` (`sendNodes`/`sendJoints`/`sendModuleStates` —
   never bare `setTimeout` sends: peerjs silently drops pre-open messages). Singleton
   state (environment, sceneMusic, scenePhysics/gravity) instead pushes with a `changedAt` stamp,
   latest-wins — each singleton gets its OWN message type (music deliberately does
   NOT piggyback on `environment` because env state round-trips through preset
   export/import and would leak the track into presets) — and any symmetric pull
   needs a deterministic direction (nodesync: lower count pulls, peer-id tiebreak)
   or drifted peers swap forever. A replicated LIST of small defs (joints) copies
   the annotations pattern: create/delete messages + full-list handshake reply +
   sender-side delete-cascade + a presence-style history kind. Per-peer IDENTITY
   choices (avatar photo, hand model) broadcast a content HASH with presence/
   userdata and receivers pull the bytes via assetShare (`handModels.js`).
   **GROWING an existing replicated record** (annotations gained name/color/shape/
   label/authorKey/camera/follow in 15-H) needs NO new message type and NO handshake
   change: keep the message carrying the whole object, put ONE `normalize*()` at
   every store boundary (local set, remote apply, snapshot, autosave restore) so old
   payloads gain defaults for free, and make editors SPREAD the base record so a
   field a newer peer added survives a save by an older one.
   Distinguish REPLICATED authorship data from a LOCAL view of it: 'Me' is a display
   mapping over a stored nickname (never store 'me'), and "did I write this?" needs a
   stable per-DEVICE key — peer ids are re-issued on reconnect and nicknames change,
   so neither survives a rename or a reload. Anything the viewer alone should feel
   (a camera follow session, a marker overlay, click-mode prefs) stays LOCAL: the
   editor camera belongs to whoever is driving it, and a peer's data must never yank
   another viewer's viewpoint.
   **A KEYED DOCUMENT is a solved shape — copy `shaderGraph.js` + `shaderSync.js`
   rather than inventing one** (`flowGraphs`, `animations`, `shaderGraphs`, `hudDocs`
   are all this): the DATA module is a LEAF (svelte/store only) with `normalize*` at
   every boundary, a SINGLE write path, and `registerXBroadcast`/`registerXHistory`
   SEAMS; a second module closes the loop with the wire + the history kind, and it is
   the one whose BODY calls `registerHistoryKind`, so nothing in history's import
   subtree may reach it. Key it `'scene' | objectUuid` even when the v1 UI only ever
   creates `'scene'` — it costs nothing now and retrofitting a key later is a
   migration. Two rules that shape carries and a fresh implementation forgets: the
   stamp must be **MONOTONIC per key** (`max(Date.now(), prev + 1)`, because a drag
   writes several times inside one millisecond and a latest-wins guard then drops all
   but the first) and the receiver must refuse only a **STRICTLY older** document (an
   ordered DataConnection means an EQUAL stamp arrived later).
   **Split the AUTHORED document from its DERIVED runtime half, and only replicate the
   first.** A HUD document says where things are and rides the wire; what each element
   SAYS is computed from the already-replicated flow graph, so every peer derives the
   same string and the whole feature adds ZERO new runtime message types — the golden
   rule 8 "deterministic" branch, applied to UI. Anything a viewer alone should feel
   stays a third, LOCAL store: which HUD screen you are looking at is per-peer ON
   PURPOSE (one player on the start menu while another plays), which means the node
   card has to SAY SO, or it is filed as "my peer doesn't see the menu".
5. **Where does it live in the scene?** `objectsGroup` children = replicated, listed,
   GLTF-synced, anyone edits. Scene-root groups (fixed `name`) = local/derived —
   helpers, env rig, module content; rebuild them from state; they need
   `registerInteractiveGroup(name)` to receive viewport clicks. Content that can't
   round-trip (skinned rigs) syncs as original file bytes (`animatedImports`).
   **FOUR paths carry per-object state and they do NOT share a serializer** — the peer
   object sync (GLTF for leaf meshes, toJSON for lights/parents/multi-material),
   autosave (ONE GLTF export of the whole group), sessions/`.tpscene` (toJSON), and
   undo (per-kind snapshots). Adding state means asking which of the four keep it.
   Anything GLTF cannot round-trip must ride BESIDE the autosave snapshot and REPLACE
   its GLTF twin on restore, keyed by the `__uuid` stamp (`animated` for rigs,
   `multiMaterial` for slot arrays) — and the failure is quiet: a material array comes
   back as a Group of single-material children that renders IDENTICAL pixels, so only
   a per-object shape assertion catches it.
   **A MATERIAL ARRAY cannot cross GLTF at all**: the exporter splits
   `geometry.groups` into one primitive per material, the loader reassembles them as
   separate meshes, and an array material with NO groups exports nothing. Use
   `serializeMeshWithGroups` (materialsHandler) — and note it flattens a PARAMETRIC
   geometry into a plain BufferGeometry first, because `{type:'BoxGeometry', …}` makes
   ObjectLoader re-run the generator and silently discard custom groups.
   **State with two halves must travel in ONE message**: slots are
   `object.material` (the array) *plus* `geometry.groups` (which face uses which),
   and an array material with no groups draws NOTHING — so the `materials` message
   carries both, and a groups-only send would land on a receiver that cannot use it.
   **State DERIVED from geometry can become stored DATA, and then it needs all four
   paths too.** Stored face topology (P9, `meshTopology.js`) is the worked example:
   optional CSR Int32 raw-BUFFER siblings on `meshgeo` (never nested arrays), read off
   the object the sender just committed to so no call site threads them through; the
   partition INSIDE the history state object (compaction drops sibling fields on the
   entry); `geometry.userData` for toJSON/sessions; and GLTF autosave simply losing it,
   which is fine ONLY because absence means "re-derive". That is the design rule for an
   optional channel: absent must be a LESS CAPABLE result, never a wrong one — and a
   payload that does not fit the mesh it arrives with is DROPPED, not trusted. Also
   check every geometry-swap site, not just the commit: a live gesture rebuilds the
   geometry per frame (`liveGeometryUpdate`), so a channel that only survives commits
   is already gone by the time the commit runs.
6. **Cleanup** on peer loss in `commandsHandler.handleDisconnected` — and if you keep
   a per-peer map of your own, clear it in BOTH teardown paths in
   `peerHandler`: `onConnClose` AND `leaveSession` (they are separate call sites;
   `cameraPreviews` needed the entry removed in both, #16-P5).
   **PRESENCE-style state** (who is previewing which camera, who is watching whom)
   is the lightest replicated shape there is: one message on change
   (`{type:'campreview', peerId, uuid|null}`), a `Record<peerId, value>` store,
   cleanup on disconnect, and for late joiners piggyback an EXISTING handshake
   request instead of inventing a `get*` round trip (`sendCameraPreviewState()`
   rides the `getmodulestate` reply). No history, no undo — presence is not scene
   content.
   **Selection LOCKS need an explicit RELEASE**: a `{type:'lock', uuids}` message
   only ever REPLACES the sender's set (`lockGeometry` ignores an empty list), so
   dropping a selection must send one `{type:'unlock', peerId, uuid}` per released
   uuid — otherwise peers keep the object highlighted and "locked by X" forever
   (#16-P6; `broadcastSelectionRelease` covers deselect, `applySelectionSet([])`
   and switching to a locked-VIEW).
7. **Undo** (if it mutates the scene): `history.registerHistoryKind(kind, apply)` —
   the applier replays the normal replicated action; `recordEntry` is auto-muted while
   history applies, so replays can't re-record. Object presence uses
   `recordObjectPresence('create'|'delete', object)` (ObjectLoader snapshot, 5 MB cap);
   batches use `recordTransformSet(items)`; bytes-backed content has its own kind
   (`animimport`).
   **Your applier learns the DIRECTION by identity, not from a flag.** `applyState`
   passes `entry.before` or `entry.after` AS the `state` argument, so the idiom is
   `state === entry.before` (`look`, `anim`, `flowgraph` all do this). Reading a
   `state.present` flag that does not exist makes it ALWAYS falsy, so UNDO works
   perfectly and REDO silently restores `before` — shader graphs shipped that way and
   it took cloning the module to notice (measured: 2 nodes -> undo 1 -> redo 1). Any
   new kind's suite should undo AND redo, and check the value after each.
   An entry whose replay RE-BROADCASTS content that peers hash for
   drift detection (flow nodes/edges → nodesync) must store SERIALIZED copies
   (`serializeNode`/`serializeEdge` shapes), never live editor objects — runtime-only
   fields would make the replayed broadcast hash differently (`'flownodes'` kind,
   PR #76, is the reference).
   **A geometry op that changes the TRIANGLE COUNT must carry groups, uvs and topology
   itself.** `commitMeshGeoSnapshot` is positions-ONLY and the carry-over cannot save the
   rest when the count moves, so a textured or multi-material mesh silently came out
   unmapped (the vertex bevel). `commitMeshGeoTriple(uuid, before, after)` takes the whole
   `{positions, groups, uvs, faces}` on both sides and works with or without a live face
   session; inside one, `applyGeometrySnapshot` + `withFaces` is the equivalent.
   **One gesture is ONE undo entry**, and that decides which recorder to use: a `verts`
   entry holds a single position for all its indices, so anything moving MANY handles by
   DIFFERENT amounts (proportional editing, a weld, a multi-drag) has to record a `meshgeo`
   snapshot instead. If a feature can produce two entries per user action, fold it before
   shipping — undoing half an operation is worse than no undo.
   **An op that RUNS ANOTHER op inherits its history**: the one-shot Symmetrize records its
   own entry, which is why live symmetry (post-processing every commit) needs a decision
   about entry folding BEFORE it is wired, not after.
8. **UI entry points**: viewport menu (`ViewportMenu.svelte` items), object context
   menu (`Controls.svelte objectMenuItems`), shortcuts registry (`shortcuts.js` — one
   registry drives bindings AND the Settings list), VR quick-menu
   (`vrControls.executeVRMenuAction` + `VRMenu.svelte` tiles), action toasts
   (`showToast(message, [{label, action}])` — 15s, auto-expires; a decision the
   user MUST answer takes `showInfoToast(id, text, actions, onDismiss)` instead:
   sticky, never folded by the "+N more" cap, removed via `dismissToastById(id)`;
   make the ✕/onDismiss path take the SAFE default — the share-or-stash gate in
   sessions.js is the reference, #15-P2).
9. **Verify two-peer** per `.claude/skills/e2e-verify/SKILL.md`; add a suite in
   `tests/e2e/`; expose new singletons via the App.svelte `__stores` hook; one
   `[feat] ...` commit.

**Open-core dispatch gate (#13 M1 / #14)**: the FIRST line of `conn.on('data')` is
`if (data && !canApply(conn.peer, data.type)) return;` (`cloudHooks.canApply`, default
allow). A NEW mutating message type is gate-able for free; if it is
connection/handshake-critical it MUST be added to `ALWAYS_ALLOWED` in `cloudHooks.js`
(alongside `hosts`/`userdata`/`cloud`/`get*`) so a cloud plugin's role gate can't drop
it and break the mesh. Cloud-plugin state (roles, rooms) replicates over the
`{type:'cloud', payload}` channel (`sendCloud`/`onCloudMessage`), NOT a new core type —
core only carries the seam. Never build cloud/roles features into core; they live in
the private `theprototype-app/cloud` plugin (see its `CLAUDE.md`). #14: roles, rooms,
and room thumbnails are ALL cloud-plugin concerns — the plugin gates via `canApply`,
publishes `rolesInfo` to core (per-peer role UI + viewer object gates in
`objectPermissions.js`), authorizes/dials back joiners via `authProvider`, and pulls a
`captureThumbnail(maxW)` JPEG. Core just exposes the seams; it ships no role/room type.

Throttle continuous streams (~10–20/s) with a final unthrottled send on gesture end
(`move`, `verts`, `flowcursor`, `drawlive` are references); temp visuals for other
peers get stale-expiry cleanup (`drawlive` 5s, ping 4s).

**Geometry/topology changes** can't ride a per-vertex channel — snapshot the FULL
geometry (`meshgeo`: uuid + positions, size-capped ~45k floats, `faceEdit.js`; the
WIRE format is raw `Float32Array.buffer` bytes per the binarypack rule above).
Receivers swap the geometry wholesale, the history kind replays the same snapshot, and
the receive applier must REBUILD any live edit-session caches (applyMeshGeo re-derives
its face groups AND the terrain sculpt weld map — a stale cache after undo/remote swap
corrupted gestures once). Live reshape gestures stream throttled previews (~5/s) and
commit ONE snapshot + undo entry on release.

**Flow graphs are PER-OBJECT documents** (#13-H): `flowGraphs` keyed
`'scene' | objectUuid` is the source of truth; `flowNodes/flowEdges` are only the
ACTIVE graph's editor view. Anything touching nodes must (a) tag its messages with
`graphId` (absent = scene, legacy compat) and route appliers through
`updateGraph(graphId, fn)`, (b) READ the whole world via `allNodes()`/`allEdges()`
(nodes carry a runtime-only `__graph` tag) or `findNodeAnyGraph`, never
`get(flowNodes)`, and (c) keep the applier-side PRUNE INVARIANTS deterministic —
`pruneCustomNodeEdges` (def param removed) and `pruneObjectFlowEdges` (Flow
Input/Output renamed/deleted) run identically on every peer from converged state,
never broadcast. Graph lifecycle replicates as `graphcreate`/`graphdelete` +
the `'flowgraph'` history kind (undo of delete restores the whole document);
inside an object graph, effect/physics/sound/onclick nodes with no Object Selector
implicitly target the OWNER. Named VALUE inputs are single-connection (a new wire
replaces the old via `replaceableInputEdges`); effect/event inputs keep multi
fan-in; local input (keyboard) enters the graph ONLY as replicated trigger stamps
(`keypress` node = the button-module pattern, held keys re-stamp).


