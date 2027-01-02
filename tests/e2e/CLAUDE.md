# tests/e2e: rules

For anyone editing a suite, `helpers.cjs`, `run.cjs` or `battery.json`. How to run and pick a suite is in the `e2e-verify` skill.

## When a suite counts
- **End every suite in `h.finish(browser)`.** A suite that ends in a bare `browser.close()` exits 0 after a failed check; green means rc 0 and no `FAIL` line. (`helpers.cjs`: `finish`; `scripts/ci/battery-desk.cjs`: `attemptOk`)
- **List a new suite in `tests/e2e/battery.json` in the same PR.** Unit test `batteryDesk` fails on a `*.test.cjs` that is neither listed nor excluded with a reason.
- **Mark a renderer-neutral suite with `rendererNeutral: {suite: true}`, never `desk.gpu`.** `desk.gpu` means needs-a-GPU. (`scripts/ci/gpu-neutral-suites.cjs`)
- **Split a suite that nears the 8 minute cap; never raise `CAP_MS` or trim waits.** The cap is shared, and a suite seconds under it passes by chance. (`run.cjs`)

## Harness
- **Read the app through `window.__tp.test.v1` (`h.t(page)`), never `window.__stores` or a page-side `import('/src/lib/x.js')`.** A page-side import can bind a second module instance under vite (empty stores, false fails). `check:e2e` fails the old alias. (`src/lib/testFacade.js`)
- **A suite that needs a new module adds one row to `src/lib/debugHooks.js`: `['name', () => import('./x')]`, on one line.** No positional import tails in App.svelte: a missing binding shifts every later one onto the wrong module with no error. Unit test `debugHooks`.
- **Renaming an export a suite reads: add a row to `TEST_V1_RENAMED_EXPORTS` or `TEST_V1_MOVED` and touch no suite.** The facade is the stable contract. A write to the facade throws: stub through the module.
- **Host Chromium switches come only from `E2E_CHROMIUM_EXTRA_ARGS`, never app code or a suite.** `launchArgs` folds every `--disable-features=` into one switch because Chromium keeps only the last. (`helpers.cjs`: `launch`)
- **Use `h.GPU_ARGS` for a GPU launch; never hard-code `--use-angle=gl`.** That is SwiftShader on Linux. (`helpers.cjs`: `ANGLE_BACKEND`)
- **Launch a three-page suite on the GPU backend.** A third software-GL page waits in shader links behind the shared SwiftShader process and boots past `setupPage`'s 30 s.
- **Compare frames with an in-render canvas read or on the software backend.** A headless GPU screenshot can miss textured kit meshes that the render call shows.
- **Read `h.pageErrors(peer)` when a mount can crash.** A crash on mount is invisible to a suite that only reads stores; `finish` fails on a render crash.
- **Do not edit or delete a file under `tests/` while a suite runs.** Vite watches it and the run dies with a `vite-error-overlay` click interception.
- **Do not use port 6000 for a dev server.** Chrome refuses it (ERR_UNSAFE_PORT).

## Peers
- **`h.connect(from, to)` dials from the first argument: a late joiner is `h.connect(C, A)`.** A connected peer's pill has no dial input, so the fill times out.
- **Headless pages cannot reach a signaling server: stub the dial.** Set `peer.open` true and replace `peer.connect` with a fake conn. (`connect-states.test.cjs`)
- **A two-page "in phase" check compares clocks, not poses.** Two evaluates read frames rendered far apart under load: read the clock and the wall time in one task per page.
- **Approve a connection before entering play mode.** In play the Approve button renders but its click times out.
- **Assert a peer's objects by uuid.** A mesh name with a space arrives underscored on the peer. (`game-dungeon-realms.test.cjs`)
- **Qualify `.peer-watch` and `.spectator-exit`.** Each class is worn by two buttons (`.peer-watch.peer-preview` joins a camera), so the bare class can pass for the wrong reason.

