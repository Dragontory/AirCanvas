<#
.SYNOPSIS
  Sets up AirCanvas on Windows: checks Node.js, installs dependencies and downloads the hand
  tracking model. Optionally sets up the Python lab and starts the app.

.DESCRIPTION
  Run from the repository folder in PowerShell (Windows PowerShell 5.1 or PowerShell 7):

    powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
    powershell -ExecutionPolicy Bypass -File scripts\setup.ps1 -Start
    powershell -ExecutionPolicy Bypass -File scripts\setup.ps1 -WithLab -WithMediaPipe

  Steps: check Node.js (22.22.2+, 24.15+ or 26+) and npm; "npm ci"; "npm run setup:model" (downloads
  hand_landmarker.task from Google's MediaPipe model storage and verifies its size and SHA-256).
  With -WithLab: create lab\.venv and install the lab with its pinned requirements.
  Everything stays inside the repository folder; nothing is installed system-wide.

.PARAMETER CheckOnly
  Only check the prerequisites (Node.js, npm and, with -WithLab, Python); change nothing.
.PARAMETER SkipModel
  Do not download the hand tracking model (mouse and pen drawing still work).
.PARAMETER WithLab
  Also set up the optional Python lab (needs Python 3.11 or newer).
.PARAMETER WithMediaPipe
  With -WithLab: also install MediaPipe, for landmark extraction from video.
.PARAMETER Start
  Start the development server when setup is done (http://localhost:5173).
#>
[CmdletBinding()]
param(
  [switch]$CheckOnly,
  [switch]$SkipModel,
  [switch]$WithLab,
  [switch]$WithMediaPipe,
  [switch]$Start
)

$ErrorActionPreference = 'Stop'
# The newest engine range among the locked dependencies (jsdom); package.json "engines" says the same.
$NodeRequirement = '22.22.2 or newer (22 LTS), 24.15.0 or newer, or 26 and later'
$MinimumPython = [Version]'3.11'
$Root = Split-Path -Parent $PSScriptRoot

function Write-Step([string]$Message) {
  Write-Host ''
  Write-Host "==> $Message" -ForegroundColor Cyan
}

function Stop-Setup([string]$Message) {
  Write-Host ''
  Write-Host "Setup stopped: $Message" -ForegroundColor Red
  exit 1
}

function Invoke-Native([string]$Command, [string[]]$Arguments) {
  & $Command @Arguments
  if ($LASTEXITCODE -ne 0) {
    Stop-Setup "'$Command $($Arguments -join ' ')' failed (exit code $LASTEXITCODE)."
  }
}

function Test-NodeSupported([Version]$Version) {
  if ($Version.Major -eq 22) { return $Version -ge [Version]'22.22.2' }
  if ($Version.Major -eq 24) { return $Version -ge [Version]'24.15.0' }
  return $Version.Major -ge 26
}

function Get-NodeVersion {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if ($null -eq $node) { return $null }
  $text = (& node --version).Trim()
  if ($text -match '^v(\d+\.\d+\.\d+)') { return [Version]$Matches[1] }
  return $null
}

# Returns @{ Command = 'py' or 'python'; Arguments = @('-3') or @(); Version = [Version] }.
function Find-Python {
  $candidates = @(
    @{ Command = 'py'; Arguments = @('-3') },
    @{ Command = 'python'; Arguments = @() }
  )
  foreach ($candidate in $candidates) {
    if ($null -eq (Get-Command $candidate.Command -ErrorAction SilentlyContinue)) { continue }
    $arguments = $candidate.Arguments + @('-c', 'import sys; print("%d.%d" % sys.version_info[:2])')
    try {
      $text = (& $candidate.Command @arguments 2>$null)
    } catch {
      continue
    }
    if ($LASTEXITCODE -eq 0 -and "$text" -match '^\d+\.\d+$') {
      $candidate.Version = [Version]"$text".Trim()
      return $candidate
    }
  }
  return $null
}

Set-Location $Root
Write-Host "AirCanvas setup in $Root"

Write-Step 'Checking Node.js'
$nodeVersion = Get-NodeVersion
if ($null -eq $nodeVersion) {
  Stop-Setup "Node.js was not found. Install the LTS version from https://nodejs.org/ ($NodeRequirement) and open a new terminal."
}
if (-not (Test-NodeSupported $nodeVersion)) {
  Stop-Setup "Node.js $nodeVersion is not supported; AirCanvas needs Node.js $NodeRequirement. Install the current LTS from https://nodejs.org/ and open a new terminal."
}
if ($null -eq (Get-Command npm -ErrorAction SilentlyContinue)) {
  Stop-Setup 'npm was not found. It is installed with Node.js; reinstall Node.js or open a new terminal.'
}
Write-Host "Node.js $nodeVersion, npm $((& npm --version).Trim())"

$python = $null
if ($WithLab) {
  Write-Step 'Checking Python (for the lab)'
  $python = Find-Python
  if ($null -eq $python) {
    Stop-Setup "Python was not found. Install Python $MinimumPython or newer from https://www.python.org/ (tick 'Add python.exe to PATH')."
  }
  if ($python.Version -lt $MinimumPython) {
    Stop-Setup "Python $($python.Version) is too old; the lab needs $MinimumPython or newer."
  }
  Write-Host "Python $($python.Version) ($($python.Command))"
}

if ($CheckOnly) {
  Write-Host ''
  Write-Host 'Prerequisites are in place. Run again without -CheckOnly to install.' -ForegroundColor Green
  exit 0
}

Write-Step 'Installing dependencies (npm ci)'
Invoke-Native 'npm' @('ci')

if ($SkipModel) {
  Write-Step 'Skipping the hand tracking model (-SkipModel)'
} else {
  Write-Step 'Downloading and verifying the hand tracking model'
  Invoke-Native 'npm' @('run', 'setup:model')
}

if ($WithLab) {
  Write-Step 'Setting up the Python lab in lab\.venv'
  $venv = Join-Path $Root 'lab\.venv'
  $venvPython = Join-Path $venv 'Scripts\python.exe'
  if (-not (Test-Path $venvPython)) {
    Invoke-Native $python.Command ($python.Arguments + @('-m', 'venv', $venv))
  }
  Invoke-Native $venvPython @('-m', 'pip', 'install', '--upgrade', 'pip')
  Invoke-Native $venvPython @('-m', 'pip', 'install', '-r', (Join-Path $Root 'lab\requirements.txt'))
  if ($WithMediaPipe) {
    Invoke-Native $venvPython @('-m', 'pip', 'install', '-r', (Join-Path $Root 'lab\requirements-mediapipe.txt'))
  }
  Invoke-Native $venvPython @('-m', 'pip', 'install', '-e', (Join-Path $Root 'lab'), '--no-deps')
}

Write-Host ''
Write-Host 'AirCanvas is set up.' -ForegroundColor Green
Write-Host '  Start the app:   npm run dev      (then open http://localhost:5173)'
Write-Host '  Run all checks:  npm run check'
if ($WithLab) {
  Write-Host '  Use the lab:     lab\.venv\Scripts\aircanvas-lab --help'
}

if ($Start) {
  Write-Step 'Starting the development server (Ctrl+C to stop)'
  & npm run dev
}
