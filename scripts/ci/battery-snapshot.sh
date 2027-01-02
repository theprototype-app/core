#!/usr/bin/env bash
# battery-snapshot.sh <tag> <dir> — a tree of a release tag to run the desk battery's baseline on.
#
# `git archive <tag>` alone is NOT enough, and the difference is silent: MEASURED (pipeline-1, 2026-10-24) a v1.42.0
# archive without the gitignored `.env` booted on the public PeerJS cloud instead of the self-hosted signaling box,
# and every two-peer suite failed at "connect: could not fill the peer id" on the PC slot while the pages would not
# boot at all on the Deck -- 67 of 228 suites red for a reason no integrator's union shares. So the snapshot takes
# this checkout's `.env` and `certs/localhost.*` too (the dev server's TLS), and the desk tool from THIS tree
# (a tag older than it has no scripts/ci/battery-desk.cjs). node_modules: a pc slot installs it by lockfile; for a
# local run, `npm ci` in <dir> (or hard-link a checkout's whose package-lock.json is identical).
#
# FIXTURES (mac-skip-is-red-sweep, claude:9 ruling 1 Dec): a suite whose fixture is missing is RED now
# (`FIXTURE MISSING <what>`, rc 2), where it used to SKIP and pass. So the snapshot NAMES the trees the run reads,
# SCENES_DIR (scene-load needs templates/castle-courtyard; the default Deck scenes checkout lacks it, core #732) and
# LOD_PACKS_DIR (lod-real-packs, tier 2: architecture-kit/ default/ cube_diorama/), ASSERTS them before it builds
# anything (exit 4, one FIXTURE MISSING line each), and writes them to <dir>.battery-env BESIDE the snapshot (not in
# it: the desk hashes the tree). Source that file before the run: it re-asserts both, so a tree that went away
# between the snapshot and the run stops the run (`. <dir>.battery-env || exit 4`) instead of turning two suites red.
#   defaults: SCENES_DIR = <this checkout>/../scenes, LOD_PACKS_DIR = <this checkout>/../packs, PACKS_DIR = LOD_PACKS_DIR
# mac-skip-is-red-sweep-2 (claude:9 1 Dec): a suite must not depend on the public CDN's speed, so PACKS_DIR (the kit
# pieces play-walls-guest / level-templates route to, a packs checkout) and the tavern scene are asserted too; and
# TWO_PEER (connect-states, notes-v2: not a tier) is exported when /etc/hosts maps theprototype.app (the desks'
# prod-host mapping), FIXTURE MISSING in those suites otherwise.
set -euo pipefail
tag="${1:?usage: battery-snapshot.sh <tag> <dir>}"; dir="${2:?usage: battery-snapshot.sh <tag> <dir>}"
here="$(cd "$(dirname "$0")/../.." && pwd)"
[ ! -e "$dir" ] || [ -z "$(ls -A "$dir")" ] || { echo "battery-snapshot: $dir is not empty" >&2; exit 2; }
scenes="${SCENES_DIR:-$here/../scenes}"; lod="${LOD_PACKS_DIR:-$here/../packs}"; packs="${PACKS_DIR:-$lod}"
FIXTURES=('templates/castle-courtyard/scene.tpscene|SCENES_DIR|scene-load' 'architecture-kit|LOD_PACKS_DIR|lod-real-packs' 'default|LOD_PACKS_DIR|lod-real-packs' 'cube_diorama|LOD_PACKS_DIR|lod-real-packs' 'templates/tavern-interior/scene.tpscene|SCENES_DIR|play-walls-guest' 'architecture-kit|PACKS_DIR|play-walls-guest')
missing=0
for f in "${FIXTURES[@]}"; do
  IFS='|' read -r rel var suite <<< "$f"
  case "$var" in SCENES_DIR) base="$scenes" ;; PACKS_DIR) base="$packs" ;; *) base="$lod" ;; esac
  [ -e "$base/$rel" ] || { echo "battery-snapshot: FIXTURE MISSING $rel under $var=$base ($suite)" >&2; missing=1; }
