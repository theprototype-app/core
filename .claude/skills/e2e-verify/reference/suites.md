# Suite catalogue: which suite covers what

Reference for the `e2e-verify` skill: read the part you need (grep the bold rule or the suite name), not the whole file. Older notes say `window.__stores`: that object is gone, read it as the test facade `window.__tp.test.v1`, reached from Node with `h.t(page)` (see `tests/e2e/CLAUDE.md`).

## The committed suite (start here)

`tests/e2e/*.test.cjs` + `helpers.cjs` (`.cjs` — the package is `"type": "module"`).
Run with the dev server up (`npm run dev`, https on 5173 via the repo certs/ —
vite-plugin-mkcert is gone; node >= 24 required, engines-gated):

```
npm run e2e                      # all suites (~80), sequential, ~25-30 min
npm run e2e -- ping drawing      # subset by name (normal during development)
```

**Every feature phase adds a suite here** (not in scratchpad) and updates any suite its
UI changes break — in the same commit. The UV editor's are `uv-editor` (dock tab, UV
map, drag, multi-select, box/lasso), `uv-materials` (per-slot textures), `uv-paint`,
`uv-target` (which object the editor shows), `uv-dense` (models over the snapshot
cap), `uv-live-faces` (live paint preview + face scoping), `uv-texture-params`
(sampler state + the orientation arbiter), `uv-slots` + `uv-slots-persist` (UV4
slots, live and across a reload), plus `mesh-grab-uv` and `object-sync` — the first
coverage this repo has of the gizmo-grab uv path and of the late-joiner object sync.
The GAME line: `game-state`, `hud-actions`, `logic-nodes`, `collectibles-v2`,
`peer-variables`, `game-presence`, `scene-levels`, `project-manifest`, `project-file`,
`scene-folders` and the `game-loop-v2/v3/v4` acceptance suites, plus (R3a)
`sdk-game-seams` (78 since 29: onChange/freeRegion/setNodesData) — the module-facing seams api.game/peerVars/flow/playerPosition, the
`{replicate:false}` local pulse, the round-aware `ctx.trigger`, and the counterfactual
that the migrated collectible pieces are GONE from core. The cloudApi v3.1 seams (1.15.1) are
`dial-metadata` (43: the join dial's `cloud` metadata + `authProvider.decide` against a
stubbed peer, then two real peers over signaling — needs PEER_CONFIG for its last section;
NOTE a knock's conn IS closed at once like every pending request's, the CARD is the state) and
`ai-presets` (45: `api.aiPresets` create/update/remove, both activation guards with their
counterfactuals, `setMeshJobStatus` rendering under a fake RUNNING job pushed into
`s.meshJobs.meshJobs`). `module-toolbox` covers the
toolbox seams incl. the `sidebar: false` opt-out and openToolbox/closeToolbox/
toggleToolbox. **`trigger-log-sync`** (56, three peers) covers DEVX #18 - the handshake
reply for the trigger log, and the epoch that keeps arriving history readable while making
it fire nothing; **`flow-spawner`** (43) covers B7, including the byte-identical
`physicsDebug` PARITY GOLDEN for the createBodyFor extraction (embedded with the recipe to
redo it - reuse that shape for any future body-construction change); **`palette-groups`**
(12) asserts the Input-vs-Triggers rule from the socket types the catalog already declares,
so a misfiled node cannot drift back. The collectible MODULE's own flight lives in the
modules repo (`tests/module-collectible.test.cjs`, 129 checks, three peers).
The mesh pro tools each have one: `mesh-edge-gizmo`, `mesh-bevel` (faces), `mesh-vertex-bevel`,
`mesh-edge-bevel`, `mesh-vertex-slide`, `mesh-proportional`, `mesh-knife`, `mesh-symmetrize`,
`mesh-bridge-normals`, `mesh-gizmo-modes` (the gizmo across element modes, driven by REAL mouse
clicks) and `uv-unwrap-module` (a module supplying an unwrap backend, and wasm from a blob URL).
Roadmap #20 added seven: `duplicate-parity` (what a copy carries, incl. two peers),
`node-drag-fields` (DragRow inside xyflow cards, real mouse), `units` (the pure
parse/convert table plus an Inspector row that must NOT move the object when the unit
changes), `touch-tools` (the cluster, mobile multi-select, mesh-element BOX SELECT, the
measured placement, and the SettingRow prose guard), `post-backends` (the registry
fallback + both module seams, via an INLINE module), `workspace-restore` (layout local,
selection + edit mode in the file) and `graph-tree` (the navigator + its resize grip).
The size ceilings are `mesh-budget` (commit vs live-PREVIEW vs undo-byte budget,
with the counterfactual against the old 45000 cap); selection is `selection-extras`
(Ctrl+A + the configurable double-click, both through real input); the edit-overlay
save paths are `edit-overlay-gaps`; the animation look channels and the loop-pause
transport are `animation-look-channels` and `animation-loop-pause`.
The shader graph editor has eight (all of them are the gate for any shader change, and
two-peer `shader-sync` needs PEER_CONFIG): `shader-inspector` (the shader-driven
Material section + its guards + the context-menu entry), `shader-module-flow` (the
module backend seam via `moduleSDK.initModules` with an INLINE module — the real api
path, no zip needed — plus the Set Shader Uniform node), `shader-node-docs` (no
browser: every node has a manual line, none merely restates its label, and the
docs-site tables carry the SAME text), `shader-scene-default` (the SCENE graph over 24
objects — it also CARRIES THE MEASUREMENT that declined SH6b's compile-once
optimisation, so a change making scene-wide compiles expensive turns it red),
`shader-compile` (the graph->IR compiler, NO
browser — it imports the ESM directly), `shader-graph` (the store/compile/install
pipeline), `shader-sync` (replication + history, three peers), `shader-editor` (the
dock tab, driving the real UI) and `shader-persist` (all four save paths, including a
real save -> reload -> `restoreSnapshot()` cycle). Three premise traps this round paid
for, all in `shader-graph`: tiling or scrolling a SOLID-COLOUR texture cannot move a
pixel, so those checks were unfalsifiable until the fixture got structure (and the
metric became a count of CHANGED pixels, since a mean averages stripes away); with a
two-halves image any WHOLE tiling maps the sample point back onto the same colour
boundary, which is a property of the fixture and not of tiling (use 3.5); and texture
resolution is LAZY -- triggered when a compile fills the sampler uniform -- so polling
`shaderTextureFor` before anything asked for that hash waits forever. Only the premise
check `the structured texture decoded` separated the last one from a real failure.
Three more premise traps from the SH5-SH7 round: `buildObjectMenuItems` derives
`multi` from opts.SELECTION and IGNORES an opts.multi flag, so a hand-passed flag
makes the check vacuous; a WIRED flow input means editing that node's own `data` does
nothing (the upstream node decides, which is correct behaviour); and a SYNTHETIC
mousedown on an xyflow node card enters its drag handler, which reads `ownerDocument`
off the target and throws — select a node with a real `page.mouse.click`. Also: two
picks of the SAME bytes are the same content hash, so a second texture assignment is
silently a no-op (vary the image, or the check measures the first one twice).
21-C terrain and splines have three: `terrain-procedural` (noise determinism imported
DIRECTLY in node, plus two peers on a bit-identical position hash, the tiling seam and
the sculpt lock with its Regenerate escape), `terrain-carve` (the pure carve with no
browser, then both Flatten directions driven by real viewport clicks) and the ported
`spline-tool`. Their traps are below and they generalise: a projected world point may
not be ON the surface, a buffer-level metric cannot see a shattered mesh, and an
idempotent op leaves later sections nothing to measure.
Stored mesh topology is `topo-channel` (the partition's wire/undo/save round trips, the
operators that author it, two-peer delivery and an old-peer message), and
`mesh-loop-hardening` section 3b is where the twisted-band criterion lives.
The EXPLORER line is `explorer`, `explorer-views` (round 9's list view and bin),
`explorer-columns` (round 11: resize, reorder, the sideways scrollbar and the
`table-layout: fixed` counterfactual), `explorer-drag-fixes`, `explorer-multiselect`,
`explorer-delete-confirm` (round 11: the inline confirm strip and drop-to-Deleted),
`shared-library`, `prefab-explorer`, `packs`/`packs-explorer` and `sessions` — with
`sessions-packs` (round 11) covering the two-level file picker, the sessions list view,
the thumbnail path and packs you create yourself. `file-preview` covers the preview
window's four faces, its folder walk and the passthrough overlay; `save-as-formats` covers
the Save as… catalog and a prefab that carries a format and bytes.

helpers.cjs exports: `launch(options)` (pass
`{args:[...]}` for fake media), `setupPage(browser, name)` (init script + hydration +
peer id), `connect(from, to, settleMs=9000)`, `check(ok, label)`,
`eventually(fn, predicate, label, timeout)`, `projectPoint(page, [x,y,z])` (world →
screen pixel for real clicks), `finish(browser)` (exit code), `run(body)`,
`freshReload(peer)`, `pageErrors(peer)`, `installModule(peer, id)` +
`moduleZipPath(id)`, the pixel four (`grabFrame`/`centeredClip`/`frameDelta`/
`framePixelsOffColor`), `URL`, and **`GPU_ARGS`**.

**`GPU_ARGS` is not only for pixels — it is required for anything TIME-based.** A
software-rendered headless page runs at about **2.5 fps** (measured 2026-08-18 by
counting `requestAnimationFrame` callbacks over a 2s window: 5 frames). Any per-frame
runtime is therefore ticking ~24x slower than a user's, so a throttle in the 10Hz range
CANNOT ENGAGE and reads as "throttled" while doing nothing at all — a HUD store capped
at 100ms measured 5-6 writes/2s either way, which passed a ceiling assertion vacuously.
With `h.launch({ args: h.GPU_ARGS })` the same page runs **120 frames / 2s** and the cap
shows as **19 writes against 120 frames**, which is the throttle actually being proven.
Corollary for the assertion itself: state a rate claim RELATIVE to a frame count
measured in the SAME window, never as an absolute Hz — an absolute floor is asserting
the host's rAF cadence, not your code.

Rules: never run suites in parallel AGAINST THE SAME dev server, never edit sources
while one runs (HMR reloads the pages mid-test — see "HMR churn makes runs LIE").


The GAMES-TAB line (real scene from the scenes feed @format-2 + real module zips from a packed
sibling modules checkout, every one SKIPS-never-fails when a source is missing):
`game-towers` (20), `game-stars-room` (36), `game-football` (102, two peers + late joiner;
FOOTBALL_TPSCENE / FOOTBALL_ZIP), `game-dungeon-realms` (64, two peers + late joiner, TWO zips:
DUNGEON_REALMS_TPSCENE / DUNGEON_KIT_ZIP / DUNGEON_REALMS_ZIP / MODULES_REPO), `game-untangle`
(46; UNTANGLE_TPSCENE / UNTANGLE_ZIP), `game-waves` (90, two peers + late joiner, TWO zips:
WAVES_TPSCENE / HEALTH_ZIP / WAVES_ZIP / MODULES_REPO — it picks the card in the REAL Games tab
through a routed feed, kills enemies with core's feedProbe, and reads core's own SCENES_BASE
fallback out of sceneTemplates.js so the #230 ref move follows by construction). Before a scenes
row is released, point the TPSCENE env at the staged file. The SESSIONS line (roadmap 22 R4-R6): `session-scenes` (36, three peers),
`scene-rename` (46), `scene-duplicate` (29). `embed-boot` (20) = the `?embed=1` flag.


