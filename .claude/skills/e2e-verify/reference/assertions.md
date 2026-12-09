# Assertion rules, with the cases that taught them

Reference for the `e2e-verify` skill: read the part you need (grep the bold rule or the suite name), not the whole file. Older notes say `window.__stores`: that object is gone, read it as the test facade `window.__tp.test.v1`, reached from Node with `h.t(page)` (see `tests/e2e/CLAUDE.md`).

## Assertion discipline (a check that cannot fail is not a check)

- **A REPRO THAT DOES NOT REPRODUCE gives the most confidently wrong answer there is.**
  Rebuilding a user's "pressing R does nothing" graph, the Key Press node was seeded
  with `key: 'r'` — its field is `code: 'KeyR'` — so it never pulsed and the probe
  reported "the node never fires". One field wrong turned a UX problem into a phantom
  runtime bug. Before believing a repro, assert the FIRST link fired (here: the
  trigger stamp / the override map), not just the last effect.
- **Distinguish "did not fire" from "fired and did nothing".** They have completely
  different fixes, and only one of them is a bug. The cheap way is to read the
  smallest piece of state the action writes — the override map showed the node firing
  perfectly while the screen stayed identical, which pointed straight at the design
  rather than the wiring.
- **Opening the Flow pane needs the REAL opener**: `p[title="Node editor (N)"]`.
  `bottomDock.activateDock('flow')` alone leaves `.svelte-flow` unmounted, so a
  pane-geometry or node-card check silently has nothing to look at. And the pane's
  scope FOLLOWS THE SELECTION — creating an object selects it, so a suite that seeds
  the SCENE graph then opens the pane sees that object's object-flow instead.
  Deselect first.
- **`centeredClip` falls back to the viewport centre** because a world point BEHIND the
  active camera projects non-finite, and NaN survives a Math.min/max clamp —
  Playwright then rejects the clip as "empty or outside the resulting image", which
  reads as a broken feature rather than a bad measurement.
PIXEL features have their own helpers now: `grabFrame`/`centeredClip`/`frameDelta`/
`framePixelsOffColor` (screenshot -> back INTO the page -> 2D canvas -> RGBA, compared
in the page so only metrics cross the bridge). Four rules came out of building them:

- **A BUFFER-LEVEL metric cannot see a shattered mesh, and one shipped.** The carve
  suite asserted the vertex count was "unchanged", both peers agreed, one message, one
  undo entry — all green over a terrain that drew 208 arbitrary triangles plus a
  fragment, because `applyMeshGeo` builds a NON-indexed geometry and it had been handed
  an indexed terrain's 625 positions (not divisible by 3). The count being unchanged
  WAS the symptom, and the assertion said so in as many words. For anything that
  rebuilds geometry, assert the TRIANGLES: count divisible by 3, and no edge longer
  than the lattice it came from (24.04m on a 1m grid with the bug in, 1.62m with it
  out). Watertightness is the same rule for closed meshes.
- **A projected world point is not necessarily ON the surface you meant to click.**
  `projectPoint([-7, 0, -7])` over a hilly terrain gives a pixel whose ray the app
  resolves to NOTHING (measured: `hits []`), because y=0 is underneath the hills — so
  every click-driven check of an armed pick mode failed while the feature was perfect.
  Cast DOWN onto the target first, project the SURFACE point, and verify both that
  `elementFromPoint` is the canvas and that the app resolves that pixel to the intended
  object. The second half matters just as much: selecting anything opens the properties
  drawer over the right of the viewport, and the first round of aims landed on a drawer
  DIV. `aimAtSurfaceOf` in terrain-carve is the reusable shape.
- **An IDEMPOTENT operation leaves later sections nothing to measure.** Three checks in
  the carve suite read a legitimate zero because earlier sections had already flattened
  the bed. Re-seed the input at the top of each section that measures CHANGE, and take
  the undo-depth baseline immediately BEFORE the gesture rather than before setup that
  also records entries (that read +3 for one click).
- **Measure both sides of a comparison in the SAME unit.** "A repeat carve converges"
  compared 251 COLUMNS (before the commit expanded the mesh) against a toast's 876
  VERTICES (after), and read as divergence when nothing had diverged. The same class of
  mistake as the bug it was testing, one layer up: when a commit changes the mesh
  REPRESENTATION, compare a representation-independent quantity (the (x,z)->y height
  field, or a canonical soup) instead of buffer indices.
