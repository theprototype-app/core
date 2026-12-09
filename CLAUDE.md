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
  rendering, rooms, scene-load, scene-objects, scene-settings, shaders, sound, svelte, css-layout, testing,
  working-rules, uv-editor; and for the connected AI's
  tools: ai-animation-tools, ai-app-tools, ai-consent, ai-mesh-tools, ai-scene-tools, ai-voice.
- `src/components/CLAUDE.md`: which topic file holds the rules for which component.
- Folder files in `src/lib/`: `lattice/`, `sim/`, `svg/`, `connector/`, `meshKernel/`, `nodes/`, `vr/`, `gizmo/`,
  `kit/`, `loft/`, `moment/`, `shadows/`, `tools/`; `ai/` and `agent/` (pointers to the ai-* topics).
- Other folder files: `src/stores/`, `src/modules/`, `src/components/hud/`, `src/components/menu/`,
  `src/components/menu/connect/`, `tests/e2e/`, `scripts/` (build and tooling), `tools/agent/` (the connector's listing), `scripts/templates/`
  (templates and the author kit).

## UI design system (redesign epic)

Moved to `src/lib/guidance/css-layout.md` (tokens, layers, the z-index scale, layout traps); the shadow redraw
rule is in `src/lib/shadows/CLAUDE.md`, window and dock rules in `src/lib/guidance/editor-ui.md`.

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

Moved next to the code, each cut to files + rule + why. Grep the area file for the symbol or the error string.

- Svelte 5, runes, stores, actions, Threlte and flowbite traps: `src/lib/guidance/svelte.md`.
- CSS and DOM layout, z-index, touch layout, design tokens: `src/lib/guidance/css-layout.md`.
- three.js, renderers, render targets, textures, picking: `src/lib/guidance/rendering.md` (materials and shaders have
  their own topics).
- How to design a check: `src/lib/guidance/testing.md`. The e2e harness, hooks, slots and headless peers:
  `tests/e2e/CLAUDE.md`.
- Build file count, chunking, node version, CRLF and file-shape traps, shell traps, dev server and ports:
  `scripts/CLAUDE.md`.
- Lessons about how to work that have no code home: `src/lib/guidance/working-rules.md`.
- Everything else is in its area: physics, mesh-edit, animation, editor-ui, flow, game, network, shaders, library,
  input, rooms, scene-settings, modules-sdk and the other topics in `src/lib/CLAUDE.md`, and the folder files
  (`src/lib/vr/`, `src/lib/gizmo/`, `src/lib/shadows/`, `src/stores/`, `src/components/hud/`).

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
