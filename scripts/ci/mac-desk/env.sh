# scripts/ci/mac-desk/env.sh -- source me: the environment of a desk battery on a Mac.
#   . scripts/ci/mac-desk/env.sh <tree> <N>      (tree = the run tree; N = workers = E2E slots)
#
# Mirrors .github/workflows/battery.yml's sibling-repo exports, pointed at the pinned clones of scenes, modules and
# packs (battery.json refs) in THEPROTOTYPE_SIBLINGS (default: the tree's parent directory, where a lane's
# checkouts sit beside the trees). Never echo values from here: PEER_CONFIG_SELF is built from the tree's .env.
#
# Knobs (all optional): THEPROTOTYPE_SIBLINGS; MAC_E2E_ENV = a host env file to source first (e.g. one that sets
# E2E_CHROMIUM_EXTRA_ARGS); MAC_DESK_STATE (default ~/.local/state/theprototype/mac-desk) holds deck-paths/, the
# folder the preload sends /home/<user>/... writes to. BATTERY_STATE is the caller's (battery-desk's default if unset).
_T="$(cd "${1:?tree}" && pwd)"; _N="${2:?N}"
_H="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")" && pwd)"   # bash, or zsh ($0 is the sourced file)
_W="${THEPROTOTYPE_SIBLINGS:-$(dirname "$_T")}"; _S="$_W/scenes"; _G="$_S/games"
[ -n "${MAC_E2E_ENV:-}" ] && [ -f "$MAC_E2E_ENV" ] && . "$MAC_E2E_ENV"
# the Mac's WebRTC flag (claude:9 ruling 2026-11-29): two headless pages on a Mac open no data channel without it
export E2E_CHROMIUM_EXTRA_ARGS="${E2E_CHROMIUM_EXTRA_ARGS:---disable-features=WebRtcHideLocalIpsWithMdns}"
export SCENES_DIR=$_S SCENES_REPO=$_S SHELL_SCENES_DIR=$_G GAMES_DIR=$_G FBW_SCENES=$_S/examples
export MODULES_REPO=$_W/modules MODULES_DIR=$_W/modules PACKS_DIR=$_W/packs
for _g in dungeon-realms:DUNGEON_REALMS escape-room:ESCAPE football:FOOTBALL jam-room:JAM_ROOM marble-maze:MARBLE \
         mini-golf:MINIGOLF sky-run:SKY_RUN stars-room:STARS_ROOM target-toss:TARGET_TOSS towers:TOWERS \
         untangle:UNTANGLE waves:WAVES race:RACE; do export "${_g#*:}_TPSCENE=$_G/${_g%%:*}/scene.tpscene"; done
export JELLY_TPSCENE=$_S/examples/jelly-room/scene.tpscene TANK_TPSCENE=$_S/examples/fluid-tank-toy/scene.tpscene \
       POOL_TPSCENE=$_S/examples/pool-party/scene.tpscene \
       PRODUCT_TPSCENE=$_S/templates/product-shot/scene.tpscene
# desk.peer-self: the self-hosted signaling box the tree's .env names (built from it, never printed)
PEER_CONFIG_SELF="$(node -e '
const f=process.argv[1];if(!require("fs").existsSync(f))process.exit(0);
const t=require("fs").readFileSync(f,"utf8");const v={};
for(const l of t.split("\n")){const m=l.match(/^\s*(VITE_PEER_[A-Z]+)\s*=\s*"?([^"#]*?)"?\s*$/);if(m)v[m[1]]=m[2];}
if(v.VITE_PEER_HOST)process.stdout.write(JSON.stringify({mode:"custom",custom:{host:v.VITE_PEER_HOST,port:Number(v.VITE_PEER_PORT||443),path:v.VITE_PEER_PATH||"/peerjs",secure:String(v.VITE_PEER_SECURE||"true")!=="false"}}));
' "$_T/.env")"
export PEER_CONFIG_SELF
export E2E_SLOTS=$_N E2E_PC= E2E_REMOTE= CONSTRAINTS_PROD_URL=off E2E_NO_PERF_OFFER=1
export MAC_DECK_ROOT="${MAC_DECK_ROOT:-${MAC_DESK_STATE:-$HOME/.local/state/theprototype/mac-desk}/deck-paths}"
mkdir -p "$MAC_DECK_ROOT"
export MAC_CTRL_AS_META=1   # preload 6: Control -> ControlOrMeta in key strings (macOS Cmd shortcuts)
case " ${NODE_OPTIONS:-} " in *"$_H/pw-preload.cjs"*) ;; *) export NODE_OPTIONS="--require $_H/pw-preload.cjs${NODE_OPTIONS:+ $NODE_OPTIONS}" ;; esac
unset _T _N _W _S _G _H _g
