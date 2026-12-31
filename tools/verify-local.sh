#!/usr/bin/env bash
# Run the same project checks and benchmark smoke gates used by GitHub Actions.
set -euo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

python_cmd="${PYTHON:-}"
if [[ -z "$python_cmd" ]]; then
  if command -v python3 >/dev/null 2>&1; then python_cmd=python3
  elif command -v python >/dev/null 2>&1; then python_cmd=python
  else
    echo "error: Python 3 is required for the bridge checks; set PYTHON to its executable" >&2
    exit 1
  fi
fi
if ! command -v "$python_cmd" >/dev/null 2>&1; then
  echo "error: Python executable '$python_cmd' was not found" >&2
  exit 1
fi

step() {
  printf '\n==> %s\n' "$1"
  shift
  "$@"
}

step 'Romeo compiler version' node src/cli.js version --json
step 'Compiler and runtime tests' npm test
printf '\n==> Python bridge tests\n'
PYTHONPATH="$root/integrations/python${PYTHONPATH:+:$PYTHONPATH}" \
  "$python_cmd" -m unittest discover -s integrations/python
step 'Numeric benchmark smoke check' npm run bench
step 'Constant-folding benchmark check' npm run bench:fold
step 'Game-loop benchmark check' npm run bench:app

printf '\nRomeo local verification completed.\n'