- **Scan the WHOLE toast stack, never just the last entry.** This box emits peer-server
  toasts ("Lost connection… reconnecting") throughout a run, so the newest toast is
  regularly not the one your click produced — and clear the stack before the gesture,
  or an earlier identical message satisfies the wait without anything having run.
- **Assert the CHANGED PIXEL COUNT, not a mean.** A mean is blind to a thin edge — a
  one-pixel outline over 1280x720 moves it by ~0.1. But keep both metrics: AO on a lone
  convex box is a small contact BAND with a large delta, where a count alone reads as
  failure. Pick the threshold per effect: measured, SMAA moves 1351 px where a dot
  screen moves all 129600, and one shared number would pass vacuously for the strong
  ones and fail the subtle ones.
- **`locator('canvas').first()` matches DungeonMinimap's HIDDEN canvas** (it renders
  before threlte's `<Canvas>` in App.svelte) and waits 30s on an invisible element — the
  same trap as never `waitForSelector('canvas')`, one tool over. `grabFrame` derives its
  rect from the renderer's own `domElement`. And any COLOUR metric needs a chrome-free
  clip: the Connect bar and the Controls HUD are composited over the canvas and land in
  an element screenshot too.
- **A "nothing is selected" CONTROL frame must deselect EXPLICITLY.** Creation paths
  populate the selection SET (15-K), so the baseline carried the very outline it was the
  baseline for and read 1880 px against 1880. With the deselect it is 0 vs 1880.
- **A leftover portaled dropdown can cover the thing under test.** ThemedSelect closes on
  POINTERDOWN, so `document.body.click()` leaves `.ts-list` mounted; harmless at three
  menu entries and fatal at thirteen, when it covered the rows two later sections
  dragged and both real-mouse checks reported broken features. Dismiss with a real
  pointerdown and assert `elementFromPoint` is the intended target before any
  synthesized drag.

- **"One entry per gesture" needs BOTH halves asserted.** "One undo reverts the whole
  drag" PASSES with the collapse removed, because the gesture's entry still sits on top
  of the per-pointermove ones. Only the MESSAGE COUNT (12 instead of 0) and a check that
  a SECOND undo skips PAST the drag catch it.
- **An async pull that arrives later can be masked by any rebuild.** A check that a peer
  applies a pulled asset passed with the retry logic REMOVED, because it flipped that
  peer's view mode after the pull and the rebuild loaded the file anyway. Take the
  baseline BEFORE the state arrives, and do not touch anything that would recompile.
- **Never run `npm run build` while the lane's dev server watches the same worktree** —
  it rewrites `.svelte-kit/output` under the server and kills it; the next ten suites
  all report `ERR_CONNECTION_REFUSED`, which looks like a mass regression.
The expensive failures in #16 were not broken code — they were assertions that
passed while the user watched the feature misbehave:

- **A pixel threshold measured against "the base" is a bet on which object the run
  produced.** `palette.js` derives every object's colour from its uuid, so the same
  red-multiply read r:g 1.42->1.52 on one cube and 0.86->1.09 on the next, and a
  shadow check that let each material pick its own dominant channel compared a base's
  BLUE against a shader's RED. Three fixes, in order of preference: control the input
  (neutralise the base colour at setup), compare two of YOUR values on the same object
  rather than against the base, and compare like with like. That took one metric from
  a 20-38 spread to a stable 82.3 across three consecutive runs.
- **A feature with no ENTRY POINT is invisible to a suite that supplies its own.** The
  Shader tab passed 20 checks while no user could open it, because the suite set the
  store directly. Same family as the mount-crash trap, one step earlier: drive the
  real opener (click the panel, click "+", click the item), not the state it sets.
- **After installing a material, RENDER TWICE before sampling.** The first render is
  where three builds the program, so a probe reads the pre-injection picture —
  intermittently, which reads as a flaky feature rather than a flaky measurement.
