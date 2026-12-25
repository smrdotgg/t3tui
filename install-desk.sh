#!/bin/sh
# Installs T3 Desk, the app in a window, on macOS and Linux:
#   curl -fsSL https://github.com/smrdotgg/t3tui/releases/latest/download/install-desk.sh | sh
# and takes it away again:
#   curl -fsSL https://github.com/smrdotgg/t3tui/releases/latest/download/install-desk.sh | sh -s remove
# Installing it again updates it. Your servers are kept either way, in ~/.config/t3tui.
#
# T3DESK_VERSION  a version to install, such as 0.9.0 (default: the newest)
# T3DESK_INSTALL  the folder its own folder comes in (default: ~/Applications, or ~/.local/share on Linux)
set -eu

# What was downloaded, where the new one is put together, and where the one before waits meanwhile.
work=
stage=
spare=

fail() {
  echo "T3 Desk: $1" >&2
  exit 1
}

leave() {
  # Stopped between the two: the one before comes back.
  if [ -n "$spare" ] && [ -e "$spare" ] && [ ! -e "$place" ] && ! mv "$spare" "$place"; then
    echo "T3 Desk: the one you had is in $spare" >&2
    stage=
  fi
  for each in "$work" "$stage"; do [ -z "$each" ] || rm -rf "$each"; done
}

has() {
  command -v "$1" >/dev/null 2>&1
}

fetch() {
  if has curl; then curl -fsSL --retry 3 -o "$2" "$1"; else wget -qO "$2" "$1"; fi
}

sum() {
  if has sha256sum; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d ' ' -f 1
}

# Tells the desktop that its icons are others now.
refresh() {
  icons="$data/icons/hicolor"
  # A cache that was not there would hide what comes to this folder later.
  if [ -e "$icons/icon-theme.cache" ] && has gtk-update-icon-cache; then gtk-update-icon-cache -q -t -f "$icons" 2>/dev/null || true; fi
  [ ! -d "$icons" ] || touch "$icons" 2>/dev/null || true
}

