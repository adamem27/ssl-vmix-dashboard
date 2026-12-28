#!/bin/bash
# SSL dashboard on a Mac. Started by "SSL Dashboard.command".
# 1) downloads the newest build from GitHub (when online), 2) runs the dashboard and restarts it if it stops.
# Data (database, images, ssl-vmix.xlsx) lives in ./data and is never touched by updates.
ROOT="$(cd "$(dirname "$0")" && pwd)"
REPO='adamem27/ssl-vmix-dashboard'
TAG='mac-latest'
ARCH="$(uname -m)"; [ "$ARCH" = "x86_64" ] && ARCH=x64
ASSET="ssl-dashboard-mac-$ARCH.zip"
PORT="${PORT:-4310}"
APP="$ROOT/app"
NODE="$APP/node/bin/node"
cd "$ROOT" || exit 1
say() { echo "$(date +%H:%M:%S)  $*"; }
fail() { echo; echo "ERROR: $*"; read -r -p "Take a photo of this window, then press Enter to close."; exit 1; }

# files downloaded from the internet are blocked by macOS until allowed; this folder is ours
xattr -dr com.apple.quarantine "$ROOT" 2>/dev/null

# The repository is private: GitHub gives the updates only with the "update key", a token that may read this repository.
# It is asked for once, when GitHub refuses, and kept in update-key.txt. Without one the public address is tried.
KEYFILE="$ROOT/update-key.txt"
KEY="$(cat "$KEYFILE" 2>/dev/null | tr -d '[:space:]')"
# api <address> <accept> [curl options]: the key goes in through stdin, so the list of processes does not show it
api() { local at="$1" accept="$2"; shift 2; printf 'header = "Authorization: Bearer %s"\n' "$KEY" | curl -fsSL -K - -H "Accept: $accept" "$@" "https://api.github.com/repos/$REPO/$at"; }
# published <file> [curl options]: a file of the release
published() {
  local file="$1" id; shift
  [ -n "$KEY" ] || { curl -fsSL "$@" "https://github.com/$REPO/releases/download/$TAG/$file"; return; }
  id="$(api "releases/tags/$TAG" application/vnd.github+json --max-time 15 | "$NODE" -e 'let t="";process.stdin.on("data",d=>t+=d).on("end",()=>{const a=JSON.parse(t).assets.find(x=>x.name===process.argv[1]);if(a)console.log(a.id)})' "$file" 2>/dev/null)"
  [ -n "$id" ] && api "releases/assets/$id" application/octet-stream "$@"
}
online() { curl -s -o /dev/null --max-time 10 https://api.github.com/zen; }
# Asks for the key; goes on by itself after 30 s, so a start without a person is never stuck.
ask_key() {
  local typed; [ -t 0 ] || return 1
  [ -n "$KEY" ] && echo "GitHub does not accept the saved update key." || echo "Updates need the update key."
  read -r -s -t 30 -p "Paste it and press Enter (Enter alone or 30 s: start without the update): " typed; echo
  typed="$(printf %s "$typed" | tr -cd 'A-Za-z0-9_-')"; [ -n "$typed" ] || return 1
  KEY="$typed"; (umask 077; printf '%s\n' "$KEY" > "$KEYFILE")
}

update() {
  local latest name="${ASSET%.zip}.txt"
  # a small text file next to the package names its build; the package itself (about 90 MB) is fetched only when it differs
  latest="$(published "$name" --max-time 15 2>/dev/null | tr -d '[:space:]')"
  if [ -z "$latest" ] && online && ask_key; then
    latest="$(published "$name" --max-time 15 2>/dev/null | tr -d '[:space:]')"
    [ -n "$latest" ] || say "This key does not open the updates."
  fi
  [ -n "$latest" ] || { say "Update check skipped (offline, or no valid update key). Starting the current version."; return; }
  [ "$(cat "$APP/build.txt" 2>/dev/null)" = "$latest" ] && { say "Up to date."; return; }
  say "Downloading the new version (about 90 MB)..."
  rm -rf "$ROOT/update.tmp" && mkdir -p "$ROOT/update.tmp"
  if published "$ASSET" --max-time 600 -o "$ROOT/update.zip" && ditto -x -k "$ROOT/update.zip" "$ROOT/update.tmp" && [ -f "$ROOT/update.tmp/app/app.cjs" ] && [ -x "$ROOT/update.tmp/app/node/bin/node" ]; then
    rm -rf "$ROOT/app.old"; [ -d "$APP" ] && mv "$APP" "$ROOT/app.old"
    mv "$ROOT/update.tmp/app" "$APP"
    # a new launcher for the next start (a rename: this running copy stays intact)
    [ -f "$ROOT/update.tmp/launcher.sh" ] && cp "$ROOT/update.tmp/launcher.sh" "$ROOT/launcher.sh.tmp" && chmod +x "$ROOT/launcher.sh.tmp" && mv "$ROOT/launcher.sh.tmp" "$ROOT/launcher.sh"
    xattr -dr com.apple.quarantine "$APP" 2>/dev/null
    rm -rf "$ROOT/app.old"
    say "Updated."
  else
    say "Download failed. Starting the current version."
  fi
  rm -rf "$ROOT/update.tmp" "$ROOT/update.zip"
}

# A dashboard left running from an earlier start of this folder: its window's launcher and its server. Nothing else is touched.
stop_previous() {
  ps -axww -o pid=,ppid=,command= | while read -r pid ppid cmd; do
    [ "$pid" = "$$" ] || [ "$ppid" = "$$" ] && continue
    case "$cmd" in *"$ROOT/launcher.sh"*|*"$APP/app.cjs"*) kill "$pid" 2>/dev/null ;; esac
  done
}
busy() { lsof -nP -i tcp:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

stop_previous
[ "$SSL_NO_UPDATE" = "1" ] || update
[ -x "$NODE" ] || fail "The app is missing in $APP. Connect to the internet and start again."

for i in 1 2 3 4 5; do busy "$PORT" || break; sleep 1; done
if busy "$PORT"; then
  taken="$PORT"
  while busy "$PORT"; do PORT=$((PORT + 1)); done
  say "Port $taken is used by another program, so the dashboard runs on $PORT."
fi

export DATA_DIR="$ROOT/data" PORT HOST="${HOST:-0.0.0.0}" NODE_ENV=production TRACK_PORT="${TRACK_PORT:-5004}"
mkdir -p "$DATA_DIR"
say "Dashboard: http://localhost:$PORT  (Tracking: http://localhost:$PORT/racing)"
say "Trackers send to this Mac's address, port $TRACK_PORT. Close this window to stop."
( for i in $(seq 1 30); do sleep 1; curl -fs "http://127.0.0.1:$PORT/api/health" >/dev/null && { open "http://localhost:$PORT/racing"; break; }; done ) &
while true; do
  "$NODE" "$APP/app.cjs"
  say "The dashboard stopped. Restarting in 3 s (close the window to quit)."
  sleep 3
done