- **An AGGREGATE health check cannot see a LOCAL loss.** `mesh-uv-preserve` asserted
  the uv attribute exists, `uv.count === position.count`, and a healthy global
  spread — all three stayed green while six corners of ONE face sat on texel (0,0)
  and the user watched that face's texture vanish. An earlier investigation used
  those same aggregates and concluded "visual artifact, the data is fine". Assert the
  PART the operation touched: capture the picked face's triangle indices first, then
  read those corners back (`mesh-grab-uv`). Sum/min/max/count over a whole mesh hides
  any localised defect.
- **Write the check BEFORE the fix when a design choice is genuinely ambiguous, and
  let it decide.** Whether a `flipY=false` texture wants canvas y = v·h or (1−v)·h had
  two confident, opposite answers. Painting a known UV quadrant and demanding the
  pixels land where that quadrant SAMPLES settled it in one run: tr=656/br=0 before,
  br=653/tr=0 after (`uv-texture-params`). Reasoning alone was a coin flip on a fix
  that would have looked plausible either way.
- **A GEOMETRIC assertion must measure the part that MOVES.** "How far does the mesh reach"
  reported the SAME number for a flat chamfer and a hollow one — a hollow moves the INTERIOR
  rings while the outer corners stay — and on a box it was reading a different corner entirely.
  This cost three wrong red/green readings across the two bevels before the metric was fixed to
  look inside the affected band and take the min or max according to which way the feature
  pushes. Before writing the number, ask which vertices the op is supposed to move.
- **WATERTIGHTNESS is the single best check for any op that rebuilds geometry.** Count the mesh
  edges shared by exactly two triangles; anything else is a crack or an overlap. It caught four
  separate defects in one batch that no visual check would have: the edge bevel leaving the
  third face at a corner on the old vertex (12 odd edges), a multi-segment bevel strip becoming
  a chain the endpoint face did not meet (2 per extra segment), the knife passing a
  single-crossing triangle through unchanged (10), and its quad decomposition pairing two
  corners the wrong way so the halves overlapped (8). Fifteen lines of helper, reusable in
  every mesh suite.
- **Drive the REAL input path, not the store, when the report is about input.** The first
  edge-gizmo suite called `pickEdge` directly: correct seating math, and it could not have
  caught a broken pick path — which is exactly what "edges still have no gizmo" would have
  meant. `mesh-gizmo-modes` and `mesh-knife` click the viewport with `page.mouse` through
  `h.projectPoint`, and the knife suite drives the whole two-click gesture including the
  rubber band and Escape.
- **An ASYNC seam hands back a promise: await it, do not sleep on it.** `uv-unwrap-module`
  first slept 200 ms for a module's backend registration and read the registry too early, then
  blamed a plausible-sounding second module instance under vite's HMR stamps. That hypothesis
  was TESTED and disproved; the actual answer was that `api.registerUnwrapBackend` returns the
  promise precisely so nobody has to guess. When a fixed sleep is load-bearing, look for the
  promise you were meant to await.
- **COMPUTE THE COUNTERFACTUAL in-test when a fix replaces an unreliable heuristic.**
  Stored mesh topology exists because deriving quads from coplanarity fails on a twisted
  band — but the first subdivide guard used a FLAT box face, where derivation produces
  the same answer, so it passed with the feature ripped out. The fix is not just a
  harder input: it is asserting the gap. Clear the stored data, re-run the derived path
  in the same evaluate, and compare (`derivation alone recovers 1 of the 4 sub-quads`,
  `10 quads kept where derived gives 6`). The check then carries its own proof that the
  scenario is adversarial, and a reader six months later can see WHY it matters.
- **A regression guard that RECORDS a limitation must be flipped, not deleted, when the
  limitation goes.** `mesh-loop-hardening` 3b asserted `paired === 0` — the number to
  beat. Landing stored topology made it assert `paired === wall` instead, keeping the
  twist MEASUREMENT (dot -0.07) that proves derivation could never have done it. Deleting
  the section would have thrown away the only evidence of why the feature exists.
- **A wire spy that does not CALL THROUGH makes delivery and loss identical.** Every
  existing spy in this repo replaces `send()` and drops the message. A probe built
  that way "proved" a late joiner got an empty scene, which aimed a whole planned
  send-channel rewrite at a non-bug; a pass-through wrapper
  (`const orig = conn.send.bind(conn); conn.send = m => { record(m); return orig(m) }`)
  showed the channel was fine. Spy the RIGHT object too: `sendObjects` uses
  `conn.send` on the raw DataConnection, not `peers.send`.
