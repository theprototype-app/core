# Known flakes and traps

Reference for the `e2e-verify` skill: read the part you need (grep the bold rule or the suite name), not the whole file. Older notes say `window.__stores`: that object is gone, read it as the test facade `window.__tp.test.v1`, reached from Node with `h.t(page)` (see `tests/e2e/CLAUDE.md`).

## Known flakes / traps

- **A trigger-edge action suite must SETTLE between "the peer holds the node" and the
  pulse** (21-F4). `actionSeenAt` records a node's first-seen at TICK time, so a stamp
  minted in the gap between the nodecreate landing and the peer's next tick is refused
  as stale AND consumed (measured: stamp 21618.485 vs seenAt 21618.489 — a 4ms race).
  Wait for the hold-premise, then `waitForTimeout(600)` before pulsing; a human press
  comes seconds after wiring, so the guard is correct and the suite adapts.
- **`h.connect(from, to)` dials FROM the first argument — and a connected peer's pill
  has no dial input** (it becomes the disabled "Connected to <host>" box). A late
  joiner must dial the host: `h.connect(C, A)`, never `h.connect(A, C)` — the wrong
  direction surfaces as `connect: could not fill the peer id`.
- **Who is the session host in a suite**: `h.connect(A, B)` has A dial and B approve,
  so B holds `sessionHost === null` — B is the writer/admin for anything host-gated
  (the abandon watch, Reset game). Assert gates against the right peer.
- **The shared game singleton can race a test's wipe** (21-F2's 1-in-3 flake): a stale
  `game` message landing after a reset changes what later checks MEAN. Pin the
  game-state premise (assert or explicitly set it) before any section whose
  assertions depend on it — the racing write must not be able to reinterpret them.
