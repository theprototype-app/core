#!/usr/bin/env bash
# scripts/ci/mac-desk/split-sync.sh <tree> <mac-host> <base> <commit>
#
# The Mac half of a split battery (battery-desk.cjs queue --split pc,mac), made ready from the pc host before the
# first Mac worker starts. battery-desk runs it; nobody needs to. <mac-host> is an ssh host alias from local config
# (BATTERY_SPLIT_MAC_HOST), <base> a folder relative to the Mac's HOME (BATTERY_SPLIT_MAC_DIR/<run name>).
#
#   1. <base>/tree: the run tree mirrored with rsync --delete (its .env and certs/ too, which a battery needs; never
#      node_modules, .git or outputs). The commit is the pc tree's: the queue's hello says when a worker's tree differs.
#   2. <base>/in: every INPUT the run's environment names, mirrored: a value that is an existing path under HOME here
#      (a scenes checkout, the modules repo, packs, a *_TPSCENE file, E2E_PC_INPUTS) goes to <base>/in/<the same path
#      under HOME>. Not node_modules, not .git.
#   3. <base>/env.sh: that environment with every path rewritten (the tree -> <base>/tree, HOME -> <base>/in), for
#      split-worker.sh to source over mac-desk/env.sh. Not sent, as e2e-pc does: what describes this machine or
#      session (PATH, XDG_*, NODE_OPTIONS, slots, the dev server's APP_URL, BATTERY_*), a value under this machine's
#      own ~/.local ~/.cache ~/.config, and any name holding TOKEN, SECRET, PASSWORD, API_KEY, PRIVATE_KEY or CREDENTIAL.
#   4. node_modules (the tree and tools/agent) by lockfile hash, kept in <base>/../.node_modules/<hash> and hard-linked
#      into the tree, so the next run of the same lockfile skips npm ci; then Playwright's chromium for that version.
# Exit 0 = ready. Never prints a value from the environment or the tree's .env.
set -uo pipefail
tree="$(cd "${1:?tree}" && pwd)"; host="${2:?mac host}"; base="${3:?base}"; commit="${4:-}"
case "$base" in /*|*..*) echo "split-sync: <base> is relative to the Mac's HOME, without .." >&2; exit 2 ;; esac
[ -f "$tree/.env" ] && [ -f "$tree/certs/localhost.key" ] || { echo "split-sync: $tree has no .env or certs/localhost.key (a battery tree needs both)" >&2; exit 3; }
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=20)
rhome="$("${SSH[@]}" "$host" 'printf %s "$HOME"')" || { echo "split-sync: the Mac does not answer over ssh" >&2; exit 4; }
[ -n "$rhome" ] || exit 4
rbase="$rhome/$base"
"${SSH[@]}" "$host" "mkdir -p '$rbase/tree' '$rbase/in'" || exit 4
t0=$(date +%s)

# 1. the tree
rsync -a --delete --exclude node_modules --exclude .git --exclude /test-results --exclude /build --exclude /.svelte-kit \
  --exclude .vite --exclude /.snap --exclude /coverage --exclude '/static/third-party-notices.*' --exclude /static/version.json \
  "$tree/" "$host:$rbase/tree/" || { echo "split-sync: rsync of the tree failed" >&2; exit 5; }
echo "split-sync: tree mirrored ($(( $(date +%s) - t0 )) s)"

# 2 + 3. the environment and its inputs
deny='^(PATH|HOME|USER|LOGNAME|SHELL|PWD|OLDPWD|SHLVL|_|TERM.*|COLORTERM|TMPDIR|LANG|LANGUAGE|LC_.*|TMUX.*|SSH_.*|DISPLAY|WAYLAND_.*|XAUTHORITY|XDG_.*|DBUS_.*|LD_.*|NODE_OPTIONS|NODE_PATH|PLAYWRIGHT_.*|PW_.*|npm_.*|NVM_.*|CLAUDE.*|ANTHROPIC_.*|MUX.*|WATCHDOG_.*|MAIL|HOSTNAME|EDITOR|VISUAL|PAGER|LS_COLORS|LESS.*|PS[1-4]|PROMPT_COMMAND|HIST.*|WSL.*|WT_.*|GPG_.*|SUDO_.*|GH_.*|GITHUB_.*|AWS_.*|APP_URL|BATTERY_.*|E2E_SLOT.*|E2E_SLOTS|E2E_PC|E2E_PC_ENV|E2E_REMOTE.*|E2E_GPU_ALL|E2E_PREFER|E2E_CHROMIUM_EXTRA_ARGS|E2E_SLOT_LOCK|SPLIT_.*)$'
secret='TOKEN|SECRET|PASSWORD|PASSWD|API_KEY|PRIVATE_KEY|CREDENTIAL'
envf="$(mktemp)"; inputs="$(mktemp)"; trap 'rm -f "$envf" "$inputs"' EXIT
printf '# written by split-sync.sh: the pc run environment, paths rewritten to this Mac (sourced by split-worker.sh)\n' > "$envf"
nvars=0
while IFS= read -r -d '' kv; do
  name="${kv%%=*}"; val="${kv#*=}"
  [[ "$name" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
  [[ "$name" =~ $deny ]] && continue
  [[ "${name^^}" =~ $secret ]] && continue
  own=0
  for w in $val; do
    case "$w" in "$HOME"/.local/*|"$HOME"/.cache/*|"$HOME"/.config/*|"$HOME"/.ssh/*|"$HOME"/.npm/*|"$HOME"/.claude*) own=1 ;; esac
  done
  [ "$own" = 1 ] && continue
  for w in $val; do
    case "$w" in "$tree"|"$tree"/*) ;; "$HOME"/?*) [ -e "$w" ] && printf '%s\n' "$w" >> "$inputs" ;; esac
  done
  new="${val//$tree/$rbase/tree}"; new="${new//$HOME\//$rbase/in/}"
  printf 'export %s=%q\n' "$name" "$new" >> "$envf"; nvars=$((nvars + 1))
done < <(env -0)
[ -n "$commit" ] && printf 'export BATTERY_COMMIT=%q\n' "$commit" >> "$envf"
# the inputs, outermost first (a path inside another listed one rides with it)
sort -u "$inputs" | awk 'NR==1 || index($0, last "/") != 1 { print; last = $0 }' > "$inputs.top"
n_in=0
while IFS= read -r p; do
  rel="${p#"$HOME"/}"
  if [ -d "$p" ]; then
    rsync -a --delete --mkpath --exclude node_modules --exclude .git "$p/" "$host:$rbase/in/$rel/" || { echo "split-sync: rsync of an input failed" >&2; exit 6; }
  else
    rsync -a --mkpath "$p" "$host:$rbase/in/$rel" || { echo "split-sync: rsync of an input failed" >&2; exit 6; }
  fi
  n_in=$((n_in + 1))
done < "$inputs.top"
rm -f "$inputs.top"
rsync -a "$envf" "$host:$rbase/env.sh" || exit 6
echo "split-sync: $n_in input path(s), $nvars variable(s) ($(( $(date +%s) - t0 )) s)"

# 4. node_modules by lockfile hash, and the browser
"${SSH[@]}" "$host" bash -s -- "$rbase" <<'REMOTE' || { echo "split-sync: npm ci / playwright on the Mac failed" >&2; exit 7; }
set -uo pipefail
rbase="$1"; cache="$(dirname "$rbase")/.node_modules"; cd "$rbase/tree" || exit 1
for d in . tools/agent; do
  [ -f "$d/package-lock.json" ] || continue
  h="$( (shasum -a 256 "$d/package-lock.json"; node -v; uname -m) | shasum -a 256 | cut -c1-16)"
  key="$cache/$(echo "$d" | tr / _)-$h"
  if [ ! -d "$key/node_modules" ]; then
    (cd "$d" && npm ci --no-audit --no-fund --loglevel=error) > "$rbase/npm-ci.log" 2>&1 || { tail -20 "$rbase/npm-ci.log" >&2; exit 1; }
    mkdir -p "$key" && rm -rf "$key/node_modules" && cp -al "$d/node_modules" "$key/node_modules"
  elif [ ! -d "$d/node_modules" ] || ! [ "$d/node_modules/.package-lock.json" -ef "$key/node_modules/.package-lock.json" ]; then
    rm -rf "$d/node_modules" && cp -al "$key/node_modules" "$d/node_modules"
  fi
done
npx --no-install playwright install chromium > "$rbase/playwright.log" 2>&1 || { tail -5 "$rbase/playwright.log" >&2; exit 1; }
echo "split-sync: node_modules + chromium ready"
REMOTE
echo "split-sync: ready in $(( $(date +%s) - t0 )) s"
