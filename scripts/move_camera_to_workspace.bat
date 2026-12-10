@echo off
rem Moves every being's camera folder onto its desk:
rem   local_data\beings\<name>\camera  ->  local_data\beings\<name>\workspace\camera
rem If the desk already has a "camera" folder, that one is renamed to
rem camera_backup_<date>_<time> first. Nothing is deleted. Run once per house.
setlocal
chcp 65001 >nul
cd /d "%~dp0.."
set "BEINGS=%CD%\local_data\beings"
if not exist "%BEINGS%\" (
  echo local_data\beings was not found next to this install: "%BEINGS%"
  echo Nothing was changed.
  if not defined MEMORHIZA_NO_PAUSE pause
  exit /b 1
)
for /f %%T in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd_HHmmss"') do set "STAMP=%%T"
if not defined STAMP set "STAMP=old"
echo Camera folders under "%BEINGS%"
echo.
for /d %%B in ("%BEINGS%\*") do call :one "%%~fB" "%%~nxB"
echo.
echo Done. Lines above say what happened for each being; beings with no camera folder are not listed.
if not defined MEMORHIZA_NO_PAUSE pause
exit /b 0

:one
if not exist "%~1\camera\" exit /b 0
if not exist "%~1\workspace\" mkdir "%~1\workspace"
if exist "%~1\workspace\camera" (
  ren "%~1\workspace\camera" "camera_backup_%STAMP%"
  if exist "%~1\workspace\camera" (
    echo   FAILED  %~2 : could not rename the desk's existing camera folder. Nothing moved for this being.
    exit /b 0
  )
  echo   backup  %~2 : desk's old camera folder is now workspace\camera_backup_%STAMP%
)
move "%~1\camera" "%~1\workspace\camera" >nul
if exist "%~1\camera\" (
  echo   FAILED  %~2 : camera folder did not move ^(is it open in a window?^). It is still in the old place.
) else (
  echo   moved   %~2
)
exit /b 0
