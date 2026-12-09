# scripts: guidance for agents

Rules for this folder, cut from the old root CLAUDE.md. Each entry: the files, then rule and why. Line anchors are from v1.99.0; grep the symbol when they drift.

## A stale server on the same port can shadow a dev server
Files: none (general rule)
- A dev server can be shadowed by a stale `[::1]` server on the same port. Always curl a source file and grep the new symbol before trusting it.

## Scenes repo: retag a released format as `format-2`, never `v2`
Files: `src/lib/sceneTemplates.js:51` (`SCENES_BASE`)
- In the scenes repo retag a released format as `format-2`, never `v2`. Why: jsDelivr reads `v2` as a version and never re-resolves it (see the jsDelivr entry).

## The router's missing history note is a build-time splice
Files: `scripts/kit-history-entry.cjs:38` (`ANCHOR`, plugin `healKitHistoryEntry`), `tests/unit/kitHistoryEntry.test.js`, `tests/e2e/history-restore.test.cjs`
- SvelteKit's client router `capture_scroll(index)` writes `history_info[index].scroll` with no note on an entry the browser holds and the notes do not (a tab restored without its session storage, one Back from a shallow marker entry). It throws "Cannot set properties of undefined (setting 'scroll')" at every hide.
- `scripts/kit-history-entry.cjs` (vite plugin `healKitHistoryEntry`) splices the line to `(history_info[index] ??= {}).scroll`.
- A `vite build` stops when the installed router moved or lost the anchor (the dev server only warns). On a kit bump move the anchor, or remove the splice once upstream fixes it. Unit kitHistoryEntry, e2e history-restore.

