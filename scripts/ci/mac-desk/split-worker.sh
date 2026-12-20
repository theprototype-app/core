#!/usr/bin/env bash
# scripts/ci/mac-desk/split-worker.sh <base> <id> <port> <queue-url> <n> <commit>
#
# One Mac worker of a split battery (battery-desk.cjs queue --split pc,mac). The pc host starts it over ssh with a
# reverse tunnel, so <queue-url> is a loopback address here; nobody needs to run it by hand. <base> is the mirror
# split-sync.sh made, relative to HOME. It:
#   - links its own worker tree <base>/w-<id> from <base>/tree (hard links, as a pc worker's tree is);
#   - sources mac-desk/env.sh (the Mac's WebRTC flag, the preload, E2E_SLOTS=<n>), then <base>/env.sh (the pc run's
#     environment with its paths rewritten to this Mac's mirror), so the run's inputs are the pc run's own;
#   - books a local e2e slot, serves the worker tree on <port> with slot.sh, and runs the queue worker in it;
#   - stops it all when its stdin closes: ssh's stdin is the lifeline, so a queue that ended or died stops this too.
# Exit: the worker's (0 = the queue had nothing more for it).
set -uo pipefail
if [ -z "${SPLIT_WORKER_LEADER:-}" ]; then
  # its own process group, so the lifeline can stop everything it started (slot.sh stops the dev server by port)
  export SPLIT_WORKER_LEADER=1
  exec perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV or die "exec: $!"' bash "$0" "$@"
fi
base="$HOME/${1:?base}"; id="${2:?id}"; port="${3:?port}"; url="${4:?queue url}"; n="${5:?n}"; commit="${6:-}"
tree="$base/tree"; wt="$base/w-$id"; here="$tree/scripts/ci/mac-desk"
[ -d "$tree" ] && [ -f "$base/env.sh" ] || { echo "split-worker: no mirror at $base (split-sync.sh first)" >&2; exit 3; }
# a background job reads /dev/null in a script: the lifeline reads ssh's stdin through fd 3
exec 3<&0
( cat <&3 > /dev/null; kill -TERM -- -$$ 2>/dev/null ) &
exec 3<&-
life=$!
cleanup() { kill "$life" 2>/dev/null; rm -rf "$wt"; }
trap cleanup EXIT
trap 'exit 143' TERM INT HUP
cd "$tree" || exit 3
node scripts/ci/battery-desk.cjs link-tree "$tree" "$wt" || { echo "split-worker: could not link $wt" >&2; exit 3; }
. "$here/env.sh" "$wt" "$n"
. "$base/env.sh"
export BATTERY_COMMIT="${commit:-${BATTERY_COMMIT:-}}" APP_URL="https://localhost:$port/" E2E_GPU_ALL=
echo "split-worker $id: tree $wt, port $port, $(sysctl -n hw.ncpu 2>/dev/null) cores, load $(sysctl -n vm.loadavg 2>/dev/null)"
e2e-slot --local --wait 36000 -- "$here/slot.sh" "$wt" "$port" -- \
  node "$wt/scripts/ci/battery-desk.cjs" queue-worker --queue "$url" --id "$id" --root "$wt" < /dev/null
rc=$?
echo "split-worker $id: rc=$rc"
exit $rc
