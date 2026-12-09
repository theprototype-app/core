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

**Area guidance (split out of this file).** The architecture map lives next to the code. A folder's
`CLAUDE.md` loads when you read files in that folder; a topic file is read on demand (grep it for the file or
symbol, then read that entry only). A new rule goes in the area file, as files + rule + why, with no lane ids
or dates.

- `src/lib/CLAUDE.md`: the map of `src/lib/guidance/<topic>.md`, with the files each topic covers. Topics:
  animation, behaviours, boot-diet, editor-ui, export, flow, game, games-in-vr, hud, input, library, materials,
  mesh-edit, modules-sdk, music, nav, network, open-core, packs, paths, permissions, physics, reference-images,
  rooms, scene-load, scene-objects, scene-settings, shaders, sound, uv-editor; and for the connected AI's
  tools: ai-animation-tools, ai-app-tools, ai-consent, ai-mesh-tools, ai-scene-tools, ai-voice.
- `src/components/CLAUDE.md`: which topic file holds the rules for which component.
- Folder files in `src/lib/`: `lattice/`, `sim/`, `svg/`, `connector/`, `meshKernel/`, `nodes/`, `vr/`, `gizmo/`,
  `kit/`, `loft/`, `moment/`, `shadows/`, `tools/`; `ai/` and `agent/` (pointers to the ai-* topics).
- Other folder files: `src/stores/`, `src/modules/`, `src/components/hud/`, `src/components/menu/`,
  `src/components/menu/connect/`, `tests/e2e/`, `tools/agent/` (the connector's listing), `scripts/templates/`
  (templates and the author kit).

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

- A lane dev server can be shadowed by a stale `[::1]` server on the same port: ALWAYS curl a source file and grep your new symbol before trusting it.
- Scenes repo: retag a released format as `format-2`, NEVER `v2`.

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
  read-only, LIVE facade (`src/lib/testFacade.js`) over the hook table; the `window.__stores` alias is
  GONE (1.98; `check:e2e` rule stores-alias fails a suite that reads it). RENAMING an export a suite reads, or moving a hook: add ONE row to
  `TEST_V1_RENAMED_EXPORTS` / `TEST_V1_MOVED` and touch no suite (the proof: `backStack.backStackState`
  is now `backStackSnapshot`). The facade is read-only (a write throws): stub through the module. From
  Node, `h.t(page)` = `{ready, run(fn, arg), get(path), call(path, ...args)}`. A suite written against
  `__stores` moves with `node scripts/e2e-facade-codemod.cjs --write <file>` (keeps pre-install
  semantics: `X.__stores.y` throws before the install, `X.__stores &&` is undefined, exactly as before).
  battery.json `rendererNeutral: {suite: true}` = renderer-neutral suites (never `desk.gpu`, which is needs-a-GPU) (`scripts/ci/gpu-neutral-suites.cjs`).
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

## Wording house rules (2.0)

Text people read (app UI, tooltips, messages, docs, READMEs, the changelog from 2.0 on):

1. No em dash: use a full stop, colon or comma.
2. No aside between two dashes: use parentheses or a second sentence.
3. Ranges and minus signs keep their own characters (en dash 0.5–3×, U+2212 minus); never touch them.

`scripts/check-wording.cjs` (`npm run check:wording`, CI) is a ratchet on rules 1 and 2 in `src/` (comments, `src/lib/ai`,
the bare "—" value glyph and "— none —" placeholders excluded; `wording-ok` on a line). Its counts live in
`scripts/wording-baseline.json` and may only go down: lower them with `node scripts/check-wording.cjs --write` in the
commit that removes the dashes. Kept as written: changelog history before 2.0 and the `## x.y.z — Title` heading
(`whats_new.py` parses it).

## Workflow preferences (user)

- One commit per phase/feature; message style: `[feat]/[fix] lowercase summary` + body
  bullets + `Co-Authored-By: Claude ... <noreply@anthropic.com>`.
- Plan documents live in the PRIVATE cloud repo: `cloud/plans/core/` (local `../cloud/plans/core/`, beside this checkout)
  (versioned there — moved 2026-07-24; **never commit plans into THIS repo**).
  `/plans/` in this repo is GITIGNORED local drafting space; a finished roadmap's
  plan files move to cloud `plans/core/done/` (roadmap 24's did, 2026-09-12).
  Postponed phases → `plans/core/pending/`; future ideas → `plans/core/backlog.md`;
  open design questions → `plans/core/quiz.md`. Keep `00-overview.md` tables in sync
  with every scope change. Old `docs/plan/...` paths now live under `plans/core/`.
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
  a sibling checkout — one folder per module,
  zip-installable, flow-toolkit + untangle); PRIVATE cloud tier =
  a sibling checkout
  (open-core: OSS ships only inert hooks — capability gate / auth hook /
  VITE_CLOUD_PLUGIN — cloud repo holds registration/rooms/roles; contract in its
  MAINTAINING.md).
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
