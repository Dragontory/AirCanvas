#!/usr/bin/env bash
# Sets up AirCanvas on Linux, macOS or WSL (the Windows equivalent is scripts/setup.ps1).
#
#   scripts/setup.sh                 check Node.js, npm ci, download and verify the model
#   scripts/setup.sh --check-only    only check the prerequisites
#   scripts/setup.sh --skip-model    do not download the hand tracking model
#   scripts/setup.sh --with-lab      also create lab/.venv with the Python lab
#   scripts/setup.sh --with-mediapipe  with --with-lab: also install MediaPipe
#   scripts/setup.sh --start         start the development server afterwards
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
check_only=0 skip_model=0 with_lab=0 with_mediapipe=0 start=0
for argument in "$@"; do
  case "$argument" in
    --check-only) check_only=1 ;;
    --skip-model) skip_model=1 ;;
    --with-lab) with_lab=1 ;;
    --with-mediapipe) with_mediapipe=1 ;;
    --start) start=1 ;;
    -h | --help) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $argument (see --help)" >&2; exit 2 ;;
  esac
done

step() { printf '\n==> %s\n' "$1"; }
fail() { printf '\nSetup stopped: %s\n' "$1" >&2; exit 1; }
# version_at_least 22.22.2 22.19.0 -> true
version_at_least() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1)" = "$2" ]; }
# The newest engine range among the locked dependencies (jsdom); package.json "engines" says the same.
node_requirement='22.22.2 or newer (22 LTS), 24.15.0 or newer, or 26 and later'
node_supported() {
  case "${1%%.*}" in
    22) version_at_least "$1" 22.22.2 ;;
    24) version_at_least "$1" 24.15.0 ;;
    *) [ "${1%%.*}" -ge 26 ] ;;
  esac
}

cd "$root"
echo "AirCanvas setup in $root"

step 'Checking Node.js'
command -v node >/dev/null || fail "Node.js was not found. Install Node.js $node_requirement."
node_version="$(node --version | sed 's/^v//')"
node_supported "$node_version" || fail "Node.js $node_version is not supported; AirCanvas needs Node.js $node_requirement."
command -v npm >/dev/null || fail 'npm was not found; it is installed with Node.js.'
echo "Node.js $node_version, npm $(npm --version)"

python=''
if [ "$with_lab" = 1 ]; then
  step 'Checking Python (for the lab)'
  for candidate in python3 python; do
    if command -v "$candidate" >/dev/null; then python="$candidate"; break; fi
  done
  [ -n "$python" ] || fail 'Python was not found. Install Python 3.11 or newer.'
  python_version="$("$python" -c 'import sys; print("%d.%d" % sys.version_info[:2])')"
  version_at_least "$python_version" 3.11 || fail "Python $python_version is too old; the lab needs 3.11 or newer."
  echo "Python $python_version ($python)"
fi

if [ "$check_only" = 1 ]; then
  printf '\nPrerequisites are in place. Run again without --check-only to install.\n'
  exit 0
fi

step 'Installing dependencies (npm ci)'
npm ci

if [ "$skip_model" = 1 ]; then
  step 'Skipping the hand tracking model (--skip-model)'
else
  step 'Downloading and verifying the hand tracking model'
  npm run setup:model
fi

if [ "$with_lab" = 1 ]; then
  step 'Setting up the Python lab in lab/.venv'
  [ -x lab/.venv/bin/python ] || "$python" -m venv lab/.venv
  lab/.venv/bin/python -m pip install --upgrade pip
  lab/.venv/bin/python -m pip install -r lab/requirements.txt
  if [ "$with_mediapipe" = 1 ]; then
    lab/.venv/bin/python -m pip install -r lab/requirements-mediapipe.txt
  fi
  lab/.venv/bin/python -m pip install -e lab --no-deps
fi

printf '\nAirCanvas is set up.\n'
echo '  Start the app:   npm run dev      (then open http://localhost:5173)'
echo '  Run all checks:  npm run check'
if [ "$with_lab" = 1 ]; then echo '  Use the lab:     lab/.venv/bin/aircanvas-lab --help'; fi

if [ "$start" = 1 ]; then
  step 'Starting the development server (Ctrl+C to stop)'
  npm run dev
fi