- **When the failure signature is SILENCE, instrument the silence.** Nothing threw,
  nothing logged, the scene was just empty. Add an `unhandledrejection` listener and
  the connection's own `error` event (neither appears anywhere else in the suite) and
  record what actually left the wire, or you are reading tea leaves (`object-sync`).
- **"It still looks right" is not "it survived".** A material array comes back from a
  GLTF round trip as a Group of single-material children that renders IDENTICAL
  pixels — that is why the reload bug reached a user. Assert the SHAPE (`type ===
  'Mesh'`, child-mesh count, slot count, group count, uuid), never the appearance
  (`uv-slots-persist`). Reload tests must also call `autosave.restoreSnapshot()`
  explicitly: the restore is offered as a sticky prompt, never applied automatically.
- **Position/layout asserts need a TIGHT BAND and a forcing start state.** "the
  section label is somewhere below the sticky header" is true when NO scrolling
  happened at all (short panel = most sections collapsed), so a deep-link check
  green-lit a link that never scrolled. The fix: expand every section, scroll the
  panel to the BOTTOM first, then demand `0 <= gap <= 40px` (panel-deeplinks).
- **Isolate a REGRESSION with an A/B, not an absolute.** "dragging the gizmo must
  not rotate the view" can pass vacuously (the drag missed the gizmo) or fail
  innocently (left-drag on empty space orbits BY DESIGN). Measure the same gesture
  before and after the suspect sequence and compare — plus assert the gesture did
  its job (the object moved), so a no-op can never look like a pass
  (gizmo-orbit-leak).
- **Match the metric to the gesture**: in OrbitControls LEFT-drag rotates and
  RIGHT-drag PANS — a right-drag "orbit works" check that compares quaternions
  reads 0.0000 forever. Compare `camera.position` for pans, `quaternion` for
  rotation.
- When a check reports success but the user reports failure, re-read the check
  before re-reading the code: ask what state would make it fail.
- **`h.eventually` returns the CHECK RESULT, not the value it polled.** Binding its
  return (`const seen = await h.eventually(...)`) gave `undefined` to four follow-up reads
  while delivery had actually worked — the poll passed and then everything downstream
  reported nothing. Await it for the wait, then read the state again separately.
- **A `boundingBox()` is not a hit test, and a pane's viewport is not yours to assume.**
  node-drag-fields placed nodes at flow y=60/240 and BOTH fields turned out covered — one
  by the 3D canvas (above the dock pane), one by the palette tab button — and one drag
  still "passed", because pressing the palette toggle reflowed the pane and the later moves
  landed on the real field. xyflow's `fitView` runs at MOUNT, so a suite that seeds nodes
  afterwards cannot know where they landed: measured, the mount fit left a card at screen
  x = -29.5 at zoom 0.5, and a real pane drag panned 3775px for a 200px gesture. Pin the
  viewport through the `window.__flowViewport` debug hook and `elementFromPoint`-check
  every synthesized grip.
- **A nav button TOGGLES.** `p[title="Node editor (N)"]` opened the pane in section 1 and
  CLOSED it in section 8, so the element under test was legitimately absent. Drive the
  stores (`flowGraphClose.set(false)` + `activateDock`) when a later section needs a panel
  that an earlier one already opened.
- **Some panels cannot coexist BY DESIGN.** `bottomDock` closes the Explorer whenever a
  Flow-family panel becomes the visible tab, so a check that opened both was measuring that
  rule instead of its own. Pick a control that shares nothing with the thing under test.
- **Rows only exist inside an EXPANDED accordion.** The Settings modal renders zero
  `.setting-row`s until `settingsSection` names the section — `settingsOpen.set(true)`
  alone finds nothing.
- **A store-level probe cannot test a handler.** `pickFaceUnit(tri)` takes NO additive
  argument (the additive path is `toggleFaceSelection`), so a probe passing one compared
  two identical replaces and read "2 tris vs 2". And even a corrected probe would only
  re-implement Scene's branch in the test, which cannot catch Scene failing to feed a flag
  into it. When the bug lives in a handler, drive the real mouse.
- **A fixture must be something the real code can consume.** post-backends registered a
  module effect whose `make` returned an object literal; the LIVE composer then crashed
  inside `EffectPass`, which looked like a broken feature and was a broken fixture — and
  in the process exposed a real hole (that construction was unguarded), so the fixture
  earned its keep. Build fixtures from the real types (`new Effect(...)`).
