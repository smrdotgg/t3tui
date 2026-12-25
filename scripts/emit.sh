#!/bin/sh
# Turns a program into LLVM's own language for one platform:
#   sh scripts/emit.sh <name> <folder> [t3desk]
# It is the app in the terminal, or with `t3desk` the one in a window.
# Blood does that for every platform on Linux. scripts/link.sh and scripts/link.ps1 make the program
# of it on the platform itself, with nothing but Clang.
set -eu
case "${3:-t3tui}" in
  t3tui) entry=tui/main.blood ;;
  t3desk) entry=t3desk.main ;;
  *) echo "There is no program $3." >&2; exit 1 ;;
esac
case "$1" in
  linux-x64) target=x86_64-unknown-linux-musl ;;
  linux-arm64) target=aarch64-unknown-linux-musl ;;
  macos-arm64) target=arm64-apple-macosx ;;
  macos-x64) target=x86_64-apple-macosx ;;
  windows-x64) target=x86_64-pc-windows-msvc ;;
  *) echo "There is no build for $1." >&2; exit 1 ;;
esac
# The window is drawn with libraries of the system, and those are made for its own C library.
[ "$entry" != t3desk.main ] || target=${target%-musl}
case "$target" in *-linux) target=${target%-unknown-linux}-unknown-linux-gnu ;; esac
# By default a program needs a processor from 2013 or later.
export BLOOD_CPU=generic
blood pkg fetch
blood build "$entry" --target "$target" --emit-ir -o "$2"
