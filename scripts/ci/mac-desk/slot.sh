#!/usr/bin/env bash
# scripts/ci/mac-desk/slot.sh <dir> <port> -- <command...>
#
# The macOS stand-in for `e2e-slot --dev <dir> <port>`: lane-dev needs setsid and /proc, and a Mac has neither
# ("setsid: command not found", the server never starts; measured 2026-11-29). Run INSIDE a slot
# (e2e-slot --local ... -- slot.sh {dir} {port} -- cmd; queue.sh passes it as battery-desk's --slot), it serves
# <dir> on <port> the way lane-dev does (`npm run dev -- --port P --strictPort`, its own process group), waits
# until https://localhost:P/ answers 200, runs the command, and stops the server BY PORT afterwards (the process
# group of whatever listens on P). One dev server per queue worker. Harness only, not app code.
set -uo pipefail
dir="${1:?dir}"; port="${2:?port}"; shift 2
[ "${1:-}" = -- ] && shift
[ $# -gt 0 ] || { echo "usage: slot.sh <dir> <port> -- cmd" >&2; exit 2; }
here="$(cd "$(dirname "$0")" && pwd)"
. "$here/lib.sh"
log="$dir/test-results/dev-server-$port.log"
mkdir -p "$dir/test-results"

if [ -n "$(mac_listener "$port")" ]; then echo "slot.sh: port $port is already taken" >&2; exit 3; fi
# A queue's worker trees are HARD LINKS of one tree. Every dev-server start rewrites static/third-party-notices.*
# (and version.json) in place, i.e. the one inode all trees share, and on macOS every other tree's vite then
# full-reloads its pages (measured: 34 reloads across 7 workers while 8 servers started). Give this tree its own
# copy of those generated files first (gitignored outputs of the dev start), and of the one committed fixture a
# suite rewrites (sprite2d-flat section 7: tests/fixtures/sprite2d-64/template2d.tpscene), so that write stays in
# this worker's tree instead of changing the root tree (and with it the hash --resume matches on).
for g in static/third-party-notices.html static/third-party-notices.json static/version.json tests/fixtures/sprite2d-64/template2d.tpscene; do
  [ -f "$dir/$g" ] && [ "$(mac_links "$dir/$g")" -gt 1 ] && /bin/cp -p "$dir/$g" "$dir/$g.own.$$" && mv -f "$dir/$g.own.$$" "$dir/$g"
done
( cd "$dir" && exec perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV or die "exec: $!"' \
    npm run dev -- --port "$port" --strictPort ) > "$log" 2>&1 < /dev/null &
trap 'mac_stop_port "$port"' EXIT
trap 'exit 143' TERM INT HUP
mac_wait_200 "https://localhost:$port/" 180 || { echo "slot.sh: dev server on $port did not answer 200 in 180 s; tail of $log:" >&2; tail -20 "$log" >&2; exit 1; }
"$@"