- **A fixture missing a PRECONDITION makes a working fix look broken.** Auto-key
  records INTO a clip: an object with none keys nothing, and `captureAutoKey`
  returns before doing anything. The first material-auto-key suite built a bare
  box, saw no channels, and read as a failed fix — the code was right and the
  fixture was not a scene anyone has. Give the fixture the state the report
  describes ("I had created a clip"), and say the precondition out loud in the
  suite so the next reader does not re-learn it.
- **When a third-party widget cannot be driven, test the SEAM you own.** Two runs
  went into trying to drive the colour picker from the DOM: it exposes no hex
  field to type into, and clicking the section header (already expanded) COLLAPSED
  it and removed the widget entirely. The behaviour under test was never the
  picker — it was "a material edit keys its channel", which is one exported
  function call away. Drive the real path when the bug is IN the input path;
  otherwise test where the logic lives.
- **TEST THE FLOW THE USER DESCRIBED, not the tidy one.** The relative-motion suite
  did move -> play and passed; the report was play -> stop -> MOVE -> play, which
  still reverted, because the cached base only refreshes when there ISN'T one. A
  suite that exercises the clean path proves the clean path. Write the user's
  sequence down verbatim and run THAT.
- **Sample the DOM to prove a panel updates.** "The properties panel follows
  playback" cannot be checked from stores — the store changed and the rows did not.
  Five reads of `.dn-input` across a running clip returned identical values, which
  is what settled it (and got the feature removed rather than shipped broken).
- **A flake accusation needs the same sample size on both sides.** `animation-markers`
  failed on a branch and passed once on the base, which looked like a regression;
  three runs each said 1/3 failing on the branch and **3/3 on the base** — machine
  saturation, not the diff. One run is not evidence either way.
- **When a visual bug is reported, measure the pixels' inputs before theorising.**
  "Onion skin shows the full object" sounded like a transparency bug; the ghost
  materials measured 0.28 and transparent in every case, which ruled out the whole
  family and pointed at geometry (the ghosts coincided with the object). Probe the
  values first, then form the theory.
