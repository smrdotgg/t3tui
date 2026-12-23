#!/bin/sh
# Says how far the app gets in each recorded trace: how many steps are the same before the first
# that differs, and what differs there. What it is given goes on to `blood test`.
#   sh scripts/replay.sh              all of them, the worst first
#   sh scripts/replay.sh -k aside-    those with that in their name
# BLOOD is the command that runs the compiler, if it is another than `blood`.
set -u
cd "$(dirname "$0")/.."
N=1000000 ${BLOOD:-blood} test src/replay_tests.blood --show-output "$@" 2>&1 | node scripts/replay.mjs
