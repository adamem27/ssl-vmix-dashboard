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

update() {
  local json id url current
  json="$(curl -fsSL --max-time 15 -H 'Accept: application/vnd.github+json' "https://api.github.com/repos/$REPO/releases/tags/$TAG" 2>/dev/null)" || { say "Update check skipped (offline?). Starting the current version."; return; }
  [ -x "$NODE" ] || NODE_JS="$(command -v node)"
  read -r id url < <(printf '%s' "$json" | "${NODE_JS:-$NODE}" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const a=(JSON.parse(s).assets||[]).find(x=>x.name===process.argv[1]);console.log(a?`${a.id} ${a.browser_download_url}`:"")})' "$ASSET" 2>/dev/null)
  [ -n "$id" ] || { say "No build published yet."; return; }
  current="$(cat "$APP/version.txt" 2>/dev/null)"
  [ "$current" = "$id" ] && { say "Up to date."; return; }
  say "Downloading the new version..."
  rm -rf "$ROOT/update.tmp" && mkdir -p "$ROOT/update.tmp"
  if curl -fL --max-time 600 -o "$ROOT/update.zip" "$url" && ditto -x -k "$ROOT/update.zip" "$ROOT/update.tmp"; then
    rm -rf "$ROOT/app.old"; [ -d "$APP" ] && mv "$APP" "$ROOT/app.old"
    mv "$ROOT/update.tmp/app" "$APP" && echo "$id" > "$APP/version.txt"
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

[ "$SSL_NO_UPDATE" = "1" ] || update
[ -x "$NODE" ] || fail "The app is missing in $APP. Connect to the internet and start again."

# a dashboard left running from an earlier start
lsof -ti tcp:"$PORT" -sTCP:LISTEN 2>/dev/null | xargs kill 2>/dev/null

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
