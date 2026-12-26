# ---------------------------------------------------------------------------
#  MEMORHIZA's own search instance (SearXNG) -- installer step.
#
#  ふわふわ, 2026-12-27: the instance must come with Memorhiza, not be a window
#  somebody has to remember to open. INSTALL.bat calls this; it can also be run
#  on its own to repair or re-install:
#
#      powershell -ExecutionPolicy Bypass -File web-app\scripts\install-searxng.ps1
#
#  NEVER FATAL. Memorhiza searches without it (it falls back to DuckDuckGo's
#  keyless endpoint); only the house's own instance stays off. Same shape as the
#  poppler step in install.ps1.
#
#  WHY IT IS FETCHED AND NOT SHIPPED
#    SearXNG is AGPL-3.0-or-later; Memorhiza is MPL-2.0. Not one byte of it is
#    redistributed from Memorhiza's repository -- this script downloads it onto
#    this machine, and Memorhiza talks to it over loopback HTTP as a separate
#    program. web-app/tools/searxng/ is gitignored for that reason.
# ---------------------------------------------------------------------------

$ErrorActionPreference = "Continue"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppDir    = Split-Path -Parent $ScriptDir            # web-app
$ToolsDir  = Join-Path $AppDir "tools"
$Dest      = Join-Path $ToolsDir "searxng"
$RepoRoot  = Split-Path -Parent $AppDir

function Say($m)  { Write-Host "  $m" }
function Warn($m) { Write-Host "  $m" -ForegroundColor Yellow }
function Good($m) { Write-Host "  $m" -ForegroundColor Green }

Write-Host ""
Write-Host "==> Installing MEMORHIZA's own search instance (SearXNG)" -ForegroundColor Cyan

# -- 1. Find a Python ---------------------------------------------------------
# Ranked the same way Memorhiza's own resolver ranks them (see
# resolvePythonInterpreter in src/lib/audioServices.ts): a venv somebody made
# deliberately, then a runtime Memorhiza fetched for itself, then PATH.
#
# ⚠ A venv is created FROM this interpreter, so what we want is the base one.
# For an existing venv we read pyvenv.cfg's `home` rather than using the venv's
# own python, which would nest a venv inside a venv.
function Resolve-BasePython {
  $candidates = @()

  foreach ($engine in @("ru_tts", "ears", "voicechanger")) {
    $cfg = Join-Path $ToolsDir "$engine\venv\pyvenv.cfg"
    if (Test-Path $cfg) {
      $home = (Get-Content $cfg | Where-Object { $_ -match '^\s*home\s*=' }) -replace '^\s*home\s*=\s*', ''
      if ($home) { $candidates += (Join-Path $home.Trim() "python.exe") }
    }
    $candidates += (Join-Path $ToolsDir "$engine\runtime\python.exe")
  }
  $candidates += (Join-Path $RepoRoot "..\local_data\python_runtime\python.exe")

  foreach ($c in $candidates) {
    if ($c -and (Test-Path $c)) { return (Resolve-Path $c).Path }
  }

  foreach ($name in @("python", "py")) {
    $cmd = Get-Command $name -ErrorAction SilentlyContinue
    if ($cmd) {
      # `py` is a launcher, not an interpreter: ask it where the real one is.
      if ($name -eq "py") {
        $p = & $cmd.Source -3 -c "import sys;print(sys.executable)" 2>$null
        if ($LASTEXITCODE -eq 0 -and $p) { return $p.Trim() }
      } else {
        return $cmd.Source
      }
    }
  }
  return $null
}

$py = Resolve-BasePython
if (-not $py) {
  Warn "No Python was found on this machine, so the search instance was not installed."
  Warn "Memorhiza still searches (it falls back to DuckDuckGo), but its own instance stays off."
  Warn "Install Python 3.10 or newer from https://www.python.org/downloads/ and run:"
  Warn "  powershell -ExecutionPolicy Bypass -File web-app\scripts\install-searxng.ps1"
  exit 0
}

$ver = & $py -c "import sys;print('%d.%d.%d' % sys.version_info[:3])" 2>$null
Say "Python: $py  ($ver)"

# MEASURED 2026-12-27: 3.10.11 works, with the three venv shims written below.
# Below 3.10 is untested, so it is refused rather than half-promised.
$major, $minor = 0, 0
if ($ver -match '^(\d+)\.(\d+)') { $major = [int]$Matches[1]; $minor = [int]$Matches[2] }
if ($major -lt 3 -or ($major -eq 3 -and $minor -lt 10)) {
  Warn "Python $ver is older than 3.10, which is the oldest version this was measured on."
  Warn "The search instance was not installed; Memorhiza searches without it."
  exit 0
}

