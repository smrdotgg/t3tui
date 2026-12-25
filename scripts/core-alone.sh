#!/bin/sh
# Checks the client without the apps that show it, in a folder of its own:
#   sh scripts/core-alone.sh          does it build
#   sh scripts/core-alone.sh test     do its tests pass
# In one workspace Blood lets any package use any other, so there nothing would say that the client
# needs a screen.
# BLOOD is the command that runs the compiler, if it is another than `blood`.
set -eu
cd "$(dirname "$0")/.."
alone=$(mktemp -d)
trap 'rm -rf "$alone"' EXIT
cp -r core "$alone/core"
sed 's/members: .*/members: ["core"]/' workspace.blood > "$alone/workspace.blood"
cd "$alone"
${BLOOD:-blood} pkg lock
test $# -gt 0 || set -- check --all-errors
${BLOOD:-blood} "$@"
