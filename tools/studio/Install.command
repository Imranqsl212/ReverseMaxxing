#!/bin/bash
set -eu
cd "$(dirname "$0")"
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
if ! /usr/bin/xcode-select -p >/dev/null 2>&1; then
    echo "Install Apple Command Line Tools with xcode-select --install and run setup again."
    exit 1
fi
exec /usr/bin/python3 -IB setup.py "$@"