- **An assertion whose deadline is a `waitForTimeout` asserts the SCHEDULER as much
  as the feature — and that is what a "flaky suite" almost always turns out to be.**
  Every standing red cleared before the 1.5.0 tag (PR #142) was this one shape: a
  fixed sleep racing something asynchronous, never a code defect. `animation-markers`
  looked tick-rate sensitive for weeks; measured, the playhead tracks wall-clock TO
  THE MILLISECOND, and what lags is the pulse reaching its Counter on the NEXT flow
  tick — so a marker at 1.5s lands at ~1.59s and the suite read at a flat 1600ms,
  about 10ms of margin. `explorer` slept 1200ms while a per-file import landed at
  ~1.2s and ~2.0s. `view-mode` gave the shadow catcher 600ms when it comes back
  through a dynamic import costing ~1.2s cold in dev.
  The cure is never a bigger number. **Wait on the thing you actually mean** — the
  playhead, the stored IndexedDB record, the item count — and add a PREMISE CHECK
  pinning the window you waited into (`head >= 1.7 && head < 2`: past both markers,
  short of the wrap). The premise check is what keeps the loosened wait honest, and
  what tells you next time whether a failure is timing or behaviour.
  Two sub-rules that fell out of it: a negative assertion ("the unsupported file is
  skipped") still needs a bounded settle, so poll for ARRIVAL of what must appear and
  then assert the FULL set on a finished state; and when the app fires and forgets a
  write (`createFolder` does not await `persistIndex`), watch the RECORD rather than
  sleeping — it is the thing the reload actually reads.
- **A first click that loads its module dynamically pays ~1.2s in dev**, which is long
  enough to make a 900ms wait pass while nothing has happened — and long enough that a
  real user thinks the button is dead. Wait on the OUTCOME (the toast, the geometry,
  the store), and if the feature is user-facing consider PRIMING the import where the
  affordance appears (the Inspector does it while a spline is selected).
- **Before believing any standing red, restart the dev server.** Three suites
  (`prefabs`, `mesh-edit-materials`, `uv-materials`) were carried as a "known cluster"
  with a shared cause. The shared cause was real but external: none of them contains a
  `locator.click` of its own — their only clicks come from `h.connect` — and all three
  are green on a freshly restarted server. The A/B that "proved pre-existing" ran both
  sides against the same long-lived server, which lies identically to both.
  `h.connect` self-diagnoses now (the peer, its collected page errors, whether the
  connect chrome rendered) so this class names itself instead of surfacing as a bare
  30s timeout. When a suite that touches no UI dies on a `locator.click`, the click is
  in a HELPER — read the helper before reading your diff.
- **A suite can die two thirds of the way through and nobody notices.** `explorer`
  crashed on a null `#explorer-list` at its dock section; everything after it — folder
  CRUD, cascade delete, the sidebar splitter, persistence — had not run in a long
  time. A red you have learned to ignore is not one failing check, it is every check
  BELOW it silently not running. Read how far the output got, not just its last line.
- **A two-peer failure is signaling until proven otherwise.** The default PeerJS
  cloud goes flaky/rate-limited under a long verification run: `pong` failed
  with ZERO changes to it, then passed immediately under
  `PEER_CONFIG='{"mode":"custom","custom":{"host":"peerjs.theprototype.app","port":443,"path":"/peerjs","secure":true}}'`.
  Re-run with PEER_CONFIG before believing a two-peer red — and before blaming
  your diff.
- **Probing indices past the end of a collection can THROW, killing the whole evaluate.**
  `meshEdit.selectHandle(i)` for an out-of-range `i` dereferences `handles[index]`, so a search
  loop bounded by a guessed 400 died where one bounded by the vertex count did not. If a probe
  loop is how the test finds its target, bound it by something real.
- **A search that MUTATES cannot also build.** Finding handles by calling `selectHandle(i)` and
  watching the proxy REPLACES the selection on every step, so searching while building a
  multi-selection destroys what it just built (0 selected, silently). Find all the indices
  first, then select.
- **`PlaneGeometry` lies in XY, not XZ** — a flat test grid spans x/y and "out of plane" is z.
  Worth double-checking any axis assumption against the geometry three actually builds.
- **`highlightFaceByTriangle` HEALS a stale selection by clearing it** (`healStale`, default
  true): if the picked unit is not a subset of the current selection, the selection is emptied.
  Building a set with `faceEditSelectedTris.set(...)` and then highlighting one of its members
  therefore WIPES it whenever granularity resolves a bigger unit — an inset cap is coplanar
  with its ring, so Face granularity resolves all ten triangles and the heal fires. Pass
  `false` when the selection is the thing you mean.
- **Three peers is the practical ceiling on a loaded box**: `setupPage`'s
  `waitForFunction` waiting for `window.__stores` times out booting a THIRD
  page while suites run back to back (dungeon/dungeon-play stop there). Not a
  product bug; give the box a rest or run the suite alone.
- **Pointer Lock is DENIED in headless Chromium** ("Unable to use Pointer Lock
  API"), so anything gated on it (possess `mouseLook`, play-mode camera swap)
  cannot be proven here — say so and hand it to the user's manual check.

- **Connect / open-core (#14)**: `connect-states.test.cjs` drives the pill state
  machine single-page by STUBBING the dead-signaling peer (`peer.open=true` +
  `peer.connect=(id)=>({peer:id,open:false,on(){},close(){},send(){}})`) so a dial
  flows without a server. `open-core-m1.test.cjs` loads the reference plugin
  (`static/cloud-plugin-example.js`) via `localStorage.cloudPluginUrl='/cloud-plugin.js'`
  + `freshReload`, then asserts the seams (`window.__stores.cloudHooks.canApply`,
  `profileSlot`/`drawerSlot` are functions, mounted DOM). The flowbite avatar Dropdown
  is flaky to open headlessly — assert profile mounts at the STORE level, not by
  clicking `#avatar-menu`. The DRAWER mount renders on the connect drawer's ROOMS tab,
  not under the chevron (which opens on Info and keeps the last tab): reach it with
  `#connect-rooms-button`, the Connect-pill shortcut that exists only while `$drawerSlot`
  is set — which is also what keeps that check from passing vacuously. A `transition:slide` element stays in the DOM through the
  ~200ms out-transition — poll with `eventually`, don't assert `count===0` immediately.
- **HMR churn makes runs LIE** (cost ~4 cycles in #16-Q5): a page that loads while
  vite is still re-transforming just-edited modules gets a half-mounted app —
  components that exist in the source simply are not there, so a WORKING feature
  reports broken (three runs "proved" the camera preview dead; a fresh run passed
  untouched). Let the server settle a couple of seconds after your last edit, never
  edit during a run, and treat a red run that started right after a save as
  unproven. When store reads disagree with what you see, add a COMPONENT-side debug
  hook and compare the two (below).
- **#20: the tell for a stale server is a change that "fixes" things for no reason.**
  Toggling a setting failed to render its component; adding an UNRELATED debug element
  to that component made it work. Nothing about that element could matter, and that is
  the signature — the edit forced a re-transform. On a freshly restarted server the
  original code was correct at every width from 1280 to 400. So when a symptom vanishes
  after a meaningless edit: do NOT commit the edit, restart, re-measure, and report
  honestly that you could not reproduce rather than claiming a fix you cannot show.
- **A DAY-LIVED server escalates that to stale DUAL MODULE INSTANCES** (19-A P0):
  `bind:checked={$faceAutoApply}` flipped the DOM checkbox while the app's real
  store never moved — the component was bound to a SECOND faceEdit instance from
  an older transform. The deterministic-looking probe signature (click reaches
  the element via `elementFromPoint`, DOM state flips, store frozen) is THIS, not
  a broken binding. Two rules: **restart the verification server after heavy
  editing and before the final battery** — kill by port
  (`Get-NetTCPConnection -LocalPort N … | Stop-Process`), relaunch DETACHED
  (`Start-Process cmd /c "npx vite dev --port N --strictPort --host > log 2>&1"`),
  wait ~14s, then curl-grep a NEW symbol off the served file to prove it serves
  your code; and **an A/B where both sides ran the same long-lived server proves
  nothing** — pristine HEAD fails identically for environmental reasons, so
  "reproduces on HEAD" only means "pre-existing" when the server was fresh for
  both sides.
- First run after adding a dependency: vite re-optimizes and reloads mid-test — rerun.
  Lazy wasm (rapier) needs a throwaway prewarm page first (see physics.test.cjs).
  Physics sims run REAL-time since #12 (fixed-timestep accumulator) — falls/settles
  take wall-clock seconds even under a throttled rAF; don't compensate with huge waits.
- **Machine saturation**: headless pages can run at ~4fps with timers ~1.8x slow when
  the host is loaded (dozens of user Chrome processes — do NOT kill them). Symptoms:
  timeouts on waits that "always worked", missed one-shot flag reads. Cures: generous
  `eventually` windows, BEHAVIORAL asserts (did the box move) over one-shot state
  reads, and for flags that flicker (hold/claim booleans) an IN-PAGE sampling loop
  (`setInterval` 50ms inside one `evaluate`) instead of round-trip polling.
- **Large plain-number arrays blow binarypack**: `conn.send` with a ~40k-element plain
  array throws "Maximum call stack size exceeded" — and `broadcast()`'s try/catch
  SWALLOWS it, so the message silently never leaves. Send raw bytes instead
  (`new Float32Array(arr).buffer`) and normalize on receive (meshgeo/terrain do this).
  If a big payload "never arrives" in a test, suspect this before the network.
- **A capability headless does not have is asserted by SPYing the browser API, not
  by skipping.** Pointer lock never engages in headless (requestPointerLock rejects,
  pointerlockchange never fires), so 21-E3 patched `HTMLCanvasElement.prototype
  .requestPointerLock` and `document.exitPointerLock` to COUNT calls: the machine is
  then asserted by its ATTEMPTS plus its store transitions. Two traps inside that:
  spy the PROTOTYPE, never `querySelector("canvas")` (DungeonMinimap renders a hidden
  canvas first — the grabFrame trap), and do not assert a call that cannot happen
  (with no lock ever HELD, a correct machine must NOT call exitPointerLock — the
  first version of that check asserted the opposite and went red on working code).
  Same recipe for gamepads: `Object.defineProperty(navigator, "getGamepads", …)`
  returning a fake pad the test mutates.
- **A svelte store emits its CURRENT value on subscribe**, so a log that means "what
  happened during the cycle" must subscribe AFTER the state that starts it. 21-E3's
  "isLocked never left true" check read `["null","true"]` and failed on correct code
  because the subscribe itself replayed the pre-play value.
- **A tolerance must be sized to the BUG, not to the noise.** The "resume does not
  jump the pause gap" check first used 0.35 rad, which 200ms of legitimate motion
  already exceeds; the bug it guards replays the whole ~1.5s span (~3 rad). Pick the
  band from the failure magnitude, then confirm a correct run sits well inside it.
- **A contract with two halves needs both pinned.** 21-E3 made Tab drive the HUD ring
  ONLY under a held lock; the suite asserts bare Tab does NOT cycle AND that it does
  with `document.pointerLockElement` stubbed to the renderer canvas. Pinning one half
  lets the other regress silently.
- **Clean a shared fixture on EVERY peer.** `flowNodes.set([])` does not broadcast, so
  nodesync sees the emptier peer and pulls the graph BACK a few seconds later — a
  section that wiped only peer A found C's old nodes reappearing mid-run (and with a
  guard removed, that alone reproduced the bug the section was built to test, from a
  route it never set up). Wipe every peer, push after each write, and assert the node
  list as a premise.
- **A held key keeps acting.** A `down`-edge keypress re-stamps ~3/s while held, so a
  synthesized keydown never released keeps re-applying its action (one un-released
  KeyP overwrote a Resume AND the game ending). Release what you press.
- **`/create box` re-seats the object after the call returns and stamps
  `userData.physics = {mode:"dynamic", mass:1}`** — a box used as a "floor" falls,
  which reads exactly like the feature under test being broken.
- **A peer cannot approve a connection request while in play mode** — the Approve
  button renders and the click times out. Approve first, then press play.
- **The definitive worktree A/B, when a red might be yours.** `git stash` is unsafe
  in this repo (see the never-stash-pop rule) and the same-server A/B lies. Instead:
  `git worktree add ../theprototype-ab origin/release/next --detach`, `npm install`,
  start it on a spare port, and run the suspect suite there. Two notes from doing it:
  the worktree has no `certs/` (gitignored), so it serves **http**, not https — use
  `APP_URL=http://localhost:<port>/`; and the FIRST run on a cold server can fail at
  `page.goto` for no other reason, so take a second reading before you conclude
  anything. Remove it with `rm -rf` + `git worktree prune` when done. Used 21-D to
  attribute `script-nodes` and `flow-object-embed` — both fail IDENTICALLY on base.
- **A suite that compares an editor against its RUNTIME breaks the day the runtime is
  deliberately hidden.** 21-D5 stopped painting the HUD in the viewport while the HUD
  editor is open, which invalidated `hud-editor`'s artboard-vs-live rect comparison
  and `hud-inputs`' control queries — neither was a regression, both were suites
  asserting the old contract. Reach the state you need through the USER's own control
  (there, `hudPreviewInViewport`, which the eye toggle writes), never a test-only door.
- **Check what your own earlier sections already did to the fixture.** Two 21-D reds
  were pure test premises: a "creates the reader" check failed because an earlier
  section had already created that reader (the refusal was CORRECT), and a "sets its
  value" check failed because an earlier section had already set it, so the press
  flipped it back. Assert the CHANGE, or use a fixture the earlier sections did not
  touch.
- Pre-existing flakes (reproduce on a clean base — don't chase them into your diff):
  add-menu search-Enter + right-tap, sound-node Play overlap, connect-overlay
  querySelector, scene-music byte-push timing. To PROVE a failure is pre-existing:
  `git stash push -u`, run the suite on HEAD, `git stash pop`.
- **`explorer-files` (2026-08-22): fails INSIDE A BATCH, passes ALONE.** "the editor is
  dark ()" then "Ctrl+S saves back" — a fixed 1200 ms wait where it should wait on
  `.cm-editor`, so a loaded machine misses CodeMirror's lazy load. A/B-proven on an
  untouched base by three independent runs. `explorer-drop`'s last check is the
  documented hidden-canvas trap (it aims a synthetic DragEvent at
  `document.querySelector('canvas')`, which is DungeonMinimap's hidden one) and comes
  and goes the same way. Neither belongs to your diff; both deserve their own ticket.
- **A lane worktree with an INCOMPLETE `node_modules` invalidates every number you
  measure there.** Missing `@shaderfrog/core` breaks import-analysis on
  `shaderBackends.js`, so the app never boots (every suite dies in setupPage's
  `waitForFunction`) and svelte-check reads **387/62 instead of 385/62 on BOTH base and
  branch** — an A/B run there "proves" nothing in either direction. `npm install` in the
  worktree and re-measure. Same family as the stale-dev-server rule above.
- **`--noproxy '*'` is REQUIRED for curl on this box**, and lane URLs are
  `https://localhost:<port>/` — a system proxy swallows loopback requests (they hang,
  then return nothing, which reads exactly like a dead server), and the
  `theprototype.app` hosts mapping is commented out.
- **A suite section that SAVES or ADDS OBJECTS perturbs its neighbours.** One guard
  inserted mid-file broke four later checks at once: its `/create box` broke a "four
  objects are open" premise, and its save moved `currentLevel` away from the scene a
  later restore section reasons about. Put such a section LAST, and give it its own
  fixture NAME — a sibling section built its own `Depot` and asserted a single-hash
  history that a second `Depot` would have poisoned.
- **A counterfactual can fail for a CORRECT implementation — check that first.** The
  guard for "version files are stamped with their own date, not the export moment" was
  first written as "no entry is dated near now", which goes red on correct code because
  the NEWEST version genuinely was saved seconds ago. What the bug actually produces is
  two entries sharing ONE date, so the check is that the two DIFFER. Measure the quantity
  the bug changes, never one it merely correlates with.
- KNOWN failing suites in the localhost env (2026-07-28, proven identical across a
  full old-deps/new-deps baseline comparison — treat as the dirty baseline, not
  regressions): the drag-drop-SIMULATION cluster (explorer-drop, explorer,
  packs-drop) + user-modules (setup crash),
  dock-sidebar-inset, layout, panels, script-nodes, and a few
  two-peer timing suites (module-sdk, scene-music, physics-kinematic,
  physics-discoverability, roadmap-13-notifications-notes, scene-assets,
  view-mode, vr-passthrough). `node-search` came OFF this list in #16-P2 — two of
  its assertions were stale (they demanded menus never scroll and are never
  height-capped, which a later change deliberately reversed). When a "known
  failing" suite blocks you, check whether it is asserting the OLD contract. That
  includes assertions YOU wrote earlier in the same session: 17-D's "no hinge
  button until vertices are picked" went red the moment the fix deliberately made
  that button always-visible. Fix the assertion, not the code — and replace it with
  one that still bites (there: pressing the button with nothing picked must change
  no origin).
- `add-menu` documents its own flake in a comment at the failing line (a right-tap
  that does not open the viewport menu) — the fastest proof that a failure is not
  yours is still `git stash push -u` → run → `git stash pop`.
- **Added to the dirty baseline 2026-08-18** (21-A), each proven by running the SAME
  suite in a PRISTINE sibling worktree on its OWN freshly started server and diffing the
  PASS/FAIL lines — the only A/B that means anything (see the day-lived-server trap):
  `flow-customnode-io` (1 check — "a stale snapshot cannot resurrect the pruned edge"),
  `flow-object-embed` (`locator.dblclick` timeout). Two
  worktrees is what makes this cheap — you never touch the tree under test, so there is
  no stash to pop and no chance of the "restart fixed it" confound.
- **"PRE-EXISTING" IS A DIAGNOSIS ABOUT THE ENVIRONMENT, NOT A VERDICT ON THE CHECK —
  AND `open-core-m1` SPENT TWO MONTHS ON THIS LIST BECAUSE OF THE DIFFERENCE.** Its one
  red was A/B'd honestly every time (identical on pristine 1.14.0, 18 identical PASS/FAIL
  lines across two worktrees) and every lane correctly moved on — but identical-on-base
  only rules out YOUR diff. Here the check had simply been asserting a superseded
  contract since the day after it was written: it opened the connect drawer with the
  chevron and demanded the plugin's section, and the very next commit (4b7b8cf) made the
  drawer TABBED and moved that mount behind the Rooms tab. `git log --follow` on the
  suite against `git log` on the component answered it in one look. So when a red is
  pre-existing, spend the two minutes asking WHEN it started and WHAT changed then; a
  red nobody reads is a suite nobody reads.
- Long full-suite runs: the Bash tool caps at 10 min — launch the runner DETACHED
  (PowerShell `Start-Process node -ArgumentList 'tests\e2e\run.cjs ...'` with
  output redirects) and poll/Monitor the log. A dev server started via the Bash
  tool DIES with the session — start it detached the same way.
- Phase-comparison asserts between two peers: two sequential evaluates skew ~150ms —
  tolerances ≥0.6 for fast oscillations, or compare Promise.all-sampled values.
- Overlays intercept clicks (properties drawer covers right ~320px; modals block all;
  the hud pill floats over the flow drawer's bottom-center; an open floating window
  can cover another window's resize corner — close it first).
- `requestPointerLock` rejects in headless — code catches it; play mode still toggles
  (`isLocked.set(true)` drives play-mode logic incl. the dungeon spawn + minimap).
- PowerShell mangles emoji AND em-dashes rewriting files; inline `node -e` quoting
  breaks in PS — write scratch `.cjs` files and run them with node. The Bash tool's
  `cd` leaks into the SHARED shell cwd — `Set-Location` back to the repo root before
  git/npm in PowerShell.
- Suites assume a clean session per context (fresh IndexedDB/localStorage); reloading a
  page keeps them — used deliberately for persistence tests (prefabs, user modules,
  Explorer, themes). Two idb traps in persistence tests: fire-and-forget idb writes
  (sleeve slot capture) are ABORTED by an immediate reload — settle ~800ms before
  `freshReload`; and a store gated behind a "loaded once" flag never fills on the
  debug-hook's SECOND module instance — call its loader explicitly after the reload
  (idempotent on the single-instance path; vr-sleeve.test does both).
- Flowbite Toggle inputs are `sr-only` — click the wrapping `label`, not the input.
- File drops: build a `DataTransfer` in `evaluate` and `dispatchEvent(new DragEvent('drop', …))`;
  a known-good 1×1 PNG base64 is in explorer-drop.test.cjs (Image tolerates broken
  PNGs but `createImageBitmap` does not). For an OS FILE drop (not an internal payload),
  `dt.items.add(new File([bytes], name, {type}))` populates `dt.files` (packs-drop.test).
- **Downloads**: capture an `a.click()`/blob download with
  `const [dl] = await Promise.all([page.waitForEvent('download'), <trigger>]); const p =
  await dl.path();` then read/parse `p` (gltf-export-selection, modules-manager). Works
  headless; `dl.suggestedFilename()` gives the extension.
- **Responsive / mobile**: `page.setViewportSize({width,height})` per test (or a
  `browser.newContext({viewport, hasTouch:true, isMobile:true})` for a throwaway
  screenshot). Layout gated by `@media (max-width:…)` shows once you resize — but
  `@media (pointer: coarse)` and any JS `window.matchMedia('(pointer: coarse)')` gate
  (force-dock, undock-hide, side-dock disable, the mobile drag-to-place path) **cannot be
  emulated** on a desktop headless browser (`hasTouch` sets `maxTouchPoints`, not the
  primary-pointer media). So width-based responsive CSS is testable; coarse-pointer /
  touch-gesture behavior is an **on-device manual check** (state it clearly, like VR).
  You CAN still measure width-gated CSS vars (`getComputedStyle(document.documentElement)
  .getPropertyValue('--connect-bottom'|'--controls-inset'|'--dock-inset')`) and element
  geometry (`getBoundingClientRect`) to verify docking/sheet math at a given width. Custom-
  chrome context menus can't be right-clicked via Playwright actionability — dispatch it in
  page context: `el.dispatchEvent(new MouseEvent('contextmenu',{clientX,clientY,bubbles:true}))`
  (packs-explorer); a menu opened this way replaces any prior one.
- **Exact svelte-check delta**: `git stash push -u` (includes new files), run
  `npx svelte-check` for the true HEAD baseline, `git stash pop` — the machine output
  DOUBLE-escapes path separators (`src\\lib\\…`), so filter with `\\\\` in the regex.
- Audio suites work headless (launch args allow autoplay); `soundEntries()` exposes the
  live chains — `playing` is source-state, no audible check possible.
- After a reload, NEVER `waitForSelector('canvas')` — it matches the HIDDEN
  `#dungeon-minimap` canvas and times out. Wait on the hook instead:
  `waitForFunction(() => !!window.__stores?.<someLib>, { timeout: 20000 })`.
- Custom-chrome buttons (mesh popup mode switch, peers trigger…) can fail Playwright's
  actionability checks under overlapping fixed layers — click in page context:
  `page.evaluate(() => document.querySelector('#x').click())`.
- "Did it broadcast?" asserts don't need a second peer (the public cloud is the
  slowest, flakiest layer): swap the peers store with a capture stub —
  `peers.set({ ...original, send: (m) => captured.push(m) })` — and RESTORE the
  original after. Never `peers.set(null)`: Player.svelte reads `$peers.peer` and
  throws. Reserve real two-peer runs for receive-path/handshake coverage.
- `objectActions.selectObject(uuid)` takes a **UUID** — passing the object no-ops
  silently and the previous selection stays.
- VR follower panels early-return their POSE task when `!renderer.xr.isPresenting` (so
  they sit at the origin), but they still MOUNT: set the panel's open store, wait a
  tick, and traverse its registered group (`__stores.vrControls.vrEditGroup` /
  `vrSettingsGroup`, or a globalScene traverse) for the named `vr<x>-*` control meshes;
  drive actions via `vrControls.executeVRMenuAction(...)`, not controller rays.
  Controller-by-handedness resolves via `controller.userData.handedness` — a test fakes
  a hands↔controllers reorder by setting `getController(0/1).userData.handedness` (reach
  the renderer via the `globalRenderer` store) then asserting `controllerIndexFor`
  follows the hand, not the slot.
- A **bare module specifier** (`await import('fflate')`) does NOT resolve inside
  `page.evaluate` — the page has no vite resolver there. Build such artifacts in the
  Node side of the `.cjs` test (it can `require('fflate')`) and pass bytes in via an
  `evaluate` arg (e.g. generate a glb in the page → return `Array.from(bytes)` → zip in
  Node → pass the zip array back → reconstruct a `File`). See packs.test.cjs.
- WebXR hand JOINTS are not on `renderer.xr.getHand(slot).joints` by app slot reliably —
  read via threlte `useHand('left'/'right').current?.hand.joints` (keyed by handedness).
  Cross-peer hand presence: send a real `{type:'vrhands', left:{pos,rot,joints:[75]}}`
  from A over the mesh and assert B renders A's `<peerId>-hand-<side>` group (25 joint
  spheres) — a manual send bypasses the on-device capture CI can't do (vr-peer-hands-net).
- Pure helpers (no DOM) unit-test headless WITHOUT a browser — a `.test.cjs` can
  `await import(pathToFileURL('src/lib/x.js').href)` the ESM module directly and assert
  (the runner just `node`s each file; see net-backoff.test.cjs). Track PASS/FAIL locally
  and `process.exit(1)` on failure (helpers.finish needs a browser).
- svelte-check delta hunting: `npx svelte-check --output machine | grep <yourfile>`;
  baseline 2026-08-18 = **388 errors / 62 warnings** (419 -> 417 at B5 -> 391 when 17-A
  moved the demo modules out -> 388 when #20 annotated Scene's `marqueeStart`) (drifts
  down as flowbite/typed code is removed — hold whatever it currently is, RATCHET IT
  DOWN when a change legitimately removes errors; add no NEW; the release.yml gate
  hardcodes the numbers — update it when the baseline moves). **RE-MEASURE ON A PRISTINE
  WORKTREE before gating anything on the number in a plan** — a plan written a week
  earlier said 391/62 while the tree was already at 388, and "held the baseline" would
  have been a lie in both directions. To attribute a delta, diff PER-FILE counts against
  a pristine sibling worktree rather than eyeballing the total:
  `npx svelte-check --output machine | grep 'ERROR "' | sed 's/.*ERROR "\([^"]*\)".*/\1/' |
  sort | uniq -c` on both, then `diff` — that is what found a +1 hiding inside a file
  that already had pre-existing errors. Note: in the big
  JS-mode `.svelte` files (Scene.svelte) `@param {T}` JSDoc on a function is NOT honored —
  give the param a default (`slot = 0`) to force the type, and prefer explicit locals
  over dynamic string-indexing of a typed object (both tripped the baseline in N5). Runes-mode `.svelte` files
  (any `$state`) must use `onclick`/`oninput` — the `on:` directive adds deprecation
  WARNINGS that count against the baseline. a11y warnings count too: focusable divs use
  `tabindex="-1"` + `.focus()`; click/drag containers take a targeted `svelte-ignore`.
- Screenshot-driven design checks reuse the harness: a throwaway `_shot.test.cjs` does
  `setupPage`, seeds state via `window.__stores` (e.g. `explorer.createFolder`,
  `explorer.importFiles([new File([...],'a.txt')])`), opens the panel, then
  `page.locator('#explorer-list').screenshot({ path: <scratchpad>/x.png })`. Read the PNG
  to eyeball it, then DELETE the throwaway (never commit a machine-specific scratchpad
  path). The runner only matches `*.test.cjs`.

- **A suite that BUILDS a graph with `flowNodes.set()` has not sent anything.** Only the
  `nodesHandler` entry points broadcast; the store mirror writes `flowGraphs` locally.
  The peer DOES catch up through nodesync's periodic hash compare, which is what makes
  this so nasty: the assertion fails by a LITTLE and intermittently (a Counter pulsed
  before the peer held the graph read 2 where the author read 3), so it reads as a real
  off-by-one in the feature. Push explicitly and WAIT for the peer to hold it:
  `sendNodes(peerId)`, then poll the peer's `flowNodes` for your ids before doing
  anything else, and keep that as a `premise:` check so the next reader sees why.
- **Do not drive a rate test with `setNodeData`.** It is not throttled, but the chain
  behind it (mirror -> flowGraphs -> autosave markDirty -> serializeGraphs) is heavy
  enough that only about **5 of 50 calls at 40ms** landed inside 2s. A "the store only
  wrote 5 times" reading was measuring setNodeData's cost, not the throttle under test.
  Drive something that changes ON ITS OWN every frame (a `time` node) instead.
- **`saveSnapshot` refuses to write an EMPTY snapshot** ("never overwrite a good
  snapshot with emptiness"), so on a scene with no objects and no nodes autosave never
  writes, `isDirty()` never settles, and a dirty-subscription test fails on its own
  premise. Create one real object first — that is the premise, not decoration. And
  `idbGet('latest')` returns the snapshot ITSELF, not a wrapper.
- **The node editor's scope FOLLOWS THE SELECTION, so creating an object before opening
  the dock shows that object's (empty) OBJECT graph.** Every DOM read then comes back
  empty and it looks like the editor failed to render. `deselectObject()` first and
  assert `activeGraphId === 'scene'` as a premise.
- **A window-level BUBBLE listener cannot observe an event your own handler
  `stopPropagation`'d** — and stopping it is often part of the contract, so the check
  "the browser menu was prevented" came back with an EMPTY event list while the feature
  worked perfectly. Register at window **CAPTURE**, keep the event OBJECT, and read
  `defaultPrevented` after the dispatch has finished (it is a live property, so a
  `preventDefault` called downstream still shows). Assert the propagation stop
  separately with a bubble-phase counter that must read 0.
- **`h.launch()` gives you a ~2.5fps page; `h.launch({ args: h.GPU_ARGS })` gives you 60.**
  See the GPU_ARGS note in the first section — anything asserting a rate, a throttle, an
  interval or "per frame" behaviour needs the GPU args or it measures nothing.


