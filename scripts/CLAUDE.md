# scripts: rules

Build and tooling: the build's file count and chunking, CDN refs, the browser floor, dependencies, the dev server, and shell traps when patching files.

## File count and chunking
- **The fix for a file-count red is fewer files, never a higher number.** An exported game copies every file in `build/export-manifest.json` and itch.io refuses a zip over 1,000 files. (`export-manifest.cjs`: `MAX_RUNTIME_FILES`, `MAX_BUILD_FILES`)
- **Expect a new `import()` target or shared module to add files.** Rolldown splits shared code by which entries reach it, and every `import()` target counts as an entry. `boot-chunk-groups.cjs` regroups boot code only, by load signature.
- **A player on /play fetches no editor code beyond `PLAYER_PRIME_MODULES`.** A new editor module a player needs goes in that one list; the build and e2e `play-entry` both derive from it, and unit test `bootChunkGroups` fails if `play-entry` keeps its own list.
- **Give each chunk group one entry and order priorities by dependency.** Rolldown's `includeDependenciesRecursively` drags a member's dependencies into whichever group is built first.
- **Never leave a style module ungrouped.** It rides into the first group that imports it and ties every page to that chunk.
- **A merge must pass the closure rule.** A merged group inherits both sides' dependencies: it is refused when a dependency is not already loaded by every trigger of the group, or a small page's first lazy load pulls editor boot code.
- **Keep the imports of `src/lib/sdk/refs.js` unconditional.** The after-boot merge (`AFTER_BOOT`, group `vrBootShare`) relies on every `import()` of refs.js running them all; a conditional one counts as primed.
- **Editor boot code that a player loads later goes in `PLAY_LATER` (`boot-chunk-groups.cjs`), never on /play's boot.** The listed modules are one group (`vrBootShare`): without it they split into about 25 files and pass the ceiling. `TP_BOOT_CHUNKS_LATER=0` builds without the rule.
- **A/B a chunking red with the env switches first.** `TP_BOOT_CHUNKS=0` (old split), `TP_BOOT_CHUNKS_RELAX=0` (no pass 2), `TP_BOOT_CHUNKS_VR=0` (no after-boot rule); the rest are in the header of `boot-chunk-groups.cjs`.

## Build splices and floors
- **On a SvelteKit bump, move the anchor in `kit-history-entry.cjs` or remove the splice.** The plugin `healKitHistoryEntry` patches the router's `history_info[index].scroll` write, which throws on an entry without a note. `vite build` stops when the anchor is gone; the dev server only warns. Unit `kitHistoryEntry`, e2e `history-restore`.
- **Change the browser floor only in `browser-floor.config.js`, then run `check-browser-floor.cjs --write` and update the README.** `vite.config.ts` pins `build.target` from it, and the postbuild check fails on newer syntax and keeps the refusal block in `static/boot-prefs.js` in sync. The refusal message names browser versions only, never devices. Unit `browserFloor`.
- **A static import that closes a loop into `history.js` crashes the prerender.** `history.js` statically imports `flowRuntime`, so nothing flowRuntime imports may reach history or shortcuts statically, and a module whose body calls `registerHistoryKind` (`flowGraphs.js`, `joints.js`) must stay out of history's import subtree. Use a primed dynamic import.
- **Assume a new static edge into moduleSDK's consumers closes a cycle.** The SDK reaches app libs by primed dynamic imports, and the VR controls must not statically import peerHandler (shared peer logic lives in store-only `peerApproval.js`).
- **Check a cycle on `vite dev` as well as the build.** A green build can hide a cycle that lazy ESM crashes on: the document returns 500 and the stack is only in the dev terminal.
- **Gate a local override on the debug hook, not on a personal `.env`.** A build-time env var is inlined into what the dev server serves, so a local bypass turns a committed assertion red locally and green in CI.

## CDN refs and lists
- **A moving jsDelivr ref is a branch or a tag that is not a version (`format-2`), never `v2`.** jsDelivr parses `@v2` as a version, caches it immutable for a year and its purge changes nothing. Unit `contentBase` refuses a fallback ref that matches the version rule. (`sceneTemplates.js`: `SCENES_BASE`; `packs.js`: `PACKS_BASE`)
- **Fetch every CDN list through `contentBase.fetchIndex`.** It uses `cache: 'no-cache'`; with the default mode a branch ref stays a week old in the browser. Content a list points at keeps the default cache. Unit `contentIndex` refuses a bare `fetch` of a base `.json` in src; e2e `content-index-cache`.
- **Test HTTP caching against a real local server, not `page.route`.** `page.route` turns the HTTP cache off. (`content-index-cache.test.cjs`)
- **Use `split(from).join(to)` for literal replacement in a script.** `String.replace` with a string replacement expands `$&`, `$'` and the dollar-backtick pattern.

## Node, dependencies, release
- **Use the pinned node and npm (`.nvmrc`, `.mise.toml`); plain `npm install`.** engines are strict, and `--legacy-peer-deps` is not needed. If a native dep misbehaves, check `npm approve-scripts`: npm gates postinstall scripts.
- **Run `npm install` before trusting a svelte-check number or a boot failure in a new worktree.** An incomplete `node_modules` moves the baseline and fails import analysis, so the app never boots and every suite dies in `setupPage`.
- **Re-measure the svelte-check baseline on a pristine worktree after a dep bump, and update the hardcoded gate numbers in `.github/workflows/release.yml` when it moves.**
- **After a dep bump run `npm run deps:defaults`.** A bump can change a component or material default with no diff in app code; unit `depsDefaults` fails while `scripts/ci/deps-defaults.json` is stale. Fix call sites (pass the old value), then `--write`.
- **Do not bump a package in `FROZEN`.** TypeScript and rapier are held on purpose (svelte-check peers, solver behaviour). (`deps-check.cjs`)
- **A playwright bump needs `npx playwright install chromium`.** Every suite fails at launch without it.
- **The version bump is the single source of truth.** About, the peer handshake, file provenance and `static/version.json` derive from it; the v* tag triggers the release workflow. Steps: `RELEASING.md`.

## Dev server
- **Start a test dev server with `--strictPort`, and curl a new symbol before trusting a run.** Without it vite takes the next port when yours is busy, and a stale server (also on `[::1]`) can answer on your port with code that lacks your edits. (`scripts/ci/battery.cjs`)
- **Kill the vite process by port, not the npm wrapper.** Stopping `npm run dev` leaves the vite child listening: a 200 after the kill means it lives.
- **Never run `npm run build` while `vite dev` serves the same worktree.** The build rewrites `.svelte-kit/output` under the server and kills it; the next suites report `ERR_CONNECTION_REFUSED`, which reads as a mass regression.
- **A worktree without `certs/` serves plain HTTP.** Every https fetch then fails like a dead server: create the files first (`gen-certs.cjs`).

## Shell and file traps
- **Never put text with backticks in a double-quoted shell string or an unquoted heredoc.** The shell runs it as command substitution and silently eats identifiers: write a scratch `.cjs` and run it with node. Commit messages go through a file (`git commit -F`) and stay ASCII.
- **Write the two-character escape, never a raw NUL byte, in source (`shaderCompile.js` Map keys).** A raw NUL makes the file binary to grep and git, and exact-match edits cannot match. Check with a node read of the raw bytes.
- **Copy indentation exactly in an exact-match edit.** Svelte files use tabs; `cat -A` shows them as `^I`.