done
[ "$missing" = 0 ] || { echo "battery-snapshot: set SCENES_DIR / LOD_PACKS_DIR / PACKS_DIR to trees that carry them; nothing was written" >&2; exit 4; }
scenes="$(cd "$scenes" && pwd)"; lod="$(cd "$lod" && pwd)"; packs="$(cd "$packs" && pwd)"
mkdir -p "$dir"
git -C "$here" archive "$tag" | tar -x -C "$dir"
for f in .env certs/localhost.crt certs/localhost.key; do
  if [ -f "$here/$f" ]; then mkdir -p "$dir/$(dirname "$f")"; cp "$here/$f" "$dir/$f"; else echo "battery-snapshot: no $f in $here (the run may differ from a lane's)" >&2; fi
done
mkdir -p "$dir/scripts/ci" "$dir/tests/e2e"
cp "$here/scripts/ci/battery-desk.cjs" "$here/scripts/ci/battery.cjs" "$here/scripts/ci/battery-host.cjs" "$here/scripts/ci/quarantine.cjs" "$dir/scripts/ci/"   # battery.cjs requires quarantine.cjs (test-health-1)
cp "$here/tests/e2e/battery.json" "$here/tests/e2e/quarantine.json" "$dir/tests/e2e/"
# tools/agent has its own lockfile and no slot installs it: without its node_modules every agent-* suite is red
# for a reason no union shares (2.0-n012, 2026-11-18: 14 fake reds). BATTERY_SNAPSHOT_NO_AGENT=1 skips it.
if [ -f "$dir/tools/agent/package-lock.json" ] && [ -z "${BATTERY_SNAPSHOT_NO_AGENT:-}" ]; then
  (cd "$dir/tools/agent" && npm ci --no-audit --no-fund --loglevel=error) || { echo "battery-snapshot: npm ci in tools/agent failed" >&2; exit 3; }
fi
env_file="${dir%/}.battery-env"
cat > "$env_file" <<EOF
# battery-snapshot.sh $tag: the fixture trees this run reads. Source it before the run: . $env_file || exit 4
# it exports them and re-asserts each fixture (FIXTURE MISSING, status 4) so a missing tree stops the run.
export SCENES_DIR='$scenes' LOD_PACKS_DIR='$lod' PACKS_DIR='$packs'
if grep -qE '^[^#]*[[:space:]]theprototype\.app([[:space:]]|\$)' /etc/hosts 2>/dev/null; then export TWO_PEER=1; else echo "battery-env: /etc/hosts does not map theprototype.app: connect-states / notes-v2 will be FIXTURE MISSING (TWO_PEER)" >&2; fi
for _f in "\$SCENES_DIR/templates/castle-courtyard/scene.tpscene" "\$SCENES_DIR/templates/tavern-interior/scene.tpscene" "\$LOD_PACKS_DIR/architecture-kit" "\$LOD_PACKS_DIR/default" "\$LOD_PACKS_DIR/cube_diorama" "\$PACKS_DIR/architecture-kit"; do
  [ -e "\$_f" ] || { echo "battery-env: FIXTURE MISSING \$_f" >&2; return 4 2>/dev/null || exit 4; }
done
unset _f
EOF
echo "battery-snapshot: fixtures asserted, SCENES_DIR=$scenes LOD_PACKS_DIR=$lod PACKS_DIR=$packs -> before the run: . $env_file || exit 4"
if git -C "$here" diff --quiet "$tag" HEAD -- package-lock.json; then lock=same; else lock=differs; fi
echo "$tag $(git -C "$here" rev-parse --short "$tag^{commit}") (package-lock vs this tree: $lock)" > "$dir/.snap"
# no .git in a snapshot: BATTERY_SHA is the full sha a run records, what `diff` and `baseline save` merge runs by
echo "battery-snapshot: $dir = $tag + .env + certs + the desk tool + tools/agent deps; run it with BATTERY_COMMIT=$tag BATTERY_SHA=$(git -C "$here" rev-parse "$tag^{commit}")"
