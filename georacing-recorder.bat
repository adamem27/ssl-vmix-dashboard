@echo off
rem Double-click on the race day: records the GeoRacing live data of every race of the event (see scripts\georacing\README.md).
rem Leave the window open during the races. Close it to stop.
cd /d "%~dp0"
rem Never wait for a GitHub sign-in: without a saved one the current version runs.
set GIT_TERMINAL_PROMPT=0
set GCM_INTERACTIVE=never
git pull --ff-only >nul 2>&1
if not exist data mkdir data
if not exist data\georacing-token.txt (
  set /p GRTOKEN=GeoRacing token: 
  call echo %%GRTOKEN%%> data\georacing-token.txt
)
set EVENT=102239
set /p EVENT=Event ID [102239]: 
node scripts\georacing\recorder.mjs --event %EVENT%
pause
