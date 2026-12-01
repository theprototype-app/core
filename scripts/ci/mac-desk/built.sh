#!/usr/bin/env bash
# scripts/ci/mac-desk/built.sh <tree> <port> [--release-tag <tag>|none] [--repo <git dir>] -- <command...>
# scripts/ci/mac-desk/built.sh <tree> <port> [--release-tag ...] --pass <out> <name> [battery-desk run args...]
# scripts/ci/mac-desk/built.sh <tree> <port> --release-only [--release-tag ...] -- <command...>
#
# THE BUILT-APP PASS (mac-built-app). The suites in battery.json desk.built need the BUILT app: the export manifest
# (export-zip, timeline-export), the build's chunks and vite manifest (behaviours-on-demand), and a release build of
# the last tag beside it (late-joiner-compat, sprite2d-compat). A dev-server desk cannot give them that, so a Mac
# queue runs with --no-built and this pass runs them after it:
#
#   1. builds the tree ONCE PER TREE, in an APFS clone beside it (<tree>.built, MAC_BUILT_DIR beats it; `cp -c`
#      costs no disk and about 3 s). The clone is rebuilt only when battery-desk's buildId of <tree> changes (its
#      treeId, and its deskId: .env goes into the build). The queue's own tree never gets a build/: its workers are
#      hard-link copies of it, and a build/ there would let stale-deploy-swap start its own server on a dev worker's port.
#   2. builds the last tag (`git describe --tags --abbrev=0` in --repo, default <tree>; --release-tag names another, none
#      skips it) ONCE PER TAG into $MAC_DESK_CACHE/release/<tag>/build (default ~/.cache/theprototype/mac-desk):
#      git archive + the tree's .env and certs + node_modules cloned from the tree when the lockfiles match.
#   3. serves both with scripts/serve-build.cjs (vite preview lacks build/export-manifest.json): the tree on
#      https://localhost:<port>/, the release on https://theprototype.app:<port+1>/ (the preload maps the host to
#      loopback), each in its own process group, stopped by port at the end.
#   4. runs the command in the clone with APP_URL, MAC_BUILT_TREE, and LJ_/SPRITE_OTHER_URL + _DIR set. --pass is
#      the battery pass itself: battery-desk run --built-only --root <clone> --out <out> --name <name>.
#      BATTERY_SERVE_PORT=<port+2> (checked free) is the port a desk.built-serve suite (stale-deploy-swap) serves
#      build/ on itself: battery-desk gives it APP_URL on that port, so it never meets the tree's server on <port>.
# --release-only skips 1 and the tree's server: only the release build is served (on <port+1>), the OTHER_ variables
# set and the command run in <tree>, APP_URL untouched. That is what sprite2d-compat needs: THIS tree on a DEV server
# (its section 3.2 imports /src/lib/sprite2d/template2d.js, a source path only a dev server serves) beside the
# release build. queue.sh runs the whole dev queue inside this, so its workers find the release answering.
#
# Builds are local and nothing is published: no deploy credential is read or needed. Source env.sh first (queue.sh
# does): the compat suites need the preload's mapping of theprototype.app.
set -uo pipefail
tree="$(cd "${1:?usage: built.sh <tree> <port> [--release-tag tag|none] [--repo dir] (-- cmd... | --pass out name ...)}" && pwd)"
port="${2:?port}"; shift 2
base=""; repo=""; pass=""; relonly=""
while [ $# -gt 0 ]; do
  case "$1" in
    --release-tag) base="${2:?--release-tag tag|none}"; shift 2 ;;
    --repo) repo="${2:?--repo dir}"; shift 2 ;;
    --release-only) relonly=1; shift ;;
    --pass) pass=1; shift; break ;;
    --) shift; break ;;
    *) echo "built.sh: unknown argument $1" >&2; exit 2 ;;
  esac
done
if [ -n "$pass" ]; then
  out="${1:?--pass <out> <name>}"; name="${2:?--pass <out> <name>}"; shift 2
  mkdir -p "$out"; out="$(cd "$out" && pwd)"
fi
[ -n "$pass" ] || [ $# -gt 0 ] || { echo "built.sh: name a command after --, or --pass <out> <name>" >&2; exit 2; }
[ -z "$relonly" ] || [ -z "$pass" ] || { echo "built.sh: --release-only serves no tree build, so it cannot run --pass" >&2; exit 2; }
[ -z "$relonly" ] || [ "$base" != none ] || { echo "built.sh: --release-only with --release-tag none serves nothing" >&2; exit 2; }
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
case " ${NODE_OPTIONS:-} " in *pw-preload.cjs*) ;; *) echo "built.sh: NODE_OPTIONS has no pw-preload.cjs; source scripts/ci/mac-desk/env.sh first (the compat suites need theprototype.app on loopback)" >&2 ;; esac

