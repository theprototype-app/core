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
