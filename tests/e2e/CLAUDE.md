# tests/e2e: guidance for agents

Loaded when you read files in this folder. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## Committed Playwright suites
Files: `tests/e2e/run.cjs:57` (`main`), `package.json:22` (`e2e` script)
- `tests/e2e/` holds the committed Playwright suites. Run them with `npm run e2e`; pass suite names to run a subset.
- Suites are `.cjs` files. Why: the package is `"type": "module"`.

## Host Chromium switches: E2E_CHROMIUM_EXTRA_ARGS
Files: `tests/e2e/helpers.cjs:257` (`launch`), `tests/e2e/helpers.cjs:277` (`launchArgs`)
- `tests/e2e/helpers.cjs` `launch()` appends `E2E_CHROMIUM_EXTRA_ARGS` (space-separated): a host's own Chromium switches, set in that machine's lane env. Never set them in app code and never in a suite.
- The Mac's value is `--disable-features=WebRtcHideLocalIpsWithMdns`. Why: two headless pages there meet only over host candidates.
- Every `--disable-features=` (the suite's and the host's) is folded into one switch. Why: Chromium keeps only the last one and Playwright emits its own.

## When a suite counts as green
Files: `scripts/ci/battery-desk.cjs:128` (`attemptOk`), `tests/e2e/helpers.cjs:1338` (`finish`), `tests/e2e/battery.json`
- A suite is green only with rc 0 and no `FAIL` line (`battery-desk attemptOk`, for every verdict; `counts` counts `FAIL\b` lines only).
- A lane suite ends in `h.finish(browser)`. Why: a suite that ends in a bare `browser.close()` exits 0 after a failed check.
- Proof summaries grep `fail~[1-9]` as well as `rc`.
- A lane suite is listed in `tests/e2e/battery.json` in its own PR (the batteryDesk unit test checks the list).
- Suites listed in `tests/e2e/battery.json` with the AI tools wave: agent-mesh-words-110, agent-named-parts-110, agent-mesh-session-110, mesh-kernel-fixes-110, agent-scene-check-110, agent-data-eyes-110, agent-data-eyes-2-110, agent-reference-110(b), connector-reference-110(b), connector-reference-peer-110, agent-style-story, agent-tour-110, agent-arrange-110, agent-context-110, agent-defects-110, agent-live-edits-110, connector-prefs-110, agent-list-since, puck-chips-c7.

## Suite traps: connect switch, lazy confirm question, port 6000
Files: `src/components/menu/connect/ConnectClaude.svelte:122` (`#connect-claude-switch`)
- The connect switch is `#connect-claude-switch`. Do not press the older id; seven suites once still did and went red.
- The confirm question is lazy: a suite waits for it (5 s) and never samples after a fixed 400 to 900 ms.
- Port 6000 is a Chrome unsafe port (ERR_UNSAFE_PORT): lanes on ports 6000 to 6005 skip 6000.