cache="${MAC_DESK_CACHE:-$HOME/.cache/theprototype/mac-desk}"
built="${MAC_BUILT_DIR:-$tree.built}"
case "$built" in /*) ;; *) built="$PWD/$built" ;; esac
[ "$built" != "$tree" ] && [ "$built" != "/" ] || { echo "built.sh: the build clone must be a directory of its own (got $built)" >&2; exit 2; }
logs="$cache/logs"; mkdir -p "$logs"
rel_port=$((port + 1)); serve_port=$((port + 2))
ports="$rel_port"; [ -n "$relonly" ] || ports="$port $rel_port $serve_port"
for p in $ports; do
  [ -z "$(mac_listener "$p")" ] || { echo "built.sh: port $p is already taken" >&2; exit 3; }
done
mb() { du -sm "$1" 2>/dev/null | awk '{print $1}'; }

# 1. the tree's build, once per tree
id="$(node -e 'process.stdout.write(require(process.argv[1]).buildId(process.argv[2]))' "$tree/scripts/ci/battery-desk.cjs" "$tree")" || exit 4
t_tree=cached
if [ -n "$relonly" ]; then t_tree=skipped
elif [ "$(cat "$built/.mac-built-from" 2>/dev/null)" != "$id" ] || [ ! -f "$built/build/index.html" ]; then
  t0=$(date +%s)
  [ -e "$built" ] && /bin/rm -r -f "$built"
  /bin/cp -c -R "$tree" "$built" || { echo "built.sh: clone of $tree failed" >&2; exit 4; }
  /bin/rm -r -f "$built/build" "$built/test-results"
  ( cd "$built" && npm run build ) > "$logs/build-$(basename "$built").log" 2>&1 \
    || { echo "built.sh: npm run build failed in $built; tail of $logs/build-$(basename "$built").log:" >&2; tail -20 "$logs/build-$(basename "$built").log" >&2; exit 4; }
  echo "$id" > "$built/.mac-built-from"
  t_tree="$(( $(date +%s) - t0 ))s"
fi

# 2. the release build of the last tag, once per tag
rel=""; t_rel=-
if [ "$base" != none ]; then
  [ -n "$repo" ] || repo="$tree"
  [ -n "$base" ] || base="$(git -C "$repo" describe --tags --abbrev=0 HEAD 2>/dev/null)"
  [ -n "$base" ] || { echo "built.sh: no tag to build (no git in $repo?): pass --release-tag <tag> --repo <checkout>, or --release-tag none" >&2; exit 5; }
  rel="$cache/release/$base/build"
  t_rel=cached
  if [ ! -f "$rel/index.html" ]; then
    t0=$(date +%s)
    src="$cache/release/.src-$base"
    [ -e "$src" ] && /bin/rm -r -f "$src"
    mkdir -p "$src"
    git -C "$repo" archive "$base" | tar -x -C "$src" || { echo "built.sh: git archive $base failed" >&2; exit 5; }
    for f in .env certs/localhost.crt certs/localhost.key; do
      [ -f "$tree/$f" ] && mkdir -p "$src/$(dirname "$f")" && /bin/cp -p "$tree/$f" "$src/$f"
    done
    if [ -d "$tree/node_modules" ] && git -C "$repo" show "$base:package-lock.json" 2>/dev/null | cmp -s - "$tree/package-lock.json"; then
      /bin/cp -c -R "$tree/node_modules" "$src/node_modules"
    else
      ( cd "$src" && npm ci --no-audit --no-fund --loglevel=error ) > "$logs/npmci-release-$base.log" 2>&1 || { echo "built.sh: npm ci for $base failed ($logs/npmci-release-$base.log)" >&2; exit 5; }
    fi
    ( cd "$src" && npm run build ) > "$logs/build-release-$base.log" 2>&1 \
      || { echo "built.sh: the $base build failed; tail of $logs/build-release-$base.log:" >&2; tail -20 "$logs/build-release-$base.log" >&2; exit 5; }
    mkdir -p "$cache/release/$base"
    mv "$src/build" "$rel"
    echo "$base $(git -C "$repo" rev-parse --short "$base^{commit}")" > "$cache/release/$base/.release"
    /bin/rm -r -f "$src"
    t_rel="$(( $(date +%s) - t0 ))s"
  fi
fi

# 3. serve both, stopped by port whatever happens
serve() { # <port> <dir>
  ( exec perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV or die "exec: $!"' node "$srv" --port "$1" --dir "$2" ) \
    > "$logs/serve-$1.log" 2>&1 < /dev/null &
}
srv="$built/scripts/serve-build.cjs"; [ -z "$relonly" ] || srv="$tree/scripts/serve-build.cjs"
if [ -n "$relonly" ]; then trap 'mac_stop_port "$rel_port"' EXIT; else trap 'mac_stop_port "$port"; mac_stop_port "$rel_port"' EXIT; fi
trap 'exit 143' TERM INT HUP
if [ -z "$relonly" ]; then
  serve "$port" "$built/build"
  mac_wait_200 "https://localhost:$port/" 60 || { echo "built.sh: the build did not answer on $port; $logs/serve-$port.log:" >&2; tail -5 "$logs/serve-$port.log" >&2; exit 6; }
fi
if [ -n "$rel" ]; then
  serve "$rel_port" "$rel"
  mac_wait_200 "https://localhost:$rel_port/" 60 || { echo "built.sh: the $base build did not answer on $rel_port" >&2; exit 6; }
  export LJ_OTHER_URL="https://theprototype.app:$rel_port/" SPRITE_OTHER_URL="https://theprototype.app:$rel_port/" LJ_OTHER_DIR="$rel" SPRITE_OTHER_DIR="$rel"
fi
if [ -n "$relonly" ]; then
  echo "built.sh: release ${base} $t_rel ($(mb "$rel") MB) on :$rel_port (release only)"
  ( cd "$tree" && "$@" )
  exit $?
fi
export APP_URL="https://localhost:$port/" MAC_BUILT_TREE="$built" BATTERY_SERVE_PORT="$serve_port"
echo "built.sh: tree build $t_tree ($(mb "$built/build") MB, clone $built) on :$port; release ${base:-none} $t_rel${rel:+ ($(mb "$rel") MB)}${rel:+ on :$rel_port}; built-serve suites on :$serve_port"

# 4. the command, in the clone
if [ -n "$pass" ]; then
  ( cd "$built" && node scripts/ci/battery-desk.cjs run --built-only --root "$built" --out "$out" --name "$name" "$@" )
else
  ( cd "$built" && "$@" )
fi