- **A WALL-CLOCK sleep is a lottery on a throttled page, so drive the state
  instead.** `animation-loop-pause` needs a pause that lands MID-LAP. Sleeping
  2.6 s into a 1 s loop looked deterministic and was not: a headless page ticks at
  a few fps, so the same sleep produced 0.4, 0.17 and 0.005 on consecutive runs —
  one of which is legitimately at a lap boundary, where the "did not jump to an
  end" check must fail. Start the run at a known offset (`play(uuid, clip, {from:
  2.4})`) and act IMMEDIATELY: 2.4 s of a 1 s loop folds to exactly 0.400 every
  time. Same family as "measure the property, not the number" — if a check depends
  on WHEN it ran, it is measuring the scheduler.
- **A premise that silently fails makes every check after it pass VACUOUSLY.**
  `mesh-budget` opens a face session on a dense sphere and asserts no live preview
  is streamed. The first run reported a clean 0 previews — because `enterFaceEdit`
  had been refused by `vrFaceCap` (1000 triangles) and the gesture never started.
  The `beginFaceGrab` premise check is the only reason it was caught. Assert that
  the thing you are measuring actually HAPPENED, especially when the expected
  result is "nothing".
- **Craft fixtures out of what the loader can actually rebuild.** A stale
  edit-overlay fixture built with `WireframeGeometry` made `instantiatePrefab`
  return null — `ObjectLoader` has no factory for that type — so the check read
  -1 and looked like a broken fix. A plain `BufferGeometry` with a position
  attribute round-trips.
- **Prove a save-path guard by REMOVING one park.** Every check in
  `edit-overlay-gaps` has the same shape (live before / absent in what is written /
  still live after). Deleting `parkEditOverlays` from `savePrefab` turns exactly
  one of them red with the wireframe back in the entry — that is what makes the
  other five trustworthy. The same trick proved the mesh preview ceiling (6
  previews leak) and the transport fold (pausedAt reads 2.400).
- **A failing check is as often a wrong PREMISE as a wrong fix — verify which before
  changing code.** Every red in the M1-M6 batch was the test, not the feature: an
  indexed BoxGeometry counted as 8 triangles; a smooth-shading check used a SPHERE,
  whose geometry already ships smooth normals, so it could never have failed; a
  merge-by-distance check expected BOTH near-coincident corners to vanish when only one
  had a partner; a dissolve check expected 2 triangles where the merged patch's
  boundary legitimately fans into 4. Re-derive what the code SHOULD do, then fix the
  assertion — and say so in the commit, because a "fixed" test that was never broken is
  a lie in the history.
- **Changing a DEFAULT turns every suite that silently relied on it red.** Making Move
  the default armed op (so a click stops committing an extrude) broke
  `faces-nested-toolbar`, whose premise was "Extrude is the default, so the params row
  is showing". The fix is to ARM the op explicitly in the test, never to weaken the
  check — and the same batch's `mesh-edge-mode` needed the same treatment when LOOP and
  RING became different commands. Both belong to the "asserting the OLD contract"
  family: when a deliberate behaviour change makes a suite red, update the contract it
  encodes and say so in the commit.
- **A store-level repro must replay the FULL handler sequence, or it proves nothing.**
  `autoApplyFaceOp()` returns false unless the highlight was set first, so a probe that
  called only `pickFaceUnit` + `autoApplyFaceOp` reported "nothing happens" for a path
  that fires every time in the app. Replicate what the component does — for a face
  click that is `highlightFaceByTriangle` → `pickFaceUnit` → `autoApplyFaceOp` — or read
  the handler and mirror it exactly.
- **`innerText` reflects CSS `text-transform`.** A cheat-sheet check comparing `'Faces'`
  failed against text CSS had uppercased to `FACES`, while the UI was perfectly correct.
  Compare case-insensitively, or read `textContent` off the source element.
- **When a report says "X selects everything" / "the wrong thing happened", check the
  UI before the algorithm.** Two such reports in this batch reproduced as CORRECT at
  the store level: six near-identical 18px icon buttons in a row had Select-linked next
  to Loop and Select-all next to Invert, and Select-linked really does select every
  face of a one-piece mesh. The fix was making commands read as words, not touching the
  logic. Reproduce at the STORE level first — if it is right there, the bug is in what
  the user could see or press.
- **Prove a regression guard by BREAKING the code**: EDIT the fix out (put the old line
  back), run the suite, confirm the new check goes red, then restore. Both
  release-blocking fixes in 1.2.0 were validated this way (shift-select: 8 page errors
  and the set stuck at 1; the mesh gizmo: 0/15 vertices moved). A guard you have never
  seen fail is a guess. Do NOT use `git stash push -- <file>` for this: if that file is
  already committed the push saves nothing and the later `pop` takes an unrelated
  ancestor entry off the stack (it landed a `feature/specator-mode` stash in
  Controls.svelte as a conflict). Copy to the scratchpad + `git checkout HEAD --` when
  you need several files reverted at once.
- **Add a PREMISE check whenever the gesture can miss.** A drag of the object-list
  window took four attempts to actually move it — the top chrome covers that header at
  430px so every real-mouse grab hit a BUTTON, and synthesized `pointermove`/`pointerup`
  default `clientX` to 0, which docking.js reads as the left dock zone (it also PERSISTS
  that dock, so the next run starts wrong). The three real assertions passed the whole
  time; only `postDrag.left > preDrag.left + 100` exposed it. If a check depends on a
  gesture having landed, assert that it landed.
- **Drive the real INPUT PATH when the bug lives in a handler.** Shift-click
  multi-select broke inside `onPointerUp`; every store-level `selectObject` test
  stayed green. Project the object's world position (`helpers.projectPoint`) and use
  `page.mouse.click` with `keyboard.down('Shift')`, and count `pageerror` events
  while you do it — a swallowed exception is exactly what a store-level test misses.
- Some behaviour is genuinely NOT testable here and must be labelled an on-device
  check rather than faked: `(pointer: coarse)` (so the mobile view-mode default),
  GPU/driver bugs, and VR feel. Say so in the commit instead of writing a check that
  can only pass.

**Parallel lanes (multi-session work, 2026-07-21):** each session works in its own
`git worktree` (e.g. `../theprototype-lane-flow`) with its OWN dev server on its own
port, and points the suite at it via the `APP_URL` env override (helpers.cjs reads it):

```powershell
npx vite dev --port 5177 --strictPort --host   # from the worktree, background
$env:APP_URL='https://theprototype.app:5177/'; npm run e2e -- <name>
```

(`npx vite dev` directly — `npm run dev -- --port N` does NOT pass the flags
through on this npm version: it parses them as npm config, vite gets `dev 5177`
as a positional and binds a random free port over plain http.)

Assigned ports: main checkout 5173 (the user's), lane-c 5174 (mesh work 2026-08-09+
uses **5182** on that same worktree), lane-vr 5175,
lane-ui 5176 (SHADOWED 2026-08-02 — moved to 5186), lane-flow 5177, lane-aiphys 5178, lane-editmesh 5183. A fresh worktree has NO `certs/`, so vite serves plain
http until you run `npm run certs` — the suite's https URL then fails to connect.
Two-peer suites still meet on the signaling server
(now the self-hosted peerjs.theprototype.app box), so concurrent lanes' test peers
never collide (random ids). PORT-SHADOW TRAP: another process holding only
`[::1]:PORT` does NOT trip `--strictPort` (vite binds 0.0.0.0) — but
curl/playwright resolve localhost to ::1 and hit the STALE server (symptom: new
modules 404 to index.html, `__stores` missing new keys, or your edits "not
applying" while the suite runs old code). `netstat -ano` and check BOTH stacks
before blaming your build — and before trusting ANY lane server, prove it
serves YOUR code: `curl -sk https://localhost:PORT/src/lib/<file>.js | grep
<your-new-symbol>` (a stale pre-PATH-flip node-20 vite on [::1] burned a full
debug cycle in #15). Remember two-peer runs ALWAYS need the PEER_CONFIG env on
a localhost APP_URL — `helpers.connect` times out on the Approve button
otherwise (the app dials the local :9001 server that isn't running).

**This is the #1 false regression in a lane, so learn its shape (17-D, cost a
bisect): SEVERAL unrelated suites fail AT ONCE, every one of them on
`locator.click: Timeout … waiting for getByRole('button', { name: 'Approve' })`.**
That is not your diff — it is every TWO-PEER suite (undo, multi-select,
physics-joints, animated-models, module-sdk, scene-music …) dying inside
`helpers.connect` because nothing is listening on :9001. Check
`Test-NetConnection -ComputerName localhost -Port 9001 -InformationLevel Quiet`
BEFORE bisecting, then re-run with the self-hosted box:

```powershell
$env:PEER_CONFIG='{"mode":"custom","custom":{"host":"peerjs.theprototype.app","port":443,"path":"/peerjs","secure":true}}'
```

Starting a fresh dev server on another port is the cheap way to rule out server
degradation first; if the failures survive that AND cluster on Approve, it is the
signaling server every time.


## Two ways a green suite lies (both cost a user-visible bug in 17-E)

- **A component that CRASHED on mount is invisible to store-reading checks.** A
  duplicate `{#each}` key threw inside the Animation window; the pane stopped opening
  for real users while eight suites stayed green, because every check around it read
  `window.__stores` rather than the DOM. `pageerror` was logged and ignored. helpers
  now COLLECT page errors and `finish` FAILS on a render crash (`each_key_duplicate`,
  `effect_update_depth_exceeded`, `store.set is not a function`, …); `h.pageErrors(peer)`
  exposes them to a suite. So: **assert something RENDERED**, not only that a store
  changed — and when a feature has a window, check it still OPENS after your edit.
- **A SYNTHETIC event does not travel the path a real one does.** "The browser context
  menu must not appear" was asserted by dispatching `new MouseEvent('contextmenu')` and
  reading `defaultPrevented`; it passed for two rounds while the native menu kept
  appearing for the user, because `contextmenu` is DELEGATED by svelte and panel chrome
  swallowed it before the app root. Drive real gestures (`page.mouse.click(x, y,
  {button:'right'})`, `mouse.down({button:'middle'})`) and observe the outcome from a
  window-level listener. Same family as the older note that synthetic events aimed at
  delegated handlers need `{bubbles: true}`.
- Corollary: **prove a new guard can fail.** Put the bug back, watch it go red, restore.
  Both fixes above were confirmed that way (4 failures, then 3 slipped through).


