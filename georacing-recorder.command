#!/bin/bash
# Double-click on the race day (macOS): records the GeoRacing live data of every race of the event.
# Leave the window open during the races. Close it (or Ctrl+C) to stop. See scripts/georacing/README.md.
cd "$(dirname "$0")"
export GIT_TERMINAL_PROMPT=0 # never wait for a GitHub sign-in: without a saved one the current version runs
git pull --ff-only >/dev/null 2>&1
mkdir -p data
if [ ! -s data/georacing-token.txt ]; then
  read -r -p "GeoRacing token: " GRTOKEN
  printf '%s' "$GRTOKEN" > data/georacing-token.txt
fi
read -r -p "Event ID [102239]: " EVENT
node scripts/georacing/recorder.mjs --event "${EVENT:-102239}"
