#!/bin/sh
# The C compiler for T3 Desk on Linux. scripts/desk-setup.sh puts it beside Clang.
#
# Blood compiles the C of a package it fetched with -fno-gnu-inline-asm, and on Linux its own `ui`
# package can't be compiled so (anomalyco/blood#229). This leaves that flag out for those files of `ui`
# and for nothing else. Once that is fixed, this file can go.
# UI_CC names the compiler to use, where it is not the Clang beside this.
for a in "$@"; do
  case "$a" in
    */.blood/pkgs/*/linux/*_linux.c | */.blood/pkgs/*/linux/wayland_stubs.c) ui=1 ;;
  esac
done
if [ -n "${ui-}" ]; then
  for a in "$@"; do
    shift
    [ "$a" = -fno-gnu-inline-asm ] || set -- "$@" "$a"
  done
fi
exec "${UI_CC:-$(dirname "$0")/clang}" "$@"
