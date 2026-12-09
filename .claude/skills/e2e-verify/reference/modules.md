# Suites for modules that live outside this repo

Reference for the `e2e-verify` skill: read the part you need (grep the bold rule or the suite name), not the whole file. Older notes say `window.__stores`: that object is gone, read it as the test facade `window.__tp.test.v1`, reached from Node with `h.t(page)` (see `tests/e2e/CLAUDE.md`).

## Repo-external modules (theprototype-app/modules)

**17-A moved dungeon/piano/avatar/essentials/car OUT of core**, so several core
suites now depend on installing a module from the sibling checkout. Use the
committed helper rather than hand-rolling it:

```js
if (!require('fs').existsSync(h.moduleZipPath('dungeon'))) {
	console.log('SKIP: ../theprototype.app-modules zips not built');   // never FAIL
	await h.finish(browser); return;                                    // a fresh clone has none
}
await h.installModule(A, 'dungeon');
await h.installModule(B, 'dungeon');   // EVERY peer — see below
```

- **Every peer needs it, including the late joiner.** A peer without the module
  cannot rebuild from the replicated `{seed, params}` — determinism IS the
  netcode, so the state sync alone is not enough. Forgetting peer C is the
  failure mode (`dungeon.test`/`dungeon-play` both hit it).
- `npm run pack -- --all` in the modules repo builds the zips the helper reads.
- The **User tab's accessible name carries a count** ('User (3)') since 17-A —
  match it as `getByRole('tab', { name: /^User/ })`, never `exact: true`. The
  tabs are `role="tab"`, not buttons (a button-role query silently never
  matches — that was the long-standing user-modules failure).
- flowbite `Toggle` renders an **sr-only** checkbox: click the wrapping
  `label`, and give the toggle an id when a card carries more than one.

**Two ways a lane server lies about which code it serves, both hit in one session.**
`vite dev --port N` has no `--strictPort`, so a lane started while N is busy silently
binds N+1 — and a later lane can then answer on the port you meant for a third. A suite
pointed at it verifies committed HEAD with none of the edits under test. Separately,
`TaskStop` on a backgrounded `npm run dev` reaps npm and leaves the vite CHILD listening,
so the port answers 200 after a "successful" kill and the build that follows runs against
a live server. Before trusting a lane: `netstat -ano | grep :PORT` to map port -> pid, and
`curl -sk https://localhost:PORT/src/lib/<file>.js | grep <your new symbol>` to prove it
serves YOUR code. Kill with `taskkill //PID n //F`.

**Flipping a check that RECORDED a limitation is where wrong premises hide.** When core
fixed DEVX #18, three collectible checks had to invert — and the first attempt went red
for reasons unrelated to the feature: an asserted `=== 1` collided with whatever earlier
sections had left collected and with where the round clock was, and a "shared collect"
check picked a gem an earlier section had put on `scope: player`, where the pulse staying
local IS the feature. Two rules came out of it: assert the PROPERTY (the joiner agrees
with the HOST) and read the reference value at run time rather than pinning a literal, and
SELECT a fixture by reading its state rather than by guessing which one it is. Flip, never
delete — a deleted section is a silent regression, an inverted one fails loudly if the
limitation comes back.

**R3a: a MECHANIC that leaves core takes its suite coverage with it, and the split is
not at the click.** When collectibles v3 became a module, the collectible RECIPE went
with it — but the chain it built stood on core PRIMITIVES (perRound/whilePlaying/
perPlayer/respawn) that still need covering, so the 7-node builder survives as
`h.makeCollectibleChains(peer, uuids, opts)` in helpers.cjs: same nodes, same
handle-qualified edge ids, ONE `flownodes` entry per batch, returning the old
`{built, skipped, variable, respawn, perPlayer, entries}` plus `chains[].ids` so a
check can read latch state straight out of `flowValues`. Three rules learned doing it:

- **Derive counts from the LATCHES, and filter their ids against the LIVE graph.** With
  `collectcount` gone, total/collected/left comes from each chain's Latch value — and a
  `wipe()` or a scene TRAVEL must drop those chains from the total, or a later section
  inflates. game-presence/peer-variables/game-loop-v3 all do the filter.
- **Flip a removed UI to its COUNTERFACTUAL rather than deleting the section.** The old
  recipe-menu/dialog checks now assert core exposes no `gameRecipes`/`recipeDialog` and
  that `addBinding(el, 'showleft')` answers `{ok:false, reason:'unknown action'}`. A
  deleted section is a silent regression; an inverted one fails loudly if the thing
  comes back.
- **Assert the module-facing seam in CORE, the real click in the MODULE repo.** The
  Modules manager renders cards only for core modules and installed USER records, so an
  inline `initModules` module has NO card — a `getByRole('button')` for its
  `registerMenu` entry waits the full 30s. Core drives the registered entry's own
  action (the same function the card calls); the module's own flight clicks the button.

For a module with no committed suite, drive it through the REAL install path in a
scratch script, then assert its scene-root group / behavior, and simulate a
PEER's ops via `__stores.moduleSDK.applyModuleMessage({type:'module', moduleId,
...})` (the real applier path, no cloud dependency). Fresh browser CONTEXT per
run — installed user modules persist in storage.


