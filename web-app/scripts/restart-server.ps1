# Stops the Memorhiza dev server of THIS tree so its launcher starts it again.
# Called by UPDATE.bat; safe to run by hand:
#   powershell -ExecutionPolicy Bypass -File web-app\scripts\restart-server.ps1 -Mode check
#   powershell -ExecutionPolicy Bypass -File web-app\scripts\restart-server.ps1 -Mode restart
#
# How the restart works (three cooperating pieces):
#   1. The launcher (RUN.bat, or a private run-*.bat) writes its port into
#      web-app\.launcher-port before it starts the server, and its server line
#      ends with: if exist ".restart-requested" ( del ... & "%~f0" )
#      i.e. when the server ends and that file is there, the launcher runs
#      itself again from the top - same window, same environment variables,
#      .next cleared as on any start.
#   2. This script writes web-app\.restart-requested and ends the server.
#   3. The launcher sees the file and starts over.
# A launcher WITHOUT piece 1 writes no .launcher-port, and then this script
# refuses: ending a server nobody will start again is worse than a manual
# restart.
#
# What is ended: the `next dev` node process (the parent of the process that
# listens on the port) with its children. Measured 2026-11-29 on Next 16:
#   listener node <- node "next dev -p PORT" <- cmd /c <- node npm-cli <- cmd (the .bat)
# Ending the `next dev` node lets `cmd /c` and npm return on their own, so the
# .bat reaches its next statement. The walk goes up only through node.exe and
# stops at the first non-node parent, so npm itself is never the target.
#
# No keyboard, no restart: when stdin is redirected (a program ran this - e.g.
# a digital being through a shell tool) the script refuses unless -Force. A
# restart cuts every turn running in this house, including the turn of the
# being that asked for it.
#
# Exit codes: 0 ok / restart done. 2 = not offered (reason printed). 1 = tried and failed.
param(
  [ValidateSet('check', 'restart')] [string]$Mode = 'check',
  [switch]$Force
)
$ErrorActionPreference = 'Stop'
$webApp = Split-Path -Parent $PSScriptRoot
$portFile = Join-Path $webApp '.launcher-port'
$flagFile = Join-Path $webApp '.restart-requested'

function Say([string]$s) { Write-Host "    $s" }

if (-not $Force -and [Console]::IsInputRedirected) {
  Say 'Not restarting: no keyboard is attached (this was run by a program).'
  exit 2
}
if (-not (Test-Path $portFile)) {
  Say 'Not restarting: this server was started by a launcher that cannot restart itself.'
  Say 'Restart Memorhiza by hand. To make UPDATE.bat do it: the two changes listed at the top of UPDATE.bat.'
  exit 2
}
$port = 0
if (-not [int]::TryParse((Get-Content $portFile -TotalCount 1).Trim(), [ref]$port) -or $port -le 0) {
  Say "Not restarting: $portFile does not hold a port number."
  exit 2
}
$listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $listener) {
  Say "Nothing is listening on port $port - the server is not running, so there is nothing to restart."
  exit 2
}

# Walk up through node.exe parents; the topmost node in that unbroken chain is the target.
$target = $null
$procId = [int]$listener.OwningProcess
for ($i = 0; $i -lt 6 -and $procId; $i++) {
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$procId"
  if (-not $p -or $p.Name -notmatch '^node(\.exe)?$') { break }
  $target = $p
  $procId = [int]$p.ParentProcessId
}
if (-not $target) {
  Say "Not restarting: the process listening on port $port is not node."
  exit 2
}
# The server must belong to THIS tree - a stale .launcher-port must not end another install's server.
$cmdLines = @($target.CommandLine)
$own = Get-CimInstance Win32_Process -Filter "ProcessId=$([int]$listener.OwningProcess)"
if ($own) { $cmdLines += $own.CommandLine }
$mine = $false
foreach ($c in $cmdLines) { if ($c -and $c.ToLower().Contains($webApp.ToLower())) { $mine = $true } }
if (-not $mine -and -not $Force) {
  Say "Not restarting: the server on port $port was not started from $webApp."
  exit 2
}

if ($Mode -eq 'check') { Write-Output $port; exit 0 }

Set-Content -Path $flagFile -Value '1' -Encoding ascii
& taskkill /T /F /PID $target.ProcessId | Out-Null
if ($LASTEXITCODE -ne 0) {
  Remove-Item $flagFile -ErrorAction SilentlyContinue
  Say "Could not end the server (taskkill exit $LASTEXITCODE). Restart Memorhiza by hand."
  exit 1
}
Say "Server on port $port ended. Its launcher window is starting it again (first page is slow: the build cache was cleared)."
exit 0