# -- 2. Fetch the tree --------------------------------------------------------
# ⚠ A zip, not `git clone`. MEASURED 2026-12-27 (twice, with and without
# sparse-checkout): four files under utils/templates/etc/ have a ':' in their
# name -- Linux nginx/uwsgi/httpd socket templates -- NTFS cannot create them,
# and `git checkout` ABORTS THE WHOLE CHECKOUT on the first one. Zero files
# landed either time. Unpacking a zip lets us skip exactly those four, and
# means a machine with no git can still install this.
if (Test-Path (Join-Path $Dest "searx\webapp.py")) {
  Say "SearXNG is already unpacked -- keeping it."
} else {
  Say "Downloading SearXNG (about 7 MB)..."
  New-Item -ItemType Directory -Force $Dest | Out-Null
  $zip = Join-Path $env:TEMP "searxng-master.zip"
  try {
    Invoke-WebRequest -Uri "https://codeload.github.com/searxng/searxng/zip/refs/heads/master" `
                      -OutFile $zip -UseBasicParsing
  } catch {
    Warn "The download failed: $($_.Exception.Message)"
    Warn "Memorhiza searches without the instance. Re-run this script to try again."
    exit 0
  }

  Say "Unpacking (skipping files Windows cannot name)..."
  $unpack = @"
import os, sys, zipfile
zp, dest = sys.argv[1], sys.argv[2]
skipped = written = 0
with zipfile.ZipFile(zp) as z:
    names = z.namelist()
    root = names[0].split('/')[0]
    for n in names:
        rel = n[len(root) + 1:]
        if not rel:
            continue
        if ':' in rel:
            skipped += 1
            continue
        out = os.path.join(dest, rel.replace('/', os.sep))
        if rel.endswith('/'):
            os.makedirs(out, exist_ok=True)
            continue
        os.makedirs(os.path.dirname(out), exist_ok=True)
        with z.open(n) as s, open(out, 'wb') as d:
            d.write(s.read())
        written += 1
print('files: %d written, %d skipped' % (written, skipped))
"@
  $unpackFile = Join-Path $env:TEMP "memorhiza_unpack_searxng.py"
  Set-Content -Path $unpackFile -Value $unpack -Encoding utf8
  & $py -I $unpackFile $zip $Dest | ForEach-Object { Say $_ }
  Remove-Item $zip, $unpackFile -ErrorAction SilentlyContinue

  if (-not (Test-Path (Join-Path $Dest "searx\webapp.py"))) {
    Warn "Unpacking did not produce searx\webapp.py. The instance was not installed."
    exit 0
  }
}

# -- 3. venv + dependencies ---------------------------------------------------
$venvPy = Join-Path $Dest ".venv\Scripts\python.exe"
if (-not (Test-Path $venvPy)) {
  Say "Creating the virtual environment..."
  & $py -m venv (Join-Path $Dest ".venv")
  if (-not (Test-Path $venvPy)) {
    Warn "Could not create the virtual environment. The instance was not installed."
    exit 0
  }
}

# ⚠ `tomli` is not one of SearXNG's requirements -- it is what the tomllib shim
# re-exports on Python 3.10. Harmless to install on 3.11+, where the shim is
# simply never reached.
Say "Installing dependencies (about 110 MB, a minute or two)..."
& $venvPy -m pip install --disable-pip-version-check -q `
    -r (Join-Path $Dest "requirements.txt") tomli 2>&1 |
  ForEach-Object { Say $_ }

# -- 4. Did the dependencies land? --------------------------------------------
# ⚠ NOT `import searx.webapp`. On Python 3.10 that needs three shims
# (pwd / tomllib / typing.NotRequired), and those are written by MEMORHIZA, not
# by this script -- searxngInstance.ts holds their only copy, and
# searxngRunner.ts writes them into the venv on every start. Asking for them
# here would mean either a second copy of those bytes in a PowerShell string,
# or this script calling into TypeScript; both are ways for the installer to
# fail at something Memorhiza heals by itself a minute later.
#
# So what is checked is the only thing this script is actually responsible for:
# did pip put the dependencies in.
Say "Checking the dependencies..."
$out = & $venvPy -c "import flask, lxml, yaml, tomli; print('deps ok')" 2>&1
if ($LASTEXITCODE -eq 0) {
  Good "SearXNG is installed. Memorhiza starts it on the first search that needs it"
  Good "(a few seconds to half a minute, once per Memorhiza run) -- nothing to open by hand."
} else {
  Warn "The dependencies did not install cleanly:"
  $out | Select-Object -Last 6 | ForEach-Object { Warn "    $_" }
  Warn "Memorhiza searches without the instance. Re-run this script to try again."
}

exit 0
