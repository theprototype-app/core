# CLAUDE.md: theprototype.app

Collaborative peer-to-peer 3D prototyping app: SvelteKit (static adapter) + Svelte 5 +
Threlte 8 + three.js, peerjs mesh networking (a session needs only signaling + TURN; the hosted
site's accounts, cloud saves, assets and community pages are plugins/CDN, never in a session's path), a
node/flow editor (@xyflow/svelte 0.1.x) driving scene behavior, and a module SDK for
loadable play content. Everything a user does must be visible to connected peers.

**This file is the root of the guidance, and it is short on purpose.** It holds what every change needs: the area
map, the replication golden rules, verification, the wording rules and the workflow. Everything about one area
lives next to that area's code. `scripts/check-claude-size.cjs` (`npm run check:claude-size`, CI) fails when this
file passes 40,000 bytes: a new rule goes in its area file, not here.

## How to find a rule

1. Working in a folder that has a `CLAUDE.md` (the map below): it loads when you read files there.
2. Otherwise grep `CLAUDE-index.md` for a file name, a symbol or a word. It lists every entry of this file by
   line and every entry heading of every area file by path. Then `grep -n` the heading in that file and read
   that entry only. Never read a topic file whole.
3. `src/lib/CLAUDE.md` maps each topic file to the source files it covers; `src/components/CLAUDE.md` does the
   same for components.

A new rule is written as an entry in the area file: a `## ` heading, a `Files:` line, then rule and why, with no
lane ids, dates or history. After adding or renaming an entry (or on a merge conflict in the index), run
`node scripts/claude-index.cjs`.

## Area map

**Folder files** (loaded when you read files in the folder):

- `src/lib/CLAUDE.md`: the map of the topic files below, with the source files each one covers.
- `src/lib/agent/CLAUDE.md`, `src/lib/ai/CLAUDE.md`: pointers to the `ai-*` topics for the connected AI's tools.
- `src/lib/connector/CLAUDE.md`: the connector bridge in the app (take-over press, `where_are_users`).
- `src/lib/gizmo/CLAUDE.md`: gizmo orientations, the pivot, axis locks, the puck and its chips, the gizmo menu.
- `src/lib/kit/CLAUDE.md`: the kit document, kit events and pulses, the piece specs, the logic sim.
- `src/lib/lattice/CLAUDE.md`: the lattice deformer: block, order with modifiers, apply, versions.
- `src/lib/loft/CLAUDE.md`: lofts: the kernel boundary, the loft record, old peers, the loft tools.
- `src/lib/meshKernel/CLAUDE.md`: the headless mesh kernel contract.
- `src/lib/moment/CLAUDE.md`: moments: the capture tap, takes, presets, preview and export.
- `src/lib/nodes/CLAUDE.md`: logic nodes: pure stamps, pull against push.
- `src/lib/shadows/CLAUDE.md`: shadow quality as scene data, levels, contact shadows, the redraw rule.
- `src/lib/sim/CLAUDE.md`: the per-frame sim entry: buoyancy, jiggle, fluid.
- `src/lib/svg/CLAUDE.md`: the SVG allow-list sanitiser.
- `src/lib/tools/CLAUDE.md`: the tool status registry, missing tools, skies off the bundle.
- `src/lib/vr/CLAUDE.md`: vrControls and its concern files, VR panels and widgets, hands, the @threlte/xr patch.
- `src/stores/CLAUDE.md`: what each store holds, flow graph truth, sticky selection, derived-store traps.
- `src/modules/CLAUDE.md`: core modules and where they register, the dungeon play layer.
- `src/components/CLAUDE.md`: which topic file holds the rules for which component.
- `src/components/hud/CLAUDE.md`: HudLayer, HudElement and the element picker.
- `src/components/menu/CLAUDE.md`: where UI components live, ToolboxWindow, ContextMenu, DragRow, WindowShell.
- `src/components/menu/connect/CLAUDE.md`: the "AI building" card, the Connect pill and drawer.
- `tests/e2e/CLAUDE.md`: the e2e harness: suites, slots, hooks, headless peers, when a suite counts as green.
- `tools/agent/CLAUDE.md`: the agent package and the connector's listing: short form, budget, help, evals.
- `scripts/CLAUDE.md`: build and tooling: the build file count, chunking, node version, CRLF and file-shape
  traps, shell traps, the dev server and ports, CDN lists.
- `scripts/templates/CLAUDE.md`: templates and the author kit: one file per template, the def schema, the card.

**Topic files** in `src/lib/guidance/<topic>.md` (read on demand, one entry at a time):

- The scene and its objects: scene-objects, scene-load, scene-settings, materials, shaders, rendering, paths,
  reference-images, packs, library, export.
- Editing: editor-ui, mesh-edit, uv-editor, animation, input.
- Play and games: flow, behaviours, game, games-in-vr, hud, physics, nav, sound, music.
- Peers: network, rooms, permissions.
- The connected AI's tools: ai-scene-tools, ai-mesh-tools, ai-animation-tools, ai-app-tools, ai-consent,
  ai-voice.
- Modules and the open core: modules-sdk, open-core.
- Framework and layout traps: svelte (runes, stores, actions, Threlte, flowbite), css-layout (layout traps, the
  z-index scale, touch layout, design tokens and the UI design system).
- How to work: testing (how to design a check), boot-diet (what must stay lazy), working-rules (lessons with no
  code home).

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

## Module SDK (implemented: extend, don't fork)

The module API is `src/lib/sdk/`: `sdk/index.js`'s `SDK_TABLE` builds a module's `register(api)` object from one
file per namespace. A new namespace is a new file plus one table row, and every `register*` records its disposal
in the same edit (`sdk/lifecycle.js`). The whole surface, the game seams, the lifecycle rules and the module
traps are in `src/lib/guidance/modules-sdk.md`; core modules are in `src/modules/CLAUDE.md`; the author's guide
is `MODULES.md`.