## Agent eval harness and its mock
Files: `tests/agent-eval/run.mjs:98` (`isRead`), `tests/agent-eval/run.mjs:86` (`inner`), `tests/agent-eval/mock-connector.mjs:232` (`case 'list_hud'`)
- The eval harness has one `inner` field (the fine tool's own argument names, for a family call one level in) that serves every `with` (a list means all of them), plus `do` (play_mode) and `state` (show).
- `isRead` folds in `personToolReads` and play status.
- The eval mock has one `case` per tool. Why: two lanes each added `case 'list_hud'`, the first shadowed the second, and every play row saw a scene with no HUD.
- Eval baseline recorded with these rules: 94 of 98 (81 of 98 one release earlier).

## Headless GPU screenshots can miss textured kit meshes
Files: `tests/e2e/helpers.cjs:138` (`GPU_ARGS`)
- A headless GPU screenshot (ANGLE/Vulkan, RADV) can miss textured kit meshes while the canvas read inside the final render call shows them. Compare frames with an in-render read, or on the software backend.
- kit-instancing's same-picture check read 39 % different once under load and passed alone.

## A vite started inside `e2e-slot` holds both e2e locks
Files: none (general rule)
- A vite started inside `e2e-slot` inherits fds 8/9 and holds both machine-wide e2e locks. Start a dev server from a plain shell with `8>&- 9>&-`, never from inside an e2e-slot command.

## Three-page suites launch on the GPU backend
Files: `tests/e2e/helpers.cjs:138` (`GPU_ARGS`)
- A third software-GL page boots past setupPage's 30 s: it waits in shader links behind two pages saturating the shared SwiftShader process. Three-page suites launch on the GPU backend (`h.GPU_ARGS`; modules: `E2E_GPU=1`), where all three boot in under 2 s. Root cause still owed.

## `--use-angle=gl` is SwiftShader on Linux
Files: `tests/e2e/helpers.cjs:140` (`ANGLE_BACKEND`)
- The authoring script uses helpers.cjs's per-platform backend and prints its GPU. Trust no card size or pixel number whose run did not say which GPU it was.

## The runner kills a suite at 8 minutes
Files: `tests/e2e/run.cjs:14` (`CAP_MS`)
- A suite cut by the 480s cap prints a FAIL line naming the cap and run.cjs exits non-zero. Split the suite on measured per-section runtime; never raise the shared budget. Why: that hides the next suite to outgrow it.
- `npm run e2e -- explorer-mounts` matches both split files; use `explorer-mounts.test` for one.
- Never pipe a suite run through grep; redirect to a file and grep that. Why: the pipe destroys the `FAIL <check>` lines.
- Several suites at once taking thousands of seconds is saturation, not a result: rerun serially.

## SessionsManager and Explorer test hooks
Files: `src/components/menu/SessionsManager.svelte:771` (`.session-row`), `src/lib/bottomDock.js:72` (`bottomDockActive`), `src/stores/appStore.js:83` (`explorerClose`)
- Only list rows carry `.session-row` (a grid card is `.session-card` alone), and the view is a remembered pref: pin it with `#session-view-list` first.
- Pair an absence check (`count() === 0`) with a presence check on the same element. Why: alone it passes against a row that never rendered.
- `bottomDockActive` is namespaced on the debug hook (`__stores.bottomDock.*`), not spread like appStore.
- The Explorer identity chip exists only while the Explorer is mounted, and a click on its opener toggles: drive `explorerClose` + `bottomDockActive`.

## Vite watches tests/; a fresh worktree has no certs; the scratchpad is shared
Files: `tests/` (watched), `certs/` (gitignored)
- Do not edit or delete a test file while a suite runs. Why: Vite watches `tests/` and the run dies with `<vite-error-overlay> intercepts pointer events`.
- A fresh worktree has no `certs/`: copy localhost.crt/.key from another checkout. Why: vite then serves plain HTTP and every https fetch reads 000, like a dead server.
- Use unique filenames in the session scratchpad. Why: parallel agents share it.

## A suite seconds under the 480s cap is a coin
Files: `tests/e2e/scene-isolation.test.cjs`, `tests/e2e/connect-states.test.cjs`
- Move a section to a cheaper suite (the dial-ask mechanics went to connect-states on the one-page stub); do not trim waits to sneak under.

## A dialog left open shields every later click
Files: `src/components/menu/SessionsManager.svelte` (Sessions picker dialog)
- Close a dialog explicitly. Why: later unrelated clicks time out.
- Escape needs focus inside: after a focused button unmounts, focus falls to `<body>` and no dialog handler gets the key. Click the real Close; test Escape where focus is still in.

## A non-modal dialog has no role attribute
Files: `src/components/menu/Settings.svelte:547` (`modal={false}`)
- Query the `dialog` element; `[role="dialog"]` matches nothing. Why: app modals are `modal={false}` (`dialog.show()`) so chrome above `--z-modal` stays clickable; only `ConfirmModal` is truly modal and gets `aria-modal`.

## addItemFromBytes is content-hash addressed
Files: `src/lib/explorer.js:901` (`addItemFromBytes`)
- Vary fixture bytes. Why: the same bytes seeded twice are one item, so the copy's folder is empty.

## A double-click on a tree row also fires two clicks
Files: `src/components/editors/Explorer.svelte:8100` (`#packs-folder`)
- `#packs-folder` toggles on `ondblclick` and navigates on `onclick`: after expanding, go back to where you were.

## A taller window pushes its controls under the Controls HUD
Files: `src/components/editors/FilePreviewWindow.svelte`
- Restore the height or move the window before clicking low in it. Why: at 760px the transport strip sits under the bottom chrome (`<p title="Rotate (2)"> … intercepts pointer events`).

## A modal left open is a full-viewport click shield
Files: none (general rule)
- Close what you open; on a click timeout print `document.elementFromPoint` first. Why: the reported interceptor is just whatever is under the cursor.

## A check cannot drive a UI that exists only for real records
Files: `src/lib/moduleSDK.js:69` (`initModules`)
- The Modules manager shows cards for core modules and installed user records only; an inline `initModules` module has none and `getByRole('button')` waits 30s.
- Split at the seam: core asserts the registered menu entry's action; the DOM click lives in the module repo's flight.

## A `/create box` fixture is dynamic and is re-seated
Files: none (general rule)
- `/create box` re-seats the object after the call returns and stamps `userData.physics = {mode:'dynamic', mass:1}`. A box used as a floor falls. Park it kinematic or static, or move it after the re-seat settles.

## Approve a connection before entering play mode
Files: none (general rule)
- In play mode the Approve button renders but the click times out. Approve first, then enter play.

## The debug hook is one table of named rows
Files: `src/lib/debugHooks.js:25`, `src/lib/debugHookRegistry.js:19` (`registerDebugHook`), `tests/unit/debugHooks.test.js`
- `src/lib/debugHooks.js` has one row per hook, `['name', () => import('./x')]`, name and loader on the same line. Order does not matter, `'*'` spreads a module's exports (the three stores), names are unique, a merge of two sets of rows is a plain union.
- No positional tails in App.svelte (a `Promise.all` import list, a destructured parameter list, the `window.__stores` object). Why: a missing binding shifted every later one onto the wrong module with no error.
- Vitest `debugHooks` checks uniqueness, the one-line shape, that every loader file exists, and that no tail is back.
- Code holding an object can call `registerDebugHook(name, obj)` instead.

## Suites talk to `window.__tp.test.v1`, not `__stores`
Files: `src/lib/testFacade.js:27` (`TEST_V1_RENAMED_EXPORTS`), `src/lib/debugHooks.js:872` (`installDebugHooks`), `tests/e2e/helpers.cjs:1859` (`t`), `scripts/check-e2e.cjs:346`, `scripts/e2e-facade-codemod.cjs`
- `installDebugHooks` publishes a read-only, live facade (`src/lib/testFacade.js`) over the hook table. `window.__stores` is gone; the `check:e2e` rule stores-alias fails a suite that reads it.
- Renaming an export a suite reads, or moving a hook: add one row to `TEST_V1_RENAMED_EXPORTS` / `TEST_V1_MOVED` and touch no suite (`backStack.backStackState` is now `backStackSnapshot`).
- A write to the facade throws. Stub through the module.
- From Node, `h.t(page)` = `{ready, run(fn, arg), get(path), call(path, ...args)}`.
- Port an old suite with `node scripts/e2e-facade-codemod.cjs --write <file>`. It keeps pre-install semantics: `X.__stores.y` throws before the install, `X.__stores &&` is undefined.
- battery.json `rendererNeutral: {suite: true}` marks renderer-neutral suites (`scripts/ci/gpu-neutral-suites.cjs`). Never `desk.gpu`, which means needs-a-GPU.

## `h.connect(from, to)` dials from the first argument
Files: `tests/e2e/helpers.cjs:493` (`connect`)
- A late joiner dials the host: `h.connect(C, A)`. Why: a connected peer's pill has no dial input, so the fill times out on the disabled "Connected to <host>" input.

## A suite reaches a user-reachable state the way a user does
Files: `src/lib/hudDocs.js:119` (`hudPreviewInViewport`), `tests/e2e/hud-editor.test.cjs`, `tests/e2e/hud-inputs.test.cjs`
- The HUD is not painted in the viewport while its editor is open. `hud-editor`'s artboard-vs-live rect comparison and `hud-inputs`' control queries turn the preview on through the eye toggle's own store, not a test-only door. Why: a suite comparing an editor against its runtime breaks when the runtime is hidden on purpose.

## A leftover ThemedSelect popup can cover the thing under test
Files: `src/components/ui/ThemedSelect.svelte`
- The portaled popup closes on pointerdown, so `document.body.click()` does not dismiss it. Close it with a real pointerdown, and assert `elementFromPoint` is the intended target before any synthesized drag. Why: a long popup covers rows later sections drag, and real-mouse checks read as broken features.

## A suite section that saves or adds objects goes last, under its own scene name
Files: none (general rule)
- Why: mid-file, its `/create box` broke a later "four objects are open" premise and its save moved `currentLevel` off the scene the restore section reasons about. A second `Depot` would poison a sibling's single-hash history.

## A pixel threshold against the base colour depends on the object's uuid
Files: `src/lib/palette.js:23`
- `palette.js` derives each object's colour from its uuid, so a threshold against "the base" varies per run: a red-multiply's r:g swing was 1.42->1.52 on a reddish cube, 0.86->1.09 on a blue one.
- Compare two graph colours on the same object, and a shadow response to the base's own in the same channel.
- Neutralise the base colour at setup (one metric went from a 20-38 spread to a stable 82.3).

## A crash on mount is invisible to a suite that only reads stores
Files: `tests/e2e/helpers.cjs:1092` (`pageErrors`)
- helpers.cjs collects each `pageerror`, `finish` fails the run on a render crash, and `h.pageErrors(peer)` exposes them.
- Never key an `{#each}` by a value that can repeat. Why: a duplicate key throws (two animation keys share a time mid-drag) and took the Animation window down under eight green suites.

## A brief keystroke cannot be caught by a settled store read
Files: `src/lib/voiceChat.js:314`
- Probe Ctrl+V by holding it and recording whether the mic ever opened. Why: with `keyboard.press` the keyup resets the flag.
- Probe bare V first. Why: the first `getUserMedia` outlasts a short hold, so an unwarmed probe passes vacuously.

## Headless e2e cannot reach a signaling server: stub the dial
Files: `tests/e2e/wire-proto.test.cjs:41`
- `peer.open` stays false and `peer.connect` returns undefined. To drive the dial state machine: `Object.defineProperty(p.peer,'open',{value:true}); p.peer.connect = (id)=>({peer:id,open:false,on(){},close(){},send(){}})`.

## Aim a click at a surface point, not a projected point under the mesh
Files: `tests/e2e/terrain-carve.test.cjs:241` (`aimAtSurfaceOf`), `tests/e2e/helpers.cjs:925` (`projectPoint`)
- A world point at y = 0 is under a terrain: `projectPoint([-7, 0, -7])` gave a pixel the app's raycast resolved to nothing (`hits []`), and a pick that hits nothing exits by design.
- Cast down onto the target, project the surface point, then verify `elementFromPoint` is the canvas and the app resolves that pixel to the intended object (`aimAtSurfaceOf`). Why: the properties drawer covers the right of the viewport whenever anything is selected.

## A section that measures change must re-seed what earlier sections consumed
Files: `tests/e2e/terrain-carve.test.cjs:302` (`reseedHills`)
- Re-apply the input (`reseedHills`) at the top of each such section. Why: an idempotent op leaves later sections nothing to change, and they read zero.
- Take the undo-depth baseline immediately before the gesture, not before setup that also records entries.

## Pose an XR controller in a test only after `matrixAutoUpdate = true`
Files: `tests/e2e/vr-hud.test.cjs:78`
- `renderer.xr.getController(i)` returns the target-ray Group with `matrixAutoUpdate = false` (WebXRManager writes its matrix per frame). Setting `.position`/`.quaternion` + `updateMatrixWorld(true)` leaves `matrixWorld` at identity, so ray picks fire from the origin. Set `controller.matrixAutoUpdate = true` first; the app path is unaffected.

## Vite HMR module identity: reach singletons through the debug hook
Files: `src/lib/debugHooks.js:1`
- A page-side `import('/src/lib/x.js')` can bind a second module instance once vite timestamps the app's copy (empty stores, false fails). Use the debug hook table through the test facade (`window.__tp.test.v1`, never `window.__stores`); add a row to `$lib/debugHooks.js` when a test needs a new module.

## A phone layout bug needs an isMobile context
Files: `tests/e2e/toolbar-edit-positions.test.cjs:213`
- `hasTouch: true` gives `(pointer: coarse)` but not the mobile viewport; only `isMobile: true` (page scale, mobile meta-viewport) does. Before saying "cannot reproduce headlessly", add a page with `{ hasTouch: true, isMobile: true, deviceScaleFactor: 2.7 }`. Why: the profile-menu drift showed only with `isMobile`; plain `hasTouch` was clean from 320 to 1280.

## HMR churn and a long-lived dev server make runs lie
Files: `src/components/CameraPreview.svelte:39` (`window.__cameraPreviewDebug`), `src/components/Outline.svelte:690` (`__outlineDebug`), `src/components/menu/MeshToolOptions.svelte:225`
- Let vite settle a couple of seconds after the last edit before trusting a red. Why: a page loaded mid-transform has half-mounted components.
- When store reads disagree with what is seen, add an opt-in component-side hook (`window.__cameraPreviewDebug`, like `__outlineDebug`) and compare.
- A day-lived server serves dual module instances: `bind:checked={$faceAutoApply}` flipped the checkbox while the real store never moved (a second faceEdit instance). Restart the server after heavy editing and before the final battery (kill by port, detached relaunch, curl-grep a new symbol).
- Never trust an A/B where both sides used the same long-lived server. Why: both lie identically, so an environmental failure reads as pre-existing.

## New deps reload the first page once; rapier needs a prewarm page
Files: none (general rule)
- vite re-optimizes new deps on first page load (one reload): rerun once. Lazy wasm (rapier) needs a throwaway prewarm page.

## .peer-watch and .spectator-exit are each worn by two buttons
Files: `src/components/menu/Users.svelte:1240`, `src/components/menu/Toasts.svelte:484`
- `.peer-watch` is Watch and also the join-a-peer's-camera button (`.peer-watch.peer-preview`, shown while that peer previews a camera). The bare class can join the camera and read the right answer for the wrong reason. `.spectator-exit` has the same shape.

## A perRound latch count reads 0 the instant the round ends
Files: `src/lib/flowRuntime.js:407` (`retiredByRound`)
- Assert the trigger log, folded to seconds of day as `retiredByRound` does. Why: the Infinity cutoff means polling `flowValues` for "all N lit" catches one publish only.

## A mesh name with a space arrives underscored on the peer
Files: `tests/e2e/game-dungeon-realms.test.cjs`
- `Entrance plinth` syncs as `Entrance_plinth` (a light keeps its space). Assert a peer's objects by uuid (`game-dungeon-realms`); graphs bind by uuid.
