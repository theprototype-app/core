# Mac desk battery harness

What a Mac (Apple silicon, macOS) needs to run the desk battery (`scripts/ci/battery-desk.cjs`) the way a Deck or PC
desk does. It started as two Mac batteries' lane-local files (107b-mac-battery, mac-battery-2). mac-built-app folded
them in here with the built-app pass, so the next Mac battery starts from the repo. It is harness only: no app code,
and no suite is changed by it.

| file | what it does |
|---|---|
| `queue.sh` | One whole battery: `env.sh`, the sampler, the dev-server queue with `--no-built`, then the built-app pass into the same out dir |
| `env.sh` | Source it. Sets the sibling-repo paths (scenes, modules, packs from `THEPROTOTYPE_SIBLINGS`, default the tree's parent), `PEER_CONFIG_SELF` from the tree's `.env`, the Mac's WebRTC flag, and the preload in `NODE_OPTIONS` |
| `pw-preload.cjs` | Host fixes on every Playwright launch, listed below |
| `slot.sh` | Stands in for `e2e-slot --dev` (lane-dev needs `setsid` and `/proc`). One dev server per queue worker, stopped by port |
| `built.sh` | The built-app pass, described below |
| `sample.sh` | Load, memory, swap and thermal every 30 s, beside a run |
| `lib.sh` | Shared helpers: port listener, stop by port, wait for 200 |
| `split-sync.sh` | A split battery's Mac half, made ready from the pc host: the tree, its inputs and the run's environment mirrored, node_modules by lockfile hash |
| `split-worker.sh` | One Mac worker of a split battery, started over ssh by the pc host's queue |

```sh
bash scripts/ci/battery-snapshot.sh vX.Y.Z <dir> && (cd <dir> && npm ci --no-audit --no-fund)
scripts/ci/mac-desk/queue.sh <dir> 8 7500 <out> u1 vX.Y.Z --release-tag vX.Y.Z --repo .
#   dev queue on 7500-7507, the built tree on 7509, the release build on 7510, stale-deploy-swap's own on 7511
node scripts/ci/battery-desk.cjs diff --baseline mac-vX.Y.Z <out>
```

`built.sh` uses `git describe` to find the release tag, so a snapshot tree with no `.git` needs
`--release-tag vX.Y.Z --repo <checkout>` (queue.sh passes both on to built.sh). The pass gets the queue's selection
(`--only`, `--list`, `--tier ... --base ...`). To run the pass alone:
`e2e-slot --local -- scripts/ci/mac-desk/built.sh <dir> <port> --release-tag vX.Y.Z --repo <checkout> --pass <out> u1-built`.

## The split battery (`queue --split pc,mac`)

One battery on two machines at once: the queue runs on the pc host, its workers book the pc host's slots as
always, and `--mac-workers N` more workers on a Mac pull from the same list. Each Mac worker reaches the queue over
an ssh reverse tunnel (nothing on the Mac listens on the network), in a Mac mirror of the same tree.

```sh
export BATTERY_SPLIT_MAC_HOST=<ssh alias> BATTERY_SPLIT_MAC_WORKERS=6   # local config, never in the repo
node scripts/ci/battery-desk.cjs queue ... --split pc,mac --dry-run --list-pins   # what stays on the pc host, and why
node scripts/ci/battery-desk.cjs queue ... --split pc,mac                         # the run
node scripts/ci/battery-desk.cjs hosts <out>/<name>.json                          # reds + flakes with the host that ran each
```

- Before the first Mac worker, `split-sync.sh` mirrors the tree (with `.env` and `certs/`) to
  `~/<BATTERY_SPLIT_MAC_DIR>/<name>/tree`, every path the run's environment names to `.../in`, and that environment,
  its paths rewritten, to `.../env.sh`. `--no-split-sync` skips it (a second run of the same mirror).
- `splitPins` keeps on the pc host every suite that is `desk.gpu` or `desk.local`, names WebGPU, has a perf budget,
  frame rate or pace, is not renderer-neutral (reads pixels), or is on the darwin host-skip list. The rest go to
  whichever worker asks first; pc workers take their pinned suites first.
- A red's retry runs on the host of its first attempt, and each result row carries `host`, so the A/B of a red runs
  on the machine that ran it. A Mac worker that keeps failing to start is given up after three tries and the pc
  workers take its suites.
- Without `--split` the queue is unchanged.

## The preload (`pw-preload.cjs`)

1. Adds `E2E_CHROMIUM_EXTRA_ARGS` (the mDNS flag) to every `chromium.launch`. Older tags' helpers and the modules
   flights do not add it themselves.
2. On darwin, changes `--use-angle=vulkan` to metal. The modules flights pass Linux GPU flags.
3. Maps `theprototype.app` to loopback, in the browser and in node's `dns.lookup`. This does what a Deck's
   `/etc/hosts` line does, for desk.prod-host and the `-compat` release servers.
   Each launch gets one `--host-resolver-rules` and one `--disable-features` switch, with every value folded in.
   Chromium keeps only the last of each, so before the fold our MAP replaced perf-beacon's own (mac-battery-2).
4. Sends fs calls on `/home/<user>/...` to `MAC_DECK_ROOT`. About 40 suites hard-coded such a Linux path.
5. With `MAC_CTRL_AS_META=1`, a `Control` in key strings becomes `ControlOrMeta`. Suites written on Linux press
   Ctrl, and on macOS the Cmd shortcuts answer. Mouse modifiers are never changed.

## Host facts (macOS)

- `/home` is autofs (`auto_home`): every lookup of a path under it that does not exist costs about 17.5 ms. A test
  must not stat per item under a `/home/...` path. The levelTemplates unit test's find did that, and fixing it
  took the test from 27.5 s to 0.37 s (core #708). The preload's `/home/<user>` redirect (item 4 above) is for writes;
  a read or stat loop over `/home` paths pays the autofs cost on every miss.

## The built-app pass (`built.sh`)

battery.json `desk.built` lists the suites that need the BUILT app. A dev server makes them red or SKIP:

- export-zip, timeline-export, levels-export, text-export and vector-2d-export need the export manifest.
- export-crazygames, export-licences, export-offline and game-menus-92-export export through the app's builder, which
  reads the export manifest (mac-built-app-3: three green built runs each on the Mac before they joined).
  export-crazygames and export-licences also need the sibling scenes checkout (`SCENES_DIR`, env.sh sets it): without
  it they SKIP, and in the pass that is red. export-offline skips only the rows whose scene is missing.
- behaviours-on-demand and stale-chunk need the build's chunks and the vite manifest.
- csp-build needs the build's Content-Security-Policy (a dev server ships none).
- late-joiner-compat needs a release build of the last tag beside the tree.

`desk.built-serve` is the same, but the suite serves `build/` itself on APP_URL's port: stale-deploy-swap swaps a
`live` symlink under its own serve-build to play a redeploy. The pass gives it a port of its own,
`BATTERY_SERVE_PORT` (built.sh: `<port>+2`, checked free), and `run --built-only` will not start it without one.

On a dev server these suites print a SKIP line and exit 0. battery-desk calls such a run (clean exit, no check
passed, a SKIP line) a **skip**, never a green: the suite line reads `SKIP (needs a built app)` (or the suite's own
reason), the summary says `N skip (names)`, and `diff` prints the skip count beside the greens.

Inside the built-app pass (`--built-only`) a skip is **red** (mac-built-app-3, claude:9's ruling): the pass exists to
prove these suites, so one that ran and proved nothing there must stop a release. The run exits 1 and prints its own
line, `built-skip: N suites SKIPPED inside the built-app pass -- RED, the built pass exists to prove them: <suite> SKIP
(<the suite's own SKIP words>)`. The label is the suite's own words, not `needs a built app`, because the build is served
there. The suite is in the red count, and its fingerprint `<suite> :: SKIP inside the built-app pass (...)` makes
`diff` call it NEW against a baseline where it was green. A skip is not retried: the build or the checkout is either
right or it is not.

**The release rule** (RELEASING.md): every suite with status `skip` in the gate battery must be green in a built pass
of the same union, on some desk, before the release. Give `diff` both out dirs, the gate's and the built pass's:

    node scripts/ci/battery-desk.cjs diff --baseline mac-v1.88.0 <queue out> <built pass out>

`diff` counts a suite as skip only when no run in those dirs ran it. A skip that the built pass ran is named on
`skip proved by another run: ...`, and `baseline save` never lets a skip overwrite a run that proved the suite. The
summary must read `0 skip`. Otherwise, name each remaining skip with its reason in the release notes. A Mac queue
with `--no-built` never runs the built suites on dev servers, so their only rows are the pass's.

**One commit, one tree (mac-built-app-4).** `diff` and `baseline save` merge only runs of the same commit and tree.
Each `<name>.json` records `sha` (the FULL sha of HEAD), `dirty` and `tree` (battery-desk's treeId) beside `commit`
(git describe, or BATTERY_COMMIT: for reading only, since two trees can share it). If any two runs in the dirs
differ in one of the three, both commands refuse (rc 2) with one line naming both:

    battery-desk: refused: these runs are not of one commit and tree, so none may stand in for another: q1 @v1.88.0 (sha 9d76..., tree 66f8...) vs q1-built @v1.88.0 (sha 72eb..., tree 1a2b...)

A run with no sha or tree (an older desk tool, an `import`, a snapshot run without `BATTERY_SHA`) proves no skip,
and beside a keyed run it refuses. A dirty tree merges but proves nothing: every skip is counted, with the line
`no skip proved by another run: these runs are of a DIRTY tree ...`. Dirty means a tracked file of the tree's own
differs from HEAD, the same files treeId hashes: the clone's missing `test-results/` and the generated static files
are not dirt, an untracked file is not dirt either (it changes `tree` instead). The clone and its tree share a key:
the clone's `.mac-built-from` marker is left out of treeId.

**Desk setup is not the key (mac-built-app-5).** `.env` and `certs/localhost.*` are made per machine and are not
tracked, so treeId leaves them out; each run records their hash as `desk` (`none` without them). Runs that differ only
in desk merge, never refuse, with one line in `diff` and `baseline save`:

    NOTE desk setup differs: q1 desk b456feaf8f7c4ab1 vs deck-gate desk 0c1d2e3f4a5b6c7d (.env / certs/localhost.*, not the code: merged)

So a Deck gate run of the same clean sha proves a Mac skip. A different sha or tree still refuses, and a dirty set still
proves nothing. built.sh rebuilds its clone on buildId (treeId and deskId): `.env` goes into the build. `--resume`
keeps a journal only of the same tree and desk.

sprite2d-compat is not on the list. It needs a release build too, but its section 3.2 imports
`/src/lib/sprite2d/template2d.js`, which only a dev server serves. So it runs in the dev queue, and `queue.sh` keeps the
release build served for the whole queue (`built.sh --release-only` when there is no pass).

`queue --no-built` leaves them out and names them. `built.sh --pass` then runs `battery-desk run --built-only` against:

- **The tree, built once per tree.** The build runs in an APFS clone, `<tree>.built` (`cp -c`: about 3 s and no disk).
  The clone is rebuilt only when the tree's `treeId` changes. The queue's own tree never gets a `build/`: its workers
  hard-link it, and stale-deploy-swap would then start its own server on a dev worker's port.
- **The last tag, built once per tag.** Built into `$MAC_DESK_CACHE/release/<tag>/build` (default
  `~/.cache/theprototype/mac-desk`): git archive, the tree's `.env` and certs, and node_modules cloned when the
  lockfiles match.
- **Both served with `scripts/serve-build.cjs`.** `vite preview` does not serve `build/export-manifest.json`. The tree
  is on `https://localhost:<port>/` and the release on `https://theprototype.app:<port+1>/`; `<port+2>` is left free
  for the built-serve suite. `LJ_OTHER_URL`,
  `LJ_OTHER_DIR`, `SPRITE_OTHER_URL` and `SPRITE_OTHER_DIR` point at the release.

Builds are local. Nothing is published, and no deploy credential is read.

**Cost, measured on an M5 Ultra beside four other lanes:**

| step | time | disk |
|---|---|---|
| cold: clone + build the tree | 22 s | 39 MB build |
| cold: v1.88.0 release build | 24 s | 39 MB |
| the built pass (4 suites, one at a time) | about 5 min | |
| the built pass (14 suites, mac-built-app-3 r1) | 12 min | |
| sprite2d-compat, in the dev queue | 2-3 min | |
| new disk per tree (build + .svelte-kit; the rest of the clone is copy-on-write) | | about 105 MB |

A warm pass skips both builds. The pass runs one browser at a time, and the queue runs it once at the end, so it
adds about 12 minutes to a battery with today's 14 suites (stale-chunk alone is about 3 minutes). See the mac-built-app PR for the full numbers.

Without `--no-built`, a Mac queue runs the built suites on dev servers, and they are red there, as on any
dev-server desk. A Deck or PC desk can use the same two flags with its own built server.
