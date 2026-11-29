@echo off

REM UPDATE.bat            pull; if something changed, restart the server
REM UPDATE.bat restart    the same, but restart even when nothing changed
REM
REM Automatic restart needs a launcher that can start itself again. RUN.bat
REM does. A private launcher (run-*.bat kept outside the repo) needs two
REM changes, made while its server is stopped - PORT is that launcher's port:
REM   1. just above its "npm run dev" line, add these two lines:
REM        if exist ".restart-requested" del ".restart-requested"
REM        >".launcher-port" echo PORT
REM   2. replace its "npm run dev -- -p PORT" line with this ONE line:
REM        call npm run dev -- -p PORT & if exist ".restart-requested" (del ".restart-requested" & "%~f0")
REM Without them this script still updates, and says to restart by hand.
REM See web-app\scripts\restart-server.ps1 for how the pieces fit.

REM cmd reads a .bat from disk line by line WHILE it runs, and "git pull" below
REM may rewrite this very file. So the script first copies itself to %TEMP% and
REM continues from the copy; the copy is told where the repo is.
if /i "%~1"=="--from" goto :fromcopy
copy /y "%~f0" "%TEMP%\memorhiza-update.bat" >nul 2>nul
if errorlevel 1 goto :inplace
"%TEMP%\memorhiza-update.bat" --from "%~dp0." %*
:fromcopy
for %%I in ("%~2") do set "REPO=%%~fI"
shift
shift
goto :start
:inplace
for %%I in ("%~dp0.") do set "REPO=%%~fI"
:start
set "FORCE_RESTART="
if /i "%~1"=="restart" set "FORCE_RESTART=1"

REM A .bat runs in whatever directory the CALLER was in, not where the file
REM lives. Without this line `git pull` ran inside the caller's cwd - for a
REM digital being that is its own workspace, which is not a repo, so the whole
REM script failed with "fatal: not a git repository". Same %~dp0 trick RUN.bat
REM already uses.
cd /d "%REPO%"

if not exist ".git" (
  echo [ERROR] No .git next to this script.
  echo         UPDATE.bat must stay in the Memorhiza repo root.
  echo         Looked in: %REPO%
  pause
  exit /b 1
)

REM Remember where we were so we can report what the pull actually changed.
for /f %%H in ('git rev-parse HEAD') do set "BEFORE=%%H"

git pull
if errorlevel 1 (
  echo.
  echo [ERROR] git pull failed - see the message above. Nothing was updated.
  pause
  exit /b 1
)

for /f %%H in ('git rev-parse HEAD') do set "AFTER=%%H"

if "%BEFORE%"=="%AFTER%" (
  echo.
  echo ==^> Already up to date - nothing changed.
  if defined FORCE_RESTART goto :restart
  goto :done
)

REM node_modules is gitignored, so a pull never brings it. Only act when the
REM lockfile actually moved.
git diff --name-only %BEFORE% %AFTER% | findstr /i "package-lock.json" >nul
if errorlevel 1 goto :nodeps

echo.
echo ==^> Dependencies changed - node_modules must be synced with "npm install".
echo.
echo     Do this ONLY with the Memorhiza server for THIS tree STOPPED. A running
echo     server locks native files (Turbopack keeps lightningcss loaded), and
echo     an installer cannot replace a file the OS has locked - it dies with
echo     EPERM. "npm install" touches ONLY the packages that actually changed,
echo     so it steps around files that did not. "npm ci" (used before here)
echo     wipes node_modules whole and so trips on the first locked native file
echo     even when that package never changed - that is the EPERM you just saw
echo     on the pilot machine. INSTALL.bat already uses npm install; this now
echo     matches it. A being that ran this in its OWN tree would still disturb
echo     the environment hosting its turn, so it is never automatic.
echo.
REM `set /p` with stdin at EOF - a being running this through a shell, or a plain
REM double-click with nothing piped - leaves ANSWER = N untouched (measured same
REM as the pause below), so the npm install branch is unreachable without a human
REM physically typing y. goto/labels, NOT a ( ) block, so %ANSWER% is read AFTER
REM set /p runs - inside a block it would expand once at parse time and always
REM see the old value (the classic delayed-expansion trap).
set "ANSWER=N"
set /p "ANSWER=    Server stopped? Type y to run npm install now [y/N]: "
if /i not "%ANSWER%"=="y" goto :skipci
echo.
echo ==^> Running npm install in web-app ...
pushd "%REPO%\web-app"
call npm install
popd
echo.
echo ==^> npm install done. If it failed with EPERM on a .node file, the server
echo     or antivirus still had it locked - fully stop Memorhiza (and let it release),
echo     then run INSTALL.bat.
goto :nodeps

:skipci
echo.
echo ==^> Skipped. Run "npm install" inside web-app yourself before starting Memorhiza.

:nodeps

echo.
echo ==^> Updated.

:restart
REM Restart the server so the new code is what runs. The script prints why
REM when it does not offer one (no keyboard / old launcher / server not running).
set "RPORT="
set "RCHECK=%TEMP%\memorhiza-restart-check.txt"
powershell -NoProfile -ExecutionPolicy Bypass -File "%REPO%\web-app\scripts\restart-server.ps1" -Mode check > "%RCHECK%"
if errorlevel 1 (
  type "%RCHECK%"
  echo.
  echo ==^> Not restarted automatically - restart Memorhiza by hand for server-side changes.
  goto :done
)
set /p RPORT=<"%RCHECK%"
echo.
echo ==^> Memorhiza on port %RPORT% will restart now. Every turn running in this
echo     house is cut. Press N within 10 seconds to skip.
choice /C YN /T 10 /D Y /N /M "    Restart? [Y/n] "
if errorlevel 2 (
  echo ==^> Skipped. Restart Memorhiza by hand for server-side changes.
  goto :done
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%REPO%\web-app\scripts\restart-server.ps1" -Mode restart
echo     Open tabs: reload them once the server answers ^(Ctrl+Shift+R^).

:done
REM `pause` is safe here even when a being runs this through a shell: measured
REM 2026-10-09, with stdin at EOF it prints its prompt and falls straight
REM through instead of hanging. Keep it so a human double-clicking the file can
REM still read the output before the window closes.
pause
