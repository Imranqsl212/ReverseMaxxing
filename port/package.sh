#!/bin/bash
# Relative paths are resolved from the caller. Existing releases are never overwritten.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
export PYTHONDONTWRITEBYTECODE=1
if [ "$#" -eq 0 ]; then
    set -- "$root/ReverseMaxxing.app"
fi
exec python3 -B "$root/tools/mac/package_app.py" "$@"
