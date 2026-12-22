#!/bin/sh
# Installs t3tui on macOS and Linux:
#   curl -fsSL https://github.com/smrdotgg/t3tui/releases/latest/download/install.sh | sh
#
# T3TUI_VERSION         a version to install, such as 0.1.0 (default: the newest)
# T3TUI_INSTALL         the folder to install to (default: ~/.local/bin)
# T3TUI_NO_MODIFY_PATH  set to 1 to leave your shell's startup file alone
# T3TUI_NO_APP          set to 1 to not add T3TUI to your applications
set -eu

fail() {
  echo "t3tui: $1" >&2
  exit 1
}

has() {
  command -v "$1" >/dev/null 2>&1
}

fetch() {
  if has curl; then
    curl -fsSL --retry 3 -o "$2" "$1"
  elif has wget; then
    wget -qO "$2" "$1"
  else
    fail "curl or wget is needed."
  fi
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
    echo "$dir is not on your PATH."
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
  echo "Added $dir to your PATH in $profile. New terminals will find t3tui."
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
  trap 'rm -rf "$work"' EXIT
  trap 'exit 1' HUP INT TERM

  echo "Downloading t3tui for $os $arch"
  fetch "$base/$name" "$work/$name" || fail "could not download $base/$name"
  fetch "$base/SHA256SUMS" "$work/SHA256SUMS" || fail "could not download $base/SHA256SUMS"
  want="$(awk -v name="$name" '$2 == name { print $1 }' "$work/SHA256SUMS")"
  [ -n "$want" ] || fail "$name is missing from SHA256SUMS."
  [ "$(sum "$work/$name")" = "$want" ] || fail "the download does not match its checksum. Nothing was installed."

  tar -xzf "$work/$name" -C "$work"
  mkdir -p "$dir"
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
  echo "Installed t3tui $version to $dir/t3tui"
  if [ "${T3TUI_NO_APP:-}" != 1 ]; then
    # Versions before 0.5.0 do not have it.
    "$dir/t3tui" app refresh 2>/dev/null || true
  fi
  add_to_path
}

main