## The build's file count is a product limit
Files: `scripts/boot-chunk-groups.cjs:75` (`PLAYER_PRIME_MODULES`), `:101` (`AFTER_BOOT`), `:155` (`classifyBootModules`), `scripts/export-manifest.cjs:31` (`MAX_RUNTIME_FILES` 850), `:35` (`MAX_BUILD_FILES` 900), `src/lib/vr/vrBootKeep.js`, `src/lib/sdk/refs.js`
- An exported game copies every file `build/export-manifest.json` lists; itch.io refuses a zip over 1,000. `export-manifest.cjs` fails the build above 850 files (full build: 900 ceiling, warns from 890, prints its headroom). The fix for that red is fewer files, never a higher number.
- Rolldown splits shared code by which entries reach it, and about 230 `import()` targets count as entries. `scripts/boot-chunk-groups.cjs` (rolldown `codeSplitting.groups`, wired in vite.config.ts) regroups boot code only, by load signature (the pages that boot it + the lazy entries that fetch it on the other pages), then merges small groups within one set of boot pages.
- /play is protected from merges (a player fetches no editor code). play-entry names chunks, so groups are named after their largest module, as rolldown does.
- Rolldown's group `includeDependenciesRecursively` (forced on by kit's `preserveEntrySignatures: 'strict'`) drags a member's dependencies into whichever group is built first: groups get one entry each, priorities in dependency order.
- A style module left ungrouped rides into the first group importing it (app.css tied every page to the kit page's chunk).
- A merge inherits both sides' dependencies: the closure rule refuses one whose dependency is not already loaded by every trigger of the merged group. Why: the kit page's first lazy load pulled 4 MB of editor boot code.
- The editor modules a player fetches on /play are one list, `PLAYER_PRIME_MODULES`. The build's `PLAYER_PRIMES` (paths) and e2e play-entry's `RUNTIME_PRIMES` (chunk names) are built from it; tests/unit/bootChunkGroups.test.js goes red if play-entry keeps its own list. A new such module goes in that list only.
- Pass 2 joins small editor-only boot groups that no player trigger fetches on /play (a player trigger = a lazy entry reached from /play's roots without passing through an editor surface). Growth cap 0: every load a person can start fetches the same code.
- Pass 2 also merges two editor-boot groups when a load every player makes right after boot fetches both on /play (`AFTER_BOOT`, `primedMerge`): every `import()` of `src/lib/sdk/refs.js`, which runs them all in its module body (addObjects, waterActions, physics, flowRuntime, ...). The group is named `vrBootShare` and play-entry allows it beside the runtime primes. Keep refs.js's imports unconditional: a conditional one would count as primed.
- refs.js no longer primes vrControls, so `components/play/VRPanels.svelte` does not count (`mountedBy`).
- Keep `vrBootKeep.js` (23 static imports holding the VR controls' editor-boot share on both boots). Why: without it they split into about 25 groups, 915 files. Cost about 30 KB gz on /play: files over bytes. A headset-only merge fails: flat-player loads (agent panels, onboarding funnel, play stats, locomotion) reach the same modules and would each fetch about 250 KB more.
- Env: `TP_BOOT_CHUNKS=0` old split; `TP_BOOT_CHUNKS_RELAX=0` no pass 2 (A/B a post-union red with it first); `TP_BOOT_CHUNKS_VR=0` no after-boot rule; more in the file's header. Offline measure: `TP_BOOT_CHUNKS_DUMP=f TP_BOOT_CHUNKS_GRAPH=1 npm run build`, then `classifyBootModules` on the dumped graph.

## jsDelivr parses `@v2` as a version and never re-resolves it
Files: `src/lib/contentBase.js:35` (`contentBase`), `src/lib/sceneTemplates.js:51` (`SCENES_BASE`), `src/lib/packs.js:33` (`PACKS_BASE`), `tests/unit/contentBase.test.js`
- A moving ref on jsDelivr must be a branch or a tag name that is not a version (`format-2`). Why: `scenes@v2` is listed as `versions: ["1","2"], tags: {}`, answers `x-jsd-version-type: version`, and `@v2`/`@v1` carry `cache-control: immutable` for a year; `purge.jsdelivr.net` reports `finished` and changes nothing. `packs@v1`: the same.
- `@main` resolves as a branch (12 h cache, purgeable). A plain tag `format-2` (scenes) / `format-1` (packs) is reported `x-jsd-version-type: branch` with `s-maxage=43200`, so the tag form works.
- `SCENES_BASE`/`PACKS_BASE` default to the `format-N` refs, the three games suites' feed fallback too. `tests/unit/contentBase.test.js` refuses any fallback whose ref matches jsDelivr's version rule (an optional v, then dotted digits, nothing else). `v1`/`v2` are dead refs, left for the builds that shipped against them.
- Deploy override: `VITE_SCENES_BASE=...scenes@main` in the cloud `.env.deploy` (what `contentBase()` exists for), until the release with the new defaults ships. The scenes/packs READMEs and cloud's `.env.deploy.example` teach the ritual.
- A JS `String.replace(from, to)` with a string `to` expands `$&`, `$'` and dollar-backtick. Use `split(from).join(to)` for literal replacement.

## Every CDN list is fetched with `cache: 'no-cache'`
Files: `src/lib/contentBase.js:58` (`fetchIndex`), `src/lib/contentBase.js:78` (`markContentStale`), `src/lib/updateCheck.js:9`, `tests/e2e/content-index-cache.test.cjs`, `tests/unit/contentIndex.test.js`
- A jsDelivr branch ref is `max-age=604800` in the browser (s-maxage 12 h on the CDN), so a list fetched with the default cache mode stays a week old on any device that already opened it.
- Every CDN list goes through `contentBase.fetchIndex` (`cache: 'no-cache'`, a 304 on the ETag when unchanged). Content a list points at keeps the default cache.
- `updateCheck` calls `markContentStale()` on a new version to re-open the per-session memos.
- Suite `content-index-cache` runs a real local HTTPS CDN (host-resolver MAP + SPKI-pinned cert). Why: page.route turns the HTTP cache off. Vitest `contentIndex` refuses a bare `fetch` of `${X_BASE}/....json` in src.

## Every source file is CRLF
Files: none (general rule)
- Normalize to LF, patch, write back CRLF. Why: an LF patch matches nothing.
- Verify with a node read of the raw bytes. Why: `sed -n 'A,Bp' file | cat -A | sed 's/\$$/<EOL>/'` hides the `^M`.
- No bash heredoc for a patch script whose payload has backticks; write it with a file tool. Why: the template literal ends early with an unrelated parse error.

## A build-time env var is inlined into what the dev server serves
Files: `.env` (gitignored)
- Gate a local override on the debug hook. Why: a personal `.env` bypass turned a committed assertion red locally and green in CI.

## A dev port can be shadowed by another server
Files: `scripts/ci/battery.cjs:209` (`--strictPort`)
- `vite dev --port N` without `--strictPort` takes N+1 when N is busy, so another server may answer on your port and the suite verifies HEAD without your edits. Curl one of your new symbols first; map ports to pids with `netstat -ano | grep :PORT`.

## Killing a background npm run dev does not kill vite
Files: none (general rule)
- `TaskStop` reaps npm and leaves the vite child listening: a 200 after the kill means the child lives, and a following `npm run build` runs under a dev server. Find the pid with netstat, then `taskkill //PID n //F`.

## Never run `npm run build` while `vite dev` watches the same worktree
Files: none (general rule)
- The build rewrites `.svelte-kit/output` under the dev server and kills it. The next ten suites report `ERR_CONNECTION_REFUSED`, which reads as a mass regression.

## An incomplete `node_modules` moves the svelte-check baseline and kills the app
Files: `src/lib/shaderBackends.js`
- `npm install` in the worktree and re-measure before trusting a svelte-check number. Why: without `@shaderfrog/core` it reads 387/62 instead of 385/62 on base and branch alike.
- The same gap fails import-analysis on `shaderBackends.js`: the app never boots and every suite dies in setupPage's `waitForFunction`.

## A raw NUL byte in a source file makes it binary to every text tool
Files: `src/lib/shaderCompile.js`
- Write the two-character escape, never a raw NUL (the Map-key separators in `shaderCompile.js`). Why: `grep` answers "Binary file matches", git shows `Bin 11482 -> 11488 bytes`, and the Read tool renders NUL as a space, so an exact-match Edit cannot match.
- Detect it with a node read of the raw bytes. Why: `cat -A` shows `^@`, but `sed`/`hexdump` under msys strip it.
- Verify the runtime string against the old blob in a `.cjs` with `execSync`. Why: a bash redirect mangles NULs.

## Backticks inside a double-quoted bash string are command substitution
Files: none (general rule)
- For text with backticks, write a scratch `.cjs` and run it with node. Why: bash silently eats the identifiers.
- Commit messages always go through a file (git commit -F).

## Exact-match edits are whitespace-sensitive: svelte files use tabs
Files: none (general rule)
- When "String not found" repeats, `sed -n 'A,Bp' file | cat -A` shows tabs as `^I`: copy the exact indentation. Bare single-line substrings with no leading tab are the safest anchor.

## The browser floor is written once in `browser-floor.config.js`
Files: `browser-floor.config.js`, `scripts/check-browser-floor.cjs`, `vite.config.ts:384`, `static/boot-prefs.js`
- Floor: Chrome/Edge 111, Firefox 114, Safari/iOS 16.4, WebGL 2, measured on the built app (ES2022). `vite.config.ts` pins `build.target` from it.
- Postbuild `scripts/check-browser-floor.cjs` fails the build on shipped syntax newer than the floor's ECMAScript year and keeps the generated block in `static/boot-prefs.js` (the refusal page for an older browser) in sync (`--write` after a change).
- The message names browser versions only, never devices. Raising the floor is a decision: edit the config, `--write`, update README. Vitest `browserFloor`.

## Runtime is node >= 24
Files: `.nvmrc`, `.mise.toml`, `vite.config.ts:362`
- Pinned 24.19.0 + npm 11.17.0 in `.nvmrc`/`.mise.toml` (engines-gated, engine-strict .npmrc). Plain `npm install` works; `--legacy-peer-deps` is not needed.
- Dev https uses the repo's `certs/` files via `server.https` in vite.config (no vite-plugin-mkcert).
- npm 11 gates postinstall scripts (`allow-scripts` warning): if a native dep misbehaves, check `npm approve-scripts`.

## Release ritual: the version bump is the single source of truth
Files: `.github/workflows/release.yml:41`, `RELEASING.md`
- `npm version minor|patch` + `git push origin main --follow-tags`. The v* tag triggers `.github/workflows/release.yml` (build, svelte-check baseline gate, GitHub Release); update the gate's hardcoded numbers when the baseline moves. Full doc: `RELEASING.md`.
- About, peer handshake, .tpscene/.tpmodule provenance and static/version.json all derive from the bump.

## Deps policy, frozen list and the default drift guard
Files: `scripts/deps-check.cjs:9` (`FROZEN`), `scripts/ci/deps-defaults.cjs`, `tests/unit/depsDefaults.test.js`
- Stack: three 0.185 + threlte stable, @xyflow/svelte 1.6, tailwind 4 + flowbite-svelte 1.x, vite 7 + node 24. Frozen (dependabot ignores + `npm run deps:check` FROZEN list): TypeScript 7 (until svelte-check peers ^7) and rapier (solver behavior). The rest takes grouped-monthly Dependabot PRs.
- A playwright bump needs `npx playwright install chromium` or every suite fails at launch.
- svelte-check baselines drift with dep bumps: re-measure on a pristine worktree before gating.
- A bump can change a component/material default with no diff in app code (@threlte/extras 9.23 `<Grid>` stopped writing depth; contact shadows/AO vanished). `npm run deps:defaults` (= `node scripts/ci/deps-defaults.cjs --diff`) prints changed defaults of the imported threlte components + three materials/cameras/light shadows vs the committed `scripts/ci/deps-defaults.json`; `tests/unit/depsDefaults.test.js` fails while it is stale. Fix call sites (pass the old value), then `--write`.

## PowerShell mangles non-ASCII; commit messages are ASCII only
Files: none (general rule)
- PowerShell mangles emoji and em-dashes when rewriting files, and inline `node -e` quoting breaks: write a scratch `.cjs` and run it with node.
- Commit messages: ASCII only, no embedded double quotes. Why: a `▸` or em-dash in a here-string can split it into a bogus git pathspec.

## A static import cycle through history crashes the prerender
Files: `src/lib/history.js:27`, `src/lib/moduleSDK.js`, `src/lib/peerApproval.js`
- A static import closing a loop into `history` (via materialsHandler etc.) TDZ-crashes the SSR prerender. moduleSDK reaches optional libs (vrRadialMenu) by dynamic `import()`.
- A green `npm run build` (Rollup) can hide a cycle that `vite dev` (lazy ESM) crashes on: the document returns 500, stack only in the dev terminal.
- vrControls must not statically import peerHandler: shared peer logic goes in a store-only module (peerApproval.js imports appStore only).

## Nothing flowRuntime imports may reach history or shortcuts statically
Files: `src/lib/history.js:5`, `src/lib/history.js:30` (`registerHistoryKind`), `src/lib/flowGraphs.js:187`, `src/lib/joints.js:309`
- `history.js` statically imports `flowRuntime`. A flowRuntime to inputRuntime edge closed history, flowRuntime, inputRuntime, shortcuts, history: `Cannot access 'kindHandlers' before initialization` at prerender. Cure: primed dynamic imports.
- A module whose body calls `registerHistoryKind` (flowGraphs.js, joints.js) must not be reachable from history's import subtree.

## The Bash tool's cd leaks into the shared shell cwd
Files: none (general rule)
- `Set-Location` back to the repo root before PowerShell git or npm calls.

## Static-import cycle map around moduleSDK
Files: `src/lib/objectActions.js:12`, `src/lib/moduleSDK.js`
- objectActions imports geometries (createGroup) and joints. multiTransform and objectMenu reach physics and terrainSculpt dynamically. moduleSDK reaches inputRuntime, physics and possess by primed dynamic imports (module-level refs resolved at boot).
- Adding an SDK capability: assume a static edge into moduleSDK's consumers closes a cycle (flowRuntime to moduleSDK).
