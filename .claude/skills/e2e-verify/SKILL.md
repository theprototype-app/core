---
name: e2e-verify
description: Verify a theprototype.app change end to end with Playwright. How to run and write a committed tests/e2e suite, the rules that keep a check honest, the test facade, two-peer runs, and the definition of done. Use before committing any feature or fix that a person can see.
---

# E2E verification for theprototype.app

This file is the short version: enough to run a suite, write one, and know when you are done.
The detail lives in `reference/` next to this file and in the guidance files. Read the one part
you need (grep the bold rule or the suite name), never a whole reference file.

| You need | Read |
|---|---|
| Rules for this folder (traps, harness facts, when a suite is green) | `tests/e2e/CLAUDE.md` (loads with the folder) |
| Testing rules that span areas | `src/lib/guidance/testing.md` |
| Which suite covers a feature | `reference/suites.md` |
| The assertion rules with the case that taught each one | `reference/assertions.md` |
| UI anchors, real-mouse gesture recipes, mesh and render-count checks | `reference/page-recipes.md` |
| Two and three peers, late joiners, voice, signalling config | `reference/two-peer.md` |
| A suite that fails in a way you do not understand | `reference/flakes-traps.md` |
| Suites for modules outside this repo | `reference/modules.md` |
| Explorer, preview windows, sessions, shared library, rooms | `reference/explorer-preview-sessions.md` |
| "Which eye sees it" pictures in VR | `reference/vr-screenshots.md` |

The reference files keep older notes as written. Where one disagrees with `tests/e2e/CLAUDE.md`
or with the code, the code wins, then the guidance file.

## Run a suite

Suites are `tests/e2e/<name>.test.cjs` plus `helpers.cjs` (`.cjs` because the package is
`"type": "module"`). They need a dev server: `npm run dev` (https, repo `certs/`, node 24 or newer).

```
npm run e2e -- ping drawing      # by name: the normal way during development
npm run e2e                      # every suite, one after another: hours, a battery job, not a lane job
npm run check:e2e                # static rules for suites (no browser)
node --check tests/e2e/<name>.test.cjs   # before you queue anything
```

- Your own worktree, your own dev server, your own port: `APP_URL=https://localhost:<port>/ npm run e2e -- <name>`.
  Suites share one server and one signalling service, so they run one at a time per server.
- Two-peer and three-peer suites need `PEER_CONFIG` (the signalling server as JSON); see `reference/two-peer.md`.
- Never run `npm run build` while a dev server watches the same worktree: the run then tests a half-written app.
- The runner stops a suite at 8 minutes and prints a `FAIL run.cjs:` line. Split a long suite; never raise the cap.
- Green means exit code 0 and no line starting with `FAIL`. Count rows with `grep -c '^PASS'` and
  `grep -c '^FAIL'`; a bare `PASS` also matches summary lines.
- A red suite on your branch: run the same suite on the base before you blame your change, with the
  same number of runs on both sides.

## Write a suite

Every change a person can see adds a suite here, or extends one, in the same commit, and updates
any suite its UI change breaks. List a new suite in `tests/e2e/battery.json` in the same PR.

```js
const h = require('./helpers.cjs');

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');      // init script, hydration, peer id
	const t = h.t(A.page);                           // the test facade, from Node

	const count = await t.run((v1) => {            // runs in the page; v1 is the facade
		let n;
		v1.objectsGroup.subscribe((g) => (n = g?.children.length))();
		return n;
	});
	h.check(count === 0, 'premise: the scene starts empty');

	await A.page.locator('#play-button').click();    // drive the real control
	await h.eventually(() => t.get('isLocked'), (v) => v === true, 'play mode is on'); // get() reads a store once

	await h.finish(browser);                         // the only correct ending
});
```

`h.t(page)` is `{ready(), run(fn, arg), get(path), call(path, ...args)}`: `run` evaluates `fn(facade, arg)` in
the page, `get` returns the value at a dotted path (a store is read once), `call` awaits the function there.

- **End in `h.finish(browser)`.** A suite that ends in `browser.close()` exits 0 after a failed check.
- **`h.check(ok, label)` is the only thing that counts.** A `console.log` row is a diagnostic, not a check.
- **`h.eventually(fn, predicate, label, timeout)` returns the check result, not the value it polled.**
  Read the value again if you need it.