# The Exec line of a desktop entry for the program at $1: in quotes, with what means something there
# escaped twice, once for the quotes and once for the line.
exec_line() {
  # GNOME looks for the program by its name as it is written here, and does not find one with a %.
  case "$1" in *%*) through="env " ;; *) through= ;; esac
  printf 'Exec=%s"%s"\n' "$through" "$(printf %s "$1" | sed -e 's/[\\"`$]/\\&/g' -e 's/\\/\\\\/g' -e 's/%/%%/g')"
}

# Whether what is at $place is a T3 Desk, and not something else by that name.
ours() {
  if [ "$os" = macos ]; then [ -x "$place/Contents/MacOS/t3desk" ]; else [ -x "$place/t3desk" ] && [ -f "$place/t3-desk.desktop" ]; fi
}

# Has a folder made where it is missing, and makes sure that something can be written there.
ready() {
  mkdir -p "$1" 2>/dev/null || fail "$1 can't be made. Nothing was installed."
  [ -w "$1" ] || fail "$1 is not yours to write to. Nothing was installed."
}

remove() {
  entry="$data/applications/t3-desk.desktop"
  known=
  if [ "$os" = linux ]; then
    if [ -f "$entry" ] && exec_line "$place/t3desk" | grep -qxFf - "$entry"; then
      known=1
      rm -f "$entry" "$data/icons/hicolor/scalable/apps/t3-desk.svg"
      for each in "$data"/icons/hicolor/*/apps/t3-desk.png; do rm -f "$each"; done
      refresh
    fi
    if [ "$(readlink "$bin/t3desk" 2>/dev/null)" = "$place/t3desk" ]; then
      known=1
      rm -f "$bin/t3desk"
    fi
  fi
  if [ -e "$place" ]; then
    ours || fail "$place is something else."
    rm -rf "$place"
  elif [ -z "$known" ]; then
    fail "there is none in $(dirname "$place")."
  fi
  echo "Removed T3 Desk. Your servers are still in ~/.config/t3tui, which t3tui uses too."
}

main() {
  case "$(uname -s)" in
    Darwin) os=macos ;;
    Linux) os=linux ;;
    *) fail "there is no build for $(uname -s). On Windows, use install-desk.ps1." ;;
  esac
  case "$(uname -m)" in
    arm64 | aarch64) arch=arm64 ;;
    x86_64 | amd64) arch=x64 ;;
    *) fail "there is no build for $(uname -m)." ;;
  esac
  data="${XDG_DATA_HOME:-$HOME/.local/share}"
  bin="$HOME/.local/bin"
  if [ "$os" = macos ]; then app="T3 Desk.app" into="$HOME/Applications"; else app=t3desk into="$data"; fi
  into="${T3DESK_INSTALL:-$into}"
  case "$into" in /*) ;; *) into="$PWD/$into" ;; esac
  place="${into%/}/$app"
  case "${1:-}" in
    '') ;;
    remove)
      remove
      return
      ;;
    *) fail "it can be installed or taken away with \"remove\", not \"$1\"." ;;
  esac

  if [ "$os" = macos ]; then
    # A shell under Rosetta says x86_64 on an Apple silicon Mac.
    if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ]; then arch=arm64; fi
    release="$(sw_vers -productVersion)"
    if [ "${release%%.*}" -lt 14 ]; then fail "macOS 14 or newer is needed. This Mac has $release."; fi
  fi
  has curl || has wget || fail "curl or wget is needed."
  has sha256sum || has shasum || fail "sha256sum or shasum is needed to check the download."
  if [ -e "$place" ] || [ -L "$place" ]; then
    ours || fail "$place is something else. T3DESK_INSTALL names another folder to install to."
  fi
  ready "$into"
  [ "$os" = macos ] || for each in "$bin" "$data/applications" "$data/icons/hicolor"; do ready "$each"; done

  repo=https://github.com/smrdotgg/t3tui/releases
  if [ -n "${T3DESK_VERSION:-}" ]; then base="$repo/download/v${T3DESK_VERSION#v}"; else base="$repo/latest/download"; fi
  # For trying out a release before it is published.
  base="${T3DESK_BASE_URL:-$base}"
  name="t3desk-$os-$arch.tar.gz"
  trap leave EXIT
  trap 'exit 1' HUP INT TERM
  work="$(mktemp -d)"

  echo "Downloading T3 Desk for $os $arch"
  fetch "$base/SHA256SUMS" "$work/SHA256SUMS" || fail "could not download $base/SHA256SUMS"
  want="$(awk -v name="$name" '$2 == name { print $1 }' "$work/SHA256SUMS")"
  [ -n "$want" ] || fail "that version has no T3 Desk for $os $arch."
  fetch "$base/$name" "$work/$name" || fail "could not download $base/$name"
  [ "$(sum "$work/$name")" = "$want" ] || fail "the download does not match its checksum. Nothing was installed."

  # Beside its place, so that it only has to be moved there, and it can run where a folder for temporary
  # files does not let anything run.
  stage="$(mktemp -d "$into/.t3desk-new-XXXXXX")"
  tar -xzf "$work/$name" -C "$stage" || fail "it could not be unpacked to $into. Nothing was installed."
  if [ "$os" = macos ]; then program="$stage/$app/Contents/MacOS/t3desk"; else program="$stage/$app/t3desk"; fi
  if ! version="$("$program" --version 2>"$work/why")"; then
    # What is missing, in the words of the system itself.
    fail "it does not run on this system. Nothing was installed.
$(cat "$work/why")"
  fi
  # A T3 Desk that is open keeps the one it was started from.
  spare="$stage/before"
  [ ! -e "$place" ] || mv "$place" "$spare"
  mv "$stage/$app" "$place"
  if [ "$os" = macos ]; then
    echo "Installed T3 Desk $version to $place"
    return
  fi

  own=1
  if [ -L "$bin/t3desk" ]; then
    case "$(readlink "$bin/t3desk")" in */t3desk/t3desk) ;; *) own= ;; esac
  elif [ -e "$bin/t3desk" ]; then
    own=
  fi
  [ -z "$own" ] || ln -sf "$place/t3desk" "$bin/t3desk"
  while IFS= read -r line; do
    case "$line" in
      Exec=*) exec_line "$place/t3desk" ;;
      *) printf '%s\n' "$line" ;;
    esac
  done <"$place/t3-desk.desktop" >"$data/applications/t3-desk.desktop"
  for each in "$place"/icons/*.png; do
    size="${each##*-}"
    size="${size%.png}"
    mkdir -p "$data/icons/hicolor/${size}x$size/apps"
    cp "$each" "$data/icons/hicolor/${size}x$size/apps/t3-desk.png"
  done
  mkdir -p "$data/icons/hicolor/scalable/apps"
  cp "$place/icons/t3desk.svg" "$data/icons/hicolor/scalable/apps/t3-desk.svg"
  refresh
  echo "Installed T3 Desk $version to $place"
  case "$own:$PATH:" in
    1:*":$bin:"* | 1:"$bin:"*) echo "It is among your apps, and \"t3desk\" starts it too." ;;
    1:*) echo "It is among your apps." ;;
    *) echo "It is among your apps. $bin/t3desk is something else, and stays that." ;;
  esac
}

main "$@"
