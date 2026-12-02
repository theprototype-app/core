# scripts/ci/mac-desk/lib.sh -- source me: the small helpers slot.sh and built.sh share (macOS, bash 3.2 safe).

# the pid listening on tcp <port>, if any
mac_listener() { lsof -nP -ti "tcp:$1" -sTCP:LISTEN 2>/dev/null | head -1; }

# hard-link count of a file (GNU stat first, BSD stat as the fallback)
mac_links() { stat -c %h "$1" 2>/dev/null || /usr/bin/stat -f %l "$1"; }

# stop whatever listens on <port>: its process group (never our own), then the pid, then KILL
mac_stop_port() {
  local port="$1" pid pg me
  me="$(ps -o pgid= -p $$ | tr -d ' ')"
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    pid="$(mac_listener "$port")"; [ -n "$pid" ] || return 0
    pg="$(ps -o pgid= -p "$pid" 2>/dev/null | tr -d ' ')"
    if [ -n "$pg" ] && [ "$pg" != "$me" ]; then kill -TERM -- "-$pg" 2>/dev/null; else kill -TERM "$pid" 2>/dev/null; fi
    sleep 1
  done
  pid="$(mac_listener "$port")"; [ -n "$pid" ] && kill -KILL "$pid" 2>/dev/null
  return 0
}

# wait until <url> answers 200 (self-signed certs), at most <secs> seconds
mac_wait_200() {
  local url="$1" secs="$2" code
  for _ in $(seq 1 "$secs"); do
    code="$(curl -sk -o /dev/null -w '%{http_code}' --max-time 60 "$url" 2>/dev/null)"
    [ "$code" = 200 ] && return 0
    sleep 1
  done
  return 1
}
