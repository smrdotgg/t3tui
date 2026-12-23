#!/bin/sh
# Turns the program into LLVM's own language for one platform: sh scripts/emit.sh <name> <folder>
# Blood does that for every platform on Linux. scripts/link.sh and scripts/link.ps1 make the program
# of it on the platform itself, with nothing but Clang.
set -eu
case "$1" in
  linux-x64) target=x86_64-unknown-linux-musl ;;
  linux-arm64) target=aarch64-unknown-linux-musl ;;
  macos-arm64) target=arm64-apple-macosx ;;
  macos-x64) target=x86_64-apple-macosx ;;
  windows-x64) target=x86_64-pc-windows-msvc ;;
  *) echo "There is no build for $1." >&2; exit 1 ;;
esac
# By default a program needs a processor from 2013 or later.
export BLOOD_CPU=generic
blood pkg fetch
blood build src/main.blood --target "$target" --emit-ir -o "$2"
