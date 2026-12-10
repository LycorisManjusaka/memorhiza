@echo off
rem Moves every being's camera folder onto its desk:
rem   local_data\beings\<name>\camera  ->  local_data\beings\<name>\workspace\camera
rem If the desk already has a "camera" folder, that one is renamed to
rem camera_backup_<date>_<time> first. Nothing is deleted. Run once per house.
rem Also moves theme.css the same way:
rem   local_data\beings\<name>\theme.css  ->  local_data\beings\<name>\workspace\theme.css
rem Safe to run again: a being that was already moved is skipped.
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
echo Camera folders and theme.css under "%BEINGS%"
echo.
for /d %%B in ("%BEINGS%\*") do call :one "%%~fB" "%%~nxB"
echo.
echo Done. Lines above say what happened for each being; beings with nothing to move are not listed.
if not defined MEMORHIZA_NO_PAUSE pause
exit /b 0

:one
call :theme "%~1" "%~2"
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

:theme
rem Same move for the palette: beings\<name>\theme.css -> workspace\theme.css.
if not exist "%~1\theme.css" exit /b 0
if not exist "%~1\workspace\" mkdir "%~1\workspace"
if exist "%~1\workspace\theme.css" (
  ren "%~1\workspace\theme.css" "theme_backup_%STAMP%.css"
  if exist "%~1\workspace\theme.css" (
    echo   FAILED  %~2 : could not rename the desk's existing theme.css. Theme not moved for this being.
    exit /b 0
  )
  echo   backup  %~2 : desk's old theme.css is now workspace\theme_backup_%STAMP%.css
)
move "%~1\theme.css" "%~1\workspace\theme.css" >nul
if exist "%~1\theme.css" (
  echo   FAILED  %~2 : theme.css did not move. It is still in the old place.
) else (
  echo   moved   %~2 ^(theme.css^)
)
exit /b 0
