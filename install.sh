#!/bin/sh
# Installs t3tui on macOS and Linux:
#   curl -fsSL https://github.com/smrdotgg/t3tui/releases/latest/download/install.sh | sh
#
# T3TUI_VERSION         a version to install, such as 0.1.0 (default: the newest)
# T3TUI_INSTALL         the folder to install to (default: ~/.local/bin)
# T3TUI_NO_MODIFY_PATH  set to 1 to leave your shell's startup file alone
# T3TUI_NO_APP          set to 1 to not add T3TUI to your applications
set -eu

fancy=0
off= esc= yes= good= dim=
bar=
sums=
work=

fail() {
  still
  echo "t3tui: $1" >&2
  exit 1
}

leave() {
  still
  [ -z "$sums" ] || kill "$sums" 2>/dev/null || true
  [ -z "$work" ] || rm -rf "$work"
}

has() {
  command -v "$1" >/dev/null 2>&1
}

# Downloads $1 to $2, and leaves the headers in $2.head and what went wrong in $2.log.
fetch() {
  if has curl; then
    curl -fsSL --retry 3 -D "$2.head" -o "$2" "$1" 2>"$2.log"
  elif has wget; then
    if wget --help 2>&1 | grep -q -e '-S'; then
      wget -S -O "$2" "$1" 2>"$2.head" || { tail -n 1 "$2.head" >"$2.log"; return 1; }
    else
      wget -qO "$2" "$1" 2>"$2.log"
    fi
  else
    echo "curl or wget is needed." >"$2.log"
    return 1
  fi
}

# Whether this is a terminal that a bar can be drawn in, and with what.
look() {
  if [ ! -t 1 ] || [ "${TERM:-dumb}" = dumb ]; then
    return 0
  fi
  size="$(stty size 2>/dev/null </dev/tty || true)"
  columns="${size#* }"
  case "$columns" in '' | 0 | *[!0-9]*) columns=80 ;; esac
  if [ "$columns" -lt 50 ]; then
    return 0
  fi
  fancy=1
  cells=$((columns - 44))
  if [ "$cells" -gt 32 ]; then cells=32; fi
  esc="$(printf '\033')"
  case "${LC_ALL:-${LC_CTYPE:-${LANG:-}}}" in
    *[Uu][Tt][Ff]*) full=━ half=╸ rest=━ yes=✓ spin='⠋ ⠙ ⠹ ⠸ ⠼ ⠴ ⠦ ⠧ ⠇ ⠏' ;;
    *) full='#' half='-' rest='-' yes='*' spin='| / - \' ;;
  esac
  off= bold= dim= good= shades='0 0 0 0'
  if [ -n "${NO_COLOR:-}" ]; then
    # Nothing else tells them apart then.
    if [ "$rest" = ━ ]; then rest=─; fi
  else
    off="$esc[0m" bold="$esc[1m" dim="$esc[2m" good="$esc[32m"
    # From blue to the pink of the icon.
    case "$TERM${COLORTERM:-}" in
      *256* | *truecolor* | *24bit* | *ghostty* | *kitty*) shades='38;5;75 38;5;111 38;5;141 38;5;176' ;;
      *) shades='34 34 35 35' ;;
    esac
  fi
}

megabytes() {
  tenths=$(($1 * 10 / 1048576))
  echo "$((tenths / 10)).$((tenths % 10))"
}

