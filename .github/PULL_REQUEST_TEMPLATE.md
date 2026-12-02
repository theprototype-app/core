<!--
Thanks for contributing! Keep this short — a few bullets is plenty.
See CONTRIBUTING.md for the longer version.
-->

## What this changes

<!-- One or two sentences. Link the issue it closes: "Closes #123". -->

## Why

<!-- The problem or the request behind it. -->

## How to try it

<!-- Steps a reviewer can follow in the app, or "n/a" for internal refactors. -->

## Checklist

- [ ] `npm run build` passes
- [ ] `npx svelte-check` adds no new errors
- [ ] Playwright suite added or updated for the feature (`npm run e2e -- <name>`), or n/a
- [ ] Anything replicated follows the golden rules in `CLAUDE.md` — applied locally *and*
      sent to peers, a `get<domain>` reply for late joiners, cleanup on disconnect
- [ ] Docs updated if this changes user-facing behaviour or the module SDK
- [ ] Battery: `sections not run: N` from the run's summary (N = 0, or each section with its tier), and the
      `sections:` gate line of the int / release pass that paid them. A suite's `ALL PASS; sections not run: N`
      is never green on its own
