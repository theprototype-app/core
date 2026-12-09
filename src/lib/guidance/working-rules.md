# working-rules: guidance for agents

Rules for this topic, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## `a ?? b + '/'` is `a ?? (b + '/')`
Files: `tests/e2e/helpers.cjs:1378` (`MODULES_REPO`)
- Parenthesize a `??` whose result is concatenated. Why: the MODULES_REPO env override in helpers.cjs lost its trailing slash and every suite "had no zips".

## A blanket shape rename hits every key of that shape
Files: none (general rule)
- Rename by the owning key (`spawn: { pos:`), and author once after any rename. Why: unifying `play.spawn {pos}` to `{position}` with a textual `{ pos: [` replace also rewrote the level defs' camera `view: {pos}`, and the authoring script died in the page (`reading '0'`).

## Parallel branches numbering one list from the same base collide
Files: none (general rule)
- A merge that auto-resolves a numbered list silently duplicates ids: read it. Example: three branches each appended DEVX-REQUESTS rows from #26 and the merge had to renumber them.

## Two changes can each be correct and compose wrong
Files: `src/components/editors/Explorer.svelte:3243` (`placeStillThere`)
- Test a value's shape, not a hand-kept list of names: `placeStillThere` asks "not uuid-shaped and not a `vol:` key" and walks every pinned root. Why: it listed the pseudo-roots by name, another branch pinned `deletedlog`, git merged clean and the list was one short.
- Run the battery on the merge, not only the branches. Why: neither branch's suite can see it.

## Number(v) || 1 reads zero as no value
Files: none (general rule)
- Guard with `Number.isFinite`, not `Number(v) || 1`, wherever 0 is legal. Why: an opacity slider at zero snapped to full.

## A regression can be a latent defect finally reached
Files: `src/lib/peerServer.js:71` (the example)
- Before reverting, ask if the change exposed the fault, and if that path is reachable another way. Example: letting an env host win on localhost was right; it first ran the partial-TURN branch with that `.env`.
- e2e missed it: it runs on a `.app` hostname and the branch keys on `location.hostname`.

## Two changes can each be correct and compose wrong
Files: none (general rule)
- After an auto-merge of two features in one function, re-read the merged order, not the diffs. Why: both suites stay green. Example: walk mode returned from `useTask` above the gamepad mapping, so a pad could not walk in the mode built for pads.

## Measure the limit before building the workaround
Files: `src/lib/meshBudget.js:53`
- Measure a cap before designing around it. Example: chunked meshgeo was planned to lift the 45000-float cap, yet two peers carried 3,000,000 floats (12 MB) intact in 4.9 s, because peerjs chunks binary itself.
- The real costs of large geometry are the live preview (streamed 5 times a second) and undo memory: see the comment in `meshBudget.js`.

## A change that cannot be made to fail is a guess
Files: none (general rule)
- Prove it or drop it. Why: unproven, it is a silent behaviour change. Example: a looser quad-pairing threshold changed no scenario (a 4-degree rotate twists a quad's triangles about 9 degrees apart, beyond any safe threshold), so the constant was reverted, keeping only its name, and the measurement became an assertion of the limit.

## Never git stash pop to undo a single-file stash push
Files: none (general rule)
- Never `git stash pop` after `git stash push -- <file>`. Why: with no changes in the file, push saves nothing and pop takes an unrelated old entry (the list still holds `feature/specator-mode` entries; one conflicted Controls.svelte).
- To A/B a fix: copy the files to the scratchpad, `git checkout HEAD -- <files>`, run, copy back.

## Never resolve a merge conflict with --theirs or --ours
Files: `src/lib/debugHooks.js`
- `git checkout --theirs -- <file>` discards the whole ours side of the file, not only the conflicted hunk. Example: it dropped a cleanly merged `import('./lib/knock')` line in App.svelte's old debug-hook tails (now `$lib/debugHooks.js`), so every destructured module bound to its neighbour.

## A same-spot append from two branches: take the union, check braces and consts
Files: none (general rule)
- The union is right except where the hunk boundary splits a brace or both sides declare the same const. Example: one `startPocketBase` kept, `onState` renamed on one side (two `const`s in one block), `roomsAccess()`'s closing `}` put back.
- Run `node --check` after every union. Why: a brace-depth scan counts braces inside strings.
