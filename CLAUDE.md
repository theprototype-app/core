# CLAUDE.md — theprototype.app

Collaborative peer-to-peer 3D prototyping app: SvelteKit (static adapter) + Svelte 5 +
Threlte 8 + three.js, peerjs mesh networking (a session needs only signaling + TURN; the hosted
site's accounts, cloud saves, assets and community pages are plugins/CDN, never in a session's path), a
node/flow editor (@xyflow/svelte 0.1.x) driving scene behavior, and a module SDK for
loadable play content. Everything a user does must be visible to connected peers.

**This file is ~7,000 lines; you are shown only its start.** `CLAUDE-index.md` lists every section, entry and
sub-entry with its line: grep the index for a word, then read this file from that line. After editing this file
(or on a merge conflict in the index), run `node scripts/claude-index.cjs`.

## Architecture map

- `src/stores/` — `appStore` (UI panels + `openSceneSection(label)`/`inspectorScrollTo`
  = the Configure-Scene DEEP LINK seam, userdata, peers instance, toasts+action-toasts
  + notification center stores, modulesOpen), `sceneStore` (three refs: objectsGroup/
  TControls/camera/renderer, selection, locks, VR incl. vrFlying/vrSnapAngle),
  `flowStore` (#13-H flow v2: **`flowGraphs` keyed `'scene'|objectUuid` is the source
  of truth**; the legacy `flowNodes`/`flowEdges` are the ACTIVE graph's editor VIEW,
  kept in sync by the mirror that lives HERE in the leaf store — `history.js` imports
  `flowRuntime`, so the mirror can't sit behind a history-importing module; also
  `activeGraphId`, whole-world reads `allNodes()`/`allEdges()` (nodes get a
  runtime-only `__graph` tag), `findNodeAnyGraph`, `updateGraph`, restore/clear;
  plus cursors/customNodeDefs/scriptErrors/sync flags).
- `src/lib/peerHandler.svelte.js` — PeerConnection class; **all incoming messages**
  dispatch in `conn.on('data')`; `sendHandshake` fires **on connection open** and pushes
  locked/hosts/userdata/module versions/environment + requests full-state syncs
  (`getobjects/getnodes/getannotations/getmodulestate/getnodedefs`). #14 CN: the
  FIRST dispatch line is the open-core capability gate (`if (!canApply(...)) return`);
  `leaveSession()` closes every conn with explicit teardown (no `peer.destroy()` — the
  invite id stays valid); the constructor parses an invite `~srv` tail BEFORE creating
  the Peer (`applyInviteServerOverride`); `markPeerJoined`/`sessionHost` set on
  approval. `peer.connect()` returns undefined when the signaling link is down — all
  call sites guard it (dialing used to throw + strand the request).
- Open-core seams (#13 M1 + #14 PM, contract in committed `OPEN-CORE.md`): a closed
  cloud plugin loads via `VITE_CLOUD_PLUGIN`/`localStorage.cloudPluginUrl`
  (`cloudPlugin.js` → `register(cloudApi)`). `cloudHooks.js` (store-only, no cycles) =
  the seams: `canApply` capability gate (default allow; `ALWAYS_ALLOWED` protocol
  floor incl. `cloud`), `authProvider`, `sendCloud`/`onCloudMessage` (`{type:'cloud'}`
  channel), and mount stores `connectSlot`/`usersSlot`/`profileSlot`/`drawerSlot`
  rendered via `CloudSlot.svelte` (a `(el)=>cleanup` mount fn). cloudApi **v2**:
  +`mountProfile`/`mountConnectDrawer`/`connectToPeer`. Everything is INERT with no
  plugin — OSS behaves byte-identical. #14 cloudApi **v2.2** additions: `canApply`
  keeps an `ALWAYS_ALLOWED` FLOOR (hosts/userdata/cloud/locked/get*); `authProvider`
  autoaccept path now WHITELISTS + broadcasts the roster + DIALS BACK the joiner via
  `get(peers).connectToPeer` (a joiner only leaves "waiting for approval" on an
  INCOMING conn from the host — manual approve already dialed back, autoaccept did not
  → the join-stuck bug); `rolesInfo` store BRIDGE (the plugin publishes
  `{myId,myRole,amAdmin,order,roleOf(id),setRole(id,role)}` so CORE renders per-peer
  role controls + gates viewer actions) + `setRolesInfo`; `sessionHost()` accessor;
  `captureThumbnail(maxW)` (renders a fresh frame + reads the canvas synchronously →
  downscaled JPEG blob, null in VR — for cloud room thumbnails). **cloudApi v3.1 (1.15.1,
  roadmap 29 core seams — both ADDITIVE, typeof-probed, no CLOUD_HOOKS_VERSION bump):**
  (1) ROOMS ACCESS — `connectToPeer(peerId, cloudMeta)` puts `cloud: <plain JSON ≤ 1 KB>`
  on the join dial's PeerJS metadata (`peerApproval.boundCloudMeta`; remembered per peer on
  `PeerConnection.dialCloud` so a restore re-dial knocks with the same hand; absent = the dial
  is byte-identical `{jr:1}`), because an unapproved conn is closed before it opens and the
  metadata is the only thing the host reads FIRST. `authProvider.decide(peerId, cloudMeta)`
  REPLACES `authorize` when present: `'admit'` (the auto-approve path) · `'deny'` (refused with
  NO card; a `jr` joiner hears `denied` through the 25-F refusal dial, an older one is closed
  silently) · `{label}` (the normal card carrying the label, 120-char cap, refreshed by a
  re-dial; Toasts + the drawer's Toasts tab render `approval.label`). Undefined defers to
  `authorize`; a throwing `decide` falls back to the manual card. `cloudApi.dialMeta = true`
  is the probe; the cloud rooms plugin fails CLOSED to the plain card without it.
  (2) HOSTED AI — `api.aiPresets.userHas(tag)` / `seed(tag, {ai, mesh, activate, enable})`:
  core owns ONE plugin-managed provider preset per domain (`managedBy` on the
  `providers.js`/`meshProviders.js` config; ABSENT = the user's own, no migration, and the
  add whitelists keep it). Activation takes TWO guards (the caller's `activate.<domain>` AND
  the slot empty-or-ours) and the trap the lane named: `addAiProvider`/`addMeshProvider`
  auto-activate a FIRST provider, so a seed without permission restores the previous pointer
  or guard 1 leaks through the add. `enable` flips the master only when our entry became
  active. `setMeshJobStatus(fn)` + `cloudHooks.meshJobStatus` = one line under each RUNNING
  mesh-job card, re-read on every SET (a function is never `===` its last value in svelte's
  store check, so a set is a poke — the plugin re-sets on every change) and on every job-list
  change. `makeCloudApi` is exported for the debug hook. Suites `dial-metadata` (43, two real
  peers at the end) + `ai-presets` (45).
- `src/lib/triggerSync.js` (DEVX #18, the gameSync/hudSync shape — data in the leaf
  store, wire out here, NO history kind because the log is RUNTIME state): the flow
  TRIGGER LOG finally has a handshake reply. `flowTriggers` is what every stateful node
  derives from (latch set/reset, once, counter, random's reroll seed, a module's
  `ctx.trigger`) and `sendHandshake` asked eleven domains for full state and nothing for
  it, while nodesync's hash compare covers the GRAPH — so a joiner started empty and saw
  every collected object back on the table. `gettriggers` is on the ALWAYS_ALLOWED floor
  (the getnodes precedent: a request is floor, its reply is content and stays gateable);
  the payload is PRUNED to nodes that still exist (applyNodeTrigger never prunes, so the
  log accumulates every deleted id — and the prune is also what stops us answering with
  a scene we just STASHED); MEASURED at 559 bytes for a whole played round, so a plain
  object is right and golden rule 6's raw-bytes rule (about ~40k-element arrays) does not
  apply. THE MERGE: per node the entry with the newer `lastT` wins, ties keep ours, and
  the count travels WITH the stamp — right for Counter (re-stamps per bump), Latch
  set/reset (count zeroed, state in the stamp), Once (0-or-1 same instant) and random
  (ignores it). Exactly ONE thing stays approximate: a Latch's TOGGLE parity, already
  documented as re-basing on the next set/reset. **ARRIVING HISTORY MUST FIRE NOTHING**,
  and that is ONE number (`triggerHistoryAt`, 0 unless a restore happens) folded into the
  shared `staleTrigger` so every action family inherits it, plus three explicit calls
  where no cutoff exists (hudscreen/hudset/hudrows predate the shared one). Why the epoch
  and not just `actionSeenAt`: a joiner's nodes take their cutoff on the first tick, but a
  peer that LOADED THE SCENE AND SAT IN THE EDITOR before dialling has nodes first-seen at
  load time, so a pulse made in between is NEWER than the cutoff and would act.
  `updateDerivedPulses` is the one place a restored log could desync the NUMBERS (a joiner
  re-derives every past Delay/Once moment and pushes it into a Counter that already
  carries the bump) — it seeds the dedupe key and refuses, while a moment still in the
  FUTURE completes normally. No `handleDisconnected` cleanup, deliberately: the log is
  keyed by NODE, not peer.
- `src/lib/sim/` (36-sim, 1.22): buoyancy, jiggle, fluid tanks. ONE per-frame entry
  `sim/runtime.js tickSim` (a single Scene useTask line). **Buoyancy** (`buoyancy.js`,
  leaf) = per-collider sample grids (body frame, built in `createCollidersFor` with the
  colliders) as vertical SLABS, force applied AT each sample (righting torque for free),
  drag toward the W1 flow, heave damped 4x; applied per SUBSTEP in physics `stepInner`
  (initiator only — authority). Density is its OWN knob (`userData.physics.floats`,
  default 500 kg/m³): scene masses are authored for feel, so mass/volume would float a
  1 kg crate like a bubble; the force is scaled by mass so the draft is mass-independent.
  `waterQuery.js` is the ONE adapter to W1 — one `waterVolumes.list()` per frame
  (W1's query walks the scene without one) and the slab BOTTOM is probed (W1 answers null
  above the surface). Water objects with no physics are not fixed colliders.
  `splashWatch.js` ripples (W2) from POSES on every peer, no message. **Jiggle**
  (`jiggleCore` leaf + `jiggleRuntime`): a spring in the object's accelerating frame,
  drawn as a per-object vertex displacement (each jiggling mesh gets a MATERIAL CLONE —
  three re-uploads material uniforms only when the material changes between draws) and
  as bone springs; never writes the transform (works on physics bodies/VR grabs), bones
  parked through `parkAnimatedAtBase`. Source of truth = `jiggle` nodes (not
  animationTypes; the `particle` precedent). **Fluid** (`fluidCore` PBF leaf, run in
  `fluid.worker.js`; `fluidRender` SSF/points; `fluidRuntime`): `userData.fluid` replicates
  (objectParameters 'fluid', props undo), the particles are each peer's own; the SSF
  passes run inside the composite's onBeforeRender ONCE per frame per camera (the desktop
  pipeline renders the scene ~4x); the push on dynamic bodies is capped by the buoyancy
  model (raw water-mass reaction launched a 0.5 kg ball 25 m).
- `src/lib/lattice/` (111 DEFORM, the core lane): A LATTICE DEFORMER, non-destructive. `userData.lattice`
  `{n: [nx, ny, nz] 2..5, mode: 'tri' | 'bez', order?: 'pre' | 'post', box: {min, size}, p: [3 offsets per point],
  forms?: {name: offsets}, form?}` on any object bends every mesh under it (a built shape, the members of a group, the
  parts of a model). Each control point stores an OFFSET from its rest place, so an untouched lattice is all zeros.
  `latticeCore` = the maths, a pure leaf (ONE formula written for the CPU, as compiled-in GLSL, as uniform-driven GLSL
  and as TSL in `cinematic/fxCover.js`); `latticeRuntime` = the GPU half on `vertexDeform`'s one material clone per
  mesh (a mesh with several material SLOTS is cloned slot by slot: `addDeformer(..., {slots: true})`, and a deformer's
  `variant(material)` gives a lit and an unlit slot their own code); `latticeActions` = the write paths (one `props`
  undo entry, the existing `objectParameters` message with `parameter: 'lattice' | 'latticePt' | 'latticeForm'`, no new
  message type); `latticeEdit` = the cage and the gizmo on one point; `ai/latticeTools` = `deform_shape` /
  `shape_form` (the connector's `edit_shape {action: 'deform' | 'form'}`); `latticeMark` = the dirty flag, a leaf with
  NO imports so history, autosave and the appliers can raise it.
  · THE POSE IS NOT THE BLOCK: `lattice.p` is what a person authored (saved, sent); the pose is what is drawn (`p`, a
  blend on its way to a form, a clip's `lat.<i>.<axis>` / `lat.form.<name>` channels). A scrub never reaches a save.
  · WHAT FOLLOWS THE DRAWN SHAPE: the lit pass; the shadow passes (`customDepthMaterial` / `customDistanceMaterial`
  carry the block); EVERY OVERRIDE PASS (the Wireframe view, a draw-as mode, the selection outline's mask):
  `scene.overrideMaterial` draws all objects with one material, so that material gets `LATTICE_GLSL_ANY` once (counts
  and mode as uniforms, `lovOn` = 0 for a plain object) and each deformed mesh hands it its own lattice in
  `onBeforeRender`, then drops the bound program (`renderer.state.useProgram(null)`) because three uploads a
  material's uniforms only when the material or the program changes between two draws; `onAfterRender` puts "no
  lattice" back the same way. Picking = an instance `raycast` on a CPU copy cached per pose. BOUNDS = own
  `mesh.boundingBox` / `mesh.boundingSphere` (three's frustum test and `Box3.setFromObject` read them before the
  geometry's, so culling, Frame and fly-to follow while the SHARED geometry's bounds stay untouched): the cheap box
  that can only be too large while a pose moves (the geometry's box grown by `offsetRange`), the exact one after 12
  frames at rest; `mesh.getVertexPosition` deforms too, so a precise box follows. Array copies (`arrayRuntime`) take
  the object's shadow materials and hooks. Colliders do NOT follow until Apply.
  · ORDER (1.97): stored mesh -> modifiers -> subdivision -> lattice. The lattice bends WHAT IS DRAWN, last. A
  subdivided (or modified) object draws a derived surface in place of its cage (`subdivView.js`): that surface takes
  the cage's material (the lattice's clone), and in `subdivView.beforeRender` its shadow materials and its per-draw
  hooks too, and is never culled while the cage is bent (the cage's own bounds are not the surface's). Picking and
  boxes stay the CAGE's, bent (the surface never raycasts). So Apply subdivision / Apply modifiers under a live
  lattice keep the shape; Apply of the LATTICE bakes the stored mesh (the cage), and a live subdivision or modifier
  is then recomputed from the bent cage: close, not identical. Suite: `lattice-subdiv`.
  · DEFORMED ON THE FIRST FRAME: `tickLattices` runs before the frame is drawn and rescans when `markLatticesDirty`
  was raised (the object and group appliers, history's restore, autosave, an animated import) or an object joined or
  left the root (`childadded` / `childremoved`); each live owner's mesh count is compared every frame (a model's
  parts land after its root). The 30-frame scan is only the net (`latticeRuntimeForTest.lazy` shows it in a suite).
  · APPLY = ONE undo step: every mesh is committed through `commitMesh` (meshgeo: the same uuid on every peer, so it
  replicates, saves and undoes as a mesh edit), the block is removed first, all inside one history batch and one wire
  batch. THE COMMIT CARRIES NORMALS (111 deform-core-2): `meshgeo` has an optional `normals` field (raw Float32, one per
  vertex; absent or the wrong length = the receiver recomputes, as every mesh edit and every older build does), kept in
  history on both sides, so Apply keeps the source's hard and smooth edges bent by the Jacobian (`deformPoints`), an
  undo restores the source normals, and a corner the lattice does not move keeps its position and normal bytes (an
  un-deformed Apply changes no byte). A mesh that was drawn smooth is still marked `shading: 'smooth'` for the peer
  that recomputes. REFUSED IN WORDS (`latticeRefusal(uuid)`, a toast
  for a person, the `error` for the AI): an animated model (its save is the original file), an instanced or batched
  mesh, a block made with a newer version, and while a peer without the `lat` capability is linked (it would take the
  baked mesh and keep the block: a scene saved there would be bent twice here; the refusal ends "Apply when everyone is
  on this version, or keep it as a live deform."). Proof: spike shapes 2.3 / 4.3 (< 0.2 % of the pixels outside the
  deformed region change at Apply), 4.5 (un-deformed Apply = identical frame bytes), lattice-peers W.1-W.3 (the field
  on the wire, kept bit for bit, absent = recomputed), vitest `meshNormalsCarry`. Not carried: tangents and a second
  uv set (a normal-mapped import with its own tangents is shaded from derivatives after Apply).
  · VERSIONS: a block has no `v` while it is 1. `latticeIsNewer` (a higher `v`, an unknown mode or order, more than 5
  points on an axis) = MADE WITH A NEWER VERSION: `normalizeLattice` returns null, every writer leaves it as it came,
  nothing draws it, one toast says so; unknown fields inside a readable block ride along (2,000 characters).
  An OLDER build (1.89) keeps the block through open and save, for an animated model too (`userDataFields`, 59 T1).
  Suites: `lattice-core`, `lattice-peers`, `agent-lattice`, `lattice-old-peer` (OLD_APP_URL); vitest `latticeCore`,
  `latticeProduct`.
  · THE SECTION (111 deform-ui, `components/menu/inspector/DeformSection.svelte`, a lazy chunk after Array): every
  button is one of latticeActions' writes, so each is one undo step and the AI's `edit_shape {action: 'deform' |
  'form'}` (shape_form gained op `rename`, field `to`). LOCAL to the section: the preset last pressed, amount, axis,
  seconds, easing; the lit chip, the note and a half-typed name are dropped when ANOTHER object is shown (amount and
  axis stay: they are the person's choices). A form's name is stored lower-case (`formName`); `renameLatticeForm`
  keeps the list's order and does not rename timeline keys that name the form. Reset = apply "rest" in 0 s.
  · CONTROL POINTS ON THE GIZMO: `latticeEdit` puts the gizmo on a scene-root proxy (`isLatticeProxy`). On it
  `gizmo/faces.js` shows MOVE handles only whatever the tool, and the box style (D) falls back to its inner face.
  WHO TAKES A PRESS ON A DOT: while the gizmo stands on a point its handles do (the gizmo is asked first, a finger
  has no hover); while it still stands on the OBJECT the dot does, because the object's own handles can sit on the
  dots (style D's corner and face handles ARE a fresh lattice's corners and face centres: with `controls.axis` set by
  the hover no point of a 2 x 2 x 2 cage could be picked with a mouse). FINGER SIZES: a dot is 22 px of radius for a
  finger, 10 for a mouse (`latticeDotAt`, nearest wins, so dots closer than 44 px share); the puck's ground disc on a
  point counts its reach past the rim on SCREEN and gives a finger the whole slack (`rimPx`), since a ground disc
  seen from low is a few px tall and an object's disc keeps the reach counted in its own plane (measured at a 20
  degree view: 18 x 8 to 41 x 21 px for a finger on the object, 122 x 62 px and more on a point). Suite `deform-ui`
  measures each handle's whole hit region (longest run across and up-and-down) at 353x681, 718x587 and 770x837 by
  emulation; a mesh edit's undo restores triangles, not a primitive's shared vertices, so its Apply-undo row compares
  the SHAPE. The People list's `#peers-older-deform` line counts linked peers without the `lat` capability while
  the scene holds a lattice. Vitest `latticeForms`.
  · MOTION (111-deform-motion): the Animation window offers `latticeRowChannels` (a weight row per saved form, X / Y / Z
  rows for the picked point and the moved ones, at most 8 points); a fresh form row blends 0 -> 1, a point row moves
  0.25 m. REC armed + a control point let go of = `captureLatticeKeys` (keys at the playhead, also while the clip
  plays) AND that one point in the block, one history batch (only the dragged point changes, so a playing frame is
  not baked into the others). `key_object {space}`: 'absolute' (default) moves the object to its first position key
  in the same undo step, because a replay is `stands + (key - first key)` (R1); 'relative' adds where it stands;
  `changed {space, moved}` echoes it. Set form: the form is a `kind: 'form'` param (AnimationNode lists the target's
  forms); `resetPlayForms` snaps every object a Set form moved back to its block when `isLocked` leaves true. Suite
  `agent-deform-motion`.
- `src/lib/spawner.js` + `src/lib/transientObjects.js` (21-B B7): mid-sim body creation,
  which did not exist at all before — `startSimulation` walked `group.children` once, so
  an object created during a run was INERT. `createBodyFor` was extracted VERBATIM and is
  shared with `physicsAddBody` (the block encodes world-aligned starts with initialQuat
  compensating, hull-at-origin vs primitive-at-AABB-centre, sleep-off, and
  animated-becomes-kinematic — four conventions a second copy would drift on, which is
  why the extraction was gated on a byte-identical `physicsDebug` parity check).
  `transientObjects` is the LEAF holding `userData.transient` and, in ONE place, all four
  paths per-object state travels on: the wire (an additive field on the existing
  `duplicate`), sessions, autosave (until 1.90 a park/restore ritual, now a read-only `exportView`: the GLTF export has no
  per-child filter and hiding instead would lean on `onlyVisible`, the documented trap in
  reverse) and undo (nothing recorded). The sweep runs BEFORE stopSimulation's
  beforeStates loop, or the copies land in the transformSet undo entry and broadcast a
  `move` for an object that no longer exists. CAPS are enforced in the spawner and not
  trusted to node params: per-node maxAlive 32, a GLOBAL 200 across every spawner, 20 per
  fire, and a 100ms floor under the authored interval (a trigger EDGE is not a rate limit
  — a held key re-stamps several times a second). The `spawn` node acts on the stamp edge
  inside the actionSeenAt family; the INITIATOR spawns and peers receive the ordinary
  `duplicate`, so there is no new message type.
- `src/lib/exportView.js` (a LEAF, imports nothing) + `parkHooks.outermostPark` (fix-autosave-stamp-2, #797) — NO
  TEMPORARY SCENE STATE ACROSS AN ASYNC EXPORT. `exportView(root, {skip, patch})` is a READ-ONLY VIEW for a serialiser:
  each node on the path to a change is `Object.create(live)` with its own `children` (a stub: its own `userData`), the
  rest reads through to the live object. GLTFExporter, `traverse` and `clone` read `children` as an array only, so the
  bytes equal the old parked tree's and the live tree is never written. Use it instead of detaching or splicing the live
  tree; never `.add` to a view node; no await before the view is built (it stays a static import). Autosave passes
  spawner copies as `skip` and pristine kit roots as `packRefs.packStubPatches` (returns the stub userData). REMOVED:
  `transientObjects.parkTransientObjects`, `packRefs.parkPackPieces`, `packRefs.parkedRoots`. File exports leave drafts
  out of a view (`fileHandler` `draftsLeftOut`; `gltfBytesFor {dropLocal}` = `excludeLocal` without the note;
  `saveAs.saveSelectionAs` holds no lift across awaits). NESTED PARKS: `parkAnimatedAtBase` and `runParkHooks` go
  through `outermostPark`: the first holder parks, the last one out restores; a nested holder sees what was parked when
  the outer one began; a park hook is never re-entered. MODE-LENGTH LOOKS ARE PARK HOOKS: Isolate (`objectActions`), the
  camera preview marker (`cameraPreview`), recording's marker layers (`helperLayer`), cinematic stand-in materials
  (`cinematicView`; `createSwapper` is exported for the test). AI: no tool change. Suites: vitest `autosaveParks` (holds
  the real exporter open mid-walk), e2e `autosave-object-flows`, `pack-refs`, `drafts-leak`, `drafts-gate`.
- `src/lib/sharedLibrary.js` + `src/lib/transferLedger.js` + `components/editors/
  TransferLog.svelte` (ROADMAP 22 — THE EXPLORER LIBRARY REPLICATES AT LAST). The finding
  the batch rests on: **the library did not replicate AT ALL** — no message carried folders
  and none carried item rows, so a session agreed on WHICH SCENES EXIST (the manifest) and
  on nothing about where anything lives. R1 promotes the `.tp` FORMAT 2 shape
  (`folders[{id,name,parentId}]` + `items[{hash,name,kind,folderId}]`) into the LIVE
  manifest, both keys OMITTED when empty (the `labels` precedent) so a project that shares
  nothing is byte-identical to pre-R1. The SHARED SUBSET only — a private file NAME never
  leaves the machine, and a document that replicates whole on every edit must not grow with
  a library nobody shared. `PROJECT_FORMAT` 3: the zip is unchanged, but an older reader
  spreads the new manifest keys through and republishes folder ids its own import remapped
  away, which is what the gate is for (`remapSharedIndex` on open).
  · THE FLAG LIVES ON THE LOCAL RECORD, not in the document: `share?: mine|peer|no`
  (absent = LOCAL, which is the whole migration), plus `owner` and `wasShared`. NAMING:
  `imported` is PROVENANCE, `share` is DISTRIBUTION, and they are orthogonal.
  · TWO IDENTITIES: an item is its content HASH; a shared FOLDER id is NETWORK identity (an
  adopting peer creates it under that exact uuid, so every `folderId` resolves everywhere
  with no remapping — the one place this differs from a .tp import, which remaps precisely
  because a file must not collide with the library it lands in).
  · PLACEMENT CASCADES (locked): sharing a folder publishes its ANCESTORS, so every peer
  rebuilds the same tree. Clamping was tried first and is what made a shared folder look as
  though its contents had not arrived — they had, one level up. The trade the answer accepts
  is that an ancestor NAME travels, as placement only.
  · THE HARD PART: a whole-document latest-wins singleton with SEVERAL AUTHORS. Two peers
  pressing Share inside one millisecond each build a document from a view lacking the other
  row. Rather than per-row stamps (hudDocs argued that down), ONE WRITER PER ROW and the
  writer is whoever HOLDS the file (the peerVars rule): a publish carries every foreign row
  VERBATIM so it can never delete somebody else file; unshare is therefore authoritative;
  and a document missing a row of OURS makes us re-publish. It TERMINATES because
  `publishSharedIndex` is idempotent on CONTENT — the debounce is batching, not the thing
  that stops a storm. `at` must therefore be STABLE for an unchanged row.
  · TOMBSTONES (`manifest.removed`) exist only because ANYONE may unshare (locked): the
  publisher reconcile would otherwise resurrect anybody else removal forever. Self-pruning
  — a row whose stamp is newer has been re-shared, so its tombstone is spent, and there is
  no lifetime policy to invent. `unshareAuthority` keeps the owner-only rule as a LOCAL
  setting (the wire enforces nothing either way).
  · DELETE IS NOT UNSHARE. `manifest.deleted` is the LOG (what/who/when/thumbnail, capped
  200); each peer moves its copy to the HIDDEN shelf rather than destroying bytes, so
  Restore works from your own disk. Restore must also LIFT the tombstone or the row it
  republishes is filtered straight out. `recycleBinEnabled` / `keepRecycleBin` /
  `deleteWithoutConfirm` are LOCAL prefs; emptying reclaims BYTES ONLY, never the log.
  · BYTES: `assetShare` gained a CHUNK protocol (`assetstart`/`assetchunk`) — peerjs
  already chunks internally and a 12 MB message goes through intact, so slicing buys
  nothing for throughput. It buys per-file PROGRESS (peerjs own chunking is invisible), an
  INTEGRITY check on reassembly (the single-shot path stored a truncated file and served it
  on), and it un-pinned `MAX_SHARED_BYTES` from 5 MB to the Explorer own 25 MB import cap.
  Costs three surfaces a single send lacks: backpressure (pace on `bufferedAmount`), partial
  state (a stalled transfer is reaped) and ordering.
  · `assetmissing` is the NEGATIVE reply, and TWO CAPS not one: a request is ~40 bytes so
  requests are unlimited, while the cap sits on the SENDER outgoing bytes — capping requests
  meant three dead hashes starved every real download behind them.
  · `transferLedger` is a LEAF (stores + arithmetic, no protocol) so the aggregate maths is
  testable with no peer and no bytes. The summary is BATCH-scoped: counting every row makes
  the fiftieth download read 98% before moving a byte. `byBytes` says WHICH kind of
  percentage you are reading. `indicatorState` is the four-state sync convention
  (offline/idle/active/failed) and OFFLINE must not look like an error.
  Plan + as-built: cloud `plans/core/roadmap-22-shared-library-sessions.md` sections 5-8.
- `src/lib/mountedVolumes.js` (R22 round 13, a LEAF: svelte/store + idb + toast; `sessions`
  by dynamic import; `explorer.js` must NEVER import it) — MOUNTED PROJECT VOLUMES: saved
  projects browsed as roots of their own ABOVE Library. Store
  `[{id, sessionId, name, folders, items, dirty, rev, at, missing?}]` persisted under ONE
  idb key so mounts AND their buffered edits survive a reload. Namespace
  `'vol:<id>[:<folderId>]'` threaded through ONE derived scope in Explorer.svelte, never
  sprinkled startsWith. LOCAL BY CONSTRUCTION: volumes live outside `explorerItems`, so
  `publishSharedIndex`/`itemByHash`/prefab refs keep their invariants for free (suite-
  asserted, not believed). Edits are BUFFERED (rename/move/delete/copy-in set `dirty`);
  `saveVolume` rewrites the session record's `payload.library` via `writeSessionLibrary`
  and compares `rev` so an edit made DURING the save stays dirty. Copy OUT = ordinary
  `addItemFromBytes` (hash-deduped); a whole FOLDER cannot cross the boundary. Dirty
  unmount navigates you TO the volume, offers Save and unmount (PRIMARY, takes Enter -
  deliberate inversion of the strip's destructive-primary rule) / Discard / Cancel, then
  returns you unless you navigated meanwhile; `placeStillThere` decides "is this key still
  a place" BY SHAPE (uuid = library folder, else pseudo-root). A mounted SCENE opens into
  the viewport through fileHandler's `openScenePayload` (the loose-.tpscene path made ONE
  exported flow, guard first, unsaved-but-saveable identity, NO name suffix - the name is
  the key a later save files under); other kinds still ask to be copied into the Library.
  Entry points: `#explorer-mounts` (add row pinned TOP, own scroller), `.session-mount`
  beside Open in the Sessions manager, and the picker's `Import project (.tp)...` which
  imports AND mounts through `importProjectAsSession`. Disk-folder mounting is a LATER
  provider behind the same namespace (`showDirectoryPicker` is Chromium-only and
  undrivable by Playwright - project mounts live in idb, which is why they came first).
- `src/lib/storageUsage.js` + `components/menu/StorageModal.svelte` (R22 round 13, a
  LEAF) — WHAT IS USING THE DISK. The whole app has ONE flat idb store, so the scan is
  `idbKeys()` + prefix classification; `explorer:blob:*` splits by shelf (Library files /
  Hidden versions / recycle-bin membership via `deletedLog`), `session:*` by
  `payload.library` (scenes/projects). THE SCAN NEVER READS BLOBS (`item.size` mirrors
  `blob.size`; reading them pulled 25MB/file into memory to learn a number in the index)
  and every idb read is BOUNDED (`safeGet` - `idb.js` settles only on the request's own
  onsuccess/onerror, so an aborted transaction leaves a promise pending FOREVER; the real
  fix, settling on the transaction's onabort too, is still owed in idb.js). Reclaim goes
  through each owning module's OWN deleter, never a raw idbDelete; `explorer:index`,
  `project:manifest` and any hash in `keepableHashes()` are refused BY THE LEAF with the
  reason rendered (the tick is a courtesy, `reclaimRow` is the rule). Selection reconciles
  against ROWS across a rescan, never a clock. Three entry points: the header chip, the
  Explorer background menu, Settings > Explorer. `deletedLogEnabled` (LOCAL, default ON)
  gates the Deleted LOG - a Bin|Log `tp-seg` toggle INSIDE the Deleted view (the bin holds
  what it can restore, the log holds the record; OFF hides, never clears - `manifest.
  deleted` replicates whole, so a local pref that pruned it would delete other people's
  record and strand restorable bytes).
- `src/lib/shareDownload.js` (a LEAF, imports nothing) + `Explorer.svelte` — WHO SHARED A FILE, AND THE DOWNLOAD
  QUESTION. A Library record whose bytes came from another participant keeps a LOCAL `sharedBy {id, name}`: the peer the
  bytes ACTUALLY came from (`assetShare.landBytes` from the transport sender, never the row's `owner`, which is only what
  the shared index claims and any participant can write); `sessionVolumes.copySessionItems` stamps the host; a Duplicate
  carries it (an unstamped peer row copies as an unnamed stamp). It is never in the shared index (rows are built field by field). `owner` could not
  hold it: every unshare clears `owner`, and `wasShared` is also set on our own file. The Explorer shows "shared here by <name>"
  on the card and the list row and "Shared here by <name>" in the item menu (`sharerName(item, roster, myId)`: the
  roster's current name for the stamp's peer, else the stamp's name, else `peer <id4>`; never the reader's own name;
  cleaned and capped at 40). A row with no bytes here yet names nobody ("another participant"). Download of such a file whose cleaned name ends in a type on `ACTIVE` (the one list) asks in
  the Explorer's own strip (`askInExplorer`; `focusNo` starts the keyboard on Cancel), once per `<id>:<hash>` per page; a
  selection saved as one .zip asks one question; your own files never ask. A record stored as text under another kind's
  name reads "kept as text" and downloads with `.txt` added (`keptAsText`, decided from the RECORD so the row and the
  download agree). Every name handed to the browser goes through `cleanFileName` (separators and `:` to `_`; control,
  direction and zero-width characters removed; no trailing dots or spaces; 120 characters, keeping the extension).
  AI: `files` list rows carry `sharedBy` (the same name, a read); the question is the person's, in the tab. TRAP for tests: the browser
  cleans a suggested file name itself, so assert the anchor's `download` value too. Suites: vitest `shareDownload`,
  e2e `share-download` (two peers).
- `src/lib/svg/svgSanitize.js` (81 X2) — the SVG allow-list sanitiser: the output is BUILT from tables, `<style>` / `class` are RESOLVED into attributes
  and not written, and it is a FIXED POINT (`isSanitisedSvg`). Limits `SVG_MAX_BYTES` (2 MB) and `SVG_MAX_CSS` (256 KB); every loop is LINEAR
  (no regex lookbehind, Safari < 16.4; the 2 MB timing rows assert 2x size <= 3x time). `svg/svgItem.js` is the one lazy chunk that draws or reads a
  library SVG, and re-sanitises first. `explorer.js` `svgKindOf` decides: a record is kind `svg` only while its bytes ARE the sanitiser's output, else
  `text` (nothing draws it), so a peer's bytes are held to the list in `writeItemNow`. Never import svgItem from explorer.js. Suites vitest `svgSanitize`, e2e `svg-explorer`.
- `src/lib/explorerView.js` (R22 round 9, a LEAF — stores + arithmetic, imports NOTHING
  from the Explorer): THUMBNAILS OR A SORTABLE LIST, plus the bin's grouping. The column
  model is DATA (`LIBRARY_COLUMNS` / `DELETED_COLUMNS`, `columnsFor`) and `sortEntries` is
  a PURE comparator, so the part that is easy to get subtly wrong is testable with no
  browser (the `transferLedger`/`hudArrange` shape). Everything LOCAL — a view mode is a
  fact about this screen, so it never replicates, saves or undoes.
  · **THE MODE IS GLOBAL; COLUMNS AND SORT ARE PER VIEW.** One segmented control in the
  header must not appear to do nothing when you walk into another folder. Columns cannot
  be shared: the bin owns two the library has no value for (deleted by / deleted at) and
  the library owns ones a log row cannot answer — a bin row has NO SIZE (the log records
  what a file was, not how big it was, and after a purge the number can never be derived)
  and its "added" date IS its deleted date. `explorerColumns` stores the VISIBLE keys, so
  a column added later shows by default instead of being suppressed by every saved set.
  · TWO SORT RULES beyond the obvious: **folders first whatever the sort** (a folder is a
  place, a file is a thing — interleaving by size makes a tree unnavigable) and a TIE
  falls back to name then id, INDEPENDENT of direction. `Array.sort` is stable, so an
  unbroken tie keeps whatever order a five-branch derivation produced, which is not an
  order two peers looking at one project can agree on.
  · **THE SORT IS APPLIED IN `gridEntries`**, the ONE array Shift-ranges, the arrow keys,
  Ctrl+A/I and the marquee all read their order from — sorting only where the rows are
  drawn leaves a Shift-range picking cards from two rows away. Thumbnails keeps its
  existing order, so that mode is byte-unchanged.
  · The rows live in `Explorer.svelte`, deliberately NOT a component: a card and a row
  share nine handlers, six helpers and the inline-rename snippet, so a component would
  need thirty props and the two would drift on the next behaviour added to either. Every
  interaction IS the function the card calls. A `<table>` because a sortable grid of
  columns is one — the head and every row agree on their widths for free.
  · THE BIN: `groupByDeleter` renders as collapsible SECTIONS, not navigable folders (a
  bin is read by COMPARING who threw what away, and a folder you must walk into and back
  out of to compare is the one shape that makes that harder); nothing is minted, the
  cards' own no-CRUD rule. "Deleted by me" first, and an UNATTRIBUTED row (empty peer id)
  gets its own section and sorts LAST. `tp-seg`/`tp-seg-btn` in `ui.utilities.css` are the
  app's first shared segmented control — ToolboxWindow's `.tbx-seg` is styled by the shell
  it lives in, so it could not be reused; the armed half is driven by `aria-pressed` so
  the styling and the accessibility tree cannot disagree.
  · **R22 ROUND 11 — THE HEADER BECOMES A REAL ONE**: `explorerColumnWidths` and
  `explorerColumnOrder`, both LOCAL and both PER VIEW for the reason above (a width keyed
  by column name is meaningless across two different column sets). Order is a key ARRAY
  and an unmentioned column keeps its own index — the append-not-hide rule the visible set
  already states, which is what decides the fate of a column added in a later release.
  `orderColumns` PINS NAME FIRST and that is a decision: the name cell is also the row's
  drag handle, its inline-rename target and where its status dot lives, so it is the row's
  identity rather than one of its facts (Finder pins it too). `toggleColumn`'s canonical
  re-sort is now only about MEMBERSHIP; `orderColumns` decides what is drawn.
  · **THE SPACER CELL, and why a resizable table needs one.** `table-layout: fixed` shares
  any SURPLUS out across every column that declares a width, so a drag was silently undone
  by the layout the moment it left room over. MEASURED with the spacer removed: a 72px
  column renders 129px, dragging it +60 lands at +85, and the NEIGHBOUR moves 136 -> 123.
  A trailing auto-width cell absorbs the remainder instead, the table's `min-width` is the
  column sum, and that is what makes `.ex-list` (never the page) scroll sideways. Body
  cells carry `data-col` so a reader can skip the spacer by construction.
  · A header press SORTS; a press that TRAVELS reorders — one control, two gestures, the
  rule the mesh and UV editors keep — and the click that ends a drag is suppressed
  (the marquee's hazard 3). It is a POINTER gesture, not HTML5 DnD, because the Explorer
  already uses DnD for cards and a header dragstart would look like one to every drop
  target. The grip is 7px ON the boundary, double-click FORGETS the width (rather than
  storing the default, so a later default change still reaches it), and the header menu
  grows "Reset widths and order" only when there is something to reset.
  Plan: cloud `plans/core/roadmap-22-shared-library-sessions.md` section 10.
- **R22 ROUND 36 — DELETED KEEPS ITS STRUCTURE** (`sharedLibrary.js` bin section +
  `explorerView.js` + `Explorer.svelte`'s bin; plan + as-built: cloud
  `plans/core/pending/22-deleted-folders.md`). THE FINDING: `explorer.deleteFolder` DESTROYED
  locally and wrote NO tombstone and NO log row, so a peer on `shareNewFiles: always` stripped
  the departed rows to `wasShared`, claimed them as `mine`, republished — and the deleter
  adopted its own folder back and auto-downloaded its own files ("deleting a folder recreates
  it"). Delete now goes through ONE path and it is the bin's: `deleteItemsToBin` /
  `deleteFolderToBin` write a log ROW per file AND per folder, the TOMBSTONE, and the APPLIED
  mark, in one publish. `explorer.deleteFolder` (the destroyer) survives for `clearLibrary`-
  class callers only; `removeFolderRecords` is the records-only half a bin move and a peer's
  applier need.
  · THE LOG GREW TWO FIELDS AND ONE ROW KIND, nothing else on the wire: every row carries
  `folderId` (its parent AT DELETION TIME; absent = an old row) and `path` (ancestor names,
  a DISPLAY FALLBACK for a folder gone from both the library and the log — the thumbnail's
  argument); a FOLDER ROW is `hash: 'folder:' + id, kind: 'folder'` (the `'prefab:'`
  precedent) whose `folderId` is its parent. Same key, same cap, same latest-wins array.
  · THE BIN IS A TREE (`buildDeletedTree`, PURE, takes `$explorerFolders` as an argument for
  the get()-registers-nothing rule): a node is a DELETED FOLDER (a row — restorable, may be
  empty) or a GHOST (still in the Library, but deleted rows point at it — somebody walked in
  and deleted the contents; a place, not a thing to restore). Resolution log row → live
  folder → unresolvable; an unresolvable ancestor ends the chain at the root. `activeFolder`
  walks INTO it (`'deleted:<id>'`), cards are `deletedfolder:<id>`; `'deletedlog'` is an
  ALIAS now (turns `explorerBinShowSpent` on, lands in `'deleted'`) — round 13's "the log is
  a place" ruling reversed, because a checked menu entry + an icon button IS a view flag and
  a navigable bin would otherwise need a parallel `deletedlog:<id>` namespace. Two LOCAL
  prefs: `explorerBinLayout` (tree | plain) and `explorerBinShowSpent`; the Bin|Log strip
  (which cost a row of grid height) is gone, replaced by `#deleted-log-toggle` at the right
  end of the breadcrumb plus the same toggle as a checked menu entry, so the breadcrumb being
  hideable hides no way in. `DELETED_COLUMNS` gained `location`, and `explorer:columnsSeen`
  is what finally makes "a column added later shows by default" TRUE (visible-keys alone
  cannot tell "added later" from "hidden on purpose").
  · RESTORE PUTS THINGS BACK WHERE THEY WERE, recreating the way there (`ensureRestoreTarget`):
  live folder → use it; else the log's folder rows are recreated upward under the SAME ids
  (network identity, so every peer's `folderId` resolves with no remapping), `mine` unless
  `localOnly`, their rows consumed, tombstones lifted; else the root. A `localOnly` row
  restores LOCAL (it used to be marked `mine` — restoring a private deletion SHARED it).
  `restoreDeletedFolder` takes the node, its folder rows and every HELD item under it; spent
  rows stay in the log pointing at the now-live folders (they show under ghosts).
  `purgeDeletedFolder` reclaims bytes under a node and drops only folder rows with no item
  rows at all — a folder that held something keeps its row so its files have somewhere to be
  listed. `partitionDeleted`: a folder row is in the BIN when a held item is under it OR it
  has no item rows at all; without the second clause the default empty-on-load left a bin of
  empty folders every start.
  · THE PEER SIDE, two rules in `applySharedIndex`: (1b) a LIVE row for a hash we hold HIDDEN
  with `share: 'no'` and its deletion in `appliedDeletes` is a RESTORE — un-hide it, then the
  ordinary adoption ("restored files do not appear for peers": step 2 found the hidden copy
  and never un-hid it, and its log row was gone, so it was invisible everywhere); the
  three-way condition keeps a hidden old scene version (21-G7) from surfacing because a peer
  shared the same bytes. (2) folder rows are applied AFTER the item rows of the same document
  (`appliedDeletes` keyed `'folder:'+id`): nothing visible left in the subtree → the folder
  RECORDS go (no blob touched, hidden items keep their `folderId`); something left (a local
  file the deleter could not see) → the folder STAYS marked `share: 'no', wasShared: true`,
  which the `always` sweep skips and `projection()`'s ancestor cascade STOPS AT (carrying it
  as an ancestor would republish it with a fresh stamp that beats the tombstone — the
  resurrection this batch exists to stop). `shareFolder` and a restore into it lift it.
  · TWO LATENT BUGS FOUND ON THE WAY: `patchRecord` writes `explorerItems` ONLY, so the
  shipped hide-then-patch order in `deleteSharedItem` and the applier was a silent no-op —
  every deleted copy sat on the hidden shelf still marked `peer` (the projection carried its
  row forward verbatim). Patch first, then hide. And `deleteSharedItem` now `noteApplied`s
  its own hash instead of waiting for a sweep to notice "nothing here to hide".
  · WORDING: the spent-row label "Nobody here holds the bytes" read as a fact about the
  session; the record is THIS machine's (rows whose bytes were reclaimed HERE, unknowable for
  a peer) so it is "Cleaned up on this device". The share-ask box "Do this for new files from
  now on" under-described `always` (it reaches every file still local too) → "Apply to all my
  files, now and from now on"; behaviour unchanged by ruling. The private-scene Users row
  drops its permanently-grey Watch — 21-G5's disabled-with-the-reason is for a control that
  will work again; this one never can until they share, and Request access beside it is how
  you ask.
  · "CLEAR THE LOG" CLEARS THE LOG (`clearDeletedRecords`): only the rows spent HERE go —
  item rows with no bytes on either shelf, folder rows whose files are all gone — and every
  restorable row stays; it used to run `emptyDeletedLog`, the bin's destructive act, which
  keeps the "Empty Deleted" name that says so.
  · RESTORE BY DRAG: a bin item or a real deleted folder node dropped on a Library folder
  card, a tree folder row or the Library root restores it THERE (`restoreDeletedItem(hash,
  {into})` / `restoreDeletedFolder(id, {into})` — the gesture is the answer to the question
  Restore would otherwise decide); a ghost node is not draggable. "Plain list without
  folders" is a checked toggle beside "Show cleaned-up files" (off = the tree).
  · `sceneNameShared` (projectManifest) ALSO READS THE SHARED INDEX — the user's rule: "if
  the file is shared, you open it and anyone can join from peers; if the file is not shared,
  you get the prompt to edit privately or share". A `.tpscene` that rode `manifest.items`
  opens as a ROOM with no ask; the ask is for a file that never left the machine. (Ruled,
  reverted and re-applied the same day once the wording was checked with the user — the
  first reading of the report had inverted it.)
  · Suite `deleted-folders` (two peers) measures the COUNTERFACTUAL: with `always` armed on
  the peer, 3.5 s after the folder delete the deleter has no folder, no visible file, an
  empty index and nothing being pulled. KNOWN AND LEFT: `localOnly` rows travel in
  `manifest.deleted` like every row (a local file's NAME reaches peers on deletion, since
  round 7 — a private log would strand this machine's bin when a peer's document wins), and
  hidden old versions of a deleted-for-everyone scene stay on the shelf indefinitely.
- **R22 ROUND 36 (ROOMS) — THE UNNAMED WORLD IS A ROOM WITH AN IDENTITY** (`peerScenes.js`
  `roomOf`/`roomCtx`/`elsewhereThan(map, mine, peerId, host)`; map + as-built: cloud
  `plans/core/pending/22-scene-rooms-map.md`). THE FINDING: the room gate was only-on-evidence
  — two rows were elsewhere only when BOTH named a scene and the names differed, so an EMPTY
  scene gated nothing. Right for a joiner adopting the host's content over the handshake
  without learning its name; wrong the moment a session holds a named room AND an unnamed one,
  which is exactly what Share scene produces: the sharer's row becomes `{scene:'Secret'}`,
  the host who never saved still says `''`, both gates read them as one room, and every edit
  crossed (measured: 1 -> 3 objects on BOTH sides with nobody pressing Go to). The
  share-or-stash table's row 4 said it out loud ("an unnamed scene cannot be ISOLATED").
  · THE RULE, four lines: P -> `PRIVATE_SCENE` (equals nothing) · N(S) -> S · U -> THE HOST'S
  ROOM (the host's named scene when known, our own when we host, else `''`) · absent -> `null`,
  no evidence, allow. `host` is `$sessionHost` (null = we host); OMITTING it keeps round 35's
  semantics for a caller written before rooms (none left). Two sentinels, asserted different:
  `UNNAMED_ROOM = '(the session)'` for the popover (which branches to a **Join** button —
  `joinSessionWorld()` = `rejoinSession({world: true})`, generalised beyond privacy) and
  `UNNAMED_ROOM_TOKEN = ' unnamed'` for the share-or-stash table, which is written in names and
  reads `''` as no evidence in three places; `sessions.js` keeps its own copy (cycle) and
  `asRoom` trims everything BUT the token — the plain `.trim()` minted a scene literally named
  "unnamed" that a joiner adopted (connect-decision went 4 red). Row 1's adoption and
  `askConnectDecision` take the NAME, never the label. `roomsOfSession` and the popover's
  untitled bucket resolve with the same exported `roomCtx`, so they agree by construction.
  · THE ORDER OF A SAVE IS LOAD-BEARING NOW: `saveSceneAsLevel` announces `sceneadopt`
  BEFORE `currentLevel.set` publishes the new row — under the resolver a saver whose row has
  already moved is elsewhere from every room-mate, so the send gate withheld the name and a
  receiver would have dropped it (`scene-adopt` went 19/8 red on the first pass). Receivers
  see manifest -> sceneadopt -> atscene on one ordered conn — and `applyRemoteSceneAdopt`'s
  own late re-check (two dynamic imports after the dispatcher's synchronous gate, by which
  time that atscene has landed) accepts a sender standing in the scene it just announced.
  · WHAT DID NOT FOLLOW from the map: an unnamed joiner with work resolves INTO the host's
  room, so it is not a split and still takes the connect decision (`scene-isolation` §2);
  row 4 folds into rows 2/3 only for the unnamed-HOST case.
  · Suites: `scene-rooms-truth` (one page, the resolver's whole truth table, 83) and
  `scene-rooms-matrix` (two peers, transitions T3/T5/T8/T9/T10/T11/T14 with the invariants
  measured after each, 42); `private-scene` §4's "an unnamed peer is nobody's elsewhere"
  was row 4's reading and asserts one Go to now.
- `src/lib/filePreview.js` + `components/editors/FilePreviewWindow.svelte` +
  `components/editors/AudioPlayer.svelte` (R22 round 11) — THE PREVIEW WINDOW STOPS BEING
  AN IMAGE VIEWER. Image, audio, 3D or a folder, with arrows that walk the folder the
  Explorer is showing. The leaf holds the walk (`previewWalk`/`stepPreview`/
  `previewPosition`/`previewFaceOf`) and the two overlay prefs; the window is chrome.
  · **THE SIBLING LIST IS PUBLISHED, NOT DERIVED.** "The files in this folder, in the order
  you can see" depends on the filters, the search box, the view mode and the sort — a
  question only the Explorer can answer — so it publishes `previewSiblings` off
  `gridEntries` (the ONE array the grid is built from) and the window reads it. The
  `noteMarkers` shape; deriving it twice would be a copy guaranteed to drift.
  · The walk holds FOLDERS plus previewable files and CLAMPS at the ends — an arrow that
  wraps to the start is indistinguishable from a dead one. A text file or a `.tpscene` has
  no face (one opens the code editor, the other replaces the world), so stepping goes past
  them. Enter walks the EXPLORER into a folder and Backspace back out, and it WAITS for the
  republish rather than guessing at a delay: the first version used 80ms, measured empty
  and CLOSED the window it had just walked into.
  · **PASSTHROUGH STANDS THE PANEL DOWN, NOT THE BODY** (see the gotcha). The header, the
  settings pane and the resize grip opt back IN, because a click-through header is a window
  you cannot get rid of. `previewOpacity` is a SEPARATE setting from `previewPassthrough` —
  "how loud is it" and "can I still work under it" are different questions and wanting one
  without the other is the normal case in both directions.
  · `AudioPlayer.svelte` is an `<audio>` ELEMENT, not a Web Audio graph: duration, seeking,
  buffering and loop are the element's job, where a `AudioBufferSourceNode` would have to
  decode the whole file before it could say how long it is. SLIM AND WIDE whatever the
  window's height — the strip is fixed and the space above it is left empty. It is a
  COMPONENT because the Properties pane wants the same player (the ModelPreview precedent
  one kind over), and `routeOutput` is the NAMED SEAM the unmerged `feat/22-audio-engine`
  changes in one line to ride the `sfx` bus. Space plays through a DIRECT capture listener
  (panel chrome swallows delegated handlers).
  · THE NAMES: the store is still `imagePreviewTarget` and the DOM id still
  `#image-preview-window` — four suites and every caller address them, the 21-G1 ruling
  (the user-visible word changes, the identifiers already written down do not). Only the
  COMPONENT file was renamed, so a reader looking for the audio player finds it.
  · **R22 ROUND 12 — MULTIPLE WINDOWS, AND THE 3D FACE.** `previewWindows` (in fileWindows)
  is the truth and `imagePreviewTarget` survives as a SETTABLE custom store over the newest
  entry, which is what keeps every caller and those four suites working; the pref
  (`previewMultiWindow`, LOCAL, OFF) decides whether a second open REPLACES or ADDS. Two
  rules make adding livable: the same source RAISES rather than duplicating (`previewRaise`
  — the 21-I3 modelPreviewRaise ruling verbatim) and a new window CASCADES, or they all
  land on the one saved rect and only the top is findable. The FIRST window keeps the DOM
  id and the `imagePreviewWin` dragWindow key; the rest are `-<n>` and `:<n>`, and every
  one carries `data-preview-id`.
  · A library OBJECT double-clicks into this window now (not `ModelPreviewWindow`), with
  `previewShowStats` (ON) surfacing ModelPreview's tris/verts/meshes and `previewAutoRotate`
  (ON) driving its `autoSpin`. The "stops where I stop rotating" half needed NO code:
  ModelPreview's drag is pointer-CAPTURED with no inertia, so the spin was the only thing
  carrying it on. `ModelPreviewWindow` survives for the PREFAB shelf's own 3D preview — a
  prefab is not a library file and has no place in a folder walk — and `previewSuspended`
  now also stands the Properties inline preview down for an object shown here, which is
  the same two-contexts-one-asset hang 21-H2 hit.
  · The cog OVERLAYS the body (absolute, under its own cog) instead of shoving it down.
  · **R22 ROUND 13 — THE MODEL IS THE SWITCH, AND THE VIEW IS NAVIGABLE.** A press that
  does not TRAVEL toggles the turntable and one that does rotates it (the 4px marquee slop,
  the same one-control-two-gestures rule the mesh and UV editors keep), so nothing has to
  be aimed at. **A DRAG ONLY PAUSES IT** and it picks up on release — an earlier pass had
  dragging switch it off on the reasoning that you had taken over, and the user's rule is
  better: nudging the model to see the other side must not silently cost you the thing you
  turned on. Full DCC navigation: left orbits, MIDDLE or Shift+left pans (scaled by
  distance, so a pan covers the same screen at any zoom), the wheel dollies (CLAMPED, or a
  trackpad flick loses the model with no way back), double-click goes home.
  · `previewAutoRotate` is the DEFAULT each preview seeds from as it opens, not the live
  state — that is per window (`spinning`), which is what lets one window spin while another
  from the same default does not. The cog still reaches the open window, because a setting
  you can watch do nothing is a dead control.
  · The mesh facts run along the very bottom and the gesture tip sits above them on the
  left; the tip is gone while the model turns (a tip is guidance for when nothing is
  happening) and BOTH go below full opacity — a faded window is a REFERENCE, and chrome is
  the first thing in the way of one. `input.tp-check` throughout the cog.
  · **R22 ROUND 15 — THE PREVIEW PLAYS ANIMATIONS** (`AnimationPlayer.svelte` +
  `previewAutoPlay`/`previewFps`/`frameCount`/`frameAt`). THE FINDING IT RESTS ON is older
  than the request: `parseObjectFile` returned `gltf.scene` and DROPPED `gltf.animations`,
  and that is the one parse path the Explorer, its thumbnails and every preview share — so
  an animated .glb has been arriving in this app inert since the library was written (FBX
  was unaffected only because FBXLoader hangs its clips on the object itself, which is now
  what the glTF path does too). The mixer lives in `ModelPreview` beside the render loop
  that advances it, and the transport is presentation with three callbacks out — the
  AudioPlayer/ModelPreview split one domain over. PAUSE IS `action.paused`, never "stop
  updating the mixer": freezing the mixer looks identical while nothing else moves and
  jumps the pose the moment you resume. FRAMES ARE DERIVED — a glTF clip is keyed in
  SECONDS, so the count comes from the animation editor's own `animationFps` (the one
  convention in the app) and the UI names the rate rather than hiding the assumption.
  Stepping WRAPS, because playback loops. "Same player style" is kept by SHARING THE
  STYLESHEET (`tp-tr-*` in ui.utilities.css, the `tp-seg`/`tp-check` precedent), not by
  copying it.
  · A STEP PAUSES IN THE ANIMATION TRANSPORT AND DOES NOT IN THE AUDIO ONE, deliberately:
  a frame you cannot see because playback ran past it is not a step, while holding "." on a
  sound IS the fast-forward that was asked for. Nothing ever plays backwards — both keys
  leave the element playing FORWARD from where they land.
  · KEYS (round 16/17): Space plays either transport · `,`/`.` step (a frame, or a second)
  · `R` this window's turntable, `I` the shared statistics · audio adds up/down for five
  seconds, Home/End, 0-9 and M/L. The up/down pair is a DEPARTURE from the web convention
  (volume) taken at the user's ask, and defensible here: the volume has a slider two
  centimetres away while finding a moment in a file is why the window is open.
  · **"TYPING" IS NOT "FOCUS IS ON A CONTROL"** — the window's key handler treated every
  `INPUT` as a text field, so touching the transport's own slider silenced every shortcut
  in the window. A range, a checkbox and a button are controls; only a text input, a
  textarea or a contenteditable is typing. The one exception kept on purpose: a focused
  range still owns the ARROWS.
  · **R22 ROUNDS 19-28 — THE CORNER, THE HEADER, AND THE TRANSPORTS.** The corner row holds
  ONE reading: the mesh facts if the statistics are on, the gesture line if they are not
  (they default OFF, so a fresh preview greets you with what to DO). The gesture line
  PERSISTS — round 14 made it an onboarding prompt on the standard every 3D viewer follows,
  and round 19 changed what the line IS, so a row that empties itself after your first
  click just looks broken. Both readings sit at the very bottom, UNDER the animation
  transport the way a sound's filename sits under its strip, and both stand down below full
  opacity — as does the transport itself, a faded window being a reference.
  · OPACITY IS LOCKED for sounds and folders (disabled with the reason, the Users-popover
  rule): fading exists so a window can be a reference over the scene, and a sound has
  nothing to see through.
  · THE HEADER HAS A RANKING and its walk is anchored LEFT — see the gotchas for both the
  overflow rule and the counter that must not move. The order is walk / filename / zoom /
  cog / close, and the zoom trio leaves first because the wheel and a double-click already
  do its whole job.
  · PANNING survives a zoom-out (the stranding gotcha).
  · OPACITY, third and final placement: on the CONTENT, with the panel's and the body's
  backgrounds transparent, so the header and the cog keep their own strength. See the
  ancestor-opacity gotcha for why no other arrangement can express that.
- `src/lib/saveAs.js` (R22 round 11) — "SAVE AS…", AND WHAT A PREFAB IS MADE OF. A prefab
  was a JSON snapshot in IndexedDB, not a file, so "prefab (.glb)" had nothing to mean.
  **A PREFAB RECORD MAY NOW CARRY A `format` AND THE FILE'S OWN `bytes`**, with the
  ObjectLoader snapshot as the DEFAULT — because the user's no-conversion rule ("3d objects
  automatically placed as existing format, .tpscene are placed as .tpscene") only works if
  a prefab ALREADY IS one of those formats when it travels.
  · **THE BYTES RIDE BESIDE THE SNAPSHOT, NEVER INSTEAD OF IT.** The thumbnail, the
  Properties 3D preview, the facts block, the VR sleeve, drop-at-the-cursor and undo all
  read `element`, and every one would have gone blank otherwise; `instantiatePrefab` stays
  synchronous for every format. It is the rule this codebase already keeps for animated
  rigs and material arrays. The bytes exist for the two things a snapshot cannot do: hand
  the file back in its own format, and reach the Library without being converted.
  · `SAVE_AS_FORMATS` is the catalog as DATA (the `buildObjectMenuItems`/`hudActions`
  shape) so the object menu's `Save as…` submenu renders FROM it and neither can drift.
  Each tooltip says what its format KEEPS **and what it drops**.
  · `sessions.buildSelectionPayload` is the .tpscene of a SUBTREE — objects, their clips,
  their flow graphs, their shader graphs and the joints whose BOTH ends are in the set;
  NOT the world (sky, look, gravity, music, HUD, game stay with the scene they belong to).
  Kept SEPARATE from `buildSessionPayload` deliberately: that one is on the hot path that
  decides "has this scene changed" (sceneSignature) and an `only` flag there is one branch
  from a wrong verdict. `fileHandler.gltfBytesFor` is the same export ritual handed back as
  bytes. A .tpscene prefab's DOCUMENTS follow the objects asynchronously, keyed by the uuid
  map the parse already builds — which is why `buildPrefabElement` gained `keepUuids`
  (three's `clone()` mints fresh ones, and the documents are keyed by uuid).
- **WINDOW CHROME, R22 ROUNDS 20/25/26/28**: the Explorer header reads filter -> view ->
  transfers (the first two both change what the grid shows; the log is about bytes moving
  between machines and was interrupting them), and every floating header — the Explorer's,
  the preview's, the object list's — sheds its expendable pieces on a MEASURED width while
  keeping the way out. `windowFocus` spends its five-slot z band (40..44, under the hud at
  45) on the TOP of the stack rather than clamping it, so the windows you have just been
  using stay strictly ordered and only the deep ones share; `windowTabs.groupFloor` takes
  the worst case across a group's members. All four are in the gotchas.
- **ROOMS ARE CONTENT PARTITIONS (R22 round 30, the whole arc)** — `peerScenes.js` grew
  from presence into the partition: `ROOM_SCOPED` (a mutable Set of 67 message types —
  object lifecycle/geometry incl. clearscene, flow documents+runtime, every scene
  singleton, locks, session proposals) is withheld from peers demonstrably elsewhere on
  the SEND side (peerHandler's broadcast gate = STREAM_TYPES ∪ ROOM_SCOPED), the RECEIVE
  side (`canApplyByRoom` right after the capability gate — the backstop against older
  builds and a foreign clearscene) and the REPLY side (nine full-state replies answer
  `sameRoomOrUnknown` only). MESH-WIDE stays: chat, ALL presence (**atscene may never be
  gated — it is the gate's own evidence**, and it sits on cloudHooks' ALWAYS_ALLOWED
  floor for the same reason), peervars, the manifest + ALL asset transfer (the library is
  cross-room BY DESIGN: travel pulls destination-scene bytes from peers in other rooms),
  nodedefs, roomanchor, the module channel (SDK `roomScoped` opt-in = recorded
  follow-up), and every get* REQUEST (the reply side is where rooms are enforced).
  Only-on-evidence is preserved throughout: an absent row or an unnamed side gates
  NOTHING.
  · **THE RE-SYNC that makes the gate safe**: `requestFullState(conn)` factors the
  handshake burst (atscene first — PeerJS conns are ordered, so the row is fresh before
  any decision; gettriggers ahead of getnodes, the DEVX#18 order); `travelToLevel` ends
  by re-requesting full state from every peer in the destination room, so travel-back
  converges on the LIVE room, not the file. Deliberately NOT wired to
  currentLevel.subscribe (adoption also writes it, and there the host already sent
  everything). Locks re-push own-rows-only on a row transitioning INTO my scene
  (lockRestore concats without dedupe). `requestLoadSession` counts same-room conns only
  or a gated sessionproposal hangs the proposer. The re-sync's getobjects carries
  `arriving: true` (additive) or every walk-in pops share-or-stash on the whole room.
  **getgame was measured INERT and removed**: fork 3's carry semantics re-stamp the
  traveller's state at Date.now(), so the room's reply always loses — that is the fork
  working; the measurement lives in requestFullState's JSDoc.
  · **ROUND 32: THE ARRIVING REPLY HEALS** — every object applier dedupes by uuid, so
  "double-application is safe" was also "existing objects never converge": a traveller
  who loaded a stale .tpscene kept the file's poses forever while the room moved on. The
  reply to an `arriving` request carries `override: true` on every group/object/
  objectfile message (conditional spread — ordinary replies byte-identical), and the
  appliers REPLACE in place: createObject in both paths (gizmo detach first, tolerant of
  a missing target; the GLTF path used to ADD A DUPLICATE — an unbraced if ran the
  group-attach block unconditionally), createGroup (which had NO dedupe at all — now
  unconditional, override also updates name+pose, never a re-parent), applyObjectFile
  (transform/name/anim only, never a re-parse). The standing-VERDICT short-circuit
  forwards the flag when the request was arriving — a verdict decides WHETHER we answer,
  not HOW, and without it every travel BACK into an answered room degraded to add-only.
  Deletions still do not converge (the reply is not authoritative about absence —
  recorded follow-up). Nodes needed nothing: mergeGraphSnapshot already updates in place.
  · **ROUND 32: THE ASK HOLDS BOTH DIRECTIONS** — the share-or-stash gate queued only
  what we SEND, so whoever answered first (or held a latched verdict) poured its scene
  into the other side mid-question. `gateHolds(peerId)` (sessions) marks a peer queued
  behind our open ask; peerHandler DROPS its ROOM_SCOPED content (right after
  canApplyByRoom) and `broadcast` withholds ROOM_SCOPED payloads to it (STREAM_TYPES
  keep flowing). Answering REFETCHES full state from every queued sender in resolveGate
  — deliberately WITHOUT `arriving`, which would walk past the other side's still-open
  ask; rows 3/4 pass refetch:false (joinRoom already ends in resyncRoomPeers), rows 4/5
  are unnamed so this is the only refetch they can get, and Stay refetches nothing. The
  rows-4/5 ask copy now says the scene is unsaved and that nothing moves either way
  until answered. The invite auto-dial stays unguarded (a fresh tab IS empty at dial
  time); the dial-to-approval edit window is covered by this gate now, recorded in
  requestConnect's JSDoc. ROUND 33 closed its singleton gap: environment/music/
  scenephysics/scenepost/game are PUSH-only (no get*), so what the gate dropped was
  unrecoverable — `replyTo('objects')` now runs a registered `pushWorldState` seam
  (peerHandler registers, `registerWorldStatePush` — sessions may not reach those
  modules) so every consented objects reply re-states them, idempotent on their stamps.
  · **ROUND 33: THE CONNECT DECISION** — two users both in UNTITLED scenes holding
  unmerged objects is a state with no use (the user's ruling), so the joiner-side
  question moved to where it has an answer. The DIAL-TIME ask is GONE (requestConnect
  dials immediately; settleSceneIdentity deleted; pill and invite link are one path).
  At APPROVAL, rows 4/5 with `fromHost` + unnamed + work (row 5 only when the far side
  also holds work — the `!otherCount` fast path is lifted ABOVE the branch so bringing
  a scratch world to an EMPTY friend still auto-shares) put a blocking MODAL
  (`askConnectDecision`): Save scene & connect (Explorer inline naming with
  `consent:false` — saving in order to LEAVE is not C4 publish consent; then sweep,
  currentLevel→null for row 5 / joinRoom for row 4) · Dismiss changes (the stash
  machinery, backup named "Dismissed before joining") · Disconnect (Esc/backdrop/the
  labelled cancel all mean it, said in the copy; sends NOTHING, the Stay rule). An
  abandoned naming re-offers all three as a sticky toast. NOTHING MOVES UNTIL DECIDED
  including what we ASK for: sendHandshake withholds the joiner's scene singletons (its
  fresher stamps would clobber the host's world) and defers
  requestFullState+getnodedefs (`deferredHandshakes`, delete-on-read via
  `askDeferredState` at every gate exit — after the decision the request goes out with
  count 0 and the host's fast path answers unasked); sharedLibrary's auto-download
  holds behind `pendingConnectDecision` (connectionState). The OLD merge is the
  `mergeOnConnect` opt-in (connectionState, `connect:mergeOnConnect`, default false,
  Settings beside the sharing prefs) — ON restores the classic Share/Stash toast
  verbatim; the rows and gates beneath are untouched either way (the backstop against
  older builds and bypasses). KNOWN, recorded: the host's handshake singletons land on
  the joiner BEFORE its gate opens (ordered conn), so Disconnect leaves the host's look
  applied locally — fixing that means reordering sendHandshake, its own ticket.
  · **ROUND 34: A SAVE NAMES THE ROOM** — `saveSceneAsLevel` broadcasts `sceneadopt`
  {name, hash} when a consented save NAMES a previously-unnamed world with a roommate
  present (never for re-saves, `newLevel`, or round-33's `consent:false` saves — a save
  made in order to LEAVE must not rename anybody's world). `sceneadopt` is in ROOM_SCOPED
  (the one member about a scene's IDENTITY: atscene REPORTS an identity, this CONFERS
  one), so elsewhere/gate-held peers never adopt; the applier (levels, beside
  adoptSceneIdentity) takes it only when our own scene is UNNAMED (also the idempotence
  guard; an `unsaved` loose scene has a name and is not re-labelled) + sameRoomOrUnknown
  as the older-build backstop. Adoption stays name-only and is NOT consent. The save
  toast gains " — shared with this session." on any consented save with a roommate.
  · **ROUND 35: PRIVATE SCENES** — opening an UNSHARED local scene with peers connected
  asks Share with the session / Edit privately / Cancel (`askScenePrivacy` in the new
  `scenePrivacy.js`; `sceneNameShared` in projectManifest decides; the travel NODE never
  asks). Private = `private: true` ON `currentLevel` (every later writer clears it by
  construction; the audited exception: a save of the private scene itself PRESERVES it —
  the open-guard's "Save and open" must not publish as a side effect).
  `mySceneWire()` is the ONE atscene builder: private publishes `{scene:'', hash:'',
  private:true}` — THE NAME AND HASH NEVER LEAVE THE MACHINE, and the flag is the
  positive evidence an empty row lacks (`elsewhereThan` answers the PRIVATE_SCENE
  sentinel with no `mine` needed; `privacySplit` covers the half no map read can see —
  WE are private). `sameRoomOrUnknown` folded + privacy buys canApplyByRoom, the nine
  full-state replies and sceneadopt for free; `broadcast` gains the self-private
  ROOM_SCOPED withhold (streams/chat keep flowing — private is not offline);
  sendHandshake withholds singletons + the full-state ask + the direct `locked` send;
  getobjects/getnodes are withheld on privacySplit BEFORE the share-or-stash table
  (which is written in NAMES and would read a private empty row as the shared world);
  `outboundManifest` drops `privateScenes` in BOTH branches (the host branch is what
  makes the promise true — a host publishes whole). The popup: "In a private scene"
  group LAST, Watch disabled with the reason, no Go-to, a Request access button; while
  YOU are private, a strip under the Connected header offers Share with session +
  Rejoin session. `sceneaccess` (request|grant|deny) is deliberately MESH-WIDE — the
  one message whose whole job is to cross the divide, carrying no name and no content;
  the private peer's sticky ask says sharing shares with EVERYONE; `sharePrivateScene`
  is the ONE exit (lift the mark, consent, publish the real row, PUSH the manifest —
  the send-back only fires on an arriving document); the grant card's Go to reuses the
  guarded `travelToPeerScene` (extracted into sceneOpenGuard). Rejoin: guarded, travel
  to the session's named room when one exists, else clear + null + publish '' +
  requestFullState from every reachable peer (the row-1 shape — what makes an UNTITLED
  session world rejoinable). Follow-ups: approve-while-private UX; private mode does
  not survive a reload; sceneaccess sits off the ALWAYS_ALLOWED floor.
  · **THE CONNECT CONTRACT** (`deferUntilShareChoice`'s five-row table in sessions.js):
  an EMPTY joiner adopts the host's scene identity and receives, no ask
  (`adoptSceneIdentity` in levels — **THE NAME AND NOTHING ELSE**, fileHandler's
  loose-scene shape `{hash:'', name, unsaved:true}`: a hash in currentLevel means "these
  are the bytes I loaded" and every reader treats it that way — storing the host's hash
  was tried and broke the Explorer's "Open here" three ways); a HOST asked by a peer in a
  different named room withholds SILENTLY; a joiner with work joining a different named
  room gets THREE options — Bring / Stash & join / **Stay in mine**, which sends NOTHING
  (not even loading:0 — that would claim a sync completed); unnamed-with-work gets two
  (no Stay — an unnamed scene cannot be isolated, forced by only-on-evidence); same scene
  = classic behavior. The once-per-session latch is a per-ROOM verdict map.
- · **SIZE GATE + NO SWEEP WITHOUT A BACKUP (141.2)**: `sessionSize.js` (a leaf) owns `MAX_SESSION_BYTES` (50 MB) and `sessionTooLarge(payload)`
  (a stringify that throws past the string limit counts as too large); `persistSession` returns null + `TOO_LARGE_TOAST` instead of throwing.
  **Dismiss / Stash never sweep without a written backup**: `stashAndJoin`, `applySessionNow` (`backupBeforeLoad`; `backedUp` skips a second
  one), `restoreCheckpoint` and `guardSceneReplace` stop BEFORE the clear when the backup came back null. Suite `session-too-large`.
- · **SESSION PROPOSALS CARRY A `pid`** (141.186, `proposalAccept.js`, a leaf): the proposer's `sessionproposal` has an additive `newPid()`; answers and the
  stop echo it. A `stopped` answer is honoured only over the link of the peer this device accepted from AND for the open pid (`proposalStoppedByPeer`);
  a stop without a pid is never honoured; a build without pids simply sends none. A peer-sent name is shown through `cleanName()` (control and bidi
  characters removed, 80 code points, 'scene' if empty). A stopped load deletes this device's unused accept backup; an applied one keeps it.
  · The peers popup: Connected (N) INCLUDES you (header AND trigger badge); a tp-seg
  All|Rooms switcher (`peers:view`, flat default); ONE `peerRow` snippet for both views;
  grouped view = roomsOfSession's first production caller + "Untitled scene" and
  "Scene unknown" buckets LAST (Watch stays ENABLED there — only-on-evidence); **"Go to"**
  (class `peer-goto`, never `peer-watch` — two suites count that class) replaces Watch
  exactly when `elsewhereThan` says elsewhere: guard → hash-first
  `travelToLevel(row.hash)` (the exact world they stand in; the manifest pointer can be
  newer) → 15s race toast at the CALL SITE (never inside resolveLevelItem — the LUT watch
  rule). The atscene `hash` field got its first consumer here.
  · `sceneOpenGuard.js` = the unsaved-changes guard as ONE module (`guardSceneReplace`),
  shared by Explorer's openSceneItem and Go-to; NOT in levels.js (sceneIdentity imports
  levels — cycle), and the travel NODE deliberately unguarded (replicated gameplay has
  nobody at a dialog).
  · **THE MANIFEST**: receive = UNION-MERGE (`mergeManifests`, pure — per-scene histories
  by hash: prefix takes the longer, diverged splices the loser's novel hashes before the
  newer side's pointer, the adoptSceneVersions precedent; a scene only one side has is
  carried WHOLE, which is the wipe protection; clash = both sides novel → ONE modal per
  connect; the HOST toasts when a remote merge MOVES a pointer). Merge runs EVEN on an
  older incoming stamp (reconnect); the union commit is stamped ABOVE BOTH sides;
  send-back only when the SCOPED doc has something the sender lacks (content-idempotent
  → terminates). Send = SCOPED for a joiner (`outboundManifest` at all three senders):
  scenes filtered to sessionSceneNames ∪ openedScenes (consent recorded in
  saveSceneAsLevel/publishCurrentIfChanged/travelToLevel — **BEFORE the write that
  publishes**, see the gotcha — and by a .tp open; adoption is NOT consent), the private
  project name withheld unless renamed this session. The LOCAL store and idb keep the
  FULL manifest; scoping lives at the send boundary only.
  · **THE LIBRARY'S FIRST CONTACT**: auto-download really runs on connect (manifestInUse
  counts the whole document incl. tombstones; the peer-rise edge pulls unconditionally;
  requestAsset only records an ask that actually LEFT — the poisoned-hash fix).
  `shareNewFiles: 'ask'|'always'|'never'` (default ask) supersedes autoShareAll
  ('always' is the old ON verbatim; migration reads the old key); the ask is a STORE
  (`pendingShareAsk` + `resolveShareAsk`) rendered by Explorer as a second
  `#explorer-confirm`-style strip with the File-settings deep link — a store, not a
  callback, because a callback is null exactly when the Explorer is closed. Keep-local
  writes NOTHING (never the 'no' veto). Scenes never arm the strip (manifest.scenes +
  consent own them). The connect batch asks the HOST too. The offer toast keeps only the
  unsaved-scene warning + missing-files-when-autoDownload-off.
- `src/lib/objectPermissions.js` (#14, store-only) — viewer object permissions, ONLY
  active when a roles plugin publishes `rolesInfo` (OSS byte-unchanged): `canEditObject`
  (a viewer edits ONLY their own `__localOnly` objects), `markLocalOnly`/`clearLocalOnly`,
  `gateCreationBroadcast`, `isViewer`. GIZMO gate in `objectActions.applySelectionSet`
  (a viewer can select/inspect but not attach the transform gizmo to SHARED objects).
  `PeerConnection.send` runs `gateCreationBroadcast` — a viewer's object-CREATION
  broadcasts (create/light/group/object/objectfile/duplicate) mark the object
  `__localOnly` + skip the send (peers drop them anyway); `sendObject` handshake filters
  `__localOnly`. The `__localOnly` marker rides toJSON/GLTF extras like the existing
  `__uuid` marker. `LocalObjects.svelte` = a "Local objects" list section rendering local
  objects through the SAME recursive `Objects.svelte` tree (groups + drag); `showLocalObjects`
  store OFF by default + toggle under the object-list filter cog + auto-on via
  `markLocalOnly`; Share/Share-all broadcast toJSON + clear the flag; drop-to-local =
  viewer local COPY / editor delete-for-peers. `Objects.svelte` gained a local badge + Share.
- `src/lib/hideMyIp.js` + `peerRateLimit.js` + `peerRateGate.js` (71 TR4, TR7) — the session's own protections,
  both per device. HIDE MY IP: `iceTransportPolicy: 'relay'` on the LIVE Peer's `options.config`, because PeerJS
  builds every RTCPeerConnection (dialled, answered, data, voice) from that object at that moment; never in
  `resolvePeerOptions`, where `undefined` means PeerJS's own defaults and a `config` would replace them. FAIL
  CLOSED: no relay server = the dial fails with a sentence, never a direct try. A link already up keeps its route
  (no renegotiation), and a Settings reset does not switch it off. Suite `hide-my-ip` needs a LOCAL slot: the
  browser must reach `tests/e2e/lib/miniTurn.cjs`, a real TURN server small enough to read that counts the bytes it
  carried. RATE LIMITS: per-peer token buckets for discrete edits and chat (`rateKind`, null for streams and state
  replies, which keep flowing), checked right after `canApply`; the session host is exempt. A refused sender hears
  one `ratelimited` every 30 s (on the ALWAYS_ALLOWED floor) and the host/admin gets a notice with Remove.
  cloudApi `removePeer(peerId, {block})` is the seam the cloud's account block list enforces through.
- `src/lib/playGuestGate.js` (PURE: verdict tables + `createPlayGuestGate(world)`) + `playGuest.js` (the wired half and
  the loader) + `playGuestTypes.js` (LEAF) + `cloudHooks.js` `setPlayGuestPolicy` / `playGuestPolicyInstalled`
  (play-viewer-plays, #807) — A VIEWER PLAYS THE HOST'S GAME. A receiver that is ITSELF in Play, and only then, passes a
  message the role gate refused from a play guest (a peer the roles plugin's policy names as a viewer; no plugin =
  nothing changes) to the gate: `peerHandler` calls `admitPlayGuest`, `playGuestPose` and `playGuestLeave`. TWO THINGS
  PASS, each checked on the receiver's OWN world and REBUILT: `kitreq` pickups.collect (pickup registered here, the
  sender's avatar within its radius + 1.5 m, pose younger than 2 s; rebuilt as `collect [id]` credited to the
  connection's peer id) and `nodetrigger` for an On Enter / On Exit node (exactly that type, not per-player, `other` the
  player marker, avatar inside the sensor's box + 1.5 m, stamp inside this Play, within 5 s, newer than the last
  admitted; rebuilt as `{id, t, other, obj}`). NO DEFAULT-ALLOW PATH: `KIT_VERDICTS` / `NODE_VERDICTS` classify every
  kit piece, op and trigger node type; the unit table fails on an unclassified one, so a new piece adds its row. Charged
  to the peer's edit bucket BEFORE the geometry check (`peerRateGate.chargePlayGuest`: the Normal bucket when limits are
  off). A contact refused only for distance waits at most 400 ms, 4 per peer, re-checked on that peer's next pose; Stop
  closes the gate. Effects live only in play state; no new wire type or field. Not counted: an On Exit with no admitted
  On Enter, per-player zones, clicks. TRAPS for tests: the suite needs a roles plugin build (`E2E_LANE_PLUGIN=<cloud
  checkout>/client-plugin/dist/cloud-plugin.js`), else a red `FAIL SECTION NOT RUN` (`h.sectionNotRun`; listed skipped
  in battery.json); at about 2 fps a pose trailing a contact by over 400 ms is not counted (use a pc slot). AI: no tool
  change. Suites: vitest `playGuestGate`, `playGuestSeam`, `peerRateGate`; e2e `play-viewer-plays` (host, viewer, a
  third editor).
- `components/menu/ConnectClaude.svelte` + `src/lib/connector/connector.js` / `connectorStore.js` (mac-connect-any-ai
  #777, ai-window-wording #816) — THE AI WINDOW'S CARD IS AN "AI BUILDING" SWITCH FOR THIS TAB, FOR ANY AI APP. One set
  of steps with an app pick (the public links live in `connectorLinks.js`); the same kit Toggle sits in Settings > AI
  (`ConnectedAppsSettings.svelte`, `#connected-apps-switch`). ONE TAB PER ACCOUNT: a second tab switched on stays off and
  says 'On in another tab. The AI builds there.' + [Use this tab]; that press is the person's confirm and the tab left
  says 'Moved to another tab' (no dialog). THE PRESS IS ONE-SHOT (`takeOverAt`): it answers ONE replace question of its
  own attempt, is cleared when the attempt ends (connected / idle / closed / error) and on Disconnect, and is never older
  than `TAKE_OVER_MS` (30 s); the plain switch never takes over. Before a grant the line reads 'On in this tab · waiting
  for your AI app' (`onRest`). TIER NEVER: the switch, its `<label data-tree-skip>` and the whole card are no ui_tree
  node, and `uiTree.refusedHere(el, root)` (skipped / own facts / an ANCESTOR with a refused id) is asked by `point_at`
  and the guide-mark resolver, so a node moved INTO the card is refused too. THE AI'S INSTRUCTIONS
  (`tools/agent/src/catalog.js`) say 'turn on AI building'; `catalog.test` asserts the phrase and the Worker's own words
  (cloud worker-mcp) must equal it. The `connector-*` suites connect through `tests/e2e/connectorFake.cjs`. Suites:
  vitest `connectorTakeOver`, `connectorAppName`, `uiTree108`; e2e `connector-ai-building` (two tabs, the N6 sizes),
  `connector-window`, `connector-relay`, `connector-ui-tree-108` (2c).
- `src/lib/inviteLimits.js` (71 AS4, PURE: imports only inviteCore) + `peerModeration.blockToast` /
  `requireApproval` (71 AS3) — ROOMS YOU CAN TRUST. INVITES: <= 20 live per host device and <= 10 minted per 10 min
  (`mintVerdict`; the window counts MINTS in `tp:inviteMints`, never records, or mint-forget-mint walks past it);
  `createInvite` returns `{refused}` and mints nothing. A FAILED PROOF IS NEVER A CARD: `verifyInviteDial` counts it in
  `createJoinGate` and it lands in ONE `failedInviteJoins` row (`FailedInviteJoins.svelte`, lazy, in Toasts + the
  drawer; a line on `VRPeerApprove`) with Review / Let in / Dismiss — the 12-card cap (`boundApprovals`) drops the OLDEST
  card, so a flood used to push a real joiner out. > 10 failures / min PAUSE invite joins 60 s (one host toast, Resume
  now); a paused or too-fast re-join (`again`, a token bucket: 2 free, then 1 / 30 s) is refused with additive dial
  metadata `why: 'invite-paused' | 'invite-slow'` on the 'denied' result (`joinWhyText`; an older joiner reads
  "declined"). BLOCK TOAST: a session block holds a PEER ID and a guest returns with a new one, so blocking a guest (we
  host; `roomAccess.isGuest() !== false`) offers Require approval to join — a SESSION flag on the host (`requireApproval`,
  reset with the block list; Settings ▸ Connection row) that turns every automatic admit, a working invite included, into
  the card — and the plugin's Signed-in people only (`cloudApi.setRoomAccess`, OPEN-CORE.md). Suites `invite-limits`,
  `block-guest-fix`; `invite-links`' counterfactuals assert the collapsed row now.
- `src/lib/connectionState.js` (store-only) — `sessionHost` (peer that approved OUR
  outbound request; null = we host), `peerJoinedAt`, `resetSession`. Connect state
  derives from `$peers.openedPeers`, **NEVER `userdata.length`** (the roster is
  populated at DIAL time — trap). `peerApproval.js` = `requestConnect` (shared dial),
  `cancelOutboundRequest`, `approvePeer`/`denyPeer` (store-only so VR + cloudApi reach
  them without a peerHandler cycle).
- `src/lib/wireProto.js` + `src/lib/wireBudget.js` (101 F1/F4, both LEAVES) — A SESSION THAT CAN
  SAY NO. `WIRE_PROTO` (1; absent on the wire = 1, unreadable = refused) + `myCaps()` ride EVERY dial's
  metadata (`dialOptions`) and the `modules` message. `handleConnection` checks the dial's `proto`
  BEFORE any whitelist/card/wiring; a mismatch answers with a refusal DIAL (`joinresult: 'denied'` +
  `refuse {reason, need}` — an older build reads 'denied') and never opens a data channel. The
  receive head (`receive` → `inboundBudget.admit` → shape → `protoGate` → `proceed`) LATCHES each
  link's agreement once (`conn.__protoOk`); a link with no dial metadata (an adopted outgoing conn)
  passes on a proto-1 build and is HELD (in order, bounded) on a newer one until its `modules`.
  Refused peers (`protoRefused`) get no reconnect window and no mesh-fill redial; a typed Connect
  clears the mark. Lower proto = the "This session uses a newer version" lasting toast (once per
  page, `updateCheck.reloadToUpdate`); higher = `olderPeers` → People's `#peers-older` line. Bump
  `proto` only for a meaning change; additive things are a `caps` flag (OPEN-CORE.md). F4: per-peer
  messages/s + bytes/s (the reliable dataChannel's own `message` events + the fast channel's text
  length) and an `object` size cap (`approxSize`, early exit), drops counted as `budget:*` in
  wireErrors with ONE toast per peer per minute, never a disconnect. 101-int review: a `batch` costs 1 + ceil(items/4)
  (each `object` item capped alone), every in-band data channel is metered (peerjs wires late ones into the same conn),
  `disconnected`/`refuse` are exempt only 4x/s; `protoAsked(peer)` (waiting join or a link of ours) is the ONLY source
  that may latch `staleNotice` — a stranger's dial gets a plain toast <= 1/min; blocked/NaN proto dials close silently;
  `sendJoinResult(…, pool)` = 'user' (card clicks, never limited) | 'auto' (5/s, 20 in flight) | 'stranger' (2/s, 5); 1/s per peer, a newer answer replaces the one in flight; caps keep small primitives; `prunePeerProto` keeps peerProto/peerCaps/protoRefused to 256 each, oldest first, never a live or in-flight link. Test hooks:
  `localStorage.debugWireProto` (beside debugStores) and `__stores.wireProto` (setProto for links
  made from then on, applied(peer), budget.peaks()/limits). Suites `wire-proto`, `wire-flood`.
- `src/components/menu/Connect.svelte` — a 3-state pill (`data-state`
  idle/pending/connected): idle dial + blue Connect; pending amber Cancel; connected
  green `Connected · <host>` + red Disconnect. A chevron toggles `ConnectInfoDrawer`
  (slide-down: Session/Server-with-ping+discovery/`drawerSlot` cloud mount). The
  always-on server indicator was removed (moved into the drawer; amber dot on the
  chevron when `peerServerStatus.didFallback`). `peerServer.js` also carries the
  invite `~srv` param helpers (`inviteServerParam`/`parseInviteHash`/
  `applyInviteServerOverride`, session-only, never falls back). #14 Connect UX
  redesign (`Connect.svelte`/`ConnectInfoDrawer.svelte`/`Toasts.svelte`): the chevron
  opens ONE tabbed drawer (Info/Rooms/Toasts) flush under the pill (pill squares its
  bottom corners when open), PINNABLE (`connectDrawerPinned` — tab bar stays when the
  body is collapsed); connection STATUS lives in the drawer tab-header, not the pill;
  the pill keeps a stable width via a gray disabled input showing the host
  ("Connected to <host>"/"Hosting"). Stores: `connectDrawerOpen`/`connectDrawerTab`/
  `connectDrawerPinned`/`toastsInDrawerOnly`/`showRoomsButton`/`showLocalObjects`.
  Toast ROUTING: viewport toasts hidden via CSS (timers keep running) when the drawer
  is open or `toastsInDrawerOnly`; the Toasts tab shows LIVE toasts; the bell keeps
  history. Toasts redesigned to `.tp-toast` professional cards (dark, close ✕,
  underline link actions, `autoDismiss` action). Roles UI: a per-peer role DROPDOWN in
  the Users popover next to Watch (via `rolesInfo`) + name tooltip + scrollable list;
  the connection-request toast is an on-scheme card (View only / Editor access / Reject).
- `src/lib/commandsHandler.svelte.js` — receive-side scene appliers + `sendObjects`
  (GLTF full sync; animated imports detour through `sendAnimatedImport` raw bytes).
- Domain modules in `src/lib/`: `objectActions`, `geometries.svelte.js`,
  `materialsHandler` (textures/params/color, all SLOT-AWARE since UV2: `materialsOf`/
  `materialAt`, and an optional `slot` on `applyMap`/`setObjectsTexture`/
  `removeObjectTexture`/`recordMaterialChange` + on the `map` message, present only
  when non-zero so older peers are unaffected. UV4 adds the `materials` message —
  `setObjectMaterials`/`addMaterialSlot`/`applyMaterials` carry the slot ARRAY **and**
  `geometry.groups` TOGETHER, because three renders slot N by walking the groups and
  an array material with none draws NOTHING. `copyTextureParams` preserves sampler
  state across a map swap. `switchMaterialType` REFUSES a multi-slot object rather
  than collapsing the array), `meshEdit` (+VR handle drag; `tickMeshEdit` re-poses the WORLD-space
  handles when the object moves — scene-root handles don't follow for free; CL-B Weld
  merges the ctrl-multi-selection to its centroid as ONE meshgeo undo entry — a 'verts'
  entry can't hold per-handle befores), `faceEdit`
  (topology core: coplanar+adjacent tris = logical faces; extrude/inset/move/delete with
  OUTWARD-wound stitching + CL-B subdivide/flip/BRIDGE (two multi-selected faces:
  ordered boundary loops, equal-count gate, closest-pair anchor + untwist direction
  pick, outward-wound walls); the MOVE gizmo
  seats ONLY while Move is the armed op — a seated gizmo intercepted the next click
  and rigid-moved the face instead of applying the armed inset (the CL-B inset fix);
  shared edit WIREFRAME overlay (`buildEditWireframe`/`editWireGeometry` +
  `meshEditWireframe` local pref, honored by BOTH modes, rebuilt on every geometry
  swap; it draws the QUAD structure by default — the diagonals it used to show are
  triangulation artifacts `pickEdgeAt` skips and dissolve refuses — with
  `meshEditTriWire` ("Show triangulation") for the raw mesh);
  `registerEditProxy`/`lookupEditable` let the edit tools run on a SCENE-ROOT proxy
  (collider editing — replicated edit messages no-op on peers); `meshgeo`
  full-geometry snapshots; VR rigid face-grab + live extrude adjust; user-editable VR
  caps.
  **The mesh is a triangle soup, but the face TOPOLOGY IS STORED NOW** (P9-P11,
  `meshTopology.js`): a partition of triangle indices lives on
  `geometry.userData.__topo` as `{counts, tris}`, and derivation (`pairQuads`) is only
  the FALLBACK for a mesh nobody has edited yet. Read it with `readStoredFaces`, and
  inside faceEdit through `currentPartition()` (stored else derived) — never re-derive
  where a partition might exist. Order of trust on every geometry swap:
  AUTHORED (the operator describes its own output) → CARRIED (`carryFaces`, kept only
  when the triangle count still matches exactly) → derived once and stored. The whole
  point: rotating an extruded band 4 degrees leaves each wall quad's two triangles ~9
  degrees apart, which NO coplanarity threshold can tell from a real crease, so a
  derived partition lost every wall quad and the loop tools declined (the number
  mesh-loop-hardening 3b used to record; it now asserts 8/8 survive). Operators author
  through `composeFaces(oldFaces, origin, authored)`: authored faces win, unclaimed
  triangles rejoin their ancestor's face, brand-new ones become singletons; helpers
  `appendOrigin`/`appendedQuads` cover the append-only ops (pushQuad emits consecutive
  PAIRS) and `survivorOrigin` the ones that drop triangles and reindex.
  A face may hold MORE than two triangles — dissolve stores its fan as ONE n-gon —
  and the structure wireframe hides every edge internal to a face
  (`internalEdgeKeys`), which is the same rule as the old quad-diagonal skip.
  19-A P6/P7c (36-mesh-ops) rules for any operator that emits a NEW polygon: fan it in
  the ORDER of a boundary loop the source triangles already wound (`fanLoop`/`fanBest`),
  never by testing each triangle against an averaged normal — on a non-planar ring (a
  dissolved box corner, a bulged bevel chain) the per-triangle test flips one triangle
  and the seam ends up wound twice the same way; and pick the fan START by quality
  (`fanBest`: no spoke may duplicate a surviving edge — a box-corner hexagon's far
  corners are joined by the NEIGHBOURS' diagonals, a spoke there is a four-face edge —
  and no zero-area slivers from collinear corners). The watertight gate is TWO numbers:
  0 welded edges used other than twice AND 0 directed edges walked twice the same way.
  CSG output (three-bvh-csg, `meshBooleanCore`) is full of T-junctions — closed to the
  eye, cracked to every welded-key tool — so `repairTJunctions` runs on every result.
  37 R11 (1.28): the KNIFE is a polyline (`knifeCutCore`, pure): every corner on the mesh is
  INSERTED as a vertex first (per welded edge when it sits on one), then each segment is a
  straight cut on the previous result — a cut ending at an inserted vertex leaves through ONE
  crossing and the one-crossing fan lands on that vertex, so no per-triangle cut graph is
  needed. LIVE SYMMETRY (`meshToolParams.liveSymmetry`, local, not persisted) hooks the
  OPERATOR boundary, never applyGeometrySnapshot/applyMeshGeo (restore paths): one-shot ops
  record through `recordOp` (mirror on a microtask, after the op's own selection code, then
  `entry.after` is rewritten — ONE undo entry), the adjust engine mirrors the pure result
  (`mirrorAdjustResult`, side fixed per adjust), vertex-mode ops pass `op=true` to
  commitMeshGeoTriple/Snapshot, and a vertex DRAG moves each vertex's mirror twin live
  (meshEdit `liveTwins`; plane vertices are pinned to the plane). The source side is the side
  the edit CHANGED (`editSide`), `symKeep` only breaks a tie. `mirrorTrisCore` is the shared
  pure half of Symmetrize.
  Two traps live here. The LIVE PREVIEW (`liveGeometryUpdate`) swapped geometry every
  frame, so topology had to survive the preview or there was nothing left for the
  commit to carry — that was the real reason a rotated band still lost its quads after
  the commit path already carried them (99 K5: a grab and a same-layout scrub now write IN PLACE into a
  session-private geometry, so the stored partition simply stays; a layout change still swaps, with the carry). GLTF autosave DOES carry `__topo` for a
  single-material mesh (99 K1 measured it, `meshKernelGltfTopo.test.js`: GLTFExporter writes
  geometry.userData as the primitive's `extras`, GLTFLoader reads them back, triangle order
  kept); a multi-slot mesh is split into per-group primitives whose copies fail
  `facesValidFor` and are DROPPED, and its toJSON multiMaterial sidecar keeps the partition.
  Either way a missing or invalid partition re-derives: never a wrong result.
  Still true of the soup: an extrusion wall is coplanar+adjacent with the flat side
  beneath it so `groupFaces` MERGES them (Face granularity can't isolate the band —
  that is why Quad exists), and a quad's internal DIAGONAL is a triangulation
  artifact, not an edge of the model.
  Per-triangle tags ride as properties on the tri array (`withSlot`): `mi` = material
  SLOT (15-G) and `uv` = per-corner texture coords (M1); every op that clones/maps/
  splits tris must carry them, and `trisToGroups`/`trisToUVs` return NULL for the
  single-material / untextured case so it stays byte-identical.
  **110 NAMED PARTS** (`meshParts.js`, pure): a third per-triangle tag that is NOT on the tri array —
  `geometry.userData.__parts = {names, bits}` (a bitmask per triangle, <= 24 parts, beside `__topo`), so a face can be
  in several parts and a part costs no draw. Carried like `__topo` on every swap (`carryParts`: same triangle count
  = kept, else `{names, lost: true}`, which the mesh summary SAYS); history sides carry `parts`; the wire carries
  `partNames` + `partBits` (Int32 raw bytes) read off the object in `broadcastMeshGeo`, an older peer ignores them.
  THROUGH OPERATORS it rides the slot tag: edit_mesh folds the bits into the groups (`slot + 1024 * (combo + 1)`,
  `beginPartFold`) for ONE op and `commitMesh` unfolds before apply / send / record — so any operator that keeps
  `mi` keeps parts for free, and a new commit path that bypasses `commitMesh` while a fold is live would leak folded
  groups. 110-named-parts-2: Edit Mesh's OWN tools carry them the same way, one level down: `heldOpMesh` builds the
  op mesh from `foldedGroupsOf(geometry)`, so the bits ride the kernel's `fMat` (a wall / ring / grid cell takes the
  material of the face it grew from = its ancestor), and `commitMesh` (`unfoldWith`, the live parts' names), the
  adjust preview, its ✕ and its undo side take them out. The combo table is ONE per page and EVERY triangle folds
  (bits 0 too), so an output triangle below the stride is one with NO ancestor (no part), and an output with no
  folded triangle at all is the only case the swap's carry still says lost. The held op mesh is keyed by the
  `__parts` object too (a rename / forget changes what the tags mean). A soup-only operator still says lost.
  MIXED VERSIONS: an older peer ignores `partNames` / `partBits`, and its own re-broadcast of that mesh drops them.
  SAVES vs WIRE: `__parts` is in the KEPT userData keys beside `__topo`, so saves and exports keep it (the 30 Nov
  scrubber stripped it), BUT `scrubOutbound` drops it from the object-JSON wire: peers get parts ONLY through meshgeo
  `partNames` / `partBits`. No new wire path for parts without a security read. #787's edit_mesh text no longer says
  Edit Mesh's own tools mark parts lost (named-parts-2 made them carry parts).
  Granularity **Quad**(default)/Face/Triangle/Shell/Object — `pairQuads` pairs coplanar
  co-facing neighbours whose quad is CONVEX, greedy best-first by squareness with
  index tie-breaks (deterministic); legacy 'polygon' migrates to 'triangle', NOT quad.
  M2 loop select + grow/shrink + all/invert/linked (`buildQuadTopology` = each quad's 4
  edges in ring order + an edge→quads map; a quad lies on TWO loops so a repeat press
  cycles the axis). M3 `commitLoopCut` (the ring walk with direction — flanking quads
  keep their full edge, a T-junction, same tradeoff `subdivideFaceTris` documents).
  M4 EDGES are a SUB-MODE of the face session (`faceEditSubmode`), not a third session
  kind — lifecycle/undo barrier/wireframe/VR entry are all inherited; an edge is its
  canonical welded key pair; `pickEdgeAt` takes the NEAREST edge and SKIPS quad
  diagonals; `dissolveEdges` merges the two QUADS either side and fan-triangulates
  their boundary from a corner that isn't an endpoint (so the edge can't reappear).
  Edge **LOOP** (`edgeLoopChain`) and edge **RING** (`edgeLoopKeys`) are DIFFERENT
  commands and were originally conflated: LOOP is the chain walk (continue to the edge
  sharing no face with the current one, which only exists at a valence-4 vertex, so it
  stops at poles), RING is the parallel rungs a face loop crosses. On a bare cube every
  vertex is a pole, so Loop = the picked edge and Ring = the band; on a SUBDIVIDED face
  Ring is the INNER grid edges — which is what made the conflation look broken.
  The armed op DEFAULTS TO 'move': auto-apply commits the armed op on a plain click, so
  extrude-by-default turned every face click into an extrusion. Selection and HOVER are
  separate overlay meshes (`face-edit-overlay` / `face-edit-hover`) — one shared tint
  made a just-deselected face look selected while the cursor rested on it. Selection
  commands + Ctrl+A/Ctrl+I exist in ALL THREE modes (`selectAllEdges`/`selectAllVerts`
  and their inverts), and 1/2/3 switch element mode inside a session (outside one they
  stay the gizmo transform modes). `cancelEditSession` reverts the WHOLE session from an
  entry-time snapshot — `sealEditHistorySession('discard')` only drops undo entries and
  leaves the geometry edited. Bridge pairs its loops by ANGLE around their centres in
  one basis perpendicular to the tunnel axis (the old closest-vertex anchor + direction
  vote was tie-sensitive between aligned caps, and a one-step rotation = a skewed tunnel).
  M6 `recalculateNormals` (signed volume per shell), `mergeByDistance` (99 K6: greedy
  distance clusters through the kernel's SpatialHash — a pair across a cell wall merges; deterministic), `setShadingSmooth` (userData.shading, replicates as just
  the FLAG, re-applied by applyMeshGeo). A CLOSED region has no border, so extrude
  degenerates to a translate — refused with an explanation (that is also what
  Shell/Object granularity means for extrude). `stashSelections`/`restoreSelection`
  keep a per-mode pick across mode switches, invalidated by a geometry SIGNATURE —
  and the switch itself goes through `setFaceSubmode` (stash/restore + BOTH overlay
  refreshes + the gizmo: the face tint and a seated face gizmo used to ride into
  edge mode, where the gizmo silently dragged the quads picked beforehand; hence
  also the submode guard inside `refreshFaceOverlay`, mirroring its edge twin).
  Every op that rebuilds the geometry must clear its picks BEFORE
  `applyGeometrySnapshot` (which rebuilds the overlay from them) and must clear
  `faceEditHoverTri` too — desktop has no pointermove path, so the hover holds the
  pre-op triangle forever ("loop cut selects random triangles").
  SELECTION UNDO: picks record a `'selection'` history kind via
  `withSelectionHistory` (the exported commands are thin wrappers over `*Inner`
  bodies) — the ONE kind that never broadcasts, session-scoped because
  `endHistorySession` filters it out, and `recordEntry`'s LIMIT trim evicts the
  oldest selection first so clicks can never push a geometry step off the stack.
  An op's OWN tidy-up (weld/create-face clearing the pick they consumed) calls the
  `*Inner` body, or its entry would sit on top of the op's meshgeo and Ctrl+Z
  would undo the housekeeping. Loop CUT derives its ring from the SELECTION
  (`loopCutRing`: whichever of the anchor's two loops overlaps the pick more), NOT
  from `loopAxis`, which belongs to Loop select's press-again cycling and leaked
  across objects; it leaves the new band selected. Subdivide is QUAD-AWARE
  (`subdivideFaceUnits`, 2x2 per paired quad): the triangle 4-way split gave a quad
  8 triangles with no grid pairing, `pairQuads` matched the kites, and the pinwheel
  made every loop tool undefined afterwards. The object selection OUTLINE is
  suppressed while editing (`meshEditOutline`, default off) — it is a
  postprocessing pass composited after the scene, so no renderOrder/depthTest on
  the overlays can beat it.
  Desktop UI = MeshEditPopup on the shared `ToolboxWindow` shell (key `meshToolbox`),
  shortcuts E/I/G/S/B/F/X/C/L + Ctrl +/-/A/I, W in vertices), `history` (kind registry:
  create/delete/group/material/props/transformSet/verts/animimport/geometry/meshgeo/
  selection; recording auto-muted while applying; 5 MB snapshot cap), `snapping`, `shortcuts`
  (registry = bindings AND Settings list),
  `flowRuntime` (per-frame tick over ALL graph documents; #13-H: an effect/physics/
  sound/onclick node inside an OBJECT graph with no Object Selector implicitly targets
  the graph's OWNER (explicit wiring wins); `graphInputs`/`graphOutputs` plumb embedded
  Object Flow nodes — scene values inject same-tick, outputs harvest at tick end for
  the NEXT tick (1-frame latency by design); multi-output values travel as a
  `__handles` map unwrapped by `sourceHandle`; `keypress` nodes pulse via replicated
  triggers (held keys re-stamp ~3/s); baseState rebase, suspend/resume for gizmo
  drags, `parkAnimatedAtBase` for serializers, module effects, script + sound nodes),
  `flowGraphs.js` (#13-H: object-flow LIFECYCLE — create/delete replicated as
  `graphcreate`/`graphdelete`, the `'flowgraph'` history kind restores a deleted
  document wholesale, `serializeGraphs` prunes orphans at SERIALIZATION ONLY so
  undoing an object delete finds its flow intact; PR #76 adds the `'flownodes'`
  kind — node/edge create/data/delete inside one graph as ONE undo entry, storing
  SERIALIZED copies so replayed re-broadcasts hash identically for nodesync) +
  `objectFlow.js` (#13-H5:
  `interfaceOf` derives an embed's sockets from its Flow Input/Output nodes,
  `pruneObjectFlowEdges` = the applier-side invariant on interface changes,
  `removeEmbedsOf` on flow deletion, `addObjectFlowToScene` for the context menu),
  `soundRuntime` (sound-node panner chains, loop phase = synced clock), `scriptRuntime`
  + `customNodes` (replicated user node defs; #9: def range-params get input sockets,
  `pruneCustomNodeEdges` prunes across EVERY graph deterministically), `nodesHandler`
  + `nodeCatalog` (#13-H: every applier/sender takes the target `graphId` — absent =
  scene, legacy compat; the full-state `nodes` message carries a `graphs` map;
  hash/nodesync cover all graphs), `flowSockets` (typed socket coercion + colors;
  #9 `Socket.svelte` wraps the xyflow Handle and paints `typeColor` by socket type,
  `forceType` for data-declared types; #13-H: `resolvedInputType` folds in the H5
  cases — flow outputs are gray 'any', embed inputs take the referenced flow's
  declared vtype; `replaceableInputEdges` = single-connection VALUE inputs, a new
  wire replaces the old; effect/event inputs keep multi fan-in;
  audit + verdicts in committed `NODES.md`), `objectMenu` (#9: `buildObjectMenuItems` —
  ONE object context menu shared by Controls' direct menu + ViewportMenu's "Selected"
  submenu; #12: selection-aware — counted labels act on the SET, Group selection,
  Physics ▸ Weld/Hinge, Sculpt terrain), `moduleSDK` + `userModules` (zip/URL installs),
  `moduleNodeIO` (21-A1, imports NOTHING — flowSockets, flowRuntime AND moduleSDK all
  read it, and an edge from it to any of them closes a cycle back into `history`):
  module nodes used to be effect SINKS ONLY, so a module node could not output a value,
  fire a trigger or learn its own id, which is what made "module state -> core HUD"
  unauthorable. Holds `moduleValueNodes`/`moduleValueTypes`/`moduleNodeInputs`. THE
  BLOCKING BUG it fixes lived in `flowSockets.outputType`, which answered `'effect'`
  for every unknown type — and an effect output may only reach an effect input, so a
  module value could not be wired to ANYTHING; an undeclared named input typed as
  `'number'`, which REFUSES an Object Selector (object -> number is not a coercion).
  The evaluator contract is the SCRIPT-NODE one: a pure function of (data, time),
  because values are never sent and every peer derives them,
  `moduleToolboxes` + `cloudMount` (21-A5, both store-only/leaf): `api.registerToolbox`
  over the shared ToolboxWindow. `cloudMount` is the `(el) => cleanup` action EXTRACTED
  from CloudSlot.svelte — already core's shape for hosting UI it does not own — so a
  module writes plain DOM and inherits dragWindow persistence, focusStack, the <=640px
  bottom sheet and the whole `.tbx-*` contract. `openToolboxes` is the piece that did
  not exist anywhere: MeshEditPopup/SculptToolbar are rendered by a consumer's own
  `{#if}` over state their SESSION stores already own, so a sessionless toolbox had
  nowhere to keep open/closed — and those two are deliberately NOT moved onto it.
  `buildToolboxItems(list, open, surface)` is the ONE builder the sidebar's Modules
  section and the viewport menu share (the `buildObjectMenuItems` precedent), and the
  SURFACE argument is why the filter lives there rather than in Sidebar's markup: R3a
  added `sidebar: false`, so a toolbox belonging to a WORKFLOW (the collectible manager)
  keeps its viewport-menu row and drops the permanent burger-menu one — the burger menu
  is the app's own chrome and a row there is a standing claim on it (the 21-C3 Road-menu
  ruling, one surface over). Absent = listed, so every shipped module is byte-unchanged.
  A toolbox is LOCAL, hidden in Play mode unless it passes `playMode: true`; R3a also
  added the OPEN half — `api.openToolbox/closeToolbox/toggleToolbox` take the id
  `registerToolbox` returns, which had been documented as "open/close it with this"
  since A5 with nothing able to do it (the `api.hud.rows` family). `openToolbox` also
  DISMISSES the Modules manager, the one chrome that can cover a toolbox — pair it with
  `registerMenu`, which renders a button on the module's own card,
  `physics` (#12 rework: rapier steps as a flowRuntime **post-tick hook** —
  flow poses → kinematic targets → step → write-back; fixed-timestep accumulator
  (1/60, ≤8 substeps) so sim time tracks REAL time under throttled rAF; flow-animated
  objects = KINEMATIC bodies w/ slerp-interpolated substep targets; dynamics have
  sleep OFF + movement-gated broadcasts; drag/throw via holdBody/releaseBody; external
  writes detected by write-back DEVIATION → 250ms kinematic hold; hull colliders
  opt-in via userData.physics; Inspector Physics section; SimControls HUD + `P`;
  **CL-A colliders v2**: every shape is built from `colliderSpec.js` — ONE source of
  truth shared with the viz — RELATIVE to the CURRENT body pose, so
  `rebuildColliders`/`physicsShapeChanged` swap shapes MID-SIM (no restart;
  joints/velocity survive; `liveParamsJson` widened to collider/sensor/freeze/
  material/mass; Inspector setPhysics AND the remote objectParameters applier poke
  it); SENSORS = trigger volumes (pass-through; pairs collected BOTH directions,
  per-frame dedupe → `fireObjectEnter/Exit` replicated stamps); `PHYSICS_MATERIALS`
  presets (ice/rubber/wood/metal); freeze axes via setEnabledRotations/Translations;
  21-B WIDENED the scene singleton and added the play/throw layer:
  `scenePhysics.js` is now the WHOLE shared physics config —
  `{gravity, ground{enabled,height,friction,restitution}, bounds{limit,action},
  material, damping, ccd, timeScale, play{interaction,grounded,simOnPlay}}` —
  with the message `type` UNCHANGED, which is the entire argument for housing
  the play block there rather than minting a second singleton: no dispatch case,
  no canApply entry, no handshake work, no handleDisconnected cleanup.
  `normalizeScenePhysics` is the ONE boundary and holds every clamp;
  `setScenePhysics` merges nested blocks and stamps MONOTONICALLY (a gesture
  writes several times per millisecond); `scenePhysicsSnapshot/Restore` return
  null at defaults so a default scene writes no key (L5 wires sessions.js).
  · `throwVelocity.js` (THREE only) = `velocityFromSamples`/`clampThrow`, shared
  by the gizmo release, play mode and the `throw` applier: a QUATERNION delta
  (Euler differencing is wrong across a wrap and wrong in general — YXZ couples
  the axes) and a MAGNITUDE clamp (per-component clamping ROTATES the throw;
  measured 4.6 degrees off on a skewed vector).
  · `simAuthority.js` (29-F, imports NOTHING) = `simulateVerdict`, the rule that ends a
  DUAL-SIMULATOR race in one pure function of four facts (are we simulating, our id,
  theirs, who we thought was stepping the world) -> keep | yield | adopt | clear | ignore.
  **THE LOWER PEER ID KEEPS THE WORLD**, which both sides compute from data they already
  hold, so no round trip and no new message decides it — and it is the SAME tie-break the
  football module's `isAuthority()` already falls back to with no sim running, so core's
  winner and a module's fallback authority are one peer by construction. `applySimulate`
  is the only place the rule can live (a peer cannot know it is racing until the other
  side's message lands, which is exactly what `maybeSimOnPlay`'s guard is still waiting
  for), and `ignore` is what keeps a SPECTATOR honest: told about two simulators it keeps
  the lower id, and a stop from a peer it was not watching must not blank
  `remoteSimulating` — that store is what arms the knock probes and play-mode grab.
  Yielding is `stopSimulation({yielded: true})`: see the gotcha for why quiet is not
  enough. `keep` also ANSWERS with our own start — redundant in an ordinary race, where the
  two starts cross, and the only thing that reaches a peer which never heard ours (one that
  travelled in after the run began: the push rides `sendHandshake` and is not repeated on
  arrival). Additive — a message with no `peerId` takes the pre-29-F path verbatim.
  · `playInteract.js` = play mode's own input path, deliberately NOT a lift of
  Scene's pick (the editor's select branch is a short STATIONARY click, its
  `$isLocked` bails guard six editor modes, and play mode's ray is NDC (0,0)
  every frame). The hold is a SMOOTHED KINEMATIC TARGET: kinematicTargetOf plus
  the SLERPed substep feed are already the other half of that spring, so
  smoothing the target costs no rapier surface and makes mass legible. A tap
  under 180ms fires `fireObjectClick` — play mode had no clicking at all.
  · `playSettings.js` = `resolvePlaySettings(scene)`, the shared block overridden
  field-by-field by scene-root `userData.play` publishers in a DETERMINISTICALLY
  SORTED scan (children order is per-peer, so an unsorted scan resolves
  DIFFERENTLY on two peers). DEVX #13; `grounded` in PointerLockControls is #14;
  `playMarkers` generalises the minimap's two hardcoded object names.
  · `moveSmoothing.js` = receiver-side interpolation of a remote physics stream
  (see the gotcha). · `PlayReticle.svelte` = the crosshair, presentation only.
  scene GRAVITY from `scenePhysics.js` (a sceneMusic-style latest-wins
  `scenephysics` singleton, applied at world create AND live); CUSTOM colliders are
  COMPOUND — one convexHull per SHELL, verts+pieces stored on userData.physics
  (1200-float cap), authored by `colliderEdit.js` (runs the REAL Edit Mesh tool on a
  scene-root proxy); **CL-C** collider node overrides the Inspector pick (shape
  'object' hulls the wired source object; sensor + scale) and the velocity node reads
  the LOCAL `objectSpeeds` feed — exact-ish on the initiator per-step, ~10Hz move
  deltas on peers) + `colliderHelpers` (CL-A viz: scene-root wireframe proxies from
  the SAME spec — green, amber sensors; `showColliders` local pref + per-object
  union; per-frame follow from Scene's useTask; hidden in wireframe view mode) +
  `joints` (#12: replicated sceneJoints defs — weld/revolute+motor, OBJECT-local
  anchors → body-local at sim start, jointcreate/delete + getjoints handshake,
  'joint' history kind, sender-side delete cascade, sessions persist),
  `inputRuntime` (#12: store-only SDK input — key codes + VR axes published by
  vrControls, claims 'keys'/'locomotion' gate PointerLockControls/editorNavigation/
  VR stick; module bindings list in Settings), `trackpadNav` (QW launch polish:
  window-capture wheel — two-finger trackpad swipes PAN via cloned-vector
  OrbitControls math with a STATEFUL 250ms gesture window (fast flicks stay pans);
  pinch/ctrl-wheel page-zoom guards (iOS gesturestart + body touch-action
  pan-x pan-y — the CANVAS gets touch-action:none or Chromium axis-latches pans);
  Settings: mode auto/on/off, reverse pan, pan + pinch-zoom enable toggles —
  all LOCAL prefs), `possess` (#12: tank-controls drive of
  any object + chase/orbit camera; possessing = selecting; ONE undo per ride),
  `handModels` (#12: custom hand GLB = IDENTITY — hash on `handmodel` msg + handshake,
  assetShare pull, rigid-at-wrist render), `terrainSculpt` (#12: brush raise/lower/
  smooth/flatten over the meshgeo channel (99 K6: the brush finds its vertices through the kernel's SpatialHash —
  terrain hashes its columns' x/z, mesh mode per stroke with a drift pad; no linear scan); weld by quantized (x,z) COLUMNS, rebuilt in
  the applyMeshGeo hook (`rebuildSculptCaches`) AND guarded by position-ATTRIBUTE
  identity so a same-tick brush after a remote/undo swap never hits a stale cache;
  one snapshot+undo per stroke; CL-B follow-up MESH mode (`sculptMode`): the same
  brush on ANY mesh — weld by full xyz, displacement along averaged NORMALS, flatten
  = hit tangent plane, smooth = Laplacian relax, 45k-float entry cap, cursor ring
  hugs the surface; SculptToolbar is a FLOATING dragWindow toolbar now),
  `sceneMusic` (#12: ONE shared background track, latest-wins `music` singleton —
  NOT piggybacked on environment; synced-clock loop offset; LOCAL volume/mute overlay),
  `shadowDefaults` (#12: objectsGroup-sweep sets cast/receiveShadow on every mesh;
  opt-out = userData.shadow=false) + `palette` (#12: paletteColorFor(uuid) deterministic
  default colors) + `viewMode` (#12: LOCAL Shaded/Shaded+AO/Wireframe;
  wireframe = scene.overrideMaterial, never per-material; L1-L5 removed the
  short-lived `custom` mode — a stored value reads as `shaded` — and `postSupported`
  is the AO capability gate generalised to every fullscreen pass),
  `scenePost` (L1-L5 + L-C THE SCENE POST STACK. **KEYED `'scene' | cameraUuid`** since
  L-C, the flowGraphs/shaderGraphs/hudDocs shape — `hudDocs` predicted this exact
  migration and named the post stack as the thing that would need it. A look ATTACHES
  to a camera by being keyed to its uuid; no new concept, the same way a HUD attaches.
  `scenePost` survives as a READ-ONLY derived view of the scene document (~20 readers),
  and every mutator takes the key LAST with a default, so pre-L-C call sites are
  untouched. `composeLook` APPENDS a camera document to the scene's — what HudLayer
  does with HUDs — with the camera's effects running AFTER, since a grade on the hero
  camera should grade the finished house look; `mode: 'replace'` is for the camera that
  is deliberately not the house look. `mode` lives ON the document so it replicates,
  saves and undoes with it. `lookOverride` is a SEPARATE per-peer runtime store
  (`hudScreenOverride`'s shape) that the `setlook` node writes: a game must never flip
  `enabled` INSIDE an authored document, or a runtime state becomes authored state the
  next edit broadcasts. Which camera is "active" comes from `cameraPreview.uuid`, the
  same source HudLayer uses. The original singleton was:
  the `scenePhysics` precedent — `{enabled, effects:[{id,kind,enabled,params}],
  changedAt}` with ONE `normalizeScenePost` at every store boundary — plus the
  `registerPostEffect` kind REGISTRY and the pure `planPostStack`. A deliberate LEAF
  (stores only, no third-party imports) so the planner is testable with no GL context
  and peerHandler/sessions/autosave can reach it. `isPass` is part of the registry
  CONTRACT, because it is what makes the merge grouping computable before anything is
  instantiated: consecutive `Effect`s fold into ONE `EffectPass`, a `Pass` (N8AO)
  breaks the run, and an UNKNOWN kind contributes no shader so the effects either
  side of it still merge. An unknown kind is PRESERVED VERBATIM through our editor
  and back onto the wire (the `normalizeAnnotation` rule) and skipped at PLAN time,
  where it is a rendering decision rather than a silent delete of a newer peer's
  work. `beginLookGesture`/`endLookGesture` collapse a DragRow scrub into one
  `'look'` history entry and one message. **THE VISIBILITY RULE, learned the hard
  way: a scene's authored look is SCENE DATA and renders for EVERYONE by default,
  exactly like the environment preset, fog and music — the first design gated it
  behind a local mode the viewer had to find, so an author had to tell each peer
  individually, and the auto-promotion latch (`viewModeChosen`, set by touching ANY
  view chip) then excluded that person from every future scene permanently.** What
  stays LOCAL is only the right to switch it off here. The personal Shaded+AO chip
  YIELDS to a look that sets its own AO (`sceneProvidesAo`; the chip disables with
  the reason — two AO passes double every contact shadow), and when it does apply,
  personal AO runs FIRST: it is shading, not grading) +
  `postEffects` (the COMPILER + the 12 built-ins; owns the postprocessing/n8ao
  imports so scenePost stays a leaf. AO's `quality`/`halfRes` default to `'auto'` =
  follow this viewer's shadowQuality, so a scene that pins neither behaves as it did;
  the HiDPI sizing and N8AO's private camera reference are registry HOOKS
  (`resize`/`retarget`/`applyLocal`) rather than special cases in the component. The
  LUT is an Explorer asset addressed by content HASH riding assetfile/getasset) +
  `viewportOverrides` (B: ONE keyed map for "the scene says X, but not on my screen".
  It exists because the alternative does not scale — wireframe lived in the view
  modes, the UV checker in the UV editor, post in its own checkbox, and layers 2/3
  would each have earned another plus another round of "must my peers switch this
  on?". `shaders` is already DECLARED and unread so L6/L7 add a key, not a concept),
  `environment` (presets + scene-root rig, latest-wins sync,
  `passthroughActive` local sky lift; #12: sun casts w/ scene-fit frustum +
  env-shadow-catcher ShadowMaterial disc), `animatedImports` (raw-bytes objectfile sync;
  17-D2 the message carries an OPTIONAL `kind` 'gltf'|'fbx' selecting the parser —
  ABSENT means gltf, which is what every pre-17-D2 peer sends; the animimport undo
  entry keeps it on `fileKind` because `kind` is the history-kind key. 17-D:
  `animatedImportsSnapshot`/`animatedImportsRestore` are the ONE shared save path used
  by BOTH sessions and autosave — toJSON and the GLTF exporter cannot carry an
  AnimationClip, so a save carries the ORIGINAL file bytes, base64 CHUNKED at 32k;
  `clipInfo(uuid)` exposes the durations that only lived in the mixer record;
  `animationState(uuid)` is the accessor the Play Animation node reads through),
  `animationPreview` (17-E AUTHORED animation, the keyframe half: an object owns
  named CLIPS (`animations[uuid] = {clips:{id:{name,tracks,duration,loop}}, active,
  changedAt}`) of TRACKS of KEYS at absolute clip seconds, each key carrying the
  `ease` of the segment that FOLLOWS it. `normalizeAnimSet` runs at every store
  boundary, so a v1 `{from,to,bezier}` save becomes two keys and evaluates
  IDENTICALLY. `evaluateClip`/`sampleTrack` are the ONE read path (runtime + editor
  + auto-key). Channels: pos/rot/scale + a STEPPED `visible` + the LOOK set
  (opacity, color.r/g/b, metalness, roughness, emissive, light.intensity) —
  `channelApplies` gates them per object, `captureBase`/`restoreBase` carry the
  material state (incl. `transparent`, a render-program change) so Clear preview
  is faithful, and the bake SKIPS them (glTF needs KHR_animation_pointer).
  Rotation honours `userData.origin`, which is what makes a door swing on its
  hinge (read INLINE, like flowRuntime, to avoid the objectOrigin cycle).
  TIMING is three separate things: `updateAnim({duration})` = clip LENGTH, moves
  no keys · `retimeClip` = scale the movement · `setSpeed` = playback rate, no
  data change. TRANSPORT lives in `playback` keyed by uuid — clipId/playing/`at`
  (synced-clock stamp)/pausedAt/speed/reverse/`startedFrom`/`rangeIn`+`rangeOut`
  (the A/B window every peer evaluates); `playheads` is the per-frame readout.
  `stop` returns to `startedFrom`, `resetPreview` is the one that restores the
  base pose and releases it. Both halves REPLICATE (`animdata` latest-wins on
  changedAt, `animplay`, `getanim`→`animations`), undo through the `anim` history
  kind with `beginAnimGesture`/`endAnimGesture` collapsing a drag into ONE entry
  and ONE broadcast, and `parkAuthoredAtBase` (called from
  flowRuntime.parkAnimatedAtBase) keeps a scrubbed pose out of every save.
  `clipToThreeClip` samples a clip into real KeyframeTracks for GLTF export.
  17-E F5 MARKERS: `Clip.markers = {t,name}[]` carried by normalizeClip like
  fps/step — absent means absent, so old saves are byte-unchanged — with
  `addMarker`/`updateMarker`/`removeMarker`/`markersOf` writing through `editClip`,
  so they replicate/save/undo with the clip and need no channel of their own.
  Crossing one is an INTERVAL test in the tick between the previous playhead
  position and this one (`lastHead`, `markersCrossed`), destination end inclusive
  so a marker under a resting playhead cannot re-fire; a LOOP WRAP fires the two
  real pieces (prev..end, start..now) because the naive interval between the two
  positions is the part NOT travelled — measured with the branch removed: the late
  marker never fired, the early one twice, and one in the MIDDLE spuriously.
  F3 `ghostBase(uuid, object)` = a TRANSFORM-ONLY, read-only base for onion skin),
  `onionSkin` (17-E F6: faint SCENE-ROOT clones of the selected object at the keys
  either side of the playhead, the colliderHelpers/cameraHelpers pattern —
  `showOnionSkin` LOCAL pref, default OFF, per-frame `updateOnionSkin` from Scene's
  useTask. `depthWrite` stays TRUE (the documented postprocessing trap); each ghost
  owns its material and re-asserts its faintness after `poseAt`, which is posed
  from `ghostBase` because `restoreBase` would otherwise write the base's opacity
  over it; the clone keeps ONLY `userData.origin` (poseAt hinges on it) and is
  lifted into the object's PARENT frame afterwards, since poseAt writes a LOCAL
  pose; disposal frees the materials this module made and NEVER the geometry, which
  the clone shares with the real mesh),
  `objectOrigin` (17-D: PER-OBJECT transform origin — a LOCAL pivot offset on
  `userData.origin`, so it replicates/saves/undoes free like userData.physics.
  Deliberately NOT baked into vertices: baking rides meshgeo, which stamps
  `faceEdited` and would LOCK the parametric Geometry rows forever. Presets
  bottom/centre/median/world/children + `vertexSelectionWorldPoint()` in meshEdit for
  the HINGE point. `bakeOriginForExport` bakes onto an export CLONE because glTF
  carries only TRS — scale THEN rotate the offset, and shift children too.
  attachMultiPivot serves ONE object when it has an origin; flow Spin/Orbit turn
  about it (`originPivotOf`/`spinPositionAbout` exported for headless coverage,
  userData read INLINE there — importing objectOrigin would close flowRuntime →
  objectOrigin → history → flowRuntime); joints anchor on it. Colliders/dynamics
  deliberately untouched: a dynamic body rotates about its CENTRE OF MASS),
  `prefabs` (local IndexedDB library), `explorer` (LOCAL asset library: IndexedDB index
  + per-item blobs, content hashes, thumbnails) + `explorerDrop` (drag-out placement/
  texturing) + `assetShare` (assetfile/getasset hash push+pull → 'Shared' folder) +
  `packs` (N6: Explorer Packs — libraryList defaults + manifest.json .zip imports,
  normalized; LOCAL library, only PLACED objects replicate; PACKS_BASE off-bundle CDN
  const; PACKS.md committed format. **R22 round 11 — A PACK YOU MAKE YOURSELF**:
  `createPack`/`addToPack`/`removeFromPack`. It is an "imported" pack with no zip behind
  it — same record, same shelf, same menu — so nothing downstream learns a fourth kind;
  the only new thing is that it starts EMPTY and grows by drag. THE NAME IS THE IDENTITY
  (packByName, itemCache, the installed-list dedupe, the thumb-cache prefix,
  `activeFolder`'s `pack:<name>`), which is why 21-G1's `renamePack` writes only the
  TITLE and why `createPack` mints a `user-<slug>` that cannot collide — the typed name
  is the title. A pack ITEM is a REFERENCE to a library record, exactly as an imported
  pack's already are, so nothing is copied and no bytes move; a duplicate id is refused,
  a dropped FOLDER means its whole subtree, and a DEFAULT pack refuses because its
  contents live on a CDN this machine does not own. `addToPack` re-runs `loadPackItems`
  when the pack being filled is the one on screen — `openPackItems` is a separate store
  from the registry, and without that the grid does not grow until you navigate away)
  + `ModelPreview`/`ModelPreviewWindow` (N4: standalone
  three.js preview canvas + popup, `enable3dPreview`),
  `meshPivot` (PR #134, LEAF — imports THREE + two stores + the `proportional`
  leaf, and NOTHING from meshEdit/faceEdit, which import it): the mesh editor's
  custom transform PIVOT — where the gizmo sits and what rotate/scale turn
  around, in all three element modes. LOCAL per-object pref in localStorage,
  stored in OBJECT-LOCAL coords so it rides the object's own transform;
  deliberately NOT `userData.origin` (that one is REPLICATED and drives joints /
  flow Spin/Orbit / the export bake). Three ways to place it: from the selection
  centre (reuses the `proportionalAnchor` providers), a PICK mode (the 19-B
  `snapAnchorPicking` shape), and an armed MOVE mode where the gizmo carries the
  pivot (the 17-D `pivotOnly` shape — the divert is the FIRST statement of both
  gizmo hook pairs, ahead of `proxyGesture`/`beginFaceGrab`, so an armed drag
  never opens a gesture it must unwind; no geometry, no history, no wire). The
  marker PREVIEWS during a drag without writing the store — a write notifies the
  re-seat listeners and the proxy would fight the pointer. `registerMeshPivotListener`
  is the seam both element modes re-seat through. Pick and Move are mutually
  exclusive and both answer Escape through the EVENT verdict (three handlers).
  THE VERTEX GIZMO went with it: `gizmoSeatLocal` = pivot -> multi-selection
  CENTROID -> single handle (it used to seat on the LAST-clicked handle), and
  `setAnchor` no longer hardwires `setMode('translate')`, which is why vertex mode
  never offered rotate/scale at all; `applyPivotTransform` mirrors applyFaceGrab's
  frame conjugation, absolute from a `proxyGesture` drag-start snapshot. Snapping
  needed NO new code — `snapping.apply()` writes the increments on the SHARED
  TControls the mesh proxy attaches to, so element drags always obeyed it; the
  toolbox just surfaces `snapEnabled`/`snapSettings`.
  **SHADER GRAPHS** (branch `feat/shader-graph-spike`, SH0-SH4) — per-object and
  scene-default node materials, four leaf-ish modules plus a dock tab:
  `shaderBackends` = the `registerShaderBackend(key,label,compile)` REGISTRY (the
  uvUnwrap shape; backends may be async) with TWO built-ins — `inject`
  (onBeforeCompile, patching three's OWN shader at its chunk anchors; SH0.5 measured
  it ~1000x faster than the alternative AND it is the only one that tracks a scene's
  LIGHT SET, so it is the DEFAULT) and `shaderfrog` (@shaderfrog/core behind a
  dynamic import — it can rewrite the whole program, so it stays as the "power"
  backend, and `fixShaderfrogArrayVaryings()` in vite.config.ts is what makes it
  work with shadows at all). `shaderCatalog` = curated node defs as pure DATA + a
  GLSL emitter each (+ one raw-GLSL escape node): 46 defs in groups Input/Math/Channel/
  UV/Utility/Output. A def may declare `nativeType` (what `emit` RETURNS, required for
  any MULTI-OUTPUT node -- the compiler declares one temp per node and the swizzled
  outputs read it, so the temp cannot be typed by whichever output a graph wired first;
  Texture read through `.a` used to emit `float t = texture2D(...)`) and `stages`
  (absent = both; View direction / Fresnel / Normal map are fragment-only). `shaderCompile` =
  `compileShaderGraphToIR`: a memoised DFS from the Surface node's wired taps that
  hoists every node into a TEMP (a reused subgraph compiles ONCE), coerces types
  explicitly, guards cycles, and folds per-node `requires` into three's defines.
  TWO PASSES since the tap round: the FRAGMENT taps (albedo/emissive/roughness/
  metalness/normal/opacity/ao) and a VERTEX pass for `position` displacement, each with
  its OWN body, temps and cycle guard (the stages are different programs) while uniforms
  and preludes are SHARED. `emit` receives the `stage`, and an unwired socket's default
  is translated through `VERTEX_EQUIVALENT` (vUv -> the `uv` attribute, normalize(vNormal)
  -> objectNormal) as a CENTRAL rule, because forgetting a per-socket annotation fails
  SILENTLY -- vUv exists in a vertex shader as an `out`, so it compiles and reads
  nothing. The inject backend's anchors: albedo `<map_fragment>`, opacity
  `<alphamap_fragment>` (still ahead of `<alphatest_fragment>`) + `transparent = true` on
  the CLONE, roughness/metalness their own maps, normal `<normal_fragment_maps>` (after
  `<normal_fragment_begin>` declared it), emissive `<emissivemap_fragment>`, ao
  `<aomap_fragment>` (after `<lights_fragment_end>`, so `reflectedLight` exists), and
  vertex `<begin_vertex>` as `transformed += expr`. `customProgramCacheKey` hashes BOTH
  stages. Two limitations shared with three's own displacementMap, documented at the tap:
  normals are not recomputed, and the SHADOW pass uses a separate depth material this
  injection never reaches, so a displaced object casts its undisplaced silhouette.
  `shaderTextures` = an Explorer content HASH resolved to a THREE.Texture, cached per
  hash, with an `assetShare.requestAsset` pull + a listener-driven RETRY when the bytes
  land (golden rule 9). Deliberately NOT an embedded dataURL the way material textures
  work: a graph document replicates WHOLE on every edit, so an embedded image would
  re-send the texture to every peer on each slider nudge. Wrap is REPEAT (Tiling/Panner
  push uv outside 0..1 by design) and an unresolved hash holds a 1x1 WHITE placeholder,
  because three substitutes its own empty texture for a null sampler and that samples to
  ZERO -- a late joiner would sit looking at a black object while the pull ran.
  `shaderGraph` = the documents, keyed `'scene' | objectUuid | 'post:<id>'` (the
  flowGraphs precedent) with `graphKeyFor` = own -> scene default -> the object's
  real material; `setShaderGraphFor` is the SINGLE write path (setPhysicsFor
  precedent, `silent` for the applier); `captureBase`/`detachFrom`;
  `parkShaderMaterials` hooked into `parkAnimatedAtBase`; a debounced compile that
  KEEPS the last good material on failure. `shaderSync` = the wire + the
  `'shadergraph'` history kind (it is the module whose BODY calls
  registerHistoryKind, so nothing in history's import subtree may reach it).
  Multi-slot objects are REFUSED, the switchMaterialType precedent. UI:
  `components/editors/ShaderEditor.svelte` (a FLOW_FAMILY dock tab, its own xyflow
  instance so flowGraphs/nodesync stay byte-untouched; scope follows the SELECTION
  like the node editor's flow graphs, so there is no scope control. It was the ONE
  dock view with NO FLOATING MODE at all — no `docked` flag, no dragWindow, no window
  chrome — and TWO other modules carried an exception for that fact (`panelToggles`'
  `dockOnly` shape, and `dockMenu.dockTabItems` withholding "Undock" rather than
  shipping a row that could only do nothing). It has UvEditor's docked/floating split
  now — `shaderDocked` + `#shader-window` with dragWindow / a KEYED focusStack /
  tabbable / bottomDockable / a corner grip, plus the `dockModeArm` consumer that is
  what makes Undock and drag-a-tab-out reach it — so both exceptions are gone and the
  seven dock views behave identically) +
  `ShaderSidebar.svelte` + `nodes/ShaderNode.svelte` (ONE generic node for the whole
  catalog) + `nodes/ShaderTexturePicker.svelte` (a file input that imports into the
  Explorer, an Explorer drag-drop target, thumbnail, clear, and a "waiting for peer"
  state; PUSHES the bytes on assign) + `nodes/ShaderVectorInput.svelte` (one number
  field per component for a vec2/vec3/vec4 param -- without it such a param fell
  through to the generic TEXT input, which wrote the string "1,1" back and
  `uniformValue` read it as a COLOUR, so a vec2 became [1,1,1]; that shipped, and it
  affected the Vector 2 / Vector 3 nodes too). Both pickers are shared by the node card
  and the properties pane, and neither is wrapped in the card's `<label>` (a nested
  label double-fires the click). The picker's HOVER CARD is PORTALED to body (xyflow
  transforms its pane, so a `position: fixed` child would be positioned against the
  panned/zoomed pane) and GROWS UPWARD anchored by `bottom` — this editor is a bottom
  dock, so the space above the swatch is the empty viewport while the space beside it
  is the graph, and bottom-anchoring bottom-aligns it without knowing its height, so a
  wrapped name cannot push it off screen. The node-card NAME is clamped (58px): xyflow
  sizes a node to its content, so an unbounded filename stretched the card.
  **SH5** the Inspector's Material section shows a shader-driven notice (Open in Shader
  editor / Detach) and HIDES the material editors while the whole selection is driven —
  they would write to the clone the next recompile discards; `fanMat` skips driven
  members with a counted toast; cast/receive shadow stay (object flags, not material).
  Detach DELETES the object's own graph, because restoring the base alone is undone by
  the reconcile, and an object driven by the SCENE default gets an explanation instead
  of a button that cannot work. `openShaderEditor()` is the seam the notice and the
  objectMenu 'Edit shader' entry share. **SH6** `api.registerShaderBackend(key,label,
  compile)` — namespaced `mod-<id>-<key>`, returns its PROMISE, teardown in the module
  journal, and an UNKNOWN backend falls back to inject with `userData
  .shaderBackendFallback` stamped (not just the disabled case: a peer that never had
  the module receives a graph naming it). **SH7** the `setuniform` flow node writes a
  live uniform LOCALLY per peer (the setcolor pattern — the value already arrives
  through the replicated flow graph), reached through flowRuntime's primed `shaderRef`;
  numbers only, and the editor's info pane lists the generated `u_<nodeId>_<param>`
  names so a flow node has something to address. **The MANUAL is a `doc` line per def
  in a DOCS map** (helper-made nodes have no literal to hang one on), feeding the info
  pane, the palette tooltip AND the docs-site tables from one string; `shader-node-docs`
  fails if a node ships without one. Plan + as-built: cloud `plans/core/pending/shader-graph-editor.md`; the
  scene-wide half (post stack, layer 2) is `scene-look-post-processing.md`.
  **73 AI3 — THE `</>` VIEW AND YOUR OWN GLSL** (`shaderCode` pure leaf + `shaderCodeGuard` +
  `shaderCodeProbe.worker` + `ShaderCodePane.svelte`). A document may carry `code: {use, vertex,
  fragment, uniforms}`; `use` picks code or graph, it rides the document so wire, undo and saves
  needed nothing, and surface only (post gets the GLSL + Graph JSON tabs). A shader cannot reach
  DOM or network, so the risk is a HANG, in layers: static gate (no recursion in GLSL ES, so loops
  are the only way to run for ever: `while`/`do` refused, `for` counts to a constant, the GLSL
  expression node refuses `;` braces `#`) → device block list → worker probe (own WebGL2 context on
  16x16; its clock starts when the worker holds the text, because module boot under load measured
  8 s and said nothing about the shader; it MUST lose its context on exit, the browser sheds the
  oldest past ~16 and that is the scene's) → first frame boxed by a fence dropped in a microtask
  from `material.onBeforeRender`, polled on a timer (rAF does not run in XR) → context loss turns
  it all off in the tab. A journal in localStorage written before a GPU can run the hash makes a
  crash count at the next boot. VERDICTS ARE THE DEVICE'S: never the document, never the wire.
  Field writes are value writes on the same material (no recompile). Test seams: `shaderCodeGuardForTest`.
  **108 M2 — A DRIVER COMPILE BEFORE ANYTHING AN APP WRITES IS KEPT** (`shaderCodeGuard` sandbox section,
  `shaderGraph.candidateMaterial`, `postGraphs.postCandidateMaterial` + `postBackends.effectPassMaterialFor`, lookTools
  `checkBeforeKeep`). A graph or code from create_shader / edit_shader / assign_shader / shader_code / create_post_graph is
  first compiled on the SCENE'S renderer but in a scene of its own (one sphere, a fixed light rig, a plain backdrop): a
  surface graph through inject on the target's own material (memoised per material type per call), a post graph as the
  EffectPass it would merge into (`pass.recompile()` builds the shader a composer only builds at its first render — without
  it the check compiled an empty program and passed everything), own GLSL as its ShaderMaterial AFTER the worker probe said
  `ok`. Only a runnable program is written, so a refused graph never reaches the wire and every peer keeps what it had; the
  older write-compile-revert stays behind it as the backstop for what the sphere cannot show (the object's attributes). TIME
  BOX: `compileAsync` + a race (8 s, `timeout`) + `contextLost` (`lost`) — real only where KHR_parallel_shader_compile
  exists; without it (headless Chromium on the Mac says so in the console) three's ready check blocks exactly as a first
  frame would. A scene-wide graph (scene default, post) is checked BEFORE the host's card, then asks as before (create AND
  edit; shader_code scene too). An edit that only moves VALUES is the same program (`programSignature`) and compiles
  nothing. PACING: `takeAppCompile(callerApp())` = 10 driver compiles a sliding minute per app (`connector:<who>` / `agent`
  / `assistant`, confirmGate). With no renderer, catalog-only graphs keep the IR check they always had and free GLSL (a
  `glsl` node, code) is refused. APP CODE is stricter than the person's (`appCodeProblems`): no `#` anywhere, no
  `precision`, 4,000 characters a stage, then `checkShaderCode`; an app's code is never marked "mine", so peers run it on
  their own passed probe. Tools (set_look, lean tier): `preview_shader` (the sphere picture as `image_url`, encoded by the
  dispatcher like take_photo; edit scope, since `text` sends driver input), `shader_code` (Your GLSL; `use: false` back,
  a stub-only document is deleted), `shader_glsl` (formatGeneratedGlsl or the code, capped 6,000, marked data; a read).
  The person's half: the Shader editor's Preview tab (`ShaderPreview.svelte`, eye), the same sandbox, redrawn 400 ms after
  an edit while open. Seams: `shaderSandboxForTest` (setVerdict / setStuck / setTimeoutMs / resetPacing). **A PEER'S OR THE
  PERSON'S OWN POST GRAPH ARRIVES UNCHECKED** (107b-int-3, #695's condition): `postGraphs.make` adopts it and asks the
  driver once per fragment (`checkDriver` → `driverVerdicts`); a refusal drops the entry and shows the driver's log as the
  graph's errors. THE VERDICT IS PART OF THE KIND'S `signature` (`'refused:' + fragment`): Outline rebuilds the chain only
  when `postStackSignature` changes, so a poke of `postStacks` alone rebuilt nothing and the refused program stayed live on
  the receiving tab (unit postGraphDriver; e2e connector-shaders-108 s9). Any late verdict that must change what the chain
  holds goes into a signature, never only into a poke. Old peers: no new
  node type and no new message; a node type a peer does not know (tested as a newer peer would send it) keeps the object's
  own material with "Unknown node type" in the editor on 1.84, the 1.88 candidate and this build, no console errors.
  Suites: vitest `shaders108`; e2e `connector-shaders-108` (OLD_APP_URL = built v1.84.0, BASE_APP_URL = built base).
  **THE HUD** (21-A, `hudDocs` + `hudSync` + `components/hud/` + the dock tab) — core
  had not one UI/2D/screen node, so a game's menu and score could not be authored:
  `dungeon-realms` hand-rolls a `#dr-gui` overlay at a hardcoded `z-index: 900` and
  `dungeon` a `#dungeon-panel` at 40, inside the `--z-window` band it does not own.
  `hudDocs` is deliberately `shaderGraph.js`'s SHAPE, not a new one — that module
  already solves "keyed documents that replicate, save four ways and undo", so the
  monotonic-stamp rule, normalize-at-every-boundary and preserve-a-newer-peer's-fields
  come pre-solved. A LEAF (svelte/store only), keyed `'scene' | objectUuid` even though
  the v1 UI only creates `'scene'` (a game prefab will want its own overlay, and
  retrofitting a key later is a migration). `setHudDocFor` is the single write path with
  a MONOTONIC per-key stamp; an UNKNOWN element `kind` is preserved VERBATIM and skipped
  at RENDER, never deleted (the normalizeAnnotation/scenePost rule), and `at` is a
  per-element stamp DECLARED AND UNREAD so a future per-element merge is additive.
  **The anchor is the 9-GRID plus PIXEL offsets, never 0..1 fractions** — fractions
  stretch text and borders on resize, and the 9-grid is literally what
  `dungeon-realms/src/gui.js` hardcoded as its CORNERS map. `hudSync` carries
  `hud`/`huddelete`/`huds`/`gethuds`, the `'hud'` history kind and
  `begin/endHudGesture` (one entry, ONE broadcast per drag); its BODY calls
  registerHistoryKind, so nothing in history's import subtree may reach it.
  **GOLDEN RULE 8, the decision that matters: the authored DOCUMENT replicates
  latest-wins, and the RUNTIME half never does** — an element's live text is derived
  from the already-replicated flow graph so every peer computes the same string, and a
  button press rides the existing `nodetrigger` path, so the whole batch adds ZERO new
  runtime message types. Screen visibility (`hudScreenOverride`) is PER-PEER ON PURPOSE
  — one player on the start menu while another plays — which the node card says out
  loud, because it is otherwise filed as "my peer doesn't see the menu". Whole-doc
  rather than per-element: a gesture already collapses to one broadcast, and per-element
  would need its own ordering, latest-wins-per-element and delete tombstones.
  `HudLayer.svelte` mounts at the App root BESIDE `<DungeonMinimap />` and OUTSIDE the
  `{#if !$isLocked}` block (a HUD that dies when you press play is no HUD) at `--z-hud`
  with NO new tier — it beats the camera PiP and loses to modal/toast/menu, which is
  right, an approval toast must cover a game HUD; `pointer-events: none` except buttons.
  Not rendered in VR (DOM is invisible in a headset; the in-scene path is a later phase).
  Keyboard menus claim through `inputRuntime.claimInput('keys')` so PointerLockControls
  and editorNavigation stand down — VERIFIED SAFE: the claim only gates a per-frame
  MOVEMENT task, not the `onKeyDown` that owns Escape, and the HUD never consumes
  Escape itself. `HudElement.svelte` is ONE renderer shared by the layer AND the editor
  artboard, which is why the artboard is REAL DOM rather than a 2D canvas: a HUD element
  IS a DOM box, and a canvas re-implementation would drift from the runtime look.
  A3's node group is `hudscreen`/`hudtext`/`hudbar`/`hudbutton`/`hudtimer`/`hudlist`
  through ONE `HudNode.svelte` card (the ShaderNode precedent) with an `<input list>` +
  `<datalist>` element picker (the PlayAnimNode clip field), so a node authored in the
  scene graph or naming an element this editor cannot enumerate still works. **The score
  display is `counter -> hudtext` and needed NO new code.** `hudscreen` acts on the
  trigger STAMP EDGE, not per frame (a live pulse reads the same time, so a toggle would
  flip at 60Hz); `hudtimer` derives its remaining seconds from `triggerStampFor`, so
  every peer reads the same number with no clock of its own; `hudlist` is an element
  WRITTEN INTO by id (`setHudRows`), never a value that flows, because the socket system
  has no arrays and every game wants a leaderboard. The `hudRuntime` store is throttled
  to ~10Hz AND written only ON CHANGE — the layer is real DOM. `HudEditor.svelte` is the
  6th `FLOW_FAMILY` member on UvEditor's shell (see the flex-feedback gotcha for the
  artboard sizing), and `Controls.svelte`'s `flowDockSnapshot` needs its `hud` lines or
  the tab never comes back after play mode. Plan: cloud `plans/core/pending/21-a-hud-and-sdk.md`.
  **21-D — THE HUD BECOMES INTERACTIVE, AND THE GAME SHELL** (`hudKinds` + `hudImages` +
  `hudActions` + `gameState` + `gameSync` + `HudElementPicker`/`HudPalette`/
  `HudActionsSection`/`GameCameraNode`). 21-A shipped a PRESENTATION layer; a user could
  not close the loop, had nothing to bind TO, and every kind rendered the same property
  rows. `hudKinds.js` is the ELEMENT REGISTRY (the `registerPostEffect` schema /
  `nodeCatalog` params precedent, imports NOTHING): each kind declares its own
  `fields`/`style`/`defaultSize`/group, and the palette AND the properties pane render
  FROM it, so adding a kind is one entry and nothing can drift between the two. The
  `fields` vs `style` split is EXPLICIT because they are stored in different places
  (`el.<key>` vs `el.style.<key>`). An element param is the AUTHORED value — what it
  shows with nothing wired AND the runtime fallback — never a second source of truth.
  `hudImages.js` is shaderTextures' cache/awaiting/listener-retry shape resolving an
  Explorer hash to an OBJECT URL (a DOM `<img>` cannot take a THREE texture, which is
  why ShaderTexturePicker could not be reused: its ready test is the texture cache, so
  it would sit on "loading" forever). **The four INPUT kinds (slider/toggle/dropdown/
  textfield) hold a VALUE, which is a THIRD kind of state beside the authored document
  and the derived runtime — it is authored by the PLAYER at play time and is not
  derivable from anything replicated.** `hudValues` is LOCAL per peer and an element
  opts in with `shared`; that default is the design, because a volume slider is mine
  and a difficulty setting is the host's, and the wrong default makes my own volume
  change everyone else's — the failure nobody files as a sync bug because it looks like
  the feature working. The shared half is the ONE runtime message this HUD line adds
  (`hudvalue`/`hudvalues`/`gethudvalues`), latest-wins PER ELEMENT on a monotonic stamp:
  unlike a document (one author, whole-doc, gesture-collapsed) these are touched by
  DIFFERENT PEOPLE AT ONCE, which is what a settings menu in a shared session IS. Values
  are play-time state, so a restore clears them and no snapshot holds them. `hudinput`
  reads one (a slider as a number, a dropdown as its INDEX in its own option list — what
  a Switcher wants — a toggle as 1/0, a field as text) and `hudset` writes one on the
  trigger STAMP EDGE, never per frame, or it fights the player's own pointer at 60Hz.
  `hudActions.js` is the CLOSED LOOP: a curated catalog as plain DATA (the
  `buildObjectMenuItems` shape) plus a builder that creates the source node, the action
  node and the edge as ONE replicated `flownodes` undo entry (flowTools' path verbatim,
  including the handle-qualified edge id peer dedupe depends on), REUSING an existing
  press node so three actions on one button share one source. The Actions section is a
  VIEW ON THE GRAPH — it scans `allNodes()` for hud nodes naming the element and walks
  one hop downstream to describe each binding in words (the Inspector shader-driven
  notice, one domain over) — and the artboard badges a WIRED element so a dead button is
  visible at a glance. **PRESS actions are offered only to kinds that actually FIRE**
  (`PRESSABLE`), which is NOT the same as `interactive` once the inputs exist: a slider
  is interactive and fires nothing, so it would have been offered "Start the game" and
  built a binding that could never fire. A TOGGLE does both — it writes its value AND
  pulses, which is what a Sound: on/off control wants. `HudElementPicker.svelte` is the
  D3 answer to "the dropdown works like a filter": the RESOLVED name (label + kind) with
  the screen beside it, a chevron opening the shared `ContextMenu` GROUPED BY SCREEN
  with `revealFilter` + a remembered height, an X to clear, an amber UNRESOLVED state
  for an id that is on no screen, and an EYEDROPPER whose seam is two write-once stores
  (`hudPickArm`/`hudPickResult`) rather than a callback, because the field lives in the
  node editor and the artboard in the HUD editor — with a TOKEN so a second armed field
  cannot consume the first one's answer. Picking a reference is not editing a layout, so
  the armed click changes no selection and moves nothing, and Escape cancels the pick
  before it cancels anything else (the mesh editor's pending-cut order). The old
  control's one virtue is kept INSIDE the picker: a typed id this editor cannot
  enumerate still works. `gameState.js` is the GAME SHELL on the `scenePost` template —
  a replicated latest-wins singleton `{state, outcome, round, startedAt, vars}` with a
  monotonic stamp, snapshot/restore (null while pristine, so an ordinary save is
  byte-unchanged) and a `game` history kind reading its direction by IDENTITY; `gameSync`
  carries `game`/`getgame`. **CAMERA POLICY: replicate the DATA, decide locally** — the
  press already replicates, so every peer calls `startCameraPreview` itself and the views
  converge with NO new message and nobody's viewpoint forced; `syncGameCameraNow` is the
  one-shot a LATE JOINER needs, which witnesses no transition. Screens gain `showWhile`,
  so a menu hides itself when the game starts with no wiring — and that is the only
  thing that can put a late joiner on the right screen. **Camera ATTACHMENT needed no
  new concept**: `hudDocs` was already keyed `'scene' | objectUuid`, so a doc keyed by a
  camera MARKER's uuid renders only while you look through that camera, and the artboard
  borrows that camera's aspect. The HUD is hidden in the VIEWPORT while authoring
  (`viewportOverrides` gains a `hud` key — its first real `renderLayer` caller — with
  `hudPreviewInViewport` as the eye toggle). Plan + as-built: cloud
  `plans/core/pending/21-d-hud-interaction-game-shell.md`.
  **21-E — GAME HARDENING** (roadmap 21-E, all eight phases): the layer between "the
  pieces exist" and "press Play and a game works". E1/E2 made the HUD editor WYSIWYG
  (content at 1:1 inside a transform-scaled stage — it used to scale boxes and not
  text; drag-drop finally had a consumer; adds land at the cursor; the layer drops to
  z 38 while authoring so it cannot cover windows) and the screen model sane (nullable
  `active` so "only when asked" is real; `hudDocKeyFor(graphId)` = own doc if it
  EXISTS else scene, which un-strands every object graph; `hudViewportDrag.js` =
  right-drag an element in the live viewport, found by RECT because a
  pointer-events:none box is invisible to elementsFromPoint). **E3 THE MENU INPUT
  MODE**: `playPointerFree` in sceneStore is a SUBSTATE of `isLocked === true` with
  ONE WRITER (HudLayer — any visible screen with `input: 'menu'` while playing);
  PLC releases the lock WITHOUT the exit path (the held-branch returns early on
  pointerFree), the camera FOLLOWS `$isLocked` through one $effect (the old two
  camera.set calls lived in onPointerlockChange, which never fires on a menu-substate
  exit), moveState zeroes on menu-open AND the keydown listener is gated (the claim
  gates the TASK, not the listener — a held W used to resume the instant a menu
  closed), onMouseMove gained the `pointerLockElement !== domElement` ownership gate
  it always needed, and Esc EXITS PLAY even with a menu open (Esc is not an
  activation-triggering event, so Esc-driven re-lock can be refused; games author a
  Resume button). `inputClaims` are REFCOUNTED (counts; contract byte-identical).
  keypress gained `edge: down|up|held` — up is the falling edge hold-to-show needed;
  the ~5/s held re-stamp skips `up` nodes. PAUSE PAUSES and is a GAME RULE (shared):
  physics via simPaused, flow EFFECTS via a pause-folded `effectTime` (a spin holds
  still and resumes with NO jump), flow/HUD/game nodes keep ticking so menus work,
  `gameElapsed` excludes banked+live pause spans carried IN the replicated singleton
  (pausedAt/pausedMs). Local per-peer pause deliberately does not exist: the world is
  a shared simulation. **E4 the logic nodes**: `latch` (set/reset PURE off the stamp
  log, toggle parity via the counter precedent, set/reset CLEARS parity so the halves
  compose), `delay`/`sequence` (fully pure: moment = stamp + offset, WITHHELD until it
  passes or stamp-edge consumers fire instantly; a cycle never fires), `once` (rearm
  DELETES the entry — a restamp reads as a fresh pulse), counter `reset` input,
  4-way `select`, `sound` trigger input. THE SEAM: event consumers split into PULL
  (triggerStampFor/value reads) and PUSH (counter/latch/once inside applyNodeTrigger)
  — `updateDerivedPulses` bridges them with replicate:false or delay→counter is a
  silent no-op. **E5 gamepad**: polling rides runTick (works in VR via pumpFlowTick),
  `gamepadPrefs.js` leaf (button/axis tables + rescaled deadzone), gamepadbutton/
  gamepadaxis nodes on the keypress model (axis = LOCAL value, peers read 0), the
  default left-move/right-look mapping behind the same claims/pointerFree gates,
  D-pad+A drive the HUD ring through the onInput channel, Settings ▸ Input. **E6 the
  character controller**: `charController.js` leaf — `charControl` null = NO
  controller = the built-in behavior BYTE-IDENTICAL (the parity contract, asserted at
  0.0%); walk mode hands Y to `tickWalker` with THREE-TIER ground resolution (rapier
  KinematicCharacterController capsule when a sim RUNS — never a scene collider; the
  dungeon raster; the ground plane), jump edge-triggered in the leaf; nodes
  charcontroller/possessnode/camerafollow/movespeed/moveinput; the wheel writes
  THROUGH `playMoveSpeed` while a controller is active so graphs can read/set speed.
  **E7 HUD content**: hudlist authorable three ways (pane rowsText, the `hudrows`
  node on stamp edges — rows DERIVE per peer, no message — and `api.hud.rows` with
  journalled restore) + `api.peerNames()` (DEVX #15's name half); dropdown options
  drivable via an optional `options` input on hudset; `hudRichText.js` renders a
  token tree through {#each} so a hostile string is never markup;
  `api.registerHudElement` (module kinds, cloudMount shape + {update,destroy}) and a
  user-scripted `custom` kind (code in the document, the script-node trust model,
  error chip on throw); the game pack (minimap = a top-down 2D PLOT, not a render
  target; iconrow/progressradial/hotbar/damageflash off a `pulse` runtime channel) +
  the menu pack (keyhint/tabs/scrollpanel/confirm with declared subPress sub-ids);
  style presets applied as ONE gesture. **E8**: the action catalog reaches
  playanim/sound/particles/impulse/reset-counter/toggle-visibility (chain actions),
  the objectMenu "Make collectible" recipe (onclick→latch→not→visibility + setvariable
  add, ONE flownodes entry per object), and the docs-site `build-a-game.md`
  walkthrough. Plan + as-built: cloud `plans/core/roadmap-21e-game-hardening.md`.
  **21-F — LEVELS, COLLECTIBLES v2, HUD EDITOR POLISH** (roadmap 21-F): `levels.js` —
  a SCENE ASSET is an ordinary content-hashed .tpscene in the Explorer. **21-G1 renamed
  the folder to `Scenes` and DEMOTED it**: `SCENES_FOLDER`/`ensureScenesFolder` premake it
  on the first save and that is all it is, because `levelItems()` discovers BY KIND (every
  item of kind 'scene', wherever it lives) with NO folder filter at all — so the folder
  renames, moves and deletes freely, a scene dragged into any folder still counts, and a
  PNG sitting inside `Scenes` is no longer offered as a travel destination. An existing
  `Levels` folder keeps working by construction. The exported names keep their `level`
  spelling (saveSceneAsLevel/newLevel/travelToLevel/levelItems/currentLevel) and the travel
  node's DATA keys stay `level`/`levelName` — both are in saved graphs and on the wire, so
  renaming them would be a migration for a word; the USER-VISIBLE copy is "scene"
  everywhere (Explorer's Save scene… / New scene… / Open here, the node card, the debug
  pill). `saveSceneAsLevel` strips the workspace,
  `newLevel` captures NOTHING, and `travelToLevel` is a LOCAL SILENT scene replace:
  the replicated trigger IS the netcode, so `applySession` gained
  `{backup, replicate, game, workspace}` opts (every default byte-identical) — no
  backup stash per hop, nothing sent (N peers broadcasting the same scene at each
  other otherwise), the file's `game` EXCLUDED and the live state re-asserted after
  the load (fork 3, campaign semantics; collectible latches are per-scene FREE
  because the latch nodes live in the level's own graph). A missing hash pulls via
  assetfile/getasset and WATCHES until the bytes land (the LUT rule); levels.js is
  reached from flowRuntime via PRIMED import only (sessions is history-family). The
  `travel` node acts on the stamp edge INSIDE the actionSeenAt family (a fresh node
  adopting a stale stamp would load a level on connect); a double-fire is
  SELF-LIMITING — the load replaces the graph containing the firing node.
  `allplayers` = the group-travel gate: each player answers the wired condition for
  THEMSELVES, the verdict rides the `playmode` presence message ADDITIVELY
  (latest-wins per peer, dropped with the mode), and every peer derives "everyone in
  play says yes" from the same replicated map, firing LOCALLY on the rising edge (the
  ongamestate pattern) — editor peers are spectators and do not count, nobody playing
  is not ready. `gamePresence.js` (F3, the campreview shape — NOT the userdata
  roster, which is a whole-array whitelist): `playmode` sent ONLY while playing
  (absent = editor, older peers unaffected), the late-joiner reply rides
  getmodulestate, drops at all three disconnect sites; the ABANDON WATCH (arms per
  round only once a real player was witnessed, one forward-only `lastPlayingAt`,
  HOST-only writer — `sessionHost === null`) is what makes "the game resets only when
  everyone has left play" real; `canResetGame` = admins under `rolesInfo`, else the
  host or anyone alone (inert without a plugin); REJOIN = a play press inside the 2s
  exit cooldown is QUEUED and replayed through checkPlay (it used to be silently
  eaten). COLLECTIBLES v2 (F2): the recipe stamps `whilePlaying` on its Visibility
  node — a marked node is DROPPED from the effect set outside
  `isLocked === true && roundUnderway()`, so the restore loop hands the object back
  and FORGETS it (manual visibility wins; the reported collect→Esc→invisible bug) —
  and `perRound` on Latch/Once, derived from `roundCutoff()` (null = shell unused /
  the round's `startedAt` while playing-or-paused / Infinity in menu-or-over). THE
  CUTOFF HAS A PULL AND A PUSH RULE: reads honour Infinity (a latch reads
  un-collected in menu — the locked fork) but `applyNodeTrigger`'s re-arm and
  parity-zero act on a FINITE cutoff only. Respawn is BUILT into the graph — a Delay
  off the CLICK (never the Once: rearm DELETES the entry a Once-sourced Delay
  re-derives its moment from) → latch.reset + once.rearm. Groups = every child MESH,
  ONE flownodes entry per group. **EVERYTHING COLLECTIBLE-SHAPED IN THIS PARAGRAPH LEFT
  CORE IN R3a** — the recipe (`gameRecipes`/`recipeDialog`/CollectibleDialog), the
  `collectcount` node and its chain WALK, `collectibleCountsFor`, the hudActions
  "showleft" entry and the debug pill's counts line all live in the collectible MODULE
  now (see the R3a status entry); what stayed is every PRIMITIVE they stood on —
  perRound/whilePlaying, roundCutoff's two rules, replicatesPulse, peerVars — which is
  the whole point of the split. The 7-node chain survives as a TEST FIXTURE
  (`helpers.makeCollectibleChains`), because those primitives still need covering. The
  `debug` HUD kind keeps its pill —
  a collapsed pill (state/round/elapsed/vars/per-player mode chips/module lines/fps,
  click-to-expand LOCAL, a 500ms sampler because half its sources have no store
  signal). F1: `hudArrange.js` (imports NOTHING) — 9 align/distribute/equalize ops
  as DATA over ABSOLUTE stage rects, written back through each element's OWN anchor
  (`offsetsFrom`, size first in the same patch), each op ONE hud gesture; the
  select/marquee tool pair (a MODE, not a modifier — a plain drag already means
  deselect); the artboard context menu's Add submenu categorized from the SAME
  `paletteGroups()` the palette renders. F5: `minimapDotColor` = ONE exported colour
  rule (SELF = the theme accent resolved to a literal, every OTHER peer =
  `peerColor(id)` — the old code fell back to a hardcoded green self while peers
  drew the id hash, so two screens disagreed about one person) + `showFacing`
  heading wedges (`facingAngle` = one atan2(z, x): canvas +y IS world +z). F7
  (cross-scene presence on the rooms layer) deliberately slipped to 21-G. Plan +
  as-built: cloud `plans/core/roadmap-21f-levels-and-polish.md`.
  **21-G1 — SCENES NOT LEVELS; RECIPE RE-HOMING** (see the levels entry above for the
  discovery change). Three more pieces. (1) **The object menu's `Game ▸` submenu is
  GONE** — its only entries were the two collectible recipes, and they moved to the NODE
  EDITOR's Game category via `gameRecipes.recipeMenuItems()`, injected by `Nodes.svelte`
  into the PANE menu (never `nodeCatalog`, whose list the palette renders as DRAGGABLE
  NODE CARDS — a recipe is an action) under its own `Recipes` section rule. It acts on
  the `selectedObjects` SET, never `selectionUuids()`: the sticky-primary fallback would
  offer the recipe over an empty viewport. THE TRAP IT FORCED: the editor's scope FOLLOWS
  the selection, so having something selected — the state the recipe is FOR — puts the
  editor on that object's empty flow, whose `#flow-empty-state` overlay covered the pane;
  it forwards `oncontextmenu` to the pane menu now (an explanation is not a modal, and
  `addNode` already created the object's flow implicitly from there). The removal follows
  21-C3's Road-menu ruling: this project is not only for games. (2) An Explorer item's
  menu gained **Download** (every library kind, `Download (.tpscene)` for a scene;
  fileHandler's anchor+objectURL path, excluded for pack-view cards which have no stored
  blob), and a PACK CARD in the Packs grid now routes to the pack menu instead of falling
  through to item CRUD on an id that does not exist. (3) **Pack rename**: the reported
  "the Audio Essentials folder can't be renamed" was never the folder — that library
  folder always renamed (measured) — it was the PACK ROW beside it, which had no rename
  at all. `packs.renamePack` writes the display TITLE only (`name` is the identity for
  packByName / itemCache / the installed-list dedupe / thumb-cache prefix /
  `activeFolder`'s `pack:<name>` / the default-row shadowing), through a LOCAL
  `packTitles` override map applied in `loadPacks` — a DEFAULT pack's title is rebuilt
  from the index on every load, so an in-list edit would silently revert on reload.
  Suite: `scene-folders` (44).
  **21-G2..G5 — PROJECTS, PER-PLAYER PROGRESS, CROSS-SCENE PRESENCE.**
  `projectManifest.js` (G2a, a LEAF: stores + idb + isViewer/peers) = THE ONE MUTABLE
  THING IN A PROJECT: `{scenes: {name -> {history[], pinned[]}}, assets[], changedAt}`,
  latest-wins on a monotonic stamp, ONE normalize (unknown fields preserved), the
  `manifest` message + `getproject` handshake reply, idb-persisted so a solo project
  survives reload. History is APPEND-ONLY and restore-previous RE-APPENDS (the pointer
  moves back, nothing is destroyed); `staleSceneHash` = the Explorer's amber update
  dot; `keepableHashes` = newest 10 + pinned (pruning is LOCAL BYTES, never history);
  editors publish, viewers never (inert without a plugin). G2b, THE REPORTED
  disappearing-object BUG: travel-away AUTO-PUBLISHES the departing scene —
  WRITER-ONLY (`sessionHost === null`; a .tpscene embeds a fresh uuid/createdAt/
  thumbnail per save, so N peers saving identical content would mint N ghost hashes),
  SIGNATURE-GATED (`sceneSignature` = the meaningful payload fields in fixed order,
  volatiles + the game field excluded — the zip hash cannot tell idle from edited.
  **R22 ROUND 11 CORRECTS THE "PROVEN STABLE" CLAIM**: it was stable for a bare box and
  NOT for any scene carrying an environment, physics, music, a look or a HUD — every one
  of those blocks is a latest-wins singleton whose restore re-stamps `changedAt` ON
  PURPOSE, and the signature was comparing the stamp along with the content. So an idle
  hop DID mint a ghost version, and the Explorer's open-scene guard offered to save work
  that did not exist. `stripStamps` drops `changedAt`/`startedAt` from the small keyed
  blocks before stringifying; `objects`/`animated` are left alone under the cost rule —
  they are the megabytes, and a module's `userData` is the one place such a key could
  legitimately BE content. See the gotcha) and
  NAMED-ONLY (an unnamed scene is not opted in). `travelToScene(name)` resolves the
  manifest pointer AT FIRE TIME — deterministic across peers, which no local folder
  order is; the travel card lists project scenes (latest) and library files (frozen
  hash) as two optgroups making two different promises. `projectFile.js` (G3):
  the `.tp` = project.json (PROJECT_FORMAT 1, V4-gated with a DIALOG — an import is
  one person at a file dialog, unlike travel) + scenes/<hash>.tpscene (kept versions)
  + assets; a pruned hash stays in history and is COUNTED, never silently dropped;
  import furnishes the library + manifest and LOADS NOTHING. `peerVars.js` (G4, a
  leaf): PEER-OWNED variables — `peervars {peerId, vars, at}`, whole-map, OWNER-ONLY
  writer (immune to the setvariable-add race by construction: one writer per row),
  monotonic per-sender stamp, getmodulestate reply, dropped only on DISCONNECT (a row
  survives its owner's Esc — a different lifetime from playmode, so a different
  message); NO automatic round reset (vars already outlive rounds; a game authors
  `On Game State -> Set Variable scope:player set 0`, each peer zeroing its OWN row).
  `perPlayer` chains: ONE helper (`replicatesPulse`) gates every fire* site, so a
  marked click stays in this peer's log and latch/visibility/count are per-peer free
  — the gem hides only for its collector. `setvariable` gains `scope: shared|player`;
  `peervariable` (mine/sum/max/peer) + the `leaderboard` sink node (derived rows,
  roster names, deterministic id tie-break); hudActions gains the `writes` role.
  G5 (F7): `cloudHooks.scenePresence` — the rolesInfo bridge one domain over; the
  rooms plugin publishes the project's OTHER rooms `{id, name, scene, hostPeerId,
  members: [{peerId, name, mode}]}` + an `invite` transport; Users renders per-room
  groups with mode chips, Watch DISABLED with the reason (it cannot reach outside the
  mesh), Invite only when the plugin provides it — and the popover host now ALSO
  opens on cross-scene presence alone (being alone in your scene is when "where is
  everyone" matters). cloudApi v2.4: setScenePresence/currentScene/playModes/
  peerRoster. Plugin half (cloud repo): rooms records carry {scene, members, invites}
  (PB fields in pocketbase-setup.md), a 30s presence POLL, invites riding MY room
  record (self-expiring ~2min; Join = connectToPeer — the ordinary join sync lands
  them in the scene). Plan: cloud `plans/core/roadmap-21g-projects-presence.md`.
  `editOverlays` (PR #133, imports NOTHING): park/strip for the edit WIREFRAME,
  which is a LineSegments CHILD of the edited mesh and therefore inside the
  serialized tree — a save taken mid-session wrote it into the file as a
  permanent, un-updatable wireframe that ACCUMULATED every round trip. Park hooks
  into `parkAnimatedAtBase` (the one ritual every serializer performs); strip runs
  at every object-parse site IN (sessions/autosave/peer create/history) plus both
  clone paths. Detaches WITHOUT disposing — clone() shares geometry/material.
  `meshTopology` (P9-P11, PR #111: STORED face partitions — the storage location, the
  validity invariant, the CSR raw-byte wire packing, `carryFaces`, and the
  `composeFaces`/`appendOrigin`/`appendedQuads`/`survivorOrigin` composition helpers the
  operators author through. Imports NOTHING, deliberately: it stays a pure unit outside
  the history-cycle family, and derivation stays in faceEdit where the operators live.
  Full contract in the faceEdit entry below),
  **102-boot-diet-2 — FACEEDIT IS A LAZY CHUNK.** No boot module may import `faceEdit.js` statically (it left both boots,
  ~30 KB gz). The boot half lives in `faceEditState.js` (the stores + local prefs with ONE subscriber each: persist ->
  faceEdit's `prefHooks` reaction -> meshEdit's listeners; the meshEdit / terrainSculpt / colliderEdit registries in
  `editHooks`; lookupEditable / triangleCount / editCapToast), `meshGeoApply.js` (applyMeshGeo + helpers: a peer's /
  an undo's `meshgeo` applies synchronously and IN ORDER; the open-session step is `editHooks.faceSessionSwap`) and
  `meshSoup.js` (readTriangles / trisTo* / shellsOfTris / stretchPositions). faceEdit re-exports all of it (same
  instances). Boot code reaches the rest through `faceEditLazy.js`: `withFaceEdit(fn)` (synchronous once loaded) for
  ENTRIES and commits, `faceEditNow()?.` for code that only matters inside a session. THE INVARIANT: an open edit
  session implies faceEdit is loaded -- enterEditMode / enterColliderEdit / carveTerrainAlong load-then-re-call
  themselves; faceEdit adopts itself into the loader at its own eval, so a session the debug hook or an agent tool
  opens is seen by the viewport. Prefetch: the editor at idle (App onMount), any page on entering VR, a sculpt /
  stretch tool on start. vrControls' evaluation-order list names faceEdit's DEPENDENCIES instead of faceEdit (34 A5).
  Suite `face-edit-on-demand`, unit `faceEditLazy`. Same lane: n8ao (`postEffects.loadN8ao` / `n8aoReady`, Outline
  starts it during the post warm-up when the warmed stack holds AO; suite `ao-on-demand`), FilePreviewWindow (App
  `{#await import()}` per preview), the FBX parser (await import at every parse), and `useKtx2`'s phantom edge
  (vite `treeshake.moduleSideEffects` + `boot-chunk-groups.cjs` PHANTOM_EDGES) all left the boot.
  **102-boot-diet-3 — THE DOCK EDITORS LOAD ON FIRST OPEN, THEN STAY.** No boot module may import AnimationWindow /
  UvEditor / ShaderEditor / HudEditor / TimelineEditor / MeshEditPopup statically (~120 KB gz left the editor boot).
  `lazyPanels.js` is the registry (key -> loader, `lazyPanels` store of loaded components, `loadPanel`, a failure
  never latches); App mounts each dock window through `LazyDockWindow.svelte`: closed-and-never-opened renders
  nothing, opened-and-loading is a PLACEHOLDER (docked: `setDockOccupant` at `$dockHeight` + DockTabs + title/icon,
  so the dock neither collapses nor jumps; floating: the stored rect/size, `data-lazy-panel`, never the body's DOM id),
  loaded = the body, MOUNTED FOR GOOD, closed or open. That last rule is the design: the bodies run close-time effects
  (the UV checker off, the Timeline's preview stop + scrub release, auto-key disarm on a selection change) and hold view
  state, all of which an unmount-on-close would break. What must hold BEFORE the first open lives outside the bodies:
  the active-sequence fallback is `sequences.keepActiveSequence(gate)` (App, gated `!isLocked && !embedMode` as the
  Timeline was), the SlotList warm-up is Inspector's module script. A new close-time duty in one of these bodies is
  fine; a duty that must run while the window was never opened belongs in a lib starter. Test pages: the debugStores
  hook loads every lazy panel before `__stores` publishes (suites open + act at once); `localStorage.debugLazyPanels
  = 'cold'` keeps the real path. Same lane: Bisect's first half rides the faceEdit chunk (stores in faceEditState,
  `faceEditNow()?.bisectClick` like the knife), Settings > AI is a lazy page (loads when Settings opens). Suite
  `dock-on-demand` (built: chunks, play never fetches, the prefetch, 3G first open; click / key / Ctrl+K / `show` cold).
  IDLE PREFETCH (claude:9's ruling): `panelPrefetch.js` (lazy, from Menu's idle callback) imports the five bodies'
  MODULES after the page's load event + idle, one at a time, mounting nothing; editor only (not embed / play), not on
  Save-Data / 2g / slow-2g; a failure is silent through `chunkReload.quietly` (a background load never raises "A new
  version is ready"); `localStorage.debugPanelPrefetch = 'off'` is the cold-measurement seam.
  **102-boot-diet-4 — THE OBJECT MENU AND THE VECTOR ROWS LOAD ON FIRST USE.** No boot module may import `objectMenu.js`
  or `vector/vectorBoot.js` statically (editor boot -8.8 KB gz). They ride ONE lazy file: objectMenu.js imports
  vectorBoot.js and NOTHING else may (a second importer makes it a chunk of its own, and the export sits at its 900-file
  ceiling; a codeSplitting group with `includeDependenciesRecursively` dragged boot code onto both pages, and per-group
  `false` is refused under strict entry signatures). Boot halves: `objectMenuLazy.js` (`loadObjectMenu` /
  `objectMenuNow` / `objectMenuReady`; Controls keeps the request in `objectContextMenu` and renders when ready, so a
  first right-click / Shift+F10 waits and is never dropped; ViewportMenu's Selected row shows a disabled Loading row and
  fills in; a failed load drops the request) and `vector/vectorKeys.js` (the rows that ACT: Alt+V and the four order
  keys, so Ctrl+K lists them on its first open; the extrude watch; and the load triggers: first vector shape in the
  scene via vectorGate's `vectorCoreLoaded`, a shape / text selected, the tool or a point edit, VR, Settings or the ?
  sheet). Until the pen / point rows land, vectorTool / vectorEdit answer a press to each row's DEFAULT key. The idle
  prefetch fetches the object menu FIRST (`PREFETCH_FIRST`). TRAP, twice measured: an `import()` of a boot module from
  a lazy module that /play can also reach (debugHooks.js), or a static back-edge from the lazy module to its boot
  loader, gives the boot module a signature of its own = a new chunk file; publish through `debugHookRegistry` instead.
  vectorGate.js STAYS in both boots: the check (`cleanVector`) is already in the lazy vectorCore chunk and vectorGate
  is the hold (an empty stand-in, the record healed when the chunk lands; a failed load keeps refusing). Test pages
  preload the menu; `localStorage.debugFirstUse = 'cold'` keeps the real path. Suite `menu-on-demand` (built; two
  peers with the check's chunk throttled, a built 1.84 peer via OLD_APP_URL).
  **99 K2 — ONE COMMIT, ONE SENDER.** `meshCommit.js` (pure) is the only `meshgeo` builder (`meshGeoMessage`/
  `sendMeshGeo`; the wire is byte-identical, proved across two trees by `mesh-commit-two-tree`) and `compactMeshState`
  (what history keeps: Float32 positions/uvs, the partition packed Int32, so `entryBytes` counts what is HELD).
  `faceEdit.commitMesh(c)` = snapshot -> apply ('session' | 'object') -> broadcast -> record ('op' | 'entry' | false),
  the one path every mesh commit takes (session ops, commitMeshGeoTriple/Snapshot, the UV editor, adjust, live mirror).
  **99 K3 — ONE EDIT SESSION.** `editSessionState.js` (a leaf) holds it: `session.face` (`FS` in faceEdit: object,
  frame, faces, quadPartner, overlay(s), grab, adjust, proxy) and `session.vertex` (`VS` in meshEdit: object,
  handles, handleMesh, overlay, proxy, selectedHandle, selection, proxyGesture) replace the module globals; the shared
  part (uuid, entry, edited, kernel, ID selection) opens and closes in `editSession.js` on the 15-F moments. ENTRY IS
  LOSSLESS: the entry geometry is kept by reference and a leave with nothing edited re-emits it (never the welded
  kernel). The kernel is built after entry in `meshSession.worker.js` (lazy `meshSession.js`, skipped above the commit
  ceiling); stashed picks are stored as IDs (faces, vertices, edges = vertex-ID pairs). K4 runs bevel, extrude/inset/move,
  bridge/fill/solidify, merge/dissolve/delete, subdivide/symmetrize on the session's op mesh (`heldOpMesh` ->
  `sessionKernelCommit`/`objectKernelCommit`, IDs carried; the K3 adapter module had no caller left and went). History counts a typed
  array shared by several steps once (`meshBudget.historyBytes`; `meshCommit.shareIds` shares equal ID channels).
  **99 K5 — NO SOUP, LIVE EDITS IN PLACE.** `triFrame.js` (a leaf, THREE only) is the session's view of its geometry:
  `FS.frame` = the position attribute itself (zero-copy when plain non-indexed Float32), slot per triangle, uvs, an
  integer weld on the keyOf grid; every reader (faces, quads, shells, borders, loops, picks, overlays) runs on it and
  the soup-shaped exports (`groupFaces`, `boundaryEdges`, ...) wrap it — `FS.workingTris` is gone. A grab writes its
  corners into a SESSION-PRIVATE copy (`ensureLiveGeometry`; never the entry geometry, which a clone may share; a
  cancel puts the original object back), normals by `normalPlan`/`applyNormalPlan` (flat corners -> face normal,
  smoothing groups -> summed normal, untouched corners byte-identical; `applyMeshGeo` applies the same plan for a
  move so peers and undo match), the quad wire in place (`fromCorners`), the pick BVH refitted
  (`ensureBoundsTrees(root, skip, live)`). The adjust engine's kernel ops return a flat `state` (soup lazy), and a
  scrub with an unchanged layout writes in place. The edit wire reuses `FS.frame` + the DERIVED `FS.quadPartner`
  while `rebuildFaces`' stamp still matches (same frame, same position attribute + version: `wireReuse`), so a
  commit welds and pairs the mesh once, not twice. Suite `mesh-live-edit`.
  `meshKernel/` (99 K1; the app reaches it only lazily, through meshSession.js — K4 moves the operators onto it): a
  headless face-vertex mesh in flat typed arrays (BMesh disk + radial cycles), no three.js in
  the core (`three.js` is the one adapter that imports it), stable vertex/edge/face IDs = slots
  never reused until `compact()` (returns old -> new maps), n-gons, per-corner attributes,
  material per face, a CSR `SpatialHash`, triangulation only as OUTPUT (a per-face cache with
  order keys, so geometry -> kernel -> geometry is value-identical; every mesh of every scene
  is held to that). Import welds by EXACT equality (lossless; a sphere's uv seam stays open —
  `weld: 1e-4` is the editor's tolerance). Adapters speak today's CSR packing and `meshgeo`
  fields, plus optional ID channels. One-page API: `src/lib/meshKernel/API.md`,
  `uvEditor` (UV1-UV5 + UV4, PRs #106/#107/#108/#109: the UV editor's whole core.
  Editing UVs IS a geometry edit — there is no standalone uv channel — so every UV
  write REUSES faceEdit's exported `readTriangles`/`trisToPositions`/`trisToGroups`/
  `trisToUVs`/`applyMeshGeo` + the existing `meshgeo` message + the triple-aware
  `'meshgeo'` history kind: NO new wire type and NO new history kind for UV work.
  `beginUvDrag`/`endUvDrag` are SNAPSHOT-DIFF, not delta — any in-place rewrite of
  `geometry.attributes.uv` between them replicates + undoes for free (the seam
  unwrap/island ops will use). `uvViewable` gates the CANVAS, `uvEditable` (the
  45k-float snapshot cap) gates only UV DRAGGING, `UV_WIRE_LIMIT` hides the wire on
  dense meshes — a model over the cap still shows its texture and still PAINTS,
  because painting writes a texture and never touches geometry. `uvTargetOf` answers
  "which object": the selection SET (never the sticky `selectedObject`), an active
  Edit Mesh session counts, and a Group resolves to its textured child mesh
  (`meshWithUvs`). `uvFaceFilter`/`selectedFaceTris` scope the view + weld to the
  Edit Mesh pick — REQUIRED because a primitive's faces share UV space (a default
  BoxGeometry has 24 uv entries but only FOUR distinct coords, so an unscoped weld
  drags all six sides). PAINT: `beginPaintStroke` is ASYNC (it awaits the canvas
  seed), strokes stream as throttled `uvpaint`/`uvpaintend`, and the finished canvas
  commits through the existing `map` path so persistence + undo are free;
  `canvasY(entry, v)` maps v per the texture's `flipY`. UV4: `assignTrisToSlot`
  writes `tri.mi` and commits a meshgeo triple. PRO TOOLS (#110): `uvIslandsOf` =
  union-find over quantised (u,v) — the `shellsOfTris` shape but keyed in UV space,
  because an island is BY DEFINITION connected in 3D and separate in UV space, so
  position-welding would merge every island of a seamed mesh; `uvBounds` /
  `transformUvCluster` (absolute rotate/scale/flip about a pivot) / `fitUvToSquare` /
  `expandToIslands`; `unwrapObject` runs a backend and can be SCOPED to the Edit Mesh
  pick, rewriting only those faces; `textureInfo` / `resizeSlotTexture` (commits
  through the replicated map path, aspect preserved) and `uvCheckerOn` /
  `applyUvChecker` — a LOCAL-only UV test grid via `scene.overrideMaterial`,
  never per-material, because the object sync AND autosave both serialize
  `material.map` and would bake the grid into someone's scene) +
  UV-TX adds the ABSOLUTE half the live gestures need: `uvSnapshotOf` +
  `applyUvSnapshot` (idempotent move/rotate/scale of a snapshot about an explicit
  pivot — `transformUvCluster` reads the CURRENT values, so a call per pointermove
  MULTIPLIES, and its default pivot is the LIVE bounds centre, which drifts as the
  cluster it measures scales), `snapUvToPixels`, `nearestUvInDirection` (keyboard
  selection growth: UV space has no linear order, so a DIRECTION is the only
  traversal) and `uvIndicesAt` (re-derive a selection by COORDINATE after a commit —
  `applyMeshGeo` rebuilds index-expanded and renumbers every uv index, so a box's 24
  entries become 36 and a selection captured before it addresses different corners;
  harmless for one drag, a torn cluster once the KEYBOARD commits per keypress)),
  `modalGrab` (UV-TX U1: `createGesture({snapshot, start, apply, revert, end,
  onActive})` -> `{begin, move, refresh, finish, cancel, active, isModal, ctx}` — the
  confirm/cancel half of a drag, shared by the animation timeline and the UV editor.
  It owns the origin (in CLIENT coords), the snapshot, the window listeners and the
  commit-or-revert contract; the consumer owns all of the maths. `begin` with NO event
  is a keyboard gesture: no listeners, apply once, finish — which is how a nudge
  becomes one undo entry through the drag's path. `start` may set `ctx.pivot` and may
  ABORT by returning false (`beginUvDrag` can refuse). A MODAL grab listens in CAPTURE
  phase so the committing click cannot start the next gesture),
  `UvEditor.svelte` (the dock tab —
  `'uv'` in `FLOW_FAMILY`; hand-rolled 2D zoom/pan because nothing reusable exists.
  UV-TX: Move/Rotate/Scale armed on 1/2/3 (WORDS in the topbar), a left drag / a
  MODAL grab (middle-press a SELECTED point; middle elsewhere still pans) / the
  ARROWS all through `modalGrab`. The arrows apply WHATEVER IS ARMED about the
  current origin — one texture pixel, one degree, or 1% (Ctrl x10, Shift x100;
  scale is PER AXIS, left/right in U and up/down in V, Alt for uniform, and the
  shrink is the reciprocal so a press pair round-trips) — one undo entry per press.
  `Ctrl+Space` = keyboard vertex PICKING: the first press enters the mode and drops
  a cursor without touching the selection, later presses toggle the cursor's cluster
  in/out, the ARROWS walk the cursor while it is on (which is why it is a mode),
  Esc leaves and keeps the picks, a second Esc clears. One key for both entering
  and selecting, matching the timeline's Ctrl+Space; the cursor draws as a bigger
  transparent box and is re-derived by coordinate across a commit like the
  selection. `Ctrl+Shift+arrow` grows the selection directionally,
  `Ctrl+A`/`Ctrl+I`/`L`/`Esc`, Delete
  SWALLOWED (unhandled it deletes the object). Keys are claimed in CAPTURE phase on
  `#uv-canvas-wrap` (tabindex="-1", focused on every press) with stopPropagation,
  because 1/2/3 are taken TWICE over — the gizmo transform modes and, whenever a mesh
  session is open (the common UV case, since face scoping needs one), MeshEditPopup's
  element modes — and `anyModalOpen` does not cover this editor. Right-click opens the
  shared ContextMenu; both the keydown and the contextmenu listener are DIRECT, since
  svelte delegates them and panel chrome swallows delegated handlers. The transform
  ORIGIN is placeable (⌖ button / menu) and DRAGGABLE, snapping onto a uv point unless
  Alt is held — LOCAL, never replicated or saved),
  `uvUnwrap` (PR #110: a REGISTRY, not one algorithm — `unwrap(faces, options) →
  {uvs, islands}` with `registerUnwrapBackend(key, label, fn)`, so a hot-loadable
  module can add a heavier automatic unwrapper (xatlas/LSCM) or replace a built-in
  without the core carrying the wasm. Built-ins are box / planar / cylindrical /
  spherical projections + a SHELF packer; all pure, deterministic, scene-free — a
  backend maps triangles to UVs and the CALLER commits, which is what makes them
  testable by property (inside 0..1, aspect preserved, islands don't overlap) rather
  than by pinning floats. `normalizeAspect` never stretches per-axis (that shears the
  texture) and `unwrapSeam` shifts triangles that straddle the u wrap, or one face
  smears across the whole map),
  `units` (#20 P3, LOCAL leaf: display units for numeric fields. THREE kinds, not two,
  because the app is genuinely inconsistent about angles — 'length' internal METRES,
  'angle' internal RADIANS (`object.rotation`, the Inspector rows), 'angleDeg' internal
  DEGREES (`snapSettings.rotateDeg`, fov, the toolbox). Collapsing the two angle kinds
  would be a silent 57x error at half the call sites, so every field DECLARES what it
  holds via DragRow's `unit` prop. `displayDecimals` rounds with CEIL, never round: a
  unit whose magnitude is not a round power of ten may only come out FINER than the field
  asked for — log10(0.0254) is -1.59 and rounding gives WHOLE INCHES, 2.5cm steps on a row
  with centimetre control in metres. Typed input takes a SUFFIX whatever is on display
  (`12cm`, `4in`, `2'`, `90deg`), which is what makes one global setting enough. In the
  DEFAULT units every field is byte-identical to before it existed),
  `workspace` + `editResume` (#20 P5: which panels were open, plus the selection and any
  mesh-edit/sculpt session with its element picks. WHEN it comes back is the design and it
  is the user's call: a plain reload is a CLEAN SLATE, and the layout returns only on an
  explicit Restore / the auto-restore setting / a file load — so it rides the SAVED PAYLOAD
  (autosave + sessions + .tpscene) and there is NO localStorage copy and no boot-time
  apply. `snapshotWorkspace` returns null when nothing is open, which keeps an ordinary
  save unchanged AND stops a restore closing panels you have open ("restore less, never
  more"). editResume imports NOTHING — the live modules are handed in through
  `registerEditResumeSources` from Scene.svelte, the 15-D shape, because a static import
  closes a cycle (sessions.js is reachable from peerHandler; faceEdit/meshEdit/objectActions
  are in the history-cycle family)),
  `postBackends` (#20 P6: a post SHADER DESCRIPTION -> a postprocessing `Effect`. NOT
  shaderBackends, whose output is a MATERIAL — a different object with a different
  lifecycle, and collapsing them would hide that difference at the one place it matters.
  The FALLBACK lives in the REGISTRY, not the module-disable path: a peer who never had the
  module reaches the same unknown key, so `compilePostShader` falls back to the built-in
  and REPORTS `fellBackFrom` while the document keeps its original key),
  `bottomDock` (Flow/Explorer tabbed dock), `lockControl` (request-control, peerColor),
  `networkQuality` (N6/D3: LOCAL per-peer getStats RTT + relay dot, median, NOT replicated),
  `drawMode` (+`drawTool` 'freehand'|'spline' — the toolbar tool switch, phase 57) +
  the SPLINE trio: `splineTube` (PURE variable-radius tube builder — TubeGeometry
  sweeps ONE radius, so the sweep is hand-rolled; radiusAt reuses
  CatmullRomCurve3's own `(n-(closed?0:1))*t` segment mapping and every arc-length
  sample converts u→t through getUtoTmapping, plus normal-tested end caps,
  insert/remove point, `radiusFromDrag` multiplicative response) + `splineTool`
  (click placement w/ live tube preview, "Spline" mesh carrying its record on
  `userData.spline` — rides toJSON AND GLTF extras like `__uuid`, so late joiners
  edit it too; ONE write path: applySplineEdit / streamSplineEdit (throttled) /
  commitSplineEdit (+ the `'spline'` history kind), `splineedit` message = the
  RECORD only, receivers rebuild deterministically; Properties setters) +
  `splineEdit` (the session: scene-root handle group = point/radius/insert-marker
  InstancedMeshes, gizmo on an `isSplineProxy` for position, vertical drag on the
  amber dot for per-point radius, span-marker click inserts, right-click deletes;
  VR rides the GENERIC vrControls hook registries — no vrControls edits at all),
  `noise` (21-C1, imports NOTHING: `hash2i`/`valueNoise2`/`fbm2`. VALUE noise with a
  smoothstep polynomial, so every number comes out of `+ - * / Math.floor Math.imul`
  and integer bit ops and there is NO TRANSCENDENTAL anywhere — IEEE-754 does not pin
  sin/cos/exp/pow across JS engines, which is dungeon-realms' own rule and what makes
  a terrain built from {seed, params} bit-exact on every peer. fbm normalises by the
  amplitude sum, so `octaves` buys DETAIL and not height) + PROCEDURAL TERRAIN
  (21-C1: `terrainGeometry` in customGeometries + a `Terrain` entry in
  GEOMETRY_PARAMS carrying an optional **`build` HOOK**, which is the whole
  replication story — the existing `{type:'geometry', uuid, gtype, params}` message
  (~240 bytes), the `'geometry'` history kind and `userData.geometryParams` riding
  toJSON + GLTF extras mean NO new message type, no new history kind, and a late
  joiner rebuilding from the object's own stamp. A PlaneGeometry rotated flat then
  displaced in Y ONLY, so `amplitude: 0` is byte-identical to the flat plane it used
  to be, epsilons included — the loop is skipped, not fed zeros. Segments cap 48
  because 18·seg² = 41,472 floats is under the 45,000 meshgeo LIVE-PREVIEW budget a
  sculpt stroke streams (meshBudget raised the COMMIT ceiling, not that one); bigger
  worlds TILE on a shared seed plus per-tile `offsetX/offsetZ`, which are PARAMS and
  not a transform because a moved tile samples the noise in its own frame and seams.
  `geometryParamsOf` reads `userData.terrain` BEFORE the `geometry.type` fallback and
  DERIVES size/segments from the mesh — createGeometry bakes every custom builder
  into a plain BufferGeometry so toJSON carries real vertices, which means the type
  fallback resolved NOTHING and a terrain had no Geometry section at all) +
  `terrainCarve` (21-C3, a leaf: THREE + splineTube. `carveAlongSpline` is PURE and
  the CALLER commits — the uvUnwrap backend shape, which is what makes it
  property-testable with no GL and no scene. Arc-length `getSpacedPoints` bucketed
  into an XZ hash grid (cell = width/2 + shoulder) so each vertex tests O(1) samples,
  with the sample count floored at two per reach: coarser than that and a vertex sits
  between two samples, so its distance to the nearest SAMPLE overstates its distance
  to the CURVE and the road grows unflattened bites. flatten/lower/raise, clearance,
  and a curvature bank clamped to a quarter of the width. `splineInFrameOf` is
  load-bearing: a spline's record lives in the SPLINE MESH's frame (finishSpline
  re-seats it on the centroid), so carving the raw record flattens a strip at the
  origin — a plausible road in the wrong place) + `flattenActions` (21-C3 THE CALLERS,
  and the only half that touches the scene, the wire, undo or a toast:
  BOTH DIRECTIONS of Flatten, which is one menu CATEGORY: `carveTerrainAlong` (the
  ground conforms to the spline — ONE `commitMeshGeoSnapshot`, positions-only because
  the carve moves Y and never changes the vertex COUNT) and `drapeSplineOnto` (the
  SPLINE conforms to the ground — each control point drops onto the target and rests
  with the tube BOTTOM on it, hit + that point's radius, casting UPWARD for a point
  that started underground; commits through the existing `commitSplineEdit`, so the
  `splineedit` message and the `'spline'` history kind carry it). They are NOT
  variants of one op: one writes geometry, the other writes the record, so they
  replicate and undo through entirely different existing channels and neither needs
  anything new on the wire.
  Both choose their partner by a viewport CLICK, not a menu of names — `flattenPicking`
  + `startFlattenPick`/`flattenPickClick`/`cancelFlattenPick`, the `snapAnchorPicking`
  shape, with ONE Scene intercept for both because the interaction is identical. Two
  deliberate differences from the snap/pivot picks: the armed spline is held in the
  STORE rather than read from the selection (the partner click changes the selection on
  its way through, so a later read flattens the wrong pair), and a hit on the WRONG
  KIND of object keeps the mode armed with an explanation — those picks aim at a point
  on an object already known to be right, while this one can genuinely be pointed at
  the wrong thing. Reached by a dynamic import from objectMenu (primed by the Inspector
  while a spline is selected), which keeps the leaves out of history's import subtree.
  **SCOPE, settled after C4 shipped and worth not re-litigating:** conforming a
  heightfield to a curve is a GENERAL world-building operation (roads, rivers,
  footpaths, trenches, ledges, building pads), so it lives in core and reads in
  TERRAIN vocabulary — "Flatten terrain along this", never "Road". The lap half that
  shipped beside it in C4 (`roadGates.js`: `checkpointsFor` on arc length,
  `progressAlong`, and a quadrant anti-cheat so a driver cannot farm laps by reversing
  over the line) was racing RULES, and it made every spline in every scene sprout a
  Road menu for the benefit of one game. It was REMOVED from core — the race module
  owns it, and has to own it anyway since an installable module cannot import core.
  The code is commit 233c707; the reasoning worth carrying over is in the 21-C plan.
  Two constraints that shaped that call: a module cannot add object-menu entries at
  all today (`registerMenu` is a sidebar button), and there is no `api.commitGeometry`,
  so making the CARVE a module too would mean designing both seams first),
  `pathCapture`, `ping` + `pingAudio` (synth chimes, spatial), `voiceChat`
  (+spatial PannerNodes, VR PTT, setMicMode), `vrControls` (**34 R4 A5: a FAÇADE** — the code is `src/lib/vr/<concern>.js`: core, pointer, panels,
  hooks, locomotion, haptics, input, grip, tools, radial, frame, modes; `vrControls.js` re-exports exactly the
  147 names it always exported, so importers never change; a module-level `let` WRITTEN from two concern
  files lives in `vr/state.js` as `S.<name>` (an ES module binding is only assignable in its own file);
  new VR code goes in its concern's file, not in the façade — locomotion/teleport math,
  world pan, rigid grip grab, haptics, panel raycasts + the `executeVRMenuAction`
  dispatcher — namespaces panel:/props:/prefabs:/chat:/kbd:/face:) + `vrRadialMenu`
  (sector math, entry registry, ring nav STACK, controller-anchored pose) +
  `vrWindowPoses` (grip-hold window grab: anchor-relative persisted offsets; every VR
  follower panel poses through `applyWindowPose(group, id, anchor)`) + `vrPalette`
  (sRGB hue/sat disc math) + `vrKeyboard` (native key grid, one-shot shift buffer,
  `openVRKeyboard({initial, onCommit})` targets — reused by rename + chat) +
  `vrSleeve` (K, PR #75: forearm strip of ghost mini-primitives on the sleeve hand —
  left, mirrors right when `vrMenuHand==='left'`; trigger-drag a ghost into a held
  preview (rigid-follow, stick-Y scales 0.2–5), release creates at the preview pose
  with the grip-drop snap rules as ONE `aibatch` undo; K2 custom slots = grip-drop an
  object ONTO the strip → prefab snapshot in idb `vrsleeve-slots-v1` (LOCAL, cap 8,
  ✕ chips, spawn = replicated `instantiatePrefab`); gate = `vrSleeveEnabled`
  (Settings ▸ VR + `settings:sleeve` panel row, DEFAULT OFF); packaged as the
  `vrsleeve` core module — vrControls only carries GENERIC module-VR hook registries:
  `registerNavSuppressor` / `registerPanelGroupProvider` (beam/reticle family) /
  `registerVRTriggerHooks` (start/end/swallow, dispatched from Scene's
  select/selectstart/selectend) / `registerGripDropHook` (may consume a grab release;
  hook restores the pose, vrControls still releases the physics hold) /
  `registerVRFrameHook` — reuse these for future VR feature modules instead of
  hardwiring vrControls),
  `dungeonPlay` (raster collision/spawns from the dungeon module's userData.play
  contract), `geometryEdit` + `geometryParams`, `lightParams` (+local shadow-quality
  caps), `cameraClip` (LOCAL near/far prefs; far pairs with orbit maxDistance so
  zooming out can't pass the far plane; #16-P4 also holds `orbitPrefs` — rotate/
  zoom/pan speed, damping, invertY, re-applied whenever the controls remount) +
  `sceneBounds` (radius sweep feeding it), `cameraBookmarks` (#16-P4: unlimited
  NAMED views storing the LENS (fov+clip) and restoring it on recall; rename/
  overwrite/reorder/delete; legacy 5-slot payloads normalize at read),
  `cameraObjects` + `cameraHelpers` + `cameraPreview` (#16-P5 scene CAMERAS: a
  marker MESH carrying `userData.camera` — kind/fov/orthoSize/near/far/aspect/
  guide — so replication/undo/sessions/prefabs need NOTHING new; `setCameraFor`
  is the one write path (props history + objectParameters + poke, the
  setPhysicsFor precedent); scene-root frustum wireframes follow their markers
  (colliderHelpers pattern, `showCameraFrustums` local pref); PREVIEW mounts a
  REAL persp/ortho camera as threlte's default (CameraPreview.svelte) with
  Control = WASD/mouse flying that writes the pose back as ONE undo entry, a
  letterbox FramingGuide, Capture (offscreen render at the framing aspect), and
  replicated `campreview` presence + Join in Users), `gridSettings` (#16-P3 LOCAL
  grid look: cell size / match-snap-step / major lines / colours / fade / extent /
  follow / origin axes + #16-Q2 follow modes off/lookat/camera, cell-snapped, read
  by extensions/Grid.svelte), `cameraPip` (#16-Q4 the camera preview WINDOW: rect +
  target stores and the DOM→gl y-flip; CameraPipWindow.svelte is chrome only, the
  inset is drawn by Outline), `menuFilter` (#16-P1/P2
  the ONE context-menu flatten + ranking, shared by every menu incl. node search),
  `sceneAssets` (derived Scene manifest: audio/config/textures in use), `avatarModel`
  (avatar defaults, photo-card rule, per-shape hat anchors), `themes` (data-theme
  token blocks, local-only), `windowTabs` (+`closeGroup` = tab ✕ closes ALL members) +
  `windowFocus` + `docking` + `dragWindow` + `searchMenuUx` (floating-window system),
  `fileWindows` (floating text/image editor windows), `autosave` + `idb`,
  `annotationsHandler` (15-H scene notes v2/v3 — model
  `{id, objectUuid, objectName, offset, text, name, color, shape, label, author,
  authorKey, camera, follow, ts}`: `text` stays the DESCRIPTION and ONE
  `normalizeAnnotation()` runs at EVERY store boundary, so old autosaves/.tpscene/
  old peers load with defaults; the WIRE SHAPE IS UNCHANGED (`{type:'annotation',
  op:'set'}` carries the whole object and saves spread the base, so a newer peer's
  fields survive our edit). `authorKey` = a stable per-DEVICE key — 'Me' is
  DISPLAY-only (`displayAuthor`), a saved file always shows the owner's nickname,
  and renaming yourself re-stamps your own notes. `noteMarkers` = per-frame screen
  positions published from the RENDER stage for the DOM marker layer.
  `followingNote` + `startNoteFollow`/`tickNoteFollow` = the LOCAL follow session
  (translates camera AND orbit target by the pin delta, so the viewer's own orbit
  offset survives; handover via `cameraClaim`). `visitedNote` = where you are with
  no card open; `focusAnnotation` = go there WITHOUT opening (the
  `noteDoubleClickToOpen` pref); `sweepAnnotations` re-keys scene-root anchors by
  `objectName` and prunes orphans only after a 3s grace; annotation changes mark
  the autosave dirty via `markAnnotationsDirty`), `sessions` (+ .zip export/import bundling scene assets via
  fflate; #9: the SAME bundle is the first-class **.tpscene** format — `exportSessionZip`
  takes `{assets,packs,flow}` include-opts, adds a `packs/` section; `fileHandler` saves/
  loads it, Sidebar Files = [GLTF | Scene | ⚙cog].
  **R22 round 12** (the manager becomes a file browser): `sessionLibraryTree` (the saved
  `library.folders` laid out as indented rows — the structure was ALWAYS saved and simply
  never drawn) + `importSessionFiles` (chosen files and whole folders into the CURRENT
  library, MERGING BY PATH: `restoreSessionLibrary` recreates saved ids because it is
  putting a library BACK, while taking two files out of somebody's project is a merge into
  one that already exists). **AND THE MEASURED BUG**: `exportSessionZip` wrote
  `JSON.stringify(payload)`, and a project's `library.items[].blob` is a Blob — which
  stringifies to `{}`, so every download of a project entry arrived with its files GONE,
  silently, since R8. The blobs are real zip entries under `library/` now and session.json
  carries an INDEX; `restoreLibraryBlobs` is the read half, wired into both
  `readSessionZip` and `importSessionZip`. Downloads are `.tpscene` (the format this app
  reopens) and `.json` is kept; there is deliberately NO `.tp` from here — that is
  projectFile's format, written from the LIVE stores, and a second writer of one format is
  what that file's own comments warn against.
  **R22 round 11**: `buildSelectionPayload` (a .tpscene of a SUBTREE — see saveAs),
  `sessionFileList`/`sessionFilePayload` (the manager's picker is TWO levels now: the
  FILES in a saved entry, then the objects inside whichever is a scene — a scene-only
  entry lists the one file it IS rather than an empty list, and a texture is offered but
  REFUSES with the reason), the saved library rows carry their `thumbnail` (it was always
  on the record and simply never copied), and `viewportThumbnail` is the new PRIMARY
  picture path — a fresh frame on the LIVE renderer, read from its canvas, with the
  offscreen render kept as the VR fallback. See the thumbnail gotcha for why),
  `measure`, `cameraBookmarks`,
  `editorNavigation`, `lightHelpers`.
- `src/modules/` — core modules (hello = the smallest complete example, button =
  custom Svelte node UI, pong, vrsleeve = a thin shell over `$lib/vrSleeve` — LOCAL-only, register()
  just wires the vrControls hook registries, so disabling the module removes
  the sleeve entirely) + `index.js` `coreModules` list; manager enables/disables
  LIVE in both directions (34 R6: core modules unload as completely as user ones).
  **17-A moved piano/avatar/essentials/car/DUNGEON OUT to `theprototype-app/modules`**
  (installable from the manager's Browse tab) — they were pure demo content and
  are now the flagship gallery entries; the SDK grew what they needed
  (`api.create`/`moveObject`/`physics.set`/`physics.createJoint`/`isPlaying`/
  `physics.running`/`followCam`/`peerIds`/`flyTo`/`playSound`). pong stays core
  only because it still reads `globalCamera`/`userdata` directly. The dungeon's
  play layer (`$lib/dungeonPlay` + DungeonMinimap + the spawn/collision code in
  PointerLockControls/VRControls) STAYS in core: the module only publishes
  `userData.play` = {grid,width,height,minX,minY,rooms,floorValue} and core
  consumes it, so that is now a PUBLIC contract any module may publish.
- UI: `components/menu/*` (drawers/modals; visibility via stores + `hidePanels/
  restorePanels`), `components/editors/*` (flow editor + CodeMirror panels),
  `components/play/*` (player, avatars — photo = billboard card; the VR follower
  panels: Menu/ObjectsPanel/PropertiesPanel/ColorPalette/PrefabsPanel/Keyboard/
  ChatPanel/Stats — named `vr<x>-*` control meshes, all grip-grabbable),
  scene-overlay components (PingMarkers/PingHighlights (#12: uuid-carrying pings flash
  an object box)/PathWaypoints/LockHighlights), scene NOTES (15-H:
  `menu/AnnotationMarkers.svelte` = the SCREEN-SPACE marker layer — a pill badge +
  leader line to the exact 3D point, PRESENTATION-ONLY off the `noteMarkers` store;
  occluded markers fade their FILL and dash the leader while the number stays
  readable; screen-space clustering collapses overlapping badges into one counted
  badge that fans out on click. `AnnotationPins.svelte` keeps the in-scene meshes as
  the VR path (DOM is invisible in a headset) and its GROUPS remain the anchors in
  every mode; per-note `shape` is a VR-only distinction.
  `menu/AnnotationPopover.svelte` = ONE card with view+edit faces anchored beside
  its pin; `menu/NotesDrawer.svelte` = label groups w/ ‹ › traversal + pins toggle),
  `SimControls`/`SculptToolbar`/`MeshEditPopup` (#12
  runes-mode HUD pills — the MobileAddButton "own file so onclick doesn't mix with
  on:" precedent; M0: the sculpt + mesh-edit toolbars are TOOLBOX WINDOWS on
  `components/ui/ToolboxWindow.svelte` — keys `meshToolbox`/`sculptToolbox`/
  `meshKeysCheatsheet`), `components/ui/ToolboxWindow.svelte` (M0: the shared
  tool-palette shell — header-only `.move-handle` drag + `focusStack`, dragWindow
  `axis:'x'` width-resize so the auto-fill grid of FIXED 36px square cells reflows
  the COLUMN count while the height hugs content, section labels, status footer.
  Content contract, all styled from the shell via `:global`: `.tbx-label` /
  `.tbx-row` / `.tbx-seg` / `.tbx-btn` (+`tbx-on` armed, `aria-pressed` toggle,
  `.tbx-danger`, `.tbx-flash` one-shot) / `.tbx-cmd` TEXT command / `.tbx-hbtn`
  header button. It owns its SURFACE from `var(--surface, …)` — see the ui-panel
  gotcha. **Icons are for TOOLS you arm; COMMANDS render as words** — six
  near-identical 18px glyphs in a row are indistinguishable, and that alone
  produced two "selects everything" bug reports (Linked next to Loop, All next to
  Invert). #18-C adds: an optional `tabs` SNIPPET rendered between header and
  body (outside the scrolling body, so the element-mode tabs stay pinned) with
  `.tbx-tab`/`.tbx-tab-on`; `.tbx-primary` (pill Apply/Commit), `.tbx-sel` (a
  parameterized tool SELECTED but not armed — a RING, because an armed tool
  changes what a viewport click does and a selected one does not; its CSS must
  sit AFTER the `aria-pressed` rule, which a selected tool also carries, or the
  tinted well fills it at equal specificity); `.tbx-sec-head` +
  `components/ui/ToolboxSection.svelte`, a collapsible that renders NO WRAPPER
  element — the body is a grid and its rows span it, so a wrapper would make the
  whole section one cell. `max-height: calc(100vh - var(--dw-top) - 12px)` +
  a scrolling body (18-B: a tall toolbox used to hang its own resize grip off
  the bottom — measured at y=830 on a 720px viewport). At **≤640px it is a
  bottom SHEET** (`tbx-sheet`): full width, grabber-resized height persisted to
  `tbxSheetH:<key>`, drag/grip disabled via dragWindow's `inert`, and NO z-index
  override — Controls sits on --z-hud, so the sheet keeps its background under
  the HUD and pads its CONTENTS above it, the Inspector's contract),
  `components/menu/MeshToolOptions.svelte` (#18-C2: the contextual TOOL OPTIONS
  pane — one tool's parameters at a time, nothing when it has none; layout only,
  the toolbox keeps the toasts/flash/target checks and the Apply buttons call
  back) + `src/lib/meshToolParams.js` (its stores: bevel width/segments/profile,
  loopCuts, bridgeCuts, mergeDistance, symAxis/symKeep, and `optionsFocus` —
  which tool's options show, NOT the same as the armed `faceEditOp`),
  `components/ui/ToolIcon.svelte` (the custom stroke set for glyphs
  lucide lacks; 24px viewBox, stroke-width 2. **#18-C4 DUOTONE**: each glyph is
  `{base, accent?, accentFill?}` — base = the neutral geometry in
  `currentColor`, accent = what the tool CREATES/CHANGES in `--icon-accent`
  (a THEME_TOKENS entry falling back through `--accent`). A plain array is still
  a base-only glyph. ONE COLOUR PER STATE: armed sets `--icon-accent:#fff`,
  danger the danger red, a toggle `currentColor`; only resting and `.tbx-sel`
  are duotone. Rendering the SHEET is what caught wireframe and subdivide being
  the same square-plus-cross, and Bevel and Knife both being lucide Scissors.
  NO per-theme icon assets, by design — custom themes are token-only, so
  per-theme artwork cannot scale), shared
  `ContextMenu.svelte` (caps to viewport + scrolls vertically when tall, never
  horizontally; per-submenu flip via left/right/top/bottom — no transform),
  `components/ui/DragRow.svelte` (#16-Q3: THE numeric field — drag to scrub, type
  with LIVE updates, ↑↓ step one minor unit with Ctrl ×10 / Shift ×100, Esc
  reverts; SliderRow's box and every Inspector number use it, and its key/pointer
  handlers are DIRECT listeners because panels swallow delegated ones),
  `components/shared/WindowShell.svelte` (197: reusable window CHROME — collapsible/
  resizable/side-switchable primary sidebar + a multi-mode secondary panel that
  reflows opposite it; snippet slots topbar/primary/main/secondary; chrome-only,
  LOCAL prefs keyed `ws:<key>:*`; the Explorer is built on it, Flow is NOT — parity
  deferred).
- `tests/e2e/` — committed Playwright suites (`npm run e2e`, subset by name);
  `.cjs` because the package is `"type": "module"`.
- Docs (2026-07-24 split): SDK authoring docs live on the PUBLIC docs site
  (theprototype-docs: module-sdk.md + module-package.md); `MODULES.md` committed here.
  ALL planning docs live in the PRIVATE cloud repo (`theprototype-app/cloud` →
  `plans/core/`, local `../cloud`, beside this checkout). This repo's `/docs` is
  gitignored scratch space (pointer READMEs inside).

- `src/lib/knock.js` + `knockMath.js` (24-A) — A HAND KNOCKS A BODY. `knockMath` is the pure
  leaf (THREE + `throwVelocity`): a 6-sample/100ms probe ring, `contactOf` (sphere vs bounding
  sphere; `approach` = closing speed along the normal), `knockResponse` (`v' = v_body + n *
  approach * gain`, infinite-mass hand, spin from the TANGENTIAL slip — a sphere contact is
  central, so `r × Δv` is zero by construction), `cooldownStep`. `knock.js` is the runtime:
  VR hands arrive through a seam `Scene.svelte` passes in (it never imports vrControls), the
  desktop camera is a 0.35 m head probe, both carried into the objects group's frame. The
  HITTER broadcasts `{type:'hit'}` whoever it is; the INITIATOR applies it (`physics.applyHit`,
  the throw's sibling — `clampThrow` + the scene's `maxSpeed`, CCD over 5 m/s); a
  non-initiator predicts locally behind `knock.predict` and withdraws after 400 ms.
  `hit` is CONTENT (gateable, room-scoped), `by` is stamped from the connection, and its `at`
  is **`sessionNow()`** — A2 folds it into the trigger log beside every other stamp, so it has
  to be on 25-E's session clock, not the sender's raw one. `scenePhysics` carries the nested
  `knock` block, `enabled:false`, which is what keeps every saved scene byte-identical.
- `src/lib/lookPresence.js` (P2) — a peer's LOOK as PRESENCE, in the `campreview` shape:
  `{camera, mode, overrides:{post,shaders}, look}` sent on change and in the `getmodulestate`
  reply, dropped at both `finalizeDisconnect` sites. Watching a peer resolves the post chain
  from THEIR row (`Outline.svelte`), and 26-D's quality governor still applies on top — the
  governor is this machine giving up post to hold its frames, which watching must not undo.
- `src/lib/postGraphs.js` + `postGraphPresets.js` (P4) — a shader graph whose output IS a
  post-processing effect. `shaderGraph`'s `registerPostDomain` seam keeps the compiler core
  shared (`createCompiler(graph, outputType)` in `shaderCompile.js`); the post domain differs
  only in its inputs (SceneColor/SceneDepth/SceneNormal/UV/Time/Resolution) and its terminal
  (`postOutput`), plus `EffectAttribute.DEPTH` and a NormalPass added on demand.
- `src/lib/materialSharing.js` (D2) — two objects, ONE material, by id. The id is scene data
  and survives every carrier (wire, autosave, sessions, undo, GLTF rebuild) because
  `startMaterialSharing()` re-unifies by id whenever the scene changes; the SENDER fans the
  per-object messages a receiver already understands, so the wire is byte-unchanged and no
  capability-gate entry or older-peer story is needed. `materialsHandler`'s material-TYPE
  swap is the one op that replaces the instance rather than writing into it, so it hands the
  new instance to the sharers too.
- · The type-switch undo entry carries the WHOLE material before and after (`typeSwitchEntry`: rest + images + `mapDataUrls` + userData urls).
  While the entry is under `history.SNAPSHOT_LIMIT` (5 MB) it is a plain payload; over it the image data is HELD BY REFERENCE
  (TextureSource + url strings, never dropped), and undo / redo re-serializes it through `typeSwitchPayload`. The `materials` message is the same shape either way.
- `src/lib/flowPrefs.js` (114) — the node editor's mouse bindings as a LOCAL pref leaf
  (svelte/store + safeStorage): `classic` (left-drag pans, the default and byte-identical to
  every version before it) or `select` (left-drag rectangle-selects, right-drag pans).
- `docking.js` (81.4) — an edge holds TWO stacked panels: `docked` is
  `{left: string[], right: string[]}`, `dockSplit:<side>` is the share, and a DOCKED window's
  rect belongs to docking.js — so `dragWindow`'s and the object list's reveal clamps stand
  down for it, exactly as they already do for a tab member.
- **A three.js `visible` flip must call `sceneStore.noteVisibility()`** (mac-ui-leads-1): `visible` is a plain field nothing observes, so the object
  list's hidden marker reads `visibilityRevision`, which only that call (coalesced to one bump per microtask) and a poke flush advance. A flow effect
  calls it only when the final visibility differs from the last tick. LOCAL, never on the wire. Preview windows cascade under the clear-the-toolbar
  move through `dragWindow`'s `clearStep` (R22 round 12's 28 px step holds at 1280x720; suite `preview-animation`).
- `meshEdit.js` (F1/F3) — a proportional drag ends in ONE whole-geometry `meshgeo` commit
  (`commitFalloffSnapshot`), applied LOCALLY as well as broadcast: `applyMeshGeo` rebuilds the
  receiver index-EXPANDED while a `/create Plane` is indexed, so both sides must swap together
  or the sender's next `verts` indices address a layout the peer no longer holds. The selection
  is re-found by POSITION after the swap. `applyPivotTransform` now covers the falloff for
  rotate and scale by slerping the rotation and lerping the scale toward identity per vertex.
- `src/lib/gizmo/gizmoFrames.js` (PURE, three only) + `gizmoOrientation.js` (a LEAF: stores + the frame maths) +
  `orientationActions.js` (what the UI calls; reaches scenePick, so never import it from objectActions or
  multiTransform) + `components/menu/GizmoOrientChip.svelte` + `ai/orientTransform.js` (mac-gizmo-orientations). ONE
  RULE FOR "THIS ELEMENT'S FRAME", used by Edit Mesh's three modes, the object-mode orientation and the agent tools:
  face = Z the normal, X / Y seeded from the OWNER's axis least aligned with it and turned about the normal to the
  pick's longest border edge; edge = X along it, Z the mean normal of the faces that share it; vertex = Z the
  corner-angle weighted mean normal, X / Y the owner's axes laid into the plane; normals that cancel = the owner's
  frame. WORLD IS AN UNTURNED PROXY, not a flag: three draws Resize handles in the gizmo object's own frame whatever
  `space` says. Object mode: `gizmoOrientation` world | local | face | custom is PER PERSON, SESSION ONLY (no storage,
  no scene field, no message). World / Local on one plain object are three's own `space`, enforced once per frame in
  `multiTransform.tickGizmoOrientation` (every attach path lands there); every other case seats the selection pivot
  TURNED to the frame (`pivotFrame`), and one plain object under Face / Custom rides it as a `standIn` (Scene registers
  what a direct drag does for it: constraints held, auto-key). TYPED VALUES KEEP THEIR MEANING: the panel's rows read
  the pivot's turn SINCE THE SEAT and `applyPivotTransform` writes a turned seat through an unturned stand-in. THE
  RESIZE RULE: per-axis resize only when the frame is on every member's own axes (`framesAligned`), otherwise the even
  resize and `SCALE_NEEDS_DEFORM`; never the nearest own axis (drawn faces, three's own gizmo, the pivot maths,
  modalTransform's locked Resize, and `applyOriented` for an app). 1.91 (#827): A LOCK THE PERSON CANNOT SEE NEVER ACTS: a press-and-drag from the
  Move / Rotate / Resize button (and the phone strip) starts with the puck's chip lock (`modalTransform` `chipLocks()`
  seeds `st.locks`), the drawn faces honour it only while `#gizmo-axis-chips` is on screen, and GizmoOrientChip clears
  a lock on another style at once and a hidden row's after a short grace (not mid-drag). 1.91 (#823): GizmoControls
  guards the canvas's `releasePointerCapture` (Stop while carrying by the touch Grab threw) through
  `gizmo/pointerCaptureGuard.js`, which wraps an element ONCE (module WeakSet): the component remounts after every
  Play and selection gap, so a per-mount wrapper would stack. The default gizmo style is B on every device
  (`gizmoPrefs`: no 'auto', no pointer-kind store); no gizmo is drawn in VR. Gotchas: a `$effect` that seats the chip
  must not read the `$state` it writes; the shared ContextMenu's separator is `{section: ' '}`; a Settings card that
  moves pages reds lock-settings, lock-search and settings-shell by design. Since boot-diet-190 the chip and
  `orientationActions` load on the first selection through `gizmo/orientationLazy.js` (`warmOrientation`,
  `orientationAction`; /play never fetches them); the frame maths stays static with the gizmo. AI: `update_objects`
  takes move / turn / resize with `orientation` "world" | "local" | `{face: {object, normal, point}}`; `edit_shape
  {action: mesh}`'s vertex move takes "local" | "world" | "normal" | a face; a per-axis resize off the object's own axes
  is refused with the Inspector's sentence. No new tool name. Suites: e2e `gizmo-orientations` (B0 = the first press
  after the first selection), `gizmo-touch-default` (hit sizes on three phone viewports), `agent-orientations` (a real
  MCP stdio client; needs `npm ci` in tools/agent), vitest `gizmoOrientations`.
- `src/lib/gizmo/faces.js` (`lockHit`, `lockLine`) + `gizmoControls.js` (`tc.axisLock`) + `gizmoOrientation.js`
  (`gizmoAxisLock`, `AXIS_LOCKS`) + `GizmoOrientChip.svelte` (`#gizmo-axis-chips`) (puck-axes-build, #804) — THE PUCK'S
  AXIS CHIPS. With the puck (gizmo style C) a row of six 44 px chips sits next to the orientation chip: X Y Z, a gap, XY
  YZ XZ. Same seating rule as the chip (only on a side that shows the viewport; when the chip has no free side neither
  shows, and the Inspector's Transform block has the orientation but no axis lock). A picked chip holds the puck's drags
  to that axis or plane IN THE ORIENTATION IN FORCE (World / Local / Face / Custom): the disc and the lift move along
  it, the ring turns about it (a plane: about its normal), the knob resizes along it; when the frame is not on the
  object's own axes the knob stays the even resize and says why (the resize rule above). An axis pick draws a long line
  in the axis colour through the object, a plane draws none. The same chip again = free drag, the default. Per person,
  session only, like the orientation. TRAP: A `THREE.Line` IN A GIZMO FACE IS NOT DRAWN (this gizmo's render path;
  measured blank on both slot kinds): draw lines as THIN MESHES, like every handle. A suite's `visible` flag passed with
  the blank line, so puck-axes row .2b reads screenshot pixels. AI: no tool change (`update_objects` with orientation
  already reaches the transform). Suites: e2e `puck-axes` (folded + unfolded with real CDP touch, desktop),
  `gizmo-handle-long-press`, `gizmo-styles-103`.
- **1.92 GIZMO CHIPS, LOCK, CENTRE HOLD (#829, puck-chips-c7).** The puck's chip row is ONE compact pill (orientation +
  axis lock); a tap opens the chips. Setting `gizmoChips` (Settings > Controls > Gizmo "Show axis and orientation
  chips": Off / Compact / Always open) is kept PER STYLE (styles with axis handles start Off, the Puck Compact). World /
  Local are also in the Move / Rotate / Resize buttons' menu. An axis lock RULES the puck: the lift arrow and ring
  follow it, ruled-out handles are dimmed and inert, and the drag readout says what really happens (above the bottom
  bar on touch, under the gizmo with a mouse). A CENTRE HOLD (500 ms, 8 px slop) opens the gizmo menu
  (`gizmo/gizmoMenu.js`: Show chips, Orientation, Lock, Gizmo style, Handle size, Snap, Reset rotation / scale, Gizmo
  settings…); it is installed per element, and a hold further out stays the handle's. TRAP: a store notify on press
  stopped its timer. The orientation pill's menu ends with "Gizmo menu…"; `ContextMenu` has an opt-in `fitSheet`. NO
  gizmoMenu test hook: one split gizmoMenu.js into its own chunk (export manifest back to 885 without it). Suite: e2e
  `puck-chips-c7`.

- **THE VOCABULARY (roadmap 22 R4, locked):** a **session** is the mesh — one per invite link
  — and owns the project: its library, manifest, scenes and who is where. A **scene** is where a
  peer currently is inside the session, a TAG on the peer rather than a second connection. A
  **room** is the PocketBase discovery record only. New core/plugin surface uses these words; no
  PB field was renamed.
- `src/lib/sceneRename.js` (R22 R5, a LEAF, imports nothing): `manifest.renames = {from:{to,at}}`
  is what lets a rename survive the union merge (the wipe protection would otherwise resurrect
  the old key from any stale document); `foldRenamedScenes` folds a scene under a renamed key
  into where the name points, by LINEAGE (a shared hash) — a fresh scene reusing an old name
  stays and SPENDS the record; `resolveSceneName` is transitive with a cycle limit;
  `rewriteTravelNodes` patches by-name (`sceneName`) and by-hash (`levelName`) Travel nodes,
  idempotent. THE DATA HAZARD answer: graphs in files on disk are NOT rewritten (that would mint
  a version of every referencing scene); the LIVE graphs are rewritten on every peer locally off
  the replicated record (`levels.applySceneRenames`, deterministic — nothing sent), and
  `travelToScene` resolves a stale name at fire time. `travelToLevel` names an arrived scene by
  `sceneOfHash` FIRST (a renamed scene's file keeps the old name inside). The applier re-stamps
  the open scene's signature after a rewrite, or the dirty check honestly reads "differs from
  the saved version". A module-level `projectManifest.subscribe` in levels.js sits LAST (the TDZ
  rule) and applies renames in a MICROTASK — the applier renames library records and the
  shared-library sweep writes the manifest back. `explorer.renameItemsWhere(hashes, from, to)`
  = both shelves, by hash AND name; `levels.renameScene(from, to)` = project (replicated) vs
  loose (file + open name); `duplicateScene(item, name, {folderId})` additive opt (R6: a PASTED
  scene mints a scene copy under the copy name — the 24-C per-kind rule stays for every other
  kind). Suites `scene-rename` (46, two peers), `scene-duplicate` (29), vitest `sceneRename`.
- `peerScenes.peersAtScene(map, scene, mine, host)` (R22 R4) — the per-scene session roster,
  us included, through the same `roomOf`/`roomCtx` the popover uses, so card and popover cannot
  disagree. Explorer scene cards carry a presence badge in both views (`.explorer-here`,
  `data-here=<count>`, a coloured dot per person) and "Join <peer>" menu entries (held AND
  not-on-this-device cards) routed through `travelToPeerScene` (the guarded Go-to path). The
  invite link carries NO scene hint — the link IS the session, where the host stands is presence.
  Suite `session-scenes` (36, three peers).
- `src/lib/sceneLoader.js` (33 L1, a LEAF: svelte/store only) — A SCENE LOAD MAY TAKE TIME; IT
  MAY NOT TAKE THE WINDOW. Measured on a CPU x6 phone (scripts/scene-load-trace.cjs): Restore of
  Castle Courtyard was ONE 89 s task (`applyRestore` re-serialized every child with `toJSON()` for
  the wire — textures as PNG data URLs — solo or not) on a 51 MB full-geometry snapshot (Forest's
  was over the 50 MB cap: no crash recovery at all), and a template open froze 2 s (525 ms tasks).
  Now every task of those loads is under 200 ms, asserted by suite `scene-load`.
  · `slice(job)` = a cooperative yield for a LOOP (10 ms, throws `LoadCancelled` between two
  objects); `schedule(fn)` = the same budget for queued sync work. **ONE SHARED CLOCK**: a loop that
  awaits one scheduled item at a time starts a fresh pump per item through microtasks, and with a
  per-run budget the whole loop was one task (an 881 ms warm-up). `sceneLoad` = the ONE job
  `{name, verb, total, done, phase: preparing|reading|objects|models, cancellable, interrupted}`,
  drawn by `menu/SceneLoadBar.svelte` (toast stack's first slot, after 250 ms, CSS entrance — a
  svelte `fly` reads getComputedStyle = a whole-document layout mid-load; `#scene-load-bar`
  data-done/total/phase, `#scene-load-cancel`). A new load SUPERSEDES the running one (no hooks;
  every await in `applySession`/`applyRestore` re-checks `isLive(job)`); Cancel (also during
  `models`) runs the load's `onCancel` (sessions: replicated clear + a toast naming the Backup;
  restore: clear + RE-OFFER). A load interrupting one mid-BUILD writes no "Backup before".
  · THE ORDER OF A LOAD (sessions + autosave): clear -> environment -> `holdFrames()` (Outline
  skips its render; bounded 2 s) + `warmPrograms(scene)` (the fog/light change re-keys every
  existing program) -> post stack + `warmComposer()` (Outline registers it: every pass's
  fullscreen scene compiled against the target it draws into) -> release + `nextFrames(2)` ->
  hold -> the sliced build -> `warmPrograms(objectsGroup)` -> release. Warm-ups are awaited at most
  `WARM_WAIT_MS` (`within`): software GL links in hundreds of ms and a load must never wait on the
  driver. "Session loaded" waits for the kit models.
  · `packRefs.warmPrograms`: compile in BATCHES of throwaway twins sharing each mesh's geometry +
  material (`compile` walks the whole scene for lights per call — per mesh was quadratic), canvas
  AND render-target variants (three keys a program by tone mapping + output colour space), then
  each program's FIRST USE (`getUniforms`) per slice: without KHR_parallel_shader_compile that read
  WAITS for the link, and it was the cost left in the first frames. `warmTemplate` = initTexture
  per slice + warmPrograms. Refill attach through `schedule`; refills poke at most every 200 ms;
  `packRef.box` (root-frame bounds, additive) drawn as ONE scene-root InstancedMesh of grey
  `kit-placeholders` while a piece is on its way.
  · **The autosave writes pristine kit pieces as STUBS** (reverses 30c; since 1.90 `packRefs.packStubPatches` on a read-only `exportView`, nothing is parked: the park wording below is history; was `parkPackPieces`,'s
  "autosave stays full"): hollowed for the GLTF export and put back on the exporter's `afterParse`
  hook (once the tree is READ, before the async encode lets a frame draw a hollow castle;
  `parkedRoots` keeps a scan from refilling one mid-export). The fingerprint is NOT cached — a
  version-keyed cache read an in-place vertex move as pristine (pack-refs caught it: an edit
  lost on reload). The restore sends a wire copy only with an OPEN peer, stubs for pristine pieces.
  · Elsewhere: the object list's plain tree mounts in chunks (Controls.svelte, 40 + 16/frame);
  `qualityGovernor` ignores frames while a load runs (its setPixelRatio->setSize was a 432 ms
  task); the debounced autosave waits out a load (`saveNow` does not).
- `src/lib/flowLayout.js` + `src/lib/coalesce.js` (R29 S1/S2, both LEAVES, vitest-covered):
  `freeRegion({w,h,graphId})` is the ONE placement rule for anything that authors nodes on the
  user's behalf (`hudActions.addBinding` calls it, side 'right', byte-identical); the SDK
  `onChange` seams (`api.flow`/`game`/`peerVars`, each returning `off()`, journalled) coalesce
  to ONE call per frame (+100 ms timer fallback) because arriving peer edits are one task each.
  `flow.onChange` also fires on the trigger log (a collected-state list changes on a fire).
- **`scripts/templates/` — ONE FILE PER TEMPLATE (34 R4 A3).** Each def is `scripts/templates/<slug>.cjs`
  (exports the def), shared builders beside them (`_builders.cjs` gray + graphBuilder, `_contest.cjs`,
  `_level-kit.cjs` for the kit levels), and ONE ordered table `templates/index.cjs` (TEMPLATE_FILES +
  MODULE_DEFS; the level list is `level-templates.cjs`'s LEVEL_FILES). `author-templates.cjs` is the RUNNER
  (schema doc, flags, browser drive) and `level-templates.cjs` a thin loader. A new template = a new file
  + one row. The split was proven byte-identical on the DEFS dump and on authored output.
- `scripts/author-templates.cjs` (21-C C6-b): a `MODULE_DEFS` LOADER region (now in `templates/index.cjs`; `football`,
  `dungeon-realms`, `untangle`) read from the sibling modules checkout as
  `modules/<id>/<id>.def.json` — a template's def is OWNED BY ITS MODULE so the card and the
  module cannot drift — and an additive `thumb.sceneGroups` (scene-root module groups cloned
  into the card render: a dungeon's world is scene-root content, so the card showed a lone
  arch). Absent = byte-identical. The HUD-helper region is a SEPARATE region (24-B R2's
  `gameShellHud` extraction was measured and declined: Stars Room's pause panel differs from
  Towers in eight numbers and Football's HUD is authored by its module). Suites
  `game-dungeon-realms` (64, two peers + late joiner; env DUNGEON_REALMS_TPSCENE /
  DUNGEON_KIT_ZIP / DUNGEON_REALMS_ZIP / MODULES_REPO), `game-untangle` (46; UNTANGLE_TPSCENE /
  UNTANGLE_ZIP), `game-football` (102; scene from the scenes feed @format-2, zip from a packed
  sibling modules checkout — skips, never fails, when every source misses).
- `playMode.js` `embedMode` / `embedSceneId` / `embedOpenUrl()` (R29 fork 4): the additive
  `?embed=1` boot flag, read ONCE at module evaluation (before the cloud plugin clears the
  query). Menu's chrome wrapper is `#editor-chrome`, hidden on `$isLocked || $embedMode`;
  App.svelte gates the editor windows on `!$embedMode`, drops the dock inset, and draws the two
  things an embed owns — `#embed-open-link` ("Open in theprototype.app", new tab) and
  `#embed-play` (▶ while not playing, so an Esc inside the frame has a way back in). Absent = the
  old app. The community Worker's `/e/<id>` frames the app at `/?s=<id>&play=1&embed=1`; no
  separate viewer build. Suite `embed-boot` (20).
- **ROADMAP 30 — EDIT / INTERACT, AND THE SELECTION THAT FINDS THINGS** (1.17.0; plan + as-built:
  cloud `plans/core/roadmap-30-games-that-look-finished.md`). `sceneStore.editorMode`
  ('edit' | 'interact', LOCAL — never replicated, never saved) + `objectActions.setEditorMode`; the
  toggle is the `mode` cell at the RIGHT END of the default Controls bar (`#editor-mode-toggle`, a
  `<button aria-pressed>` — loadLayout's own append rule for a default added later, which keeps the
  play well's slot) and key **I** through the registry, which stands down in text fields, mesh
  sessions and any session a module reports through the new `shortcuts.registerKeySessionProbe`
  seam (sculpt/spline/draw use it). Edit always SELECTS. Interact is play's hands without play's
  lock: `playInteract.editorInteractActive`/`cursorGrabStart`/`cursorGrabMove`/`cursorGrabEnd`
  (a press on a dynamic body of a RUNNING sim carries it along the CURSOR ray with the exact hold
  play uses — `grab.cursor` picks the cursor ray, otherwise the play aim) and `interactClick(ray)`
  (module groups → the first opaque hit offered to 'interact' handlers → its On Click → the miss;
  selects nothing, ever). `moduleSDK.runClickHandlers(object, mode)` is the ONE dispatch and
  `registerClickHandler(fn, {modes})` defaults to `['interact','play']` — a game piece no longer
  eats editor clicks; an editor TOOL passes `{modes:['edit']}`. VR's trigger has NO editor mode
  (modules DEVX #33): it still offers every handler first.
  · **THE POINTER-CAPTURE THROW (P0)**: three 0.185's OrbitControls calls `setPointerCapture`
  unguarded, and the editor controls stayed MOUNTED in play — under a pointer lock that throws an
  InvalidStateError per press (~100 in one Quest session, then "Something went wrong" on exit).
  The editor OrbitControls stand down per frame while `isLocked === true` (restored after) and the
  capture is guarded on the controls' element while a pointer lock exists. Suite
  `pointer-capture-play`.
  · **SELECT-THROUGH** (`selectThrough.js`, a pure LEAF, vitest): `pickStack(hits, topLevelOf)`
  + `primaryIndex` — the pick prefers the first OPAQUE top-level target; see-through =
  `userData.pick === 'through'`, effective opacity < 0.25, or a hidden node. A plain repeat at
  ±4 px cycles DOWN the stack and wraps — only AFTER the 400 ms double-click window and within
  1500 ms (inside 400 ms is the configurable double-click action; a cycle there would kill
  open-properties wherever anything sits behind the cursor — QUESTIONS-30-core-modes fork 1). A
  one-time "Click again to select behind" hint. Inspector ▸ Object "Click-through in the
  viewport" (`#inspector-pick-through`) → `objectActions.setPickThrough` (props undo +
  `objectParameters` 'pick', received in commandsHandler). Interact's click uses the same stack.
  · **MODULE CONTENT IN THE OBJECT LIST** (`moduleContent.js`, a LEAF + `ModuleContent.svelte`
  under the scene tree): one read-only row per module scene-root group (registered through
  `registerInteractiveGroup`/`registerSystemGroup`, humanised — 'untangle-module' → 'Untangle
  module' — or named by `api.registerListedGroup(name, {label, icon})`), children to depth 2
  capped at 200 + "+N more", a LOCAL hide eye, a menu (Frame it / Open <toolbox> / Hide in
  viewport) and an Inspector card (`#module-content-card`). Clicking selects a PROXY — a
  scene-root `Box3Helper` on the helper layer, never in objectsGroup (golden rule 5 holds). An
  EDIT viewport click on module content selects its proxy too.
  · `api.pointerRay()` (P4): the CROSSHAIR ray while `isLocked === true`, a pointer lock is held
  and not in the menu substate; the mouse ray otherwise — including a free-cursor game, decided by
  `playCursor.playCursorSetting()` (the 30 integrate wired the two lanes' seam to the one leaf).
  `api.editorMode()` is the module-side read of the store (DEVX #35, integrate).
- **ROADMAP 30 — GAMES START ON START** (1.17.0). `hudDocs.isGameHud(docs)` / `hudIsGame`: a scene
  IS a game when any HUD doc holds a screen with `showWhile` set (a `hudbutton→setgamestate`
  wiring alone does not count — nothing masquerades without a state-bound screen, and it keeps
  hudDocs a leaf). Outside Play `HudLayer` hides a game's screens; the HUD editor's preview eye
  shows them INERT and fully CLICK-THROUGH (a preview is a picture of the menu — which also ended
  HUD menus eating editor clicks). `GameChip.svelte` (App.svelte, beside HudLayer; ids
  `#game-chip`/`#game-chip-preview`/`#game-chip-test`) says "Game · <state>" and ▶ Test play =
  `gamePresence.testPlay()`: reset to the menu, enter Play, the Start screen in front (also the
  play button's right-click row "Test play (start from the menu)"). THE ABANDON WATCH widened
  (21-F3's host-only writer): every non-menu state is a round; SOLO leaving resets immediately;
  with peers the 10 s window stands; ticks are edge-driven; leaving a game clears this peer's
  screen overrides.
  · **FREE-CURSOR GAMES** (`playCursor.js`, a LEAF: sceneStore + playSettings + canvasRect): the
  ONE answer to "where does the player aim" — `playAimNdc()` (the cursor in free-cursor play, the
  crosshair (0,0) otherwise), `playCursorFree()`, `cursorClient()`, `playCursorSetting()`.
  `scenePhysics.play.cursor: 'free'` (OMITTED at the 'locked' default, so saves are
  byte-identical), or a module publishes `userData.play.cursor = 'free'` on its scene-root group
  (resolvePlaySettings, field by field). PLC never asks for a lock when free, PlayReticle hides,
  playInteract aims and carries along the cursor ray and takes only VIEWPORT presses (a HUD
  button, a toast, the ✕ are not world gestures). The editor GRID hides in Play
  (`extensions/Grid.svelte`, mesh named `editor-grid`; `helpersInPlay` keeps it).
  · **STORAGE** (`gameStorage.js`, a LEAF on safeStorage, vitest): `api.storage` get/set/remove/
  keys/clear/bytes — JSON, key `tp:mod:<moduleId>:<key>`, 256 KB per module, LOCAL (never
  replicated, never saved into a scene, survives disable/remove — `clear()` is the reset). Flow
  nodes **Store Value** (op set/max/min/add on its trigger's stamp edge) and **Stored Value**
  read `tp:scene:<scene name or 'untitled'>:<key>` — a Games-tab load leaves the scene unnamed,
  so every template uses a GAME-SPECIFIC key (`towers-best`, `stars-best`, `jam-best-bpm`) or two
  games' bests collide. hudActions "Save best score" (an additive `via` on the press role).
  · **CONSOLE HYGIENE**: `<Canvas shadows={PCFShadowMap}>` (PCFSoft is deprecated in three
  0.18x); the play back-marker is a SvelteKit shallow entry (`shallowHistory.js` — `goto('', {shallow})`
  since sk3 — + `playMarkerState()`); rapier-compat's own init warning is filtered for that one call (the call is
  inside the frozen dependency — exact prefix, restored in `finally`). helpers.cjs `page.__console`
  captures every console message from BEFORE the first navigation (suite `console-hygiene`).
- **ROADMAP 30 — THE AUTHOR KIT** (`scripts/author-templates.cjs`; THE DEF SCHEMA is the comment
  block at its top and is the reference). New: primitives `capsule`, `plane`, `ring`,
  `icosahedron`/`dodecahedron`, `box.bevel`; lights `spot`/`directional` (shadow frustum FITTED
  to the built meshes, `fit:false` opts out)/`hemisphere`; `physical`/`toon`/`flatShading`/`side`
  materials; flags `pick:'through'`, `origin`, `anim:'<preset>'` (an AUTHORED clip — wire a Play
  Animation node to run it), `particles:'<preset>'`; an unknown object `type` THROWS (it silently
  became a cone). CUSTOM SKY: `env: {preset:'custom'|<base>, exposure, background:'#hex'|{top,
  bottom}, fog, ground:{color,roughness}, sun:{color,intensity,dir}, hemi}` builds a customPreset
  saved + replicated as the ordinary environment singleton; environment.js grew two ADDITIVE
  customPreset fields read only through `skyGradientOf`/`skyGroundOf` (a cached gradient
  CanvasTexture background — older peers see the bottom colour flat — and an `env-ground` disc
  in ENV_ROOT, hidden in wireframe and passthrough; the shadow catcher stands down while it
  shows). `--def <file.json>` iterates on a def without editing DEFS (same slug replaces).
  THE CARD: the scene's own look (sky, fog, env rig, authored lights, shadows), the post stack's
  tone-mapping entry else NONE (what a composed desktop frame shows — the toneMapping gotcha),
  camera = `thumb.camera` → `view` → a projected 3/4 fit (floor slabs and camera markers
  excluded), on the REAL GPU (helpers.cjs per-platform ANGLE; the run prints `GPU: …`). A dark
  game gets a dark card. `HudElement.svelte`: a text/timer box takes `justify-content` from
  `style.align`, so a single centred line is centred (modules DEVX #28).

- **ROADMAP 30b — THE QUEST ROUND (games in a headset)** (1.17.0; the user's Quest 3 feedback on the
  round-1 preview is the acceptance test: cloud `plans/core/lanes/30b/user-feedback-2026-09-23.md`).
  C1 MODES (vr-modes): `vrGrip.js` (pure: what a grip may hold — in Edit anything >= 4 m on an axis
  or containing your head is SCENERY and the grip grabs the WORLD, which is what brought the Edit
  world grab back in game scenes; Interact grabs only dynamic bodies, rigid, no select, no undo,
  never the world), `locomotionPolicy.js` (pure: `play.locomotion {teleport?, fly?}` absent =
  false in Interact/Play, Edit always flies/teleports; `normalizeSpawn` = `{position, yaw[,
  vrOnly]}` and ALSO reads 30c's first `{pos, yaw}`), `charController.resolveWalk` shared by desktop
  and VR (a capsule, gravity, 0.3 m autostep; the dungeon raster also clamps the rapier tier),
  `playSpawn.js` (`desktopSpawn`/`spawnDesktopPlayer`; VR moves the rig so the FEET land on the
  spawn facing yaw), `onVRSessionStart` puts a GAME (a showWhile screen, a spawn, or a
  `userData.play` publisher) in Interact and LEFT Y toggles (right B when the radial menu is on
  the left) with a forced haptic tick + the `vr-mode-label` wrist label, `moduleWorld.js`
  re-homes every registered module group under `module-world-root` INSIDE the world rig so module
  content follows world grabs (a `scene.remove` shim; playPublishers + moduleContent scan it), and
  `helperLayer.helpersHiddenFor` hides helpers in Play OR Interact (see the HELPER_LAYER gotcha).
  Suites vr-helper-eyes, interact-clean-view, vr-grips-by-mode, vr-walk-interact, vr-mode-spawn,
  module-world-root (+ vitest vrGrip/locomotionPolicy); `tests/e2e/fakeXR.cjs` = a fake XR
  session driving the REAL per-frame path (install/pose/button/stick/installSpace/head).
  · C2-C6 GAME FEEL (vr-play), one debug name `__stores.gameKit`: `gameFeel.js` (the ONE
  Interact/Play predicate), `gameSfx.js` (20 procedural sounds on the sfx bus, 24-voice cap, an
  unknown name is a no-op), `gameMusic.js` + `gameMusicPresets.js` (7 presets on the SESSION
  clock, REFUSED from Edit, stopped on leaving Interact/Play), Settings ▸ Interface ▸ Sound (two
  safeStorage volumes), `hapticPatterns.js` + vrControls.hapticPattern/hapticKnock (hapticPulse is
  SILENT in Edit through one funnel; a 4th `force` arg is the mode tick's), `vrGameInput.js` (hover
  tap / press bump; the one "clickable" resolver), `effectsBurst.js` (a pooled 12×96 Points system
  at scene root, local, `warmUp` compiles the material at build or the first burst of a session
  is lost to a shader compile), `gameAnnounce.js` + HudLayer's `#game-announce` (desktop) / a
  head-locked banner (VR), `vrGamePanel.js` (a menu-type screen — input 'menu', an enabled
  control, or showWhile menu|paused|over — is drawn on a canvas BOARD 1.2 m ahead with lazy yaw
  follow; every other screen's lines ride the LEFT-WRIST card and an optional head strip,
  `vr:gameStrip`), and the hold-and-sweep (the tip fires the NEAREST touching clickable once, the
  laser while held; click ctx `{source, mode}`, `{sweep:false}` opts out; Scene's VR trigger
  fallthrough in Interact/Play is `interactClick`, never a select). `gameFeelActions.js`
  (core-games) = the Announce / Game Sound / Effect Burst / Controller Buzz / Game Music / On Grab
  flow nodes, LOCAL on every peer from the replicated stamp inside the actionSeenAt family; music
  is a DECLARATION. Suites game-audio, game-haptics, game-effects, vr-game-panel, vr-sweep,
  game-feel-nodes.
- **ROADMAP 30c — THE MESHY ASSET ROUND** (1.17.0): four packs on packs `main` (architecture-kit,
  nature-kit, props-kit, scifi-kit; `tools/meshy` spends the credits through one ledger) and
  `src/lib/packRefs.js` (level-design): a piece placed from a pack carries `userData.packRef =
  {pack, item, path, hash, kids}` and a PRISTINE one (a fingerprint over the descendants' geometry,
  materials and an 8×8 texture sample, root transform free) travels and saves as a STUB that every
  peer and every loader REFILLS from the pack url (fetched and parsed once per piece, textures
  shared) — one WallStone is 7.9 MB as toJSON and 555 B as a stub. The four paths: save + wire use
  stubs, autosave GLTF keeps the full tree, and undo keeps the stub through
  `history.registerReferenceSnapshot` (registered from `startPackRefs` by a dynamic import;
  restore needs nothing new — the stub scan refills it). Three walkable General templates
  (`scripts/level-templates.cjs` via author-templates' `kit` type, `seed: false`); a scene load
  now ends a running simulation first. Suites pack-refs, pack-undo, level-templates (`LIVE=1`
  runs it against a build's own feed + pack CDN).
- **ROADMAP 31 — TOWERS BECOMES A GAME** (31-towers; T1/T2 of the Quest feedback, "after the basic
  level nothing happens, just like hooray"). Two core rules any game can use, and a core MODULE.
  · `playReach.js` (pure leaf, vitest): `play.reach` (metres, OMITTED when absent) limits Interact /
  Play grabs to that distance from the player's BODY — the segment feet..eye, never the eye (a crate
  at your feet is 1.7 m from the eye). Desktop Play: `playInteractState.mode = 'toofar'` (the
  crosshair says "Too far — get closer"), the press carries nothing, a carry is held inside the
  reach (`carryLimit`); the editor's Interact cursor carry has no body and is unaffected. VR:
  `gripTargetOf` refuses an out-of-reach body (`lastGripRefusalDebug`) and the grip buzzes `fail`.
  Configure Scene ▸ Physics ▸ Play mode ▸ Limit grab reach.
  · JUMP IN VR: the Character Controller node's `jumpHeight` jumps on right A in Interact walking
  (`vrJumpHeight()`; A stays push-to-talk otherwise, `pttByA` so a switch mid-hold cannot strand the
  mic). Desktop walk mode always jumped on Space. The capsule stands on dynamic pieces (a query
  shape: it never shoves them).
  · `src/modules/towers/` — a CORE module (the pong precedent: it may reach core internals through
  PRIMED DYNAMIC imports; `api.spawn` still does not exist), dormant unless the scene holds the
  `Towers game` marker. `levels.js` is the pure leaf (12 levels, stars = win + par pieces + par
  time, unlock = a star on the level before, the rack layout, the tower measure, the judge, the
  gust schedule, the outline cells). `module.js`: ONE AUTHORITY (the physics initiator, else the
  lowest peer id) deals pieces as TRANSIENT duplicates of templates parked on a vault under the
  floor, judges ~10x/s, pushes gusts and writes the `tw*` game variables; every peer derives the
  rest (the HUD words through the `towersinfo` value node wired into HUD Text's FORMAT, the
  moments, saving stars via `api.storage`). HUD presses carry no presser, so every peer watches the
  hudbutton stamps (first sight = history, `age` > 2.5 s = a joiner's history) and only the
  authority acts; unlocks read the AUTHORITY's progress. `towerswobble` is a module EFFECT so the
  plate is a kinematic body — a module effect's `base` is `{pos, rot: [x,y,z], scale}` ARRAYS, not
  THREE objects (reading `base.rotation` throws every frame into noteFrameFailure, silently). The
  shell's `api.game.levels`/`setHelp`/`onRestart` are feature-detected. The template def is the
  arena + templates + HUD + a small graph; `block` (Wedge/Arch/Corner/Stairs) and `thumb.dress`
  (card-only objects) are new author-kit fields. Suites play-reach-jump, towers-levels, game-towers.
- **ROADMAP 31 — THE SECOND QUEST ROUND** (1.18.0; acceptance test: cloud
  `plans/core/lanes/31/user-feedback-2026-10-01.md`, items U1…A2). Contracts K1-K4:
  · K1 `teleportRules.js` (pure leaf, vitest) + vrControls `teleportVerdict(from, to, normalY)`:
  in Interact a teleport lands only on a WALKABLE surface (normal y ≥ 0.7), inside `play.bounds`
  ({min, max}; a publisher's in its OWN frame — `boundsOwner`) else the content box shrunk 0.3 m,
  on a dungeon raster floor cell, and with no collider/mesh in the 1.1 m line (a DYNAMIC body or a
  transient copy never refuses — the Stars Room's floating stars). Red arc = refused, release does
  nothing. `play.locomotion.worldGrab` gives Interact/Play the Edit world gestures when a grip
  starts on no grabbable (`locomotionPolicy(...).worldGestures`). Probe: `api.locomotion`.
  · K2 `vrPanelOverlay.js` (leaf): every VR panel joins the TRANSPARENT list at PANEL_ORDER 5000
  behind ONE sentinel whose onBeforeRender CLEARS DEPTH — panels draw over the scene yet still
  depth-test among themselves; the beam/reticle take BEAM_ORDER 5010 while they end on a panel;
  `userData.vrOverlay = false` opts out; `api.vrPanel(group)` for module menus. The laser is
  normal-blended with a solid hit dot and the board FILLS its hovered button; module content ends
  the beam (vrGameInput resolves meshes under module-world-root). The radial menu lights the
  sector under the stick and the trigger picks it.
  · K3 `gameShell.js` (state + actions) + `gameSettings.js` (leaf: per-game rows persisted via
  safeStorage `tp:game:<id>:shell`) + `gameShellWire.js` (buses, haptics, turning, quality) +
  `shellPanelDraw.js` (the VR pages) + `fpsMeter.js` + `comfortVignette.js`: ONE pause menu in
  every game — desktop Escape / corner Menu (`#game-shell-menu`, `[data-shell-item]`,
  `[data-shell-setting]`, `#game-fps-counter`), VR board footer + LEFT X. LOCAL, replicates
  nothing, never pauses the shared world. **Escape in a game opens the menu now; leaving Play from
  a game is the menu's Back to editor** (suites that pressed Escape to leave a game moved).
  `qualityGovernor.applyGameQuality` pins High 0 / Medium 3 / Low 7 and OUTRANKS the headset's
  entry floor (integrate: no floor while pinned; back to Auto in a session re-takes it).
  · K4 `lod.js` + `lodCore.js`: auto LOD for loaded meshes ≥ 3000 tris as a RENDER-TIME geometry
  swap (scene.onBeforeRender/onAfterRender) — the tree and every serializer only ever see the
  source; meshoptimizer levels built once per asset in the decimation worker; `api.lod`. The
  governor now runs in XR off the session's own rAF (`xrThresholds(hz)`, entry floor level 1 =
  shadows off, next-entry framebuffer scale); `api.quality {level, max, labels, vr, onChange}`.
  `scripts/perf-games.cjs` = the Performance-protocol table for the seven games (`--vr`, `--only`,
  PERF_SCENES_DIR/REF, PERF_MODULES_DIR; run under `e2e-slot --exclusive`).
  **34 R5:** `perf-games.cjs --check` is THE budget gate (perf/README.md; `perf/budgets.json` = Quest budgets + a
  dated, owned allow-list; counts only — frame ms is never gated; CI perf-budget.yml + release.yml `needs: budget`).
  `scripts/scene-lint.cjs` (author-templates runs it; `--no-lint`; CI scene-lint job). `tests/e2e/vrEyes.cjs` +
  `scripts/eye-shots.cjs` render both headset eyes off-screen (the eye target must NOT be multisampled — MSAA
  reads back as zeros).
  **34 PF/R1 — `src/lib/perf/`** (recorder, perfTrack, perfMarks, detailed, tpprof, beacon, moment, liveWire/
  liveSource/liveSink, profilerModel/profilerView): the hot path writes typed arrays only; markers + context providers
  go through the import-free `perfMarks.js` leaf (`perfMark(kind, detail)`); detailed captures hook onBeforeRender/
  onAfterRender/onBeforeShadow and restore them EXACTLY. Format T1 = `perf/tpprof.schema.json` + `validateTpprof`.
  The beacon exists only with `VITE_PERF_REPORTS_URL` (preview + production env). `perflive` is presence-like
  LOCAL data: direct sends to watchers, never re-broadcast/saved/undone (wireValidate row). `moduleVersions.json` =
  the stale-module table: regenerate with `node scripts/module-versions.cjs` at every release.
  **36 (1.21) — export, touch, loading, theme tokens.** `src/lib/export/` = ONE builder (E1) for the itch.io / static
  host / embed presets: `{index.html, assets/…, scene.tpscene, play.js}`, relative paths only; it reads
  `build/export-manifest.json` (postbuild `scripts/export-manifest.cjs`), so a dev server cannot export;
  `scripts/check-export.cjs` = the itch-shape validator. The "Made with ThePrototype" badge is drawn by the RUNTIME
  (`MadeWithBadge.svelte`), never by page HTML, and lifts above any `[data-hud-avoid]` rect (`src/lib/play/hudAvoid.js`).
  `touchActions.js` (leaf: catalog, presets, layouts/textures via safeStorage, press edges) + `api.input.actions(list,
  opts) -> off` (lifecycle-tracked); buttons come from the game's input actions. `loadStates.js` (per-URL load phase/
  bytes/error + the Loading settings) + `placeholders.js` (two instanced calls, allocation-free) + `replaceModel.js`
  (pack item in place = delete+object in one batch, same uuid). Settings search (I4, `$lib/settingsSearch`) reads row
  text + group + section + the `data-keywords` of any ANCESTOR — a section in its own file puts its `keywords` on its
  root element. New UI colours = theme tokens (`--ink-bad/--ink-warn/--ink-good`, `--accent-fill/--on-accent`), checked
  by the e2e contrast suites `profiler-themes` + `theme-text-sweep`. The phone quality governor judges against the
  measured refresh rate and holds while the scene is trivially light (`qualityGovernorPhone` unit test).
  · Stars Room: `clapGesture.js` (pure) + `clap.js` (On Clap node; a spawned copy answers to its
  template — `transientObjects.spawnedFromOf`), `pointGrab.js` (Point Grab node gates the VR
  grip RAY and the desktop carry; touch still holds), Game Setting node.
- `src/lib/gameShell.js` `shellJoinsOnly()` + `GameShellMenu.svelte` (play-join-answer-reachable, #802) — A JOIN REQUEST
  IS ANSWERABLE IN PLAY IN ANY SCENE. In a scene that is not a game `shellMenuAvailable()` was false, so Escape (or
  losing the pointer lock) ended Play and the in-game card's "Esc to answer" opened nothing. Desktop Play (`isLocked`,
  not VR, no game menu) with a join card waiting for me as host (`shellJoinCards()`) now offers the pause menu as a
  SHORT one: `shellMenuItems` = Resume, Join requests (n), Back to editor. `shellJoinsOnly` STAYS TRUE WHILE THE MENU IS
  OPEN, so answering the last card does not strand the pointer. Admit / Decline are the existing Join requests page
  (`admitFromPlay` / `declineFromPlay`); the answer stays the person's press, and Admit = viewer under the cloud roles.
  No role, wire or consent-rule change; VR keeps its own approve card; a joiner never gets the menu; with nobody waiting
  Escape leaves Play as before; game scenes are unchanged. TRAP for tests: the Toasts card is hidden in Play by design,
  so an in-Play reach row reads the Join requests page, not the toast. AI: no (answering a join request is a consent
  answer, the never tier). Suites: e2e `play-join-answer-reachable` (cloud plugin loaded; optional in battery.json until
  measured on a runner), neighbours `play-mode-menu`, `game-menus-92-join`, `game-menus-92`, `game-shell`; vitest
  `gameMenus`.

- **ROADMAP 33 — MODULES ACROSS A SCENE SWITCH (33-scene-switch, L2/L3/L4)**. A module is a SCENE
  SCRIPT more than an editor plugin, so the modules a scene came with are what a switch is about.
  · `sceneScope.js` (a LEAF): the modules the scene USED when it was cleared (`noteSceneLeaving`,
  first line of `clearSceneLocal`) and the next scene does not use are LEFT BEHIND
  (`leftBehindModules`, `ownerInScope(owner)`); judged at applySession's end (`sceneArrived` ->
  `settleScope(declared)`) and, for a peer's replacement (clear + objects + nodes, no applySession
  here), by a debounced recompute on flowGraphs/objectsGroup/moduleNodeGroups while anything is
  pending. "Used" = the payload's declared `modules` ∪ moduleRequirements() (registered by
  sceneSwitch through `registerSceneUsage`). A fresh install in a blank scene is IN scope (nothing
  left it behind), which is what keeps every existing suite/flow byte-unchanged.
  · What a left-behind owner registered STOPS COUNTING and comes back with its scene, no
  re-registration: gameShell levels/help kept PER OWNER (newest in-scope shows), restart hooks
  carry an owner, gameSettings rows (`allRows` -> in-scope `gameSettingRows`), `gameMusic` tracks
  are OWNED (`playGameMusic(preset, opts, owner)`, a left-behind owner's track stops and it cannot
  start one, `stopGameMusic(owner)` stops only that owner's; core '' = flow nodes / the shell),
  the runtime spawn, and `playPublishers` (a kept module's group `userData.play` — Untangle's free
  cursor + world grab — no longer overrides the next game). `api.inScene()` lets a module stand
  down its own drawing (Waves' gun) — the one thing core cannot scope.
  · Teardown journal holes closed: `api.music` (a module's track outlived its unload),
  `api.followCam`. Core Towers' onSceneClear now unregisters its levels/help (it reset `wasActive`
  only, so its twelve levels stayed in the next game's menu).
  · `sceneSwitch.js` (not a leaf; boot `startSceneSwitch`): the setting `modulesOnOpen`
  (`scenes:modulesOnOpen`, ask default / keep / unload, Settings ▸ Scene `#modules-on-open`) and
  `prepareSceneSwitch(payload)` — the ask `#confirm-keep-modules` lists loaded USER modules the
  scene being left USES and the incoming one does not need (a tool no scene uses, and every core
  module, is never asked about); Unload primary, Keep, "Remember my choice"; Cancel aborts the open.
  It returns a `run()` the caller fires when the load really applies (`requestLoadPayload` solo,
  or the proposal's `beforeApply`). Unload = `deactivateModule` + `disabledModules` (persisted) +
  a toast with [Modules]; the "This scene uses modules" prompt's Enable is LIVE now
  (`enableRequired` re-activates the user record / core module). The Explorer's Open passes
  `travelToLevel(hash, '', {askModules: true, freshGame: true})` — the ask, and the file's OWN game
  state instead of fork 3's carry (the carry stays for the travel NODE and Go-to).
  · Clear scene (`sceneTemplates.confirmClearScene`, Sidebar `#clear-scene`) is ONE modal
  (`#confirm-clear-scene`): "Clear objects" primary + one box "Also reset the game setup and unload
  its modules" (OFF, ON when there are no objects) relabelling it "Clear everything" =
  `sceneSwitch.clearSceneEverything` = unload the scene's modules + `applySession(emptySession
  Payload, {backup:false, workspace:false, quiet:true})` (replicated: flow, HUD, game state, play
  block, music, sky/look reset for everyone). Objects-only toasts "Still here: …" + [Clear those
  too]. The Templates Blank card = `confirmClearScene({blank: true})` (`#confirm-blank-scene`,
  always the full reset). `confirmDialog.showChoiceEx` = choices + `items` + one `checkbox` +
  per-choice `checkedLabel`, resolving `{value, checked}`.
  · Suites `scene-switch` / `-keep` / `-clear` / `-games` (shared `sceneSwitchShared.cjs`; real
  .tpscene + zips) + vitest `sceneScope`. TIMING: an open into a non-empty world is 35-50 s on the
  shared box, measured identical on pristine c7018be (the backup stash + load) — ≤5 opens a suite.
- **ROADMAP 33 — LOD GROUPS (33-lod-editor, contract P1)** (`lodGroupCore.js` pure + vitest, `lodGroup.js` runtime,
  `lodGroupActions.js` write path, `lodLevelEdit.js`, `menu/LodGroupPanel.svelte`). **No THREE.LOD node in the tree**
  (objectsGroup is the replicated document, and an animated item's mixer binds by node NAME, so three copies would
  freeze two): a group is `userData.lod = {mode: auto|forced, forced?, bias?, cull?, levels: [{source: self|pack|
  generated|explorer|object, ref?, ratio?, screenSize, offset?, material?}]}` applied at RENDER time through lod.js's
  `registerLodPass` seam — a level whose meshes match by node name is a per-mesh GEOMETRY SWAP on the same tree (LOD0's
  own material, animation keeps playing, picking/physics/serializers see LOD0); an unrelated model is a scene-root
  LOCAL substitute; culled = hidden for that render. `screenSize` = projected bounding-sphere height / viewport (Unity's
  transition height), defaults 25 % / 10 % (0.30/0.12/0.04 for three levels), 15 % hysteresis (a head bob switches
  once), the governor's `lodBias` divides every threshold. A pack row's `lods: [{file, ratio}]` becomes the placed
  piece's group; a piece placed BEFORE its pack had lods gets an IMPLICIT group from the row (not saved). Replication =
  `objectParameters {parameter: 'lod'}` (wireValidate constrains only that parameter), undo = the `props` kind's `lod`
  key, a threshold drag = ONE entry + ONE message. The level preview, "Show LOD level" overlay and current level are
  LOCAL. `api.lod` handles gain `force(n)`/`levels()`; VR props panel has a LOD row. Suites lod-group, lod-panel (two
  peers), lod-real-packs (LOD_PACKS_DIR), vr-props-panel.
- **81 X4 — EDITING A REFERENCE IMAGE** (60 Q5's underlays: `underlays.js` store/wire leaf, `UnderlayLayer.svelte`,
  `menu/UnderlayWindow.svelte`; X4 adds `underlayEdit.js` pure maths + vitest and `underlayGizmo.js`). The plane stays
  unpickable, so every edit starts in the Reference images window. NEW ROW FIELDS ARE ABSENT AT THEIR DEFAULT
  (`locked`, `flipX`, `flipY`, `gray`, `crop: [l, t, r, b]` insets, each side < 1 with a 5 % window kept per axis), so an
  untouched row is byte-identical on the wire and in IndexedDB and an older peer's normalizer drops them. `width` is the
  VISIBLE width: `underlayHeight` folds the crop in, and `cropPatch` keeps the full image's size and moves the centre so
  a crop leaves the picture where it lies (mirrored on a flipped row). Crop + flip are ONE texture window
  (`textureWindow`: a flip is a negative repeat from the window's far edge); grayscale is one uniform on the plane's own
  program (no recompile). THE GIZMO is the app's one TransformControls on a scene-root proxy (`isUnderlayProxy`, the
  lodLevelEdit shape): Scene routes it FIRST in both hooks and sends no `move`; the row is written through
  `updateUnderlay` (local, or the shared row reaching the room as itself). Starting it puts the object selection down;
  any selection, Play, VR, the window closing, Lock or removal takes it off, and Scene's "no selection, no gizmo" detach
  waits while it is up. Scale keeps the aspect (the dragged axis sets the factor; the proxy resets to scale 1 after each
  drag). Lay flat / Stand up keep the heading (`headingOfPlane`). CALIBRATE: two viewport clicks hit the picture's PLANE
  (Scene asks `underlayCalibrateClick` ahead of its gizmo guard, the snapAnchorPicking shape), the window asks the real
  length, and the picture scales by real / measured about the FIRST point. Lock pins the pose only (gizmo, numeric fields,
  Lay flat / Stand up, size, height, calibrate); flip, crop, grayscale and opacity stay. No undo by design: a reference
  image is a working aid outside the scene's history (no step recorded, Undo leaves it). Instead (follow-up): Esc DURING
  a gizmo drag ends it via three's `pointerUp(null)` and writes the drag's start pose (a capture keydown listener lives
  only while dragging); calibrating is a capture-stack entry `ref-calibrate` (captureModes.js), so Esc / the banner
  cancel it, and Esc in the length field too; the row's RESET writes `editSnapshot` (place, size, opacity, flip, crop,
  gray) taken when the window opened (`markUnderlayBaselines`; rows added later from when they came). While calibrating
  the layer draws the points, the line and its length (group `underlay-calibrate` inside `reference-underlays`: find the
  image planes by name `underlay:<id>`, not `children[0]`). Suites `underlay` + `underlay-edit`.
- **110 — THE AI SEES AND DRAWS ON A REFERENCE IMAGE** (lane 110-reference-trace-a; `ai/referenceCore.js` pure pixel
  frame, `ai/referenceTools.js` facts / picture / overlay / placement / `edit_reference`, `ai/referenceAsk.js` the picture
  gate; hooks in `agent/tpAgent.js`, `agent/screenshot.js`, `agent/confirmGate.js gateOwner`, `connector/dispatcher.js`,
  `vectorTools.js`, `geometryTools.js`; agent package `mcpTools.js` / `mcpServer.js` / `browserEngine.js`). FACTS ARE FREE,
  THE PICTURE ASKS: `list_scene {references: true}` answers the narrow shape with place, size, `pixels` and
  `metresPerPixel` and never a pixel. `screenshot {reference: id | {id, size, grid, overlay, mask}}` (the picture alone)
  and `screenshot {references: true}` (in the frame) pass ONE gate, `referenceShotGate` in `tpAgent`'s screenshot, the only
  place the connector tab and the agent page share; `takeScreenshot` takes the picture through `deps` only
  (`referencePicture`, `references`), never through `opts`, so no caller's arguments put a reference into a frame.
  · THE ASK: once per reference per app. My own row in a connector tab: a card Yes / Always for my references / No, kept
  in localStorage `reference:pictureGrants` AT THE PRESS (a No for the page only); `referenceGrants()` is an array of
  `{app, always, references}` and `revokeReferenceGrants(app)` takes the `app` FIELD (`connector:Claude`), not an index.
  My own row on an agent page: allowed. ANOTHER PERSON'S shared row asks its OWNER: `gateOwner` reuses
  `agentconfirmreq` / `agentconfirmans` with one additive field `ref`, sent to that peer only; the owner's tab
  (`ownerPictureAsk`) looks the row up among its own shared rows and words the card itself (Yes / All my shared references
  (this session) / No, memory per asking peer and app for the page). The asker's call answers `{needsConfirm, status:
  "pending", confirmId, note}` after a 3 s quick wait and reads the answer with `confirmId` + `wait`.
  · ANSWER SHAPES DIFFER BY PATH: a connector error is an `error` FRAME carrying only the message (`refused` / `denied`
  flags are gone: tests match the words); the agent package answers an error as text with `isError`. A reference shot
  answers `reference: {picture: [w, h] AS SENT, on: {reference, size}}` and an outline is given in THOSE pixels (x right,
  y down); a reference shot never falls back to the live canvas.
  · DRAWING IS FREE (reads the pose, no pixel): `create_vector {kind: "path", on, vertices, holes}` (a traced fill has no
  stroke: a stroke stands half outside the outline) and `extrude_shape {on, points, holes, depth}` (back face on the
  plane); both answer `on`, `changed` and `check` (the overlay call). `holes` also works on a plain closed path, in metres.
  · ONE WRITER PER ROW: `edit_reference` (the connector lists it as `assets {action: "reference"}`: set in DEGREES,
  calibrate, level) changes only a row this tab holds; another person's row is refused with the values in words and
  nothing goes on the wire. The AI may lock, never unlock.
  Suites: vitest `referenceAsk110`, `referenceCore110`; e2e `agent-reference-110` (the scout's Request 3 through the MCP
  bridge), `connector-reference-110`, `connector-reference-peer-110`; shared helper `tests/e2e/lib/reference110.cjs`.
  · THE APP FOLLOWS THE EDGE (110-trace-button, row 3): `create_vector {kind: "trace", on, trace: {at, select: colour |
  figure, tolerance, simplify, minWidth, all, fillHoles}}` (kind is inferred when only `trace` is given; the connector's
  `create_shape {action: "from_image"}` is a SECOND action of create_vector, so `familyNames` is first-wins and the
  family brief keys its line `create_shape.from_image`). `vector/traceCore.js` is PURE and its own lazy chunk (+1 build
  file): flood select from one pixel by colour distance to the seed or to the backdrop, rings with holes (64 a shape),
  `minWidth` opens away thin lines touching the thing (door swings, dimension lines), simplify in picture pixels. It reads
  the picture at FULL detail in this tab (`fullPixels`, shared with snap) and answers points only: tier Free. LIMIT, said
  in the UI and the tool text: flat art and plans; a shaded, low-contrast or clear subject in a photo comes back partial
  or refused (the spike's bottle: IoU 0.38), so photos are drawn by hand or by the AI's eye. THE PERSON'S BUTTON:
  Reference images window, `Trace…` on any shown row (mine or shared; a trace changes no picture) -> `underlayTrace`
  store + capture `ref-trace` (Esc) -> Scene's click -> `underlayTraceClick` (ray -> plane -> `traceForPerson`, the same
  create_vector call at the AI's 1024 picture, named "Trace of <image>", one undo); "Leave out thin lines" = minWidth 8;
  a refusal is a toast in the person's words (`personWords`) and the trace keeps waiting. Suites: vitest `traceCore110`;
  e2e `agent-trace-110`, `connector-trace-110`, `reference-trace-button-110` (plan fixture `addPlan` in reference110.cjs).
  · 1.92 ADDITIONS. The reference ask goes through `showAskToast` like every ask since #776 (one sticky card per
  question), words and buttons unchanged. reference-revoke: Settings > Privacy (`AssistantViewSettings`) lists the kept
  picture answers per app (`referenceGrants()` / `revokeReferenceGrants(app?)`); Revoke all clears the screen grants AND
  the picture answers. #799 b: `create_lathe {on: {reference, axis, size, snap}}` (a side view at its real size);
  `on.snap` on create_vector / extrude_shape / create_lathe is app-side and moves POINTS only; `assets {reference add}`
  reads only `explorerItems` and refuses http / data / blob URLs. trace-button: `create_vector {kind: "trace"}` and the
  connector's `create_shape {action: "from_image"}` are a second action on one tool, so the Worker's family map must
  accept it; create_vector's schema no longer marks `kind` required.
  · RELAY TRAP (7e05bb87b): peerHandler loaded confirmGate.js with `import().then` on EVERY agentconfirmreq /
  agentconfirmans; on a slow page each hop took 5 s, longer than gateOwner's 3 s wait, so a kept answer came back late
  and a re-ask read it as a No. `src/lib/lazyOnce.js` (a LEAF): the first message loads, later ones dispatch in the
  same task, order kept. Use it for ANY per-message lazy module.
- **ROADMAP 33 — FUNCTIONAL PACK ITEMS (33-anim-core, contract P2)** (`behaviorCore.js` pure + vitest, `packBehavior.js`).
  **NOTHING AUTOPLAYS**: an animated import registers with its clip selected and NOT playing (the first play schedules
  the action). A pack row (or a GLB's `scene.extras.behavior`; the row wins) may carry `behavior {type: door|toggle|
  oneshot|loop, clip, closeClip?, trigger: click|proximity|knock, autoplay, sound?, collider?}`: rest pose in Edit,
  triggers in Interact/Play through moduleSDK's ONE click dispatch (desktop click, Play tap, VR laser + poke), proximity
  1.5 m, knock = a VR hand >= 0.6 m/s; `loop`+`autoplay` = ambient, Interact/Play only. State = the `behavior` message
  `{uuid, on, at (sessionNow), from, n}`, latest-wins, ROOM_SCOPED, wireValidate shape, every peer derives the pose
  from the stamp; a late joiner gets `behaviorState` on its `objectfile`; runtime only (never saved, never undone).
  The frame becomes custom slab colliders with the doorway cut out, each moving node a following kinematic box (while
  a sim runs). Five game sounds door/gate/slide/lever/lid; the Explorer's ▶ badge; the Animation panel previews LOCALLY;
  `api.behavior {list, state, trigger}`. A sim's "simulate the selection" fallback skips functional items.
  **`animRef` (33-scenes)**: an animated import that IS a pack file saves `animRef {pack, item, path}` instead of
  0.5-1.4 MB of base64; restore fetches it once per url (an older core loads such a door as nothing).
- **ROADMAP 33 — KIT INSTANCING (33-scenes)** (`kitInstancing.js` + pure `kitInstancingCore.js`): every pristine copy
  of a pack piece draws as ONE InstancedMesh per template mesh, render-time only (lod.js `registerBatchPass`, AFTER the
  LOD swaps) — tree, picking, physics and serializers untouched; packRefs records which template mesh each copy cloned
  (`kitMeshSource`). Excluded: selected, hidden, transparent, recoloured/edited copies; members are frustum-culled one
  by one, 128 m columns. LOCAL pref Settings ▸ Performance "Draw repeated kit pieces together" (default on). The
  Tavern went 394 -> ~135 calls in the headset analogue. `scripts/perf-levels.cjs` / `level-views.cjs` measure the
  General-tab levels per viewpoint. The levels live in `scripts/templates/<slug>.cjs`, listed by `scripts/level-templates.cjs` (six since 33: Castle, Forest,
  Tavern, Wizard's Tower, Market Square, and the kit Architecture shell — whose greybox stays the OFFLINE seed via the
  author-templates `remote: false` def field).
- **ROADMAP 34 — THE GAME KIT, part 1 (34-kit-core, contract T3)** (`src/lib/kit/`, `api.kit`, the logic sim). ONE
  replicated kit DOCUMENT `{rev, at, by, rids, slices: {piece: slice}}` written ONLY by the authority
  (`kit/authority.js` `pickAuthority`: host, else physics initiator, else smallest OPEN peer id — the app passes no
  host, so it is the peer Towers/football already pick); an action elsewhere is a `kitreq` the authority applies
  ONCE (a request id kept in a 64-entry `rids` window, re-sent every 1.2 s until a document acknowledges it, adopted
  by the NEXT authority when the host leaves). Latest-wins on the session-clock `at`; a scene clear resets the kit
  on every peer, stamped fresh so a stale handshake document loses. Events (`ev` on the `kit` message) fire every
  peer's listeners; the node pulse (`fireModuleTrigger kit-<piece>-<event>`) only where witnessed; a spec call
  `local: true` stays on its peer (`emitLocal`, replicate:false). Timers (an intro, a limit, a respawn) are DERIVED
  from document stamps and turned into ops by the authority's tick. Wire types `kit`/`kitreq` (wireValidate rows,
  ROOM_SCOPED, handshake + pushWorldState push). **ONE SPEC PER PIECE** (`<piece>.spec.js`) generates BOTH
  `api.kit.<piece>` (`kitApi`: events -> `on<Name>`, `tracked` extras / `owned` calls journal teardown = the T2
  seam) AND the node group (`kitNodeItems`, type `kit-<piece>-<name>`, AnimationNode cards, nodeCatalog groups
  `Kit: …`, docs from the spec `doc`). A kit ACTION node acts on its stamp edge inside updateGameNodes with request
  id `node:<id>:<stamp>`, so a press seen by every peer is ONE change; an unwired object input means the graph's
  owner. Pieces: `rules` (reach/jump/bounds laid over the scene play block by resolvePlaySettings, so every grab
  path + the VR teleport/jump obey; `kitCheckGrab` = reach + game vetoes asked BEFORE the grab by playInteract and
  the VR grip), `round` (menu/intro/playing/paused/won/lost/results; drives AND adopts core's gameState; restart
  while playing; the pause menu's Restart), `levels` (code table, unlock/stars rules, per-DEVICE progress or a
  game's own `store`, session results, modes keep the level, feeds the K3 picker), `score` (once, per-player,
  device best per game/level, leaderboard), `pickups` (once, derived respawn, grants into score/round, TOUCH by
  the player's own body ~10 Hz). 34-kit-entities appends spawner/health/mover rows. Towers is PORTED (its levels,
  round, score, reach/jump on the kit, its own save key kept). **THE LOGIC SIM** (`tests/unit/sim/logicSim.js`):
  N fake peers, a fake clock, an in-memory wire that runs every message through the real `validateWireMessage`
  (a refusal fails the sim), per-peer fake gameState + storage, join/leave/partition — rule proofs in ms. Suites:
  vitest `sim/*` (~110), e2e `kit-core` (two peers + a joiner, the real wire), towers-levels/game-towers.
- **ROADMAP 34 R3 — BEHAVIOURS, code-first game logic with a DERIVED live node view (34-behaviours, D1+D2)**
  (`src/lib/behaviours/`). A behaviour is `export default behaviour({params, state, on, …methods})`, ONE file held in
  a `behaviour` flow node's `data.code` — so persistence, replication, late joiners, undo and the Explorer `.js`
  listing (sceneAssets) are the node-data paths that already exist. PURE core (`define/events/core/source/analyze/
  graph.js`, the kit/core.js host-adapter shape) + `app.js` (the app adapter). RUNTIME: handlers run on the KIT's
  authority only (`kitAuthorityId`); LOCAL events (grabRequest = kit.rules veto, spec `local` events) run where they
  happen and a state write there is PUT BACK; after every handler the authority diffs `this.state` (JSON) and sends
  the whole document `bhv` `{id, rev, at, by, state, started, seq, timers, fired}` (wireValidate row, ROOM_SCOPED,
  dispatch + handshake push), latest-wins on (at, rev, by). `this.after(s, 'method', …args)` timers LIVE IN THE
  DOCUMENT (the next authority fires them); a closure timer is local. `rand()` is mulberry32 seeded per dispatch by
  (id, handler, doc.seq). THE JOINER TRAP: a peer that has not heard a document may not act as its authority until
  it hears one, is alone, or `GRACE_MS` (2 s) after its last connection change — under the smallest-id rule a
  joiner IS the authority on connect, and its initial state would overwrite the game. LOADING: `analyze` (acorn;
  the LINT bans Math.random/Date/performance.now/storage/DOM/globalThis/network/eval/bare timers/import — an error
  stops the load on EVERY peer), then `behaviours/source.js compileBehaviour(source, importer)` (the caller's importer; `dataUrlImporter` in node/tests) with
  `source.js`'s one-line prologue ON line 1 (`behaviour, kit, dist, clamp, lerp`; `kit` is a proxy bound to the
  behaviour's traced kit face when it starts) and the 27-D loop guard (counter reset per dispatch by an appended
  epilogue line). T2: one lifecycle module per behaviour, `behaviour:<nodeId>`, with ONE kit face for its whole
  life (its listeners are tracked; an early off RELEASES its registry entry); removal/Stop/scene clear =
  `disposeRegistrations` + `kit.impls.spawner.disown` asked directly (kitApi journals an `owned` disown only on the
  peer that CALLED spawn — a promoted authority never had one). A SOURCE EDIT is not an unload: the definition is
  swapped, state and entities carried (a knob turn must not wipe the wave). Behaviour modules stay OUT of
  `loadedModules` (no module-version toasts, no Modules manager rows). THE VIEW (`BehaviourView.svelte`, an overlay
  over the Node editor inside Flow.svelte with its OWN SvelteFlowProvider; `behaviourViewOpen` in flowStore; the
  card's Open view): `deriveGraph` columns ⚡events/◆params → ƒhandlers+methods → ▣state/⊕kit calls (labelled as the
  generated `kit-<piece>-<call>` node, T3)/⏱timers/✋payload actions; edges reads (dashed) / writes / calls; rebuilt
  only when the STRUCTURE changes. Live layer 10 Hz from `runtime.live(id)`; THE GLOW is what this view SAW change
  (a fired count arriving in the document), never another peer's stamp against our clock. A KNOB previews with
  `runtime.setParam` and on release `setParamLiteral` rewrites ONE literal + `recordFlowNodesEntry` op 'data' =
  ONE undo entry. kit-entities fix carried here: `entityHub` counts a kit.round number change only once the kit
  document is real (rev > 0) — a lowest-id joiner read the session's round arriving as a new round and cleared the
  wave. Suites: vitest `sim/behaviours` (14, on logicSim via `behaviourSim.js` + its `onPeer/extra` hooks),
  `behaviourAnalyze` (23); e2e `behaviours` (two peers + a joiner; proof ports side by side with kit-node versions).
  **102-boot-diet (1.79) — THE RUNTIME LOADS WITH THE SCENE THAT USES IT.** `app.js` (+ the sandbox guest, the analyzer
  and acorn) is OFF both boots: `peerHandler` imports the leaf `behaviours/load.js`, which queues `bhv` messages in order
  until `app.js` is in. `loadBehaviours()` triggers: a `behaviour` node in any graph (flowRuntime's graph watch, so the
  chunk is fetched while the scene still loads), a `bhv` message, `assistant.runPrompt`, `createTpAgent`, a behaviour
  tool call, opening a behaviour view, and the `behaviours` DEBUG HOOK (`behaviours/debugHook.js`: a test page starts
  behaviours the way boot used to, so a debug page never shows the on-demand path). `joinArrival.js` owns the joiner's
  "host's first batch" watch from boot (a late start cannot tell a closed batch from one not begun); `codeParse.js`
  holds the code workspace's parse check (codeTabs, on the editor boot, has no acorn). NodeProperties / BehaviourView /
  CodeWorkspace read the analyzer and the module through `load.js` stores, never by import. Built-app suite
  `behaviours-on-demand` (§5: On start fires exactly once and its state is there on the first timer tick, on a plain
  /play page; `BHV_DELAY_MS` holds the chunk as a slow network would).
- **ROADMAP 33 — EDITOR UI + GAMES (33-editor-ui, 33-games, 33-untangle-core)**: the default Controls bar is
  Move/Rotate/Scale, Interact, Play, list, nodes, Explorer, Animation (an untouched stored default MIGRATES, a
  customised bar wins); the Interact toggle's ring is keyboard-only (`focus-visible`) and the well halves answer
  `*:hover`. In Edit inside a GAME scene a gizmo release PARKS a dynamic body (physics hold `'edit'`), released at rest
  on leaving Edit; in VR a SELECTED wall/floor is grip-held in Edit (unselected scenery still moves the world). Q1:
  Settings ▸ Interface ▸ "FPS and draw calls" (`fpsMeter.perfStatsShown`, `#show-perf-stats`) — the one desktop
  `FpsCounter`, a head-locked `vrPerfStrip.js` in VR, calls amber > 120 / red > 150; XR frames feed the draw-call sampler
  (`sceneBudget.noteExternalFrame`) because the window rAF stops in a headset. Games: per-hand VR `grabs[]` (a second
  hand's grab overwrote the one slot and FROZE the first block), `footerLayout`/`fitLabel` keep the VR board footer
  inside a 720-px board, `PHONE_START_LEVEL` 4 (phones are judged heavy like headsets), board `SCALE` 2 + `WRIST_RES`
  2 (every canvas panel >= 1 texel per Quest pixel). `api.claimInput('sticks')` + the world-pan stick REEL (stick Y
  pushes/pulls a one-grip world, as Edit does an object); `addSetting({onLevels: true})` draws a choice as tabs on the
  VR Levels page, which now lists every level.
- **107b G1 — PERMISSIONS ROUND 2** (`agent/confirmCore.js` policy, `agent/confirmGate.js`, `ai/showGrants.js`,
  `ai/personAsk.js`, Settings ▸ Privacy `AssistantViewSettings.svelte`). The five scene-wide LOOK KINDS (`LOOK_KIND_OF_TOOL`:
  set_sky sky, set_light light, set_post + create_post_graph post, bake_light bake, set_look_preset preset) can be allowed
  past one call. THE KIND COMES FROM THE TOOL, never from a field a caller or a peer sends (a peer's additive `kind` that
  disagrees with its tool is refused); the refused surfaces are not kinds, so no answer grants them. The scene-default
  shader, a checkpoint restore and set_quality keep asking every call. Local route (the connector in the person's own
  tab): Allow / This session (page lifetime, `sessionAnswers`, the same store as show's This time) / Always (named apps
  only, `show:grants`) / Deny — only those DOM buttons write a grant. Guest route: the request carries additive `kind` +
  `who`; a newer HOST's card adds This session, kept in showGrants' `guestGrants` keyed (kind, guest peer id), never
  Always, dropped in `handleDisconnected`; later questions of that kind from that guest are answered `allow + grant:
  'session'` by the host's tab with NO card, and the asker waits `QUICK_ANSWER_MS` (3 s, ends on the answer) on its first call so that applies
  in ONE call; a 1.84 host answers each card singly. ONE CARD PER OPEN CALL: a fresh call with the same tool + args (the
  `askKey`, confirmId/wait excluded, plus route/app/prompt) while its question is open returns it (`reused: true`) in both
  gates; other args are a new question (an old closure must never apply new args). status gains `access` (look-only |
  edit, from the call scope) and `openQuestions` (both gates' pending asks), so a lost confirmId is found, not re-asked.
  Suites: unit `grants107b`, e2e `connector-grants-107b`.
- **102b — PLAN FIRST, A TURN IS ONE UNDO, MASS DELETE ON THE PERSON'S PRESS** (`agent/planCore.js` pure, `ai/planTurn.js`).
  `undo_last {plan: {request, add, change, hide, delete, clear, shots}}` changes nothing: the person answers the plan, read as
  ONE sentence (`say`), in THEIR tab (personAsk: OK / Change / No) or, on an agent page, on the HOST's relayed confirm-gate
  card (Allow / Deny, no new wire; no host = refused; `gateScenewide(..., {hostOnly: true})` asks the host ALONE, never the
  admins). `delete` / `hide` are UUIDS: the card shows the scene's own names and counts for them (never the agent's words),
  what goes stands FIRST and the request last; the relayed summary (`planSummary`) leads with every count so the 160-char cut
  cannot hide one. OK opens a TURN per caller owner = the recorder's checkpoint `Before: <request>`; plain `undo_last` (no
  count) restores it through `checkpointTool` (so with other people here the host is asked, like any restore), all or
  nothing, only that caller's lines; a turn ends at the next plan or after `TURN_TTL_MS`. TIER (roadmap 110): an agent removes
  at most `PLAN_DELETE_N` (10) objects on its own word BETWEEN TWO PRESSES, counted per caller owner over its calls and by
  EFFECT: `treeCount` = the object and everything inside it (group then delete counts the members), and `update_objects` rows
  that take an object out of view (`outOfSight`: visible false, a scale under `SCALE_GONE`, a move over `AWAY_M`) count like a
  delete. Past it, and for `clear_scene` with anything in the scene, `pressGate` asks on the call's own card (Delete / Hide /
  Clear, "It has already removed N"); a press runs THAT call (the args the card was shown for) and starts the count again.
  An OK'd plan covers only the uuids it lists, each once, clear once, for `PLAN_COVER_MS` (10 min). The count never refills by
  time. The re-run after a press goes through a WeakSet of args objects only tools.js makes (never a flag an agent could
  send); the gate reads a top-level confirmId only if it gave it (`pressAsks`: a "scene" row's question stays the tool's).
  NOT counted (known): reparenting under a hidden object, opacity 0, `at` / `snap` moves, code run by `run` or a behaviour.
  Tool texts never say needsConfirm / confirmId (consent fixture). AI: it is the AI path. Suites: vitest `agentPlan102b`; e2e
  `agent-plan-102b` (agent package, host + agent page), `connector-plan-102b`.
- **ROADMAP 85b (85-scene + 85-world + 85-runtime, 85b-int, 1.60) — AGENT TOOLS FOR THE GAME AROUND A SCENE.** Four tool
  modules in `lib/ai/`, each exporting `*_TOOL_NAMES` / `*_READ_TOOLS` / `*_AI_TOOLS` / `*_PROMPT` and one dispatcher that
  `tools.js` calls: `hudTools` (create_hud / edit_hud / list_hud / hud_panel; the first screen added to an EMPTY hud doc is
  the doc's only and active screen — no stray `main`), `sceneSetupTools` (set_sky / set_light / get_environment write ONE
  `environment` undo kind and are scene-wide → `confirmGate.gateScenewide`; place_spawn / set_play_camera write the
  `sceneplay` kind; `startView` on scenePhysics is the opening view a SAVE writes as the payload camera — autosave keeps the
  live view; only `mode: "first"` exists, third / orbit / fixed answer `unavailable` with the node route), `worldTools`
  (assets search / place / prefab, terrain, scatter, water, particles, place_sound, set_music, patterns by name, update_mesh;
  a sound URL goes through lookTools' `checkTextureUrl` + `readHttpsBytes`, an audio byte sniff and a decode before the
  library; the `music` history kind registers lazily on the first set_music) and `runtimeTools` (inspect_runtime /
  validate_scene / logs / playtest — playtest runs only on an agent page and is `connectorExcluded` in core AND
  `EXCLUDED_TOOLS` in the Worker). Every new read must join THREE sets by hand (agentCore READ_ONLY_TOOLS, agentLogCore
  READ_ONLY, viewerGate VIEWER_SAFE_TOOLS) and `src/lib/agent/toolFamilies.js` FAMILY_ACTIONS maps it to a connector family (2.0 AGEN-40: the ONE table; the generator writes it into catalog.json, the package's CONNECTOR_FAMILIES reads it there; a tool's audience and permission tier are `src/lib/agent/toolMarks.js`, generated as catalog `audience` / `permission`)
  (`hud`, `game_setup`, `effects`, `run`; set_look sky / light / environment; assets search / place / prefab). Regenerate
  `tools/agent/catalog.json` with `npm run catalog:agent`, never hand-merge it. Pings (`pingCore` / `pingLog`) carry an
  object-local `on` and are logged 2 min, throttled 250 ms both ways, sender = `conn.peer`; placement params (`at`, `align`,
  `snap`, `face_user`) live in `ai/placement.js`. Undo checkpoints (R6b) are on `undo_last`; a restore with people present
  asks the host. Agent contract 1.7.0 (`status.logs`). Release proof: e2e `agent-level-proof`; eval set `tests/agent-eval`.
- **110 ARRANGE (#806).** `align_objects {along, side, gap, spread, drop}` (a row along a wall's uuid or {from, to} at
  any angle); `create_objects` architecture kinds by name (12, `ai/archKinds.js`, a leaf); `duplicate {array}` (a live
  array); `update_objects rotationDeg` (degrees in the radians field are refused). TRAP: `tools/agent/src/messages.js`
  (the legacy wire toolset) does not know the architecture names. Suite: e2e `agent-arrange-110`.
- **107 T0 — THE CONNECTOR'S LISTING IS A SHORT FORM** (`tools/agent/src/listingDiet.js` + `listingBriefs.js`, applied
  ONLY in `catalog.js connectorView`; the tab, `serve` and local agents keep every tool's full text). claude.ai receives
  the whole tool list at the start of every chat (v1.85.0: 178.6 KB, 69.7k tokens measured; after: 107.0 KB, 43.4k), so
  a listed tool says what it is for + the one rule, and the rest is ONE call away: `what_can_you_do {tool, action}`
  (`agent/toolHelp.js`, answered in the tab from its own full tools). Rules a new tool or field must keep: (1) nothing
  leaves the contract — every tool, action, field name, enum and `required` is in the listing (`catalog.test.mjs`
  compares the listing with the full schemas path by path, and holds the total to `LISTING_BUDGET`: 110 KB then, 116,000
  B since 1.92, see 110 listing-diet); (2) a
  sentence with `needsConfirm` / `confirmId` is CONSENT and is never shortened (`withConsent` appends it word for word,
  `dietSchema` / `leanSchema` leave such a field whole; `scene` is listed as it is; `show` keeps its refused-surface
  list); (3) family actions come in two tiers: `DESCRIBED_ACTIONS` (asked for all the time: short field descriptions)
  and the rest LEAN (field names, arrays / objects, enums, `required`; no scalar types, limits or prose — the agent
  reads the help first, the tab checks the call against the full schema either way); (4) a hand-written text
  (`CONNECTOR_BRIEF` per standalone tool, `ACTION_BRIEF` per fine tool) wins over the automatic first-sentence form
  and does NOT follow an edit of the tool's own description: change both; (5) a field described the same in two
  actions is written once in the family's own text (`shareFields`). The app keeps TWO COPIES of agent-package tables,
  pinned by `tests/unit/toolHelp.test.js`: `agent/toolFamilies.js` (family → action → tool, so help is asked the way
  the listing is written) and `connector/bridgeHelp.js` (the long text of status / screenshot / where_are_users, which
  the dispatcher answers and no app tool list carries). A refused call names the help call with the tool's OWN name in
  double quotes (`dispatcher.helpHint`): the Worker's family wording skips a quoted name, and the help takes both. The
  connector's server instructions are the `standing` GUIDANCE lines only. Size table per tool: `node
  tests/agent-eval/tokens.mjs` (real tokens, one `claude -p` turn with and without the list); a release that changes
  connector tools runs the eval (51 requests) on both catalogs. 107-int-2 (1.86.0): rule (4) is HELD by
  `tools/agent/test/listing-brief-pins.json` (a hash of each brief + the description it was written from: a changed
  description with an unchanged brief fails; after checking the brief, `UPDATE_BRIEF_PINS=1 node test/catalog.test.mjs`);
  the eval's mock refuses arguments like the tab (`tests/agent-eval/refusal.mjs`, the dispatcher's words) and the
  seeded `lean-retry` row needs the next call right after a real refusal; the family "needs an action" error names
  `what_can_you_do {"tool": <family>}` in BOTH twins (core `resolveFamilyCall`, cloud Worker `resolveCall`). An
  automatic brief that cuts off the one-call way is a regression the eval shows (game_setup npc lost `path: "new"`:
  crate-guard partial 3 of 3 until its ACTION_BRIEF).
  · **107b-tier3 — THE THIRD TIER.** `catalog.js actionDetailLevel(t)` ("detail level" since 2.0 AGEN-49; "tier" = the permission tier only): 1 = DESCRIBED_ACTIONS, 2 = lean, 3 = a lean action
  whose names alone would cost `DIET.askFirst` (150) bytes or more: `listingDiet.askFirstSchema` lists NO fields, only
  its `required` names and any consent field (word for word); its line stays. AUTOMATIC, so a new long rare action
  lands there by itself; `listingBriefs.FIELDS_KEPT` holds a named fine tool in tier 2 when the eval shows a first call
  needs its names. Rule (1) for a tier-3 action = action in the enum + `required` whole + consent fields whole; the help
  answers the fine schema (`toolHelp.test.js` walks every tier-3 action). Each family's text names the help call once
  for "field names only, or no fields". On the int-3 union (Worker catalog): 127,792 B / 51.8k tok -> 119,178 B / 47.3k, 21 actions in tier 3 (set_pivot and edit_sequence kept in tier 2 by the eval: nod, intro-cutscene).
  · **110 listing-diet — FIELD DETAIL IS ON DEMAND** (claude:9, 1 Dec 2026: the listing keeps one or two lines per
  tool action, the rest is `what_can_you_do`; 127,171 B -> 109,987 B on the 107b-int-3 union; `LISTING_BUDGET` 110,000
  was the ratchet, and each 110 lane had 600 bytes of listing; 116,000 since 110-int, below). (a)
  `listingDiet.slimSchema`, after `dietSchema`, for a
  tier-1 action and a standalone tool: a LEAN frame plus the short texts. No scalar `type`, no numeric limit, no
  `items` that says only a scalar type; every field name at every depth, text, enum, `required`, `default`, array /
  object and union type stays (tier 1 = tier 2 + texts; a batch list keeps its own `maxItems`). A type or range a first
  call needs goes in the field's TEXT ("0-1", "[x,y,z]", "hex"), never back into the listed schema (rig `pole` said
  "where the knee / elbow points" and, with its `string` gone, was sent as a vector and refused 3 times of 3: the text
  now says it is an object). (b)
  `consentSentences`: consent is word for word PER SENTENCE. `sentences` ends one only before a capital, so a lower-case
  run ("… green). top = …; access says …") was ONE consent sentence and was listed whole (status carried its full text
  twice); the run is now split at every ". " and only the pieces naming needsConfirm / confirmId are appended. THE
  TRAP TURNED ROUND: a line that used to ride into the listing on a consent sentence no longer does; a line a first
  call needs goes in the tool's written brief (`update_objects` has one for set-by-PATH). (c) GUIDANCE: "Take a
  screenshot after each change" is off every edit tool; ONE data-first line sits on `screenshot` (check an edit by its
  answer, a picture when the look matters). No edit tool's text asks for a picture; its answer says what changed. (d) a
  family's `action` field has no text of its own (the family text says how to call it, once). (e) a family with an
  action that takes `wait` declares `wait: number` at its TOP level too: the repeat of a question is written {action,
  <action>: {…}, confirmId, wait}, and an undeclared top-level number arrived as a string (the tab's "args.wait: expected
  number, got string" was over half of all refused calls in `tests/agent-eval`, before and after the diet). Eval:
  `tools/agent/eval` 3 runs before / after, `tests/agent-eval` 3 runs before / after (the pr.md has the tables); on the Mac
  both run with a stand-in for the Worker's policy module (`~/.code/lanes-30/mac/110-listing-diet/policy`).
  · **1.92 (110-int) — ONE RAISE, THEN DOWN.** `LISTING_BUDGET` = 116,000 (`tools/agent/src/listingDiet.js`), set ONCE
  at 110-int: 115,394 B on the 1.92 union, rounded UP (ceiling 118,000). The per-lane 600 B allowance is no longer added
  per lane; the next raise is an int decision. NO NEW TOOL NAME in all of 110: every row is a field or an action on an
  existing tool; agent contract stays 1.20.0. listing-diet-2 (#782 follow-up): consent sentences are FROZEN per tool in
  `tools/agent/test/consent-sentences.json`. Changing or adding one fails the agent tests until the fixture is updated
  in the same PR, and a fixture update IS a consent edit (it waits for claude:9 / claude:2). 1.92 recorded #792's
  screenshot {reference} sentence; mesh-session-2's edit_shape.mesh sentence was reverted with that lane.
- **107 part 2 I1 (107b-props + 107b-scene) — PROPERTY PATHS: DESCRIBE AN OBJECT, SET BY PATH.** `list_scene {describe:
  uuid | name | "scene" | "joint:<id>", paths?}` answers every field of the target's Inspector areas as `{path, label,
  type, value, min, max, step, unit, options, nullable, readOnly, note}`; `update_objects {updates: [{uuid, set:
  {"light.angle": 30, "physics.lock.rx": true}}]}` writes them (a nested `{light: {angle: 30}}` is the same; it sits
  beside the old fields, so one call can move and set, ONE undo step). `src/lib/ai/propPaths/`: `core.js` is PURE (the
  grammar, `checkValue`, `planWrites`, `readBack`, the registry keyed `<target>:<id>` so the scene's `physics` and an
  object's are two areas); `index.js` is the dispatcher (a LAZY chunk tools.js imports on the first describe / set:
  target resolution — object by uuid or exact name, "scene" → null, "joint:<id>" → the JointDef, `registerTarget`
  overrides —, one `write(target, patch keyed by field key, {kind})` per area, errors that start with a path take it
  out of the answer's `set`, other keys an area returns join the row, a `scenewide` area goes through
  `gateScenewide('update_objects', entry, …)` with confirmId / wait on the ENTRY or copied from the top level);
  `areas/*.js` + `areas/index.js` (one import line per area: the merge surface between the two lanes). THE RULES: a
  FIXED TABLE, never a free walk (a path not in an area's own field list does not exist — no Settings, account or
  this-device preference is reachable); every write is the Inspector's own setter (same message as the hand edit, an
  older peer applies it); OUT OF RANGE IS REFUSED with the range, never clamped, and each bad path is refused alone
  while the rest apply; the answer's `set` is READ BACK through the same fields. Object areas (107b-props): `object`
  (name, visible, cast/receiveShadow — a group = every mesh inside, renderOrder, frustumCulled, clickThrough),
  `light` (LIGHT_PARAMS ranges, angle in DEGREES, shadow.mapSize / bias / softness; lightStateOf → sendLight →
  recordLightChange), `physics` (ONE setPhysicsFor per update; lock.* merge into `freeze`; ccd scene|on|off; trimesh on
  a dynamic body refused; a custom collider stays the person's drawing), `decal` (setDecalFor + setDecalSize; image by
  library name or hash, pushed like the picker does), `tags` (list, tags.add, tags.remove), `layer` (by name, a new
  name makes the layer), `script` (an object's Script / behaviour nodes read-only, `<id>.file: null` unbinds; BINDING is
  refused because it pushes the Library file to every peer — sharing a file stays the person's action, 107 F1).
  `describe` also answers `elsewhere` (geometry → set_geometry, material → get_material …). Suites: vitest
  `propPaths`; e2e `connector-prop-paths` (two tabs, one row per field: read, write, the peer sees it, undo_last, both
  back). e2e on the Mac slot: Chromium needs `--disable-features=WebRtcHideLocalIpsWithMdns` (mDNS host candidates never
  resolve there; the int's E2E_CHROMIUM_EXTRA_ARGS hook passes it, suites never hard-code it) and a PEER_CONFIG server. Eval rows crate-slide, soft-lamp-shadow, untag-ball, door-physics,
  click-through-door (`run.mjs` matcher gained `set` = a regex over the call's set paths and `describe`).
  SCENE HALF (107b-scene): reserved targets `"scene"` (areas `world` = Configure Scene ▸ Physics, `play` = its Play rows;
  `areas/scene.js`) and `"joint:<id>"` (`joint`: axis, limits, motor, spring rest / stiffness / damping, rope length,
  contacts; radians for a hinge, metres for a slider), a camera object's lens (`camera`: fov / orthoSize / near / far /
  aspect / guide / pip, `fromView`), and `joints` on an object (read-only pointers). The PURE tables are
  `areas/sceneFieldsCore.js`. A "scene" update ASKS FIRST, like the sky: `areas/sceneGate.js gateSceneUpdate` runs in
  tools.js `update_objects` BEFORE `updateOne` (the only host ask; a re-call is `{uuid: "scene", confirmId, wait}`); a
  scene write gets the LAZY `scenephysics` undo kind (`areas/scenePhysicsHistory.js`: only the touched keys, never someone
  else's later change). `create_objects {kind: "camera"}`, `delete_objects {uuids: ["joint:<id>"]}`. `play.moments` (about
  the published game) is listed read-only, never written. Suites: vitest `sceneFieldsCore`; e2e `connector-props-scene`
  (section 5 = a v1.84.0 peer: `OLD_APP_URL`).
- **107b H1 — HISTORY AND CHANGES** (`history.js` stamps + `historyWords.js` PURE + `ai/historyTool.js` LAZY +
  `ai/sceneSetupHistory.js` hand seals). Every TOP-LEVEL undo step gets `id` ('h'+n), `at` and `by` (`authorOfLabel`:
  a batch label "X: ..." -> X, "AI..." -> the assistant, else 'you') in `recordEntry`, never on batch members or folded
  entries; an undone step gets `undoneAt`. LOCAL ONLY: nothing new on the wire, Undo stays per tab. `describeStep` is the
  ONE sentence builder ("moved Crate", "renamed Box to Door", "changed the scene physics (gravity)").
  · `undo_last` grew four arguments and no new tool: `preview` (what Claude's own undo would take back, nothing changes),
  `history` (the person's stack in words, newest first, ids), `press: undo|redo` + `count` or `to: <id>` (= undo back to
  here). PRESS IS THE PERSON'S OWN Ctrl+Z, so it is its own first-use kind `'undo'` (showGrants GRANT_KINDS, Settings >
  Privacy row "Press my Undo and Redo"; `show`'s combined question never grants it). LINEAR ONLY: steps come off the
  top in order, never one old step out of order. THE CONFLICT RULE (`stepConflicts`): a step whose objects another peer
  changed since (`peerFacts` activity log, `at` vs the step's `at`, redo uses max(at, undoneAt)) is REFUSED before the
  question is shown, with the object and who ("Crate (Ana moved it)"), and nothing changes. `doPress` re-plans and checks
  each step is still on top and actually left the stack.
  · `wait_for_edit {since}` answers at once with `changes` [{by, what, object}] when something changed since; a woken
  wait carries `by` / `what` / `changes` (`agentCore.changesSince`, this agent's own steps left out). `peerFacts` logs a
  `name` message as 'renamed'.
  · HAND EDITS GET ONE STEP: `watchEnvironmentWrites` / `watchScenePhysicsWrites` fire on every LOCAL replicated write;
  `handSeal` keeps the before-state and seals 400 ms after the last write (a slider scrub = one step), skips while
  history applies, and stands down while a batch is open (a tool's own step covers it). When a module that RECORDS its
  own step (environment/look recorders, sceneplay, simonload, levels, layertable) records, the pending hand part is
  recorded UNDER it (`onHistoryRecord`). A physics step restores only the top-level keys it changed
  (`setScenePhysicsKeys`, no nested merge), so a peer's edit of another key survives. The Inspector's name field goes
  through `renameObject` (a props step) instead of a raw write + `name` send. Suites: unit `history107b`, e2e
  `connector-history-107b` (two tabs: THE PROOF ROW — Undo over Ana's later move is refused and changes nothing).
- **107b T1 (107b-timeline) — THE TIMELINE, CLIPS AND KEYS BY TOOL; A .TPANIM OPENS.** Connector family `timeline
  {list, create, edit, keys, clips, play, clip_file, open}` over the fine tools `list_sequences` / `create_sequence` /
  `edit_sequence` / `list_clips` / `play_clip` / `key_object` / `edit_clip` (`ai/timelineTools.js` schemas, the lazy
  `timelineRun.js`, the pure `timelineCore.js`) and the person tool `show_timeline` (`timelineShow.js`). NO NEW MESSAGE:
  a call builds the WHOLE next document in timelineCore and writes it ONCE through the editor's own setter —
  `setSequence(id, doc)` (never `createSequence`, which also switches the person's Timeline), `animationPreview.writeClip`
  (the one new export, over `editSet`: one `anim` entry + one `animdata`), clipAssets / clipEdit for clip files (a new
  motion is always a NEW file, the original stays) — so every call is one undo step a 1.84 peer applies. ONE EASE
  VOCABULARY for both keyframe systems (linear, smooth, ease-in/out/in-out, overshoot, anticipate, stepped, bounce):
  curveEdit presets for Timeline property keys, beziers for authored keys where stepped holds with an extra key and
  bounce inserts curveEdit's touch-downs. Tool rotations are DEGREES (`rotation` on a property track = the quaternion
  track Film writes); key_object position keys are where it goes and replay from where the object stands (R1); a
  channel whose first key is after 0 s starts from the value now. `show_timeline` is made of `show` calls (panel /
  select / reveal), so show's consent, pacing and Back hold unchanged; its local PREVIEW asks show's camera kind only
  when it looks through shots, via `showTool.gateShowKind` (additive). Playing a sequence for EVERYONE stays the game's
  (autoplay, a Play Sequence node). Reads (`list_sequences`, `list_clips`) are in all FOUR hand-kept read sets
  (agentCore, agentLogCore, viewerGate, tests/agent-eval/run.mjs). The listing keeps nested item / track / key shapes as
  TEXT, not schema (rule 1 lists every nested field name; three copies cost more than the family may add).
  By hand: a `.tpanim` has a Preview face (`ClipFilePlayer.svelte`, filePreview kind `anim`): it plays on its own
  skeleton (thumb.js `bodyLines` + format `nodePositionsAt`, no model needed), shows its facts, and Trim / Split here /
  Loop it write new files beside it; a double-click on a clip with NOTHING selected opens it (with a selection it still
  plays on that character), and "Play on the selection" is that old double-click. Suites: vitest `timelineCore`; e2e
  `connector-timeline` (two tabs).
- **110 STYLE AND STORY (#801)** (`ai/animStyleCore.js` + `ai/storyCore.js`, both pure). Two formats the model writes
  and the app checks: `tp-anim-style` (every field optional, clamp-and-tell, unknown kept) and `tp-shot-list`. A worn
  sheet is DATA on `clip.style` / `doc.style`; the keys it makes are ordinary keys marked `made: 'style'`, and the keys
  as written stay in `style.plain` (keep `mergePlain` on EVERY key-writing path), so an older peer plays the same
  motion and taking the style off restores exactly what was keyed. Taking a style off writes `style: null` (setSequence
  MERGES patches: leaving the key out kept the old style). Shot-list tracks are `story: true`, the camera is
  `doc.story.camera`, and `edit_sequence {shots}` replaces the story tracks only. Stand-ins and the camera come from
  `createOne` HANDED IN (`timelineTool(name, args, {create})`): the lazy timelineRun chunk must not import tools.js.
  Person side: Timeline `#timeline-seq-style`, Animation `#anim-clip-style` (Library .json, None = off), the same tool
  path. Suite: e2e `agent-style-story`.
- **110 TOURS (#805), Timeline by tool.** `screenshot {suggest}` ranks viewpoints as DATA (no picture); `create_sequence
  {tour}` = held shots, glides, text beats, stop-n events; `show_timeline {stop, pause}` (the person's tab, the show's
  camera gate); `take_photo {video}` films a sequence (agent page direct; the person's tab asks first; 480p default on
  an agent page; a long film answers progress and the same call resumes). A caption with no sound is a TITLE (a hunk
  shared with #801). Suite: e2e `agent-tour-110`.
- **107b K1 (107b-rig) — RIG MOTION BY TOOL.** `rig` = `ai/rigTools.js` (boot-light: names, schema, help + `RIG_RECIPES`)
  + `ai/rigToolsRun.js` (lazy). Every write goes through `rig/constraintEdit` `setConstraintsFor`, once per owner, inside
  one history batch (ONE undo step; no new message or history kind). WHERE IT LIVES: a node inside a rigged import
  (`hasAnimatedImport` root) is stored on the ROOT with `bone` = its name (inner uuids are per-peer parses); anything else
  on itself; targets and poles alike. `set` is all-or-nothing and answers each entry's status after `settle()` (runtime
  load + 3 rAF, bounded 400 ms: rAF stops in a hidden tab). Warnings: a `set_pivot` point (`userData.origin`) on a joint
  is ignored by the solver (joints turn about each node's OWN origin: build them as pivot groups, `edit_shape
  pivot_group`); an unevenly scaled ancestor shears the turn. `personToolReads`: `rig {list}` is a read in the tab (the
  Worker's read scope is per TOOL, so a look-only connection cannot list constraints, like `files` / `scene`).
  `agentLogCore` line 'rigged X, Y +1 (look at, limit)'. Connector: standalone (`CONNECTOR_STANDALONE`,
  `TOOL_ANNOTATIONS`). Suites: vitest `rigTools`, e2e `agent-rig`.
- **96 R5 — CLIP LAYERS ON AN IMPORTED RIG.** A `.tpanim` ref gains `mask` / `additive` / `layer` / `weight` (absent = a plain ref, byte for byte): mask keeps
  the named branches' tracks, additive = delta from the first frame, layers play over the transport on the synced clock (`tpanim/clipLayers.js`
  `poseLayers`). three's PropertyMixer folds normal actions into a weighted MEAN, so an override layer at `w` over a base of 1 needs mixer weight
  **W = w/(1-w)** (`layerMixWeight`; additive = `w`; w >= 1 = 1e6, never Infinity). ONE POSE ORDER PER FRAME: **mixer -> script -> gait ->
  constraints** (Scene's frame task; `preparePoseStage` puts staged parts back on base before the mixers, `runPoseStage` after them, `constraintHub`
  last), so a script's offset always sits on the clip's pose. Suites `clip-layers`, `pose-order-96`.
- **Script API: a member this build lacks is ONE typed error** (96 union-2 Q2): the guest api's `missing(k)` throws `ScriptApiMissing`, which
  `scriptRuntime` turns into `API_NEWER` ("needs a newer version of the app") instead of "not a function"; `'name' in api` stays false, so a script can
  test `api.version` (now 3) or membership. **Pose-stage gotcha (R5.6)**: `PropertyMixer.apply` writes only when the mixed value differs from last
  frame's, so a staged part put back on base by `preparePoseStage` stayed on base on a repeated clock and the script added its offset to that (one frame of
  base + offset); `animatedImports.forceMixerWrite(part)` poisons the accumulators so the next apply writes. Staged parts only. Vitest `poseStageWrite`, `scriptApiNewer`.
- **108 C1 (108-characters) — CHARACTERS BY TOOL: POSE BY JOINT NAME, CLIPS, PREFAB.** Actions on `animate_parts` (absent
  = `parts`, the 57 M12 keys, byte-unchanged) run in its own lazy chunk (`tpanim/characterTools.js`, statically imported by
  animateParts.js only; no new chunk file). NO NEW MESSAGE, NO NEW HISTORY KIND. `pose {object, joints, clip?, reset?}`:
  `tpanim/poseCore.js` (PURE) writes a one-key HUMANOID `.tpanim` from the character's OWN rest (VRM normalized bones,
  offsets from its rest positions, rest rotations identity) — so on that character the retarget's rest + facing
  correction is exactly identity and a 1.84 peer binds it like any clip file (measured: the arm is up on a v1.84.0 tab).
  The CHARACTER'S FRAME is retarget.js `restBasis` snapped to the axes (`snapAxisAligned`, now exported): x = its left,
  y up, z forward. A direction word (up / down / forward / back / left / right / out / in, two at once) SWINGS the joint's
  bone (to the next mapped joint; head / neck / spine / hips aim their FRONT) from where its parent carries it;
  `[x, y, z]` degrees turn it about those axes (x bends forward, y turns to its left, z leans right); hips {move} metres.
  Names: VRM bones any case, spoken words ("left elbow", "r_knee", "pelvis"), the rig's own node names. TWO KEYS hold the
  value one frame apart: decode takes a clip's length from its last key, and a length-0 clip cannot play (three's loop
  divides by it) — on every build. A pose call of the same clip name starts from the earlier pose (`poseOfClip`, only a
  clip whose provenance tool is `pose`; a motion clip of that name is refused). ALL OR NOTHING, before any write: an
  unknown joint, an unmapped humanoid, a model over `MAX_SAVED_BYTES` (12 MB, now exported: it would not come back after
  a reload; a pack piece saves by reference and is exempt). Then `clipEdit.saveClip` + ONE `setClipRefs` + play. The
  answer says where each named joint now points in words and lists `rig` limits on them. `joints` = a read
  (`personToolReads`): the mapped joints, T- or A-pose at rest. `apply {object, from + clip | clip}` =
  `humanoidRig.applyClipTo` (the Apply clip dialog's call; a clip file / Motion pack clip by name without `from`).
  `locomotion` = `locomotionFor(uuid)`, the Animation states window's preset MOVED here (the window imports it from
  animateParts.js) and now ONE undo step (one batch). A PLAIN MOVE ON A BONE (`update_objects` position / rotation /
  … on a bone or an armature holding bones of an animated import) used to be a silent no-op (the clips pose it every
  frame, its uuid is this tab's own parse): it refuses with the character, the humanoid joint and the pose call.
  · CHARACTER PREFAB (`prefabs.js` `rigOf` / `placeRig`): a prefab of ONE rigged character (savePrefab, Save as ▸
  prefab, Update from selection) also keeps `rig {hash, kind, data}` — the ORIGINAL FILE in the Library by content hash,
  as an import does, and `animatedImportEntry(root)` (the root's save entry without bytes: clip refs, character config,
  states graph, its rows incl. constraints, the clip it plays). Placing lands the still snapshot LOCALLY (drop at the
  cursor, VR gets its object back), then parses the file at the same uuid and pose, records ONE `animimport` step and
  sends the ordinary `objectfile` (a 1.84 peer shows the character). The `prefab` tool awaits `prefabRigsSettled()` so the
  step is inside the call's batch. No file = the still copy sent and recorded as before, said in a toast. Multi-selection
  prefabs holding a rig keep the still-copy behaviour (a card). RESTORE ORDER FIX: `setRuntimeClips` (a restore rebuilds
  the APPLIED clips before a clip asset's bytes bind) fell the transport to `list[0]`, so a posed character came back
  playing its applied clip; a clip the transport names that is one of the root's clip refs now keeps the transport.
  Suites: vitest `poseCore`; e2e `connector-characters-108`
  (two tabs + OLD_APP_URL, drawing paused).
- **108 clip-keys (108-clip-keys) — A CLIP FILE OPENS AS KEYS.** Owner 29 Nov: ".tpanim must be openable". NO NEW
  MESSAGE, NO NEW HISTORY KIND. NODE CHANNELS (`nodeChannel.js`, a pure leaf): an authored track `@<node name>/<channel>`
  on a model's ROOT poses the node of that name inside it — a rig's bone uuids are this peer's own parse (the `rig`
  tool's rule), so per-bone keys would neither reach a peer nor survive a reload; the root's uuid does both. animationPreview
  finds the node the way the mixer does (three's `PropertyBinding.findNode`, cached per root object), poses it in `poseAt`
  (absolute, in its own frame: no R1 relative replay), remembers its base in `base.nodes` the first time and puts it back
  in `restoreBase` (`rebaseIfMoved` carries `nodes` over), labels it "<node> Rotation X", and `clipToThreeClip` bakes
  node channels onto `<node>.quaternion/.position/.scale` (`nodesOnly` skips the root's own channels): a GLB export
  carries them too. An older peer keeps the track (any channel string survives normalizeClip) and poses nothing from it.
  `normalizeClip` carries an optional `source {hash, name}` (the file the keys came from). EDIT AS KEYS
  (`clipEdit.editClipAsKeys`, ClipToolsPanel `#clip-edit-keys`): the THREE clip the model's mixer PLAYS for that name
  (`threeClipOf`: a clip file already retargeted / fitted / In place, an embedded or applied clip) -> `clipKeysCore.
  clipToKeyTracks` (sampled on the track's keys + a 30 fps grid; Euler per node in its own order, CONTINUOUS across 2-pi
  wraps and the gimbal by picking the nearer of the two equivalent triples; Ramer-Douglas-Peucker on the linear
  segments the keys play, within 0.5 degrees / 1 mm per axis, position measured in WORLD units; a node that never
  leaves rest writes nothing) -> ONE `editSet` (one `anim` entry, one `animdata`), the clip named after the file; the
  imported clip stops, the keys play if it was playing. The window says how many keys came out (`#clip-keys-said`). A
  clip that did not bind or binds only in part is refused with the reason and nothing written (`#clip-keys-why`); when
  its bones map onto the humanoid set and the model is a mapped humanoid the line offers Retarget (a NEW humanoid copy
  of the file, the ref swapped, one step). SAVE AS CLIP FILE (`saveKeysAsClip`, AnimationWindow `#keys-to-clip`): bake
  -> `tpFromThreeClip` -> humanoid when the rig maps -> a NEW `<source> (edited).tpanim` beside the source (never over
  it) + one `setClipRefs`. OPENING (`clipAssets.openClipOn`): the Explorer double-click with a selection, a drop on a
  model, a drop on empty space with ONE model selected and the Preview window's Play on the selection / Edit as keys
  all assign the clip, select the model and bring the Animation window forward with the clip chosen, its clip pane
  SHOWN (`appStore.animationRevealClips`, a timestamp: the phone's Channels pane, or a touch window's arrow-handled
  side pane, opened for this session without rewriting the person's own choice). A drop takes a rig under it, else a
  model already playing clips, else the ONE selected model (empty space is usually the floor, which must not become a
  parts model by accident), else what is under it. Nothing to apply to = `CLIP_NEEDS_TARGET` said (a double-click with
  nothing selected still opens the Preview window, which says it). Tool: `animate_parts {action: "clip", object,
  clip}` = a read (personToolReads): a clip's length and per node the keyed properties and key counts. Suites: vitest
  `clipKeysCore`, `clipKeysPreview`; e2e `clip-keys-108` (two tabs; folded + unfolded phone pages).
- **107b N1 (107b-nodes) — THE NODE EDITORS' HAND ACTIONS BY TOOL.** No new message, no new history kind: every write is
  what the editor's own commit* functions write (nodecreate / nodedelete / edgedelete / nodedata / nodemove + the matching
  `flownodes` entry; a shader graph through `setShaderGraphFor`; a HUD through hudDocs' write path in one gesture), and the
  call's batch makes a call ONE undo step a 1.87 peer applies. FLOW (`update_flow_nodes`): `disconnect` takes the wire in
  the graph text's own words (`"a.out -> b.in"`; no handle = every wire a to b; `out` / `in` match an edge with NO handle,
  the default socket) or an edge id; `move` {id, x, y | dx, dy | near}; `tidy` = graphLayout.layeredLayout HEADLESS on the
  top level (a wire into a group's member is a wire into the group's card; sizes are what xyflow measured into the graph
  when it did, else `cardSize`'s estimate, so a tidy with the editor closed is close, not pixel-equal, to the editor's);
  `group {ids, label}` = nodeGroups.makeGroup + the parent's `children` rewrite (members of ONE level only), `ungroup`
  leaves the members where they are; data `muted` / `collapsed` on ANY node (they were dropped unless already set). The
  structural ops refuse while another person holds the flow (`flowHolderOf`, the editor's rule); updates / remove keep
  their old behaviour. A note is `create_flow_nodes` type `note` {text, title, color, frame: [ids]}. `list_scene {flow,
  positions}` adds {id: [x, y]} for the page's cards. SHADER: `edit_shader` disconnect / move / tidy through the pure
  `flowEditCore.applyGraphEdits` on the document (then the usual compile check and write); `get_material {positions}`.
  DEBUGGER: person tool `flow_debug` (connector `run {action: "debug"}`) over flowDebug's seams; LOCAL by design (this
  tab's breakpoints and watches, never node data, never sent), step / resume / pause only while the person's own Play
  runs, never starts Play, asks nothing (QUESTIONS-107b-nodes Q1); `do: status` is a read (`personToolReads`). HUD:
  `list_hud` gives each element's set style keys; `edit_hud` `duplicate` (dx / dy on SCREEN, default just under itself; a
  panel brings its rows) and `arrange` (the editor's ops in absolute 1280-wide stage rects back through each element's
  OWN anchor, hudToolsCore `planArrange`); person tool `select_hud` (connector `hud {action: "select"}`) opens / raises the
  HUD Editor under show's PANEL kind (`gateShowKind`) and sets `hudEditorFocus {elements}`, which the editor's effect
  picks. Pure halves: `ai/flowEditCore.js`, hudToolsCore's `styleOf` / `hudFrame` / `planDuplicate` / `planArrange`.
  Suites: vitest `flowEditCore`, `hudNodes107b`; e2e `connector-nodes-107b` (two tabs, drawing paused).
- **107b P1 (107b-play) — PLAY AND TEST INPUT BY TOOL.** Connector `run {play, press}` over two PERSON tools (the
  person's own tab only, never a headless agent page): `play_mode {do: start|stop|status, here}` and `press_game {hud,
  value} | {click}` (`ai/playTool.js`, re-exported from `showTool.js` so it rides that lazy chunk: 1.87.0 sat at 899 of
  `MAX_BUILD_FILES` 900; the pure half is `ai/playToolCore.js`). TWO NEW FIRST-USE KINDS, `play` ("start and stop Play for
  you") and `press` ("press game buttons for you"): each its own question, its own Settings > Privacy row with Revoke,
  never in `show`'s combined question, never covered by an older "Allow everything" (`{app: kind[]}` bytes, the undo
  rule). PLAY IS THIS TAB'S ONLY: `requestPlay({flat: true})` / `playHere({flat: true})` (a tool start is never VR / AR;
  without a user gesture the pointer lock is refused and Play still runs, the person clicks to look); peers only hear the
  ordinary `playmode` presence. Never start or steer Play on another peer. Refused: in a headset (`inVR` / headset UA),
  while the person types or drags (`busyReason`), while recording / Film / a sequence plays; paced 6 / min (play) and 30 /
  min (press). STOP PUTS THE VIEW BACK: the tool snapshots the editor camera + orbit target + selection at start and
  restores them after `exitPlay` if anything moved (`viewBack: true`); stopping a hand-started Play is allowed under the
  play grant. A PRESS IS A REAL PLAYER EVENT: it needs the tab in Play (the HUD is inert in the editor), and goes through
  the game's own paths: `fireHudButton` / `fireObjectClick` (replicated triggers, so it counts for everyone) and
  `setHudValue(id, v, {shared})` for a slider (clamped + snapped), toggle (flips, then pulses), dropdown (option text) and
  tabs (index). Refused: a text field, a disabled element, an element not on the screen the player sees
  (`activeHudKeys(cam)` + `visibleScreen`), an object name that is not unique. The answer carries `fired` (the nodes whose
  trigger stamp moved within 300 ms: `flowTriggers` before vs after, `firedBetween`) and `game {before, after}`; grab /
  walk is a later card (a test player that is not the person). Suites: vitest `play107b`; e2e `connector-play-107b` (two
  tabs, drawing paused: THE PROOF ROWS — a tool press fires the same nodes as a hand press, and Stop leaves the editor
  view exactly where it was).
- **107b L1 (107b-layout) — LAYOUTS AND DOCKING BY TOOL** (`ai/showLayout.js` LAZY + `inspectorSections.js` LEAF). On
  top of 1.85.0's one-panel moves, `show` gained: `arrange {moves}` (to / close / split / unsplit / group / ungroup /
  size, at most 12, PLANNED FIRST so a bad name changes nothing, then run in order through panels.js and the app's own
  seams; a run-time refusal puts the steps before it back) · layout `list` (a read: personToolReads) / `delete` /
  `fullscreen` · panel `maximize` of a FLOATING window (a window with size presets takes Size > Full; a dock-family
  editor has none, so it goes into the dock and takes the dock's Maximize) · `popout` · Inspector / Configure Scene
  `section` + `filter`. THE BEFORE-RECORD: every layout change keeps `uiLayouts.captureLayout` (never stored) and Back
  re-applies it with `applyLayoutRecord`, so Back restores the exact layout (dock tabs, splits, sides, widths, groups),
  plus focus mode and the minimized dock which the record does not carry. PROOF ROW: a layout apply while Code holds
  unsaved tabs asks the person first (`askPerson('show-layout')`, Apply / Cancel; the text survives either way: the
  buffers live in `codeTabs`, closing the window only unmounts). REFUSED (`layoutNotNow`): a headset, the person
  dragging a window (`windowDragActive` / `bodyDragActive`), Windows > Lock layout; on a phone arrange does open and
  close only. POP-OUT AND FULL SCREEN NEED THE PERSON'S CLICK (`window.open` / `requestFullscreen` refuse a call that is
  not a gesture): show puts a line with THEIR button up and answers `asked: true`. A window that is not `tabbable`
  (Free assets, Preview) cannot join a group, and says so. Sections: `Section.svelte` registers every non-card
  collapsible section; `scopeOf` keeps only those drawn inside `[data-inspector-pane]` (never Settings), and its
  collapse goes through the header's own `toggle`, so the stored `inspector:sec:<label>` key is the person's.
  Suites: unit `layout107b`, e2e `connector-layout-107b` (one page); `connector-show-panels` section 8 now answers
  the apply question.
- **107b S1 (107b-small) — THE SMALL VOICE ASKS BY TOOL.** No new message, no new history kind, no new build file.
  MESH: `edit_shape {mesh}` ops loop_cut {cuts, amount = one cut's place, across} / bridge {cuts, twist, invert} /
  solidify {distance} on the picked faces, and WHOLE-MESH ops (no select) symmetrize {axis, keep: + | -} / merge
  {distance} / recalc_normals / triangulate / quads — `faceEdit.meshOpOnObject`, the toolbox's kernel ops through
  `objectKernelCommit` / `commitMeshGeoTriple` (meshgeo), one undo step per call, all or nothing; the loop walk takes a
  frame now (`quadTopologyOf` / `faceLoopRingIn`, the session's `faceLoopRing` is a wrapper). Smooth / flat shading is
  NOT an op: `setShadingSmooth` records no undo (update_objects materialParams flatShading does it). OBJECTS:
  `edit_shape {align}` = align_objects (align.js alignSelection / distributeSelection, `to` = line up WITH that object,
  it stays), `{boolean}` = boolean_objects (`meshBoolean.booleanObjectsResult`, the toast-free twin), `{convert}` =
  convert_to_mesh (`convertToMesh(uuids, {select: false, report, refuse})`: the person's selection is left alone). Both
  booleanObjects and convertToMesh open their own batch ONLY when none is open (`historyBatchOpen`): a nested
  beginHistoryBatch FLUSHES the caller's. NOTES (`ai/notesLayers.js`, re-exported by propPaths/index.js so it rides that
  chunk): `list_scene {notes}`, `update_objects {uuid: <object>, note}` (author "Claude for <person>", authorKey '' so
  their own tab shows it as the assistant's), `{uuid: "note:<id>", note, name, reply}`, `delete_objects
  ["note:<id>"]`; `annotationsHandler.loadNoteHistory()` loads the undo kind before a tool write (the primed import is
  browser-only and async). The listing tells the assistant to keep ONE "Open tasks" note. LAYERS: plain list_scene
  lists the table; `{uuid: "layer:<name>", name, color, locked}` (made when new; tidyActions writers, `layertable`
  undo), `delete_objects ["layer:<name>"]`; no host question (by hand any peer edits the table). VIEW (`ai/showView.js`,
  statically in show's chunk; THIS DEVICE only, every part under show's CAMERA kind, Q4): `show {action: "camera",
  note | savedView ("start" = the start view) | move {closer, turn, tilt, orbit, pan}}` (pure `relativeView`), `show
  {action: "view"}` state list (a read) / name + save | delete, shading, grid, snap, layers {"<name>": false} hidden
  here — checked first, ONE Back. `game_setup {play_camera, openingView: "here"}` sets the start view from the person's
  view. Tags were 107b-props' (`tags.add` / `tags.remove`). LISTING TRAP: the diet splits sentences at ". " + a capital
  or quote, so a clause added inside update_objects' property-path sentence must join it with "; " or the path
  sentence is dropped from the listing. Suites: vitest `small107b`, `small107bObjects`, `small107bView`; e2e
  `connector-small-107b` (two tabs, drawing paused).
- **107b R1 (107b-perf) — PERFORMANCE BY TOOL.** Connector `run {record}` = the PERSON tool `perf_recording`
  (`ai/perfRecordTool.js`, re-exported from `uiStateTool.js` so it rides that lazy chunk: the base already built 901 of
  `MAX_BUILD_FILES` 900; the pure half is `ai/perfRecordCore.js`): `start {mode detailed (default, 1-60 s, default 10) |
  light, name, wait (seconds, at most 30)}` · `stop` · `status` · `list` (Profiler rows + `.tpprof` Library files) ·
  `read {recording}` · `compare {a, b}` (default the newest two, a = older) · `rename` · `keep`. A RECORDING IS A FACT
  ABOUT ONE DEVICE: the tool reaches `perf/recorder.js` and the IndexedDB rows only, never `liveSink` / `liveWire` /
  `watchPeer` (a unit test strips comments and greps the module), and nothing it does is sent. No new first-use kind:
  start shows a line with Stop (`perf-record-line`, dismissed by a `perfState` subscription however the recording ends),
  and start is REFUSED while the person's own recording runs; stop answers `startedBy: you | person`. Reads (personToolReads)
  = status / list / read / compare. `read` in words: fps + frame time judged by the limits of the device it was RECORDED
  on (`profileOfMeta`: xr / headset UA = vr, phone UA = phone, else desktop; `budgetFor('frameP95')`), stalls (frames
  over 100 ms, the worst three with when and `during`, filtered to a safe token), and from a detailed recording the
  slowest objects, materials, shadow casters, transparent overdraw, CPU phases (profilerModel `rankings` /
  `selectionDetails`); notes are COUNTED, never quoted (they are the person's text). `keep` = `addItemFromBytes` of the
  encoded `.tpprof` at the Library root with `share: 'no'` (the `always` sweep never shares it); the Explorer gained the
  `perf` kind (`EXTENSIONS.perf = ['tpprof']`, gauge icon, "Performance recordings"), and opening one decodes it into the
  Profiler. `set_quality` gained `low`, `hold` (`pinQuality`, the chip) and `full` (`keepFullQuality`, this page
  session), all behind the same `gateDevice` Allow / Keep card with Undo; `restore` undoes them through the new
  `unpinQuality` / `endKeepFullQuality`. `status.sceneBudget` gained `fps`, `memory {jsHeapMB, geometries}` and `stalls
  {slowFrames, of, overMs, longTasksPerMin, longestTaskMs}` (only when non-empty; `slowFrameCount()` reads the module
  ring because the report's `frames` parameter shadows it). Suites: vitest `perf107b`, `perfQuality107b`; e2e
  `connector-perf-107b` (one page; THE PROOF ROW: two named recordings survive a reload and compare).
- **107b F1 (107b-files) — FILES ROUND 2 BY TOOL.** Actions on the person tools and on `prefab`, no new tool, no wire
  message, no save-format change, no new first-use kind. `show {action: "preview", path | id, state: next | previous}`
  (showMore.js, rides the PANEL kind) goes through the Preview WINDOW's own `show(entry)` / `step(delta)` via
  `fileWindows.requestPreview` (a request names its window; a window mounting after the request still takes it once,
  `n`), so the walk is `previewSiblings` in the Explorer's order and clamps; the Explorer lands on the file's folder
  first; never pins the Preview tab (a window of its own when none is open); refused while an image edit is unsaved.
  `files {action: "find"}` = the Code tab's Find in files (`findSources` + `codeFind`: open tabs' unsaved text first,
  every code node, the Library's .js, module sources with `match: ["modules"]`), a READ; a regex with a nested repeat
  is refused (`filesCore.findQueryProblem`: it runs in the person's tab). `files {action: "save"}` = the person's own
  Ctrl+S (`saveCodeTab`) on their dirty tabs; stale / read-only / unparsable tabs stay unsaved with the reason.
  `files {action: "replace", object, path | id | asset, fix}` = the Inspector's Replace model (`replaceModelFromFile`:
  same uuid, one `modelreplace` entry; sanity fixes applied unless `fix: false`); `pack:` on a pack piece or a
  placeholder = the dialog's card (`replaceWithPackItem`); a placeholder with a Library model = a NEW object (said).
  THE UNDO TRAP: the connector's person tools are `extraTools` in agentCore — no history batch, no action-log observer
  — so a person-tool scene entry read as "the person at this tab changed it" and blocked undo_last of the call before;
  `personToolEdits(name, args)` (personToolNames.js, today only files replace) makes tpAgent run such a call in a batch
  under `executeAiTool` (person: true). `scene {versions | label | pin | restore | rename | duplicate}` (sceneTool.js;
  pure rows `filesCore.sceneVersionRows` / `resolveVersionId`): saved versions (manifest: labels + pins replicate) AND
  this device's checkpoints (`checkpoint:<id>`); label with no version = Save version... on the open scene; RESTORE
  always asks the person; alone it is the hand's restore, with others in the scene it is the room PROPOSAL
  (`requestLoadPayload`; a saved version's pointer moves in `afterApply`) — MEASURED: a local version load with a peer
  in the same room does not hold, the travel's re-sync brings the peer's live objects back. Viewers and guests are
  refused (the switch rule). rename = files' scene rename (Travel nodes follow); duplicate = `duplicateScene` (not
  opened). `prefab {mode: list | tags | move | rename | update}` (worldTools.js): the Prefabs view's writers, local;
  update from objects gives the person the toast Undo (a library edit, never history), `instances: update | reset` is
  the one scene edit. Suites: vitest `files107b`; e2e `connector-files-107b` (two tabs, drawing paused; THE PROOF ROW:
  a restore with B connected is the proposal on both and applies when B accepts).
- **108 U1 (108-tree) — THE INTERFACE AS A READ-ONLY TREE; point_at.** `ai/uiTreeCore.js` (PURE leaf over panelsCore:
  roles, names, state words, `isSecret` -> value "(hidden)", `refusedText` / `refusedEl` = show's exact names PLUS the
  ways to a refused surface ("Sign in to connect", "Settings ▸ AI", app ids like `connect-claude-*` / `settings-*`;
  `profiler-settings` stays), `data: true` on rows / list lines / model rows / typed values, `stableId` (an app id kept as
  `<panel>#<id>`, else `<panel>.<hash of role, name, nth>`), `capNodes` (200, then `more: n`), `outlineOf` (12 per panel),
  `diffNodes` + `TreeTokens` for `since`, `ringRect` / `shownIn`) + `ai/uiTree.js` (the DOM half; it rides the uiStateTool
  chunk through a re-export, NO lazy file of its own). WHERE IT READS: only `ROOTS` (one selector list per registry panel);
  toasts (every consent card), modals and the top bar are never under a root, and inside one a dialog, toast, hidden or
  refused subtree is skipped WHOLE (a refused container's id takes its children). Flow / Shader editors answer graph nodes
  and the Timeline tracks as model rows (`<panel>@<model id>`); any other canvas is "drawn, not readable"; a code editor's
  text is never read (files {read}). point_at: only ids a read on THIS page issued (a made-up id is refused), re-checked
  at point time; no press, focus or scroll (a scrolled-out control answers `scrolledOut`); an open panel not in front is
  brought forward (focus restored); refused under a modal (`aria-modal`; the render-paused overlay excepted); the ring is a
  `pointer-events: none` DOM overlay at `--z-chrome-top` (under popovers, modals and toasts), outside the 3D canvas, so no
  recording or export holds it. GRANTS (claude:9 ruling 29 Nov): reads go under `READ_KIND = 'read'` through
  `setReadGate`; point_at asks nothing and refuses through `setPointGate` when the app's Guide marks switch is off (both
  wired by 108-grants-read, below). Listed as person tools `ui_tree` / `point_at` (`ai/uiTreeTools.js`, the connector's
  `run {tree, point}`). Trap: a free-space rule hides a sidebar column while the dock is open, so a sidebar panel reads empty (nothing
  drawn) — honest, but a suite must close the dock first. Suites: unit `uiTree108`, e2e `connector-ui-tree-108`.
- **108 (108-grants-read) — CONSENT FOR THE TREE AND THE GUIDE MARKS** (claude:9 ruling 29 Nov, `RULING-108-grants`).
  ONE new first-use kind `read` ("see the names and values of controls in your open panels"; `showGrants.GRANT_KINDS`,
  `showCore.KIND_WORDS`, Privacy row "See the controls in my open panels"): `showTool.gateReadKind` asks it on its OWN
  question (Always / This time / No per app, Always only for a named app), never in show's combined question, so an older
  "Allow everything" (`{app: kind[]}` bytes saved on 1.87.0) never covers it; the old `show:allow:<kind>` migration is
  limited to panel / camera / code (`OLD_KINDS`), so no planted key can grant a later kind. A read moves nothing: no
  pacing, no busy-hands refusal. Secret fields stay "(hidden)" whatever is granted (uiTreeCore). POINT = NO QUESTION:
  point_at's ring and 108-marks' guide marks obey the per-app GUIDE MARKS switch (`show:marks` = {app: {seen, off}},
  `marksEnabled` / `setMarksEnabled` / `marksApps`; ON by default; NOT a grant, so no answer, Allow everything or Revoke
  all touches it; Settings > Privacy section "Guide marks", Claude always listed, then every app that drew here).
  `showTool.marksGate(by, phase)` = the refusal when off, else null; with phase 'draw' (every check passed, a ring or marks
  about to be drawn) the app's FIRST time on this device shows the one-time toast "<app> can draw guide marks. Turn off
  in Settings ▸ Privacy." (`firstMarks`), so a refused call (a made-up id) never spends it. `uiTree.controlResolver` =
  the only way a guide mark anchors on a control (an id a read on this page issued, still in its panel, not under a
  dialog or the refused set); `uiTreeDebug().element(id)` for suites. personTools registers
  both gates (`setReadGate(gateReadKind)`, `setPointGate(marksGate)`) on every ui_tree / point_at call, so a suite's
  `uiTreeResetForTest` cannot leave a real call ungated. ui_tree is a read (`personToolReads`; a look-only connection may
  read once the person allowed it); point_at needs the edit scope like show's marks. Suites: vitest `grantsRead108`; e2e
  `connector-grants-read-108` (one page, drawing paused: the 1.87.0-grant proof row, Privacy rows, the toast once, the
  switch).
  108-marks on top: `showTool.MARKS_ENABLED(app)` (= `marksEnabled`) replaced the test-only `MARKS_KIND = 'panel'` gate,
  so guide_marks asks nothing (busy hands + the 12-a-minute pacing kept, `gateShowKind` back to its 1.87.0 shape); a
  `control` anchor installs `uiTree.controlResolver` (only ids a ui_tree read on this page issued, still in their panel,
  not under a dialog or the refused set) before `normalizeMarks`, and `marksGate(by, 'draw')` spends the toast only once
  every check passed.
- **110 data-eyes (110-data-eyes) — AI EYES, DATA FIRST.** No new tool name, message, history kind or build file;
  the AI checks its work in NUMBERS and takes a picture only when the look matters. ONE SHARED FILE,
  `src/lib/agent/narrowAnswer.js` (pure, imports nothing; every 110 lane imports it): `narrowAnswer(rows, {from | next,
  limit, summary, item, items})` = `{count, summary, items (20, at most 100), more, next}` (`items: false` = the summary
  alone, the unfiltered question on a big thing), and the `changed` block: `changedFrom(before, after, {hints,
  otherwise})` from two snapshots, `changedBlock({objects, counts, bounds})` = a tool's OWN block, `mergeChanged(own,
  measured)` (the tool's counts and box win: edit_mesh counts faces, a snapshot counts triangles). Shape: `{say, objects
  [{uuid, name, what, bounds {before, after}, size, position, turnedDeg, counts, color, renamed, parent}] (10, then more),
  counts, bounds, added, removed, more}`; boxes are WORLD `{min, max}` in metres (list_scene's `[[min], [max]]` is read
  too); `what` is from `CHANGED_WHAT`.
  · **THE DISPATCHER MEASURES IT, not each tool** (`ai/changedProbe.js`; tools.js `runAiTool` wraps the switch, now
  `dispatchAiTool`): `beginChanged` snapshots every object the ARGUMENTS name (any string that is a uuid or an exact
  name, depth 5) and the scene's uuid set; `endChanged` reads them again plus the new trees (one row per new root), the
  gone trees (read off the detached object: its last world matrix stands) and the objects the ANSWER names. A snapshot is
  world pose, world box and a SUM over the vertex positions (+ the index order), so a moved vertex with the same counts
  and box is still "reshaped"; over 200k vertices or past 64 objects it falls back to the cached box and the geometry's
  version. `NO_CHANGED` = the read tools (a unit test holds it to agentCore's READ_ONLY_TOOLS). TRAPS: (1) an object
  under a running flow is read at its AUTHORED pose (`animatedBaseOf`, list_scene's rule), or every call "moved" a
  spinner; (2) `group.updateMatrixWorld()` first: an object deleted before it was ever drawn has a stale world matrix;
  (3) `updated: [{uuid, ok}]` with no visible difference is "edited" (`otherwise`), never silence; (4) a failed call gets
  a block only when something DID change; a question (`needsConfirm`) gets none; (5) the probe is in try / catch on both
  sides: it never costs a call its answer. `undo_last {preview}` carries `changed {preview: true, say: "if undone: …"}`
  from the kept sides of that caller's last 32 calls (matched to `wouldUndo` by tool name, newest first; left out when
  they do not line up); a real undo forgets what it took back.
  · **`probe {relate}` / `{measure}`** (`ai/relateCore.js`, pure three; probeTools hands it the group and the ground).
  A thing = a uuid or name, a point, a NAMED POINT `"uuid:top"` / `"uuid:bottom-front-left"` (center, top, bottom, front,
  back, left, right, origin), or `"ground"` (relate's last only). An object stands for its BOX: its own turned box for
  the words and `gapInB`, its world box for `gap`; a round primitive (Cylinder, Cone, Capsule, Sphere, Torus, Circle,
  Ring, still unedited) is read by its true outline, or a lamp beside a turned wall reads as overlapping by its box
  corner. Overlap is the separating axis test on the turned boxes (world boxes of a turned wall and a lamp beside it DO
  overlap). Front = own +Z, right = own +X ("your right as you face its front", edit_mesh's DIRECTION_WORDS), top = the
  own axis nearest to up; `side` names the own axis so a model facing another way can still be read. Up / on / under are
  the WORLD's. More than two things = each against the LAST plus the row they make (straight, even, spacing, angleToB,
  sameGap), in the narrow shape. `measure`: two = distance / delta / pitch / yaw (two objects: gap, clearance, turnDeg),
  three = the angle at the middle one, one object = its size and named points.
  · **`edit_mesh {summary: true}`** (`ai/meshFactsCore.js`, pure, over faceEdit's `facePartitionOf`): the narrow shape
  with NO items: counts, quads / triangles / n-gons, size, area, faces by direction, CLOSED edge loops and face rings as
  named sets (where each lies), open borders, LOOSE vertices (a border vertex inside another border edge: the face beside
  it was not cut), sharp edges, pieces, symmetry (vertices AND face centres: a box without its top is not symmetric top
  to bottom), parts by slot name, shading, primitive or hand-edited. An edge is a border of a FACE, never a diagonal.
  The hook in `editMeshTool` is three lines on purpose (110-mesh-words rewrote that function).
  · **PICTURE FALLBACKS** `screenshot {shading: "wireframe", projection: "ortho", dims, selection, only}`
  (`screenshotCore.planExtras` + screenshot.js): wireframe = `scene.overrideMaterial` for the one frame (the viewMode
  rule; the shadow catcher hidden); ortho = an OrthographicCamera at the same pose, as wide at the target as the lens was;
  dims / selection are drawn on the finished 2D canvas AND answered (`lastShot.dims`, `.selection`); selection = this
  tab's `selectedObjects` + what other people hold (`lockedObjects`) + the Edit Mesh pick overlays (`hideHelpers {keep}`);
  only = `isolate()` hides the rest of objectsGroup for the frame. TWO callers pass the options: the connector's
  `dispatcher.js` (its own schema) and the agent package's `mcpServer.js`. `create_objects {kind: "measurement",
  points}` = the Measure tool's own kept item (`measureItems.createMeasurement`, lazy like decals).
  · **THE LISTING**: +594 B for all of it (allowance 600): the listed fields carry NO text, the full description does
  (what_can_you_do). The line "Take a screenshot after each change" is off every edit tool (110-listing-diet's change,
  carried verbatim) and the one data-first line on `screenshot` names `changed`. Suites: vitest `narrowAnswer110`,
  `changedProbe110`, `probeRelate110`, `meshFacts110`, `shotFallbacks110`; e2e `agent-data-eyes-110` (the scout's
  requests 3, 4, 7 and "10 cm taller" through the agent package, each question one data call).
- **110 (list-scene-repeat, GAP 5) — A RE-READ OF THE SCENE COSTS WHAT CHANGED** (`ai/sceneSince.js`, a leaf; tools.js
  `list_scene` + `runAiTool`). Local agents re-call list_scene after every step, after a context compaction and
  sometimes in a loop. The plain answer carries `since` (a token per caller =
  `opts.owner ?? opts.by`, the last 3 reads kept; an unchanged scene keeps its token); `list_scene {since}` answers
  `{added, changed, removed [{uuid, name}], count, since}` (added / changed rows whole, as the plain read writes them,
  read uncapped up to `SINCE_CAP` 2000) or `{unchanged: 'nothing changed since that read', since, count}`. A forgotten or
  another caller's token answers the WHOLE scene with a `note`, never an error; since + a filter or a page is an error.
  The dispatcher notes an identical list_scene whose answer is identical (`repeat: 'same answer as your identical read N
  calls ago: ...'`, N counts this caller's tool calls); it never refuses one. AI: existing tool, new field (tier free).
  Listing +98 B. Suites: vitest `sceneSince`; e2e `agent-list-since` (through the agent package).
- **110 (110-settings-ask) — THIS DEVICE'S PREFERENCES, ASK ONCE PER APP** (owner's AI tiers, 1 Dec; claude:9 reads
  the diff). `show {action: "preference", name, value}` (existing tool, new action + field `value`; the connector, the
  in-app assistant the same): no name (or a group: quality | controls | gizmo | layout) LISTS the rows as a narrow answer
  (`{count, summary, items, more}`, at most 20 rows; values only once the person has answered for this app), a name
  reads one, name + value changes one. THE ALLOW-LIST IS DATA: `ai/prefsCore.js` `PREFS` (a pure leaf, 20 rows: quality;
  13 controls rows of Settings > Controls / Input; gizmo_style, gizmo_size; 4 layout rows of Settings > Interface) and
  `ai/prefsTool.js` `PREF_BINDINGS` (each row's own store, written by hand; a unit test keeps the two lists equal).
  Nothing else is reachable: a name outside the list is refused with the names, and `neverSurface` refuses privacy,
  safety, consent and permission answers, sign-in, account, AI keys, connection and connected apps, sharing, publishing
  and payment BY NAME with `never: true` and no question. The Settings dialog is never opened or read (ui_tree's refusal
  stays). THE ASK IS IN ONE PLACE: `showTool.gatePrefsKind` (kind `prefs`, `showCore.KIND_WORDS`, `GRANT_KINDS` last):
  its OWN question per app (Always / This time / No; Always only for a named app; the card names the first change), never
  show's combined question, never covered by an older "Allow everything" (same rule as 108's `read`); a No stays a No for
  the session; 10 applied changes a minute for all rows together (`PREFS_PER_MINUTE`); busy hands refuse. Each applied
  change answers with `changed` (`preferences: [{name, before, after}]`, no objects) and leaves show's line with Back
  (`show {back}` undoes it too). `set_quality` (set_look {quality}) asks the SAME question through `lookTools.gateQuality`
  and has no Allow / Keep card of its own any more (its notice with Undo and `restore` stay; an agent's own page applies
  as before: it is its own device); `confirmGate.gateDevice` is REMOVED (settings-ask-fix deleted it). Settings >
  Privacy: the switch "Change
  this device's preferences" (`#show-allow-prefs`, Claude's Always) and a Revoke row for any other app or a This time.
  Listing: the show brief gained one clause and set_quality's texts got shorter (127,171 -> 127,057 bytes); no new
  build file (prefsCore / prefsTool ride show's chunk). Suites: vitest `prefs110` (+ `perfQuality107b`, `lookTools85`,
  `uiState107`, `showScene`); e2e `connector-prefs-110` (two apps on the fake relay, the calls resolved through the
  agent package's connector listing), `connector-perf-107b` row 7 and `agent-diorama2` row 10 on the one question. The
  allow-list `prefsCore.PREFS` is
  FROZEN at 20 names by `prefs110.test.js`: a new row needs claude:9's read.
- **114 (114-allow-all) — "ALLOW EVERYTHING": ONE QUESTION FOR THE ASK-ONCE ROWS AND SHOW'S KINDS** (owner 4 Dec, Q1;
  behind the flag `ai-allow-all`, OFF by default: localStorage `flag:ai-allow-all` = `on`; off = "all" is no preference).
  `show {action: "preference", name: "all"}` asks ONE question (`allowAll.js` leaf + `showTool.allowAllAction`) on a
  CARD OF ITS OWN (`AllowAllCard.svelte` beside `<Toasts />` in Menu.svelte; store `appStore.allowAllCard`, so boot pays a
  store only): NOT a toast, because "Toasts in drawer only" and an open drawer hide toasts. `personAsk` grew a `present`
  option (the card instead of the toast; it returns what takes the card down at the press or at the end of life). The
  card is `data-tree-skip` (an agent never reads or presses a consent question). Buttons This session / Always / No;
  Always only for a named app (an "an AI app" gets none and a stored one does not count). The grant is the `all` kind of
  showGrants (This session = this page's answers, ENDED when the connector leaves connected/reconnecting; Always = this
  app on this device), listed in Settings ▸ Privacy as "<app>: preferences and screen without asking" with Revoke
  (AssistantViewSettings: Claude's `all` Always is a row, not hidden behind a switch). COVERS: show's panel / camera /
  code (`allowed()`), and the ask-once rows of prefsCore.PREFS (`askOnceRows`: a row with no `tier` is ask-once) by NAME
  (`gatePrefsKind(..., row)`; set_quality passes `quality`). NEVER: never rows, prepare rows, the pace preset and camera
  speed, and the kinds with a question of their own (undo, play, press, read, assistant; 113's dialog / chat / lock).
  Q1's words are ONE table, `showCore.ALLOW_ALL_WORDS` (re-exported by allowAll and showGrants so Settings reads it
  through the grants chunk, no new build file). Q1's two open points are `ALLOW_ALL_OPEN` (owner's
  answers, 5 Dec): `laterRowsAskOnce` (an Always keeps the rows it covered, `show:all-rows`; a later row asks once) and
  `overridesEarlierNo` (`saidNo()`: the grant overturns an earlier No for what it covers). After a No the app is not
  asked again this page (`onAnswer` records it at the press); a confirm re-call without the name still reads its own
  question (`allAskIds`). Listing: show's preference text got shorter (114,988 -> 114,965 bytes; see FOLLOW-UP below).
  Suites: vitest `allowAll114` (+ `uiState107` pins the new kind); e2e `connector-allow-all-114` (the owner's case through
  the agent package's listing on the fake relay, the card with toasts in the drawer, Settings Revoke, a second app's No,
  the disconnect); agent `catalog.test` 114 rows.
  REVIEW FIXES (6 Dec, same PR): (1) AN APP WITH NO NAME OF ITS OWN HAS ITS ANSWERS PER CONNECTION: every unnamed app
  shows the same name, so `answerKey(kind, by, owner)` adds the call's owner for it (This time / This session / No of
  every showTool kind); Settings lists the shown name once (`grantsList` folds the rows) and Revoke takes all of them.
  (2) ONE CARD AT A TIME: while a card is up another asker gets `busy` ("another question open", retryAfter 10); the same
  asker gets its own question back; a card is never replaced in place. (3) A COVERED SETTINGS SWITCH ENDS IT:
  `showGrants.revokeGrant` of panel / camera / code / prefs also takes `all` back for that app
  (`ALL_COVERED_KINDS`), and those four switches read On while `all` is held (`heldByAll`, flag on only). (4) THE
  ANSWER IS WRITTEN AT THE PRESS (`onAnswer`), not when the app reads it: Settings lists it at once, a Revoke before
  the read holds (the read then says `allowed: false, status: "ended"`), a disconnect takes an open card down
  (`personAsk.withdrawPersonQuestion`), and a press counts only inside the question's life (`answer()` checks it).
  Suite vitest `allowAll114Review`; e2e sections 6 and 8.
  FOLLOW-UP (857-followup, 6 Dec): (a) THE OTHER PERSON-QUESTIONS ARE PER CONNECTION TOO for an app with no name of
  its own: undo_last {press} (`historyTool.answerKey(by, owner)`), play_mode / press_game (`playTool.answerKey(kind,
  by, owner)`), assistant_task's session No (`handover.js`: the key adds the asker; its one-card slot `openAsk` stays
  per shown name) and the look kinds' This session (`showGrants.sessionAllowed / allowForSession(kind, app,
  connection)`, `confirmGate` passes the call's owner). A named app is one app on every connection, as before; the
  key's third part is the connection, which `grantsList` folds and `revokeGrant` takes back. A NEW per-app page
  answer follows this shape. (b) THE LISTING DOES NOT NAME `name all` (the flag is off as shipped and is a device's
  own): the preference LIST's note names it while the flag is on (`prefsTool` ctx `listMore`, showTool
  `ALL_LIST_NOTE`); listing 114,965 -> 114,917 bytes. Suites: vitest `perConnection857`, rows in `play107b`,
  `handover108`, `grants107b`, `allowAll114`; agent `catalog.test` 114 row; e2e section 1 and 3.
- **settings-map-114 (trust-duration) — TRUST PER AGENT / PER INVITE, WITH A DURATION** (target 1.96; the security design
  the "allow all" flag waits for; `ai-allow-all` is untouched and stays off). An invited agent's scene-wide question
  (`agentconfirmreq`) can be answered yes by the HOST'S TAB with no card, for a while. **Levels:** ask (default and
  fallback) · kind (one look kind: sky, light, post, bake, preset) · all (`TRUST_ALL_TOOLS`: the look tools +
  `create_shader`, `edit_shader`, `shader_code`, `update_objects`' scene row). **Durations:** task (ends 2 min after
  the agent's last question, 15 min after the press, on the host's Stop / Stop all, or when it leaves; the agent's own
  "done" is not read) · hour (wall AND monotonic clock; a wall clock that goes backwards ends it) · session. **Scope:**
  per agent (the peer id the host's connection gives the message) or per invite (`inviteStore.inviteIdOf(from)`, the
  host's admission record; no task duration; a dead invite covers nothing). A per-agent grant, while it stands, is the
  answer for that agent; when it ends (time, Stop, Revoke) the agent is PINNED at ask until it leaves, the host grants
  it again, or the host grants its invite from that agent's own row. **Never covered:** `undo_last` (undo, plans, mass
  delete), the relay question, the Chat question, a reference image's picture, any tool outside the table.
  - **The policy** is `src/lib/agent/trustCore.js` (pure: `createTrust(facts)`, `grantEnded`, `grantCovers`; fail
    closed on a missing record / invite id / unknown tool, level or duration / non-finite time). **The gate** is
    `confirmGate.js` `handleConfirmRelay`: `trust.allows(from, data.tool)` after the relay / Chat / reference branches,
    host's tab only (`sessionHost === null`, `isAgentPeer(from)`). The request carries no trust field and
    `wireValidate` (strict rows `agentconfirmreq` / `agentconfirmans`) drops one that does; the answer's `grant` is
    words for the agent's reply only (`allowedFor` "this task" / "1 hour" / "this session"). The book is page memory:
    a reload of the host's tab is ask for everyone. Expiry runs in `sweep()` on every read and on a 5 s timer.
  - **What the host sees:** the card for an agent's look question gains This task / 1 hour beside This session (the
    wide level and the invite scope are never on a card). AI window > Activity (`ChatActivity.svelte`), host only: each
    agent's row says what stands with the time left, `Allow…` (what / how long / this agent or every agent on its
    invite), Revoke (at once; also drops the card's This session answers), and a Trust log (cap 50, this page). Stop
    ends task grants (`agentChat.haltAgent` -> `trustStopped`); Settings > Privacy Revoke all ends all of it. The block
    is `data-tree-skip`: consent is in the Never tier, no agent reads or presses it.
  - **Known limit (unchanged model):** the gate applies in the asker's tab after the host's yes; the host decides
    answers, it does not filter an edit-role peer's scene ops.
  - Tests: `tests/unit/trustDuration.test.js` (policy: expiry, clocks, revoke, per-agent vs per-invite, pins, fail
    closed), `tests/unit/trustDurationGate.test.js` (gate + wire rows), `tests/e2e/trust-duration-114.test.cjs` (a real
    `tools/agent` bridge from an invite link; the clocks are the unit rows', the e2e waits for none).
- **110 data-eyes-2 (110-data-eyes-2) — THE FOLLOW-UP ROWS: AROUND AN OBJECT, THE LAST EDIT, THE FRAME IN WORDS.** No
  new tool name, message, history kind or build file; listing -2 B (it may add none).
  · `list_scene {near: {object, radius (default 0.5), by}}`: what is around an OBJECT (uuid or exact name), by the GAP
  between world boxes (`by` defaults to `touches` here; origin / inside keep their meaning); the object itself, its
  parts and its parents are left out, and every row carries `gap` (m). `sceneFilter` takes the RESOLVED box
  (`near.box` + `near.self`; tools.js `nearObject` resolves it) so the predicate stays pure. A `near` that is neither
  form is refused now (it used to be ignored silently).
  · `screenshot {compare: "undo"}`: the newest call any AI made in this tab that undo_last would take back
  (`changedProbe.lastChange`, the kept `changed` snapshots, newest by `at`; an undo forgets it), each changed object's
  world box BEFORE dashed amber and NOW green, framed on them (view focus, margin 1.6) unless a subject is given;
  `lastShot.compare` answers the boxes. Handed in by tpAgent (the uvPicture way), so screenshot.js imports nothing new (a dynamic import split a chunk: +1 file).
  · `screenshot {words: true}`: NO PICTURE leaves the tab (connector dispatcher and the bridge's mcpServer return text
  only): `words.rows` = name, uuid, share %, where (`frameSpot`: top left … centre), distance, biggest first, 12 max.
  The frame is still rendered (the camera plan is shared); only the bytes stay home.
  · edit_mesh `ops: []` previews are NARROW (claude:9, one lane owns the shape): `faces` / `vertices` are each a
  `narrowAnswer` (count, summary, 20 items, limit up to 100, from; next / more) — faces summary = triangles, `facing`
  per axis direction, the box of the centres, `slots` on a slot list; vertices summary = the box. `PREVIEW_MAX` and
  `truncated` are gone. `from` / `limit` are the same two fields 110-mesh-words lists (identical lines, so the union
  lists them once); its `picked` summary rides beside.
  · The local bridge's INSTRUCTIONS stop saying "use screenshot to look at the result": check an edit by the answer's
  changed block, a picture when the look matters. Suites: vitest `dataEyes2110`; e2e `agent-data-eyes-2-110`.
  · data-eyes-2 CHANGED AN EXISTING ANSWER: edit_mesh preview `faces` / `vertices` are `{items, count, ...}` objects now
  (not arrays); a caller that read the arrays breaks. INT MERGE RULE (3c282ae11): `mergeChanged` keeps a tool's own
  `changed` record that is not an object list (duplicate {array}: `array`, `copiesDrawn`) beside the dispatcher's
  measured block. #808 + claude:9: `status()` carries `dataNote` when a person's selection or ping names an object, as
  where_are_users does.
- **110 scene-check (#786 + scene-check-2) — WHAT LOOKS WRONG, WORST FIRST.** `check_shapes {rank, limit, from}`
  (connector `edit_shape {action: "check", rank}`): a pure sceneCheck core; findings floating / sunk / intersecting
  (mesh-confirmed) / off-scale, on WORLD AABBs (a turned object reads bigger; an open plane never confirms an overlap);
  one repair per thing per pass. scene-check-2: a `fix` per finding + `fixAll` (was `fix`), each ONE update_objects
  call. #811: no uuids = the whole scene, camera markers left out. Suite: e2e `agent-scene-check-110`.
- **110 defects (#811, AI tools).** Closed vector paths draw NO stroke by default; set_geometry takes fill / fill2 /
  stroke; boolean_objects on two vector shapes = a Shape op; create_flow_nodes takes an edges-only call;
  wait_for_edit ignores the agent's own last edit; a radians field past a full turn warns. Suite: e2e
  `agent-defects-110`.
- **108 V1 (108-uv) — UV EDITING BY TOOL.** Two set_look actions and a screenshot view; no new message, no new history
  kind, no save-format change, no new build file. `uv_islands` (read, `set_look {action: "uv_islands"}`) = one object's
  islands on a slot IN COUNTS AND BOUNDS, never the coordinates (pure `ai/uvToolsCore.js`, keyed in UV space at the UV
  editor's own 1e-5 weld, numbered by first triangle — stable across a commit because applyMeshGeo keeps the triangle
  order): per island triangles, bounds, centre, area, `mirrored`, `outside0to1`, `overlapsItself`; at most 20 a page
  (`more` / `nextFrom`); OVERLAP on a 256 x 256 raster over the UVs' view (a cell centre ON an edge counts for neither
  side, or two islands that only touch read as overlapping), not measured past 60k triangles; `cannotEdit` = uvEditable's
  reason. `transform_uv` (`set_look {action: "uv_transform"}`) = move / degrees / scale / flip / pivot for `faces` (set_uv's
  grammar), `islands` by number, or the whole slot, IN UV-VIEW NUMBERS (the description says the image on the faces goes
  the other way). It edits the TRIANGLE SOUP like set_uv {faces} (an indexed face's corners are shared with neighbours
  the pick does not include) and commits through `uvEditor.uvCommit` (one meshgeo message a 1.84 peer applies, one undo
  entry); `uvEditable` refuses a mesh too large to sync BEFORE anything is read or written. `screenshot {view: "uv",
  uuid, uv: {slot, show: texture | grid}}` = `lookTools.uvPicture`: the slot's image (paint canvas first, then the map's
  image; a cross-origin image falls back to the labelled grid A-H / 1-8 and says so) with each island filled in its own
  colour and its number, on a canvas OF ITS OWN — never the renderer, the tab or a panel; the answer is `uv` facts, no
  camera. CHUNK TRAP: `uvPicture` is HANDED to `takeScreenshot` by tpAgent (which holds lookTools through tools.js) —
  a dynamic import in screenshot.js split lookTools out of the 505 KB tool chunk (901 files), because chat attachments
  load screenshot.js without the tools. The agent package never falls back to the live canvas for view uv. Suites:
  vitest `uv108`; e2e `connector-uv-108` (A connector, B, OLD_APP_URL = a BUILT v1.84.0 peer; THE PROOF ROWS: a turned
  island has the same coordinates on B and on 1.84 and after A's reload; a 180k-triangle mesh is refused and unchanged;
  the picture is square at the asked size with none of a magenta sheet laid over the tab).
- **110 mesh-words (110-mesh-words) — EDGES, SELECTION BY WORDS, TRANSFORM, LOOPS AROUND.** No new tool name, message,
  history kind or build file: `edit_mesh` (`edit_shape {mesh}`) only. `select.mode: "edges"` is a third mode (a wrong
  mode is an ERROR now; "edges" used to be read as faces and a face bevel ran). An edge is its welded key pair
  (faceEdit `edgeKey`), numbered in order of first use over the partition's faces; a face's inner diagonals are not edges.
  PURE CORE `ai/meshWordsCore.js` (imports meshSelectCore + the narrow answer): `meshTopo` (faces / welded vertices /
  real edges and who touches whom, `faceEdges` in ring order), `parseSelectWords` + `pickByWords`, `describePick`,
  `parseTransform` / `transformPoints`. ONE ORDER, always: the filters AND together (indices, normal, box, slot, all,
  `world {box}`, `island`, `like`, `newLoop`), then `linked`, `loop` / `ring`, `border`, `grow`, `shrink`, `invert`.
  In edges mode `normal` / `slot` / `island` mean "the edges of those faces" and a box wants BOTH ends. `border` = the
  rim of the faces the pick covers (every edge picked); a pick that covers no face, or no pick at all, = the mesh's own
  open border; a direction word (`border: "top"`, and `loop` / `ring: "top"` in edges mode, the call the scout's AI
  made) = the rim of the faces facing that way. A face `loop` on a lone quad is ambiguous (two loops): one is taken and
  the answer says so; `loop: "x"` names the axis it goes around. An edge loop STOPS at a pole exactly like the
  session's (a 16-sided cylinder's rim breaks at every other vertex because the cap is kites): the rim is `border`.
  THE FINDING THE LANE RESTS ON: the kernel edge bevel (`bevelEdges`, one edge at a time, endpoints removed) does every
  OTHER edge of a connected run: 2 of a box top's 4, 8 of a rim's 16. `meshOps/chainBevel.js` `bevelEdgeChains` (lazy
  chunk, a soup + partition in and out, every face authored) plans each chain vertex once from its fan of faces: a
  side with one face gets the mitered corner inside it, a side with more slides along each unpicked edge, a chain end
  slides along the first and last unpicked edge (one face between takes the strip's whole end; more keep the vertex and
  a triangle closes it; none = the strip tapers). Lone edges still go to the kernel bevel FIRST (its commit derives the
  partition), then the chains. Branches (3+ picked edges at a vertex) and borders are counted and said. The profile is
  bevel.js's amount (profile x width at the middle) drawn as a quadratic that stays inside the corner: the sine bulge
  leaves it (profile 1, 8 segments stood 5 mm outside a 1 m box). THE PERSON'S edge Bevel had the every-other fault
  until #791 (1.92, below). `faceEdit.edgeOpOnObject` = bevel / dissolve / slide / extrude / subdivide / fill with
  no session (kernel ops through `objectKernelCommit`; the two soup cores through `commitMeshGeoTriple` with the before
  partition EXPLICIT). Edge `delete` in edit_mesh removes the WHOLE faces along the edges (since #791 the toolbox's
  Delete does too; before, it left half quads). LOOP CUT, scout defect 4 read: the toolbox's Loop cut slices each
  ring quad ACROSS the walk, so it never closed a loop around a box (#791 fixed it, below). `loop_cut {around: x|y|z}` /
  `{through: edge}` (`loopCutAlong`) cut ALONG the ring with the SAME kernel operator, handed each quad's SIDE edges,
  every quad counted from the same side (low end of the axis) so a placed cut meets itself; no select = the whole mesh.
  The new loops are kept for the call: `select {mode: "edges", newLoop: n}`. `transform` (every mode): scale, then
  rotate {axis, angle in DEGREES} about the pivot (centre of the picked vertices | origin | a point), then offset, then
  along the normals; positions only (`commitMeshGeoSnapshot`). CARRY is `{mode, tris | keys}` now: an op with no select
  goes on with the previous op's faces, edges or vertices when it fits that mode. ANSWERS: a preview with a wordy or
  edges select answers `picked` alone ({count, summary, items 20..100, more, next}, bounds local + world, area / length,
  `loops` with `closed`); an old-style select keeps its lists and gains `picked` without rows; every edit answers
  `changed` (objects, counts and WORLD bounds before / after). `agent/narrowAnswer.js` is data-eyes' file (mesh-words'
  stub was dropped). THE PERSON'S OWN PICK: `ui_state.editing {object, mode, tool (faces mode), picked, counts}` while
  a mesh is open in Edit Mesh (`geometryTools.meshEditingView`: the session's triangles / edge keys / vertex points
  turned into edit_mesh's own numbers, so the pick can be named in the next call; half a quad is not a face). It reads
  the stores through faceEdit's re-exports and the vertex session through the hooks meshEdit already registers
  (`faceEdit.vertexSessionPick`), and reaches ui_state by REGISTRATION (`uiStateCore.uiStateViews.editing`), not by
  import: a dynamic import of geometryTools or meshWordsCore from the lazy uiStateTool split chunks (+1 / +2 build
  files, measured), and a static import of geometryTools from personTools broke every unit suite that loads personTools
  without the scene mocks. Listing +587 B (allowance 600): the new fields carry no descriptions, the words live in the fine
  tool's text. Suites: vitest `meshChainBevel110` (8), `meshWords110` (22); e2e `agent-mesh-words-110` (the scout's
  requests 1, 6, 7 through the MCP bridge, one call each, read back on the host), `connector-ui-state` 2b (editing).
  · #783 (1.92): a `select.mode` that does not exist is an ERROR (it used to run "edges" on faces); an edge bevel of a
  connected run = `meshOps/chainBevel.js`.
  · #791 mesh-kernel-fixes: edit_mesh edge bevel / dissolve run the TOOLBOX'S OWN cores (`faceEdit.bevelEdgeRunsCore`,
  the kernel's `dissolveEdgeRegions`); the person's edge Delete removes whole faces (tests that asserted the half-quad
  delete changed: mesh-edge-vertex-ops 12 -> 8, kernel-ops-b edelete); the toolbox's Loop cut slices ALONG the ring and
  closes, or says why not. RULE: an AI mesh op and the toolbox op must produce the SAME mesh (suite
  `mesh-kernel-fixes-110` asserts it).
  · #830 SHEAR: `op: 'shear'` is in FACE_OPS and VERTEX_OPS (geometryTools.js) and in the toolbox (MeshEditPopup /
  MeshToolOptions: move axis, along axis, amount), in the GIZMO'S frame about the gizmo's point. The int merge declares
  `along` / `pivot` ONCE in the op schema (shear x transform: `along` = normals | x | y | z).
  · #811: edit_mesh `shading {smooth}` is NOT its own undo step (like the person's button). #806: edit_mesh inset no
  longer uses `faceEdit.insetDistanceToFraction` (it under-insets squares); bevel still does (open card).
- **110 mesh-session (#788) — EDIT_MESH IN THE PERSON'S OWN EDIT MESH.** `edit_mesh {session: open | keep | close}` +
  `select {picked: true}`. The connector's scene tools carry `personTab: true` (tpAgent optsFor -> agentRun ->
  executeAiTool); only edit_mesh reads it. `geometryTools.sessionRefusal` refuses, with nothing changed, in Play, in a
  headset, while watching someone's view, mid-drag, mid box-select, or with Edit Mesh open on another object. A session
  the AI closes gets its OWN agentLogSummary line, so undo_last owns the sealed Done step. 1.92 ships mesh-session
  WITHOUT mesh-session-2 (reverted, f254b183e): no ask on open, no undo_last refusal for a step that holds the person's
  own edits. Document neither as shipped; that lane comes back in a later release. Suite: e2e `agent-mesh-session-110`.
- **110 live-edits (110-live-edits) — THE SOFT MOVE AND THE EDIT THAT PLAYS OVER TIME.** No new tool name, message or
  history kind: `edit_mesh` gains `ops[].falloff` on `transform` and a top-level `play`. SOFT MOVE (`meshWordsCore`
  `parseFalloff`/`falloffWeight`/`softWeights`, pure): a radius in object-local metres or `{radius, curve, connected}`;
  the default curve is the person's own proportional edit's smoothstep (`proportional.falloffWeight`); straight-line
  distance through a grid of the picked vertices (cell = radius), `connected` = Dijkstra along the REAL edges (a quad's
  diagonal is not one, so a grid's diagonal neighbour is two edges away). The soft vertices turn about the PICK's pivot
  and go `w` of the way (a lerp of the full transform); the op answers `soft: n`. PLAY (`src/lib/ai/editPlayer.js`):
  the ops run exactly as before, so the REAL mesh is the end shape at once (saved, synced, undone); a played call opens
  its own history batch when none is open (label `AI: edit_mesh (played)`; the agent paths already batch per call) and
  a wire batch (one envelope). The tab then SHOWS the motion: a frame (positions + normals) before the first op and
  after each op, and a scene `onBeforeRender`/`onAfterRender` pair (chained like lod.js) that swaps a tween geometry in
  ONLY while the renderer draws, so a save, a raycast, a peer or an undo mid-play see the real mesh. A swap of the real
  geometry (undo, a peer, another edit) ends the play on the next tick. Frames whose vertex count is not the end
  shape's cannot tween: the play starts at the last such frame (an extrude shows at once, the moves after it play). An
  INDEXED primitive's start frame is read through `toNonIndexed` (its first edit turns it into a soup in that order).
  The timeline is pure (`playTimeline`/`advancePlay`/`controlPlayState`/`frameOf`, eased per step); words `pause resume
  slower faster step skip replay stop` (speed x0.125..x8). The person's bar `#edit-play-bar` (Pause/Play, Slower,
  Faster, Step, Skip; `#edit-play-<word>`) is plain DOM on the guideMarks chip tokens. THE PLAY IS THE TAB'S THAT RUNS THE
  CALL: the connector runs in the person's tab (they see it); the local agent package runs in its own page and the
  answer says `play.where` (peers get the end shape; peers watching a play = a card, it would need a presentational
  wire item). Suites: unit `liveEdits110`, e2e `agent-live-edits-110`.
  · live-edits-fix LIMITS: 4 plays at once, 200,000 vertices, 32 kept frames; it jumps to the end when the tab is
  hidden or quality sheds; a resting play ends after 5 min; the bar's buttons are 44 px on touch.
  · `src/lib/captureHold.js` (a LEAF, no imports): `withCleanView` (scene thumbnail), the AI screenshot (plain and
  post-effects paths) and `cloudApi.captureThumbnail` (room heartbeats + publish) HOLD it around their synchronous
  render; editPlayer's onBeforeRender skips the tween swap while held, so a capture mid-play draws the real mesh = the
  end shape. Share-a-moment still records what the person saw. A NEW capture path must take the hold.
- **107b-int-1 (1.87.0) — THE WAVE'S UNION RULES.** (1) `tests/e2e/helpers.cjs` `launch()` appends
  `E2E_CHROMIUM_EXTRA_ARGS` (space-separated): a HOST's own Chromium switches, set in that machine's lane env (the Mac's
  `--disable-features=WebRtcHideLocalIpsWithMdns`: two headless pages there meet only over host candidates); never in app
  code, never in a suite. Every `--disable-features=` (the suite's and the host's) is FOLDED into one switch, because
  Chromium keeps only the last one and Playwright emits its own. (2) `LISTING_BUDGET` 125 KB, raised ONCE for roadmap 107
  part 2; the part-2 ceiling is 135 KB / 55k measured tokens (`tests/agent-eval/tokens.mjs`): past it, a third tier as
  its own lane, never another raise. (3) `tests/unit/propPathsRefusedWalk.test.js` walks EVERY path of the property-path
  table on real targets and pins the area ids: a new area under `propPaths/areas/` must be added there, and a field
  naming the refused set (settings, account, consent, publishing, connected apps, payment) must be `readOnly` and pinned
  (today only `play.moments`). (4) A consent KIND added later is never covered by an older combined grant: `show:grants`
  stores the kinds an answer named (`{app: kind[]}`), so `undo` (107b H1) is asked once even after a 1.86.0 "Allow
  everything" (`history107b` row with the bytes 1.86.0 writes). Agent contract 1.16.0. (5) ONE HISTORY KIND, ONE HANDLER:
  `registerHistoryKind` keeps the last registration, so two lanes naming one kind silently swap undo behaviour by load
  order (107b-scene's path writes are `scenepaths`, history's hand edits keep `scenephysics`). (6) THE BOOT: an
  agent-only helper goes in its lazy caller, never in a boot module beside its store (`writeClip` in timelineRun,
  `setScenePhysicsKeys` in sceneSetupHistory), and `agentLogSummary.js` must never be re-exported from `agentLogCore.js`
  (agentLog.js puts the core on both boots; the summarizer is the recorder's, ~3.7 KB gz). (7) EXPORT FILES: a new
  lazy module joins its parent's chunk (a static import inside it, or a re-export from the ONE lazy entry the caller
  already imports) unless it is big enough to earn a file; 1.87.0 sits at 899 of 900.
- **107b-int-2 (1.88.0) — WAVE 2'S UNION RULES.** (1) A PERSON TOOL'S ANSWER SAYS WHO STARTED THE STATE: `play_mode`
  status / stop answer `startedBy` (the app's name, or `'person'` for a Play pressed by hand), and an agent stops a
  person's Play only when asked (claude:9 Q7; the description and its listing brief say so). (2) A FAN-OUT WRITE COUNTS
  WHAT IT TOUCHED: `set_material {from}` answers `objectsChanged` (this object + the duplicates sharing its material +
  linked slot holders) and says "N objects changed in all." (faces Q1/Q2 ruling). (3) EXPORT FILES STAY AT 900 WITHOUT A
  RAISE: two lazy leaves used together go in ONE codeSplitting group below every boot group (`node-editor-tools` =
  graphLayout + convertToCode, priority 50, `includeDependenciesRecursively` on as kit requires) when neither has a lazy
  parent to ride; a group never names a boot module. (4) EVAL HARNESS: one `inner` field (the fine tool's own argument
  names, a family call one level in) serves every `with` (a list = all of them), plus `do` (play_mode) and `state` (show);
  `isRead` folds `personToolReads` and play status. (5) A lane suite is listed in `tests/e2e/battery.json` in its own PR
  (batteryDesk unit; 107b-layout's was added here). (6) TEST TRUST (claude:9 ruling, 29 Nov): a suite is GREEN only with
  rc 0 AND no `FAIL` line (`battery-desk attemptOk`, every verdict; `counts` counts `FAIL\b` lines only) — a suite that
  ends in a bare `browser.close()` exits 0 after a failed check, so a lane suite ends in `h.finish(browser)`; proof
  summaries grep `fail~[1-9]` as well as `rc`. (7) THE EVAL MOCK has ONE `case` per tool: two lanes each adding
  `case 'list_hud'` let the first shadow the second (every play row saw a scene with no HUD). Agent contract 1.17.0;
  listing 37 tools 122,156 B / 49,533 tok; eval 94/98 (v1.87.0 81/98).
- **fw-voice-replies (1.93.0) — SPOKEN REPLIES.** The AI window's and the VR AI panel's speaker button and
  Settings ▸ AI ▸ Voice (`AiSttSettings.svelte`: ONE page, voice typing + spoken replies) read replies aloud. Files:
  `ai/speakableCore.js` (pure: speakable filter (no code, links, uuids, long numbers), `createReplyCutter` (a streamed
  text → its complete sentences, each once; `SPEAK_LIMITS` short = 2 sentences, full = 40), `detectLang`, `pickVoice`),
  `ai/tts.js` (engines + config, key `aiTts`: Browser voice (default) / OpenAI / Custom / Mac-PC lab, the last two
  with NO address baked in; `/audio/speech`, lists from `/v1/models` + `/v1/audio/voices` when the server has them;
  a model + voice PER LANGUAGE, en and ru), `ai/ttsPlayback.js` (the queue: one sentence per request, the next one
  prefetched, `stopSpeaking()` on Esc / mic / new message / Stop / switch off / hidden tab; no voice for a language =
  silent + `ttsHint`, never the wrong voice). NO in-browser voice model (owner, 5 Dec 2026). THE LAZY RULE: the
  boot holds only the seam in `ai/aiState.js` (`speakReplies` = key `aiSpeak`, `speaking`, `ttsHint`,
  `replySpeech.feed/stop`, `loadSpeech()`); tts.js + ttsPlayback.js ride the assistant's lazy chunk and
  `loadSpeech()` is the ONE way to them: a static import elsewhere puts them on a boot, a dynamic `import()` of
  either makes a build file (+1, measured; the ceiling is 900). KEEP THE SEAM SMALL: it costs the play boot +0.7 KB of its last 1.0;
  do not add a debugHooks `import('./ai/aiState.js')` row (a namespace object on the boot): tests reach the stores at
  `aiAssistant.speech.state.*`, the modules at `aiAssistant.speech.tts` / `.ttsPlayback`. Feeds: `assistant.js` (own
  streamed bubble) and `agentChat.applyAgentChatMessage` (an agent's reply or `ask` question TO ME). TRAPS: an
  agent's second `reply({text})` ADDS A PARAGRAPH to the same streamed reply (agentInboxCore), it does not replace
  it; `replySpeech.stop()` bumps a counter so text fed before a stop is never spoken after it. AI: `show
  {action:"preference", name:"speak_replies"}` (the switch only, ask-once tier); engine, address, key and the mic
  are never AI-reachable. Suites: vitest `speakable`, `tts`; e2e `ai-speak` (mock `/audio/speech`, fake
  `speechSynthesis`, the agent package's streamed reply).
- **voice-hf-core (1.94.0) — HANDS-FREE (Step 2 of spoken replies).** The AI window's Hands-free button
  (`#ai-handsfree`): listen, send what was said as this window's own message with no press, speak the reply, listen
  again. THREE RULINGS (owner, 6 Dec 2026): (1) HALF-DUPLEX by default: while the app speaks the hands-free clone is
  disabled and its frames are dropped; Esc, the Speaking line, Stop or the mic button cut the voice. (2) Voice
  interruption ONLY behind "I am wearing headphones" (key `aiHandsFree` `{headphones, seen}`, off by default; two
  self-heard interruptions in 60 s turn it off). (3) PAGE AUDIO ONLY: it starts only with a speech SERVER engine
  (Web Audio into `bus('voice')`, which the echo canceller knows); the Browser voice (`speechSynthesis`) is refused
  with its message. Files: `ai/handsFreeCore.js` (PURE: `HF` thresholds, `LevelDetector` + `NoiseFloor`,
  `Segmenter`, hanging words, silence phrases, echo check, `Downsampler`, `pcmToWav`, `createHandsFreeCore` = the
  state machine off/listening/hearing/sending/thinking/speaking; every timer counts 20 ms worklet FRAMES, no wall
  clock), `ai/handsFree.js` (the microphone clone, the worklet, wiring to `transcribe()`, `ttsPlayback` and the AI
  window's send; store `handsFree` `{state, ask, notice, headphones}`), `ai/handsFree.worklet.js` (posts raw 20 ms
  frames, writes no output). +0 BUILD FILES: the worklet's source is a `?raw` import loaded from a Blob URL. NOT
  `new URL('./x.worklet.js', import.meta.url)`: the build inlines a file that small as a `data:` URL and the CSP
  (`csp.config.js` script-src: self, wasm, `blob:`) refuses `data:` scripts, so it works on dev and fails in a build. THRESHOLDS ARE FROM RECORDINGS (12 dB / 100 / 320 / 700 /
  1200 ms, tail guard 350 ms): retune with the room test, `tools/voice-room` (a stand-alone page, not in the build).
  TRAPS: digital-silence frames (<= -110 dBFS: a track's first frames, a disabled clone) must never reach the noise
  floor, and nothing is voice until the floor has its 3 s window of REAL frames after the microphone opens;
  `ttsPlayback` stops speech when `dictation.state === 'recording'`, so hands-free NEVER uses the `dictation` store
  for its open microphone; `enabled` is set on the hands-free clone only (voice chat's track and push-to-talk are
  untouched); while it is on `setHandsFreeSpeech` swaps `aiState.replySpeech.feed` for the queue's own (replies are
  spoken without the stored Speak replies switch, +0 boot bytes) and puts it back at the end; the AI window closing
  does NOT unmount `ChatAssistant` (`aiAssistantHidden` is what ends the mode). LAZY: static imports of the
  assistant's chunk, reached at `loadSpeech().handsFree` / tests `aiAssistant.speech.handsFree` (`handsFreeTest.
  setMicSource` = a fake microphone); no dynamic import, no debugHooks row. Ends (track stopped in the same tick):
  the button, the tab or window out of sight, a hidden tab, the track ending, 5 idle minutes, 5 dropped turns, an
  engine switched to Browser, a voice typing error. Never stored, never started by an app. AI: NO for the mode and
  for the headphones switch (both open or widen the microphone = a permission answer, never tier); no tool, action
  or preference row was added; a spoken turn reaches an agent as an ordinary message with no mark. Out: the VR
  panel and phones (Phase C), voice interruption on speakers, any in-browser voice model, wake words. Suites:
  vitest `handsFreeCore`; e2e `ai-handsfree` (fake microphone, mocked servers, the agent package).
- **110-int (1.92.0) — THE WAVE'S TEST RULES.** (1) New suites in `tests/e2e/battery.json`: agent-mesh-words-110,
  agent-named-parts-110, agent-mesh-session-110, mesh-kernel-fixes-110, agent-scene-check-110, agent-data-eyes-110,
  agent-data-eyes-2-110, agent-reference-110(b), connector-reference-110(b), connector-reference-peer-110,
  agent-style-story, agent-tour-110, agent-arrange-110, agent-context-110, agent-defects-110, agent-live-edits-110,
  connector-prefs-110, agent-list-since, puck-chips-c7. (2) Since #816 (1.90) the connect switch is
  `#connect-claude-switch`; seven 110 suites still pressed the old id. (3) The confirm question is LAZY: suites wait for
  it (5 s) instead of sampling after a fixed 400-900 ms. (4) Port 6000 is a Chrome unsafe port (ERR_UNSAFE_PORT):
  lanes on 6000-6005 skip it. Listing and contract: see 110 listing-diet (116,000 B, no new tool name, 1.20.0).
- **108 M3 (108-loft) — SWEEP, LOFT AND A RESULT IN WORDS.** `src/lib/loft/`: `loftCore` (PURE, the 99 kernel, no second
  kernel) = `cleanLoft` (the ONE boundary: caps 128 points a ring, 256 path points, 16 sections, 1024 sweep rings, 32 loft
  rows, and samples LOWERED until `loftBudget` fits MAX_TRIANGLES 200k, so a wire record can never build more) +
  `buildLoftKernel` (sweep: rotation-minimising frames by double reflection, a closed path spreads the frame mismatch over
  the loop and turns its twist in WHOLE turns, a straight-line path's corners are MITRED (the profile stretched across the
  bend, max 4x); loft: every section resampled to one count, one winding, the start index lined up by shape around each
  centre (else a rotated copy corkscrews), straight or Catmull-Rom between them; one outward skin: quads + kernel n-gon
  caps, smooth-by-angle normals off the grid, uvs) + `orderSections` (the two farthest are the ends; upward when the line
  climbs). `loftMesh` = the BufferGeometry (+ `__topo`, so Edit Mesh opens quads) and the Inspector rows.
  · THE SHAPE IS A RECORD: gtype `Loft` in GEOMETRY_PARAMS through `vectorGate.LOFT_SPEC`, built by the VECTOR CORE CHUNK
  (`vectorCore.js` re-exports it). NEVER import loftCore/loftMesh from a second chunk: `loftActions` (inside the
  vectorActions chunk) did once and rollup split them into a shared chunk = 901 export files; it reaches them through
  `vectorCore()` and repeats three caps as numbers (loft108 pins them). The record is SELF-CONTAINED (outlines and path
  copied in the group's frame at creation); the sources stay. `rebuildable` / heal / `vectorWireElement` cover both kinds.
  · OLD PEERS (1.84-1.88 know vectors, not lofts): caps flag `lf`; creation is toJSON with its triangles (a heavy one
  without, new peers rebuild) and the record they ignore; a param edit is the `geometry` message (they cannot build
  `Loft` and drop it) + the mesh as `meshgeo` marked `loftFallback` to peers without `lf` (1.84 DROPS `vectorFallback`,
  hence its own marker). An OLD peer's mesh edit: the receivers drop the record ON PURPOSE (a plain mesh for everyone)
  with a toast. Over `OLD_PEER_TRIANGLES` (MAX_SNAPSHOT / 9 = 166,666) with an old peer present: create and edit refuse.
  Old peers recompute normals on a fallback mesh (flat), the known look difference.
  · history: a HEAVY record shape's create / delete step keeps its record, not its triangles (the 5 MB snapshot limit made
  a 36k-triangle loft un-undoable); `applyPresence` rebuilds it and re-sends the mesh to old peers.
  · Agent: `create_shape {loft}` = `create_loft` (mode sweep | loft; outlines by vector-shape uuid or numbers, the path a
  vector shape / Path / tube or world points), edits through `edit_shape {params}` (set_geometry's `setLoftOne`), and
  `edit_shape {check}` = `check_shapes` (a read): `shapeChecks.checkBuild` = floating (box contacts within 1 cm down to
  y 0 or a terrain; says above what), inside (box >= 90% inside + the centre inside the mesh by ray parity, or under the
  floor), open edges / holes / pieces (welded at 0.1 mm), scale against the median other object and a person; names and
  counts, 10 per finding, `note` = names are data. Create and loft edits answer with it. Editor: Shape > Sweep along path
  (`spline`) / Loft through sections (`layers`), one undo each. Suites: vitest `loft108`; e2e `connector-loft-108` (two
  tabs + OLD_APP_URL, drawing paused).
- **ROADMAP 108 A1 (108-assistant) — HAND A TASK TO THE PERSON'S OWN ASSISTANT.** Connector `run {action: "assistant",
  task}` = the dispatcher's OWN tool `assistant_task` (answered like join_session, never in the in-app Assistant's list;
  `connectorOnlyTools()` holds its text, `CONNECTOR_SCHEMAS` its schema). Pure half `connector/handoverCore.js` (imports
  nothing: limits, pace, the words, `INNER_LEFT_OUT`, `replyOf`, `assistantStatus`), runtime `connector/handover.js` (the
  connector chunk; showGrants / personAsk / `ai/client.js` by dynamic import, so no new chunk; aiState NEVER imported:
  either edge split it out of its boot chunk, 901 of 900 files, so aiState registers its stores in `connectorStore`). THE RUN: a fresh
  transcript (system prompt + a preamble saying the task is from "<app>", not the person) on the person's own provider
  (`activeAiConfig`), `runChat` with the Assistant's 12-step limit; never the person's chat, never added to it. NO
  ESCALATION: every tool call of the run goes through `dispatcher.innerCall` (blocked list, schema, scope, then the same
  `deps.agent.exec`), each call CARRYING the hand-over frame's own connection (`exec(tool, args, {connection})`, the
  1.88.1 per-call app), so grant questions and refusals are the app's, never "The assistant"'s. NOTHING IS PINNED
  tab-wide (claude:9 review of #700, change 1): another app's call during the run stays that app's. NO LOOPS: `INNER_LEFT_OUT` (assistant_task, status, screenshot, wait_for_edit,
  join_session, where_are_users, what_can_you_do) is never offered and is refused if named. ONE UNDO STEP: the run holds
  one history batch; tpAgent's per-call batches stand down while `holdsBatch()` (connector agent deps + personSceneEdit).
  ONE AT A TIME: `start()` is synchronous up to the provider call; a second hand-over waits up to 90 s then answers busy;
  the app's own non-read calls are refused `busy` while a run goes; a hand-over while the person's own prompt runs
  (`aiBusy`) is refused busy. A call waits 90 s for the reply (the Worker gives a call 120 s), then answers `running`;
  `reply: true` waits again. CONSENT: first-use kind `assistant` (GRANT_KINDS, Privacy row "Give tasks to my Assistant",
  Revoke), keyed app + kind, never in show's combined question nor an older "Allow everything" (the undo rule); "An AI
  app" gets no Always. "This time" is THIS ONE hand-over (it spends credits): never stored. A "No" holds for the page
  (recorded at the PRESS through personAsk's `onAnswer`, so an app that never reads the answer cannot re-ask): later
  asks from that app are refused with no card; one open hand-over question per app; the question's owner is the asking
  connection (1.88.1 owners). A run, its kept reply and `reply: true` are keyed by the CONNECTION (two unnamed apps are
  both "AI app"). No hand-over starts while the tab is hidden (code `hidden`: the line with Stop is the consent surface
  under Always); a run already going goes on, and its closing line is a sticky card that stays until closed. While a run goes the sticky toast `handover-line` shows the app, the first 120 characters and
  Stop (= `aiState.setHandedRun` stop, which the chat window's Stop also calls); the closing line offers Undo only while
  the run's step is still on top. Limits: 2000 characters, 6 per 10 min, viewer / look-only / no provider refused with
  the reason; a provider failure says only its HTTP status. `status.assistant {available, busy, providerSet: yes|no}`;
  `what_can_you_do` carries `handOver` (when to hand over vs act directly). LOCAL ONLY: no new wire message and no mark
  on another peer (QUESTIONS-108-assistant Q1: a peer-visible busy mark is a card). Suites: vitest `handover108`; e2e
  `connector-assistant-108` (one tab, stubbed provider via page.route, holds in a page fetch wrapper).
- **EVERY PERSON QUESTION AND GATE CARRIES ITS CALL'S IDENTITY (1.88.1 per-call apps; static check since 1.89).** An
  `askPerson(tool, args, { owner, ... })`, `askKnown(tool, confirmId, owner)`, `gateScenewide(tool, args, change, caller)`
  and `gateDevice(...)` call passes the CALL's own `ctx.owner` / `callerOf(opts)`, never nothing: an absent one falls back
  to whichever connector call is running on the page (or the tab's own assistant), so the asking app can never read its
  own answer, or another app's call lends it identity (the 1.89 union's scene restore and shader_code were caught this
  way). `tests/unit/askOwnerStatic.test.js` parses every such call in src/lib and fails on one with no owner / caller,
  except through a wrapper that adds it (lookTools' `gateFor(opts)`, found by the nearest binding) or an ALLOWLIST entry
  that says why it is the person's own assistant by construction (keyed by call text; a stale entry fails too).
- **ROADMAP 109 (109-licence) — LICENCE AND TRADEMARK HYGIENE.** `LICENSE` stays the EXACT MIT text (only the copyright
  line, `2024-2026 AlexZ005 and contributors`): GitHub's licensee read a preface or a trailing note in it as NOASSERTION
  (measured), so the files NOT under MIT (logo, favicon, app icons, `static/library/default/ThePrototypeLogo/*`) are
  listed in `TRADEMARKS.md`. Every export zip carries `LICENSES.txt` beside `CREDITS.txt` (`exportCore.licencesText`):
  the engine's LICENSE (a static `?raw` import in exportBuilder, rule 7 above: a lazy import was a file of its own), then
  `third-party-notices.txt`, the text twin of the notices page (`renderText` in scripts/third-party-notices.cjs, emitted
  by the build, left out of the export manifest because its text rides LICENSES.txt); README.txt carries
  `README_OWNERSHIP_LINE`. Suite `export-licences` (built app; `LICENCE_BASELINE=1` = the before-proof assertions).
- **ROADMAP 72 (72-materials) — MATERIAL MAP SLOTS (LK1) AND LOOK ANIMATION IN GLB (LK4).** LK1: `lib/materialMaps.js` (the
  `materialmaps` history kind, write paths, receivers; `setObjectsMapSet` = the one seam a generator such as PBRnxt fills)
  + `lib/materialMapTextures.js` (apply, per-material transform, thumbs) + `materialParamRules.js` (`MAP_SLOTS`, inline
  png/jpeg/webp only and never a URL; `guessMapSlot`: the LAST naming word in a file name wins) + `MaterialMapSlots.svelte`
  (Inspector). Traps: a map's URL lives in a WeakMap, not `userData`, or GLTF extras double the image; a texture transform
  is CLONE-ON-WRITE per material because three shares one texture across slots; a slot set is newest-wins by token (decode
  is async, a slower older pick must not land last); Remove goes through `mapSlotFilled`, so it beats a load in flight;
  setting a value map lifts `metalness`/`roughness`/`emissive` IN THE SAME UNDO STEP (a map times 0 draws nothing).
  LK4: `lib/gltfLookPointers.js` (pure: `pointerTracksFor`, `dropFlatSamples`) + `lib/gltfLookExport.js` (`LookPointerPlugin`,
  `withLookAnimation`). Samples via `evaluateClip`; writes `KHR_animation_pointer` for material, `KHR_node_visibility`,
  light and the new `camera.fov` channel, and camera markers become real glTF cameras. GLTFExporter's material cache keys
  are `uuid`, `uuid:true`, `uuid:false`: read all three. Quest/web preset passes `lookAnimation:false` with a note.
  GLTFLoader ignores pointers, so look animation does NOT come back on re-import. `bakedForExporter`: GLTFExporter wants
  animations PER ROOT, so a several-object export used to lose all authored movement silently. Suites: vitest
  `materialParamRules`, `gltfLookPointers`; e2e `material-map-slots`, `look-animation-export`.
- **ROADMAP 59 (59-replace + 59-int) — REPLACE MODEL FROM A FILE.** `lib/modelReplace.js` (lazy): parse → F2 keep plans →
  sanity (`modelSanity`) → `installVersion` swaps the tree at the live uuid (undo, redo and the replace share it) → ONE
  `modelreplace` history entry holding both versions. Embedded clips kept by bone name are written INTO the new GLB's
  bytes (`modelClips.clipKeepPlan` + `glbEdit`, .glb only); 57's `.tpanim` refs stay refs (`clipRefKeepPlan`), belong to
  the VERSION (a dropped one returns with the undo), and never reach the bytes: `liveClips` reads `record.embedded`, not
  `record.actions`, which also holds the asset actions. MODEL_BOUND = userData that belongs to the file, everything else
  stays with the object. Wire: `delete {replacing: true}` then `objectfile` (animated) or `sendObjects` (static).
  `modelDrop.js`: `extras.theprototype.uuid` (our Edit in Blender export) asks "Update <name>?" anywhere; a drop on the
  selected object asks Replace / Add. Suites: vitest `modelReplace`; e2e `model-replace`.
- **ROADMAP 59 (59-hub) — TOOLS & CONNECTIONS, FEATURE STATUS, SKIES OFF THE BUNDLE.** `lib/tools/toolStatus.js` is a
  LEAF registry (svelte/store only): `registerToolRows(section, readable)` per section (TOOL_SECTIONS order: chat,
  mesh, animation, aibox, agents, desktop — a section shows once a source registers, so a later roadmap adds its
  rows with ONE call) and `registerFeature({id, label, section, needs, fix?, ready, row})`. A row = status (`ready |
  off | setup | error`), Test, Enable / Disable over the EXISTING switches (provider: active + master; voice:
  additive `aiStt.enabled`, absent = on; desktop: `tools:blender`) and the features it turns on. NO KEY MOVED:
  Settings ▸ AI became Settings ▸ Tools & connections (`AiSettings.svelte` keeps the provider forms as sub-pages,
  `ToolsHub.svelte` is the main view; `'ai'` is a deep-link ALIAS in settingsNav). T5: a button whose tool is missing
  STAYS VISIBLE — `toolLinks.explainMissing(id)` toasts "<label> needs <needs>: set one up in Settings ▸ Tools &
  connections." and opens the row (`toolsFocus` scrolls + flashes it); the assistant's system prompt lists the same
  missing features (`toolSummary`). `builtinTools.js` registers chat/voice/mesh/agents/desktop, plus Animation + AI box
  rows that say "Not available yet" until roadmap 58 (no feature registered: no button exists to gate). The AI button
  itself is NOT gated (86-fix N1: the window opens and its welcome offers Connect Claude or Tools & connections); the
  quick prompt bar, the mic, Generate 3D model and Edit in Blender are. Test clients import lazily.
  Skies (`hdri/skyFetch.js`): the five bundled `.hdr` live in the PACKS repo `hdri/` (jsDelivr, `VITE_HDRI_BASE` >
  `VITE_PACKS_BASE` > packs@format-1); an export reads its own `hdri/<file>`; the app goes through 60 Q6's asset cache
  (`fetchCached`, kind `sky`, keyed by URL), so Settings ▸ Storage shows and clears skies; a CDN miss is `hdriStatus: 'unavailable'` = the flat preset + a retry
  on `online`, never an error. e2e: `h.routeSkies` (OPT-IN — a route disables the context's HTTP cache) serves them
  from a local packs checkout. Suites: vitest `toolStatus` (incl. the storage migration); e2e `tools-connections`,
  `sky-cdn`.
  PRODUCTION SKIES COME FROM OUR OWN CDN since 1.89 (sky-cdn-own): both cloud env files of the deploying checkout set
  `VITE_HDRI_BASE=https://cdn.theprototype.app/sky/v1` (R2 tp-community `sky/v1/hdri/` + sums + credits) AND
  `VITE_CSP_EXTRA_CONNECT=https://cdn.theprototype.app` (never `VITE_CSP_CONNECT_SRC`: it REPLACES the default
  connect-src). SKY FILES ARE VERSIONED PATHS: new or changed content goes to `sky/v2` (then point VITE_HDRI_BASE at
  it), NEVER overwrite a file under an existing `v<n>` (served 1 y immutable). Standing post-deploy row: 5 skies x 3
  tiers load from cdn.theprototype.app on the live site, 0 sky requests to jsDelivr, no CSP report.
- **ROADMAP 78 F4 + F9 (78-path) — THE PATH OBJECT.** A Path is a SPLINE OBJECT (`userData.spline`) whose record
  carries a `path` block `{version, mode: loop|pingpong|once|random, speed, smooth, showInPlay, preview, seed}` plus
  optional per-point extras: the POINT's own `wait`/`event`/`facing`, and the SPAN LEAVING it (point k owns k→k+1)
  `speed`/`ease`/`gap` (a gap = a JUMP, zero time). `src/lib/path/pathCore.js` is the pure record leaf (normalize,
  reverse — span keys move to the span's other end —, split, join, `recordFromPatrol`); `splineTube.normalizeSpline`
  keeps the extras ONLY when the block is present, so a plain spline is byte-identical. Every write is the SPLINE
  write path (`commitSplineEdit` → `splineedit` wire + `spline` undo kind): no new message, no new history kind.
  Creation is the replicated `/create Path` (`customGeometryBuilders` + `stampPathObject` in geometries.svelte.js).
  · DETERMINISM IS THE NETCODE: `motionCore.buildSchedule(points, {closed, smooth, mode, speed, seed})` → timed
  segments, `scheduleAt(sched, t, {start, offset})` → pose; the walker's t is the shared EFFECT clock (pauses folded
  in), its start is the node's trigger stamp − pauseOffset, else the round start, else 0 (a `once` walk with neither
  stands at its first point). Events fire on arrival stamps, which every peer derives alike; the runtime's event
  clock SEEDS (fires nothing) on first sight, a clock going back, or a jump > 5 s, so a reload never replays the past.
  · F9, THE READ API (61's Patrol calls this — never a fourth list of points): `pathOf(root, uuid)` /
  `pathOfObject(o)` in `path/pathRuntime.js` → `{uuid, name, points (WORLD + extras), closed, smooth, mode, speed,
  seed, showInPlay, preview, schedule, period, length, poseAt(t, o), eventsBetween(a, b, o)}`, cached on the record
  JSON + matrixWorld. `applyPatrolOnPath` is what the `pathpatrol` node runs when `data.path` is set; walker state
  (`patrolStateOf(key)`, key = nodeId|objectUuid) carries `t/start/offset/p`, which is how the two-peer suite proves
  agreement: the other peer recomputes the exact pose.
  · Leaves: pathCore, pathState (editing uuid, scrub, picked points), pathRuntime — flowRuntime imports pathRuntime,
  so it may never reach history. `pathActions.js` is history-family (create/settings/point fields/reverse/split/
  join/convert). A Path is a physics SENSOR (never a collider) and hides in Play through `material.visible` + a
  raycast no-op, NEVER `object.visible` (that is replicated authored state).
  · Old `pathpatrol` nodes with clicked `points` keep walking the legacy code; Convert (`convertPatrolNode`) makes a
  closed straight-line loop (ping-pong for 2 points or mode pingpong) re-centred on the waypoints' centroid —
  pose-identical, proven in `pathCore.test.js` against a verbatim copy of the old walker.
  · `captureAdapter.js` maps the Path editor's Add points onto 78-wire's F5 capture stack (one banner; Esc pops
  the top capture first; it pops only its own entries). Agent: `create_path` (`ai/pathTools.js`), connector `create_shape {action:
  'path'}`. Node `onpathevent` {path, event}. Suites: vitest `pathCore`, `pathRuntime78`, `pathTools78`; e2e
  `path-object` (two peers).
- **ROADMAP 93 (78-93-levels, 1.64 via 78-int) — LEVELS AND PROGRESS.** ONE Levels table per game, on the scene-settings
  singleton (`scenePhysics.levels`, normalized in `gameLevels/table.js`): rows `{id,name,scene?,spawn?,goal?}`, `unlock`,
  `keep` (score/inventory/health/`var:<name>`; empty = everything carries, the pre-93 behaviour) and `loading`.
  `gameLevels/runtime.js syncKitLevels` defines `kit.levels` FROM the table on every peer, so the Kit: Levels nodes, the
  portals and the agent's `game_setup {levels}` read one list. `travel.js` = the hop (`hopTo`: scene under
  `withLoadingScreen`, then the start object; `registerTravelCarry` in levels.js is the seam that carries ONLY the keep
  list). Go to level / Next level move EVERYONE; a PORTAL moves only its walker (`solo`, the `selected` listeners
  stay put). OBJECTS: Portal and Checkpoint kinds carry `userData.portal` / `userData.checkpoint` records (replicate as
  `objectParameters`, undo as `props`); `play.js` scans them twice a second while `gameFeelActive()` (locked OR
  `editorMode === 'interact'`), preloads a portal's scene when the player is near (`preload.js`), and hides a
  `show:false` portal in Play only (a LOCAL visibility flip restored by a park hook, never saved). A checkpoint's
  `show` is its reached MESSAGE, not pad visibility. CHECKPOINTS (`checkpoints.js`) are per player and LOCAL: the
  arrival through a portal counts as one (noted BEFORE the transition opens), Back to checkpoint / New game are kit
  actions marked `local: true` (spec.js: no authority op — the kitTable invariant skips them). SAVES (`save.js`):
  `tp:levels-save:<gameId>`, version 1, `upgradeSave` drops removed levels (→ first level) and vars the game no longer
  keeps, 256 KB cap. They are WRITTEN only in an export (`exportMode`, test seam `checkpointsForTest({persist})`), but
  MEASURED in the editor too, so the cap sentence (`saveProblem`) shows in Configure Scene ▸ Levels.
  LOADING (`loading.js` + `loadingConfig.js` leaf): five presets, a 150 ms show delay, 400 ms minimum, progress from
  the preload bytes, every `sceneLoad` publish (subscribed, not only polled: a fast build finished inside one 100 ms
  poll and the bar read 0 then 1) and `packTracker` (loadStates forgets a parsed file, so the tracker remembers it);
  a scene preload-ready skips the screen; an export boots on the author's screen (`coverFirstLoad`). Agent:
  `ai/levelsTools.js` (`set_levels/set_portal/set_checkpoint/set_loading`, one history batch per call) behind the
  connector's existing `game_setup` (no new tool names). Template `scripts/templates/two-levels.cjs`.
  Suites: units `levels*`; e2e `levels-progress` (two peers + one player; the cold hop runs at 6x CPU so the bar has
  steps) and `levels-export` (BUILT app only: serve-build + `E2E_PC=`; SKIPs without export-manifest.json).
- **ROADMAP 78 F26 + F27 + PL42 (built in 78-int, 1.64).** F26 "WHY DID THIS NOT FIRE": `triggerWhy.js` is a LEAF (the
  check map + the words): `noteCheck(nodeId, {who, fired, reason})` is called at the fire sites in flowRuntime
  (`fireObjectClick`, `fireObjectHover`, `fireSensorEdge`, the Collect refusals), and `standingWhy(node)` in flowRuntime
  answers "why can it not fire RIGHT NOW" (Edit mode, no sim, not the physics peer, no object, no sensor, disabled,
  muted, touch off, nothing wired). LOCAL per device (a check is what THIS device saw; nothing replicates).
  `whyCardLine` (<= 40 chars, a FRESH check wins for 10 s, then the standing reason) feeds the node card through
  nodeLiveState's `WHY_TRIGGERS` readers; `whySentence` feeds the Flow debugger's `#debug-why` row (live in Play only).
  `flowRuntime.triggerWhyOf(id)` -> `{type, check, standing (a reason KEY), card, sentence}` is the test seam. F27
  STARTER RECIPES: `starterRecipes.js` (`STARTER_RECIPES` data + `insertStarterRecipe(id, ownerUuid)`) builds ONLY from
  existing nodes into the OWNER'S own flow, in one history batch ('Add recipe'), every write on the replicated paths
  (spawnAtPoint, setPhysicsFor, setMaterialParam, createPath, nodecreate/edgecreate); the walk-up door IS 85's Q9 "On
  Near" (a static sensor zone + On Enter/Exit who:player). Nodes.svelte puts them under "Recipes" in the pane menu,
  greyed on the scene graph. I2: hoverInput's F2 sampler writes `hoverState` source `pointer`, so an unwired Highlight
  lights under the mouse in Interact and a phone tap. PL42 NO EMOJI: `scripts/check-emoji.cjs` (`npm run check:emoji`,
  CI) fails on a colour emoji in src (comments skipped; `emoji-ok` per line, `emoji-ok-file` for user content such as
  chatTokens.js); WindowShell mode tabs take a Lucide NAME (lowercase-dash = an icon, anything else = a text glyph);
  `changelog.js stripEmoji` keeps the emoji-led older CHANGELOG entries out of What's new. Suites: unit `triggerWhy78`,
  `checkEmoji`; e2e `trigger-why-78`, `starter-recipes-78`.
- **ROADMAP 61 G1/G5-G8/G10 (61-nav) — ENEMIES THAT WALK.** The navmesh, the crowd and the guard brain are the
  modules repo's `navigation` module (recast-navigation-js WASM in a lazy blob worker; only a scene with nav nodes
  downloads it). Core holds only the seams, one SDK slice `sdk/gameWorld.js`: `api.colliderGeometry({maxTriangles,
  signatureOnly, exclude})` (static colliders + terrain as WORLD triangles from `colliderSpec`, moving solids as
  `moving` boxes, a signature for a debounced rebake), `api.paths.of/list/create` (78's `pathOf` + `createPath`:
  Patrol reads the Path object ONLY, so editing the path changes the patrol), `api.players()` (camera + every open
  peer's avatar), `api.isAuthority()` (`kitIsAuthority` in kit/runtime.js), `api.isExport()`,
  `api.registerViewToggle` (View-menu rows, LOCAL state the module keeps) and `api.registerObjectAction` (object-menu
  rows + a UI-less `apply`); `sdk/flow.js` gained `removeNodes(ids, graphId)` and `addNodes` creating a missing object
  graph. `moduleWorldItems.js` is the leaf store both menus read. `npcEntry.js`: "Make this an enemy…" (object menu,
  Physics & effects) is listed with the module ABSENT and offers the gallery install, then opens the module's sheet.
  `ai/npcTools.js` = `game_setup {npc}` -> `set_npc` -> the module's `applyEnemy` (the sheet's own recipe, so the
  agent and the person build the same guard). The module picks its stepper itself (lowest-id peer in Play via
  heartbeats) and every peer eases between ~10 Hz snapshots inside the NPC's effect, so the authored pose stays home.
- **ROADMAP 95 SHARE A MOMENT (SM1-SM3).** `src/lib/moment/`: `momentCore.js` (PURE: the ring with a fake clock,
  `momentBlocker` = the ONE eligibility rule in order player→setting→browser→memory→slow→vr→idle, `clampTrim` 3-10 s,
  `resampleFrames` = output frame i shows the LATEST capture at or before start + i/fps, so the file is exactly
  round(len × fps) frames at the game's speed whatever the capture rate), `momentStores.js` (LEAF: `momentRecording`
  "Recording the last 10 s" LOCAL default ON, `momentStatus`, `momentOpen`, `openMoment`), `momentBuffer.js` (LAZY, loaded on
  the first Play by `components/moment/MomentHost.svelte`; never in the boot graph). THE TAP: recorder.js `setMomentTap` —
  the RecordingDriver capture stage calls it while no recording runs (one null check otherwise); at <= 15 fps it calls
  `createImageBitmap(canvas, {resizeWidth/Height})` (a snapshot taken SYNCHRONOUSLY in the frame that drew it; 640 px long
  side, 480 on a phone) and transfers it to `momentEncode.worker.js` (OffscreenCanvas → JPEG); 2D canvas + toBlob fallback.
  The CANVAS only: no HUD DOM, editor, chat, voice or mic. Leaving Play / VR / setting off / a player of a published game
  without `play.moments` = disarm AND forget. The preview TAKES the frames (`takeMoment`, the buffer is frozen while
  `momentOpen`) and gives them back on close (`returnMoment`). SM3: `play.moments: true` in scenePhysics' play block
  (present only when allowed; Configure Scene ▸ Play), `embedMode` = "a published game's player"; the frame-cost meter
  disarms the buffer for the visit when its mean per-frame main-thread cost passes 1 ms (phone) / 2.5 ms (desktop).
  SM2: `MomentDialog.svelte` is a MENU in Play (HudLayer's `menuWanted` frees the pointer) and eats Escape in a window
  CAPTURE listener (else PLC's Escape also leaves Play); `momentExport.js` writes through the 68-V9 `createSink` +
  `exportPlan` (no second encoder) and `components/ui/ExportProgress.svelte` is the Recording dialog's pill EXTRACTED
  (ids `recording-*` unchanged; the moment's are `moment-*`). Keys: F8 (a window capture listener in the buffer — the
  shortcut table stands down in Play), pad `GamepadSelect` via inputRuntime.onInput, the Play bar's `#moment-share`
  (PlayBanner) / `#embed-moment` (EmbedChrome). Debug: `momentStores` row + `momentBuffer` registered at runtime
  (`state()` carries the cost numbers). Suites: unit `moment`; e2e `moment-share`.
- **MOMENT-CAPTURE-CONTROLS (owner, 6 Dec 2026) — START / STOP, ZERO IDLE COST, QUALITY, LOGO.** Four changes on 95.
  (1) A TAKE: the Play bar's record button (`#moment-share-record` / `#embed-moment-record`, in `MomentButton.svelte`;
  Shift+F8) starts, the same press stops and opens the preview with ALL of it (`takeMoment()` answers `take: true`;
  the dialog trims up to the whole take, title "Share a recording"). Limits `momentCore.takeLimits`: 60 s or 160 MB of
  kept JPEGs, a phone / low-memory device 20 s or 48 MB (the phone export limit), whichever first (`takeFull`; the
  take stops ITSELF and says why: `takeEndText`); a GIF is refused past 20 s (`MOMENT_GIF_MAX_SECONDS`). A take is a
  second ring in `momentBuffer.js` (window and byte cap never bite), needs NO always-on buffer (`momentBlocker`
  reads `taking`; `canTakeMoment`), is exempt from the low-memory and frame-cost blockers (the person asked), drops
  the last-seconds frames at Start, is NOT given back on close (`returnMoment(frames, true)`; closing an unmade take
  asks once), and is stopped and KEPT when Play ends under it ('ended'). `momentStatus` carries `canTake`, `taking`,
  `takeSeconds`, `takeMax`; `momentStores.toggleMomentTake` is the one entry (the buffer registers the handler).
  `MomentButton.svelte` is LAZY now (PlayBanner / EmbedChrome import it once `momentStatus.loaded`): with the record
  button in the boot Play was 0.6 KB over its budget; lazy, boot is play -0.1 KB / editor +0.0 KB gz vs v1.93.0.
  (2) IDLE COST: "Recording the last 10 s" is DEFAULT OFF, under a NEW key `moment:lastSeconds` (1.93 wrote
  `moment:record` = '1' on every load, so the old key says nothing and is removed). Off = no tap, no worker, no frame
  until Start. The numbers are in the store's comment (4090 slot: no fps cost at 1x; CPU-throttled 4-6x a small,
  uneven cost: 0 to -4 fps between runs). A suite about the last seconds seeds `'moment:lastSeconds': '1'`.
  (3) QUALITY: `momentCore.MOMENT_QUALITY_PRESETS` Small / Standard / High = what is CAPTURED (480 px 10 fps /
  640 px 15 fps / 960 px 30 fps; a phone keeps its small frame) and what each file is written at (GIF 360/640/720 px
  at 10/15/20 fps; MP4 at the capture size, bitrate `momentVideoBitrate` = 0.07 / 0.1 / 0.2 bits per pixel per frame with a
  250 kbit / 500 kbit / 1 Mbit floor, handed to the sink as `SinkOptions.bitrate`). STANDARD IS WHAT
  1.93 WROTE. `momentOutputPlan` never goes above the capture (`limited` -> the dialog says the preset applies from
  the next capture). LOCAL `momentStores.momentQuality` (`moment:quality`), set in the preview (`#moment-quality`).
  (4) LOGO: `momentLogo` (`moment:logo`) small (default) | big | off; `[Small logo] [Big label] [Remove logo]` in
  that order, Remove the danger button, one advice line (`MOMENT_LOGO_ADVICE`). Drawn into each frame before
  encoding by `moment/momentLogo.js` (lazy, loaded only when there is one to draw) from `export/badgeLogo.js` — the
  game export badge's artwork as DATA, which `MadeWithBadge.svelte` now reads too; where it goes is
  `momentCore.momentLogoLayout` (pure). Big label = the mark + `momentLogoLabel(known)`: the scene's share link name (`publishedLink.title` with a link, else `exportConfig.title`, else a community game opened from its share page while `gameIdentity.pendingFork`), `theprototype.app` when there is none; one clean line, 32 code points; resolved in MomentDialog from stores, no request.
  AI: NO for all four (never tier): starting or stopping a capture of the person's screen, the always-on switch, the
  quality and the logo are the person's; `prefsCore.NEVER` refuses the words in two LAST rows, so an older row's reason wins (logo as a whole word | watermark -> sharing and
  publishing, moment | record | capture -> privacy) and no PREFS row exists (unit row). Suites: unit `moment` (+ rows for
  takes, presets, logo layout, the stores); e2e `moment-capture-controls` (new), `moment-share`, `scene-sound-102b`.
- **102b-SOUND — SOUND IN VIDEOS AND MOMENTS; TRIM AND FADE A SOUND.** WHAT IS RECORDED is the engine's non-voice
  buses (music, sfx, instruments), tapped after each bus level by the LAZY `recording/sceneAudio.js` (`tapSceneMix` sums
  `bus(name)` into its own limiter copy, so audioEngine.js is unchanged); the `voice` bus is never connected and the mic
  reaches no bus, so voices cannot get into a file BY CONSTRUCTION; previews (`<audio>` elements) are not the scene.
  Live: `openSceneAudioTrack` (MediaStreamAudioDestination) for the MediaRecorder take (`pickAvMimeType`: webm+opus,
  mp4+aac) and `createSceneAudioRing` (AudioWorklet `sceneAudioTap.worklet.js`, ScriptProcessor fallback; a silent gain
  to the destination keeps it pulled) stamped on the PERFORMANCE clock via `getOutputTimestamp`, beside the moment
  frames. **Play makes an audio context even in a silent scene**, so a moment carries sound only when its slice is
  audible (> -80 dBFS) — the zero-change rule. Offline (frame-exact export): `exportAudioCore.js` (PURE) places the
  timeline's audio clips on the FILE clock with the frames' own mapping (timelineTime / rangeTime, loops, Film's
  ranges) plus the music bed from the phase heard at Start; `exportAudio.js` renders it in an OfflineAudioContext
  before the first frame; flow / module sounds on their own clock are not in a frame-exact file. `exportSinks.videoSink`
  takes `audio` (planar PCM from t=0) and adds a Mediabunny `AudioSampleSource` (aac, else opus; webm opus, else
  vorbis), fed a little ahead of each video frame; no encoder = silent + `NO_AUDIO_ENCODER`. Prefs `sound` (default
  on); results carry `sound` (codec) and a note. TRIM / FADE: `soundEdits.js` (LEAF) = a latest-wins scene SINGLETON
  `{edits: {hash: {start, end, fadeIn, fadeOut, normalize}}, changedAt}` — wire `soundedits` (ROOM_SCOPED, handshake
  push only when stamped), save field `soundEdits` only when non-empty, an absent field CLEARS on load (a scene load is
  a whole-world replace), `editedBuffer(hash, buffer)` is what every player plays (soundRuntime — its loop key holds
  `soundEditKey`, so an edit restarts a playing loop — sequencePlayer, sceneMusic, exportAudio); the library bytes are
  never touched. `soundEditSync.js` (LAZY, outside history's import tree) = the `soundedit` undo kind, the preview WAV
  and the waveform peaks; `SoundEditPanel.svelte` (lazy, in FilePreviewWindow for a LIBRARY sound): E opens, I / O mark
  in FILE time (while the edit plays the player's clock starts at the edit's start). Agent tools place_sound /
  set_music take `trim`. Suites: unit `sceneSound`, `exportAudio`, `soundEdits`; e2e `scene-sound-102b`,
  `sound-trim-102b`.
- **SHADOW QUALITY AS SCENE DATA (106)** — `src/lib/shadows/`: Configure Scene ▸ Lights ▸ Shadow quality = Off · Basic ·
  Soft · Far, stored as `environment.shadowLevel` (ABSENT = Basic: an old scene and an old release read Basic; the
  setter and `set_light {shadowQuality}` store `basic` as absent), so it saves, syncs, undoes and snapshots with the
  sky. Every device DRAWS it capped by its tier (`shadowLevelCore.TIER_SHADOW_CAP`, measured in S0: pc Far, phone
  Soft, Quest Basic until a preview measures it; `environment.shadowTier` = XR presenting / headset
  UA / coarse pointer) and the row says "This device draws <cap>"; Quality ▸ Shadow detail (the old per-device map
  cap, `shadowQuality`) caps further, and the governor's shadows-off under load is untouched. BOOT carries only
  `shadowLevelCore`, inlined into environment's chunk (boot +39 B play, -78 B editor vs v1.74.0); `shadowLevels.js` (+ `contactShadows.js`, `shadowLevelParams.js`) load the first time
  a scene's drawn level is Soft or Far, and going back to Basic restores every original (Basic after Far = today's
  Basic, asserted in pixels). Soft = PCF radius 3 on the rig sun AND authored lights, CAPPED to 6 cm of world blur on
  an ortho map (`kernelRadiusFor`: the rig sun's map spans the fitted scene, 12 cm texels at 240 m, where radius 3
  washed a small box's shadow out; a perspective map keeps the radius) (an authored shadow's radius is
  serialized, so `LightShadow.toJSON` is guarded to write the AUTHORED radius); Far = the rig sun alone becomes
  three r186's `SunLightShadow` (two cascades in one atlas, `isSunLight` flag, reach 300 m: three draws NO sun shadow
  past the last cascade and fades its last 10 %, so 200 m needs > 200; three's bias is in DEPTH units and a
  cascade's depth spans ~500 m, so `keepWorldBias` re-scales it each update to a FIXED 2 cm world bias — NOT
  Basic's bias times the fitted sun depth: Far refits the rig sun to r=120, which made that 9.6 cm and lifted a 1 m
  box's shadow off its base; a 5 mm-5 cm sweep showed no acne at 1/20/200 m) and authored lights draw Soft's kernel (Q1:
  swapping an authored shadow would put a SunLightShadow on the wire). Contact shadows (S2) are a LOCAL post entry
  (`lightParams.contactShadowsWanted` → Outline prepends it; never in a look document) on tiers in `TIER_CONTACT` — NONE in
  this release (Q6: on the Deck's iGPU it doubled frames over 20 ms; `shadowLevels.contactForTest(true)` forces it
  for suites and the S0 driver's CONTACT=1); the march starts off the surface's depth-rebuilt normal and skips surfaces turned from the sun. The Cinematic view
  (WebGPU picks a light's shadow node by CLASS) draws Far as Soft (`cinematicShadowLevel`); an XR session start/end
  re-applies the cap. Suites: unit `shadowLevel106`; e2e `shadow-sync-106`, `shadow-levels-106`,
  `shadow-identity-106` (release gate vs BASE_URL); S0 driver `shadow-frames-106.cjs` + page half
  `shadow-s0-106.page.js` (also evaluated on the HONOR over raw CDP).
- **ROADMAP 75 — MUSIC (75-music)**: `midiInput.js` = Web MIDI input. NOTHING NEW ON THE WIRE: a key is the same
  `noteDevice` call a click makes (local onNote + one stamped `devicenote`), so every peer hears it; the MIDI side
  (inputs, target, permission) is LOCAL. `requestMIDIAccess` is NEVER called at boot: the Music toolbox's
  `MidiInputSection.svelte` explains once (`#midi-explain`), then asks (sysex off); `resumeMidiIfGranted` (from
  `startMusicToolbox`) reconnects silently only when `safeStorage.midiInput === '1'` AND `navigator.permissions` says
  `granted`. Target = `midiTarget` (a picked uuid) else the LAST selected device with an `onNote` (sticky across a
  deselect) else the only one. `spec.heldNotes` opts a device into `{gate: 0}` on key down + `{velocity: 0, off: true}`
  on key up (music-voice's VR-trigger shape); without it a key plays the device's own length and NO off goes out (an
  older device would read an off as a second note). An off goes to the device its note-on went to; CC 64 defers offs.
  SDK: `api.audio.onMidi(fn)` (registers, journaled synchronously) + `api.audio.midi()`. Suites: vitest `midiInput`,
  e2e `midi-input` (a faked MIDIAccess init script, two peers + N6 folded/unfolded).
  MU2 `pianoRoll.js` + `PianoRollEditor.svelte` (toolbox `mod-core-pianoroll`, registered while a kind with an
  `onNote` exists): the clip IS the device document — the undeclared param `roll`, a JSON string (the drum machine's
  `pattern` precedent: replicates, saves, undoes, reaches a late joiner with no channel of its own; `normalizeRoll`
  at every boundary, tuples on the wire). NOTHING CROSSES THE WIRE DURING PLAYBACK: `startPianoRoll` (from
  `startMusicToolbox`) is ONE repeating sixteenth on the look-ahead scheduler that plays every clip LOCALLY
  (`noteDevice(..., {replicate: false})`) at `wallForBeat` of its beat, with the length as `gate` — every peer holds
  the same `startedAt`, so the stamps agree; a `late` sixteenth is skipped. Edits are the knob pattern: a click /
  key is one `setRoll`, a drag previews (66 ms throttled broadcast) and commits ONE entry with `before`. The grid
  adds on CLICK, not pointerdown (a finger starting a scroll on a phone makes no click), Enter adds from the
  keyboard, Delete/arrows are captured on the grid (they would delete / move the OBJECT), and the editor redraws
  by comparing the stored string per frame (an undo or a peer's write has no store to say so). Suites: vitest
  `pianoRoll`, e2e `piano-roll` (two peers + a late joiner + N6).
  MU3 SDK gaps: `api.audio.onTransport(fn)` ('registers', journaled synchronously, deduped on
  playing/bpm/startedAt/swing/barsPerLoop so a running transport never calls it per beat; lifecycle fixture probes
  it with a tempo change, which a store subscriber hears synchronously), `api.audio.importSample(bytes, name)`
  ('content': `addItemFromBytes` + `sendAsset`, the recorded-take path; audio name + bytes + MAX_SHARED_BYTES
  checked), and `scale: 'log'` on range params via the leaf `paramScale.js` (`isLogParam`/`toUnit`/`fromUnit`/
  `moveAlong`): DragRow's `scale` prop (one 240th of the log travel per pixel / per arrow press — the linear device
  rows' `(max-min)/240` step), the Inspector + Music toolbox device rows pass `p.scale`, and the VR knob keeps an
  unsnapped `raw` position for log params. Stored values stay plain numbers. Suites: vitest `paramScale`, e2e
  `audio-sdk-gaps` (two peers; the VR knob through the music-vr-patch synthetic-pose seams).

- **ROADMAP 77 L1 — THE FILM LOOK (77-look)**: `filmLookCore.js` (leaf: `lensOf`, `dofFromLens`, `easeFocus` — a focus
  PULL eased in DIOPTERS, `matteBars`/`framingAspect`), `filmLook.js` (which camera's look is ON SCREEN — Outline calls
  `setLookCamera(throughCamera)` and `setRenderCamera` — and `desiredFocus`: the focus target's point as VIEW-AXIS depth),
  `lookProps.js` (leaf: `LOOK_PROPS` in 68's PropDef shape; `registerLookProps(PROPS)` is the line 68's propTracks needs),
  `focusPick.js` + `FocusPickOverlay.svelte` (tap to focus; on a phone it minimizes the dock while armed) and
  `inspector/FilmLookSection.svelte`. THE LENS IS CAMERA DATA on `userData.camera` (`focus`, `aperture`, `focusTarget`,
  `focusPoint` in the target's LOCAL frame, `focusPull`), written through `setCameraFor`; the EFFECTS are entries in the
  camera's OWN look document (`dof` — the same kind/params as 68 V8, a superset — and `letterbox`, a matte rendered INTO
  the frame and cut from the camera FRAMING, not the canvas), so they show only through that camera and switching shots
  switches them. A posed `look.<kind>.<param>` is a LOCAL live override (`postEffects` `def.live` setters,
  `applyLiveLook` per frame, matched by ENTRY ID to the camera document's entry) — never written into the replicated
  document; `get` reads the authored value through the resolver postEffects installs, so a propPlayback base/restore
  leaves no override. VR: none of it runs in XR (the composer does not), proven by `film-look-iwer`.
  Suites: vitest `filmLook`; e2e `film-look` (two peers, shots, N6), `film-look-iwer`.

## UI design system (redesign epic)

- **SHADOWS ARE REDRAWN ONLY WHEN SOMETHING CHANGES (mac-shadow-cubes #718 + mac-sun-creep-2, 1.89)** —
  `render/shadowUpdates.js` wraps `renderer.shadowMap.render` and drives three's per-light `shadow.autoUpdate/needsUpdate`.
  Casters are checked on the first shadow pass of a frame (a frame = one task, closed by a microtask), lights on every
  pass; instanced casters by content (instance matrices with the same MATRIX_EPS as plain casters: kit batches hold
  resting physics bodies); skinned by pose; a view-fitted frustum through updateMatrices. Whole-world:
  `markShadowsDirty(reason)` (Play, scene load, Shadow detail, governor, drawn level). A/B:
  `setShadowUpdatesEnabled(false)` = three's every-frame redraw. Why: `shadowUpdateWhy()`. Code that changes casters and
  renders again SYNCHRONOUSLY in the same task must call markShadowsDirty. GOTCHA: THE EDITOR DRAWS THE SCENE 3x A
  FRAME, the later passes with every object hidden; three redrew every shadow map in each. Anything per-pass that
  compares scene state reads those passes as changes. Suite `shadow-updates` (battery).
  · charController (mac-sun-creep-2): a walk START (capsule not where it was left) inside something solid is lifted out
  up to 0.3 m (START_LIFT, the autostep height) by a downward shape cast; taller = a wall, left to the controller; the
  per-frame walk never runs the check.
- · charController (mac-walker-upkick-2): a move asked level or down (`wantY <= 0`) that ROSE is capped (`capRise`) at where the capsule rests on the
  ground under its END (a ray, `surfaceUnder`), because rapier's controller kicks the capsule up 3-12 cm on large CUBOID floors (the 1000 m slab, a Box
  floor from ~50 m; trimesh does not). No cap on a step up, a moving body, water, a push or no ground found; a capped move that ends on the floor is
  `grounded`. Vitest `walkerUpkick`; e2e `walker-step-off`.
- **65 (65-walk #702) — WALK ON LEGS.** A constraint kind `walk` on the BODY (`userData.constraints`, normalized by
  gaitCore.normalizeWalkFields: hull, legs [{foot, home}], stride, stepHeight, stepTime, follow, mode distance | clock); an
  older peer keeps it verbatim and its legs rest. gaitRuntime (rides the constraint chunk) plants the feet per tab and hands
  them to the legs' existing ik2 / ikchain as `point` overrides (ik2 with no pole gets an auto pole, knees up and out); the
  hull lift / tilt is the walk entry's own apply through the runtime's base rule (walkPoseFor), and a walk runs first in its
  stack. On a dynamic body in a running sim only the entries posing its parts run. Ground: walkGround (rapier
  castRayAndGetNormal via physics.colliderOwnerOf, walkers and sensors skipped / scene meshes through a 2 m XZ grid, moved
  meshes re-boxed once a frame / the ground plane). walkLanding at mid-step: normal within 40 degrees, no edge against the
  surface's own plane, within reach; gaitCore.reachLift clamps the hull lift to every leg's reach band. Standing still, a
  landing aims at the exact home (clock mode steps any foot > 1 mm off: the tabs agree). GOVERNOR: nearest the camera walk,
  budget max(3 ms, 30 % of the frame), resetGovernor(). Make it walk = walkPreset.findLegs / planWalk (pure) +
  constraintEdit.makeItWalk (the write; walkPreset must not import constraintEdit or it splits into its own chunk). nodeIn /
  hullOf keep the node last found per object, checked on every use. Flow node walkonlegs; rig kind walk. Suites: vitest
  walk, walkPreset; e2e walk-65 (battery), walk-65-lab (films / cost / sync / old).
- **65-servo (#701): `servo` / `stroke` constraint kinds.** rig/servoCore.js (pure) = the move as a function of {value,
  from, at, speed, ease} and sessionNow(); the live command per servo = the record (adopted whenever it changes: an undo
  snaps) or a flow command (Set Joint Target, derived per peer from the trigger's shared stamp, never sent), the newer
  wins; constraintEdit.setConstraintsFor stamps a LOCAL goal edit (from = where it stands, at = now; `stamp: false` on
  receive). `stroke` lives on the DRIVING joint and orders nothing (dependenciesOf skips it), so it runs in the joint's
  pass before the look_at pair; it bisects rest -> pose and reports f, and the runtime notes `held` = f x the servo's
  value so a new command starts from the stop. flowRuntime: an object whose effects are all constraint effects
  (constraintweight / constrainttarget / jointtarget) takes NO flow base (a base captured while posed leaked into every
  park). CONSTRAINT_KINDS order since the 1.89 union: [..., 'walk', 'servo', 'stroke'] (servo appends after walk);
  `walkonlegs` is NOT in servo's CONSTRAINT_EFFECTS (card). Suites: vitest servo65, e2e servo-65 (SERVO_PART=old +
  SERVO_OLD_URL for an older build).
- **108 PEOPLE (#689): `where_are_users` people fields.** The pure rules are in `src/lib/connector/peopleCore.js` (imports
  nothing); the store reads are `addPeopleFields` in `whereAreUsers.js`. kind = userdata slot 6 only; role = youOf's words
  (`host` iff no sessionHost for the person, or the peer is sessionHost; with no rolesInfo everyone else is `guest`);
  device = peerFacts.device or peerHands active; scene = peerScenes row, elsewhere via elsewhereThan; mode = peerPlayModes /
  isLocked === true; holding = the lockedObjects winner by holderOf (the person's own row uses selectedObjects), at most 8,
  then holdingMore; `dataNote` on every answer. peerScenes is loaded beside whereAreUsers (like throughCamera). In a
  look-only (read scope) connection `status` gives the same people list: you only, plus `otherPeople` as a count (int-3).
- **110 AGENT CONTEXT (#808).** `status().peers[]` per person: `selection` (at most 20 + `selectionMore`) and
  `lastPing` {id, at, secondsAgo, position, object}; read-only from the lock table + the ping log, NO wire change.
  LIMIT (open ruling): in "Lock while selected" the person's selection IS their lock, so an agent's edit of "these
  five" is skipped until they let go. Suite: e2e `agent-context-110`.
- **108 LOFT (#694)**: a heavy vector shape or loft keeps its RECORD in its create / delete undo step, not its
  triangles (a 36k-triangle loft used to pass the 5 MB snapshot limit and could not be undone).
- All UI follows the redesign spec kept in the `cloud` repo: `docs/design/redesign/SPEC.md`
  (mockups in `docs/design/redesign/mockups/`). Locally that is
  `../cloud/docs/design/redesign/` from this checkout (`theprototype-app/cloud`).
- Build UI only from `src/components/ui` primitives (WindowChrome, Tabs, Segmented, Chips,
  Toggle, Button, Badge, SettingRow, PropRow, NavRow, EmptyState, Sheet). Add a primitive
  there before inventing a one-off.
- Colours, radii, spacing and type come from the semantic tokens in `app.css` only — no raw
  hex, no ad-hoc Tailwind palette colours in components (`npm run check:tokens`).
- Every icon goes through `ui/Icon.svelte` (sizes 16 or 20 only; custom glyphs as `tool:<name>`; enforced by `tests/unit/iconLint.test.js`).
- A redesign change must not alter behaviour: DragRow scrubbing, modifiers, click-to-type,
  shortcuts, undo grouping, peer sync, storage keys and defaults. The behaviour-lock e2e
  suites must stay green.

## Replication golden rules

1. Every mutation = apply locally + `$peers.send({type, ...})`; receivers apply WITHOUT
   re-broadcasting. Add the `type` case to `conn.on('data')`.
2. Never send on a timer after connecting — peerjs silently drops pre-open messages.
   Send in the connection `open` callback (`sendHandshake`) or retry-until-`conn.open`
   (`sendNodes`/`sendAnnotations`/`sendModuleStates` pattern).
   **`broadcast` skips a conn that is not open**, and an approval DIAL-BACK takes a few
   hundred ms to open on a fast box and 15 s on a GitHub runner — a room edit in that window
   used to reach the joiner only if its full-state reply happened to be computed later (the
   slow GLTF path; the 1.43.2 scatter suites' "B has the terrain" on GitHub). scatter-sync:
   ROOM_SCOPED broadcasts to a peer in `approvedDialBacks` are HELD (`dialBackQueue.js`,
   300 msgs / 120 s, overflow abandons the whole queue — the full-state reply still covers
   it) and flushed, re-gated through `withholdFrom`, at the END of `sendHandshake`.
   Suite `dialback-sync` (approve + create in one tick).
3. Each domain needs a full-state reply for late joiners (`get<domain>` in
   `sendHandshake`) and cleanup in `handleDisconnected`.
4. Key everything by uuid; peers assume the **same app version** (catalogs/builders/
   modules execute identically — versions handshake toasts on mismatch).
5. **objectsGroup = replicated, scene root = local.** Helpers, the environment rig and
   module viewport content live at the scene root (fixed names), so they never enter
   GLTF sync or duplicate on connect; regenerating content rebuilds from module/env
   state instead. Scene-root groups need `registerInteractiveGroup` to be clickable.
6. Content that can't round-trip (skinned rigs) replicates as its **original file
   bytes** (`objectfile`), not through the per-node exporter (GLTFExporter is lossy and
   `sendObject` splits children, destroying rigs). Topology edits snapshot the FULL
   geometry (`meshgeo`, size-capped 45k floats) — receivers swap it wholesale, and
   the applier must REBUILD any live edit-session caches (applyMeshGeo re-derives face
   groups + the sculpt weld map; a stale cache after undo/remote swap bit us). Live
   gestures stream throttled previews (~5/s) and commit ONE final snapshot + undo entry.
   **Big numeric payloads travel as RAW BYTES** (`new Float32Array(arr).buffer`), never
   plain number arrays: binarypack recurses per element and a ~40k-number array throws
   "Maximum call stack size exceeded" — which `broadcast()`'s catch SWALLOWS, so the
   message silently never leaves (#12; large face-edits never replicated). applyMeshGeo
   normalizes plain array / ArrayBuffer / typed-array view (`toFloats`).
   **Extra per-vertex channels ride the SAME message as OPTIONAL fields, absent when
   they don't apply** — `groups` (15-G material slots, a small plain array) and `uvs`
   (M1, raw bytes). Absent = "carry the previous attribute over", so an untextured
   single-material mesh is byte-identical to before and an older peer just ignores the
   field. The `meshgeo` HISTORY entry mirrors it: topology ops store
   `{positions, groups, uvs}` while sculpt/vertex/grab paths still store a bare
   positions array, and the applier discriminates on `state?.positions`. A geometry
   swap that changes the vertex count MUST recompute both, or a multi-material mesh
   renders NOTHING (three walks `geometry.groups` for an array material) and a
   textured one loses its mapping. P9 added the stored TOPOLOGY the same way:
   `faceCounts`/`faceTris` are optional CSR Int32 raw BUFFERS (never nested arrays —
   binarypack), `broadcastMeshGeo` reads them off the object it just committed to so no
   call site threads them through, and absent means "re-derive", which is exactly what
   an older peer does anyway. A partition that doesn't fit the incoming mesh is DROPPED,
   never trusted (`applyFacesWire`). In the HISTORY entry the topology lives INSIDE the
   state object next to positions/groups/uvs, because `endHistorySession` compaction
   synthesises one entry from `first.before`/`last.after` and would drop a sibling field.
   **`trisToGroups` returns NULL when every triangle is slot 0** — "no groups needed",
   which is right for a single material and WRONG in a snapshot that must restore an
   earlier slot layout: on undo `applyMeshGeo` sees no groups and CARRIES THE CURRENT
   ones over, so the change silently cannot be undone. A before-snapshot that has to
   pin the all-slot-0 state must write it explicitly (UV4 `assignTrisToSlot`).
   **A rigid transform must re-wrap through `withSlot`**: `mi`/`uv` hang off the
   triangle ARRAY, so `Array.prototype.map` drops them and `trisToUVs` zero-pads
   exactly those corners — the attribute stays full length with a healthy global
   spread while the face samples texel (0,0). `cloneTris` is the idiom.
7. Singleton shared state (environment) syncs latest-wins via a `changedAt` stamp;
   symmetric pulls need a deterministic direction (nodesync: lower count pulls,
   peer-id tiebreak) or two drifted peers swap forever.
8. Two sync models: **deterministic** (seed/params + synced clock — dungeon, effects,
   scripts, sound loops; determinism IS the netcode) vs **authoritative** (initiator
   simulates and broadcasts — physics, pong ball). Pick one per feature; never mix.
9. Binary asset sharing = **content hash push+pull** (`assetfile`/`getasset`,
   assetShare.js): push once on assign, any peer missing a hash pulls it — covers late
   joiners/restores without handshake dumps. REPLY over your stable OUTGOING
   `peer.connections[peerId]`, never the incoming conn (it can be a stale duplicate
   from the connect dance). binarypack delivers Uint8Array **views** — slice
   byteOffset..byteLength before hashing. #12: `connections[peerId]` may legitimately
   BE an adopted inbound conn (see the connect-dance gotcha) — it's still the stable
   channel; DataConnections are bidirectional and OUTGOING conns are wireData'd too.
10. Serializers (sendObjects, GLTF save, autosave, sessions) must
   `parkAnimatedAtBase()` first or receivers bake mid-swing poses as animation base;
   `restoreBase` calls `updateMatrix()` because toJSON/GLTF read the matrix
   the last RENDER composed.
11. **A ~10Hz stream is smooth on the SENDER and stepped on every receiver.**
   Physics broadcasts `move` on a 100ms gate, and `moveGeometry` snaps — fine at
   walking pace, a slideshow on a 20 m/s throw. The fix belongs on the RECEIVER
   (`moveSmoothing.js`: rewind to the previous pose and ease to the new one over
   the cadence MEASURED for that object), never on the send rate: raising it
   costs bandwidth for every body in every scene and is still a step function
   between packets. Gate on what is OBSERVED — an object with physics params
   whose moves arrive as a STREAM — not on `remoteSimulating`, which a LATE
   JOINER is never told about, so the peer needing it most would be the one peer
   without it. A jump over 3m snaps (a teleport must not smear), and a per-object
   TIMER lands the exact target because the frame loop that advances the ease can
   stall (a backgrounded tab is throttled to a few frames a second; measured 1.8m
   short). Interpolation may change WHEN a pose is reached, never WHICH.
- **The ease starts from the RUNNING ease, not the last drawn pose** (remote-bodies-1fps): `before` is the pose of the last FRAME that
  drew, so on a watcher drawing ~1 fps every move rewound to the same stale pose and the body crawled behind the stepper until the
  3 m snap. While an ease is in flight and `samePose(before, live.drawn)` (nothing else moved it), `moveSmoothing` starts from
  `poseAt(live, now)`; a knock prediction or local write that moved it is respected as before. Suite `remote-bodies-1fps` (B held to 1 fps).
12. **Viewer object permissions** (#14, cloud-roles only) go through
   `objectPermissions.js` — INERT unless a plugin publishes `rolesInfo`. A viewer's
   object-creation is not sent; the object is marked `__localOnly` (rides toJSON/GLTF
   extras like `__uuid`) and stays local until Share broadcasts its toJSON + clears the
   flag. Enforcement is send-side (`gateCreationBroadcast` in `PeerConnection.send` +
   `sendObject` handshake filter) AND a gizmo gate in `applySelectionSet` — never trust
   a viewer's bytes; peers also drop gated types via `canApply`.

## Hard-won gotchas (do not rediscover)

- **A NEW GIZMO INSTANCE IS RE-SEATED (mac-owner-bugs-1dec #789 row 1, 1.89.1).** The transform gizmo is unmounted
  for Play and for VR and made again afterwards; a new TransformControls sits on an empty group at the origin until
  something attaches it. `objectActions.reseatGizmo()` (the attach decision of `applySelectionSet`, one function:
  `seatGizmo`) seats it on the selection that still stands (tool and pivot too) or detaches it; Scene calls it once per
  new instance. The agent's play/stop goes through the same `playMode.exitPlay()`. Suite: play-gizmo-restore.
- **THE ROUTER'S MISSING HISTORY NOTE IS A BUILD-TIME SPLICE (#789 row 2 + fix-up, 1.89.1).** SvelteKit's client router
  `capture_scroll(index)` writes `history_info[index].scroll` with no note on an entry the browser holds and the
  notes do not (a tab restored without its session storage, one Back from our shallow marker entries): "Cannot set
  properties of undefined (setting 'scroll')" at every hide. `scripts/kit-history-entry.cjs` (vite plugin
  `healKitHistoryEntry`) splices the line to `(history_info[index] ??= {}).scroll`. A `vite build` STOPS when the
  installed router moved or lost the anchor (the dev server only warns): on a kit bump move the anchor or, once
  upstream fixes it, remove the splice. Unit kitHistoryEntry, e2e history-restore.
- **A WINDOW THAT MOUNTS HIDDEN IS PLACED ONE FRAME AFTER IT FIRST HAS A BOX (#789 row 4, 1.89.1).** dragWindow used to
  resolve the default place inside the ResizeObserver delivery of the first visible frame; on a short screen the
  placing also capped the height = a callback resizing its own target = "ResizeObserver loop completed with
  undelivered notifications". House rule: an observed box is never written inside its own callback. The window is
  transparent for that frame (inline opacity + `data-placing`, both gone once placed): a suite that reads such a
  window's box in the frame it opens waits for `data-placing` to go. Suite: ro-loop-guard "owner" group.
- **THE PROBLEM REPORT JUDGES THE DEVICE LIKE THE STATISTICS WINDOW (#789 row 3, 1.89.1).** `sceneBudget.budgetSummary()`
  (the report's `scene-budget` section and the diagnostics bundle): profile `phone` on a phone (it used to say `vr`
  for any coarse pointer), and a frame time that IS the display's refresh is unjudged: the row keeps its value and a
  `display` line says why (`agentBudgetReport`'s rule). Unit sceneBudgetPhone, e2e quality-phone.
- **THE ASSISTANT'S TEXT FIELD STAYS ENABLED WHILE IT WORKS (fix-ai-chat-focus #793, 1.89.1).** A focused input that
  becomes disabled drops focus to `<body>`, so typed keys went to the viewport for a whole run (and a connector
  `assistant_task` handover, which also sets aiBusy). ChatAssistant: `disabled` only for an agent chat; `submit()` and
  `runPrompt` refuse a second send while busy (Enter keeps the text, the button still shows busy). Consent and
  permission focus rules are unchanged. Suite: ai-chat-focus.
- **NUMBER FIELDS DO MATHS (mac-number-maths, 1.89).** DragRow: a plain number still applies LIVE; text that
  `classifyNumberText` calls maths waits for Enter/blur and is evaluated by `$lib/numberMaths` (never eval). A relative
  edit (`+=`) on a multi-selection needs the owner's `onrelative`; without it a mixed field refuses it.
- **KEYBOARD PATH (mac-keyboard-path #715, mac-keyboard-path-2 #721, 1.89).** A pill row is ONE Tab stop:
  `use:roving={{ item, axis: 'both', wrap: true, selected }}` (keyboardNav.js); a `tp-seg` row is `use:roving={SEG_ROW}`.
  Arrows MOVE and never press (a pill press reapplies and replicates). roving's stop follows the pressed pill until the
  keyboard has been in the row, and re-applies when a row that mounted hidden is shown (ResizeObserver). A panel or
  window root takes `use:escapeReverts`: Escape in a plain text field reverts to its text at focus and blurs before
  `change` fires; it runs BEFORE a field's own (delegated) key handler, so a field with an Escape of its own says so with
  `data-own-escape` (or the action's `skip`); DragRow keeps its own Esc; the code editor is never touched; modal dialogs
  do not take it (their Escape closes and discards). The typing-field ring rule is `.tp-ui`-wide (focus.css);
  `colorAreaKeys` on ColorWrapper makes the picker's 2D area one stop.
- **SAFARI: AUDIO AND CLIPBOARD (mac-safari-fixes-1 #708, 1.89).** WebKit's AudioContext has a fourth state,
  'interrupted': resume through `audioEngine.resumeAudio` (`resumable` = suspended | interrupted), never a local
  `state === 'suspended'` check. A clipboard write must be ISSUED inside the click before any await: pass the slow part
  as a promised ClipboardItem value (`copyDiagnostics`, MomentDialog copyPicture).
- **THE BUILD'S FILE COUNT IS A PRODUCT LIMIT, AND ROLLDOWN'S DEFAULT SPLIT BLOWS IT (fix-export-files,
  1.74 hotfix).** An exported game copies every file `build/export-manifest.json` lists and itch.io refuses
  a zip of more than 1,000; 1.74.0 listed 1,056 (the count crept ~+30 a release) and EVERY export failed its
  own check. Rolldown splits shared code by which entries reach it, and ~230 `import()` targets count as
  entries, so the editor boot alone fetched ~570 chunks. `scripts/boot-chunk-groups.cjs` (rolldown
  `codeSplitting.groups`, wired in vite.config.ts) regroups BOOT code only, by its load signature (the
  pages that boot it + the lazy entries that fetch it on the other pages), then merges small groups within
  one set of boot pages: 684 files, and boot JS SHRANK (play -277 KB gz, editor -390 KB gz — the default
  split had folded lazy-only code into a 470 KB boot chunk). /play is PROTECTED from merges (a player
  fetches no editor code: play-entry §2 names chunks, so groups are named after their largest module the
  way rolldown names one; a merge that changed what /play fetches lazily went red there). Three traps it
  rests on: rolldown's group
  `includeDependenciesRecursively` (forced ON by kit's `preserveEntrySignatures: 'strict'`) drags a
  member's dependencies into whichever group is built FIRST, so groups get one entry each with priorities
  in dependency order; a style module left ungrouped rides into the first group importing it (app.css
  tied every page to the kit page's chunk); and a merge inherits BOTH sides' dependencies, so the closure
  rule refuses one whose dependency is not already loaded by every trigger of the merged group (without
  it the kit page's first lazy load pulled 4 MB of editor boot code). `export-manifest.cjs` now FAILS the
  build above 850 files — the fix for that red is fewer files, never a higher number. `TP_BOOT_CHUNKS=0`
  builds the old split for an A/B; the file's header lists its other debug env vars. The editor modules a
  player legitimately fetches on /play are ONE list, `PLAYER_PRIME_MODULES` in boot-chunk-groups.cjs: the
  build's `PLAYER_PRIMES` (paths) and e2e play-entry's `RUNTIME_PRIMES` (chunk names) are both built from
  it, and tests/unit/bootChunkGroups.test.js goes red if play-entry keeps a list of its own. A new module
  a player fetches on /play goes in that list only (export-primes-check).
  · **mac-export-file-diet (#720, 1.89)**: a second merge pass joins small editor-only boot groups that no PLAYER
  trigger fetches on /play. A player trigger is a lazy entry reached from /play's roots without passing through an
  editor surface; PLAYER_PRIMES mirrors play-entry's RUNTIME_PRIMES. The growth cap is 0, so every load a person can
  start fetches the same code. 900 -> 852 files. `TP_BOOT_CHUNKS_RELAX=0` rebuilds the old split (A/B a post-union red
  with it first). The build prints its headroom and warns from 890 files.
  · **vr-bootkeep-shrink (1.96)**: pass 2 also merges two editor-boot groups when a load EVERY player makes right
  after boot fetches both on /play (`AFTER_BOOT`, `primedMerge`): every `import()` of `src/lib/sdk/refs.js` (it runs
  them all in its module body: vrControls, addObjects, waterActions, physics, flowRuntime, ...) and
  `components/play/VRPanels.svelte` (Scene mounts it once the primed VR controls publish). A player fetches both
  anyway, so a session fetches the same code, and a rarer trigger of one (an agent's panel message, a VR panel) gets
  the other a little sooner. The merged group is named `vrBootShare` (not after its largest module) and play-entry
  allows it beside the runtime primes. Keep refs.js's imports unconditional (a conditional one would count as
  primed). `TP_BOOT_CHUNKS_VR=0` builds without the rule.
  · **artable-play-entry (1.96)**: with vr-primes-out (#973) refs.js no longer primes the VR controls, so VRPanels
  stops counting (`mountedBy`) and `vrBootShare` is only refs.js's own primes (addObjects, waterActions, ...).
  #977 had deleted `vrBootKeep.js` (#958's 23 static imports that keep the VR controls' editor-boot share on BOTH
  boots, for the file count); without the prime those ~23 modules split into ~25 groups again: 915 files, over the
  900 ceiling. A headset-only merge (vrControls + VRPanels + the VR panels as an "every headset player" load) is no
  way out: the modules are also reached by loads a flat player starts (agent panels, onboarding funnel, play stats,
  locomotion), which would each fetch ~250 KB more. So `vrBootKeep.js` is back (files over bytes, ~30 KB gz on
  /play). Measure a replacement offline: `TP_BOOT_CHUNKS_DUMP=f TP_BOOT_CHUNKS_GRAPH=1 npm run build`, then
  `classifyBootModules` on the dumped graph.
- **UI THAT LOADS ON FIRST USE MUST ANSWER WHEN ITS CHUNK IS HELD OR FAILS** (boot-diet-190 + fix, #809). Now an
  `import()` at first use: the gizmo orientation chip + `orientationActions` (`gizmo/orientationLazy.js`, on the first
  selection; the editor keeps GizmoControls STATIC via `gizmo/gizmoComponent.js`, so the first gizmo press never waits),
  the command palette (`CommandPaletteLazy.svelte`), the confirm dialog (`ConfirmModalLazy.svelte`), the touch layout
  editor (`TouchPlayControls`), the Modules manager (`ModulesManagerLazy.svelte`, mounts the first time it is open).
  RULES, each after `chunkReload.retryImport`: C1 a failed confirm chunk answers the pending question FALSE
  (`resolveConfirm(false)`) and clears the load; C2 while the palette is open and not mounted, a window CAPTURE keydown
  takes every key (Escape closes, the rest is dropped: with the chunk held, Delete removed the selection) and a failed
  load sets `commandPaletteOpen` false (the manager: the same); C3 a failed layout editor chunk calls
  `closeTouchLayoutEditor()`. `playGuestGate.js` loads when THIS peer enters Play with a policy installed
  (`cloudHooks.playGuestPolicyInstalled`, or the policy arrives during Play), NEVER on a message; not loaded = dropped
  (no queue, no default allow); a failed load stays closed until the next Play; a Stop during the load means it never
  opens. NOT LAZY ON PURPOSE: `exportView` (#797: no await before the view), `playHere.js` (`registerEditorStart`), the
  drag-time frame maths. BOOT LINES (`perf/boot-budget.json`): play 1730.0 KB, editor 2625.0 KB; the union measured play
  1728.7, editor 2619.0. TRAP for tests: hold or fail a chunk with CDP `Fetch`, not `page.route`. Suites: e2e
  `lazy-ui-held`, `gizmo-orientations` B0 (the first press after the first selection); vitest `playGuestLoad`.
  · STALE DEPLOY (1.92): `chunkReload.noteStaleCode` uses `showInfoToast('stale-code', ...)`, a sticky card outside the
  3-card cap, once per page, NEVER an automatic reload. `diagnostics.toastsUncaught` gives a chunk-load failure
  (`CHUNK_LOAD_RE`) no error card; the error report still files it.
  · 110-boot-diet (1.92): play 1732.5 -> 1728.3 KB, editor 2626.8 -> 2622.8 KB via the meshPartsBase, chipDock and
  photoWire splits; no line raised.
  · **A lazy group (vite.config `priority: 50`) must hold only modules nothing imports statically**: one static import from another file loads the whole group early (first-use-chunk, #946). `node scripts/check-lazy-groups.cjs` (CI, after boot-size) fails on a group in a boot set or imported statically by a file not listed in its `ALLOWED` doors, and names that file.
- **SVELTEKIT 3 SHALLOW ENTRIES ARE ASYNC, AND THEIR STATE IS A STRING (sk3).** Both history markers
  (play's `tpPlay`, the Back stack's `tpBack`) go through `src/lib/shallowHistory.js` and nowhere else.
  `goto(url, {shallow, state})` (and the deprecated `pushState`) push the entry only after an awaited route
  resolve, so a `history.back()` sent in the same tick pops the USER'S previous page — `afterShallowPush`
  waits for the push in flight, and `currentShallowState()` answers with the in-flight state meanwhile. The
  entry's state is `history.state['sveltekit:metadata'].state`, a devalue STRING (2.x had a plain object
  under `sveltekit:states`); `page.state` is set after an await in the router's own popstate handler, so a
  popstate listener reading it sees the entry it just left. `$lib` is OUR alias since sk3 (vite.config.ts
  `resolve.alias` + tsconfig `paths`); tsconfig's `include` mirrors kit 2's globs exactly — a bare
  `"tests"` pulls in every e2e `.cjs` and reads 55k errors.

- **RAPIER'S KinematicCharacterController COLLIDES WITH SENSORS unless the query passes `EXCLUDE_SENSORS`** — the
  walker treated every grass patch, flower bed, rug and trim of the 30c levels as a wall (33-scenes, suite
  walker-sensors). And a frame box MINUS a low leaf leaves a wall OVER a garden gate: the passage runs to the frame top
  and slivers under 2 cm are dropped (behaviorCore).
- **HEADLESS GPU SCREENSHOTS ON THIS MACHINE (ANGLE/Vulkan, RADV) CAN MISS TEXTURED KIT MESHES** while the canvas read
  inside the final render call shows them: compare frames with an in-render read, or on the software backend
  (33-scenes QUESTIONS #8); kit-instancing's same-picture check read 39 % different ONCE under load and passed alone.
- **A TOUCH TEST READS THE WALK'S PATH, NOT ITS END POSITION** (mac-walk-sweep). The walk is per second with a 1 s frame
  cap, so one long frame moves the player 6 m (12 m sprinting): asked only "is the body in it now?", a 0.5 m gem, a 0.9 m
  portal door or a finish-line sensor between two frame positions was never touched. The walk notes its own move
  (`walkPath.noteWalk`, after its collision: PointerLockControls' walk + fly steps, the VR stick walk) and each touch
  reader keeps its own cursor (`walkReader()`): kit pickups (`pathBodyDistance`), checkpoints/portals (`pathPoints`),
  player sensors (`sweptShapeHit`, rapier's shape cast; walked through = On Enter then On Exit). A teleport is not a
  walk move, so it crosses nothing; a new per-frame proximity test reads a walkReader too. `slideMove` sub-steps (the
  raster can only answer per point). The rapier walls needed nothing: the character controller already sweeps.
- **RAPIER'S CAPSULE QUERIES MISREAD THE 1000 m GROUND SLAB** (GROUND_HALF 500; size matters, thickness does not): a 0.3 m
  down-cast lands on its top 42 of 51 times, an overlap 14 cm deep reads false. The walker's step-down snap took it
  14 cm into the slab off a platform edge (walker-step-off 2.2 / 5.2) and the plain move sank 6-8 cm walking (4.2).
  `resolveWalk` judges each sub-step's end with a RAY (exact at any size) and redoes a snap / stands the feet back on the
  surface. Any other capsule query against the ground is still exposed (card in the mac-walk-sweep PR).
- **A WORLD THAT STOPS DURING PLAY TAKES EVERY WALL WITH IT** (mac-play-stop-walls). A level's walls are colliders of
  the world THIS peer steps, so any stop mid-Play left the player walking through them. Measured on gem-arena: a 7 s
  main-thread stall lifted A's frame-time EMA 137 -> 339 ms and the 78 F25 handoff moved the world to B (not faster,
  only not stalled); A walked to z -11.6 with no toast. Three rules now: (1) no handoff away from an initiator IN PLAY
  at all (`maybeHandOff`; the built-in flier collides there too since 30b P3, so the old walker-only guard missed
  it); (2) a stall is not slowness: the frame meter skips a lone delta over 500 ms (`simPace.nextFrameEma`) and the
  slow-step watchdog counts a step's own compute and resets after an idle gap over 500 ms measured OUTSIDE the step
  (`createSlowStepWatch`; a frame-gap rule would blind it to scenes whose steps are the slow part); (3) a stop the app
  makes during Play ('too slow', 'error') HOLDS the player (`charController.worldHold`: resolveWalk returns no step,
  collideRigStep takes the fly step back, look still works, no VR snap); Resume or leaving Play frees it, and after
  Resume the walker and the flier wait for the new world's first step. Not held: the 29-F race yield and a scene
  replace (the world is elsewhere; a hold could never end). A new automatic stop during Play goes through
  `announceSelfStop`. **EVERY TOAST IS INVISIBLE IN PLAY**: `<Toasts />` lives inside `#editor-chrome`, which Play
  (and an embed, a play link, the play entry) hides, so the "Physics stopped" toast never reached a player; the hold's
  Play half is the `world-held` notice of `PlayNotices` (up exactly as long as the hold, Resume button + P, since
  shortcuts stand down in Play). Anything a PLAYER must read needs a Play-visible surface, not a toast — see the next
  entry.
- **A TOAST A PLAYER MUST SEE PASSES `{ play: '<icon>' }`** (mac-play-notices; `showToast(msg, actions, {play})`,
  `showLastingToast`, `showToastById`, `showInfoToast`'s 6th arg, the cloud API's `toast`, the game shell's
  `seams.toast`). The toast, its timer and the notification history are unchanged; the words are ALSO queued in
  `lib/play/playNotices.js` (a svelte/store leaf) and drawn by `PlayNotices.svelte` (App AND PlayApp, after HudLayer at
  --z-hud): one at a time, transients ahead of stickies, at most 3 waiting, the toast's own lifetimes (5 s / 15 s /
  sticky until `dismissToastById`), a press or the close there also removes the editor's row, a Play stint's
  transients drop on entering / leaving Play. The set is a DECISION pinned by `tests/unit/playNotices` (connection
  lost / back / host gone, removed, a held world, a failed game save / load / level read, a script or module error
  that stopped the game, a peer's question that blocks play); an editor hint, an offer or an update note never passes
  it. The card drops below `[data-hud-avoid]`, `#play-join-card` and every HUD control (`dropBelow`), and carries
  `data-play-chrome` so a top-anchored HUD moves below it. It is STATIC on purpose (+1.8 KB gz on the play boot): a
  lazy chunk is two more build files and the export manifest sits at its 900-file ceiling. NO debugHooks ROW for
  it either: an `import()` of a module that is already boot code changes its grouping signature
  (boot-chunk-groups.cjs), and that one row regrouped the boot into +2 files and +0.9 KB on both pages. HudLayer's capture key
  listener leaves a focused `#play-notice` button alone (Enter / Space press it, not the ring). Not in VR (DOM):
  the in-scene notice is a follow-up card.
  **AN API NOTICE IS NEVER THE APP'S OWN CARD** (mac-play-notices-2): a module's / the cloud plugin's `api.toast`, a
  scene script's error and an installed module's load failure carry SOMEONE ELSE'S words, so they go through
  `appStore.apiToast(source)`, never `showToast`. In the editor (mac-play-notices-3) the toast row carries the source
  too: the card draws it as a line above the words with the kind's icon and EVERY button the caller passed, plain (the
  drawer's Toasts tab and the history entry name it as well); one source keeps at most `API_TOAST_PER_SOURCE` (3) rows in
  the stack, older ones stay in the history; a Script node's error is ONE live line per node (`apiToastLine`, updated in
  place with its history entry); app rows are untouched; suite `editor-notices-api`, unit `apiToasts`. In Play the line is queued with
  `source` = the REGISTERED name (the module's `name`, `setPluginInfo`'s, the scene's `currentLevel.name` via
  `setScriptSceneName`), which rides a module-private Symbol so no caller can forge it. The queue (`apiShape`) gives it a
  visible source line, the kind's icon, at most ONE plain button (label <= 20) plus the close, no key, never sticky, an
  `api:` key (it cannot replace an app line by speaking the same words), behind EVERY app notice, at most 3 queued
  (`PLAY_API_QUEUE`; drops counted in one console line a second). A new third-party entry point hands out
  `apiToast` — `tests/unit/playNotices` pins the four; suite `play-notices-api`. A `{ play: '<icon>' }` core call
  site must carry only the app's own words: wrap a third party's text and it is an API notice.
- **A GUEST'S WALLS ARE A QUERY WORLD OF ITS OWN** (mac-play-walls-guest). `world` exists only on the STEPPING peer, so
  every other peer in Play had no colliders at all: its walker fell to the 'plane' tier and walked through every wall,
  gate and step whenever the host's world ran (host in Play, or back in the editor with the run still going; measured
  4 m behind a 1.5 m wall). The walker, the built-in flier and a pack door's moving leaf now ask
  `physics.playerWorldRuntime()` (never `physicsRuntime()`, which stays "the world this peer STEPS" for every
  authority reader): the stepping world, else, while a PEER steps, a QUERY WORLD (`sim/queryWorld.js`) built from this
  peer's own scene with startSimulation's collider specs (every top-level object; sensors and water left out, the
  walker passes them), the bodies the other peer simulates and flow-animated platforms as KINEMATIC COPIES of their
  replicated poses, the ground slabs and the scatter. Stepped for queries only (no gravity, no dynamic, no events),
  rescanned every 250 ms or on a graph / revision / lock change (a row is rebuilt only when its key moved; the spec
  is measured only then), freed when we step, when the run stops, or 2 s after the last ask. A stepping peer that
  LEAVES leaves its walls (the query world stays until Play ends); a run that STOPS takes them, as from its own
  player. Nothing on the wire, no save, the owner unchanged. Touch judging was already per player (sensors 78 F10,
  kit pickups, checkpoints/portals): the PLAYER'S OWNER DECIDES, and the host never sees a guest's capsule (it lives
  in the guest's query world, which has no event queue), so nothing fires twice. A unit mock of `$lib/physics` for
  the walker must export `playerWorldRuntime` (vitest throws on a missing mock export, and the walker's catch then
  reads "no world"). Cost on the Mac, the Tavern: 368 colliders, ~0.7 ms a frame (step 0.09, scan 0.6 avg / 7 ms max
  every 250 ms), 393 KB of world state beside the host's 410 KB. `sim/queryWorld.js` is imported STATICALLY: a lazy
  import minted a chunk and the build's 900-file ceiling is exact.
- **AT PLAY ENTRY THE WORLD IS NOT THERE YET, AND UNDER LOAD FOR SECONDS** (mac-walls-load-hold). sim-on-play builds
  it after Play opens (imports, rapier, the build): 2.5 s solo on the Mac, 5 s at N=6, over 10 s on the Deck, and a new
  world answers no scene query until it has stepped. The built-in flier had NO wait (`collideRigStep`: no world = fly
  free) and the walker's was capped at 3 s, so a player who walked at once left the level through walls that did not
  exist yet (gem-arena A to z -15 in 3 s; play-walls-guest B through the wall in the world's first frames). Both now
  wait for a world that is 'coming' until it has stepped (the flier in a walk level also for sim-on-play's verdict; a
  fly scene with no world coming flies at once, 21-E6 parity); the caps are a 30 s net for a promise that never
  settles, because a start that is refused or fails already answers 'none'. A suite that measures walls waits for the
  world first; one that measures Play entry delays rapier (`page.route(/rapier3d/)`), not the box's load. A guest's
  wait (the query world) settles too: no query world once rapier is in answers 'none'. **RAPIER'S `init()` IS NOT
  RE-ENTRANT**: two overlapping calls instantiate the wasm twice and a world built between them dies on the second
  ("unreachable", "memory access out of bounds" from its finalizers, a walker on the 'plane'); `physics.warmup()` is
  single-flight (`sim/singleFlight.js`), so call it, never `RAPIER.init()` beside it.
- Play's start is `playStart.ordinaryStart` (pure) + `playHere.playFrom(here|look|point)`, hooked into
  `playMode.requestPlay` via `registerEditorStart` (`opts.asIs` skips it); gates embedMode, a joined session, isVRMode,
  fly scenes. A round sets the charController floor probe (`setPlayFloorProbe`) so the built-in walk's pin
  (`pinFloorAt`, with or without a world) and a walk Character Controller stand on the probed mesh floor. Start points
  come only through `playHere.startPoints()` / `playStart.isStartPointObject`.
- **A RUN WHOSE STEPPER LEFT IS TAKEN OVER, NOT ABANDONED** (mac-play-sim-successor). Only the initiator steps, so when
  it left (tab closed, reload, lost network) every other peer only cleared `remoteSimulating` and the dynamic bodies
  froze for everyone still playing (measured on #719: close / reload / play link / crash / offline, counter frozen,
  F25 never fires -- it only hands a run away from a PRESENT initiator). Now `physicsPeerDisconnected` of the stepper
  (its goodbye, or the reconnect window run out) arms `armSuccession`: every remaining peer runs
  `simSuccessor.pickSuccessor` on what it already holds -- players IN PLAY (own isLocked + `peerPlayModes`), no agent
  page, no viewer under a roles map (the cloud gate drops a viewer's `simulate`/`move`), never itself while its own
  signalling is down; an admin first, else the LOWEST id (29-F's tie-break, so a brief disagreement that starts two
  ends in the race rule's same winner). NOT `sessionHost`: null on the host, the host's id elsewhere = two picks. The
  pick starts through the F25 handoff path (`startSimulation({handoff})`) with the poses the move stream left it and a
  velocity per body from the stream's last two poses (`noteRunPose`, fed from peerHandler's `move` branch; a body the
  stream had stopped is at rest), announces with the ordinary `simulate` (+ `handoff: true`, no toast) and REPEATS it
  at 3/8/16/30 s for a peer whose own window on the old stepper ran longer (it `ignore`s a higher-id claim while it
  still watches the old one). 30 s hold against an automatic F25 handoff away. `takeOverVerdict` refuses while any
  stepper is known here. Nothing changes who is BELIEVED: receivers keep `simulateVerdict` as it was.
  **THE RETURNING PEER**: one that kept stepping its own run while ITS signalling was down (it never finalizes anybody
  while that lasts: `peerDrop.signalingHold` holds its window up to 60 s) gives the run up in `sendHandshake` BEFORE
  the `simulate` push (`yieldOrphanedRun`, the 29-F quiet yield) when the outage was its own -- it finalized the run's
  last peer within `ORPHAN_SIGNAL_MS` of a signalling loss, or the heal of a link down >= 10 s -- and adopts the room's
  run; nobody stepping 5 s later re-runs the pick. Without it the lower id would take the world back. After an outage
  longer than the window nobody relinks by themselves (by design): the player reconnects, and when both sides hold
  work the ROOM's side is asked share-or-stash (an editor toast) and withholds the game's moves from the returning
  player until it is answered (sessions.gateHolds) -- a card: unseen while that player is in Play. The notice ("The game's host
  left. <name> now runs it.") is `showToast(..., { play: 'users' })`, #717's Play surface, and only after a gap > 3 s
  (`stepperSeenAt`, refreshed by each pace round while the link is up); a goodbye is seamless and silent. Debug:
  `physics.successionDebug()`, `physics.maybeTakeOverSimulation()` (the refusal). Suite `play-sim-successor`.
- **A STEPPER WHOSE PAGE WENT AWAY HANDS THE WORLD OVER, AND A SILENT ONE IS REPLACED** (phone-host-handoff; `simAway.js`, a
  leaf that imports nothing). A phone host that switches apps has a hidden tab: no frames, so no steps, maybe a frozen
  page, but its links stay UP, so the successor rule above never fired and the game stood still for everyone. Three rules.
  (1) THE AWAY HANDOFF: in its `visibilitychange` (hidden) / `pagehide` / `freeze` handler the stepper hands the world
  through the F25 path (`hostAway` -> `handOffTo`: `simhandoff`, settling moves, stop, one ordered connection) to
  `pickAwayTarget` of the FRESH votes: a desktop first (`simvote.dev`, `deviceOf`), then the fastest frame, then the
  lowest id. A hidden page does not vote, so a voter is visible by construction. It ignores the in-Play, carry and
  successor-hold guards of `maybeHandOff` (a page that is away walks nowhere). A PAUSED run moves too, still paused
  (host-away-followups): `simhandoff.paused` -> `startSimulation({handoff: {paused}})` starts paused and says so on its
  `simulate`; only to a voter that sent `simvote.takesPaused` (`awayVotes`: an older build would run it), else it
  stays. `applySimVote` keeps `dev` (`readDev`; before, it was dropped and "a desktop first" never applied). (2) THE SILENT
  STEPPER: every vote round the stepper sends `simulate` + `beat: true` ONLY IF A STEP RAN in the last `BEAT_STEP_MS`
  (a hidden tab's timers still fire; a timer alone proves nothing). A spectator that has heard a beat from this stepper,
  with the link open, and then no beat and no body move for `SILENT_MS` (5 s) runs `deposeSilentStepper` -> the
  ordinary `armSuccession`. A PAUSED stepper beats on its timer and is judged the same way; its run moves paused
  (host-away-cards). A stepper whose `linkaway` said hidden more than `SILENT_MS` ago is silent too, beats or not
  (`stepperSilent({awaySince})`, paused-handoff-edges: a hidden, not frozen, paused page whose handler did not run beats
  on). Never judged: a stepper that never beat (an older build), by a hidden page or one whose own round timer was late. A beat from the watched stepper is NOT a claim (`applySimulate` returns early).
  (3) THE EPOCH (`startEpoch`): a run that MOVES house (away handoff, succession: `startSimulation({handoff})`) sends
  `epoch` = one above the highest this peer has seen; a person's own Play sends the highest seen (at least 1), so a
  forced second Play beside a live run stays EQUAL and the lower-id rule decides (game-football 7.6-7.8 went red when
  every start bumped it). `simEpoch()` rides the handshake pushes too. In `applySimulate` the HIGHER EPOCH KEEPS THE WORLD, over the lower-id verdict, for the
  two steppers and for a spectator choosing between them; equal or absent epochs leave `simulateVerdict` as it was
  (the simultaneous-start race, older builds). A page back from more than `AWAY_GAP_MS` without a step HOLDS its
  steps `RESUME_HOLD_MS` (`resumeHoldMs`, in `step`), so the successor's claim queued while it slept is read before
  it sends one stale move; then it yields quietly (the 29-F yield) and adopts. NO TAKE-BACK: the returning host joins
  the run. Kit and module authority follow the physics stepper, so they move with it. With NO run on, AN AWAY PAGE
  STANDS ASIDE as the kit authority (host-away-followups): `pickAuthority` takes `away` (ids whose last `linkaway`
  said hidden, `peerHandler.awayPeers`, plus this page while hidden; a page also sends `linkaway` hidden on `freeze` and
  its state on `resume`), dropped from the admin, incumbent and smallest-id tiers (everyone away = the rule as it was;
  the initiator tier is not judged, the run moves itself). No take-back unless nobody wrote the kit doc meanwhile.
  A PAUSED RUN STAYS PAUSED BY EVERY PATH (paused-handoff-edges): the leave path (`physicsPeerDisconnected`) arms the
  succession with the paused flag too, and `pickSuccessor({paused})` prefers a page that keeps it paused (`pausedTakers`:
  every page notes each broadcast vote's `takesPaused`; this page counts). An older build starts it RUNNING, so it is
  the pick only when it starts anyway (`olderStarts`: the stepper LEFT, the older page arms by its own rule, and a second
  start here would be a race it wins on the lower id) or nobody else can; then `resumes: true`, and the peers that
  adopt its running start say "... now runs it on an older version of the app, so the game is running again" (always,
  not only after a gap; `successionDebug().resumedByOlder`). Silent / away stepper: an older build never judges it,
  so the first taker in the same order takes it. THE FROZEN CASE: that older page still believes the frozen stepper, so
  when its link ends the older page's leave path starts the run RUNNING with no epoch, beside the taker's paused run.
  No epoch = the lower id decides (`epochVerdict` null): the taker keeps the run and tells the older page, or (older
  page has the lower id) the room runs again. That one flip cannot be refused (the lower-id rule is the only one both
  builds share; keeping against it would be answered by a keep, for ever), so it is SAID: `applySimulate` asks
  `simSuccessor.olderResumesPaused` BEFORE the yield stops our run, and `noteSuccessor(…, olderResumed)` shows "The
  game was paused. ... running again" on the yielding stepper and on every adopting spectator, in place of the race
  toast and "is simulating physics" (counted in `resumedByOlder`; unit pausedFrozenLeave). Debug: `successionDebug().away`. Suites: play-sim-successor-away
  (visibility emulated, frames held) and -frozen (the page's JS stopped by CDP's `Debugger.pause`; `Page.setWebLifecycleState` does not freeze a page
  with live peer links), each with and without the handler, plus the paused (`awaypaused`, `frozenpaused`,
  `frozensilentpaused`, `awaysilentpaused`; leave suite `leavepaused`) and no-run
  kit authority (`awaykit`, `frozenkit`) cases.
- **A LEVEL WITH NO DYNAMIC BODY STARTS NO SIMULATION, so its walker collides with nothing** — every kit level ships a
  crate or a barrel for that reason (levelTemplates unit test).
- **A sliced load changes what "right after" means.** Since 33-scene-load, `applySession` empties the objects before
  it replaces the HUD and the play block, so a check that reads `isGame` the instant the objects are gone reads the
  OLD scene (scene-switch-clear 4.5 on the union) — wait for the state, never for the first observable side effect.
- **A two-page "in phase" check must compare CLOCKS, not poses**: reading a pose on each page in two evaluates compares
  frames rendered hundreds of ms apart on a loaded box (animated-models was red 3/3, the lane branch included); tick +
  read the clock + wall time in ONE task per page.
- **A HEADSET'S EYE BUFFER IS NEVER LOWERED** (`XR_FRAMEBUFFER_SCALE = 1`, 31-integrate). 31-perf handed three a
  0.85..0.5 framebuffer scale for the NEXT session after any session that reached the governor's resolution steps,
  and every panel's text went soft ("ALL text in VR menus became blurry") while the panel textures were unchanged.
  Suite vr-panel-sharpness measures the board's text edge energy at the scale the next entry gets.
- **AN INSTALLED USER MODULE NEVER UPDATES ITSELF.** A Quest that installed Waves 2.1.0 for the 1.17 preview kept it on
  the 1.18 preview, and its 1.17 bug read as a 1.18 regression. A scene asking for a NEWER version than installed now
  gets an Update offer in the load prompt (`classifyRequirements().outdated`, suite module-update-on-load). When a
  device report contradicts the union's tests, ask which MODULE VERSION the device ran before bisecting.
- **A VITE STARTED INSIDE `e2e-slot` INHERITS FDS 8/9 AND HOLDS BOTH MACHINE-WIDE E2E LOCKS**
  (every lane's suites blocked ~2 h on 2026-10-01). Start a dev server from a plain shell with
  `8>&- 9>&-`, never from inside an e2e-slot command.
- **A LEGACY-MODE TEMPLATE CALL `fn(x)` IS UNTRACKED BEYOND ITS ARGUMENTS** — VRMenu's
  `sectorColor(s.entry)` read `$vrHovered` inside the helper, so no sector ever repainted (stick
  OR ray). Pass the store value as a parameter.
- **A `$state` (deep) PROXY OVER THREE OBJECTS IS A PER-FRAME COST**: ModuleContent.svelte held
  module groups in deep `$state`, so every frame walked them (`deep_read`) — 88% of Waves' CPU, the
  1 Hz Dungeon Realms hitch. `$state.raw` for anything holding scene objects.
- **`a ?? b + '/'` IS `a ?? (b + '/')`** — the integrate's MODULES_REPO env override in helpers.cjs
  lost its trailing slash and every suite "had no zips". Parenthesize a `??` whose result is
  concatenated.
- **HELPER_LAYER MUST NEVER BE 1 OR 2: three's WebXRManager gives the LEFT eye layer 1 and the
  RIGHT eye layer 2.** Helpers on layer 1 drew into ONE eye in a headset — the Quest report "in the
  middle of the world I see the light source helper, and only with one eye" (Towers, Stars Room,
  Football). It is 30 now.
- **three's `Euler.toArray()` IS `[x, y, z, 'XYZ']`**, and 27-A's wire validator accepted a
  rotation of 3 or 4 FINITE NUMBERS only — so every `move` from the gizmo, Align to ground, an
  Explorer drop and a dozen other senders was refused on arrival (`invalid:move`) and the peer kept
  the old pose. `isQuatOrEuler` takes the order string now (suite move-wire-shape).
- **A BLANKET SHAPE RENAME HITS EVERY KEY OF THAT SHAPE.** Unifying `play.spawn {pos}` ->
  `{position}` with a textual `{ pos: [` replace also rewrote the level defs' camera `view: {pos}`,
  and the authoring script died in the page (`reading '0'`) — the next suite would have been the
  first to notice. Rename by the owning key (`spawn: { pos:`), and author once after any rename.
- **A rapier collider with no body is FIXED AND SOLID.** The character controller's capsule was
  `world.createCollider(capsule)`, teleported with the camera each frame: it depenetrated whatever
  it was moved into and stood as an invisible pillar where the player last was. Harmless while
  only walk mode made one; 30b's collideRigStep made every desktop Play + sim session drive it,
  and a crate was flung 8 m before the first knock. A query shape takes `.setSolverGroups(0)`.
- **A THIRD SOFTWARE-GL PAGE BOOTS PAST setupPage's 30 s ON THE 1.17 UNION** (7 s on round 1,
  first bad from the vr-play merge in a noisy bisect) while its boot programs, draw calls and boot
  script are identical — the page waits in shader links behind two pages saturating the shared
  SwiftShader process. Three-page suites launch on the GPU backend (`h.GPU_ARGS`; modules:
  `E2E_GPU=1`), where all three boot in < 2 s. Root cause still owed.
- **An ADDITIVE burst vanishes against a bright sky** — pair it with a normal-blended one
  (Towers' ring puff). **A banner at a round's END doubles the results panel** — the panel carries
  the words.
- **A module effect/click on a Quest cannot rely on the DOM HUD**: core draws no DOM HUD in a
  headset, so a Start button that only exists there left Waves' round unstarted and "the enemies
  do not move" (30b-waves P0). vrGamePanel is core's answer; a module may still add its own board.
- **Known, not fixed (30c pack lanes):** a nested import (a Group with children) doubles its
  offset on peers (the receiver parents it under the import root and adds the root position again
  per level — kits ship FLAT to stay clear), and a `move` landing while the peer still shows the
  loading placeholder is lost.
- **`TubeGeometry` HANDED A 2D `Shape` BUILDS EVERY VERTEX AS NaN** — its Frenet frames come
  from Vector2 tangents. Untangle 2.1.0's amber rim never drew, and worse, the board group's
  `Box3.setFromObject` read NaN, so the object list's "Frame it" flew the camera into NaN and the
  audio listener threw every frame. Sweep a closed `CatmullRomCurve3` through the shape's
  `getSpacedPoints` instead. The tell: `setFromObject` on a module group returns NaN bounds.
- **A rAF TIMESTAMP IS THE FRAME'S START, WHICH CAN PRECEDE THE CALL THAT SCHEDULED IT.** A tween
  computing `(now - started) / duration` gets a NEGATIVE elapsed on its first frame, and with a
  0 ms duration that is ±Infinity/NaN (`objectActions.flyTo(…, 0)` parked the camera there for a
  frame). Clamp t to [0, 1]; a test reproduces it deterministically by stamping the first frame
  20 ms before the call (object-list-modules 5.0).
- **A HUD TEXT BOX IS A FLEX ROW, SO `text-align` ALONE NEVER CENTRED A SINGLE LINE.** The
  anonymous text item shrank to its words and sat flush left in every game menu whatever `align`
  said; the row takes `justify-content` from the same `align` now (text/timer, 30-visuals-core,
  guarded in game-towers). Modules laid their 1.16 menus out left-aligned to dodge it (DEVX #28).
- **A perRound LATCH READS UN-SET THE INSTANT THE ROUND ENDS**, so a Round-over screen must read
  STORED values (Store Value `max` + a `set` 0 on round start — `max`, because a sensor re-firing
  after the round writes 0). The old Towers "your best tower" line always read 0 m for this.
- **PARTICLE EMITTERS ARE COUNTED PER PAIR**: one particle node wired to 24 selectors is 24 of
  the scene's 8. Pool ONE emitter on an anchor a Script node moves onto the object just hit (the
  Stars Room burst).
- **`--use-angle=gl` IS SWIFTSHADER ON LINUX.** The authoring script rendered every Games-tab card
  in software until roadmap 30; it now uses helpers.cjs's per-platform backend and PRINTS its
  GPU. Trust no card size or pixel number whose run did not say which GPU it was.
- **EVERY TOP-LEVEL OBJECT IN objectsGroup BECOMES A FIXED PHYSICS BODY, and a decoration GROUP's
  default collider is the box of all its children** — a stadium's `Arena` group was one invisible
  wall around the pitch. Give such a group an explicit custom collider (or none).
- **DESKTOP PLAY SPAWNS AT Scene.svelte's FIXED `<Player position={[0, 2, 3]}>`** outside a
  dungeon, whatever the def's `view` says (modules DEVX #27) — keep that eye line clear.
- **THE EDITOR GRID DRAWS AT y = 0**, so a floor whose top is exactly 0 z-fights it (it showed
  through the football pitch). Put a floor's top a hair above; the custom sky's ground disc sits
  at -0.01, under the grid. The grid is hidden in Play since 1.17.
- **A FLAT GROUND DISC ENDS IN A BAND, NOT A HORIZON**: past the arena a solid ground reads as an
  olive strip under a plain sky. Close the fog in past the play space (Towers: near 16, far 75)
  so the ground fades into the sky's own haze colour.
- **THREE LANES NUMBERING ONE LIST FROM THE SAME BASE COLLIDE.** Each modules lane appended
  DEVX-REQUESTS rows from #26; the merge renumbered them (#26-28 visuals, #29-32 untangle,
  #33-35 audit). A merge that auto-resolves a numbered list silently duplicates ids — read it.
- **jsDelivr PARSES `@v2` AS A SEMVER VERSION, AND A VERSION IS NEVER RE-RESOLVED.** The scenes
  feed is `scenes@v2` and the serving ritual retags `v2`; jsDelivr's data API lists the repo as
  `versions: ["1","2"], tags: {}`, the response says `x-jsd-version-type: version`, and a
  version's files are cached permanently — `purge.jsdelivr.net` reports `finished` and changes
  nothing (measured: 16 h and four purges after the Jam Room retag the index still listed three
  games while `@a5ebe8f` and `@main` listed six). `@main` resolves as a BRANCH (≤ 12 h cache,
  purgeable). So a moving ref on jsDelivr must be a branch or a tag name that is not a
  version (`format-2`); `packs@v1` has the same trap waiting. Core ticket #230; the deploy-time
  unblock is `VITE_SCENES_BASE=…scenes@main` (what `contentBase()` exists for).
  **29f CLOSED IT BY MEASUREMENT**: a plain TAG named `format-2` (scenes, at a5ebe8f) and
  `format-1` (packs, at 03b9568) are reported `x-jsd-version-type: branch` with
  `s-maxage=43200`, while `@v2`/`@v1` carry `cache-control: immutable` for a year — so the
  tag form works and no branch was needed. `SCENES_BASE`/`PACKS_BASE` default to the
  `format-N` refs now, the three games suites' feed fallback with them, and
  `tests/unit/contentBase.test.js` reads both source files and refuses any fallback whose ref
  matches jsDelivr's version rule (an optional v, then dotted digits, nothing else). `v1`/`v2`
  are DEAD refs, left where jsDelivr first resolved them for the builds that shipped against
  them. Production keeps the cloud `.env.deploy` `VITE_SCENES_BASE=…scenes@main` override until
  the core release carrying this ships; the scenes/packs READMEs and cloud's
  `.env.deploy.example` teach the new ritual. THE EDITING TRAP THIS FOUND: a JS
  `String.replace(from, to)` with a STRING `to` expands `$\``, `$'`, `$&` — a doc edit whose
  replacement text quoted a regex ending in `$` followed by a backtick pasted 2255 lines of
  this file into itself. Use `split(from).join(to)` for literal replacement.
- **A jsDelivr BRANCH ref is `max-age=604800` IN THE BROWSER** (s-maxage 12 h on the CDN), so a list fetched with
  the default cache mode stays a week old on any device that already opened it — 1.19.0's new General levels were
  invisible there while a fresh browser (the production proof) saw them. Every CDN LIST goes through
  `contentBase.fetchIndex` (`cache: 'no-cache'`, a 304 on the ETag when unchanged); content a list points at keeps
  the default cache. `updateCheck` calls `markContentStale()` on a new version to re-open the per-session memos.
  Suite `content-index-cache` runs a REAL local HTTPS CDN (host-resolver MAP + SPKI-pinned cert) because
  page.route turns the HTTP cache off; vitest `contentIndex` refuses a bare `fetch(`${X_BASE}/….json`)` in src.
- **flowbite-svelte's `Button` FREEZES its class string at mount.** `Button.svelte:34` reads
  the theme through a DESTRUCTURING `$derived` declaration, which evaluates its object ONCE
  — so a button BORN disabled wears `cursor-not-allowed opacity-50` forever, even after its
  `disabled` prop genuinely flips off (the element attribute is a separate, reactive
  derived, which is why it still ENABLES while still LOOKING refused). Both storage-modal
  buttons were born disabled (the modal opens mid-scan, nothing ticked), so two user
  reports were ONE bug. Key any state-dependent paint off `:disabled`/`:not(:disabled)`,
  the reactive half. Every `<Button>` whose `disabled` can change is affected — app-wide
  survey still owed.
- **An INVALIDATION KEY must name the thing whose change should invalidate.** The storage
  modal's selection was wiped by an `$effect` comparing `scan.at` — a fresh `Date.now()`
  written by EVERY scan, including scans whose row list came back byte-identical. Since
  the panel stays interactive on the previous reading while a scan runs (seconds, on a big
  store), any tick made in that window was silently discarded — "Reclaim never enables".
  Reconcile against the ROWS (keep ids the new reading still lists), never against a clock.
- **TWO LANES CAN EACH BE CORRECT AND COMPOSE WRONG — the enumerated-roots edition.**
  `placeStillThere` (mounts lane) listed the pinned pseudo-roots by name; the bin lane
  pinned a NEW root (`deletedlog`) the same day; git merged both textually clean and the
  list was one name short — cancelling an unmount from the Deleted log dumped you at the
  Library. It tests the SHAPE now (a library folder id is a uuid, so "not uuid-shaped and
  not a `vol:` key" IS the pseudo-root test) and the guard walks EVERY pinned root so the
  next one is covered by construction. Neither branch's suite could see this; only the
  merged head could — run the battery on the MERGE, not just the branches.
- **A guard that saves INTO a store the guarded action then WIPES is a lie.** A project
  Open replaces the whole library, and `guardSceneReplace`'s Save option writes the scene
  into that library — destroyed moments later. Such a path must fold the unsaved-changes
  fact into its own confirm and point at an escape hatch that SURVIVES (Save project: a
  session is its own idb record, never a library file). And use `sceneAtRisk()`
  (sceneOpenGuard) for the predicate, never `$sceneDirty` — the store is throttled 2s and
  misses the unnamed-with-content case; the first draft of the fix reproduced the exact
  documented lost-work bug by reading the store.
- **A movement keydown guard must include ALT.** editorNavigation guarded ctrl/meta only,
  and the #183 shortcuts are Alt-aware — so Alt+E toggled a panel AND flew the camera
  (KEYS = w,a,s,d,q,e; measured 2.5-3.0 units per held combo). A modified press is a
  COMMAND, never movement. The KEYUP stays unguarded (the Ctrl+V push-to-talk rule:
  guarding it strands a key held down when the modifier arrives mid-hold).
- **e2e: the runner kills a suite at 8 minutes** (`tests/e2e/run.cjs:26`). Since 1.89 (mac-test-health-2b, #711) it
  is no longer silent: a suite cut by the cap prints a FAIL line naming the cap and run.cjs exits non-zero. Before
  that there was no FAIL line, "N suites in 480s", the axe simply fell mid-check. explorer-mounts read as
  a mysterious red at 117 PASS when uncapped it was 137/137 in 708s. SPLIT the suite on
  measured per-section runtime (never raise the shared budget — it hides the next suite to
  outgrow it). Note `npm run e2e -- explorer-mounts` matches BOTH split files; use
  `explorer-mounts.test` for one. Related: NEVER pipe a suite run through grep — it
  destroys the `FAIL <check>` lines that distinguish a dying suite from a disagreeing
  check; redirect to a file and grep the file. And a 4-suite net taking 8774s is a
  SATURATION reading, not a result (the same suite passed in 96s serially).
- **SessionsManager test hooks**: only LIST rows carry `.session-row` (a grid card is
  `.session-card` alone) and the view is a REMEMBERED pref — PIN it with
  `#session-view-list` before locating rows. An absence check (`count() === 0`) must be
  PAIRED with a presence check on the same element or it passes green against a row that
  never rendered. `bottomDockActive` lives NAMESPACED on the debug hook
  (`__stores.bottomDock.*`), not spread like appStore. The Explorer identity chip exists
  only while the Explorer is MOUNTED, and suites open it with a CLICK (a toggle) — drive
  `explorerClose` + `bottomDockActive` instead.
- **Vite watches `tests/`** — deleting or editing any test file while a suite is in
  flight takes the run down with `<vite-error-overlay> intercepts pointer events`. A
  fresh worktree has NO `certs/` (gitignored): vite serves plain HTTP and every https
  fetch reads 000, which looks exactly like a dead server — copy localhost.crt/.key
  from another checkout. The session SCRATCHPAD is shared across parallel agents in one
  session — use lane-unique filenames or one overwrites another mid-run.
- **A mount SAVE is several awaits long, so an edit made DURING one is not in the bytes
  being written** — clearing `dirty` unconditionally marks it saved. Volumes carry a
  `rev`; the save captures it and only clears `dirty` when nothing moved underneath
  (the held-body `lastWritten` rule, one store over).

- **ConfirmModal RESTORES FOCUS AFTER the thing you open next mounts.** Chain "answer the
  app's one truly modal dialog, then open an input" and the input looks ready while every
  keystroke goes to the restored focus target. Wait for the modal's own button to LEAVE
  THE DOM before arming the next surface — never a timer (300ms won idle and lost inside
  the full suite). Found wiring Save-&-connect's naming flow after showChoice.
- **A SUITE THAT PASSES WITH SECONDS OF HEADROOM AGAINST THE 480s RUNNER CAP IS A COIN.**
  scene-isolation measured 449/469/479/480s with one more section in — the last run was
  killed AT the cap. Move the section to a cheaper suite (connect-states got the dial-ask
  mechanics on the one-page stub) rather than trimming waits to sneak under.
- **CONSENT MUST BE RECORDED BEFORE THE WRITE THAT PUBLISHES IT.** `publishSceneVersion`/
  `commitManifest` IS the broadcast, so a `noteSceneOpened` placed after it scopes out
  the very version it was meant to release — and nothing sends again until the next
  manifest write. Measured: the host's document stayed {Foundry, Forge} after the joiner
  saved Vault. The general form: when a filter reads a set and the publish is synchronous
  with the act, the set must be written first.
- **A HASH IN `currentLevel` MEANS "THESE ARE THE BYTES I LOADED", and adoption must not
  claim it.** Every reader treats it that way — the Explorer's "Open here" refuses the
  scene you are already in by hash, `publishCurrentIfChanged` places versions beside that
  item. A joiner ADOPTING the host's scene identity loaded no file: storing the host's
  hash made the derived remote-scene card answer "you are already in it", so the bytes
  could never be fetched (three checks red). Adoption stores the NAME and nothing else —
  fileHandler's loose-scene shape — and `unsaved` is a fact about THIS MACHINE, which no
  arriving document can settle.
- **A RE-SYNC REQUEST IS NOT A JOIN, and the receiver cannot tell unless it is told.**
  travelling into a room re-requests full state, and a traveller HOLDS objects (the scene
  file it just loaded) — which reads exactly like two worlds merging, so every walk-in
  popped share-or-stash on the whole room. The re-sync's getobjects carries
  `arriving: true` (additive; absent = false): it can only skip a merge question between
  peers already agreed to be in one room, and records no verdict.
- **FORK 3'S CARRY SEMANTICS MAKE A PULLED gameState ALWAYS LOSE.** travelToLevel
  re-asserts the traveller's carried state through gameStateRestore, which re-stamps
  Date.now() ON PURPOSE — so a getgame added to the arrival re-sync was measured INERT
  (the room's reply is always strictly older and always refused). That is the fork
  working, not a gap: the traveller keeps its carried state and the room's NEXT
  transition reaches it. When adding a puller for latest-wins state, check who re-stamps.
- **WHEN A FLEX ROW OVERFLOWS, WHAT FALLS OFF THE END IS WHATEVER IS LAST IN THE MARKUP —
  and in a window header that is the way OUT.** The preview window loses its close button,
  the floating Explorer its dock AND its close. So a narrow header needs a RANKING, and the
  test of one is not "does something hide" but "is the exit still there when it does". The
  ranking that works puts the expendable pieces first (a zoom trio the wheel already does,
  a search box beside the grid it searches, a window's own name while you are looking at
  it) and pins the ones you navigate with. MEASURE IT WITH A ResizeObserver, never a media
  query: a floating window is resized by its own grip and can be 240px wide on a 1440px
  screen. A container query reads the right box but brings containment that makes the
  element a containing block for `position: fixed` descendants — the transform/
  backdrop-filter trap by another door, and these headers host menus.
- **A GROUPED WINDOW IS PLACED BY ITS GROUP, AND `dragWindow` HAS TO BE TOLD.** dragWindow
  re-clamps a window from ITS OWN stored rect on a hidden -> visible transition, and a tab
  switch is exactly that transition (a group hides inactive members with `display: none`).
  So the revealed member jumped back to wherever it last floated while the tab strip stayed
  on the group rect — measured group (160,120), Explorer (160,120), node editor (120,90),
  its own `defaultRect`. Worse, `applyGroups` re-derives the group rect from the ACTIVE
  member, so once a misplaced one had been shown, switching BACK moved the strip to ITS
  position and stranded the other. `applyMember` stamps `data-tab-member` and dragWindow's
  reveal stands down for it — a data attribute, not an import, since dragWindow already owns
  that node; windowTabs clears the flag on every path a window leaves a group by, or a
  torn-off window can never be revealed properly again.
  THE MEASUREMENT LESSON: four rounds of checks missed this because they all measured the
  member against ITSELF (does its header overflow, wrap, keep its last button, sit under the
  strip) — every one of which is true of a window that is simply in the wrong place. Compare
  the strip to the window it is supposed to be sitting on.
- **ZERO IS NOT A WIDTH.** A tab group hides its inactive members with `display: none`, and
  a hidden element measures 0 — so any layout that reacts to its own measured size sees
  0px for every member behind a tab and trips every threshold at once. Keep the last real
  measurement until there is a new one: zero means "not on screen", which is a different
  fact from "there is no room".
- **A TAB GROUP'S MINIMUM IS THE WORST CASE ACROSS ITS MEMBERS, not a constant.** A group
  is ONE box showing one member at a time, so a size that suits the member on screen can
  wreck the one behind it — and you do not find out until you switch tabs, by which point
  you have forgotten what you resized. Members declare `minW`/`minH` through `tabbable`
  and `groupFloor` takes the maximum of those, of what the tab strip needs to show its own
  tabs, and of the floor below which no window is usable. The node editor declares
  460x320; at the old flat 260 its palette, toolbar and canvas had nowhere to be.
- **A GATE THAT DISABLES THE GESTURE THAT WOULD UNDO ITS OWN STATE STRANDS THE USER.**
  Image panning was gated on `zoom > 1` — sound, since an image smaller than its frame has
  nothing to pan — but pan to a corner, zoom out, and the picture sits off to one side with
  the only gesture that could recentre it switched off. Ask whether the state a gate
  excludes can be REACHED from a state it permits; if it can, the gate has to survive the
  trip.
- **A COUNTER THAT GAINS A DIGIT MOVES EVERYTHING AFTER IT, and `tabular-nums` alone does
  not fix it.** Equal-width digits make 1/25 and 8/25 measure the same; they do nothing
  when 9 becomes 10. Reserve the width of the WIDEST possible value — for "n of N" the
  numerator can never exceed the denominator, so it is `String(of).length * 2 + 1` in
  `ch`. Reserve rather than PAD: padded text is left-heavy and reads as a typo, while a
  centred number in a fixed box reads as a counter. Measured on the preview's file walk:
  4.79px of movement without it, under the cursor of the button being clicked.
- **A FRAME -> SECONDS -> FRAME ROUND TRIP IS NOT THE IDENTITY, and the first casualty is
  frame 123.** A step converts a frame index to seconds (`n / fps`) and any readout
  converts it back (`t * fps`); in binary floating point `123 / 30` is 4.1 and `4.1 * 30`
  is **122.99999999999999**, so the frame read back is one LOWER than the one just
  written. A stepper that computes its successor from that reading is then wedged: every
  press does exactly what it was told and lands in the same place. Reported as "holding
  '.' hangs after ~150 frames", reproduced on the user's own 456-frame FBX stopping dead
  on 123 of 456 — nowhere near the end of anything. `frameAt` floors with a `1e-6`
  epsilon. It survived a green suite because a 60-frame fixture ENDS before the first
  index where the arithmetic slips, which is the general lesson: a fixture shorter than
  the first failing case proves nothing about it.
- **DUPLICATE DOM ids ACROSS COMPONENT INSTANCES ARE HARMLESS UNTIL A `<label for>` MEETS
  THEM.** Every preview window renders the same settings pane, so two open cogs put two
  `id="preview-passthrough"` elements in the document — and `<label for>` resolves to the
  FIRST match anywhere on the page, whatever component it belongs to. Clicking the second
  window's label toggled the FIRST window's setting, which only became visible once those
  settings became per-window. Two consequences worth carrying: a multi-instance component
  must either scope its ids or guarantee one instance renders them at a time (the cog is
  now single-open, which is also what the user wanted), and a bare `#id` in a suite can
  resolve twice — `#audio-volume` matches the preview window's player AND the Properties
  pane's, which is a strict-mode failure waiting for whoever writes the next check.
- **A FUNCTION CALLED SYNCHRONOUSLY INSIDE AN `$effect` REGISTERS ITS READS AS
  DEPENDENCIES — even a render loop.** `ModelPreview` defines `loop()` inside its effect
  and CALLS IT ONCE at the end of the body; that first call reads `autoSpin`, so the effect
  depended on a prop nobody meant it to, and toggling the checkbox tore the WebGL context
  down (`forceContextLoss`) then asked the same canvas for a second one, which returns
  null. Every later frame drew NOTHING. The rule is not "props read in a closure are
  untracked" — it is "reads that happen during the effect's synchronous run are tracked,
  wherever the code for them lives". Hold such a value in a plain `let` that a separate
  one-line `$effect` keeps current (`spinNow`), so the render effect depends on nothing.
  MEASURED: a frame of the body went 67088 -> 4468 bytes with the prop read restored.
- **A CANVAS ELEMENT OUTLIVES ITS CONTEXT, so checking the element proves nothing.** The
  round-12 guard for the bug above compared `canvas.width` and the element count across a
  toggle — both survive a teardown, only the CONTEXT dies, so the check could not have
  failed. Anything that asks "is this still rendering" has to look at PIXELS.
- **`opacity` ON AN ANCESTOR APPLIES TO ITS WHOLE SUBTREE AND CANNOT BE UNDONE LOWER
  DOWN.** This decides where a fade may live, and it took the preview window three
  attempts: on the body against an opaque panel it can only darken (nothing behind it); on
  the ROOT it works but takes the header and any settings pane with it, and no rule on
  them can win it back. The answer is the fade on the CONTENT plus transparent backgrounds
  on every layer beneath it — then the chrome, being a SIBLING of the content rather than
  a child, keeps its own strength. Any "fade this but not that" needs the two to be
  siblings before it is expressible at all.
- **FADING A CHILD AGAINST ITS OWN OPAQUE PARENT CAN ONLY DARKEN IT.** The preview
  window's opacity was put on the BODY, which sits on an opaque `.ui-panel` — so there was
  never anything behind it to show, and the reported symptom was exactly that ("opacity
  should show what is behind window, not just make it darker"). An overlay's fade belongs
  to the WHOLE WINDOW, and every opaque layer under the content has to give way with it;
  the header keeps its own surface, or a faint window is one you cannot find the handle
  of. The test lesson is the same shape as the click-through one below: read the
  COMPOSITED backgrounds, never the CSS opacity of the layer you happened to style.
- **CLICK-THROUGH AND FADING ARE THE SAME MISTAKE TWICE**, and both leave a check green.
  `pointer-events: none` on the content leaves a transparent HOLE with the panel still
  behind it, so the click still lands on the window while
  `getComputedStyle(body).pointerEvents` reads a convincing `none`. Put both on the ROOT
  and opt the header, any settings pane and the resize grip back IN.
- **A SVELTE ACTION WITH NO PARAMETER NEVER HAS ITS `update` CALLED**, so anything it
  writes is written once on mount and never again — a volume fader and a mute button that
  were dead controls looking perfectly alive, with nothing in the class string, the markup
  or svelte-check to say otherwise. Drive live values from an `$effect`; keep the action
  for one-shot mount work. (Round 12 note: reading a prop inside a rAF LOOP is the
  opposite and is correct — the closure runs outside the tracking scope, so it sees the
  current value with no dependency, which is why toggling `ModelPreview`'s `autoSpin` does
  not tear its WebGL context down.)
- **A CLICK ON A BUTTON IS NOT A CLICK ON THE ROW.** Adding selection to a row whose
  buttons already do things makes every one of those buttons ALSO change the selection on
  its way past — and where one of them closes the surface (Load, which replaces the scene
  and shuts the dialog), it does so on the way out, which is impossible to attribute.
  Guard the row handler with `closest('button, input, a, label')`, the rule the Explorer's
  card handlers already keep.
- **A DIALOG LEFT OPEN SHIELDS EVERY LATER CLICK, and moving a panel INTO a dialog makes
  that everybody's problem.** Round 12 turned the Sessions picker from an inline block
  into its own dialog, and three later sections of a passing suite began timing out on
  clicks that had nothing to do with it. Close it explicitly. And note ESCAPE NEEDS FOCUS
  INSIDE: after a button that had focus unmounts, focus falls to `<body>` and the
  keypress reaches no dialog's handler at all — click the real Close instead, and test
  Escape where focus is still in.
- **A NON-MODAL `<dialog>` CARRIES NO `role` ATTRIBUTE.** Every app modal here is
  `modal={false}` (`dialog.show()`) so the chrome above `--z-modal` stays clickable, and
  only the truly-modal `ConfirmModal` gets `aria-modal`. So `[role="dialog"]` matches
  NOTHING — a probe written that way reports an empty page and reads as a broken feature.
  Query the `dialog` element.
- **REPLICATION BOOKKEEPING IS NOT CONTENT, AND A CONTENT SIGNATURE THAT INCLUDES IT
  CALLS EVERY LOADED SCENE DIRTY.** `sceneSignature` compared each block's latest-wins
  `changedAt`, and every singleton restore re-stamps that with a fresh `Date.now()` ON
  PURPOSE ("a restore is an authoritative local write, so it must WIN over whatever
  changedAt the file carries" — environment, scenePhysics, sceneMusic, scenePost, hudDocs
  and shaderGraph each say it in as many words). MEASURED: a scene saved with
  `{preset:"sunset",…,changedAt:1787721934690}` came back as the identical object stamped
  1787721946780, one differing field, content untouched. TWO user-visible symptoms from
  the one cause: the Explorer's open-scene guard offered to save work that did not exist,
  and `publishCurrentIfChanged` — whose whole SIGNATURE-GATED rule is "an idle hop must
  not mint versions" — minted one per hop. The fix is on the READING side (`stripStamps`),
  never the restores. Suspect this for any hash/diff over state that also carries a
  stamp, and note the general shape: a stamp answers WHEN, a signature asks WHAT.
- **A CHECK CANNOT SEE A LEAK THE FIXTURE DOES NOT CONTAIN.** Tearing the pruning out of
  the new selection payload left "the payload holds the SELECTION and nothing else" and
  "NONE of the world" both GREEN — because the test scene had no sky, no gravity and no
  scene-level flow node for them to exclude. Authoring those three into the fixture made
  the counterfactual bite, and it immediately exposed a real leak: `pruneMissing` cannot
  drop the SCENE's own flow graph, because it asks whether a graph's OBJECT is still here
  and the scene graph has none — so a prefab would have carried the author's whole scene
  logic. Build the world the guard is supposed to exclude before trusting the guard.
- **`table-layout: fixed` SHARES THE SURPLUS OUT, so a column drag is undone by the
  layout.** Any leftover width is distributed across every column that DECLARES one, so
  with no slack-absorbing cell a resize silently moves its neighbours and lands nowhere
  near the pointer. MEASURED with the spacer removed: a 72px column renders 129px,
  dragging it +60 lands at +85, the neighbour goes 136 -> 123. A trailing auto-width
  `<th>/<td>` takes the remainder; the table's `min-width` is the column SUM, which is
  what makes its own container overflow instead of the page.
- **CLICK-THROUGH MUST STAND THE PANEL DOWN, NOT ITS BODY.** `pointer-events: none` on the
  content leaves a transparent HOLE with the window still behind it, so a click in the
  middle of the picture still lands on the window — `elementFromPoint` says so, while
  `getComputedStyle(body).pointerEvents` reads a perfectly convincing `none`. Put it on the
  ROOT and opt the header, any settings pane and the resize grip back IN; a click-through
  header is a window you cannot move, step or switch back. The test lesson is the same
  shape: "the content is click-through" stays GREEN over the bug, so the load-bearing
  check is the one that asks what is UNDERNEATH.
- **A SVELTE ACTION WITH NO PARAMETER NEVER HAS ITS `update` CALLED.** `use:action` runs
  once on mount and re-runs only when the PARAMETER changes, so `use:routeOutput` writing
  `node.volume`/`node.muted` in an `update()` wrote them exactly once — a fader and a mute
  button that were dead controls looking perfectly alive (nothing in the class string, the
  markup or svelte-check says otherwise). Drive live values from an `$effect`; keep the
  action for the one-shot mount work. Read the ELEMENT, never the control, to test it.
- **`Number(v) || 1` READS A SLIDER DRAGGED TO ZERO AS "no value".** An opacity clamp
  written that way snapped the window back to FULL strength at the exact end of the track
  the hand was aiming at — the opposite of the gesture. Guard with `Number.isFinite`, and
  suspect the idiom anywhere 0 is a legal value.
- **THE OFFSCREEN THUMBNAIL RITUAL HAS TWO SILENT FAILURE MODES, AND ONE OF THEM IS REAL.**
  `renderSceneThumbnail` built a SECOND WebGL context (browsers cap those) and round-tripped
  the scene through `new ObjectLoader().parse(group.toJSON())` — which cannot rebuild every
  geometry a real scene holds. PROVEN, not assumed: put a `WireframeGeometry` in the scene
  and that parse THROWS, the catch turns it into `null`, and the card falls back to a
  generic icon. (Round 10's `editOverlays` bug means real scenes HAD those in them.) The
  primary path is now `viewportThumbnail` — render a fresh frame on the LIVE renderer and
  read its canvas, which is what the cloud plugin's room thumbnails already do: no second
  context, no serialization, and it shows what the author is looking at. A fresh render is
  what makes it work without `preserveDrawingBuffer`. The offscreen render stays as the VR
  fallback. NOTE the reporting lesson too: the brief's premise ("session saves produce no
  thumbnail") did NOT reproduce — a box scene saved a 1567-byte webp through the real UI —
  so the fix was for the SILENCE, not for the mechanism.
- **`addItemFromBytes` IS CONTENT-HASH ADDRESSED, so a fixture that seeds the same bytes
  twice seeds ONE item.** A folder given a copy of the root's PNG came out EMPTY, and the
  Enter-into-a-folder check then read as a broken feature. Vary the bytes. (Same family as
  the shader suite's "two picks of the same bytes are the same texture", one domain over.)
- **A DOUBLE-CLICK ON A TREE ROW ALSO FIRES TWO CLICKS.** `#packs-folder` toggles the tree
  on `ondblclick` and NAVIGATES on `onclick`, so a dblclick to expand it also walks into
  the Packs view — taking the folder card the next step was about to drag with it. Expand,
  then go back to where you were.
- **A WINDOW MADE TALLER PUSHES ITS OWN CONTROLS UNDER THE Controls HUD.** A 760px preview
  window put its transport strip inside the middle-bottom chrome, and Playwright reported
  `<p title="Rotate (2)"> … intercepts pointer events` — the feature is fine, the aim is
  not. The documented "a card in a grid lands under the Controls HUD" trap, one surface
  over: restore the height (or move the window) before clicking anything low in it.
- **EVERY SOURCE FILE IN THIS REPO IS CRLF, AND `cat -A` WILL LIE IF YOU POST-PROCESS IT.**
  A patch written with LF newlines matches NOTHING (the documented #14 file-shape trap) —
  and `sed -n 'A,Bp' file | cat -A | sed 's/\$$/<EOL>/'` hides the `^M` it was run to
  reveal, which cost a round of "the anchor is right and still misses". Normalize to LF,
  patch, write back as CRLF; verify with a NODE read of the raw bytes, never a shell
  pipeline. And never build a patch script with a bash heredoc when its payload contains
  backticks — write the script with a file tool, or the template literal terminates early
  and bash reports an unrelated parse error.
- **AN INVALID ICE SERVER DOES NOT DEGRADE — IT THROWS, AND TAKES ALL CONNECTIVITY WITH
  IT.** A TURN entry with an empty username or credential makes Chromium refuse the
  RTCPeerConnection outright (`InvalidAccessError: ICE server parsing failed`), so
  SIGNALING KEEPS WORKING — a peer id arrives, the Connect pill looks healthy — and no
  data channel can ever open to anybody. Reported as "I get a peerID but no connect
  toasts". `iceServers()` gated on the username alone and wrote `credential:
  c.turnCredential || ''`, i.e. it emitted the exact shape that throws; it now requires
  BOTH halves, drops a partial entry (keeping STUN) and says so once. Reachable through
  the Settings TURN fields by any user, not just from a half-filled `.env`.
- **A REGRESSION CAN BE A LATENT DEFECT FINALLY REACHING THE LIGHT.** The change that
  "caused" the above (round 9 making an env host win on localhost) was correct and stayed;
  what it did was route localhost through a branch that had never run with this `.env`.
  Before reverting, ask whether the change exposed rather than created the fault — and
  whether the exposed path is reachable another way. And note the e2e suite could not have
  caught it: it runs against a `.app` hostname, and the branch was gated on
  `location.hostname`.
- **A DRAG PAYLOAD CAN CARRY MORE THAN THE DROP READS.** `dragPayloadFor` has attached the
  whole multi-selection as `items` since 21-H3 for the VIEWPORT drop, while `dropInto`
  moved `payload.id` only — so "move these five files" existed on the wire and was thrown
  away on arrival, reported as "only the latest clicked is moved". When one consumer of a
  payload grows a field, grep the other consumers.
- **`absolute inset-0` INSIDE A SCROLLER PINS TO THE CONTENT, NOT THE VIEWPORT.** The
  Explorer's drop highlight is a child of `#explorer-grid` (`overflow-y: auto`), so
  scrolled 800px down it drew 800px above the visible area. The MARQUEE in the same
  container is absolute for the opposite reason — it must scroll with the cards it picks —
  so the two cannot share a rule. Offset by `scrollTop` with the visible height; do NOT
  reach for `position: fixed`, which is measured against any transformed or
  backdrop-filtered ancestor.

- **A CLASS WITH NO CSS CAN STILL BE LOAD-BEARING.** `.explorer-card` /
  `.explorer-folder-card` match nothing in any stylesheet — they are how three handlers on
  `#explorer-grid` tell a card from the background (`closest('.explorer-card, …')`). The
  R22 list view's bare `<tr>` matched neither, so a click SELECTED a row and
  `gridBackgroundClick` deselected it in the same gesture, a press started a marquee over
  it, and its item menu was replaced by the background one — three symptoms, one missing
  class. Grep a class before assuming it is decoration, and when adding a NEW way to draw
  an existing thing, carry its behavioural markers.
- **A `$derived` can track the wrong store and look perfect.** The bin's `restorable` came
  from `canRestoreDeleted`, which reads the two item shelves through `get()`; the derived
  around it tracked `$projectManifest`, and a PURGE deliberately leaves the manifest alone.
  So "Delete permanently" freed the blob and dropped the record — measured — while the card
  and its menu stayed byte-identical, still offering a Restore that could not work.
  Reported as "Delete permanently does not remove the file": nothing observable changed.
  The `get()`-registers-no-dependency rule with a second edge — ask not only "does this
  helper read a store" but "does the derived track the store this ACTION writes".
- **A HOSTNAME SNIFF BEAT `.env`, and no suite could see it.** `peerServer`'s default mode
  asked `isLocalDev` (hostname not ending .io/.app) BEFORE `HAS_SELF_HOSTED`, so on
  localhost a configured `VITE_PEER_HOST` was never consulted — reported as "Server local
  dev / localhost:9001" despite `.env`. Invisible to e2e because the suites run against
  `theprototype.app:5173`, which ends in `.app` and takes the other branch. An explicit env
  host wins now and the sniff is the no-`.env` fallback; the localhost server is a
  deliberate fourth MODE. When a heuristic and an explicit setting disagree, check which
  one the code asks first — and whether your test URL happens to dodge it.
- **An owner stamp can be EMPTY, and reading it as a peer names nobody.** `meAsOwner`
  stamps whatever `peer.id` holds, so anything recorded before the mesh assigns one carries
  an empty id. The bin's first grouping read that as somebody else and rendered a section
  headed "Deleted by peer" (the `'peer ' + id.slice(0,4)` fallback with nothing to slice).
  An unattributed row is its own case — not mine, not theirs.
- **`ContextMenu` documents `checked?` and `ContextMenuItems` renders it as BOLD + a tinted
  pill, never a tick** (its own comment says why: the accent is a salmon, so tinting the
  text would sit next to `danger` red). A test must assert the computed style; a probe
  looking for a glyph reports the feature missing. And its rows are `[role=menuitem]`
  DIVs — a `button` selector returns [] while the menu is visibly open.


  prefix), which svelte-check reports as used-before-declaration.
- **A build-time env var is inlined into whatever the dev server serves**, so a personal
  bypass in a gitignored `.env` silently turned a COMMITTED assertion red locally while it
  would have stayed green in CI. Gate any local override on the debug hook.
- **A modal left open is a full-viewport click shield**, and the element playwright reports
  as intercepting is whatever sits under the cursor (an Accordion header, a transform-
  toolbar button). Close what you open, and when a click times out print
  `document.elementFromPoint` before reading any handler.
- **A batch-scoped aggregate is the only honest progress percentage.** Counting every row a
  ledger holds makes the fiftieth item read 50/51 before it has moved a byte.
- **THE PALETTE HAS A RULE NOW, and it is two halves.** A user filed "Key Press is in
  Triggers, it should be in Input" — and reading the palette against the socket types the
  catalog already declares showed it was almost perfectly sorted with exactly two nodes
  on the wrong side, NEITHER of them the one reported: `gamepadbutton` (an `event` among
  Input's value widgets) and `counter` (a `number` with pulse/reset INPUTS among the event
  sources). **Input holds no `event` outputs; Triggers holds only SOURCES (nothing with
  declared inputs).** `gamepadaxis` proves those are the right halves — it outputs a
  number, so a pure value/event rule would keep it in Input, but a stick is the player's
  thumb and it belongs with its button. DOMAIN groups (Physics, HUD, Game, Animation…) are
  organised by subject and legitimately hold both kinds, so the rule governs only the two
  generic buckets. `palette-groups` asserts it from the declarations, so it cannot drift
  back; a group is palette-only (the row plus the card accent), so a move changes no wire,
  saved graph or message.
- **A PORT CAN BE SHADOWED BY A LANE THAT DID NOT ASK FOR IT.** `vite dev --port N` without
  `--strictPort` takes N+1 when N is busy, so a second lane started later can end up
  answering on the port you MEANT to give a third — and the suite then verifies committed
  HEAD with none of your edits, which is the "mid-session HMR lies" family with a cleaner
  cause and no HMR involved. Two lanes in this session both had it (5185 answered from the
  5184 lane; the real server was on 5186). Before trusting a lane server, curl one of YOUR
  new symbols from it, and map ports to pids with `netstat -ano | grep :PORT` rather than
  assuming the number you passed is the number it bound.
- **KILLING A BACKGROUND `npm run dev` DOES NOT KILL VITE.** `TaskStop` reaped npm and left
  the vite CHILD listening, so the port still answered 200 and the `npm run build` that
  followed ran against a live server — the never-build-under-a-dev-server trap, entered by
  way of a kill that looked successful. Find the pid with netstat and `taskkill //PID n
  //F`; a 200 after a kill means the child outlived its parent.
- **A CHECK THAT PINS A LITERAL PINS A SECOND, SILENT PREMISE.** Flipping the collectible
  suite's DEVX #18 limitation to its counterfactual, an asserted `=== 1` went red because
  the true collected count depends on what earlier sections left behind and on where the
  round clock is — nothing to do with the feature. Assert the PROPERTY (the joiner agrees
  with the HOST) and read the reference value at run time. The same pass produced the
  sibling lesson: a "shared collect" check picked a gem an earlier section had put on
  `scope: player`, where the pulse staying local IS the feature — so select the fixture by
  reading its state, never by guessing which one it is.
- **A MODULE THAT COUNTS ON A STAMP EDGE MUST HAVE ITS OWN FIRST-SIGHT RULE.** The moment
  core learned to hand a joiner the trigger log, the collectible module's seed (which
  recorded whatever stamp it saw first) became a bug: on a joiner the seed happens while
  the log is still EMPTY, history lands a moment later, and the next sweep reads a stamp
  where there was none and banks a point per already-collected object. Record WHEN you
  first saw the node and treat anything older as history — `actionSeenAt`'s rule,
  module-side. Any consumer deriving state from stamps inherits this the day the log
  starts arriving.
- **A SURFACE WHOSE OWN DOCS PROMISE AN API THAT DOES NOT EXIST.** `registerToolbox` has
  returned its id documented as "open/close it with this" since A5, and nothing could
  open it — the first module to want a button of its own (the collectible manager) found
  the gap. Same family as `api.hud.rows`, whose element summary advertised an API that
  had to be built to make the sentence true, and as the sidebar Modules section moduleSDK
  claimed before it existed. When writing a JSDoc promise about a RETURNED handle, grep
  for the thing that consumes it before shipping the sentence.
- **KILLING THE npm TASK DOES NOT KILL VITE.** `TaskStop` on a backgrounded
  `npm run dev` reaped npm and left the vite CHILD listening — so the port still
  answered 200, and the `npm run build` that followed ran against a live server (the
  documented never-build-under-a-dev-server trap, entered by way of a kill that looked
  successful). Confirm with `netstat -ano | grep :PORT` and `taskkill //PID n //F`
  before trusting that a lane server is down; a 200 after a kill means the child
  outlived its parent, not that the kill failed to register.
- **A CHECK CANNOT DRIVE A UI THAT ONLY EXISTS FOR REAL RECORDS.** The Modules manager
  renders cards for CORE modules and installed USER records, so an inline
  `initModules` test module has no card and `getByRole('button')` waits 30s for a
  button that cannot exist. The generic seam is asserted in core against the registered
  menu ENTRY's own action (the same function the card calls); the REAL DOM click lives
  in the module repo's flight, where the module is genuinely installed. Split the
  coverage at the seam, not at the click.
- **A NEW NODE TYPE HAS TWO REGISTRIES, AND ONLY ONE COMPLAINS.** `nodeCatalog` fills
  the palette; `CORE_NODE_TYPES` in `Nodes.svelte` maps a type to its CARD, and its
  fallback for an unrecognised type is `UnknownNode` — "This node comes from a module
  that isn't installed". Add to one and not the other and a node dragged out of the
  CORE palette tells the user to go and install something. `flow-unknown-node` now
  asserts the WHOLE catalog resolves to a real card, which costs the same line as
  checking one type and covers every node added from here on.
- **A field that HAND-LISTS what it sends will drop the next field somebody adds.**
  `scenePostState` listed `{enabled, effects, changedAt}`, so a camera document's
  `mode` never left the machine: the peer got the effects and COMPOSED them when the
  author had asked for `replace`. It spreads the document now — the same reason every
  `normalize*` spreads, one layer out.
- **A helper that reads stores with `get()` registers NO svelte dependency.** Swapping
  an `$effect`'s `$postStacks[...]` for a tidy `resolvedDoc()` call silently stopped
  the composer chain re-running, so setting a camera to `replace` rendered nothing
  new. If an effect must react to a store a helper reads internally, touch the store
  in the effect (`void $store;`) and say why.
- **A per-camera or per-viewpoint feature does nothing until that viewpoint is ACTIVE,
  and that silence looks like a broken feature.** A camera's look only composes while
  `cameraPreview.uuid` is that camera — which in play mode is null unless a
  `setcamera` node put you there. Any node that targets such a document should say so
  ON THE CARD; two silent no-ops (a switch that is already on, and a target that is
  not active) are indistinguishable from a dead wire.
- **Never run `npm run build` while the lane's `vite dev` watches the same worktree** —
  it rewrites `.svelte-kit/output` under the server and kills it; the next ten suites
  report `ERR_CONNECTION_REFUSED`, which reads as a mass regression.
- **TWO PLAY PRESSES INSIDE THE SIM'S START-UP WINDOW START TWO SIMULATORS.**
  `playMode.maybeSimOnPlay` guards on `simulating || remoteSimulating`, and both are still
  FALSE on both peers until the other side's `simulate` arrives — a window that spans
  `warmup()` plus the whole of `startSimulation`, so presses a second apart still both pass
  it. Two authorities then broadcast `move` at 30 Hz, each stream reads as an EXTERNAL write
  on the other, and every dynamic body sits under a `hold: 'external'` refreshed long before
  its 250 ms timeout can expire. MEASURED on a real two-peer Football match: 74 moves in
  ~2 s, the ball snapping back, `applyThrow` eaten, and NO GOAL COULD SCORE. Note what a
  suite has to assert here: "the peer we expect is simulating" reads TRUE while both of
  them are, so the load-bearing check is that a goal SCORES. Same shape for a
  late joiner that is already simulating when the handshake `simulate` push lands
  (symmetric: both sides push). The guard cannot be fixed where it stands, so the rule is
  on the RECEIVE side (`simAuthority.js`, 29-F): the lower peer id keeps the world.
  YIELDING MUST BE CLEAN, NOT MERELY QUIET — `stopSimulation({yielded: true})` also
  withholds the settling `move` per body (which would pin every one of the winner's copies
  one last time, the very shape the yield exists to end) and the transformSet undo entry
  (Ctrl+Z over a layout nobody ever saw); and the winner drops the holds the loser's stream
  already claimed instead of waiting out their timeout.
- **A HELD body's `lastWritten` is stale by definition, so every release must
  refresh it.** The write-back skips a held body, so `lastWritten` still
  describes the pose it had when it was GRABBED — and the deviation detector
  exists precisely to notice that the object moved. Without a refresh in
  `releaseHold`, the very next step reads a phantom external write and
  re-engages a kinematic hold ONE FRAME after every release: measured
  `hold:'external'` on a body that had just been thrown. `applyThrow` owes the
  same refresh for the same reason (writing an object pose from a message is
  exactly what the detector is built to catch).
- **A warm-up that counts COMPOSER frames deadlocks the moment a direct render
  path exists.** `postWarm` flips after N composer frames, and A8 skips the
  composer when there is nothing to composite — so nothing to compose meant no
  composer frame, so postWarm never flipped, so `effectivePostStack` stayed
  empty, so there was still nothing to compose. Count FRAMES, not composed ones.
  The signature is a stack that can never compile a pass in one mode.
- **`flowGraphs` and `flowNodes` are mirrored BOTH ways, so a writer that sets
  one leaves the other stale — and the stale one can be pushed back over it.**
  flowGraphs is the document the runtime reads (`allNodes`/`allEdges`);
  flowNodes is the ACTIVE graph's editor view. A suite that wrote only
  flowGraphs had an EARLIER section's nodes restored while its new edges stayed,
  which reads exactly like "the trigger fires and nothing happens". Write both.
- **An edge id that is not the canonical shape does not survive a reconcile.**
  Nodes.svelte builds `e-<source>[.<sourceHandle>]-<target>[.<targetHandle>]`;
  a hand-made id in any other shape was dropped once a peer joined, leaving the
  nodes in place and the WIRING gone — the trigger still fired, nothing acted.
- **An action node must resolve its TARGET before it touches the rising-edge
  map.** One node can appear in the pair list twice (an Object Selector edge AND
  an implicit owner), and a pair with no target that consumed the edge left the
  real pair looking like a repeat.
- **A physics write with no simulation running is a silent no-op, and silence
  reads as "broken".** Everything in physics.js is gated on `get(simulating)`,
  so a correctly wired graph in a stopped scene does exactly nothing. Reported
  as "I connect everything, press the key and nothing happens". Say so (throttled,
  naming the node), and only when NOTHING is simulating anywhere — a
  non-initiator doing nothing is correct and must stay quiet.
- **The Object Selector had no OUTPUT handle for 200 phases.** flowSockets has
  declared `OUTPUT.objectselector = 'object'` since 165 and the catalog is full
  of object INPUTS (velocity.target, distance.a/b, proximity.a/b, lookat.target,
  collider.source) — but the card never rendered a source handle, so not one of
  them was reachable and every such node silently fell back to the implicit
  owner. Two wiring styles exist and both are needed: node -> Object Selector is
  "apply this TO that" (the effect channel, one target), Object Selector -> an
  `object` input is "which object" as DATA (many consumers, and the only way to
  express a node with TWO object operands — Joint's a/b, Distance's a/b).
- **A named socket needs a LABELLED ROW, not a computed offset.** Two stacks of
  absolutely-positioned handles on one card stop agreeing with the rows they
  name. AnimationNode renders `spec.inputs` the ObjectFlowNode way (a relative
  wrapper whose `-mx-3 px-3` cancels the card padding, `top: 50%`), with an
  optional `inputLabels` map because a socket id is what the WIRE calls it and
  not always what a person needs to read.
- **`GLTFExporter` OPTIONS ARE THE FOURTH ARGUMENT OF `parse()`, NOT THE CONSTRUCTOR** —
  three's constructor takes none, so `new GLTFExporter({...})` silently discards them.
  `commandsHandler`'s long-standing `{outputEncoding: 'json'}` had therefore never done
  anything, and the one that mattered was the one nobody had passed: **`onlyVisible`
  DEFAULTS TO TRUE, so any object hidden LOCALLY is omitted from the export and the peer
  never receives it at all — a local hide is a DELETE for every late joiner.** Found
  through the camera preview, which hides the marker it is looking through: a peer
  joining mid-game had the box and not the camera, so it could not follow the game to it
  (measured: `"cameras": 0` -> `1`). A hidden object must replicate; the receiver simply
  shows it.
- **A fresh trigger-edge action node ADOPTS a stale stamp and fires on creation.**
  Wire an On Click that was pulsed a minute ago into a fresh Set Game State and the
  game starts the moment the edge connects (measured: menu→playing on connect; a fresh
  Impulse on a still-high pulse threw the box). Every action family now refuses a
  stamp OLDER than the node through ONE shared map (`actionSeenAt` in flowRuntime) —
  when adding a trigger-edge family, register in it. The over-aggressive version is
  as wrong as the bug: refuse-everything swallows a just-built HUD binding's first
  press (proven red on hud-actions).
- **A count cannot converge for a late joiner; a stamp can.** random's reroll seed
  read a local count → a joiner's rolls ran N behind FOREVER ([651721, 651721,
  186302]); seeding from the replicated stamp converges every peer on the next reroll.
  The general rule for derived-from-triggers state: prefer stamp comparisons (latch
  set/reset) over counters (latch toggle parity) wherever expressible — the suite
  pins which property each node has.
- **Two lanes can each be correct and compose wrong.** E6's walk mode returned from
  useTask ABOVE E5's gamepad mapping, so after a textually clean auto-merge a pad
  could not walk in the very mode built for pads. Both suites stayed green — only
  reading the merged control flow caught it. After any auto-merge of two features in
  ONE function, re-read the merged ORDER, not the diffs.
- **A registry that renders {#each} rows must assert key uniqueness over itself.**
  `progressradial` listed a style field its TEXT_STYLE base already carried →
  duplicate {#each} key → svelte THROWS and the whole properties pane died (the
  animation-window crash family). The hud-content suite asserts the invariant across
  the registry so no future kind can reintroduce it.
- **`/create box` re-seats the object after the call returns AND stamps
  `userData.physics = {mode:'dynamic', mass:1}`** — a test fixture using one as a
  "floor" watches it fall, which reads exactly like the feature under test being
  broken. Park it kinematic/static or move it after the re-seat settles.
- **A peer cannot approve a connection request while in play mode** — the Approve
  button renders but the click times out. Approve first, then enter play.
- **THE DEBUG HOOK IS ONE TABLE (34 R4 A2): `src/lib/debugHooks.js`, one row per hook,
  `['name', () => import('./x')]`, name and loader on the SAME line.** It replaced App.svelte's
  three POSITIONAL tails (a `Promise.all` import list, a destructured parameter list, the
  `window.__stores` object), where a missing binding SHIFTED every later one onto the wrong
  module with no error (caught twice in 21-G, once more by a `checkout --theirs`). Add a row
  anywhere — order does not matter, `'*'` spreads a module's exports (the three stores), names
  must be unique (vitest `debugHooks` checks uniqueness, the one-line shape, that every loader
  file exists, and that no tail crept back into App.svelte). Code holding an object can call
  `registerDebugHook(name, obj)` instead. A merge of two lanes' rows is a plain union.
- **SUITES TALK TO `window.__tp.test.v1`, NOT `__stores` (101 F5).** `installDebugHooks` publishes the
  read-only, LIVE facade (`src/lib/testFacade.js`) over the same hook table; `__stores` stays as an
  alias for one release. RENAMING an export a suite reads, or moving a hook: add ONE row to
  `TEST_V1_RENAMED_EXPORTS` / `TEST_V1_MOVED` and touch no suite (the proof: `backStack.backStackState`
  is now `backStackSnapshot`). The facade is read-only (a write throws): stub through the module. From
  Node, `h.t(page)` = `{ready, run(fn, arg), get(path), call(path, ...args)}`. A suite written against
  `__stores` moves with `node scripts/e2e-facade-codemod.cjs --write <file>` (keeps pre-install
  semantics: `X.__stores.y` throws before the install, `X.__stores &&` is undefined, exactly as before).
  battery.json `gpu: {suite: false}` = renderer-neutral suites (`scripts/ci/gpu-neutral-suites.cjs`).
- **EVERY RENDERER AND RENDER TARGET COMES FROM `src/lib/render/` (101 F3, CI `check-render-seam`).**
  `createMainRenderer` (threlte `<Canvas createRenderer>`, threlte 8.6.1's defaults verbatim) +
  `MAIN_SHADOW_MAP` on both Canvas lines; `setToneMapping` / `setExposure` / `mainPixelRatio` /
  `watchContextLoss` are the hooks; `createRenderTarget` replaces `new WebGLRenderTarget`;
  `readPixels` returns a PROMISE (the read happens AT THE CALL, the await only hands it back;
  `readPixelsSync` only where a caller cannot wait — photoRender's cubeUvToEquirect). Thumbnails and
  live previews borrow ONE shared off-screen renderer (`renderOffscreen` one-shot, `acquireOffscreen`
  + `blitOffscreen` for a live preview, which copies into its own 2D canvas — a preview canvas has NO
  WebGL context). Borrowers get a FRESH renderer's state; never call `dispose()` on a borrowed one.
  `disposeRenderer()` releases what the seam made; `recycleMainRenderer()` loses + restores the main
  context on purpose (the path roadmap 100's switch runs).
- **A derived cutoff consulted on both the READ and the MUTATE side needs TWO rules.**
  21-F2's round cutoff returns Infinity in menu/over so latches READ as un-collected
  there (the locked fork) — but `applyNodeTrigger`'s re-arm honoured it too, so in menu
  a spent perRound Once re-armed on EVERY click and banked the variable unboundedly
  (surfaced as a 1-in-3 suite flake: a stale singleton racing a wipe). "We are not in a
  round" is a statement about how stamps read, never a licence to mutate: the push side
  acts on a FINITE cutoff (a real new round) only.
- **Never source a Delay from a node whose consumption DELETES the log entry.** A Delay
  has no state — `stampOfSource` re-derives its fire moment from its trigger's stamp on
  every read — and a Once's `rearm` deletes the Once's entry. A respawn chain wired
  Delay-from-Once therefore erased its own trigger at the instant it fired: the gem
  counted twice and never came back. Source from the CLICK, whose entry persists (and a
  re-click during the wait then restarts the timer instead of stacking a return).
- **A stamp minted between a node's arrival on a peer and that peer's NEXT TICK is
  refused as stale.** `actionSeenAt` records first-seen at TICK time, so a suite that
  waits for the peer to hold the graph and pulses immediately loses the race (measured:
  stamp 21618.485 vs seenAt 21618.489 — a 4ms refusal, and the guard then CONSUMES the
  stamp). Settle ~600ms after the hold-premise before pulsing; a human press comes
  seconds after wiring, so the guard is doing its 21-E job. Related travel property:
  a double-fire is self-limiting because the load REPLACES the graph containing the
  firing node.
- **A layout artboard full of TEXT needs `user-select: none`.** Dragging across the HUD
  artboard selected the labels it swept, and the NEXT press over that selection started
  a native HTML5 text DRAG — after which Chromium delivers dragstart/drag/dragend and
  NO pointermove or pointerup, so the gesture hung with its box on screen and its
  window listeners attached (Escape never reached it either). `user-select: none` on
  the board + preventDefault on the gesture's pointerdown.
- **A canvas `fillStyle` cannot take a `var()` chain, so a colour rule split between
  DOM and canvas WILL drift.** The minimap's self dot fell back to a hardcoded green
  whenever the authored colour was a token (always), while every other screen drew that
  peer as `hsl(hash(id))` — two screens, two answers for one person. Resolve tokens to
  literals where the canvas is (`getComputedStyle` on the root) and export ONE rule
  both dot paths call (`minimapDotColor`).
- **`h.connect(from, to)` dials FROM the first arg — and a connected peer's pill has no
  dial input.** A late joiner must dial the host (`h.connect(C, A)`), or the fill times
  out on the disabled "Connected to <host>" input.
- **`setvariable` `add` is a per-peer read-modify-write** — every peer computes
  `current + 1` off its own tick, so two peers with skewed flow ticks can bank one
  pickup twice (F3 measured gems=2 for a single click). PRE-EXISTING (21-D6's
  accumulator); assert the WORLD (hidden/collected), not the score, until it gets an
  authoritative writer or per-stamp dedupe.
- **A LATCH guarding an idempotent call must be set on SUCCESS, never on intent.**
  `startCameraPreview` builds a camera FROM the marker object and REFUSES when there is
  none, which is the normal case for a LATE JOINER (state arrives before the scene).
  Stamping the uuid up front made that failure permanent: the transition consumed the
  only attempt, and `syncGameCameraNow` — the one-shot that exists precisely for a peer
  that witnessed no transition — then early-returned on its own latch. The joiner sat in
  the editor view for the rest of the game while every store read looked correct.
- **A reference field must accept a NAME as well as an id.** A picker shows names, so a
  node authored by hand, by a template or by an AI carries whichever the author had in
  front of them — and `hudscreen` given a screen NAME rendered NOTHING, silently.
  `resolveScreen` takes either. The same reasoning is why `resolveElement` exists: a
  field that shows a raw id cannot tell "this names a real button" from "this names
  nothing", which is exactly what made a `<datalist>` read as a filter.
- **`interactive` stops meaning "fires a press" the moment inputs exist.** A slider is
  interactive and emits nothing, so an action catalog keyed on that flag offered it
  "Start the game" and would have built a binding that could never fire. When a flag
  acquires a second population, re-read every consumer that treats it as a proxy for
  something narrower.
- **A suite that compares an editor against its RUNTIME breaks when the runtime is
  deliberately hidden.** D5 stopped painting the HUD in the viewport while the editor is
  open (the user asked why they saw it twice), which invalidated `hud-editor`'s
  artboard-vs-live rect comparison and `hud-inputs`' control queries. Both turn the
  preview on through the eye toggle's OWN store rather than a test-only door — if a
  suite needs a state a user can reach, reach it the same way.
- **A history KIND handler reads its direction by IDENTITY, not from a flag.**
  `applyState(entry, state)` passes `entry.before` or `entry.after` AS `state`, so the
  idiom every kind uses is `state === entry.before` (scenePost's `look`,
  animationPreview's `anim`, flowGraphs' `flowgraph`). `shaderSync` instead read
  `state.present` — a property that does not exist on a graph document — so it was
  ALWAYS falsy and redo restored `before`: **shader-graph REDO was broken on
  release/next** (measured: 2 nodes -> undo 1 -> redo 1) while undo looked perfect. The
  first `hudSync` copied the line verbatim, which is how it was found — when you clone a
  module as a template you inherit its bugs, so the new suite covers BOTH kinds.
- **A `$derived` cannot see a `get()`, and the comma-operator workaround fails
  svelte-check.** A helper that reaches a store through `get()` registers no dependency,
  so `HudLayer` wrote `hudScreenOverride` and never re-rendered — and it LOOKED like it
  worked, because the next write to the other store flushed the stale value too. Reading
  the store as `($store, expr)` fixes the reactivity and adds an error ("Left side of
  comma operator is unused"). Pass it as an UNUSED ARGUMENT to a small helper instead
  (`screensFor($hudScreenOverride)`), which is reactive, typechecks, and says why in one
  parameter name. Same shape as the non-reactive-registry family (`moduleNodeGroups` in a
  node card).
- **A child measured FROM its parent must not be able to size that parent.** The HUD
  artboard reads the wrap's clientHeight, scales a 16:9 stage to it, and renders the
  stage inside it — so the stage's height became the wrap's height, and a 360px stage in
  a 320px dock hung the board 97px BELOW the viewport (measured: bottom 817 on a 720px
  screen, its lower quadrant unclickable and `elementFromPoint` returning null). An
  ABSOLUTELY POSITIONED centring layer contributes no size to its parent and breaks the
  loop. The second half: **WindowShell renders its `main` snippet into a BLOCK div**
  (`min-h-0 flex-1 overflow-hidden`), so `flex: 1` on your own root means NOTHING there —
  it collapsed to 0. Take `height: 100%` against the parent's definite height.
- **`isLocked` is a THREE-state store, not a boolean**: `null` = editor, ready to play ·
  `true` = playing · `false` = just exited, which Controls' own effect turns back to
  `null` with a 2s `allowPlay` cooldown. So the post-exit state is `null`, and any check
  for "not playing" must be `!== true` — `=== false` reads the transient value and fails
  a moment later.
- **`NodeWrapper`'s `ACCENTS` map is keyed by GROUP NAME, so a new palette group is
  invisible until it is added there** — and `'Object Flow'` had been MISSING since H5, so
  `flowinput`/`flowoutput`/`objectflow` rendered in the module-node gray and read as
  third-party cards. Adding a group to `nodeCatalog` is two edits, not one.
- **`flowNodes.set()` / `flowEdges.set()` do NOT broadcast.** Only the `nodesHandler`
  entry points send; the store mirror writes `flowGraphs` locally. A peer does catch up
  eventually through nodesync's periodic hash compare, which makes this fail SLOWLY and
  RACILY rather than cleanly — a Counter pulsed before the peer held the graph read 2
  where the author read 3. Push with `sendNodes(peerId)` and wait for the peer to hold it.
- **The nodesync join hold is timed from the LINK, not from the peer's first nodesync**
  (54i row g). A peer with no graphs at the join sends no snapshot and no nodesync (count 0
  is never broadcast), so its first nodesync arrives with its first object graph, maybe
  minutes later — and the host never asks a joiner for graphs at all. Timed from that,
  `NODESYNC_HANDSHAKE_MS` held a real change back and the graph reached the peer after ~26 s
  (cloud build, timeline red). `noteNodeSyncHandshake` runs in `sendHandshake` and again at
  the `getnodes` ask; a nodesync that beats both still starts the window.
- **A `getnodes` reply never reverts a data key written after the ask** (mac-product-leads 6): the reply is the peer's graph as of our ask, so it cannot hold a
  write we made later. `nodesHandler` remembers when it last sent each peer `getnodes` (`noteNodesAsked`) and, per graph/node/key, when `setNodeData`
  last wrote it; `mergeGraphSnapshot` drops those keys from an ASKED snapshot (unasked ones and earlier writes merge as before). Local only. Vitest `nodeSnapshotCrossing`.
  **The reply is marked on the wire** (ggp-reply-mark, after #896): `getnodes` carries `ask` (an id from `noteNodesAsked`), the snapshot that answers it echoes
  `re: <id>` (`replyNodes`, the two reply sites in `sessions.js`), and every other `nodes` sender says `re: 0` (scene load, flow copy / undo, `flowGive`, the
  `sendNodes` heal). `takeAsk` matches a marked snapshot to its own ask (however late: a share question can wait minutes) and never takes a `re: 0` for a reply.
  A peer older than this sends no `re`: the next plain snapshot is its reply, but only `NODES_ASK_MS` (30 s) after the ask. A new `nodes` sender MUST say
  `re: 0`, or new peers read it as an old peer's reply. Vitest `nodeSnapshotReplyMark`; e2e `nodes-reply-mark-compat` (a v1.93.0 peer).
- **`setNodeData` is not throttled, but its write chain is heavy enough to look like it
  is**: mirror -> flowGraphs -> autosave markDirty -> serializeGraphs on every call, so
  only ~5 of 50 calls at 40ms intervals landed in 2s. Never use it to drive anything
  rate-sensitive; drive a per-frame value (a `time` node) instead.
- **`saveSnapshot` REFUSES to write an empty snapshot** ("never overwrite a good snapshot
  with emptiness"), so a scene with no objects and no nodes never produces one and
  `isDirty()` can never settle. Any autosave test needs at least one real object as its
  premise, not as decoration.
- **(historical) The debug hook's `Promise.all` array order had to match its destructure
  order** — appending mid-array while appending the binding at the END shifted ~60 namespaces
  silently. Gone since 34 R4: the hook is one table of named rows (`$lib/debugHooks.js`).


- **`renderer.toneMapping` NEVER REACHES A COMPOSED FRAME.** three applies it to a
  material only when the current render target is the CANVAS or an XR target
  (WebGLPrograms: `if (currentRenderTarget === null || isXRRenderTarget)`), and the
  EffectComposer renders the scene into a TARGET — so while post-processing runs, the
  renderer's own tone mapping and `toneMappingExposure` do nothing at all. MEASURED:
  flipping it changes exactly 0 pixels. The plan's premise that a ToneMapping effect
  would "grade the image twice" is therefore FALSE on the desktop; the only paths that
  render straight to the canvas are WebXR and the camera PiP inset. So the
  stand-down is scoped `stackTonemaps && !renderer.xr.isPresenting` — standing down
  in VR would strip tone mapping there with NOTHING to replace it, since post is
  skipped in a headset. environment.js learns this through a registration SEAM
  (`registerToneMappingOwner`), never an import: environment reaching scenePost →
  history → flowRuntime is exactly the edge that TDZ-crashes the SSR prerender.
- **A registration seam whose `register()` re-applies SYNCHRONOUSLY must sit BELOW
  the `let` its closure reads.** `registerToneMappingOwner(() => stackTonemaps)`
  placed above `let stackTonemaps` calls the closure during component init and
  TDZ-throws, taking the whole app down — every suite then dies in setupPage's
  `waitForFunction`, which is the signature. Same family as the module-level
  `store.subscribe` rule, one scope in.
- **An asset that arrives LATER needs a WATCH, not a rebuild.** A LUT is pulled by
  content hash, and arriving bytes do NOT change the stack — so nothing recompiles
  the chain and no second load attempt happens. A peer then grades through the
  neutral identity LUT forever while its stack, its Explorer and its pass count all
  look perfectly correct. `loadLutInto` subscribes to `explorerItems` until the hash
  appears and unsubscribes on dispose. TEST TRAP from the same place: the first
  version of that check PASSED with the watch removed, because it flipped the peer's
  view mode after the pull and the rebuild loaded the file anyway — take the baseline
  BEFORE the state arrives and never touch the mode again.
- **`LookupTexture.from` tests `image instanceof Image`**, so its strip-unfolding path
  needs a real `<img>` from a blob URL; a canvas or an ImageBitmap silently takes the
  raw-data branch and comes out wrong.
- **A leftover portaled ThemedSelect popup can COVER the thing under test.** It closes
  on POINTERDOWN, so `document.body.click()` does not dismiss it. Harmless while a
  menu had three entries and quietly fatal at thirteen: the popup covered the rows two
  later sections dragged, and both real-mouse checks read as broken features. Close it
  with a real pointerdown and assert `elementFromPoint` is the intended target before
  any synthesized drag.
- **A `ThemedSelect` cannot shrink below its longest option**, so putting a group name
  INSIDE each label ("Colour grading · LUT (colour grade)") pushes whatever sits
  beside it off a narrow panel. For a list that grows, use the shared `ContextMenu`
  with grouped submenus — it portals itself, clamps to the viewport and brings
  type-to-filter for free. `ContextMenu` gained an optional `onclose` CALLBACK beside
  its `close` event for this: a RUNES-mode consumer cannot use `on:close` without a
  deprecation warning that counts against the baseline, and createEventDispatcher has
  no attribute form.
- **Never run `npm run build` while the lane's `vite dev` is watching the same
  worktree** — the build rewrites `.svelte-kit/output` under the dev server and kills
  it, and the next ten suites all report `ERR_CONNECTION_REFUSED`.
- **In a FLEX container every element child is its own flex item, on its own line.**
  `SettingRow`'s `.sr-desc` is a flex COLUMN (it centres the description vertically), so
  a description mixing `<strong>`/`<kbd>` rendered one fragment per line — "Round / Undo /
  , / Redo / and / Multi-select / beside the logo…". Reported twice as "too many carriage
  returns", which sounds like a copy problem and is a layout one. Wrap slot content in ONE
  block child; the cure applies to any flex cell that hosts prose.
- **Placing chrome by a width BREAKPOINT is a guess; measure the neighbour instead.** The
  touch-tools row stacked on an unfolded Oppo N8 that had room to spare. Three things the
  measurement got wrong before it was right, all worth knowing: `.top-right-chrome` has
  HEIGHT 0 (its children are positioned inside it) so a vertical-overlap test skipped the
  notes/peers/profile cluster entirely — measure the concrete BUTTONS; measuring from the
  LOGO's right edge was optimistic by 22px because the row actually starts at 78px; and
  clearing a neighbour by 14px is "fits" arithmetically and "touching" visually. Re-measure
  on a ResizeObserver over the neighbours too — the Connect pill's width changes with its
  own state (a peer connects, the drawer opens) with no window resize and no re-dock.
- **A gizmo seated by the CLICK path is not seated by a new selection path.** Box-selecting
  faces left them with no gizmo while vertices had one, because `attachFaceGizmo` is called
  explicitly from the click handler and vertices get theirs free from `setAnchor`. Any new
  way to change a selection has to re-run whatever the click path does afterwards.
- **`edgeKey` takes two welded VERTEX KEYS, not two positions** (`edgeKey(keyOf(...),
  keyOf(...))` — the `pickEdgeAt` idiom). Handing it positions builds keys that match
  nothing in `realEdgeMap`, so an edge box-select returned exactly ZERO while the face one
  worked perfectly — which made it look like an edge-mode problem rather than a key problem.
- **`faceEditObject`, `editingObject` and `sculptObject` all hold a UUID STRING**, not an
  object. Reading `.uuid` off them captured no session while one was visibly open (and the
  same wrong assumption sat in the test, which is why it took two rounds).
- **A hook that READS state must know the caller's write ORDER.** Auto-key was
  hooked at `recordMaterialChange`, the one funnel every material edit passes
  through — and it keyed a colour edit correctly while keying nothing at all for
  roughness. The two callers write in OPPOSITE orders: `setMaterialParam` records
  the history entry BEFORE mutating the material, while the colour picker mutates
  first and records at the end of its debounced gesture. A synchronous read is
  therefore right half the time. `queueMicrotask` runs after the caller's current
  block either way. Suspect this for anything that observes a funnel rather than
  the action itself.
- **An "immediately visible" edit belongs at the CHOKE POINT, not per control.**
  Adding a channel, typing a key value, retiming, moving a marker — all land in
  `editClip`, and none of them re-posed the object, so every one of them was
  reported separately as "I have to click the timeline to see what changed". One
  re-pose there covers the lot (skipped while playing, where the tick owns the
  pose). Same shape as the material funnel above.
- **A CACHED "starting pose" must notice the object moved under it.** The animation
  base is captured once per object and survives Stop, so play -> stop -> DRAG ->
  play restored the old pose and threw the drag away (measured: moved to [4,5,0],
  replayed at [0,0.63,0]). The fix compares the object against the position the
  module LAST WROTE, not against a recomputed expectation — recomputing looked
  tidier and was wrong, because `applyOriginPivot` legitimately moves a hinged
  object while posing its ROTATION, so every door read as "moved" and re-anchored
  itself. Remembering what you set has no such blind spot. And whatever ABSORBS a
  manual pose into the data (auto-key) must update that memory, or the next scrub
  treats the absorbed drag as a fresh one.
- **A relative-value system needs the INVERSE at every write.** R1 made position
  keys offsets from the first key; auto-key records the object's current WORLD
  value, so without the inverse mapping it bakes the current base into the key and
  the movement DOUBLES on the next run. The comparison that decides "did this
  channel move" has to happen in the same space as well.
- **A per-frame hot path cannot afford a find-then-scan.** `channelAnchor` looked
  up a track and walked its keys for every position channel of every posed frame;
  on a throttled page that thinned the tick enough to upset anything reasoning
  about the interval BETWEEN ticks (marker crossings started missing markers).
  Memoised per clip in a WeakMap — `editClip` builds a new clip object per edit,
  so it invalidates itself.
- **A minimum-size CLICK target is not a fix if nobody can find it.** An object
  scaled to nothing got a 10px hit proxy at its centre, and the report came back
  unchanged: a user clicks where the shape USED to be, which at any real zoom is
  nowhere near. Draw the target (`tinyMarkers.js`, Blender's origin dot) so what
  you aim at and what you hit are the same point.
- **"Too small to see" is not "under N css px".** That dot fired for every top-level
  object under 8 css px; on a phone at DPR 2.6 that is a 21-device-px part in plain
  view, and a cat built of small spheres had its head, ears, eyes and paws covered by
  flat 14 px squares in Edit only (owner, 1.93.0). The dot is for an object with NO
  SIZE LEFT: `wantsTinyDot` needs it under 2 DEVICE px and under 5 mm in the world
  (collapsed, not far away). The pick proxy keeps its 8 css px rule. A stand-in drawn
  over a scene object is measured in device pixels and tested on a phone viewport
  (`edit-cat-squares` e2e compares named regions in Edit against Interact / Play).
- **An overlay that coincides with the real thing is not an overlay.** Onion-skin
  ghosts of a clip that drives only LOOK channels sit EXACTLY on the object, and
  two of them at 28% read as one slightly odd solid object ("onion skin shows the
  full object"). The ghost materials were innocent — measured faint in every case.
  A ghost whose world transform matches the object's now hides itself — and that
  is only half of it, because an ALMOST-coplanar ghost (a small movement between
  two keys) then z-fights instead, "like two planes in the same place". The fix
  for that is a per-ghost `polygonOffset`, keeping `depthWrite: true` so the
  postprocessing passes still work — a distinct rank per ghost, so two of them
  cannot fight each other either.
- **`node.material = x` gated on isMesh/isLine/isPoints misses Sprites**, which
  then keep a reference to the REAL material — so that part of a ghost/clone draws
  at full strength and no amount of re-asserting the override can dim it. Gate on
  `node.material` instead.
- **Poking a store does not help a `$derived` that returns the same object.** The
  properties panel stayed frozen during playback even with a 10Hz poke on
  `selectedObject`: the transform rows read through a derived that hands back the
  same mutated THREE object, and a derived compares with `===`. Either return a
  fresh SNAPSHOT per poke (what the `material` derived does) or do not bother —
  half of it is dead code that looks like a feature.

- **A number that keeps COUNTING must be folded before anything reads it as a
  POSITION.** The animation transport stores `pausedAt`, and `elapsedOf` returns
  time since the run STARTED — 7.3 s into a 2 s loop. The playing path is fine
  because `clipSecondsFor` takes it modulo the span; `parkedPosition` instead ADDS
  it to the window start and CLAMPS, so pausing after the first lap parked the
  playhead on the LAST frame (or the FIRST in reverse) while the object sat
  mid-lap. Two readers, two meanings, one field. Fold at the WRITE (`foldElapsed`)
  so every reader agrees — and keep the exact-boundary case, because parking at
  the end is a real position the End button produces.
- **A per-frame map REBUILT from the active set silently deletes everything that
  just left it.** `tickAnimationPreview` did `playheads.set(heads)` where `heads`
  holds only the objects that ticked — so one frame after `pause` wrote a
  position, it was gone, and the pane had no frame to show for the clip it had
  just paused. Merge into the previous map and drop only what no longer has a
  transport at all.
- **A "make it visible" default can be out of RANGE.** A fresh animation track
  seeded its second key with `from + 2` — right for a position, and dead for every
  channel `setChannel` clamps to 0..1: opacity 1 -> 3 -> clamped back to 1, so
  adding an Opacity channel did nothing at all (reported as "animations don't
  apply immediately"; the track really was flat). Roughness and any colour
  component near 1 were dead the same way, while metalness (default 0) worked —
  which is what made it look intermittent. Clamped channels toggle to the far end.
- **`emissiveIntensity` is a MULTIPLIER on the emissive COLOUR**, which is black on
  every default material — so animating "Glow" moved a number every frame and
  changed no pixels. Lighting it WHITE was the first fix and was wrong in use (the
  object just turned white and lost its own colour); a glow with no colour of its
  own takes `material.color`. The Inspector had no emissive row at ALL until
  2026-08-17 — nothing in the app set that property except the selection tint.
- **A PROP READ INSIDE AN `$effect` RE-RUNS IT ON EVERY PARENT RENDER, and for a
  WebGL component that is fatal.** `ModelPreview` touched its `onStats` prop inside
  the effect that builds the renderer; every consumer passes an INLINE arrow, which
  is a new function each render, so any parent re-render tore the renderer down
  (`forceContextLoss`) and immediately asked the SAME canvas for a new context —
  which returns **null**, after which three throws `cannot read properties of null
  (reading 'precision')` FROM INSIDE THE EFFECT and takes the whole svelte flush with
  it. The visible symptom was unrelated UI failing to mount (the pop-out preview that
  was opening). Read such a callback through `untrack`, and guard renderer creation.
  The item source only escaped it by touching the prop after an `await`.
- **AN INCOMPLETE `node_modules` MOVES THE svelte-check BASELINE AND KILLS THE APP.**
  A lane worktree missing `@shaderfrog/core` fails import-analysis on
  `shaderBackends.js`, so the app never boots (every suite dies in setupPage's
  `waitForFunction`) — and it reads **387/62 instead of 385/62** on BOTH base and
  branch, so a gate measured there is meaningless in either direction. `npm install`
  in the worktree and re-measure before trusting any number.
- **A NAME-BASED MIGRATION MUST BE WRITER-ONLY.** 21-I1 folds duplicate scene cards
  by NAME, which is a migration of your own library against your own project — and on
  a JOINER it is wrong twice: ADOPTING would file your unrelated `Arena.tpscene` into
  the host's history and broadcast it (travel would then load a world nobody in the
  room has seen), and FOLDING is no safer, because a joiner that has not pulled the
  host's bytes holds only its OWN copy, so the sweep hides the single file it has —
  measured, and it left the library with zero cards. A matching filename proves two
  files sit on one machine under one name; it proves NOTHING across two machines.
  Local data may never disappear because a remote document reused a name.
- **A GATE ON BYTES IS NOT A GATE ON THE DOCUMENT.** The `.tp` "scene version history"
  switch stopped old versions' BYTES from being written while the embedded manifest
  went on claiming every one of them, so the recipient opened a project whose rows all
  said "Not held" — the dead-pointer shape the 21-G3 header forbids, and the very thing
  the folder-scoped export already trimmed its manifest to avoid. When you gate what a
  file CARRIES, gate what it CLAIMS in the same breath.
- **A SUITE SECTION THAT SAVES OR ADDS OBJECTS PERTURBS ITS NEIGHBOURS.** A guard
  inserted mid-file broke four later checks at once: its `/create box` broke a "four
  objects are open" premise, and its save moved `currentLevel` away from the scene the
  restore section reasons about. Such a section goes LAST and under its own scene name
  — a sibling section built its own `Depot` and asserted a single-hash history that a
  second `Depot` would have poisoned.
- **MEASURE THE LIMIT BEFORE BUILDING THE WORKAROUND.** The backlog asked for
  chunked meshgeo to lift the 45000-float cap; two peers carried **3,000,000
  floats (12 MB) intact in 4.9 s**, because peerjs already chunks binary itself.
  The cap was a leftover from the plain-number-array era, and the protocol would
  have been built for a phantom. What large geometry actually costs is a LIVE
  PREVIEW streamed 5x/s and UNDO MEMORY — see `meshBudget.js`, which carries the
  measurement as its comment.
- **One cap can hide another.** Raising the commit ceiling did not make a dense
  GLB face-editable: `vrFaceCap` (1000 triangles, Settings ▸ VR) gates
  `enterFaceEdit` and was always the tighter gate. A suite that entered a session
  on a 19k-triangle sphere silently did nothing, and the "no preview was streamed"
  check after it passed VACUOUSLY — the premise check is what caught it.
- **A uniform's VALUE must be runtime-ready, not the authored form.** A colour param
  authored as `'#e62610'` handed to three throws `uniform3fv ... cannot be converted
  to a sequence` from INSIDE the render loop, every frame. Literals were converted
  sRGB->linear and uniform values were not; a sampler's value must start `null` with
  the asset reference carried alongside, since three cannot upload a hash string.
- **three's varyings are CONDITIONAL, so a generated shader must ask for them.** A
  graph reading UV needs `USE_UV` in `material.defines` or `vUv` is not declared at
  all on an untextured material. And an injected body that runs BEFORE
  `<normal_fragment_begin>` must read the varying `vNormal`, not three's shaded
  `normal`, which does not exist yet at that point.
- **The FIRST render after installing a material is where three builds its program**,
  so a pixel probe must render TWICE (or discard a warm-up sample) or it reads the
  pre-injection picture — intermittently, which is worse than never.
- **`palette.js` derives each object's colour from its uuid, so any pixel threshold
  measured against "the base" is a bet on which cube the run produced.** Measured: a
  red-multiply's r:g swing was 1.42->1.52 on a reddish cube and 0.86->1.09 on a blue
  one. Compare two GRAPH colours on the SAME object, compare a shadow response to the
  base material's own IN THE SAME CHANNEL (letting each pick its own dominant channel
  compares a base's blue against a shader's red), and neutralise the base colour at
  setup — that took one metric from a 20-38 spread to a stable 82.3.
- **Two things a planned optimisation was FOR can already be true.** SH6b specified
  compile-once-and-clone-per-object for scene-wide shader graphs, to make three's program
  cache dedupe. Measured: **0.73-0.88 ms per object** for the whole compile-and-install
  (24 objects in 17-21 ms), programs already **22 -> 23 for 24 objects** because
  `customProgramCacheKey` hashes the injected code, and per-object base colours already
  survive *because* each object gets its own `base.clone()`. Sharing one material would
  have saved under a millisecond while introducing the colour flattening the plan itself
  warned about. Declined on evidence and the number kept as an assertion (the
  chunked-meshgeo precedent, where a protocol was nearly built for a phantom).
- **A CACHE that nothing pokes is invisible to every derived.** `applyMaterial` installed
  a compiled shader material without `objectsGroup.update(v=>v)`, and THREE trees are not
  reactive — so the Inspector's shader-driven notice never appeared and its own
  `material` derived was equally blind. Any module keeping scene state in a Map beside
  the tree has to poke the store the observers read.
- **A RESTORE that leaves the SOURCE in place is undone by the thing that reconciles
  them.** Shader Detach put the object back on its base material but left the graph
  document, so the objectsGroup reconcile — which exists so a late joiner's graph
  compiles when its object arrives — correctly saw "a graph whose target is not driven"
  and re-installed it. Detach deletes the document instead. Adding the missing poke is
  what made it instant rather than eventual, which is the only reason it was noticed;
  and where there is nothing to delete (a SCENE-inherited graph) the honest move is to
  explain rather than offer a button that undoes itself.
- **A fallback belongs in the REGISTRY, not in the disable path.** A shader graph names
  its backend, so a module being disabled is only one way to reach an unknown one — a
  peer that never installed the module gets the same document, and refusing to compile
  would leave that peer with an error it cannot act on. Fall back where the lookup
  happens, stamp what you fell back FROM, and keep the document's original key so
  re-enabling restores the intent instead of having rewritten the graph.
- **A RAW NUL byte in a source file makes it BINARY to every text tool, and msys hides
  it.** `shaderCompile.js` shipped with 6 of them inside string literals (Map-key
  separators): `grep` answered "Binary file matches" instead of showing the line, git
  diffed it as `Bin 11482 -> 11488 bytes`, and the Read tool renders NUL as a SPACE, so
  the source looked normal and an exact-match Edit silently could not match. `cat -A`
  shows `^@` -- but `sed`/`hexdump` under msys stripped the byte and reported clean LF,
  so the check has to be a NODE read of the raw bytes. Write the two-character escape
  instead; the runtime string is identical (verify against the old blob in a `.cjs` with
  `execSync`, since a bash redirect mangles NULs and will tell you the files differ).
- **A MULTI-OUTPUT node cannot be typed by the output that happens to be read first.**
  The shader compiler declares one temp per node, so a Texture reached through its `.a`
  output emitted `float t = texture2D(...)` -- a GLSL type error whose reachability
  depended on EDGE ORDER. The temp takes the node's own `nativeType`; each output's type
  comes from the catalog. Split exists only because of this rule.
- **A stage-specific value that EXISTS in the other stage fails silently.** `vUv` is a
  varying in the fragment shader and an `out` in the vertex one, so a vertex body reading
  it COMPILES and samples nothing -- a wrong picture with no message, which is worse than
  a refusal. Translate such defaults centrally (one table), not per socket, and refuse a
  node that genuinely cannot work in a stage (no view vector and no `dFdx` in a vertex
  shader) with a message naming both stages.
- **A sampler with nothing in it is BLACK, not neutral.** three substitutes its own empty
  texture for a null sampler and that samples to zero, so a Texture node wired to albedo
  turned the object black before the user had picked anything, and a hash still being
  pulled did the same to a late joiner. An unpicked node emits opaque white (the multiply
  identity, no sampler at all) and an unresolved hash holds a 1x1 white placeholder.
- **A plain Map read gives a `$derived` no signal.** The texture picker reported
  "loading" forever for an image that HAD loaded: a decode finishing is not a store
  write, and `shaderTextureFor` is a Map lookup. Notify on every resolve and let the
  component depend on a tick -- the `$derived`-compares-with-=== family, one step out.
- **A feature with no ENTRY POINT is invisible to a suite that supplies its own.** The
  Shader tab shipped with 20 green checks and no way for a user to open it: the suite
  set `shaderEditorClose` directly. Same family as "a component that crashed on mount
  is invisible to store-reading checks", one step earlier. Drive the real opener. Note
  the two "+" add-menus (DockTabs.svelte AND Flow.svelte) keep SEPARATE item lists.
- **xyflow dereferences `node.position` while adopting nodes**, so a graph document
  without positions — created programmatically, arriving from a peer, or written by a
  tool that ignored layout — crashes the whole editor on mount. Fill it in at
  normalize time, on a DETERMINISTIC grid so two peers still agree byte for byte.
- **A latest-wins stamp must be MONOTONIC per key.** A gesture writes several times
  inside one millisecond, so those edits share a `Date.now()` and a `>=` guard drops
  every one after the first — the drag AND the undo after it silently fail to
  replicate. Bump past the previous stamp, and refuse only a STRICTLY older document
  (an ordered DataConnection means an equal stamp arrived later).
- **A document can arrive BEFORE the object it targets.** The handshake requests
  objects and per-object records together and the small reply wins the race, so the
  apply finds no target and nothing ever retries — a late joiner sat with the data and
  a plain material forever. Reconcile off `objectsGroup` (debounced); it also covers
  undoing an object delete.
- **`ObjectLoader` cannot rebuild a `WireframeGeometry`**, so a fixture that crafts
  a stale edit-overlay with one fails to parse for a reason that has nothing to do
  with the thing under test (it returned null and the check read -1). Craft such
  fixtures with a plain `BufferGeometry`.

- **An SVG sibling drawn AFTER your hit target steals the press, and bubbling
  cannot save you.** The animation ruler's tick `<line>`s and labels are drawn over
  the ruler `<rect>` as SIBLINGS, so pressing a tick hit the line, and a line has
  no ancestor with the handler — the rect is beside it, not above it. Put the
  handler on the `<svg>` and decide by coordinate (or mark decoration
  `pointer-events="none"`). The tell: a CLICK between ticks worked while a press ON
  one did nothing, and `document.elementFromPoint` named a `<line>`.
- **A crash on mount is invisible to a suite that only reads STORES.** A duplicate
  `{#each}` KEY (two animation keys legitimately share a time while a multi-selection
  is dragged through itself) THROWS in svelte and took the whole Animation window
  down — the pane stopped opening for real users while eight green suites sailed
  past, because every check around it read a store rather than the DOM. `pageerror`
  was logged and nothing more. helpers.cjs now COLLECTS page errors and `finish`
  FAILS the run on a render crash (`h.pageErrors(peer)` exposes them); never key an
  each-block by a value that can repeat.
- **A SYNTHETIC event does not travel the path a real one does.** The check for "the
  browser context menu must not appear" dispatched `new MouseEvent('contextmenu')` on
  the plot and passed while the native menu still came up for the user. `contextmenu`
  is DELEGATED by svelte, so panel chrome that stops pointer events on their way up
  stopped it too, and the app-root handler never ran. Block it with a DIRECT listener
  on the pane root, and assert with REAL right-clicks plus a window-level listener
  watching `defaultPrevented`.
- **Re-identifying moved items by their VALUE after a sort is not tracking them.**
  A multi-key drag re-found each key by matching the time it had just written; with
  snapping on, two keys of one track land on the same time constantly, both matched
  the same key, and one of the pair was dropped or duplicated. The fix is to TAG each
  moved item with the ordinal of the move that produced it and have the mutator
  REPORT where each one landed (`moveKeys`); `Array.sort` is stable, so an identical
  key still keeps its order. Any "apply a delta to N selected things" gesture has
  this shape.
- **A window derived from the two ends you are writing feeds back on itself.** The
  timeline's `viewSpan` is `viewEnd - viewStart`, so a pan that read it per move
  widened the view as it went — the same bug as the graph's value axis, one level up.
  Capture the span at gesture start. (Generally: a derived quantity used to compute
  the write it feeds is a loop; freeze it for the gesture.)
- **A value axis derived from the data cannot be live while you drag the data.**
  The graph editor's y range comes from the keys' min/max, so dragging a key moved
  the range, which moved the pixel→value mapping, which moved the value: the key
  barely followed the pointer and the axis looked locked. FREEZE the range for the
  gesture (`frozenRange`).
- **A parked playhead must not be read through the loop wrap.** `(duration/duration)
  % 1` is 0, so a playhead parked at the end of a looping clip read back as the
  START — "go to end" looked like a no-op and the next key-step went the wrong way.
  Read a not-playing transport straight off `pausedAt` (`parkedPosition`).
- **Whatever else changes the current clip must move the TRANSPORT too.** The
  transport stores which clip it plays, so setting `active` alone left the panel
  showing the new clip while playback carried on with the old one (reported twice:
  once for picking a clip, once for creating one). Every such path goes through one
  `switchTransportTo`.
- **A "length" field that silently retimes is a bug, not a convenience.** Clip
  length, retiming the movement and playback speed are three different operations;
  collapsing them made a door change speed when it was given more room. Split them
  and let the destructive one be asked for.
- **A modal move needs a way out.** Right-click-to-grab (the key follows the pointer
  with no button held) is only usable because a click/Enter commits and Escape puts
  every key back — implemented by re-applying the drag SNAPSHOT, which is also what
  keeps a long multi-key drag from drifting (absolute from the snapshot, never
  incremental).

- **A menu opens on the button RELEASE, and `contextmenu` is dispatched AFTER mouseup**,
  so by the time that event exists our own portaled ContextMenu is already mounted under
  the cursor and IS its target. No `contextmenu` blocker on the surface that was
  right-clicked can help, in bubble OR capture phase, because the event never travels
  through it - the pane-root blocker looked broken for two rounds for exactly this
  reason. Block it on the MENU (one line covers every menu in the app; submenus are DOM
  children and bubble to it). Diagnose with a window-level listener recording
  `{target, defaultPrevented}` for REAL right-clicks: it reported target DIV inside
  [role=menu], inPane false.
- **An overlay handle drawn AFTER the thing it belongs to steals its press.** The easing
  tangents were drawn after the key circles so they would win a coincident hit - but an
  ease of [0,0] puts control point 1 exactly ON its key, which made the KEY ungrabbable
  (caught as the graph key-drag silently dragging a tangent: 2 -> 2). Draw the secondary
  handle FIRST; the primary object wins. And give it the same button guard the primary
  has (`e.button !== 0`), or a right-click starts a drag AND eats the context menu.
- **A pair of editors on the same numbers must agree on their RANGES.** The curve lets
  an easing y overshoot past 1 (that is what a bounce is); the 132px numeric pad clamped
  0..1, so it drew an authored bounce outside its own box and would have flattened it the
  moment you touched the handle. Widen both, or clamp both.
- **A LOOP WRAP inverts an interval test.** Detecting "what did the playhead pass" from
  the previous tick position to this one is right until the playhead jumps from the
  window end back to its start - then the interval between the two positions is exactly
  the part it did NOT travel. Fire the two real pieces instead. Measured with the branch
  removed: the marker before the end never fired, the one after the start fired twice, and
  one in the MIDDLE that the wrap jumped over fired spuriously. pingpong needs none of
  this, its reflection being continuous. The test lesson is the same shape: asserting
  only that the near-end and near-start markers fire PASSES with the branch gone - the
  reading that separates them is the middle marker that must NOT fire.
- **A resize grip capped by a CONSTANT escapes a short pane.** The clip list clamped at a
  flat 360px whatever the pane’s height, which fits inside a tall dock and pushes the
  grip past the window bottom on a short one - with no way back, because the thing you
  would grab is gone. Take the ceiling from the measured container, and re-clamp when it
  SHRINKS (dock resize, window resize, undock, or a stored pref from a bigger pane).
- **`updateKey` only PATCHES a key that exists; `addKey` is what inserts.** A test that
  seeded four keys with `updateKey(uuid, track, 0..3, ...)` silently got two, because
  addTrack seeds exactly two - and the suite then measured a two-key row while claiming
  four. Related: `play(uuid, clip, {from})` takes an ELAPSED offset into the run, NOT a
  clip time, so `{from: 2, reverse: true}` on a 2s clip means "already finished", not
  "start at the end" (which is `{from: 0}`).
- **A brief keystroke cannot be caught by a settled store read.** Probing Ctrl+V with
  `keyboard.press` showed the mic closed even with the bug in, because the keyup resets
  the flag on the way out - HOLD the combo and record whether the mic EVER opened. And
  order matters: the first-ever `getUserMedia` outlasts a short hold, so a modified-key
  probe made before a bare-V probe has warmed the stream passes vacuously.
- **Counting the undo stack is not a safe way to assert "one entry per gesture"** late in
  a long suite: `recordEntry`’s LIMIT trim evicts the oldest, so a correct gesture can
  leave the depth unchanged (it read +0 while undo worked perfectly). Assert the
  PROPERTY - that ONE undo reverts the whole drag - and redo to carry on.
- **Any op that turns a SCREEN gesture into geometry has two traps.** (1) Compute the
  crossing point per WELDED EDGE, never by intersecting each triangle's own plane: two
  triangles sharing an edge get different points wherever they are not coplanar, i.e. a crack
  down every crease (the knife). (2) A screen-space parameter along a projected edge is NOT
  the 3D parameter under perspective — convert with the view-space depth
  (`u = t*w0 / (w1 + t*(w0 - w1))`) or the split drifts toward the camera.
- **Splitting a triangle: WALK THE BOUNDARY to pair the remaining polygon.** Going round
  corner -> other0 -> other1, a cut leaving at q and re-entering at p makes the polygon
  q, other0, other1, p. Any other pairing (p, q, other1, other0 was the knife's first
  attempt) covers a DIFFERENT quad, so the halves overlap and the mesh reads non-manifold
  where they meet. Also: a triangle with only ONE crossing must still be split, or its
  neighbour — which has that crossing as a real vertex — meets a T-junction.
- **Classifying a straddling triangle by its CENTROID is not clipping.** Symmetrize's first
  pass did that and left a jagged half the mirror could not meet (8 odd edges on a plain box,
  which has no vertices on the plane at all, so every side face straddles). Clip against the
  plane (Sutherland-Hodgman) and PIN each crossing exactly onto it, so the two triangles
  sharing an edge weld. And remember a reflection flips HANDEDNESS: copy the winding verbatim
  and every mirrored face is inside out, which looks fine until you can see through the model.
- **`Scene.svelte` is `lang="ts"`** — a JSDoc `@type` cast on a `let` there is IGNORED, so an
  un-annotated `let x = null` counts against the baseline. Use TS syntax in that file (the
  mirror of the Inspector rule: JSDoc in plain-`<script>` components, TS in `lang="ts"` ones).
- **BEVEL means three different operations, and only one of them is cheap.** A FACE bevel
  is inset+push, watertight for free. A VERTEX or EDGE bevel has to REMOVE the corner and
  hand every face around it the offset points that belong to it — skip that and the mesh
  cracks along the edges those faces shared (12 non-manifold edges on a box; the first edge
  bevel was dropped over exactly this). The surgery that works is per LOGICAL FACE: the
  face BOUNDARY names the two real edges at the corner (a diagonal never appears in a
  boundary), offsets are keyed by EDGE so the two faces sharing one land on the SAME point,
  and the face is re-fanned from its new polygon. Two follow-on traps: a multi-segment edge
  bevel turns the strip side into a CHAIN, so the endpoint face needs every point on it, not
  just the two ends (2 odd edges per extra segment otherwise); and the width must be clamped
  per edge (0.45 of its length) or two bevels on one edge cross.
- **`commitMeshGeoSnapshot` is POSITIONS-ONLY.** Any op that changes the triangle count
  loses groups and uvs through it, because the carry-over cannot apply — a textured mesh
  came out unmapped. Use `commitMeshGeoTriple` for anything outside a face session (it also
  carries the stored topology).
- **A geometric assertion has to measure the part that MOVES.** "How far does the mesh
  reach" reported the same number for a flat chamfer and a hollow one, because a hollow
  moves the INTERIOR rings while the outer corners stay — and on a box it was reading a
  different corner entirely. Measure inside the band, and take the min or the max depending
  on which way the feature pushes (this cost three wrong red/green readings across the
  vertex and edge bevels).
- **A helper that indexes SESSION state cannot be reused outside that session.**
  `quadRingKeys(a, b)` takes triangle INDICES and reads the face session's `workingTris` (99 K5: the frame),
  so `diagonalEdgeKeys` — built on it — returned an EMPTY set whenever no face session was
  open. Two consequences went unnoticed for a long time: the quad-structure WIREFRAME was
  silently the raw triangulation in VERTEX mode, and M9's vertex slide offered face
  DIAGONALS as slide directions. It reads the shared edge off the two triangles now.
  `internalEdgeSet(geometry)`/`edgeKeyOf(a, b)` are the session-free exports for "which
  edges are real". The tell: a check comparing the overlay against a raw
  `WireframeGeometry` PASSED — it was asserting the bug.
- **A CONSTRAINED gizmo drag must re-seat the proxy when it ends.** The proxy is wherever
  the pointer left it, which under a constraint (vertex slide) is deliberately NOT where
  the vertex went. The next gesture then reads that offset as its starting delta and flings
  the vertex across the mesh. `setAnchor(selectedHandle)` at drag end is the fix; the same
  applies to any future constrained transform.
- **An editor HANDLE that lives in world space needs a SCREEN-space size.** Vertex dots
  were a world-size sphere (1.2% of the object diagonal), which vanishes when you zoom
  out of a large mesh and swallows the geometry up close — the reported "dots are too
  big" was really "dots are the wrong size at every zoom". They are ADAPTIVE now: the
  per-instance MATRIX carries a camera-distance scale so each dot covers ~9 CSS pixels
  (`vertexHandleAdaptive`, default on; `vertexHandleScale` multiplies the pixel size, or
  the world size in `fixed` mode). Two things this taught: put the size in the instance
  matrices, NOT the geometry (baked into the sphere the multiplier cancelled itself out,
  since it scaled both the requested size and the base), and `tickMeshEdit` must watch the
  CAMERA as well as the object — a screen-constant handle changes on every orbit even
  though nothing moved. Also mind units: the pixel figure is a DIAMETER, the sphere
  parameter a RADIUS.
- **The gizmo is ONE control, so its prefs belong to the session, not to a mode.** The
  Local/World segment sat inside the faces-only branch of the mesh toolbar, so edges and
  vertices had no orientation control and the vertex proxy never read the pref at all;
  there was no way to hide the gizmo either. `meshGizmoEnabled` + `faceGizmoSpace` are now
  honoured by all three element modes (`attachFaceGizmo` gates on both, meshEdit's
  `setAnchor` reads them through `registerGizmoPrefListener`). When a control only makes
  sense in one mode, that is a design decision — check it is a decision and not an
  accident of where the markup happens to live.
- **A BRIDGE's walls face inward or outward depending on what the tunnel IS.** Deleting
  both caps from ONE shell punches a hole THROUGH a solid, and you see a hole's INNER
  surface; two SEPARATE shells get an exterior tube seen from outside. Winding always
  outward is right for the tube and inside-out for the hole (reported as "I had to flip
  normals after bridging two quads of a subdivided cube"). `bridgeFaces` decides with a
  shell test. Related test trap: bridging a UNIT cube's full top and bottom faces is the
  DEGENERATE case (the walls land exactly on the cube's own sides, 8 odd edges) — inset
  both caps first to get the scenario a user actually hits.
- **`highlightFaceByTriangle` heals a stale selection by CLEARING it** (`healStale`,
  default TRUE): if the picked unit is not a subset of the current selection, the
  selection is emptied. Building a multi-selection with `faceEditSelectedTris.set(...)`
  and then highlighting one of its members therefore WIPES it whenever granularity
  resolves a bigger unit — e.g. an inset cap is coplanar with the ring it stitched, so
  Face granularity resolves all 10 triangles and the heal fires. Pass `false` when the
  selection is the thing you mean.
- **State attached to a geometry must survive the LIVE PREVIEW, not just the commit.**
  `liveGeometryUpdate` built a FRESH BufferGeometry on every frame of a face gesture (99 K5: only when the
  layout changes — a grab and a same-layout scrub write in place),
  so anything hanging off the geometry (P9's stored topology; anything similar you add)
  is gone by the time the commit runs — and a commit-side carry-over then finds nothing
  to carry. The symptom is maddening because the commit path looks correct in isolation:
  the rotated band still lost its quads after `applyGeometrySnapshot` already carried
  them. Any per-geometry channel needs the carry in EVERY swap site (there are ~13
  `applyGeometrySnapshot`/`applyMeshGeo` calls), which is why both routes go through one
  `carryOrDeriveFaces`.
- **A guard whose adversarial case isn't adversarial proves nothing.** Subdivide's
  authored partition was verified on a flat box face — and derivation produces the SAME
  four sub-quads there (bilinear children of a rectangle are rectangles), so the check
  passed with the feature ripped out. Only a NON-PLANAR quad separates them (4 authored
  vs 1 derived). Same shape as the "check that cannot fail" trap: when a fix exists
  because derivation is unreliable, the test input must be one derivation actually gets
  wrong, and the honest way to show that is to COMPUTE THE COUNTERFACTUAL in-test
  (clear the stored data, re-run the derived path, assert the numbers differ).
- **PERSISTENCE has the same GLTF hole the wire had, and it hides better.** autosave
  snapshots the scene as ONE GLTF export, so a material ARRAY comes back as a Group
  of single-material child meshes: the scene still LOOKS right — identical pixels —
  while the object is no longer one mesh with slots, which is why it survived review
  and only showed up as "after reload the UV editor has one texture and no slots".
  Anything GLTF cannot round-trip must ride BESIDE the snapshot and REPLACE its GLTF
  twin on restore, keyed by the `__uuid` stamp: `animated` does it for rigs,
  `multiMaterial` now does it for slot arrays (`restoreMultiMaterial`). `.tpscene`/
  sessions were never affected — they use toJSON already. When adding any per-object
  state, ask which of the FOUR paths carry it: the wire, autosave, sessions, and
  undo — they do not share a serializer.
- **Measure a rotation from the CENTROID, never the bounding-box centre.** The box of
  a rotated point set has a DIFFERENT SHAPE, so its centre is not the rotated image of
  the old centre: a 1-degree key rotate measured 1.51 degrees and a 10-degree one
  16.1. The mean of the points is rotation-equivariant and reads exactly 1.000 /
  10.000. (The same check with a loose 12-degree tolerance had passed, which is how a
  wrong metric survives.)
- **A HANDLE that wins the press will win a test's press too.** The placed UV origin
  deliberately takes priority over vertex picking, and the placed-origin rotate check
  aimed its grip at the furthest selected point — which is exactly where the origin had
  just been dragged, so the "rotate" dragged the origin and reported the feature dead.
  A synthesized grip must keep clear of every handle, and the section needs a premise
  check that the press started the gesture it meant to (`gesture === 'drag'`).
- **A ROTATION guard needs an angle; every invariant a rotation preserves is also
  preserved by a WRONG rotation.** The UV rotate's first checks were "the pivot did
  not move" and "every point kept its distance from it" — both stay GREEN when the
  gesture COMPOUNDS (a compounding rotation is still a rotation, just eight times too
  far), proven by putting the compounding call back. What catches it is the swept angle
  of the selection's centroid about an OFF-CENTRE origin: 0.0 degrees instead of 90,
  because eight 90-degree steps come to five full turns. Measure the quantity the bug
  changes, and pick a gesture count that does not land the wrong answer back on the
  right one (a 4-step sweep would have read 360 = 0 too).
- **A RELATIVE check cannot see a stale selection: it reads through the same stale
  lens.** After a UV commit renumbers the indices, `du === 1/64` still held for the
  selection's own reported points — they had all drifted together onto a different
  cluster. The guard has to anchor OUTSIDE the suspect state: on the coordinate the
  user clicked, demanding nothing is left one pixel behind (the real symptom is a
  cluster tearing, 4 of 6 corners stranded).
- **A grip for a synthesized gesture must be a point that EXISTS, and its pixel must
  really be the target.** Aiming a UV rotate at (uMax, cv) picked a spot a box has no
  corner at, so the press PANNED and three assertions passed vacuously; aiming at the
  furthest corner instead put the pixel under the app's corner chrome, and the press
  hit a button (`elementFromPoint` said so — reading handler code would not have).
  Choose from the actual selected points and verify the pixel resolves to the canvas.
  Related: a rotate can push the mapping outside 0..1, after which every later section
  aims off-canvas — re-frame between sections.
- **A capability gate copied from the WRITE path silently disables READ.** The UV
  editor gated its whole canvas on the meshgeo snapshot cap, which exists because a
  GEOMETRY COMMIT must fit one message — nothing to do with viewing a UV map, and
  nothing to do with painting (which writes a texture, never geometry). Every real
  model is over that cap, so the editor looked broken for exactly the assets it was
  built for. Split the gates (`uvViewable` vs `uvEditable`) and say in the UI which
  one is refusing.
- **Texture sampler state is NOT part of a texture swap.** Replacing
  `material.map` preserved only `colorSpace`, so painting over an imported texture
  changed three things at once: `flipY` false→true (glTF sets false, three's
  CanvasTexture/TextureLoader default true → the image MIRRORS, permanently, because
  GLTFExporter then bakes a self-consistent flip), `wrapS/T` Repeat→ClampToEdge
  (glTF's default sampler wrap is REPEAT → tiling stops and borders smear), plus
  KHR_texture_transform's repeat/offset/rotation, `channel`, anisotropy and filters.
  Use `copyTextureParams`, capturing the outgoing map BEFORE `dispose()`. Any
  UV↔pixel mapping must then branch on `flipY` (`canvasY`): with `flipY=false`, v=0
  samples the image's TOP row, so canvas y = v·h, not (1−v)·h.

- **threlte's context stores are READ-ONLY now** (the stable migration):
  `useThrelte().camera` is a `runeToCurrentWritable` whose `.current` is a
  GETTER ONLY, and `useParent()` has no `.set` at all. So `camera.current = x`
  throws "Cannot set property current … which has only a getter" and
  `$cameraParent.position.x = v` (which svelte compiles to `store_mutate` ->
  `.set()`) throws "store.set is not a function". Both sat in
  PointerLockControls and silently killed the PLAY-MODE CAMERA SWAP and the
  DUNGEON SPAWN (every peer landed in one room) until #17-A. Write through
  `camera.set(...)`, and for a parent/ref store resolve it to a local const and
  mutate the OBJECT. This extends the never-write-through-a-derived-store rule:
  `.current` is no longer assignable either.
- **A document-level `pointerlockchange` listener must ignore locks it does not
  own** — PointerLockControls' handler fires for ANY pointer lock, so a module
  possess with `mouseLook` used to yank `$isLocked` and the camera. It tracks a
  `held` flag now; possess locks `<body>`, never the canvas (a synthetic
  offscreen div gets `WrongDocumentError`, and from a devtools console there is
  no user activation at all, so it degrades with a toast).
- **An async `on:change`/`on:click` must capture `e.currentTarget` BEFORE
  awaiting** — it is null once the handler resumes ("Cannot set properties of
  null"). Bit the zip input while fixing svelte-check's `e.target` errors.
- **Backticks inside a double-quoted bash string are COMMAND SUBSTITUTION** and
  silently eat the identifiers (mangled a commit message and CLAUDE.md prose
  three times in one session). Same cure as the PowerShell/emoji rule: write a
  scratch `.cjs` and run it with node for any text containing backticks. COMMIT MESSAGES GO THROUGH A FILE (git commit -F), always - inline multi-line messages ate backticked words twice in one day.
- **flowbite `Button disabled` styling can go stale until the component
  remounts** — reported three times as a blocked cursor with the field filled,
  cured by closing and reopening the modal, and NEVER reproducible headlessly.
  Don't bind `disabled` to fast-changing input state; validate on click and say
  why inline. (Install feedback lives in a status region under the field for the
  same reason: a toast vanishes while the user is fixing the URL.)

- **#14 file-shape traps**: many core files are **CRLF + tabs** — a node-script rewrite
  must DETECT the newline and match the exact tab depth (a wrong-depth "match" silently
  MISSES). Some components are `lang="ts"` (use TS param types), others are plain
  `<script>` (JSDoc `@param` — never TS syntax); any NEW .js/.ts must be clean
  (noImplicitAny). Icon-only buttons need `aria-label` (an a11y warning counts against
  the baseline). THREE object trees are **NOT reactive**: mutating `.children`/`.userData`
  needs `objectsGroup.update(v=>v)` to poke, AND rendered components must derive from
  `$objectsGroup` (or a keyed-each on the same ref won't re-render). Related #15-O1
  trap: **`$derived` compares with `===`**, so a derived returning the SAME
  (in-place-mutated) THREE object never propagates — return a fresh SNAPSHOT object
  per poke (the Inspector `material` derived is the reference; adding the store as a
  dependency alone does NOT fix it). svelte-check
  baseline is **385 errors / 62 warnings** (2026-08-21, MEASURED on release/next after the
  21-E merge — consolidating PointerLockControls' two camera.set calls into one
  camera-follows-isLocked effect removed a pre-existing error, and the per-camera-looks
  round removed another; the release.yml gate moved with it; 419 -> 417 B5 -> 391 when 17-A
  moved the demo modules out -> 388 when #20 annotated Scene's `marqueeStart`, which was
  three implicit-anys) — hold it, and RATCHET IT DOWN when a change legitimately removes
  errors; the release.yml gate hardcodes the same numbers and must move with it. Svelte 5.5x added `state_referenced_locally` (intentional one-time
  prop reads take a `// svelte-ignore state_referenced_locally` line — WindowShell is
  the reference) and deprecated `<svelte:self>` (use a self-import).
- **Connection "connected" state = `$peers.openedPeers`, NOT `userdata.length`**:
  dialing whitelists the target in `userdata` at DIAL time (before approval), so a
  roster-length check shows a phantom peer while pending. `$peers` ticks
  (`peers.update`) on every open/close, so derive from `openedPeers` (#14 CN; the
  Users peers-trigger had this bug too).
- **`peer.id` does NOT go null on a signaling drop any more — and "is signaling up" is
  `peer.open`, never `peer.id`** (net-drop-1). peerjs's `Peer.disconnect()`, which runs on every
  drop of the signaling socket, sets `id` to null until the socket re-registers; everything
  that asked "who am I" during the gap read null. The cloud roles plugin
  (`getPeers().peer.id`) counted itself ALONE and wiped its role map, so a joiner came back
  from a healed drop a VIEWER whose edits never left it (net-drop B -> A red on every
  deployed build and green on a dev server, which loads no plugin). Core's own readers
  (own avatar, own locks, shared-library owner, chat, `atscene`) were wrong for the same
  seconds. `peerDrop.keepPeerId` puts an own getter on the one Peer core builds (live id,
  else the id it was created with); peerjs's `_id`/`_lastServerId`/`open`/`disconnected`
  are untouched, and `reconnectDial` checks `peer.disconnected` itself. Suite
  `net-drop` (own id at the cut; roles unchanged by the heal under
  `E2E_CLOUD_PLUGIN=https://theprototype.pages.dev/cloud-plugin.js`, the way to run any
  two-peer suite in the deployed condition on a dev server).
- A fixed overlay anchored under the Connect pill can't use a `position:fixed`
  click-catcher sized to the viewport — `.connect-wrap`'s `translateX(-50%)` makes it
  the containing block for fixed descendants (the transform gotcha). Close the
  ConnectInfoDrawer on an outside click via a `<svelte:window onpointerdown>` listener
  instead (excluding the toggle). Svelte's `slide` transition animates height, not
  transform, so the pill's centering survives the slide.
- Headless e2e can't reach a signaling server (peer.open stays false, `peer.connect`
  returns undefined). To drive the dial state machine, stub it:
  `Object.defineProperty(p.peer,'open',{value:true}); p.peer.connect = (id)=>({peer:id,open:false,on(){},close(){},send(){}})`.
- Svelte 5.5x runes-mode: a MULTI-CODE `svelte-ignore` comment only honors the FIRST
  code when space-separated — use COMMAS (`<!-- svelte-ignore a, b -->`), which works
  in both modes. And synthetic DOM events aimed at delegated attribute-form handlers
  (`onchange`, `onclick`…) MUST be dispatched with `{ bubbles: true }` — a
  non-bubbling `new Event(...)` never reaches the delegation root (bit the
  adjustable-params e2e after the xyflow v1 runes flip; real user events bubble).
- Svelte 5 forbids mixing `on:click` and `onclick` **per component** — match the file's
  existing style. In a RUNES-mode file (any `$state`/`$derived`/`$effect`) use the
  attribute form `onclick`/`oninput`; the `on:` directive is deprecated there and each
  use adds a svelte-check WARNING that counts against the baseline (bit the 203 sidebar
  rewrite). Runes-mode files can't use `$:` — and adding ONE `$state` to a `$:` file
  flips it to runes mode and breaks the build. Never introduce `$state` into
  legacy-mode components.
- a11y warnings count against the baseline too. A `<div>` you make keyboard-focusable
  should use `tabindex="-1"` + programmatic `.focus()` (the `a11y_no_noninteractive_tabindex`
  rule only fires for tabindex `>= 0`; `.focus()` still works at -1). A container that
  needs click/drag listeners (grid background, tree drop-row) takes a targeted
  `<!-- svelte-ignore a11y_no_noninteractive_element_interactions a11y_no_static_element_interactions -->`
  (add `a11y_click_events_have_key_events` if it has `onclick` and no key handler).
  Adding `role="treeitem"`/`role="button"` etc. to dodge one warning can ADD others
  (treeitem then demands `aria-selected` + a tabindex) — prefer the ignore.
- Editing svelte files by exact-match is whitespace-sensitive; the files use TABS.
  When an Edit "String not found" repeats, `sed -n 'A,Bp' file | cat -A` shows tabs as
  `^I` — copy the exact indentation. Bare single-line substrings (no leading tab) are
  the safest anchor.
- Module-level `store.subscribe(cb)` runs cb SYNCHRONOUSLY at module eval — any
  `let` the callback reads must be DECLARED ABOVE the subscribe or the module
  TDZ-crashes the SSR eval ("Cannot access 'x' before initialization"; bit
  meshEdit/faceEdit twice in CL-B, and a THIRD time in the mesh-hardening batch:
  a new `meshEditTriWire` subscriber read `faceEdited`, declared 1500 lines
  lower, and the whole app failed to boot — every suite died in setupPage's
  `waitForFunction`, which is the signature). Related svelte 5.56 strictness:
  `bind:X={undefined}` on a prop WITH a fallback hard-errors
  (props_invalid_value) — an uninitialized `let fogColor = $state()` bound via
  bind:hex CRASHED the whole scene inspector drawer; always initialize bound $state.
- **svelte-awesome-color-picker 4.x (runes rewrite, #15-C)**: it emits NO component
  events — `on:input` silently never fires; use the **`onInput` PROP** (payload is
  `{hsv,rgb,hex,color}` directly, not `event.detail`). And it writes its own snapshot
  back through `bind:hex`, CLOBBERING external writes (an env preset / selection
  change reverted while the picker was mounted) — all pickers pass `hex` ONE-WAY.
  Sky (background/fog) edits must go through `editEnvSky()` in environment.js:
  writing `scene.background`/`scene.fog` directly is reverted by the next
  `applyEnvironment()` (it re-applies the preset).
- **Toasts (#15-L/P)**: ONE system — `showToast(msg, actions?)` transient (5s/15s),
  `showInfoToast(id, text, actions?, onDismiss?)` STICKY info prompts (teal; never
  auto-dismissed, never folded by the "+N more" cap, removed via
  `dismissToastById(id)` — restore-session / first-run notice / share-or-stash are
  state-mirrored `$effect`s in Toasts.svelte). Both z-tiers live in one
  `.toasts-stack` wrapper (auto-margin centred — a transform would trap the
  children's z-index and break approvals-above-modals); connection requests are
  `.tp-toast--req` cards capped at 3 + a fold line; "Watching X" is a MODE BANNER
  pinned as the stack's first child, not a toast. `anyModalOpen` (appStore, derived)
  gates shortcuts.js + editorNavigation + inputRuntime behind the non-modal dialogs.
- **A decision somebody else waits on uses `showAskToast(id, text, actions, onDismiss, opts)`, never a timed action toast** (decision-toasts-sweep): a plain
  action toast closes after 15 s from under the finger. The ask is ONE sticky card per ask id (a second call replaces it), marked `ask: true` so
  `tpAgent` never offers it to an agent, closed only by the answer or `withdrawAskToast(id)`; its buttons also live on the notification BELL entry
  (`askEntries`) and go when it is answered. `tests/unit/decisionToasts.test.js` scans every timed toast with buttons and fails an ask on one.
- **On a coarse pointer every toast action button is 44x44** (1.92; ask cards included).
- **PWA (#15-N)**: `static/sw.js` is a deliberate NO-CACHE passthrough (install
  prompt without stale-build risk — `version.json` polling stays the update path).
  Never add caching without wiring skipWaiting to the version poll. Registered in
  App.svelte onMount, PROD only. `dragWindow` has an opt-in `resizable` option
  (persists `{w,h}` in the same `win:<key>` record) and an `axis: 'x'|'xy'` option
  (M0, default 'xy' so every existing consumer is byte-identical) — `'x'` is a
  WIDTH-only grip that persists just `w` and leaves the height `auto`, which is how
  a toolbox reflows its grid instead of growing a scrollbar.
- **The browser floor is written ONCE in `browser-floor.config.js`** (mac-browser-floor): Chrome/Edge 111, Firefox 114, Safari/iOS 16.4, WebGL 2, measured on the
  built app (ES2022). `vite.config.ts` pins `build.target` from it; postbuild `scripts/check-browser-floor.cjs` fails the build on shipped syntax newer than the
  floor's ECMAScript year and keeps the generated block in `static/boot-prefs.js` (the one-sentence refusal page for an older browser) in sync
  (`--write` after a change). The message names browser VERSIONS only, never devices. Raising the floor is a decision: edit the config, `--write`, update README. Vitest `browserFloor`.
- **A component's scoped `<style>` is UNLAYERED, so it beats EVERY Tailwind
  utility** — the flip side of the "unlayered global CSS beats utilities" trap, and
  it bites INSIDE a component too. `ToolboxWindow`'s `.tbx-btn { background:
  transparent }` silently beat the armed button's `bg-primary-600`, so the armed
  fill vanished **in the dark theme only** — every other theme's `theme.css` remap
  re-applies it with `!important` and therefore still won. The cure is a marker
  class the shell styles itself (`tbx-on`), and the LESSON for tests: assert the
  COMPUTED colour, never the class string, because the class string was right the
  whole time.
- **`@apply`-built utilities are compiled onto the CLASS, so the theme remap never
  sees them.** `ui-panel` is `@apply … bg-gray-800`, and `theme.css` remaps literal
  `.bg-gray-800` class NAMES — so a panel using `ui-panel` stays dark in every
  theme. Own the surface explicitly (`background: var(--surface, #1f2937)`) and keep
  `ui-panel` for radius/shadow + the bit8/contrast personality hooks.
- **An AUTO-APPLYING tool makes the DEFAULT armed op a behavioural decision.** When a
  plain click commits whatever is armed (the mesh editor's `faceAutoApply`), defaulting
  to a topological/destructive op turns every SELECTION click into an edit — the mesh
  session shipped with `extrude` armed, so clicking a face to look at it extruded it,
  reported as "clicking twice on a quad breaks the texture". Default to the
  non-destructive op (Move) and let the destructive ones be one key away.
- **`prefers-reduced-motion` suppresses `animationend`**, so any class cleared by
  that event sticks forever for those users. A CSS-animation-driven state class
  needs a `setTimeout` fallback alongside `onanimationend` (the toolbox one-shot
  flash).
- `$effect` tracks EVERY store read synchronously inside it — side reads (userdata,
  globalScene…) retrigger it and can hit `effect_update_depth_exceeded`, which
  UNMOUNTS the app. Wrap one-shot side work in `untrack(() => …)` so the effect only
  depends on its trigger.
- No `bind:value` ping-pong with store round-trips — widgets render from data and write
  via handlers (`setNodeData`).
- Media elements: `muted`/`volume` set as properties in an action, not attributes.
- The Threlte Canvas wrapper swallows **pointerup AND pointermove** mid-gesture —
  put both on `window`; only `pointerdown` belongs on the canvas.
- Threlte `<T>` `oncreate` passes the ref **DIRECTLY** (`CreateEvent<T> = (ref) => void`),
  NOT wrapped: `oncreate={(ref) => …}`, never `oncreate={({ref}) => …}` (the destructure
  silently captures `undefined` — this stranded every annotation pin at the origin +
  killed PingMarkers' animations, N1/roadmap-7).
- **svelte-awesome-color-picker v4 fires `onInput` ONCE ON MOUNT** (its
  `updateColor()` runs from an `$effect` and the first pass always differs from its
  own empty snapshot). A handler that mutates on every onInput therefore mutates
  when a PANEL MERELY OPENS: the Inspector's five pickers detached the environment
  preset to custom (opening Configure Scene relit the scene), broadcast light/object
  colour updates, and recorded undo entries for selecting a mesh. Every handler must
  ignore a value equal to the one it already holds (`sameHex()` — normalise, the
  picker round-trips through colord so case/#/alpha differ from `getHexString`).
  Suspect this for ANY third-party input component: "opening a panel changed my
  scene" is the signature.
- **Never write through a DERIVED store**: svelte compiles `$store.prop = value`
  into `store_mutate()` → `store.set()`, which a derived store does not have, so
  every such site throws `TypeError: store.set is not a function` AT RUNTIME while
  svelte-check and the build stay green. `$activeOrbit.enabled = x` (activeOrbit is
  derived over previewOrbit + orbitControls) threw inside `onPointerUp` and aborted
  the handler before `raycastSelect` — which killed SHIFT-click multi-select while a
  plain click still worked, because only the shift path enters the marquee branch.
  Mutate the RESOLVED object instead (`cameraPreview.setOrbitEnabled()`). That
  asymmetry is the tell: one gesture broken and its sibling fine means a throw
  partway through a shared handler.
- **The op TARGET in the mesh/face tools is `opTargetFace()`, never
  `faces[faceEditHighlight]`** — the latter is ONE coplanar group, so any path using
  it silently ignores Face/Triangle/Shell/Object granularity and the Multi set. The
  highlight and the toolbar ops always went through the target; the GIZMO drag did
  not, so a Shell pick lit up a whole island but dragged only the surface under the
  cursor (its weld-neighbour set stretching the shared corners = "some vertices are
  stuck"). `beginFaceGrab` accepts a synthesized target and carries its own
  `triIndices`; `attachFaceGizmo` STASHES that target, because once the pointer sits
  on a gizmo handle the live hover no longer describes the pick. 15-G hit the SAME
  anti-pattern in `bridgeFaces` (it expanded the pick to whole logical faces, so
  Triangle granularity was silently ignored) — the fix there is the general one:
  split the ACTUAL selection into its connected components (`componentsOfTris`).
- **Mesh ops must survive a CLOSED region and a MULTI-SHELL pick.** A closed
  selection has no boundary edges, so extrude's walls degenerate and every vertex
  just translates — Select-all/Shell/Object + Extrude slid the whole object sideways
  along whatever the averaged normal was. Refuse and explain. And a multi-selection
  spanning separate shells arrives as ONE synthetic face whose centroid sits in the
  gap between them, so ANY op that reasons from a face centroid is wrong there:
  derive wall directions LOCALLY (`edgeOutward` = edge × the owning triangle's
  normal) and shrink per CONNECTED COMPONENT (`insetFace`), never from the union.
- **New geometry needs its UVs authored, not copied.** `applyMeshGeo` rebuilt from
  positions alone until M1, which silently destroyed the mapping of any textured
  mesh. Carrying `uv` is only half of it: the first pass gave an extrude wall's far
  corners their BASE corner's uv, collapsing the wall's v range to zero and smearing
  one texel line up the side. Advance in uv space by (world distance × the base
  edge's uv-per-world-unit) so the aspect ratio holds. `preserveUVs` also reads
  through the PREVIOUS INDEX when the new count matches `index.count` — weld,
  entering sculpt and create-face all snapshot index-EXPANDED positions.
- **AO is a fullscreen pass and mobile GPUs mis-compile it**: `viewMode` defaults to
  `shaded-ao`, but `defaultViewMode()` starts coarse-pointer devices in plain
  `shaded`. The Chromium-151 gate in Outline.svelte came from DESKTOP ANGLE/D3D11
  evidence; on Android the same breakage still appears and the composer stops
  presenting, so the viewport keeps showing a STALE frame with nothing in the
  console. Symptom to recognise: visible viewport that never updates while you
  orbit, cured by switching to Shaded.
- **A DOM overlay that must AGREE with a threlte frame may not own a
  `requestAnimationFrame`** (15-H). threlte's OrbitControls calls
  `controls.update()` in a task in the MAIN stage; a private rAF is a different
  callback queue, so whenever it ran first it projected LAST frame's camera and the
  overlay trailed the geometry by one frame (the note-marker "jiggle"). Project
  INSIDE the scheduler — `useTask(fn, { stage: renderStage })` from `useScheduler()`,
  which runs after the main stage — and publish a store the DOM layer renders from.
  The tell-tale symptom: entering and leaving VR "fixes" it, because XR swaps the
  loop to `renderer.setAnimationLoop` and threlte re-registers its own rAF
  afterwards, flipping the callback order.
- **`OrbitControls.update()` re-derives the camera position from its own spherical
  state**, so a direct `camera.position.set(...)` is reverted on the next frame (it
  also means a *test* must never assert the numbers it asked for — park, READ the
  pose, compare with that). To move the editor camera, go through
  `objectActions.flyTo` (which also bumps `cameraClaim`, the explicit
  camera-handover signal in sceneStore) or write BOTH camera and `controls.target`.
  Continuous camera drivers translate both ends: deviation-watching cannot tell a
  user PAN from someone else grabbing the view (it would break every pan).
- An **`<svg>` is a REPLACED element**: `position: fixed; inset: 0` still leaves it
  at its 300×150 intrinsic box and silently CLIPS every child away — a full-viewport
  overlay needs explicit `width/height: 100%`.
- **flowbite's plugin emits `[type='checkbox']:checked { background-color:
  currentColor !important }`** — no background-color of yours can win the ON state
  of a custom switch at any specificity (it renders flowbite blue). Drive the fill
  through `color` instead of fighting it with `!important`.
- Anything drawn with **`depthWrite: false` loses the postprocessing passes**: the
  outline and N8AO effects read the depth buffer, so the AO and selection edges of
  whatever sits BEHIND a non-depth-writing sprite get painted across its face.
- **A projected world point at y = 0 is UNDER a terrain, so the ray through its pixel
  can miss the mesh entirely.** Every click-driven check of the flatten picks failed
  this way while the feature was perfect: `projectPoint([-7, 0, -7])` gave a pixel the
  app's own raycast resolved to NOTHING (measured: `hits []`), and a pick that hits
  nothing exits by design. Cast DOWN onto the target first, project the SURFACE point,
  and verify both that `elementFromPoint` is the canvas and that the app resolves that
  pixel to the intended object — the properties drawer covers the right of the viewport
  whenever anything is selected, which is the other half of the same helper
  (`aimAtSurfaceOf` in terrain-carve). Same family as the UV suite's "a grip must be a
  point that EXISTS".
- **A section that measures CHANGE must re-seed what earlier sections consumed.** The
  carve is idempotent, so by the third section there was nothing left to flatten and
  three checks read zero — correctly. Re-apply the noise (`reseedHills`) at the top of
  each such section, and take the undo-depth baseline immediately BEFORE the gesture,
  not before the setup that also records entries.
- **THE MESHGEO CHANNEL CARRIES A TRIANGLE SOUP, so any op committing through it must
  go NON-INDEXED first** — `applyMeshGeo` builds a fresh BufferGeometry with no index.
  The carve handed it a fresh Terrain's 625 positions and left a non-indexed mesh with
  625 vertices, which is not divisible by 3: three drew 208 arbitrary triangles plus a
  fragment and the terrain shattered on screen. `enterSculpt` had the answer already
  (`toNonIndexed()` before its first stroke, syncing the representation), and the
  expanded count then matches the previous index count, which is the case `preserveUVs`
  handles, so the uvs survive.
- **A BUFFER-LEVEL check cannot see a shattered mesh, and this one shipped.** Every
  metric the carve suite had stayed green while the mesh was garbage: vertex count
  "unchanged" (that WAS the symptom), both peers agreeing (equally broken), one
  message, one undo entry. The e2e skill says it plainly and it was not applied here —
  **for any op that rebuilds geometry, assert the TRIANGLES**: count divisible by 3,
  and no edge longer than the lattice it came from (measured 24.04m on a 1m grid with
  the fix out, 1.62m with it in).
- **Two different situations both produce "nothing moved", and reporting the wrong one
  is worse than silence.** A carve that finds no terrain under the road and a carve
  whose bed is already flat are indistinguishable if you only look at movement, so
  `carveAlongSpline` reports the count of vertices it REACHED (tagged on the returned
  array, the `withSlot` idiom) and the caller picks the message.
- **A repeat carve is NOT idempotent, and a test that claims it is passes vacuously.**
  The shoulder is a partial lerp toward the bed, so a second pass pulls it further
  (251 columns moved, then 152): the property is CONVERGENCE, not no-op. Measure both
  passes in the SAME unit — the first pass counted columns pre-expansion and the
  toast counts vertices post-expansion, so 251 vs 876 read as divergence when nothing
  had diverged.
- **A first click that loads its module dynamically feels broken.** Both carve entry
  points import `carveActions` on demand (to keep a static edge out of history's
  subtree) and a cold fetch of it plus its dependency graph measured ~1.2s in dev —
  long enough to look like a dead button, and long enough to make a 900ms test wait
  pass while nothing had run. The Inspector PRIMES the import while a road is merely
  selected (the moduleSDK idiom).
- **`toJSON` ALWAYS writes the vertex buffer, so "ship it parametric" does not make a
  scene file small.** Measured on a 48-segment terrain tile in a `.tpscene` (which is
  a zip): a PARAMETRIC, uncarved tile is 330.6 KB raw / **116.5 KB zipped**, and the
  same tile CARVED is 142.5 KB raw / **32.9 KB zipped** — the carved one is 3.5x
  SMALLER, because the carve goes through `applyMeshGeo`, which rebuilds the geometry
  from Float32 positions whose numbers stringify shorter and compress better. The plan
  had it backwards in both directions. The only route to a few-KB template is to ship
  no geometry at all: `{geometryParams, spline}` is **220 bytes zipped per tile** (2.1
  KB for ten) and a node re-runs `/create Terrain` + `applyGeometry` + the carve at
  load, since all three are pure functions of those numbers.
- **A CARVE is a mesh edit, so it LOCKS the parametric rows** (`applyMeshGeo` stamps
  `faceEdited`) — which is correct and worth knowing before designing a flow around it:
  after carving you cannot nudge the seed without Regenerate discarding the carve.
- Grid/pattern FOLLOW must snap by the **section period** (`cell × sectionEvery`),
  not by one cell: a cell-step translation maps the thin lines onto themselves but
  hops every THICK line one cell per step (15-H13).
- **A three.js XR controller cannot be hand-posed in a test**: `renderer.xr
  .getController(i)` returns the target-ray Group with **`matrixAutoUpdate = false`**
  (WebXRManager writes its matrix per frame), so setting `.position`/`.quaternion`
  and calling `updateMatrixWorld(true)` leaves `matrixWorld` at the IDENTITY —
  every controller-ray pick then fires from the origin and misses. Set
  `controller.matrixAutoUpdate = true` first (phase 57's VR spline checks; the app
  path is unaffected).
- WebXR hand joints: read them from threlte's `useHand('left'/'right')` store
  (`.current?.hand.joints[name]` — the SAME XRHand space it renders), keyed by
  HANDEDNESS. Raw `renderer.xr.getHand(SLOT).joints` by app slot index is unreliable (the
  tracked hand isn't necessarily at that slot). VR presence broadcasts joints wrist-local
  (rig-independent) + the wrist in the content frame; peers branch on `joints.length`
  (spheres vs the controller box).
- Shared THREE temp vectors corrupt values across helper calls — clone before reuse.
- Never write a store from inside its own subscriber (infinite flush loop) — read refs
  first, then mutate (also applies inside test `evaluate`).
- **Vite HMR module identity**: a page-side dynamic `import('/src/lib/x.js')` can bind a
  SECOND module instance once vite timestamps the app's copy (empty stores, false
  fails). Singletons are only reachable via the `window.__stores` debug hook — add a
  row to `$lib/debugHooks.js` when a test needs a new module.
- flowbite: Modal has no `onopen` (react to the bound store); Dropdown anchors to its
  previous sibling; toasts container keeps `pointer-events: none` (children re-enable).
- `event.code` (`Digit1`) for digit shortcuts — `event.key` breaks with Shift.
- Stores initialized `writable(null)`/`writable([])` infer `never` — annotate with
  JSDoc `Writable<any>`; keep NEW files clean (legacy implicit-any baseline stays).
- **Runtime = node >= 24**, pinned 24.19.0 + npm 11.17.0 in `.nvmrc`/`.mise.toml` (1.36; engines-gated, engine-strict .npmrc). Plain
  `npm install` works — the old `--legacy-peer-deps` requirement died with three 0.185
  (postprocessing widened its peer range). Dev https uses the repo's own `certs/`
  files via `server.https` in vite.config (vite-plugin-mkcert was dropped). npm 11
  gates postinstall scripts (`allow-scripts` warning) — if a native dep misbehaves
  after install, check `npm approve-scripts`.
- **Release ritual (V6)**: `npm version minor|patch` + `git push origin main
  --follow-tags` — the v* tag triggers `.github/workflows/release.yml` (build +
  svelte-check baseline gate + GitHub Release; UPDATE the gate's hardcoded numbers
  when the baseline moves). Full doc: committed `RELEASING.md`. The version bump is
  the SINGLE source of truth (About / peer handshake / .tpscene+.tpmodule
  provenance / static/version.json all derive from it).
- **BVH picking (17-D3)**: `Mesh.prototype.raycast` is three-mesh-bvh's accelerated
  version, which uses a geometry's bounds tree WHEN ONE EXISTS and otherwise runs
  three's original code — so a geometry with no tree behaves exactly as before and
  the only decision is which get one (`src/lib/bvhPicking.js`, called from Scene's
  one `pickSceneObjects()`). **Trees MUST be built `{ indirect: true }`: the default
  build REORDERS the geometry index buffer and renumbers every triangle, and
  `faceIndex` is how the mesh tools address triangles (Face/Triangle/Shell
  granularity, welded shells)** — the symptom is identical hit point + distance with
  a different faceIndex. A tree is stamped with the position attribute AND its
  `version` (needsUpdate bumps it) so in-place sculpt/vertex edits invalidate it;
  whole-geometry swaps are safe free (applyMeshGeo builds a NEW BufferGeometry). The
  live edit/sculpt target never carries a tree, and meshes under 1000 triangles are
  left alone. A ray landing on a SHARED vertex (a UV sphere seam, an axis-aligned
  equator ray) may be attributed to either touching triangle — same point, different
  faceIndex — so jitter parity fans off the symmetry axes.
- **Deps policy (2026-08-01, post-migrations)**: the A-D migrations SHIPPED — three
  0.185 + threlte stable, @xyflow/svelte 1.6 (flow editor on runes), tailwind 4 +
  flowbite-svelte 1.x (NON-modal native dialogs — see the modal gotcha), vite 7 +
  node 24. Still frozen (dependabot ignores + `npm run deps:check` FROZEN list):
  TypeScript 7 (until svelte-check peers ^7) and rapier (solver behavior). Everything
  else takes normal grouped-monthly Dependabot PRs. A playwright bump needs
  `npx playwright install chromium` or every suite fails at launch. svelte-check
  baselines DRIFT with dep bumps — re-measure on a pristine worktree before gating.
  **Default drift guard**: a bump can change a component/material DEFAULT with no diff in our
  code (1.93.0: @threlte/extras 9.23 `<Grid>` stopped writing depth, contact shadows/AO vanished).
  `npm run deps:defaults` (= `node scripts/ci/deps-defaults.cjs --diff`) prints every changed
  default of the threlte components the app imports + three materials/cameras/light shadows vs the
  committed `scripts/ci/deps-defaults.json`; `tests/unit/depsDefaults.test.js` fails while it is
  stale. The monthly deps lane reads the lines, fixes call sites (pass the old value), then `--write`.
- **Modal gotcha (flowbite 1.x)**: app modals (Settings/Modules/Sessions/Character/
  profile/Library) are NON-MODAL native dialogs (`modal={false}` → dialog.show()) so
  the z-tier chrome above --z-modal stays CLICKABLE (logo one-click close+menu,
  Connect bar, approval toasts, ThemedSelect body-portals). Never switch them to
  showModal(): the top layer makes everything else INERT — body-portaled menus and
  toasts go visible-but-dead, and top-layer popovers do NOT escape inertness. The
  ::before pseudo is the backdrop (non-modal dialogs have no ::backdrop); flowbite's
  outsideclose bbox math treats clicks on it as outside. ConfirmModal alone stays
  truly modal (blocking confirm). ESC = per-dialog onkeydown (no cancel event
  non-modal).
- PowerShell mangles emoji AND em-dashes when rewriting files, and inline `node -e`
  quoting breaks — write a scratch `.cjs` and run it with node for any file rewrite
  containing non-ASCII. Commit messages: **ASCII only** — a `▸`/em-dash inside a
  here-string can split it into a bogus git pathspec; no embedded double quotes either.
- CSS `transform` makes an element the containing block for `position: fixed`
  descendants — flipping the context menu with a transform mis-placed its fixed
  submenus. Menus/popovers that host fixed children flip with left/right/top/bottom
  only, never a transform. Context menus DO now cap to the viewport + scroll
  VERTICALLY (visible slim bar, `.ctx-scroll`) when too tall, but never horizontally
  (`overflow-x: hidden`); each submenu re-decides its flip locally in `openSubmenu`
  (not inherited from the root click) so deep chains stay on-screen. The fixed
  submenus escape the root's scroll box, so a scrolling root never grows an x-bar.
  16-Q5 PLACEMENT CONTRACT: open AT the cursor preferring DOWNWARD; when the content
  doesn't fit below, shift the WHOLE menu up so its bottom stays inside (never flip to
  the other side of the pointer); a scrollbar appears ONLY when the content is taller
  than the window; and while SEARCHING the menu keeps the top it opened with, caps the
  flat list to a bounded height, and offers a corner resize grip whose height is
  REMEMBERED per menu kind (`sizeKey` prop → `ctx:searchHeight:<viewport|nodes|
  object>`, a LOCAL pref). Menu rows can carry `revealFilter: true` (opens the
  search box without closing the menu — the node editor's "Search nodes…"; excluded
  from its own results).
- **Configure Scene DEEP LINKS** (`openSceneSection('Grid')`, or
  `'Camera:Saved views'` for a `data-anchor` sub-heading): never `showSidebar`,
  which TOGGLES and closed an already-open panel. Section.svelte expands the named
  section and lands it just under the sticky header by SCROLLING THE CONTAINER with
  the header height as an offset — plain `scrollIntoView` tucks the label underneath
  it. Do it as measure → scroll → re-measure → correct with an INSTANT scroll: a
  `smooth` one is cancelled by the reflow of the section it just expanded, and the
  scroller must be found by real SCROLLABILITY (computed overflow + scrollHeight),
  not class names.
- `backdrop-filter`/`filter` ALSO make an element the containing block for
  `position: fixed` descendants (same trap as transform). A `fixed` popup rendered
  inside `.app-sidebar` (which has `backdrop-blur`) centered on the SIDEBAR and spilled
  off-screen — render such popups at the component ROOT, not inside a blurred/filtered
  ancestor (roadmap 9 export-settings bug).
- The camera PiP frame deliberately sits BELOW the tiers (z-index 2): it is a
  viewport overlay whose picture is drawn by the render loop, so panels and HUD must
  cover it (16-Q6).
- **z-index: ONE SCALE (41 G3b), `ui.css` `:root`, lowest first** — `--z-canvas` 0 · `--z-canvas-overlay` 2 ·
  `--z-chrome` 30 (FABs, Controls pill, side drawers) · `--z-selection` 32 (phone strip, under every sheet) ·
  `--z-dock` 35 · `--z-sheet` 38 · `--z-window` 40..44 · `--z-phone-bar` 44 · `--z-hud` 45 · `--z-side-panel` 50 ·
  `--z-chrome-top` 300 (logo, undo/redo, Connect, the top-right corner) · `--z-popover` 1000 (main menu, profile,
  Add, search) · `--z-toast-low` 1050 · `--z-modal` 1100 · `--z-onboarding` 1150 (What's new, Welcome, tours) ·
  `--z-portal` 1180 (selects, context menus, drag ghosts — above the modals that open them) · `--z-toast` 1200
  (approvals). Modals COVER the logo (the old logo-above-modals one-click trick is gone). Use `var(--z-…)` /
  `z-(--z-…)` or `calc(var(--z-…) ± n)`; `npm run check:zindex` (CI) fails a page-level literal ≥ 30, a
  number code reads back carries `// z-ok: <reason>`. Old names (`--z-drawer/-bottom/-viewport/-menu`) are
  aliases. The camera PiP is `--z-canvas-overlay`. App modals are non-modal `<dialog>`s on `--z-modal`;
  `ConfirmModal`/`SessionPrompts` are true modals (top layer).
- **flowbite 1.x Dropdowns are TOP-LAYER popovers** (`popover="manual"`, `:popover-open`)
  — they paint above the ENTIRE page whatever the z-index (measured: a panel at 996
  covered the profile avatar at 2000, in the same stacking context). No z-index on an
  outside element can ever sit over one; either render that element INSIDE the popover
  (the profile circle now lives in the panel's 1.5rem notch, so it rides the same layer)
  or accept the panel on top. Diagnose with `elementFromPoint` + a clipped screenshot,
  never by comparing z-index numbers. A Dropdown also anchors to its `triggeredBy`
  ELEMENT: pointing it at a wide invisible wrapper (`#avatar-menu`, 208x0) made the
  alignment an accident of two matching 20px insets, which broke on phones — anchor it
  to the visible control and offset with a negative `margin-top` if it must overlap.
  Worse, floating-ui's placement DRIFTS under a mobile viewport (page scale != 1): the
  profile panel landed exactly the trigger's 20px inset too far right on a real phone,
  flush with the window edge. Where the edge is fixed chrome geometry, PIN it in CSS
  (`#avatar-dropdown { left: auto !important; right: 20px !important }` — !important
  beats floating-ui's non-important inline `left`) and leave it only the vertical axis.
- **`(pointer: coarse)` CAN be emulated after all** — a Playwright context with
  `hasTouch: true` reports coarse. What a desktop context canNOT emulate is the mobile
  VIEWPORT: only `isMobile: true` (page scale, mobile meta-viewport handling) reproduced
  the profile-menu drift, while plain `hasTouch` measured clean at every width from 320
  to 1280. For layout bugs a user only sees on a phone, add a page with
  `{ hasTouch: true, isMobile: true, deviceScaleFactor: 2.7 }` before concluding
  "cannot reproduce headlessly".
- **Unlayered global CSS silently beats EVERY Tailwind utility** (the flip side of the
  modal trick above): a plain `.css` file imported from a component is unlayered, so one
  duplicated utility in it outranks all of `@layer utilities` regardless of specificity.
  A stray `.hidden { display: none }` in `styles/chat.css` killed every
  `group-hover/*:flex` reveal in the app (object-list row buttons, Library cards) — the
  named rule was generated AND matched, and still lost. Never redeclare a Tailwind
  utility name in global CSS; when a hover-reveal "does nothing", enumerate the matching
  rules in the CSSOM instead of re-reading the markup (the classes look right).
- A **`position: absolute`** floating window parked past the right/bottom edge joins the
  document's scroll overflow and GROWS the page, which slides the fixed chrome (Connect
  bar, profile, corner HUD) sideways as you drag; `position: fixed` never contributes to
  that overflow. Every window is fixed — dragWindow, docking, and now the object list's
  own `dragMe` (the last holdout). `html,body{overflow:hidden}` hides the scrollbars but
  does NOT stop the growth.
- **Menus opened by a LONG PRESS need press-and-click backdrops**: the finger is still
  down when the menu appears, so an outside-click backdrop mounts underneath it and the
  lift closes what it just opened. ContextMenu's backdrop requires the `pointerdown` too
  (`backdropPressed`). Synthetic e2e events never produce that lift, so a check has to
  dispatch the backdrop's own click explicitly.
- **Mobile/touch** (roadmap 9): there is no `isMobile` store — gate with CSS
  `@media (pointer: coarse), (max-width: …)`. Touch has NO right-click and NO HTML5
  drag-and-drop: the canvas long-press opens the viewport menu (Scene) and a `+` HUD
  button (`MobileAddButton`, via the `viewportMenuOpener` store) does the same; the node
  palette adds on TAP (a real drag fires no click, so desktop drag is unaffected). Window
  drag/resize must use POINTER events, not mouse (object-list `dragMe` was the last mouse
  holdout). Floating windows clamp width/height to the viewport on load + on `resize`
  (Flow window) or their header buttons land off a narrow screen. Drag/resize handles
  need `touch-action: none`.
- **Responsive layout CSS-var bus (`fix/ui-polish-connect-settings`)** — chrome/drawers
  coordinate through custom props on `:root`, NOT hard-coded offsets: `--connect-bottom`
  (docked Connect bar height, published by Connect.svelte; side drawers tuck under it),
  `--controls-inset` (bottom Controls-HUD footprint on narrow; settings sheets bottom-clear
  it), `--dock-inset` (= `--controls-inset` only `≤500px`, else 0; docked Flow/Explorer
  content shrinks by it so its bg fills BEHIND the Controls while items stay above),
  `--bottom-inset` (docked Flow/Explorer height, for edge-docked windows). Plus a
  `.connect-docked` root CLASS (Connect toggles it) — side drawers cover the top-right
  chrome ONLY when set, else sit below the profile. Connect "docked" is JS-MEASURED (does
  the centred pill overlap the corner chrome?), not a fixed breakpoint — see
  `measureDock()`. Bottom-sheet mode (Inspector/NotesDrawer) is `≤640px` and its slide-UP
  transition must gate on that EXACT breakpoint, NOT the `≤820` `narrowDrawer` used for the
  floating-corner rounding, or the 641–820 side drawer wrongly slides up.
- **A window bigger than the screen can never be shrunk again** (18-B): the
  bottom-right grip is the only way to resize, so once it is off-screen the user
  is stuck — `document.elementFromPoint` at the grip returns nothing and a real
  mouse cannot reach it (measured on the mesh toolbox: grip at y=830 on a 720px
  viewport, which also meant that toolbox had NEVER been resizable with a real
  mouse at that height). `windowSize.js` has the two rules, and they answer
  different questions: `clampWinSize` = "does this size fit at all?" for LOAD
  and viewport-shrink, position-independent, with the viewport cap WINNING over
  the minimum (`Math.max(minW, …)` last is itself a way to end up wider than the
  screen) and the top chrome subtracted (a window may not sit under the Connect
  bar, so that strip is not usable height); `clampResize` = "can the corner go
  there?" while dragging — it stops at the viewport edge, the OS window rule,
  which is also what stops the window JUMPING out from under the cursor. Three
  more things that were not obvious: a window that GROWS needs its POSITION
  re-clamped (consumers apply their height after dragWindow has already clamped,
  so the initial clamp measured a smaller window — hence the ResizeObserver);
  `--dw-top` lets a content-height window cap against the space BELOW it
  (`max-height: 100vh` ignores the offset); and double-click on any grip resets
  the size while keeping the position.
- **A floating/absolute element off the RIGHT or BOTTOM edge grows the document (scrollbars
  + shifts the centred Connect pill); off the LEFT/TOP does not** — hence `body,html {
  overflow:hidden }` in `routes/+page.svelte` (full-viewport app; panels/modals scroll
  internally). Do NOT also clip the canvas-wrapper `div` — it risked the WebXR canvas.
  dragWindow lets a window go partly off (keeps a ~52px grabbable strip, top never above
  its header) and re-clamps FULLY on-screen via an IntersectionObserver "reveal" when it's
  shown again (the object-list's own `dragMe` mirrors this).
- **`@threlte/xr` 1.0.0-next.15 crashes on XR session end/inputsourceschange** —
  `setup{Controllers,Hands}.js` read `data.handedness` / index `stores[handedness]`
  unguarded in BOTH the `dispatch` helper AND the connect/disconnect store writes (four
  sites). A Cardboard/gaze input's handedness isn't in `{left,right,none}` and the
  session-end disconnect has `event.data === undefined` → `Cannot read properties of
  undefined` aborts the WebXR teardown (dark-blue viewport, re-entry locked). Fix = the
  **`guardThrelteXr` Vite transform plugin in vite.config.ts** (guards all four accesses
  with `?.` at load time, dev + build). Do NOT patch node_modules for this: Vite caches
  the transformed module and a node_modules edit alone keeps serving the stale crashing
  copy (only a vite.config change forces the dev restart). The plugin also needs
  `optimizeDeps.exclude:['@threlte/xr']` so the dep is served as SOURCE (not esbuild
  pre-bundled, which the Rollup-style transform hook wouldn't touch). SEPARATELY, the
  dark viewport itself is Outline.svelte driving ALL rendering through the EffectComposer
  (autoRender off) — its passes target canvas-sized buffers, not the XR framebuffer, so
  in WebXR it must `renderer.render(scene, camera.current)` directly (composer resumes on
  desktop).
- **Nothing in the app disables OrbitControls during a transform-gizmo drag** —
  threlte's `<TransformControls>` does it against ITS OWN context slot, so any
  churn in the default-controls slot (a camera preview unmounting + remounting the
  editor's OrbitControls) leaves the suppression pointing at an instance that no
  longer drives the view, and dragging an object ALSO orbits the camera. Scene's
  `dragging-changed` hook therefore suppresses orbiting itself through
  `activeOrbit` (16-Q5). Related: three keeps DOM listeners on a merely-dropped
  OrbitControls — dispose() it, or it goes on steering whatever camera threlte
  points it at. And its gizmo VISUALS live in a separate object (`getHelper()`),
  so `controls.visible = false` hides nothing.
- **A check that cannot fail is not a check** (16-Q6): the first deep-link
  assertion asked "is the section label somewhere below the sticky header" — true
  whenever no scrolling happens at all, so it passed while the feature was broken
  for the user. Assertions about POSITION need a tight band and a starting state
  that forces the behaviour (expand every section, scroll to the bottom first).
- **A viewport point probed while a floating panel is CLOSED is not a viewport
  point once it reopens.** mesh-edit-popup's outside-click check found an empty
  canvas pixel after Escape closed the toolbox, then re-entered the mode and
  clicked there — two extra Display buttons made the toolbox tall enough to cover
  it, so the click landed on the toolbox and the pick correctly survived. The
  check looked like a behaviour regression and was a stale measurement. Probe the
  phase you are about to click in, and when a canvas click "does nothing", print
  `document.elementFromPoint` at that pixel before reading any handler code.
- **A change you cannot make FAIL is a guess, so either prove it or drop it.**
  The mesh-hardening batch wanted a looser quad-pairing threshold; no scenario
  made it change behaviour, and measuring showed why — a 4-degree rotate twists a
  quad's triangles ~9 degrees apart, which no safe threshold covers. The constant
  was reverted to its old value (keeping only the NAME) and the measurement became
  an assertion documenting the limit for the topology rewrite to beat. Shipping it
  unproven would have been a silent behaviour change with no evidence behind it.
- **A threlte component that REMOUNTS comes back with its prop defaults** — the
  editor `<OrbitControls target.y={1.5}>` unmounts while a camera preview owns the
  view, so exiting threw the look-at point back to the origin. Snapshot such state
  at handover and copy it onto the FRESH instance (the store still holds the old
  one for a beat, so wait for a different object).
- **Mid-session HMR churn makes e2e runs LIE** (bit hard in 16-Q5): a suite that
  loads the page while vite is still re-transforming just-edited modules sees
  half-mounted components — three runs "proved" a working feature broken. Let the
  server settle (a couple of seconds) after the last edit before trusting red, and
  when store reads disagree with what you see, add a component-side debug hook
  (`window.__cameraPreviewDebug`, opt-in like `__outlineDebug`) to compare the
  COMPONENT's view with the store's.
  **19-A escalation — a DAY-LIVED server serves stale DUAL MODULE INSTANCES**,
  not just half-mounted pages: MeshToolOptions' `bind:checked={$faceAutoApply}`
  flipped the DOM checkbox while the app's real store never moved — the
  component was bound to a SECOND faceEdit instance from an older transform.
  Real users in that tab are broken too, not only tests. Two consequences:
  RESTART the dev server after heavy editing and BEFORE the final verification
  battery (kill-by-port + detached relaunch, then curl-grep a new symbol to
  prove it serves YOUR code); and never trust an A/B where both sides ran
  against the same long-lived server — it "proves pre-existing" for failures
  that are purely environmental, because both sides lie identically.
- **Svelte 5 DELEGATES `onkeydown`/`onpointerdown`/`onclick` attributes** — the
  handler only runs once the event reaches the app root, so any ancestor that
  stops propagation on the way up silently kills it. Panel widgets are exactly
  where this bites: the drawer chrome swallows pointerdown and the flowbite
  dialog swallows Escape, so DragRow's Esc-to-revert did nothing and a drag whose
  pointerdown never arrived jumped the value by the pointer's ABSOLUTE x (+22
  instead of +2, 16-Q3). For keys and pointer gestures inside panels, attach
  DIRECT listeners via `use:action` + addEventListener.
- A `derived` store that reads anything off `userData` must list `objectsGroup` in
  its dependencies — THREE trees aren't reactive, so the post-write poke is the
  only signal it gets; and any "is something selected" check reads the SET, never
  the sticky `selectedObject` (the camera PiP hit both at once, 16-Q4).
- An INSET viewport (camera PiP) is `setScissorTest(true)` + `setScissor` +
  `setViewport` on the SAME renderer after the composer pass — no second WebGL
  context (which would duplicate every texture/geometry on the GPU). gl clears
  respect the scissor box, so the inset clears only itself; remember gl measures
  y from the BOTTOM (`glRect`) and restore the full viewport afterwards.
- **Threlte's `camera.current` is a PLAIN PROPERTY** on a CurrentWritable, so
  reading it inside `$effect` registers NO dependency — the effect runs exactly
  once. Track `$camera` (the store) when you must react to a camera SWAP. This
  bit the #16-P5 camera preview: the swap happened but Outline kept rendering the
  editor view. Related: postprocessing passes BAKE their camera at construction —
  `composer.setMainCamera(cam)` re-points the built-ins, and third-party passes
  (N8AO) keep their own `.camera` that must be set separately.
- `Object3D.lookAt` faces **+Z** for plain meshes but **-Z** for cameras/lights
  (three swaps the matrix args), so aiming a camera MARKER with `lookAt` points it
  backwards. Camera markers, their frustum viz and the preview camera all use the
  camera convention (-Z forward); aim via Set-from-view or the gizmo. And looking
  through a marker means standing INSIDE its body mesh — the preview hides it
  locally (spectator-mode precedent), restoring `visible` on exit, never replicated.
- A context menu RESIZES while open (#16-P1 filter row, #16-P2 match list), so its
  `place()` must re-run on size changes (ResizeObserver, guarded against the
  maxHeight write looping) — it used to place only on open + window resize, and a
  menu opened near the bottom edge grew straight off the screen while filtering.
- THREE color management: `setHSL()` works in the LINEAR working space — pass
  `THREE.SRGBColorSpace` or lightness 0.5 hex-round-trips to `#bcbcbc`. Canvas
  ImageData palettes: write bytes straight from the sRGB hex (round-tripping through
  `Color` re-linearizes and darkens).
- Reference-space convention in vrControls: `getOffsetReferenceSpace` offset =
  **-(viewer displacement)**; snap-turn/teleport/world-pan math builds on it.
- Resolve a VR controller BY HANDEDNESS via `controllerIndexFor` (reads
  `controller.userData.handedness`, stamped from each `connected` event), NEVER the raw
  `session.inputSources` index — the slot↔handedness mapping flips on hands↔controllers
  and put the radial on the wrong hand (194). three's `getController(i)` slot order and
  the `inputSources` order DIVERGE after a swap (in-headset: slot0 in:right stamp:left):
  pose/ray/grabs resolve the slot by handedness, while buttons/axes read from the acting
  inputSource (`axesForSlot`). The squeeze loop, ALL follower panels, fly-aim and the
  peer-hand broadcast route through it (210). The trigger path is safe because it uses the
  firing controller (`event.target`); the reorder also drops in-progress grabs
  (`onInputSourcesChange`, 188).
- VR presence broadcasts in the shared CONTENT frame (worldRig-local, `worldToContentPose`)
  and peer avatars render back through the viewer's own rig (Player `peerFrame` mirrors
  worldRig) — so two-grip world-grab (which bends worldRig, not the camera) repositions you
  for peers (195). NO-OP when the rig is unbent, so desktop + normal-VR presence is
  byte-unchanged; change-detection also runs in the content frame (a grab leaves
  `camera.position` untouched). Reposition only — no scale on the wire.
- VR live face-adjust amount clamps are PER-OP: inset `[0.02,0.9]` (a signed `[-5,5]`
  let controller motion collapse it to ~0 and the confirm looked like a cancel, 192);
  extrude/move keep the signed range. A VR-created face winds toward a `viewerPos`
  (`createFaceFromVerts` — else it faces away and you see nothing, 191). VR Stretch =
  per-axis infinite sliders in the Edit▸Stretch menu (grab a `vrstretch-<axis>` handle,
  horizontal controller motion scales that axis), NOT a spatial gesture (193).
- Locks: `lockedObjects` holds REMOTE rows only (`[peerId, uuid, at]`, holder-first); what
  WE hold is `lockHeld.myLocks` (a `lock` carries our whole held set, `unlock` lets go).
  80a: the RECEIVER gates (`gateLockedEdit`: an edit of an object held by someone else is
  dropped and answered `lockreject`, which heals the sender's copy)
  (1.94: a message that REPLACES objects is an edit too: `object` / `group` / `objectfile` with
  `override` (`objectfile`: or `replace`) pass the gate for EVERY object they name,
  `lockTrust.gatedUuids`; the holder's own override, the heal, passes. A glTF `object`'s `uuids`
  is one id string per node, 1..64, none twice: `wireValidate.isObjectUuidList`, checked again in
  the applier, which refuses with a `refused:object` wireErrors row and never throws. No inbound
  message may name the receiver's objects group as its object, `addressedUuids`. Suite
  `wire-uuids-shape`: its negative rows are fenced by a valid object sent after them, and every
  page call has a time limit), a tie on the same object
  goes to the earlier `at` then the lower id, and the handshake carries the whole held set
  (caps flag `lk`, OPEN-CORE.md). A held object is read-only in Properties (`HeldBanner`,
  `heldReadOnly.js`), its flow opens view-only, and the viewport shows the holder's avatar
  (`lock-avatar` child of the highlight; suites counting highlight boxes skip it). Letting go:
  Release / Keep holding in the row menu, Object list chips, 5 min idle expiry asked 30 s
  before (`lockIdle.js`, never while alone), and a healed link lets go on BOTH sides at the top
  of `sendHandshake(..., {heal:true})` (the hook every fix4-net heal path ends in). ROOM LOCK
  MODE (`lockMode.js`): `select` (default) or `edit` = the first SENT edit takes the object
  (the claim goes out ahead of the edit on the same ordered conns) and it frees 3 s after the
  last; host-only writer (an admin under roles), `lockmode {mode, at}` latest-wins, the host's
  handshake carries it only once it was ever set. Roster changes are tied to the connection
  that made them (`rosterOrigin.js`). Suites lock-gate / lock-held-ui / lock-release /
  lock-mode / roster-origin.
- vite re-optimizes new deps on first page load (one reload) — rerun once; lazy wasm
  (rapier) needs a throwaway prewarm page in tests.
- Postprocessing composers (Outline) do NOT render in WebXR — VR indicators are
  scene-root shell/wireframe meshes that copy the selection's world transform per
  frame (never children of the object: they'd leak into GLTF sync).
- Module cycles: a static import that closes a loop back into `history` (via
  materialsHandler etc.) TDZ-crashes the SSR prerender — moduleSDK reaches optional
  libs (vrRadialMenu) via dynamic `import()` instead. `npm run build` (Rollup) can
  TOLERATE a cycle that `vite dev` (lazy ESM) TDZ-crashes — a green build ≠ a booting
  dev server; the dev 500 shows as the DOCUMENT returning 500 (stack only in the dev
  terminal). vrControls must NOT statically import peerHandler — put shared peer logic
  in a store-only module (peerApproval.js imports appStore only), 211.
- **The TDZ-cycle family around history.js**: `history.js` statically imports
  `flowRuntime`, so anything flowRuntime imports must not reach history/shortcuts
  statically — a flowRuntime → inputRuntime edge closed
  history→flowRuntime→inputRuntime→shortcuts→history and broke the SSR prerender
  with `Cannot access 'kindHandlers' before initialization` (#13-H3). Same cure as
  moduleSDK: PRIMED dynamic imports. Any module whose BODY calls
  `registerHistoryKind` (flowGraphs.js, joints.js) must never be reachable from
  history's own import subtree.
- **Node cards (flow editor)**: NodeWrapper's slot is a flex ROW — multiple sibling
  fields squeeze side-by-side into the ~150px card (three-letter inputs); wrap card
  content in ONE `flex w-full flex-col`. Its content div is also `relative p-3`, so
  absolutely-positioned Handles inside the slot anchor to the PADDED box, not the
  card edge — dynamic per-socket handles use per-ROW relative wrappers with `-mx-3
  px-3` (cancels the padding) + `style="top:50%"` so handles sit ON the card edge,
  centered on their label (ObjectFlowNode is the reference).
- **Autosave restore re-uuid'd every object** (GLTFLoader assigns new uuids on
  parse) — anything uuid-keyed silently orphaned (object flows, annotations).
  autosave now stamps `userData.__uuid` at export (GLTF extras round-trip it) and
  re-assigns originals in restoreSnapshot BEFORE adding/re-broadcasting. sessions.js
  never had this (toJSON/ObjectLoader keeps uuids). Any new GLTF round-trip needs
  the same stamp.
- `selectedObject` is `writable([])` and KEEPS the last object after deselect (the
  open inspector binds to it) — "has selection" checks need `?.uuid`, and the
  init value is a truthy empty array. `deselectObject()` clears ONLY the
  `selectedObjects` SET — anything that must react to deselection (the flow editor's
  scope-follows-selection, the desktop OUTLINE since #15-K) watches the SET, never
  `selectedObject` (#13-H bit this). Since #15-K the SET is authoritative: creation
  paths (createGeometry/Light/Group, addImported) populate it alongside the sticky
  primary, the outline traverses every set member's child MESHES (OutlineEffect
  renders meshes only — adding a Group outlines nothing), and `duplicateSelection`
  toasts on an empty set (the locked-VIEW state — set empty, primary = a peer-locked
  object — is the one deliberate fall-through). #15-O: a plain viewport click only
  SELECTS; properties open on double-click / the context-menu "Properties" entry /
  the object list, or always when `inspectorPinned` (pinned + deselect falls back to
  the Scene inspector via closeSelectionInspector).
- The Bash tool's `cd` leaks into the shared shell cwd — `Set-Location` back to the
  repo root before PowerShell git/npm calls.
- **Never `git stash pop` to undo a `git stash push -- <file>`**: if that file had no
  changes (already committed), push saves NOTHING and the pop takes an unrelated
  ANCESTOR entry off the stack — this repo's stash list still holds `feature/specator-mode`
  entries, one of which landed in Controls.svelte as a conflict. To A/B a fix, copy the
  files to the scratchpad, `git checkout HEAD -- <files>`, run, then copy back.
- **Connect dance (#12 fix)**: the host CLOSES the joiner's original conn pre-approval;
  real WebRTC often never signals that close, and a fresh reopen can wedge mid-ICE —
  the JOINER could never send anything to the host. peerHandler now ADOPTS an open
  inbound conn as the send channel when the outgoing one is dead, wires the data
  dispatcher (`wireData`) on OUTGOING conns too (the remote may talk back over them),
  and `restoreConnection` retries with backoff after closing the stale conn first.
- **Physics ↔ rapier traps (#12)**: comparing quaternions with `dot()` reads |q|² —
  rapier's f32 components leave the norm ~1e-9 off unit, so "unchanged" looks like a
  deviation (compare COMPONENT-WISE). A kinematic platform moving UNDER a sleeping
  dynamic body never wakes it — dynamics run `setCanSleep(false)` + movement-gated
  broadcasts instead of `isSleeping()` gating. Kinematic substep targets must be
  SLERP-INTERPOLATED per substep: feeding only the end pose gives full velocity on
  substep 1 and zero after, so friction alternately drags and brakes (no net fling).
  Sim speed must come from a fixed-timestep ACCUMULATOR — a per-frame dt clamp runs
  slow-motion whenever rAF is throttled (background/headless tabs).
  #13-C3: rapier `JointData.revolute(a1, a2, axis)` takes ONE axis interpreted in
  BOTH bodies' LOCAL frames — every body must start WORLD-ALIGNED (identity rotation,
  initialQuat compensates) or a jointed rotated body hinges about the wrong axis and
  the solver LAUNCHES the assembly (the car's z-rotated wheel hulls, "car blows up").
  Hull colliders bake rotation into their vertices exactly like scale.
- Explorer `addItemFromBytes` TIME-BOXES its decorative thumbnail (Promise.race 4s) —
  a wedged/slow GLB parse on the receiver used to silently block storing SHARED bytes.
- Static-import cycle map grew in #12: objectActions now imports geometries
  (createGroup) and joints; multiTransform/objectMenu reach physics/terrainSculpt
  DYNAMICALLY; moduleSDK reaches inputRuntime/physics/possess via PRIMED dynamic
  imports (module-level refs resolved at boot). When adding an SDK capability, assume
  a static edge into moduleSDK's consumers closes a cycle (flowRuntime → moduleSDK).
- The dungeon module publishes gameplay data on its group's `userData.play`
  (grid/rooms/floorValue) — `dungeonPlay.js` consumes it; keep that contract stable.
- **Local-model tool calls (AI assistant)**: a self-hosted OpenAI-compatible server
  often serves a tool-capable model with a MISMATCHED tool-call parser. vLLM 0.26 +
  Qwen3.5 with `--tool-call-parser hermes` is the worked case (Qwen3.5 emits
  `<function=X><parameter=k>` XML; hermes expects JSON — the fix is `qwen3_xml`): **unstreamed** it returns
  the call as plain CONTENT in Qwen XML (`<tool_call><function=NAME><parameter=K>…`) with
  `tool_calls` absent; **streamed** it swallows the call and emits ONE `tool_calls` delta
  whose name is an INVENTED string (the object's own name — "Cube", "campfire_flame")
  with EMPTY arguments, or nothing at all. Symptom: "Applied N action(s)" with an empty
  viewport. Hence `ai/toolCallText.js` (recover calls from text + hold streamed markup
  back from the transcript), `turnUnusable`→retry-unstreamed + a session `brokenStreaming`
  flag + a per-provider `stream`/`temperature` setting, and `repairToolCall` in tools.js
  (alias/case fixes, and an invented name with object-spec args becomes create_objects).
  Reasoning models also stream `delta.reasoning`/`reasoning_content` — never chat content,
  never in the transcript; it only feeds the `aiStatus` "Thinking…" line.
- **Re-seating the transform gizmo (17-D)**: `reseatPivot()` runs after every origin
  write, and two rules are load-bearing. (1) **A RE-SEAT IS NOT A NEW SELECTION** —
  it must keep `pivotOnly` and any hand-placed origin; resetting them cancelled
  "Move origin" the instant the button set it, so the gizmo drag moved the OBJECT
  instead of its origin. Only a genuinely new selection clears that state.
  (2) **It must ALWAYS leave a gizmo attached.** A preset can legitimately produce a
  ZERO offset (Centre on an already-centred primitive, Reset), which CLEARS the
  origin — so no pivot is warranted and the object itself has to take the gizmo
  back, or it vanishes until the user deselects and reselects. Drag-end lives in
  `commitOriginDrag()` so the handler and a headless test share one path.
- **meshEdit has TWO vertex-selection notions**: the `vertexSelection` SET
  (ctrl-click / `vertexSelectionSize`) and the single anchored `selectedHandle` a
  PLAIN click sets. Gating UI on the size store alone hides features while a vertex
  is visibly selected (it hid the origin's hinge button). `vertexSelectionWorldPoint()`
  falls back to the anchor for exactly this reason — prefer "always offered, toast
  when nothing is picked" over a count gate.
- **The Inspector edits the SELECTION SET, not one object (17-D1)**: material/colour/
  object-flag/shadow/particle/physics writes fan through `fanOn()` over the SAME
  per-uuid entry points (wire byte-identical), N>1 wrapped in ONE `beginHistoryBatch`
  so a single undo restores each object's own value. Rows whose members disagree
  render an em-dash (`mixed` prop on DragRow/SliderRow). What is deliberately NOT
  fanned: name/uuid/group (hidden for a set — click the one object), particles (an
  emitter is a whole tuned config; the counted context-menu ops are the safe path),
  and geometry beyond ONE primitive type. A multi-selection's TRANSFORM rows drive
  the selection ORIGIN (pivot), not per-object absolutes — typing an absolute value
  used to collapse the set onto one plane, and a per-axis dash is useless on a
  spatial field. **Textures fan through `setObjectsTexture(uuids, file)` which decodes
  ONCE: re-reading one picked `File` per object FAILS on the third
  `createImageBitmap`** and silently left half a selection untextured.
- **Inspector.svelte is a plain `<script>` (NOT lang="ts")** — one TypeScript type
  annotation in it hard-breaks `npm run build` with a useless
  `error during build: undefined` (svelte-check never runs; vite dev 500s too).
  Same trap in any non-TS component: JSDoc for types, never TS syntax (#13-B3).
- **Icons = `@lucide/svelte` SVG components** (Font Awesome fully REMOVED post-1.0.1
  — never add `fa-` classes). **Redesign (SPEC §7): EVERY icon goes through
  `components/ui/Icon.svelte`** — data-driven names (Explorer KIND_ICONS, menu-item defs)
  AND static markup (`<Icon name="play" />`, kebab lucide names; add the name to its MAP,
  an unmapped name renders a box and warns in dev). Sizes 16 (inline/menu/rows) or 20
  (toolbar/header); 24/32/48 only for placeholder ART (an empty Explorer tile, the Play
  face); anything else SNAPS (`$lib/ui/icons.js` `iconSize`) and one stroke (`ICON_STROKE`
  1.75) — never size an icon with a `h-*`/`w-*` class. The custom glyph set is
  `<Icon name="tool:bevel" />` (ToolIcon.svelte's duotone PATHS, lucide's grid) — the
  slot the commissioned domain set fills (cloud `docs/design/redesign/icons-brief.md`).
  `snap={false}` is for authored game-HUD content and the checkbox tick only.
  `tests/unit/iconLint.test.js` (R10) FAILS on a component importing `@lucide/svelte` or
  ToolIcon, an unknown literal name, an off-scale size, a class-sized icon, or an
  `icon: '…'` data name missing from the map. Icons inherit `currentColor` — never hardcode grays;
  semantic colors come from the `--icon-*` theme tokens. TWO TRAPS: a `class` passed
  to a lucide component lands on the CHILD-scope `<svg>`, so scoped CSS targeting it
  needs `:global(...)` (bit cx-chevron/tp-toast-icon/role-caret — silent style loss,
  sometimes without even an unused-selector warning); svg `className` is an
  SVGAnimatedString — e2e reads `getAttribute('class')` and selects `svg`, not `i`.

- **`git checkout --theirs -- <file>` during a merge discards the WHOLE ours side of that
  file, not just the conflicted hunk.** Resolving App.svelte's (old) debug-hook tails that way
  silently dropped the one `import('./lib/knock')` line that had auto-merged cleanly 100 lines
  above, leaving a destructure with one more name than the import list — every module after it
  bound to its neighbour. The tails are gone (34 R4: `$lib/debugHooks.js`, one named row per
  hook), but the rule stands for any file: never resolve a conflict with --theirs/--ours.
- **An attribute INDEX recorded before a `meshgeo` commit addresses a DIFFERENT vertex after
  it** — the commit rebuilds the mesh index-expanded (81 entries → 384 in triangle order). Any
  fixture or handle map captured before it must be re-found by POSITION, not carried over.
- **A handle hung past a docked window's edge is clipped away and takes no pointer events** —
  every docked window is `overflow-hidden`. The 81.4 divider sits INSIDE the top panel; the
  width grip only works because half of its 6px is inside.
- **Chromium fires `contextmenu` on the PRESS**, so a travel check there is always zero.
  Decide click-versus-drag on pointerup (114's pane menu does).
- **A row with its own context menu under a `PaneHandle` pane must use `use:ownMenu`** (`$lib/ui/ownMenu.js`): the pane's top band opens the pane
  menu on a right-click or long press unless the target carries the public mark `data-own-menu`, which only this action sets (a DIRECT `contextmenu`
  listener, so it runs before the pane's; a Svelte `oncontextmenu=` is delegated and runs after). `{menu, hold}` adds a `touchHold` menu.
  `tests/unit/ownMenuGuard.test.js` fails an `oncontextmenu=` or hold menu written without it in those components.
- **The node pane's empty bottom-right corner is the MINIMAP** — a drag there pans at the
  minimap's own scale (measured 631px for an 80px gesture).
- **`.peer-watch` is worn by TWO buttons** — Watch, and the join-a-peer's-camera button
  (`.peer-watch.peer-preview`) that only renders while that peer previews a camera. A suite
  selecting the bare class joins the camera instead of watching and reads the right answer for
  the wrong reason; `.spectator-exit` has the same shape.
- **A type check cannot tell a shader-driven material from its base** — the injected material
  is a CLONE, so both read `MeshStandardMaterial`. Measure material IDENTITY instead.
- **A guard that is redundant on the happy path is not proven by the happy path**: D2's fan and
  its applier link both survived deletion until the suite staged the one state each exists for.
- **A constant in a shader graph must be a Float node** — the arithmetic nodes take operands
  from sockets and have no params, so authored `{b: 0.5}` node data is silently ignored.
- **A perRound latch count reads 0 the instant the round ends** (the Infinity cutoff), so a
  suite that polls `flowValues` for "all N lit" can only ever catch it for one publish. Assert
  the TRIGGER LOG instead, folded to seconds-of-day the way `retiredByRound` does.

- **A MESH NAME WITH A SPACE ARRIVES UNDERSCORED ON THE PEER** over the object sync
  (`Entrance plinth` -> `Entrance_plinth`; a LIGHT keeps its space). Graphs bind by uuid so games
  work; a suite asserting a peer's objects must do so by UUID (`game-dungeon-realms`).
- **THE MODULES MANAGER'S USER TAB LABEL GROWS A COUNT AFTER AN INSTALL** ("User (1)"), so a
  second install on one peer hangs an `exact: true` locator — match `/^User/`. The modules repo's
  shared `tests/helpers.cjs` does since 29; four of its flights (door-keypad, sabers,
  template-install, tutorial-room) still carry their own exact locator and time out on the
  SECOND open of the manager — pre-existing, A/B'd against 1.14.0, a one-line fix each.
- **A MODULE'S NODE-DATA WRITES WERE NOT UNDOABLE AT ALL.** Measured (29 S3): one collectible
  group press over 60 members = 60 `nodedata` messages, 7.1 ms synchronous, ZERO undo entries —
  the next Ctrl+Z undid the nodes' CREATION. The brief had gated a batch seam on "sixty messages
  AND sixty undo entries"; the finding was the opposite problem. `api.flow.setNodeData` records
  ONE `flownodes` op:'data' entry now (moduleId-attributed, before-values structuredClone'd) and
  `setNodesData` ONE across graphs; the wire stays per-node `nodedata` (no batched type exists).
  Data undo replays items in REVERSE (a batch writing one node twice). A key absent before the
  write undoes to `{key: undefined}` — nodedata cannot delete keys, the AI flow tool's own rule.
- **A MODULE EFFECT NODE PINS ITS TARGET'S POSE** — the runtime re-seats an effect target's base
  every frame (football's "no node may target the ball"), so a module that must let its object
  MOVE (a damageable enemy that walks) names it through a `target` OBJECT INPUT on a VALUE node
  instead. And two clocks: `api.game.roundCutoff()`/`startedAt` are session ms while `api.now()`
  and every trigger stamp are seconds of day; `nodeValue` republishes at ~6 Hz (DEVX #23-#25,
  from the health/waves modules).
- **A SPAWNED COPY IS A TRANSIENT CLONE WITH NO FLOW NODES**, its uuid minted by the initiator,
  alive only while the simulation runs, and a `nodetrigger` carries only `{id, t}` — so
  per-copy state (health) cannot ride the trigger log. A module CAN author and pulse core's
  `spawn` node through `api.flow.addNodes` + `fireNodeTrigger` (the 29 health spike proved it on
  two peers + a joiner, no core seam needed), but enemies that carry state are PRE-PLACED.
- **A SAME-SPOT APPEND FROM TWO LANES MERGES AS A CONFLICT WHOSE UNION IS RIGHT — EXCEPT WHERE
  THE HUNK BOUNDARY SPLITS A BRACE OR BOTH SIDES DECLARE THE SAME CONST.** The 1.15 cloud smoke
  merge (three lanes appending sections to one script) needed: one `startPocketBase` (both sides
  had edited the same statement), `onState` renamed on one side (two `const`s in one block), and
  `roomsAccess()`'s closing brace put back (the boundary fell between the return and the `}`).
  `node --check` after every union; a brace-depth scan counts braces inside strings and lies.
- **SWAPPING A LIGHT'S SHADOW CLASS CORRUPTS THE OLD SHADOW'S mapSize (three r186 WebGLLights, 106).** The uniforms
  cache is keyed by LIGHT id: the directional branch stores `shadowUniforms.shadowMapSize = shadow.mapSize` (a
  REFERENCE), and when the same light later renders as a sun light the sun branch does
  `shadowUniforms.shadowMapSize.copy(mapSize).multiply(extents)` on that cached object — i.e. INTO the own shadow's
  mapSize (measured 2048 -> 4096x2048 after one Far frame, which then cost the next Basic frame double). Whoever
  swaps `light.shadow` must remember the own shadow's mapSize and put it back (`shadowLevels.js mapSizeBack`).

## Verification (mandatory before commit)

PIXEL features (post-processing, outlines, AO) are asserted through the helpers
promoted into `helpers.cjs`: `grabFrame`/`centeredClip`/`frameDelta`/
`framePixelsOffColor` — screenshot in node, push the PNG BACK INTO the page,
decode on a 2D canvas, and compare IN the page so only the metrics cross the CDP
bridge (a 1280x720 frame is 3.7M numbers). Assert the CHANGED PIXEL COUNT, not a
mean: a mean is blind to a thin edge, which is exactly what the outline-ordering
check turns on. `grabFrame` derives its rect from the RENDERER's own `domElement`
because DungeonMinimap renders a hidden canvas BEFORE threlte's, so
`locator('canvas').first()` waits 30s on an invisible element; and any COLOUR
metric needs a chrome-free `centeredClip`, since the Connect bar and HUD are
composited over the canvas and land in an element screenshot too.

Follow `.claude/skills/e2e-verify/SKILL.md`. #17-A: suites that need a module
which MOVED OUT of core use `h.installModule(peer, id)` + `h.moduleZipPath(id)`
(skip, never fail, when the sibling `theprototype.app-modules` checkout has no
zips) and must install it on EVERY peer INCLUDING the late joiner — a peer
without the module cannot rebuild from the replicated seed. A two-peer red is
SIGNALING until proven otherwise: re-run with `PEER_CONFIG` (the self-hosted
box) before blaming the diff. Short version: the suite lives in
`tests/e2e/` — `npm run e2e -- <name>` for the feature suite you add/update (every
feature phase ships one; update suites broken by UI changes in the same commit).
Two-peer tests meet on the SELF-HOSTED signaling box (peerjs.theprototype.app, the
docs/tf EC2 w/ discovery + /stats since #13-J) via `https://theprototype.app:5173`
(hosts-mapped). `npm run build` must pass; `npx svelte-check` must add no NEW errors.
**Suite rule 8 (claude:9, #704, 1.89): a suite is platform-correct: ControlOrMeta (keys too), platform text asked
of the page.** A shortcut is pressed as `ControlOrMeta+…` (never `Control+` alone: it is Cmd on a Mac), and a label
or tooltip that names a key is read from the page (which knows its platform), never hard-coded in the suite; a
suite that cannot run on a host goes in `tests/e2e/battery-host-skip.json` with its reason, never a silent skip.
- **Shortcut text goes through `keyLabel.js`** (zero imports; mac-shortcut-labels): `keyLabel(combo)` for LABELS (Mac glyphs `⇧⌘S`), `keyText` for PROSE
  ("Cmd+S"); both return their argument unchanged off a Mac. A glyph hint is drawn with `{@attach keyHint(keyLabel(combo))}` on an EMPTY element
  (`keyHint` rewrites its `textContent`; any child you put there is lost). `src/lib/settingsIndex.js` is GENERATED from `scripts/settings-index.json`:
  edit the JSON, run `npm run gen:settings-index`; `settingsIndexGenerated.test.js` fails a hand edit. Suites `mac-shortcut-labels`, vitest `keyLabel`.
**Suite notes (1.89, from the lanes):** `h.connect(from, to)`: `to` is the HOST, and a reload of `to` re-links by
itself (no card). A two-peer edit of an object the other page has selected is refused by the lock gate (default "Lock
while selected", 80a): let go first (`lockControl.letGoOf`) when a row means the peer's edit to land (fix-test-health-1,
mac-test-health-2). HUD suites measure the 103 H15 grid (`--hud-inset` / `--hud-gap` through a var()-sized probe), never
16 / 7 px; lock-settings clears transient toasts before each control's idle sample (mac-test-health-2). A WebGPU suite
takes `h.WEBGPU_ARGS`: on a Mac, headless Chromium without --enable-gpu hands WebGPU the SwiftShader fallback adapter
(mac-cinematic-metal). When B HOSTS in a connector suite, do not set `toastsInDrawerOnly`: it hides the approval card;
for a no-new-wire check compare windows before and after the calls (clockping every 5 s, volidx re-sent after a roles
change) (108-people).
**Suite notes (1.90, from the int): a connector suite waits on the answer EVENT, never on a wall-clock number.** A Deck
local slot draws about 1.7 fps under software GL and every connector answer is frame-paced (`show_timeline {play: true}`
took 69.7 s there). `connector-timeline` is the model: its `ex()` helper waits for the answer and ends early only when
the connector is no longer connected; `HANG_MS` is a hang guard, not an expectation.
**Boot size is measured against the CURRENT int head before a lane reports "+0 files" or no boot change**: `npm run
build`, then `node scripts/boot-size.cjs --check`. In 1.90 three lanes each reported no boot change and the union was +7
KB, then +6 KB more.
**A row that looks for a toast's words reads `.tp-toast-text`, never `getByText`**: the same words are in the
screen-reader live region (`ui/LiveRegions.svelte`, `#a11y-live-polite`), so `getByText` matches two elements and
`isVisible()` throws in strict mode (share-stash, share-gate-defer).
- **A physics transient can start and stop inside ONE frame under load** (flow-physics-nodes, 141.7987): a slow frame steps its whole backlog (78 F25), so a
  spin set by a synchronous re-apply (`setNodeData` -> `applyLiveParams` -> `setAngvel`) is born and killed by ground friction before a 400 ms poll of the live
  angvel ever sees it (6/20 red at N=6). Read it in the SAME page task as the edit, then wait on the durable effect (the yaw turning the new way).
**Parallel lanes**: concurrent sessions each use their own `git worktree`
(`../theprototype-lane-*`) + own dev server port (5174-5177) + `$env:APP_URL`
override for e2e — never share 5173 (the user's main-checkout server).

## Workflow preferences (user)

- One commit per phase/feature; message style: `[feat]/[fix] lowercase summary` + body
  bullets + `Co-Authored-By: Claude ... <noreply@anthropic.com>`.
- Plan documents live in the PRIVATE cloud repo: `cloud/plans/core/` (local `../cloud/plans/core/`, beside this checkout)
  (versioned there — moved 2026-07-24; **never commit plans into THIS repo**).
  `/plans/` in this repo is GITIGNORED local drafting space; a finished roadmap's
  plan files move to cloud `plans/core/done/` (roadmap 24's did, 2026-09-12).
  Postponed phases → `plans/core/pending/`; future ideas → `plans/core/backlog.md`;
  open design questions → `plans/core/quiz.md`. Keep `00-overview.md` tables in sync
  with every scope change. Historical `docs/plan/...` references below = the old
  in-repo path; those files are now under `plans/core/`.
- Roadmap ritual: user drops notes → ask 3-4 targeted AskUserQuestion forks (offer a
  recommended option — they usually take it) → write plan files → present the batch
  table (sizes S/M/L/XL, riskiest last) → they pick what executes.
- Design work: screenshot-driven. (Toasts/Connect/Controls were long "keep as-is" but
  roadmap #9 responsive/mobile work intentionally revised them — Connect is a
  pill on wide / full-width top bar on narrow, Controls corner buttons reflow, Toasts
  reposition on narrow; don't blanket-revert them anymore.)
- VR phases: verify math/state headlessly, state clearly that on-device feel is the
  user's manual check.
- Shipping flow (since 2026-07-20): branch-per-batch off `main` → one commit per
  phase → PR to main → MERGE-COMMIT merge (preserve phase history). Parallel batches
  run in git WORKTREES (`../theprototype-lane-*`, own dev-server port + APP_URL e2e).
- **Repos (org move 2026-07-21, github.com/theprototype-app)**: this repo =
  `theprototype-app/core` (origin updated); infra (the peerjs/TURN Terraform, was
  docs/tf) = `theprototype-app/infra` (own git repo, tfstate/tfvars/.env NEVER
  committed — state holds the TURN password); user docs = the theprototype-docs
  checkout; optional/community modules = `theprototype-app/modules` (local:
  `C:\Users\white\.code\AlexZ005\theprototype.app-modules` — one folder per module,
  zip-installable, flow-toolkit + untangle); PRIVATE cloud tier =
  `C:\Users\white\.code\AlexZ005\theprototype.app-cloud`
  (open-core: OSS ships only inert hooks — capability gate / auth hook /
  VITE_CLOUD_PLUGIN — cloud repo holds registration/rooms/roles; contract in its
  MAINTAINING.md).
- Status (2026-08-30, latest): **ROUNDS 34+35 — A SAVE NAMES THE ROOM, AND PRIVATE
  SCENES** (ec02a94 + ec745af; design detail in the two new ROOMS-entry bullets). The
  user's two reports: (1) a peer saving the shared untitled world left the host untitled
  — identity diverged from content, popup showed two scenes for one world; fixed by the
  `sceneadopt` broadcast (auto-adopt + toast, the user's chosen fork; the saver's toast
  notes " — shared with this session", no modal). (2) opening your OWN unshared scene
  file mid-session leaked the name via consent + atscene + Go-to; fixed by the
  Share/Edit-privately/Cancel ask, the `private:true` presence state (name and hash
  never leave the machine, both-direction isolation via the existing gates), the "In a
  private scene" popup group with disabled Watch + Request access (grant shares with
  EVERYONE, said in the ask; deny is polite), and Rejoin session that works for an
  untitled world. Suites scene-adopt (28) + private-scene (51); counterfactuals per
  guard incl. a WIRE SPY that separates the send gate from the receive backstop; the
  r34 counterfactual reproduced the report verbatim (two peers, one world, two rooms).
  Baseline 363/62 at both commits; builds green server-down. OWED on device: the adopt
  toast pair on a real save, the private-open modal + the popup group/strip/Request
  access flow end to end, Rejoin on both named and untitled sessions, non-dark themes.
- Status (2026-08-29): **ROUND 33 — THE CONNECT DECISION (49984d9, one commit,
  code + suite migrations together).** The user's redesign of the unnamed-with-work
  connect: the dial ask is gone, the question moved to host approval as a blocking modal
  — Save scene & connect / Dismiss changes / Disconnect (every close affordance = the
  labelled cancel, said in the copy) — nothing moves in EITHER direction until answered
  (handshake content deferral + the round-32 gate + the auto-download hold), the old
  Share/Stash merge lives on behind `mergeOnConnect` (default off), and consented object
  replies re-push the PUSH-only scene singletons (a round-32 gap: the refetch could
  never ask for the sky). Design detail in the ROUND 33 bullet of the ROOMS entry.
  Suites: NEW connect-decision (51); share-stash + share-gate-defer park the setting
  (they are its coverage now); connect-states' R31 block flipped to R33; helpers.connect
  dropped the dial-ask block; scene-isolation/net-handshake/scene-rooms/resync-converge
  green. Four counterfactuals red-then-restored (deferral, download hold, consent
  opt-out, singleton seam). Baseline 363/62 held; build green server-down. OWED on
  device: the modal at approval on a real pointer (both buttons + Esc meaning
  Disconnect), the naming handoff mid-connect, the abandoned-naming sticky toast, the
  Settings row copy, non-dark themes.
- Status (2026-08-29): **ROUND 32 — four reports triaged, three fixed, one ruled**
  (991fa27 the share-or-stash ask holds BOTH directions — gateHolds drop + resolve-time
  refetch, the unsaved-scene ask copy, the invite dial-window JSDoc; f9dd7f8 the
  diverged-versions dialog names the winner per scene and its Review button LANDS on the
  Explorer's Version history via the write-once explorerRevealArm; 0fdaa88 the arrival
  re-sync HEALS — arriving replies carry override:true, the three appliers replace in
  place, createGroup gains the dedupe it never had). Item 1 was reproduced with wire
  spies first: decision inputs were already read fresh at reply time (both sides asked)
  — the real hole was the receive direction, so fix (a) from the brief, refined to
  drop+refetch. Item 2 ruled KEEP the ask, fix the copy (auto-merge declined — the ask
  is what protects the joiner's work). Item 4 ruled NO — __localOnly is per-object and
  gates broadcasts absolutely, while withheld-ness is a scene-by-peer RELATION uniform
  across the whole list (a "Local objects" section would contain every object, i.e. a
  banner); the surfaces are the ask itself (its copy now says nothing moves until
  answered) and the peers popup's rooms view. New suites share-gate-defer (18) and
  resync-converge (29); project-manifest 83 -> 98. Counterfactuals proven per guard
  (both gate directions, the winner sentence, the override heal, the group dedupe).
  **BASELINE RATCHETED 383/62 -> 363/62**: JSDoc on createObject/sendObjects/sendObject/
  createGroup removed 20 pre-existing implicit-anys plus a stray-4th-argument error that
  had been reported all along. Build green with the server down. Follow-ups recorded:
  deletions do not converge on arrival; a heal replaces the THREE object (receiver-side
  direct refs re-resolve by uuid). OWED on device: the two-direction hold felt on a real
  pointer (edit while the ask is open, then answer), the diverged-versions dialog copy,
  Review landing with 2+ clashed scenes, plus the round-30/31 list below.
- Status (2026-08-29): **ROUND 31 — three reported fixes on top of round 30**
  (c38704e the share-ask REMEMBER-MY-CHOICE checkbox: one box, applies to whichever
  button you press, Share->always / Keep->never, consequence toast with the File-settings
  way back — NOTE 'always' is wider than the label, the pre-existing blanket rule, and a
  narrower newOnly value is the recorded alternative; 0766417 SAVE & CONNECT at the dial
  — unnamed-with-work asks Save & connect / Connect anyway / Cancel, the Untitled chip
  explains "you share one world until they do", invite auto-dial deliberately unguarded
  (fires in a fresh empty tab), h.connect answers the ask with the real button only when
  the guard's own two facts say it can apply — plus ENTER connects in the dial box).
  Baseline 383/62; build green; counterfactuals per fix. OWED on device: the dial ask +
  naming handoff feel, the remember checkbox beside Stash on the connect strip.
- Status (2026-08-28): **ROADMAP 22 ROUND 30 — ROOMS THAT HOLD, AND A LIBRARY THAT
  INTRODUCES ITSELF.** Eight code commits on `feat/22-round12` (382be38 C1 auto-download ·
  e98a32d A1 identity+adoption · b8cde82 B1 guard module · 5f4cfc0 B2 the popup+Go-to ·
  f665f00 A2+A3 the partition+the ask · 92b37c5 C3 union-merge · 44a1bcc C2 the share
  strip · b3c9a51 C4 scoped publish), NOT pushed. Baseline **383/62** at every commit;
  guards proven by breaking the code at every phase (the C4 counterfactual reads 8 red
  whose messages are literally the user's report). Executed by SIX Opus implementation
  agents on disjoint file sets, the orchestrator reviewing every diff and committing with
  explicit paths (the 19-A model); two agents died to a session limit mid-wave and were
  RESUMED in place with the tree state spelled out — nothing lost.
  · THE ARC: presence became a PARTITION. A joiner learns the room's name in the
  handshake and adopts it when empty; two named rooms exchange nothing; the connect ask
  is scene-aware with a real "Stay in mine"; travel re-syncs on arrival; the manifest
  merges by hash on receive and a joiner's send is scoped to consented scenes; the
  library auto-downloads on connect and asks below the Library when you add files. Full
  design + findings: the plan file (playful-zooming-seahorse) and the per-commit
  messages, which carry the counterfactual numbers.
  · TWO PLAN DEVIATIONS made on measurement, both in the gotchas: adoption stores the
  NAME only (the hash claim broke the Explorer's remote-scene card), and getgame was
  removed from the re-sync burst (fork 3 re-stamps, so the pull is inert by design).
  · Suites: scene-isolation NEW (72), project-manifest 24 -> 83, shared-library 196 ->
  ~258, scene-rooms 37 -> 58, peers-popover FIXED (the standing red — the mount gate
  needed a live conn) 6 -> 19, scene-levels §5 rewritten to the partition contract.
  · **OWED ON DEVICE**: the three-button Bring/Stash/Stay toast at narrow widths and in
  non-dark themes; the felt latency of Bring-into; Go-to on a real pointer; the share
  strip's copy; two browsers in genuinely different scenes doing real work.
  · **FOLLOW-UPS RECORDED**: voice panners pin a cross-room speaker at their last stance
  (per-peer panner bypass); the module channel stays mesh-wide (SDK roomScoped opt-in);
  .peer-goto carries no right-click mute menu while a peer is away.
- Status (2026-08-27, latest): **ROADMAP 22 ROUNDS 19-28 — THE PREVIEW'S CORNER, WINDOW
  CHROME, AND TWO TAB-GROUP BUGS.** Six commits on `feat/22-round12`, NOT pushed. Baseline
  **383/62** (down from 385: typing callbacks while restoring JSDoc my own doc blocks had
  displaced), build green, guards proven by breaking the code EIGHT times. New suites
  `window-header-ranking` (30) and `tab-group-stacking` (17).
  · **R19/R21** the corner holds ONE reading and the gesture line persists — this REVERSED
  round 14's interaction-prompt rule at the user's ask, and correctly: round 19 changed what
  the line IS. **R22** a faded window hides its transport, and opacity is locked where it
  means nothing. **R23/R25** three headers learn what to shed and what never to.
  **R20** the Explorer header's reading order, plus a REGRESSION it exposed —
  `explorer-header-panels` had been red since round 11's view toggle outgrew the row.
  **R24** the walk anchored left, and a counter that does not move. **R26** a tab-group
  floor + the z band spent on the top of the stack. **R27** panning that cannot strand you,
  and zero-is-not-a-width. **R28** the floor is the worst case across the MEMBERS.
  · **THE METHOD NOTE WORTH KEEPING**: the tab-group "header breaks" report took four
  metrics that all came back clean — no overflow, no wrap, close button present, member
  header exactly under the strip — before a SCREENSHOT showed the node editor visibly
  wrecked at 260px. When a report says something breaks and the numbers disagree, take the
  picture.
  · **R29 CLOSED THE ONE THAT KEPT COMING BACK**, on the user's precise repro: the tab
  strip detaching from its window on a tab switch was `dragWindow` re-placing the revealed
  member from its own rect (see the gotcha). The earlier "header breaks" reports were this,
  not the sizes I had been fixing.
  · **NOT REPRODUCED**: the original stacking report (a group's strip drawing over a window
  in front of it). The z-order measured correct in every fixture I could build; what I
  found and fixed by reading is the band saturating at the top, which has the same shape.
  · **OWED**: all of it on a real pointer, and the new thresholds in non-dark themes.
- Status (2026-08-27): **ROADMAP 22 ROUNDS 14-18 — PREVIEW SETTINGS SCOPE, AND THE
  ANIMATION TRANSPORT.** Two commits on `feat/22-round12`, NOT pushed: `1e0c7ae` (r14) and
  the r15-18 batch. Baseline **385/62** at every commit, build green, five guards proven by
  breaking the code. New suite `preview-animation` (46); `file-preview` grew the audio keys.
  · **R14 — WHICH SETTINGS BELONG TO A WINDOW.** Opacity and passthrough are the WINDOW's
  and reset per target (they describe how it sits over the scene, and the next thing you
  open is opened to be looked at); auto-rotate is a default that never reaches an open
  window; statistics reaches every window, as asked. The cog names its two scopes, or the
  same panel silently means two things. The gesture prompt became an INTERACTION PROMPT
  (dismissed by first use, never returning) rather than a status light tied to the
  turntable — the standard `<model-viewer>` and Sketchfab both follow, and the user asked
  for the standard over their own guess.
  · **R15 — the preview plays animations**, resting on a real pre-existing bug: the glTF
  parse dropped every clip. See the filePreview entry.
  · **R16/R17 — the keyboard.** "Typing" is not "focus is on a control" (see the gotcha);
  R/I shortcuts; the audio transport's full key set.
  · **R18 — two reported bugs, both reproduced first**: the frame/seconds round trip that
  wedges a held step key on frame 123 (measured on the user's own 456-frame FBX), and
  duplicate DOM ids letting a `<label for>` in one window move another window's setting.
  Both in the gotchas.
  · **OWED**: pan/zoom feel, the transport in non-dark themes, and one judgement to confirm
  — up/down seeking rather than volume on the audio player.
- Status (2026-08-26, latest): **ROADMAP 22 ROUND 13 — THE 3D PREVIEW'S CONTROLS.** One
  commit `938add6` on `feat/22-round12`, NOT pushed. Baseline **385/62**, build green, the
  guard proven by restoring the bug. New suite `model-preview-controls` (24, 36s);
  `file-preview` drops to 151s and stays green.
  · **THE REPORTED BUG WAS REAL AND IS THE ONE TO REMEMBER**: "when auto-rotate is clicked
  it should stop rotating, now it just stops showing". `loop()` is called SYNCHRONOUSLY at
  the end of ModelPreview's effect, so its first run read `autoSpin` inside the tracking
  scope — the effect depended on it and every toggle tore the WebGL context down. Measured
  67088 -> 4468 bytes of frame with the read restored. See the gotcha; the general form is
  "a synchronous call inside an effect registers its reads", not "closures are untracked".
  · WHAT ROUND 12 GOT WRONG ABOUT IT: its guard compared `canvas.width` and the element
  count, both of which survive a context teardown. The check could not have failed.
  · The interaction model, after three user corrections: the MODEL is the switch (a press
  that does not travel toggles, one that travels rotates), a DRAG ONLY PAUSES the turntable
  and it resumes on release, and the cog is the DEFAULT new previews seed from. Full DCC
  navigation (orbit / middle- or Shift-pan / wheel dolly / double-click home), pan scaled
  by distance and zoom clamped.
  · The mesh facts along the very bottom, the tip above them, both gone below full opacity;
  `input.tp-check` in the cog and the sessions picker.
  · OPACITY moved for the third and last time — see the ancestor-opacity gotcha, which is
  the CSS fact that makes "the header and cog must not fade" expressible only when they are
  siblings of the content rather than children.
  · SUITE SPLIT: pixel work is its own file now, because each ModelPreview takes a WebGL
  context and a long suite exhausts them SILENTLY — the same open gave 75KB on a fresh page
  and 6KB at the end of `file-preview`, with no page error either way. That cost three
  wrong-looking runs.
  · **OWED**: the feel of the pan/zoom speeds and the tip's wording in non-dark themes.
- Status (2026-08-26, later): **ROADMAP 22 ROUND 12 — PREVIEW-WINDOW MATURITY + THE
  SESSIONS MANAGER AS A FILE BROWSER. Both phases EXECUTED on `feat/22-round12` (same
  worktree, port 5203, branched off `feat/22-round11`), two commits, NOT pushed and NOT
  PR'd.** Baseline **385/62** after each; build green with the server down; one guard per
  phase proven by BREAKING the code. `cefc68e` A (the preview window) · `72e2650` B (the
  Sessions manager). Suites GROWN rather than multiplied: `file-preview` 44 -> 71,
  `sessions-packs` 32 -> 61, `explorer-delete-confirm` 39 -> 45, `save-as-formats` 30 -> 34.
  · PHASE A: the delete strip offers a **File settings** button (the `settingsSection` deep
  link existed and the Explorer section was one line short of being in its map); opacity
  shows what is behind (ROUND 13 MOVED IT AGAIN — see that entry: fading the whole window
  worked and took the chrome with it, which the user then asked to keep); the cog
  overlays; **multiple windows** behind a LOCAL pref; a 3D
  object opens in the shared window with its statistics and an auto-rotate toggle; a
  prefab's kind reads `prefab (.glb)` / `(.tpscene)`.
  · PHASE B: the picker is its own NON-MODAL dialog, per-kind (a scene entry says "Import
  objects" and skips a file level holding one row); the saved folder STRUCTURE is drawn and
  a folder can be ticked whole; list and thumbnail views, multiselect in both; multiselect
  + a confirmed delete over the entries (`deleteSession` never asked, not even for one);
  a click SELECTS and a double click RENAMES, agreeing with the grid and the Explorer.
  · **THE BUG THIS ROUND FOUND, and it is the one worth remembering**: `exportSessionZip`
  JSON-stringified the payload, so a PROJECT entry's `library.items[].blob` became `{}` —
  every download of a project has arrived with its files gone, silently, since R8.
  Measured by round-trip: `withBytes 5 -> 0` with the old write restored.
  · FOUR MORE found while covering: a svelte action with no parameter never has `update`
  called (a dead volume fader that looked alive); `Number(v) || 1` read a slider's zero as
  absent; a folder nested under a ticked folder did not read as picked; and a click on any
  button in a session row also selected it — Load did so on its way out of the dialog.
  · THREE EXISTING CHECKS CORRECTED IN PLACE rather than worked around, each because the
  behaviour they asserted is the behaviour the user asked to change: `file-preview`'s
  round-11 opacity check asserted the bug, `prefab-explorer`'s "double-click opens the
  pop-out" asserted the old routing, and `sessions-packs`' round-11 file list predates the
  library tree.
  · DESIGN DECISIONS I OWNED: no `.tp` download from a session entry (projectFile writes
  that format from the LIVE stores, and a second writer of one format is what its own
  comments warn against — the reason it was wanted is now true of the `.tpscene` bundle);
  `ModelPreviewWindow` kept for prefabs only; and the `.tp` IMPORT name rule left as 21-I's
  (filename wins there, deliberately) rather than overridden by this round's.
  · PRE-EXISTING REDS, unchanged: `packs-drop` (3/3 on pristine release/next) and
  `explorer-files` (A/B'd against the round-11 tip).
  · **OWED**: the user's on-device pass — the two windows side by side as a real modelling
  reference, the picker's feel, and all of it in NON-DARK themes.
  · The round's brief is `docs/round-12-brief.md` (gitignored scratch).
- Status (2026-08-26): **ROADMAP 22 ROUND 11 — THE EXPLORER/PREVIEW/SESSIONS BATCH.
  All five phases EXECUTED on `feat/22-round11` (worktree `../theprototype-lane-r11`,
  port 5203, branched off `origin/release/next` @c714f68). FIVE commits, one per phase,
  NOT pushed and NOT PR'd.** Baseline **385/62** after every phase; `npm run build` green
  with the dev server down each time; one guard per phase proven by BREAKING the code.
  `111f7dd` P1 (the inline confirm strip + drop-to-Deleted + the untouched-scene guard) ·
  `90fc50d` P2 (column resize/reorder/horizontal scroll) · `22d67e4` P3 (the file preview
  window + the audio player) · `24bd086` P4 (Save as… + a prefab that IS a file) ·
  `7292ac4` P5 (sessions become files, a list view, packs you make). New suites:
  `explorer-delete-confirm`(39) `explorer-columns`(41) `file-preview`(44)
  `save-as-formats`(30) `sessions-packs`(32), plus `scene-open-guard` grown by a section 6
  (11); `explorer-views`/`explorer-multiselect`/`explorer` updated for the new surfaces.
  · **THE ROOT CAUSE WORTH REMEMBERING** is P1c: the reported "'save & open' modal should
  not appear if I have made no changes" was `sceneSignature` comparing a replication
  STAMP as content — see the gotcha, and note it also means every idle travel hop had
  been minting a ghost scene version.
  · THREE MORE BUGS THE COUNTERFACTUALS FOUND, none of them the thing under test: the
  selection payload carried the SCENE's own flow graph (`pruneMissing` cannot exclude it);
  a svelte action with no parameter never has `update` called, so the audio fader and mute
  were dead controls that looked alive; and `Number(v) || 1` read an opacity slider's zero
  as "no value". Two DRIVE-BY fixes: `explorer-views` seeded `shared:deleteWithoutConfirm`
  where the store reads `shared:deleteNoConfirm` (a dead seed), and the sessions grid and
  list had drifted tooltips for the same actions.
  · **THE BRIEF'S THUMBNAIL PREMISE DID NOT REPRODUCE** — measured 1567 bytes of webp
  through the real UI for both save buttons before any change. What was worth fixing is
  the SILENCE of the offscreen ritual's two failure modes; the WireframeGeometry one is
  proven in-suite. See the gotcha.
  · **DESIGN DECISIONS I OWNED, stated so they are not re-litigated**: a prefab record
  carries a `format` + `bytes` with the snapshot as default and the bytes BESIDE it (see
  saveAs); NAME is pinned first in the Explorer's column order; the preview window's
  component file was renamed while its store and DOM id were not (the 21-G1 rule); and
  the audio player rides a NAMED ONE-LINE SEAM (`routeOutput`) rather than importing the
  unmerged `feat/22-audio-engine` — a dynamic import of a module that is not on this
  branch is a build hazard, not a fallback.
  · PRE-EXISTING RED, probed on BOTH servers with the counts printed: `packs-drop` fails
  3/3 identically on pristine release/next (`before=0 after=1` on each). An earlier
  2-vs-3 reading was a flake in the baseline run, not a regression.
  · **OWED, because headless cannot judge it**: the confirm strip, the column header and
  the sessions list in NON-DARK themes; the preview window's passthrough as a real
  modelling reference over the viewport; the audio player's feel; whether "Reset widths
  and order" belongs in the header menu; and the `routeOutput` decision once the audio
  engine lands.
- Status (2026-08-23): **v1.7.0 RELEASED — "Make a game, keep a project"**.
  main @a51a3eb (tag `v1.7.0`), release.yml green, GitHub Release published,
  cloud deployed at `CORE_REF=v1.7.0` (prod version.json 1.7.0/a51a3eb), docs site
  deployed. THE WHOLE OF ROADMAP 21 plus the loose-scenes batch: 93 feature/fix
  commits since v1.6.0. Baseline **385/62** and the release.yml gate already matched,
  so the workflow needed no edit. PRs #178 (fix/loose-scenes -> release/next) and
  #179 (release/next -> main), both merge-commits.
  **THE LOOSE-SCENES BATCH** (the last four commits, and the reason to read this):
  the finding is that **the Explorer library does not replicate AT ALL** — no message
  carries folders and none carries item rows, while `projectManifest` does. So a peer
  could TRAVEL to a scene it could not SEE. Fixed in four commits: (1) a scene FILE is
  not a project member — travel marks a file the manifest does not name `unsaved`
  (tested by HASH-in-history, never by name), `hideOldVersions` skips an `imported`
  stamp so independently dragged-in files stop swallowing each other, the
  duplicate-import modal + the Settings ▸ Files rule, and the one-item-per-hash
  invariant `importFiles` had been breaking (incl. a thumbnail-decode race, fixed with
  an in-flight promise per hash); (2) the unsaved-changes guard — "Open here" bypassed
  it, it read a 2s-THROTTLED verdict so a just-made edit was lost, a scene with no
  identity was never guarded, a file rename never reached the name the save uses, and a
  pending inline edit was discarded by the next editor opening; (3) **P2** — derived
  cards for project scenes this device does not hold (opening one fetches it),
  `peerScenes.js` on the gamePresence shape (`atscene`, one writer per row, reply on
  getmodulestate, dropped at all three disconnect sites), rooms DERIVED via
  `roomsOfSession`, and saving a loose scene ADOPTS its source as version 1; (4) one
  predicate `elsewhereThan` behind Watch, the preview join and RENDERING — a peer in
  another scene is not drawn, cannot be watched (disabled WITH the reason), watching
  stops if they travel away, and `broadcast` withholds pose streams (allowlist
  `camera`/`vrhands`) with an arrival re-publish because that send is CHANGE-GATED.
  **ONLY ON EVIDENCE is the rule everywhere**: an absent row or an empty scene on
  either side never gates, because a joiner stands in the host's content without
  learning its name. New suites: import-duplicates(65), scene-open-guard(30),
  scene-rooms(37); four guards proven by BREAKING them. Standing pre-existing reds,
  A/B'd against base: `explorer-drop` last check, `explorer-files`, `peers-popover`.
  NEXT: roadmap 22 (cloud `plans/core/roadmap-22-shared-library-sessions.md`) — forks
  locked (replicate the INDEX per-item opt-in; ONE mesh with scenes as tags;
  scene-is-primary renaming), and the vocabulary settled: **session = the mesh, room =
  who is in a scene, PocketBase rooms stay DISCOVERY** — that naming blocks R4.
- Status (2026-10-02): **1.19.0 "Doors that open, scenes that load, games that switch" — ROADMAP 33, integrated + released
  by lane `33-integrate`** (releases delegated by the owner; acceptance test: cloud
  `plans/core/lanes/33/user-feedback-2026-10-01b.md`). Merged core #258 editor-ui · #257 lod-editor · #259 anim-core ·
  #261 scene-load · #263 scene-switch · #260 games · #255 untangle-core · #262 scenes (lod-editor's resolved copies for
  the anim-core conflicts; scene-switch's notes for `applySession`); modules #29 (untangle 2.4.0); packs #11 #8 #10 #9 #12
  (four new kits, flicker fix, LODs). Integrate additions: the card actually titled "Architecture shell" rebuilt from the
  kits (author-templates `remote: false` keeps the greybox as the offline seed), four suites taught about the union
  (sliced loads, clock-based phase, three pages on the GPU, an exact "Restore"), the phone quality toast says "Use full
  quality", packs ship `defight-report.json` + refreshed kit reports. Gates: svelte-check 332/47 (ratcheted), vitest 464,
  build green; ~75 core suites + 31 modules flights + flicker 222/222 (STEPS=8 — the probe's limit is calibrated there;
  its default 48 reads 3-6x higher on 1.18.0 too) green on the union; preview proof 211/0 + round-33 items 58/0.
  Not regressions (A/B'd on 1.18.0): modes-audit "football play", sabers 10/2. OWED on device: the list in the cloud
  roadmap-33 master.
- Status (2026-10-01): **1.18.0 PREVIEW — ROADMAP 31 "the second Quest round", integrated on `feat/1.18`
  (lane `31-integrate`), HELD AT THE RELEASE GATE** (https://preview-1-18.theprototype.pages.dev, core a896b27, modules
  dev 3c9bf77, scenes `preview-1-18` 35addc4, packs a39280a). Merged core #253 vr-core (K1 K2) · #251 game-shell (K3) ·
  #249 perf (K4) · #252 towers · #250 stars-jam (unions in playSettings/scenePhysics/vrControls/gameKit/playInteract;
  the governor pin-vs-XR-floor composed by hand, perf-governor §6c); modules #28 untangle, #27 waves, #26 fb-dungeon +
  integrate fixes (waves def asks 2.2.0; untangle 2.3.1 fits its VR HUD line; flights leave a game through the menu;
  door-keypad compares the final pose). THE TRAP OF THE ROUND: K3 made Escape in a game open the pause menu, so every
  suite that pressed Escape to leave Play before a late joiner dialled left the host in Play — `h.leavePlay` (core and
  modules helpers). Gates: svelte-check 333/47, vitest 378, build green, every lane's held suites green on the union,
  modules flights + modes audit (63/0 + 64/0) green, preview proof 211/0 + the core VR/shell suites against the preview
  build. Perf before/after: `lanes-30/after-31/31-integrate/perf/before-after.md` (Waves p50 700 -> 16.7 ms, Football
  336 -> 123 calls, Dungeon p99 117 -> 17 ms). OWED on a Quest: every feel/fps line in the handover.
- Status (2026-09-24): **1.17.0 round 2 + 3 — THE QUEST ROUND AND THE MESHY ASSETS, integrated
  on `feat/1.17` (lane `30b-integrate`)**, held at the user's release gate with a new preview
  (https://preview-1-17.theprototype.pages.dev). Core merged #244 vr-modes, #245 vr-play, #246
  core-games, #247 level-templates (the two `play.spawn` shapes unified on `{position, yaw}`) +
  integrate fixes: move-with-order-string, kit placement undo by reference, the character capsule
  made a query shape (it flung bodies once every desktop Play + sim drove it), game-waves rewritten
  for Waves 2.x, game-football 6.9, vr-sweep flips mixer mutes + footswitches, check 333/47. Modules dev merged #24 untangle, #21 football, #23 waves, #25
  waves assets, #22 dungeon + integrate: DEVX renumber (#36/#38/#39/#40), build:waves on a fresh
  clone, music-fx 0.2.0 (footswitch + mute buttons the sweep flips), the Kit's torches are the
  props-kit WallTorch. Packs main: the four kits + the Meshy tool. Scenes `preview-1-17`: the seven
  games + three General levels re-authored on the union. The per-feedback table, the suite table
  and the owed-on-device list are in the lane handover.
- Status (2026-09-23): **1.17.0 "Games that look finished" — ROADMAP 30, integrated on `feat/1.17`
  (lane `30-integrate`).** Merged core #240 author-kit → #241 game-flow → #239 editor-modes (one
  conflict, `playInteract.js`: the Interact cursor carry + the play aim, both kept) → #242
  core-games; modules #19 untangle → #18 game-visuals → #17 modes-audit into `dev` (DEVX rows
  renumbered: three lanes each started at #26). Integrate fixes: pointerRay asks the one playCursor
  leaf; `api.editorMode()` (untangle's Edit stand-down had nothing to read); `flyTo(…, 0)` NaN;
  untangle's NaN rim; the author-kit Waves-card check vs the custom sky; the four game suites
  following their games; Towers' horizon fog + clock label, Stars Room's board size, untangle's
  "Crossings: N" and wide centred titles. svelte-check **335/47** (ratcheted from 336), vitest 222,
  the lanes' suites + held suites + the seven game suites green on the union scenes (details in
  the cloud master's execution log). OWED on device: the seven games' look on a real display and
  in the Quest browser, Untangle drag with a Quest controller in 2D mode and the globe feel, the
  Edit/Interact toggle and the I key, Test play with two real people, a best score surviving an
  Oculus Browser restart, the Football glass cost on Quest.
- Status (2026-09-22): **1.16.0 "Waves, and one world to keep" — ROADMAP 29 ROUND 3, the follow-up
  round closed by the integrator (lane `29f-integrate`).** Merged: core #236 + modules #14 (the
  simulate-race rule, `simAuthority.js`: a peer receiving `simulate` while simulating yields to the
  LOWER peer id — see the gotcha and the architecture bullet beside `throwVelocity`), on top of the
  already-merged #233 (the standing `open-core-m1` red was the TEST asserting the pre-tabbed drawer
  since 2026-07-25 — 18/18 now), #235 (content refs `scenes@format-2` / `packs@format-1`, core #230)
  and #234 (the `waves` template def in `MODULE_DEFS` + suite `game-waves`, and the knock fix: a body
  under an EXTERNAL physics hold — a module walking it — is HIT, not carried, on the initiator too).
  Scenes: the `games/waves` row released and `format-2` retagged (NEVER `v2`); modules `dev` → `main`
  (waves def env `sunset`, the door-keypad + football flight fixes) and the `waves` index row gained
  `"template": "games/waves"` after the scene was served. Cloud: deployed from the tag with the
  `VITE_SCENES_BASE=…scenes@main` stopgap REMOVED from `.env.deploy` (core defaults to `format-2`
  now). Gates on the union: svelte-check 336/47 (identical list), vitest 196, build green, the serial
  battery green (see the round-3 execution-log entry in the roadmap 29 master for the counts). OWED
  on device: the two-player Play race handover toast + ball continuity at the yield, being hit in VR
  in Waves, the Waves card thumbnail framing (`thumb.camera` in the def), the walkers stacking at the
  goal, and one EYEBALL: the production Games tab shows seven cards.
- Status (2026-09-20): **1.15.1 "Knock, and a key you never typed" — ROADMAP 29 ROUND 2, the two
  core seams, taken IN-HOUSE by the integrator.** The `29-core-seams` lane had sat ~11 h at a budget
  checkpoint with nothing committed and a resume prompt nobody sent, so `feat/1.15.1` (off
  release/next = main 02ce930) carries them: `8e9fb5d` seam 1 (the rooms-access lane's proven
  patch landed + the JSDoc it lacked; `pendingApprovals` typed, which REMOVED five baseline
  errors) · `311e184` seam 2 (`api.aiPresets` + `setMeshJobStatus`, written here against the
  cloud's `hostedAi.js` and the answered QUESTIONS-29-ai-gateway forks 1/1b) · the docs commit.
  Gates: svelte-check **336/47** (341 → 336, zero NEW messages, baseline ratcheted), vitest 178,
  build green server-down; battery under the lock: dial-metadata 44 · ai-presets 46 ·
  net-handshake 9 · approval-timeout 17 · join-result 41 · sdk-game-seams 78 green;
  invite-link-live 21/1 (the documented public-cloud red) and open-core-m1 16/1 (the drawer-mount
  check, A/B'd IDENTICAL on pristine 1.14.0 at :5214 — pre-existing). Cloud smoke against this
  core: **139/0**, the rooms-access section now admitting on a real room code through `decide`
  and G3 seeding through `api.aiPresets` (not the debugStores adapter). Cloud side: one consumer
  line for `setMeshJobStatus` (re-set on every `hostedAi.onChange`). FOUND on the way: the Games
  tab's stale feed is jsDelivr parsing `scenes@v2` as a VERSION (gotcha above, core #230).
  OWED on device: a gated room with two real logins (right code → in, wrong → declined, knock →
  the labelled card), the hosted preset appearing in Settings ▸ AI on a real sign-in once
  `VITE_AI_GATEWAY_URL` is set, and the queue line under a real mesh job.
- Status (2026-09-19): **1.15.0 "Where everyone is" — ROADMAP 29's finished lanes INTEGRATED.**
  Core `feat/1.15` = six lane PRs merged clean (#223 sessions R4/R5/R6 · #224 sdk-polish S1/S2 ·
  #227 s3-followup S3a/b/d · #226 football suite · #225 c6-template · #222 embed); vitest 178;
  svelte-check **341/47, list identical to base**; build green. Modules `dev` took #4 #7 #6 #5 #8
  (collectible 1.1.1, dungeon 2.0.0 = the Kit, dungeon-realms 2.0.0, untangle 2.0.0, health 1.0.0,
  waves 1.0.0; 20 zips). Cloud `main` took #25 rooms-access (knock + code; the plugin FAILS
  CLOSED until core lands `cloudApi.dialMeta`/`authProvider.decide`), #24 scene versions +
  `/e/<id>` + email OTP (OFF until SMTP), #23 hosted-AI preset (INERT until core lands
  `api.aiPresets`) — PB rules 147, Worker 174. Scenes: Dungeon Realms + Untangle rows on `v2`.
  Docs PR #4 (1.12-1.14 pages). STILL OPEN → round 2 as 1.15.x: lane `29-core-seams` (the two
  core seams above, brief `lanes/29/task-29-core-seams.md`, nothing committed yet). Recorded
  follow-ups: the dual-simulator race; a `games/waves` template (needs `waves` in MODULE_DEFS +
  a suite); the four modules flights with an exact User-tab locator. Plan + log: cloud
  `plans/core/roadmap-29-loose-ends-and-everything-queued.md`.
- Status (2026-09-03): **R22 ROUND 36 — DELETED KEEPS ITS STRUCTURE, on lane `core-lane-bin`
  (branch `fix/22-deleted-folders` off release/next @26190af, port 5205), COMMITTED, NOT
  PUSHED.** Folder rows + `folderId`/`path` in `manifest.deleted`; the bin as a navigable
  TREE (`deleted:<id>`, `deletedfolder:<id>` cards, ghost nodes for live folders) with a
  Plain-list layout; restore-where-it-was recreating the folder chain under the SAME ids;
  peers un-hiding restored copies (1b); folder deletes tombstoned + applied-once so an
  `always`-sharing peer cannot resurrect them (the counterfactual MEASURED: 3.5 s after the
  delete the deleter holds no folder, no visible file, an empty index, nothing pulling);
  the Bin|Log strip replaced by `#deleted-log-toggle` at the breadcrumb's right end + the
  checked menu entry "Show cleaned-up files"; "Nobody here holds the bytes" → "Cleaned up on
  this device"; the share-ask box → "Apply to all my files, now and from now on"; the
  private-scene Users row shows Request access alone. Two latent bugs fixed on the way
  (patch-after-hide was a no-op; `deleteSharedItem` never marked its own hash applied).
  ROOMS, same lane (the architecture entry above): the unnamed world resolves to the host's
  room, so Share scene no longer leaks edits between the sharer and an unnamed host; Join
  button; two new suites (83 + 42); scene-isolation 72, scene-rooms 58, private-scene 55,
  connect-decision 46, scene-open-guard 42 green. Same-day follow-ups: "Plain list without folders" as a checked toggle beside "Show
  cleaned-up files" (one View section, no Folder-structure entry); DRAG OUT OF DELETED onto a
  Library folder card / tree row / root restores THERE (`restoreDroppedFromBin` claims the
  drop first in `dropInto`; `binDragging` keeps the Deleted row from arming; ghosts are not
  draggable); and `sceneNameShared` reading the shared index — a shared scene FILE opens as a joinable
  room with no ask, an unshared one asks Share / Edit privately (checked with the user).
  Suites: NEW `deleted-folders` 126 (two peers) ·
  `explorer-views` 114 · `explorer-delete-confirm` 54 · `explorer-multiselect` 63 ·
  `explorer-storage` 116 · `explorer-mounts-edit` 49 · `private-scene` 55 · `peers-popover`
  21 · `explorer-drop` 9 · `shared-library` 270/18 against a pristine-base 271/17 on the same box (the 17 are the chunked-transfer sections — the 700 KB fixture never reassembles here, `size -1` — and everything downstream of a peer holding bytes; the one extra is the SENDER ledger reading `active` instead of `done` in that same dead transfer). Three lane runs died at `h.connect` first; an instrumented copy and four probes connected every time, so that was the signaling box, not the code. svelte-check **362/47 unchanged**; build green. Architecture entry
  above; plan + as-built: cloud `plans/core/pending/22-deleted-folders.md`. OWED: the
  on-device pass in non-dark themes (folder-card dimming, the ghost tint, the `history`
  glyph, the Location column's 160px).
- Status (2026-09-02): **R22 ROUND 13 SHIPPED — PRs #186 and #188 MERGED to release/next
  @ e832670; baseline 362 errors / 47 warnings, release.yml gate ratcheted to match.**
  #186 (76 commits) carried: mounted project volumes (the architecture entry above),
  the storage breakdown modal, a project downloading as .tp (`exportProjectFromSession`)
  and importing back as a Sessions entry (`importProjectAsSession`), Open-not-Load in the
  Sessions manager (scene -> sceneOpenGuard + a "(from Sessions)" name marker; project ->
  ONE confirm + `peers.leaveSession()` BEFORE the load + TRUE REPLACE: clearLibrary +
  fresh manifest, the record read before the wipe, guardSceneReplace deliberately NOT run
  on that path — see the guard-saves-into-wiped-store gotcha), the bin/log split with the
  Bin|Log toggle, Ctrl+S saving the SCENE (versioned; Save-As via `armExplorerSceneSave`
  when unnamed) with the always-drawn save icon, the Alt+E/A movement-guard fix, r11's
  rounds 32-35, and the #183 merge (5 union conflicts; debugStores asserted 186/186/186).
  #188 carried the on-device fix pack: dock tabs in DOCKING order (`noteDockOrder`;
  undock forgets the slot, a plain close keeps it; shipped-family stored orders read as
  unset), N answering for the Node editor TAB alone (the flow-family sweep in
  panelToggles DELETED — no per-panel branches remain), the dock "+" DOCKING a floating
  view (routes through `armDockMode`; the row reads "Dock X"), and a mounted SCENE
  opening into the viewport (`openScenePayload`, one flow two callers; new suite
  explorer-mount-open-peers). Suites this round: explorer-mounts.test + explorer-mounts-
  edit (split — see the 8-minute-budget gotcha), explorer-storage, session-download-
  formats, sessions-open + sessions-open-peers, explorer-mount-open-peers, plus dock-tab-
  drag/flow-dock-toggle rewritten onto the new contracts. OWED, its own rounds: the .tp
  load/save FREEZE (sync main-thread work — ONE idb connection per record at ~1.1s per
  saved project in `loadSessions`, inline zip/hash; unblock first, then progress through
  transferLedger), the app-wide flowbite frozen-disabled-paint survey, idb.js settling on
  the transaction's onabort, and the dock-inset suite's logo-menu leak. Plan + full
  as-built: cloud `plans/core/roadmap-22-round13-mounts-storage.md`.
- Status (2026-08-25): **ROADMAP 22 — THE SHARED EXPLORER LIBRARY. R1/R2/R3/R7 + R8 and
  four review rounds EXECUTED on `feat/22-shared-library` (lane `theprototype-lane-snap`
  @5202), 10 commits off release/next @f46d335, NOT PUSHED.** svelte-check **385/62** at
  every commit; build green; debugStores **171/171/171**. Suite `shared-library` = **196
  checks, two peers**, with a counterfactual proven per round (reconcile, veto, tombstone,
  move-publish, slice integrity, recycle bin, batch scoping). Design in the architecture
  entry. NOT DONE and next: the Explorer LIST VIEW with sortable columns (chosen in-window
  and honestly not built — it needs a sort model, per-column visibility and persistence,
  and it is what the Deleted group-by-deleter renders through), the SESSIONS work (a "Save
  current project" button beside Save-scene, per-entry sizes, a scenes/projects filter,
  `navigator.storage.estimate()` in the Explorer header), and reported items still open: a
  local `vite dev` shows "Server local dev / localhost:9001/peerjs" despite `.env`, a stray
  `Shared` folder on Share-all, "delete permanently" not removing the file, and the
  one-file/unsaved-scene prompt. Plan + as-built: cloud
  `plans/core/roadmap-22-shared-library-sessions.md` sections 5-8.
- Status (2026-08-22, later): **B7 SPAWNER MERGED; DEVX #18, THE PALETTE RULE AND THE
  COLLECTIBLE TOOLBOX v2 ARE OPEN PRs.** `release/next` @19a8a3c carries R3a (#170) and
  B7 (#172, the spawner — see the architecture entry). OPEN: core **#176** DEVX #18 (the
  trigger-log handshake reply; `trigger-log-sync` 56 checks on three peers, three guards
  proven by breaking the code, and `logic-nodes` §12 flipped in-commit because it
  RECORDED the limitation), core **fix/palette-groups** (the two-half palette rule +
  `palette-groups` 12 checks + `flowSockets.inputHandles`), and modules
  **feat/collectible-toolbox-v2** (collapsible groups with group-wide trigger/scope and
  a disabled-and-refused em-dash for mixed values, one-line rows, plus the first-sight
  fix DEVX #18 forced — `module-collectible` 78 -> 125). **LANDING ORDER: #176 before the
  module branch**, whose suite now asserts the joiner converges. Baseline 385/62
  throughout. Docs: `nodes/spawn.md` + the build-a-game collectible rewrite pushed to the
  docs repo (the pending Splines/terrain/controls edits there belong to 21-C and were
  left alone). NEW PENDING PLANS: `health-damage-and-wave-survival.md` (both are
  MECHANICS, so both are modules; the fork is who owns a number several peers can lower,
  and wave survival's whole size question is whether a module can author a core `spawn`
  node through `api.flow.addNodes` and pulse it) and `sdk-polish-module-authoring.md`
  (DEVX #16/#17, a batch setNodeData held pending evidence, and a recorded ruling that
  `api.spawn` should NOT exist). B8 Towers deliberately NOT started — the user verifies
  this batch first. MEASURED and worth keeping: a bulk group edit over 20 collectibles is
  2.8ms and 20 `nodedata` messages (autosave.markDirty is debounced, so a synchronous
  loop pays ONE serialize), so no batch seam is needed for performance — but
  `setNodeData` records no undo entry, so one press can touch sixty nodes with no way
  back, which is the real reason to want the batch.
- Status (2026-08-22, latest): **21-G ROUND 3 — COLLECTIBLES v3 IS A MODULE. R3a (core
  seams + the extraction) and R3b (the module) BOTH SHIPPED**: core PR #170 on
  `feat/sdk-game-seams` (`6e994d1` the seams + migration, `78899d2` the toolbox
  follow-ups) and modules PR #1 on `feat/collectible`. Baseline **385/62** at every
  commit; build green. THE RULING, worth not re-litigating: **framework stays in core,
  mechanics become modules** — nothing collectible had SHIPPED, so extraction was cheap
  then and dearer later, and the SDK seams it forced are good for every module author
  (the 17-A playbook). What LEFT: gameRecipes/recipeDialog/CollectibleDialog, the
  `collectcount` node + its chain walk, hudActions' "showleft", the debug pill's counts
  line + its `variable` field, and the node editor's pane-menu recipe injection. What
  STAYED: every primitive they stood on. New SDK surface + the `trigger` ctx are in the
  Module SDK section; the toolbox pair (`sidebar: false` + openToolbox/closeToolbox/
  toggleToolbox) is in the moduleToolboxes entry. Suites: NEW `sdk-game-seams` (40, two
  peers) covering every seam incl. the counterfactual that the migrated pieces are GONE;
  `module-toolbox` grown to 46; `helpers.makeCollectibleChains` is the 7-node chain as a
  FIXTURE, and collectibles-v2 (70) / game-loop-v2 (63) / v3 (27) / v4 (18) /
  game-presence (62) / peer-variables (72) / scene-folders (38) were rewired onto it,
  their recipe-UI sections flipped to assert the migration and their collectcount
  readings derived from latch `flowValues` (FILTER those ids against the live graph — a
  wipe or a scene swap must drop them). Module side: ONE `collectible` node
  (variable/scope/trigger click|touch/radius/respawn/hide + perRound + whilePlaying),
  touch = per-peer self-proximity, stamp-edge counting that SEEDS-WITHOUT-COUNTING on
  first sight, `collectiblecount` reading BOTH the module shape and legacy chains, the
  manager toolbox (rows/live counts/inline edits/make-selection-collectible), and NO
  `registerStateSync` because every bit of state was already replicated — suite
  `module-collectible` 82 checks on the real zip across three peers incl. the late
  joiner. **DEVX #18, the one core follow-up worth doing: the flow TRIGGER LOG has no
  handshake reply**, so a peer joining mid-round sees collected objects back on the
  table — pre-existing (the 21-F recipe stood on the same stamps), asserted in the
  module suite so a core `gettriggers`/`triggers` pair would flip it loudly. OWED
  on-device: the manager in non-dark themes and as a <=640px sheet, touch radius feel in
  VR, a 3+ player per-player scramble. Plan: cloud `plans/core/roadmap-21g-projects-
  presence.md` ROUND 3 REVISED.
- Status (2026-08-21, latest): **ROADMAP 21-G — PROJECTS, CROSS-SCENE PRESENCE,
- Status (2026-08-22, latest): **21-G ROUND 2 — DCC-STANDARD PROJECTS (G7-G10 + docs)
  EXECUTED same-day off release/next @6d9b285 (post #164-#166; baseline re-measured
  pristine 385/62, held at every commit). FOUR PRs OPEN against release/next, NONE
  merged (awaiting the user's word), landing order #169 (G9 identity: manifest `name`,
  the sceneIdentity window title with the ONE-serialization-per-session dirty check,
  the hash-keyed open-scene accent, saves into the active folder) -> #167 (G10 fork 14:
  inline scene naming + the grid inline card + the roots resizer; window.prompt gone
  from the save paths) -> #168 (G8 forks 11+12: PROJECT_FORMAT 2 = the WHOLE Explorer
  in a .tp, the [TP|Scene|GLTF|cog] picker, OPEN-replaces behind a warning vs
  IMPORT-as-folder, .tpscene opens UNSAVED with the first-edit save-into-project
  prompt + the travel-away publish gated on the marker) -> #171 (G7 forks 10+13: the
  hidden version shelf in explorer.js with itemByHash searching both lists,
  hideOldVersions reconciling BOTH directions incl. unhide-the-pointer, keep-N
  Settings with 0 gating only the UNASKED cut, manifest labels, VersionHistory.svelte
  in the Explorer's REAL properties panel — the Inspector 'file' block is DEAD
  SURFACE, and the restore checkpoint must publish BEFORE the re-append or travel's
  own publish strands the pointer on it, suite-pinned).** Two merge-tree-measured
  unions at landing: G10 takes G9's activeLibraryFolder() at the two save call sites;
  G8+G9 share autosave's markDirty (dirtyPulse + the dirtyOnce one-shots); G7's
  clearLibrary union adds one hiddenItems line. Suites: scene-identity(51)
  explorer-inline-input(38) project-open-import(36) scene-versions(68) + project-file
  updated to OPEN semantics; docs-site projects.md committed there (72d14c7);
  build-a-game touch-ups ride the parallel round-3 session's uncommitted rewrite.
  As-built + owed-on-device: cloud `plans/core/roadmap-21g-projects-presence.md`.
- Status (2026-08-21): **ROADMAP 21-G — PROJECTS, CROSS-SCENE PRESENCE,
  PER-PLAYER PROGRESS: G1-G6 EXECUTED same-day off the 21-F merge (release/next
  @fdfbe39); MERGED 2026-08-22: PRs #164 -> #165 -> #166 to release/next @f126b85 (both lane merges landed CLEAN - G1 was already both branches' base - and the App.svelte hook counts held 164/164). ROUND 2 (G7-G10, DCC-standard projects: hidden version history + panel, the TP|Scene|GLTF menu with open-replaces vs import-furnishes, project/scene identity, inline naming) and ROUND 3 (the collectible NODE + manager toolbox) are PLANNED with locked forks 10-20 in the same plan doc, executing in parallel windows.** The user's four fork
  answers locked in the plan (per-player mode + peer-owned vars; recipes into the
  node editor's Game category with the object Game submenu REMOVED; the folder is
  `Scenes` with kind-based discovery; file sharing stays manifest-scoped). Lanes:
  **feat/21g-editor** (G1 `554128c`, Opus — Scenes rename, Download, the pack-ROW
  rename root cause, recipe re-homing incl. the empty-flow-overlay contextmenu
  forward, + a pre-existing fix: `hudrows` missing from CORE_NODE_TYPES, red on
  release/next) · **feat/21g-manifest** (G2a `06fec6c` the manifest core · G2b the
  travel-away auto-save/travel-by-name/update dot/prune — THE REPORTED
  disappearing-object bug dead, idle hops mint nothing · G3 `a0e2455` the .tp file,
  Opus · G5-core `38277b4` + peerRoster — the scenePresence bridge · G6 game-loop-v4)
  · **feat/21g-peervars** (G4 `f5934d7`, Opus — peerVars/perPlayer/leaderboard),
  merged into the manifest lane (peerHandler + App.svelte unions; the count
  assertion caught a POSITIONAL miss — the destructure is positional, a missing
  binding shifts every later one). Cloud repo: the rooms plugin publishes
  {scene, members, invites} + the 30s presence poll (`bd95237`); **USER must add PB
  fields rooms.scene/members/invites** (pocketbase-setup.md). Suites:
  project-manifest(26) project-file(48) peer-variables(74) scene-folders(44)
  scene-presence(11) game-loop-v4(18, first-run green). Baseline 385/62 at every
  commit. KNOWN: the setvariable-add race flaked collectibles-v2 once (75/76,
  76/76 twice on re-run) — the standing ticket; G4's peer-owned rows are the fix
  for the per-player case. OWED on-device: the project round-trip feel, cross-scene
  presence + invites on real cloud rooms (after the PB fields land), a 3+ player
  leaderboard, the Scenes/Download/recipe UI in non-dark themes. Plan + as-built:
  cloud `plans/core/roadmap-21g-projects-presence.md`.
- Status (2026-08-21, later): **ROADMAP 21-F — LEVELS, COLLECTIBLES v2, HUD EDITOR
  POLISH: F1-F6 EXECUTED across three lanes; F7 (cross-scene presence on the rooms
  layer) deliberately slipped to 21-G per the plan.** Baseline re-measured 385/62 on a
  pristine worktree at c44f84f before anything started (the gate was already
  ratcheted), and held at EVERY commit. Lanes off c44f84f: **L-A
  `feat/21f-hud-editor`** (F1 `6096a25` the toolbar/marquee/arrange + F5 `60cee2e` the
  minimap colour rule + facing) · **L-B `feat/21f-collectibles`** (F2 `7aea87e`
  collectibles v2 + F3 `1bab3a2` counts/presence/rejoin/admin-reset) · **L-C
  `feat/21f-levels`** off F2's commit (F4a `05600d1` the level assets + local travel ·
  the two lane merges with the App.svelte debugStores UNION — the count assertion
  CAUGHT a mis-fold, 160/161, exactly what it exists for · F4b `c8060af` the travel
  node / allplayers / debug element · F6 `f4cc0f9` the game-loop-v3 acceptance).
  Suites: hud-editor-tools(57) collectibles-v2(76) game-presence(66) scene-levels(41)
  game-loop-v3(26) + hud-content grown to 160; re-run green around every touch:
  hud-editor family(143), hud-kinds(40), hud-actions(65), logic-nodes, game-state,
  game-loop-v2(63), session-scene-data(27), workspace-restore(20). REVIEW-LOOP FINDS,
  each fixed before its commit: the Infinity push/pull cutoff split (a 1-in-3 flake
  root-caused to a real unbounded-banking bug), the Delay-sourced-from-Once respawn
  trap (a red suite found it), the artboard native text-drag hang, the minimap's
  hardcoded-green self dot, the eaten rejoin press, and the 4ms stale-stamp suite
  race (the guard was RIGHT — the suite settles now). The must-not-regress fixture
  (collect → Esc → visible again + object-list hide works) is collectibles-v2 section
  1, proven by breaking the gate. KNOWN pre-existing, ticket-worthy: `setvariable`
  `add` is a per-peer read-modify-write (see the gotcha). PRs open against
  release/next, landing order L-A → L-B (App.svelte union at landing) → L-C; NOT
  merged without the user's word. OWED, because headless cannot judge it: the guide's
  playthrough incl. travel on real peers, minimap colours on three-plus peers, the
  debug element and the new toolbar/dialog in non-dark themes, the marquee's feel on
  a real pointer, and the confirmation that "equalize takes the FIRST pick's size" is
  the right reference. Plan + as-built: cloud
  `plans/core/roadmap-21f-levels-and-polish.md`.
- Status (2026-08-21): **ROADMAP 21-E — GAME HARDENING, ALL EIGHT PHASES EXECUTED AND
  MERGED — PRs #158/#159/#160 to `release/next` @2d8af51.** Baseline **385/62** measured
  on the merged head; the release.yml gate ratcheted with it. Each lane PR took a
  release/next merge before landing; the PLC conflict resolved ONCE and reused (a
  `git checkout feat/21e-content -- PointerLockControls.svelte` — the same three-way
  resolution, not a second attempt at it). Built
  across three stacked lanes off release/next @9be9ecd (post #156/#157; baseline
  re-measured 386/62 there — consolidating PLC's camera
  swap removed a pre-existing error). Lanes: `feat/21e-editor` (E1 9f2a9c9 + E2
  1c7e156) → `feat/21e-input-menu` (E3 b46e477 + E5 395b646) → `feat/21e-content`
  (merge c27d214 + E7 ea46a7d + E8); parallel `feat/21e-logic-nodes` (E4 5f302e7 +
  22ef9c1) → `feat/21e-controller` (E6 a297118 + the stamp guard 5fb18e2), merged
  into content. THE MERGE captured a composition gap both suites missed (walk-vs-pad,
  now a gotcha). Suites: hud-editor-wysiwyg(51) hud-screen-model(46)
  play-menu-mode(32) logic-nodes(77) gamepad-input(61) char-controller(58)
  hud-content(132) + extended hud-actions/game-state/flow-physics-actions/
  hud-play-keyboard and the game-loop-v2 acceptance. Review-loop finds fixed along
  the way: the DEAD keypress key-down handler (DEVX #8 family), random.reroll
  (count→stamp seed), the stale-stamp adoption family, three E7 bugs (duplicate
  {#each} key downing the pane; loadedModules naming race; number-coercion on text
  channels). OWED: the user's on-device pass per docs-site `build-a-game.md`'s
  "what to feel for" list (re-lock in Chromium+Firefox, real gamepad, pack kinds in
  non-dark themes, jump-vs-menu precedence under a real lock).

- Status (2026-08-19): **ROADMAP #21-A IS COMPLETE — A6+A7 (PR #152) and A8 (PR #153)
  merged to `release/next` @f289f79**, closing the batch #149/#150 opened. Both phases were
  already IMPLEMENTED on their lanes when this session went looking, so the work was
  LANDING them: merge `origin/release/next` in, re-gate at the new 387/62, run their suites,
  PR. **A6** (`feat/21-scene-data-games`, with A7 + 21-C's C5, which A7's game cards read):
  a `.tpscene` now carries the scene's LOOK and RULES — environment/physics/music/hud/
  modules, each null-when-default and OMITTED rather than written as null, so a plain
  scene's session.json is byte-identical to a pre-A6 one and `SESSION_FORMAT` stays 1;
  `moduleRequirements.js` derives the needed modules from what the scene USES (walk
  allNodes -> moduleNodeGroups) in the handshake's own `{id,version}` shape; the import
  prompt runs before any restore loop so a cancel mutates nothing; and A6.4's
  `UnknownNode` + ONE rewrite of Nodes.svelte's type map fixed three bugs at once (a
  NON-REACTIVE `get(moduleNodeGroups)` read, so a module installed after the dock mounted
  rendered as xyflow's bare card — which broke the GOOD case and is exactly what a game
  template does; module types spread LAST, so a module silently SHADOWED a core type; and
  no explanation for a type nothing defines). **A8** was CHERRY-PICKED out of the 21-B
  stack onto its own branch (`feat/21-a8-post-play-mode`) so 21-A could close without
  waiting on 21-B: the composer mounts in play mode, both editor outlines stand DOWN while
  playing, and with no stack passes and no outlines there is nothing to composite so the
  frame goes DIRECT (which also restores the renderer's own tone mapping — the composer
  path is measurably where it stops applying). Suites: session-scene-data, template-modules,
  flow-unknown-node, templates-modal, post-play-mode (pixel: 921600 changed pixels, 0 off
  the effect's fill), plus hud-persist/hud-nodes/game-state re-run because the merge
  touched Nodes.svelte/sessions/autosave. Baseline **387/62**, build green. THE MERGE
  RESOLUTION worth remembering: sessions/autosave/App.svelte were pure unions, but
  `Nodes.svelte` was a REAL merge — A6.4 had restructured the very map 21-D extended, so
  the HUD/game types fold into `CORE_NODE_TYPES` and 21-D's `...moduleTypes` spread is
  DROPPED from it, because A6.4 moved that spread out on purpose and leaving it would
  restore the shadowing bug. What is left of roadmap 21: **21-B** (`feat/21-physics-play`,
  actively in flight elsewhere), **21-C** (C1-C4 on `feat/21-terrain-road`; C6-C9 unstarted
  and living in the modules/scenes repos).
- Status (2026-08-18, latest): **ROADMAP #21-D — HUD INTERACTION + THE GAME SHELL,
  ALL EIGHT PHASES EXECUTED AND MERGED — PR #151 to `release/next` @af62820** (after
  #149 and #150 landed 21-A). Branch `feat/21d-hud-interaction` off `feat/21-hud`, worktree
  `../theprototype-lane-shader` @5201, 8 commits: D1+D2 `1adf06c` (the element registry
  + per-kind params + the sidebar palette with the GraphTree grip) · D5 `fe5c6c5` (the
  HUD hidden while authoring; a doc keyed by a CAMERA uuid) · D6 `23137ff` (the game
  shell: state/cameras/variables) · D7 `5a346df` (actions: the closed loop) · D8
  `5087151` (the game-loop acceptance test) · D3 `bd72a4a` (the DCC-standard picker) ·
  D4 `5c4b8ad` (slider/toggle/dropdown/textfield + the shared-value channel) · D4b
  `ab6c5fa` (actions for the input kinds; a toggle that fires). ONE lane, not the three
  the plan's table proposed — the phases share `hudDocs`/`hudActions`/the node catalog
  so heavily that a split would have spent its budget on merges. **The user's scenario
  works end to end on three peers**, driven through the real UI: place a Start button
  from the palette, assign three actions from the HUD editor alone (all sharing ONE
  press node), click it, and both peers' state flips, both views move to the play
  camera from the REPLICATED state with no camera message, and the menu gives way to the
  in-game HUD; a late joiner lands on the playing screen through `showWhile` and is
  caught up by `syncGameCameraNow`. The score display is `counter -> hudtext` and needed
  no new code. Suites (13, green on a freshly restarted server): hud-core(47)
  hud-sync(21) hud-persist(23) hud-play-keyboard(23) hud-nodes(24) hud-editor(34)
  hud-kinds(40) hud-visibility(23) hud-picker(27) hud-inputs(39) game-state(40)
  hud-actions(38) game-loop(26). Baseline **387/62** at every commit (one BELOW 388),
  build green. THREE guards proven by BREAKING the code: the armed eyedropper click
  (with the early-return gone it selected the element and bound nothing), the
  local-by-default value gate (the peer read 33), and the shader-redo bug measured
  before it was fixed in 21-A. THREE bugs found on the way, all now in the gotchas: the
  **GLTFExporter options being `parse()`'s 4th argument** — so `onlyVisible` defaulted
  TRUE and a locally hidden object was a DELETE for every late joiner — a camera latch
  set on intent rather than success, and `hudscreen` silently rendering nothing when
  given a screen NAME. PRE-EXISTING reds confirmed by A/B in a throwaway worktree at
  `origin/release/next`: `script-nodes` and `flow-object-embed` fail identically on
  base. OWED, because headless cannot judge it: the FEEL of the eyedropper and the
  action picker, the new input controls in NON-DARK themes, the game loop in VR (the
  HUD layer is DOM, desktop-only by design), and one judgement to confirm — an input
  value is LOCAL by default with `shared` as a per-element opt-in. Plan + as-built:
  cloud `plans/core/pending/21-d-hud-interaction-game-shell.md`.
- Status (2026-08-18, later): **ROADMAP #21-A — lanes L1 and L2 MERGED, PRs #149 (L1) and
  #150 (L2) to `release/next`.** The two lanes conflicted in exactly the ONE file
  `git merge-tree` predicted — App.svelte's debugStores lines — resolved as a UNION with the
  array/destructure/store-object counts asserted equal afterwards (141/141), which is the
  whole point of that gotcha. Plan: cloud `plans/core/pending/21-a-hud-and-sdk.md` (parent
  `roadmap-21-games-hud-physics.md`). flowRuntime, flowSockets, nodeCatalog and
  AnimationNode all auto-merged despite both lanes touching them. **L1 `feat/21-module-node-io`** (worktree `../theprototype-lane-flow` @5200,
  3 commits): `c48d1bc` the `'text'` param kind as its own commit so L2 could
  cherry-pick it · `87ee0cc` **A1** module node I/O · `ff23502` **A5** the module toolbox
  seam. **L2 `feat/21-hud`** (worktree `../theprototype-lane-shader` @5201, 4 commits):
  `5fbd6a9` the cherry-pick · `9e34f6c` **A2** the HUD system core · `160d30f` **A3** the
  HUD node group · `ae3398e` **A4** the HUD dock tab. Baseline **388/62 at every commit**
  (re-measured on the pristine worktree first — the plan said 391/62, which #20 had
  already ratcheted down); build green at every commit. Suites: `module-node-io` (42, two
  peers), `module-toolbox` (37), `hud-core` (47), `hud-sync` (21, three peers + a late
  joiner), `hud-persist` (23), `hud-play-keyboard` (23), `hud-nodes` (24, two peers),
  `hud-editor` (34). Three guards proven by BREAKING the code: A1's socket fix asserts
  its counterfactual in-test (declarations stripped in the page, the same three wires
  re-offered, reading effect/refused/refused), the autosave dirty subscription was
  removed and read `dirty=false`, and the shader-redo bug was measured before it was
  fixed. **The plan's CANNOT-SHIP RISK is cleared**: `claimInput('keys')` only gates a
  per-frame movement task and editorNavigation, NOT the `onKeyDown` that owns Escape, so
  the claim can never strand a player — the real hazard was our own window-CAPTURE
  handler, so the HUD never consumes Escape, asserted by watching it reach the bubble
  phase unprevented AND by play mode actually exiting with a screen up. THREE bugs fixed
  on the way, all in the gotchas: shader-graph redo, `NodeWrapper`'s missing
  `'Object Flow'` accent, and the artboard overflowing its dock. Separate repo, separate
  commit: modules `cb6dc83` marks DEVX #9/#12 + the UI surface SHIPPED and closes #10.
  A6/A7 (L5 templates) and A8 (the composer in Play mode) were NOT touched. OWED,
  because headless cannot judge it: the FEEL of the HUD editor (drag/snap, and whether a
  16:9 stage is the right authoring reference), the HUD in NON-DARK themes, driving a
  keyboard menu under a real pointer lock, and a module toolbox on a phone; plus one
  judgement call to confirm — a module toolbox defaults to HIDDEN in Play mode unless it
  passes `playMode: true`.
- Status (2026-08-18): **ROADMAP #20 MERGED + v1.6.0 — PRs #146 and #147 to
  `release/next` @944eb8d.** Editor ergonomics, units, workspace restore, the graph
  tree. Plan + as-built: cloud `plans/core/roadmap-20-editor-ergonomics-units.md`.
  Baseline **388/62** (391 -> 388: annotating Scene's `marqueeStart` fixed three
  pre-existing implicit-anys; the release.yml gate was ratcheted to match).
  **P1** duplicate carries animation clips, object flows AND shader graphs (the last
  one is a gap the plan predates: `detachMaterials` hands the clone a copy of the
  COMPILED ShaderMaterial and no document, so the copy renders FROZEN and the Inspector
  has nothing to edit; only an OWN graph is copied, an inherited scene default keeps
  inheriting). No carrier records its own history entry — the object's create entry owns
  the copy's lifecycle, and a second entry would make one Ctrl+Z strip the clips off an
  object that stayed. **P2** DragRow in 16 node/shader/animation fields (+`nodrag`,
  +`window.__flowViewport` debug hook). **P3** `$lib/units.js` — see the units gotcha.
  **P4** touch tools + a sticky multi-select MODE. **P5** `$lib/workspace.js` +
  `$lib/editResume.js` — see the restore gotcha. **P6** `$lib/postBackends.js` (an
  EFFECT output, deliberately NOT shaderBackends, whose output is a Material) +
  `api.registerPostEffect`/`registerPostBackend`. **P7a** `GraphTree.svelte` in both
  editors. New suites: duplicate-parity(27) node-drag-fields(22) units(39)
  touch-tools(41) post-backends(20) workspace-restore(19) graph-tree(25).
  **P7b IS THE ONE PLANNED PHASE NOT DONE** — the `</>` code views (tab/detached/SPLIT)
  + the shader GLSL-read-only/Graph-JSON tabs; spec + implementation note in the plan
  (extract `FlowCodePane` so the three shells share one body; `tab` mode for the shader
  code view needs a `FLOW_FAMILY` member). OWED: the user's on-device pass — the touch
  cluster on a real phone folded and unfolded, and the unit display in non-dark themes.
- Status (2026-08-14, later): **UV TRANSFORM TOOLS — branch `feat/uv-transform-tools`**
  (lane `../theprototype-lane-uv` @ port 5193, 2 commits, NOT PR'd yet; **branched off
  `feat/17e-animation-curves`**, because U1 re-points the TIMELINE at the extracted
  engine — retarget once 17-E lands). Plan + as-built: cloud
  `plans/core/pending/uv-editor-transform-tools.md`. **U1** `$lib/modalGrab.js` =
  `createGesture` (see the architecture entry); shipped by moving the timeline onto it
  FIRST, with animation-curves/animation-window as the safety net, so the extraction is
  provably behaviour-preserving. **U2/U3** the UV editor gained the timeline's whole
  interaction model — Move/Rotate/Scale on 1/2/3, a modal grab, an arrow keyboard in
  TEXTURE PIXELS, `Ctrl+Shift+arrow` selection growth, and a right-click ContextMenu
  that also fixes an old bug (a right-press fell through to the drag/marquee/pan code
  AND raised the browser's menu). Plus, from the user mid-batch, a **placeable +
  draggable transform ORIGIN** (snaps onto a uv point, Alt places freely; local, never
  replicated). ONE latent bug fixed: a commit renumbers uv indices, so the second
  keypress tore the picked cluster (4 of 6 corners stranded) — the selection is
  re-derived by COORDINATE now (`uvIndicesAt`). No new wire type and no new history
  kind: everything commits through `beginUvDrag`/`endUvDrag`. A third commit answered
  two user reports: the ARROWS now apply the armed mode (rotate/scale about the origin,
  per-axis scale, Alt uniform) instead of always nudging, and `Ctrl+Space` opens
  KEYBOARD vertex picking (cursor + transparent box, arrows walk it, Ctrl+Space takes
  or drops it, Esc leaves keeping the picks) — activation deliberately reuses the
  selecting key so there is one to learn. Suite `uv-transform` (96 checks, real mouse +
  real keys), with two guards proven by breaking the code; baseline **391/62**. Traps
  from this batch are in the gotchas (a rotation guard needs an ANGLE, and must measure
  the CENTROID not the bounding box; a relative check cannot see a stale selection; a
  grip must be a point that EXISTS, whose pixel is really the canvas, and which is
  clear of any handle that wins the press).
- Status (2026-08-14): **17-E ANIMATION KEYFRAMES — branch `feat/17e-animation-curves`,
  lane `../theprototype-lane-anim` @ port 5195, 9 commits, NOT PR'd yet.** The authored
  animator went from one `{from,to,bezier}` segment per channel to a real keyframe
  system: named CLIPS of keyed tracks, a dope-sheet + graph TIMELINE (zoom/pan, A/B
  in-out window, multi-select, right-click modal grab), deterministic REPLICATION of
  both the data (`animdata`) and the transport (`animplay`, synced-clock stamp) with a
  late-joiner `getanim`, the `anim` history kind (one entry per gesture), auto-key
  recording that CREATES the channels you pose (gizmo + Inspector), a preset library
  (Door/Drawer/Elevator/Turntable/Pulse/Blink), the **`playanim` flow node** (On Click →
  a door opens on every peer, toggle plays the clip BACKWARDS to shut), and a GLTF
  export that samples clips into real KeyframeTracks (round-trip delta 0.0000).
  Look channels (opacity/colour/metalness/roughness/glow/light intensity) ride the same
  keys. Suites: animation-curves (90), animation-node (17), animation-autokey (24),
  animation-bake (12), animation-sync (24, two peers + late joiner) + the updated
  animation-window/animation-persist. Baseline **391/62** held; build green. Traps from
  this batch are in the gotchas (SVG sibling hit-stealing, a live-derived drag axis, the
  loop-wrap on a parked playhead, transport-follows-clip, length vs retime vs speed).
  The EDITOR keymap is one model, shared with the rest of the app's conventions:
  arrows step the playhead by FRAMES (Ctrl x10, Shift x100 — the DragRow modifiers),
  Alt+arrows jump key to key, Ctrl+Space adds the key at the playhead to the
  selection, Esc drops it, 1/2 arm Move/Scale (the mesh editor's digits), Shift+arrows
  transform the selection (X time, Y value), Del removes it. MIDDLE-click locks the
  selection to the pointer (modal grab: click/Enter commits, Esc reverts), RIGHT-click
  is the context menu, right/middle-drag and Shift+wheel pan, the wheel zooms (up =
  in), and a NAVIGATOR strip under the plot carries the whole clip with the visible
  window as its thumb. Frames are 30fps by default (`animationFps` in localStorage).
  Later rounds added: per-clip **fps** (what a clip's key times MEAN — the editor's
  frame grid follows it; `animationFps` is only the default for new clips) and per-clip
  **step** (sample on a coarser grid = the "on twos" stepped look, applied at `poseAt`
  so playback, scrub and bake agree); a **key clipboard** (Ctrl+C/V/D and M to mirror,
  held BY CHANNEL and relative to the earliest key, so a paste crosses clips and
  objects and creates channels the target lacks); the **navigator above** the plot; the
  graph FILLING the pane (no scrollbars, and the svg sized to the content box, since
  `clientWidth` includes padding); scale no longer snapping (near the pivot a factor
  step is worth less than a frame, so snapping ate the horizontal half); the playhead
  snapping while you sweep the ruler; and the browser context menu blocked by a DIRECT
  listener on both pane shells.
  OWED: user's on-device/feel pass, then the PR to release/next.
  The clip->graph handoff shipped as **`animfinished`** (Animation Finished): pulses
  when a once-clip reaches its end, LOCALLY on every peer — each runtime reaches that
  elapsed time itself, the same reasoning as the once-clip end, so no message. Wire it
  into a Counter, a sound, or the next door's Play Animation.
  **FOLLOW-UP DROP (2026-08-14, plan `plans/core/pending/17-e-animation-followups.md`,
  F1-F6 ALL EXECUTED + two user requests, 8 commits):** F1 the reported
  **Ctrl+V fires push-to-talk** (voiceChat matched the KEY and no modifiers; PTT is
  a BARE hold, and the keyup path is deliberately NOT modifier-guarded or pressing
  Ctrl mid-hold strands the mic open) plus the Animation pane STOPPING propagation
  on keys it consumes (1/2 armed its Move/Scale AND drove the gizmo at once) - suite
  `voice-ptt`. F2 the **browser menu on graph keys**, whose real cause is a timing
  one: a menu opens on the button RELEASE and `contextmenu` is dispatched AFTER
  mouseup, so our own portaled ContextMenu is already under the cursor and IS the
  target - no blocker on the right-clicked surface can see that event in either
  phase, so the fix is one line on ContextMenu itself and covers every menu in the
  app. F3 **`animstate`** (progress / playing / position / duration / remaining as
  ONE number socket picked by a `read` param, progress measured through the A/B
  WINDOW). F4 **easing tangents dragged ON the curve** (x clamped to the segment,
  y free because overshoot is what makes a bounce readable; the handles are drawn
  BEFORE the keys, since an ease of [0,0] puts P1 exactly on its key and the later
  SVG sibling wins the press; the numeric pad widened to -0.5..1.5 to match, or it
  would draw an authored bounce outside its own box and flatten it on the next
  touch). F5 **clip MARKERS + the `animmarker` node** (see the animationPreview
  entry for the wrap reasoning). F6 **onion skin**. Plus, asked for mid-batch:
  **box + lasso selection of keys** (the UV editor pair, on the free LEFT-drag
  gesture, hit-tested in PLOT PIXELS so one implementation covers sheet and graph;
  a press that does not TRAVEL deliberately keeps the selection, because a body
  press is how the plot takes the keyboard back after using the menu) and a fix for
  the **clip-list resize grip going off-screen** (its cap was a flat 360px with no
  relation to the pane, so a short dock pushed it past the window bottom with no
  way back; the ceiling is the sidebar height less what the sections below need,
  re-clamped whenever the pane shrinks). New suites `voice-ptt`(15),
  `animation-markers`(28), `animation-marquee`(21), `animation-onion`(19),
  `animation-clips-resize`(11), plus sections 14/15 in `animation-curves` and the F3
  section in `animation-node`. Also fixed a PRE-EXISTING flake in animation-node
  (the reversal check sampled a 0.6s clip at a fixed 250ms and read exactly 90.0
  when the first tick arrived late; it watches the swing from inside the page now).
  Baseline held **391/62**; build green. OWED: the user’s on-device/feel pass, then
  the PR of the whole 17-E branch to release/next.
  NEXT (planned): the same transform tools
  in the UV editor → cloud `plans/core/pending/uv-editor-transform-tools.md`.
- Status (2026-08-17): **THE MESH-EDIT ROUND IS MERGED TO release/next — PRs #132
  (19-A), #133 (two fix rounds) and #134 (the pivot work) @9972a24.** #133:
  the Cancel button drew Undo2 beside #mesh-undo's Undo2 (now the X of a
  Cancel/Done pair) · Tab/Shift+Tab own the element modes so 1/2/3 go back to
  the gizmo (they were SUPPRESSED for the whole session, leaving it with no
  transform keys) · the per-mode selection stash wrote BOTH slots and so
  clobbered the other mode's pick with the emptiness of a freshly-entered
  session · the toolbox interpolated reactive values into the style ATTRIBUTE,
  which svelte re-renders whole, wiping dragWindow's inline position (the
  window painted in the corner then jumped; they are `style:` DIRECTIVES now)
  and dragWindow's reveal no longer save()s its clamp · and THE EDIT WIREFRAME
  WAS BEING SAVED INTO SCENE FILES (see the `editOverlays` entry above — a
  user's .tpscene had three stacked on one mesh). #134: the vertex gizmo seats
  on the selection CENTROID and does rotate/scale, plus a placeable pivot with
  three ways to set it (see the `meshPivot` entry), themed `.tbx-check`
  checkboxes, ONE collapsible Gizmo & pivot section, and the app-wide snap
  surfaced in the toolbox. Baseline **391/62** at every commit. New suites:
  mesh-pivot-gizmo (124+). OWED: the user's on-device feel pass (incl. the
  non-dark themes, which headless cannot judge). PENDING follow-ups written up
  in cloud `plans/core/pending/mesh-proportional-pivot-followups.md`: F1
  proportional falloff for ROTATE/SCALE (needs the user's fork answer), F2
  vertex slide under a custom pivot (probably WONTFIX, make it visible), F3 a
  proportional TRANSLATE never replicates its falloff neighbours — the only
  user-visible one. 19-A's P6 (connect/dissolve/fill-hole/edge-slide/solidify/
  separate) and P7c (vertex-bevel segments + the mitered corner) stay PARKED.
- Status (2026-08-19): **21-C1..C4 TERRAIN + SPLINES — branch `feat/21-terrain-road`
  (lane `../theprototype-lane-spline` @ port 5203), 8 commits, MERGED to release/next.**
  Plan: cloud `plans/core/pending/21-c-games-content.md` (C1-C4). **C2** is the PORT of
  phase 57 (`feat/spline-tool` @6be9f8a cherry-picked, three conflicts, all in the
  places the plan predicted) with the post-1.2.0 adaptations: SplineToolbar on the
  shared ToolboxWindow, DragRow numbers, and the plan's registerEditProxy /
  editOverlays worries MEASURED as not applicable (every handle is scene-root, so a
  save taken mid-session carries none of them). **C1** procedural terrain: `noise.js`
  (value-noise fBm, NO transcendentals) + a `build` HOOK on GEOMETRY_PARAMS, which is
  the whole replication story — the existing geometry message (~240 bytes), the
  existing history kind, and userData riding toJSON + GLTF extras. **C3** the carve.
  **C4** shipped derived lap gates and then **the lap half was REMOVED from core** at
  the user's prompting: a "Road" menu on every spline served one game, and an
  installable module cannot import core anyway, so the race module owns that maths
  (code at 233c707). What core keeps is FLATTEN, a category with both directions —
  ground-to-spline and spline-to-ground — each choosing its partner by a viewport
  CLICK (the snapAnchorPicking shape, one Scene intercept for both).
  Suites: terrain-procedural (49), terrain-carve (45), spline-tool (57). Baseline
  **387/62** at every commit (release/next ratcheted its gate to 387 the same day);
  build green. Docs: `splines.md` (new) + a rewritten `terrain.md` in
  theprototype-docs — NO new flow nodes in this lane, which is why there are no new
  node pages. Four findings worth not re-deriving, all in the gotchas above: the
  meshgeo channel carries a triangle SOUP (an indexed terrain handed to it shatters,
  and every buffer-level check stayed green over the wreckage); `toJSON` always writes
  the vertex buffer, so a PARAMETRIC tile costs 116.5 KB zipped against a CARVED
  tile's 32.9 KB and the only few-KB route is to ship 220 bytes of seed and rebuild at
  load; a carve stamps faceEdited, so it locks the parametric rows on purpose; and a
  repeat carve is not idempotent but CONVERGENT (251 columns, then 152).
  OWED: the user's on-device VR pass on spline editing, the 21-C plan write-up (C1-C4
  as-built + the parked lap spec for C8), a "flatten into all terrains" pass for the
  Race ring, and the parametric-vs-carved decision for the Race template, which the
  measurement above answers but the user has not yet ruled on.
- Status (2026-08-19): **PER-CAMERA LOOKS — branch `feat/camera-looks` (lane
  `../theprototype-lane-post` @ port 5198) off release/next @1cbfeec, 3 commits, NOT
  pushed.** `b3de92e` keyed the post documents so a look can belong to a camera (see
  the `scenePost` entry); `8f93e49` added the **Set Look** node; `a9391fe` fixed it
  announcing itself as a missing module (the two-registry gotcha above). Suite
  `camera-looks` (41 checks: keyed documents, composition following the active camera,
  append/replace, undo keyed to its own document, a REAL .tpscene zip round trip, two
  peers, the node, and the two user reports as regression tests). **Baseline on this release/next is 386/62, NOT 391** — release.yml gates
  `-gt 387`. Roadmap 21 had already shipped several things this plan listed as future
  work: `postBackends.js`, `api.registerPostEffect`, `api.registerPostBackend`, the
  composer running in PLAY mode, and `viewportOverrides` gaining a `hud` key (the
  "add a key, not a concept" design used as intended). L6's only contact point is
  confirmed: `FLOW_FAMILY` is `['flow','flowcode','animation','uv','shader']`, so the
  post domain appends `'post'` plus a DockTabs entry. OWED: the user's feel pass, a
  decision on the Set Look design fork (see below), CLAUDE-adjacent docs-site pages,
  and a node that drives an effect PARAM per frame — which needs a live `applyParams`
  seam per kind first (the `applyLocal` shape), or the composer rebuilds 60x/s.
- Status (2026-08-18): **SCENE LOOK / POST-PROCESSING — branch `feat/scene-post-stack`
  (lane `../theprototype-lane-post` @ port 5198), 8 commits, release/next merged in
  CLEAN, baseline 391/62 at every commit, NOT PR'd.** Plan: cloud
  `plans/core/pending/scene-look-post-processing.md` (L1-L5 marked EXECUTED there).
  **L1** the stack core (see the `scenePost`/`postEffects` architecture entries) ·
  **L2** `scenepost`/`getscenepost` + sessions/.tpscene/autosave + the `'look'` history
  kind · **L3** Configure Scene ▸ Post-processing (`PostStack.svelte`, params from the
  registry SCHEMA, pointer reorder, the "Effects: N, passes: M" cost line) · **L4** AO's
  knobs exposed at last + the gate generalised + the tone-mapping finding (see the
  gotcha — the plan's double-grade premise was measurably FALSE) · **L5** 12 built-ins
  incl. the LUT on assetfile/getasset · then TWO user-reported rounds: the add control
  overflowing a narrow panel (now the shared ContextMenu with grouped submenus) and
  **the visibility model corrected — the look is DEFAULT-ON for everyone, with
  `viewportOverrides` as the one local opt-out**. Suites `scene-post` (94),
  `scene-post-ui` (45), `scene-post-effects` (46); the pixel readers are in helpers.cjs.
  **LEFT BEFORE THE PR: the user's visual/feel pass, and a decision on L8** (the
  `api.registerPostEffect` SDK seam + docs-site pages). **L6** (the Post DOMAIN in the
  shader editor) and **L7** (the scene default material) are BLOCKED on the shader lane
  landing and move to the follow-up plan, together with the user's per-CAMERA looks and
  Watch-adopts-look: cloud `plans/core/pending/post-camera-looks-and-shader-integration.md`.
  The two lanes conflict in exactly TWO files (`App.svelte` debugStores,
  `peerHandler` dispatch) — measured with `git merge-tree`; everything else auto-merges.
- Status (2026-08-19): **21-B PHYSICS PLAY — B1-B6 + A8 EXECUTED**, lane
  `../theprototype-lane-post` @ port 5202, branch `feat/21-physics-play` off
  release/next @803d040, 13 commits, NOT PR'd. Plan: cloud
  `plans/core/pending/21-b-physics-play.md`. Baseline **388/62** at every commit
  (roadmap 20 dropped it from 391 — re-measure on a pristine worktree, do not
  trust the number in an older plan). B1 scenePhysics v2 · B2 the throw-velocity
  leaf + the Euler/clamp fixes · B4 ground + out-of-bounds + the parameter
  shortlist + the Inspector's ONE Physics section · B3 play mode becomes INTERACT
  mode (`playInteract`/`playSettings`/PlayReticle, DEVX #13+#14) · B5 the
  `{type:'throw'}` message + the grab claim · B6 five core physics nodes
  (impulse/setvelocity/onrest/measure/joint) + `random` seed + `motor` side ·
  A8 the composer in Play mode. Then four user-reported rounds: the node cards
  said nothing about their sockets, the Object Selector had NO OUTPUT HANDLE (a
  200-phase gap — see the gotcha), a stopped simulation failed silently, and a
  peer-to-peer throw looked like 10 fps on the watching peer (`moveSmoothing`).
  Suites: scene-physics-state(30) · throw-velocity(24, mostly no browser) ·
  physics-ground-bounds(29) · play-interact(38) · throw-peer(20+, two peers) ·
  flow-physics-actions(26, two peers) · post-play-mode(15, pixel). Docs: five new
  node pages + random/motor/physics.md updated. B7 (spawner) and B8 (Towers) are
  NOT started — B8 executes in L6. **OWED: the user's feel pass** (carry weight,
  throw calibration, VR) and a decision on `play.interaction` defaulting to
  'grab' (it is inert unless a simulation runs — asserted) and on
  `damping.angular` defaulting to 0.05.
  **STANDING PRE-EXISTING REDS, A/B'd against base 803d040 and NOT from this
  work**: flow-physics-nodes, physics-discoverability, physics-kinematic (base
  fails one MORE), flow-customnode-io and dungeon-play (identical 16 passes then
  the same click timeout on both sides). collider-live is NOT one of them — it
  only fails on a stale dev server.
  **ONE UNEXPLAINED, reproducible**: a literal KEY PRESS in the seconds after a
  peer joins does not drive a physics action, while the trigger stamp is fresh,
  the graph keeps its nodes AND edges, the selector still names the object, the
  body is dynamic and unheld, a nodetrigger goes out, and a direct applyImpulse
  hops the same body. flow-physics-actions section 6 drives the trigger through
  `applyNodeTrigger` (the same entry point) and says so; the same key press works
  before the join and in every single-peer section. Deserves its own ticket.
- Status (2026-08-18, later): **SH6b CLOSED BY MEASUREMENT** — `shader-scene-default`
  (17 checks) covers the scene default at 24 objects and records why the planned
  compile-once-and-clone is NOT built: 0.73-0.88 ms per object, programs already deduped
  22 -> 23, per-object base colours already preserved by the per-object clone. The rest of
  SH6b (the reserved 'scene' key, `graphKeyFor`, `defaultTargetsFor`, own-graph precedence,
  delete-detaches-everything) was in place from SH1 and is now covered end to end.
  Branch `feat/shader-graph-spike` = 21 commits, baseline 391/62. What is left is NOT
  shader-graph work: the POST domain is layer 1 in `scene-look-post-processing.md`.
  OWED: the user's feel pass, then merge release/next in and PR.
- Status (2026-08-18): **SHADER GRAPHS — SH5/SH6/SH7 + the node MANUAL** (same lane,
  4 commits `7da4c2d`/`9c34e5b`/`1bf9e28`/+docs, plus a docs-repo commit `92ba71e`).
  The Texture node gained a portaled HOVER CARD (scaled preview, full name, dimensions,
  size, wrap, id) and its node-card name is clamped so a long filename cannot widen the
  node — 184 chars measures the same as 62. **SH5** Inspector integration + the guards.
  **SH6** `api.registerShaderBackend` with journal teardown + a registry-level fallback.
  **SH7** the `setuniform` flow node + the uniform names surfaced in the info pane.
  **DOCS**: a `doc` line per node feeding the info pane, the palette tooltip and the
  docs-site tables from ONE string, a generated `shader-nodes.md` reference grouped by
  palette group (deliberately NOT 46 stub pages — 26 are Math one-liners), a
  `shader-graph.md` guide, and `nodes/setuniform.md`. New suites: `shader-inspector`
  (23), `shader-module-flow` (28), `shader-node-docs` (15, no browser). Three guards
  proven by breaking the code (the vector-param branch reads 0 fields; a blanked doc
  line goes red). Baseline **391/62** at every commit. STILL OPEN: SH6b layer-2
  assignment, the post-domain (layer 1), and the user's feel pass, then the PR.
- Status (2026-08-17, later): **SHADER GRAPHS — the three OWED items EXECUTED** on the
  same lane/branch (3 commits: `f63c4b4` textures, `5f81925` taps, `aedcc94` catalog).
  (1) The Texture node LOADS a texture: `shaderTextures.js` resolves an Explorer content
  hash to a THREE.Texture with an assetShare pull + retry, and `ShaderTexturePicker`
  gives it a file input AND an Explorer drop target. (2) FOUR more taps -- normal (plus a
  Normal map node building a TBN from screen-space derivatives, since these meshes carry
  no tangents), opacity, ao, and VERTEX DISPLACEMENT, which needed a second compiler pass
  with stage-aware emitters. (3) 16 catalog entries (30 -> 46 defs): Split/Combine,
  Tiling & offset, Panner on the shared clock, 11 maths nodes, Gradient.
  FOUR pre-existing bugs fell out: the multi-output temp type, `uniformValue` giving a
  vec2 a 3-wide value, array params editing as TEXT (which broke the shipped Vector 2 /
  Vector 3 nodes), and 6 raw NUL bytes making `shaderCompile.js` binary to grep. Guards
  proven by breaking the code twice (the temp type reads `float t = texture2D(...)`; the
  vector param reads 0 number fields). Baseline **391/62** at every commit, build green,
  all five shader suites green. OWED: the user's own feel pass, then SH5 (Inspector
  integration) / SH6 (the module SDK seam) and the PR.
- Status (2026-08-17): **SHADER GRAPH EDITOR — SH0 through SH4 EXECUTED**, lane
  `../theprototype-lane-shader` @ port 5197, branch `feat/shader-graph-spike`, 9
  commits @be8cb0d off release/next @78e71d7 (merged in; the one conflict was
  App.svelte's debugStores, as `git merge-tree` predicted). NOT PR'd. Baseline
  **391/62** at every commit. Plan + as-built: cloud
  `plans/core/pending/shader-graph-editor.md`. SH0 spike (all four gates measured) ->
  the ShaderFrog array-varying vite patch -> **SH0.5, which flipped the backend
  choice on CORRECTNESS**: adding a light to a scene leaves ShaderFrog-driven objects
  byte-identically unchanged (it bakes three's light set into the source) while the
  inject backend responds, and it compiles ~1000x faster -> SH1 (catalog + compiler +
  documents) -> SH2 (replication + history + the shared clock) -> SH3 (+3b redesign:
  scope follows the SELECTION, flow-style node cards with category-tinted headers,
  typed sockets, wire removal, a searchable pane menu, both sidebars) -> SH4 (all
  four save paths, proven by removing the park and watching the injected material
  leak into the GLTF snapshot and the session toJSON). Suites: `shader-compile`(33,
  NO browser), `shader-graph`(26), `shader-sync`(20, three peers), `shader-editor`(33,
  real UI), `shader-persist`(19). **OWED, agreed with the user and NOT started**: the
  Texture node cannot load a texture (it shows the hash — needs Explorer-reference
  resolution + a real picker), four more Surface taps (normal / opacity / AO / vertex
  displacement — the last needs a VERTEX-stage injection and a second compiler pass),
  and the missing catalog nodes (Split/Combine, Tiling & offset, Panner, more maths,
  Gradient). Then SH5 (Inspector integration) and SH6 (the SDK seam).
- Status (2026-08-17, later): **v1.5.0 CYCLE — the R-line MERGED, two PRs open.**
  `release/next` @261c9ed carries #136/#137/#126/#138/#139 plus **#140 the R-line**:
  R1 position channels are RELATIVE (a movement replays from where the object is;
  clips already saved reinterpret, the user's call), R2 a screen-space hit proxy
  for objects with no size left, R3 `VR_FACE_CAP` 1000 -> **2500** from a real
  measurement (~5.4us/triangle/frame for a live grab, so 16ms buys ~3000), R4 the
  commit ceiling documented (500k verts = 66ms, one-shot), R5 the 256 MB undo
  budget validated (11.4 MB per ceiling-sized entry, ~22 of them).
  OPEN: **#141** the animation polish round — `tinyMarkers.js` (a dot to aim at,
  because the proxy alone was unfindable), play-backwards pauses on a second press,
  ONE **Emission** block (Strength + Color) replacing the duplicate
  Emissive/Glow pairs, a new channel poses immediately, the onion-skin
  coincident-ghost fix, and the properties-panel poke REMOVED as unworkable.
  New suites: `animation-relative-motion`, `pick-tiny-objects`, `animation-loop-pause`,
  `animation-look-channels`, `edit-overlay-gaps`, `mesh-budget`, `selection-extras`.
  Release plan + CHANGELOG draft: cloud `plans/core/pending/1.5.0-release-prep.md`.
  PENDING plans from this round: `animation-relative-and-136-followups.md` (done),
  `duplicate-parity-and-material-sharing.md` (duplicate must carry clips + object
  flows; shared materials WAIT for the shader lane, because every material change
  is broadcast per OBJECT and sharing needs a material identity on the wire),
  `inspector-live-values.md`.
  KNOWN ENVIRONMENT RED: `animation-markers` fails on a saturated box for the base
  as well as any branch (3/3 on base, 1/3 on the branch) — re-run rested before a
  release. AND A STANDING CLUSTER, all proven pre-existing by A/B on a reverted
  tree: `prefabs`, `mesh-edit-materials` and `uv-materials` all die on
  `locator.click: Timeout` inside their own flows on clean release/next. Three
  suites with one symptom is probably ONE cause — investigate them together, and
  do not bisect a diff into them.
- Status (2026-08-17): **v1.4.0 RELEASED + four follow-up PRs.** `main` @2d68fdb
  (tag `v1.4.0`, CHANGELOG "Move it"), release workflow green, cloud deployed at
  `CORE_REF=v1.4.0` (version.json 1.4.0 on both hosts), docs site deployed with the
  new animation/snapping pages + the 4 animation node pages. It shipped 17-E
  animation, the UV transform tools, roadmap 18, 19-B snapping, 19-A, the
  mesh-toolbox UX fixes and the pivot gizmo. MERGED after it: **#136 mesh size
  ceilings** (`meshBudget.js` — commit 1.5M floats / live PREVIEW 45k / a 256 MB
  undo byte budget; the wire measurement that killed the chunking plan lives in
  that file), **#137 selection extras** (Ctrl+A over top-level objects, standing
  down inside a mesh session; a configurable double-click whose default STAYS
  "Open properties"; isolate HIDES rather than fades because fading writes to
  SHARED materials; the shortcut registry gained a `when` predicate checked BEFORE
  preventDefault) and the dependabot minor/patch group (**#126**, baseline
  re-measured at 391/62 with svelte-check 4.7.5). OPEN: **#138** the four save
  paths that still leaked the edit wireframe (prefab save/clone/instantiate, VR
  sleeve capture, viewer Share, GLTF import) and **#139** the animation fixes —
  the clamped-channel dead tracks, the glow that lit nothing, the loop-pause fold
  and the playhead the tick deleted, plus the Inspector Glow block (Strength +
  Colour) that never existed. New suites: `mesh-budget`, `selection-extras`,
  `edit-overlay-gaps`, `animation-look-channels`, `animation-loop-pause`.
  The KNOWN PRE-EXISTING RED noted here (`prefabs` + its cluster) is CLEARED — see
  the 2026-08-17 PR #142 entry below; the A/B that "proved" it was invalid.
  OWED: the user's repro for "the animation frame resets" (the autosave
  park/unpark ritual was measured INNOCENT), a decision on RELATIVE position
  channels, and the `vrFaceCap` measurement that would finish the #136 story.
- Status (2026-08-17, before the 1.5.0 tag): **PR #141 MERGED (animation polish) and
  PR #142 OPEN — every standing e2e red cleared, and NONE of them was a code
  defect.** The `prefabs`/`mesh-edit-materials`/`uv-materials` "cluster" was a stale
  long-lived dev server: those suites contain no `locator.click` of their own (their
  only clicks come from `h.connect`), and all three are green on a fresh server — the
  earlier A/B ran both sides against the same lying server. `h.connect` self-diagnoses
  now instead of surfacing a bare 30s timeout. The other four were all ONE shape: a
  fixed `waitForTimeout` racing something async — `animation-markers` (the playhead
  tracks wall-clock to the millisecond; the PULSE reaches its Counter a flow tick
  later, so a 1.5s marker lands at ~1.59s against a 1600ms read), `explorer` (a
  per-file import landing at ~1.2s/~2.0s against a 1200ms sleep, PLUS a dock section
  asserting the contract 5651aaa replaced, PLUS a reload racing `persistIndex`'s
  un-awaited write), `view-mode` (a dynamic import ~1.2s cold vs a 600ms settle) and
  `ui-fixes-15lmno` (looking for `input[type=number]` after 16-Q3 made every number
  box a DragRow, which is `type="text"` on purpose). Each now waits on the THING —
  playhead, stored record, item count — with a premise check pinning the window; the
  wrap guard was re-proven by removing the branch. Also found: `explorer` had been
  dying two thirds through, so its last third had not run in a long time. Baseline
  **391/62**, build green. Full method notes in the e2e skill's flakes section.
  DEFERRED to the next release by the user: scale-0 selection, duplicate carrying
  clips + object flows, material sharing (cloud `pending/1.5.0-loose-ends.md`).
- Status (2026-08-16): **19-A READY TO PR — P0–P5b + P7a + P7b COMMITTED (12 commits,
  branch `feat/mesh-tool-interaction`, NOT pushed); P6 and P7c are PARKED by the user
  and execute later as their own branches.** Hashes: P0 `bf6f2df` · P1 `8b0352f` ·
  P2 `e259d6b` (THE ADJUST ENGINE) · docs `a1c9f88` · P3 `0cc844e` · P4 `95df8b0` ·
  P5a `7179a6f` (Opus) · P5b `d224cc2` · docs `497ef8e`/`cfff1c8` · P7a `5da6fe8`
  (Opus) · P7b `7edcbed`. Baseline **391/62 at EVERY commit**; build green; 28 files,
  +7195/-487. As-built table + the parked specs: cloud
  `plans/core/pending/19-a-mesh-tool-interaction.md` §9 (§4 keeps P6's spec, §8 P7c's).
  P7a = bridge **invert faces** (negate the wall dir AFTER the shell-test guess) +
  face-bevel **negative profile** (the concave quarter circle is the same arc with the
  sin/cos roles SWAPPED; every schedule column telescopes to 1, so total reach is
  bit-identical across profiles — that invariance is what makes the sign safe).
  P7b = the two edge-move bugs + three interaction items: the edge overlay is drawn
  from the grab's own transformed ORIGINAL endpoints while a grab is live and the
  selected keys are REMAPPED through the grab at commit (welded keys are
  position-quantized, so moving an edge changes its key — that single fact caused
  both reports); loop-cut Along/Across with BOTH rings captured at begin; the wheel
  resizes the proportional radius mid-drag with weights recaptured against drag-START
  positions (suppression is TWO-SIDED: stopPropagation from the window-CAPTURE
  listener kills the OrbitControls canvas dolly, and trackpadNav early-outs on
  `proportionalWheelActive()` because two listeners on the SAME node cannot stop each
  other); vertex-slide clamp toggle + landing marker; and the ring BILLBOARDS to the
  camera via `onBeforeRender` (a normal-oriented circle vanishes edge-on).
  PARKED, nothing started: **P6** (connect, dissolve verts, fill hole, edge slide,
  solidify, separate-to-object — the batch's ONLY replication surface) and **P7c**
  (vertex-bevel segments + THE MITERED CORNER at valence>=4, whose crack history is
  the gate). WRAP still owed: merge origin/release/next INTO the branch (19-B merged
  there @921be45 — `git merge-tree` says exactly ONE conflict, App.svelte's debugStores
  lines), full sweep, push, PR. EXECUTION MODEL that worked: subagents implement (Opus
  = spec-tight, Fable = operator-layer), the ORCHESTRATOR reviews every diff
  first-hand, re-runs svelte-check + the affected suites itself, and commits with
  EXPLICIT paths (a `git add -A` once swept a curl artifact named `-w` into a commit).
  Subagents get: fresh-5174 restart + curl-grep-a-new-symbol before the final battery,
  PEER_CONFIG on every two-peer run, DO-NOT-COMMIT, and "your final text IS the
  report" (one parked itself waiting on a detached run the harness could not track).
  Session-limit kills leave work ON DISK — resume the same agent with the tree state
  spelled out. P5b's load-bearing find: `beginFaceGrab` skips the weld-stitch
  neighbour capture when EVERY grabbed tri has a coincident twin outside the set (a
  freshly-duplicated patch) — position-welding otherwise makes a duplicate immovable
  off its source.
- Status (2026-08-15, superseded by the entry above): **ROADMAP #19-A IN FLIGHT — the mesh tool APPLY-AND-ADJUST model.**
  Branch `feat/mesh-tool-interaction` off release/next @608e852; plans in the cloud repo
  (`plans/core/roadmap-19-tool-interaction-snapping.md` + `pending/19-a/-b`); 19-B
  (advanced snapping) runs in a PARALLEL user session on a worktree lane — Scene.svelte
  belongs to 19-B in that split. Committed so far: **P0** `bf6f2df` (DragRow
  onscrubstart/onscrubend; meshToolParams into debugStores; componentsOfTris exported;
  faceSelectionInfo gains `pieces` + component-keyed loops = bridge's REAL precondition;
  history `retractEntry`) · **P1** `8b0352f` (pure cores bevelFacesCore/bevelEdgesCore/
  bevelVerticesCore/loopCutCore/bridgeFacesCore + the proven-but-unused subdivideLevels;
  wrappers byte-equivalent; quadRingKeysIn/quadCornersIn de-session-ized with shims) ·
  **P2** `e259d6b` (THE ADJUST ENGINE in faceEdit.js: beginOpAdjust/reapplyOpAdjust/
  settleOpAdjust/cancelOpAdjust/endOpAdjust + opAdjustState — ops apply on click when
  preconditions hold, the pane becomes a live "Adjusting" panel, ✕ reverts via
  retractEntry; ONE history entry recorded AT APPLY, `entry.after` MUTATED IN PLACE on
  settle; identity guard on installedGeometry drops the adjust under undo/remote swaps;
  interruptions REVERT a deferred VR adjust first (no entry yet = stranded geometry
  otherwise); VR beginFaceAdjust/adjustFaceGesture/commitFaceAdjust are consumers;
  #mesh-undo/#mesh-redo header buttons; mesh-toolbox-redesign's "click does not commit"
  contract DELIBERATELY FLIPPED; new mesh-adjust suite, 26 checks incl. two-peer settle
  parity). P3 (params: bevel WORLD-units fix + in/out direction + faces profile, extrude
  individual, inset depth, loopcut position, bridge twist, subdivide levels, and the
  edge/vertex bevel apply-on-click carry-over with its suite flips) was IN FLIGHT at the
  pause. Remaining after P3: P4 proportional ring + edge/face falloff, P5 safe new ops,
  P6 risky new ops (separate-to-object = replication, LAST). Execution model this
  roadmap: implementation by subagents (Opus for spec-tight mechanical phases, Fable for
  operator-layer), orchestrator reviews diffs first-hand, re-runs the gates and commits.
  Baseline 391/62 held through P0-P2.
- Status (2026-08-14): **ROADMAP #18 EXECUTED — settings polish, window sizing, Edit Mesh
  toolbox redesign.** 7 commits on two stacked branches off release/next (not PR'd):
  `feat/roadmap18-settings-windows` = **18-A** `37370be` (auto-restore-on-load pref,
  default OFF, restoring straight away and REPORTING it in a sticky toast — its own id,
  since Toasts' mirror owns 'restore-session'; `restoreSnapshot` split into
  `applyRestore` + two callers; new LOCAL `viewPrefs.js` for the wireframe / selection-
  outline / edit-overlay colours, the edit one keeping 'auto' so the luminance pick
  stays the default) + **18-B** `81fa20a` (see the window-sizing gotcha — one clamp rule
  in `windowSize.js` across dragWindow and the five hand-rolled resizers, dblclick-grip
  reset, and the toolbox height bound that made `toolbox-window` green again: it was RED
  on release/next because the grip sat off-screen). `feat/mesh-toolbox-redesign` stacks
  C1 `b66e315` (tabs + shell primitives + ToolboxSection) · C2 `3e39a55` (contextual
  Tool options, whole-mesh work in collapsible sections available in EVERY element mode,
  Bevel/Loop cut as select-then-Apply) · C3 `246cb95` (bottom sheet ≤640px, in the shell
  so Sculpt inherits it) · C4 `cc675db` (duotone icons — the user reviewed a rendered
  5-theme sheet before this commit) · C5 `0b7359c` (**TOOLS vs OPERATIONS** in faces —
  armed tools vs selection actions, the Blender toolbar/menu split — **Bridge gained a
  `cuts` parameter**, and DragRow replaced the last bare number inputs). Baseline held
  **391/62** throughout. New suites `settings-autorestore-colors` (32),
  `window-size-clamp` (30), `mesh-toolbox-redesign` (71); 16 mesh suites + sculpt/uv/
  camera-pip/number-fields re-verified. Two method notes worth keeping: RENDERING the
  icon sheet is what exposed two glyph collisions that reading the code did not, and the
  bridge-cuts check had to measure WALLS not the triangle delta (the op deletes the caps
  too, so a clean 3x looked like 4→20). Pre-existing reds proven by A/B and NOT from this
  work: `view-mode`'s shadow catcher (a DEV-ONLY ~1.2s dynamic-import latency —
  `applyEnvironment` itself runs in 0ms), `ui-fixes-15lmno`'s two Roughness checks,
  `mesh-fixes-round2`'s real-mouse face-click premise.
- Status (2026-08-11, fifth drop): **knife RUBBER BAND + the P12 wasm question ANSWERED —
  PRs #120 + #121 MERGED @ca9e4ba.** The knife draws a dashed DOM band between its two clicks
  (the cut is a screen line, so there is no 3D line to draw), and Escape drops a PENDING cut
  before it drops the session. That needed the answer to travel on the EVENT
  (`defaultPrevented`): there are TWO Escape handlers (faceEdit's window listener and the
  toolbox's) and a one-shot store flag was consumed by whichever ran first, so the other tore
  the session down anyway. **P12**: a module can load WASM by carrying the .wasm in its own zip
  — `userModules` already exposes packaged files as blob URLs via `api.assetUrl` and the app
  sets no CSP, so `WebAssembly.instantiateStreaming(fetch(blobUrl))` works with no network and
  nothing to allow-list (proven with a 41-byte hand-built module). The seam is
  `api.registerUnwrapBackend(key, label, run)`: same registry as the built-in projections,
  keys namespaced `mod-<id>-<key>`, backends may be ASYNC (unwrap/unwrapObject/the editor all
  await now — otherwise a Promise gets committed as a result). Suites `mesh-knife` (26),
  `uv-unwrap-module` (12). What remains of P12 is module-repo work only: package a real xatlas
  build and map its API onto `run(faces, options)`. Baseline 391/62.
- Status (2026-08-11, fourth drop): **M9b KNIFE + M7 SYMMETRIZE — PRs #117 + #118 MERGED
  @f271abc. The mesh roadmap tool list is COMPLETE** (M4 edge gizmo, M5 bevel for
  faces/edges/vertices, M7 symmetrize, M8 proportional, M9 knife + vertex slide). KNIFE: two
  clicks define a SCREEN line and every triangle it crosses splits; crossings are computed
  ONCE PER WELDED EDGE (intersecting each triangle's own PLANE cracks every crease) and the
  screen parameter is converted to the 3D one with the view-space depth (a cut aimed at a
  known midpoint from an oblique camera lands on it to 0.0000). SYMMETRIZE: a ONE-SHOT mirror
  rather than the live session mode the plan sketched, because the live model has to hook the
  commit path and several of its call sites are RESTORE paths that must not mirror — a way to
  corrupt UNDO. Straddling triangles are CLIPPED against the plane with each crossing pinned
  exactly onto it, and the mirrored half carries the MIRROR of each source face. New suites
  `mesh-knife` (15), `mesh-symmetrize` (16). REMAINING in the batch: P12 xatlas, a knife
  preview + polyline, live symmetry, and edge bevel's mitered corner. Baseline 391/62.
- Status (2026-08-11, third drop): **BEVEL in all three modes + M8 proportional —
  PRs #114 + #115 MERGED to release/next @78fb25e.** The edge bevel that was dropped for
  cracking the mesh works now, because the VERTEX bevel needed the same CORNER SURGERY and
  that is where it got solved: per LOGICAL FACE, whose ordered boundary names the two REAL
  edges at the corner (a diagonal never appears in a boundary), with offsets keyed by EDGE
  so the two faces sharing one land on the SAME point. `bevelVertices`/`bevelSelectedVerts`
  cuts any number of selected corners and authors each cap as ONE n-gon face; `bevelEdges`
  adds the chamfer strip and REFUSES an endpoint with 4+ faces (that needs a miter).
  Options are shared across modes: width (clamped per edge to 0.45 of its length),
  segments, and `profile` as the in/out control. `commitMeshGeoTriple` exists because the
  positions-only commit dropped groups and uvs on any count-changing op. **M8 proportional**
  editing landed too (smoothstep falloff, weights from the DRAG START, absolute writes so a
  slow drag cannot drift, one meshgeo undo). Also fixed from a report: a FACE or EDGE
  selection died on any trip through Vertices (only `setFaceSubmode` restored it, and it
  returns early when the submode already matches). New suites `mesh-vertex-bevel` (24),
  `mesh-edge-bevel` (18), `mesh-proportional` (15). REMAINING: M9b knife, M7 mirror,
  P12 xatlas. Baseline 391/62.
- Status (2026-08-11): **MESH PRO TOOLS started — core PR #112 (draft), M4 + M5 in.**
  Branch `feat/mesh-pro-tools` off release/next, lane `../theprototype-lane-topo` @5194.
  **M4 completion = the EDGE GIZMO**: edges could be selected/looped/ringed/dissolved but
  never dragged. An edge move turned out to be the DEGENERATE case of a face grab —
  `beginFaceGrab` accepts a target naming VERTEX KEYS instead of triangle indices, and
  with no triangles in the set every corner on those keys rides the weld-neighbour path
  that already makes face grabs stretch instead of tear, so undo/replication/topology
  carry-over came for free (`edgeGrabTarget`, X along the edge and Z out of the surface;
  re-seated from `withSelectionHistory`, the one place every edge-selection change passes
  through). Suite `mesh-edge-gizmo` (19). **M5 BEVEL is FACE-scoped, and that is a
  MEASUREMENT**: an edge bevel must delete the edge's vertices and hand the NEIGHBOURING
  faces two vertices in their place, so folding only the two faces touching the edge
  leaves the third face at each corner on the old vertex — a bevelled box came out with
  12 non-manifold edges, so that pass was dropped rather than shipped. `bevelFaces` builds
  the chamfer from the EXISTING pure ops (`insetFace` + the WELDED `moveFaceAlongNormal`),
  which is why it stays watertight, with a stepped round at segments > 1. Suite
  `mesh-bevel` (22), whose watertightness check is the guard that caught the crack.
  REMAINING: M9 knife + vertex slide, M7 mirror (note: the "post-process every commit"
  model must hook at the OPERATOR boundary, not in applyGeometrySnapshot — several of its
  ~13 call sites are RESTORE paths that must not mirror), M8 proportional, and P12 xatlas
  (dependency survey in the cloud plan: the open question is how a self-contained module
  loads wasm, not which library). Baseline 391/62.
- Status (2026-08-11): **MESH TOPOLOGY IS STORED DATA — core PR #111** (branch
  `feat/mesh-topology`, lane `../theprototype-lane-topo` @5194, three commits P9/P10/P11).
  The derived-topology dead end is closed: a face partition lives on
  `geometry.userData.__topo`, operators author it, and `pairQuads` is now only the
  fallback for a mesh nobody has edited. mesh-loop-hardening section 3b flipped from
  RECORDING the limitation (0/8 wall quads survive a 4-degree rotate, loop select
  declines) to asserting it is gone (8/8 paired, 12 triangles walked) while keeping the
  twist MEASUREMENT that proves derivation could not have done it. Dissolve now stores
  its fan as ONE n-gon — the first real n-gon in the app — and the structure wireframe
  hides face-internal edges from the same partition. Suite `topo-channel` (66 checks:
  validation, CSR pack/unpack incl. a view into a larger buffer, sender-stored == wire,
  undo/redo, toJSON round-trip, A7 drops, two-peer delivery + an old-peer message, and
  in-test DERIVED COUNTERFACTUALS so no guard can pass vacuously). Baseline **391/62**.
  Two findings worth remembering, both now in the gotchas: the LIVE PREVIEW swaps
  geometry every frame so topology must survive the preview to survive the commit (the
  reason a rotated band still lost its quads after the commit path already carried
  them), and a flat-grid subdivide check CANNOT prove authoring because derivation
  agrees there — the guard needs a non-planar quad (4 authored sub-quads vs 1 derived).
- Status (2026-08-11): **UV EDITOR shipped across five PRs; UV4 unblocked.** #106
  (UV1 dock tab + UV map + vertex drag w/ shift multi-select + box/lasso, UV2
  slot-aware textures, UV3 painting) · #107 (real models: `uvViewable` vs
  `uvEditable` split + `UV_WIRE_LIMIT`, paint seeds from the live texture) · #108
  (two user-reported bugs: the face GRAB stripped `mi`/`uv` via `Array.map` so the
  grabbed face collapsed to texel (0,0) while every AGGREGATE uv check stayed green —
  an earlier investigation wrongly called it a visual artifact; and painting a GLB
  re-mapped its texture three ways at once, see the sampler-state gotcha) · #109
  (**UV4**: a `materials` message carrying the slot array AND geometry.groups
  together, `addMaterialSlot`/`assignTrisToSlot`, multi-material meshes routed via
  toJSON on BOTH the wire and autosave, `switchMaterialType` no longer collapsing an
  array). Suites: `uv-editor`/`uv-materials`/`uv-paint`/`uv-target`/`uv-dense`/
  `uv-live-faces`/`uv-texture-params`/`uv-slots`/`uv-slots-persist`/`mesh-grab-uv`/
  `object-sync` — the last two are this repo's FIRST coverage of the gizmo-grab uv
  path and of the late-joiner object sync. Baseline held **391/62** throughout.
  Method note worth keeping: two fixes were decided by a test rather than by
  reasoning (the flipY direction had two confident opposite answers; the "empty scene
  on late join" turned out to be an earlier probe SUPPRESSING delivery, so a planned
  send-channel rewrite was dropped as aimed at a non-bug). As-built + what remains:
  cloud `plans/core/pending/uv-editor.md`.
- Status (2026-08-10): **MESH HARDENING — branch `feat/mesh-hardening`** (off
  release/next @372af29, lane ../theprototype-lane-c @5182, 4 commits + docs),
  from user reports on the merged M0-M6 tools. (1) `setFaceSubmode` + the
  submode guard in `refreshFaceOverlay` + a gizmo that refuses to seat in edges
  (the stale face tint AND a live gizmo rode into edge mode); op commits clear
  their picks BEFORE `applyGeometrySnapshot` and clear `faceEditHoverTri` too
  ("loop cut selects random triangles"); `loopAxis` resets per session. (2) NEW
  `'selection'` history kind — picks are undoable INSIDE a session, never
  broadcast, filtered out by the 15-F seal, and the LIMIT trim evicts them
  before any geometry entry. (3) Display: the object outline is suppressed
  while editing (`meshEditOutline`, default off — it is a postprocessing pass,
  so nothing in-scene can beat it) and the edit wireframe draws QUADS
  (`meshEditTriWire` = "Show triangulation"). (4) Loop cut takes its ring from
  the SELECTION and leaves the new band selected; subdivide is quad-aware (2x2)
  so the quad graph survives it; `faceLoopRing` stops at a non-manifold edge.
  New suites mesh-selection-undo(23)/mesh-edit-display(9)/mesh-loop-hardening(22);
  27-suite mesh+undo battery green; baseline 391/62 (unchanged from base).
  **NEXT WORKSTREAM (user-approved, ahead of M4 gizmo/M5/M9): stored face
  topology as a HALF-EDGE structure** — cloud plans/core/pending/
  mesh-topology-halfedge.md, with the measurement that justifies it (a 4-degree
  rotate twists a quad's triangles ~9 degrees apart, indistinguishable from a
  real crease in a soup, so a rotated band leaves the derived topology).
- Status (2026-08-10): **17-A MODULE PLATFORM SHIPPED — core PR #101** (branch
  feat/module-platform, lane ../theprototype-lane-flow @5186, 13 commits; plan +
  as-built: cloud plans/core/pending/17-a-module-platform.md). **A1** SDK gaps
  from the modules repo's DEVX-REQUESTS.md (api.haptic per-hand, isVR, vrHand,
  fireObjectClick, possess camera:'first' + possessModes probe; DEVX #8 fix —
  onInput subscribed via import().then() and DROPPED KEYS for seconds after
  install). **A2** dev-mode live reload: a per-module teardown JOURNAL +
  deactivateModule, a Dev URL row (Reload / ~2s Auto-poll), evaluate-the-new-
  entry-FIRST so a broken body keeps the old version running; install/update/
  disable/remove all act live. **A3** the Browse gallery off the modules repo's
  index.json (moduleGallery.js, PACKS_BASE pattern, quiet offline state).
  **MODULE MOVE**: dungeon/piano/avatar/essentials/car left core for
  theprototype-app/modules — core keeps hello (canonical example), button
  (custom Svelte node UI), pong (still reads globalCamera/userdata) and
  vrsleeve. That needed the world api (see the SDK section) and proved
  `userData.play` is a PUBLIC contract: the module publishes it, core's
  dungeonPlay.js/DungeonMinimap/PointerLockControls consume it. Install feedback
  moved INLINE under the field (progress / what landed / why it failed); the
  User tab carries an install COUNT and reveals the newest card; the tab bar is
  sticky. **Two PRE-EXISTING play-mode bugs fixed on the way** (threlte
  read-only context stores — see the gotcha). New suites: module-gallery,
  module-sdk-world, modules-discoverability; car-module + essentials deleted,
  piano-pong → pong. svelte-check **391/62** (417 on base). OWED: user's manual
  check of first-person mouseLook + VR haptics/vrHand (Pointer Lock and headsets
  are not testable headlessly); dungeon/dungeon-play stop at a THIRD peer on
  this box (setupPage waitForFunction, pre-existing environment limit).
- Status (2026-08-10): **mesh-editing roadmap M0-M4 + M6 EXECUTED** (plan: cloud
  `plans/core/pending/mesh-editing-roadmap.md`, which also carries the M5 bevel design
  notes). Lane `../theprototype-lane-c` @ **port 5182**. Three stacked PRs off
  `release/next`: **#92** 15-G convert-to-mesh + quad granularity + the three mesh-edit
  defects it surfaced (multi-material meshes rendering NOTHING after an edit; wall
  winding from a union centroid; bridge ignoring the selection) → **#102** M0 toolbox
  windows (ToolboxWindow/ToolIcon, dragWindow `axis:'x'`) → **#103** M1 UV preservation,
  M2 loop select/grow/shrink/all/invert/linked, M3 loop cut, M4 edge sub-mode, M6
  recalc-normals/merge-by-distance/smooth-flat, plus a round-2 fix commit from real-use
  reports (extrude wall UVs, closed-region guard, quad diagonals unpickable, dissolve
  that really removes an edge, two-edge loop completion, per-mode selection memory,
  movable keys cheat sheet). Suites added: convert-to-mesh, mesh-edit-materials,
  mesh-multishell-ops, mesh-quad-select, toolbox-window, mesh-uv-preserve,
  mesh-loop-select, mesh-loop-cut, mesh-cleanup, mesh-edge-mode, mesh-fixes-round2.
  Baseline **419/62** held throughout. Then TWO fix rounds from real use: `dbbfc69`
  (extrude wall UVs, closed-region guard, quad diagonals unpickable, dissolve that
  really removes an edge, two-edge loop completion, per-mode selection memory, movable
  keys cheat sheet) and `4f5a804` (Move as the default op, selection vs hover overlays,
  session Cancel, Ctrl+A/I in all three modes, 1/2/3 element-mode keys, sectioned cheat
  sheet, LOOP split from RING, bridge pairing hardened). REMAINING: M5 bevel, M9 knife +
  vertex slide, **the M4 edge GIZMO** (edges select but cannot be dragged — deferred
  deliberately), M7 mirror, M8 proportional, and the deferred stored-face-topology item.
  Two reports ("loop selects everything", "invert selects everything") were CORRECT
  logic reported through a bad UI — six near-identical icon buttons — which is why
  selection commands are words now; check the UI before the algorithm when a report says
  "selects everything". Equally: every red in those rounds was a wrong TEST premise, not
  a wrong fix — re-derive what the code should do before changing it.
- Status (2026-08-06, release): **1.2.0 SHIPPED** — PR #88 (`release/next` → `main`)
  merged, `npm version minor` → tag `v1.2.0` → release.yml, cloud redeployed with
  `CORE_REF=v1.2.0` (now PINNED in the cloud repo's gitignored `.env.deploy`). Eight
  verification commits landed on top of the assembled branch, all from user reports on
  real hardware; the ones worth remembering as TRAPS are in the gotchas above:
  unlayered global CSS beating every Tailwind utility (a duplicate `.hidden` in
  `styles/chat.css` killed every `group-hover/*:flex` reveal app-wide), flowbite 1.x
  Dropdowns being TOP-LAYER popovers (no z-index can sit over one; the profile circle
  now lives INSIDE the panel), floating-ui drifting under a mobile viewport (pin the
  axis that is fixed chrome geometry), `position: absolute` floating windows growing the
  document and dragging the fixed chrome, long-press menus needing press-and-click
  backdrops, and `isMobile: true` being the ONLY way to reproduce phone-only layout bugs
  headlessly. Baseline held **419/62** throughout. Owed on-device checks: VR pins/sleeve
  feel, PWA install, live vLLM smoke.
- Status (2026-08-05, release): **`release/next` ASSEMBLED for 1.2.0** — PRs #86 →
  #85 → #84 (which auto-closed #82, stacked on it), #83, #81 and #87 (15-H notes)
  all merged, so the branch now carries roadmaps #15 + #16, colliders v2 + edit-mesh
  pro, the AI flow/physics tools, the VR sleeve and all four deps migrations. Three
  verification commits sit on top: the DERIVED-store shift-select fix, the
  gizmo-granularity + Object-granularity fix with the mobile-AO default, and the
  1.2.0 CHANGELOG + a foldable What's New (one `<details>` per release, newest open).
  Baseline **419/62** = the release.yml gate. `SESSION_FORMAT`/`MODULE_FORMAT` are
  still `1`, so 1.2.0 is a MINOR. Remaining ritual: merge to `main`,
  `npm version minor`, `git push origin main --follow-tags`, then redeploy the cloud
  with `CORE_REF=v1.2.0`. Do NOT rename `release/next` — the version lives in
  `npm version` on main, not in the branch name.
- Status (2026-08-05): **15-H scene notes v2/v3 COMPLETE** — branch
  `feat/roadmap15-h-notes-v2` (lane `../theprototype-lane-notes` @ port 5187,
  branched off `fix/roadmap16-menus-cameras`), 5 commits. (1) v2 model + anchored
  view/edit popover + drawer label groups w/ ‹ › traversal + pins toggle. (2)
  follow-ups: two-pass VR pins, per-note shapes, `authorKey` identity, the
  persistence fixes (annotations now mark the autosave DIRTY — the real "notes
  disappear on reload" cause — scene-root anchors re-key by name, orphan prune gets
  a 3s grace) + the grid look-at section-snap fix. (3) markers v3: SCREEN-SPACE
  badges with leader lines, ONE raycast occlusion verdict per marker with 8cm slack
  (occluded = dim fill + dashed leader, number stays readable), screen-space
  clustering, hover tooltip, selected ring, near-camera fade; in-scene meshes became
  the VR path only. (4) H11: saved camera FRAMING (`camera` on the note) that
  opening flies to, plus per-viewer follow SESSIONS that outlive the card (sticky
  indicator toast, Esc, `cameraClaim` handover). (5) follow-on-open switch,
  `noteDoubleClickToOpen` (single click / drawer arrows only FLY; dblclick opens) +
  `visitedNote`, and the Esc order (first stops following, second closes the card).
  Suite `notes-v2` = 90 checks incl. a PROVEN frame-lag guard; baseline 419/62 held
  throughout. Plan + as-built notes: cloud `plans/core/pending/15-h-notes-v2.md`.
  Backlog spinoff: a camera follow/look-at NODE for roadmap-16 camera OBJECTS.
- Status (2026-08-02): **Roadmap #15 in flight — A+J → PR #81, B+C → PR #82,
  second drop K/L/M/N/O + toast-system rework → PR #84 (stacked on #82), docs
  batch I → theprototype-docs.** Shipped in #84: properties-panel PIN +
  double-click/context-menu "Properties" (plain click only selects now), info
  toast kind + unified toast stack + spectator mode banner, sticky
  share-or-stash (no more 14s auto-share), progress-toast lifecycle fix,
  GitHub stars (Welcome + cloud profile — cloud repo carries its own copy),
  PWA manifest/icons/no-cache SW, outline-follows-the-selection-SET (K).
  Baseline 419/62. Plan + parked designs: cloud repo
  plans/core/roadmap-15-editmesh-notes-polish.md (mesh lane D→E→F, G, H notes
  v2 still pending there). Lane: ../theprototype-lane-ui @ port 5186 (5176 is
  shadowed by a stale [::1] server — the port-shadow trap; ALWAYS curl a source
  file and grep your new symbol before trusting a lane server).
- Status (2026-08-04, drop 3): **#16 Q5 on the SAME PR #86** — the reported
  "gizmo drags also rotate the camera" bug fixed AT THE ROOT (nothing ever
  disabled OrbitControls during a gizmo drag; threlte's TransformControls does it
  against its own context slot, which a camera preview leaves stale — Scene's
  `dragging-changed` hook now suppresses through `activeOrbit`, and the preview's
  controls are disposed). Proven by an A/B real-mouse drag on the real gizmo arrow
  (0.21 rotation before, 0.00000 after, object moves the same 1.04 either way).
  Plus: menu placement contract (cursor-anchored, shift-up, scroll only past the
  window, sticky top + bounded + resizable while searching) · grid 'camera' follow
  via threlte's own followCamera (smooth pans; only look-at snaps) · deep links
  offset by the sticky header + a `data-anchor` for SAVED VIEWS · snap steps
  quantized and printed through one formatter · PiP left-drag on the title bar,
  gizmo hidden for the inset draw, parked clear of the HUD. New suite
  gizmo-orbit-leak(9); 419/62 held.
- Status (2026-08-04, drop 2): **#16 follow-ups on the SAME PR #86** — [fix] camera
  Control (no view jump: OrbitControls is seated behind the camera and the pose
  re-synced from the marker, because its constructor already ran one update(); no
  more orbit-controls leak: the preview owns `previewOrbit`, a derived `activeOrbit`
  drives Scene's suppression + navigation) · [feat] menu (per-level cursor memory,
  STICKY search mode, one-time side decision so a growing list keeps the anchor,
  revealFilter rows excluded from their own results) · [feat] panel DEEP LINKS
  (`openSceneSection` opens+expands+scrolls instead of toggling shut) + grid follow
  Off/Look-at/Camera + Scale 0.25 and custom snap steps in the menu + themed physics
  checkboxes + Add opens properties · [feat] ONE numeric field (DragRow everywhere)
  · [feat] camera PiP window + Capture row. New suites camera-preview-control(9)/
  panel-deeplinks(16)/number-fields(13)/camera-pip(18); 419/62 held.
- Status (2026-08-04): **Roadmap #16 (menus, grid & scene cameras) EXECUTED →
  core PR #86** (branch fix/roadmap16-menus-cameras, six commits, STACKED on #85 →
  #84 → #82; retarget to release/next as they land; plan + as-built notes in the
  cloud repo plans/core/roadmap-16-menus-grid-cameras.md). P6 deselect broadcasts
  `unlock` (peers kept objects locked forever) + "Selected ▸" gates on the SET · P1
  menu filter hidden-until-typing + ↑/↓ navigation + Enter-opens-submenu · P2 the
  node editor's private search box retired onto the shared filter · P3 Configure
  Scene ▸ Grid + Snapping with a `checked` item style replacing `●` · P4 unlimited
  NAMED camera bookmarks (lens included) + a Camera section (orbit feel, framing) ·
  P5 scene CAMERA OBJECTS (frustum viz, true-swap preview, WASD Control writing back
  as one undo, framing guide, Capture, replicated preview presence). New suites
  deselect-unlock/grid-snapping/camera-bookmarks/camera-objects; 419/62 held.
  REMAINING from #15: mesh lane D→E→F, G (convert to mesh), H (notes v2).
- Status (2026-08-01): **VR sleeve palette (K1+K2) MERGED to release/next (PR #75)**
  — plan: cloud repo plans/core/done/k-vr-sleeve-palette.md (as-built notes there).
  One commit: `$lib/vrSleeve.js` + the `vrsleeve` core-module shell + the generic
  module-VR hook registries in vrControls (nav suppressor / panel-group provider /
  trigger start-end-swallow / grip-drop interceptor / frame hook — Scene.svelte
  dispatches select events through them) + `vrSleeveEnabled` gate (Settings ▸ VR +
  `settings:sleeve` VR panel row, default OFF). Suite: vr-sleeve (29 headless checks
  w/ synthetic controller poses — structure, gating, ghost→create one-undo round trip
  w/ grid/surface snap, suppression/swallow predicates, K2 capture/persist/spawn/
  clear/cap). Lane: ../theprototype-lane-aiphys @5178. REMAINING: on-device feel
  (strip offsets on the forearm — constants at the top of vrSleeve.js) = user check.
  **AI assistant v3 flow+physics tools: PR #76 OPEN against release/next** (same
  lane; plan: plans/core/done/ai-flow-physics-tools.md). The assistant creates
  BEHAVIOR now: `create_flow_nodes`/`update_flow_nodes` always available (curated
  node-type enum + alias map, editor-identical node/edge construction incl. the
  handle-qualified edge-id format, ONE 'flownodes' history entry per call; the
  implicit-owner rule makes one-node-zero-edges the normal case), and
  `set_physics`/`create_joints`/`control_simulation` + the physics node FAMILY
  (mass/bounciness/friction/angularvelocity/motor/collider/onimpact/onenter/onexit/
  velocity) gated by a per-provider **physicsTools checkbox** (Settings ▸ AI, docs
  link). `setPhysicsFor(uuid, patch)` in physics.js = the shared physics write path
  (props history + objectParameters + collider-viz poke + CL-A A2 live mid-sim
  rebuild) used by Inspector/quick-action/AI alike. summarizeScene carries per-object
  `physics` + compact `flow` (12-node cap) + top-level `sceneFlow`/`joints`;
  repairToolCall gained the 5 names + invention aliases (add_behavior,
  start_simulation w/ action fill-in) + physics-only-updates → set_physics inference.
  Sim start/stop deliberately records NO history — undoing an AI batch never stops a
  running sim. Suite: ai-flow-physics (38 checks, scripted moving-spider scenario).
  Docs-repo page ai/local-models.md (qwen3_xml-not-hermes vLLM guidance) already on
  the docs branch. release/next merged INTO the branch (Inspector setPhysics conflict
  resolved by absorbing physicsShapeChanged into setPhysicsFor); post-merge 438/62
  held + ai/collider/joints suites green. REMAINING: live vLLM smoke = user check.
- Status (2026-08-01): **Colliders v2 + Edit Mesh Pro MERGED to release/next (PR
  #74)** — plan: cloud repo plans/core/pending/colliders-v2-editmesh-pro.md (marked
  EXECUTED). Five commits: **CL-A** colliders core (colliderSpec.js one source of
  truth, LIVE mid-sim collider rebuild, sensors + enter/exit dispatch, material
  presets, freeze axes, scene-gravity `scenephysics` singleton, collider viz,
  compound custom collider edit session on a scene-root proxy) - **CL-B** edit mesh
  pro (inset gizmo-gating fix, face-mode wireframe + Wire toggle, Face/Triangle/Shell
  granularity, subdivide/flip/weld/bridge ops, MeshEditPopup rebuilt as a FLOATING
  dragWindow toolbar with shortcuts) - **mesh sculpt** (the terrain brush generalized
  to ANY mesh: normal-direction displacement, xyz weld, floating SculptToolbar) -
  **CL-C** physics nodes (collider override incl. object-source hull + live rebuild,
  onenter/onexit, velocity with a LOCAL speed feed) - a [fix] for the PRE-EXISTING
  scene-inspector crash (fogColor bind:hex undefined under svelte 5.56). New suites:
  collider-viz/collider-live/collider-custom/mesh-ops/mesh-sculpt/
  flow-physics-collider. svelte-check baseline DROPPED to **438/62** (release.yml
  gate updated to match). Lane: ../theprototype-lane-editmesh @5183. REMAINING:
  theprototype-docs site pages (physics.md sensors/materials/freeze/gravity/viz +
  colliders.md + node pages), VR on-device feel check (user).
- Status (2026-07-28): **v1.0.0 RELEASED** (PR #56 merge-commit → `npm version 1.0.0`
  → tag-triggered release.yml → github.com/theprototype-app/core/releases/tag/v1.0.0;
  cloud deployed w/ `CORE_REF=v1.0.0`). The release batch shipped: **RP** packs
  off-bundle (github.com/theprototype-app/packs @v1 via jsDelivr — default/
  cube_diorama/khronos-upstream-index/audio-essentials 23 CC0 sounds; bundled
  starter in static/library; zip packs get an in-view Install card + their own
  library folder; installed shadows default row) · **RV V2-V8** (About version +
  setPluginInfo/compatibleHooks fail-closed gate, peer app-version warn once/session,
  SESSION_FORMAT/MODULE_FORMAT confirm gates + ConfirmModal, release.yml +
  RELEASING.md, V8 static/version.json poll → one reload toast/session) · deps
  safe-bump (svelte 5.56.8/kit 2.70/vite 5.4.21/playwright 1.62 — frozen majors
  have planned migrations, see Deps policy) · fixes (Import button, whats-new
  footer + welcome-on-start badge, sculpt-gizmo suppression + toolbar toggle,
  Shift+A opt-in default OFF, keyed toast each). svelte-check baseline **476/62**.
  KNOWN pre-existing e2e failures in the localhost env (identical pre/post deps
  bump): drag-drop-simulation cluster (explorer-drop/explorer/packs-drop) +
  user-modules, open-core-m1 (1 check), dock-sidebar-inset, layout, node-search,
  panels, script-nodes + a few two-peer timing suites. NEXT: deps migrations
  post-1.0 (cloud plans/core/pending/deps-migrations-post-1.0.md, Part A first).
- Status (2026-07-26): **Mobile/responsive UI polish — branch
  `fix/ui-polish-connect-settings` (off main, NOT PR'd yet).** A large ad-hoc pass, not a
  numbered roadmap batch. Landmarks: **Connect docking** — the centred pill MEASURES
  whether it would overlap the corner chrome (logo left / peers+profile right) and, when
  it would, snaps to a full-width top bar ("docked"); publishes `--connect-bottom` (bar
  height) + a `.connect-docked` root class + `connectDocked`/`connectBarHeight` stores;
  Rooms button hides when docked; the open drawer lifts above the chrome; the logo +
  top-right chrome drop below the docked bar. **Role pill** CSS was trapped inside a
  `@media(max-width:640)` block (unstyled at normal widths — the screenshot bug); moved
  out + the role menu is PORTALED to `<body>` (peers-list overflow clipped it).
  **Settings** = a `SettingRow` component: aligned 3-column grid **name | control |
  description** on wide (grid `order`/explicit column so the DOM order stays control-first
  for the mobile stack), centred stack on narrow, multi-input rows split per line. A
  SHARED `.tp-modal-*` treatment (ui.css) gives Settings/Sessions/Modules full-screen on
  narrow (fill BELOW Connect via `--connect-bottom`, header title padded 62px to clear the
  logo, SINGLE flowbite-body scroller — the old inner `modal-content` overflow was the
  double-scrollbar). **Bottom sheets**: scene notes (`NotesDrawer`) + object/mesh/scene
  properties (`Inspector`) become bottom sheets on `≤640` (slide UP, top drag-handle to
  resize, `max-height` keeps the top below Connect+chrome, bg extends behind the Controls
  HUD with content padded above it); ONE sheet open at a time (mutual close); as SIDE
  drawers they cover the top-right chrome ONLY when `.connect-docked` (else stay below the
  profile). **Floating windows** may be shoved partly off-screen (a grabbable strip stays)
  and snap fully on when reopened (dragWindow IntersectionObserver reveal + object-list
  dragMe); clamp below the Connect pill; `body,html { overflow:hidden }` stops an
  off-the-RIGHT window growing the document (left never did). **Docked Flow/Explorer**
  content insets above the Controls only on FOLDED screens (`--dock-inset` = full
  `--controls-inset` at `≤500`, else 0; Flow gated on `paletteOpen` via a bound prop).
  **Logo click** now closes any open modal AND opens the menu in one step (deferred past
  the modal's `restorePanels` with `tick()` so the menu no longer flickers). **Cardboard
  crash** — `@threlte/xr`'s controller/hand disconnect+connect handlers do
  `stores[handedness].set(...)` unguarded; a gaze/Cardboard handedness misses the
  {left,right,none} keys → `Cannot read properties of undefined (reading 'set')` aborts
  the XR teardown (dark-blue viewport, re-entry locked). Fixed by the `guardThrelteXr`
  Vite transform plugin (vite.config.ts) guarding all four `handedness` sites at load
  time + `optimizeDeps.exclude:['@threlte/xr']` (serve as source) + Outline.svelte
  rendering directly through the XR cameras (the composer can't target the XR
  framebuffer → `glBlitFramebuffer` / dark viewport). Also: Modules Core/User = real tabs,
  notifications panel pinned on narrow, CharacterModal/ThemedSelect dropdown alignment,
  ContextMenu raised above the toast tier, `mobileUndockAllowed` setting. svelte-check
  held **485/72** throughout.
- Status (2026-07-25): **Roadmap #14 continuing — open-core cloud MATURED.** cloudApi
  now **v2.2**: capability gate w/ `ALWAYS_ALLOWED` floor, autoaccept dial-back +
  roster broadcast (fixes join-stuck), `rolesInfo` bridge + `setRolesInfo`,
  `sessionHost()`, `captureThumbnail(maxW)`. NEW `objectPermissions.js` (viewer
  __localOnly objects, gizmo/creation gates, LocalObjects.svelte list) — INERT without
  a roles plugin. Connect UX redesign: one PINNABLE tabbed drawer (Info/Rooms/Toasts)
  flush under a stable-width pill; `.tp-toast` cards; per-peer role dropdown in Users.
  Cloud plugin (`theprototype-app/cloud`): PocketBase self-hosted at
  `pb.theprototype.app`, roles.js/rooms.js/account.js. svelte-check core **485/72**
  (new baseline — hold it).
- Status (2026-07-24): **Roadmap #14 (Connect UX + open-core cloud) IN FLIGHT.**
  MERGED to core main: #38 M1 open-core seams, #39 docs-migration pointers (plans →
  private cloud repo, SDK docs → public site), #40 **CN** (Connect 3-state pill +
  ConnectInfoDrawer chevron/slide + `sessionHost`/`leaveSession`/cancel + invite
  `~srv`). OPEN: core **PR #41 PM** (cloudApi v2 mountProfile/mountConnectDrawer/
  connectToPeer + `requestConnect` + Users dropdown restructure keeping the 1.5rem
  corner). Cloud repo (`theprototype-app/cloud`): #1-#4 merged (login/roles/deploy/
  docs), **PR #5 = PM-cloud + SUB + RM** (login → profile dropdown; feature-updates
  opt-in + `/privacy`; **rooms** — PocketBase `rooms`, opt-in listing, Browse +
  host-settings drawer, auto-accept-viewers). PocketBase = orange-room.pockethost.io
  (GitHub+Google OAuth confirmed working). PROD at **theprototype.pages.dev** (Cloudflare
  Pages; `npm run deploy` in the cloud repo, guide in its README). USER must add in PB
  admin: `rooms` collection + `users.featureUpdates`/`featureUpdatesConsentAt`.
  svelte-check core 495/76. NEXT: RM-2 room thumbnails; rooms-access-control
  (password/knock, plan written).
  --- Earlier — Status (2026-07-22): **Batch H (flow v2) MERGED to main = PR #36** — TRUE
  per-object graph documents (H1), object-flows-as-scene-nodes w/ Flow Input/Output
  declared sockets (H5), api.registerNodeDefs (H2), Key Press trigger node (H3), plus
  user-driven follow-ups: scope-follows-the-selectedObjects-SET deselect fix, the
  autosave uuid-preservation fix (pre-existing: GLTF restore re-uuid'd objects and
  orphaned annotations too), Object Flow card labeled stretching sockets +
  dblclick-opens-flow, FlowIONode column layout + type-aware fallbacks (type change
  resets fallback), gray any-type flow-output sockets, wired params render the LIVE
  incoming value instead of their slider (flowValues lookup — free), single-connection
  value inputs w/ replace-on-connect (effect/event inputs keep multi fan-in), and
  self-embed blocked in the Object Flow picker (cycles can't hang — 1-frame latency +
  path guards — but a self-feedback card is confusing). **PR #37 MERGED**:
  api.pointerRay. **190 untangle SHIPPED as-built** in theprototype-app/modules
  (plan → done/190, deps rewritten: no synth API needed — modules use WebAudio
  directly; the grab hook became pointerRay); verified via a scratch playwright
  test-flight ALL 8 PASS incl. REAL manager zip install (Modules ▸ User tab ▸
  `#install-module-zip` + setInputFiles) and real mouse pick/carry/drop. Suites:
  flow-object-graphs(20)/flow-object-embed(14)/flow-input-moddefs(7)/
  autosave-object-flows(6)/sdk-pointer-ray(4). svelte-check now **499/77** (new
  baseline — hold it). PRs OPEN (user checking): #33 I UI-fixes, #34 D VR-fix-pack.
  REMAINING in this lane: H4 car-as-nodes (after #33/#34 land, VR lane continues
  F → K). path-node's patrol-drift e2e failure is a PRE-EXISTING machine-saturation
  flake (reproduces on main).
  --- Earlier — Status (2026-07-21): **Roadmap #13 IN FLIGHT** — plan docs/plan/
  roadmap-13-rooms-graphs-polish.md. MERGED to main: #28 (roadmaps 10+11 AI),
  #29 (roadmap 12), #30 A UI-chrome, #31 B viewport/camera (default FOV 40, N8AO
  HiDPI ghost fix, grid fade scales), #32 E notification center (notifications/
  notificationsUnread/notificationCenterOpen stores + NotificationCenter.svelte,
  toast z-split: approvals ABOVE modals in .toasts-critical, info below at
  --z-toast-low) + notes drawer (notesDrawerOpen + NotesDrawer.svelte), #35 C
  physics/car (C1 listPhysicsObjects Inspector list, C2 angularvelocity/motor nodes
  + applyTorqueImpulse + LIVE mid-sim re-apply, C3 car play-gate + chase cam via
  possess startFollowCam + world-aligned-hull joint fix). PRs OPEN (user checking):
  #33 I UI-fixes, #34 D VR-fix-pack. J SHIPPED (self-hosted peerjs box: discovery +
  SQLite /stats). L done (docs repo). NEXT: batch H (flow v2 TRUE per-object graphs
  + H5 object-flows-as-scene-nodes, pending/flow-v2-object-graphs.md) in
  ../theprototype-lane-flow @5177; VR lane continues F (AI cockpit) → K (sleeve);
  M (open-core hooks) AFTER H (both touch the peerHandler dispatch).
  --- Earlier — Status (2026-07-20): **Roadmap #12 "playground & polish" SHIPPED — ALL 19 phases**
  on `feature/playground-polish` (off ai-scene-assistant; NOT merged). Opus set (11):
  V-1 shadows-by-default + catcher, V-3 palette (kills 0x00ff00) + look tune, T-1
  Add▸Terrain, U-2 multi-select menu (groupSelection one-undo, multi prefab/delete,
  desktop Ungroup), U-1 ping v2 (uuid object-highlight + radial Ping), R-2 VR
  snap-angle unify + live labels, R-1 VR beam+reticle+hover shell, M-2 audio-pack
  install + sound rolloff, M-1 sceneMusic singleton, V-2 N8AO + viewModes, U-3 toast
  dedupe/cap + settings search. Fable set (8): P-A physics rework (post-tick hook,
  kinematic flow bodies, accumulator, deviation holds, hulls, Inspector Physics,
  SimControls), K-C SDK inputRuntime + claims + api.physics, P-B joints
  (weld/hinge/motors + menu + sessions), K-D possess + avatar module, K-E essentials
  (6 interactables), R-3 hand models (capsule style + GLB identity), T-2 terrain
  sculpt (weld columns + smooth normals + SculptToolbar), K-F drivable car
  (click-claim + drive-op forwarding; ~14m in e2e). THREE deep pre-existing bugs
  fixed: joiner-cannot-send-to-host (adopted inbound conn), meshgeo big-array
  binarypack stack overflow (raw-bytes wire format), Explorer thumbnail hang blocking
  shared bytes. svelte-check ended **501/77** (new baseline — hold it). Plan:
  docs/plan/roadmap-12-playground-polish.md (per-phase hashes). Backlog'd: articulated
  hand retargeting, steered knuckles, VR sculpt, joint-clone-on-duplicate.
  --- Earlier — Status (2026-07-18): **Roadmap #9 SHIPPED** (release runway). B2 VR: 120Hz
  (session.updateTargetFrameRate off supportedFrameRates on session start; vrTargetHz
  setting) + hands↔controllers switch fix (shouldSendHands forces a send on rep-flip —
  the `!moved && !hasJoints` gate ate the switch-back) + cuboid peer hands
  (handBoneSegments; peerHandStyle LOCAL pref) + pinch-hold radial opener. B3 **.tpscene**
  = the session .zip promoted to a first-class Scene format (exportSessionZip gains
  {assets,packs,flow}; Sidebar Files = [GLTF | Scene | ⚙cog], JSON demoted behind the
  cog; fileHandler load/save). B4 **flow stage 1**: NODES.md audit (fixed edge-id
  divergence — ids now include handles; PATH-based cycle guard; event→effect drag;
  distance/proximity accept vector3 literals) + typed socket COLORS (Socket.svelte wraps
  Handle, paints flowSockets.typeColor) + ⓘ/⚙ panel tabs (ⓘ = selected node params, ⚙ =
  graph + node name/NOTE) + adjustable params (slider min/max, switcher items list +
  index output, number step) + custom-node input sockets w/ deterministic
  pruneCustomNodeEdges + new nodes maprange/select. B6 docs → theprototype-docs (MkDocs,
  local). **B1 (Opus)**: packs-view .zip drop (non-zip rejected), GLTF export
  selection-only + warning. **UI/mobile (Opus)**: z-tiers reworked (see gotcha), mobile
  "+" HUD + canvas long-press open the viewport menu (viewportMenuOpener), shared object
  menu (objectMenu.js buildObjectMenuItems used by Controls + ViewportMenu "Selected"
  submenu), Controls reflow, left-dock insets past the sidebar, top-bar responsive,
  context menus now cap+scroll vertically w/ per-submenu flip, Flow window clamps to
  viewport, node palette add-on-tap. **B5 network stress SKIPPED** (pending/). svelte-check
  502/77. Plans: docs/plan/roadmap-9-release-runway.md (+ pending/opus-b1, pending/b5).
  --- Earlier — Status (2026-07-15): **Roadmap #7 SHIPPED** (order N1→N3→N4→N6→N5): N1 notes-anchor
  fix (Threlte `oncreate` passes the ref DIRECTLY — `({ref})` captured undefined so NO
  annotation pin was ever positioned; fixed capture + owner-from-both-stores; same bug
  in PingMarkers), N3 per-peer network-quality dot (networkQuality.js, LOCAL getStats
  RTT+relay, median; Users popover + VR stats), N4 Explorer 3D model preview
  (enable3dPreview toggle; ModelPreview canvas inline + ModelPreviewWindow popup w/
  tris/verts), N6 packs off-bundle + Explorer UI (packs.js normalizes libraryList
  defaults + manifest.json .zip imports; LOCAL library; PACKS.md format; PACKS_BASE
  awaits real GitHub URLs), N5 articulated peer hands (read joints from threlte
  `useHand` spaces by handedness, broadcast wrist-local; box fallback — on-device hand
  capture still flaky, user debugging). N2 node-palette DROPPED. svelte-check ~501/77.
  Plan: docs/plan/roadmap-7-vr-explorer-net.md. --- Earlier: batches 1-61 SHIPPED
  (roadmaps #2/#3/#4 done); roadmap #5 —
  batch 63 (191/192/193) + 194+210 (controller handedness) + 195 (world-grab presence) +
  196 (noVR inset) + 203 (sidebar) + 197/198 (Explorer window v-next: WindowShell chrome).
  **Roadmap #6 (211-220) ALL SHIPPED**: 211 VR peer approve/deny (VRPeerApprove follower +
  peerApproval.js store-only to dodge a peerHandler import cycle), 212 face polygon-select +
  multiselect (faceEdit granularity/multi + opTargetFace synth; VR menu + desktop popup),
  213 VR mesh-edit undo (audit-only + regression test — already correct), 214 VR Tools radial
  submenu (Select/BoxSelect/Draw) + 3D box-select marquee (vrToolMode + selectObjectsInBox +
  scene-root visual), 215 VR objects-panel expandable groups (flattenPanelRows), 216 VR group
  Ungroup in Edit radial, 217-220 Explorer/editor polish. **Remaining: 199 Packs + 207-209
  (.tpscene/.tpmodule) POSTPONED (docs/plan/pending/).** Deferred → docs/plan/pending/: flow
  revamp (199-202/204-205), physics (206), module test-flight (189/190), Explorer tree v3
  (140-142). svelte-check baseline 502 errors / 77 warnings (hold it). Forks in quiz.md;
  per-phase plans in docs/plan/done/.

## Module SDK (implemented — extend, don't fork)

**WHERE THE API LIVES (34 R4 A1): `src/lib/sdk/`.** `sdk/index.js`'s `SDK_TABLE` assembles a
module's `register(api)` object from one file per namespace/method group (nodes, scene, player,
net, ui, input, physics, feel, world, sound, view, flow, viewer, game, storage, behavior,
quality, peerVars, possess, core, backends, audio, post, hud); each slice is
`sdkX(ctx) => ({...members})` over the per-module context (`sdk/context.js`: moduleId/name,
`onDispose`, the shared bits). A NEW namespace is a NEW FILE plus ONE table row — never another
block in a shared file. Shared state: `sdk/registries.js` (the registries the host consumes, the
teardown journal), `sdk/refs.js` (the primed dynamic-import refs as live `export let`s — assign
them only there). `moduleSDK.js` keeps the lifecycle (init/deactivate/enable) + peer plumbing and
re-exports every name, so importers never change. Slices merge by property DESCRIPTOR (a getter
such as `possessModes` must stay live).

`src/modules/<id>/module.js` default-exports `{id, name, version, description,
register(api)}`. **#17-A world api** (modules build shared content without reaching
into app internals): `create(cmd, {at})` -> Promise<uuid[]> (the replicated
`/create`), `moveObject(uuid, {pos,rot,scale})`, `physics.set(uuid, patch)`
(setPhysicsFor), `physics.createJoint(kind, a, b, axis, motor)`,
`physics.running()`, `isPlaying()`, `peerIds()`, `fireObjectClick(uuid)`
(replicated nodetrigger) — plus DELIBERATELY LOCAL `flyTo(pos, lookAt)`,
`playSound(sound, pos)`, `followCam(uuid)`/`stopFollowCam()` (a peer's module
must never move your camera) and VR `isVR()`, `vrHand('left'|'right')`,
`haptic(intensity, ms, hand?)`, `possess(uuid, {camera:'first', eyeHeight,
mouseLook})` + the `possessModes` capability probe. All reached via PRIMED
dynamic imports (addObjects/joints/objectActions/pingAudio alongside inputRuntime/
physics/possess/vrControls) — a static edge closes a cycle into history.
**35 — FIVE CORE GAME MODULES** `src/modules/{escape,marble,minigolf,skyrun,targettoss}` (the Towers pattern: core
modules, dormant without their scene's marker; templates `scripts/templates/<slug>.cjs`); moving platforms carry the
walker through the `charController.addWalkCarry` seam.

**34 R7 — `api.loadModel(url, opts)`** (sdk/models.js → `modelLoader.js`) returns a handle (MODULES.md);
`gltfLoader.js` is THE loader (never `new GLTFLoader()` elsewhere); lodGroup `addLodRoot/removeLodRoot` draws a
`userData.lod` block outside objectsGroup; `packLodGroupFor(url, rowKey)`; teardown `releaseModelsOf(moduleId)`.

**Every `register*` must record its disposal** in the same edit — **34 R6 (contract T2):
ONE lifecycle registry** (`sdk/lifecycle.js`, keyed by module id): a slice journals through
`ctx.onDispose(undo, kind, {key?})` (returns `release()`; a `key` makes a re-registration
REPLACE its entry) or `ctx.owned(kind, off)` (an `off` that also drops the entry), and
`unloadModule(id)` (33's `deactivateModule`) replays it newest-first — core AND user modules
unload/reload live. Async registrations journal SYNCHRONOUSLY (a disposer recorded inside an
`import().then` lands in the NEXT journal when an unload comes first). Every member declares
`sdkX.surface = {member: 'registers'|'action'|'content'|'read'|'value'}`, and a `registers`
member needs a fixture in `tests/fixtures/sdkLifecycleFixtures.js` (vitest `moduleLifecycle`
fails otherwise; e2e `module-lifecycle` runs the browser-only ones + the 3x leak test).
`api.onUnload/timers/listen/own` (`sdk/own.js`); installed (zip/URL) modules get bare timers
and window/document listeners tracked by `sdk/moduleScope.js` (a line-1 prologue + stack
attribution, adopted at registration); core subsystems acting for a module use
`trackModuleResource(moduleId, kind, undo)`.
api surface: registerNodeGroup (+custom components), registerEffect
(base-managed per-frame), registerPrimitive (replicated `/create`), registerClickHandler
(desktop+VR), registerInteractiveGroup (scene-root click targets), registerFrameTask,
send/onMessage (namespaced `{type:'module', moduleId}`), registerStateSync (late-joiner
handshake), registerMenu (manager card buttons), registerVRMenuEntry,
scene/objectsGroup/peerId/toast/now/THREE/assetUrl/selectedUuid. #12 additions:
**input** — registerBindings (lists in Settings ▸ Shortcuts), input() per-frame
snapshot {codes, axes, vrButtons}, onInput down/up events, claimInput/releaseInput
('keys'|'locomotion' pause the host's own consumers); **physics** —
api.physics.{isInitiator, applyImpulse, setJointMotor, joints()} (mutations are
INITIATOR-ONLY: forward inputs via api.send and let the stepping peer apply — the car
module is the worked recipe, pong's paddle pattern); **possess/releasePossess**
(tank-controls drive + follow camera; possessing = selecting). #13 additions:
**registerNodeDefs(defs)** (H2) — ship CODE-EDITABLE nodes: each {key, name, params,
code} lands in the replicated customNodeDefs store as `mod-<moduleId>-<key>`
(NodeDesigner-editable; seeding is ABSENT-ONLY so user edits survive reloads);
**pointerRay()** (190/PR#37) — a world-space THREE.Raycaster for wherever the user
points (desktop mouse NDC / VR pointer hand via vrControls.pointerHandRay,
handedness-resolved; FRESH instance per call; null before the first pointer event);
the drag recipe = click to pick → follow pointerRay() in a frame task → click to
drop. **21-A additions** (DEVX #9 + #12, and the module UI surface):
`registerValueNode(type, fn, {vtype, inputs})` — a node that OUTPUTS a value, so
module state can drive core nodes (a score into HUD Text, a level into Map Range). `fn`
MUST be a pure function of (data, time, {id, graphId}), the script-node rule: values
are never sent, every peer evaluates the node itself, and reading unreplicated local
state desyncs every downstream consumer with NO error anywhere;
`fireNodeTrigger(type, match?)` — pulse your own EVENT nodes, REPLICATED like
`fireObjectClick`, so call it on ONE peer or a Counter counts it once per peer;
`registerEffect` gained an ADDITIVE 5th arg `{id, graphId}` (a four-parameter effect is
byte-unchanged) and an optional `{inputs}` — DECLARE your node's typed named inputs or
every handle reads as `'number'`, which refuses an Object Selector wire and renders no
target socket at all; `registerToolbox({id, title, mount, playMode?, shortcut?})` — a
real UI surface over ToolboxWindow (see the moduleToolboxes entry). `NodeParam.kind`
also gained `'text'`, which writes on COMMIT (change/blur) and never on `input`,
because a node edit replicates the WHOLE node.
**R3a additions — THE GAME SEAMS** (roadmap 21-G round 3; collectibles v3 is a MODULE,
so core's job is seams plus the 17-A extraction ritual): `api.game.{roundCutoff,
roundUnderway, playActive, getVar, setVar}` (the round reads perRound content gates on
+ the shared game variable); `api.peerVars.{setMine, mine, all}` (peer-owned rows, ONE
writer per row BY CONSTRUCTION — this api only ever writes YOUR row, which is what makes
per-player counting immune to the shared-add race); `fireNodeTrigger(type, match,
{replicate:false})` (the per-player LOCAL pulse, stated by the CALLER because a module
spells its scope its own way and `replicatesPulse` only knows `perPlayer`);
`api.playerPosition()` (the viewer camera as [x,y,z] — a touch trigger's self-proximity
read, no sim involved); `api.selectObject`/`selectedUuids` (the SET, never the sticky
primary); `api.flow.{nodes, edges, nodeValue, triggerStamp, setNodeData, addNodes}` —
graph reads are DETERMINISTIC because the graph is replicated (treat them as replicated
state, the value-node rule), `nodeValue` is how a module reads a CORE Latch's
round-aware state instead of reimplementing it, and `addNodes` is the recipe path
verbatim (nodecreate/edgecreate per item + ONE `flownodes` undo entry + canonical
handle-qualified edge ids); `api.hud.registerDebugLine(fn)` + `registerAction(entry)`
(the debug pill's line and a hudActions catalog entry, both held in the
`moduleHudKinds` LEAF because hudActions reaches the history family and moduleSDK may
not import it — moduleSDK writes the leaf, hudActions reads it, the moduleToolboxes
rule). **THE ONE THAT MAKES THE REST WORK**: module effect AND value ctx now carry
`trigger: {stamp, age} | null` — the node's OWN trigger-log entry ALREADY folded
through the round rules in CORE (`moduleTriggerInfo`/`freshStamp`), so a module stamps
`perRound` on its node data and never does round arithmetic; `whilePlaying` likewise
generalised from the Visibility node to ANY effect node, so a module that hides an
object inherits the restore-loop hand-back (manual visibility wins outside play) rather
than reimplementing the 21-F2 fix wrong. FRAMEWORK STAYS, MECHANICS LEAVE — that is the
line, and it is the industry's (Unreal ships GameMode/GameState/PlayerState in the
engine and pickups in the marketplace): a Game-category node stays core if it is SHELL
(state, round, time, variables, per-player rows) and becomes a module if it encodes a
MECHANIC's shape. `collectcount` was the one node in that group that knew a content
shape, and it is gone.
A module KIND that must agree across peers derives from the replicated object
NAME, never locally-set userData (essentials + car). User modules (zip/URL via the
manager) must be self-contained — no imports; guide in `MODULES.md` + the public
docs site (module-sdk.md / module-package.md).
OPTIONAL/community modules live in the separate `theprototype-app/modules` monorepo
(local: `C:\Users\white\.code\AlexZ005\theprototype.app-modules`; one folder per
module + zip recipe; `flow-toolkit` = registerNodeDefs reference, `untangle` = the
190 game test-flight: seed-deterministic solvable puzzles, pointerRay drag, throttled
drag previews + authoritative move, LOCKSTEP win/level advance with NO win message —
same positions → same result on every peer). Script nodes run arbitrary replicated
code deterministically (pure function of object/base/data/time) — never stream
outputs.

**R29 additions (S1-S3 + the health/waves and dungeon lanes' findings):** `api.flow.nodes(type?)`
snapshots carry `x`/`y` and `api.flow.freeRegion({w?,h?,graphId?})` answers where a built block
lands (`{x,y,w,h}`, the `flowLayout` leaf — the same rule `hudActions.addBinding` uses);
`api.flow.onChange(fn)` / `api.game.onChange(fn)` / `api.peerVars.onChange(fn)` return `off()`,
fire ONE call per frame (`coalesce` leaf), are torn down with the module, and `flow` also fires
on a node firing — a manager listens instead of polling (the collectible module keeps a 1.14
fallback, feature-detected). `api.flow.setNodeData(id, patch)` is ONE undo step attributed to
the module (`flownodes` op:'data', before-values cloned; items may carry their own `graphId`)
and `api.flow.setNodesData([{id, patch}])` is ONE step across graphs (returns the count written;
the wire stays one `nodedata` per node; undo replays in REVERSE). Ruled and measured: no batched
wire type (nothing carries multi-node data and undo correctness was the ask — 60 nodes = 4.8 ms
sync, 60 messages, all delivered); `api.spawn` still does NOT exist (a module authors core's
`spawn` node through `addNodes` and pulses it — proven). Inter-module seam pattern (Dungeon
Kit -> Dungeon Realms): share the SCENE — `userData.play` (data) plus a function record
(`userData.kit`: generate/showFloor/clear/setMarkers/setGrounded) on the Kit's persistent
scene-root group, never serialized, no new SDK surface; a rule module renders what it plays
with in its OWN group and the generator publishes no markers itself. DEVX filed by 29:
#23 `api.teleportPlayer` (a play-mode respawn cannot move the rig; `flyTo` moves the editor
camera) / play-mode menus as module DOM, #24 a live trigger count (`nodeValue` is ~6 Hz),
#25 two clocks on the api.

**R30 additions (1.17.0):** `api.registerClickHandler(fn, {modes})` — `modes` ⊆
`['edit','interact','play']`, ABSENT = `['interact','play']`: a game piece is quiet in Edit (an
Edit click selects it) and an editor TOOL passes `{modes:['edit']}`; every module in the modules
repo declares it since 30-mod-audit. VR's trigger has no editor mode and still offers every
handler (DEVX #33). `api.registerListedGroup(name, {label, icon?})` names a scene-root group's row
in the object list's Module content section (groups registered as interactive/system are listed
anyway, humanised; listing does NOT make a group pickable — register it as interactive for that,
DEVX #34). `api.storage.get(key, fallback)` / `set(key, value) → bool` / `remove(key)` /
`keys()` / `clear()` / `bytes()` — JSON under `tp:mod:<moduleId>:<key>`, 256 KB per module,
LOCAL, never replicated; feature-detect it, and a 1.16 fallback writes the SAME key through
localStorage (untangle's progress does). `api.pointerRay()` is the crosshair ray in play under a
pointer lock and the cursor's ray in a free-cursor game; a board/puzzle/instrument module asks for
the free cursor by publishing `userData.play.cursor = 'free'` on its scene-root group. `api.editorMode()`
→ 'edit' | 'interact' (LOCAL, read-only; DEVX #35, added by the 30 integrate): a module whose
own pointer listeners run outside core's click routing (untangle's window-capture drag) stands
down while it reads 'edit' and nothing is playing, so an Edit click selects its content.

**R30b additions (1.17.0, the Quest round):** `api.setSpawn([x, y, z], yaw, {teleport?})` (y = the
FEET, yaw = three's rotation.y, a CHECKPOINT unless `teleport`; a module's overrides the scene's
`play.spawn`) + `api.respawnPlayer()`; `api.playSound(name, pos?)` knows 20 procedural names
(click pop whoosh success fail hit kick shoot laser explosion coin levelup goal whistle cheer step
ring sparkle hurt portal; an unknown name is a no-op); `api.music.play(preset, {volume?})` /
`stop()` / `current()` / `presets()` (arcade ambient dungeon stadium space puzzle studio; refused
from Edit, stops on leaving Interact/Play); `api.hapticPattern(name, hand?)` (tap bump hit success
fail rumble heartbeat; every haptic is silent in Edit); `api.effects.burst([x, y, z], {kind?,
color?, count?})` (sparkle confetti smoke sparks, LOCAL); `api.announce(text, {sub?, ms?,
color?})`; click handlers get `{source: 'click' | 'sweep', mode}` and
`registerClickHandler(fn, {sweep: false})` opts out of the VR sweep. Feature-detect every one
(`api.x?.()`). A scene's play block may say `play.locomotion {teleport?, fly?}` and
`play.spawn {position, yaw, vrOnly?}`.

**R31 additions (1.18.0, the second Quest round):** `api.game.levels({list:[{id,label,locked?,stars?}],
current, onPick(id)})` (re-callable; the shell draws the picker on desktop AND the VR board),
`api.game.addSetting({id, label, type:'toggle'|'choice'|'range', options?, min?, max?, default,
onChange?})` + `api.game.setting(id)` (rows in the per-game Settings page, persisted per game id),
`api.game.setHelp(text)` (How to play), `api.game.onRestart(fn)` (after the shell's reset);
`api.quality {level (getter, 0 best), max, labels, vr, onChange(fn) -> off}` (cut effects at a
higher level); `api.lod(object, {ratios, distances, minTriangles})` -> `{meshes, ready, remove}`;
`api.vrPanel(group)` (a module's VR menu drawn over the scene like core's panels); **33:** `api.inScene()` — false once a scene switch LEFT this module behind (the person kept it loaded; the open scene does not use it): stand your own drawing/listening down (Waves' gun); core already scopes your levels/help/settings/Restart/music/spawn/play contract; `api.music.stop()` only stops YOUR track;
`api.locomotion = {boundedTeleport, worldGrab}` (the K1 probe). A scene's play block may say
`play.locomotion.worldGrab`, `play.bounds {min, max}` and `play.reach` (metres). Feature-detect all.
