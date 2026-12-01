#!/usr/bin/env bash
# scripts/ci/mac-desk/queue.sh <tree> <N> <port> <out> <name> <commit> [--built-port P] [--no-built-pass] [--release-tag <tag>] [--repo <dir>] [battery-desk queue args...]
#
# One desk battery on a Mac, the whole of it:
#   - env.sh, and a resource sampler beside the run (<out>/<name>.resources.tsv);
#   - built.sh on --built-port (default <port>+N+1; the release build on the port after it, and the port after that
#     kept free for stale-deploy-swap, the desk.built-serve suite that serves build/ itself). It builds the tree's
#     clone and the last tag's release build if they are not built yet, and serves both for the whole run. The
#     release build is up for the dev queue too, because sprite2d-compat runs there: this tree on a dev server,
#     beside the release;
#   - the dev-server queue with --no-built: N workers on ports <port>..<port+N-1>, each in a local e2e slot through
#     slot.sh (`e2e-slot --dev` cannot run on macOS);
#   - the built-app pass: battery-desk run --built-only in one more local slot, against the built tree, into the
#     same <out> as <name>-built. `battery-desk.cjs diff --baseline <tag> <out>` and `baseline save <tag> <out>`
#     read both records.
# --no-built-pass runs the queue alone with the release build served (built.sh --release-only). The built suites
# are then named as left over, and diff says so. --release-tag/--repo go to built.sh (a snapshot tree has no .git).
# The pass gets the queue's selection (--only, --list, --tier/--base/--selection, --no-retry, --no-host-skip); queue-only
# flags (--resume, --keep-trees, --slot, --local-workers, --local-slot) stay with the queue.
# Exit: the queue's status, or the pass's when the queue was green.
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
if [ "${1:-}" = --inside ]; then
  # the second half, run by built.sh with the servers up: <tree> <N> <port> <out> <name> <bpass> [queue args...]
  shift; tree="$1"; n="$2"; port="$3"; out="$4"; name="$5"; bpass="$6"; shift 6
  built_url="${APP_URL:-}"
  ( cd "$tree" && APP_URL="https://localhost:$port/" node scripts/ci/battery-desk.cjs queue --root "$tree" --workers "$n" --port "$port" \
      --out "$out" --name "$name" --local-workers 0 --no-built --slot "e2e-slot --local --wait 36000 -- $here/slot.sh {dir} {port} --" "$@" )
  rc=$?
  date +%FT%T > "$out/$name.wall-end"; echo "queue rc=$rc" >> "$out/$name.wall-end"
  if [ -n "$bpass" ]; then
    sel=()   # the queue's selection, without its queue-only flags
    while [ $# -gt 0 ]; do
      case "$1" in
        --resume|--keep-trees) shift ;;
        --slot|--local-workers|--local-slot|--workers|--port|--out|--name|--root) shift 2 ;;
        *) sel+=("$1"); shift ;;
      esac
    done
    date +%FT%T > "$out/$name-built.wall-start"
    ( cd "$MAC_BUILT_TREE" && APP_URL="$built_url" e2e-slot --local --wait 36000 -- \
        node scripts/ci/battery-desk.cjs run --built-only --root "$MAC_BUILT_TREE" --out "$out" --name "$name-built" ${sel[@]+"${sel[@]}"} )
    brc=$?
    date +%FT%T > "$out/$name-built.wall-end"; echo "built pass rc=$brc" >> "$out/$name-built.wall-end"
    [ "$rc" = 0 ] && rc=$brc
  fi
  exit $rc
fi
[ $# -ge 6 ] || { echo "usage: queue.sh <tree> <N> <port> <out> <name> <commit> [--built-port P] [--no-built-pass] [--release-tag tag] [--repo dir] [queue args...]" >&2; exit 2; }
tree="$(cd "$1" && pwd)"; n="$2"; port="$3"; out="$4"; name="$5"; commit="$6"; shift 6
bport=$((port + n + 1)); bpass=1
bargs=(); rest=()
while [ $# -gt 0 ]; do
  case "$1" in
    --built-port) bport="${2:?--built-port P}"; shift 2 ;;
    --no-built-pass) bpass=""; shift ;;
    --release-tag|--repo) bargs+=("$1" "${2:?$1 needs a value}"); shift 2 ;;
    *) rest+=("$1"); shift ;;
  esac
done
. "$here/env.sh" "$tree" "$n"
export BATTERY_COMMIT="$commit"
mkdir -p "$out"; out="$(cd "$out" && pwd)"
"$here/sample.sh" "$out/$name.resources.tsv" & samp=$!
trap 'kill $samp 2>/dev/null' EXIT
date +%FT%T > "$out/$name.wall-start"
[ -n "$bpass" ] || bargs+=(--release-only)
"$here/built.sh" "$tree" "$bport" ${bargs[@]+"${bargs[@]}"} -- \
  "$here/queue.sh" --inside "$tree" "$n" "$port" "$out" "$name" "$bpass" ${rest[@]+"${rest[@]}"}
