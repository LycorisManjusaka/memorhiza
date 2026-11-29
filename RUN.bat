@echo off

cd /d "%~dp0web-app"

if not exist "package.json" (
  echo [ERROR] web-app not found next to this script.
  echo         Expected: %~dp0web-app
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [ERROR] node_modules is missing in web-app.
  echo         node_modules is gitignored, so `git pull` does NOT bring it.
  echo         Run INSTALL.bat once, or run this inside web-app:  npm ci
  pause
  exit /b 1
)

REM Marker so the running instance can identify itself later.
set NEXUS_INSTANCE=default

REM Clear the dev build cache before starting. On 2026-11-11 a stylesheet
REM change arrived by git pull and the server kept serving the old CSS out of
REM .next across several restarts; deleting .next fixed it. Cost: the first
REM page after each start compiles from scratch and is slower.
REM Skipped when something already listens on the port, so a second launch
REM cannot delete the cache under a running server.
netstat -ano | findstr /R /C:":3000 .*LISTENING" >nul
if errorlevel 1 if exist ".next" rmdir /s /q ".next"

REM Open the browser once the dev server is actually answering on :3000.
REM Runs detached so it can poll while `npm run dev` holds this window.
REM Polls for up to ~90s; if the server never comes up, it just gives up
REM silently rather than opening a browser tab pointed at nothing.
REM Not on a restart asked for by UPDATE.bat - the tab is already open.
if defined MEMORHIZA_RESTARTED goto :serve
echo Memorhiza is starting - your browser will open when the server is ready.
start "" /b powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$url='http://localhost:3000/';" ^
  "for ($i=0; $i -lt 90; $i++) {" ^
  "  try { Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2 | Out-Null; Start-Process $url; break }" ^
  "  catch { Start-Sleep -Seconds 1 } }"

:serve
REM Restart on request (UPDATE.bat -> web-app\scripts\restart-server.ps1):
REM .launcher-port says "this launcher starts itself again, and on this port";
REM when the server ends and .restart-requested is there, this file runs again
REM from the top. Both halves sit on ONE line on purpose: cmd reads a .bat from
REM disk as it goes, a pull may have rewritten this file meanwhile, and a line
REM already read is safe from that. Ended any other way (Ctrl+C, a crash), the
REM file is absent and the window stays open on "pause" as before.
if exist ".restart-requested" del ".restart-requested"
>".launcher-port" echo 3000
call npm run dev -- -p 3000 & if exist ".restart-requested" (del ".restart-requested" & set "MEMORHIZA_RESTARTED=1" & "%~f0")
pause