# Draws how much of $1 is there until it is stopped. A process of its own: the download neither waits
# for it nor knows of it.
draw() {
  into="$1"
  tick=0
  total=0
  pause=0.08
  sleep 0.01 2>/dev/null || pause=1
  while :; do
    have=0
    if [ -f "$into" ]; then have=$(($(wc -c <"$into"))); fi
    if [ "$total" = 0 ] && [ -s "$into.head" ]; then
      # Of the last answer: the ones before it only say where the file is.
      total="$(tr -d '\r' <"$into.head" | awk '/HTTP\// { size = 0 } tolower($1) == "content-length:" { size = $2 } END { print size + 0 }')"
    fi
    if [ "$total" -gt 0 ]; then
      if [ "$have" -gt "$total" ]; then have=$total; fi
      from=0
      to=$((have * cells * 2 / total))
      said="$(printf '%3d%%  %s / %s MB' $((have * 100 / total)) "$(megabytes "$have")" "$(megabytes "$total")")"
    else
      # Its size is not known, so a piece goes along instead.
      from=$(((tick % (cells + 8) - 8) * 2))
      to=$((from + 16))
      said=
      if [ "$have" -gt 0 ]; then said="$(megabytes "$have") MB"; fi
    fi
    # Of each cell, in halves.
    line=
    at=0
    # shellcheck disable=SC2086
    set -- $shades
    while [ "$at" -lt $((cells * 2)) ]; do
      case $((at * 2 / cells)) in 0) shade="$1" ;; 1) shade="$2" ;; 2) shade="$3" ;; *) shade="$4" ;; esac
      if [ "$at" -lt "$from" ] || [ "$at" -ge "$to" ]; then
        line="$line$dim$rest$off"
      elif [ $((at + 1)) -lt "$to" ]; then
        line="$line${off:+$esc[${shade}m}$full$off"
      else
        line="$line${off:+$esc[${shade}m}$half$off"
      fi
      at=$((at + 2))
    done
    # shellcheck disable=SC2086
    set -- $spin
    shift $((tick % $#))
    printf '\r  %s Downloading  %s  %s%s' "${off:+$esc[35m}$1$off" "$line" "$said" "$esc[K"
    tick=$((tick + 1))
    sleep "$pause"
  done
}

# Ends the bar, and leaves its line empty.
still() {
  if [ -n "$bar" ]; then
    kill "$bar" 2>/dev/null || true
    wait "$bar" 2>/dev/null || true
    bar=
    printf '\r%s' "$esc[K$esc[?25h"
  fi
}

# Says what is done: $1 and $2 in a terminal, and else $3.
step() {
  if [ "$fancy" = 1 ]; then
    printf '  %s%s%s %-11s %s\n' "$good" "$yes" "$off" "$1" "$dim$2$off"
  elif [ -n "$3" ]; then
    echo "$3"
  fi
}

# A path as a person writes it.
short() {
  case "$1" in
    "$HOME"/*) echo "~${1#"$HOME"}" ;;
    *) echo "$1" ;;
  esac
}

sum() {
  if has sha256sum; then
    sha256sum "$1" | cut -d ' ' -f 1
  elif has shasum; then
    shasum -a 256 "$1" | cut -d ' ' -f 1
  else
    fail "sha256sum or shasum is needed to check the download."
  fi
}

add_to_path() {
  case ":$PATH:" in
    *":$dir:"*) return ;;
  esac
  if [ "${T3TUI_NO_MODIFY_PATH:-}" = 1 ]; then
    yes='!' good="${off:+$esc[33m}"
    step "Not on PATH" "$(short "$dir")" "$dir is not on your PATH."
    return
  fi
  line="export PATH=\"$dir:\$PATH\""
  case "$(basename "${SHELL:-sh}")" in
    zsh) profile="${ZDOTDIR:-$HOME}/.zshrc" ;;
    bash) if [ "$os" = macos ]; then profile="$HOME/.bash_profile"; else profile="$HOME/.bashrc"; fi ;;
    fish)
      profile="${XDG_CONFIG_HOME:-$HOME/.config}/fish/conf.d/t3tui.fish"
      line="set -gx PATH \"$dir\" \$PATH"
      ;;
    *) profile="$HOME/.profile" ;;
  esac
  if ! grep -qsF "$line" "$profile"; then
    mkdir -p "$(dirname "$profile")"
    printf '\n# t3tui\n%s\n' "$line" >>"$profile"
  fi
  step "On PATH" "in new terminals, by $(short "$profile")" "Added $dir to your PATH in $profile. New terminals will find t3tui."
}

main() {
  case "$(uname -s)" in
    Darwin) os=macos ;;
    Linux) os=linux ;;
    *) fail "there is no build for $(uname -s). On Windows, use install.ps1." ;;
  esac
  case "$(uname -m)" in
    arm64 | aarch64) arch=arm64 ;;
    x86_64 | amd64) arch=x64 ;;
    *) fail "there is no build for $(uname -m)." ;;
  esac
  if [ "$os" = macos ]; then
    # A shell under Rosetta says x86_64 on an Apple silicon Mac.
    if [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ]; then
      arch=arm64
    fi
    release="$(sw_vers -productVersion)"
    if [ "${release%%.*}" -lt 14 ]; then
      fail "macOS 14 or newer is needed. This Mac has $release."
    fi
  fi

  repo=https://github.com/smrdotgg/t3tui/releases
  if [ -n "${T3TUI_VERSION:-}" ]; then
    base="$repo/download/v${T3TUI_VERSION#v}"
  else
    base="$repo/latest/download"
  fi
  # For trying out a release before it is published.
  base="${T3TUI_BASE_URL:-$base}"

  name="t3tui-$os-$arch.tar.gz"
  dir="${T3TUI_INSTALL:-$HOME/.local/bin}"
  work="$(mktemp -d)"
  trap leave EXIT
  trap 'exit 1' HUP INT TERM

  look
  file="$work/$name"
  # Both at once.
  fetch "$base/SHA256SUMS" "$work/SHA256SUMS" &
  sums=$!
  if [ "$fancy" = 1 ]; then
    verb=Installing
    if [ -x "$dir/t3tui" ]; then verb=Updating; fi
    printf '\n  %s%s%s\n\n%s' "$bold" "$verb t3tui" "$off" "$esc[?25l"
    draw "$file" 2>/dev/null &
    bar=$!
  else
    echo "Downloading t3tui for $os $arch"
  fi
  fetch "$base/$name" "$file" || fail "could not download $base/$name
$(cat "$file.log")"
  wait "$sums" || fail "could not download $base/SHA256SUMS
$(cat "$work/SHA256SUMS.log")"
  sums=
  still
  step Downloaded "$(megabytes $(($(wc -c <"$file")))) MB for $os $arch" ""
  want="$(awk -v name="$name" '$2 == name { print $1 }' "$work/SHA256SUMS")"
  [ -n "$want" ] || fail "$name is missing from SHA256SUMS."
  [ "$(sum "$file")" = "$want" ] || fail "the download does not match its checksum. Nothing was installed."
  step Checked "it matches its checksum" ""

  tar -xzf "$file" -C "$work"
  mkdir -p "$dir"
  before=
  if [ "$fancy" = 1 ] && [ -x "$dir/t3tui" ]; then before="$("$dir/t3tui" --version 2>/dev/null || true)"; fi
  # Moved into place, so a t3tui that is running keeps its own file.
  cp "$work/t3tui" "$dir/.t3tui.new"
  chmod 755 "$dir/.t3tui.new"
  mv -f "$dir/.t3tui.new" "$dir/t3tui"
  if [ -d "$work/window" ]; then
    # What draws the app's own window, for `t3tui app`.
    share="${XDG_DATA_HOME:-$HOME/.local/share}/t3tui/window"
    mkdir -p "$share"
    for file in "$work/window"/*; do
      cp "$file" "$share/.new"
      mv -f "$share/.new" "$share/${file##*/}"
    done
  fi
  version="$("$dir/t3tui" --version)" || fail "installed to $dir/t3tui, but it does not run here."
  if [ -n "$before" ] && [ "$before" != "$version" ]; then
    step Updated "$before to $version, in $(short "$dir")" ""
  else
    step Installed "$version, in $(short "$dir")" "Installed t3tui $version to $dir/t3tui"
  fi
  if [ "${T3TUI_NO_APP:-}" != 1 ]; then
    # Versions before 0.5.0 do not have it.
    said="$("$dir/t3tui" app refresh 2>/dev/null || true)"
    if [ -n "$said" ]; then step "In your apps" "as T3TUI" "$said"; fi
  fi
  add_to_path
  if [ "$fancy" = 1 ]; then
    if [ -n "$before" ]; then
      printf '\n  %s\n\n' "A t3tui that is open goes on as it was until you start it again."
    else
      printf '\n  %s\n\n' "Run ${bold}t3tui$off to start."
    fi
  fi
}

main