## UI traps
- **Close every dialog or popup you open, by its real Close.** A dialog left open shields later clicks.
- **Probe a viewport point in the phase you click in, and print `document.elementFromPoint` before reading handler code.** A pixel found empty while a panel is closed may be covered when it reopens.
- **A synthesized grip starts on a real selected point whose pixel is the canvas and clear of every handle.** A point under chrome or a higher-priority handle starts another gesture.
- **Assert native-menu blocking with real right-clicks and a window listener reading `defaultPrevented`.** A synthetic `contextmenu` event passes while the menu still appears.
- **Test Escape only while focus is inside the dialog.** After a focused button unmounts, focus falls to `body` and no dialog handler gets the key.
- **Query the `dialog` element, not `[role="dialog"]`.** App modals are `modal={false}`; only `ConfirmModal` gets `aria-modal`.
- **Dismiss a `ThemedSelect` popup with a real pointerdown.** `document.body.click()` does not close it, and a long popup covers rows a later section drags.
- **Wait for the lazy confirm question (up to 5 s); never sample after a fixed delay.**
- **Pin the sessions view with `#session-view-list` before using `.session-row`.** Only list rows carry it and the view is a remembered pref. (`SessionsManager.svelte`)
- **Pair an absence check with a presence check on the same element.** `count() === 0` alone passes against a row that never rendered.
- **Drive the Explorer through `explorerClose` and `bottomDockActive`.** A click on its opener toggles, and its identity chip exists only while mounted. `bottomDockActive` is namespaced on the hook (`bottomDock.*`).
- **Do not drive a UI that exists only for real records.** The Modules manager has no card for an inline `initModules` module: assert the registered menu entry's action instead.
- **Reach a user-reachable state the way a user does.** The HUD is not painted while its editor is open: turn the preview on through `hudPreviewInViewport`, not a test-only door. (`hud-editor`, `hud-inputs`)
- **Reproduce a phone layout bug with `{hasTouch: true, isMobile: true}`.** `hasTouch` alone gives a coarse pointer but not the mobile viewport.
- **Probe a brief keystroke by holding it and recording whether the state ever changed.** With `keyboard.press` the keyup resets the flag. Warm `getUserMedia` first or a short hold passes vacuously.

## Fixtures and assertions
- **Park a `/create box` used as a floor as static or kinematic.** `/create` re-seats the object after the call and stamps dynamic physics, so it falls.
- **Vary fixture bytes.** `addItemFromBytes` is content-hash addressed: the same bytes twice are one item.
- **Put a section that saves or adds objects last, under its own scene name.** Mid-file it breaks later object-count and `currentLevel` premises.
- **Re-seed what earlier sections consumed, and take the undo-depth baseline right before the gesture.** An idempotent op leaves later sections nothing to change. (`terrain-carve.test.cjs`: `reseedHills`)
- **Aim a click at a surface point and verify it.** A projected point under a mesh raycasts to nothing; check `elementFromPoint` is the canvas, since the properties drawer covers the right side while anything is selected. (`terrain-carve.test.cjs`: `aimAtSurfaceOf`)
- **Never threshold a pixel against an object's base colour.** `palette.js` derives it from the uuid, so it varies per run: compare two colours on the same object or neutralise the base at setup.
- **Set `controller.matrixAutoUpdate = true` before posing an XR controller.** Otherwise ray picks fire from the origin. (`vr-hud.test.cjs`)
- **Assert a perRound latch from the trigger log, not by polling `flowValues`.** The count reads 0 the instant the round ends. (`flowRuntime.js`: `retiredByRound`)

## Dev server
- **Let vite settle after an edit, and restart a long-lived server before a final run.** A page loaded mid-transform is half mounted, and an old server serves dual module instances. An A/B on one such server proves nothing.
- **Rerun once after adding a dependency; prewarm lazy wasm (rapier) on a throwaway page.** Vite re-optimizes on first load and reloads the page.