- **`h.connect(from, to)` dials from the first argument.** A late joiner dials the host: `h.connect(C, A)`.
- Helpers worth knowing: `projectPoint(page, [x, y, z])` (world point to screen pixel for a real click),
  `freshReload(peer)`, `pageErrors(peer)`, `toastShown`, `grabFrame` / `centeredClip` / `frameDelta` /
  `framePixelsOffColor` (pixels), `installModule(peer, id)`, `GPU_ARGS`, `fixtureMissing`, `sectionNotRun`.
  The full list is the `module.exports` line at the end of `helpers.cjs`.

## The test facade is the only test API

`helpers.setupPage` turns the debug hook on. The app then publishes `window.__tp.test.v1`: a
read-only, live view over one table of named hooks (`src/lib/debugHooks.js`, one row per hook).
`window.__stores` is gone, and `check:e2e` fails a suite that reads it.

- **Never `import('/src/lib/x.js')` from page code to reach a singleton.** After a hot reload the page
  holds a second copy of the module with empty stores, and the check fails for no reason.
- **A module your suite needs is missing from the facade: add one row** to `src/lib/debugHooks.js`
  (or call `registerDebugHook(name, obj)` from code that holds the object) as part of your change.
- **A write to the facade throws.** Stub through the module that owns the value.
- **Renaming an export a suite reads:** add a row to `TEST_V1_RENAMED_EXPORTS` / `TEST_V1_MOVED` in
  `src/lib/testFacade.js` and touch no suite.

## Rules that keep a check honest

A check that cannot fail is not a check. Each rule below has its story in `reference/assertions.md`.

1. **Prove the guard can fail.** Put the bug back, watch the check go red, restore. For a fix that
   replaces a heuristic, compute the old answer in the test and assert the two differ.
2. **Add a premise check before any gesture that can miss.** A click that lands nowhere, a fixture
   that did not load, a texture that never decoded: every later check then passes with nothing under it.
3. **Drive the real input path when the report is about input.** `page.mouse` and `page.keyboard`, not
   a store write and not a synthetic `MouseEvent`: delegated handlers and panel chrome do not see those
   the way a person's click arrives.
4. **Assert that something rendered, not only that a store changed.** A component that crashed on
   mount is invisible to a store read. `finish` fails on a collected render crash; when a feature has a
   window, check that it still opens.
5. **Tell "did not fire" from "fired and did nothing".** Instrument the silence: count the calls.
6. **Measure the part that moves, in one unit, inside a tight band, from a start state that forces the
   change.** A whole-mesh average, a mean colour or a loose tolerance hides a local loss. For pixels,
   count changed pixels.
7. **A fixture must be something the real code can consume and the loader can rebuild.** Two picks of
   the same bytes are the same content hash, so the second assignment is a no-op.
8. **An idempotent operation leaves later sections nothing to measure.** Re-seed what earlier sections
   used up. A section that saves or adds objects goes last, under its own scene name.
9. **Await the promise an async seam returns; do not sleep on it.** A fixed wait is a coin on a loaded
   host.
10. **Scan the whole toast stack and the whole list, never only the last entry.**
11. **Reach a state the way a person does.** A nav button toggles, some panels cannot be open
    together, rows exist only inside an expanded section, a leftover popup or modal covers the next
    click. Scroll into view before `boundingBox()`.
12. **Test the flow the person described, not the tidy one.** A store-level replay must run the whole
    handler sequence or it proves nothing.
13. **Geometry that was rebuilt: check that it is watertight.** A buffer-level metric cannot see a
    shattered mesh. A fresh `BoxGeometry` is indexed: 8 positions, not 24.
14. **A flake claim needs the same sample size on both sides,** and a regression is isolated with an
    A/B against the base, not with an absolute number.

## Two peers

Anything that replicates is verified with two real pages, and with a third that joins late:
connect the third page after the mutations and assert that the handshake state arrived (objects,
nodes, annotations, joints, module state, environment, music, custom definitions). Drive mutations
from the joiner as well as from the host. Approve the connection before entering play mode. Recipes,
the signalling config and the voice flags are in `reference/two-peer.md`; the build-side checklist
for a replicated feature is the `peer-feature` skill.

## Definition of done

- The feature's suite is green, and so is every suite your UI change touched.
- `npm run build` passes (with the dev server stopped or from another worktree) and the build stays
  within its file limit.
- `npm run check` adds no new error (the floor is `check-baseline.json`).
- `npx vitest run` is green for the units you touched; `npm run check:e2e` and `npm run check:wording` are green.
- Replication changed: a two-peer check and a late-joiner check exist.
- VR feature: the extracted math and state are covered headlessly, and the on-device feel is named as
  the owner's manual check.
- The proof line you report is the exit code plus the anchored `^PASS` and `^FAIL` counts, from a
  log you kept.
