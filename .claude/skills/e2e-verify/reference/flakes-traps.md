# Flakes and traps: rules

Why a `tests/e2e` suite goes red (or green) for a reason that is not the feature. Harness facts (the 8-minute cap, dialogs, hooks, GPU launch for three pages) are in `tests/e2e/CLAUDE.md`.

## Timing

- **Wait on the thing you mean, never on a number.** A check whose deadline is a fixed `waitForTimeout` asserts the scheduler: poll the playhead, the stored record, the item count with `h.eventually`, then add a premise check pinning the window you waited into (`head >= 1.7 && head < 2`).
- **Await the promise an async seam returns.** `api.registerUnwrapBackend` returns one so nobody sleeps on registration; when a fixed sleep is load-bearing, look for the promise.
- **A negative assertion still needs a bounded settle.** Poll for the arrival of what must appear, then assert the full set on the finished state.
- **When the app fires and forgets a write, watch the record.** `createFolder` does not await `persistIndex`; the stored record is what a reload reads.
- **A first click that loads its module lazily takes over a second on a dev server.** A 900 ms wait then passes with nothing done. Wait on the outcome (toast, geometry, store).
- **If a check depends on when it ran, start from a known offset instead of sleeping into position.** A headless page ticks a few times a second, so "2.6 s into a 1 s loop" lands anywhere, sometimes on the lap boundary. Start playback with `{from: 2.4}` and act at once.
- **Settle between "the peer holds the node" and a trigger pulse.** `actionSeenAt` (`flowRuntime.js`) stamps first-seen at tick time, so a pulse minted before the peer's next tick is refused as stale and consumed. Wait for the hold premise, then about 600 ms.
- **Read a physics transient in the same page task as the edit.** A slow frame steps its whole backlog, so a spin set by `setNodeData` can start and die inside one frame; a later poll never sees it. Then wait on the durable effect (`flow-physics-nodes`).
- **Physics runs in real time.** Falls and settles take wall-clock seconds even on a throttled page; wait on the resting state, not a longer sleep.
- **Sample a flickering flag inside the page.** On a loaded host a hold or claim boolean flips between round trips: run a 50 ms `setInterval` loop inside one `evaluate`, and prefer behavioural asserts (did the box move) over one-shot state reads.
- **Poll for removal.** An element with `transition:slide` stays in the DOM through its out-transition, so `count() === 0` right after the click is false.
- **Release what you press.** A held key re-fires about three times a second and overwrites later actions.

## Frame rate and GPU

- **A rate, throttle, interval or per-frame assertion launches with `h.launch({ args: h.GPU_ARGS })`.** Plain `h.launch()` renders in software at a few frames a second and measures nothing.
- **Audio suites launch with `h.AUDIO_ARGS`.** Without a GPU the sampling loop catches only the decay tail, so thresholds do not transfer. `playing` is source state; no audible check exists.
- **A WebGPU suite launches with `h.WEBGPU_ARGS` and asserts `h.webgpuPremise(page)`.** Headless Chromium on macOS otherwise hands WebGPU the software fallback adapter, silently.
- **Do not drive a rate test with `setNodeData`.** Its own chain (mirror, autosave, serialize) is slow enough that few calls land, so the reading is its cost, not the throttle. Drive a node that changes by itself every frame (a `time` node).
- **Trust no pixel or timing number whose run did not print its GPU.**

## The dev server lies

- **Restart the server before believing a standing red.** After many edits it serves stale or doubled module instances: the DOM flips while the real store never moves. The tell is a symptom that vanishes after a meaningless edit. Do not commit that edit; restart and re-measure.
- **An A/B where both sides used one long-lived server proves nothing.** Use a second worktree of the base with its own fresh server, and take a second reading: the first page load on a cold server can fail by itself.
- **Prove the server serves your code.** Fetch a changed source file from it and grep a new symbol. `vite dev --port N` without `--strictPort` silently binds the next free port, and a stale process on the IPv6 loopback can answer `localhost` first.
- **An incomplete `node_modules` invalidates every number from that tree.** The app never boots and every suite dies in `setupPage`, on base and branch alike. Run `npm ci` and re-measure.
- **A suite with no click of its own that dies in `locator.click` died in a helper.** Usually `h.connect`: read its diagnostics (page errors, whether the connect chrome rendered) before your diff.
- **Let the server settle after the last edit, and never edit during a run.** A page loaded mid-transform is half mounted and a working feature reads as broken.

## State that bites

- **A context starts with clean storage; a reload keeps it.** Use the reload for persistence checks, and wait for a fire-and-forget IndexedDB write to land before `h.freshReload`, which aborts it.
- **`saveSnapshot` refuses to write an empty snapshot.** On a scene with no objects and no nodes autosave never writes and a dirty-state check fails on its premise: create one object first. `idbGet('latest')` returns the snapshot itself, not a wrapper.
- **`objectActions.selectObject` takes a uuid.** Passing the object is a silent no-op and the old selection stays.
- **`highlightFaceByTriangle` clears a selection the picked unit is not part of.** A set built with `faceEditSelectedTris.set(...)` is wiped when granularity resolves a bigger unit; pass `false` as the second argument when the selection is the subject.
- **Bound a probe loop by a real count.** `meshEdit.selectHandle(i)` past the end throws and kills the whole evaluate.
- **A search that mutates cannot also build.** `selectHandle(i)` replaces the selection each step: find all indices first, then select.
- **`PlaneGeometry` lies in XY.** "Out of plane" is z; check any axis assumption against the geometry three builds.
- **Pin the game-state premise before a section that depends on it.** A stale `game` message landing after a reset changes what later checks mean; assert or set the state first.
- **Clean a shared flow fixture on every peer.** `flowNodes.set([])` does not broadcast, so node sync pulls the graph back from the fuller peer a few seconds later (see `two-peer.md`).
- **A reached state is the person's state.** When a suite compares an editor with its runtime and the runtime is hidden on purpose, turn it on through the person's own control, never a test-only door.

## Node side and page side

- **`h.eventually` returns the check result, not the value it polled.** Binding its return gives `true` or `undefined` to later reads: await it for the wait, then read the state again.
- **A bare module specifier does not resolve inside `page.evaluate`.** `await import('fflate')` fails there: build the artifact in Node (`require`) and pass bytes through the evaluate argument (`packs`).
- **A pure helper needs no browser.** A `.test.cjs` can `await import(pathToFileURL('src/lib/x.js').href)`, count its own failures and `process.exit(1)` (`net-backoff`); `h.finish` needs a browser.
- **A scratch screenshot suite is deleted before commit.** The runner picks up every `*.test.cjs`.

## What headless cannot show

- **Pointer lock never engages in headless Chromium: spy the API, do not skip.** Patch `Element.prototype.requestPointerLock` and `document.exitPointerLock` to count calls, and assert attempts plus store transitions. Spy the prototype (not one canvas), and do not assert a call that cannot happen: with no lock held, a correct machine never calls `exitPointerLock`. To test a branch gated on a held lock, stub `document.pointerLockElement`. Play mode still toggles through `isLocked`.
- **Fake a gamepad with `Object.defineProperty(navigator, 'getGamepads', ...)`** returning a pad the test mutates.
- **Name what cannot be proven here as a manual check.** GPU driver faults, VR feel and frame pacing on a device: say so instead of writing a check that can only pass.
